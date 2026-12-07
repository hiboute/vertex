// Round 16 bug hunt (reminders): orders of presses, and of the agent coming back, that the tests of the round did not hold.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ACTS_MAX, ACT_DAYS, HANDED_MAX, LATER_MS, createRemindersKept} from './reminders-kept.mjs';
import {noticeFilesCheck} from './selftest.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';

const iso = (ms) => new Date(ms).toISOString(), MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const T0 = Date.parse('2026-11-10T09:00:00Z'), ID = 'dddddddddddd', NOTE = 'private words of the note';
const single = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), note: NOTE});
const daily = () => ({...single(), repeat: 'day', zone: 'UTC', anchor: iso(T0)});

/** One person: the kept list of the gate and their workbench in small. `back` is their agent running for one reading, `tell` one tick while it is away. */
async function world(t, reminders) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-orders-r28-')); t.after(async () => { await mine.kept.idle(); await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}); });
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
    press: (act, tag, ms) => { if (ms != null) state.clock = ms; return mine.kept.act('7', 'ada', {act, tag}); },
    times: () => remindersOf(data).map((item) => item.dueAt)};
  return mine;
}
/** Told at T0, In an hour a minute later, the agent back ten minutes later and away again: the hour is to come. */
async function before(mine) {
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000);
  assert.equal(mine.press('later', first, T0 + MIN).act, 'later');
  assert.equal(await mine.back(T0 + 10 * MIN), 1);
  mine.state.clock = T0 + 20 * MIN;
  return {first, H: T0 + MIN + LATER_MS, hour: tagOf(ID, T0 + MIN + LATER_MS)};
}
/** Told, In an hour, its hour told from the gate, In an hour on that notice, taken by the agent: three notices of one time. */
async function three(mine) {
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000);
  mine.press('later', first, T0 + MIN);
  const H1 = T0 + MIN + LATER_MS, [middle] = mine.tell(H1 + 20_000);
  mine.press('later', middle, H1 + MIN);
  assert.equal(await mine.back(H1 + 5 * MIN), 1);
  return {first, middle, H2: H1 + MIN + LATER_MS};
}

test('In an hour on one notice of a handed-over hour, then In an hour on another notice of it (a second device), before that hour: the second is answered as taken, nothing changes and the agent is not started', async (t) => {
  for (const order of [['first', 'middle'], ['middle', 'first']]) {
    const mine = await world(t, [single()]), tags = await three(mine);
    const one = mine.press('later', tags[order[0]], tags.H2 - 40 * MIN);
    assert.equal(one.act, 'later', order.join());
    const was = JSON.stringify(await mine.file());
    assert.deepEqual(mine.press('later', tags[order[1]], tags.H2 - 39 * MIN), {act: 'later', tag: tags[order[1]], until: one.until}, order.join());
    assert.equal(JSON.stringify(await mine.file()), was, order.join());
    // Told once, an hour after the first press, and not at the hour before.
    assert.deepEqual(mine.tell(tags.H2 + 30_000), [], order.join());
    assert.deepEqual(mine.tell(Date.parse(one.until) + 30_000), [tagOf(ID, Date.parse(one.until))], order.join());
  }
});

test('the hour of a handed-over In an hour told from the gate: In an hour on its notice, then In an hour on the first notice, keeps one act and tells once', async (t) => {
  for (const order of [['hour', 'first'], ['first', 'hour']]) {
    const mine = await world(t, [single()]), tags = await before(mine);
    assert.deepEqual(mine.tell(tags.H + 20_000), [tags.hour]);
    const one = mine.press('later', tags[order[0]], tags.H + MIN);
    assert.deepEqual(mine.press('later', tags[order[1]], tags.H + 2 * MIN), {act: 'later', tag: tags[order[1]], until: one.until}, order.join());
    const file = await mine.file();
    assert.deepEqual([file.acts.length, file.ahead.map((item) => item.dueAt)], [1, [one.until]], order.join());
    assert.equal((await noticeFilesCheck(mine.root)).state, 'ok');
    assert.deepEqual(mine.tell(Date.parse(one.until) + 30_000), [tagOf(ID, Date.parse(one.until))], order.join());
    assert.deepEqual(mine.tell(Date.parse(one.until) + 5 * MIN), [], order.join());
  }
});

test('a reminder of every day, before the hour of a handed-over In an hour: Done on the first notice ends this time only, nothing is told at that hour, and the next day is told', async (t) => {
  const mine = await world(t, [daily()]), {first, H} = await before(mine);
  assert.deepEqual(mine.press('done', first), {act: 'done', tag: first});
  assert.deepEqual((await mine.file()).ahead.map((item) => [item.id, item.repeat]), [[tagOf(ID, T0 + DAY), 'day']]);
  assert.deepEqual(mine.tell(H + 30_000), []);
  // The agent back after that hour: this time is done there once, the series is at its next day.
  assert.equal(await mine.back(H + 30 * MIN), 1);
  assert.deepEqual([mine.state.asked, mine.times()], [['reminder.later', 'reminder.done'], [iso(T0 + DAY)]]);
  assert.deepEqual(mine.tell(T0 + DAY + 30_000), [tagOf(ID, T0 + DAY)]);
});

test('a reminder of every day, the same but the agent stays away: the next day is told, Done on its notice is a second act, and only that one reaches the agent', async (t) => {
  const mine = await world(t, [daily()]), {first} = await before(mine);
  mine.press('done', first);
  const [next] = mine.tell(T0 + DAY + 30_000);
  assert.equal(next, tagOf(ID, T0 + DAY));
  // The old notice is of a time that is over: the app is to be opened. The new one is taken.
  assert.deepEqual(mine.press('done', first, T0 + DAY + MIN), {stale: true});
  assert.deepEqual(mine.press('done', next), {act: 'done', tag: next});
  mine.state.asked.length = 0;
  assert.equal(await mine.back(T0 + DAY + 10 * MIN), 1);
  assert.deepEqual([mine.state.asked, mine.times(), (await mine.file()).acts ?? []], [['reminder.done'], [iso(T0 + 2 * DAY)], []]);
});

test('a reminder of every day left due, In an hour before the hour of a handed-over one, an hour that is past the next time of the series: that next time is told, once, and nothing an hour later', async (t) => {
  const mine = await world(t, [daily()]);
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000), P = T0 + 22 * HOUR + 30 * MIN, H = P + LATER_MS;
  // In an hour late the next morning (07:30, so 08:30), taken by the agent, which stops again.
  assert.equal(mine.press('later', first, P).until, iso(H));
  assert.equal(await mine.back(P + 5 * MIN), 1);
  assert.deepEqual((await mine.file()).handed.map(({at, ...rest}) => rest), [{tag: tagOf(ID, H), of: first}]);
  // 08:10: In an hour on the first notice again, so 09:10, past the time of the series (09:00).
  const out = mine.press('later', first, H - 20 * MIN);
  assert.deepEqual([out.act, out.until], ['later', iso(H + 40 * MIN)]);
  assert.deepEqual([mine.tell(H + 30_000), mine.tell(T0 + DAY + 30_000), mine.tell(H + 45 * MIN)], [[], [tagOf(ID, T0 + DAY)], []]);
  // The agent back then: the series is at its time of today, due, and the In an hour of the earlier time is not applied to it.
  mine.state.asked.length = 0;
  assert.equal(await mine.back(H + 50 * MIN), 0);
  assert.deepEqual([mine.state.asked, mine.times(), (await mine.file()).acts ?? []], [[], [iso(H)], []]);
});

test('the gate restarted between In an hour on the middle notice and the hand-over: the middle notice is still remembered (`via`), and Done on it before the hour is taken', async (t) => {
  const mine = await world(t, [single()]);
  await mine.back(T0 - HOUR);
  const [first] = mine.tell(T0 + 20_000);
  mine.press('later', first, T0 + MIN);
  const H1 = T0 + MIN + LATER_MS, [middle] = mine.tell(H1 + 20_000), H2 = H1 + MIN + LATER_MS;
  mine.press('later', middle, H1 + MIN);
  await mine.restart();
  assert.equal(await mine.back(H1 + 5 * MIN), 1);
  await mine.restart();
  assert.deepEqual((await mine.file()).handed.map(({at, ...rest}) => rest), [{tag: tagOf(ID, H2), of: first, via: middle}]);
  assert.deepEqual(mine.press('done', middle, H1 + 10 * MIN), {act: 'done', tag: middle});
  assert.equal((await noticeFilesCheck(mine.root)).state, 'ok');
  assert.deepEqual(mine.tell(H2 + 30_000), []);
  assert.equal(await mine.back(H2 + 5 * MIN), 1);
  assert.deepEqual(mine.times(), []);
});

test('a file written before `via` was kept (an entry of two tags and a time) is read as it was: the first notice is taken before the hour, and the file passes the self-test', async (t) => {
  const mine = await world(t, [single()]), {first, middle, H2} = await three(mine);
  await mine.kept.idle();
  const whole = JSON.parse(await readFile(mine.path, 'utf8')), {via, ...old} = whole.people['7'].handed[0];
  assert.equal(via, middle);
  whole.people['7'].handed = [old];
  await writeFile(mine.path, JSON.stringify(whole)); await mine.restart();
  mine.state.clock = H2 - 30 * MIN;
  assert.deepEqual(mine.press('done', first), {act: 'done', tag: first});
  // The middle notice, of the same time: done already, nothing more is kept.
  assert.deepEqual(mine.press('later', middle), {act: 'done', tag: middle});
  const file = await mine.file();
  assert.deepEqual([Object.keys(file).sort(), file.acts.length, file.handed.map(({at, ...rest}) => rest)], [['acts', 'ahead', 'at', 'handed', 'login', 'told'], 1, [{tag: tagOf(ID, H2), of: first}]]);
  assert.equal((await noticeFilesCheck(mine.root)).state, 'ok');
});

test('the bound of 7 days: an hour handed over longer ago is forgotten (its first notice is then an old one, the app opens), and a Done taken before the hour that waited longer is not applied', async (t) => {
  // The hour told from the gate, the reminder left due for a week less a minute: the first notice is still of that time.
  const one = await world(t, [single()]), a = await before(one);
  assert.deepEqual(one.tell(a.H + 20_000), [a.hour]);
  assert.equal(one.press('later', a.first, T0 + 10 * MIN + ACT_DAYS * DAY - MIN).act, 'later');
  // A minute more than a week: the hour is no longer remembered as that of the first notice.
  const two = await world(t, [single()]), b = await before(two);
  assert.deepEqual(two.tell(b.H + 20_000), [b.hour]);
  assert.deepEqual(two.press('done', b.first, T0 + 10 * MIN + ACT_DAYS * DAY + MIN), {stale: true});
  // The notice of the hour itself is still taken: the gate told it, and it is due. The old entry leaves the file at that write.
  assert.deepEqual(two.press('done', b.hour), {act: 'done', tag: b.hour});
  assert.equal((await two.file()).handed, undefined);
  assert.equal((await noticeFilesCheck(two.root)).state, 'ok');
  // A Done taken before the hour, the agent away for more than a week: it is asked nothing when it is back.
  const three = await world(t, [single()]), c = await before(three);
  three.press('done', c.first);
  three.state.asked.length = 0;
  assert.equal(await three.back(T0 + 20 * MIN + ACT_DAYS * DAY + MIN), 0);
  assert.deepEqual([three.state.asked, three.times()], [[], [iso(c.H)]]);
});

test('the bound of 20: with more hours handed over than are kept, the first notice of the oldest is left to the agent and that of the newest is taken; every list of the file stays one the self-test reads', async (t) => {
  const ids = Array.from({length: HANDED_MAX + 2}, (_, n) => `r${String(n).padStart(11, '0')}`), LATE = T0 + 11 * MIN;
  const mine = await world(t, ids.map((id, n) => ({id, sessionId: 's1', dueAt: iso(n < 12 ? T0 : LATE), createdAt: iso(T0 - DAY)})));
  await mine.back(T0 - HOUR);
  // Five are told at a tick. Twelve first, taken by the agent, then the ten others: 22 hours handed over, 20 kept.
  const firsts = [];
  for (let n = 0; n < 4; n++) firsts.push(...mine.tell(T0 + 20_000 + n * 1000));
  for (const tag of firsts) assert.equal(mine.press('later', tag, T0 + MIN).act, 'later');
  assert.equal(await mine.back(T0 + 10 * MIN), 12);
  for (let n = 0; n < 4; n++) firsts.push(...mine.tell(LATE + 20_000 + n * 1000));
  assert.equal(new Set(firsts).size, ids.length);
  for (const tag of firsts.slice(12)) assert.equal(mine.press('later', tag, LATE + MIN).act, 'later');
  assert.equal(await mine.back(LATE + 4 * MIN), 10);
  const file = await mine.file();
  assert.deepEqual([file.handed.length, (file.acts ?? []).length, file.ahead.length], [HANDED_MAX, 0, ids.length]);
  mine.state.clock = LATE + 9 * MIN;
  assert.deepEqual(mine.press('done', firsts.at(-1)), {act: 'done', tag: firsts.at(-1)});
  assert.deepEqual(mine.press('done', firsts[2]), {act: 'done', tag: firsts[2]});
  assert.equal(mine.press('done', firsts[0]), null);
  assert.equal(mine.press('later', firsts[1]), null);
  assert.equal((await noticeFilesCheck(mine.root)).state, 'ok');
  for (const name of ['ahead', 'told', 'acts', 'handed']) assert.equal(Array.isArray((await mine.file())[name]), true, name);
});
