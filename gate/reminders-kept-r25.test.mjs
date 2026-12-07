// Round 15: the hour a handed-over In an hour became is remembered by the gate (`handed`), small and bounded.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ACT_DAYS, HANDED_MAX, LATER_MS, createRemindersKept} from './reminders-kept.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, DAY = 86_400_000;
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const T0 = Date.parse('2026-11-10T09:00:00Z');

/** One person with `count` reminders told once, all due at T0: the kept list of the gate and their workbench in small. */
async function world(t, count) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-ahead-r25-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const rows = Array.from({length: count}, (_, n) => ({id: `s${n}`, title: `Chat ${n}`}));
  const data = {reminders: rows.map((row, n) => ({id: `r${String(n).padStart(11, '0')}`, sessionId: row.id, dueAt: iso(T0), createdAt: iso(T0 - DAY), note: 'private words'}))};
  const state = {clock: T0 - MIN};
  const view = () => remindersView({rows, reminders: remindersOf(data), now: state.clock});
  const feed = () => ({reminders: dueNotices(view()), ahead: aheadNotices(view(), remindersOf(data))});
  const ask = async (path, body) => { if (!body) return {status: 200, value: view()}; try { return {status: 200, value: changeReminders(data, body, {known: new Set(rows.map((row) => row.id)), now: () => state.clock})}; } catch (error) { return {status: error.status ?? 400, value: {error: error.message}}; } };
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => state.clock});
  const file = async () => { await kept.idle(); return JSON.parse(await readFile(join(root, 'ahead.json'), 'utf8')).people['7']; };
  /** The gate's tick while the dsh is away: every due notice is told. @returns the tags told. */
  const tell = () => { const tags = []; for (let n = 0; n < 20; n++) for (const entry of kept.due()) { tags.push(...entry.notices.map((notice) => notice.tag)); kept.mark(entry.key, entry.notices); } return tags; };
  return {state, data, kept, feed, ask, file, tell};
}

test('the hours handed-over In an hour became: at most a few per person are remembered, the oldest go first, and only two tags and a time of each', async (t) => {
  const count = HANDED_MAX + 5, mine = await world(t, count), {state, kept} = mine;
  kept.keep('7', 'ada', mine.feed());
  state.clock = T0 + 20_000;
  const first = mine.tell();
  assert.equal(first.length, count);
  // In an hour on each, then the dsh is back and takes them, some at a time (the gate keeps a few acts only).
  let until = [];
  for (let from = 0; from < count; from += 10) {
    state.clock += MIN;
    for (const tag of first.slice(from, from + 10)) until.push([tag, kept.act('7', 'ada', {act: 'later', tag}).until]);
    state.clock += MIN;
    assert.equal(await kept.deliver('7', mine.ask), Math.min(10, count - from));
    kept.keep('7', 'ada', mine.feed());
  }
  const person = await mine.file();
  assert.equal(person.handed.length, HANDED_MAX);
  assert.deepEqual(person.handed.map((item) => [item.tag, item.of]), until.slice(-HANDED_MAX).map(([tag, at]) => [tagOf(tag.split(':')[1], Date.parse(at)), tag]));
  for (const item of person.handed) assert.deepEqual(Object.keys(item).sort(), ['at', 'of', 'tag']);
  assert.doesNotMatch(JSON.stringify(person), /private words/);
});

test('the hour a handed-over In an hour became is remembered for a week, not longer: after it, the first notice is left to the agent again', async (t) => {
  const mine = await world(t, 1), {state, kept} = mine;
  kept.keep('7', 'ada', mine.feed());
  state.clock = T0 + 20_000;
  const [first] = mine.tell();
  state.clock = T0 + MIN;
  const {until} = kept.act('7', 'ada', {act: 'later', tag: first});
  state.clock = T0 + 10 * MIN;
  assert.equal(await kept.deliver('7', mine.ask), 1);
  kept.keep('7', 'ada', mine.feed());
  // Its hour, told from here. A week less a minute after the hand-over, Done on the first notice is still taken.
  state.clock = Date.parse(until) + 20_000;
  const [hour] = mine.tell();
  assert.equal(hour, tagOf(first.split(':')[1], T0 + MIN + LATER_MS));
  state.clock = T0 + 10 * MIN + ACT_DAYS * DAY + MIN;
  // After the week: as before this was remembered, the notice of that hour is the newer one and the app opens.
  assert.deepEqual(kept.act('7', 'ada', {act: 'done', tag: first}), {stale: true});
  assert.deepEqual(kept.acts('7'), []);
  state.clock = T0 + 10 * MIN + ACT_DAYS * DAY - MIN;
  assert.deepEqual(kept.act('7', 'ada', {act: 'done', tag: first}), {act: 'done', tag: first, closes: hour});
  assert.deepEqual(kept.acts('7').map((item) => [item.act, item.tag, item.from]), [['done', first, hour]]);
});
