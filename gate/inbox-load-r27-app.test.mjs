// Round 16: the load of the Notifications page (`GET /__harness/inbox`) shares the one question to the person's agent that the
// readings of open pages share: a slow agent is asked once, and the page still draws within its bound.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createInbox} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const WAIT = `publish@${iso(T0)}`;
const waitingRun = (id) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(T0 + 30 * 60_000), defaultAnswer: 'stop'}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});
const until = async (what, message, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await delay(10)) if (await what()) return; assert.fail(message); };

async function setup(t, {waitMs, runs = {}}) {
  const root = await mkdtemp(join(tmpdir(), 'inbox-load-r27-app-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const asks = [];
  // An agent that answers only when the test lets it.
  const dsh = (user) => async ({path}) => { const one = {user: user.login, path}; asks.push(one); await new Promise((resolve) => { one.answer = resolve; }); return {status: 200, body: Buffer.from(JSON.stringify({runs: runs[user.login] ?? []}))}; };
  const pwa = createPwa({waitMs, waits: createWaits({dsh}), inbox: {list: (me) => inbox.list(me.login), read: () => 0, readAll: () => 0, get: (me, id) => inbox.get(me.login, id)}});
  const get = async (login, path, headers = {}) => {
    const out = {text: ''};
    await pwa.handle({method: 'GET', headers}, {writeHead(status) { out.status = status; }, end(text) { out.text = String(text ?? ''); }}, {me: {login}, url: new URL(path, 'https://harness.example'), trusted: false});
    return out;
  };
  const page = (login) => get(login, '/__harness/inbox'), read = (login) => get(login, '/__harness/api/inbox', {'x-harness-waits': '1'});
  const entry = (login, run) => inbox.add(login, login, {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop.`, tag: `run:${run}`, waitId: WAIT});
  return {asks, page, read, entry};
}

test('an agent that is slow to answer is asked once by the loads of the Notifications page and the readings of open pages together', async (t) => {
  const {asks, page, read, entry} = await setup(t, {waitMs: 40});
  entry('ada', 'r1');
  // A reading of a page left open has its question in flight; the page is loaded (a reload, a second tab), twice, and read again.
  await read('ada');
  for (const out of [await page('ada'), await page('ada')]) {
    // The page still draws within its bound, and says to open the app: nothing is known of the wait.
    assert.equal(out.status, 200);
    assert.match(out.text, /r1: say Go or Stop\./);
    assert.match(out.text, /Open the app to answer/);
    assert.doesNotMatch(out.text, /data-answer="go"/);
  }
  await read('ada');
  assert.equal(asks.length, 1, 'the agent still has the first question: a load does not ask it again');
  // The loads alone share one question too, and another person is not made to wait on it.
  entry('bob', 'r9');
  await page('bob'); await page('bob');
  assert.deepEqual(asks.map((one) => one.user), ['ada', 'bob']);
  // Once it answered, the next load asks again.
  for (const one of asks) one.answer();
  await delay(20);
  const next = page('ada');
  await until(() => asks.length === 3, 'the next load asks the agent again');
  asks[2].answer();
  assert.equal((await next).status, 200);
});

test('a load and a reading that wait on the same question both hear its answer: the page offers Go and Stop', async (t) => {
  const {asks, page, read, entry} = await setup(t, {waitMs: 20_000, runs: {ada: [waitingRun('r1')]}});
  entry('ada', 'r1');
  const reading = read('ada');
  await until(() => asks.length === 1, 'the reading asks the agent');
  const load = page('ada');
  // The load is given time to ask on its own, which it must not do.
  await delay(50);
  assert.equal(asks.length, 1, 'the load waits on the question of the reading');
  asks[0].answer();
  const [out, got] = [await load, JSON.parse((await reading).text)];
  assert.equal(out.status, 200);
  assert.match(out.text, /data-answer="go"/);
  assert.match(out.text, /data-answer="stop"/);
  assert.equal(got.items[0].ended, undefined, 'the wait is open for the reading too');
  assert.equal(asks.length, 1);
});
