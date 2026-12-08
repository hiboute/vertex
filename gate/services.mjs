// A plugin's own program, run beside the harness and not inside it.
//
// A plugin whose block declares a `service` (gate/declared-gate.mjs) ships a program, and the gate
// runs it as a process of its own: one per plugin, started from the installed plugin's folder,
// started again when it stops, and stopped with the block. The program is not the harness and does
// not get its means:
//
//   who      a user of its own, never root and never a person's (below), with no group besides
//   env      PATH, TZ and NODE_ENV as the gate has them, the variables below, and the
//            deployment variables its block names that are set. Nothing else of the gate's env
//   reached  over one unix socket, in a folder only that user (and root, the gate) can open:
//            <dir>/<id>/http.sock, <dir> being /run/vertex/services. No port, so no other
//            process of the container, a person's dsh included, can call it
//   told     VERTEX_SERVICE_ID      the plugin's id
//            VERTEX_SERVICE_SOCKET  where it must listen (HTTP)
//            VERTEX_ATTEST_KEY      32 random bytes in base64url, new at each start: the key of the
//                                   word the gate signs on every request it passes on (kit/attest.js)
//            VERTEX_PUBLIC_ORIGIN   the address people open the harness at (https://host): not a secret
//            VERTEX_GITHUB_URL, VERTEX_GITHUB_API_URL
//                                   the GitHub the harness itself signs people in with, its site and
//                                   its API (github.com, or a GitHub Enterprise): addresses, no secret
//            VERTEX_MODEL           the name of the model the harness routes to by default: the name
//                                   only, never the route's address or its key (harnessFacts, below)
//            VERTEX_GATE_SOCKET     where it may ask the gate for what its block lists (below)
//            VERTEX_SERVICE_DATA    its own folder of the data volume, when its block asks for one
//   memory   node's heap is capped: 256 MB (HEAP_MB), or what its block says, from 64 to 2048. One
//            that grows past it is stopped by node, and started again
//   data     with "data" in its block, a folder of its own on the data volume, <data dir>/<id>,
//            0700 and its user's (gate/service-data.mjs, which also says how a folder the plugin
//            kept in the gate's own folder is moved there)
//   asks     a second socket in the same folder, <dir>/<id>/gate.sock, which the GATE serves: the
//            program's way to ask for what its approved block lists (gate/service-asks.mjs, which
//            answers; kit/gate.js, the client). Opened before each start of the program, closed
//            when it stops. The folder is the program's user's alone, so the socket is who asks:
//            no other program, and no person's dsh, can open it
//
// The user. A person's dsh runs under a uid of its own from 200001 up (gate/users.mjs), and the
// first admin's under 1000 (`node`): a service must be none of them, and not another service
// either, since a process can read the env of any process of its own uid. So each service has its
// own number, derived from the plugin's id and always the same: 190000 to 199999 (serviceUid),
// below every person's and above every account of the image. One number of that range is never a
// service's (RESERVED_UIDS): an id that falls on it is given the next number its id gives, always
// the same too. No account is made for it (no name, no home, no shell): the
// kernel needs none, and the program is given no HOME. Two ids that fall on one number (one chance
// in ten thousand) are not run side by side: the second is refused, and the log says why. When the gate is not root (tests, a laptop) the program runs as the gate's own
// user, as a person's dsh does there.
//
// A program that stops is started again after 1 s, then 2 s, 4 s, up to 60 s; one that held for a
// minute starts over at 1 s. Each start has a new key, so a word signed for the program that died
// is worth nothing to the next.

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn as nodeSpawn } from 'node:child_process'
import { CORE_NAMES, DEFAULT_BASE, handBack, prepareData } from './service-data.mjs'

export const DEFAULT_DIR = '/run/vertex/services'
export const SOCKET_NAME = 'http.sock'
/** The socket the gate serves in a program's folder, for what the program asks of it. */
export const GATE_SOCKET_NAME = 'gate.sock'
/** The heap of a service, in megabytes (node's --max-old-space-size). */
export const HEAP_MB = 256
/** What a block may ask for instead, in megabytes. */
export const MEMORY = { min: 64, max: 2048 }
export const BACKOFF = { min: 1000, max: 60_000, stable: 60_000 }
const STOP_MS = 5000
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,79}$/
const ENTRY = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*\.mjs$/
// What the gate hands on of its own env, when set: where programs are, the time zone, the mode.
const PASSED = ['PATH', 'TZ', 'NODE_ENV']
// A unix socket's address holds about a hundred bytes (108 on Linux, with its end).
const MAX_SOCKET_PATH = 100
const UID_BASE = 190_000
const UID_SPAN = 10_000
/**
 * The numbers of the range that are never a service's: 199000 was the user of a plugin's own dsh
 * (h199000), whose files may still be on the data volume, where a service of that uid could read them.
 */
export const RESERVED_UIDS = new Set([199_000])

/**
 * The uid, and gid, a plugin's service runs under when the gate is root: one number per id, always
 * the same, from 190000 to 199999 and never a reserved one. An id whose number is reserved takes the
 * number of its id and a turn count, until one is free: the same each time.
 */
export function serviceUid(id) {
  for (let turn = 0; ; turn++) {
    const uid = UID_BASE + (crypto.createHash('sha256').update(turn ? `${id}\n${turn}` : String(id)).digest().readUInt32BE(0) % UID_SPAN)
    if (!RESERVED_UIDS.has(uid)) return uid
  }
}

/**
 * What every program is told of the harness itself, beside its address: where its GitHub is and
 * what its default model is called. A program cannot name the variables these come from (GITHUB_*,
 * LITELLM_*: the harness's own, gate/declared-gate.mjs), and they hold no secret. Each is checked
 * all the same, and one that could carry a secret is left out, not handed on: an address with a
 * user, a password, a query or a fragment, a model name that is not a plain name.
 */
export function harnessFacts({ githubUrl, githubApiUrl, model } = {}) {
  const address = (value) => {
    if (typeof value !== 'string' || value.length > 400) return null
    let url
    try { url = new URL(value) } catch { return null }
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname && !url.username && !url.password && !url.search && !url.hash ? value.replace(/\/+$/, '') : null
  }
  const out = {}
  if (address(githubUrl)) out.VERTEX_GITHUB_URL = address(githubUrl)
  if (address(githubApiUrl)) out.VERTEX_GITHUB_API_URL = address(githubApiUrl)
  // A name, as a route is named (spark, deepseek/deepseek-chat, llama3:8b): never an address, which could carry a key.
  if (typeof model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(model) && !model.includes('//')) out.VERTEX_MODEL = model
  return out
}

/**
 * The supervisor of the plugins' services. `start(id, {entry, cwd, env, memory, data})` runs
 * `node <cwd>/<entry>` (`env`: the names of the deployment variables it may have; `memory`: its heap
 * in MB, 256 when left out; `data`: true for a folder of its own, or `{adopt: id}` to take over the
 * folder of that name in the gate's own) and keeps it running; `stop(id)` and `stopAll()` end it (a
 * promise, kept once the process is gone); `release(id)` ends it and takes its adopted folder back
 * for the gate (gate/service-data.mjs); `status(id)` says how it is; `endpoint(id)` is
 * `{socketPath, key}` while a process runs, for whoever passes requests on, or null. With
 * `gate: (req, res) => ...` in `start`, the gate answers the program's own calls with it, on a
 * socket in the program's folder (VERTEX_GATE_SOCKET), open while the program runs.
 * `dataDir`: where the programs' folders are; `authDir`: the gate's own folder, where an adopted
 * one is taken from; `publicOrigin`: told to each program as VERTEX_PUBLIC_ORIGIN; `facts`:
 * `{githubUrl, githubApiUrl, model}`, told to each program once checked (harnessFacts).
 * Everything else is for tests: `spawn`, the clock and timers, `dir`, `isRoot`, `account(id)`.
 */
export function createServices({
  spawn = nodeSpawn, log = () => {}, env = process.env, dir = DEFAULT_DIR, node = process.execPath,
  dataDir = DEFAULT_BASE, authDir = null, publicOrigin = '', facts = null,
  isRoot = typeof process.getuid === 'function' && process.getuid() === 0,
  account = (id) => { const uid = serviceUid(id); return { uid, gid: uid } },
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, backoff = BACKOFF, stopMs = STOP_MS,
} = {}) {
  const services = new Map()
  // What is told to every program of the harness itself. What was given and is not told is said once.
  const told = facts ? harnessFacts(facts) : {}
  for (const [key, name] of [['githubUrl', 'VERTEX_GITHUB_URL'], ['githubApiUrl', 'VERTEX_GITHUB_API_URL'], ['model', 'VERTEX_MODEL']]) {
    if (facts && facts[key] !== undefined && facts[key] !== null && facts[key] !== '' && !(name in told)) log(`services: ${name} is not told to the plugins' programs: its value is not a plain ${key === 'model' ? 'name' : 'address'}`)
  }

  const socketOf = (id) => path.join(dir, id, SOCKET_NAME)
  const unlink = (file) => { try { fs.rmSync(file, { force: true }) } catch (e) { log(`service socket ${file} was not removed: ${e.message}`) } }

  /** The env of a service: what the header of this file lists, and nothing else. */
  function childEnv(s) {
    const out = {}
    for (const name of s.names) if (env[name] !== undefined && env[name] !== '') out[name] = env[name]
    for (const name of PASSED) if (env[name]) out[name] = env[name]
    return {
      ...out, ...told, VERTEX_SERVICE_ID: s.id, VERTEX_SERVICE_SOCKET: s.socket, VERTEX_ATTEST_KEY: s.key,
      ...(publicOrigin ? { VERTEX_PUBLIC_ORIGIN: publicOrigin } : {}),
      ...(s.data ? { VERTEX_SERVICE_DATA: s.data.dir } : {}),
      ...(s.gate ? { VERTEX_GATE_SOCKET: s.gateSocket } : {}),
    }
  }
  // The gate's own user: who an adopted folder goes back to (root in the image).
  const self = () => ({ uid: process.getuid(), gid: process.getgid() })

  /** The socket folder, the program's alone: made, or put back to 0700 and to its user. */
  function prepare(s) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o711 })
    const own = path.dirname(s.socket)
    fs.mkdirSync(own, { recursive: true, mode: 0o700 })
    fs.chmodSync(own, 0o700)
    if (isRoot) fs.chownSync(own, s.account.uid, s.account.gid)
    fs.rmSync(s.socket, { force: true })
  }

  /** The gate's end of what the program asks: closed, with every call still open on it, and its socket gone. */
  function closeGate(s) {
    const server = s.gateServer
    s.gateServer = null
    if (!server) return
    try { server.close(); server.closeAllConnections() } catch (e) { log(`service ${s.id}: its gate socket was not closed: ${e.message}`) }
    unlink(s.gateSocket)
  }

  /**
   * Opens the socket the program asks the gate on, before the program starts. It listens at once: a
   * socket that could not be opened is a start that failed. The socket is the program's user's
   * (connecting needs the right to write to it), in a folder that user alone can open.
   */
  function openGate(s) {
    closeGate(s)
    fs.rmSync(s.gateSocket, { force: true })
    const server = http.createServer((req, res) => {
      Promise.resolve().then(() => s.gate(req, res)).catch((e) => {
        log(`service ${s.id}: a call to the gate failed: ${e?.message || e}`)
        if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"The harness could not answer."}') } else res.destroy()
      })
    })
    // A call is sent whole and soon, on a connection that is not kept for long: a program that stalls holds nothing of the gate's.
    server.headersTimeout = 10_000
    server.requestTimeout = 30_000
    server.keepAliveTimeout = 5_000
    server.maxHeadersCount = 40
    server.maxRequestsPerSocket = 1000
    let failed = null
    server.on('error', (e) => { failed = e; log(`service ${s.id}: its gate socket: ${e.message}`) })
    server.listen(s.gateSocket)
    if (!server.listening || failed) {
      try { server.close() } catch { /* never opened */ }
      throw new Error(`its gate socket could not be opened${failed ? `: ${failed.message}` : ''}`)
    }
    server.unref()
    s.gateServer = server
    if (isRoot) fs.chownSync(s.gateSocket, s.account.uid, s.account.gid)
    fs.chmodSync(s.gateSocket, 0o600)
  }

  function relay(s, stream) {
    let rest = ''
    stream?.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop().slice(-4000)
      for (const line of lines) if (line.trim()) log(`service ${s.id}: ${line.slice(0, 4000)}`)
    })
    stream?.on('end', () => { if (rest.trim()) log(`service ${s.id}: ${rest}`) })
  }

  function launch(s) {
    s.timer = null
    s.nextAt = null
    let child
    try {
      prepare(s)
      // Its folder of the data volume: made, taken over from the gate's own the first time, and its user's.
      if (s.data) prepareData({ base: dataDir, id: s.id, adopt: s.data.adopt, owner: isRoot ? s.account : null, log: (line) => log(`service ${s.id}: ${line}`) })
      if (s.gate) openGate(s)
      s.key = crypto.randomBytes(32).toString('base64url')
      // --disable-sigusr1: no debugger a person's agent could attach to (entrypoint.sh).
      child = spawn(node, ['--disable-sigusr1', `--max-old-space-size=${s.memory}`, path.join(s.cwd, s.entry)], {
        cwd: s.cwd, env: childEnv(s), stdio: ['ignore', 'pipe', 'pipe'], ...(isRoot ? { uid: s.account.uid, gid: s.account.gid } : {}),
      })
    } catch (e) {
      return gone(s, null, { error: e.message })
    }
    s.child = child
    s.startedAt = now()
    log(`service ${s.id}: started (pid ${child.pid ?? '?'}${isRoot ? `, uid ${s.account.uid}` : ''})`)
    relay(s, child.stdout)
    relay(s, child.stderr)
    // A program that could not be started at all ('error') ends like one that stopped at once.
    child.once('error', (e) => gone(s, child, { error: e.message }))
    child.once('exit', (code, signal) => gone(s, child, { code, signal }))
  }

  function gone(s, child, how) {
    if (child && s.child !== child) return
    const ran = child ? now() - s.startedAt : 0
    s.child = null
    s.key = null
    s.lastExit = { code: how.code ?? null, signal: how.signal ?? null, error: how.error ?? null, at: now() }
    if (s.killer) { clearTimer(s.killer); s.killer = null }
    // No program, nobody to answer: the calls it left open end with it.
    closeGate(s)
    // The socket of the program that is gone, unless another start of this id already took its place.
    if (services.get(s.id) === s || !services.has(s.id)) unlink(s.socket)
    const said = how.error ? `could not run: ${how.error}` : `stopped (code ${how.code ?? null}, signal ${how.signal ?? null})`
    if (s.stopping) {
      if (services.get(s.id) === s) services.delete(s.id)
      log(`service ${s.id}: ${said}`)
      return void s.settle()
    }
    if (ran >= backoff.stable) s.delay = backoff.min
    const wait = s.delay
    s.delay = Math.min(backoff.max, s.delay * 2)
    s.restarts++
    s.nextAt = now() + wait
    log(`service ${s.id}: ${said}; started again in ${Math.round(wait / 1000)} s`)
    s.timer = setTimer(() => launch(s), wait)
    s.timer?.unref?.()
  }

  function start(id, { entry, cwd, env: names = [], memory = HEAP_MB, data = null, gate = null } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('A service needs the id of its plugin')
    if (typeof entry !== 'string' || !ENTRY.test(entry) || entry.split('/').includes('..')) throw new Error(`The service of ${id} needs an entry inside its plugin, like service.mjs`)
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error(`The service of ${id} needs the folder of its plugin`)
    if (!Array.isArray(names) || names.some((n) => typeof n !== 'string' || !ENV_NAME.test(n))) throw new Error(`The service of ${id} may only be given variables by name`)
    if (gate !== null && gate !== undefined && typeof gate !== 'function') throw new Error(`The service of ${id} is answered by a function of the gate, or not at all`)
    if (!Number.isInteger(memory) || memory < MEMORY.min || memory > MEMORY.max) throw new Error(`The service of ${id} may have from ${MEMORY.min} to ${MEMORY.max} MB of memory, a whole number`)
    // Its folder: its own name under the data folder, and nothing a caller could point elsewhere.
    let folder = null
    if (data !== null && data !== undefined && data !== false) {
      const adopt = data === true ? null : data?.adopt
      if (data !== true && (typeof data !== 'object' || Object.keys(data).some((k) => k !== 'adopt') || adopt !== id)) throw new Error(`The service of ${id} may have a folder of its own (true), or take over the one of its own name ({ adopt: "${id}" })`)
      if (adopt && CORE_NAMES.includes(adopt)) throw new Error(`The service of ${id} cannot take over ${adopt}: that is the harness's own`)
      if (adopt && (typeof authDir !== 'string' || !path.isAbsolute(authDir))) throw new Error(`The service of ${id} cannot take over a folder: this harness did not say where its own are`)
      if (typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) throw new Error(`The service of ${id} has nowhere to keep its files`)
      folder = { dir: path.join(dataDir, id), adopt: adopt ? path.join(authDir, adopt) : null }
    }
    const before = services.get(id)
    // One that runs is left as it is: one service per plugin.
    if (before && !before.stopping) return status(id)
    const socket = socketOf(id)
    if (Buffer.byteLength(socket) > MAX_SOCKET_PATH) throw new Error(`The socket of the service of ${id} has too long a path: ${socket}`)
    const who = account(id)
    if (isRoot) {
      if (!Number.isSafeInteger(who?.uid) || !Number.isSafeInteger(who?.gid) || who.uid <= 0 || who.gid <= 0) throw new Error(`The service of ${id} has no user to run as: it is never run as root`)
      if (RESERVED_UIDS.has(who.uid) || RESERVED_UIDS.has(who.gid)) throw new Error(`The service of ${id} would run under uid ${who.uid}, which is another account's: it is not started`)
      const same = [...services.values()].find((o) => o.id !== id && o.account.uid === who.uid)
      if (same) throw new Error(`The service of ${id} would run under the same user (uid ${who.uid}) as the service of ${same.id}: it is not started`)
    }
    let settle
    const done = new Promise((resolve) => { settle = resolve })
    const s = { id, entry, cwd, names: [...names], memory, data: folder, gate: gate ?? null, gateSocket: path.join(dir, id, GATE_SOCKET_NAME), gateServer: null, socket, account: who, key: null, child: null, timer: null, killer: null, nextAt: null, delay: backoff.min, restarts: 0, startedAt: null, lastExit: null, stopping: false, done, settle }
    services.set(id, s)
    // The one before is still going away: this one starts once it is gone, so it never loses its socket to it.
    if (before) before.done.then(() => { if (services.get(id) === s && !s.stopping) launch(s) })
    else launch(s)
    return status(id)
  }

  function stop(id) {
    const s = services.get(id)
    if (!s) return Promise.resolve()
    if (s.stopping) return s.done
    s.stopping = true
    if (s.timer) { clearTimer(s.timer); s.timer = null }
    s.nextAt = null
    if (!s.child) {
      services.delete(id)
      closeGate(s)
      unlink(s.socket)
      s.settle()
      return s.done
    }
    const child = s.child
    try { child.kill('SIGTERM') } catch { /* already gone: its exit says so */ }
    s.killer = setTimer(() => { try { child.kill('SIGKILL') } catch { /* gone */ } }, stopMs)
    s.killer?.unref?.()
    return s.done
  }

  function status(id) {
    const s = services.get(id)
    if (!s || s.stopping) return { id, state: 'stopped', pid: null, since: null, restarts: s?.restarts ?? 0, lastExit: s?.lastExit ?? null, nextAt: null, socket: socketOf(id), uid: null }
    return { id, state: s.child ? 'running' : 'waiting', pid: s.child?.pid ?? null, since: s.child ? s.startedAt : null, restarts: s.restarts, lastExit: s.lastExit, nextAt: s.nextAt, socket: s.socket, uid: isRoot ? s.account.uid : null }
  }

  /**
   * Ends the program of `id` for good and, once it is gone, takes the folder it adopted back for the
   * gate (the folder itself, not what it holds): the plugin's module may write there again. Asked
   * again, or for a program that never ran, it only looks. Nothing is done while a new start of `id` runs.
   */
  function release(id) {
    return stop(id).then(() => {
      const now = services.get(id)
      if ((now && !now.stopping) || !isRoot || typeof id !== 'string' || !ID.test(id)) return
      try { handBack({ dir: path.join(dataDir, id), owner: self(), log: (line) => log(`service ${id}: ${line}`) }) } catch (e) { log(`service ${id}: its folder was not taken back: ${e.message}`) }
    })
  }

  return {
    /** What every program is told of the harness itself (harnessFacts): the names and their checked values. */
    facts: () => ({ ...told }),
    dir, dataDir, start, stop, release, status,
    stopAll: () => Promise.all([...services.keys()].map((id) => stop(id))).then(() => {}),
    /** Where the running program of `id` listens and the key of this start, or null: nothing runs. */
    endpoint(id) {
      const s = services.get(id)
      return s && s.child && !s.stopping && s.key ? { socketPath: s.socket, key: s.key } : null
    },
    ids: () => [...services.keys()],
  }
}
