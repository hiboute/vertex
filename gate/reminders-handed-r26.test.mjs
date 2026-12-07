// Round 15 hunt: the hour a handed-over In an hour became (`handed`), against the rule of the old notice (`stale`),
// with a repeating reminder, after what the person did in the app, across a restart of the gate and an older file.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {LATER_MS, createRemindersKept} from './reminders-kept.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const T0 = Date.parse('2026-11-10T09:00:00Z'), ID = 'dddddddddddd';
const daily = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'day', zone: 'UTC', anchor: iso(T0)});
const single = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), note: 'private words'});

/** One person: the kept list of the gate and their workbench in small. `back` is their agent running for one reading, `tell` one tick while it is away. */
async function world(t, reminders) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-handed-r26-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const rows = [{id: 's1', title: 'Fix the build'}], data = {reminders}, state = {clock: T0 - HOUR}, path = join(root, 'ahead.json');
  const view = () => remindersView({rows, reminders: remindersOf(data), now: state.clock});
  const feed = () => ({reminders: dueNotices(view()), ahead: aheadNotices(view(), remindersOf(data))});
  const app = (body) => changeReminders(data, body, {known: new Set(['s1']), now: () => state.clock});
  const ask = async (_path, body) => { if (!body) return {status: 200, value: view()}; try { return {status: 200, value: app(body)}; } catch (error) { return {status: error.status ?? 400, value: {error: error.message}}; } };
  const make = () => createRemindersKept({storagePath: path, now: () => state.clock});
  const mine = {state, data, app, path, kept: make(),
    file: async () => { await mine.kept.idle(); return JSON.parse(await readFile(path, 'utf8')).people['7']; },
    restart: async () => { await mine.kept.idle(); mine.kept = make(); },
    /** The agent runs at this time: the acts are handed over, then its feed is read. @returns how many acts it took. */
    back: async (ms) => { if (ms != null) state.clock = ms; const taken = await mine.kept.deliver('7', ask); mine.kept.keep('7', 'ada', feed()); return taken; },
    /** One tick of the gate at this time, the agent away. @returns the tags told. */
    tell: (ms) => { if (ms != null) state.clock = ms; const tags = []; for (const entry of mine.kept.due()) { tags.push(...entry.notices.map((notice) => notice.tag)); mine.kept.mark(entry.key, entry.notices); } return tags; },
    press: (act, tag) => mine.kept.act('7', 'ada', {act, tag})};
  return mine;
}
/** Told at T0, In an hour a minute later, handed to the agent ten minutes later, then its hour told from the gate. @returns `{first, hour}`, the two tags. */
async function handedOver(mine, from = T0) {
  if (from === T0) await mine.back(T0 - HOUR);
  const [first] = mine.tell(from + 20_000);
  mine.state.clock = from + MIN;
  assert.equal(mine.press('later', first).act, 'later');
  assert.equal(await mine.back(from + 10 * MIN), 1);
  const [hour] = mine.tell(from + MIN + LATER_MS + 20_000);
  assert.equal(hour, tagOf(ID, from + MIN + LATER_MS));
  mine.state.clock = from + 2 * MIN + LATER_MS;
  return {first, hour};
}

test('every day, the In an hour of today handed over and its hour told, Done taken on the first notice of today: Done on the notice of yesterday is answered as dealt with, not as an old notice', async (t) => {
  for (const on of ['first', 'hour']) {
    const mine = await world(t, [daily()]);
    await mine.back(T0 - HOUR);
    const [old] = mine.tell(T0 + 20_000);
    assert.equal(old, tagOf(ID, T0));
    const {first, hour} = await handedOver(mine, T0 + DAY);
    assert.equal(first, tagOf(ID, T0 + DAY));
    // While the hour is due, the notice of yesterday is an old one: the app shows what is due.
    assert.deepEqual(mine.press('done', old), {stale: true}, on);
    assert.equal(mine.press('done', on === 'first' ? first : hour).act, 'done', on);
    const before = JSON.stringify(await mine.file());
    // The time of today is dealt with: nothing is due for the person, so nothing is to be shown.
    assert.deepEqual(mine.press('done', old), {act: 'done', tag: old}, on);
    assert.deepEqual(mine.press('later', old), {act: 'done', tag: old}, on);
    assert.equal(JSON.stringify(await mine.file()), before, on);
    // The agent is back: today is done once, the reminder is at tomorrow.
    assert.equal(await mine.back(T0 + DAY + 3 * HOUR), 1, on);
    assert.deepEqual(remindersOf(mine.data).map((item) => item.dueAt), [iso(T0 + 2 * DAY)], on);
  }
});

test('every day, the In an hour of yesterday handed over: once today was told, the first notice of yesterday and the notice of its hour are old notices, and nothing is kept for them', async (t) => {
  const mine = await world(t, [daily()]);
  const {first, hour} = await handedOver(mine);
  const [today] = mine.tell(T0 + DAY + 20_000);
  assert.equal(today, tagOf(ID, T0 + DAY));
  for (const tag of [first, hour]) for (const act of ['done', 'later']) assert.deepEqual(mine.press(act, tag), {stale: true}, `${act} ${tag}`);
  assert.deepEqual(mine.kept.acts('7'), []);
  // Done on the notice of today is taken, and the old ones are then dealt with.
  assert.deepEqual(mine.press('done', today), {act: 'done', tag: today});
  for (const tag of [first, hour]) assert.deepEqual(mine.press('done', tag), {act: 'done', tag});
  assert.equal(await mine.back(T0 + DAY + HOUR), 1);
  assert.deepEqual(remindersOf(mine.data).map((item) => item.dueAt), [iso(T0 + 2 * DAY)]);
});

test('the hour a handed-over In an hour became is on the volume: the gate restarted before its hour and after it, Done on the first notice is taken', async (t) => {
  const mine = await world(t, [single()]);
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000);
  mine.state.clock = T0 + MIN; mine.press('later', first);
  assert.equal(await mine.back(T0 + 10 * MIN), 1);
  await mine.restart();
  const [hour] = mine.tell(T0 + MIN + LATER_MS + 20_000);
  await mine.restart();
  mine.state.clock = T0 + 2 * MIN + LATER_MS;
  assert.deepEqual(mine.press('done', first), {act: 'done', tag: first, closes: hour});
  await mine.restart();
  assert.deepEqual(mine.kept.acts('7').map((item) => [item.act, item.tag, item.from]), [['done', first, hour]]);
  assert.doesNotMatch(JSON.stringify(await mine.file()), /private words/);
  assert.equal(await mine.back(T0 + 3 * HOUR), 1);
  assert.deepEqual(remindersOf(mine.data), []);
});

test('a file written by a gate that did not remember the hours (no `handed`), or one whose `handed` is not what the gate writes: read as before, the first notice is an old one, nothing breaks', async (t) => {
  for (const odd of [undefined, 'words', {tag: 1}, [null, 3, 'x', {tag: 'reminder:x:1'}, {tag: tagOf(ID, T0 + MIN + LATER_MS), of: tagOf('eeeeeeeeeeee', T0), at: iso(T0 + 10 * MIN)}, {tag: tagOf(ID, T0), of: tagOf(ID, T0), at: iso(T0 + 10 * MIN)}]]) {
    const mine = await world(t, [single()]), {first, hour} = await handedOver(mine);
    const whole = JSON.parse(await (async () => { await mine.kept.idle(); return readFile(mine.path, 'utf8'); })());
    assert.equal(whole.people['7'].handed.length, 1);
    if (odd === undefined) delete whole.people['7'].handed; else whole.people['7'].handed = odd;
    await writeFile(mine.path, JSON.stringify(whole));
    await mine.restart();
    assert.deepEqual(mine.press('done', first), {stale: true}, JSON.stringify(odd));
    assert.deepEqual(mine.press('done', hour), {act: 'done', tag: hour}, JSON.stringify(odd));
    // The next write keeps only what can be read.
    assert.deepEqual((await mine.file()).handed ?? [], [], JSON.stringify(odd));
    assert.equal(await mine.back(T0 + 3 * HOUR), 1);
    assert.deepEqual(remindersOf(mine.data), []);
  }
});

test('someone removed from the harness: the hours remembered for them go with the rest, and nothing is taken for that login after', async (t) => {
  const mine = await world(t, [single()]), {first, hour} = await handedOver(mine);
  assert.equal((await mine.file()).handed.length, 1);
  assert.equal(mine.kept.forget('ADA'), 1);
  assert.equal(await mine.file(), undefined);
  assert.equal(mine.press('done', first), null);
  assert.equal(mine.press('done', hour), null);
  // And for someone the gate no longer knows at a tick: the record goes, the hours too.
  const other = await world(t, [single()]); await handedOver(other);
  other.kept.due(new Set(), {only: () => false});
  assert.equal(await other.file(), undefined);
});

test('In an hour handed over, then the person acts in the app before the agent stops: Later there makes the first notice an old one, Done there leaves it to the agent, Move there makes both notices old ones', async (t) => {
  // Later in the app, to a time before the hour: the reminder is due at that time, the first notice is of an older time.
  {
    const mine = await world(t, [single()]);
    await mine.back(T0 - HOUR);
    const [first] = mine.tell(T0 + 20_000);
    mine.state.clock = T0 + MIN; mine.press('later', first);
    await mine.back(T0 + 10 * MIN);
    mine.app({action: 'reminder.later', id: ID, when: 'at', at: iso(T0 + 30 * MIN)});
    await mine.back(T0 + 11 * MIN);
    assert.deepEqual(mine.tell(T0 + 30 * MIN + 20_000), [tagOf(ID, T0 + 30 * MIN)]);
    assert.deepEqual(mine.tell(T0 + MIN + LATER_MS + 20_000), [], 'the hour it was at before is not told');
    assert.deepEqual(mine.press('done', first), {stale: true});
    assert.deepEqual(mine.press('done', tagOf(ID, T0 + 30 * MIN)).act, 'done');
    assert.deepEqual(mine.press('done', first), {act: 'done', tag: first});
    assert.equal(await mine.back(T0 + 3 * HOUR), 1);
    assert.deepEqual(remindersOf(mine.data), []);
  }
  // Done in the app after the hour was told by the agent: nothing is due, the first notice is left to the agent.
  {
    const mine = await world(t, [single()]);
    await mine.back(T0 - HOUR);
    const [first] = mine.tell(T0 + 20_000);
    mine.state.clock = T0 + MIN; mine.press('later', first);
    await mine.back(T0 + 10 * MIN);
    await mine.back(T0 + MIN + LATER_MS + 20_000);
    // The agent stopped here: the hour is due by its last feed, and Done on the first notice would be taken.
    assert.deepEqual((await mine.file()).due.map((item) => item.id), [tagOf(ID, T0 + MIN + LATER_MS)]);
    mine.app({action: 'reminder.done', id: ID});
    await mine.back(T0 + 2 * MIN + LATER_MS);
    assert.equal(mine.press('done', first), null);
    assert.equal(mine.press('later', first), null);
    assert.deepEqual(mine.kept.acts('7'), []);
  }
  // Every week, Move instead in the app after the hand-over: the moved time is a newer one.
  {
    const mine = await world(t, [{...daily(), repeat: 'week'}]);
    await mine.back(T0 - HOUR);
    const [first] = mine.tell(T0 + 20_000);
    mine.state.clock = T0 + MIN; mine.press('later', first);
    await mine.back(T0 + 10 * MIN);
    const moved = mine.app({action: 'reminder.move', id: ID, day: '2026-11-11', zone: 'UTC'}).reminder;
    await mine.back(T0 + 11 * MIN);
    const at = Date.parse(moved.dueAt);
    assert.deepEqual(mine.tell(T0 + MIN + LATER_MS + 20_000), [], 'the hour it was moved away from is not told');
    assert.deepEqual(mine.tell(at + 20_000), [tagOf(ID, at)]);
    assert.deepEqual(mine.press('done', first), {stale: true});
    assert.deepEqual(mine.press('done', tagOf(ID, T0 + MIN + LATER_MS)), {stale: true});
  }
});
