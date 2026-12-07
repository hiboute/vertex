// The real gate (gate.mjs) in front of a plugin that ships no gate code and declares a dsh of its
// own and the switch to it (gate/declared-gate.mjs "agent" and "view", gate/agent.mjs): from the
// approval on the Plugins page to an admin's browser showing that dsh, and back. Then the same dsh
// in several copies ("copies"): added and removed by an admin, each its own program, and kept over a restart.
//
// The gate runs as its own process in front of a stand-in dsh, as in gate/ops.test.mjs. The profile
// setup is the real one (gate/agent-setup.mjs).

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
/** A port an agent may be given (3081 to 3100) that nothing listens on now, or null. */
async function agentPort() {
  for (let port = 3100; port >= 3081; port--) {
    const free = await new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))) })
    if (free) return port
  }
  return null
}
const until = async (check, what, ms = 15000) => {
  const end = Date.now() + ms
  for (;;) {
    const got = await check()
    if (got) return got
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 40))
  }
}

// A dsh that lays its profile out when asked, prints its token, and says who it runs as and what it was sent.
const FAKE_DSH = `#!${process.execPath}
const fs = require('node:fs'), http = require('node:http'), path = require('node:path')
if (process.argv.includes('--dump-config')) {
  const web = path.join(process.env.DSH_HOME, 'profiles', 'web')
  fs.mkdirSync(web, { recursive: true })
  fs.writeFileSync(path.join(web, 'package.json'), JSON.stringify({ name: 'web', dependencies: {} }))
  fs.writeFileSync(path.join(web, 'cordis.patch.yml'), '')
  process.exit(0)
}
const port = Number(process.argv[process.argv.indexOf('--port') + 1])
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) process.exit(0) }, 200)
http.createServer((req, res) => {
  if (req.url.startsWith('/?token=')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('ok') }
  if (req.url === '/page') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><head></head><body>page of ' + process.env.HARNESS_USER + '</body></html>') }
  // What this dsh, as the user it runs as, can read of a file or list of a folder: its content, or why not.
  if (req.url.startsWith('/read?')) {
    const file = decodeURIComponent(req.url.slice(6))
    let out
    try { out = { read: fs.statSync(file).isDirectory() ? fs.readdirSync(file).join(',') : fs.readFileSync(file, 'utf8') } } catch (e) { out = { refused: e.code } }
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify(out))
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ agent: true, as: process.env.HARNESS_USER, copy: process.env.VERTEX_AGENT_COPY ?? null, uid: process.getuid(), port, path: req.url, headers: req.headers, env: Object.keys(process.env).sort(), key: process.env.HELPER_API_KEY ?? null, state: process.env.HELPER_STATE_DIR ?? null, admins: process.env.VERTEX_ADMINS ?? null }))
}).listen(port, '127.0.0.1', () => console.log('dsh web at http://127.0.0.1:' + port + '/?token=standin0token'))
`

const ADMIN = 'alice-browser', MEMBER = 'bob-browser'

test('an approved block has the gate run the plugin\'s own dsh and switch an admin\'s browser to it, with no code of the plugin in the gate', async (t) => {
  const port = await agentPort()
  if (port === null) return t.skip('no port from 3081 to 3100 is free on this machine')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-agent-'))
  // Where the gate is root (a container), that dsh runs as its own user: it must reach its folders and the stand-in dsh.
  fs.chmodSync(dir, 0o755)
  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin'), plugin = path.join(dir, 'image', 'helper')
  for (const d of [auth, bin, path.join(plugin, 'panel'), path.join(plugin, 'inside')]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(bin, 'dsh'), FAKE_DSH, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const block = {
    schema: 1, audience: 'admins',
    agent: {
      name: 'Helper', port, on: { env: 'HELPER' }, folders: [{ name: 'state', env: 'HELPER_STATE_DIR' }],
      bundles: [{ dir: 'inside', config: { stateDir: { folder: 'state' } } }, { core: 'llm-stream-retry' }],
      env: ['HELPER_REPOSITORY'], key: { env: 'HELPER_API_KEY', header: 'x-helper-key', paths: ['/orchestrator/api'] }, admins: true,
    },
    view: { hours: 2, link: 'helper', says: 'A helper with a harness of its own.' },
  }
  // No "gate" in plugin.json, and a file that would say so if anything imported it.
  fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ id: 'helper', name: 'Helper', bundles: ['panel'], env: { program: ['HELPER', 'HELPER_REPOSITORY'] } }))
  fs.writeFileSync(path.join(plugin, 'panel', 'package.json'), JSON.stringify({ name: '@local/helper-panel', vertex: block }))
  fs.writeFileSync(path.join(plugin, 'inside', 'package.json'), JSON.stringify({ name: 'helper-inside' }))
  fs.writeFileSync(path.join(plugin, 'gate.mjs'), 'console.log("PLUGIN CODE RAN IN THE GATE")\n')
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2) }, nextUid: 200001, nextPort: await freePort() }))
  const now = Date.now()
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(MEMBER)]: session('bob') }))
  const gatePort = await freePort()
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(gatePort), GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'alice', HARNESS_LEGACY_USER: 'alice', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: path.join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_QUIET_MS: '500', DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0', TZ: 'UTC',
    VERTEX_PLUGINS_DIR: path.join(dir, 'image'), VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_SERVICES_DIR: path.join(dir, 'run'), VERTEX_PLUGIN_REGISTRY_PORT: String(await freePort()),
    VERTEX_AGENTS_DIR: path.join(dir, 'agents'), HELPER: 'on', HELPER_REPOSITORY: 'o/r', GITHUB_WEBHOOK_SECRET: 'never-an-agent-s',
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
  const ask = (sid, method, route, { body, headers = {}, view = false } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: gatePort, method, path: route, headers: { cookie: `harness_session=${sid}${view ? '; harness_view=helper' : ''}`, 'x-harness': '1', 'user-agent': 'test', ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
  try {
    await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer', 20_000)
    await until(() => ask(ADMIN, 'GET', '/api/anything').then((r) => r.status === 200 && r.json?.agent === true, () => false), 'the stand-in agent', 20_000)
  } catch (e) { throw new Error(`${e.message}\n${output}`) }

  // Not approved: nothing of the block is there, and the cookie alone shows nobody another dsh.
  const shown = (await ask(ADMIN, 'GET', '/__harness/api/plugins')).json.plugins.find((p) => p.id === 'helper').gate
  assert.deepEqual([shown.mode, shown.state], ['declared', 'approval'])
  assert.ok(shown.asks.some((s) => s.startsWith('Has the harness run a dsh of the plugin\'s own, "Helper", as it runs a person\'s: under a Linux user of its own (uid 199000)')), shown.asks.join('\n'))
  assert.ok(shown.asks.some((s) => s.startsWith('Lets an admin, and nobody else, switch a browser to that dsh, from a page of the harness\'s own at /__harness/helper')))
  assert.equal((await ask(ADMIN, 'GET', '/__harness/helper', { headers: { accept: 'text/html' } })).status, 404)
  assert.equal((await ask(ADMIN, 'POST', '/__harness/helper/open')).status, 404)
  assert.equal((await ask(ADMIN, 'GET', '/api/who', { view: true })).json.as, 'alice')
  assert.equal(fs.existsSync(path.join(dir, 'agents')), false)

  // Approved: in use at once. The page is the harness's own, and nothing runs until it is opened.
  const ok = await ask(ADMIN, 'POST', '/__harness/api/plugins', { body: { action: 'approve-gate', id: 'helper', hash: shown.hash } })
  assert.deepEqual([ok.status, ok.json.gateChange.applies], [200, 'now'], ok.text)
  const page = await ask(ADMIN, 'GET', '/__harness/helper', { headers: { accept: 'text/html' } })
  assert.equal(page.status, 200)
  assert.match(page.text, /<h1[^>]*>Helper<\/h1>/)
  assert.match(page.text, /A helper with a harness of its own\./)
  assert.match(page.text, /<form method="post" action="\/__harness\/helper\/open"/)
  assert.deepEqual((await ask(ADMIN, 'GET', '/__harness/api/helper')).json, { name: 'Helper', enabled: true, running: false, starting: false, startedAt: null, restartsAt: null })
  assert.equal((await ask(ADMIN, 'GET', '/__harness/api/me')).json.links.helper, '/__harness/helper')
  assert.equal((await ask(MEMBER, 'GET', '/__harness/api/me')).json.links.helper ?? null, null)
  assert.equal((await ask(MEMBER, 'GET', '/__harness/helper', { headers: { accept: 'text/html' } })).status, 404)
  assert.equal((await ask(MEMBER, 'POST', '/__harness/helper/open')).status, 404)

  // Open: the cookie, an audit line, and the dsh started by the gate with the real profile setup.
  const open = await ask(ADMIN, 'POST', '/__harness/helper/open')
  assert.equal(open.status, 302)
  assert.deepEqual(open.headers['set-cookie'], ['harness_view=helper; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200'])
  const seen = await until(async () => { const out = await ask(ADMIN, 'GET', '/api/who', { view: true }); assert.ok([200, 503].includes(out.status), `${out.status} ${out.text}\n${output}`); return out.status === 200 ? out : null }, 'the plugin\'s own dsh to answer').catch((e) => { throw new Error(`${e.message}\n${output}`) })
  const agents = path.join(dir, 'agents', 'helper')
  assert.equal(seen.json.as, 'helper')
  assert.equal(seen.json.state, path.join(agents, 'state'))
  assert.equal(seen.json.admins, 'alice')
  // What that dsh is given: the model route's names every dsh has, its own, and nothing of the deployment's secrets.
  for (const name of ['HOME', 'DSH_HOME', 'HARNESS_USER', 'VERTEX_AGENT_ID', 'HELPER_REPOSITORY', 'HELPER_STATE_DIR', 'HELPER_API_KEY', 'VERTEX_ADMINS']) assert.ok(seen.json.env.includes(name), name)
  for (const name of ['GITHUB_WEBHOOK_SECRET', 'AUTH_DIR', 'HARNESS_ADMINS', 'HELPER', 'VERTEX_AGENT_PLAN']) assert.equal(seen.json.env.includes(name), false, name)
  // Its cookies are the gate's: neither reaches a dsh.
  assert.equal(seen.json.headers.cookie, undefined)
  assert.equal(seen.json.headers['x-helper-key'], undefined)
  assert.equal(seen.json.headers.host, `127.0.0.1:${gatePort}`)
  // The profile, prepared by the harness's own setup: the plugin's bundle and the harness's, linked, and the row's first settings.
  const web = path.join(agents, 'dsh', 'profiles', 'web')
  const pkg = JSON.parse(fs.readFileSync(path.join(web, 'package.json'), 'utf8'))
  assert.deepEqual(pkg.dsh.profile.bundles, ['helper-inside', '@local/llm-stream-retry'])
  assert.equal(pkg.dependencies['helper-inside'], `link:${fs.realpathSync(path.join(plugin, 'inside'))}`)
  assert.match(fs.readFileSync(path.join(web, 'cordis.patch.yml'), 'utf8'), new RegExp(`- id: helper-inside\\n  config:\\n    stateDir: "${path.join(agents, 'state').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\n`))
  for (const d of ['', 'home', 'dsh', 'state']) assert.equal(fs.statSync(path.join(agents, d)).mode & 0o777, 0o700, d)
  const audit = (await ask(ADMIN, 'GET', '/__harness/api/audit')).text
  assert.match(audit, /Opened the Helper/)

  // Under the paths of the key: a loopback Host and the key only the gate and that dsh know.
  const api = await ask(ADMIN, 'GET', '/orchestrator/api/state', { view: true, headers: { 'x-helper-key': 'what-a-page-sent' } })
  assert.equal(api.json.headers.host, `127.0.0.1:${port}`)
  assert.match(api.json.key, /^[a-f0-9]{48}$/)
  assert.equal(api.json.headers['x-helper-key'], api.json.key)
  assert.equal((await ask(ADMIN, 'GET', '/orchestrator/panel', { view: true, headers: { 'x-helper-key': api.json.key } })).json.headers['x-helper-key'], undefined)
  // Its pages carry the bar back, and the account button of the harness.
  const html = await ask(ADMIN, 'GET', '/page', { view: true, headers: { accept: 'text/html' } })
  assert.match(html.text, /page of helper<div id="harness-view-bar"[^>]*><span>You are in the Helper's harness<\/span><a href="\/__harness\/helper\/leave"/)
  // A member who sets the cookie by hand stays in their own; so does the admin without it.
  assert.equal((await ask(MEMBER, 'GET', '/api/who', { view: true })).json.as, 'bob')
  assert.equal((await ask(ADMIN, 'GET', '/api/who')).json.as, 'alice')
  assert.deepEqual((await ask(ADMIN, 'GET', '/__harness/api/helper')).json.running, true)
  // Leave ends the cookie.
  const leave = await ask(ADMIN, 'GET', '/__harness/helper/leave', { view: true })
  assert.deepEqual([leave.status, leave.headers.location, leave.headers['set-cookie']], [302, '/', ['harness_view=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']])

  // The approval withdrawn: the dsh is stopped at once, and the browser is back on the admin's own.
  const back = await ask(ADMIN, 'POST', '/__harness/api/plugins', { body: { action: 'withdraw-gate', id: 'helper' } })
  assert.equal(back.status, 200, back.text)
  assert.equal((await ask(ADMIN, 'GET', '/api/who', { view: true })).json.as, 'alice')
  await until(() => /agent helper: its dsh exited/.test(output), 'the plugin\'s own dsh to end')
  assert.doesNotMatch(output, /PLUGIN CODE RAN IN THE GATE/)
  assert.doesNotMatch(output, /standin0token/)
})

/** The first of `n` ports in a row an agent may be given that nothing listens on now, or null. */
async function agentPorts(n) {
  const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => s.close(() => resolve(true))) })
  for (let port = 3081; port + n - 1 <= 3100; port++) {
    let all = true
    for (let i = 0; i < n && all; i++) all = await free(port + i)
    if (all) return port
  }
  return null
}

test('an agent with "copies" runs once per name an admin adds: its own program, folder, port, key and user, a cookie that names it, and the same after a restart', async (t) => {
  const port = await agentPorts(2)
  if (port === null) return t.skip('no two ports in a row from 3081 to 3100 are free on this machine')
  const root = process.getuid() === 0
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-copies-'))
  fs.chmodSync(dir, 0o755)
  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin'), plugin = path.join(dir, 'image', 'helper')
  for (const d of [auth, bin, path.join(plugin, 'panel'), path.join(plugin, 'inside')]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(bin, 'dsh'), FAKE_DSH, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const block = {
    schema: 1, audience: 'admins',
    agent: {
      name: 'Helper', port, on: { env: 'HELPER' }, folders: [{ name: 'state', env: 'HELPER_STATE_DIR' }],
      bundles: [{ dir: 'inside', config: { stateDir: { folder: 'state' } } }],
      env: ['HELPER_REPOSITORY'], key: { env: 'HELPER_API_KEY', header: 'x-helper-key', paths: ['/orchestrator/api'] },
      copies: { max: 2, noun: 'repository' },
    },
    view: { hours: 2, link: 'helper', says: 'A helper per repository.' },
  }
  fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ id: 'helper', name: 'Helper', bundles: ['panel'], env: { program: ['HELPER', 'HELPER_REPOSITORY'] } }))
  fs.writeFileSync(path.join(plugin, 'panel', 'package.json'), JSON.stringify({ name: '@local/helper-panel', vertex: block }))
  fs.writeFileSync(path.join(plugin, 'inside', 'package.json'), JSON.stringify({ name: 'helper-inside' }))
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2) }, nextUid: 200001, nextPort: await freePort() }))
  const now = Date.now()
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(MEMBER)]: session('bob') }))
  const gatePort = await freePort()
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(gatePort), GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'alice', HARNESS_LEGACY_USER: 'alice', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: path.join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_QUIET_MS: '500', DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0', TZ: 'UTC',
    VERTEX_PLUGINS_DIR: path.join(dir, 'image'), VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_SERVICES_DIR: path.join(dir, 'run'), VERTEX_PLUGIN_REGISTRY_PORT: String(await freePort()),
    VERTEX_AGENTS_DIR: path.join(dir, 'agents'), HELPER: 'on', HELPER_REPOSITORY: 'o/r',
  }
  let child = null, output = ''
  const gone = () => new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)))
  const ask = (sid, method, route, { body, headers = {}, view = null } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: gatePort, method, path: route, headers: { cookie: `harness_session=${sid}${view ? `; harness_view=${view}` : ''}`, 'x-harness': '1', 'user-agent': 'test', ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
  const start = async () => {
    child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', (c) => { output += c })
    child.stderr.on('data', (c) => { output += c })
    try {
      await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer', 20_000)
      await until(() => ask(ADMIN, 'GET', '/api/anything').then((r) => r.status === 200 && r.json?.agent === true, () => false), 'the stand-in agent', 20_000)
    } catch (e) { throw new Error(`${e.message}\n${output}`) }
  }
  t.after(async () => {
    child.kill('SIGKILL')
    await gone()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  await start()
  // The copy's dsh once it answers through the cookie that names it.
  const shownAs = (view) => until(async () => { const out = await ask(ADMIN, 'GET', '/api/who', { view }); assert.ok([200, 503].includes(out.status), `${out.status} ${out.text}\n${output}`); return out.status === 200 ? out : null }, `the copy ${view} to answer`).catch((e) => { throw new Error(`${e.message}\n${output}`) })

  // What the admin reads before approving says how many, and that each is a separate program.
  const shown = (await ask(ADMIN, 'GET', '/__harness/api/plugins')).json.plugins.find((p) => p.id === 'helper').gate
  assert.ok(shown.asks.some((s) => s.startsWith('Has the harness run a dsh of the plugin\'s own, "Helper", as it runs a person\'s, in up to 2 copies: an admin adds each one under a name they choose (one per repository), and none runs until one is added. Each copy is a separate program, under a Linux user of its own')), shown.asks.join('\n'))
  assert.ok(shown.asks.some((s) => s.includes(`on a port of its own of this machine only (${port} to ${port + 1})`)), shown.asks.join('\n'))
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-a' } })).status, 404)
  const ok = await ask(ADMIN, 'POST', '/__harness/api/plugins', { body: { action: 'approve-gate', id: 'helper', hash: shown.hash } })
  assert.deepEqual([ok.status, ok.json.gateChange.applies], [200, 'now'], ok.text)

  // Approved: the gate's own page, and no copy until an admin adds one.
  const page = await ask(ADMIN, 'GET', '/__harness/helper', { headers: { accept: 'text/html' } })
  assert.equal(page.status, 200)
  assert.match(page.text, /<h1[^>]*>Helper<\/h1>/)
  assert.match(page.text, /One copy per repository, up to 2\./)
  assert.match(page.text, /its folder \(helper\/its name, on the data volume\) is kept/)
  assert.deepEqual((await ask(ADMIN, 'GET', '/__harness/api/helper')).json, { name: 'Helper', enabled: true, max: 2, noun: 'repository', copies: [] })
  assert.equal(fs.existsSync(path.join(dir, 'agents')), false)
  // Members get "not found" for all of it; a write without the harness's own header is refused.
  for (const [method, at, more] of [['GET', '/__harness/helper', { headers: { accept: 'text/html' } }], ['GET', '/__harness/api/helper', {}], ['POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-a' } }], ['POST', '/__harness/helper/repo-a/open', {}]]) assert.equal((await ask(MEMBER, method, at, more)).status, 404, `${method} ${at}`)
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-a' }, headers: { 'x-harness': '0' } })).status, 403)
  assert.equal((await ask(ADMIN, 'POST', '/__harness/helper/repo-a/open')).status, 404)

  const added = await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-a' } })
  assert.equal(added.status, 200, added.text)
  const both = await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-b' } })
  assert.deepEqual(both.json.copies.map((c) => [c.key, c.port, c.uid, c.addedBy, c.running]), [['repo-a', port, 189001, 'alice', false], ['repo-b', port + 1, 189002, 'alice', false]])
  const full = await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-c' } })
  assert.deepEqual([full.status, full.json.error], [409, 'There are 2 already, and that is the most this plugin\'s declaration allows.'])
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: '../auth' } })).status, 400)
  // Kept in the gate's own state, beside the approvals.
  const kept = () => JSON.parse(fs.readFileSync(path.join(auth, 'plugins.json'), 'utf8'))
  assert.deepEqual(kept().copies.helper.list.map((c) => [c.key, c.port, c.uid]), [['repo-a', port, 189001], ['repo-b', port + 1, 189002]])
  assert.ok(kept().declared.helper.hash)

  // Open one: the cookie names it, and that copy alone is started.
  const open = await ask(ADMIN, 'POST', '/__harness/helper/repo-a/open')
  assert.deepEqual([open.status, open.headers['set-cookie']], [302, ['harness_view=helper:repo-a; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200']])
  const a = await shownAs('helper:repo-a')
  const agents = path.join(dir, 'agents', 'helper')
  assert.deepEqual([a.json.as, a.json.copy, a.json.port, a.json.state], ['helper:repo-a', 'repo-a', port, path.join(agents, 'repo-a', 'state')])
  for (const name of ['VERTEX_AGENT_ID', 'VERTEX_AGENT_COPY', 'HELPER_REPOSITORY', 'HELPER_STATE_DIR', 'HELPER_API_KEY']) assert.ok(a.json.env.includes(name), name)
  assert.deepEqual((await ask(ADMIN, 'GET', '/__harness/api/helper')).json.copies.map((c) => [c.key, c.running]), [['repo-a', true], ['repo-b', false]])
  assert.equal(fs.existsSync(path.join(agents, 'repo-b')), false)
  // The other: its own program, at its own port, under its own name.
  assert.equal((await ask(ADMIN, 'POST', '/__harness/helper/repo-b/open')).headers['set-cookie'][0], 'harness_view=helper:repo-b; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200')
  const b = await shownAs('helper:repo-b')
  assert.deepEqual([b.json.as, b.json.copy, b.json.port, b.json.state], ['helper:repo-b', 'repo-b', port + 1, path.join(agents, 'repo-b', 'state')])
  assert.equal((await ask(ADMIN, 'GET', '/api/who', { view: 'helper:repo-a' })).json.copy, 'repo-a')
  // Each has the key of its own, added by the gate under the paths of the block, with that copy's loopback Host.
  const apiA = await ask(ADMIN, 'GET', '/orchestrator/api/state', { view: 'helper:repo-a', headers: { 'x-helper-key': 'what-a-page-sent' } })
  const apiB = await ask(ADMIN, 'GET', '/orchestrator/api/state', { view: 'helper:repo-b' })
  assert.deepEqual([apiA.json.headers.host, apiB.json.headers.host], [`127.0.0.1:${port}`, `127.0.0.1:${port + 1}`])
  assert.match(apiA.json.key, /^[a-f0-9]{48}$/)
  assert.match(apiB.json.key, /^[a-f0-9]{48}$/)
  assert.notEqual(apiA.json.key, apiB.json.key)
  assert.deepEqual([apiA.json.headers['x-helper-key'], apiB.json.headers['x-helper-key']], [apiA.json.key, apiB.json.key])
  // The bar names the copy.
  const html = await ask(ADMIN, 'GET', '/page', { view: 'helper:repo-b', headers: { accept: 'text/html' } })
  assert.match(html.text, /page of helper:repo-b<div id="harness-view-bar"[^>]*><span>You are in the Helper's harness for <b>repo-b<\/b><\/span><a href="\/__harness\/helper\/repo-b\/leave"/)
  // Each copy's folders and profile are its own; the plugin's folder is the harness's, to go through and not to list.
  for (const key of ['repo-a', 'repo-b']) {
    for (const d of ['', 'home', 'dsh', 'state']) assert.equal(fs.statSync(path.join(agents, key, d)).mode & 0o777, 0o700, `${key}/${d}`)
    assert.match(fs.readFileSync(path.join(agents, key, 'dsh', 'profiles', 'web', 'cordis.patch.yml'), 'utf8'), new RegExp(`stateDir: "${path.join(agents, key, 'state').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  }
  assert.equal(fs.statSync(agents).mode & 0o777, 0o711)
  if (root) {
    // Where the gate is root (a container, as in production) each copy is another Linux user, and the kernel
    // keeps one out of the other's files: its token, its sessions, the list of the copies.
    assert.deepEqual([a.json.uid, b.json.uid], [189001, 189002])
    assert.deepEqual([fs.statSync(agents).uid, fs.statSync(path.join(agents, 'repo-a')).uid, fs.statSync(path.join(agents, 'repo-b')).uid], [0, 189001, 189002])
    const token = path.join(agents, 'repo-b', 'state', 'token')
    fs.writeFileSync(token, 'the token of repo-b', { mode: 0o600 })
    fs.chownSync(token, 189002, 189002)
    const reads = async (view, file) => (await ask(ADMIN, 'GET', `/read?${encodeURIComponent(file)}`, { view })).json
    assert.deepEqual(await reads('helper:repo-b', token), { read: 'the token of repo-b' })
    assert.deepEqual(await reads('helper:repo-a', token), { refused: 'EACCES' })
    assert.deepEqual(await reads('helper:repo-a', path.join(agents, 'repo-b')), { refused: 'EACCES' })
    assert.deepEqual(await reads('helper:repo-a', path.join(agents, 'repo-b', 'dsh', 'profiles', 'web', 'cordis.patch.yml')), { refused: 'EACCES' })
    assert.deepEqual(await reads('helper:repo-a', agents), { refused: 'EACCES' })
    assert.equal((await reads('helper:repo-a', path.join(agents, 'repo-a'))).read.split(',').sort().join(','), 'dsh,home,state')
  }

  // A cookie that names no copy of this plugin is ended, and the admin's own dsh answers; a member's is left alone.
  const ended = ['harness_view=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0']
  for (const view of ['helper:nobody', 'helper', 'helper:repo-a:x']) {
    const own = await ask(ADMIN, 'GET', '/api/who', { view })
    assert.deepEqual([own.json.as, own.json.copy, own.headers['set-cookie']], ['alice', null, ended], view)
    const nav = await ask(ADMIN, 'GET', '/page?x=1', { view, headers: { accept: 'text/html' } })
    assert.deepEqual([nav.status, nav.headers.location, nav.headers['set-cookie']], [302, '/page?x=1', ended], view)
  }
  const member = await ask(MEMBER, 'GET', '/api/who', { view: 'helper:repo-a' })
  assert.deepEqual([member.json.as, member.headers['set-cookie']], ['bob', undefined])
  assert.equal((await ask(ADMIN, 'GET', '/api/who')).json.as, 'alice')
  const leave = await ask(ADMIN, 'GET', '/__harness/helper/repo-a/leave', { view: 'helper:repo-a' })
  assert.deepEqual([leave.status, leave.headers.location, leave.headers['set-cookie']], [302, '/', ended])

  // Removed: its program ends and it is forgotten; its folder stays, the other copy runs on, and the browser that was on it is back on the admin's own.
  const removed = await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'remove', key: 'repo-a' } })
  assert.equal(removed.status, 200, removed.text)
  assert.deepEqual(removed.json.copies.map((c) => [c.key, c.running]), [['repo-b', true]])
  await until(() => /agent helper:repo-a: its dsh exited/.test(output), 'the removed copy to end')
  assert.ok(fs.existsSync(path.join(agents, 'repo-a', 'dsh', 'profiles', 'web', 'package.json')))
  const after = await ask(ADMIN, 'GET', '/api/who', { view: 'helper:repo-a' })
  assert.deepEqual([after.json.as, after.headers['set-cookie']], ['alice', ended])
  assert.equal((await ask(ADMIN, 'POST', '/__harness/helper/repo-a/open')).status, 404)
  assert.equal((await ask(ADMIN, 'GET', '/api/who', { view: 'helper:repo-b' })).json.copy, 'repo-b')
  assert.doesNotMatch(output, /agent helper:repo-b: its dsh exited/)
  const audit = (await ask(ADMIN, 'GET', '/__harness/api/audit')).text
  for (const line of [/Added the repository repo-a to the Helper/, /Added the repository repo-b to the Helper/, /Opened the Helper of the repository repo-a/, /Opened the Helper of the repository repo-b/, /Removed the repository repo-a from the Helper: its folder is kept/]) assert.match(audit, line)
  assert.equal(audit.match(/Added the repository/g).length, 2)

  // The gate stops: every copy ends first. Started again, it knows the same copy at the same port and user,
  // and the name that was removed finds its folder and its user when it is added again.
  child.kill('SIGTERM')
  await gone()
  assert.match(output, /agent helper:repo-b: its dsh exited/)
  output = ''
  await start()
  assert.deepEqual((await ask(ADMIN, 'GET', '/__harness/api/helper')).json.copies.map((c) => [c.key, c.port, c.uid, c.running]), [['repo-b', port + 1, 189002, false]])
  const back = await ask(ADMIN, 'POST', '/__harness/api/helper', { body: { action: 'add', key: 'repo-a' } })
  assert.deepEqual(back.json.copies.map((c) => [c.key, c.port, c.uid]), [['repo-b', port + 1, 189002], ['repo-a', port, 189001]])
  assert.equal((await ask(ADMIN, 'POST', '/__harness/helper/repo-a/open')).status, 302)
  const again = await shownAs('helper:repo-a')
  assert.deepEqual([again.json.copy, again.json.port, again.json.state], ['repo-a', port, path.join(agents, 'repo-a', 'state')])
  if (root) assert.equal(again.json.uid, 189001)
  assert.notEqual((await ask(ADMIN, 'GET', '/orchestrator/api/state', { view: 'helper:repo-a' })).json.key, apiA.json.key, 'a key per start')

  // The approval withdrawn: every copy is stopped at once, and the copies are kept for the next approval.
  await ask(ADMIN, 'POST', '/__harness/helper/repo-b/open')
  await shownAs('helper:repo-b')
  const off = await ask(ADMIN, 'POST', '/__harness/api/plugins', { body: { action: 'withdraw-gate', id: 'helper' } })
  assert.equal(off.status, 200, off.text)
  assert.equal((await ask(ADMIN, 'GET', '/api/who', { view: 'helper:repo-b' })).json.as, 'alice')
  await until(() => /agent helper:repo-a: its dsh exited/.test(output) && /agent helper:repo-b: its dsh exited/.test(output), 'every copy to end')
  assert.equal(kept().copies.helper.list.length, 2)
  assert.doesNotMatch(output, /standin0token/)
})
