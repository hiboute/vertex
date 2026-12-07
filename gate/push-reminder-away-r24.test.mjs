// Round 14 hunt: Done or In an hour on a notice that is not an old one is never answered as old (`stale`), agent stopped.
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
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-away24-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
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

const T0 = Date.parse('2026-11-10T09:00:00Z'), ID = 'dddddddddddd', MIN = 60_000;
const daily = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'day', zone: 'UTC', anchor: iso(T0)});
const single = () => ({id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY)});

test('told once, In an hour taken by the gate, the gate restarted before and after its hour: Done on the first notice or on the notice of the hour is taken, never answered as an old notice', async (t) => {
  for (const which of ['first', 'hour']) {
    const mine = await world(t, [single()], T0 - HOUR), {state} = mine;
    await mine.tick(T0 - HOUR); state.running = false;
    const [first] = await mine.tick(T0 + 20_000);
    state.clock = T0 + MIN; await mine.press('later', first);
    await mine.restart();
    const [hour] = await mine.tick(T0 + MIN + LATER_MS + 20_000);
    assert.equal(hour.data.tag, tagOf(ID, T0 + MIN + LATER_MS));
    await mine.restart();
    state.clock = T0 + MIN + LATER_MS + MIN; await mine.press('done', which === 'first' ? first : hour);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']], which);
    // Nothing more is told from here, and the agent that is back ends the reminder.
    assert.deepEqual(await mine.tick(T0 + 5 * HOUR), [], which);
    state.running = true;
    await mine.tick(T0 + 6 * HOUR);
    assert.deepEqual([state.acts, remindersOf(mine.data)], [[['reminder.done', null]], []], which);
  }
});

test('told once, In an hour pressed twice (on the first notice, then on the notice of its hour), the gate restarted between: Done on any of the three notices is taken', async (t) => {
  for (const which of [0, 1, 2]) {
    const mine = await world(t, [single()], T0 - HOUR), {state} = mine;
    await mine.tick(T0 - HOUR); state.running = false;
    const notes = await mine.tick(T0 + 20_000);
    state.clock = T0 + MIN; await mine.press('later', notes[0]);
    notes.push(...await mine.tick(T0 + MIN + LATER_MS + 20_000));
    await mine.restart();
    state.clock = T0 + 2 * MIN + LATER_MS; await mine.press('later', notes[1]);
    notes.push(...await mine.tick(T0 + 2 * MIN + 2 * LATER_MS + 20_000));
    assert.equal(notes.length, 3);
    await mine.restart();
    state.clock = T0 + 3 * MIN + 2 * LATER_MS; await mine.press('done', notes[which]);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']], String(which));
    state.running = true;
    await mine.tick(T0 + 6 * HOUR);
    assert.deepEqual([state.acts, remindersOf(mine.data)], [[['reminder.done', null]], []], String(which));
  }
});

test('every week, one time moved to the day before instead (skip): the moved time told from the gate is not an old notice once the time it stands for has passed, Done on it is taken', async (t) => {
  // Every Tuesday 09:00 UTC. On the Sunday before, the time of Tuesday 17 is moved to Monday 16, instead of it.
  const weekly = {id: ID, sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'week', zone: 'UTC', anchor: iso(T0)};
  const mine = await world(t, [weekly], T0 + HOUR), {state, data} = mine, known = new Set(['s1', 's2']);
  changeReminders(data, {action: 'reminder.done', id: ID}, {known, now: () => T0 + HOUR});
  const sunday = T0 + 5 * DAY, monday = T0 + 6 * DAY, tuesday = T0 + 7 * DAY;
  changeReminders(data, {action: 'reminder.move', id: ID, day: '2026-11-16', zone: 'UTC'}, {known, now: () => sunday});
  assert.deepEqual([remindersOf(data)[0].dueAt, remindersOf(data)[0].skip], [iso(monday), iso(tuesday)]);
  await mine.tick(sunday); state.running = false;
  const [note] = await mine.tick(monday + 20_000);
  assert.equal(note.data.tag, tagOf(ID, monday));
  // Tuesday is not told. On Wednesday, Done on the notice of Monday.
  assert.deepEqual(await mine.tick(tuesday + 20_000), []);
  state.clock = tuesday + DAY; await mine.press('done', note);
  assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']]);
  state.running = true;
  await mine.tick(tuesday + DAY + HOUR);
  assert.deepEqual([state.acts, remindersOf(data).map((item) => item.dueAt)], [[['reminder.done', null]], [iso(tuesday + 7 * DAY)]]);
});

test('every day, In an hour taken by the gate and handed to the agent before its hour, the agent stopped again: Done on the notice of that hour is taken, and so is Done on the first notice', async (t) => {
  for (const order of ['first', 'hour', 'both']) {
    const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
    await mine.tick(T0 - HOUR); state.running = false;
    const [first] = await mine.tick(T0 + 20_000);
    state.clock = T0 + MIN; await mine.press('later', first);
    // The agent is back ten minutes later: the In an hour is handed over. Then it stops.
    state.running = true; await mine.tick(T0 + 10 * MIN);
    assert.deepEqual([state.acts, remindersOf(mine.data)[0].dueAt], [[['reminder.later', 'at']], iso(T0 + MIN + LATER_MS)]);
    // What the gate remembers of it: the tag of that hour and the tag of the first notice, nothing else.
    assert.deepEqual((await mine.kept()).handed.map((item) => [item.tag, item.of]), [[tagOf(ID, T0 + MIN + LATER_MS), first.data.tag]]);
    state.running = false;
    const [hour] = await mine.tick(T0 + MIN + LATER_MS + 20_000);
    assert.equal(hour.data.tag, tagOf(ID, T0 + MIN + LATER_MS));
    state.clock = T0 + 2 * MIN + LATER_MS;
    if (order !== 'hour') await mine.press('done', first);
    if (order !== 'first') await mine.press('done', hour);
    if (order === 'both') await mine.press('done', first);
    // Nothing opens, no agent is started, and one Done waits for the agent, of the time it knows the reminder at.
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => [item.act, item.from])], [[], [], [['done', hour.data.tag]]], order);
    // In an hour after that Done changes nothing.
    await mine.press('later', first);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']], order);
    state.running = true;
    await mine.tick(T0 + 3 * HOUR);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data).map((item) => item.dueAt), (await mine.kept()).acts ?? []], [['reminder.done', null], [iso(T0 + DAY)], []], order);
  }
});

test('told once, In an hour handed to the agent, its hour told from the gate: Done on the first notice ends it and reads the notice of that hour; In an hour on the first notice is told an hour later, and Done on any of the three then ends it', async (t) => {
  {
    const mine = await world(t, [single()], T0 - HOUR), {state} = mine;
    await mine.tick(T0 - HOUR); state.running = false;
    const [first] = await mine.tick(T0 + 20_000);
    state.clock = T0 + MIN; await mine.press('later', first);
    state.running = true; await mine.tick(T0 + 10 * MIN); state.running = false;
    const [hour] = await mine.tick(T0 + MIN + LATER_MS + 20_000);
    // The notices of the reminder that are not read, by the time each was told.
    const unread = () => mine.gate().inbox.list(mine.ada).filter((item) => item.kind === 'reminder' && !item.read).map((item) => item.at);
    assert.ok(unread().includes(iso(T0 + MIN + LATER_MS + 20_000)), JSON.stringify(mine.gate().inbox.list(mine.ada)));
    state.clock = T0 + 2 * MIN + LATER_MS;
    await mine.press('done', first);
    assert.deepEqual([state.opened, state.woken, unread()], [[], [], []]);
    // The gate restarted: what it remembered is on the volume.
    await mine.restart();
    await mine.press('done', hour);
    assert.deepEqual([state.opened, state.woken], [[], []]);
    state.running = true; await mine.tick(T0 + 3 * HOUR);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data)], [['reminder.done', null], []]);
  }
  {
    const mine = await world(t, [single()], T0 - HOUR), {state} = mine;
    await mine.tick(T0 - HOUR); state.running = false;
    const [first] = await mine.tick(T0 + 20_000);
    state.clock = T0 + MIN; await mine.press('later', first);
    state.running = true; await mine.tick(T0 + 10 * MIN); state.running = false;
    const [hour] = await mine.tick(T0 + MIN + LATER_MS + 20_000);
    state.clock = T0 + 2 * MIN + LATER_MS;
    await mine.press('later', first);
    const [again] = await mine.tick(T0 + 2 * MIN + 2 * LATER_MS + 20_000);
    assert.equal(again.data.tag, tagOf(ID, T0 + 2 * MIN + 2 * LATER_MS));
    state.clock += MIN;
    await mine.press('done', first);
    await mine.press('done', hour);
    await mine.press('done', again);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']]);
    assert.deepEqual(await mine.tick(state.clock + 2 * HOUR), [], 'nothing more is told');
    state.running = true; await mine.tick(state.clock + MIN);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data)], [['reminder.done', null], []]);
  }
});

test('nothing is remembered of an In an hour the agent put at a time of its series instead of that hour', async (t) => {
  // Every day at 09:00, In an hour pressed at 08:30 the day after on the notice of the day before: the next time of the series comes first.
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [first] = await mine.tick(T0 + 20_000);
  state.clock = T0 + DAY - 30 * MIN; await mine.press('later', first);
  state.running = true; await mine.tick(T0 + DAY - 20 * MIN);
  assert.deepEqual([state.acts, remindersOf(mine.data)[0].dueAt, (await mine.kept())?.handed ?? []], [[['reminder.later', 'at']], iso(T0 + DAY), []]);
});

test('every day, yesterday and today told from the gate, Done taken on the notice of today: Done or In an hour on the notice of yesterday opens nothing and starts nothing, the reminder is dealt with', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [old] = await mine.tick(T0 + 20_000), [today] = await mine.tick(T0 + DAY + 20_000);
  state.clock = T0 + DAY + MIN; await mine.press('done', today);
  const before = JSON.stringify(await mine.kept());
  await mine.press('done', old); await mine.press('later', old);
  assert.deepEqual([state.opened, state.woken, JSON.stringify(await mine.kept())], [[], [], before]);
  // The agent is back: today is done, once.
  state.running = true;
  await mine.tick(T0 + DAY + HOUR);
  assert.deepEqual([state.acts, remindersOf(mine.data).map((item) => item.dueAt)], [[['reminder.done', null]], [iso(T0 + 2 * DAY)]]);
});

test('every day, In an hour taken on the notice of today: Done on the notice of yesterday opens nothing while that hour is to come, and opens the app once the hour was told', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [old] = await mine.tick(T0 + 20_000), [today] = await mine.tick(T0 + DAY + 20_000);
  state.clock = T0 + DAY + MIN; await mine.press('later', today);
  const before = JSON.stringify(await mine.kept());
  state.clock = T0 + DAY + 2 * MIN; await mine.press('done', old);
  assert.deepEqual([state.opened, state.woken, JSON.stringify(await mine.kept())], [[], [], before]);
  // Its hour is told: the reminder is due again, and the old notice shows it in the app.
  const [hour] = await mine.tick(T0 + DAY + MIN + LATER_MS + 20_000);
  assert.equal(hour.data.tag, tagOf(ID, T0 + DAY + MIN + LATER_MS));
  state.clock = T0 + DAY + 2 * MIN + LATER_MS; await mine.press('done', old);
  assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [['/#vx-open=s1'], [], ['later']]);
});

test('every day, In an hour on the notice of today, its hour told, then Done on the notice of today: Done on the notice of yesterday starts nothing and opens nothing', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [old] = await mine.tick(T0 + 20_000), [today] = await mine.tick(T0 + DAY + 20_000);
  state.clock = T0 + DAY + MIN; await mine.press('later', today);
  await mine.tick(T0 + DAY + MIN + LATER_MS + 20_000);
  state.clock = T0 + DAY + 2 * MIN + LATER_MS; await mine.press('done', today);
  const before = JSON.stringify(await mine.kept());
  await mine.press('done', old);
  assert.deepEqual([state.opened, state.woken, JSON.stringify(await mine.kept())], [[], [], before]);
  state.running = true;
  await mine.tick(T0 + DAY + 3 * HOUR);
  assert.deepEqual([state.acts, remindersOf(mine.data).map((item) => item.dueAt)], [[['reminder.done', null]], [iso(T0 + 2 * DAY)]]);
});

// Round 15 hunt: the notice of the hour a handed-over In an hour became, once the reminder was snoozed again from its first notice.
test('told once, In an hour handed to the agent and its hour told, In an hour again on the first notice: Done on the first notice or on the notice of the second hour leaves no notice of that reminder unread', async (t) => {
  for (const [when, on] of [['before the second hour', 'first'], ['after the second hour', 'first'], ['after the second hour', 'again']]) {
    const mine = await world(t, [single()], T0 - HOUR), {state} = mine, what = `${when}, Done on ${on}`;
    await mine.tick(T0 - HOUR); state.running = false;
    const [first] = await mine.tick(T0 + 20_000);
    state.clock = T0 + MIN; await mine.press('later', first);
    state.running = true; await mine.tick(T0 + 10 * MIN); state.running = false;
    const [hour] = await mine.tick(T0 + MIN + LATER_MS + 20_000);
    assert.equal(hour.data.tag, tagOf(ID, T0 + MIN + LATER_MS));
    const unread = () => mine.gate().inbox.list(mine.ada).filter((item) => item.kind === 'reminder' && !item.read).map((item) => item.at);
    assert.deepEqual(unread(), [iso(T0 + MIN + LATER_MS + 20_000)], what);
    state.clock = T0 + 2 * MIN + LATER_MS;
    await mine.press('later', first);
    let again = null;
    if (when === 'after the second hour') { [again] = await mine.tick(T0 + 2 * MIN + 2 * LATER_MS + 20_000); state.clock += MIN; }
    await mine.press('done', on === 'first' ? first : again);
    // The reminder is done: nothing of it counts on the icon, nothing opened and no agent was started.
    assert.deepEqual([unread(), state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], [], ['done']], what);
    assert.deepEqual(await mine.tick(state.clock + 2 * HOUR), [], what);
    state.running = true; await mine.tick(state.clock + MIN);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data)], [['reminder.done', null], []], what);
  }
});

test('every day, In an hour on the notice of today handed to the agent, the agent stopped again before that hour: Done on the notice of yesterday starts no agent and opens nothing, as before the agent took it', async (t) => {
  const mine = await world(t, [daily()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [old] = await mine.tick(T0 + 20_000), [today] = await mine.tick(T0 + DAY + 20_000);
  state.clock = T0 + DAY + MIN; await mine.press('later', today);
  // Before the agent is back: nothing opens (round 14).
  state.clock = T0 + DAY + 2 * MIN; await mine.press('done', old);
  assert.deepEqual([state.opened, state.woken], [[], []]);
  state.running = true; await mine.tick(T0 + DAY + 10 * MIN); state.running = false;
  assert.deepEqual([state.acts, remindersOf(mine.data)[0].dueAt], [[['reminder.later', 'at']], iso(T0 + DAY + MIN + LATER_MS)]);
  const before = JSON.stringify(await mine.kept());
  state.clock = T0 + DAY + 12 * MIN;
  await mine.press('done', old); await mine.press('later', old);
  assert.deepEqual([state.opened, state.woken, state.acts.length, JSON.stringify(await mine.kept())], [[], [], 1, before]);
  // Its hour is told: the reminder is due again, and the notice of yesterday shows it in the app (round 14).
  const [hour] = await mine.tick(T0 + DAY + MIN + LATER_MS + 20_000);
  assert.equal(hour.data.tag, tagOf(ID, T0 + DAY + MIN + LATER_MS));
  state.clock = T0 + DAY + 2 * MIN + LATER_MS; await mine.press('done', old);
  assert.deepEqual([state.opened, state.woken], [['/#vx-open=s1'], []]);
});

// Round 16 (issue #148, item 4): between the hand-over of an In an hour and its hour, and the middle notice of three.
const unreadOf = (mine) => mine.gate().inbox.list(mine.ada).filter((item) => item.kind === 'reminder' && !item.read).map((item) => item.at);
/** Told at T0, In an hour a minute later, the agent back ten minutes later (it takes it) and stopped again: the hour is still to come. */
async function handedBeforeItsHour(t, reminder) {
  const mine = await world(t, [reminder], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [first] = await mine.tick(T0 + 20_000);
  state.clock = T0 + MIN; await mine.press('later', first);
  state.running = true; await mine.tick(T0 + 10 * MIN); state.running = false;
  assert.deepEqual([state.acts, remindersOf(mine.data)[0].dueAt, (await mine.kept()).acts ?? []], [[['reminder.later', 'at']], iso(T0 + MIN + LATER_MS), []]);
  return {mine, state, first, H1: T0 + MIN + LATER_MS};
}

test('In an hour handed to the agent, the agent stopped again before that hour: Done on the first notice is taken by the gate, no agent is started, that hour is not told, and the agent ends the reminder when it is back (before or after that hour)', async (t) => {
  for (const [reminder, left] of [[single(), []], [daily(), [iso(T0 + DAY)]]]) for (const back of ['before', 'after']) {
    const {mine, state, first, H1} = await handedBeforeItsHour(t, reminder), what = `${reminder.repeat ?? 'once'}, back ${back}`;
    state.clock = T0 + 20 * MIN;
    await mine.press('done', first);
    // Nothing opens, nobody is woken, and one Done waits for the agent under the tag it names the reminder by (that hour).
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => [item.act, item.tag, item.from])], [[], [], [['done', first.data.tag, tagOf(ID, H1)]]], what);
    // Pressed again, on a second device: nothing changes. In an hour after Done changes nothing either.
    await mine.press('done', first); await mine.press('later', first);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']], what);
    if (back === 'after') assert.deepEqual(await mine.tick(H1 + 20_000), [], `${what}: the hour of a reminder that is done is not told`);
    else state.clock = T0 + 30 * MIN;
    state.running = true;
    assert.deepEqual(await mine.tick(state.clock + MIN), [], what);
    assert.deepEqual([state.acts, remindersOf(mine.data).map((item) => item.dueAt), (await mine.kept())?.acts ?? [], state.woken], [[['reminder.later', 'at'], ['reminder.done', null]], left, [], []], what);
    // A series goes on: its next time is told from the gate as ever.
    if (reminder.repeat) { state.running = false; assert.deepEqual((await mine.tick(T0 + DAY + 20_000)).map((note) => note.data.tag), [tagOf(ID, T0 + DAY)], what); }
  }
});

test('In an hour handed to the agent, the agent stopped again before that hour: In an hour on the first notice is taken by the gate, told an hour after it was pressed and not at the hour before, and Done on any of the notices then ends it', async (t) => {
  for (const reminder of [single(), daily()]) for (const back of ['never', 'before', 'between']) {
    const {mine, state, first, H1} = await handedBeforeItsHour(t, reminder), what = `${reminder.repeat ?? 'once'}, back ${back}`;
    state.clock = T0 + 20 * MIN;
    const H2 = state.clock + LATER_MS;
    await mine.press('later', first);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => [item.act, item.from, item.until])], [[], [], [['later', tagOf(ID, H1), iso(H2)]]], what);
    if (back === 'before') {
      // The agent is back before the first hour: it puts the reminder at the second one. Then it stops again.
      state.running = true; await mine.tick(T0 + 30 * MIN); state.running = false;
      assert.deepEqual([state.acts.at(-1), remindersOf(mine.data)[0].dueAt, (await mine.kept()).acts ?? []], [['reminder.later', 'at'], iso(H2), []], what);
    }
    assert.deepEqual(await mine.tick(H1 + 20_000), [], `${what}: nothing at the hour it was moved away from`);
    if (back === 'between') {
      // Back between the two hours: the reminder is due for the agent at the first one, and it moves it. Nothing is told for it.
      state.running = true; assert.deepEqual(await mine.tick(H1 + 5 * MIN), [], what); state.running = false;
      assert.deepEqual([state.acts.at(-1), remindersOf(mine.data)[0].dueAt], [['reminder.later', 'at'], iso(H2)], what);
    }
    const [again] = await mine.tick(H2 + 20_000);
    assert.equal(again?.data.tag, tagOf(ID, H2), what);
    assert.deepEqual(await mine.tick(H2 + 2 * MIN), [], `${what}: told once`);
    state.clock = H2 + 3 * MIN;
    await mine.press('done', first);
    assert.deepEqual([state.opened, state.woken, unreadOf(mine), (await mine.kept()).acts.map((item) => item.act)], [[], [], [], ['done']], what);
    await mine.press('done', again);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => item.act)], [[], [], ['done']], what);
    state.running = true; await mine.tick(H2 + 10 * MIN);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data).map((item) => item.dueAt), state.woken], [['reminder.done', null], reminder.repeat ? [iso(T0 + DAY)] : [], []], what);
  }
});

/** Told at T0, In an hour, its hour told from the gate, In an hour on THAT notice, which the agent takes: three notices once the second hour is told. */
async function threeNotices(t, tellLast = true) {
  const mine = await world(t, [single()], T0 - HOUR), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [first] = await mine.tick(T0 + 20_000);
  state.clock = T0 + MIN; await mine.press('later', first);
  const H1 = T0 + MIN + LATER_MS, [middle] = await mine.tick(H1 + 20_000);
  state.clock = H1 + MIN; await mine.press('later', middle);
  const H2 = H1 + MIN + LATER_MS;
  state.running = true; await mine.tick(H1 + 5 * MIN); state.running = false;
  assert.deepEqual([state.acts, remindersOf(mine.data)[0].dueAt, state.woken], [[['reminder.later', 'at']], iso(H2), []]);
  // What is remembered of it: the hour, the notice the agent named, and the notice it was pressed on. Three tags and a time.
  assert.deepEqual((await mine.kept()).handed.map(({at, ...rest}) => rest), [{tag: tagOf(ID, H2), of: first.data.tag, via: middle.data.tag}]);
  const last = tellLast ? (await mine.tick(H2 + 20_000))[0] : null;
  if (tellLast) assert.equal(last.data.tag, tagOf(ID, H2));
  state.clock = tellLast ? H2 + MIN : H1 + 10 * MIN;
  return {mine, state, first, middle, last, H2};
}

test('three notices (In an hour on the notice of the first hour, taken by the agent): Done on the middle notice is taken by the gate, no agent is started, and nothing of that reminder stays unread', async (t) => {
  for (const order of ['middle', 'middle, first, last', 'first, middle']) {
    const {mine, state, first, middle, last, H2} = await threeNotices(t), notes = {first, middle, last};
    for (const name of order.split(', ')) await mine.press('done', notes[name]);
    assert.deepEqual([state.opened, state.woken, unreadOf(mine), (await mine.kept()).acts.map((item) => [item.act, item.from])], [[], [], [], [['done', tagOf(ID, H2)]]], order);
    state.running = true; await mine.tick(H2 + 10 * MIN);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data), state.woken], [['reminder.done', null], [], []], order);
  }
});

test('three notices: In an hour on the middle notice is told an hour later, and Done on the first notice then ends it (one Done for the agent, nothing told after); the same before the second hour was told', async (t) => {
  {
    const {mine, state, first, middle, H2} = await threeNotices(t);
    await mine.press('later', middle);
    const H3 = state.clock + LATER_MS;
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => [item.act, item.from, item.until])], [[], [], [['later', tagOf(ID, H2), iso(H3)]]]);
    state.clock += MIN; await mine.press('done', first);
    assert.deepEqual([state.opened, state.woken, (await mine.kept()).acts.map((item) => [item.act, item.from])], [[], [], [['done', tagOf(ID, H2)]]]);
    assert.deepEqual(await mine.tick(H3 + 20_000), [], 'done: nothing an hour later');
    state.running = true; await mine.tick(H3 + MIN);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data), state.woken], [['reminder.done', null], [], []]);
  }
  for (const on of ['middle', 'first']) {
    // The agent stopped before the second hour: the middle notice and the first one are of the reminder that is to come at it.
    const {mine, state, first, middle, H2} = await threeNotices(t, false);
    await mine.press('done', on === 'middle' ? middle : first);
    assert.deepEqual([state.opened, state.woken, unreadOf(mine), (await mine.kept()).acts.map((item) => [item.act, item.from])], [[], [], [], [['done', tagOf(ID, H2)]]], on);
    assert.deepEqual(await mine.tick(H2 + 20_000), [], on);
    state.running = true; await mine.tick(H2 + MIN);
    assert.deepEqual([state.acts.at(-1), remindersOf(mine.data), state.woken], [['reminder.done', null], [], []], on);
  }
});
