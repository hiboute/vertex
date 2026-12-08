// The Vertex tab of dsh's Plugins page in a real Chromium: the harness's plugins as rows, the switch,
// Update, a plugin's own page with the linked/native choice and the approval of its part in the gate,
// and the restart. DSH_TEST_MODULES points at test-only React, react-dom, esbuild and playwright modules.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test, {after, beforeEach} from 'node:test';

const modules = process.env.DSH_TEST_MODULES || process.env.VERTEX_BROWSER_DEPS || '/workspace/vertex-dev/node_modules';
const require = createRequire(join(modules, 'test.js'));
const {build} = require('esbuild'), {chromium} = require('playwright');
const client = await readFile(new URL('./client.js', import.meta.url), 'utf8');
// A Plugins page in small: the tabs the bundle registers in `plugins.tab` are drawn into #tab, with the
// owner's page/openPage/closePage; `window.registered` lists what was registered, `window.selected` the panel.
const bundle = (await build({stdin: {contents: `import React from 'react';import{createRoot}from'react-dom/client';
const dictionaries={};window.registered=[];
window.__ModuleLoader__={load(def){def.factory((name)=>{if(name==='react')return React;throw Error(name)}).apply({
 effect(run){run()},
 layout:{selectPanel(id){window.selected=id}},
 locale:{register(ns,locale,dict){dictionaries[locale]=dict;return()=>{}},bind:()=>(key)=>(dictionaries[new URLSearchParams(location.search).get('lang')||'en']||{})[key]??key},
 slots:{inject(name,fn){return fn()},register(slot,Component){window.registered.push(slot.name+(slot.id?':'+slot.id:''));if(slot.name==='plugins.tab'){window.tabLabel=slot.label();
  function Owner(){const[page,setPage]=React.useState(null);return React.createElement('div',{'data-page':page||''},React.createElement(Component,{page,openPage:setPage,closePage:()=>setPage(null),install(){},update(){},openPackage(){}}))}
  createRoot(document.getElementById('tab')).render(React.createElement(Owner))}
  return()=>{window.registered.push('off:'+slot.name)}}}})}};
${client}`, resolveDir: tmpdir()}, bundle: true, write: false, format: 'iife', nodePaths: [modules], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;

const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#4d6bfe"/></svg>').toString('base64')}`;
let world;
const fresh = () => ({
  role: 'admin', posts: [], fail: null,
  out: {
    repo: 'me/vertex-plugins', release: {tag: 'plugins-20261208-0400-abc1234', publishedAt: '2026-12-08T04:00:00Z'}, catalogError: null, problems: [], restartNeeded: false,
    history: [{at: '2026-12-07T10:00:00Z', id: 'voicebox', action: 'activate', version: '1.0.0', by: 'ada'}],
    plugins: [
      {id: 'voicebox', name: 'Voicebox', description: 'The Voice page and the Voicebox studio.', icon: SVG, available: '1.1.0', kept: null, active: '1.0.0', activeBy: 'ada', activeAt: '2026-12-07T10:00:00Z', installed: true, builtin: false, running: '1.0.0', update: true, restart: false, native: 'linked', nativeBy: null, nativeEligible: false,
        gate: {state: 'offered', why: 'Its part in the harness is declared: approve it to have the harness carry it out.', asks: ['Answer /__voicebox', 'Send /__voicebox/api to VOICEBOX_URL'], hash: '0123456789abcdef0123', canApprove: true, canWithdraw: false, running: 'code', approvedBy: null}},
      {id: 'redteam', name: 'Red team', description: 'Attacks a model with a judge.', icon: null, available: '2.0.0', kept: null, active: null, activeBy: null, activeAt: null, installed: false, builtin: false, running: null, update: false, restart: false, native: 'linked', nativeBy: null, nativeEligible: false, gate: null},
      {id: 'sparks', name: 'Sparks', description: 'What the Sparks serve.', icon: null, available: '1.0.0', kept: null, active: '1.0.0', activeBy: 'auto', activeAt: null, installed: true, builtin: false, running: '1.0.0', update: false, restart: false, native: 'linked', nativeBy: null, nativeEligible: true, gate: null},
    ],
  },
});
const row = (id) => world.out.plugins.find((p) => p.id === id);
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const answer = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
  if (url.pathname === '/__harness/api/me') return answer(200, {login: 'ada', name: 'Ada', avatar: null, role: world.role});
  if (url.pathname === '/__harness/api/plugins') {
    if (req.headers['x-harness'] !== '1') return answer(403, {error: 'no header'});
    if (req.method === 'GET') return world.down ? answer(502, {error: 'down'}) : answer(200, world.out);
    let text = '';
    req.on('data', (c) => { text += c; });
    return req.on('end', () => {
      const body = JSON.parse(text);
      world.posts.push(body);
      if (world.fail) return answer(409, {error: world.fail});
      const p = row(body.id);
      if (body.action === 'activate') Object.assign(p, {active: p.available, installed: true, restart: true, activeBy: 'ada'});
      if (body.action === 'update') Object.assign(p, {active: p.available, update: false, restart: true});
      if (body.action === 'deactivate') Object.assign(p, {active: null, restart: p.running !== null});
      if (body.action === 'native') Object.assign(p, {native: body.native ? 'native' : 'linked', nativeBy: body.native ? 'admin' : null});
      if (body.action === 'approve-gate') Object.assign(p.gate, {state: 'pending', canApprove: false, canWithdraw: true, approvedBy: 'ada'});
      if (body.action === 'restart') { world.down = true; setTimeout(() => { world.down = false; world.out.restartNeeded = false; }, 1500); return answer(202, {restarting: true}); }
      world.out.restartNeeded = world.out.plugins.some((x) => x.restart);
      answer(200, {...world.out, ...(body.action === 'approve-gate' ? {gateChange: {message: 'Approved. It is used from the next restart.'}} : {})});
    });
  }
  if (url.pathname === '/bundle.js') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(bundle); }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>Plugins</title><div id="tab"></div><script src="/bundle.js"></script>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_BIN || undefined, args: ['--no-sandbox']});
after(async () => { await browser.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
beforeEach(() => { world = fresh(); });

async function open(path = '/') {
  const page = await (await browser.newContext({timezoneId: 'Europe/Paris'})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + path);
  return {page, errors};
}

test('admins get a Vertex tab listing the harness plugins as rows: icon, tags, one line, a switch', async () => {
  const {page, errors} = await open();
  await page.locator('[data-plugin="voicebox"]').waitFor();
  assert.equal(await page.evaluate(() => window.tabLabel), 'Vertex');
  assert.match(await page.locator('[data-plugins-source]').textContent(), /Catalog: me\/vertex-plugins, release plugins-20261208-0400-abc1234 of/);
  assert.deepEqual(await page.locator('[data-plugins-group="active"] [data-plugin]').evaluateAll((els) => els.map((e) => e.dataset.plugin)), ['voicebox', 'sparks']);
  assert.deepEqual(await page.locator('[data-plugins-group="available"] [data-plugin]').evaluateAll((els) => els.map((e) => e.dataset.plugin)), ['redteam']);
  const voice = page.locator('[data-plugin="voicebox"]');
  assert.equal(await voice.locator('img').getAttribute('src'), SVG);
  assert.match(await voice.textContent(), /Voicebox.*1\.0\.0.*Update 1\.1\.0.*Approve its part in the harness.*The Voice page/);
  assert.equal(await voice.getByRole('switch', {name: 'Activate Voicebox for everyone'}).getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('[data-plugin="redteam"]').getByRole('switch').getAttribute('aria-checked'), 'false');
  // No picture: the puzzle piece, as dsh draws a plugin without one.
  assert.equal(await page.locator('[data-plugin="redteam"] .vx-pl-icon svg').count(), 1);
  assert.match(await page.locator('[data-plugins-history]').textContent(), /voicebox: activate 1\.0\.0 by @ada/);
  assert.equal(await page.locator('[data-plugins-restart]').count(), 0);
  assert.deepEqual(errors, []);
});

test('people who are not admins get no tab', async () => {
  world.role = 'member';
  const {page} = await open();
  await page.waitForFunction(() => window.registered.includes('settings.launcher'));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.registered.some((r) => r.startsWith('plugins.tab'))), false);
  assert.equal(await page.locator('[data-vertex-plugins]').count(), 0);
});

test('the switch activates at once and asks before deactivating; then the restart banner restarts the harness', async () => {
  const {page, errors} = await open();
  await page.locator('[data-plugin="redteam"]').getByRole('switch').click();
  await page.locator('[data-plugins-group="active"] [data-plugin="redteam"]').waitFor();
  assert.deepEqual(world.posts, [{action: 'activate', id: 'redteam'}]);
  assert.match(await page.locator('[data-plugins-note]').textContent(), /Done\. Restart the harness to apply it\./);
  assert.match(await page.locator('[data-plugin="redteam"]').textContent(), /After the restart/);
  // Deactivating asks first; Cancel changes nothing.
  await page.locator('[data-plugin="sparks"]').getByRole('switch').click();
  const dialog = page.getByRole('dialog', {name: 'Deactivate Sparks?'});
  assert.match(await dialog.textContent(), /Its data \(pictures, voices, runs, settings\) is kept/);
  await dialog.getByRole('button', {name: 'Cancel'}).click();
  assert.equal(world.posts.length, 1);
  await page.locator('[data-plugin="sparks"]').getByRole('switch').click();
  await page.getByRole('dialog').locator('[data-confirm]').click();
  await page.locator('[data-plugins-group="available"] [data-plugin="sparks"]').waitFor();
  assert.deepEqual(world.posts[1], {action: 'deactivate', id: 'sparks'});
  // The restart, then the tab comes back by itself once the harness answers again.
  await page.locator('[data-plugins-restart] button').click();
  await page.getByRole('dialog', {name: 'Restart the harness now?'}).locator('[data-confirm]').click();
  await page.locator('[data-plugins-note]', {hasText: 'Restarting'}).waitFor();
  assert.deepEqual(world.posts[2], {action: 'restart'});
  await page.locator('[data-plugins-note]', {hasText: 'The harness is back.'}).waitFor({timeout: 15000});
  assert.equal(await page.locator('[data-plugins-restart]').count(), 0);
  assert.deepEqual(errors, []);
});

test('Update, and a refused change says why in the tab', async () => {
  const {page} = await open();
  await page.locator('[data-plugin="voicebox"]').getByRole('button', {name: 'Update to 1.1.0'}).click();
  await page.locator('[data-plugins-note]', {hasText: 'Done.'}).waitFor();
  assert.deepEqual(world.posts, [{action: 'update', id: 'voicebox'}]);
  assert.equal(await page.locator('[data-plugin="voicebox"]').getByRole('button', {name: /Update to/}).count(), 0);
  await page.locator('[data-plugins-restart]').waitFor();
  world.fail = 'The archive does not match the catalog.';
  await page.locator('[data-plugin="redteam"]').getByRole('switch').click();
  const note = page.locator('[data-plugins-note][data-bad]');
  await note.waitFor();
  assert.equal(await note.textContent(), 'The archive does not match the catalog.');
  assert.equal(await page.locator('[data-plugin="redteam"]').getByRole('switch').isEnabled(), true);
});

test('a plugin\'s own page: its declared part with what it asks, approved after a confirmation; linked or native', async () => {
  const {page, errors} = await open();
  await page.getByRole('button', {name: 'Open Voicebox'}).click();
  const voice = page.locator('[data-vertex-plugin="voicebox"]');
  await voice.waitFor();
  assert.match(await voice.textContent(), /Activated by @ada/);
  const gate = voice.locator('[data-gate="offered"]');
  assert.match(await gate.textContent(), /What the declaration asks of the harness \(block 0123456789ab\).*Answer \/__voicebox.*Send \/__voicebox\/api to VOICEBOX_URL/);
  await gate.getByRole('button', {name: 'Approve its part in the harness'}).click();
  const dialog = page.getByRole('dialog', {name: 'Approve the part of Voicebox in the harness?'});
  assert.match(await dialog.textContent(), /from the next restart.*Answer \/__voicebox/);
  await dialog.locator('[data-confirm]').click();
  await voice.locator('[data-gate="pending"]').waitFor();
  assert.deepEqual(world.posts, [{action: 'approve-gate', id: 'voicebox', hash: '0123456789abcdef0123'}]);
  assert.match(await page.locator('[data-plugins-note]').textContent(), /Approved\. It is used from the next restart\./);
  assert.equal(await voice.getByRole('button', {name: 'Withdraw the approval'}).count(), 1);
  assert.equal(await voice.locator('[data-delivery]').count(), 0);
  // Sparks, in another page: the choice between linked and native.
  const {page: p2} = await open();
  await p2.getByRole('button', {name: 'Open Sparks'}).click();
  const sparks = p2.locator('[data-vertex-plugin="sparks"]');
  assert.match(await sparks.locator('[data-delivery="linked"]').textContent(), /Linked: the harness links it into every agent/);
  await sparks.getByRole('button', {name: 'Make it native'}).click();
  await p2.getByRole('dialog', {name: 'Make Sparks native?'}).locator('[data-confirm]').click();
  await sparks.locator('[data-delivery="native"]').waitFor();
  assert.deepEqual(world.posts.at(-1), {action: 'native', id: 'sparks', native: true});
  assert.match(await sparks.textContent(), /Native/);
  assert.equal(await sparks.getByRole('button', {name: 'Link it again'}).count(), 1);
  assert.deepEqual(errors, []);
});

test('in Chinese, and the tab opens at #vertex-plugins', async () => {
  const {page} = await open('/?lang=zh#vertex-plugins');
  await page.locator('[data-plugin="voicebox"]').waitFor();
  assert.match(await page.locator('[data-plugins-group="active"] h3').textContent(), /已启用/);
  await page.waitForFunction(() => window.selected === 'plugins');
  assert.equal(await page.evaluate(() => location.hash), '');
});
