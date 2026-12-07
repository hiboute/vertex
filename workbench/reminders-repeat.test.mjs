/** Reminders that repeat: every day, every week day or every week, on the clocks of the person. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply, feedView} from './index.js';
import {REMINDER_LIMITS, REMINDER_REPEATS, aheadNotices, changeReminders, dueNotices, lastTime, nextTime, remindersView, repeatOf, repeatWords, wallClock} from './reminders.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString();
const known = new Set(['a', 'b']);

test('the next time of a series keeps its hour on the clocks of the zone, across a clock change, a week end and a year', () => {
  // 09:00 in Paris, set on Friday 23 October 2026 (summer time: 07:00 UTC). The clocks go back on Sunday 25.
  const daily = {dueAt: '2026-10-23T07:00:00.000Z', anchor: '2026-10-23T07:00:00.000Z', zone: 'Europe/Paris', repeat: 'day'};
  assert.equal(iso(nextTime(daily, at('2026-10-23T07:00:00Z'))), '2026-10-24T07:00:00.000Z');
  assert.equal(iso(nextTime(daily, at('2026-10-24T07:00:00Z'))), '2026-10-25T08:00:00.000Z', 'still 09:00 in Paris, now in winter');
  assert.equal(iso(nextTime(daily, at('2026-10-23T06:00:00Z'))), '2026-10-23T07:00:00.000Z', 'before the series starts: its first time');
  assert.equal(iso(nextTime(daily, at('2027-10-30T12:00:00Z'))), '2027-10-31T08:00:00.000Z', 'a year later, with no long walk');
  const weekdays = {...daily, repeat: 'weekdays'};
  assert.equal(iso(nextTime(weekdays, at('2026-10-23T07:00:00Z'))), '2026-10-26T08:00:00.000Z', 'Friday to Monday');
  assert.equal(iso(nextTime(weekdays, at('2026-10-26T08:00:00Z'))), '2026-10-27T08:00:00.000Z');
  assert.equal(iso(nextTime({...daily, repeat: 'week'}, at('2026-10-23T07:00:00Z'))), '2026-10-30T08:00:00.000Z');
  assert.equal(iso(nextTime({...daily, repeat: 'week'}, at('2026-12-26T12:00:00Z'))), '2027-01-01T08:00:00.000Z');
  // Monday to Friday is the person's week: 00:30 on Saturday in Tokyo is still Friday in UTC, and is skipped.
  const tokyo = {dueAt: '2026-11-12T15:30:00.000Z', anchor: '2026-11-12T15:30:00.000Z', zone: 'Asia/Tokyo', repeat: 'weekdays'};
  assert.equal(iso(nextTime(tokyo, at('2026-11-12T15:30:00Z'))), '2026-11-15T15:30:00.000Z', 'Friday 00:30 in Tokyo, then Monday 00:30');
  // The last time at or before now.
  assert.equal(iso(lastTime(daily, at('2026-10-26T12:00:00Z'))), '2026-10-26T08:00:00.000Z');
  assert.equal(iso(lastTime(weekdays, at('2026-10-25T12:00:00Z'))), '2026-10-23T07:00:00.000Z', 'nothing on a week end');
  assert.equal(lastTime(daily, at('2026-10-22T12:00:00Z')), null);
  assert.deepEqual(REMINDER_REPEATS.map((item) => [item.id, item.text]), [['day', 'every day'], ['weekdays', 'every week day'], ['week', 'every week']]);
  for (const odd of [undefined, null, {}, {repeat: 'hourly'}, {repeat: 5}, {repeat: 'constructor'}]) assert.equal(repeatOf(odd), '');
});

test('Done on a repeating reminder moves it to its next time, Later keeps the hour of the series, Stop repeating keeps its next time only', () => {
  const data = {};
  let clock = at('2026-11-10T21:30:00Z'), n = 0; // Tuesday evening in Paris
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  const set = changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day', note: 'Stand-up'}, options);
  assert.deepEqual(set.reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', note: 'Stand-up', repeat: 'day'});
  assert.deepEqual(data.reminders, [{id: 'id1', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', createdAt: '2026-11-10T21:30:00.000Z', note: 'Stand-up', repeat: 'day', zone: 'Europe/Paris', anchor: '2026-11-11T08:00:00.000Z'}]);
  // Due on Wednesday, done at 10:00: Thursday 09:00 in Paris. It stays in the store, with its note.
  clock = at('2026-11-11T09:00:00Z');
  assert.deepEqual(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-12T08:00:00.000Z', note: 'Stand-up', repeat: 'day'});
  // Left due for three days, then done: the next time is after now, not the three that were missed.
  clock = at('2026-11-15T12:00:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options).reminder.dueAt, '2026-11-16T08:00:00.000Z');
  // Later (in an hour) moves this time only: once done, the series is at 09:00 again.
  clock = at('2026-11-16T08:10:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'hour'}, options).reminder.dueAt, '2026-11-16T09:10:00.000Z');
  assert.equal(data.reminders[0].anchor, '2026-11-11T08:00:00.000Z');
  clock = at('2026-11-16T09:15:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options).reminder.dueAt, '2026-11-17T08:00:00.000Z');
  // Done before its time skips that time.
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options).reminder.dueAt, '2026-11-18T08:00:00.000Z');
  // Set again with no word on repeating: it keeps repeating, from the new time. With "once", it no longer does.
  assert.deepEqual(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-16T10:15:00.000Z', note: 'Stand-up', repeat: 'day'});
  assert.equal(data.reminders[0].anchor, '2026-11-16T10:15:00.000Z');
  for (const once of ['', 'none']) {
    assert.equal('repeat' in changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', repeat: once}, options).reminder, false);
    assert.deepEqual(Object.keys(data.reminders[0]).sort(), ['createdAt', 'dueAt', 'id', 'note', 'sessionId']);
    // A zone this runtime does not know would become UTC without a word, and a series would fall on other days: refused.
    assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', repeat: 'week', zone: 'Mars/Olympus'}, options), /time zone of this device/);
    changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', repeat: 'week'}, options);
    assert.equal(data.reminders[0].zone, 'UTC');
  }
  // What is not a way to repeat is refused, and nothing changes.
  const before = JSON.stringify(data);
  for (const repeat of ['hourly', 5, {}, 'constructor']) assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', repeat}, options), /every day, every week day, every week, or once/);
  assert.equal(JSON.stringify(data), before);
  // Stop repeating keeps it for its next time, as a reminder told once. One that does not repeat is ended with Done, and says so.
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'hour'}, options);
  assert.throws(() => changeReminders(data, {action: 'reminder.stop', id: 'id2'}, options), (error) => error.status === 409 && /does not repeat/.test(error.message));
  assert.throws(() => changeReminders(data, {action: 'reminder.stop', id: 'nobody'}, options), (error) => error.status === 404);
  const held = data.reminders.find((item) => item.id === 'id1');
  assert.deepEqual([held.repeat, held.zone, typeof held.anchor, Date.parse(held.dueAt) > clock], ['week', 'UTC', 'string', true]);
  assert.deepEqual(changeReminders(data, {action: 'reminder.stop', id: 'id1'}, options), {reminder: {id: 'id1', sessionId: 'a', dueAt: held.dueAt, note: 'Stand-up'}});
  assert.deepEqual(data.reminders.find((item) => item.id === 'id1'), {id: 'id1', sessionId: 'a', dueAt: held.dueAt, createdAt: held.createdAt, note: 'Stand-up'}, 'the same time and note, and nothing of the series');
  assert.deepEqual(data.reminders.map((item) => item.id).sort(), ['id1', 'id2']);
  // It is a reminder told once now: stopping it again is refused, and Done ends it.
  assert.throws(() => changeReminders(data, {action: 'reminder.stop', id: 'id1'}, options), (error) => error.status === 409 && /does not repeat/.test(error.message));
  assert.deepEqual(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options), {reminder: {id: 'id1', sessionId: 'a', done: true}});
  assert.deepEqual(data.reminders.map((item) => item.id), ['id2']);
  // A repeating reminder is one of the 50 like any other.
  const limits = {...REMINDER_LIMITS, maxReminders: 1};
  assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', repeat: 'day'}, {...options, limits}), (error) => error.status === 409);
});

test('Stop repeating: what the gate keeps follows, and a series left due stays due under the id it was told with', () => {
  const rows = [{id: 'a', title: 'Budget'}], data = {};
  let clock = at('2026-11-10T21:30:00Z');
  const options = {known, now: () => clock, makeId: () => 'r1'};
  const view = () => remindersView({rows, reminders: data.reminders ?? [], now: clock}), ahead = () => aheadNotices(view(), data.reminders ?? []);
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day'}, options);
  const series = ahead();
  assert.deepEqual(series.map((item) => [item.dueAt, item.repeat, item.zone, item.anchor]), [['2026-11-11T08:00:00.000Z', 'day', 'Europe/Paris', '2026-11-11T08:00:00.000Z']]);
  // Stopped before its time: the gate is given the same time under the same id, with nothing of the series.
  changeReminders(data, {action: 'reminder.stop', id: 'r1'}, options);
  assert.deepEqual(ahead(), [{id: series[0].id, sessionId: 'a', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z'}]);
  assert.equal('repeat' in view().upcoming[0], false);
  // At its time it is told once, and never again the next mornings.
  clock = at('2026-11-11T08:00:30Z');
  const told = dueNotices(view())[0].id;
  assert.equal(told, series[0].id);
  clock = at('2026-11-14T08:00:30Z');
  assert.deepEqual([dueNotices(view()).map((item) => item.id), ahead()], [[told], []]);
  // A series left due for three days, then stopped: it stays due, at the time the feed names (the last one),
  // so its notice keeps its id and nothing is told again. Nothing more is to come.
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-15T08:00:00.000Z', zone: 'Europe/Paris', repeat: 'day'}, options);
  clock = at('2026-11-18T12:00:00Z');
  const before = dueNotices(view())[0].id;
  assert.equal(ahead()[0].dueAt, '2026-11-19T08:00:00.000Z');
  assert.deepEqual(changeReminders(data, {action: 'reminder.stop', id: 'r1'}, options).reminder, {id: 'r1', sessionId: 'a', dueAt: '2026-11-18T08:00:00.000Z', note: ''});
  assert.deepEqual([dueNotices(view()).map((item) => item.id), ahead(), view().due.length], [[before], [], 1]);
  clock = at('2026-11-19T08:00:30Z');
  assert.deepEqual(dueNotices(view()).map((item) => item.id), [before], 'the next morning is not a new time');
});

test('a repeating reminder says in words when it comes next, on the clocks of its own zone, and names a zone that is not the device\'s', () => {
  const paris = (repeat, anchor, extra = {}) => ({id: 'r', sessionId: 'a', dueAt: anchor, anchor, zone: 'Europe/Paris', repeat, ...extra});
  // Wednesday 11 November 2026, 09:00 in Paris, read on a device in Paris.
  assert.equal(repeatWords(paris('day', '2026-11-11T08:00:00.000Z'), 'Europe/Paris'), 'then every day at 09:00');
  assert.equal(repeatWords(paris('weekdays', '2026-11-11T08:00:00.000Z'), 'Europe/Paris'), 'then every week day at 09:00');
  assert.equal(repeatWords(paris('week', '2026-11-10T08:00:00.000Z'), 'Europe/Paris'), 'then every Tuesday at 09:00');
  assert.equal(repeatWords(paris('week', '2026-11-10T13:05:00.000Z'), 'Europe/Paris'), 'then every Tuesday at 14:05');
  // Daylight saving: the series stays at 09:00 in Paris in winter and in summer, and the words do not change with the day they are read,
  // nor with the time one of its times was moved to (Later moves `dueAt`, never the series).
  const winter = paris('day', '2027-03-20T08:00:00.000Z'), summer = {...winter, dueAt: new Date(nextTime(winter, at('2027-03-28T12:00:00Z'))).toISOString()};
  assert.deepEqual([summer.dueAt, wallClock(Date.parse(summer.dueAt), 'Europe/Paris').hour], ['2027-03-29T07:00:00.000Z', 9], 'an hour earlier in UTC after the change, still 09:00 in Paris');
  assert.deepEqual([repeatWords(winter, 'Europe/Paris'), repeatWords(summer, 'Europe/Paris'), repeatWords({...summer, dueAt: '2027-03-29T15:40:00.000Z'}, 'Europe/Paris')], Array(3).fill('then every day at 09:00'));
  // A series set in summer says its summer hour, which is its hour all year.
  assert.equal(repeatWords(paris('weekdays', '2026-07-01T07:00:00.000Z'), 'Europe/Paris'), 'then every week day at 09:00');
  // The day is the one on the clocks of the series: Monday 23:30 in New York is already Tuesday in UTC and in Paris.
  const late = {id: 'r', sessionId: 'a', dueAt: '2026-11-10T04:30:00.000Z', anchor: '2026-11-10T04:30:00.000Z', zone: 'America/New_York', repeat: 'week'};
  assert.equal(repeatWords(late, 'America/New_York'), 'then every Monday at 23:30');
  // Read on a device in another zone: the hour is still the one of the series, and its zone is named.
  assert.equal(repeatWords(late, 'Europe/Paris'), 'then every Monday at 23:30 (America/New_York time)');
  assert.equal(repeatWords(paris('week', '2026-11-10T08:00:00.000Z'), 'Asia/Tokyo'), 'then every Tuesday at 09:00 (Europe/Paris time)');
  // London shows the clocks of UTC in November, not in summer: it is another zone, and it is named.
  assert.equal(repeatWords({...paris('day', '2026-11-11T09:00:00.000Z'), zone: 'UTC'}, 'Europe/London'), 'then every day at 09:00 (UTC time)');
  // Two names of the same clocks are one zone: nothing is named.
  assert.equal(repeatWords({...paris('day', '2026-11-11T03:30:00.000Z'), zone: 'Asia/Kolkata'}, 'Asia/Calcutta'), 'then every day at 09:00');
  // A device that names no zone, or one nobody knows: the zone of the series is named, never guessed to be the device's.
  for (const device of [undefined, null, '', 'Mars/Olympus', 5, {}]) assert.equal(repeatWords(paris('day', '2026-11-11T08:00:00.000Z'), device), 'then every day at 09:00 (Europe/Paris time)', String(device));
  // A stored series with no zone, or a zone nobody knows, follows UTC (as its times do); one with no anchor starts from its time.
  assert.equal(repeatWords({id: 'r', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', repeat: 'day', zone: 'Mars/Olympus'}, 'UTC'), 'then every day at 08:00');
  assert.equal(repeatWords({id: 'r', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', repeat: 'week'}, 'Europe/Paris'), 'then every Wednesday at 08:00 (UTC time)');
  // Nothing for a reminder told once, a way to repeat nobody knows, or something that is not a reminder.
  for (const item of [{id: 'r', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z'}, paris('fortnight', '2026-11-11T08:00:00.000Z'), paris('day', 'never', {dueAt: 'never'}), null, undefined, 'text']) assert.equal(repeatWords(item, 'Europe/Paris'), '');
  // Today gives the words with each repeating reminder, for the zone of the device that reads; a reminder told once has none.
  const rows = [{id: 'a', title: 'Budget'}, {id: 'b', title: 'Trip'}], reminders = [paris('week', '2026-11-10T08:00:00.000Z'), {id: 'r2', sessionId: 'b', dueAt: '2026-11-20T08:00:00.000Z'}];
  const view = (zone) => remindersView({rows, reminders, now: at('2026-11-09T08:00:00Z'), zone}).upcoming.map((item) => item.then);
  assert.deepEqual([view('Europe/Paris'), view('Asia/Tokyo'), view()], [['then every Tuesday at 09:00', undefined], ['then every Tuesday at 09:00 (Europe/Paris time)', undefined], ['then every Tuesday at 09:00 (Europe/Paris time)', undefined]]);
});

test('Today says how a reminder repeats, and one left due is told again at each new time', () => {
  const rows = [{id: 'a', title: 'Budget'}, {id: 'b', title: 'Trip'}];
  const reminders = [
    {id: 'r1', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', anchor: '2026-11-11T08:00:00.000Z', zone: 'Europe/Paris', repeat: 'day', note: 'Stand-up'},
    {id: 'r2', sessionId: 'b', dueAt: '2026-11-20T08:00:00.000Z', repeat: 'fortnight'},
  ];
  const view = (now) => remindersView({rows, reminders, now: at(now)});
  const first = view('2026-11-11T08:00:30Z');
  assert.deepEqual(first.due.map((item) => [item.id, item.repeat, item.dueAt]), [['r1', 'day', '2026-11-11T08:00:00.000Z']]);
  assert.equal('repeat' in first.upcoming[0], false, 'a way to repeat nobody knows is not shown');
  assert.deepEqual(first.repeats.map((item) => item.id), ['day', 'weekdays', 'week']);
  const told = dueNotices(first)[0];
  // The id is the one the gate was given while it was still to come: told by either, it is told once.
  assert.equal(aheadNotices(view('2026-11-11T07:00:00Z')).find((item) => item.sessionId === 'a').id, told.id);
  assert.deepEqual(aheadNotices(view('2026-11-11T07:00:00Z')), [{id: told.id, sessionId: 'a', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z'}, {id: aheadNotices(first)[0].id, sessionId: 'b', title: 'Reminder: Trip', dueAt: '2026-11-20T08:00:00.000Z'}]);
  // Later the same day: the same thing. The next morning, still due since Wednesday: a new thing to tell.
  assert.equal(dueNotices(view('2026-11-11T20:00:00Z'))[0].id, told.id);
  const next = dueNotices(view('2026-11-12T08:00:10Z'))[0];
  assert.notEqual(next.id, told.id);
  assert.equal(next.dueAt, '2026-11-11T08:00:00.000Z', 'Today still says since when it is due');
  assert.equal(dueNotices(view('2026-11-12T19:00:00Z'))[0].id, next.id);
  // The feed gives the gate the times to come without the notes, cleaned like every title.
  const feed = feedView({ahead: [{id: 'reminder:r1:x', sessionId: 'a', title: 'Reminder: deploy with TOKEN=abc123def456ghi', dueAt: '2026-11-11T08:00:00.000Z', note: 'secret', message: 'secret'}]});
  assert.deepEqual(feed.ahead, [{id: 'reminder:r1:x', sessionId: 'a', title: 'Reminder: deploy with TOKEN=[removed]', dueAt: '2026-11-11T08:00:00.000Z'}]);
  assert.equal('ahead' in feedView({}), false);
  // With the stored reminders, a series says how it repeats. One that is due is listed with its next time,
  // under the id the feed will give that time.
  const mid = view('2026-11-11T20:00:00Z'), given = aheadNotices(mid, reminders);
  assert.deepEqual(given, [
    {id: dueNotices(view('2026-11-12T08:00:10Z'))[0].id, sessionId: 'a', title: 'Reminder: Budget', dueAt: '2026-11-12T08:00:00.000Z', repeat: 'day', zone: 'Europe/Paris', anchor: '2026-11-11T08:00:00.000Z'},
    {id: aheadNotices(first)[0].id, sessionId: 'b', title: 'Reminder: Trip', dueAt: '2026-11-20T08:00:00.000Z'},
  ]);
  assert.deepEqual(aheadNotices(view('2026-11-11T07:00:00Z'), reminders)[0], {id: told.id, sessionId: 'a', title: 'Reminder: Budget', dueAt: '2026-11-11T08:00:00.000Z', repeat: 'day', zone: 'Europe/Paris', anchor: '2026-11-11T08:00:00.000Z'});
  // Left due for days: still one entry, the time after the last one.
  assert.deepEqual(aheadNotices(view('2026-11-15T12:00:00Z'), reminders).map((item) => item.dueAt), ['2026-11-16T08:00:00.000Z', '2026-11-20T08:00:00.000Z']);
  // The feed passes the three fields on for a series, and nothing more.
  assert.deepEqual(feedView({ahead: [...given, {...given[1], id: 'reminder:r3:x', zone: 'UTC', anchor: 'x', note: 'secret'}]}).ahead, [given[0], given[1], {...given[1], id: 'reminder:r3:x'}]);
});

test('through the routes: a repeating reminder is set, done (it comes back), stopped, and a body of null is refused in plain words', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-repeat-'));
  try {
    const row = (sessionId, title) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}});
    const routes = new Map();
    apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: [row('one', 'Budget')]}), inspect: async () => ({events: []})})}, {storePath: join(root, 'state.json'), resumeTurns: false});
    const send = async (path, text) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, text === undefined ? {} : {method: 'POST', headers: {'content-type': 'application/json'}, body: text})); return {status: response.status, ...(await response.json())}; };
    const call = (path, body) => send(path, body === undefined ? undefined : JSON.stringify(body));
    const past = new Date(Date.now() - 30_000).toISOString();
    const set = await call('/api/workbench/act', {action: 'reminder.set', sessionId: 'one', when: 'at', at: past, zone: 'Europe/Paris', repeat: 'weekdays'});
    assert.deepEqual([set.status, set.reminder.repeat], [200, 'weekdays']);
    let list = await call('/api/workbench/reminders');
    assert.deepEqual(list.due.map((item) => [item.sessionId, item.repeat]), [['one', 'weekdays']]);
    // In words, for the zone of the device that asks: its own clocks, or the zone of the series named.
    const hour = ((shown) => `${String(shown.hour).padStart(2, '0')}:${String(shown.minute).padStart(2, '0')}`)(wallClock(Date.parse(past), 'Europe/Paris'));
    assert.deepEqual([list.due[0].then, (await call('/api/workbench/reminders?zone=Europe%2FParis')).due[0].then, (await call('/api/workbench/reminders?zone=Asia%2FTokyo')).due[0].then],
      [`then every week day at ${hour} (Europe/Paris time)`, `then every week day at ${hour}`, `then every week day at ${hour} (Europe/Paris time)`]);
    const dueFeed = await call('/api/workbench/feed');
    assert.equal(dueFeed.reminders.length, 1);
    // Due now: the feed tells this time, and gives the gate the next one of the series.
    assert.deepEqual(dueFeed.ahead.map((item) => [item.sessionId, item.repeat, item.zone, Date.parse(item.dueAt) > Date.now()]), [['one', 'weekdays', 'Europe/Paris', true]]);
    // Done: it is no longer due, and it is still there for its next time, which the feed gives the gate.
    const done = await call('/api/workbench/act', {action: 'reminder.done', id: set.reminder.id});
    assert.equal(done.status, 200); assert(Date.parse(done.reminder.dueAt) > Date.now() && Date.parse(done.reminder.dueAt) - Date.now() <= 3 * 86_400_000 + 3_600_000);
    list = await call('/api/workbench/reminders');
    assert.deepEqual([list.due, list.upcoming.map((item) => [item.id, item.repeat, item.dueAt])], [[], [[set.reminder.id, 'weekdays', done.reminder.dueAt]]]);
    const feed = await call('/api/workbench/feed');
    assert.equal('reminders' in feed, false);
    // With how it repeats, so the gate can tell each time of the series while this dsh is away.
    assert.deepEqual(feed.ahead.map(({id, anchor, ...rest}) => rest), [{sessionId: 'one', title: 'Reminder: Budget', dueAt: done.reminder.dueAt, repeat: 'weekdays', zone: 'Europe/Paris'}]);
    // The anchor of a series is on the minute: the minute of the time that was asked for.
    assert.equal(Date.parse(feed.ahead[0].anchor), Math.floor(Date.parse(past) / 60_000) * 60_000);
    assert.match(feed.ahead[0].id, new RegExp(`^reminder:${set.reminder.id}:[a-z0-9]+$`));
    // Stop repeating: it stays for its next time, told once, and the gate is given that time without the series.
    assert.deepEqual((await call('/api/workbench/act', {action: 'reminder.stop', id: set.reminder.id})).reminder, {id: set.reminder.id, sessionId: 'one', dueAt: done.reminder.dueAt, note: ''});
    list = await call('/api/workbench/reminders');
    assert.deepEqual([list.due, list.upcoming.map((item) => [item.id, item.dueAt, 'repeat' in item])], [[], [[set.reminder.id, done.reminder.dueAt, false]]]);
    assert.deepEqual((await call('/api/workbench/feed')).ahead, [{id: feed.ahead[0].id, sessionId: 'one', title: 'Reminder: Budget', dueAt: done.reminder.dueAt}]);
    assert.equal((await call('/api/workbench/act', {action: 'reminder.stop', id: set.reminder.id})).status, 409);
    assert.deepEqual((await call('/api/workbench/act', {action: 'reminder.done', id: set.reminder.id})).reminder, {id: set.reminder.id, sessionId: 'one', done: true});
    assert.equal('ahead' in await call('/api/workbench/feed'), false);
    // A body that is not an object (null, a list, a number, a text) is a request nobody can read: 400 and a sentence, never 500.
    for (const text of ['null', '[]', '5', '"reminder.done"', 'true']) {
      const answer = await send('/api/workbench/act', text);
      assert.deepEqual([answer.status, answer.error], [400, 'Send a JSON object.'], text);
    }
    assert.deepEqual((({status, error}) => [status, error])(await send('/api/workbench/act', '{')), [400, 'Invalid JSON.']);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('Done from a page that saw an older time of the series moves nothing: no time is skipped', () => {
  const data = {}, at = Date.parse('2026-11-12T08:05:00.000Z');
  let n = 0;
  let clock = at;
  const options = {known: new Set(['a']), now: () => clock, makeId: () => `id${++n}`};
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-12T08:06:00.000Z', repeat: 'day', zone: 'UTC'}, options);
  const seen = data.reminders[0].dueAt, later = options; clock = at + 120_000;
  // The first tab marks Thursday as done: Friday is next. The second tab still shows Thursday and says so.
  const first = changeReminders(data, {action: 'reminder.done', id: 'id1', dueAt: seen}, later).reminder.dueAt;
  assert.equal(first, '2026-11-13T08:06:00.000Z');
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1', dueAt: seen}, later).reminder.dueAt, first);
  assert.equal(data.reminders[0].dueAt, first);
  // With the time the page now shows, or with none (an older page), Done moves on as before.
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1', dueAt: first}, later).reminder.dueAt, '2026-11-14T08:06:00.000Z');
});

test('a series whose zone is not known is refused, never silently on the clocks of UTC; one set again without a zone keeps its own', () => {
  const data = {};
  let clock = at('2026-11-13T19:30:00Z'), n = 0; // Saturday 08:30 in Auckland, Friday evening in UTC
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  // A device that names no zone (''), or sends something that is not a name: the series would be on other days.
  for (const zone of ['', 5, {}, [], true, 'x'.repeat(65)]) {
    assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone, repeat: 'weekdays'}, options), (error) => error.status === 400 && /can not repeat/.test(error.message), JSON.stringify(zone));
  }
  assert.equal(data.reminders, undefined);
  // Once, the same device sets it: nothing repeats, so the zone only chooses the morning.
  assert.equal(changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow', zone: ''}, options).reminder.dueAt, '2026-11-14T09:00:00.000Z');
  // With its zone the series is on the days of the person: Sunday 09:00 there first (the time asked for), then Monday to Friday there.
  const set = changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Pacific/Auckland', repeat: 'weekdays'}, options);
  assert.equal(set.reminder.dueAt, '2026-11-14T20:00:00.000Z');
  const held = () => data.reminders.find((item) => item.sessionId === 'a');
  // Monday 09:00 in Auckland is Sunday evening in UTC: a week day there, told.
  assert.equal(iso(nextTime(held(), at(set.reminder.dueAt))), '2026-11-15T20:00:00.000Z');
  // Friday 09:00 there (Thursday in UTC), then nothing on their Saturday (Friday in UTC) and Sunday: Monday.
  assert.equal(iso(nextTime(held(), at('2026-11-18T21:00:00Z'))), '2026-11-19T20:00:00.000Z');
  assert.equal(iso(nextTime(held(), at('2026-11-19T20:00:00Z'))), '2026-11-22T20:00:00.000Z');
  assert.equal(iso(lastTime(held(), at('2026-11-22T19:59:00Z'))), '2026-11-19T20:00:00.000Z');
  // Set again with no word on the zone or on repeating (another client): the series stays on the clocks it had, morning included.
  clock = at('2026-11-16T03:00:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow'}, options).reminder.dueAt, '2026-11-16T20:00:00.000Z');
  assert.deepEqual([held().repeat, held().zone, held().anchor], ['weekdays', 'Pacific/Auckland', '2026-11-16T20:00:00.000Z']);
  // A zone that is no name while it repeats is refused when set again too, and nothing moves.
  assert.throws(() => changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: ''}, options), /can not repeat/);
  assert.equal(held().dueAt, '2026-11-16T20:00:00.000Z');
  // Made once from such a device: allowed.
  assert.equal(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: '', repeat: 'none'}, options).reminder.repeat, undefined);
});

test('a series keeps its hour where the clocks change the other way, at a month end, and when its hour does not exist that day', () => {
  // Sydney moves its clocks forward on the first Sunday of October (4 October 2026) and back on the first Sunday of April.
  const sydney = {repeat: 'day', zone: 'Australia/Sydney', anchor: '2026-09-29T23:00:00.000Z', dueAt: '2026-09-29T23:00:00.000Z'}; // 09:00 on 30 September
  assert.equal(iso(nextTime(sydney, at('2026-09-29T23:00:00Z'))), '2026-09-30T23:00:00.000Z'); // 1 October, 09:00 AEST
  assert.equal(iso(nextTime(sydney, at('2026-10-02T23:00:00Z'))), '2026-10-03T22:00:00.000Z'); // 4 October, 09:00 AEDT
  assert.equal(iso(lastTime(sydney, at('2026-10-03T22:30:00Z'))), '2026-10-03T22:00:00.000Z');
  assert.equal(iso(lastTime(sydney, at('2026-10-03T21:59:00Z'))), '2026-10-02T23:00:00.000Z');
  // 31 January to 1 February to 1 March: days are counted, no month is skipped or told twice.
  const end = {repeat: 'day', zone: 'Europe/Paris', anchor: '2027-01-31T22:30:00.000Z', dueAt: '2027-01-31T22:30:00.000Z'}; // 23:30 in Paris
  assert.equal(iso(nextTime(end, at('2027-01-31T22:30:00Z'))), '2027-02-01T22:30:00.000Z');
  assert.equal(iso(nextTime(end, at('2027-02-27T22:30:00Z'))), '2027-02-28T22:30:00.000Z');
  assert.equal(iso(nextTime(end, at('2027-02-28T22:30:00Z'))), '2027-03-01T22:30:00.000Z');
  // 02:30 does not exist in Paris on 28 March 2027: that day has one time, an hour beside, and the day after is at 02:30 again.
  const night = {repeat: 'day', zone: 'Europe/Paris', anchor: '2027-03-26T01:30:00.000Z', dueAt: '2027-03-26T01:30:00.000Z'};
  const skipped = nextTime(night, at('2027-03-27T01:30:00Z'));
  assert(Math.abs(skipped - at('2027-03-28T01:00:00Z')) <= 3600_000, iso(skipped));
  assert.equal(iso(nextTime(night, skipped)), '2027-03-29T00:30:00.000Z');
  assert.equal(lastTime(night, at('2027-03-28T12:00:00Z')), skipped);
  // 02:30 comes twice on 31 October 2027: told once.
  const autumn = {...night, anchor: '2027-10-29T00:30:00.000Z', dueAt: '2027-10-29T00:30:00.000Z'};
  const twice = nextTime(autumn, at('2027-10-30T00:30:00Z'));
  assert([at('2027-10-31T00:30:00Z'), at('2027-10-31T01:30:00Z')].includes(twice), iso(twice));
  assert.equal(iso(nextTime(autumn, twice)), '2027-11-01T01:30:00.000Z');
});

test('Later on a repeating reminder: the feed and the gate name that time the same way, then the series is at its hour again', () => {
  const data = {};
  let clock = at('2026-11-10T21:30:00Z'), n = 0;
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day'}, options);
  clock = at('2026-11-11T08:05:00Z');
  changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'hour', zone: 'Europe/Paris'}, options);
  const rows = [{id: 'a', title: 'Budget'}], minutes = (value) => Math.floor(at(value) / 60_000).toString(36);
  const seen = (now) => { const view = remindersView({rows, reminders: data.reminders, now}); return {due: dueNotices(view).map((item) => item.id), ahead: aheadNotices(view, data.reminders).map((item) => [item.id, item.dueAt, item.anchor])}; };
  // To come: the gate keeps the moved time, with the anchor of the series.
  assert.deepEqual(seen(clock), {due: [], ahead: [[`reminder:id1:${minutes('2026-11-11T09:05:00Z')}`, '2026-11-11T09:05:00.000Z', '2026-11-11T08:00:00.000Z']]});
  // Due at the moved time, under the id the gate kept; what is ahead is the next morning.
  assert.deepEqual(seen(at('2026-11-11T09:06:00Z')), {due: [`reminder:id1:${minutes('2026-11-11T09:05:00Z')}`], ahead: [[`reminder:id1:${minutes('2026-11-12T08:00:00Z')}`, '2026-11-12T08:00:00.000Z', '2026-11-11T08:00:00.000Z']]});
  // Left due over the next morning: that morning is told, under its own id.
  assert.deepEqual(seen(at('2026-11-12T08:00:30Z')).due, [`reminder:id1:${minutes('2026-11-12T08:00:00Z')}`]);
});

test('a series is its person\'s alone: the id of someone else\'s reminder, or their chat, moves, ends and sets nothing', () => {
  const ada = {}, bo = {};
  const clock = at('2026-11-10T21:30:00Z');
  const hers = {known: new Set(['a']), now: () => clock, makeId: () => 'ada1'}, his = {known: new Set(['b']), now: () => clock, makeId: () => 'bo1'};
  changeReminders(ada, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day', note: 'Hers'}, hers);
  const before = JSON.stringify(ada);
  for (const action of ['reminder.done', 'reminder.later', 'reminder.stop']) {
    assert.throws(() => changeReminders(bo, {action, id: 'ada1', when: 'hour'}, his), (error) => error.status === 404 && /no longer there/.test(error.message), action);
  }
  assert.throws(() => changeReminders(bo, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: 'Europe/Paris', repeat: 'day'}, his), (error) => error.status === 404 && /not one of yours/.test(error.message));
  assert.deepEqual(bo, {});
  assert.equal(JSON.stringify(ada), before);
  // His own feed names his chats only: nothing of hers is in what the gate would keep for him.
  changeReminders(bo, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'week'}, his);
  const view = remindersView({rows: [{id: 'b', title: 'His'}, {id: 'a', title: 'Hers'}], reminders: bo.reminders, now: clock});
  assert.deepEqual(aheadNotices(view, bo.reminders).map((item) => [item.sessionId, item.title, item.repeat]), [['b', 'Reminder: His', 'week']]);
});

test('two zones whose clocks differ for a few days of the year only are not the same clocks: the zone of the series is named', () => {
  // Athens and Jerusalem show the same hour all year, except between their two clock changes of March (two days in 2027).
  const athens = {id: 'r', sessionId: 'a', dueAt: '2026-11-11T07:00:00.000Z', repeat: 'day', zone: 'Europe/Athens', anchor: '2026-11-11T07:00:00.000Z'};
  assert.notEqual(wallClock(Date.parse('2027-03-27T07:00:00Z'), 'Europe/Athens').hour, wallClock(Date.parse('2027-03-27T07:00:00Z'), 'Asia/Jerusalem').hour);
  assert.equal(repeatWords(athens, 'Asia/Jerusalem'), 'then every day at 09:00 (Europe/Athens time)');
  assert.equal(repeatWords({...athens, zone: 'Asia/Jerusalem'}, 'Europe/Athens'), 'then every day at 09:00 (Asia/Jerusalem time)');
  // Whatever the day the series started from.
  for (let day = 0; day < 40; day++) assert.equal(repeatWords({...athens, anchor: new Date(Date.parse(athens.anchor) + day * 86_400_000).toISOString()}, 'Asia/Jerusalem').endsWith('(Europe/Athens time)'), true, String(day));
  // Zones that are the same all year stay unnamed, and asking many times is quick (the answer is kept).
  assert.equal(repeatWords({...athens, zone: 'Europe/Helsinki'}, 'Europe/Athens'), 'then every day at 09:00');
  assert.equal(repeatWords({...athens, zone: 'Europe/London', anchor: '2026-11-11T09:00:00.000Z'}, 'Europe/Lisbon'), 'then every day at 09:00');
  const from = performance.now();
  for (let n = 0; n < 2000; n++) repeatWords({...athens, zone: 'Europe/Helsinki'}, 'Europe/Athens');
  assert(performance.now() - from < 1500, 'kept, not worked out again');
});

test('the zone a device asks with is only ever compared: a hostile, long or repeated one names the zone of the series and nothing else', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-zone-'));
  try {
    const row = (sessionId, title) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}});
    const routes = new Map();
    apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: [row('one', 'Budget')]}), inspect: async () => ({events: []})})}, {storePath: join(root, 'state.json'), resumeTurns: false});
    const call = async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, body === undefined ? {} : {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)})); return {status: response.status, text: await response.clone().text(), ...(await response.json())}; };
    const set = await call('/api/workbench/act', {action: 'reminder.set', sessionId: 'one', when: 'tomorrow', zone: 'Asia/Kolkata', repeat: 'week'});
    assert.equal(set.status, 200);
    const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][wallClock(Date.parse(set.reminder.dueAt), 'Asia/Kolkata').weekday];
    const named = `then every ${day} at 09:00 (Asia/Kolkata time)`;
    for (const zone of ['<script>alert(1)</script>', 'Asia/Kolkata\u0000', '../../etc/passwd', 'x'.repeat(5000), 'Asia/Kolkata'.repeat(6), '__proto__', 'constructor', '%00', ' Asia/Kolkata', '']) {
      const list = await call(`/api/workbench/reminders?zone=${encodeURIComponent(zone)}`);
      assert.deepEqual([list.status, list.upcoming.map((item) => item.then)], [200, [named]], zone.slice(0, 30));
      assert.equal(list.text.includes('script') || list.text.includes('passwd') || list.text.includes('xxxx'), false, 'nothing of the query comes back');
    }
    // Given twice: the first one counts. A zone with a half hour that is the device's own is not named.
    assert.deepEqual((await call('/api/workbench/reminders?zone=Asia%2FKolkata&zone=Europe%2FParis')).upcoming.map((item) => item.then), [`then every ${day} at 09:00`]);
    assert.deepEqual((await call('/api/workbench/reminders?zone=Asia%2FCalcutta')).upcoming.map((item) => item.then), [`then every ${day} at 09:00`]);
    // The day is the one of the series in its own zone, also for a device that is on another day at that hour (09:00 in Kolkata is the evening before in Los Angeles).
    assert.deepEqual((await call('/api/workbench/reminders?zone=America%2FLos_Angeles')).upcoming.map((item) => item.then), [named]);
    assert.notEqual(wallClock(Date.parse(set.reminder.dueAt), 'America/Los_Angeles').weekday, wallClock(Date.parse(set.reminder.dueAt), 'Asia/Kolkata').weekday);
    // A hostile zone when setting a series is refused, and one that is far too long too.
    for (const zone of ['<script>', 'x'.repeat(5000), 'Mars/Olympus']) assert.equal((await call('/api/workbench/act', {action: 'reminder.set', sessionId: 'one', when: 'tomorrow', zone, repeat: 'day'})).status, 400, zone.slice(0, 20));
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a series with a half hour, or a clock change of half an hour, says its own hour all year', () => {
  const words = (zone, anchor, device = zone) => repeatWords({id: 'r', sessionId: 'a', dueAt: anchor, repeat: 'day', zone, anchor}, device);
  assert.equal(words('Asia/Kolkata', '2026-11-11T03:30:00.000Z'), 'then every day at 09:00');
  assert.equal(words('Asia/Kathmandu', '2026-11-11T03:15:00.000Z'), 'then every day at 09:00');
  assert.equal(words('Australia/Lord_Howe', '2026-11-10T22:00:00.000Z'), 'then every day at 09:00');
  assert.equal(words('America/St_Johns', '2026-11-11T12:30:00.000Z'), 'then every day at 09:00');
  // The series keeps that hour on its own clocks across its clock changes (Lord Howe moves by half an hour), as the words say.
  for (const [zone, anchor] of [['Australia/Lord_Howe', '2026-11-10T22:00:00.000Z'], ['America/St_Johns', '2026-11-11T12:30:00.000Z'], ['Asia/Kolkata', '2026-11-11T03:30:00.000Z']]) {
    const series = {id: 'r', sessionId: 'a', dueAt: anchor, repeat: 'day', zone, anchor};
    for (let time = Date.parse(anchor), n = 0; n < 400; n++) { time = nextTime(series, time); const shown = wallClock(time, zone); assert.deepEqual([shown.hour, shown.minute], [9, 0], `${zone} ${new Date(time).toISOString()}`); }
  }
  // A device on the hour next to a half hour zone is told the zone.
  assert.equal(words('Asia/Kolkata', '2026-11-11T03:30:00.000Z', 'Asia/Dhaka'), 'then every day at 09:00 (Asia/Kolkata time)');
});

test('Done from a page that still shows a series stopped elsewhere does not end its last time: it says so, and Done again ends it', () => {
  let clock = at('2026-11-11T08:00:00Z');
  const data = {}, options = {known, now: () => clock, makeId: () => 'r1'};
  const set = changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day'}, options).reminder;
  // Another tab stops the series: it is kept for tomorrow, once. This page still shows "then every day" and a Done "for this time".
  changeReminders(data, {action: 'reminder.stop', id: 'r1'}, options);
  assert.throws(() => changeReminders(data, {action: 'reminder.done', id: 'r1', dueAt: set.dueAt, repeat: 'day'}, options), (error) => error.status === 409 && error.message === 'That reminder no longer repeats: it is kept for one last time. Mark it as done again to end it.');
  assert.deepEqual(data.reminders.map((item) => [item.id, item.dueAt, item.repeat]), [['r1', set.dueAt, undefined]], 'the last time is still to come');
  // The page read the list again and shows a reminder told once: Done ends it.
  assert.deepEqual(changeReminders(data, {action: 'reminder.done', id: 'r1', dueAt: set.dueAt}, options).reminder, {id: 'r1', sessionId: 'a', done: true});
  // Stopped elsewhere while it was due: the person saw it due and says done, so it is over (nothing is left to tell).
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'day'}, options);
  clock = at('2026-11-13T10:00:00Z');
  changeReminders(data, {action: 'reminder.stop', id: 'r1'}, options);
  assert.deepEqual(changeReminders(data, {action: 'reminder.done', id: 'r1', dueAt: set.dueAt, repeat: 'day'}, options).reminder, {id: 'r1', sessionId: 'a', done: true});
  // A series that still repeats is done for this time as before, whatever the page says it saw.
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'Europe/Paris', repeat: 'week'}, options);
  for (const repeat of ['week', 'day', '', 5, null]) assert.equal(changeReminders(data, {action: 'reminder.done', id: 'r1', repeat}, options).reminder.repeat, 'week');
  // A reminder that never repeated, from a page that says nothing of a series, or says nonsense: ended.
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow', zone: 'Europe/Paris'}, {...options, makeId: () => 'r2'});
  assert.deepEqual(changeReminders(data, {action: 'reminder.done', id: 'r2', repeat: 'often'}, options).reminder, {id: 'r2', sessionId: 'b', done: true});
});

test('Later on a repeating reminder never passes over a time of its series: that time comes first, and the series is not moved', () => {
  const data = {};
  let clock = at('2026-11-10T21:30:00Z'), n = 0; // Tuesday evening in Paris
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  // Every day at 08:00 in Paris, from Wednesday.
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-11T07:00:00Z', zone: 'Europe/Paris', repeat: 'day'}, options);
  const anchor = data.reminders[0].anchor;
  // Due on Wednesday; at 08:05 she says "Tomorrow morning" (09:00). Thursday 08:00 is a time of the series: it comes first.
  clock = at('2026-11-11T07:05:00Z');
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'tomorrow', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-12T07:00:00.000Z', note: '', repeat: 'day', seriesFirst: true});
  // "Next week" on a reminder of every day: the same, no day of the week is lost.
  assert.equal(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'week', zone: 'Europe/Paris'}, options).reminder.dueAt, '2026-11-12T07:00:00.000Z');
  // "In an hour" is before the next time: this time moves, nothing is said of the series, and Done then gives Thursday 08:00.
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'hour', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-11T08:05:00.000Z', note: '', repeat: 'day'});
  clock = at('2026-11-11T08:06:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options).reminder.dueAt, '2026-11-12T07:00:00.000Z');
  assert.deepEqual([data.reminders[0].anchor, data.reminders[0].repeat, data.reminders[0].zone], [anchor, 'day', 'Europe/Paris'], 'the series is as it was set');
  // A weekly one (Wednesdays): tomorrow morning is before next Wednesday, so this time moves there, then the series goes on.
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'at', at: '2026-11-11T09:00:00Z', zone: 'Europe/Paris', repeat: 'week'}, options);
  clock = at('2026-11-11T09:30:00Z');
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id2', when: 'tomorrow', zone: 'Europe/Paris'}, options).reminder, {id: 'id2', sessionId: 'b', dueAt: '2026-11-12T08:00:00.000Z', note: '', repeat: 'week'});
  clock = at('2026-11-12T08:10:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id2'}, options).reminder.dueAt, '2026-11-18T09:00:00.000Z');
  // A reminder told once goes where she says, however far.
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'hour', repeat: ''}, options);
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id2', when: 'week', zone: 'Europe/Paris'}, options).reminder, {id: 'id2', sessionId: 'b', dueAt: '2026-11-16T08:00:00.000Z', note: ''});
});

test('Later on a repeating reminder never moves it back to a time she already marked as done', () => {
  const data = {};
  let clock = at('2026-11-09T07:00:00Z'), n = 0; // Monday 08:00 in Paris
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  // Every day at 09:00 in Paris. Before Monday's time she says Done: it is at Tuesday 09:00.
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-09T08:00:00Z', zone: 'Europe/Paris', repeat: 'day'}, options);
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'id1'}, options).reminder.dueAt, '2026-11-10T08:00:00.000Z');
  // "Next week" passes over times of the series: it stays at the time it is at, never back at Monday 09:00.
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'week', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-10T08:00:00.000Z', note: '', repeat: 'day', seriesFirst: true});
  // "Tomorrow morning" is that very time: nothing moves, and nothing is said of the series.
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'tomorrow', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-10T08:00:00.000Z', note: '', repeat: 'day'});
  // Done twice ahead (Wednesday), then a time she picks on Thursday: Wednesday 09:00 comes first.
  changeReminders(data, {action: 'reminder.done', id: 'id1'}, options);
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'at', at: '2026-11-12T10:00:00Z'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-11T08:00:00.000Z', note: '', repeat: 'day', seriesFirst: true});
  // A time moved with Later to between two times of the series (Wednesday 12:00) may still move, up to Thursday 09:00.
  clock = at('2026-11-11T08:30:00Z');
  assert.equal(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'at', at: '2026-11-11T11:00:00Z'}, options).reminder.dueAt, '2026-11-11T11:00:00.000Z');
  assert.equal(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'at', at: '2026-11-11T13:00:00Z'}, options).reminder.dueAt, '2026-11-11T13:00:00.000Z');
  assert.deepEqual(changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'week', zone: 'Europe/Paris'}, options).reminder, {id: 'id1', sessionId: 'a', dueAt: '2026-11-12T08:00:00.000Z', note: '', repeat: 'day', seriesFirst: true});
});
