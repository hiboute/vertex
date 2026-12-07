// Round 14: a series on other clocks than the device says its own hour beside the hour of the device.
import assert from 'node:assert/strict';
import test from 'node:test';
import { remindersView, thereWords, weekView } from './reminders.js';

const iso = (text) => new Date(text).toISOString();
const rows = [{ id: 's1', title: 'Fix the build' }, { id: 's2', title: 'Stand-up' }];
// Every Tuesday 00:30 in Tokyo, from Tuesday 10 November 2026 (Monday 15:30 UTC, 16:30 in Paris).
const tokyo = { id: 'a', sessionId: 's1', dueAt: iso('2026-11-09T15:30:00Z'), createdAt: iso('2026-11-01T00:00:00Z'), repeat: 'week', zone: 'Asia/Tokyo', anchor: iso('2026-11-09T15:30:00Z') };
// Every day 09:00 in Paris (08:00 UTC in winter).
const paris = { id: 'b', sessionId: 's2', dueAt: iso('2026-11-10T08:00:00Z'), createdAt: iso('2026-11-01T00:00:00Z'), repeat: 'day', zone: 'Europe/Paris', anchor: iso('2026-11-10T08:00:00Z') };
const once = { id: 'c', sessionId: 's2', dueAt: iso('2026-11-10T08:00:00Z'), createdAt: iso('2026-11-01T00:00:00Z') };
const now = Date.parse('2026-11-09T10:00:00Z');

test('the hour of the series on its own clocks, with the day when it is another day there, and nothing when the clocks agree', () => {
  const at = Date.parse(tokyo.dueAt);
  assert.equal(thereWords(tokyo, at, 'Europe/Paris'), 'Tuesday 00:30 Asia/Tokyo time');
  assert.equal(thereWords(tokyo, at, 'Asia/Seoul'), '', 'Seoul shows the same day and hour as Tokyo');
  assert.equal(thereWords(tokyo, at, 'Asia/Tokyo'), '');
  assert.equal(thereWords(paris, Date.parse(paris.dueAt), 'Europe/London'), '09:00 Europe/Paris time', 'the same day: the hour alone');
  assert.equal(thereWords(paris, Date.parse(paris.dueAt), 'Europe/Berlin'), '');
  // A device that names no zone the harness knows is read on UTC clocks, as its week is.
  assert.equal(thereWords(paris, Date.parse(paris.dueAt), 'Mars/Olympus'), '09:00 Europe/Paris time');
  assert.equal(thereWords(paris, Date.parse(paris.dueAt), undefined), '09:00 Europe/Paris time');
  assert.equal(thereWords({ ...paris, zone: 'UTC' }, Date.parse(paris.dueAt), undefined), '');
  // A reminder told once follows no zone.
  assert.equal(thereWords(once, Date.parse(once.dueAt), 'Asia/Tokyo'), '');
  // Zones that agree in winter only: said in summer, when their hours differ (London and Lisbon agree, London and Reykjavik do not).
  const london = { ...paris, zone: 'Europe/London' };
  assert.equal(thereWords(london, Date.parse('2026-12-01T09:00:00Z'), 'Atlantic/Reykjavik'), '');
  assert.equal(thereWords(london, Date.parse('2026-07-01T08:00:00Z'), 'Atlantic/Reykjavik'), '09:00 Europe/London time');
});

test('Today and Reminders: a row of a series on other clocks holds its own hour, a row on the same clocks or told once holds nothing more', () => {
  const view = (zone) => remindersView({ rows, reminders: [tokyo, paris], now, zone });
  assert.deepEqual(view('Europe/Paris').upcoming.map((item) => [item.id, item.there]), [['a', 'Tuesday 00:30 Asia/Tokyo time'], ['b', undefined]]);
  assert.deepEqual(view('Asia/Tokyo').upcoming.map((item) => [item.id, item.there]), [['a', undefined], ['b', '09:00 Europe/Paris time']]);
  assert.equal('there' in remindersView({ rows, reminders: [once], now, zone: 'Asia/Tokyo' }).upcoming[0], false);
  // Moved by Later: the hour said is the one of the time the row shows, not the hour of the series.
  const later = { ...paris, dueAt: iso('2026-11-10T10:15:00Z') };
  assert.equal(remindersView({ rows, reminders: [later], now, zone: 'Asia/Tokyo' }).upcoming[0].there, '11:15 Europe/Paris time');
  // Due: the same.
  assert.equal(remindersView({ rows, reminders: [tokyo], now: now + 86_400_000, zone: 'Europe/Paris' }).due[0].there, 'Tuesday 00:30 Asia/Tokyo time');
});

test('Next 7 days: each row of a series on other clocks holds its own hour beside the hour of the device, and none when the clocks agree', () => {
  const week = (zone) => weekView({ rows, reminders: [tokyo, paris, { ...once, sessionId: 's1', id: 'c' }], now, zone }).days.flatMap((day) => day.items.map((item) => [day.day, item.id, item.time, item.there]));
  const here = week('Europe/Paris');
  assert.deepEqual(here.filter((row) => row[1] === 'a'), [['2026-11-09', 'a', '16:30', 'Tuesday 00:30 Asia/Tokyo time']]);
  assert.deepEqual(here.filter((row) => row[1] !== 'a').map((row) => row[3]), Array(7).fill(undefined), 'the daily one of Paris (six days of the view) and the one told once');
  const there = week('Asia/Tokyo');
  assert.deepEqual(there.filter((row) => row[1] === 'a').map((row) => row.slice(2)), [['00:30', undefined]]);
  assert.deepEqual(there.filter((row) => row[1] === 'b').map((row) => row.slice(2)), Array(6).fill(['17:00', '09:00 Europe/Paris time']));
  // A device whose zone is not known: the days are on UTC clocks, and the series says its own.
  assert.deepEqual(week('Mars/Olympus').filter((row) => row[1] === 'b').map((row) => row.slice(2)), Array(6).fill(['08:00', '09:00 Europe/Paris time']));
});
