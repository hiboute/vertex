// "Move" in the Next 7 days view: a reminder goes to another day at the hour it has (workbench/reminders.js `reminder.move`).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {REMINDER_ACTIONS, changeReminders, weekView} from './reminders.js';
import {actChangesReminders} from '../gate/push.mjs';

const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString();
const rows = [{id: 'a', title: 'Budget'}, {id: 'b', title: 'Stand-up'}], known = new Set(rows.map((row) => row.id));
// Wednesday 11 November 2026, 10:00 in Paris (UTC+1).
const NOW = at('2026-11-11T09:00:00Z'), zone = 'Europe/Paris';
const world = (reminders) => { const data = {reminders}; let clock = NOW; return {data, at: (ms) => { clock = ms; }, act: (body) => changeReminders(data, body, {known, now: () => clock}).reminder, held: (id) => data.reminders.find((item) => item.id === id)}; };
const refused = (run, status, words) => assert.throws(run, (error) => { assert.equal(error.status ?? 400, status); assert.match(error.message, words); return true; });

test('a reminder told once moves to another day at its hour, with its note', () => {
  const mine = world([{id: 'r1', sessionId: 'a', dueAt: '2026-11-13T13:30:00.000Z', createdAt: iso(NOW), note: 'Bring the figures'}]);
  // Friday 14:30 in Paris, moved to Monday: 14:30 in Paris on Monday.
  assert.deepEqual(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone}), {id: 'r1', sessionId: 'a', dueAt: '2026-11-16T13:30:00.000Z', note: 'Bring the figures'});
  assert.deepEqual(mine.held('r1'), {id: 'r1', sessionId: 'a', dueAt: '2026-11-16T13:30:00.000Z', createdAt: iso(NOW), note: 'Bring the figures'});
  // To today, later than now: it can come earlier too.
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone}).dueAt, '2026-11-11T13:30:00.000Z');
  // The week view shows it on that day at that hour.
  const week = weekView({rows, reminders: mine.data.reminders, now: NOW, zone});
  assert.deepEqual(week.days.filter((day) => day.items.length).map((day) => [day.day, day.items.map((item) => `${item.time} ${item.note}`)]), [['2026-11-11', ['14:30 Bring the figures']]]);
});

test('the hour is the one on the clocks of the device, across a clock change', () => {
  // 09:00 in New York on Friday 30 October 2026 (UTC-4); the clocks go back on Sunday 1 November.
  const mine = world([{id: 'r1', sessionId: 'a', dueAt: '2026-10-30T13:00:00.000Z', createdAt: iso(NOW)}]);
  mine.at(at('2026-10-28T12:00:00Z'));
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-02', zone: 'America/New_York'}).dueAt, '2026-11-02T14:00:00.000Z', '09:00 on Monday, an hour later in UTC');
  // A device that names no zone the harness knows: the days and the hour of UTC clocks, as the week view shows them.
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-03', zone: 'Mars/Olympus'}).dueAt, '2026-11-03T14:00:00.000Z');
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-04'}).dueAt, '2026-11-04T14:00:00.000Z');
});

test('a day whose hour has passed, a day that is not one, a day too far: refused, and nothing moves', () => {
  const mine = world([{id: 'r1', sessionId: 'a', dueAt: '2026-11-13T07:00:00.000Z', createdAt: iso(NOW)}]), before = JSON.stringify(mine.data);
  // 08:00 in Paris, and it is 10:00 today.
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone}), 409, /^08:00 of that day has already passed\. Choose another day, or use Later\.$/);
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-10', zone}), 409, /has already passed/);
  for (const day of ['2026-11-31', '2026-13-01', 'tomorrow', '', null, 20261114, '2026-11-14T09:00']) refused(() => mine.act({action: 'reminder.move', id: 'r1', day, zone}), 400, /^Choose a day\.$/);
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2028-01-01', zone}), 400, /within a year/);
  refused(() => mine.act({action: 'reminder.move', id: 'nobody', day: '2026-11-14', zone}), 404, /no longer there/);
  assert.equal(JSON.stringify(mine.data), before);
});

test('a repeating reminder moved as one more time (`instead: false`), as Later does: to an earlier day, never past the next time of its series', () => {
  // Every week on Friday 09:00 in Paris. Its next time is Friday 13.
  const weekly = {id: 'r1', sessionId: 'a', dueAt: '2026-11-13T08:00:00.000Z', createdAt: iso(NOW), note: 'Weekly', repeat: 'week', zone, anchor: '2026-11-13T08:00:00.000Z'};
  const mine = world([weekly]);
  // To Thursday: this time comes a day earlier. The series is as it was (same anchor), the note too.
  assert.deepEqual(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-12', zone, instead: false}), {id: 'r1', sessionId: 'a', dueAt: '2026-11-12T08:00:00.000Z', note: 'Weekly', repeat: 'week'});
  assert.deepEqual(mine.held('r1'), {...weekly, dueAt: '2026-11-12T08:00:00.000Z'});
  // Done on Thursday: the next time is Friday 13, the time of the series that was never passed over.
  mine.at(at('2026-11-12T08:05:00Z'));
  assert.equal(mine.act({action: 'reminder.done', id: 'r1'}).dueAt, '2026-11-13T08:00:00.000Z');
  // Past the next time of the series (Saturday, after Friday): refused with the reason, nothing moves.
  const before = JSON.stringify(mine.data);
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-14', zone, instead: false}), 409, /^This reminder repeats, and a time of its series comes before that day: it can not be moved past it\. Choose an earlier day, or stop repeating it first\.$/);
  assert.equal(JSON.stringify(mine.data), before);
  // The same day Later would refuse to pass: Later puts it at the next time of the series and says so.
  assert.deepEqual([mine.act({action: 'reminder.later', id: 'r1', when: 'at', at: '2026-11-14T08:00:00.000Z', zone}).seriesFirst, mine.held('r1').dueAt], [true, '2026-11-13T08:00:00.000Z']);
  // Left due (Friday passed, nothing done): it can go to any day before the time after it (Friday 20).
  mine.at(at('2026-11-14T10:00:00Z'));
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-17', zone, instead: false}).dueAt, '2026-11-17T08:00:00.000Z');
  assert.equal(mine.held('r1').anchor, weekly.anchor);
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-21', zone, instead: false}), 409, /This reminder repeats/);
  // Once it no longer repeats, it moves freely.
  mine.act({action: 'reminder.stop', id: 'r1'});
  assert.deepEqual(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-21', zone}), {id: 'r1', sessionId: 'a', dueAt: '2026-11-21T08:00:00.000Z', note: 'Weekly'});
});

test('the gate reads the reminders again after a move: the action is one of the listed ones', () => {
  assert(REMINDER_ACTIONS.includes('reminder.move'));
  assert.equal(actChangesReminders(JSON.stringify({action: 'reminder.move', id: 'r1', day: '2026-11-14'})), true);
});
