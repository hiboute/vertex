/**
 * Pinned dsh host: project-threads with project-memory against a scripted
 * model. A project chat is made in the coordinator preset with its tools; the
 * coordinator starts a thread; the thread answers; its answer, status line and
 * pull request reach the lists; and the project chat is woken with a
 * [Thread report]. No external model request is made.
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
  for (const [name, target] of [['@local/project-memory', join(ROOT, 'project-memory')], ['@local/automations', join(ROOT, 'automations')], ['@local/project-threads', join(ROOT, 'project-threads')], ['@local/project-threads-test', join(HERE, 'project-threads-fixture')]]) {
    assert.equal(JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).name, name);
    await symlink(target, join(profile, 'node_modules', name));
    pkg.dependencies[name] = 'link:' + target;
    pkg.dsh.profile.bundles.push(name);
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  await writeFile(join(profile, 'cordis.patch.yml'), '[]\n');
}

async function startHost(home, cwd, userHome) {
  const env = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: userHome, LANG: 'C.UTF-8', DSH_HOME: home, NO_COLOR: '1', VERTEX_RUNTIME_TEST: '1', VERTEX_TEST_SETTINGS_STUB: '1', VERTEX_TEST_CWD: cwd, VERTEX_TEST_MODULES: MODULES };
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
  for (let i = 0; i < 900; i++) {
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

test('project-threads in pinned dsh: project chat, a thread, its report', { timeout: 240_000 }, async (t) => {
  const { chromium } = require('playwright');
  const temp = await mkdtemp(join(tmpdir(), 'vertex-project-threads-'));
  const home = join(temp, 'dsh'), cwd = join(temp, 'workspace'), userHome = join(temp, 'home');
  let host, browser;
  t.after(async () => { await browser?.close(); await host?.stop(); await rm(temp, { recursive: true, force: true }); });
  await mkdir(cwd); await mkdir(userHome);
  await createProfile(home);
  try {
    host = await startHost(home, cwd, userHome);
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
    const page = await (await browser.newContext()).newPage();
    await page.goto(host.url, { waitUntil: 'networkidle' });
    const fixture = (body) => api(page, '/api/project-threads-test/act', body);
    const events = async (sessionId) => (await fixture({ action: 'session.events', sessionId })).events;
    const texts = (list, role) => list.filter((e) => e.type === role).map((e) => JSON.stringify(e.data));

    const { project } = await api(page, '/api/project-memory/act', { action: 'project.new', name: 'Probe project' });
    const empty = await api(page, `/api/project-threads/project?projectId=${project.id}`);
    assert.equal(empty.coordinatorId, null);
    assert.deepEqual(empty.threads, []);

    const { sessionId: coordinatorId } = await api(page, '/api/project-threads/act', { action: 'coordinator.ensure', projectId: project.id });
    const again = await api(page, '/api/project-threads/act', { action: 'coordinator.ensure', projectId: project.id });
    assert.equal(again.sessionId, coordinatorId, 'one project chat per project');
    assert.deepEqual(await api(page, `/api/project-threads/of?sessionId=${coordinatorId}`), { role: 'coordinator', projectId: project.id, coordinatorId, projectName: 'Probe project' });

    await fixture({ action: 'session.prompt', sessionId: coordinatorId, text: 'START the probe' });

    const calls = async () => (await fixture({ action: 'calls' })).calls;
    await t.test('the project chat runs the coordinator preset with its tools', async () => {
      const first = await until('the coordinator request', async () => (await calls()).find((c) => c.tools.includes('start_thread')));
      for (const name of ['start_thread', 'message_thread', 'read_thread', 'list_threads', 'resolve_thread', 'stop_thread', 'react', 'schedule_task', 'list_scheduled_tasks', 'change_scheduled_task', 'list_hosts', 'move_thread']) assert(first.tools.includes(name), name);
      assert(!first.tools.includes('message_coordinator'));
    });

    let thread;
    await t.test('start_thread makes a thread that works and is listed', async () => {
    const view = await until('the thread', async () => { const v = await api(page, `/api/project-threads/project?projectId=${project.id}`); return v.threads.length ? v : null; });
      thread = view.threads[0];
      assert.equal(thread.title, 'Probe the fixture');
      assert.equal(thread.startedBy, 'coordinator');
      assert.equal(thread.kind, 'code');
      const brief = await until('the brief', async () => { const all = texts(await events(thread.id), 'user/message').join('\n'); return all.includes('PROBE') ? all : null; });
      assert.match(brief, /started by its coordinator/);
      assert.match(brief, /Answer PROBE-DONE/);
      const threadCall = await until('the thread request', async () => (await calls()).find((c) => c.lastText.includes('Answer PROBE-DONE')));
      assert(threadCall.tools.includes('message_coordinator'), 'a thread gets message_coordinator');
      assert(!threadCall.tools.includes('start_thread'));
      assert(threadCall.tools.includes('update_progress'), 'a thread gets update_progress');
      assert.equal((await api(page, `/api/project-threads/of?sessionId=${thread.id}`)).role, 'thread');
      assert.deepEqual(thread.host, { kind: 'cloud', name: 'Cloud' }, 'a thread started with no host runs in the cloud');
      const hosts = await api(page, `/api/project-threads/hosts?projectId=${project.id}&sessionId=${thread.id}`);
      assert.equal(hosts.hosts[0].id, 'cloud'); assert.equal(hosts.host.kind, 'cloud');
    });

    await t.test('the thread answer reaches the lists and wakes the project chat', async () => {
      const done = await until('the thread status', async () => { const v = await api(page, `/api/project-threads/project?projectId=${project.id}`); const x = v.threads.find((y) => y.id === thread.id); return x?.state === 'idle' && /PROBE-DONE/.test(x.status ?? '') ? x : null; });
      assert.match(done.status, /PROBE-DONE/);
      assert.deepEqual(done.pullRequests.map((p) => p.number), [999]);
      assert.equal(done.progress?.total, 3, 'the step list the thread posted');
      assert.equal(done.progress.done, 1);
      assert.deepEqual(done.progress.steps.map((s) => s.state), ['done', 'doing', 'todo']);
      const of = await api(page, `/api/project-threads/of?sessionId=${thread.id}`);
      assert.equal(of.progress.current, 'Answer');
      const report = await until('the report', async () => (await events(coordinatorId)).find((e) => e.type === 'user/message' && e.data?.source?.kind === 'project-thread'));
      assert.equal(report.data.source.form, 'notice');
      assert.match(JSON.stringify(report.data), /\[Thread report\]/);
      assert.match(JSON.stringify(report.data), /PROBE-DONE/);
      await until('the coordinator to read it', async () => texts(await events(coordinatorId), 'assistant/message').some((x) => x.includes('REPORT-SEEN')));
    });

    await t.test('web: a project opens on its project chat, the Threads panel lists the thread, a thread shows its steps', async () => {
      const shots = process.env.PROJECT_THREADS_SHOTS;
      await page.setViewportSize({ width: 1440, height: 900 });
      assert.equal(await page.evaluate((id) => window.__vxProjectChat?.(id), project.id), true, 'project-threads takes the opening of a project');
      const panel = page.locator('[data-testid="project-threads"]');
      await panel.waitFor({ timeout: 20_000 });
      await panel.locator(`[data-thread="${thread.id}"]`).waitFor({ timeout: 20_000 });
      assert.match(await panel.innerText(), /Probe the fixture/);
      assert.match(await panel.innerText(), /1\/3/, 'the row shows the steps done');
      // As Claude: no strip above the composer of the project chat; the coordinator's eyes under the
      // person's message; a link to the thread under the reply that started it, its steps on hover.
      assert.equal(await page.locator('[data-testid="vpt-dock"]').count(), 0, 'nothing above the composer of the project chat');
      const reaction = page.locator('[data-testid="vpt-reaction"]').first();
      await reaction.waitFor({ timeout: 20_000 });
      assert.match(await reaction.innerText(), /\u{1F440}/u);
      const link = page.locator(`[data-testid="vpt-links"] [data-thread-link="${thread.id}"]`).first();
      await link.waitFor({ timeout: 20_000 });
      assert.match(await link.innerText(), /Probe the fixture/);
      await link.hover();
      const hoverSteps = page.locator('[data-testid="vpt-link-steps"]').first();
      await hoverSteps.waitFor({ timeout: 10_000 });
      assert.match(await hoverSteps.innerText(), /Read the brief[\s\S]*Answer[\s\S]*Report/);
      if (shots) await page.screenshot({ path: join(shots, 'web-thread-link-hover.png') });
      // As Claude: the project's name heads its chat, with a menu for the settings and the views; no tool lines.
      const title = page.locator('[data-testid="vpt-project-title"]');
      await title.waitFor({ timeout: 20_000 });
      assert.match(await title.innerText(), /Probe project/);
      assert.equal(await page.locator('[data-slot="main.conversation"][data-vx-pc-clean] [data-chat-flow-kind="tool-call"]:visible').count(), 0, 'no tool lines in the project chat');
      await title.click();
      const pmenu = page.locator('[data-testid="vpt-project-menu"]');
      await pmenu.waitFor({ timeout: 10_000 });
      assert.match(await pmenu.innerText(), /Instructions and files[\s\S]*Show activity and stats/);
      if (shots) await page.screenshot({ path: join(shots, 'web-project-menu.png') });
      await page.keyboard.press('Escape');
      await page.mouse.move(5, 5);
      if (shots) await page.screenshot({ path: join(shots, 'web-project-chat.png') });
      // As Claude: the thread opens in the panel, beside the project chat that stays in the main view.
      await link.click();
      const pane = page.locator(`[data-testid="vpt-thread"][data-open-thread="${thread.id}"]`);
      await pane.waitFor({ timeout: 20_000 });
      await until('the thread conversation', async () => /PROBE-DONE/.test(await pane.innerText()));
      assert.match(await pane.locator('[data-testid="vpt-steps"]').innerText(), /Read the brief[\s\S]*Answer[\s\S]*Report/, 'the steps in the panel');
      assert.equal(await page.locator(`[data-testid="vpt-links"] [data-thread-link="${thread.id}"]`).count() > 0, true, 'the project chat stays in the main view');
      if (shots) await page.screenshot({ path: join(shots, 'web-thread-in-panel.png') });
      await pane.locator('textarea').fill('STEER-ME please');
      await pane.locator('textarea').press('Enter');
      await until('the message in the thread', async () => texts(await events(thread.id), 'user/message').some((x) => x.includes('STEER-ME')));
      await until('the message in the panel', async () => /STEER-ME/.test(await pane.innerText()));
      await pane.getByRole('button', { name: 'Back to the threads' }).click();
      await panel.locator(`[data-thread="${thread.id}"]`).waitFor();
      await panel.locator(`[data-thread="${thread.id}"]`).click();
      await pane.getByRole('button', { name: 'Thread actions' }).click();
      await pane.locator('[data-testid="vpt-thread-menu"]').getByRole('menuitem', { name: 'Open in the main view' }).click();
      const steps = page.locator('[data-testid="vpt-dock"] [data-testid="vpt-steps"]');
      await steps.waitFor({ timeout: 20_000 });
      assert.match(await steps.innerText(), /Read the brief[\s\S]*Answer[\s\S]*Report/);
      assert.doesNotMatch(await page.locator('[data-testid="vpt-dock"]').innerText(), /started by|project chat/, 'only the steps, no strip');
      if (shots) {
        await page.screenshot({ path: join(shots, 'web-thread-steps.png') });
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.waitForTimeout(400);
        await page.screenshot({ path: join(shots, 'web-thread-steps-dark.png') });
        await page.evaluate((id) => window.__vxProjectChat(id), project.id);
        await panel.locator(`[data-thread="${thread.id}"]`).waitFor({ timeout: 20_000 });
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(shots, 'web-project-chat-dark.png') });
        await page.emulateMedia({ colorScheme: 'light' });
      }
    });

    await t.test('web: the Threads tab as Claude\'s: search, the thread menu (pin, rename), Context and Scheduled tabs', async () => {
      const shots = process.env.PROJECT_THREADS_SHOTS;
      await page.evaluate((id) => window.__vxProjectChat(id), project.id);
      const panel = page.locator('[data-testid="project-threads"]');
      const row = panel.locator(`[data-thread="${thread.id}"]`);
      await row.waitFor({ timeout: 20_000 });
      await panel.getByRole('searchbox', { name: 'Search threads' }).fill('nothing-like-this');
      await panel.getByText('No thread matches.').waitFor();
      await panel.getByRole('searchbox', { name: 'Search threads' }).fill('probe');
      await row.waitFor();
      await row.hover();
      await row.getByRole('button', { name: 'Thread menu' }).click();
      const menu = panel.locator('[data-testid="vpt-menu"]');
      for (const item of ['Open in the main view', 'Open in new window', 'Copy link', 'Rename', 'Pin', 'Add a reminder', 'Resolve', 'Delete']) assert.match(await menu.innerText(), new RegExp(item));
      if (shots) await page.screenshot({ path: join(shots, 'web-thread-menu.png') });
      // Where it runs: the chip on the row, and Run on in the menu (the cloud, ticked).
      assert.match(await row.locator('[data-testid="vpt-host"]').innerText(), /Cloud/);
      await menu.locator('[data-testid="vpt-runon"]').click();
      const cloud = menu.locator('[data-host="cloud"]');
      await cloud.waitFor({ timeout: 10_000 });
      assert.equal(await cloud.getAttribute('aria-checked'), 'true');
      assert.equal(await cloud.isDisabled(), true, 'it already runs in the cloud');
      if (shots) await page.screenshot({ path: join(shots, 'web-thread-run-on.png') });
      await menu.getByRole('button', { name: /Run on/ }).click();
      await menu.getByRole('menuitem', { name: 'Pin' }).click();
      await panel.locator('[data-group="pinned"]').waitFor({ timeout: 10_000 });
      await row.click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Add a reminder' }).click();
      await menu.getByRole('menuitem', { name: 'Tomorrow, 9:00' }).click();
      await until('the reminder', async () => (await api(page, `/api/project-threads/project?projectId=${project.id}`)).threads[0].remindAt);
      await row.click({ button: 'right' });
      await menu.getByRole('menuitem', { name: 'Rename' }).click();
      await row.getByRole('textbox', { name: 'Thread name' }).fill('Probe renamed');
      await row.getByRole('textbox', { name: 'Thread name' }).press('Enter');
      await until('the new name', async () => (await api(page, `/api/project-threads/project?projectId=${project.id}`)).threads[0].title === 'Probe renamed');
      await panel.getByRole('searchbox', { name: 'Search threads' }).fill('');
      if (shots) await page.screenshot({ path: join(shots, 'web-threads-tab.png') });
      // Context, open beside Threads.
      const context = page.locator('[data-testid="project-context"]');
      await page.getByText('Context', { exact: true }).first().click();
      await context.locator('[data-testid="vpt-context"]').waitFor({ timeout: 20_000 });
      assert.match(await context.innerText(), /All files[\s\S]*Instructions[\s\S]*Pinned[\s\S]*Name[\s\S]*Memory/);
      if (shots) await page.screenshot({ path: join(shots, 'web-context-tab.png') });
      // Scheduled tasks: on Automations, in the project's folder, listed in the tab.
      const made = await api(page, '/api/project-threads/act', { action: 'schedule.create', projectId: project.id, name: 'Weekly check', prompt: 'Check the dependencies.', schedule: { kind: 'weekly', time: '09:00', weekdays: [1], timeZone: 'UTC' } });
      assert.equal(made.task.name, 'Weekly check');
      assert.equal('secret' in made.task, false, 'never the task secret');
      const listed = await api(page, `/api/project-threads/scheduled?projectId=${project.id}`);
      assert.deepEqual(listed.tasks.map((x) => x.name), ['Weekly check']);
      await api(page, '/api/project-threads/act', { action: 'schedule.pause', projectId: project.id, id: made.task.id });
      assert.equal((await api(page, `/api/project-threads/scheduled?projectId=${project.id}`)).tasks[0].status, 'paused');
      await api(page, '/api/project-threads/act', { action: 'schedule.delete', projectId: 'other', id: made.task.id }, 404);
    });

    await t.test('resolve, summary', async () => {
      await api(page, '/api/project-threads/act', { action: 'thread.resolve', sessionId: thread.id, resolved: true });
      const view = await api(page, `/api/project-threads/project?projectId=${project.id}`);
      assert.equal(view.threads[0].state, 'done');
      assert.equal(view.counts.done, 1);
      const summary = await api(page, '/api/project-threads/summary');
      assert.equal(summary.projects[project.id].coordinatorId, coordinatorId);
      assert.equal(summary.projects[project.id].counts.done, 1);
    });

    await t.test("the person's reactions and replies on the coordinator's messages", async () => {
      const act = (body, status) => api(page, '/api/project-threads/act', body, status);
      assert.deepEqual(await act({ action: 'message.react', sessionId: coordinatorId, key: 'I started two threads', emoji: '\u{1F44D}' }), { reacted: true });
      let marks = await api(page, `/api/project-threads/reactions?sessionId=${coordinatorId}`);
      assert.deepEqual(marks.mine, [{ key: 'I started two threads', emoji: '\u{1F44D}' }]);
      assert.deepEqual(await act({ action: 'message.react', sessionId: coordinatorId, key: 'I started two threads', emoji: '\u{1F44D}' }), { reacted: false });
      await act({ action: 'message.react', sessionId: thread.id, key: 'x', emoji: '\u{1F44D}' }, 404);
      await act({ action: 'message.reply', sessionId: coordinatorId, key: 'I started two threads', quote: 'I started two threads', text: '  ' }, 400);
      assert.deepEqual(await act({ action: 'message.reply', sessionId: coordinatorId, key: 'I started two threads', quote: 'I started two threads', text: 'REPLY-PROBE' }), { sent: true });
      marks = await api(page, `/api/project-threads/reactions?sessionId=${coordinatorId}`);
      assert.equal(marks.mine.length, 0);
      assert.equal(marks.replies[0].text, 'REPLY-PROBE');
      await until('the reply in the project chat', async () => texts(await events(coordinatorId), 'user/message').some((x) => x.includes('Replying to \\"I started two threads\\"') && x.includes('REPLY-PROBE')));
    });

    await t.test('the project settings choose the models of its coordinator and threads, the default stays', async () => {
      const CLOUD = { provider: 'cloud-fixture', model: 'claude-sonnet-5-5' };
      await fixture({ action: 'settings.set', projectId: project.id, settings: { coordinatorModel: CLOUD, threadModel: CLOUD, threadEffort: 'high' } });
      const { sessionId: started } = await api(page, '/api/project-threads/act', { action: 'thread.new', projectId: project.id, kind: 'code', prompt: 'MODEL-PROBE thread' });
      const call = await until('the thread request', async () => (await calls()).find((c) => c.lastText.includes('MODEL-PROBE thread')));
      assert.deepEqual({ provider: call.provider, model: call.model }, CLOUD, 'the thread runs on the project thread model');
      const header = (await events(started)).find((e) => e.type === 'request/header')?.data?.header?.config;
      assert.equal(header?.reasoningEffort, 'high', 'the thread effort');
      const { sessionId: fresh } = await api(page, '/api/project-threads/act', { action: 'coordinator.restart', projectId: project.id });
      await fixture({ action: 'session.prompt', sessionId: fresh, text: 'MODEL-PROBE coordinator' });
      const coordinatorCall = await until('the coordinator request', async () => (await calls()).find((c) => c.lastText.includes('MODEL-PROBE coordinator')));
      assert.deepEqual({ provider: coordinatorCall.provider, model: coordinatorCall.model }, CLOUD, 'the new project chat runs on the coordinator model');
      assert.deepEqual((await fixture({ action: 'default.model' })).selection, { provider: 'spark-fixture', model: 'spark' }, 'the model new chats start with is unchanged');
      await fixture({ action: 'settings.set', projectId: project.id, settings: {} });
    });

    await t.test('Remove from project: the session leaves the project and stays a session of its own', async () => {
      const { sessionId: started } = await api(page, '/api/project-threads/act', { action: 'thread.new', projectId: project.id, kind: 'code', prompt: 'DETACH-PROBE thread' });
      await until('the thread in the list', async () => (await api(page, `/api/project-threads/project?projectId=${project.id}`)).threads.some((x) => x.id === started));
      assert.equal((await api(page, `/api/project-threads/of?sessionId=${started}`)).role, 'thread');
      const done = await api(page, '/api/project-threads/act', { action: 'thread.detach', sessionId: started });
      assert.deepEqual(done, { sessionId: started, detached: true, projectId: project.id });
      assert(!(await api(page, `/api/project-threads/project?projectId=${project.id}`)).threads.some((x) => x.id === started), 'out of the Threads list');
      assert.equal((await api(page, `/api/project-threads/of?sessionId=${started}`)).role, null);
      assert(!(await api(page, `/api/project-memory/overview?projectId=${project.id}`)).chats.some((c) => c.id === started), 'out of the project page, though it runs in the project folder');
      await api(page, '/api/project-threads/act', { action: 'thread.detach', sessionId: started }, 404);
      await api(page, '/api/project-threads/act', { action: 'thread.detach', sessionId: coordinatorId }, 400);
    });

    await t.test('the project page groups the project chat with the threads it started, then the person\'s own sessions', async () => {
      const view = await api(page, `/api/project-threads/project?projectId=${project.id}`);
      const overview = await api(page, `/api/project-memory/overview?projectId=${project.id}`);
      const coordinators = overview.chats.filter((c) => c.preset === 'coordinator').map((c) => c.id);
      assert(coordinators.includes(view.coordinatorId) && coordinators.includes(coordinatorId), 'both project chats carry their preset');
      const shots = process.env.PROJECT_THREADS_SHOTS;
      // The sidebar's tree: the thread nested under its project chat, its own row out of its folder.
      const tree = await api(page, '/api/project-threads/tree');
      const mineTree = tree.projects.find((x) => x.projectId === project.id);
      assert.equal(mineTree.coordinatorId, view.coordinatorId);
      assert.deepEqual(mineTree.coordinators, [view.coordinatorId, coordinatorId]);
      assert.deepEqual(mineTree.threads.map((x) => x.id), [thread.id], 'only the threads the project chat started');
      const nested = page.locator(`[data-testid="vpt-tree"] [data-thread="${thread.id}"]`);
      await nested.waitFor({ timeout: 30_000 });
      assert.match(await nested.innerText(), /Probe renamed/);
      await until('the thread row out of its folder', async () => !(await page.locator(`[data-row-key="session:${thread.id}"]`).isVisible()));
      if (shots) await page.screenshot({ path: join(shots, 'web-sidebar-tree.png') });
      await page.evaluate((id) => window.__vxProjectChat?.(id), project.id);
      await page.locator('[data-testid="project-threads"]').waitFor({ timeout: 20_000 });
      await page.getByText('Context', { exact: true }).first().click();
      await page.locator('[data-testid="vpt-cx-instructions"]').first().click();
      const group = page.locator('.vpj-group');
      await group.waitFor({ timeout: 20_000 });
      await until('the grouped threads', async () => /Probe renamed/.test(await group.innerText()));
      const text = await group.innerText();
      assert.match(text, /Project chat and threads/);
      assert.match(text, /earlier project chat/);
      // The thread the person started (MODEL-PROBE) is theirs: never in the project chat's group.
      const own = view.threads.find((x) => x.startedBy === 'person');
      assert(own, 'a thread the person started');
      assert(!text.includes(own.title), 'the person\'s own session stays out of the group');
      if (shots) await page.locator('.vpj-chats').screenshot({ path: join(shots, 'web-project-page-groups.png') });
      await group.getByRole('button', { name: /Project chat and threads/ }).click();
      assert.doesNotMatch(await group.innerText(), /Probe renamed/, 'the group folds');
    });
  } catch (error) {
    if (host) console.error(host.diagnostics());
    throw error;
  }
});
