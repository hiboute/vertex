// Round 13 bug hunt: the seams between the first reading that cannot read the missions (told at once since round 13), the waits
// that ended while nobody read the feed, and the steps of one run that started by themselves (read from the run itself).
import assert from 'node:assert/strict';
import {createECDH, randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createPushGate} from './push.mjs';

const MIN = 60_000, T0 = Date.parse('2026-11-11T09:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const ada = {id: 1, login: 'ada'};
const ALONE = 'A mission step started by itself', OPEN = 'A mission waits for you', ENDED = 'A mission stopped: nobody said Go in time';
// A run as the feed gives it (workbench/index.js `feedView`).
const going = (id) => ({id, name: `Release ${id}`, status: 'running', createdAt: iso(T0 - 5 * MIN)});
const waiting = (id, step, asked, minutes, answer = 'go') => ({...going(id), status: 'waiting', waitId: `${step}@${iso(asked)}`, waitTitle: step, waitUntil: iso(asked + minutes * MIN), waitDefault: answer});
const expired = (id) => ({...going(id), status: 'cancelled', expired: true});

async function world(t, {alone = () => []} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'waits-seams-r22-'));
  const w = {clock: T0 - MIN, feed: {runs: []}, pushes: 0, gates: []};
  w.start = () => {
    w.gate = createPushGate({storagePath: join(root, 'push.json'), subject: 'https://harness.example', now: () => w.clock, everyMs: 0,
      wentAlone: async () => true, aloneOf: async (user, {runId}) => alone(runId),
      send: async () => { w.pushes++; return 201; }, people: () => [{user: ada, feed: async () => ({at: iso(w.clock), runs: [], ...w.feed})}]});
    w.gates.push(w.gate);
  };
  w.restart = async () => { await w.gate.idle(); w.gate.dispose(); w.start(); };
  w.start();
  t.after(async () => { for (const gate of w.gates) { gate.dispose(); await gate.idle(); } await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  await w.gate.subscribe(ada, {endpoint: 'https://fcm.googleapis.com/send/abc', keys: {p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url')}}, 'Phone');
  w.at = (ms, feed, {front = false} = {}) => { w.clock = ms; w.feed = feed; if (front) w.gate.seen('ada'); return w.gate.tick(); };
  w.titled = (title) => w.gate.inbox.list(ada).filter((entry) => entry.title === title).map((entry) => entry.body).sort();
  return w;
}
const UNREAD = {runsFailed: true};

for (const answer of ['go', 'stop']) test(`a wait whose limit passes after a restart, while the missions cannot be read, is told by the first reading that reads them (${answer} by default)`, async (t) => {
  const w = await world(t);
  await w.at(T0 - MIN, {runs: [going('r1')]});
  await w.at(T0 + 1000, {runs: [waiting('r1', 'Build', T0, 30, answer)]});
  assert.deepEqual(w.titled(OPEN).length, 1);
  await w.restart();
  // The gate is back one minute before the limit, and the missions cannot be read for two minutes.
  await w.at(T0 + 29 * MIN, UNREAD);
  await w.at(T0 + 30 * MIN, UNREAD);
  assert.equal(w.pushes, 1);
  // Read again: the limit has passed meanwhile, and the wait is over.
  await w.at(T0 + 31 * MIN, {runs: [answer === 'go' ? going('r1') : expired('r1')]}, {front: true});
  assert.deepEqual(w.titled(answer === 'go' ? ALONE : ENDED), [answer === 'go' ? 'Release r1: nobody answered in time, so the step "Build" started (Go by default).' : 'Release r1']);
  assert.equal(w.pushes, 2);
  // Once.
  await w.at(T0 + 32 * MIN, {runs: [answer === 'go' ? going('r1') : expired('r1')]});
  await w.restart(); await w.at(T0 + 33 * MIN, {runs: [answer === 'go' ? going('r1') : expired('r1')]});
  assert.equal(w.pushes, 2);
});

test('a wait still open when the missions are read again after a restart is not told as ended', async (t) => {
  const w = await world(t);
  await w.at(T0 - MIN, {runs: [going('r1')]});
  await w.at(T0 + 1000, {runs: [waiting('r1', 'Build', T0, 30)]});
  await w.restart();
  await w.at(T0 + 10 * MIN, UNREAD);
  await w.at(T0 + 11 * MIN, {runs: [waiting('r1', 'Build', T0, 30)]});
  assert.equal(w.pushes, 1); assert.deepEqual(w.titled(ALONE), []);
  // It then ends under the gate's eyes, and is told once.
  await w.at(T0 + 31 * MIN, {runs: [going('r1')]});
  assert.equal(w.titled(ALONE).length, 1); assert.equal(w.pushes, 2);
});

for (const unreadFirst of [false, true]) test(`a wait left for later that ran out during a restart is told with the app in front${unreadFirst ? ', also when the first reading could not read the missions' : ''}`, async (t) => {
  const w = await world(t);
  await w.at(T0 - MIN, {runs: [going('r6')]});
  // Five approvals and one wait in one reading: the wait has no place, and is left for later.
  const pending = [1, 2, 3, 4, 5].map((n) => ({id: `ask${n}`, kind: 'approval', title: `Approve ${n}`, message: 'A command waits.', sessionId: `s${n}`}));
  await w.at(T0 + 1000, {pending, runs: [waiting('r6', 'Build', T0, 30, 'stop')]});
  assert.equal(w.pushes, 5); assert.deepEqual(w.titled(OPEN), []);
  await w.restart();
  if (unreadFirst) await w.at(T0 + 31 * MIN, UNREAD, {front: true});
  await w.at(T0 + 31 * MIN + 20_000, {runs: [expired('r6')]}, {front: true});
  assert.deepEqual(w.titled(ENDED), ['Release r6']);
});

test('a step told late and a later step of the same run that started under the eyes of the gate, in one reading: the second is not told again by the next reading', async (t) => {
  const build = (id) => `Build@${iso(T0)}`, B = T0 + 35 * MIN;
  const w = await world(t, {alone: (runId) => (runId === 'r6' ? [{waitId: build(), asked: T0, at: T0 + 30 * MIN + 5000, title: 'Build'}, {waitId: `Publish@${iso(B)}`, asked: B, at: B + 20 * MIN + 5000, title: 'Publish'}] : [])});
  const ids = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
  await w.at(T0 - MIN, {runs: ids.map(going)});
  // Six runs wait at once: five are told, the sixth by the next reading.
  await w.at(T0 + 1000, {runs: ids.map((id) => waiting(id, 'Build', T0, 30))});
  await w.at(T0 + 21_000, {runs: ids.map((id) => waiting(id, 'Build', T0, 30))});
  assert.equal(w.pushes, 6);
  await w.restart();
  // Back at 09:40: every Build started by itself at 09:30, and the sixth run waits before Publish since 09:35 (20 minutes, Go by default).
  const after = [...ids.slice(0, 5).map(going), waiting('r6', 'Publish', B, 20)];
  await w.at(T0 + 40 * MIN, {runs: after});
  // Five at a reading: the Build of the sixth run is left for the next one.
  assert.equal(w.titled(ALONE).length, 5); assert.equal(w.pushes, 11);
  // 09:56: Publish started by itself at 09:55, seen by this reading, which also tells the Build left for later.
  await w.at(T0 + 56 * MIN, {runs: ids.map(going)});
  assert.equal(w.titled(ALONE).length, 7);
  const told = w.pushes;
  for (const ms of [20_000, 40_000, 60_000]) await w.at(T0 + 56 * MIN + ms, {runs: ids.map(going)});
  assert.equal(w.pushes, told, 'nothing is told twice');
  assert.equal(w.titled(ALONE).length, 7);
});
