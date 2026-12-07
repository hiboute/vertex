// A plugin's declared part in the gate (gate/declared-gate.mjs): the block is checked strictly, and
// the code that carries it out is asked through a real HTTP server, in front of a stand-in service.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { blockHash, createDeclaredGate, declaredState, describeBlock, readDeclared, validateBlock } from './declared-gate.mjs'

const BLOCK = () => ({
  schema: 1,
  mount: '/__thing',
  audience: 'admins',
  requires: ['THING_URL', 'THING_TOKEN'],
  proxy: [{ path: '/api', name: 'Thing', target: { env: 'THING_URL' }, bearer: { env: 'THING_TOKEN' }, idleTimeout: 0 }],
  static: [{ path: '/', name: 'Thing studio', dir: 'web', fallback: 'index.html', immutable: ['assets/'] }],
  switches: [{ id: 'thing', name: 'Thing', routes: ['/api/thing', '/__thing'], rows: ['Thing'], does: 'Hides Thing.', doesNot: 'Keeps what was made.' }],
})
const change = (fn) => { const b = BLOCK(); fn(b); return b }
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))

test('a block is checked strictly: what it may say, and every other key refused with a sentence', () => {
  const spec = validateBlock(BLOCK())
  assert.equal(spec.mount, '/__thing')
  assert.deepEqual(spec.proxy, [{ path: '/api', name: 'Thing', target: { env: 'THING_URL' }, bearer: { env: 'THING_TOKEN' }, idleTimeout: 0 }])
  assert.deepEqual(spec.static, [{ path: '/', name: 'Thing studio', dir: 'web', fallback: 'index.html', immutable: ['assets/'] }])
  assert.equal(spec.switches[0].id, 'thing')
  // The smallest block, and the defaults: a proxy gives up after five quiet minutes unless it says otherwise.
  assert.deepEqual(validateBlock({ schema: 1, mount: '/__a', audience: 'admins' }), { schema: 1, mount: '/__a', audience: 'admins', requires: [], proxy: [], static: [], switches: [], links: [], console: null })
  assert.equal(validateBlock(change((b) => { delete b.proxy[0].idleTimeout })).proxy[0].idleTimeout, 300)
  assert.deepEqual(validateBlock(change((b) => { b.proxy[0].target = { url: 'https://thing.example/v1' }; delete b.proxy[0].bearer })).proxy[0].target, { url: 'https://thing.example/v1' })

  const refused = [
    [(b) => { b.code = 'gate.mjs' }, /does not know: "code"/],
    [(b) => { b.env = { admins: ['THING_TOKEN'] } }, /does not know: "env"/],
    [(b) => { b.checks = [{ run: 'x' }] }, /does not know: "checks"/],
    [(b) => { b.proxy[0].sign = true }, /proxy 1 has a key this harness does not know: "sign"/],
    [(b) => { b.proxy[0].target.headers = {} }, /does not know: "headers"/],
    [(b) => { b.static[0].exec = 'x' }, /does not know: "exec"/],
    [(b) => { b.switches[0].script = 'x' }, /does not know: "script"/],
    [(b) => { b.schema = 2 }, /"schema": 1/],
    [(b) => { b.audience = 'everyone' }, /"audience" must be "admins"/],
    // The mount: one name of the plugin's own, never the harness's.
    [(b) => { b.mount = '/api/thing' }, /"mount"/],
    [(b) => { b.mount = '/__thing/more' }, /"mount"/],
    [(b) => { b.mount = '/' }, /"mount"/],
    [(b) => { b.mount = '/__harness' }, /of the harness itself/],
    [(b) => { b.mount = '/__hooks' }, /of the harness itself/],
    // Every /__name the gate, its own modules or the core's pages answer: /__preview is the runtime tools', /__mcp-connectors a core page's.
    ...['/__probe', '/__mcp', '/__app', '/__preview', '/__mcp-connectors'].map((mount) => [(b) => { b.mount = mount }, /of the harness itself/]),
    // Paths stay below the mount: nothing that climbs can be written.
    [(b) => { b.proxy[0].path = '/../api' }, /proxy 1\.path/],
    [(b) => { b.proxy[0].path = 'api' }, /proxy 1\.path/],
    [(b) => { b.proxy[0].path = '/api/' }, /proxy 1\.path/],
    [(b) => { b.proxy[0].path = '/a%2e%2e' }, /proxy 1\.path/],
    [(b) => { b.proxy[0].path = '/' }, /another entry already answers/],
    [(b) => { b.static[0].dir = '../other' }, /static 1\.dir/],
    [(b) => { b.static[0].dir = '/etc' }, /static 1\.dir/],
    [(b) => { b.static[0].dir = 'web/../..' }, /static 1\.dir/],
    [(b) => { b.static[0].fallback = '../index.html' }, /static 1\.fallback/],
    [(b) => { b.static[0].immutable = ['../'] }, /static 1\.immutable/],
    // A target is a named variable the block requires, or an address written in the block: nothing else.
    [(b) => { b.proxy[0].target = 'http://thing' }, /proxy 1\.target must be an object/],
    [(b) => { b.proxy[0].target = {} }, /one of the two/],
    [(b) => { b.proxy[0].target = { env: 'THING_URL', url: 'http://thing' } }, /one of the two/],
    [(b) => { b.proxy[0].target = { env: 'OTHER_URL' } }, /which "requires" does not list/],
    [(b) => { b.proxy[0].target = { url: 'file:///etc/passwd' } }, /plain http or https address/],
    [(b) => { b.proxy[0].target = { url: 'https://user:pw@thing.example' } }, /plain http or https address/],
    [(b) => { b.proxy[0].target = { url: 'https://thing.example/?key=1' } }, /plain http or https address/],
    // A token is only ever a variable: a value cannot be written in a block.
    [(b) => { b.proxy[0].bearer = 'secret' }, /proxy 1\.bearer must be an object/],
    [(b) => { b.proxy[0].bearer = { value: 'secret' } }, /does not know: "value"/],
    [(b) => { b.proxy[0].bearer = { env: 'ELSEWHERE_TOKEN' } }, /which "requires" does not list/],
    // The harness's own variables are not a plugin's to name.
    [(b) => { b.requires.push('VERTEX_PLUGINS_TOKEN') }, /a variable of the harness itself/],
    [(b) => { b.requires.push('LITELLM_API_KEY') }, /a variable of the harness itself/],
    // Files come from the plugin's own folder: no variable, and no path, can name another.
    [(b) => { b.static[0].dirEnv = 'THING_WEB_DIR' }, /does not know: "dirEnv"/],
    [(b) => { b.static[0].imageDir = '/opt/harness/thing' }, /does not know: "imageDir"/],
    [(b) => { b.requires.push('lower') }, /name of a variable/],
    [(b) => { b.requires.push('THING_URL') }, /twice/],
    [(b) => { b.proxy[0].idleTimeout = -1 }, /idleTimeout/],
    [(b) => { b.proxy[0].idleTimeout = 1.5 }, /idleTimeout/],
    [(b) => { b.proxy[0].name = '' }, /proxy 1\.name/],
    // A switch refuses the plugin's own addresses, never the harness's.
    [(b) => { b.switches[0].routes = ['/__harness/api/plugins'] }, /may only name the mount/],
    [(b) => { b.switches[0].routes = ['/'] }, /plain addresses/],
    [(b) => { b.switches[0].routes = ['/api'] }, /may only name the mount/],
    [(b) => { b.switches[0].id = 'Not An Id' }, /switch 1\.id/],
    [(b) => { b.switches.push({ ...b.switches[0] }) }, /twice/],
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(change(edit)), why, edit.toString())
  for (const bad of [null, [], 'x', 3]) assert.throws(() => validateBlock(bad), /must be an object/)
})

// A block as the Sparks plugin's: no address of its own, a console the harness reads, a link for the apps.
const CONSOLE_BLOCK = () => ({
  schema: 1,
  audience: 'admins',
  requires: ['C_URL'],
  console: { kind: 'spark-console', url: { env: 'C_URL' }, token: { env: 'C_TOKEN' }, access: { id: { env: 'C_ID' }, secret: { env: 'C_SECRET' } } },
  links: [{ key: 'sparkConsole', target: { env: 'C_URL' } }],
  switches: [{ id: 'sparks', name: 'Sparks panel', routes: ['/api/spark-console'], rows: ['Sparks'] }],
})
const consoleChange = (fn) => { const b = CONSOLE_BLOCK(); fn(b); return b }

test('a block without a mount answers no address: it has links or a console, and no proxy and no files', () => {
  const spec = validateBlock(CONSOLE_BLOCK())
  assert.equal(spec.mount, null)
  assert.deepEqual(spec.links, [{ key: 'sparkConsole', target: { env: 'C_URL' } }])
  assert.deepEqual(spec.console, { kind: 'spark-console', url: { env: 'C_URL' }, token: { env: 'C_TOKEN' }, access: { id: { env: 'C_ID' }, secret: { env: 'C_SECRET' } } })
  assert.deepEqual([spec.proxy, spec.static], [[], []])
  // The smallest ones: a link alone, a console that is only read.
  assert.deepEqual(validateBlock({ schema: 1, audience: 'admins', links: [{ key: 'docs', target: { url: 'https://docs.example/a' } }] }).links, [{ key: 'docs', target: { url: 'https://docs.example/a' } }])
  assert.deepEqual(validateBlock({ schema: 1, audience: 'admins', requires: ['C_URL'], console: { kind: 'spark-console', url: { env: 'C_URL' } } }).console, { kind: 'spark-console', url: { env: 'C_URL' }, token: null, access: null })
  // With a mount as well, both hold.
  assert.equal(validateBlock({ ...CONSOLE_BLOCK(), mount: '/__sparks' }).mount, '/__sparks')

  const refused = [
    // No mount: nothing to answer under, and a switch has only /api/ addresses to refuse.
    [(b) => { b.proxy = [{ path: '/api', name: 'C', target: { env: 'C_URL' } }] }, /"proxy" and "static" need a "mount"/],
    [(b) => { b.static = [{ path: '/', name: 'C', dir: 'web' }] }, /"proxy" and "static" need a "mount"/],
    [(b) => { b.switches[0].routes = ['/__sparks'] }, /may only name addresses under \/api\/, not \/__sparks/],
    [(b) => { delete b.links; delete b.console }, /asks for nothing/],
    [(b) => { b.mount = null }, /"mount"/],
    [(b) => { b.mount = '' }, /"mount"/],
    [(b) => { delete b.audience }, /"audience" must be "admins"/],
    // A link: a key the apps read, and an address that is a required variable or written in the block.
    [(b) => { b.links = { sparkConsole: 'https://x.example' } }, /"links" must be a list/],
    [(b) => { b.links[0].key = 'spark-console' }, /link 1\.key/],
    [(b) => { b.links[0].key = 'SparkConsole' }, /link 1\.key/],
    [(b) => { b.links[0].key = '__proto__' }, /link 1\.key/],
    [(b) => { b.links.push({ ...b.links[0] }) }, /the key sparkConsole twice/],
    [(b) => { b.links[0].target = 'https://x.example' }, /link 1\.target must be an object/],
    [(b) => { b.links[0].target = { env: 'C_TOKEN' } }, /which "requires" does not list/],
    [(b) => { b.links[0].target = { env: 'C_URL', url: 'https://x.example' } }, /one of the two/],
    [(b) => { b.links[0].target = { url: 'javascript:alert(1)' } }, /plain http or https address/],
    [(b) => { b.links[0].target = { url: 'https://u:p@x.example' } }, /plain http or https address/],
    [(b) => { b.links[0].audience = 'everyone' }, /link 1 has a key this harness does not know: "audience"/],
    [(b) => { b.links[0].value = 'https://x.example' }, /does not know: "value"/],
    [(b) => { b.links = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, target: { env: 'C_URL' } })) }, /at most 8/],
    // A console: one the harness has a client for, at a required variable, with variables for its secrets and never values.
    [(b) => { b.console = 'https://console.example' }, /"console" must be an object/],
    [(b) => { b.console.kind = 'other-console' }, /"console"\.kind must be "spark-console"/],
    [(b) => { delete b.console.kind }, /"console"\.kind/],
    [(b) => { delete b.console.url }, /"console"\.url must be an object/],
    [(b) => { b.console.url = { url: 'https://console.example' } }, /"console"\.url has a key this harness does not know: "url"/],
    [(b) => { b.console.url = { env: 'C_TOKEN' } }, /"console"\.url names C_TOKEN, which "requires" does not list/],
    [(b) => { b.console.token = 'secret' }, /"console"\.token must be an object/],
    [(b) => { b.console.token = { value: 'secret' } }, /does not know: "value"/],
    [(b) => { b.console.token = { env: 'VERTEX_PLUGINS_TOKEN' } }, /a variable of the harness itself/],
    [(b) => { b.console.token = { env: 'C_URL' } }, /"console" names a variable twice/],
    [(b) => { b.console.access = { id: { env: 'C_ID' } } }, /"console"\.access\.secret must be an object/],
    [(b) => { b.console.access = { id: { env: 'C_ID' }, secret: { env: 'C_ID' } } }, /"console" names a variable twice/],
    [(b) => { b.console.access.header = 'x' }, /"console"\.access has a key this harness does not know: "header"/],
    [(b) => { b.console.module = './client.js' }, /"console" has a key this harness does not know: "module"/],
    [(b) => { b.console.paths = ['/api/cluster'] }, /does not know: "paths"/],
    [(b) => { b.console.actions = ['reboot'] }, /does not know: "actions"/],
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(consoleChange(edit)), why, edit.toString())

  // Every variable named, required or not, is one the plugin's own plugin.json declares.
  const all = ['C_URL', 'C_TOKEN', 'C_ID', 'C_SECRET']
  assert.ok(validateBlock(CONSOLE_BLOCK(), { declaredEnv: all }))
  for (const missing of all) assert.throws(() => validateBlock(CONSOLE_BLOCK(), { declaredEnv: all.filter((n) => n !== missing) }), new RegExp(`names ${missing}, which the plugin's plugin\\.json does not declare`), missing)
})

test('what a console and a link ask is said in sentences: who is read, with which variables, what the token allows, who gets the link', () => {
  const asks = describeBlock(validateBlock(CONSOLE_BLOCK()))
  assert.equal(asks[0], 'Answers no address of its own.')
  const all = asks.join('\n')
  assert.match(all, /Needs C_URL to be set/)
  assert.match(all, /Gives the apps of admins, and nobody else's, the address in C_URL to open themselves, as "sparkConsole"/)
  assert.match(all, /Has the harness itself read the Spark Console, at the address in C_URL: what each model server serves, for the scheduler, the model picker and the test set \(everyone's requests are placed by it\), and a self-test check/)
  assert.match(all, /Sends it C_TOKEN as its token when that is set \(no browser sees it\): with it the test set may roll back a model update that scores worse, stop that model and load its recipe again/)
  assert.match(all, /Sends it C_ID and C_SECRET with each request when both are set, as a Cloudflare Access service token/)
  assert.match(all, /Feature switch "Sparks panel" \(sparks\): off, it refuses \/api\/spark-console and hides Sparks/)
  const readOnly = describeBlock(validateBlock(consoleChange((b) => { delete b.console.token; delete b.console.access; b.links[0].target = { url: 'https://console.example' } }))).join('\n')
  assert.match(readOnly, /Sends it no token: the harness reads the console and changes nothing there/)
  assert.doesNotMatch(readOnly, /Cloudflare Access/)
  assert.match(readOnly, /https:\/\/console\.example to open themselves, as "sparkConsole"/)
  // A block with a mount says nothing new.
  assert.doesNotMatch(describeBlock(validateBlock(BLOCK())).join('\n'), /apps of admins|Spark Console/)
  // Any change to what is asked is another block to approve.
  assert.notEqual(blockHash(CONSOLE_BLOCK()), blockHash(consoleChange((b) => { delete b.console.token })))
  assert.notEqual(blockHash(CONSOLE_BLOCK()), blockHash(consoleChange((b) => { b.links[0].key = 'other' })))
})

/** A stand-in Spark Console, and the gate part of a console block in front of it. */
async function consoleWorld(t, { block = CONSOLE_BLOCK(), env: more = {}, approve = true, cluster = { ts: 5, nodes: [{ node: 'gpu-1', ok: true, vllm: [{ up: true, models: [{ id: 'spark' }, { id: 'org/model', max_model_len: 4096 }] }] }] } } = {}) {
  const seen = []
  const service = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization, id: req.headers['cf-access-client-id'], secret: req.headers['cf-access-client-secret'], agent: req.headers['user-agent'], body })
      const send = (v, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
      if (req.url === '/base/api/cluster') return send(cluster)
      if (req.url === '/base/api/control' && req.method === 'GET') return send({ nodes: ['gpu-1'], slots: { 'gpu-1': { id: 'r1', kind: 'preset', label: 'Recipe one', tags: ['vision'] } }, routes: { routes: [{ name: 'spark', node: 'gpu-1' }] } })
      if (req.url === '/base/api/control') return send({ ok: true, did: JSON.parse(body).action }, 202)
      send({ error: 'no such address' }, 404)
    })
  })
  const url = await listen(service)
  t.after(() => { service.closeAllConnections(); service.close() })
  const env = { C_URL: `${url}/base/`, C_TOKEN: 'c-token', ...more }
  let approved = approve ? blockHash(block) : null
  let clock = 1000
  const gate = createDeclaredGate({ manifest: { id: 'sparks', dir: os.tmpdir() }, spec: validateBlock(block), hash: blockHash(block), env, approved: () => approved, now: () => (clock += 7) })
  return { gate, env, seen, approve: (h) => { approved = h } }
}

test('a console block: the harness\'s own client reads it with the variables named, and gives what serves, the client and the check', async (t) => {
  const w = await consoleWorld(t)
  assert.deepEqual(w.gate.state(), { active: true })
  const read = await w.gate.serving.read()
  assert.deepEqual(read.sparks.map((s) => [s.name, s.routes, s.engine.model, s.engine.context, s.slot.label, s.slot.tags]), [['gpu-1', ['spark'], 'org/model', 4096, 'Recipe one', ['vision']]])
  assert.deepEqual(w.seen.map((s) => [s.method, s.url, s.authorization, s.id, s.agent]).sort(), [['GET', '/base/api/cluster', 'Bearer c-token', undefined, 'deepseek-harness-spark-console/1'], ['GET', '/base/api/control', 'Bearer c-token', undefined, 'deepseek-harness-spark-console/1']])
  // The client the test set rolls back with: it may act because the token is set, and posts to the console's control address.
  const client = w.gate.console()
  assert.equal(client.canAct, true)
  assert.deepEqual(await client.post({ action: 'stop_serving', node: 'gpu-1' }), { status: 202, data: { ok: true, did: 'stop_serving' } })
  assert.deepEqual([w.seen.at(-1).method, w.seen.at(-1).url, JSON.parse(w.seen.at(-1).body)], ['POST', '/base/api/control', { action: 'stop_serving', node: 'gpu-1' }])
  await assert.rejects(client.get('/api/nothing'), /no such address/)
  // The check, under the plugin's id.
  const [check] = w.gate.checks
  assert.deepEqual([check.id, check.name], ['sparks', 'Sparks panel (Spark Console)'])
  assert.deepEqual(await check.run(), { state: 'ok', says: 'The Spark Console answers (7 ms) with 1 Spark.' })
  assert.deepEqual(check.failed(), { todo: 'Check that the Spark Console is reachable from the server, and its access values (C_ID and C_SECRET).' })

  // The variables are read at each call: a token taken away makes the harness a reader, the Access pair is sent only whole.
  w.env.C_TOKEN = ''
  w.env.C_ID = 'id-1'
  assert.equal(w.gate.console().canAct, false)
  assert.deepEqual(await check.run(), { state: 'warn', says: 'The Spark Console answers (7 ms) with 1 Spark. The harness can read it but not switch models.', todo: 'To switch models from the harness, set C_TOKEN in the server environment (.env).' })
  assert.deepEqual([w.seen.at(-1).authorization, w.seen.at(-1).id, w.seen.at(-1).secret], [undefined, undefined, undefined])
  w.env.C_SECRET = 'secret-1'
  await w.gate.console().get('/api/cluster')
  assert.deepEqual([w.seen.at(-1).id, w.seen.at(-1).secret], ['id-1', 'secret-1'])
  // Nothing under any address is the block's.
  assert.equal(await w.gate.handle({ url: '/__sparks/', method: 'GET', headers: {} }, {}, { user: { role: 'admin' } }), false)
})

test('a console block that names no token and no Access pair sends none, whatever the deployment has set', async (t) => {
  const block = consoleChange((b) => { delete b.console.token; delete b.console.access })
  const w = await consoleWorld(t, { block, env: { C_ID: 'id-1', C_SECRET: 'secret-1' } })
  assert.equal(w.gate.console().canAct, false)
  await w.gate.serving.read()
  assert.deepEqual(w.seen.map((s) => [s.authorization, s.id, s.secret]), [[undefined, undefined, undefined], [undefined, undefined, undefined]])
  const [check] = w.gate.checks
  assert.deepEqual(await check.run(), { state: 'warn', says: 'The Spark Console answers (7 ms) with 1 Spark. The harness can read it but not switch models.' })
  assert.deepEqual(check.failed(), { todo: 'Check that the Spark Console is reachable from the server.' })
})

test('the console check says what it finds: no Spark listed, one that does not report, a console that does not answer', async (t) => {
  const none = await consoleWorld(t, { cluster: { nodes: [] } })
  assert.deepEqual(await none.gate.checks[0].run(), { state: 'warn', says: 'The Spark Console answers (7 ms) but lists no Spark.', todo: 'Open the Spark Console itself and check that both Sparks report to it.' })
  const down = await consoleWorld(t, { cluster: { nodes: [{ node: 'gpu-1', ok: true }, { node: 'gpu-2', ok: false }] } })
  assert.deepEqual(await down.gate.checks[0].run(), { state: 'warn', says: 'The Spark Console answers, but gpu-2 does not report.', todo: 'Check that this Spark is powered and on the network.' })
  const away = await consoleWorld(t, { env: { C_URL: 'http://127.0.0.1:9' } })
  await assert.rejects(away.gate.checks[0].run())
  await assert.rejects(away.gate.serving.read())
})

test('a console block that is off gives nothing: no client, no source, no link, and its check says why; an approval or a withdrawal applies at once', async (t) => {
  const w = await consoleWorld(t, { approve: false })
  const admin = { login: 'a', role: 'admin' }
  const off = () => [w.gate.console(), w.gate.serving, w.gate.links(admin)]
  assert.deepEqual(off(), [null, null, {}])
  assert.deepEqual(await w.gate.checks[0].run(), { state: 'off', says: 'Its part in the harness waits for an admin to approve it: it is off until then.' })
  w.approve('f'.repeat(64))
  assert.deepEqual(off(), [null, null, {}])
  assert.match((await w.gate.checks[0].run()).says, /changed since an admin approved it/)
  assert.equal(w.seen.length, 0)
  w.approve(w.gate.hash)
  assert.equal(w.gate.console().canAct, true)
  assert.equal(typeof w.gate.serving.read, 'function')
  assert.deepEqual(w.gate.links(admin), { sparkConsole: w.env.C_URL })
  // Without the console's address: off, in the words the Sparks plugin's own check had.
  const url = w.env.C_URL
  w.env.C_URL = ''
  assert.deepEqual(off(), [null, null, {}])
  assert.deepEqual(await w.gate.checks[0].run(), { state: 'off', says: 'The Sparks panel is not set up, so nobody sees it.', todo: 'To turn it on, set C_URL (and its token) in the server environment (.env).' })
  w.env.C_URL = url
  w.approve(null)
  assert.deepEqual(off(), [null, null, {}])
})

test('links: the address for admins and null for anyone else; only an http or https address is ever given', async (t) => {
  const w = await consoleWorld(t)
  const links = (role, value) => { if (value !== undefined) w.env.C_URL = value; return w.gate.links(role ? { login: 'x', role } : null) }
  assert.deepEqual(links('admin', ' https://console.example/ '), { sparkConsole: 'https://console.example/' })
  assert.deepEqual(links('member'), { sparkConsole: null })
  assert.deepEqual(links(null), { sparkConsole: null })
  for (const bad of ['javascript:alert(1)', 'console.example', 'ftp://console.example']) assert.deepEqual(links('admin', bad), { sparkConsole: null }, bad)
  // An address written in the block is given as written, to admins alone; a block without links gives none.
  const written = createDeclaredGate({ manifest: { id: 'docs', dir: os.tmpdir() }, spec: validateBlock({ schema: 1, audience: 'admins', links: [{ key: 'docs', target: { url: 'https://docs.example/a' } }, { key: 'more', target: { url: 'http://more.example' } }] }), hash: 'h', approved: () => 'h', env: {} })
  assert.deepEqual(written.links({ role: 'admin' }), { docs: 'https://docs.example/a', more: 'http://more.example' })
  assert.deepEqual(written.links({ role: 'member' }), { docs: null, more: null })
  assert.deepEqual([written.console(), written.serving, written.checks], [null, null, []])
  const plain = createDeclaredGate({ manifest: { id: 'thing', dir: os.tmpdir() }, spec: validateBlock(BLOCK()), hash: 'h', approved: () => 'h', env: { THING_URL: 'http://127.0.0.1:1', THING_TOKEN: 't' } })
  assert.deepEqual([plain.links({ role: 'admin' }), plain.console(), plain.serving, plain.checks], [{}, null, null, []])
})

test('a block names only variables its own plugin.json declares, and never the harness\'s, declared or not', () => {
  assert.equal(validateBlock(BLOCK(), { declaredEnv: ['THING_URL', 'THING_TOKEN', 'OTHER'] }).requires.length, 2)
  assert.throws(() => validateBlock(BLOCK(), { declaredEnv: ['THING_URL'] }), /a name in "requires" names THING_TOKEN, which the plugin's plugin\.json does not declare \(env or secrets\)/)
  assert.throws(() => validateBlock(BLOCK(), { declaredEnv: [] }), /names THING_URL, which the plugin's plugin\.json does not declare/)
  // Declaring a variable of the harness in plugin.json does not make it the block's to name.
  assert.throws(() => validateBlock(change((b) => { b.requires.push('VERTEX_PLUGINS_TOKEN') }), { declaredEnv: ['THING_URL', 'THING_TOKEN', 'VERTEX_PLUGINS_TOKEN'] }), /a variable of the harness itself/)
  // A block that names none needs none.
  assert.deepEqual(validateBlock({ schema: 1, mount: '/__a', audience: 'admins' }, { declaredEnv: [] }).requires, [])
})

test('the hash is of the block as written, whatever the order of its keys; any change gives another', () => {
  const a = BLOCK()
  const b = Object.fromEntries(Object.entries(BLOCK()).reverse())
  assert.match(blockHash(a), /^[0-9a-f]{64}$/)
  assert.equal(blockHash(a), blockHash(b))
  assert.notEqual(blockHash(a), blockHash(change((x) => { x.proxy[0].target = { url: 'https://elsewhere.example' } })))
  assert.notEqual(blockHash(a), blockHash(change((x) => { x.proxy[0].idleTimeout = 1 })))
  assert.notEqual(blockHash(a), blockHash(change((x) => { x.switches[0].routes.push('/api/more') })))
})

test('what a block asks is said in sentences: where it sends, with which variable, and for how long it waits', () => {
  const asks = describeBlock(validateBlock(BLOCK())).join('\n')
  assert.match(asks, /Answers \/__thing and what is below it, for admins only/)
  assert.match(asks, /Needs THING_URL, THING_TOKEN to be set/)
  assert.match(asks, /Sends \/__thing\/api\/\.\.\. to Thing, at the address in THING_URL, with THING_TOKEN added as its token.*never gives up on a quiet answer/)
  assert.match(asks, /Serves the files of the plugin's own web\/ folder under \/__thing\//)
  assert.match(asks, /Feature switch "Thing" \(thing\): off, it refuses \/api\/thing, \/__thing and hides Thing/)
  assert.match(describeBlock(validateBlock(change((b) => { b.proxy[0].target = { url: 'https://thing.example' }; b.proxy[0].idleTimeout = 30 }))).join('\n'), /at https:\/\/thing\.example, with THING_TOKEN.*gives up after 30 s without a byte/)
})

test('a block runs once approved as it is and with its variables set; each reason it is off is said', () => {
  const spec = validateBlock(BLOCK()), hash = blockHash(BLOCK())
  const env = { THING_URL: 'http://127.0.0.1:1', THING_TOKEN: 't' }
  assert.deepEqual(declaredState({ spec, hash, env, approvedHash: hash }), { active: true })
  assert.equal(declaredState({ spec, hash, env, approvedHash: null }).code, 'approval')
  const changed = declaredState({ spec, hash, env, approvedHash: 'f'.repeat(64) })
  assert.equal(changed.code, 'changed')
  assert.match(changed.why, /changed since an admin approved it/)
  const unset = declaredState({ spec, hash, env: { THING_URL: env.THING_URL, THING_TOKEN: '' }, approvedHash: hash })
  assert.equal(unset.code, 'env')
  assert.match(unset.why, /THING_TOKEN is not set/)
  assert.match(declaredState({ spec, hash, env: {}, approvedHash: hash }).why, /THING_URL, THING_TOKEN are not set/)
  assert.match(declaredState({ spec, hash, env: { ...env, THING_URL: 'ftp://thing' }, approvedHash: hash }).why, /THING_URL is not a plain http or https address/)
})

test('the block of a plugin is read from its bundles: none, one checked, one refused, and never two', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-read-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bundle = (name, pkg) => { fs.mkdirSync(path.join(dir, name), { recursive: true }); fs.writeFileSync(path.join(dir, name, 'package.json'), JSON.stringify(pkg)); return path.join(dir, name) }
  const plain = bundle('plain', { name: '@local/plain' })
  const one = bundle('one', { name: '@local/one', vertex: BLOCK() })
  const bad = bundle('bad', { name: '@local/bad', vertex: { ...BLOCK(), code: 'x' } })
  const env = { admins: ['THING_URL'], everyone: [] }, secrets = ['THING_TOKEN']
  assert.deepEqual(readDeclared({ bundles: [plain], env, secrets }), { block: null })
  assert.deepEqual(readDeclared({ bundles: [], env, secrets }), { block: null })
  const found = readDeclared({ bundles: [plain, one], env, secrets })
  assert.equal(found.bundle, '@local/one')
  assert.equal(found.hash, blockHash(BLOCK()))
  assert.equal(found.spec.mount, '/__thing')
  // The same block in a plugin whose plugin.json declares less: refused, with the variable named.
  assert.match(readDeclared({ bundles: [one], env, secrets: [] }).error, /THING_TOKEN, which the plugin's plugin\.json does not declare/)
  assert.match(readDeclared({ bundles: [one] }).error, /THING_URL, which the plugin's plugin\.json does not declare/)
  const refused = readDeclared({ bundles: [bad], env, secrets })
  assert.equal(refused.spec, undefined)
  assert.match(refused.error, /does not know: "code"/)
  assert.match(readDeclared({ bundles: [one, bad], env, secrets }).error, /more than one bundle declares a vertex block \(@local\/one, @local\/bad\)/)
})

/** A stand-in service, the plugin folder with its web files, and the gate part behind a real server. */
async function world(t, { block = BLOCK(), approve = true, stripped } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'declared-gate-'))
  const seen = [], dropped = []
  const sockets = new Set()
  const service = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body })
      if (req.headers.authorization !== 'Bearer s3cret') { res.writeHead(401); return res.end() }
      // The service lives under /base: what is asked of it is told from there.
      const u = new URL(req.url.replace(/^\/base/, ''), 'http://x')
      res.on('close', () => { if (!res.writableEnded) dropped.push(u.pathname) })
      if (u.pathname === '/quiet') {
        // Nothing at all for a while, not even headers, then the answer: a long generation.
        return void setTimeout(() => { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end('RIFFlate') }, Number(u.searchParams.get('ms')))
      }
      if (u.pathname === '/quiet-body') {
        res.writeHead(200, { 'content-type': 'audio/wav' })
        res.write('RIFF')
        return void setTimeout(() => res.end('late'), Number(u.searchParams.get('ms')))
      }
      if (u.pathname === '/stream') {
        // Server-sent events: each one must reach the browser when it is written, not at the end.
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        let n = 0
        const timer = setInterval(() => { res.write(`data: ${++n}\n\n`); if (n === 3) { clearInterval(timer); res.end() } }, 150)
        return
      }
      if (u.pathname === '/moved') { res.writeHead(302, { location: 'https://elsewhere.example/', 'set-cookie': 'service=1' }); return res.end() }
      if (u.pathname === '/gone') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"detail":"none"}') }
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'service=1', 'x-service': 'yes' })
      res.end(JSON.stringify({ path: req.url, method: req.method, body }))
    })
  })
  service.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
  const serviceUrl = await listen(service)
  const plugin = path.join(dir, 'thing')
  fs.mkdirSync(path.join(plugin, 'web', 'assets'), { recursive: true })
  fs.writeFileSync(path.join(plugin, 'web', 'index.html'), '<html>studio</html>')
  fs.writeFileSync(path.join(plugin, 'web', 'assets', 'a.js'), 'console.log(1)')
  fs.writeFileSync(path.join(plugin, 'plugin.json'), '{"id":"thing"}')
  fs.writeFileSync(path.join(dir, 'outside.txt'), 'not the plugin\'s')
  const env = { THING_URL: `${serviceUrl}/base/`, THING_TOKEN: 's3cret' }
  let approved = approve ? blockHash(block) : null
  const gate = createDeclaredGate({ manifest: { id: 'thing', dir: plugin }, spec: validateBlock(block), hash: blockHash(block), env, approved: () => approved, stripped })
  const ORIGIN = 'https://harness.example'
  const front = http.createServer(async (req, res) => {
    const who = req.headers['x-test-user']
    const user = who === 'admin' ? { login: 'a', role: 'admin' } : who === 'member' ? { login: 'm', role: 'member' } : null
    if (!(await gate.handle(req, res, { user, access: { ok: true, service: req.headers['x-test-service'] === '1' }, origin: ORIGIN }))) { res.writeHead(418); res.end() }
  })
  const base = await listen(front)
  t.after(() => { front.closeAllConnections(); front.close(); for (const s of sockets) s.destroy(); service.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const get = (route, headers = {}) => fetch(base + route, { headers: { 'x-test-user': 'admin', ...headers }, redirect: 'manual' })
  /** A request with the path exactly as written: fetch would tidy `..` away before it left. */
  const raw = (route, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: new URL(base).port, method, path: route, headers: { 'x-test-user': 'admin' } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }))
    })
    req.on('error', reject)
    req.end()
  })
  return { gate, env, seen, dropped, base, get, raw, plugin, dir, ORIGIN, approve: (h) => { approved = h } }
}

test('the mount is the admins\': members, service tokens and signed-out callers get "not found", and other addresses are not the block\'s', async (t) => {
  const w = await world(t)
  assert.equal((await w.get('/__thing/', { 'x-test-user': 'member' })).status, 404)
  assert.equal((await w.get('/__thing/api/x', { 'x-test-user': 'member' })).status, 404)
  assert.equal((await w.get('/__thing/', { 'x-test-service': '1' })).status, 404)
  assert.equal((await w.get('/__thing/', { 'x-test-user': '' })).status, 404)
  assert.equal(w.seen.length, 0)
  const ok = await w.get('/__thing/')
  assert.equal(ok.status, 200)
  assert.match(await ok.text(), /studio/)
  const bare = await w.get('/__thing')
  assert.deepEqual([bare.status, bare.headers.get('location')], [302, '/__thing/'])
  // Not below the mount: left to the rest of the gate.
  for (const other of ['/', '/__thingy', '/__thingy/api', '/api/thing', '/__harness/api/me']) assert.equal((await w.get(other)).status, 418, other)
})

test('the proxy: the token added and the caller\'s own secrets taken off, the path below the service address, the answer as it is', async (t) => {
  const w = await world(t)
  const r = await w.get('/__thing/api/profiles?limit=2', { cookie: 'harness_session=secret', authorization: 'Bearer forged', 'x-harness': '1', 'x-harness-user': 'a', 'x-steel-key': 'k', 'cf-access-jwt-assertion': 'jwt', 'x-own': 'kept' })
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { path: '/base/profiles?limit=2', method: 'GET', body: '' })
  // The service's cookies are not the browser's.
  assert.equal(r.headers.get('set-cookie'), null)
  assert.equal(r.headers.get('x-service'), 'yes')
  const h = w.seen[0].headers
  assert.equal(h.authorization, 'Bearer s3cret')
  for (const gone of ['cookie', 'x-harness', 'x-harness-user', 'cf-access-jwt-assertion']) assert.equal(h[gone], undefined, gone)
  assert.equal(h['x-own'], 'kept')
  // What else is taken off is the gate's own list (its `stripped`), with what the loaded plugins add: none was given here.
  assert.equal(h['x-steel-key'], 'k')
  const listed = await world(t, { stripped: (name) => name.startsWith('x-steel-') || name === 'x-own' })
  await listed.get('/__thing/api/profiles', { 'x-steel-key': 'k', 'x-own': 'gone', 'x-kept': '1', 'x-harness-user': 'a' })
  assert.deepEqual(['x-steel-key', 'x-own', 'x-kept', 'x-harness-user'].map((k) => listed.seen[0].headers[k]), [undefined, undefined, '1', undefined])
  assert.equal(h.host, new URL(w.env.THING_URL).host)
  // The folder of the proxy itself is the service's root.
  assert.equal((await (await w.get('/__thing/api')).json()).path, '/base/')

  // A write: from the harness's own pages only, and the body goes through.
  const post = (origin) => fetch(`${w.base}/__thing/api/profiles`, { method: 'POST', headers: { 'x-test-user': 'admin', 'content-type': 'application/json', origin }, body: JSON.stringify({ name: 'Z' }) })
  const cross = await post('https://evil.example')
  assert.deepEqual([cross.status, await cross.json()], [403, { error: 'Cross-site request refused.' }])
  const own = await post(w.ORIGIN)
  assert.equal(own.status, 200)
  assert.deepEqual(JSON.parse((await own.json()).body), { name: 'Z' })
  const big = 'x'.repeat(3 * 1024 * 1024)
  const upload = await fetch(`${w.base}/__thing/api/samples`, { method: 'PUT', headers: { 'x-test-user': 'admin', origin: w.ORIGIN }, body: big })
  assert.equal((await upload.json()).body.length, big.length)

  // What the service answers is what the browser gets: its errors, and its redirects, not followed.
  const gone = await w.get('/__thing/api/gone')
  assert.deepEqual([gone.status, await gone.text()], [404, '{"detail":"none"}'])
  const moved = await w.get('/__thing/api/moved')
  assert.deepEqual([moved.status, moved.headers.get('location'), moved.headers.get('set-cookie')], [302, 'https://elsewhere.example/', null])

  // A token the service refuses, and a service that is not there: said, as a fault of the harness's setup.
  w.env.THING_TOKEN = 'wrong'
  const refused = await w.get('/__thing/api/profiles')
  assert.deepEqual([refused.status, await refused.json()], [502, { error: 'Thing refused the harness token (THING_TOKEN).' }])
  w.env.THING_TOKEN = 's3cret'
  const free = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
  w.env.THING_URL = `http://127.0.0.1:${free}`
  const down = await w.get('/__thing/api/profiles')
  assert.equal(down.status, 502)
  assert.match((await down.json()).error, /^Thing is unreachable: /)
})

test('a long quiet answer is not cut when the block says never; with a limit, the same answer is given up on', async (t) => {
  // The same service and the same wait: only `idleTimeout` differs, so the limit is the block's and nothing else's.
  const never = await world(t)
  const started = Date.now()
  const late = await never.get('/__thing/api/quiet?ms=2500')
  assert.deepEqual([late.status, await late.text()], [200, 'RIFFlate'])
  assert.ok(Date.now() - started >= 2400)
  // Quiet in the middle of the body too.
  const body = await never.get('/__thing/api/quiet-body?ms=2500')
  assert.deepEqual([body.status, await body.text()], [200, 'RIFFlate'])

  const limited = await world(t, { block: change((b) => { b.proxy[0].idleTimeout = 1 }) })
  const cut = await limited.get('/__thing/api/quiet?ms=2500')
  assert.deepEqual([cut.status, await cut.json()], [504, { error: 'Thing did not answer for 1 s.' }])
  // Under the limit, it is waited for.
  assert.equal(await (await limited.get('/__thing/api/quiet?ms=300')).text(), 'RIFFlate')
  // Once the answer began, a body that stops is a broken answer, not a whole one.
  const half = await limited.get('/__thing/api/quiet-body?ms=2500')
  assert.equal(half.status, 200)
  await assert.rejects(half.text())
})

test('a streamed answer reaches the browser piece by piece', async (t) => {
  const w = await world(t)
  const r = await w.get('/__thing/api/stream')
  assert.equal(r.headers.get('content-type'), 'text/event-stream')
  const at = []
  let text = ''
  const decoder = new TextDecoder()
  for await (const chunk of r.body) { at.push(Date.now()); text += decoder.decode(chunk, { stream: true }) }
  assert.equal(text, 'data: 1\n\ndata: 2\n\ndata: 3\n\n')
  // Three events 150 ms apart: held back until the end, they would all arrive together. On a busy
  // machine the first may be read late, with the second: the last is still one interval behind.
  assert.ok(at.length >= 2, `${at.length} pieces`)
  assert.ok(at.at(-1) - at[0] >= 100, `${at.at(-1) - at[0]} ms between the first and the last piece`)
})

test('the browser going away ends the request to the service', async (t) => {
  const w = await world(t)
  const controller = new AbortController()
  const pending = fetch(`${w.base}/__thing/api/quiet?ms=60000`, { headers: { 'x-test-user': 'admin' }, signal: controller.signal }).catch((e) => e)
  const wait = async (check) => { const end = Date.now() + 5000; while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 20)) }
  await wait(() => w.seen.length)
  assert.equal(w.seen.length, 1)
  controller.abort()
  assert.equal((await pending).name, 'AbortError')
  // The service sees its caller leave, long before the minute it would have taken.
  await wait(() => w.dropped.length)
  assert.deepEqual(w.dropped, ['/quiet'])
})

test('no path climbs out: not to the service above its address, not to a file outside the folder', async (t) => {
  const w = await world(t)
  // The service's address is /base: nothing reaches what is beside or above it, however it is written.
  for (const route of ['/__thing/api/..%2fadmin', '/__thing/api/..%2f..%2fetc%2fpasswd', '/__thing/api/x/..%5c..%5cadmin', '/__thing/api/%252e%252e%252fadmin', '/__thing/api/a/%2e%2e%2f%2e%2e%2fadmin', '/__thing/api/.%2fadmin', '/__thing/api/a%00b']) {
    const r = await w.raw(route)
    assert.deepEqual([r.status, r.text], [400, '{"error":"Bad path"}'], route)
  }
  assert.equal(w.seen.length, 0)
  // Plain dot segments are resolved before anything is asked: these leave the proxy, and the mount.
  assert.equal((await w.raw('/__thing/api/../../other')).status, 418)
  assert.equal((await w.raw('/__thing/api/%2e%2e/%2e%2e/other')).status, 418)
  const sideways = await w.raw('/__thing/api/../assets/a.js')
  assert.deepEqual([sideways.status, sideways.text], [200, 'console.log(1)'])
  assert.equal(w.seen.length, 0)
  // Every request that did reach the service stayed below /base.
  await w.raw('/__thing/api/a/b%20c?q=..%2f')
  assert.deepEqual(w.seen.map((s) => s.url), ['/base/a/b%20c?q=..%2f'])

  // Files: an encoded climb is no file of the folder.
  for (const route of ['/__thing/..%2f..%2foutside.txt', '/__thing/..%2foutside.txt', '/__thing/assets/..%2f..%2f..%2foutside.txt', '/__thing/%2e%2e%2f%2e%2e%2foutside.txt', '/__thing/..%5c..%5coutside.txt']) {
    const r = await w.raw(route)
    assert.doesNotMatch(r.text, /not the plugin's/, route)
    assert.ok(r.status === 404 || /studio/.test(r.text), `${route}: ${r.status}`)
  }
  assert.equal((await w.raw('/__thing/%E0%A4%A')).status, 400)
  // A link in the folder that leads out of it is not followed.
  fs.symlinkSync(path.join(w.dir, 'outside.txt'), path.join(w.plugin, 'web', 'leak.txt'))
  const leak = await w.raw('/__thing/leak.txt')
  assert.equal(leak.status, 404)
  assert.doesNotMatch(leak.text, /not the plugin's/)
  // Nor a `dir` that is itself a link out of the plugin.
  fs.rmSync(path.join(w.plugin, 'web'), { recursive: true })
  fs.symlinkSync(w.dir, path.join(w.plugin, 'web'))
  assert.equal((await w.raw('/__thing/outside.txt')).status, 404)
})

test('the files: the index for the app\'s own routes, assets cached for good and never replaced by the index, reads only', async (t) => {
  const w = await world(t)
  const index = await w.get('/__thing/stories/12')
  assert.deepEqual([index.status, index.headers.get('content-type'), index.headers.get('cache-control'), index.headers.get('x-content-type-options')], [200, 'text/html; charset=utf-8', 'no-store', 'nosniff'])
  assert.match(await index.text(), /studio/)
  const asset = await w.get('/__thing/assets/a.js')
  assert.deepEqual([asset.status, asset.headers.get('content-type'), asset.headers.get('cache-control')], [200, 'text/javascript', 'private, max-age=31536000, immutable'])
  assert.equal((await w.get('/__thing/assets/nope.js')).status, 404)
  const head = await fetch(`${w.base}/__thing/assets/a.js`, { method: 'HEAD', headers: { 'x-test-user': 'admin' } })
  assert.deepEqual([head.status, await head.text()], [200, ''])
  const write = await fetch(`${w.base}/__thing/assets/a.js`, { method: 'POST', headers: { 'x-test-user': 'admin', origin: w.ORIGIN }, body: 'x' })
  assert.deepEqual([write.status, await write.json()], [405, { error: 'Method not allowed' }])
  // No build at all: said in a sentence, and not a blank page.
  fs.rmSync(path.join(w.plugin, 'web'), { recursive: true })
  const none = await w.get('/__thing/')
  assert.deepEqual([none.status, await none.text()], [503, 'The Thing studio is not in this image.\n'])
})

test('files below a path of their own: the bare path goes to its folder first, so the page\'s relative addresses hold', async (t) => {
  const w = await world(t, { block: change((b) => { b.static[0].path = '/studio' }) })
  const bare = await w.get('/__thing/studio?tab=a')
  assert.deepEqual([bare.status, bare.headers.get('location')], [302, '/__thing/studio/?tab=a'])
  const index = await w.get('/__thing/studio/')
  assert.deepEqual([index.status, await index.text()], [200, '<html>studio</html>'])
  assert.equal((await w.get('/__thing/studio/assets/a.js')).status, 200)
  // The proxy's own bare path is the service's root, as before, and nothing else is there.
  assert.equal((await (await w.get('/__thing/api')).json()).path, '/base/')
  assert.equal((await w.get('/__thing/')).status, 404)
})

test('a block that is not approved, changed, or without its variables answers "not found" for its whole mount; an approval applies at once', async (t) => {
  const w = await world(t, { approve: false })
  assert.equal(w.gate.state().code, 'approval')
  for (const route of ['/__thing', '/__thing/', '/__thing/api/profiles', '/__thing/assets/a.js']) {
    const r = await w.get(route)
    assert.deepEqual([r.status, await r.json()], [404, { error: 'not found' }], route)
  }
  assert.equal(w.seen.length, 0)
  // Approved as another block: still off.
  w.approve('0'.repeat(64))
  assert.equal(w.gate.state().code, 'changed')
  assert.equal((await w.get('/__thing/api/profiles')).status, 404)
  // Approved as it is: on, with no restart.
  w.approve(w.gate.hash)
  assert.equal((await w.get('/__thing/api/profiles')).status, 200)
  assert.equal((await w.get('/__thing/')).status, 200)
  // A variable taken away: off again, and nothing is sent anywhere.
  const before = w.seen.length
  w.env.THING_TOKEN = ''
  assert.equal(w.gate.state().code, 'env')
  assert.equal((await w.get('/__thing/api/profiles')).status, 404)
  assert.equal((await w.get('/__thing/')).status, 404)
  assert.equal(w.seen.length, before)
})
