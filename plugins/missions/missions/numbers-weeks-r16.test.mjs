/**
 * Round 10 hardening: the last 8 weeks of the numbers (`weeksOf`) across a year end and a change of
 * the clocks, for a mission with no run and one with a thousand, and with runs that are not runs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeksOf, weekOf, missionNumbers, numbersCache } from './numbers.js';

const at = (iso) => Date.parse(iso), DAY = 86_400_000;
const run = (createdAt, status = 'verified', ms = 60_000, more = {}) => ({ id: `r-${createdAt}`, missionId: 'm', createdAt, finishedAt: createdAt, status, revision: 1, steps: ms === null ? [{ id: 's' }] : [{ id: 's', usage: { ms, tokens: 10, untracked: 0 } }], ...more });

// The Monday of the week a time is in, read another way: the date and the day of the week as the zone says them.
const formats = new Map();
function mondayIn(ms, timeZone) {
  if (!formats.has(timeZone)) formats.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' }));
  const parts = Object.fromEntries(formats.get(timeZone).formatToParts(ms).map((p) => [p.type, p.value]));
  const back = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) - back)).toISOString().slice(0, 10);
}

test('across a year end: eight Mondays in a row, named by their day and month, and each run in its week', () => {
  // Wednesday 6 January 2027. The week of 28 December holds the year end.
  const now = at('2027-01-06T10:00:00.000Z');
  const trend = weeksOf([run('2026-12-31T23:59:59.000Z'), run('2027-01-01T00:00:00.000Z'), run('2027-01-03T23:59:59.000Z'), run('2027-01-04T00:00:00.000Z'), run('2026-12-27T23:59:59.000Z', 'failed')], now);
  assert.deepEqual(trend.weeks.map((w) => w.from), ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']);
  assert.deepEqual(trend.weeks.map((w) => w.label), ['16 Nov', '23 Nov', '30 Nov', '7 Dec', '14 Dec', '21 Dec', '28 Dec', '4 Jan']);
  assert.deepEqual(trend.weeks.map((w) => w.runs), [0, 0, 0, 0, 0, 1, 3, 1]);
  assert.equal(trend.text, 'The last 8 weeks, the oldest first. Weeks of 16 Nov to 14 Dec: no run. Week of 21 Dec: 1 run, 0% ended verified, median 1 min. Week of 28 Dec: 3 runs, 100% ended verified, median 1 min. This week: 1 run, 100% ended verified, median 1 min.');
  // 1 January 2027 is a Friday: on that day this week began in the year before.
  assert.equal(weeksOf([], at('2027-01-01T12:00:00.000Z')).weeks.at(-1).from, '2026-12-28');
  // A leap day inside the eight weeks.
  assert.deepEqual(weeksOf([], at('2028-03-08T12:00:00.000Z')).weeks.map((w) => w.from).slice(-3), ['2028-02-21', '2028-02-28', '2028-03-06']);
});

test('across a change of the clocks, in any zone: every week is seven calendar days from a Monday, and every run is in the week its day says', () => {
  const zones = ['UTC', 'Europe/Paris', 'America/New_York', 'America/Sao_Paulo', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Niue', 'Asia/Kathmandu', 'Africa/Casablanca'];
  // Around the clocks going back and forward in Europe and America in 2026, a year end, and now.
  const nows = ['2026-03-08T07:30:00.000Z', '2026-03-29T01:30:00.000Z', '2026-03-30T00:10:00.000Z', '2026-10-25T00:30:00.000Z', '2026-10-25T23:30:00.000Z', '2026-11-01T06:30:00.000Z', '2026-11-02T04:59:00.000Z', '2026-12-31T23:59:59.000Z', '2027-01-01T00:00:00.000Z', '2026-11-12T11:00:00.000Z'].map(at);
  for (const zone of zones) for (const now of nows) {
    // One run every 7 hours and 13 minutes over ten weeks back, and a few after now.
    const runs = []; for (let t = now - 70 * DAY; t < now + 2 * DAY; t += 7 * 3_600_000 + 13 * 60_000) runs.push(run(new Date(t).toISOString()));
    const trend = weeksOf(runs, now, zone), says = `${zone} ${new Date(now).toISOString()}`;
    const thisMonday = mondayIn(now, zone);
    assert.equal(trend.weeks.at(-1).from, thisMonday, says);
    for (let i = 0; i < 8; i++) { assert.equal(Date.parse(trend.weeks[7].from) - Date.parse(trend.weeks[i].from), (7 - i) * 7 * DAY, says); assert.equal(new Date(trend.weeks[i].from).getUTCDay(), 1, says); }
    const expected = new Array(8).fill(0);
    for (const one of runs) { const t = Date.parse(one.createdAt); if (t > now && mondayIn(t, zone) !== thisMonday) continue; const i = trend.weeks.findIndex((w) => w.from === mondayIn(t, zone)); if (i >= 0) expected[i]++; }
    // A run after now on a later day of this week is in no week: only the days until today count.
    const got = trend.weeks.map((w) => w.runs), sure = weeksOf(runs.filter((one) => Date.parse(one.createdAt) <= now), now, zone).weeks.map((w) => w.runs);
    const pastOnly = new Array(8).fill(0); for (const one of runs) { const t = Date.parse(one.createdAt); if (t > now) continue; const i = trend.weeks.findIndex((w) => w.from === mondayIn(t, zone)); if (i >= 0) pastOnly[i]++; }
    assert.deepEqual(sure, pastOnly, says);
    for (let i = 0; i < 8; i++) assert.ok(got[i] >= pastOnly[i] && got[i] <= expected[i], `${says} week ${i}: ${got[i]} not between ${pastOnly[i]} and ${expected[i]}`);
    // The same weeks as "this week against last week".
    const week = weekOf(runs, now, zone); assert.deepEqual([got[7], got[6]], [week.now.runs, week.before.runs], says);
    assert.equal(trend.total, got.reduce((sum, n) => sum + n, 0)); assert.equal(trend.max, Math.max(...got));
  }
});

test('a mission with no run, and one with a thousand', () => {
  const now = at('2026-11-12T11:00:00.000Z');
  const none = weeksOf([], now, 'Europe/Paris');
  assert.deepEqual([none.total, none.max, none.text, none.weeks.length], [0, 0, 'No run in the last 8 weeks.', 8]);
  assert.ok(none.weeks.every((w) => w.runs === 0 && w.rate === null && w.medianMs === null && w.medianText === null));
  const many = []; for (let i = 0; i < 1000; i++) many.push(run(new Date(now - i * 3_600_000).toISOString(), i % 4 === 0 ? 'failed' : i % 7 === 0 ? 'running' : 'verified', 1000 * (i + 1), { id: `r${i}` }));
  const started = Date.now(), trend = weeksOf(many, now, 'Europe/Paris');
  // 1000 hours are 41 days and 16 hours: all of them are inside the eight weeks.
  assert.equal(trend.total, 1000); assert.equal(trend.weeks.length, 8);
  assert.ok(trend.weeks.every((w) => w.rate === null || (w.rate >= 0 && w.rate <= 100)));
  assert.ok(trend.text.length < 1200, String(trend.text.length));
  assert.ok(Date.now() - started < 5000);
  // In the table: one row, eight weeks, and the cache gives the same object until a run changes.
  const missions = [{ id: 'm', title: 'Busy', revision: 1 }, { id: 'idle', title: 'Idle', revision: 1 }];
  const read = numbersCache(), first = read(missions, many, now, 'Europe/Paris');
  assert.equal(first.rows[0].weeks.total, 1000); assert.equal(first.rows[1].weeks.total, 0);
  assert.equal(read(missions, many, now + 1000, 'Europe/Paris'), first);
  assert.equal(read.computed(), 1);
});

test('what is not a run, or has no time, is in no week and breaks nothing', () => {
  const now = at('2026-11-12T11:00:00.000Z');
  const odd = [{ id: 'a', missionId: 'm' }, { id: 'b', missionId: 'm', createdAt: 42 }, { id: 'c', missionId: 'm', createdAt: 'yesterday' }, { id: 'd', missionId: 'm', createdAt: null, status: 'verified' },
    { id: 'e', missionId: 'm', createdAt: '2026-11-11T10:00:00.000Z', status: 'verified', steps: null }, { id: 'f', missionId: 'm', createdAt: '2026-11-11T10:00:00.000Z', status: 'verified', steps: [{ usage: { ms: 'long' } }, {}] }];
  const trend = weeksOf(odd, now);
  assert.equal(trend.total, 2); assert.equal(trend.weeks.at(-1).runs, 2);
  const [row] = missionNumbers([{ id: 'm', title: '<img src=x onerror=alert(1)>', revision: 1 }], odd, now);
  assert.equal(row.weeks.total, 2);
  assert.ok(!row.weeks.text.includes('<'), 'the words of the weeks carry no text of the mission');
});
