/**
 * gate-auth through the real gate: gate.mjs runs as its own process, starts a
 * real dsh release for its person (gate/users.mjs, with the per-dsh secret in
 * that dsh's environment), and Chromium signed in to the gate loads the page,
 * makes RPC calls and opens the /api/remote.mux WebSocket.
 *
 * With the bundle linked into the profile, the gate signs in by header: no
 * `/?token=` exchange, no dsh cookie in the browser. Without it, the gate
 * keeps the launch-token path and the same page still loads.
 *
 * VERTEX_GATE_AUTH_DSH: comma-separated folders each holding a
 * node_modules/@deepseek-ai/dsh to test (default: this repository's).
 * Skipped where dsh or Chromium (playwright) is missing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const GATE = join(ROOT, 'gate.mjs');
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const TARGETS = (process.env.VERTEX_GATE_AUTH_DSH ?? dirname(MODULES)).split(',').map((s) => s.trim()).filter(Boolean);
const SID = 'gate-auth-browser-session';
const hash = (sid) => crypto.createHash('sha256').update(sid).digest('base64url');
const mask = (text) => text.replace(/token=[\w-]+/g, 'token=<masked>');

let chromium = null;
try { ({ chromium } = await import(pathToFileURL(join(MODULES, 'playwright', 'index.mjs')).href)); } catch { /* skipped below */ }

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

// The setup the gate runs before each dsh start (HARNESS_PROFILE_SETUP): make
// the web profile, then link the bundle as profile-setup.sh does.
const setupScript = (dshBin, withBundle) => `set -e
"${process.execPath}" "${dshBin}" --profile web --dump-config > /dev/null
${withBundle ? `P="$DSH_HOME/profiles/web"
mkdir -p "$P/node_modules/@local"
ln -sfn "${join(ROOT, 'gate-auth')}" "$P/node_modules/@local/gate-auth"
"${process.execPath}" -e '
  const fs = require("fs"); const f = process.argv[1]; const pkg = JSON.parse(fs.readFileSync(f, "utf8"));
  pkg.dependencies = { ...pkg.dependencies, "@local/gate-auth": "link:${join(ROOT, 'gate-auth')}" };
  pkg.dsh.profile.bundles = [...new Set([...(pkg.dsh.profile.bundles ?? []), "@local/gate-auth"])];
  fs.writeFileSync(f, JSON.stringify(pkg, null, 2) + "\\n");
' "$P/package.json"` : ''}
`;

async function startGate(t, base, { withBundle }) {
  const dshBin = join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
  const dir = mkdtempSync(join(tmpdir(), 'vertex-gate-auth-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = join(dir, 'auth'), bin = join(dir, 'bin');
  mkdirSync(auth, { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, 'dsh'), `#!/bin/sh\nexec "${process.execPath}" "${dshBin}" "$@"\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'setup.sh'), setupScript(dshBin, withBundle));
  const now = Date.now();
  writeFileSync(join(auth, 'users.json'), JSON.stringify({ users: { ada: { login: 'ada', id: 1, name: 'ada', avatar: null, role: 'admin', addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null } }, nextUid: 200001, nextPort: await freePort() }));
  writeFileSync(join(auth, 'sessions.json'), JSON.stringify({ [hash(SID)]: { userId: 'ada', createdAt: now, lastSeen: now, via: 'github' } }));
  const port = await freePort();
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'ada', HARNESS_LEGACY_USER: 'ada', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: join(dir, 'dsh'), HARNESS_USERS_DIR: join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: join(dir, 'absent.mjs'),
    DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0', NO_COLOR: '1', CI: '1',
  };
  const child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (c) => { output += c; });
  child.stderr.on('data', (c) => { output += c; });
  t.after(async () => {
    // The gate starts dsh in a process group of its own and stops it on SIGTERM (users.stopAll).
    const exited = child.exitCode !== null || child.signalCode ? Promise.resolve() : new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    await exited;
    clearTimeout(timer);
  });
  const ask = (route) => new Promise((done) => {
    http.get({ host: '127.0.0.1', port, path: route, headers: { cookie: `harness_session=${SID}`, accept: 'application/json' } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); }).on('error', () => done(0));
  });
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline && (await ask('/__harness/api/me')) !== 200) await new Promise((r) => setTimeout(r, 200));
  return { port, output: () => output, ask };
}

for (const base of TARGETS) {
  const present = existsSync(join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js'));
  const label = present ? JSON.parse(readFileSync(join(base, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version : base;
  for (const withBundle of [true, false]) {
    test(`dsh ${label} behind gate.mjs, ${withBundle ? 'gate-auth bundle: signed in by header' : 'no bundle: launch-token fallback'}`, { skip: !present ? 'dsh is not installed there' : !chromium ? 'playwright is not installed' : false, timeout: 300_000 }, async (t) => {
      const gate = await startGate(t, base, { withBundle });
      const origin = `http://127.0.0.1:${gate.port}`;
      const browser = await chromium.launch({ ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
      t.after(() => browser.close());
      const context = await browser.newContext();
      await context.addCookies([{ name: 'harness_session', value: SID, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' }]);
      const page = await context.newPage();
      const urls = [], refused = [], api = [], sockets = [];
      page.on('request', (r) => { urls.push(r.url()); const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && r.method() === 'POST') api.push({ path: u.pathname, body: r.postData(), type: r.headers()['content-type'] }); });
      page.on('response', (r) => { if (r.status() === 401 || r.status() === 403) refused.push(`${r.status()} ${new URL(r.url()).pathname}`); });
      page.on('websocket', (ws) => { const s = { url: ws.url(), frames: 0 }; sockets.push(s); ws.on('framereceived', () => { s.frames++; }); });
      // The first page load starts dsh; the gate answers once it can sign in.
      let first;
      const deadline = Date.now() + 150_000;
      for (;;) {
        first = await page.goto(`${origin}/`, { waitUntil: 'load', timeout: 150_000 });
        if (first.status() === 200 || Date.now() > deadline) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      assert.equal(first.status(), 200, mask(gate.output()));
      const until = Date.now() + 60_000;
      while (Date.now() < until && !(api.length > 0 && sockets.some((s) => s.url.includes('/api/remote.mux') && s.frames > 0))) await new Promise((r) => setTimeout(r, 250));
      assert.ok(api.length > 0, 'the page made RPC calls');
      // The page may open it again while dsh starts: the one that answered counts.
      const mux = sockets.find((s) => s.url.includes('/api/remote.mux') && s.frames > 0);
      assert.ok(mux, 'the /api/remote.mux WebSocket opened and answered');
      assert.deepEqual(refused.filter((r) => !r.endsWith('/__harness/api/me')), [], 'nothing was refused');

      // One RPC call replayed with the browser's gate session only.
      const call = api.find((a) => a.type?.startsWith('application/json') && a.body);
      assert.ok(call, 'a JSON RPC call to replay');
      const cookieHeader = (await context.cookies(origin)).map((c) => `${c.name}=${c.value}`).join('; ');
      const out = await fetch(`${origin}${call.path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieHeader }, body: call.body });
      assert.equal(out.status, 200, `${call.path}: ${await out.clone().text()}`);
      assert.equal((await out.json()).type, 'server-response');

      // A browser may neither send the header nor reach the bundle's routes.
      const routed = await fetch(`${origin}/__vertex-gate-auth/health`, { headers: { cookie: cookieHeader } });
      assert.equal(routed.status, 404);

      const log = gate.output();
      assert.ok(!/VERTEX_GATE_AUTH_SECRET|x-vertex-gate-auth: v1\./.test(log), 'neither the secret nor a header in the gate log');
      const cookies = await context.cookies(origin);
      if (withBundle) {
        const mode = label.startsWith('0.2.2') ? 'session' : 'provider';
        assert.match(log, new RegExp(`gate-auth: @ada's dsh signs in by header \\(${mode}\\)`));
        assert.ok(!urls.some((u) => /[?&]token=/.test(u)), 'no launch-token exchange');
        assert.ok(!cookies.some((c) => c.name.startsWith('dsh-auth')), 'the browser holds no dsh cookie');
      } else {
        assert.match(log, /has no active gate-auth bundle; signing in with its launch token/);
        assert.ok(urls.some((u) => /[?&]token=/.test(u)), 'the launch-token exchange ran');
      }
    });
  }
}
