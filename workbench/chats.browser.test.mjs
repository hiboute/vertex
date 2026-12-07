/** Real Chromium: bookmarks on answers, drafts kept per chat across two
 * devices, several chats tagged or archived at once, and reminders on chats. The workbench server
 * side is the real one; dsh's composer and its row of actions under an answer
 * are stand-ins with the same contract (a published state with `draft`,
 * `setDraft`, and a slot entry given `messageId`). */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply} from './index.js';
import {dueFor, instantOf, wallClock} from './reminders.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const modules = process.env.DSH_TEST_MODULES || '/workspace/vertex-dev/node_modules';
const require = createRequire(join(modules, 'test.js'));
const {build} = require('esbuild'), {chromium} = require('playwright');

const root = await mkdtemp(join(tmpdir(), 'vertex-chats-browser-'));
const routes = new Map();
const events = [
  {seq: 1, type: 'user/message', time: Date.UTC(2026, 10, 3), data: {source: {kind: 'user'}, content: [{type: 'text', text: 'Where is the walrus report?'}]}},
  {seq: 2, type: 'assistant/message', time: Date.UTC(2026, 10, 4), data: {message: {id: 'm1', content: [{type: 'text', text: 'The walrus report is in **docs/report.md**, second section.'}]}}},
  {seq: 3, type: 'assistant/message', time: Date.UTC(2026, 10, 5), data: {message: {id: 'm2', content: [{type: 'text', text: 'A zebra note <img src=x onerror="window.pwned=1"> with markup.'}]}}},
];
const row = (sessionId, title, minutes, extra = {}) => ({sessionId, running: false, blank: false, updatedAt: Date.now() - minutes * 60_000, projections: {values: {title}}, ...extra});
const sessions = [row('session-one', 'Existing investigation', 1), row('session-two', 'Second chat', 2, {running: true}), row('session-three', 'Third chat', 3), row('session-stuck', 'Stuck chat', 4)];
const archived = new Set(), archiveCalls = [];
const ctx = {connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
  ...withSessionQuery({list: async () => ({items: sessions}), inspect: async (id) => ({events: id === 'session-one' ? events : []})}),
  workspaceRegistry: {list: () => [], get archivedSessionIds() { return [...archived]; },
    archiveSession: async (id, options) => { archiveCalls.push([id, options]); if (id === 'session-stuck') throw new Error('Its log is busy.'); archived.add(id); },
    unarchiveSession: async (id) => { archived.delete(id); }},
};
const storePath = join(root, 'workbench.json');
apply(ctx, {storePath, resumeTurns: false});
const stored = async () => JSON.parse(await readFile(storePath, 'utf8').catch(() => '{}'));

const client = ((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));
// The page plays dsh: it mounts Today, two answers with their row of actions, and a composer whose text dsh keeps in this browser.
const shell = `import React from 'react';import{createRoot}from'react-dom/client';
const chat=new URLSearchParams(location.search).get('chat')||'session-one';
const area=document.getElementById('composer'),listeners=new Set(),tell=()=>{localStorage.setItem('dsh.fake.'+chat,area.value);for(const fn of listeners)fn();};
area.value=localStorage.getItem('dsh.fake.'+chat)||'';area.addEventListener('input',tell);
const input={state:{getSnapshot:()=>({draft:area.value,phase:'plain'}),subscribe:(fn)=>{listeners.add(fn);return()=>listeners.delete(fn);}},setDraft(text){area.value=text;tell();},focus(){}};
window.__ModuleLoader__={load(def){def.factory(name=>{if(name==='react')return React;throw Error(name)}).apply({slots:{inject(name,fn){return fn()},register(slot,Component){
if(slot.name==='main')createRoot(document.getElementById('root')).render(React.createElement(Component,slot.inject()));
if(slot.id==='workbench-bookmark')createRoot(document.getElementById('actions')).render(React.createElement('div',null,['m1','m2'].map((messageId)=>React.createElement('p',{key:messageId,'data-answer':messageId},'Answer '+messageId+' ',React.createElement(Component,{messageId,sessionId:'session-one'})))));
if(slot.id==='workbench-remind')createRoot(document.getElementById('menu')).render(React.createElement(Component,{sessionId:'session-two',useMenuOpenState:()=>[true,(open)=>{window.menuOpen=open}]}));
if(slot.id==='workbench-draft-keeper')createRoot(document.getElementById('dock')).render(React.createElement(Component,{sessionId:chat}));
return()=>{}}},conversation:{input:{for:()=>input}},sessions:{scope:(id)=>id},uiWorkspace:{openSession(id){window.openedSession=id}},layout:{selectPanel(id){window.selectedPanel=id}}})}};\n`;
const bundle = (await build({stdin: {contents: shell + client, resolveDir: root}, bundle: true, write: false, format: 'iife', nodePaths: [modules], define: {'process.env.NODE_ENV': '"production"'}})).outputFiles[0].text;
let origin;
// What the gate answers for the push choices (`/__harness/api/push`), when a test sets it.
const gatePush = {value: null};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    if (url.pathname === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--dsw-alias-label-primary:#202124;--dsw-alias-bg-base:#fff;--dsw-alias-label-secondary:#6b7280;--dsw-alias-border-l2:#ddd;--dsw-alias-bg-layer-1:#f8f9fa}body{margin:0}#root{height:70vh}</style><div id="root"></div><div id="actions"></div><div id="dock"></div><div id="menu"></div><textarea id="composer" aria-label="Composer"></textarea><script src="/client.js"></script>'); return; }
    if (url.pathname === '/client.js') { res.setHeader('content-type', 'text/javascript'); res.end(bundle); return; }
    const route = routes.get(url.pathname);
    if (route) { const bytes = []; for await (const chunk of req) bytes.push(chunk); const response = await route.fetch(new Request(url, {method: req.method, headers: req.headers, body: req.method === 'POST' ? Buffer.concat(bytes) : undefined})); res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(await response.text()); return; }
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/__harness/api/push' && gatePush.value) { res.end(JSON.stringify(gatePush.value)); return; }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__harness/api/')) res.end(JSON.stringify({attention: [], tasks: [], items: []}));
    else { res.statusCode = 404; res.end('{}'); }
  } catch (error) { res.statusCode = 500; res.end(JSON.stringify({error: error.message})); }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox']});
const errors = [];
const device = async (viewport = {width: 1280, height: 900}) => { const context = await browser.newContext({viewport, acceptDownloads: true}); const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message)); return page; };
const until = async (read, want, what) => { const end = Date.now() + 8000; let last; while (Date.now() < end) { last = await read(); if (want(last)) return last; await new Promise((done) => setTimeout(done, 50)); } assert.fail(`${what}: ${JSON.stringify(last)}`); };
const shot = async (page, name) => { if (process.env.CHATS_SCREENSHOTS) await page.screenshot({path: join(process.env.CHATS_SCREENSHOTS, name), fullPage: true}); };

try {
  await test('an answer is bookmarked under it, listed on Today, found with bookmark: and opened again', async () => {
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('bookmarks');
    await list.getByText(/^No bookmark yet\./).waitFor();
    const first = page.locator('[data-answer=m1]').getByTestId('bookmark-answer'), second = page.locator('[data-answer=m2]').getByTestId('bookmark-answer');
    assert.equal(await first.getAttribute('aria-pressed'), 'false');
    await page.locator('[data-answer=m1]').getByRole('button', {name: 'Bookmark this answer', exact: true}).click();
    await page.locator('[data-answer=m1]').getByRole('button', {name: 'Remove the bookmark', exact: true}).waitFor();
    assert.equal(await second.getAttribute('aria-pressed'), 'false', 'only the answer that was marked is marked');
    // Today lists it at once, with the first words of the answer and the title of its chat.
    const rows = list.getByTestId('bookmark-row');
    await rows.filter({hasText: 'The walrus report is in **docs/report.md**, second section.'}).filter({hasText: 'Existing investigation'}).waitFor();
    await second.click(); await until(() => rows.count(), (count) => count === 2, 'two bookmarks');
    assert.match(await rows.first().textContent(), /^A zebra note <img/, 'the latest bookmark is first, and its text is text');
    assert.deepEqual((await stored()).marks.bookmarks.map((item) => `${item.sessionId}/${item.messageId}`), ['session-one/m1', 'session-one/m2']);
    await shot(page, 'bookmarks.png');
    // Cmd+K: "bookmark:" lists them, words after it narrow the list, Enter opens the chat at the answer.
    await page.evaluate(() => window.__vertexPalette.open());
    const search = page.getByRole('dialog', {name: 'Search everything'}), box = search.getByRole('textbox');
    await box.fill('bookmark:');
    await until(() => search.getByRole('option').allTextContents(), (texts) => texts.length === 2 && texts.every((text) => text.startsWith('Bookmark')), 'both bookmarks, and nothing else');
    assert.equal(await search.getByTestId('palette-chats').count(), 0, 'no search of the chats runs for bookmark:');
    await shot(page, 'bookmark-search.png');
    await box.fill('bookmark: nothing-like-this');
    await search.getByText('No bookmark holds these words.', {exact: true}).waitFor();
    await box.fill('bookmark: walrus');
    await until(() => search.getByRole('option').allTextContents(), (texts) => texts.length === 1 && /The walrus report/.test(texts[0]) && /Existing investigation$/.test(texts[0]), 'the one bookmark with this word');
    await box.press('Enter');
    await page.waitForFunction(() => window.openedSession === 'session-one');
    // The answer is brought into view by its own button, which is outlined for a moment.
    await page.waitForFunction(() => document.querySelector('[data-vx-bookmark="session-one/m1"]').style.outline.includes('solid'));
    assert.equal(await page.evaluate(() => window.pwned), undefined, 'the text of an answer never runs');
    // The same from Today, and a bookmark is removed from either place.
    await page.evaluate(() => { window.openedSession = null; });
    await rows.filter({hasText: 'A zebra note'}).getByRole('button', {name: 'Open the bookmark in Existing investigation', exact: true}).click();
    await page.waitForFunction(() => window.openedSession === 'session-one');
    await rows.filter({hasText: 'A zebra note'}).getByRole('button', {name: 'Remove the bookmark in Existing investigation', exact: true}).click();
    await until(() => rows.count(), (count) => count === 1, 'one bookmark left');
    await until(() => second.getAttribute('aria-pressed'), (pressed) => pressed === 'false', 'the button under the answer follows');
    await first.click(); await list.getByText(/^No bookmark yet\./).waitFor();
    assert.equal((await stored()).marks.bookmarks, undefined);
    await page.evaluate(() => window.__vertexPalette.open());
    await page.getByRole('dialog', {name: 'Search everything'}).getByRole('textbox').fill('bookmark:');
    await page.getByText('No bookmark yet. The bookmark button is under each answer of a chat.', {exact: true}).waitFor();
    await page.context().close();
  });

  await test('what is typed and not sent comes back on another device, follows the newer text, and goes when it is sent', async () => {
    const serverDraft = async () => (await stored()).drafts?.['session-one']?.text;
    const laptop = await device(), phone = await device({width: 390, height: 800});
    await laptop.goto(origin);
    const onLaptop = laptop.getByLabel('Composer', {exact: true}), onPhone = phone.getByLabel('Composer', {exact: true});
    await laptop.getByTestId('bookmarks').waitFor();
    assert.equal(await serverDraft(), undefined);
    await onLaptop.pressSequentially('Compare the two quotes');
    await until(serverDraft, (text) => text === 'Compare the two quotes', 'the draft reaches the server after a pause in the typing');
    assert.equal(await laptop.getByTestId('draft-note').count(), 0, 'nothing is said on the device that typed it');
    // The phone never saw this chat: the draft is in its composer, and it says where it comes from.
    await phone.goto(origin);
    await until(() => onPhone.inputValue(), (text) => text === 'Compare the two quotes', 'the draft on the phone');
    await phone.getByTestId('draft-note').filter({hasText: 'This draft comes from another of your devices.'}).waitFor();
    await phone.getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await phone.getByTestId('chat-row').filter({hasText: 'Existing investigation'}).filter({hasText: 'Draft not sent'}).waitFor();
    assert(await phone.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(phone, 'draft-phone.png');
    // Typed on, on the phone: the note goes, and the laptop gets the longer text when it comes back to the chat.
    await onPhone.pressSequentially(', then choose');
    await until(() => phone.getByTestId('draft-note').count(), (count) => count === 0, 'the note goes once the person types');
    await until(serverDraft, (text) => text === 'Compare the two quotes, then choose', 'the longer draft on the server');
    await laptop.reload();
    await until(() => onLaptop.inputValue(), (text) => text === 'Compare the two quotes, then choose', 'the laptop follows the newer text');
    // A change made here is never replaced: the laptop edits while the phone's page still holds the old text.
    await onLaptop.fill('Compare the three quotes');
    await until(serverDraft, (text) => text === 'Compare the three quotes', 'the laptop edit on the server');
    await phone.evaluate(() => { const area = document.getElementById('composer'); area.value += ' (typed without network)'; localStorage.setItem('dsh.fake.session-one', area.value); });
    await phone.reload();
    await until(serverDraft, (text) => text === 'Compare the two quotes, then choose (typed without network)', 'what was typed on the phone since is kept and sent');
    assert.equal(await onPhone.inputValue(), 'Compare the two quotes, then choose (typed without network)');
    // Sent from the phone: the composer is empty, the server is told at once, and the laptop drops its copy.
    await onPhone.fill('');
    await until(serverDraft, (text) => text === '', 'the server knows the draft was sent');
    await laptop.reload();
    await until(() => onLaptop.inputValue(), (text) => text === '', 'the laptop no longer offers a message that was sent');
    await laptop.getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await laptop.getByTestId('chat-row').filter({hasText: 'Existing investigation'}).waitFor();
    assert.equal(await laptop.getByTestId('chat-row').filter({hasText: 'Draft not sent'}).count(), 0);
    // A draft of another chat stays with that chat.
    await laptop.goto(`${origin}/?chat=session-three`);
    await laptop.getByTestId('bookmarks').waitFor();
    assert.equal(await onLaptop.inputValue(), '');
    await onLaptop.fill('Only for the third chat');
    await until(async () => (await stored()).drafts?.['session-three']?.text, (text) => text === 'Only for the third chat', 'the draft of the third chat');
    assert.equal(await serverDraft(), '');
    // Leaving the page before the pause is over still sends what was typed.
    await onLaptop.pressSequentially(', in a hurry');
    await laptop.goto('about:blank');
    await until(async () => (await stored()).drafts?.['session-three']?.text, (text) => text === 'Only for the third chat, in a hurry', 'the draft sent on leaving');
    await laptop.context().close(); await phone.context().close();
  });

  await test('several chats are selected in the list, tagged together and archived together after a confirmation', async () => {
    const page = await device();
    await page.goto(origin);
    const marks = page.getByTestId('chat-marks'), rows = marks.getByTestId('chat-row'), bulk = page.getByTestId('chat-bulk');
    await marks.getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await until(() => rows.count(), (count) => count === 4, 'four chats');
    assert.equal(await bulk.count(), 0, 'no bar without a selection');
    await page.getByRole('checkbox', {name: 'Select Existing investigation', exact: true}).check();
    assert.equal(await page.getByTestId('chat-bulk-count').textContent(), '1 chat selected');
    await page.getByRole('checkbox', {name: 'Select Second chat', exact: true}).check();
    assert.equal(await page.getByTestId('chat-bulk-count').textContent(), '2 chats selected');
    // One tag for both.
    await bulk.getByRole('button', {name: 'Tag', exact: true}).click();
    await bulk.getByRole('button', {name: 'Add to 2 chats', exact: true}).click();
    await marks.getByRole('alert').filter({hasText: 'Type one tag.'}).waitFor();
    await page.getByLabel('One tag for the selected chats').fill('<b>');
    await bulk.getByRole('button', {name: 'Add to 2 chats', exact: true}).click();
    await marks.getByRole('alert').filter({hasText: 'A tag is made of letters, digits, dashes and underscores.'}).waitFor();
    await page.getByLabel('One tag for the selected chats').fill('#Batch');
    await bulk.getByRole('button', {name: 'Add to 2 chats', exact: true}).click();
    await page.getByTestId('chat-bulk-done').filter({hasText: '2 chats tagged #batch.'}).waitFor();
    assert.equal(await bulk.count(), 0, 'the selection is over once the action is done');
    assert.deepEqual((await stored()).marks.tags, {'session-one': ['batch'], 'session-two': ['batch']});
    await rows.filter({hasText: 'Existing investigation'}).getByRole('button', {name: '#batch', exact: true}).waitFor();
    // The same tag taken off one of them.
    await page.getByRole('checkbox', {name: 'Select Second chat', exact: true}).check();
    await bulk.getByRole('button', {name: 'Tag', exact: true}).click();
    await page.getByLabel('One tag for the selected chats').fill('batch');
    await bulk.getByRole('button', {name: 'Remove from 1 chat', exact: true}).click();
    await page.getByTestId('chat-bulk-done').filter({hasText: '1 chat no longer tagged #batch.'}).waitFor();
    assert.deepEqual((await stored()).marks.tags, {'session-one': ['batch']});
    // Archive: all four, one of which runs and one of which will refuse.
    await page.getByRole('checkbox', {name: 'Select Third chat', exact: true}).check();
    await bulk.getByRole('button', {name: 'Select all 4', exact: true}).click();
    assert.equal(await page.getByTestId('chat-bulk-count').textContent(), '4 chats selected');
    await bulk.getByRole('button', {name: 'Archive', exact: true}).click();
    const confirm = page.getByTestId('chat-bulk-confirm');
    assert.match(await confirm.textContent(), /^Archive 4 chats\? They leave your lists and nothing is erased: Undo brings them back, and so does the sidebar later \(filter archived sessions\)\. 1 is running and will be stopped\./);
    await shot(page, 'bulk-confirm.png');
    assert.deepEqual(archiveCalls, [], 'nothing is archived before the confirmation');
    await confirm.getByRole('button', {name: 'Cancel', exact: true}).click();
    assert.equal(await confirm.count(), 0); assert.deepEqual(archiveCalls, []);
    assert.equal(await page.getByTestId('chat-bulk-count').textContent(), '4 chats selected', 'a cancelled archive keeps the selection');
    await bulk.getByRole('button', {name: 'Archive', exact: true}).click();
    await confirm.getByRole('button', {name: 'Archive 4 chats', exact: true}).click();
    await page.getByTestId('chat-bulk-done').filter({hasText: '3 chats archived. 1 chat left as it was: Stuck chat (Its log is busy).'}).waitFor();
    assert.deepEqual([...archived].sort(), ['session-one', 'session-three', 'session-two']);
    assert.deepEqual(archiveCalls.map(([id, options]) => [id, options.stopActivity]), [['session-one', true], ['session-two', true], ['session-three', true], ['session-stuck', true]]);
    // The chat that was not archived is the one still listed, and still selected.
    await until(() => rows.allTextContents(), (texts) => texts.length === 1 && texts[0].startsWith('Stuck chat'), 'only the chat that stayed');
    assert.equal(await page.getByTestId('chat-bulk-count').textContent(), '1 chat selected');
    assert(await page.getByRole('checkbox', {name: 'Select Stuck chat', exact: true}).isChecked());
    await shot(page, 'bulk-done.png');
    // Undo brings the three back, with the tag one of them had.
    await page.getByTestId('chat-bulk-done').getByRole('button', {name: 'Undo', exact: true}).click();
    await page.getByTestId('chat-bulk-done').filter({hasText: '3 chats restored.'}).waitFor();
    await until(() => rows.count(), (count) => count === 4, 'four chats again');
    assert.equal(archived.size, 0);
    await rows.filter({hasText: 'Existing investigation'}).getByRole('button', {name: '#batch', exact: true}).waitFor();
    // A chat hidden by a tag filter is not part of the selection.
    await bulk.getByRole('button', {name: 'Select all 4', exact: true}).click();
    await page.getByRole('group', {name: 'Filter by tag'}).getByRole('button', {name: '#batch 1', exact: true}).click();
    assert.equal(await page.getByTestId('chat-bulk-count').textContent(), '1 chat selected');
    await bulk.getByRole('button', {name: 'Clear selection', exact: true}).click();
    assert.equal(await bulk.count(), 0);
    await page.setViewportSize({width: 390, height: 800});
    await page.getByRole('checkbox', {name: 'Select Existing investigation', exact: true}).check();
    await bulk.getByRole('button', {name: 'Archive', exact: true}).click();
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(page, 'bulk-phone.png');
    await page.context().close();
  });

  await test('a bookmark takes a note, edited in place, found with bookmark:, and all bookmarks download as one Markdown file', async () => {
    const page = await device();
    await page.goto(origin);
    const list = page.getByTestId('bookmarks'), rows = list.getByTestId('bookmark-row');
    await list.getByText(/^No bookmark yet\./).waitFor();
    assert.equal(await page.getByTestId('bookmarks-download').count(), 0, 'nothing to download without a bookmark');
    await page.locator('[data-answer=m1]').getByTestId('bookmark-answer').click();
    await page.locator('[data-answer=m2]').getByTestId('bookmark-answer').click();
    await until(() => rows.count(), (count) => count === 2, 'two bookmarks');
    const walrus = rows.filter({hasText: 'The walrus report'});
    // A note is typed in the row itself. Escape leaves it as it was.
    await walrus.getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).click();
    const field = page.getByLabel('Note on the bookmark in Existing investigation', {exact: true});
    assert(await field.evaluate((node) => node === document.activeElement), 'the field is ready to type in');
    await field.fill('Thrown away'); await field.press('Escape');
    assert.equal(await page.getByTestId('bookmark-note-form').count(), 0);
    assert.equal(await page.getByTestId('bookmark-note').count(), 0);
    await walrus.getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).click();
    await field.fill('For the Friday review <b>bold</b>'); await field.press('Enter');
    await walrus.getByTestId('bookmark-note').filter({hasText: 'Note: For the Friday review <b>bold</b>'}).waitFor();
    assert.equal(await walrus.locator('b').count(), 0, 'a note is text');
    assert.deepEqual((await stored()).marks.bookmarks.map((item) => [item.messageId, item.note]), [['m1', 'For the Friday review <b>bold</b>'], ['m2', undefined]]);
    // Edited in place: the field holds the note as it is.
    await walrus.getByRole('button', {name: 'Edit the note of the bookmark in Existing investigation', exact: true}).click();
    assert.equal(await field.inputValue(), 'For the Friday review <b>bold</b>');
    assert.equal(await field.getAttribute('maxlength'), '280');
    await field.fill('Quote this to Grace'); await walrus.getByRole('button', {name: 'Save note', exact: true}).click();
    await walrus.getByTestId('bookmark-note').filter({hasText: 'Note: Quote this to Grace'}).waitFor();
    await shot(page, 'bookmark-note.png');
    // Cmd+K: the words of a note find its bookmark, and the row shows the note.
    await page.evaluate(() => window.__vertexPalette.open());
    const search = page.getByRole('dialog', {name: 'Search everything'}), box = search.getByRole('textbox');
    await box.fill('bookmark: grace');
    await until(() => search.getByRole('option').allTextContents(), (texts) => texts.length === 1 && /The walrus report/.test(texts[0]) && /Quote this to Grace · Existing investigation$/.test(texts[0]), 'the bookmark found by its note');
    await box.fill('bookmark: friday');
    await search.getByText('No bookmark holds these words.', {exact: true}).waitFor();
    await page.keyboard.press('Escape');
    // One file with both, the latest first: chat title, dates, the note and the whole answer.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('bookmarks-download').click()]);
    assert.match(download.suggestedFilename(), /^bookmarks-\d{4}-\d\d-\d\d\.md$/);
    const file = await readFile(await download.path(), 'utf8');
    assert.match(file, /^# Bookmarks\n\n- Saved: \d{4}-\d\d-\d\d \d\d:\d\d UTC\n- 2 answers kept\n\n## Existing investigation\n\n- Bookmarked: [^\n]+ UTC\n- Answered: 2026-11-05 00:00 UTC\n\nA zebra note <img src=x onerror="window\.pwned=1"> with markup\.\n\n---\n\n## Existing investigation\n\n- Bookmarked: [^\n]+ UTC\n- Answered: 2026-11-04 00:00 UTC\n- Note: Quote this to Grace\n\nThe walrus report is in \*\*docs\/report\.md\*\*, second section\.\n$/);
    await list.getByRole('status').filter({hasText: /^Saved as bookmarks-.*\.md\.$/}).waitFor();
    // An empty note takes it away.
    await walrus.getByRole('button', {name: 'Edit the note of the bookmark in Existing investigation', exact: true}).click();
    await field.fill('  '); await field.press('Enter');
    await walrus.getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).waitFor();
    assert.equal(await page.getByTestId('bookmark-note').count(), 0);
    assert.equal((await stored()).marks.bookmarks[0].note, undefined);
    await page.setViewportSize({width: 390, height: 800});
    await walrus.getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).click();
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(page, 'bookmark-note-phone.png');
    await page.context().close();
  });

  await test('a reminder is set on a chat for a time on the person\'s clock, listed on Today, told when due, moved to later and ended', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(origin);
    // The page reads what waits a few seconds after it opens, then every 15 s: the first reading, with no reminder due.
    const polled = page.waitForResponse((response) => response.url().includes('/api/workbench/pending'));
    await page.clock.fastForward(4000); await polled;
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row'), dialog = page.getByRole('dialog', {name: 'Remind me of this chat'});
    await list.getByText(/^No reminder\./).waitFor();
    // From a chat of Today: tomorrow morning, with a note.
    await page.getByTestId('chat-marks').getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    await dialog.getByText('Third chat', {exact: true}).waitFor();
    assert(await dialog.getByRole('button', {name: 'In an hour', exact: true}).evaluate((node) => node === document.activeElement), 'the first choice has the focus');
    await shot(page, 'remind-dialog.png');
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(), 0, 'Escape closes it, and nothing is set');
    assert.equal((await stored()).reminders, undefined);
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    await dialog.getByLabel('Note for the reminder').fill('Ask for the <b>numbers</b>');
    const before = Date.now();
    await dialog.getByRole('button', {name: 'Tomorrow morning', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^You will be reminded on .+\. Today lists your reminders\.$/}).waitFor();
    assert.equal(await dialog.count(), 0);
    const first = (await stored()).reminders[0];
    // 09:00 of the next day in Tokyo, whatever the clock of the server.
    assert([dueFor('tomorrow', {now: before, zone}), dueFor('tomorrow', {now: Date.now(), zone})].includes(first.dueAt), first.dueAt);
    assert.deepEqual([first.sessionId, first.note, wallClock(Date.parse(first.dueAt), zone).hour], ['session-three', 'Ask for the <b>numbers</b>', 9]);
    const third = rows.filter({hasText: 'Third chat'});
    await third.filter({hasText: 'Note: Ask for the <b>numbers</b>'}).waitFor();
    assert.equal(await third.getAttribute('data-due'), 'false');
    assert.equal(await third.locator('b').count(), 0, 'a note is text');
    assert.match(await third.textContent(), /09:00/, 'the time is shown on the clock of this device');
    // From Cmd+K, for the open chat: a time the person chooses.
    await page.evaluate(() => { window.__vxSession = 'session-one'; window.__vertexPalette.open(); });
    const box = page.getByRole('dialog', {name: 'Search everything'}).getByRole('textbox');
    await box.fill('remind me'); await box.press('Enter');
    await dialog.waitFor();
    await dialog.getByRole('button', {name: 'At this time', exact: true}).click();
    await dialog.getByRole('alert').filter({hasText: 'Choose a date and a time.'}).waitFor();
    const field = dialog.getByLabel('Date and time of the reminder');
    await field.fill('2020-01-01T10:00');
    await dialog.getByRole('button', {name: 'At this time', exact: true}).click();
    await dialog.getByRole('alert').filter({hasText: 'Choose a time that is still to come.'}).waitFor();
    const today = wallClock(Date.now(), zone), chosen = new Date(instantOf({year: today.year, month: today.month, day: today.day + 3, hour: 14, minute: 30}, zone));
    const local = wallClock(chosen.getTime(), zone), two = (n) => String(n).padStart(2, '0');
    await field.fill(`${local.year}-${two(local.month)}-${two(local.day)}T14:30`);
    await dialog.getByRole('button', {name: 'At this time', exact: true}).click();
    await until(() => rows.count(), (count) => count === 2, 'two reminders');
    assert.equal((await stored()).reminders.find((item) => item.sessionId === 'session-one').dueAt, chosen.toISOString(), '14:30 in Tokyo, as typed');
    assert.deepEqual((await rows.allTextContents()).map((text) => text.slice(0, 10)), ['Third chat', 'Existing i'], 'the next one first');
    assert.equal(await list.getByTestId('reminders-due').count(), 0);
    await shot(page, 'reminders.png');
    // The time of the first one comes: Today shows it as due, on top, and the page says so.
    await act({action: 'reminder.later', id: first.id, when: 'at', at: new Date(Date.now() - 20_000).toISOString()});
    await page.clock.fastForward(61_000);
    await page.getByRole('status').filter({hasText: 'Reminder: Third chat. Ask for the <b>numbers</b>'}).waitFor();
    await until(() => third.getAttribute('data-due'), (due) => due === 'true', 'the reminder is due');
    assert.equal(await list.getByTestId('reminders-due').textContent(), '1 due');
    assert.match(await third.textContent(), /^Third chatDue /);
    await shot(page, 'reminder-due.png');
    await third.getByRole('button', {name: 'Open Third chat', exact: true}).click();
    await page.waitForFunction(() => window.openedSession === 'session-three');
    assert.equal(await rows.count(), 2, 'opening the chat does not end the reminder');
    // Later: in an hour. It is no longer due, and keeps its note.
    await third.getByRole('button', {name: 'Remind me of Third chat later', exact: true}).click();
    const asked = Date.now();
    await page.getByTestId('reminder-later').getByRole('button', {name: 'In an hour', exact: true}).click();
    await until(() => third.getAttribute('data-due'), (due) => due === 'false', 'the reminder is moved');
    const moved = (await stored()).reminders.find((item) => item.id === first.id);
    assert(Math.abs(Date.parse(moved.dueAt) - asked - 3600_000) < 15_000, moved.dueAt);
    assert.equal(moved.note, 'Ask for the <b>numbers</b>');
    assert.equal(await page.getByTestId('reminder-later').count(), 0);
    // Done ends one; the other stays.
    await rows.filter({hasText: 'Existing investigation'}).getByRole('button', {name: 'Reminder of Existing investigation is done', exact: true}).click();
    await until(() => rows.count(), (count) => count === 1, 'one reminder left');
    assert.deepEqual((await stored()).reminders.map((item) => item.sessionId), ['session-three']);
    // From the menu of a chat in the sidebar: the menu closes, the same window opens.
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => window.menuOpen), false);
    await dialog.getByRole('button', {name: 'Next week', exact: true}).click();
    const second = rows.filter({hasText: 'Second chat'});
    await second.waitFor();
    const monday = wallClock(Date.parse((await stored()).reminders.find((item) => item.sessionId === 'session-two').dueAt), zone);
    assert.deepEqual([monday.weekday, monday.hour, monday.minute], [1, 9, 0], 'next week is Monday 09:00 on the clock of the person');
    await second.getByRole('button', {name: 'Reminder of Second chat is done', exact: true}).click();
    await until(() => rows.count(), (count) => count === 1, 'one reminder left again');
    await page.setViewportSize({width: 390, height: 800});
    await third.getByRole('button', {name: 'Remind me of Third chat later', exact: true}).click();
    await page.getByTestId('reminder-later').getByRole('button', {name: 'Another time', exact: true}).click();
    await dialog.waitFor();
    // The chat has a reminder already: the window says so, and offers its note again.
    await dialog.getByTestId('remind-prior').filter({hasText: /^It has a reminder on .+\. A new time moves it\.$/}).waitFor();
    assert.equal(await dialog.getByLabel('Note for the reminder').inputValue(), 'Ask for the <b>numbers</b>');
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth && document.querySelector('[data-testid=remind-dialog]').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(page, 'remind-phone.png');
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    await third.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal((await stored()).reminders, undefined);
    await context.close();
  });

  await test('a reminder repeats every day: Today says so, Done moves it to its next time, Stop repeating keeps its next time only', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row'), dialog = page.getByRole('dialog', {name: 'Remind me of this chat'});
    await list.getByText(/^No reminder\./).waitFor();
    await page.getByTestId('chat-marks').getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    const how = dialog.getByLabel('How often to be reminded');
    assert.equal(await how.inputValue(), '', 'once, unless the person says otherwise');
    assert.deepEqual(await how.locator('option').allTextContents(), ['Once', 'Every day', 'Every week day (Monday to Friday)', 'Every week']);
    await how.selectOption('day');
    await shot(page, 'remind-repeat.png');
    await dialog.getByRole('button', {name: 'Tomorrow morning', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^You will be reminded on .+, then every day at 09:00\. Today lists your reminders\.$/}).waitFor();
    const third = rows.filter({hasText: 'Third chat'});
    // The row says in words when it comes next, on the clocks of the series (Tokyo, those of this device: no zone is named).
    await third.filter({hasText: /09:00.* · then every day at 09:00/}).waitFor();
    assert.doesNotMatch(await third.textContent(), /time\)/);
    const first = (await stored()).reminders[0];
    assert.deepEqual([first.repeat, first.zone, first.anchor, wallClock(Date.parse(first.dueAt), zone).hour], ['day', zone, first.dueAt, 9]);
    // Its time comes (moved there as "Later" would): due, and still said to repeat.
    await act({action: 'reminder.later', id: first.id, when: 'at', at: new Date(Date.now() - 20_000).toISOString()});
    await page.reload();
    await until(() => third.getAttribute('data-due'), (due) => due === 'true', 'the reminder is due');
    assert.match(await third.textContent(), /^Third chatDue .* · then every day at 09:00/);
    await shot(page, 'reminder-repeat-due.png');
    // Done: it is not gone, it waits for 09:00 of a next day in Tokyo.
    await third.getByRole('button', {name: 'Reminder of Third chat is done for this time', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^Done for this time\. Next: .+\.$/}).waitFor();
    await until(() => third.getAttribute('data-due'), (due) => due === 'false', 'the reminder moved to its next time');
    const next = (await stored()).reminders[0];
    assert.deepEqual([next.id, next.repeat, wallClock(Date.parse(next.dueAt), zone).hour, wallClock(Date.parse(next.dueAt), zone).minute], [first.id, 'day', 9, 0]);
    // Never before the first time of the series ("tomorrow morning", which is up to 33 hours away when this runs after midnight in Tokyo).
    assert(Date.parse(next.dueAt) > Date.now() && Date.parse(next.dueAt) >= Date.parse(first.dueAt) && Date.parse(next.dueAt) - Date.now() <= 34 * 3600_000, next.dueAt);
    assert.equal(await list.getByTestId('reminders-due').count(), 0);
    // Set again from Today: the window offers how it repeats now; "Every week" takes its place.
    await third.getByRole('button', {name: 'Remind me of Third chat later', exact: true}).click();
    await page.getByTestId('reminder-later').getByRole('button', {name: 'Another time', exact: true}).click();
    assert.equal(await how.inputValue(), 'day');
    await dialog.getByTestId('remind-prior').filter({hasText: /^It has a reminder on .+, then every day at 09:00\. A new time moves it\.$/}).waitFor();
    await how.selectOption('week');
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    const weekday = (ms, tz) => new Intl.DateTimeFormat('en-US', {timeZone: tz, weekday: 'long'}).format(ms), clockAt = (ms, tz) => { const shown = wallClock(ms, tz); return `${String(shown.hour).padStart(2, '0')}:${String(shown.minute).padStart(2, '0')}`; };
    const inAnHour = Date.parse((await until(async () => (await stored()).reminders[0], (held) => held.repeat === 'week', 'the reminder repeats every week')).dueAt);
    await third.filter({hasText: `· then every ${weekday(inAnHour, zone)} at ${clockAt(inAnHour, zone)}`}).waitFor();
    assert.equal((await stored()).reminders[0].repeat, 'week');
    // Set from a device in Paris: the series follows the clocks of Paris, and this device (Tokyo) is told so in the row and in the window.
    const paris = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'week'})).reminder;
    const words = `then every ${weekday(Date.parse(paris.dueAt), 'Europe/Paris')} at 09:00 (Europe/Paris time)`;
    await page.reload();
    await third.filter({hasText: `· ${words}`}).waitFor();
    await shot(page, 'reminder-repeat-zone.png');
    await third.getByRole('button', {name: 'Remind me of Third chat later', exact: true}).click();
    await page.getByTestId('reminder-later').getByRole('button', {name: 'Another time', exact: true}).click();
    assert.equal(await dialog.getByTestId('remind-prior').textContent(), `It has a reminder on ${await page.evaluate((value) => new Date(value).toLocaleString(undefined, {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}), paris.dueAt)}, ${words}. A new time moves it.`);
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    // Stop repeating keeps it for its next time, as a reminder told once: the page says so, and the row no longer says "every".
    const weekly = (await stored()).reminders[0];
    assert.equal(await third.getByRole('button', {name: 'Stop repeating the reminder of Third chat', exact: true}).getAttribute('title'), 'Keeps this reminder for its next time only: it does not come back after it');
    await third.getByRole('button', {name: 'Stop repeating the reminder of Third chat', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^It no longer repeats\. You will be reminded once more, on .+\.$/}).waitFor();
    await until(() => third.textContent(), (text) => !/every/.test(text), 'the row no longer says it repeats');
    assert.equal(await rows.count(), 1, 'the reminder is still there');
    assert.equal(await list.getByRole('button', {name: /^Stop repeating/}).count(), 0);
    assert.deepEqual((await stored()).reminders, [{id: weekly.id, sessionId: weekly.sessionId, dueAt: weekly.dueAt, createdAt: weekly.createdAt}]);
    await shot(page, 'reminder-stopped.png');
    await third.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal((await stored()).reminders, undefined);
    // A reminder that does not repeat has no such button.
    await page.getByTestId('chat-marks').getByRole('button', {name: 'Show recent chats', exact: true}).click();
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await third.waitFor();
    assert.equal(await list.getByRole('button', {name: /^Stop repeating/}).count(), 0);
    assert.doesNotMatch(await third.textContent(), /every/);
    await third.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByText(/^No reminder\./).waitFor();
    await context.close();
  });

  await test('Stop repeating on a reminder that is due, and a series stopped from another device: the page says what is so, without a reload', async () => {
    const zone = 'Europe/Paris';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    // A daily reminder that is due (its time was a moment ago).
    const set = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'at', at: new Date(Date.now() - 20_000).toISOString(), zone, repeat: 'day'})).reminder;
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row'), third = rows.filter({hasText: 'Third chat'});
    await until(() => third.getAttribute('data-due'), (due) => due === 'true', 'the reminder is due');
    assert.match(await third.textContent(), / · then every day at \d\d:\d\d/);
    await third.getByRole('button', {name: 'Stop repeating the reminder of Third chat', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^It no longer repeats\. It stays due until you mark it as done\.$/}).waitFor();
    await until(() => third.textContent(), (text) => !/every/.test(text), 'the row no longer says it repeats');
    assert.deepEqual([await rows.count(), await third.getAttribute('data-due'), await list.getByRole('button', {name: /^Stop repeating/}).count()], [1, 'true', 0]);
    assert.deepEqual((await stored()).reminders.map((item) => [item.id, item.repeat, Date.parse(item.dueAt) <= Date.now()]), [[set.id, undefined, true]]);
    // Done ends it now: it does not come back tomorrow.
    await third.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal((await stored()).reminders, undefined);

    // A daily reminder to come, on this page. Another device stops it: this page still shows the series (it reads the list each minute).
    const next = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow', zone, repeat: 'day'})).reminder;
    await page.reload();
    await third.filter({hasText: '· then every day at 09:00'}).waitFor();
    await act({action: 'reminder.stop', id: next.id});
    // Done "for this time" would end the last time it is kept for: it is refused in words, and the row shows what is so.
    await third.getByRole('button', {name: 'Reminder of Third chat is done for this time', exact: true}).click();
    await list.getByTestId('refusal').filter({hasText: 'That reminder no longer repeats: it is kept for one last time. Mark it as done again to end it.'}).waitFor();
    await until(() => third.textContent(), (text) => !/every/.test(text), 'the row no longer says it repeats');
    assert.deepEqual([await rows.count(), await list.getByRole('button', {name: /^Stop repeating/}).count()], [1, 0]);
    assert.deepEqual((await stored()).reminders.map((item) => [item.id, item.dueAt, item.repeat]), [[next.id, next.dueAt, undefined]]);
    // Done again, on what the row now says, ends it, and the message goes.
    await third.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal(await list.getByTestId('refusal').count(), 0);

    // Stop repeating on a row of a series that another device already stopped: said in words, nothing is lost.
    const again = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow', zone, repeat: 'week'})).reminder;
    await page.reload();
    await third.filter({hasText: /· then every \w+day at 09:00/}).waitFor();
    await act({action: 'reminder.stop', id: again.id});
    await third.getByRole('button', {name: 'Stop repeating the reminder of Third chat', exact: true}).click();
    await list.getByTestId('refusal').filter({hasText: 'That reminder does not repeat. Mark it as done to end it.'}).waitFor();
    await until(() => third.textContent(), (text) => !/every/.test(text), 'the row no longer says it repeats');
    assert.deepEqual((await stored()).reminders.map((item) => [item.id, item.dueAt, item.repeat]), [[again.id, again.dueAt, undefined]]);
    // Ended on the other device: Done here says it is no longer there, and the row goes.
    await act({action: 'reminder.done', id: again.id});
    await third.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByTestId('refusal').filter({hasText: 'That reminder is no longer there.'}).waitFor();
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal((await stored()).reminders, undefined);
    await context.close();
  });

  await test('the window of a reminder shows what the chat holds now, also when another device set it since this page read the list', async () => {
    const zone = 'Europe/Paris';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row'), dialog = page.getByRole('dialog', {name: 'Remind me of this chat'});
    await list.getByText(/^No reminder\./).waitFor();
    // Another device sets a daily reminder with a note on the second chat. This page read the list before, and reads it again only each minute.
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'tomorrow', zone, repeat: 'day', note: 'Stand-up'});
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    const how = dialog.getByLabel('How often to be reminded');
    await until(() => how.inputValue(), (value) => value === 'day', 'the window says the reminder repeats every day');
    await dialog.getByTestId('remind-prior').waitFor();
    assert.equal(await dialog.getByLabel('Note for the reminder').inputValue(), 'Stand-up');
    assert.equal(await page.getByTestId('remind-dialog').count(), 1);
    // So the person can make it a reminder told once, and sees it was.
    await how.selectOption('');
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await until(async () => (await stored()).reminders.map((item) => [item.sessionId, item.repeat, item.note]), (held) => JSON.stringify(held) === JSON.stringify([['session-two', undefined, 'Stand-up']]), 'told once from now on');
    assert.doesNotMatch(await page.getByRole('status').filter({hasText: /^You will be reminded on /}).last().textContent(), /then every/);
    // What the person already wrote in the window is never replaced by a later reading.
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'tomorrow', zone, repeat: 'week', note: 'From the phone'});
    await page.route('**/api/workbench/reminders?*', async (route) => { await new Promise((done) => setTimeout(done, 400)); await route.continue().catch(() => {}); });
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    await dialog.getByLabel('Note for the reminder').fill('Mine');
    await page.waitForResponse((response) => new URL(response.url()).pathname === '/api/workbench/reminders');
    await page.waitForTimeout(150);
    assert.equal(await dialog.getByLabel('Note for the reminder').inputValue(), 'Mine');
    await page.unroute('**/api/workbench/reminders?*');
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    // Ended for good: "Stop repeating" would keep its next time, so it is stopped, then done.
    await act({action: 'reminder.stop', id: (await stored()).reminders[0].id});
    await act({action: 'reminder.done', id: (await stored()).reminders[0].id});
    assert.equal((await stored()).reminders, undefined);
    await context.close();
  });

  await test('the message of a refused action can be closed, goes at the next action that works, and hides neither the empty text nor Download', async () => {
    const page = await device();
    let reads = 0; page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/workbench/state') reads++; });
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const one = (await act({action: 'reminder.set', sessionId: 'session-one', when: 'hour'})).reminder, three = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow'})).reminder;
    // Two bookmarks without a note, whatever the tests before left.
    for (const messageId of ['m1', 'm2']) { await act({action: 'bookmark.remove', sessionId: 'session-one', messageId}); await act({action: 'bookmark.add', sessionId: 'session-one', messageId}); }
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row'), dialog = page.getByRole('dialog', {name: 'Remind me of this chat'});
    await until(() => rows.count(), (count) => count === 2, 'two reminders');
    // Ended in another tab, then Done here: the reason is said, the list shows what is there, and the count beside Today is read again.
    await act({action: 'reminder.done', id: one.id});
    let before = reads;
    await rows.filter({hasText: 'Existing investigation'}).getByRole('button', {name: 'Reminder of Existing investigation is done', exact: true}).click();
    const refused = list.getByTestId('refusal');
    await refused.filter({hasText: 'That reminder is no longer there.'}).waitFor();
    assert.equal(await refused.getAttribute('role'), 'alert');
    await until(() => rows.count(), (count) => count === 1, 'the list was read again');
    await until(() => reads, (count) => count > before, 'the count beside Today was read again');
    // The last one too: the message and the text of an empty list are both there.
    await act({action: 'reminder.done', id: three.id});
    await rows.getByRole('button', {name: 'Reminder of Third chat is done', exact: true}).click();
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal(await refused.count(), 1, 'the message does not stand in for the empty list');
    await shot(page, 'refusal.png');
    await page.getByTestId('chat-marks').getByRole('button', {name: 'Show recent chats', exact: true}).click();
    // Close takes the message away.
    await refused.getByRole('button', {name: 'Close this message', exact: true}).click();
    assert.equal(await refused.count(), 0);
    await list.getByText(/^No reminder\./).waitFor();
    // Refused again, then an action that works (a reminder set from the window): the message goes by itself.
    await page.getByRole('button', {name: 'Remind me of Second chat', exact: true}).click();
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await until(() => rows.count(), (count) => count === 1, 'one reminder');
    await act({action: 'reminder.done', id: (await stored()).reminders[0].id});
    await rows.getByRole('button', {name: 'Reminder of Second chat is done', exact: true}).click();
    await refused.waitFor();
    await page.getByRole('button', {name: 'Remind me of Third chat', exact: true}).click();
    await dialog.getByRole('button', {name: 'In an hour', exact: true}).click();
    await rows.filter({hasText: 'Third chat'}).waitFor();
    await until(() => refused.count(), (count) => count === 0, 'the message went away at the action that worked');
    await act({action: 'reminder.done', id: (await stored()).reminders[0].id});
    // Bookmarks: the same. Two are kept, one is removed elsewhere, then given a note here.
    const marks = page.getByTestId('bookmarks'), kept = marks.getByTestId('bookmark-row'), told = marks.getByTestId('refusal');
    await until(() => kept.count(), (count) => count === 2, 'two bookmarks');
    await act({action: 'bookmark.remove', sessionId: 'session-one', messageId: 'm1'});
    before = reads;
    const field = page.getByLabel('Note on the bookmark in Existing investigation', {exact: true}), save = marks.getByRole('button', {name: 'Save note', exact: true});
    await kept.filter({hasText: 'The walrus report'}).getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).click();
    await field.fill('Too late'); await save.click();
    await told.filter({hasText: 'That bookmark is no longer there.'}).waitFor();
    await until(() => kept.count(), (count) => count === 1, 'the bookmarks were read again');
    await until(() => reads, (count) => count > before, 'the count beside Today was read again after the bookmarks changed');
    assert.equal(await page.getByTestId('bookmarks-download').count(), 1, 'Download stays beside the message');
    // An action that works (the other bookmark gets a note) takes the message away.
    await kept.getByRole('button', {name: 'Add a note to the bookmark in Existing investigation', exact: true}).click();
    await told.waitFor();
    await field.fill('Keep'); await save.click();
    await kept.getByTestId('bookmark-note').waitFor();
    await until(() => told.count(), (count) => count === 0, 'the message went away at the note that was saved');
    // The last bookmark removed elsewhere: the message and the empty text are both there, and Close closes it.
    await act({action: 'bookmark.remove', sessionId: 'session-one', messageId: 'm2'});
    await kept.getByRole('button', {name: 'Edit the note of the bookmark in Existing investigation', exact: true}).click();
    await field.fill('Too late again'); await save.click();
    await told.waitFor();
    await marks.getByText(/^No bookmark yet\./).waitFor();
    await told.getByRole('button', {name: 'Close this message', exact: true}).click();
    assert.equal(await told.count(), 0);
    await marks.getByText(/^No bookmark yet\./).waitFor();
    await page.setViewportSize({width: 390, height: 800});
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await page.context().close();
  });

  await test('quiet for a while holds what an open tab tells: nothing pops up, Today still has it, and the tab learns of the quiet with no reload', async () => {
    const context = await browser.newContext({viewport: {width: 1280, height: 900}});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(origin);
    const polled = page.waitForResponse((response) => response.url().includes('/api/workbench/pending'));
    await page.clock.fastForward(4000); await polled;
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const rows = page.getByTestId('reminders').getByTestId('reminder-row'), popped = (chat) => page.getByRole('status').filter({hasText: `Reminder: ${chat}`});
    const one = (await act({action: 'reminder.set', sessionId: 'session-one', when: 'hour'})).reminder, three = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'hour'})).reminder;
    // She asks for an hour of quiet elsewhere (the inbox page, her phone) while this tab stays open. Then a reminder comes due.
    gatePush.value = {events: {}, quiet: {enabled: false}, quietNow: true, pause: new Date(Date.now() + 3_600_000).toISOString(), pauseMs: 3_600_000, held: 0};
    const asked = page.waitForResponse((response) => response.url().includes('/__harness/api/push'));
    await act({action: 'reminder.later', id: one.id, when: 'at', at: new Date(Date.now() - 20_000).toISOString()});
    await page.clock.fastForward(61_000); await asked;
    // Today has it, as due. Nothing popped up.
    await until(() => rows.filter({hasText: 'Existing investigation'}).getAttribute('data-due'), (due) => due === 'true', 'the reminder is due on Today');
    await page.clock.fastForward(1000);
    assert.equal(await popped('Existing investigation').count(), 0, 'no message pops up while it is quiet');
    // Resume now, elsewhere again: the next thing is told in the tab as before.
    gatePush.value = {events: {}, quiet: {enabled: false}, quietNow: false, pause: null, pauseMs: 0, held: 1};
    await act({action: 'reminder.later', id: three.id, when: 'at', at: new Date(Date.now() - 20_000).toISOString()});
    await page.clock.fastForward(61_000);
    await popped('Third chat').waitFor();
    assert.equal(await popped('Existing investigation').count(), 0, 'what was held is not told late by the tab');
    for (const item of [one, three]) await act({action: 'reminder.done', id: item.id});
    gatePush.value = null;
    await context.close();
  });

  await test('the push choices do not answer (a stalled connection): after a moment the tab tells anyway, as the last choices it read allow', async () => {
    const context = await browser.newContext({viewport: {width: 1280, height: 900}});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(origin);
    const polled = page.waitForResponse((response) => response.url().includes('/api/workbench/pending'));
    await page.clock.fastForward(4000); await polled;
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const popped = (chat) => page.getByRole('status').filter({hasText: `Reminder: ${chat}`});
    const one = (await act({action: 'reminder.set', sessionId: 'session-one', when: 'hour'})).reminder;
    // The request for the choices leaves and no answer ever comes.
    let stalled = 0;
    await page.route('**/__harness/api/push', () => { stalled += 1; });
    await act({action: 'reminder.later', id: one.id, when: 'at', at: new Date(Date.now() - 20_000).toISOString()});
    await page.clock.fastForward(61_000);
    await until(() => stalled, (count) => count > 0, 'the choices are asked for');
    await page.clock.fastForward(1000);
    assert.equal(await popped('Existing investigation').count(), 0, 'it waits a moment for the choices');
    await page.clock.fastForward(8000);
    await popped('Existing investigation').waitFor({timeout: 5000});
    await act({action: 'reminder.done', id: one.id});
    await context.close();
  });

  await test('quiet for a while, then the push choices can not be read: the tab stays quiet for the time that was left, and tells again after it', async () => {
    const context = await browser.newContext({viewport: {width: 1280, height: 900}});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    await page.goto(origin);
    const polled = page.waitForResponse((response) => response.url().includes('/api/workbench/pending'));
    await page.clock.fastForward(4000); await polled;
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const rows = page.getByTestId('reminders').getByTestId('reminder-row'), popped = (chat) => page.getByRole('status').filter({hasText: `Reminder: ${chat}`});
    const set = async (sessionId) => (await act({action: 'reminder.set', sessionId, when: 'hour'})).reminder, due = (item) => act({action: 'reminder.later', id: item.id, when: 'at', at: new Date(Date.now() - 20_000).toISOString()});
    const one = await set('session-one'), three = await set('session-three'), stuck = await set('session-stuck');
    // An hour of quiet, read once by the tab.
    gatePush.value = {events: {}, quiet: {enabled: false}, quietNow: true, pause: new Date(Date.now() + 3_600_000).toISOString(), pauseMs: 3_600_000, held: 0};
    const asked = page.waitForResponse((response) => response.url().includes('/__harness/api/push'));
    await due(one);
    await page.clock.fastForward(61_000); await asked;
    await until(() => rows.filter({hasText: 'Existing investigation'}).getAttribute('data-due'), (value) => value === 'true', 'the first reminder is due on Today');
    assert.equal(await popped('Existing investigation').count(), 0);
    // From now on the choices can not be read (the gate is away for this request).
    let failed = 0;
    await page.route('**/__harness/api/push', (route) => { failed += 1; return route.abort(); });
    await due(three);
    await page.clock.fastForward(61_000);
    await until(() => failed, (count) => count > 0, 'the choices are asked for and the read fails');
    await until(() => rows.filter({hasText: 'Third chat'}).getAttribute('data-due'), (value) => value === 'true', 'the second reminder is due on Today');
    await page.clock.fastForward(1000);
    assert.equal(await popped('Third chat').count(), 0, 'still quiet: the hour is counted on the clock of the page');
    // The hour is over on that clock (a device that slept wakes up with its clock moved on): the next one is told.
    await page.clock.fastForward(3_600_000);
    await due(stuck);
    await page.clock.fastForward(61_000);
    await popped('Stuck chat').waitFor({timeout: 5000});
    assert.equal(await popped('Third chat').count(), 0, 'what was held is not told late');
    for (const item of [one, three, stuck]) await act({action: 'reminder.done', id: item.id});
    gatePush.value = null;
    await context.close();
  });

  await test('Next 7 days lists the reminders day by day on the clock of the person, a repeating one on each day, and Later on it moves this time only', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row'), days = list.getByTestId('reminder-day'), views = list.getByRole('group', {name: 'How to list the reminders'});
    await list.getByText(/^No reminder\./).waitFor();
    assert.equal(await views.count(), 0, 'nothing to choose while there is no reminder');
    // Every day at 09:00 from tomorrow, one in three days at 14:30 with a note, and one in ten days.
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const daily = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow', zone, repeat: 'day'})).reminder;
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: on(3, 14, 30), zone, note: 'Ask for the <b>numbers</b>'});
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: on(10, 8), zone});
    await page.reload();
    await until(() => rows.count(), (count) => count === 3, 'three reminders in the list');
    assert.deepEqual(await views.getByRole('button').evaluateAll((nodes) => nodes.map((node) => [node.textContent, node.getAttribute('aria-pressed')])), [['List', 'true'], ['Next 7 days', 'false']]);
    await views.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await until(() => days.count(), (count) => count === 7, 'the seven days, today first');
    assert.equal(await rows.count(), 0, 'one view at a time');
    assert.equal(await views.getByRole('button', {name: 'Next 7 days', exact: true}).getAttribute('aria-pressed'), 'true');
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    assert.deepEqual(await days.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-day'))), [0, 1, 2, 3, 4, 5, 6].map(dayOf), 'today to the seventh day');
    assert.match(await days.first().locator('h3').textContent(), /^Today, \w+, \w+ \d+$/, 'in the words of this browser (en-US)');
    assert.match(await days.nth(1).locator('h3').textContent(), /^Tomorrow, \w+, \w+ \d+$/);
    const texts = await days.evaluateAll((nodes) => nodes.map((node) => [...node.querySelectorAll('[data-testid=reminder-day-row]')].map((row) => row.querySelector('.vx-item-text').textContent)));
    assert.deepEqual(texts, [[], ['09:00 Third chatEvery day'], ['09:00 Third chatEvery day'], ['09:00 Third chatEvery day', '14:30 Existing investigationOnceNote: Ask for the <b>numbers</b>'], ['09:00 Third chatEvery day'], ['09:00 Third chatEvery day'], ['09:00 Third chatEvery day']]);
    assert.equal(await list.locator('b').count(), 0, 'a note is text');
    assert.equal(await list.getByText('Second chat').count(), 0, 'what comes after the seventh day is in the list only');
    await shot(page, 'reminders-week.png');
    // A browser in French, same zone: the same days, named in French.
    const frenchContext = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone, locale: 'fr-FR'});
    const french = await frenchContext.newPage(); french.on('pageerror', (error) => errors.push(error.message));
    await french.goto(origin);
    await french.getByTestId('reminders').getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const frenchDays = french.getByTestId('reminder-day');
    await until(() => frenchDays.count(), (count) => count === 7, 'seven days in French');
    assert.deepEqual(await frenchDays.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-day'))), [0, 1, 2, 3, 4, 5, 6].map(dayOf));
    assert.match(await frenchDays.first().locator('h3').textContent(), /^Aujourd\u2019hui, /);
    assert.match(await frenchDays.nth(1).locator('h3').textContent(), /^Demain, (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) \d+(er)? \S+$/);
    assert.match(await frenchDays.nth(2).locator('h3').textContent(), /^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \d+(er)? \S+$/);
    assert.equal(await frenchDays.first().getAttribute('aria-label'), await frenchDays.first().locator('h3').textContent());
    // The window that adds a reminder on a day: its title is the day in French, whole, and the button is named in English, whole.
    const frenchHeading = await frenchDays.nth(2).locator('h3').textContent(), frenchDialog = french.getByTestId('remind-dialog');
    assert.match(await frenchDays.nth(2).getByTestId('reminder-day-add').getAttribute('aria-label'), /^Add a reminder on (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) \d+ [A-Z][a-z]+$/);
    await frenchDays.nth(2).getByTestId('reminder-day-add').click();
    await frenchDialog.waitFor();
    assert.deepEqual([await frenchDialog.getAttribute('aria-label'), await frenchDialog.locator('strong').first().textContent()], [frenchHeading, frenchHeading], 'no English word beside the French day');
    await frenchDialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    await frenchContext.close();
    await days.nth(3).getByRole('button', {name: 'Open Existing investigation', exact: true}).click();
    await page.waitForFunction(() => window.openedSession === 'session-one');
    await page.setViewportSize({width: 390, height: 800});
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(page, 'reminders-week-phone.png');
    await page.setViewportSize({width: 1280, height: 900});
    // Back to the list. Later on the repeating one, "In an hour": this time moves, and the page says the series is as it was.
    await views.getByRole('button', {name: 'List', exact: true}).click();
    const third = rows.filter({hasText: 'Third chat'});
    await third.getByRole('button', {name: 'Remind me of Third chat later', exact: true}).click();
    const asked = Date.now();
    await page.getByTestId('reminder-later').getByRole('button', {name: 'In an hour', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^Moved to .+ for this time only\. The next times keep their hour\.$/}).waitFor();
    const moved = (await stored()).reminders.find((item) => item.id === daily.id);
    assert(Math.abs(Date.parse(moved.dueAt) - asked - 3600_000) < 15_000, moved.dueAt);
    assert.deepEqual([moved.repeat, moved.anchor], ['day', daily.dueAt], 'the series is not moved');
    // The week shows it: in an hour (today, or tomorrow when this runs late in the evening in Tokyo), and tomorrow 09:00 as before.
    await views.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const snoozed = wallClock(Date.parse(moved.dueAt), zone), label = `${two(snoozed.hour)}:${two(snoozed.minute)} Third chat`;
    await list.getByTestId('reminder-day-row').filter({hasText: label}).first().waitFor();
    assert.equal(await list.locator(`[data-day="${dayOf(1)}"]`).getByText('09:00 Third chat').count(), 1, 'tomorrow 09:00 is still there');
    // "Next week" would pass over tomorrow 09:00: the next time of the series comes first, and the page says so.
    // On a Sunday in Tokyo, next week (Monday 09:00) is tomorrow 09:00 itself: nothing is passed over.
    await views.getByRole('button', {name: 'List', exact: true}).click();
    await third.getByRole('button', {name: 'Remind me of Third chat later', exact: true}).click();
    await page.getByTestId('reminder-later').getByRole('button', {name: 'Next week', exact: true}).click();
    if (today.weekday !== 0) await page.getByRole('status').filter({hasText: /^This reminder repeats, and its next time comes first: .+\.$/}).waitFor();
    else await until(async () => (await stored()).reminders.find((item) => item.id === daily.id).dueAt, (due) => due === daily.dueAt, 'Monday 09:00, the next time of the series');
    const capped = (await stored()).reminders.find((item) => item.id === daily.id);
    assert.equal(capped.dueAt, daily.dueAt, 'the very next time of the series: tomorrow 09:00');
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders) await act({action: 'reminder.done', id: item.id});
    assert.equal((await stored()).reminders, undefined);
    await context.close();
  });

  await test('Next 7 days: Add on a day opens the reminder form for that day at 09:00, the time can be changed, and the usual rules hold', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    // One reminder far ahead, so that the views are offered: every day of the week is empty.
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: on(10, 8), zone, note: 'Far ahead'});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), days = list.getByTestId('reminder-day'), dialog = page.getByTestId('remind-dialog'), field = dialog.getByLabel('Date and time of the reminder');
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await until(() => days.count(), (count) => count === 7, 'seven days, each with its Add');
    assert.equal(await list.getByTestId('reminder-day-add').count(), 7);
    assert.equal(await list.getByText('Nothing in the next 7 days. The list has what comes after.').count(), 1);
    const heading = await days.nth(2).locator('h3').textContent();
    assert.equal(await days.nth(2).getByTestId('reminder-day-add').getAttribute('aria-label'), `Add a reminder on ${heading}`);

    // Add on the day after tomorrow: the form of a reminder, on that day at 09:00, with the chat to choose.
    await days.nth(2).getByTestId('reminder-day-add').click();
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute('aria-label'), `Add a reminder on ${heading}`);
    assert.equal(await field.inputValue(), `${dayOf(2)}T09:00`);
    assert.equal(await dialog.getByRole('button', {name: 'In an hour', exact: true}).count(), 0, 'the day is chosen already');
    const titles = await dialog.getByTestId('remind-chat').locator('option').allTextContents();
    assert.equal(titles[0], 'Choose a chat');
    assert(titles.includes('Existing investigation') && titles.includes('Second chat'), titles.join(', '));
    // No chat chosen: nothing is saved, and the form says what is missing.
    await dialog.getByRole('button', {name: 'Add the reminder', exact: true}).click();
    assert.equal(await dialog.getByRole('alert').textContent(), 'Choose a chat.');
    // The time is changed and a note typed before the chat is chosen: both are kept.
    await field.fill(`${dayOf(2)}T10:30`);
    await dialog.getByLabel('Note for the reminder').fill('Bring the <b>figures</b>');
    await dialog.getByTestId('remind-chat').selectOption({label: 'Existing investigation'});
    await page.waitForFunction(() => document.querySelector('[data-testid=remind-chat]').value === 'session-one');
    assert.deepEqual([await field.inputValue(), await dialog.getByLabel('Note for the reminder').inputValue()], [`${dayOf(2)}T10:30`, 'Bring the <b>figures</b>']);
    assert.equal(await dialog.getByTestId('remind-prior').count(), 0);
    await shot(page, 'reminders-day-add.png');
    await dialog.getByRole('button', {name: 'Add the reminder', exact: true}).click();
    await page.getByRole('status').filter({hasText: /^You will be reminded on .+\. Today lists your reminders\.$/}).waitFor();
    assert.equal(await dialog.count(), 0);
    const added = (await stored()).reminders.find((item) => item.sessionId === 'session-one');
    assert.deepEqual([added.dueAt, added.note, added.repeat], [on(2, 10, 30), 'Bring the <b>figures</b>', undefined]);
    // The day shows it at once.
    await days.nth(2).getByTestId('reminder-day-row').waitFor();
    assert.equal(await days.nth(2).getByTestId('reminder-day-row').locator('strong').textContent(), '10:30 Existing investigation');
    assert.equal(await list.locator('b').count(), 0, 'a note is text');
    assert.equal(await list.getByText('Nothing in the next 7 days. The list has what comes after.').count(), 0);

    // A chat that already holds a reminder: the form says so, and adding moves it (one reminder per chat), with the time left at 09:00.
    await days.nth(4).getByTestId('reminder-day-add').click();
    await dialog.waitFor();
    await dialog.getByTestId('remind-chat').selectOption({label: 'Second chat'});
    await dialog.getByTestId('remind-prior').waitFor();
    assert.match(await dialog.getByTestId('remind-prior').textContent(), /^It has a reminder on .+\. A new time moves it\.$/);
    assert.deepEqual([await field.inputValue(), await dialog.getByLabel('Note for the reminder').inputValue()], [`${dayOf(4)}T09:00`, 'Far ahead']);
    await dialog.getByRole('button', {name: 'Add the reminder', exact: true}).click();
    await days.nth(4).getByTestId('reminder-day-row').waitFor();
    const kept = (await stored()).reminders;
    assert.deepEqual(kept.map((item) => [item.sessionId, item.dueAt]).sort(), [['session-one', on(2, 10, 30)], ['session-two', on(4, 9)]]);
    // A time that has passed is refused by the same rule as anywhere else, in the form.
    await days.first().getByTestId('reminder-day-add').click();
    await dialog.waitFor();
    assert((await field.inputValue()).startsWith(`${dayOf(0)}T`), await field.inputValue());
    await field.fill(`${dayOf(-1)}T09:00`);
    await dialog.getByTestId('remind-chat').selectOption({label: 'Existing investigation'});
    await dialog.getByTestId('remind-prior').waitFor();
    await dialog.getByRole('button', {name: 'Add the reminder', exact: true}).click();
    await dialog.getByRole('alert').filter({hasText: 'Choose a time that is still to come.'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await dialog.count(), 0);
    assert.deepEqual((await stored()).reminders.map((item) => [item.sessionId, item.dueAt]).sort(), [['session-one', on(2, 10, 30)], ['session-two', on(4, 9)]]);
    // A phone: the Add of each day fits.
    await page.setViewportSize({width: 390, height: 800});
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await days.nth(5).getByTestId('reminder-day-add').click();
    await dialog.waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the form fits a phone');
    await shot(page, 'reminders-day-add-phone.png');
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    for (const item of (await stored()).reminders) await act({action: 'reminder.done', id: item.id});
    assert.equal((await stored()).reminders, undefined);
    await context.close();
  });

  await test('Next 7 days, and the Move choice of the list, on a device whose time zone the harness does not know say that their days and hours are on UTC clocks', async () => {
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    // In 30 hours: tomorrow or the day after, on any clock and at any hour this runs.
    const due = new Date(Date.now() + 30 * 3600_000), two = (n) => String(n).padStart(2, '0');
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: due.toISOString()});
    for (const [name, known] of [['Etc/Unknown', false], ['Asia/Tokyo', true]]) {
      // The clocks of the device are Tokyo's; the name it gives for them is one the harness knows, or not.
      const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: 'Asia/Tokyo'});
      await context.addInitScript((zone) => { const real = Intl.DateTimeFormat.prototype.resolvedOptions; Intl.DateTimeFormat.prototype.resolvedOptions = function () { return {...real.call(this), timeZone: zone}; }; }, name);
      const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(origin);
      const list = page.getByTestId('reminders');
      // The list first: its Move choice counts the days as Next 7 days does, and says so with the same sentence.
      const words = 'These days and hours are on UTC clocks: the harness does not know the time zone of this device.';
      const clock = wallClock(due.getTime(), known ? name : 'UTC');
      const move = list.getByTestId('reminder-row').getByTestId('reminder-move');
      await move.waitFor();
      assert.deepEqual(await list.getByTestId('reminders-utc').allTextContents(), known ? [] : ['Move: ' + words], name);
      assert.equal((await move.getAttribute('title')).endsWith('. ' + words), !known, name);
      // The days it offers are those of UTC clocks (Tokyo is a day ahead for nine hours of each day): never the day the reminder is on.
      assert.equal((await move.locator('option').evaluateAll((all) => all.map((one) => one.value))).includes(`${clock.year}-${two(clock.month)}-${two(clock.day)}`), false, name);
      await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
      const row = list.getByTestId('reminder-day-row');
      await row.first().waitFor();
      assert.equal(await list.getByTestId('reminders-utc').count(), 0, name);
      assert.equal(await row.locator('strong').textContent(), `${two(clock.hour)}:${two(clock.minute)} Existing investigation`, name);
      assert.equal(await list.getByTestId('reminder-day').filter({has: page.getByTestId('reminder-day-row')}).getAttribute('data-day'), `${clock.year}-${two(clock.month)}-${two(clock.day)}`, name);
      assert.equal(await list.getByText(words).count(), known ? 0 : 1, name);
      // Back on the list, the sentence is there again.
      await list.getByRole('button', {name: 'List', exact: true}).click();
      await list.getByTestId('reminder-row').first().waitFor();
      assert.equal(await list.getByTestId('reminders-utc').count(), known ? 0 : 1, name);
      await context.close();
    }
    for (const item of (await stored()).reminders) await act({action: 'reminder.done', id: item.id});
  });

  await test('the sentence about UTC clocks: not shown with no reminder, on one line that wraps on a phone, and gone at the next reading once the device names a zone the harness knows', async () => {
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const words = 'These days and hours are on UTC clocks: the harness does not know the time zone of this device.';
    assert.deepEqual((await stored()).reminders ?? [], []);
    // A phone whose clocks are Tokyo's and which names no zone the harness knows, until the page is told otherwise (`__zone`).
    const context = await browser.newContext({viewport: {width: 360, height: 740}, timezoneId: 'Asia/Tokyo'});
    await context.addInitScript(() => { const real = Intl.DateTimeFormat.prototype.resolvedOptions; Intl.DateTimeFormat.prototype.resolvedOptions = function () { return {...real.call(this), timeZone: window.__zone ?? 'Etc/Unknown'}; }; });
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    const list = page.getByTestId('reminders');
    // No reminder: nothing to move, so nothing is said of clocks, and there is no choice of view.
    await list.getByText(/^No reminder\./).waitFor();
    assert.deepEqual([await list.getByTestId('reminders-utc').count(), await list.getByText(words).count(), await list.getByRole('button', {name: 'Next 7 days', exact: true}).count()], [0, 0, 0]);
    // Two reminders, set from elsewhere; this page reads them when it sets one of its own.
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: new Date(Date.now() + 30 * 3600_000).toISOString()});
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    await page.getByTestId('remind-dialog').getByRole('button', {name: 'Tomorrow morning', exact: true}).click();
    await until(() => list.getByTestId('reminder-row').count(), (count) => count === 2, 'two rows');
    // Said once, above the rows, whatever their number; it wraps inside the page of a phone and nothing is cut or scrolls sideways.
    const line = list.getByTestId('reminders-utc');
    assert.deepEqual(await line.allTextContents(), ['Move: ' + words]);
    const fits = async (node) => { const box = await node.boundingBox(); return [box.x >= 0, box.x + box.width <= 360.5, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)]; };
    assert.deepEqual(await fits(line), [true, true, true]);
    assert.ok((await line.boundingBox()).height > 30, 'on more than one line at this width');
    for (const move of await list.getByTestId('reminder-move').all()) { const box = await move.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 360.5, JSON.stringify(box)); assert.ok((await move.getAttribute('title')).endsWith('. ' + words)); }
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await list.getByTestId('reminder-day-row').first().waitFor();
    assert.deepEqual([await list.getByTestId('reminders-utc').count(), await list.getByText(words).count()], [0, 1]);
    assert.deepEqual(await fits(list.getByText(words)), [true, true, true]);
    await shot(page, 'reminders-utc-phone.png');
    // The device names its zone from now on: the next reading (here, after In an hour on a row) counts on its clocks, and the sentence goes in both views.
    await page.evaluate(() => { window.__zone = 'Asia/Tokyo'; });
    await list.getByRole('button', {name: 'List', exact: true}).click();
    assert.equal(await line.count(), 1, 'until the next reading');
    const before = (await stored()).reminders.map((item) => item.dueAt).join();
    await list.getByTestId('reminder-row').first().getByRole('button', {name: /later$/}).click();
    await list.getByTestId('reminder-later').getByRole('button', {name: 'In an hour', exact: true}).click();
    await until(async () => (await stored()).reminders.map((item) => item.dueAt).join(), (now) => now !== before, 'moved');
    await until(() => line.count(), (count) => count === 0, 'the sentence goes');
    for (const move of await list.getByTestId('reminder-move').all()) assert.ok(!(await move.getAttribute('title')).includes('UTC'));
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await list.getByTestId('reminder-day-row').first().waitFor();
    assert.equal(await list.getByText(words).count(), 0);
    // And back: the device no longer names it.
    await page.evaluate(() => { window.__zone = 'Etc/Unknown'; });
    await list.getByRole('button', {name: 'List', exact: true}).click();
    await list.getByTestId('reminder-row').first().getByRole('button', {name: /later$/}).click();
    await list.getByTestId('reminder-later').getByRole('button', {name: 'In an hour', exact: true}).click();
    await until(() => line.count(), (count) => count === 1, 'the sentence is back');
    for (const item of (await stored()).reminders) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('the Remind window on a device whose time zone the harness does not know says that Tomorrow morning and Next week are on UTC clocks, and says nothing of it when the zone is known (r27 workbench)', async () => {
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const words = 'Tomorrow morning and Next week: These days and hours are on UTC clocks: the harness does not know the time zone of this device.';
    assert.deepEqual((await stored()).reminders ?? [], []);
    // A phone whose clocks are Tokyo's and which names no zone the harness knows, until the page is told otherwise (`__zone`).
    const context = await browser.newContext({viewport: {width: 360, height: 740}, timezoneId: 'Asia/Tokyo'});
    await context.addInitScript(() => { const real = Intl.DateTimeFormat.prototype.resolvedOptions; Intl.DateTimeFormat.prototype.resolvedOptions = function () { return {...real.call(this), timeZone: window.__zone ?? 'Etc/Unknown'}; }; });
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    const list = page.getByTestId('reminders'), dialog = page.getByTestId('remind-dialog'), line = dialog.getByTestId('remind-utc'), hint = dialog.getByTestId('remind-hint');
    await list.getByText(/^No reminder\./).waitFor();
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    // Said in the window, under its choices, with the sentence of the list; the line about the morning no longer says "your clock".
    await until(() => line.allTextContents(), (texts) => texts.join() === words, 'the sentence in the window');
    assert.equal(await line.isVisible(), true);
    assert.equal(await hint.textContent(), 'Morning is 09:00 on UTC clocks. Next week is Monday.');
    const box = await line.boundingBox();
    assert.deepEqual([box.x >= 0, box.x + box.width <= 360.5, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.querySelector('[data-testid=remind-dialog]').scrollWidth <= window.innerWidth)], [true, true, true]);
    await shot(page, 'remind-utc-phone.png');
    // And it is true: Tomorrow morning is 09:00 on UTC clocks (18:00 on this device).
    await dialog.getByRole('button', {name: 'Tomorrow morning', exact: true}).click();
    const set = await until(async () => (await stored()).reminders ?? [], (all) => all.length === 1, 'set');
    assert.match(set[0].dueAt, /T09:00:00\.000Z$/);
    await until(() => dialog.count(), (count) => count === 0, 'the window closed');
    // Added on a day of Next 7 days: the window has no such choice, and its field is on the clock of the device: nothing is said of UTC clocks in it.
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await list.getByTestId('reminder-day-add').nth(3).click();
    await dialog.getByTestId('remind-chat').waitFor();
    assert.deepEqual([await line.count(), await hint.textContent()], [0, 'The time is on your clock. Change it before you add the reminder.']);
    await page.keyboard.press('Escape');
    // The device names its zone from now on: the window opens with what the page last read, reads afresh, and the sentence goes.
    await page.evaluate(() => { window.__zone = 'Asia/Tokyo'; });
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    await until(() => hint.allTextContents(), (texts) => texts.join() === 'Morning is 09:00 on your clock. Next week is Monday.', 'your clock');
    assert.deepEqual([await line.isVisible(), await line.textContent(), await dialog.getByText('UTC').count()], [false, '', 0]);
    await dialog.getByRole('button', {name: 'Tomorrow morning', exact: true}).click();
    await until(async () => (await stored()).reminders?.[0]?.dueAt, (due) => /T00:00:00\.000Z$/.test(String(due)), '09:00 in Tokyo');
    for (const item of (await stored()).reminders) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('the Remind window opened while the reminders could not be read says the UTC clocks once a later reading says so, while it is open (r28 workbench)', async () => {
    const context = await browser.newContext({viewport: {width: 360, height: 740}, timezoneId: 'Asia/Tokyo'});
    await context.addInitScript(() => { const real = Intl.DateTimeFormat.prototype.resolvedOptions; Intl.DateTimeFormat.prototype.resolvedOptions = function () { return {...real.call(this), timeZone: 'Etc/Unknown'}; }; });
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    await page.clock.install();
    // No reading of the reminders reaches the agent for now: the page holds no list, and the window opens with what it has.
    let refused = 0;
    await page.route('**/api/workbench/reminders?*', (route) => { refused += 1; return route.abort(); });
    await page.goto(origin);
    const dialog = page.getByTestId('remind-dialog'), line = dialog.getByTestId('remind-utc'), hint = dialog.getByTestId('remind-hint');
    await until(() => refused, (count) => count >= 1, 'the first reading failed');
    const at = refused;
    await page.getByRole('menuitem', {name: 'Remind me of this chat', exact: true}).click();
    await hint.waitFor();
    await until(() => refused, (count) => count > at, 'the reading of the window failed');
    assert.equal(await line.isVisible(), false);
    // The agent answers again, and the list reads by itself a minute later: the window, still open, says what that reading says.
    await page.unroute('**/api/workbench/reminders?*');
    await page.clock.fastForward(61_000);
    await until(() => hint.allTextContents(), (texts) => texts.join() === 'Morning is 09:00 on UTC clocks. Next week is Monday.', 'the line about the morning follows the reading');
    assert.deepEqual([await line.isVisible(), /on UTC clocks/.test(await line.textContent())], [true, true]);
    // Closed, the window listens to nothing: a later reading leaves no error.
    await page.keyboard.press('Escape');
    await until(() => dialog.count(), (count) => count === 0, 'the window closed');
    await page.clock.fastForward(61_000);
    await context.close();
  });

  await test('Next 7 days: what was typed and chosen before the chat is kept when the chat is chosen, and Escape is given back to the page', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: on(10, 8), zone, note: 'Old note'});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), days = list.getByTestId('reminder-day'), dialog = page.getByTestId('remind-dialog'), note = dialog.getByLabel('Note for the reminder'), repeat = dialog.getByTestId('remind-repeat');
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await until(() => days.count(), (count) => count === 7, 'seven days');
    await days.nth(3).getByTestId('reminder-day-add').click();
    await dialog.waitFor();
    // The note and how it repeats are set first, then the chat: a chat with no reminder, then one that holds one.
    await note.fill('Mine');
    await repeat.selectOption('day');
    await dialog.getByTestId('remind-chat').selectOption({label: 'Third chat'});
    await page.waitForFunction(() => document.querySelector('[data-testid=remind-chat]').value === 'session-three');
    assert.deepEqual([await note.inputValue(), await repeat.inputValue()], ['Mine', 'day']);
    await dialog.getByTestId('remind-chat').selectOption({label: 'Second chat'});
    await dialog.getByTestId('remind-prior').waitFor();
    assert.deepEqual([await note.inputValue(), await repeat.inputValue()], ['Mine', 'day'], 'what the person typed is not replaced by what the chat held');
    await dialog.getByRole('button', {name: 'Add the reminder', exact: true}).click();
    await days.nth(3).getByTestId('reminder-day-row').waitFor();
    const kept = (await stored()).reminders.find((item) => item.sessionId === 'session-two');
    assert.deepEqual([kept.dueAt, kept.note, kept.repeat], [on(3, 9), 'Mine', 'day']);
    // The window is gone: the next Escape belongs to the page again (a menu, the search), it is not swallowed.
    assert.equal(await dialog.count(), 0);
    await page.evaluate(() => { window.__escapes = 0; document.body.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) window.__escapes++; }); });
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__escapes), 1);
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('Next 7 days: Add with no chat to choose says so, and saves nothing', async () => {
    const zone = 'Europe/Paris';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: new Date(Date.now() + 10 * 86_400_000).toISOString(), zone});
    // Every chat is put away in the archive: the reminder stays, and Today lists no chat.
    const before = [...archived];
    for (const one of sessions) archived.add(one.sessionId);
    try {
      await page.goto(origin);
      const list = page.getByTestId('reminders'), dialog = page.getByTestId('remind-dialog');
      await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
      await until(() => list.getByTestId('reminder-day').count(), (count) => count === 7, 'seven days');
      await list.getByTestId('reminder-day').nth(1).getByTestId('reminder-day-add').click();
      await dialog.waitFor();
      assert.deepEqual(await dialog.getByTestId('remind-chat').locator('option').allTextContents(), ['You have no chat yet']);
      await dialog.getByRole('button', {name: 'Add the reminder', exact: true}).click();
      assert.equal(await dialog.getByRole('alert').textContent(), 'Choose a chat.');
      assert.equal((await stored()).reminders.length, 1);
      await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
      assert.equal(await dialog.count(), 0);
    } finally { archived.clear(); for (const id of before) archived.add(id); }
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('Next 7 days: Move puts a reminder on another day at its hour with its note; a repeating one moves instead of this time, or as one more time, or says why it can not', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    // Once, in two days at 10:30 with a note. Every week, from the day in three days at 09:00.
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: on(2, 10, 30), zone, note: 'Bring the figures'});
    const weekly = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'at', at: on(3, 9), zone, repeat: 'week'})).reminder;
    await page.goto(origin);
    const list = page.getByTestId('reminders'), days = list.getByTestId('reminder-day');
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await until(() => days.count(), (count) => count === 7, 'seven days');
    const once = days.nth(2).getByTestId('reminder-day-row'), move = once.getByTestId('reminder-move');
    await once.waitFor();
    assert.equal(await move.getAttribute('aria-label'), 'Move the reminder of Existing investigation to another day');
    // The choice: "Move", then the other six days, named as the headings are.
    const headings = await days.locator('h3').allTextContents();
    assert.deepEqual(await move.locator('option').evaluateAll((nodes) => nodes.map((node) => [node.value, node.textContent])), [['', 'Move'], ...[0, 1, 3, 4, 5, 6].map((k) => [dayOf(k), headings[k]])]);
    await move.selectOption(dayOf(5));
    await page.getByRole('status').filter({hasText: /^Moved to .+\.$/}).waitFor();
    await days.nth(5).getByTestId('reminder-day-row').waitFor();
    assert.equal(await days.nth(5).getByTestId('reminder-day-row').locator('.vx-item-text').textContent(), '10:30 Existing investigationOnceNote: Bring the figures');
    assert.equal(await days.nth(2).getByTestId('reminder-day-row').count(), 0);
    const moved = (await stored()).reminders.find((item) => item.sessionId === 'session-one');
    assert.deepEqual([moved.dueAt, moved.note, moved.repeat], [on(5, 10, 30), 'Bring the figures', undefined]);
    assert.equal(await days.nth(5).getByTestId('reminder-move').inputValue(), '', 'the choice is "Move" again');
    await shot(page, 'reminders-week-move.png');

    // The weekly one has the days twice: instead of this time (first), or as one more time.
    const series = days.nth(3).getByTestId('reminder-day-row'), choice = list.locator('[data-testid="reminder-move"][data-id="' + weekly.id + '"]');
    assert.deepEqual(await choice.locator('optgroup').evaluateAll((nodes) => nodes.map((node) => [node.label, [...node.children].map((option) => option.value)]).map(([label, values]) => [label, label === 'As one more time' ? values.filter((value) => value !== '+' + nodes[0].children[0].value) /* today: only while 09:00 is still to come */ : values])), [['Instead of this time', [0, 1, 2, 4, 5, 6].map(dayOf)], ['As one more time', [1, 2].map((k) => '+' + dayOf(k))]]);
    // As one more time lists only the days the server takes: none after its time (a time of the series would be passed), and today only while 09:00 is still to come.
    const more = async () => (await choice.locator('optgroup[label="As one more time"] option').evaluateAll((nodes) => nodes.map((node) => node.value))).filter((value) => value !== '+' + dayOf(0));
    assert.deepEqual(await more(), [1, 2].map((k) => '+' + dayOf(k)));
    assert.equal(await series.locator('.vx-item-text span').first().textContent(), 'Every week');
    // Instead of this time, to the day before: the day it replaced no longer shows, and the page says which time it stands for.
    await choice.selectOption(dayOf(1));
    await page.getByRole('status').filter({hasText: /^Moved to .+, instead of .+\. The next times keep their hour\.$/}).waitFor();
    await days.nth(1).getByTestId('reminder-day-row').waitFor();
    assert.equal(await list.getByTestId('refusal').count(), 0, 'the refusal went with the change that passed');
    const instead = (await stored()).reminders.find((item) => item.id === weekly.id);
    assert.deepEqual([instead.dueAt, instead.repeat, instead.anchor, instead.skip], [on(1, 9), 'week', on(3, 9), on(3, 9)]);
    await until(() => series.count(), (count) => count === 0, 'the day it replaced holds nothing');
    // Its repeat words say that the usual day is passed over this once, in Next 7 days and in the list.
    const usual = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][wallClock(Date.parse(on(3, 9)), zone).weekday];
    assert.equal(await days.nth(1).getByTestId('reminder-day-row').locator('.vx-item-text span').first().textContent(), 'Every week, not this ' + usual);
    // One more time can now go up to the time after the replaced one: every other day of the view.
    assert.deepEqual(await more(), [2, 3, 4, 5, 6].map((k) => '+' + dayOf(k)));
    await list.getByRole('button', {name: 'List', exact: true}).click();
    await list.getByTestId('reminder-row').filter({hasText: 'Third chat'}).filter({hasText: 'then every ' + usual + ' at 09:00, not this ' + usual}).waitFor();
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await days.nth(1).getByTestId('reminder-day-row').waitFor();
    await shot(page, 'reminders-week-move-instead.png');
    // Instead again, to the day after the one it replaced: allowed (the series comes back a week after its day), nothing is passed over.
    await choice.selectOption(dayOf(4));
    await days.nth(4).getByTestId('reminder-day-row').waitFor();
    assert.deepEqual(await stored().then((data) => { const item = data.reminders.find((one) => one.id === weekly.id); return [item.dueAt, item.skip]; }), [on(4, 9), undefined]);
    // Back on its day, then as one more time on the day before: this time only. The series keeps its day, and the page says so.
    await choice.selectOption(dayOf(3));
    await series.waitFor();
    await choice.selectOption('+' + dayOf(1));
    await page.getByRole('status').filter({hasText: /^Moved to .+ for this time only\. The next times keep their hour\.$/}).waitFor();
    await days.nth(1).getByTestId('reminder-day-row').waitFor();
    const kept = (await stored()).reminders.find((item) => item.id === weekly.id);
    assert.deepEqual([kept.dueAt, kept.repeat, kept.anchor, kept.skip], [on(1, 9), 'week', on(3, 9), undefined]);
    // Both times show: the moved one, with Move, and the time of the series after it, without (only the time it is at moves).
    assert.equal(await days.nth(1).getByTestId('reminder-day-row').locator('strong').textContent(), '09:00 Third chat');
    assert.equal(await days.nth(1).getByTestId('reminder-move').count(), 1);
    assert.equal(await days.nth(3).getByTestId('reminder-day-row').locator('strong').textContent(), '09:00 Third chat');
    assert.equal(await days.nth(3).getByTestId('reminder-move').count(), 0);
    // A phone: the choice fits.
    await page.setViewportSize({width: 390, height: 800});
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(page, 'reminders-week-move-phone.png');
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('Next 7 days: Move with the keyboard moves nothing while the arrows go through the days, then moves to the day chosen', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: on(2, 10, 30), zone});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), days = list.getByTestId('reminder-day');
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const move = days.nth(2).getByTestId('reminder-move');
    await move.waitFor();
    const at = async () => (await stored()).reminders.find((item) => item.sessionId === 'session-one').dueAt;
    // Three arrows down: today, tomorrow, then the day in three days. Nothing moves on the way.
    await move.focus();
    for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowDown');
    await new Promise((done) => setTimeout(done, 400));
    assert.equal(await at(), on(2, 10, 30), 'the arrows choose, they do not move');
    assert.equal(await days.nth(2).getByTestId('reminder-day-row').count(), 1);
    // Escape gives the choice up.
    await page.keyboard.press('Escape');
    assert.equal(await move.inputValue(), '');
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(await at(), on(2, 10, 30));
    // Again, and Enter: it moves to the day in three days.
    for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByRole('status').filter({hasText: /^Moved to .+\.$/}).waitFor();
    await days.nth(3).getByTestId('reminder-day-row').waitFor();
    assert.equal(await at(), on(3, 10, 30));
    // The keyboard is still on the Move of that reminder, on its new day.
    await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), (name) => name === 'reminder-move', 'the keyboard keeps its place');
    assert(await days.nth(3).getByTestId('reminder-move').evaluate((node) => node === document.activeElement));
    // A day whose hour has passed is refused with the reason, and the keyboard stays on the choice.
    // (Two minutes ago on the clock, in three days. Not tried in the first minutes of a day, when that is the day before.)
    if (today.hour > 0 || today.minute >= 5) {
      const two = (n) => String(n).padStart(2, '0'), clock = wallClock(Date.parse(on(3, today.hour, today.minute - 2)), zone);
      await act({action: 'reminder.later', id: (await stored()).reminders[0].id, when: 'at', at: on(3, today.hour, today.minute - 2), zone});
      await page.reload();
      await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
      const early = days.nth(3).getByTestId('reminder-move');
      await early.focus();
      await page.keyboard.press('ArrowDown');
      await list.getByTestId('reminder-move-hint').waitFor();
      await page.keyboard.press('Enter');
      await list.getByTestId('refusal').filter({hasText: `${two(clock.hour)}:${two(clock.minute)} of that day has already passed. Choose another day, or use Later.`}).waitFor();
      assert(await early.evaluate((node) => node === document.activeElement), 'the refusal leaves the keyboard where it was');
      assert.equal(await list.getByTestId('reminder-move-hint').count(), 0);
    }
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('Next 7 days: a due reminder whose hour is still to come today can be moved to today, and one whose hour has passed is not offered today', async () => {
    // A zone where it is between 12:00 and 13:00 now, whatever the hour of the machine: an hour of today is then still to come, and one has passed.
    const offset = 12 - new Date().getUTCHours(), zone = offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    assert(today.hour === 12 || today.hour === 13, 'the zone of this test is at noon');
    // Two reminders, then their times are put in the past as the store keeps them: due since yesterday 18:30, and since yesterday 08:15.
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'tomorrow', zone, note: 'Before the evening'});
    await act({action: 'reminder.set', sessionId: 'session-three', when: 'tomorrow', zone});
    const data = await stored();
    data.reminders.find((item) => item.sessionId === 'session-one').dueAt = on(-1, 18, 30);
    data.reminders.find((item) => item.sessionId === 'session-three').dueAt = on(-1, 8, 15);
    await writeFile(storePath, JSON.stringify(data));
    await page.goto(origin);
    const list = page.getByTestId('reminders'), days = list.getByTestId('reminder-day');
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    await until(() => days.count(), (count) => count === 7, 'seven days');
    const evening = days.nth(0).getByTestId('reminder-day-row').filter({hasText: 'Existing investigation'}), morning = days.nth(0).getByTestId('reminder-day-row').filter({hasText: 'Third chat'});
    await evening.waitFor();
    const headings = await days.locator('h3').allTextContents();
    // 18:30 is still to come today: today is the first day offered, with the hour. 08:15 has passed: the other six days only.
    assert.deepEqual(await evening.getByTestId('reminder-move').locator('option').evaluateAll((nodes) => nodes.map((node) => [node.value, node.textContent])), [['', 'Move'], [dayOf(0), headings[0] + ' at 18:30'], ...[1, 2, 3, 4, 5, 6].map((k) => [dayOf(k), headings[k]])]);
    assert.deepEqual(await morning.getByTestId('reminder-move').locator('option').evaluateAll((nodes) => nodes.map((node) => node.value)), ['', ...[1, 2, 3, 4, 5, 6].map(dayOf)]);
    await shot(page, 'reminders-week-move-today.png');
    await evening.getByTestId('reminder-move').selectOption(dayOf(0));
    await page.getByRole('status').filter({hasText: /^Moved to .+\.$/}).waitFor();
    // It is on today at 18:30, no longer due, with its note. Today is no longer offered: it is there.
    await until(() => evening.locator('.vx-item-text').textContent(), (text) => text === '18:30 Existing investigationOnceNote: Before the evening', 'the row of today at its hour');
    assert.equal((await stored()).reminders.find((item) => item.sessionId === 'session-one').dueAt, on(0, 18, 30));
    assert.deepEqual(await evening.getByTestId('reminder-move').locator('option').evaluateAll((nodes) => nodes.map((node) => node.value)), ['', ...[1, 2, 3, 4, 5, 6].map(dayOf)]);
    assert.equal(await list.getByTestId('refusal').count(), 0);
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('The list of reminders has Move on each row, due or to come: the same choice as in Next 7 days, and one further than the 7 days can be brought into them', async () => {
    const zone = 'Asia/Tokyo';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    // Once, in two days at 10:30 with a note. Every week, from the day in three days at 09:00. Once, in ten days at 08:00.
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: on(2, 10, 30), zone, note: 'Bring the figures'});
    const weekly = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'at', at: on(3, 9), zone, repeat: 'week'})).reminder;
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: on(10, 8), zone});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row');
    await until(() => rows.count(), (count) => count === 3, 'three reminders in the list');
    assert.equal(await list.getByTestId('reminder-move').count(), 3, 'Move on each row');
    const options = (move) => move.locator('option').evaluateAll((nodes) => nodes.map((node) => node.value));
    // To come, within the 7 days: the other six days, as in Next 7 days.
    const once = rows.filter({hasText: 'Existing investigation'}).getByTestId('reminder-move');
    assert.equal(await once.getAttribute('aria-label'), 'Move the reminder of Existing investigation to another day');
    assert.deepEqual(await options(once), ['', ...[0, 1, 3, 4, 5, 6].map(dayOf)]);
    await once.selectOption(dayOf(5));
    await page.getByRole('status').filter({hasText: /^Moved to .+\.$/}).waitFor();
    await until(async () => (await stored()).reminders.find((item) => item.sessionId === 'session-one'), (item) => item.dueAt === on(5, 10, 30) && item.note === 'Bring the figures', 'moved to the day in five days, its hour and its note kept');
    await until(() => options(once), (values) => values.join() === ['', ...[0, 1, 2, 3, 4, 6].map(dayOf)].join(), 'the choice follows the new day');
    // A repeating one: instead of this time, or as one more time (only the days the server takes).
    const choice = list.locator('[data-testid="reminder-move"][data-id="' + weekly.id + '"]');
    assert.deepEqual(await choice.locator('optgroup').evaluateAll((nodes) => nodes.map((node) => [node.label, [...node.children].map((option) => option.value)])).then((groups) => groups.map(([label, values]) => [label, values.filter((value) => value !== '+' + dayOf(0))])), [['Instead of this time', [0, 1, 2, 4, 5, 6].map(dayOf)], ['As one more time', [1, 2].map((k) => '+' + dayOf(k))]]);
    await choice.selectOption(dayOf(1));
    await page.getByRole('status').filter({hasText: /^Moved to .+, instead of .+\. The next times keep their hour\.$/}).waitFor();
    const instead = (await stored()).reminders.find((item) => item.id === weekly.id);
    assert.deepEqual([instead.dueAt, instead.repeat, instead.skip], [on(1, 9), 'week', on(3, 9)]);
    await rows.filter({hasText: 'Third chat'}).filter({hasText: ', not this '}).waitFor();
    // Further than the 7 days: each of them is offered, and it comes on the day chosen at its hour.
    const far = rows.filter({hasText: 'Second chat'}).getByTestId('reminder-move');
    assert.deepEqual(await options(far), ['', ...[0, 1, 2, 3, 4, 5, 6].map(dayOf)]);
    await far.selectOption(dayOf(4));
    await until(async () => (await stored()).reminders.find((item) => item.sessionId === 'session-two').dueAt, (at) => at === on(4, 8), 'brought to the day in four days at 08:00');
    // Due: Move on its row too. Today is not offered once its hour has passed; another day takes it away from the due ones.
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    const past = new Date(Date.now() - 30_000).toISOString(), was = wallClock(Date.parse(past), zone);
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: past, zone});
    await page.reload();
    const due = list.locator('[data-testid="reminder-row"][data-due="true"]');
    await due.waitFor();
    const move = due.getByTestId('reminder-move');
    // (Not in the very first minute of a day, when the due one came due the day before and today is still to come at its hour.)
    const values = await options(move);
    assert.deepEqual(values.filter((value) => value !== dayOf(0)), ['', ...[1, 2, 3, 4, 5, 6].map(dayOf)]);
    await move.selectOption(dayOf(2));
    await page.getByRole('status').filter({hasText: /^Moved to .+\.$/}).waitFor();
    await until(() => due.count(), (count) => count === 0, 'no longer due');
    const then = wallClock(Date.parse((await stored()).reminders[0].dueAt), zone);
    assert.deepEqual([`${then.year}-${two(then.month)}-${two(then.day)}`, then.hour, then.minute], [dayOf(2), was.hour, was.minute]);
    // The keyboard is put back on the Move of that row.
    await until(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), (name) => name === 'reminder-move', 'the keyboard keeps its place');
    // A phone: the row with its choice fits.
    await page.setViewportSize({width: 390, height: 800});
    assert(await page.evaluate(() => document.querySelector('.vwb').scrollWidth <= window.innerWidth), 'no sideways scroll on a phone');
    await shot(page, 'reminders-list-move.png');
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('A series set on other clocks than this device shows the hour of the device with its own hour beside it, in the list and in Next 7 days, and nothing more when the clocks agree', async () => {
    const zone = 'Asia/Tokyo', other = 'Europe/Paris';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const two = (n) => String(n).padStart(2, '0'), there = wallClock(Date.now(), other), here = wallClock(Date.now(), zone);
    // Every day at 09:00 in Paris, from the day in two days there (the afternoon of the same day in Tokyo). Every day at 10:00 in Tokyo.
    const paris = instantOf({year: there.year, month: there.month, day: there.day + 2, hour: 9}, other), shown = wallClock(paris, zone);
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: new Date(paris).toISOString(), zone: other, repeat: 'day'});
    await act({action: 'reminder.set', sessionId: 'session-three', when: 'at', at: new Date(instantOf({year: here.year, month: here.month, day: here.day + 2, hour: 10}, zone)).toISOString(), zone, repeat: 'day'});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row');
    await until(() => rows.count(), (count) => count === 2, 'two reminders in the list');
    // The list: the time on the clock of this device, then the hour on the clocks of the series.
    const far = await rows.filter({hasText: 'Existing investigation'}).locator('.vx-item-text span').first().textContent();
    assert(far.includes(two(shown.hour % 12 || 12) + ':00') && far.includes(' (09:00 Europe/Paris time) · then every day at 09:00 (Europe/Paris time)'), far);
    const near = await rows.filter({hasText: 'Third chat'}).locator('.vx-item-text span').first().textContent();
    assert(!near.includes(' time') && near.endsWith(' · then every day at 10:00'), near);
    // Next 7 days: each of its rows.
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const texts = await until(() => list.getByTestId('reminder-day-row').evaluateAll((nodes) => nodes.map((node) => [node.querySelector('strong').textContent, node.querySelector('.vx-item-text span').textContent])), (found) => found.length >= 8, 'the rows of the week');
    const mine = texts.filter(([title]) => title.endsWith('Existing investigation')), others = texts.filter(([title]) => title.endsWith('Third chat'));
    assert(mine.length >= 4 && others.length >= 4, JSON.stringify(texts));
    assert.deepEqual([...new Set(mine.map((row) => row.join('|')))], [two(shown.hour) + ':00 Existing investigation|09:00 Europe/Paris time · Every day']);
    assert.deepEqual([...new Set(others.map((row) => row.join('|')))], ['10:00 Third chat|Every day']);
    await shot(page, 'reminders-other-zone.png');
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('The list of reminders, Move with the keyboard: the arrows move nothing, Enter moves, and the keyboard stays on the Move of that reminder when its row goes below another', async () => {
    // A zone where midnight is far now: the days counted at the start hold until the end, at any hour the test runs.
    const zone = ['Asia/Tokyo', 'Europe/Paris'].find((name) => { const clock = wallClock(Date.now(), name), minutes = clock.hour * 60 + clock.minute; return minutes > 10 && minutes < 1430; });
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    // Three reminders told once, in one, two and three days.
    const first = (await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: on(1, 10, 30), zone})).reminder;
    await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: on(2, 10, 30), zone});
    await act({action: 'reminder.set', sessionId: 'session-three', when: 'at', at: on(3, 10, 30), zone});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), rows = list.getByTestId('reminder-row');
    await until(() => rows.count(), (count) => count === 3, 'three reminders in the list');
    const titles = () => rows.locator('strong').allTextContents();
    assert.deepEqual(await titles(), ['Existing investigation', 'Second chat', 'Third chat']);
    const move = list.locator('[data-testid="reminder-move"][data-id="' + first.id + '"]');
    const at = async () => (await stored()).reminders.find((item) => item.id === first.id).dueAt;
    await move.focus();
    // Five arrows down: today, then the days in two, three, four and five days (tomorrow is its own day). Nothing moves on the way.
    for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowDown');
    await list.getByTestId('reminder-move-hint').waitFor();
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await at(), on(1, 10, 30), 'the arrows choose, they do not move');
    await page.keyboard.press('Escape');
    assert.equal(await move.inputValue(), '');
    assert.equal(await list.getByTestId('reminder-move-hint').count(), 0);
    for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByRole('status').filter({hasText: /^Moved to .+\.$/}).waitFor();
    await until(at, (value) => value === on(5, 10, 30), 'moved to the day in five days');
    // Its row is now the last one, and the keyboard is on its Move.
    await until(titles, (found) => found.join() === 'Second chat,Third chat,Existing investigation', 'the row went below the two others');
    await until(() => move.evaluate((node) => node === document.activeElement), Boolean, 'the keyboard is on the Move of the reminder that moved');
    assert.equal(await list.getByTestId('reminder-move-hint').count(), 0);
    // And back above them, with the keyboard again.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    // (The first day offered is today: its hour may have passed, and the move is then refused with the reason.)
    await until(async () => [await at(), await list.getByTestId('refusal').count()], ([value, refused]) => value === on(0, 10, 30) || refused === 1, 'moved to today at its hour, or refused');
    await until(() => move.evaluate((node) => node === document.activeElement), Boolean, 'the keyboard is still on its Move');
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('The list of reminders, a repeating one moved twice from its row: instead of its time, instead again, then as one more time, and Next 7 days shows the same', async () => {
    // A zone where midnight is far now: the days counted at the start hold until the end, at any hour the test runs.
    const zone = ['Asia/Tokyo', 'Europe/Paris'].find((name) => { const clock = wallClock(Date.now(), name), minutes = clock.hour * 60 + clock.minute; return minutes > 10 && minutes < 1430; });
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    // Every week, from the day in five days at 09:00.
    const weekly = (await act({action: 'reminder.set', sessionId: 'session-three', when: 'at', at: on(5, 9), zone, repeat: 'week'})).reminder;
    await page.goto(origin);
    const list = page.getByTestId('reminders'), move = list.locator('[data-testid="reminder-row"] [data-testid="reminder-move"][data-id="' + weekly.id + '"]');
    await move.waitFor();
    const kept = async () => { const item = (await stored()).reminders.find((one) => one.id === weekly.id); return [item.dueAt, item.skip ?? null, item.anchor]; };
    const groups = () => move.locator('optgroup').evaluateAll((nodes) => nodes.map((node) => [node.label, [...node.children].map((option) => option.value)]));
    // Instead of its time: the day in three days.
    await move.selectOption(dayOf(3));
    await until(kept, (value) => value.join() === [on(3, 9), on(5, 9), on(5, 9)].join(), 'in three days, instead of the day in five days');
    // Instead again, to the day in two days: it still stands for the time of the series.
    await until(groups, (found) => found[0]?.[1].join() === [0, 1, 2, 4, 5, 6].map(dayOf).join(), 'the choice follows the new day');
    await move.selectOption(dayOf(2));
    await until(kept, (value) => value.join() === [on(2, 9), on(5, 9), on(5, 9)].join(), 'in two days, still instead of the day in five days');
    await list.getByTestId('reminder-row').filter({hasText: ', not this '}).waitFor();
    // As one more time: only the days the server takes are listed (up to the time after the one passed over), and the time passed over stays so.
    const more = await until(groups, (found) => found[0]?.[1].join() === [0, 1, 3, 4, 5, 6].map(dayOf).join() && found.length === 2, 'both groups, on the new day');
    assert.deepEqual([more[1][0], more[1][1].filter((value) => value !== '+' + dayOf(0))], ['As one more time', [1, 3, 4, 5, 6].map((k) => '+' + dayOf(k))]);
    await move.selectOption('+' + dayOf(4));
    await page.getByRole('status').filter({hasText: /^Moved to .+ for this time only\. The next times keep their hour\.$/}).waitFor();
    await until(kept, (value) => value.join() === [on(4, 9), on(5, 9), on(5, 9)].join(), 'in four days as one more time, the day in five days still passed over');
    // Next 7 days: one row, on the day in four days, with the same choice; the list and the week say the same thing.
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const days = list.getByTestId('reminder-day');
    await until(() => days.evaluateAll((nodes) => nodes.map((node) => node.querySelectorAll('[data-testid="reminder-day-row"]').length)), (counts) => counts.join() === '0,0,0,0,1,0,0', 'one row in the week, in four days');
    const inWeek = await days.nth(4).getByTestId('reminder-move').locator('option').evaluateAll((nodes) => nodes.map((node) => node.value));
    await list.getByRole('button', {name: 'List', exact: true}).click();
    assert.deepEqual(await move.locator('option').evaluateAll((nodes) => nodes.map((node) => node.value)), inWeek);
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('The list of reminders, Move on a due repeating one and on a repeating one further than the 7 days, with a second device on Next 7 days', async () => {
    // A zone where midnight is far now: the days counted at the start hold until the end, at any hour the test runs.
    const zone = ['Asia/Tokyo', 'Europe/Paris'].find((name) => { const clock = wallClock(Date.now(), name), minutes = clock.hour * 60 + clock.minute; return minutes > 10 && minutes < 1430; });
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const second = await context.newPage(); second.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const today = wallClock(Date.now(), zone), on = (day, hour, minute = 0) => new Date(instantOf({year: today.year, month: today.month, day: today.day + day, hour, minute}, zone)).toISOString();
    const two = (n) => String(n).padStart(2, '0'), dayOf = (k) => { const clock = wallClock(Date.parse(on(k, 12)), zone); return `${clock.year}-${two(clock.month)}-${two(clock.day)}`; };
    // Every day, due since half a minute. Every week, its first time in ten days at 08:00.
    const past = new Date(Date.now() - 30_000).toISOString(), was = wallClock(Date.parse(past), zone);
    const daily = (await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: past, zone, repeat: 'day'})).reminder;
    const far = (await act({action: 'reminder.set', sessionId: 'session-two', when: 'at', at: on(10, 8), zone, repeat: 'week'})).reminder;
    await page.goto(origin); await second.goto(origin);
    const list = page.getByTestId('reminders'), other = second.getByTestId('reminders');
    await other.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const groups = (move) => move.locator('optgroup').evaluateAll((nodes) => nodes.map((node) => [node.label, [...node.children].map((option) => option.value)]));
    const dueMove = list.locator('[data-testid="reminder-row"][data-due="true"] [data-testid="reminder-move"]');
    await dueMove.waitFor();
    assert.equal(await dueMove.getAttribute('data-id'), daily.id);
    // The same choice as on its row of Next 7 days, on the other device.
    const weekMove = other.locator('[data-testid="reminder-move"][data-id="' + daily.id + '"]');
    await weekMove.waitFor();
    assert.deepEqual(await groups(dueMove), await groups(weekMove));
    assert.deepEqual((await groups(dueMove)).map(([label, values]) => [label, values.filter((value) => !value.endsWith(dayOf(0)))]), [['Instead of this time', [1, 2, 3, 4, 5, 6].map(dayOf)], ['As one more time', ['+' + dayOf(1)]]]);
    // Instead of this time, tomorrow: the time of the series of tomorrow.
    await dueMove.selectOption(dayOf(1));
    await page.getByRole('status').filter({hasText: /^Moved to /}).waitFor();
    const moved = (await stored()).reminders.find((item) => item.id === daily.id), then = wallClock(Date.parse(moved.dueAt), zone);
    assert.deepEqual([`${then.year}-${two(then.month)}-${two(then.day)}`, then.hour, then.minute, moved.repeat], [dayOf(1), was.hour, was.minute, 'day']);
    await until(() => list.locator('[data-testid="reminder-row"][data-due="true"]').count(), (count) => count === 0, 'no longer due');
    // The one further than the 7 days: both groups, every day. Instead of its time, the day in three days.
    const farMove = list.locator('[data-testid="reminder-move"][data-id="' + far.id + '"]');
    assert.deepEqual(await groups(farMove), [['Instead of this time', [0, 1, 2, 3, 4, 5, 6].map(dayOf)], ['As one more time', [0, 1, 2, 3, 4, 5, 6].map((k) => '+' + dayOf(k))]]);
    await farMove.selectOption(dayOf(3));
    await until(async () => { const near = (await stored()).reminders.find((item) => item.id === far.id); return [near.dueAt, near.skip, near.anchor]; }, (value) => value.join() === [on(3, 8), on(10, 8), on(10, 8)].join(), 'in three days, instead of its first time');
    // Its row says which time is passed over, and As one more time now lists only the days the server takes.
    await list.getByTestId('reminder-row').filter({hasText: 'Second chat'}).filter({hasText: ', not on '}).waitFor();
    await until(() => groups(farMove), (found) => JSON.stringify(found) === JSON.stringify([['Instead of this time', [0, 1, 2, 4, 5, 6].map(dayOf)], ['As one more time', [1, 2, 4, 5, 6].map((k) => '+' + dayOf(k))]]) || JSON.stringify(found) === JSON.stringify([['Instead of this time', [0, 1, 2, 4, 5, 6].map(dayOf)], ['As one more time', [0, 1, 2, 4, 5, 6].map((k) => '+' + dayOf(k))]]), 'the choice of the one brought into the week');
    // The other device, which still shows the old list: Move there on the reminder that moved here is taken on what is there now.
    const stale = other.locator('[data-testid="reminder-move"][data-id="' + daily.id + '"]');
    await stale.selectOption(dayOf(2));
    await until(async () => wallClock(Date.parse((await stored()).reminders.find((item) => item.id === daily.id).dueAt), zone), (clock) => `${clock.year}-${two(clock.month)}-${two(clock.day)}` === dayOf(2) && clock.hour === was.hour && clock.minute === was.minute, 'the day chosen there, at its hour');
    assert.equal(await other.getByTestId('refusal').count(), 0);
    await until(() => other.locator('[data-testid="reminder-day"]').nth(2).locator('[data-testid="reminder-move"][data-id="' + daily.id + '"]').count(), (count) => count === 1, 'its row is on that day on the second device');
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('A due series set on other clocks than this device: its row of the list says the time of the device and the hour of the series in one bracket', async () => {
    const zone = 'Asia/Tokyo', other = 'Europe/Paris';
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, timezoneId: zone});
    const page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const act = async (body) => (await routes.get('/api/workbench/act').fetch(new Request(new URL('/api/workbench/act', origin), {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)}))).json();
    const two = (n) => String(n).padStart(2, '0');
    // Every day, from half a minute ago, on the clocks of Paris: due now.
    const past = Date.now() - 30_000, there = wallClock(past, other), here = wallClock(past, zone);
    await act({action: 'reminder.set', sessionId: 'session-one', when: 'at', at: new Date(past).toISOString(), zone: other, repeat: 'day'});
    await page.goto(origin);
    const list = page.getByTestId('reminders'), row = list.locator('[data-testid="reminder-row"][data-due="true"]');
    await row.waitFor();
    const text = await row.locator('.vx-item-text span').first().textContent();
    const hour = `${two(there.hour)}:${two(there.minute)} ${other} time`, day = there.day === here.day ? '' : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][there.weekday] + ' ';
    assert.match(text, /^Due (just now|1 min ago) \([^()]+\) · then every day at \d\d:\d\d \(Europe\/Paris time\)$/, text);
    assert(text.includes(`; ${day}${hour}) · then`), text);
    // Next 7 days says it with the same words, between its dots.
    await list.getByRole('button', {name: 'Next 7 days', exact: true}).click();
    const week = await list.getByTestId('reminder-day-row').first().locator('.vx-item-text span').first().textContent();
    assert.match(week, new RegExp(`^Due (just now|\\d min ago) · ${day}${hour} · Every day$`), week);
    for (const item of (await stored()).reminders) await act({action: 'reminder.stop', id: item.id}).catch(() => {});
    for (const item of (await stored()).reminders ?? []) await act({action: 'reminder.done', id: item.id});
    await context.close();
  });

  await test('the page raised no error', () => { assert.deepEqual(errors, []); });
} finally { await browser.close(); await new Promise((done) => server.close(done)); await rm(root, {recursive: true, force: true}); }
