// The real gate (gate.mjs) stopping as a deploy stops it (SIGTERM): it waits
// while a person's dsh reports Mac or SSH work in flight
// (/api/runtime-tools/busy, of the runners plugin), and only for as long as
// DRAIN_MAX_MS. A dsh without that plugin has nothing in flight.
//
// The gate runs as its own process in front of a stand-in dsh, as in
// gate/ops.test.mjs.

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
  // A dsh without the runners plugin (a file named "no-runners" beside this script): that route is not found.
  if (req.url === '/api/runtime-tools/busy' && require('node:fs').existsSync(__dirname + '/no-runners')) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found') }
  // Mac or SSH work in flight, for as long as the test keeps a file named "busy" beside this script.
  if (req.url === '/api/runtime-tools/busy') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ busy: require('node:fs').existsSync(__dirname + '/busy') ? 2 : 0 })) }
  if (req.url === '/page') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><head></head><body>page</body></html>') }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ agent: true, path: req.url }))
}).listen(port, '127.0.0.1', () => console.log('dsh web at http://127.0.0.1:' + port + '/?token=standin0token'))
`

const ADMIN = 'alice-browser', MEMBER = 'bob-browser'

/** @param more - `{env, files}`: env for the gate, and other JSON files of its state. */
async function startGate(t, more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-drain-'))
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
    DRAIN_QUIET_MS: '500', TESTSET_EVERY_MS: '0', ...(more.env ?? {}),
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
  return { ask, port, auth, bin, child, output: () => output }
}

const exited = (child) => new Promise((resolve) => (child.exitCode !== null || child.signalCode ? resolve() : child.once('exit', resolve)))

test('a stop waits while a dsh reports Mac or SSH work, then stops once it has been quiet', async (t) => {
  const gate = await startGate(t, { env: { DRAIN_MAX_MS: '60000' } })
  fs.writeFileSync(path.join(gate.bin, 'busy'), '')
  const stopped = exited(gate.child)
  gate.child.kill('SIGTERM')
  await until(() => /waiting for 0 model request\(s\) and 2 Mac or SSH operation\(s\)/.test(gate.output()), 'the gate to say what it waits for')
  await new Promise((r) => setTimeout(r, 3000))
  assert.equal(gate.child.exitCode, null, 'still running while the dsh is busy')
  assert.equal((await gate.ask(ADMIN, 'GET', '/__harness/api/me')).status, 200, 'and still serving')
  const quiet = Date.now()
  fs.rmSync(path.join(gate.bin, 'busy'))
  await stopped
  assert.ok(Date.now() - quiet < 15_000)
  assert.match(gate.output(), /answers finished after \d+ s: stopping every dsh/)
})

test('a stop with nothing in flight stops at once', async (t) => {
  const gate = await startGate(t, { env: { DRAIN_MAX_MS: '60000' } })
  const stopped = exited(gate.child)
  gate.child.kill('SIGTERM')
  await stopped
  assert.match(gate.output(), /SIGTERM: stopping every dsh/)
  assert.doesNotMatch(gate.output(), /waiting for/)
})

test('a dsh without the runners plugin (404 on the busy route) has nothing in flight: the stop is at once', async (t) => {
  const gate = await startGate(t, { env: { DRAIN_MAX_MS: '60000' } })
  fs.writeFileSync(path.join(gate.bin, 'no-runners'), '')
  fs.writeFileSync(path.join(gate.bin, 'busy'), '')
  const stopped = exited(gate.child)
  gate.child.kill('SIGTERM')
  await stopped
  assert.match(gate.output(), /SIGTERM: stopping every dsh/)
  assert.doesNotMatch(gate.output(), /waiting for/)
})

test('a dsh busy for longer than DRAIN_MAX_MS does not hold the stop', async (t) => {
  const gate = await startGate(t, { env: { DRAIN_MAX_MS: '3000' } })
  fs.writeFileSync(path.join(gate.bin, 'busy'), '')
  const stopped = exited(gate.child)
  gate.child.kill('SIGTERM')
  await stopped
  assert.match(gate.output(), /still busy after 3 s: stopping every dsh/)
})
