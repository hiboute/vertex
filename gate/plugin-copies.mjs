// Server copies of plugins from private repositories, for "Plugins for everyone" (gate/plugin-versions.mjs).
//
// Each person's dsh fetches a Git plugin with that person's own GitHub access, so a plugin an admin installed
// from a private repository cannot reach people whose GitHub account cannot read that repository: GitHub answers
// "repository not found". When an admin manages such a plugin for everyone, the gate fetches the admin's exact
// commit once with the admin's GitHub access, packs only the plugin's own folder as a package tarball, and each
// person's dsh installs that tarball (a `file:` spec) instead of the Git address. Nothing of the rest of the
// repository and no token reaches anyone.
//
// A repository is private when Git cannot list it without credentials (checked once per CHECK_TTL_MS). Public
// repositories are left alone: people install them from GitHub as they always did.
//
// Files:
//   <sourcesDir>/<repo hash>.git        bare repositories with the fetched commits (root only, AUTH_DIR)
//   <dir>/<name>-<origin+commit hash>.tgz  the packed plugins, readable by every person (0644 in a 0755 folder)
// A tarball is never removed while the gate runs: pnpm may read it again on a person's later install.

import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { specOrigin } from './plugin-versions.mjs'

const CHECK_TTL_MS = 10 * 60_000
const GIT_TIMEOUT_MS = 120_000
const SHA = /^[0-9a-f]{40}$/
const REPO = /^([a-z0-9.-]+)\/([a-z0-9._-]+)\/([a-z0-9._-]+)$/i

const hash = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16)

/**
 * Where a Git spec comes from, as the gate fetches it: {url, host, repo: 'owner/name', dir, commit}, or null
 * when it is not a Git spec pinned to a full commit.
 * @param {string} spec a dependency spec (`github:o/r#<sha>&path:/dir`, `git+https://github.com/o/r#<sha>&path:/dir`).
 */
export function gitSource(spec) {
  const o = specOrigin(spec)
  if (!o || o.origin.startsWith('npm:') || !SHA.test(o.pin)) return null
  const [repoPart, dirPart = ''] = o.origin.split('|')
  const m = REPO.exec(repoPart)
  if (!m) return null
  const dir = dirPart.replace(/^path:/, '').replace(/^\/+|\/+$/g, '')
  if (dir.split('/').some((p) => p === '..' || p === '.')) return null
  return { url: `https://${m[1]}/${m[2]}/${m[3]}.git`, host: m[1], repo: `${m[2]}/${m[3]}`, dir, commit: o.pin, key: `${o.origin}#${o.pin}` }
}

// The gate's own variables git needs (a proxy where the deployment has one), and nothing else.
const PASSED = ['PATH', 'HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'GIT_SSL_CAINFO']
const passed = () => Object.fromEntries(PASSED.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]))

/** Run git, resolving with stdout; rejects with the last line of its error output. */
function git(args, { cwd, env = {}, timeout = GIT_TIMEOUT_MS, encoding = 'utf8' } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      cwd, timeout, encoding, maxBuffer: 64 * 1024 * 1024,
      // No prompt, no helper of the gate's own, no config of the machine: only what is passed here.
      env: { ...passed(), GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CONFIG_NOSYSTEM: '1', ...env },
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout)
      const lines = String(stderr || error.message).split('\n').map((l) => l.trim()).filter(Boolean)
      reject(Object.assign(new Error(lines.at(-1) || 'git failed'), { stderr: String(stderr || '') }))
    })
  })
}

/** Git config, through the environment, that sends `token` to `host` and uses no other credential. */
function authEnv(host, token) {
  const pairs = [['credential.helper', '']]
  if (token) pairs.push([`http.https://${host}/.extraheader`, `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`])
  const env = { GIT_CONFIG_COUNT: String(pairs.length) }
  pairs.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v })
  return env
}

/**
 * The plugin copies store.
 * @param {{dir: string, sourcesDir: string, log?: (...a: unknown[]) => void, now?: () => number,
 *   run?: typeof git}} options dir: the readable folder of tarballs; sourcesDir: the gate's own Git folder.
 */
export function createPluginCopies({ dir, sourcesDir, log = () => {}, now = Date.now, run = git }) {
  const checked = new Map() // repository url -> {private, at}
  const making = new Map() // tarball path -> promise

  /** The tarball a Git spec is copied to (whether or not it exists yet), or null for a spec that is never copied. */
  function copyPath(spec, name = '') {
    const source = gitSource(spec)
    if (!source) return null
    const base = String(name || path.basename(source.dir) || 'plugin').replace(/^@/, '').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 80)
    return path.join(dir, `${base}-${hash(source.key)}.tgz`)
  }

  /** The `file:` spec of an existing copy of a Git spec, or null. */
  function existing(spec, name) {
    const file = copyPath(spec, name)
    return file && fs.existsSync(file) ? `file:${file}` : null
  }

  /**
   * Whether a spec a profile holds is the copy of a Git spec.
   * @param {string} has the spec in the person's package.json (pnpm may write the path relative to the profile).
   * @param {string} spec the Git spec. @param {string} name the package name. @param {string} profileDir
   */
  function isCopyOf(has, spec, name, profileDir) {
    if (typeof has !== 'string' || !has.startsWith('file:')) return false
    const file = copyPath(spec, name)
    if (!file) return false
    const raw = has.slice('file:'.length).replace(/^~(?=\/)/, process.env.HOME || '~')
    return path.resolve(profileDir || '/', raw) === file
  }

  /** Whether Git cannot list a repository without credentials. */
  async function isPrivate(spec) {
    const source = gitSource(spec)
    if (!source) return false
    const seen = checked.get(source.url)
    if (seen && now() - seen.at < CHECK_TTL_MS) return seen.private
    let isPriv = false
    try { await run(['ls-remote', '--exit-code', source.url, 'HEAD'], { env: authEnv(source.host, ''), timeout: 30_000 }) } catch { isPriv = true }
    checked.set(source.url, { private: isPriv, at: now() })
    return isPriv
  }

  /**
   * Make sure the copy of a Git spec exists, fetched with `token`.
   * @param {string} spec the admin's Git spec. @param {string} name the package name.
   * @param {string} token a GitHub token that can read the repository ('' to try without).
   * @returns {Promise<string>} the copy's `file:` spec.
   */
  function ensure(spec, name, token) {
    const source = gitSource(spec)
    const file = copyPath(spec, name)
    if (!source || !file) return Promise.reject(new Error('not a Git plugin pinned to a commit'))
    if (fs.existsSync(file)) return Promise.resolve(`file:${file}`)
    if (making.has(file)) return making.get(file)
    const job = (async () => {
      fs.mkdirSync(sourcesDir, { recursive: true, mode: 0o700 })
      const bare = path.join(sourcesDir, `${hash(source.url)}.git`)
      if (!fs.existsSync(path.join(bare, 'HEAD'))) await run(['init', '--quiet', '--bare', bare])
      const have = await run(['cat-file', '-e', `${source.commit}^{commit}`], { cwd: bare }).then(() => true, () => false)
      if (!have) await run(['fetch', '--quiet', '--depth=1', '--no-tags', source.url, `+${source.commit}:refs/pins/${source.commit}`], { cwd: bare, env: authEnv(source.host, token) })
      const tree = source.dir ? `${source.commit}:${source.dir}` : source.commit
      const tgz = await run(['archive', '--format=tar.gz', '--prefix=package/', tree], { cwd: bare, encoding: 'buffer' })
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 })
      fs.chmodSync(dir, 0o755)
      const tmp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, tgz, { mode: 0o644 })
      fs.chmodSync(tmp, 0o644)
      fs.renameSync(tmp, file)
      log(`plugin copies: ${name} from ${source.repo} at ${source.commit.slice(0, 7)} copied for people without access`)
      return `file:${file}`
    })().finally(() => making.delete(file))
    making.set(file, job)
    return job
  }

  return { copyPath, existing, isCopyOf, isPrivate, ensure }
}
