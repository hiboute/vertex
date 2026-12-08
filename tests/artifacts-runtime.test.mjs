/**
 * Pinned dsh host: artifacts with project-memory and project-threads against a
 * scripted model. In a project chat the model publishes a document with the
 * `artifact` tool, then edits it into a second version; the chat shows the
 * card, the card opens the viewer, the viewer shows both versions and the code,
 * the project lists it, and the Artifacts page lists it. No external model
 * request is made. ARTIFACTS_SHOTS=<dir> saves screenshots.
 */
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
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const require = createRequire(join(MODULES, '../package.json'));
const redact = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/([?&]token=)[^\s"']+/g, '$1[redacted]');

async function createProfile(home) {
  const profile = join(home, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@local'), { recursive: true });
  const pkg = { name: 'dsh-profile-web', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } };
  for (const [name, target] of [['@local/project-memory', join(ROOT, 'project-memory')], ['@local/project-threads', join(ROOT, 'project-threads')], ['@local/artifacts', join(ROOT, 'artifacts')], ['@local/artifacts-test', join(HERE, 'artifacts-fixture')]]) {
    assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).name, name);
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n');
}

async function startHost(home, cwd, userHome) {
  const env = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: userHome, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES };
  const child = spawn(process.execPath, [join(MODULES, '@deepseek-ai/dsh/lib/bin.js'), 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (c) => { log = (log + c).slice(-120_000); });
  child.stderr.on('data', (c) => { log = (log + c).slice(-120_000); });
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    for (let i = 0; i < 50 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await new Promise((done) => child.once('exit', done)); }
  };
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) break;
    const url = log.replace(/\x1b\[[0-9;]*m/g, '').match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_.~-]+/)?.[0];
    if (url) return { url, stop, diagnostics: () => redact(log).slice(-9000) };
    await delay(100);
  }
  await stop();
  throw new Error('dsh did not start.\n' + redact(log).slice(-9000));
}

async function api(page, path, body, expected = 200) {
  const result = await page.evaluate(async ({ path, body }) => {
    const response = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
}
const until = async (what, fn, tries = 200) => {
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await delay(150); }
  throw new Error(`Timed out waiting for ${what}.`);
};

test('artifacts in pinned dsh: publish, edit, card, viewer, project and Artifacts page', { timeout: 240_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-artifacts-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  const shots = process.env.ARTIFACTS_SHOTS;
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/artifacts-test/act', body);

    const { project } = await api(page, '/api/project-memory/act', { action: 'project.new', name: 'Kerala' });
    const { sessionId } = await api(page, '/api/project-threads/act', { action: 'coordinator.ensure', projectId: project.id });
    await fixture({ action: 'session.prompt', sessionId, text: 'MAKE a plan' });

    let artifact;
    await t.test('the model gets the tool and publishes into the project', async () => {
      const first = await until('the request', async () => (await fixture({ action: 'calls' })).calls.find((c) => c.tools.includes('artifact')));
      assert(first, 'the artifact tool is offered');
      const list = await until('the artifact', async () => { const d = await api(page, `/api/artifacts/list?projectId=${project.id}`); return d.artifacts.length ? d.artifacts : null; });
      artifact = list[0];
      assert.equal(artifact.title, 'Kerala trip');
      assert.equal(artifact.projectName, 'Kerala');
      assert.equal(artifact.sessionId, sessionId);
      await fixture({ action: 'session.prompt', sessionId, text: 'EDIT it' });
      const edited = await until('version 2', async () => { const d = await api(page, `/api/artifacts/item?id=${artifact.id}`); return d.artifact.versions.length === 2 ? d.artifact : null; });
      assert.equal(edited.versions[1].label, 'Backwaters on day 2');
    });

    await t.test('web: the card in the chat opens the viewer with both versions and the code', async () => {
      assert.equal(await page.evaluate((id) => window.__vxProjectChat?.(id), project.id), true);
      const cards = page.locator('[data-testid="artifact-card"]');
      await until('two cards', async () => (await cards.count()) === 2);
      assert.match(await cards.first().innerText(), /Kerala trip[\s\S]*Document/);
      assert.doesNotMatch(await cards.first().innerText(), /Version 2/, 'the first answer shows the version it made');
      assert.match(await cards.nth(1).innerText(), /Version 2[\s\S]*Backwaters on day 2/);
      if (shots) await page.screenshot({ path: join(shots, 'web-chat-card.png') });
      await cards.nth(1).click();
      const viewer = page.locator('[data-testid="artifact-viewer"]');
      await viewer.waitFor({ timeout: 20_000 });
      const frame = page.frameLocator('[data-testid="artifact-frame"]');
      await frame.locator('h1').waitFor({ timeout: 20_000 });
      assert.equal(await frame.locator('h1').innerText(), 'Kerala trip');
      assert.match(await frame.locator('table').innerText(), /Alleppey/);
      // The page runs without the harness origin.
      assert.equal(await page.locator('[data-testid="artifact-frame"]').getAttribute('sandbox').then((s) => s.includes('allow-same-origin')), false);
      if (shots) await page.screenshot({ path: join(shots, 'web-viewer.png') });
      await viewer.locator('select[aria-label="Version"]').selectOption('1');
      await until('version 1', async () => /Munnar/.test(await frame.locator('table').innerText().catch(() => '')));
      await viewer.getByRole('button', { name: 'Code' }).click();
      const source = page.locator('[data-testid="artifact-source"]');
      await until('the source', async () => /\| 2 \| Munnar \|/.test(await source.innerText().catch(() => '')));
      if (shots) await page.screenshot({ path: join(shots, 'web-viewer-code.png') });
      await page.keyboard.press('Escape');
      await viewer.waitFor({ state: 'detached' });
    });

    await t.test('web: the project and the Artifacts page list it; the page opens it', async () => {
      const files = await api(page, `/api/project-memory/files?projectId=${project.id}`);
      assert.equal(files.files[0].versionCount, 2);
      await page.getByText('Artifacts', { exact: true }).first().click();
      const item = page.locator('[data-testid="artifact-item"]');
      await item.first().waitFor({ timeout: 20_000 });
      assert.match(await item.first().innerText(), /Kerala trip[\s\S]*Document[\s\S]*Kerala/);
      if (shots) await page.screenshot({ path: join(shots, 'web-artifacts-page.png') });
      await item.first().click();
      await page.locator('[data-testid="artifact-viewer"]').waitFor({ timeout: 20_000 });
      if (shots) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(shots, 'web-phone-viewer.png') });
      }
    });

    await t.test('web: a page reads GitHub through the connector once the person allows it', async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.keyboard.press('Escape');
      await fixture({ action: 'session.prompt', sessionId, text: 'ISSUES page' });
      const issues = await until('the issues page', async () => (await api(page, `/api/artifacts/list?projectId=${project.id}`)).artifacts.find((a) => a.title === 'Issue status'));
      assert.equal(await page.evaluate((id) => window.__vxOpenArtifact({ id }), issues.id), true);
      const frame = page.frameLocator('[data-testid="artifact-frame"]');
      await frame.locator('#list').waitFor({ timeout: 20_000 });
      const ask = page.locator('[data-testid="artifact-connector-ask"]');
      await ask.waitFor({ timeout: 20_000 });
      assert.match(await ask.innerText(), /This page wants to use GitHub[\s\S]*read only/);
      assert.match(await frame.locator('#list').innerText(), /From the snapshot/);
      assert.equal((await fixture({ action: 'calls' })).connectorCalls.length, 0, 'nothing is read before the OK');
      if (shots) await page.screenshot({ path: join(shots, 'web-connector-ask.png') });
      await ask.getByRole('button', { name: 'Allow' }).click();
      await until('the live list', async () => /#42 Live issue from the connector/.test(await frame.locator('#list').innerText().catch(() => '')));
      assert.equal(await frame.locator('#state').innerText(), 'Live from GitHub (list_issues)', 'a page is offered read tools only');
      assert.deepEqual((await fixture({ action: 'calls' })).connectorCalls, [{ owner: 'acme', repo: 'infra', state: 'OPEN' }]);
      await page.locator('[data-testid="artifact-connector"]').waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'web-connector-live.png') });
      assert.deepEqual(await api(page, `/api/artifacts/connectors/grants?id=${issues.id}`), { granted: ['github'] });
      const write = await api(page, '/api/artifacts/connectors', { id: issues.id, op: 'callTool', data: { server: 'github', tool: 'create_issue', args: { title: 'x' } } });
      assert.equal(write.error.code, 'blocked_by_policy');
      // Refresh in the page reads again without asking.
      await frame.locator('#refresh').click();
      await until('a second read', async () => (await fixture({ action: 'calls' })).connectorCalls.length === 2);
      assert.equal(await ask.count(), 0);
    });

    await t.test('web: the + of the project panel pins an artifact, which opens as a live tab', async () => {
      await page.locator('[data-testid="artifact-viewer"] button[aria-label="Close"]').click();
      await page.locator('[data-testid="artifact-viewer"]').waitFor({ state: 'detached' });
      const issues = (await api(page, `/api/artifacts/list?projectId=${project.id}`)).artifacts.find((a) => a.title === 'Issue status');
      assert.equal(await page.evaluate((id) => window.__vxProjectChat?.(id), project.id), true);
      // The project chat opens its Threads and Context tabs.
      await page.locator('[data-testid="project-threads"]').first().waitFor({ timeout: 20_000 });
      const plus = page.locator('[data-sidebar-right-session] [data-dockkit-add-tab]:visible').first();
      if (shots) await page.screenshot({ path: join(shots, 'web-before-plus.png') });
      await plus.waitFor({ timeout: 20_000 });
      const menu = page.locator('[data-testid="vpt-plus-menu"]');
      await until('the + menu', async () => { if (!(await menu.count())) await plus.click(); await delay(300); return (await menu.count()) > 0; }, 40);
      assert.match(await menu.innerText(), /Scheduled tasks[\s\S]*Pin an artifact[\s\S]*More tabs/);
      assert.equal(await page.locator('[data-testid="vpt-plus-artifact"]').count(), 0, 'nothing is pinned yet');
      await menu.locator('[data-testid="vpt-plus-pin"]').click();
      const option = menu.locator('[data-testid="vpt-pick-artifact"]', { hasText: 'Issue status' });
      await option.waitFor({ timeout: 20_000 });
      if (shots) await page.screenshot({ path: join(shots, 'web-pin-picker.png') });
      await option.click();
      await menu.waitFor({ state: 'detached' });
      assert.deepEqual((await api(page, `/api/artifacts/pins?projectId=${project.id}`)).pins.map((p) => p.title), ['Issue status']);
      const tab = page.locator(`[data-testid="project-artifact-tab"][data-artifact="${issues.id}"]`);
      await tab.waitFor({ timeout: 20_000 });
      const frame = page.frameLocator('[data-testid="project-artifact-tab"] [data-testid="artifact-frame"]');
      // The connector was allowed for this page before: it reads live in the tab too.
      await until('the live list in the tab', async () => /#42 Live issue from the connector/.test(await frame.locator('#list').innerText().catch(() => '')));
      if (shots) await page.screenshot({ path: join(shots, 'web-pinned-tab.png') });
      await until('the + menu again', async () => { if (!(await menu.count())) await plus.click(); await delay(300); return (await menu.count()) > 0; }, 40);
      assert.match(await menu.locator('[data-testid="vpt-plus-artifact"]').innerText(), /Issue status/);
      if (shots) await page.screenshot({ path: join(shots, 'web-plus-menu.png') });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
    });

    await t.test('web: Share makes a public link; Stop sharing turns it off', async () => {
      await page.route('**/__harness/api/me', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ login: 'acme' }) }));
      const pane = page.locator('[data-testid="artifact-pane"]');
      await pane.getByRole('button', { name: 'Share' }).click();
      const dialog = page.locator('[data-testid="artifact-share"]');
      await dialog.waitFor();
      await until('private until shared', async () => (await dialog.locator('[data-testid="artifact-share-private"]').getAttribute('aria-checked')) === 'true');
      await dialog.locator('[data-testid="artifact-share-link"]').click();
      const url = await until('the link', async () => (await dialog.locator('[data-testid="artifact-share-url"]').inputValue().catch(() => '')) || null);
      const m = /\/s\/acme\/([A-Za-z0-9_-]{32,64})$/.exec(url);
      assert(m, url);
      if (shots) await page.screenshot({ path: join(shots, 'web-share.png') });
      const shared = await page.evaluate(async (token) => { const r = await fetch('/api/artifacts/shared?token=' + token); return { status: r.status, csp: r.headers.get('content-security-policy'), text: await r.text() }; }, m[1]);
      assert.equal(shared.status, 200);
      assert.match(shared.csp, /^sandbox /);
      assert.match(shared.csp, /frame-ancestors 'none'/);
      assert.match(shared.text, /Issue status/);
      await dialog.getByRole('button', { name: 'Stop sharing' }).click();
      await until('private again', async () => (await dialog.locator('[data-testid="artifact-share-private"]').getAttribute('aria-checked')) === 'true');
      const gone = await page.evaluate(async (token) => (await fetch('/api/artifacts/shared?token=' + token)).status, m[1]);
      assert.equal(gone, 404);
      // Unpin from the tab closes it and takes it off the menu.
      await pane.locator('[data-testid="artifact-unpin"]').click();
      await until('the tab closed', async () => (await page.locator('[data-testid="project-artifact-tab"]').count()) === 0);
      assert.deepEqual((await api(page, `/api/artifacts/pins?projectId=${project.id}`)).pins, []);
    });

    await t.test('the chat beside an artifact knows which one is open', async () => {
      const made = await api(page, '/api/artifacts/whiteboard/create', { title: 'Open board' });
      const boardId = made.artifact?.id ?? made.id;
      assert.ok(boardId, 'a whiteboard is made');
      const { sessionId: chat } = await api(page, '/api/artifacts/chat', { id: boardId });
      const before = (await fixture({ action: 'calls' })).calls.length;
      await fixture({ action: 'session.prompt', sessionId: chat, text: 'draw something' });
      const call = await until('the chat turn', async () => (await fixture({ action: 'calls' })).calls.slice(before).find((c) => c.lastText.includes('draw something')));
      assert.match(call.openHere ?? '', new RegExp('whiteboard "Open board" \\(id ' + boardId + '\\)'));
      // Another chat gets no such context.
      assert.equal((await fixture({ action: 'calls' })).calls.slice(0, before).some((c) => c.openHere), false);
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
