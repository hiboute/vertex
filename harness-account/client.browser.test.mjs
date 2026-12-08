// Settings, Account in a real Chromium: "Download my data" saves the file the gate makes.
// DSH_TEST_MODULES points at test-only React, react-dom, esbuild and playwright modules.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test, {after} from 'node:test';

const modules = process.env.DSH_TEST_MODULES || process.env.VERTEX_BROWSER_DEPS || '/workspace/vertex-dev/node_modules';
const require = createRequire(join(modules, 'test.js'));
const {build} = require('esbuild'), {chromium} = require('playwright');
const client = await readFile(new URL('./client.js', import.meta.url), 'utf8');
// A shell in small: the Account section is drawn into #root, with the plugin's own texts (English, or ?lang=zh).
const bundle = (await build({stdin: {contents: `import React from 'react';import{createRoot}from'react-dom/client';
const dictionaries={};
window.__ModuleLoader__={load(def){def.factory((name)=>{if(name==='react')return React;throw Error(name)}).apply({
 effect(run){run()},
 locale:{register(ns,locale,dict){dictionaries[ns+':'+locale]=dict;return()=>{}},bind:(ns)=>(key)=>(dictionaries[ns+':'+(new URLSearchParams(location.search).get('lang')||'en')]||{})[key]??key},
 slots:{inject(name,fn){return fn()},register(slot,Component){if(slot.name==='settings.section'&&slot.id==='harness-account')createRoot(document.getElementById('root')).render(React.createElement(Component));return()=>{}}}})}};
${client}`, resolveDir: tmpdir()}, bundle: true, write: false, format: 'iife', nodePaths: [modules], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;

const world = {fail: false, asked: [], signOuts: []};
const FILE = {about: {person: '@ada', notIncluded: ['The chats themselves.']}, account: {login: 'ada'}};
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/__harness/api/me') { res.writeHead(200, {'content-type': 'application/json'}); return res.end(JSON.stringify({login: 'ada', name: 'Ada', avatar: null, role: 'member'})); }
  if (url.pathname === '/__harness/api/my-data/summary') {
    (world.summaries ??= []).push({method: req.method, header: req.headers['x-harness'], zone: req.headers['x-time-zone']});
    if (!world.summary) { res.writeHead(500, {'content-type': 'application/json'}); return res.end('{}'); }
    // `world.held`: a gate that is slow to count (an agent that answers late). The answer waits for it.
    return void Promise.resolve(world.held).then(() => { res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(world.summary)); });
  }
  if (url.pathname === '/__harness/api/my-data') {
    world.asked.push({method: req.method, header: req.headers['x-harness']});
    (world.zones ??= []).push(req.headers['x-time-zone']);
    if (world.refuse) { res.writeHead(429, {'content-type': 'application/json', 'retry-after': String(world.refuse.wait)}); return res.end(JSON.stringify({error: 'server words', ...world.refuse})); }
    if (world.fail) { res.writeHead(500, {'content-type': 'application/json'}); return res.end('{}'); }
    res.writeHead(200, {'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="vertex-harness-ada-2026-11-11.json"', 'cache-control': 'no-store'});
    return res.end(JSON.stringify(FILE, null, 2));
  }
  // The inbox of the gate, with "Quiet for a while" (gate/notify.mjs), once a test turns it on.
  if (url.pathname === '/__harness/api/inbox' && world.inbox) {
    const answer = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
    if (req.method === 'GET') return answer(200, {items: [], unread: 2, quiet: {until: world.inbox.until, hours: [1, 4, 8]}});
    let text = '';
    req.on('data', (chunk) => { text += chunk; });
    return req.on('end', () => {
      const body = JSON.parse(text);
      world.inbox.asked.push({...body, header: req.headers['x-harness']});
      if (world.inbox.fail) return answer(500, {error: 'The notifications are unavailable.'});
      world.inbox.until = body.hours ? new Date(Date.now() + body.hours * 3_600_000).toISOString() : null;
      answer(200, {quiet: {until: world.inbox.until, hours: [1, 4, 8]}});
    });
  }
  // Sign out as the gate takes it: the form, with the addresses of this browser's push subscriptions.
  if (url.pathname === '/__harness/logout' && req.method === 'POST') {
    let text = '';
    req.on('data', (chunk) => { text += chunk; });
    return req.on('end', () => { world.signOuts.push({type: req.headers['content-type'], endpoints: new URLSearchParams(text).getAll('endpoint')}); res.writeHead(303, {location: '/signed-out'}); res.end(); });
  }
  if (url.pathname === '/signed-out') { res.writeHead(200, {'content-type': 'text/html'}); return res.end('<!doctype html><title>Signed out</title><h1>Signed out</h1>'); }
  if (url.pathname === '/bundle.js') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(bundle); }
  res.writeHead(200, {'content-type': 'text/html'});
  res.end('<!doctype html><title>Settings</title><div id="root"></div><script src="/bundle.js"></script>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://localhost:${server.address().port}`;
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_BIN || undefined, args: ['--no-sandbox']});
after(async () => { await browser.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });

test('Download my data: one click saves the JSON file under the name the gate gives', async () => {
  const page = await (await browser.newContext({acceptDownloads: true, timezoneId: 'Europe/Paris'})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const row = page.locator('[data-harness-my-data]');
  await row.waitFor();
  assert.match(await row.textContent(), /Download my data.*One JSON file with what the harness keeps about you.*No chats, no files, no secrets/);
  assert.ok(!(await page.locator('#root').textContent()).includes(String.fromCharCode(0x2014)));
  // It sits above Sign out, for a member too (no admin rows here).
  assert.deepEqual(await page.locator('#root button').allTextContents(), ['Notifications', 'Signed-in browsers', 'Download my data', 'Sign out']);
  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', {name: 'Download my data'}).click()]);
  assert.equal(download.suggestedFilename(), 'vertex-harness-ada-2026-11-11.json');
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), FILE);
  assert.deepEqual(world.asked, [{method: 'GET', header: '1'}]);
  // The page says which time zone the person is in, so the gate writes each time in it too.
  assert.deepEqual(world.zones, ['Europe/Paris']);
  await row.getByRole('button', {name: 'Download my data'}).waitFor();
  assert.equal(await row.getByRole('alert').count(), 0);
  // The gate cannot make the file: the row says so, and the button works again.
  world.fail = true;
  await row.getByRole('button', {name: 'Download my data'}).click();
  assert.equal(await row.getByRole('alert').textContent(), 'The file could not be made. Try again in a minute.');
  assert.equal(await row.getByRole('button', {name: 'Download my data'}).isDisabled(), false);
  world.fail = false;
  const [again] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', {name: 'Download my data'}).click()]);
  assert.equal(again.suggestedFilename(), 'vertex-harness-ada-2026-11-11.json');
  await page.waitForFunction(() => !document.querySelector('[data-harness-my-data] [role=alert]'));
  // The gate refuses because a file was just made, or is being made elsewhere: the row says which, in plain words.
  world.refuse = {reason: 'wait', wait: 42};
  await row.getByRole('button', {name: 'Download my data'}).click();
  await row.locator('[role=alert][data-refused]').waitFor();
  assert.equal(await row.getByRole('alert').textContent(), 'You downloaded your data a moment ago. You can download it again in 42 seconds.');
  assert.equal(await row.getByRole('button', {name: 'Download my data'}).isDisabled(), false);
  world.refuse = {reason: 'wait', wait: 1};
  await row.getByRole('button', {name: 'Download my data'}).click();
  await page.waitForFunction(() => document.querySelector('[data-harness-my-data] [role=alert]')?.textContent.includes('in a second'));
  // Too many in the last hour: the wait is said in minutes.
  world.refuse = {reason: 'limit', wait: 3240};
  await row.getByRole('button', {name: 'Download my data'}).click();
  await page.waitForFunction(() => document.querySelector('[data-harness-my-data] [role=alert]')?.textContent === 'Your data was downloaded several times in the last hour. You can download it again in 54 minutes.');
  world.refuse = {reason: 'limit', wait: 45};
  await row.getByRole('button', {name: 'Download my data'}).click();
  await page.waitForFunction(() => document.querySelector('[data-harness-my-data] [role=alert]')?.textContent === 'Your data was downloaded several times in the last hour. You can download it again in a minute.');
  world.refuse = {reason: 'busy', wait: 10};
  await row.getByRole('button', {name: 'Download my data'}).click();
  await page.waitForFunction(() => document.querySelector('[data-harness-my-data] [role=alert]')?.textContent === 'A file with your data is already being made, in another tab or browser. Wait until it is saved, then try again.');
  // An error that is not a refusal keeps its own sentence.
  world.refuse = null; world.fail = true;
  await row.getByRole('button', {name: 'Download my data'}).click();
  await page.waitForFunction(() => document.querySelector('[data-harness-my-data] [role=alert]')?.textContent === 'The file could not be made. Try again in a minute.');
  assert.equal(await row.locator('[role=alert][data-refused]').count(), 0);
  world.fail = false;
  assert.ok(!(await row.textContent()).includes(String.fromCharCode(0x2014)));
  assert.deepEqual(errors, []);
});

test('Download my data: before the download the row says what is inside, how large, and what is left of the hour', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  world.summary = {
    kinds: [kind('account', null, 412), kind('browsers', 2, 2048), kind('usage', 120, 5 * 1024 * 1024), kind('links', null, null, {exact: false, state: 'unread'}), kind('chats', 3, 900), kind('drafts', 2, null, {exact: false}), kind('knowledge', 4, 1536, {exact: false}), kind('<b>new kind</b>', 1, 10)],
    total: {bytes: 5 * 1024 * 1024 + 4906, exact: false}, limit: {perHour: 6, left: 5, wait: 0, reason: null},
  };
  world.summaries = []; world.asked = []; world.refuse = null; world.fail = false;
  const page = await (await browser.newContext({acceptDownloads: true, timezoneId: 'Europe/Paris', viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const row = page.locator('[data-harness-my-data]');
  await row.locator('[data-my-data-summary] li').first().waitFor();
  // Nothing was downloaded to show it, and the page said which zone the person is in.
  assert.deepEqual([world.asked, world.summaries], [[], [{method: 'GET', header: '1', zone: 'Europe/Paris'}]]);
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), [
    'Account: 412 B', 'Signed-in browsers: 2, 2.0 KB', 'Days of usage: 120, 5.0 MB', 'Read-only links: could not be read now', 'Chats (titles, pins and tags): 3, 900 B',
    'Drafts: 2, size counted when the file is made', 'Projects with knowledge: 4, at least 1.5 KB', '<b>new kind</b>: 1, 10 B',
  ]);
  assert.equal(await row.locator('[data-my-data-summary] b').count(), 0, 'a name is text, never markup');
  assert.equal(await row.locator('[data-my-data-total]').textContent(), 'Total: at least 5.0 MB.');
  assert.equal(await row.locator('[data-my-data-left]').textContent(), 'You can download it 5 more times this hour (6 at most).');
  assert.equal(await row.locator('[data-my-data-later]').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  // After a download it is read again: one less is left.
  world.summary = {...world.summary, total: {bytes: 2048, exact: true}, limit: {perHour: 6, left: 1, wait: 60, reason: 'wait'}};
  await Promise.all([page.waitForEvent('download'), row.getByRole('button', {name: 'Download my data'}).click()]);
  await page.waitForFunction(() => document.querySelector('[data-my-data-left]')?.textContent === 'You can download it once more this hour (6 at most).');
  assert.equal(await row.locator('[data-my-data-total]').textContent(), 'Total: 2.0 KB.');
  // None is left, and the agent is not running: said in words, with the kinds that wait for the file.
  world.summary = {kinds: [kind('account', null, 412), kind('chats', null, null, {exact: false, state: 'later'}), kind('missions', null, null, {exact: false, state: 'later'})], total: {bytes: 412, exact: false}, limit: {perHour: 6, left: 0, wait: 3240, reason: 'limit'}};
  world.refuse = {reason: 'limit', wait: 3240};
  await row.getByRole('button', {name: 'Download my data'}).click();
  await page.waitForFunction(() => document.querySelector('[data-my-data-left]')?.textContent === 'No download is left this hour (6 at most). The next one in 54 minutes.');
  assert.equal(await row.locator('[data-my-data-later]').textContent(), 'Counted when the file is made (your agent is not running now): Chats (titles, pins and tags), Missions.');
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), ['Account: 412 B']);
  assert.equal(await row.locator('[data-my-data-total]').textContent(), 'Total: at least 412 B.');
  assert.ok(!(await row.textContent()).includes(String.fromCharCode(0x2014)));
  assert.ok(!/undefined|NaN/.test(await row.textContent()));
  // A kind too large for the file is listed as left out, with its size and the limit, and is not in the total.
  world.summary = {kinds: [kind('account', null, 412), kind('usage', 120, 9 * 1024 * 1024, {state: 'left', why: 'part', limit: 8 * 1024 * 1024}), kind('auditTrail', 5000, 3 * 1024 * 1024, {state: 'left', why: 'file', limit: 32 * 1024 * 1024})], total: {bytes: 412, exact: true}, limit: {perHour: 6, left: 6, wait: 0, reason: null}};
  await page.reload();
  await row.locator('[data-my-data-summary] li[data-state=left]').first().waitFor();
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), [
    'Account: 412 B',
    'Days of usage: 120, left out of the file: it is 9.0 MB, and one part can be 8.0 MB at most',
    'Lines of the audit trail: 5000, left out of the file: it is 3.0 MB, and with it the file would pass 32 MB, the most for the whole file',
  ]);
  assert.equal(await row.locator('[data-my-data-total]').textContent(), 'Total: 412 B.');
  // One byte over the limit rounds to the figure of the limit: said as a little over it. A lower bound is said as one.
  world.summary = {kinds: [kind('usage', 120, 8 * 1024 * 1024 + 1, {state: 'left', why: 'part', limit: 8 * 1024 * 1024}), kind('knowledge', 4, 9 * 1024 * 1024, {exact: false, state: 'left', why: 'part', limit: 8 * 1024 * 1024})], total: {bytes: 0, exact: true}, limit: {perHour: 6, left: 6, wait: 0, reason: null}};
  await page.reload();
  await row.locator('[data-my-data-summary] li[data-state=left]').first().waitFor();
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), [
    'Days of usage: 120, left out of the file: it is a little over 8.0 MB, and one part can be 8.0 MB at most',
    'Projects with knowledge: 4, left out of the file: it is at least 9.0 MB, and one part can be 8.0 MB at most',
  ]);

  // The summary cannot be read at all: one sentence, and the button still works.
  world.summary = null; world.refuse = null;
  const fresh = await (await browser.newContext({acceptDownloads: true})).newPage();
  await fresh.goto(origin);
  await fresh.locator('[data-my-data-summary=failed]').waitFor();
  assert.equal(await fresh.locator('[data-my-data-summary]').textContent(), 'What is inside could not be counted now. The download still works.');
  const [download] = await Promise.all([fresh.waitForEvent('download'), fresh.locator('[data-harness-my-data]').getByRole('button', {name: 'Download my data'}).click()]);
  assert.equal(download.suggestedFilename(), 'vertex-harness-ada-2026-11-11.json');
  assert.deepEqual(errors, []);
});

test('Download my data: a count that is slow to come does not hold the button, nor the sentence of a refusal', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  world.summary = {kinds: [kind('account', null, 412)], total: {bytes: 412, exact: true}, limit: {perHour: 6, left: 6, wait: 0, reason: null}};
  world.summaries = []; world.asked = []; world.refuse = null; world.fail = false; world.held = null;
  const page = await (await browser.newContext({acceptDownloads: true})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const row = page.locator('[data-harness-my-data]');
  await row.locator('[data-my-data-left]').waitFor();
  // From now on the gate takes its time to count (an agent that answers late).
  let release;
  world.held = new Promise((resolve) => { release = resolve; });
  world.summary = {...world.summary, limit: {perHour: 6, left: 5, wait: 60, reason: 'wait'}};
  try {
    await Promise.all([page.waitForEvent('download'), row.getByRole('button', {name: 'Download my data'}).click()]);
    // The file is saved: the button is back at once, while the count is still on its way.
    await page.waitForFunction(() => { const b = document.querySelector('[data-harness-my-data] button'); return b && !b.disabled && b.textContent === 'Download my data'; }, null, {timeout: 5000});
    assert.equal(await row.locator('[data-my-data-left]').textContent(), 'You can download it 6 more times this hour (6 at most).');
    // A refusal says why at once too.
    world.refuse = {reason: 'wait', wait: 41};
    await row.getByRole('button', {name: 'Download my data'}).click();
    await page.waitForFunction(() => document.querySelector('[data-harness-my-data] [role=alert]')?.textContent === 'You downloaded your data a moment ago. You can download it again in 41 seconds.', null, {timeout: 5000});
  } finally { release(); world.held = null; }
  // The count arrives later and is shown then.
  await page.waitForFunction(() => document.querySelector('[data-my-data-left]')?.textContent === 'You can download it 5 more times this hour (6 at most).');
  world.refuse = null;
  assert.deepEqual(errors, []);
});

test('Download my data in Chinese: the row is written with Chinese punctuation, and every text of the row has its Chinese', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  world.summary = {
    kinds: [kind('account', null, 412), kind('browsers', 2, 2048), kind('links', null, null, {exact: false, state: 'unread'}), kind('drafts', 2, null, {exact: false}), kind('knowledge', 4, 1536, {exact: false}), kind('chats', null, null, {exact: false, state: 'later'}), kind('missions', null, null, {exact: false, state: 'later'})],
    total: {bytes: 3996, exact: false}, limit: {perHour: 6, left: 5, wait: 0, reason: null},
  };
  world.refuse = null; world.fail = false; world.held = null;
  const page = await (await browser.newContext({acceptDownloads: true, locale: 'zh-CN', viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${origin}/?lang=zh`);
  const row = page.locator('[data-harness-my-data]');
  await row.locator('[data-my-data-summary] li').first().waitFor();
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), ['账户：412 B', '已登录的浏览器：2，2.0 KB', '只读链接：暂时无法读取', '草稿：2，大小在生成文件时计算', '带知识的项目：4，至少 1.5 KB']);
  assert.equal(await row.locator('[data-my-data-later]').textContent(), '在生成文件时统计（你的 Agent 现在未运行）：对话（标题、置顶和标签）、任务。');
  assert.equal(await row.locator('[data-my-data-total]').textContent(), '合计：至少 3.9 KB。');
  assert.equal(await row.locator('[data-my-data-left]').textContent(), '本小时内还可以下载 5 次（最多 6 次）。');
  // None left, then one left: each has its own sentence.
  world.summary = {...world.summary, limit: {perHour: 6, left: 0, wait: 3240, reason: 'limit'}};
  world.refuse = {reason: 'limit', wait: 3240};
  await row.getByRole('button', {name: '下载我的数据'}).click();
  await page.waitForFunction(() => document.querySelector('[data-my-data-left]')?.textContent === '本小时内的下载次数已用完（最多 6 次），54 分钟后可以再次下载。');
  assert.equal(await row.locator('[role=alert]').textContent(), '过去一小时内你的数据已被下载多次，54 分钟后可以再次下载。');
  // No English left in the row, no half-width comma or colon between Chinese words, nothing unfilled.
  const text = await row.textContent();
  assert.ok(!/[A-Za-z]{4,}/.test(text.replace(/JSON|Agent/g, '')), text);
  assert.ok(!/[一-鿿）][:,] /.test(text), text);
  assert.ok(!/\{|\}|undefined|NaN|myData/.test(text) && !text.includes(String.fromCharCode(0x2014)), text);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  world.refuse = null;
  assert.deepEqual(errors, []);
});

test('Download my data: a kind the list could not read in time is named on the page, in plain words', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  const late = (name) => kind(name, null, null, {exact: false, state: 'unread', why: 'time'});
  world.summary = {
    kinds: [kind('account', null, 412), kind('links', null, null, {exact: false, state: 'unread'}), kind('chats', 3, 900), late('drafts'), late('missions'), late('<i>new kind</i>')],
    total: {bytes: 1312, exact: false}, limit: {perHour: 6, left: 6, wait: 0, reason: null}, timeoutMs: 10_000,
  };
  world.summaries = []; world.asked = []; world.refuse = null; world.fail = false; world.held = null;
  const page = await (await browser.newContext({acceptDownloads: true, viewport: {width: 390, height: 800}})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const row = page.locator('[data-harness-my-data]');
  await row.locator('[data-my-data-late]').waitFor();
  // Each line says which it is: not read in time, or could not be read for another reason.
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), ['Account: 412 B', 'Read-only links: could not be read now', 'Chats (titles, pins and tags): 3, 900 B', 'Drafts: not read in time', 'Missions: not read in time', '<i>new kind</i>: not read in time']);
  // One sentence names them, says how long the list waits, and that the download still works.
  assert.equal(await row.locator('[data-my-data-late]').textContent(), 'Not read in time: Drafts, Missions, <i>new kind</i>. The list waits 10 seconds at most. Try again in a moment: the download still works.');
  assert.equal(await row.locator('[data-my-data-summary] i').count(), 0, 'a name is text, never markup');
  assert.equal(await row.locator('[data-my-data-total]').textContent(), 'Total: at least 1.3 KB.');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  assert.ok(!/undefined|NaN|\{|\}/.test(await row.textContent()) && !(await row.textContent()).includes(String.fromCharCode(0x2014)));
  // The download still works, and the list read after it, with every kind in time, no longer says it.
  world.summary = {...world.summary, kinds: [kind('account', null, 412), kind('links', null, null, {exact: false, state: 'unread'}), kind('drafts', 2, 64)], total: {bytes: 476, exact: false}};
  await Promise.all([page.waitForEvent('download'), row.getByRole('button', {name: 'Download my data'}).click()]);
  await page.waitForFunction(() => !document.querySelector('[data-my-data-late]') && document.querySelector('[data-my-data-total]')?.textContent === 'Total: at least 476 B.');
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), ['Account: 412 B', 'Read-only links: could not be read now', 'Drafts: 2, 64 B']);
  // A gate that says another bound, or none: the sentence follows it, and never shows a blank.
  world.summary = {kinds: [late('missions')], total: {bytes: 0, exact: false}, limit: {perHour: 6, left: 6, wait: 0, reason: null}, timeoutMs: 4000};
  await page.reload();
  await row.locator('[data-my-data-late]').waitFor();
  assert.equal(await row.locator('[data-my-data-late]').textContent(), 'Not read in time: Missions. The list waits 4 seconds at most. Try again in a moment: the download still works.');
  world.summary = {...world.summary, timeoutMs: undefined};
  await page.reload();
  await row.locator('[data-my-data-late]').waitFor();
  assert.match(await row.locator('[data-my-data-late]').textContent(), /The list waits 10 seconds at most\./);

  // In Chinese: its own words and punctuation.
  world.summary = {kinds: [kind('account', null, 412), late('drafts'), late('missions')], total: {bytes: 412, exact: false}, limit: {perHour: 6, left: 6, wait: 0, reason: null}, timeoutMs: 10_000};
  const zh = await (await browser.newContext({locale: 'zh-CN', viewport: {width: 390, height: 800}})).newPage();
  zh.on('pageerror', (error) => errors.push(error.message));
  await zh.goto(`${origin}/?lang=zh`);
  const zhRow = zh.locator('[data-harness-my-data]');
  await zhRow.locator('[data-my-data-late]').waitFor();
  assert.deepEqual(await zhRow.locator('[data-my-data-summary] li').allTextContents(), ['账户：412 B', '草稿：未能及时读取', '任务：未能及时读取']);
  assert.equal(await zhRow.locator('[data-my-data-late]').textContent(), '未能及时读取：草稿、任务。列表最多等待 10 秒。请稍后再试，仍然可以下载。');
  const text = await zhRow.textContent();
  assert.ok(!/[A-Za-z]{4,}/.test(text.replace(/JSON|Agent/g, '')), text);
  assert.ok(!/\{|\}|undefined|NaN|myData/.test(text), text);
  assert.deepEqual(errors, []);
});

// Round 15.
test('Download my data: the sentence under the list gives the bound that ended each kind, one question (4 seconds) or the whole list (10 seconds), in English and Chinese', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  const late = (name, waitMs) => kind(name, null, null, {exact: false, state: 'unread', why: 'time', ...(waitMs === undefined ? {} : {waitMs})});
  const of = (...kinds) => ({kinds: [kind('account', null, 412), ...kinds], total: {bytes: 412, exact: false}, limit: {perHour: 6, left: 6, wait: 0, reason: null}, timeoutMs: 10_000});
  world.summaries = []; world.asked = []; world.refuse = null; world.fail = false; world.held = null;
  const errors = [];
  const open = async (lang) => {
    const page = await (await browser.newContext(lang === 'zh' ? {locale: 'zh-CN', viewport: {width: 390, height: 800}} : {viewport: {width: 390, height: 800}})).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    return page;
  };
  const said = async (page, lang, summary) => {
    world.summary = summary;
    await page.goto(lang === 'zh' ? `${origin}/?lang=zh` : origin);
    const row = page.locator('[data-harness-my-data]');
    await row.locator('[data-my-data-late]').waitFor();
    const text = await row.textContent();
    assert.ok(!/\{|\}|undefined|NaN|myData/.test(text) && !text.includes(String.fromCharCode(0x2014)), text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    return row.locator('[data-my-data-late]').textContent();
  };
  const en = await open('en'), zh = await open('zh');
  // Every late kind was ended by the time of its own question: 4 seconds, not the 10 of the list.
  const asked = of(late('drafts', 4000), late('missions', 4000));
  assert.equal(await said(en, 'en', asked), 'Not read in time: Drafts, Missions. One question to your agent waits 4 seconds at most. Try again in a moment: the download still works.');
  assert.equal(await said(zh, 'zh', asked), '未能及时读取：草稿、任务。向你的 Agent 提出的一个问题最多等待 4 秒。请稍后再试，仍然可以下载。');
  // Every late kind was ended by the bound of the whole list.
  const whole = of(late('drafts', 10_000), late('missions', 10_000));
  assert.equal(await said(en, 'en', whole), 'Not read in time: Drafts, Missions. The list waits 10 seconds at most. Try again in a moment: the download still works.');
  assert.equal(await said(zh, 'zh', whole), '未能及时读取：草稿、任务。列表最多等待 10 秒。请稍后再试，仍然可以下载。');
  // Both in one list: each bound with the kinds it ended, the question first.
  const both = of(late('links', 10_000), late('drafts', 4000), late('missions', 4000));
  assert.equal(await said(en, 'en', both), 'Not read in time: Read-only links, Drafts, Missions. For Drafts, Missions, one question to your agent waited its 4 seconds. For Read-only links, the whole list waited its 10 seconds. Try again in a moment: the download still works.');
  assert.equal(await said(zh, 'zh', both), '未能及时读取：只读链接、草稿、任务。草稿、任务：向你的 Agent 提出的一个问题已等满 4 秒。只读链接：整个列表已等满 10 秒。请稍后再试，仍然可以下载。');
  // A bound that is no number, under a second, or over the one of the list: the bound of the list is said.
  for (const waitMs of [undefined, 'soon', 0, 500, 60_000]) assert.match(await said(en, 'en', of(late('drafts', waitMs))), /^Not read in time: Drafts\. The list waits 10 seconds at most\. Try again/, String(waitMs));
  assert.deepEqual(errors, []);
});

// Round 15 hunt.
test('Download my data: both bounds in one list beside a kind unread for another reason: the sentence names only the kinds not read in time, each with its bound', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  const off = (name, more) => kind(name, null, null, {exact: false, state: 'unread', ...more});
  // What the gate answers (gate/mydata.mjs): `waitMs` on a kind with why "time" only.
  world.summary = {kinds: [kind('account', null, 412), off('links', {why: 'time', waitMs: 10_000}), off('chats', {why: 'time', waitMs: 4000}), off('drafts', {why: 'time', waitMs: 4000}), off('missions')], total: {bytes: 412, exact: false}, limit: {perHour: 6, left: 6, wait: 0, reason: null}, timeoutMs: 10_000};
  world.summaries = []; world.asked = []; world.refuse = null; world.fail = false; world.held = null;
  const errors = [];
  const read = async (lang) => {
    const page = await (await browser.newContext(lang === 'zh' ? {locale: 'zh-CN', viewport: {width: 390, height: 800}} : {viewport: {width: 390, height: 800}})).newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(lang === 'zh' ? `${origin}/?lang=zh` : origin);
    const row = page.locator('[data-harness-my-data]');
    await row.locator('[data-my-data-late]').waitFor();
    const text = await row.textContent();
    assert.ok(!/\{|\}|undefined|NaN|myData/.test(text) && !text.includes(String.fromCharCode(0x2014)), text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    const out = [await row.locator('[data-my-data-summary] li').allTextContents(), await row.locator('[data-my-data-late]').textContent()];
    await page.context().close();
    return out;
  };
  assert.deepEqual(await read('en'), [
    ['Account: 412 B', 'Read-only links: not read in time', 'Chats (titles, pins and tags): not read in time', 'Drafts: not read in time', 'Missions: could not be read now'],
    'Not read in time: Read-only links, Chats (titles, pins and tags), Drafts. For Chats (titles, pins and tags), Drafts, one question to your agent waited its 4 seconds. For Read-only links, the whole list waited its 10 seconds. Try again in a moment: the download still works.',
  ]);
  assert.deepEqual(await read('zh'), [
    ['账户：412 B', '只读链接：未能及时读取', '对话（标题、置顶和标签）：未能及时读取', '草稿：未能及时读取', '任务：暂时无法读取'],
    '未能及时读取：只读链接、对话（标题、置顶和标签）、草稿。对话（标题、置顶和标签）、草稿：向你的 Agent 提出的一个问题已等满 4 秒。只读链接：整个列表已等满 10 秒。请稍后再试，仍然可以下载。',
  ]);
  assert.deepEqual(errors, []);
});

// Round 14 hunt.
test('Download my data: one kind not read in time beside one unread for another reason and one counted later, each said in its own words, in Chinese too', async () => {
  const kind = (name, count, bytes, more) => ({name, count, bytes, exact: true, state: 'ok', ...more});
  const off = (name, state, why) => kind(name, null, null, {exact: false, state, ...(why ? {why} : {})});
  const mixed = {kinds: [kind('account', null, 412), off('links', 'unread'), off('chats', 'unread', 'time'), off('bookmarks', 'later'), off('missions', 'unread', 'disk')], total: {bytes: 412, exact: false}, limit: {perHour: 6, left: 6, wait: 0, reason: null}, timeoutMs: 10_000};
  world.summary = mixed; world.summaries = []; world.asked = []; world.refuse = null; world.fail = false; world.held = null;
  const errors = [];
  const zh = await (await browser.newContext({locale: 'zh-CN', viewport: {width: 390, height: 800}})).newPage();
  zh.on('pageerror', (error) => errors.push(error.message));
  await zh.goto(`${origin}/?lang=zh`);
  const zhRow = zh.locator('[data-harness-my-data]');
  await zhRow.locator('[data-my-data-late]').waitFor();
  // A reason the page does not know is "could not be read now", never "in time"; a kind counted later is not in the list.
  assert.deepEqual(await zhRow.locator('[data-my-data-summary] li').allTextContents(), ['账户：412 B', '只读链接：暂时无法读取', '对话（标题、置顶和标签）：未能及时读取', '任务：暂时无法读取']);
  assert.equal(await zhRow.locator('[data-my-data-late]').textContent(), '未能及时读取：对话（标题、置顶和标签）。列表最多等待 10 秒。请稍后再试，仍然可以下载。');
  assert.equal(await zhRow.locator('[data-my-data-later]').textContent(), '在生成文件时统计（你的 Agent 现在未运行）：书签。');
  const text = await zhRow.textContent();
  assert.ok(!/\{|\}|undefined|NaN|myData/.test(text) && !text.includes(String.fromCharCode(0x2014)), text);
  assert.ok(await zh.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
  // The same in English, and the person tries again in a moment (the page is opened again): the kind is read, the sentence is gone.
  const page = await (await browser.newContext({viewport: {width: 390, height: 800}})).newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const row = page.locator('[data-harness-my-data]');
  await row.locator('[data-my-data-late]').waitFor();
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), ['Account: 412 B', 'Read-only links: could not be read now', 'Chats (titles, pins and tags): not read in time', 'Missions: could not be read now']);
  assert.equal(await row.locator('[data-my-data-late]').textContent(), 'Not read in time: Chats (titles, pins and tags). The list waits 10 seconds at most. Try again in a moment: the download still works.');
  world.summary = {...mixed, kinds: [kind('account', null, 412), off('links', 'unread'), kind('chats', 3, 900), off('bookmarks', 'later'), off('missions', 'unread', 'disk')], total: {bytes: 1312, exact: false}};
  await page.reload();
  await row.locator('[data-my-data-total]').waitFor();
  assert.equal(await row.locator('[data-my-data-late]').count(), 0);
  assert.deepEqual(await row.locator('[data-my-data-summary] li').allTextContents(), ['Account: 412 B', 'Read-only links: could not be read now', 'Chats (titles, pins and tags): 3, 900 B', 'Missions: could not be read now']);
  assert.deepEqual(errors, []);
});

test('Quiet for a while: 1, 4 or 8 hours from Settings, until when it is quiet, and Resume now', async () => {
  world.inbox = {until: null, asked: [], fail: false};
  const page = await (await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'})).newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const row = page.locator('[data-harness-quiet]');
  await row.waitFor();
  // Under Notifications, which shows how many are unread.
  assert.deepEqual(await page.locator('#root button').allTextContents(), ['Notifications (2)', '1 hour', '4 hours', '8 hours', 'Signed-in browsers', 'Download my data', 'Sign out']);
  assert.equal(await row.getAttribute('data-harness-quiet'), 'off');
  assert.equal(await row.getByRole('status').textContent(), 'Nothing is pushed to your devices for the time you choose. Everything still lands in Notifications and counts on the icon.');
  await row.getByRole('button', {name: '8 hours'}).click();
  await page.waitForSelector('[data-harness-quiet="on"]');
  assert.deepEqual(world.inbox.asked, [{action: 'quiet', hours: 8, header: '1'}]);
  const until = new Date(world.inbox.until).toLocaleTimeString('en-GB', {timeZone: 'Europe/Paris', timeStyle: 'short'});
  assert.equal(await row.getByRole('status').textContent(), `Quiet until ${until}. Nothing is pushed to your devices. One summary comes when it is over.`);
  assert.deepEqual(await row.getByRole('button').allTextContents(), ['Resume now'], 'always a bounded time: nothing here makes it longer or endless');
  // Settings opened again: it still says so.
  await page.reload();
  await page.waitForSelector('[data-harness-quiet="on"]');
  // The gate refuses: the row says so and stays as it was.
  world.inbox.fail = true;
  await row.getByRole('button', {name: 'Resume now'}).click();
  assert.equal(await row.getByRole('alert').textContent(), 'This could not be changed. Try again in a moment.');
  assert.equal(await row.getAttribute('data-harness-quiet'), 'on');
  world.inbox.fail = false;
  await row.getByRole('button', {name: 'Resume now'}).click();
  await page.waitForSelector('[data-harness-quiet="off"]');
  assert.equal(world.inbox.asked.at(-1).hours, 0);
  assert.equal(await row.getByRole('alert').count(), 0);
  // The time is over while Settings is open: the row offers quiet again by itself.
  world.inbox.until = new Date(Date.now() + 1500).toISOString();
  await page.reload();
  await page.waitForSelector('[data-harness-quiet="on"]');
  await page.waitForSelector('[data-harness-quiet="off"]', {timeout: 10_000});
  assert.ok(!(await page.locator('#root').textContent()).includes(String.fromCharCode(0x2014)));
  assert.deepEqual(errors, []);
  world.inbox = null;
});

test('Quiet for a while on a device whose clock is wrong: the row still says until when, and Resume now is there', async () => {
  world.inbox = {until: null, asked: [], fail: false};
  const wrongClock = (ms) => `(() => { const Real = Date, off = ${ms}; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }; })()`;
  // Two hours ahead: one hour of quiet would look over before it began.
  const ahead = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  await ahead.addInitScript(wrongClock(2 * 3_600_000));
  let page = await ahead.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  let row = page.locator('[data-harness-quiet]');
  await row.waitFor();
  await row.getByRole('button', {name: '1 hour'}).click();
  await page.waitForSelector('[data-harness-quiet="on"]', {timeout: 5000});
  const there = (ms) => new Date(Date.parse(world.inbox.until) + ms).toLocaleTimeString('en-GB', {timeZone: 'Europe/Paris', timeStyle: 'short'});
  // The page adds what is left of the quiet to its own clock: a few milliseconds of travel can carry the minute shown over an edge.
  const said = (ms) => `Quiet until ${there(ms)}. Nothing is pushed to your devices. One summary comes when it is over.`;
  assert([said(2 * 3_600_000 - 5000), said(2 * 3_600_000), said(2 * 3_600_000 + 5000)].includes(await row.getByRole('status').textContent()), await row.getByRole('status').textContent());
  // Settings opened again: it still says so, and Resume now works.
  await page.reload();
  await page.waitForSelector('[data-harness-quiet="on"]', {timeout: 5000});
  await row.getByRole('button', {name: 'Resume now'}).click();
  await page.waitForSelector('[data-harness-quiet="off"]');
  await ahead.close();
  // Two hours behind: quiet that is over is not shown for two more hours.
  const behind = await browser.newContext({timezoneId: 'Europe/Paris', locale: 'en-GB'});
  await behind.addInitScript(wrongClock(-2 * 3_600_000));
  page = await behind.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  world.inbox.until = new Date(Date.now() + 1500).toISOString();
  await page.goto(origin);
  await page.waitForSelector('[data-harness-quiet="on"]');
  await page.waitForSelector('[data-harness-quiet="off"]', {timeout: 10_000});
  assert.deepEqual(errors, []);
  await behind.close();
  world.inbox = null;
});

test('Sign out: this browser gives up its push subscription, the gate is told its address, and what it showed is closed', async () => {
  // A browser with notifications on, in small: one worker with a subscription and a notice still shown, one without.
  const withPush = (hang) => {
    window.__push = {unsubscribed: 0, closed: 0};
    const subscription = {endpoint: 'https://fcm.googleapis.com/fcm/send/this-browser', unsubscribe: () => (hang ? new Promise(() => {}) : Promise.resolve(void window.__push.unsubscribed++).then(() => true))};
    // What the page was told stays readable after it is left: the next page of this tab reads it back.
    const keep = () => { try { sessionStorage.setItem('push', JSON.stringify(window.__push)); } catch {} };
    const registrations = [
      {getNotifications: async () => [{close: () => { window.__push.closed++; keep(); }}], pushManager: {getSubscription: async () => subscription}},
      {getNotifications: async () => { throw new Error('no notifications here'); }, pushManager: {getSubscription: async () => null}},
    ];
    const unsubscribe = subscription.unsubscribe;
    subscription.unsubscribe = () => unsubscribe().then((done) => { keep(); return done; });
    Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: {getRegistrations: async () => registrations}});
  };
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(withPush, false);
  await page.goto(origin);
  world.signOuts = [];
  await page.getByRole('button', {name: 'Sign out'}).click();
  await page.waitForURL(`${origin}/signed-out`);
  assert.deepEqual(world.signOuts, [{type: 'application/x-www-form-urlencoded', endpoints: ['https://fcm.googleapis.com/fcm/send/this-browser']}]);
  assert.deepEqual(JSON.parse(await page.evaluate(() => sessionStorage.getItem('push'))), {unsubscribed: 1, closed: 1});
  assert.deepEqual(errors, []);
  await context.close();

  // A browser that never answers: the person is signed out all the same, and the gate still gets the address.
  const slow = await (await browser.newContext()).newPage();
  await slow.addInitScript(withPush, true);
  await slow.goto(origin);
  world.signOuts = [];
  await slow.getByRole('button', {name: 'Sign out'}).click();
  await slow.getByRole('button', {name: 'Sign out'}).click({timeout: 1000}).catch(() => {});
  await slow.waitForURL(`${origin}/signed-out`, {timeout: 8000});
  assert.deepEqual(world.signOuts, [{type: 'application/x-www-form-urlencoded', endpoints: ['https://fcm.googleapis.com/fcm/send/this-browser']}], 'once, with the address');
  await slow.context().close();

  // A browser without workers, or without notifications on: Sign out is the plain form it was.
  const plain = await (await browser.newContext()).newPage();
  await plain.addInitScript(() => { Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: {getRegistrations: async () => { throw new Error('refused'); }}}); });
  await plain.goto(origin);
  world.signOuts = [];
  await plain.getByRole('button', {name: 'Sign out'}).click();
  await plain.waitForURL(`${origin}/signed-out`);
  assert.deepEqual(world.signOuts, [{type: 'application/x-www-form-urlencoded', endpoints: []}]);
  await plain.context().close();
});
