// The supervisor of the plugins' services (gate/services.mjs): asked with a spawn that starts
// nothing, to see what it would run and when, then with a real program on a socket of a temp folder.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { BACKOFF, DEFAULT_DIR, HEAP_MB, createServices, serviceUid } from './services.mjs'

const ROOT = process.getuid() === 0
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsvc-'))
  // As root the program runs as another user: it must be able to reach its folder, as in the image.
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

/** A spawn that starts nothing: each call is kept, with a child the test ends itself. */
function fakeSpawn() {
  const calls = []
  const spawn = (cmd, args, opts) => {
    const child = Object.assign(new EventEmitter(), { pid: 1000 + calls.length, stdout: new EventEmitter(), stderr: new EventEmitter(), killed: [], kill(sig) { this.killed.push(sig); return true } })
    calls.push({ cmd, args, opts, child })
    return child
  }
  return { spawn, calls, last: () => calls.at(-1) }
}
/** A clock and timers the test moves by hand. */
function fakeTime() {
  let t = 1_000_000
  const timers = new Set()
  return {
    now: () => t,
    setTimer: (fn, ms) => { const timer = { fn, at: t + ms, ms }; timers.add(timer); return timer },
    clearTimer: (timer) => timers.delete(timer),
    pending: () => [...timers].map((x) => x.ms),
    advance(ms) { t += ms; for (const timer of [...timers].sort((a, b) => a.at - b.at)) if (timer.at <= t && timers.delete(timer)) timer.fn() },
  }
}

test('a service is run as node on its entry, with a capped heap and an env of exactly what is listed', (t) => {
  const dir = temp(t)
  const { spawn, calls } = fakeSpawn()
  const logged = []
  const env = { PATH: '/usr/bin', TZ: 'Europe/Paris', NODE_ENV: 'production', HOME: '/root', GITHUB_TOKEN: 'gate-only', VERTEX_PLUGINS_TOKEN: 'gate-only', STEEL_API_URL: 'http://steel:3000', STEEL_EMPTY: '', OTHER_PLUGIN_SECRET: 'not-listed' }
  const services = createServices({ spawn, env, dir, node: '/usr/bin/node', isRoot: false, log: (line) => logged.push(line) })
  const st = services.start('steel', { entry: 'service.mjs', cwd: '/opt/harness/plugins/steel', env: ['STEEL_API_URL', 'STEEL_EMPTY', 'STEEL_UNSET'] })
  assert.equal(calls.length, 1)
  const { cmd, args, opts } = calls[0]
  assert.equal(cmd, '/usr/bin/node')
  assert.deepEqual(args, ['--disable-sigusr1', `--max-old-space-size=${HEAP_MB}`, '/opt/harness/plugins/steel/service.mjs'])
  assert.equal(HEAP_MB, 256)
  assert.equal(opts.cwd, '/opt/harness/plugins/steel')
  assert.deepEqual(opts.stdio, ['ignore', 'pipe', 'pipe'])
  // Not root: the gate's own user, as a person's dsh there.
  assert.equal('uid' in opts, false)
  assert.equal('gid' in opts, false)
  const socket = path.join(dir, 'steel', 'http.sock')
  assert.deepEqual(Object.keys(opts.env).sort(), ['NODE_ENV', 'PATH', 'STEEL_API_URL', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
  assert.deepEqual({ ...opts.env, VERTEX_ATTEST_KEY: '' }, { NODE_ENV: 'production', PATH: '/usr/bin', TZ: 'Europe/Paris', STEEL_API_URL: 'http://steel:3000', VERTEX_SERVICE_ID: 'steel', VERTEX_SERVICE_SOCKET: socket, VERTEX_ATTEST_KEY: '' })
  assert.equal(Buffer.from(opts.env.VERTEX_ATTEST_KEY, 'base64url').length, 32)
  assert.match(opts.env.VERTEX_ATTEST_KEY, /^[A-Za-z0-9_-]{43}$/)
  // What whoever passes requests on is given: the socket and this start's key.
  assert.deepEqual(services.endpoint('steel'), { socketPath: socket, key: opts.env.VERTEX_ATTEST_KEY })
  assert.deepEqual([st.state, st.pid, st.restarts, st.socket], ['running', 1000, 0, socket])
  assert.equal(services.status('steel').since, st.since)
  // The socket folder is the program's alone.
  assert.equal(fs.statSync(path.join(dir, 'steel')).mode & 0o777, 0o700)
  // What the program prints goes to the gate's log, under its name.
  calls[0].child.stdout.emit('data', 'listening\nhalf')
  calls[0].child.stdout.emit('data', ' line\n')
  assert.deepEqual(logged.slice(-2), ['service steel: listening', 'service steel: half line'])
  // A second start of one that runs changes nothing: one service per plugin.
  assert.equal(services.start('steel', { entry: 'other.mjs', cwd: '/elsewhere' }).pid, 1000)
  assert.equal(calls.length, 1)
  // An unset PATH, TZ or NODE_ENV is not made up.
  const bare = fakeSpawn()
  createServices({ spawn: bare.spawn, env: {}, dir, isRoot: false }).start('bare', { entry: 'a/b.mjs', cwd: '/p' })
  assert.deepEqual(Object.keys(bare.calls[0].opts.env).sort(), ['VERTEX_ATTEST_KEY', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
  assert.equal(bare.calls[0].args.at(-1), '/p/a/b.mjs')
  assert.equal(DEFAULT_DIR, '/run/vertex/services')
  assert.deepEqual(services.status('nobody'), { id: 'nobody', state: 'stopped', pid: null, since: null, restarts: 0, lastExit: null, nextAt: null, socket: path.join(dir, 'nobody', 'http.sock'), uid: null })
  assert.equal(services.endpoint('nobody'), null)
})

test('as root a service runs under a user of its own, never root and never a person, and its folder is that user\'s', (t) => {
  const dir = temp(t)
  // One number per id, always the same, below every person's uid (200001 and up) and far above the image's accounts.
  assert.equal(serviceUid('steel'), serviceUid('steel'))
  assert.notEqual(serviceUid('steel'), serviceUid('voicebox'))
  for (const id of ['steel', 'voicebox', 'sparks', 'a', 'z-9']) assert.ok(serviceUid(id) >= 190_000 && serviceUid(id) <= 199_999, id)
  // Really root: the derived user. Otherwise this very user, which a chown to oneself allows, so the path is the same.
  const who = ROOT ? undefined : () => ({ uid: process.getuid(), gid: process.getgid() })
  const expected = ROOT ? { uid: serviceUid('steel'), gid: serviceUid('steel') } : who()
  const { spawn, calls } = fakeSpawn()
  const services = createServices({ spawn, env: {}, dir, isRoot: true, ...(who ? { account: who } : {}) })
  const st = services.start('steel', { entry: 'service.mjs', cwd: '/p' })
  assert.deepEqual([calls[0].opts.uid, calls[0].opts.gid], [expected.uid, expected.gid])
  assert.equal(st.uid, expected.uid)
  const own = fs.statSync(path.join(dir, 'steel'))
  assert.deepEqual([own.mode & 0o777, own.uid, own.gid], [0o700, expected.uid, expected.gid])
  // Two services never share a user: each could read the other's env. Never root either.
  const pair = createServices({ spawn, env: {}, dir, isRoot: true, account: () => expected })
  pair.start('one', { entry: 'service.mjs', cwd: '/p' })
  assert.throws(() => pair.start('two', { entry: 'service.mjs', cwd: '/p' }), new RegExp(`The service of two would run under the same user \\(uid ${expected.uid}\\) as the service of one: it is not started`))
  assert.equal(pair.status('two').state, 'stopped')
  for (const bad of [{ uid: 0, gid: 0 }, { uid: 0, gid: 5 }, { uid: 5, gid: 0 }, {}, null, { uid: '5', gid: 5 }]) {
    assert.throws(() => createServices({ spawn, env: {}, dir, isRoot: true, account: () => bad }).start('x', { entry: 'service.mjs', cwd: '/p' }), /has no user to run as: it is never run as root/)
  }
})

test('what is not a service of a plugin is refused before anything is started', (t) => {
  const dir = temp(t)
  const { spawn, calls } = fakeSpawn()
  const services = createServices({ spawn, env: {}, dir, isRoot: false })
  const ok = { entry: 'service.mjs', cwd: '/p' }
  assert.throws(() => services.start('Bad Id', ok), /needs the id of its plugin/)
  assert.throws(() => services.start('../up', ok), /needs the id of its plugin/)
  for (const entry of ['../service.mjs', 'a/../../service.mjs', '/etc/service.mjs', 'service.js', 'service', '', undefined, 'a//b.mjs', './service.mjs', '.hidden.mjs', 'a b.mjs']) {
    assert.throws(() => services.start('steel', { ...ok, entry }), /needs an entry inside its plugin, like service\.mjs/, String(entry))
  }
  assert.throws(() => services.start('steel', { entry: 'service.mjs', cwd: 'relative' }), /needs the folder of its plugin/)
  assert.throws(() => services.start('steel', { ...ok, env: ['lower'] }), /may only be given variables by name/)
  assert.throws(() => services.start('steel', { ...ok, env: 'STEEL_API_URL' }), /may only be given variables by name/)
  assert.throws(() => createServices({ spawn, env: {}, dir: path.join(dir, 'x'.repeat(90)), isRoot: false }).start('steel', ok), /has too long a path/)
  assert.equal(calls.length, 0)
  assert.deepEqual(services.ids(), [])
})

test('a service that stops is started again after 1 s, then twice as long up to 60 s, each time with a new key', (t) => {
  const dir = temp(t)
  const { spawn, calls, last } = fakeSpawn()
  const time = fakeTime()
  const logged = []
  const services = createServices({ spawn, env: {}, dir, isRoot: false, log: (l) => logged.push(l), now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer })
  services.start('steel', { entry: 'service.mjs', cwd: '/p' })
  assert.deepEqual(BACKOFF, { min: 1000, max: 60_000, stable: 60_000 })
  const keys = [services.endpoint('steel').key]
  const waits = []
  for (let i = 0; i < 9; i++) {
    // A socket the program left behind is gone with it.
    fs.writeFileSync(path.join(dir, 'steel', 'http.sock'), '')
    last().child.emit('exit', 1, null)
    assert.equal(fs.existsSync(path.join(dir, 'steel', 'http.sock')), false)
    // While it waits there is nothing to send a request to, and no key.
    assert.equal(services.endpoint('steel'), null)
    const st = services.status('steel')
    assert.deepEqual([st.state, st.pid, st.restarts, st.lastExit.code], ['waiting', null, i + 1, 1])
    const [wait] = time.pending()
    waits.push(wait)
    assert.equal(st.nextAt, time.now() + wait)
    time.advance(wait - 1)
    assert.equal(calls.length, i + 1, 'not before its time')
    time.advance(1)
    assert.equal(calls.length, i + 2)
    keys.push(services.endpoint('steel').key)
  }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000])
  assert.equal(new Set(keys).size, keys.length, 'a new key per start')
  assert.ok(logged.includes('service steel: stopped (code 1, signal null); started again in 1 s'))
  // One that held for a minute starts over at 1 s; one killed by a signal is started again like any other.
  time.advance(60_000)
  last().child.emit('exit', null, 'SIGKILL')
  assert.deepEqual(time.pending(), [1000])
  assert.equal(services.status('steel').lastExit.signal, 'SIGKILL')
  time.advance(1000)
  // One that held a little less does not.
  time.advance(59_999)
  last().child.emit('exit', 0, null)
  assert.deepEqual(time.pending(), [2000])
  // A program that cannot be started at all ('error', and no exit) waits its turn too, and an exit that follows counts once.
  time.advance(2000)
  const n = calls.length
  last().child.emit('error', new Error('spawn EACCES'))
  last().child.emit('exit', -13, null)
  assert.deepEqual(time.pending(), [4000])
  assert.equal(services.status('steel').lastExit.error, 'spawn EACCES')
  time.advance(4000)
  assert.equal(calls.length, n + 1)
})

test('a spawn that throws, or a folder that cannot be made, is tried again and never takes the gate down', (t) => {
  const dir = temp(t)
  const time = fakeTime()
  let fail = true
  const { spawn, calls } = fakeSpawn()
  const services = createServices({ spawn: (...a) => { if (fail) throw new Error('spawn ENOMEM'); return spawn(...a) }, env: {}, dir, isRoot: false, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer })
  assert.equal(services.start('steel', { entry: 'service.mjs', cwd: '/p' }).state, 'waiting')
  assert.equal(services.status('steel').lastExit.error, 'spawn ENOMEM')
  assert.equal(services.endpoint('steel'), null)
  fail = false
  time.advance(1000)
  assert.equal(calls.length, 1)
  assert.equal(services.status('steel').state, 'running')
  // The folder: a file where it should be.
  fs.writeFileSync(path.join(dir, 'blocked'), '')
  const other = createServices({ spawn, env: {}, dir: path.join(dir, 'blocked'), isRoot: false, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer })
  assert.equal(other.start('steel', { entry: 'service.mjs', cwd: '/p' }).state, 'waiting')
  assert.match(other.status('steel').lastExit.error, /EEXIST|ENOTDIR/)
})

test('stop ends the program, removes its socket and starts nothing again; a program that will not end is killed', async (t) => {
  const dir = temp(t)
  const { spawn, calls, last } = fakeSpawn()
  const time = fakeTime()
  const services = createServices({ spawn, env: {}, dir, isRoot: false, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer, stopMs: 5000 })
  services.start('steel', { entry: 'service.mjs', cwd: '/p' })
  const socket = path.join(dir, 'steel', 'http.sock')
  fs.writeFileSync(socket, '')
  let stopped = false
  const stopping = services.stop('steel').then(() => { stopped = true })
  assert.deepEqual(last().child.killed, ['SIGTERM'])
  // Going away: no request is sent to it any more.
  assert.equal(services.endpoint('steel'), null)
  assert.equal(services.status('steel').state, 'stopped')
  assert.equal(services.stop('steel') instanceof Promise, true)
  assert.deepEqual(last().child.killed, ['SIGTERM'], 'asked once')
  time.advance(4999)
  assert.deepEqual(last().child.killed, ['SIGTERM'])
  time.advance(1)
  assert.deepEqual(last().child.killed, ['SIGTERM', 'SIGKILL'])
  await Promise.resolve()
  assert.equal(stopped, false, 'kept only once the process is gone')
  last().child.emit('exit', null, 'SIGKILL')
  await stopping
  assert.equal(fs.existsSync(socket), false)
  assert.deepEqual(time.pending(), [], 'nothing is started again')
  assert.deepEqual(services.ids(), [])
  assert.equal(calls.length, 1)
  await services.stop('steel')
  await services.stop('never-started')

  // Stopped while it waited for its next start: the timer is dropped.
  services.start('steel', { entry: 'service.mjs', cwd: '/p' })
  last().child.emit('exit', 1, null)
  assert.deepEqual(time.pending(), [1000])
  await services.stop('steel')
  assert.deepEqual(time.pending(), [])
  time.advance(60_000)
  assert.equal(calls.length, 2)

  // Started again while the one before is still going away: it waits for it, so the two never hold the socket at once.
  services.start('steel', { entry: 'service.mjs', cwd: '/p' })
  const old = last().child
  const gone = services.stop('steel')
  assert.equal(services.start('steel', { entry: 'service.mjs', cwd: '/p' }).state, 'waiting')
  assert.equal(calls.length, 3)
  old.emit('exit', 0, null)
  await gone
  await Promise.resolve()
  assert.equal(calls.length, 4)
  assert.equal(services.status('steel').state, 'running')
  // The exit of the old one, told late, does not touch the new one.
  old.emit('exit', 0, null)
  assert.equal(services.status('steel').state, 'running')

  // stopAll: every one of them.
  services.start('other', { entry: 'service.mjs', cwd: '/p' })
  const all = services.stopAll()
  for (const c of calls) if (c.child.killed.length) c.child.emit('exit', 0, 'SIGTERM')
  assert.equal(await all, undefined)
  assert.deepEqual(services.ids(), [])
})

// The program a plugin would ship, small: it listens where it is told and says what it was given.
const PROGRAM = `
import http from 'node:http'
import fs from 'node:fs'
if (process.env.STUBBORN) process.on('SIGTERM', () => {})
const server = http.createServer((req, res) => {
  if (req.url === '/crash') { res.end('bye'); return void setImmediate(() => process.exit(7)) }
  let heap = null
  try { heap = process.execArgv } catch {}
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ env: process.env, uid: process.getuid(), gid: process.getgid(), groups: process.getgroups(), cwd: process.cwd(), execArgv: heap, pid: process.pid, socketMode: fs.statSync(process.env.VERTEX_SERVICE_SOCKET).mode & 0o777 }))
})
server.listen(process.env.VERTEX_SERVICE_SOCKET, () => console.log('listening as ' + process.env.VERTEX_SERVICE_ID))
`
const ask = (socketPath, url = '/') => new Promise((resolve, reject) => {
  const req = http.request({ socketPath, path: url }, (res) => { let body = ''; res.on('data', (c) => { body += c }); res.on('end', () => resolve(body)) })
  req.on('error', reject)
  req.end()
})
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

test('a real program: it listens on its socket, has only its env and its user, comes back after a crash with a new key, and ends on stop', async (t) => {
  const root = temp(t)
  const plugin = path.join(root, 'plugin')
  fs.mkdirSync(plugin, { mode: 0o755 })
  fs.writeFileSync(path.join(plugin, 'service.mjs'), PROGRAM, { mode: 0o644 })
  const dir = path.join(root, 'run')
  const logged = []
  const env = { ...process.env, TZ: 'UTC', NODE_ENV: 'test', GATE_SECRET_THING: 'gate-only', GITHUB_TOKEN: 'gate-only', STEEL_API_URL: 'http://steel:3000', STEEL_NOT_LISTED: 'x' }
  const services = createServices({ env, dir, log: (l) => logged.push(l), backoff: { min: 50, max: 200, stable: 60_000 } })
  t.after(() => services.stopAll())
  services.start('steel', { entry: 'service.mjs', cwd: plugin, env: ['STEEL_API_URL', 'STEEL_UNSET'] })
  const first = services.endpoint('steel')
  assert.equal(first.socketPath, path.join(dir, 'steel', 'http.sock'))
  await until('the socket', () => fs.existsSync(first.socketPath))
  const said = JSON.parse(await ask(first.socketPath))
  // The env is what was listed, and node adds nothing of the gate's.
  // macOS adds its text encoding to the child environment at launch.
  assert.deepEqual(Object.keys(said.env).sort(), ['NODE_ENV', 'PATH', 'STEEL_API_URL', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET', ...(process.platform === 'darwin' && process.env.__CF_USER_TEXT_ENCODING ? ['__CF_USER_TEXT_ENCODING'] : [])])
  assert.deepEqual([said.env.STEEL_API_URL, said.env.TZ, said.env.NODE_ENV, said.env.VERTEX_SERVICE_ID, said.env.VERTEX_SERVICE_SOCKET, said.env.VERTEX_ATTEST_KEY], ['http://steel:3000', 'UTC', 'test', 'steel', first.socketPath, first.key])
  assert.equal(fs.realpathSync(said.cwd), fs.realpathSync(plugin))
  assert.deepEqual(said.execArgv, ['--disable-sigusr1', '--max-old-space-size=256'])
  assert.equal(said.pid, services.status('steel').pid)
  // Its user: its own number as root, with no other group; the gate's own user otherwise.
  const uid = ROOT ? serviceUid('steel') : process.getuid()
  assert.equal(said.uid, uid)
  if (ROOT) assert.deepEqual([said.gid, said.groups], [uid, [uid]])
  assert.equal(services.status('steel').uid, ROOT ? uid : null)
  const own = fs.statSync(path.join(dir, 'steel'))
  assert.deepEqual([own.mode & 0o777, own.uid], [0o700, uid])
  assert.equal(fs.statSync(first.socketPath).uid, uid)
  // The folder above lets each program through to its own folder and lists nothing to it.
  assert.equal(fs.statSync(dir).mode & 0o777, 0o711)
  await until('its first line', () => logged.includes('service steel: listening as steel'))

  // A crash: the socket goes, the program comes back by itself, with another key and another pid.
  assert.equal(await ask(first.socketPath, '/crash'), 'bye')
  const second = await until('the restart', () => { const e = services.endpoint('steel'); return e && e.key !== first.key && fs.existsSync(e.socketPath) ? e : null })
  const after = JSON.parse(await ask(second.socketPath))
  assert.notEqual(after.pid, said.pid)
  assert.equal(after.env.VERTEX_ATTEST_KEY, second.key)
  const st = services.status('steel')
  assert.deepEqual([st.state, st.restarts, st.lastExit.code], ['running', 1, 7])
  assert.ok(logged.some((l) => /^service steel: stopped \(code 7, signal null\); started again in 0 s$/.test(l)), logged.join('\n'))

  // Stop: the process is gone, its socket too, and nothing answers there.
  await services.stop('steel')
  assert.equal(alive(after.pid), false)
  assert.equal(fs.existsSync(second.socketPath), false)
  assert.equal(services.endpoint('steel'), null)
  assert.equal(services.status('steel').state, 'stopped')
  await assert.rejects(ask(second.socketPath), /ENOENT|ECONNREFUSED/)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(services.status('steel').state, 'stopped', 'not started again')
})

test('a real program that ignores the request to end is killed, and one whose entry is missing keeps being tried', async (t) => {
  const root = temp(t)
  const plugin = path.join(root, 'plugin')
  fs.mkdirSync(plugin, { mode: 0o755 })
  fs.writeFileSync(path.join(plugin, 'service.mjs'), PROGRAM, { mode: 0o644 })
  const dir = path.join(root, 'run')
  const logged = []
  const tries = () => logged.filter((l) => l.startsWith('service missing: stopped (code 1')).length
  const services = createServices({ env: { PATH: process.env.PATH, STUBBORN: '1' }, dir, stopMs: 200, log: (l) => logged.push(l), backoff: { min: 30, max: 60, stable: 60_000 } })
  t.after(() => services.stopAll())
  services.start('stubborn', { entry: 'service.mjs', cwd: plugin, env: ['STUBBORN'] })
  const { socketPath } = services.endpoint('stubborn')
  await until('the socket', () => fs.existsSync(socketPath))
  const { pid } = JSON.parse(await ask(socketPath))
  const started = Date.now()
  await services.stop('stubborn')
  assert.ok(Date.now() - started >= 150, 'given its time first')
  assert.equal(alive(pid), false)
  // A SIGKILL leaves the socket file behind: the supervisor removes it.
  assert.equal(fs.existsSync(socketPath), false)

  services.start('missing', { entry: 'nowhere.mjs', cwd: plugin })
  await until('three tries', () => services.status('missing').restarts >= 3)
  assert.equal(services.status('missing').lastExit.code, 1)
  assert.ok(tries() >= 3)
  await services.stop('missing')
  const before = tries()
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(tries(), before, 'no try after the stop')
})
