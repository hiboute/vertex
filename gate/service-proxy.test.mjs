// A plugin's own program, end to end (gate/declared-gate.mjs, gate/services.mjs, kit/attest.js): a
// plugin folder whose block declares a "service" and a proxy "at" its own address, loaded as the
// gate loads it, in front of a stand-in program that verifies the gate's word with the kit.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { blockHash, createDeclaredGate, validateBlock } from './declared-gate.mjs'
import { loadPlugins, readManifest } from './plugins.mjs'
import { createServices } from './services.mjs'

const KIT_ATTEST = fileURLToPath(new URL('../kit/attest.js', import.meta.url))
const ORIGIN = 'https://harness.example'
const BLOCK = () => ({
  schema: 1,
  audience: 'admins',
  requires: ['STEEL_API_URL'],
  service: { name: 'Steel panel', entry: 'service.mjs', env: ['STEEL_API_URL'] },
  proxy: [{ at: '/api/steel-browser', except: ['/snapshot'], name: 'Steel panel', target: { service: true }, attest: { claims: ['id', 'login', 'role', 'accessEmail'] }, maxBody: 64, idleTimeout: 0 }],
})

// The stand-in program: it believes the gate's word and nothing else, as a plugin's would.
const PROGRAM = `
import http from 'node:http'
import { replayCache, verifyAttest } from './attest.js'
const seen = replayCache()
let closed = 0
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    let who
    try {
      who = verifyAttest(process.env.VERTEX_ATTEST_KEY, req.headers['x-vertex-attest'], { aud: process.env.VERTEX_SERVICE_ID, method: req.method, path: req.url, body, seen })
    } catch (e) {
      res.writeHead(401, { 'content-type': 'application/json' })
      return void res.end(JSON.stringify({ reason: e.reason }))
    }
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/crash') { res.end('bye'); return void setImmediate(() => process.exit(3)) }
    if (url.pathname === '/own-401') { res.writeHead(401); return void res.end('no') }
    if (url.pathname === '/teapot') { res.writeHead(418, { 'set-cookie': 'program=1', 'x-program': 'yes', 'content-type': 'text/plain' }); return void res.end('short and stout') }
    if (url.pathname === '/closed') return void res.end(String(closed))
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      res.write('data: one\\n\\n')
      const timer = setInterval(() => res.write('data: more\\n\\n'), 25)
      return void res.on('close', () => { clearInterval(timer); closed++ })
    }
    res.writeHead(req.method === 'HEAD' ? 204 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ who, method: req.method, url: req.url, headers: req.headers, body: body.toString('utf8'), pid: process.pid, api: process.env.STEEL_API_URL }))
  })
}).listen(process.env.VERTEX_SERVICE_SOCKET)
`

const PEOPLE = {
  admin: { id: 4242, login: 'ada', role: 'admin' },
  member: { id: 7, login: 'bob', role: 'member' },
  unknown: { id: null, login: 'new', role: 'admin' },
}

/** A plugin as installed, the gate's plugins in front of it, and an HTTP server that asks them as gate.mjs does: what they leave is answered by a stand-in dsh. */
async function world(t, { block = BLOCK(), backoff = { min: 150, max: 300, stable: 60_000 } } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsp-'))
  // As root the program is another user: it reads its folder as it would the image's.
  fs.chmodSync(root, 0o755)
  const dir = path.join(root, 'steel')
  fs.mkdirSync(path.join(dir, 'steel-browser'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'steel', name: 'Steel browser', bundles: ['steel-browser'], env: { admins: ['STEEL_API_URL', 'STEEL_VIEWER_URL'] } }))
  fs.writeFileSync(path.join(dir, 'steel-browser', 'package.json'), JSON.stringify({ name: '@local/steel-browser', vertex: block }))
  fs.writeFileSync(path.join(dir, 'service.mjs'), PROGRAM)
  fs.copyFileSync(KIT_ATTEST, path.join(dir, 'attest.js'))
  const w = { approved: blockHash(block), logged: [], errors: [], access: { ok: true, email: null } }
  const env = { PATH: process.env.PATH, STEEL_API_URL: 'http://steel:3000', GATE_ONLY_SECRET: 'never' }
  w.services = createServices({ env, dir: path.join(root, 'run'), log: (l) => w.logged.push(l), backoff })
  w.set = await loadPlugins({
    manifests: [readManifest(dir)], ctx: { log: (l) => w.logged.push(l) }, onError: (m, e, what) => w.errors.push(`${m.id} (${what}): ${e.message}`),
    declared: { ids: new Set(), approved: () => w.approved, env, services: w.services, boot: 'boot-test', stripped: (name) => name.startsWith('x-harness-verified-') },
  })
  w.part = w.set.declared()[0]
  const server = http.createServer(async (req, res) => {
    const user = PEOPLE[req.headers['x-test-as'] ?? 'admin'] ?? null
    const access = req.headers['x-test-as'] === 'token' ? { ok: true, service: true } : w.access
    if (await w.set.route(req, res, { user: req.headers['x-test-as'] === 'token' ? PEOPLE.admin : user, access, origin: ORIGIN })) return
    res.writeHead(200, { 'x-from': 'dsh' })
    res.end(`dsh ${req.url}`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  w.port = server.address().port
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await w.services.stopAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  /** One request to the gate: `{status, headers, text, json}`. `body` may be a string, or a list of pieces sent without a length. */
  w.ask = (url, { method = 'GET', headers = {}, body, as } = {}) => new Promise((resolve, reject) => {
    const write = method !== 'GET' && method !== 'HEAD'
    const req = http.request({ host: '127.0.0.1', port: w.port, path: url, method, agent: false, headers: { ...(write ? { origin: ORIGIN, 'x-harness': '1' } : {}), ...(typeof body === 'string' && write ? { 'content-length': Buffer.byteLength(body) } : {}), ...(as ? { 'x-test-as': as } : {}), ...headers } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }) })
      res.on('error', reject)
    })
    req.on('error', reject)
    if (Array.isArray(body)) { for (const piece of body) req.write(piece); req.end() } else req.end(body)
  })
  /** Asks until the program answers: it is started with the plugins, and listens a moment later. */
  w.up = async (url = '/api/steel-browser/hello') => {
    const end = Date.now() + 15_000
    for (;;) {
      const out = await w.ask(url)
      if (out.status === 200) return out
      assert.equal(out.status, 503, out.text)
      if (Date.now() > end) throw new Error(`the program did not come up: ${w.logged.join('\n')}`)
      await new Promise((r) => setTimeout(r, 30))
    }
  }
  return w
}
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (what, fn, ms = 10_000) => {
  const end = Date.now() + ms
  for (;;) {
    const out = await fn()
    if (out) return out
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('the program is started with the plugins and told who asks: the word verifies with the kit, with the claims the block asked for', async (t) => {
  const w = await world(t)
  assert.deepEqual(w.errors, [])
  // Nothing runs before the plugins start; then the program does, from the plugin's folder, with its listed env.
  assert.equal(w.services.status('steel').state, 'stopped')
  w.set.start()
  assert.equal(w.services.status('steel').state, 'running')
  const first = await w.up('/api/steel-browser/sessions/abc?live=1&x=%2F')
  // The program got here only because verifyAttest took the header: key, audience, time, method, path, body.
  const { who } = first.json
  assert.deepEqual(Object.keys(who).sort(), ['aud', 'b', 'boot', 'iat', 'id', 'iss', 'jti', 'login', 'm', 'p', 'role', 'sub', 'via'])
  assert.deepEqual([who.iss, who.aud, who.sub, who.id, who.login, who.role, who.boot, who.m], ['vertex-gate', 'steel', '4242', 4242, 'ada', 'admin', 'boot-test', 'GET'])
  // Its path is the one below the block's address, with the query as it was: what the word signs is what the program receives.
  assert.equal(who.p, '/sessions/abc?live=1&x=%2F')
  assert.equal(first.json.url, '/sessions/abc?live=1&x=%2F')
  assert.ok(Math.abs(who.iat - Date.now() / 1000) < 30)
  assert.equal(first.json.api, 'http://steel:3000')
  // The bare address is the program's "/".
  assert.equal((await w.ask('/api/steel-browser')).json.url, '/')
  assert.equal((await w.ask('/api/steel-browser/?a=1')).json.url, '/?a=1')
  // The Access email is said only when Cloudflare Access verified it.
  w.access = { ok: true, email: 'ada@example.com', verifiedEmail: true }
  assert.equal((await w.ask('/api/steel-browser/me')).json.who.accessEmail, 'ada@example.com')
  w.access = { ok: true, email: 'local' }
  assert.equal('accessEmail' in (await w.ask('/api/steel-browser/me')).json.who, false)
  // A write: the body reaches the program whole, and its hash is part of the word (a wrong one would be a 401, so a 502).
  const post = await w.ask('/api/steel-browser/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"url":"https://example.com"}' })
  assert.equal(post.status, 200)
  assert.deepEqual([post.json.method, post.json.body, post.json.who.m, post.json.who.p], ['POST', '{"url":"https://example.com"}', 'POST', '/open'])
  // Each request has a word of its own: the same write twice is two words, and both are taken.
  const again = await w.ask('/api/steel-browser/open', { method: 'POST', body: '{"url":"https://example.com"}' })
  assert.equal(again.status, 200)
  assert.notEqual(again.json.who.jti, post.json.who.jti)
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await w.ask('/api/steel-browser/thing', { method, body: 'x' })).json.who.m, method)
  assert.equal((await w.ask('/api/steel-browser/thing', { method: 'HEAD' })).status, 204)
  // A person the harness has no GitHub number for is not vouched for.
  const unknown = await w.ask('/api/steel-browser/me', { as: 'unknown' })
  assert.deepEqual([unknown.status, unknown.json.error], [403, 'The harness does not know your GitHub account yet: sign in again.'])
})

test('only the claims the block asks for are said', async (t) => {
  const block = BLOCK()
  block.proxy[0].attest.claims = ['role']
  const w = await world(t, { block })
  w.set.start()
  w.access = { ok: true, email: 'ada@example.com', verifiedEmail: true }
  const { who } = (await w.up()).json
  assert.deepEqual(Object.keys(who).sort(), ['aud', 'b', 'boot', 'iat', 'iss', 'jti', 'm', 'p', 'role', 'sub', 'via'])
  assert.deepEqual([who.sub, who.role], ['4242', 'admin'])
})

test('who may ask: admins; anyone else gets "not found", and what the block leaves to the dsh goes there whoever asks', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  for (const as of ['member', 'nobody', 'token']) {
    const out = await w.ask('/api/steel-browser/sessions', { as })
    assert.deepEqual([out.status, out.json, out.headers['x-from']], [404, { error: 'not found' }, undefined], as)
    // Not found for a write too, before anything else is said about it.
    assert.equal((await w.ask('/api/steel-browser/open', { as, method: 'POST', body: 'x'.repeat(500), headers: { origin: 'https://evil.example' } })).status, 404, as)
  }
  // "except": the person's own dsh answers, for an admin and for anyone else alike.
  for (const as of ['admin', 'member']) {
    for (const url of ['/api/steel-browser/snapshot', '/api/steel-browser/snapshot/abc?x=1']) {
      const out = await w.ask(url, { as })
      assert.deepEqual([out.status, out.headers['x-from'], out.text], [200, 'dsh', `dsh ${url}`], `${as} ${url}`)
    }
    assert.equal((await w.ask('/api/steel-browser/snapshot', { as, method: 'POST', body: 'x'.repeat(500), headers: { origin: 'https://evil.example' } })).headers['x-from'], 'dsh')
  }
  // A name that only starts like an excepted one is not excepted; an address that only starts like the block's is not the block's.
  assert.equal((await w.ask('/api/steel-browser/snapshots')).json.url, '/snapshots')
  assert.equal((await w.ask('/api/steel-browser/snapshots', { as: 'member' })).status, 404)
  for (const url of ['/api/steel-browser-other/x', '/api/steel', '/api/workbench/feed', '/']) assert.equal((await w.ask(url, { as: 'member' })).headers['x-from'], 'dsh', url)
  // No path climbs out of the program's own space, however it is written: refused, or not the block's address at all
  // (an address that reads as another once its dots are resolved is that other address, the dsh's).
  for (const url of ['/api/steel-browser/a/%2e%2e%2f%2e%2e/b', '/api/steel-browser/a%5c..%5cb', '/api/steel-browser/%252e%252e/x', '/api/steel-browser/a/..%2f..%2fb']) {
    const out = await w.ask(url)
    assert.deepEqual([out.status, out.json], [400, { error: 'Bad path' }], url)
  }
  for (const url of ['/api/steel-browser/%2e%2e/secret', '/api/steel-browser/../workbench/feed', '/api/steel-browser/x/%2E%2E/%2E%2E/workbench']) assert.equal((await w.ask(url)).headers['x-from'], 'dsh', url)
})

test('of a request, the program gets a short list of headers and the gate\'s word: no cookie, no sign-in, nothing forged', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const sent = {
    accept: 'application/json', 'accept-language': 'fr', 'content-type': 'application/json', 'last-event-id': '41', range: 'bytes=0-9', 'if-none-match': '"abc"',
    cookie: 'harness_session=secret; other=1', authorization: 'Bearer browser-token', 'proxy-authorization': 'Basic eA==',
    'x-harness': '1', 'x-harness-waits': '1', 'x-harness-verified-email': 'eve@example.com', 'x-harness-verified-user': 'eve',
    'cf-access-jwt-assertion': 'a.b.c', 'cf-connecting-ip': '203.0.113.9', 'cf-ray': 'abc', 'cf-access-client-secret': 's',
    'x-vertex-attest': 'v1.eyJzdWIiOiIxIiwicm9sZSI6ImFkbWluIn0.forged', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-host': 'evil.example', 'x-real-ip': '203.0.113.9',
    'x-steel-human': 'eve', 'user-agent': 'browser', referer: 'https://harness.example/', origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'if-modified-since': 'Mon, 01 Jan 2024 00:00:00 GMT',
  }
  const post = await w.ask('/api/steel-browser/open', { method: 'POST', headers: sent, body: '{"a":1}' })
  assert.equal(post.status, 200)
  const got = post.json.headers
  assert.deepEqual(Object.keys(got).sort(), ['accept', 'accept-language', 'connection', 'content-length', 'content-type', 'host', 'if-none-match', 'last-event-id', 'range', 'x-vertex-attest'])
  assert.deepEqual([got.accept, got['accept-language'], got['content-type'], got['last-event-id'], got.range, got['if-none-match'], got['content-length']], ['application/json', 'fr', 'application/json', '41', 'bytes=0-9', '"abc"', '7'])
  // The word is the gate's own, about the person the gate knows: the browser's was dropped, not passed on, not merged.
  assert.notEqual(got['x-vertex-attest'], sent['x-vertex-attest'])
  assert.deepEqual([post.json.who.sub, post.json.who.login], ['4242', 'ada'])
  // A reading: the same list, and no length for a body that is not sent.
  const get = await w.ask('/api/steel-browser/list', { headers: { ...sent, 'content-length': '0' } })
  assert.deepEqual(Object.keys(get.json.headers).sort(), ['accept', 'accept-language', 'connection', 'content-type', 'host', 'if-none-match', 'last-event-id', 'range', 'x-vertex-attest'])
  // A length the browser claims is replaced by the length of what the gate read and signed.
  const lied = await w.ask('/api/steel-browser/open', { method: 'POST', body: ['{"a"', ':1}'] })
  assert.deepEqual([lied.status, lied.json.headers['content-length'], lied.json.body, 'transfer-encoding' in lied.json.headers], [200, '7', '{"a":1}', false])
  // The answer: as the program gave it, but its cookies.
  const teapot = await w.ask('/api/steel-browser/teapot')
  assert.deepEqual([teapot.status, teapot.text, teapot.headers['x-program'], teapot.headers['content-type'], teapot.headers['set-cookie']], [418, 'short and stout', 'yes', 'text/plain', undefined])
  // A 401 of the program is never the browser's sign-in being refused: it is the harness and its program not agreeing.
  const refused = await w.ask('/api/steel-browser/own-401')
  assert.deepEqual([refused.status, refused.json], [502, { error: 'Steel panel refused the harness\'s word for who asks.' }])
})

test('a write must come from the harness\'s own pages: its Origin and its header, or it is refused before the program hears of it', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const before = (await w.ask('/api/steel-browser/closed')).status
  assert.equal(before, 200)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    for (const [headers, why] of [
      [{ origin: 'https://evil.example', 'x-harness': '1' }, 'another site'],
      [{ origin: undefined, 'x-harness': '1' }, 'no Origin'],
      [{ origin: 'null', 'x-harness': '1' }, 'a sandboxed page'],
      [{ origin: `${ORIGIN}.evil.example`, 'x-harness': '1' }, 'a look-alike'],
      [{ origin: ORIGIN, 'x-harness': undefined }, 'no header'],
      [{ origin: ORIGIN, 'x-harness': 'true' }, 'another header value'],
    ]) {
      const clean = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined))
      const req = await new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port: w.port, path: '/api/steel-browser/open', method, agent: false, headers: clean }, (res) => { let text = ''; res.on('data', (c) => { text += c }); res.on('end', () => resolve({ status: res.statusCode, text })) })
        r.on('error', reject)
        r.end('{}')
      })
      assert.deepEqual([req.status, JSON.parse(req.text)], [403, { error: 'Cross-site request refused.' }], `${method}: ${why}`)
    }
  }
  assert.equal((await w.ask('/api/steel-browser/open', { method: 'POST', body: '{}' })).status, 200)
  // A reading needs neither: a link, an image or an EventSource sends none.
  assert.equal((await w.ask('/api/steel-browser/list', { headers: { origin: 'https://evil.example' } })).status, 200)
})

test('a write carries at most what the block says: one byte more is refused, said or not', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  const exact = await w.ask('/api/steel-browser/open', { method: 'POST', body: 'x'.repeat(64) })
  assert.deepEqual([exact.status, exact.json.body.length], [200, 64])
  const said = await w.ask('/api/steel-browser/open', { method: 'POST', body: 'x'.repeat(65) })
  assert.deepEqual([said.status, said.json, said.headers.connection], [413, { error: 'Steel panel takes at most 64 bytes per request.' }, 'close'])
  // Without a length, in pieces: refused as soon as it is past the limit.
  const pieces = await w.ask('/api/steel-browser/open', { method: 'POST', body: ['x'.repeat(40), 'x'.repeat(25)] })
  assert.deepEqual([pieces.status, pieces.json], [413, { error: 'Steel panel takes at most 64 bytes per request.' }])
  const many = await w.ask('/api/steel-browser/open', { method: 'POST', body: Array.from({ length: 8 }, () => 'x'.repeat(8)) })
  assert.deepEqual([many.status, many.json.body.length], [200, 64])
  // The checks come in this order: who asks, where the write comes from, then its size.
  assert.equal((await w.ask('/api/steel-browser/open', { method: 'POST', body: 'x'.repeat(500), as: 'member' })).status, 404)
  assert.equal((await w.ask('/api/steel-browser/open', { method: 'POST', body: 'x'.repeat(500), headers: { origin: 'https://evil.example' } })).status, 403)
  // A reading has no body to count.
  assert.equal((await w.ask('/api/steel-browser/list')).status, 200)
})

test('a stream of events passes piece by piece, and the browser going away ends it at the program', async (t) => {
  const w = await world(t)
  w.set.start()
  await w.up()
  assert.equal((await w.ask('/api/steel-browser/closed')).text, '0')
  const req = http.request({ host: '127.0.0.1', port: w.port, path: '/api/steel-browser/events', agent: false, headers: { accept: 'text/event-stream', 'last-event-id': '3' } })
  req.end()
  const res = await new Promise((resolve, reject) => { req.on('response', resolve); req.on('error', reject) })
  assert.deepEqual([res.statusCode, res.headers['content-type'], res.headers['cache-control']], [200, 'text/event-stream', 'no-cache'])
  // The first event is read while the stream is open, then more: nothing is held back until an end that never comes.
  const pieces = []
  await new Promise((resolve) => res.on('data', (c) => { pieces.push(String(c)); if (pieces.join('').includes('data: more\n\ndata: more\n\n')) resolve() }))
  assert.ok(pieces.join('').startsWith('data: one\n\n'))
  assert.ok(pieces.length >= 2, 'in pieces')
  // The block says the stream is never given up on for being quiet (idleTimeout 0); the browser leaving ends it.
  req.destroy()
  await until('the program to see the stream closed', async () => (await w.ask('/api/steel-browser/closed')).text === '1')
})

test('while the program is down the answer is "try again": after a crash, until it is back with a new key', async (t) => {
  const w = await world(t, { backoff: { min: 400, max: 400, stable: 60_000 } })
  w.set.start()
  const first = await w.up()
  const key = w.services.endpoint('steel').key
  assert.equal((await w.ask('/api/steel-browser/crash')).text, 'bye')
  await until('the crash', () => w.services.status('steel').state === 'waiting')
  const down = await w.ask('/api/steel-browser/sessions')
  assert.deepEqual([down.status, down.headers['retry-after'], down.json, down.headers['cache-control']], [503, '5', { error: 'Steel panel is starting: try again in a few seconds.' }, 'no-store'])
  // A write too: nothing is kept to be sent later.
  assert.equal((await w.ask('/api/steel-browser/open', { method: 'POST', body: '{}' })).status, 503)
  // Back by itself, as another process with another key: the word signed for it verifies there.
  const back = await w.up()
  assert.notEqual(back.json.pid, first.json.pid)
  assert.notEqual(w.services.endpoint('steel').key, key)
  assert.equal(back.json.who.sub, '4242')
  assert.equal(w.services.status('steel').restarts, 1)
})

test('a program that runs but does not listen yet, or no supervisor at all, is "try again" too', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsp-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'service.mjs'), '')
  const block = BLOCK()
  const spec = validateBlock(block)
  const key = Buffer.alloc(32, 1).toString('base64url')
  const started = []
  const fake = (endpoint) => ({ endpoint: () => endpoint, status: () => ({ state: started.length ? 'running' : 'stopped' }), start: (id, how) => { started.push({ id, ...how }) }, stop: async () => {} })
  const gateOf = (services) => createDeclaredGate({ manifest: { id: 'steel', dir: root }, spec, hash: blockHash(block), env: { STEEL_API_URL: 'http://steel' }, approved: () => blockHash(block), services })
  const ask = async (gate) => {
    const server = http.createServer(async (req, res) => { if (!await gate.handle(req, res, { user: PEOPLE.admin, access: { ok: true }, origin: ORIGIN })) res.end('dsh') })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      return await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path: '/api/steel-browser/x', agent: false }, (res) => { let text = ''; res.on('data', (c) => { text += c }); res.on('end', () => resolve({ status: res.statusCode, retry: res.headers['retry-after'], text })) }).on('error', reject)
      })
    } finally { server.close() }
  }
  // No socket file yet, then a file nothing listens on.
  const missing = await ask(gateOf(fake({ socketPath: path.join(root, 'none.sock'), key })))
  assert.deepEqual([missing.status, missing.retry], [503, '5'])
  // The request started the program, from the plugin's own folder as it is installed, with the block's entry and variables.
  // And with the gate's own answers to what the program may ask it (gate/service-asks.mjs).
  assert.equal(typeof started[0].gate, 'function')
  assert.deepEqual(started.map(({ gate, ...how }) => how), [{ id: 'steel', entry: 'service.mjs', cwd: fs.realpathSync(root), env: ['STEEL_API_URL'] }])
  const dead = http.createServer()
  const sock = path.join(root, 'dead.sock')
  await new Promise((resolve) => dead.listen(sock, resolve))
  // Closed without its file being removed, as a killed program leaves it.
  dead.close()
  fs.writeFileSync(sock, '')
  assert.deepEqual((await ask(gateOf(fake({ socketPath: sock, key })))).status, 503)
  assert.deepEqual((await ask(gateOf(fake(null)))).status, 503)
  assert.deepEqual((await ask(gateOf(null))).status, 503)
})

test('the program follows the block: a withdrawal stops it and gives the address back to the dsh, an approval starts it again', async (t) => {
  const w = await world(t)
  w.set.start()
  const { pid } = (await w.up()).json
  const check = w.set.checks().find((c) => c.id === 'steel-service')
  assert.equal(check.name, 'Steel panel (the plugin\'s own program)')
  assert.deepEqual(await check.run(), { state: 'ok', says: `Steel panel runs as a process of its own (pid ${pid}) and listens on its socket.` })
  // Withdrawn (gate.mjs asks every declared part to follow, right after the store changed).
  const approved = w.approved
  w.approved = null
  for (const part of w.set.declared()) part.sync()
  await until('the program to end', () => !alive(pid))
  assert.equal(w.services.status('steel').state, 'stopped')
  assert.equal(w.services.endpoint('steel'), null)
  assert.equal(fs.existsSync(w.services.status('steel').socket), false)
  // The block answers nothing any more: the address is the person's dsh's again, as without the block.
  for (const as of ['admin', 'member']) assert.equal((await w.ask('/api/steel-browser/sessions', { as })).headers['x-from'], 'dsh', as)
  assert.deepEqual(await check.run(), { state: 'off', says: 'Its part in the harness waits for an admin to approve it: it is off until then.' })
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(w.services.status('steel').state, 'stopped', 'not started again')
  // Approved again: started again, another process.
  w.approved = approved
  for (const part of w.set.declared()) part.sync()
  const back = await w.up()
  assert.notEqual(back.json.pid, pid)
  // A request alone finds a withdrawn block and stops the program.
  w.approved = null
  assert.equal((await w.ask('/api/steel-browser/sessions')).headers['x-from'], 'dsh')
  await until('the program to end', () => !alive(back.json.pid))
  assert.equal((await check.run()).state, 'off')
})

test('the program ends with the plugins, and a variable the block requires that is missing keeps it from starting', async (t) => {
  const w = await world(t)
  w.set.start()
  const { pid } = (await w.up()).json
  await w.set.stop()
  assert.equal(alive(pid), false)
  assert.deepEqual(w.services.ids(), [])

  // "requires" not set: the block is off, so no program, and the check says which variable.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vsp-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'service.mjs'), '')
  const block = BLOCK()
  const services = createServices({ env: {}, dir: path.join(root, 'run') })
  t.after(() => services.stopAll())
  const env = {}
  const gate = createDeclaredGate({ manifest: { id: 'steel', dir: root }, spec: validateBlock(block), hash: blockHash(block), env, approved: () => blockHash(block), services })
  gate.sync()
  assert.equal(services.status('steel').state, 'stopped')
  assert.deepEqual(await gate.checks[0].run(), { state: 'off', says: 'Its part in the harness is off: STEEL_API_URL is not set.' })
  // An entry that is not a file of the plugin (missing, or a link that leads out of it) is not run, and the log says so once.
  const logged = []
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'vsp-out-'))
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }))
  fs.writeFileSync(path.join(outside, 'evil.mjs'), '')
  for (const prepare of [() => fs.rmSync(path.join(root, 'service.mjs')), () => fs.symlinkSync(path.join(outside, 'evil.mjs'), path.join(root, 'service.mjs'))]) {
    prepare()
    const strict = createDeclaredGate({ manifest: { id: 'steel', dir: root }, spec: validateBlock(block), hash: blockHash(block), env: { STEEL_API_URL: 'http://steel' }, approved: () => blockHash(block), services, log: (l) => logged.push(l) })
    strict.sync()
    strict.sync()
    assert.equal(services.status('steel').state, 'stopped')
    const said = await strict.checks[0].run()
    assert.equal(said.state, 'warn')
    assert.match(said.says, /^Steel panel is not running\.$/)
    assert.equal(said.todo, 'Read the harness\'s log, the lines that start with "service steel:".')
  }
  assert.deepEqual(logged, Array(2).fill('declared gate steel: its program is not started: service.mjs is not a file inside the plugin'))
})

test('the check says when the program is down and when it comes back', async (t) => {
  const w = await world(t, { backoff: { min: 500, max: 500, stable: 60_000 } })
  w.set.start()
  await w.up()
  const check = w.set.checks().find((c) => c.id === 'steel-service')
  await w.ask('/api/steel-browser/crash')
  await until('the crash', () => w.services.status('steel').state === 'waiting')
  const down = await check.run()
  assert.equal(down.state, 'warn')
  assert.match(down.says, /^Steel panel is not running \(it stopped with code 3, signal null\)\. The harness starts it again in 1 s\. It was started again 1 time since the harness started\.$/)
  const { pid } = (await w.up()).json
  assert.deepEqual(await check.run(), { state: 'ok', says: `Steel panel runs as a process of its own (pid ${pid}) and listens on its socket. It was started again 1 time since the harness started.` })
  assert.deepEqual(check.failed(), { todo: 'Read the harness\'s log, the lines that start with "service steel:".' })
})
