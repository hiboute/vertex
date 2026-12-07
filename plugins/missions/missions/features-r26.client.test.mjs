/** Real Chromium, round 15 hardening: a run of Foundry (quiet, one verbatim step, never waits) on the Missions page shows nothing of the waits of rounds 14 and 15: no label "Quiet: answer here", no note "This run is quiet", no Go or Stop. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r26.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r26-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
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
  // As gate/foundry/dispatch.mjs makes it: quiet, a budget, one verbatim step.
  const foundry = async (title, prompt) => {
    const { mission } = await service.act({ action: 'mission.create', mission: { title: `Mission ${title}`, objective: 'foundry-run t1 k1. Started by Foundry: not to be edited or started by hand.', budget: { minutes: 30, tokens: 100_000 }, quiet: true, steps: [{ id: 'run', title, prompt, verbatim: true, cwd: root }] } });
    return (await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision })).run.id;
  };
  const runOf = async (id) => (await service.state()).runs.find((r) => r.id === id);
  const until = async (what, read) => { const end = Date.now() + 60_000; for (;;) { if (await read()) return; if (Date.now() >= end) assert.fail(`not in time: ${what}`); await new Promise((resolve) => setTimeout(resolve, 10)); } };
  const atWork = await foundry('AtWork', 'Build it and keep working.'), ended = await foundry('Ended', 'Build it.');
  await until('one run at work, one ended', async () => (await runOf(atWork)).status === 'running' && (await runOf(atWork)).steps[0].sessionId && !['queued', 'running'].includes((await runOf(ended)).status));
  // Beside them: a quiet run and a loud one that do wait.
  const waits = async (title, more = {}) => { const { mission } = await service.act({ action: 'mission.create', mission: { title: `Mission ${title}`, objective: 'Release with a pause', cwd: root, checks: [check], ...more, steps: [{ id: 'ship', title, prompt: 'Ship it to everyone.', waitForGo: true, waitLimitMinutes: 30 }] } }); return (await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision })).run.id; };
  // Not `settled`: the service is never idle while the run of Foundry works.
  const hush = await waits('Hush', { quiet: true }), loud = await waits('Loud');
  await until('both wait', async () => (await runOf(hush)).status === 'waiting' && (await runOf(loud)).status === 'waiting');
  await page.goto(url); await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await note('Loud').waitFor();
  const endedAs = (await runOf(ended)).status;
  assert.notEqual(endedAs, 'waiting');
  assert.deepEqual(await labels('AtWork'), ['running']);
  assert.deepEqual(await labels('Ended'), [endedAs]);
  for (const title of ['AtWork', 'Ended']) {
    assert.equal(await card(title).getByTestId('run-quiet-waits').count(), 0, title);
    assert.equal(await card(title).getByTestId('wait-quiet').count(), 0, title);
    assert.equal(await card(title).getByTestId('wait').count(), 0, title);
    for (const name of ['Go', 'Stop', 'An hour more']) assert.equal(await card(title).getByRole('button', { name, exact: true }).count(), 0, `${title}: ${name}`);
    assert.doesNotMatch(await card(title).textContent(), /Waiting for you|Quiet: answer here|This run is quiet/);
  }
  // The label and the note are for a quiet run that waits, and only for it.
  assert.deepEqual(await labels('Hush'), ['Waiting for you', 'Quiet: answer here']);
  assert.equal(await card('Hush').getByTestId('wait-quiet').count(), 1);
  assert.deepEqual(await labels('Loud'), ['Waiting for you']);
  assert.equal(await page.getByTestId('run-quiet-waits').count(), 1); assert.equal(await page.getByTestId('wait-quiet').count(), 1);
  // Read again a moment later (the note of a wait is redrawn every second): the same.
  await refresh();
  assert.deepEqual(await labels('AtWork'), ['running']); assert.equal(await page.getByTestId('run-quiet-waits').count(), 1);

  // The run at work is ended before the service is closed: nothing is left to follow.
  await service.act({ action: 'run.cancel', id: atWork, revision: (await runOf(atWork)).revision });
  await until('the run at work is cancelled', async () => (await runOf(atWork)).status === 'cancelled');
  assert.deepEqual(errors, []); console.log('missions browser, round 26: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
