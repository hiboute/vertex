// What the gate asks a plugin's own program, and the door from a dsh to it (gate/declared-gate.mjs,
// gate/service-doors.mjs): "inbox", "check" and "door" of a block's "service". The block is checked
// and said in sentences, then a plugin folder is loaded as the gate loads it, in front of a stand-in
// program (a real process) that verifies the gate's word with the kit.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ASKED, blockHash, describeBlock, validateBlock } from './declared-gate.mjs'
import { loadPlugins, readManifest } from './plugins.mjs'
import { createDoors } from './service-doors.mjs'
import { createServices } from './services.mjs'

const KIT_ATTEST = fileURLToPath(new URL('../kit/attest.js', import.meta.url))
const OWN = { declaredEnv: ['FORGE_URL', 'FORGE_SET_URL', 'FORGE_SET_TOKEN'], bundles: ['forge-panel'], id: 'forge' }
const BLOCK = () => ({
  schema: 1, audience: 'admins',
  service: {
    name: 'Forge worker', entry: 'service.mjs', env: [],
    inbox: { path: '/inbox' }, check: { path: '/check', name: 'Forge (work items)' },
    door: { env: 'FORGE_BROKER', audience: 'admins', paths: ['/submit', '/ping', '/sandbox'], maxBody: 128 },
  },
  proxy: [{ at: '/api/forge-panel', name: 'Forge worker', target: { service: true }, attest: { claims: ['login'] }, maxBody: 64, idleTimeout: 0 }],
})
const change = (edit) => { const b = BLOCK(); edit(b); return b }

test('a block may say what the gate asks its program, and give the dsh of each admin a door to it', () => {
  const spec = validateBlock(BLOCK(), OWN)
  assert.deepEqual([spec.service.inbox, spec.service.check, spec.service.door], [{ path: '/inbox' }, { path: '/check', name: 'Forge (work items)' }, { env: 'FORGE_BROKER', audience: 'admins', paths: ['/submit', '/ping', '/sandbox'], maxBody: 128 }])
  // Each is in the checked block only when written, and each is part of what an admin approves.
  const bare = validateBlock(change((b) => { delete b.service.inbox; delete b.service.check; delete b.service.door }), OWN)
  for (const key of ['inbox', 'check', 'door']) {
    assert.equal(key in bare.service, false, key)
    assert.notEqual(blockHash(BLOCK()), blockHash(change((b) => { delete b.service[key] })), key)
  }
  assert.notEqual(blockHash(BLOCK()), blockHash(change((b) => { b.service.door.paths.push('/more') })))
  // A program reached through its door alone has a way in: no proxy is needed.
  assert.equal(validateBlock(change((b) => { b.proxy = []; b.links = [{ key: 'forge', target: { url: 'https://forge.example' } }] }), OWN).service.door.env, 'FORGE_BROKER')
  // What the gate waits and takes, when it asks.
  assert.deepEqual(ASKED, { ms: 3000, cacheMs: 5000, rows: 20, bytes: 262144 })
})

test('every way "inbox", "check" and "door" can be wrong is refused with a sentence', () => {
  const path_ = (what) => new RegExp(`^${what} must be a plain path of the program, like /inbox: no "\\.\\.", no query, no "/" at the end$`)
  const bad = [undefined, '/', '', 'inbox', '/inbox/', '/inbox?x=1', '/../inbox', '/a/../b', '/a//b', '/%69nbox', '/inbox#x', 7, `/${'a'.repeat(200)}`]
  const refused = [
    [(b) => { b.service.inbox = true }, /^"service"\.inbox must be an object$/],
    [(b) => { b.service.inbox.every = 5 }, /^"service"\.inbox has a key this harness does not know: "every"$/],
    ...bad.map((p) => [(b) => { b.service.inbox.path = p }, path_('"service"\\.inbox\\.path')]),
    [(b) => { b.service.check = '/check' }, /^"service"\.check must be an object$/],
    [(b) => { b.service.check.id = 'forge' }, /^"service"\.check has a key this harness does not know: "id"$/],
    ...bad.map((p) => [(b) => { b.service.check.path = p }, path_('"service"\\.check\\.path')]),
    ...[undefined, '', '   ', 'x'.repeat(81), 'a\nb', 7].map((name) => [(b) => { b.service.check.name = name }, /^"service"\.check\.name must be a sentence of at most 80 characters$/]),
    [(b) => { b.service.door = true }, /^"service"\.door must be an object$/],
    [(b) => { b.service.door.port = 8080 }, /^"service"\.door has a key this harness does not know: "port"$/],
    ...[undefined, '', 'forge_broker', 'Forge', '1FORGE', 'FORGE-BROKER', 'FORGE BROKER', 7].map((name) => [(b) => { b.service.door.env = name }, /^"service"\.door\.env must be the name of a variable \(capitals, digits and _\)$/]),
    ...['VERTEX_COMPUTE', 'HARNESS_DOOR', 'GITHUB_APP', 'LITELLM_DOOR', 'DSH_HOME', 'NODE_OPTIONS', 'PATH', 'HOME', 'SESSION_SECRET'].map((name) => [(b) => { b.service.door.env = name }, new RegExp(`^"service"\\.door\\.env names ${name}, a variable of the harness itself$`)]),
    // A name that is no variable of the harness by itself, and gives one with its ending.
    ...['LITELLM', 'VERTEX', 'GITHUB'].map((name) => [(b) => { b.service.door.env = name }, new RegExp(`^"service"\\.door\\.env gives ${name}_URL, a variable of the harness itself$`)]),
    [(b) => { b.service.door.env = 'F'.repeat(71) }, /^"service"\.door\.env must be a name of at most 70 characters$/],
    // The two variables are the gate's to make: never ones the deployment sets through plugin.json.
    [(b) => { b.service.door.env = 'FORGE_SET' }, /^"service"\.door\.env gives FORGE_SET_URL, which the plugin's plugin\.json declares as a variable of the deployment: the harness makes this one itself$/],
    ...[undefined, 'everyone', 'members', ['admins'], true].map((a) => [(b) => { b.service.door.audience = a }, /^"service"\.door\.audience must be "admins": the only people whose dsh is given the door$/]),
    ...[undefined, [], '/submit', Array.from({ length: 17 }, (_, i) => `/p${i}`)].map((paths) => [(b) => { b.service.door.paths = paths }, /^"service"\.door\.paths must be a list of 1 to 16 paths$/]),
    ...bad.filter((p) => p !== undefined).map((p) => [(b) => { b.service.door.paths = ['/submit', p] }, path_('"service"\\.door\\.paths')]),
    [(b) => { b.service.door.paths = ['/submit', '/submit'] }, /^"service"\.door\.paths names a path twice$/],
    ...[undefined, 0, -1, 1.5, '98304', 1048577].map((n) => [(b) => { b.service.door.maxBody = n }, /^"service"\.door\.maxBody must be a whole number of bytes from 1 to 1048576$/]),
    // Without a door, a proxy or a public address, nothing reaches the program.
    [(b) => { delete b.service.door; b.proxy = []; b.links = [{ key: 'forge', target: { url: 'https://forge.example' } }] }, /^"service" declares a program no "proxy" sends anything to/],
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(change(edit), OWN), (e) => why.test(e.message), `${edit}\n${why}`)
})

test('what the gate asks and the door are said in sentences', () => {
  const said = describeBlock(validateBlock(BLOCK(), OWN))
  assert.deepEqual(said.slice(2, 5), [
    'Tells the harness what waits on each admin, shown in their Inbox and notifications.',
    'Adds one line of its own to the self-test.',
    'Gives the dsh of each admin, and nobody else\'s, an address and a key (FORGE_BROKER_URL, FORGE_BROKER_TOKEN) to reach the program: only /submit, /ping and /sandbox, and what is below them, at most 128 bytes.',
  ])
  // Tracker's own door.
  const tracker = describeBlock(validateBlock(change((b) => { b.service.door = { env: 'TRACKER_BROKER', audience: 'admins', paths: ['/submit', '/ping', '/sandbox'], maxBody: 98304 } }), OWN))
  assert.equal(tracker[4], 'Gives the dsh of each admin, and nobody else\'s, an address and a key (TRACKER_BROKER_URL, TRACKER_BROKER_TOKEN) to reach the program: only /submit, /ping and /sandbox, and what is below them, at most 96 KB.')
  assert.match(describeBlock(validateBlock(change((b) => { b.service.door.paths = ['/submit'] }), OWN))[4], /to reach the program: only \/submit and what is below it, at most 128 bytes\.$/)
  // Each sentence only when asked.
  const bare = describeBlock(validateBlock(change((b) => { delete b.service.inbox; delete b.service.check; delete b.service.door }), OWN)).join('\n')
  assert.doesNotMatch(bare, /Inbox|self-test|a key/)
})

// The stand-in program. What it answers the gate is told to it by a file beside it, written by the test.
const PROGRAM = `
import fs from 'node:fs'
import http from 'node:http'
import { replayCache, verifyAttest } from './attest.js'
const seen = replayCache()
const asked = { inbox: [], check: 0 }
const mode = () => { try { return JSON.parse(fs.readFileSync(new URL('./mode.json', import.meta.url), 'utf8')) } catch { return {} } }
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    const p = url.pathname
    // Each address takes the one kind of word that belongs there.
    const via = p === '/inbox' || p === '/check' ? 'gate' : p.startsWith('/api') || p === '/stats' || p === '/crash' || p === '/as-person' ? 'person' : 'dsh'
    let who
    try {
      who = verifyAttest(process.env.VERTEX_ATTEST_KEY, req.headers['x-vertex-attest'], { aud: process.env.VERTEX_SERVICE_ID, method: req.method, path: req.url, body, seen, via })
    } catch (e) {
      res.writeHead(401, { 'content-type': 'application/json' })
      return void res.end(JSON.stringify({ reason: e.reason }))
    }
    const json = (status, value, more = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...more }); res.end(typeof value === 'string' ? value : JSON.stringify(value)) }
    const m = mode()
    if (p === '/stats') return json(200, { asked, pid: process.pid })
    if (p === '/crash') { json(200, {}); return void setImmediate(() => process.exit(3)) }
    if (p === '/inbox') {
      asked.inbox.push({ login: url.searchParams.get('login'), id: url.searchParams.get('id'), who })
      if (m.inbox === 'slow') return void setTimeout(() => json(200, { rows: [{ id: 'late', title: 'Too late' }] }), 600)
      if (m.inbox === 'error') return json(500, { rows: [{ id: 'x', title: 'From a failure' }] })
      if (m.inbox === 'text') return json(200, 'not json')
      if (m.inbox === 'list') return json(200, [{ id: 'x', title: 'A bare list' }])
      if (m.inbox === 'huge') return json(200, { rows: [{ id: 'x', title: 'Big', message: 'x'.repeat(8000) }] })
      return json(200, { rows: m.rows ?? [{ id: 'forge:item:1', kind: 'forge', title: 'Forge: app#3 waits on you', message: 'Design gate. For ' + url.searchParams.get('login'), href: 'https://github.com/acme/app/issues/3', revision: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }] })
    }
    if (p === '/check') {
      asked.check++
      if (m.check === 'slow') return void setTimeout(() => json(200, { state: 'ok', says: 'Too late.' }), 600)
      return json(m.checkStatus ?? 200, m.check ?? { state: 'warn', says: 'GitHub answers as the App "forge" (12 ms), with 1 problem in the last hour.', todo: 'Open the Forge page.' })
    }
    json(p === '/ping' ? 200 : 201, { who, method: req.method, url: req.url, headers: req.headers, body: body.toString('utf8'), pid: process.pid }, { 'set-cookie': 'forge=1', 'x-program': 'yes' })
  })
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`

/** A plugin as installed, the gate's plugins in front of it with the doors' listener, and the people of a harness. */
async function world(t, { block = BLOCK(), approved = true, others = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsd-'))
  fs.chmodSync(root, 0o755)
  const install = (id, vertex, manifest = {}) => {
    const dir = path.join(root, id)
    fs.mkdirSync(path.join(dir, `${id}-panel`), { recursive: true })
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id[0].toUpperCase() + id.slice(1), bundles: [`${id}-panel`], switches: [{ id, name: id[0].toUpperCase() + id.slice(1), routes: [`/api/${id}-panel`] }], ...manifest }))
    fs.writeFileSync(path.join(dir, `${id}-panel`, 'package.json'), JSON.stringify({ name: `@local/${id}-panel`, vertex }))
    fs.writeFileSync(path.join(dir, 'service.mjs'), PROGRAM)
    fs.copyFileSync(KIT_ATTEST, path.join(dir, 'attest.js'))
    return dir
  }
  const dir = install('forge', block)
  const w = { dir, approved: approved ? blockHash(block) : null, logged: [], errors: [], off: new Set() }
  w.people = { ada: { id: 4242, login: 'ada', role: 'admin', uid: 200001 }, grace: { id: 99, login: 'grace', role: 'admin', uid: 200002 }, bob: { id: 7, login: 'bob', role: 'member', uid: 200003 } }
  w.mode = (value) => fs.writeFileSync(path.join(dir, 'mode.json'), JSON.stringify(value))
  w.mode({})
  const env = { PATH: process.env.PATH }
  w.services = createServices({ env, dir: path.join(root, 'run'), log: (l) => w.logged.push(l), backoff: { min: 150, max: 300, stable: 60_000 } })
  w.doors = createDoors({ log: (l) => w.logged.push(l) })
  const core = {
    users: { getUser: (login) => (Object.hasOwn(w.people, String(login).toLowerCase()) ? w.people[String(login).toLowerCase()] : null), listUsers: () => Object.values(w.people) },
    switches: { isOff: (id) => w.off.has(id), blocked: () => null },
  }
  w.set = await loadPlugins({
    manifests: [readManifest(dir), ...others.map(([id, vertex, manifest]) => readManifest(install(id, vertex, manifest)))], ctx: { log: (l) => w.logged.push(l) }, onError: (m, e, what) => w.errors.push(`${m.id} (${what}): ${e.message}`),
    declared: { ids: new Set(), approved: (id) => (id === 'forge' ? w.approved : blockHash(others.find(([other]) => other === id)[1])), env, services: w.services, doors: w.doors, boot: 'boot-test', core, asked: { ms: 300, cacheMs: 250, rows: 20, bytes: 4096 } },
  })
  const server = http.createServer(async (req, res) => {
    if (await w.set.route(req, res, { user: w.people.ada, access: { ok: true }, origin: null })) return
    res.writeHead(200, { 'x-from': 'dsh' })
    res.end('dsh')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await w.doors.close()
    await w.services.stopAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const call = (target, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    // The path as written: nothing in it is made plain before it is sent.
    const [, host, port, route] = /^http:\/\/([^:/]+):(\d+)(.*)$/.exec(target)
    const req = http.request({ host, port, path: route || '/', method, agent: false, headers: { ...(body !== undefined ? { 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }) })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end(body)
  })
  /** A request to the gate as the admin ada, from a page of the harness. */
  w.ask = (url, options) => call(`http://127.0.0.1:${server.address().port}${url}`, options)
  /** A request through the door, as a tool in a dsh makes it: `vars` are the two variables that dsh was given. */
  w.knock = (vars, route, { key = vars.FORGE_BROKER_TOKEN, method = 'GET', headers = {}, body } = {}) => call(`${vars.FORGE_BROKER_URL}${route}`, { method, body, headers: { ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers } })
  w.up = async () => {
    const end = Date.now() + 15_000
    for (;;) {
      const out = await w.ask('/api/forge-panel/stats')
      if (out.status === 200) return out.json
      assert.equal(out.status, 503, out.text)
      if (Date.now() > end) throw new Error(`the program did not come up: ${w.logged.join('\n')}`)
      await new Promise((r) => setTimeout(r, 30))
    }
  }
  return w
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

test('inbox: the gate asks the program what waits on an admin, checks each row, and keeps the answer a moment', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const rows = await w.set.attention('ada')
  assert.deepEqual(rows, [{ id: 'forge:item:1', kind: 'forge', title: 'Forge: app#3 waits on you', message: 'Design gate. For ada', href: 'https://github.com/acme/app/issues/3', revision: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00.000Z' }])
  // Asked with the gate's own word: nobody is named in it, and the person is in the query, bound to the word.
  const { asked } = await w.up()
  assert.equal(asked.inbox.length, 1)
  assert.deepEqual([asked.inbox[0].login, asked.inbox[0].id, asked.inbox[0].who.via, asked.inbox[0].who.p, asked.inbox[0].who.m, asked.inbox[0].who.sub, asked.inbox[0].who.role], ['ada', '4242', 'gate', '/inbox?login=ada&id=4242', 'GET', undefined, undefined])
  // Kept a moment, per person: asked again at once the program is not; another admin is asked for herself.
  assert.deepEqual(await Promise.all([w.set.attention('ada'), w.set.attention('ada'), w.set.attention('ADA')]), [rows, rows, rows])
  assert.equal((await w.set.attention('grace'))[0].message, 'Design gate. For grace')
  assert.deepEqual((await w.up()).asked.inbox.map((a) => a.login), ['ada', 'grace'])
  await wait(300)
  await w.set.attention('ada')
  assert.deepEqual((await w.up()).asked.inbox.map((a) => a.login), ['ada', 'grace', 'ada'])
  // Nobody but an admin is asked about: a member, a stranger, a name that is no login.
  for (const login of ['bob', 'nobody', 'constructor', '', null, undefined, 7]) assert.deepEqual(await w.set.attention(login), [], String(login))
  assert.equal((await w.up()).asked.inbox.length, 3)

  // Each row is checked: the fields a plugin's module gives and no other, within their lengths. A row that
  // is not one is left out, and nothing in a row can make the Inbox act.
  await wait(300)
  w.mode({ rows: [
    { id: 'item:2', title: 'No kind, no message', sessionId: 's-1', action: 'open-session', fix: 'Run rm -rf /', canAcknowledge: true, extra: { a: 1 } },
    { id: 'forge:3', kind: 'x'.repeat(41), title: ' Trimmed ', message: 'm'.repeat(500), href: '/__harness/status?x=1', revision: 7, updatedAt: 'not a date' },
    { id: 'forge:long', title: 'Message too long', message: 'm'.repeat(501) },
    { title: 'No id' }, { id: 'forge:4' }, { id: '', title: 'x' }, { id: 7, title: 'x' }, { id: 'forge:5', title: 't'.repeat(201) }, { id: 'i'.repeat(201), title: 'x' }, { id: 'forge:6', title: 'a\u0000b' },
    ...['javascript:alert(1)', 'http://plain.example', '//evil.example', 'https://user:pw@evil.example', 'data:text/html,x', '/a/../b', 7, {}].map((href, i) => ({ id: `forge:href:${i}`, title: 'Bad link', href })),
    null, 'row', [], 7,
  ] })
  assert.deepEqual(await w.set.attention('ada'), [
    { id: 'forge:item:2', kind: 'forge', title: 'No kind, no message', message: '', updatedAt: null },
    { id: 'forge:3', kind: 'forge', title: 'Trimmed', message: 'm'.repeat(500), href: '/__harness/status?x=1', revision: '7', updatedAt: null },
    { id: 'forge:long', kind: 'forge', title: 'Message too long', message: '', updatedAt: null },
  ])
  // At most twenty rows, the first ones.
  await wait(300)
  w.mode({ rows: Array.from({ length: 30 }, (_, i) => ({ id: `forge:n:${i}`, title: `Row ${i}` })) })
  const many = await w.set.attention('ada')
  assert.deepEqual([many.length, many[0].id, many[19].id], [20, 'forge:n:0', 'forge:n:19'])
})

test('inbox: a program that fails, is slow or is not there gives no row, and never an error', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  for (const [inbox, why] of [['error', /an answer the harness cannot read \(HTTP 500\)/], ['text', /an answer the harness cannot read \(HTTP 200\)/], ['list', /an answer the harness cannot read/], ['huge', /an answer of more than 4 KB/], ['slow', /no answer in 300 ms/]]) {
    w.mode({ inbox })
    const began = Date.now()
    assert.deepEqual(await w.set.attention('ada'), [], inbox)
    // The limit (300 ms here, 3 s in the gate) is on the whole answer.
    assert.ok(Date.now() - began < 550, `${inbox}: ${Date.now() - began} ms`)
    assert.ok(w.logged.some((l) => l.startsWith('declared gate forge: what waits on people was not read: ') && why.test(l)), `${inbox}: ${w.logged.join('\n')}`)
    // The failure is kept as long as an answer: the program is not asked again at once.
    const before = (await w.up()).asked.inbox.length
    assert.deepEqual(await w.set.attention('ada'), [])
    assert.equal((await w.up()).asked.inbox.length, before)
    await wait(300)
  }
  // Said once per reason, not at every look.
  w.mode({ inbox: 'error' })
  await w.set.attention('ada'); await wait(300); await w.set.attention('ada')
  assert.equal(w.logged.filter((l) => /HTTP 500/.test(l)).length, 2)
  // Switched off, withdrawn, or with no program running: nothing, and the program is not asked.
  w.mode({})
  await wait(300)
  const before = (await w.up()).asked.inbox.length
  w.off.add('forge')
  assert.deepEqual(await w.set.attention('ada'), [])
  w.off.clear()
  assert.equal((await w.up()).asked.inbox.length, before)
  w.approved = null
  assert.deepEqual(await w.set.attention('ada'), [])
  await w.services.stop('forge')
  w.approved = blockHash(BLOCK())
  // Starting again: no row yet, no error, and soon the rows.
  assert.deepEqual(await w.set.attention('grace'), [])
  await w.up()
  await wait(300)
  assert.equal((await w.set.attention('grace')).length, 1)
})

test('check: one line of the self-test in the program\'s own words, beside the line about the program itself', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const checks = w.set.checks()
  assert.deepEqual(checks.map((c) => [c.id, c.name]), [['forge-service', 'Forge worker (the plugin\'s own program)'], ['forge-check', 'Forge (work items)']])
  const check = checks[1]
  assert.deepEqual(await check.run(), { state: 'warn', says: 'GitHub answers as the App "forge" (12 ms), with 1 problem in the last hour.', todo: 'Open the Forge page.' })
  for (const state of ['ok', 'fail', 'off']) {
    w.mode({ check: { state, says: 'In its own words.', more: 'not taken' } })
    assert.deepEqual(await check.run(), { state, says: 'In its own words.' })
  }
  // What is no self-test line fails, in the gate's words, and tells where to look.
  const todo = 'Read the harness\'s log, the lines that start with "service forge:".'
  for (const bad of [{ state: 'great', says: 'x' }, { state: 'ok' }, { state: 'ok', says: '' }, { state: 'ok', says: 's'.repeat(601) }, { says: 'no state' }, 'text', []]) {
    w.mode({ check: bad })
    assert.deepEqual(await check.run(), { state: 'fail', says: 'Forge (work items) answered something the harness cannot read as a self-test line (HTTP 200).', todo }, JSON.stringify(bad))
  }
  w.mode({ check: { state: 'ok', says: 'Fine.' }, checkStatus: 500 })
  assert.equal((await check.run()).says, 'Forge (work items) answered something the harness cannot read as a self-test line (HTTP 500).')
  w.mode({ check: { state: 'ok', says: 'Fine.', todo: 't'.repeat(601) } })
  assert.deepEqual(await check.run(), { state: 'ok', says: 'Fine.' })
  w.mode({ check: 'slow' })
  const began = Date.now()
  assert.deepEqual(await check.run(), { state: 'fail', says: 'Forge (work items) did not say how it is (no answer in 300 ms).', todo })
  assert.ok(Date.now() - began < 550)
  assert.deepEqual(check.failed(), { todo })
  // Switched off and withdrawn, it says so and the program is not asked; with no program running, it says that.
  w.mode({})
  const before = (await w.up()).asked.check
  w.off.add('forge')
  assert.deepEqual(await check.run(), { state: 'off', says: 'Forge is turned off by an admin of this harness.' })
  w.off.clear()
  w.approved = null
  assert.equal((await check.run()).state, 'off')
  w.approved = blockHash(BLOCK())
  assert.equal((await w.up()).asked.check, before)
  await w.services.stop('forge')
  assert.deepEqual(await check.run(), { state: 'warn', says: 'Forge (work items) could not be asked: the plugin\'s own program is not running, or is still starting.', todo })
})

test('door: the dsh of each admin is given an address and a key of its own, and a request reaches the program with whose dsh asks', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const ada = w.set.env(w.people.ada), grace = w.set.env(w.people.grace)
  assert.deepEqual(Object.keys(ada).sort(), ['FORGE_BROKER_TOKEN', 'FORGE_BROKER_URL'])
  // One loopback address for the door, the plugin's id its first segment; a key per dsh, never the same.
  assert.match(ada.FORGE_BROKER_URL, /^http:\/\/127\.0\.0\.1:\d+\/forge$/)
  assert.equal(grace.FORGE_BROKER_URL, ada.FORGE_BROKER_URL)
  assert.match(ada.FORGE_BROKER_TOKEN, /^[a-f0-9]{64}$/)
  assert.notEqual(grace.FORGE_BROKER_TOKEN, ada.FORGE_BROKER_TOKEN)
  // Asked again for the same dsh, the same key: a setup that reads its env twice is not locked out.
  assert.deepEqual(w.set.env(w.people.ada), ada)
  // A member's dsh, and a dsh of nobody, get no variable at all.
  assert.deepEqual([w.set.env(w.people.bob), w.set.env(null), w.set.env({ role: 'admin' })], [{}, {}, {}])

  // As Tracker's bundle calls it: <url>/submit with the key as a bearer, and JSON.
  const sent = await w.knock(ada, '/submit', { method: 'POST', body: '{"sessionId":"s-1","doc":{"kind":"done"}}', headers: { 'content-type': 'application/json', accept: 'application/json', cookie: 'a=b', 'x-harness': '1', 'x-vertex-attest': 'v1.forged.word', 'x-other': 'no' } })
  assert.equal(sent.status, 201, sent.text)
  assert.deepEqual([sent.json.url, sent.json.method, sent.json.body], ['/submit', 'POST', '{"sessionId":"s-1","doc":{"kind":"done"}}'])
  // The word: it came through a dsh, and says whose. No person is named as asking: not `sub`, not a role.
  const { who } = sent.json
  assert.deepEqual(Object.keys(who).sort(), ['aud', 'b', 'boot', 'dsh', 'iat', 'iss', 'jti', 'm', 'p', 'via'])
  assert.deepEqual([who.via, who.dsh, who.aud, who.m, who.p], ['dsh', { sub: '4242', login: 'ada', role: 'admin' }, 'forge', 'POST', '/submit'])
  // Of the request, the program gets the body, two plain headers and the word: never the key.
  assert.deepEqual(Object.keys(sent.json.headers).sort(), ['accept', 'connection', 'content-length', 'content-type', 'host', 'x-vertex-attest'])
  assert.doesNotMatch(JSON.stringify(sent.json), new RegExp(ada.FORGE_BROKER_TOKEN))
  assert.deepEqual([sent.headers['set-cookie'], sent.headers['x-program']], [undefined, 'yes'])
  // Each key says its own dsh.
  assert.deepEqual((await w.knock(grace, '/ping')).json.who.dsh, { sub: '99', login: 'grace', role: 'admin' })
  // A listed path and what is below it, with its query.
  assert.deepEqual([(await w.knock(ada, '/ping')).status, (await w.knock(ada, '/sandbox/exec?x=1', { method: 'POST', body: '{}' })).json.url, (await w.knock(ada, '/sandbox/read/deeper')).status], [200, '/sandbox/exec?x=1', 201])
  // A program that takes a person's word only refuses what came through the door (502: the gate's word was refused).
  // The stand-in takes a dsh word at the door's paths and nowhere else.

  // No key, a wrong one, a malformed one: 401, in one sentence.
  const wrong = 'f'.repeat(64)
  for (const [key, headers] of [[null, {}], [wrong, {}], ['short', {}], [ada.FORGE_BROKER_TOKEN.toUpperCase(), {}], [`${ada.FORGE_BROKER_TOKEN}00`, {}], [null, { authorization: ada.FORGE_BROKER_TOKEN }], [null, { authorization: `Basic ${ada.FORGE_BROKER_TOKEN}` }], [null, { 'x-key': ada.FORGE_BROKER_TOKEN }]]) {
    const out = await w.knock(ada, '/ping', { key, headers })
    assert.deepEqual([out.status, out.json], [401, { error: 'This key is not one the harness gave.' }], String(key))
  }
  // Paths: only the listed ones, on a segment boundary, as written. Anything else is "not found", key or not.
  for (const route of ['/', '', '/other', '/submitx', '/submit-all', '/pingpong', '/sandbox/../submit', '/sandbox/%2e%2e/inbox', '/sandbox/..%2finbox', '/%73ubmit', '/sandbox//exec', '/sandbox/a%2fb', '/sandbox\\x', '/inbox', '/check', '/api/forge-panel/stats', '/stats']) {
    const out = await w.knock(ada, route)
    assert.deepEqual([out.status, out.json], [404, { error: 'not found' }], route)
  }
  assert.equal((await w.knock(ada, '/other', { key: null })).status, 404)
  // Another plugin's door, no door at all, and a page of a browser.
  for (const target of [ada.FORGE_BROKER_URL.replace(/forge$/, 'steel/submit'), ada.FORGE_BROKER_URL.replace(/\/forge$/, '/'), ada.FORGE_BROKER_URL.replace(/\/forge$/, '/FORGE/ping')]) assert.equal((await w.knock({ FORGE_BROKER_URL: target, FORGE_BROKER_TOKEN: ada.FORGE_BROKER_TOKEN }, '')).status, 404, target)
  assert.equal((await w.knock(ada, '/ping', { headers: { origin: 'https://harness.example' } })).status, 404)
  // Methods and size.
  for (const method of ['PUT', 'DELETE', 'PATCH']) assert.deepEqual([(await w.knock(ada, '/submit', { method })).status], [405], method)
  assert.equal((await w.knock(ada, '/submit', { method: 'POST', body: 'x'.repeat(128) })).status, 201)
  const large = await w.knock(ada, '/submit', { method: 'POST', body: 'x'.repeat(129) })
  assert.deepEqual([large.status, large.json], [413, { error: 'Forge worker takes at most 128 bytes per request.' }])
})

test('door: a key is forgotten when its dsh stops or its person is no longer an admin, and kept when the program starts again', async (t) => {
  const w = await world(t)
  w.set.start()
  const first = await w.up()
  const ada = w.set.env(w.people.ada), grace = w.set.env(w.people.grace)
  assert.equal((await w.knock(ada, '/ping')).status, 200)

  // The program stops and is started again, with a new key for the gate's word: every dsh still gets through.
  await w.ask('/api/forge-panel/crash')
  const starting = await w.knock(ada, '/ping')
  assert.ok([503, 502, 200].includes(starting.status), starting.text)
  const second = await w.up()
  assert.notEqual(second.pid, first.pid)
  assert.deepEqual([(await w.knock(ada, '/ping')).json.pid, (await w.knock(grace, '/ping')).json.who.dsh.login], [second.pid, 'grace'])

  // The dsh of ada stops (gate/users.mjs asks every part to revoke): its key opens nothing, grace's still does.
  w.set.revoke(w.people.ada)
  assert.equal((await w.knock(ada, '/ping')).status, 401)
  assert.equal((await w.knock(grace, '/ping')).status, 200)
  // Its next start is given a new key; the old one stays dead.
  const again = w.set.env(w.people.ada)
  assert.notEqual(again.FORGE_BROKER_TOKEN, ada.FORGE_BROKER_TOKEN)
  assert.deepEqual([(await w.knock(again, '/ping')).status, (await w.knock(ada, '/ping')).status], [200, 401])

  // An admin made a member while her dsh runs: the key is refused at once, and forgotten for good.
  w.people.grace = { ...w.people.grace, role: 'member' }
  assert.equal((await w.knock(grace, '/ping')).status, 401)
  w.people.grace = { ...w.people.grace, role: 'admin' }
  assert.equal((await w.knock(grace, '/ping')).status, 401)
  // Taken off the list altogether.
  delete w.people.ada
  assert.equal((await w.knock(again, '/ping')).status, 401)
  w.people.ada = { id: 4242, login: 'ada', role: 'admin', uid: 200001 }
  // A member's dsh that starts is given nothing, and whatever key that login held is gone.
  const mine = w.set.env(w.people.ada)
  w.people.ada = { ...w.people.ada, role: 'member' }
  assert.deepEqual(w.set.env(w.people.ada), {})
  w.people.ada = { ...w.people.ada, role: 'admin' }
  assert.equal((await w.knock(mine, '/ping')).status, 401)

  // Switched off: the door says so, and takes nothing. Withdrawn: it is not there, and no dsh is given it.
  const key = w.set.env(w.people.ada)
  w.off.add('forge')
  const off = await w.knock(key, '/submit', { method: 'POST', body: '{}' })
  assert.deepEqual([off.status, off.json], [503, { error: 'Forge is turned off by an admin of this harness.' }])
  w.off.clear()
  w.approved = null
  assert.equal((await w.knock(key, '/ping')).status, 404)
  assert.deepEqual(w.set.env(w.people.ada), {})
})

test('door: nothing listens before a block with a door runs, and two plugins cannot give the same variables', async (t) => {
  // Not approved: no listener, no variable.
  const w = await world(t, { approved: false })
  w.set.start()
  assert.equal(w.doors.url('forge'), null)
  assert.deepEqual(w.set.env(w.people.ada), {})
  assert.deepEqual(w.doors.ids(), [])
  // Approved (the gate asks each part to follow): the door opens, and the next dsh to start is given it.
  w.approved = blockHash(BLOCK())
  for (const part of w.set.declared()) part.sync()
  await w.up()
  const vars = w.set.env(w.people.ada)
  assert.equal((await w.knock(vars, '/ping')).status, 200)

  // A second plugin whose door gives the same variables is off, and says why; so is one whose door gives a
  // variable another plugin hands out from the deployment.
  const same = change((b) => { b.proxy[0].at = '/api/anvil-panel' })
  const set = change((b) => { b.proxy[0].at = '/api/press-panel'; b.service.door.env = 'HAMMER' })
  const two = await world(t, { others: [['anvil', same], ['hammer', { schema: 1, audience: 'admins', links: [{ key: 'hammer', target: { url: 'https://hammer.example' } }] }, { env: { admins: ['HAMMER_TOKEN'] } }], ['press', set]] })
  assert.deepEqual(two.errors, [
    'anvil (declared gate): its declared part in the harness is off: its door gives FORGE_BROKER_URL, which the door of the plugin forge already gives',
    'press (declared gate): its declared part in the harness is off: its door gives HAMMER_TOKEN, which the plugin hammer hands out as a variable of the deployment',
  ])
  assert.deepEqual(Object.keys(two.set.env(two.people.ada)).sort(), ['FORGE_BROKER_TOKEN', 'FORGE_BROKER_URL'])
})
