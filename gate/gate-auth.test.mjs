// The gate's half of gate-auth (gate/gate-auth.mjs) against the real bundle
// (gate-auth/index.js) on a fake dsh web server: the probe, the switch to the
// header path, the session cookie of dsh 0.2.2, and the fallback.
import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import { createDshAuth, signForward, withCookie, isGateAuthPath, untilSignIn, HEADER } from './gate-auth.mjs'
import { applyWith } from '../gate-auth/index.js'
import { healthProof, nonceOf, parseSecret } from '../gate-auth/protocol.js'

/** A fake dsh: the bundle's routes on a real loopback server; `provider` picks the dsh 0.2.3 seam. */
async function fakeDsh(t, { provider, secret, login = 'ada', withBundle = true, health } = {}) {
  const routes = new Map(), providers = [], listeners = {}
  let mints = 0
  const peer = { owner: true }
  const connection = provider
    ? { createPeer: () => peer, authentication: { register: (p) => providers.push(p) } }
    : {
        authenticatedUrl: (b) => `${b}?token=t0k`,
        authorizeIndex: (r, res) => { mints++; res.writeHead(303, { 'set-cookie': `dsh-auth-h${mints}=v1.${mints}.s; Max-Age=2592000; Path=/` }); res.end() },
      }
  const ctx = {
    connection, logger: { warn() {} }, effect: (fn) => fn(), on: (n, fn) => { listeners[n] = fn },
    webServer: { register: (r) => routes.set(r.path, r) },
    inject: (names, fn) => { if (names[0] !== 'connection.authentication' || provider) fn(ctx) },
  }
  if (withBundle) applyWith(ctx, { secret, login })
  const seen = []
  const server = http.createServer(async (req, res) => {
    seen.push({ url: req.url, headers: { ...req.headers } })
    if (health && req.url === '/__vertex-gate-auth/health') return health(req, res)
    if (listeners['webserver/request']) await listeners['webserver/request'](req, res, async () => {})
    const route = routes.get(new URL(req.url, 'http://x').pathname)
    if (route) return route.handler(req, res)
    // Everything else: admitted by the provider (0.2.3) or by the minted cookie (0.2.2).
    const ok = provider ? providers[0]?.authenticate({ headers: req.headers, method: req.method, url: new URL(req.url, 'http://x'), socket: req.socket }) === peer : /dsh-auth-h\d=/.test(req.headers.cookie || '')
    res.writeHead(ok ? 200 : 401); res.end(ok ? 'in' : 'out')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r) }))
  return { port: server.address().port, seen, mints: () => mints }
}

const forward = (port, headers, path = '/api/x') => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) }).on('error', reject)
})

test('dsh 0.2.3: the probe proves the bundle, then every forwarded request is signed and admitted', async (t) => {
  const auth = createDshAuth({ login: 'ada', port: 0 })
  const dsh = await fakeDsh(t, { provider: true, secret: auth.env().VERTEX_GATE_AUTH_SECRET })
  const live = createDshAuth({ login: 'ada', port: dsh.port, secret: auth.env().VERTEX_GATE_AUTH_SECRET })
  assert.equal(live.active, false)
  assert.equal(await signForward({ auth: live }, { method: 'GET', url: '/api/x' }, { host: 'h.example' }), false, 'not before the probe')
  assert.equal(await live.probe('h.example'), 'provider')
  assert.equal(live.active, true)
  for (let i = 0; i < 3; i++) {
    const headers = { host: 'h.example', cookie: 'a=1' }
    assert.equal(await signForward({ auth: live }, { method: 'GET', url: '/api/x' }, headers), true)
    assert.equal(headers.cookie, 'a=1', 'no cookie added in provider mode')
    assert.equal(await forward(dsh.port, headers), 200)
    assert.equal(await forward(dsh.port, headers), 401, 'the same header twice')
  }
  // Signed for one path, sent to another.
  const headers = { host: 'h.example' }
  await signForward({ auth: live }, { method: 'GET', url: '/api/x' }, headers)
  assert.equal(await forward(dsh.port, headers, '/api/y'), 401)
})

test('dsh 0.2.2: the gate gets one session cookie per host, adds it, and gets a new one after invalidate()', async (t) => {
  const secret = createDshAuth({ login: 'ada', port: 0 }).env().VERTEX_GATE_AUTH_SECRET
  const dsh = await fakeDsh(t, { provider: false, secret })
  const live = createDshAuth({ login: 'ada', port: dsh.port, secret })
  assert.equal(await live.probe('h.example'), 'session')
  const go = async (host, cookie) => { const h = { host, ...(cookie ? { cookie } : {}) }; assert.equal(await signForward({ auth: live }, { method: 'GET', url: '/api/x' }, h), true); return h }
  const [a, b] = await Promise.all([go('h.example', 'x=1; dsh-auth-h1=stale'), go('h.example')])
  assert.equal(dsh.mints(), 1, 'concurrent requests share one mint')
  assert.equal(a.cookie, 'x=1; dsh-auth-h1=v1.1.s', "the browser's pair of the same name is replaced")
  assert.equal(b.cookie, 'dsh-auth-h1=v1.1.s')
  assert.ok(a[HEADER] && a[HEADER] !== b[HEADER], 'and each is signed on its own')
  assert.equal(await forward(dsh.port, a), 200)
  await go('other.example')
  assert.equal(dsh.mints(), 2, 'a cookie per authority')
  live.invalidate()
  assert.equal(live.active, false)
  assert.equal(await live.probe('h.example'), 'session')
  await go('h.example')
  assert.equal(dsh.mints(), 3)
})

test('no bundle, a bundle with another key, or a wrong proof: the header path stays off', async (t) => {
  const secret = createDshAuth({ login: 'ada', port: 0 }).env().VERTEX_GATE_AUTH_SECRET
  const none = await fakeDsh(t, { provider: true, secret, withBundle: false })
  assert.equal(await createDshAuth({ login: 'ada', port: none.port, secret }).probe('h.example'), null)
  const other = await fakeDsh(t, { provider: true, secret: createDshAuth({ login: 'ada', port: 0 }).env().VERTEX_GATE_AUTH_SECRET })
  assert.equal(await createDshAuth({ login: 'ada', port: other.port, secret }).probe('h.example'), null)
  // Something on the port answers 200 with a made-up proof.
  const liar = await fakeDsh(t, { provider: true, secret, health: (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ v: 1, mode: 'provider', proof: healthProof(parseSecret(secret), 'other-nonce', 'provider') })) } })
  const logs = []
  const fooled = createDshAuth({ login: 'ada', port: liar.port, secret, log: (m) => logs.push(m) })
  assert.equal(await fooled.probe('h.example'), null)
  assert.match(logs.join('\n'), /wrong proof/)
  assert.ok(!logs.join('\n').includes(secret), 'the secret is never logged')
  // A proof made by the right key passes (control).
  const honest = await fakeDsh(t, { provider: true, secret, health: (req, res) => { res.writeHead(200); res.end(JSON.stringify({ v: 1, mode: 'provider', proof: healthProof(parseSecret(secret), nonceOf(req.headers[HEADER]), 'provider') })) } })
  assert.equal(await createDshAuth({ login: 'ada', port: honest.port, secret }).probe('h.example'), 'provider')
})

test('reprobe runs in the background at most every 10 s while the path is off', async (t) => {
  const secret = createDshAuth({ login: 'ada', port: 0 }).env().VERTEX_GATE_AUTH_SECRET
  const dsh = await fakeDsh(t, { provider: true, secret })
  const live = createDshAuth({ login: 'ada', port: dsh.port, secret })
  assert.equal(await signForward({ auth: live }, { method: 'GET', url: '/' }, { host: 'h.example' }), false)
  assert.equal(await signForward({ auth: live }, { method: 'GET', url: '/' }, { host: 'h.example' }), false)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(dsh.seen.filter((s) => s.url.endsWith('/health')).length, 1)
  assert.equal(live.active, true, 'on for the next request')
  assert.equal(await signForward({}, { method: 'GET', url: '/' }, { host: 'h.example' }), false, 'a dsh without gate-auth (a plugin agent) keeps the launch token')
})

test('helpers: cookie merge, the reserved path prefix, and the secret only in env()', () => {
  assert.equal(withCookie('', 'n=v'), 'n=v')
  assert.equal(withCookie('a=1; n=old; b=2', 'n=v'), 'a=1; b=2; n=v')
  assert.equal(withCookie('nn=1', 'n=v'), 'nn=1; n=v')
  for (const p of ['/__vertex-gate-auth', '/__vertex-gate-auth/health', '/__vertex-gate-auth/session']) assert.ok(isGateAuthPath(p), p)
  for (const p of ['/', '/__vertex-gate-authx', '/api/__vertex-gate-auth/health']) assert.ok(!isGateAuthPath(p), p)
  const a = createDshAuth({ login: 'ada', port: 1 })
  assert.ok(!JSON.stringify(a).includes(a.env().VERTEX_GATE_AUTH_SECRET), 'not in what the object shows')
  assert.notEqual(a.env().VERTEX_GATE_AUTH_SECRET, createDshAuth({ login: 'ada', port: 1 }).env().VERTEX_GATE_AUTH_SECRET, 'a new secret per start')
  assert.throws(() => createDshAuth({ login: 'ada', port: 1, secret: 'short' }))
})

test('readiness: header as soon as the bundle proves itself; token after the grace without one; null once stopped', async (t) => {
  const secret = createDshAuth({ login: 'ada', port: 0 }).env().VERTEX_GATE_AUTH_SECRET
  const withIt = await fakeDsh(t, { provider: false, secret })
  assert.equal(await untilSignIn({ auth: createDshAuth({ login: 'ada', port: withIt.port, secret }), host: 'h', tokenAt: () => 0, stopped: () => false, everyMs: 5 }), 'header')
  const without = await fakeDsh(t, { provider: false, secret, withBundle: false })
  const auth = createDshAuth({ login: 'ada', port: without.port, secret })
  const printed = Date.now()
  assert.equal(await untilSignIn({ auth, host: 'h', tokenAt: () => printed, stopped: () => false, graceMs: 60, everyMs: 5 }), 'token')
  assert.ok(Date.now() - printed >= 60)
  let stop = false
  setTimeout(() => { stop = true }, 30)
  assert.equal(await untilSignIn({ auth, host: 'h', tokenAt: () => 0, stopped: () => stop, everyMs: 5 }), null)
})
