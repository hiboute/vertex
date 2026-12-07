// Round 14 hunt: the hour of a series on its own clocks (`thereWords`, `there` on the rows) around clock changes,
// in zones off the hour, two calendar days apart, and for a device that names no zone the harness knows.
import assert from 'node:assert/strict';
import test from 'node:test';
import {changeReminders, instantOf, nextTime, remindersOf, remindersView, thereWords, wallClock, weekView} from './reminders.js';

const iso = (ms) => new Date(ms).toISOString();
const series = (zone, year, month, day, hour, minute = 0, repeat = 'day') => { const at = instantOf({year, month, day, hour, minute}, zone); return {id: 'aaaaaaaaaaaa', sessionId: 's1', dueAt: iso(at), createdAt: iso(at - 86_400_000), repeat, zone, anchor: iso(at)}; };
const rows = [{id: 's1', title: 'Fix the build'}];

test('the weeks when only one of the two zones has changed its clocks: the hour of the device moves, the hour of the series is said the same', () => {
  // 09:00 in Paris every day, read in New York. Paris leaves summer time on 25 October 2026, New York on 1 November.
  const item = series('Europe/Paris', 2026, 10, 23, 9), seen = [];
  for (let at = Date.parse(item.dueAt), n = 0; n < 12; at = nextTime(item, at), n++) seen.push([wallClock(at, 'America/New_York').hour, thereWords(item, at, 'America/New_York')]);
  assert.deepEqual(seen.map(([hour]) => hour), [3, 3, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3]);
  assert.deepEqual([...new Set(seen.map(([, words]) => words))], ['09:00 Europe/Paris time']);
  // Next 7 days of that week, in New York: 04:00 until Saturday, 03:00 from the Sunday the clocks there change.
  const week = weekView({rows, reminders: [item], now: Date.parse('2026-10-29T12:00:00Z'), zone: 'America/New_York'});
  assert.deepEqual(week.days.flatMap((day) => day.items.map((row) => [day.day, row.time, row.there])).filter(([day]) => day >= '2026-10-31' && day <= '2026-11-03'), [['2026-10-31', '04:00', '09:00 Europe/Paris time'], ['2026-11-01', '03:00', '09:00 Europe/Paris time'], ['2026-11-02', '03:00', '09:00 Europe/Paris time'], ['2026-11-03', '03:00', '09:00 Europe/Paris time']]);
});

test('an hour the clocks of the series skip: the row says the hour those clocks really show at that time', () => {
  // 02:30 in Paris every day. On 29 March 2026 the clocks go from 02:00 to 03:00: that day it comes at 01:30 there.
  const item = series('Europe/Paris', 2026, 3, 27, 2, 30), seen = [];
  for (let at = Date.parse(item.dueAt), n = 0; n < 4; at = nextTime(item, at), n++) seen.push(thereWords(item, at, 'UTC'));
  assert.deepEqual(seen, ['02:30 Europe/Paris time', '02:30 Europe/Paris time', '01:30 Europe/Paris time', '02:30 Europe/Paris time']);
});

test('zones off the hour, and two that never agree by the minute: the hour of the series is always said', () => {
  const item = series('Asia/Kolkata', 2026, 11, 17, 9), at = Date.parse(item.dueAt);
  assert.deepEqual(['Asia/Kathmandu', 'Australia/Lord_Howe', 'UTC', 'Asia/Colombo', 'Asia/Calcutta'].map((zone) => thereWords(item, at, zone)), ['09:00 Asia/Kolkata time', '09:00 Asia/Kolkata time', '09:00 Asia/Kolkata time', '', '']);
  const view = remindersView({rows, reminders: [item], now: at - 3_600_000, zone: 'Asia/Kathmandu'});
  assert.deepEqual([view.upcoming[0].there, view.upcoming[0].then], ['09:00 Asia/Kolkata time', 'then every day at 09:00 (Asia/Kolkata time)']);
});

test('the same hour on the clock and another day, or two days apart: the day of the series is named', () => {
  // Every Tuesday 00:30 on Kiritimati (14 hours ahead of UTC).
  const item = series('Pacific/Kiritimati', 2026, 11, 17, 0, 30, 'week'), at = Date.parse(item.dueAt);
  // Honolulu shows the same 00:30, a day before. Pago Pago shows 23:30 two days before.
  assert.deepEqual([wallClock(at, 'Pacific/Honolulu'), wallClock(at, 'Pacific/Pago_Pago')].map((clock) => [clock.day, clock.hour, clock.minute]), [[16, 0, 30], [15, 23, 30]]);
  assert.deepEqual(['Pacific/Honolulu', 'Pacific/Pago_Pago', 'Pacific/Kiritimati'].map((zone) => thereWords(item, at, zone)), ['Tuesday 00:30 Pacific/Kiritimati time', 'Tuesday 00:30 Pacific/Kiritimati time', '']);
  const week = weekView({rows, reminders: [item], now: at - 3 * 86_400_000, zone: 'Pacific/Pago_Pago'}).days.filter((day) => day.items.length);
  assert.deepEqual(week.map((day) => [day.day, day.items[0].time, day.items[0].there]), [['2026-11-15', '23:30', 'Tuesday 00:30 Pacific/Kiritimati time']]);
});

test('a device that names no zone the harness knows is read as UTC, in the list and in Next 7 days', () => {
  const item = series('Europe/Paris', 2026, 11, 17, 9), at = Date.parse(item.dueAt), now = at - 86_400_000;
  for (const zone of [undefined, '', 'Nowhere/Zone', 'Etc/Unknown', 'x'.repeat(80)]) {
    assert.equal(thereWords(item, at, zone), '09:00 Europe/Paris time', String(zone));
    assert.equal(remindersView({rows, reminders: [item], now, zone}).upcoming[0].there, '09:00 Europe/Paris time', String(zone));
    const week = weekView({rows, reminders: [item], now, zone});
    assert.deepEqual([week.zone, week.days[1].items[0].time, week.days[1].items[0].there], ['UTC', '08:00', '09:00 Europe/Paris time'], String(zone));
  }
  // A series of UTC clocks then says nothing more on its rows: they are the clocks its days are counted on.
  const plain = series('UTC', 2026, 11, 17, 9);
  assert.equal(remindersView({rows, reminders: [plain], now, zone: 'Nowhere/Zone'}).upcoming[0].there, undefined);
  assert.equal(weekView({rows, reminders: [plain], now, zone: 'Nowhere/Zone'}).days[1].items[0].there, undefined);
});

test('a time moved by Later or Move says the hour of that time, and a series that no longer repeats says none', () => {
  const data = {reminders: [series('Europe/Paris', 2026, 11, 17, 9)]}, known = new Set(['s1']), now = Date.parse('2026-11-16T12:00:00Z');
  // Moved, as one more time, to the day before at the hour it has in Tokyo (17:00 there, 09:00 in Paris).
  changeReminders(data, {action: 'reminder.move', id: 'aaaaaaaaaaaa', day: '2026-11-17', zone: 'Asia/Tokyo', instead: false}, {known, now: () => now - 86_400_000});
  changeReminders(data, {action: 'reminder.later', id: 'aaaaaaaaaaaa', when: 'at', at: '2026-11-16T15:20:00Z'}, {known, now: () => now});
  const view = remindersView({rows, reminders: remindersOf(data), now, zone: 'Asia/Tokyo'});
  assert.deepEqual([view.upcoming[0].dueAt, view.upcoming[0].there], ['2026-11-16T15:20:00.000Z', 'Monday 16:20 Europe/Paris time']);
  const week = weekView({rows, reminders: remindersOf(data), now, zone: 'Asia/Tokyo'}).days.flatMap((day) => day.items.map((row) => [day.day, row.time, row.there]));
  assert.deepEqual(week.slice(0, 2), [['2026-11-17', '00:20', 'Monday 16:20 Europe/Paris time'], ['2026-11-17', '17:00', '09:00 Europe/Paris time']]);
  changeReminders(data, {action: 'reminder.stop', id: 'aaaaaaaaaaaa'}, {known, now: () => now});
  assert.equal(remindersView({rows, reminders: remindersOf(data), now, zone: 'Asia/Tokyo'}).upcoming[0].there, undefined);
});
