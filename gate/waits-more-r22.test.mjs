// Round 13 hardening: An hour more as the gate asks it of a person's missions (gate/waits.mjs `more`), on the paths between its
// reading and its ask: a run that changed meanwhile is read once more, a run that keeps changing is said busy, an agent that
// stops or answers badly is said so, and nothing is asked when the wait is not the open one, the ids are wrong or Missions is off.
import assert from 'node:assert/strict';
import test from 'node:test';
import {MORE_OVER, createWaits} from './waits.mjs';

const ada = {login: 'ada', role: 'member'}, NOW = Date.parse('2026-11-12T11:00:00.000Z'), H = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const asked = iso(NOW), waitId = `publish@${asked}`;
const waiting = (more = {}) => ({id: 'run-1', revision: 4, status: 'waiting', wait: {stepId: 'publish', askedAt: asked, until: iso(NOW + H), limitMinutes: 60, ...more}, steps: [{id: 'publish', title: 'Publish'}]});
const CHANGED = 'This item changed. Refresh before acting.';

/** A person's agent in small: `runs()` is what each reading finds, `act(body, n)` what the nth ask answers (`{status, value}`), or throws. */
function agent({runs, act}) {
  const log = [];
  let asks = 0;
  const send = async ({method = 'GET', path, body}) => {
    if (method === 'GET') { log.push('read'); const found = await runs(log.filter((one) => one === 'read').length); return {status: 200, body: Buffer.from(JSON.stringify({runs: found, archivedRuns: []}))}; }
    const sent = JSON.parse(body.toString('utf8'));
    log.push(`${sent.action} ${sent.id} ${sent.revision}`); assert.equal(path, '/api/missions/act');
    const out = await act(sent, ++asks);
    return {status: out.status, body: Buffer.from(typeof out.raw === 'string' ? out.raw : JSON.stringify(out.value ?? {}))};
  };
  return {log, waits: createWaits({dsh: (user) => (user.login === 'ada' ? send : null)})};
}
const refused = (status, message) => (error) => { assert.equal(error.message, message); assert.equal(error.status, status); return true; };

test('An hour more: a run that changed between the reading and the ask is read once more, and asked with what it is at then', async () => {
  let revision = 4;
  const {log, waits} = agent({
    runs: () => [{...waiting(), revision}],
    act: (body, n) => { if (n === 1) { revision = 5; return {status: 409, value: {error: CHANGED}}; } return {status: 200, value: {run: {...waiting({until: iso(NOW + 2 * H), more: {at: iso(NOW), minutes: 60}}), revision: 6}, more: {until: iso(NOW + 2 * H)}}}; },
  });
  assert.deepEqual(await waits.more(ada, {runId: 'run-1', waitId}), {limit: {until: iso(NOW + 2 * H), answer: 'stop', movedAt: iso(NOW)}});
  assert.deepEqual(log, ['read', 'run.more run-1 4', 'read', 'run.more run-1 5']);
});

test('An hour more: a run that changes at every ask is said busy after two asks, and the wait that closed meanwhile is said over', async () => {
  const busy = agent({runs: () => [waiting()], act: () => ({status: 409, value: {error: CHANGED}})});
  await assert.rejects(busy.waits.more(ada, {runId: 'run-1', waitId}), refused(409, 'This run is busy. Try again in a moment.'));
  assert.equal(busy.log.filter((one) => one.startsWith('run.more')).length, 2, 'asked twice, not more');
  // Changed because Go was said: the second reading finds no open wait, and nothing more is asked.
  const gone = agent({runs: (n) => (n === 1 ? [waiting()] : [{id: 'run-1', revision: 5, status: 'running', wait: null, steps: []}]), act: () => ({status: 409, value: {error: CHANGED}})});
  await assert.rejects(gone.waits.more(ada, {runId: 'run-1', waitId}), refused(409, MORE_OVER));
  assert.deepEqual(gone.log, ['read', 'run.more run-1 4', 'read']);
  // A later wait of the same run is another wait: the hour is not given to it for an old entry.
  const later = agent({runs: () => [{...waiting(), wait: {...waiting().wait, stepId: 'announce'}}], act: () => { throw new Error('never asked'); }});
  await assert.rejects(later.waits.more(ada, {runId: 'run-1', waitId}), refused(409, MORE_OVER));
  assert.deepEqual(later.log, ['read']);
});

test('An hour more: what the missions refuse in words is said as they say it, cut, and anything else is said as not gone through', async () => {
  const words = agent({runs: () => [waiting()], act: () => ({status: 409, value: {error: `No. ${'x'.repeat(1000)}`}})});
  await assert.rejects(words.waits.more(ada, {runId: 'run-1', waitId}), (error) => error.status === 409 && error.message.startsWith('No. xxx') && error.message.length === 300);
  assert.equal(words.log.filter((one) => one.startsWith('run.more')).length, 1, 'a refusal in words is not asked again');
  const FAILED = 'The hour more did not go through. Try again in a moment.';
  for (const out of [{status: 500, value: {error: 'boom at /home/ada/secret'}}, {status: 404, value: {error: 'run not found'}}, {status: 502, raw: '<!doctype html><title>Starting</title>'}, {status: 400, value: {error: 'bad'}}]) {
    const bad = agent({runs: () => [waiting()], act: () => out});
    await assert.rejects(bad.waits.more(ada, {runId: 'run-1', waitId}), refused(502, FAILED), String(out.status));
    assert.equal(bad.log.filter((one) => one.startsWith('run.more')).length, 1, 'not asked a second time: the hour may have been given');
  }
  // A 409 that says nothing (not JSON, no words, words that are not text) is read again as a change, then said busy.
  for (const out of [{status: 409, raw: 'nope'}, {status: 409, value: {}}, {status: 409, value: {error: {toString: 1}}}, {status: 409, value: {error: ''}}]) {
    const mute = agent({runs: () => [waiting()], act: () => out});
    await assert.rejects(mute.waits.more(ada, {runId: 'run-1', waitId}), refused(409, 'This run is busy. Try again in a moment.'));
  }
  // The agent stops while it is asked: the same as an answer that is not one.
  const stopped = agent({runs: () => [waiting()], act: () => { throw new Error('socket hang up'); }});
  await assert.rejects(stopped.waits.more(ada, {runId: 'run-1', waitId}), refused(502, FAILED));
  // It stops before the reading, or answers the reading badly: nothing is asked.
  for (const runs of [() => { throw new Error('gone'); }, () => 'not a list']) {
    const unread = agent({runs, act: () => { throw new Error('never asked'); }});
    await assert.rejects(unread.waits.more(ada, {runId: 'run-1', waitId}), refused(502, 'The missions could not be read. Try again in a moment.'));
    assert.deepEqual(unread.log, ['read']);
  }
});

test('An hour more: the new limit is the one of the run that came back, or the one the missions name, and never anything else of the answer', async () => {
  const evil = '"><script>alert(1)</script>';
  const cases = [
    [{run: waiting({until: iso(NOW + 2 * H), defaultAnswer: 'go', more: {at: asked, minutes: 60}}), more: {until: 'ignored'}}, {until: iso(NOW + 2 * H), answer: 'go', movedAt: asked}],
    [{more: {until: iso(NOW + 2 * H), text: evil}}, {until: iso(NOW + 2 * H), answer: 'stop'}],
    [{run: {id: 'run-1', status: 'running'}, more: {until: 7}}, {until: null, answer: 'stop'}],
    [{run: waiting({until: evil, defaultAnswer: evil})}, {until: null, answer: 'stop'}],
  ];
  for (const [value, limit] of cases) {
    const {waits} = agent({runs: () => [waiting()], act: () => ({status: 200, value})});
    assert.deepEqual(await waits.more(ada, {runId: 'run-1', waitId}), {limit}, JSON.stringify(value).slice(0, 80));
  }
});

test('An hour more: nothing is read or asked for ids that are not ones, while Missions is switched off, or of the agent of another person', async () => {
  const {log, waits} = agent({runs: () => [waiting()], act: () => ({status: 200, value: {}})});
  for (const ids of [undefined, {}, {runId: 'run-1'}, {waitId}, {runId: '../x', waitId}, {runId: 'run-1', waitId: 'a b'}, {runId: 7, waitId}, {runId: 'run-1', waitId: ['x']}, {runId: 'r'.repeat(500), waitId}]) await assert.rejects(waits.more(ada, ids), refused(404, 'This notification has no wait to answer.'), JSON.stringify(ids));
  assert.deepEqual(await waits.more({login: 'bob', role: 'member'}, {runId: 'run-1', waitId}), {away: true});
  assert.deepEqual(log, []);
  let off = 'Missions is switched off by an admin.';
  const shut = [], closed = createWaits({dsh: () => async () => { shut.push('asked'); return {status: 200, body: Buffer.from('{}')}; }, off: () => off});
  await assert.rejects(closed.more(ada, {runId: 'run-1', waitId}), refused(403, off));
  assert.deepEqual(shut, []);
});
