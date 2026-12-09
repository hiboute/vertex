// Round 16 hunt: what the round changed for "Last seen" (the 20 second reading of an open Notifications page,
// GET /__harness/api/inbox with x-harness-waits: 1, no longer moves it) is that one reading only. A tap on the
// page (a POST to the same address), the same header with another value, or another way to ask still count,
// and a sign-in that ended for lack of use is still refused by that reading: nothing else leans on it.
//
// The real gate (gate.mjs) as its own process, as in gate/last-seen-r27-ops.test.mjs.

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

const ADMIN = 'alice-browser', BOB = 'bob-browser', CAROL = 'carol-browser', DAVE = 'dave-browser', ERIN = 'erin-browser', FAY = 'fay-browser'
const HOUR = 3600_000

test('Last seen: only the reading itself is left out; a tap, another value of the header and a HEAD count, and an ended sign-in stays ended', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-seen-r28-ops-'))
  const auth = path.join(dir, 'auth')
  fs.mkdirSync(auth, { recursive: true })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const started = Date.now()
  // Bob and Carol were last seen two hours ago, Dave never; each sign-in was last used an hour ago.
  const before = new Date(started - 2 * HOUR).toISOString()
  const person = (login, role, id, lastSeen) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date(started - 24 * HOUR).toISOString(), lastSeen })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1, null), bob: person('bob', 'member', 2, before), carol: person('carol', 'member', 3, before), dave: person('dave', 'member', 4, before), erin: person('erin', 'member', 5, before), fay: person('fay', 'member', 6, before) }, nextUid: 200001, nextPort: await freePort() }))
  const session = (userId) => ({ userId, createdAt: started - 24 * HOUR, lastSeen: started - HOUR, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(BOB)]: session('bob'), [hash(CAROL)]: session('carol'), [hash(DAVE)]: session('dave'), [hash(ERIN)]: { ...session('erin'), lastSeen: started - 400 * 24 * HOUR }, [hash(FAY)]: session('fay') }))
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
  const ask = (sid, method, route, extra = {}, body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${sid}`, 'x-harness': '1', 'user-agent': 'test', ...extra } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body ?? undefined)
  })
  try { await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer') } catch (e) { throw new Error(`${e.message}\n${output}`) }
  // What admins see: User access reads this list.
  const seen = async (login) => (await ask(ADMIN, 'GET', '/__harness/api/users')).json.users.find((u) => u.login === login).lastSeen
  const signIn = (sid) => JSON.parse(fs.readFileSync(path.join(auth, 'sessions.json'), 'utf8'))[hash(sid)]
  const follow = { 'x-harness-waits': '1' }


  await t.test('the reading first: Last seen stays, for each of them', async () => {
    for (const sid of [BOB, CAROL, DAVE, FAY]) assert.equal((await ask(sid, 'GET', '/__harness/api/inbox', follow)).status, 200)
    for (const login of ['bob', 'carol', 'dave', 'fay']) assert.equal(await seen(login), before, login)
  })

  await t.test('a tap on the page (POST to the same address, same header) moves Last seen', async () => {
    const tap = await ask(BOB, 'POST', '/__harness/api/inbox', { ...follow, 'content-type': 'application/json' }, JSON.stringify({ action: 'readAll' }))
    assert.equal(tap.status, 200, tap.text)
    assert.ok(Date.parse(await seen('bob')) >= started)
  })

  await t.test('the header with another value is not the reading: it counts', async () => {
    assert.equal((await ask(CAROL, 'GET', '/__harness/api/inbox', { 'x-harness-waits': 'true' })).status, 200)
    assert.ok(Date.parse(await seen('carol')) >= started)
  })

  await t.test('another method with the header counts', async () => {
    const head = await ask(DAVE, 'HEAD', '/__harness/api/inbox', follow)
    assert.equal(head.status, 405)
    assert.ok(Date.parse(await seen('dave')) >= started)
  })

  await t.test('the other readings a page makes by itself count as before (the number on the icon, who I am)', async () => {
    assert.equal((await ask(FAY, 'GET', '/__harness/api/me')).status, 200)
    assert.ok(Date.parse(await seen('fay')) >= started)
  })

  await t.test('a sign-in that ended for lack of use is refused by the reading too, and its person is not seen', async () => {
    assert.equal((await ask(ERIN, 'GET', '/__harness/api/inbox', follow)).status, 401)
    assert.equal((await ask(ERIN, 'GET', '/__harness/api/me')).status, 401)
    assert.equal(await seen('erin'), before)
    await until(() => signIn(ERIN) === undefined, 'the ended sign-in to leave sessions.json')
  })
})
