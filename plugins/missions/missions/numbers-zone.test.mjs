/**
 * Runs per day in the time zone of the person who reads: the days of the trend, and its words
 * "today" and "N days ago", around midnight ahead of and behind UTC and across a change of the
 * clocks. An unknown zone reads as UTC, the kept tables stay few, and the CSV does not move.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.js';
import { createMissionService, apply } from './index.js';
import { DAYS, MAX_ZONES, dayOf, missionNumbers, numbersCache, numbersCsv, numbersKey, trendOf, zoneOf } from './numbers.js';

const at = (iso) => Date.parse(iso);
const last = (trend) => trend.text.match(/The last one started (.+)\.$/)?.[1];

test('a zone that is missing or unknown reads as UTC, and a known one by its own name', () => {
  for (const none of [undefined, null, '', 'Mars/Olympus_Mons', 'x'.repeat(65), 'Europe/Paris; drop', '../etc', 42, {}, ['Europe/Paris'], '1'.repeat(8)]) assert.equal(zoneOf(none), 'UTC');
  assert.equal(zoneOf('Europe/Paris'), 'Europe/Paris'); assert.equal(zoneOf('europe/paris'), 'Europe/Paris'); assert.equal(zoneOf('UTC'), 'UTC');
  const now = at('2026-11-11T23:30:00.000Z'), starts = [at('2026-11-11T08:00:00.000Z')];
  assert.deepEqual(trendOf(starts, now, DAYS, 'Mars/Olympus_Mons'), trendOf(starts, now)); assert.deepEqual(trendOf(starts, now, DAYS, undefined), trendOf(starts, now));
  assert.equal(dayOf(now, 'Asia/Tokyo'), dayOf(now) + 1); assert.equal(dayOf(now, 'nowhere'), dayOf(now));
});

test('just after midnight in a zone ahead of UTC: the run of last evening there is 1 day ago, though UTC is still on the same day', () => {
  // Auckland is 13 hours ahead in November: 11:30 UTC on the 11th is 00:30 on the 12th there.
  const now = at('2026-11-11T11:30:00.000Z'), evening = at('2026-11-11T10:30:00.000Z'), night = at('2026-11-11T11:10:00.000Z');
  assert.equal(last(trendOf([evening], now)), 'today');
  const there = trendOf([evening], now, DAYS, 'Pacific/Auckland');
  assert.equal(last(there), '1 day ago'); assert.deepEqual([there.counts.at(-1), there.counts.at(-2), there.counts.length], [0, 1, DAYS + 1]);
  const both = trendOf([evening, night], now, DAYS, 'Pacific/Auckland');
  assert.equal(both.text, '2 runs in the last 30 days, on 2 days. The most in one day: 1. The last one started today.');
  assert.equal(trendOf([evening, night], now).text, '2 runs in the last 30 days, on 1 day. The most in one day: 2. The last one started today.');
  // One minute before that midnight, both are on the same day there too.
  assert.equal(last(trendOf([evening], at('2026-11-11T10:59:00.000Z'), DAYS, 'Pacific/Auckland')), 'today');
});

test('the evening in a zone behind UTC: what ran this afternoon there is today, though UTC is already on the next day', () => {
  // Los Angeles is 8 hours behind in November: 02:00 UTC on the 12th is 18:00 on the 11th there.
  const now = at('2026-11-12T02:00:00.000Z'), afternoon = at('2026-11-11T23:00:00.000Z'), lateBefore = at('2026-11-11T07:30:00.000Z');
  assert.equal(last(trendOf([afternoon], now)), '1 day ago');
  assert.equal(last(trendOf([afternoon], now, DAYS, 'America/Los_Angeles')), 'today');
  // 23:30 on the 10th there is the 11th in UTC: one day back for both, but not the same day as the afternoon there.
  assert.equal(trendOf([afternoon, lateBefore], now).max, 2);
  const there = trendOf([afternoon, lateBefore], now, DAYS, 'America/Los_Angeles');
  assert.deepEqual([there.max, there.counts.at(-1), there.counts.at(-2)], [1, 1, 1]);
  // Midnight there (08:00 UTC): the same run goes from today to 1 day ago at that minute, not at midnight UTC.
  assert.equal(last(trendOf([afternoon], at('2026-11-12T07:59:00.000Z'), DAYS, 'America/Los_Angeles')), 'today');
  assert.equal(last(trendOf([afternoon], at('2026-11-12T08:01:00.000Z'), DAYS, 'America/Los_Angeles')), '1 day ago');
});

test('across a change of the clocks: a day of 25 hours and a day of 23 hours are each one bar', () => {
  // Paris, 25 October 2026: the clocks go back, the day lasts 25 hours. 00:30 and 23:30 that day are 24 hours apart.
  const early = at('2026-10-24T22:30:00.000Z'), late = at('2026-10-25T22:30:00.000Z'), now = at('2026-11-11T12:00:00.000Z');
  const paris = trendOf([early, late], now, DAYS, 'Europe/Paris');
  assert.deepEqual([paris.max, paris.counts.filter((n) => n > 0).length, paris.counts[DAYS - 17]], [2, 1, 2]);
  assert.equal(paris.text, '2 runs in the last 30 days, on 1 day. The most in one day: 2. The last one started 17 days ago.');
  assert.equal(trendOf([early, late], now).max, 1, 'in UTC they are on two days');
  // One run every evening at 21:00 there, over the change: one per day, none doubled, none missing.
  const evenings = Array.from({ length: 30 }, (_, i) => at(i < 13 ? `2026-10-${String(12 + i).padStart(2, '0')}T19:00:00.000Z` : i < 20 ? `2026-10-${String(12 + i).padStart(2, '0')}T20:00:00.000Z` : `2026-11-${String(i - 19).padStart(2, '0')}T20:00:00.000Z`));
  const daily = trendOf(evenings, now, DAYS, 'Europe/Paris');
  assert.deepEqual([daily.max, daily.counts.at(-1), daily.counts.slice(0, -1).every((n) => n === 1)], [1, 0, true]);
  assert.equal(last(daily), '1 day ago');

  // New York, 8 March 2026: the clocks go forward, the day lasts 23 hours. 01:30 and 23:30 that day are 21 hours apart.
  const spring = at('2026-03-20T04:30:00.000Z'), first = at('2026-03-08T06:30:00.000Z'), second = at('2026-03-09T03:30:00.000Z');
  const york = trendOf([first, second], spring, DAYS, 'America/New_York');
  assert.deepEqual([york.max, york.counts[DAYS - 12]], [2, 2]); assert.equal(last(york), '12 days ago');
  assert.equal(trendOf([first, second], spring).max, 1);
  // The first hour of the window falls 31 days back there (30 times 24 hours over a day of 23): counted with the oldest day, never lost.
  const edge = trendOf([spring - DAYS * 86_400_000 + 60_000], spring, DAYS, 'America/New_York');
  assert.deepEqual([edge.counts.length, edge.counts[0], edge.counts.reduce((sum, n) => sum + n, 0)], [DAYS + 1, 1, 1]); assert.equal(last(edge), '30 days ago');
});

const missions = [{ id: 'm1', title: 'Release', revision: 1 }];
const runAt = (id, iso) => ({ id, missionId: 'm1', status: 'verified', revision: 1, createdAt: iso, steps: [] });

test('the kept table is one per zone, computed once each, and stays bounded', () => {
  const read = numbersCache(), now = at('2026-11-11T11:30:00.000Z'), runs = [runAt('r1', '2026-11-11T10:30:00.000Z')];
  const utc = read(missions, runs, now), auckland = read(missions, runs, now, 'Pacific/Auckland');
  assert.deepEqual([utc.timeZone, auckland.timeZone, last(utc.rows[0].trend), last(auckland.rows[0].trend)], ['UTC', 'Pacific/Auckland', 'today', '1 day ago']);
  assert.notEqual(utc.key, auckland.key); assert.equal(utc.key, numbersKey(missions, runs, now));
  // Asked again, by turns: nothing is computed again, and each zone gets its own table back.
  for (let i = 0; i < 5; i++) { assert.equal(read(missions, runs, now, 'Pacific/Auckland'), auckland); assert.equal(read(missions, runs, now), utc); assert.equal(read(missions, runs, now, 'nowhere/at_all'), utc); assert.equal(read(missions, runs, now, 'pacific/auckland'), auckland); }
  assert.deepEqual([read.computed(), read.kept()], [2, 2]);
  // Everything but the trend is the same in every zone, and so is the CSV.
  const strip = (table) => table.rows.map(({ trend, ...rest }) => rest);
  assert.deepEqual(strip(auckland), strip(utc)); assert.equal(numbersCsv(auckland), numbersCsv(utc));
  // Many zones, one after the other: a few tables are kept, the ones read last.
  const zones = Intl.supportedValuesOf('timeZone').slice(0, 40); assert.ok(zones.length > MAX_ZONES);
  for (const zone of zones) read(missions, runs, now, zone);
  assert.equal(read.kept(), MAX_ZONES);
  const before = read.computed(); read(missions, runs, now, zones.at(-1)); assert.equal(read.computed(), before, 'the zone read last is still kept');
  read(missions, runs, now, 'Pacific/Auckland'); assert.equal(read.computed(), before + 1, 'one that was pushed out is computed again'); assert.equal(read.kept(), MAX_ZONES);
});

test('a zone whose day begins at a half hour: the table moves at its midnight, inside one hour of UTC', () => {
  // Kolkata is 5 hours 30 ahead: its midnight is 18:30 UTC.
  const read = numbersCache(), runs = [runAt('r1', '2026-11-11T12:00:00.000Z')];
  const before = read(missions, runs, at('2026-11-11T18:10:00.000Z'), 'Asia/Kolkata'), after = read(missions, runs, at('2026-11-11T18:40:00.000Z'), 'Asia/Kolkata');
  assert.deepEqual([last(before.rows[0].trend), last(after.rows[0].trend)], ['today', '1 day ago']); assert.notEqual(before.key, after.key);
  assert.equal(numbersKey(missions, runs, at('2026-11-11T18:10:00.000Z')), numbersKey(missions, runs, at('2026-11-11T18:40:00.000Z')), 'the key of UTC is as before');
});

test('the service: the numbers follow the zone that is sent with the reading, and the CSV is the same whatever was read', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'numbers-zone-'));
  const clock = { t: at('2026-11-11T11:30:00.000Z') }, store = createStore(join(root, 'state.json'));
  const svc = createMissionService({ sc: {}, store, clock: () => new Date(clock.t), backgroundLane: async () => {} });
  t.after(async () => { svc.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); });
  await svc.ready;
  await store.update((data) => { data.missions.push({ ...missions[0], status: 'draft', sessionIds: [], changes: [], timeline: [], checks: [], steps: [] }); data.runs.push(runAt('r1', '2026-11-11T10:30:00.000Z')); });
  const row = async (options) => { const { numbers } = await svc.state(options); return [numbers.timeZone, last(numbers.rows[0].trend)]; };
  assert.deepEqual(await row(), ['UTC', 'today']);
  assert.deepEqual(await row({ timeZone: 'Pacific/Auckland' }), ['Pacific/Auckland', '1 day ago']);
  assert.deepEqual(await row({ timeZone: 'not a zone' }), ['UTC', 'today']);
  const csv = (await svc.act({ action: 'numbers.csv' })).csv;
  await row({ timeZone: 'Pacific/Auckland' });
  assert.deepEqual(await svc.act({ action: 'numbers.csv' }), { filename: 'mission-numbers-2026-11-11.csv', csv });
  assert.equal(csv, '﻿mission,runs,ended,verified,verified_percent,median_running_seconds,tokens,attempts_without_token_report\r\n"Release",1,1,0,0,,,0\r\n');

  // The route reads the zone from the header the page sends, and a request without it gets UTC.
  const routes = new Map();
  const ctx = { sessionController: {}, get() { throw new Error('none'); }, connection: { fetch: { register: (route) => routes.set(route.path, route) } }, effect: (make) => t.after(make()) };
  apply(ctx, { store, clock: () => new Date(clock.t), backgroundLane: async () => {}, issueChecks: false, issueWatch: false });
  const read = async (headers) => (await (await routes.get('/api/missions/state').fetch(new Request('http://dsh/api/missions/state', { headers }))).json()).numbers;
  assert.deepEqual([(await read({ 'x-time-zone': 'Pacific/Auckland' })).timeZone, last((await read({ 'x-time-zone': 'Pacific/Auckland' })).rows[0].trend)], ['Pacific/Auckland', '1 day ago']);
  assert.deepEqual([(await read({})).timeZone, (await read({ 'x-time-zone': 'Moon/Base' })).timeZone, last((await read({})).rows[0].trend)], ['UTC', 'UTC', 'today']);
});
