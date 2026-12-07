// Round 13: the agent stopped, Done pressed on a second device after In an hour was pressed on the first: Done wins.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {createECDH, randomBytes} from 'node:crypto';
import {WORKER, createPushGate, decrypt} from './push.mjs';
import {createPwa} from './pwa.mjs';
import {ACTS_MAX, ACT_DAYS, LATER_MS, createRemindersKept} from './reminders-kept.mjs';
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
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-away-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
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

test('In an hour on the phone, then Done on the same notice on another device: the reminder is done, nothing is told an hour later, and the agent is not started', async (t) => {
  const mine = await world(t, [once(T0)], T0 - HOUR), {state} = mine, id = 'aaaaaaaaaaaa';
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  assert.equal(note.data.tag, tagOf(id, T0));
  state.clock = T0 + 60_000; await mine.press('later', note);
  assert.deepEqual((await mine.kept()).acts.map((item) => item.act), ['later']);
  // The second device still shows the notice: Done.
  state.clock = T0 + 5 * 60_000; await mine.press('done', note);
  const kept = await mine.kept();
  assert.deepEqual([kept.acts.map((item) => [item.act, item.tag, item.from, item.until]), kept.ahead, state.woken], [[['done', tagOf(id, T0), tagOf(id, T0), undefined]], [], []]);
  // An hour later and through the day: nothing is told.
  for (const ms of [T0 + 60_000 + LATER_MS + 20_000, T0 + 3 * HOUR, T0 + 20 * HOUR]) assert.deepEqual(await mine.tick(ms), [], iso(ms));
  // In an hour after Done (the first device, pressed again): still nothing.
  await mine.press('later', note);
  assert.deepEqual([(await mine.kept()).acts.map((item) => item.act), (await mine.kept()).ahead, await mine.tick(T0 + 22 * HOUR)], [['done'], [], []]);
  // The agent is back: the reminder is done there, once, and nothing is told.
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 23 * HOUR), []);
  assert.deepEqual([state.acts, remindersOf(mine.data), (await mine.kept())?.acts, state.woken], [[['reminder.done', null]], [], undefined, []]);
  assert.deepEqual(mine.told(), [tagOf(id, T0)]);
});

test('In an hour, its hour told from the gate, then Done on the first notice: done; In an hour on the notice of that hour changes nothing', async (t) => {
  const mine = await world(t, [once(T0)], T0 - HOUR), {state} = mine, id = 'aaaaaaaaaaaa';
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  const until = T0 + 60_000 + LATER_MS, [second] = await mine.tick(until + 20_000);
  assert.equal(second.data.tag, tagOf(id, until));
  // Done on the first notice, still shown on the other device.
  state.clock = until + 60_000; await mine.press('done', note);
  // In an hour on the notice of the hour: the reminder is done, nothing is told an hour after that.
  state.clock = until + 2 * 60_000; await mine.press('later', second);
  assert.deepEqual([(await mine.kept()).acts.map((item) => item.act), (await mine.kept()).ahead, state.woken], [['done'], [], []]);
  for (const ms of [until + 2 * 60_000 + LATER_MS + 20_000, until + 5 * HOUR]) assert.deepEqual(await mine.tick(ms), [], iso(ms));
  state.running = true;
  assert.deepEqual(await mine.tick(until + 6 * HOUR), []);
  assert.deepEqual([state.acts, remindersOf(mine.data), mine.told()], [[['reminder.done', null]], [], [tagOf(id, T0), tagOf(id, until)]]);
});

test('every Tuesday: In an hour then Done from another device, the agent stopped: this time is done, the next Tuesday is told', async (t) => {
  const weekly = {id: 'cccccccccccc', sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'week', zone: 'UTC', anchor: iso(T0)};
  const mine = await world(t, [weekly], T0 - HOUR), {state} = mine, id = 'cccccccccccc';
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  state.clock = T0 + 2 * 60_000; await mine.press('done', note);
  assert.deepEqual(await mine.tick(T0 + 60_000 + LATER_MS + 20_000), []);
  assert.deepEqual((await mine.tick(T0 + 7 * DAY + 20_000)).map((one) => one.data.tag), [tagOf(id, T0 + 7 * DAY)]);
  assert.deepEqual(state.woken, []);
});

test('what stays as it was: Done then In an hour, In an hour twice, Done twice', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-kept-r21-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = T0 + 60_000;
  const kept = createRemindersKept({storagePath: join(root, 'reminders-ahead.json'), now: () => clock}), tag = tagOf('aaaaaaaaaaaa', T0);
  const feed = {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Fix the build'}], ahead: []};
  kept.keep('7', 'ada', feed);
  assert.deepEqual(kept.act('7', 'ada', {act: 'done', tag}), {act: 'done', tag});
  assert.deepEqual(kept.act('7', 'ada', {act: 'later', tag}), {act: 'done', tag});
  assert.deepEqual([kept.acts('7').map((item) => item.act), kept.list('7')], [['done'], []]);
  kept.keep('8', 'bob', feed);
  const first = kept.act('8', 'bob', {act: 'later', tag});
  clock += 10 * 60_000;
  assert.deepEqual(kept.act('8', 'bob', {act: 'later', tag}), first);
  assert.deepEqual(kept.list('8').map((item) => item.dueAt), [first.until]);
  assert.deepEqual(kept.act('8', 'bob', {act: 'done', tag}), {act: 'done', tag});
  assert.deepEqual(kept.act('8', 'bob', {act: 'done', tag}), {act: 'done', tag});
  assert.deepEqual([kept.acts('8').map((item) => [item.act, item.until]), kept.list('8')], [[['done', undefined]], []]);
  await kept.idle();
});
