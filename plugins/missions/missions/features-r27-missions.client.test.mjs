/** Real Chromium, round 16 (issue 148, items 5 and 6): every action of the run page on a run that was removed says "This run is gone." and the page reads again, and the Missions tab marks a mission whose quiet run waits with the label of the list of runs. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r27-missions.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r27-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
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
  const nightA = await start(await make('NightA'), { tonight: true }), nightB = await start(await make('NightB'), { tonight: true });
  assert.equal((await runOf(nightA.id)).status, 'tonight');
  const done = await start(await make('Done')); await ended(done);
  const trioId = await make('Trio'), trio = []; for (let i = 0; i < 3; i++) { trio.push(await start(trioId)); await ended(trio[i]); }

  // ---- 6. The Missions tab: the card of a mission whose quiet run waits has the label of the list of runs.
  const missionCard = (title) => page.locator('article.vm-card').filter({ has: page.getByRole('heading', { name: `Mission ${title}`, exact: true }) });
  const missionLabels = (title) => missionCard(title).locator(':scope > .vm-badge').allTextContents();
  await page.goto(url); await missionCard('Loud').waitFor();
  assert.deepEqual(await missionLabels('Hush'), ['Waiting for you', 'Quiet: answer here']);
  assert.deepEqual(await missionLabels('Loud'), ['Waiting for you'], 'a mission that tells its person has no such label');
  assert.equal(await page.getByTestId('mission-quiet-waits').count(), 1);
  // A mission of Foundry is quiet and never waits: nothing new on its card.
  for (const title of ['AtWork', 'Built']) { assert.equal(await missionCard(title).getByTestId('mission-quiet-waits').count(), 0, title); assert.equal((await missionLabels(title)).length, 1, title); assert.doesNotMatch(await missionCard(title).textContent(), /Waiting for you|Quiet: answer here/); }
  // Answered: the mission no longer waits, and the label goes with "Waiting for you".
  await service.act({ action: 'run.stop', id: hush.id, revision: (await runOf(hush.id)).revision }); await ended(hush); await refresh();
  assert.equal(await page.getByTestId('mission-quiet-waits').count(), 0);
  assert.equal((await missionLabels('Hush')).includes('Waiting for you'), false);
  assert.deepEqual(await missionLabels('Loud'), ['Waiting for you']);

  // ---- 5. A run removed while the page still shows it: each of its buttons says "This run is gone.", and the run leaves the page.
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await card('Done').waitFor();
  const refused = () => page.waitForResponse((response) => response.url().endsWith('/api/missions/act') && response.status() === 404);
  for (const [run, title, name] of [[nightA, 'NightA', 'Cancel run'], [nightB, 'NightB', 'Start now'], [done, 'Done', 'Download report']]) {
    await vanish(run);
    assert.equal(await card(title).count(), 1, 'the page has not read since');
    await Promise.all([refused(), card(title).getByRole('button', { name, exact: true }).click()]);
    await card(title).waitFor({ state: 'detached' });
    assert.equal((await page.getByRole('alert').textContent()).trim(), 'This run is gone.', name);
    assert.doesNotMatch(await page.locator('.vm-page').textContent(), /No such run/, name);
  }
  // Compare, which asks by itself: one of the two was removed.
  assert.equal(await card('Trio').count(), 3);
  await card('Trio').getByRole('button', { name: 'Compare with the run before', exact: true }).first().click();
  const compare = page.getByTestId('compare'); await compare.getByTestId('differences').waitFor();
  const shown = [await compare.getByLabel('Run A').inputValue(), await compare.getByLabel('Run B').inputValue()], other = trio.map((r) => r.id).find((id) => !shown.includes(id));
  await vanish(trio[0]);
  await Promise.all([refused(), compare.getByLabel('Run A').selectOption(other)]);
  await compare.getByRole('alert').filter({ hasText: 'This run is gone.' }).waitFor();
  await card('Trio').first().waitFor({ state: 'detached' }); assert.equal(await card('Trio').count(), 0);
  assert.doesNotMatch(await page.locator('.vm-page').textContent(), /No such run/);

  await service.act({ action: 'run.cancel', id: atWork.id, revision: (await runOf(atWork.id)).revision });
  await until('the run at work is cancelled', async () => (await runOf(atWork.id)).status === 'cancelled');
  assert.deepEqual(errors, []); console.log('missions browser, round 27 (missions): passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
