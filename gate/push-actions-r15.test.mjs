// The buttons of a notification: Done and In an hour on a reminder, Go and Stop on a step that waits.
// The worker of gate/push.mjs is run here over a stand-in browser and a small gate of the routes it asks.
import assert from 'node:assert/strict';
import test from 'node:test';
import {WORKER} from './push.mjs';

const MINUTE = Math.floor(Date.parse('2026-11-12T09:00:00Z') / 60_000).toString(36);
const reminder = (id = 'abc123def456') => ({kind: 'reminder', title: 'Reminder: Fix the build', body: 'You asked to be reminded of this chat.', tag: `reminder:${id}:${MINUTE}`, sessionId: 's1'});
const waiting = {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship: say Go or Stop before the step "Deploy".', tag: 'run:r1', panel: 'missions', waitId: 'step2@2026-11-12T09:00:00.000Z'};

/**
 * A browser in small. `maxActions` is how many buttons it shows (null: it knows none).
 * `routes(url, body)` answers the worker's requests: `{status, value}`, or throws.
 */
function device({maxActions = 2, routes = () => ({status: 404, value: {}})} = {}) {
  const handlers = {}, opened = [], asked = [], shown = [];
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, location: {origin: 'https://harness.example'},
    registration: {showNotification: async (title, options) => { shown.push({title, ...options}); }},
    clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { opened.push(url); }},
    ...(maxActions === null ? {} : {Notification: {maxActions}})};
  const fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    asked.push([options.method ?? 'GET', url, body, options.headers?.['x-harness']]);
    const out = await routes(url, body);
    return {ok: out.status >= 200 && out.status < 300, status: out.status, json: async () => out.value};
  };
  new Function('self', 'fetch', WORKER)(self, fetch);
  const settle = async (waits) => { await Promise.allSettled(waits); };
  return {opened, asked, shown,
    async push(notice) { const waits = []; handlers.push({data: {json: () => notice}, waitUntil: (promise) => waits.push(promise)}); await settle(waits); return shown.at(-1); },
    async press(action, note = shown.at(-1)) { const waits = []; let closed = 0; handlers.notificationclick({action, notification: {close() { closed++; }, data: note.data}, waitUntil: (promise) => waits.push(promise)}); await settle(waits); return closed; },
    // What was asked, without the reading of the inbox every tap makes.
    acts: () => asked.filter(([, , body]) => body?.action !== 'read')};
}

test('a reminder carries Done and In an hour, a step that waits Go and Stop, the rest nothing', async () => {
  const phone = device();
  assert.deepEqual((await phone.push(reminder())).actions, [{action: 'done', title: 'Done'}, {action: 'later', title: 'In an hour'}]);
  assert.deepEqual((await phone.push(waiting)).actions, [{action: 'go', title: 'Go'}, {action: 'stop', title: 'Stop'}]);
  for (const notice of [
    {kind: 'answer', title: 'Answer ready', tag: 'turn:s1', sessionId: 's1'},
    {kind: 'mission_done', title: 'Mission done', tag: 'run:r1', panel: 'missions'},
    // A wait the feed did not name cannot be answered from here, and a reminder without its id cannot be ended.
    {...waiting, waitId: undefined}, {...reminder(), tag: 'reminder'},
    // A summary of the quiet hours stands for something else: it opens, as before.
    {kind: 'digest', title: 'Reminder: Fix the build', tag: 'digest', of: {kind: 'reminder', tag: reminder().tag}},
    {title: 'Notifications are on', tag: 'test'},
  ]) assert.equal((await phone.push(notice)).actions, undefined, notice.kind);
  // A browser with no buttons on notifications (or fewer than two) shows what it always showed.
  for (const maxActions of [null, 0, 1]) {
    const plain = device({maxActions});
    assert.equal((await plain.push(reminder())).actions, undefined);
    assert.equal((await plain.push(waiting)).actions, undefined);
  }
});

test('Done and In an hour act on the reminder through the routes of the app, once', async () => {
  // The reminders of the person as their workbench keeps them, with the two routes the Today page uses.
  const store = {due: [{id: 'abc123def456', sessionId: 's1', title: 'Fix the build', dueAt: '2026-11-12T09:00:30.000Z'}, {id: 'rep000000001', sessionId: 's2', title: 'Stand-up', dueAt: '2026-11-12T09:00:00.000Z', repeat: 'day'}], acts: []};
  const routes = (url, body) => {
    if (url === '/__harness/api/inbox') return {status: 200, value: {changed: 1}};
    if (url === '/api/workbench/reminders') return {status: 200, value: {due: store.due}};
    if (url !== '/api/workbench/act') return {status: 404, value: {}};
    const at = store.due.findIndex((item) => item.id === body.id);
    if (at < 0) return {status: 404, value: {error: 'That reminder is no longer there.'}};
    store.acts.push(body); store.due.splice(at, 1);
    return {status: 200, value: {reminder: {id: body.id}}};
  };
  const phone = device({routes});
  const note = await phone.push(reminder());
  assert.equal(await phone.press('done'), 1, 'the notification closes');
  assert.deepEqual(store.acts, [{action: 'reminder.done', id: 'abc123def456', dueAt: '2026-11-12T09:00:30.000Z'}]);
  // The gate is asked first (it takes the act while the agent is stopped); it does not here, so the agent is asked.
  assert.deepEqual(phone.acts().map(([method, url, , header]) => [method, url, header]), [['POST', '/__harness/api/inbox', '1'], ['GET', '/api/workbench/reminders', '1'], ['POST', '/api/workbench/act', '1']]);
  assert.deepEqual(phone.acts()[0][2], {action: 'reminder', act: 'done', tag: note.data.tag});
  // The inbox entry is read, as for a tap.
  assert.deepEqual(phone.asked.find(([, , body]) => body?.action === 'read')[2], {action: 'read', kind: 'reminder', tag: note.data.tag});
  assert.deepEqual(phone.opened, [], 'nothing opens when it worked');
  // Pressed again, with either button: the reminder is no longer due, and nothing is asked of it.
  await phone.press('done'); await phone.press('later');
  assert.equal(store.acts.length, 1);
  assert.deepEqual(phone.opened, []);

  // A repeating one: Done says which time it saw, so that a second Done never skips the next time.
  await phone.push(reminder('rep000000001'));
  await phone.press('done');
  assert.deepEqual(store.acts.at(-1), {action: 'reminder.done', id: 'rep000000001', dueAt: '2026-11-12T09:00:00.000Z', repeat: 'day'});

  // In an hour.
  store.due.push({id: 'abc123def456', sessionId: 's1', title: 'Fix the build', dueAt: '2026-11-12T09:00:30.000Z'});
  await phone.push(reminder());
  await phone.press('later');
  assert.deepEqual(store.acts.at(-1), {action: 'reminder.later', id: 'abc123def456', when: 'hour'});
  assert.deepEqual(phone.opened, []);

  // Two presses at the same moment: the second finds the reminder gone (404), and that is fine too.
  store.due.push({id: 'abc123def456', sessionId: 's1', title: 'Fix the build', dueAt: '2026-11-12T09:00:30.000Z'});
  const slow = device({routes: async (url, body) => { if (url === '/api/workbench/reminders') return {status: 200, value: {due: [{id: 'abc123def456', dueAt: '2026-11-12T09:00:30.000Z'}]}}; return routes(url, body); }});
  await slow.push(reminder());
  const before = store.acts.length;
  await Promise.all([slow.press('done'), slow.press('done')]);
  assert.equal(store.acts.length, before + 1);
  assert.deepEqual(slow.opened, []);

  // Due again at another time than the notification told (moved to later, and due once more): the app shows it, nothing is ended.
  store.due.push({id: 'abc123def456', sessionId: 's1', title: 'Fix the build', dueAt: '2026-11-12T11:00:00.000Z'});
  const stale = device({routes});
  await stale.push(reminder());
  const count = store.acts.length;
  await stale.press('done');
  assert.equal(store.acts.length, count);
  assert.deepEqual(stale.opened, ['/#vx-open=s1']);
});

test('Go and Stop answer the wait through the inbox, once, and say so when it ended another way', async () => {
  const entry = {id: 'e1', kind: 'mission_waiting', wait: {runId: 'r1', waitId: waiting.waitId}}, other = {id: 'e0', kind: 'mission_waiting', wait: {runId: 'r1', waitId: 'step1@earlier'}};
  const gate = {outcome: null, answers: [], next: 'started'};
  const routes = (url, body) => {
    if (url !== '/__harness/api/inbox') return {status: 404, value: {}};
    if (!body) return {status: 200, value: {items: [other, entry, {id: 'e2', kind: 'answer'}]}};
    if (body.action === 'read') return {status: 200, value: {changed: 0}};
    // As gate/pwa.mjs: answered once, asking again says what was kept.
    if (!gate.outcome) { gate.answers.push([body.id, body.action]); gate.outcome = body.action === 'go' ? gate.next : 'stopped'; }
    return {status: 200, value: {outcome: gate.outcome}};
  };
  const phone = device({routes});
  await phone.push(waiting);
  assert.equal(await phone.press('go'), 1);
  assert.deepEqual(gate.answers, [['e1', 'go']], 'the entry of this wait, not of an earlier one of the run');
  assert.deepEqual(phone.opened, []);
  // Go again: nothing is done twice, and nothing opens.
  await phone.press('go');
  assert.deepEqual(gate.answers, [['e1', 'go']]);
  assert.deepEqual(phone.opened, []);
  // Stop after Go: it did not stop. The inbox says what happened.
  await phone.press('stop');
  assert.deepEqual(gate.answers, [['e1', 'go']]);
  assert.deepEqual(phone.opened, ['/__harness/inbox']);

  gate.outcome = null;
  const second = device({routes});
  await second.push(waiting);
  await second.press('stop');
  assert.deepEqual(gate.answers.at(-1), ['e1', 'stop']);
  assert.deepEqual(second.opened, []);

  // Go was said and the run did not go on, or the wait was over: read in the inbox.
  for (const end of ['paused', 'trouble', 'cancelled', 'over', 'defaultGo']) {
    gate.outcome = null; gate.next = end;
    const told = device({routes});
    await told.push(waiting);
    await told.press('go');
    assert.deepEqual(told.opened, ['/__harness/inbox'], end);
  }
  // Their agent is not running: the app opens (and starts it), on Missions.
  gate.outcome = 'away';
  const away = device({routes});
  await away.push(waiting);
  await away.press('go');
  assert.deepEqual(away.opened, ['/#vx-panel=missions']);
});

test('a button that cannot act opens the app, as a plain tap does', async () => {
  const cases = {
    'signed out': () => ({status: 401, value: {error: 'signed out'}}),
    'the gate fails': () => ({status: 502, value: {}}),
    'no network': () => { throw new Error('offline'); },
    'the entry is no longer in the inbox': (url, body) => (body ? {status: 500, value: {}} : {status: 200, value: {items: []}}),
  };
  for (const [name, routes] of Object.entries(cases)) {
    const phone = device({routes});
    await phone.push(waiting);
    assert.equal(await phone.press('go'), 1, name);
    assert.deepEqual(phone.opened, ['/#vx-panel=missions'], name);
    if (name === 'the entry is no longer in the inbox') continue;
    await phone.push(reminder());
    await phone.press('later');
    assert.deepEqual(phone.opened.slice(1), ['/#vx-open=s1'], name);
  }
  // The act itself fails after the reading worked: the app opens, with the reminder still due.
  const half = device({routes: (url, body) => (url === '/api/workbench/reminders' ? {status: 200, value: {due: [{id: 'abc123def456', dueAt: '2026-11-12T09:00:30.000Z'}]}} : url === '/api/workbench/act' ? {status: 503, value: {}} : {status: 200, value: {}})});
  await half.push(reminder());
  await half.press('done');
  assert.deepEqual(half.opened, ['/#vx-open=s1']);
  // A plain tap (no button), with buttons shown: as before, the chat opens and nothing is acted on.
  const plain = device({routes: () => ({status: 200, value: {due: [], items: []}})});
  await plain.push(reminder());
  await plain.press('');
  assert.deepEqual(plain.opened, ['/#vx-open=s1']);
  assert.deepEqual(plain.acts(), []);
  // An action this worker does not know (an older notification of another version): the app opens.
  await plain.press('other');
  assert.deepEqual(plain.opened, ['/#vx-open=s1', '/#vx-open=s1']);
});

test('the texts of the buttons have no em dash, and the worker still parses', () => {
  assert.doesNotMatch(WORKER, /\u2014/);
  assert.doesNotThrow(() => new Function('self', 'fetch', WORKER));
});
