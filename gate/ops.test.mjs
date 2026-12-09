// The real gate (gate.mjs) in front of a stand-in dsh, for the operations
// pages: errors reported by a browser, the self-test and the feature switches.
//
// The gate runs as its own process on free local ports, with its state in a
// temporary folder, as in gate/signout.test.mjs.

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const GATE = fileURLToPath(new URL('../gate.mjs', import.meta.url))
const hash = (sid) => crypto.createHash('sha256').update(sid).digest('base64url')
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
  s.on('error', reject)
})
const until = async (check, what, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    const got = await check()
    if (got) return got
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 40))
  }
}

// A dsh that prints its token, serves one page and says which path it was asked.
const FAKE_DSH = `#!${process.execPath}
const http = require('node:http')
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) process.exit(0) }, 200)
http.createServer((req, res) => {
  // As dsh does: its own cookie for whoever opens it with the token.
  if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['dsh-auth-1=standin; Path=/; HttpOnly; SameSite=Strict'] }); return res.end('ok') }
  // A slow agent, for as long as the test keeps a file named "hold" beside this script.
  if (req.url === '/api/workbench/bookmarks' && require('node:fs').existsSync(__dirname + '/hold')) { const wait = setInterval(() => { if (!require('node:fs').existsSync(__dirname + '/hold')) { clearInterval(wait); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"bookmarks":[]}') } }, 30); return }
  // A lot to download, for as long as the test keeps a file named "big" beside this script.
  if ((req.url === '/api/workbench/bookmarks' || req.url === '/api/missions/state') && require('node:fs').existsSync(__dirname + '/big')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ bookmarks: [{ text: 'walrus '.repeat(1000000) }], missions: [{ objective: 'walrus '.repeat(1000000) }] })) }
  if (req.url === '/page') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><head></head><body>page</body></html>') }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ agent: true, path: req.url }))
}).listen(port, '127.0.0.1', () => console.log('dsh web at http://127.0.0.1:' + port + '/?token=standin0token'))
`

const ADMIN = 'alice-browser', MEMBER = 'bob-browser'

/** @param more - `{env, files}`: env for the gate, and other JSON files of its state. */
async function startGate(t, more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-ops-'))
  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin')
  fs.mkdirSync(auth, { recursive: true })
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'dsh'), FAKE_DSH, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2) }, nextUid: 200001, nextPort: await freePort() }))
  const now = Date.now()
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(MEMBER)]: session('bob') }))
  for (const [name, value] of Object.entries(more.files ?? {})) fs.writeFileSync(path.join(auth, name), JSON.stringify(value))
  const port = await freePort()
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'alice', HARNESS_LEGACY_USER: 'alice', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: path.join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0', ...(more.env ?? {}),
  }
  const child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (c) => { output += c })
  child.stderr.on('data', (c) => { output += c })
  t.after(async () => {
    child.kill('SIGKILL')
    await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)))
    fs.rmSync(dir, { recursive: true, force: true })
  })
  /** One request to the gate with a session cookie; `{status, json, text, headers}`. `body` is JSON, or text when it is a string. */
  const ask = (sid, method, route, body, extra = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${sid}`, 'x-harness': '1', 'user-agent': 'test', ...(body ? { 'content-type': 'application/json' } : {}), ...extra } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined)
  })
  try {
    await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer', 20_000)
    await until(() => ask(ADMIN, 'GET', '/api/anything').then((r) => r.status === 200 && r.json?.agent === true, () => false), 'the stand-in agent', 20_000)
  } catch (e) { throw new Error(`${e.message}\n${output}`) }
  return { ask, port, auth, output: () => output }
}

test('an error seen in a browser reaches the error log of the admins', async (t) => {
  const gate = await startGate(t)
  const report = { message: 'x is not a function GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789', path: '/missions?code=abc', detail: 'missions/client.js:12' }

  await t.test('only from a signed-in page of the server itself', async () => {
    assert.equal((await gate.ask('nobody', 'POST', '/__harness/api/client-error', report)).status, 401)
    assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', report, { 'x-harness': '' })).status, 403)
    assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/api/status')).status, 403)
  })

  await t.test('the status says what is live: the latest entry of the release notes of this image, and since when the gate runs', async () => {
    const before = Date.now()
    const { gate: told } = (await gate.ask(ADMIN, 'GET', '/__harness/api/status')).json
    const [latest] = JSON.parse(fs.readFileSync(new URL('../changes.json', import.meta.url), 'utf8'))
    assert.deepEqual(told.live, { id: latest.id, title: latest.title.slice(0, 120), date: latest.date })
    // Beside it, the last five entries (id, title and date only), the newest alone marked live. Admins only, as the rest of the answer.
    const notes = JSON.parse(fs.readFileSync(new URL('../changes.json', import.meta.url), 'utf8'))
    assert.deepEqual(told.recent, notes.slice(0, 5).map((c, i) => ({ id: c.id, title: c.title.slice(0, 120), date: c.date, ...(i === 0 ? { live: true } : {}) })))
    const member = await gate.ask(MEMBER, 'GET', '/__harness/api/status')
    assert.deepEqual([member.status, member.json], [403, { error: 'admins only' }])
    assert.equal((await gate.ask('nobody', 'GET', '/__harness/api/status')).status, 401)
    assert.ok(Date.parse(told.startedAt) <= before && before - Date.parse(told.startedAt) < 10 * 60_000)
  })

  await t.test('a report is stored once, with who saw it and without its secret', async () => {
    const out = await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', report)
    assert.equal(out.status, 202)
    assert.deepEqual(out.json, { recorded: true })
    await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', report)
    const errors = (await gate.ask(ADMIN, 'GET', '/__harness/api/status')).json.errors.filter((e) => e.source === 'page')
    assert.equal(errors.length, 1)
    assert.equal(errors[0].who, 'bob')
    assert.equal(errors[0].count, 2)
    assert.match(errors[0].message, /x is not a function/)
    assert.equal(errors[0].detail, '/missions · missions/client.js:12')
    assert.ok(!JSON.stringify(errors).includes('gh' + 'p_abcdefghijklmnopqrstuvwxyz0123456789'))
  })

  await t.test('what is not a report, or is too large, is refused', async () => {
    assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', 'not json')).status, 400)
    assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', { message: 42 })).status, 400)
    assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', { message: 'm'.repeat(5000) })).status, 413)
  })

  await t.test('one person is limited, the others are not', async () => {
    let refused = 0
    for (let i = 0; i < 25; i++) if ((await gate.ask(MEMBER, 'POST', '/__harness/api/client-error', { message: `flood ${i}` })).status === 429) refused += 1
    assert.equal(refused, 10)
    assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/client-error', { message: 'from the admin' })).status, 202)
  })

  await t.test('the app page and the pages of the server carry the reporter', async () => {
    const app = await gate.ask(ADMIN, 'GET', '/page', null, { accept: 'text/html' })
    assert.match(app.text, /\/__harness\/account\.js\?v=/)
    assert.match((await gate.ask(ADMIN, 'GET', '/__harness/account.js')).text, /\/__harness\/api\/client-error/)
    assert.match((await gate.ask(ADMIN, 'GET', '/__harness/status', null, { accept: 'text/html' })).text, /\/__harness\/api\/client-error/)
  })
})

test('a feature switch turns a module off for everyone, at the gate', async (t) => {
  const gate = await startGate(t)
  const flip = (sid, body, extra) => gate.ask(sid, 'POST', '/__harness/api/switches', body, extra)

  await t.test('only an admin sees and changes the switches, from a page of the server', async () => {
    assert.equal((await gate.ask('nobody', 'GET', '/__harness/api/switches')).status, 401)
    assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/api/switches')).status, 403)
    assert.equal((await flip(MEMBER, { id: 'missions', on: false })).status, 403)
    assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/switches', null, { accept: 'text/html' })).status, 403)
    assert.equal((await flip(ADMIN, { id: 'missions', on: false }, { 'x-harness': '' })).status, 403)
    assert.equal((await flip(ADMIN, { id: 'nope', on: false })).status, 404)
    assert.equal((await flip(ADMIN, { id: 'missions' })).status, 400)
    // A body that is JSON and not an object: a sentence, not an error of the harness.
    for (const body of ['null', '[]', '["missions"]', '"missions"', '7']) {
      const out = await flip(ADMIN, body, { 'content-type': 'application/json' })
      assert.deepEqual([out.status, /^Send a JSON object that names the module/.test(out.json?.error ?? '')], [400, true], body)
    }
    const page = await gate.ask(ADMIN, 'GET', '/__harness/switches', null, { accept: 'text/html' })
    assert.equal(page.status, 200)
    assert.match(page.text, /Feature switches/)
    const list = (await gate.ask(ADMIN, 'GET', '/__harness/api/switches')).json.modules
    assert.ok(list.length >= 6 && list.every((m) => m.on))
    assert.equal((await gate.ask(ADMIN, 'GET', '/api/missions/state')).json.path, '/api/missions/state')
  })

  await t.test('off: its routes are refused for everyone, the others answer, and the row is hidden', async () => {
    const out = await flip(ADMIN, { id: 'missions', on: false })
    assert.equal(out.status, 200)
    assert.equal(out.json.changed, true)
    const row = out.json.modules.find((m) => m.id === 'missions')
    assert.equal(row.on, false)
    assert.equal(row.by, 'alice')
    for (const sid of [ADMIN, MEMBER]) {
      const refused = await gate.ask(sid, 'POST', '/api/missions/runs', { any: 1 })
      assert.equal(refused.status, 403)
      assert.deepEqual(refused.json, { error: 'Missions is turned off by an admin of this server.', switchedOff: 'missions' })
    }
    assert.equal((await gate.ask(ADMIN, 'GET', '/api/workbench/feed')).json.path, '/api/workbench/feed')
    assert.equal((await gate.ask(ADMIN, 'GET', '/api/missions-other')).json.path, '/api/missions-other')
    const app = await gate.ask(ADMIN, 'GET', '/page', null, { accept: 'text/html' })
    assert.match(app.text, /<style data-harness-switches>nav\[aria-label="Global panels"\]>button\[aria-label="Missions"\]\{display:none!important\}<\/style>/)
    // The Cmd+K palette reads the hidden rows from the same page.
    assert.match(app.text, /<meta name="harness-switched-off" content="\[&quot;Missions&quot;\]">/)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(gate.auth, 'switches.json'), 'utf8')).off.missions.by, 'alice')
  })

  await t.test('off: a WebSocket to its routes is refused too, and one to another route passes', async () => {
    // The first line the gate (or the agent behind it) answers to an upgrade request.
    const upgrade = (sid, route) => new Promise((resolve, reject) => {
      const socket = net.connect(gate.port, '127.0.0.1', () => socket.write(`GET ${route} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nCookie: harness_session=${sid}\r\n\r\n`))
      let text = ''
      socket.on('data', (c) => { text += c; if (text.includes('\r\n')) { socket.destroy(); resolve(text.split('\r\n')[0]) } })
      socket.on('end', () => resolve(text.split('\r\n')[0]))
      socket.on('error', reject)
      setTimeout(() => { socket.destroy(); resolve(`no answer: ${text}`) }, 5000).unref()
    })
    for (const sid of [ADMIN, MEMBER]) {
      assert.match(await upgrade(sid, '/api/missions/live'), /^HTTP\/1\.1 403/)
      assert.match(await upgrade(sid, '/api/missions?x=1'), /^HTTP\/1\.1 403/)
    }
    assert.match(await upgrade(ADMIN, '/api/workbench/live'), /^HTTP\/1\.1 200/)
    assert.match(await upgrade('nobody', '/api/missions/live'), /^HTTP\/1\.1 401/)
  })

  await t.test('voice off: the page is told nothing is available, and a recording is refused', async () => {
    await flip(ADMIN, { id: 'voice', on: false })
    const state = await gate.ask(MEMBER, 'GET', '/__harness/api/voice')
    assert.equal(state.status, 200)
    assert.deepEqual({ stt: state.json.stt, tts: state.json.tts, off: state.json.switchedOff }, { stt: false, tts: false, off: true })
    assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/voice/speak', { text: 'hello' })).status, 403)
    assert.equal((await gate.ask(MEMBER, 'GET', '/api/voice/answer?sessionId=x')).status, 403)
  })

  await t.test('automations off: a webhook is refused before it reaches an agent', async () => {
    assert.notEqual((await gate.ask('nobody', 'POST', '/__hooks/alice/task', { a: 1 })).status, 403)
    await flip(ADMIN, { id: 'automations', on: false })
    const hook = await gate.ask('nobody', 'POST', '/__hooks/alice/task', { a: 1 })
    assert.equal(hook.status, 403)
    assert.match(hook.json.error, /Automations is turned off/)
  })

  await t.test('back on: the routes answer again, and each change is in the audit trail with who made it', async () => {
    const out = await flip(ADMIN, { id: 'missions', on: true })
    assert.equal(out.json.modules.find((m) => m.id === 'missions').on, true)
    assert.equal((await flip(ADMIN, { id: 'missions', on: true })).json.changed, false)
    assert.equal((await gate.ask(ADMIN, 'GET', '/api/missions/state')).json.path, '/api/missions/state')
    assert.ok(!(await gate.ask(ADMIN, 'GET', '/page', null, { accept: 'text/html' })).text.includes('aria-label="Missions"'))
    const trail = (await gate.ask(ADMIN, 'GET', '/__harness/api/audit?q=feature%20switch')).json.entries
    assert.deepEqual(trail.map((e) => `${e.who}: ${e.detail}`).reverse(), [
      'alice: Turned Missions off (feature switch)',
      'alice: Turned Voice (dictation and reading aloud) off (feature switch)',
      'alice: Turned Automations off (feature switch)',
      'alice: Turned Missions on (feature switch)',
    ])
    assert.ok(trail.every((e) => e.kind === 'admin' && !Number.isNaN(Date.parse(e.at))))
  })

  await t.test('off until a time: refused until then, shown with its time, and a time that is no time is refused', async () => {
    assert.equal((await flip(ADMIN, { id: 'knowledge', on: false, until: 'soon' })).status, 400)
    assert.equal((await flip(ADMIN, { id: 'knowledge', on: false, until: new Date(Date.now() + 5000).toISOString() })).status, 400)
    const until = new Date(Date.now() + 3600_000).toISOString()
    const out = await flip(ADMIN, { id: 'knowledge', on: false, until })
    assert.equal(out.status, 200)
    assert.deepEqual([out.json.modules.find((m) => m.id === 'knowledge').on, out.json.modules.find((m) => m.id === 'knowledge').until], [false, until])
    assert.equal((await gate.ask(MEMBER, 'GET', '/api/project-memory/state')).status, 403)
    assert.equal(JSON.parse(fs.readFileSync(path.join(gate.auth, 'switches.json'), 'utf8')).off.knowledge.until, until)
    const trail = (await gate.ask(ADMIN, 'GET', '/__harness/api/audit?q=Project%20knowledge')).json.entries
    assert.equal(`${trail[0].who}: ${trail[0].detail}`, `alice: Turned Project knowledge off until ${until} (feature switch)`)
  })
})

test('a module that was off until a time is on again after a restart, and the audit trail says so', async (t) => {
  const until = new Date(Date.now() - 60_000).toISOString(), later = new Date(Date.now() + 3600_000).toISOString()
  const gate = await startGate(t, { files: { 'switches.json': { version: 1, off: { missions: { by: 'alice', at: new Date(Date.now() - 3600_000).toISOString(), until }, knowledge: { by: 'alice', at: new Date().toISOString(), until: later } } } } })
  assert.equal((await gate.ask(ADMIN, 'GET', '/api/missions/state')).json.path, '/api/missions/state')
  assert.equal((await gate.ask(MEMBER, 'GET', '/api/project-memory/state')).status, 403)
  const list = (await gate.ask(ADMIN, 'GET', '/__harness/api/switches')).json.modules
  assert.deepEqual(list.filter((m) => !m.on).map((m) => [m.id, m.until]), [['knowledge', later]])
  assert.deepEqual([list.find((m) => m.id === 'missions').auto, list.find((m) => m.id === 'missions').by], [true, 'alice'])
  const trail = (await gate.ask(ADMIN, 'GET', '/__harness/api/audit?q=feature%20switch')).json.entries
  assert.deepEqual(trail.map((e) => `${e.who}: ${e.detail}`), [`alice: Missions came back on by itself: it was off until ${until} (feature switch)`])
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(gate.auth, 'switches.json'), 'utf8')).off), ['knowledge'])
  // The short history of the page: what came back by itself, then what an admin does, newest first.
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/switches', { id: 'knowledge', on: true })).status, 200)
  const kept = (await gate.ask(ADMIN, 'GET', '/__harness/api/switches')).json.history
  assert.deepEqual(kept.map((c) => [c.id, c.name, c.on, c.by, c.auto === true, c.until ?? null]), [['knowledge', 'Project knowledge', true, 'alice', false, null], ['missions', 'Missions', true, 'alice', true, until]])
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(gate.auth, 'switches.json'), 'utf8')).history.map((c) => c.id), ['knowledge', 'missions'])
  assert.match((await gate.ask(ADMIN, 'GET', '/__harness/switches', null, { accept: 'text/html' })).text, /Last changes/)
})

test('the self-test asks every dependency and never shows a key', async (t) => {
  const KEY = 'sk-litellm-key-0123456789abcdef'
  // A stand-in LiteLLM: the list of models, for the right key only.
  const seen = []
  const litellm = http.createServer((req, res) => {
    seen.push(req.url)
    if (req.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: `bad key, expected ${KEY}` })) }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'spark' }, { id: 'spark-stt' }] }))
  })
  await new Promise((r) => litellm.listen(0, '127.0.0.1', r))
  t.after(() => litellm.close())
  const gate = await startGate(t, {
    env: { LITELLM_BASE_URL: `http://127.0.0.1:${litellm.address().port}/v1`, LITELLM_API_KEY: KEY, SECOND_MODEL: 'cloud/big', SECOND_MODEL_API_KEY: 'sk-second-key-0123456789abcdef' },
    files: { 'backup.json': { at: new Date(Date.now() - 2 * 3600_000).toISOString(), ok: false, message: 'restic: wrong password' } },
  })

  await t.test('only an admin runs it, from the page of the server', async () => {
    assert.equal((await gate.ask('nobody', 'POST', '/__harness/api/selftest', {})).status, 401)
    assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/selftest', {})).status, 403)
    assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/selftest', null, { accept: 'text/html' })).status, 403)
    assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/selftest', {}, { 'x-harness': '' })).status, 403)
    assert.equal((await gate.ask(ADMIN, 'GET', '/__harness/api/selftest')).status, 405)
    const page = await gate.ask(ADMIN, 'GET', '/__harness/selftest', null, { accept: 'text/html' })
    assert.equal(page.status, 200)
    assert.match(page.text, /Run the self-test/)
    // The Status page leads to it and to the switches.
    const status = (await gate.ask(ADMIN, 'GET', '/__harness/status', null, { accept: 'text/html' })).text
    assert.match(status, /href="\/__harness\/selftest"/)
    assert.match(status, /href="\/__harness\/switches"/)
  })

  await t.test('one run says what works, what fails and what to do', async () => {
    const out = await gate.ask(ADMIN, 'POST', '/__harness/api/selftest', {})
    assert.equal(out.status, 200)
    const by = Object.fromEntries(out.json.checks.map((c) => [c.id, c]))
    assert.deepEqual(Object.keys(by), ['model', 'second-model', 'agent', 'volume', 'push', 'push-signing', 'voice', 'backup', 'release-notes', 'notice-files', 'network'])
    // No network rule from a gate under test: the test turns the policy off, so a CI job that runs as
    // root in a container (a self-hosted runner) never writes rules into the runner's own network.
    assert.ok(['off', 'warn'].includes(by.network.state), by.network.says)
    // What the running gate keeps per person for notifications, read from its own data volume.
    assert.equal(by['notice-files'].state, 'ok', by['notice-files'].says)
    assert.match(by['notice-files'].says, /files kept for notifications \(later\.json, reminders-ahead\.json, badge\.json, inbox\.json\)/)
    // The release notes of this repository: every entry can be read.
    assert.equal(by['release-notes'].state, 'ok', by['release-notes'].says)
    assert.match(by['release-notes'].says, /^The release notes \(changes\.json\) hold \d+ entries, and each one can be read\.$/)
    assert.equal(by.model.state, 'ok', by.model.says)
    assert.match(by.model.says, /lists the default model "spark"/)
    // The key of the second model is not one LiteLLM knows.
    assert.deepEqual([by['second-model'].state, by['second-model'].says], ['fail', 'LiteLLM refused the key (HTTP 401).'])
    assert.equal(by.agent.state, 'ok', by.agent.says)
    assert.notEqual(by.volume.state, 'off')
    assert.match(by.volume.says, /^The volume is writable/)
    assert.equal(by.push.state, 'ok', by.push.says)
    assert.match(by.push.says, /None of your devices is subscribed/)
    // The key the gate itself keeps in push.json signs, and the run never shows it.
    assert.deepEqual([by['push-signing'].state, by['push-signing'].says], ['ok', 'A notification was signed with the push signing key, and the signature was checked. Nothing was sent. No push device is kept.'])
    const pushKeys = JSON.parse(fs.readFileSync(path.join(gate.auth, 'push.json'), 'utf8')).keys
    assert.ok(pushKeys.privateJwk.d.length > 20 && !JSON.stringify(out.json).includes(pushKeys.privateJwk.d))
    assert.deepEqual([by.voice.state, by.voice.says], ['warn', 'LiteLLM does not list "spark-tts" (reading aloud), so reading aloud is hidden.'])
    assert.deepEqual([by.backup.state, by.backup.says], ['fail', 'The last backup failed 2 h ago: restic: wrong password.'])
    assert.equal(out.json.ok, false)
    assert.equal(out.json.by, 'alice')
    assert.ok(out.json.checks.filter((c) => c.state === 'fail' || c.state === 'warn').every((c) => c.todo))
    const text = JSON.stringify(out.json)
    assert.ok(!text.includes(KEY) && !text.includes('sk-second-key-0123456789abcdef'))
    assert.ok(seen.includes('/v1/models'))
    assert.deepEqual(fs.readdirSync(gate.auth).filter((name) => name.startsWith('.selftest')), [])
  })

  await t.test('the run is kept on the data volume, and only an admin reads the last runs', async () => {
    assert.equal((await gate.ask('nobody', 'GET', '/__harness/api/selftest/history')).status, 401)
    assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/api/selftest/history')).status, 403)
    assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/selftest/history', {})).status, 405)
    const out = await gate.ask(ADMIN, 'GET', '/__harness/api/selftest/history')
    assert.equal(out.status, 200)
    assert.deepEqual(out.json.night, { hour: 3, timeZone: 'UTC' })
    assert.equal(out.json.runs.length, 1)
    assert.deepEqual([out.json.runs[0].by, out.json.runs[0].scheduled, out.json.runs[0].ok], ['alice', false, false])
    const file = fs.readFileSync(path.join(gate.auth, 'selftest.json'), 'utf8')
    assert.equal(JSON.parse(file).runs[0].at, out.json.runs[0].at)
    assert.ok(!file.includes(KEY) && !file.includes('sk-second-key-0123456789abcdef'))
  })

  await t.test('an admin sets the hour and the time zone of the nightly run: checked, kept, and in the audit trail', async () => {
    const set = (sid, body, extra) => gate.ask(sid, 'POST', '/__harness/api/selftest/night', body, extra)
    assert.equal((await set('nobody', { hour: 4, timeZone: 'Europe/Paris' })).status, 401)
    assert.equal((await set(MEMBER, { hour: 4, timeZone: 'Europe/Paris' })).status, 403)
    assert.equal((await set(ADMIN, { hour: 4, timeZone: 'Europe/Paris' }, { 'x-harness': '' })).status, 403)
    assert.equal((await gate.ask(ADMIN, 'GET', '/__harness/api/selftest/night')).status, 405)
    const bad = await set(ADMIN, { hour: 4, timeZone: 'Mars/Olympus' })
    assert.deepEqual([bad.status, bad.json.error], [400, 'This is not a time zone the server knows. Write it like Europe/Paris, or UTC.'])
    assert.deepEqual([(await set(ADMIN, { hour: 24, timeZone: 'UTC' })).status, (await set(ADMIN, {})).status, (await set(ADMIN, '{broken')).status], [400, 400, 400])
    assert.deepEqual((await gate.ask(ADMIN, 'GET', '/__harness/api/selftest/history')).json.night, { hour: 3, timeZone: 'UTC' })
    const out = await set(ADMIN, { hour: 4, timeZone: 'Europe/Paris' })
    assert.equal(out.status, 200)
    assert.deepEqual([out.json.changed, out.json.night.hour, out.json.night.timeZone, out.json.night.by], [true, 4, 'Europe/Paris', 'alice'])
    assert.equal((await set(ADMIN, { hour: 4, timeZone: 'Europe/Paris' })).json.changed, false)
    assert.deepEqual((await gate.ask(ADMIN, 'GET', '/__harness/api/selftest/history')).json.night, out.json.night)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(gate.auth, 'selftest.json'), 'utf8')).night, out.json.night)
    const trail = (await gate.ask(ADMIN, 'GET', '/__harness/api/audit?q=nightly')).json.entries
    assert.deepEqual(trail.map((e) => `${e.who}: ${e.kind}: ${e.detail}`), ['alice: admin: Set the nightly self-test to 04:00 Europe/Paris, it was 03:00 UTC (self-test)'])
    assert.match((await gate.ask(ADMIN, 'GET', '/__harness/selftest', null, { accept: 'text/html' })).text, /<form id="sched"/)
  })
})

test('Download my data: one JSON file about the person who asks, and no secret in it', async (t) => {
  const gate = await startGate(t)
  const get = (sid, extra) => gate.ask(sid, 'GET', '/__harness/api/my-data', null, extra)
  assert.equal((await get('nobody')).status, 401)
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/my-data', {})).status, 405)
  assert.equal((await get(ADMIN, { 'sec-fetch-site': 'cross-site' })).status, 403)
  // Something of hers that has a secret: a key for an outside agent.
  const made = await gate.ask(ADMIN, 'POST', '/__harness/api/mcp', { action: 'create', name: 'Laptop' })
  assert.match(made.json.secret, /^vxh_/)
  const out = await get(ADMIN)
  assert.equal(out.status, 200)
  assert.match(out.headers['content-disposition'], /^attachment; filename="vertex-harness-alice-\d{4}-\d\d-\d\d\.json"$/)
  assert.equal(out.headers['cache-control'], 'no-store')
  const file = out.json
  assert.equal(Object.keys(file)[0], 'about')
  assert.equal(file.about.person, '@alice')
  assert.match(file.about.notIncluded.join(' '), /The chats themselves/)
  for (const part of ['account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'missions', 'knowledge']) assert.ok(part in file, part)
  assert.deepEqual([file.account.login, file.account.role], ['alice', 'admin'])
  assert.deepEqual(file.browsers.map((b) => b.current), [true])
  assert.deepEqual(file.outsideAgentKeys.map((key) => key.name), ['Laptop'])
  assert.ok(file.auditTrail.some((line) => line.detail === 'Made the key "Laptop"'))
  assert.ok(file.auditTrail.every((line) => line.who === 'alice'))
  assert.deepEqual(file.notifications.devices, [])
  // Nothing that signs in or calls as her: not the key, not its hash, not her session, not the agent's token.
  const stored = JSON.parse(fs.readFileSync(path.join(gate.auth, 'mcp-keys.json'), 'utf8')).keys[0].hash
  for (const secret of [made.json.secret, stored, ADMIN, hash(ADMIN), 'standin0token']) assert.ok(!out.text.includes(secret), secret)
  // She asks again at once: a plain 429 with how long to wait, and no file.
  const soon = await get(ADMIN)
  assert.equal(soon.status, 429)
  assert.deepEqual([soon.json.reason, soon.json.wait > 0 && soon.json.wait <= 60, soon.headers['retry-after']], ['wait', true, String(soon.json.wait)])
  assert.match(soon.json.error, /^You downloaded your data a moment ago\. Wait \d+ seconds?, then ask again\.$/)
  assert.ok(!('about' in soon.json))
  // Another person gets their own file, never hers.
  const other = await get(MEMBER)
  assert.equal(other.status, 200)
  assert.equal(other.json.about.person, '@bob')
  assert.deepEqual(other.json.outsideAgentKeys, [])
  assert.ok(!other.text.includes('Laptop'))
})

const out13 = (out) => out.json.kinds.map((k) => k.name)

test('Download my data: the summary before the download, from a route that makes no file', async (t) => {
  const gate = await startGate(t)
  const sum = (sid, extra) => gate.ask(sid, 'GET', '/__harness/api/my-data/summary', null, extra)
  assert.equal((await sum('nobody')).status, 401)
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/my-data/summary', {})).status, 405)
  assert.equal((await sum(ADMIN, { 'sec-fetch-site': 'cross-site' })).status, 403)
  await gate.ask(ADMIN, 'POST', '/__harness/api/mcp', { action: 'create', name: 'Laptop' })
  const before = await sum(ADMIN)
  assert.equal(before.status, 200)
  assert.equal(before.headers['cache-control'], 'no-store')
  assert.equal(before.headers['content-disposition'], undefined)
  const by = (out) => Object.fromEntries(out.json.kinds.map((k) => [k.name, k]))
  assert.deepEqual(out13(before), ['account', 'browsers', 'usage', 'notifications', 'voice', 'outsideAgentKeys', 'links', 'auditTrail', 'chats', 'bookmarks', 'drafts', 'missions', 'knowledge'])
  assert.deepEqual([by(before).browsers.count, by(before).outsideAgentKeys.count, by(before).outsideAgentKeys.state, by(before).account.count], [1, 1, 'ok', null])
  assert.ok(by(before).auditTrail.count >= 1 && by(before).auditTrail.bytes > 0)
  assert.deepEqual(before.json.limit, { perHour: 6, left: 6, wait: 0, reason: null })
  assert.ok(!('about' in before.json) && !before.text.includes('Laptop'), 'numbers and names of kinds, nothing of hers')
  // The download counts for the hour. The summary after it reads what her agent keeps too.
  const file = await gate.ask(ADMIN, 'GET', '/__harness/api/my-data')
  assert.equal(file.status, 200)
  const after = await sum(ADMIN)
  assert.deepEqual([after.json.limit.left, after.json.limit.reason, after.json.limit.wait > 0 && after.json.limit.wait <= 60], [5, 'wait', true])
  assert.deepEqual(['chats', 'bookmarks', 'drafts', 'missions', 'knowledge'].map((name) => by(after)[name].state), Array(5).fill('ok'))
  // A kind read whole has the size it has in the file.
  for (const name of ['account', 'outsideAgentKeys', 'chats', 'bookmarks', 'missions']) assert.equal(by(after)[name].bytes, Buffer.byteLength(JSON.stringify({ [name]: file.json[name] }, null, 2)), name)
  assert.equal(after.json.total.bytes, after.json.kinds.reduce((n, k) => n + (k.bytes ?? 0), 0))
  // Many summaries use nothing of the hour, and another person sees their own.
  for (let i = 0; i < 8; i += 1) assert.equal((await sum(ADMIN)).json.limit.left, 5)
  assert.deepEqual([(await sum(MEMBER)).json.limit.left, by(await sum(MEMBER)).outsideAgentKeys.count], [6, 0])
})

test('Download my data: with the time zone the page sends, each time is there in that zone too, beside the UTC one', async (t) => {
  const gate = await startGate(t)
  // Something with a time of its own: a line in her audit trail.
  await gate.ask(ADMIN, 'POST', '/__harness/api/mcp', { action: 'create', name: 'Laptop' })
  // The header, as the account page sends it.
  const out = await gate.ask(ADMIN, 'GET', '/__harness/api/my-data', null, { 'x-time-zone': 'Asia/Kolkata' })
  assert.equal(out.status, 200)
  const about = out.json.about
  assert.equal(about.timeZone, 'Asia/Kolkata')
  assert.match(about.madeAt, /Z$/)
  assert.match(about.madeAtLocal, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+05:30$/)
  assert.equal(Date.parse(about.madeAtLocal), Math.floor(Date.parse(about.madeAt) / 1000) * 1000)
  const line = out.json.auditTrail.find((entry) => entry.at)
  assert.ok(line, 'a line of the audit trail with its time')
  assert.match(line.at, /Z$/)
  assert.equal(Date.parse(line.atLocal), Math.floor(Date.parse(line.at) / 1000) * 1000)
  assert.match(line.atLocal, /\+05:30$/)
  // A zone that is none, here in the address: the file of before, UTC only.
  const plain = await gate.ask(MEMBER, 'GET', '/__harness/api/my-data?zone=Mars%2FOlympus')
  assert.equal(plain.status, 200)
  assert.ok(!('timeZone' in plain.json.about) && !('madeAtLocal' in plain.json.about))
  assert.ok(!/Local"/.test(plain.text))
})

test('Download my data: the zone in the address (?zone=) does the same as the header, and no zone keeps UTC alone', async (t) => {
  const gate = await startGate(t)
  const out = await gate.ask(ADMIN, 'GET', '/__harness/api/my-data?zone=America%2FNew_York')
  assert.equal(out.status, 200)
  assert.equal(out.json.about.timeZone, 'America/New_York')
  assert.match(out.json.about.madeAtLocal, /-0[45]:00$/)
  const plain = await gate.ask(MEMBER, 'GET', '/__harness/api/my-data')
  assert.equal(plain.status, 200)
  assert.deepEqual(Object.keys(plain.json.about), ['file', 'person', 'madeAt', 'included', 'notIncluded', 'secrets'])
  assert.ok(!/Local"/.test(plain.text))
})

test('Download my data: a person who leaves before the file is ready is not made to wait a minute for the next one', async (t) => {
  const gate = await startGate(t)
  const hold = path.join(path.dirname(gate.auth), 'bin', 'hold')
  const get = (sid) => gate.ask(sid, 'GET', '/__harness/api/my-data')
  // Her agent is slow, and she closes the tab while the file is being made.
  fs.writeFileSync(hold, '')
  const left = http.request({ host: '127.0.0.1', port: gate.port, path: '/__harness/api/my-data', headers: { cookie: `harness_session=${ADMIN}`, 'x-harness': '1', 'user-agent': 'test' } })
  left.on('error', () => {})
  left.end()
  // Still one at a time while it is being made.
  const busy = await until(() => get(ADMIN).then((r) => r.status === 429 && r), 'the file to be in the making')
  assert.equal(busy.json.reason, 'busy')
  left.destroy()
  await new Promise((r) => setTimeout(r, 100))
  fs.rmSync(hold)
  // The file was made for nobody: she asks again and gets it, with no minute to wait.
  const next = await until(() => get(ADMIN).then((r) => (r.status === 429 && r.json.reason === 'busy' ? null : r)), 'the first file to end')
  assert.equal(next.status, 200, next.text.slice(0, 200))
  assert.equal(next.json.about.person, '@alice')
  // That one reached her: now the minute counts.
  assert.equal((await get(ADMIN)).json.reason, 'wait')
  assert.equal(gate.output().split('@alice downloaded their data').length - 1, 1, 'only the file that reached her is in the log')
})

test('Download my data: a download cut on the way is not counted as one', async (t) => {
  const gate = await startGate(t)
  const big = path.join(path.dirname(gate.auth), 'bin', 'big')
  const get = (sid) => gate.ask(sid, 'GET', '/__harness/api/my-data')
  // A large file, and a connection that drops after the first bytes.
  fs.writeFileSync(big, '')
  await new Promise((resolve, reject) => {
    const cut = http.request({ host: '127.0.0.1', port: gate.port, path: '/__harness/api/my-data', headers: { cookie: `harness_session=${ADMIN}`, 'x-harness': '1', 'user-agent': 'test' } }, (res) => {
      assert.equal(res.statusCode, 200)
      res.pause()
      setTimeout(() => { res.destroy(); resolve() }, 150)
    })
    cut.on('error', reject)
    cut.end()
  })
  fs.rmSync(big)
  // She asks again: the file, not a minute to wait.
  const next = await until(() => get(ADMIN).then((r) => (r.status === 200 ? r : null)), 'the next file', 3000).catch(() => get(ADMIN))
  assert.equal(next.status, 200, next.text.slice(0, 200))
  assert.equal(next.json.about.person, '@alice')
  // The whole file reached her this time: the minute counts.
  assert.equal((await get(ADMIN)).json.reason, 'wait')
})

test('Download my data: at most six files an hour for one person, also when none of them arrived', async (t) => {
  const gate = await startGate(t)
  const big = path.join(path.dirname(gate.auth), 'bin', 'big')
  const get = (sid) => gate.ask(sid, 'GET', '/__harness/api/my-data')
  // A large file each time, and a connection that drops after the first bytes: no minute to wait, so nothing else stops the next one.
  fs.writeFileSync(big, '')
  const cut = () => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: gate.port, path: '/__harness/api/my-data', headers: { cookie: `harness_session=${ADMIN}`, 'x-harness': '1', 'user-agent': 'test' } }, (res) => {
      if (res.statusCode !== 200) { let text = ''; res.on('data', (c) => { text += c }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text), headers: res.headers })); return }
      res.pause()
      setTimeout(() => { res.destroy(); resolve({ status: 200 }) }, 100)
    })
    req.on('error', reject)
    req.end()
  })
  let made = 0, last = null
  for (let tries = 0; tries < 60 && last?.json?.reason !== 'limit'; tries += 1) {
    last = await cut()
    if (last.status === 200) made += 1
    else await new Promise((r) => setTimeout(r, 50))
  }
  fs.rmSync(big)
  assert.equal(made, 6)
  assert.deepEqual([last.status, last.json.reason], [429, 'limit'])
  assert.match(last.json.error, /^Your data was asked for 6 times in the last hour, which is the most\. Wait (60|59) minutes, then ask again\.$/)
  assert.ok(Number(last.headers['retry-after']) > 3500 && last.json.wait === Number(last.headers['retry-after']))
  // Another person still gets their file.
  assert.equal((await get(MEMBER)).status, 200)
})
