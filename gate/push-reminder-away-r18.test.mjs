// Round 11 bug hunt: Done and In an hour on a reminder's notification while the agent is stopped (gate/reminders-kept.mjs), the cases the first tests left.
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

test('In an hour while stopped, told at its hour, then the agent runs again: Done on that second notification still ends the reminder', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  const [again] = await mine.tick(T0 + 60_000 + LATER_MS + 20_000);
  // She opens the app two hours later: the reminder is due on Today. Then she presses Done on the notification of 10:01.
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 3 * HOUR), []);
  await mine.press('done', again);
  assert.deepEqual([state.acts, mine.data.reminders, state.opened], [[['reminder.done', null]], undefined, []]);
});

test('In an hour while stopped, told at its hour, the agent away for longer than the inbox keeps: not told a third time', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  assert.equal((await mine.tick(T0 + 60_000 + LATER_MS + 20_000)).length, 1);
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 16 * DAY), []);
  assert.deepEqual(await mine.tick(T0 + 16 * DAY + 20_000), []);
});

test('In an hour while stopped, told at its hour, the agent ran and stopped again: Done on that second notification is taken by the gate and reaches the agent', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  const [again] = await mine.tick(T0 + 60_000 + LATER_MS + 20_000);
  state.running = true; await mine.tick(T0 + 3 * HOUR); state.running = false;
  state.clock = T0 + 4 * HOUR; await mine.press('done', again);
  assert.deepEqual([state.woken, (await mine.kept()).acts.map((item) => [item.act, item.tag, item.from])], [[], [['done', again.data.tag, note.data.tag]]]);
  // The first notification, still on another device: dealt with already.
  await mine.press('later', note);
  assert.deepEqual([state.woken, (await mine.kept()).acts.length, (await mine.kept()).ahead], [[], 1, []]);
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 5 * HOUR), []);
  assert.deepEqual([state.acts, mine.data.reminders], [[['reminder.done', null]], undefined]);
});

test('an In an hour the agent did not take (the reminder was ended in a page first) is not told an hour later from the gate', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-acts-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = T0;
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock}), tag = tagOf('abc', T0), feed = {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Budget', dueAt: iso(T0)}]};
  kept.keep('7', 'ada', feed);
  assert.ok(kept.act('7', 'ada', {act: 'later', tag}));
  assert.equal(kept.list('7').length, 1);
  // Her agent runs again and no longer has that reminder due: the act is over, and so is the time kept for it.
  assert.equal(await kept.deliver('7', async (path, body) => ({status: 200, value: body ? {} : {due: []}})), 0);
  assert.deepEqual([kept.acts('7'), kept.list('7')], [[], []]);
  // Taken by the agent: the time stays kept, to be told from here if the agent stops before it.
  kept.keep('7', 'ada', feed);
  assert.ok(kept.act('7', 'ada', {act: 'later', tag}));
  assert.equal(await kept.deliver('7', async (path, body) => ({status: 200, value: body ? {} : {due: [{id: 'abc', dueAt: iso(T0)}]}})), 1);
  assert.deepEqual([kept.acts('7'), kept.list('7').map((item) => item.dueAt)], [[], [iso(T0 + LATER_MS)]]);
  // Refused by the agent (the chat went meanwhile): nothing is told later.
  kept.keep('7', 'ada', feed);
  clock += 60_000;
  assert.ok(kept.act('7', 'ada', {act: 'later', tag}));
  assert.equal(await kept.deliver('7', async (path, body) => (body ? {status: 404, value: {error: 'That reminder is no longer there.'}} : {status: 200, value: {due: [{id: 'abc', dueAt: iso(T0)}]}})), 0);
  assert.deepEqual([kept.acts('7'), kept.list('7')], [[], []]);
  await kept.idle();
});

test('the inbox route with a body that is not a reminder act, or the tag of another person: nothing is kept, and the other inbox actions answer as before', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  const pwa = createPwa({inbox: mine.gate().inbox}), before = JSON.stringify(await mine.kept());
  const ask = async (text, {me = mine.ada, method = 'POST'} = {}) => { const out = {}; await pwa.handle(Object.assign(Readable.from(text == null ? [] : [Buffer.from(text)]), {method, headers: {}}), {writeHead(status) { out.status = status; }, end(body) { try { out.json = JSON.parse(body); } catch { out.json = null; } }}, {me, url: new URL('/__harness/api/inbox', 'https://harness.example'), trusted: true}); return out; };
  for (const body of [{action: 'reminder'}, {action: 'reminder', act: 'done'}, {action: 'reminder', act: 'done', tag: null}, {action: 'reminder', act: 'done', tag: [note.data.tag]}, {action: 'reminder', act: 'done', tag: {tag: note.data.tag}}, {action: 'reminder', act: ['done'], tag: note.data.tag},
    {action: 'reminder', act: 'DONE', tag: note.data.tag}, {action: 'reminder', act: 'done', tag: `${note.data.tag} `}, {action: 'reminder', act: 'done', tag: 'x'.repeat(5000)}, {action: 'reminder', act: 'done', tag: '__proto__'}, {action: 'reminder', act: 'done', tag: 7}])
    assert.deepEqual(await ask(JSON.stringify(body)), {status: 200, json: {kept: false}}, JSON.stringify(body).slice(0, 80));
  // Not JSON at all: refused, and nothing is thrown.
  assert.notEqual((await ask('{"action":"reminder",')).status, 200);
  // Another person, signed in, with the tag of her notice: not theirs to answer, and no record is made for them.
  for (const me of [{id: 8, login: 'grace'}, {login: 'ada2'}, {id: '__proto__', login: 'constructor'}]) assert.deepEqual(await ask(JSON.stringify({action: 'reminder', act: 'done', tag: note.data.tag}), {me}), {status: 200, json: {kept: false}});
  await mine.gate().idle();
  assert.equal(JSON.stringify(await mine.kept()), before);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(mine.root, 'reminders-ahead.json'), 'utf8')).people), ['7']);
  assert.deepEqual(state.woken, []);
  // The other actions of the route are as they were, and hers is taken.
  assert.equal((await ask(JSON.stringify({action: 'nothing'}))).status, 400);
  assert.equal((await ask(null, {method: 'GET'})).status, 200);
  assert.deepEqual(await ask(JSON.stringify({action: 'reminder', act: 'done', tag: note.data.tag})), {status: 200, json: {kept: true}});
});

test('what the file holds of a reminder acted on while away: tags, the chat and its title, times. Never the note', async (t) => {
  const mine = await world(t, [once(), {...daily(), note: 'Daily secret words'}]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const notes = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000;
  for (const note of notes) await mine.press('later', note);
  await mine.tick(T0 + 60_000 + LATER_MS + 20_000);
  const text = JSON.stringify(await mine.kept());
  assert.doesNotMatch(text, /Ask about the quote|Daily secret words|message|note/);
  const kept = await mine.kept();
  assert.deepEqual([...new Set([...kept.acts, ...kept.due, ...kept.told, ...kept.ahead].flatMap((item) => Object.keys(item)))].sort(), ['act', 'alone', 'anchor', 'at', 'dueAt', 'from', 'id', 'of', 'repeat', 'sessionId', 'tag', 'title', 'until', 'zone']);
});
