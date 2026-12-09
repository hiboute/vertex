// The real gate (gate.mjs) in front of a stand-in dsh: what a sign-out does to
// the session on the next request and to WebSockets that are already open.
//
// The gate runs as its own process on free local ports, with its state in a
// temporary folder. Only the admin's agent is started (the stand-in below);
// the member only talks to the gate's own pages.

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
import { shortId } from './browsers.mjs'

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

// A dsh that only prints its token, answers every request and keeps WebSockets open.
const FAKE_DSH = `#!${process.execPath}
const http = require('node:http')
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
let open = 0
// The gate starts it in a process group of its own: it stops when the gate is gone.
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) process.exit(0) }, 200)
const server = http.createServer((req, res) => {
  // A page of the agent that sets a cookie of its own, as dsh does after "/?token=".
  if (req.url === '/page') { res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['dsh_session=abc; Path=/; HttpOnly; SameSite=Strict'] }); return res.end('<html><head></head><body>page</body></html>') }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ open }))
})
server.on('upgrade', (req, socket) => {
  open += 1
  socket.on('close', () => { open -= 1 })
  socket.on('error', () => {})
  socket.on('end', () => socket.end())
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n')
})
server.listen(port, '127.0.0.1', () => console.log('dsh web at http://127.0.0.1:' + port + '/?token=standin0token'))
`

const SID = { a1: 'alice-browser-one', a2: 'alice-browser-two', a3: 'alice-browser-three', b1: 'bob-browser-one', b2: 'bob-browser-two' }

/** @param more - `{sessions, env, files}`: sessions put in the file beside the usual five, env for the gate, and other JSON files of its state. */
async function startGate(t, more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-signout-'))
  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin')
  fs.mkdirSync(auth, { recursive: true })
  fs.mkdirSync(bin)
  fs.writeFileSync(path.join(bin, 'dsh'), FAKE_DSH, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2) }, nextUid: 200001, nextPort: await freePort() }))
  const now = Date.now()
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({
    [hash(SID.a1)]: session('alice'), [hash(SID.a2)]: session('alice'), [hash(SID.a3)]: session('alice'),
    [hash(SID.b1)]: session('bob'), [hash(SID.b2)]: session('bob'), ...(more.sessions ?? {}),
  }))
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

  /** One request to the gate with a session cookie; `{status, json, headers}`. */
  const ask = (sid, method, route, body, extra = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${sid}`, 'x-harness': '1', 'user-agent': 'test', ...(body ? { 'content-type': 'application/json' } : {}), ...extra } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
  /** A WebSocket opened through the gate; resolves once the agent accepted it. */
  const socket = (sid) => new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: harness_session=${sid}\r\n\r\n`))
    const state = { closed: false, status: 0, socket: s }
    let head = ''
    s.on('data', (c) => {
      if (state.status) return
      head += c
      const found = head.match(/^HTTP\/1\.1 (\d+)/)
      if (found && head.includes('\r\n\r\n')) { state.status = Number(found[1]); resolve(state) }
    })
    s.on('close', () => { state.closed = true; if (!state.status) resolve(state) })
    s.on('error', reject)
    t.after(() => s.destroy())
  })
  try {
    await until(() => ask(SID.a1, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer', 20_000)
    // The agent is up once a proxied request is answered by it.
    await until(() => ask(SID.a1, 'GET', '/api/anything').then((r) => r.status === 200 && r.json && typeof r.json.open === 'number', () => false), 'the stand-in agent', 20_000)
  } catch (e) { throw new Error(`${e.message}\n${output}`) }
  const agentSockets = async () => (await ask(SID.a1, 'GET', '/api/anything')).json.open
  return { ask, socket, agentSockets, port, auth }
}

test('sign-outs end the session on the next request and close its open WebSockets', async (t) => {
  const gate = await startGate(t)
  await t.test('every session works and holds a WebSocket', async () => {
    for (const sid of Object.values(SID)) assert.equal((await gate.ask(sid, 'GET', '/__harness/api/me')).status, 200)
    assert.equal((await gate.socket('not-a-session')).status, 401)
  })

  await t.test('a person cannot sign out a browser of someone else, or use the admin route', async () => {
    const aliceId = shortId(hash(SID.a2))
    const out = await gate.ask(SID.b1, 'POST', '/__harness/api/browsers', { action: 'signout', id: aliceId })
    assert.equal(out.status, 404)
    assert.equal((await gate.ask(SID.a2, 'GET', '/__harness/api/me')).status, 200)
    // Bob's own list never shows Alice's rows.
    const list = (await gate.ask(SID.b1, 'GET', '/__harness/api/browsers')).json.browsers
    assert.equal(list.length, 2)
    assert.ok(!list.some((b) => b.id === aliceId))
    assert.equal((await gate.ask(SID.b1, 'POST', '/__harness/api/users/alice/signout')).status, 403)
    assert.equal((await gate.ask(SID.a1, 'GET', '/__harness/api/me')).status, 200)
    // Without the header of the harness's own pages, a write is refused.
    const bare = await gate.ask(SID.b1, 'POST', '/__harness/api/browsers', { action: 'others' }, { 'x-harness': '' })
    assert.equal(bare.status, 403)
    assert.equal((await gate.ask(SID.b2, 'GET', '/__harness/api/me')).status, 200)
  })

  await t.test('a name that every object has is not a person', async () => {
    // The public door for automation hooks, without any sign-in.
    const hook = await gate.ask('', 'POST', '/__hooks/constructor/00000000-0000-4000-8000-000000000000', { any: 1 })
    assert.equal(hook.status, 404)
    for (const name of ['constructor', '__proto__', 'toString']) {
      const out = await gate.ask(SID.a1, 'POST', `/__harness/api/users/${name}/signout`)
      assert.equal(out.status, 404, name)
    }
  })

  await t.test('signing one browser out closes its WebSocket and leaves the others', async () => {
    const mine = await gate.socket(SID.a1), other = await gate.socket(SID.a2)
    assert.equal(mine.status, 101)
    assert.equal(other.status, 101)
    assert.equal(await gate.agentSockets(), 2)
    const out = await gate.ask(SID.a1, 'POST', '/__harness/api/browsers', { action: 'signout', id: shortId(hash(SID.a2)) })
    assert.equal(out.status, 200)
    assert.equal(out.json.current, false)
    assert.equal(out.headers['set-cookie'], undefined)
    await until(() => other.closed, 'the signed-out WebSocket to close')
    assert.equal(mine.closed, false)
    assert.equal((await gate.ask(SID.a2, 'GET', '/__harness/api/me')).status, 401)
    assert.equal((await gate.socket(SID.a2)).status, 401)
    // The agent's side of the closed WebSocket is closed too.
    await until(async () => (await gate.agentSockets()) === 1, 'the agent to see the WebSocket close')
    mine.socket.destroy()
    await until(async () => (await gate.agentSockets()) === 0, 'the agent to see the last WebSocket close')
  })

  await t.test('the Sign out button closes the WebSockets of that browser', async () => {
    const mine = await gate.socket(SID.a3), other = await gate.socket(SID.a1)
    assert.equal(mine.status, 101)
    const out = await gate.ask(SID.a3, 'POST', '/__harness/logout')
    assert.equal(out.status, 303)
    assert.equal((await gate.ask(SID.a3, 'GET', '/__harness/api/me')).status, 401)
    await until(() => mine.closed, 'the WebSocket of the signed-out browser to close')
    assert.equal(other.closed, false)
    other.socket.destroy()
  })

  await t.test('an admin signs a person out everywhere: next request and open WebSockets', async () => {
    const out = await gate.ask(SID.a1, 'POST', '/__harness/api/users/bob/signout')
    assert.equal(out.status, 200)
    assert.deepEqual(out.json, { login: 'bob', count: 2 })
    for (const sid of [SID.b1, SID.b2]) {
      assert.equal((await gate.ask(sid, 'GET', '/__harness/api/me')).status, 401)
      assert.equal((await gate.ask(sid, 'GET', '/__harness/api/browsers')).status, 401)
      assert.equal((await gate.socket(sid)).status, 401)
    }
    assert.equal((await gate.ask(SID.a1, 'POST', '/__harness/api/users/nobody/signout')).status, 404)
    // The admin's own row: the WebSocket open in this browser closes with the session.
    const mine = await gate.socket(SID.a1)
    assert.equal(mine.status, 101)
    const self = await gate.ask(SID.a1, 'POST', '/__harness/api/users/alice/signout')
    assert.equal(self.status, 200)
    await until(() => mine.closed, 'the admin WebSocket to close')
    assert.equal((await gate.ask(SID.a1, 'GET', '/__harness/api/me')).status, 401)
  })
})

test('the session cookie of a browser slides with its use, on pages only', async (t) => {
  const HOUR = 3_600_000, old = 'alice-signed-in-long-ago', other = 'alice-other-old-browser', fresh = SID.a1, YEAR = String(365 * 86_400)
  const longAgo = () => ({ userId: 'alice', createdAt: Date.now() - 300 * 86_400_000, lastSeen: Date.now() - HOUR, via: 'github' })
  const gate = await startGate(t, { sessions: { [hash(old)]: longAgo(), [hash(other)]: longAgo() } })
  const page = { accept: 'text/html,application/xhtml+xml' }
  const own = (r) => (r.headers['set-cookie'] ?? []).filter((c) => c.startsWith('harness_'))

  // What is not a page leaves the cookie alone: an API call, a WebSocket.
  assert.equal((await gate.ask(old, 'GET', '/__harness/api/me')).headers['set-cookie'], undefined)
  assert.equal((await gate.ask(old, 'GET', '/api/anything')).headers['set-cookie'], undefined)
  const ws = await gate.socket(old)
  assert.equal(ws.status, 101)
  ws.socket.destroy()

  // A page of the gate itself: the cookie is sent again, as at sign-in (without Secure here: the test gate is plain HTTP).
  const first = await gate.ask(old, 'GET', '/__harness/browsers', null, page)
  assert.equal(first.status, 200)
  assert.deepEqual(own(first), [
    `harness_session=${old}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}`,
    `harness_seen=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}`,
  ])
  // Not again within ten minutes, whatever the page.
  assert.deepEqual(own(await gate.ask(old, 'GET', '/__harness/browsers', null, page)), [])
  assert.deepEqual(own(await gate.ask(old, 'GET', '/page', null, page)), [])

  // A page of the agent that sets its own cookie: both arrive, the agent's one still made Lax.
  const proxied = await gate.ask(other, 'GET', '/page', null, page)
  assert.equal(proxied.status, 200)
  assert.deepEqual(proxied.headers['set-cookie'], [
    'dsh_session=abc; Path=/; HttpOnly; SameSite=Lax',
    `harness_session=${other}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}`,
    `harness_seen=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}`,
  ])

  // A sign-in of a moment ago has a cookie that is new enough.
  assert.deepEqual(own(await gate.ask(SID.a2, 'GET', '/__harness/browsers', null, page)), [])
  // Nobody signed in: nothing is set, and a sign-out is not undone by a refresh.
  assert.deepEqual(own(await gate.ask('not-a-session', 'GET', '/__harness/login', null, page)), [])
  const out = await gate.ask(fresh, 'POST', '/__harness/logout', null, page)
  assert.deepEqual(own(out).map((c) => c.split(';')[0]), ['harness_session=', 'harness_seen='])
  assert.deepEqual(own(await gate.ask(fresh, 'GET', '/__harness/login', null, page)), [])
})

test('signing in again from a browser that is still signed in ends the session it held', async (t) => {
  // A stand-in GitHub: it gives a token for any code, and says who the token belongs to.
  let who = { id: 1, login: 'alice' }
  const github = http.createServer((req, res) => {
    const answer = req.url.startsWith('/login/oauth/access_token') ? { access_token: 'token-of-the-test' } : req.url.startsWith('/user/installations') ? { total_count: 1 } : req.url === '/user' ? who : null
    res.writeHead(answer ? 200 : 404, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answer ?? {}))
  })
  await new Promise((resolve) => github.listen(0, '127.0.0.1', resolve))
  t.after(() => github.close())
  const base = `http://127.0.0.1:${github.address().port}`
  const gate = await startGate(t, { env: { GITHUB_URL: base, GITHUB_API_URL: base }, files: { 'github-app.json': { id: 1, slug: 'test-app', name: 'Test app', clientId: 'Iv1.test', clientSecret: 'secret-of-the-test' } } })
  const page = { accept: 'text/html' }
  const cookieOf = (r, name) => (r.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1)
  /** One round through GitHub from a browser that holds `sid` (or none); the answer of the callback. */
  const signIn = async (sid) => {
    const start = await gate.ask('', 'GET', '/__harness/auth/start', null, page)
    assert.equal(start.status, 302)
    const state = new URL(start.headers.location).searchParams.get('state')
    return gate.ask('', 'GET', `/__harness/auth/callback?code=abc&state=${state}`, null, { ...page, cookie: [`harness_oauth=${cookieOf(start, 'harness_oauth')}`, ...(sid ? [`harness_session=${sid}`] : [])].join('; ') })
  }
  const live = async (sid) => (await gate.ask(sid, 'GET', '/__harness/api/me')).status === 200
  const count = async (sid) => (await gate.ask(sid, 'GET', '/__harness/api/browsers')).json.browsers.length

  // Alice has three sign-ins. A browser without any session signs in: one more, none ended.
  const fresh = cookieOf(await signIn(null), 'harness_session')
  assert.ok(fresh && await live(fresh))
  assert.equal(await count(fresh), 4)

  // The browser that holds a1 goes through GitHub again: a1 ends, with its open connection.
  const held = await gate.socket(SID.a1), other = await gate.socket(SID.a2)
  assert.equal(held.status, 101)
  const again = cookieOf(await signIn(SID.a1), 'harness_session')
  assert.ok(again && again !== SID.a1 && await live(again))
  assert.equal(await live(SID.a1), false, 'the session the browser held is over')
  await until(() => held.closed, 'the WebSocket of the replaced session to close')
  assert.equal(other.closed, false)
  assert.equal(await count(again), 4, 'the number of sign-ins did not grow')
  other.socket.destroy()

  // The cookie of someone else is not a reason to end anything of theirs.
  who = { id: 2, login: 'bob' }
  const bob = cookieOf(await signIn(SID.a2), 'harness_session')
  assert.ok(bob && await live(bob))
  assert.equal(await live(SID.a2), true, 'a session of another person stays')
  // A cookie that is no session at all changes nothing either.
  assert.ok(cookieOf(await signIn('not-a-session'), 'harness_session'))
  assert.equal(await count(bob), 4)
})

test('the Sign out button takes the push device of that browser with it, and only that one', async (t) => {
  const gate = await startGate(t)
  // A subscription as a browser gives it: an address at a known push service and its two keys.
  const subscription = (name) => {
    const ecdh = crypto.createECDH('prime256v1')
    ecdh.generateKeys()
    return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }
  }
  const shared = subscription('shared-browser'), phone = subscription('alice-phone'), bobs = subscription('bob-laptop')
  const turnOn = async (sid, sub, label) => assert.equal((await gate.ask(sid, 'POST', '/__harness/api/push', { action: 'subscribe', subscription: sub, label })).status, 200)
  await turnOn(SID.a3, shared, 'Shared browser')
  await turnOn(SID.a1, phone, 'Phone')
  await turnOn(SID.b1, bobs, 'Laptop')
  const devices = async (sid) => (await gate.ask(sid, 'GET', '/__harness/api/push')).json.devices.map((device) => device.label).sort()
  assert.deepEqual(await devices(SID.a1), ['Phone', 'Shared browser'])
  /** Sign out as the form of Settings, Account sends it: the addresses this browser holds, as form fields. */
  const signOut = (sid, endpoints) => new Promise((resolve, reject) => {
    const body = new URLSearchParams(endpoints.map((endpoint) => ['endpoint', endpoint])).toString()
    const req = http.request({ host: '127.0.0.1', port: gate.port, method: 'POST', path: '/__harness/logout', headers: { cookie: `harness_session=${sid}`, 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location })) })
    req.on('error', reject)
    req.end(body)
  })
  // Nobody signed in: nothing is removed, whatever address is sent.
  await signOut('not-a-session', [shared.endpoint, bobs.endpoint])
  assert.deepEqual(await devices(SID.a1), ['Phone', 'Shared browser'])
  // Alice signs out of the shared browser. An address of someone else in the form removes nothing of theirs.
  assert.deepEqual(await signOut(SID.a3, [shared.endpoint, bobs.endpoint]), { status: 303, location: '/__harness/login' })
  assert.equal((await gate.ask(SID.a3, 'GET', '/__harness/api/me')).status, 401)
  assert.deepEqual(await devices(SID.a1), ['Phone'], 'her other device keeps its notifications')
  assert.deepEqual(await devices(SID.b1), ['Laptop'])
  // A browser that never turned notifications on, or an address nobody knows: the sign-out is the same.
  assert.equal((await signOut(SID.a2, ['https://fcm.googleapis.com/fcm/send/unknown', 'not an address'])).status, 303)
  assert.equal((await gate.ask(SID.a2, 'GET', '/__harness/api/me')).status, 401)
  assert.deepEqual(await devices(SID.a1), ['Phone'])
  // More than a form of ours ever sends: still signed out.
  assert.equal((await signOut(SID.b2, [`https://fcm.googleapis.com/fcm/send/${'x'.repeat(20_000)}`])).status, 303)
  assert.equal((await gate.ask(SID.b2, 'GET', '/__harness/api/me')).status, 401)
  assert.deepEqual(await devices(SID.b1), ['Laptop'])
})

test('a sign-out whose body is far too large, or is no form at all, still signs out and answers', async (t) => {
  const gate = await startGate(t)
  const subscription = (name) => {
    const ecdh = crypto.createECDH('prime256v1')
    ecdh.generateKeys()
    return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }
  }
  const phone = subscription('alice-phone')
  assert.equal((await gate.ask(SID.a1, 'POST', '/__harness/api/push', { action: 'subscribe', subscription: phone, label: 'Phone' })).status, 200)
  const devices = async (sid) => (await gate.ask(sid, 'GET', '/__harness/api/push')).json.devices.map((device) => device.label)
  /** A sign-out with any body; the body is written in pieces, as a network sends a large one. */
  const signOut = (sid, body, type = 'application/x-www-form-urlencoded', method = 'POST') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: gate.port, method, path: '/__harness/logout', headers: { cookie: `harness_session=${sid}`, 'content-type': type, 'content-length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, cookies: [res.headers['set-cookie']].flat().join('\n') })) })
    req.on('error', reject)
    const bytes = Buffer.from(body)
    let at = 0
    const more = () => { if (at >= bytes.length) return req.end(); req.write(bytes.subarray(at, at += 64 * 1024), () => setTimeout(more, 2)) }
    more()
  })
  // Two megabytes: the browser is told it is signed out (its cookie goes), it is not cut off.
  const big = await signOut(SID.a3, `endpoint=${encodeURIComponent(phone.endpoint)}&pad=${'x'.repeat(2 * 1024 * 1024)}`)
  assert.equal(big.status, 303)
  assert.equal(big.location, '/__harness/login')
  assert.match(big.cookies, /harness_session=;/)
  assert.equal((await gate.ask(SID.a3, 'GET', '/__harness/api/me')).status, 401)
  // Bodies that are not the form of the page: signed out, and no device is removed by what they say.
  assert.equal((await signOut(SID.a2, JSON.stringify({ endpoint: phone.endpoint, id: 'x' }), 'application/json')).status, 303)
  assert.equal((await gate.ask(SID.a2, 'GET', '/__harness/api/me')).status, 401)
  assert.equal((await signOut(SID.b1, Buffer.from(`endpoint=${phone.endpoint}`, 'utf16le').toString('latin1'), 'application/x-www-form-urlencoded; charset=utf-16')).status, 303)
  assert.equal((await signOut(SID.b2, '%E0%A4%A&endpoint=%ZZ&endpoint', 'text/plain')).status, 303)
  assert.deepEqual(await devices(SID.a1), ['Phone'])
  // Anything but a POST leaves the session as it is.
  assert.equal((await signOut(SID.a1, '', 'text/plain', 'GET')).status, 405)
  assert.equal((await gate.ask(SID.a1, 'GET', '/__harness/api/me')).status, 200)
})

test('a browser signed out from another one loses its push device, the others keep theirs', async (t) => {
  // Devices as gate/push.mjs keeps them: each with the sign-in of its browser, one made before sign-ins were kept.
  const device = (label, owner, login, sid) => ({ id: `d-${label}`, owner, login, endpoint: `https://fcm.googleapis.com/send/${label}`, p256dh: 'x', auth: 'y', label, createdAt: new Date().toISOString(), lastSentAt: null, ...(sid ? { session: shortId(hash(sid)) } : {}) })
  const gate = await startGate(t, { files: { 'push.json': { version: 1, keys: null, devices: [
    device('a1', '1', 'alice', SID.a1), device('a2', '1', 'alice', SID.a2), device('a3', '1', 'alice', SID.a3), device('old', '1', 'alice', null),
    device('b1', '2', 'bob', SID.b1), device('b2', '2', 'bob', SID.b2),
  ] } } })
  const devices = async (sid) => (await gate.ask(sid, 'GET', '/__harness/api/push')).json.devices.map((d) => d.label).sort()
  assert.deepEqual(await devices(SID.a1), ['a1', 'a2', 'a3', 'old'])

  // One row that is not "This one".
  assert.equal((await gate.ask(SID.a1, 'POST', '/__harness/api/browsers', { action: 'signout', id: shortId(hash(SID.a2)) })).status, 200)
  await until(async () => (await devices(SID.a1)).join() === 'a1,a3,old', 'the device of the signed-out browser to go')
  assert.deepEqual(await devices(SID.b1), ['b1', 'b2'])

  // A page of a browser whose device has no sign-in yet says which one it is in: it then goes with it.
  assert.deepEqual((await gate.ask(SID.a3, 'POST', '/__harness/api/push', { action: 'here', endpoint: 'https://fcm.googleapis.com/send/old' })).json, { known: true })
  assert.deepEqual((await gate.ask(SID.a1, 'POST', '/__harness/api/push', { action: 'here', endpoint: 'https://fcm.googleapis.com/send/a2' })).json, { known: false })
  // Everywhere else: the asking browser keeps its device.
  assert.equal((await gate.ask(SID.a1, 'POST', '/__harness/api/browsers', { action: 'others' })).json.count, 1)
  await until(async () => (await devices(SID.a1)).join() === 'a1', 'the devices of the other browsers to go')

  // An admin signs a person out everywhere: their devices go with their sign-ins.
  assert.equal((await gate.ask(SID.a1, 'POST', '/__harness/api/users/bob/signout')).status, 200)
  await until(() => JSON.parse(fs.readFileSync(path.join(gate.auth, 'push.json'), 'utf8')).devices.map((d) => d.label).join() === 'a1', 'the devices of the person signed out everywhere to go')
})

test('a page that says which browser holds a device changes only the devices of the person signed in there', async (t) => {
  const device = (label, owner, login, sid) => ({ id: `d-${label}`, owner, login, endpoint: `https://fcm.googleapis.com/send/${label}`, p256dh: 'x', auth: 'y', label, createdAt: new Date().toISOString(), lastSentAt: null, ...(sid ? { session: shortId(hash(sid)) } : {}) })
  const gate = await startGate(t, { files: { 'push.json': { version: 1, keys: null, devices: [device('a1', '1', 'alice', SID.a1), device('a2', '1', 'alice', SID.a2), device('b1', '2', 'bob', SID.b1)] } } })
  const kept = () => JSON.parse(fs.readFileSync(path.join(gate.auth, 'push.json'), 'utf8')).devices.map((d) => `${d.label}:${d.session}`)
  const before = kept()
  const here = (sid, label, extra) => gate.ask(sid, 'POST', '/__harness/api/push', { action: 'here', endpoint: `https://fcm.googleapis.com/send/${label}` }, extra)
  // Signed out (a cookie the gate does not know): refused, nothing is said of the address.
  const out = await here('nobody-at-all', 'a1')
  assert.deepEqual([out.status, out.json.known], [401, undefined])
  // Another site (no header of the harness): refused.
  assert.equal((await here(SID.b1, 'b1', { 'x-harness': '' })).status, 403)
  // Bob names a device of Alice: he has no such device, and hers stays with her sign-in.
  assert.deepEqual((await here(SID.b1, 'a1')).json, { known: false })
  assert.deepEqual(kept(), before)
  // Bob signs out of everything else, then of this browser by the row: Alice keeps both devices.
  assert.equal((await gate.ask(SID.b1, 'POST', '/__harness/api/browsers', { action: 'others' })).status, 200)
  assert.equal((await gate.ask(SID.b1, 'POST', '/__harness/api/browsers', { action: 'signout', id: shortId(hash(SID.b1)) })).status, 200)
  await until(() => kept().join() === before.slice(0, 2).join(), 'the device of Bob to go, and only his')
  // Alice opens a page in her second browser with the address of her first: her own device follows that sign-in, as she said.
  assert.deepEqual((await here(SID.a2, 'a1')).json, { known: true })
  await until(() => kept()[0] === `a1:${shortId(hash(SID.a2))}`, 'the device to be kept with the sign-in of the page')
})
