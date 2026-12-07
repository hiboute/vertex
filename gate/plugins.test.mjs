import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { readDeclared } from './declared-gate.mjs'
import { createPluginSet, declaredGateIds, declaredSwitches, envFor, findPlugins, loadPlugins, readManifest } from './plugins.mjs'

function folder(t, plugins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugins-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const [name, files] of Object.entries(plugins)) {
    fs.mkdirSync(path.join(dir, name), { recursive: true })
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name, file)), { recursive: true })
      fs.writeFileSync(path.join(dir, name, file), typeof text === 'string' ? text : JSON.stringify(text))
    }
  }
  return dir
}

test('a folder of plugins: each plugin.json read and checked, the broken ones named with why, sorted by folder', (t) => {
  const dir = folder(t, {
    b: { 'plugin.json': { id: 'beta', name: ' Beta ', bundles: ['bundle'], gate: 'gate.mjs', env: { admins: ['BETA_URL'], everyone: ['BETA_MODE'] }, secrets: ['BETA_TOKEN'], switches: [{ id: 'beta', name: 'Beta', routes: ['/api/beta', 3], rows: ['Beta'] }] } },
    a: { 'plugin.json': { id: 'alpha' } },
    dup: { 'plugin.json': { id: 'alpha' } },
    escape: { 'plugin.json': { id: 'escape', bundles: ['../elsewhere'] } },
    badid: { 'plugin.json': { id: 'Not An Id' } },
    badjson: { 'plugin.json': '{' },
    notaplugin: { 'README.md': 'no plugin.json here' },
  })
  const { found, broken } = findPlugins(dir)
  assert.deepEqual(found.map((m) => m.id), ['alpha', 'beta'])
  const beta = found[1]
  assert.equal(beta.name, 'Beta')
  assert.deepEqual(beta.bundles, [path.join(dir, 'b', 'bundle')])
  assert.equal(beta.gate, path.join(dir, 'b', 'gate.mjs'))
  assert.deepEqual(beta.env, { admins: ['BETA_URL'], everyone: ['BETA_MODE'], program: [] })
  assert.deepEqual(beta.switches, [{ id: 'beta', name: 'Beta', routes: ['/api/beta'], rows: ['Beta'], plugin: 'beta' }])
  assert.equal(found[0].name, 'alpha')
  const why = Object.fromEntries(broken.map((b) => [path.basename(b.dir), b.why]))
  assert.deepEqual(Object.keys(why).sort(), ['badid', 'badjson', 'dup', 'escape'])
  assert.match(why.dup, /already has the id "alpha"/)
  assert.match(why.escape, /"bundles"/)
  // No folder at all: no plugin, and nothing broken.
  assert.deepEqual(findPlugins(path.join(dir, 'none')), { found: [], broken: [] })
})

test('the env of the deployment a dsh gets from the plugins: everyone\'s, and the admins\' for admins only; never an empty value', () => {
  const manifests = [{ env: { everyone: ['A', 'EMPTY'], admins: ['B'] } }, { env: { everyone: [], admins: ['C', 'MISSING'] } }]
  const env = { A: '1', B: '2', C: '3', EMPTY: '' }
  assert.deepEqual(envFor(manifests, { role: 'member' }, env), { A: '1' })
  assert.deepEqual(envFor(manifests, { role: 'admin' }, env), { A: '1', B: '2', C: '3' })
})

test('a gate part that fails to load is left out and said; the others load with the context and their manifest', async (t) => {
  const dir = folder(t, {
    ok: { 'plugin.json': { id: 'ok', gate: 'gate.mjs' }, 'gate.mjs': 'export function createGatePlugin(ctx) { return { links: () => ({ seen: ctx.marker + ":" + ctx.plugin.id }) } }' },
    none: { 'plugin.json': { id: 'none', gate: 'gate.mjs' }, 'gate.mjs': 'export const nothing = 1' },
    throws: { 'plugin.json': { id: 'throws', gate: 'gate.mjs' }, 'gate.mjs': 'export async function createGatePlugin() { throw new Error("no key") }' },
    plain: { 'plugin.json': { id: 'plain' } },
  })
  const errors = []
  const set = await loadPlugins({ manifests: findPlugins(dir).found, ctx: { marker: 'm' }, onError: (m, e) => errors.push([m.id, e.message]) })
  assert.deepEqual(set.ids(), ['ok', 'plain'])
  assert.deepEqual(set.links({}), { seen: 'm:ok' })
  assert.deepEqual(errors, [['none', 'gate.mjs exports no createGatePlugin'], ['throws', 'no key']])
})

test('what the gate asks of the plugins together: in order, the first that answers, and one plugin that throws never breaks another', async () => {
  const errors = []
  const calls = []
  const part = (id, more) => ({ manifest: { id, name: id, env: { everyone: [], admins: [] }, switches: [{ id, name: id }], secrets: [`${id.toUpperCase()}_KEY`] }, part: more })
  const set = createPluginSet([
    part('one', {
      cookies: ['one_cookie'], stripHeaders: ['X-One-'],
      publicRoute: () => { throw new Error('boom') },
      harnessRoute: async () => { calls.push('one'); return false },
      route: async () => { throw new Error('async boom') },
      view: () => { throw new Error('view boom') },
      env: () => ({ ONE: '1' }),
      attention: () => [{ id: 'a1' }],
      checks: [{ id: 'one-check' }],
      serving: { read: async () => ({ sparks: [] }) },
      console: () => null,
      stop: async () => { calls.push('stop one') },
    }),
    part('two', {
      publicRoute: () => true,
      harnessRoute: async () => { calls.push('two'); return true },
      route: async () => true,
      view: () => ({ ensure: async () => ({ port: 1 }) }),
      env: () => { throw new Error('env boom') },
      attention: async () => { throw new Error('attention boom') },
      console: () => ({ canAct: true }),
      revoke: () => { throw new Error('revoke boom') },
      stop: () => { calls.push('stop two') },
    }),
  ], { onError: (m, e, what) => errors.push(`${m.id}.${what}: ${e.message}`) })
  assert.deepEqual(set.cookies(), ['one_cookie'])
  assert.deepEqual(set.stripHeaders(), ['x-one-'])
  assert.deepEqual(set.switches().map((s) => s.id), ['one', 'two'])
  assert.deepEqual(set.secrets(), ['ONE_KEY', 'TWO_KEY'])
  assert.equal(await set.publicRoute({}, {}), true)
  assert.equal(await set.harnessRoute({}, {}, {}), true)
  assert.deepEqual(calls, ['one', 'two'])
  assert.equal(await set.route({}, {}, {}), true)
  assert.equal(typeof set.view({}, {}, {}).ensure, 'function')
  assert.deepEqual(set.env({ role: 'member' }), { ONE: '1' })
  assert.deepEqual(await set.attention('ada'), [{ id: 'a1' }])
  assert.deepEqual(set.checks().map((c) => c.id), ['one-check'])
  assert.deepEqual(await set.serving().read(), { sparks: [] })
  assert.deepEqual(set.console(), { canAct: true })
  set.revoke({})
  await set.stop()
  assert.deepEqual(calls.slice(2).sort(), ['stop one', 'stop two'])
  assert.deepEqual(errors, ['one.publicRoute: boom', 'one.route: async boom', 'one.view: view boom', 'two.env: env boom', 'two.attention: attention boom', 'two.revoke: revoke boom'])
})

test('readManifest says what is wrong in a sentence', (t) => {
  const dir = folder(t, { x: { 'plugin.json': { id: 'x', gate: '/etc/passwd' } }, y: { 'plugin.json': { id: 'y', env: { admins: ['lower'] } } }, z: { 'plugin.json': { id: 'z', switches: [{ id: 'z' }] } } })
  assert.throws(() => readManifest(path.join(dir, 'x')), /"gate" must be a file inside the plugin/)
  assert.throws(() => readManifest(path.join(dir, 'y')), /"env.admins" must be a list of names/)
  assert.throws(() => readManifest(path.join(dir, 'z')), /"switches" must be a list of \{id, name, \.\.\.\}/)
})

// A plugin with a gate module, and a bundle that declares the same part as a block.
const DECLARED_BLOCK = (mount = '/__d') => ({ schema: 1, mount, audience: 'admins', requires: ['D_URL'], proxy: [{ path: '/api', name: 'D', target: { env: 'D_URL' } }], switches: [{ id: 'd-switch', name: 'D', routes: [mount] }] })
const declaredPlugin = (id, vertex, { module = true } = {}) => ({
  'plugin.json': { id, ...(module ? { gate: 'gate.mjs' } : {}), bundles: ['b'], env: { admins: ['D_URL'] }, switches: [{ id: `${id}-own`, name: id }] },
  ...(module ? { 'gate.mjs': `export function createGatePlugin() { return { route: () => false, links: () => ({ ${JSON.stringify(id)}: 'code' }) } }` } : {}),
  'b/package.json': { name: `@local/${id}-b`, version: '1.0.0', ...(vertex === undefined ? {} : { vertex }) },
})
/** Loads the plugins of `dir`, and says which modules were imported. */
async function load(dir, declared) {
  const errors = [], imported = []
  const manifests = findPlugins(dir).found
  const set = await loadPlugins({ manifests, ctx: {}, onError: (m, e, what) => errors.push(`${m.id} (${what}): ${e.message}`), importer: (file) => { imported.push(path.relative(dir, file)); return import(pathToFileURL(file).href) }, declared })
  const ask = async (url, user = { role: 'admin' }) => {
    const res = { status: 0, writeHead(s) { this.status = s }, end() {}, headersSent: false }
    const answered = await set.route({ url, method: 'GET', headers: {} }, res, { user, access: {}, origin: 'https://h' })
    return [answered, res.status]
  }
  return { set, errors, imported, manifests, ask }
}
const D_ENV = { D_URL: 'http://127.0.0.1:1' }

test('which way a gate part runs is decided at the start: the module until an admin approved the block as it is, then the block and no module', async (t) => {
  const dir = folder(t, { one: declaredPlugin('one', DECLARED_BLOCK()), two: declaredPlugin('two', undefined) })
  let approved = null
  const declared = { ids: new Set(), approved: (id) => (id === 'one' ? approved : null), env: D_ENV }

  // Not approved, as by default: the modules are the parts, block or not, and the block adds no switch.
  const before = await load(dir, declared)
  assert.deepEqual(before.imported, ['one/gate.mjs', 'two/gate.mjs'])
  assert.deepEqual(before.errors, [])
  assert.deepEqual(before.set.declared(), [])
  assert.deepEqual(before.set.links({}), { one: 'code', two: 'code' })
  assert.deepEqual([...before.set.gates()], [['one', { mode: 'code' }], ['two', { mode: 'code' }]])
  assert.deepEqual(declaredSwitches(before.manifests, declared), [])
  // Without anything said about declared parts, the same.
  assert.deepEqual((await load(dir, null)).imported, ['one/gate.mjs', 'two/gate.mjs'])
  // An approval given while the module runs changes nothing for this start: the module goes on.
  const hash = readDeclared(before.manifests[0]).hash
  approved = hash
  assert.deepEqual(before.set.declared(), [])
  assert.deepEqual(before.set.links({}), { one: 'code', two: 'code' })
  assert.deepEqual(await before.ask('/__d/api/x'), [false, 0])

  // The next start: the block is the part, the module of `one` is not imported at all.
  const after = await load(dir, declared)
  assert.deepEqual(after.imported, ['two/gate.mjs'])
  assert.deepEqual(after.errors, [])
  assert.deepEqual(after.set.ids(), ['one', 'two'])
  assert.deepEqual(after.set.links({}), { two: 'code' })
  assert.deepEqual([...after.set.gates()], [['one', { mode: 'declared', hash }], ['two', { mode: 'code' }]])
  const [gate] = after.set.declared()
  assert.deepEqual([gate.id, gate.mount, gate.state().active], ['one', '/__d', true])
  assert.deepEqual(await after.ask('/__d'), [true, 302])
  assert.deepEqual(await after.ask('/__d', { role: 'member' }), [true, 404])
  assert.deepEqual(await after.ask('/elsewhere'), [false, 0])
  assert.deepEqual(declaredSwitches(after.manifests, declared), [{ id: 'd-switch', name: 'D', routes: ['/__d'], rows: [], plugin: 'one' }])
  // An update's new block approved meanwhile (it waits for its restart): the one approved at the start goes on.
  approved = 'f'.repeat(64)
  assert.equal(gate.state().active, true)
  assert.deepEqual(await after.ask('/__d'), [true, 302])
  // The approval withdrawn: off at once.
  approved = null
  assert.equal(gate.state().code, 'approval')
  assert.deepEqual(await after.ask('/__d'), [true, 404])

  // A start with an approval of another block (an update changed it): back to the module.
  approved = 'f'.repeat(64)
  const stale = await load(dir, declared)
  assert.deepEqual(stale.imported, ['one/gate.mjs', 'two/gate.mjs'])
  assert.deepEqual(stale.set.declared(), [])
  assert.deepEqual(stale.errors, [])
})

test('a plugin that ships no gate module has only its block: off until approved, then on at once', async (t) => {
  const dir = folder(t, { solo: declaredPlugin('solo', DECLARED_BLOCK('/__solo'), { module: false }), bad: declaredPlugin('bad', { ...DECLARED_BLOCK('/__bad'), code: 'x' }, { module: false }), coded: declaredPlugin('coded', { ...DECLARED_BLOCK('/__coded'), code: 'x' }) })
  let approved = null
  const w = await load(dir, { ids: new Set(), approved: (id) => (id === 'solo' ? approved : null), env: D_ENV })
  // A refused block with a module beside it: the module runs, and nothing is wrong with that.
  assert.deepEqual(w.imported, ['coded/gate.mjs'])
  assert.deepEqual(w.errors, ['bad (declared gate): its declared part in the harness is refused, and is off: The vertex block has a key this harness does not know: "code"'])
  const [gate] = w.set.declared()
  assert.deepEqual([gate.id, gate.state().code], ['solo', 'approval'])
  // Its switches are not the harness's while its block is not approved as it is: a switch saved "off"
  // must never refuse the routes of a block nobody approved.
  const soloDeclared = (hash) => ({ ids: new Set(), approved: (id) => (id === 'solo' ? hash : null), env: D_ENV })
  assert.deepEqual(declaredSwitches(w.manifests, soloDeclared(null)), [])
  assert.deepEqual(declaredSwitches(w.manifests, soloDeclared('0'.repeat(64))), [])
  assert.deepEqual(declaredSwitches(w.manifests, { ...soloDeclared(null), ids: new Set(['solo']) }), [])
  assert.deepEqual(declaredSwitches(w.manifests, soloDeclared(gate.hash)).map((s) => [s.id, s.plugin]), [['d-switch', 'solo']])
  assert.deepEqual(await w.ask('/__solo/api/x'), [true, 404])
  approved = gate.hash
  assert.deepEqual(await w.ask('/__solo'), [true, 302])
  approved = '0'.repeat(64)
  assert.equal(gate.state().code, 'changed')
})

test('VERTEX_DECLARED_GATE keeps a module from ever loading: the block is the part, still off until approved; without a block the harness accepts the part is off and said', async (t) => {
  assert.deepEqual([...declaredGateIds({ VERTEX_DECLARED_GATE: ' one, Bad Id ,,three ' })], ['one', 'three'])
  assert.deepEqual([...declaredGateIds({})], [])
  const dir = folder(t, {
    one: declaredPlugin('one', DECLARED_BLOCK()),
    none: declaredPlugin('none', undefined),
    bad: declaredPlugin('bad', { ...DECLARED_BLOCK('/__bad'), code: './gate.mjs' }),
    undeclared: { ...declaredPlugin('undeclared', DECLARED_BLOCK('/__u')), 'plugin.json': { id: 'undeclared', gate: 'gate.mjs', bundles: ['b'] } },
    first: declaredPlugin('first', DECLARED_BLOCK('/__same')),
    second: declaredPlugin('second', DECLARED_BLOCK('/__same')),
    pages: { 'plugin.json': { id: 'pages', bundles: ['b'] }, 'b/package.json': { name: '@local/pages-b' } },
  })
  let approved = null
  const w = await load(dir, { ids: new Set(['one', 'none', 'bad', 'undeclared', 'first', 'second', 'pages']), approved: (id) => (id === 'one' ? approved : null), env: D_ENV })
  assert.deepEqual(w.imported, [])
  assert.deepEqual(w.set.ids(), ['bad', 'first', 'none', 'one', 'pages', 'second', 'undeclared'])
  assert.deepEqual(w.set.declared().map((g) => g.id), ['first', 'one'])
  assert.deepEqual(w.errors, [
    'bad (declared gate): its declared part in the harness is refused, and is off: The vertex block has a key this harness does not know: "code"',
    'none (declared gate): it is on VERTEX_DECLARED_GATE but none of its bundles declares a vertex block: its part in the harness is off',
    'second (declared gate): its declared part in the harness is off: /__same is already the plugin first\'s',
    'undeclared (declared gate): its declared part in the harness is refused, and is off: a name in "requires" names D_URL, which the plugin\'s plugin.json does not declare (env or secrets)',
  ])
  // Each one still gives its own switches and env (its pages go on).
  assert.deepEqual(w.set.switches().map((s) => s.id), ['bad-own', 'first-own', 'none-own', 'one-own', 'second-own'])
  // Off until approved, then on with no restart: no module was loaded that would have to stop.
  const one = w.set.declared().find((g) => g.id === 'one')
  assert.deepEqual(await w.ask('/__d/api/x'), [true, 404])
  approved = one.hash
  assert.deepEqual(await w.ask('/__d'), [true, 302])
})

// A plugin as Sparks: a module that gives the console, what serves, a check and a link, and a block that declares the same.
const CONSOLE_BLOCK = (key = 'sparkConsole') => ({ schema: 1, audience: 'admins', requires: ['C_URL'], console: { kind: 'spark-console', url: { env: 'C_URL' }, token: { env: 'C_TOKEN' } }, links: [{ key, target: { env: 'C_URL' } }], switches: [{ id: 'sparks', name: 'Sparks panel', routes: ['/api/spark-console'] }] })
const consolePlugin = (id, vertex, { module = true } = {}) => ({
  'plugin.json': { id, ...(module ? { gate: 'gate.mjs' } : {}), bundles: ['b'], env: { admins: ['C_URL', 'C_TOKEN'] }, secrets: ['C_TOKEN'] },
  ...(module ? { 'gate.mjs': 'export function createGatePlugin() { return { console: () => ({ from: "code" }), serving: { read: async () => ({ from: "code" }) }, checks: [{ id: "code-check", name: "c", run: async () => ({}) }], links: () => ({ sparkConsole: "code" }) } }' } : {}),
  'b/package.json': { name: `@local/${id}-b`, version: '1.0.0', vertex },
})

test('a block with a console and links is asked as a module is: what serves, the console, the checks and the links, and nothing once it is off', async (t) => {
  const dir = folder(t, { sparks: consolePlugin('sparks', CONSOLE_BLOCK()), voice: declaredPlugin('voice', DECLARED_BLOCK('/__voice')) })
  const env = { C_URL: 'http://127.0.0.1:9', C_TOKEN: 't', ...D_ENV }
  const hash = readDeclared(findPlugins(dir).found.find((m) => m.id === 'sparks')).hash
  let approved = null
  const declared = { ids: new Set(), approved: (id) => (id === 'sparks' ? approved : null), env }
  const admin = { login: 'a', role: 'admin' }, member = { login: 'm', role: 'member' }

  // Not approved: the module, as before.
  const before = await load(dir, declared)
  assert.deepEqual(before.imported, ['sparks/gate.mjs', 'voice/gate.mjs'])
  assert.deepEqual([before.set.console(), await before.set.serving().read(), before.set.checks().map((c) => c.id), before.set.links(admin)], [{ from: 'code' }, { from: 'code' }, ['code-check'], { sparkConsole: 'code', voice: 'code' }])

  // Approved as it is: the block, and no module of that plugin.
  approved = hash
  const after = await load(dir, declared)
  assert.deepEqual([after.imported, after.errors], [['voice/gate.mjs'], []])
  assert.deepEqual([...after.set.gates()], [['sparks', { mode: 'declared', hash }], ['voice', { mode: 'code' }]])
  assert.equal(after.set.console().canAct, true)
  assert.equal(typeof after.set.serving().read, 'function')
  assert.deepEqual(after.set.checks().map((c) => [c.id, c.name]), [['sparks', 'Sparks panel (Spark Console)']])
  assert.deepEqual(after.set.links(admin), { sparkConsole: 'http://127.0.0.1:9', voice: 'code' })
  assert.deepEqual(after.set.links(member), { sparkConsole: null, voice: 'code' })
  // It answers no address: a request goes on to the person's dsh.
  assert.deepEqual(await after.ask('/api/spark-console/state'), [false, 0])
  assert.deepEqual(await after.ask('/__sparks/'), [false, 0])
  assert.deepEqual(declaredSwitches(after.manifests, declared), [{ id: 'sparks', name: 'Sparks panel', routes: ['/api/spark-console'], rows: [], plugin: 'sparks' }])
  // The variables a dsh gets are plugin.json's, whichever way the part runs.
  assert.deepEqual([after.set.env(admin), after.set.env(member), before.set.env(admin)], [envFor(after.manifests, admin, process.env), {}, envFor(before.manifests, admin, process.env)])

  // The approval withdrawn: off at once, and the harness knows no console, as without the plugin.
  approved = null
  assert.deepEqual([after.set.console(), after.set.serving(), after.set.links(admin)], [null, null, { voice: 'code' }])
  assert.equal((await after.set.checks()[0].run()).state, 'off')
  approved = hash
  assert.equal(typeof after.set.serving().read, 'function')
  // The address taken away: the same.
  env.C_URL = ''
  assert.deepEqual([after.set.console(), after.set.serving(), after.set.links(admin)], [null, null, { voice: 'code' }])
})

test('a link key is one declared block\'s: a second plugin that declares it is off and said; without any plugin nothing is known', async (t) => {
  const dir = folder(t, { first: consolePlugin('first', CONSOLE_BLOCK(), { module: false }), second: consolePlugin('second', CONSOLE_BLOCK(), { module: false }), third: consolePlugin('third', CONSOLE_BLOCK('otherKey'), { module: false }) })
  const hashes = Object.fromEntries(findPlugins(dir).found.map((m) => [m.id, readDeclared(m).hash]))
  const w = await load(dir, { ids: new Set(), approved: (id) => hashes[id], env: { C_URL: 'https://console.example', C_TOKEN: '' } })
  assert.deepEqual(w.errors, ['second (declared gate): its declared part in the harness is off: the link "sparkConsole" is already the plugin first\'s'])
  assert.deepEqual(w.set.declared().map((g) => g.id), ['first', 'third'])
  assert.deepEqual(w.set.links({ role: 'admin' }), { sparkConsole: 'https://console.example', otherKey: 'https://console.example' })
  // The first plugin with a console is the one the harness reads.
  assert.equal(w.set.console().canAct, false)
  assert.deepEqual(w.set.checks().map((c) => c.id), ['first', 'third'])
  const none = createPluginSet([])
  assert.deepEqual([none.console(), none.serving(), none.checks(), none.links({ role: 'admin' })], [null, null, [], {}])
})
