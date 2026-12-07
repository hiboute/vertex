/** Real Chromium: what the Missions page shows after a request failed. VERTEX_TEST_NODE_MODULES=/path/node_modules node missions/hardening-r8.client.test.mjs */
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
const root = await mkdtemp(join(tmpdir(), 'missions-r8-browser-')); await writeFile(join(root, 'ok.txt'), 'ok');
const agents = new Map();
const sc = {
  async create(request) { const sessionId = `browser-${agents.size + 1}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
  async resolveAgent(id) { return { agent: agents.get(id) }; }, async rename() {},
  async prompt(req) { agents.get(req.sessionId).events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: req.content } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }); },
};
let t = Date.parse('2026-11-11T09:00:00.000Z'), away = false;
const service = createMissionService({ store: createStore(join(root, 'state.json')), sc, backgroundLane: async () => {}, pollMs: 5, followMs: 1000, clock: () => new Date(t) });
const runtime = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; window.__ModuleLoader__={load({factory}) {const module=factory((name)=>{if(name==='react')return React;throw new Error(name)});const ctx={slots:{inject(_name,fn){fn()},register(meta,Component){if(meta.name==='main')createRoot(document.getElementById('app')).render(React.createElement(Component,meta.inject()));return ()=>{}}},uiWorkspace:{openSession(){}},layout:{}};module.apply(ctx)}};`, resolveDir: process.env.VERTEX_TEST_NODE_MODULES ?? here }, bundle: true, write: false, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' } });
const server = createServer(async (req, res) => {
  try {
    // The harness is away: what stands in front of it answers with a page, not with JSON.
    if (away && req.url.startsWith('/api/')) { res.statusCode = 502; res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Starting</title>'); return; }
    if (req.url === '/api/missions/state') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(await service.state())); return; }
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
try {
  const { mission } = await service.act({ action: 'mission.create', mission: { title: 'Release', objective: 'Release it', cwd: root, checks: [{ id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' }], steps: [{ id: 'publish', title: 'Publish', prompt: 'Publish the release to everyone.', waitForGo: true, waitLimitMinutes: 1 }] } });
  await service.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await service.idle();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', { name: 'Runs & recovery', exact: true }).click();
  const wait = page.getByTestId('wait'), alert = page.getByRole('alert');
  await wait.getByRole('button', { name: 'Go', exact: true }).waitFor();

  // A reading that fails says so in words a person can read, and the message goes when the next reading works.
  away = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await alert.waitFor();
  const said = await alert.innerText();
  assert.doesNotMatch(said, /Unexpected token|JSON|doctype/i, said); assert.match(said, /HTTP 502/);
  assert.equal(await wait.getByRole('button', { name: 'Go', exact: true }).count(), 1, 'what was read before stays on the page');
  away = false;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await alert.waitFor({ state: 'detached', timeout: 3000 });

  // Go after the limit passed: the server ended the wait as not approved. The page says why,
  // and shows the run as it now is without waiting for its next reading.
  t += 2 * 60_000;
  await wait.getByRole('button', { name: 'Go', exact: true }).click();
  await page.getByText('The time to answer had passed: the wait ended as not approved, and the step was not started.').waitFor();
  await wait.waitFor({ state: 'detached', timeout: 3000 });
  await page.getByText('Not approved: no answer within 1 minute.', { exact: true }).waitFor();
  // The reason of a refused action stays until the next action, also across a reading that works.
  await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await page.waitForTimeout(300);
  assert.match(await alert.innerText(), /The time to answer had passed/);
  // And across a reading that fails and the next one that works: the readings never take it away.
  away = true; await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await page.waitForTimeout(300);
  away = false; await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await page.waitForTimeout(300);
  assert.match(await alert.innerText(), /The time to answer had passed/);
  assert.deepEqual(errors, []); console.log('missions browser, round 8: a failed reading, and Go after the limit, passed');
} finally { service.dispose(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
