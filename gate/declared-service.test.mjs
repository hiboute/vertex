// A plugin's own program in its declared block (gate/declared-gate.mjs): "service", a proxy "at" an
// address of the plugin's own with the gate's word for who asks, and a link the part works without.
// What is checked here is the block; the blocks written before these keys read as before, to the letter.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CORE_API, MAX_BODY, blockHash, declaredState, describeBlock, readDeclared, validateBlock } from './declared-gate.mjs'
import { loadPlugins } from './plugins.mjs'

// A block as the Steel plugin's: no mount, its panel's address answered by its own program.
const BLOCK = () => ({
  schema: 1,
  audience: 'admins',
  requires: ['STEEL_API_URL'],
  service: { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL', 'STEEL_OPERATOR_PROXY_SECRET'] },
  proxy: [{ at: '/api/steel-browser', except: ['/snapshot', '/comment/send'], name: 'Steel panel', target: { service: true }, attest: { claims: ['id', 'login', 'role'] }, maxBody: 65536, idleTimeout: 0 }],
  links: [{ key: 'steelViewer', target: { env: 'STEEL_VIEWER_URL', optional: true } }],
})
const change = (fn) => { const b = BLOCK(); fn(b); return b }
const DECLARED = ['STEEL_API_URL', 'STEEL_VIEWER_URL', 'STEEL_OPERATOR_PROXY_SECRET']
const OWN = { declaredEnv: DECLARED, bundles: ['steel-browser'], id: 'steel' }

test('a block may declare the plugin\'s own program, a proxy at its own address and an optional link', () => {
  const spec = validateBlock(BLOCK(), OWN)
  assert.deepEqual(spec, {
    schema: 1, mount: null, audience: 'admins', requires: ['STEEL_API_URL'],
    proxy: [{ at: '/api/steel-browser', except: ['/snapshot', '/comment/send'], name: 'Steel panel', target: { service: true }, bearer: null, idleTimeout: 0, attest: { claims: ['id', 'login', 'role'] }, maxBody: 65536 }],
    static: [], switches: [],
    links: [{ key: 'steelViewer', target: { env: 'STEEL_VIEWER_URL', optional: true } }],
    console: null,
    service: { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL', 'STEEL_OPERATOR_PROXY_SECRET'] },
  })
  // The defaults: nothing left to the dsh, five quiet minutes, no variable for the program.
  const small = validateBlock({ schema: 1, audience: 'admins', service: { name: 'P', entry: 'bin/run.mjs' }, proxy: [{ at: '/api/steel-browser', name: 'P', target: { service: true }, attest: { claims: ['role'] }, maxBody: 1 }] }, OWN)
  assert.deepEqual(small.proxy, [{ at: '/api/steel-browser', except: [], name: 'P', target: { service: true }, bearer: null, idleTimeout: 300, attest: { claims: ['role'] }, maxBody: 1 }])
  assert.deepEqual(small.service, { name: 'P', entry: 'bin/run.mjs', env: [] })
  assert.equal(validateBlock(change((b) => { b.proxy[0].maxBody = 1048576 }), OWN).proxy[0].maxBody, MAX_BODY)
  assert.deepEqual(validateBlock(change((b) => { b.proxy[0].attest.claims = ['accessEmail', 'role', 'login', 'id'] }), OWN).proxy[0].attest.claims, ['accessEmail', 'role', 'login', 'id'])
  // Under a mount too: "path", as any other proxy, with the same word for who asks.
  const mounted = validateBlock(change((b) => { b.mount = '/__steel'; delete b.proxy[0].at; delete b.proxy[0].except; b.proxy[0].path = '/api' }), OWN)
  assert.deepEqual(mounted.proxy, [{ path: '/api', name: 'Steel panel', target: { service: true }, bearer: null, idleTimeout: 0, attest: { claims: ['id', 'login', 'role'] }, maxBody: 65536 }])
  // An optional link is not a reason for the part to be off: its variable is not required.
  assert.deepEqual(declaredState({ spec, hash: 'h', approvedHash: 'h', env: { STEEL_API_URL: 'http://steel' } }), { active: true })
  assert.equal(declaredState({ spec, hash: 'h', approvedHash: 'h', env: { STEEL_VIEWER_URL: 'https://v' } }).code, 'env')
  // Without the lists of the plugin (a caller that only checks the form), a name that is not the core's is taken.
  assert.ok(validateBlock(BLOCK()))
})

test('a program may ask for a folder of its own, to take over the one its plugin kept in the harness\'s data, and for more memory', () => {
  // None of the three is in the checked block unless written: a block without them is what it was.
  assert.deepEqual(Object.keys(validateBlock(BLOCK(), OWN).service), ['name', 'entry', 'env'])
  assert.deepEqual(validateBlock(change((b) => { b.service.data = true }), OWN).service, { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL', 'STEEL_OPERATOR_PROXY_SECRET'], data: {} })
  assert.deepEqual(validateBlock(change((b) => { b.service.data = { adopt: 'auth:steel' } }), OWN).service.data, { adopt: 'steel' })
  for (const memory of [64, 256, 1024, 2048]) assert.equal(validateBlock(change((b) => { b.service.memory = memory }), OWN).service.memory, memory)
  assert.deepEqual(validateBlock(change((b) => { b.service.memory = 1024; b.service.data = { adopt: 'auth:steel' } }), OWN).service, { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL', 'STEEL_OPERATOR_PROXY_SECRET'], memory: 1024, data: { adopt: 'steel' } })
  // A caller that only checks the form, without the plugin's id, takes any id; the supervisor still refuses another's (gate/services.mjs).
  assert.deepEqual(validateBlock(change((b) => { b.service.data = { adopt: 'auth:other' } })).service.data, { adopt: 'other' })
  const refused = [
    ...[63, 0, -256, 2049, 4096, 256.5, '512', null, true, Infinity, NaN].map((memory) => [(b) => { b.service.memory = memory }, /^"service"\.memory must be a whole number of MB from 64 to 2048$/]),
    ...[false, null, 'auth:steel', 1, [], ['auth:steel'], {}].map((data) => [(b) => { b.service.data = data }, /^"service"\.data must be true, or \{ "adopt": "auth:<the plugin's id>" \}$/]),
    [(b) => { b.service.data = { adopt: 'auth:steel', dir: '/data/auth' } }, /^"service"\.data has a key this harness does not know: "dir"$/],
    [(b) => { b.service.data = { path: '/data/auth' } }, /^"service"\.data has a key this harness does not know: "path"$/],
    ...['steel', 'auth:', 'auth:Steel', 'auth:steel/app.json', 'auth:../steel', 'auth:steel/..', 'auth:.', 'auth:..', 'data:steel', 'home:steel', '/data/auth/steel', 'auth:steel ', ' auth:steel', 'auth:tokens/x', 'AUTH:steel', `auth:${'a'.repeat(41)}`, 7, true, null, ['auth:steel']].map((adopt) => [(b) => { b.service.data = { adopt } }, /^"service"\.data\.adopt must be "auth:" and the plugin's own id, like auth:foundry$/]),
    // Another plugin's folder, and the harness's own state, are never a plugin's to take.
    ...['foundry', 'voicebox', 'superagent'].map((name) => [(b) => { b.service.data = { adopt: `auth:${name}` } }, new RegExp(`^"service"\\.data\\.adopt names the folder ${name}, which is not this plugin's: it may only take over its own, auth:steel$`)]),
    ...['tokens', 'secret'].map((name) => [(b) => { b.service.data = { adopt: `auth:${name}` } }, new RegExp(`^"service"\\.data\\.adopt names the folder ${name}, which is the harness's own: no plugin takes it over$`)]),
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(change(edit), OWN), (e) => why.test(e.message), `${edit}\n${why}`)
  // A plugin named like a folder of the harness's own does not own it for that: people's GitHub tokens are
  // in <auth dir>/tokens. Refused with the plugin's id, and by a caller that only checks the form.
  for (const name of ['tokens', 'secret']) {
    for (const own of [{ ...OWN, id: name }, undefined]) assert.throws(() => validateBlock(change((b) => { b.service.data = { adopt: `auth:${name}` } }), own), (e) => e.message === `"service".data.adopt names the folder ${name}, which is the harness's own: no plugin takes it over`, name)
  }
  // Read from the plugin itself, the id is the plugin's: no other folder passes.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-data-'))
  try {
    assert.deepEqual(readDeclared(plugin(root, 'steel', 'steel-browser', change((b) => { b.service.data = { adopt: 'auth:steel' } }))).spec.service.data, { adopt: 'steel' })
    assert.equal(readDeclared(plugin(root, 'thief', 'steel-browser', change((b) => { b.service.data = { adopt: 'auth:steel' } }))).error, '"service".data.adopt names the folder steel, which is not this plugin\'s: it may only take over its own, auth:thief')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
  // Each is another block to approve.
  for (const edit of [(b) => { b.service.data = true }, (b) => { b.service.data = { adopt: 'auth:steel' } }, (b) => { b.service.memory = 256 }]) assert.notEqual(blockHash(change(edit)), blockHash(BLOCK()), edit.toString())
  assert.notEqual(blockHash(change((b) => { b.service.memory = 512 })), blockHash(change((b) => { b.service.memory = 513 })))
})

test('every way the new keys can be wrong is refused with a sentence', () => {
  const refused = [
    // The program: a .mjs file of the plugin, and variables the plugin declares, never the harness's.
    [(b) => { b.service = 'service.mjs' }, /^"service" must be an object$/],
    [(b) => { b.service.args = ['--inspect'] }, /^"service" has a key this harness does not know: "args"$/],
    [(b) => { b.service.uid = 0 }, /^"service" has a key this harness does not know: "uid"$/],
    [(b) => { delete b.service.name }, /^"service"\.name must be a sentence of at most 60 characters$/],
    ...['../service.mjs', 'a/../service.mjs', '/opt/harness/gate.mjs', 'service.js', 'service', './service.mjs', 'a//b.mjs', '.mjs', 'a\\b.mjs', 'service.mjs ', '', 3, undefined, `${'a'.repeat(200)}.mjs`].map((entry) => [(b) => { b.service.entry = entry }, /^"service"\.entry must be a \.mjs file inside the plugin, like service\.mjs$/]),
    [(b) => { b.service.env = 'STEEL_API_URL' }, /^"service"\.env must be a list of at most 16$/],
    [(b) => { b.service.env = ['lower'] }, /^a name in "service"\.env must be the name of a variable \(capitals, digits and _\)$/],
    [(b) => { b.service.env = ['GITHUB_TOKEN'] }, /^a name in "service"\.env names GITHUB_TOKEN, a variable of the harness itself$/],
    [(b) => { b.service.env = ['VERTEX_ATTEST_KEY'] }, /^a name in "service"\.env names VERTEX_ATTEST_KEY, a variable of the harness itself$/],
    [(b) => { b.service.env = ['PATH'] }, /^a name in "service"\.env names PATH, a variable of the harness itself$/],
    [(b) => { b.service.env = ['NODE_OPTIONS'] }, /^a name in "service"\.env names NODE_OPTIONS, a variable of the harness itself$/],
    [(b) => { b.service.env = ['OTHER_PLUGIN_TOKEN'] }, /^a name in "service"\.env names OTHER_PLUGIN_TOKEN, which the plugin's plugin\.json does not declare \(env or secrets\)$/],
    [(b) => { b.service.env = ['STEEL_API_URL', 'STEEL_API_URL'] }, /^"service"\.env names a variable twice$/],
    [(b) => { b.proxy = [] }, /^"service" declares a program no "proxy" sends anything to: a proxy must name it \("target": \{ "service": true \}\)$/],
    // The target: the program the block declares, said one way only.
    [(b) => { delete b.service }, /^proxy 1\.target names the plugin's own program, which the block does not declare \("service"\)$/],
    [(b) => { b.proxy[0].target = { service: false } }, /^proxy 1\.target must be \{ "service": true \} and nothing else to name the plugin's own program$/],
    [(b) => { b.proxy[0].target = { service: 'steel' } }, /^proxy 1\.target must be \{ "service": true \} and nothing else/],
    [(b) => { b.proxy[0].target = { service: true, url: 'http://127.0.0.1:1' } }, /^proxy 1\.target must be \{ "service": true \} and nothing else/],
    [(b) => { b.proxy[0].target = { service: true, env: 'STEEL_API_URL' } }, /^proxy 1\.target must be \{ "service": true \} and nothing else/],
    [(b) => { b.proxy[0].target = { socket: '/run/x.sock' } }, /^proxy 1\.target has a key this harness does not know: "socket"$/],
    [(b) => { b.links[0].target = { service: true } }, /^link 1\.target has a key this harness does not know: "service"$/],
    // "at": one of the two, the plugin's own bundle, never the core's.
    [(b) => { b.proxy[0].path = '/api' }, /^proxy 1 has a "path" and an "at": it answers under the mount or at an address of its own, one of the two$/],
    ...['/api', '/api/', '/api/steel-browser/', '/api/steel-browser/sub', '/API/steel-browser', '/api/Steel', '/__steel', 'api/steel-browser', '/api/steel-browser?x=1', '/api/../steel-browser', '/api/..', '/api/%73teel', 7, null].map((at) => [(b) => { b.proxy[0].at = at }, /^proxy 1\.at must be \/api\/ and the name of one of the plugin's own bundles, like \/api\/steel-browser, or \/__harness\/api\/steel or \/__harness\/setup\/steel$/]),
    [(b) => { b.proxy[0].at = '/api/voice-studio' }, /^proxy 1\.at is \/api\/voice-studio, and voice-studio is not one of the plugin's own bundles \(steel-browser\)$/],
    ...[...CORE_API].map((name) => [(b) => { b.proxy[0].at = `/api/${name}` }, new RegExp(`^proxy 1\\.at cannot be /api/${name}, an address of the harness itself$`)]),
    [(b) => { b.proxy.push({ ...b.proxy[0] }) }, /^proxy 2\.at is \/api\/steel-browser, which another entry already answers$/],
    [(b) => { b.proxy[0].target = { env: 'STEEL_API_URL' }; delete b.proxy[0].attest; delete b.proxy[0].maxBody; delete b.proxy[0].except }, /^proxy 1\.at goes with a target that is the plugin's own program \(\{ "service": true \}\)$/],
    // "except": plain paths below it.
    [(b) => { b.proxy[0].except = '/snapshot' }, /^proxy 1\.except must be a list of at most 16$/],
    ...['/', 'snapshot', '/snapshot/', '/../workbench', '/a/../b', '/snapshot?x=1', '/a%2fb', '/a b', '', 5].map((e) => [(b) => { b.proxy[0].except = [e] }, /^proxy 1\.except must list plain paths below \/api\/steel-browser, like \/snapshot$/]),
    [(b) => { b.proxy[0].except = ['/snapshot', '/snapshot'] }, /^proxy 1\.except names \/snapshot twice$/],
    [(b) => { b.mount = '/__steel'; delete b.proxy[0].at; b.proxy[0].path = '/api' }, /^proxy 1\.except goes with "at": what is left to the person's dsh$/],
    // "attest": only for the plugin's own program, never beside a token, from the fixed list.
    [(b) => { delete b.proxy[0].attest }, /^proxy 1 sends requests to the plugin's own program: it needs "attest", the harness's word for who asks$/],
    [(b) => { b.proxy[0].bearer = { env: 'STEEL_API_URL' } }, /^proxy 1\.bearer cannot go with the plugin's own program: it is told who asks \("attest"\), and is given no token$/],
    [(b) => { b.proxy[0].attest = true }, /^proxy 1\.attest must be an object$/],
    [(b) => { b.proxy[0].attest.key = 'x' }, /^proxy 1\.attest has a key this harness does not know: "key"$/],
    ...[undefined, 'role', [], ['email'], ['role', 'name'], ['sub'], ['id', 'login', 'role', 'accessEmail', 'id'], [1]].map((claims) => [(b) => { b.proxy[0].attest = { claims } }, /^proxy 1\.attest\.claims must list what the program is told of the person, among id, login, role, accessEmail$/]),
    [(b) => { b.proxy[0].attest.claims = ['role', 'role'] }, /^proxy 1\.attest\.claims names a claim twice$/],
    ...[undefined, 0, -1, 1.5, '65536', 1048577, Infinity].map((maxBody) => [(b) => { b.proxy[0].maxBody = maxBody }, /^proxy 1\.maxBody must be a whole number of bytes from 1 to 1048576: it is required with "attest"$/]),
    [(b) => { b.proxy[0].idleTimeout = -1 }, /^proxy 1\.idleTimeout/],
    [(b) => { b.proxy[0].name = '' }, /^proxy 1\.name/],
    // An optional link names a variable the plugin declares, and only a variable.
    [(b) => { b.links[0].target.optional = false }, /^link 1\.target\.optional can only be true$/],
    [(b) => { b.links[0].target = { url: 'https://viewer.example', optional: true } }, /^link 1\.target\.optional goes with \{ "env": NAME \}: an address written in the block is always there$/],
    [(b) => { b.links[0].target = { env: 'UNDECLARED_URL', optional: true } }, /^link 1\.target\.env names UNDECLARED_URL, which the plugin's plugin\.json does not declare \(env or secrets\)$/],
    [(b) => { b.links[0].target = { env: 'SESSION_SECRET', optional: true } }, /^link 1\.target\.env names SESSION_SECRET, a variable of the harness itself$/],
    [(b) => { b.links[0].target = { env: 'STEEL_VIEWER_URL' } }, /^link 1\.target names STEEL_VIEWER_URL, which "requires" does not list$/],
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(change(edit), OWN), (e) => why.test(e.message), `${edit}\n${why}`)
  // On a proxy to an address elsewhere, each of the new keys is refused: they belong to the plugin's own program.
  const elsewhere = () => ({ schema: 1, mount: '/__thing', audience: 'admins', requires: ['STEEL_API_URL'], proxy: [{ path: '/api', name: 'Thing', target: { env: 'STEEL_API_URL' } }] })
  for (const [key, value] of [['at', '/api/steel-browser'], ['except', ['/x']], ['attest', { claims: ['role'] }], ['maxBody', 100]]) {
    const b = elsewhere()
    b.proxy[0][key] = value
    if (key === 'at') delete b.proxy[0].path
    assert.throws(() => validateBlock(b, OWN), new RegExp(`^Error: proxy 1\\.${key} goes with a target that is the plugin's own program`), key)
  }
  // `optional` is a link's: a proxy's target has no such key.
  assert.throws(() => validateBlock({ ...elsewhere(), proxy: [{ path: '/api', name: 'Thing', target: { env: 'STEEL_API_URL', optional: true } }] }, OWN), /^Error: proxy 1\.target has a key this harness does not know: "optional"$/)
  // A proxy under a mount still needs the mount; one "at" an address does not.
  assert.throws(() => validateBlock(change((b) => { delete b.proxy[0].at; delete b.proxy[0].except; b.proxy[0].path = '/api' }), OWN), /"proxy" and "static" need a "mount"/)
  // A block that asks for nothing is still refused.
  assert.throws(() => validateBlock({ schema: 1, audience: 'admins', service: { name: 'P', entry: 'service.mjs' } }, OWN), /"service" declares a program no "proxy" sends anything to/)
})

test('the names under /api/ that are the core\'s cover every bundle the core ships and what the gate answers itself', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const unscoped = (name) => name.replace(/^@[^/]+\//, '')
  for (const { name } of JSON.parse(fs.readFileSync(path.join(root, 'roadmap-bundles.json'), 'utf8'))) assert.ok(CORE_API.has(unscoped(name)), name)
  // Every folder of the core that is a package of its own (a bundle, or the kit).
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || ['node_modules', 'plugins', 'tests', 'ios', 'docs'].includes(entry.name) || entry.name.startsWith('.')) continue
    let pkg
    try { pkg = JSON.parse(fs.readFileSync(path.join(root, entry.name, 'package.json'), 'utf8')) } catch { continue }
    if (typeof pkg.name === 'string' && pkg.name.startsWith('@local/')) assert.ok(CORE_API.has(unscoped(pkg.name)), `${entry.name}: ${pkg.name}`)
  }
  // gate/rooms.mjs, gate/shares.mjs and gate/compute.mjs answer these before a plugin is asked.
  for (const name of ['rooms', 'shares', 'compute', 'compute-admin']) assert.ok(CORE_API.has(name), name)
})

test('what the new keys ask is said in sentences, plain and exact', () => {
  const asks = describeBlock(validateBlock(BLOCK(), OWN))
  assert.deepEqual(asks, [
    'Needs STEEL_API_URL to be set.',
    'Starts the plugin\'s own program service.mjs as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given STEEL_API_URL, STEEL_OPERATOR_PROXY_SECRET and nothing else of the deployment. If it stops, the harness starts it again.',
    'It can reach the network like the harness itself.',
    'Answers /api/steel-browser/... itself, for admins only, in place of each person\'s dsh, except /api/steel-browser/snapshot, /api/steel-browser/comment/send, and sends it to that program with the harness\'s word for who asks (id, login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 64 KB.',
    'Gives the apps of admins, and nobody else\'s, the address in STEEL_VIEWER_URL, when it is set, to open themselves, as "steelViewer".',
  ])
  const bare = describeBlock(validateBlock(change((b) => { b.service.env = []; delete b.proxy[0].except; b.proxy[0].maxBody = 1000; b.proxy[0].attest.claims = ['accessEmail'] }), OWN)).join('\n')
  assert.match(bare, /It is given no variable and nothing else of the deployment\./)
  assert.match(bare, /Answers \/api\/steel-browser\/\.\.\. itself, for admins only, in place of each person's dsh, and sends it to that program with the harness's word for who asks \(accessEmail\), signed per request\./)
  // A size that is not a whole number of KB is said in bytes: exact either way.
  assert.match(bare, /A write must come from the harness's own pages and is at most 1000 bytes\./)
  assert.match(describeBlock(validateBlock(change((b) => { b.proxy[0].maxBody = MAX_BODY }), OWN)).join('\n'), /is at most 1 MB\./)
  const mounted = describeBlock(validateBlock(change((b) => { b.mount = '/__steel'; delete b.proxy[0].at; delete b.proxy[0].except; b.proxy[0].path = '/api' }), OWN))
  assert.equal(mounted[0], 'Answers /__steel and what is below it, for admins only: everyone else gets "not found".')
  assert.ok(mounted.includes('Sends /__steel/api/... to that program with the harness\'s word for who asks (id, login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 64 KB.'))
  // A folder of its own, the one it takes over, and its memory: each said only when asked, after the program and before what it answers.
  const data = 'Keeps its own files in a folder of the data volume that only it and the harness can open.'
  const adopt = 'Takes over the folder steel of the harness\'s own data, which this plugin kept there until now.'
  const lines = (edit) => describeBlock(validateBlock(change(edit), OWN))
  assert.deepEqual(lines((b) => { b.service.data = true }).slice(1, 5), [asks[1], asks[2], data, asks[3]])
  assert.deepEqual(lines((b) => { b.service.data = { adopt: 'auth:steel' } }).slice(3, 6), [data, adopt, asks[3]])
  assert.deepEqual(lines((b) => { b.service.memory = 2048 }).slice(3, 5), ['May use up to 2048 MB of memory.', asks[3]])
  assert.deepEqual(lines((b) => { b.service.memory = 64; b.service.data = { adopt: 'auth:steel' } }).slice(3, 7), [data, adopt, 'May use up to 64 MB of memory.', asks[3]])
  for (const line of asks) assert.doesNotMatch(line, /memory|data volume|Takes over/)
  // Any change to what is asked is another block to approve.
  for (const edit of [(b) => { b.service.entry = 'other.mjs' }, (b) => { b.service.env.push('STEEL_VIEWER_URL') }, (b) => { b.proxy[0].except.pop() }, (b) => { b.proxy[0].attest.claims.push('accessEmail') }, (b) => { b.proxy[0].maxBody = 65537 }, (b) => { delete b.links[0].target.optional }]) {
    assert.notEqual(blockHash(change(edit)), blockHash(BLOCK()), edit.toString())
  }
})

// The blocks of the Voicebox and Sparks plugins as they are (vertex-plugins, main), which admins
// approved by their hash: what the harness makes of them is, to the letter, what it made before.
const VOICEBOX = { schema: 1, mount: '/__voicebox', audience: 'admins', requires: ['VOICEBOX_URL', 'VOICEBOX_TOKEN'], proxy: [{ path: '/api', name: 'Voicebox', target: { env: 'VOICEBOX_URL' }, bearer: { env: 'VOICEBOX_TOKEN' }, idleTimeout: 0 }], static: [{ path: '/', name: 'Voicebox studio', dir: 'web', fallback: 'index.html', immutable: ['assets/'] }], switches: [{ id: 'voice-studio', name: 'Voice page (Voicebox, Reverb)', routes: ['/api/voice-studio', '/__voicebox'], rows: ['Voice'], does: 'Hides Voice in the sidebar and refuses its page and the full studio.', doesNot: 'Voices already made are kept. The agent keeps its tools: a chat can still use them, and work already started goes on.' }] }
// The Steel plugin's, the first with a program of its own.
const STEEL = { schema: 1, audience: 'admins', requires: ['STEEL_API_URL', 'STEEL_OPERATOR_PROXY_SECRET'], service: { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL', 'STEEL_OPERATOR_PROXY_SECRET', 'STEEL_HUMAN_IDENTITIES', 'STEEL_VIEWER_URL'] }, proxy: [{ at: '/api/steel-browser', except: ['/activity'], name: 'Steel panel', target: { service: true }, attest: { claims: ['id', 'login', 'role', 'accessEmail'] }, maxBody: 262144, idleTimeout: 0 }], links: [{ key: 'steelViewer', target: { env: 'STEEL_VIEWER_URL', optional: true } }] }
const SPARKS = { schema: 1, audience: 'admins', requires: ['SPARK_CONSOLE_URL'], console: { kind: 'spark-console', url: { env: 'SPARK_CONSOLE_URL' }, token: { env: 'SPARK_CONSOLE_TOKEN' }, access: { id: { env: 'SPARK_CONSOLE_ACCESS_ID' }, secret: { env: 'SPARK_CONSOLE_ACCESS_SECRET' } } }, links: [{ key: 'sparkConsole', target: { env: 'SPARK_CONSOLE_URL' } }], switches: [{ id: 'sparks', name: 'Sparks panel', routes: ['/api/spark-console'], rows: ['Sparks'], does: 'Hides Sparks in the sidebar and refuses its page: nobody watches or switches the models from the harness.', doesNot: 'The Sparks keep serving, and the test set still reads them.' }] }

test('the Voicebox, Sparks and Steel blocks keep their hash and their checked form: no new key appears in them', () => {
  assert.equal(blockHash(STEEL), '393d1f710da05ce7389257c74742ae33596f87142eb3733922bcf8533fcf6621')
  const steel = validateBlock(STEEL, { declaredEnv: ['STEEL_API_URL', 'STEEL_VIEWER_URL', 'STEEL_OPERATOR_PROXY_SECRET', 'STEEL_HUMAN_IDENTITIES'], bundles: ['steel-browser'], id: 'steel' })
  assert.equal(JSON.stringify(steel), '{"schema":1,"mount":null,"audience":"admins","requires":["STEEL_API_URL","STEEL_OPERATOR_PROXY_SECRET"],"proxy":[{"at":"/api/steel-browser","except":["/activity"],"name":"Steel panel","target":{"service":true},"bearer":null,"idleTimeout":0,"attest":{"claims":["id","login","role","accessEmail"]},"maxBody":262144}],"static":[],"switches":[],"links":[{"key":"steelViewer","target":{"env":"STEEL_VIEWER_URL","optional":true}}],"console":null,"service":{"name":"Steel panel","entry":"service.mjs","env":["STEEL_API_URL","STEEL_OPERATOR_PROXY_SECRET","STEEL_HUMAN_IDENTITIES","STEEL_VIEWER_URL"]}}')
  for (const key of ['memory', 'data', 'asks']) assert.equal(key in steel.service, false, key)
  // What an admin reads of it: the four sentences it was approved with, and one more, said of every program
  // since. The sentences are no part of the hash (blockHash is of the block as written): the approval stands.
  assert.deepEqual(describeBlock(steel), [
    'Needs STEEL_API_URL, STEEL_OPERATOR_PROXY_SECRET to be set.',
    'Starts the plugin\'s own program service.mjs as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given STEEL_API_URL, STEEL_OPERATOR_PROXY_SECRET, STEEL_HUMAN_IDENTITIES, STEEL_VIEWER_URL and nothing else of the deployment. If it stops, the harness starts it again.',
    'It can reach the network like the harness itself.',
    'Answers /api/steel-browser/... itself, for admins only, in place of each person\'s dsh, except /api/steel-browser/activity, and sends it to that program with the harness\'s word for who asks (id, login, role, accessEmail), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 256 KB.',
    'Gives the apps of admins, and nobody else\'s, the address in STEEL_VIEWER_URL, when it is set, to open themselves, as "steelViewer".',
  ])
  assert.equal(blockHash(VOICEBOX), 'e79c467bfd26aa70f9aeff31bae189dc52daf14f4e76de06d54dfa480fa3f8fd')
  assert.equal(blockHash(SPARKS), '9fffc72efbf5d8b9e2e6e680bc6333b45fba9e4e87d1a2b07d3d51042fd32d57')
  const voicebox = validateBlock(VOICEBOX, { declaredEnv: ['VOICEBOX_URL', 'VOICEBOX_TOKEN', 'VOICEBOX_MCP_URL', 'VOICEBOX_MCP_KEY'], bundles: ['voice-studio'] })
  assert.equal(JSON.stringify(voicebox), '{"schema":1,"mount":"/__voicebox","audience":"admins","requires":["VOICEBOX_URL","VOICEBOX_TOKEN"],"proxy":[{"path":"/api","name":"Voicebox","target":{"env":"VOICEBOX_URL"},"bearer":{"env":"VOICEBOX_TOKEN"},"idleTimeout":0}],"static":[{"path":"/","name":"Voicebox studio","dir":"web","fallback":"index.html","immutable":["assets/"]}],"switches":[{"id":"voice-studio","name":"Voice page (Voicebox, Reverb)","routes":["/api/voice-studio","/__voicebox"],"rows":["Voice"],"does":"Hides Voice in the sidebar and refuses its page and the full studio.","doesNot":"Voices already made are kept. The agent keeps its tools: a chat can still use them, and work already started goes on."}],"links":[],"console":null}')
  const sparks = validateBlock(SPARKS, { declaredEnv: ['SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN', 'SPARK_CONSOLE_ACCESS_ID', 'SPARK_CONSOLE_ACCESS_SECRET'], bundles: ['spark-console'] })
  assert.equal(JSON.stringify(sparks), '{"schema":1,"mount":null,"audience":"admins","requires":["SPARK_CONSOLE_URL"],"proxy":[],"static":[],"switches":[{"id":"sparks","name":"Sparks panel","routes":["/api/spark-console"],"rows":["Sparks"],"does":"Hides Sparks in the sidebar and refuses its page: nobody watches or switches the models from the harness.","doesNot":"The Sparks keep serving, and the test set still reads them."}],"links":[{"key":"sparkConsole","target":{"env":"SPARK_CONSOLE_URL"}}],"console":{"kind":"spark-console","url":{"env":"SPARK_CONSOLE_URL"},"token":{"env":"SPARK_CONSOLE_TOKEN"},"access":{"id":{"env":"SPARK_CONSOLE_ACCESS_ID"},"secret":{"env":"SPARK_CONSOLE_ACCESS_SECRET"}}}}')
  for (const spec of [voicebox, sparks]) {
    assert.equal('service' in spec, false)
    for (const p of spec.proxy) for (const key of ['at', 'except', 'attest', 'maxBody']) assert.equal(key in p, false, key)
    for (const l of spec.links) assert.equal('optional' in l.target, false)
  }
  // What an admin read before approving them is word for word what is read now.
  assert.deepEqual(describeBlock(voicebox), [
    'Answers /__voicebox and what is below it, for admins only: everyone else gets "not found".',
    'Needs VOICEBOX_URL, VOICEBOX_TOKEN to be set.',
    'Sends /__voicebox/api/... to Voicebox, at the address in VOICEBOX_URL, with VOICEBOX_TOKEN added as its token (the browser never sees it); never gives up on a quiet answer.',
    'Serves the files of the plugin\'s own web/ folder under /__voicebox/.',
    'Feature switch "Voice page (Voicebox, Reverb)" (voice-studio): off, it refuses /api/voice-studio, /__voicebox and hides Voice in the sidebar.',
  ])
  assert.equal(describeBlock(sparks)[0], 'Answers no address of its own.')
  assert.equal(describeBlock(sparks).length, 7)
})

/** A plugin folder with one bundle that declares `block`. */
function plugin(root, id, bundle, block, manifest = {}) {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, bundle), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, bundles: [bundle], env: { admins: DECLARED }, ...manifest }))
  fs.writeFileSync(path.join(dir, bundle, 'package.json'), JSON.stringify({ name: `@local/${bundle}`, vertex: block }))
  return { id, name: id, dir, bundles: [path.join(dir, bundle)], gate: null, env: { admins: DECLARED, everyone: [] }, secrets: [], switches: [] }
}

test('a block read from a plugin: "at" is named after one of its own bundles, and a second plugin cannot claim the same', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-service-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const steel = plugin(root, 'steel', 'steel-browser', BLOCK())
  const found = readDeclared(steel)
  assert.equal(found.error, undefined)
  assert.equal(found.spec.proxy[0].at, '/api/steel-browser')
  assert.equal(found.hash, blockHash(BLOCK()))
  // Another plugin's bundle name is not this one's to answer.
  const thief = plugin(root, 'thief', 'other-bundle', BLOCK())
  assert.equal(readDeclared(thief).error, 'proxy 1.at is /api/steel-browser, and steel-browser is not one of the plugin\'s own bundles (other-bundle)')
  // A bundle without a name in its package.json goes by its folder.
  const unnamed = plugin(root, 'unnamed', 'steel-browser', BLOCK())
  fs.writeFileSync(path.join(unnamed.dir, 'steel-browser', 'package.json'), JSON.stringify({ vertex: BLOCK() }))
  assert.equal(readDeclared(unnamed).error, undefined)

  // Two plugins, each with a bundle of that name: the first has the address, the second is off and says why.
  const twinBlock = change((b) => { b.links[0].key = 'twinViewer' })
  const twin = plugin(root, 'twin', 'steel-browser', twinBlock)
  const errors = []
  const approved = { steel: blockHash(BLOCK()), twin: blockHash(twinBlock) }
  const set = await loadPlugins({ manifests: [steel, twin], ctx: {}, onError: (m, e, what) => errors.push(`${m.id} (${what}): ${e.message}`), declared: { ids: new Set(), approved: (id) => approved[id] ?? null, env: { STEEL_API_URL: 'http://steel' } } })
  assert.deepEqual(errors, ['twin (declared gate): its declared part in the harness is off: /api/steel-browser is already the plugin steel\'s'])
  assert.deepEqual(set.declared().map((d) => d.id), ['steel'])
})
