// The model route of a person's dsh (gate/model-proxy.mjs): a person's token works only through the
// gate, which puts the deployment's key on the request; the key itself is never handed out.
import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

import { createModelProxy, proxiedKeys } from './model-proxy.mjs'

async function fakeLiteLLM() {
  const seen = []
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      seen.push({ url: req.url, method: req.method, authorization: req.headers.authorization, xApiKey: req.headers['x-api-key'], body })
      if (req.url === '/v1/stream') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: one\n\n')
        setTimeout(() => res.end('data: two\n\n'), 50)
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { seen, base: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() }
}

const call = (url, { token, method = 'POST', body = '{}', headers = {} } = {}) => fetch(url, { method, body: method === 'GET' ? undefined : body, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } })

test('which keys stay in the gate', () => {
  assert.deepEqual(proxiedKeys({ LITELLM_API_KEY: 'a', SECOND_MODEL_API_KEY: 'b', VOICE_API_KEY: 'c', SUBAGENT_API_KEY: 'd' }), ['LITELLM_API_KEY', 'SECOND_MODEL_API_KEY', 'VOICE_API_KEY'])
  // Voice with a route of its own keeps its key for that route.
  assert.deepEqual(proxiedKeys({ LITELLM_API_KEY: 'a', VOICE_API_KEY: 'c', VOICE_BASE_URL: 'http://voice' }), ['LITELLM_API_KEY'])
  assert.deepEqual(proxiedKeys({ LITELLM_API_KEY: 'a', SECOND_MODEL_API_KEY: '' }), ['LITELLM_API_KEY'])
  assert.deepEqual(proxiedKeys({ LITELLM_API_KEY: 'a', SUBAGENT_API_KEY: 'd' }, { admin: true }), ['LITELLM_API_KEY', 'SUBAGENT_API_KEY'])
})

test('off without a model route, or when turned off', async () => {
  assert.equal(await createModelProxy({ env: {} }), null)
  assert.equal(await createModelProxy({ env: { LITELLM_BASE_URL: 'http://x/v1', VERTEX_MODEL_PROXY_PORT: 'off' } }), null)
  await assert.rejects(createModelProxy({ env: { LITELLM_BASE_URL: 'http://x/v1', VERTEX_MODEL_PROXY_PORT: 'nope' } }), /not a port/)
})

test("a person's token reaches LiteLLM with the deployment's key, and only theirs", async (t) => {
  const up = await fakeLiteLLM()
  t.after(up.close)
  const env = { LITELLM_BASE_URL: up.base, LITELLM_API_KEY: 'sk-real-main', SECOND_MODEL_API_KEY: 'sk-real-second', LITELLM_PUBLIC_BASE_URL: 'https://litellm.example/v1' }
  const proxy = await createModelProxy({ env, port: 0 })
  t.after(() => proxy.close())
  const alice = proxy.environmentFor({ login: 'alice' })
  const bob = proxy.environmentFor({ login: 'bob' })

  // No real key in what a dsh gets; the route keeps LiteLLM's path; LiteLLM's own address is an old one now.
  assert.match(alice.LITELLM_BASE_URL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
  for (const value of Object.values(alice)) assert.doesNotMatch(value, /sk-real/)
  assert.match(alice.LITELLM_API_KEY, /^[a-f0-9]{64}$/)
  assert.notEqual(alice.LITELLM_API_KEY, bob.LITELLM_API_KEY)
  assert.notEqual(alice.LITELLM_API_KEY, alice.SECOND_MODEL_API_KEY)
  assert.equal(alice.LITELLM_PUBLIC_BASE_URL, `https://litellm.example/v1,${up.base}`)
  // The same tokens for as long as they are not revoked.
  assert.equal(proxy.environmentFor({ login: 'alice' }).LITELLM_API_KEY, alice.LITELLM_API_KEY)

  const res = await call(`${alice.LITELLM_BASE_URL}/chat/completions`, { token: alice.LITELLM_API_KEY, body: '{"model":"spark"}' })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true })
  assert.deepEqual(up.seen.at(-1), { url: '/v1/chat/completions', method: 'POST', authorization: 'Bearer sk-real-main', xApiKey: undefined, body: '{"model":"spark"}' })

  // Each token stands for its own key; x-api-key works as well as a bearer.
  await call(`${alice.LITELLM_BASE_URL}/models`, { method: 'GET', headers: { 'x-api-key': alice.SECOND_MODEL_API_KEY } })
  assert.equal(up.seen.at(-1).authorization, 'Bearer sk-real-second')
  assert.equal(up.seen.at(-1).xApiKey, undefined)

  // Streams pass as they come.
  const stream = await call(`${alice.LITELLM_BASE_URL}/stream`, { token: bob.LITELLM_API_KEY })
  assert.equal(await stream.text(), 'data: one\n\ndata: two\n\n')

  // Refused: no token, a wrong one, the real key itself, a browser page.
  const before = up.seen.length
  assert.equal((await call(`${alice.LITELLM_BASE_URL}/chat/completions`)).status, 401)
  assert.equal((await call(`${alice.LITELLM_BASE_URL}/chat/completions`, { token: 'f'.repeat(64) })).status, 401)
  assert.equal((await call(`${alice.LITELLM_BASE_URL}/chat/completions`, { token: 'sk-real-main' })).status, 401)
  assert.equal((await call(`${alice.LITELLM_BASE_URL}/chat/completions`, { token: alice.LITELLM_API_KEY, headers: { origin: 'https://evil.example' } })).status, 404)
  assert.equal(up.seen.length, before)

  // Revoked (their dsh stopped, or they were removed): their tokens stop working, not the others'.
  proxy.revoke({ login: 'alice' })
  assert.equal((await call(`${alice.LITELLM_BASE_URL}/chat/completions`, { token: alice.LITELLM_API_KEY })).status, 401)
  assert.equal((await call(`${alice.LITELLM_BASE_URL}/chat/completions`, { token: bob.LITELLM_API_KEY })).status, 200)
  assert.notEqual(proxy.environmentFor({ login: 'alice' }).LITELLM_API_KEY, alice.LITELLM_API_KEY)
})

test('LiteLLM down: a 502 the provider can report', async (t) => {
  const proxy = await createModelProxy({ env: { LITELLM_BASE_URL: 'http://127.0.0.1:1/v1', LITELLM_API_KEY: 'k' }, port: 0 })
  t.after(() => proxy.close())
  const mine = proxy.environmentFor({ login: 'carol' })
  const res = await call(`${mine.LITELLM_BASE_URL}/chat/completions`, { token: mine.LITELLM_API_KEY })
  assert.equal(res.status, 502)
})

test('an admin also gets a token for the legacy key, and every dsh is told which keys are tokens', async (t) => {
  const proxy = await createModelProxy({ env: { LITELLM_BASE_URL: 'http://127.0.0.1:1/v1', LITELLM_API_KEY: 'k', SUBAGENT_API_KEY: 's' }, port: 0 })
  t.after(() => proxy.close())
  const admin = proxy.environmentFor({ login: 'ada', role: 'admin' })
  const member = proxy.environmentFor({ login: 'max', role: 'member' })
  assert.equal(admin.VERTEX_MODEL_ROUTE_KEYS, 'LITELLM_API_KEY,SUBAGENT_API_KEY')
  assert.match(admin.SUBAGENT_API_KEY, /^[0-9a-f]{64}$/)
  assert.equal(member.VERTEX_MODEL_ROUTE_KEYS, 'LITELLM_API_KEY')
  assert.equal(member.SUBAGENT_API_KEY, undefined)
})
