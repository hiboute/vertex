// Round 14 hunt: An hour more refused by the missions themselves because the wait ended between the gate's reading and its ask
// (the limit passed and this very ask ended the wait, or an answer won) is `over` too: the page must take the three buttons away.
import assert from 'node:assert/strict';
import test from 'node:test';
import {MORE_OVER, createWaits} from './waits.mjs';

const T0 = Date.parse('2026-11-11T09:00:00.000Z'), iso = (ms) => new Date(ms).toISOString();
const me = {login: 'ada'};
const waitingRun = (id) => ({id, revision: 1, status: 'waiting', wait: {stepId: 'publish', askedAt: iso(T0), until: iso(T0 + 30 * 60_000), defaultAnswer: 'stop'}, steps: [{id: 'publish', title: 'Publish'}]});
const waitId = `publish@${iso(T0)}`;
const PASSED = 'The time to answer had passed: the wait ended as not approved, and the step was not started.';

/** A dsh whose missions refuse the hour in words; `ends` says whether the refusal ended the wait, `fail` whether the reading after it fails. */
function agent({error, ends, fail = false}) {
  const w = {run: waitingRun('r1'), posts: 0, reads: 0};
  const dsh = () => async ({method = 'GET', path}) => {
    if (method === 'POST') { w.posts++; if (ends) w.run = {...w.run, status: 'failed', wait: null}; return {status: 409, body: Buffer.from(JSON.stringify({error}))}; }
    w.reads++;
    return path !== '/api/missions/state' || (fail && w.posts) ? {status: 500, body: Buffer.from('{}')} : {status: 200, body: Buffer.from(JSON.stringify({runs: [w.run]}))};
  };
  return {w, waits: createWaits({dsh})};
}

test('An hour more refused by the missions for a wait their refusal ended: `over`, in their words', async () => {
  for (const error of [PASSED, MORE_OVER, 'The time to answer had passed: the step started by itself (Go by default).']) {
    const {w, waits} = agent({error, ends: true});
    await assert.rejects(waits.more(me, {runId: 'r1', waitId}), (thrown) => thrown.status === 409 && thrown.message === error && thrown.over === true, error);
    assert.equal(w.posts, 1);
  }
});

test('An hour more refused by the missions while the wait stays open (asked twice), or when nothing can be read after: not `over`', async () => {
  const twice = agent({error: 'An hour more was already asked for this wait.', ends: false});
  await assert.rejects(twice.waits.more(me, {runId: 'r1', waitId}), (thrown) => thrown.status === 409 && thrown.over !== true && thrown.message === 'An hour more was already asked for this wait.');
  const unread = agent({error: PASSED, ends: true, fail: true});
  await assert.rejects(unread.waits.more(me, {runId: 'r1', waitId}), (thrown) => thrown.status === 409 && thrown.over !== true && thrown.message === PASSED);
});
