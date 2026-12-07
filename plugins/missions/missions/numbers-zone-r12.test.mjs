/**
 * Round 8 bug hunt, runs per day in the reader's zone: what a page can send as its zone (odd names,
 * other spellings, far too much), two people of two zones reading at once, and the days of a
 * whole year in zones that change their clocks.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.js';
import { apply } from './index.js';
import { DAYS, MAX_ZONES, dayOf, numbersCache, trendOf, zoneOf } from './numbers.js';

const at = (iso) => Date.parse(iso), DAY = 86_400_000;
const last = (trend) => trend.text.match(/The last one started (.+)\.$/)?.[1];

test('a zone as a page can send it: other spellings are one zone, and what is no name is UTC', () => {
  // Lower case, an old name and a link all read as the zone itself: one table, not three.
  assert.equal(zoneOf('asia/kolkata'), zoneOf('Asia/Kolkata')); assert.equal(zoneOf('Asia/Calcutta'), zoneOf('Asia/Kolkata'));
  assert.equal(zoneOf('US/Pacific'), zoneOf('America/Los_Angeles'));
  for (const utc of ['Etc/UTC', 'etc/utc', 'GMT', 'utc', 'Etc/GMT0']) assert.equal(zoneOf(utc), 'UTC');
  // The far ends of the map are zones like the others, a day apart at the same moment.
  assert.deepEqual([zoneOf('Etc/GMT+12'), zoneOf('etc/gmt-14')], ['Etc/GMT+12', 'Etc/GMT-14']);
  const now = at('2026-11-11T11:00:00.000Z');
  assert.deepEqual([dayOf(now, 'Etc/GMT+12') - dayOf(now), dayOf(now, 'Etc/GMT-14') - dayOf(now)], [-1, 1]);
  // An offset, a rule, a path, a line break, a list of two, something huge: UTC, and nothing thrown.
  for (const none of ['+05:30', 'UTC+1', 'GMT+5', 'Europe/Paris\r\nx-other: 1', 'Europe/Paris, Asia/Tokyo', ' Europe/Paris', 'Europe/Paris ', 'Europe/../Paris', '/etc/passwd', 'Europe/Paris\0', 'é/Paris', 'E'.repeat(1_000_000)]) assert.equal(zoneOf(none), 'UTC');
  const read = numbersCache();
  for (const zone of ['Asia/Kolkata', 'asia/kolkata', 'Asia/Calcutta', 'ASIA/CALCUTTA']) assert.equal(read([], [], now, zone).timeZone, zoneOf('Asia/Kolkata'));
  assert.deepEqual([read.computed(), read.kept()], [1, 1]);
});

test('every zone the runtime knows, read one after the other, keeps a few tables and no more', () => {
  const read = numbersCache(), now = at('2026-11-11T11:00:00.000Z'), zones = Intl.supportedValuesOf('timeZone');
  for (const zone of zones) { const table = read([{ id: 'm1', title: 'M', revision: 1 }], [{ id: 'r1', missionId: 'm1', status: 'verified', revision: 1, createdAt: '2026-11-11T10:30:00.000Z', steps: [] }], now, zone); assert.equal(table.rows[0].trend.counts.length, DAYS + 1); assert.equal(table.rows[0].runs, 1); }
  assert.equal(read.kept(), MAX_ZONES);
});

test('the days of a year in zones that change their clocks: every run is counted once, and no day in the middle is empty or doubled', () => {
  for (const zone of ['America/New_York', 'Europe/Paris', 'Australia/Lord_Howe', 'Africa/Casablanca', 'Pacific/Auckland', 'America/Santiago', 'Asia/Kathmandu', 'Etc/GMT+12', 'Pacific/Kiritimati']) {
    for (let now = at('2026-01-01T00:07:00.000Z'); now < at('2027-01-01T00:00:00.000Z'); now += 9 * DAY + 5 * 3_600_000 + 13 * 60_000) {
      // A run every hour over the whole window.
      const starts = []; for (let t = now - DAYS * DAY; t <= now; t += 3_600_000) starts.push(t);
      const trend = trendOf(starts, now, DAYS, zone), where = `${zone} at ${new Date(now).toISOString()}`;
      assert.equal(trend.counts.length, DAYS + 1, where);
      assert.equal(trend.counts.reduce((sum, n) => sum + n, 0), starts.length, where);
      // Only the oldest day can be empty: where the clocks went back inside the window, it reaches one day less.
      assert.ok(trend.counts.slice(1).every((n) => n > 0), `no empty day: ${where}`);
      // A whole day in the middle holds 23, 24 or 25 hours of runs.
      for (const n of trend.counts.slice(2, -1)) assert.ok(n >= 23 && n <= 25, `${n} runs on one day: ${where}`);
      assert.equal(last(trend), 'today', where);
    }
  }
  // The night the clocks go back in New York (2026-11-01): 01:30 comes twice, and both are that same day.
  const first = at('2026-11-01T05:30:00.000Z'), second = at('2026-11-01T06:30:00.000Z');
  assert.equal(dayOf(first, 'America/New_York'), dayOf(second, 'America/New_York'));
  assert.deepEqual(trendOf([first, second], at('2026-11-02T04:30:00.000Z'), DAYS, 'America/New_York').counts.slice(-2), [0, 2]);
  assert.equal(last(trendOf([first, second], at('2026-11-02T05:30:00.000Z'), DAYS, 'America/New_York')), '1 day ago');
});

test('the route: two zones read at the same moment each get their own days, and a zone that is too much to read is UTC', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'numbers-zone-r12-'));
  const clock = { t: at('2026-11-11T11:30:00.000Z') }, store = createStore(join(root, 'state.json'));
  const routes = new Map(), services = [];
  const ctx = { sessionController: {}, get() { throw new Error('none'); }, provide: (name, service) => services.push(service), connection: { fetch: { register: (route) => routes.set(route.path, route) } }, effect: (make) => t.after(make()) };
  apply(ctx, { store, clock: () => new Date(clock.t), backgroundLane: async () => {}, issueChecks: false, issueWatch: false });
  t.after(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5 }); });
  await services[0].ready;
  await store.update((data) => { data.missions.push({ id: 'm1', title: 'Release', revision: 1, status: 'draft', sessionIds: [], changes: [], timeline: [], checks: [], steps: [] }); data.runs.push({ id: 'r1', missionId: 'm1', status: 'verified', revision: 1, createdAt: '2026-11-11T10:30:00.000Z', steps: [] }); });
  const read = async (headers) => { const response = await routes.get('/api/missions/state').fetch(new Request('http://dsh/api/missions/state', { headers })); return { numbers: (await response.json()).numbers, response }; };
  const zones = ['Pacific/Auckland', 'Etc/GMT+12', 'UTC', 'pacific/auckland', 'Etc/GMT+12', 'Pacific/Auckland'];
  const all = await Promise.all(zones.map((zone) => read({ 'x-time-zone': zone })));
  assert.deepEqual(all.map(({ numbers }) => [numbers.timeZone, last(numbers.rows[0].trend)]), [['Pacific/Auckland', '1 day ago'], ['Etc/GMT+12', 'today'], ['UTC', 'today'], ['Pacific/Auckland', '1 day ago'], ['Etc/GMT+12', 'today'], ['Pacific/Auckland', '1 day ago']]);
  // Too long, or not a name: read as UTC. What was sent is never written back, in the body or in a header.
  for (const sent of ['E'.repeat(60_000), 'Europe/Paris;x=<script>', '../../etc/passwd', 'Europe/Paris, Asia/Tokyo']) {
    const { numbers, response } = await read({ 'x-time-zone': sent });
    assert.deepEqual([numbers.timeZone, last(numbers.rows[0].trend)], ['UTC', 'today']);
    assert.deepEqual([...response.headers.keys()].sort(), ['cache-control', 'content-type']);
    assert.ok(!JSON.stringify(numbers).includes(sent.slice(0, 12)));
  }
});
