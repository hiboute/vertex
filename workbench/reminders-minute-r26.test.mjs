// Round 15 hunt: the minute rule of a repeating reminder at its edges.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView, weekView} from './reminders.js';
import {feedView} from './index.js';
import {createRemindersKept} from '../gate/reminders-kept.mjs';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const rows = [{id: 'a', title: 'Stand-up'}], known = new Set(['a']);
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / MIN).toString(36)}`;
const set = (data, at, body) => changeReminders(data, {action: 'reminder.set', sessionId: 'a', zone: 'UTC', ...body}, {known, now: () => at, makeId: () => 'id1'}).reminder;
const M = Date.parse('2026-11-16T10:15:00.000Z');

test('a series set in the last second of a minute, in its first millisecond, and for a time already on the minute', () => {
  for (const repeat of ['day', 'weekdays', 'week']) {
    assert.equal(set({}, M + 59_999, {when: 'hour', repeat}).dueAt, iso(M + HOUR), repeat);
    assert.equal(set({}, M, {when: 'hour', repeat}).dueAt, iso(M + HOUR), repeat);
    assert.equal(set({}, M + 1, {when: 'hour', repeat}).dueAt, iso(M + HOUR), repeat);
    // On the minute already: the very time, whatever the second it is set at.
    assert.equal(set({}, M + 59_999, {when: 'at', at: iso(M + 3 * HOUR), repeat}).dueAt, iso(M + 3 * HOUR), repeat);
    assert.equal(set({}, M + 59_999, {when: 'tomorrow', repeat}).dueAt, '2026-11-17T09:00:00.000Z', repeat);
  }
});

test('a reminder told once keeps its very time: set, set again, a series made once again, and Later on a series', () => {
  const data = {}, at = M + 42_500;
  assert.equal(set(data, at, {when: 'hour'}).dueAt, iso(at + HOUR));
  assert.equal(set(data, at, {when: 'at', at: iso(M + 2 * HOUR + 31_250)}).dueAt, iso(M + 2 * HOUR + 31_250));
  // "once" said in words, and left unsaid on one that does not repeat.
  for (const repeat of ['', 'none', undefined]) assert.equal(set(data, at, {when: 'hour', ...(repeat === undefined ? {} : {repeat})}).dueAt, iso(at + HOUR), String(repeat));
  assert.deepEqual(Object.keys(remindersOf(data)[0]).sort(), ['createdAt', 'dueAt', 'id', 'sessionId']);
  // Made a series: on the minute. Made once again: the very time, and nothing of the series stays.
  assert.equal(set(data, at, {when: 'hour', repeat: 'day'}).dueAt, iso(M + HOUR));
  assert.equal(set(data, at + 1_000, {when: 'hour', repeat: 'none'}).dueAt, iso(at + 1_000 + HOUR));
  assert.deepEqual(Object.keys(remindersOf(data)[0]).sort(), ['createdAt', 'dueAt', 'id', 'sessionId']);
});

test('a series set again (edited): its note alone, its hour, how it repeats; the id stays and each time it is on the minute', () => {
  const data = {}, at = M + 42_500;
  set(data, at, {when: 'hour', repeat: 'day', note: 'bring the notes'});
  // The window of the page sends the time again with how it repeats and the note.
  const edited = set(data, at + 5_000, {when: 'at', at: iso(M + HOUR), repeat: 'week', note: 'bring the laptop'});
  assert.deepEqual([edited.id, edited.dueAt, edited.repeat, edited.note], ['id1', iso(M + HOUR), 'week', 'bring the laptop']);
  assert.deepEqual([remindersOf(data).length, remindersOf(data)[0].anchor], [1, iso(M + HOUR)]);
  // A series kept with seconds before the rule, set again with no word on how it repeats: on the minute from then on.
  const old = {reminders: [{id: 'old1', sessionId: 'a', dueAt: iso(at + HOUR), createdAt: iso(at), repeat: 'day', zone: 'Europe/Paris', anchor: iso(at + HOUR)}]};
  const again = changeReminders(old, {action: 'reminder.set', sessionId: 'a', when: 'hour'}, {known, now: () => at + 10 * MIN}).reminder;
  assert.deepEqual([again.id, again.dueAt, again.repeat], ['old1', iso(M + HOUR + 10 * MIN), 'day']);
  assert.deepEqual([remindersOf(old)[0].anchor, remindersOf(old)[0].zone], [iso(M + HOUR + 10 * MIN), 'Europe/Paris']);
});

test('a series set for a time in the minute that runs: it is due at once, told once under the tag of that minute by the agent and by the gate, and the next time is a day later', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-minute-r26-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const data = {}, at = M + 42_500;
  assert.equal(set(data, at, {when: 'at', at: iso(M + 50_000), repeat: 'day'}).dueAt, iso(M));
  const view = (ms) => remindersView({rows, reminders: remindersOf(data), now: ms});
  const feed = (ms) => JSON.parse(JSON.stringify(feedView({reminders: dueNotices(view(ms)), ahead: aheadNotices(view(ms), remindersOf(data)), at: iso(ms)})));
  assert.deepEqual(feed(at).reminders.map((item) => item.id), [tagOf('id1', M)]);
  assert.deepEqual(feed(at).ahead.map((item) => [item.id, item.dueAt]), [[tagOf('id1', M + DAY), iso(M + DAY)]]);
  assert.deepEqual(weekView({rows, reminders: remindersOf(data), now: at, zone: 'UTC'}).days.slice(0, 2).map((day) => day.items.map((item) => [item.at, Boolean(item.due)])), [[[iso(M), true]], [[iso(M + DAY), false]]]);
  let clock = at;
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock});
  kept.keep('7', 'ada', feed(at));
  const told = [];
  for (clock = at; clock < M + 2 * DAY + MIN; clock += 30_000) for (const entry of kept.due()) { told.push(...entry.notices.map((notice) => notice.tag)); kept.mark(entry.key, entry.notices); }
  // The time of now was told by the agent's feed: the gate tells the times after it, each once.
  assert.deepEqual(told, [tagOf('id1', M + DAY), tagOf('id1', M + 2 * DAY)]);
  await kept.idle();
});

test('a series kept with seconds, moved with Later, Done before its time and stopped: the agent and the gate name each time by the same tag', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-minute-r26-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const OLD = M + 42_500, data = {reminders: [{id: 'old1', sessionId: 'a', dueAt: iso(OLD), createdAt: iso(OLD - HOUR), repeat: 'day', zone: 'UTC', anchor: iso(OLD)}]};
  const view = (ms) => remindersView({rows, reminders: remindersOf(data), now: ms});
  const feed = (ms) => JSON.parse(JSON.stringify(feedView({reminders: dueNotices(view(ms)), ahead: aheadNotices(view(ms), remindersOf(data)), at: iso(ms)})));
  let clock = OLD - 30 * MIN;
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock});
  /** The agent away from `from` to `to`: what the gate tells, then what the feed of the agent names when it is back. */
  const away = (from, to) => { clock = from; kept.keep('7', 'ada', feed(from)); const told = []; for (; clock < to; clock += 20_000) for (const entry of kept.due()) { told.push(...entry.notices.map((notice) => notice.tag)); kept.mark(entry.key, entry.notices); } const back = feed(clock).reminders.map((item) => item.id); return [told, back, back.map((tag) => kept.told('7', tag))]; };
  // Later, half an hour before its first time: one time moved, with its seconds. Told at that time, under its minute.
  const later = changeReminders(data, {action: 'reminder.later', id: 'old1', when: 'hour'}, {known, now: () => clock}).reminder.dueAt;
  assert.equal(later, iso(OLD + 30 * MIN));
  assert.deepEqual(away(OLD - 29 * MIN, OLD + 40 * MIN), [[tagOf('old1', OLD + 30 * MIN)], [tagOf('old1', OLD + 30 * MIN)], [true]]);
  // Done for this time: the next one is on the minute, a day after the anchor.
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'old1'}, {known, now: () => clock}).reminder.dueAt, iso(M + DAY));
  // Done before its time, then the agent away for two days: the day after and the one after that, each once.
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'old1'}, {known, now: () => clock}).reminder.dueAt, iso(M + 2 * DAY));
  assert.deepEqual(away(clock, M + 3 * DAY + 10 * MIN), [[tagOf('old1', M + 2 * DAY), tagOf('old1', M + 3 * DAY)], [tagOf('old1', M + 3 * DAY)], [true]]);
  // Stopped while due: kept for the time it is at, under the same tag, and the gate tells nothing more of it.
  assert.equal(changeReminders(data, {action: 'reminder.stop', id: 'old1'}, {known, now: () => clock}).reminder.dueAt, iso(M + 3 * DAY));
  assert.deepEqual(away(clock, clock + 2 * DAY), [[], [tagOf('old1', M + 3 * DAY)], [true]]);
  await kept.idle();
});
