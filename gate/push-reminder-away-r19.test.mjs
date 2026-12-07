// Round 12: an In an hour taken by the gate while the agent was stopped, and the agent back at (or after) its hour.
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

const DAY = 86_400_000, HOUR = 3_600_000, T0 = Date.parse('2026-11-10T09:00:00Z'), iso = (ms) => new Date(ms).toISOString();
const tagOf = (id, ms) => `reminder:${id}:${Math.floor(ms / 60_000).toString(36)}`;
const once = () => ({id: 'aaaaaaaaaaaa', sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), note: 'Ask about the quote'});
const daily = () => ({id: 'bbbbbbbbbbbb', sessionId: 's2', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'day', zone: 'UTC', anchor: iso(T0)});

/**
 * One person: their workbench in small (the store, the lists and the act of workbench/reminders.js), the gate
 * with its push, the inbox route, and a browser with the worker. `running` says whether their agent runs:
 * every request that reaches the workbench while it does not is one that would have started it (`woken`).
 */
async function world(t, reminders) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-away-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  const data = {reminders}, rows = [{id: 's1', title: 'Fix the build'}, {id: 's2', title: 'Stand-up'}], ada = {id: 7, login: 'ada'};
  const state = {clock: T0 - HOUR, running: true, woken: [], acts: [], opened: [], shown: [], down: false};
  const view = () => remindersView({rows, reminders: remindersOf(data), now: state.clock});
  // The workbench, as its routes answer.
  const bench = (path, body) => {
    if (state.down) return {status: 503, value: null};
    if (path === '/api/workbench/reminders') return {status: 200, value: view()};
    if (path === '/api/workbench/feed') return {status: 200, value: {pending: [], running: [], runs: [], reminders: dueNotices(view()), ahead: aheadNotices(view(), remindersOf(data)), at: iso(state.clock)}};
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

test('the agent comes back in the seconds between the hour and the gate\'s next tick: the reminder is told at that tick, once, and its buttons work', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  const pressed = T0 + 60_000, until = pressed + LATER_MS;
  state.clock = pressed; await mine.press('later', note);
  // A tick ten seconds before the hour: nothing yet. She opens the app five seconds after the hour, before the next tick.
  assert.deepEqual(await mine.tick(until - 10_000), []);
  state.clock = until + 5_000; state.running = true;
  const told = await mine.tick(until + 10_000);
  assert.deepEqual(told.map((one) => [one.title, one.data.tag]), [['Reminder: Fix the build', tagOf('aaaaaaaaaaaa', until)]]);
  // Nothing was asked of the agent (the hour has passed: the reminder is due there, at its first time), and nothing waits.
  assert.deepEqual([state.acts, mine.view().due.length, (await mine.kept()).acts, (await mine.kept()).ahead], [[], 1, undefined, []]);
  // Not told again: at the next ticks, after a restart of the gate, after the agent stopped and came back.
  assert.deepEqual(await mine.tick(until + 30_000), []);
  await mine.restart();
  assert.deepEqual(await mine.tick(until + 50_000), []);
  state.running = false;
  assert.deepEqual(await mine.tick(until + 70_000), []);
  state.running = true;
  assert.deepEqual(await mine.tick(until + 90_000), []);
  assert.deepEqual(mine.told(), [note.data.tag, tagOf('aaaaaaaaaaaa', until)]);
  // Done on that notification ends the reminder: the gate says by which time the agent knows it.
  await mine.press('done', told[0]);
  assert.deepEqual([state.acts, remindersOf(mine.data)], [[['reminder.done', null]], []]);
});

test('handed over long after its hour (the gate was away too): told at once, not dropped; a second In an hour on it is taken', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  const pressed = T0 + 60_000, until = pressed + LATER_MS;
  state.clock = pressed; await mine.press('later', note);
  // No tick of the gate for three hours (it was down). The agent is started first, then the gate ticks.
  await mine.restart();
  state.running = true;
  const told = await mine.tick(until + 3 * HOUR);
  assert.deepEqual(told.map((one) => one.data.tag), [tagOf('aaaaaaaaaaaa', until)]);
  assert.deepEqual(await mine.tick(until + 3 * HOUR + 20_000), []);
  // In an hour on it, the agent running: the agent moves it, and it is told once more at that hour.
  state.clock = until + 3 * HOUR + 30_000; await mine.press('later', told[0]);
  assert.deepEqual([state.acts, mine.view().due.length], [[['reminder.later', 'hour']], 0]);
  const last = await mine.tick(until + 4 * HOUR + 60_000);
  assert.deepEqual(last.map((one) => one.data.tag), [tagOf('aaaaaaaaaaaa', until + 3 * HOUR + 30_000 + LATER_MS)]);
});

test('not told at once when there is nothing to tell: the hour was already told, the reminder was ended in a page, or the next time of a series came first', async (t) => {
  // Already told by the gate at its hour: the agent back later hears nothing more (as before).
  const first = await world(t, [once()]);
  await first.tick(T0 - HOUR); first.state.running = false;
  const [note] = await first.tick(T0 + 20_000);
  first.state.clock = T0 + 60_000; await first.press('later', note);
  assert.equal((await first.tick(T0 + 60_000 + LATER_MS + 20_000)).length, 1);
  first.state.running = true;
  assert.deepEqual(await first.tick(T0 + 3 * HOUR), []);
  // Ended in a page while the act waited (the agent ran for her other device, the gate did not tick): nothing is told.
  const second = await world(t, [once()]);
  await second.tick(T0 - HOUR); second.state.running = false;
  const [other] = await second.tick(T0 + 20_000);
  second.state.clock = T0 + 60_000; await second.press('later', other);
  changeReminders(second.data, {action: 'reminder.done', id: 'aaaaaaaaaaaa'}, {known: new Set(['s1', 's2']), now: () => second.state.clock});
  second.state.running = true;
  assert.deepEqual(await second.tick(T0 + 60_000 + LATER_MS + 5_000), []);
  assert.equal((await second.kept())?.acts, undefined);
  // A daily one, In an hour pressed 23 hours and a half after its time: the next time of the series comes first and tells by itself.
  const third = await world(t, [daily()]);
  await third.tick(T0 - HOUR); third.state.running = false;
  const [day] = await third.tick(T0 + 20_000);
  third.state.clock = T0 + DAY - 30 * 60_000; await third.press('later', day);
  third.state.running = true;
  const told = await third.tick(T0 + DAY + 45 * 60_000);
  assert.deepEqual(told.map((one) => one.data.tag), [tagOf('bbbbbbbbbbbb', T0 + DAY)]);
});

test('an hour that could not be told now is kept and told at the next tick; one too old to be news is dropped', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-kept-r19-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = T0 + 30_000;
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock}), tag = tagOf('aaaaaaaaaaaa', T0);
  kept.keep('7', 'ada', {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Fix the build'}], ahead: []});
  const {until} = kept.act('7', 'ada', {act: 'later', tag}), later = tagOf('aaaaaaaaaaaa', Date.parse(until));
  const asked = [], ask = async (path, body) => { asked.push(body?.action ?? path); return {status: 200, value: {due: [{id: 'aaaaaaaaaaaa', dueAt: iso(T0)}]}}; };
  clock = Date.parse(until) + 5_000;
  // The telling fails: the act waits, nothing counts as told.
  const said = [];
  assert.equal(await kept.deliver('7', ask, {announce: async () => { throw new Error('no network'); }}), 0);
  assert.deepEqual([kept.acts('7').length, kept.told('7', later), kept.list('7').map((item) => item.id)], [1, false, [later]]);
  // Without a way to tell (an older caller), as before: dropped. Here it is told, once, and remembered with the tag the agent knows.
  assert.equal(await kept.deliver('7', ask, {announce: async (notices) => { said.push(...notices); }}), 0);
  assert.deepEqual(said, [{kind: 'reminder', title: 'Reminder: Fix the build', body: 'You asked to be reminded of this chat.', tag: later, sessionId: 's1'}]);
  assert.deepEqual([kept.acts('7'), kept.told('7', later), kept.of('7', later), kept.list('7')], [[], true, tag, []]);
  assert.equal(await kept.deliver('7', ask, {announce: async (notices) => { said.push(...notices); }}), 0);
  assert.equal(said.length, 1);
  assert.deepEqual(asked.filter((one) => one !== '/api/workbench/reminders'), [], 'nothing was asked of the agent but its list');
  // Too old to be news (here: more than an hour after its hour): dropped without a word, as a reminder due that long is.
  const short = createRemindersKept({storagePath: join(root, 'short.json'), now: () => clock, maxLateMs: HOUR});
  clock = T0 + 30_000;
  short.keep('7', 'ada', {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Fix the build'}], ahead: []});
  const old = Date.parse(short.act('7', 'ada', {act: 'later', tag}).until);
  clock = old + 2 * HOUR;
  assert.equal(await short.deliver('7', ask, {announce: async (notices) => { said.push(...notices); }}), 0);
  assert.deepEqual([said.length, short.acts('7'), short.list('7')], [1, [], []]);
  await short.idle();
  await kept.idle();
});
