/** Full pinned dsh host + Chromium integration; no production credentials. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.VERTEX_TEST_ROOT ?? join(HERE, '..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? '/workspace/vertex-dev/node_modules');
const require = createRequire(join(MODULES, '../package.json'));
const overrides = JSON.parse(process.env.VERTEX_TEST_BUNDLE_ROOTS ?? '{}');
const API_PATHS = ['capability-profiles', 'project-memory', 'workbench', 'runtime-tools', 'automations', 'environments'];
const PANELS = ['Today', 'Knowledge', 'Runners & previews', 'Capabilities'];
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(profile, { recursive: true });
  const roadmap = JSON.parse(await readFile(join(ROOT, 'roadmap-bundles.json'), 'utf8'));
  assert(!roadmap.some((entry) => entry.name === '@local/roadmap-test'), 'Test fixture must never ship in the production bundle manifest.');
  const extras = ['environments', 'automations', 'mcp-connectors', 'git-workspace', 'git-pr-status'].map((directory) => ({ name: '@local/' + directory, directory }));
  const packages = [...roadmap, ...extras, { name: '@local/roadmap-test', directory: null }];
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const item of packages) {
    const target = item.directory === null ? join(HERE, 'runtime-fixture') : resolve(overrides[item.directory] ?? join(ROOT, item.directory));
    const manifest = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
    assert.equal(manifest.name, item.name, `Bundle identity: ${item.directory}`);
    const dest = join(profile, 'node_modules', item.name);
    await mkdir(dirname(dest), { recursive: true });
    await symlink(target, dest);
    pkg.dependencies[item.name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(item.name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n');
}

async function startHost(home, cwd) {
  // Allowlist environment, including no provider credentials, SSH agent or root broker token.
  const env = {
    PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1',
    VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES,
  };
  const cli = join(MODULES, '@deepseek-ai/dsh/lib/bin.js');
  const child = spawn(process.execPath, [cli, 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', spawnError;
  child.stdout.on('data', (chunk) => { log = (log + chunk).slice(-120_000); });
  child.stderr.on('data', (chunk) => { log = (log + chunk).slice(-120_000); });
  child.on('error', (error) => { spawnError = error; });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await new Promise((done) => child.once('exit', done));
    }
  };
  try {
    // Up to 90 s: on a loaded runner the first start of dsh alone can pass 30 s.
    for (let i = 0; i < 900; i++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error('dsh exited before listening.');
      const url = log.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_.~-]+/)?.[0];
      if (url) return { url, origin: new URL(url).origin, stop, diagnostics: () => redact(log).slice(-9000) };
      await delay(100);
    }
    throw new Error('Timed out waiting for the local dsh host.');
  } catch (error) {
    await stop();
    throw new Error(redact(error.message) + '\n' + redact(log).slice(-9000));
  }
}

async function api(page, path, body, expected = 200) {
  const result = await page.evaluate(async ({ path, body }) => {
    const response = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
}

test('roadmap bundles run in pinned dsh with enforced session capabilities', { timeout: 180_000 }, async (t) => {
  const dsh = JSON.parse(await readFile(join(MODULES, '@deepseek-ai/dsh/package.json'), 'utf8'));
  // VERTEX_TEST_DSH_VERSION: the version a run means to test instead (npm run test:next sets it).
  const pinned = process.env.VERTEX_TEST_DSH_VERSION || JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).devDependencies['@deepseek-ai/dsh'];
  assert.equal(dsh.version, pinned, 'Run this regression against the production-pinned dsh version (or the one VERTEX_TEST_DSH_VERSION names).');
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-roadmap-runtime-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace');
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd);
  await createProfile(home);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const fixture = (body) => api(page, 'roadmap-test/act', body);
  const caps = (body, expected) => api(page, 'capability-profiles/act', body, expected);
  try {
    host = await startHost(home, cwd);
    const unauthorized = await fetch(host.origin + '/api/roadmap-test/act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"counters"}' });
    assert.notEqual(unauthorized.status, 200, 'Test-only route must retain the upstream authentication fence.');
    await page.goto(host.url, { waitUntil: 'networkidle' });
    await t.test('the state APIs and the real panels of the core load', async () => {
      for (const path of API_PATHS) await api(page, path + '/state');
      // The model queue of the core answers on its own (Compute lab and Missions are plugins now).
      const wait = await api(page, 'compute/wait?sessionId=none');
      assert.equal(typeof wait.status, 'string');
      const notice = page.getByRole('button', { name: 'Continue', exact: true });
      if (await notice.isVisible()) { await notice.click(); await notice.waitFor({ state: 'hidden' }); }
      for (const label of PANELS) {
        await page.getByRole('button', { name: label, exact: true }).click();
        await page.getByRole('heading', { name: label, exact: true, level: 1 }).waitFor();
        if (process.env.VERTEX_TEST_SCREENSHOTS) {
          const out = resolve(process.env.VERTEX_TEST_SCREENSHOTS);
          await mkdir(out, { recursive: true });
          await page.screenshot({ path: join(out, label.toLowerCase().replace(/[^a-z]+/g, '-') + '.png'), fullPage: true });
        }
      }
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await page.getByRole('button', { name: 'Capture', exact: true }).click();
      await page.getByRole('heading', { name: 'Capture a task', exact: true }).waitFor();
      if (process.env.VERTEX_TEST_SCREENSHOTS) {
        const out = resolve(process.env.VERTEX_TEST_SCREENSHOTS);
        await mkdir(out, { recursive: true });
        await page.screenshot({ path: join(out, 'roadmap-desktop.png'), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: join(out, 'roadmap-mobile.png'), fullPage: true });
        await page.setViewportSize({ width: 1440, height: 1000 });
      }
      assert.deepEqual(errors, []);
    });

    const { sessionId } = await fixture({ action: 'session.create' });
    const { profile } = await caps({ action: 'profile.save', profile: { name: 'Read only integration', mode: 'limited', lazyTools: true, tools: ['mcp__roadmap__read'] } });
    await caps({ action: 'session.bind', sessionId, profileId: profile.id });
    await t.test('real SessionSummary identities, lazy discovery and monotonic dispatch enforcement', async () => {
      const state = await api(page, 'capability-profiles/state');
      assert(state.sessions.some((session) => session.id === sessionId && session.title === 'Roadmap integration session'));
      const before = await fixture({ action: 'tools.schemas', sessionId });
      assert(!before.names.includes('mcp__roadmap__read'));
      assert(before.names.includes('roadmap_scoped_unsafe'), 'Scoped tool is present, so its denial exercises the runtime guard.');
      const discovery = await fixture({ action: 'tools.execute', sessionId, name: 'capabilities_discover', arguments: { query: 'roadmap', limit: 20 } });
      assert.equal(discovery.isError, false, JSON.stringify(discovery));
      assert.deepEqual(discovery.value.tools.map((tool) => tool.name), ['mcp__roadmap__read']);
      const schemas = await fixture({ action: 'tools.schemas', sessionId });
      assert(schemas.names.includes('mcp__roadmap__read'));
      assert(!schemas.names.includes('mcp__roadmap__write'));
      const read = await fixture({ action: 'tools.execute', sessionId, name: 'mcp__roadmap__read' });
      assert.equal(read.isError, false, JSON.stringify(read));
      assert.equal(read.value.executed, 'read');
      // A later permissive pre-execute plugin cannot override a capability guard.
      await fixture({ action: 'tools.permissive-hook' });
      for (const name of ['mcp__roadmap__write', 'roadmap_scoped_unsafe', 'bash']) {
        const result = await fixture({ action: 'tools.execute', sessionId, name, arguments: name === 'bash' ? { command: 'printf should-not-execute' } : {} });
        assert.equal(result.isError, true, name);
        assert.match(JSON.stringify(result), /does not permit|Capability profile/, name);
      }
      assert.deepEqual(await fixture({ action: 'counters' }), { read: 1, write: 0, scoped: 0 });
    });
    await t.test('child policies and session snapshots cannot be broadened by editing the profile', async () => {
      const child = await fixture({ action: 'session.child', sessionId });
      assert.equal(child.parentSession, sessionId);
      const state = await api(page, 'capability-profiles/state?sessionId=' + child.sessionId);
      assert.equal(state.binding.policy.revision, 1);
      assert.equal(state.binding.inheritedFrom, sessionId);
      const deny = await fixture({ action: 'tools.execute', sessionId: child.sessionId, name: 'roadmap_scoped_unsafe' });
      assert.equal(deny.isError, true);
      assert.match(JSON.stringify(deny), /does not permit/);
      // The pinned controller excludes live subagents from user session actions.
      await caps({ action: 'session.bind', sessionId: child.sessionId, profileId: null }, 404);
      const edited = await caps({ action: 'profile.save', id: profile.id, revision: 1, profile: { name: 'Edited profile', mode: 'limited', tools: ['mcp__roadmap__read', 'mcp__roadmap__write'] } });
      assert.equal(edited.profile.revision, 2);
      await caps({ action: 'profile.save', id: profile.id, revision: 1, profile: { name: 'Stale edit', tools: [] } }, 409);
      const bound = await api(page, 'capability-profiles/state?sessionId=' + sessionId);
      assert.equal(bound.binding.policy.revision, 1);
      assert(!bound.binding.policy.tools.includes('mcp__roadmap__write'));
      const deniedWrite = await fixture({ action: 'tools.execute', sessionId, name: 'mcp__roadmap__write' });
      assert.equal(deniedWrite.isError, true);
      const childWrite = await fixture({ action: 'tools.execute', sessionId: child.sessionId, name: 'mcp__roadmap__write' });
      assert.equal(childWrite.isError, true);
    });
    await t.test('real agent work locks binding and exposes recorded context', async () => {
      const result = await fixture({ action: 'session.prompt', sessionId });
      assert(result.events.some((event) => event.type === 'turn/start'));
      assert(result.events.some((event) => event.type === 'assistant/message'), JSON.stringify(result));
      await caps({ action: 'session.bind', sessionId, profileId: null }, 409);
      const context = await api(page, 'workbench/context?sessionId=' + sessionId);
      assert.equal(context.toolsKnown, true);
      assert.equal(context.model.provider, 'roadmap-fixture');
    });
    await t.test('corrupt capability storage retains the live guard after a fresh host restart', async () => {
      await host.stop();
      await writeFile(join(home, 'capability-profiles/state.json'), '{broken-policy');
      host = await startHost(home, cwd);
      await page.goto(host.url, { waitUntil: 'networkidle' });
      await api(page, 'capability-profiles/state', undefined, 503);
      // Agentless dispatch is normally unrestricted. A poisoned policy store must
      // still deny it, proving Cordis did not roll back the guard with the plugin.
      const denied = await fixture({ action: 'tools.execute', name: 'mcp__roadmap__write' });
      assert.equal(denied.isError, true, JSON.stringify(denied));
      assert.match(JSON.stringify(denied), /policy could not be resolved|execution is blocked/i);
      assert.deepEqual(await fixture({ action: 'counters' }), { read: 0, write: 0, scoped: 0 });
    });
    assert.deepEqual(errors, []);
  } catch (error) {
    throw new Error(redact(error.stack ?? String(error)) + '\nSanitized runtime diagnostics:\n' + (host?.diagnostics() ?? ''));
  }
});
