// Round 15 hardening (issue 147, item 8): "This run is gone." is said of a removed run only. The tries of an answer with a 404
// in the middle, and the answers that look like it and are not it: an agent that restarts, Missions switched off, a run
// that is not this person's.
import assert from 'node:assert/strict';
import test from 'node:test';
import {MORE_OVER, RUN_GONE, createWaits} from './waits.mjs';

const NOW = Date.parse('2026-11-12T11:00:00.000Z'), H = 3_600_000, iso = (ms) => new Date(ms).toISOString();
const asked = iso(NOW), waitId = `publish@${asked}`, ada = {login: 'ada'}, bob = {login: 'bob'};
const waiting = (id = 'run-1', revision = 4) => ({id, status: 'waiting', revision, wait: {stepId: 'publish', askedAt: asked, until: iso(NOW + H)}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});
/** An agent in small: `reads` and `acts` are what each reading and each ask answers, in turn (the last one again after that). */
function agent({reads = [{runs: [waiting()]}], acts = []}) {
  const log = [];
  const turn = (list, n) => list[Math.min(n, list.length - 1)];
  let read = 0, act = 0;
  const send = async ({method = 'GET', body}) => {
    if (method === 'GET') { log.push('read'); const out = turn(reads, read++); if (out instanceof Error) throw out; return {status: out.status ?? 200, body: Buffer.from(typeof out.raw === 'string' ? out.raw : JSON.stringify({archivedRuns: [], ...out}))}; }
    const sent = JSON.parse(body.toString('utf8')); log.push(`${sent.action}@${sent.revision}`);
    const out = turn(acts, act++); if (out instanceof Error) throw out;
    return {status: out.status, body: Buffer.from(typeof out.raw === 'string' ? out.raw : JSON.stringify(out.value ?? {}))};
  };
  return {log, send};
}
const CHANGED = {status: 409, value: {error: 'This item changed. Refresh before acting.'}}, GONE = {status: 404, value: {error: 'No such run.'}};
const gone = (error) => { assert.deepEqual([error.message, error.status, error.over], [RUN_GONE, 404, true]); return true; };

test('the run changed and was then removed between two tries: "This run is gone.", and nothing is asked a third time', async () => {
  for (const action of ['go', 'stop']) {
    const a = agent({reads: [{runs: [waiting('run-1', 4)]}, {runs: [waiting('run-1', 5)]}], acts: [CHANGED, GONE]});
    await assert.rejects(createWaits({dsh: () => a.send}).answer(ada, {runId: 'run-1', waitId, action}), gone);
    assert.deepEqual(a.log, ['read', `run.${action}@4`, 'read', `run.${action}@5`]);
  }
  // Twice changed, then removed at the third and last try.
  const third = agent({reads: [{runs: [waiting('run-1', 4)]}, {runs: [waiting('run-1', 5)]}, {runs: [waiting('run-1', 6)]}], acts: [CHANGED, CHANGED, GONE]});
  await assert.rejects(createWaits({dsh: () => third.send}).answer(ada, {runId: 'run-1', waitId, action: 'go'}), gone);
  assert.deepEqual(third.log, ['read', 'run.go@4', 'read', 'run.go@5', 'read', 'run.go@6']);
  const more = agent({reads: [{runs: [waiting('run-1', 4)]}, {runs: [waiting('run-1', 5)]}], acts: [CHANGED, GONE]});
  await assert.rejects(createWaits({dsh: () => more.send}).more(ada, {runId: 'run-1', waitId}), gone);
  assert.deepEqual(more.log, ['read', 'run.more@4', 'read', 'run.more@5']);
});

test('the run changed, and the next reading no longer has it: the wait is over, as for any run that is not there when read', async () => {
  const a = agent({reads: [{runs: [waiting()]}, {runs: []}], acts: [CHANGED]});
  assert.equal(await createWaits({dsh: () => a.send}).answer(ada, {runId: 'run-1', waitId, action: 'go'}), 'over');
  assert.deepEqual(a.log, ['read', 'run.go@4', 'read']);
  const more = agent({reads: [{runs: [waiting()]}, {runs: []}], acts: [CHANGED]});
  await assert.rejects(createWaits({dsh: () => more.send}).more(ada, {runId: 'run-1', waitId}), (error) => { assert.deepEqual([error.message, error.status, error.over], [MORE_OVER, 409, true]); return true; });
});

test('an agent that restarts in the middle is not a run that is gone: the ask can be tried again', async () => {
  const again = (text) => (error) => { assert.equal(error.message, text); assert.equal(error.status, 502); assert.equal(error.over, undefined); return true; };
  // The ask is cut, or what stands in front of the agent answers 404, 502 or 503 with a page or with its own words.
  for (const out of [new Error('ECONNREFUSED'), {status: 404, raw: 'Not Found'}, {status: 404, value: {error: 'Not found'}}, {status: 404, value: {error: 'no such run'}}, {status: 404, value: {error: ['No such run.']}}, {status: 502, raw: '<!doctype html><title>Starting</title>'}, {status: 503, value: {error: 'No such run.'}}]) {
    const a = agent({acts: [out]});
    await assert.rejects(createWaits({dsh: () => a.send}).answer(ada, {runId: 'run-1', waitId, action: 'stop'}), again('The answer did not go through. Try again in a moment.'));
    assert.equal(a.log.length, 2, 'asked once');
    const more = agent({acts: [out]});
    await assert.rejects(createWaits({dsh: () => more.send}).more(ada, {runId: 'run-1', waitId}), again('The hour more did not go through. Try again in a moment.'));
  }
  // The run changed, and the agent is away at the next reading (it answers 404 to everything while it starts).
  for (const second of [new Error('ECONNRESET'), {status: 404, raw: 'Not Found'}, {status: 404, value: {error: 'No such run.'}}]) {
    const a = agent({reads: [{runs: [waiting()]}, second], acts: [CHANGED]});
    await assert.rejects(createWaits({dsh: () => a.send}).answer(ada, {runId: 'run-1', waitId, action: 'go'}), again('The missions could not be read. Try again in a moment.'));
    assert.deepEqual(a.log, ['read', 'run.go@4', 'read']);
  }
});

test('Missions switched off, an agent that is not running, and a run of another person: nothing is asked about the run, and none is said to be gone', async () => {
  const a = agent({acts: [GONE]});
  let off = 'Missions is switched off by an admin.';
  const waits = createWaits({dsh: (user) => (user.login === 'ada' ? a.send : null), off: () => off});
  await assert.rejects(waits.answer(ada, {runId: 'run-1', waitId, action: 'go'}), (error) => error.status === 403 && error.message === off && error.over === undefined);
  await assert.rejects(waits.more(ada, {runId: 'run-1', waitId}), (error) => error.status === 403 && error.over === undefined);
  assert.deepEqual(a.log, []);
  off = null;
  // Bob's agent is not running: nothing is done, and nothing of Ada's agent is read for him.
  assert.equal(await waits.answer(bob, {runId: 'run-1', waitId, action: 'go'}), 'away');
  assert.deepEqual(await waits.more(bob, {runId: 'run-1', waitId}), {away: true});
  assert.deepEqual(a.log, []);
  // A run that is not in this person's own list (another person's): read, never asked about, and over.
  assert.equal(await waits.answer(ada, {runId: 'run-of-bob', waitId, action: 'stop'}), 'over');
  await assert.rejects(waits.more(ada, {runId: 'run-of-bob', waitId}), (error) => error.message === MORE_OVER && error.over === true);
  assert.deepEqual(a.log, ['read', 'read']);
});
