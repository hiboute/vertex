/** Real Chromium, round 12 of features: how early a wait says it ends soon (the mission editor), and an hour more on a wait with a limit (the run). VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r19.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r19-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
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
  const url = `http://127.0.0.1:${server.address().port}`;
  // ---- The mission editor: how early the notice comes is set where the limit of the wait is set.
  const careful = (await service.act({ action: 'mission.create', mission: { title: 'Careful', objective: 'Release with a pause', cwd: root, checks: [check], steps: [{ id: 'ship', title: 'Ship', prompt: 'Ship it to everyone.', waitForGo: true }] } })).mission;
  await page.goto(url);
  await page.locator('article', { hasText: 'Careful' }).getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const EARLY = 'Tell me again before the end, minutes before (optional)';
  // Without a limit there is no notice before its end, so nothing to set.
  assert.equal(await page.getByLabel(EARLY).count(), 0);
  await page.getByLabel('End the wait after, in minutes (optional)').fill('120');
  assert.equal(await page.getByLabel(EARLY).inputValue(), '');
  // As early as the wait is long: refused in words, and nothing is saved.
  await page.getByLabel(EARLY).fill('120');
  await page.getByRole('button', { name: 'Save mission', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'less than the wait is long: from 1 to 119 for this wait.' }).waitFor();
  assert.equal((await service.state()).missions.find((m) => m.id === careful.id).steps[0].waitLimitMinutes, undefined);
  await page.getByLabel(EARLY).fill('45');
  await page.getByRole('button', { name: 'Save mission', exact: true }).click();
  await page.getByRole('heading', { name: 'Careful', exact: true, level: 2 }).waitFor();
  let saved = (await service.state()).missions.find((m) => m.id === careful.id);
  assert.deepEqual([saved.steps[0].waitLimitMinutes, saved.steps[0].waitEarlyMinutes], [120, 45]);
  // It comes back in the editor, and goes away with the limit.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  assert.equal(await page.getByLabel(EARLY).inputValue(), '45');
  await page.getByLabel('End the wait after, in minutes (optional)').fill('');
  assert.equal(await page.getByLabel(EARLY).count(), 0);
  await page.getByLabel('End the wait after, in minutes (optional)').fill('90');
  assert.equal(await page.getByLabel(EARLY).inputValue(), '', 'the minutes of the limit that was removed are not kept');
  await page.getByRole('button', { name: 'Save mission', exact: true }).click();
  await page.getByRole('heading', { name: 'Careful', exact: true, level: 2 }).waitFor();
  saved = (await service.state()).missions.find((m) => m.id === careful.id);
  assert.deepEqual([saved.steps[0].waitLimitMinutes, 'waitEarlyMinutes' in saved.steps[0]], [90, false]);
  // The run that waits carries what the step asked.
  await service.act({ action: 'mission.update', id: saved.id, revision: saved.revision, mission: { title: saved.title, objective: saved.objective, cwd: root, checks: [check], steps: [{ id: 'ship', title: 'Ship', prompt: 'Ship it to everyone.', waitForGo: true, waitLimitMinutes: 120, waitEarlyMinutes: 45 }] } });
  saved = (await service.state()).missions.find((m) => m.id === careful.id);
  const { run } = await service.act({ action: 'mission.start', id: saved.id, revision: saved.revision }); await settled();
  let waiting = (await service.state()).runs.find((r) => r.id === run.id);
  assert.equal(waiting.status, 'waiting'); assert.equal(waiting.wait.earlyMinutes, 45);
  // ---- An hour more on the run that waits: the limit moves by one hour, once, and the time left follows.
  const second = await browser.newPage({ viewport: { width: 1280, height: 900 } }); second.on('pageerror', (e) => errors.push(e.message));
  await second.addInitScript(() => Object.defineProperty(document, 'hidden', { get: () => true }));
  for (const view of [page, second]) { await view.goto(url); await view.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await view.getByTestId('wait').waitFor(); }
  const note = page.getByTestId('wait');
  assert.match((await note.getByTestId('wait-left').textContent()).trim(), /^(2 h|1 h 59 min) left, then the run stops\.$/);
  assert.match(await note.textContent(), /An hour more moves the limit by one hour, once per wait\./);
  await note.getByRole('button', { name: 'An hour more', exact: true }).click();
  await page.waitForFunction(() => /^(3 h|2 h 59 min) left, then the run stops\.$/.test(document.querySelector('[data-testid="wait-left"]')?.textContent.trim() ?? ''), null, { timeout: 10_000 });
  waiting = (await service.state()).runs.find((r) => r.id === run.id);
  assert.equal(waiting.wait.until, new Date(t + 180 * 60_000).toISOString()); assert.equal(waiting.wait.limitMinutes, 180); assert.equal(waiting.status, 'waiting');
  // Asked once: the button is gone, the page says so, and Go and Stop are still there.
  assert.equal(await note.getByRole('button', { name: 'An hour more', exact: true }).count(), 0);
  assert.match(await note.textContent(), /This wait was given an hour more: that can be asked once\./);
  assert.equal(await note.getByRole('button', { name: 'Go', exact: true }).count(), 1); assert.equal(await note.getByRole('button', { name: 'Stop', exact: true }).count(), 1);
  // A page drawn before still shows the button: asked there, it is refused in words, nothing moves, and the page then shows the truth.
  await second.getByTestId('wait').getByRole('button', { name: 'An hour more', exact: true }).click();
  await second.getByRole('alert').filter({ hasText: 'This wait was already given an hour more. That can be asked once per wait: say Go or Stop.' }).waitFor();
  assert.equal((await service.state()).runs.find((r) => r.id === run.id).wait.until, new Date(t + 180 * 60_000).toISOString());
  await second.getByTestId('wait').getByRole('button', { name: 'An hour more', exact: true }).waitFor({ state: 'detached' });
  // Go from that page still answers the wait.
  await second.getByTestId('wait').getByRole('button', { name: 'Go', exact: true }).click(); await settled();
  assert.equal((await service.state()).runs.find((r) => r.id === run.id).steps[0].go.answer, 'go');
  // A wait with no limit has nothing to move: no button.
  const free = (await service.act({ action: 'mission.create', mission: { title: 'Free', objective: 'Wait as long as it takes', cwd: root, checks: [check], steps: [{ id: 'ship', title: 'Ship', prompt: 'Ship it.', waitForGo: true }] } })).mission;
  await service.act({ action: 'mission.start', id: free.id, revision: free.revision }); await settled();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByTestId('wait').getByText('No limit: it waits until you answer.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'An hour more', exact: true }).count(), 0);
  assert.deepEqual(errors, []); console.log('missions browser, round 19: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
