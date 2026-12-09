// The Spark Console against the real gate (gate.mjs): the harness reads it with the deployment's own
// SPARK_CONSOLE_* variables, whatever plugin is installed. A Sparks plugin of an earlier release, whose
// gate module still brings a check and a link of its own, changes neither: one "sparks" check, the
// harness's, and the link of the harness's own variable, for admins only.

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

// A dsh that prints its token and answers every request.
const FAKE_DSH = `#!${process.execPath}
const http = require('node:http')
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) process.exit(0) }, 200)
http.createServer((req, res) => {
  if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('ok') }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ agent: true, path: req.url }))
}).listen(port, '127.0.0.1', () => console.log('dsh web at http://127.0.0.1:' + port + '/?token=standin0token'))
`

// The gate module of a Sparks plugin of an earlier release, reduced to what the gate asked of it.
const OLD_GATE = `
export function createGatePlugin() {
  return {
    checks: [{ id: 'sparks', name: 'Sparks panel (Spark Console)', run: async () => ({ state: 'warn', says: 'from the plugin' }) }],
    links: () => ({ sparkConsole: 'https://from-the-plugin.example/' }),
    serving: { read: async () => ({ sparks: [] }) },
    console: () => null,
  }
}
`

const ADMIN = 'alice-console', MEMBER = 'bob-console'

test('the gate reads the Spark Console itself, and a Sparks plugin of an earlier release changes nothing of it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-spark-console-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  // The console: what it was asked, and with what.
  const seen = []
  const console_ = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization })
    const send = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)) }
    if (req.url === '/api/cluster') return send({ ts: 1, nodes: [{ node: 'spark-1', ok: true, vllm: [{ up: true, models: [{ id: 'spark' }, { id: 'org/model' }] }] }, { node: 'spark-2', ok: true }] })
    if (req.url === '/api/control') return send({ head: 'spark-1', nodes: ['spark-1', 'spark-2'], routes: { routes: [{ name: 'spark', node: 'spark-1' }] } })
    res.writeHead(404); res.end('{}')
  })
  await new Promise((resolve) => console_.listen(0, '127.0.0.1', resolve))
  t.after(() => { console_.closeAllConnections(); console_.close() })
  const consoleUrl = `http://127.0.0.1:${console_.address().port}/`

  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin'), plugins = path.join(dir, 'plugins')
  for (const d of [auth, bin, path.join(plugins, 'sparks')]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(bin, 'dsh'), FAKE_DSH, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  fs.writeFileSync(path.join(plugins, 'sparks', 'plugin.json'), JSON.stringify({ id: 'sparks', name: 'Sparks', gate: 'gate.mjs', env: { admins: ['SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN'] }, secrets: ['SPARK_CONSOLE_TOKEN'] }))
  fs.writeFileSync(path.join(plugins, 'sparks', 'gate.mjs'), OLD_GATE)
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2) }, nextUid: 200001, nextPort: await freePort() }))
  const now = Date.now()
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(MEMBER)]: session('bob') }))
  const port = await freePort()
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'alice', HARNESS_LEGACY_USER: 'alice', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: path.join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_QUIET_MS: '500', TESTSET_EVERY_MS: '0',
    VERTEX_PLUGINS_DIR: plugins, VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugin-data'),
    SPARK_CONSOLE_URL: consoleUrl, SPARK_CONSOLE_TOKEN: 'tok-0123456789',
  }
  const child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (c) => { output += c })
  child.stderr.on('data', (c) => { output += c })
  t.after(async () => {
    child.kill('SIGKILL')
    await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)))
  })
  const ask = (sid, method, route, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${sid}`, 'x-harness': '1', 'user-agent': 'test', ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text }) })
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
  try {
    await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer')
  } catch (e) { throw new Error(`${e.message}\n${output}`) }

  // The apps: the harness's own variable, for admins only; the earlier plugin's link is not used.
  assert.equal((await ask(ADMIN, 'GET', '/__harness/api/me')).json.links.sparkConsole, consoleUrl)
  assert.equal((await ask(MEMBER, 'GET', '/__harness/api/me')).json.links.sparkConsole, null)
  // The test set's rollback has a console.
  assert.equal((await ask(ADMIN, 'GET', '/__harness/api/testset')).json.console, true)
  // The self-test: one "sparks" check, the harness's, which read the console with its token.
  const run = await ask(ADMIN, 'POST', '/__harness/api/selftest', {})
  assert.equal(run.status, 200, run.text)
  const sparks = run.json.checks.filter((c) => c.id === 'sparks')
  assert.deepEqual(sparks.map((c) => [c.state, c.says.replace(/\(\d+ ms\)/, '(N ms)')]), [['ok', 'The Spark Console answers (N ms) with 2 Sparks.']])
  assert.ok(seen.some((s) => s.url === '/api/cluster' && s.authorization === 'Bearer tok-0123456789'))
  assert.doesNotMatch(run.text, /tok-0123456789/)
})
