// Round 13 hardening: Done after In an hour with the agent stopped, against the notice of the hour, the hand-over and a series.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {createECDH, randomBytes} from 'node:crypto';
import {WORKER, createPushGate, decrypt} from './push.mjs';
import {createPwa} from './pwa.mjs';
import {LATER_MS} from './reminders-kept.mjs';
import {aheadNotices, changeReminders, dueNotices, remindersOf, remindersView} from '../workbench/reminders.js';
// The feed is the one the agent really gives (`feedView`), not the lists it is made from.
import {feedView} from '../workbench/index.js';

const DAY = 86_400_000, HOUR = 3_600_000, iso = (ms) => new Date(ms).toISOString();
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const once = (ms) => ({id: 'aaaaaaaaaaaa', sessionId: 's1', dueAt: iso(ms), createdAt: iso(ms - DAY)});
/**
 * One person: their workbench in small (the store, the lists and the act of workbench/reminders.js), the gate
 * with its push, the inbox route, and a browser with the worker. `running` says whether their agent runs:
 * every request that reaches the workbench while it does not is one that would have started it (`woken`).
 */
async function world(t, reminders, start) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-away22-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const data = {reminders}, rows = [{id: 's1', title: 'Fix the build'}, {id: 's2', title: 'Stand-up'}], ada = {id: 7, login: 'ada'};
  const state = {clock: start, running: true, woken: [], acts: [], opened: [], shown: [], down: false};
  const view = () => remindersView({rows, reminders: remindersOf(data), now: state.clock});
  // The workbench, as its routes answer.
  const bench = (path, body) => {
    if (state.down) return {status: 503, value: null};
    if (path === '/api/workbench/reminders') return {status: 200, value: view()};
    if (path === '/api/workbench/feed') return {status: 200, value: JSON.parse(JSON.stringify(feedView({reminders: dueNotices(view()), ahead: aheadNotices(view(), remindersOf(data)), at: iso(state.clock)})))};
    state.acts.push([body.action, body.when ?? null]);
    try { return {status: 200, value: changeReminders(data, body, {known: new Set(rows.map((row) => row.id)), now: () => state.clock})}; } catch (error) { return {status: error.status ?? 400, value: {error: error.message}}; }
  };
  const make = () => createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => state.clock, everyMs: 0, known: (login) => login === 'ada', send: async (url, request) => { calls.push(request); return 201; },
    people: () => (state.running ? [{user: ada, feed: async () => { const out = bench('/api/workbench/feed'); if (out.status !== 200) throw new Error('feed'); return out.value; }, ask: async (path, body) => bench(path, body)}] : [])});
  const calls = [], ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const phone = {ecdh, auth: randomBytes(16).toString('base64url')}, pushed = () => calls.map((call) => JSON.parse(decrypt(phone, call.body)));
  let gate = make();
  await gate.subscribe(ada, {endpoint: `https://fcm.googleapis.com/send/${randomBytes(8).toString('hex')}`, keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: phone.auth}}, 'Phone');
  t.after(() => gate.dispose());
  const pwa = () => createPwa({inbox: gate.inbox});
  // The browser: the worker, and a fetch that goes to the gate's own routes or, for the rest, to the agent (which the gate starts).
  const handlers = {};
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, location: {origin: 'https://harness.example'}, Notification: {maxActions: 2},
    registration: {showNotification: async (title, options) => { state.shown.push({title, ...options}); }}, clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { state.opened.push(url); }}};
  const fetch = async (url, options = {}) => {
    const reply = (status, value) => ({ok: status < 300, status, json: async () => value});
    if (url === '/__harness/api/inbox') {
      const req = Object.assign(Readable.from(options.body ? [Buffer.from(options.body)] : []), {method: options.method ?? 'GET', headers: options.headers ?? {}}), out = {};
      await pwa().handle(req, {writeHead(status) { out.status = status; }, end(text) { out.body = text; }}, {me: ada, url: new URL(url, 'https://harness.example'), trusted: options.headers?.['x-harness'] === '1'});
      return reply(out.status, JSON.parse(out.body));
    }
    if (!state.running) { state.woken.push(url); state.running = true; }
    const out = bench(url, options.body ? JSON.parse(options.body) : undefined);
    return reply(out.status, out.value);
  };
  new Function('self', 'fetch', WORKER)(self, fetch);
  const settle = async (list) => { await Promise.allSettled(list); };
  return {state, data, ada, view, root, kept: async () => { await gate.idle(); return JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7']; },
    restart: async () => { await gate.idle(); gate.dispose(); gate = make(); },
    /** One tick of the gate at this time: what it tells is shown by the worker. @returns the notifications shown. */
    async tick(ms) {
      if (ms != null) state.clock = ms;
      const before = calls.length, from = state.shown.length;
      await gate.tick();
      for (const notice of pushed().slice(before)) { const list = []; handlers.push({data: {json: () => notice}, waitUntil: (promise) => list.push(promise)}); await settle(list); }
      return state.shown.slice(from);
    },
    async press(action, note) { const list = []; handlers.notificationclick({action, notification: {close() {}, data: note.data}, waitUntil: (promise) => list.push(promise)}); await settle(list); },
    told: () => pushed().map((notice) => notice.tag), gate: () => gate};
}



const T0 = Date.parse('2026-11-10T09:00:00Z');
// What the inbox still holds as unread (the minute each was told), and the number on the icon of the app.
const unread = (mine) => mine.gate().inbox.list(mine.ada).filter((entry) => !entry.read).map((entry) => entry.at);
const count = async (mine) => (await mine.gate().badge(mine.ada)).count;

test('Done on the first notice after the hour was told: the notice of that hour is read in the inbox too, nothing is left to count', async (t) => {
  const mine = await world(t, [once(T0)], T0 - HOUR), {state} = mine, id = 'aaaaaaaaaaaa';
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  assert.deepEqual(unread(mine), []);
  const until = T0 + 60_000 + LATER_MS, [second] = await mine.tick(until + 20_000);
  assert.deepEqual([unread(mine), await count(mine)], [[iso(until + 20_000)], 1]);
  // Done on the first notice, still shown on the other device: the reminder is done, and so is what the inbox says of it.
  state.clock = until + 60_000; await mine.press('done', note);
  assert.deepEqual([(await mine.kept()).acts.map((item) => item.act), unread(mine), await count(mine), state.woken], [['done'], [], 0, []]);
  assert.equal(second.data.tag, tagOf(id, until));
});

test('In an hour, then In an hour on the notice of that hour, then Done on the first notice: done once, the second hour is not told', async (t) => {
  const mine = await world(t, [once(T0)], T0 - HOUR), {state} = mine, id = 'aaaaaaaaaaaa';
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  const until = T0 + 60_000 + LATER_MS, [second] = await mine.tick(until + 20_000);
  state.clock = until + 60_000; await mine.press('later', second);
  assert.deepEqual((await mine.kept()).ahead.map((item) => item.id), [tagOf(id, until + 60_000 + LATER_MS)]);
  state.clock = until + 2 * 60_000; await mine.press('done', note);
  assert.deepEqual([(await mine.kept()).acts.map((item) => [item.act, item.from]), (await mine.kept()).ahead, unread(mine)], [[['done', tagOf(id, T0)]], [], []]);
  for (const ms of [until + 60_000 + LATER_MS + 20_000, until + 9 * HOUR]) assert.deepEqual(await mine.tick(ms), [], iso(ms));
  // The gate restarts, then the agent is back: done there, once.
  await mine.restart(); state.running = true;
  assert.deepEqual(await mine.tick(until + 10 * HOUR), []);
  assert.deepEqual([state.acts, remindersOf(mine.data), (await mine.kept())?.acts, state.woken, mine.told()], [[['reminder.done', null]], [], undefined, [], [tagOf(id, T0), tagOf(id, until)]]);
});

test('Done after In an hour, and the agent does not answer when it is back: the Done waits, and is handed over at the next reading', async (t) => {
  const mine = await world(t, [once(T0)], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  state.clock = T0 + 2 * 60_000; await mine.press('done', note);
  state.running = true; state.down = true;
  assert.deepEqual(await mine.tick(T0 + 2 * HOUR), []);
  assert.deepEqual([(await mine.kept()).acts.map((item) => item.act), state.acts], [['done'], []]);
  state.down = false;
  assert.deepEqual(await mine.tick(T0 + 2 * HOUR + 20_000), []);
  assert.deepEqual([state.acts, remindersOf(mine.data), mine.told()], [[['reminder.done', null]], [], [tagOf('aaaaaaaaaaaa', T0)]]);
});

test('every day: Done after In an hour on the notice of yesterday, once today was told: today stays due, and is not marked as done when the agent is back', async (t) => {
  const daily = {id: 'dddddddddddd', sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'day', zone: 'UTC', anchor: iso(T0)};
  const mine = await world(t, [daily], T0 - HOUR), {state} = mine, id = 'dddddddddddd';
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  assert.deepEqual((await mine.tick(T0 + 60_000 + LATER_MS + 20_000)).map((one) => one.data.tag), [tagOf(id, T0 + 60_000 + LATER_MS)]);
  assert.deepEqual((await mine.tick(T0 + DAY + 20_000)).map((one) => one.data.tag), [tagOf(id, T0 + DAY)]);
  // The notice of yesterday, still on the other device.
  state.clock = T0 + DAY + 60_000; await mine.press('done', note);
  assert.deepEqual(await mine.tick(T0 + DAY + 2 * HOUR), []);
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + DAY + 3 * HOUR), []);
  assert.deepEqual([state.acts, remindersOf(mine.data).map((item) => item.dueAt), mine.view().due.map((item) => item.toldAt), state.woken], [[], [iso(T0)], [iso(T0 + DAY)], []]);
  // The day after is told as usual.
  state.running = false;
  assert.deepEqual((await mine.tick(T0 + 2 * DAY + 20_000)).map((one) => one.data.tag), [tagOf(id, T0 + 2 * DAY)]);
});

test('every Tuesday, moved to Monday instead: In an hour then Done on Monday, the agent stopped: Tuesday is not told, the Tuesday after is', async (t) => {
  // Tuesday 10 at 09:00 is the anchor; the time of Tuesday 17 was moved to Monday 16.
  const moved = {id: 'eeeeeeeeeeee', sessionId: 's1', dueAt: iso(T0 + 6 * DAY), createdAt: iso(T0 - DAY), repeat: 'week', zone: 'UTC', anchor: iso(T0), skip: iso(T0 + 7 * DAY)};
  const mine = await world(t, [moved], T0 + 5 * DAY), {state} = mine, id = 'eeeeeeeeeeee', monday = T0 + 6 * DAY;
  await mine.tick(T0 + 5 * DAY); state.running = false;
  const [note] = await mine.tick(monday + 20_000);
  assert.equal(note.data.tag, tagOf(id, monday));
  state.clock = monday + 60_000; await mine.press('later', note);
  state.clock = monday + 2 * 60_000; await mine.press('done', note);
  for (const ms of [monday + 60_000 + LATER_MS + 20_000, T0 + 7 * DAY + 20_000, T0 + 8 * DAY]) assert.deepEqual(await mine.tick(ms), [], iso(ms));
  assert.deepEqual((await mine.tick(T0 + 14 * DAY + 20_000)).map((one) => one.data.tag), [tagOf(id, T0 + 14 * DAY)]);
  assert.deepEqual(state.woken, []);
});
