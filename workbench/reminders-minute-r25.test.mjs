// Round 15: a repeating reminder set with a relative time ("In an hour") is on the minute at its first time too.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {aheadNotices, changeReminders, dueNotices, lastTime, nextTime, remindersOf, remindersView, weekView} from './reminders.js';
import {createRemindersKept} from '../gate/reminders-kept.mjs';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const rows = [{id: 'a', title: 'Stand-up'}], known = new Set(['a']);
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / MIN).toString(36)}`;
// Set at 10:15:42.500 UTC.
const SET = Date.parse('2026-11-16T10:15:42.500Z'), FIRST = Date.parse('2026-11-16T11:15:00.000Z');

test('every day, set with "In an hour" at 10:15:42: its first time is 11:15:00, as every time after it', () => {
  for (const repeat of ['day', 'weekdays', 'week']) {
    const data = {};
    const set = changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: 'Europe/Paris', repeat}, {known, now: () => SET, makeId: () => 'id1'}).reminder;
    const [stored] = remindersOf(data);
    assert.deepEqual([set.dueAt, stored.dueAt, stored.anchor], [iso(FIRST), iso(FIRST), iso(FIRST)], repeat);
    // Not due in the seconds before the minute, due at the minute.
    const dueAt = (ms) => remindersView({rows, reminders: remindersOf(data), now: ms}).due.length;
    assert.deepEqual([dueAt(FIRST - 1), dueAt(FIRST)], [0, 1], repeat);
    // The times of the series: the first one, then the same minute on the days after.
    assert.deepEqual([lastTime(stored, FIRST), nextTime(stored, FIRST - 1), nextTime(stored, FIRST) % MIN], [FIRST, FIRST, 0], repeat);
    // The week view shows it at 12:15 on Paris clocks.
    assert.equal(weekView({rows, reminders: remindersOf(data), now: SET, zone: 'Europe/Paris'}).days[0].items[0].at, iso(FIRST), repeat);
  }
  // Set again with no word on how it repeats: it keeps repeating, and is on the minute again.
  const data = {};
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'tomorrow', zone: 'UTC', repeat: 'day'}, {known, now: () => SET, makeId: () => 'id1'});
  assert.equal(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour'}, {known, now: () => SET}).reminder.dueAt, iso(FIRST));
  assert.equal(remindersOf(data)[0].anchor, iso(FIRST));
  // A time the page chose with seconds: on the minute too.
  assert.equal(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'at', at: iso(FIRST + DAY + 31_000), zone: 'UTC', repeat: 'week'}, {known, now: () => SET}).reminder.dueAt, iso(FIRST + DAY));
});

test('a reminder told once keeps the very time asked for: "In an hour" is an hour from now, to the second', () => {
  const data = {};
  assert.equal(changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour'}, {known, now: () => SET, makeId: () => 'id1'}).reminder.dueAt, iso(SET + HOUR));
  // Later on a series moves one time only, an hour from now: the series stays on its minute.
  const again = {};
  changeReminders(again, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: 'UTC', repeat: 'day'}, {known, now: () => SET, makeId: () => 'id1'});
  assert.equal(changeReminders(again, {action: 'reminder.later', id: 'id1', when: 'hour'}, {known, now: () => FIRST + 5_000}).reminder.dueAt, iso(FIRST + 5_000 + HOUR));
  assert.equal(remindersOf(again)[0].anchor, iso(FIRST));
});

test('a series kept with seconds in its anchor (set before this) keeps working: due at that second the first time, on the minute after, each time told once under the tag of its minute', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-minute-r25-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const OLD = SET + HOUR, old = {id: 'old1', sessionId: 'a', dueAt: iso(OLD), createdAt: iso(SET), repeat: 'day', zone: 'UTC', anchor: iso(OLD)};
  const data = {reminders: [old]};
  const view = (ms) => remindersView({rows, reminders: remindersOf(data), now: ms});
  assert.deepEqual([view(OLD - 1).due.length, view(OLD).due.length], [0, 1]);
  assert.deepEqual(dueNotices(view(OLD)).map((item) => item.id), [tagOf('old1', FIRST)]);
  assert.deepEqual([lastTime(old, FIRST), lastTime(old, OLD), nextTime(old, OLD)], [null, OLD, FIRST + DAY]);
  // The agent stopped before the first time: the gate tells each time once, minute by minute, for three days.
  let clock = SET;
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock});
  kept.keep('7', 'ada', {reminders: dueNotices(view(clock)), ahead: aheadNotices(view(clock), remindersOf(data))});
  const told = [];
  for (; clock < FIRST + 2 * DAY + HOUR; clock += 20_000) for (const entry of kept.due()) { told.push(...entry.notices.map((notice) => [notice.tag, clock])); kept.mark(entry.key, entry.notices); }
  assert.deepEqual(told.map(([tag]) => tag), [FIRST, FIRST + DAY, FIRST + 2 * DAY].map((ms) => tagOf('old1', ms)));
  // The first within its minute (at the second it was kept with), the others in the 20 seconds after their minute.
  assert.ok(told[0][1] >= OLD && told[0][1] < FIRST + MIN && told[1][1] < FIRST + DAY + 20_000 && told[2][1] < FIRST + 2 * DAY + 20_000, JSON.stringify(told));
  // The agent is back at that moment: its feed names the last time by the same tag, which the gate knows as told.
  const back = dueNotices(view(clock)).map((item) => item.id);
  assert.deepEqual([back, back.map((tag) => kept.told('7', tag))], [[tagOf('old1', FIRST + 2 * DAY)], [true]]);
  // Done on it moves it to the next time, on the minute; set again, its anchor is on the minute.
  assert.equal(changeReminders(data, {action: 'reminder.done', id: 'old1'}, {known, now: () => clock}).reminder.dueAt, iso(FIRST + 3 * DAY));
  await kept.idle();
});

test('set on the minute from now on: the gate tells the first time of such a series at its minute, once, agent stopped', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-minute-r25-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const data = {};
  changeReminders(data, {action: 'reminder.set', sessionId: 'a', when: 'hour', zone: 'UTC', repeat: 'day'}, {known, now: () => SET, makeId: () => 'id1'});
  let clock = SET;
  const view = (ms) => remindersView({rows, reminders: remindersOf(data), now: ms});
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock});
  kept.keep('7', 'ada', {reminders: dueNotices(view(clock)), ahead: aheadNotices(view(clock), remindersOf(data))});
  const told = [];
  for (clock = FIRST - MIN; clock < FIRST + DAY + MIN; clock += 1_000 * (clock < FIRST + MIN ? 1 : 30)) for (const entry of kept.due()) { told.push(...entry.notices.map((notice) => [notice.tag, clock])); kept.mark(entry.key, entry.notices); }
  assert.deepEqual(told, [[tagOf('id1', FIRST), FIRST], [tagOf('id1', FIRST + DAY), FIRST + DAY]]);
  await kept.idle();
});
