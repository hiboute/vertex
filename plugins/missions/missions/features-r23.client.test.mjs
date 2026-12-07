/** Real Chromium, round 14 (issue 146, items 7 and 8): a quiet run that waits does not say that anybody will be told, and a wait given an hour more says that its limit was moved and when, in the time of the device. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r23.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r23-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async prompt(req) { agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
const T0 = Date.parse('2026-11-11T09:00:00.000Z'), MIN = 60_000; let t = T0, away = false, reads = 0;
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
// A device in India that writes its hours on 24: 09:05 UTC is 14:35 there.
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Kolkata', locale: 'en-GB' }); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => Object.defineProperty(document, 'hidden', { get: () => true }));
const check = { id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' };
const settled = async () => { for (let i = 0; i < 5; i++) { await service.idle(); await new Promise((resolve) => setTimeout(resolve, 10)); } };
const note = (title) => page.getByTestId('wait').filter({ hasText: `before the step "${title}".` });
const look = (title) => page.evaluate((title) => {
  const one = [...document.querySelectorAll('[data-testid="wait"]')].find((n) => n.textContent.includes(`before the step "${title}".`));
  if (!one) return null;
  const text = (id) => [...one.querySelectorAll(`[data-testid="${id}"]`)].map((n) => n.textContent.trim());
  return { left: text('wait-left')[0] ?? '', early: text('wait-early'), quiet: text('wait-quiet'), moved: text('wait-moved'), buttons: [...one.querySelectorAll('button')].map((b) => b.textContent), text: one.textContent };
}, title);
const refresh = () => Promise.all([page.waitForResponse((response) => response.url().endsWith('/api/missions/state')), page.getByRole('button', { name: 'Refresh', exact: true }).click()]);
try {
  const url = `http://127.0.0.1:${server.address().port}`;
  const start = async (title, step, more = {}) => {
    const { mission } = await service.act({ action: 'mission.create', mission: { title: `Mission ${title}`, objective: 'Release with a pause', cwd: root, checks: [check], ...more, steps: [{ id: 'ship', title, prompt: 'Ship it to everyone.', waitForGo: true, ...step }] } });
    const id = (await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision })).run.id; await settled(); return id;
  };
  const runOf = async (id) => { const state = await service.state(); return [...state.runs, ...state.archivedRuns].find((r) => r.id === id); };
  const loud = await start('Loud', { waitLimitMinutes: 30 }), hush = await start('Hush', { waitLimitMinutes: 30 }, { quiet: true }), long = await start('Long', { waitLimitMinutes: 4000 });
  assert.equal((await runOf(hush)).quiet, true); assert.equal((await runOf(loud)).quiet, undefined);
  await page.goto(url); await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await note('Hush').waitFor();

  // ---- 7. A quiet run is told to nobody: its wait does not say "You will be told again", it says that nobody is told.
  let seen = await look('Loud');
  assert.deepEqual(seen.early, ['You will be told again 6 minutes before the end.']); assert.deepEqual(seen.quiet, []); assert.deepEqual(seen.moved, []);
  seen = await look('Hush');
  assert.deepEqual(seen.early, [], 'no promise of a notice that never comes');
  assert.doesNotMatch(seen.text, /You will be told/);
  assert.deepEqual(seen.quiet, ['This run is quiet: nobody is told that it waits. It is answered here only.']);
  // The rest of the note is as for any wait: the time left, and the three answers.
  assert.match(seen.left, /^(30|29) min left, then the run stops\.$/); assert.deepEqual(seen.buttons, ['Go', 'Stop', 'An hour more']);
  // Given an hour more, a quiet wait still promises nothing (a loud one gets its line back, round 22).
  await note('Hush').getByRole('button', { name: 'An hour more', exact: true }).click();
  await note('Hush').getByTestId('wait-moved').waitFor();
  seen = await look('Hush'); assert.deepEqual(seen.early, []); assert.equal(seen.quiet.length, 1);

  // ---- 8. An hour more: the note says that the limit was moved and when, in the time of this device.
  t = T0 + 5 * MIN; await refresh();
  await note('Loud').getByRole('button', { name: 'An hour more', exact: true }).click();
  await note('Loud').getByTestId('wait-moved').waitFor();
  seen = await look('Loud');
  // Asked at 09:05 UTC, 14:35 on the device; the limit went from 09:30 to 10:30 UTC, 16:00 on the device.
  assert.deepEqual(seen.moved, ['Moved by one hour at 14:35: the limit is now 16:00.']);
  assert.match(seen.text, /This wait was given an hour more: that can be asked once\./);
  // The record on the run is the moment only, as before.
  assert.deepEqual((await runOf(loud)).wait.more, { at: new Date(T0 + 5 * MIN).toISOString(), minutes: 60 });
  // A limit on another day says its day: 4060 minutes after 09:00 UTC on the 11th is 10:10 on the 14th there.
  await note('Long').getByRole('button', { name: 'An hour more', exact: true }).click();
  await note('Long').getByTestId('wait-moved').waitFor();
  assert.deepEqual((await look('Long')).moved, ['Moved by one hour at 14:35: the limit is now 10:10 on 14/11/2026.']);
  // Read the day after, the moment says its day too.
  t = T0 + 24 * 60 * MIN; await refresh();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="wait-moved"]')].some((n) => /at 14:35 on 11\/11\/2026/.test(n.textContent)), null, { timeout: 60_000 });
  assert.deepEqual((await look('Long')).moved, ['Moved by one hour at 14:35 on 11/11/2026: the limit is now 10:10 on 14/11/2026.']);
  // A page loaded again (a second person, later) reads the same from the run.
  t = T0 + 6 * MIN; await page.reload(); await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await note('Loud').waitFor();
  assert.deepEqual((await look('Loud')).moved, ['Moved by one hour at 14:35: the limit is now 16:00.']);
  // Once the wait is answered the step keeps the moment: the run still says that its limit had been moved.
  await note('Loud').getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => /Not approved: you said Stop, [^.]*\. The limit had been moved by one hour at 14:35\./.test(document.body.textContent), null, { timeout: 60_000 });
  const ended = await runOf(loud);
  assert.equal(ended.status, 'cancelled'); assert.equal(ended.steps[0].go.movedAt, new Date(T0 + 5 * MIN).toISOString()); assert.equal(ended.steps[0].go.limitMinutes, 90);
  // A wait that was never moved says nothing of it, open or answered.
  const plain = await start('Plain', { waitLimitMinutes: 30 }); await refresh(); await note('Plain').waitFor();
  assert.deepEqual((await look('Plain')).moved, []);
  await note('Plain').getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="wait"]')].some((n) => n.textContent.includes('before the step "Plain".')), null, { timeout: 60_000 });
  assert.equal('movedAt' in (await runOf(plain)).steps[0].go, false);
  assert.equal(await page.evaluate(() => (document.body.textContent.match(/The limit had been moved/g) ?? []).length), 1);

  assert.deepEqual(errors, []); console.log('missions browser, round 23: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
