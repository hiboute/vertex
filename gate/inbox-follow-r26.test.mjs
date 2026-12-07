// Round 15 hardening: the reading of a Notifications page left open (`x-harness-waits: 1`): who it answers, what it costs
// with an agent that is slow to answer, and that it changes nothing that is kept.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createInbox} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {WAIT_TEXT, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const WAIT = `publish@${iso(T0)}`;
const waitingRun = (id) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(T0 + 30 * 60_000), defaultAnswer: 'stop'}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});
const until = async (what, message, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await delay(10)) if (await what()) return; assert.fail(message); };

async function setup(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'inbox-follow-r26-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const w = {asks: [], started: 0, kept: 0, ...options};
  // An agent that answers only when the test lets it.
  const dsh = (user) => async ({path}) => { const one = {user: user.login, path}; w.asks.push(one); await new Promise((resolve) => { one.answer = resolve; }); return {status: 200, body: Buffer.from(JSON.stringify({runs: w.runs?.[user.login] ?? []}))}; };
  const list = (me) => inbox.list(me.login);
  const counted = (name) => (...args) => { w.kept++; return inbox[name](...args.map((arg) => arg?.login ?? arg)); };
  const pwa = createPwa({waitMs: w.waitMs ?? 40, waits: createWaits({dsh}), inbox: {list, read: counted('read'), readAll: counted('readAll'), settle: counted('settle'), reread: counted('reread'), moved: counted('moved'), get: (me, id) => inbox.get(me.login, id)}});
  const read = async (login, headers = {'x-harness-waits': '1'}) => {
    const out = {};
    await pwa.handle({method: 'GET', headers}, {writeHead(status) { out.status = status; }, end(text) { out.json = JSON.parse(String(text)); }}, {me: login ? {login} : null, url: new URL('/__harness/api/inbox', 'https://harness.example'), trusted: false});
    return out;
  };
  const entry = (login, run) => inbox.add(login, login, {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop.`, tag: `run:${run}`, waitId: WAIT});
  return {inbox, w, read, entry};
}

test('an agent that is slow to answer is asked once, not once more at each reading of an open page', async (t) => {
  const {w, read, entry} = await setup(t);
  entry('ada', 'r1');
  // Three readings (20 seconds apart on a page, or three tabs): each gives up after its bound and says nothing of the wait.
  for (let i = 0; i < 3; i++) {
    const out = await read('ada');
    assert.equal(out.status, 200);
    assert.equal(out.json.items[0].ended, undefined);
  }
  assert.equal(w.asks.length, 1, 'the agent still has the first question: it is not asked again');
  // Another person is asked of their own agent, not made to wait on this one.
  entry('bob', 'r9');
  await read('bob');
  assert.deepEqual(w.asks.map((one) => one.user), ['ada', 'bob']);
  // Once it answered, the next reading asks again, and hears what is true then.
  for (const one of w.asks) one.answer();
  await delay(20);
  const next = read('ada');
  await until(() => w.asks.length === 3, 'the next reading asks the agent again');
  w.asks[2].answer();
  assert.equal((await next).json.items[0].ended, WAIT_TEXT.over);
});

test('the reading with the header is for the person who signed in, of their own entries, and changes nothing that is kept', async (t) => {
  const {inbox, w, read, entry} = await setup(t, {waitMs: 3000, runs: {ada: [waitingRun('r1')], bob: []}});
  const mine = entry('ada', 'r1'), theirs = entry('bob', 'r1');
  assert.equal((await read(null)).status, 401);
  assert.equal(w.asks.length, 0, 'nobody signed in: no agent is asked');
  const before = JSON.stringify([inbox.list('ada'), inbox.list('bob')]);
  const ada = read('ada');
  await until(() => w.asks.length === 1, 'the agent of the person is asked');
  w.asks[0].answer();
  const got = (await ada).json;
  assert.deepEqual(got.items.map((item) => item.id), [mine.id]);
  assert.equal(got.items[0].ended, undefined, 'her wait is open');
  const bob = read('bob');
  await until(() => w.asks.length === 2, 'his own agent is asked');
  w.asks[1].answer();
  const his = (await bob).json;
  assert.deepEqual(his.items.map((item) => [item.id, item.ended]), [[theirs.id, WAIT_TEXT.over]], 'the same run id at another person says nothing of hers');
  assert.deepEqual(w.asks.map((one) => [one.user, one.path]), [['ada', '/api/missions/state'], ['bob', '/api/missions/state']], 'only the state is read: nothing is posted');
  assert.equal(JSON.stringify([inbox.list('ada'), inbox.list('bob')]), before, 'nothing kept changed: unread stays unread');
  assert.equal(w.kept, 0);
});
