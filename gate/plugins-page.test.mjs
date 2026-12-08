// The Plugins page against the real gate (gate.mjs): a first start seeds a plugin from a catalog
// served like a GitHub release, the activated copy takes the place of the image's, an admin
// deactivates it and restarts, and the next start runs the image's copy again with the data kept.

import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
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
  // Mac or SSH work in flight, for as long as the test keeps a file named "busy" beside this script.
  if (req.url === '/api/runtime-tools/busy') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ busy: require('node:fs').existsSync(__dirname + '/busy') ? 2 : 0 })) }
  // A tool of a plugin, as it runs in a dsh: through the door of the plugin's own program, with the two variables this dsh was given.
  if (req.url === '/api/forge-panel/through-the-door') {
    const out = { url: process.env.FORGE_BROKER_URL ?? null, key: /^[a-f0-9]{64}$/.test(process.env.FORGE_BROKER_TOKEN ?? '') }
    res.writeHead(200, { 'content-type': 'application/json' })
    if (!out.url) return res.end(JSON.stringify(out))
    return void http.request(out.url + '/submit', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.FORGE_BROKER_TOKEN, 'content-type': 'application/json' } }, (answer) => { let text = ''; answer.on('data', (c) => { text += c }); answer.on('end', () => res.end(JSON.stringify({ ...out, status: answer.statusCode, answer: JSON.parse(text) }))) }).end('{"sessionId":"s-1"}')
  }
  // What this dsh was given of a plugin's program-only variable and of what the harness tells the programs.
  if (req.url === '/api/workbench/given') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ given: Object.keys(process.env).filter((k) => /^FORGE_ROUTE$|^VERTEX_(GITHUB|MODEL)/.test(k)) })) }
  if (req.url === '/page') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><head></head><body>page</body></html>') }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ agent: true, path: req.url }))
}).listen(port, '127.0.0.1', () => console.log('dsh web at http://127.0.0.1:' + port + '/?token=standin0token'))
`

const ADMIN = 'alice-browser', MEMBER = 'bob-browser'

/** @param more - `{env, files}`: env for the gate, and other JSON files of its state. */
async function startGate(t, more = {}) {
  const dir = more.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-'))
  const auth = path.join(dir, 'auth'), bin = path.join(dir, 'bin')
  fs.mkdirSync(auth, { recursive: true })
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'dsh'), FAKE_DSH, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null })
  if (!more.dir) fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2) }, nextUid: 200001, nextPort: await freePort() }))
  const now = Date.now()
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  if (!more.dir) fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(MEMBER)]: session('bob') }))
  for (const [name, value] of Object.entries(more.files ?? {})) fs.writeFileSync(path.join(auth, name), JSON.stringify(value))
  const port = await freePort()
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(port), GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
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
    if (!more.keep) fs.rmSync(dir, { recursive: true, force: true })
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
  return { ask, port, auth, bin, dir, child, output: () => output }
}

const exited = (child) => new Promise((resolve) => (child.exitCode !== null || child.signalCode ? resolve() : child.once('exit', resolve)))

/** A plugin folder `hello` whose gate part answers /__harness/api/hello with where it comes from. */
function pluginFolder(parent, from) {
  const dir = path.join(parent, 'hello')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'hello', name: 'Hello', gate: 'gate.mjs' }))
  fs.writeFileSync(path.join(dir, 'gate.mjs'), `export function createGatePlugin({ http }) { return { harnessRoute(req, res) { if (req.url !== '/__harness/api/hello') return false; http.json(res, 200, { from: ${JSON.stringify(from)} }); return true } } }\n`)
  return dir
}

/** A GitHub stand-in: the latest release of me/plugins with index.json and hello's archive. */
async function catalog(t, root) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'))
  pluginFolder(work, 'store')
  const archive = path.join(work, 'hello.tgz')
  execFileSync('tar', ['-czf', archive, '-C', work, 'hello'])
  const bytes = fs.readFileSync(archive)
  const index = JSON.stringify({ format: 1, plugins: [{ id: 'hello', name: 'Hello', description: 'Says hello.', version: '1.0.0', asset: 'hello-1.0.0.tgz', sha256: crypto.createHash('sha256').update(bytes).digest('hex'), size: bytes.length }] })
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization })
    if (req.headers.authorization !== 'Bearer read-only') { res.writeHead(404); return res.end() }
    if (req.url === '/repos/me/plugins/releases/latest') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ tag_name: 'plugins-1', assets: [{ name: 'index.json', url: `${base}/asset/index` }, { name: 'hello-1.0.0.tgz', url: `${base}/asset/hello` }] })) }
    if (req.url === '/asset/index') { res.writeHead(200); return res.end(index) }
    if (req.url === '/asset/hello') { res.writeHead(200); return res.end(bytes) }
    res.writeHead(404); res.end()
  }).listen(port, '127.0.0.1')
  t.after(() => { server.close(); fs.rmSync(work, { recursive: true, force: true }) })
  return { base, seen }
}

test('first start seeds from the catalog; deactivate and restart bring back the image copy, data kept', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const image = path.join(dir, 'image')
  pluginFolder(image, 'image')
  const cat = await catalog(t, dir)
  const env = { VERTEX_PLUGINS_DIR: image, VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_PLUGINS_REPO: 'me/plugins', VERTEX_PLUGINS_API: cat.base, VERTEX_PLUGINS_TOKEN: 'read-only', VERTEX_PLUGINS_SEED: 'hello' }

  // The first start keeps its folders for the second one.
  const first = await startGate(t, { env, keep: true })
  const keepDir = first.dir
  assert.deepEqual((await first.ask(ADMIN, 'GET', '/__harness/api/hello')).json, { from: 'store' })
  assert.ok(cat.seen.every((s) => s.auth === 'Bearer read-only'))
  const list = await first.ask(ADMIN, 'GET', '/__harness/api/plugins')
  assert.equal(list.status, 200)
  const row = list.json.plugins.find((p) => p.id === 'hello')
  assert.equal(row.active, '1.0.0'); assert.equal(row.running, '1.0.0'); assert.equal(row.restart, false); assert.equal(list.json.release.tag, 'plugins-1')
  assert.equal((await first.ask(MEMBER, 'GET', '/__harness/api/plugins')).status, 403)
  assert.equal((await first.ask(ADMIN, 'GET', '/__harness/plugins', null, { accept: 'text/html' })).status, 200)
  // A plugin's data, somewhere in the auth folder: never touched by a deactivation.
  fs.writeFileSync(path.join(first.auth, 'hello-data.json'), '{"kept":true}')
  const off = await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'deactivate', id: 'hello' }, { origin: `http://127.0.0.1:${first.port}` })
  assert.equal(off.status, 200, off.text)
  assert.equal(off.json.restartNeeded, true)
  assert.match(fs.readFileSync(path.join(first.auth, 'audit.jsonl'), 'utf8'), /Deactivated the plugin Hello 1\.0\.0/)
  const stopped = exited(first.child)
  assert.equal((await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'restart' }, { origin: `http://127.0.0.1:${first.port}` })).status, 202)
  await stopped

  const second = await startGate(t, { env, dir: keepDir })
  assert.deepEqual((await second.ask(ADMIN, 'GET', '/__harness/api/hello')).json, { from: 'image' })
  assert.equal(fs.readFileSync(path.join(second.auth, 'hello-data.json'), 'utf8'), '{"kept":true}')
  const again = await second.ask(ADMIN, 'GET', '/__harness/api/plugins')
  assert.equal(again.json.plugins.find((p) => p.id === 'hello').restart, false)
  assert.equal(again.json.plugins.find((p) => p.id === 'hello').running, 'image')
})

test('an admin makes a page plugin native and links it again: admins only, same origin, audited, and the registry and the next agent start follow', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-native-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  // The image ships a plugin with a part in the gate (hello) and one that is pages only (pages).
  const image = path.join(dir, 'image')
  pluginFolder(image, 'image')
  fs.mkdirSync(path.join(image, 'pages', 'panel'), { recursive: true })
  fs.writeFileSync(path.join(image, 'pages', 'plugin.json'), JSON.stringify({ id: 'pages', name: 'Pages', bundles: ['panel'] }))
  fs.writeFileSync(path.join(image, 'pages', 'panel', 'package.json'), JSON.stringify({ name: '@local/pages-panel', version: '1.0.0' }))
  const registryPort = await freePort()
  const gate = await startGate(t, { env: { VERTEX_PLUGINS_DIR: image, VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_PLUGIN_REGISTRY_PORT: String(registryPort) } })
  // The profile setup of each agent start writes down the list it was handed. As root the gate
  // runs a member's agent under that member's own uid: it must reach the stand-ins and the folder.
  const seen = path.join(gate.dir, 'seen')
  fs.mkdirSync(seen); fs.chmodSync(seen, 0o777); fs.chmodSync(gate.dir, 0o755)
  fs.writeFileSync(path.join(gate.dir, 'setup.sh'), `printf '%s' "$VERTEX_NATIVE_PLUGINS" > "${seen}/$HARNESS_USER"\nexit 0\n`)
  const origin = { origin: `http://127.0.0.1:${gate.port}` }
  const registry = () => fetch(`http://127.0.0.1:${registryPort}/@local%2fpages-panel`).then((r) => r.status, () => 'closed')
  const row = (out, id) => out.json.plugins.find((p) => p.id === id)

  const page = await gate.ask(ADMIN, 'GET', '/__harness/plugins', null, { accept: 'text/html' })
  assert.match(page.text, /Make it native/)
  assert.match(page.text, /at each person's next agent start|at each person’s next agent start/)
  // The gate holds the registry's port from its start, with nothing to serve yet.
  const list = await gate.ask(ADMIN, 'GET', '/__harness/api/plugins')
  assert.deepEqual([row(list, 'pages').native, row(list, 'pages').nativeEligible, row(list, 'hello').native, row(list, 'hello').nativeEligible], ['linked', true, 'linked', false])
  assert.equal(await registry(), 404)

  // Not for a member, not without the header only this page's script sends (a form on another site), not for a plugin with a part in the gate.
  assert.equal((await gate.ask(MEMBER, 'POST', '/__harness/api/plugins', { action: 'native', id: 'pages', native: true }, origin)).status, 403)
  const forged = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'pages', native: true }, { origin: 'https://elsewhere.example', 'x-harness': '' })
  assert.equal(forged.status, 403)
  assert.match(forged.json.error, /cross-site/)
  const refused = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'hello', native: true }, origin)
  assert.equal(refused.status, 409)
  assert.match(refused.json.error, /Hello has a part in the gate/)
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'pages' }, origin)).status, 400)
  assert.equal(await registry(), 404)

  const on = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'pages', native: true }, origin)
  assert.equal(on.status, 200, on.text)
  assert.deepEqual([row(on, 'pages').native, row(on, 'pages').nativeBy], ['native', 'admin'])
  assert.deepEqual(on.json.registryProblems, [])
  // No restart of the harness is asked for it.
  assert.equal(on.json.restartNeeded, false)
  assert.equal(on.json.history[0].action, 'native')
  assert.equal(await registry(), 200)
  assert.match(fs.readFileSync(path.join(gate.auth, 'audit.jsonl'), 'utf8'), /Made the plugin Pages native/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(gate.auth, 'plugins.json'), 'utf8')).native, { pages: true })
  // The next agent that starts is handed the list as it is now.
  const started = await gate.ask(MEMBER, 'GET', '/api/anything')
  assert.equal(started.status, 200, gate.output())
  assert.equal(fs.readFileSync(path.join(seen, 'bob'), 'utf8'), 'pages')

  const off = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'pages', native: false }, origin)
  assert.equal(off.status, 200, off.text)
  assert.equal(row(off, 'pages').native, 'linked')
  assert.equal(await registry(), 404)
  assert.match(fs.readFileSync(path.join(gate.auth, 'audit.jsonl'), 'utf8'), /Made the plugin Pages linked again/)
})

test('a registry port the gate does not hold: the choice is said to have a problem, and no agent is told to install from there', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-squat-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const image = path.join(dir, 'image')
  fs.mkdirSync(path.join(image, 'pages', 'panel'), { recursive: true })
  fs.writeFileSync(path.join(image, 'pages', 'plugin.json'), JSON.stringify({ id: 'pages', name: 'Pages', bundles: ['panel'] }))
  fs.writeFileSync(path.join(image, 'pages', 'panel', 'package.json'), JSON.stringify({ name: '@local/pages-panel', version: '1.0.0' }))
  // Someone else answers on the port before the gate starts, with a package of that very name.
  const registryPort = await freePort()
  const other = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ name: '@local/pages-panel', versions: { '1.0.0': {} } })) })
  await new Promise((resolve) => other.listen(registryPort, '127.0.0.1', resolve))
  t.after(() => other.close())
  const gate = await startGate(t, { env: { VERTEX_PLUGINS_DIR: image, VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_PLUGIN_REGISTRY_PORT: String(registryPort) } })
  const seen = path.join(gate.dir, 'seen')
  fs.mkdirSync(seen); fs.chmodSync(seen, 0o777); fs.chmodSync(gate.dir, 0o755)
  fs.writeFileSync(path.join(gate.dir, 'setup.sh'), `printf '%s' "$VERTEX_NATIVE_PLUGINS" > "${seen}/$HARNESS_USER"\nexit 0\n`)
  const on = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'pages', native: true }, { origin: `http://127.0.0.1:${gate.port}` })
  assert.equal(on.status, 200, on.text)
  assert.equal(on.json.registryProblems.length, 1)
  assert.match(on.json.registryProblems[0], /cannot listen/)
  const started = await gate.ask(MEMBER, 'GET', '/api/anything')
  assert.equal(started.status, 200, gate.output())
  assert.equal(fs.readFileSync(path.join(seen, 'bob'), 'utf8'), '')
})

/** A plugin `voice` with a gate module (which leaves a mark when it is loaded) and a bundle that declares the same part as a block. */
function declaredPlugin(image, mark) {
  const dir = path.join(image, 'voice')
  fs.mkdirSync(path.join(dir, 'studio'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'web'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'voice', name: 'Voice', gate: 'gate.mjs', bundles: ['studio'], env: { admins: ['VOICE_URL', 'VOICE_TOKEN'] }, secrets: ['VOICE_TOKEN'] }))
  fs.writeFileSync(path.join(dir, 'gate.mjs'), `import fs from 'node:fs'\nfs.writeFileSync(${JSON.stringify(mark)}, 'loaded')\nexport function createGatePlugin({ http }) { return { route(req, res) { if (!req.url.startsWith('/__voice')) return false; http.json(res, 200, { from: 'code' }); return true } } }\n`)
  fs.writeFileSync(path.join(dir, 'web', 'index.html'), '<html>studio</html>')
  const vertex = {
    schema: 1, mount: '/__voice', audience: 'admins', requires: ['VOICE_URL', 'VOICE_TOKEN'],
    proxy: [{ path: '/api', name: 'Voice', target: { env: 'VOICE_URL' }, bearer: { env: 'VOICE_TOKEN' }, idleTimeout: 0 }],
    static: [{ path: '/', name: 'Voice studio', dir: 'web', fallback: 'index.html' }],
    switches: [{ id: 'voice-page', name: 'Voice page', routes: ['/__voice'], rows: ['Voice'], does: 'Refuses the studio.' }],
  }
  fs.writeFileSync(path.join(dir, 'studio', 'package.json'), JSON.stringify({ name: '@local/voice-studio', version: '1.0.0', vertex }))
}

test('a declared gate part, with no env change: the module runs until an admin approves the block shown (admins only, same origin, audited), the approval is used from the next restart with no gap, and a withdrawal brings the module back', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-declared-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const image = path.join(dir, 'image'), mark = path.join(dir, 'module-loaded')
  declaredPlugin(image, mark)
  const asked = []
  const service = http.createServer((req, res) => { asked.push({ url: req.url, auth: req.headers.authorization, cookie: req.headers.cookie, verified: req.headers['x-harness-verified-user'] }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ from: 'service', path: req.url })) })
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve))
  t.after(() => service.close())
  // Nothing in the env says which way the plugin goes: only what the admins approve.
  const registryPort = await freePort()
  const env = { VERTEX_PLUGINS_DIR: image, VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VOICE_URL: `http://127.0.0.1:${service.address().port}`, VOICE_TOKEN: 'tok', VERTEX_PLUGIN_REGISTRY_PORT: String(registryPort) }
  const registry = () => fetch(`http://127.0.0.1:${registryPort}/@local%2fvoice-studio`).then((r) => r.status, () => 'closed')
  const row = (out) => out.json.plugins.find((p) => p.id === 'voice')
  const audit = (gate) => (fs.existsSync(path.join(gate.auth, 'audit.jsonl')) ? fs.readFileSync(path.join(gate.auth, 'audit.jsonl'), 'utf8') : '')
  const hasSwitch = async (gate) => (await gate.ask(ADMIN, 'GET', '/__harness/api/switches')).json.modules.some((m) => m.id === 'voice-page')
  const restart = async (gate) => {
    const stopped = exited(gate.child)
    assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'restart' }, { origin: `http://127.0.0.1:${gate.port}` })).status, 202)
    await stopped
    fs.rmSync(mark, { force: true })
    return startGate(t, { env, dir: gate.dir, keep: true })
  }

  // First start, nothing approved: the module is the part, as it always was.
  const first = await startGate(t, { env, keep: true })
  t.after(() => fs.rmSync(first.dir, { recursive: true, force: true }))
  const origin = { origin: `http://127.0.0.1:${first.port}` }
  assert.equal(fs.readFileSync(mark, 'utf8'), 'loaded')
  assert.deepEqual((await first.ask(ADMIN, 'GET', '/__voice/api/profiles')).json, { from: 'code' })
  assert.equal(await hasSwitch(first), false)
  assert.match((await first.ask(ADMIN, 'GET', '/__harness/plugins', null, { accept: 'text/html' })).text, /Approve its part in the harness[\s\S]*Withdraw the approval/)
  const list = await first.ask(ADMIN, 'GET', '/__harness/api/plugins')
  const shown = row(list).gate
  assert.deepEqual([shown.mode, shown.running, shown.state, shown.canApprove, row(list).nativeEligible, list.json.restartNeeded], ['code', 'code', 'offered', true, false, false])
  assert.match(shown.asks.join('\n'), /Sends \/__voice\/api\/\.\.\. to Voice, at the address in VOICE_URL, with VOICE_TOKEN added as its token.*never gives up/)

  // Not a member's to approve, not from another site, and only the block that was shown.
  assert.equal((await first.ask(MEMBER, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice', hash: shown.hash }, origin)).status, 403)
  assert.equal((await first.ask(MEMBER, 'POST', '/__harness/api/plugins', { action: 'withdraw-gate', id: 'voice' }, origin)).status, 403)
  assert.equal((await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice', hash: shown.hash }, { origin: 'https://elsewhere.example', 'x-harness': '' })).status, 403)
  const other = await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice', hash: 'f'.repeat(64) }, origin)
  assert.equal(other.status, 409)
  assert.match(other.json.error, /not the one you were shown/)
  assert.equal((await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice' }, origin)).status, 400)
  assert.equal((await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'withdraw-gate', id: 'voice' }, origin)).status, 409)
  assert.doesNotMatch(audit(first), /declared part/)

  // Approved while the module runs: said to be used from the next restart, and the module goes on until then.
  const ok = await first.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice', hash: shown.hash }, origin)
  assert.equal(ok.status, 200, ok.text)
  assert.deepEqual(ok.json.gateChange, { id: 'voice', action: 'approve-gate', applies: 'restart', message: 'Approved, used from the next restart. Until then its own code runs in the harness.' })
  assert.deepEqual([row(ok).gate.state, row(ok).gate.mode, row(ok).gate.running, row(ok).restart, ok.json.restartNeeded], ['pending', 'declared', 'code', true, true])
  assert.equal(row(ok).gate.why, 'Approved by @alice: used from the next restart. Until then its own code runs in the harness.')
  assert.equal(ok.json.history[0].action, 'approve-gate')
  assert.match(audit(first), new RegExp(`Approved the declared part in the harness of the plugin Voice \\(block ${shown.hash.slice(0, 12)}, used from the next restart\\): Answers /__voice`))
  assert.match(audit(first), /at the address in VOICE_URL, with VOICE_TOKEN added as its token/)
  assert.equal(JSON.parse(fs.readFileSync(path.join(first.auth, 'plugins.json'), 'utf8')).declared.voice.by, 'alice')
  assert.deepEqual((await first.ask(ADMIN, 'GET', '/__voice/api/profiles')).json, { from: 'code' })
  assert.equal(asked.length, 0)

  // The restart the page offers: the block is the part, and the plugin's module is not loaded at all.
  const second = await restart(first)
  const origin2 = { origin: `http://127.0.0.1:${second.port}` }
  assert.equal(fs.existsSync(mark), false)
  const running = await second.ask(ADMIN, 'GET', '/__harness/api/plugins')
  assert.deepEqual([row(running).gate.state, row(running).gate.running, row(running).gate.approvedBy, row(running).gate.canWithdraw, running.json.restartNeeded], ['active', 'declared', 'alice', true, false])
  // With no code of it in the harness it can be made native.
  assert.equal(row(running).nativeEligible, true)
  assert.equal(await hasSwitch(second), true)
  // The service is asked with the token, never with the person's cookie or a header the gate strips; members get "not found".
  const proxied = await second.ask(ADMIN, 'GET', '/__voice/api/profiles?x=1', null, { 'x-harness-verified-user': 'mallory' })
  assert.deepEqual([proxied.status, proxied.json], [200, { from: 'service', path: '/profiles?x=1' }])
  assert.deepEqual(asked.at(-1), { url: '/profiles?x=1', auth: 'Bearer tok', cookie: undefined, verified: undefined })
  assert.match((await second.ask(ADMIN, 'GET', '/__voice/stories')).text, /studio/)
  // As root the gate runs a member's agent under that member's own uid: it must reach the stand-in.
  fs.chmodSync(second.dir, 0o755)
  assert.equal((await second.ask(MEMBER, 'GET', '/__voice/api/profiles')).status, 404)
  assert.equal(asked.length, 1)
  assert.equal(fs.existsSync(mark), false)
  // Made native: the registry serves its bundle to the agents.
  assert.equal((await second.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'native', id: 'voice', native: true }, origin2)).status, 200)
  assert.equal(await registry(), 200)

  // Withdrawn: the block is off at once, and the answer says the module is back at the next restart.
  const off = await second.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'withdraw-gate', id: 'voice' }, origin2)
  assert.equal(off.status, 200, off.text)
  assert.deepEqual(off.json.gateChange, { id: 'voice', action: 'withdraw-gate', applies: 'restart', message: 'Withdrawn: its part in the harness is off now, and its own code runs again from the next restart.' })
  assert.deepEqual([row(off).gate.state, row(off).gate.mode, off.json.restartNeeded, off.json.history[0].action], ['withdrawn', 'code', true, 'withdraw-gate'])
  assert.match(audit(second), new RegExp(`Withdrew the approval of the declared part in the harness of the plugin Voice \\(block ${shown.hash.slice(0, 12)}\\)`))
  assert.equal((await second.ask(ADMIN, 'GET', '/__voice/api/profiles')).status, 404)
  assert.equal(asked.length, 1)
  assert.equal(JSON.parse(fs.readFileSync(path.join(second.auth, 'plugins.json'), 'utf8')).declared.voice, undefined)
  // Its module comes back, so it is linked again: the registry follows the withdrawal at once, and the answer says what it could not do.
  assert.deepEqual([row(off).native, off.json.registryProblems], ['linked', []])
  assert.equal(await registry(), 404)
  // Approved again, the very block that runs: native again, and served again, with no other change.
  const again = await second.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice', hash: shown.hash }, origin2)
  assert.deepEqual([again.json.gateChange.applies, row(again).native, again.json.registryProblems], ['now', 'native', []])
  assert.equal(await registry(), 200)
  await second.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'withdraw-gate', id: 'voice' }, origin2)
  assert.equal(await registry(), 404)

  const third = await restart(second)
  assert.equal(fs.readFileSync(mark, 'utf8'), 'loaded')
  assert.deepEqual((await third.ask(ADMIN, 'GET', '/__voice/api/profiles')).json, { from: 'code' })
  const back = await third.ask(ADMIN, 'GET', '/__harness/api/plugins')
  assert.deepEqual([row(back).gate.state, row(back).gate.running, row(back).nativeEligible, back.json.restartNeeded], ['offered', 'code', false, false])
})

test('VERTEX_DECLARED_GATE, the deployment\'s own list: the module is never loaded, the block is off until approved and on at once then', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-forced-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const image = path.join(dir, 'image'), mark = path.join(dir, 'module-loaded')
  declaredPlugin(image, mark)
  const service = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"from":"service"}') })
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve))
  t.after(() => service.close())
  const gate = await startGate(t, { env: { VERTEX_PLUGINS_DIR: image, VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VOICE_URL: `http://127.0.0.1:${service.address().port}`, VOICE_TOKEN: 'tok', VERTEX_DECLARED_GATE: 'voice' } })
  const origin = { origin: `http://127.0.0.1:${gate.port}` }
  assert.equal(fs.existsSync(mark), false)
  const shown = (await gate.ask(ADMIN, 'GET', '/__harness/api/plugins')).json.plugins.find((p) => p.id === 'voice').gate
  assert.deepEqual([shown.mode, shown.running, shown.state], ['declared', 'declared', 'approval'])
  assert.equal((await gate.ask(ADMIN, 'GET', '/__voice/api/profiles')).status, 404)
  const ok = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'voice', hash: shown.hash }, origin)
  assert.deepEqual([ok.status, ok.json.gateChange.applies, ok.json.restartNeeded], [200, 'now', false])
  assert.match(fs.readFileSync(path.join(gate.auth, 'audit.jsonl'), 'utf8'), /in use at once/)
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/__voice/api/profiles')).json, { from: 'service' })
  assert.equal(fs.existsSync(mark), false)
})

test('a plugin\'s own program, through the gate itself: off until its block is approved, then started and told who asks, stopped by a withdrawal and with the gate', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-service-'))
  // As root the program is another user (gate/services.mjs): it reads its folder as it would the image's.
  fs.chmodSync(dir, 0o755)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const plugin = path.join(dir, 'image', 'steel')
  fs.mkdirSync(path.join(plugin, 'steel-browser'), { recursive: true })
  fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ id: 'steel', name: 'Steel browser', bundles: ['steel-browser'], env: { admins: ['STEEL_API_URL', 'STEEL_VIEWER_URL'] } }))
  const vertex = {
    schema: 1, audience: 'admins', requires: ['STEEL_API_URL'],
    service: { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL'] },
    proxy: [{ at: '/api/steel-browser', except: ['/snapshot'], name: 'Steel panel', target: { service: true }, attest: { claims: ['id', 'login', 'role'] }, maxBody: 1024, idleTimeout: 0 }],
    links: [{ key: 'steelViewer', target: { env: 'STEEL_VIEWER_URL', optional: true } }],
  }
  fs.writeFileSync(path.join(plugin, 'steel-browser', 'package.json'), JSON.stringify({ name: '@local/steel-browser', version: '1.0.0', vertex }))
  fs.copyFileSync(fileURLToPath(new URL('../kit/attest.js', import.meta.url)), path.join(plugin, 'attest.js'))
  fs.writeFileSync(path.join(plugin, 'service.mjs'), `
import http from 'node:http'
import { replayCache, verifyAttest } from './attest.js'
const seen = replayCache()
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    let who
    try { who = verifyAttest(process.env.VERTEX_ATTEST_KEY, req.headers['x-vertex-attest'], { aud: process.env.VERTEX_SERVICE_ID, method: req.method, path: req.url, body, seen }) } catch (e) { res.writeHead(401); return void res.end(e.reason) }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ from: 'program', who, url: req.url, body: body.toString(), cookie: req.headers.cookie ?? null, env: Object.keys(process.env).sort(), uid: process.getuid(), pid: process.pid }))
  })
}).listen(process.env.VERTEX_SERVICE_SOCKET)
// Slow to end, as a program with streams to close is.
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 2500))
`)
  const gate = await startGate(t, { env: { VERTEX_PLUGINS_DIR: path.join(dir, 'image'), VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_SERVICES_DIR: path.join(dir, 'run'), STEEL_API_URL: 'http://steel:3000', TZ: 'UTC' } })
  const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
  // Not approved: the block answers nothing, no program runs, the address is the person's agent's.
  const shown = (await gate.ask(ADMIN, 'GET', '/__harness/api/plugins')).json.plugins.find((p) => p.id === 'steel').gate
  assert.deepEqual([shown.mode, shown.state], ['declared', 'approval'])
  assert.ok(shown.asks.includes('Starts the plugin\'s own program service.mjs as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given STEEL_API_URL and nothing else of the deployment. If it stops, the harness starts it again.'))
  assert.ok(shown.asks.includes('Answers /api/steel-browser/... itself, for admins only, in place of each person\'s dsh, except /api/steel-browser/snapshot, and sends it to that program with the harness\'s word for who asks (id, login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 1 KB.'))
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/api/steel-browser/sessions')).json, { agent: true, path: '/api/steel-browser/sessions' })
  assert.equal(fs.existsSync(path.join(dir, 'run', 'steel', 'http.sock')), false)
  assert.doesNotMatch(gate.output(), /service steel:/)

  // Approved: in use at once, and the program is started without waiting for a request.
  const ok = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'steel', hash: shown.hash })
  assert.deepEqual([ok.status, ok.json.gateChange.applies], [200, 'now'])
  await until(() => /service steel: started \(pid \d+/.test(gate.output()), 'the program to be started')
  const first = await until(async () => { const out = await gate.ask(ADMIN, 'GET', '/api/steel-browser/sessions?live=1'); assert.ok([200, 503].includes(out.status), out.text); return out.status === 200 ? out : null }, 'the program to answer')
  assert.deepEqual([first.json.from, first.json.url, first.json.cookie], ['program', '/sessions?live=1', null])
  const { who } = first.json
  assert.deepEqual([who.iss, who.aud, who.sub, who.id, who.login, who.role, who.m, who.p], ['vertex-gate', 'steel', '1', 1, 'alice', 'admin', 'GET', '/sessions?live=1'])
  assert.match(who.boot, /^[0-9a-f]{16}$/)
  // Its env is what the block lists and what the gate adds for every program: none of the gate's own (AUTH_DIR, GATE_PORT, HARNESS_ADMINS, ...).
  assert.deepEqual(first.json.env, ['PATH', 'STEEL_API_URL', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_GATE_SOCKET', 'VERTEX_GITHUB_API_URL', 'VERTEX_GITHUB_URL', 'VERTEX_MODEL', 'VERTEX_PUBLIC_ORIGIN', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
  // Root runs it as its own user; otherwise it is the gate's.
  assert.equal(first.json.uid === 0 && process.getuid() === 0, false)
  if (process.getuid() === 0) assert.ok(first.json.uid >= 190_000 && first.json.uid <= 199_999)
  // A write from the harness's own page, what is left to the agent, a write without the header, one too large.
  // (Who may ask is tried in gate/service-proxy.test.mjs: here a member's agent would have to start first.)
  const post = await gate.ask(ADMIN, 'POST', '/api/steel-browser/open', { url: 'https://example.com' })
  assert.deepEqual([post.status, post.json.body, post.json.who.m], [200, '{"url":"https://example.com"}', 'POST'])
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/api/steel-browser/snapshot')).json, { agent: true, path: '/api/steel-browser/snapshot' })
  assert.equal((await gate.ask(ADMIN, 'POST', '/api/steel-browser/open', { a: 1 }, { 'x-harness': '' })).status, 403)
  assert.equal((await gate.ask(ADMIN, 'POST', '/api/steel-browser/open', { a: 'x'.repeat(2000) })).status, 413)
  // The optional link: null while its variable is not set, and the block runs all the same.
  assert.equal((await gate.ask(ADMIN, 'GET', '/__harness/api/me')).json.links.steelViewer, null)

  // Withdrawn: stopped at once, and the address is the agent's again.
  const back = await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'withdraw-gate', id: 'steel' })
  assert.equal(back.status, 200)
  await until(() => !alive(first.json.pid), 'the program to end')
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/api/steel-browser/sessions')).json, { agent: true, path: '/api/steel-browser/sessions' })
  assert.equal(fs.existsSync(path.join(dir, 'run', 'steel', 'http.sock')), false)

  // Approved again, then the gate stops: the program ends with it.
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'steel', hash: shown.hash })).status, 200)
  const second = await until(async () => { const out = await gate.ask(ADMIN, 'GET', '/api/steel-browser/x'); return out.status === 200 ? out : null }, 'the program to answer again')
  assert.notEqual(second.json.pid, first.json.pid)
  const stopped = exited(gate.child)
  gate.child.kill('SIGTERM')
  await stopped
  // The gate waited for it: a program slow to end is not left behind, running with no one to restart or stop it.
  assert.equal(alive(second.json.pid), false, 'the program is gone when the gate is')
})

test('a plugin\'s own program asks the gate, through the gate itself: its folder taken over, a line of the audit trail, a problem on the Status page, a call into an admin\'s dsh, and nothing it did not ask for', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-asks-'))
  fs.chmodSync(dir, 0o755)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const plugin = path.join(dir, 'image', 'forge')
  fs.mkdirSync(path.join(plugin, 'forge-panel'), { recursive: true })
  fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ id: 'forge', name: 'Forge', bundles: ['forge-panel'], env: { program: ['FORGE_ROUTE'] } }))
  const vertex = {
    schema: 1, audience: 'admins',
    service: {
      name: 'Forge worker', entry: 'service.mjs', env: ['FORGE_ROUTE'], memory: 128, data: { adopt: 'auth:forge' },
      asks: { people: true, audit: true, status: true, dsh: { of: 'admins', start: false, paths: ['/api/missions'] } },
    },
    proxy: [{ at: '/api/forge-panel', name: 'Forge worker', target: { service: true }, attest: { claims: ['login'] }, maxBody: 1024, idleTimeout: 0 }],
  }
  fs.writeFileSync(path.join(plugin, 'forge-panel', 'package.json'), JSON.stringify({ name: '@local/forge-panel', version: '1.0.0', vertex }))
  // The kit's own client, as a plugin ships it.
  fs.copyFileSync(fileURLToPath(new URL('../kit/gate.js', import.meta.url)), path.join(plugin, 'gate.js'))
  fs.writeFileSync(path.join(plugin, 'service.mjs'), `
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { gateClient } from './gate.js'
const gate = gateClient()
const tried = async (ask) => { try { return { ok: await ask() } } catch (e) { return { refused: e.status, error: e.message } } }
http.createServer(async (req, res) => {
  const data = process.env.VERTEX_SERVICE_DATA
  const out = { uid: process.getuid(), env: Object.keys(process.env).sort(), origin: process.env.VERTEX_PUBLIC_ORIGIN, data, socket: process.env.VERTEX_GATE_SOCKET, told: [process.env.VERTEX_GITHUB_URL, process.env.VERTEX_GITHUB_API_URL, process.env.VERTEX_MODEL, process.env.FORGE_ROUTE] }
  out.kept = fs.readFileSync(path.join(data, 'state.json'), 'utf8')
  fs.writeFileSync(path.join(data, 'written-by-the-program'), 'yes')
  out.allowed = await tried(() => gate.allowed())
  out.people = await tried(() => gate.people())
  out.audit = await tried(() => gate.audit({ who: 'alice', detail: 'Design gate of acme/app#3 approved', kind: 'admin' }))
  out.report = await tried(() => gate.report('GitHub does not answer', { detail: 'HTTP 503' }))
  out.dsh = await tried(() => gate.dsh('alice', { path: '/api/missions/state?x=1' }))
  out.elsewhere = await tried(() => gate.dsh('alice', { path: '/api/workbench/bookmarks' }))
  out.climbed = await tried(() => gate.dsh('alice', { path: '/api/missions/%2e%2e/workbench/bookmarks' }))
  out.member = await tried(() => gate.dsh('bob', { path: '/api/missions/state' }))
  out.started = await tried(() => gate.dsh('alice', { path: '/api/missions/state', start: true }))
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(out))
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`)
  const gate = await startGate(t, { env: { VERTEX_PLUGINS_DIR: path.join(dir, 'image'), VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_SERVICES_DIR: path.join(dir, 'run'), TZ: 'UTC', FORGE_ROUTE: 'http://forge.internal:9', LITELLM_MODEL: 'spark-large' } })
  // What the plugin kept in the gate's own folder until now.
  const old = path.join(gate.auth, 'forge'), moved = path.join(dir, 'plugins', 'data', 'forge')
  fs.mkdirSync(old, { mode: 0o700 })
  fs.writeFileSync(path.join(old, 'state.json'), '{"gates":3}', { mode: 0o600 })

  const shown = (await gate.ask(ADMIN, 'GET', '/__harness/api/plugins')).json.plugins.find((p) => p.id === 'forge').gate
  assert.deepEqual([shown.mode, shown.state], ['declared', 'approval'], JSON.stringify(shown))
  assert.deepEqual(shown.asks, [
    'Starts the plugin\'s own program service.mjs as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given FORGE_ROUTE and nothing else of the deployment. If it stops, the harness starts it again.',
    'It can reach the network like the harness itself.',
    'Keeps its own files in a folder of the data volume that only it and the harness can open.',
    'Takes over the folder forge of the harness\'s own data, which this plugin kept there until now.',
    'May use up to 128 MB of memory.',
    'May read who the people of the harness are: login, GitHub number and role. No email, no token.',
    'May write lines in the audit trail, each marked as written by this plugin.',
    'May raise a problem on the Status page, under its own name.',
    'May call /api/missions in the dsh of any admin, as the harness itself: it can start agent runs there in that admin\'s name.',
    'Answers /api/forge-panel/... itself, for admins only, in place of each person\'s dsh, and sends it to that program with the harness\'s word for who asks (login), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 1 KB.',
  ])
  // Not approved: nothing is moved, no socket is made.
  assert.equal(fs.lstatSync(old).isDirectory(), true)
  assert.equal(fs.existsSync(path.join(dir, 'run', 'forge')), false)

  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'forge', hash: shown.hash })).status, 200)
  const got = await until(async () => { const out = await gate.ask(ADMIN, 'GET', '/api/forge-panel/run'); assert.ok([200, 503].includes(out.status), out.text); return out.status === 200 ? out.json : null }, 'the program to answer')

  // Its folder: the plugin's files, moved once, with a link left where they were; and the program's own to write.
  assert.equal(got.data, moved)
  assert.equal(got.kept, '{"gates":3}')
  assert.equal(fs.lstatSync(old).isSymbolicLink(), true)
  assert.equal(fs.readFileSync(path.join(old, 'written-by-the-program'), 'utf8'), 'yes')
  assert.equal(fs.statSync(moved).mode & 0o777, 0o700)
  // What the harness tells every program of itself (its GitHub, the name of its default model), and the one
  // variable its plugin.json declares for the program alone ("env.program"), which its block names.
  assert.deepEqual(got.env, ['FORGE_ROUTE', 'PATH', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_GATE_SOCKET', 'VERTEX_GITHUB_API_URL', 'VERTEX_GITHUB_URL', 'VERTEX_MODEL', 'VERTEX_PUBLIC_ORIGIN', 'VERTEX_SERVICE_DATA', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
  assert.deepEqual(got.told.slice(1), ['https://api.github.com', 'spark-large', 'http://forge.internal:9'])
  assert.match(got.told[0], /^https?:\/\/[^/?#@]+$/)
  assert.equal(got.origin, 'http://127.0.0.1')
  assert.equal(got.socket, path.join(dir, 'run', 'forge', 'gate.sock'))
  if (process.getuid() === 0) {
    assert.ok(got.uid >= 190_000 && got.uid <= 199_999 && got.uid !== 199_000)
    assert.deepEqual([fs.statSync(moved).uid, fs.statSync(path.join(moved, 'state.json')).uid, fs.statSync(got.socket).uid, fs.statSync(got.socket).mode & 0o777], [got.uid, got.uid, got.uid, 0o600])
  }

  // What it asked for.
  assert.deepEqual(got.allowed.ok, { id: 'forge', asks: ['people', 'audit', 'status', 'dsh'], switches: [] })
  assert.deepEqual(got.people.ok, [{ login: 'alice', id: 1, role: 'admin' }, { login: 'bob', id: 2, role: 'member' }])
  const line = fs.readFileSync(path.join(gate.auth, 'audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.kind === 'plugin:forge')
  assert.deepEqual(line.map((e) => [e.who, e.kind, e.source, e.plugin, e.detail]), [['alice', 'plugin:forge', 'plugin', 'Forge', 'Design gate of acme/app#3 approved']])
  const trail = await gate.ask(ADMIN, 'GET', '/__harness/api/audit?kind=plugin%3Aforge')
  assert.deepEqual(trail.json.entries.map((e) => e.detail), ['Design gate of acme/app#3 approved'])
  assert.match((await gate.ask(ADMIN, 'GET', '/__harness/audit')).text, /<option value="plugin:forge">Plugin: Forge<\/option>/)
  const status = await gate.ask(ADMIN, 'GET', '/__harness/api/status')
  assert.match(JSON.stringify(status.json), /"source":"plugin:forge"/)
  assert.match(JSON.stringify(status.json), /Forge: GitHub does not answer/)
  assert.deepEqual(got.dsh.ok, { status: 200, body: { agent: true, path: '/api/missions/state?x=1' } })
  // The variable of the program alone, and what the harness tells the programs, reach no dsh: not even an admin's.
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/api/workbench/given')).json, { given: [] })

  // What it did not: another path, a path that climbs, a member's dsh, a dsh to start.
  assert.deepEqual([got.elsewhere.refused, got.climbed.refused, got.member.refused, got.started.refused], [403, 400, 403, 403])
  assert.match(got.elsewhere.error, /Forge may call \/api\/missions in a dsh and what is below, not \/api\/workbench\/bookmarks/)
  // Nothing the gate keeps for itself came back with any of it.
  assert.doesNotMatch(JSON.stringify(got), /standin0token|dsh-auth|harness_session|alice-browser/)

  // Withdrawn: the program and its gate socket are gone, and the folder is the gate's again for the plugin's module.
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'withdraw-gate', id: 'forge' })).status, 200)
  await until(() => !fs.existsSync(got.socket), 'the gate socket to go')
  if (process.getuid() === 0) await until(() => fs.statSync(moved).uid === 0, 'the folder to be taken back')
  assert.equal(fs.readFileSync(path.join(old, 'state.json'), 'utf8'), '{"gates":3}')
})

test('a plugin\'s own program behind the gate itself: a webhook without sign-in, pages and an API under /__harness that start no dsh, a row of the Inbox, a line of the self-test, and the door from an admin\'s dsh', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-plugins-doors-'))
  fs.chmodSync(dir, 0o755)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const plugin = path.join(dir, 'image', 'forge')
  fs.mkdirSync(path.join(plugin, 'forge-panel'), { recursive: true })
  fs.writeFileSync(path.join(plugin, 'plugin.json'), JSON.stringify({ id: 'forge', name: 'Forge', bundles: ['forge-panel'], switches: [{ id: 'forge', name: 'Forge', routes: ['/api/forge-panel/pages', '/__harness/api/forge', '/__forge'], rows: [] }] }))
  const vertex = {
    schema: 1, mount: '/__forge', audience: 'admins',
    service: {
      name: 'Forge worker', entry: 'service.mjs', env: [],
      inbox: { path: '/inbox' }, check: { path: '/check', name: 'Forge (work items)' },
      door: { env: 'FORGE_BROKER', audience: 'admins', paths: ['/submit', '/ping'], maxBody: 1024 },
    },
    proxy: [
      { at: '/__harness/api/forge', name: 'Forge worker', target: { service: true }, attest: { claims: ['login', 'role'] }, maxBody: 1024 },
      { at: '/__harness/setup/forge', html: true, forms: ['https://github.com'], name: 'Forge setup', target: { service: true }, attest: { claims: ['login', 'role'] }, maxBody: 1024 },
    ],
    public: [{ path: '/hook', methods: ['POST'], headers: ['x-hub-signature-256', 'x-github-event'], maxBody: 4096, concurrent: 4, bodyTimeout: 5 }],
  }
  fs.writeFileSync(path.join(plugin, 'forge-panel', 'package.json'), JSON.stringify({ name: '@local/forge-panel', version: '1.0.0', vertex }))
  fs.copyFileSync(fileURLToPath(new URL('../kit/attest.js', import.meta.url)), path.join(plugin, 'attest.js'))
  fs.writeFileSync(path.join(plugin, 'service.mjs'), `
import crypto from 'node:crypto'
import http from 'node:http'
import { replayCache, verifyAttest } from './attest.js'
const seen = replayCache()
// Each address takes the one kind of word that belongs there.
const VIA = { '/hook': 'public', '/inbox': 'gate', '/check': 'gate', '/submit': 'dsh', '/ping': 'dsh' }
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    let who
    try { who = verifyAttest(process.env.VERTEX_ATTEST_KEY, req.headers['x-vertex-attest'], { aud: process.env.VERTEX_SERVICE_ID, method: req.method, path: req.url, body, seen, via: VIA[url.pathname] ?? 'person' }) } catch (e) { res.writeHead(401); return void res.end(e.reason) }
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json', 'set-cookie': 'forge=1' }); res.end(JSON.stringify(value)) }
    if (url.pathname === '/setup') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': 'default-src *' }); return void res.end('<!doctype html><form method="post" action="https://github.com/settings/apps/new"><button>Create the App</button></form>') }
    if (url.pathname === '/setup/go') { res.writeHead(302, { location: url.searchParams.get('to') }); return void res.end() }
    if (url.pathname === '/inbox') return json(200, { rows: [{ id: 'forge:item:1', kind: 'forge', title: 'Forge: app#3 waits on you', message: 'For ' + url.searchParams.get('login'), href: 'https://github.com/acme/app/issues/3', revision: 'r1', updatedAt: '2026-01-01T00:00:00Z', fix: 'not taken' }] })
    if (url.pathname === '/check') return json(200, { state: 'ok', says: 'Forge answers in its own words.' })
    const proven = req.headers['x-hub-signature-256'] === 'sha256=' + crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex')
    json(url.pathname === '/hook' ? 202 : 200, { from: 'program', who, url: req.url, proven, bytes: body.length, cookie: req.headers.cookie ?? null, event: req.headers['x-github-event'] ?? null })
  })
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`)
  const env = { VERTEX_PLUGINS_DIR: path.join(dir, 'image'), VERTEX_PLUGINS_DATA_DIR: path.join(dir, 'plugins'), VERTEX_SERVICES_DIR: path.join(dir, 'run'), TZ: 'UTC' }
  let gate = await startGate(t, { env, keep: true })
  const state = gate.dir
  t.after(() => fs.rmSync(state, { recursive: true, force: true }))
  // A request with no sign-in at all, as GitHub sends one.
  const hook = (body, headers = {}, method = 'POST', route = '/__forge/hook') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: gate.port, method, path: route, headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', 'hook-secret').update(body).digest('hex')}`, 'x-github-event': 'issues', ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body)
  })
  const payload = Buffer.from('{ "action": "opened",\r\n "issue": { "number": 3 } }')

  // Not approved: what it will ask is shown, the webhook door is "not found", the addresses under /__harness are nobody's, no program runs.
  const shown = (await gate.ask(ADMIN, 'GET', '/__harness/api/plugins')).json.plugins.find((p) => p.id === 'forge').gate
  assert.deepEqual([shown.mode, shown.state], ['declared', 'approval'], JSON.stringify(shown))
  for (const sentence of [
    'Tells the harness what waits on each admin, shown in their Inbox and notifications.',
    'Adds one line of its own to the self-test.',
    'Gives the dsh of each admin, and nobody else\'s, an address and a key (FORGE_BROKER_URL, FORGE_BROKER_TOKEN) to reach the program: only /submit and /ping, and what is below them, at most 1 KB.',
    'Answers /__harness/api/forge/... itself, for admins only, and sends it to that program with the harness\'s word for who asks (login, role), signed per request. No cookie or sign-in reaches it. A write must come from the harness\'s own pages and is at most 1 KB.',
    'Answers POST /__forge/hook for anyone, without sign-in: at most 4 KB, 4 at once. It passes on the headers x-hub-signature-256 and x-github-event, and tells the program nobody is signed in.',
  ]) assert.ok(shown.asks.includes(sentence), `${sentence}\n${shown.asks.join('\n')}`)
  assert.ok(shown.asks.some((line) => line.startsWith('Answers /__harness/setup/forge/... itself, for admins only, with pages of its own that run no script and may post a form to github.com only.')))
  assert.deepEqual([(await hook(payload)).status, (await hook(payload)).json], [404, { error: 'not found' }])
  assert.equal((await gate.ask(ADMIN, 'GET', '/__harness/api/forge/state')).json?.from, undefined)
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/__harness/api/attention')).json.attention.filter((row) => row.kind === 'forge'), [])
  assert.doesNotMatch(gate.output(), /service forge:/)

  // Approved: in use at once.
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/plugins', { action: 'approve-gate', id: 'forge', hash: shown.hash })).status, 200)
  const first = await until(async () => { const out = await gate.ask(ADMIN, 'GET', '/__harness/api/forge/state?x=1'); assert.ok([200, 503].includes(out.status), out.text); return out.status === 200 ? out.json : null }, 'the program to answer')
  assert.deepEqual([first.from, first.url, first.who.via, first.who.login, first.who.role, first.cookie], ['program', '/api/state?x=1', 'person', 'alice', 'admin', null])

  // The webhook, with no sign-in: the exact bytes (the signature over them holds), the listed headers, and a word that names nobody.
  const taken = await hook(payload)
  assert.deepEqual([taken.status, taken.json.proven, taken.json.bytes, taken.json.event, taken.json.who.via, taken.json.who.sub, taken.json.who.role, taken.json.who.p, taken.headers['set-cookie']], [202, true, payload.length, 'issues', 'public', undefined, undefined, '/hook', undefined])
  // Anything else there is "not found", and a signed-out request elsewhere under the mount is asked to sign in, as before.
  assert.equal((await hook('', {}, 'GET')).status, 404)
  assert.equal((await hook(Buffer.alloc(5000, 'x'))).status, 404)
  assert.equal((await hook(payload, {}, 'POST', '/__forge/other')).status, 401)

  // A page of the program: under the harness's own rule, whatever the program said; a redirect to the listed site only.
  const page = await gate.ask(ADMIN, 'GET', '/__harness/setup/forge')
  assert.deepEqual([page.status, page.headers['content-security-policy'], page.headers['x-content-type-options']], [200, "default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; form-action 'self' https://github.com; frame-ancestors 'none'; base-uri 'none'", 'nosniff'])
  assert.match(page.text, /Create the App/)
  assert.equal((await gate.ask(ADMIN, 'GET', `/__harness/setup/forge/go?to=${encodeURIComponent('https://github.com/settings/apps/new?state=s')}`)).headers.location, 'https://github.com/settings/apps/new?state=s')
  assert.equal((await gate.ask(ADMIN, 'GET', `/__harness/setup/forge/go?to=${encodeURIComponent('https://evil.example/')}`)).status, 502)
  // A write from the harness's own page only.
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/forge/act', { action: 'watch' })).json.bytes, 18)
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/forge/act', { action: 'watch' }, { 'x-harness': '' })).status, 403)

  // A member gets "not found", and none of this started a dsh for him: these addresses are answered before anyone's dsh.
  const member = await gate.ask(MEMBER, 'GET', '/__harness/api/forge/state')
  assert.deepEqual([member.status, member.json], [404, { error: 'not found' }])
  assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/setup/forge')).status, 404)
  assert.doesNotMatch(gate.output(), /started dsh for @bob/)

  // The Inbox of an admin holds the program's row, checked; a member's does not.
  const inbox = (await gate.ask(ADMIN, 'GET', '/__harness/api/attention')).json.attention.filter((row) => row.kind === 'forge')
  assert.deepEqual(inbox, [{ id: 'forge:item:1', kind: 'forge', title: 'Forge: app#3 waits on you', message: 'For alice', href: 'https://github.com/acme/app/issues/3', revision: 'r1', updatedAt: '2026-01-01T00:00:00.000Z' }])
  assert.deepEqual((await gate.ask(MEMBER, 'GET', '/__harness/api/attention')).json.attention.filter((row) => row.kind === 'forge'), [])

  // The dsh of alice started before the approval: it was given no door. A tool there has nothing to call.
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/api/forge-panel/through-the-door')).json, { url: null, key: false })

  // The feature switch of the plugin: the webhook door closes and the API is refused, in the gate's words.
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/switches', { id: 'forge', on: false })).status, 200)
  assert.equal((await hook(payload)).status, 404)
  const off = await gate.ask(ADMIN, 'GET', '/__harness/api/forge/state')
  assert.deepEqual([off.status, off.json], [403, { error: 'Forge is turned off by an admin of this harness.', switchedOff: 'forge' }])
  assert.deepEqual((await gate.ask(ADMIN, 'GET', '/__harness/api/attention')).json.attention.filter((row) => row.kind === 'forge'), [])
  assert.equal((await gate.ask(ADMIN, 'POST', '/__harness/api/switches', { id: 'forge', on: true })).status, 200)
  assert.equal((await hook(payload)).status, 202)

  // The gate starts again with the block approved: the door is open before the first dsh starts.
  const stopped = exited(gate.child)
  gate.child.kill('SIGTERM')
  await stopped
  gate = await startGate(t, { env, dir: state, keep: true })
  await until(async () => (await gate.ask(ADMIN, 'GET', '/__harness/api/forge/state')).status === 200, 'the program to answer again')
  const through = (await gate.ask(ADMIN, 'GET', '/api/forge-panel/through-the-door')).json
  assert.match(through.url, /^http:\/\/127\.0\.0\.1:\d+\/forge$/)
  assert.deepEqual([through.key, through.status, through.answer.url, through.answer.who.via, through.answer.who.dsh, through.answer.who.sub, through.answer.bytes], [true, 200, '/submit', 'dsh', { sub: '1', login: 'alice', role: 'admin' }, undefined, 19])
  // Without the key of a dsh the door opens for nobody on this machine.
  const bare = await new Promise((resolve, reject) => { http.get(`${through.url}/ping`, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject) })
  assert.equal(bare, 401)

  // The self-test: the program's own line, in its words, beside the line about the program.
  const test_ = await gate.ask(ADMIN, 'POST', '/__harness/api/selftest', {})
  assert.equal(test_.status, 200, test_.text)
  const lines = Object.fromEntries((test_.json.checks ?? test_.json.run?.checks ?? []).map((c) => [c.id, c]))
  assert.deepEqual([lines['forge-check']?.name, lines['forge-check']?.state, lines['forge-check']?.says, lines['forge-service']?.state], ['Forge (work items)', 'ok', 'Forge answers in its own words.', 'ok'], test_.text.slice(0, 2000))
})

test('Steel\'s viewer for admins\' apps comes from STEEL_VIEWER_URL, with no plugin: admins get it, members do not', async (t) => {
  const gate = await startGate(t, { env: { STEEL_VIEWER_URL: 'https://steel.example.test/' } })
  assert.equal((await gate.ask(ADMIN, 'GET', '/__harness/api/me')).json.links.steelViewer, 'https://steel.example.test/')
  assert.equal((await gate.ask(MEMBER, 'GET', '/__harness/api/me')).json.links.steelViewer, null)
  const bare = await startGate(t, { env: { STEEL_VIEWER_URL: 'javascript:alert(1)' } })
  assert.equal((await bare.ask(ADMIN, 'GET', '/__harness/api/me')).json.links.steelViewer, null, 'only an http(s) address')
})
