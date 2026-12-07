/** Real Chromium, round 14 hardening (issue 146, items 7 and 8): the line "Moved by one hour at" around the midnight of a device whose day is not the day of the harness, a moved limit that has passed, a quiet run given an hour more, and the step line after Go by default and after no answer. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/features-r24.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r24-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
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
// A device on Kiritimati, 14 hours ahead of the harness: 09:40 UTC on the 11th is 23:40 there, and its midnight falls inside the wait.
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'Pacific/Kiritimati', locale: 'en-GB' }); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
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
  const night = await start('Night', { waitLimitMinutes: 30 }), hush = await start('Hush', { waitLimitMinutes: 30 }, { quiet: true }), auto = await start('Auto', { waitLimitMinutes: 30, waitDefault: 'go' });
  await page.goto(url); await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click(); await note('Night').waitFor();
  const moved = (title, text) => page.waitForFunction(([title, text]) => [...document.querySelectorAll('[data-testid="wait"]')].some((n) => n.textContent.includes(`before the step "${title}".`) && [...n.querySelectorAll('[data-testid="wait-moved"]')].some((m) => m.textContent.trim() === text)), [title, text], { timeout: 60_000 }).catch(async () => { assert.deepEqual((await look(title))?.moved, [text]); });

  // ---- Moved at 23:45 on the 11th of the device (09:45 UTC), the limit goes to 01:10 on its 12th (11:10 UTC): the day of the device, not of the harness.
  t = T0 + 5 * MIN; await refresh();
  for (const title of ['Night', 'Hush', 'Auto']) { await note(title).getByRole('button', { name: 'An hour more', exact: true }).click(); await note(title).getByTestId('wait-moved').waitFor(); }
  await moved('Night', 'Moved by one hour at 23:45: the limit is now 01:10 on 12/11/2026.');
  // Past the midnight of the device (the harness is still on the 11th): the moment says its day, the limit is today.
  t = T0 + 30 * MIN; await refresh();
  await moved('Night', 'Moved by one hour at 23:45 on 11/11/2026: the limit is now 01:10.');
  let seen = await look('Night');
  assert.match(seen.left, /^(1 h|60 min|59 min) left, then the run stops\.$/);
  // A quiet run given an hour more: the same line, still no promise of a notice, and An hour more is gone.
  seen = await look('Hush');
  assert.deepEqual(seen.moved, ['Moved by one hour at 23:45 on 11/11/2026: the limit is now 01:10.']); assert.deepEqual(seen.early, []); assert.equal(seen.quiet.length, 1);
  assert.deepEqual(seen.buttons, ['Go', 'Stop']); assert.doesNotMatch(seen.text, /You will be told/);
  assert.match((await look('Auto')).left, /left, then the step starts by itself\.$/);

  // ---- The moved limit has passed and nothing ended the wait yet: the line does not say that the limit "is now" a time that is behind.
  t = T0 + 91 * MIN; await refresh();
  await moved('Hush', 'Moved by one hour at 23:45 on 11/11/2026: the limit was 01:10.');
  seen = await look('Hush');
  assert.equal(seen.left, 'The limit has passed: the run stops.'); assert.deepEqual(seen.early, []); assert.equal(seen.quiet.length, 1); assert.deepEqual(seen.buttons, ['Go', 'Stop']);
  assert.deepEqual((await look('Night')).moved, ['Moved by one hour at 23:45 on 11/11/2026: the limit was 01:10.']);

  // ---- Nobody answered. Go by default: the step started by itself, and its line still says that the limit had been moved.
  assert.deepEqual((await service.waitTick()).sort(), [night, hush, auto].sort()); await settled();
  await refresh();
  await page.waitForFunction(() => /Nobody answered within 90 minutes: Go by default, [^.]*\. The limit had been moved by one hour at 23:45 on 11\/11\/2026\./.test(document.body.textContent), null, { timeout: 60_000 });
  // Not approved by default, the loud run and the quiet one: the same.
  assert.equal(await page.evaluate(() => (document.body.textContent.match(/Not approved: no answer within 90 minutes\. The limit had been moved by one hour at 23:45 on 11\/11\/2026\./g) ?? []).length), 2);
  assert.equal(await page.getByTestId('wait').count(), 0);
  for (const [id, answer, by] of [[night, 'expired', 'default'], [hush, 'expired', 'default'], [auto, 'go', 'default']]) { const go = (await runOf(id)).steps[0].go; assert.equal(go.answer, answer); assert.equal(go.by, by); assert.equal(go.limitMinutes, 90); assert.equal(go.movedAt, new Date(T0 + 5 * MIN).toISOString()); }

  assert.deepEqual(errors, []); console.log('missions browser, round 24: passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
