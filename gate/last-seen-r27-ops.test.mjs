// Round 16: the reading an open Notifications page makes every 20 seconds (GET /__harness/api/inbox with the
// header x-harness-waits: 1) is not activity of the person for what admins see as "Last seen". The sign-in
// itself is read as before: its own time still slides with that reading. A real page load still counts.
//
// The real gate (gate.mjs) as its own process, as in gate/ops.test.mjs.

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
const until = async (check, what, ms = 20_000) => {
  const end = Date.now() + ms
  for (;;) {
    const got = await check()
    if (got) return got
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 40))
  }
}

const ADMIN = 'alice-browser', BOB = 'bob-browser', CAROL = 'carol-browser', DAVE = 'dave-browser'
const HOUR = 3600_000

test('Last seen: the reading of an open Notifications page does not count, a real page load does, and the sign-in slides as before', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-seen-'))
  const auth = path.join(dir, 'auth')
  fs.mkdirSync(auth, { recursive: true })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const started = Date.now()
  // Bob and Carol were last seen two hours ago, Dave never; each sign-in was last used an hour ago.
  const before = new Date(started - 2 * HOUR).toISOString()
  const person = (login, role, id, lastSeen) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date(started - 24 * HOUR).toISOString(), lastSeen })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1, null), bob: person('bob', 'member', 2, before), carol: person('carol', 'member', 3, before), dave: person('dave', 'member', 4, null) }, nextUid: 200001, nextPort: await freePort() }))
  const session = (userId) => ({ userId, createdAt: started - 24 * HOUR, lastSeen: started - HOUR, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(BOB)]: session('bob'), [hash(CAROL)]: session('carol'), [hash(DAVE)]: session('dave') }))
  const port = await freePort()
  const env = {
    PATH: process.env.PATH, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'alice', HARNESS_LEGACY_USER: 'alice', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: path.join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0',
  }
  const child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (c) => { output += c })
  child.stderr.on('data', (c) => { output += c })
  t.after(async () => {
    child.kill('SIGKILL')
    await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  const ask = (sid, method, route, extra = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${sid}`, 'x-harness': '1', 'user-agent': 'test', ...extra } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end()
  })
  try { await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer') } catch (e) { throw new Error(`${e.message}\n${output}`) }
  // What admins see: User access reads this list.
  const seen = async (login) => (await ask(ADMIN, 'GET', '/__harness/api/users')).json.users.find((u) => u.login === login).lastSeen
  const signIn = (sid) => JSON.parse(fs.readFileSync(path.join(auth, 'sessions.json'), 'utf8'))[hash(sid)]
  const follow = { 'x-harness-waits': '1' }

  await t.test('the reading every 20 seconds leaves Last seen as it was', async () => {
    for (let i = 0; i < 3; i++) {
      const read = await ask(BOB, 'GET', '/__harness/api/inbox', follow)
      assert.equal(read.status, 200)
      assert.ok(Array.isArray(read.json.items))
    }
    assert.equal(await seen('bob'), before)
    // Someone never seen is not seen by it either, also with a query on the address.
    assert.equal((await ask(DAVE, 'GET', '/__harness/api/inbox?x=1', follow)).status, 200)
    assert.equal(await seen('dave'), null)
  })

  await t.test('the sign-in is checked and slides as before: that reading still moves its own time', async () => {
    // The session of an hour ago is written again with the reading (over ten minutes old), as for any request.
    const s = await until(() => { const got = signIn(BOB); return got && got.lastSeen >= started ? got : null }, 'the session of the reading to be written')
    assert.equal(s.userId, 'bob')
    assert.equal(s.agent, 'test')
    // And a reading without a sign-in is refused as before.
    assert.equal((await ask('nobody', 'GET', '/__harness/api/inbox', follow)).status, 401)
    assert.equal(await seen('bob'), before)
  })

  await t.test('a real page load still counts: the Notifications page itself, and the same reading without the header', async () => {
    const page = await ask(BOB, 'GET', '/__harness/inbox', { accept: 'text/html' })
    assert.equal(page.status, 200)
    assert.ok(Date.parse(await seen('bob')) >= started)
    // Carol: the list read once by the page when it opens (no header) counts.
    assert.equal(await seen('carol'), before)
    assert.equal((await ask(CAROL, 'GET', '/__harness/api/inbox')).status, 200)
    assert.ok(Date.parse(await seen('carol')) >= started)
    // Dave: the header on any other address, or on a request that is not a reading, does not hide the person.
    assert.equal((await ask(DAVE, 'GET', '/__harness/api/me', follow)).status, 200)
    assert.ok(Date.parse(await seen('dave')) >= started)
  })
})
