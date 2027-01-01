/**
 * Opening Vertex from another site through the real gate: gate.mjs runs as its own process with a real dsh for its
 * person, and Chromium, signed in to the gate, follows a link to it from a page of another site (localhost against
 * 127.0.0.1). dsh refuses every request the browser marks cross-site with a 403 "forbidden"; the gate sends a top-level
 * page load of the web app on through a same-origin hop (reopenTarget, bounce), so the app loads. dsh's API, plugin
 * routes, frames and fetches from another site stay refused.
 *
 * VERTEX_CROSS_SITE_DSH: comma-separated folders each holding a node_modules/@deepseek-ai/dsh to test (default: this
 * repository's). Skipped where dsh or Chromium (playwright) is missing.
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
const TARGETS = (process.env.VERTEX_CROSS_SITE_DSH ?? dirname(MODULES)).split(',').map((s) => s.trim()).filter(Boolean);
const SID = 'cross-site-open-session';
const hash = (sid) => crypto.createHash('sha256').update(sid).digest('base64url');
const mask = (text) => text.replace(/token=[\w-]+/g, 'token=<masked>');

let chromium = null;
try { ({ chromium } = await import(pathToFileURL(join(MODULES, 'playwright', 'index.mjs')).href)); } catch { /* skipped below */ }

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

// The setup the gate runs before each dsh start (HARNESS_PROFILE_SETUP): make the web profile, then link the
// gate-auth bundle as profile-setup.sh does, or not (launch-token sign-in).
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
  const dir = mkdtempSync(join(tmpdir(), 'vertex-cross-site-'));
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
    const exited = child.exitCode !== null || child.signalCode ? Promise.resolve() : new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    await exited;
    clearTimeout(timer);
  });
  // One request as a browser sends it, with the gate session and the given headers.
  const request = (method, route, headers = {}, body) => new Promise((done) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${SID}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (e) => done({ status: 0, headers: {}, text: e.message }));
    req.end(body);
  });
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline && (await request('GET', '/__harness/api/me', { accept: 'application/json' })).status !== 200) await new Promise((r) => setTimeout(r, 200));
  return { port, output: () => output, request };
}

// A page of another site with links to the gate.
async function linkPage(t, target) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><a id="home" href="${target}/">Vertex</a> <a id="deep" href="${target}/?x=1">Deep</a> <a id="hash" href="${target}/#vx-panel=missions">Hash</a>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return `http://localhost:${server.address().port}/`;
}

const NAVIGATE = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-user': '?1', accept: 'text/html,application/xhtml+xml' };

for (const base of TARGETS) {
  const present = existsSync(join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js'));
  const label = present ? JSON.parse(readFileSync(join(base, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version : base;
  for (const withBundle of [true, false]) {
    test(`dsh ${label} behind gate.mjs, ${withBundle ? 'gate-auth bundle' : 'launch-token sign-in'}: a link from another site opens Vertex, the fence holds for the rest`, { skip: !present ? 'dsh is not installed there' : !chromium ? 'playwright is not installed' : false, timeout: 300_000 }, async (t) => {
      // dsh 0.2.2 admits a page load marked cross-site; later releases refuse it (and the gate then hops).
      const refusesPages = !label.startsWith('0.2.2');
      const gate = await startGate(t, base, { withBundle });
      const origin = `http://127.0.0.1:${gate.port}`;
      const browser = await chromium.launch({ ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
      t.after(() => browser.close());
      const context = await browser.newContext();
      await context.addCookies([{ name: 'harness_session', value: SID, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' }]);
      const page = await context.newPage();

      // Signed in and already using Vertex: the first load starts dsh.
      let first;
      const deadline = Date.now() + 150_000;
      for (;;) {
        first = await page.goto(`${origin}/`, { waitUntil: 'load', timeout: 150_000 });
        if (first.status() === 200 || Date.now() > deadline) break;
        await new Promise((r) => setTimeout(r, 1000));
      }
      assert.equal(first.status(), 200, mask(gate.output()));

      const from = await linkPage(t, origin);
      for (const [link, path, hash] of [['#home', '/', ''], ['#deep', '/?x=1', ''], ['#hash', '/', '#vx-panel=missions']]) {
        const documents = [], api = [], refused = [];
        const onRequest = (r) => {
          const u = new URL(r.url());
          if (r.isNavigationRequest() && r.frame() === page.mainFrame()) documents.push(`${u.origin}${u.pathname}${u.search}`.replace(/token=[\w-]+/, 'token=<masked>'));
          if (u.origin === origin && u.pathname.startsWith('/api/') && r.method() === 'POST') api.push(u.pathname);
        };
        const onResponse = (r) => { if (r.status() === 401 || r.status() === 403) refused.push(`${r.status()} ${new URL(r.url()).pathname}`); };
        const seen = [];
        const onNavigated = (f) => { if (f === page.mainFrame()) seen.push(f.url().replace(/token=[\w-]+/, 'token=<masked>')); };
        page.on('framenavigated', onNavigated);
        page.on('request', onRequest);
        page.on('response', onResponse);
        await page.goto(from);
        await page.click(link);
        await page.waitForURL((u) => u.origin === origin, { timeout: 30_000 });
        const until = Date.now() + 60_000;
        while (Date.now() < until && api.length === 0) await new Promise((r) => setTimeout(r, 250));
        page.off('request', onRequest);
        page.off('framenavigated', onNavigated);
        page.off('response', onResponse);

        const body = (await page.locator('body').innerText()).trim();
        assert.notEqual(body, 'forbidden', `${link}: the page only says "forbidden"`);
        assert.ok(api.length > 0, `${link}: the web app loaded and made RPC calls`);
        // The link, then the same address again from the hop page (with the launch-token exchange in between without the bundle).
        assert.equal(documents[1], `${origin}${path}`, `${link}: first load of Vertex was the link (${JSON.stringify(documents)})`);
        assert.equal(documents.at(-1), `${origin}${path}`, `${link}: ends on the address of the link (${JSON.stringify(documents)})`);
        if (refusesPages) assert.ok(documents.length >= 3, `${link}: went through the hop page (${JSON.stringify(documents)})`);
        assert.equal(new URL(page.url()).hash, hash, `${link}: kept its #fragment (${JSON.stringify(seen)})`);
        assert.deepEqual(refused.filter((r) => !r.endsWith('/__harness/api/me')), [], `${link}: nothing was refused`);
      }

      // The fence holds for everything else marked cross-site.
      const hop = await gate.request('GET', '/?x=1', NAVIGATE);
      assert.equal(hop.status, 200);
      if (refusesPages) {
        assert.match(hop.text, /var h=location\.hash;.*location\.replace\("\/\?x=1"\+h\)/);
        assert.equal(hop.headers['cache-control'], 'no-store');
        assert.equal(hop.headers['x-frame-options'], 'DENY');
      }
      const refusedAs = async (what, method, route, headers, body) => {
        const out = await gate.request(method, route, headers, body);
        // dsh 0.2.2 refuses a page request marked cross-site by its method or not at all; its API always.
        if (refusesPages || route.startsWith('/api/')) assert.equal(out.status, 403, `${what}: ${out.status} ${out.text}`);
        // (Without the bundle, dsh 0.2.2's 401 at / still takes the launch-token hop, which refuses to be framed.)
        assert.doesNotMatch(out.text, /location\.replace\("\/(?!\?token=)/, `${what}: not sent on`);
      };
      const rpc = JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'pluginManager/listBundles', payload: { args: {} } });
      await refusedAs('RPC call from another site', 'POST', '/api/pluginManager/listBundles', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', 'content-type': 'application/json' }, rpc);
      await refusedAs('form post from another site', 'POST', '/', { ...NAVIGATE, 'content-type': 'application/x-www-form-urlencoded' }, 'a=1');
      await refusedAs('API opened from another site', 'GET', '/api/pluginManager/listBundles', NAVIGATE);
      await refusedAs('frame from another site', 'GET', '/', { ...NAVIGATE, 'sec-fetch-dest': 'iframe' });
      await refusedAs('fetch from another site', 'GET', '/', { ...NAVIGATE, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' });
      await refusedAs('image from another site', 'GET', '/favicon.ico', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' });
      const plugin = await gate.request('GET', '/__some-plugin/route', NAVIGATE);
      assert.doesNotMatch(plugin.text, /location\.replace/, 'a plugin route opened from another site is not sent on');
      // A path that would leave the site is never a target.
      const away = await gate.request('GET', '/%2F%2Fevil.example/', NAVIGATE);
      assert.doesNotMatch(away.text, /location\.replace\("\/\//);
    });
  }
}
