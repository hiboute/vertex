// Round 14: the refusal of An hour more for a wait that is over says so in a way the Notifications page can read (`over`),
// with what was answered to the wait when the inbox kept it. The other refusals (asked twice, the missions unreadable) do not.
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {MORE_OVER, WAIT_TEXT, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const me = {login: 'ada'};
const waitingRun = (id, more) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(T0 + 30 * 60_000), defaultAnswer: 'stop', ...(more ? {more: {at: iso(T0)}} : {})}, steps: [{id: 'publish', title: 'Publish'}]});

test('An hour more for a wait that is over: refused with `over`, by the missions read now and by the answer the inbox kept', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'waits-over-r23-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json'), now: () => T0});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const w = {runs: [waitingRun('r1'), waitingRun('r2'), waitingRun('r3', true)], fail: false, posts: 0};
  const dsh = () => async ({method = 'GET', path}) => {
    if (method === 'POST') { w.posts++; return {status: 409, body: Buffer.from(JSON.stringify({error: 'An hour more was already asked for this wait.'}))}; }
    return w.fail || path !== '/api/missions/state' ? {status: 500, body: Buffer.from('{}')} : {status: 200, body: Buffer.from(JSON.stringify({runs: w.runs}))};
  };
  const waits = createWaits({dsh});
  const pwa = createPwa({waitMs: 3000, waits, inbox: {list: () => inbox.list('ada'), get: (_, id) => inbox.get('ada', id), settle: (_, id, outcome) => inbox.settle('ada', id, outcome)}});
  const post = async (body) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {method: 'POST', headers: {}}), out = {};
    await pwa.handle(req, {writeHead(status) { out.status = status; }, end(text) { out.json = JSON.parse(String(text)); }}, {me, url: new URL('/__harness/api/inbox', 'https://harness.example'), trusted: true});
    return out;
  };
  const entry = (run) => inbox.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop.`, tag: `run:${run}`, waitId: `publish@${iso(T0)}`});
  const one = entry('r1'), two = entry('r2'), three = entry('r3');
  // The run ended elsewhere: the missions no longer have this wait open.
  w.runs = w.runs.map((run) => (run.id === 'r1' ? {...run, status: 'cancelled', wait: null} : run));
  await assert.rejects(waits.more(me, {runId: 'r1', waitId: one.wait.waitId}), (error) => error.status === 409 && error.over === true && error.message === MORE_OVER);
  assert.deepEqual(await post({action: 'more', id: one.id}), {status: 409, json: {error: MORE_OVER, over: true}});
  // The answer was kept by the inbox (another tab said Stop): the refusal says what that answer did.
  inbox.settle('ada', two.id, 'stopped');
  assert.deepEqual(await post({action: 'more', id: two.id}), {status: 409, json: {error: MORE_OVER, over: true, outcome: 'stopped', text: WAIT_TEXT.stopped}});
  assert.equal(w.posts, 0, 'nothing is asked of the missions for a wait that is over');
  // A wait that is still open and was given its hour already: refused in the words of the missions, and not as over.
  const twice = await post({action: 'more', id: three.id});
  assert.deepEqual(twice, {status: 409, json: {error: 'An hour more was already asked for this wait.'}});
  // The missions cannot be read: nothing is known, the buttons must stay.
  w.fail = true;
  const unread = await post({action: 'more', id: three.id});
  assert.equal(unread.status, 502); assert.equal(Object.hasOwn(unread.json, 'over'), false);
  // Go and Stop are untouched by this: an entry with no wait is still a 404 with no `over`.
  const plain = inbox.add('ada', 'ada', {kind: 'answer', title: 'Answer', body: 'x', tag: 's1'});
  assert.deepEqual(await post({action: 'more', id: plain.id}), {status: 404, json: {error: 'This notification has no wait to answer.'}});
});
