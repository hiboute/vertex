import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {apply} from './index.js';
import {chatIds, tagChats, answerOf, bookmarksOf, bookmarksView, changeBookmarks, changeMarks, chatsView, marksOf, tagList, tagName, MARK_LIMITS} from './marks.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const known = new Set(['a', 'b', 'c']);

test('a tag is stored lower case, without "#", with dashes for spaces', () => {
  assert.equal(tagName('  #Work '), 'work');
  assert.equal(tagName('To Review'), 'to-review');
  assert.equal(tagName('été_2026'), 'été_2026');
  assert.throws(() => tagName(''), /empty/);
  assert.throws(() => tagName('#'), /empty/);
  assert.throws(() => tagName('a'.repeat(25)), /at most 24/);
  assert.throws(() => tagName('<b>'), /letters, digits/);
  assert.throws(() => tagName('a:b'), /letters, digits/);
  assert.throws(() => tagName(7), /text/);
  assert.deepEqual(tagList(['Work', '#work', 'home']), ['work', 'home']);
  assert.throws(() => tagList('work'), /list/);
  assert.throws(() => tagList(['a', 'b', 'c', 'd', 'e', 'f', 'g']), /at most 6 tags/);
});

test('pins and tags are set and removed, only on the person\'s own chats', () => {
  const data = {version: 1};
  assert.deepEqual(changeMarks(data, {action: 'chat.pin', sessionId: 'a'}, {known, now: () => '2026-11-11T10:00:00.000Z'}), {sessionId: 'a', pinned: true, tags: []});
  // Pinning twice keeps the first date.
  changeMarks(data, {action: 'chat.pin', sessionId: 'a'}, {known, now: () => '2026-11-12T10:00:00.000Z'});
  assert.equal(data.marks.pins.a, '2026-11-11T10:00:00.000Z');
  assert.deepEqual(changeMarks(data, {action: 'chat.tags', sessionId: 'a', tags: ['Work', 'urgent']}, {known}).tags, ['work', 'urgent']);
  assert.throws(() => changeMarks(data, {action: 'chat.pin', sessionId: 'other'}, {known}), (error) => error.status === 404);
  assert.throws(() => changeMarks(data, {action: 'chat.tags', sessionId: 'a', tags: ['no good']}, {known: new Set()}), (error) => error.status === 404);
  assert.throws(() => changeMarks(data, {action: 'chat.rename', sessionId: 'a'}, {known}), /Unknown chat action/);
  assert.throws(() => changeMarks(data, {action: 'chat.tags', sessionId: 'a', tags: ['<script>']}, {known}), /letters, digits/);
  assert.deepEqual(data.marks.tags.a, ['work', 'urgent'], 'a refused change leaves the tags as they were');
  assert.equal(changeMarks(data, {action: 'chat.unpin', sessionId: 'a'}, {known}).pinned, false);
  assert.deepEqual(changeMarks(data, {action: 'chat.tags', sessionId: 'a', tags: []}, {known}).tags, []);
  assert.deepEqual(data.marks, {pins: {}, tags: {}});
});

test('marks of chats that no longer exist are dropped, and the limits hold', () => {
  const data = {marks: {pins: {gone: '2026-01-01T00:00:00.000Z', a: '2026-01-02T00:00:00.000Z'}, tags: {gone: ['old'], b: ['keep']}}};
  changeMarks(data, {action: 'chat.pin', sessionId: 'c'}, {known});
  assert.deepEqual(Object.keys(data.marks.pins).sort(), ['a', 'c']);
  assert.deepEqual(data.marks.tags, {b: ['keep']});
  const many = new Set(Array.from({length: MARK_LIMITS.maxPins + 1}, (_, i) => `s${i}`));
  const full = {};
  for (const id of [...many].slice(0, MARK_LIMITS.maxPins)) changeMarks(full, {action: 'chat.pin', sessionId: id}, {known: many});
  assert.throws(() => changeMarks(full, {action: 'chat.pin', sessionId: `s${MARK_LIMITS.maxPins}`}, {known: many}), (error) => error.status === 409 && /at most 30 pinned/.test(error.message));
  assert.deepEqual(marksOf({marks: {pins: 'broken'}}), {pins: {}, tags: {}});
  assert.deepEqual(marksOf(null), {pins: {}, tags: {}});
});

test('Today lists pinned chats first, every tagged chat, and only the recent others', () => {
  const rows = [
    {id: 'old-pin', title: 'Old pinned', running: false, updatedAt: '2026-01-01T00:00:00Z'},
    {id: 'new-pin', title: 'New pinned', running: true, updatedAt: '2026-02-01T00:00:00Z'},
    {id: 'tagged', title: 'Old tagged', running: false, updatedAt: '2025-01-01T00:00:00Z'},
    {id: 'r1', title: 'Recent one', running: false, updatedAt: '2026-11-10T00:00:00Z'},
    {id: 'r2', title: 'Recent two', running: false, updatedAt: '2026-11-11T00:00:00Z'},
    {id: 'r3', title: 'Recent three', running: false, updatedAt: 1},
  ];
  const marks = {pins: {'old-pin': '2026-11-01T00:00:00Z', 'new-pin': '2026-11-05T00:00:00Z', missing: '2026-11-06T00:00:00Z'}, tags: {tagged: ['work'], 'new-pin': ['work', 'home']}};
  const view = chatsView({rows, marks, limits: {...MARK_LIMITS, maxRecent: 2}});
  assert.deepEqual(view.chats.map((chat) => chat.id), ['new-pin', 'old-pin', 'r2', 'r1', 'tagged']);
  assert.deepEqual(view.chats[0], {id: 'new-pin', title: 'New pinned', running: true, updatedAt: '2026-02-01T00:00:00.000Z', pinned: true, tags: ['work', 'home'], draft: false});
  assert.deepEqual(view.tags, [{name: 'work', count: 2}, {name: 'home', count: 1}]);
  assert.equal(view.limits.maxTagsPerChat, 6);
});

test('pins and tags are kept per person, survive a restart, and tag: only finds one\'s own', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-marks-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    // Each person has their own dsh, with its own store and its own chats.
    const mount = (who, rows) => { const routes = new Map(); apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async () => ({events: []})})}, {storePath: join(root, who, 'state.json'), resumeTurns: false});
      return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; }; };
    const adaRows = [row('ada-1', 'Budget'), row('ada-2', 'Trip'), row('ada-sub', 'Helper', {parentSessionId: 'ada-1'}), row('ada-blank', 'New', {blank: true})];
    let ada = mount('ada', adaRows); const grace = mount('grace', [row('grace-1', 'Lunch')]);
    assert.deepEqual(await ada('/api/workbench/act', {action: 'chat.pin', sessionId: 'ada-1'}), {status: 200, sessionId: 'ada-1', pinned: true, tags: []});
    assert.deepEqual((await ada('/api/workbench/act', {action: 'chat.tags', sessionId: 'ada-2', tags: ['Work', '#to review', 'work']})).tags, ['work', 'to-review']);
    // Not one's own chat, a sub-agent's chat, a blank chat: none can be marked.
    for (const sessionId of ['grace-1', 'ada-sub', 'ada-blank', '', null, '__proto__']) assert.equal((await ada('/api/workbench/act', {action: 'chat.pin', sessionId})).status, 404, String(sessionId));
    assert.equal((await grace('/api/workbench/act', {action: 'chat.tags', sessionId: 'ada-2', tags: ['mine']})).status, 404);
    // Bad tags are refused whole: nothing is half saved.
    for (const tags of [['ok', '<b>'], ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['x'.repeat(25)], 'work', [7], undefined]) assert.equal((await ada('/api/workbench/act', {action: 'chat.tags', sessionId: 'ada-2', tags})).status, 400, JSON.stringify(tags));
    const view = async (as) => (await as('/api/workbench/chats')).chats.map((chat) => `${chat.id}:${chat.pinned ? 'pin' : ''}:${chat.tags.join(',')}`);
    assert.deepEqual(await view(ada), ['ada-1:pin:', 'ada-2::work,to-review']);
    assert.deepEqual(await view(grace), ['grace-1::']);
    assert.deepEqual((await grace('/api/workbench/chats')).tags, []);
    // tag:name in the search: one's own tagged chats, in any case, with or without "#".
    for (const q of ['tag:work', 'tag:WORK', 'tag:#work', 'tag:work tag:to-review', 'tag:work trip']) assert.deepEqual((await ada(`/api/workbench/search?q=${encodeURIComponent(q)}`)).results.map((hit) => hit.sessionId), ['ada-2'], q);
    for (const q of ['tag:work budget', 'tag:wor', 'tag:work tag:home']) assert.deepEqual((await ada(`/api/workbench/search?q=${encodeURIComponent(q)}`)).results, [], q);
    assert.deepEqual((await grace('/api/workbench/search?q=tag%3Awork')).results, []);
    // The same store read by a new process (a restart, a deploy) still holds the marks.
    ada = mount('ada', adaRows);
    assert.deepEqual(await view(ada), ['ada-1:pin:', 'ada-2::work,to-review']);
    assert.deepEqual(JSON.parse(await readFile(join(root, 'ada', 'state.json'), 'utf8')).marks.tags, {'ada-2': ['work', 'to-review']});
    await assert.rejects(readFile(join(root, 'grace', 'state.json'), 'utf8'), {code: 'ENOENT'}, 'a refused mark writes nothing');
    // Unpin and an empty tag list take the marks away again.
    await ada('/api/workbench/act', {action: 'chat.unpin', sessionId: 'ada-1'}); await ada('/api/workbench/act', {action: 'chat.tags', sessionId: 'ada-2', tags: []});
    assert.deepEqual(JSON.parse(await readFile(join(root, 'ada', 'state.json'), 'utf8')).marks, {pins: {}, tags: {}});
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a chat whose id names something every object has is not pinned or tagged by that', () => {
  const ids = ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf'];
  const view = chatsView({rows: ids.map((id) => ({id, title: id, updatedAt: '2026-11-10T00:00:00Z'})), marks: marksOf({})});
  assert.deepEqual(view.chats.map((chat) => [chat.pinned, chat.tags]), ids.map(() => [false, []]));
  assert.deepEqual(view.tags, []);
  // Such a chat can be pinned, tagged and unpinned like any other.
  const data = {}, mine = new Set(ids);
  assert.deepEqual(changeMarks(data, {action: 'chat.tags', sessionId: 'constructor', tags: []}, {known: mine}), {sessionId: 'constructor', pinned: false, tags: []});
  assert.deepEqual(changeMarks(data, {action: 'chat.pin', sessionId: 'constructor'}, {known: mine, now: () => '2026-11-10T00:00:00Z'}), {sessionId: 'constructor', pinned: true, tags: []});
  assert.deepEqual(changeMarks(data, {action: 'chat.tags', sessionId: 'toString', tags: ['work']}, {known: mine}), {sessionId: 'toString', pinned: false, tags: ['work']});
  assert.deepEqual(chatsView({rows: ids.map((id) => ({id, title: id, updatedAt: '2026-11-10T00:00:00Z'})), marks: marksOf(data)}).chats.filter((chat) => chat.pinned || chat.tags.length).map((chat) => chat.id), ['constructor', 'toString']);
  assert.equal(changeMarks(data, {action: 'chat.unpin', sessionId: 'constructor'}, {known: mine}).pinned, false);
});

const answers = [
  {seq: 1, type: 'user/message', data: {id: 'u1', content: [{type: 'text', text: 'Where is the report?'}]}},
  {seq: 2, type: 'assistant/message', time: 5, data: {message: {id: 'm1', content: [{type: 'text', text: 'The report is in\n\n**docs/report.md**.  TOKEN=abc123secret'}]}}},
  {seq: 3, type: 'assistant/message', data: {id: 'm2', content: [{type: 'text', text: 'x'.repeat(500)}]}},
];

test('a bookmark marks one answer of one\'s own chat, once, and keeps its first words', () => {
  const data = {marks: {pins: {a: '2026-01-02T00:00:00.000Z'}, tags: {b: ['keep']}}};
  assert.deepEqual(answerOf(answers, 'm1'), {text: 'The report is in\n\n**docs/report.md**.  TOKEN=abc123secret', time: 5});
  assert.equal(answerOf(answers, 'u1'), null, 'what the person wrote is not an answer');
  assert.deepEqual(changeBookmarks(data, {action: 'bookmark.add', sessionId: 'a', messageId: 'm1'}, {known, events: answers, now: () => '2026-11-11T10:00:00.000Z'}), {sessionId: 'a', messageId: 'm1', bookmarked: true});
  assert.deepEqual(data.marks.bookmarks, [{sessionId: 'a', messageId: 'm1', text: 'The report is in **docs/report.md**. TOKEN=[removed]', at: '2026-11-11T10:00:00.000Z'}]);
  // Marking twice keeps the first date; the pins and tags are untouched.
  changeBookmarks(data, {action: 'bookmark.add', sessionId: 'a', messageId: 'm1'}, {known, events: answers, now: () => '2026-11-12T10:00:00.000Z'});
  changeBookmarks(data, {action: 'bookmark.add', sessionId: 'a', messageId: 'm2'}, {known, events: answers, now: () => '2026-11-12T10:00:00.000Z'});
  assert.deepEqual(data.marks.bookmarks.map((item) => [item.messageId, item.at.slice(0, 10), item.text.length]), [['m1', '2026-11-11', 52], ['m2', '2026-11-12', 200]]);
  assert.deepEqual([data.marks.pins, data.marks.tags], [{a: '2026-01-02T00:00:00.000Z'}, {b: ['keep']}]);
  // Not one's chat, not an answer of this chat, no id: refused, and nothing changes.
  for (const [body, status] of [[{sessionId: 'other', messageId: 'm1'}, 404], [{sessionId: 'a', messageId: 'u1'}, 404], [{sessionId: 'a', messageId: 'nope'}, 404], [{sessionId: 'a'}, 400], [{sessionId: 'a', messageId: ''}, 400], [{sessionId: 'a', messageId: 7}, 400], [{sessionId: 'a', messageId: 'x'.repeat(201)}, 400]])
    assert.throws(() => changeBookmarks(data, {action: 'bookmark.add', ...body}, {known, events: answers}), (error) => error.status === status, JSON.stringify(body));
  assert.throws(() => changeBookmarks(data, {action: 'bookmark.rename', sessionId: 'a', messageId: 'm1'}, {known}), /Unknown bookmark action/);
  assert.equal(data.marks.bookmarks.length, 2);
  // A pin or a tag set afterwards keeps the bookmarks.
  changeMarks(data, {action: 'chat.pin', sessionId: 'b'}, {known});
  assert.equal(data.marks.bookmarks.length, 2);
  // The list: the latest first, with the title of the chat; a chat that is gone is not listed.
  const view = bookmarksView({rows: [{id: 'a', title: 'Budget'}], bookmarks: [...bookmarksOf(data), {sessionId: 'gone', messageId: 'm9', text: 'old', at: '2026-12-01T00:00:00Z'}]});
  assert.deepEqual(view.bookmarks.map((item) => [item.messageId, item.title]), [['m2', 'Budget'], ['m1', 'Budget']]);
  assert.equal(view.limits.maxBookmarks, 200);
  assert.deepEqual(changeBookmarks(data, {action: 'bookmark.remove', sessionId: 'a', messageId: 'm1'}, {known}), {sessionId: 'a', messageId: 'm1', bookmarked: false});
  changeBookmarks(data, {action: 'bookmark.remove', sessionId: 'a', messageId: 'm2'}, {known});
  assert.deepEqual(Object.keys(data.marks).sort(), ['pins', 'tags'], 'no empty list is left in the store');
});

test('bookmarks of chats that no longer exist are dropped, and the limit holds', () => {
  const data = {marks: {bookmarks: [{sessionId: 'gone', messageId: 'm1', text: 'old', at: '2026-01-01T00:00:00Z'}, {sessionId: 'a', messageId: 'm1', text: 'kept', at: '2026-01-02T00:00:00Z'}, 'broken', {sessionId: 'a'}]}};
  assert.equal(bookmarksOf(data).length, 2);
  changeMarks(data, {action: 'chat.pin', sessionId: 'a'}, {known});
  assert.deepEqual(data.marks.bookmarks.map((item) => item.sessionId), ['a']);
  assert.deepEqual(bookmarksOf({marks: {bookmarks: 'broken'}}), []);
  assert.deepEqual(bookmarksOf(null), []);
  const limits = {...MARK_LIMITS, maxBookmarks: 2};
  changeBookmarks(data, {action: 'bookmark.add', sessionId: 'a', messageId: 'm2'}, {known, events: answers, limits});
  assert.throws(() => changeBookmarks(data, {action: 'bookmark.add', sessionId: 'b', messageId: 'm1'}, {known, events: answers, limits}), (error) => error.status === 409 && /at most 2 bookmarks/.test(error.message));
  // Marking again an answer that is already marked is not a new bookmark.
  assert.equal(changeBookmarks(data, {action: 'bookmark.add', sessionId: 'a', messageId: 'm2'}, {known, events: answers, limits}).bookmarked, true);
});

test('bookmarks are kept per person, read from the chat itself, and survive a restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-bookmarks-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    const inspected = [];
    const mount = (who, rows) => { const routes = new Map(); apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async (id) => { inspected.push(id); return {events: id === 'ada-1' ? answers : []}; }})}, {storePath: join(root, who, 'state.json'), resumeTurns: false});
      return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; }; };
    const adaRows = [row('ada-1', 'Budget'), row('ada-2', 'Trip'), row('ada-sub', 'Helper', {parentSessionId: 'ada-1'})];
    let ada = mount('ada', adaRows); const grace = mount('grace', [row('grace-1', 'Lunch')]);
    assert.deepEqual(await ada('/api/workbench/act', {action: 'bookmark.add', sessionId: 'ada-1', messageId: 'm1'}), {status: 200, sessionId: 'ada-1', messageId: 'm1', bookmarked: true});
    // Another person's chat, a sub-agent's chat, an answer of another chat: none can be marked, and no other chat is read.
    for (const [as, sessionId, messageId] of [[grace, 'ada-1', 'm1'], [ada, 'grace-1', 'm1'], [ada, 'ada-sub', 'm1'], [ada, 'ada-2', 'm1'], [ada, '__proto__', 'm1'], [ada, null, 'm1']]) assert.equal((await as('/api/workbench/act', {action: 'bookmark.add', sessionId, messageId})).status, 404, `${sessionId}`);
    assert.deepEqual(inspected, ['ada-1', 'ada-2']);
    const list = async (as) => (await as('/api/workbench/bookmarks')).bookmarks.map((item) => `${item.sessionId}/${item.messageId}:${item.title}:${item.text.slice(0, 13)}`);
    assert.deepEqual(await list(ada), ['ada-1/m1:Budget:The report is']);
    assert.deepEqual(await list(grace), []);
    ada = mount('ada', adaRows);
    assert.deepEqual(await list(ada), ['ada-1/m1:Budget:The report is']);
    assert.equal((await ada('/api/workbench/act', {action: 'bookmark.remove', sessionId: 'ada-1', messageId: 'm1'})).bookmarked, false);
    assert.deepEqual(await list(ada), []);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('one tag is added to several chats, or taken off them, each chat settled on its own', () => {
  const data = {marks: {pins: {a: '2026-01-02T00:00:00.000Z'}, tags: {a: ['work'], b: ['t1', 't2', 't3', 't4', 't5', 't6'], gone: ['old']}, bookmarks: [{sessionId: 'a', messageId: 'm1', text: 'kept', at: '2026-01-02T00:00:00Z'}]}};
  assert.deepEqual(tagChats(data, {sessionIds: ['a', 'b', 'c', 'other', 'a'], tag: '#To Review'}, {known}), {tag: 'to-review', done: ['a', 'c'], failed: [{id: 'b', reason: 'It already has 6 tags.'}, {id: 'other', reason: 'It is not one of your chats.'}]});
  assert.deepEqual(data.marks.tags, {a: ['work', 'to-review'], b: ['t1', 't2', 't3', 't4', 't5', 't6'], c: ['to-review']});
  assert.deepEqual([data.marks.pins, data.marks.bookmarks.length], [{a: '2026-01-02T00:00:00.000Z'}, 1], 'pins and bookmarks are untouched');
  // A chat that already has the tag counts as done, and is not given it twice.
  assert.deepEqual(tagChats(data, {sessionIds: ['a'], tag: 'work'}, {known}).done, ['a']);
  assert.deepEqual(data.marks.tags.a, ['work', 'to-review']);
  // Taking a tag off: a chat without it is done too, and a chat left without a tag holds none.
  assert.deepEqual(tagChats(data, {sessionIds: ['a', 'b', 'c'], tag: 'to-review', remove: true}, {known}), {tag: 'to-review', done: ['a', 'b', 'c'], failed: []});
  assert.deepEqual(data.marks.tags, {a: ['work'], b: ['t1', 't2', 't3', 't4', 't5', 't6']});
  // A bad tag or a bad list refuses everything.
  const before = JSON.stringify(data);
  for (const body of [{sessionIds: ['a'], tag: '<b>'}, {sessionIds: ['a'], tag: ''}, {sessionIds: ['a']}, {sessionIds: [], tag: 'x'}, {sessionIds: 'a', tag: 'x'}, {sessionIds: ['a', 7], tag: 'x'}, {sessionIds: [''], tag: 'x'}, {tag: 'x'}, undefined])
    assert.throws(() => tagChats(data, body, {known}), (error) => error.status === 400, JSON.stringify(body));
  assert.equal(JSON.stringify(data), before);
  assert.throws(() => chatIds(Array.from({length: 101}, (_, i) => `s${i}`)), /at most 100 chats/);
  assert.equal(chatIds(Array.from({length: 100}, (_, i) => `s${i}`)).length, 100);
  const few = {...MARK_LIMITS, maxTagged: 2};
  assert.deepEqual(tagChats(data, {sessionIds: ['c', 'a'], tag: 'late'}, {known, limits: few}).failed, [{id: 'c', reason: 'Too many chats carry a tag.'}]);
});

test('several chats are archived together through dsh\'s own archive, and restored', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-bulk-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    const rows = [row('one', 'One'), row('two', 'Two', {running: true}), row('three', 'Three'), row('stuck', 'Stuck'), row('sub', 'Helper', {parentSessionId: 'one'})];
    const archived = new Set(), calls = [];
    const registry = {list: () => [], get archivedSessionIds() { return [...archived]; },
      archiveSession: async (id, options) => { calls.push(['archive', id, options]); if (id === 'stuck') throw new Error('The archive could not be written. TOKEN=abc123secret'); archived.add(id); },
      unarchiveSession: async (id) => { calls.push(['restore', id]); archived.delete(id); }};
    const mount = (workspaceRegistry) => { const routes = new Map(); apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {}, ...(workspaceRegistry ? {workspaceRegistry} : {}),
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async () => ({events: answers})})}, {storePath: join(root, 'state.json'), resumeTurns: false});
      return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; }; };
    const me = mount(registry);
    await me('/api/workbench/act', {action: 'chats.tag', sessionIds: ['one', 'two'], tag: 'done'});
    await me('/api/workbench/act', {action: 'chat.pin', sessionId: 'one'});
    await me('/api/workbench/act', {action: 'bookmark.add', sessionId: 'one', messageId: 'm1'});
    const listed = async () => (await me('/api/workbench/chats')).chats.map((chat) => chat.id);
    assert.deepEqual(await listed(), ['one', 'two', 'three', 'stuck']);
    assert.deepEqual(await me('/api/workbench/act', {action: 'chats.archive', sessionIds: ['one', 'two', 'stuck', 'sub', 'nobody']}), {status: 200, restored: false, done: ['one', 'two'],
      failed: [{id: 'stuck', reason: 'The archive could not be written. TOKEN=[removed]'}, {id: 'sub', reason: 'It is not one of your chats.'}, {id: 'nobody', reason: 'It is not one of your chats.'}]});
    // A running chat is stopped by the archive itself, and a chat that is not one's own is never passed on.
    assert.deepEqual(calls, [['archive', 'one', {stopActivity: true}], ['archive', 'two', {stopActivity: true}], ['archive', 'stuck', {stopActivity: true}]]);
    // The archived chats leave the lists; their pin, tags and bookmarks are kept for when they come back.
    assert.deepEqual(await listed(), ['three', 'stuck']);
    assert.deepEqual((await me('/api/workbench/chats')).tags, []);
    assert.deepEqual((await me('/api/workbench/bookmarks')).bookmarks, []);
    await me('/api/workbench/act', {action: 'chat.pin', sessionId: 'three'});
    assert.deepEqual(await me('/api/workbench/act', {action: 'chats.archive', restore: true, sessionIds: ['one', 'two']}), {status: 200, restored: true, done: ['one', 'two'], failed: []});
    assert.deepEqual((await me('/api/workbench/chats')).chats.map((chat) => [chat.id, chat.pinned, chat.tags.join()]), [['three', true, ''], ['one', true, 'done'], ['two', false, 'done'], ['stuck', false, '']]);
    assert.equal((await me('/api/workbench/bookmarks')).bookmarks.length, 1);
    for (const sessionIds of [[], 'one', [7], undefined, Array.from({length: 101}, (_, i) => `s${i}`)]) assert.equal((await me('/api/workbench/act', {action: 'chats.archive', sessionIds})).status, 400);
    // A host without the archive says so, and changes nothing.
    assert.deepEqual(await mount(null)('/api/workbench/act', {action: 'chats.archive', sessionIds: ['one']}), {status: 503, error: 'Archiving is not available on this host.'});
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('the page says what an action on several chats did, and finds the plain words of a bookmark', async () => {
  let client; const code = ((await readFile(new URL('./client.js', import.meta.url), 'utf8')) + '\n' + (await readFile(new URL('../today/client.js', import.meta.url), 'utf8')));
  vm.runInNewContext(code, {window: {__ModuleLoader__: {load: (definition) => client = Object.assign(client ?? {}, definition.factory(() => ({createElement: () => null})))}}});
  const titles = {a: 'Budget', b: 'Trip'};
  assert.equal(client.bulkNote('archived', {done: ['a', 'b'], failed: []}, titles), '2 chats archived.');
  assert.equal(client.bulkNote('archived', {done: ['a'], failed: [{id: 'b', reason: 'Its log is busy.'}]}, titles), '1 chat archived. 1 chat left as it was: Trip (Its log is busy).');
  assert.equal(client.bulkNote('tagged #x', {done: [], failed: [{id: 'a', reason: 'It already has 6 tags.'}, {id: 'b', reason: 'x'}, {id: 'c', reason: 'y'}, {id: 'd', reason: 'z'}]}, titles), '4 chats left as they were: Budget (It already has 6 tags), Trip (x), a chat (y) and 1 more.');
  assert.equal(client.bulkNote('archived', {}, titles), 'Nothing was changed.');
  // Markdown signs are not on screen: the words between them are what the page can look for.
  assert.equal(client.plainPiece('The report is in **docs/report.md**, second section.'), 'the report is in');
  assert.equal(client.plainPiece('## Plan\n\n1. `npm test` and then the long explanation of what follows'), 'and then the long explanation of what follows');
  assert.equal(client.plainPiece('**a** `b`'), '');
  assert.equal(client.plainPiece(null), '');
});
