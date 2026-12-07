/** Real Chromium, round 13: what the Missions page says after Go, and the wait with a default answer. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r13.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r13-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async prompt(req) { agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
let t = Date.parse('2026-11-11T09:00:00.000Z'), away = false;
const store = createStore(join(root, 'state.json'));
const service = createMissionService({ store, sc, backgroundLane: async () => {}, pollMs: 5, followMs: 1000, clock: () => new Date(t) });
const runtime = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; window.__ModuleLoader__={load({factory}) {const module=factory((name)=>{if(name==='react')return React;throw new Error(name)});const ctx={slots:{inject(_name,fn){fn()},register(meta,Component){if(meta.name==='main')createRoot(document.getElementById('app')).render(React.createElement(Component,meta.inject()));return ()=>{}}},uiWorkspace:{openSession(){}},layout:{}};module.apply(ctx)}};`, resolveDir: process.env.VERTEX_TEST_NODE_MODULES ?? here }, bundle: true, write: false, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
const server = createServer(async (req, res) => {
  try {
    // The harness is away: what stands in front of it answers with a page, not with JSON.
    if (away && req.url.startsWith('/api/')) { res.statusCode = 502; res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Starting</title>'); return; }
    if (req.url === '/api/missions/state') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(await service.state({ timeZone: req.headers['x-time-zone'] }))); return; }
    if (req.url === '/api/missions/act') { let body = ''; for await (const chunk of req) body += chunk; try { const answer = await service.act(JSON.parse(body)); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer)); } catch (e) { res.statusCode = e.status ?? 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: e.message })); } return; }
    if (req.url === '/runtime.js') { res.setHeader('content-type', 'text/javascript'); res.end(runtime.outputFiles[0].text); return; }
    if (req.url === '/missions.js') { res.setHeader('content-type', 'text/javascript'); res.end(await readFile(join(here, 'client.js'))); return; }
    if (req.url === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
    res.setHeader('content-type', 'text/html'); res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div><script src="/runtime.js"></script><script src="/missions.js"></script></body></html>');
  } catch (e) { res.statusCode = 500; res.end(e.message); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
// The page reads the state by itself every five seconds while it is looked at. Here it is
// not, so every reading in this test is one the test asked for, or one the page chose to do.
await page.addInitScript(() => Object.defineProperty(document, 'hidden', { get: () => true }));
const check = { id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' };
const settled = async () => { for (let i = 0; i < 5; i++) { await service.idle(); await new Promise((resolve) => setTimeout(resolve, 10)); } };
try {
  // ---- After Go, the page says what happened.
  const { mission } = await service.act({ action: 'mission.create', mission: { title: 'Release', objective: 'Release it', cwd: root, checks: [check], budget: { tokens: 1000 }, steps: [{ id: 'publish', title: 'Publish', prompt: 'Publish the release to everyone.', waitForGo: true }] } });
  const { run } = await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await settled();
  // The budget is used up while the run waits.
  await store.update((data) => { data.runs.find((r) => r.id === run.id).usage = { ms: 0, tokens: 5000, reported: true }; });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  const wait = page.getByTestId('wait'), alert = page.getByRole('alert');
  await wait.getByRole('button', { name: 'Go', exact: true }).click();
  await alert.getByText('You said Go, but the run is paused on its budget: the step was not started. Add budget on the Missions page to continue.', { exact: true }).waitFor();
  await wait.waitFor({ state: 'detached', timeout: 3000 });
  await page.getByText('paused on budget', { exact: true }).first().waitFor();
  await page.getByText(/^You said Go, .+\. The run is paused on its budget, and the step was not started\.$/).waitFor();
  assert.equal(await page.getByText('You said Go: the step started.').count(), 0);
  assert.equal(agents.size, 0, 'the step was not started');
  // ---- A wait with a limit: the editor chooses what happens when nobody answers, and the wait says it.
  const careful = (await service.act({ action: 'mission.create', mission: { title: 'Careful', objective: 'Release with a pause', cwd: root, checks: [check], steps: [{ id: 'ship', title: 'Ship', prompt: 'Ship it to everyone.', waitForGo: true }] } })).mission;
  await page.getByRole('button', { name: 'Missions', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.locator('article', { hasText: 'Careful' }).getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  // Without a limit there is nothing to choose: the wait never ends by itself.
  assert.equal(await page.getByLabel('Wait for me before this step').isChecked(), true);
  assert.equal(await page.getByLabel('If nobody answers in time').count(), 0);
  await page.getByLabel('End the wait after, in minutes (optional)').fill('30');
  const choice = page.getByLabel('If nobody answers in time');
  assert.equal(await choice.inputValue(), 'stop', 'Stop is the default');
  assert.deepEqual(await choice.locator('option').allTextContents(), ['Stop: the run ends, and the step is not started', 'Go: the step starts by itself']);
  await choice.selectOption('go');
  await page.getByRole('button', { name: 'Save mission', exact: true }).click();
  await page.getByRole('heading', { name: 'Careful', exact: true, level: 2 }).waitFor();
  let saved = (await service.state()).missions.find((m) => m.id === careful.id);
  assert.deepEqual([saved.steps[0].waitLimitMinutes, saved.steps[0].waitDefault], [30, 'go']);
  // It comes back in the editor.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.getByLabel('If nobody answers in time').inputValue(), 'go');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.locator('article', { hasText: 'Careful' }).getByRole('button', { name: 'Open mission', exact: true }).click();
  // The run waits: the wait says when it ends by itself, and what happens then.
  await page.getByRole('button', { name: 'Start mission', exact: true }).click(); await settled(); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByTestId('wait').getByText(/Without an answer by .+, the step starts by itself \(Go by default\)\. Waiting does not count against the time budget\./).waitFor();
  const sessions = agents.size;
  // Nobody answers: the step starts by itself, and the run says that nobody said Go.
  t += 31 * 60_000; assert.equal((await service.waitTick()).length, 1); await settled();
  assert.equal(agents.size, sessions + 1, 'the step started by itself');
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText(/^Nobody answered within 30 minutes: Go by default, .+\.$/).waitFor();
  assert.equal(await page.getByText(/^You said Go, /).count(), 1, 'only the run a person answered says "You said Go"');
  // ---- Numbers per mission: this week against last week, in the zone of this browser.
  // One run of Careful on Sunday 8 November at 23:30 UTC: last week in UTC, already Monday in Paris.
  await store.update((data) => { const made = data.runs.find((r) => r.missionId === careful.id); made.createdAt = '2026-11-08T23:30:00.000Z'; made.revision++; });
  t = Date.parse('2026-11-11T09:00:00.000Z');
  const weeksIn = async (timezoneId) => {
    const context = await browser.newContext({ timezoneId, viewport: { width: 1280, height: 900 } }), view = await context.newPage(); view.on('pageerror', (e) => errors.push(e.message));
    try {
      await view.goto(`http://127.0.0.1:${server.address().port}`);
      const numbers = view.getByTestId('numbers'); await numbers.locator('summary').click();
      const row = numbers.locator('tbody tr').filter({ has: view.getByRole('link', { name: 'Careful', exact: true }) });
      return { head: (await numbers.locator('thead th').allInnerTexts()).map((text) => text.trim()).slice(-3), now: (await row.locator('td[data-week="now"]').innerText()).trim(), before: (await row.locator('td[data-week="before"]').innerText()).trim(), said: await row.locator('td[data-week="now"]').getAttribute('title'), note: await view.getByTestId('numbers-weeks').innerText() };
    } finally { await context.close(); }
  };
  const paris = await weeksIn('Europe/Paris'), utc = await weeksIn('UTC');
  assert.deepEqual(paris.head, ['This week', 'Last week', 'Runs per day']);
  assert.match(paris.now, /^1 run \(\+1\), 1 verified, \d+ s$/); assert.equal(paris.before, 'no run');
  assert.match(paris.said, /^This week: 1 run, 1 verified, \d+ s running\. Last week: no run\.$/);
  assert.match(paris.note, /A week starts on Monday, in your time zone \(Europe\/Paris\)\.$/);
  assert.equal(utc.now, 'no run'); assert.match(utc.before, /^1 run, 1 verified, \d+ s$/);
  assert.match(utc.note, /in your time zone \(UTC\)\.$/);
  assert.deepEqual(errors, []); console.log('missions browser, round 13: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
