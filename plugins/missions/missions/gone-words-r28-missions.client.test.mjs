/** Real Chromium, hardening of round 16 (issue 148, items 5 and 6): a 404 that is not about a run keeps its own words, the buttons the round did not drive say "This run is gone.", and the label of a quiet wait on the card of a mission stands apart from the one before it, at 360 px too. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/gone-words-r28-missions.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r28-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async cancel({ sessionId }) { agents.get(sessionId).status = 'idle'; agents.get(sessionId).events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } }); },
  // A step whose text says so works until it is cancelled, as a run of Foundry does for minutes.
  async prompt(req) { if (/keep working/.test(req.content[0].text)) { agents.get(req.sessionId).status = 'running'; agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }); return; } agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
const T0 = Date.parse('2026-11-11T09:40:00.000Z'), MIN = 60_000; let t = T0, away = false, reads = 0;
const store = createStore(join(root, 'state.json'));
const service = createMissionService({ store, sc, backgroundLane: async () => {}, pollMs: 5, followMs: 600_000, clock: () => new Date(t) });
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
  const runOf = async (id) => { const state = await service.state(); return [...state.runs, ...state.archivedRuns].find((r) => r.id === id); };
  const missionOf = async (id) => (await service.state()).missions.find((m) => m.id === id);
  const until = async (what, read) => { const end = Date.now() + 60_000; for (;;) { if (await read()) return; if (Date.now() >= end) assert.fail(`not in time: ${what}`); await new Promise((resolve) => setTimeout(resolve, 10)); } };
  const make = async (title, more = {}, step = {}) => (await service.act({ action: 'mission.create', mission: { title: `Mission ${title}`, objective: 'Release it', cwd: root, checks: [check], ...more, steps: [{ id: 'ship', title, prompt: 'Ship it to everyone.', ...step }] } })).mission.id;
  const start = async (missionId, more = {}) => ({ missionId, id: (await service.act({ action: 'mission.start', id: missionId, revision: (await missionOf(missionId)).revision, ...more })).run.id });
  const ended = async ({ id }) => until(`run ${id} ended`, async () => !['queued', 'running', 'tonight', 'waiting'].includes((await runOf(id)).status));
  // As gate/foundry/dispatch.mjs makes it: quiet, a budget, one verbatim step.
  const foundry = async (title, prompt) => start((await service.act({ action: 'mission.create', mission: { title: `Mission ${title}`, objective: 'foundry-run t1 k1. Started by Foundry: not to be edited or started by hand.', budget: { minutes: 30, tokens: 100_000 }, quiet: true, steps: [{ id: 'run', title, prompt, verbatim: true, cwd: root }] } })).mission.id);
  // The run is ended if it has to be, and its mission removed with its runs, behind the back of the page.
  const vanish = async ({ id, missionId }) => {
    const run = await runOf(id);
    if (run && !['verified', 'unverified', 'failed', 'cancelled'].includes(run.status)) { await service.act({ action: 'run.cancel', id, revision: run.revision }); await until('cancelled', async () => (await runOf(id)).status === 'cancelled'); }
    await service.act({ action: 'mission.remove', id: missionId, revision: (await missionOf(missionId)).revision });
    assert.equal(await runOf(id), undefined);
  };

  const atWork = await foundry('AtWork', 'Build it and keep working.'), built = await foundry('Built', 'Build it.'); await ended(built);
  await until('the run of Foundry is at work', async () => (await runOf(atWork.id)).status === 'running' && (await runOf(atWork.id)).steps[0].sessionId);
  const hush = await start(await make('Hush', { quiet: true }, { waitForGo: true, waitLimitMinutes: 30 })), loud = await start(await make('Loud', {}, { waitForGo: true, waitLimitMinutes: 30 }));
  await until('both wait', async () => (await runOf(hush.id)).status === 'waiting' && (await runOf(loud.id)).status === 'waiting');
  const missing = { id: 'no', kind: 'file_exists', label: 'nothing.txt is there', path: 'nothing.txt' };
  const failA = await start(await make('FailA', {}, { checks: [missing] })), failB = await start(await make('FailB', {}, { checks: [missing] })); await ended(failA); await ended(failB);
  assert.equal((await runOf(failA.id)).status, 'failed');
  const lost = await make('Lost'), duoId = await make('Duo'), duo = []; for (let i = 0; i < 3; i++) { duo.push(await start(duoId)); await ended(duo[i]); }

  // ---- The Missions tab on a phone, 360 px wide: the two labels of a quiet wait.
  const missionCard = (title) => page.locator('article.vm-card').filter({ has: page.getByRole('heading', { name: `Mission ${title}`, exact: true }) });
  await page.setViewportSize({ width: 360, height: 760 }); await page.goto(url); await missionCard('Loud').waitFor();
  const boxes = await missionCard('Hush').evaluate((card) => { const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; }; const [first, second] = card.querySelectorAll(':scope .vm-badge'); return { card: r(card), first: r(first), second: r(second), text: card.innerText, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
  // Read aloud, the card says two labels, not one word made of the end of the first and the start of the second.
  assert.match(boxes.text, /Waiting for you\s+Quiet: answer here/, 'the two labels are two phrases');
  assert.doesNotMatch(await missionCard('Hush').textContent(), /youQuiet/);
  // Seen, they are two pills with room between them, on one line or on two.
  const sameLine = boxes.second.top < boxes.first.bottom && boxes.first.top < boxes.second.bottom;
  if (sameLine) assert.ok(boxes.second.left - boxes.first.right >= 2, `the two labels touch: ${JSON.stringify(boxes)}`);
  for (const one of [boxes.first, boxes.second]) assert.ok(one.left >= boxes.card.left && one.right <= boxes.card.right, 'a label stays in its card');
  assert.equal(boxes.wide, 0, 'the page does not scroll sideways');
  assert.equal(await missionCard('Hush').getByTestId('mission-quiet-waits').getAttribute('aria-hidden'), null);
  // A mission of Foundry, at work or ended: one label, its status, at this width too.
  for (const [title, status] of [['AtWork', 'running'], ['Built', 'unverified']]) { assert.deepEqual(await missionCard(title).locator(':scope > .vm-badge').allTextContents(), [(await missionOf((title === 'AtWork' ? atWork : built).missionId)).status], title); assert.equal(await missionCard(title).getByTestId('mission-quiet-waits').count(), 0); void status; }
  // The list of runs: the run of Foundry keeps its name and its status, and the quiet wait has its two labels.
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await card('Hush').waitFor();
  assert.deepEqual(await labels('AtWork'), ['running']); assert.equal(await card('AtWork').getByTestId('run-quiet-waits').count(), 0);
  assert.deepEqual(await labels('Hush'), ['Waiting for you', 'Quiet: answer here']);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  await page.setViewportSize({ width: 1280, height: 900 });

  // ---- A 404 that is not "No such run." keeps its own words.
  const refused = () => page.waitForResponse((response) => response.url().endsWith('/api/missions/act') && response.status() === 404);
  const alert = async () => (await page.locator('.vm-wrap > [role=alert]').textContent()).trim();
  // A step that is gone from a run that is still there.
  await card('FailA').locator('summary', { hasText: 'Reconcile' }).click(); await card('FailA').getByLabel('Evidence or explanation').fill('Looked at it.');
  await store.update((data) => { data.runs.find((r) => r.id === failA.id).steps[0].id = 'renamed'; });
  await Promise.all([refused(), card('FailA').getByRole('button', { name: 'Record resolution', exact: true }).click()]);
  await page.locator('.vm-wrap > [role=alert]').waitFor();
  assert.equal(await alert(), 'No such step.'); assert.equal(await card('FailA').count(), 1, 'the run is still on the page');
  // Record resolution on a run that is gone (not driven in round 16).
  await card('FailB').locator('summary', { hasText: 'Reconcile' }).click(); await card('FailB').getByLabel('Evidence or explanation').fill('Looked at it.');
  await vanish(failB);
  await Promise.all([refused(), card('FailB').getByRole('button', { name: 'Record resolution', exact: true }).click()]);
  await card('FailB').waitFor({ state: 'detached' }); assert.equal(await alert(), 'This run is gone.');
  // Go on a wait whose run left the store (an answer on its way while the mission was removed).
  await store.update((data) => { data.runs = data.runs.filter((r) => r.id !== loud.id); });
  await Promise.all([refused(), note('Loud').getByRole('button', { name: 'Go', exact: true }).click()]);
  await card('Loud').waitFor({ state: 'detached' }); assert.equal(await alert(), 'This run is gone.');
  // A mission that is gone: its own words, and its window closes.
  await page.getByRole('button', { name: 'Missions', exact: true }).click(); await missionCard('Lost').getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByRole('button', { name: 'Verify outcomes', exact: true }).waitFor();
  await service.act({ action: 'mission.remove', id: lost, revision: (await missionOf(lost)).revision });
  await Promise.all([refused(), page.getByRole('button', { name: 'Verify outcomes', exact: true }).click()]);
  await page.getByRole('button', { name: 'Verify outcomes', exact: true }).waitFor({ state: 'detached' });
  assert.equal(await alert(), 'No such mission.'); assert.equal(await missionCard('Lost').count(), 0);
  // The comparison opened from the window of a mission that is then removed: it says so, and the window and the card leave.
  await missionCard('Duo').getByRole('button', { name: 'Open mission', exact: true }).click();
  await page.getByRole('button', { name: 'Compare its last two runs', exact: true }).click();
  const compare = page.getByTestId('compare'); await compare.getByTestId('differences').waitFor();
  await vanish(duo[0]);
  await Promise.all([refused(), compare.getByLabel('Run A').selectOption(duo[0].id)]);
  await compare.getByRole('alert').waitFor();
  assert.equal((await compare.getByRole('alert').textContent()).trim(), 'This run is gone.');
  await missionCard('Duo').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('button', { name: 'Compare its last two runs', exact: true }).count(), 0);
  assert.doesNotMatch(await page.locator('.vm-page').textContent(), /No such run/);
  // The gallery still opens and makes a draft after that, and the comparison closes.
  await compare.getByRole('button', { name: 'Close', exact: true }).click(); await compare.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Ready-made missions', exact: true }).click(); await page.getByTestId('gallery').waitFor();
  await page.getByTestId('gallery').getByRole('button', { name: /^Make a draft from/ }).first().click();
  await page.getByTestId('gallery-note').waitFor(); assert.equal(await page.locator('.vm-wrap > [role=alert]').count(), 0);

  await service.act({ action: 'run.cancel', id: atWork.id, revision: (await runOf(atWork.id)).revision });
  await until('the run at work is cancelled', async () => (await runOf(atWork.id)).status === 'cancelled');
  assert.deepEqual(errors, []); console.log('missions browser, round 28 (missions): passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
