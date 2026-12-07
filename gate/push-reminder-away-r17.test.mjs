// Done and In an hour on the notification of a reminder while the person's agent is stopped: the gate takes
// the act, starts nothing, and hands it to the agent when it next runs (gate/reminders-kept.mjs `act`, `deliver`).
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
  return {state, data, ada, view, kept: async () => { await gate.idle(); return JSON.parse(await readFile(join(root, 'reminders-ahead.json'), 'utf8')).people['7']; },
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

test('Done while the agent is stopped: nothing is started, the reminder is not told again, and the agent ends it when it next runs', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  // Her agent runs an hour before, its feed names the reminder to come. Then it stops.
  await mine.tick(T0 - HOUR); state.running = false;
  // 09:00: the gate tells it, with its two buttons.
  const [note] = await mine.tick(T0 + 20_000);
  assert.deepEqual([note.title, note.actions.map((button) => button.title), note.data.tag], ['Reminder: Fix the build', ['Done', 'In an hour'], tagOf('aaaaaaaaaaaa', T0)]);
  await mine.press('done', note);
  assert.deepEqual([state.woken, state.running, state.opened, state.acts], [[], false, [], []], 'no agent was started, and no window opened');
  assert.deepEqual((await mine.kept()).acts.map((item) => [item.act, item.tag, item.from]), [['done', note.data.tag, note.data.tag]]);
  // A second press, and the other button on the same notification: nothing more.
  await mine.press('done', note); await mine.press('later', note);
  assert.deepEqual([(await mine.kept()).acts.length, (await mine.kept()).ahead, state.woken], [1, [], []]);
  // Hours pass, the gate restarts, the agent still stopped: nothing is told again.
  await mine.restart();
  for (let ms = T0 + HOUR; ms <= T0 + 5 * HOUR; ms += HOUR / 2) assert.deepEqual(await mine.tick(ms), []);
  assert.deepEqual(mine.told(), [note.data.tag]);
  // She opens the app in the afternoon: her agent hears Done before its feed is read. Nothing is due, nothing is told.
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 6 * HOUR), []);
  assert.deepEqual([state.acts, mine.data.reminders, (await mine.kept())?.acts], [[['reminder.done', null]], undefined, undefined]);
  assert.deepEqual(await mine.tick(T0 + 6 * HOUR + 20_000), []);
  assert.deepEqual([state.acts.length, mine.told()], [1, [note.data.tag]], 'handed over once');
});

test('In an hour while the agent is stopped: told again an hour later from the gate, and the agent\'s own store agrees when it runs', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  const pressed = T0 + 5 * 60_000, until = pressed + LATER_MS;
  state.clock = pressed;
  await mine.press('later', note);
  assert.deepEqual([state.woken, state.acts], [[], []]);
  const kept = await mine.kept();
  assert.deepEqual(kept.ahead, [{id: tagOf('aaaaaaaaaaaa', until), sessionId: 's1', title: 'Reminder: Fix the build', dueAt: iso(until)}], 'the time to come is kept, with no note');
  assert.doesNotMatch(JSON.stringify(kept), /Ask about the quote/);
  // Not before its hour; at its hour, once, under the name the agent will give that time.
  for (let ms = pressed + 60_000; ms < until; ms += 10 * 60_000) assert.deepEqual(await mine.tick(ms), []);
  const [again] = await mine.tick(until + 20_000);
  assert.deepEqual([again.title, again.data.tag, again.data.sessionId], ['Reminder: Fix the build', tagOf('aaaaaaaaaaaa', until), 's1']);
  assert.deepEqual(await mine.tick(until + 60_000), []);
  // Done on that second notification, the agent still stopped.
  await mine.press('done', again);
  assert.deepEqual([state.woken, (await mine.kept()).acts.map((item) => [item.act, item.tag, item.from])], [[], [['done', again.data.tag, note.data.tag]]], 'one act, of the time the agent knows the reminder at');
  // The agent runs again: Done reaches it, the reminder is over, and nothing is told.
  state.running = true;
  assert.deepEqual(await mine.tick(until + HOUR), []);
  assert.deepEqual([state.acts, mine.data.reminders], [[['reminder.done', null]], undefined]);
});

test('In an hour, and the agent runs again before the hour: its store moves to that same time, and it is told once', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  const pressed = T0 + 5 * 60_000, until = pressed + LATER_MS;
  state.clock = pressed; await mine.press('later', note);
  // Ten minutes later she opens the app: the agent hears "at that time", and Today shows it to come, not due.
  state.running = true;
  assert.deepEqual(await mine.tick(pressed + 10 * 60_000), []);
  assert.deepEqual([state.acts, mine.view().due, mine.view().upcoming.map((item) => item.dueAt)], [[['reminder.later', 'at']], [], [iso(until)]]);
  assert.equal((await mine.kept()).acts, undefined);
  // The agent stops again; the hour comes: told once, by the gate, and not again when the agent is back.
  await mine.tick(pressed + 11 * 60_000); state.running = false;
  const told = await mine.tick(until + 20_000);
  assert.deepEqual(told.map((one) => one.data.tag), [tagOf('aaaaaaaaaaaa', until)]);
  state.running = true;
  assert.deepEqual(await mine.tick(until + 60_000), []);
  assert.deepEqual(mine.told(), [note.data.tag, tagOf('aaaaaaaaaaaa', until)]);
});

test('In an hour handed over after its hour is not sent on: the reminder stays due on Today and is not told a third time', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  state.clock = T0 + 60_000; await mine.press('later', note);
  const [again] = await mine.tick(T0 + 60_000 + LATER_MS + 20_000);
  assert.equal(again.data.tag, tagOf('aaaaaaaaaaaa', T0 + 60_000 + LATER_MS));
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 3 * HOUR), []);
  assert.deepEqual([state.acts, mine.view().due.length, (await mine.kept()).acts], [[], 1, undefined]);
  assert.deepEqual(await mine.tick(T0 + 3 * HOUR + 20_000), []);
});

test('a repeating reminder: Done while stopped ends this time only, the next time is told, and a Done for an older time ends nothing', async (t) => {
  const mine = await world(t, [daily()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [first] = await mine.tick(T0 + 20_000);
  await mine.press('done', first);
  assert.deepEqual(state.woken, []);
  // The next day at 09:00 the gate tells the next time; nothing is pressed on it.
  const [second] = await mine.tick(T0 + DAY + 20_000);
  assert.equal(second.data.tag, tagOf('bbbbbbbbbbbb', T0 + DAY));
  // The agent runs: the Done kept was for yesterday's time, and today's is the one that is due. Nothing is ended.
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + DAY + HOUR), []);
  assert.deepEqual([state.acts, mine.view().due.map((item) => item.toldAt), (await mine.kept()).acts], [[], [iso(T0 + DAY)], undefined]);
});

test('a repeating reminder: Done while stopped, handed over the same day, moves it to its next time', async (t) => {
  const mine = await world(t, [daily()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [first] = await mine.tick(T0 + 20_000);
  await mine.press('done', first);
  state.running = true;
  assert.deepEqual(await mine.tick(T0 + 2 * HOUR), []);
  assert.deepEqual([state.acts, mine.view().due, mine.view().upcoming.map((item) => item.dueAt)], [[['reminder.done', null]], [], [iso(T0 + DAY)]]);
  // In an hour on a series, an hour that is before its next time: told alone in an hour, and the series goes on.
  await mine.tick(T0 + 3 * HOUR); state.running = false;
  const [next] = await mine.tick(T0 + DAY + 20_000);
  state.clock = T0 + DAY + 60_000; await mine.press('later', next);
  const [again] = await mine.tick(T0 + DAY + 60_000 + LATER_MS + 20_000);
  assert.equal(again.data.tag, tagOf('bbbbbbbbbbbb', T0 + DAY + 60_000 + LATER_MS));
  const [third] = await mine.tick(T0 + 2 * DAY + 20_000);
  assert.equal(third.data.tag, tagOf('bbbbbbbbbbbb', T0 + 2 * DAY));
  assert.deepEqual(state.woken, []);
});

test('the agent is running: the gate takes nothing and the worker asks the agent, as before', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR);
  const [note] = await mine.tick(T0 + 20_000);
  assert.deepEqual(await mine.gate().inbox.reminderAct(mine.ada, {act: 'done', tag: note.data.tag}), {kept: false});
  await mine.press('done', note);
  assert.deepEqual([state.acts, mine.data.reminders, state.woken], [[['reminder.done', null]], undefined, []]);
  assert.equal((await mine.kept())?.acts, undefined);
});

test('a notice the gate does not know to be due is left to the agent: a time already dealt with, another person, a tag that is not one', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR);
  const [note] = await mine.tick(T0 + 20_000);
  // She moves it in the page (Later), then her agent stops: the old notification is of a time that is over.
  changeReminders(mine.data, {action: 'reminder.later', id: 'aaaaaaaaaaaa', when: 'hour'}, {known: new Set(['s1', 's2']), now: () => state.clock});
  await mine.tick(T0 + 40_000); state.running = false;
  const before = JSON.stringify(await mine.kept());
  for (const body of [{act: 'done', tag: note.data.tag}, {act: 'later', tag: note.data.tag}, {act: 'done', tag: 'reminder:zzzz:abc'}, {act: 'done', tag: 'question:s1:c1'}, {act: 'done', tag: 'reminder:aaaaaaaaaaaa'}, {act: 'stop', tag: tagOf('aaaaaaaaaaaa', T0 + 40_000 + HOUR)}, {act: 'done'}, {}])
    assert.deepEqual(await mine.gate().inbox.reminderAct(mine.ada, body), {kept: false}, JSON.stringify(body));
  assert.deepEqual(await mine.gate().inbox.reminderAct({id: 8, login: 'grace'}, {act: 'done', tag: note.data.tag}), {kept: false});
  assert.equal(JSON.stringify(await mine.kept()), before, 'nothing kept changed, and the time to come is still told');
  const told = await mine.tick(T0 + 20_000 + HOUR + 20_000);
  assert.equal(told.length, 1);
});

test('the inbox route: signed in and from our own pages only, and a gate without it says the agent answers', async (t) => {
  const mine = await world(t, [once()]), {state} = mine;
  await mine.tick(T0 - HOUR); state.running = false;
  const [note] = await mine.tick(T0 + 20_000);
  const ask = async (pwa, {me = mine.ada, trusted = true, body}) => { const out = {}; await pwa.handle(Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {method: 'POST', headers: {}}), {writeHead(status) { out.status = status; }, end(text) { out.json = JSON.parse(text); }}, {me, url: new URL('/__harness/api/inbox', 'https://harness.example'), trusted}); return out; };
  const body = {action: 'reminder', act: 'done', tag: note.data.tag}, pwa = createPwa({inbox: mine.gate().inbox});
  assert.equal((await ask(pwa, {me: null, body})).status, 401);
  assert.equal((await ask(pwa, {trusted: false, body})).status, 403);
  assert.equal((await mine.kept()).acts, undefined);
  const {reminderAct: _none, ...older} = mine.gate().inbox;
  assert.deepEqual((await ask(createPwa({inbox: older}), {body})).json, {kept: false});
  assert.deepEqual(await ask(pwa, {body}), {status: 200, json: {kept: true}});
  assert.deepEqual(await ask(pwa, {body: {...body, act: 'later'}}), {status: 200, json: {kept: true}}, 'dealt with already: nothing more, and nothing for the agent to do');
  assert.deepEqual((await mine.kept()).acts.map((item) => item.act), ['done']);
});

test('what is kept for the agent: handed over when it answers, kept while it does not, dropped after a week, never more than a few', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-reminder-acts-')); t.after(() => rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 50}));
  let clock = T0;
  const kept = createRemindersKept({storagePath: join(root, 'ahead.json'), now: () => clock}), tag = tagOf('abc', T0);
  kept.keep('7', 'ada', {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Budget', message: 'private words', dueAt: iso(T0)}]});
  assert.deepEqual(kept.act('7', 'ada', {act: 'done', tag}), {act: 'done', tag});
  await kept.idle();
  assert.doesNotMatch(await readFile(join(root, 'ahead.json'), 'utf8'), /private words/);
  assert.equal(kept.told('7', tag), true, 'the first reading of the dsh does not tell it again');
  const asked = [], due = [{id: 'abc', dueAt: iso(T0)}];
  // The dsh does not answer, then answers 503: the act waits. Nothing to ask with: it waits too.
  assert.equal(await kept.deliver('7', async () => { throw new Error('down'); }), 0);
  assert.equal(await kept.deliver('7', async (path) => { asked.push(path); return {status: 503, value: null}; }), 0);
  assert.equal(await kept.deliver('7', async (path, body) => (body ? {status: 502, value: null} : {status: 200, value: {due}})), 0);
  assert.equal(await kept.deliver('7'), 0);
  assert.deepEqual([asked, kept.acts('7').length], [['/api/workbench/reminders'], 1]);
  // It answers: handed over once, with the time the page saw.
  const bodies = [];
  assert.equal(await kept.deliver('7', async (path, body) => { if (body) bodies.push(body); return {status: 200, value: body ? {} : {due}}; }), 1);
  assert.deepEqual([bodies, kept.acts('7')], [[{action: 'reminder.done', id: 'abc', dueAt: iso(T0)}], []]);
  assert.equal(await kept.deliver('7', async () => { throw new Error('nothing is asked when nothing waits'); }), 0);
  // A refusal of the dsh (the reminder went meanwhile) is an answer: the act is over.
  kept.keep('7', 'ada', {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Budget', dueAt: iso(T0)}]});
  kept.act('7', 'ada', {act: 'later', tag: tagOf('abc', T0 + 60_000)});
  assert.deepEqual(kept.acts('7'), [], 'a tag that is not due is not taken');
  // An act nobody came for in a week is dropped.
  kept.keep('8', 'grace', {reminders: [{id: tag, sessionId: 's1', title: 'Reminder: Budget', dueAt: iso(T0)}]});
  kept.act('8', 'grace', {act: 'done', tag});
  clock += ACT_DAYS * DAY - 60_000; assert.equal(kept.acts('8').length, 1);
  clock += 120_000; assert.equal(kept.acts('8').length, 0);
  // Many reminders pressed while away: the last few are kept.
  const many = Array.from({length: ACTS_MAX + 5}, (_, k) => ({id: tagOf(`r${k}`, T0), sessionId: 's1', title: 'Reminder: Budget', dueAt: iso(T0)}));
  kept.keep('9', 'lin', {reminders: many});
  for (const one of many) kept.act('9', 'lin', {act: 'done', tag: one.id});
  assert.equal(kept.acts('9').length, ACTS_MAX);
  // Someone who leaves: their acts go with the rest.
  assert.equal(kept.forget('lin'), 1);
  assert.deepEqual(kept.acts('9'), []);
  await kept.idle();
});
