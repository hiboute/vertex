// Round 15: what a Notifications page left open reads to follow a wait answered or ended elsewhere. The reading of the inbox
// (GET /__harness/api/inbox with `x-harness-waits: 1`) says of each entry whose wait is over how it ended, in the words the page shows.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox, endedOf} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {WAIT_TEXT, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const me = {login: 'ada'}, WAIT = `publish@${iso(T0)}`;
const waitingRun = (id) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(T0 + 30 * 60_000), defaultAnswer: 'stop'}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});
const answered = (id, status, go, step = {}) => ({id, revision: 2, status, wait: null, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0, go: {askedAt: iso(T0), waitId: WAIT, ...go}, ...step}]});

test('the reading of an open page says how each wait ended, and asks the agent only while an entry still waits', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'inbox-ended-r25-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const w = {runs: ['open', 'stop', 'go', 'gone', 'kept', 'soon'].map(waitingRun), reads: 0, up: true, off: null};
  const dsh = () => (w.up ? async ({path}) => { w.reads++; return path === '/api/missions/state' ? {status: 200, body: Buffer.from(JSON.stringify({runs: w.runs}))} : {status: 404, body: Buffer.from('{}')}; } : null);
  const pwa = createPwa({waitMs: 3000, waits: createWaits({dsh, off: () => w.off}), inbox: {list: () => inbox.list('ada')}});
  const read = async (headers = {'x-harness-waits': '1'}) => {
    const out = {};
    await pwa.handle({method: 'GET', headers}, {writeHead(status) { out.status = status; }, end(text) { out.json = JSON.parse(String(text)); }}, {me, url: new URL('/__harness/api/inbox', 'https://harness.example'), trusted: false});
    assert.equal(out.status, 200);
    return Object.fromEntries(out.json.items.map((item) => [item.tag ?? item.wait?.runId ?? item.id, item.ended]));
  };
  const entry = (run) => inbox.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop.`, tag: `run:${run}`, waitId: WAIT});
  const ids = Object.fromEntries(['open', 'stop', 'go', 'gone', 'kept', 'soon'].map((run) => [run, entry(run).id]));
  inbox.add('ada', 'ada', {kind: 'answer', title: 'Answer', body: 'x', tag: 's1'});
  // Everything still waits: nothing has ended.
  assert.deepEqual(Object.values(await read()).filter(Boolean), []);
  assert.equal(w.reads, 1);
  // Elsewhere: Stop on one, Go on another (its step began), a run that is gone, an answer the inbox kept, and Go the runner has not looked at.
  w.runs = [waitingRun('open'), answered('stop', 'cancelled', {answer: 'stop'}), answered('go', 'running', {answer: 'go'}, {status: 'running', attempts: 1}), waitingRun('kept'), answered('soon', 'queued', {answer: 'go'})];
  inbox.settle('ada', ids.kept, 'stopped');
  assert.deepEqual(await read(), {open: undefined, stop: WAIT_TEXT.stopped, go: WAIT_TEXT.started, gone: WAIT_TEXT.over, kept: WAIT_TEXT.stopped, soon: undefined, [Object.keys(await read()).find((key) => !Object.hasOwn(ids, key))]: undefined});
  // A reading without the header (the app, the worker) is as it was: no `ended`, and the agent is not asked.
  const before = w.reads;
  assert.deepEqual(Object.values(await read({})).filter(Boolean), []);
  assert.equal(w.reads, before);
  // Their agent is not running: only what the inbox itself knows (an answer kept, a wait a reading of the gate saw closed).
  w.up = false;
  inbox.waitsSeen('ada', [{id: 'open', status: 'waiting', waitId: WAIT, waitUntil: iso(T0 + 30 * 60_000)}, {id: 'soon', status: 'waiting', waitId: WAIT}, {id: 'go', status: 'waiting', waitId: WAIT}, {id: 'gone', status: 'waiting', waitId: WAIT}]);
  const away = await read();
  assert.deepEqual([away.open, away.stop, away.go, away.gone, away.kept, away.soon], [undefined, WAIT_TEXT.over, undefined, undefined, WAIT_TEXT.stopped, undefined]);
  // Missions switched off: nothing is said of a wait with no answer kept, and the agent is not asked.
  w.up = true; w.off = 'Missions is switched off.';
  const reads = w.reads, off = await read();
  assert.deepEqual([off.stop, off.kept], [undefined, WAIT_TEXT.stopped]);
  assert.equal(w.reads, reads);
  // Every entry has its answer kept: the agent is not asked either.
  w.off = null;
  for (const id of Object.values(ids)) inbox.settle('ada', id, 'over');
  await read();
  assert.equal(w.reads, reads);
});

test('endedOf: an entry with no wait, and one whose wait is the open one, have not ended', () => {
  const open = Object.assign(new Map([['r1', WAIT]]), {answered: () => null, pending: () => false});
  assert.equal(endedOf({id: 'a', kind: 'answer'}, open, null), null);
  assert.equal(endedOf({wait: {runId: 'r1', waitId: WAIT}}, open, null), null);
  assert.equal(endedOf({wait: {runId: 'r1', waitId: 'other@x'}}, open, null), WAIT_TEXT.over);
  assert.equal(endedOf({wait: {runId: 'r1', waitId: WAIT}, outcome: 'defaultGo'}, null, null), WAIT_TEXT.defaultGo);
  assert.equal(endedOf(null, open, null), null);
});
