// Front for Vertex Harness (DeepSeek Harness `dsh web`, rebranded) on vertex.example.com: GitHub
// sign-in, one dsh per person, and the API behind Settings, User access.
//
//   1. Optional Cloudflare Access check, only when ACCESS_TEAM_DOMAIN is set.
//      Without it (the usual case: GitHub sign-in is the login), step 2 is
//      the only door. When set, every request and WebSocket upgrade must carry a valid
//      Access JWT (team's keys, not expired, right issuer, ACCESS_AUD and
//      ACCESS_EMAILS when set); a service-token JWT passes only when its
//      client id is in ACCESS_SERVICE_TOKENS and acts as
//      ACCESS_SERVICE_TOKEN_USER.
//   2. The harness's own sign-in, with GitHub (gate/github.mjs): only
//      people an admin allowed get in (gate/users.mjs), each with their own
//      dsh, folders and Linux user, and git clones and pushes as them with
//      their own GitHub token, refreshed here before it expires. The session
//      cookie lasts a year past its last use, so nobody is asked to sign in
//      again while they use the harness.
//   3. dsh's own login: each dsh only accepts a browser that first opens
//      `/?token=<its per-process token>` (then a 30-day cookie). The gate
//      captures each token from dsh's output (masked in the logs) and
//      redirects a signed-in person's browser there, so the GitHub sign-in is
//      the only login anyone sees.
//   4. Set-Cookie from dsh gains `Secure` (the public leg is HTTPS), and the
//      gate's cookies never reach dsh.
//   5. /__app/auth hands the session to the native iOS app (ios/ in
//      this repository). The app sends an ephemeral P-256 public key; once the
//      harness sign-in has let the request through, the gate seals
//      {Access JWT (null without Access), dsh launch token, harness session}
//      to that key (ECDH,
//      HKDF-SHA256, AES-256-GCM) and redirects to the fixed callback
//      harness://auth. Only the app holding the private key can open it.
//
// Pages under /__harness/ (gate/pages.mjs): login, auth/*, logout, setup (the
// one-click creation of the sign-in GitHub App), admin (People), api/*, and
// account.js, the sign-in watcher the gate adds to dsh's page.
//
// /__probe answers 404 without any check, for the dashboard's status dot and
// the container healthcheck.
//
// /__hooks/<login>/<task> is the public door for automation tasks triggered by
// a GitHub webhook or an API call (gate/hooks.mjs): no sign-in, because
// GitHub cannot sign in; that person's dsh checks the task's own secret.
//
// /__harness/s/<token> is a read-only link for someone outside the harness
// (gate/shares.mjs): a copy of a reviewed text, shown without a sign-in until
// it expires or its author withdraws it.
//
// /s/<login>/<token> is an artifact that person shared by link
// (gate/artifact-links.mjs): their dsh answers its newest version, sandboxed
// and without connectors, until they stop sharing it; anything else is 404.
//
// /__mcp is the harness as an MCP server (gate/mcp.mjs): an outside agent with
// a key made on /__harness/connect starts and reads chats as that person.
//
// Without Access in front, everything else answers only a signed-in person:
// anyone else gets the sign-in page (or 401), WebSocket upgrades from another
// site's page are refused, dsh's pages cannot be framed, and /__harness/setup
// (only useful before the sign-in app exists) asks for the one-time key the
// gate prints in its log at start.
//
// No dependencies: Node's http, crypto and fetch only.

import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'

import * as gh from './gate/github.mjs'
import * as hooks from './gate/hooks.mjs'
import * as artifactLinks from './gate/artifact-links.mjs'
import * as pages from './gate/pages.mjs'
import * as store from './gate/store.mjs'
import * as users from './gate/users.mjs'
import { HEADER as GATE_AUTH_HEADER, isGateAuthPath, signForward } from './gate/gate-auth.mjs'
import { createComputeBroker } from './gate/compute.mjs'
import { createModelProxy } from './gate/model-proxy.mjs'
import { createTalkRoute } from './gate/talk-route.mjs'
import { createNetworkPolicy } from './gate/network-policy.mjs'
import { createDiskGuard, volumeOf } from './gate/disk-guard.mjs'
import { createRoomsGate } from './gate/rooms.mjs'
import { createSharesGate, PAGE_PREFIX as SHARE_PREFIX } from './gate/shares.mjs'
import { createMcpGate, MCP_PATH, redactPath as redactMcp } from './gate/mcp.mjs'
import { createPushGate } from './gate/push.mjs'
// Only same-site paths as a post-login destination.
import { safeNext } from './gate/next.mjs'
import { createPwa } from './gate/pwa.mjs'
import { createBrand } from './gate/brand.mjs'
import { createPlatformTheme } from './gate/platform-theme.mjs'
import { createWaits } from './gate/waits.mjs'
import { createGuard } from './gate/guard.mjs'
import { createLimits, parseLimits } from './gate/limits.mjs'
import { createUpkeep } from './gate/upkeep.mjs'
import { createHistory } from './gate/history.mjs'
import { createBudget } from './gate/budget.mjs'
import { createStatus, liveOf, notesOf, recentOf } from './gate/status.mjs'
import { createClientErrors, MAX_BODY_BYTES as CLIENT_ERROR_BYTES } from './gate/client-errors.mjs'
import { createAudit } from './gate/audit.mjs'
import { changeOf, createSwitches, refusal } from './gate/switches.mjs'
import { createSelfTest, nightWords } from './gate/selftest.mjs'
import { createMyData } from './gate/mydata.mjs'
import { parseRange, exportName, csvLines, sendCsv } from './gate/audit-export.mjs'
import { createUsage } from './gate/usage.mjs'
import { createBrowsers, shortId as browserId } from './gate/browsers.mjs'
import { createTestSet } from './gate/testset.mjs'
import { createAnnouncements } from './gate/announce.mjs'
import { createWeekly } from './gate/weekly.mjs'
import { createAlerts } from './gate/alerts.mjs'
import { createVoiceGate, PATH as VOICE_PATH } from './gate/voice.mjs'
import { createAppUpdates, PREFIX as APP_UPDATES_PATH } from './gate/app-updates.mjs'
import { createRpcOnce } from './gate/rpc-once.mjs'
import { createPluginVersions, plainWhy, sameCopy } from './gate/plugin-versions.mjs'
import { createPluginShared, sharedDir } from './gate/plugin-shared.mjs'
import { createPluginCopies, gitSource } from './gate/plugin-copies.mjs'
import { createPluginAutoUpdate, findUpdates, installUpdates, loadUpdateRules } from './gate/plugin-auto-update.mjs'
import { REPLACED, planFor as mergePlanFor, carryOut as mergeCarryOut, createPendingMerges, settledPending } from './gate/plugin-merges.mjs'
import { modelIdentity } from './compute-queue/identity.js'
import { CORE_CHECK_ID, createCoreConsole } from './gate/spark-console.mjs'
import { createRuntimeGate } from './gate/preview.mjs'
import { declaredGateIds, declaredSwitches, findPlugins, loadPlugins } from './gate/plugins.mjs'
import { createServices } from './gate/services.mjs'
import { readDeclared } from './gate/declared-gate.mjs'
import { createDoors } from './gate/service-doors.mjs'
import { dataBase } from './gate/service-data.mjs'

// What changed lately, for people (changes.json, newest first; ACCOUNT_JS
// shows the entries a person has not seen yet after an update).
// An entry that is not one is left out and the others are kept (gate/status.mjs, `notesOf`);
// the self-test names it.
const NOTES = notesOf(() => fs.readFileSync(new URL('./changes.json', import.meta.url), 'utf8'))
const CHANGES = NOTES.changes

const env = process.env
// Preview URLs carry a scoped bearer grant. Keep it out of request logs.
const logPath = (req) => redactMcp(String(req.url || '').split('?')[0].replace(/(\/__preview\/[^/~]+)~[^/]+/g, '$1~<redacted>'))
const GATE_PORT = Number(env.GATE_PORT || 8080)
// The address people and the apps reach this harness at (host[:port], no scheme): GitHub's
// callback URL, the cookie origin and the setup page are built from it.
const PUBLIC_HOST = (env.PUBLIC_HOST || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '') || 'localhost'
if (!env.PUBLIC_HOST) console.error('gate: PUBLIC_HOST is not set; using localhost (set it to the address people open, e.g. vertex.example.com)')
// What the server-info route tells an app before anyone signs in (VERTEX_NAME: how the apps name it).
const SERVER_NAME = (env.VERTEX_NAME || env.HARNESS_NAME || '').trim() || 'Vertex'
const TEAM = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/$/, '')
const EMAILS = (env.ACCESS_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
const SERVICE_TOKENS = (env.ACCESS_SERVICE_TOKENS || '').split(',').map((s) => s.trim()).filter(Boolean)
const SERVICE_TOKEN_USER = (env.ACCESS_SERVICE_TOKEN_USER || '').trim().toLowerCase()
const AUD = (env.ACCESS_AUD || '').split(',').map((s) => s.trim()).filter(Boolean)
const APP_NAME = env.VERTEX_GITHUB_APP_NAME || env.HARNESS_GITHUB_APP_NAME || `Vertex (${PUBLIC_HOST})`
// Local testing only: GATE_INSECURE_NO_ACCESS=1 skips the Access check, the
// Secure cookie flag and the same-origin checks, for a plain-HTTP test run.
const INSECURE = env.GATE_INSECURE_NO_ACCESS === '1'
const ACCESS_ON = Boolean(TEAM) && !INSECURE
const ORIGIN = INSECURE ? null : `https://${PUBLIC_HOST}`
// Where admins manage people: dsh's Settings, opened at User access (harness-account/client.js reads `settings`).
const USER_ACCESS = '/?settings=harness-users'
// Without VERTEX_ADMINS (and no admin kept from before), the server is first come, first served:
// whoever sets up GitHub sign-in becomes its admin (setupRoute).
if (users.ADMINS.length === 0) console.error('gate: VERTEX_ADMINS is not set; until someone is admin, the first person to set up GitHub sign-in becomes the admin')

const log = (...a) => console.log(new Date().toISOString(), 'gate:', ...a)

// GET /__harness/api/server, answered without a sign-in (see the request handler).
const SERVER_INFO_PATH = '/__harness/api/server'
function serverInfo() {
  return {
    product: 'vertex-harness',
    api: 1,
    name: SERVER_NAME,
    host: PUBLIC_HOST,
    // GitHub is the only sign-in. `ready` is false until an admin created the sign-in app at /__harness/setup.
    signIn: { method: 'github', ready: Boolean(app), login: '/__harness/login', app: '/__app/auth' },
  }
}
// Addresses a signed-in app may open itself (GET /__harness/api/me `links`): only what this server is set up
// with, as its plugins give them (gate/plugins.mjs `links`), Steel's own viewer for admins, read here from
// the deployment's STEEL_VIEWER_URL (the Steel plugin has no part in the server: each person's dsh calls Steel
// with their own key), and the Spark Console of admins, the harness's own (gate/spark-console.mjs). The apps
// read these two; null when nothing sets them.
function serverLinks(me) {
  return { steelViewer: steelViewerLink(me), sparkConsole: null, ...(plugins?.links(me) ?? {}), sparkConsole: sparkConsole.link(me) }
}
/** STEEL_VIEWER_URL for an admin, when it is an http(s) address; null otherwise. */
function steelViewerLink(me) {
  const url = (env.STEEL_VIEWER_URL ?? '').trim()
  return me?.role === 'admin' && /^https?:\/\/\S+$/.test(url) ? url : null
}

// The plugins the image itself ships (gate/plugins.mjs, VERTEX_PLUGINS_DIR): found now, their gate parts
// loaded once the compute broker exists (below). `plugins` stays null until then. Every other plugin is
// a native dsh plugin that each person installs, or not, from a plugin index they add to dsh's
// Discover tab themselves: it has no part in the gate.
const PLUGINS_IMAGE_DIR = env.VERTEX_PLUGINS_DIR || fileURLToPath(new URL('./plugins', import.meta.url))
const PLUGINS_FOUND = findPlugins(PLUGINS_IMAGE_DIR)
let plugins = null
// How a gate part that is declared runs (gate/declared-gate.mjs, gate/plugins.mjs loadPlugins): from its
// block, for the image plugins on VERTEX_DECLARED_GATE, which approves the block as the image ships it.
// A block may declare the plugin's own program ("service"): the gate runs it beside itself, as a user of
// its own, and reaches it over a unix socket under /run/vertex/services (gate/services.mjs;
// VERTEX_SERVICES_DIR names another folder, for a gate that is not root). `boot` names this start of the
// gate in each word it signs for such a program (kit/attest.js).
// A program whose block asks for it keeps its files in a folder of its own beside the plugins
// (gate/service-data.mjs: /data/plugins/data/<id>, under VERTEX_PLUGINS_DATA_DIR when that is set), and
// every program is told the address people open this harness at, the GitHub it signs people in with and
// the name of its default model (gate/services.mjs harnessFacts): none of them a secret.
const pluginServices = createServices({ env, log: (...a) => log(...a), ...(env.VERTEX_SERVICES_DIR ? { dir: env.VERTEX_SERVICES_DIR } : {}), dataDir: dataBase(env), authDir: store.AUTH_DIR, publicOrigin: ORIGIN || `http://${PUBLIC_HOST}`, facts: { githubUrl: gh.GITHUB_URL, githubApiUrl: gh.GITHUB_API, model: env.LITELLM_MODEL || 'spark' } })
// The doors from a person's dsh to such a program (gate/service-doors.mjs): one loopback listener for all of
// them, started only once a block that declares a door runs.
const pluginDoors = createDoors({ log: (...a) => log(...a) })
// The deployment's own list is the approval: a block of a plugin on VERTEX_DECLARED_GATE runs as it is in the image.
const DECLARED_IDS = declaredGateIds(env)
const declaredHash = (id) => { const m = DECLARED_IDS.has(id) && PLUGINS_FOUND.found.find((p) => p.id === id); return m ? readDeclared(m).hash ?? null : null }
const DECLARED_GATES = { ids: DECLARED_IDS, approved: declaredHash, env, stripped: (name) => stripped(name), services: pluginServices, doors: pluginDoors, boot: crypto.randomBytes(8).toString('hex') }

store.ensureAuthDir()
let app = store.readJson('github-app.json', null)
// One-time key for /__harness/setup while no sign-in app exists (new process,
// new key; never stored).
const SETUP_KEY = app ? null : crypto.randomBytes(18).toString('base64url')

// ---------------------------------------------------------- Access JWT check
let jwks = new Map()
let jwksAt = 0
async function loadKeys(force) {
  if (!force && jwks.size && Date.now() - jwksAt < 3600_000) return
  if (force && Date.now() - jwksAt < 30_000) return
  const res = await fetch(`https://${TEAM}/cdn-cgi/access/certs`)
  if (!res.ok) throw new Error(`certs ${res.status}`)
  const body = await res.json()
  const next = new Map()
  for (const k of body.keys || []) next.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }))
  jwks = next
  jwksAt = Date.now()
}

const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'))

function readJwt(req) {
  const h = req.headers['cf-access-jwt-assertion']
  if (h) return String(h)
  return cookies(req).CF_Authorization || null
}

async function verifyAccess(req) {
  if (INSECURE) return { ok: true, email: 'local' }
  if (!ACCESS_ON) return { ok: true, email: null }
  const jwt = readJwt(req)
  if (!jwt) return { ok: false, why: 'no Access token' }
  const parts = jwt.split('.')
  if (parts.length !== 3) return { ok: false, why: 'malformed token' }
  let header, claims
  try {
    header = b64json(parts[0])
    claims = b64json(parts[1])
  } catch {
    return { ok: false, why: 'malformed token' }
  }
  if (header.alg !== 'RS256') return { ok: false, why: 'unexpected alg' }
  await loadKeys(false)
  if (!jwks.has(header.kid)) await loadKeys(true)
  const key = jwks.get(header.kid)
  if (!key) return { ok: false, why: 'unknown signing key' }
  const signed = Buffer.from(`${parts[0]}.${parts[1]}`)
  if (!crypto.verify('RSA-SHA256', signed, key, Buffer.from(parts[2], 'base64url'))) {
    return { ok: false, why: 'bad signature' }
  }
  const now = Date.now() / 1000
  if (typeof claims.exp !== 'number' || claims.exp < now - 30) return { ok: false, why: 'expired' }
  if (typeof claims.nbf === 'number' && claims.nbf > now + 30) return { ok: false, why: 'not yet valid' }
  if (claims.iss !== `https://${TEAM}`) return { ok: false, why: 'wrong issuer' }
  if (AUD.length) {
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (!aud.some((a) => AUD.includes(a))) return { ok: false, why: 'wrong audience' }
  }
  const email = String(claims.email || '').toLowerCase()
  if (!email && claims.common_name) {
    const id = String(claims.common_name)
    if (!SERVICE_TOKENS.includes(id)) return { ok: false, why: 'service token not allowed' }
    return { ok: true, email: `service-token ${id.slice(0, 8)}…`, service: true }
  }
  if (EMAILS.length && !EMAILS.includes(email)) return { ok: false, why: `email not allowed: ${email || 'none'}` }
  return { ok: true, email, verifiedEmail: true }
}

// --------------------------------------------------------------- cookies
const SESSION_COOKIE = 'harness_session'
const OAUTH_COOKIE = 'harness_oauth'
const SETUP_COOKIE = 'harness_setup'
// Marks a browser that signed in before (no secret in it).
const SEEN_COOKIE = 'harness_seen'
// The gate's own cookies, never passed to a dsh; the plugins' are added once they are loaded (gate/plugins.mjs `cookies`).
const OWN_COOKIES = new Set([SESSION_COOKIE, OAUTH_COOKIE, SETUP_COOKIE, SEEN_COOKIE])
// Header name prefixes a browser may not send to a dsh: the gate's, then the plugins'.
const STRIPPED_HEADERS = ['x-harness-verified-', GATE_AUTH_HEADER]
const stripped = (name) => name === 'cf-access-jwt-assertion' || STRIPPED_HEADERS.some((prefix) => name.startsWith(prefix))

function cookies(req) {
  const out = {}
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

const cookie = (name, value, maxAge) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${INSECURE ? '' : '; Secure'}`

/**
 * The browser's copy of the session cookie slides like the session itself
 * (gate/store.mjs `cookieDue`): it is set again, as at sign-in, with a page
 * that answers a signed-in browser, at most every ten minutes. Only pages: not
 * an API answer, not a WebSocket. A response that sets the session cookie
 * itself (a sign-in, a sign-out) is left as it is.
 */
function slideCookie(req, res) {
  const sid = wantsHtml(req) && cookies(req)[SESSION_COOKIE]
  if (!sid) return
  const writeHead = res.writeHead
  res.writeHead = function (status, ...rest) {
    res.writeHead = writeHead
    try {
      let given = rest.at(-1)
      if (Array.isArray(given)) return writeHead.call(res, status, ...rest)
      if (!given || typeof given !== 'object') rest.push((given = {}))
      const name = Object.keys(given).find((key) => key.toLowerCase() === 'set-cookie')
      const set = [name ? given[name] : res.getHeader('set-cookie')].flat().filter(Boolean).map(String)
      if (status < 400 && !set.some((c) => c.startsWith(`${SESSION_COOKIE}=`)) && store.cookieDue(sid)) {
        if (name) delete given[name]
        given['set-cookie'] = [...set, cookie(SESSION_COOKIE, sid, store.sessionMaxAgeSeconds), cookie(SEEN_COOKIE, '1', store.sessionMaxAgeSeconds)]
      }
    } catch (e) { log(`cookie refresh: ${e.message}`) }
    return writeHead.call(res, status, ...rest)
  }
}

/** The Cookie header without the gate's own cookies, for dsh. */
function cookieForDsh(header) {
  if (!header) return header
  const kept = String(header).split(';').map((s) => s.trim()).filter((p) => p && !OWN_COOKIES.has(p.split('=')[0]))
  return kept.length ? kept.join('; ') : undefined
}

// ------------------------------------------------------------- identities
/** The person a request acts as, or null. */
function personOf(req, access) {
  if (access.service) return SERVICE_TOKEN_USER ? users.getUser(SERVICE_TOKEN_USER) : null
  const sid = cookies(req)[SESSION_COOKIE]
  const s = store.getSession(sid, req.headers['user-agent'])
  if (!s) return null
  const u = users.getUser(s.userId)
  if (!u) return null
  // The reading an open Notifications page makes by itself every 20 seconds is not the person at work:
  // it leaves "Last seen" (the person's record) as it is. The session above is read as for any request.
  const follows = req.method === 'GET' && req.headers['x-harness-waits'] === '1' && String(req.url).split('?')[0] === '/__harness/api/inbox'
  if (!follows) users.touch(u)
  return u
}

// ------------------------------------------------------------- responses
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'cache-control': 'no-store', ...headers })
  res.end(body)
}
const html = (res, status, body, headers = {}) =>
  send(res, status, body, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', ...headers })
const json = (res, status, value, headers = {}) => send(res, status, JSON.stringify(value), { 'content-type': 'application/json', ...headers })
const redirect = (res, location, headers = {}) => send(res, 302, '', { location, ...headers })
/**
 * A same-site hop: a page that moves on by itself. Used where the browser got
 * here through a cross-site redirect chain (GitHub's sign-in callback), in
 * which Safari withholds SameSite=Strict cookies such as dsh's: dsh's own
 * redirect after `/?token=` would then arrive without the cookie it just set,
 * and the gate would send it back to `/?token=`, round and round. A
 * navigation started by this page counts as same-site, so the cookie goes.
 */
const bounce = (res, location, headers = {}, { keepHash = false } = {}) => {
  const to = JSON.stringify(location).replace(/</g, '\\u003c')
  const attr = location.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c])
  // keepHash: the address the browser asked for goes on with its #fragment, which never reaches the server. This
  // page's own address is first set to another one, so going to the same address plus its fragment still loads it.
  const go = keepHash ? `var h=location.hash;history.replaceState(null,'','/__harness/hop');location.replace(${to}+h)` : `location.replace(${to})`
  return html(res, 200, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${attr}"><script>${go}</script>`, headers)
}
const crossSite = (req) => req.headers['sec-fetch-site'] === 'cross-site'
const deny = (res, why) => send(res, 403, `Forbidden: ${why}\n`, { 'content-type': 'text/plain; charset=utf-8' })

const wantsHtml = (req) => req.method === 'GET' && /text\/html/.test(String(req.headers.accept || ''))

/** Unsafe methods only from our own pages: same Origin, and our header for the API. */
function sameOrigin(req, needHeader) {
  const origin = req.headers.origin
  if (ORIGIN && origin && origin !== ORIGIN) return false
  if (ORIGIN && !origin && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return false
  if (needHeader && req.headers['x-harness'] !== '1') return false
  return true
}

async function readBody(req, limit = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 })
    chunks.push(c)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw Object.assign(new Error('expected JSON'), { status: 400 })
  }
}

// ------------------------------------------------------------- tokens
const tokenFile = (login) => `tokens/${login}.json`
const readToken = (login) => store.readJson(tokenFile(login), null)

function saveToken(u, rec) {
  store.writeJson(tokenFile(u.login), { ...rec, login: u.login })
  try {
    users.writeGitToken(u, rec.accessToken)
  } catch (e) {
    log(`could not write @${u.login}'s git token: ${e.message}`)
  }
}

// Refresh every signed-in person's token a while before it expires (GitHub
// App user tokens last 8 h; the refresh token lasts 6 months and is replaced
// each time), and put it back in their profile if something removed it.
const REFRESH_EVERY_MS = Number(env.VERTEX_REFRESH_SECONDS || env.HARNESS_REFRESH_SECONDS || 300) * 1000
const REFRESH_AHEAD_MS = 60 * 60_000
const refreshing = new Map()
async function refreshUser(u, force = false) {
  if (refreshing.has(u.login)) return refreshing.get(u.login)
  const job = (async () => {
    const rec = readToken(u.login)
    if (!rec || !app) return null
    if (!force && !(rec.expiresAt && rec.expiresAt - Date.now() < REFRESH_AHEAD_MS)) {
      users.writeGitToken(u, rec.accessToken)
      return rec
    }
    if (!rec.refreshToken) return rec
    try {
      const next = await gh.refreshToken(app, rec.refreshToken)
      saveToken(u, next)
      log(`refreshed @${u.login}'s GitHub token (valid until ${new Date(next.expiresAt || 0).toISOString()})`)
      return next
    } catch (e) {
      log(`token refresh for @${u.login} failed: ${e.code || e.message}`)
      if (e.code === 'bad_refresh_token') store.writeJson(tokenFile(u.login), { ...rec, broken: true })
      return null
    }
  })().finally(() => refreshing.delete(u.login))
  refreshing.set(u.login, job)
  return job
}

async function refreshAll() {
  for (const login of store.liveUserIds()) {
    const u = users.getUser(login)
    if (u) await refreshUser(u).catch((e) => log(`refresh @${login}: ${e.message}`))
  }
}
setTimeout(refreshAll, 10_000).unref()
setInterval(refreshAll, REFRESH_EVERY_MS).unref()

// ----------------------------------------------------------------- brand
// GET for everyone (the apps and the sign-in page read it before any sign-in); changes for admins only.
async function brandRoute(req, res, url, me, access) {
  const slot = decodeURIComponent(url.pathname.slice('/__harness/api/brand'.length).replace(/^\//, ''))
  if (req.method === 'GET' && !slot) return json(res, 200, brand.info(), { 'cache-control': 'no-cache' })
  if (!me || access.service) return json(res, 401, { error: 'signed out' })
  if (me.role !== 'admin') return json(res, 403, { error: 'admins only' })
  if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
  const said = (detail) => { log(`@${me.login}: ${detail}`); audit.record({ who: me.login, kind: 'admin', detail }) }
  try {
    if (!slot && req.method === 'POST') {
      const body = await readBody(req)
      const before = brand.info()
      const out = brand.set({ name: body.name, colors: body.colors, fonts: body.fonts })
      if (body.name !== undefined && out.name !== before.name) said(out.customName ? `Named the server "${out.name}" (Brand)` : 'Put the server name back to Vertex (Brand)')
      for (const kind of ['colors', 'fonts']) {
        for (const key of Object.keys(body[kind] ?? {})) {
          const was = before[kind][key].value, now = out[kind][key].value
          if (was !== now) said(`${now ? `Set ${out[kind][key].label} to ${now}` : `Put ${out[kind][key].label} back to Vertex's`} (Brand)`)
        }
      }
      return json(res, 200, out)
    }
    if (slot && req.method === 'PUT') {
      const out = brand.put(slot, await readBodyBytes(req, 6 << 20))
      said(`Replaced the picture "${out.images[slot].label}" (Brand)`)
      return json(res, 200, out)
    }
    if (slot && req.method === 'DELETE') {
      const out = brand.remove(slot)
      said(`Put the picture "${out.images[slot].label}" back to Vertex's (Brand)`)
      return json(res, 200, out)
    }
    return json(res, 405, { error: 'method not allowed' })
  } catch (e) {
    if (!e.status) log(`brand: ${e.stack || e.message}`)
    return json(res, e.status || 500, { error: e.status ? e.message : 'The change did not go through' })
  }
}

// The theme for everyone (gate/platform-theme.mjs), admins only: GET what is applied and the themes the
// admin installed; POST {name} applies one of those to everyone; DELETE takes it off everyone.
let themeChange = Promise.resolve()
async function themeRoute(req, res, me, access) {
  if (!me || access.service) return json(res, 401, { error: 'signed out' })
  if (me.role !== 'admin') return json(res, 403, { error: 'admins only' })
  const profile = path.join(users.getUser(me.login).dshHome, 'profiles', 'web')
  const view = () => ({ applied: platformTheme.current(), installed: platformTheme.themesIn(profile).map(({ name, version, description, problem }) => ({ name, version, description, problem })) })
  if (req.method === 'GET') return json(res, 200, view(), { 'cache-control': 'no-store' })
  if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
  const said = (detail) => { log(`@${me.login}: ${detail}`); audit.record({ who: me.login, kind: 'admin', detail }) }
  try {
    let body = null
    if (req.method === 'POST') body = await readBody(req)
    else if (req.method !== 'DELETE') return json(res, 405, { error: 'method not allowed' })
    // One change at a time, whole: the change, every profile linked again, then the copies nothing uses removed
    // (kept when a profile could not be linked: it may still point at one).
    const run = themeChange.then(async () => {
      let detail = null
      if (body) {
        const out = platformTheme.apply(profile, String(body?.name ?? ''), me.login)
        detail = `Applied the theme ${out.name} ${out.version} to everyone (Brand)`
      } else {
        const was = platformTheme.current()
        platformTheme.clear()
        if (was) detail = `Took the theme ${was.name} off everyone (Brand)`
      }
      const linked = await users.relinkProfiles()
      if (!linked.failed.length) { try { platformTheme.tidy() } catch (e) { log(`theme: ${e.message}`) } }
      return { detail, linked }
    })
    themeChange = run.catch(() => {})
    const { detail, linked } = await run
    if (detail) said(detail)
    return json(res, 200, { ...view(), linked: linked.done.length, failed: linked.failed })
  } catch (e) {
    if (!e.status) log(`theme: ${e.stack || e.message}`)
    return json(res, e.status || 500, { error: e.status ? e.message : 'The change did not go through' })
  }
}

// Plugin versions for everyone (gate/plugin-versions.mjs), admins only: GET what is managed and the plugins
// the admin installed; POST {plugins: {name: 'same' | 'everyone' | null}} sets them at the admin's versions
// and brings every other person's profile in line at once.
let versionsChange = Promise.resolve()
const versionsFollowed = new Map() // login -> revision their profile was last brought in line with
const versionsRunning = new Set()

/** One dsh service call (pluginManager, pluginMarket) to a person's dsh, as the gate: resolves with its value, rejects on a refusal. */
async function dshCall(dsh, service, method, args) {
  const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { method: 'POST', path: `/api/${service}/${method}`, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: `${service}/${method}`, payload: { args } })) })
  let answer = null
  try { answer = JSON.parse(out.body.toString('utf8')) } catch { /* not JSON: said below */ }
  if (out.status !== 200 || !answer?.result) throw new Error(`dsh answered ${out.status} to ${method}`)
  if (!answer.result.ok) throw new Error(answer.result.error?.message || `dsh refused ${method}`)
  return answer.result.value
}
/** One plugin manager call to a person's dsh. */
const pluginCall = (dsh, method, args) => dshCall(dsh, 'pluginManager', method, args)

/** The admin whose GitHub access fetches plugins from private repositories: who last applied, else any admin. */
function copyAccess() {
  const tokenOf = (u) => { try { return JSON.parse(fs.readFileSync(path.join(u.dshHome, 'git-workspace', 'github.json'), 'utf8')).token || '' } catch { return '' } }
  const by = users.getUser(pluginVersions.current().by)
  const admins = [by, ...users.listUsers().map((p) => users.getUser(p.login))].filter((u) => u?.role === 'admin')
  for (const u of admins) { const token = tokenOf(u); if (token) return { login: u.login, token } }
  return { login: '', token: '' }
}

/**
 * Steps of a plan whose plugin comes from a private repository install the server's copy of the admin's version
 * (gate/plugin-copies.mjs), which people fetch without needing access to that repository.
 */
async function withCopies(plan) {
  for (const step of plan) {
    if (step.install) continue
    if (!(await pluginCopies.isPrivate(step.spec))) continue
    const { login, token } = copyAccess()
    try {
      step.install = await pluginCopies.ensure(step.spec, step.name, token)
    } catch (e) {
      const repo = gitSource(step.spec)?.repo || 'its repository'
      const why = plainWhy(e.stderr || e.message)
      log(`plugin copies: ${step.name}: ${e.stderr || e.message}`)
      step.error = why.startsWith('their GitHub account cannot read')
        ? `${login ? `@${login}'s` : 'the admins\''} GitHub access cannot read ${repo} either, so the server could not fetch it`
        : `the server could not fetch it from ${repo}: ${why}`
    }
  }
  return plan
}

/** Bring one person's profile in line with what is managed. Admins keep their own versions. */
async function alignPerson(u, { start = false } = {}) {
  const full = users.getUser(u.login)
  if (!full) return { done: [], failed: [] }
  const { revision } = pluginVersions.current()
  // Admins keep their own versions; they follow the shared folder when they hold no copy of their own.
  const profileDir = path.join(full.dshHome, 'profiles', 'web')
  let held = {}
  try { held = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')).dependencies ?? {} } catch { /* no profile yet */ }
  const plan = pluginVersions.planFor(profileDir, u.login).filter((step) => full.role !== 'admin' || step.action === 'release' || (step.install && (step.from === null || String(held[step.name] ?? '').startsWith('link:'))))
  if (!plan.length) { versionsFollowed.set(u.login, revision); return { done: [], failed: [] } }
  const dsh = start ? await users.ensureDsh(full, PUBLIC_HOST) : users.runningDsh(full)
  if (!dsh) return { done: [], failed: [], later: true }
  const out = await pluginVersions.carryOut(await withCopies(plan), (method, args) => pluginCall(dsh, method, args))
  if (!out.failed.length) versionsFollowed.set(u.login, revision)
  for (const f of out.failed) log(`plugin versions: @${u.login} ${f.name}: ${f.why}`)
  if (out.done.length) audit.record({ who: u.login, kind: 'admin', detail: `Plugins set to the admin's versions: ${out.done.map((d) => `${d.name} ${d.version}`).join(', ')}` })
  return out
}

/** After a person's dsh is up: their profile follows a change made while it was not, once per change. */
function followVersions(u) {
  if (u.role === 'admin' || versionsRunning.has(u.login)) return
  if (versionsFollowed.get(u.login) === pluginVersions.current().revision) return
  versionsRunning.add(u.login)
  const { revision } = pluginVersions.current()
  versionsChange.then(() => alignPerson(u))
    // Tried once per change: what failed is in the log, and the admin's next Apply tries again.
    .then((out) => { if (!out.later) versionsFollowed.set(u.login, revision) })
    .catch((e) => { versionsFollowed.set(u.login, revision); log(`plugin versions: @${u.login}: ${e.message}`) })
    .finally(() => versionsRunning.delete(u.login))
}

/**
 * The plugins installed for everyone, copied once from the admin's profile into the shared folder
 * (gate/plugin-shared.mjs) and linked into every profile when that changed. A plugin that cannot be shared stays
 * installed in each profile.
 */
async function shareEveryone() {
  const managed = pluginVersions.current()
  const admin = users.getUser(managed.by)
  const profile = admin ? path.join(admin.dshHome, 'profiles', 'web') : null
  const mine = new Map(profile ? pluginVersions.installedIn(profile).map((p) => [p.name, p]) : [])
  const installed = (name) => { const p = mine.get(name); return p ? { spec: p.spec, directory: path.join(profile, 'node_modules', ...name.split('/')) } : null }
  const out = pluginShared.sync(managed.plugins, installed, sameCopy, users.listUsers().map((p) => p.login))
  for (const s of out.skipped) log(`plugin sharing: ${s.name} is installed in each profile instead: ${s.why}`)
  // Each person's dsh then links it in (alignPerson), so a running dsh loads it from the shared folder at once.
  return out
}

/** Every person's profile brought in line with what is managed (their dsh started if needed). */
async function alignEveryone() {
  try { await shareEveryone() } catch (e) { log(`plugin sharing: ${e.stack || e.message}`) }
  const people = { done: [], failed: [] }
  for (const person of users.listUsers()) {
    try {
      const out = await alignPerson(person, { start: true })
      if (out.done.length) people.done.push({ login: person.login, plugins: out.done })
      for (const f of out.failed) people.failed.push({ login: person.login, ...f })
    } catch (e) {
      log(`plugin versions: @${person.login}: ${e.message}`)
      people.failed.push({ login: person.login, name: '', why: e.message })
    }
  }
  // Every profile follows the shared folder now: copies nothing links to any more can go.
  if (!people.failed.length) { try { pluginShared.tidy() } catch (e) { log(`plugin sharing: ${e.message}`) } }
  return people
}

// Automatic plugin updates (gate/plugin-auto-update.mjs), admins only: GET the setting and the last run;
// PUT {on, everyHours, people} changes it; POST runs it now. Runs take turns with "Apply to everyone".
let updateRules = null
const autoFollowed = new Map() // login -> id of the last run their own plugins were updated for
const autoRunning = new Set()
let autoRun = null

/** Update a person's own plugins (not the managed ones) from their own Discover indexes. */
async function updatePersonPlugins(dsh, { skip = new Set() } = {}) {
  updateRules ??= loadUpdateRules()
  const call = (service, method, args) => dshCall(dsh, service, method, args)
  const updates = (await findUpdates(call, updateRules)).filter((u) => !skip.has(u.name))
  return installUpdates(updates, call, updateRules)
}

/** One run: the leading admin's plugins, the managed plugins moved to their versions, then people's own. */
function runAutoUpdate(how) {
  if (autoRun) return autoRun
  const run = versionsChange.then(async () => {
    const setting = pluginAutoUpdate.current()
    const done = [], failed = []
    const admin = setting.by ? users.getUser(setting.by) : null
    if (!admin || admin.role !== 'admin') {
      failed.push({ login: setting.by, name: '', why: 'the admin who turned automatic updates on is no longer an admin; turn it on again' })
      return pluginAutoUpdate.finished({ how, done, failed })
    }
    try {
      const dsh = await users.ensureDsh(admin, PUBLIC_HOST)
      const out = await updatePersonPlugins(dsh)
      for (const d of out.done) done.push({ login: admin.login, ...d })
      for (const f of out.failed) failed.push({ login: admin.login, ...f })
    } catch (e) {
      failed.push({ login: admin.login, name: '', why: e.message })
    }
    // The plugins managed for everyone follow the admin's versions as they are now.
    const profile = path.join(admin.dshHome, 'profiles', 'web')
    const installed = new Map(pluginVersions.installedIn(profile).map((p) => [p.name, p]))
    const moved = {}
    for (const [name, p] of Object.entries(pluginVersions.current().plugins)) {
      const mine = installed.get(name)
      if (mine && mine.spec !== p.spec) moved[name] = p.mode
    }
    if (Object.keys(moved).length) {
      const after = pluginVersions.set(profile, moved, admin.login).plugins
      const said = Object.keys(moved).map((name) => `${name} ${after[name].version}`).join(', ')
      log(`plugin auto-update: managed plugins moved to ${said}`)
      audit.record({ who: admin.login, kind: 'admin', detail: `Automatic updates: plugins for everyone moved to ${said}` })
    }
    const people = await alignEveryone()
    for (const d of people.done) for (const p of d.plugins) done.push({ login: d.login, name: p.name, from: '', to: p.version })
    for (const f of people.failed) failed.push(f)
    // People's own plugins: now for those whose Vertex runs, at their next start for the others.
    if (setting.people) {
      for (const person of users.listUsers()) {
        if (person.login === admin.login) continue
        const dsh = users.runningDsh(users.getUser(person.login))
        if (!dsh) continue
        const out = await updateOwn(person, dsh)
        done.push(...out.done)
        failed.push(...out.failed)
      }
    }
    if (done.length) audit.record({ who: admin.login, kind: 'admin', detail: `Automatic updates: ${done.map((d) => `@${d.login} ${d.name} ${d.to}`).join(', ')}` })
    for (const f of failed) log(`plugin auto-update: @${f.login} ${f.name}: ${f.why}`)
    return pluginAutoUpdate.finished({ how, done, failed })
  })
  versionsChange = run.catch(() => {})
  autoRun = run.finally(() => { autoRun = null; for (const u of users.listUsers()) if (users.runningDsh(users.getUser(u.login))) autoFollowed.set(u.login, pluginAutoUpdate.current().last?.id) })
  return autoRun
}

/** A person's own plugins updated once for the last run; the managed ones are left to "Plugins for everyone". */
async function updateOwn(person, dsh) {
  const skip = new Set(Object.keys(pluginVersions.current().plugins))
  try {
    const out = await updatePersonPlugins(dsh, { skip })
    return { done: out.done.map((d) => ({ login: person.login, ...d })), failed: out.failed.map((f) => ({ login: person.login, ...f })) }
  } catch (e) {
    return { done: [], failed: [{ login: person.login, name: '', why: e.message }] }
  }
}

/** After a person's dsh is up: their own plugins follow a run made while it was not, once per run. */
function followAutoUpdate(u) {
  const { on, people, by, last } = pluginAutoUpdate.current()
  if (!on || !people || !last || u.login === by || autoRun || autoRunning.has(u.login)) return
  if (autoFollowed.get(u.login) === last.id) return
  const dsh = users.runningDsh(users.getUser(u.login))
  if (!dsh) return
  autoRunning.add(u.login)
  autoFollowed.set(u.login, last.id)
  versionsChange.then(() => updateOwn(u, dsh))
    .then((out) => {
      for (const f of out.failed) log(`plugin auto-update: @${f.login} ${f.name}: ${f.why}`)
      if (out.done.length) audit.record({ who: u.login, kind: 'admin', detail: `Automatic updates: ${out.done.map((d) => `${d.name} ${d.to}`).join(', ')}` })
    })
    .catch((e) => log(`plugin auto-update: @${u.login}: ${e.message}`))
    .finally(() => autoRunning.delete(u.login))
}

async function pluginAutoUpdateRoute(req, res, me, access) {
  if (!me || access.service) return json(res, 401, { error: 'signed out' })
  if (me.role !== 'admin') return json(res, 403, { error: 'admins only' })
  const view = () => ({ ...pluginAutoUpdate.current(), running: Boolean(autoRun) })
  if (req.method === 'GET') return json(res, 200, view(), { 'cache-control': 'no-store' })
  if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
  try {
    if (req.method === 'PUT') {
      const s = pluginAutoUpdate.set(await readBody(req), me.login)
      const detail = s.on ? `Automatic plugin updates on, every ${s.everyHours} h${s.people ? ', people\'s own plugins too' : ''}` : 'Automatic plugin updates off'
      log(`@${me.login}: ${detail}`)
      audit.record({ who: me.login, kind: 'admin', detail })
      return json(res, 200, view())
    }
    if (req.method === 'POST') {
      // The admin who asks leads this run, and the ones after it.
      if (pluginAutoUpdate.current().by !== me.login) pluginAutoUpdate.set({}, me.login)
      await runAutoUpdate('now')
      return json(res, 200, view())
    }
    return json(res, 405, { error: 'method not allowed' })
  } catch (e) {
    if (!e.status) log(`plugin auto-update: ${e.stack || e.message}`)
    return json(res, e.status || 500, { error: e.status ? e.message : 'The change did not go through' })
  }
}

// Plugins that became one (gate/plugin-merges.mjs): once a person's dsh is up, the separate bundles they
// installed are replaced by the one bundle, for admins too, before their profile follows "Plugins for
// everyone". Once per person while the gate runs; a run that failed is tried again after MERGE_RETRY_MS.
const MERGE_RETRY_MS = 10 * 60_000
const mergesSettled = new Map() // login -> {ok, at}
const mergesRunning = new Map() // login -> the run's promise

/** @returns {Promise<void>} settled once the person's profile has nothing left to move, or the run ended. */
function followMerges(u, dsh) {
  if (mergesRunning.has(u.login)) return mergesRunning.get(u.login)
  const last = mergesSettled.get(u.login)
  if (last && (last.ok || Date.now() - last.at < MERGE_RETRY_MS)) return Promise.resolve()
  const full = users.getUser(u.login)
  if (!full) return Promise.resolve()
  const profile = path.join(full.dshHome, 'profiles', 'web')
  const keep = pendingMerges.keeper(u.login)
  for (const into of settledPending(profile, pendingMerges.of(u.login))) keep(into, null)
  const plan = mergePlanFor(profile, pendingMerges.of(u.login))
  if (!plan.length) { mergesSettled.set(u.login, { ok: true, at: Date.now() }); return Promise.resolve() }
  const run = versionsChange.then(() => mergeCarryOut(plan, {
    keep,
    manager: (method, args) => dshCall(dsh, 'pluginManager', method, args),
    market: (method, args) => dshCall(dsh, 'pluginMarket', method, args),
  })).then((out) => {
    for (const d of out.done) {
      log(`plugin merges: @${u.login} ${d.parts.join(', ')} -> ${d.into} ${d.version}`)
      audit.record({ who: u.login, kind: 'admin', detail: `Plugins regrouped: ${d.parts.join(', ')} became ${d.into}${d.version ? ` ${d.version}` : ''}` })
      if (full.role === 'admin' && d.spec) {
        const mine = pluginVersions.installedIn(profile).find((p) => p.name === d.into)
        pluginVersions.adoptMerge(u.login, { into: d.into, parts: d.parts, spec: mine?.spec ?? d.spec, version: mine?.version ?? d.version, description: mine?.description ?? '' })
      }
    }
    for (const f of out.failed) log(`plugin merges: @${u.login} ${f.into}: ${f.why}`)
    mergesSettled.set(u.login, { ok: !out.failed.length, at: Date.now() })
  }).catch((e) => {
    mergesSettled.set(u.login, { ok: false, at: Date.now() })
    log(`plugin merges: @${u.login}: ${e.message}`)
  }).finally(() => mergesRunning.delete(u.login))
  mergesRunning.set(u.login, run)
  return run
}

async function pluginVersionsRoute(req, res, me, access) {
  if (!me || access.service) return json(res, 401, { error: 'signed out' })
  if (me.role !== 'admin') return json(res, 403, { error: 'admins only' })
  const profile = path.join(users.getUser(me.login).dshHome, 'profiles', 'web')
  const view = () => {
    const managed = pluginVersions.current()
    return {
      managed: Object.entries(managed.plugins).map(([name, p]) => ({ name, ...p })), by: managed.by, at: managed.at,
      installed: pluginVersions.installedIn(profile).map(({ name, version, description }) => ({ name, version, description, mode: managed.plugins[name]?.mode ?? null })),
    }
  }
  if (req.method === 'GET') return json(res, 200, view(), { 'cache-control': 'no-store' })
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
  if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
  try {
    const body = await readBody(req)
    // One change at a time, whole: the setting, then every person's profile brought in line.
    const run = versionsChange.then(async () => {
      const before = pluginVersions.current().plugins
      const after = pluginVersions.set(profile, body?.plugins, me.login).plugins
      const said = []
      for (const [name, p] of Object.entries(after)) if (JSON.stringify(before[name]) !== JSON.stringify(p)) said.push(`${name} ${p.version} ${p.mode === 'everyone' ? 'installed for everyone' : 'same version for everyone who has it'}`)
      for (const name of Object.keys(before)) if (!after[name]) said.push(`${name} no longer managed`)
      if (said.length) { log(`@${me.login}: plugin versions: ${said.join('; ')}`); audit.record({ who: me.login, kind: 'admin', detail: `Plugins for everyone: ${said.join('; ')}` }) }
      return alignEveryone()
    })
    versionsChange = run.catch(() => {})
    const people = await run
    return json(res, 200, { ...view(), people })
  } catch (e) {
    if (!e.status) log(`plugin versions: ${e.stack || e.message}`)
    return json(res, e.status || 500, { error: e.status ? e.message : 'The change did not go through' })
  }
}

// --------------------------------------------------------- /__harness/ pages
async function harnessRoute(req, res, access, url) {
  const p = url.pathname
  const me = personOf(req, access)

  // A read-only link for someone outside: no sign-in, no script, never cached,
  // and the address is not sent on to any other site.
  if (p.startsWith(SHARE_PREFIX)) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed\n', { 'content-type': 'text/plain' })
    const found = await sharesGate.find(p.slice(SHARE_PREFIX.length))
    const headers = { 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }
    return found?.share ? html(res, 200, pages.sharePage(found.share), headers) : html(res, 404, pages.shareGonePage(), headers)
  }

  // The brand (gate/brand.mjs): its pictures and name for everyone, changed by admins.
  if (p.startsWith('/__harness/brand/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed\n', { 'content-type': 'text/plain' })
    return brand.serve(req, res, decodeURIComponent(p.slice('/__harness/brand/'.length)), url) ? undefined : send(res, 404, 'not found\n', { 'content-type': 'text/plain' })
  }
  if (p === '/__harness/api/brand/theme') return themeRoute(req, res, me, access)
  if (p === '/__harness/api/plugin-versions') return pluginVersionsRoute(req, res, me, access)
  if (p === '/__harness/api/plugin-auto-update') return pluginAutoUpdateRoute(req, res, me, access)
  if (p === '/__harness/api/brand' || p.startsWith('/__harness/api/brand/')) return brandRoute(req, res, url, me, access)

  if (pages.FAVICONS[p.slice('/__harness/'.length)]) {
    return send(res, 200, pages.FAVICONS[p.slice('/__harness/'.length)], { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' })
  }

  // The installed app (gate/pwa.mjs): its worker and manifest, the number on its icon, what is shared into it, the page for when the harness is away.
  if (await pwa.handle(req, res, { me: access.service ? null : me, url, trusted: sameOrigin(req, true) })) return

  if (p === '/__harness/account.js') {
    return send(res, 200, pages.ACCOUNT_JS, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' })
  }

  if (p === '/__harness/login') {
    const next = safeNext(url.searchParams.get('next'))
    if (me && !access.service) return redirect(res, next)
    const error = url.searchParams.get('error') === 'denied' ? 'GitHub sign-in was cancelled.' : ''
    // A browser that signed in here before goes straight back through GitHub
    // (silent once the app is authorized): no button to press again. Not
    // after a sign-out, a cancel or a refusal, so the page can be read.
    if (app && !error && cookies(req)[SEEN_COOKIE] === '1' && url.searchParams.get('stay') !== '1') {
      return redirect(res, `/__harness/auth/start?next=${encodeURIComponent(next)}`)
    }
    return html(res, 200, pages.loginPage({ next, error, ready: Boolean(app) }))
  }

  if (p === '/__harness/auth/start') {
    if (!app) return redirect(res, '/__harness/login')
    const state = crypto.randomBytes(18).toString('base64url')
    const next = safeNext(url.searchParams.get('next'))
    return redirect(res, gh.authorizeUrl(app, PUBLIC_HOST, state), {
      'set-cookie': cookie(OAUTH_COOKIE, store.sign({ state, next }, 15 * 60_000), 900),
    })
  }

  if (p === '/__harness/auth/callback') return authCallback(req, res, url)

  if (p === '/__harness/auth/installed') return bounce(res, '/')

  if (p === '/__harness/logout') {
    if (req.method !== 'POST' || !sameOrigin(req, false)) return send(res, 405, 'Use the Sign out button.\n')
    const sid = cookies(req)[SESSION_COOKIE]
    // The push device of this browser goes with the sign-out (the form carries its address): what is
    // told to this person no longer shows here, to whoever signs in next. Their other devices stay.
    if (me && !access.service) {
      try {
        for (const endpoint of new URLSearchParams(await readBodyText(req, 16 * 1024)).getAll('endpoint').slice(0, 4)) await pushGate.unsubscribe(me, { endpoint }).catch(() => {})
      } catch { /* a body that cannot be read never keeps anyone signed in */ }
      // A form without the address (the browser did not give it in time): the device kept with this sign-in goes all the same.
      if (store.sessionKey(sid)) await pushGate.signedOut(me, [browserId(store.sessionKey(sid))]).catch(() => {})
    }
    // Pages of this browser that are still connected stop too (gate/browsers.mjs).
    if (sid) { store.deleteSession(sid); browsers.drop(store.sessionKey(sid)) }
    if (me) { log(`@${me.login} signed out`); audit.record({ who: me.login, kind: 'sign-out' }) }
    // Signing out also forgets the browser, so the next visit shows the button.
    return send(res, 303, '', { location: '/__harness/login', 'set-cookie': [cookie(SESSION_COOKIE, '', 0), cookie(SEEN_COOKIE, '', 0)] })
  }

  if (p === '/__harness/setup' || p === '/__harness/setup/done') return setupRoute(req, res, access, url, me)

  // The plugins' own addresses (gate/plugins.mjs `harnessRoute`): each one checks who may open them.
  if (plugins && await plugins.harnessRoute(req, res, { access, url, me, origin: ORIGIN })) return

  // For the Inbox (workbench): what the harness itself needs an admin for, and what the plugins have waiting on this person.
  if (p === '/__harness/api/attention' && req.method === 'GET') {
    if (!me) return json(res, 401, { error: 'signed out' })
    return json(res, 200, { attention: [...(me.role === 'admin' ? status.attention(new Date(STARTED_AT).toISOString()) : []), ...guard.attention(me.login), ...(me.role === 'admin' ? await upkeep.attention(me.login) : []), ...(await plugins?.attention(me.login) ?? [])] })
  }
  // The Mac app's updates, relayed from the repository's GitHub Releases (gate/app-updates.mjs).
  if (p === APP_UPDATES_PATH || p.startsWith(`${APP_UPDATES_PATH}/`)) {
    return void await appUpdates.handle(req, res, { user: access.service ? null : me, origin: ORIGIN || `http://${PUBLIC_HOST}` })
  }
  if (p === '/__harness/api/me') {
    if (!me) return json(res, 401, { error: 'signed out' })
    return json(res, 200, { login: me.login, name: me.name, avatar: me.avatar, role: me.role, boot: BOOT_ID, updating: Boolean(draining), changes: CHANGES, links: serverLinks(me) })
  }

  // A page error from an open page, into the error log (gate/status.mjs).
  if (p === '/__harness/api/client-error' && req.method === 'POST') {
    if (!me) return json(res, 401, { error: 'signed out' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    if (!clientErrors.allow(me.login)) return json(res, 429, { error: 'too many reports' })
    try { return json(res, 202, clientErrors.record(me.login, await readBodyText(req, CLIENT_ERROR_BYTES))) } catch (e) { return json(res, e.status || 400, { error: e.status ? e.message : 'send JSON' }) }
  }

  if (p === '/__harness/status' || p.startsWith('/__harness/api/status')) {
    if (!me) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/__harness/status')}`) : json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return wantsHtml(req) ? html(res, 403, pages.messagePage('Admins only', 'The Status page is for admins.')) : json(res, 403, { error: 'admins only' })
    if (p === '/__harness/status') return html(res, 200, pages.statusPage())
    if (p === '/__harness/api/status/errors' && req.method === 'DELETE') {
      if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
      status.clear()
      audit.record({ who: me.login, kind: 'admin', detail: 'Cleared the error log' })
      return json(res, 200, { cleared: true })
    }
    if (p === '/__harness/api/status/history' && req.method === 'GET') return json(res, 200, history.list())
    if (p !== '/__harness/api/status' || req.method !== 'GET') return json(res, 404, { error: 'not found' })
    return json(res, 200, { guard: guard.state(), upkeep: await upkeep.state(), budget: await budget.get(), ...await statusNow() })
  }

  // Announcements (gate/announce.mjs): everyone reads and dismisses, admins write and remove.
  if (p === '/__harness/api/announcements') {
    if (!me) return json(res, 401, { error: 'signed out' })
    const admin = me.role === 'admin'
    if (req.method === 'GET') return json(res, 200, { announcements: await announcements.forPerson(me.login), ...(admin && url.searchParams.get('all') === '1' ? { all: await announcements.all() } : {}) })
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (access.service) return json(res, 401, { error: 'signed out' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = await readBody(req, 4096)
      if (body.action === 'dismiss') return json(res, 200, await announcements.dismiss(me.login, body.id))
      if (!admin) return json(res, 403, { error: 'admins only' })
      if (body.action === 'add') {
        const made = await announcements.add(me, { text: body.text, level: body.level, until: body.until })
        audit.record({ who: me.login, kind: 'admin', detail: `Posted the announcement "${made.text.slice(0, 80)}" (${made.level}${made.until ? `, until ${made.until}` : ''})` })
        return json(res, 200, made)
      }
      if (body.action === 'remove') {
        const gone = await announcements.remove(body.id)
        audit.record({ who: me.login, kind: 'admin', detail: `Removed the announcement "${gone.text.slice(0, 80)}"` })
        return json(res, 200, { removed: gone.id })
      }
      return json(res, 400, { error: 'unknown action' })
    } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : 'Announcements are unavailable.' }) }
  }

  // A person's own last seven days, for Today (gate/weekly.mjs).
  if (p === '/__harness/api/week') {
    if (!me) return json(res, 401, { error: 'signed out' })
    if (req.method !== 'GET') return json(res, 405, { error: 'read only' })
    return json(res, 200, await weekly.week(me))
  }

  // The nightly upkeep (gate/upkeep.mjs): its switch and "run now", admins only.
  if (p === '/__harness/api/upkeep') {
    if (!me || access.service) return json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return json(res, 403, { error: 'admins only' })
    if (req.method === 'GET') return json(res, 200, await upkeep.state())
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = await readBody(req)
      if (body.action === 'set') return json(res, 200, await upkeep.set(me, { enabled: body.enabled, hour: body.hour, timeZone: body.timeZone }))
      if (body.action === 'run') return json(res, 200, { run: await upkeep.run(me.login, { manual: true }), ...await upkeep.state() })
      return json(res, 400, { error: 'unknown action' })
    } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : 'The upkeep check failed.' }) }
  }

  // Web push: each person's own devices (the worker a browser keeps is served by gate/pwa.mjs).
  if (p === '/__harness/api/push') {
    if (!me || access.service) return json(res, 401, { error: 'signed out' })
    if (req.method === 'GET') return json(res, 200, await pushGate.state(me))
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = await readBody(req)
      // The device is kept with the sign-in of this browser: signed out from another one, it goes too.
      const signIn = store.sessionKey(cookies(req)[SESSION_COOKIE])
      if (body.action === 'subscribe') return json(res, 200, { device: await pushGate.subscribe(me, body.subscription, body.label, body.timeZone, signIn && browserId(signIn)) })
      if (body.action === 'here') return json(res, 200, await pushGate.here(me, { endpoint: body.endpoint, session: signIn && browserId(signIn) }))
      if (body.action === 'unsubscribe') return json(res, 200, { removed: await pushGate.unsubscribe(me, { id: body.id, endpoint: body.endpoint }) })
      if (body.action === 'test') return json(res, 200, await pushGate.test(me))
      // The browser's own time zone, kept only when the person has none stored (the Monday summary is read in it).
      if (body.action === 'zone') return json(res, 200, await pushGate.setZone(me, body.timeZone))
      if (body.action === 'prefs') return json(res, 200, await pushGate.setPrefs(me, { events: body.events, quiet: body.quiet }))
      // The person's own outgoing webhook (gate/webhook.mjs); its secret is in the answer of `webhook.set` only.
      if (body.action === 'webhook.set') return json(res, 200, await pushGate.webhooks.set(me, body.url))
      if (body.action === 'webhook.remove') return json(res, 200, await pushGate.webhooks.remove(me))
      if (body.action === 'webhook.resume') return json(res, 200, await pushGate.webhooks.resume(me))
      if (body.action === 'webhook.test') return json(res, 200, await pushGate.webhooks.test(me))
      return json(res, 400, { error: 'unknown action' })
    } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : 'Notifications are unavailable.' }) }
  }

  // Voice (gate/voice.mjs): dictation and reading aloud through LiteLLM.
  if (p === VOICE_PATH || p.startsWith(`${VOICE_PATH}/`)) {
    if (!me || access.service) return json(res, 401, { error: 'signed out' })
    if (req.method !== 'GET' && !sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    // Switched off: the page reads "nothing is available" and hides its buttons.
    if (switches.blocked(p)) return p === VOICE_PATH && req.method === 'GET' ? json(res, 200, { stt: false, tts: false, voices: [], settings: { autoRead: false, voice: 'auto', speed: 1 }, switchedOff: true }) : json(res, 403, { error: refusal(switches.blocked(p)), switchedOff: 'voice' })
    return voiceGate.handle(req, res, me, p, { json, readBody })
  }

  // Keys for outside agents (MCP): each person makes and revokes their own.
  if (p === '/__harness/connect' || p === '/__harness/api/mcp') {
    if (!me || access.service) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/')}`) : json(res, 401, { error: 'signed out' })
    if (p === '/__harness/connect') return html(res, 200, pages.connectPage())
    if (req.method === 'GET') return json(res, 200, await mcpGate.list(me))
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = await readBody(req)
      if (body.action === 'create') {
        const made = await mcpGate.create(me, body.name)
        audit.record({ who: me.login, kind: 'mcp', detail: `Made the key "${made.key.name}"` })
        return json(res, 200, made)
      }
      if (body.action === 'revoke') {
        const gone = await mcpGate.revoke(me, String(body.id || ''))
        audit.record({ who: me.login, kind: 'mcp', detail: `Revoked the key "${gone.name}"` })
        return json(res, 200, gone)
      }
      return json(res, 400, { error: 'unknown action' })
    } catch (e) { return json(res, e.status || 400, { error: e.message }) }
  }

  // Signed-in browsers (gate/browsers.mjs): each person sees and ends their own sign-ins.
  if (p === '/__harness/browsers' || p === '/__harness/api/browsers') {
    if (!me || access.service) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/')}`) : json(res, 401, { error: 'signed out' })
    if (p === '/__harness/browsers') return html(res, 200, pages.browsersPage())
    const current = store.sessionKey(cookies(req)[SESSION_COOKIE])
    if (req.method === 'GET') return json(res, 200, { browsers: browsers.list(me.login, current) })
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = await readBody(req, 1024)
      if (body.action === 'signout') {
        const out = browsers.signOut(me.login, body.id, current)
        log(`@${me.login} signed out one of their browsers`)
        // Its own browser: the cookies go too, so the next page is the sign-in page.
        return json(res, 200, out, out.current ? { 'set-cookie': [cookie(SESSION_COOKIE, '', 0), cookie(SEEN_COOKIE, '', 0)] } : {})
      }
      if (body.action === 'others') return json(res, 200, browsers.signOutOthers(me.login, current))
      return json(res, 400, { error: 'unknown action' })
    } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : 'Could not sign that browser out.' }) }
  }

  // "Download my data" (gate/mydata.mjs): what the harness keeps about the person who asks, as one JSON file.
  if (p === '/__harness/api/my-data' || p === '/__harness/api/my-data/summary') {
    if (!me || access.service) return json(res, 401, { error: 'signed out' })
    if (req.method !== 'GET') return json(res, 405, { error: 'read only' })
    if (crossSite(req)) return deny(res, 'cross-site request')
    // What is inside, before the download: counts and sizes. No file is made and no agent is started.
    if (p === '/__harness/api/my-data/summary') return json(res, 200, await myData.summary(me, { currentKey: store.sessionKey(cookies(req)[SESSION_COOKIE]), timeZone: req.headers['x-time-zone'] ?? url.searchParams.get('zone') }), { 'cache-control': 'no-store' })
    let file
    // One file at a time per person, and a short wait between two (gate/mydata.mjs).
    try { file = await myData.take(me, { currentKey: store.sessionKey(cookies(req)[SESSION_COOKIE]), timeZone: req.headers['x-time-zone'] ?? url.searchParams.get('zone') }) } catch (e) {
      if (e.status !== 429) throw e
      return json(res, 429, { error: e.message, reason: e.reason, wait: e.retryAfter }, { 'retry-after': String(e.retryAfter), 'cache-control': 'no-store' })
    }
    // Their browser left while the file was being made: nothing was handed out, so no wait for the next one.
    if (res.destroyed || req.socket?.destroyed) { myData.forget(me); return undefined }
    // The same when the connection drops before the whole file is sent.
    res.once('close', () => { if (!res.writableFinished) myData.forget(me) })
    log(`@${me.login} downloaded their data`)
    return send(res, 200, `${JSON.stringify(file, null, 2)}\n`, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${myData.fileName(me)}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  }

  // A project's chats, totalled (project-settings' Usage tab): the person's own only.
  if (p === '/__harness/api/usage/sessions') {
    if (!me) return json(res, 401, { error: 'signed out' })
    if (req.method !== 'GET') return json(res, 405, { error: 'read only' })
    const ids = String(url.searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter((id) => /^[\w-]{1,150}$/.test(id)).slice(0, 500)
    return json(res, 200, { sessions: usage.sessions({ login: me.login, ids }) })
  }
  // Usage: everyone sees their own, admins see everyone's.
  if (p === '/__harness/usage' || p === '/__harness/api/usage' || p === '/__harness/api/usage/export') {
    if (!me) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/')}`) : json(res, 401, { error: 'signed out' })
    if (p === '/__harness/usage') return html(res, 200, pages.usagePage())
    if (req.method !== 'GET') return json(res, 405, { error: 'read only' })
    const admin = me.role === 'admin'
    // An admin sees everyone, or only their own with `mine=1`; anyone else sees their own.
    const scope = { days: Number(url.searchParams.get('days')) || 30, login: admin && url.searchParams.get('mine') !== '1' ? '' : me.login }
    if (p === '/__harness/api/usage/export') {
      // The same numbers as a CSV file (one line per day, person and model); not for another site's page.
      if (crossSite(req)) return deny(res, 'cross-site request')
      const name = usage.csvName(scope)
      if (!scope.login) audit.record({ who: me.login, kind: 'admin', detail: `Exported everyone's usage as CSV (${name})` })
      return sendCsv(res, usage.csv(scope), name).catch((e) => { log(`usage export: ${e.message}`); res.destroy() })
    }
    return json(res, 200, { admin, budget: await budget.get(), ...usage.report(scope) })
  }

  // The test set: everyone reads the scores, admins manage the cases and run it.
  if (p === '/__harness/testset' || p === '/__harness/api/testset') {
    if (!me) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/__harness/testset')}`) : json(res, 401, { error: 'signed out' })
    if (p === '/__harness/testset') return html(res, 200, pages.testsetPage())
    const admin = me.role === 'admin'
    if (req.method === 'GET') {
      const score = url.searchParams.get('score'), entry = url.searchParams.get('case')
      if (score && entry) return admin ? json(res, 200, { result: testset.result(score, entry) }) : json(res, 403, { error: 'admins only' })
      return json(res, 200, { admin, ...testset.view() })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!admin) return json(res, 403, { error: 'admins only' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = await readBody(req, 400_000)
      let result
      if (body.action === 'add') { result = testset.add(body.case, me.login); audit.record({ who: me.login, kind: 'admin', detail: `Added "${String(result.name).slice(0, 80)}" to the test set` }) }
      else if (body.action === 'remove') { result = testset.remove(body.id); audit.record({ who: me.login, kind: 'admin', detail: 'Removed a case from the test set' }) }
      else if (body.action === 'run') { result = testset.start(me.login); audit.record({ who: me.login, kind: 'admin', detail: 'Started the test set' }) }
      else if (body.action === 'cancel') result = testset.cancel()
      else if (body.action === 'settings') { result = testset.configure(body); audit.record({ who: me.login, kind: 'admin', detail: `Test set settings: check after updates ${result.check ? 'on' : 'off'}, automatic rollback ${result.rollback ? 'on' : 'off'}` }) }
      else return json(res, 400, { error: 'unknown action' })
      return json(res, 200, result)
    } catch (error) { return json(res, error.status || 500, { error: error.message }) }
  }

  if (p === '/__harness/audit' || p === '/__harness/api/audit' || p === '/__harness/api/audit/export') {
    if (!me) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/')}`) : json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return wantsHtml(req) ? html(res, 403, pages.messagePage('Admins only', 'The audit trail is for admins.')) : json(res, 403, { error: 'admins only' })
    // With the kinds of the plugins whose program may write lines, each under its plugin's name.
    if (p === '/__harness/audit') return html(res, 200, pages.auditPage(Object.fromEntries((plugins?.declared() ?? []).filter((d) => d.spec.service?.asks?.audit).map((d) => [`plugin:${d.id}`, `Plugin: ${plugins.manifests.find((m) => m.id === d.id)?.name ?? d.id}`]))))
    if (req.method !== 'GET') return json(res, 405, { error: 'read only' })
    if (p === '/__harness/api/audit/export') {
      // A download started from another site would be a line in the trail nobody asked for.
      if (crossSite(req)) return deny(res, 'cross-site request')
      const filter = { who: (url.searchParams.get('who') || '').slice(0, 80), kind: (url.searchParams.get('kind') || '').slice(0, 60), q: (url.searchParams.get('q') || '').slice(0, 200) }
      let range
      try { range = parseRange({ from: url.searchParams.get('from') || '', to: url.searchParams.get('to') || '' }) } catch (e) { return json(res, e.status || 400, { error: e.message }) }
      const name = exportName(range)
      audit.record({ who: me.login, kind: 'admin', detail: `Exported the audit trail as CSV (${name})` })
      return sendCsv(res, csvLines(audit.files, { ...range, ...filter }), name).catch((e) => { log(`audit export: ${e.message}`); res.destroy() })
    }
    const limit = 300
    return json(res, 200, { limit, entries: audit.list({ limit, who: url.searchParams.get('who') || '', kind: url.searchParams.get('kind') || '', q: url.searchParams.get('q') || '' }) })
  }

  // The self-test (gate/selftest.mjs): an admin asks every dependency, now.
  if (p === '/__harness/selftest' || p === '/__harness/api/selftest' || p === '/__harness/api/selftest/history' || p === '/__harness/api/selftest/night') {
    if (!me || access.service) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/__harness/selftest')}`) : json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return wantsHtml(req) ? html(res, 403, pages.messagePage('Admins only', 'The self-test is for admins.')) : json(res, 403, { error: 'admins only' })
    if (p === '/__harness/selftest') return html(res, 200, pages.selftestPage())
    if (p === '/__harness/api/selftest/history') return req.method === 'GET' ? json(res, 200, selfTest.history()) : json(res, 405, { error: 'method not allowed' })
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    // The hour and the time zone of the nightly run, set by an admin and kept with the runs.
    if (p === '/__harness/api/selftest/night') {
      try {
        const out = selfTest.setNight(await readBody(req, 1024), me.login)
        if (out.changed) {
          log(`@${me.login} set the nightly self-test to ${nightWords(out.night)}`)
          audit.record({ who: me.login, kind: 'admin', detail: `Set the nightly self-test to ${nightWords(out.night)}, it was ${nightWords(out.before)} (self-test)` })
        }
        return json(res, 200, { changed: out.changed, night: out.night })
      } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : 'The hour could not be changed.' }) }
    }
    return json(res, 200, await selfTest.run(me))
  }

  // Feature switches (gate/switches.mjs): an admin turns a module off or on.
  if (p === '/__harness/switches' || p === '/__harness/api/switches') {
    if (!me || access.service) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent('/')}`) : json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return wantsHtml(req) ? html(res, 403, pages.messagePage('Admins only', 'The feature switches are for admins.')) : json(res, 403, { error: 'admins only' })
    if (p === '/__harness/switches') return html(res, 200, pages.switchesPage())
    if (req.method === 'GET') return json(res, 200, { modules: switches.list(), history: switches.history() })
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    if (!sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
    try {
      const body = changeOf(await readBody(req, 1024))
      const out = switches.set(body.id, body.on, me.login, { until: body.until })
      if (out.changed) {
        const how = `${out.on ? 'on' : 'off'}${out.until ? ` until ${out.until}` : ''}`
        log(`@${me.login} turned ${out.module.name} ${how}`)
        audit.record({ who: me.login, kind: 'admin', detail: `Turned ${out.module.name} ${how} (feature switch)` })
      }
      return json(res, 200, { changed: out.changed, modules: switches.list(), history: switches.history() })
    } catch (e) { return json(res, e.status || 500, { error: e.status ? e.message : 'The switch could not be changed.' }) }
  }

  // The Plugins page of earlier releases: plugins are dsh's own now (its Plugins page, Installed and Discover).
  if (p === '/__harness/plugins' || p === '/__harness/api/plugins') {
    if (p === '/__harness/plugins') return redirect(res, '/')
    return json(res, 410, { error: 'Plugins are installed from dsh\'s own Plugins page (Discover).' })
  }

  // People are managed in dsh's Settings, User access (the harness-account bundle): the old page's address opens it there.
  if (p === '/__harness/admin') {
    if (!me) return wantsHtml(req) ? redirect(res, `/__harness/login?next=${encodeURIComponent(USER_ACCESS)}`) : json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return wantsHtml(req) ? html(res, 403, pages.messagePage('Admins only', 'User access is for admins.')) : json(res, 403, { error: 'admins only' })
    return redirect(res, USER_ACCESS)
  }
  if (p.startsWith('/__harness/api/users') || p === '/__harness/api/teams' || p.startsWith('/__harness/api/teams/')) {
    if (!me) return json(res, 401, { error: 'signed out' })
    if (me.role !== 'admin') return json(res, 403, { error: 'admins only' })
    return p.startsWith('/__harness/api/teams') ? teamsApi(req, res, url, me) : usersApi(req, res, url, me)
  }

  return send(res, 404, 'not found\n', { 'content-type': 'text/plain' })
}

async function authCallback(req, res, url) {
  const oauth = store.unsign(cookies(req)[OAUTH_COOKIE])
  const clear = cookie(OAUTH_COOKIE, '', 0)
  if (url.searchParams.get('error')) return redirect(res, '/__harness/login?error=denied', { 'set-cookie': clear })
  const code = url.searchParams.get('code')
  if (!app || !code || !oauth || oauth.state !== url.searchParams.get('state')) {
    // Stale or replayed callback (a reload, a back button): one fresh round.
    if (app && personOf(req, { ok: true })) return redirect(res, '/', { 'set-cookie': clear })
    return redirect(res, app ? '/__harness/auth/start?next=%2F' : '/__harness/login', { 'set-cookie': clear })
  }
  let token, ghUser
  try {
    token = await gh.exchangeCode(app, PUBLIC_HOST, code)
    ghUser = await gh.currentUser(token.accessToken)
  } catch (e) {
    log(`sign-in failed: ${e.code || e.message}`)
    if (e.code === 'bad_verification_code') return redirect(res, `/__harness/auth/start?next=${encodeURIComponent(safeNext(oauth.next))}`, { 'set-cookie': clear })
    return html(res, 502, pages.messagePage('Sign-in failed', 'GitHub did not complete the sign-in. Try again in a moment.', '/__harness/login'), { 'set-cookie': clear })
  }
  const match = users.matchGithubUser(ghUser)
  if (!match) {
    log(`denied sign-in for @${ghUser.login} (${ghUser.id}): not allowed, request recorded`)
    audit.record({ who: ghUser.login, kind: 'sign-in-denied', detail: 'Not on the list; request recorded' })
    try {
      users.recordRequest(ghUser)
    } catch (e) {
      log(`could not record the request from @${ghUser.login}: ${e.message}`)
    }
    if (app) gh.revokeGrant(app, token.accessToken).catch(() => {})
    return html(res, 403, pages.deniedPage(ghUser.login), { 'set-cookie': [clear, cookie(SEEN_COOKIE, '', 0)] })
  }
  const u = users.recordSignIn(match, ghUser)
  saveToken(u, token)
  // The same person, from a browser that still holds a session of theirs: this
  // sign-in replaces it, so it ends with its open connections (gate/browsers.mjs).
  const held = cookies(req)[SESSION_COOKIE]
  if (held && store.getSession(held)?.userId === u.login) { store.deleteSession(held); browsers.drop(store.sessionKey(held)) }
  const sid = store.createSession(u.login, { via: 'github' })
  log(`@${u.login} signed in`)
  audit.record({ who: u.login, kind: 'sign-in', detail: 'GitHub' })
  const headers = { 'set-cookie': [clear, cookie(SESSION_COOKIE, sid, store.sessionMaxAgeSeconds), cookie(SEEN_COOKIE, '1', store.sessionMaxAgeSeconds)] }
  // Without an installation, the token reaches no private repository: send
  // the person to install the app on their account first (GitHub brings them
  // back to /__harness/auth/installed).
  let installs = 1
  try {
    installs = await gh.installationCount(token.accessToken)
  } catch (e) {
    log(`installation check for @${u.login}: ${e.message}`)
  }
  if (installs === 0) return redirect(res, gh.installUrl(app), headers)
  return bounce(res, safeNext(oauth.next), headers)
}

async function setupRoute(req, res, access, url, me) {
  // While no sign-in app exists, anyone who reaches the server may open the
  // setup page (the sign-in page links to it): nobody can sign in yet, so
  // there is no one else to ask. What keeps a stranger from claiming a fresh
  // server is the done step: the new app is kept only when its owner, the
  // GitHub account that pressed Create on github.com, is an admin
  // (VERTEX_ADMINS, or one kept from before). A server with no admin at all is
  // first come, first served: the app is kept and its owner becomes the admin.
  // The one-time key the gate logs at start, or an email from ACCESS_EMAILS,
  // still vouches for whoever holds it: their app is kept whatever its owner.
  // Once the app exists the page only says so.
  if (url.pathname === '/__harness/setup') {
    if (access.service) return html(res, 403, pages.messagePage('Admins only', 'Setting up the GitHub sign-in is for admins.', '/__harness/login'))
    if (app) return html(res, 200, pages.messagePage('Already set up', `People sign in with the GitHub App "${app.name}" (github.com/apps/${app.slug}).`, '/__harness/login'))
    const key = url.searchParams.get('key') || ''
    const keyOk = Boolean(SETUP_KEY) && key.length === SETUP_KEY.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(SETUP_KEY))
    const vouched = keyOk || (ACCESS_ON && EMAILS.length > 0 && EMAILS.includes(access.email))
    const state = crypto.randomBytes(18).toString('base64url')
    return html(res, 200, pages.setupPage({ manifest: gh.appManifest(PUBLIC_HOST, APP_NAME), state, githubUrl: gh.GITHUB_URL, vouched }), {
      'set-cookie': cookie(SETUP_COOKIE, store.sign({ state, vouched }, 60 * 60_000), 3600),
    })
  }
  // /__harness/setup/done?code=&state=: GitHub created the app.
  const want = store.unsign(cookies(req)[SETUP_COOKIE])
  const code = url.searchParams.get('code')
  if (app) return redirect(res, '/__harness/login')
  if (!code || !want?.state || want.state !== url.searchParams.get('state')) return redirect(res, '/__harness/setup')
  let created
  try {
    created = await gh.convertManifest(code)
  } catch (e) {
    log(`app creation failed: ${e.message}`)
    return html(res, 502, pages.messagePage('Setup failed', 'GitHub did not hand over the new app. Open the setup page again.', '/__harness/setup'))
  }
  const owner = String(created.owner || '').toLowerCase()
  const admins = users.listUsers().filter((u) => u.role === 'admin').map((u) => u.login)
  if (!want.vouched && admins.length > 0 && !admins.includes(owner)) {
    log(`refused the sign-in GitHub App ${created.slug}: its owner @${created.owner || '?'} is not an admin`)
    return html(res, 403, pages.setupRefusedPage({ owner: created.owner, slug: created.slug, githubUrl: gh.GITHUB_URL }), { 'set-cookie': cookie(SETUP_COOKIE, '', 0) })
  }
  if (app) return redirect(res, '/__harness/login')
  store.writeJson('github-app.json', created)
  app = created
  log(`created the sign-in GitHub App ${created.slug} (id ${created.id}, owner ${created.owner})`)
  // No admin yet: the person who set it up is the admin.
  if (admins.length === 0 && owner) {
    users.addUser({ login: owner }, 'admin', 'first setup')
    log(`@${owner} is the admin: first to set up a server with no admin`)
    audit.record({ who: owner, kind: 'admin', detail: 'Became admin by setting up GitHub sign-in on a server with no admin' })
  }
  // Straight on to signing in (and from there to installing the app).
  return redirect(res, '/__harness/auth/start?next=%2F', { 'set-cookie': cookie(SETUP_COOKIE, '', 0) })
}

// Teams (gate/users.mjs): admins create, rename and delete them, and put people in and out.
// GET lists them; each person in GET /__harness/api/users also carries the ids of their teams.
async function teamsApi(req, res, url, me) {
  if (req.method !== 'GET' && !sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
  const rest = url.pathname.slice('/__harness/api/teams'.length).split('/').filter(Boolean).map(decodeURIComponent)
  const said = (detail) => { log(`@${me.login}: ${detail}`); audit.record({ who: me.login, kind: 'admin', detail }) }
  try {
    if (rest.length === 0 && req.method === 'GET') return json(res, 200, { teams: users.listTeams() })
    if (rest.length === 0 && req.method === 'POST') {
      const made = users.createTeam((await readBody(req)).name, me.login)
      said(`Created the team "${made.name}"`)
      return json(res, 201, made)
    }
    if (rest.length === 1 && req.method === 'POST') {
      const out = users.renameTeam(rest[0], (await readBody(req)).name)
      if (out.before !== out.name) said(`Renamed the team "${out.before}" to "${out.name}"`)
      const { before, ...team } = out
      return json(res, 200, team)
    }
    if (rest.length === 1 && req.method === 'DELETE') {
      const gone = users.deleteTeam(rest[0])
      said(`Deleted the team "${gone.name}"`)
      return json(res, 200, { deleted: gone.id })
    }
    if (rest.length === 2 && rest[1] === 'members' && req.method === 'POST') {
      const login = String((await readBody(req)).login || '').trim().replace(/^@/, '').toLowerCase()
      const before = users.listTeams().find((t) => t.id === rest[0])
      const out = users.addToTeam(rest[0], login)
      if (before && !before.members.includes(login)) said(`Added @${login} to the team "${out.name}"`)
      return json(res, 200, out)
    }
    if (rest.length === 3 && rest[1] === 'members' && req.method === 'DELETE') {
      const login = rest[2].toLowerCase()
      const before = users.listTeams().find((t) => t.id === rest[0])
      const out = users.removeFromTeam(rest[0], login)
      if (before && before.members.includes(login)) said(`Took @${login} out of the team "${out.name}"`)
      return json(res, 200, out)
    }
    return json(res, 404, { error: 'not found' })
  } catch (e) {
    return json(res, e.status || 500, { error: e.status ? e.message : 'The teams could not be changed.' })
  }
}

async function usersApi(req, res, url, me) {
  if (req.method !== 'GET' && !sameOrigin(req, true)) return json(res, 403, { error: 'cross-site request refused' })
  const rest = url.pathname.slice('/__harness/api/users'.length).split('/').filter(Boolean).map(decodeURIComponent)
  try {
    if (rest.length === 0 && req.method === 'GET') {
      // Each row with its limits and the use against them (gate/limits.mjs).
      const running = await computeBroker.holding().catch(() => ({}))
      // And what each person did in the last seven days: chats and tokens (gate/usage.mjs).
      const active = usage.activity({ days: 7 })
      return json(res, 200, { users: users.listUsers().map((u) => ({ ...u, limits: personLimits.view(u.login, Object.hasOwn(running, u.login) ? running[u.login] : 0), activity: Object.hasOwn(active, u.login) ? active[u.login] : { chats: 0, tokens: 0, calls: 0 } })), requests: users.listRequests(), teams: users.listTeams(), limitDefaults: personLimits.defaults })
    }
    // Limits of one person: answers at once and tokens per day; empty is the default.
    if (rest.length === 2 && rest[1] === 'limits' && req.method === 'POST') {
      const limits = parseLimits(await readBody(req), { capacity: COMPUTE_CAPACITY })
      const out = users.setLimits(rest[0], limits)
      const said = `answers at once ${limits.concurrent ?? 'default'}, tokens per day ${limits.dailyTokens ?? 'default'}`
      log(`@${me.login} set the limits of @${out.login}: ${said}`)
      audit.record({ who: me.login, kind: 'admin', detail: `Set the limits of @${out.login}: ${said}` })
      return json(res, 200, { ...out, limits: personLimits.view(out.login) })
    }
    // Signs one person out of every browser (gate/browsers.mjs). Their agent keeps running.
    if (rest.length === 2 && rest[1] === 'signout' && req.method === 'POST') {
      const target = users.getUser(rest[0])
      if (!target) return json(res, 404, { error: 'no such user' })
      const out = browsers.signOutEverywhere(target.login, me.login)
      log(`@${me.login} signed @${target.login} out everywhere (${out.count})`)
      return json(res, 200, out)
    }
    // Pending access requests: POST allows (as member), DELETE dismisses.
    if (rest.length === 2 && rest[0] === 'requests' && /^\d+$/.test(rest[1])) {
      if (req.method === 'POST') {
        const added = users.allowRequest(rest[1], 'member', me.login)
        log(`@${me.login} allowed @${added.login} from their request`)
        audit.record({ who: me.login, kind: 'admin', detail: `Allowed @${added.login} (from their request)` })
        return json(res, 201, added)
      }
      if (req.method === 'DELETE') {
        users.dismissRequest(rest[1])
        log(`@${me.login} dismissed the request ${rest[1]}`)
        audit.record({ who: me.login, kind: 'admin', detail: `Dismissed the access request ${rest[1]}` })
        return json(res, 200, { dismissed: Number(rest[1]) })
      }
    }
    if (rest.length === 0 && req.method === 'POST') {
      const body = await readBody(req)
      const login = String(body.login || '').trim().replace(/^@/, '')
      if (!/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,59})$/.test(login)) return json(res, 400, { error: 'That is not a GitHub username.' })
      let profile
      try {
        profile = await gh.lookupUser(login, readToken(me.login)?.accessToken)
      } catch (e) {
        if (e.status === 404) return json(res, 404, { error: `GitHub has no user @${login}.` })
        return json(res, 400, { error: e.message })
      }
      const added = users.addUser(profile, body.role, me.login)
      networkChanged()
      log(`@${me.login} allowed @${added.login}`)
      audit.record({ who: me.login, kind: 'admin', detail: `Allowed @${added.login} as ${added.role}` })
      return json(res, 201, added)
    }
    if (rest.length === 2 && rest[1] === 'role' && req.method === 'POST') {
      const body = await readBody(req)
      if (rest[0] === me.login) return json(res, 409, { error: 'You cannot change your own role.' })
      const out = users.setRole(rest[0], body.role)
      networkChanged()
      log(`@${me.login} made @${out.login} ${out.role}`)
      audit.record({ who: me.login, kind: 'admin', detail: `Made @${out.login} ${out.role}` })
      return json(res, 200, out)
    }
    if (rest.length === 1 && req.method === 'DELETE') {
      if (rest[0] === me.login) return json(res, 409, { error: 'You cannot remove yourself.' })
      const deleteData = url.searchParams.get('deleteData') === '1'
      const gone = await users.removeUser(rest[0], { deleteData })
      networkChanged()
      store.deleteUserSessions(gone.login)
      // The reminders the gate kept to tell them while their dsh is away go with them (gate/reminders-kept.mjs).
      try { pushGate.left(gone.login) } catch (e) { log(`reminders kept for @${gone.login} were not removed: ${e.message}`) }
      const rec = readToken(gone.login)
      if (rec && app) await gh.revokeGrant(app, rec.accessToken).catch(() => {})
      store.removeJson(tokenFile(gone.login))
      log(`@${me.login} removed @${gone.login}${deleteData ? ' and deleted their files' : ''}`)
      audit.record({ who: me.login, kind: 'admin', detail: `Removed @${gone.login}${deleteData ? ' and deleted their files' : ''}` })
      return json(res, 200, { removed: gone.login, deletedData: deleteData && !gone.legacy })
    }
    return json(res, 404, { error: 'not found' })
  } catch (e) {
    return json(res, e.status || 500, { error: e.message })
  }
}

// ------------------------------------------------------ native app handoff
const APP_CALLBACK = 'harness://auth'
const APP_INFO = Buffer.from('harness-ios handoff v1')

// Seal `payload` to the app's P-256 public key (65-byte uncompressed point).
export function sealForApp(appKeyB64, payload) {
  const appKey = Buffer.from(appKeyB64, 'base64url')
  if (appKey.length !== 65 || appKey[0] !== 4) throw new Error('bad app key')
  const ecdh = crypto.createECDH('prime256v1')
  const epk = ecdh.generateKeys()
  const shared = ecdh.computeSecret(appKey)
  const key = Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([epk, appKey]), APP_INFO, 32))
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(JSON.stringify(payload)), c.final(), c.getAuthTag()])
  return { epk: epk.toString('base64url'), iv: iv.toString('base64url'), ct: ct.toString('base64url') }
}

async function appHandoff(req, res, access, u) {
  const url = new URL(req.url, 'http://x')
  const state = url.searchParams.get('state') || ''
  const pk = url.searchParams.get('pk') || ''
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(state)) return deny(res, 'bad state')
  let dsh
  try {
    dsh = await users.ensureDsh(u, PUBLIC_HOST)
  } catch (e) {
    return send(res, 503, `${e.message}\n`)
  }
  let sealed
  try {
    // A session of its own for the app: the cookie `harness_session` it sends.
    const hs = store.createSession(u.login, { via: 'ios-app' })
    sealed = sealForApp(pk, { v: 2, cf: ACCESS_ON ? readJwt(req) : null, dsh: dsh.token, hs, email: access.email, login: u.login })
  } catch {
    return deny(res, 'bad app key')
  }
  const q = new URLSearchParams({ state, ...sealed })
  log(`app handoff for @${u.login}`)
  return redirect(res, `${APP_CALLBACK}?${q}`)
}

// ------------------------------------------------------------------- proxy
// dsh's login cookie is SameSite=Strict, which Safari leaves off a page
// reached from another site (a link, GitHub's sign-in). The gate's own
// session cookie, which every request needs anyway, is Lax, so making dsh's
// Lax too opens nothing new and spares the loop described at bounce().
const laxCookie = (c) => c.replace(/;\s*samesite=strict/i, '; SameSite=Lax')
export const fixCookies = (headers, insecure = INSECURE) => {
  const sc = headers['set-cookie']
  if (!sc) return headers
  headers['set-cookie'] = sc.map((c) => {
    c = laxCookie(c)
    return insecure || /;\s*secure/i.test(c) ? c : `${c}; Secure`
  })
  return headers
}

const isEntry = (req, url) => req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html') && !url.searchParams.has('token')
/**
 * Where to send a page opened from another site that dsh refused, or null. dsh refuses any request the browser marks
 * cross-site with a 403 "forbidden" (isTrustedApiRequest), so a signed-in person following a link to Vertex from
 * another site saw only that word. Only a top-level page load of the web app is sent on, through bounce(), whose own
 * load is same-origin: dsh's API (/api/) and plugin routes (/__*) stay refused, as do frames, fetches and other methods.
 */
export const reopenTarget = (req, url) => {
  if (req.method !== 'GET' || req.headers['sec-fetch-site'] !== 'cross-site') return null
  // A navigation the offline page's service worker passes on (gate/offline.mjs) arrives with dest "empty"; a frame
  // ("iframe") is not sent on, and the hop page itself refuses to be framed.
  if (req.headers['sec-fetch-mode'] !== 'navigate' || !['document', 'empty'].includes(req.headers['sec-fetch-dest'])) return null
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__') || /^\/[\/\\]/.test(url.pathname)) return null
  return url.pathname + url.search
}

// Versioned URL: Cloudflare gives .js a 4 h browser cache whatever the gate
// sends, so a changed script needs a new address to reach open browsers.
// Changes at every start of the gate, so an open page can tell it was replaced.
const BOOT_ID = crypto.randomBytes(6).toString('hex')
const STARTED_AT = Date.now()
// The error log behind /__harness/status: the gate's own errors, each dsh's
// error output, and page errors (gate/status.mjs).
const status = createStatus({ authDir: store.AUTH_DIR, log: (...a) => log(...a) })
const clientErrors = createClientErrors({ report: status.report })
// Feature switches behind /__harness/switches: modules an admin turned off (gate/switches.mjs).
const switches = createSwitches({
  storagePath: path.join(store.AUTH_DIR, 'switches.json'), log: (...a) => log(...a),
  // With the switches of the plugins found (plugin.json `switches`), then those of the gate parts that
  // run from their declared block (gate/declared-gate.mjs): an id plugin.json already gives keeps that one.
  modules: [...PLUGINS_FOUND.found.flatMap((m) => m.switches), ...declaredSwitches(PLUGINS_FOUND.found, DECLARED_GATES)],
  // "Off until ...": the module came back on by itself at the time its admin chose.
  onBack: (module, entry) => audit.record({ who: entry.by || 'unknown', kind: 'admin', detail: `${module.name} came back on by itself: it was off until ${entry.until} (feature switch)` }),
})
switches.start()
users.configureErrorLines((login, line) => status.agentLine(login, line))
// The audit trail behind /__harness/audit: the gate's own records, and the
// `[audit]` lines each dsh prints (gate/audit.mjs).
const audit = createAudit({ authDir: store.AUTH_DIR, log: (...a) => log(...a) })
users.configureAuditLines((login, line) => audit.agentLine(login, line))
// Signed-in browsers behind /__harness/browsers: a person's sessions, and ending one (gate/browsers.mjs).
const browsers = createBrowsers({ sessions: store, audit: (entry) => audit.record(entry),
  // A browser signed out from another one also loses its push device (gate/push.mjs).
  ended: (login, ids) => { const user = users.getUser(login); if (user) pushGate.signedOut(user, ids).catch((e) => log(`push devices of @${login} were not removed: ${e.message}`)) } })
// A sign-in that ends because the person has too many also loses its open connections.
store.onSessionEvicted((key) => browsers.drop(key))
async function readBodyText(req, limit) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 })
    chunks.push(c)
  }
  return Buffer.concat(chunks).toString('utf8')
}
async function readBodyBytes(req, limit) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw Object.assign(new Error('The file is too large'), { status: 413 })
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}
const ACCOUNT_VERSION = crypto.createHash('sha256').update(pages.ACCOUNT_JS).digest('hex').slice(0, 12)
const ACCOUNT_TAG = `<script src="/__harness/account.js?v=${ACCOUNT_VERSION}" defer></script>`
function injectAccount(htmlText) {
  if (htmlText.includes('/__harness/account.js')) return htmlText
  // With it, the style that hides the sidebar rows of what is switched off.
  const added = ACCOUNT_TAG + switches.tag()
  const i = htmlText.lastIndexOf('</head>')
  return i >= 0 ? htmlText.slice(0, i) + added + htmlText.slice(i) : htmlText + added
}

// Plugin management calls run once per rpcId, whatever repeats the request on the way (gate/rpc-once.mjs).
const rpcOnce = createRpcOnce({ log })

/**
 * Send a read body to a person's dsh and resolve with its whole answer, for rpcOnce. Same headers and
 * sign-in as proxy(); only for the JSON calls rpcOnce takes, so no page, entry or cookie rewriting
 * beyond fixCookies.
 */
async function forwardRead(req, dsh, body) {
  const headers = { ...req.headers }
  for (const key of Object.keys(headers)) if (stripped(key)) delete headers[key]
  const ck = cookieForDsh(headers.cookie)
  if (ck) headers.cookie = ck
  else delete headers.cookie
  const signed = await signForward(dsh, req, headers).catch(() => false)
  delete headers['transfer-encoding']
  headers['content-length'] = String(body.length)
  return await new Promise((resolve, reject) => {
    const up = http.request({ host: '127.0.0.1', port: dsh.port, method: req.method, path: req.url, headers }, (ur) => {
      if (signed && ur.statusCode === 401) dsh.auth.invalidate()
      const chunks = []
      ur.on('data', (c) => chunks.push(c))
      ur.once('error', reject)
      ur.once('end', () => resolve({ status: ur.statusCode, statusMessage: ur.statusMessage, headers: fixCookies({ ...ur.headers }), body: Buffer.concat(chunks) }))
    })
    up.once('error', reject)
    up.end(body)
  })
}

async function proxy(req, res, url, dsh) {
  // The gate-auth bundle's own routes answer the gate only (gate/gate-auth.mjs).
  if (isGateAuthPath(url.pathname)) return send(res, 404, 'not found\n', { 'content-type': 'text/plain' })
  const headers = { ...req.headers }
  for (const key of Object.keys(headers)) if (stripped(key)) delete headers[key]
  const ck = cookieForDsh(headers.cookie)
  if (ck) headers.cookie = ck
  else delete headers.cookie
  // Signed in by header when this dsh's gate-auth bundle is active; else dsh's launch token below.
  // The body waits, paused, until it is piped (a listener such as pushGate.afterAct may already read it).
  req.pause()
  const signed = await signForward(dsh, req, headers).catch(() => false)
  if (res.destroyed) return req.resume()
  const page = wantsHtml(req)
  if (page) headers['accept-encoding'] = 'identity'
  const entry = isEntry(req, url)
  const reopen = reopenTarget(req, url)
  const up = http.request({ host: '127.0.0.1', port: dsh.port, method: req.method, path: req.url, headers }, (ur) => {
    if (signed && ur.statusCode === 401) dsh.auth.invalidate()
    if (entry && ur.statusCode === 401) {
      ur.resume()
      if (!dsh.token) return send(res, 502, 'Vertex did not accept the sign-in; reload in a few seconds.\n', { 'content-type': 'text/plain', 'retry-after': '5' })
      // From another site, hop through a page first (see bounce()).
      return crossSite(req) ? bounce(res, `/?token=${dsh.token}`, {}, { keepHash: true }) : redirect(res, `/?token=${dsh.token}`)
    }
    if (reopen && ur.statusCode === 403) {
      ur.resume()
      return bounce(res, reopen, { 'cache-control': 'no-store' }, { keepHash: true })
    }
    const out = fixCookies({ ...ur.headers })
    // Nobody else's page may frame the harness (no Access page in front now).
    if (/text\/html/.test(String(ur.headers['content-type'] || '')) && !out['content-security-policy']) {
      out['content-security-policy'] = "frame-ancestors 'self'"
    }
    // An artifact's page (artifacts/: sandboxed, no harness origin) is served as it is, without the account bar.
    if (page && ur.statusCode === 200 && /text\/html/.test(String(ur.headers['content-type'] || '')) && !ur.headers['content-encoding'] && !url.pathname.startsWith('/api/artifacts/')) {
      const chunks = []
      ur.on('data', (c) => chunks.push(c))
      ur.on('end', () => {
        const body = Buffer.from(injectAccount(Buffer.concat(chunks).toString('utf8')))
        delete out['transfer-encoding']
        out['content-length'] = String(body.length)
        res.writeHead(ur.statusCode, ur.statusMessage, out)
        res.end(body)
      })
      return
    }
    res.writeHead(ur.statusCode, ur.statusMessage, out)
    ur.pipe(res)
  })
  up.on('error', (e) => {
    if (res.destroyed) return
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' })
    res.end(`upstream error: ${e.message}\n`)
  })
  // A Mac's long poll that drops before its answer: end the upstream request
  // too, so dsh sees the abort instead of answering into a closed socket.
  // Only there: other handlers may have side effects under way.
  if (String(req.url || '').startsWith('/api/runtime-tools/device/')) {
    res.on('close', () => { if (!res.writableFinished) up.destroy() })
  }
  req.pipe(up)
}

async function checkAccess(req) {
  try {
    return await verifyAccess(req)
  } catch (e) {
    log('access check failed:', e.message)
    return { ok: false, why: 'Access keys unavailable', unavailable: true }
  }
}

// Model requests in flight at once, in total and for one person. One Spark
// serves about three streams well, which is also the limit llm-stream-retry
// puts on one agent's children. COMPUTE_MAX_PER_USER below COMPUTE_CAPACITY
// keeps a slot free for other people at the cost of one person's sub-agents.
const computeInt = (name, fallback, max) => {
  const n = Number(env[name])
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : fallback
}
const COMPUTE_CAPACITY = computeInt('COMPUTE_CAPACITY', 3, 64)
const COMPUTE_MAX_PER_USER = computeInt('COMPUTE_MAX_PER_USER', 2, COMPUTE_CAPACITY)
// Usage per person behind /__harness/usage: every finished model request (gate/usage.mjs).
const usage = createUsage({ authDir: store.AUTH_DIR, log: (...a) => log(...a) })
// The test set behind /__harness/testset (gate/testset.mjs): asked of the model
// route in the scheduler's background lane, and after a model update.
// What each model server serves, and the console the test set rolls a model update back with, come from
// the Spark Console the harness reads itself, with the deployment's SPARK_CONSOLE_* variables
// (gate/spark-console.mjs); without SPARK_CONSOLE_URL nothing is known. No plugin is asked.
const sparkConsole = createCoreConsole({ env })
const sparkServing = modelIdentity(process.env, { source: () => sparkConsole.serving() })
const testset = createTestSet({
  authDir: store.AUTH_DIR,
  log: (...a) => log(...a),
  lease: (model) => computeBroker.lease(model),
  serving: () => sparkServing.serving(),
  busy: () => computeBroker.busy(),
  consoleClient: () => sparkConsole.console(),
  onEvent: (detail) => { audit.record({ who: 'harness', kind: 'admin', detail }); status.report('gate', detail) },
})
const TESTSET_EVERY_MS = /^\d+$/.test(process.env.TESTSET_EVERY_MS ?? '') ? Number(process.env.TESTSET_EVERY_MS) : 600_000
if (TESTSET_EVERY_MS > 0) setInterval(() => { if (!draining) testset.tick().catch((e) => log(`testset: ${e.message}`)) }, TESTSET_EVERY_MS).unref()
// The optional second model (idea 34): a cloud model people may pick per chat.
// Off unless both SECOND_MODEL (a LiteLLM model id) and SECOND_MODEL_API_KEY
// (a key limited to it, with its own budget in LiteLLM) are set.
const SECOND_MODEL = process.env.SECOND_MODEL && process.env.SECOND_MODEL_API_KEY ? {
  model: process.env.SECOND_MODEL.trim().slice(0, 300),
  name: (process.env.SECOND_MODEL_NAME || process.env.SECOND_MODEL).trim().slice(0, 80),
  route: process.env.LITELLM_MODEL || 'spark',
  dailyTokens: /^\d+$/.test(process.env.SECOND_MODEL_DAILY_TOKENS ?? '') ? Number(process.env.SECOND_MODEL_DAILY_TOKENS) : 1_000_000,
  used: (login) => usage.cloudToday(login),
} : null
// Limits per person, set in Settings, User access (gate/limits.mjs). PERSON_DAILY_TOKENS
// is the default daily cap for members (0, the default: none).
const personLimits = createLimits({
  getUser: (login) => users.getUser(login),
  tokensToday: (login) => usage.tokensToday(login),
  defaults: { capacity: COMPUTE_CAPACITY, concurrent: Math.min(COMPUTE_MAX_PER_USER, COMPUTE_CAPACITY), dailyTokens: /^\d{1,15}$/.test(process.env.PERSON_DAILY_TOKENS ?? '') ? Number(process.env.PERSON_DAILY_TOKENS) : 0 },
})
// Disk space per person (gate/disk-guard.mjs): over their share, or with the volume almost full, a member's next
// model request is refused with a sentence that says why.
const diskGuard = createDiskGuard({
  log,
  people: () => users.listUsers().map((person) => ({ login: person.login, role: person.role, dirs: users.dataDirs(person) })),
  volume: () => volumeOf(path.dirname(store.AUTH_DIR)),
})
const requestLimits = { ...personLimits, check: (login) => { const disk = diskGuard.check(login); return disk.allowed ? personLimits.check(login) : disk } }
const computeBroker = await createComputeBroker({servingSource:()=>sparkConsole.serving(),limits:requestLimits,second:SECOND_MODEL,testset,storagePath:path.join(store.AUTH_DIR,'compute.json'),onFinish:(login,request)=>usage.record(login,request),capacity:COMPUTE_CAPACITY,maxPerUser:Math.min(COMPUTE_MAX_PER_USER,COMPUTE_CAPACITY),onAdmin:(user,detail)=>audit.record({who:user?.login,kind:'admin',detail})})
// Plugins (gate/plugins.mjs): what this deployment adds to Vertex, each from its folder under
// VERTEX_PLUGINS_DIR. One that cannot load is left out: the log and the Status page say why.
const pluginCtx = {
  env, log, publicHost: PUBLIC_HOST, origin: ORIGIN, secure: !INSECURE, authDir: store.AUTH_DIR,
  store, users, hooks, gh, pages, audit, status, switches, compute: computeBroker, refusal, cookieForDsh,
  http: { html, json, send, redirect, bounce, deny, cookie, cookies, readBody, readBodyText, sameOrigin, wantsHtml },
}
const pluginReport = (manifest, e, what) => {
  log(`plugin ${manifest.id}${what ? ` (${what})` : ''}: ${e?.stack || e?.message || e}`)
  status.report('gate', `Plugin ${manifest.name}${what ? ` (${what})` : ''}: ${e?.message || e}`)
}
for (const { dir, why } of PLUGINS_FOUND.broken) {
  log(`plugin in ${dir} left out: ${why}`)
  status.report('gate', `A plugin was left out: ${why}`, { detail: dir })
}
// A plugin of VERTEX_DECLARED_GATE has its part carried out from its declared block
// (gate/declared-gate.mjs) and its gate module is not loaded; the others load their module.
// What a plugin's own program may ask for over its gate socket, each part only when its approved block
// lists it (gate/service-asks.mjs): the people, the audit trail, the Status page, its own switches, and a
// call into the dsh of an admin, made as the gate makes its own. No session, secret, token or port is in it.
DECLARED_GATES.core = {
  users: { listUsers: () => users.listUsers(), getUser: (login) => users.getUser(login) },
  audit: { record: (entry) => audit.record(entry) },
  status: { report: (...a) => status.report(...a), dismiss: (...a) => status.dismiss(...a) },
  switches: { isOff: (id) => switches.isOff(id), blocked: (pathname) => switches.blocked(pathname) },
  dsh: { running: (user) => users.runningDsh(user), ensure: (user) => users.ensureDsh(user, PUBLIC_HOST), request: (dsh, request) => hooks.dshRequest(dsh, PUBLIC_HOST, request) },
}
plugins = await loadPlugins({ manifests: PLUGINS_FOUND.found, ctx: pluginCtx, onError: pluginReport, declared: DECLARED_GATES })
for (const name of plugins.cookies()) OWN_COOKIES.add(name)
for (const prefix of plugins.stripHeaders()) STRIPPED_HEADERS.push(prefix)
if (plugins.ids().length) log(`plugins: ${plugins.ids().join(', ')}`)

// The model route that keeps the LiteLLM keys in the gate (gate/model-proxy.mjs); null when it is off.
const modelProxy = await createModelProxy({ log })
// The route to the voice service for live conversations (gate/talk-route.mjs); null without TALK_BASE_URL.
const talkRoute = await createTalkRoute({ log })
// What people's agents may reach on the network (gate/network-policy.mjs): the internet, not the server's internal one.
const adminUids = () => users.listUsers().filter((person) => person.role === 'admin').flatMap((person) => users.getUser(person.login)?.uid ?? [])
const networkPolicy = await createNetworkPolicy({ log, adminEnv: users.ADMIN_ENV, modelRoute: Boolean(modelProxy), adminUids })
const networkChanged = () => { networkPolicy.apply().catch((e) => log(`network: ${e.message}`)) }
users.configureRuntimeEnvironment(
  // A person's dsh gets the compute broker's variables, then the image plugins' (their deployment env, and what each
  // adds), then the model and talk routes', which no plugin overrides. What the plugins installed from an index read is
  // gate/users.mjs ADMIN_ENV.
  (user) => ({ ...computeBroker.environmentFor(user), ...plugins.env(user), ...(modelProxy?.environmentFor(user) ?? {}), ...(talkRoute?.environmentFor(user) ?? {}) }),
  (user) => { plugins.revoke(user); modelProxy?.revoke(user); talkRoute?.revoke(user); return computeBroker.revoke(user) },
)
const roomsGate = createRoomsGate({storagePath:path.join(store.AUTH_DIR,'rooms.json'),users:()=>users.listUsers()})
// The harness as an MCP server: each call goes to the key owner's own dsh.
const mcpGate = createMcpGate({
  storagePath: path.join(store.AUTH_DIR, 'mcp-keys.json'), publicOrigin: ORIGIN ?? '', getUser: (login) => users.getUser(login), audit: (entry) => audit.record(entry),
  callDsh: async (user, { method, path: route, body }) => {
    const off = switches.blocked(String(route).split('?')[0])
    if (off) throw Object.assign(new Error(refusal(off)), { status: 403 })
    const dsh = await users.ensureDsh(user, PUBLIC_HOST)
    const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { method, path: route, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? Buffer.from(JSON.stringify(body)) : undefined })
    let value = {}
    try { value = JSON.parse(out.body.toString('utf8')) } catch { /* not JSON: an upstream failure */ }
    if (out.status >= 400) throw Object.assign(new Error(typeof value.error === 'string' ? value.error : 'The server did not answer.'), { status: out.status < 500 && typeof value.error === 'string' ? out.status : undefined })
    return value
  },
  status: async (user) => ({
    up: true, startedAt: new Date(STARTED_AT).toISOString(), updating: Boolean(draining), you: user.login,
    ...(user.role === 'admin' ? { newErrorsSinceStart: status.attention(STARTED_AT).map((item) => ({ title: item.title, detail: item.message, at: item.updatedAt })) } : {}),
  }),
})
// Limits per chat: memory, processes and processor time of its commands.
const guard = createGuard({
  log,
  people: () => users.listUsers().flatMap((person) => {
    const user = users.getUser(person.login), dsh = user && users.runningDsh(user)
    return dsh ? [{ uid: user.uid, login: user.login, ask: async (body) => {
      const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { method: 'POST', path: '/api/workbench/processes', headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)) })
      if (out.status !== 200) throw new Error(`processes ${out.status}`)
      return JSON.parse(out.body.toString('utf8'))
    } }] : []
  }),
  onEvent: (event) => audit.record({ who: event.login ?? 'harness', kind: 'admin', detail: `The commands of chat ${event.session.slice(0, 8)} were stopped: ${event.reason}` }),
})
guard.start()
const statusNow = async () => status.snapshot({
  gate: { boot: BOOT_ID, startedAt: new Date(STARTED_AT).toISOString(), updating: Boolean(draining), live: liveOf(CHANGES, NOTES), recent: recentOf(CHANGES, NOTES) },
  scheduler: await computeBroker.summary().catch(() => null),
  dataDir: path.dirname(store.AUTH_DIR),
  people: users.listUsers().map((person) => {
    const since = users.runningSince(person)
    return { login: person.login, role: person.role, running: since !== null, since: since ? new Date(since).toISOString() : null, dirs: users.dataDirs(person) }
  }),
})
// Spend and budget of the second model's key, read from LiteLLM (gate/budget.mjs).
const budget = createBudget({ log })
// Seven days of samples for the charts of the Status page (gate/history.mjs).
const history = createHistory({
  storagePath: path.join(store.AUTH_DIR, 'status-history.json'), log,
  read: async () => ({ snapshot: await statusNow(), guard: guard.state(), errorTotal: status.reported(), rss: process.memoryUsage().rss }),
})
history.start()
// Nightly upkeep: off until an admin turns it on from the Status page.
const upkeep = createUpkeep({
  storagePath: path.join(store.AUTH_DIR, 'upkeep.json'), repo: process.env.UPKEEP_REPO || 'hiboute/vertex', log,
  getUser: (login) => (login ? users.getUser(login) : null),
  audit: (entry) => audit.record(entry),
  check: async () => ({ snapshot: await statusNow(), errors: status.errors(), stopped: guard.state().stopped }),
  agent: async (user) => {
    const dsh = await users.ensureDsh(user, PUBLIC_HOST)
    return { ask: async ({ method = 'GET', path: route, body }) => {
      const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { method, path: route, ...(body ? { headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)) } : {}) })
      let value = {}
      try { value = JSON.parse(out.body.toString('utf8')) } catch { /* not JSON */ }
      if (out.status >= 400) throw new Error(typeof value.error === 'string' ? value.error : `${route} answered ${out.status}`)
      return value
    } }
  },
})
upkeep.start()
// Web push: the gate reads the feed of each running dsh, never starts one.
const pushGate = createPushGate({
  storagePath: path.join(store.AUTH_DIR, 'push.json'), subject: ORIGIN ?? `https://${PUBLIC_HOST}`, log,
  // A harness always has someone: an empty list is one that could not be read, and then nothing kept is removed.
  known: (login) => { if (!users.listUsers().length) throw new Error('no people to read'); return Boolean(users.getUser(login)) },
  people: () => users.listUsers().flatMap((person) => {
    const user = users.getUser(person.login), dsh = user && users.runningDsh(user)
    return dsh ? [{ user, feed: async () => {
      const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { path: '/api/workbench/feed' })
      if (out.status !== 200) throw new Error(`feed ${out.status}`)
      return JSON.parse(out.body.toString('utf8'))
    },
    // One request to the workbench of this running dsh, as a page makes it: what was pressed on a reminder's notification while it was away (gate/reminders-kept.mjs).
    ask: async (path, body) => {
      const out = await hooks.dshRequest(dsh, PUBLIC_HOST, body ? { method: 'POST', path, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)) } : { path })
      let value = null
      try { value = JSON.parse(out.body.toString('utf8')) } catch { /* no JSON: the status says enough */ }
      return { status: out.status, value }
    } }] : []
  }),
  // What the gate itself raises for a person: commands it stopped, and for the admin who owns it, the upkeep findings.
  attention: async (login) => {
    const user = users.getUser(login)
    return user ? [...guard.attention(user.login), ...(user.role === 'admin' ? await upkeep.attention(user.login) : []), ...(await plugins.attention(user.login))] : []
  },
  // Before "A mission step started by itself" is told, the run itself is asked (gate/waits.mjs); null when it cannot be read now.
  wentAlone: async (user, { runId, waitId }) => { const open = await waitsGate.open(user); return open ? open.answered(runId, waitId) === 'defaultGo' : null },
  aloneOf: async (user, { runId }) => { const open = await waitsGate.open(user); return open ? open.alone(runId) : null },
})
pushGate.start()
// The server's brand: pictures and name an admin can replace from Settings > Brand (gate/brand.mjs).
const brand = createBrand({ log })
// The theme an admin applies to everyone (Settings > Brand), linked into each profile by install-roadmap.mjs.
const platformTheme = createPlatformTheme({ log })
const pluginCopies = createPluginCopies({ dir: process.env.VERTEX_PLUGIN_COPIES_DIR || '/data/plugin-copies', sourcesDir: path.join(store.AUTH_DIR, 'plugin-sources'), log })
const PLUGIN_COPIES_DIR = process.env.VERTEX_PLUGIN_COPIES_DIR || '/data/plugin-copies'
const pluginShared = createPluginShared({ dir: sharedDir(PLUGIN_COPIES_DIR), kitDir: fileURLToPath(new URL('./kit', import.meta.url)), log })
const pluginVersions = createPluginVersions({ file: path.join(store.AUTH_DIR, 'plugin-versions.json'), log, replaced: REPLACED, copies: pluginCopies, shared: pluginShared })
const pendingMerges = createPendingMerges(path.join(store.AUTH_DIR, 'plugin-merges-pending.json'))
// Automatic plugin updates on the admin's schedule (gate/plugin-auto-update.mjs), looked at every 5 minutes.
const pluginAutoUpdate = createPluginAutoUpdate({ file: path.join(store.AUTH_DIR, 'plugin-auto-update.json'), log })
setInterval(() => {
  if (draining || autoRun || !pluginAutoUpdate.due()) return
  runAutoUpdate('auto').catch((e) => log(`plugin auto-update: ${e.stack || e.message}`))
}, Number(process.env.VERTEX_PLUGIN_AUTO_UPDATE_TICK_MS) || 5 * 60_000).unref()
pages.useBrand(brand)
let waitsGate
const pwa = createPwa({
  manifest: (text) => brand.manifest(text),
  badge: (user) => pushGate.badge(user), seen: (login, how) => pushGate.seen(login, how), inbox: pushGate.inbox, log,
  // Go or Stop from the inbox goes through the person's own dsh when it is running: never started for it.
  waits: (waitsGate = createWaits({
    dsh: (user) => { const dsh = users.runningDsh(user); return dsh ? (request) => hooks.dshRequest(dsh, PUBLIC_HOST, request) : null },
    // Missions switched off by an admin: Go and Stop are refused as the Missions page is.
    off: () => { const module = switches.blocked('/api/missions/act'); return module ? refusal(module) : null },
  })),
  // Something shared from another app goes through Capture of the person's own dsh.
  capture: async (user, body) => {
    const out = await hooks.dshRequest(await users.ensureDsh(user, PUBLIC_HOST), PUBLIC_HOST, { method: 'POST', path: '/api/workbench/capture', headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)) })
    try { return { status: out.status, value: JSON.parse(out.body.toString('utf8')) } } catch { return { status: out.status, value: {} } }
  },
})
// A person's week in short: on Today, and one notification on Monday morning
// (gate/weekly.mjs). Mission runs are read from a dsh that is running, never started for it.
const weekly = createWeekly({
  storagePath: path.join(store.AUTH_DIR, 'weekly.json'), log,
  usage: (login, from, to) => usage.between(login, from, to),
  runs: async (user) => {
    const dsh = users.runningDsh(user)
    if (!dsh) return null
    const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { path: '/api/missions/state' })
    if (out.status !== 200) return null
    // A run a person archived still happened in its week.
    const state = JSON.parse(out.body.toString('utf8'))
    return state.runs ? [...state.runs, ...(state.archivedRuns ?? [])] : null
  },
  recipients: async () => (await pushGate.recipients()).flatMap(({ login, timeZone }) => { const user = users.getUser(login); return user ? [{ user, timeZone }] : [] }),
  notify: (user, notice) => pushGate.notify(user, notice),
})
weekly.start()
// Budget alerts (gate/alerts.mjs): the second model's month to the admins at
// 80% and 100%, and a person's own daily limit to them at 80%.
const alerts = createAlerts({
  storagePath: path.join(store.AUTH_DIR, 'alerts.json'), log,
  budget: () => budget.get(),
  admins: () => users.listUsers().filter((person) => person.role === 'admin').flatMap((person) => users.getUser(person.login) ?? []),
  people: () => users.listUsers().flatMap((person) => {
    const user = users.getUser(person.login)
    if (!user) return []
    const daily = personLimits.view(user.login).daily
    return [{ user, used: daily.used, limit: daily.limit }]
  }),
  notify: (user, notice) => pushGate.notify(user, notice),
})
alerts.start()
// The self-test behind /__harness/selftest (gate/selftest.mjs): each dependency asked the way the harness uses it.
const selfTest = createSelfTest({
  status, authDir: store.AUTH_DIR, storagePath: path.join(store.AUTH_DIR, 'selftest.json'), log,
  // The nightly run: as the first admin, told to every admin when a check starts to fail.
  admins: () => users.listUsers().filter((person) => person.role === 'admin').flatMap((person) => users.getUser(person.login) ?? []),
  notify: (user, notice) => pushGate.notify(user, notice),
  // dsh's own page (its web app, served by dsh itself to the signed-in gate): every dsh answers it, whatever plugins it has.
  agent: async (user) => ({ status: (await hooks.dshRequest(await users.ensureDsh(user, PUBLIC_HOST), PUBLIC_HOST, { path: '/' })).status }),
  push: (user) => pushGate.state(user),
  // What push.json keeps, once the keys exist: the self-test signs with them and counts the devices, and sends nothing.
  signing: async (user) => { await pushGate.state(user); return store.readJson('push.json', null) },
  notes: () => NOTES,
  noticesDir: store.AUTH_DIR,
  // The Spark Console's check (the harness's own, while SPARK_CONSOLE_URL is set), then the plugins'
  // checks, and their secrets, never shown in a sentence. A plugin's check with the id of the harness's
  // own is left out: a Sparks plugin of an earlier release still brings one.
  extraChecks: () => [...networkPolicy.checks(), ...sparkConsole.checks(), ...plugins.checks().filter((c) => c?.id !== CORE_CHECK_ID)],
  secretNames: () => [...sparkConsole.secrets, ...plugins.secrets()],
})
selfTest.start()
// "Download my data" (gate/mydata.mjs): each part through the view its own module shows the person.
const askDsh = (dsh) => async (route, { signal } = {}) => {
  const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { path: route, signal })
  if (out.status !== 200) throw new Error(`${route.split('?')[0]} answered ${out.status}`)
  return JSON.parse(out.body.toString('utf8'))
}
const myData = createMyData({
  log,
  account: (user) => ({ ...(users.listUsers().find((person) => person.login === user.login) ?? { login: user.login, role: user.role }), limits: personLimits.view(user.login) }),
  browsers: (user, { currentKey }) => browsers.list(user.login, currentKey),
  usage: (user) => { const report = usage.report({ days: 120, login: user.login }); return { from: report.from, to: report.to, ...(report.people[0] ?? { total: report.total, models: [], sessions: [] }), days: report.days } },
  notifications: (user) => pushGate.state(user),
  voice: async (user) => (await voiceGate.state(user)).settings,
  keys: async (user) => (await mcpGate.list(user)).keys,
  links: (user) => sharesGate.mine(user),
  audit: (user) => audit.list({ who: user.login, limit: 1000 }),
  agent: async (user) => askDsh(await users.ensureDsh(user, PUBLIC_HOST)),
  // For the summary: the agent only when it already runs, never started.
  running: (user) => { const dsh = users.runningDsh(user); return dsh ? askDsh(dsh) : null },
})
// The Mac app's update feed: the repository's apps-v* releases, read with APP_RELEASES_TOKEN or the person's own GitHub token.
const appUpdates = createAppUpdates({
  repo: env.APP_RELEASES_REPO || 'hiboute/vertex',
  api: gh.GITHUB_API,
  token: async (user) => env.APP_RELEASES_TOKEN || (await refreshUser(user).catch(() => null))?.accessToken || readToken(user.login)?.accessToken || null,
  log,
})
// Banners an admin writes for everyone, from the Status page (gate/announce.mjs).
const announcements = createAnnouncements({ storagePath: path.join(store.AUTH_DIR, 'announcements.json') })
// Voice: on by itself once LiteLLM lists the speech models (VOICE_STT_MODEL, VOICE_TTS_MODEL).
const voiceGate = createVoiceGate({ storagePath: path.join(store.AUTH_DIR, 'voice.json'), log })
const sharesGate = createSharesGate({storagePath:path.join(store.AUTH_DIR,'shares.json'),publicOrigin:ORIGIN??''})
const runtimeGate = createRuntimeGate({cookieForDsh,signRequest:signForward,resolveDshForUser:(actor)=>{
  const current = users.getUser(actor.login)
  if (!current || current.id !== actor.id || current.uid !== actor.uid) return null
  return users.runningDsh(current)
}})

const server = http.createServer(async (req, res) => {
  try {
    if (await runtimeGate.handleCapability(req,res)) return
    if (req.url === '/__probe' || req.url.startsWith('/__probe?')) return send(res, 404, 'not found\n', { 'content-type': 'text/plain' })
    // Public, before any sign-in: lets the iPhone and Mac apps check that an address the person typed is
    // a Vertex server, and how it signs people in. It names no person and no internal address.
    if (req.method === 'GET' && (req.url === SERVER_INFO_PATH || req.url.startsWith(`${SERVER_INFO_PATH}?`))) return json(res, 200, serverInfo())
    if (req.url === MCP_PATH || req.url.startsWith(`${MCP_PATH}/`) || req.url.startsWith(`${MCP_PATH}?`)) return void await mcpGate.handle(req, res)
    if (req.url.startsWith('/__hooks/')) {
      if (switches.blocked('/__hooks')) return json(res, 403, { error: refusal(switches.blocked('/__hooks')) })
      return await hooks.handle(req, res, { getUser: users.getUser, ensureDsh: (u) => users.ensureDsh(u, PUBLIC_HOST), host: PUBLIC_HOST, log })
    }
    // A shared artifact's public link (gate/artifact-links.mjs): answered before any sign-in, as Claude's share links.
    if (req.url.startsWith('/s/')) {
      if (switches.blocked('/api/artifacts/shared')) return send(res, 404, 'not found\n', { 'content-type': 'text/plain' })
      return await artifactLinks.handle(req, res, { getUser: users.getUser, ensureDsh: (u) => users.ensureDsh(u, PUBLIC_HOST), dshRequest: (dsh, r) => hooks.dshRequest(dsh, PUBLIC_HOST, r), log })
    }
    // A plugin's public address (gate/plugins.mjs `publicRoute`), such as a webhook door: answered before any sign-in.
    if (await plugins.publicRoute(req, res)) return
    const access = await checkAccess(req)
    if (!access.ok) {
      log(`denied ${req.method} ${logPath(req)}: ${access.why}`)
      if (access.unavailable) return send(res, 503, 'Access keys unavailable, retry shortly\n', { 'content-type': 'text/plain' })
      return deny(res, access.why)
    }
    slideCookie(req, res)
    const url = new URL(req.url, 'http://x')
    // Icons an admin replaced (Settings > Brand): before any sign-in, as dsh serves its own.
    if (brand.serveReplaced(req, res, url)) return
    if (url.pathname.startsWith('/__harness/')) return await harnessRoute(req, res, access, url)

    const u = personOf(req, access)
    if (!u) {
      if (wantsHtml(req)) return redirect(res, `/__harness/login?next=${encodeURIComponent(safeNext(req.url))}`)
      return json(res, 401, { error: 'Sign in at /__harness/login' })
    }
    // A refresh token GitHub refused: one silent round trip through GitHub.
    if (!access.service && wantsHtml(req) && readToken(u.login)?.broken && app) {
      return redirect(res, `/__harness/auth/start?next=${encodeURIComponent(safeNext(req.url))}`)
    }
    if (req.method === 'GET' && url.pathname.startsWith('/__app/auth')) return await appHandoff(req, res, access, u)
    // A module an admin switched off (gate/switches.mjs): its routes are refused here, for everyone.
    const off = switches.blocked(url.pathname)
    if (off) return json(res, 403, { error: refusal(off), switchedOff: off.id })
    let dsh
    try {
      dsh = await users.ensureDsh(u, PUBLIC_HOST)
    } catch (e) {
      log(e.message)
      return send(res, 503, 'Vertex is starting for you, retry in a few seconds\n', { 'content-type': 'text/plain', 'retry-after': '5' })
    }
    // A page in front of the person: no push while it is.
    if (url.pathname === '/api/workbench/pending' && url.searchParams.get('front') === '1') pushGate.seen(u.login)
    if (await roomsGate.handle(req,res,{user:u,access,dsh,origin:ORIGIN})) return
    if (await sharesGate.handle(req,res,{user:u,access,origin:ORIGIN})) return
    if (await computeBroker.handle(req,res,{user:u,access,dsh,origin:ORIGIN})) return
    if (await runtimeGate.handle(req,res,{user:u,access,dsh,origin:ORIGIN})) return
    if (await plugins.route(req,res,{user:u,access,dsh,origin:ORIGIN})) return
    // A change in the workbench that can be a reminder (its action says so): what the gate keeps of them follows at once (gate/push.mjs).
    const upstreamFailed = (e) => {
      log(`error on ${req.method} ${logPath(req)}: ${e.stack || e.message}`)
      if (!res.headersSent) send(res, 502, 'upstream error\n', { 'content-type': 'text/plain' })
      else res.end()
    }
    // Plugin management calls: once per rpcId (gate/rpc-once.mjs).
    // A person's own change to a plugin an admin manages for everyone (gate/plugin-versions.mjs) is refused or
    // turned into the admin's version; their profile follows a change made while their dsh was not running.
    followMerges(u, dsh).then(() => {
      if (u.role !== 'admin') followVersions(u)
      followAutoUpdate(u)
    })
    if (rpcOnce.applies(req, url)) return void rpcOnce.handle(req, res, u.login, (body) => {
      const checked = u.role === 'admin' ? null : pluginVersions.guard(body)
      if (checked?.answer) return Promise.resolve({ status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: Buffer.from(JSON.stringify(checked.answer)) })
      return forwardRead(req, dsh, checked?.body ?? body)
    }).catch(upstreamFailed)
    if (req.method === 'POST' && url.pathname === '/api/workbench/act') pushGate.afterAct(req, res, u.login)
    proxy(req, res, url, dsh).catch(upstreamFailed)
  } catch (e) {
    log(`error on ${req.method} ${logPath(req)}: ${e.stack || e.message}`)
    status.report('gate', e.message || String(e), { detail: `${req.method} ${logPath(req)}` })
    if (!res.headersSent) send(res, 500, 'internal error\n', { 'content-type': 'text/plain' })
    else res.end()
  }
})

server.on('upgrade', async (req, socket, head) => {
  const fail = (code, why) => {
    log(`denied upgrade ${logPath(req)}: ${why}`)
    socket.end(`HTTP/1.1 ${code}\r\nConnection: close\r\n\r\n`)
  }
  // A browser sends the session cookie with a WebSocket opened from any page,
  // so refuse other sites' pages (native clients send no web Origin).
  const origin = String(req.headers.origin || '')
  if (ORIGIN && /^https?:/i.test(origin) && origin !== ORIGIN) return fail('403 Forbidden', `cross-site origin ${origin}`)
  const access = await checkAccess(req)
  if (!access.ok) return fail('403 Forbidden', access.why)
  const u = personOf(req, access)
  if (!u) return fail('401 Unauthorized', 'not signed in')
  // A module an admin switched off refuses a WebSocket to its routes too (gate/switches.mjs).
  let asked = null
  try { asked = new URL(req.url, 'http://x').pathname } catch { return fail('400 Bad Request', 'not an address') }
  if (switches.blocked(asked)) return fail('403 Forbidden', 'module switched off')
  // A sign-out of this session also closes this connection (gate/browsers.mjs).
  browsers.hold(store.sessionKey(cookies(req)[SESSION_COOKIE]), socket)
  let dsh
  try {
    dsh = await users.ensureDsh(u, PUBLIC_HOST)
  } catch (e) {
    return fail('503 Service Unavailable', e.message)
  }
  if (isGateAuthPath(asked)) return fail('404 Not Found', 'gate-auth route')
  // Signed in by header when this dsh's gate-auth bundle is active (gate/gate-auth.mjs).
  const browserCookie = cookieForDsh(req.headers.cookie)
  const auth = { host: req.headers.host, ...(browserCookie ? { cookie: browserCookie } : {}) }
  const signed = await signForward(dsh, req, auth)
  // Signed out, or gone, while the agent was starting: nothing to connect.
  if (socket.destroyed) return
  const up = net.connect(dsh.port, '127.0.0.1', () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase()
      if (stripped(name) || name === 'cookie') continue
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`)
    }
    if (auth.cookie) lines.push(`Cookie: ${auth.cookie}`)
    if (signed) lines.push(`${GATE_AUTH_HEADER}: ${auth[GATE_AUTH_HEADER]}`)
    up.write(lines.join('\r\n') + '\r\n\r\n')
    if (head?.length) up.write(head)
    up.pipe(socket)
    socket.pipe(up)
  })
  const close = () => {
    socket.destroy()
    up.destroy()
  }
  up.on('error', close)
  socket.on('error', close)
  // A sign-out destroys the browser's side without an error: the agent's side
  // must not stay open behind it (and the other way round).
  up.on('close', close)
  socket.on('close', close)
})

// A stop (a deploy replaces the container) waits for model requests in flight,
// and for Mac and SSH work a turn waits on (each running dsh's
// /api/runtime-tools/busy: routed commands and file operations, never
// background jobs; a dsh without the runners plugin answers 404 there, which
// counts as nothing busy): the gate keeps serving until both have been 0 for
// DRAIN_QUIET_MS, or DRAIN_MAX_MS has passed, and only then stops every
// dsh. install/compose.yaml's stop_grace_period must cover DRAIN_MAX_MS. A second
// signal stops at once. DRAIN_MAX_MS=0 turns the wait off.
const msEnv = (name, fallback) => {
  const n = Number(env[name])
  return env[name] !== undefined && env[name] !== '' && Number.isSafeInteger(n) && n >= 0 ? n : fallback
}
const DRAIN_MAX_MS = msEnv('DRAIN_MAX_MS', 600_000)
const DRAIN_QUIET_MS = msEnv('DRAIN_QUIET_MS', 20_000)
let draining = null
/** Mac and SSH operations in flight in every running dsh; one that does not answer 200 in 3 s (no runners plugin: 404) counts 0. */
async function runtimeBusy() {
  const counts = await Promise.all(users.listUsers().map(async ({ login }) => {
    const user = users.getUser(login), dsh = user && users.runningDsh(user)
    if (!dsh) return 0
    try {
      const out = await hooks.dshRequest(dsh, PUBLIC_HOST, { path: '/api/runtime-tools/busy', signal: AbortSignal.timeout(3000) })
      const n = out.status === 200 ? JSON.parse(out.body).busy : 0
      return Number.isSafeInteger(n) && n > 0 ? n : 0
    } catch { return 0 }
  }))
  return counts.reduce((a, b) => a + b, 0)
}
async function shutdown(reason) {
  // A last reading of the reminders: one changed since the last tick is kept, to be told while the dsh is away.
  try { await pushGate.keepReminders() } catch (e) { log(`reminders were not read before the stop: ${e.message}`) }
  log(`${reason}: stopping every dsh`)
  // The plugins first: what they keep is written, and they stop asking the agents they are about to lose.
  // Their own programs end with them (gate/services.mjs), whichever part started them.
  const programsGone = Promise.resolve().then(() => plugins.stop()).catch((e) => log(`plugins shutdown: ${e.message}`)).then(() => pluginServices.stopAll()).catch((e) => log(`services shutdown: ${e.message}`))
  Promise.resolve(pluginDoors.close()).catch((e) => log(`doors shutdown: ${e.message}`))
  users.stopAll('SIGTERM')
  Promise.resolve(computeBroker.close()).catch((e)=>log(`compute shutdown: ${e.message}`))
  Promise.resolve(modelProxy?.close()).catch((e) => log(`model route shutdown: ${e.message}`))
  Promise.resolve(talkRoute?.close()).catch((e) => log(`talk route shutdown: ${e.message}`))
  networkPolicy.stop()
  diskGuard.stop()
  usage.close()
  if (testset.isRunning()) try { testset.cancel() } catch { /* already over */ }
  roomsGate.dispose?.()
  runtimeGate.dispose?.()
  setTimeout(() => process.exit(0), 8000).unref()
  // Not before the plugins' programs are gone: one that is slow to end gets its 5 s, then is killed (gate/services.mjs).
  server.close(() => programsGone.then(() => setTimeout(() => process.exit(0), 1500)))
}
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (draining || DRAIN_MAX_MS === 0) return shutdown(draining ? `${sig} again` : sig)
    draining = { since: Date.now() }
    let quietSince = null
    let announced = false
    const tick = async () => {
      let models = 0
      try { models = await computeBroker.busy() } catch (e) { log(`drain: ${e.message}`) }
      const remote = await runtimeBusy()
      const busy = models + remote
      const now = Date.now()
      if (busy > 0) {
        quietSince = null
        if (!announced) { announced = true; log(`${sig}: waiting for ${models} model request(s) and ${remote} Mac or SSH operation(s) to finish, up to ${Math.round(DRAIN_MAX_MS / 1000)} s`) }
      } else if (quietSince === null) quietSince = now
      // Nothing was running when the signal came: stop at once.
      if (busy === 0 && !announced) return shutdown(sig)
      if (quietSince !== null && now - quietSince >= DRAIN_QUIET_MS) return shutdown(`${sig}, answers finished after ${Math.round((now - draining.since) / 1000)} s`)
      if (now - draining.since >= DRAIN_MAX_MS) return shutdown(`${sig}, still busy after ${Math.round(DRAIN_MAX_MS / 1000)} s`)
      setTimeout(tick, 2000)
    }
    tick()
  })
}

server.listen(GATE_PORT, '0.0.0.0', () =>
  log(
    `listening on :${GATE_PORT}; Cloudflare Access check: ${ACCESS_ON ? TEAM : 'off'}; sign-in app: ${app ? app.slug : `not set up yet (an admin opens https://${PUBLIC_HOST}/ and presses Set up GitHub sign-in; or /__harness/setup?key=${SETUP_KEY} to create it on any account)`}; admins: ${users.ADMINS.join(', ') || 'none set (first to set up becomes admin)'}`,
  ),
)

// Start the admins' dsh right away, so the first page after a deploy is not
// a cold start (and agents that were working resume).
for (const login of users.ADMINS) {
  const u = users.getUser(login)
  if (u) users.ensureDsh(u, PUBLIC_HOST).catch((e) => log(e.message))
}
// The plugins start what they run by themselves (gate/plugins.mjs `start`).
plugins.start()
