import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {apply} from './index.js';
import {draftIds, draftsOf, readDraft, saveDraft, DRAFT_LIMITS} from './drafts.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const known = new Set(['a', 'b', 'c']);
const at = (day) => () => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;

test('a draft is kept as typed, per chat, and an emptied one is remembered as empty', () => {
  const data = {version: 1};
  assert.equal(readDraft(data, 'a'), null, 'nothing is known about a chat without an entry');
  assert.deepEqual(saveDraft(data, {sessionId: 'a', text: '  Ask about\n the PASSWORD=hunter2 line '}, {known, now: at(1)}), {sessionId: 'a', text: '  Ask about\n the PASSWORD=hunter2 line ', at: '2026-11-01T10:00:00.000Z'});
  assert.deepEqual(readDraft(data, 'a'), {text: '  Ask about\n the PASSWORD=hunter2 line ', at: '2026-11-01T10:00:00.000Z'}, 'the person gets back exactly what they typed');
  saveDraft(data, {sessionId: 'b', text: 'second'}, {known, now: at(2)});
  assert.deepEqual([...draftIds(data)], ['a', 'b']);
  // Sent, or erased: the entry stays, empty, so another device drops its old copy.
  assert.equal(saveDraft(data, {sessionId: 'a', text: ''}, {known, now: at(3)}).text, '');
  assert.deepEqual(readDraft(data, 'a'), {text: '', at: '2026-11-03T10:00:00.000Z'});
  assert.equal(saveDraft(data, {sessionId: 'b', text: ' \n\t '}, {known, now: at(3)}).text, '', 'only spaces is no draft');
  assert.deepEqual([...draftIds(data)], []);
  // A chat that never had a draft gets no empty entry.
  saveDraft(data, {sessionId: 'c', text: ''}, {known, now: at(3)});
  assert.equal(readDraft(data, 'c'), null);
  // Constructor, toString: ids like any other, and never an entry that was not written.
  assert.equal(readDraft(data, 'constructor'), null);
  assert.equal(readDraft({drafts: {}}, '__proto__'), null);
});

test('only one\'s own chats hold a draft, and a draft has a size', () => {
  const data = {};
  for (const sessionId of ['other', '', null, undefined, 7, '__proto__']) assert.throws(() => saveDraft(data, {sessionId, text: 'x'}, {known}), (error) => error.status === 404, String(sessionId));
  for (const text of [undefined, null, 7, ['x'], {}]) assert.throws(() => saveDraft(data, {sessionId: 'a', text}, {known}), (error) => error.status === 400, String(text));
  assert.throws(() => saveDraft(data, {sessionId: 'a', text: 'x'.repeat(DRAFT_LIMITS.maxText + 1)}, {known}), (error) => error.status === 413 && /stays on this device only/.test(error.message));
  assert.equal(saveDraft(data, {sessionId: 'a', text: 'x'.repeat(DRAFT_LIMITS.maxText)}, {known}).text.length, DRAFT_LIMITS.maxText);
  assert.throws(() => saveDraft(undefined, undefined, {known}), (error) => error.status === 404);
});

test('the store stays bounded: gone chats, old empty entries and the oldest drafts go', () => {
  const data = {drafts: {gone: {text: 'old', at: '2026-01-01T00:00:00.000Z'}, a: {text: '', at: '2026-09-01T00:00:00.000Z'}, b: {text: '', at: '2026-11-01T00:00:00.000Z'}, c: {text: 'kept however old', at: '2020-01-01T00:00:00.000Z'}, broken: 'x', worse: {text: 7, at: 'x'}}};
  assert.deepEqual(Object.keys(draftsOf(data)), ['gone', 'a', 'b', 'c']);
  saveDraft(data, {sessionId: 'c', text: 'kept however old.'}, {known, now: at(11)});
  assert.deepEqual(Object.keys(data.drafts), ['b', 'c'], 'the chat that is gone and the empty entry of September are dropped');
  assert.deepEqual(draftsOf({drafts: ['x']}), {});
  assert.deepEqual(draftsOf(null), {});
  const many = new Set(Array.from({length: 6}, (_, i) => `s${i}`)), limits = {...DRAFT_LIMITS, maxDrafts: 3}, full = {};
  for (let i = 0; i < 6; i++) saveDraft(full, {sessionId: `s${i}`, text: `draft ${i}`}, {known: many, now: at(i + 1), limits});
  assert.deepEqual(Object.keys(full.drafts), ['s3', 's4', 's5']);
  // Writing an old chat again makes it the newest: it is not the one that goes.
  saveDraft(full, {sessionId: 's0', text: 'again'}, {known: many, now: () => '2026-10-01T00:00:00.000Z', limits});
  assert.deepEqual(Object.keys(full.drafts).sort(), ['s0', 's4', 's5']);
});

test('drafts are kept per person on the server, survive a restart, and show in the list of chats', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-drafts-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    const mount = (who, rows) => { const routes = new Map(); apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async () => ({events: []})})}, {storePath: join(root, who, 'state.json'), resumeTurns: false});
      return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; }; };
    const adaRows = [row('ada-1', 'Budget'), row('ada-new', 'New', {blank: true}), row('ada-sub', 'Helper', {parentSessionId: 'ada-1'}), row('ada-agent', 'Agent', {origin: 'subagent'})];
    let ada = mount('ada', adaRows); const grace = mount('grace', [row('grace-1', 'Lunch')]);
    assert.deepEqual(await ada('/api/workbench/draft?sessionId=ada-1'), {status: 200, draft: null});
    const saved = await ada('/api/workbench/draft', {sessionId: 'ada-1', text: 'Compare the two quotes, then'});
    assert.equal(saved.status, 200); assert.equal(saved.text, 'Compare the two quotes, then');
    // A new chat that is still empty holds a draft too.
    assert.equal((await ada('/api/workbench/draft', {sessionId: 'ada-new', text: 'First words'})).status, 200);
    // Not one's own chat, a sub-agent's chat: no draft is kept or read.
    for (const sessionId of ['grace-1', 'ada-sub', 'ada-agent', '__proto__']) {
      assert.equal((await ada('/api/workbench/draft', {sessionId, text: 'x'})).status, 404, sessionId);
      assert.equal((await ada(`/api/workbench/draft?sessionId=${sessionId}`)).status, 404, sessionId);
    }
    assert.equal((await grace('/api/workbench/draft?sessionId=ada-1')).status, 404);
    assert.equal((await ada('/api/workbench/draft')).status, 400);
    assert.equal((await ada('/api/workbench/draft', {sessionId: 'ada-1', text: 'x'.repeat(20001)})).status, 413);
    // A long text in an alphabet of three bytes a letter still fits the request.
    assert.equal((await ada('/api/workbench/draft', {sessionId: 'ada-new', text: '中'.repeat(20000)})).status, 200);
    await ada('/api/workbench/draft', {sessionId: 'ada-new', text: 'First words'});
    assert.deepEqual((await ada('/api/workbench/chats')).chats.map((chat) => [chat.id, chat.draft]), [['ada-1', true]]);
    assert.deepEqual((await grace('/api/workbench/chats')).chats.map((chat) => [chat.id, chat.draft]), [['grace-1', false]]);
    // Another device is another page on the same dsh; a restart reads the same store.
    ada = mount('ada', adaRows);
    assert.equal((await ada('/api/workbench/draft?sessionId=ada-1')).draft.text, 'Compare the two quotes, then');
    assert.equal(JSON.parse(await readFile(join(root, 'ada', 'state.json'), 'utf8')).drafts['ada-new'].text, 'First words');
    // Sent: the server remembers it is empty now.
    assert.equal((await ada('/api/workbench/draft', {sessionId: 'ada-1', text: ''})).text, '');
    assert.equal((await ada('/api/workbench/draft?sessionId=ada-1')).draft.text, '');
    assert.deepEqual((await ada('/api/workbench/chats')).chats.map((chat) => chat.draft), [false]);
    await assert.rejects(readFile(join(root, 'grace', 'state.json'), 'utf8'), {code: 'ENOENT'}, 'a refused draft writes nothing');
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a device takes the server\'s draft only when it has no change of its own', async () => {
  let client; const code = await readFile(new URL('./client.js', import.meta.url), 'utf8');
  vm.runInNewContext(code, {window: {__ModuleLoader__: {load: (definition) => client = definition.factory(() => ({createElement: () => null}))}}});
  const choice = (local, synced, server) => client.draftChoice({local, synced, server});
  const entry = (text) => ({text, at: '2026-11-11T10:00:00.000Z'});
  // Nothing typed here, a draft on the server: it comes back.
  assert.equal(choice('', undefined, entry('from the phone')), 'adopt');
  assert.equal(choice('', '', entry('from the phone')), 'adopt');
  // The same text on both sides: nothing to do.
  assert.equal(choice('same', undefined, entry('same')), 'same');
  assert.equal(choice('', undefined, null), 'same');
  assert.equal(choice('', 'old', entry('')), 'same');
  // Unchanged here since the last exchange, changed elsewhere: the newer text wins.
  assert.equal(choice('abc', 'abc', entry('abcdef')), 'adopt');
  // Unchanged here, emptied elsewhere (it was sent from the other device): it goes here too.
  assert.equal(choice('abc', 'abc', entry('')), 'clear');
  // Changed here since the last exchange: what is on this screen is kept, and sent to the server.
  assert.equal(choice('abc and more', 'abc', entry('abcdef')), 'push');
  assert.equal(choice('abc and more', 'abc', entry('')), 'push');
  assert.equal(choice('typed offline', undefined, entry('other')), 'push');
  // The server holds nothing about this chat (a new chat, or its entry was dropped): never a reason to erase.
  assert.equal(choice('abc', 'abc', null), 'push');
  assert.equal(choice('abc', undefined, null), 'push');
  // The device remembers a print of the text it exchanged, not the text.
  assert.equal(client.draftPrint('abc'), client.draftPrint('abc'));
  assert.notEqual(client.draftPrint('abc'), client.draftPrint('abd'));
  assert.notEqual(client.draftPrint('ab'), client.draftPrint('ba'));
  assert(client.draftPrint('x'.repeat(20000)).length < 30);
  // An entry that is not one is read as nothing.
  assert.equal(choice('abc', 'abc', {text: 7}), 'push');
});
