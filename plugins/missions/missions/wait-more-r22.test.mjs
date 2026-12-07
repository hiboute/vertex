// Round 13 hardening: An hour more asked on a wait whose limit has passed, while the check of the missions (every 30 seconds) ends that
// wait between the reading and the write of the ask. The ask hears that the wait is over, in the words of An hour more.
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createStore} from './store.js';
import {createMissionService} from './index.js';
import {MORE_OVER} from './wait.js';

const MIN = 60_000, T0 = Date.parse('2026-11-11T09:00:00.000Z');

async function world(t, step) {
  const root = await mkdtemp(join(tmpdir(), 'wait-more-r22-')); await writeFile(join(root, 'ok.txt'), 'ok');
  const agents = new Map(), clock = {t: T0}, hook = {between: null};
  let made = 0;
  const sc = {
    async create(request) { const sessionId = `session-${++made}`, events = []; agents.set(sessionId, {status: 'idle', session: {header: {id: sessionId, cwd: request.cwd}, ownEvents: () => events}, events}); return {sessionId}; },
    async resolveAgent(id) { return agents.has(id) ? {agent: agents.get(id)} : {error: new Error('not found')}; },
    async rename() {}, async selectModel() {}, async cancel() {},
    async prompt(request) { agents.get(request.sessionId).events.push({type: 'user/message', data: {source: {kind: 'user'}, content: request.content}}, {type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'Done.'}]}}}, {type: 'turn/end', data: {reason: {kind: 'completed'}}}); },
  };
  const real = createStore(join(root, 'state.json'));
  // One reading of the store can be followed by something else before the one who read goes on: what happens between a reading and a write.
  const store = {update: (fn) => real.update(fn), async read() { const data = await real.read(), then = hook.between; if (then) { hook.between = null; await then(); } return data; }};
  const svc = createMissionService({sc, store, pollMs: 1, followMs: 2000, backgroundLane: async () => {}, clock: () => new Date(clock.t)});
  t.after(async () => { svc.dispose(); await svc.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const settled = async () => { for (let i = 0; i < 5; i++) { await svc.idle(); await delay(5); } };
  const {mission} = await svc.act({action: 'mission.create', mission: {title: 'Release', objective: 'Do the release', cwd: root, checks: [{id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt'}], steps: [{id: 'publish', title: 'Publish', prompt: 'Publish to everyone.', waitForGo: true, waitLimitMinutes: 30, ...step}]}});
  const {run} = await svc.act({action: 'mission.start', id: mission.id, revision: mission.revision}); await settled();
  const runOf = async () => { const state = await svc.state(); return [...state.runs, ...state.archivedRuns].find((one) => one.id === run.id); };
  return {svc, clock, hook, settled, runOf};
}

for (const [name, step, moved] of [['Stop by default', {}, false], ['Go by default', {waitDefault: 'go'}, false], ['Stop by default, the limit moved once', {}, true], ['Go by default, the limit moved once', {waitDefault: 'go'}, true]]) {
  test(`An hour more on a passed wait that the check of the missions ends at the same moment says the wait is over (${name})`, async (t) => {
    const w = await world(t, step);
    let run = await w.runOf();
    if (moved) { await w.svc.act({action: 'run.more', id: run.id, revision: run.revision}); run = await w.runOf(); }
    w.clock.t = T0 + (moved ? 91 : 31) * MIN;
    let ended = null;
    w.hook.between = async () => { ended = await w.svc.waitTick(); };
    const error = await w.svc.act({action: 'run.more', id: run.id, revision: run.revision}).then(() => null, (e) => e);
    assert.deepEqual(ended, [run.id], 'the check ended the wait between the reading and the write');
    assert.equal(error?.status, 409);
    assert.notEqual(error.message, 'This run is not waiting for you.');
    assert.equal(error.message, MORE_OVER);
    await w.settled();
    run = await w.runOf();
    // Ended once, as the step says, by the check: nothing was done twice.
    assert.equal(run.wait ?? null, null);
    assert.equal(run.steps[0].go.by, 'default'); assert.equal(run.steps[0].go.answer, step.waitDefault === 'go' ? 'go' : 'expired');
    assert.equal(run.steps[0].go.limitMinutes, moved ? 90 : 30);
  });
}
