// What a plugin's own program may ask the gate.
//
// A program (gate/services.mjs) is not the harness: it has no session, no secret of the gate and no
// way into a person's dsh. What it needs of the harness it asks for, over a unix socket the gate
// itself serves in the program's own folder, <dir>/<id>/gate.sock, told to it as VERTEX_GATE_SOCKET.
// One socket per program, made before the program starts and gone when it stops. The socket is who
// asks: only that program's user (and root) can open the folder, so a call on it is that plugin's,
// and nothing in a call says who the caller is. HTTP with JSON; kit/gate.js is the client.
//
// What may be asked is what the plugin's block lists in "service".asks, and an admin approved
// (gate/declared-gate.mjs). A call the block does not ask for gets 403 and a sentence:
//
//   GET  /v1                     what this program may ask: {id, asks, switches}
//   GET  /v1/people              "people": the people of the harness, each {login, id, role}
//   GET  /v1/people/<login>      "people": one of them, or 404
//   POST /v1/audit               "audit": {detail, who?} one line of the audit trail. Its kind is
//                                plugin:<id> and it is marked with the plugin's name, whatever is sent
//   POST /v1/status              "status": {message, detail?} a problem on the Status page, under the
//                                plugin's own name
//   POST /v1/status/clear        "status": {message?} takes that problem off, or all of the plugin's
//   GET  /v1/switches/<id>       always: {id, off} for one of the plugin's OWN feature switches
//   POST /v1/dsh                 "dsh": {login, method?, path, body?, start?, timeoutMs?} one call
//                                to the dsh of an admin, as the gate makes its own; answers
//                                {status, body}: the status and the JSON body of the dsh's answer
//
// What is never offered, by any call: a session, the gate's secret or signing key, a person's
// GitHub token, a person's email, the port or the token of a dsh, another program's socket or key.
// Of a person the program learns the login, the GitHub number and the role, and nothing else.
//
// A call to a dsh. `paths` in the block are prefixes under /api/: a call's path must be one of
// them or below it, on a segment boundary (/api/missions lets /api/missions/act through and not
// /api/missions-x), once it is plain: a path that climbs, however it is encoded, an encoded "/", a
// "\" or a control character is refused (400). The person named must be an admin. With
// "start": true in the block the gate may start that dsh; otherwise, and for a call that says
// "start": false, only a running one is called (409 when it is not). The program is given the
// answer's status and its JSON, never a header: no cookie, port or token of the dsh reaches it.
//
// Feature switches and dsh calls: a call here goes straight to the dsh, as the gate's own calls
// through hooks.dshRequest do, so a module an admin switched off (gate/switches.mjs) does not
// refuse it: a switch refuses the requests of browsers and apps at the gate's door, not what the
// gate itself asks a dsh. That is how a gate module's calls behave today and it is kept as it is.
// A program can ask whether its own switch is off (GET /v1/switches/<id>) and hold back itself.

import { drain } from './http-drain.mjs'

/** The most a call may carry or bring back, in bytes, and how long a call to a dsh may take, in ms. */
export const LIMITS = { call: 16 * 1024, dshBody: 256 * 1024, dshAnswer: 4 * 1024 * 1024, dshTimeout: 60_000, dshTimeoutMax: 120_000 }
/** What a block may list in "service".asks. */
export const ASKS = ['people', 'audit', 'status', 'dsh']
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
// A GitHub login, as the people of the harness are keyed.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const SWITCH_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

/**
 * A path as a call wrote it, made plain: decoded until it no longer changes, or null when it is not
 * one the gate passes on. Nothing in it climbs, at any depth of encoding (as `climbs` of
 * gate/declared-gate.mjs), no "/" or "\" hides in an encoding, and no segment is empty.
 */
export function plainPath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.length > 2000) return null
  let seen = pathname
  for (let i = 0; i < 4; i++) {
    if (CONTROL.test(seen) || seen.includes('\\')) return null
    if (seen.split('/').some((part) => part === '..' || part === '.')) return null
    let next
    try { next = decodeURIComponent(seen) } catch { return null }
    if (next === seen) {
      // As many segments as written: an encoded "/" would have added one. None empty but a last one (a trailing "/").
      const parts = seen.split('/')
      if (parts.length !== pathname.split('/').length || parts.slice(1, -1).some((part) => part === '')) return null
      return seen
    }
    seen = next
  }
  return null
}

/** Whether a plain path is one of `prefixes` or below it, on a segment boundary. */
export const underAny = (plain, prefixes) => prefixes.some((prefix) => plain === prefix || plain.startsWith(`${prefix}/`))

/** Of a person, what a program may know. */
const personOf = (u) => ({ login: String(u.login), id: u.id ?? null, role: u.role === 'admin' ? 'admin' : 'member' })

/**
 * The answers of the gate to one plugin's program: `(req, res)`, served on that program's own
 * socket by gate/services.mjs. `id`, `name`: the plugin's; `asks`: "service".asks of its checked
 * block; `switches`: the ids of the plugin's own feature switches; `active()`: whether the block
 * still runs (an approval withdrawn answers nothing at once).
 * `core`, what the gate itself has, each part optional (without it the call gets 503):
 *   users     {listUsers(), getUser(login)}                    gate/users.mjs
 *   audit     {record(entry)}                                  gate/audit.mjs
 *   status    {report(source, message, {detail}), dismiss(source, message)}   gate/status.mjs
 *   switches  {isOff(id)}                                      gate/switches.mjs
 *   dsh       {running(user), ensure(user), request(dsh, {method, path, headers, body, signal})}
 *             a person's running dsh or null, the same started when needed, and one request to it
 *             as the gate (gate/users.mjs runningDsh and ensureDsh, gate/hooks.mjs dshRequest)
 */
export function createAsks({ id, name = id, asks = {}, switches = [], active = () => true, core = {}, log = () => {}, limits = LIMITS }) {
  const own = new Set(switches)
  const source = `plugin:${id}`
  const send = (res, status, body, more = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...more })
    res.end(JSON.stringify(body))
  }
  const refuse = (res, key, what) => send(res, 403, { error: `The server refuses: the approved part of ${name} in the server does not ask to ${what} ("asks": "${key}").`, notAsked: key })
  const absent = (res) => send(res, 503, { error: 'This server cannot answer that.' })
  // One of the people, by login, or null: only a record that is that person's own, whatever the list
  // answers to a name that is no login ("constructor" is a key of every object).
  const personNamed = (login) => {
    if (typeof login !== 'string' || !LOGIN.test(login)) return null
    const u = core.users.getUser(login)
    return u && typeof u === 'object' && typeof u.login === 'string' && u.login.toLowerCase() === login.toLowerCase() ? u : null
  }

  /** The JSON object a call carries, or null once answered: too large (413), not JSON or not an object (400). */
  async function bodyOf(req, res, limit) {
    const said = Number(req.headers['content-length'])
    const over = () => { send(res, 413, { error: `A call may carry at most ${limit} bytes.` }, { connection: 'close' }); return null }
    if (Number.isFinite(said) && said > limit) {
      // Let a local writer finish a small overrun so it receives the 413 instead of EPIPE.
      // Never buffer or parse the refused payload, or wait for an unbounded upload.
      if (said <= limit + 4096) await drain(req, { maxBytes: said, maxMs: 250 })
      return over()
    }
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) return over()
      chunks.push(chunk)
    }
    let value
    try { value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { send(res, 400, { error: 'A call carries JSON.' }); return null }
    if (!value || typeof value !== 'object' || Array.isArray(value)) { send(res, 400, { error: 'A call carries a JSON object.' }); return null }
    return value
  }

  async function dshCall(req, res) {
    const rule = asks.dsh
    if (!rule) return refuse(res, 'dsh', 'call a person\'s dsh')
    if (!core.dsh || !core.users) return absent(res)
    const call = await bodyOf(req, res, limits.dshBody + limits.call)
    if (!call) return
    const bad = (why) => send(res, 400, { error: why })
    const method = call.method === undefined ? 'GET' : call.method
    if (!METHODS.includes(method)) return bad(`"method" must be one of ${METHODS.join(', ')}.`)
    if (typeof call.path !== 'string' || call.path.length > 2000 || call.path.includes('#')) return bad('"path" must be a path of the dsh, like /api/missions/state.')
    const cut = call.path.indexOf('?')
    const query = cut < 0 ? '' : call.path.slice(cut)
    const plain = plainPath(cut < 0 ? call.path : call.path.slice(0, cut))
    if (plain === null || CONTROL.test(query) || /\s/.test(query)) return bad('Bad path.')
    // Never the harness's own addresses, whatever a block lists; then the block's prefixes, on a segment boundary.
    if (!plain.startsWith('/api/') || !underAny(plain, rule.paths)) return send(res, 403, { error: `The server refuses: ${name} may call ${rule.paths.join(', ')} in a dsh and what is below, not ${plain}.`, notAsked: 'dsh' })
    if (call.start !== undefined && typeof call.start !== 'boolean') return bad('"start" must be true or false.')
    if (call.start === true && !rule.start) return send(res, 403, { error: `The server refuses: the approved part of ${name} in the server does not ask to start a dsh ("asks": "dsh", "start").`, notAsked: 'dsh.start' })
    const mayStart = call.start ?? rule.start
    const wait = call.timeoutMs === undefined ? limits.dshTimeout : call.timeoutMs
    if (!Number.isInteger(wait) || wait < 1000 || wait > limits.dshTimeoutMax) return bad(`"timeoutMs" must be a whole number from 1000 to ${limits.dshTimeoutMax}.`)
    let payload
    if (call.body !== undefined && call.body !== null) {
      if (method === 'GET') return bad('A GET carries no body.')
      if (typeof call.body !== 'object') return bad('"body" must be a JSON object or list.')
      payload = Buffer.from(JSON.stringify(call.body))
      if (payload.length > limits.dshBody) return send(res, 413, { error: `A call to a dsh may carry at most ${limits.dshBody} bytes.` })
    }
    // Whose dsh: an admin's, by login. The same sentence for a member and for nobody, so the call tells nothing about who is on the list.
    const user = personNamed(call.login)
    if (!user || user.role !== 'admin') return send(res, 403, { error: `The server refuses: ${name} may call the dsh of an admin only, and ${typeof call.login === 'string' ? `@${call.login.slice(0, 40)}` : 'nobody named'} is not one.` })
    const stop = AbortSignal.timeout(wait)
    const late = new Promise((resolve) => { stop.addEventListener('abort', () => resolve('late'), { once: true }) })
    try {
      let dsh = core.dsh.running(user)
      if (!dsh && mayStart) {
        const started = core.dsh.ensure(user)
        // A start that outlives the call goes on for the next one: its failure is not left unhandled.
        Promise.resolve(started).catch(() => {})
        dsh = await Promise.race([started, late])
        if (dsh === 'late') return send(res, 504, { error: `The dsh of @${user.login} is still starting: ask again.` }, { 'retry-after': '5' })
      }
      if (!dsh) return send(res, 409, { error: `The dsh of @${user.login} is not running.`, notRunning: true })
      const out = await core.dsh.request(dsh, { method, path: call.path, ...(payload ? { headers: { 'content-type': 'application/json' }, body: payload } : {}), signal: stop })
      if (out.body.length > limits.dshAnswer) return send(res, 502, { error: `The dsh of @${user.login} answered more than ${limits.dshAnswer} bytes.` })
      let value = null
      try { value = JSON.parse(out.body.toString('utf8')) } catch { /* not JSON: the status alone is told */ }
      // The status and the JSON, and nothing else of the answer: no header, so no cookie of the dsh.
      return send(res, 200, { status: out.status, body: value })
    } catch (e) {
      // Why is for the gate's log: an error of the connection names the port of the dsh.
      log(`service ${id}: its call to the dsh of @${user.login} (${method} ${plain}) failed: ${e?.message || e}`)
      if (stop.aborted) return send(res, 504, { error: `The dsh of @${user.login} did not answer in ${Math.round(wait / 1000)} s.` })
      return send(res, 502, { error: `The dsh of @${user.login} could not be reached.` })
    }
  }

  async function answer(req, res) {
    let url
    try { url = new URL(req.url, 'http://gate') } catch { return send(res, 400, { error: 'Bad address.' }) }
    const p = url.pathname
    // The block went off (an approval withdrawn, a variable gone): the program is being stopped, and is answered nothing meanwhile.
    if (!active()) return send(res, 403, { error: `The server refuses: the part of ${name} in the server is off.`, off: true })
    const get = req.method === 'GET', post = req.method === 'POST'
    if (p === '/v1') return get ? send(res, 200, { id, asks: ASKS.filter((key) => asks[key]), switches: [...own] }) : send(res, 405, { error: 'GET only.' })

    if (p === '/v1/people' || p.startsWith('/v1/people/')) {
      if (!get) return send(res, 405, { error: 'GET only.' })
      if (!asks.people) return refuse(res, 'people', 'read who the people of the server are')
      if (!core.users) return absent(res)
      if (p === '/v1/people') return send(res, 200, { people: core.users.listUsers().map(personOf) })
      let login = ''
      try { login = decodeURIComponent(p.slice('/v1/people/'.length)) } catch { /* not a login */ }
      const u = personNamed(login)
      return u ? send(res, 200, { person: personOf(u) }) : send(res, 404, { error: 'Nobody of that login is on the list.' })
    }

    if (p.startsWith('/v1/switches/')) {
      if (!get) return send(res, 405, { error: 'GET only.' })
      const sid = p.slice('/v1/switches/'.length)
      if (!SWITCH_ID.test(sid) || !own.has(sid)) return send(res, 403, { error: `The server refuses: ${name} declares no feature switch of that name, and may ask about its own only.` })
      if (!core.switches) return absent(res)
      return send(res, 200, { id: sid, off: Boolean(core.switches.isOff(sid)) })
    }

    if (p === '/v1/audit') {
      if (!post) return send(res, 405, { error: 'POST only.' })
      if (!asks.audit) return refuse(res, 'audit', 'write in the audit trail')
      if (!core.audit) return absent(res)
      const call = await bodyOf(req, res, limits.call)
      if (!call) return
      if (typeof call.detail !== 'string' || !call.detail.trim()) return send(res, 400, { error: '"detail" must say what happened, in a sentence.' })
      if (call.who !== undefined && (typeof call.who !== 'string' || !LOGIN.test(call.who))) return send(res, 400, { error: '"who" must be a GitHub login.' })
      // The kind and the mark are the gate's: whatever kind the program sent is not read. The trail cuts the detail at its own length.
      const entry = core.audit.record({ who: call.who ?? id, kind: source, detail: call.detail, plugin: name, source: 'plugin' })
      return entry ? send(res, 200, { ok: true, entry: { at: entry.at, kind: entry.kind, who: entry.who } }) : send(res, 500, { error: 'The line could not be recorded.' })
    }

    if (p === '/v1/status' || p === '/v1/status/clear') {
      if (!post) return send(res, 405, { error: 'POST only.' })
      if (!asks.status) return refuse(res, 'status', 'raise a problem on the Status page')
      if (!core.status) return absent(res)
      const call = await bodyOf(req, res, limits.call)
      if (!call) return
      const text = (value) => typeof value === 'string' && value.trim() && value.length <= 600
      if (p === '/v1/status/clear') {
        if (call.message !== undefined && !text(call.message)) return send(res, 400, { error: '"message" must be the sentence the problem was raised with, or left out for all of them.' })
        return send(res, 200, { ok: true, cleared: core.status.dismiss(source, call.message === undefined ? null : `${name}: ${call.message}`) })
      }
      if (!text(call.message)) return send(res, 400, { error: '"message" must say what is wrong, in at most 600 characters.' })
      if (call.detail !== undefined && call.detail !== null && !text(call.detail)) return send(res, 400, { error: '"detail" must be a short line, at most 600 characters.' })
      // Under the plugin's own name, and from a source that is its own: it cannot raise the gate's problems, or take them off.
      core.status.report(source, `${name}: ${call.message}`, { detail: call.detail ?? null })
      return send(res, 200, { ok: true })
    }

    if (p === '/v1/dsh') return post ? dshCall(req, res) : send(res, 405, { error: 'POST only.' })
    return send(res, 404, { error: 'The server answers no such call.' })
  }

  return async function handle(req, res) {
    try {
      await answer(req, res)
    } catch (e) {
      log(`service ${id}: a call to the server failed: ${e?.stack || e?.message || e}`)
      if (!res.headersSent) send(res, 500, { error: 'The server could not answer.' }); else res.destroy()
    }
  }
}
