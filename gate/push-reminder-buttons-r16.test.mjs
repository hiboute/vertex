// Done and In an hour on the notification of a reminder, against the reminders as the workbench keeps
// them (workbench/reminders.js): the notice the feed names, the list the worker reads, the act it posts.
import assert from 'node:assert/strict';
import test from 'node:test';
import {WORKER, changes} from './push.mjs';
import {changeReminders, dueNotices, remindersView} from '../workbench/reminders.js';

const DAY = 86_400_000, T0 = Date.parse('2026-11-10T09:00:00Z'), iso = (ms) => new Date(ms).toISOString();

/** The workbench of one person in small, and a browser with the worker. */
function world(reminders) {
  const data = {reminders}, rows = [{id: 's1', title: 'Fix the build'}, {id: 's2', title: 'Stand-up'}], acts = [], opened = [], handlers = {}, shown = [];
  let clock = T0;
  const view = () => remindersView({rows, reminders: data.reminders ?? [], now: clock});
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, location: {origin: 'https://harness.example'}, Notification: {maxActions: 2},
    registration: {showNotification: async (title, options) => { shown.push({title, ...options}); }}, clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { opened.push(url); }}};
  const fetch = async (url, options = {}) => {
    const reply = (status, value) => ({ok: status < 300, status, json: async () => value});
    if (url === '/__harness/api/inbox') return reply(200, {changed: 0});
    if (url === '/api/workbench/reminders') return reply(200, view());
    const body = JSON.parse(options.body);
    acts.push(body.action);
    try { return reply(200, changeReminders(data, body, {known: new Set(rows.map((row) => row.id)), now: () => clock})); } catch (error) { return reply(error.status ?? 400, {error: error.message}); }
  };
  new Function('self', 'fetch', WORKER)(self, fetch);
  const settle = async (list) => { await Promise.allSettled(list); };
  let before;
  return {acts, opened, at: (ms) => { clock = ms; }, due: () => view().due.map((item) => item.dueAt), upcoming: () => view().upcoming.map((item) => item.dueAt),
    /** One reading of the feed by the gate: what it tells is shown by the worker. @returns the notifications shown. */
    async read() {
      const out = changes(before, {pending: [], running: [], runs: [], reminders: dueNotices(view()), at: iso(clock)});
      before = out.snapshot;
      const from = shown.length;
      for (const notice of out.notices) { const list = []; handlers.push({data: {json: () => notice}, waitUntil: (promise) => list.push(promise)}); await settle(list); }
      return shown.slice(from);
    },
    async press(action, note) { const list = []; handlers.notificationclick({action, notification: {close() {}, data: note.data}, waitUntil: (promise) => list.push(promise)}); await settle(list); }};
}
const once = () => ({id: 'aaaaaaaaaaaa', sessionId: 's1', dueAt: iso(T0), createdAt: iso(T0 - DAY)});
const daily = () => ({id: 'bbbbbbbbbbbb', sessionId: 's2', dueAt: iso(T0), createdAt: iso(T0 - DAY), repeat: 'day', zone: 'UTC', anchor: iso(T0)});

test('Done on a reminder told once ends it; pressed again, or after In an hour, nothing more happens', async () => {
  const mine = world([once()]);
  mine.at(T0 + 60_000);
  const [note] = await mine.read();
  assert.deepEqual([note.title, note.actions.map((button) => button.title)], ['Reminder: Fix the build', ['Done', 'In an hour']]);
  await mine.press('later', note);
  assert.deepEqual([mine.due(), mine.upcoming()], [[], [iso(T0 + 60_000 + 3_600_000)]]);
  // The same notification again (another device shows it too): the reminder is no longer due, nothing is asked of it.
  await mine.press('done', note); await mine.press('later', note);
  assert.deepEqual([mine.acts, mine.upcoming().length, mine.opened], [['reminder.later'], 1, []]);
  // Due again an hour later: told again under a new name, and Done ends it.
  mine.at(T0 + 2 * 3_600_000);
  const [again] = await mine.read();
  assert.notEqual(again.tag, note.tag);
  // The old notification, still on a screen: it is of another time, so the app opens and nothing is ended.
  await mine.press('done', note);
  assert.deepEqual([mine.due().length, mine.opened], [1, ['/#vx-open=s1']]);
  await mine.press('done', again); await mine.press('done', again);
  assert.deepEqual([mine.due(), mine.upcoming(), mine.acts], [[], [], ['reminder.later', 'reminder.done']]);
});

test('Done on a reminder of a series moves it to its next time, once: a second Done never skips a day', async () => {
  const mine = world([daily()]);
  mine.at(T0 + 60_000);
  const [note] = await mine.read();
  await mine.press('done', note); await mine.press('done', note);
  assert.deepEqual([mine.due(), mine.upcoming(), mine.opened], [[], [iso(T0 + DAY)], []]);
  // Two devices press at the same moment: both saw it due, the second changes nothing.
  mine.at(T0 + DAY + 60_000);
  const [second] = await mine.read();
  assert.notEqual(second.tag, note.tag);
  await Promise.all([mine.press('done', second), mine.press('done', second)]);
  assert.deepEqual([mine.due(), mine.upcoming()], [[], [iso(T0 + 2 * DAY)]]);
  // Left due for two days: each day is told. Done on the one of today moves past today, and yesterday's opens the app.
  mine.at(T0 + 2 * DAY + 60_000);
  const [third] = await mine.read();
  mine.at(T0 + 3 * DAY + 60_000);
  const [fourth] = await mine.read();
  assert.notEqual(fourth.tag, third.tag);
  await mine.press('done', third);
  assert.deepEqual([mine.due().length, mine.opened], [1, ['/#vx-open=s2']]);
  await mine.press('done', fourth);
  assert.deepEqual([mine.due(), mine.upcoming()], [[], [iso(T0 + 4 * DAY)]]);
});

test('In an hour on a reminder of a series moves this time only, and the series keeps its hour', async () => {
  const mine = world([daily()]);
  mine.at(T0 + 60_000);
  const [note] = await mine.read();
  await mine.press('later', note);
  assert.deepEqual([mine.due(), mine.upcoming(), mine.opened], [[], [iso(T0 + 60_000 + 3_600_000)], []]);
  mine.at(T0 + 2 * 3_600_000);
  const [again] = await mine.read();
  await mine.press('done', again);
  assert.deepEqual(mine.upcoming(), [iso(T0 + DAY)]);
});
