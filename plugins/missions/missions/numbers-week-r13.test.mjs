/**
 * Round 13: numbers per mission, this week against last week (runs, runs that ended
 * verified, running time), on the calendar of the person who reads.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weekOf, missionNumbers, numbersCache } from './numbers.js';

const EM_DASH = String.fromCharCode(0x2014);
const at = (iso) => Date.parse(iso);
// 11 November 2026 is a Wednesday: this week began on Monday 9, last week on Monday 2.
const NOW = at('2026-11-11T09:00:00.000Z');
const run = (createdAt, status = 'verified', ms = 60_000, more = {}) => ({ id: `r-${createdAt}`, missionId: 'm', createdAt, finishedAt: createdAt, status, revision: 1, steps: ms === null ? [{ id: 's' }] : [{ id: 's', usage: { ms, tokens: 10, untracked: 0 } }], ...more });

test('this week against last week: runs, those that ended verified, and the running time', () => {
  const runs = [
    run('2026-11-09T00:00:00.000Z'), run('2026-11-10T12:00:00.000Z', 'failed', 120_000), run('2026-11-11T08:00:00.000Z', 'running', null),
    run('2026-11-02T00:00:00.000Z'), run('2026-11-08T23:59:59.000Z', 'verified', 540_000), run('2026-11-05T10:00:00.000Z', 'cancelled', 30_000), run('2026-11-04T10:00:00.000Z', 'unverified', 30_000),
    // Before last week, and not a date: in neither.
    run('2026-11-01T23:59:59.000Z'), run('not a date'),
  ];
  const week = weekOf(runs, NOW);
  assert.deepEqual(week.now, { runs: 3, verified: 1, ms: 180_000, timeText: '3 min' });
  assert.deepEqual(week.before, { runs: 4, verified: 2, ms: 660_000, timeText: '11 min' });
  assert.equal(week.change, -1);
  assert.equal(week.text, 'This week: 3 runs, 1 verified, 3 min running. Last week: 4 runs, 2 verified, 11 min running.');
  assert.ok(!week.text.includes(EM_DASH));
  // Nothing in a week, and a week whose runs recorded no time.
  assert.deepEqual(weekOf([], NOW), { now: { runs: 0, verified: 0, ms: null, timeText: null }, before: { runs: 0, verified: 0, ms: null, timeText: null }, change: 0, text: 'This week: no run. Last week: no run.' });
  assert.equal(weekOf([run('2026-11-10T12:00:00.000Z', 'running', null)], NOW).text, 'This week: 1 run, 0 verified. Last week: no run.');
  // A run verified after its end (its pull request was merged later) counts as verified, as in the share.
  assert.equal(weekOf([run('2026-11-10T12:00:00.000Z', 'unverified', 1000, { verifiedLater: { at: '2026-11-10T13:00:00.000Z' } })], NOW).now.verified, 1);
});

test('a week is Monday to Sunday on the calendar of the person who reads', () => {
  // Sunday 8 November, 23:30 UTC: still last week in UTC and in New York, already Monday in Paris and in Auckland.
  const late = [run('2026-11-08T23:30:00.000Z')];
  assert.deepEqual([weekOf(late, NOW, 'UTC').now.runs, weekOf(late, NOW, 'UTC').before.runs], [0, 1]);
  assert.deepEqual([weekOf(late, NOW, 'Europe/Paris').now.runs, weekOf(late, NOW, 'Europe/Paris').before.runs], [1, 0]);
  assert.deepEqual([weekOf(late, NOW, 'America/New_York').now.runs, weekOf(late, NOW, 'America/New_York').before.runs], [0, 1]);
  // A zone that is not one is read as UTC.
  assert.deepEqual(weekOf(late, NOW, 'Not/AZone'), weekOf(late, NOW, 'UTC'));
  // Monday 02:00 UTC is still Sunday evening in New York: there the new week has not begun, and the run of Sunday 8 is of this week.
  const monday = at('2026-11-09T02:00:00.000Z'), sunday = [run('2026-11-08T12:00:00.000Z'), run('2026-11-01T12:00:00.000Z')];
  assert.deepEqual([weekOf(sunday, monday, 'UTC').now.runs, weekOf(sunday, monday, 'UTC').before.runs], [0, 1]);
  assert.deepEqual([weekOf(sunday, monday, 'America/New_York').now.runs, weekOf(sunday, monday, 'America/New_York').before.runs], [1, 1]);
  // On a Monday and on a Sunday the week is the right one (the first and the last day of it).
  assert.equal(weekOf([run('2026-11-09T00:00:00.000Z')], at('2026-11-09T00:00:01.000Z')).now.runs, 1);
  assert.equal(weekOf([run('2026-11-09T00:00:00.000Z')], at('2026-11-15T23:59:59.000Z')).now.runs, 1);
  assert.equal(weekOf([run('2026-11-09T00:00:00.000Z')], at('2026-11-16T00:00:00.000Z')).before.runs, 1);
});

test('each row of the numbers carries its weeks, in the zone the page sent, and the table follows the day', () => {
  const missions = [{ id: 'm', title: 'Release', revision: 1 }, { id: 'quiet', title: 'Quiet', revision: 1 }];
  const runs = [run('2026-11-08T23:30:00.000Z'), run('2026-11-10T12:00:00.000Z', 'failed', 120_000)];
  const [row, quiet] = missionNumbers(missions, runs, NOW, 30, 'Europe/Paris');
  assert.equal(row.week.text, 'This week: 2 runs, 1 verified, 3 min running. Last week: no run.'); assert.equal(row.week.change, 2);
  assert.equal(quiet.week.text, 'This week: no run. Last week: no run.');
  assert.equal(missionNumbers(missions, runs, NOW)[0].week.text, 'This week: 1 run, 0 verified, 2 min running. Last week: 1 run, 1 verified, 1 min running.');
  // Kept between two readings, and computed again when the week turns.
  const read = numbersCache();
  const first = read(missions, runs, NOW, 'Europe/Paris');
  assert.equal(read(missions, runs, NOW + 1000, 'Europe/Paris'), first); assert.equal(first.timeZone, 'Europe/Paris');
  const next = read(missions, runs, at('2026-11-16T00:30:00.000Z'), 'Europe/Paris');
  assert.equal(next.rows[0].week.text, 'This week: no run. Last week: 2 runs, 1 verified, 3 min running.');
});
