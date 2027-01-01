// The talk route: a live voice conversation (speech in, speech out) for the dsh of each person,
// without the deployment's key.
//
// The voice service speaks the OpenAI Realtime protocol (WebSocket). Its key stays in the gate: a
// person's dsh gets a loopback address and a key of its own, a random token that dies with their
// dsh, as with the model route (gate/model-proxy.mjs). The gate puts the real key on the opening
// request and passes the WebSocket through as it is. The browser never comes here: it talks to a
// plugin in the person's dsh (the Projects plugin's talk mode), which is the client of this route.
//
// `GET /realtime/voices` is passed on too, for a service that lists the voices a person can choose:
// `{default, voices: [{id, name, language, source}]}`.
//
//   TALK_BASE_URL   the service, up to the /realtime it serves (https://voice.example.com/v1)
//   TALK_API_KEY    its key, when it wants one
//   TALK_USERS      who may talk: logins, separated by commas; empty is everyone
//
// A dsh gets VERTEX_TALK_URL (ws://127.0.0.1:<port>/realtime) and VERTEX_TALK_TOKEN, and without
// TALK_BASE_URL neither, so that the plugin shows no button. The same goes
// for a person who is not in TALK_USERS.

import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'

/** The part of the opening request the service needs: the WebSocket handshake, never the person's token or cookies. */
const PASS = new Set(['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-protocol'])
/** How long the service may take to accept a conversation. */
export const OPEN_TIMEOUT_MS = 20_000

/**
 * The talk route. Resolves to null without TALK_BASE_URL, else to
 * `{url, environmentFor(user), revoke(user), close()}`.
 * @param options - `env` (the gate's environment), `log`, `openTimeoutMs` (tests).
 * @returns the route, listening, or null.
 */
export async function createTalkRoute({ env = process.env, log = () => {}, openTimeoutMs = OPEN_TIMEOUT_MS } = {}) {
  const base = String(env.TALK_BASE_URL ?? '').trim()
  if (!base) return null
  let target
  // A value nobody can use turns talk off and says so: it never keeps the server from starting.
  try { target = new URL(base.replace(/^ws(s?):/i, 'http$1:')) } catch { target = null }
  if (!target || (target.protocol !== 'http:' && target.protocol !== 'https:')) {
    log('talk route: off, TALK_BASE_URL is not an http(s) or ws(s) address')
    return null
  }
  const upPath = target.pathname.replace(/\/+$/, '') + '/realtime'
  const people = new Set(String(env.TALK_USERS ?? '').split(',').map((login) => login.trim().toLowerCase()).filter(Boolean))
  const tokens = new Map() // token -> login
  const byLogin = new Map() // login -> token
  const open = new Map() // the dsh's socket -> token

  const loginOf = (req) => {
    const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    return token.length === 64 ? tokens.get(token) : undefined
  }
  const server = http.createServer(async (req, res) => {
    const answer = (status, type, body) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body) }
    if (req.method !== 'GET' || req.url !== '/realtime/voices' || req.headers.origin !== undefined) return answer(404, 'text/plain', 'Not found.\n')
    if (!loginOf(req)) return answer(401, 'text/plain', 'This talk key is not valid here.\n')
    try {
      const got = await fetch(`${target.origin}${upPath}/voices`, {
        headers: env.TALK_API_KEY ? { authorization: `Bearer ${env.TALK_API_KEY}` } : {}, redirect: 'error', signal: AbortSignal.timeout(openTimeoutMs),
      })
      const list = got.ok ? await got.json() : null
      if (!Array.isArray(list?.voices)) return answer(404, 'text/plain', 'The voice service lists no voices.\n')
      answer(200, 'application/json', JSON.stringify(list))
    } catch { answer(502, 'text/plain', 'The voice service did not answer.\n') }
  })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const fail = (code, why) => {
      if (!socket.destroyed) socket.end(`HTTP/1.1 ${code}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(why)}\r\n\r\n${why}`)
    }
    // Never a page of a browser.
    if (req.headers.origin !== undefined) return fail('404 Not Found', 'Not found.')
    let asked
    try { asked = new URL(req.url, 'http://x') } catch { return fail('400 Bad Request', 'Not an address.') }
    if (asked.pathname !== '/realtime') return fail('404 Not Found', 'Not found.')
    const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
    const login = loginOf(req)
    if (!login) return fail('401 Unauthorized', 'This talk key is not valid here.')
    const headers = { host: target.host, connection: 'Upgrade', upgrade: 'websocket' }
    for (const [name, value] of Object.entries(req.headers)) if (PASS.has(name)) headers[name] = value
    if (env.TALK_API_KEY) headers.authorization = `Bearer ${env.TALK_API_KEY}`
    const up = (target.protocol === 'https:' ? https : http).request({
      protocol: target.protocol, hostname: target.hostname.replace(/^\[|\]$/g, ''), port: target.port || undefined,
      method: 'GET', path: upPath + asked.search, headers,
    })
    const late = setTimeout(() => up.destroy(new Error('it took too long to answer')), openTimeoutMs)
    open.set(socket, token)
    // The person left while the service was answering.
    socket.once('close', () => { clearTimeout(late); open.delete(socket); up.destroy() })
    up.on('upgrade', (answer, upstream, first) => {
      clearTimeout(late)
      upstream.on('error', () => { upstream.destroy(); socket.destroy() })
      upstream.once('close', () => socket.destroy())
      if (socket.destroyed) return void upstream.destroy()
      socket.once('close', () => upstream.destroy())
      const lines = [`HTTP/1.1 101 ${answer.statusMessage || 'Switching Protocols'}`]
      for (let i = 0; i < answer.rawHeaders.length; i += 2) lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`)
      socket.setNoDelay?.(true)
      upstream.setNoDelay?.(true)
      socket.write(lines.join('\r\n') + '\r\n\r\n')
      if (first?.length) socket.write(first)
      if (head?.length) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    up.on('response', (answer) => {
      clearTimeout(late)
      answer.resume()
      log(`talk route: the voice service refused @${login}: ${answer.statusCode}`)
      fail('502 Bad Gateway', 'The voice service did not accept the conversation.')
    })
    up.on('error', (e) => {
      clearTimeout(late)
      if (socket.destroyed) return
      log(`talk route: the voice service did not answer @${login}: ${e.message}`)
      fail('502 Bad Gateway', 'The voice service did not answer.')
    })
    up.end()
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const url = `ws://127.0.0.1:${server.address().port}/realtime`
  log(`talk route: on, to ${target.host}; its key stays in the gate${people.size ? `, for ${[...people].join(', ')}` : ''}`)

  return {
    url,
    /** What a person's dsh gets to open a conversation: nothing when TALK_USERS leaves them out. */
    environmentFor(user) {
      if (people.size && !people.has(user.login.toLowerCase())) return {}
      let token = byLogin.get(user.login)
      if (!token) {
        token = crypto.randomBytes(32).toString('hex')
        byLogin.set(user.login, token)
        tokens.set(token, user.login)
      }
      return { VERTEX_TALK_URL: url, VERTEX_TALK_TOKEN: token }
    },
    /** Ends the person's token, and a conversation still open with it. */
    revoke(user) {
      const token = byLogin.get(user.login)
      if (!token) return
      byLogin.delete(user.login)
      tokens.delete(token)
      for (const [socket, held] of [...open]) if (held === token) socket.destroy()
    },
    close: () => new Promise((resolve) => {
      for (const socket of [...open.keys()]) socket.destroy()
      server.closeAllConnections?.()
      server.close(() => resolve())
    }),
  }
}
