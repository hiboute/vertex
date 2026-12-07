// Round 29, the upgrade of the data volume: reminders-ahead.json as the gate of 501258d wrote it, read by the gate of now.
// The fixtures below were produced by the old code itself (its gate, its workbench and its worker) and are kept here as text.
// What the old file lacks: `of` on a notice told an hour after In an hour, `handed`, `via`, `skip`.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createRemindersKept} from './reminders-kept.mjs';
import {noticeFilesCheck} from './selftest.mjs';

const MIN = 60_000, HOUR = 3_600_000, iso = (ms) => new Date(ms).toISOString();
const ID = 'aaaaaaaaaaaa', tagOf = (ms) => `reminder:${ID}:${Math.floor(ms / MIN).toString(36)}`;
// The reminder was due at 09:05 and told from the gate at 09:52, its agent away. In an hour was pressed then (10:52).
const DUE = Date.parse('2026-11-10T09:05:00Z'), TOLD = Date.parse('2026-11-10T09:52:00Z'), FIRST = tagOf(DUE), HOUR1 = tagOf(TOLD + HOUR);
const AGAIN = Date.parse('2026-11-10T11:13:00Z'), HOUR2 = tagOf(AGAIN + HOUR);
const TITLE = 'Reminder: Fix the build';
const later = (tag, from, at) => ({act: 'later', tag, from, at: iso(at), until: iso(at + HOUR), alone: true, sessionId: 's1', title: TITLE});

/** In an hour kept by the old gate, its hour still to come when the gate is replaced. */
const WAITING = () => ({version: 1, people: {7: {login: 'ada', ahead: [{id: HOUR1, sessionId: 's1', title: TITLE, dueAt: iso(TOLD + HOUR)}], told: [{tag: FIRST, at: iso(TOLD)}],
  due: [{id: FIRST, sessionId: 's1', title: TITLE}], acts: [later(FIRST, FIRST, TOLD)], at: iso(TOLD)}}});
/** The same once the old gate told that hour (at 11:13): it forgot the first tag, and the notice of the hour does not say which one it stands for. */
const HOUR_TOLD = () => ({version: 1, people: {7: {login: 'ada', ahead: [], told: [{tag: HOUR1, at: iso(AGAIN)}],
  due: [{id: HOUR1, sessionId: 's1', title: TITLE}], acts: [later(FIRST, FIRST, TOLD)], at: iso(AGAIN)}}});
/** And once In an hour was pressed on that second notice too, still under the old gate (12:13). */
const TWICE = () => ({version: 1, people: {7: {login: 'ada', ahead: [{id: HOUR2, sessionId: 's1', title: TITLE, dueAt: iso(AGAIN + HOUR)}], told: [{tag: HOUR1, at: iso(AGAIN)}, {tag: FIRST, at: iso(AGAIN)}],
  due: [{id: HOUR1, sessionId: 's1', title: TITLE}], acts: [later(HOUR1, FIRST, AGAIN)], at: iso(AGAIN)}}});

async function open(t, file, at) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-upgrade-reminders-')), path = join(root, 'reminders-ahead.json'), state = {clock: at};
  await writeFile(path, JSON.stringify(file));
  const make = () => createRemindersKept({storagePath: path, now: () => state.clock});
  let kept = make();
  t.after(async () => { await kept.idle(); await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}); });
  return {state, root, kept: () => kept, restart: async () => { await kept.idle(); kept = make(); }, file: async () => { await kept.idle(); return JSON.parse(await readFile(path, 'utf8')).people['7']; }};
}
// The agent of the person as the gate asks it when it is back: the reminder is still due at its first time there.
const agent = (asked, reminder = {id: ID, sessionId: 's1', dueAt: iso(DUE)}) => async (path, body) => {
  if (!body) return {status: 200, value: {due: reminder ? [reminder] : [], upcoming: []}};
  asked.push(body);
  return {status: 200, value: {reminder: body.action === 'reminder.done' ? {id: ID, done: true} : {id: ID, dueAt: body.at}}};
};

test('an In an hour kept by the old gate is told at its hour by the new one, once, and a restart or the agent coming back does not tell it again', async (t) => {
  const w = await open(t, WAITING(), TOLD + 30 * MIN);
  assert.deepEqual(w.kept().due(new Set()), [], 'nothing before the hour');
  w.state.clock = TOLD + HOUR + 20_000;
  const told = [];
  assert.equal(await w.kept().tell(new Set(), {announce: async ({notices}) => { told.push(...notices.map((notice) => notice.tag)); return 1; }}), 1);
  assert.deepEqual(told, [HOUR1]);
  await w.restart();
  assert.deepEqual(w.kept().due(new Set()), [], 'told once across a restart');
  // The agent names the reminder by its first time: that tag is still known as told, and the hour says which reminder it stands for.
  assert.equal(w.kept().told('7', FIRST), true);
  assert.equal(w.kept().of('7', HOUR1), FIRST);
  // The agent is back after the hour: the In an hour is not handed over (the reminder is due, Today shows it), and nothing is told again.
  const asked = [], again = [];
  assert.equal(await w.kept().deliver('7', agent(asked), {announce: async (notices) => { again.push(...notices); }}), 0);
  assert.deepEqual([asked, again], [[], []]);
  assert.deepEqual(w.kept().acts('7'), []);
  assert.equal((await noticeFilesCheck(w.root)).state, 'ok');
});

test('an In an hour kept by the old gate, the agent back before its hour: it is handed over as the hour it was asked for', async (t) => {
  const w = await open(t, WAITING(), TOLD + 30 * MIN);
  const asked = [];
  assert.equal(await w.kept().deliver('7', agent(asked)), 1);
  assert.deepEqual(asked, [{action: 'reminder.later', id: ID, when: 'at', at: iso(TOLD + HOUR)}]);
  assert.deepEqual(w.kept().acts('7'), []);
  // Which hour the first notice became is kept from now on: Done on the first notice, the agent away again, ends that hour.
  assert.deepEqual((await w.file()).handed.map(({tag, of}) => ({tag, of})), [{tag: HOUR1, of: FIRST}]);
  w.kept().keep('7', 'ada', {ahead: [{id: HOUR1, sessionId: 's1', title: TITLE, dueAt: iso(TOLD + HOUR)}], reminders: []});
  assert.deepEqual(w.kept().act('7', 'ada', {act: 'done', tag: FIRST}), {act: 'done', tag: FIRST});
  w.state.clock = TOLD + HOUR + 20_000;
  assert.deepEqual(w.kept().due(new Set()), [], 'the hour is not told after Done');
});

test('the old gate told the hour of an In an hour: Done on the first notification, pressed under the new gate, is taken and not answered as an old notice', async (t) => {
  const w = await open(t, HOUR_TOLD(), AGAIN + 5 * MIN);
  // The notice of the hour stands for the first one, as the In an hour that still waits says.
  assert.equal(w.kept().of('7', HOUR1), FIRST);
  const out = w.kept().act('7', 'ada', {act: 'done', tag: FIRST});
  assert.equal(out?.stale, undefined, 'not an old notice: it is the same time of the same reminder');
  assert.deepEqual(out, {act: 'done', tag: FIRST, closes: HOUR1});
  assert.deepEqual(w.kept().acts('7').map(({act, tag, from}) => ({act, tag, from})), [{act: 'done', tag: FIRST, from: FIRST}]);
  // The agent is back: Done is handed over for the time it knows the reminder at.
  const asked = [];
  assert.equal(await w.kept().deliver('7', agent(asked)), 1);
  assert.deepEqual(asked, [{action: 'reminder.done', id: ID, dueAt: iso(DUE)}]);
});

test('the old gate told the hour of an In an hour: Done on the notification of that hour is taken for the reminder the agent knows', async (t) => {
  const w = await open(t, HOUR_TOLD(), AGAIN + 5 * MIN);
  assert.deepEqual(w.kept().act('7', 'ada', {act: 'done', tag: HOUR1}), {act: 'done', tag: HOUR1});
  assert.deepEqual(w.kept().acts('7').map(({act, tag, from}) => ({act, tag, from})), [{act: 'done', tag: HOUR1, from: FIRST}]);
  // The first notification, still on another device: it is done too, whatever is pressed on it.
  assert.deepEqual(w.kept().act('7', 'ada', {act: 'done', tag: FIRST}), {act: 'done', tag: FIRST});
  assert.deepEqual(w.kept().act('7', 'ada', {act: 'later', tag: FIRST}), {act: 'done', tag: FIRST});
  const asked = [];
  assert.equal(await w.kept().deliver('7', agent(asked)), 1);
  assert.deepEqual(asked, [{action: 'reminder.done', id: ID, dueAt: iso(DUE)}]);
});

test('In an hour twice under the old gate: Done on the first notification, pressed under the new gate, wins, and nothing is told at the second hour', async (t) => {
  const w = await open(t, TWICE(), AGAIN + 5 * MIN);
  assert.equal(w.kept().of('7', HOUR1), FIRST);
  const out = w.kept().act('7', 'ada', {act: 'done', tag: FIRST});
  assert.equal(out?.act, 'done', 'Done is not answered as the In an hour that waits');
  assert.deepEqual(w.kept().acts('7').map(({act, from}) => ({act, from})), [{act: 'done', from: FIRST}]);
  assert.deepEqual(w.kept().list('7'), [], 'the second hour is no longer kept to be told');
  w.state.clock = AGAIN + HOUR + 20_000;
  assert.deepEqual(w.kept().due(new Set()), []);
  const asked = [];
  assert.equal(await w.kept().deliver('7', agent(asked)), 1);
  assert.deepEqual(asked, [{action: 'reminder.done', id: ID, dueAt: iso(DUE)}]);
});

test('In an hour twice under the old gate, nothing pressed since: the second hour is told once by the new gate, and stands for the first notice', async (t) => {
  const w = await open(t, TWICE(), AGAIN + HOUR + 20_000);
  const told = [];
  await w.kept().tell(new Set(), {announce: async ({notices}) => { told.push(...notices.map((notice) => notice.tag)); return 1; }});
  assert.deepEqual(told, [HOUR2]);
  assert.equal(w.kept().of('7', HOUR2), FIRST);
  await w.restart();
  assert.deepEqual(w.kept().due(new Set()), []);
  // Done on the notification of that hour, then on the first one: one Done for the agent.
  assert.equal(w.kept().act('7', 'ada', {act: 'done', tag: HOUR2})?.act, 'done');
  assert.equal(w.kept().act('7', 'ada', {act: 'done', tag: FIRST})?.act, 'done');
  assert.deepEqual(w.kept().acts('7').map(({act, from}) => ({act, from})), [{act: 'done', from: FIRST}]);
});

test('a series kept by the old gate (no skip) and a record with no acts: read as they are, each time told once', async (t) => {
  const first = Date.parse('2026-11-10T09:00:00Z'), series = `reminder:bbbbbbbbbbbb:${Math.floor(first / MIN).toString(36)}`;
  const w = await open(t, {version: 1, people: {7: {login: 'ada', ahead: [{id: series, sessionId: 's2', title: 'Reminder: Stand-up', dueAt: iso(first), repeat: 'day', zone: 'UTC', anchor: iso(first)}], told: [], at: iso(first - HOUR)}}}, first + 20_000);
  const told = [], tell = () => w.kept().tell(new Set(), {announce: async ({notices}) => { told.push(...notices.map((notice) => notice.tag)); return 1; }});
  await tell(); await tell();
  w.state.clock = first + 24 * HOUR + 20_000; await tell(); await w.restart(); await tell();
  assert.deepEqual(told, [series, `reminder:bbbbbbbbbbbb:${Math.floor((first + 24 * HOUR) / MIN).toString(36)}`]);
  assert.equal((await noticeFilesCheck(w.root)).state, 'ok');
});
