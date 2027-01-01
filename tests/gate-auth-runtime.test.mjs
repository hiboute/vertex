/**
 * gate-auth end to end, against real dsh releases: a scratch profile with the
 * @local/gate-auth bundle linked in as profile-setup.sh links bundles, dsh
 * started as gate/users.mjs starts it (its secret in the environment), and a
 * small front that forwards every request and WebSocket the way gate.mjs does
 * (gate cookies and headers stripped, then gate/gate-auth.mjs `signForward`).
 * Chromium loads the page through that front, its RPC calls and the
 * /api/remote.mux WebSocket are admitted, and one RPC is replayed by hand,
 * with no `/?token=` exchange and no dsh cookie in the browser.
 *
 * VERTEX_GATE_AUTH_DSH: comma-separated folders each holding a
 * node_modules/@deepseek-ai/dsh to test (default: this repository's).
 * Skipped where dsh or Chromium (playwright) is missing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDshAuth, signForward, isGateAuthPath, HEADER } from '../gate/gate-auth.mjs';
import { sign, parseSecret } from '../gate-auth/protocol.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const TARGETS = (process.env.VERTEX_GATE_AUTH_DSH ?? dirname(MODULES)).split(',').map((s) => s.trim()).filter(Boolean);
const LOGIN = 'ada';

let chromium = null;
try { ({ chromium } = await import(pathToFileURL(join(MODULES, 'playwright', 'index.mjs')).href)); } catch { /* skipped below */ }

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

/** dsh in a scratch home, with the bundle linked into its web profile. */
async function startDsh(t, base) {
  const dshBin = join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
  const version = JSON.parse(readFileSync(join(base, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version;
  const root = mkdtempSync(join(tmpdir(), 'vertex-gate-auth-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home'), dshHome = join(home, 'dsh'), work = join(home, 'workspace');
  mkdirSync(work, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, DSH_HOME: dshHome, NO_COLOR: '1', CI: '1' };
  const dump = spawn(process.execPath, [dshBin, '--profile', 'web', '--dump-config'], { cwd: work, env, stdio: 'ignore' });
  assert.equal(await new Promise((done) => dump.once('exit', done)), 0);
  const profile = join(dshHome, 'profiles/web');
  mkdirSync(join(profile, 'node_modules/@local'), { recursive: true });
  symlinkSync(join(ROOT, 'gate-auth'), join(profile, 'node_modules/@local/gate-auth'));
  const pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  pkg.dependencies = { ...pkg.dependencies, '@local/gate-auth': `link:${join(ROOT, 'gate-auth')}` };
  pkg.dsh.profile.bundles.push('@local/gate-auth');
  writeFileSync(join(profile, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

  const port = await freePort();
  const auth = createDshAuth({ login: LOGIN, port });
  const child = spawn(process.execPath, [dshBin, '--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', String(port), '--public-url', 'https://gate.test/', '--trusted-host', 'gate.test'],
    { cwd: work, env: { ...env, ...auth.env() }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  t.after(() => child.kill('SIGKILL'));
  const deadline = Date.now() + 120_000;
  let mode = null;
  while (!mode && Date.now() < deadline && child.exitCode === null) {
    mode = await auth.probe('gate.test').catch(() => null);
    if (!mode) await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(mode, `the bundle answered the probe (dsh ${version}):\n${output.replace(/token=[\w-]+/g, 'token=<masked>')}`);
  return { version, port, auth, mode, output: () => output, environ: () => { try { return readFileSync(`/proc/${child.pid}/environ`, 'utf8'); } catch { return null; } } };
}

/** The front: what gate.mjs does to each request and upgrade, minus sign-in and plugins. */
async function startFront(t, dsh) {
  const seen = [];
  const strip = (h) => { const out = { ...h }; delete out[HEADER]; return out; };
  const server = http.createServer(async (req, res) => {
    seen.push(req.url);
    const url = new URL(req.url, 'http://x');
    if (isGateAuthPath(url.pathname)) { res.writeHead(404); return res.end(); }
    const headers = strip(req.headers);
    req.pause();
    const signed = await signForward({ auth: dsh.auth, port: dsh.port }, req, headers);
    const up = http.request({ host: '127.0.0.1', port: dsh.port, method: req.method, path: req.url, headers }, (ur) => {
      res.writeHead(ur.statusCode, { ...ur.headers, 'x-front-signed': String(signed) });
      ur.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on('upgrade', async (req, socket, head) => {
    seen.push(`upgrade ${req.url}`);
    const extra = { host: req.headers.host, ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}) };
    const signed = await signForward({ auth: dsh.auth, port: dsh.port }, req, extra);
    const up = net.connect(dsh.port, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i].toLowerCase();
        if (name === HEADER || name === 'cookie') continue;
        lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      if (extra.cookie) lines.push(`Cookie: ${extra.cookie}`);
      if (signed) lines.push(`${HEADER}: ${extra[HEADER]}`);
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    const close = () => { socket.destroy(); up.destroy(); };
    up.on('error', close); socket.on('error', close); up.on('close', close); socket.on('close', close);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }));
  return { port: server.address().port, seen };
}

const raw = (port, { method = 'GET', path = '/', headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
  });
  req.on('error', reject); req.end();
});

for (const base of TARGETS) {
  const present = existsSync(join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js'));
  const label = present ? JSON.parse(readFileSync(join(base, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version : base;
  test(`dsh ${label}: signed in by header through the front, page, RPC and WebSocket, no launch token`, { skip: !present ? 'dsh is not installed there' : !chromium ? 'playwright is not installed' : false, timeout: 300_000 }, async (t) => {
    const dsh = await startDsh(t, base);
    assert.equal(dsh.mode, label.startsWith('0.2.2') ? 'session' : 'provider');
    const front = await startFront(t, dsh);

    // Unsigned, forged, wrong-key, replayed and wrong-path requests straight to dsh are refused.
    assert.equal((await raw(dsh.port, { headers: { host: 'gate.test' } })).status, 401, 'no header');
    const forged = sign(parseSecret('A'.repeat(43)), { login: LOGIN, method: 'GET', target: '/', host: 'gate.test' });
    assert.equal((await raw(dsh.port, { headers: { host: 'gate.test', [HEADER]: forged } })).status, 401, 'wrong key');
    if (dsh.mode === 'provider') {
      const once = (await dsh.auth.headers({ method: 'GET', target: '/', host: 'gate.test' }))[HEADER];
      assert.equal((await raw(dsh.port, { headers: { host: 'gate.test', [HEADER]: once } })).status, 200, 'a good header');
      assert.equal((await raw(dsh.port, { headers: { host: 'gate.test', [HEADER]: once } })).status, 401, 'the same header again');
      const other = (await dsh.auth.headers({ method: 'GET', target: '/index.html', host: 'gate.test' }))[HEADER];
      assert.equal((await raw(dsh.port, { headers: { host: 'gate.test', [HEADER]: other } })).status, 401, 'a header for another path');
    } else {
      const session = (p) => raw(dsh.port, { method: 'POST', path: '/__vertex-gate-auth/session', headers: { host: 'gate.test', 'content-length': '0', ...(p ? { [HEADER]: p } : {}) } });
      assert.equal((await session()).status, 404, 'no session without a header');
      assert.equal((await session(sign(parseSecret('A'.repeat(43)), { login: LOGIN, method: 'POST', target: '/__vertex-gate-auth/session', host: 'gate.test' }))).status, 404, 'no session for a wrong key');
      const once = (await dsh.auth.headers({ method: 'GET', target: '/', host: 'gate.test' }))[HEADER];
      assert.equal((await raw(dsh.port, { headers: { host: 'gate.test', [HEADER]: once } })).status, 401, 'dsh 0.2.2 does not take the header alone');
    }
    // The bundle's routes are never forwarded for a browser.
    assert.equal((await raw(front.port, { path: '/__vertex-gate-auth/health', headers: { host: 'gate.test' } })).status, 404);

    // Chromium through the front.
    const browser = await chromium.launch({ ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const refused = [], api = [], sockets = [];
    page.on('response', (r) => { if (r.status() === 401 || r.status() === 403) refused.push(`${r.status()} ${r.url()}`); });
    page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && r.method() === 'POST') api.push({ path: u.pathname, body: r.postData(), type: r.headers()['content-type'] }); });
    page.on('websocket', (ws) => { const s = { url: ws.url(), frames: 0, closed: false }; sockets.push(s); ws.on('framereceived', () => { s.frames++; }); ws.on('close', () => { s.closed = true; }); });
    const first = await page.goto(`http://127.0.0.1:${front.port}/`, { waitUntil: 'load' });
    assert.equal(first.status(), 200);
    assert.equal(first.headers()['x-front-signed'], 'true');
    await page.waitForFunction(() => document.querySelector('#root, #app, body')?.innerText?.length > 0, null, { timeout: 60_000 }).catch(() => {});
    const until = Date.now() + 60_000;
    while (Date.now() < until && !(api.length > 0 && sockets.some((s) => s.url.includes('/api/remote.mux') && s.frames > 0))) await new Promise((r) => setTimeout(r, 250));
    assert.ok(api.length > 0, 'the page made RPC calls');
    // The page may open it again while dsh starts: the one that answered counts.
    const mux = sockets.find((s) => s.url.includes('/api/remote.mux') && s.frames > 0);
    assert.ok(mux, 'the /api/remote.mux WebSocket opened and answered');
    assert.deepEqual(refused, [], 'nothing was refused');
    assert.ok(!front.seen.some((u) => /[?&]token=/.test(u)), 'no launch-token exchange');
    const cookies = await page.context().cookies();
    assert.ok(!cookies.some((c) => c.name.startsWith('dsh-auth')), 'the browser holds no dsh cookie');

    // One RPC call by hand, as the page made it.
    const call = api.find((a) => a.type?.startsWith('application/json') && a.body);
    assert.ok(call, 'a JSON RPC call to replay');
    const out = await fetch(`http://127.0.0.1:${front.port}${call.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: call.body });
    assert.equal(out.status, 200, `${call.path}: ${await out.clone().text()}`);
    assert.equal((await out.json()).type, 'server-response');
    // The same call without the front is refused.
    const direct = await fetch(`http://127.0.0.1:${dsh.port}${call.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: call.body });
    assert.equal(direct.status, 401);
    assert.ok(!dsh.output().includes(dsh.auth.env().VERTEX_GATE_AUTH_SECRET), 'dsh never printed the secret');
  });
}
