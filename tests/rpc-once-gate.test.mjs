/**
 * Plugin management calls through the real gate run once per rpcId (gate/rpc-once.mjs): gate.mjs runs as its own
 * process with a real dsh for its person, and the same installBundle request (same rpcId) is sent twice, as a browser or
 * Cloudflare repeating a POST whose answer it lost does. The copy gets the first answer and dsh installs once; a new
 * rpcId with the same spec still reaches dsh, which refuses it (that refusal is what a page saw for a repeated update).
 *
 * VERTEX_RPC_ONCE_DSH: comma-separated folders each holding a node_modules/@deepseek-ai/dsh to test (default: this
 * repository's). Needs pnpm on PATH (dsh installs with it). Skipped where dsh or pnpm is missing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const GATE = join(ROOT, 'gate.mjs');
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const TARGETS = (process.env.VERTEX_RPC_ONCE_DSH ?? dirname(MODULES)).split(',').map((s) => s.trim()).filter(Boolean);
const SID = 'rpc-once-session';
const hash = (sid) => crypto.createHash('sha256').update(sid).digest('base64url');
const hasPnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8' }).status === 0;

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

// The setup the gate runs before each dsh start: make the web profile and link the gate-auth bundle (as
// profile-setup.sh does), so the gate signs the person in by header and a plain HTTP client can call dsh.
const setupScript = (dshBin) => `set -e
"${process.execPath}" "${dshBin}" --profile web --dump-config > /dev/null
P="$DSH_HOME/profiles/web"
mkdir -p "$P/node_modules/@local"
ln -sfn "${join(ROOT, 'gate-auth')}" "$P/node_modules/@local/gate-auth"
"${process.execPath}" -e '
  const fs = require("fs"); const f = process.argv[1]; const pkg = JSON.parse(fs.readFileSync(f, "utf8"));
  pkg.dependencies = { ...pkg.dependencies, "@local/gate-auth": "link:${join(ROOT, 'gate-auth')}" };
  pkg.dsh.profile.bundles = [...new Set([...(pkg.dsh.profile.bundles ?? []), "@local/gate-auth"])];
  fs.writeFileSync(f, JSON.stringify(pkg, null, 2) + "\\n");
' "$P/package.json"
`;

async function startGate(t, base) {
  const dshBin = join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js');
  const dir = mkdtempSync(join(tmpdir(), 'vertex-rpc-once-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const auth = join(dir, 'auth'), bin = join(dir, 'bin');
  mkdirSync(auth, { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, 'dsh'), `#!/bin/sh\nexec "${process.execPath}" "${dshBin}" "$@"\n`, { mode: 0o755 });
  writeFileSync(join(dir, 'setup.sh'), setupScript(dshBin));
  const now = Date.now();
  writeFileSync(join(auth, 'users.json'), JSON.stringify({ users: { ada: { login: 'ada', id: 1, name: 'ada', avatar: null, role: 'admin', addedBy: 'test', addedAt: new Date().toISOString(), lastSeen: null } }, nextUid: 200001, nextPort: await freePort() }));
  writeFileSync(join(auth, 'sessions.json'), JSON.stringify({ [hash(SID)]: { userId: 'ada', createdAt: now, lastSeen: now, via: 'github' } }));
  const port = await freePort();
  const dshHome = join(dir, 'dsh');
  const env = {
    PATH: `${bin}:${process.env.PATH}`, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'ada', HARNESS_LEGACY_USER: 'ada', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: dshHome, HARNESS_USERS_DIR: join(dir, 'users'),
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
  const request = (method, route, body) => new Promise((done) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { cookie: `harness_session=${SID}`, accept: 'application/json', ...body ? { 'content-type': 'application/json' } : {} } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (e) => done({ status: 0, text: e.message }));
    req.end(body);
  });
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline && (await request('GET', '/__harness/api/me')).status !== 200) await new Promise((r) => setTimeout(r, 200));
  return { port, output: () => output, request, profile: join(dshHome, 'profiles', 'web'), dir };
}

const call = (rpcId, spec) => JSON.stringify({ type: 'client-request', rpcId, method: 'pluginManager/installBundle', payload: { args: { spec } } });

for (const base of TARGETS) {
  const present = existsSync(join(base, 'node_modules/@deepseek-ai/dsh/lib/bin.js'));
  const label = present ? JSON.parse(readFileSync(join(base, 'node_modules/@deepseek-ai/dsh/package.json'), 'utf8')).version : base;
  test(`dsh ${label} behind gate.mjs: an installBundle sent twice with one rpcId installs once and answers twice alike`, { skip: !present ? 'dsh is not installed there' : !hasPnpm ? 'pnpm is not on PATH' : false, timeout: 300_000 }, async (t) => {
    const gate = await startGate(t, base);
    // A plain local bundle to install.
    const probe = join(gate.dir, 'once-probe');
    mkdirSync(probe);
    writeFileSync(join(probe, 'package.json'), JSON.stringify({ name: '@local/once-probe', version: '1.0.0', private: true, type: 'module', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2));
    writeFileSync(join(probe, 'cordis.patch.yml'), '[]\n');
    // The first call starts dsh; wait until it answers RPC calls.
    let listed;
    const deadline = Date.now() + 150_000;
    for (;;) {
      listed = await gate.request('POST', '/api/pluginManager/listBundles', JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'pluginManager/listBundles', payload: { args: {} } }));
      if (listed.status === 200 || Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.equal(listed.status, 200, `${listed.text}\n${gate.output()}`);

    const operations = () => { try { return readdirSync(join(gate.profile, '.plugin-manager', 'logs')).filter((d) => d.startsWith('operation-')).length; } catch { return 0; } };
    const before = operations();
    const first = await gate.request('POST', '/api/pluginManager/installBundle', call('once-1', probe));
    assert.equal(first.status, 200, first.text);
    const answer = JSON.parse(first.text);
    assert.equal(answer.result.ok, true, first.text);
    assert.equal(answer.result.value.bundle, '@local/once-probe', first.text);
    assert.notEqual(answer.result.value.application, 'failed', first.text);
    assert.equal(operations(), before + 1, 'pnpm ran once');

    const again = await gate.request('POST', '/api/pluginManager/installBundle', call('once-1', probe));
    assert.equal(again.status, 200);
    assert.equal(again.text, first.text, 'the copy gets the first answer');
    assert.equal(operations(), before + 1, 'the copy did not reach dsh');
    // The gate's log line reaches its stdout a moment later.
    const logged = Date.now() + 5_000;
    while (Date.now() < logged && !/the same call \(rpcId once-1\) came again/.test(gate.output())) await new Promise((r) => setTimeout(r, 100));
    assert.match(gate.output(), /the same call \(rpcId once-1\) came again/);

    // A new call with the same spec is a new call: dsh answers it, here with a refusal since it is installed already.
    const fresh = await gate.request('POST', '/api/pluginManager/installBundle', call('once-2', probe));
    assert.equal(fresh.status, 200);
    assert.notEqual(fresh.text, first.text);
    assert.match(fresh.text, /"application":"failed"/, fresh.text);
  });
}
