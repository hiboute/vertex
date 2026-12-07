// Round 11 bug hunt: `reminder.move` on a reminder that is due, on the day the clocks change, and what is told after it.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView, wallClock, weekView} from './reminders.js';

const at = (iso) => Date.parse(iso), iso = (ms) => new Date(ms).toISOString();
const rows = [{id: 'a', title: 'Budget'}], known = new Set(['a']);
const world = (reminders, start) => { const data = {reminders}; let clock = start; return {data, at: (ms) => { clock = ms; }, act: (body) => changeReminders(data, body, {known, now: () => clock}).reminder, view: () => remindersView({rows, reminders: remindersOf(data), now: clock}), week: (zone) => weekView({rows, reminders: remindersOf(data), now: clock, zone})}; };
const refused = (run, status, words) => assert.throws(run, (error) => { assert.equal(error.status ?? 400, status); assert.match(error.message, words); return true; });

test('a reminder that is due moves to a day to come: it is no longer due, and it is told again at its new time under a new name', () => {
  // Due since Tuesday 22:00 in Paris; it is Wednesday 10:00.
  const zone = 'Europe/Paris', mine = world([{id: 'r1', sessionId: 'a', dueAt: '2026-11-10T21:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', note: 'Call back'}], at('2026-11-11T09:00:00Z'));
  const [told] = dueNotices(mine.view());
  // The week view lists it on today, due. Today at 22:00 is still to come: it can go there, or to any other day.
  assert.deepEqual(mine.week(zone).days[0].items.map((item) => [item.due, item.time]), [[true, '22:00']]);
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone}).dueAt, '2026-11-11T21:00:00.000Z');
  assert.deepEqual([mine.view().due, dueNotices(mine.view()), aheadNotices(mine.view(), remindersOf(mine.data)).map((item) => item.dueAt)], [[], [], ['2026-11-11T21:00:00.000Z']]);
  mine.at(at('2026-11-11T21:00:30Z'));
  const [again] = dueNotices(mine.view());
  assert.notEqual(again.id, told.id);
  assert.equal(again.message, 'Call back');
  // Due again, moved to the last day of the week view.
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: mine.week(zone).days[6].day, zone}).dueAt, '2026-11-17T21:00:00.000Z');
  assert.deepEqual(mine.week(zone).days.map((day) => day.items.length), [0, 0, 0, 0, 0, 0, 1]);
});

test('a repeating reminder left due: to its next time and no further, and every time of the series stays', () => {
  // Every day at 09:00 in Paris, due since Monday. It is Wednesday 10:00: Monday, Tuesday and today passed.
  const zone = 'Europe/Paris', daily = {id: 'r1', sessionId: 'a', dueAt: '2026-11-09T08:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', repeat: 'day', zone, anchor: '2026-11-09T08:00:00.000Z'};
  const mine = world([daily], at('2026-11-11T09:00:00Z'));
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone}), 409, /^09:00 of that day has already passed/);
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-13', zone}), 409, /This reminder repeats/);
  assert.deepEqual(mine.data.reminders, [daily]);
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-12', zone}).dueAt, '2026-11-12T08:00:00.000Z');
  assert.equal(mine.data.reminders[0].anchor, daily.anchor);
  assert.deepEqual(mine.week(zone).days.map((day) => day.items.map((item) => item.time).join()), ['', '09:00', '09:00', '09:00', '09:00', '09:00', '09:00']);
});

test('onto the day the clocks change, and from a zone to another: the hour the device shows, or the hour beside one that does not exist', () => {
  // 02:30 in Paris on Friday 26 March 2027. On Sunday 28 the clocks go from 02:00 to 03:00: 02:30 does not exist.
  const zone = 'Europe/Paris', mine = world([{id: 'r1', sessionId: 'a', dueAt: '2027-03-26T01:30:00.000Z', createdAt: '2027-03-01T00:00:00.000Z'}], at('2027-03-24T12:00:00Z'));
  const moved = at(mine.act({action: 'reminder.move', id: 'r1', day: '2027-03-28', zone}).dueAt), clock = wallClock(moved, zone);
  assert.deepEqual([clock.year, clock.month, clock.day, clock.minute], [2027, 3, 28, 30], 'on that day, at half past');
  assert.ok([1, 3].includes(clock.hour));
  assert.deepEqual(mine.week(zone).days.find((day) => day.items.length).day, '2027-03-28');
  // The day after the change, 09:00 stays 09:00 (an hour earlier in UTC).
  const nine = world([{id: 'r1', sessionId: 'a', dueAt: '2027-03-26T08:00:00.000Z', createdAt: '2027-03-01T00:00:00.000Z'}], at('2027-03-24T12:00:00Z'));
  assert.equal(nine.act({action: 'reminder.move', id: 'r1', day: '2027-03-29', zone}).dueAt, '2027-03-29T07:00:00.000Z');
  // Read from Tokyo, where it shows at 17:00 on the 26th, later 16:00: the day and the hour are those of the device that moves it.
  assert.equal(nine.act({action: 'reminder.move', id: 'r1', day: '2027-03-30', zone: 'Asia/Tokyo'}).dueAt, '2027-03-30T07:00:00.000Z');
  // A day of Tokyo that is already the next day there: 00:30 Tokyo on the 27th is 15:30 UTC on the 26th.
  const late = world([{id: 'r1', sessionId: 'a', dueAt: '2027-03-26T15:30:00.000Z', createdAt: '2027-03-01T00:00:00.000Z'}], at('2027-03-24T12:00:00Z'));
  assert.equal(late.act({action: 'reminder.move', id: 'r1', day: '2027-03-25', zone: 'Asia/Tokyo'}).dueAt, '2027-03-24T15:30:00.000Z');
  refused(() => late.act({action: 'reminder.move', id: 'r1', day: '2027-03-24', zone: 'Asia/Tokyo'}), 409, /^00:30 of that day has already passed/);
});
