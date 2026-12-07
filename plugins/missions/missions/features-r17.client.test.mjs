/** Real Chromium, round 11 of features: the last 8 weeks of the numbers of each mission, downloaded as a CSV file. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r17.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r17-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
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
  const { mission } = await service.act({ action: 'mission.create', mission: { title: '=Weekly', objective: 'Do the weekly work', cwd: root, checks: [check], steps: [{ id: 'work', title: 'Work', prompt: 'Do it.' }] } });
  const { run } = await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await settled();
  // Two runs: Tuesday of this week, and Sunday 8 November at 23:30 UTC (last week in UTC, already Monday in Paris).
  await store.update((data) => {
    const made = data.runs.find((r) => r.id === run.id); assert.equal(made.status, 'verified');
    made.createdAt = '2026-11-10T10:00:00.000Z'; made.steps[0].usage = { ms: 90_000, tokens: 10, untracked: 0 }; made.revision++;
    data.runs.push({ ...structuredClone(made), id: 'run-sunday', createdAt: '2026-11-08T23:30:00.000Z', steps: [{ ...structuredClone(made.steps[0]), usage: { ms: 30_000, tokens: 10, untracked: 0 } }] });
  });
  const fileIn = async (timezoneId) => {
    const context = await browser.newContext({ timezoneId, acceptDownloads: true, viewport: { width: 1280, height: 900 } }), view = await context.newPage(); view.on('pageerror', (e) => errors.push(e.message));
    try {
      await view.goto(`http://127.0.0.1:${server.address().port}`);
      const numbers = view.getByTestId('numbers'); await numbers.locator('summary').click();
      // The file is offered with the weeks, not before they are shown.
      assert.equal(await view.getByRole('button', { name: 'Download the 8 weeks as CSV', exact: true }).count(), 0);
      await view.getByTestId('numbers-8-weeks').getByRole('button', { name: 'Show the last 8 weeks, week by week', exact: true }).click();
      const shown = (await view.getByTestId('numbers-8-weeks-rows').locator('tr[data-line="runs"] td').allInnerTexts()).map((text) => text.trim());
      const [file] = await Promise.all([view.waitForEvent('download'), view.getByTestId('numbers-8-weeks-rows').getByRole('button', { name: 'Download the 8 weeks as CSV', exact: true }).click()]);
      const bytes = []; for await (const chunk of await file.createReadStream()) bytes.push(chunk);
      return { name: file.suggestedFilename(), bytes: Buffer.concat(bytes), shown };
    } finally { await context.close(); }
  };
  const utc = await fileIn('UTC'), paris = await fileIn('Europe/Paris');
  assert.equal(utc.name, 'mission-weeks-2026-11-11.csv');
  // The bytes Excel reads: the byte order mark of UTF-8 first, then lines that end with CR LF.
  assert.deepEqual([...utc.bytes.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
  const lines = (file) => file.bytes.subarray(3).toString('utf8').split('\r\n');
  assert.deepEqual(lines(utc), ['mission,week_from,runs,ended,verified,verified_percent,median_running_seconds,time_zone',
    `"'=Weekly","2026-09-21",0,0,0,,,"UTC"`, `"'=Weekly","2026-09-28",0,0,0,,,"UTC"`, `"'=Weekly","2026-10-05",0,0,0,,,"UTC"`, `"'=Weekly","2026-10-12",0,0,0,,,"UTC"`, `"'=Weekly","2026-10-19",0,0,0,,,"UTC"`, `"'=Weekly","2026-10-26",0,0,0,,,"UTC"`,
    `"'=Weekly","2026-11-02",1,1,1,100,30,"UTC"`, `"'=Weekly","2026-11-09",1,1,1,100,90,"UTC"`, '']);
  // The file says what the page shows: in Paris the run of Sunday evening is of this week.
  assert.deepEqual(lines(utc).slice(1, 9).map((line) => line.split(',')[2]), utc.shown);
  assert.deepEqual(lines(paris).slice(7, 9), [`"'=Weekly","2026-11-02",0,0,0,,,"Europe/Paris"`, `"'=Weekly","2026-11-09",2,2,2,100,60,"Europe/Paris"`]);
  assert.deepEqual(lines(paris).slice(1, 9).map((line) => line.split(',')[2]), paris.shown);
  assert.deepEqual(errors, []); console.log('missions browser, round 17: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
