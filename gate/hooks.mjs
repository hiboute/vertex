// Public webhook door for automation tasks (automations/ bundle).
//
//   POST /__hooks/<login>/<taskId>
//
// The only gate route that answers without a harness sign-in: GitHub (or your
// own code) cannot sign in. The gate does not judge the request itself; it
// hands it to that person's dsh at /api/automations/hook?task=<taskId>, and
// the automations Host half checks it against the task's own secret (GitHub's
// X-Hub-Signature-256 HMAC, or `Authorization: Bearer <secret>` for an API
// trigger) before anything runs. Unknown people, tasks and bad secrets all
// answer the same 404, so the door does not tell anyone what exists.
//
// To reach the dsh, the gate signs each request with the gate-auth header when
// that dsh's bundle is active (gate/gate-auth.mjs); otherwise it opens a dsh
// session of its own with the launch token it already holds (GET /?token=, as
// a browser would) and keeps that cookie for as long as the dsh process lives. Bodies are capped at
// MAX_BODY; only the headers the check needs are passed on.

import http from 'node:http'
import { signForward } from './gate-auth.mjs'

const MAX_BODY = 2 * 1024 * 1024
const PATH = /^\/__hooks\/([a-z0-9-]{1,39})\/([0-9a-f-]{36})\/?$/i
const PASS = ['content-type', 'authorization', 'x-hub-signature-256', 'x-github-event', 'x-github-delivery', 'user-agent']

/** Per dsh launch token: the dsh cookie the gate got with it. */
const cookies = new Map()

export const matches = (pathname) => PATH.test(pathname)

function request(port, { method, path, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    // With a signal, the caller can give the request up: it is then closed, not left open until dsh answers.
    const up = http.request({ host: '127.0.0.1', port, method, path, headers, ...(signal ? { signal } : {}) }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      // dsh went away in the middle of its answer: said as a failure, not waited for without end.
      res.on('error', reject)
    })
    up.on('error', reject)
    up.setTimeout(60_000, () => up.destroy(new Error('dsh did not answer in time')))
    if (body) up.end(body)
    else up.end()
  })
}

/**
 * One request to dsh as the gate: signed by header when gate-auth is active for
 * this dsh, else with the gate's launch-token cookie, got again once when dsh
 * no longer knows it.
 */
async function asGate(dsh, host, { method, path, headers, body, signal }) {
  const signed = { ...headers }
  if (await signForward(dsh, { method, url: path }, signed)) {
    const out = await request(dsh.port, { method, path, headers: signed, body, signal })
    if (out.status !== 401) return out
    dsh.auth.invalidate()
  }
  if (!dsh.token) throw new Error('no way to sign in to dsh')
  let out
  for (let attempt = 0; attempt < 2; attempt++) {
    const all = { ...headers, cookie: await dshCookie(dsh, host, signal) }
    out = await request(dsh.port, { method, path, headers: all, body, signal })
    if (out.status !== 401) break
    cookies.delete(dsh.token)
  }
  return out
}

async function dshCookie(dsh, host, signal) {
  const cached = cookies.get(dsh.token)
  if (cached) return cached
  const res = await request(dsh.port, { method: 'GET', path: `/?token=${encodeURIComponent(dsh.token)}`, headers: { host, 'x-forwarded-proto': 'https' }, signal })
  const set = [].concat(res.headers['set-cookie'] || [])
  const cookie = set.map((c) => c.split(';')[0]).filter((c) => c.startsWith('dsh-auth-')).join('; ')
  if (!cookie) throw new Error(`no dsh cookie (status ${res.status})`)
  if (cookies.size > 64) cookies.clear()
  cookies.set(dsh.token, cookie)
  return cookie
}

/**
 * One request to a person's dsh, as the gate: signed by gate-auth header when
 * that dsh's bundle is active, else its own dsh cookie (see asGate).
 * @param request.signal - an AbortSignal, when the caller may give the request up: once it is
 *   aborted the request to dsh is closed and this rejects.
 * @returns `{status, headers, body}`, body a Buffer.
 */
export async function dshRequest(dsh, host, { method = 'GET', path, headers = {}, body, signal }) {
  const all = { host, 'x-forwarded-proto': 'https', ...headers, ...(body ? { 'content-length': String(body.length) } : {}) }
  return asGate(dsh, host, { method, path, headers: all, body, signal })
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/**
 * Answer one hook request.
 * @param req, res - the public request.
 * @param deps - { getUser(login), ensureDsh(u), host, log }.
 */
export async function handle(req, res, { getUser, ensureDsh, host, log }) {
  const reply = (status, value) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(value))
  }
  const url = new URL(req.url, 'http://x')
  const m = PATH.exec(url.pathname)
  if (!m) return reply(404, { error: 'not found' })
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })
  const u = getUser(m[1])
  if (!u) return reply(404, { error: 'not found' })
  let body
  try {
    body = await readBody(req)
  } catch (e) {
    return reply(e.status || 400, { error: e.message })
  }
  let dsh
  try {
    dsh = await ensureDsh(u)
  } catch (e) {
    log(`hook for @${u.login}: ${e.message}`)
    res.setHeader('retry-after', '10')
    return reply(503, { error: 'starting, retry shortly' })
  }
  const headers = { host, 'x-forwarded-proto': 'https', 'content-length': String(body.length) }
  for (const k of PASS) if (req.headers[k] !== undefined) headers[k] = req.headers[k]
  const path = `/api/automations/hook?task=${encodeURIComponent(m[2])}`
  try {
    const out = await asGate(dsh, host, { method: 'POST', path, headers, body })
    res.writeHead(out.status, { 'content-type': out.headers['content-type'] || 'application/json', 'cache-control': 'no-store' })
    res.end(out.body)
    log(`hook @${u.login} task ${m[2].slice(0, 8)}: ${out.status}`)
  } catch (e) {
    log(`hook for @${u.login}: ${e.message}`)
    reply(502, { error: 'upstream error' })
  }
}
