/** Real Chromium: the readings that come back late or fail. A draft read that
 * returns after this device already saved a newer text, a first draft read
 * that fails and is asked again when the person types, and a bookmark changed
 * while the list of bookmarks is being read, a reminder ended or set in
 * another tab, and a list whose first reading failed. The workbench server
 * side is the real one; the test holds or fails a route to make the order of events sure. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply} from './index.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const modules = process.env.DSH_TEST_MODULES || '/workspace/vertex-dev/node_modules';
const require = createRequire(join(modules, 'test.js'));
const {build} = require('esbuild'), {chromium} = require('playwright');

const root = await mkdtemp(join(tmpdir(), 'vertex-races-browser-'));
const routes = new Map();
const events = [
  {seq: 1, type: 'user/message', time: Date.UTC(2026, 10, 3), data: {source: {kind: 'user'}, content: [{type: 'text', text: 'Where is the walrus report?'}]}},
  {seq: 2, type: 'assistant/message', time: Date.UTC(2026, 10, 4), data: {message: {id: 'm1', content: [{type: 'text', text: 'The walrus report is in docs/report.md, second section.'}]}}},
  {seq: 3, type: 'assistant/message', time: Date.UTC(2026, 10, 5), data: {message: {id: 'm2', content: [{type: 'text', text: 'A zebra note for later.'}]}}},
];
const row = (sessionId, title, minutes) => ({sessionId, running: false, blank: false, updatedAt: Date.now() - minutes * 60_000, projections: {values: {title}}});
const sessions = [row('session-one', 'Existing investigation', 1), row('session-two', 'Second chat', 2), row('session-three', 'Third chat', 3)];
const ctx = {connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
  ...withSessionQuery({list: async () => ({items: sessions}), inspect: async (id) => ({events: id === 'session-one' ? events : []})}),
  workspaceRegistry: {list: () => [], archivedSessionIds: []},
};
const storePath = join(root, 'workbench.json');
apply(ctx, {storePath, resumeTurns: false});
const stored = async () => JSON.parse(await readFile(storePath, 'utf8').catch(() => '{}'));

const client = ((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));
const shell = `import React from 'react';import{createRoot}from'react-dom/client';
const chat=new URLSearchParams(location.search).get('chat')||'session-one';
const area=document.getElementById('composer'),listeners=new Set(),tell=()=>{localStorage.setItem('dsh.fake.'+chat,area.value);for(const fn of listeners)fn();};
area.value=localStorage.getItem('dsh.fake.'+chat)||'';area.addEventListener('input',tell);
const input={state:{getSnapshot:()=>({draft:area.value,phase:'plain'}),subscribe:(fn)=>{listeners.add(fn);return()=>listeners.delete(fn);}},setDraft(text){area.value=text;tell();},focus(){}};
window.__ModuleLoader__={load(def){def.factory(name=>{if(name==='react')return React;throw Error(name)}).apply({slots:{inject(name,fn){return fn()},register(slot,Component){
if(slot.name==='main')createRoot(document.getElementById('root')).render(React.createElement(Component,slot.inject()));
if(slot.id==='workbench-bookmark')createRoot(document.getElementById('actions')).render(React.createElement('div',null,['m1','m2'].map((messageId)=>React.createElement('p',{key:messageId,'data-answer':messageId},'Answer '+messageId+' ',React.createElement(Component,{messageId,sessionId:'session-one'})))));
if(slot.id==='workbench-draft-keeper')createRoot(document.getElementById('dock')).render(React.createElement(Component,{sessionId:chat}));
return()=>{}}},conversation:{input:{for:()=>input}},sessions:{scope:(id)=>id},uiWorkspace:{openSession(id){window.openedSession=id}},layout:{selectPanel(id){window.selectedPanel=id}}})}};\n`;
const bundle = (await build({stdin: {contents: shell + client, resolveDir: root}, bundle: true, write: false, format: 'iife', nodePaths: [modules], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;

// What the test does to a route: `rule(method, url)` answers nothing (the
// route runs as usual), {fail: status}, {hold: promise}, or both (it fails
// after the wait). A held request that does not fail
// was already answered by the server when it arrived: what the page gets
// later is what was true then.
let rule = () => null;
const seen = [];
const count = (method, path) => seen.filter((entry) => entry.method === method && entry.path === path).length;
const gate = () => { let open; const hold = new Promise((done) => { open = done; }); return {hold, open}; };
let origin;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (url.pathname === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--dsw-alias-label-primary:#202124;--dsw-alias-bg-base:#fff;--dsw-alias-label-secondary:#6b7280;--dsw-alias-border-l2:#ddd;--dsw-alias-bg-layer-1:#f8f9fa}body{margin:0}#root{height:70vh}</style><div id="root"></div><div id="actions"></div><div id="dock"></div><textarea id="composer" aria-label="Composer"></textarea><script src="/client.js"></script>'); return; }
    if (url.pathname === '/client.js') { res.setHeader('content-type', 'text/javascript'); res.end(bundle); return; }
    const route = routes.get(url.pathname);
    if (route) {
      const entry = {method: req.method, path: url.pathname, at: Date.now(), done: false};
      seen.push(entry);
      const what = rule(req.method, url);
      const bytes = []; for await (const chunk of req) bytes.push(chunk);
      if (what?.fail && what.hold) await what.hold;
      if (what?.fail) { res.writeHead(what.fail, {'content-type': 'application/json'}); res.end('{"error":"The server is away."}'); entry.done = true; return; }
      const response = await route.fetch(new Request(url, {method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(bytes) : undefined}));
      const text = await response.text();
      if (what?.hold) await what.hold;
      res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(text); entry.done = true; return;
    }
    res.setHeader('content-type', 'application/json');
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__harness/api/')) res.end(JSON.stringify({attention: [], tasks: [], items: []}));
    else { res.statusCode = 404; res.end('{}'); }
  } catch (error) { res.statusCode = 500; res.end(JSON.stringify({error: error.message})); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
const errors = [];
const device = async () => { const context = await browser.newContext({viewport: {width: 1280, height: 900}}); const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message)); return page; };
const until = async (read, want, what, ms = 8000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await read(); if (want(last)) return last; await new Promise((done) => setTimeout(done, 40)); } assert.fail(`${what}: ${JSON.stringify(last)}`); };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const DRAFT = '/api/workbench/draft', MARKS = '/api/workbench/bookmarks';
// A change made elsewhere (another tab, another device): straight to the route, not through the page.
const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
const draftReads = () => count('GET', DRAFT);
const readsDone = () => seen.filter((entry) => entry.method === 'GET' && entry.path === DRAFT && entry.done).length;

try {
  await test('a draft reading that comes back after a newer text was saved here does not replace the composer', async () => {
    const serverDraft = async () => (await stored()).drafts?.['session-two']?.text;
    const page = await device();
    await page.goto(`${origin}/?chat=session-two`);
    const composer = page.getByLabel('Composer', {exact: true});
    await until(readsDone, (done) => done === 1, 'the first reading of the draft');
    await composer.pressSequentially('First words');
    await until(serverDraft, (text) => text === 'First words', 'the draft is saved');
    // The person comes back to the tab: the draft is read again, and this reading is slow.
    const slow = gate();
    rule = (method, url) => (method === 'GET' && url.pathname === DRAFT ? slow : null);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await until(draftReads, (reads) => reads === 2, 'the second reading left');
    // While it is on its way they type on, and the longer text is saved.
    await composer.pressSequentially(' and more');
    await until(serverDraft, (text) => text === 'First words and more', 'the longer text is saved while the reading waits');
    assert.equal(readsDone(), 1, 'the reading is still on its way');
    rule = () => null; slow.open();
    await until(readsDone, (done) => done === 2, 'the old reading arrives');
    await pause(400);
    assert.equal(await composer.inputValue(), 'First words and more', 'what the server said before the edit is old news');
    assert.equal(await page.getByTestId('draft-note').count(), 0, 'and nothing claims the text came from another device');
    // The page still follows: the next edit is saved as usual.
    await composer.pressSequentially('!');
    await until(serverDraft, (text) => text === 'First words and more!', 'the next edit is saved');
    assert.equal(await composer.inputValue(), 'First words and more!');
    await page.context().close();
  });

  await test('a first draft reading that failed is asked again when the person types: after 2 s, then 4 s, one at a time', async () => {
    const serverDraft = async () => (await stored()).drafts?.['session-three']?.text;
    const from = seen.length;
    const reads = () => seen.slice(from).filter((entry) => entry.method === 'GET' && entry.path === DRAFT);
    const saves = () => seen.slice(from).filter((entry) => entry.method === 'POST' && entry.path === DRAFT).length;
    rule = (method, url) => (method === 'GET' && url.pathname === DRAFT ? {fail: 503} : null);
    const page = await device();
    await page.goto(`${origin}/?chat=session-three`);
    const composer = page.getByLabel('Composer', {exact: true});
    await until(() => reads().filter((entry) => entry.done).length, (done) => done === 1, 'the first reading failed');
    // Nothing is asked again by itself: only typing does it.
    await pause(2600);
    assert.equal(reads().length, 1, 'no second reading while the person does nothing');
    const typedAt = Date.now();
    await composer.pressSequentially('Kept while the server was away');
    await until(() => reads().length, (length) => length === 2, 'typing asks for the reading again');
    const firstWait = reads()[1].at - typedAt;
    assert(firstWait >= 1900 && firstWait < 3500, `the second reading comes about 2 s after the typing, not ${firstWait} ms`);
    assert.equal(saves(), 0, 'nothing is sent before the server was read once');
    assert.equal(await composer.inputValue(), 'Kept while the server was away');
    // It failed again. The next typing waits twice as long, and this reading is slow.
    await until(() => reads().filter((entry) => entry.done).length, (done) => done === 2, 'the second reading failed too');
    const slow = gate();
    rule = (method, url) => (method === 'GET' && url.pathname === DRAFT ? slow : null);
    const againAt = Date.now();
    await composer.pressSequentially(', twice');
    await pause(3000);
    assert.equal(reads().length, 2, 'the third reading is not sent before 4 s');
    await until(() => reads().length, (length) => length === 3, 'the third reading');
    const secondWait = reads()[2].at - againAt;
    assert(secondWait >= 3900 && secondWait < 6000, `the third reading comes about 4 s after the typing, not ${secondWait} ms`);
    // One reading at a time: typing while it is on its way sends no other one.
    await composer.pressSequentially(', and once more');
    await pause(2500);
    assert.equal(reads().length, 3, 'no reading is sent while one is on its way');
    assert.equal(saves(), 0);
    rule = () => null; slow.open();
    // The server holds nothing about this chat: what was typed here is sent, all of it.
    await until(serverDraft, (text) => text === 'Kept while the server was away, twice, and once more', 'the text typed meanwhile is saved');
    assert.equal(await composer.inputValue(), 'Kept while the server was away, twice, and once more');
    assert.equal(reads().length, 3, 'once read, the draft is not asked again for a keystroke');
    await page.context().close();
  });

  await test('what is typed while the first reading is on its way is not left waiting when that reading fails', async () => {
    const serverDraft = async () => (await stored()).drafts?.['session-one']?.text;
    const from = seen.length;
    const reads = () => seen.slice(from).filter((entry) => entry.method === 'GET' && entry.path === DRAFT);
    const slow = gate();
    rule = (method, url) => (method === 'GET' && url.pathname === DRAFT ? {fail: 503, hold: slow.hold} : null);
    const page = await device();
    await page.goto(origin);
    const composer = page.getByLabel('Composer', {exact: true});
    await until(() => reads().length, (length) => length === 1, 'the first reading left');
    await composer.pressSequentially('Typed during the first reading');
    await pause(300);
    assert.equal(reads().length, 1, 'one reading at a time');
    // The reading fails, and the person types nothing more: it is asked again about 2 s later all the same.
    rule = () => null; slow.open();
    const failedAt = Date.now();
    await until(() => reads().length, (length) => length === 2, 'the reading is asked again without one more keystroke');
    const wait = reads()[1].at - failedAt;
    assert(wait >= 1900 && wait < 3500, `about 2 s after the failure, not ${wait} ms`);
    await until(serverDraft, (text) => text === 'Typed during the first reading', 'the text is saved');
    assert.equal(await composer.inputValue(), 'Typed during the first reading');
    await page.context().close();
  });

  await test('a bookmark changed while the list is being read ends with the list as it is now', async () => {
    const from = seen.length;
    const reads = () => seen.slice(from).filter((entry) => entry.method === 'GET' && entry.path === MARKS);
    const slow = gate();
    rule = (method, url) => (method === 'GET' && url.pathname === MARKS ? slow : null);
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('bookmarks'), rows = list.getByTestId('bookmark-row');
    const first = page.locator('[data-answer=m1]').getByTestId('bookmark-answer'), second = page.locator('[data-answer=m2]').getByTestId('bookmark-answer');
    await until(() => reads().length, (length) => length === 1, 'the list is being read');
    await list.getByText('Loading…', {exact: true}).waitFor();
    // The answer is marked before the list arrived: the server already answered the reading with "none".
    await first.click();
    await until(async () => (await stored()).marks?.bookmarks?.length, (length) => length === 1, 'the bookmark is kept');
    assert.equal(reads().filter((entry) => entry.done).length, 0, 'the reading is still on its way');
    rule = () => null; slow.open();
    await rows.filter({hasText: 'The walrus report'}).waitFor();
    await until(() => first.getAttribute('aria-pressed'), (pressed) => pressed === 'true', 'the button under the answer shows the mark');
    assert.equal(reads().length, 2, 'the list was read afresh after the change');
    // The same the other way: a removal that crosses a reading leaves nothing behind.
    await second.click();
    await until(() => rows.count(), (rowCount) => rowCount === 2, 'two bookmarks');
    const again = gate();
    rule = (method, url) => (method === 'GET' && url.pathname === MARKS ? again : null);
    const before = reads().length;
    // Another part of the page reads the list (the search does when it opens), and that reading holds both.
    await page.evaluate(() => window.__vertexPalette.open());
    await until(() => reads().length, (length) => length === before + 1, 'a reading with both bookmarks is on its way');
    await page.keyboard.press('Escape');
    await rows.filter({hasText: 'A zebra note'}).getByRole('button', {name: 'Remove the bookmark in Existing investigation', exact: true}).click();
    await until(async () => (await stored()).marks?.bookmarks?.length, (length) => length === 1, 'the bookmark is removed on the server');
    rule = () => null; again.open();
    await until(() => rows.count(), (rowCount) => rowCount === 1, 'one bookmark left on Today');
    await until(() => second.getAttribute('aria-pressed'), (pressed) => pressed === 'false', 'the button under the answer follows');
    await pause(400);
    assert.equal(await rows.count(), 1, 'the old reading did not bring the removed bookmark back');
    assert.equal(await first.getAttribute('aria-pressed'), 'true');
    await page.context().close();
  });

  await test('a reminder ended in another tab: Done here says so, and the row leaves at once', async () => {
    const set = await act({action: 'reminder.set', sessionId: 'session-two', when: 'hour', note: 'Ended elsewhere'});
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row');
    await rows.filter({hasText: 'Second chat'}).waitFor();
    // Another tab says Done first.
    assert.equal((await act({action: 'reminder.done', id: set.reminder.id})).reminder.done, true);
    await rows.getByRole('button', {name: 'Reminder of Second chat is done', exact: true}).click();
    await list.getByRole('alert').filter({hasText: 'That reminder is no longer there.'}).waitFor();
    await until(() => rows.count(), (rowCount) => rowCount === 0, 'the row of a reminder that is gone leaves the list', 3000);
    await page.context().close();
  });

  await test('a reminder set in another tab keeps its note when this page, which never read it, moves it', async () => {
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('reminders'), dialog = page.getByRole('dialog', {name: 'Remind me of this chat'});
    await list.getByText(/^No reminder\./).waitFor();
    // The reminder and its note are written elsewhere: this page still holds its own, older reading.
    const set = await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow', zone: 'UTC', note: 'Call the notary back'});
    await page.getByTestId('chat-marks').getByRole('button', {name: 'Show recent chats', exact: true}).click();
    // The window reads the list when it opens: here the person is faster than that reading.
    let release; const slow = new Promise((done) => { release = done; });
    await page.route('**/api/workbench/reminders?*', async (route) => { await slow; await route.continue().catch(() => {}); });
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    assert.equal(await dialog.getByTestId('remind-prior').count(), 0, 'the page does not know the reminder');
    assert.equal(await dialog.getByLabel('Note for the reminder').inputValue(), '');
    const moved = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/workbench/act');
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await moved; release(); await page.unroute('**/api/workbench/reminders?*', {behavior: 'wait'});
    await list.getByTestId('reminder-row').filter({hasText: 'Third chat'}).waitFor();
    const kept = (await stored()).reminders.find((item) => item.sessionId === 'session-three');
    assert.equal(kept.id, set.reminder.id, 'the same reminder, moved');
    assert.equal(kept.note, 'Call the notary back', 'a note the page never showed is not taken away by it');
    await list.getByText('Note: Call the notary back', {exact: true}).waitFor();
    // Known to the page now: emptied by the person, the note goes.
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    await dialog.getByTestId('remind-prior').waitFor();
    assert.equal(await dialog.getByLabel('Note for the reminder').inputValue(), 'Call the notary back');
    await dialog.getByLabel('Note for the reminder').fill('');
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await until(async () => (await stored()).reminders.find((item) => item.sessionId === 'session-three')?.note, (note) => note === undefined, 'the emptied note is removed');
    await act({action: 'reminder.done', id: set.reminder.id});
    await page.context().close();
  });

  await test('a first reading of the reminders or the bookmarks that failed stops saying so once the list is read', async () => {
    const REMINDERS = '/api/workbench/reminders';
    rule = (method, url) => (method === 'GET' && (url.pathname === REMINDERS || url.pathname === MARKS) ? {fail: 503} : null);
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('reminders'), marks = page.getByTestId('bookmarks'), dialog = page.getByRole('dialog', {name: 'Remind me of this chat'});
    await list.getByRole('alert').filter({hasText: 'The server is away.'}).waitFor();
    await marks.getByRole('alert').filter({hasText: 'The server is away.'}).waitFor();
    rule = () => null;
    // The server is back. A reminder is set from a chat of Today: the list is read, and shown.
    await page.getByTestId('chat-marks').getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await page.getByRole('button', {name: 'Remind me of Second chat', exact: true}).click();
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await list.getByTestId('reminder-row').filter({hasText: 'Second chat'}).waitFor();
    await until(() => list.getByRole('alert').count(), (alerts) => alerts === 0, 'the list is there: nothing says the server is away', 2000);
    // The same for the bookmarks: the search reads them when it opens.
    await page.evaluate(() => window.__vertexPalette.open());
    await page.keyboard.press('Escape');
    await marks.getByTestId('bookmark-row').first().waitFor();
    await until(() => marks.getByRole('alert').count(), (alerts) => alerts === 0, 'the bookmarks are there: nothing says the server is away', 2000);
    const id = (await stored()).reminders.find((item) => item.sessionId === 'session-two').id;
    await act({action: 'reminder.done', id});
    await page.context().close();
  });

  await test('a note written on a bookmark that another tab removed: the page says so, and the row leaves at once', async () => {
    await act({action: 'bookmark.add', sessionId: 'session-one', messageId: 'm2'});
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('bookmarks'), zebra = list.getByTestId('bookmark-row').filter({hasText: 'A zebra note'});
    await zebra.getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).click();
    await zebra.getByLabel('Note on the bookmark in Existing investigation').fill('Too late');
    assert.equal((await act({action: 'bookmark.remove', sessionId: 'session-one', messageId: 'm2'})).bookmarked, false);
    await zebra.getByRole('button', {name: 'Save note', exact: true}).click();
    await list.getByRole('alert').filter({hasText: 'That bookmark is no longer there.'}).waitFor();
    await until(() => zebra.count(), (rowCount) => rowCount === 0, 'the row of a bookmark that is gone leaves the list', 3000);
    await until(() => page.locator('[data-answer=m2]').getByTestId('bookmark-answer').getAttribute('aria-pressed'), (pressed) => pressed === 'false', 'the button under the answer follows');
    await page.context().close();
  });

  await test('the page raised no error', () => { assert.deepEqual(errors, []); });
} finally { rule = () => null; await browser.close(); await new Promise((done) => server.close(done)); await rm(root, {recursive: true, force: true}); }
