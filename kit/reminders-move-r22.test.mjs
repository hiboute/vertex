// Round 13 hardening: the day passed over, read on a device whose clocks are not those of the series.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {changeReminders, remindersOf, remindersView, weekView} from './reminders.js';

const at = (iso) => Date.parse(iso);
const rows = [{id: 'a', title: 'Budget'}], known = new Set(['a']);
const world = (reminders, start) => {
  const data = {reminders}; let clock = start;
  return {data, at: (ms) => { clock = ms; }, act: (body) => changeReminders(data, body, {known, now: () => clock}).reminder, stored: () => remindersOf(data)[0],
    then: (zone) => { const view = remindersView({rows, reminders: remindersOf(data), now: clock, zone}); return [...view.due, ...view.upcoming][0].then; },
    week: (zone) => weekView({rows, reminders: remindersOf(data), now: clock, zone}).days.map((day) => [day.label, ...day.items.map((item) => `${item.time}${item.due ? ' due' : ''}${item.not ? `, ${item.not}` : ''}`)])};
};
const series = (repeat, anchor, zone) => ({id: 'r1', sessionId: 'a', dueAt: anchor, createdAt: '2026-11-01T00:00:00.000Z', repeat, zone, anchor});

test('Next 7 days: the day passed over is named on the clocks the days of the view are on', () => {
  // Every Tuesday at 00:30 in Tokyo, which is every Monday at 16:30 in Paris. Read in Paris on Thursday 12.
  const mine = world([series('week', '2026-11-16T15:30:00.000Z', 'Asia/Tokyo')], at('2026-11-12T15:00:00Z'));
  assert.deepEqual(mine.week('Europe/Paris').filter((day) => day.length > 1), [['Monday 16 November', '16:30']]);
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'Europe/Paris'});
  // The view has no row on Monday any more: that is the day it says, not the Tuesday of Tokyo.
  assert.deepEqual(mine.week('Europe/Paris').filter((day) => day.length > 1), [['Sunday 15 November', '16:30, not this Monday']]);
  assert.deepEqual(mine.week('Asia/Tokyo').filter((day) => day.length > 1), [['Monday 16 November', '00:30, not this Tuesday']]);
  // The repeat words name the zone of the series, and the day is the one of that zone.
  assert.equal(mine.then('Europe/Paris'), 'then every Tuesday at 00:30 (Asia/Tokyo time), not this Tuesday');
  // A device that names no zone: the days of the view are on UTC clocks, the day passed over too (Monday 15:30).
  assert.deepEqual(mine.week(undefined).filter((day) => day.length > 1), [['Sunday 15 November', '15:30, not this Monday']]);
});

test('"not today" is said only when the day passed over is today on the device too', () => {
  // Every Monday at 23:30 in Los Angeles, which is Tuesday at 08:30 in Paris. Moved to Sunday, and left due.
  const mine = world([series('week', '2026-11-17T07:30:00.000Z', 'America/Los_Angeles')], at('2026-11-12T15:00:00Z'));
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'Europe/Paris'});
  // Monday 20:00 in Paris, 11:00 in Los Angeles: the time passed over is tomorrow morning in Paris.
  mine.at(at('2026-11-16T19:00:00Z'));
  assert.equal(mine.then('Europe/Paris'), 'then every Monday at 23:30 (America/Los_Angeles time), not this Monday');
  assert.equal(mine.then('America/Los_Angeles'), 'then every Monday at 23:30, not today');
  assert.deepEqual(mine.week('Europe/Paris')[0], ['Today, Monday 16 November', '08:30 due, not this Tuesday']);
  // Tuesday 01:00 in Paris, still Monday in Los Angeles: today on both.
  mine.at(at('2026-11-17T00:00:00Z'));
  assert.equal(mine.then('Europe/Paris'), 'then every Monday at 23:30 (America/Los_Angeles time), not today');
  assert.deepEqual(mine.week('Europe/Paris')[0], ['Today, Tuesday 17 November', '08:30 due, not today']);
  // A device that names no zone the harness knows: the clocks of the series decide alone.
  mine.at(at('2026-11-16T19:00:00Z'));
  assert.equal(mine.then('Mars/Olympus'), 'then every Monday at 23:30 (America/Los_Angeles time), not today');
  assert.equal(mine.then(undefined), 'then every Monday at 23:30 (America/Los_Angeles time), not today');
});
