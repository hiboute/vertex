// People and their dsh processes.
//
// Everyone who may sign in has a record in /data/auth/users.json, keyed by
// lowercase GitHub login, with their GitHub id once they first sign in (a
// renamed or recreated account with the same login does not inherit access).
// Admins (role `admin`) manage the list from Settings > User access (the
// harness-account bundle); the logins in VERTEX_ADMINS are admins that
// nobody can remove or demote. Teams (/data/auth/teams.json) group people.
//
// Each person gets their own dsh on their own loopback port, running as their
// own Linux user, with their own DSH_HOME (sessions, settings, plugins) and
// HOME (git config, repositories, workspace). Folders are 0700, so one
// person's agent cannot read another's files or token. The first admin, named
// by VERTEX_LEGACY_USER, keeps the layout the harness had before sign-in
// existed (uid 1000, /data/dsh, /data/home, port 3080), so their sessions and
// worktrees, which store absolute paths, stay where they are.
//
// A person's dsh starts on their first request after the gate starts, and
// keeps running (agents finish their work with the tab closed). Removing a
// person stops it.

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { readJson, writeJson } from './store.mjs'
import { createDshAuth, untilSignIn } from './gate-auth.mjs'

const env = process.env
const log = (...a) => console.log(new Date().toISOString(), 'gate:', ...a)

// The settings were HARNESS_*; those names are still read when the VERTEX_* one is unset.
export const ADMINS = (env.VERTEX_ADMINS || env.HARNESS_ADMINS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
const LEGACY = (env.VERTEX_LEGACY_USER || env.HARNESS_LEGACY_USER || '').trim().toLowerCase()
const USERS_ROOT = env.VERTEX_USERS_DIR || env.HARNESS_USERS_DIR || '/data/users'
const LEGACY_HOME = env.VERTEX_LEGACY_HOME || env.HARNESS_LEGACY_HOME || '/data/home'
const LEGACY_DSH = env.VERTEX_LEGACY_DSH_HOME || env.HARNESS_LEGACY_DSH_HOME || '/data/dsh'
const LEGACY_UID = Number(env.VERTEX_LEGACY_UID || env.HARNESS_LEGACY_UID || 1000)
const FIRST_UID = 200001
const FIRST_PORT = 3101
const LEGACY_PORT = Number(env.DSH_PORT || 3080)
const SETUP = env.VERTEX_PROFILE_SETUP || env.HARNESS_PROFILE_SETUP || '/opt/harness/profile-setup.sh'
const ROADMAP = env.VERTEX_INSTALL_ROADMAP || '/opt/harness/install-roadmap.mjs'
const CONTEXT_SYNC = env.VERTEX_CONTEXT_SYNC || env.HARNESS_CONTEXT_SYNC || '/opt/harness/context-sync.mjs'
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0

// Gate-owned runtime capabilities are minted for each person. They grant only
// that person's scheduler access and carry no human operator authority.
let runtimeEnvironmentFor = () => ({})
let revokeRuntime = () => {}
export function configureRuntimeEnvironment(environmentFor, revoke = () => {}) {
  if (typeof environmentFor !== 'function' || typeof revoke !== 'function') throw new TypeError('Runtime environment hooks must be functions')
  runtimeEnvironmentFor = environmentFor
  revokeRuntime = revoke
}

// Environment a person's dsh gets: the model route and nothing that belongs
// to the deployment (no GitHub App key, no Access settings).
const PASS_ENV = [
  'PATH', 'LANG', 'LC_ALL', 'TZ', 'NODE_ENV',
  'LITELLM_API_KEY', 'LITELLM_BASE_URL', 'LITELLM_PUBLIC_BASE_URL', 'LITELLM_MODEL',
  'CONTEXT_WINDOW_CAP', 'CONTEXT_SYNC_SECONDS',
  // Dictation in the composer (the voice plugin's index.js): the speech model's name, and
  // its own route or key when the deployment sets them.
  'VOICE_STT_MODEL', 'VOICE_BASE_URL', 'VOICE_API_KEY',
  // The optional second model: its own LiteLLM key, limited to that model.
  'SECOND_MODEL', 'SECOND_MODEL_API_KEY', 'SECOND_MODEL_NAME',
  // fetch-timeouts.mjs (preloaded through NODE_OPTIONS) and the LiteLLM
  // providers' timeouts that context-sync.mjs keeps.
  'NODE_OPTIONS', 'FETCH_TIMEOUT_MS', 'STREAM_IDLE_TIMEOUT_MS',
  // The admin's brand folder: vertex-brand's host half reads the product name there.
  'VERTEX_BRAND_DIR',
  // The plugins an admin installed for everyone (gate/plugin-shared.mjs), which install-roadmap.mjs links in.
  'VERTEX_PLUGIN_COPIES_DIR',
  // The node_modules folder that holds dsh (the Dockerfile: npm's global root
  // or the fork's tarballs), where context-sync.mjs takes dsh's `yaml` from.
  'DSH_NODE_MODULES',
  // project-memory/vault.js: the Obsidian vault a project's knowledge goes to by default.
  'PROJECT_MEMORY_VAULT',
  // shell/bash-env.sh: per-person install paths, and the variables of the session's
  // environment (the environments bundle of the runners plugin), in every agent shell command.
  'BASH_ENV',
  // Where the image's own plugins are (gate/plugins.mjs), so profile-setup.sh links the bundles of the same ones
  // the gate loads.
  'VERTEX_PLUGINS_DIR',
  // The plugin indexes profile-setup.sh lists once in each person's Discover (install-roadmap.mjs).
  'VERTEX_PLUGIN_INDEXES',
]

// What the plugins people install from an index read, handed to admins only: the addresses and
// keys of the deployment's own services (Coder's address, Nod, OpenBot, the Spark Console, Steel's admin
// viewer, the studio, Voicebox). A member's dsh never gets one; each person adds their own key in
// the plugin's settings where a plugin offers that (Steel, Coder). The list is fixed here, not read from the plugins, so a plugin
// a person installs never decides which of the deployment's variables reach a dsh.
export const ADMIN_ENV = [
  'CODER_URL',
  'NOD_URL', 'NOD_PUBLIC_HOST', 'NOD_AUTH_TOKEN',
  'OPENBOT_URL', 'OPENBOT_PUBLIC_HOST', 'OPENBOT_API_KEY',
  'COMPUTER_URL', 'COMPUTER_TOKEN', 'COMPUTER_MCP_URL',
  'SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN', 'SPARK_CONSOLE_ACCESS_ID', 'SPARK_CONSOLE_ACCESS_SECRET',
  'STEEL_API_URL', 'STEEL_VIEWER_URL', 'STEEL_MCP_URL',
  'STUDIO_CONSOLE_URL', 'STUDIO_CONSOLE_TOKEN', 'STUDIO_MAX_GB', 'STUDIO_COMFY_URL', 'STUDIO_COMFY_PAIR_URL', 'STUDIO_PAIR',
  'VOICEBOX_URL', 'VOICEBOX_TOKEN', 'VOICEBOX_MCP_URL', 'VOICEBOX_MCP_KEY', 'VOICE_RECIPE',
  // The key of the `cloud` provider rows older images wrote into the first admin's profile (nothing creates them any
  // more; other providers are added in Settings). Those rows call LiteLLM straight, not the gate's model route.
  'SUBAGENT_API_KEY',
]

// ------------------------------------------------------------------ registry
let db = null
function load() {
  if (db) return db
  db = readJson('users.json', { users: {}, nextUid: FIRST_UID, nextPort: FIRST_PORT })
  let changed = false
  for (const login of ADMINS) {
    // Own entries only: an admin can be called `constructor`. `__proto__` is no GitHub login, and no key to write.
    if (login === '__proto__') continue
    const u = Object.hasOwn(db.users, login) ? db.users[login] : null
    if (!u) {
      db.users[login] = blank(login, 'admin', 'VERTEX_ADMINS')
      changed = true
    } else if (u.role !== 'admin') {
      u.role = 'admin'
      changed = true
    }
  }
  for (const u of Object.values(db.users)) changed = place(u) || changed
  if (changed) save()
  return db
}
const save = () => writeJson('users.json', db)

function blank(login, role, addedBy) {
  return { login, id: null, name: login, avatar: null, role, addedBy, addedAt: new Date().toISOString(), lastSeen: null }
}

/** Give a record its uid, port and folders, once. */
function place(u) {
  if (u.uid) return false
  if (u.login === LEGACY) {
    Object.assign(u, { uid: LEGACY_UID, port: LEGACY_PORT, home: LEGACY_HOME, dshHome: LEGACY_DSH, legacy: true })
  } else {
    const root = path.join(USERS_ROOT, u.login)
    Object.assign(u, { uid: db.nextUid++, port: db.nextPort++, home: path.join(root, 'home'), dshHome: path.join(root, 'dsh'), legacy: false })
  }
  return true
}

const publicView = (u) => ({
  login: u.login, id: u.id, name: u.name, avatar: u.avatar, role: u.role,
  addedBy: u.addedBy, addedAt: u.addedAt, lastSeen: u.lastSeen,
  protected: ADMINS.includes(u.login), running: Boolean(procs.get(u.login)?.up),
  teams: teamsOf(u.login),
})

export function listUsers() {
  return Object.values(load().users).map(publicView).sort((a, b) => (a.role === b.role ? a.login.localeCompare(b.login) : a.role === 'admin' ? -1 : 1))
}

// Own entries only: `constructor` or `__proto__` as a login is nobody.
export const getUser = (login) => { const key = String(login || '').toLowerCase(), all = load().users; return (Object.hasOwn(all, key) && all[key]) || null }

/** The record a GitHub identity signs in as, or null when not allowed. */
export function matchGithubUser(gh) {
  const users = Object.values(load().users)
  const byId = users.find((u) => u.id === gh.id)
  if (byId) return byId
  const byLogin = users.find((u) => u.login === gh.login.toLowerCase())
  if (byLogin && (byLogin.id === null || byLogin.id === gh.id)) return byLogin
  return null
}

/** Record what GitHub says about a person when they sign in. */
export function recordSignIn(u, gh) {
  const rec = load().users[u.login]
  Object.assign(rec, { id: gh.id, name: gh.name, avatar: gh.avatar, lastSeen: new Date().toISOString() })
  save()
  return rec
}

export function touch(u) {
  const now = Date.now()
  if (u.lastSeen && now - Date.parse(u.lastSeen) < 10 * 60_000) return
  u.lastSeen = new Date(now).toISOString()
  save()
}

export function addUser(profile, role, addedBy) {
  load()
  const login = profile.login.toLowerCase()
  if (getUser(login)) throw Object.assign(new Error(`@${profile.login} is already allowed`), { status: 409 })
  const u = { ...blank(login, role === 'admin' ? 'admin' : 'member', addedBy), id: profile.id ?? null, name: profile.name || login, avatar: profile.avatar || null }
  place(u)
  db.users[login] = u
  save()
  dropRequest((r) => r.login === login || (u.id !== null && r.id === u.id))
  return publicView(u)
}

// ----------------------------------------------------------- access requests
// A GitHub account that signs in without being on the list leaves a request
// (/data/auth/requests.json, keyed by GitHub id) that admins see on the People
// page and can allow or dismiss. Only a real GitHub sign-in creates one, and
// the list is capped, oldest first, so it cannot grow without bound.
const MAX_REQUESTS = 50
const REQUEST_DAYS = 30
let reqs = null
const loadRequests = () => (reqs ??= readJson('requests.json', {}))
const saveRequests = () => writeJson('requests.json', reqs)

function pruneRequests() {
  const cutoff = Date.now() - REQUEST_DAYS * 86400_000
  let changed = false
  for (const [k, r] of Object.entries(reqs)) if (Date.parse(r.lastAt) < cutoff) (delete reqs[k], (changed = true))
  const keys = Object.keys(reqs).sort((a, b) => Date.parse(reqs[b].lastAt) - Date.parse(reqs[a].lastAt))
  for (const k of keys.slice(MAX_REQUESTS)) (delete reqs[k], (changed = true))
  return changed
}

/** Remember a denied sign-in so admins can allow it from User access. */
export function recordRequest(gh) {
  loadRequests()
  const key = String(gh.id)
  const now = new Date().toISOString()
  const prev = reqs[key]
  reqs[key] = {
    id: gh.id, login: gh.login.toLowerCase(), name: gh.name || gh.login, avatar: gh.avatar || null,
    firstAt: prev?.firstAt || now, lastAt: now, count: (prev?.count || 0) + 1,
  }
  pruneRequests()
  saveRequests()
}

export function listRequests() {
  loadRequests()
  if (pruneRequests()) saveRequests()
  return Object.values(reqs).sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))
}

function dropRequest(pred) {
  loadRequests()
  let changed = false
  for (const [k, r] of Object.entries(reqs)) if (pred(r)) (delete reqs[k], (changed = true))
  if (changed) saveRequests()
  return changed
}

/** Allow a pending request, tied to the GitHub id that asked. */
export function allowRequest(id, role, addedBy) {
  const all = loadRequests(), r = Object.hasOwn(all, String(id)) ? all[String(id)] : null
  if (!r) throw Object.assign(new Error('That request is gone.'), { status: 404 })
  const taken = getUser(r.login)
  if (taken) {
    dropRequest((x) => x.id === r.id)
    throw Object.assign(new Error(`@${r.login} is already on the list.`), { status: 409 })
  }
  return addUser(r, role, addedBy)
}

export function dismissRequest(id) {
  if (!dropRequest((r) => String(r.id) === String(id))) throw Object.assign(new Error('That request is gone.'), { status: 404 })
}

/**
 * The limits an admin set for one person (gate/limits.mjs checks the values):
 * `{concurrent, dailyTokens}`, each a number or null for the default.
 */
export function setLimits(login, limits) {
  const u = getUser(login)
  if (!u) throw Object.assign(new Error('no such user'), { status: 404 })
  const kept = Object.fromEntries(Object.entries(limits).filter(([, value]) => value !== null))
  if (Object.keys(kept).length) u.limits = kept
  else delete u.limits
  save()
  return publicView(u)
}

export function setRole(login, role) {
  const u = getUser(login)
  if (!u) throw Object.assign(new Error('no such user'), { status: 404 })
  if (ADMINS.includes(u.login) && role !== 'admin') throw Object.assign(new Error(`@${u.login} is an admin from the deployment settings`), { status: 409 })
  u.role = role === 'admin' ? 'admin' : 'member'
  save()
  return publicView(u)
}

/** Take someone off the list. Their folders stay unless deleteData. */
export async function removeUser(login, { deleteData = false } = {}) {
  const u = getUser(login)
  if (!u) throw Object.assign(new Error('no such user'), { status: 404 })
  if (ADMINS.includes(u.login)) throw Object.assign(new Error(`@${u.login} is an admin from the deployment settings`), { status: 409 })
  await stopDsh(u)
  delete db.users[u.login]
  save()
  leaveTeams(u.login)
  if (deleteData && !u.legacy) fs.rmSync(path.join(USERS_ROOT, u.login), { recursive: true, force: true })
  return u
}

// --------------------------------------------------------------------- teams
// Admins group people in teams, kept in /data/auth/teams.json:
//
//   { "teams": { "<id>": { "id", "name", "members": ["<login>", ...], "createdBy", "createdAt" } } }
//
// The id (`t` and ten hex digits) never changes; the name can, and is unique
// without regard to case. A person can be in several teams. Teams only
// organize the list: they grant nothing and limit nothing. Taking someone off
// the list takes them out of every team. Like users.json, the file is read
// once and written whole after each change, from this one process.
const MAX_TEAMS = 200
const MAX_TEAM_NAME = 60
const TEAM_ID = /^t[0-9a-f]{10}$/
let tdb = null
function loadTeams() {
  if (tdb) return tdb
  const read = readJson('teams.json', null)
  tdb = { teams: {} }
  // Only well-formed entries are kept: a hand-edited file cannot add a key that every object has.
  const teams = read && typeof read.teams === 'object' && read.teams && !Array.isArray(read.teams) ? read.teams : {}
  for (const [id, team] of Object.entries(teams)) {
    if (!TEAM_ID.test(id) || !team || typeof team.name !== 'string') continue
    tdb.teams[id] = { id, name: team.name, members: Array.isArray(team.members) ? [...new Set(team.members.filter((m) => typeof m === 'string').map((m) => m.toLowerCase()))] : [], createdBy: team.createdBy ?? null, createdAt: team.createdAt ?? null }
  }
  return tdb
}
const saveTeams = () => writeJson('teams.json', tdb)
const teamFail = (status, message) => Object.assign(new Error(message), { status })

function teamName(name, except) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) throw teamFail(400, 'Give the team a name.')
  if (clean.length > MAX_TEAM_NAME) throw teamFail(400, `A team name has ${MAX_TEAM_NAME} characters at most.`)
  if (/[\u0000-\u001f\u007f]/.test(clean)) throw teamFail(400, 'A team name cannot hold control characters.')
  const lower = clean.toLowerCase()
  const taken = Object.values(loadTeams().teams).find((t) => t.id !== except && t.name.toLowerCase() === lower)
  if (taken) throw teamFail(409, `There is already a team called ${taken.name}.`)
  return clean
}

function teamById(id) {
  const all = loadTeams().teams, key = String(id ?? '')
  const team = TEAM_ID.test(key) && Object.hasOwn(all, key) ? all[key] : null
  if (!team) throw teamFail(404, 'That team is gone.')
  return team
}

// The members still on the list, in order: a file edited by hand may name someone who left.
const teamView = (team) => ({ id: team.id, name: team.name, members: team.members.filter((login) => getUser(login)).sort(), createdBy: team.createdBy, createdAt: team.createdAt })

/** Every team, by name. */
export function listTeams() {
  return Object.values(loadTeams().teams).map(teamView).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id))
}

/** The ids of the teams one person is in. */
export function teamsOf(login) {
  const key = String(login || '').toLowerCase()
  return Object.values(loadTeams().teams).filter((t) => t.members.includes(key)).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })).map((t) => t.id)
}

export function createTeam(name, createdBy) {
  loadTeams()
  if (Object.keys(tdb.teams).length >= MAX_TEAMS) throw teamFail(409, `The server keeps ${MAX_TEAMS} teams at most.`)
  const clean = teamName(name)
  let id
  do id = 't' + crypto.randomBytes(5).toString('hex'); while (Object.hasOwn(tdb.teams, id))
  tdb.teams[id] = { id, name: clean, members: [], createdBy: createdBy ?? null, createdAt: new Date().toISOString() }
  saveTeams()
  return teamView(tdb.teams[id])
}

export function renameTeam(id, name) {
  const team = teamById(id)
  const clean = teamName(name, team.id)
  const before = team.name
  team.name = clean
  saveTeams()
  return { ...teamView(team), before }
}

export function deleteTeam(id) {
  const team = teamById(id)
  delete tdb.teams[team.id]
  saveTeams()
  return teamView(team)
}

/** Put a person in a team; nothing changes when they already are. */
export function addToTeam(id, login) {
  const team = teamById(id)
  const u = getUser(login)
  if (!u) throw teamFail(404, 'no such user')
  if (!team.members.includes(u.login)) {
    team.members.push(u.login)
    saveTeams()
  }
  return teamView(team)
}

/** Take a person out of a team; nothing changes when they are not in it. */
export function removeFromTeam(id, login) {
  const team = teamById(id)
  const key = String(login || '').toLowerCase()
  const at = team.members.indexOf(key)
  if (at >= 0) {
    team.members.splice(at, 1)
    saveTeams()
  }
  return teamView(team)
}

function leaveTeams(login) {
  let changed = false
  for (const team of Object.values(loadTeams().teams)) {
    const at = team.members.indexOf(login)
    if (at >= 0) (team.members.splice(at, 1), (changed = true))
  }
  if (changed) saveTeams()
}

// ------------------------------------------------------------- unix accounts
function ensureAccount(u) {
  if (!IS_ROOT || u.legacy) return
  const name = `h${u.uid}`
  const known = spawnSync('getent', ['passwd', String(u.uid)], { encoding: 'utf8' })
  if (known.status !== 0) {
    spawnSync('groupadd', ['-g', String(u.uid), name])
    const r = spawnSync('useradd', ['-M', '-N', '-u', String(u.uid), '-g', String(u.uid), '-d', u.home, '-s', '/bin/bash', '-c', `harness ${u.login}`, name], { encoding: 'utf8' })
    if (r.status !== 0 && !/already exists/.test(r.stderr)) throw new Error(`useradd ${name}: ${r.stderr.trim()}`)
  }
}

function ensureDir(dir, uid, mode = 0o700) {
  fs.mkdirSync(dir, { recursive: true })
  if (IS_ROOT) fs.chownSync(dir, uid, uid)
  fs.chmodSync(dir, mode)
}

function ensureFolders(u) {
  if (!u.legacy) ensureDir(path.dirname(u.home), u.uid)
  ensureDir(u.home, u.uid)
  ensureDir(u.dshHome, u.uid)
  ensureDir(path.join(u.home, 'workspace'), u.uid, 0o755)
  ensureDir(tmpDir(u), u.uid)
}

// The person's own temporary folder, inside their 0700 home. /tmp is shared by everyone in the
// container: what an agent writes there would be readable by the others, and a folder one person
// names after another's uid there (node-addon-native-custom-loader's cache) could be filled by them.
const tmpDir = (u) => path.join(u.home, '.tmp')

// Starts a person's program with umask 077, so a file it makes outside its home (in /dev/shm, say)
// is its own only. spawn() has no umask option, so a shell sets it and then becomes the program.
const PRIVATE = ['-c', 'umask 077 && exec "$0" "$@"']
const spawnPrivate = (command, args, options) => spawn('/bin/sh', [...PRIVATE, command, ...args], options)

const noreply = (u) => (u.id ? `${u.id}+${u.login}@users.noreply.github.com` : `${u.login}@users.noreply.github.com`)


function childEnv(u) {
  const out = {}
  for (const k of PASS_ENV) if (env[k] !== undefined) out[k] = env[k]
  if (u.role === 'admin') for (const k of ADMIN_ENV) if (env[k] !== undefined) out[k] = env[k]
  return {
    ...out,
    HOME: u.home,
    DSH_HOME: u.dshHome,
    USER: u.legacy ? 'node' : `h${u.uid}`,
    LOGNAME: u.legacy ? 'node' : `h${u.uid}`,
    SHELL: '/bin/bash',
    TMPDIR: tmpDir(u),
    // Every Node process of the person (their dsh, and what their agent runs) ignores SIGUSR1, which would open Node's
    // debugger on loopback for anyone in the container to attach to (entrypoint.sh).
    NODE_OPTIONS: [out.NODE_OPTIONS, '--disable-sigusr1'].filter(Boolean).join(' '),
    // VERTEX_USER, and HARNESS_USER (its old name) for plugins that still read that one.
    VERTEX_USER: u.login,
    HARNESS_USER: u.login,
    // The compute broker's, and the image plugins' (gate/plugins.mjs). ADMIN_ENV
    // and a variable a plugin hands to admins only never reach a member's dsh.
    // Takes effect on that person's next dsh start after a role change.
    ...runtimeEnvironmentFor(u),
    // Only once GitHub told us who they are (first sign-in): profile-setup.sh
    // sets an identity only where none exists, so no placeholder may stick.
    ...(u.id ? { VERTEX_GIT_NAME: u.name || u.login, VERTEX_GIT_EMAIL: noreply(u) } : {}),
  }
}

const asUser = (u) => (IS_ROOT ? { uid: u.uid, gid: u.uid } : {})

/**
 * Write the person's GitHub token where their git credential helper and the
 * harness plugins look for it ($DSH_HOME/git-workspace/github.json), as their
 * own 0600 file.
 */
export function writeGitToken(u, accessToken) {
  const dir = path.join(u.dshHome, 'git-workspace')
  ensureDir(dir, u.uid)
  const file = path.join(dir, 'github.json')
  const body = JSON.stringify({ token: accessToken, login: u.login, via: 'harness-sign-in', scopes: '', savedAt: new Date().toISOString() }, null, 2) + '\n'
  try {
    if (JSON.parse(fs.readFileSync(file, 'utf8')).token === accessToken) return false
  } catch {}
  const tmp = `${file}.gate.tmp`
  fs.writeFileSync(tmp, body, { mode: 0o600 })
  if (IS_ROOT) fs.chownSync(tmp, u.uid, u.uid)
  fs.renameSync(tmp, file)
  return true
}

// ------------------------------------------------------------ dsh processes
const procs = new Map() // login -> { child, sync, token, auth, up, ready, startedAt }
// How long after dsh printed its launch token the gate still waits for the gate-auth bundle, and how often it asks.
const PROBE_GRACE_MS = 5_000
const PROBE_EVERY_MS = 250
let onErrorLine = () => {}
/** The gate's error log reads each line of a dsh's error output (gate/status.mjs). */
export function configureErrorLines(handler) { onErrorLine = handler }
let onAuditLine = () => false
/** The audit trail reads the `[audit] {…}` lines a dsh prints (gate/audit.mjs). */
export function configureAuditLines(handler) { onAuditLine = handler }
const relay = (u, stream, out, onToken) => {
  let buf = ''
  stream.on('data', (chunk) => {
    buf += chunk.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      const m = line.match(/[?&]token=([A-Za-z0-9_\-]+)/)
      if (m) {
        onToken(m[1])
        out.write(`[${u.login}] ${line.replace(m[1], '<masked>')}\n`)
      } else {
        out.write(`[${u.login}] ${line}\n`)
        if (line.includes('[audit] ')) {
          try { if (onAuditLine(u.login, line)) continue } catch { /* the audit trail must never stop a relay */ }
        }
        if (out === process.stderr) {
          try { onErrorLine(u.login, line) } catch { /* the error log must never stop a relay */ }
        }
      }
    }
  })
}

/**
 * The person's running dsh ({ port, token }), started if needed. Concurrent
 * callers share one start.
 */
export function ensureDsh(u, publicHost) {
  const have = procs.get(u.login)
  if (have) return have.ready
  // Once the gate stops (stopAll), nobody's dsh is started again: a request that still arrives would run a
  // profile setup the exit then cuts midway, with the plugin registry already gone.
  if (stopping) return Promise.reject(new Error('The server is stopping: no agent is started now.'))
  const p = { child: null, sync: null, token: null, startedAt: Date.now() }
  procs.set(u.login, p)
  p.ready = startDsh(u, publicHost, p).catch((e) => {
    procs.delete(u.login)
    throw e
  })
  return p.ready
}

async function startDsh(u, publicHost, p) {
  ensureAccount(u)
  ensureFolders(u)
  const e = childEnv(u)
  // Not spawnSync: the gate keeps serving everyone else while this runs.
  const status = await new Promise((resolve) => {
    const setup = spawnPrivate('/bin/sh', [SETUP], { env: e, cwd: u.home, stdio: ['ignore', 'pipe', 'pipe'], ...asUser(u) })
    const timer = setTimeout(() => setup.kill('SIGKILL'), 180_000)
    relay(u, setup.stdout, process.stdout, () => {})
    relay(u, setup.stderr, process.stderr, () => {})
    setup.on('error', () => resolve('error'))
    setup.on('exit', (code, signal) => (clearTimeout(timer), resolve(code ?? signal)))
  })
  // The gate began to stop while the setup ran: its dsh is not started.
  if (stopping) throw new Error(`the server is stopping: no dsh for @${u.login}`)
  if (status !== 0) throw new Error(`profile setup for @${u.login} failed (${status})`)

  const args = [
    '--profile', 'web', '--no-open',
    '--host', '127.0.0.1', '--port', String(u.port),
    '--public-url', `https://${publicHost}/`,
    '--trusted-host', publicHost,
  ]
  // A new gate-auth secret for each start, in this dsh's environment only (not
  // the setup's, not context-sync's), and in no log (gate/gate-auth.mjs).
  const auth = createDshAuth({ login: u.login, port: u.port, log })
  p.auth = auth
  const child = spawnPrivate('dsh', args, { env: { ...e, ...auth.env() }, cwd: path.join(u.home, 'workspace'), stdio: ['ignore', 'pipe', 'pipe'], detached: true, ...asUser(u) })
  p.child = child
  log(`started dsh for @${u.login} (uid ${u.uid}, port ${u.port})`)
  const handle = { port: u.port, get token() { return p.token }, generation: `${p.startedAt}:${child.pid}`, auth }
  // Ready when the gate can sign in: the gate-auth bundle answered its probe,
  // or dsh printed its launch token and the bundle did not answer within
  // PROBE_GRACE_MS of it (no bundle: the launch-token path).
  const ready = new Promise((resolve, reject) => {
    let done = false, tokenAt = 0
    const timer = setTimeout(() => finish(new Error(`dsh for @${u.login} did not start in 120 s`)), 120_000)
    function finish(error) {
      if (done) return
      done = true
      clearTimeout(timer)
      if (error) return reject(error)
      p.up = true
      resolve(handle)
    }
    const onToken = (t) => {
      p.token = t
      tokenAt ||= Date.now()
    }
    untilSignIn({ auth, host: publicHost, tokenAt: () => tokenAt, stopped: () => done, graceMs: PROBE_GRACE_MS, everyMs: PROBE_EVERY_MS }).then((how) => {
      if (how === 'token') log(`gate-auth: @${u.login}'s dsh has no active gate-auth bundle; signing in with its launch token`)
      if (how) finish()
    })
    relay(u, child.stdout, process.stdout, onToken)
    relay(u, child.stderr, process.stderr, onToken)
    child.on('exit', (code, signal) => {
      finish(new Error(`dsh for @${u.login} exited`))
      log(`dsh for @${u.login} exited (code ${code}, signal ${signal})`)
      if (procs.get(u.login) === p) {
        procs.delete(u.login)
        // It exited by itself (a crash, an out-of-memory kill): its model
        // streams ended with it, so its scheduler leases are closed now
        // instead of holding capacity. Not when another dsh already took its
        // place: that one has its own credentials.
        Promise.resolve(revokeRuntime(u)).catch((e) => log(`runtime revoke for @${u.login}: ${e.message}`))
      }
      try {
        p.sync?.kill('SIGTERM')
      } catch {}
    })
  })

  // The LiteLLM models' context window follows LiteLLM, in this person's
  // profile, written as them (see context-sync.mjs).
  if (fs.existsSync(CONTEXT_SYNC) && env.LITELLM_BASE_URL) {
    const sync = spawnPrivate(process.execPath, [CONTEXT_SYNC], { env: e, stdio: ['ignore', 'pipe', 'pipe'], ...asUser(u) })
    relay(u, sync.stdout, process.stdout, () => {})
    relay(u, sync.stderr, process.stderr, () => {})
    p.sync = sync
  }
  return ready
}

function killGroup(child, sig) {
  if (!child || child.exitCode !== null) return
  try {
    process.kill(-child.pid, sig)
  } catch {
    try {
      child.kill(sig)
    } catch {}
  }
}

export async function stopDsh(u) {
  await Promise.resolve(revokeRuntime(u)).catch((e) => log(`runtime revoke for @${u.login}: ${e.message}`))
  const p = procs.get(u.login)
  if (!p) return
  procs.delete(u.login)
  killGroup(p.child, 'SIGTERM')
  try {
    p.sync?.kill('SIGTERM')
  } catch {}
  await new Promise((r) => setTimeout(r, 300))
  setTimeout(() => killGroup(p.child, 'SIGKILL'), 8000).unref()
  log(`stopped dsh for @${u.login}`)
}

let stopping = false
/** Whether stopAll was called: from then on ensureDsh starts nothing. */
export const isStopping = () => stopping

export function stopAll(sig = 'SIGTERM') {
  stopping = true
  for (const u of Object.values(load().users)) Promise.resolve(revokeRuntime(u)).catch((e) => log(`runtime revoke for @${u.login}: ${e.message}`))
  for (const p of procs.values()) {
    killGroup(p.child, sig)
    try {
      p.sync?.kill(sig)
    } catch {}
  }
}

/**
 * Link the image's bundles and the platform theme into every person's web profile again
 * (install-roadmap.mjs, run as each person so their files stay their own). A running dsh reloads
 * its bundles when its profile's package.json changes, so it takes the change without a restart;
 * a profile whose dsh is not running gets the same at its next start anyway. Profiles not made
 * yet are left alone (their first start links them). Resolves to {done, failed} logins.
 */
export async function relinkProfiles() {
  const out = { done: [], failed: [] }
  if (!fs.existsSync(ROADMAP)) return out
  for (const u of Object.values(load().users)) {
    const profile = path.join(u.dshHome, 'profiles', 'web')
    if (!fs.existsSync(path.join(profile, 'package.json'))) continue
    const status = await new Promise((resolve) => {
      const child = spawnPrivate(process.execPath, [ROADMAP, profile], { env: childEnv(u), cwd: u.home, stdio: ['ignore', 'pipe', 'pipe'], ...asUser(u) })
      const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
      relay(u, child.stdout, process.stdout, () => {})
      relay(u, child.stderr, process.stderr, () => {})
      child.on('error', () => (clearTimeout(timer), resolve('error')))
      child.on('exit', (code, signal) => (clearTimeout(timer), resolve(code ?? signal)))
    })
    ;(status === 0 ? out.done : out.failed).push(u.login)
  }
  if (out.failed.length) log(`profiles not linked again: ${out.failed.join(', ')}`)
  return out
}

/** Token of a running dsh, without starting it (for the iOS app handoff). */
/** Since when a person's dsh has been running, or null (status page). */
export const runningSince = (u) => {
  const p = procs.get(u.login)
  return p?.up && p.child?.exitCode === null ? p.startedAt : null
}

/** The folders that hold a person's data (their dsh state and their home). */
export const dataDirs = (u) => {
  const full = getUser(u.login)
  return full ? [full.dshHome, full.home].filter(Boolean) : []
}

export const runningToken = (u) => procs.get(u.login)?.token || null

/** Current process identity for short-lived preview grants; never starts dsh. */
export const runningDsh = (u) => {
  const p = procs.get(u.login)
  return p?.up && p.child?.exitCode === null
    ? { port: u.port, token: p.token, generation: `${p.startedAt}:${p.child.pid}`, auth: p.auth }
    : null
}
