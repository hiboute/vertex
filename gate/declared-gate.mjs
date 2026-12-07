// A plugin's part in the gate, declared and not coded.
//
// A plugin whose gate part is small says what it needs in a `vertex` block of one of its bundles'
// package.json, and the code here carries it out: the plugin ships no code that runs in the gate.
// A plugin goes this way once an admin approved its block on the Plugins page (or when the
// deployment lists it in VERTEX_DECLARED_GATE); until then it keeps its gate.mjs, as before
// (gate/plugins.mjs loadPlugins decides at each start of the gate).
//
//   "vertex": {
//     "schema": 1,
//     "mount": "/__voicebox",                 the only address the block answers: itself and below;
//                                             optional: a block without one answers no address
//     "audience": "admins",                   who may open it, and who gets its links; everyone
//                                             else gets "not found", and no link
//     "requires": ["VOICEBOX_URL", ...],      deployment variables that must be set; each one is a
//                                             variable the plugin's own plugin.json declares
//     "proxy": [{                             requests under <mount><path>, sent to a service
//       "path": "/api",
//       "name": "Voicebox",                   how the service is called in an error sentence
//       "target": { "env": "VOICEBOX_URL" },  or { "url": "https://..." }: nothing else
//       "bearer": { "env": "VOICEBOX_TOKEN" }, the token the gate adds; the browser never sees it
//       "idleTimeout": 0                      seconds without a byte before giving up; 0: never
//     }],
//     "service": {                            the plugin's own program, run by the gate as a process
//       "name": "Steel panel",                of its own, beside the harness (gate/services.mjs)
//       "entry": "service.mjs",               a .mjs file inside the plugin
//       "env": ["STEEL_API_URL", ...],        the deployment variables it is given, by name: each
//                                             one declared by plugin.json; it gets no other
//       "memory": 512,                        optional: its heap in MB, 64 to 2048 (256 left out)
//       "data": true,                         optional: a folder of its own on the data volume; or
//                                             { "adopt": "auth:<the plugin's id>" }: that folder, and
//                                             the one of that name in the harness's own data is
//                                             moved there first (gate/service-data.mjs)
//       "asks": {                             optional: what the program may ask the gate, over a
//         "people": true,                     socket of its own (gate/service-asks.mjs): who the
//         "audit": true,                      people are, a line of the audit trail, a problem on
//         "status": true,                     the Status page, and calls into the dsh of an admin:
//         "dsh": { "of": "admins", "start": true, "paths": ["/api/missions"] }
//       },                                    "paths" are prefixes under /api/, "start" says whether
//                                             the gate may start a dsh that is not running
//       "inbox": { "path": "/inbox" },        optional: the gate asks the program what waits on each
//                                             admin, for their Inbox and notifications
//       "check": { "path": "/check", "name": "Foundry" },   optional: one line of the self-test,
//                                             in the program's own words
//       "door": {                             optional: a way from the dsh of each admin to the program
//         "env": "FOUNDRY_BROKER",            (gate/service-doors.mjs): that dsh, and nobody else's, is
//         "audience": "admins",               given <env>_URL and <env>_TOKEN, an address on this
//         "paths": ["/submit", "/sandbox"],   machine and a key of its own; only these paths and what
//         "maxBody": 98304                    is below them, GET and POST, at most this many bytes
//       }
//     },
//     "proxy": [{                             requests sent to that program, the other kind of entry:
//       "at": "/api/steel-browser",           /api/<one of the plugin's own bundles>, answered in
//                                             place of each person's dsh ("path", under the mount,
//                                             works too: one of the two)
//       "except": ["/snapshot"],              sub-paths of "at" left to the person's dsh
//       "name": "Steel panel",
//       "target": { "service": true },
//       "attest": { "claims": ["login", "role"] },  who asks, signed by the gate per request
//                                             (kit/attest.js): id, login, role, accessEmail
//       "maxBody": 65536,                     the most a write may carry, in bytes (1 to 1048576)
//       "idleTimeout": 0
//     }],
//     "proxy": [{                             an address of the harness's own that the program answers:
//       "at": "/__harness/setup/foundry",     /__harness/api/<the plugin's id> or
//                                             /__harness/setup/<the plugin's id>, nothing else there.
//                                             For admins, with the signed word, and before anyone's
//                                             dsh is asked or started
//       "html": true,                         optional: the program may answer pages (text/html) there.
//                                             The harness lets them run no script and load nothing
//       "forms": ["github"],                  with "html": where a form of such a page may post, and
//                                             where an answer may redirect, beside these addresses
//       "name", "target", "attest", "maxBody", "idleTimeout"   as above
//     }],
//     "public": [{                            addresses anyone may call, without sign-in (a webhook):
//       "path": "/hook",                      under the mount, this very path
//       "methods": ["POST"],                  among POST and GET
//       "headers": ["x-hub-signature-256"],   optional: request headers passed on, beside the few
//                                             every request keeps (content-type, accept)
//       "maxBody": 1048576,                   the most a request may carry, in bytes (1 to 1048576)
//       "concurrent": 8,                      how many bodies are read at once (1 to 32)
//       "bodyTimeout": 10                     how long a body may take to arrive, in seconds (1 to 30)
//     }],                                     the program gets the exact bytes and a word that says
//                                             nobody is signed in ("via": "public")
//     "static": [{                            files under <mount><path>
//       "path": "/",
//       "name": "Voicebox studio",
//       "dir": "web",                         a folder inside the plugin, and nowhere else
//       "fallback": "index.html",             optional: served for a path that is no file
//       "immutable": ["assets/"]              optional: cached for good, and never the fallback
//     }],
//     "switches": [{ id, name, routes, rows, does, doesNot }],  feature switches (gate/switches.mjs)
//     "links": [{                             addresses the apps of the audience may open themselves
//       "key": "sparkConsole",                (GET /__harness/api/me `links`), each under its key
//       "target": { "env": "SPARK_CONSOLE_URL" }  or { "url": "https://..." }: nothing else; with
//     }],                                     "optional": true the variable need not be in "requires"
//                                             (declared by plugin.json all the same): unset, no address
//     "agent": {                              a dsh of the plugin's own, run by the gate as it runs a
//       "name": "Superagent",                 person's (gate/agent.mjs): under the user h199000, never
//       "port": 3090,                         root and nobody's else, on this loopback port (3081 to 3100)
//       "on": { "env": "SUPERAGENT" },        optional: it runs only while that variable says on
//       "folders": [{ "name": "state", "env": "SUPERAGENT_STATE_DIR" }],
//                                             optional: folders of its own beside its home and its dsh
//                                             folder, and the variable that tells it where each is
//       "bundles": [                          what its profile loads: folders of the plugin ("dir"), each
//         { "dir": "superagent/bundle", "config": { "stateDir": { "folder": "state" } } },
//         { "core": "llm-stream-retry" }      with the settings its row is first written with, and
//       ],                                    bundles of the harness ("core": llm-stream-retry, compute-queue)
//       "env": ["SUPERAGENT_REPOSITORY"],     the deployment variables it is given, declared by plugin.json
//       "key": {                              optional: a key the gate makes at each start, given to that
//         "env": "SUPERAGENT_API_KEY",        dsh under this name and added as this header to the requests
//         "header": "x-superagent-key",       of an admin who looks at it, under these paths (sent there
//         "paths": ["/orchestrator/api"]      with a loopback Host, as a bundle's own API expects)
//       },
//       "admins": true,                       optional: it is told the logins of the admins (VERTEX_ADMINS)
//       "boot": "gh/hosts.yml",               optional: it starts with the gate once this file of its
//                                             folders exists (true: always); without it, when opened
//       "copies": { "max": 8, "noun": "repository" }
//     },                                      optional, with a "view": an admin may add up to that many
//                                             copies of that dsh on its page, each under a name they
//                                             choose, with its own folder (<id>/<name>), port (from
//                                             "port" up) and Linux user (h189001 to h189031); none runs
//                                             until one is added. "noun": what the page calls a copy
//     "view": {                               an admin may switch this browser to that dsh: the gate's own
//       "hours": 2,                           page /__harness/<id>, its /open and /leave, and the cookie
//       "link": "superagent",                 harness_view, for this long; "link": the key the apps read
//       "says": "..."                         that page's address under; "says": what the page says of it
//     },                                      (with "copies": /__harness/<id>/<name>/open and /leave)
//     "console": {                            the model servers' console, read by the harness's own
//       "kind": "spark-console",              client (gate/spark-console.mjs; the only kind): what
//       "url": { "env": "SPARK_CONSOLE_URL" },  each server serves, for the scheduler, the model
//       "token": { "env": "..." },            picker and the test set, and a self-test check.
//       "access": { "id": { "env": "..." }, "secret": { "env": "..." } }
//     }                                       `token` (optional): with it the test set may roll a
//   }                                         model update back there; `access` (optional): a
//                                             Cloudflare Access service token, sent with each call
//
// The block is checked strictly: a key this file does not know refuses the whole block, so a block
// written for a later harness is off here and says why, and never half applied. Later keys come as
// new optional keys under the same schema number when an older block stays valid (as "service" and
// the attested proxy did: a block without them reads as before, to the letter), or with a new number. The variables a person's dsh gets are not the block's to say: they
// are plugin.json's `env`, handed out the same way whichever way the gate part runs.
//
// A block runs when three things hold: its plugin is active, an admin approved this very block
// (its hash, kept by gate/plugin-store.mjs), and the variables it requires are set. A block that
// changed waits for a new approval: until then the plugin's gate.mjs runs again if it ships one,
// and the Plugins page says why.

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import { ATTEST_HEADER, CLAIMS, ISSUER, bodyHash, newJti, signAttest } from '../kit/attest.js'
import { AGENT_COPIES_MAX, AGENT_COPY_UIDS, AGENT_CORE_BUNDLES, AGENT_PORTS, AGENT_UID, COPY_KEY, DATA_NAMES } from './agent.mjs'
import { createConsoleSource } from './spark-console.mjs'
import { ASKS, createAsks, plainPath, underAny } from './service-asks.mjs'
import { CORE_NAMES } from './service-data.mjs'
import { MEMORY } from './services.mjs'
import { refusal } from './switches.mjs'

export const SCHEMA = 1
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,79}$/
const MOUNT = /^\/__[a-z0-9][a-z0-9-]{0,39}$/
// The addresses that are answered before a plugin's route is asked, or that a core page of the dsh
// answers: never a plugin's. gate.mjs: /__harness, /__probe, /__mcp (gate/mcp.mjs), /__hooks, /__app;
// runtime-tools/gate.mjs: /__preview; mcp-connectors/index.js (in each dsh): /__mcp-connectors.
const RESERVED = new Set(['/__harness', '/__hooks', '/__app', '/__mcp', '/__probe', '/__preview', '/__mcp-connectors'])
// A path below the mount, as written in a block: "/" or plain segments. No dot segment can be written.
const SUBPATH = /^(?:\/|(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+)$/
const REL = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/
const REL_PREFIX = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)+$/
const ROUTE = /^\/(?:api|__[a-z0-9][a-z0-9-]*)(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/
// The variables of the harness itself: a block may not name them, whatever an admin approves.
const OWN_ENV = /^(?:VERTEX_|HARNESS_|GATE_|ACCESS_|SESSION_|GITHUB_|LITELLM_|SECOND_MODEL|APP_RELEASES_|SENTRY_|UPKEEP_|TESTSET_|DSH_|NODE_|NPM_)|^(?:PATH|HOME|USER|SHELL|AUTH_DIR|PUBLIC_HOST|VOICE_API_KEY|PERSON_DAILY_TOKENS)$/
// A key of `links`, as the apps read it: sparkConsole, steelViewer.
const LINK_KEY = /^[a-z][A-Za-z0-9]{0,39}$/
// The consoles the harness has a client of its own for.
const CONSOLE_KINDS = ['spark-console']
// A program of the plugin's own: a .mjs file inside the plugin, written without a dot segment.
const ENTRY = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*\.mjs$/
// An address answered in place of each person's dsh: /api/<name>, the name being one of the plugin's own bundles.
const AT = /^\/api\/([a-z0-9][a-z0-9._-]{0,79})$/
// An address of the harness's own that a plugin's program may answer: /__harness/api/<id> or /__harness/setup/<id>.
const HARNESS_AT = /^\/__harness\/(api|setup)\/([a-z0-9][a-z0-9-]{0,39})$/
/**
 * The names under /__harness/api/ and /__harness/setup/ that the gate answers itself (gate.mjs
 * harnessRoute and what it hands to gate/*.mjs): never a plugin's, whatever its id.
 */
export const CORE_HARNESS = {
  api: new Set([
    'announcements', 'apps', 'attention', 'audit', 'badge', 'browsers', 'client-error', 'inbox', 'mcp', 'me', 'missions', 'my-data',
    'plugins', 'push', 'selftest', 'server', 'share', 'status', 'switches', 'testset', 'upkeep', 'usage', 'users', 'voice', 'week',
  ]),
  setup: new Set(['done']),
}
// Where a form of a plugin's page may post, and an answer redirect: an https origin, written as a browser writes it.
/** In "forms": the GitHub of the harness itself (github.com, or the one its deployment names). */
const GITHUB_WORD = 'github'
const FORM_ORIGIN = /^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::[0-9]{1,5})?$/
// A request header a public address may pass on: a plain lowercase name.
const HEADER_NAME = /^[a-z][a-z0-9-]{0,63}$/
const PUBLIC_METHODS = ['POST', 'GET']
/**
 * What the gate asks a program by itself ("inbox", "check"): how long it waits, in ms, how long what
 * waits on a person is kept before it is asked again, how many rows it takes, and how large an answer.
 */
export const ASKED = { ms: 3000, cacheMs: 5000, rows: 20, bytes: 256 * 1024 }
/** What a public address may be asked for: bodies read at once, and seconds for a body to arrive. */
export const PUBLIC = { concurrent: 32, bodyTimeout: 30 }
// A prefix a program may call in the dsh of an admin: /api/ and plain segments.
const DSH_PATH = /^\/api(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/
// The names under /api/ that are never a plugin's to answer from the gate: the core's own bundles
// (roadmap-bundles.json and every bundle folder of the core, whose pages and tools call
// /api/<their name> in the person's dsh) and what the gate answers itself before a plugin is asked
// (gate/rooms.mjs, gate/shares.mjs, gate/compute.mjs). A plugin bundle named like one of the core's
// may take its place in a dsh (install-roadmap.mjs); it still cannot take its address here.
export const CORE_API = new Set([
  'artifacts', 'automations', 'capability-profiles', 'compute-queue', 'environments', 'gate-auth', 'git-pr-status', 'git-workspace', 'harness-account',
  'lean-preset', 'llm-stream-retry', 'mcp-connectors', 'project-memory', 'project-settings', 'project-threads', 'runtime-tools', 'sidebar-more', 'sidebar-tools',
  'subagent-models', 'today', 'vertex-brand', 'vertex-defaults', 'vertex-kit', 'voice', 'workbench',
  'rooms', 'shares', 'compute', 'compute-admin', 'compute-lab', 'harness',
])
/** The cookie that keeps a browser on a plugin's own dsh ("view"): its value is the plugin's id, or <id>:<the copy's name>. Never passed to a dsh. */
export const VIEW_COOKIE = 'harness_view'
/** For how long a browser may stay on a plugin's own dsh, in hours. */
export const VIEW_HOURS = { min: 1, max: 24 }
/**
 * The names right under /__harness/ that are the gate's own pages (gate.mjs harnessRoute): a plugin
 * whose id is one of them has no page there for its "view".
 */
export const CORE_PAGES = new Set([
  'account', 'admin', 'api', 'app', 'audit', 'auth', 'browsers', 'connect', 'go', 'inbox', 'login', 'logout', 'me', 'offline', 'plugins',
  's', 'selftest', 'setup', 'share', 'status', 'switches', 'testset', 'usage',
])
// A folder of an agent beside its home and its dsh folder, and a key of a bundle's first settings.
const FOLDER = /^[a-z][a-z0-9-]{0,39}$/
const CONFIG_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/
// What every dsh is given by the gate itself (gate/users.mjs PASS_ENV, gate/agent.mjs): never a name the gate makes for a block.
const DSH_ENV = /^(?:LANG|LC_ALL|TZ|LOGNAME|BASH_ENV|CONTEXT_|FETCH_TIMEOUT_MS$|STREAM_IDLE_TIMEOUT_MS$|SUBAGENT_API_KEY$|DSH_NODE_MODULES$|VOICE_|COMPUTE_)/
/** The most a write to a plugin's program may carry, in bytes. */
export const MAX_BODY = 1_048_576
const MAX_IDLE = 86_400
const DEFAULT_IDLE = 300

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain' }
// Hop-by-hop and harness-only request headers that never reach the service.
const DROP = new Set(['host', 'cookie', 'authorization', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'expect', 'proxy-authorization', 'proxy-connection', 'cf-access-jwt-assertion', 'x-harness'])
// What of the service's answer is not the browser's: the connection's own headers, and its cookies.
const KEEP_OUT = new Set(['transfer-encoding', 'connection', 'keep-alive', 'set-cookie', 'proxy-authenticate', 'upgrade'])

// What of a request reaches a plugin's own program: this and the gate's word (x-vertex-attest), nothing
// else. No cookie, no authorization, none of the harness's or Cloudflare's headers, and never an
// x-vertex-attest a browser sent.
const SERVICE_HEADERS = ['accept', 'accept-language', 'content-type', 'content-length', 'last-event-id', 'range', 'if-none-match']
// A header a public address never passes on, whatever its block lists: what signs a person in, what the
// harness or Cloudflare say of a request, the gate's own word, and the connection's own.
const neverPassed = (name) => DROP.has(name) || SERVICE_HEADERS.includes(name) || name === 'set-cookie' || name === 'origin' || name === 'referer' || /^(?:x-harness|x-vertex-|cf-|x-forwarded-|proxy-|sec-)/.test(name)
// An answer a browser would open as a page, and run the scripts of: on an address of the harness it is the
// harness's own page. Only an entry that says "html" may answer one, and then only text/html.
const PAGE_TYPE = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/xsl|application\/[a-z0-9.+-]*\+xml)$/
// What the harness says of an answer itself on its own addresses, whatever the program sent.
const OURS = new Set(['content-security-policy', 'content-security-policy-report-only', 'x-content-type-options', 'refresh'])
const mediaType = (value) => String(Array.isArray(value) ? value[0] : value ?? '').split(';')[0].trim().toLowerCase()

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]` : isObject(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}` : JSON.stringify(v ?? null))

/** The hash an admin approves: of the block as written, whatever the order of its keys. */
export function blockHash(raw) {
  return crypto.createHash('sha256').update(canonical(raw)).digest('hex')
}

function only(value, what, keys) {
  if (!isObject(value)) throw new Error(`${what} must be an object`)
  for (const k of Object.keys(value)) if (!keys.includes(k)) throw new Error(`${what} has a key this harness does not know: "${k}"`)
  return value
}
function text(value, what, max) {
  // eslint-disable-next-line no-control-regex
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${what} must be a sentence of at most ${max} characters`)
  return value.trim()
}
function items(value, what, max) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max) throw new Error(`${what} must be a list of at most ${max}`)
  return value
}
function harnessFree(value, what) {
  if (typeof value !== 'string' || !ENV_NAME.test(value)) throw new Error(`${what} must be the name of a variable (capitals, digits and _)`)
  if (OWN_ENV.test(value)) throw new Error(`${what} names ${value}, a variable of the harness itself`)
  return value
}

/**
 * A `vertex` block as written, checked: what the gate will carry out, or throws a sentence that
 * says what is wrong. `declaredEnv`: the variables the plugin's own plugin.json declares (`env`,
 * with `env.program`, and `secrets`); the block may name no other. Left out, only the harness's own are refused.
 * `bundles`: the unscoped names of the plugin's own bundles, the only names a proxy's "at" may
 * take. Left out, any name that is not the core's is taken. `id`: the plugin's own id, the only
 * folder its program may take over ("service".data.adopt). Left out, any id is taken.
 */
export function validateBlock(raw, { declaredEnv = null, bundles = null, id = null } = {}) {
  const known = declaredEnv ? new Set(declaredEnv) : null
  const envName = (value, what) => {
    const name = harnessFree(value, what)
    if (known && !known.has(name)) throw new Error(`${what} names ${name}, which the plugin's plugin.json does not declare (env or secrets)`)
    return name
  }
  only(raw, 'The vertex block', ['schema', 'mount', 'audience', 'requires', 'proxy', 'static', 'switches', 'links', 'console', 'service', 'public', 'agent', 'view'])
  if (raw.schema !== SCHEMA) throw new Error(`The vertex block must say "schema": ${SCHEMA}`)
  // Without a mount the block answers no address: it has no proxy and no files, only what it says besides.
  if (raw.mount !== undefined && (typeof raw.mount !== 'string' || !MOUNT.test(raw.mount))) throw new Error('"mount" must be an address like /__name (lowercase letters, digits and dashes)')
  if (RESERVED.has(raw.mount)) throw new Error(`"mount" cannot be ${raw.mount}, an address of the harness itself`)
  const mount = raw.mount ?? null
  if (raw.audience !== 'admins') throw new Error('"audience" must be "admins"')
  const requires = items(raw.requires, '"requires"', 16).map((n) => envName(n, 'a name in "requires"'))
  if (new Set(requires).size !== requires.length) throw new Error('"requires" names a variable twice')
  const required = (ref, what) => {
    only(ref, what, ['env'])
    const name = envName(ref.env, `${what}.env`)
    if (!requires.includes(name)) throw new Error(`${what} names ${name}, which "requires" does not list`)
    return { env: name }
  }
  // The plugin's own program, if it declares one: a file of the plugin, and the variables it is given.
  let service = null
  if (raw.service !== undefined) {
    const s = only(raw.service, '"service"', ['name', 'entry', 'env', 'memory', 'data', 'asks', 'inbox', 'check', 'door'])
    const name = text(s.name, '"service".name', 60)
    if (typeof s.entry !== 'string' || s.entry.length > 200 || !ENTRY.test(s.entry) || s.entry.split('/').includes('..')) throw new Error('"service".entry must be a .mjs file inside the plugin, like service.mjs')
    const given = items(s.env, '"service".env', 16).map((n) => envName(n, 'a name in "service".env'))
    if (new Set(given).size !== given.length) throw new Error('"service".env names a variable twice')
    service = { name, entry: s.entry, env: given }
    // Each of these is in the checked block only when written: a block without them reads as before.
    if (s.memory !== undefined) {
      if (!Number.isInteger(s.memory) || s.memory < MEMORY.min || s.memory > MEMORY.max) throw new Error(`"service".memory must be a whole number of MB from ${MEMORY.min} to ${MEMORY.max}`)
      service.memory = s.memory
    }
    if (s.data !== undefined) {
      if (s.data === true) service.data = {}
      else {
        const d = isObject(s.data) ? only(s.data, '"service".data', ['adopt']) : null
        if (!d || d.adopt === undefined) throw new Error('"service".data must be true, or { "adopt": "auth:<the plugin\'s id>" }')
        // The one folder a plugin may take over is its own: the one named after it in the harness's own data.
        const named = typeof d.adopt === 'string' ? /^auth:([a-z0-9][a-z0-9-]{0,39})$/.exec(d.adopt)?.[1] : null
        if (!named) throw new Error('"service".data.adopt must be "auth:" and the plugin\'s own id, like auth:foundry')
        if (CORE_NAMES.includes(named)) throw new Error(`"service".data.adopt names the folder ${named}, which is the harness's own: no plugin takes it over`)
        if (id !== null && named !== id) throw new Error(`"service".data.adopt names the folder ${named}, which is not this plugin's: it may only take over its own, auth:${id}`)
        service.data = { adopt: named }
      }
    }
    if (s.asks !== undefined) {
      const a = only(s.asks, '"service".asks', ASKS)
      const asks = {}
      for (const key of ['people', 'audit', 'status']) {
        if (a[key] === undefined) continue
        if (a[key] !== true) throw new Error(`"service".asks.${key} can only be true`)
        asks[key] = true
      }
      if (a.dsh !== undefined) {
        const d = only(a.dsh, '"service".asks.dsh', ['of', 'start', 'paths'])
        if (d.of !== 'admins') throw new Error('"service".asks.dsh.of must be "admins": the only people whose dsh a program may call')
        if (typeof d.start !== 'boolean') throw new Error('"service".asks.dsh.start must be true (the harness may start a dsh that is not running) or false')
        if (!Array.isArray(d.paths) || !d.paths.length || d.paths.length > 16) throw new Error('"service".asks.dsh.paths must be a list of 1 to 16 paths')
        for (const prefix of d.paths) {
          // Plain segments under /api/: no "..", no query, no encoding, and so never an address of the harness itself (/__harness).
          if (typeof prefix !== 'string' || prefix.length > 200 || !DSH_PATH.test(prefix)) throw new Error('"service".asks.dsh.paths must list plain paths under /api/, like /api/missions: no "..", no query, no trailing "/"')
        }
        if (new Set(d.paths).size !== d.paths.length) throw new Error('"service".asks.dsh.paths names a path twice')
        asks.dsh = { of: 'admins', start: d.start, paths: [...d.paths] }
      }
      if (!Object.keys(asks).length) throw new Error('"service".asks lists nothing: leave it out')
      service.asks = asks
    }
    // A path of the program itself, as the gate asks it or lets a dsh ask it: plain segments, never "/" alone.
    const own = (value, what) => {
      if (typeof value !== 'string' || value.length > 200 || value === '/' || !SUBPATH.test(value)) throw new Error(`${what} must be a plain path of the program, like /inbox: no "..", no query, no "/" at the end`)
      return value
    }
    if (s.inbox !== undefined) service.inbox = { path: own(only(s.inbox, '"service".inbox', ['path']).path, '"service".inbox.path') }
    if (s.check !== undefined) {
      const c = only(s.check, '"service".check', ['path', 'name'])
      service.check = { path: own(c.path, '"service".check.path'), name: text(c.name, '"service".check.name', 80) }
    }
    if (s.door !== undefined) {
      const d = only(s.door, '"service".door', ['env', 'audience', 'paths', 'maxBody'])
      // The two variables a dsh is given are made by the gate: named after "env", never a variable of the
      // harness, and never one the deployment sets (plugin.json hands those out as they are).
      const stem = harnessFree(d.env, '"service".door.env')
      if (stem.length > 70) throw new Error('"service".door.env must be a name of at most 70 characters')
      for (const name of [`${stem}_URL`, `${stem}_TOKEN`]) {
        if (OWN_ENV.test(name)) throw new Error(`"service".door.env gives ${name}, a variable of the harness itself`)
        if (known?.has(name)) throw new Error(`"service".door.env gives ${name}, which the plugin's plugin.json declares as a variable of the deployment: the harness makes this one itself`)
      }
      if (d.audience !== 'admins') throw new Error('"service".door.audience must be "admins": the only people whose dsh is given the door')
      if (!Array.isArray(d.paths) || !d.paths.length || d.paths.length > 16) throw new Error('"service".door.paths must be a list of 1 to 16 paths')
      for (const prefix of d.paths) own(prefix, '"service".door.paths')
      if (new Set(d.paths).size !== d.paths.length) throw new Error('"service".door.paths names a path twice')
      if (!Number.isInteger(d.maxBody) || d.maxBody < 1 || d.maxBody > MAX_BODY) throw new Error(`"service".door.maxBody must be a whole number of bytes from 1 to ${MAX_BODY}`)
      service.door = { env: stem, audience: 'admins', paths: [...d.paths], maxBody: d.maxBody }
    }
  }
  // The plugin's own dsh, if it declares one: run by the gate as a person's is (gate/agent.mjs).
  let agent = null
  if (raw.agent !== undefined) {
    const a = only(raw.agent, '"agent"', ['name', 'port', 'on', 'folders', 'bundles', 'env', 'key', 'admins', 'boot', 'copies'])
    // Its folder on the data volume is named after the plugin: never one of the harness's own.
    if (id !== null && DATA_NAMES.includes(id)) throw new Error(`"agent" would keep its files in the folder ${id} of the data volume, which is the harness's own: a plugin of that id has no agent`)
    const name = text(a.name, '"agent".name', 60)
    if (!Number.isInteger(a.port) || a.port < AGENT_PORTS.min || a.port > AGENT_PORTS.max) throw new Error(`"agent".port must be a whole number from ${AGENT_PORTS.min} to ${AGENT_PORTS.max}: a port of this machine that is nobody's dsh's`)
    agent = { name, port: a.port, folders: [], bundles: [], env: [] }
    if (a.on !== undefined) agent.on = { env: envName(only(a.on, '"agent".on', ['env']).env, '"agent".on.env') }
    agent.env = items(a.env, '"agent".env', 16).map((n) => envName(n, 'a name in "agent".env'))
    if (new Set(agent.env).size !== agent.env.length) throw new Error('"agent".env names a variable twice')
    // A variable the gate makes for that dsh: never one of the harness's, of the deployment's, or one every dsh has.
    const made = new Set()
    const makes = (value, what) => {
      const given = harnessFree(value, what)
      if (DSH_ENV.test(given) || given.startsWith('VERTEX_')) throw new Error(`${what} names ${given}, a variable the harness gives every dsh itself`)
      if (known?.has(given)) throw new Error(`${what} names ${given}, which the plugin's plugin.json declares as a variable of the deployment: the harness makes this one itself`)
      if (made.has(given)) throw new Error(`${what} names ${given}, which the block already has the harness make`)
      made.add(given)
      return given
    }
    const folders = new Set()
    agent.folders = items(a.folders, '"agent".folders', 8).map((f, i) => {
      const what = `folder ${i + 1} of "agent"`
      only(f, what, ['name', 'env'])
      if (typeof f.name !== 'string' || !FOLDER.test(f.name)) throw new Error(`${what}.name must be lowercase letters, digits and dashes, like state`)
      if (f.name === 'home' || f.name === 'dsh') throw new Error(`${what}.name is ${f.name}, which every agent has: its home and its dsh folder need no line`)
      if (folders.has(f.name)) throw new Error(`"agent".folders names ${f.name} twice`)
      folders.add(f.name)
      return { name: f.name, ...(f.env === undefined ? {} : { env: makes(f.env, `${what}.env`) }) }
    })
    if (!Array.isArray(a.bundles) || !a.bundles.length || a.bundles.length > 8) throw new Error('"agent".bundles must be a list of 1 to 8 bundles: what its profile loads')
    const loaded = new Set()
    agent.bundles = a.bundles.map((b, i) => {
      const what = `bundle ${i + 1} of "agent"`
      only(b, what, ['dir', 'core', 'row', 'config'])
      if ((b.dir === undefined) === (b.core === undefined)) throw new Error(`${what} must be { "dir": a folder inside the plugin } or { "core": a bundle of the harness }, one of the two`)
      if (b.dir !== undefined && (typeof b.dir !== 'string' || b.dir.length > 200 || !REL.test(b.dir) || b.dir.split('/').includes('..'))) throw new Error(`${what}.dir must be a folder inside the plugin, like agent`)
      if (b.core !== undefined && !AGENT_CORE_BUNDLES.includes(b.core)) throw new Error(`${what}.core must be one of ${AGENT_CORE_BUNDLES.join(', ')}: the bundles of the harness an agent may load`)
      const key = b.dir !== undefined ? `dir:${b.dir}` : `core:${b.core}`
      if (loaded.has(key)) throw new Error(`"agent".bundles names ${b.dir ?? b.core} twice`)
      loaded.add(key)
      const entry = b.dir !== undefined ? { dir: b.dir } : { core: b.core }
      // The row of the profile its settings go to, when that is not named after the bundle's package.
      if (b.row !== undefined) {
        if (typeof b.row !== 'string' || !/^[a-z0-9][a-z0-9@/._-]{0,79}$/i.test(b.row)) throw new Error(`${what}.row must be the id of its row in the profile, like llm-stream-retry`)
        if (b.config === undefined) throw new Error(`${what}.row names a row and no "config" to write there`)
        entry.row = b.row
      }
      if (b.config !== undefined) {
        if (!isObject(b.config) || !Object.keys(b.config).length || Object.keys(b.config).length > 16) throw new Error(`${what}.config must be an object of 1 to 16 settings`)
        entry.config = {}
        for (const [k, v] of Object.entries(b.config)) {
          if (!CONFIG_KEY.test(k)) throw new Error(`${what}.config has a setting whose name is not plain letters and digits: "${k}"`)
          if (isObject(v)) {
            only(v, `${what}.config.${k}`, ['folder'])
            if (!folders.has(v.folder)) throw new Error(`${what}.config.${k} names a folder "agent".folders does not list`)
            entry.config[k] = { folder: v.folder }
          } else if (typeof v === 'string') entry.config[k] = text(v, `${what}.config.${k}`, 200)
          else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) entry.config[k] = v
          else throw new Error(`${what}.config.${k} must be a sentence, a number, true, false, or { "folder": one of "agent".folders }`)
        }
      }
      return entry
    })
    if (a.key !== undefined) {
      const k = only(a.key, '"agent".key', ['env', 'header', 'paths'])
      const given = makes(k.env, '"agent".key.env')
      if (typeof k.header !== 'string' || !HEADER_NAME.test(k.header) || !k.header.startsWith('x-') || neverPassed(k.header)) throw new Error('"agent".key.header must be a plain lowercase header name of the plugin\'s own that starts with x-, like x-superagent-key')
      if (!Array.isArray(k.paths) || !k.paths.length || k.paths.length > 8) throw new Error('"agent".key.paths must be a list of 1 to 8 paths')
      for (const prefix of k.paths) if (typeof prefix !== 'string' || prefix.length > 200 || prefix === '/' || !SUBPATH.test(prefix) || prefix.startsWith('/__')) throw new Error('"agent".key.paths must list plain paths of that dsh, like /orchestrator/api: no "..", no query, no "/" at the end, and none of the harness\'s own')
      if (new Set(k.paths).size !== k.paths.length) throw new Error('"agent".key.paths names a path twice')
      agent.key = { env: given, header: k.header, paths: [...k.paths] }
    }
    if (a.admins !== undefined) {
      if (a.admins !== true) throw new Error('"agent".admins can only be true')
      agent.admins = true
    }
    if (a.boot !== undefined) {
      const first = typeof a.boot === 'string' && a.boot.length <= 200 && REL.test(a.boot) && !a.boot.split('/').includes('..') ? a.boot.split('/')[0] : null
      if (a.boot !== true && !(first && a.boot.includes('/') && folders.has(first))) throw new Error('"agent".boot must be true (it starts with the harness), or a file of one of "agent".folders, like gh/hosts.yml (it starts with the harness once that file exists)')
      agent.boot = a.boot
    }
    // Several copies of that dsh, each added by an admin: how many at most, and what the page calls one.
    if (a.copies !== undefined) {
      const c = only(a.copies, '"agent".copies', ['max', 'noun'])
      const most = Math.min(AGENT_COPIES_MAX, AGENT_PORTS.max - a.port + 1)
      if (!Number.isInteger(c.max) || c.max < 1 || c.max > most) throw new Error(`"agent".copies.max must be a whole number from 1 to ${most}: each copy listens on a port of its own, from "port" (${a.port}) up to ${AGENT_PORTS.max}`)
      agent.copies = { max: c.max }
      if (c.noun !== undefined) {
        if (typeof c.noun !== 'string' || !/^[a-z][a-z -]{0,29}$/.test(c.noun) || /[ -]$/.test(c.noun)) throw new Error('"agent".copies.noun must be a word or two in lowercase letters, like repository: what the page calls a copy')
        agent.copies.noun = c.noun
      }
    }
  }
  // Where a request or a link goes: a variable of "requires", or an address written in the block.
  // A link may also name a variable the part works without (`optional`), a proxy the plugin's own program (`own`).
  const targetOf = (value, what, { optional: mayBeOptional = false, own = false } = {}) => {
    const target = only(value, what, ['env', 'url', ...(mayBeOptional ? ['optional'] : []), ...(own ? ['service'] : [])])
    if (own && target.service !== undefined) {
      if (target.service !== true || target.env !== undefined || target.url !== undefined) throw new Error(`${what} must be { "service": true } and nothing else to name the plugin's own program`)
      if (!service) throw new Error(`${what} names the plugin's own program, which the block does not declare ("service")`)
      return { service: true }
    }
    if ((target.env === undefined) === (target.url === undefined)) throw new Error(`${what} must be { "env": NAME } or { "url": "https://..." }, one of the two`)
    if (target.optional !== undefined) {
      if (target.optional !== true) throw new Error(`${what}.optional can only be true`)
      if (target.env === undefined) throw new Error(`${what}.optional goes with { "env": NAME }: an address written in the block is always there`)
      return { env: envName(target.env, `${what}.env`), optional: true }
    }
    if (target.env !== undefined) return required(target, what)
    if (!serviceUrl(target.url)) throw new Error(`${what}.url must be a plain http or https address, without a password, a query or a fragment`)
    return { url: target.url }
  }
  // A variable the part works without: declared by the plugin, and not one of "requires".
  const optional = (ref, what) => {
    only(ref, what, ['env'])
    return { env: envName(ref.env, `${what}.env`) }
  }
  const taken = new Set()
  const subpath = (value, what) => {
    if (typeof value !== 'string' || !SUBPATH.test(value)) throw new Error(`${what} must be "/" or a plain path like /api, below the mount`)
    if (taken.has(value)) throw new Error(`${what} is ${value}, which another entry already answers`)
    taken.add(value)
    return value
  }

  const ats = new Set()
  const proxy = items(raw.proxy, '"proxy"', 8).map((p, i) => {
    const what = `proxy ${i + 1}`
    only(p, what, ['path', 'at', 'except', 'name', 'target', 'bearer', 'attest', 'maxBody', 'idleTimeout', 'html', 'forms'])
    if (p.path !== undefined && p.at !== undefined) throw new Error(`${what} has a "path" and an "at": it answers under the mount or at an address of its own, one of the two`)
    const to = targetOf(p.target, `${what}.target`, { own: true })
    const idle = p.idleTimeout === undefined ? DEFAULT_IDLE : p.idleTimeout
    if (!Number.isInteger(idle) || idle < 0 || idle > MAX_IDLE) throw new Error(`${what}.idleTimeout must be a whole number of seconds from 0 (never) to ${MAX_IDLE}`)
    // What only a request to the plugin's own program has: the gate's word for who asks, and a limit on what a write carries.
    if (!to.service) {
      for (const key of ['at', 'except', 'attest', 'maxBody', 'html', 'forms']) if (p[key] !== undefined) throw new Error(`${what}.${key} goes with a target that is the plugin's own program ({ "service": true })`)
      return { path: subpath(p.path, `${what}.path`), name: text(p.name, `${what}.name`, 60), target: to, bearer: p.bearer === undefined ? null : required(p.bearer, `${what}.bearer`), idleTimeout: idle }
    }
    if (p.bearer !== undefined) throw new Error(`${what}.bearer cannot go with the plugin's own program: it is told who asks ("attest"), and is given no token`)
    if (p.attest === undefined) throw new Error(`${what} sends requests to the plugin's own program: it needs "attest", the harness's word for who asks`)
    only(p.attest, `${what}.attest`, ['claims'])
    const claims = Array.isArray(p.attest.claims) ? p.attest.claims : null
    if (!claims || !claims.length || claims.length > CLAIMS.length || claims.some((c) => !CLAIMS.includes(c))) throw new Error(`${what}.attest.claims must list what the program is told of the person, among ${CLAIMS.join(', ')}`)
    if (new Set(claims).size !== claims.length) throw new Error(`${what}.attest.claims names a claim twice`)
    if (!Number.isInteger(p.maxBody) || p.maxBody < 1 || p.maxBody > MAX_BODY) throw new Error(`${what}.maxBody must be a whole number of bytes from 1 to ${MAX_BODY}: it is required with "attest"`)
    const own = { name: text(p.name, `${what}.name`, 60), target: to, bearer: null, idleTimeout: idle, attest: { claims: [...claims] }, maxBody: p.maxBody }
    // An address of the harness's own, /__harness/api/<id> or /__harness/setup/<id>: the plugin's own id and no other name.
    const harness = typeof p.at === 'string' ? HARNESS_AT.exec(p.at) : null
    if (!harness) for (const key of ['html', 'forms']) if (p[key] !== undefined) throw new Error(`${what}.${key} goes with an address of the harness's own: "at": /__harness/api/<the plugin's id> or /__harness/setup/<the plugin's id>`)
    if (harness) {
      const [, kind, named] = harness
      if (CORE_HARNESS[kind].has(named)) throw new Error(`${what}.at cannot be ${p.at}, an address of the harness itself`)
      if (id !== null && named !== id) throw new Error(`${what}.at is ${p.at}, which is not this plugin's: under /__harness it may only answer /__harness/api/${id} and /__harness/setup/${id}`)
      if (p.except !== undefined) throw new Error(`${what}.except goes with an address under /api/: nothing under /__harness is a person's dsh's`)
      if (ats.has(p.at)) throw new Error(`${what}.at is ${p.at}, which another entry already answers`)
      ats.add(p.at)
      const entry = { at: p.at, except: [], ...own }
      // Each is in the checked block only when written.
      if (p.html !== undefined) {
        if (p.html !== true) throw new Error(`${what}.html can only be true`)
        entry.html = true
      }
      if (p.forms !== undefined) {
        if (!entry.html) throw new Error(`${what}.forms goes with "html": true: where a form of the program's pages may post`)
        if (!Array.isArray(p.forms) || !p.forms.length || p.forms.length > 4) throw new Error(`${what}.forms must be a list of 1 to 4 addresses`)
        for (const origin of p.forms) {
          // The word "github": the GitHub this harness signs people in with, wherever the deployment says it is.
          if (origin === GITHUB_WORD) continue
          let parsed = null
          try { parsed = typeof origin === 'string' && FORM_ORIGIN.test(origin) ? new URL(origin) : null } catch { /* not an address */ }
          if (!parsed || parsed.origin !== origin) throw new Error(`${what}.forms must list https sites by their address alone, like https://github.com (no path, no "/" at the end, lowercase), or the word "github" for the GitHub of the harness`)
        }
        if (new Set(p.forms).size !== p.forms.length) throw new Error(`${what}.forms names an address twice`)
        entry.forms = [...p.forms]
      }
      return entry
    }
    if (p.at === undefined) {
      if (p.except !== undefined) throw new Error(`${what}.except goes with "at": what is left to the person's dsh`)
      return { path: subpath(p.path, `${what}.path`), ...own }
    }
    const name = typeof p.at === 'string' ? AT.exec(p.at)?.[1] : null
    if (!name) throw new Error(`${what}.at must be /api/ and the name of one of the plugin's own bundles, like /api/steel-browser${id === null ? '' : `, or /__harness/api/${id} or /__harness/setup/${id}`}`)
    if (CORE_API.has(name)) throw new Error(`${what}.at cannot be ${p.at}, an address of the harness itself`)
    if (bundles && !bundles.includes(name)) throw new Error(`${what}.at is ${p.at}, and ${name} is not one of the plugin's own bundles${bundles.length ? ` (${bundles.join(', ')})` : ''}`)
    if (ats.has(p.at)) throw new Error(`${what}.at is ${p.at}, which another entry already answers`)
    ats.add(p.at)
    const left = new Set()
    const except = items(p.except, `${what}.except`, 16).map((e) => {
      if (typeof e !== 'string' || e === '/' || !SUBPATH.test(e)) throw new Error(`${what}.except must list plain paths below ${p.at}, like /snapshot`)
      if (left.has(e)) throw new Error(`${what}.except names ${e} twice`)
      left.add(e)
      return e
    })
    return { at: p.at, except, ...own }
  })

  const files = items(raw.static, '"static"', 8).map((s, i) => {
    const what = `static ${i + 1}`
    only(s, what, ['path', 'name', 'dir', 'fallback', 'immutable'])
    if (typeof s.dir !== 'string' || !REL.test(s.dir)) throw new Error(`${what}.dir must be a folder inside the plugin, like web`)
    if (s.fallback !== undefined && (typeof s.fallback !== 'string' || !REL.test(s.fallback))) throw new Error(`${what}.fallback must be a file of that folder, like index.html`)
    const immutable = items(s.immutable, `${what}.immutable`, 8)
    if (immutable.some((p) => typeof p !== 'string' || !REL_PREFIX.test(p))) throw new Error(`${what}.immutable must list folders of that folder, each ending with /`)
    return { path: subpath(s.path, `${what}.path`), name: text(s.name, `${what}.name`, 60), dir: s.dir, fallback: s.fallback ?? null, immutable: [...immutable] }
  })

  // Addresses anyone may call, without sign-in: each one path under the mount, read by the gate within its limits.
  const open = items(raw.public, '"public"', 4).map((e, i) => {
    const what = `public ${i + 1}`
    only(e, what, ['path', 'methods', 'headers', 'maxBody', 'concurrent', 'bodyTimeout'])
    if (mount === null) throw new Error('"public" needs a "mount": the address its paths are under')
    if (!service) throw new Error('"public" sends what anyone may call to the plugin\'s own program, which the block does not declare ("service")')
    if (e.path === '/') throw new Error(`${what}.path must be a plain path below the mount, like /hook: not the mount itself`)
    const at = subpath(e.path, `${what}.path`)
    if (!Array.isArray(e.methods) || !e.methods.length || e.methods.some((m) => !PUBLIC_METHODS.includes(m)) || new Set(e.methods).size !== e.methods.length) throw new Error(`${what}.methods must list what may be asked, among ${PUBLIC_METHODS.join(' and ')}, each once`)
    const passed = items(e.headers, `${what}.headers`, 8)
    for (const name of passed) {
      if (typeof name !== 'string' || !HEADER_NAME.test(name)) throw new Error(`${what}.headers must list plain lowercase header names, like x-hub-signature-256`)
      if (neverPassed(name)) throw new Error(`${what}.headers cannot pass on ${name}: a public address is given no cookie, sign-in or header of the harness, and a few plain ones by itself`)
    }
    if (new Set(passed).size !== passed.length) throw new Error(`${what}.headers names a header twice`)
    if (!Number.isInteger(e.maxBody) || e.maxBody < 1 || e.maxBody > MAX_BODY) throw new Error(`${what}.maxBody must be a whole number of bytes from 1 to ${MAX_BODY}`)
    if (!Number.isInteger(e.concurrent) || e.concurrent < 1 || e.concurrent > PUBLIC.concurrent) throw new Error(`${what}.concurrent must be a whole number from 1 to ${PUBLIC.concurrent}: how many bodies are read at once`)
    if (!Number.isInteger(e.bodyTimeout) || e.bodyTimeout < 1 || e.bodyTimeout > PUBLIC.bodyTimeout) throw new Error(`${what}.bodyTimeout must be a whole number of seconds from 1 to ${PUBLIC.bodyTimeout}`)
    return { path: at, methods: [...e.methods], headers: [...passed], maxBody: e.maxBody, concurrent: e.concurrent, bodyTimeout: e.bodyTimeout }
  })

  // The block's own addresses under /__harness, which one of its switches may also refuse.
  const harnessAts = proxy.filter((p) => p.at?.startsWith('/__harness/')).map((p) => p.at)
  const seen = new Set()
  const switches = items(raw.switches, '"switches"', 8).map((s, i) => {
    const what = `switch ${i + 1}`
    only(s, what, ['id', 'name', 'routes', 'rows', 'does', 'doesNot'])
    if (typeof s.id !== 'string' || !ID.test(s.id)) throw new Error(`${what}.id must be lowercase letters, digits and dashes`)
    if (seen.has(s.id)) throw new Error(`"switches" has the id ${s.id} twice`)
    seen.add(s.id)
    const routes = items(s.routes, `${what}.routes`, 16)
    for (const r of routes) {
      if (typeof r !== 'string' || !ROUTE.test(r)) throw new Error(`${what}.routes must be plain addresses`)
      const own = (mount !== null && (r === mount || r.startsWith(`${mount}/`))) || harnessAts.some((at) => r === at || r.startsWith(`${at}/`))
      if (!own && !/^\/api\/[A-Za-z0-9]/.test(r)) throw new Error(`${what}.routes may only name ${mount === null ? '' : `the mount ${mount} and `}addresses under /api/, not ${r}`)
    }
    const rows = items(s.rows, `${what}.rows`, 16).map((r) => text(r, `a row of ${what}`, 60))
    return { id: s.id, name: text(s.name, `${what}.name`, 80), routes: [...routes], rows, ...(s.does === undefined ? {} : { does: text(s.does, `${what}.does`, 400) }), ...(s.doesNot === undefined ? {} : { doesNot: text(s.doesNot, `${what}.doesNot`, 400) }) }
  })

  if (mount === null && (proxy.some((p) => p.at === undefined) || files.length)) throw new Error('"proxy" and "static" need a "mount": the address they answer under')
  if (service && !proxy.some((p) => p.target.service) && !open.length && !service.door) throw new Error('"service" declares a program no "proxy" sends anything to: a proxy must name it ("target": { "service": true })')

  const keys = new Set()
  const links = items(raw.links, '"links"', 8).map((l, i) => {
    const what = `link ${i + 1}`
    only(l, what, ['key', 'target'])
    if (typeof l.key !== 'string' || !LINK_KEY.test(l.key)) throw new Error(`${what}.key must be a name like sparkConsole (letters and digits, a lowercase letter first)`)
    if (keys.has(l.key)) throw new Error(`"links" has the key ${l.key} twice`)
    keys.add(l.key)
    return { key: l.key, target: targetOf(l.target, `${what}.target`, { optional: true }) }
  })

  // The switch of an admin's browser to the plugin's own dsh: the gate's own page, cookie and bar.
  let view = null
  if (raw.view !== undefined) {
    const v = only(raw.view, '"view"', ['hours', 'link', 'says'])
    if (!agent) throw new Error('"view" shows the plugin\'s own dsh, which the block does not declare ("agent")')
    if (!Number.isInteger(v.hours) || v.hours < VIEW_HOURS.min || v.hours > VIEW_HOURS.max) throw new Error(`"view".hours must be a whole number of hours from ${VIEW_HOURS.min} to ${VIEW_HOURS.max}: for how long a browser stays on that dsh`)
    if (id !== null && (CORE_PAGES.has(id) || CORE_HARNESS.api.has(id))) throw new Error(`"view" would answer /__harness/${id} and /__harness/api/${id}, addresses of the harness itself: a plugin of that id has no view`)
    if (proxy.some((p) => typeof p.at === 'string' && p.at.startsWith('/__harness/api/'))) throw new Error('"view" answers /__harness/api/<the plugin\'s id> itself, with whether that dsh runs: no proxy may be "at" that address')
    view = { hours: v.hours, page: id === null ? null : `/__harness/${id}` }
    if (v.link !== undefined) {
      if (typeof v.link !== 'string' || !LINK_KEY.test(v.link)) throw new Error('"view".link must be a name like superagent (letters and digits, a lowercase letter first)')
      if (keys.has(v.link)) throw new Error(`"view".link is ${v.link}, which "links" already has`)
      view.link = v.link
    }
    if (v.says !== undefined) view.says = text(v.says, '"view".says', 400)
  }
  // Copies are added on the page of the "view", by an admin: without it there would never be one.
  if (agent?.copies && !view) throw new Error('"agent".copies needs a "view": an admin adds each copy on its page')
  let console_ = null
  if (raw.console !== undefined) {
    const c = only(raw.console, '"console"', ['kind', 'url', 'token', 'access'])
    if (!CONSOLE_KINDS.includes(c.kind)) throw new Error(`"console".kind must be ${CONSOLE_KINDS.map((k) => `"${k}"`).join(' or ')}: the consoles this harness can read`)
    const url = required(c.url, '"console".url')
    const token = c.token === undefined ? null : optional(c.token, '"console".token')
    let access = null
    if (c.access !== undefined) {
      only(c.access, '"console".access', ['id', 'secret'])
      access = { id: optional(c.access.id, '"console".access.id'), secret: optional(c.access.secret, '"console".access.secret') }
    }
    const named = [url.env, token?.env, access?.id.env, access?.secret.env].filter(Boolean)
    if (new Set(named).size !== named.length) throw new Error('"console" names a variable twice')
    console_ = { kind: c.kind, url, token, access }
  }
  if (mount === null && !links.length && !console_ && !ats.size && !agent) throw new Error('The vertex block asks for nothing: it needs a "mount", "links" or a "console"')

  // A block without a program reads as it always did: `service` is there only when declared, and so are `agent` and `view`.
  return { schema: SCHEMA, mount, audience: 'admins', requires, proxy, static: files, switches, links, console: console_, ...(service ? { service } : {}), ...(open.length ? { public: open } : {}), ...(agent ? { agent } : {}), ...(view ? { view } : {}) }
}

/** A service address a block or a variable may give: http or https, a host, nothing hidden in it. */
function serviceUrl(value) {
  if (typeof value !== 'string' || value.length > 400) return null
  let url
  try { url = new URL(value) } catch { return null }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password || url.search || url.hash) return null
  return url
}

/**
 * The `vertex` block of a plugin, from the package.json of its bundles:
 * `{block: null}` when none declares one, else `{block, hash, bundle}` with `spec` (checked) or
 * `error` (a sentence). One block per plugin. Its variables are checked against the manifest's own.
 */
export function readDeclared(manifest) {
  const found = []
  // The names of the plugin's own bundles, without their scope: what a proxy's "at" may be named after.
  const bundles = []
  for (const dir of manifest?.bundles ?? []) {
    let pkg
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch { continue }
    const name = isObject(pkg) && typeof pkg.name === 'string' ? pkg.name : path.basename(dir)
    bundles.push(name.replace(/^@[^/]+\//, ''))
    if (isObject(pkg) && Object.hasOwn(pkg, 'vertex')) found.push({ block: pkg.vertex, bundle: name })
  }
  if (!found.length) return { block: null }
  const { block, bundle } = found[0]
  const hash = blockHash(block)
  if (found.length > 1) return { block, hash, bundle, error: `more than one bundle declares a vertex block (${found.map((f) => f.bundle).join(', ')})` }
  try { return { block, hash, bundle, spec: validateBlock(block, { declaredEnv: [...(manifest.env?.admins ?? []), ...(manifest.env?.everyone ?? []), ...(manifest.env?.program ?? []), ...(manifest.secrets ?? [])], bundles, id: manifest.id }) } } catch (e) { return { block, hash, bundle, error: e.message } }
}

// A size as an admin reads it, exact: in KB when it is a whole number of them, in bytes otherwise.
const size = (bytes) => (bytes % 1_048_576 === 0 ? `${bytes / 1_048_576} MB` : bytes % 1024 === 0 ? `${bytes / 1024} KB` : `${bytes} bytes`)
// Names as a sentence lists them: "a", "a and b", "a, b and c".
const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const ONE = { admins: 'admin' }
const isHarnessAt = (p) => typeof p.at === 'string' && p.at.startsWith('/__harness/')

/** What a block asks for, in sentences an admin reads before approving it. */
export function describeBlock(spec) {
  const out = []
  // A mount that only holds public addresses is said by them alone, below.
  if (spec.mount !== null && (!spec.public?.length || spec.static.length || spec.proxy.some((p) => p.path !== undefined))) out.push(`Answers ${spec.mount} and what is below it, for admins only: everyone else gets "not found".`)
  else if (!spec.proxy.length && !spec.view) out.push('Answers no address of its own.')
  if (spec.requires.length) out.push(`Needs ${spec.requires.join(', ')} to be set.`)
  if (spec.service) {
    out.push(`Starts the plugin's own program ${spec.service.entry} as a process of its own, beside the harness and not inside it, as an unprivileged user. It is given ${spec.service.env.length ? spec.service.env.join(', ') : 'no variable'} and nothing else of the deployment. If it stops, the harness starts it again.`)
    // Said of every program: nothing here keeps one from the network.
    out.push('It can reach the network like the harness itself.')
    if (spec.service.data) out.push('Keeps its own files in a folder of the data volume that only it and the harness can open.')
    if (spec.service.data?.adopt) out.push(`Takes over the folder ${spec.service.data.adopt} of the harness's own data, which this plugin kept there until now.`)
    if (spec.service.memory !== undefined) out.push(`May use up to ${spec.service.memory} MB of memory.`)
    // What the program may ask the harness (gate/service-asks.mjs). Whether one of the plugin's own feature
    // switches is off may always be asked, and is not said: it tells the program nothing of anyone.
    const asks = spec.service.asks ?? {}
    if (asks.people) out.push('May read who the people of the harness are: login, GitHub number and role. No email, no token.')
    if (asks.audit) out.push('May write lines in the audit trail, each marked as written by this plugin.')
    if (asks.status) out.push('May raise a problem on the Status page, under its own name.')
    if (asks.dsh) out.push(`May call ${asks.dsh.paths.join(', ')} in the dsh of any admin, as the harness itself${asks.dsh.start ? ', and start that dsh when it is not running' : ''}: it can start agent runs there in that admin's name.`)
    if (spec.service.inbox) out.push(`Tells the harness what waits on each ${ONE[spec.audience]}, shown in their Inbox and notifications.`)
    if (spec.service.check) out.push('Adds one line of its own to the self-test.')
    const door = spec.service.door
    if (door) out.push(`Gives the dsh of each ${ONE[door.audience]}, and nobody else's, an address and a key (${door.env}_URL, ${door.env}_TOKEN) to reach the program: only ${listed(door.paths)}${door.paths.length > 1 ? ', and what is below them' : ' and what is below it'}, at most ${size(door.maxBody)}.`)
  }
  if (spec.agent?.copies) {
    // Several copies: said as what each copy is, so that nothing reads as one program where there may be many.
    const a = spec.agent, c = a.copies, one = c.noun ?? 'copy', last = a.port + c.max - 1
    out.push(`Has the harness run a dsh of the plugin's own, "${a.name}", as it runs a person's, in up to ${c.max} cop${c.max === 1 ? 'y' : 'ies'}: an admin adds each one under a name they choose (one per ${one}), and none runs until one is added. Each copy is a separate program, under a Linux user of its own (uid ${AGENT_COPY_UIDS.min} to ${AGENT_COPY_UIDS.max}), never root, nobody else's and no other copy's, on a port of its own of this machine only (${a.port}${last > a.port ? ` to ${last}` : ''}). The harness makes those accounts, starts those programs and stops them: no code of the plugin runs in the harness for them.`)
    out.push(`Each copy keeps its home and its sessions${a.folders.length ? `, and its own folder${a.folders.length > 1 ? 's' : ''} ${listed(a.folders.map((f) => f.name))},` : ''} in a folder of its own, named after it, inside the folder of the data volume named after the plugin: only that copy and the harness can open it, no other copy. Removing a copy stops it and keeps its folder.`)
    const own = a.bundles.filter((b) => b.dir).map((b) => b.dir), core = a.bundles.filter((b) => b.core).map((b) => b.core)
    out.push(`Loads in each of those dsh, and in nobody else's, ${[own.length ? `the plugin's own ${listed(own)}` : '', core.length ? `the harness's ${listed(core)}` : ''].filter(Boolean).join(', and ')}: code that runs there as that copy's user, with what that copy is given.`)
    out.push(`Each copy is given the model route as every dsh is, with requests that wait their turn with everyone's and are counted apart from any person's and from the other copies', its own name (VERTEX_AGENT_COPY), and ${a.env.length ? a.env.join(', ') : 'no variable'} of the deployment besides.`)
    out.push('Each can reach the network like the harness itself, and its agent runs commands as that copy\'s user.')
    if (a.on) out.push(`They run only while ${a.on.env} says on.`)
    if (a.admins) out.push('Each is told the logins of the admins, as they are when it starts.')
    if (a.key) out.push(`The harness makes a key per copy at each start, gives it to that copy as ${a.key.env}, and adds it as the header ${a.key.header} to the requests of an admin who looks at that copy, under ${listed(a.key.paths)}: nothing else on this machine is given it, no other copy either.`)
    out.push(`${a.boot === true ? 'Each copy starts with the harness.' : a.boot ? `A copy starts with the harness once ${a.boot} exists in its own folders, and when an admin opens it.` : 'A copy starts when an admin opens it.'} If one stops by itself, the harness starts it again.`)
  } else if (spec.agent) {
    const a = spec.agent
    out.push(`Has the harness run a dsh of the plugin's own, "${a.name}", as it runs a person's: under a Linux user of its own (uid ${AGENT_UID}), never root and nobody else's, on port ${a.port} of this machine only. The harness makes that account, starts that dsh and stops it: no code of the plugin runs in the harness for it.`)
    out.push(`Keeps its home and its sessions${a.folders.length ? `, and its own folder${a.folders.length > 1 ? 's' : ''} ${listed(a.folders.map((f) => f.name))},` : ''} in a folder of the data volume named after the plugin, which only it and the harness can open.`)
    const own = a.bundles.filter((b) => b.dir).map((b) => b.dir), core = a.bundles.filter((b) => b.core).map((b) => b.core)
    out.push(`Loads in that dsh, and in nobody else's, ${[own.length ? `the plugin's own ${listed(own)}` : '', core.length ? `the harness's ${listed(core)}` : ''].filter(Boolean).join(', and ')}: code that runs there as that user, with what that dsh is given.`)
    out.push(`That dsh is given the model route as every dsh is, with requests that wait their turn with everyone's and are counted apart from any person's, and ${a.env.length ? a.env.join(', ') : 'no variable'} of the deployment besides.`)
    out.push('It can reach the network like the harness itself, and its agent runs commands as that user.')
    if (a.on) out.push(`It runs only while ${a.on.env} says on.`)
    if (a.admins) out.push('It is told the logins of the admins, as they are when it starts.')
    if (a.key) out.push(`The harness makes a key at each start, gives it to that dsh as ${a.key.env}, and adds it as the header ${a.key.header} to the requests of an admin who looks at that dsh, under ${listed(a.key.paths)}: nothing else on this machine is given it.`)
    out.push(`${a.boot === true ? 'It starts with the harness.' : a.boot ? `It starts with the harness once ${a.boot} exists in its folders, and when an admin opens it.` : 'It starts when an admin opens it.'} If it stops by itself, the harness starts it again.`)
  }
  if (spec.view && spec.agent?.copies) {
    const v = spec.view, at = v.page ?? '/__harness/<the plugin\'s id>', api = at.replace('/__harness/', '/__harness/api/')
    out.push(`Lets an admin, and nobody else, add and remove copies and switch a browser to one of them, from a page of the harness's own at ${at} (with ${at}/<a copy's name>/open and /leave): for ${v.hours} hour${v.hours === 1 ? '' : 's'}, or until they go back, what that browser opens here is that copy's dsh and not their own, live connections included, with a bar that names the copy and leads back.`)
    out.push(`The cookie ${VIEW_COOKIE} keeps that choice, and never reaches a dsh. Each opening, each copy added and each copy removed is written in the audit trail.`)
    out.push(`Answers ${api} itself, for admins only, with the copies and whether each runs, and takes there the adding and the removing of a copy.`)
    if (v.link) out.push(`Gives the apps of admins, and nobody else's, the address of that page, as "${v.link}".`)
  } else if (spec.view) {
    const v = spec.view, at = v.page ?? '/__harness/<the plugin\'s id>'
    out.push(`Lets an admin, and nobody else, switch a browser to that dsh, from a page of the harness's own at ${at} (with ${at}/open and ${at}/leave): for ${v.hours} hour${v.hours === 1 ? '' : 's'}, or until they go back, what that browser opens here is that dsh and not their own, live connections included, with a bar to go back.`)
    out.push(`The cookie ${VIEW_COOKIE} keeps that choice, and never reaches a dsh. Each opening is written in the audit trail.`)
    out.push(`Answers ${at.replace('/__harness/', '/__harness/api/')} itself, for admins only, with whether that dsh runs.`)
    if (v.link) out.push(`Gives the apps of admins, and nobody else's, the address of that page, as "${v.link}".`)
  }
  for (const p of spec.proxy) {
    if (p.target.service) {
      if (isHarnessAt(p)) {
        const sent = `with the harness's word for who asks (${p.attest.claims.join(', ')}), signed per request. No cookie or sign-in reaches it. A write must come from the harness's own pages and is at most ${size(p.maxBody)}.`
        const sites = (p.forms ?? []).map((origin) => (origin === GITHUB_WORD ? 'the GitHub of this harness' : origin.slice('https://'.length)))
        out.push(p.html
          ? `Answers ${p.at}/... itself, for ${spec.audience} only, with pages of its own that run no script and may post a form to ${sites.length ? `${listed(sites)} only` : 'the harness only'}. It sends these requests to that program ${sent}${sites.length ? ` An answer may send the browser on to ${listed(sites)}.` : ''}`
          : `Answers ${p.at}/... itself, for ${spec.audience} only, and sends it to that program ${sent}`)
        continue
      }
      const told = `to that program with the harness's word for who asks (${p.attest.claims.join(', ')}), signed per request. No cookie or sign-in reaches it. A write must come from the harness's own pages and is at most ${size(p.maxBody)}.`
      out.push(p.at
        ? `Answers ${p.at}/... itself, for ${spec.audience} only, in place of each person's dsh${p.except.length ? `, except ${p.except.map((e) => `${p.at}${e}`).join(', ')}` : ''}, and sends it ${told}`
        : `Sends ${spec.mount}${p.path === '/' ? '' : p.path}/... ${told}`)
      continue
    }
    const where = `${spec.mount}${p.path === '/' ? '' : p.path}/`
    out.push(`Sends ${where}... to ${p.name}, at ${p.target.env ? `the address in ${p.target.env}` : p.target.url}${p.bearer ? `, with ${p.bearer.env} added as its token (the browser never sees it)` : ''}; ${p.idleTimeout ? `gives up after ${p.idleTimeout} s without a byte` : 'never gives up on a quiet answer'}.`)
  }
  for (const e of spec.public ?? []) out.push(`Answers ${listed(e.methods)} ${spec.mount}${e.path} for anyone, without sign-in: at most ${size(e.maxBody)}, ${e.concurrent} at once. It passes on ${e.headers.length ? `the header${e.headers.length === 1 ? '' : 's'} ${listed(e.headers)}` : 'no header but the content type'}, and tells the program nobody is signed in.`)
  for (const s of spec.static) out.push(`Serves the files of the plugin's own ${s.dir}/ folder under ${spec.mount}${s.path === '/' ? '/' : `${s.path}/`}.`)
  for (const s of spec.switches) out.push(`Feature switch "${s.name}" (${s.id}): off, it refuses ${s.routes.join(', ') || 'nothing'}${s.rows.length ? ` and hides ${s.rows.join(', ')} in the sidebar` : ''}.`)
  for (const l of spec.links) out.push(`Gives the apps of admins, and nobody else's, ${l.target.env ? `the address in ${l.target.env}${l.target.optional ? ', when it is set,' : ''}` : l.target.url} to open themselves, as "${l.key}".`)
  if (spec.console) {
    const c = spec.console
    out.push(`Has the harness itself read the Spark Console, at the address in ${c.url.env}: what each model server serves, for the scheduler, the model picker and the test set (everyone's requests are placed by it), and a self-test check.`)
    out.push(c.token
      ? `Sends it ${c.token.env} as its token when that is set (no browser sees it): with it the test set may roll back a model update that scores worse, stop that model and load its recipe again.`
      : 'Sends it no token: the harness reads the console and changes nothing there.')
    if (c.access) out.push(`Sends it ${c.access.id.env} and ${c.access.secret.env} with each request when both are set, as a Cloudflare Access service token.`)
  }
  return out
}

/**
 * Whether a block runs: `{active: true}`, or `{active: false, code, why}` with `code` one of
 * 'approval' (never approved), 'changed' (approved as another block) and 'env'.
 */
export function declaredState({ spec, hash, env = process.env, approvedHash = null }) {
  if (approvedHash !== hash) {
    return approvedHash
      ? { active: false, code: 'changed', why: 'Its part in the harness changed since an admin approved it: it is off until an admin approves it again.' }
      : { active: false, code: 'approval', why: 'Its part in the harness waits for an admin to approve it: it is off until then.' }
  }
  const missing = spec.requires.filter((n) => !env[n])
  if (missing.length) return { active: false, code: 'env', why: `Its part in the harness is off: ${missing.join(', ')} ${missing.length > 1 ? 'are' : 'is'} not set.` }
  for (const p of spec.proxy) if (p.target.env && !serviceUrl(env[p.target.env])) return { active: false, code: 'env', why: `Its part in the harness is off: ${p.target.env} is not a plain http or https address.` }
  return { active: true }
}

/** A path handed to a service: nothing in it climbs, however it is encoded. */
function climbs(rest) {
  let seen = rest
  for (let i = 0; i < 4; i++) {
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(seen)) return true
    if (seen.split(/[\\/]/).some((part) => part === '..' || part === '.')) return true
    let next
    try { next = decodeURIComponent(seen) } catch { return true }
    if (next === seen) return false
    seen = next
  }
  return true
}

const under = (root, file) => file === root || file.startsWith(root + path.sep)

/**
 * The gate part of one plugin, carried out from its checked block. `approved()` is the hash an
 * admin approved for it, as it is now (gate/plugin-store.mjs): an approval applies at once.
 * `stripped(name)`: the gate's own test for a header a browser may not pass on (its list, with what
 * the loaded plugins add); the harness's `x-harness-` headers never reach a service either way.
 * `handle(req, res, {user, access, origin})` answers what is under the mount, or "at" an address of
 * a proxy, and returns true, or returns false for any other address. `harness(req, res, {access, url,
 * me, origin})` does the same for the block's addresses under /__harness, and `open(req, res)` for
 * its public ones, before any sign-in. `links(me)`, `console()`,
 * `serving` and `checks` are what the block's "links", "console" and "service" give
 * (gate/plugins.mjs asks them as it asks a module's).
 *
 * `services`: the supervisor of the plugins' programs (gate/services.mjs), for a block that declares
 * a "service"; `boot`: the name of this start of the gate, said in each word it signs. `sync()`
 * starts the program when the block runs and stops it when it does not: asked at the start, after
 * an approval or a withdrawal, and with each request; `stop()` ends it. `core`: what the gate has
 * that such a program may ask for (gate/service-asks.mjs: users, audit, status, switches, dsh), each
 * given only for what the block's "asks" lists. `doors`: the one loopback listener of the plugins' doors
 * (gate/service-doors.mjs), for a block that declares a "door". `attention(login)`, `doorEnv(user)` and
 * `doorRevoke(user)` are what "inbox" and "door" give, and the block's own check is among `checks`.
 *
 * `agents`: the supervisor of the plugins' own dsh (gate/agent.mjs), for a block that declares an
 * "agent". `copies`: where the copies an admin added are kept, for an "agent" with "copies"
 * (gate/plugin-store.mjs: `list(id)`, `add(id, key, by, {max, port, taken})`, `remove(id, key, by)`).
 */
export function createDeclaredGate({ manifest, spec, hash, env = process.env, approved = () => null, stripped = () => false, log = () => {}, now = Date.now, fetchImpl = undefined, services = null, boot = '', core = null, doors = null, asked: limits = ASKED, agents = null, copies = null, pages = null, secure = true, origin: ownOrigin = null }) {
  const mount = spec.mount
  const pluginDir = path.resolve(manifest.dir)
  // The addresses answered in place of each person's dsh, each with what it leaves to it.
  const own = spec.proxy.filter((e) => e.at !== undefined && !isHarnessAt(e))
  // The addresses of the harness's own that the program answers, and the ones anyone may call.
  const ours = spec.proxy.filter(isHarnessAt)
  const open = spec.public ?? []
  // How many bodies each public address is reading now.
  const reading = new Map(open.map((e) => [e, 0]))
  // The plugin's own switch: the feature switch named after it, among its own (plugin.json's and the block's).
  const ownSwitch = [...(manifest.switches ?? []), ...spec.switches].find((sw) => sw.id === manifest.id) ?? null
  /**
   * The switch that turns this off, or null: one whose routes cover `pathname` (gate/switches.mjs,
   * as for any address of the gate), or the plugin's own switch, whatever its routes.
   */
  function switchedOff(pathname = null) {
    const switches = core?.switches
    if (!switches) return null
    const by = pathname !== null && typeof switches.blocked === 'function' ? switches.blocked(pathname) : null
    if (by) return by
    return ownSwitch && switches.isOff(ownSwitch.id) ? ownSwitch : null
  }
  // The longest path first, so /api is asked before /.
  const entries = [...spec.proxy.filter((e) => e.path !== undefined).map((e) => ({ kind: 'proxy', ...e })), ...spec.static.map((e) => ({ kind: 'static', ...e }))].sort((a, b) => b.path.length - a.path.length)
  const state = () => declaredState({ spec, hash, env, approvedHash: approved() })

  const send = (res, status, body, type = 'application/json', more = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...more })
    res.end(type === 'application/json' ? JSON.stringify(body) : body)
    return true
  }

  /**
   * The answer of a service, passed on as it comes: its headers but the connection's own and its
   * cookies, its body piece by piece. `seconds`: without a byte for that long, given up on (0: never).
   * `refused(answer)`: a sentence when the answer is the service turning the harness itself away, or
   * null. `down(error)`: true when it answered the browser itself for a service that is not there.
   * `dress(answer, headers)`: what the gate itself says of the answer, set on its headers. `say(status,
   * body)`: how the gate's own sentence about a service that failed is answered (as JSON, unless told).
   */
  function passBack(up, res, entry, { seconds, refused = () => null, down = () => false, dress = null, say = (status, body) => send(res, status, body) }) {
    let idle = false
    if (seconds) up.setTimeout(seconds * 1000, () => { idle = true; up.destroy(new Error(`no byte for ${seconds} s`)) })
    up.on('error', (e) => {
      if (res.headersSent) return void res.destroy()
      if (idle) return void say(504, { error: `${entry.name} did not answer for ${seconds} s.` })
      if (down(e)) return
      say(502, { error: `${entry.name} is unreachable: ${e.message}` })
    })
    up.on('response', (answer) => {
      const why = refused(answer)
      if (why) {
        answer.resume()
        return void say(502, { error: why })
      }
      const out = {}
      for (const [k, v] of Object.entries(answer.headers)) if (!KEEP_OUT.has(k)) out[k] = v
      dress?.(answer, out)
      res.writeHead(answer.statusCode, out)
      answer.on('error', () => res.destroy())
      answer.pipe(res)
    })
    // The browser went away: the service is not left working for nobody.
    res.on('close', () => { if (!res.writableEnded) up.destroy() })
  }

  function proxy(req, res, url, entry, sub) {
    const rest = (entry.path === '/' ? sub : sub.slice(entry.path.length)) || '/'
    if (climbs(rest)) return send(res, 400, { error: 'Bad path' })
    const base = serviceUrl(entry.target.env ? env[entry.target.env] : entry.target.url)
    if (!base) return send(res, 404, { error: 'not found' })
    const headers = {}
    for (const [k, v] of Object.entries(req.headers)) if (!DROP.has(k) && !k.startsWith('x-harness-') && !stripped(k)) headers[k] = v
    if (entry.bearer) headers.authorization = `Bearer ${env[entry.bearer.env]}`
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const seconds = entry.idleTimeout
    // No agent: one connection per request, never one that sat idle in a pool. Node sets no timeout of
    // its own on it, so a service that thinks for a long time is waited for as long as `idleTimeout` says.
    const up = (base.protocol === 'https:' ? https : http).request({
      protocol: base.protocol, hostname: base.hostname.replace(/^\[|\]$/g, ''), port: base.port || undefined,
      method: req.method, path: `${base.pathname.replace(/\/+$/, '')}${rest}${url.search}`, headers, agent: false,
    })
    passBack(up, res, entry, { seconds, refused: (answer) => (answer.statusCode === 401 && entry.bearer ? `${entry.name} refused the harness token (${entry.bearer.env}).` : null) })
    if (hasBody) { req.on('error', () => up.destroy()); req.pipe(up) } else up.end()
    return true
  }

  /**
   * The body of a write, whole, or null once it is past `limit` bytes (said or sent). Past the
   * limit nothing more is read, and the request is left as it is: ending it here would end the
   * connection before the answer that says why.
   */
  function bodyOf(req, limit) {
    const said = Number(req.headers['content-length'])
    if (Number.isFinite(said) && said > limit) return Promise.resolve(null)
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      const over = () => { req.off('data', more); req.off('end', whole); req.pause(); resolve(null) }
      const more = (chunk) => { size += chunk.length; if (size > limit) over(); else chunks.push(chunk) }
      const whole = () => resolve(Buffer.concat(chunks))
      req.on('data', more)
      req.once('end', whole)
      req.once('error', reject)
      req.once('aborted', () => reject(new Error('the request ended before its body')))
    })
  }

  /**
   * A request for the plugin's own program, `rest` being its path there. The program is told who
   * asks by the gate and by nothing the browser sent: of the request's headers it gets a short list
   * (SERVICE_HEADERS), and the gate's signed word (kit/attest.js). In this order: a write must come
   * from the harness's own pages, or be a form posted from one of the program's own (403), carry at most `maxBody` (413), and the program must be
   * there (503, to try again). The caller has checked who asks.
   */
  async function toService(req, res, url, entry, rest, { user, access, origin }, own = {}) {
    if (climbs(rest)) return send(res, 400, { error: 'Bad path' })
    const write = req.method !== 'GET' && req.method !== 'HEAD'
    // A form of one of the program's own pages ("html") cannot set a header, and its page runs no script:
    // it is taken when the browser itself says it was posted from the harness's own address (Origin, which
    // no page sets, and Sec-Fetch-Site where the browser sends it). Another site's form names another origin.
    const form = write && entry.html === true && req.method === 'POST' && Boolean(origin) && req.headers.origin === origin
      && /^(?:application\/x-www-form-urlencoded|multipart\/form-data)(?:\s*;|$)/i.test(String(req.headers['content-type'] ?? ''))
      && (req.headers['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'same-origin')
    if (write && !form && ((origin && req.headers.origin !== origin) || req.headers['x-harness'] !== '1')) return send(res, 403, { error: 'Cross-site request refused.' })
    // The word is about a person the harness knows by their GitHub number: without one it says nothing.
    if (user.id === null || user.id === undefined || user.id === '') return send(res, 403, { error: 'The harness does not know your GitHub account yet: sign in again.' })
    let body = null
    if (write) {
      body = await bodyOf(req, entry.maxBody)
      // The rest of a body that is too large is not read: the connection ends with the answer.
      if (body === null) return send(res, 413, { error: `${entry.name} takes at most ${size(entry.maxBody)} per request.` }, 'application/json', { connection: 'close' })
    }
    const headers = {}
    for (const name of SERVICE_HEADERS) if (req.headers[name] !== undefined) headers[name] = req.headers[name]
    const said = { sub: String(user.id) }
    for (const claim of entry.attest.claims) {
      if (claim === 'accessEmail') { if (access?.verifiedEmail && access.email) said.accessEmail = access.email } else said[claim] = user[claim] ?? null
    }
    return forward(res, entry, { method: req.method, target: `${rest}${url.search}`, headers, body, said, ...own })
  }

  /**
   * One request sent to the plugin's own program, and its answer passed back: `said` is who is behind
   * it (kit/attest.js: a person's `sub` and claims, or a `via`), signed with the request's method,
   * path and body. `headers`: what of the request reaches the program, beside the word. Without a
   * program to send it to, `away()` answers (503 and "try again", unless told otherwise).
   */
  function forward(res, entry, { method, target, headers = {}, body = null, said, seconds = entry.idleTimeout, refused = () => null, dress = null, say = undefined, away = () => send(res, 503, { error: `${entry.name} is starting: try again in a few seconds.` }, 'application/json', { 'retry-after': '5' }) }) {
    sync()
    const at = services?.endpoint(manifest.id) ?? null
    if (!at) return away()
    const sent = { ...headers }
    delete sent['content-length']
    if (body !== null) sent['content-length'] = String(body.length)
    sent[ATTEST_HEADER] = signAttest(at.key, { iss: ISSUER, aud: manifest.id, ...said, iat: Math.floor(now() / 1000), jti: newJti(), m: method, p: target, b: bodyHash(body ?? ''), boot })
    const up = http.request({ socketPath: at.socketPath, method, path: target, headers: sent, agent: false })
    passBack(up, res, entry, {
      seconds, dress, ...(say ? { say } : {}),
      // A program that does not believe the gate's word has another key than this start's: not the browser's fault, nor its sign-in's.
      refused: (answer) => (answer.statusCode === 401 ? `${entry.name} refused the harness's word for who asks.` : refused(answer)),
      // Its socket is not there yet, or nothing listens on it: the program is starting, or starting again.
      down: (e) => (e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? away() : false),
    })
    up.end(body ?? undefined)
    return true
  }

  // What a page of the program may do, said by the harness on each answer of an "html" address: no script,
  // nothing loaded but its own styles and images, a form posted to the harness or to the sites the block lists.
  // The sites of "forms" as addresses: the word "github" is the GitHub the harness tells its programs of
  // (services.facts, checked there: no user, password, query or fragment), and nothing when it tells none.
  const formSites = (entry) => (entry.forms ?? []).flatMap((o) => {
    if (o !== GITHUB_WORD) return [o]
    let at = null
    try { at = new URL(services?.facts?.().VERTEX_GITHUB_URL ?? '') } catch { /* not told */ }
    return at && (at.protocol === 'https:' || at.protocol === 'http:') ? [at.origin] : []
  })
  const pageRule = (entry) => `default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; form-action 'self'${formSites(entry).map((o) => ` ${o}`).join('')}; frame-ancestors 'none'; base-uri 'none'`
  // Any other answer on an address of the harness is data: were a browser to open it, nothing in it runs.
  const DATA_RULE = "default-src 'none'; frame-ancestors 'none'; sandbox"

  /** Whether a redirect the program answered may be passed on: back to the block's own addresses (or the app itself), or to a site its "forms" list. */
  function mayLead(entry, location) {
    if (typeof location !== 'string' || !location || location.length > 2000) return false
    if (location.startsWith('/')) {
      if (location.startsWith('//')) return false
      const plain = plainPath(location.split(/[?#]/)[0])
      return plain !== null && (plain === '/' || ours.some((e) => plain === e.at || plain.startsWith(`${e.at}/`)))
    }
    let to
    try { to = new URL(location) } catch { return false }
    // https, but for the harness's own GitHub, which is where its deployment says it is.
    const sites = formSites(entry)
    return !to.username && !to.password && sites.includes(to.origin) && (to.protocol === 'https:' || !(entry.forms ?? []).includes(to.origin))
  }

  /**
   * What holds for every answer of the program on an address of the harness itself, where a page is the
   * harness's own page: `refused` and `dress` for passBack. A page only from an entry that says "html"
   * (and then text/html alone), under the harness's own rule for it; a redirect only where `mayLead`
   * says; and whatever the program said of its content's policy is the harness's to say.
   */
  function onOurAddress(entry) {
    const name = entry.name
    return {
      refused(answer) {
        const type = mediaType(answer.headers['content-type'])
        if (PAGE_TYPE.test(type) && !(entry.html && type === 'text/html')) return `${name} answered a page (${type}), which its part in the harness does not let it answer here.`
        if (answer.statusCode >= 300 && answer.statusCode < 400 && answer.headers.location !== undefined && !mayLead(entry, answer.headers.location)) return `${name} answered a redirect to an address its part in the harness does not list.`
        return null
      },
      dress(answer, out) {
        for (const key of Object.keys(out)) if (OURS.has(key)) delete out[key]
        out['x-content-type-options'] = 'nosniff'
        out['content-security-policy'] = entry.html ? pageRule(entry) : DATA_RULE
        // Without a type a browser guesses one: an answer that says none is bytes.
        if (!mediaType(out['content-type']) && answer.statusCode !== 204 && answer.statusCode !== 304) out['content-type'] = 'application/octet-stream'
      },
    }
  }

  /**
   * The body of a request anyone may send, read within `limit` bytes and `ms`: the exact bytes, or
   * 'large', 'late' or 'cut' (its sender went away). Never throws.
   */
  function bodyWithin(req, limit, ms) {
    return new Promise((resolve) => {
      const chunks = []
      let size = 0
      let done = false
      const finish = (value) => {
        if (done) return
        done = true
        clearTimeout(timer)
        req.off('data', more)
        resolve(value)
      }
      const more = (chunk) => { size += chunk.length; if (size > limit) finish('large'); else chunks.push(chunk) }
      const timer = setTimeout(() => finish('late'), ms)
      req.on('data', more)
      req.once('end', () => finish(Buffer.concat(chunks)))
      req.once('error', () => finish('cut'))
      req.once('close', () => finish('cut'))
    })
  }

  /**
   * A request to one of the block's public addresses: anyone's, without sign-in. The gate reads the
   * body itself, within the entry's limits, and sends the program the exact bytes with a word that
   * says nobody is signed in. Whatever it does not pass on is answered as though nothing were there
   * (404), and a body that is too slow is dropped with no answer.
   */
  async function toPublic(req, res, url, entry) {
    const gone = (more = {}) => send(res, 404, { error: 'not found' }, 'application/json', more)
    if (!state().active) { sync(); return gone() }
    if (!entry.methods.includes(req.method) || switchedOff(url.pathname)) return gone()
    const said = Number(req.headers['content-length'])
    if ((Number.isFinite(said) && said > entry.maxBody) || reading.get(entry) >= entry.concurrent) return gone({ connection: 'close' })
    reading.set(entry, reading.get(entry) + 1)
    let body
    try { body = await bodyWithin(req, entry.maxBody, entry.bodyTimeout * 1000) } finally { reading.set(entry, reading.get(entry) - 1) }
    if (body === 'cut') return true
    if (body === 'late') { req.destroy(); return true }
    if (body === 'large') return gone({ connection: 'close' })
    const headers = {}
    for (const name of ['accept', 'content-type']) if (req.headers[name] !== undefined) headers[name] = req.headers[name]
    for (const name of entry.headers) if (req.headers[name] !== undefined && !neverPassed(name) && !stripped(name)) headers[name] = req.headers[name]
    const mine = onOurAddress({ name: spec.service.name })
    return forward(res, { name: spec.service.name, idleTimeout: DEFAULT_IDLE }, {
      method: req.method, target: `${entry.path}${url.search}`, headers, body, said: { via: 'public' },
      // No redirect from an address nobody signed in at, and nothing said of why the program did not answer.
      refused: (answer) => (answer.statusCode >= 300 && answer.statusCode < 400 && answer.headers.location !== undefined ? 'a redirect' : mine.refused(answer)),
      dress: mine.dress, away: () => gone(),
      say: (status, why) => { log(`declared gate ${manifest.id}: ${req.method} ${mount}${entry.path} was not answered (${status}): ${why?.error ?? ''}`); gone() },
    })
  }

  /**
   * One question of the gate itself to the program: a GET of `target`, with a word that says the gate
   * asks and names nobody. `{status, json}` (json: null when the answer is none), or throws: no program
   * runs, it took longer than the gate waits, or it answered more than the gate reads.
   */
  function ask(target) {
    sync()
    const at = services?.endpoint(manifest.id) ?? null
    if (!at) return Promise.reject(Object.assign(new Error('its program is not running'), { away: true }))
    return new Promise((resolve, reject) => {
      const headers = { accept: 'application/json', [ATTEST_HEADER]: signAttest(at.key, { iss: ISSUER, aud: manifest.id, via: 'gate', iat: Math.floor(now() / 1000), jti: newJti(), m: 'GET', p: target, b: bodyHash(''), boot }) }
      const up = http.request({ socketPath: at.socketPath, method: 'GET', path: target, headers, agent: false })
      // One limit for the whole answer, not for each byte of it.
      // The first reason is the one told: a request given up on also ends with an error of its own.
      // Its socket is not there yet, or nothing listens on it: the program is starting, or starting again.
      const fail = (e) => { clearTimeout(late); if (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') e.away = true; reject(e); up.destroy() }
      const late = setTimeout(() => fail(Object.assign(new Error(`no answer in ${limits.ms >= 1000 ? `${Math.round(limits.ms / 1000)} s` : `${limits.ms} ms`}`), { late: true })), limits.ms)
      up.on('error', fail)
      up.on('response', (answer) => {
        const chunks = []
        let got = 0
        answer.on('data', (chunk) => { got += chunk.length; if (got > limits.bytes) fail(new Error(`an answer of more than ${size(limits.bytes)}`)); else chunks.push(chunk) })
        answer.on('error', fail)
        answer.on('end', () => {
          clearTimeout(late)
          let json = null
          try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* not JSON */ }
          resolve({ status: answer.statusCode, json })
        })
      })
      up.end()
    })
  }

  // A line of the Inbox as the program gave it, checked: the fields a plugin's module gives (id, kind,
  // title, message, href, revision, updatedAt) and no other, each within its length, or null. Nothing
  // that makes the Inbox act (a chat to open, a message to send to an agent) is taken from a program.
  // eslint-disable-next-line no-control-regex
  const line = (value, max) => (typeof value === 'string' && value.trim() && value.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value) ? value.trim() : null)
  function rowOf(raw) {
    if (!isObject(raw)) return null
    const id = line(raw.id, 200), title = line(raw.title, 200)
    if (!id || !title) return null
    const row = { id: id.startsWith(`${manifest.id}:`) ? id : `${manifest.id}:${id}`.slice(0, 200), kind: line(raw.kind, 40) ?? manifest.id, title, message: line(raw.message, 500) ?? '' }
    if (raw.href !== undefined && raw.href !== null) {
      // Where the row leads: a page of the harness, or an https address.
      let ok = false
      if (typeof raw.href === 'string' && raw.href.length <= 2000) {
        if (raw.href.startsWith('/')) ok = !raw.href.startsWith('//') && plainPath(raw.href.split(/[?#]/)[0]) !== null
        else { try { const to = new URL(raw.href); ok = to.protocol === 'https:' && !to.username && !to.password } catch { /* no address */ } }
      }
      if (!ok) return null
      row.href = raw.href
    }
    const revision = typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? String(raw.revision) : line(raw.revision, 100)
    if (revision) row.revision = revision
    const at = typeof raw.updatedAt === 'string' && raw.updatedAt.length <= 40 ? Date.parse(raw.updatedAt) : NaN
    row.updatedAt = Number.isFinite(at) ? new Date(at).toISOString() : null
    return row
  }

  // What waits on each person, as last asked: login -> {at, rows} or {pending}.
  const waiting = new Map()
  // Why the program could not be asked, the last time: said once in the log, not at every look.
  let inboxFault = null
  /**
   * What the program says waits on this person, for the Inbox and the notifications: checked rows,
   * at most `limits.rows`. Asked of the program at most once every `limits.cacheMs` per person, and
   * only for a person of the block's audience. Whatever goes wrong gives no row, and is logged once.
   */
  async function attention(login) {
    const inbox = spec.service?.inbox
    if (!inbox || !state().active || switchedOff()) return []
    const user = typeof login === 'string' ? core?.users?.getUser(login) : null
    if (!user || typeof user.login !== 'string' || user.role !== 'admin') return []
    const kept = waiting.get(user.login)
    if (kept?.pending) return kept.pending
    if (kept && now() - kept.at < limits.cacheMs) return kept.rows
    const pending = (async () => {
      let rows = []
      try {
        const out = await ask(`${inbox.path}?login=${encodeURIComponent(user.login)}${user.id === null || user.id === undefined ? '' : `&id=${encodeURIComponent(String(user.id))}`}`)
        if (out.status !== 200 || !isObject(out.json) || !Array.isArray(out.json.rows)) throw new Error(`an answer the harness cannot read (HTTP ${out.status})`)
        rows = out.json.rows.slice(0, limits.rows).map(rowOf).filter(Boolean)
        inboxFault = null
      } catch (e) {
        if (!e.away && inboxFault !== e.message) log(`declared gate ${manifest.id}: what waits on people was not read: ${e.message}`)
        if (!e.away) inboxFault = e.message
      }
      // A failure is kept as long as an answer: a program that does not answer is not asked at every look.
      waiting.set(user.login, { at: now(), rows })
      if (waiting.size > 500) waiting.delete(waiting.keys().next().value)
      return rows
    })()
    waiting.set(user.login, { pending })
    return pending
  }

  /** The self-test line the program says of itself: `{state, says, todo?}` as it answers `check.path`, checked. */
  function ownCheck() {
    const { name, path: target } = spec.service.check
    const todo = `Read the harness's log, the lines that start with "service ${manifest.id}:".`
    return {
      id: `${manifest.id}-check`, name,
      run: async () => {
        const st = state()
        if (!st.active) return { state: 'off', says: st.why }
        const off = switchedOff()
        if (off) return { state: 'off', says: refusal(off) }
        let out
        try { out = await ask(target) } catch (e) {
          if (e.away) return { state: 'warn', says: `${name} could not be asked: the plugin's own program is not running, or is still starting.`, todo }
          return { state: 'fail', says: `${name} did not say how it is (${e.message}).`, todo }
        }
        const says = isObject(out.json) ? line(out.json.says, 600) : null
        if (out.status !== 200 || !says || !['ok', 'warn', 'fail', 'off'].includes(out.json.state)) return { state: 'fail', says: `${name} answered something the harness cannot read as a self-test line (HTTP ${out.status}).`, todo }
        const more = line(out.json.todo, 600)
        return { state: out.json.state, says, ...(more ? { todo: more } : {}) }
      },
      failed: () => ({ todo }),
    }
  }

  // The door: the key of each dsh that was given one, by the login of its person. Kept by the gate, so
  // a program that starts again finds every dsh still known.
  const door = spec.service?.door ?? null
  const keys = new Map()
  const KEY = /^[a-f0-9]{64}$/
  /** Whose dsh holds the key in this header, or null. Every key is compared, so the time taken says nothing of which was close. */
  function holderOf(header) {
    const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : ''
    if (!KEY.test(given)) return null
    const bytes = Buffer.from(given)
    let found = null
    for (const [login, key] of keys) if (crypto.timingSafeEqual(bytes, Buffer.from(key))) found = login
    return found
  }
  /**
   * A request that came through the door, `rest` being its path behind /<id>. In this order: a path
   * the block lists (404), the key of a dsh of the audience (401), GET or POST (405), not switched off
   * (503), at most `maxBody` (413); then it goes to the program with a word that says whose dsh asks.
   */
  async function throughDoor(req, res, { rest, search }) {
    const reply = (status, body, more = {}) => send(res, status, body, 'application/json', more)
    if (!door || !state().active) return reply(404, { error: 'not found' })
    // As written and plain: nothing encoded, nothing that climbs, and on a segment boundary of a listed path.
    if (plainPath(rest) !== rest || !underAny(rest, door.paths)) return reply(404, { error: 'not found' })
    const login = holderOf(req.headers.authorization)
    const user = login ? core?.users?.getUser(login) : null
    if (!user || user.login !== login || user.role !== 'admin' || user.id === null || user.id === undefined) {
      // A key whose person is no longer of the audience opens nothing any more.
      if (login) keys.delete(login)
      return reply(401, { error: 'This key is not one the harness gave.' })
    }
    if (req.method !== 'GET' && req.method !== 'POST') return reply(405, { error: 'Use GET or POST.' })
    const off = switchedOff()
    if (off) return reply(503, { error: refusal(off) })
    let body = null
    if (req.method === 'POST') {
      body = await bodyOf(req, door.maxBody)
      if (body === null) return reply(413, { error: `${spec.service.name} takes at most ${size(door.maxBody)} per request.` }, { connection: 'close' })
    }
    const headers = {}
    for (const name of ['accept', 'content-type']) if (req.headers[name] !== undefined) headers[name] = req.headers[name]
    return forward(res, { name: spec.service.name, idleTimeout: DEFAULT_IDLE }, {
      method: req.method, target: `${rest}${search}`, headers, body,
      said: { via: 'dsh', dsh: { sub: String(user.id), login: user.login, role: 'admin' } },
    })
  }
  /** The door is open while the block runs: listed on the listener, which is started when it was not. */
  function openDoor() {
    if (!door || !doors) return Promise.resolve()
    doors.add(manifest.id, throughDoor)
    return doors.open().catch(() => {})
  }

  /** The program's own file, inside the plugin as it is installed, or null: a link that leads out of it is not run. */
  function programDir() {
    try {
      const root = fs.realpathSync(pluginDir)
      return under(root, fs.realpathSync(path.join(root, spec.service.entry))) && fs.statSync(path.join(root, spec.service.entry)).isFile() ? root : null
    } catch { return null }
  }
  // What the program may ask the gate: its block's "asks", and its own switches (the plugin's and the block's).
  const asked = spec.service ? createAsks({
    id: manifest.id, name: manifest.name ?? manifest.id, asks: spec.service.asks ?? {},
    switches: [...new Set([...(manifest.switches ?? []), ...spec.switches].map((sw) => sw.id))],
    active: () => state().active, core: core ?? {}, log,
  }) : null
  // Said once per reason, not at each request.
  let complained = null
  /** The program and the agent follow the block: there while the block runs, stopped when it does not. */
  function sync() {
    followAgent()
    if (!spec.service || !services) return
    // Off: the program is stopped, and a folder it took over goes back to the harness, so that the
    // plugin's module, which runs again from the next start, may write there (gate/service-data.mjs).
    if (!state().active) return void (spec.service.data?.adopt && services.release ? services.release(manifest.id) : services.stop(manifest.id))
    openDoor()
    if (services.status(manifest.id).state !== 'stopped') return
    try {
      const cwd = programDir()
      if (!cwd) throw new Error(`${spec.service.entry} is not a file inside the plugin`)
      const { memory, data } = spec.service
      services.start(manifest.id, { entry: spec.service.entry, cwd, env: spec.service.env, ...(memory === undefined ? {} : { memory }), ...(data ? { data: data.adopt ? { adopt: data.adopt } : true } : {}), gate: asked })
      complained = null
    } catch (e) {
      if (complained !== e.message) log(`declared gate ${manifest.id}: its program is not started: ${e.message}`)
      complained = e.message
    }
  }

  // The plugin's own dsh ("agent") and the switch of an admin's browser to it ("view"): the account, the
  // process, the key, the cookie and the page are the gate's (gate/agent.mjs); the block only names them.
  const agent = spec.agent ?? null
  const viewAt = spec.view ? `/__harness/${manifest.id}` : null
  const statusAt = spec.view ? `/__harness/api/${manifest.id}` : null
  let agentFault = null
  // With "copies": what the page calls one, and the copies an admin added, as the gate keeps them.
  const many = agent?.copies ?? null
  const noun = many?.noun ?? 'copy'
  const added = () => (many ? (copies?.list(manifest.id) ?? []).slice(0, many.max) : [])
  let copyFault = null
  /** The agent is known to the gate while the block runs, and stopped when it does not. */
  function followAgent() {
    if (!agent || !agents) return
    if (!state().active) return void agents.remove(manifest.id)
    if (!agents.known(manifest.id)) {
      try {
        agents.set(manifest.id, { ...agent, pluginDir })
        agentFault = null
      } catch (e) {
        if (agentFault !== e.message) log(`declared gate ${manifest.id}: its agent is not run: ${e.message}`)
        agentFault = e.message
        return
      }
    }
    if (!many) return
    // The copies follow what an admin added and removed: one that is gone is stopped, a new one is known.
    const wanted = added()
    for (const key of agents.copies(manifest.id)) if (!wanted.some((c) => c.key === key)) agents.drop(manifest.id, key)
    let fault = null
    for (const c of wanted) {
      try { agents.copy(manifest.id, { key: c.key, port: c.port, uid: c.uid }) } catch (e) { fault = e.message }
    }
    if (fault && copyFault !== fault) log(`declared gate ${manifest.id}: a copy of its agent is not run: ${fault}`)
    copyFault = fault
  }
  const viewCookie = (on, key = null) => `${VIEW_COOKIE}=${on ? `${manifest.id}${key ? `:${key}` : ''}` : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${on ? spec.view.hours * 3600 : 0}${secure ? '; Secure' : ''}`
  const cookieOf = (req) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const [k, ...v] = part.trim().split('=')
      if (k === VIEW_COOKIE) return v.join('=')
    }
    return null
  }
  // A write from the harness's own pages: another site's page names another origin, or is said to be another site's by the browser.
  const fromOurPages = (req) => {
    const from = req.headers.origin
    if (ownOrigin && from && from !== ownOrigin) return false
    if (ownOrigin && !from && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return false
    return true
  }
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const sendPage = (res, status, body) => send(res, status, body, 'text/html; charset=utf-8', { 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' })
  const messagePage = (title, words, link) => pages?.message?.(title, words, link) ?? `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><h1>${esc(title)}</h1><p>${esc(words)}</p><p><a href="${esc(link)}">Continue</a></p>`
  const agentStatus = () => ({ name: agent.name, ...(agents?.known(manifest.id) ? agents.status(manifest.id) : { enabled: false, running: false, starting: false, startedAt: null, restartsAt: null }) })
  /** With "copies": each copy an admin added, with where it listens, who it runs as and whether it runs. */
  const copyRows = () => added().map((c) => {
    const is = agents?.known(manifest.id) ? agents.status(manifest.id, c.key) : { running: false, starting: false, startedAt: null, restartsAt: null }
    return { key: c.key, port: c.port, uid: c.uid, addedAt: c.at, addedBy: c.by, running: is.running, starting: is.starting, startedAt: is.startedAt, restartsAt: is.restartsAt }
  })
  const copiesStatus = () => ({ name: agent.name, enabled: Boolean(agents?.enabled(manifest.id)), max: many.max, noun, copies: copyRows() })
  /** The few bytes an admin's page sends to add or remove a copy, as JSON; null when it is not that. */
  async function smallBody(req) {
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > 4096) return null
      chunks.push(c)
    }
    try { const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); return isObject(body) ? body : null } catch { return null }
  }

  /** With "copies": an admin's page adds a copy or removes one. One audit line each. */
  async function changeCopies(req, res, me) {
    // As every write of an admin's page to the harness: from its own pages, with its own header.
    if (!fromOurPages(req) || req.headers['x-harness'] !== '1') return send(res, 403, { error: 'Cross-site request refused.' })
    const body = await smallBody(req)
    if (!body || (body.action !== 'add' && body.action !== 'remove')) return send(res, 400, { error: 'Say what to do: { "action": "add" or "remove", "key": the name }.' })
    if (!copies) return send(res, 409, { error: 'This harness keeps no copies.' })
    try {
      if (body.action === 'add') {
        // Never the name of a folder the one dsh of an earlier declaration may have left in the plugin's folder.
        const one = copies.add(manifest.id, body.key, me.login, { max: many.max, port: agent.port, taken: ['home', 'dsh', ...agent.folders.map((f) => f.name)] })
        core?.audit?.record({ who: me.login, kind: 'admin', detail: `Added the ${noun} ${one.key} to the ${agent.name}` })
      } else {
        const one = copies.remove(manifest.id, body.key, me.login)
        // Stopped now, not at the next request.
        agents?.drop(manifest.id, one.key)
        core?.audit?.record({ who: me.login, kind: 'admin', detail: `Removed the ${noun} ${one.key} from the ${agent.name}: its folder is kept` })
      }
    } catch (e) {
      if (!Number.isInteger(e.status)) throw e
      return send(res, e.status, { error: e.message })
    }
    sync()
    return send(res, 200, copiesStatus())
  }

  /**
   * The page of the plugin's own dsh, its status, and the switch in and out, at the harness's own
   * addresses. Anyone signed in may leave; the rest is the admins'. Returns false while the block is off.
   */
  async function viewRoute(req, res, { access, url, me }) {
    const p = url.pathname
    if (!state().active) { sync(); return false }
    const asPage = req.method === 'GET' && /text\/html/.test(String(req.headers.accept ?? ''))
    if (!me || access?.service) {
      if (!asPage) return send(res, 401, { error: 'signed out' })
      res.writeHead(302, { location: `/__harness/login?next=${encodeURIComponent(p)}`, 'cache-control': 'no-store' })
      res.end()
      return true
    }
    const to = (location, cookie) => { res.writeHead(302, { location, 'cache-control': 'no-store', 'set-cookie': cookie }); res.end(); return true }
    // With "copies", the address names the copy: /__harness/<id>/<name>/open and /leave.
    const sub = p.startsWith(`${viewAt}/`) ? p.slice(viewAt.length + 1).split('/') : []
    const named = many && sub.length === 2 && COPY_KEY.test(sub[0]) ? { key: sub[0], does: sub[1] } : null
    if (p === `${viewAt}/leave` || named?.does === 'leave') return to('/', viewCookie(false))
    if (me.role !== 'admin') return send(res, 404, { error: 'not found' })
    const off = switchedOff(p)
    if (off) return send(res, 403, { error: refusal(off), switchedOff: off.id })
    sync()
    if (p === statusAt) {
      if (req.method === 'GET') return send(res, 200, many ? copiesStatus() : agentStatus())
      return many && req.method === 'POST' ? changeCopies(req, res, me) : send(res, 405, { error: 'Method not allowed' })
    }
    if (p === viewAt && (req.method === 'GET' || req.method === 'HEAD')) {
      const body = many
        ? pages?.agentCopies?.({ name: agent.name, says: spec.view.says ?? '', page: viewAt, api: statusAt, hours: spec.view.hours, plugin: manifest.name ?? manifest.id, id: manifest.id, max: many.max, noun })
          ?? `<!doctype html><meta charset="utf-8"><title>${esc(agent.name)}</title><h1>${esc(agent.name)}</h1><p>${esc(spec.view.says ?? '')}</p><ul>${added().map((c) => `<li>${esc(c.key)} <form method="post" action="${viewAt}/${esc(c.key)}/open"><button type="submit">Open</button></form></li>`).join('')}</ul>`
        : pages?.agent?.({ name: agent.name, says: spec.view.says ?? '', page: viewAt, api: statusAt, hours: spec.view.hours, plugin: manifest.name ?? manifest.id })
          ?? `<!doctype html><meta charset="utf-8"><title>${esc(agent.name)}</title><h1>${esc(agent.name)}</h1><p>${esc(spec.view.says ?? '')}</p><form method="post" action="${viewAt}/open"><button type="submit">Open the ${esc(agent.name)}</button></form>`
      return sendPage(res, 200, body)
    }
    if (many ? named?.does === 'open' : p === `${viewAt}/open`) {
      if (req.method !== 'POST' || !fromOurPages(req)) return send(res, 405, 'Use the Open button.\n', 'text/plain')
      if (!agents?.enabled(manifest.id)) return sendPage(res, 409, messagePage(`${agent.name} off`, agent.on ? `${agent.on.env} is not on for this deployment.` : `${agent.name} is not run by this harness.`, viewAt))
      if (!many) {
        agents.ensure(manifest.id, { force: true }).catch((e) => log(`declared gate ${manifest.id}: its agent: ${e.message}`))
        core?.audit?.record({ who: me.login, kind: 'admin', detail: `Opened the ${agent.name}` })
        return to('/', viewCookie(true))
      }
      // Only a copy an admin added, and that the gate could make known.
      if (!agents.copies(manifest.id).includes(named.key)) return send(res, 404, { error: 'not found' })
      agents.ensure(manifest.id, { force: true }, named.key).catch((e) => log(`declared gate ${manifest.id}: its agent ${named.key}: ${e.message}`))
      core?.audit?.record({ who: me.login, kind: 'admin', detail: `Opened the ${agent.name} of the ${noun} ${named.key}` })
      return to('/', viewCookie(true, named.key))
    }
    return send(res, 404, { error: 'not found' })
  }

  /**
   * What `view` gives the gate for a request of an admin who looks at the plugin's own dsh, or null.
   * With "copies" the cookie names the copy; one that names a copy that is not there (removed since, or
   * never added) gives `{stale}`: the cookie that ends it, for the gate to send, and the person's own dsh.
   */
  function viewOf(req, user, access) {
    const value = cookieOf(req)
    const mine = many ? value === manifest.id || Boolean(value?.startsWith(`${manifest.id}:`)) : value === manifest.id
    if (!spec.view || !agents || access?.service || user?.role !== 'admin' || !mine) return null
    if (!state().active || switchedOff()) return null
    sync()
    if (!agents.enabled(manifest.id)) return null
    const copy = many ? added().find((c) => `${manifest.id}:${c.key}` === value && agents.copies(manifest.id).includes(c.key)) : null
    if (many && !copy) return { stale: viewCookie(false) }
    const port = copy ? copy.port : agent.port
    const key = copy?.key
    const leave = copy ? `${viewAt}/${copy.key}/leave` : `${viewAt}/leave`
    return {
      ensure: () => agents.ensure(manifest.id, undefined, key),
      starting: `The ${agent.name} is starting, retry in a few seconds (or go back: ${leave})\n`,
      // Its pages carry the bar back to the admin's own harness. With "copies" it names the copy.
      banner: () => `<div id="harness-view-bar" style="position:fixed;left:50%;transform:translateX(-50%);bottom:12px;z-index:2147483646;display:flex;gap:12px;align-items:center;padding:8px 14px;border-radius:999px;background:#4d6bfe;color:#fff;font:500 13px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.18)"><span>You are in the ${esc(agent.name)}'s harness${copy ? ` for <b>${esc(copy.key)}</b>` : ''}</span><a href="${leave}" style="color:#fff;font-weight:600;text-decoration:underline">Back to mine</a></div>`,
      /** Before the request goes to that dsh: a sentence when it is refused, or null. */
      prepare(r, url) {
        // That dsh acts as nobody's person: what changes it comes from the harness's own pages.
        if (r.method !== 'GET' && r.method !== 'HEAD' && !fromOurPages(r)) return 'cross-site request'
        const k = agent.key
        if (!k) return null
        // The key is the gate's to add, and only where the block says.
        delete r.headers[k.header]
        if (!k.paths.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) return null
        // As a bundle's own API expects its callers on this machine: a loopback Host, and the key.
        r.headers.host = `127.0.0.1:${port}`
        // Only the harness's own pages: any other Origin is left for that dsh to refuse.
        if (r.headers.origin && (!ownOrigin || r.headers.origin === ownOrigin)) r.headers.origin = `http://127.0.0.1:${port}`
        r.headers[k.header] = agents.key(manifest.id, key)
        return null
      },
    }
  }

  /** The self-test line of the plugin's own dsh: whether it is on, and runs. */
  function agentCheck() {
    return {
      id: `${manifest.id}-agent`, name: `${agent.name} (the plugin's own dsh)`,
      run: async () => {
        const st = state()
        if (!st.active) return { state: 'off', says: st.why }
        if (!agents) return { state: 'warn', says: `${agent.name} is not run: this harness runs no dsh of a plugin's own.` }
        sync()
        if (agentFault) return { state: 'warn', says: `${agent.name} is not run: ${agentFault}.` }
        const is = agents.status(manifest.id)
        if (!is.enabled) return { state: 'off', says: agent.on ? `${agent.name} is off on this deployment (${agent.on.env}).` : `${agent.name} is off.` }
        if (many) {
          // One line for every copy: the ones that stopped by themselves are what needs a look.
          if (copyFault) return { state: 'warn', says: `A copy of ${agent.name} is not run: ${copyFault}.` }
          const rows = copyRows()
          if (!rows.length) return { state: 'ok', says: `${agent.name} has no copy yet (one per ${noun}): an admin adds one at ${viewAt}.` }
          const waits = rows.filter((r) => r.restartsAt)
          if (waits.length) return { state: 'warn', says: `${agent.name}: ${listed(waits.map((r) => r.key))} stopped by ${waits.length > 1 ? 'themselves' : 'itself'}; the harness starts ${waits.length > 1 ? 'them' : 'it'} again.`, todo: `Read the harness's log, the lines that start with "[${manifest.id}:${waits[0].key}]" and "agent ${manifest.id}:${waits[0].key}:".` }
          const up = rows.filter((r) => r.running)
          return { state: 'ok', says: `${agent.name} has ${rows.length} cop${rows.length === 1 ? 'y' : 'ies'} (one per ${noun}), each a dsh of its own: ${up.length ? `${listed(up.map((r) => `${r.key} (uid ${r.uid}, port ${r.port})`))} ${up.length === 1 ? 'runs' : 'run'}` : 'none runs now'}. One that is not running starts when an admin opens it.` }
        }
        if (is.running) return { state: 'ok', says: `${agent.name} runs as a dsh of its own (uid ${AGENT_UID}, port ${agent.port}).` }
        if (is.restartsAt) return { state: 'warn', says: `${agent.name} stopped by itself; the harness starts it again at ${is.restartsAt}.`, todo: `Read the harness's log, the lines that start with "[${manifest.id}]" and "agent ${manifest.id}:".` }
        return { state: 'ok', says: is.starting ? `${agent.name} is starting.` : `${agent.name} is not running: it starts when an admin opens it.` }
      },
    }
  }

  function serve(req, res, url, entry, sub) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' })
    // The bare path of a folder goes to the folder, so the relative addresses of its page hold.
    if (sub === entry.path && entry.path !== '/') {
      res.writeHead(302, { location: `${mount}${entry.path}/${url.search}` })
      res.end()
      return true
    }
    let rel
    try { rel = decodeURIComponent(entry.path === '/' ? sub.slice(1) : sub.slice(entry.path.length + 1)) } catch { return send(res, 400, { error: 'Bad path' }) }
    if (rel.includes('\0')) return send(res, 400, { error: 'Bad path' })
    const root = path.join(pluginDir, entry.dir)
    let file = path.resolve(root, rel || entry.fallback || 'index.html')
    if (!under(root, file)) return send(res, 404, { error: 'not found' })
    const isFile = (f) => { try { return fs.statSync(f).isFile() } catch { return false } }
    if (!isFile(file)) {
      // An app that routes in the browser gets its index for a path that is no file; a missing asset does not.
      if (!entry.fallback || entry.immutable.some((p) => rel.startsWith(p))) return send(res, 404, { error: 'not found' })
      file = path.join(root, entry.fallback)
      if (!isFile(file)) return send(res, 503, `The ${entry.name} is not in this image.\n`, 'text/plain')
    }
    // A link inside the folder that leads out of it is not followed; nor a `dir` that leaves the plugin.
    try {
      const realRoot = fs.realpathSync(root)
      if (!under(realRoot, fs.realpathSync(file))) return send(res, 404, { error: 'not found' })
      if (!under(fs.realpathSync(pluginDir), realRoot)) return send(res, 404, { error: 'not found' })
    } catch { return send(res, 404, { error: 'not found' }) }
    const inside = path.relative(root, file).split(path.sep).join('/')
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': entry.immutable.some((p) => inside.startsWith(p)) ? 'private, max-age=31536000, immutable' : 'no-store',
      'x-content-type-options': 'nosniff',
    })
    if (req.method === 'HEAD') return void res.end()
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
    return true
  }

  // An address an app may open, as a module's `links` gave it: http or https, or none.
  const clean = (v) => (typeof v === 'string' && /^https?:\/\//.test(v.trim()) ? v.trim() : null)
  const value = (ref) => (ref ? env[ref.env] ?? '' : '')
  // The console, read by the harness's own client with the variables the block names. Off (not
  // approved, or the address is missing) there is no client and no source, as without the plugin.
  const source = spec.console ? createConsoleSource({
    id: manifest.id, now, fetchImpl,
    names: { url: spec.console.url.env, token: spec.console.token?.env ?? null, accessId: spec.console.access?.id.env ?? null, accessSecret: spec.console.access?.secret.env ?? null },
    values: () => (state().active ? { base: value(spec.console.url), token: value(spec.console.token), accessId: value(spec.console.access?.id), accessSecret: value(spec.console.access?.secret) } : { base: '' }),
    // Without its address the check says so in its own words; any other reason is the block's.
    off: () => { const st = state(); return st.active || (st.code === 'env' && !env[spec.console.url.env]) ? null : st.why },
  }) : null

  /** The self-test check of the plugin's own program: whether it runs, and listens where requests are sent. */
  function serviceCheck() {
    const name = spec.service.name
    const todo = `Read the harness's log, the lines that start with "service ${manifest.id}:".`
    return {
      id: `${manifest.id}-service`, name: `${name} (the plugin's own program)`,
      run: async () => {
        const st = state()
        if (!st.active) return { state: 'off', says: st.why }
        if (!services) return { state: 'warn', says: `${name} is not run: this harness has no supervisor for a plugin's own program.` }
        sync()
        const is = services.status(manifest.id)
        const again = is.restarts ? ` It was started again ${is.restarts} time${is.restarts === 1 ? '' : 's'} since the harness started.` : ''
        if (is.state !== 'running') {
          const how = is.lastExit ? (is.lastExit.error ? ` (it could not run: ${is.lastExit.error})` : ` (it stopped with code ${is.lastExit.code}, signal ${is.lastExit.signal})`) : ''
          return { state: 'warn', says: `${name} is not running${how}.${is.nextAt ? ` The harness starts it again in ${Math.max(0, Math.ceil((is.nextAt - now()) / 1000))} s.` : ''}${again}`, todo }
        }
        const listens = await new Promise((resolve) => {
          const socket = net.connect(is.socket)
          const done = (ok) => { socket.destroy(); resolve(ok) }
          socket.setTimeout(3000, () => done(false))
          socket.once('connect', () => done(true))
          socket.once('error', () => done(false))
        })
        if (!listens) return { state: 'warn', says: `${name} runs (pid ${is.pid}) but does not listen on its socket yet.${again}`, todo }
        return { state: 'ok', says: `${name} runs as a process of its own (pid ${is.pid}) and listens on its socket.${again}` }
      },
      failed: () => ({ todo }),
    }
  }

  return {
    id: manifest.id, mount, hash, spec, state,
    /** The addresses the block gives an app of `me`, by key: null for whoever is not of its audience; nothing while it is off. */
    links(me) {
      if ((!spec.links.length && !spec.view?.link) || !state().active) return {}
      return {
        ...Object.fromEntries(spec.links.map((l) => [l.key, me?.role === 'admin' ? clean(l.target.env ? env[l.target.env] : l.target.url) : null])),
        // The page of the plugin's own dsh, an address of this harness.
        ...(spec.view?.link ? { [spec.view.link]: me?.role === 'admin' ? viewAt : null } : {}),
      }
    },
    /** The cookies that are the block's and never a dsh's: the one of its "view". */
    cookies: spec.view ? [VIEW_COOKIE] : [],
    /** The dsh of the plugin's own that this browser shows in place of the person's (gate/plugins.mjs `view`), or null. */
    view: (req, user, access) => viewOf(req, user, access),
    /** The console client, or null: no console declared, or the block is off. */
    console: () => source?.console() ?? null,
    /** What each model server serves (`{read()}`), or null: as `console`. */
    get serving() { return source && state().active ? source.serving : null },
    /** The self-test checks the block brings: the console's and the program's, each of which also says why it is off. */
    checks: [...(source ? source.checks : []), ...(spec.service ? [serviceCheck()] : []), ...(spec.service?.check ? [ownCheck()] : []), ...(agent ? [agentCheck()] : [])],
    sync,
    /** Before the first request: the door of a block that runs is open, so the first dsh started is given it. */
    ready: () => (state().active ? openDoor() : Promise.resolve()),
    attention,
    /**
     * The two variables of the door for the dsh of `user`, about to start: an address on this machine
     * and a key of its own, for a person of the audience while the block runs. Anyone else gets none,
     * and a key they held opens nothing any more.
     */
    doorEnv(user) {
      if (!door || !doors || !user || typeof user.login !== 'string' || !user.login) return {}
      const due = user.role === 'admin' && state().active
      const url = due && doors.ids().includes(manifest.id) ? doors.url(manifest.id) : null
      if (!url) {
        keys.delete(user.login)
        // The listener is not up yet (a block approved a moment ago): this dsh is given the door at its next start.
        if (due) openDoor()
        return {}
      }
      if (!keys.has(user.login)) keys.set(user.login, crypto.randomBytes(32).toString('hex'))
      return { [`${door.env}_URL`]: url, [`${door.env}_TOKEN`]: keys.get(user.login) }
    },
    /** The dsh of this person stopped, or the person was taken off: its key opens nothing any more. */
    doorRevoke(user) { if (user && typeof user.login === 'string') keys.delete(user.login) },
    /**
     * One of the block's public addresses, before any sign-in: answered, and true; or false for any
     * other address. While the block is off the address answers "not found", as while it is switched off.
     */
    async open(req, res) {
      if (mount === null || !open.length) return false
      let url
      try { url = new URL(req.url, 'http://x') } catch { return false }
      const entry = open.find((e) => url.pathname === `${mount}${e.path}`)
      if (!entry) return false
      try {
        return await toPublic(req, res, url, entry)
      } catch (e) {
        log(`declared gate ${manifest.id}: ${e.stack || e.message}`)
        if (!res.headersSent) send(res, 404, { error: 'not found' }); else res.destroy()
        return true
      }
    },
    /**
     * An address of the harness's own that the block answers (/__harness/api/<id>, /__harness/setup/<id>
     * and below): sent to the program for an admin, and true; false for any other address, and while the
     * block is off. `me`: who is signed in, or null. Nobody's dsh is asked for, or started.
     */
    async harness(req, res, { access, url, me, origin } = {}) {
      // The page of the plugin's own dsh, its status, and the switch in and out.
      if (viewAt && url && (url.pathname === viewAt || url.pathname.startsWith(`${viewAt}/`) || url.pathname === statusAt)) {
        try { return await viewRoute(req, res, { access, url, me }) } catch (e) {
          log(`declared gate ${manifest.id}: ${e.stack || e.message}`)
          if (!res.headersSent) send(res, 500, { error: 'The harness could not answer.' }); else res.destroy()
          return true
        }
      }
      const mine = url ? ours.find((e) => url.pathname === e.at || url.pathname.startsWith(`${e.at}/`)) : null
      if (!mine) return false
      // Off (not approved, or a variable is missing), the block answers nothing: the address is the harness's, as without it.
      if (!state().active) { sync(); return false }
      if (!me || me.role !== 'admin' || access?.service) {
        // A page opened signed out (GitHub sending an admin back to it): through the sign-in, and back.
        if (!me && !access?.service && mine.html && req.method === 'GET' && /text\/html/.test(String(req.headers.accept ?? ''))) {
          res.writeHead(302, { location: `/__harness/login?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`, 'cache-control': 'no-store' })
          res.end()
          return true
        }
        return send(res, 404, { error: 'not found' })
      }
      const off = switchedOff(url.pathname)
      if (off) return send(res, 403, { error: refusal(off), switchedOff: off.id })
      try {
        // The program is told which of its two kinds of address was asked: /api/... or /setup/...
        const rest = `/${mine.at.split('/')[2]}${url.pathname.slice(mine.at.length)}`
        return await toService(req, res, url, mine, rest, { user: me, access, origin }, onOurAddress(mine))
      } catch (e) {
        log(`declared gate ${manifest.id}: ${e.stack || e.message}`)
        if (!res.headersSent) send(res, 500, { error: 'The harness could not answer.' }); else res.destroy()
        return true
      }
    },
    /** Ends the plugin's program and its own dsh, if it has them: a promise, kept once the program is gone. */
    stop: () => { if (agent && agents) agents.remove(manifest.id); return spec.service && services ? services.stop(manifest.id) : Promise.resolve() },
    async handle(req, res, { user, access, origin } = {}) {
      if (mount === null && !own.length) return false
      let url
      try { url = new URL(req.url, 'http://x') } catch { return false }
      const mine = own.find((e) => url.pathname === e.at || url.pathname.startsWith(`${e.at}/`))
      if (mine) {
        const rest = url.pathname.slice(mine.at.length) || '/'
        // What the block leaves to the person's dsh is theirs whoever they are: asked before who may open the rest.
        if (mine.except.some((e) => rest === e || rest.startsWith(`${e}/`))) return false
        // Off (not approved, or a variable is missing), the block answers nothing: the address is the dsh's, as without it.
        if (!state().active) { sync(); return false }
        if (!user || user.role !== 'admin' || access?.service) return send(res, 404, { error: 'not found' })
        try {
          return await toService(req, res, url, mine, rest, { user, access, origin })
        } catch (e) {
          log(`declared gate ${manifest.id}: ${e.stack || e.message}`)
          if (!res.headersSent) send(res, 500, { error: 'The harness could not answer.' }); else res.destroy()
          return true
        }
      }
      if (mount === null || (url.pathname !== mount && !url.pathname.startsWith(`${mount}/`))) return false
      // Off (not approved, or a variable is missing) reads like absent, as for whoever may not open it.
      if (!state().active || !user || user.role !== 'admin' || access?.service) return send(res, 404, { error: 'not found' })
      if (url.pathname === mount) {
        res.writeHead(302, { location: `${mount}/` })
        res.end()
        return true
      }
      if (req.method !== 'GET' && req.method !== 'HEAD' && origin && req.headers.origin !== origin) return send(res, 403, { error: 'Cross-site request refused.' })
      const sub = url.pathname.slice(mount.length)
      const entry = entries.find((e) => e.path === '/' || sub === e.path || sub.startsWith(`${e.path}/`))
      if (!entry) return send(res, 404, { error: 'not found' })
      try {
        if (entry.kind === 'proxy' && entry.target.service) return await toService(req, res, url, entry, (entry.path === '/' ? sub : sub.slice(entry.path.length)) || '/', { user, access, origin })
        return (entry.kind === 'proxy' ? proxy(req, res, url, entry, sub) : serve(req, res, url, entry, sub)) ?? true
      } catch (e) {
        log(`declared gate ${manifest.id}: ${e.stack || e.message}`)
        if (!res.headersSent) send(res, 500, { error: 'The harness could not answer.' }); else res.destroy()
        return true
      }
    },
  }
}
