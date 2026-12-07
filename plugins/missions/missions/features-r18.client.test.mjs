/** Real Chromium, round 11 hardening: the button that downloads the last 8 weeks as CSV. Far from UTC, pressed twice, and when it fails. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r18.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r18-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async prompt(req) { agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
let t = Date.parse('2026-11-15T12:00:00.000Z'), away = false, slowMs = 0, refuse = null; const acts = [];
const store = createStore(join(root, 'state.json'));
const service = createMissionService({ store, sc, backgroundLane: async () => {}, pollMs: 5, followMs: 1000, clock: () => new Date(t) });
const runtime = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; window.__ModuleLoader__={load({factory}) {const module=factory((name)=>{if(name==='react')return React;throw new Error(name)});const ctx={slots:{inject(_name,fn){fn()},register(meta,Component){if(meta.name==='main')createRoot(document.getElementById('app')).render(React.createElement(Component,meta.inject()));return ()=>{}}},uiWorkspace:{openSession(){}},layout:{}};module.apply(ctx)}};`, resolveDir: process.env.VERTEX_TEST_NODE_MODULES ?? here }, bundle: true, write: false, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
const server = createServer(async (req, res) => {
  try {
    // The harness is away: what stands in front of it answers with a page, not with JSON.
    if (away && req.url.startsWith('/api/')) { res.statusCode = 502; res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Starting</title>'); return; }
    if (req.url === '/api/missions/state') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(await service.state({ timeZone: req.headers['x-time-zone'] }))); return; }
    if (req.url === '/api/missions/act') { let body = ''; for await (const chunk of req) body += chunk; acts.push(JSON.parse(body)); if (slowMs) await new Promise((resolve) => setTimeout(resolve, slowMs)); try { if (refuse) throw Object.assign(new Error(refuse), { status: 503 }); const answer = await service.act(JSON.parse(body)); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(answer)); } catch (e) { res.statusCode = e.status ?? 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: e.message })); } return; }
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
  const { mission } = await service.act({ action: 'mission.create', mission: { title: 'Weekly; "report"', objective: 'Do the weekly work', cwd: root, checks: [check], steps: [{ id: 'work', title: 'Work', prompt: 'Do it.' }] } });
  const { run } = await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await settled();
  // One run on Sunday 15 November at 11:30 UTC: in Auckland that is Monday 16 November, the first day of a new week.
  await store.update((data) => { const made = data.runs.find((r) => r.id === run.id); assert.equal(made.status, 'verified'); made.createdAt = '2026-11-15T11:30:00.000Z'; made.steps[0].usage = { ms: 90_000, tokens: 10, untracked: 0 }; made.revision++; });
  const context = await browser.newContext({ timezoneId: 'Pacific/Auckland', acceptDownloads: true, viewport: { width: 1280, height: 900 } }), view = await context.newPage(); view.on('pageerror', (e) => errors.push(e.message));
  const downloads = []; view.on('download', (file) => downloads.push(file));
  const until = async (what, done, ms = 15_000) => { const end = Date.now() + ms; while (!(await done())) { if (Date.now() > end) throw new Error(`Timed out: ${what}`); await new Promise((resolve) => setTimeout(resolve, 25)); } };
  await view.goto(`http://127.0.0.1:${server.address().port}`);
  await view.getByTestId('numbers').locator('summary').click();
  const csvButton = view.getByRole('button', { name: 'Download the 8 weeks as CSV', exact: true });
  // Not offered until the weeks are shown, and gone again when they are hidden.
  assert.equal(await csvButton.count(), 0);
  await view.getByRole('button', { name: 'Show the last 8 weeks, week by week', exact: true }).click();
  assert.equal(await csvButton.count(), 1);
  await view.getByRole('button', { name: 'Hide the last 8 weeks', exact: true }).click();
  assert.equal(await csvButton.count(), 0);
  await view.getByRole('button', { name: 'Show the last 8 weeks, week by week', exact: true }).click();
  const shown = (await view.getByTestId('numbers-8-weeks-rows').locator('tr[data-line="runs"] td').allInnerTexts()).map((text) => text.trim());
  const heads = (await view.getByTestId('numbers-8-weeks-rows').locator('thead th').allInnerTexts()).map((text) => text.trim());
  assert.equal(heads.at(-1), '16 Nov (this week)'); assert.equal(shown.at(-1), '1');

  // Pressed twice while the first answer is on its way: one question to the harness, one file.
  slowMs = 400; acts.length = 0;
  await csvButton.click(); await csvButton.click({ force: true });
  await until('the file', async () => downloads.length >= 1);
  slowMs = 0;
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(acts.filter((body) => body.action === 'numbers.weeksCsv').length, 1, 'one question');
  assert.equal(downloads.length, 1, 'one file');
  assert.deepEqual(acts[0], { action: 'numbers.weeksCsv', timeZone: 'Pacific/Auckland' });
  // The name of the file is the day of the reader, and its last week is the one the page shows last.
  assert.equal(downloads[0].suggestedFilename(), 'mission-weeks-2026-11-16.csv');
  const bytes = []; for await (const chunk of await downloads[0].createReadStream()) bytes.push(chunk);
  const lines = Buffer.concat(bytes).subarray(3).toString('utf8').split('\r\n');
  assert.equal(lines.length, 10); assert.equal(lines.at(-2), '"Weekly; ""report""","2026-11-16",1,1,1,100,90,"Pacific/Auckland"');
  assert.deepEqual(lines.slice(1, 9).map((line) => line.split('",')[2].split(',')[0]), shown);
  // The weeks stay shown after the download, and the button can be used again.
  assert.equal(await csvButton.count(), 1);
  await csvButton.click();
  await until('a second file', async () => downloads.length >= 2);

  // The harness refuses: the page says why, and no file comes.
  refuse = 'The numbers could not be read. Try again in a moment.';
  await csvButton.click();
  await view.getByRole('alert').filter({ hasText: 'The numbers could not be read. Try again in a moment.' }).waitFor();
  assert.equal(downloads.length, 2);
  // The harness is away (what stands in front of it answers with a page): said by its status as for every action of the page, no file, and the weeks still there.
  refuse = null; away = true;
  await csvButton.click();
  await view.getByRole('alert').filter({ hasText: 'HTTP 502' }).waitFor();
  assert.equal(downloads.length, 2);
  // Back: the button works again, and the error goes.
  away = false;
  await csvButton.click();
  await until('a third file', async () => downloads.length >= 3);
  await until('the error goes', async () => (await view.getByRole('alert').count()) === 0);
  await context.close();
  assert.deepEqual(errors, []); console.log('missions browser, round 18: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
