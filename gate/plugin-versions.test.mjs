// gate/plugin-versions.mjs: plugins an admin manages for everyone, at the admin's versions.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPluginVersions, installedIn, specOrigin, sameCopy } from './plugin-versions.mjs'

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-versions-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }

const REPO = 'hiboute/vertex-plugins-public'
const OLD = '4394984266c60ec05d04cfd8f1b659c548914f20'
const NEW = '9fffb7e67aa52ac1fd3af35c9616e39888947005'
const gh = (sha, dir = 'sidebar-more') => `github:${REPO}#${sha}&path:/plugins/${dir}/${dir}`
const git = (sha, dir = 'sidebar-more') => `git+https://github.com/${REPO}.git#${sha}&path:/plugins/${dir}/${dir}`

/** A web profile with dependencies {name: [spec, version]} installed as dsh bundles. */
function profile(root, who, deps) {
  const dir = path.join(root, who)
  write(path.join(dir, 'package.json'), { dependencies: Object.fromEntries(Object.entries(deps).map(([n, [spec]]) => [n, spec])), dsh: { profile: { bundles: Object.keys(deps) } } })
  for (const [name, [, version, extra]] of Object.entries(deps)) write(path.join(dir, 'node_modules', ...name.split('/'), 'package.json'), { name, version, description: `${name} plugin`, dsh: { client: {} }, ...extra })
  return dir
}

test('specOrigin reads Git and registry specs alike, and nothing else', () => {
  assert.deepEqual(specOrigin(gh(NEW)), specOrigin(git(NEW)))
  assert.equal(specOrigin(gh(NEW)).origin, `github.com/${REPO}|path:/plugins/sidebar-more/sidebar-more`)
  assert.equal(specOrigin(gh(NEW)).pin, NEW)
  assert.deepEqual(specOrigin('@scope/thing@1.2.3'), { origin: 'npm:@scope/thing', pin: '1.2.3' })
  assert.deepEqual(specOrigin('^1.2.3', 'thing'), { origin: 'npm:thing', pin: '1.2.3' })
  assert.equal(specOrigin('link:/opt/harness/x'), null)
  assert.equal(specOrigin('file:../x'), null)
  assert.ok(sameCopy(gh(NEW), git(NEW)))
  assert.ok(!sameCopy(gh(NEW), gh(OLD)))
  assert.ok(!sameCopy(gh(NEW), gh(NEW, 'other')))
})

test('installedIn lists the plugins a person installed, not the server links or plain packages', (t) => {
  const root = tmp(t)
  const dir = profile(root, 'admin', { '@local/sidebar-more': [gh(NEW), '1.0.1'], '@local/plain': ['1.0.0', '1.0.0', { dsh: undefined }] })
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  pkg.dependencies['@local/vertex-kit'] = 'link:/opt/harness/kit'
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg))
  assert.deepEqual(installedIn(dir), [{ name: '@local/sidebar-more', spec: gh(NEW), version: '1.0.1', description: '@local/sidebar-more plugin' }])
})

test('set records the admin versions; planFor asks a person only for what differs', (t) => {
  const root = tmp(t)
  const admin = profile(root, 'admin', { '@local/sidebar-more': [gh(NEW), '1.0.1'], '@local/coder': [gh(NEW, 'coder'), '2.0.0'], '@local/voice': [gh(NEW, 'voice'), '1.0.0'] })
  const store = createPluginVersions({ file: path.join(root, 'auth', 'plugin-versions.json') })
  assert.equal(Object.keys(store.current().plugins).length, 0)
  const empty = store.current().revision
  const out = store.set(admin, { '@local/sidebar-more': 'same', '@local/coder': 'everyone' }, 'alice')
  assert.equal(out.plugins['@local/sidebar-more'].version, '1.0.1')
  assert.equal(out.plugins['@local/coder'].mode, 'everyone')
  assert.equal(out.by, 'alice')
  assert.notEqual(out.revision, empty)
  // Read back by a new store (a gate restart).
  assert.deepEqual(createPluginVersions({ file: path.join(root, 'auth', 'plugin-versions.json') }).current().plugins, out.plugins)

  const bob = profile(root, 'bob', { '@local/sidebar-more': [gh(OLD), '1.0.0'], '@local/voice': [gh(OLD, 'voice'), '0.9.0'] })
  assert.deepEqual(store.planFor(bob).map(({ name, action, from }) => ({ name, action, from })), [
    { name: '@local/sidebar-more', action: 'change', from: gh(OLD) },
    { name: '@local/coder', action: 'install', from: null },
  ])
  // Already on the admin's copy (written the other way): nothing to do. Not installed and only `same`: left alone.
  const carol = profile(root, 'carol', { '@local/sidebar-more': [git(NEW), '1.0.1'], '@local/coder': [gh(NEW, 'coder'), '2.0.0'] })
  assert.deepEqual(store.planFor(carol), [])

  // Not managed any more; the other one stays.
  store.set(admin, { '@local/coder': null }, 'alice')
  assert.deepEqual(Object.keys(store.current().plugins), ['@local/sidebar-more'])
})

test('set refuses a plugin the admin has not installed, and a setting that is not one', (t) => {
  const root = tmp(t)
  const admin = profile(root, 'admin', { '@local/sidebar-more': [gh(NEW), '1.0.1'] })
  const store = createPluginVersions({ file: path.join(root, 'plugin-versions.json') })
  assert.throws(() => store.set(admin, { '@local/nope': 'same' }, 'alice'), /not a plugin installed/)
  assert.throws(() => store.set(admin, { '@local/sidebar-more': 'always' }, 'alice'), /not a setting/)
  assert.throws(() => store.set(admin, null, 'alice'), /Say which/)
})

test('carryOut replaces a different version, installs a missing one, and puts a person version back on failure', async (t) => {
  const root = tmp(t)
  const store = createPluginVersions({ file: path.join(root, 'plugin-versions.json') })
  const calls = []
  const ok = { application: 'applied', changed: true }
  const call = async (method, args) => {
    calls.push([method, args])
    if (method === 'listBundles') return [{ name: '@local/sidebar-more', enabled: false }]
    if (method === 'installBundle' && args.spec === gh(NEW, 'broken')) return { application: 'failed', error: { code: 'operation-error', diagnostic: 'repository not found' } }
    return ok
  }
  const out = await store.carryOut([
    { name: '@local/sidebar-more', action: 'change', spec: gh(NEW), version: '1.0.1', from: gh(OLD) },
    { name: '@local/coder', action: 'install', spec: gh(NEW, 'coder'), version: '2.0.0', from: null },
    { name: '@local/broken', action: 'change', spec: gh(NEW, 'broken'), version: '3.0.0', from: gh(OLD, 'broken') },
  ], call)
  assert.deepEqual(out.done, [{ name: '@local/sidebar-more', version: '1.0.1' }, { name: '@local/coder', version: '2.0.0' }])
  assert.deepEqual(out.failed, [{ name: '@local/broken', why: 'repository not found' }])
  assert.deepEqual(calls.slice(1).map(([m, a]) => [m, a.name ?? a.spec, a.options?.enabled]), [
    ['removeBundle', '@local/sidebar-more', undefined],
    ['installBundle', gh(NEW), false], // it was switched off: it stays off
    ['installBundle', gh(NEW, 'coder'), true],
    ['removeBundle', '@local/broken', undefined],
    ['installBundle', gh(NEW, 'broken'), true],
    ['installBundle', gh(OLD, 'broken'), true],
  ])
})

test('guard refuses an update and the removal of an everyone plugin, and turns an install into the admin version', (t) => {
  const root = tmp(t)
  const admin = profile(root, 'admin', { '@local/sidebar-more': [gh(NEW), '1.0.1'], '@local/coder': [gh(NEW, 'coder'), '2.0.0'] })
  const store = createPluginVersions({ file: path.join(root, 'plugin-versions.json') })
  const rpc = (method, args) => Buffer.from(JSON.stringify({ type: 'client-request', rpcId: 'r1', method: `pluginManager/${method}`, payload: { args } }))
  // Nothing managed: everything goes through.
  assert.equal(store.guard(rpc('updateBundle', { name: '@local/sidebar-more', version: '1.0.1' })), null)
  store.set(admin, { '@local/sidebar-more': 'same', '@local/coder': 'everyone' }, 'alice')

  const update = store.guard(rpc('updateBundle', { name: '@local/sidebar-more', version: '1.0.2', options: { spec: git('abc') } }))
  assert.equal(update.answer.rpcId, 'r1')
  assert.equal(update.answer.result.ok, true)
  assert.equal(update.answer.result.value.result.application, 'failed')
  assert.match(update.answer.result.value.result.error.diagnostic, /keeps @local\/sidebar-more on version 1\.0\.1/)

  assert.match(store.guard(rpc('removeBundle', { name: '@local/coder' })).answer.result.value.error.diagnostic, /installed @local\/coder for everyone/)
  assert.equal(store.guard(rpc('removeBundle', { name: '@local/sidebar-more' })), null)

  const install = store.guard(rpc('installBundle', { spec: git(OLD), options: { enabled: false, requestId: 'q' } }))
  const sent = JSON.parse(install.body.toString())
  assert.equal(sent.payload.args.spec, gh(NEW))
  assert.equal(sent.payload.args.options.requestId, 'q')
  assert.equal(sent.method, 'pluginManager/installBundle')
  // The admin's own copy, another plugin, or anything else: as it is.
  assert.equal(store.guard(rpc('installBundle', { spec: git(NEW) })), null)
  assert.equal(store.guard(rpc('installBundle', { spec: git(NEW, 'voice') })), null)
  assert.equal(store.guard(rpc('listBundles', {})), null)
  assert.equal(store.guard(Buffer.from('not json')), null)
})
