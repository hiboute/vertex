import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createPluginStore, readIndex, iconData, iconOf, MAX_ICON_BYTES } from './plugin-store.mjs'
import { findPluginsIn, findPlugins } from './plugins.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-store-'))

/** An archive of one plugin folder `<id>/`, as vertex-plugins' release holds it. */
function archive(id, { manifestId = id, files = {}, gate } = {}) {
  const dir = tmp()
  fs.mkdirSync(path.join(dir, id, 'b'), { recursive: true })
  fs.writeFileSync(path.join(dir, id, 'plugin.json'), JSON.stringify({ id: manifestId, name: `Plugin ${id}`, bundles: ['b'], ...(gate ? { gate } : {}) }))
  fs.writeFileSync(path.join(dir, id, 'b', 'package.json'), JSON.stringify({ name: `@local/${id}-b` }))
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, id, name), body)
  const out = path.join(dir, 'a.tgz')
  execFileSync('tar', ['-czf', out, '-C', dir, id])
  return fs.readFileSync(out)
}

/** A fake GitHub: one release with index.json and the archives. */
function github(plugins, { tag = 'v1', token } = {}) {
  const assets = { 'index.json': Buffer.from(JSON.stringify({ format: 1, plugins: plugins.map((p) => ({ id: p.id, name: p.name ?? p.id, version: p.version, asset: `${p.id}-${p.version}.tgz`, sha256: p.sha ?? crypto.createHash('sha256').update(p.bytes).digest('hex'), size: p.bytes.length, ...(p.icon ? { icon: p.icon } : {}) })) })) }
  for (const p of plugins) assets[`${p.id}-${p.version}.tgz`] = p.bytes
  const calls = []
  const fetchImpl = async (url, opts) => {
    calls.push({ url, auth: opts.headers.authorization })
    if (token && opts.headers.authorization !== `Bearer ${token}`) return new Response('no', { status: 404 })
    if (url.endsWith('/releases/latest')) return Response.json({ tag_name: tag, published_at: '2026-11-28T00:00:00Z', assets: Object.keys(assets).map((name) => ({ name, url: `https://api.test/asset/${name}` })) })
    const name = decodeURIComponent(url.split('/asset/')[1] ?? '')
    if (assets[name]) return new Response(assets[name])
    return new Response('nope', { status: 404 })
  }
  return { fetchImpl, calls }
}

function setup(plugins, env = {}, opts = {}) {
  const root = tmp()
  const gh = github(plugins, opts)
  const store = createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/plugins', VERTEX_PLUGINS_API: 'https://api.test', ...env }, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: path.join(root, 'core-modules'), fetchImpl: gh.fetchImpl })
  return { root, store, gh }
}

test('the index is checked', () => {
  assert.throws(() => readIndex({ format: 2, plugins: [] }), /format 1/)
  assert.throws(() => readIndex({ format: 1, plugins: [{ id: 'Bad' }] }), /valid id/)
  assert.throws(() => readIndex({ format: 1, plugins: [{ id: 'a', version: '1', asset: 'a.tgz', sha256: 'x' }] }), /sha256/)
  const sha = 'a'.repeat(64)
  assert.throws(() => readIndex({ format: 1, plugins: [{ id: 'a', version: '1', asset: 'a.tgz', sha256: sha }, { id: 'a', version: '2', asset: 'b.tgz', sha256: sha }] }), /twice/)
  assert.equal(readIndex({ format: 1, plugins: [{ id: 'a', version: '1', asset: 'a.tgz', sha256: sha }] })[0].name, 'a')
})

test('first start seeds production plugins, installs them and links them active', async () => {
  const { root, store, gh } = setup([{ id: 'steel', version: '1.0', bytes: archive('steel') }, { id: 'studio', version: '2.0', bytes: archive('studio') }, { id: 'extra', version: '1', bytes: archive('extra') }], { VERTEX_PLUGINS_SEED: 'steel, studio,missing', VERTEX_PLUGINS_TOKEN: 't0k' }, { token: 't0k' })
  const problems = await store.ensure()
  assert.deepEqual(problems, ['The plugin missing (VERTEX_PLUGINS_SEED) is not in the catalog v1.'])
  assert.ok(gh.calls.every((c) => c.auth === 'Bearer t0k'))
  const found = findPluginsIn([path.join(root, 'none'), store.activeDir]).found.map((m) => m.id)
  assert.deepEqual(found, ['steel', 'studio'])
  assert.ok(fs.lstatSync(path.join(root, 'plugins', 'node_modules')).isSymbolicLink())
  // Readable by everyone, writable by nobody but root.
  const mode = fs.statSync(path.join(root, 'plugins', 'store', 'steel', '1.0', 'plugin.json')).mode & 0o777
  assert.equal(mode & 0o022, 0)
  assert.equal(mode & 0o004, 0o004)
  // A second start does not seed again and fetches nothing.
  const before = gh.calls.length
  assert.deepEqual(await store.ensure(), [])
  assert.equal(gh.calls.length, before)
})

test('an id added to the seed later is brought in once at the next start, and stays off once an admin turns it off', async () => {
  const plugins = [{ id: 'steel', version: '1.0', bytes: archive('steel') }, { id: 'lab', version: '1', bytes: archive('lab') }]
  const { root, store } = setup(plugins, { VERTEX_PLUGINS_SEED: 'steel' })
  assert.deepEqual(await store.ensure(), [])
  const file = path.join(root, 'auth', 'plugins.json')
  // A file written before `seeded` existed: what its seed and its active plugins say counts as seeded.
  const old = JSON.parse(fs.readFileSync(file, 'utf8'))
  delete old.seeded
  fs.writeFileSync(file, JSON.stringify(old))
  // A part of the core became the plugin `lab`: its id joins the seed.
  const later = createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/plugins', VERTEX_PLUGINS_API: 'https://api.test', VERTEX_PLUGINS_SEED: 'steel,lab' }, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: path.join(root, 'core-modules'), fetchImpl: github(plugins).fetchImpl })
  assert.deepEqual(await later.ensure(), [])
  assert.deepEqual(findPluginsIn([later.activeDir]).found.map((m) => m.id).sort(), ['lab', 'steel'])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).seeded.sort(), ['lab', 'steel'])
  await later.deactivate('lab', 'admin')
  assert.deepEqual(await later.ensure(), [])
  assert.deepEqual(findPluginsIn([later.activeDir]).found.map((m) => m.id), ['steel'])
})

test('no seed and no catalog: nothing is written and the image plugins stay', async () => {
  const root = tmp()
  const store = createPluginStore({ env: {}, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins') })
  assert.deepEqual(await store.ensure(), [])
  assert.equal(fs.existsSync(path.join(root, 'auth', 'plugins.json')), false)
  await assert.rejects(store.activate('steel', 'me'), /VERTEX_PLUGINS_REPO/)
})

test('an unreachable catalog at the first start leaves the seed for the next start', async () => {
  const root = tmp()
  const store = createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/p', VERTEX_PLUGINS_SEED: 'steel' }, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), fetchImpl: async () => { throw new Error('offline') } })
  const problems = await store.ensure()
  assert.match(problems[0], /offline/)
  assert.equal(fs.existsSync(path.join(root, 'auth', 'plugins.json')), false)
})

test('deactivate keeps data and takes the link away; activate brings it back', async () => {
  const { root, store } = setup([{ id: 'steel', version: '1.0', bytes: archive('steel') }])
  const data = path.join(root, 'auth', 'steel-data.json')
  await store.activate('steel', 'admin')
  fs.writeFileSync(data, '{"kept":true}')
  assert.ok(fs.existsSync(path.join(store.activeDir, 'steel')))
  const off = store.deactivate('steel', 'admin')
  assert.equal(off.version, '1.0')
  assert.equal(fs.existsSync(path.join(store.activeDir, 'steel')), false)
  assert.equal(fs.readFileSync(data, 'utf8'), '{"kept":true}')
  await store.activate('steel', 'admin')
  assert.ok(fs.existsSync(path.join(store.activeDir, 'steel', 'plugin.json')))
  const list = await store.list()
  assert.equal(list.plugins[0].active, '1.0')
  assert.deepEqual(list.history.map((h) => h.action), ['activate', 'deactivate', 'activate'])
  assert.throws(() => { store.deactivate('steel', 'a'); store.deactivate('steel', 'a') }, /not active/)
  // Off, then on again while the catalog cannot be read: the code kept on the volume comes back.
  const offline = createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/plugins' }, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: '/x', fetchImpl: async () => { throw new Error('offline') } })
  const offList = await offline.list()
  assert.match(offList.catalogError, /offline/)
  assert.deepEqual(offList.plugins.map((p) => [p.id, p.name, p.kept, p.active]), [['steel', 'Plugin steel', '1.0', null]])
  assert.equal((await offline.activate('steel', 'admin')).version, '1.0')
  assert.ok(fs.existsSync(path.join(offline.activeDir, 'steel', 'plugin.json')))
})

test('an archive that does not match the catalog is refused and nothing is activated', async () => {
  const bad = setup([{ id: 'steel', version: '1', bytes: archive('steel'), sha: 'b'.repeat(64) }])
  await assert.rejects(bad.store.activate('steel', 'me'), /does not match/)
  assert.equal(bad.store.read().wanted.steel, undefined)
  const other = setup([{ id: 'steel', version: '1', bytes: archive('steel', { manifestId: 'studio' }) }])
  await assert.rejects(other.store.activate('steel', 'me'), /holds the plugin studio/)
  const wrongTop = setup([{ id: 'steel', version: '1', bytes: archive('studio') }])
  await assert.rejects(wrongTop.store.activate('steel', 'me'), /one folder named steel/)
})

test('update replaces the version, drops the old code, and the list tells a restart', async () => {
  const v1 = archive('steel', { files: { 'v.txt': '1' } })
  const first = setup([{ id: 'steel', version: '1', bytes: v1 }])
  await first.store.activate('steel', 'me')
  first.store.markLoaded(findPlugins(first.store.activeDir).found)
  let list = await first.store.list()
  assert.equal(list.restartNeeded, false)
  assert.equal(list.plugins[0].running, '1')
  // A newer release: same volume, new catalog.
  const gh2 = github([{ id: 'steel', version: '2', bytes: archive('steel', { files: { 'v.txt': '2' } }) }])
  const store2 = createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/plugins', VERTEX_PLUGINS_API: 'https://api.test' }, authDir: path.join(first.root, 'auth'), dataDir: path.join(first.root, 'plugins'), coreModules: '/x', fetchImpl: gh2.fetchImpl })
  store2.markLoaded(findPlugins(store2.activeDir).found)
  list = await store2.list()
  assert.equal(list.plugins[0].update, true)
  const out = await store2.activate('steel', 'me')
  assert.equal(out.from, '1')
  assert.equal(fs.readFileSync(path.join(store2.activeDir, 'steel', 'v.txt'), 'utf8'), '2')
  // The running gate may still read version 1 until it restarts; the next start drops it.
  assert.equal(fs.existsSync(path.join(first.root, 'plugins', 'store', 'steel', '1', 'v.txt')), true)
  await store2.ensure()
  assert.equal(fs.existsSync(path.join(first.root, 'plugins', 'store', 'steel', '1')), false)
  list = await store2.list()
  assert.equal(list.restartNeeded, true)
})

test('an activated plugin takes the place of the one the image still ships', async () => {
  const { root, store } = setup([{ id: 'steel', version: '1', bytes: archive('steel') }])
  const image = path.join(root, 'image')
  fs.mkdirSync(path.join(image, 'steel'), { recursive: true })
  fs.writeFileSync(path.join(image, 'steel', 'plugin.json'), JSON.stringify({ id: 'steel', name: 'Old steel' }))
  fs.mkdirSync(path.join(image, 'sparks'), { recursive: true })
  fs.writeFileSync(path.join(image, 'sparks', 'plugin.json'), JSON.stringify({ id: 'sparks' }))
  store.markLoaded(findPluginsIn([image, store.activeDir]).found)
  let list = await store.list({ builtin: findPlugins(image).found })
  assert.equal(list.restartNeeded, false)
  await store.activate('steel', 'me')
  const found = findPluginsIn([image, store.activeDir]).found
  assert.deepEqual(found.map((m) => [m.id, m.name]), [['sparks', 'sparks'], ['steel', 'Plugin steel']])
  list = await store.list({ builtin: findPlugins(image).found })
  assert.equal(list.plugins.find((p) => p.id === 'steel').restart, true)
  assert.equal(list.plugins.find((p) => p.id === 'sparks').restart, false)
})

test('the kit is linked beside vertex-core, where a plugin from the catalog finds it', async () => {
  const { root, store } = setup([{ id: 'steel', version: '1.0', bytes: archive('steel') }], { VERTEX_PLUGINS_SEED: 'steel' })
  fs.mkdirSync(path.join(root, 'kit'))
  fs.writeFileSync(path.join(root, 'kit', 'package.json'), '{"name":"@local/vertex-kit"}')
  fs.mkdirSync(path.join(root, 'core-modules'))
  await store.ensure()
  // /data/plugins/node_modules is the core's, and the kit is in it.
  assert.equal(fs.readlinkSync(path.join(root, 'plugins', 'node_modules')), path.join(root, 'core-modules'))
  assert.equal(fs.realpathSync(path.join(root, 'plugins', 'node_modules', '@local', 'vertex-kit')), fs.realpathSync(path.join(root, 'kit')))
})

/** A catalog with a page plugin (`pages`, no gate part) and one with a part in the gate (`gated`), both active. */
async function nativeSetup(env = {}, more = {}) {
  const synced = []
  const root = tmp()
  const gh = github([
    { id: 'pages', name: 'Pages', version: '1.0.0', bytes: archive('pages') },
    { id: 'gated', name: 'Gated', version: '1.0.0', bytes: archive('gated', { files: { 'gate.mjs': 'export function createGatePlugin() { return {} }\n' }, gate: 'gate.mjs' }) },
  ])
  const store = createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/plugins', VERTEX_PLUGINS_API: 'https://api.test', VERTEX_PLUGINS_SEED: 'pages,gated', ...env }, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: path.join(root, 'core-modules'), fetchImpl: gh.fetchImpl, onSync: () => synced.push(1), ...more })
  assert.deepEqual(await store.ensure(), [])
  return { root, store, synced, file: path.join(root, 'auth', 'plugins.json') }
}

test('an admin makes a plugin native or linked again: kept in plugins.json, in the history, and the registry is told', async () => {
  const { root, store, synced, file } = await nativeSetup()
  assert.deepEqual([...store.nativeIds()], [])
  let rows = (await store.list()).plugins
  assert.deepEqual(rows.map((r) => [r.id, r.native, r.nativeBy, r.nativeEligible]), [['gated', 'linked', null, false], ['pages', 'linked', null, true]])
  const told = synced.length
  assert.deepEqual(store.setNative('pages', true, 'alice'), { id: 'pages', name: 'Plugin pages', native: true, changed: true })
  assert.equal(synced.length, told + 1)
  assert.deepEqual([...store.nativeIds()], ['pages'])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).native, { pages: true })
  rows = (await store.list()).plugins
  assert.deepEqual(rows.find((r) => r.id === 'pages').native, 'native')
  assert.equal(rows.find((r) => r.id === 'pages').nativeBy, 'admin')
  // The same choice again changes nothing and writes no history line.
  assert.equal(store.setNative('pages', true, 'alice').changed, false)
  // An update keeps it, and so does a deactivation: it is asked once.
  await store.activate('pages', 'alice')
  assert.deepEqual([...store.nativeIds()], ['pages'])
  assert.equal(store.setNative('pages', false, 'bob').native, false)
  assert.deepEqual([...store.nativeIds()], [])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).native, { pages: false })
  const history = store.read().history.filter((h) => h.action === 'native' || h.action === 'linked')
  assert.deepEqual(history.map((h) => [h.action, h.id, h.by]), [['native', 'pages', 'alice'], ['linked', 'pages', 'bob']])
  fs.rmSync(root, { recursive: true, force: true })
})

test('a plugin with a part in the gate, one that is not active and one without a bundle cannot be native, each said in a sentence', async () => {
  const { root, store } = await nativeSetup()
  assert.throws(() => store.setNative('gated', true, 'alice'), (e) => e.status === 409 && /Plugin gated has a part in the gate/.test(e.message))
  assert.throws(() => store.setNative('absent', true, 'alice'), (e) => e.status === 409 && /absent is not active here/.test(e.message))
  assert.throws(() => store.setNative('../x', true, 'alice'), (e) => e.status === 400)
  assert.throws(() => store.setNative('pages', 'yes', 'alice'), (e) => e.status === 400)
  // One the image ships (no entry in plugins.json) is judged by the manifest the gate found.
  const shipped = { id: 'shipped', name: 'Shipped', gate: null, bundles: ['/x/b'] }
  assert.equal(store.setNative('shipped', true, 'alice', { builtin: [shipped] }).native, true)
  assert.throws(() => store.setNative('bare', true, 'alice', { builtin: [{ id: 'bare', name: 'Bare', gate: null, bundles: [] }] }), /Bare has no page bundle/)
  assert.throws(() => store.setNative('core', true, 'alice', { builtin: [{ id: 'core', name: 'Core', gate: '/x/gate.mjs', bundles: ['/x/b'] }] }), /part in the gate/)
  assert.deepEqual([...store.nativeIds()].sort(), ['shipped'])
  // A later image gives it a part in the gate: the stored choice no longer counts.
  assert.deepEqual([...store.nativeIds({ builtin: [{ ...shipped, gate: '/x/gate.mjs' }] })], [])
  assert.deepEqual([...store.nativeIds({ builtin: [shipped] })], ['shipped'])
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'auth', 'plugins.json'), 'utf8')).native.gated, undefined)
  fs.rmSync(root, { recursive: true, force: true })
})

test('the native plugins are the ids of VERTEX_NATIVE_PLUGINS and the stored choices together', async () => {
  const { root, store, file } = await nativeSetup({ VERTEX_NATIVE_PLUGINS: 'lab' })
  assert.deepEqual([...store.nativeIds()], ['lab'])
  store.setNative('pages', true, 'alice')
  assert.deepEqual([...store.nativeIds()].sort(), ['lab', 'pages'])
  // What the deployment's own list names is not undone from the page.
  assert.throws(() => store.setNative('lab', false, 'alice'), (e) => e.status === 409 && /VERTEX_NATIVE_PLUGINS/.test(e.message))
  // A stored choice for a plugin that has a gate part by now (an update brought one) no longer counts.
  const state = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...state, native: { pages: true, gated: true, 'Bad Id': true, lab: 'yes' } }))
  assert.deepEqual([...store.nativeIds()].sort(), ['lab', 'pages'])
  assert.equal((await store.list()).plugins.find((r) => r.id === 'gated').native, 'linked')
  // A plugins.json that cannot be read leaves the deployment's list.
  fs.writeFileSync(file, '{')
  assert.deepEqual([...store.nativeIds()], ['lab'])
  fs.rmSync(root, { recursive: true, force: true })
})

// Plugins the image ships: `voice` with a gate module and a bundle that declares the same part as a
// block, `coded` with a module only, `solo` with a block only.
const BLOCK = { schema: 1, mount: '/__voice', audience: 'admins', requires: ['VOICE_URL', 'VOICE_TOKEN'], proxy: [{ path: '/api', name: 'Voice', target: { env: 'VOICE_URL' }, bearer: { env: 'VOICE_TOKEN' }, idleTimeout: 0 }], static: [{ path: '/', name: 'Voice studio', dir: 'web' }] }
function declaredSetup(env = {}, vertex = BLOCK) {
  const root = tmp()
  const image = path.join(root, 'image')
  const write = (rel, value) => { fs.mkdirSync(path.dirname(path.join(image, rel)), { recursive: true }); fs.writeFileSync(path.join(image, rel), typeof value === 'string' ? value : JSON.stringify(value)) }
  const declares = { env: { admins: ['VOICE_URL'] }, secrets: ['VOICE_TOKEN'] }
  write('voice/plugin.json', { id: 'voice', name: 'Voice', gate: 'gate.mjs', bundles: ['studio'], ...declares })
  write('voice/gate.mjs', 'export function createGatePlugin() { return {} }\n')
  const pkg = (block) => write('voice/studio/package.json', { name: '@local/voice-studio', version: '1.0.0', ...(block ? { vertex: block } : {}) })
  pkg(vertex)
  write('coded/plugin.json', { id: 'coded', name: 'Coded', gate: 'gate.mjs', bundles: ['b'] })
  write('coded/gate.mjs', 'export function createGatePlugin() { return {} }\n')
  write('coded/b/package.json', { name: '@local/coded-b', version: '1.0.0' })
  write('solo/plugin.json', { id: 'solo', name: 'Solo', bundles: ['b'], ...declares })
  write('solo/b/package.json', { name: '@local/solo-b', version: '1.0.0', vertex: { ...BLOCK, mount: '/__solo' } })
  const builtin = () => findPlugins(image).found
  // As the gate does at its start: the store is told which plugins run, so only a gate part can wait for a restart.
  const make = (e = env) => { const st = createPluginStore({ env: e, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: path.join(root, 'core-modules'), fetchImpl: async () => new Response('no', { status: 404 }), now: () => Date.parse('2026-11-28T10:00:00Z') }); st.markLoaded(builtin()); return st }
  const store = make()
  const row = async (id = 'voice', from = store) => (await from.list({ builtin: builtin() })).plugins.find((r) => r.id === id)
  return { root, store, make, builtin, row, pkg, file: path.join(root, 'auth', 'plugins.json') }
}
const SET = { VOICE_URL: 'http://voice', VOICE_TOKEN: 't' }
const glance = (g) => [g.mode, g.running, g.state, g.canApprove, g.canWithdraw, g.restart]

test('a plugin that declares its part beside its module: offered, and until an admin approves it nothing changes', async () => {
  const { root, store, builtin, row, file } = declaredSetup(SET)
  store.markGates(new Map([['voice', { mode: 'code' }], ['coded', { mode: 'code' }]]))
  const gate = (await row()).gate
  assert.deepEqual(glance(gate), ['code', 'code', 'offered', true, false, false])
  assert.match(gate.why, /Its part in the harness is its own code\. It also declares that part: once an admin approves the declaration, the harness carries it out itself, from the next restart/)
  assert.match(gate.asks.join('\n'), /Sends \/__voice\/api\/\.\.\. to Voice, at the address in VOICE_URL, with VOICE_TOKEN added as its token/)
  assert.equal((await row()).restart, false)
  assert.equal((await row()).nativeEligible, false)
  assert.throws(() => store.setNative('voice', true, 'alice', { builtin: builtin() }), (e) => e.status === 409 && /Voice has a part in the gate/.test(e.message))
  // A module and no block: as it always was, with nothing to approve.
  assert.deepEqual(glance((await row('coded')).gate), ['code', 'code', 'code', false, false, false])
  assert.throws(() => store.approveDeclared('coded', gate.hash, 'alice', { builtin: builtin() }), (e) => e.status === 409 && /declares no part/.test(e.message))
  assert.equal(store.approvedHash('voice'), null)
  assert.equal(fs.existsSync(file), false)
  fs.rmSync(root, { recursive: true, force: true })
})

test('an admin approves the block that was shown while the module runs: kept with who and when, used from the next restart, and the module goes on until then', async () => {
  const { root, store, make, builtin, row, file } = declaredSetup(SET)
  store.markGates(new Map([['voice', { mode: 'code' }]]))
  const shown = (await row()).gate

  // What is approved is a hash: not a guess, not another block's, not without one.
  assert.throws(() => store.approveDeclared('voice', undefined, 'alice', { builtin: builtin() }), (e) => e.status === 400)
  assert.throws(() => store.approveDeclared('voice', 'f'.repeat(64), 'alice', { builtin: builtin() }), (e) => e.status === 409 && /not the one you were shown any more/.test(e.message))
  assert.throws(() => store.approveDeclared('../x', shown.hash, 'alice', { builtin: builtin() }), (e) => e.status === 400)
  assert.throws(() => store.approveDeclared('absent', shown.hash, 'alice', { builtin: builtin() }), (e) => e.status === 409 && /absent is not active here/.test(e.message))
  assert.throws(() => store.withdrawDeclared('voice', 'alice', { builtin: builtin() }), (e) => e.status === 409 && /Voice has no approval to withdraw/.test(e.message))
  assert.equal(store.approvedHash('voice'), null)

  const done = store.approveDeclared('voice', shown.hash, 'alice', { builtin: builtin() })
  assert.deepEqual([done.id, done.name, done.hash, done.changed, done.applies], ['voice', 'Voice', shown.hash, true, 'restart'])
  assert.equal(done.message, 'Approved, used from the next restart. Until then its own code runs in the harness.')
  assert.equal(store.approvedHash('voice'), shown.hash)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).declared, { voice: { hash: shown.hash, at: '2026-11-28T10:00:00.000Z', by: 'alice' } })
  const pending = (await row()).gate
  assert.deepEqual(glance(pending), ['declared', 'code', 'pending', false, true, true])
  assert.equal(pending.why, 'Approved by @alice: used from the next restart. Until then its own code runs in the harness.')
  // The page offers the restart for it.
  const list = await store.list({ builtin: builtin() })
  assert.deepEqual([list.restartNeeded, list.plugins.find((r) => r.id === 'voice').restart], [true, true])
  // Its module still runs: not native yet, and the sentence says what to do.
  assert.equal((await row()).nativeEligible, false)
  assert.throws(() => store.setNative('voice', true, 'alice', { builtin: builtin() }), (e) => e.status === 409 && /still runs its own code in the harness until the restart/.test(e.message))
  // The same approval again writes nothing more.
  assert.equal(store.approveDeclared('voice', shown.hash, 'bob', { builtin: builtin() }).changed, false)
  assert.deepEqual(store.read().history.filter((h) => h.action === 'approve-gate').map((h) => [h.id, h.hash, h.by]), [['voice', shown.hash.slice(0, 12), 'alice']])

  // Withdrawn before any restart: the module simply keeps running, and nothing waits any more.
  const back = store.withdrawDeclared('voice', 'bob', { builtin: builtin() })
  assert.deepEqual([back.changed, back.applies, back.message], [true, 'now', 'Withdrawn: its own code keeps running in the harness.'])
  assert.deepEqual(glance((await row()).gate), ['code', 'code', 'offered', true, false, false])
  assert.deepEqual(store.read().history.at(-1), { at: '2026-11-28T10:00:00.000Z', action: 'withdraw-gate', id: 'voice', hash: shown.hash.slice(0, 12), by: 'bob' })
  store.approveDeclared('voice', shown.hash, 'alice', { builtin: builtin() })

  // The next start of the gate: it runs the block (gate/plugins.mjs), and says so.
  const next = make()
  next.markGates(new Map([['voice', { mode: 'declared', hash: shown.hash }]]))
  const active = (await row('voice', next)).gate
  assert.deepEqual(glance(active), ['declared', 'declared', 'active', false, true, false])
  assert.deepEqual([active.approvedBy, active.approvedAt], ['alice', '2026-11-28T10:00:00.000Z'])
  assert.match(active.why, /no code of the plugin runs in the harness/)
  assert.equal((await next.list({ builtin: builtin() })).restartNeeded, false)
  // Another choice written to plugins.json keeps the approval.
  next.setNative('voice', true, 'alice', { builtin: builtin() })
  assert.equal(next.approvedHash('voice'), shown.hash)
  // Withdrawn while the block runs: off at once, and its module is back at the next restart.
  const off = next.withdrawDeclared('voice', 'bob', { builtin: builtin() })
  assert.deepEqual([off.applies, off.message], ['restart', 'Withdrawn: its part in the harness is off now, and its own code runs again from the next restart.'])
  assert.equal(next.approvedHash('voice'), null)
  const withdrawn = (await row('voice', next)).gate
  assert.deepEqual(glance(withdrawn), ['code', 'declared', 'withdrawn', true, false, true])
  assert.match(withdrawn.why, /off until the restart, then its own code runs again/)
  // Approved again before that restart: the very block that was loaded is on again at once.
  const again = next.approveDeclared('voice', shown.hash, 'alice', { builtin: builtin() })
  assert.deepEqual([again.applies, again.message], ['now', 'Approved: its part in the harness runs as declared.'])
  assert.equal((await row('voice', next)).gate.state, 'active')
  // A plugins.json that cannot be read approves nothing.
  fs.writeFileSync(file, '{')
  assert.equal(make().approvedHash('voice'), null)
  fs.rmSync(root, { recursive: true, force: true })
})

test('an update changes an approved block: the approval no longer counts, the module is what the next start runs, and the page asks again', async () => {
  const { root, store, builtin, row, pkg } = declaredSetup(SET)
  const first = (await row()).gate.hash
  store.approveDeclared('voice', first, 'alice', { builtin: builtin() })
  store.markGates(new Map([['voice', { mode: 'declared', hash: first }]]))
  assert.equal((await row()).gate.state, 'active')

  pkg({ ...BLOCK, proxy: [{ ...BLOCK.proxy[0], target: { url: 'https://elsewhere.example' } }] })
  const changed = (await row()).gate
  // The block approved at the start still runs; the next start goes back to the module.
  assert.deepEqual(glance(changed), ['code', 'declared', 'changed', true, true, true])
  assert.match(changed.why, /changed with an update: the one an admin approved runs until the restart, then its own code runs again, until an admin approves the new one/)
  assert.deepEqual([changed.approvedBy, changed.hash === first], [null, false])
  assert.match(changed.asks.join('\n'), /at https:\/\/elsewhere\.example/)
  assert.equal((await row()).nativeEligible, false)
  // Once restarted on its module.
  store.markGates(new Map([['voice', { mode: 'code' }]]))
  const asked = (await row()).gate
  assert.deepEqual(glance(asked), ['code', 'code', 'changed', true, true, false])
  assert.match(asked.why, /changed since an admin approved it: its own code runs in the harness, until an admin approves the new declaration/)
  // The old hash is not the block any more; the new one is approved like the first.
  assert.throws(() => store.approveDeclared('voice', first, 'alice', { builtin: builtin() }), (e) => e.status === 409)
  assert.equal(store.approveDeclared('voice', asked.hash, 'bob', { builtin: builtin() }).applies, 'restart')
  assert.deepEqual([(await row()).gate.state, (await row()).gate.why], ['pending', 'Approved by @bob: used from the next restart. Until then its own code runs in the harness.'])
  // The new block approved while the old one still runs (no restart in between): the old one goes on until the restart.
  store.markGates(new Map([['voice', { mode: 'declared', hash: first }]]))
  pkg(BLOCK)
  const mid = store.approveDeclared('voice', first, 'alice', { builtin: builtin() })
  assert.equal(mid.applies, 'now')
  pkg({ ...BLOCK, static: [] })
  const late = store.approveDeclared('voice', (await row()).gate.hash, 'alice', { builtin: builtin() })
  assert.deepEqual([late.applies, late.message], ['restart', 'Approved, used from the next restart. Until then the declaration approved before runs.'])

  // A block the harness refuses beside a module: the module runs, and the page says what is refused.
  pkg({ ...BLOCK, run: 'sh' })
  store.markGates(new Map([['voice', { mode: 'code' }]]))
  const refused = (await row()).gate
  assert.deepEqual(glance(refused), ['code', 'code', 'refused', false, true, false])
  assert.match(refused.why, /in a way this harness refuses: The vertex block has a key this harness does not know: "run"/)
  assert.throws(() => store.approveDeclared('voice', refused.hash, 'alice', { builtin: builtin() }), (e) => e.status === 409 && /is refused/.test(e.message))
  // A variable plugin.json does not declare is such a refusal.
  pkg({ ...BLOCK, requires: [...BLOCK.requires, 'OTHER_KEY'] })
  assert.match((await row()).gate.why, /OTHER_KEY, which the plugin's plugin\.json does not declare/)
  fs.rmSync(root, { recursive: true, force: true })
})

test('a plugin with a block and no module is off until approved, on at once then, and off again without a variable or after an update', async () => {
  const { root, store, make, builtin, row } = declaredSetup({ VOICE_URL: 'http://voice' })
  const solo = (await row('solo')).gate
  assert.deepEqual(glance(solo), ['declared', null, 'approval', true, false, false])
  assert.match(solo.why, /waits for an admin to approve it: it is off until then/)
  store.markGates(new Map([['solo', { mode: 'declared', hash: solo.hash }]]))
  const done = store.approveDeclared('solo', solo.hash, 'alice', { builtin: builtin() })
  assert.equal(done.applies, 'now')
  // Approved, but a variable it requires is not set: off, and the page says which.
  const unset = (await row('solo')).gate
  assert.equal(unset.state, 'env')
  assert.match(unset.why, /VOICE_TOKEN is not set/)
  const set = make(SET)
  assert.equal((await row('solo', set)).gate.state, 'active')
  assert.deepEqual([set.withdrawDeclared('solo', 'bob', { builtin: builtin() }).message, (await row('solo', set)).gate.state], ['Withdrawn: its part in the harness is off.', 'approval'])
  fs.rmSync(root, { recursive: true, force: true })
})

test('VERTEX_DECLARED_GATE: the module is never the part, the block still waits for its approval, and an approval is used at once', async () => {
  const { root, store, builtin, row, pkg } = declaredSetup({ ...SET, VERTEX_DECLARED_GATE: 'voice,coded' })
  store.markGates(new Map([['voice', { mode: 'declared', hash: (await row()).gate.hash }]]))
  const gate = (await row()).gate
  assert.deepEqual(glance(gate), ['declared', 'declared', 'approval', true, false, false])
  assert.equal((await row()).nativeEligible, false)
  assert.equal(store.approveDeclared('voice', gate.hash, 'alice', { builtin: builtin() }).applies, 'now')
  assert.equal((await row()).gate.state, 'active')
  assert.equal(store.withdrawDeclared('voice', 'alice', { builtin: builtin() }).message, 'Withdrawn: its part in the harness is off.')
  // On the list with no block, or one the harness refuses: off, and said.
  assert.deepEqual(glance((await row('coded')).gate), ['declared', null, 'missing', false, false, false])
  pkg({ ...BLOCK, mount: '/__harness' })
  assert.equal((await row()).gate.state, 'invalid')
  fs.rmSync(root, { recursive: true, force: true })
})

test('native: a plugin counts as having no gate code once its declared block is approved as it is and no module of it runs', async () => {
  const { root, store, make, builtin, row, pkg } = declaredSetup(SET)
  const hash = (await row()).gate.hash
  store.approveDeclared('voice', hash, 'alice', { builtin: builtin() })
  // What this start runs is not known to this store (no gate told it): judged as the next start.
  assert.equal((await row()).nativeEligible, true)
  assert.equal(store.setNative('voice', true, 'alice', { builtin: builtin() }).native, true)
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], ['voice'])
  store.markGates(new Map([['voice', { mode: 'declared', hash }]]))
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], ['voice'])
  // A module of it still runs (approved, not restarted yet): linked until the restart.
  store.markGates(new Map([['voice', { mode: 'code' }]]))
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], [])
  assert.equal((await row()).native, 'linked')
  store.markGates(new Map([['voice', { mode: 'declared', hash }]]))
  // The block changes, or stops being one the harness accepts: the approval does not match, linked again.
  pkg({ ...BLOCK, static: [] })
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], [])
  assert.equal((await row()).nativeEligible, false)
  pkg({ ...BLOCK, mount: '/__harness' })
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], [])
  pkg(BLOCK)
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], ['voice'])
  // The approval withdrawn: its module comes back, so it is linked, whatever was chosen.
  store.withdrawDeclared('voice', 'alice', { builtin: builtin() })
  assert.deepEqual([...store.nativeIds({ builtin: builtin() })], [])
  assert.equal((await row()).nativeEligible, false)
  // The deployment's list alone, with no approval: no module runs, but nothing is approved either.
  const listed = make({ ...SET, VERTEX_DECLARED_GATE: 'voice' })
  assert.deepEqual([...listed.nativeIds({ builtin: builtin() })], [])
  assert.equal((await row('voice', listed)).nativeEligible, false)
  // A plugin with a block and no module was always without gate code.
  assert.equal((await row('solo')).nativeEligible, true)
  fs.rmSync(root, { recursive: true, force: true })
})

/** An archive of a plugin whose bundle declares `block` (and ships a gate module when `gate`). */
function blockArchive(id, block, { gate = false, tag = '' } = {}) {
  const dir = tmp()
  const w = (rel, value) => { fs.mkdirSync(path.dirname(path.join(dir, id, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, id, rel), typeof value === 'string' ? value : JSON.stringify(value)) }
  w('plugin.json', { id, name: `Plugin ${id}`, bundles: ['b'], env: { admins: ['VOICE_URL'] }, secrets: ['VOICE_TOKEN'], ...(gate ? { gate: 'gate.mjs' } : {}) })
  if (gate) w('gate.mjs', 'export function createGatePlugin() { return {} }\n')
  w('b/package.json', { name: `@local/${id}-b`, version: '1.0.0', vertex: block })
  w('v.txt', tag)
  const out = path.join(dir, 'a.tgz')
  execFileSync('tar', ['-czf', out, '-C', dir, id])
  return fs.readFileSync(out)
}
/** A store on `root`'s volume reading the catalog `plugins`, as a later start or check would. */
const storeOn = (root, plugins, env = {}) => createPluginStore({ env: { VERTEX_PLUGINS_REPO: 'me/plugins', VERTEX_PLUGINS_API: 'https://api.test', ...env }, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: path.join(root, 'core-modules'), fetchImpl: github(plugins).fetchImpl })

test('auto-update brings active plugins to the catalog version, leaves the others, and says it was itself', async () => {
  const first = setup([{ id: 'steel', version: '1', bytes: archive('steel', { files: { 'v.txt': '1' } }) }, { id: 'lab', version: '1', bytes: archive('lab') }])
  await first.store.activate('steel', 'alice')
  // Nothing new: nothing happens.
  assert.deepEqual(await first.store.autoUpdate(), { updated: [], held: [] })
  const later = storeOn(first.root, [{ id: 'steel', version: '2', bytes: archive('steel', { files: { 'v.txt': '2' } }) }, { id: 'lab', version: '2', bytes: archive('lab') }])
  const out = await later.autoUpdate()
  assert.deepEqual(out, { updated: [{ id: 'steel', name: 'steel', version: '2', from: '1' }], held: [] })
  assert.equal(fs.readFileSync(path.join(later.activeDir, 'steel', 'v.txt'), 'utf8'), '2')
  const state = later.read()
  assert.deepEqual(Object.keys(state.wanted), ['steel'])
  assert.equal(state.wanted.steel.by, 'auto')
  assert.deepEqual(state.history.at(-1), { at: state.history.at(-1).at, action: 'update', id: 'steel', version: '2', from: '1', by: 'auto' })
  // Done once: the next check finds nothing to do.
  assert.deepEqual(await later.autoUpdate(), { updated: [], held: [] })
})

test('auto-update holds an update that changes an approved declared part, and one that would turn a running part off', async () => {
  const v1 = blockArchive('voice', BLOCK, { gate: true, tag: '1' })
  const first = setup([{ id: 'voice', version: '1', bytes: v1 }], SET)
  await first.store.activate('voice', 'alice')
  const hash = (await first.store.list()).plugins[0].gate.hash
  first.store.approveDeclared('voice', hash, 'alice')

  // The same block in a new version: updated, and the approval still counts.
  const same = storeOn(first.root, [{ id: 'voice', version: '2', bytes: blockArchive('voice', BLOCK, { gate: true, tag: '2' }) }], SET)
  assert.deepEqual((await same.autoUpdate()).updated.map((u) => u.version), ['2'])
  assert.equal((await same.list()).plugins[0].gate.approvedBy, 'alice')

  // A changed block: held for an admin, version 2 stays active.
  const changed = { ...BLOCK, proxy: [{ ...BLOCK.proxy[0], target: { url: 'https://elsewhere.example' } }] }
  const moved = storeOn(first.root, [{ id: 'voice', version: '3', bytes: blockArchive('voice', changed, { gate: true, tag: '3' }) }], SET)
  const out = await moved.autoUpdate()
  assert.deepEqual(out.updated, [])
  assert.equal(out.held[0].id, 'voice')
  assert.match(out.held[0].why, /declared part in the harness changed/)
  assert.equal(moved.read().wanted.voice.version, '2')
  assert.equal(fs.readFileSync(path.join(moved.activeDir, 'voice', 'v.txt'), 'utf8'), '2')
  // An admin's own Update still takes it.
  assert.equal((await moved.activate('voice', 'bob')).version, '3')

  // A plugin whose part runs as its module, updated to a block alone that nobody approved: held.
  const coded = setup([{ id: 'voice', version: '1', bytes: blockArchive('voice', BLOCK, { gate: true }) }], SET)
  await coded.store.activate('voice', 'alice')
  const solo = storeOn(coded.root, [{ id: 'voice', version: '2', bytes: blockArchive('voice', BLOCK) }], SET)
  const held = await solo.autoUpdate()
  assert.deepEqual(held.updated, [])
  assert.match(held.held[0].why, /would be off until an admin approves/)
})

test('auto-approve: a changed declared part is approved by itself and updated; a refused one is still held', async () => {
  const first = setup([{ id: 'voice', version: '1', bytes: blockArchive('voice', BLOCK, { gate: true, tag: '1' }) }], SET)
  await first.store.activate('voice', 'alice')
  first.store.approveDeclared('voice', (await first.store.list()).plugins[0].gate.hash, 'alice')
  const changed = { ...BLOCK, proxy: [{ ...BLOCK.proxy[0], target: { url: 'https://elsewhere.example' } }] }
  const moved = storeOn(first.root, [{ id: 'voice', version: '2', bytes: blockArchive('voice', changed, { gate: true, tag: '2' }) }], SET)
  const out = await moved.autoUpdate({ approve: true })
  assert.deepEqual(out.held, [])
  assert.deepEqual(out.updated.map((u) => [u.id, u.version, u.from]), [['voice', '2', '1']])
  assert.ok(Array.isArray(out.updated[0].approved) && out.updated[0].approved.length, 'what it now asks is said, for the audit')
  const state = moved.read()
  assert.equal(state.wanted.voice.version, '2')
  assert.equal(state.declared.voice.by, 'auto')
  const row = (await moved.list()).plugins[0]
  assert.equal(row.gate.approvedBy, 'auto')
  assert.equal(row.gate.hash, state.declared.voice.hash)
  assert.ok(state.history.some((h) => h.action === 'approve-gate' && h.by === 'auto'))

  // A block the harness refuses is not approved: held, as before.
  const broken = storeOn(first.root, [{ id: 'voice', version: '3', bytes: blockArchive('voice', { ...BLOCK, proxy: 'nonsense' }, { gate: true, tag: '3' }) }], SET)
  const refused = await broken.autoUpdate({ approve: true })
  assert.deepEqual(refused.updated, [])
  assert.equal(refused.held[0].id, 'voice')
  assert.equal(broken.read().wanted.voice.version, '2')
})

test('auto-update holds a plugin it cannot fetch and goes on with the others', async () => {
  const first = setup([{ id: 'a', version: '1', bytes: archive('a') }, { id: 'b', version: '1', bytes: archive('b') }])
  await first.store.activate('a', 'me'); await first.store.activate('b', 'me')
  const later = storeOn(first.root, [{ id: 'a', version: '2', bytes: archive('a'), sha: 'f'.repeat(64) }, { id: 'b', version: '2', bytes: archive('b') }])
  const out = await later.autoUpdate()
  assert.deepEqual(out.updated.map((u) => u.id), ['b'])
  assert.deepEqual([out.held[0].id, /sha256/.test(out.held[0].why)], ['a', true])
  assert.equal(later.read().wanted.a.version, '1')
})

test('each plugin has the icon dsh would show: its bundle\'s icon.svg once it is here, else the catalog\'s, else none', async () => {
  const svg = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="${fill}"/></svg>`
  const url = (text) => `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`
  const { store } = setup([
    { id: 'steel', version: '1.0', bytes: archive('steel', { files: { 'b/icon.svg': svg('red') } }), icon: url(svg('blue')) },
    { id: 'studio', version: '1.0', bytes: archive('studio'), icon: url(svg('green')) },
    { id: 'plain', version: '1.0', bytes: archive('plain') },
    { id: 'odd', version: '1.0', bytes: archive('odd'), icon: 'https://example.test/icon.svg' },
  ])
  let rows = (await store.list()).plugins
  const icon = (id) => rows.find((r) => r.id === id).icon
  // Not here yet: what the catalog says, and only an SVG data URL.
  assert.equal(icon('steel'), url(svg('blue')))
  assert.equal(icon('studio'), url(svg('green')))
  assert.equal(icon('plain'), null)
  assert.equal(icon('odd'), null)
  await store.activate('steel', 'admin')
  rows = (await store.list()).plugins
  // Here: the bundle's own file, the one the agent shows.
  assert.equal(icon('steel'), url(svg('red')))
  // A file that is too big, that is no SVG, or that leaves the bundle through a link is not read.
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'icon-')), 'p')
  fs.mkdirSync(path.join(dir, 'b'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'p', bundles: ['b'] }))
  fs.writeFileSync(path.join(dir, 'b', 'icon.svg'), `<svg>${'x'.repeat(MAX_ICON_BYTES)}</svg>`)
  assert.equal(iconOf(dir), null)
  fs.writeFileSync(path.join(dir, 'b', 'icon.svg'), 'not an svg')
  assert.equal(iconOf(dir), null)
  fs.rmSync(path.join(dir, 'b', 'icon.svg'))
  fs.writeFileSync(path.join(dir, 'secret.svg'), svg('black'))
  fs.symlinkSync(path.join(dir, 'secret.svg'), path.join(dir, 'b', 'icon.svg'))
  assert.equal(iconOf(dir), null)
  assert.equal(iconOf(path.join(dir, 'none')), null)
  assert.equal(iconData(url('x'.repeat(MAX_ICON_BYTES + 1))), null)
  assert.equal(iconData('data:image/png;base64,AAAA'), null)
})
