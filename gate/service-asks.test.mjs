// What a plugin's own program may ask the gate (gate/service-asks.mjs, gate/services.mjs, kit/gate.js):
// the block's "asks" as it is checked and said, each call allowed and refused with the gate's real
// audit trail and error log behind it, then a real program, as a user of its own when the tests run
// as root, asking over the socket the gate serves in its folder.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { GateError, gateClient, peopleSnapshot } from '../kit/gate.js'
import { createAudit, isKind, kindName, KINDS } from './audit.mjs'
import { csvLines } from './audit-export.mjs'
import { blockHash, describeBlock, validateBlock } from './declared-gate.mjs'
import { auditPage } from './pages.mjs'
import { loadPlugins, readManifest } from './plugins.mjs'
import { ASKS, LIMITS, createAsks, plainPath, underAny } from './service-asks.mjs'
import { GATE_SOCKET_NAME, createServices, serviceUid } from './services.mjs'
import { createStatus } from './status.mjs'

const KIT_GATE = fileURLToPath(new URL('../kit/gate.js', import.meta.url))
const ROOT = process.getuid() === 0
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vask-'))
  fs.chmodSync(dir, 0o755)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
const until = async (what, fn, ms = 10_000) => {
  const end = Date.now() + ms
  for (;;) {
    const out = await fn()
    if (out) return out
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

// A block as the Foundry plugin's would be: a program that keeps files and asks the gate for all four.
const BLOCK = () => ({
  schema: 1,
  audience: 'admins',
  service: {
    name: 'Foundry', entry: 'service.mjs',
    asks: { people: true, audit: true, status: true, dsh: { of: 'admins', start: true, paths: ['/api/capability-profiles', '/api/foundry', '/api/missions'] } },
  },
  proxy: [{ at: '/api/foundry', name: 'Foundry', target: { service: true }, attest: { claims: ['login', 'role'] }, maxBody: 65536 }],
  switches: [{ id: 'foundry-runs', name: 'Foundry runs', routes: ['/api/foundry'], rows: [] }],
})
const change = (fn) => { const b = BLOCK(); fn(b); return b }
const OWN = { bundles: ['foundry'], id: 'foundry' }

test('a block may list what its program asks the gate: people, audit, status, and paths in the dsh of an admin', () => {
  assert.deepEqual(ASKS, ['people', 'audit', 'status', 'dsh'])
  assert.deepEqual(validateBlock(BLOCK(), OWN).service, {
    name: 'Foundry', entry: 'service.mjs', env: [],
    asks: { people: true, audit: true, status: true, dsh: { of: 'admins', start: true, paths: ['/api/capability-profiles', '/api/foundry', '/api/missions'] } },
  })
  // Each alone, and only what is written: a key left out is not there, and nothing is asked by default.
  for (const key of ['people', 'audit', 'status']) assert.deepEqual(validateBlock(change((b) => { b.service.asks = { [key]: true } }), OWN).service.asks, { [key]: true })
  assert.deepEqual(validateBlock(change((b) => { b.service.asks = { dsh: { of: 'admins', start: false, paths: ['/api/missions/state'] } } }), OWN).service.asks, { dsh: { of: 'admins', start: false, paths: ['/api/missions/state'] } })
  assert.equal('asks' in validateBlock(change((b) => { delete b.service.asks }), OWN).service, false)
  assert.deepEqual(validateBlock(change((b) => { b.service.asks.dsh.paths = ['/api/a', '/api/a.b/c_d-e', '/api/A1'] }), OWN).service.asks.dsh.paths, ['/api/a', '/api/a.b/c_d-e', '/api/A1'])
  assert.equal(validateBlock(change((b) => { b.service.asks.dsh.paths = Array.from({ length: 16 }, (_, i) => `/api/p${i}`) }), OWN).service.asks.dsh.paths.length, 16)
})

test('every way "asks" can be wrong is refused with a sentence', () => {
  const paths = /^"service"\.asks\.dsh\.paths must list plain paths under \/api\/, like \/api\/missions: no "\.\.", no query, no trailing "\/"$/
  const refused = [
    [(b) => { b.service.asks = true }, /^"service"\.asks must be an object$/],
    [(b) => { b.service.asks = ['people'] }, /^"service"\.asks must be an object$/],
    [(b) => { b.service.asks = {} }, /^"service"\.asks lists nothing: leave it out$/],
    // What is never offered has no key: sessions, secrets, tokens, another program.
    ...['sessions', 'session', 'secret', 'secrets', 'key', 'signingKey', 'tokens', 'githubToken', 'env', 'users', 'switches', 'store', 'services', 'socket', 'hooks', 'compute', 'gh', 'email'].map((key) => [(b) => { b.service.asks[key] = true }, new RegExp(`^"service"\\.asks has a key this harness does not know: "${key}"$`)]),
    ...['people', 'audit', 'status'].flatMap((key) => [false, 'yes', 1, null, {}, [], 'true'].map((value) => [(b) => { b.service.asks[key] = value }, new RegExp(`^"service"\\.asks\\.${key} can only be true$`)])),
    // dsh: whose, whether it may be started, and which paths. All three are said.
    [(b) => { b.service.asks.dsh = true }, /^"service"\.asks\.dsh must be an object$/],
    [(b) => { b.service.asks.dsh.login = 'ada' }, /^"service"\.asks\.dsh has a key this harness does not know: "login"$/],
    [(b) => { b.service.asks.dsh.methods = ['GET'] }, /^"service"\.asks\.dsh has a key this harness does not know: "methods"$/],
    ...[undefined, 'everyone', 'members', 'all', 'admin', '*', ['admins'], true, null].map((of) => [(b) => { b.service.asks.dsh.of = of }, /^"service"\.asks\.dsh\.of must be "admins": the only people whose dsh a program may call$/]),
    ...[undefined, 'true', 1, 0, null, 'yes'].map((start) => [(b) => { b.service.asks.dsh.start = start }, /^"service"\.asks\.dsh\.start must be true \(the harness may start a dsh that is not running\) or false$/]),
    ...[undefined, '/api/missions', [], {}, null, Array.from({ length: 17 }, (_, i) => `/api/p${i}`)].map((list) => [(b) => { b.service.asks.dsh.paths = list }, /^"service"\.asks\.dsh\.paths must be a list of 1 to 16 paths$/]),
    ...[
      // Not under /api/, and never the harness's own addresses.
      '/', '/api', '/api/', '/__harness', '/__harness/api/users', '/__hooks/x', '/apis/x', '/API/x', 'api/missions', '//api/missions', '/x/api/missions', 'https://evil.example/api/x', '/__mcp',
      // Nothing that climbs, encoded or not, and nothing but plain segments.
      '/api/..', '/api/../__harness', '/api/missions/..', '/api/missions/../../__harness', '/api/./missions', '/api/.hidden', '/api/%2e%2e/x', '/api/missions%2f..', '/api/%2E%2E', '/api/missions/%2e%2e%2f__harness', '/api/..%2f', '/api/mis sions', '/api/missions\\x', '/api/missions\n', '/api/a//b',
      // No query, no fragment, no trailing "/", no pattern.
      '/api/missions?x=1', '/api/missions#x', '/api/missions/', '/api/*', '/api/missions/*', '/api/~x', `/api/${'a'.repeat(200)}`,
      7, null, {}, ['/api/x'],
    ].map((p) => [(b) => { b.service.asks.dsh.paths = [p] }, paths]),
    [(b) => { b.service.asks.dsh.paths = ['/api/missions', '/api/__harness'] }, paths],
    [(b) => { b.service.asks.dsh.paths = ['/api/missions', '/api/foundry', '/api/missions'] }, /^"service"\.asks\.dsh\.paths names a path twice$/],
  ]
  for (const [edit, why] of refused) assert.throws(() => validateBlock(change(edit), OWN), (e) => why.test(e.message), `${edit}\n${why}`)
  // "asks" is the program's: a block without one has nowhere to say it.
  assert.throws(() => validateBlock({ schema: 1, mount: '/__x', audience: 'admins', asks: { people: true } }), /^Error: The vertex block has a key this harness does not know: "asks"$/)
})

test('what a program may ask is said in sentences, each one only when asked, and any change is another block to approve', () => {
  const lines = (edit = () => {}) => describeBlock(validateBlock(change(edit), OWN))
  const all = lines()
  assert.deepEqual(all, [
    'Starts the plugin\'s own program service.mjs as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given no variable and nothing else of the deployment. If it stops, the harness starts it again.',
    'It can reach the network like the harness itself.',
    'May read who the people of the harness are: login, GitHub number and role. No email, no token.',
    'May write lines in the audit trail, each marked as written by this plugin.',
    'May raise a problem on the Status page, under its own name.',
    'May call /api/capability-profiles, /api/foundry, /api/missions in the dsh of any admin, as the harness itself, and start that dsh when it is not running: it can start agent runs there in that admin\'s name.',
    'Answers /api/foundry/... itself, for admins only, in place of each person\'s dsh, and sends it to that program with the harness\'s word for who asks (login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 64 KB.',
    'Feature switch "Foundry runs" (foundry-runs): off, it refuses /api/foundry.',
  ])
  // Without the right to start one, the sentence says only what is left.
  assert.equal(lines((b) => { b.service.asks.dsh = { of: 'admins', start: false, paths: ['/api/missions'] } })[5], 'May call /api/missions in the dsh of any admin, as the harness itself: it can start agent runs there in that admin\'s name.')
  // Each key gives its own sentence and no other; none asked, none said.
  const said = { people: all[2], audit: all[3], status: all[4], dsh: all[5] }
  for (const key of ASKS) {
    const only = lines((b) => { b.service.asks = { [key]: BLOCK().service.asks[key] } })
    assert.deepEqual(only.slice(2, -2), [said[key]], key)
  }
  assert.deepEqual(lines((b) => { delete b.service.asks }).slice(2, -2), [])
  // After the folder and the memory, before what the block answers.
  const full = lines((b) => { b.service.data = { adopt: 'auth:foundry' }; b.service.memory = 1024 })
  assert.deepEqual(full.slice(2, 5), ['Keeps its own files in a folder of the data volume that only it and the harness can open.', 'Takes over the folder foundry of the harness\'s own data, which this plugin kept there until now.', 'May use up to 1024 MB of memory.'])
  assert.deepEqual(full.slice(5, 9), [said.people, said.audit, said.status, said.dsh])
  // Its own switches may always be asked about, and that is not said: no sentence names a switch call.
  for (const line of all.slice(0, 7)) assert.doesNotMatch(line, /switch/i)
  for (const edit of [(b) => { delete b.service.asks.people }, (b) => { delete b.service.asks.audit }, (b) => { delete b.service.asks.status }, (b) => { delete b.service.asks.dsh }, (b) => { b.service.asks.dsh.start = false }, (b) => { b.service.asks.dsh.paths.push('/api/workbench') }, (b) => { b.service.asks.dsh.paths.pop() }]) {
    assert.notEqual(blockHash(change(edit)), blockHash(BLOCK()), edit.toString())
  }
})

test('a path for a dsh is made plain before it is matched: nothing climbs or hides, and a prefix ends on a segment', () => {
  for (const [written, plain] of [['/api/missions', '/api/missions'], ['/api/missions/act', '/api/missions/act'], ['/api/missions/', '/api/missions/'], ['/api/foundry/watch', '/api/foundry/watch'], ['/api/m%69ssions/state', '/api/missions/state'], ['/api/missions/a%20b', '/api/missions/a b'], ['/api/missions/%2561', '/api/missions/a']]) assert.equal(plainPath(written), plain, written)
  for (const bad of [
    '/api/missions/..', '/api/missions/../x', '/api/../__harness/api/users', '/api/./missions', '/api/missions/.',
    '/api/missions/%2e%2e/x', '/api/missions/%2E%2E', '/api/missions/%252e%252e/x', '/api/missions/%25252e%25252e/x', '/api/missions/.%2e/x', '/api/%2e/x',
    '/api/missions%2f..%2f..%2f__harness', '/api/missions%2fact', '/api/missions/%2fx', '/api/missions%252fact', '/api/missions/..%5cx', '/api/missions\\..\\x', '/api/missions%5c..',
    '/api//missions', '/api/missions//act', '//api/missions', '/api/missions/%00', '/api/missions/\n', '/api/missions/%0a', '/api/missions/%', '/api/missions/%zz', '/api/%25%32%35%32%35%32%35%32%65',
    'api/missions', '', null, 7, `/${'a'.repeat(2001)}`,
  ]) assert.equal(plainPath(bad), null, String(bad))
  const prefixes = ['/api/missions', '/api/foundry/watch']
  for (const p of ['/api/missions', '/api/missions/', '/api/missions/act', '/api/missions/a/b/c', '/api/foundry/watch', '/api/foundry/watch/1']) assert.equal(underAny(p, prefixes), true, p)
  for (const p of ['/api/mission', '/api/missions-x', '/api/missionsx/act', '/api/missions.json', '/api/foundry', '/api/foundry/watcher', '/api/foundry/state', '/api', '/api/', '/__harness/api/missions', '/x/api/missions', '/api/workbench/processes']) assert.equal(underAny(p, prefixes), false, p)
})

// The people of the harness as the gate holds them: what a program must never see is all here.
const RECORDS = {
  ada: { login: 'ada', id: 4242, name: 'Ada L.', avatar: 'https://avatars.example/ada', role: 'admin', addedBy: 'HARNESS_ADMINS', addedAt: '2026-01-01T00:00:00.000Z', lastSeen: '2026-11-01T00:00:00.000Z', uid: 1000, port: 31999, home: '/data/home', dshHome: '/data/dsh', legacy: true, email: 'ada@private.example', limits: { dailyTokens: 5 } },
  bob: { login: 'bob', id: 7, name: 'Bob', avatar: null, role: 'member', addedBy: 'ada', addedAt: '2026-02-01T00:00:00.000Z', lastSeen: null, uid: 200001, port: 31998, home: '/data/users/bob/home', dshHome: '/data/users/bob/dsh', legacy: false },
  cyd: { login: 'cyd', id: null, name: 'cyd', avatar: null, role: 'admin', addedBy: 'ada', addedAt: '2026-03-01T00:00:00.000Z', lastSeen: null, uid: 200002, port: 31997, home: '/data/users/cyd/home', dshHome: '/data/users/cyd/dsh', legacy: false },
}
// Nothing of this may ever be in an answer: the ports, the tokens, an email, a home.
const NEVER = ['31999', '31998', '31997', 'dsh-token-ada', 'dsh-token-cyd', 'dsh-auth', 'private.example', '/data/home', '/data/users', 'avatars.example', 'HARNESS_ADMINS', 'dailyTokens', 'generation', 'ECONNREFUSED']

/** The gate's side, real where it keeps something (the audit trail, the error log), with a stand-in for the people and their dsh. */
function core(t) {
  const authDir = temp(t)
  const logged = []
  const audit = createAudit({ authDir, log: (l) => logged.push(l) })
  const status = createStatus({ authDir, env: {}, log: (l) => logged.push(l) })
  const off = new Set()
  const running = new Map([['ada', { port: 31999, token: 'dsh-token-ada', generation: '1:2' }]])
  const calls = [], starts = []
  const w = {
    authDir, logged, audit, status, off, running, calls, starts,
    // What a dsh answers, by path; a function for anything else.
    answer: (request) => ({ status: 200, headers: { 'set-cookie': ['dsh-auth-1=secret'], 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ agent: true, path: request.path, method: request.method ?? 'GET', got: request.body ? JSON.parse(request.body.toString()) : null })) }),
    core: {
      users: {
        listUsers: () => Object.values(RECORDS).map((u) => ({ login: u.login, id: u.id, name: u.name, avatar: u.avatar, role: u.role, addedBy: u.addedBy, addedAt: u.addedAt, lastSeen: u.lastSeen, protected: u.login === 'ada', running: running.has(u.login) })),
        getUser: (login) => RECORDS[String(login).toLowerCase()] ?? null,
      },
      audit: { record: (entry) => audit.record(entry) },
      status: { report: (...a) => status.report(...a), dismiss: (...a) => status.dismiss(...a) },
      switches: { isOff: (id) => off.has(id) },
      dsh: {
        running: (user) => running.get(user.login) ?? null,
        ensure: async (user) => { starts.push(user.login); const dsh = { port: user.port, token: `dsh-token-${user.login}`, generation: '3:4' }; running.set(user.login, dsh); return dsh },
        request: async (dsh, request) => { calls.push({ dsh, ...request }); return w.answer(request) },
      },
    },
  }
  return w
}

/** The answers of the gate for one plugin, served on a socket as gate/services.mjs serves them, and the kit's client on it. */
async function served(t, w, { asks = BLOCK().service.asks, id = 'foundry', name = 'Foundry', switches = ['foundry', 'foundry-runs'], active = () => true, limits } = {}) {
  const dir = temp(t)
  const socketPath = path.join(dir, GATE_SOCKET_NAME)
  const handle = createAsks({ id, name, asks, switches, active, core: w.core, log: (l) => w.logged.push(l), ...(limits ? { limits } : {}) })
  const server = http.createServer(handle)
  await new Promise((resolve) => server.listen(socketPath, resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const texts = []
  /** One raw call: `{status, json, text, headers}`. */
  const raw = (method, url, body, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method, path: url, agent: false, headers }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { texts.push(text + JSON.stringify(res.headers)); let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body))
  })
  return { client: gateClient({ socketPath }), raw, socketPath, texts }
}
const refusedWith = (status, sentence) => (e) => e instanceof GateError && e.status === status && (sentence instanceof RegExp ? sentence.test(e.message) : e.message === sentence)

test('people: the login, the GitHub number and the role of each, and nothing else the gate knows of them', async (t) => {
  const w = core(t)
  const { client, raw, texts } = await served(t, w)
  assert.deepEqual(await client.people(), [{ login: 'ada', id: 4242, role: 'admin' }, { login: 'bob', id: 7, role: 'member' }, { login: 'cyd', id: null, role: 'admin' }])
  assert.deepEqual(await client.person('ada'), { login: 'ada', id: 4242, role: 'admin' })
  assert.deepEqual(await client.person('BOB'), { login: 'bob', id: 7, role: 'member' })
  // Nobody of that login: null, and for a name that is no login at all too (the list is not reached by a path).
  for (const login of ['nobody', 'constructor', '__proto__', '../ada', 'ada/../bob', 'a'.repeat(40), '', 'ada?x=1']) assert.equal(await client.person(login), null, login)
  assert.equal((await raw('GET', '/v1/people/ada/token')).status, 404)
  assert.equal((await raw('POST', '/v1/people', {})).status, 405)
  assert.deepEqual(await client.allowed(), { id: 'foundry', asks: ['people', 'audit', 'status', 'dsh'], switches: ['foundry', 'foundry-runs'] })
  for (const text of texts) for (const never of NEVER) assert.equal(text.includes(never), false, `${never} in ${text}`)
  // Not asked: refused, with the reason, and nothing of the people is said.
  const quiet = await served(t, w, { asks: { audit: true } })
  await assert.rejects(quiet.client.people(), refusedWith(403, 'The harness refuses: the approved part of Foundry in the harness does not ask to read who the people of the harness are ("asks": "people").'))
  await assert.rejects(quiet.client.person('ada'), refusedWith(403, /does not ask to read who the people of the harness are/))
  assert.deepEqual((await quiet.raw('GET', '/v1/people')).json.notAsked, 'people')
  assert.deepEqual(await quiet.client.allowed(), { id: 'foundry', asks: ['audit'], switches: ['foundry', 'foundry-runs'] })
})

test('people as a snapshot: the whole list in one call, kept, read again by itself and when asked, and looked up at once', async (t) => {
  const w = core(t)
  const { client, raw } = await served(t, w)
  let calls = 0
  const counted = async () => { calls++; return client.people() }
  const kept = peopleSnapshot(counted, { everyMs: 1000 })
  t.after(() => kept.stop())
  // Before the first reading: nobody, and no error.
  assert.deepEqual([kept.get('ada'), kept.all(), kept.at()], [null, [], null])
  assert.equal(await kept.ready, true)
  assert.equal(calls, 1)
  // At once, whatever the case of the login; only a person's own record, never a name that is no login.
  assert.deepEqual([kept.get('ada'), kept.get('ADA'), kept.get('bob')], [{ login: 'ada', id: 4242, role: 'admin' }, { login: 'ada', id: 4242, role: 'admin' }, { login: 'bob', id: 7, role: 'member' }])
  for (const login of ['nobody', 'constructor', '__proto__', 'toString', '', null, undefined, 7, {}]) assert.equal(kept.get(login), null, String(login))
  assert.deepEqual(kept.all(), await client.people())
  assert.ok(Number.isFinite(kept.at()))
  // A change in the harness is seen at the next reading: asked for, or by itself. Two asks at once are one call.
  const before = RECORDS.bob.role
  t.after(() => { RECORDS.bob.role = before })
  RECORDS.bob.role = 'admin'
  assert.equal(kept.get('bob').role, 'member')
  calls = 0
  const [one, two] = await Promise.all([kept.refresh(), kept.refresh()])
  assert.deepEqual([calls, one === two, kept.get('bob').role], [1, true, 'admin'])
  RECORDS.bob.role = 'member'
  const end = Date.now() + 5000
  while (kept.get('bob').role !== 'member' && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
  assert.equal(kept.get('bob').role, 'member', 'read again by itself')
  // A reading that fails keeps the last list: by itself it is told to onError, asked for it rejects.
  const failed = []
  let broken = false
  const shaky = peopleSnapshot(async () => { if (broken) throw new GateError('The harness could not be reached: gone'); return client.people() }, { everyMs: 1000, onError: (e) => failed.push(e.message) })
  t.after(() => shaky.stop())
  await shaky.ready
  broken = true
  await assert.rejects(shaky.refresh(), /could not be reached/)
  assert.equal(shaky.get('ada').role, 'admin')
  const until = Date.now() + 5000
  while (!failed.length && Date.now() < until) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual([...new Set(failed)], ['The harness could not be reached: gone'])
  // Stopped: no more readings by itself, and what it holds can still be read.
  kept.stop()
  const after = calls
  await new Promise((r) => setTimeout(r, 1200))
  assert.deepEqual([calls, kept.get('ada').login], [after, 'ada'])
  // From the client itself; a first reading that fails is a snapshot of nobody, not an error.
  const mine = client.peopleSnapshot({ everyMs: 60_000 })
  t.after(() => mine.stop())
  assert.equal(await mine.ready, true)
  assert.equal(mine.get('ada').id, 4242)
  const none = gateClient({ socketPath: path.join(w.authDir, 'absent.sock') }).peopleSnapshot({ everyMs: 60_000 })
  t.after(() => none.stop())
  assert.deepEqual([await none.ready, none.get('ada'), none.all()], [false, null, []])
  // What reads, and how often, are checked.
  assert.throws(() => peopleSnapshot(null), /needs what reads the people/)
  for (const everyMs of [0, 999, -1, NaN, Infinity]) assert.throws(() => peopleSnapshot(counted, { everyMs }), /everyMs must be at least 1000/, String(everyMs))
  // The list itself is one cheap call: the people and nothing else, however many they are.
  const big = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`p${i}`, { login: `p${i}`, id: i, role: 'member', name: 'x'.repeat(50), avatar: 'https://avatar.example/x', addedBy: 'ada', addedAt: 'now', lastSeen: null }]))
  const wide = { ...w, core: { ...w.core, users: { listUsers: () => Object.values(big), getUser: (login) => big[login] ?? null } } }
  const many = await served(t, wide)
  const all = await many.raw('GET', '/v1/people')
  assert.deepEqual([all.status, all.json.people.length, all.json.people[499], all.text.length < 30_000], [200, 500, { login: 'p499', id: 499, role: 'member' }, true])
  assert.equal((await raw('GET', '/v1/people')).status, 200)
})

test('audit: a line of the trail whose kind is the plugin\'s and no other, marked with its name, kept, shown and exported', async (t) => {
  const w = core(t)
  const { client, raw } = await served(t, w)
  const out = await client.audit({ who: 'ada', detail: 'Design gate of acme/app#3 approved with /approve' })
  assert.deepEqual([out.ok, out.entry.kind, out.entry.who], [true, 'plugin:foundry', 'ada'])
  // Whatever kind, source or name the program sends, the line is its plugin's: it cannot write the gate's own kinds.
  for (const kind of ['admin', 'sign-in', 'foundry-gate', 'plugin:steel', 'plugin:foundry']) {
    assert.equal((await raw('POST', '/v1/audit', { kind, source: 'gate', plugin: 'Harness', who: 'ada', detail: `claims the kind ${kind}` })).json.entry.kind, 'plugin:foundry')
  }
  // No name given: the plugin's own id. A detail longer than the trail keeps is cut there, and secrets are cut as in any line.
  await client.audit({ detail: `${'long '.repeat(200)}end` })
  await client.audit({ detail: 'used token=ghp_abcdefghijklmnopqrstuvwxyz0123456789 once' })
  const lines = fs.readFileSync(path.join(w.authDir, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(lines.length, 8)
  for (const line of lines) assert.deepEqual([line.kind, line.source, line.plugin], ['plugin:foundry', 'plugin', 'Foundry'])
  assert.deepEqual(lines.slice(0, 2).map((l) => [l.who, l.detail]), [['ada', 'Design gate of acme/app#3 approved with /approve'], ['ada', 'claims the kind admin']])
  assert.deepEqual([lines[6].who, lines[6].detail.length], ['foundry', 400])
  assert.doesNotMatch(lines[7].detail, /ghp_abcdefghijklmnopqrstuvwxyz/)
  // Read back by kind, as the page asks; the old kinds are untouched and still read.
  w.audit.record({ who: 'ada', kind: 'admin', detail: 'Turned Foundry off (feature switch)' })
  w.audit.record({ who: 'ada', kind: 'foundry-gate', detail: 'an old line of the module' })
  assert.equal(w.audit.list({ kind: 'plugin:foundry' }).length, 8)
  assert.deepEqual(w.audit.list({ kind: 'admin' }).map((e) => [e.detail, e.source, 'plugin' in e]), [['Turned Foundry off (feature switch)', 'gate', false]])
  assert.equal(w.audit.list({ kind: 'foundry-gate' }).length, 1)
  assert.equal(w.audit.list({ q: 'design gate' }).length, 1)
  // The kinds: the list as it was, and a plugin's by its form. The gate alone writes them: a dsh that prints one is not believed.
  assert.deepEqual([isKind('admin'), isKind('foundry-gate'), isKind('plugin:foundry'), isKind('plugin:'), isKind('plugin:Bad Id'), isKind('plugin'), isKind('other'), isKind('constructor'), isKind(null)], [true, true, true, false, false, false, false, false, false])
  assert.deepEqual([kindName('admin'), kindName('plugin:foundry', 'Foundry'), kindName('plugin:foundry'), kindName('gone-kind')], ['Admin action', 'Plugin: Foundry', 'Plugin: foundry', 'gone-kind'])
  assert.equal(Object.keys(KINDS).some((k) => k.startsWith('plugin:')), false)
  assert.equal(w.audit.agentLine('bob', '[audit] {"kind":"plugin:foundry","detail":"forged by an agent"}'), true)
  assert.equal(w.audit.list({ kind: 'plugin:foundry' }).length, 8)
  assert.ok(w.logged.some((l) => l === 'audit: the dsh of @bob printed a line of the kind "plugin:foundry", which only the gate records: not kept'))
  // A line of the gate's own kinds never carries a plugin's mark, whatever asks.
  assert.deepEqual([w.audit.record({ who: 'x', kind: 'admin', detail: 'd', source: 'plugin', plugin: 'Foundry' }).source, 'plugin' in w.audit.record({ who: 'x', kind: 'admin', detail: 'd', plugin: 'Foundry' })], ['gate', false])
  assert.equal(w.audit.record({ who: 'x', kind: 'plugin:Bad', detail: 'd' }), null)
  // The export: the kind under the plugin's name, and who recorded it.
  let csv = ''
  for await (const piece of csvLines(w.audit.files, { kind: 'plugin:foundry' })) csv += piece
  const rows = csv.trim().split('\r\n')
  assert.equal(rows.length, 9)
  assert.match(rows[1], /^[^,]+,ada,Plugin: Foundry,Design gate of acme\/app#3 approved with \/approve,,plugin Foundry$/)
  let old = ''
  for await (const piece of csvLines(w.audit.files, { kind: 'admin' })) old += piece
  assert.match(old.trim().split('\r\n')[1], /,ada,Admin action,Turned Foundry off \(feature switch\),,gate$/)
  // The page: the plugin's kind among the filters and in the names, beside the harness's own, which a plugin's name cannot replace.
  const page = auditPage({ 'plugin:foundry': 'Plugin: Foundry', admin: 'Forged', 'not-a-plugin-kind': 'x', 'plugin:sly': 'Plugin: </script><b>' })
  assert.match(page, /<option value="admin">Admin action<\/option>/)
  assert.match(page, /<option value="plugin:foundry">Plugin: Foundry<\/option>/)
  assert.match(page, /"plugin:foundry":"Plugin: Foundry"/)
  assert.doesNotMatch(page, /Forged|not-a-plugin-kind|<b>/)
  assert.match(auditPage(), /<option value="foundry-gate">Foundry decision<\/option>/)
  assert.doesNotMatch(auditPage(), /"plugin:/)

  // What is not a line is refused; what the block did not ask for is refused and writes nothing.
  for (const body of [{}, { detail: '' }, { detail: '   ' }, { detail: 7 }, { detail: ['x'] }, { who: 'ada' }]) assert.equal((await raw('POST', '/v1/audit', body)).status, 400, JSON.stringify(body))
  for (const who of ['', 'not a login', '../x', 'a'.repeat(40), 7, null, '@ada', 'ada\nadmin']) assert.equal((await raw('POST', '/v1/audit', { who, detail: 'x' })).status, 400, String(who))
  assert.equal((await raw('GET', '/v1/audit')).status, 405)
  const before = fs.readFileSync(path.join(w.authDir, 'audit.jsonl'), 'utf8')
  const quiet = await served(t, w, { asks: { people: true } })
  await assert.rejects(quiet.client.audit({ detail: 'x' }), refusedWith(403, 'The harness refuses: the approved part of Foundry in the harness does not ask to write in the audit trail ("asks": "audit").'))
  assert.equal(fs.readFileSync(path.join(w.authDir, 'audit.jsonl'), 'utf8'), before)
})

test('status: a problem raised under the plugin\'s own name and taken off again, and never the gate\'s own', async (t) => {
  const w = core(t)
  const { client, raw } = await served(t, w)
  w.status.report('gate', 'The model route does not answer')
  assert.deepEqual(await client.report('GitHub refused the App key', { detail: 'POST /app/installations/1/access_tokens' }), { ok: true })
  await client.report('GitHub refused the App key')
  await client.report('The webhook secret is missing')
  const mine = () => w.status.errors().filter((g) => g.source === 'plugin:foundry').map((g) => [g.message, g.detail, g.count])
  assert.deepEqual(mine(), [['Foundry: The webhook secret is missing', null, 1], ['Foundry: GitHub refused the App key', 'POST /app/installations/1/access_tokens', 2]])
  // A secret in a message is cut as in any error.
  await client.report('failed with token=ghp_abcdefghijklmnopqrstuvwxyz0123456789')
  assert.doesNotMatch(JSON.stringify(w.status.errors()), /ghp_abcdefghijklmnopqrstuvwxyz/)
  // Taken off: one by its sentence, then all of its own. The gate's stays, whatever the program sends.
  assert.equal(await client.clearReports('The webhook secret is missing'), 1)
  assert.equal(await client.clearReports('never raised'), 0)
  assert.equal(mine().length, 2)
  assert.equal(await client.clearReports(), 2)
  assert.deepEqual(mine(), [])
  assert.deepEqual(w.status.errors().map((g) => [g.source, g.message]), [['gate', 'The model route does not answer']])
  for (const body of [{ source: 'gate', message: 'The model route does not answer' }, { message: 'x', source: 'agent', who: 'ada' }]) await raw('POST', '/v1/status', body)
  assert.deepEqual(w.status.errors().map((g) => [g.source, g.who]), [['plugin:foundry', null], ['plugin:foundry', null], ['gate', null]])
  await raw('POST', '/v1/status/clear', { source: 'gate' })
  assert.deepEqual(w.status.errors().map((g) => g.source), ['gate'])
  // Another plugin's problems are another source: not this one's to take off.
  w.status.report('plugin:steel', 'Steel browser: no browser')
  assert.equal(await client.clearReports(), 0)
  assert.equal(w.status.errors().length, 2)
  for (const body of [{}, { message: '' }, { message: 7 }, { message: 'x'.repeat(601) }, { message: 'x', detail: 7 }, { message: 'x', detail: 'y'.repeat(601) }]) assert.equal((await raw('POST', '/v1/status', body)).status, 400, JSON.stringify(body).slice(0, 40))
  assert.equal((await raw('POST', '/v1/status/clear', { message: 7 })).status, 400)
  assert.equal((await raw('GET', '/v1/status')).status, 405)
  const quiet = await served(t, w, { asks: { people: true } })
  await assert.rejects(quiet.client.report('x'), refusedWith(403, 'The harness refuses: the approved part of Foundry in the harness does not ask to raise a problem on the Status page ("asks": "status").'))
  await assert.rejects(quiet.client.clearReports(), refusedWith(403, /does not ask to raise a problem on the Status page/))
  assert.equal(w.status.errors().length, 2)
})

test('switches: whether one of the plugin\'s own is off, with no key in the block; never another module\'s', async (t) => {
  const w = core(t)
  // Nothing asked at all: its own switches are still its own.
  const { client, raw } = await served(t, w, { asks: {} })
  assert.equal(await client.switchOff('foundry'), false)
  w.off.add('foundry')
  w.off.add('missions')
  assert.equal(await client.switchOff('foundry'), true)
  assert.equal(await client.switchOff('foundry-runs'), false)
  for (const other of ['missions', 'automations', 'steel', 'voice-studio', 'nothing', '../foundry', 'FOUNDRY', 'foundry/x', '']) {
    await assert.rejects(client.switchOff(other), refusedWith(other === '' ? 403 : 403, 'The harness refuses: Foundry declares no feature switch of that name, and may ask about its own only.'), other)
  }
  assert.equal((await raw('POST', '/v1/switches/foundry', {})).status, 405)
  assert.equal((await raw('GET', '/v1/switches')).status, 404)
  // A plugin that declares none has none to ask about.
  const none = await served(t, w, { asks: {}, switches: [] })
  await assert.rejects(none.client.switchOff('foundry'), refusedWith(403, /declares no feature switch of that name/))
})

test('dsh: a call into the dsh of an admin, under the block\'s paths only, started only when the block says so, and answered with a status and JSON alone', async (t) => {
  const w = core(t)
  const { client, raw, texts } = await served(t, w)
  // A read, then a write with a body: sent as the gate sends its own, to that admin's dsh.
  assert.deepEqual(await client.dsh('ada', { path: '/api/missions/state' }), { status: 200, body: { agent: true, path: '/api/missions/state', method: 'GET', got: null } })
  const made = await client.dsh('ada', { method: 'POST', path: '/api/missions/act', body: { action: 'mission.create', mission: { objective: 'ship it' } } })
  assert.deepEqual(made, { status: 200, body: { agent: true, path: '/api/missions/act', method: 'POST', got: { action: 'mission.create', mission: { objective: 'ship it' } } } })
  assert.deepEqual(w.calls.map((c) => [c.dsh.port, c.method, c.path, c.headers?.['content-type'] ?? null, c.signal instanceof AbortSignal]), [[31999, 'GET', '/api/missions/state', null, true], [31999, 'POST', '/api/missions/act', 'application/json', true]])
  // The query goes with it; each prefix lets through itself and what is below.
  for (const p of ['/api/foundry/watch?session=abc&after=3', '/api/capability-profiles/state', '/api/missions', '/api/missions/', '/api/foundry']) assert.equal((await client.dsh('ada', { path: p })).body.path, p, p)
  // What the dsh answers is passed on as it is: its status, and its JSON; null when it is not JSON. Never a header.
  const usual = w.answer
  w.answer = () => ({ status: 404, headers: { 'set-cookie': ['dsh-auth-1=secret'] }, body: Buffer.from('{"error":"no such mission"}') })
  assert.deepEqual(await client.dsh('ada', { path: '/api/missions/x' }), { status: 404, body: { error: 'no such mission' } })
  w.answer = () => ({ status: 502, headers: {}, body: Buffer.from('<html>bad gateway</html>') })
  assert.deepEqual(await client.dsh('ada', { path: '/api/missions/x' }), { status: 502, body: null })
  w.answer = () => ({ status: 200, headers: {}, body: Buffer.alloc(LIMITS.dshAnswer + 1, 0x20) })
  await assert.rejects(client.dsh('ada', { path: '/api/missions/x' }), refusedWith(502, `The dsh of @ada answered more than ${LIMITS.dshAnswer} bytes.`))
  w.answer = usual
  const sent = w.calls.length

  // Paths: not under a prefix, a prefix that only looks alike, another module's, the harness's own. Refused, and nothing is sent.
  for (const p of ['/api/workbench/processes', '/api/missions-x', '/api/missionsx/act', '/api/mission', '/api/foundryx', '/api', '/api/', '/api/runtime-tools/busy', '/api/harness-account/x', '/api/automations/act']) {
    await assert.rejects(client.dsh('ada', { path: p }), refusedWith(403, /^The harness refuses: Foundry may call \/api\/capability-profiles, \/api\/foundry, \/api\/missions in a dsh and what is below, not \//), p)
  }
  for (const p of ['/__harness/api/users', '/__harness', '/?token=x', '/', '/page', '/__hooks/ada/task', '/__preview/x']) await assert.rejects(client.dsh('ada', { path: p }), refusedWith(403, /in a dsh and what is below, not/), p)
  // Paths that climb or hide something, plain or encoded once, twice or more: refused before any matching.
  for (const p of [
    '/api/missions/../workbench/processes', '/api/missions/..', '/api/missions/../../__harness/api/users', '/api/missions/./act',
    '/api/missions/%2e%2e/workbench/processes', '/api/missions/%2E%2E%2Fworkbench', '/api/missions/%252e%252e/workbench', '/api/missions/%25252e%25252e/workbench', '/api/missions/.%2e/workbench',
    '/api/missions%2f..%2fworkbench%2fprocesses', '/api/missions%2Fact', '/api/missions/..%5cworkbench', '/api/missions\\..\\workbench', '/api/missions//act', '//api/missions/act',
    '/api/missions/%00', '/api/missions/a%0ab', '/api/missions/%', '/api/missions/state#x', 'api/missions/state', 'http://127.0.0.1:31999/api/missions/state', '', '/api/missions/state?a=1 b', '/api/missions/state?a=1\r\nx-injected: 1',
  ]) await assert.rejects(client.dsh('ada', { path: p }), (e) => e instanceof GateError && e.status === 400, JSON.stringify(p))
  for (const p of [undefined, null, 7, {}, ['/api/missions']]) assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', path: p })).status, 400, String(p))
  // Whose: an admin's, by login. A member, nobody, and a name that is no login get the same refusal.
  for (const login of ['bob', 'nobody', 'constructor', '__proto__', '../ada', '', 'ada bob']) await assert.rejects(client.dsh(login, { path: '/api/missions/state' }), refusedWith(403, /^The harness refuses: Foundry may call the dsh of an admin only, and @.* is not one\.$|nobody named is not one\.$/), login)
  for (const login of [undefined, null, 7, ['ada'], { login: 'ada' }]) assert.deepEqual([(await raw('POST', '/v1/dsh', { login, path: '/api/missions/state' })).status], [403], String(login))
  // The call itself: its method, its body, how long it may take.
  for (const method of ['HEAD', 'OPTIONS', 'CONNECT', 'TRACE', 'get', 'post', '', 7, null]) assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', path: '/api/missions/state', method })).status, 400, String(method))
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', path: '/api/missions/x', method, body: { a: 1 } })).status, 200, method)
  assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', path: '/api/missions/state', body: { a: 1 } })).status, 400, 'a GET with a body')
  for (const body of ['text', 7, true]) assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', method: 'POST', path: '/api/missions/act', body })).status, 400, String(body))
  for (const timeoutMs of [0, 999, 120_001, 1500.5, '5000', null]) assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', path: '/api/missions/state', timeoutMs })).status, 400, String(timeoutMs))
  for (const start of ['yes', 1, null]) assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', path: '/api/missions/state', start })).status, 400, String(start))
  assert.equal((await raw('POST', '/v1/dsh', { login: 'ada', method: 'POST', path: '/api/missions/act', body: { text: 'x'.repeat(LIMITS.dshBody) } })).status, 413)
  assert.equal((await raw('POST', '/v1/dsh', `{"login":"ada","path":"/api/missions/act","pad":"${'x'.repeat(LIMITS.dshBody + LIMITS.call)}"}`)).status, 413)
  assert.equal((await raw('POST', '/v1/dsh', 'not json')).status, 400)
  assert.equal((await raw('POST', '/v1/dsh', '["ada"]')).status, 400)
  assert.equal((await raw('GET', '/v1/dsh')).status, 405)
  assert.equal(w.calls.length, sent + 3, 'nothing refused was sent to a dsh')

  // An admin whose dsh is not running: started, since the block says so; left alone when the call says not to.
  w.answer = (request) => ({ status: 200, headers: {}, body: Buffer.from(JSON.stringify({ path: request.path })) })
  await assert.rejects(client.dsh('cyd', { path: '/api/missions/state', start: false }), (e) => e instanceof GateError && e.status === 409 && e.body.notRunning === true && e.message === 'The dsh of @cyd is not running.')
  assert.deepEqual(w.starts, [])
  assert.deepEqual(await client.dsh('cyd', { path: '/api/missions/state' }), { status: 200, body: { path: '/api/missions/state' } })
  assert.deepEqual([w.starts, w.calls.at(-1).dsh.port], [['cyd'], 31997])
  await client.dsh('cyd', { path: '/api/missions/state', start: true })
  assert.deepEqual(w.starts, ['cyd'], 'one that runs is not started again')
  // A dsh that cannot be reached, or does not answer in time: said without its port, its token or the error of the connection.
  w.core.dsh.request = async () => { throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:31999'), { code: 'ECONNREFUSED' }) }
  await assert.rejects(client.dsh('ada', { path: '/api/missions/state' }), refusedWith(502, 'The dsh of @ada could not be reached.'))
  assert.ok(w.logged.some((l) => l === 'service foundry: its call to the dsh of @ada (GET /api/missions/state) failed: connect ECONNREFUSED 127.0.0.1:31999'), 'the reason is in the gate\'s log')
  w.core.dsh.request = (dsh, request) => new Promise((resolve, reject) => { request.signal.addEventListener('abort', () => reject(request.signal.reason)) })
  const started = Date.now()
  await assert.rejects(client.dsh('ada', { path: '/api/missions/state', timeoutMs: 1000 }), refusedWith(504, 'The dsh of @ada did not answer in 1 s.'))
  assert.ok(Date.now() - started < 5000)
  // A dsh that takes longer to start than the call may take: the call ends, the start goes on.
  w.running.delete('cyd')
  w.core.dsh.ensure = () => new Promise(() => {})
  await assert.rejects(client.dsh('cyd', { path: '/api/missions/state', timeoutMs: 1000 }), refusedWith(504, 'The dsh of @cyd is still starting: ask again.'))
  for (const text of texts) for (const never of NEVER) assert.equal(text.includes(never), false, `${never} in ${text.slice(0, 300)}`)
})

test('dsh without the right to start one, and without the key at all', async (t) => {
  const w = core(t)
  const { client } = await served(t, w, { asks: { dsh: { of: 'admins', start: false, paths: ['/api/missions/state'] } } })
  // The one path, and below it; a running dsh only.
  assert.equal((await client.dsh('ada', { path: '/api/missions/state' })).status, 200)
  await assert.rejects(client.dsh('ada', { path: '/api/missions/act', method: 'POST', body: {} }), refusedWith(403, 'The harness refuses: Foundry may call /api/missions/state in a dsh and what is below, not /api/missions/act.'))
  await assert.rejects(client.dsh('cyd', { path: '/api/missions/state' }), refusedWith(409, 'The dsh of @cyd is not running.'))
  await assert.rejects(client.dsh('cyd', { path: '/api/missions/state', start: true }), refusedWith(403, 'The harness refuses: the approved part of Foundry in the harness does not ask to start a dsh ("asks": "dsh", "start").'))
  assert.deepEqual(w.starts, [])
  const none = await served(t, w, { asks: { people: true, audit: true, status: true } })
  await assert.rejects(none.client.dsh('ada', { path: '/api/missions/state' }), refusedWith(403, 'The harness refuses: the approved part of Foundry in the harness does not ask to call a person\'s dsh ("asks": "dsh").'))
  assert.equal(w.calls.length, 1)
})

test('what is never offered has no call, a block that went off is answered nothing, and a call is small', async (t) => {
  const w = core(t)
  let active = true
  const { client, raw, texts } = await served(t, w, { active: () => active })
  // Sessions, the gate's secret and signing key, people's tokens, dsh ports and tokens, other programs: no such address, in any form.
  for (const url of [
    '/v1/sessions', '/v1/session', '/v1/secret', '/v1/secrets', '/v1/key', '/v1/signing-key', '/v1/attest', '/v1/tokens', '/v1/people/ada/token', '/v1/people/ada/session', '/v1/people/ada/dsh',
    '/v1/dsh/ada', '/v1/dsh/ada/token', '/v1/dsh/port', '/v1/services', '/v1/services/steel', '/v1/services/steel/socket', '/v1/env', '/v1/store', '/v1/users', '/v1/switches', '/v1/plugins',
    '/', '/v2/people', '/__harness/api/users', '/v1/../v1/people/../secret', '/v1/people%2f..%2fsecret',
  ]) {
    for (const method of ['GET', 'POST']) {
      const out = await raw(method, url, method === 'POST' ? {} : undefined)
      assert.ok([404, 405].includes(out.status), `${method} ${url}: ${out.status} ${out.text}`)
    }
  }
  for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal((await raw(method, '/v1/people')).status, 405)
  // A call carries a small JSON object: anything larger is not read.
  assert.equal((await raw('POST', '/v1/audit', { detail: 'x'.repeat(LIMITS.call + 1) })).status, 413)
  assert.equal((await raw('POST', '/v1/status', { message: 'x', detail: 'y'.repeat(LIMITS.call) })).status, 413)
  assert.equal((await raw('POST', '/v1/audit', 'not json')).status, 400)
  assert.equal((await raw('POST', '/v1/audit', '"text"')).status, 400)
  assert.deepEqual(LIMITS, { call: 16 * 1024, dshBody: 256 * 1024, dshAnswer: 4 * 1024 * 1024, dshTimeout: 60_000, dshTimeoutMax: 120_000 })
  // The approval is withdrawn while the program still runs: every call is refused at once, whatever the block listed.
  active = false
  const off = 'The harness refuses: the part of Foundry in the harness is off.'
  await assert.rejects(client.people(), refusedWith(403, off))
  await assert.rejects(client.audit({ detail: 'x' }), refusedWith(403, off))
  await assert.rejects(client.report('x'), refusedWith(403, off))
  await assert.rejects(client.switchOff('foundry'), refusedWith(403, off))
  await assert.rejects(client.dsh('ada', { path: '/api/missions/state' }), refusedWith(403, off))
  await assert.rejects(client.allowed(), refusedWith(403, off))
  assert.deepEqual([w.calls.length, fs.existsSync(path.join(w.authDir, 'audit.jsonl')), w.status.errors().length], [0, false, 0])
  active = true
  // A part of the gate that is not there (a harness without it): said, and nothing breaks.
  const bare = await served(t, { ...w, core: {} })
  for (const ask of [() => bare.client.people(), () => bare.client.audit({ detail: 'x' }), () => bare.client.report('x'), () => bare.client.switchOff('foundry'), () => bare.client.dsh('ada', { path: '/api/missions/state' })]) await assert.rejects(ask(), refusedWith(503, 'This harness cannot answer that.'))
  // A part that throws is the gate's failure, said as such and logged: the program learns nothing of why.
  const broken = await served(t, { ...w, core: { ...w.core, users: { listUsers: () => { throw new Error('users.json: secret path /data/auth') }, getUser: () => null } } })
  await assert.rejects(broken.client.people(), refusedWith(500, 'The harness could not answer.'))
  assert.ok(w.logged.some((l) => /^service foundry: a call to the harness failed: Error: users\.json/.test(l)))
  for (const text of texts) for (const never of NEVER) assert.equal(text.includes(never), false, never)
  // The client without a socket (the program run by hand), and with one nothing listens on.
  await assert.rejects(gateClient({ socketPath: '' }).people(), (e) => e instanceof GateError && e.status === 0 && /gave this program no gate socket/.test(e.message))
  await assert.rejects(gateClient({ socketPath: path.join(w.authDir, 'none.sock') }).people(), (e) => e instanceof GateError && e.status === 0 && /could not be reached/.test(e.message))
})

// The program a plugin would ship: it asks the gate, with the kit's client, what a request tells it to, and says what came back.
const PROGRAM = `
import http from 'node:http'
import fs from 'node:fs'
import { gateClient } from './gate.js'
const gate = gateClient()
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', async () => {
    const out = (value) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)) }
    const url = new URL(req.url, 'http://x')
    try {
      if (url.pathname === '/me') { const st = fs.statSync(process.env.VERTEX_GATE_SOCKET); return out({ env: Object.keys(process.env).sort(), socket: process.env.VERTEX_GATE_SOCKET, uid: process.getuid(), pid: process.pid, mode: st.mode & 0o777, owner: st.uid, isSocket: st.isSocket() }) }
      if (url.pathname === '/open') { const other = gateClient({ socketPath: url.searchParams.get('socket') }); return out({ value: await other.allowed() }) }
      const { fn, args = [] } = JSON.parse(Buffer.concat(chunks).toString() || '{}')
      out({ value: await gate[fn](...args) })
    } catch (e) { out({ error: { name: e.name, status: e.status ?? null, message: e.message, body: e.body ?? null } }) }
  })
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`
const post = (socketPath, url, body) => new Promise((resolve, reject) => {
  const req = http.request({ socketPath, path: url, method: body === undefined ? 'GET' : 'POST', agent: false }, (res) => { let text = ''; res.on('data', (c) => { text += c }); res.on('end', () => { try { resolve(JSON.parse(text)) } catch (e) { reject(new Error(`${e.message}: ${text}`)) } }) })
  req.on('error', reject)
  req.end(body === undefined ? undefined : JSON.stringify(body))
})

/** A plugin as installed, with the program and the kit's client beside it. */
function install(root, id, block, manifest = {}) {
  const dir = path.join(root, 'plugins', id)
  fs.mkdirSync(path.join(dir, 'page'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id === 'foundry' ? 'Foundry' : id, bundles: ['page'], ...manifest }))
  fs.writeFileSync(path.join(dir, 'page', 'package.json'), JSON.stringify({ name: `@local/${id}`, vertex: block }))
  fs.writeFileSync(path.join(dir, 'service.mjs'), PROGRAM)
  fs.copyFileSync(KIT_GATE, path.join(dir, 'gate.js'))
  return dir
}

test('a real program asks the gate over its own socket: made for it before it starts, its user\'s alone, closed to a second program, gone when it stops', async (t) => {
  const root = temp(t)
  const w = core(t)
  const foundryBlock = change((b) => { b.service.asks.dsh.start = false })
  const steelBlock = { schema: 1, audience: 'admins', service: { name: 'Steel', entry: 'service.mjs', asks: { people: true } }, proxy: [{ at: '/api/steel', name: 'Steel', target: { service: true }, attest: { claims: ['login'] }, maxBody: 1024 }] }
  const plainBlock = { schema: 1, audience: 'admins', service: { name: 'Plain', entry: 'service.mjs' }, proxy: [{ at: '/api/plain', name: 'Plain', target: { service: true }, attest: { claims: ['login'] }, maxBody: 1024 }] }
  const dirs = [install(root, 'foundry', foundryBlock, { switches: [{ id: 'foundry', name: 'Foundry' }] }), install(root, 'steel', steelBlock), install(root, 'plain', plainBlock)]
  const approved = { foundry: blockHash(foundryBlock), steel: blockHash(steelBlock), plain: blockHash(plainBlock) }
  const run = path.join(root, 'run')
  const services = createServices({ env: { PATH: process.env.PATH }, dir: run, log: (l) => w.logged.push(l), backoff: { min: 50, max: 200, stable: 60_000 } })
  const errors = []
  const set = await loadPlugins({
    manifests: dirs.map((dir) => readManifest(dir)), ctx: { log: (l) => w.logged.push(l) }, onError: (m, e, what) => errors.push(`${m.id} (${what}): ${e.message}`),
    declared: { ids: new Set(), approved: (id) => approved[id] ?? null, env: {}, services, boot: 'boot-test', core: w.core },
  })
  t.after(() => services.stopAll())
  assert.deepEqual(errors, [])
  set.start()
  const up = async (id) => { const at = await until(`the program of ${id}`, () => { const e = services.endpoint(id); return e && fs.existsSync(e.socketPath) ? e : null }); return at.socketPath }
  const foundry = await up('foundry'), steel = await up('steel'), plain = await up('plain')

  // The socket: in the program's own folder, beside the one it listens on, a socket of its user's alone, there before the program is.
  const me = await post(foundry, '/me')
  const uid = ROOT ? serviceUid('foundry') : process.getuid()
  assert.equal(me.socket, path.join(run, 'foundry', 'gate.sock'))
  assert.deepEqual([me.isSocket, me.mode, me.owner, me.uid], [true, 0o600, uid, uid])
  assert.deepEqual(me.env, ['PATH', 'VERTEX_ATTEST_KEY', 'VERTEX_GATE_SOCKET', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
  assert.equal(fs.statSync(path.join(run, 'foundry')).mode & 0o777, 0o700)
  // A program that asked for nothing has one too: its own switches may always be asked about, and it has none.
  assert.equal((await post(plain, '/me')).socket, path.join(run, 'plain', 'gate.sock'))
  assert.deepEqual(await post(plain, '/do', { fn: 'allowed' }), { value: { id: 'plain', asks: [], switches: [] } })
  assert.equal((await post(plain, '/do', { fn: 'people' })).error.status, 403)

  // Each call the block asked for, made by the program itself with the kit's client.
  assert.deepEqual(await post(foundry, '/do', { fn: 'allowed' }), { value: { id: 'foundry', asks: ['people', 'audit', 'status', 'dsh'], switches: ['foundry', 'foundry-runs'] } })
  assert.deepEqual(await post(foundry, '/do', { fn: 'people' }), { value: [{ login: 'ada', id: 4242, role: 'admin' }, { login: 'bob', id: 7, role: 'member' }, { login: 'cyd', id: null, role: 'admin' }] })
  assert.deepEqual(await post(foundry, '/do', { fn: 'person', args: ['bob'] }), { value: { login: 'bob', id: 7, role: 'member' } })
  assert.equal((await post(foundry, '/do', { fn: 'audit', args: [{ who: 'ada', detail: 'Release gate approved' }] })).value.entry.kind, 'plugin:foundry')
  assert.deepEqual(w.audit.list().map((e) => [e.who, e.kind, e.detail, e.source, e.plugin]), [['ada', 'plugin:foundry', 'Release gate approved', 'plugin', 'Foundry']])
  assert.deepEqual(await post(foundry, '/do', { fn: 'report', args: ['No App key', { detail: 'app.json' }] }), { value: { ok: true } })
  assert.deepEqual(w.status.errors().map((g) => [g.source, g.message, g.detail]), [['plugin:foundry', 'Foundry: No App key', 'app.json']])
  assert.deepEqual(await post(foundry, '/do', { fn: 'clearReports' }), { value: 1 })
  // Its own switches: the one plugin.json declares and the one its block declares.
  w.off.add('foundry-runs')
  assert.deepEqual([await post(foundry, '/do', { fn: 'switchOff', args: ['foundry'] }), await post(foundry, '/do', { fn: 'switchOff', args: ['foundry-runs'] })], [{ value: false }, { value: true }])
  assert.equal((await post(foundry, '/do', { fn: 'switchOff', args: ['missions'] })).error.status, 403)
  // Into the dsh of an admin, on the block's paths; this block may not start one.
  assert.deepEqual(await post(foundry, '/do', { fn: 'dsh', args: ['ada', { method: 'POST', path: '/api/missions/act', body: { action: 'mission.start' } }] }), { value: { status: 200, body: { agent: true, path: '/api/missions/act', method: 'POST', got: { action: 'mission.start' } } } })
  assert.deepEqual((await post(foundry, '/do', { fn: 'dsh', args: ['ada', { path: '/api/workbench/feed' }] })).error.status, 403)
  assert.deepEqual((await post(foundry, '/do', { fn: 'dsh', args: ['ada', { path: '/api/missions/%2e%2e/workbench/feed' }] })).error.status, 400)
  assert.deepEqual((await post(foundry, '/do', { fn: 'dsh', args: ['bob', { path: '/api/missions/state' }] })).error.status, 403)
  const cold = (await post(foundry, '/do', { fn: 'dsh', args: ['cyd', { path: '/api/missions/state' }] })).error
  assert.deepEqual([cold.status, cold.body.notRunning, w.starts], [409, true, []])

  // The socket is who asks: the Steel program's own socket answers for Steel, which asked for the people and nothing else.
  assert.deepEqual(await post(steel, '/do', { fn: 'allowed' }), { value: { id: 'steel', asks: ['people'], switches: [] } })
  assert.equal((await post(steel, '/do', { fn: 'audit', args: [{ detail: 'not asked for' }] })).error.status, 403)
  assert.equal((await post(steel, '/do', { fn: 'dsh', args: ['ada', { path: '/api/missions/state' }] })).error.status, 403)
  assert.equal(w.audit.list().length, 1)
  if (ROOT) {
    // And it cannot open the Foundry program's: not the socket, not the folder it is in. Nor can a person's dsh.
    assert.notEqual((await post(steel, '/me')).uid, me.uid)
    const tried = (await post(steel, `/open?socket=${encodeURIComponent(me.socket)}`)).error
    assert.deepEqual([tried.status, /EACCES/.test(tried.message)], [0, true], JSON.stringify(tried))
    for (const other of [serviceUid('steel'), 200_001, 1000]) {
      const got = spawnSync(process.execPath, ['-e', `require('node:net').connect(${JSON.stringify(me.socket)}).on('connect', () => console.log('opened')).on('error', (e) => console.log(e.code))`], { uid: other, gid: other, encoding: 'utf8', env: { PATH: process.env.PATH } }).stdout.trim()
      assert.equal(got, 'EACCES', String(other))
    }
    // The program itself opens only its own.
    assert.deepEqual((await post(foundry, `/open?socket=${encodeURIComponent(me.socket)}`)).value.id, 'foundry')
  }

  // The program dies: its socket goes with it, and a new one is there before it is back.
  process.kill(me.pid, 'SIGKILL')
  const again = await until('the restart', async () => { const e = services.endpoint('foundry'); if (!e || !fs.existsSync(e.socketPath)) return null; const now = await post(e.socketPath, '/me').catch(() => null); return now && now.pid !== me.pid ? now : null })
  assert.deepEqual([again.isSocket, again.mode, again.owner], [true, 0o600, uid])
  assert.deepEqual((await post(services.endpoint('foundry').socketPath, '/do', { fn: 'person', args: ['ada'] })).value, { login: 'ada', id: 4242, role: 'admin' })
  // The approval is withdrawn: the program is stopped, and its gate socket is gone; nothing answers there.
  approved.foundry = null
  set.declared().find((d) => d.id === 'foundry').sync()
  await until('the program to end', () => services.status('foundry').state === 'stopped' && !fs.existsSync(me.socket))
  await assert.rejects(gateClient({ socketPath: me.socket }).allowed(), (e) => e instanceof GateError && e.status === 0)
  assert.equal(fs.existsSync(path.join(run, 'foundry', 'http.sock')), false)
  // The others go on.
  assert.deepEqual((await post(steel, '/do', { fn: 'person', args: ['ada'] })).value, { login: 'ada', id: 4242, role: 'admin' })
})

test('the supervisor serves the gate\'s answers only with a function, on a socket that is new at each start', async (t) => {
  const root = temp(t)
  fs.writeFileSync(path.join(root, 'service.mjs'), PROGRAM)
  fs.copyFileSync(KIT_GATE, path.join(root, 'gate.js'))
  const logged = []
  const services = createServices({ env: { PATH: process.env.PATH }, dir: path.join(root, 'run'), log: (l) => logged.push(l), backoff: { min: 50, max: 200, stable: 60_000 } })
  t.after(() => services.stopAll())
  for (const gate of ['yes', {}, 1, true]) assert.throws(() => services.start('x', { entry: 'service.mjs', cwd: root, gate }), /^Error: The service of x is answered by a function of the gate, or not at all$/)
  // An answer that throws, now or later, is the gate's failure: the program gets a 500 and the gate goes on.
  let n = 0
  services.start('x', { entry: 'service.mjs', cwd: root, gate: (req, res) => { n++; if (n === 1) throw new Error('sync'); if (n === 2) return Promise.reject(new Error('async')); res.setHeader('content-type', 'application/json'); res.end('{"id":"x"}') } })
  const { socketPath } = await until('the program', () => { const e = services.endpoint('x'); return e && fs.existsSync(e.socketPath) ? e : null })
  assert.equal((await post(socketPath, '/do', { fn: 'allowed' })).error.status, 500)
  assert.equal((await post(socketPath, '/do', { fn: 'allowed' })).error.status, 500)
  assert.deepEqual(await post(socketPath, '/do', { fn: 'allowed' }), { value: { id: 'x' } })
  assert.deepEqual(logged.filter((l) => /a call to the gate failed/.test(l)), ['service x: a call to the gate failed: sync', 'service x: a call to the gate failed: async'])
  // Without a function there is no socket, and the program is told of none.
  services.start('y', { entry: 'service.mjs', cwd: root })
  const y = await until('the program', () => { const e = services.endpoint('y'); return e && fs.existsSync(e.socketPath) ? e : null })
  assert.equal(fs.existsSync(path.join(root, 'run', 'y', 'gate.sock')), false)
  const told = await post(y.socketPath, '/do', { fn: 'allowed' })
  assert.match(told.error.message, /gave this program no gate socket/)
  await services.stop('x')
  assert.equal(fs.existsSync(path.join(root, 'run', 'x', 'gate.sock')), false)
})
