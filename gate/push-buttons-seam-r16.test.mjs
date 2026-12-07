// The buttons of a notification, end to end on this side of the browser: the notice as the gate pushes
// it (gate/push.mjs), the worker that shows it, the inbox route it asks (gate/pwa.mjs) and the answer
// to the wait through the person's missions (gate/waits.mjs). Only the browser and the missions are stand-ins.
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import test from 'node:test';
import {WENT_ALONE, WORKER, createPushGate, decrypt} from './push.mjs';
import {createPwa} from './pwa.mjs';
import {WAIT_TEXT, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T10:00:00Z'), iso = (ms) => new Date(ms).toISOString();
const ada = {id: 1, login: 'ada', role: 'member'};

/** The missions of one person in small: one run that waits before a step, and the two routes the gate asks. */
function missions() {
  const state = {runs: [], acts: [], up: true};
  const wait = (id, stepId, askedAt, more = {}) => { state.runs = state.runs.filter((run) => run.id !== id); state.runs.push({id, name: `Run ${id}`, status: 'waiting', revision: 1, createdAt: askedAt, wait: {stepId, askedAt, until: null, ...more}, steps: [{id: stepId, title: 'Deploy', status: 'pending', attempts: 0}]}); };
  /** Ends the wait of a run as the missions do. `looked`: the runner already began the step. */
  const end = (id, answer, by = 'person', looked = true) => {
    const run = state.runs.find((item) => item.id === id), step = run.steps[0];
    step.go = {waitId: `${run.wait.stepId}@${run.wait.askedAt}`, askedAt: run.wait.askedAt, answer, by};
    delete run.wait; run.revision++;
    run.status = answer === 'go' ? 'running' : 'cancelled';
    if (answer === 'go' && looked) Object.assign(step, {status: 'running', attempts: 1});
  };
  const send = async ({method = 'GET', path, body}) => {
    const reply = (status, value) => ({status, body: Buffer.from(JSON.stringify(value))});
    if (path === '/api/missions/state') return reply(200, {runs: state.runs, archivedRuns: []});
    if (method !== 'POST' || path !== '/api/missions/act') return reply(404, {});
    const act = JSON.parse(body.toString('utf8')), run = state.runs.find((item) => item.id === act.id);
    if (!run?.wait || act.revision !== run.revision) return reply(409, {error: 'changed'});
    state.acts.push([act.action, act.id]);
    end(act.id, act.action === 'run.go' ? 'go' : 'stop');
    return reply(200, act.action === 'run.go' ? {run, after: {state: 'started'}} : {run});
  };
  // What their workbench feed says of these runs (workbench/index.js `waitOf`).
  const feed = (at) => ({pending: [], running: [], at: iso(at), runs: state.runs.map((run) => ({id: run.id, name: run.name, status: run.status, createdAt: run.createdAt,
    ...(run.wait ? {waitId: `${run.wait.stepId}@${run.wait.askedAt}`, waitTitle: 'Deploy', ...(run.wait.until ? {waitUntil: run.wait.until, waitDefault: run.wait.defaultAnswer === 'go' ? 'go' : 'stop'} : {})} : {})}))});
  return {state, wait, end, feed, dsh: () => (state.up ? send : null)};
}

async function world(t) {
  const root = await mkdtemp(join(tmpdir(), 'push-buttons-seam-'));
  const mine = missions(), calls = [];
  let clock = T0;
  const waits = createWaits({dsh: mine.dsh, settleMs: 120, stepMs: 10});
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    send: async (url, request) => { calls.push(request); return 201; }, people: () => (mine.state.up ? [{user: ada, feed: async () => mine.feed(clock)}] : []),
    wentAlone: async (user, {runId, waitId}) => { const open = await waits.open(user); return open ? open.answered(runId, waitId) === 'defaultGo' : null; }});
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const pwa = createPwa({inbox: gate.inbox, waits});
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const keys = {ecdh, auth: randomBytes(16).toString('base64url')};
  await gate.subscribe(ada, {endpoint: 'https://fcm.googleapis.com/send/abc', keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: keys.auth}}, 'Phone');

  // The browser: what is on its screen, what it opened. Its requests go to the real route, signed in or not.
  const screen = [], opened = [], handlers = {}, phone = {signedIn: true, online: true};
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, location: {origin: 'https://harness.example'}, Notification: {maxActions: 2},
    registration: {
      showNotification: async (title, options) => { const at = screen.findIndex((note) => note.tag === options.tag); if (at >= 0) screen.splice(at, 1); screen.push({title, ...options, close() { const i = screen.indexOf(this); if (i >= 0) screen.splice(i, 1); }}); },
      getNotifications: async ({tag} = {}) => screen.filter((note) => !tag || note.tag === tag)},
    clients: {claim: async () => {}, matchAll: async () => [], openWindow: async (url) => { opened.push(url); }}};
  const fetch = async (path, options = {}) => {
    if (!phone.online) throw new TypeError('Failed to fetch');
    const req = Object.assign(Readable.from(options.body ? [Buffer.from(options.body)] : []), {method: options.method ?? 'GET', headers: options.headers ?? {}});
    const out = {status: 0, body: ''};
    const handled = await pwa.handle(req, {writeHead(status) { out.status = status; }, end(text) { out.body = String(text ?? ''); }}, {me: phone.signedIn ? ada : null, url: new URL(path, 'https://harness.example'), trusted: options.headers?.['x-harness'] === '1'});
    assert.equal(handled, true, path);
    return {ok: out.status >= 200 && out.status < 300, status: out.status, json: async () => JSON.parse(out.body)};
  };
  new Function('self', 'fetch', WORKER)(self, fetch);
  const settle = async (list) => { await Promise.allSettled(list); };
  /** One reading of the gate, a little later; what it pushed is shown by the worker. */
  const tick = async (afterMs = 20_000) => {
    clock += afterMs; calls.length = 0;
    await gate.tick();
    for (const call of calls.splice(0)) { const list = []; handlers.push({data: {json: () => JSON.parse(decrypt(keys, call.body))}, waitUntil: (promise) => list.push(promise)}); await settle(list); }
  };
  const press = async (action, note) => { const list = []; handlers.notificationclick({action, notification: note, waitUntil: (promise) => list.push(promise)}); await settle(list); };
  const entry = (title = 'A mission waits for you') => gate.inbox.list(ada).find((item) => item.title === title);
  return {mine, tick, press, screen, opened, phone, entry, at: () => clock};
}

test('Go on the notification starts the step once; a second Go and a Stop after it start and stop nothing', async (t) => {
  const {mine, tick, press, screen, opened, entry} = await world(t);
  await tick();
  mine.wait('r1', 'deploy', iso(T0 + 25_000));
  await tick();
  assert.deepEqual(screen.map((note) => [note.title, note.actions.map((button) => button.title)]), [['A mission waits for you', ['Go', 'Stop']]]);
  const note = screen[0];
  await press('go', note);
  assert.deepEqual(mine.state.acts, [['run.go', 'r1']]);
  assert.deepEqual([opened, screen.length], [[], 0], 'nothing opens, and the notification is gone');
  assert.deepEqual([entry().outcome, entry().read], ['started', true]);
  // The same notification on another device, pressed after: Go was already said, nothing is done twice and nothing opens.
  await press('go', note);
  assert.deepEqual([mine.state.acts.length, opened], [1, []]);
  // Stop after Go: the step runs. The inbox says so.
  await press('stop', note);
  assert.deepEqual([mine.state.acts.length, opened, entry().outcome], [1, ['/__harness/inbox'], 'started']);
});

test('Stop on the notification ends the run once; Go after it opens the inbox, which says Stop was said', async (t) => {
  const {mine, tick, press, screen, opened, entry} = await world(t);
  await tick();
  mine.wait('r1', 'deploy', iso(T0 + 25_000));
  await tick();
  const note = screen[0];
  await press('stop', note);
  await press('stop', note);
  assert.deepEqual([mine.state.acts, opened, entry().outcome], [[['run.stop', 'r1']], [], 'stopped']);
  await press('go', note);
  assert.deepEqual([mine.state.acts.length, opened, entry().outcome], [1, ['/__harness/inbox'], 'stopped']);
});

test('Go said elsewhere a moment ago, the step not begun yet: the button starts nothing and the inbox opens', async (t) => {
  const {mine, tick, press, screen, opened, entry} = await world(t);
  await tick();
  mine.wait('r1', 'deploy', iso(T0 + 25_000));
  await tick();
  const note = screen[0];
  // On the Missions page of another device; the runner has not looked at the step.
  mine.end('r1', 'go', 'person', false);
  await press('go', note);
  assert.deepEqual([mine.state.acts, opened], [[], ['/__harness/inbox']]);
  assert.equal(entry().outcome, undefined, 'nothing is kept of an answer that is not known yet');
  // The step began: the same button now hears that Go was already said, and nothing opens.
  Object.assign(mine.state.runs[0].steps[0], {status: 'running', attempts: 1});
  await press('go', note);
  assert.deepEqual([mine.state.acts, opened.length, entry().outcome], [[], 1, 'started']);
});

test('offline, signed out, or the agent stopped: the button does nothing and the app opens, and the wait can still be answered', async (t) => {
  const {mine, tick, press, screen, opened, phone, entry} = await world(t);
  await tick();
  mine.wait('r1', 'deploy', iso(T0 + 25_000));
  await tick();
  const note = screen[0];
  phone.online = false;
  await press('go', note);
  phone.online = true; phone.signedIn = false;
  await press('stop', note);
  phone.signedIn = true; mine.state.up = false;
  await press('go', note);
  assert.deepEqual([mine.state.acts, opened, entry().outcome], [[], ['/#vx-panel=missions', '/#vx-panel=missions', '/#vx-panel=missions'], undefined]);
  mine.state.up = true;
  await press('go', note);
  assert.deepEqual([mine.state.acts, opened.length, entry().outcome], [[['run.go', 'r1']], 3, 'started']);
});

test('the step started by itself: its notification takes the place of the wait, and a Go pressed on a copy of the old one opens the inbox', async (t) => {
  const {mine, tick, press, screen, opened, entry, at} = await world(t);
  await tick();
  mine.wait('r1', 'deploy', iso(T0 + 25_000), {until: iso(T0 + 30 * 60_000), defaultAnswer: 'go'});
  await tick();
  const note = screen[0];
  assert.match(note.body, /the step starts by itself\.$/);
  mine.end('r1', 'go', 'default');
  await tick(30 * 60_000);
  assert.ok(at() > T0 + 30 * 60_000);
  assert.deepEqual(screen.map((shown) => [shown.title, shown.tag, shown.actions]), [[WENT_ALONE, 'went:r1', undefined]], 'Go and Stop left the screen');
  assert.deepEqual([entry().read, entry().outcome, entry(WENT_ALONE).read], [true, undefined, false]);
  // Another device still shows the old notification.
  await press('go', note);
  assert.deepEqual([mine.state.acts, opened, entry().outcome], [[], ['/__harness/inbox'], 'defaultGo']);
  assert.doesNotMatch(Object.values(WAIT_TEXT).join(' '), /\u2014/);
});
