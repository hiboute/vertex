/** The next 7 days of reminders, grouped by day on the clocks of the person. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply} from './index.js';
import {changeReminders, nextTime, weekView} from './reminders.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const at = (iso) => Date.parse(iso);
const rows = [{id: 'a', title: 'Budget'}, {id: 'b', title: 'Stand-up'}, {id: 'c', title: 'Review'}, {id: 'd', title: 'Far'}];
const known = new Set(rows.map((row) => row.id));
const brief = (view) => view.days.filter((day) => day.items.length).map((day) => [day.label, ...day.items.map((item) => `${item.time} ${item.title}${item.repeat ? ` (${item.repeat})` : ''}${item.due ? ' due' : ''}`)]);

test('the next 7 days are grouped by day in the zone of the person, a repeating reminder on each day it falls', () => {
  const data = {};
  let clock = at('2026-11-11T14:00:00Z'), n = 0; // Wednesday 15:00 in Paris
  const options = {known, now: () => clock, makeId: () => `id${++n}`}, zone = 'Europe/Paris';
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-13T22:30:00Z', zone, note: 'Numbers'}, options); // Friday 23:30 in Paris
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow', zone, repeat: 'weekdays'}, options); // week days at 09:00
  changeReminders(data, {action: 'reminder.set', sessionId: 'c', when: 'at', at: '2026-11-11T16:00:00Z', zone, repeat: 'week'}, options); // Wednesdays 17:00
  changeReminders(data, {action: 'reminder.set', sessionId: 'd', when: 'at', at: '2026-11-18T08:00:00Z', zone}, options); // Wednesday next week: the 8th day
  const view = weekView({rows, reminders: data.reminders, now: clock, zone});
  assert.equal(view.zone, zone);
  assert.deepEqual(view.days.map((day) => day.day), ['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17'], 'seven days, today first, the empty ones too');
  assert.deepEqual(brief(view), [
    ['Today, Wednesday 11 November', '17:00 Review (week)'],
    ['Tomorrow, Thursday 12 November', '09:00 Stand-up (weekdays)'],
    ['Friday 13 November', '09:00 Stand-up (weekdays)', '23:30 Budget'],
    ['Monday 16 November', '09:00 Stand-up (weekdays)'],
    ['Tuesday 17 November', '09:00 Stand-up (weekdays)'],
  ]);
  assert.deepEqual(view.days[2].items[1], {id: 'id1', sessionId: 'a', title: 'Budget', note: 'Numbers', at: '2026-11-13T22:30:00.000Z', time: '23:30'});
  // The same reminders read in Tokyo: Friday 23:30 in Paris is Saturday morning there, and the days are Tokyo's.
  assert.deepEqual(brief(weekView({rows, reminders: data.reminders, now: clock, zone: 'Asia/Tokyo'})), [
    ['Tomorrow, Thursday 12 November', '01:00 Review (week)', '17:00 Stand-up (weekdays)'],
    ['Friday 13 November', '17:00 Stand-up (weekdays)'],
    ['Saturday 14 November', '07:30 Budget'],
    ['Monday 16 November', '17:00 Stand-up (weekdays)'],
    ['Tuesday 17 November', '17:00 Stand-up (weekdays)'],
  ]);
  // A zone the runtime does not know is read as UTC; a chat that is gone is left out.
  assert.equal(weekView({rows, reminders: data.reminders, now: clock, zone: 'Mars/Olympus'}).zone, 'UTC');
  assert.deepEqual(brief(weekView({rows: rows.slice(0, 1), reminders: data.reminders, now: clock, zone})), [['Friday 13 November', '23:30 Budget']]);
  assert.deepEqual(brief(weekView({rows, reminders: [], now: clock, zone})), []);
});

test('a reminder that is due is on today, one moved with Later is at its moved time and the series goes on after it', () => {
  const data = {};
  let clock = at('2026-11-09T20:00:00Z'), n = 0;
  const options = {known, now: () => clock, makeId: () => `id${++n}`}, zone = 'Europe/Paris';
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow', zone, repeat: 'day'}, options); // every day at 09:00, from Tuesday
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour'}, options); // Monday 22:00 in Paris, never marked as done
  // Wednesday 09:10: Stand-up was left due since Tuesday. It is on today once, as due, then on each day to come.
  clock = at('2026-11-11T08:10:00Z');
  let view = weekView({rows, reminders: data.reminders, now: clock, zone});
  assert.deepEqual(brief(view).slice(0, 2), [['Today, Wednesday 11 November', '22:00 Budget due', '09:00 Stand-up (day) due'], ['Tomorrow, Thursday 12 November', '09:00 Stand-up (day)']]);
  assert.deepEqual(view.days.map((day) => day.items.filter((item) => item.id === 'id1').length), [1, 1, 1, 1, 1, 1, 1]);
  // Later, in an hour: today at 10:10, and tomorrow at 09:00 as before.
  changeReminders(data, {action: 'reminder.later', id: 'id1', when: 'hour', zone}, options);
  view = weekView({rows, reminders: data.reminders, now: clock, zone});
  assert.deepEqual(brief(view).slice(0, 2), [['Today, Wednesday 11 November', '22:00 Budget due', '10:10 Stand-up (day)'], ['Tomorrow, Thursday 12 November', '09:00 Stand-up (day)']]);
  // Stop repeating: it is there once more, then no longer.
  changeReminders(data, {action: 'reminder.stop', id: 'id1'}, options);
  assert.deepEqual(weekView({rows, reminders: data.reminders, now: clock, zone}).days.map((day) => day.items.filter((item) => item.id === 'id1').length), [1, 0, 0, 0, 0, 0, 0]);
});

test('the days follow the clocks of the zone across a clock change: a day of 25 hours holds its reminder once, at its hour', () => {
  const data = {};
  let clock = at('2026-10-23T10:00:00Z'), n = 0; // Friday; the clocks of Paris go back on Sunday 25 October
  const options = {known, now: () => clock, makeId: () => `id${++n}`}, zone = 'Europe/Paris';
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'tomorrow', zone, repeat: 'day'}, options);
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-10-25T22:30:00Z', zone}, options); // Sunday 23:30 in Paris, after the change
  const view = weekView({rows, reminders: data.reminders, now: clock, zone});
  assert.deepEqual(view.days.map((day) => [day.day, day.items.map((item) => `${item.time} ${item.title}`).join(', ')]), [
    ['2026-10-23', ''], ['2026-10-24', '09:00 Stand-up'], ['2026-10-25', '09:00 Stand-up, 23:30 Budget'], ['2026-10-26', '09:00 Stand-up'], ['2026-10-27', '09:00 Stand-up'], ['2026-10-28', '09:00 Stand-up'], ['2026-10-29', '09:00 Stand-up']]);
  assert.equal(view.days[2].label, 'Sunday 25 October');
});

test('through the route: the list asks for the next 7 days with the zone of the device, and the feed is as it was', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-week-'));
  try {
    const row = (sessionId, title, extra = {}) => ({sessionId, updatedAt: Date.UTC(2026, 10, 11), running: false, blank: false, projections: {values: {title}}, ...extra});
    const routes = new Map();
    apply({connection: {fetch: {register: (route) => routes.set(route.path, route)}}, on: () => {}, effect: () => {},
      ...withSessionQuery({list: async () => ({items: [row('one', 'Budget'), row('sub', 'Helper', {origin: 'subagent'})]}), inspect: async () => ({events: []})})}, {storePath: join(root, 'state.json'), resumeTurns: false});
    const call = async (path, body) => { const url = new URL(path, 'http://localhost'); const response = await routes.get(url.pathname).fetch(new Request(url, body === undefined ? {} : {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)})); return {status: response.status, ...(await response.json())}; };
    assert.equal((await call('/api/workbench/act', {action: 'reminder.set', sessionId: 'one', when: 'tomorrow', zone: 'Asia/Tokyo', repeat: 'day', note: 'Numbers'})).status, 200);
    const plain = await call('/api/workbench/reminders?zone=Asia%2FTokyo');
    assert.equal(plain.week, undefined, 'only when asked for');
    const list = await call('/api/workbench/reminders?week=1&zone=Asia%2FTokyo');
    assert.deepEqual([list.status, list.upcoming.length, list.week.zone, list.week.days.length], [200, 1, 'Asia/Tokyo', 7]);
    assert.deepEqual(list.week.days.map((day) => day.items.map((item) => `${item.time} ${item.title} ${item.note} ${item.repeat}`)), [[], ...Array.from({length: 6}, () => ['09:00 Budget Numbers day'])]);
    assert.match(list.week.days[1].label, /^Tomorrow, \w+ \d+ \w+$/);
    // A zone that is no zone: the days of UTC, and nothing of what was sent comes back.
    const odd = await call(`/api/workbench/reminders?week=1&zone=${encodeURIComponent('<script>x</script>')}`);
    assert.equal(odd.week.zone, 'UTC');
    assert(!JSON.stringify(odd).includes('<script>'));
    assert.equal((await call('/api/workbench/feed')).week, undefined);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('where the clocks skip midnight (Cairo, Beirut), a reminder of the evening before stays on its own day', () => {
  // Cairo, Friday 24 April 2026: 00:00 does not exist, the clocks go from 23:59 to 01:00.
  for (const [zone, day, offset] of [['Africa/Cairo', '2026-04-24', 2], ['Asia/Beirut', '2026-03-29', 2]]) {
    const midnight = Date.parse(`${day}T00:00:00Z`) - offset * 3_600_000, now = midnight - 36 * 3_600_000, before = new Date(midnight + (offset - 12) * 3_600_000).toISOString().slice(0, 10);
    const reminders = [
      {id: 'r1', sessionId: 'a', dueAt: new Date(midnight - 30 * 60_000).toISOString()}, // 23:30 the evening before
      {id: 'r2', sessionId: 'b', dueAt: new Date(midnight + 30 * 60_000).toISOString()}, // 01:30 that day
    ];
    const view = weekView({rows, reminders, now, zone});
    assert.deepEqual(view.days.filter((item) => item.items.length).map((item) => [item.day, ...item.items.map((entry) => `${entry.time} ${entry.title}`)]), [[before, '23:30 Budget'], [day, '01:30 Stand-up']], zone);
    // On the day itself: today holds what is of today only, and the 8th day is not shown.
    const far = [{id: 'r3', sessionId: 'c', dueAt: new Date(midnight + 7 * 86_400_000 + 3_600_000).toISOString()}, {id: 'r4', sessionId: 'd', dueAt: new Date(midnight + 7 * 86_400_000 - 2 * 3_600_000).toISOString()}];
    const from = weekView({rows, reminders: [...reminders, ...far], now: midnight + 60_000, zone});
    assert.equal(from.days[0].day, day);
    assert.deepEqual(from.days.filter((item) => item.items.length).map((item) => [item.day, ...item.items.map((entry) => `${entry.title}${entry.due ? ' due' : ''}`)]), [[day, 'Budget due', 'Stand-up'], [new Date(midnight + 6 * 86_400_000 + 12 * 3_600_000).toISOString().slice(0, 10), 'Far']], zone);
  }
});

test('a zone the runtime does not know gives the days of UTC and says so; a stopped series, a week day series and a full list', () => {
  const data = {};
  let clock = at('2026-11-13T23:30:00Z'), n = 0; // Friday 23:30 UTC, already Saturday in Paris
  const options = {known, now: () => clock, makeId: () => `id${++n}`};
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-14T00:15:00Z'}, options);
  for (const zone of ['Mars/Olympus', '', 'x'.repeat(200), undefined, 7, '../../etc/passwd']) {
    const view = weekView({rows, reminders: data.reminders, now: clock, zone});
    assert.equal(view.zone, 'UTC');
    assert.deepEqual(brief(view), [['Tomorrow, Saturday 14 November', '00:15 Budget']]);
  }
  // The same instant is today for someone in Paris.
  assert.deepEqual(brief(weekView({rows, reminders: data.reminders, now: clock, zone: 'Europe/Paris'})), [['Today, Saturday 14 November', '01:15 Budget']]);

  // Week days at 09:00 in Paris, set on Saturday for Monday: nothing on the week end, Monday to Friday once each.
  changeReminders(data, {action: 'reminder.set', sessionId: 'b', when: 'week', zone: 'Europe/Paris', repeat: 'weekdays'}, options);
  const days = (view) => view.days.map((day) => day.items.filter((item) => item.title === 'Stand-up').map((item) => item.time).join(','));
  assert.deepEqual(days(weekView({rows, reminders: data.reminders, now: clock, zone: 'Europe/Paris'})), ['', '', '09:00', '09:00', '09:00', '09:00', '09:00']);
  // Seen from Tokyo the same times are at 17:00, and the days are Tokyo's.
  assert.deepEqual(days(weekView({rows, reminders: data.reminders, now: clock, zone: 'Asia/Tokyo'})), ['', '', '17:00', '17:00', '17:00', '17:00', '17:00']);
  // Stopped: it is kept for its next time only, shown once, as a reminder told once.
  changeReminders(data, {action: 'reminder.stop', id: 'id2'}, options);
  const stopped = weekView({rows, reminders: data.reminders, now: clock, zone: 'Europe/Paris'});
  assert.deepEqual(days(stopped), ['', '', '09:00', '', '', '', '']);
  assert.equal(stopped.days[2].items[0].repeat, undefined);

  // A full list (50 chats, every day): 7 or 8 times each and no more, each day in order of time.
  const many = Array.from({length: 50}, (_, k) => ({id: `m${k}`, sessionId: `s${k}`, dueAt: new Date(at('2026-11-14T06:00:00Z') + (49 - k) * 60_000).toISOString(), repeat: 'day', zone: 'Europe/Paris', anchor: new Date(at('2026-11-14T06:00:00Z') + (49 - k) * 60_000).toISOString()}));
  const full = weekView({rows: many.map((item) => ({id: item.sessionId, title: item.sessionId})), reminders: many, now: clock, zone: 'Europe/Paris'});
  assert.deepEqual(full.days.map((day) => day.items.length), [50, 50, 50, 50, 50, 50, 50]);
  for (const day of full.days) assert.deepEqual(day.items.map((item) => item.at), day.items.map((item) => item.at).sort());
  assert.equal(new Set(full.days.flatMap((day) => day.items.map((item) => item.id + item.at))).size, 350, 'no time twice');
});

test('the day the clocks go forward: a series whose hour does not exist that day is shown once, at the hour it is told', () => {
  // Every day at 02:30 in Paris. On Sunday 29 March 2026 the clocks go from 02:00 to 03:00.
  const item = {id: 'r1', sessionId: 'a', dueAt: '2026-03-27T01:30:00.000Z', repeat: 'day', zone: 'Europe/Paris', anchor: '2026-03-27T01:30:00.000Z'};
  const now = at('2026-03-27T12:00:00Z'), view = weekView({rows, reminders: [item], now, zone: 'Europe/Paris'});
  assert.deepEqual(view.days.map((day) => [day.day, day.items.map((entry) => `${entry.time}${entry.due ? ' due' : ''}`).join(',')]), [
    ['2026-03-27', '02:30 due'], ['2026-03-28', '02:30'], ['2026-03-29', new Date(nextTime(item, at('2026-03-28T12:00:00Z'))).toISOString() === '2026-03-29T00:30:00.000Z' ? '01:30' : '03:30'],
    ['2026-03-30', '02:30'], ['2026-03-31', '02:30'], ['2026-04-01', '02:30'], ['2026-04-02', '02:30']]);
  // Each time shown is the one the series is told at.
  const times = view.days.slice(1).flatMap((day) => day.items.map((entry) => at(entry.at)));
  for (let k = 0, from = now; k < times.length; from = times[k], k++) assert.equal(times[k], nextTime(item, from));
  assert.deepEqual(view.days.map((day) => day.label.split(' ').at(-3)), ['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday']);
});
