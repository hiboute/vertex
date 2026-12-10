// gate/plugin-copies.mjs: server copies of plugins from private repositories, for people who cannot read them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPluginCopies, gitSource } from './plugin-copies.mjs'
import { createPluginVersions, plainWhy } from './plugin-versions.mjs'

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-copies-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()

const SHA = '1806499db6381080842972ef0e2984333f1a5363'
const spec = (sha = SHA, dir = 'plugins/nod/nod-page') => `github:hiboute/vertex-plugins#${sha}&path:/${dir}`

/** A private-looking repository on disk: two plugins in one commit. */
function repo(root) {
  const work = path.join(root, 'work')
  write(path.join(work, 'plugins/nod/nod-page/package.json'), { name: '@local/nod-page', version: '1.2.1', dsh: {} })
  write(path.join(work, 'plugins/nod/nod-page/index.js'), 'export default 1\n')
  write(path.join(work, 'plugins/secret/package.json'), { name: '@local/secret', version: '1.0.0' })
  sh(root, 'init', '-q', work)
  sh(work, 'add', '.')
  sh(work, 'commit', '-q', '-m', 'one')
  return { work, commit: sh(work, 'rev-parse', 'HEAD') }
}

/** git as the gate runs it, with the GitHub address pointed at a folder; records each call's environment. */
function fakeGit(local, calls) {
  return (args, { cwd, env = {}, encoding = 'utf8' } = {}) => new Promise((resolve, reject) => {
    calls.push({ args, env })
    const real = args.map((a) => a.replace('https://github.com/hiboute/vertex-plugins.git', local))
    if (args[0] === 'ls-remote') return reject(new Error('fatal: could not read Username for \'https://github.com\': terminal prompts disabled'))
    execFile('git', real, { cwd, encoding, env: { ...process.env, ...env } }, (error, stdout, stderr) => error ? reject(Object.assign(new Error(String(stderr).trim().split('\n').at(-1)), { stderr })) : resolve(stdout))
  })
}

test('gitSource reads a pinned Git spec, and nothing else', () => {
  assert.deepEqual(gitSource(spec()), { url: 'https://github.com/hiboute/vertex-plugins.git', host: 'github.com', repo: 'hiboute/vertex-plugins', dir: 'plugins/nod/nod-page', commit: SHA, key: `github.com/hiboute/vertex-plugins|path:/plugins/nod/nod-page#${SHA}` })
  assert.equal(gitSource(`git+https://github.com/hiboute/vertex-plugins.git#${SHA}&path:/plugins/nod/nod-page`).dir, 'plugins/nod/nod-page')
  assert.equal(gitSource('github:hiboute/vertex-plugins#main&path:/plugins/x'), null) // not a commit
  assert.equal(gitSource('@local/x@1.0.0'), null)
  assert.equal(gitSource(`github:hiboute/vertex-plugins#${SHA}&path:/../etc`), null)
})

test('ensure packs only the plugin folder of the commit, with the admin token, readable by everyone', async (t) => {
  const root = tmp(t)
  const { work, commit } = repo(root)
  const calls = []
  const copies = createPluginCopies({ dir: path.join(root, 'copies'), sourcesDir: path.join(root, 'sources'), run: fakeGit(work, calls) })
  assert.equal(await copies.isPrivate(spec(commit)), true)
  assert.equal(copies.existing(spec(commit), '@local/nod-page'), null)
  const out = await copies.ensure(spec(commit), '@local/nod-page', 'admin-token')
  const file = copies.copyPath(spec(commit), '@local/nod-page')
  assert.equal(out, `file:${file}`)
  assert.equal(copies.existing(spec(commit), '@local/nod-page'), out)
  assert.equal(fs.statSync(file).mode & 0o777, 0o644)
  const listed = execFileSync('tar', ['tzf', file], { encoding: 'utf8' }).split('\n').filter(Boolean).sort()
  assert.deepEqual(listed, ['package/', 'package/index.js', 'package/package.json'])
  // The token goes to GitHub as a header, through the environment, never on the command line.
  const fetch = calls.find((c) => c.args[0] === 'fetch')
  assert.ok(!fetch.args.join(' ').includes('admin-token'))
  const header = Object.entries(fetch.env).find(([k, v]) => k.startsWith('GIT_CONFIG_VALUE_') && String(v).startsWith('Authorization: Basic '))
  assert.equal(Buffer.from(header[1].split(' ').pop(), 'base64').toString(), 'x-access-token:admin-token')
  // Made once: a second ask fetches nothing.
  const before = calls.length
  assert.equal(await copies.ensure(spec(commit), '@local/nod-page', 'admin-token'), out)
  assert.equal(calls.length, before)
})

test('ensure says why when the admin cannot fetch it either', async (t) => {
  const root = tmp(t)
  const copies = createPluginCopies({ dir: path.join(root, 'copies'), sourcesDir: path.join(root, 'sources'), run: fakeGit(path.join(root, 'missing'), []) })
  await assert.rejects(copies.ensure(spec(), '@local/nod-page', 't'))
  assert.equal(copies.existing(spec(), '@local/nod-page'), null)
})

test('isCopyOf: the copy in a profile, as pnpm writes it, stands for the admin version', (t) => {
  const root = tmp(t)
  const copies = createPluginCopies({ dir: path.join(root, 'copies'), sourcesDir: path.join(root, 'sources') })
  const file = copies.copyPath(spec(), '@local/nod-page')
  const profile = path.join(root, 'users/bob/dsh/profiles/web')
  assert.ok(copies.isCopyOf(`file:${file}`, spec(), '@local/nod-page', profile))
  assert.ok(copies.isCopyOf(`file:${path.relative(profile, file)}`, spec(), '@local/nod-page', profile))
  assert.ok(!copies.isCopyOf(`file:${file}`, spec('0'.repeat(40)), '@local/nod-page', profile))
  assert.ok(!copies.isCopyOf(spec(), spec(), '@local/nod-page', profile))
})

test('Plugins for everyone: a person holding the copy needs nothing; an install of the plugin becomes the copy', (t) => {
  const root = tmp(t)
  const copies = createPluginCopies({ dir: path.join(root, 'copies'), sourcesDir: path.join(root, 'sources') })
  const admin = path.join(root, 'admin')
  write(path.join(admin, 'package.json'), { dependencies: { '@local/nod-page': spec() } })
  write(path.join(admin, 'node_modules/@local/nod-page/package.json'), { name: '@local/nod-page', version: '1.2.1', dsh: {} })
  const store = createPluginVersions({ file: path.join(root, 'plugin-versions.json'), copies })
  store.set(admin, { '@local/nod-page': 'everyone' }, 'alice')
  const bob = path.join(root, 'bob')
  write(path.join(bob, 'package.json'), { dependencies: {} })
  assert.deepEqual(store.planFor(bob).map((s) => [s.action, s.spec]), [['install', spec()]])
  write(path.join(bob, 'package.json'), { dependencies: { '@local/nod-page': `file:${copies.copyPath(spec(), '@local/nod-page')}` } })
  assert.deepEqual(store.planFor(bob), [])

  const rpc = (args) => Buffer.from(JSON.stringify({ type: 'client-request', rpcId: 'r', method: 'pluginManager/installBundle', payload: { args } }))
  // No copy made yet: the admin's own commit goes through as it is.
  assert.equal(store.guard(rpc({ spec: `git+https://github.com/hiboute/vertex-plugins.git#${SHA}&path:/plugins/nod/nod-page` })), null)
  write(copies.copyPath(spec(), '@local/nod-page'), 'tgz')
  const sent = JSON.parse(store.guard(rpc({ spec: `git+https://github.com/hiboute/vertex-plugins.git#${SHA}&path:/plugins/nod/nod-page` })).body.toString())
  assert.equal(sent.payload.args.spec, `file:${copies.copyPath(spec(), '@local/nod-page')}`)
})

test('carryOut installs the copy a step carries, and says a step that cannot be done as it is', async (t) => {
  const root = tmp(t)
  const store = createPluginVersions({ file: path.join(root, 'plugin-versions.json') })
  const calls = []
  const out = await store.carryOut([
    { name: '@local/nod-page', action: 'install', spec: spec(), install: 'file:/data/plugin-copies/nod.tgz', version: '1.2.1', from: null },
    { name: '@local/train', action: 'install', spec: spec(SHA, 'plugins/train/train'), error: 'the server could not fetch it', version: '1.0.0', from: null },
  ], async (method, args) => { calls.push([method, args.spec]); return method === 'listBundles' ? [] : { application: 'applied' } })
  assert.deepEqual(calls, [['listBundles', undefined], ['installBundle', 'file:/data/plugin-copies/nod.tgz']])
  assert.deepEqual(out, { done: [{ name: '@local/nod-page', version: '1.2.1' }], failed: [{ name: '@local/train', why: 'the server could not fetch it' }] })
})

test('plainWhy turns Git and network answers into one plain sentence', () => {
  assert.equal(plainWhy("      fatal: repository 'https://github.com/hiboute/vertex-plugins.git/' not found"), 'their GitHub account cannot read hiboute/vertex-plugins')
  assert.equal(plainWhy("fatal: Authentication failed for 'https://github.com/hiboute/vertex-plugins.git/'"), 'their GitHub account cannot read hiboute/vertex-plugins')
  assert.equal(plainWhy('fatal: unable to access: Could not resolve host: github.com'), 'the server could not reach GitHub')
  assert.equal(plainWhy('line one\nERR_PNPM_FETCH_404: something else'), 'something else')
  assert.equal(plainWhy(''), 'it did not go through')
})
