// Round 12: Move offers today for a due reminder whose hour is still to come today (`laterToday` of the week view).
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView, weekView} from './reminders.js';

const at = (iso) => Date.parse(iso);
const rows = [{id: 'a', title: 'Budget'}, {id: 'b', title: 'Stand-up'}], known = new Set(['a', 'b']);
const world = (reminders, start) => { const data = {reminders}; let clock = start; return {data, at: (ms) => { clock = ms; }, act: (body) => changeReminders(data, body, {known, now: () => clock}).reminder, week: (zone) => weekView({rows, reminders: remindersOf(data), now: clock, zone})}; };

test('a due reminder whose hour is still to come today says so, at every minute of the day, and Move to today is then taken', () => {
  // Due since Tuesday 22:00 in Paris. Every quarter of an hour of Wednesday: before 22:00 today is offered, from 22:00 on it is not.
  const zone = 'Europe/Paris', start = at('2026-11-10T23:00:00Z');
  for (let minute = 0; minute < 24 * 60; minute += 15) {
    const mine = world([{id: 'r1', sessionId: 'a', dueAt: '2026-11-10T21:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z'}], start + minute * 60_000);
    const [row] = mine.week(zone).days[0].items, ahead = minute < 22 * 60;
    assert.deepEqual([row.due, row.time, row.laterToday], [true, '22:00', ahead ? true : undefined], `at minute ${minute}`);
    // What the screen offers is what the server takes: today when it says so, a refusal when it does not.
    if (ahead) assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone}).dueAt, '2026-11-11T21:00:00.000Z');
    else assert.throws(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone}), /22:00 of that day has already passed/);
  }
});

test('only a due row says it: one to come does not, and the day is the one of the device that reads', () => {
  // Due since Tuesday 22:00 UTC, and another to come today at 23:00 UTC. Read on Wednesday at 10:00 UTC.
  const mine = world([{id: 'r1', sessionId: 'a', dueAt: '2026-11-10T22:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z'}, {id: 'r2', sessionId: 'b', dueAt: '2026-11-11T23:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z'}], at('2026-11-11T10:00:00Z'));
  assert.deepEqual(mine.week('UTC').days[0].items.map((item) => [item.id, item.time, item.laterToday]), [['r1', '22:00', true], ['r2', '23:00', undefined]]);
  // In Tokyo it is Wednesday 19:00 and the reminder was due at 07:00 of its clocks: that hour has passed today.
  assert.deepEqual(mine.week('Asia/Tokyo').days[0].items.map((item) => [item.id, item.time, item.laterToday]), [['r1', '07:00', undefined]]);
  // In Los Angeles it is Wednesday 02:00 and the reminder was due at 14:00: still to come.
  assert.deepEqual(mine.week('America/Los_Angeles').days[0].items.filter((item) => item.id === 'r1').map((item) => [item.time, item.laterToday]), [['14:00', true]]);
});

test('a repeating reminder left due: today is offered while its hour is ahead, and it goes there', () => {
  // Every day at 22:00 UTC, due since Tuesday. Wednesday 10:00: today 22:00 is the next time of the series, and it can go there.
  const daily = {id: 'r1', sessionId: 'a', dueAt: '2026-11-10T22:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', repeat: 'day', zone: 'UTC', anchor: '2026-11-10T22:00:00.000Z'};
  const mine = world([daily], at('2026-11-11T10:00:00Z')), today = mine.week('UTC').days[0].items;
  assert.deepEqual(today.map((item) => [item.time, item.due, item.laterToday]), [['22:00', true, true], ['22:00', undefined, undefined]]);
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-11', zone: 'UTC'}).dueAt, '2026-11-11T22:00:00.000Z');
  assert.deepEqual(mine.week('UTC').days.slice(0, 3).map((day) => day.items.map((item) => item.due ?? false)), [[false], [false], [false]]);
});

// Move on a repeating reminder is "instead of this time": the time it stood for is not told as well.
const view = (mine, clock) => remindersView({rows, reminders: remindersOf(mine.data), now: clock});
const refused = (run, status, words) => assert.throws(run, (error) => { assert.equal(error.status ?? 400, status); assert.match(error.message, words); return true; });
// Every week on Tuesday 09:00 UTC, from Tuesday 17 November 2026. It is Wednesday 11.
const weekly = () => ({id: 'r1', sessionId: 'a', dueAt: '2026-11-17T09:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', note: 'Weekly', repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z'});

test('a weekly reminder moved to the day before: told on that day, not on its own day as well, and the week after is as it was', () => {
  const mine = world([weekly()], at('2026-11-11T10:00:00Z'));
  assert.deepEqual(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'}), {id: 'r1', sessionId: 'a', dueAt: '2026-11-16T09:00:00.000Z', note: 'Weekly', repeat: 'week', replaced: '2026-11-17T09:00:00.000Z'});
  assert.deepEqual(mine.data.reminders, [{...weekly(), dueAt: '2026-11-16T09:00:00.000Z', skip: '2026-11-17T09:00:00.000Z'}]);
  // The week view shows Monday 16 only: Tuesday 17 is not a time of this reminder any more.
  assert.deepEqual(mine.week('UTC').days.flatMap((day) => day.items.map((item) => item.at)), ['2026-11-16T09:00:00.000Z']);
  // What the gate keeps to tell it while the agent is away says which time is passed over.
  assert.deepEqual(aheadNotices(view(mine, at('2026-11-11T10:00:00Z')), remindersOf(mine.data)).map((item) => [item.dueAt, item.skip]), [['2026-11-16T09:00:00.000Z', '2026-11-17T09:00:00.000Z']]);
  // Left due from Monday until Wednesday: one notice, the one of Monday. Tuesday tells nothing new.
  const told = new Set();
  for (let clock = at('2026-11-16T09:00:00Z'); clock <= at('2026-11-18T12:00:00Z'); clock += 3_600_000) for (const notice of dueNotices(view(mine, clock))) told.add(notice.id);
  assert.equal(told.size, 1);
  // Done on Wednesday: the next time is Tuesday 24, and nothing is remembered of the move.
  mine.at(at('2026-11-18T12:00:00Z'));
  assert.equal(mine.act({action: 'reminder.done', id: 'r1'}).dueAt, '2026-11-24T09:00:00.000Z');
  assert.deepEqual(mine.data.reminders, [{...weekly(), dueAt: '2026-11-24T09:00:00.000Z'}]);
});

test('Done on the moved day, before the time it replaced: the replaced time is passed over', () => {
  const mine = world([weekly()], at('2026-11-11T10:00:00Z'));
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'});
  mine.at(at('2026-11-16T09:05:00Z'));
  assert.equal(mine.act({action: 'reminder.done', id: 'r1'}).dueAt, '2026-11-24T09:00:00.000Z');
  assert.equal('skip' in mine.data.reminders[0], false);
});

test('instead of this time also goes after it, up to the time that follows and no further; moved again, the same time stays replaced', () => {
  const mine = world([weekly()], at('2026-11-11T10:00:00Z'));
  // Thursday 19, after Tuesday 17: Tuesday is not told (the reminder is not due before Thursday), nothing to pass over later.
  assert.deepEqual(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-19', zone: 'UTC'}), {id: 'r1', sessionId: 'a', dueAt: '2026-11-19T09:00:00.000Z', note: 'Weekly', repeat: 'week', replaced: '2026-11-17T09:00:00.000Z'});
  assert.equal('skip' in mine.data.reminders[0], false);
  assert.deepEqual(dueNotices(view(mine, at('2026-11-17T12:00:00Z'))), []);
  // Back to Sunday 15: it is still Tuesday 17 that it stands for.
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'UTC'}).replaced, '2026-11-17T09:00:00.000Z');
  assert.equal(mine.data.reminders[0].skip, '2026-11-17T09:00:00.000Z');
  // And to Monday 16, then to the Tuesday after (the 24th, the time that follows): allowed. Past it: refused, nothing moves.
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'}).replaced, '2026-11-17T09:00:00.000Z');
  const before = JSON.stringify(mine.data);
  refused(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-25', zone: 'UTC'}), 409, /^This reminder repeats, and the time after the one you move comes before that day\. Choose an earlier day, or stop repeating it first\.$/);
  assert.equal(JSON.stringify(mine.data), before);
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-24', zone: 'UTC'}).dueAt, '2026-11-24T09:00:00.000Z');
  assert.deepEqual(mine.data.reminders, [{...weekly(), dueAt: '2026-11-24T09:00:00.000Z'}]);
});

test('as one more time (`instead: false`) is still there: both days are told, as before', () => {
  const mine = world([weekly()], at('2026-11-11T10:00:00Z'));
  assert.deepEqual(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC', instead: false}), {id: 'r1', sessionId: 'a', dueAt: '2026-11-16T09:00:00.000Z', note: 'Weekly', repeat: 'week'});
  assert.deepEqual(mine.week('UTC').days.flatMap((day) => day.items.map((item) => item.at)), ['2026-11-16T09:00:00.000Z', '2026-11-17T09:00:00.000Z']);
  const told = new Set();
  for (let clock = at('2026-11-16T09:00:00Z'); clock <= at('2026-11-18T12:00:00Z'); clock += 3_600_000) for (const notice of dueNotices(view(mine, clock))) told.add(notice.id);
  assert.equal(told.size, 2);
});

test('Later and Stop repeating after a move: Later may pass the replaced time, and a stopped one forgets it', () => {
  const mine = world([weekly()], at('2026-11-11T10:00:00Z'));
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'});
  // Later to Wednesday 18: Tuesday 17 was replaced, so it is not "the next time of the series" that comes first.
  const later = mine.act({action: 'reminder.later', id: 'r1', when: 'at', at: '2026-11-18T09:00:00.000Z', zone: 'UTC'});
  assert.deepEqual([later.dueAt, later.seriesFirst], ['2026-11-18T09:00:00.000Z', undefined]);
  assert.equal('skip' in mine.data.reminders[0], false);
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'});
  mine.act({action: 'reminder.stop', id: 'r1'});
  assert.deepEqual(mine.data.reminders, [{id: 'r1', sessionId: 'a', dueAt: '2026-11-16T09:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', note: 'Weekly'}]);
});

test('a daily reminder moved to the next day: that day stands for both, and one moved while left due replaces the time told now', () => {
  // Every day at 09:00 UTC from Thursday 12. Moved to Friday 13: Thursday is not told, Friday once.
  const daily = {id: 'r1', sessionId: 'a', dueAt: '2026-11-12T09:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', repeat: 'day', zone: 'UTC', anchor: '2026-11-12T09:00:00.000Z'};
  const mine = world([daily], at('2026-11-11T10:00:00Z'));
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-13', zone: 'UTC'}).replaced, '2026-11-12T09:00:00.000Z');
  assert.deepEqual(mine.week('UTC').days.slice(0, 4).map((day) => day.items.length), [0, 0, 1, 1]);
  refused(() => world([daily], at('2026-11-11T10:00:00Z')).act({action: 'reminder.move', id: 'r1', day: '2026-11-14', zone: 'UTC'}), 409, /the time after the one you move/);
  // Left due since Thursday; it is Saturday 14, 10:00 (the time told now is Saturday 09:00). To Sunday 15: allowed, it is the time that follows.
  const left = world([daily], at('2026-11-14T10:00:00Z'));
  assert.equal(left.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'UTC'}).replaced, '2026-11-14T09:00:00.000Z');
  refused(() => world([daily], at('2026-11-14T10:00:00Z')).act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'}), 409, /the time after the one you move/);
});
