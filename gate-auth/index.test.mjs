/** gate-auth: the protocol's verifier and the Host plugin, without dsh (tests/gate-auth-runtime.test.mjs runs real dsh). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import {
  HEADER, SECRET_ENV, LOGIN_ENV, HEALTH_PATH, SESSION_PATH, WINDOW_MS,
  newSecret, parseSecret, sign, createVerifier, isLoopback, healthProof, nonceOf,
} from './protocol.js';
import { applyWith } from './index.js';

const KEY = parseSecret(newSecret());
const OTHER = parseSecret(newSecret());
const T0 = 1_800_000_000_000;
const req = (over = {}) => ({ method: 'GET', target: '/api/x?y=1', host: 'harness.example', remoteAddress: '127.0.0.1', ...over });
const header = (key = KEY, over = {}) => sign(key, { login: 'ada', method: 'GET', target: '/api/x?y=1', host: 'harness.example', now: T0, ...over });

test('secrets: 32 random bytes in canonical base64url, anything else refused', () => {
  const s = newSecret();
  assert.equal(parseSecret(s).length, 32);
  assert.notEqual(newSecret(), s);
  for (const bad of [undefined, '', 'short', 'A'.repeat(42), `${s}=`, s.replace(/.$/, '+'), 42]) assert.equal(parseSecret(bad), null, String(bad));
});

test('loopback: 127/8, ::1 and v4-mapped 127/8 only', () => {
  for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) assert.ok(isLoopback(a), a);
  for (const a of ['10.0.0.1', '::ffff:10.0.0.1', '0.0.0.0', '::', '1270.0.0.1', '', undefined, null, 'localhost']) assert.ok(!isLoopback(a), String(a));
});

test('a good header from loopback is accepted once', () => {
  const v = createVerifier({ key: KEY, login: 'ada', now: () => T0 + 1000 });
  const value = header();
  assert.deepEqual(v.verify({ value, ...req() }), { ok: true });
  assert.deepEqual(v.verify({ value, ...req() }), { ok: false, why: 'replayed' });
  assert.equal(v.size(), 1);
});

test('forged, wrong-secret, other-login and tampered headers are refused', () => {
  const v = createVerifier({ key: KEY, login: 'ada', now: () => T0 });
  const good = header();
  const [ver, who, ts, nonce, mac] = good.split('.');
  const flip = (s) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
  const cases = {
    'wrong secret': header(OTHER),
    'flipped MAC': [ver, who, ts, nonce, flip(mac)].join('.'),
    'MAC of another length': [ver, who, ts, nonce, mac.slice(0, 20)].join('.'),
    'other login, same MAC': [ver, 'bob', ts, nonce, mac].join('.'),
    'other timestamp, same MAC': [ver, who, String(T0 + 1), nonce, mac].join('.'),
    'other nonce, same MAC': [ver, who, ts, flip(nonce), mac].join('.'),
  };
  for (const [what, value] of Object.entries(cases)) assert.deepEqual(v.verify({ value, ...req() }), { ok: false, why: 'bad signature' }, what);
  // Signed correctly, but for someone else's dsh.
  assert.deepEqual(v.verify({ value: sign(KEY, { login: 'bob', method: 'GET', target: '/api/x?y=1', host: 'harness.example', now: T0 }), ...req() }), { ok: false, why: 'other login' });
  // Another method, path, query or host than the one signed.
  for (const over of [{ method: 'POST' }, { target: '/api/y?y=1' }, { target: '/api/x?y=2' }, { host: 'evil.example' }]) {
    assert.deepEqual(v.verify({ value: header(), ...req(over) }), { ok: false, why: 'bad signature' }, JSON.stringify(over));
  }
  assert.equal(v.size(), 0);
});

test('malformed headers are refused without throwing', () => {
  const v = createVerifier({ key: KEY, login: 'ada', now: () => T0 });
  for (const value of [undefined, '', 'v1', 'v1.ada.1.2', 'v2' + header().slice(2), header() + '.x', 'v1.ada.notanumber.' + 'n'.repeat(22) + '.mac', 'x'.repeat(300), 42, ['a']]) {
    const out = v.verify({ value, ...req() });
    assert.equal(out.ok, false, String(value));
  }
  assert.equal(v.verify({ value: header(), ...req({ host: undefined }) }).why, 'no host');
});

test('expired: outside the window either way', () => {
  for (const [now, ok] of [[T0 + WINDOW_MS, true], [T0 + WINDOW_MS + 1, false], [T0 - WINDOW_MS - 1, false], [T0 - WINDOW_MS, true]]) {
    const v = createVerifier({ key: KEY, login: 'ada', now: () => now });
    assert.equal(v.verify({ value: header(), ...req() }).ok, ok, `${now - T0}`);
    if (!ok) assert.equal(v.verify({ value: header(), ...req() }).why, 'expired');
  }
});

test('non-loopback or socketless requests are refused before anything else', () => {
  const v = createVerifier({ key: KEY, login: 'ada', now: () => T0 });
  for (const remoteAddress of ['10.1.2.3', '::ffff:192.168.1.2', undefined]) assert.deepEqual(v.verify({ value: header(), ...req({ remoteAddress }) }), { ok: false, why: 'not from loopback' });
  // And the nonce was not spent: the real request still passes.
  assert.equal(v.verify({ value: header(), ...req() }).ok, true);
});

test('replay: nonces are kept for the window, then forgotten as the header expires anyway; the cap fails closed', () => {
  let now = T0;
  const v = createVerifier({ key: KEY, login: 'ada', now: () => now, maxNonces: 3 });
  const h = (n) => header(KEY, { nonce: `nonce-number-${n}-xxxxxx`, now });
  for (let i = 0; i < 3; i++) assert.equal(v.verify({ value: h(i), ...req() }).ok, true);
  assert.equal(v.verify({ value: h(9), ...req() }).why, 'too many requests in the window');
  const old = h(0);
  now += WINDOW_MS + 1;
  assert.equal(v.verify({ value: old, ...req() }).why, 'expired');
  assert.equal(v.verify({ value: h(10), ...req() }).ok, true, 'room again once the old ones left the window');
  assert.equal(v.size(), 1);
});

test('the module takes the secret and login out of the environment children inherit', () => {
  const file = fileURLToPath(new URL('./index.js', import.meta.url));
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(file)}); const { spawnSync } = await import('node:child_process'); process.stdout.write(JSON.stringify([process.env.${SECRET_ENV} ?? null, process.env.${LOGIN_ENV} ?? null, spawnSync('env', { encoding: 'utf8' }).stdout.includes('${SECRET_ENV}')]))`], { env: { ...process.env, [SECRET_ENV]: newSecret(), [LOGIN_ENV]: 'ada' }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [null, null, false]);
});

// ------------------------------------------------------------------ the plugin, on a fake dsh

/** A fake Host context with what the plugin uses; `provider` true for dsh 0.2.3, false for 0.2.2. */
function fakeDsh({ provider, secret = newSecret(), login = 'ada', now = () => T0 } = {}) {
  const warnings = [], routes = new Map(), listeners = {}, providers = [];
  const peer = { kind: 'owner-peer' };
  const minted = [];
  const connection = {
    createPeer: ({ principal }) => (assert.deepEqual(principal, { kind: 'owner' }), peer),
    ...(provider ? { authentication: { register: (p) => providers.push(p) } } : {
      authenticatedUrl: (base) => `${base}?token=launch-token-xyz`,
      authorizeIndex: (request, res) => {
        minted.push(request);
        assert.equal(request.url, '/?token=launch-token-xyz');
        res.writeHead(303, { location: './', 'set-cookie': `dsh-auth-abc=v1.body.sig; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict` });
        res.end();
        return false;
      },
    }),
  };
  const ctx = {
    connection,
    logger: { warn: (m) => warnings.push(m) },
    effect: (fn) => fn(),
    on: (name, fn) => { listeners[name] = fn; },
    webServer: { register: (r) => { routes.set(r.path, r); return () => routes.delete(r.path); } },
    inject: (names, fn) => {
      if (names[0] === 'connection.authentication' && !provider) return;
      fn(ctx);
    },
  };
  applyWith(ctx, { secret, login, now });
  const key = parseSecret(secret);
  const request = ({ method = 'GET', path = '/', host = 'harness.example', value, remoteAddress = '127.0.0.1', signer = key, at = T0 } = {}) => {
    const headers = { host };
    headers[HEADER] = value ?? sign(signer, { login, method, target: path, host, now: at });
    const res = new EventEmitter();
    Object.assign(res, { status: 0, body: '', writeHead(s, h) { res.status = s; res.headers = h; return res; }, end(b) { res.body = b ?? ''; res.emit('close'); } });
    return { req: Object.assign(new EventEmitter(), { method, url: path, headers, socket: { remoteAddress, destroyed: false, once() {} }, resume() {} }), res };
  };
  const call = async (path, opts) => {
    const { req, res } = request({ path, ...opts });
    if (listeners['webserver/request']) await listeners['webserver/request'](req, res, async () => {});
    await routes.get(path).handler(req, res);
    return { status: res.status, json: res.body ? JSON.parse(res.body) : null, req };
  };
  return { ctx, key, warnings, routes, providers, peer, minted, request, call, listeners };
}

test('dsh 0.2.3: a provider admits a signed loopback request as the owner, once, and nothing else', () => {
  const d = fakeDsh({ provider: true });
  assert.equal(d.providers.length, 1);
  assert.ok(!d.routes.has(SESSION_PATH), 'no session route where a provider exists');
  const auth = (opts) => { const { req } = d.request(opts); return d.providers[0].authenticate({ headers: req.headers, method: req.method, url: new URL(req.url, 'http://x'), socket: req.socket }); };
  const one = d.request({ path: '/api/remote.mux' });
  const facts = { headers: one.req.headers, method: 'GET', url: new URL('/api/remote.mux', 'http://x'), socket: one.req.socket };
  assert.equal(d.providers[0].authenticate(facts), d.peer, 'upgrade checked on its socket');
  assert.equal(d.providers[0].authenticate({ ...facts, socket: undefined }), d.peer, 'the same open request again, without its socket');
  assert.equal(auth({ signer: parseSecret(newSecret()) }), undefined, 'wrong secret');
  assert.equal(auth({ remoteAddress: '10.0.0.5' }), undefined, 'not loopback');
  assert.equal(auth({ at: T0 - WINDOW_MS - 1 }), undefined, 'expired');
  assert.equal(d.providers[0].authenticate({ headers: { host: 'harness.example' }, method: 'GET', url: '/', socket: one.req.socket }), undefined, 'no header');
  // A header never checked on a socket is not taken from a socketless request.
  const { req } = d.request({ path: '/' });
  assert.equal(d.providers[0].authenticate({ headers: new Headers(req.headers), method: 'GET', url: 'http://x/' }), undefined);
});

test('dsh 0.2.3: the request listener admits a header for the life of its response only; a replay after it is refused', async () => {
  const d = fakeDsh({ provider: true });
  const { req, res } = d.request({ path: '/' });
  const value = req.headers[HEADER];
  await d.listeners['webserver/request'](req, res, async () => {
    // Inside the request: a Fetch copy of the headers (no socket) passes.
    assert.equal(d.providers[0].authenticate({ headers: new Headers(req.headers), method: 'GET', url: 'http://x/' }), d.peer);
  });
  res.end();
  const again = d.request({ path: '/', value });
  await d.listeners['webserver/request'](again.req, again.res, async () => {});
  assert.equal(again.req.headers[HEADER], undefined, 'a refused header is removed before any route');
  assert.equal(d.providers[0].authenticate({ headers: { ...again.req.headers, [HEADER]: value }, method: 'GET', url: 'http://x/', socket: again.req.socket }), undefined, 'replayed');
  assert.match(d.warnings.join('\n'), /refused a request \(replayed\)/);
  assert.ok(!d.warnings.join('\n').includes(value), 'the header is never logged');
});

test('health: answers a signed probe with the mode and a proof, and 404 to anything else', async () => {
  for (const provider of [true, false]) {
    const d = fakeDsh({ provider });
    const ok = await d.call(HEALTH_PATH);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.mode, provider ? 'provider' : 'session');
    assert.equal(ok.json.proof, healthProof(d.key, nonceOf(ok.req.headers[HEADER]), ok.json.mode));
    assert.equal((await d.call(HEALTH_PATH, { signer: parseSecret(newSecret()) })).status, 404);
    assert.equal((await d.call(HEALTH_PATH, { remoteAddress: '192.168.0.9' })).status, 404);
    assert.equal((await d.call(HEALTH_PATH, { method: 'POST' })).status, 404);
  }
});

test('dsh 0.2.2: the session route makes an owner cookie in process for a signed loopback POST only', async () => {
  const d = fakeDsh({ provider: false });
  assert.equal(d.providers.length, 0);
  const ok = await d.call(SESSION_PATH, { method: 'POST' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.cookie, 'dsh-auth-abc=v1.body.sig');
  assert.ok(ok.json.expiresAt > Date.now() + 29 * 86400_000);
  assert.deepEqual(d.minted.at(-1).headers, { host: 'harness.example' }, 'bound to the Host the gate forwards with');
  for (const opts of [{ method: 'GET' }, { method: 'POST', signer: parseSecret(newSecret()) }, { method: 'POST', remoteAddress: '10.0.0.1' }, { method: 'POST', at: T0 + WINDOW_MS + 5 }]) {
    const out = await d.call(SESSION_PATH, opts);
    assert.equal(out.status, 404, JSON.stringify({ ...opts, signer: undefined }));
  }
  assert.equal(d.minted.length, 1);
  // A replay of the accepted request after it ended.
  const value = ok.req.headers[HEADER];
  assert.equal((await d.call(SESSION_PATH, { method: 'POST', value })).status, 404);
});

test('without a secret, or with a malformed one, the plugin registers nothing', () => {
  for (const secret of [undefined, 'nope']) {
    const seen = [];
    const ctx = { logger: { warn: (m) => seen.push(m) }, inject: () => seen.push('inject'), on: () => seen.push('on'), connection: {} };
    applyWith(ctx, { secret, login: 'ada' });
    assert.deepEqual(seen.filter((s) => s === 'inject' || s === 'on'), []);
    if (secret) assert.match(seen[0], /inactive/);
  }
});
