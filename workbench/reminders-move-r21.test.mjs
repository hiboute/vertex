// Round 13: a reminder moved instead of one time says so in its repeat words; "As one more time" lists only the days the server takes.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {changeReminders, notWords, remindersOf, remindersView, repeatWords, weekView} from './reminders.js';

const at = (iso) => Date.parse(iso), DAY = 86_400_000, HOUR = 3_600_000;
const rows = [{id: 'a', title: 'Budget'}], known = new Set(['a']);
const world = (reminders, start) => {
  const data = {reminders}; let clock = start;
  return {data, at: (ms) => { clock = ms; }, act: (body) => changeReminders(data, body, {known, now: () => clock}).reminder, stored: () => remindersOf(data)[0],
    then: (zone = 'UTC') => { const view = remindersView({rows, reminders: remindersOf(data), now: clock, zone}); return [...view.due, ...view.upcoming][0].then; },
    week: (zone = 'UTC') => weekView({rows, reminders: remindersOf(data), now: clock, zone}).days};
};
const series = (repeat, anchor, zone = 'UTC') => ({id: 'r1', sessionId: 'a', dueAt: anchor, createdAt: '2026-11-01T00:00:00.000Z', repeat, zone, anchor});

test('moved instead of one time: the repeat words say which day is passed over, until that day has come', () => {
  // Every Tuesday at 09:00. Thursday 12: the time of Tuesday 17 is moved to Monday 16.
  const mine = world([series('week', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  assert.equal(mine.then(), 'then every Tuesday at 09:00');
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC'});
  assert.equal(mine.then(), 'then every Tuesday at 09:00, not this Tuesday');
  // Next 7 days: the row of the moved time says it, beside how it repeats. No other row does.
  assert.deepEqual(mine.week().flatMap((day) => day.items.map((item) => [item.at.slice(0, 10), item.not])), [['2026-11-16', 'not this Tuesday']]);
  // Left due on Monday, read on Tuesday before 09:00: it is today. After 09:00 the day has passed: nothing more to say.
  mine.at(at('2026-11-17T08:00:00Z'));
  assert.equal(mine.then(), 'then every Tuesday at 09:00, not today');
  mine.at(at('2026-11-17T09:00:00Z'));
  assert.equal(mine.then(), 'then every Tuesday at 09:00');
  assert.deepEqual(mine.week()[0].items.map((item) => item.not), [undefined]);
  // Done: the series goes on, and says nothing of a day passed over.
  mine.act({action: 'reminder.done', id: 'r1'});
  assert.deepEqual([mine.stored().dueAt, mine.then()], ['2026-11-24T09:00:00.000Z', 'then every Tuesday at 09:00']);
});

test('moved as one more time, moved back, stopped, or told once: nothing is said of a day passed over', () => {
  const mine = world([series('week', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'UTC', instead: false});
  assert.equal(mine.then(), 'then every Tuesday at 09:00');
  // That added time moved to Sunday: it is the added one that moves, Tuesday is still told.
  assert.equal(mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'UTC'}).replaced, '2026-11-16T09:00:00.000Z');
  assert.equal(mine.then(), 'then every Tuesday at 09:00');
  // Moved instead, then moved again onto the day it replaced: it is on its day.
  const back = world([series('week', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  back.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'UTC'});
  assert.equal(back.then(), 'then every Tuesday at 09:00, not this Tuesday');
  back.act({action: 'reminder.move', id: 'r1', day: '2026-11-17', zone: 'UTC'});
  assert.equal(back.then(), 'then every Tuesday at 09:00');
  // Stop repeating: told once, no repeat words at all.
  back.act({action: 'reminder.move', id: 'r1', day: '2026-11-15', zone: 'UTC'}); back.act({action: 'reminder.stop', id: 'r1'});
  assert.equal(remindersView({rows, reminders: remindersOf(back.data), now: at('2026-11-12T15:00:00Z')}).upcoming[0].then, undefined);
  assert.equal(notWords({id: 'x', sessionId: 'a', dueAt: '2026-11-16T09:00:00.000Z', skip: '2026-11-17T09:00:00.000Z'}, at('2026-11-12T15:00:00Z')), '');
  assert.equal(repeatWords({id: 'x', sessionId: 'a', dueAt: '2026-11-16T09:00:00.000Z', skip: 'soon', repeat: 'week', zone: 'UTC', anchor: '2026-11-17T09:00:00.000Z'}, 'UTC', at('2026-11-12T15:00:00Z')), 'then every Tuesday at 09:00');
});

test('the day passed over is the one the clocks of the series show, after the zone when it is named; a day a week away or more is written in full', () => {
  // Every day at 00:30 in Tokyo (15:30 UTC the day before). Read in Paris.
  const mine = world([series('day', '2026-11-16T15:30:00.000Z', 'Asia/Tokyo')], at('2026-11-12T15:00:00Z'));
  mine.act({action: 'reminder.move', id: 'r1', day: '2026-11-16', zone: 'Asia/Tokyo'});
  assert.deepEqual([mine.stored().dueAt, mine.stored().skip], ['2026-11-15T15:30:00.000Z', '2026-11-16T15:30:00.000Z']);
  assert.equal(mine.then('Europe/Paris'), 'then every day at 00:30 (Asia/Tokyo time), not this Tuesday');
  assert.equal(mine.then('Asia/Tokyo'), 'then every day at 00:30, not this Tuesday');
  // Every Tuesday, Done on Tuesday 17 from Thursday 12, then Tuesday 24 moved to Wednesday 25: twelve days away.
  const far = world([series('week', '2026-11-17T09:00:00.000Z')], at('2026-11-12T15:00:00Z'));
  far.act({action: 'reminder.done', id: 'r1'});
  far.act({action: 'reminder.move', id: 'r1', day: '2026-11-25', zone: 'UTC'});
  assert.deepEqual([far.stored().dueAt, far.then()], ['2026-11-25T09:00:00.000Z', 'then every Tuesday at 09:00']);
  far.act({action: 'reminder.move', id: 'r1', day: '2026-11-23', zone: 'UTC'});
  assert.equal(far.then(), 'then every Tuesday at 09:00, not on Tuesday 24 November');
  far.at(at('2026-11-18T00:00:00Z'));
  assert.equal(far.then(), 'then every Tuesday at 09:00, not this Tuesday');
  assert(!far.then().includes(String.fromCharCode(0x2014)));
});

test('As one more time: the days listed are exactly the days the server takes', () => {
  const zones = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Europe/Paris'];
  let seen = 0;
  for (const repeat of ['day', 'weekdays', 'week']) for (const zone of zones) for (const ahead of [-30, 2, 26, 50, 74, 98, 150]) for (const prior of ['', 'done', 'instead']) {
    const now = at('2026-11-12T15:00:00Z'), anchor = new Date(now + ahead * HOUR).toISOString();
    const mine = world([series(repeat, anchor, zone)], Math.min(now, at(anchor) - HOUR));
    mine.at(now);
    try { if (prior === 'done') mine.act({action: 'reminder.done', id: 'r1'}); if (prior === 'instead') mine.act({action: 'reminder.move', id: 'r1', day: weekView({rows, reminders: remindersOf(mine.data), now, zone}).days[2].day, zone}); } catch { /* a day the server refuses: the series is as it was */ }
    const days = mine.week(zone), own = days.flatMap((day) => day.items).filter((item) => item.moreDays), label = `${repeat} ${zone} ${ahead} ${prior}`;
    const shown = days.flatMap((day) => day.items).filter((item) => item.at === mine.stored().dueAt);
    assert.deepEqual(own, shown, label);
    if (!own.length) continue;
    seen++;
    const before = JSON.stringify(mine.data);
    for (const day of days) {
      let taken = true;
      try { mine.act({action: 'reminder.move', id: 'r1', day: day.day, zone, instead: false}); } catch { taken = false; }
      mine.data.reminders = JSON.parse(before).reminders;
      assert.equal(own[0].moreDays.includes(day.day), taken, `${label} ${day.day}`);
    }
  }
  assert(seen > 150, String(seen));
});

test('As one more time: every Tuesday lists the days up to Tuesday, a reminder told once has no such list', () => {
  const mine = world([series('week', '2026-11-17T09:00:00.000Z'), {id: 'r2', sessionId: 'a', dueAt: '2026-11-14T09:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z'}], at('2026-11-12T15:00:00Z'));
  const items = mine.week().flatMap((day) => day.items);
  assert.deepEqual(items.map((item) => [item.id, item.moreDays]), [['r2', undefined], ['r1', ['2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17']]]);
});
