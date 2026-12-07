// Round 16 (issue #148, item 4): the window between the hand-over of an In an hour and its hour, and the notice in
// the middle (`via` of `handed`): what is kept, its bound, odd files, and what the person did in the app in between.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {HANDED_MAX, LATER_MS, createRemindersKept} from './reminders-kept.mjs';
import {noticeFilesCheck} from './selftest.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const T0 = Date.parse('2026-11-10T09:00:00Z'), ID = 'dddddddddddd', NOTE = 'private words of the note';
const single = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), note: NOTE});

/** One person: the kept list of the gate and their workbench in small. `back` is their agent running for one reading, `tell` one tick while it is away. */
async function world(t, reminders) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-window-r27-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const rows = [{id: 's1', title: 'Fix the build'}], data = {reminders}, state = {clock: T0 - HOUR, asked: []}, path = join(root, 'reminders-ahead.json');
  const view = () => remindersView({rows, reminders: remindersOf(data), now: state.clock});
  const feed = () => ({reminders: dueNotices(view()), ahead: aheadNotices(view(), remindersOf(data))});
  const app = (body) => changeReminders(data, body, {known: new Set(['s1']), now: () => state.clock});
  const ask = async (_path, body) => { if (!body) return {status: 200, value: view()}; state.asked.push(body.action); try { return {status: 200, value: app(body)}; } catch (error) { return {status: error.status ?? 400, value: {error: error.message}}; } };
  const make = () => createRemindersKept({storagePath: path, now: () => state.clock});
  const mine = {state, data, app, path, root, kept: make(),
    file: async () => { await mine.kept.idle(); return JSON.parse(await readFile(path, 'utf8')).people['7']; },
    restart: async () => { await mine.kept.idle(); mine.kept = make(); },
    back: async (ms) => { if (ms != null) state.clock = ms; const taken = await mine.kept.deliver('7', ask); mine.kept.keep('7', 'ada', feed()); return taken; },
    tell: (ms) => { if (ms != null) state.clock = ms; const tags = []; for (const entry of mine.kept.due()) { tags.push(...entry.notices.map((notice) => notice.tag)); mine.kept.mark(entry.key, entry.notices); } return tags; },
    press: (act, tag) => mine.kept.act('7', 'ada', {act, tag})};
  return mine;
}
/** Told at T0, In an hour a minute later, the agent back ten minutes later and away again: the hour is to come. @returns `{first, hour}`, the two tags. */
async function before(mine) {
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000);
  mine.state.clock = T0 + MIN;
  assert.equal(mine.press('later', first).act, 'later');
  assert.equal(await mine.back(T0 + 10 * MIN), 1);
  mine.state.clock = T0 + 20 * MIN;
  return {first, hour: tagOf(ID, T0 + MIN + LATER_MS)};
}
/** Told, In an hour, its hour told from the gate, In an hour on that notice, taken by the agent. @returns the tags and the second hour. */
async function three(mine) {
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000);
  mine.state.clock = T0 + MIN; mine.press('later', first);
  const H1 = T0 + MIN + LATER_MS, [middle] = mine.tell(H1 + 20_000);
  mine.state.clock = H1 + MIN; mine.press('later', middle);
  assert.equal(await mine.back(H1 + 5 * MIN), 1);
  return {first, middle, H2: H1 + MIN + LATER_MS};
}

test('before the hour of a handed-over In an hour, the gate restarted: Done on the first notice is kept as one act, with two tags and a time, never the note; the file passes the self-test', async (t) => {
  const mine = await world(t, [single()]), {first, hour} = await before(mine);
  await mine.restart();
  assert.deepEqual(mine.press('done', first), {act: 'done', tag: first});
  const file = await mine.file();
  assert.deepEqual(file.acts.map(({at, ...rest}) => rest), [{act: 'done', tag: first, from: hour}]);
  assert.deepEqual([file.ahead, file.handed.map(({at, ...rest}) => rest)], [[], [{tag: hour, of: first}]]);
  assert.equal((await readFile(mine.path, 'utf8')).includes('private'), false);
  assert.equal((await noticeFilesCheck(mine.root)).state, 'ok');
  // Nothing is told at that hour, and the agent ends it when it is back, before that hour: asked once.
  assert.deepEqual(mine.tell(T0 + 30 * MIN), []);
  assert.equal(await mine.back(T0 + 40 * MIN), 1);
  assert.deepEqual([mine.state.asked, remindersOf(mine.data), (await mine.file())?.acts ?? []], [['reminder.later', 'reminder.done'], [], []]);
});

test('before that hour, after the person moved the reminder in the app (Later there), or ended it there: the first notice is not taken for an hour the agent no longer has it at', async (t) => {
  for (const [what, body] of [['later', {action: 'reminder.later', id: ID, when: 'at', at: iso(T0 + 5 * HOUR)}], ['done', {action: 'reminder.done', id: ID}]]) {
    const mine = await world(t, [single()]);
    await mine.back(T0 - HOUR);
    const [first] = mine.tell(T0 + 20_000);
    mine.state.clock = T0 + MIN; mine.press('later', first);
    // The agent takes the In an hour, then the person acts in the app, and the agent reads its feed once more before it stops.
    await mine.back(T0 + 10 * MIN);
    mine.state.clock = T0 + 12 * MIN; mine.app(body); await mine.back(T0 + 13 * MIN);
    mine.state.clock = T0 + 20 * MIN;
    const was = JSON.stringify(await mine.file() ?? null);
    assert.equal(mine.press('done', first), null, what);
    assert.equal(mine.press('later', first), null, what);
    assert.equal(JSON.stringify(await mine.file() ?? null), was, what);
  }
});

test('an act taken before that hour for a reminder the person ended or moved in the app meanwhile is not applied to it: the agent is asked nothing', async (t) => {
  for (const [what, body, left] of [['done there', {action: 'reminder.done', id: ID}, []], ['moved there', {action: 'reminder.later', id: ID, when: 'at', at: iso(T0 + 5 * HOUR)}, [iso(T0 + 5 * HOUR)]]]) for (const act of ['done', 'later']) {
    const mine = await world(t, [single()]), {first} = await before(mine);
    assert.equal(mine.press(act, first).act, act);
    // The agent runs again (the person opened the app), and they act there before the gate reads: the act of the gate finds another time.
    mine.state.clock = T0 + 25 * MIN; mine.app(body);
    mine.state.asked.length = 0;
    assert.equal(await mine.back(T0 + 26 * MIN), 0, `${what}, ${act}`);
    assert.deepEqual([mine.state.asked, remindersOf(mine.data).map((item) => item.dueAt), (await mine.file())?.acts ?? []], [[], left, []], `${what}, ${act}`);
  }
});

test('the notice in the middle is one tag more on the same entry (`via`): bounded as the list is, and an odd one is read as none', async (t) => {
  const mine = await world(t, [single()]), {first, middle, H2} = await three(mine);
  const file = await mine.file();
  assert.deepEqual(file.handed.map(({at, ...rest}) => rest), [{tag: tagOf(ID, H2), of: first, via: middle}]);
  assert.equal(JSON.stringify(file).includes('private'), false);
  assert.equal((await noticeFilesCheck(mine.root)).state, 'ok');
  // The second hour told, the middle notice is of the reminder due at it.
  assert.deepEqual(mine.tell(H2 + 20_000), [tagOf(ID, H2)]);
  mine.state.clock = H2 + MIN;
  await mine.kept.idle();
  const whole = JSON.parse(await readFile(mine.path, 'utf8')), good = whole.people['7'].handed[0];
  // A `via` that is not a tag, of another reminder, or not between the two: the entry is read without it, and the middle notice is then not known.
  for (const via of ['words', 7, {tag: middle}, tagOf('eeeeeeeeeeee', H2 - HOUR), first, tagOf(ID, H2), tagOf(ID, H2 + MIN), tagOf(ID, T0 - MIN)]) {
    whole.people['7'].handed = [{...good, via}];
    await mine.kept.idle(); await writeFile(mine.path, JSON.stringify(whole)); await mine.restart();
    assert.equal(mine.press('done', middle), null, JSON.stringify(via));
  }
  whole.people['7'].handed = [good];
  await mine.kept.idle(); await writeFile(mine.path, JSON.stringify(whole)); await mine.restart();
  assert.deepEqual(mine.press('done', middle), {act: 'done', tag: middle, closes: tagOf(ID, H2)});
  // The list keeps HANDED_MAX entries at most, whatever they hold.
  whole.people['7'].handed = Array.from({length: HANDED_MAX + 15}, (_, n) => ({tag: tagOf(ID, T0 + (n + 2) * MIN), of: tagOf(ID, T0), via: tagOf(ID, T0 + MIN), at: iso(H2)}));
  await mine.kept.idle(); await writeFile(mine.path, JSON.stringify(whole)); await mine.restart();
  mine.kept.keep('7', 'ada', {reminders: [], ahead: [{id: tagOf('ffffffffffff', H2 + DAY), sessionId: 's1', title: 'Reminder', dueAt: iso(H2 + DAY)}]});
  assert.equal((await mine.file()).handed.length, HANDED_MAX);
});

test('an In an hour pressed on the first notice itself and taken by the agent keeps no `via`: only a notice told between the two is one', async (t) => {
  const mine = await world(t, [single()]), {first, hour} = await before(mine);
  mine.press('later', first);
  const H2 = mine.state.clock + LATER_MS;
  assert.equal(await mine.back(T0 + 30 * MIN), 1);
  assert.deepEqual((await mine.file()).handed.map(({at, ...rest}) => rest), [{tag: hour, of: first}, {tag: tagOf(ID, H2), of: hour}]);
  // The agent away again, before the second hour: the first notice is still of that reminder (two steps back).
  mine.state.clock = T0 + 40 * MIN;
  const out = mine.press('done', first);
  assert.deepEqual([out.act, out.tag, out.closes], ['done', first, undefined]);
  assert.deepEqual((await mine.file()).acts.map((item) => [item.act, item.from]), [['done', tagOf(ID, H2)]]);
});
