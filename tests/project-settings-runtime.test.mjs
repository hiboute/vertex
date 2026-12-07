/**
 * Pinned dsh host: project-settings with project-memory and project-threads
 * against the project-threads fixture's scripted model. The gear shows in the
 * project chat's header and opens Project settings; each tab loads; settings,
 * instructions and the archive persist; memory goes out as Markdown and comes
 * back; a memory request reaches the project chat. The gate's token totals
 * (/__harness/api/usage/sessions) and the automations list are stubbed in the
 * page: neither runs in a bare dsh. PROJECT_SETTINGS_SHOTS=dir saves screenshots.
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
  for (const [name, target] of [['@local/project-memory', join(ROOT, 'project-memory')], ['@local/project-threads', join(ROOT, 'project-threads')], ['@local/project-settings', join(ROOT, 'project-settings')], ['@local/project-threads-test', join(HERE, 'project-threads-fixture')]]) {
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
    const text = await response.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* Markdown */ }
    return { status: response.status, data };
  }, { path, body });
  assert.equal(result.status, expected, `${path}: ${JSON.stringify(result.data)}`);
  return result.data;
}
const until = async (what, fn, tries = 200) => {
  let last;
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await delay(150); }
  throw new Error(`Timed out waiting for ${what}.`);
};

test('project-settings in pinned dsh: the gear, every tab, what they save', { timeout: 240_000 }, async (t) => {
  const { chromium } = require('playwright');
  const shots = process.env.PROJECT_SETTINGS_SHOTS;
  const temp = await mkdtemp(join(tmpdir(), 'vertex-project-settings-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark', deviceScaleFactor: shots ? 2 : 1 });
    const page = await context.newPage();
    const fixture = (body) => api(page, '/api/project-threads-test/act', body);
    let threadIds = [];
    await page.route('**/__harness/api/usage/sessions*', (route) => route.fulfill({ json: { sessions: Object.fromEntries(threadIds.map((id, i) => [id, { calls: 40, input: 2_000_000_000 / (i + 1), output: 9_000_000 / (i + 1), cached: 1_800_000_000 / (i + 1), cacheWrite: 60_000_000 / (i + 1) }])) } }));
    await page.route('**/api/automations/state', (route) => route.fulfill({ json: { tasks: [
      { id: 'a1', name: 'Weekly DGX Spark model check', label: 'Every Sunday at 5:47 PM', status: 'active', projectId: projectRef.id, runs: [] },
      { id: 'a2', name: 'Weekly infra app and host updates', label: 'Every Sunday at 10:47 PM', status: 'paused', projectId: projectRef.id, runs: [] },
    ] } }));
    const projectRef = { id: '' };
    await page.goto(host.url, { waitUntil: 'networkidle' });

    const { project } = await api(page, '/api/project-memory/act', { action: 'project.new', name: 'Infra', icon: '\u{1F3E0}', repo: 'acme/infra' });
    projectRef.id = project.id;
    for (const [title, text, pin] of [
      ['Sparks first', 'AI compute runs on the Sparks’ GPUs, never on the server CPU.', true],
      ['Deploy without asking', 'Threads may merge their own PRs and push `claude/project-thread-*` branches.', true],
      ['Coder', 'Coder (coder.example.com) on LiteLLM `spark` via workflow coder-ai-sync.', false],
      ['Gitea', 'gitea.example.com on the server behind Access; star-mirror copies starred repos hourly.', false],
    ]) {
      const { memory } = await api(page, '/api/project-memory/act', { action: 'memory.create', projectId: project.id, memory: { title, text, source: { type: 'note', value: 'test' } } });
      if (pin) await api(page, '/api/project-memory/act', { action: 'memory.pin', projectId: project.id, id: memory.id, revision: memory.revision, pinned: true });
    }
    const { sessionId: coordinatorId } = await api(page, '/api/project-threads/act', { action: 'coordinator.ensure', projectId: project.id });
    await fixture({ action: 'session.prompt', sessionId: coordinatorId, text: 'START the probe' });
    const threads = await until('the thread', async () => { const v = await api(page, `/api/project-threads/project?projectId=${project.id}`); return v.threads.length && v.threads[0].pullRequests?.length ? v.threads : null; });
    threadIds = [...threads.map((x) => x.id), coordinatorId];

    await t.test('host: settings persist and are served to project-threads', async () => {
      const state = await api(page, `/api/project-settings/state?projectId=${project.id}`);
      assert.equal(state.project.name, 'Infra');
      assert.ok(state.models.some((m) => m.model === 'spark'));
      assert.equal(state.memory.pinned.length, 2);
      assert.equal(state.memory.files.length, 2);
      const saved = await api(page, '/api/project-settings/act', { action: 'settings.update', projectId: project.id, threadModel: { provider: 'spark-fixture', model: 'spark' }, repos: ['acme/vertex-harness'] });
      assert.deepEqual(saved.settings.repos, ['acme/vertex-harness']);
      await api(page, '/api/project-settings/act', { action: 'settings.update', projectId: project.id, threadModel: { provider: 'x' } }, 400);
    });

    await t.test('host: memory export and import', async () => {
      const md = await api(page, `/api/project-settings/memory/export?projectId=${project.id}`);
      assert.match(md, /## Read every thread[\s\S]*Sparks first[\s\S]*### Coder/);
      const pkg = await api(page, `/api/project-settings/memory/export?format=json&projectId=${project.id}`);
      assert.equal(pkg.format, 'vertex-task-package');
      assert.equal(pkg.memories.length, 4);
      const back = await api(page, '/api/project-settings/memory/import', { projectId: project.id, filename: 'notes.md', text: '- Releases go out on Tuesdays\n- The NAS RAID resync blocks NAS runners' });
      assert.equal(back.imported, 2);
      const after = await api(page, `/api/project-settings/state?projectId=${project.id}`);
      assert.equal(after.memory.files.length, 4);
    });

    await t.test('web: the gear in the project chat opens Project settings with every tab', async () => {
      assert.equal(await page.evaluate((id) => window.__vxProjectChat?.(id), project.id), true);
      const gear = page.locator('[data-testid="project-settings-gear"]').first();
      await gear.waitFor({ timeout: 20_000 });
      await gear.click();
      const dialog = page.locator('[data-testid="project-settings"]');
      await dialog.waitFor();
      await dialog.locator('[data-testid="ps-name"]').waitFor();
      assert.match(await dialog.innerText(), /Name and icon[\s\S]*What do you want to work on\?[\s\S]*Models[\s\S]*Coordinator[\s\S]*Threads[\s\S]*Continue threads automatically[\s\S]*Archive project/);
      await dialog.locator('[data-testid="ps-description"]').fill('Run the infra: server, NAS, GPU boxes and the harness.');
      await dialog.locator('[data-testid="ps-description"]').blur();
      await until('the description saved', async () => (await api(page, `/api/project-settings/state?projectId=${project.id}`)).project.description.startsWith('Run the infra'));
      if (shots) await page.screenshot({ path: join(shots, 'web-general.png') });

      await dialog.locator('[data-testid="ps-tab-memory"]').click();
      await dialog.locator('[data-testid="ps-instructions"]').waitFor();
      assert.match(await dialog.innerText(), /Project instructions[\s\S]*Auto memory[\s\S]*MEMORY\.md[\s\S]*Memory files[\s\S]*coder\.md/);
      if (shots) await page.screenshot({ path: join(shots, 'web-memory.png') });
      await dialog.locator('[data-testid="ps-memory-index"]').click();
      await dialog.locator('[data-testid="ps-memory-doc"]').waitFor();
      assert.match(await dialog.locator('[data-testid="ps-memory-doc"]').innerText(), /Sparks first[\s\S]*Deploy without asking/);
      if (shots) await page.screenshot({ path: join(shots, 'web-memory-index.png') });
      await dialog.locator('[data-testid="ps-memory-ask"]').fill('Forget the Airtel note');
      await dialog.locator('[data-testid="ps-memory-ask"]').press('Enter');
      await until('the request in the project chat', async () => JSON.stringify((await fixture({ action: 'session.events', sessionId: coordinatorId })).events).includes('Forget the Airtel note'));
      await dialog.locator('[data-testid="ps-memory-back"]').click();

      await dialog.locator('[data-testid="ps-tab-environment"]').click();
      await dialog.getByText('Repositories in every thread').waitFor();
      assert.match(await dialog.innerText(), /acme\/infra[\s\S]*acme\/vertex-harness[\s\S]*Your computer/);
      if (shots) await page.screenshot({ path: join(shots, 'web-environment.png') });

      await dialog.locator('[data-testid="ps-tab-usage"]').click();
      await dialog.locator('[data-testid="ps-threads"]').getByText('Probe the fixture').waitFor();
      await dialog.getByText('Weekly DGX Spark model check').waitFor();
      assert.match(await dialog.locator('[data-testid="ps-activity"]').innerText(), /Threads done[\s\S]*Pull requests[\s\S]*Code changes[\s\S]*Artifacts[\s\S]*Files/);
      if (shots) await page.screenshot({ path: join(shots, 'web-usage.png') });

      await dialog.locator('[data-testid="ps-tab-advanced"]').click();
      await dialog.locator('[data-testid="ps-pause"]').click();
      await until('paused', async () => (await api(page, `/api/project-settings/state?projectId=${project.id}`)).settings.paused);
      await dialog.locator('[data-testid="ps-debug-link"]').fill('https://harness.example/?project=another-project-1');
      await dialog.getByRole('button', { name: 'Add' }).click();
      await dialog.getByText('another-project-1').waitFor();
      if (shots) await page.screenshot({ path: join(shots, 'web-advanced.png') });
      // Delete project (Advanced): project-memory's dialog, what goes and what stays; Cancel keeps everything.
      await dialog.locator('[data-testid="ps-delete"]').click();
      const del = page.locator('[data-testid="delete-project"]');
      await del.getByText('Its project chat with the coordinator').waitFor();
      assert.equal(await del.locator('[data-testid="delete-project-confirm"]').isDisabled(), true);
      if (shots) await page.screenshot({ path: join(shots, 'web-delete.png') });
      await del.getByRole('button', { name: 'Cancel' }).click();
      await del.waitFor({ state: 'detached' });
      await dialog.waitFor();

      await dialog.locator('[data-testid="ps-tab-general"]').click();
      await dialog.locator('[data-testid="ps-archive"]').click();
      await until('archived', async () => (await api(page, `/api/project-settings/state?projectId=${project.id}`)).project.archivedAt);
      await dialog.locator('[data-testid="ps-archive"]').click();
      await until('back', async () => !(await api(page, `/api/project-settings/state?projectId=${project.id}`)).project.archivedAt);

      if (shots) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(shots, 'web-phone-general.png') });
        await dialog.locator('[data-testid="ps-tab-usage"]').click();
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(shots, 'web-phone-usage.png') });
        await page.setViewportSize({ width: 1440, height: 1000 });
      }
      await dialog.locator('[data-testid="ps-close"]').click();
      await dialog.waitFor({ state: 'detached' });
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
