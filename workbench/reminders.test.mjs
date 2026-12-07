/** Reminders on chats: when they are due, whose they are, and what the feed tells. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply, feedView} from './index.js';
import {REMINDER_LIMITS, changeReminders, dueFor, dueNotices, instantOf, remindersOf, remindersView, wallClock, zoneOf} from './reminders.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const at = (iso) => Date.parse(iso);
const known = new Set(['a', 'b', 'c']);

test('"in an hour", "tomorrow morning" and "next week" are worked out on the clocks of the person', () => {
  // Tuesday 10 November 2026, 22:30 in Paris (21:30 UTC).
  const now = at('2026-11-10T21:30:00Z');
  assert.equal(dueFor('hour', {now}), '2026-11-10T22:30:00.000Z');
  assert.equal(dueFor('tomorrow', {now, zone: 'Europe/Paris'}), '2026-11-11T08:00:00.000Z', '09:00 in Paris, in winter');
  assert.equal(dueFor('tomorrow', {now, zone: 'UTC'}), '2026-11-11T09:00:00.000Z');
  // In Tokyo it is already Wednesday morning: tomorrow is Thursday.
  assert.equal(dueFor('tomorrow', {now, zone: 'Asia/Tokyo'}), '2026-11-12T00:00:00.000Z');
  // In Los Angeles it is still Tuesday afternoon.
  assert.equal(dueFor('tomorrow', {now, zone: 'America/Los_Angeles'}), '2026-11-11T17:00:00.000Z');
  assert.equal(dueFor('week', {now, zone: 'Europe/Paris'}), '2026-11-16T08:00:00.000Z', 'the next Monday');
  // From a Monday, next week is the Monday after; from a Sunday, it is the next day.
  assert.equal(dueFor('week', {now: at('2026-11-16T07:00:00Z'), zone: 'Europe/Paris'}), '2026-11-23T08:00:00.000Z');
  assert.equal(dueFor('week', {now: at('2026-11-15T12:00:00Z'), zone: 'Europe/Paris'}), '2026-11-16T08:00:00.000Z');
  // Across the end of a month and of a year.
  assert.equal(dueFor('tomorrow', {now: at('2026-12-31T15:00:00Z'), zone: 'Europe/Paris'}), '2027-01-01T08:00:00.000Z');
  assert.equal(dueFor('week', {now: at('2026-12-30T15:00:00Z'), zone: 'Europe/Paris'}), '2027-01-04T08:00:00.000Z');
  // Across a clock change: the night summer time starts (29 March 2026) and ends (25 October 2026) in Paris.
  assert.equal(dueFor('tomorrow', {now: at('2026-03-28T12:00:00Z'), zone: 'Europe/Paris'}), '2026-03-29T07:00:00.000Z');
  assert.equal(dueFor('tomorrow', {now: at('2026-10-24T12:00:00Z'), zone: 'Europe/Paris'}), '2026-10-25T08:00:00.000Z');
  // A zone nobody knows is read as UTC, and never throws.
  for (const zone of [undefined, null, '', 'Mars/Olympus', 5, 'x'.repeat(80)]) assert.equal(dueFor('tomorrow', {now, zone}), '2026-11-11T09:00:00.000Z', String(zone));
  assert.equal(zoneOf('Europe/Paris'), 'Europe/Paris');
  assert.deepEqual(wallClock(now, 'Europe/Paris'), {year: 2026, month: 11, day: 10, hour: 22, minute: 30, weekday: 2});
  assert.equal(new Date(instantOf({year: 2026, month: 7, day: 32, hour: 9}, 'Europe/Paris')).toISOString(), '2026-08-01T07:00:00.000Z', 'a day past the end of the month is in the next one');
  // 02:30 does not exist the night the clocks go forward: the hour beside it is given, and nothing throws.
  assert(['2026-03-29T00:30:00.000Z', '2026-03-29T01:30:00.000Z'].includes(new Date(instantOf({year: 2026, month: 3, day: 29, hour: 2, minute: 30}, 'Europe/Paris')).toISOString()));
});

test('a chosen time must be a date, still to come, and within a year', () => {
  const now = at('2026-11-10T21:30:00Z');
  assert.equal(dueFor('at', {now, at: '2026-11-12T14:15:00+01:00'}), '2026-11-12T13:15:00.000Z');
  assert.equal(dueFor('at', {now, at: '2026-11-10T21:29:30Z'}), '2026-11-10T21:29:30.000Z', 'a minute of grace between two clocks');
  assert.throws(() => dueFor('at', {now, at: '2026-11-10T21:00:00Z'}), /still to come/);
  assert.throws(() => dueFor('at', {now, at: '2028-01-01T00:00:00Z'}), /within a year/);
  for (const bad of [undefined, null, '', 'soon', 5, {}, 'x'.repeat(50)]) assert.throws(() => dueFor('at', {now, at: bad}), /Choose a date and a time/);
  for (const bad of [undefined, 'never', 'constructor', 5]) assert.throws(() => dueFor(bad, {now}), /Choose when/);
});

test('a reminder is set on one\'s own chat, one per chat, moved to later, and ended', () => {
  const data = {marks: {pins: {a: 'x'}}};
  let clock = at('2026-11-10T21:30:00Z'), n = 0;
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  assert.deepEqual(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', note: '  Call   Grace\nback '}, options), {reminder: {id: 'id1', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', note: 'Call Grace back'}});
  assert.deepEqual(data.reminders, [{id: 'id1', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', createdAt: '2026-11-10T21:30:00.000Z', note: 'Call Grace back'}]);
  assert.deepEqual(data.marks, {pins: {a: 'x'}}, 'the marks are untouched');
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'hour'}, options);
  // Set again on the same chat with no note in the request (the page did not know the reminder): it moves, keeps its id and its note.
  assert.deepEqual(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'week', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-16T08:00:00.000Z', note: 'Call Grace back'});
  // Set again with an empty note: the note is removed.
  assert.deepEqual(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', note: ''}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-10T22:30:00.000Z', note: ''});
  assert.deepEqual(data.reminders.map((item) => [item.id, item.sessionId, 'note' in item]), [['id2', 'b', false], ['id1', 'a', false]]);
  // Later keeps the note and the chat.
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', note: 'Keep me'}, options);
  clock = at('2026-11-10T23:00:00Z');
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'week', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-16T08:00:00.000Z', note: 'Keep me'});
  assert.deepEqual(changeReminders(data, {action: 'reminder.done', id: 'id2'}, options), {reminder: {id: 'id2', sessionId: 'b', done: true}});
  assert.deepEqual(data.reminders.map((item) => item.id), ['id1']);
  changeReminders(data, {action: 'reminder.done', id: 'id1'}, options);
  assert.equal('reminders' in data, false, 'a store without reminders holds no empty list');
});

test('what is not the person\'s, not text, too long or too many is refused, and nothing is written', () => {
  const data = {};
  const options = {known, now: () => at('2026-11-10T21:30:00Z')};
  for (const sessionId of ['other', '__proto__', 'constructor', null, undefined, 5]) assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId, when: 'hour'}, options), (error) => error.status === 404, String(sessionId));
  assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', note: 5}, options), /A note must be text/);
  assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', note: 'x'.repeat(201)}, options), /at most 200 characters/);
  assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'someday'}, options), /Choose when/);
  assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2020-01-01T00:00:00Z'}, options), /still to come/);
  for (const id of ['nope', null, undefined, {}]) for (const action of ['reminder.done', 'reminder.later']) assert.throws(() => changeReminders(data, {action, id, when: 'hour'}, options), (error) => error.status === 404);
  assert.throws(() => changeReminders(data, {action: 'reminder.rename'}, options), /Unknown reminder action/);
  assert.throws(() => changeReminders(data, null, options), /Unknown reminder action/);
  assert.deepEqual(data, {});
  // The limit is per person and counts the chats that still exist.
  const limits = {...REMINDER_LIMITS, maxReminders: 2};
  const full = {reminders: [{id: 'gone', sessionId: 'deleted-chat', dueAt: '2026-11-11T00:00:00Z'}, 'broken', {id: 'bad', sessionId: 'a', dueAt: 'never'}]};
  assert.equal(remindersOf(full).length, 1);
  changeReminders(full, {action: 'reminder.set', sessionId: 'a', when: 'hour'}, {...options, limits});
  changeReminders(full, {action: 'reminder.set', sessionId: 'b', when: 'hour'}, {...options, limits});
  assert.deepEqual(full.reminders.map((item) => item.sessionId), ['a', 'b'], 'the reminder of a chat that is gone was dropped');
  assert.throws(() => changeReminders(full, {action: 'reminder.set', sessionId: 'c', when: 'hour'}, {...options, limits}), (error) => error.status === 409 && /at most 2 reminders/.test(error.message));
  // Moving one that exists is not one more.
  changeReminders(full, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow'}, {...options, limits});
  assert.equal(full.reminders.length, 2);
  assert.deepEqual(remindersOf(null), []); assert.deepEqual(remindersOf({reminders: 'broken'}), []);
});

test('Today lists the due reminders first, then those to come, and the feed names the due ones', () => {
  const reminders = [
    {id: 'r3', sessionId: 'c', dueAt: '2026-11-12T09:00:00.000Z'},
    {id: 'r1', sessionId: 'a', dueAt: '2026-11-10T09:00:00.000Z', note: 'Call Grace'},
    {id: 'r2', sessionId: 'b', dueAt: '2026-11-10T20:00:00.000Z'},
    {id: 'r4', sessionId: 'gone', dueAt: '2026-11-10T09:00:00.000Z'},
    {id: 'r5', sessionId: 'a', dueAt: '2026-11-11T09:00:00.000Z', note: {odd: true}},
  ];
  const view = remindersView({rows: [{id: 'a', title: 'Budget'}, {id: 'b', title: ''}, {id: 'c', title: 'Trip'}], reminders, now: at('2026-11-10T20:00:00Z')});
  assert.deepEqual(view.due.map((item) => [item.id, item.title, item.note]), [['r1', 'Budget', 'Call Grace'], ['r2', '', '']]);
  assert.deepEqual(view.upcoming.map((item) => [item.id, item.note]), [['r5', ''], ['r3', '']]);
  assert.deepEqual(view.choices.map((choice) => choice.id), ['hour', 'tomorrow', 'week']);
  assert.deepEqual(view.limits, {maxReminders: 50, maxNote: 200});
  const notices = dueNotices(view);
  assert.deepEqual(notices.map((item) => [item.sessionId, item.title, item.message, item.dueAt]), [['a', 'Reminder: Budget', 'Call Grace', '2026-11-10T09:00:00.000Z'], ['b', 'Reminder: a chat', 'You asked to be reminded of this chat.', '2026-11-10T20:00:00.000Z']]);
  assert(notices.every((item) => /^reminder:r\d:[a-z0-9]+$/.test(item.id) && item.id.length <= 60));
  // The same reminder moved to later has another id when it is due again.
  const moved = dueNotices(remindersView({rows: [{id: 'a', title: 'Budget'}], reminders: [{...reminders[1], dueAt: '2026-11-10T19:00:00.000Z'}], now: at('2026-11-10T20:00:00Z')}));
  assert.notEqual(moved[0].id, notices[0].id);
  // In the feed: titles and notes are cleaned like every other title, and nothing is there without a due reminder.
  const feed = feedView({reminders: [{id: 'reminder:r1:x', sessionId: 'a', title: 'Reminder: deploy with TOKEN=abc123def456ghi', message: 'note', dueAt: '2026-11-10T09:00:00.000Z'}]});
  assert.deepEqual(feed.reminders, [{id: 'reminder:r1:x', sessionId: 'a', title: 'Reminder: deploy with TOKEN=[removed]', message: 'note', dueAt: '2026-11-10T09:00:00.000Z'}]);
  assert.equal('reminders' in feedView({}), false);
});

test('reminders are kept per person, survive a restart, and reach the feed, the open pages and the count of Today when due', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminders-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    const mount = (who, rows) => { const routes = new Map(); apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async () => ({events: []})})}, {storePath: join(root, who, 'state.json'), resumeTurns: false});
      return async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; }; };
    const adaRows = [row('ada-1', 'Budget'), row('ada-2', 'Trip'), row('ada-sub', 'Helper', {parentSessionId: 'ada-1'})];
    let ada = mount('ada', adaRows); const grace = mount('grace', [row('grace-1', 'Lunch')]);
    const soon = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const set = await ada('/api/workbench/act', {action: 'reminder.set', sessionId: 'ada-1', when: 'at', at: soon, note: 'Ask about the quote'});
    assert.equal(set.status, 200); assert.equal(set.reminder.dueAt, soon); assert.match(set.reminder.id, /^[0-9a-f]{12}$/);
    // Another person's chat and a sub-agent's chat take no reminder; nobody ends a reminder that is not theirs.
    for (const [as, sessionId] of [[grace, 'ada-1'], [ada, 'grace-1'], [ada, 'ada-sub']]) assert.equal((await as('/api/workbench/act', {action: 'reminder.set', sessionId, when: 'hour'})).status, 404, sessionId);
    assert.equal((await grace('/api/workbench/act', {action: 'reminder.done', id: set.reminder.id})).status, 404);
    assert.deepEqual((await grace('/api/workbench/reminders')).upcoming, []);
    // Not due yet: on Today as upcoming, and nowhere else.
    let list = await ada('/api/workbench/reminders');
    assert.deepEqual([list.due, list.upcoming.map((item) => [item.sessionId, item.title, item.note])], [[], [['ada-1', 'Budget', 'Ask about the quote']]]);
    assert.equal('reminders' in await ada('/api/workbench/feed'), false);
    assert.deepEqual((await ada('/api/workbench/pending')).reminders, []);
    assert.equal((await ada('/api/workbench/state')).remindersDue, 0);
    // A restart, and the time comes (a minute of grace lets a time just past be chosen).
    ada = mount('ada', adaRows);
    assert.equal((await ada('/api/workbench/reminders')).upcoming.length, 1);
    const past = new Date(Date.now() - 30_000).toISOString();
    await ada('/api/workbench/act', {action: 'reminder.later', id: set.reminder.id, when: 'at', at: past});
    list = await ada('/api/workbench/reminders');
    assert.deepEqual([list.due.map((item) => item.note), list.upcoming], [['Ask about the quote'], []]);
    const feed = await ada('/api/workbench/feed');
    assert.deepEqual(feed.reminders.map(({id, ...rest}) => rest), [{sessionId: 'ada-1', title: 'Reminder: Budget', message: 'Ask about the quote', dueAt: past}]);
    assert.deepEqual((await ada('/api/workbench/pending')).reminders, feed.reminders);
    assert.equal((await ada('/api/workbench/state')).remindersDue, 1);
    assert.equal('reminders' in await grace('/api/workbench/feed'), false);
    // Later: it leaves the feed until it is due again. Done: it is gone.
    await ada('/api/workbench/act', {action: 'reminder.later', id: set.reminder.id, when: 'tomorrow', zone: 'Europe/Paris'});
    assert.equal('reminders' in await ada('/api/workbench/feed'), false);
    assert.equal((await ada('/api/workbench/reminders')).upcoming.length, 1);
    assert.deepEqual((await ada('/api/workbench/act', {action: 'reminder.done', id: set.reminder.id})).reminder, {id: set.reminder.id, sessionId: 'ada-1', done: true});
    list = await ada('/api/workbench/reminders');
    assert.deepEqual([list.due, list.upcoming], [[], []]);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('an archived chat keeps its reminder, a chat that is gone loses it, and a list that could not be read drops nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminders-gone-'));
  try {
    const row = (sessionId, title) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}});
    let rows = [row('one', 'Budget'), row('two', 'Trip'), row('three', 'Lunch')];
    const registry = {list: () => [], archivedSessionIds: []};
    const routes = new Map();
    apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {}, workspaceRegistry: registry,
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async () => ({events: []})})}, {storePath: join(root, 'state.json'), resumeTurns: false});
    const call = async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; };
    const kept = async () => (JSON.parse(await readFile(join(root, 'state.json'), 'utf8')).reminders ?? []).map((item) => item.sessionId);
    const past = () => new Date(Date.now() - 30_000).toISOString();
    const ids = {};
    for (const sessionId of ['one', 'two', 'three']) ids[sessionId] = (await call('/api/workbench/act', {action: 'reminder.set', sessionId, when: 'at', at: past(), note: `About ${sessionId}`})).reminder.id;
    // Archived (dsh's own archive): the chat leaves the lists of Today, its reminder was asked for and stays.
    registry.archivedSessionIds = ['one'];
    assert.deepEqual((await call('/api/workbench/chats')).chats.map((chat) => chat.id).sort(), ['three', 'two']);
    assert.deepEqual((await call('/api/workbench/reminders')).due.map((item) => item.sessionId), ['one', 'two', 'three']);
    assert.deepEqual((await call('/api/workbench/feed')).reminders.map((item) => item.title), ['Reminder: Budget', 'Reminder: Trip', 'Reminder: Lunch']);
    assert.equal((await call('/api/workbench/state')).remindersDue, 3);
    assert.equal((await call('/api/workbench/act', {action: 'reminder.later', id: ids.one, when: 'hour'})).status, 200, 'and it can still be moved');
    assert.deepEqual((await kept()).sort(), ['one', 'three', 'two']);
    // The list of chats comes back empty (it could not be read): nothing is shown, nothing is dropped, nothing is set.
    const all = rows; rows = [];
    assert.deepEqual((await call('/api/workbench/reminders')).due, []);
    assert.equal((await call('/api/workbench/act', {action: 'reminder.set', sessionId: 'two', when: 'hour'})).status, 404);
    assert.equal((await call('/api/workbench/act', {action: 'reminder.done', id: ids.two})).status, 200, 'a reminder can be ended all the same');
    assert.deepEqual((await kept()).sort(), ['one', 'three']);
    // A chat that is gone: its reminder leaves Today, the feed and the count at once, and the store at the next change.
    rows = all.filter((item) => item.sessionId !== 'three');
    assert.deepEqual((await call('/api/workbench/reminders')).due.map((item) => item.sessionId), []);
    assert.equal('reminders' in await call('/api/workbench/feed'), false);
    assert.deepEqual((await call('/api/workbench/pending')).reminders, []);
    assert.equal((await call('/api/workbench/state')).remindersDue, 0);
    assert.equal((await call('/api/workbench/act', {action: 'reminder.done', id: ids.three})).status, 404);
    assert.deepEqual((await kept()).sort(), ['one', 'three'], 'a refused change writes nothing');
    assert.equal((await call('/api/workbench/act', {action: 'reminder.set', sessionId: 'two', when: 'hour'})).status, 200);
    assert.deepEqual((await kept()).sort(), ['one', 'two']);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('many reminders at once from several tabs: each is kept once, the limit holds, and the feed stays short', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminders-many-'));
  try {
    const rows = Array.from({length: 60}, (_, index) => ({sessionId: `chat-${index}`, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title: `Chat ${index}`}}}));
    const routes = new Map();
    apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: rows}), inspect: async () => ({events: []})})}, {storePath: join(root, 'state.json'), resumeTurns: false});
    const call = async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, {method: body ? 'POST' : 'GET', headers: body ? {'content-type': 'application/json'} : {}, body: body ? JSON.stringify(body) : undefined})); return {status: response.status, ...await response.json()}; };
    const kept = async () => JSON.parse(await readFile(join(root, 'state.json'), 'utf8')).reminders ?? [];
    // Sixty requests leave together, each for another chat, each due a little later than the one before.
    const base = Date.now() - 50_000;
    const answers = await Promise.all(rows.map((item, index) => call('/api/workbench/act', {action: 'reminder.set', sessionId: item.sessionId, when: 'at', at: new Date(base + index * 100).toISOString(), note: 'n'.repeat(REMINDER_LIMITS.maxNote)})));
    assert.deepEqual([answers.filter((answer) => answer.status === 200).length, answers.filter((answer) => answer.status === 409).length], [REMINDER_LIMITS.maxReminders, 60 - REMINDER_LIMITS.maxReminders]);
    assert.match(answers.find((answer) => answer.status === 409).error, /^Keep at most 50 reminders\. Mark one as done first\.$/);
    const list = await kept();
    assert.equal(list.length, REMINDER_LIMITS.maxReminders);
    assert.equal(new Set(list.map((item) => item.id)).size, list.length); assert.equal(new Set(list.map((item) => item.sessionId)).size, list.length);
    // All are due. Today lists every one; the feed (what the gate pushes) names the twenty due longest.
    const view = await call('/api/workbench/reminders');
    assert.equal(view.due.length, REMINDER_LIMITS.maxReminders);
    assert.deepEqual(view.due.map((item) => item.dueAt), [...view.due.map((item) => item.dueAt)].sort());
    const feed = await call('/api/workbench/feed');
    assert.deepEqual(feed.reminders.map((item) => item.sessionId), view.due.slice(0, 20).map((item) => item.sessionId));
    assert(feed.reminders.every((item) => item.id.length <= 60 && item.message.length <= 240));
    // "Later" pressed twice, and "Done" pressed twice, in two tabs at the same moment.
    const first = view.due[0];
    const later = await Promise.all([1, 2].map(() => call('/api/workbench/act', {action: 'reminder.later', id: first.id, when: 'hour'})));
    assert.deepEqual(later.map((answer) => answer.status), [200, 200]);
    assert((await kept()).filter((item) => item.id === first.id).length === 1 && Math.abs(Date.parse(later[1].reminder.dueAt) - Date.now() - 60 * 60_000) < 5000, 'one reminder, an hour from now, not two hours');
    const done = await Promise.all([1, 2].map(() => call('/api/workbench/act', {action: 'reminder.done', id: first.id})));
    assert.deepEqual(done.map((answer) => answer.status).sort(), [200, 404]);
    assert.equal((await kept()).length, REMINDER_LIMITS.maxReminders - 1);
    // A place is free again: one of the chats that was refused takes it.
    const refused = rows.find((item) => !list.some((kept) => kept.sessionId === item.sessionId));
    assert.equal((await call('/api/workbench/act', {action: 'reminder.set', sessionId: refused.sessionId, when: 'week', zone: 'Pacific/Auckland'})).status, 200);
  } finally { await rm(root, {recursive: true, force: true}); }
});
