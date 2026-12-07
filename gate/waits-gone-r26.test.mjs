// Round 15 hardening (issue 147, item 8): what is kept of a run that is gone. After "This run is gone." the entry of the inbox
// is dealt with: it is read, says "This run is gone." again when the page is loaded or read again (not "The wait was already
// over."), and a second tap or a button of the notification hears the same without asking the agent.
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {createInbox} from './inbox.mjs';
import {createPwa} from './pwa.mjs';
import {RUN_GONE, WAIT_TEXT, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-12T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const me = {login: 'ada'}, WAIT = `publish@${iso(T0)}`;
const waitingRun = (id, more = {}) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(Date.now() + 30 * 60_000), ...more}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});

/** The gate in small: the inbox as it is kept, and an agent whose runs are `w.runs`; an ask about a run in `w.vanish` removes it first, as the missions do. */
async function gate(t, runIds) {
  const root = await mkdtemp(join(tmpdir(), 'waits-gone-r26-'));
  const inbox = createInbox({storagePath: join(root, 'inbox.json')});
  t.after(async () => { await inbox.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const w = {runs: runIds.map((id) => waitingRun(id)), vanish: new Set(), log: []};
  const dsh = () => async ({method = 'GET', path, body}) => {
    if (method === 'GET') { w.log.push('read'); return path === '/api/missions/state' ? {status: 200, body: Buffer.from(JSON.stringify({runs: w.runs, archivedRuns: []}))} : {status: 404, body: Buffer.from('{}')}; }
    const sent = JSON.parse(body.toString('utf8')); w.log.push(sent.action);
    if (w.vanish.has(sent.id)) w.runs = w.runs.filter((run) => run.id !== sent.id);
    if (!w.runs.some((run) => run.id === sent.id)) return {status: 404, body: Buffer.from(JSON.stringify({error: 'No such run.'}))};
    return {status: 500, body: Buffer.from('{}')};
  };
  const pwa = createPwa({waitMs: 3000, waits: createWaits({dsh}), inbox: {list: () => inbox.list('ada'), get: (user, id) => inbox.get('ada', id), settle: (user, id, outcome) => inbox.settle('ada', id, outcome), read: (user, what) => inbox.read('ada', what), readAll: () => inbox.readAll('ada')}});
  const ask = async (method, path, body, headers = {}) => {
    const out = {};
    const req = {method, headers, async* [Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)); }};
    await pwa.handle(req, {writeHead(status) { out.status = status; }, end(text) { out.text = String(text); }}, {me, url: new URL(path, 'https://harness.example'), trusted: true});
    try { out.json = JSON.parse(out.text); } catch { /* a page */ }
    return out;
  };
  const ids = Object.fromEntries(runIds.map((run) => [run, inbox.add('ada', 'ada', {kind: 'mission_waiting', title: 'A mission waits for you', body: `${run}: say Go or Stop.`, tag: `run:${run}`, waitId: WAIT}).id]));
  return {inbox, w, ask, ids, post: (body) => ask('POST', '/__harness/api/inbox', body)};
}

test('after "This run is gone." the entry is kept as dealt with: read, and it says the same when loaded or read again', async (t) => {
  const {inbox, w, ask, ids, post} = await gate(t, ['bygo', 'bystop', 'bymore', 'far']);
  assert.equal(WAIT_TEXT.gone, RUN_GONE);
  for (const [run, action] of [['bygo', 'go'], ['bystop', 'stop'], ['bymore', 'more']]) {
    w.vanish.add(run);
    const out = await post({action, id: ids[run]});
    // What the page and the worker hear is as before: refused in words, and over.
    assert.deepEqual([out.status, out.json], [404, {error: RUN_GONE, over: true}], action);
    const entry = inbox.get('ada', ids[run]);
    assert.equal(entry.outcome, 'gone', action);
    assert.equal(entry.read, true, `${action}: it was dealt with`);
  }
  assert.deepEqual(inbox.list('ada').filter((entry) => !entry.read).map((entry) => entry.wait.runId), ['far'], 'only the wait that is still open is unread');
  // The page loaded again: each of the three says that its run is gone, and offers nothing.
  const page = (await ask('GET', '/__harness/inbox')).text;
  assert.equal(page.split(`role="status">${RUN_GONE}<`).length - 1, 3);
  assert.doesNotMatch(page, /The wait was already over\./);
  // A page left open reads how each wait ended: the same words.
  const read = await ask('GET', '/__harness/api/inbox', null, {'x-harness-waits': '1'});
  assert.deepEqual(Object.fromEntries(read.json.items.map((item) => [item.wait.runId, item.ended])), {bygo: RUN_GONE, bystop: RUN_GONE, bymore: RUN_GONE, far: undefined});
  // Asked again (a second tap, a button of the notification): what was kept, and the agent is not asked.
  w.log.length = 0;
  for (const action of ['go', 'stop']) assert.deepEqual((await post({action, id: ids.bygo})).json, {outcome: 'gone', text: RUN_GONE, unread: 1});
  const more = await post({action: 'more', id: ids.bymore});
  assert.deepEqual([more.status, more.json.over, more.json.outcome, more.json.text], [409, true, 'gone', RUN_GONE]);
  assert.deepEqual(w.log, []);
});

test('an answer that did not go through for another reason keeps nothing: the entry still waits, unread', async (t) => {
  const {inbox, ids, post} = await gate(t, ['busy']);
  const out = await post({action: 'go', id: ids.busy});
  assert.deepEqual([out.status, out.json], [502, {error: 'The answer did not go through. Try again in a moment.'}]);
  const entry = inbox.get('ada', ids.busy);
  assert.deepEqual([entry.outcome, entry.read], [undefined, false]);
});
