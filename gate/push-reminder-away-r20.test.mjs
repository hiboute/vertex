// Round 12 bug hunt: a reminder moved instead of one time of its series, told from the gate and handed over; quiet hours at hand-over.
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
const TUE = Date.parse('2026-11-10T09:00:00Z'), MON = TUE + 6 * DAY;
// Every Tuesday at 09:00 UTC since Tuesday 10. Moved to Monday 16, instead of Tuesday 17.
const moved = () => ({id: 'cccccccccccc', sessionId: 's1', dueAt: iso(MON), createdAt: iso(TUE - DAY), repeat: 'week', zone: 'UTC', anchor: iso(TUE), skip: iso(TUE + 7 * DAY)});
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

test('moved instead of one time, the agent stopped: the moved time is told, In an hour on it is told once, the replaced time is told by nobody, the next one is', async (t) => {
  const mine = await world(t, [moved()], MON - DAY), {state} = mine, id = 'cccccccccccc';
  await mine.tick(MON - DAY); state.running = false;
  const [note] = await mine.tick(MON + 20_000);
  assert.equal(note.data.tag, tagOf(id, MON));
  state.clock = MON + 60_000; await mine.press('later', note);
  const until = MON + 60_000 + LATER_MS;
  assert.deepEqual((await mine.tick(until + 20_000)).map((one) => one.data.tag), [tagOf(id, until)]);
  // Tuesday 17 at 09:00, the time it was moved away from: nothing, at its minute and through the day.
  for (const ms of [TUE + 7 * DAY + 20_000, TUE + 7 * DAY + HOUR, TUE + 7 * DAY + 12 * HOUR]) assert.deepEqual(await mine.tick(ms), [], iso(ms));
  // The agent runs on Wednesday: the In an hour is handed over and changes nothing (its hour was told), and nothing is told again.
  state.running = true;
  assert.deepEqual(await mine.tick(TUE + 8 * DAY), []);
  assert.deepEqual([state.acts, mine.view().due.map((item) => item.toldAt), (await mine.kept()).acts], [[], [iso(MON)], undefined]);
  // Stopped again: Tuesday 24 is told from the gate, once, and the agent back says nothing more.
  state.running = false;
  assert.deepEqual((await mine.tick(TUE + 14 * DAY + 20_000)).map((one) => one.data.tag), [tagOf(id, TUE + 14 * DAY)]);
  state.running = true;
  assert.deepEqual(await mine.tick(TUE + 14 * DAY + 40_000), []);
  assert.deepEqual(mine.told(), [tagOf(id, MON), tagOf(id, until), tagOf(id, TUE + 14 * DAY)]);
});

test('moved instead of one time, In an hour taken while stopped, the agent back after that hour and after the replaced time: told once, and Done on it goes to the time after the replaced one', async (t) => {
  const mine = await world(t, [moved()], MON - DAY), {state} = mine, id = 'cccccccccccc';
  await mine.tick(MON - DAY); state.running = false;
  const [note] = await mine.tick(MON + 20_000);
  state.clock = MON + 60_000; await mine.press('later', note);
  const until = MON + 60_000 + LATER_MS;
  // The gate is away too, until Tuesday 17 at noon. The agent is started first.
  await mine.restart();
  state.running = true;
  const told = await mine.tick(TUE + 7 * DAY + 3 * HOUR);
  assert.deepEqual(told.map((one) => one.data.tag), [tagOf(id, until)]);
  assert.deepEqual(await mine.tick(TUE + 7 * DAY + 3 * HOUR + 20_000), []);
  await mine.press('done', told[0]);
  assert.deepEqual([state.acts, remindersOf(mine.data).map((item) => [item.dueAt, item.skip])], [[['reminder.done', null]], [[iso(TUE + 14 * DAY), undefined]]]);
  assert.deepEqual(await mine.tick(TUE + 7 * DAY + 4 * HOUR), []);
});

test('handed over after its hour while she asked for quiet: nothing sounds, it is in her notifications, and it is not told again when the quiet ends', async (t) => {
  const T0 = Date.parse('2026-11-10T09:00:00Z'), mine = await world(t, [once(T0)], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  const until = T0 + 60_000 + LATER_MS;
  await mine.restart();
  // Quiet for an hour, asked a minute before the hour of the reminder. The agent is back just after that hour.
  state.clock = until - 60_000; await mine.gate().inbox.setQuiet(mine.ada, 1);
  state.running = true;
  assert.deepEqual((await mine.tick(until + 5_000)).map((one) => one.data.tag), []);
  assert.deepEqual((await mine.gate().inbox.list(mine.ada)).filter((item) => item.kind === 'reminder').map((item) => [item.at, item.read]), [[iso(until + 5_000), false], [iso(T0 + 20_000), true]]);
  assert.deepEqual(await mine.tick(until + 25_000), []);
  // The quiet ends: one summary, and the reminder itself is not told a second time.
  const after = await mine.tick(until + HOUR + 60_000);
  assert.deepEqual(after.map((one) => one.data?.tag).filter((tag) => String(tag).startsWith('reminder:')), []);
  assert.equal(after.length, 1);
  assert.deepEqual(await mine.tick(until + HOUR + 80_000), []);
});
