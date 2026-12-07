// "A mission step started by itself" told late (the run could not be read at first) must not take
// the place of the next wait of the same run: that one is still open, with its Go and Stop.
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {WENT_ALONE, WORKER, createPushGate, decrypt} from './push.mjs';

const T0 = Date.parse('2026-11-11T10:00:00Z'), iso = (ms) => new Date(ms).toISOString();
const UNTIL = T0 + 30 * 60_000;
const run = (id, status, more = {}) => ({id, name: `Run ${id}`, status, createdAt: iso(T0 - 3_600_000), ...more});
const waiting = (id, more = {}) => run(id, 'waiting', {waitId: 'publish@1', waitTitle: 'Publish', waitUntil: iso(UNTIL), waitDefault: 'go', ...more});
const feedOf = (at, ...runs) => ({pending: [], running: [], runs, at: iso(at)});

test('told after the next wait of the run was told, it leaves that wait unread in the inbox and names the wait it ends', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'push-went-alone-r16-'));
  let clock = T0, feed = feedOf(T0, run('r1', 'running')), answer = null;
  const ada = {id: 1, login: 'ada'}, calls = [];
  const gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => clock, everyMs: 0,
    send: async (url, request) => { calls.push(request); return 201; }, wentAlone: async () => answer, people: () => [{user: ada, feed: async () => feed}]});
  t.after(async () => { await gate.idle(); gate.dispose(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const phone = {ecdh, auth: randomBytes(16).toString('base64url')};
  await gate.subscribe(ada, {endpoint: 'https://fcm.googleapis.com/send/abc', keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: phone.auth}}, 'Phone');
  const entries = () => gate.inbox.list(ada).map((entry) => `${entry.title} | ${entry.wait?.waitId ?? ''} | ${entry.read ? 'read' : 'unread'}`).sort();
  const next = async (...runs) => { clock += 20_000; feed = feedOf(clock, ...runs); await gate.tick(); };
  await gate.tick();
  await next(waiting('r1'));
  assert.deepEqual(entries(), ['A mission waits for you | publish@1 | unread']);
  // The limit passed, the step ran and the run already waits before its next step. The run cannot be read now.
  clock = UNTIL;
  const second = waiting('r1', {waitId: 'deploy@2', waitTitle: 'Deploy', waitUntil: iso(UNTIL + 3_600_000)});
  await next(second);
  assert.deepEqual(entries(), ['A mission waits for you | deploy@2 | unread']);
  // Now it can: the step that started by itself is told, and the wait that is open stays as it was.
  answer = true; calls.length = 0;
  await next(second);
  assert.deepEqual(entries(), ['A mission step started by itself |  | unread', 'A mission waits for you | deploy@2 | unread']);
  const pushed = calls.map((call) => JSON.parse(decrypt(phone, call.body)));
  assert.deepEqual(pushed.map((notice) => [notice.title, notice.closes, notice.closesWait]), [[WENT_ALONE, 'run:r1', 'publish@1']]);
  // And that second wait still tells when its own step starts by itself.
  clock = UNTIL + 3_600_000;
  await next(run('r1', 'running'));
  assert.deepEqual(entries(), ['A mission step started by itself |  | unread', 'A mission waits for you | deploy@2 | read']);
});

test('on the device, only the notification of the wait that ended goes: a later wait of the run keeps its Go and Stop', async () => {
  const handlers = {}, closed = [];
  const onScreen = [{tag: 'run:r1', data: {waitId: 'deploy@2'}, close() { closed.push('deploy@2'); }}];
  const self = {addEventListener: (name, handler) => { handlers[name] = handler; }, skipWaiting() {}, Notification: {maxActions: 2},
    registration: {showNotification: async () => {}, getNotifications: async ({tag}) => onScreen.filter((note) => note.tag === tag)}, clients: {claim: async () => {}}};
  new Function('self', WORKER)(self);
  const push = async (notice) => { const waits = []; handlers.push({data: {json: () => notice}, waitUntil: (promise) => waits.push(promise)}); await Promise.all(waits); };
  const went = {kind: 'mission_waiting', title: WENT_ALONE, body: 'Run r1', tag: 'went:r1', panel: 'missions', closes: 'run:r1', closesWait: 'publish@1'};
  await push(went);
  assert.deepEqual(closed, [], 'the wait that is open stays on the screen');
  onScreen.push({tag: 'run:r1', data: {waitId: 'publish@1'}, close() { closed.push('publish@1'); }});
  await push(went);
  assert.deepEqual(closed, ['publish@1']);
});
