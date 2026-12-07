// Round 12 bug hunt: Move "instead of this time" on a repeating reminder, against Done, Later, Stop repeating and the gate.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView, weekView} from './reminders.js';

const at = (iso) => Date.parse(iso), DAY = 86_400_000;
const rows = [{id: 'a', title: 'Budget'}], known = new Set(['a']);
const world = (reminders, start) => {
  const data = {reminders}; let clock = start;
  return {data, at: (ms) => { clock = ms; }, act: (body) => changeReminders(data, body, {known, now: () => clock}).reminder, stored: () => remindersOf(data)[0],
    // The times listed in the days to come, as the week view shows them.
    listed: (days = 14) => weekView({rows, reminders: remindersOf(data), now: clock, zone: 'UTC', days}).days.flatMap((day) => day.items.map((item) => item.at.slice(0, 16))),
    // The times told from `clock` on while the agent runs, one reading every quarter of an hour.
    told: (days = 14) => { const seen = new Set(); for (let t = clock; t <= clock + days * DAY; t += 15 * 60_000) for (const notice of dueNotices(remindersView({rows, reminders: remindersOf(data), now: t}))) seen.add(new Date(parseInt(notice.id.split(':')[2], 36) * 60_000).toISOString().slice(0, 16)); return [...seen]; }};
};
const series = (repeat, anchor) => ({id: 'r1', sessionId: 'a', dueAt: anchor, createdAt: '2026-11-01T00:00:00.000Z', repeat, zone: 'UTC', anchor});

test('a time passed with Done does not come back when the next one is moved before it: that day is refused with the reason', () => {
  // Every Tuesday at 09:00. Thursday 12: Done on Tuesday 17 (it is then at Tuesday 24). Move, instead of Tuesday 24, to Monday 16:
  // Tuesday 17 lies between, and the reminder would be told on it again although the notice says "instead of Tuesday 24".
  const mine = world([series('week', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  assert.equal(mine.act({action: 'reminder.done', id: 'r1', dueAt: '2026-11-17T09:00:00.000Z', repeat: 'week'}).dueAt, '2026-11-24T09:00:00.000Z');
  assert.throws(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'}), (error) => error.status === 409 && /marked as done/.test(error.message) && !error.message.includes(String.fromCharCode(0x2014)));
  assert.deepEqual([mine.stored().dueAt, mine.stored().skip, mine.listed()], ['2026-11-24T09:00:00.000Z', undefined, ['2026-11-24T09:00']]);
  // The day of that passed time itself, or a later one, is taken: nothing comes back.
  assert.deepEqual([mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-18', zone: 'UTC'}).replaced, mine.told(21)], ['2026-11-24T09:00:00.000Z', ['2026-11-18T09:00', '2026-12-01T09:00']]);
});

test('every day: Done twice, then Move to the first of the passed days is taken, to a day before a passed one is refused', () => {
  // Every day at 09:00, at Tuesday 17. Done twice: Thursday 19. Moved to Tuesday 17 it would be told on Wednesday 18 as well.
  const mine = world([series('day', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  mine.act({action: 'reminder.done', id: 'r1'}); mine.act({action: 'reminder.done', id: 'r1'});
  assert.equal(mine.stored().dueAt, '2026-11-19T09:00:00.000Z');
  assert.throws(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-17', zone: 'UTC'}), /marked as done/);
  assert.throws(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-14', zone: 'UTC'}), /marked as done/);
  // Wednesday 18 is the day before the one it is at: no time of the series lies between.
  assert.deepEqual([mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-18', zone: 'UTC'}).replaced, mine.listed(9)], ['2026-11-19T09:00:00.000Z', ['2026-11-18T09:00', '2026-11-20T09:00']]);
  // As one more time keeps what it always did: the series keeps every one of its times.
  const more = world([series('day', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  more.act({action: 'reminder.done', id: 'r1'}); more.act({action: 'reminder.done', id: 'r1'});
  assert.equal(more.act({action: 'reminder.move', id: 'r1', day: '2026-11-14', zone: 'UTC', instead: false}).dueAt, '2026-11-14T09:00:00.000Z');
});

test('a series of week days set on a Sunday: its first time, passed with Done, does not come back either', () => {
  // Set for Sunday 25 October 16:30, every week day: Sunday is its first time, then Monday. Done before Sunday: at Monday 26.
  const mine = world([series('weekdays', '2026-10-25T16:30:00.000Z')], at('2026-10-21T15:58:00Z'));
  assert.equal(mine.act({action: 'reminder.done', id: 'r1'}).dueAt, '2026-10-26T16:30:00.000Z');
  assert.throws(() => mine.act({action: 'reminder.move', id: 'r1', day: '2026-10-24', zone: 'UTC'}), /marked as done/);
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-10-25', zone: 'UTC'}).dueAt, '2026-10-25T16:30:00.000Z');
  assert.deepEqual(mine.told(7), ['2026-10-25T16:30', '2026-10-27T16:30']);
});

test('moved instead, then moved again and again: one time of the series is replaced, never two, and the gate is given the same', () => {
  // Every Tuesday at 09:00, at Tuesday 17. To Monday 16, to Sunday 15, to Thursday 19, back to Saturday 14: always instead of Tuesday 17.
  const mine = world([series('week', '2026-11-10T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  mine.data.reminders[0].dueAt = '2026-11-17T09:00:00.000Z';
  for (const [day, skip] of [['2026-11-16', '2026-11-17T09:00:00.000Z'], ['2026-11-15', '2026-11-17T09:00:00.000Z'], ['2026-11-19', undefined], ['2026-11-14', '2026-11-17T09:00:00.000Z']]) {
    assert.equal(mine.act({action: 'reminder.move', id: 'r1', day, zone: 'UTC'}).replaced, '2026-11-17T09:00:00.000Z', day);
    assert.deepEqual([mine.stored().skip, mine.told(21)], [skip, [`${day}T09:00`, '2026-11-24T09:00', '2026-12-01T09:00']], day);
    const view = remindersView({rows, reminders: remindersOf(mine.data), now: at('2026-11-12T15:00:00Z')});
    assert.deepEqual(aheadNotices(view, remindersOf(mine.data)).map((item) => [item.dueAt.slice(0, 10), item.skip]), [[day, skip]], day);
  }
  // Later on the moved time, to after the replaced one: that one is still not told. Stop repeating keeps the moved time only.
  mine.at(at('2026-11-14T09:30:00Z'));
  assert.equal(mine.act({action: 'reminder.later', id: 'r1', when: 'at', at: '2026-11-17T12:00:00.000Z'}).dueAt, '2026-11-17T12:00:00.000Z');
  assert.deepEqual([mine.stored().skip, mine.told(11)], [undefined, ['2026-11-17T12:00', '2026-11-24T09:00']]);
  assert.deepEqual([mine.act({action: 'reminder.stop', id: 'r1'}).dueAt, mine.stored().repeat, mine.stored().skip, mine.told(21)], ['2026-11-17T12:00:00.000Z', undefined, undefined, ['2026-11-17T12:00']]);
});

test('moved instead and set again for the same chat: the new series has every one of its times', () => {
  const mine = world([series('week', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'});
  assert.equal(mine.stored().skip, '2026-11-17T09:00:00.000Z');
  mine.act({action: 'reminder.set', sessionId: 'a', when: 'at', at: '2026-11-17T09:00:00.000Z', zone: 'UTC'});
  assert.deepEqual([mine.stored().skip, mine.stored().repeat, mine.told(13)], [undefined, 'week', ['2026-11-17T09:00', '2026-11-24T09:00']]);
});

test('a time added before the series (as one more time, or with Later), then moved instead: the answer names the time that moved, not one long past', () => {
  // Every Tuesday at 09:00, the next one on Tuesday 17. One more time on Monday 16, then that Monday moved to Sunday 15.
  const mine = world([series('week', '2026-11-10T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  mine.data.reminders[0].dueAt = '2026-11-17T09:00:00.000Z';
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC', instead: false}).replaced, undefined);
  const moved = mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'UTC'});
  // It was said "instead of Tuesday 10 November", a time told two days ago. Tuesday 17 is still told: it was never replaced.
  assert.deepEqual([moved.dueAt, moved.replaced, mine.told(9)], ['2026-11-15T09:00:00.000Z', '2026-11-16T09:00:00.000Z', ['2026-11-15T09:00', '2026-11-17T09:00']]);
  // Left due at its time and put an hour later, then moved to Thursday: instead of the time it was put at.
  const late = world([series('week', '2026-11-10T09:00:00.000Z')], at('2026-11-17T09:05:00Z'));
  assert.equal(late.act({action: 'reminder.later', id: 'r1', when: 'hour'}).dueAt, '2026-11-17T10:05:00.000Z');
  assert.deepEqual([late.act({action: 'reminder.move', id: 'r1', day: '2026-11-19', zone: 'UTC'}).replaced, late.told(9)], ['2026-11-17T10:05:00.000Z', ['2026-11-19T10:05', '2026-11-24T09:00']]);
  // Left due and moved: instead of the time it was told for, as before.
  const due = world([series('week', '2026-11-10T09:00:00.000Z')], at('2026-11-17T09:05:00Z'));
  assert.equal(due.act({action: 'reminder.move', id: 'r1', day: '2026-11-19', zone: 'UTC'}).replaced, '2026-11-17T09:00:00.000Z');
});
