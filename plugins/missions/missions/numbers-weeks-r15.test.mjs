/**
 * Round 10: numbers per mission, the trend of the last 8 weeks (runs, the share that ended
 * verified, the median running time), in weeks as `weekOf` counts them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEEKS, weeksOf, weekOf, missionNumbers, numbersCache, numbersCsv } from './numbers.js';

const EM_DASH = String.fromCharCode(0x2014);
const at = (iso) => Date.parse(iso);
// 11 November 2026 is a Wednesday: this week began on Monday 9, and the eighth week back on Monday 21 September.
const NOW = at('2026-11-11T09:00:00.000Z');
const run = (createdAt, status = 'verified', ms = 60_000, more = {}) => ({ id: `r-${createdAt}`, missionId: 'm', createdAt, finishedAt: createdAt, status, revision: 1, steps: ms === null ? [{ id: 's' }] : [{ id: 's', usage: { ms, tokens: 10, untracked: 0 } }], ...more });

test('the last 8 weeks, oldest first: runs, the share that ended verified, and the median time', () => {
  const runs = [
    // This week: two ended (one verified), one still running.
    run('2026-11-09T00:00:00.000Z', 'verified', 60_000), run('2026-11-10T12:00:00.000Z', 'failed', 180_000), run('2026-11-11T08:00:00.000Z', 'running', null),
    // Last week: a cancelled run is not in the share, and its time is not in the median.
    run('2026-11-02T00:00:00.000Z', 'verified', 30_000), run('2026-11-08T23:59:59.000Z', 'verified', 90_000), run('2026-11-05T10:00:00.000Z', 'cancelled', 999_000),
    // The oldest of the eight weeks, from its Monday on. The Sunday before it is out.
    run('2026-09-21T00:00:00.000Z', 'unverified', 600_000), run('2026-09-20T23:59:59.000Z'), run('not a date'),
  ];
  const trend = weeksOf(runs, NOW);
  assert.equal(WEEKS, 8); assert.equal(trend.weeks.length, 8);
  assert.deepEqual(trend.weeks.map((w) => w.from), ['2026-09-21', '2026-09-28', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09']);
  assert.deepEqual(trend.weeks.map((w) => w.label), ['21 Sep', '28 Sep', '5 Oct', '12 Oct', '19 Oct', '26 Oct', '2 Nov', '9 Nov']);
  assert.deepEqual(trend.weeks.map((w) => w.runs), [1, 0, 0, 0, 0, 0, 3, 3]);
  assert.deepEqual(trend.weeks.at(-1), { from: '2026-11-09', label: '9 Nov', runs: 3, ended: 2, verified: 1, rate: 50, medianMs: 120_000, medianText: '2 min' });
  assert.deepEqual(trend.weeks.at(-2), { from: '2026-11-02', label: '2 Nov', runs: 3, ended: 2, verified: 2, rate: 100, medianMs: 60_000, medianText: '1 min' });
  assert.deepEqual(trend.weeks[0], { from: '2026-09-21', label: '21 Sep', runs: 1, ended: 1, verified: 0, rate: 0, medianMs: 600_000, medianText: '10 min' });
  // A week with no run: nothing is known of its share or its time, never a zero.
  assert.deepEqual(trend.weeks[1], { from: '2026-09-28', label: '28 Sep', runs: 0, ended: 0, verified: 0, rate: null, medianMs: null, medianText: null });
  assert.deepEqual([trend.total, trend.max], [7, 3]);
  assert.equal(trend.text, 'The last 8 weeks, the oldest first. Week of 21 Sep: 1 run, 0% ended verified, median 10 min. Weeks of 28 Sep to 26 Oct: no run. Week of 2 Nov: 3 runs, 100% ended verified, median 1 min. This week: 3 runs, 50% ended verified, median 2 min.');
  assert.ok(!trend.text.includes(EM_DASH));
  assert.equal(weeksOf([], NOW).text, 'No run in the last 8 weeks.');
  // Runs that did not end: the week has runs, and no share.
  assert.match(weeksOf([run('2026-11-10T12:00:00.000Z', 'running', null)], NOW).text, /This week: 1 run, none ended\.$/);
});

test('the weeks are those of weekOf: Monday to Sunday on the calendar of the person who reads', () => {
  // Sunday 8 November, 23:30 UTC: last week in UTC and in New York, already Monday in Paris.
  const late = [run('2026-11-08T23:30:00.000Z')];
  for (const zone of ['UTC', 'Europe/Paris', 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'Not/AZone']) {
    const week = weekOf(late, NOW, zone), trend = weeksOf(late, NOW, zone);
    assert.deepEqual([trend.weeks.at(-1).runs, trend.weeks.at(-2).runs], [week.now.runs, week.before.runs], zone);
    assert.deepEqual([trend.weeks.at(-1).verified, trend.weeks.at(-2).verified], [week.now.verified, week.before.verified], zone);
  }
  assert.deepEqual(weeksOf(late, NOW, 'Europe/Paris').weeks.map((w) => w.runs), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(weeksOf(late, NOW, 'UTC').weeks.map((w) => w.runs), [0, 0, 0, 0, 0, 0, 1, 0]);
  // Monday 02:00 UTC is still Sunday evening in New York: there the weeks begin a week earlier.
  const monday = at('2026-11-09T02:00:00.000Z');
  assert.equal(weeksOf([], monday, 'UTC').weeks.at(-1).from, '2026-11-09');
  assert.equal(weeksOf([], monday, 'America/New_York').weeks.at(-1).from, '2026-11-02');
  // A run after now (a clock that was set back) is in no week.
  assert.equal(weeksOf([run('2026-11-20T00:00:00.000Z')], NOW).total, 0);
});

test('each row of the numbers carries its 8 weeks, runs older than the 30 days included, and the CSV stays as it was', () => {
  const missions = [{ id: 'm', title: 'Release', revision: 1 }, { id: 'quiet', title: 'Quiet', revision: 1 }];
  // 25 September is more than 30 days before 11 November: not in the row's 30 days, and in its 8 weeks.
  const runs = [run('2026-11-10T12:00:00.000Z'), run('2026-09-25T12:00:00.000Z', 'failed', 240_000)];
  const [row, quiet] = missionNumbers(missions, runs, NOW);
  assert.equal(row.runs, 1);
  assert.deepEqual(row.weeks.weeks.map((w) => w.runs), [1, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual([row.weeks.weeks[0].rate, row.weeks.weeks[0].medianText], [0, '4 min']);
  assert.equal(quiet.weeks.text, 'No run in the last 8 weeks.');
  const read = numbersCache(), paris = read(missions, runs, NOW, 'Europe/Paris');
  assert.equal(paris.rows[0].weeks.weeks.length, 8);
  assert.equal(numbersCsv(paris).split('\r\n')[0], '﻿mission,runs,ended,verified,verified_percent,median_running_seconds,tokens,attempts_without_token_report');
});
