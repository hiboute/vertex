// The talk route (gate/talk-route.mjs): a person's dsh opens a voice conversation with its own
// token, the service sees the deployment's key, and nothing else reaches it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import { createTalkRoute } from './talk-route.mjs'

const { WebSocketServer, WebSocket } = createRequire(import.meta.url)('ws')

/** A voice service that wants `key` and sends back what it gets. */
async function fakeService(key) {
  const asked = []
  const server = http.createServer((req, res) => {
    if (req.url !== '/v1/realtime/voices' || req.headers.authorization !== `Bearer ${key}`) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"default":"Ada","voices":[{"id":"1","name":"Ada"}]}')
  })
  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    asked.push({ url: req.url, headers: req.headers })
    if (req.headers.authorization !== `Bearer ${key}`) return void socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send('hello')
      ws.on('message', (data, binary) => ws.send(data, { binary }))
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { base: `http://127.0.0.1:${server.address().port}/v1/`, asked, wss, close: () => { for (const c of wss.clients) c.terminate(); server.close() } }
}
/** The first message, or the HTTP status of a refusal. */
const opened = (url, options) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url, options)
  ws.once('message', (data) => resolve({ ws, first: String(data) }))
  ws.once('unexpected-response', (_req, res) => { let body = ''; res.on('data', (d) => { body += d }); res.on('end', () => resolve({ status: res.statusCode, body })) })
  ws.once('error', reject)
})
const bearer = (token) => ({ headers: { authorization: `Bearer ${token}`, cookie: 'secret=1' } })

test('off without an address, or with one nobody can use', async () => {
  const said = []
  assert.equal(await createTalkRoute({ env: {} }), null)
  assert.equal(await createTalkRoute({ env: { TALK_BASE_URL: 'voice' }, log: (l) => said.push(l) }), null)
  assert.equal(await createTalkRoute({ env: { TALK_BASE_URL: 'ftp://voice.example.com' }, log: (l) => said.push(l) }), null)
  assert.equal(said.length, 2)
})

test("a person's token opens a conversation with the deployment's key", async (t) => {
  const service = await fakeService('sk-real')
  t.after(service.close)
  const said = []
  const route = await createTalkRoute({ env: { TALK_BASE_URL: service.base, TALK_API_KEY: 'sk-real' }, log: (l) => said.push(l) })
  t.after(() => route.close())
  const ada = route.environmentFor({ login: 'ada' }), bob = route.environmentFor({ login: 'bob' })
  assert.match(ada.VERTEX_TALK_URL, /^ws:\/\/127\.0\.0\.1:\d+\/realtime$/)
  assert.match(ada.VERTEX_TALK_TOKEN, /^[a-f0-9]{64}$/)
  assert.notEqual(ada.VERTEX_TALK_TOKEN, bob.VERTEX_TALK_TOKEN)
  assert.deepEqual(route.environmentFor({ login: 'ada' }), ada, 'the same while their dsh runs')

  const { ws, first } = await opened(ada.VERTEX_TALK_URL, bearer(ada.VERTEX_TALK_TOKEN))
  assert.equal(first, 'hello')
  const echo = new Promise((r) => ws.once('message', (data, binary) => r([Buffer.from(data), binary])))
  ws.send(Buffer.alloc(70_000, 7))
  const [back, binary] = await echo
  assert.equal(binary, true)
  assert.equal(back.length, 70_000)
  assert.equal(service.asked[0].url, '/v1/realtime')
  assert.equal(service.asked[0].headers.cookie, undefined, "never the person's cookies")
  assert.doesNotMatch(JSON.stringify(service.asked), new RegExp(ada.VERTEX_TALK_TOKEN))
  assert.doesNotMatch(said.join('\n'), /sk-real/)

  // Their dsh stopped: the conversation ends and the token opens nothing more.
  const closed = new Promise((r) => ws.once('close', r))
  route.revoke({ login: 'ada' })
  await closed
  assert.equal((await opened(ada.VERTEX_TALK_URL, bearer(ada.VERTEX_TALK_TOKEN))).status, 401)
  assert.equal((await opened(bob.VERTEX_TALK_URL, bearer(bob.VERTEX_TALK_TOKEN))).first, 'hello')
})

test('refuses a page, another path and a missing token; says when the service refuses or is away', async (t) => {
  const service = await fakeService('sk-other')
  const route = await createTalkRoute({ env: { TALK_BASE_URL: service.base, TALK_API_KEY: 'sk-real' } })
  t.after(() => route.close())
  const { VERTEX_TALK_URL: url, VERTEX_TALK_TOKEN: token } = route.environmentFor({ login: 'ada' })
  assert.equal((await opened(url, { ...bearer(token), origin: 'https://evil.example.com' })).status, 404)
  assert.equal((await opened(url.replace('/realtime', '/other'), bearer(token))).status, 404)
  assert.equal((await opened(url)).status, 401)
  assert.equal(service.asked.length, 0, 'none of them reached the service')
  assert.deepEqual(await opened(url, bearer(token)), { status: 502, body: 'The voice service did not accept the conversation.' })
  service.close()
  assert.deepEqual(await opened(url, bearer(token)), { status: 502, body: 'The voice service did not answer.' })
})

test('the list of voices, with the same token', async (t) => {
  const service = await fakeService('real-key')
  const route = await createTalkRoute({ env: { TALK_BASE_URL: service.base, TALK_API_KEY: 'real-key' } })
  const wrong = await createTalkRoute({ env: { TALK_BASE_URL: service.base, TALK_API_KEY: 'other' } })
  t.after(() => { service.close(); return Promise.all([route.close(), wrong.close()]) })
  const ask = (r, headers) => { const e = r.environmentFor({ login: 'ada' }); return fetch(e.VERTEX_TALK_URL.replace(/^ws/, 'http') + '/voices', { headers: { authorization: `Bearer ${e.VERTEX_TALK_TOKEN}`, ...headers } }) }
  assert.deepEqual(await (await ask(route)).json(), { default: 'Ada', voices: [{ id: '1', name: 'Ada' }] })
  assert.equal((await ask(route, { authorization: 'Bearer no' })).status, 401)
  assert.equal((await ask(route, { origin: 'https://evil.example.com' })).status, 404)
  assert.equal((await ask(wrong)).status, 404)
})

test('TALK_USERS: only the people it names may talk', async (t) => {
  const route = await createTalkRoute({ env: { TALK_BASE_URL: 'http://127.0.0.1:9/v1', TALK_USERS: ' Ada, carol ' } })
  t.after(() => route.close())
  assert.match(route.environmentFor({ login: 'ada' }).VERTEX_TALK_TOKEN, /^[a-f0-9]{64}$/)
  assert.deepEqual(route.environmentFor({ login: 'bob' }), {})
})
