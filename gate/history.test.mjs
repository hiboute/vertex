import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toPoint, createHistory, historyChart } from './history.mjs';

const T0 = Date.parse('2026-11-11T08:00:00Z');
const raw = (over = {}) => ({
  snapshot: {
    model: {configured: true, ok: true},
    scheduler: {counts: {active: 2, queued: 1}},
    people: [{login: 'ada', running: true}, {login: 'bob', running: false}],
  },
  guard: {container: {used: 900_000_000, limit: 4_000_000_000}},
  errorTotal: 10, rss: 100_000_000, ...over,
});

test('a sample holds numbers only, and counts the errors since the one before', () => {
  assert.deepEqual(toPoint(raw(), T0, 7), {t: T0, mem: 900_000_000, agents: 1, active: 2, queued: 1, model: 1, errors: 3});
  // The first sample has nothing to compare with; a lower total is a gate that restarted and counts from zero.
  assert.equal(toPoint(raw(), T0, null).errors, 0);
  assert.equal(toPoint(raw({errorTotal: 2}), T0, 10).errors, 2);
  // Outside a container the gate's own memory stands in; no route and no scheduler are null.
  const bare = toPoint({snapshot: {model: {configured: false}, scheduler: null, people: []}, guard: {container: null}, rss: 5, errorTotal: 0}, T0, 0);
  assert.deepEqual(bare, {t: T0, mem: 5, agents: 0, active: null, queued: null, model: null, errors: 0});
  assert.equal(toPoint(raw({snapshot: {model: {configured: true, ok: false}}}), T0, 10).model, 0);
});

test('the ring is bounded, drops what is older than seven days and survives a restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-history-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const storagePath = join(dir, 'status-history.json');
  let at = T0, total = 0;
  const make = () => createHistory({storagePath, now: () => at, everyMs: 60_000, keepMs: 10 * 60_000, read: async () => raw({errorTotal: total})});
  const history = make();
  for (let i = 0; i < 25; i++) { total += 2; await history.tick(); at += 60_000; }
  const {points, everyMs, keepMs} = history.list();
  assert.equal(everyMs, 60_000);
  assert.equal(keepMs, 10 * 60_000);
  assert.equal(points.length, 10);
  assert.ok(points.every((p) => p.t >= at - 10 * 60_000));
  assert.equal(points.at(-1).errors, 2);
  assert.equal((await readFile(storagePath, 'utf8')).includes('ada'), false);

  // A new process reads the same samples, and still knows the last error total.
  const again = make();
  assert.deepEqual(again.list().points, points);
  total += 5;
  assert.equal((await again.tick()).errors, 5);
});

test('a failed read leaves a gap, and a damaged file starts empty', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-history-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const storagePath = join(dir, 'status-history.json');
  await writeFile(storagePath, '{"points":[{"t":"soon"},null,{"t":' + T0 + ',"mem":"<script>","agents":2}]');
  assert.deepEqual(createHistory({storagePath, now: () => T0, read: async () => raw()}).list().points, []);
  await writeFile(storagePath, '{"points":[{"t":"soon"},null,{"t":' + T0 + ',"mem":"<script>","agents":2}]}');
  const logs = [];
  const history = createHistory({storagePath, now: () => T0, log: (line) => logs.push(line), read: async () => { throw new Error('status unavailable'); }});
  // Only numbers come back from the file, whatever was written into it.
  assert.deepEqual(history.list().points, [{t: T0, mem: null, agents: 2, active: null, queued: null, model: null, errors: null}]);
  assert.equal(await history.tick(), null);
  assert.equal(history.list().points.length, 1);
  assert.match(logs[0], /no sample: status unavailable/);
});

test('a chart is plain SVG in the theme colours, with a gap where samples are missing', () => {
  const every = 300_000, from = T0, to = T0 + 7 * 86_400_000;
  const points = [0, 1, 2, 3, 20, 21].map((i) => ({t: T0 + i * every, mem: 100 + i, model: i === 2 ? 0 : 1}));
  const svg = historyChart(points, 'mem', {from, to, everyMs: every, label: 'Memory <7 days>'});
  assert.match(svg, /^<svg viewBox="0 0 300 56"/);
  assert.match(svg, /aria-label="Memory &#60;7 days&#62;"/);
  assert.equal(svg.match(/<polyline/g).length, 2);
  assert.match(svg, /var\(--accent,#4d6bfe\)/);
  assert.doesNotMatch(svg, /<script|href=|NaN|undefined/);
  // Reachability: one mark per sample, red where the route did not answer.
  const strip = historyChart(points, 'model', {from, to, everyMs: every, kind: 'updown', label: 'Model route'});
  assert.equal(strip.match(/<rect/g).length, 6);
  assert.equal(strip.match(/var\(--danger/g).length, 1);
  // No sample, or none with this number: an empty chart, never an error.
  assert.match(historyChart([], 'mem', {from, to, everyMs: every}), /<line[^>]+\/><\/svg>$/);
  assert.match(historyChart([{t: T0, mem: null}], 'mem', {from, to, everyMs: every}), /<line[^>]+\/><\/svg>$/);
  // A single sample is a dot; all zeros do not divide by zero.
  assert.match(historyChart([{t: T0, mem: 0}], 'mem', {from, to, everyMs: every}), /<circle/);
});

test('the page carries the chart function whole, so it runs there as tested here', async () => {
  const {STATUS_BODY} = await import('./status.mjs');
  assert.ok(STATUS_BODY.includes(historyChart.toString()));
  assert.ok(STATUS_BODY.includes('/__harness/api/status/history'));
  assert.equal(STATUS_BODY.includes(String.fromCharCode(0x2014)), false);
});

test('the seven-day window ends exactly seven days back, and a wrong clock cannot fill the file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-history-edge-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const storagePath = join(dir, 'status-history.json');
  const WEEK = 7 * 86_400_000, EVERY = 300_000;
  const point = (t) => ({t, mem: 1, agents: 1, active: 0, queued: 0, model: 1, errors: 0});
  // One sample exactly seven days old, one a millisecond older, one from a clock that ran ahead.
  await writeFile(storagePath, JSON.stringify({version: 1, errorTotal: 3, points: [point(T0 - WEEK - 1), point(T0 - WEEK), point(T0 - 1), point(T0 + EVERY), point(T0 + EVERY + 1), point(T0 + 90 * 86_400_000)]}));
  let at = T0;
  const history = createHistory({storagePath, now: () => at, read: async () => raw({errorTotal: 3})});
  assert.deepEqual(history.list().points.map((p) => p.t - T0), [-WEEK, -1, EVERY]);
  // A millisecond later the oldest one has left.
  at += 1;
  assert.deepEqual(history.list().points.map((p) => p.t - T0), [-1, EVERY]);
  // Samples that come much faster than planned still stop at one week's worth (168 at one an hour).
  const hourly = join(dir, 'hourly.json');
  const fast = createHistory({storagePath: hourly, now: () => at, everyMs: 3_600_000, read: async () => raw()});
  for (let i = 0; i < 400; i += 1) { at += 1000; await fast.tick(); }
  assert.equal(fast.list().points.length, 168);
  assert.equal(JSON.parse(await readFile(hourly, 'utf8')).points.length, 168);
  assert.equal(createHistory({now: () => at}).list().keepMs / createHistory({now: () => at}).list().everyMs, 2016);
  // Two ticks at once take one sample, and stopping twice or before a start is harmless.
  let reads = 0, release;
  const slow = createHistory({now: () => at, read: () => { reads += 1; return new Promise((resolve) => { release = () => resolve(raw()); }); }});
  const first = slow.tick();
  assert.equal(await slow.tick(), null);
  release();
  assert.equal((await first).agents, 1);
  assert.equal(reads, 1);
  slow.stop(); slow.start(); slow.start(); slow.stop(); slow.stop();
});
