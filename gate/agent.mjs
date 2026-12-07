// A dsh of a plugin's own, run by the gate as it runs a person's.
//
// A plugin whose block declares an `agent` (gate/declared-gate.mjs) gets one more dsh: not a
// person's, with a Linux user, folders and a loopback port of its own. The plugin ships no code
// that runs in the gate for it: the account, the folders, the profile, the process and the key
// below are all made here, from what the approved block says.
//
//   who      the user h199000 (AGENT_UID), never root and never a person's: below every person's
//            uid (200001 up, gate/users.mjs) and kept out of the plugins' own programs' range
//            (gate/services.mjs RESERVED_UIDS). One number, so one agent per harness: a second
//            plugin's is refused (gate/plugins.mjs loadPlugins says so)
//   folders  <base>/<the plugin's id>/home and /dsh (its HOME and DSH_HOME), and the folders its
//            block names beside them, each 0700 and its user's. <base> is /data (VERTEX_AGENTS_DIR)
//   profile  `web` in its own DSH_HOME, prepared before each start by gate/agent-setup.mjs, run as
//            that user: the model as for a person (profile.patch.yml), and the bundles the block
//            lists, linked. No bundle of the harness or of another plugin is linked by itself
//   env      what every dsh gets of the deployment (gate/users.mjs passEnv: the model route), the
//            compute broker's variables for `<id>[bot]` (no GitHub login has brackets, so no person
//            shares its usage and limits), the deployment variables its block names, and:
//            HARNESS_USER           the plugin's id
//            VERTEX_AGENT_ID        the plugin's id
//            VERTEX_PUBLIC_ORIGIN, VERTEX_GITHUB_URL, VERTEX_GITHUB_API_URL
//                                   as a plugin's own program is told them (gate/services.mjs)
//            VERTEX_ADMINS          with "admins": the logins of the admins, comma separated, as
//                                   they are when it starts
//            <a folder's "env">     where that folder is
//            <"key".env>            a key made at each start of the gate (below)
//   key      with "key" in the block: 24 random bytes only the gate and the agent's process know
//            (its environment is readable by its own user only). The gate adds it, as the header
//            the block names, to the requests of an admin who looks at the agent under the paths
//            the block lists, so a bundle there can tell them from a person's agent calling it on
//            the loopback
//   started  when an admin opens it; at the gate's start with "boot" (always, or once a file of
//            its folders exists); after it stopped by itself, after 10 s, doubling up to 5 min
//
// Several copies. A block whose "agent" has "copies" runs that dsh several times over, one copy per
// name an admin adds on the agent's page (a repository, say), and none until one is added. What a copy
// is, is kept with the approvals (gate/plugin-store.mjs `copies`): its name, its port and its user.
//
//   who      a user of its own per copy, h189001 to h189031 (AGENT_COPY_UIDS), below the whole
//            range of the plugins' own programs (190000 up, gate/services.mjs): a number of that
//            range may own what a program left in its data folder, and a copy given it could read
//            that. A process can read the files and the
//            environment of any process of its own uid, so two copies never share one. A name keeps
//            its number after it is removed, so the folder it left is still its own when it is added
//            again, and never another copy's
//   folders  <base>/<the plugin's id>/<the copy's name>/home, /dsh and the block's folders. The
//            folder <base>/<the plugin's id> is then the harness's own (root's, 0711): a copy can
//            go through it to its own folder and can neither list it nor put anything in the place
//            of another copy's
//   port     its own, given when it is added: the block's "port" or the next free one above it
//   env      as above with HARNESS_USER <id>:<name>, VERTEX_AGENT_ID the plugin's id and
//            VERTEX_AGENT_COPY the copy's name; its model requests are counted as `<id>:<name>[bot]`
//   key      its own, made at each start of the gate
//   boot     asked of each copy, in that copy's folders

import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The uid, and gid, of the one agent a harness runs: the Superagent's own since before this file. */
export const AGENT_UID = 199000
/**
 * The uids, and gids, of the copies of an agent, one each. Never AGENT_UID: what the one agent of a
 * block without "copies" left in the plugin's folder stays out of every copy's reach. And none of
 * the range a plugin's program is numbered in (190000 to 199999): no program ever ran, or left
 * files, under one of these, and none ever will.
 */
export const AGENT_COPY_UIDS = { min: 189001, max: 189031 }
/** How many copies a block may ask for at most: each has a port of AGENT_PORTS. */
export const AGENT_COPIES_MAX = 16
/** The name of a copy, chosen by an admin: a folder name and a part of an address. */
export const COPY_KEY = /^[a-z0-9][a-z0-9-]{0,30}$/
/** The loopback ports an agent may listen on: above the first admin's (3080), below every other person's (3101 up). */
export const AGENT_PORTS = { min: 3081, max: 3100 }
/** The bundles of the harness itself an agent's profile may link, by folder name. */
export const AGENT_CORE_BUNDLES = Object.freeze(['llm-stream-retry', 'compute-queue'])
/** The folders of the data volume that are the harness's own: no agent is named after one. */
export const DATA_NAMES = Object.freeze(['auth', 'users', 'home', 'dsh', 'plugins', 'backup', 'backups'])
export const DEFAULT_BASE = '/data'
export const BACKOFF = { min: 10_000, max: 300_000 }
const SETUP = fileURLToPath(new URL('./agent-setup.mjs', import.meta.url))
const SHIP = fileURLToPath(new URL('..', import.meta.url)).replace(/\/+$/, '')
const ON = /^(?:1|on|true|yes)$/i

const under = (root, file) => file === root || file.startsWith(root + path.sep)

/**
 * The agents of the plugins (one plugin's at most). `set(id, plan)` makes the agent of a block that runs
 * known, and starts it when its "boot" says so; `remove(id)` stops it. `ensure(id, {force})` is its
 * running dsh (`{port, token, generation}`, as gate/users.mjs ensureDsh), started if needed.
 *
 * With `plan.copies`, `set` starts nothing: `copy(id, {key, port, uid})` makes one copy known (and
 * starts it when "boot" says so), `drop(id, key)` stops one and forgets it, `copies(id)` names the
 * ones known, and `ensure`, `running`, `key` and `status` take the copy's name last.
 *
 * `plan`: the checked "agent" of the block (name, port, on, folders, bundles, env, key, admins,
 * boot) with `pluginDir`, the folder of the plugin as it is installed.
 * `passEnv()`: what every dsh gets of the deployment. `runtimeEnv(who)` and `revoke(who)`: the
 * compute broker's variables for `who` ({uid, login, role}), and their end. `admins()`: the logins
 * of the admins. `facts`: {publicOrigin, githubUrl, githubApiUrl}.
 */
export function createAgents({
  env = process.env, log = () => {}, publicHost = 'localhost', base = env.VERTEX_AGENTS_DIR || DEFAULT_BASE,
  setup = SETUP, ship = SHIP, contextSync = env.HARNESS_CONTEXT_SYNC || '/opt/harness/context-sync.mjs',
  passEnv = () => ({}), runtimeEnv = () => ({}), revoke = () => {}, admins = () => [], facts = {},
  isRoot = typeof process.getuid === 'function' && process.getuid() === 0,
  spawn = nodeSpawn, spawnSync = nodeSpawnSync, now = () => Date.now(), startMs = 120_000, setupMs = 180_000, backoff = BACKOFF,
} = {}) {
  // id -> { id, plan, enabled, members }: `members` holds the one agent under '', or each copy under its name.
  const agents = new Map()
  let stopping = false
  const asUser = (a) => (isRoot ? { uid: a.uid, gid: a.uid } : {})

  function ensureAccount(a) {
    if (!isRoot) return
    if (spawnSync('getent', ['passwd', String(a.uid)]).status === 0) return
    spawnSync('groupadd', ['-g', String(a.uid), a.user])
    const r = spawnSync('useradd', ['-M', '-N', '-u', String(a.uid), '-g', String(a.uid), '-d', a.home, '-s', '/bin/bash', '-c', `harness ${a.id}${a.copy ? ` ${a.copy}` : ''}`, a.user], { encoding: 'utf8' })
    if (r.status !== 0 && !/already exists/.test(r.stderr)) throw new Error(`useradd ${a.user}: ${String(r.stderr).trim()}`)
  }
  /**
   * The folder the copies' folders are in: the harness's own, so that no copy can put anything in the
   * place of another's folder, and open to go through (0711) and not to list. One that the single
   * agent of an earlier block owned is taken back; what that agent left in it stays that user's.
   */
  function ensureShared(dir) {
    fs.mkdirSync(path.dirname(dir), { recursive: true })
    let st = null
    try { st = fs.lstatSync(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
    if (st && !st.isDirectory()) throw new Error(`${dir} is not a folder: the agent is not started`)
    if (!st) fs.mkdirSync(dir, { mode: 0o711 })
    if (isRoot) fs.lchownSync(dir, 0, 0)
    fs.chmodSync(dir, 0o711)
  }
  /**
   * The agent's root folder. The folder it is in is the harness's own, so the agent cannot put anything
   * else in its place; a link or a file found there is refused all the same, and ownership is given to
   * the folder itself, never to what a link leads to.
   */
  function ensureRoot(dir, uid) {
    fs.mkdirSync(path.dirname(dir), { recursive: true })
    let st = null
    try { st = fs.lstatSync(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
    if (st && !st.isDirectory()) throw new Error(`${dir} is not a folder: the agent is not started`)
    if (!st) fs.mkdirSync(dir, { mode: 0o700 })
    if (isRoot) fs.lchownSync(dir, uid, uid)
    fs.chmodSync(dir, 0o700)
  }
  /**
   * The folders inside it. Everything in the root folder is the agent's to replace, by a link too, so
   * the gate touches none of it as root: the folders are made as the agent, which can only reach what
   * is its own already.
   */
  function ensureInside(a, dirs) {
    if (!isRoot) {
      for (const dir of dirs) { fs.mkdirSync(dir, { recursive: true }); fs.chmodSync(dir, 0o700) }
      return
    }
    const r = spawnSync('mkdir', ['-p', '-m', '700', '--', ...dirs], { ...asUser(a), encoding: 'utf8' })
    if (r.status !== 0) throw new Error(`the folders of the agent could not be made: ${String(r.stderr ?? '').trim() || `mkdir ended with ${r.status}`}`)
  }

  /** The folder of a bundle the block lists: inside the plugin as it is installed (a link that leads out of it is not taken), or one of the harness's own. */
  function bundleDir(a, b) {
    if (b.core) return path.join(ship, b.core)
    const root = fs.realpathSync(a.plan.pluginDir)
    const dir = fs.realpathSync(path.join(root, b.dir))
    if (!under(root, dir)) throw new Error(`the bundle ${b.dir} leads out of the plugin`)
    return dir
  }

  function childEnv(a) {
    const { plan } = a
    const out = {
      ...passEnv(),
      ...runtimeEnv(a.who),
      HOME: a.home,
      DSH_HOME: a.dshHome,
      USER: a.user,
      LOGNAME: a.user,
      SHELL: '/bin/bash',
      HARNESS_USER: a.tag,
      VERTEX_AGENT_ID: a.id,
      ...(a.copy ? { VERTEX_AGENT_COPY: a.copy } : {}),
    }
    for (const [name, value] of [['VERTEX_PUBLIC_ORIGIN', facts.publicOrigin], ['VERTEX_GITHUB_URL', facts.githubUrl], ['VERTEX_GITHUB_API_URL', facts.githubApiUrl]]) if (value) out[name] = String(value)
    if (plan.admins) out.VERTEX_ADMINS = admins().join(',')
    for (const name of plan.env) if (env[name] !== undefined && env[name] !== '') out[name] = env[name]
    for (const f of plan.folders) if (f.env) out[f.env] = path.join(a.root, f.name)
    if (plan.key) out[plan.key.env] = a.key
    return out
  }

  const relay = (a, stream, out, onToken) => {
    let buf = ''
    stream.on('data', (chunk) => {
      buf += chunk.toString()
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        const m = line.match(/[?&]token=([A-Za-z0-9_\-]+)/)
        if (m) onToken(m[1])
        out.write(`[${a.tag}] ${m ? line.replace(m[1], '<masked>') : line}\n`)
      }
    })
  }

  function kill(p, sig = 'SIGTERM') {
    if (p.child && p.child.exitCode === null) {
      try { process.kill(-p.child.pid, sig) } catch { try { p.child.kill(sig) } catch {} }
      if (sig !== 'SIGKILL') setTimeout(() => { if (p.child.exitCode === null) kill(p, 'SIGKILL') }, 8000).unref?.()
    }
    try { p.sync?.kill(sig) } catch {}
  }

  /** After a failure: back after a pause that grows while it keeps failing. */
  function later(a) {
    Promise.resolve().then(() => revoke(a.who)).catch((e) => log(`agent ${a.tag}: compute revoke: ${e.message}`))
    if (stopping || a.gone || (a.restartTimer && a.restartAt)) return
    const wait = a.restartDelay
    a.restartDelay = Math.min(a.restartDelay * 2, backoff.max)
    a.restartAt = now() + wait
    log(`agent ${a.tag}: its dsh restarts in ${Math.round(wait / 1000)} s`)
    a.restartTimer = setTimeout(() => { a.restartAt = 0; a.restartTimer = null; start(a, { force: true }).catch((err) => log(`agent ${a.tag}: ${err.message}`)) }, wait)
    a.restartTimer.unref?.()
  }

  /**
   * The running dsh, started if needed. While it waits to restart after a failure, a request is
   * refused (no start per page load); `force` (an admin's Open, the timer itself) starts it now.
   */
  function start(a, { force = false } = {}) {
    if (!a.group.enabled) return Promise.reject(new Error(`${a.plan.name} is off on this deployment${a.plan.on ? ` (${a.plan.on.env})` : ''}.`))
    if (stopping || a.gone) return Promise.reject(new Error('The harness is stopping.'))
    if (a.proc) return a.proc.ready
    if (a.restartAt && !force) return Promise.reject(new Error(`${a.plan.name} stopped; it restarts in ${Math.max(1, Math.round((a.restartAt - now()) / 1000))} s.`))
    clearTimeout(a.restartTimer)
    a.restartTimer = null
    a.restartAt = 0
    const p = { child: null, sync: null, token: null, startedAt: now() }
    a.proc = p
    p.ready = run(a, p).catch((e) => {
      if (a.proc === p) {
        a.proc = null
        kill(p)
        later(a)
      }
      throw e
    })
    p.ready.catch(() => {})
    return p.ready
  }

  async function run(a, p) {
    const { plan } = a
    ensureAccount(a)
    if (a.copy) ensureShared(path.dirname(a.root))
    ensureRoot(a.root, a.uid)
    ensureInside(a, [a.home, a.dshHome, ...plan.folders.map((f) => path.join(a.root, f.name))])
    const e = childEnv(a)
    // What the setup does, said by the gate and by nothing the plugin ships: the bundles to link, each with
    // the settings its row is first written with.
    const bundles = []
    for (const b of plan.bundles) {
      let dir
      try { dir = bundleDir(a, b) } catch (err) { log(`agent ${a.tag}: the bundle ${b.dir ?? b.core} is left out: ${err.message}`); continue }
      const config = Object.fromEntries(Object.entries(b.config ?? {}).map(([k, v]) => [k, v && typeof v === 'object' ? path.join(a.root, v.folder) : v]))
      bundles.push({ dir, ...(b.row ? { row: b.row } : {}), ...(Object.keys(config).length ? { config } : {}) })
    }
    const status = await new Promise((resolve) => {
      const child = spawn(process.execPath, [setup], { env: { ...e, VERTEX_AGENT_PLAN: JSON.stringify({ id: a.id, seed: path.join(ship, 'profile.patch.yml'), bundles }) }, cwd: a.home, stdio: ['ignore', 'pipe', 'pipe'], ...asUser(a) })
      const timer = setTimeout(() => child.kill('SIGKILL'), setupMs)
      relay(a, child.stdout, process.stdout, () => {})
      relay(a, child.stderr, process.stderr, () => {})
      child.on('error', () => resolve('error'))
      child.on('exit', (code, signal) => (clearTimeout(timer), resolve(code ?? signal)))
    })
    // The gate began to stop, or the block went off, while the setup ran: its dsh is not started.
    if (stopping || a.gone) throw new Error(`the harness is stopping: no dsh for ${plan.name}`)
    if (status !== 0) throw new Error(`profile setup for ${plan.name} failed (${status})`)
    const args = ['--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', String(a.port), '--public-url', `https://${publicHost}/`, '--trusted-host', publicHost]
    const child = spawn('dsh', args, { env: e, cwd: path.join(a.home, 'workspace'), stdio: ['ignore', 'pipe', 'pipe'], detached: true, ...asUser(a) })
    p.child = child
    log(`agent ${a.tag}: started its dsh (uid ${a.uid}, port ${a.port})`)
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${plan.name} did not start in ${Math.round(startMs / 1000)} s`)), startMs)
      const onToken = (t) => {
        p.token = t
        clearTimeout(timer)
        a.restartDelay = backoff.min
        resolve({ port: a.port, token: t, generation: `${p.startedAt}:${child.pid}` })
      }
      relay(a, child.stdout, process.stdout, onToken)
      relay(a, child.stderr, process.stderr, onToken)
      child.on('error', (err) => { clearTimeout(timer); reject(new Error(`${plan.name} could not run: ${err.message}`)) })
      child.on('exit', (code, signal) => {
        clearTimeout(timer)
        log(`agent ${a.tag}: its dsh exited (code ${code}, signal ${signal})`)
        try { p.sync?.kill('SIGTERM') } catch {}
        reject(new Error(`${plan.name} exited`))
        if (a.proc !== p) return
        // It stopped by itself.
        a.proc = null
        later(a)
      })
    })
    if (contextSync && fs.existsSync(contextSync) && e.LITELLM_BASE_URL) {
      const sync = spawn(process.execPath, [contextSync], { env: e, stdio: ['ignore', 'pipe', 'pipe'], ...asUser(a) })
      relay(a, sync.stdout, process.stdout, () => {})
      relay(a, sync.stderr, process.stderr, () => {})
      p.sync = sync
    }
    return ready
  }

  const live = (a) => (a?.proc?.token && a.proc.child?.exitCode === null ? { port: a.port, token: a.proc.token, generation: `${a.proc.startedAt}:${a.proc.child.pid}` } : null)

  function halt(a, sig = 'SIGTERM') {
    a.gone = true
    clearTimeout(a.restartTimer)
    a.restartTimer = null
    a.restartAt = 0
    const p = a.proc
    a.proc = null
    if (p) {
      kill(p, sig)
      Promise.resolve().then(() => revoke(a.who)).catch((e) => log(`agent ${a.tag}: compute revoke: ${e.message}`))
    }
  }

  /** Whether "boot" says the agent starts with the gate: always, or once a file of its folders exists. */
  function due(a) {
    const { boot } = a.plan
    if (boot === true) return true
    if (typeof boot !== 'string') return false
    try { return fs.statSync(path.join(a.root, boot)).isFile() } catch { return false }
  }

  /** One agent of a plugin: the only one (`copy` null), or a copy with its own folder, port and user. */
  function member(group, copy, port, uid) {
    const { id, plan } = group
    const tag = copy ? `${id}:${copy}` : id
    const root = copy ? path.join(base, id, copy) : path.join(base, id)
    return {
      id, copy, tag, plan, group, root, home: path.join(root, 'home'), dshHome: path.join(root, 'dsh'), port, uid, user: `h${uid}`,
      who: { uid, login: `${tag}[bot]`, role: 'member' },
      key: crypto.randomBytes(24).toString('hex'),
      proc: null, gone: false, restartDelay: backoff.min, restartTimer: null, restartAt: 0,
    }
  }
  /** Known from now on, and back by itself when its block says so. */
  function join(group, a) {
    group.members.set(a.copy ?? '', a)
    if (group.enabled && !stopping && due(a)) start(a).catch((e) => log(`agent ${a.tag}: ${e.message}`))
  }
  const of = (id, copy) => agents.get(id)?.members.get(copy ?? '') ?? null
  const NOT = { running: false, starting: false, startedAt: null, restartsAt: null }

  return {
    /** The id of the plugin whose agent is known, or null. */
    id: () => agents.keys().next().value ?? null,
    /**
     * The agent of a block that runs. Known already, it is left as it is. Throws when another plugin's
     * agent is known: the users kept for agents are one plugin's. With "copies" in the plan nothing is
     * started here: each copy is made known by `copy`.
     */
    set(id, plan) {
      if (agents.has(id)) return
      const other = agents.keys().next().value
      if (other !== undefined) throw new Error(`The harness runs one agent, and it is the plugin ${other}'s`)
      const group = { id, plan, enabled: plan.on ? ON.test(String(env[plan.on.env] ?? '')) : true, members: new Map() }
      agents.set(id, group)
      if (!plan.copies) join(group, member(group, null, plan.port, AGENT_UID))
    },
    /**
     * One copy of the agent of a block with "copies", as an admin added it: `{key, port, uid}`. Known
     * already, it is left as it is. Throws for a copy that is not one: a name, a port or a user that is
     * out of what copies are given, or that another copy has.
     */
    copy(id, { key, port, uid } = {}) {
      const group = agents.get(id)
      if (!group?.plan.copies) throw new Error('No such agent has copies.')
      if (group.members.has(key)) return
      if (typeof key !== 'string' || !COPY_KEY.test(key)) throw new Error('The name of a copy is lowercase letters, digits and dashes.')
      if (!Number.isInteger(port) || port < AGENT_PORTS.min || port > AGENT_PORTS.max) throw new Error(`The copy ${key} has no port an agent may listen on`)
      if (!Number.isInteger(uid) || uid < AGENT_COPY_UIDS.min || uid > AGENT_COPY_UIDS.max) throw new Error(`The copy ${key} has no user of the ones kept for copies`)
      for (const o of group.members.values()) {
        if (o.port === port) throw new Error(`The copy ${key} would listen on the port of the copy ${o.copy}`)
        if (o.uid === uid) throw new Error(`The copy ${key} would run under the user of the copy ${o.copy}`)
      }
      join(group, member(group, key, port, uid))
    },
    /** A copy an admin removed: stopped, and no longer known. Its folder stays. */
    drop(id, key) {
      const group = agents.get(id)
      const a = group?.plan.copies ? group.members.get(key) : null
      if (!a) return
      group.members.delete(key)
      halt(a)
    },
    /** The names of the copies that are known. */
    copies: (id) => (agents.get(id)?.plan.copies ? [...agents.get(id).members.keys()] : []),
    /** The block no longer runs: its agent, or every copy of it, is stopped, and no longer known. */
    remove(id) {
      const group = agents.get(id)
      if (!group) return
      agents.delete(id)
      for (const a of group.members.values()) halt(a)
    },
    known: (id) => agents.has(id),
    enabled: (id) => Boolean(agents.get(id)?.enabled),
    ensure(id, options, copy) {
      const a = of(id, copy)
      return a ? start(a, options) : Promise.reject(new Error('No such agent runs.'))
    },
    running: (id, copy) => live(of(id, copy)),
    /** The key of this start of the gate, for the header the block names, or null. */
    key: (id, copy) => { const a = of(id, copy); return a?.plan.key ? a.key : null },
    /** What the agent's page shows: whether it is on, runs, starts, or waits to start again. */
    status(id, copy) {
      const a = of(id, copy)
      if (!a) return { enabled: Boolean(agents.get(id)?.enabled), ...NOT }
      const up = live(a)
      return { enabled: a.group.enabled, running: Boolean(up), starting: Boolean(a.proc && !up), startedAt: up ? new Date(a.proc.startedAt).toISOString() : null, restartsAt: a.restartAt ? new Date(a.restartAt).toISOString() : null }
    },
    /** The gate stops: every agent ends, and none is started again. */
    stopAll(sig = 'SIGTERM') {
      stopping = true
      for (const group of agents.values()) for (const a of group.members.values()) halt(a, sig)
      agents.clear()
    },
  }
}
