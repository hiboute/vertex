/**
 * The remote Files panel and terminal (runtime-tools/surfaces.js) in a real dsh host, with a
 * stand-in Mac that long-polls the device routes over HTTP like Vertex for Mac does. Run it
 * against each dsh version: VERTEX_TEST_MODULES names the node_modules holding @deepseek-ai/dsh.
 * VERTEX_TEST_SURFACES_CHANGED=terminal runs it against a dsh whose terminal controller no longer
 * reaches spawn (a copy edited for the test): the pane must then refuse the Mac session, loudly.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.VERTEX_TEST_ROOT ?? join(HERE, '..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const CHANGED = process.env.VERTEX_TEST_SURFACES_CHANGED === 'terminal';
// VERTEX_TEST_UPSTREAM_ENVIRONMENT=1 also composes upstream's experimental Environment bundle
// (dsh 0.2.3-alpha.4 and later), with one environment served by a local daemon.
const UPSTREAM = process.env.VERTEX_TEST_UPSTREAM_ENVIRONMENT === '1';
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...(UPSTREAM ? ['@deepseek-ai/dsh-client-ui-environment'] : [])] } } };
  for (const [name, target] of [['@local/runtime-tools', join(ROOT, 'runtime-tools')], ['@local/surfaces-test', join(HERE, 'surfaces-fixture')]]) {
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n');
}

async function startHost(home, cwd, macRoot) {
  const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MAC_ROOT: macRoot, VERTEX_TEST_DAEMON: join(MODULES, '@deepseek-ai/dsh-environment/lib/daemon.js') };
  const child = spawn(process.execPath, [join(MODULES, '@deepseek-ai/dsh/lib/bin.js'), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (chunk) => { log = (log + chunk).slice(-200_000); });
  child.stderr.on('data', (chunk) => { log = (log + chunk).slice(-200_000); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    for (let i = 0; i < 50 && child.exitCode === null; i++) await delay(100);
    if (child.exitCode === null) child.kill('SIGKILL');
  };
  for (let i = 0; i < 900; i++) {
    if (child.exitCode !== null) throw new Error('dsh exited before listening:\n' + strip(log).slice(-6000));
    const url = strip(log).match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_.~-]+/)?.[0];
    if (url) return { url, origin: new URL(url).origin, stop, log: () => strip(log) };
    await delay(100);
  }
  await stop();
  throw new Error('Timed out waiting for dsh:\n' + strip(log).slice(-6000));
}

test('a Mac session gets the Mac in the Files panel and terminal; a server session keeps dsh', { timeout: 180_000 }, async (t) => {
  const dsh = JSON.parse(await readFile(join(MODULES, '@deepseek-ai/dsh/package.json'), 'utf8'));
  const temp = await mkdtemp(join(tmpdir(), 'vertex-surfaces-runtime-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), macRoot = join(temp, 'mac');
  let host, serving = true, device;
  t.after(async () => { serving = false; await device?.catch(() => {}); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(macRoot);
  await writeFile(join(cwd, 'on-the-server.txt'), 'server\n');
  await createProfile(home);
  host = await startHost(home, cwd, macRoot);
  // Sign in like a browser: the token link sets the session cookie.
  const signIn = await fetch(host.url, { redirect: 'manual' });
  const cookie = (signIn.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  assert.ok(cookie, 'the token link sets a cookie');
  const call = async (path, body) => {
    const response = await fetch(host.origin + path, { method: body ? 'POST' : 'GET', headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    return { status: response.status, data };
  };

  // The stand-in Mac: what Vertex for Mac does for list and pty operations, over the real routes.
  const seen = [];
  device = (async () => {
    while (serving) {
      const { status, data } = await call('/api/runtime-tools/device/poll', { device: { id: 'probe-mac', name: 'Probe Mac', roots: [macRoot], platform: 'darwin' } }).catch(() => ({ status: 0 }));
      if (status !== 200) { await delay(100); continue; }
      const events = [];
      for (const { op, request } of data.ops ?? []) {
        seen.push(request.action);
        if (request.action === 'list') events.push({ op, event: { type: 'result', entries: [{ name: 'on-the-mac.txt', type: 'file', size: 4 }], truncated: false } });
        else if (request.action === 'pty') events.push({ op, event: { type: 'started', pid: 4242 } }, { op, event: { type: 'output', base64: Buffer.from(`mac shell in ${request.root}\r\n`).toString('base64') } });
        else if (request.action === 'cancel') events.push({ op, event: { type: 'result', requested: true } });
        else events.push({ op, event: { type: 'result', ok: true } });
      }
      if (events.length) await call('/api/runtime-tools/device/events', { deviceId: 'probe-mac', events });
    }
  })();

  const state = await call('/api/runtime-tools/state');
  assert.equal(state.status, 200, JSON.stringify(state.data));
  assert.deepEqual([state.data.surfaces.files.state, state.data.surfaces.terminal.state], ['bound', CHANGED ? 'refused' : 'bound'], `dsh ${dsh.version}: ${JSON.stringify(state.data.surfaces)}`);
  const alerts = state.data.attention.filter((item) => item.id.startsWith('runtime:surface:'));
  if (CHANGED) {
    assert.deepEqual(state.data.surfaces.terminal.problems, ['terminalController.spawn() is missing', 'terminalController: allocate() no longer calls spawn()', 'terminalController.launch() starts terminal processes itself, outside spawn()']);
    assert.equal(state.data.surfaces.terminal.guarded, true);
    assert.deepEqual(alerts.map((item) => item.title), ['Terminal of Mac and SSH sessions is off']);
    assert.match(host.log(), /runtime-tools: The Terminal pane of Mac and SSH sessions is turned off/);
  } else {
    assert.equal(alerts.length, 0);
    assert.deepEqual((await call('/api/runtime-tools/devices')).data.surfaces.terminal, { state: 'bound', service: 'terminalController' });
  }

  const act = async (body) => { const r = await call('/api/surfaces-test/act', body); assert.equal(r.status, 200, `${body.action}: ${JSON.stringify(r.data)}`); return r.data; };
  const onMac = await act({ action: 'session', remote: true });
  const listed = await act({ action: 'list', sessionId: onMac.sessionId });
  assert.deepEqual(listed.entries.map((e) => e.name), ['on-the-mac.txt'], 'the Files panel lists the Mac folder');
  if (CHANGED) {
    // The pane says why, and no shell opens anywhere: not on the Mac, not on this server.
    const refused = await call('/api/surfaces-test/act', { action: 'terminal', sessionId: onMac.sessionId });
    assert.equal(refused.status, 400);
    assert.equal(refused.data.code, 'terminal/unavailable');
    assert.match(refused.data.error, /turned off: this dsh version changed terminalController/);
    assert.ok(!seen.includes('pty'));
  } else {
    const terminal = await act({ action: 'terminal', sessionId: onMac.sessionId });
    assert.equal(terminal.cwd, macRoot, 'the terminal pane shows the Mac folder');
    assert.equal(terminal.closeError, null, 'the Mac terminal closes');
    assert.ok(seen.includes('pty'), `the Mac opened the terminal: ${seen.join(', ')}`);
  }

  if (UPSTREAM) {
    // A Mac session that also selects an upstream environment host: every tool call is refused
    // instead of splitting between the Mac and that host.
    const upstream = await act({ action: 'upstream', sessionId: onMac.sessionId });
    assert.deepEqual(upstream.seams, { environments: true, toolEnvironments: true });
    assert.deepEqual(upstream.selection, { host: 'probe-env', cwd: macRoot });
    assert.equal(upstream.code, 'runtime/host-conflict', JSON.stringify(upstream));
    assert.match(upstream.error, /runs on Probe Mac \(its Vertex environment\) and also selects the dsh environment host "probe-env"/);
    assert.deepEqual((await call('/api/runtime-tools/state')).data.seams, { environments: true, toolEnvironments: true });
  }

  const onServer = await act({ action: 'session', remote: false });
  assert.deepEqual((await act({ action: 'list', sessionId: onServer.sessionId })).entries.map((e) => e.name), ['on-the-server.txt'], 'a server session keeps dsh\'s own Files panel');
  const before = seen.filter((a) => a === 'pty').length;
  const local = await act({ action: 'terminal', sessionId: onServer.sessionId });
  assert.equal(local.cwd, cwd);
  assert.equal(seen.filter((a) => a === 'pty').length, before, 'a server terminal never reaches the Mac');
  if (!CHANGED) assert.doesNotMatch(host.log(), /surface-refused|is turned off/);
  t.diagnostic(`dsh ${dsh.version}: ${CHANGED ? 'changed terminal refused, Files panel bound' : 'Files panel and terminal bound and routed'}${UPSTREAM ? '; upstream host selection on a Mac session refused' : ''}`);
});
