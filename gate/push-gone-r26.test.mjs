// Round 15 hardening (issue 147, item 8): Go or Stop pressed on the notification of a wait whose run was removed. The gate refuses
// it in words (404 "This run is gone.") and keeps that on the entry: the worker opens the inbox, where it is said, and not the
// Missions page, where the run is no longer listed. The worker of gate/push.mjs is run over a stand-in browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import {WORKER} from './push.mjs';

const waiting = {kind: 'mission_waiting', title: 'A mission waits for you', body: 'Ship: say Go or Stop before the step "Deploy".', tag: 'run:r1', panel: 'missions', waitId: 'step2@2026-11-12T09:00:00.000Z'};
const entry = {id: 'e1', kind: 'mission_waiting', wait: {runId: 'r1', waitId: waiting.waitId}};

/** A browser in small, with two buttons on a notification. `routes(url, body)` answers the worker's requests. */
function device(routes) {
  const handlers = {}, opened = [], asked = [], shown = [];
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, location: {origin: 'https://harness.example'},
    registration: {showNotification: async (title, options) => { shown.push({title, ...options}); }},
    clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { opened.push(url); }}, Notification: {maxActions: 2}};
  const fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    if (body?.action !== 'read') asked.push([options.method ?? 'GET', url, body?.action]);
    const out = await routes(url, body);
    return {ok: out.status >= 200 && out.status < 300, status: out.status, json: async () => out.value};
  };
  new Function('self', 'fetch', WORKER)(self, fetch);
  const run = async (handler, event) => { const waits = []; handler({...event, waitUntil: (promise) => waits.push(promise)}); await Promise.allSettled(waits); };
  return {opened, asked,
    push: (notice) => run(handlers.push, {data: {json: () => notice}}),
    press: (action) => run(handlers.notificationclick, {action, notification: {close() {}, data: shown.at(-1).data}})};
}

test('Go or Stop on the notification of a run that is gone: the inbox opens, where the entry says so', async () => {
  for (const action of ['go', 'stop']) {
    let kept = null;
    const phone = device((url, body) => {
      if (url !== '/__harness/api/inbox') return {status: 404, value: {}};
      if (!body) return {status: 200, value: {items: [entry]}};
      if (body.action === 'read') return {status: 200, value: {changed: 0}};
      // As gate/pwa.mjs: the first ask finds the run removed and is refused in words; the entry keeps it, and a second ask hears what was kept.
      if (kept) return {status: 200, value: {outcome: kept, text: 'This run is gone.'}};
      kept = 'gone';
      return {status: 404, value: {error: 'This run is gone.', over: true}};
    });
    await phone.push(waiting);
    await phone.press(action);
    assert.deepEqual(phone.opened, ['/__harness/inbox'], action);
    assert.deepEqual(phone.asked, [['GET', '/__harness/api/inbox', undefined], ['POST', '/__harness/api/inbox', action]], 'asked once');
    // Pressed again (the notification of another device): the same.
    await phone.press(action);
    assert.deepEqual(phone.opened, ['/__harness/inbox', '/__harness/inbox'], action);
  }
});

test('an answer the gate could not pass on still opens the app, as a plain tap does', async () => {
  for (const status of [401, 403, 409, 500, 502]) {
    const phone = device((url, body) => (body && body.action !== 'read' ? {status, value: {error: 'no'}} : {status: 200, value: {items: [entry]}}));
    await phone.push(waiting);
    await phone.press('go');
    assert.deepEqual(phone.opened, ['/#vx-panel=missions'], String(status));
  }
});
