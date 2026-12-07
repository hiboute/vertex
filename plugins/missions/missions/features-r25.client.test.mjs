/** Real Chromium, round 15 (issue 147, items 8 and 9): the list of runs marks a quiet run that waits with a short label, and an answer to a wait whose run was removed while it was on its way says "This run is gone.". VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r25.client.test.mjs */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createStore } from './store.js';
import { createMissionService } from './index.js';
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.VERTEX_TEST_NODE_MODULES ? join(process.env.VERTEX_TEST_NODE_MODULES, '__test__.cjs') : import.meta.url);
const { chromium } = require('playwright'), { build } = require('esbuild');
const root = await mkdtemp(join(tmpdir(), 'missions-r25-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async prompt(req) { agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
const T0 = Date.parse('2026-11-11T09:40:00.000Z'), MIN = 60_000; let t = T0, away = false, reads = 0;
const store = createStore(join(root, 'state.json'));
const service = createMissionService({ store, sc, backgroundLane: async () => {}, pollMs: 5, followMs: 1000, clock: () => new Date(t) });
const runtime = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; window.__ModuleLoader__={load({factory}) {const module=factory((name)=>{if(name==='react')return React;throw new Error(name)});const ctx={slots:{inject(_name,fn){fn()},register(meta,Component){if(meta.name==='main')createRoot(document.getElementById('app')).render(React.createElement(Component,meta.inject()));return ()=>{}}},uiWorkspace:{openSession(){}},layout:{}};module.apply(ctx)}};`, resolveDir: process.env.VERTEX_TEST_NODE_MODULES ?? here }, bundle: true, write: false, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
const server = createServer(async (req, res) => {
  try {
    // The harness is away: what stands in front of it answers with a page, not with JSON.
    if (away && req.url.startsWith('/api/')) { res.statusCode = 502; res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Starting</title>'); return; }
    if (req.url === '/api/missions/state') { reads += 1; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(await service.state({ timeZone: req.headers['x-time-zone'] }))); return; }
    if (req.url === '/api/missions/act') { let body = ''; for await (const chunk of req) body += chunk; try { const answer = await service.act(JSON.parse(body)); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer)); } catch (e) { res.statusCode = e.status ?? 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: e.message })); } return; }
    if (req.url === '/runtime.js') { res.setHeader('content-type', 'text/javascript'); res.end(runtime.outputFiles[0].text); return; }
    if (req.url === '/missions.js') { res.setHeader('content-type', 'text/javascript'); res.end(await readFile(join(here, 'client.js'))); return; }
    if (req.url === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
    res.setHeader('content-type', 'text/html'); res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div><script src="/runtime.js"></script><script src="/missions.js"></script></body></html>');
  } catch (e) { res.statusCode = 500; res.end(e.message); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC', locale: 'en-GB' }); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
// The page reads when asked only (Refresh, or after an action): what it shows is what the test last gave it.
await page.addInitScript(() => Object.defineProperty(document, 'hidden', { get: () => true }));
const check = { id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' };
const settled = async () => { for (let i = 0; i < 5; i++) { await service.idle(); await new Promise((resolve) => setTimeout(resolve, 10)); } };
const note = (title) => page.getByTestId('wait').filter({ hasText: `before the step "${title}".` });
const card = (title) => page.locator('article.vm-card').filter({ has: page.getByRole('heading', { name: `Mission ${title}`, exact: true }) });
const labels = (title) => card(title).locator('.vm-row.vm-between').first().locator('.vm-badge').allTextContents();
const refresh = () => Promise.all([page.waitForResponse((response) => response.url().endsWith('/api/missions/state')), page.getByRole('button', { name: 'Refresh', exact: true }).click()]);
try {
  const url = `http://127.0.0.1:${server.address().port}`;
  const start = async (title, step, more = {}) => {
    const { mission } = await service.act({ action: 'mission.create', mission: { title: `Mission ${title}`, objective: 'Release with a pause', cwd: root, checks: [check], ...more, steps: [{ id: 'ship', title, prompt: 'Ship it to everyone.', waitForGo: true, ...step }] } });
    const id = (await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision })).run.id; await settled(); return { id, missionId: mission.id };
  };
  const runOf = async (id) => { const state = await service.state(); return [...state.runs, ...state.archivedRuns].find((r) => r.id === id); };
  // The run is cancelled and its mission removed with its runs, behind the back of the page.
  const vanish = async ({ id, missionId }) => {
    await service.act({ action: 'run.cancel', id, revision: (await runOf(id)).revision }); await settled();
    await service.act({ action: 'mission.remove', id: missionId, revision: (await service.state()).missions.find((m) => m.id === missionId).revision });
    assert.equal(await runOf(id), undefined);
  };
  const loud = await start('Loud', { waitLimitMinutes: 30 }), hush = await start('Hush', { waitLimitMinutes: 30 }, { quiet: true }), calm = await start('Calm', {}, { quiet: true });
  const byGo = await start('ByGo', { waitLimitMinutes: 30 }), byStop = await start('ByStop', {}), byMore = await start('ByMore', { waitLimitMinutes: 30 });
  await page.goto(url); await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await note('Loud').waitFor();

  // ---- 9. The list of runs marks a quiet run that waits: nobody was told of it, so its label says where it is answered.
  assert.deepEqual(await labels('Hush'), ['Waiting for you', 'Quiet: answer here']);
  assert.deepEqual(await labels('Calm'), ['Waiting for you', 'Quiet: answer here'], 'with no limit too');
  assert.deepEqual(await labels('Loud'), ['Waiting for you'], 'a run that tells its person has no such label');
  assert.equal(await page.getByTestId('run-quiet-waits').count(), 2);
  // Given an hour more, it still waits and is still quiet: the label stays.
  await note('Hush').getByRole('button', { name: 'An hour more', exact: true }).click(); await note('Hush').getByTestId('wait-moved').waitFor();
  assert.deepEqual(await labels('Hush'), ['Waiting for you', 'Quiet: answer here']);
  // Answered: it no longer waits, and the label goes with "Waiting for you".
  await note('Hush').getByRole('button', { name: 'Go', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="run-quiet-waits"]').length === 1, null, { timeout: 60_000 });
  await settled(); await refresh();
  assert.equal((await labels('Hush')).includes('Quiet: answer here'), false); assert.equal((await labels('Hush')).includes('Waiting for you'), false);
  await note('Calm').getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="run-quiet-waits"]').length === 0, null, { timeout: 60_000 });
  assert.deepEqual(await labels('Loud'), ['Waiting for you']);
  void loud; void hush; void calm;

  // ---- 8. A run removed while the page still shows its wait: Go, Stop and An hour more say "This run is gone.", and the run leaves the page.
  for (const [run, title, name] of [[byGo, 'ByGo', 'Go'], [byStop, 'ByStop', 'Stop'], [byMore, 'ByMore', 'An hour more']]) {
    await vanish(run);
    assert.equal(await note(title).count(), 1, 'the page has not read since');
    await note(title).getByRole('button', { name, exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'This run is gone.' }).waitFor();
    assert.equal((await page.getByRole('alert').textContent()).trim(), 'This run is gone.');
    await note(title).waitFor({ state: 'detached' });
    assert.equal(await card(title).count(), 0);
    assert.doesNotMatch(await page.locator('.vm-page').textContent(), /No such run|did not go through/);
  }

  assert.deepEqual(errors, []); console.log('missions browser, round 25: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
