// The model route of a person's dsh, without the deployment's keys.
//
// The LiteLLM keys (LITELLM_API_KEY, and SECOND_MODEL_API_KEY, VOICE_API_KEY when they go to the
// same LiteLLM) stay in the gate. A person's dsh, and every command its agent runs,
// gets instead this loopback route and a key of its own for each of them: a random token the gate
// maps to the person and to the key it stands for. The gate puts the real key on the request and
// passes it, and the answer, through as they are (streams included). A person who copies their
// token out has nothing that works from outside the container, and their tokens die when their
// dsh stops or they are removed.
//
//   VERTEX_MODEL_PROXY_PORT   loopback port of the route (default 3090; "off" turns it off and
//                             hands every dsh the real keys, as before)
//
// The route keeps LiteLLM's path (/v1, say), so a profile row only changes its origin. Rows written
// with the old address are moved by context-sync.mjs (VERTEX_MODEL_ROUTE_KEYS names the keys
// replaced by tokens, LITELLM_PUBLIC_BASE_URL LiteLLM's own addresses), also when
// CONTEXT_SYNC_SECONDS=0.

import crypto from 'node:crypto'
import http from 'node:http'
import https from 'node:https'

// Headers never passed to LiteLLM: the person's token, and what only this hop means.
const DROP = new Set(['host', 'authorization', 'x-api-key', 'api-key', 'connection', 'keep-alive', 'proxy-authorization', 'proxy-connection', 'te', 'upgrade', 'transfer-encoding'])

/**
 * The keys that go to the LiteLLM at LITELLM_BASE_URL, by variable name, that are set.
 * @param env - the gate's environment.
 * @param options - `admin`: also SUBAGENT_API_KEY, the legacy key only admins' agents get (gate/users.mjs ADMIN_ENV).
 * @returns the variable names.
 */
export function proxiedKeys(env, { admin = false } = {}) {
  const names = ['LITELLM_API_KEY', 'SECOND_MODEL_API_KEY']
  // Voice has a route of its own when VOICE_BASE_URL is set; its key then belongs there.
  if (!env.VOICE_BASE_URL) names.push('VOICE_API_KEY')
  if (admin) names.push('SUBAGENT_API_KEY')
  return names.filter((name) => typeof env[name] === 'string' && env[name] !== '')
}

/**
 * The model route. Resolves to null when it is off (VERTEX_MODEL_PROXY_PORT=off, or no
 * LITELLM_BASE_URL), else to `{url, environmentFor(user), revoke(user), close()}`: `environmentFor`
 * is the variables a person's dsh gets in place of the deployment's (the route as LITELLM_BASE_URL,
 * their tokens in place of the keys), `revoke` ends that person's tokens.
 * @param options - `env` (the gate's environment), `log`, and `port` (tests: 0 for any).
 * @returns the route, listening, or null.
 */
export async function createModelProxy({ env = process.env, log = () => {}, port } = {}) {
  const setting = String(env.VERTEX_MODEL_PROXY_PORT ?? '').trim()
  if (setting === 'off' || !env.LITELLM_BASE_URL) return null
  const listenPort = port ?? (setting === '' ? 3090 : Number(setting))
  if (!Number.isInteger(listenPort) || listenPort < 0 || listenPort > 65535) throw new Error(`VERTEX_MODEL_PROXY_PORT is not a port: ${setting}`)
  const target = new URL(env.LITELLM_BASE_URL)
  if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error(`LITELLM_BASE_URL is not an http(s) address: ${env.LITELLM_BASE_URL}`)
  const keys = proxiedKeys(env, { admin: true })
  const tokens = new Map() // token -> {login, key}
  const byLogin = new Map() // login -> {key name -> token}

  const server = http.createServer((req, res) => {
    const fail = (status, error) => {
      if (res.headersSent) return void res.destroy()
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ error: { message: error } }))
    }
    // Never a page of a browser.
    if (req.headers.origin !== undefined) return fail(404, 'Not found.')
    const given = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || String(req.headers['x-api-key'] ?? '')
    const who = given.length === 64 ? tokens.get(given) : undefined
    if (!who) return fail(401, 'This model key is not valid here.')
    const headers = {}
    for (const [name, value] of Object.entries(req.headers)) if (!DROP.has(name)) headers[name] = value
    headers.authorization = `Bearer ${env[who.key]}`
    headers.host = target.host
    const up = (target.protocol === 'https:' ? https : http).request({
      protocol: target.protocol, hostname: target.hostname, port: target.port || undefined,
      method: req.method, path: req.url, headers,
    }, (answer) => {
      const out = { ...answer.headers }
      delete out.connection
      delete out['keep-alive']
      res.writeHead(answer.statusCode ?? 502, out)
      answer.pipe(res)
      answer.on('error', () => res.destroy())
    })
    up.on('error', (e) => {
      log(`model route: LiteLLM did not answer @${who.login}: ${e.message}`)
      fail(502, 'The model service did not answer.')
    })
    // The person closed the request (a stopped turn): LiteLLM's stream is closed with it.
    res.on('close', () => { if (!res.writableFinished) up.destroy() })
    req.pipe(up)
  })
  // Model streams stay silent for minutes while a long prompt is read: no timeout of our own.
  server.requestTimeout = 0
  server.headersTimeout = 30_000
  server.keepAliveTimeout = 5_000
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(listenPort, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  const url = origin + target.pathname.replace(/\/+$/, '')
  log(`model route: ${url} for every dsh; ${keys.join(', ') || 'no key'} stay${keys.length === 1 ? 's' : ''} in the gate`)

  function environmentFor(user) {
    const mine = byLogin.get(user.login) ?? {}
    byLogin.set(user.login, mine)
    const out = { LITELLM_BASE_URL: url }
    const mineKeys = proxiedKeys(env, { admin: user.role === 'admin' })
    for (const key of mineKeys) {
      if (!mine[key]) {
        mine[key] = crypto.randomBytes(32).toString('hex')
        tokens.set(mine[key], { login: user.login, key })
      }
      out[key] = mine[key]
    }
    // context-sync.mjs moves every provider row that names one of these keys (apiKeyEnv) and is still on
    // one of LiteLLM's own addresses to the route: with a token in place of the key it works nowhere else.
    out.VERTEX_MODEL_ROUTE_KEYS = mineKeys.join(',')
    out.LITELLM_PUBLIC_BASE_URL = [...new Set([...(env.LITELLM_PUBLIC_BASE_URL ?? '').split(','), env.LITELLM_BASE_URL].map((s) => s.trim()).filter(Boolean))].join(',')
    return out
  }

  function revoke(user) {
    for (const token of Object.values(byLogin.get(user.login) ?? {})) tokens.delete(token)
    byLogin.delete(user.login)
  }

  return { url, environmentFor, revoke, close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()) }) }
}
