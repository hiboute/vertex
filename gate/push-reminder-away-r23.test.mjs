// Round 14: Done or In an hour on an old notice of a reminder that is due again at a newer time, the agent stopped.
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
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-away23-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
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

const T0 = Date.parse('2026-11-10T09:00:00Z'), ID = 'dddddddddddd';
const daily = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'day', zone: 'UTC', anchor: iso(T0)});

test('every day, yesterday and today told from the gate: Done on the notice of yesterday opens the app on the chat, starts nothing before that and does nothing to today', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [old] = await mine.tick(T0 + 20_000), [today] = await mine.tick(T0 + DAY + 20_000);
  assert.deepEqual([old.data.tag, today.data.tag], [tagOf(ID, T0), tagOf(ID, T0 + DAY)]);
  const before = JSON.stringify(await mine.kept());
  state.clock = T0 + DAY + 60_000; await mine.press('done', old);
  // The app is opened on the chat of the reminder. The worker asked nothing of the agent: only the opened app starts it.
  assert.deepEqual([state.opened, state.woken, state.acts], [['/#vx-open=s1'], [], []]);
  assert.equal(JSON.stringify(await mine.kept()), before);
  // In an hour on it: the same.
  await mine.press('later', old);
  assert.deepEqual([state.opened.length, state.woken, state.acts, JSON.stringify(await mine.kept())], [2, [], [], before]);
  // Done on the notice of today is taken as before.
  await mine.press('done', today);
  assert.deepEqual([state.opened.length, (await mine.kept()).acts.map((item) => [item.act, item.tag]), state.woken], [2, [['done', tagOf(ID, T0 + DAY)]], []]);
  state.running = true;
  await mine.tick(T0 + DAY + HOUR);
  assert.deepEqual([state.acts, remindersOf(mine.data).map((item) => item.dueAt)], [[['reminder.done', null]], [iso(T0 + 2 * DAY)]]);
});

test('every day, In an hour on yesterday, today told: Done on the notice of yesterday, or on the notice of its hour, opens the app and is not kept as a Done', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [old] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', old);
  const [hour] = await mine.tick(T0 + 60_000 + LATER_MS + 20_000);
  await mine.tick(T0 + DAY + 20_000);
  state.clock = T0 + DAY + 60_000; await mine.press('done', old);
  assert.deepEqual([state.opened, (await mine.kept()).acts.map((item) => item.act), state.woken], [['/#vx-open=s1'], ['later'], []]);
  await mine.press('done', hour);
  assert.deepEqual([state.opened.length, (await mine.kept()).acts.map((item) => item.act), state.woken], [2, ['later'], []]);
  // The agent is back: today is still due there, nothing was marked as done.
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + DAY + 3 * HOUR), []);
  assert.deepEqual([state.acts, mine.view().due.map((item) => item.toldAt)], [[], [iso(T0 + DAY)]]);
});

test('left due while the agent ran (the feed named today), then the agent stopped: Done on the notice of yesterday opens the app without asking the agent', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  const [old] = await mine.tick(T0 + 20_000), [today] = await mine.tick(T0 + DAY + 20_000);
  assert.deepEqual([old.data.tag, today.data.tag], [tagOf(ID, T0), tagOf(ID, T0 + DAY)]);
  state.running = false; state.clock = T0 + DAY + 60_000;
  await mine.press('done', old);
  assert.deepEqual([state.opened, state.woken, state.acts], [['/#vx-open=s1'], [], []]);
});

test('not an old notice: Done on the first notice after the hour of In an hour was told is still taken, and the agent running is asked as before', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  await mine.tick(T0 + 60_000 + LATER_MS + 20_000);
  state.clock = T0 + 60_000 + LATER_MS + 60_000; await mine.press('done', note);
  assert.deepEqual([state.opened, (await mine.kept()).acts.map((item) => item.act), state.woken], [[], ['done'], []]);
  // The agent runs, today is told by its feed: the old notice goes to the agent, which says it is due at another time.
  state.running = true;
  await mine.tick(T0 + 2 * HOUR);
  const [today] = await mine.tick(T0 + DAY + 20_000);
  assert.equal(today.data.tag, tagOf(ID, T0 + DAY));
  state.clock = T0 + DAY + 60_000; await mine.press('done', note);
  assert.deepEqual([state.opened, state.acts.at(-1), mine.view().due.length], [['/#vx-open=s1'], ['reminder.done', null], 1]);
});
