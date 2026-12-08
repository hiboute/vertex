// The gate's own state, in AUTH_DIR (/data/auth, root only, 0700):
//
//   secret            random key that signs the short-lived OAuth state cookie
//   github-app.json   the sign-in GitHub App (see github.mjs)
//   users.json        who may sign in: GitHub login, id, role, uid, port, folders
//   requests.json     GitHub accounts that tried to sign in and are not allowed
//   teams.json        the teams admins group people in (gate/users.mjs)
//   sessions.json     harness sign-in sessions, by SHA-256 of the cookie value
//   tokens/<id>.json  each user's GitHub token and refresh token
//
// Files are written whole, to a temporary name then renamed, so a crash never
// leaves half a file.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const AUTH_DIR = process.env.AUTH_DIR || '/data/auth'

export function ensureAuthDir() {
  fs.mkdirSync(path.join(AUTH_DIR, 'tokens'), { recursive: true, mode: 0o700 })
  try {
    fs.chmodSync(AUTH_DIR, 0o700)
  } catch {}
}

export function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(AUTH_DIR, name), 'utf8'))
  } catch {
    return fallback
  }
}

export function writeJson(name, value) {
  const file = path.join(AUTH_DIR, name)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

export function removeJson(name) {
  fs.rmSync(path.join(AUTH_DIR, name), { force: true })
}

let secret = null
export function gateSecret() {
  if (secret) return secret
  const file = path.join(AUTH_DIR, 'secret')
  try {
    secret = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64url')
  } catch {}
  if (!secret || secret.length < 32) {
    secret = crypto.randomBytes(32)
    fs.writeFileSync(file, secret.toString('base64url') + '\n', { mode: 0o600 })
  }
  return secret
}

/** HMAC-signed value with an expiry, for the OAuth state cookie. */
export function sign(value, ttlMs) {
  const body = Buffer.from(JSON.stringify({ v: value, exp: Date.now() + ttlMs })).toString('base64url')
  const mac = crypto.createHmac('sha256', gateSecret()).update(body).digest('base64url')
  return `${body}.${mac}`
}

export function unsign(signed) {
  const [body, mac] = String(signed || '').split('.')
  if (!body || !mac) return null
  const want = crypto.createHmac('sha256', gateSecret()).update(body).digest()
  const got = Buffer.from(mac, 'base64url')
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null
  try {
    const { v, exp } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return exp > Date.now() ? v : null
  } catch {
    return null
  }
}

// ------------------------------------------------------------------ sessions
// A session lasts SESSION_DAYS after its last use (sliding), so someone who
// uses the harness stays signed in; signing out or being removed ends it.
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 365)
const SESSION_MS = SESSION_DAYS * 86400_000
const TOUCH_MS = 10 * 60_000
// One person keeps at most this many sign-ins. Every sign-in makes a session
// that lasts a year, so without a bound the file only grows; past it, the
// least recently used ones end.
const MAX_PER_USER = 50
// The sessions made by a hand-off to the phone app (`via: 'ios-app'`) are
// bounded on their own, and lower: a hand-off needs no trip through GitHub,
// so repeated ones must never push out the person's browser sign-ins.
const APP_VIA = 'ios-app'
const MAX_APP_PER_USER = 5

const hash = (sid) => crypto.createHash('sha256').update(sid).digest('base64url')
let sessions = null
const loadSessions = () => (sessions ??= readJson('sessions.json', {}))
const saveSessions = () => writeJson('sessions.json', sessions)
// Told the key of each sign-in that ends because of the bound, so its open
// connections can be closed: a session gone from the file can no longer be
// found by a later sign-out.
let onEvicted = null
export const onSessionEvicted = (fn) => { onEvicted = fn }

export function createSession(userId, meta = {}) {
  loadSessions()
  const sid = crypto.randomBytes(32).toString('base64url')
  const now = Date.now()
  // Only sessions of the same kind make room for this one.
  const isApp = meta.via === APP_VIA
  const mine = Object.entries(sessions).filter(([, s]) => s.userId === userId && (s.via === APP_VIA) === isApp)
    .sort((a, b) => b[1].lastSeen - a[1].lastSeen || b[1].createdAt - a[1].createdAt)
  const evicted = mine.slice((isApp ? MAX_APP_PER_USER : MAX_PER_USER) - 1).map(([key]) => key)
  for (const key of evicted) delete sessions[key]
  sessions[hash(sid)] = { userId, createdAt: now, lastSeen: now, ...meta }
  saveSessions()
  for (const key of evicted) { try { onEvicted?.(key) } catch {} }
  return sid
}

/**
 * The session of a cookie value, or null. `agent` is the browser's User-Agent
 * header: kept with the session (cut to 300 characters) so the person can tell
 * their sign-ins apart on the Signed-in browsers page (gate/browsers.mjs).
 */
export function getSession(sid, agent) {
  if (!sid || sid.length > 100) return null
  loadSessions()
  const key = hash(sid)
  const s = sessions[key]
  if (!s) return null
  const now = Date.now()
  if (now - s.lastSeen > SESSION_MS) {
    delete sessions[key]
    saveSessions()
    return null
  }
  // A session made before the agent was kept gets it at once; a browser that
  // updated itself is written with the next touch, not on every request.
  const seen = typeof agent === 'string' && agent ? agent.slice(0, 300) : null
  const fresh = Boolean(seen) && !s.agent
  if (seen && s.agent !== seen) s.agent = seen
  if (fresh || now - s.lastSeen > TOUCH_MS) {
    s.lastSeen = now
    saveSessions()
  }
  return s
}

/**
 * Is it time to send this browser its cookie again? The cookie's own year
 * starts when it is set, so it has to be set again as the session is used, or
 * the browser drops it a year after the sign-in whatever the use. True at most
 * every ten minutes per session, and only for a session still in use. The time
 * is written with the next touch: after a restart one cookie more is sent.
 */
export function cookieDue(sid) {
  if (!sid || sid.length > 100) return false
  loadSessions()
  const key = hash(sid)
  const s = Object.hasOwn(sessions, key) ? sessions[key] : null
  const now = Date.now()
  if (!s || now - s.lastSeen > SESSION_MS || now - (s.cookieAt ?? s.createdAt) <= TOUCH_MS) return false
  s.cookieAt = now
  return true
}

/** The key a session is stored under (a hash of the cookie value), or null. */
export const sessionKey = (sid) => (sid && sid.length <= 100 ? hash(sid) : null)

/** A person's sessions still in use: `[{key, createdAt, lastSeen, via, agent}]`. */
export function listUserSessions(userId) {
  loadSessions()
  const now = Date.now()
  return Object.entries(sessions)
    .filter(([, s]) => s.userId === userId && now - s.lastSeen <= SESSION_MS)
    .map(([key, s]) => ({ key, createdAt: s.createdAt, lastSeen: s.lastSeen, via: s.via ?? '', agent: s.agent ?? '' }))
}

/** Ends one session by its stored key; true when it was there. */
export function deleteSessionKey(key) {
  loadSessions()
  if (!Object.hasOwn(sessions, key)) return false
  delete sessions[key]
  saveSessions()
  return true
}

export function deleteSession(sid) {
  loadSessions()
  if (sessions[hash(sid)]) {
    delete sessions[hash(sid)]
    saveSessions()
  }
}

export function deleteUserSessions(userId) {
  loadSessions()
  let n = 0
  for (const [k, s] of Object.entries(sessions)) if (s.userId === userId) (delete sessions[k], n++)
  if (n) saveSessions()
  return n
}

/** Users with a session still in use (for the token refresh). */
export function liveUserIds() {
  loadSessions()
  const now = Date.now()
  const ids = new Set()
  let pruned = false
  for (const [k, s] of Object.entries(sessions)) {
    if (now - s.lastSeen > SESSION_MS) (delete sessions[k], (pruned = true))
    else ids.add(s.userId)
  }
  if (pruned) saveSessions()
  return ids
}

export const sessionMaxAgeSeconds = Math.floor(SESSION_MS / 1000)
