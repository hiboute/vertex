// Round 15 (issue 147, item 8), what the gate says of a run that is gone: Go, Stop or An hour more whose run was removed between
// the reading and the ask (404 "No such run." from the missions) is refused with "This run is gone." and `over: true`, in place
// of "did not go through". Any other 404 says what it said before.
import assert from 'node:assert/strict';
import test from 'node:test';
import {RUN_GONE, createWaits} from './waits.mjs';

const NOW = Date.parse('2026-11-12T11:00:00.000Z'), H = 3_600_000, iso = (ms) => new Date(ms).toISOString();
const asked = iso(NOW), waitId = `publish@${asked}`, ada = {login: 'ada'};
const waiting = (wait = {}) => ({id: 'run-1', status: 'waiting', revision: 4, wait: {stepId: 'publish', askedAt: asked, until: iso(NOW + H), ...wait}, steps: [{id: 'publish', title: 'Publish', status: 'pending', attempts: 0}]});
/** A person's agent in small: every reading finds the run waiting, and `act(body)` is what an ask answers (`{status, value}`). */
function agent(act) {
  const log = [];
  const send = async ({method = 'GET', body}) => {
    if (method === 'GET') { log.push('read'); return {status: 200, body: Buffer.from(JSON.stringify({runs: [waiting()], archivedRuns: []}))}; }
    const sent = JSON.parse(body.toString('utf8')); log.push(sent.action);
    const out = await act(sent);
    return {status: out.status, body: Buffer.from(typeof out.raw === 'string' ? out.raw : JSON.stringify(out.value ?? {}))};
  };
  return {log, waits: createWaits({dsh: () => send})};
}

test('Go, Stop and An hour more on a run removed while the ask was on its way: "This run is gone.", with over, asked once', async () => {
  const gone = (error) => { assert.equal(error.message, RUN_GONE); assert.equal(error.message, 'This run is gone.'); assert.equal(error.status, 404); assert.equal(error.over, true); return true; };
  for (const action of ['go', 'stop']) {
    const {log, waits} = agent(() => ({status: 404, value: {error: 'No such run.'}}));
    await assert.rejects(waits.answer(ada, {runId: 'run-1', waitId, action}), gone);
    assert.deepEqual(log, ['read', `run.${action}`]);
  }
  const {log, waits} = agent(() => ({status: 404, value: {error: 'No such run.'}}));
  await assert.rejects(waits.more(ada, {runId: 'run-1', waitId}), gone);
  assert.deepEqual(log, ['read', 'run.more']);
});

test('any other answer that is not a refusal in words keeps its sentence, and is not over', async () => {
  for (const out of [{status: 404, value: {}}, {status: 404, raw: '<!doctype html>Not found'}, {status: 404, value: {error: 'No such mission.'}}, {status: 500, value: {error: 'No such run.'}}, {status: 502, raw: ''}]) {
    const {waits} = agent(() => out);
    await assert.rejects(waits.answer(ada, {runId: 'run-1', waitId, action: 'go'}), (error) => { assert.equal(error.message, 'The answer did not go through. Try again in a moment.'); assert.equal(error.status, 502); assert.equal(error.over, undefined); return true; });
    await assert.rejects(waits.more(ada, {runId: 'run-1', waitId}), (error) => { assert.equal(error.message, 'The hour more did not go through. Try again in a moment.'); assert.equal(error.over, undefined); return true; });
  }
});
