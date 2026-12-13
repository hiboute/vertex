// Plugin versions for everyone: plugins an admin manages for every person on the server
// (Settings > Plugins for everyone), at the version the admin has installed.
//
// Each person installs plugins with their own dsh (Discover), so two people can hold two versions of
// the same plugin. An admin picks, per plugin installed in their own profile, one of:
//
//   same      people who installed the plugin are kept on the admin's version; nobody else gets it
//   everyone  every person has the plugin, at the admin's version
//
// and the gate records the admin's package spec (the exact Git commit, or registry version) of each.
// A plugin the admin does not pick stays each person's own choice.
//
// The gate carries the choice out through each person's own dsh (its plugin manager, over the same
// calls Discover makes), so pnpm, the person's GitHub token and dsh's live reload all work as when the
// person clicks: a different version is removed and the admin's installed, with the person's version
// put back when the admin's cannot be installed; a missing `everyone` plugin is installed. This runs
// for every person when the admin applies, and again for a person whose dsh starts after a change
// (gate.mjs, `follow`). While a plugin is managed, the gate refuses a person's own update of it and
// turns a person's install of another commit of it into the admin's, and refuses the removal of an
// `everyone` plugin.
//
// A plugin from a private repository cannot be fetched with the GitHub access of people who cannot read that
// repository, so for those the gate installs its own copy of the admin's version instead (gate/plugin-copies.mjs):
// a person's profile then holds a `file:` spec, which counts as the admin's version.
//
// Admins are left out: they keep their own versions, so an admin can try a newer version first and then
// press "Update everyone".
//
// A choice made for bundles that later became one (gate/plugin-merges.mjs, `replaced`) is not carried out
// any more: it becomes one choice for the new bundle once an admin's own profile has moved (`adoptMerge`).
//
// File (in the gate's AUTH_DIR): plugin-versions.json
//   {plugins: {<name>: {mode, spec, version, description}}, by, at}

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { inShared, isSharedLink } from './plugin-shared.mjs'

export const MODES = ['same', 'everyone']
const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const MAX_PLUGINS = 200

const fail = (status, message) => Object.assign(new Error(message), { status })

/**
 * Where a package spec comes from, without its version: `github.com/<owner>/<repo>|path:/<dir>` for Git,
 * `npm:<name>` for a registry spec, and the commit or version it pins. Null for any other spec.
 * @param {string} spec a dependency spec as pnpm writes it or Discover sends it.
 * @param {string} [name] the package name, for a bare registry version (`1.2.0`, `^1.2.0`).
 * @returns {{origin: string, pin: string} | null}
 */
export function specOrigin(spec, name) {
  if (typeof spec !== 'string') return null
  let s = spec.trim()
  if (!s || s.startsWith('link:') || s.startsWith('file:') || s.startsWith('workspace:')) return null
  let fragment = ''
  const hash = s.indexOf('#')
  if (hash >= 0) { fragment = s.slice(hash + 1); s = s.slice(0, hash) }
  let repo = null
  if (/^github:/i.test(s)) repo = 'github.com/' + s.slice('github:'.length)
  else {
    const m = /^git\+(?:https?|ssh):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(s) || /^(?:https?):\/\/(?:[^@/]+@)?(github\.com)\/(.+)$/i.exec(s)
    if (m) repo = `${m[1]}/${m[2]}`
  }
  if (repo) {
    repo = repo.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase()
    const parts = fragment.split('&').filter(Boolean)
    const dir = parts.find((p) => p.startsWith('path:')) || ''
    const pin = parts.find((p) => !p.startsWith('path:')) || ''
    return { origin: `${repo}|${dir.replace(/\/+$/, '')}`, pin: pin.toLowerCase() }
  }
  // A registry spec: `<name>@<version>` as Discover sends it, or the bare version a profile holds.
  const at = s.lastIndexOf('@')
  if (at > 0 && NAME.test(s.slice(0, at))) return { origin: `npm:${s.slice(0, at)}`, pin: s.slice(at + 1).replace(/^[\^~=]/, '') }
  if (name && /^[\^~=]?\d+\.\d+\.\d+[\w.+-]*$/.test(s)) return { origin: `npm:${name}`, pin: s.replace(/^[\^~=]/, '') }
  return null
}

/** Whether two specs of a package name the same copy (same origin, same commit or version). */
export const sameCopy = (a, b, name) => {
  if (a === b) return true
  const x = specOrigin(a, name), y = specOrigin(b, name)
  return Boolean(x && y && x.origin === y.origin && x.pin === y.pin)
}

/**
 * The plugins a person's dsh installed from an index or a registry in a profile: [{name, spec, version, description}].
 * Links (the image's bundles, the kit, the platform theme) are the server's, not a person's, and are left out,
 * like any dependency that is not a dsh bundle.
 * @param {string} profileDir a web profile folder.
 */
export function installedIn(profileDir) {
  let pkg
  try { pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')) } catch { return [] }
  const out = []
  for (const [name, spec] of Object.entries(pkg.dependencies ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (!NAME.test(name) || !specOrigin(spec, name)) continue
    let manifest
    try { manifest = JSON.parse(fs.readFileSync(path.join(profileDir, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')) } catch { continue }
    if (manifest.name !== name || !manifest.dsh) continue
    out.push({ name, spec, version: String(manifest.version ?? ''), description: String(manifest.description ?? '') })
  }
  return out
}

/** Whether a dsh change result says the change happened. */
export const changed = (result) => Boolean(result) && result.application !== 'failed' && result.application !== 'cancelled'

/**
 * A failure as people read it: Git's and pnpm's usual answers become one plain sentence, anything else is its
 * last line.
 * @param {string} text a failure's output.
 */
export function plainWhy(text) {
  const raw = String(text || '').trim()
  const repoOf = (url) => { const m = /github\.com[/:]([^/\s'"]+\/[^/\s'"]+?)(?:\.git)?\/?(?:['"\s]|$)/i.exec(url); return m ? m[1] : 'the plugin\'s repository' }
  if (/repository '[^']*' not found|Authentication failed for|could not read (?:Username|Password)|terminal prompts disabled|Permission denied \(publickey\)/i.test(raw)) {
    return `their GitHub account cannot read ${repoOf(raw)}`
  }
  if (/Could not resolve host|Connection timed out|Failed to connect|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(raw)) return 'the server could not reach GitHub'
  if (/No space left on device|ENOSPC/i.test(raw)) return 'the server\'s disk is full'
  const last = raw.split('\n').map((l) => l.trim()).filter(Boolean).slice(-1)[0] || 'it did not go through'
  return last.replace(/^(?:fatal|error|ERR_PNPM_[A-Z0-9_]+):\s*/i, '').slice(0, 200)
}

/** Why a dsh change result failed, in one line. */
export function whyFailed(result) {
  const error = result?.error
  return plainWhy(error?.diagnostic || result?.packageResult?.output || error?.code || 'it did not go through')
}

/**
 * The plugin versions store.
 * @param {{file: string, log?: (...a: unknown[]) => void, replaced?: Map<string, string>, copies?: object}} options file:
 *   plugin-versions.json; replaced: bundle name -> the bundle that replaced it (gate/plugin-merges.mjs REPLACED);
 *   copies: the server copies of plugins from private repositories (gate/plugin-copies.mjs), which stand for the
 *   admin's version in a person's profile; shared: the plugins installed once for everyone (gate/plugin-shared.mjs),
 *   linked into each profile in place of a copy of its own.
 */
export function createPluginVersions({ file, log = () => {}, replaced = new Map(), copies = null, shared = null }) {
  let cache = null

  function read() {
    if (cache) return cache
    let saved = null
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') log(`plugin versions: ${file} unreadable, nothing managed: ${e.message}`) }
    const plugins = {}
    for (const [name, entry] of Object.entries(saved?.plugins ?? {})) {
      if (!NAME.test(name) || !MODES.includes(entry?.mode) || !specOrigin(entry?.spec, name)) continue
      plugins[name] = { mode: entry.mode, spec: entry.spec, version: String(entry.version ?? ''), description: String(entry.description ?? '') }
    }
    const revision = crypto.createHash('sha1').update(JSON.stringify(plugins)).digest('hex').slice(0, 12)
    cache = { plugins, by: typeof saved?.by === 'string' ? saved.by : '', at: typeof saved?.at === 'string' ? saved.at : '', revision }
    return cache
  }

  /** What is managed: {plugins: {name: {mode, spec, version, description}}, by, at, revision}. */
  const current = () => read()

  /**
   * Set which of an admin's plugins are managed, at the versions the admin has installed now.
   * @param {string} adminProfile the admin's web profile.
   * @param {Record<string, string | null>} choices plugin name -> `same`, `everyone`, or null (not managed).
   *   A plugin not named keeps its current setting.
   * @param {string} by the admin's login.
   */
  function set(adminProfile, choices, by) {
    if (!choices || typeof choices !== 'object' || Array.isArray(choices)) throw fail(400, 'Say which plugins to manage')
    const installed = new Map(installedIn(adminProfile).map((p) => [p.name, p]))
    const plugins = { ...read().plugins }
    for (const [name, mode] of Object.entries(choices)) {
      if (mode === null || mode === '' || mode === 'off') { delete plugins[name]; continue }
      if (!MODES.includes(mode)) throw fail(400, `${String(mode).slice(0, 20)} is not a setting`)
      const mine = installed.get(name)
      if (!mine) throw fail(404, `${String(name).slice(0, 80)} is not a plugin installed in your profile`)
      plugins[name] = { mode, spec: mine.spec, version: mine.version, description: mine.description }
    }
    if (Object.keys(plugins).length > MAX_PLUGINS) throw fail(400, `At most ${MAX_PLUGINS} plugins`)
    return save({ plugins, by, at: new Date().toISOString() })
  }

  function save(record) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, file)
    cache = null
    return read()
  }

  /**
   * An admin's profile moved from bundles that became one to the new bundle (gate/plugin-merges.mjs): what was
   * chosen for those bundles becomes one choice for the new one, at the version the admin now has. `everyone`
   * when it was chosen for any of them, else `same`. Nothing changes when none of them was managed.
   * @param {string} by the admin's login.
   * @param {{into: string, parts: string[], spec: string, version: string, description?: string}} merge
   * @returns {boolean} whether the choices changed.
   */
  function adoptMerge(by, { into, parts, spec, version, description = '' }) {
    const saved = read()
    // Every bundle the new one replaced, also those this admin did not have.
    const group = new Set([...parts, ...[...replaced].filter(([, to]) => to === into).map(([name]) => name)])
    const chosen = [...group].filter((name) => saved.plugins[name])
    if (!chosen.length || !specOrigin(spec, into)) return false
    const plugins = { ...saved.plugins }
    const mode = chosen.some((name) => plugins[name].mode === 'everyone') || plugins[into]?.mode === 'everyone' ? 'everyone' : 'same'
    for (const name of chosen) delete plugins[name]
    plugins[into] = { mode, spec, version, description }
    save({ plugins, by, at: new Date().toISOString() })
    log(`plugin versions: ${chosen.join(', ')} became ${into} ${version} (${mode})`)
    return true
  }

  /**
   * What a person's profile needs to match: [{name, action: 'install' | 'change' | 'share' | 'release', mode, spec,
   * version, from, install?}]. A plugin installed once for everyone is installed as a link to its shared folder
   * (`install`: `link:<folder>`), through the person's dsh so that a running dsh loads it from there: `install` when
   * they have none, `share` in place of their own copy or of an older shared folder. `release`: a plugin no longer
   * shared is installed in their own profile in place of the shared link.
   * @param {string} profileDir the person's web profile.
   * @param {string} [login] the person, for the plugins no longer shared that they are still to receive.
   */
  function planFor(profileDir, login = '') {
    const { plugins } = read()
    let deps
    try { deps = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')).dependencies ?? {} } catch { return [] }
    const out = []
    const common = shared ? shared.current() : { plugins: {}, released: {} }
    for (const [name, want] of Object.entries(plugins)) {
      // A bundle that became part of another is never installed again; its choice waits for adoptMerge.
      if (replaced.has(name)) continue
      const has = Object.hasOwn(deps, name) ? deps[name] : undefined
      if (want.mode === 'everyone' && common.plugins[name] && sameCopy(common.plugins[name].spec, want.spec, name)) {
        const install = `link:${path.join(shared.dir, common.plugins[name].folder)}`
        const step = { name, mode: want.mode, spec: want.spec, version: want.version, install }
        if (has === undefined) out.push({ ...step, action: 'install', from: null })
        // An image bundle of the same name stays; the current shared folder needs nothing.
        else if (typeof has !== 'string' || isSharedLink(has, name, profileDir, shared.dir) || (has.startsWith('link:') && !inShared(has, profileDir, shared.dir))) continue
        else out.push({ ...step, action: 'share', from: has })
        continue
      }
      if (has === undefined) {
        if (want.mode === 'everyone') out.push({ name, action: 'install', mode: want.mode, spec: want.spec, version: want.version, from: null })
        continue
      }
      // A link is the server's own copy (an image bundle of the same name): never replaced.
      if (typeof has !== 'string' || has.startsWith('link:') || sameCopy(has, want.spec, name)) continue
      if (copies?.isCopyOf(has, want.spec, name, profileDir)) continue
      out.push({ name, action: 'change', mode: want.mode, spec: want.spec, version: want.version, from: has })
    }
    for (const [name, r] of Object.entries(common.released)) {
      if (!login || !r.pending.includes(login) || common.plugins[name]) continue
      // Only a person still holding the shared link receives a copy of their own; anyone else has nothing to receive.
      if (inShared(deps[name], profileDir, shared.dir)) out.push({ name, action: 'release', mode: plugins[name]?.mode ?? null, spec: plugins[name]?.spec ?? r.spec, version: plugins[name]?.version ?? r.version, from: deps[name], login })
      else shared.handedOver(name, login)
    }
    return out
  }

  /**
   * Carry a plan out through a person's dsh.
   * @param {Array} plan from planFor; a step may carry `install` (the spec to install in place of `spec`, a server
   *   copy) or `error` (why it cannot be done, said as it is).
   * @param {(method: string, args: object) => Promise<any>} call one plugin manager call, resolving with its value.
   * @returns {Promise<{done: Array<{name, version}>, failed: Array<{name, why}>}>}
   */
  async function carryOut(plan, call) {
    const done = [], failed = []
    if (!plan.length) return { done, failed }
    let listed = []
    try { listed = (await call('listBundles', {})) || [] } catch (e) { log(`plugin versions: listBundles: ${e.message}`) }
    const enabledOf = (name) => { const b = Array.isArray(listed) ? listed.find((x) => x?.name === name) : null; return b ? b.enabled !== false : true }
    for (const step of plan) {
      if (step.error) { failed.push({ name: step.name, why: step.error }); continue }
      const spec = step.install || step.spec
      try {
        if (step.action === 'install') {
          const result = await call('installBundle', { spec, options: { enabled: true } })
          if (changed(result)) done.push({ name: step.name, version: step.version })
          else failed.push({ name: step.name, why: whyFailed(result) })
          continue
        }
        const enabled = enabledOf(step.name)
        const removed = await call('removeBundle', { name: step.name })
        if (!changed(removed)) { failed.push({ name: step.name, why: whyFailed(removed) }); continue }
        const result = await call('installBundle', { spec, options: { enabled } })
        if (changed(result)) { if (step.action === 'release') shared?.handedOver(step.name, step.login); done.push({ name: step.name, version: step.version }); continue }
        // The person's version goes back, so they are never left without the plugin.
        const restored = await call('installBundle', { spec: step.from, options: { enabled } }).catch((e) => ({ application: 'failed', error: { diagnostic: e.message } }))
        failed.push({ name: step.name, why: whyFailed(result) + (changed(restored) ? '' : ` (and their own version could not be put back: ${whyFailed(restored)})`) })
      } catch (e) {
        failed.push({ name: step.name, why: plainWhy(e.message) })
      }
    }
    return { done, failed }
  }

  /**
   * A plugin management call a person (not an admin) sends to their dsh, checked against what is managed.
   * @param {Buffer} body the request body ({type: 'client-request', rpcId, method: 'pluginManager/<m>', payload: {args}}).
   * @returns {{answer: object} | {body: Buffer} | null} an answer given in dsh's place, a changed body, or null
   *   (send it as it is).
   */
  function guard(body) {
    const { plugins } = read()
    if (!Object.keys(plugins).length) return null
    let message
    try { message = JSON.parse(body.toString('utf8')) } catch { return null }
    const method = String(message?.method ?? '').replace(/^pluginManager\//, '')
    const args = message?.payload?.args
    if (!args || typeof args !== 'object') return null
    const answer = (value) => ({ answer: { type: 'server-response', rpcId: message.rpcId, result: { ok: true, value } } })
    const refused = (target, diagnostic) => ({ changed: false, application: 'failed', stage: method === 'removeBundle' ? 'remove' : 'install', target, error: { code: 'operation-error', diagnostic } })
    if (method === 'updateBundle') {
      const want = replaced.has(args.name) ? null : plugins[args.name]
      if (!want) return null
      return answer({ from: '', to: String(args.version ?? ''), step: 'check', result: refused(args.name, `Your admin keeps ${args.name} on version ${want.version} for everyone. Ask an admin to update it.`) })
    }
    if (method === 'removeBundle') {
      const want = replaced.has(args.name) ? null : plugins[args.name]
      if (want?.mode !== 'everyone') return null
      return answer(refused(args.name, `Your admin installed ${args.name} for everyone, so it cannot be removed.`))
    }
    if (method === 'installBundle' && typeof args.spec === 'string') {
      const asked = specOrigin(args.spec)
      if (!asked) return null
      for (const [name, want] of Object.entries(plugins)) {
        if (replaced.has(name)) continue
        const mine = specOrigin(want.spec, name)
        if (!mine || mine.origin !== asked.origin) continue
        // The server's copy when the plugin comes from a private repository, else the admin's Git address.
        const copy = copies?.existing(want.spec, name) ?? null
        if (mine.pin === asked.pin && !copy) continue
        // The admin's version of the same plugin is installed instead.
        log(`plugin versions: an install of ${name} turned into the admin's version ${want.version}${copy ? ' (server copy)' : ''}`)
        return { body: Buffer.from(JSON.stringify({ ...message, payload: { ...message.payload, args: { ...args, spec: copy ?? want.spec, options: { ...(args.options ?? {}), expected: undefined } } } })) }
      }
    }
    return null
  }

  return { current, set, adoptMerge, planFor, carryOut, guard, installedIn }
}
