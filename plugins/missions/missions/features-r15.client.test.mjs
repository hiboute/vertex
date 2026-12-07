/** Real Chromium, round 10 of features: the last 8 weeks in the numbers of a mission, and the time a wait for Go has left. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r15.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r15-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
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
  // ---- Numbers per mission: the last 8 weeks, week by week, in the zone of this browser.
  const { mission } = await service.act({ action: 'mission.create', mission: { title: 'Weekly', objective: 'Do the weekly work', cwd: root, checks: [check], steps: [{ id: 'work', title: 'Work', prompt: 'Do it.' }] } });
  const { run } = await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await settled();
  // Three runs: Tuesday of this week, Sunday 8 November at 23:30 UTC (last week in UTC, already Monday in Paris), and 1 October (failed).
  await store.update((data) => {
    const made = data.runs.find((r) => r.id === run.id); assert.equal(made.status, 'verified');
    made.createdAt = '2026-11-10T10:00:00.000Z'; made.steps[0].usage = { ms: 90_000, tokens: 10, untracked: 0 }; made.revision++;
    data.runs.push({ ...structuredClone(made), id: 'run-sunday', createdAt: '2026-11-08T23:30:00.000Z', steps: [{ ...structuredClone(made.steps[0]), usage: { ms: 30_000, tokens: 10, untracked: 0 } }] });
    data.runs.push({ ...structuredClone(made), id: 'run-october', createdAt: '2026-10-01T10:00:00.000Z', status: 'failed', steps: [{ ...structuredClone(made.steps[0]), usage: { ms: 600_000, tokens: 10, untracked: 0 } }] });
  });
  const weeksIn = async (timezoneId, width = 1280) => {
    const context = await browser.newContext({ timezoneId, viewport: { width, height: 900 } }), view = await context.newPage(); view.on('pageerror', (e) => errors.push(e.message));
    try {
      await view.goto(`http://127.0.0.1:${server.address().port}`);
      const numbers = view.getByTestId('numbers'); await numbers.locator('summary').click();
      const toggle = view.getByTestId('numbers-8-weeks').getByRole('button', { name: 'Show the last 8 weeks, week by week', exact: true });
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false'); await toggle.click();
      const table = view.getByTestId('numbers-8-weeks-rows').getByRole('table', { name: 'Weekly: the last 8 weeks', exact: true }); await table.waitFor();
      const line = async (name) => (await table.locator(`tr[data-line="${name}"] td`).allInnerTexts()).map((text) => text.trim());
      return { head: (await table.locator('thead th').allInnerTexts()).map((text) => text.trim()), runs: await line('runs'), rate: await line('rate'), median: await line('median'), said: await table.getAttribute('title'),
        bars: await table.locator('tr[data-line="runs"] .vm-wbar').evaluateAll((list) => list.map((bar) => bar.getBoundingClientRect().height)),
        wide: await view.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth) };
    } finally { await context.close(); }
  };
  const utc = await weeksIn('UTC'), paris = await weeksIn('Europe/Paris'), phone = await weeksIn('UTC', 390);
  assert.deepEqual(utc.head, ['Week of', '21 Sep', '28 Sep', '5 Oct', '12 Oct', '19 Oct', '26 Oct', '2 Nov', '9 Nov (this week)']);
  assert.deepEqual(utc.runs, ['0', '1', '0', '0', '0', '0', '1', '1']);
  assert.deepEqual(utc.rate, ['-', '0%', '-', '-', '-', '-', '100%', '100%']);
  assert.deepEqual(utc.median, ['-', '10 min', '-', '-', '-', '-', '30 s', '1.5 min']);
  assert.equal(utc.said, 'The last 8 weeks, the oldest first. Week of 21 Sep: no run. Week of 28 Sep: 1 run, 0% ended verified, median 10 min. Weeks of 5 Oct to 26 Oct: no run. Week of 2 Nov: 1 run, 100% ended verified, median 30 s. This week: 1 run, 100% ended verified, median 1.5 min.');
  assert.equal(utc.bars.length, 3, 'one bar per week with runs'); assert.ok(utc.bars.every((tall) => tall > 0));
  // In Paris the run of Sunday evening is of this week: two runs, and the taller bar.
  assert.deepEqual(paris.runs, ['0', '1', '0', '0', '0', '0', '0', '2']);
  assert.deepEqual(paris.median, ['-', '10 min', '-', '-', '-', '-', '-', '1 min']);
  assert.ok(paris.bars[1] > paris.bars[0]);
  assert.equal(phone.wide, true, 'on a phone the weeks scroll inside their own box');
  assert.deepEqual(phone.runs, utc.runs);
  // ---- A step that waits for Go: the time left before its limit and what happens then, live. No limit says so.
  t = Date.parse('2026-11-11T09:00:00.000Z');
  const waitsFor = async (title, wait) => { const made = (await service.act({ action: 'mission.create', mission: { title, objective: `${title} with a pause`, cwd: root, checks: [check], steps: [{ id: 'ship', title: 'Ship', prompt: 'Ship it to everyone.', waitForGo: true, ...wait }] } })).mission; await service.act({ action: 'mission.start', id: made.id, revision: made.revision }); await settled(); };
  await waitsFor('Goes', { waitLimitMinutes: 30, waitDefault: 'go' }); await waitsFor('Stops', { waitLimitMinutes: 90 }); await waitsFor('Patient', {});
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  const left = (title) => page.getByRole('group', { name: `Waiting for you: ${title}` }).getByTestId('wait-left');
  // The harness says 09:00 and this browser's clock says another day: the time left is counted on the clock of the harness.
  assert.match(await left('Goes').innerText(), /^(30|29) min left, then the step starts by itself\.$/);
  assert.match(await left('Stops').innerText(), /^1 h (30|29) min left, then the run stops\.$/);
  assert.equal(await left('Patient').innerText(), 'No limit: it waits until you answer.');
  assert.equal(await page.getByRole('group', { name: 'Waiting for you: Patient' }).getByText(/Without an answer by/).count(), 0);
  // Under a minute the seconds are counted, and they go down by themselves, with no reading in between.
  t += 29 * 60_000 + 15_000;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await left('Goes').getByText(/^\d+ s left, then the step starts by itself\.$/).waitFor();
  const first = Number.parseInt(await left('Goes').innerText(), 10); assert.ok(first <= 45 && first > 20, String(first));
  await page.waitForFunction((was) => { const line = [...document.querySelectorAll('[data-testid="wait-left"]')].find((p) => /starts by itself/.test(p.textContent)); const now = Number.parseInt(line?.textContent ?? '', 10); return now < was; }, first, { timeout: 10_000 });
  assert.match(await left('Stops').innerText(), /^1 h 1 min left, then the run stops\.$/);
  // The limit passes: the harness starts the step by itself, and the page no longer says that the run waits.
  t += 60_000; assert.equal((await service.waitTick()).length, 1); await settled();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByRole('group', { name: 'Waiting for you: Goes' }).waitFor({ state: 'detached' });
  await page.getByText(/^Nobody answered within 30 minutes: Go by default, .+\.$/).waitFor();
  assert.deepEqual(errors, []); console.log('missions browser, round 15: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
