// Round 14 (issue 146, item 9): Go, Stop or An hour more asked in the first moment of a wait, while its run is still in the list of runs
// at work (the chained missions are looked at before it leaves), is tried once more after a short moment in place of being refused.
// The clock of the missions is fixed: no limit passes here, whatever the machine does.
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createStore} from './store.js';
import {createMissionService} from './index.js';
import {MORE_OVER, MORE_DONE} from './wait.js';

const MIN = 60_000, T0 = Date.parse('2026-11-11T09:00:00.000Z');

async function world(t, {firstMomentMs} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'wait-first-r23-')); await writeFile(join(root, 'ok.txt'), 'ok');
  const agents = new Map(); let made = 0;
  const sc = {
    async create(request) { const sessionId = `session-${++made}`, events = []; agents.set(sessionId, {status: 'idle', session: {header: {id: sessionId, cwd: request.cwd}, ownEvents: () => events}, events}); return {sessionId}; },
    async resolveAgent(id) { return agents.has(id) ? {agent: agents.get(id)} : {error: new Error('not found')}; },
    async rename() {}, async selectModel() {}, async cancel() {},
    async prompt(request) { agents.get(request.sessionId).events.push({type: 'user/message', data: {source: {kind: 'user'}, content: request.content}}, {type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'Done.'}]}}}, {type: 'turn/end', data: {reason: {kind: 'completed'}}}); },
  };
  const real = createStore(join(root, 'state.json'));
  // The first moment of a wait, held open: the first reading that sees the run waiting (the look at the chained missions, made
  // before the run leaves the list of runs at work) does not come back until the test lets it.
  const hold = {armed: true, held: false, release: null};
  const store = {update: (fn) => real.update(fn), async read() {
    const data = await real.read();
    if (hold.armed && data.runs.some((r) => r.status === 'waiting' && r.wait)) { hold.armed = false; hold.held = true; await new Promise((resolve) => { hold.release = resolve; }); hold.held = false; }
    return data;
  }};
  const svc = createMissionService({sc, store, pollMs: 1, followMs: 2000, backgroundLane: async () => {}, clock: () => new Date(T0), ...(firstMomentMs === undefined ? {} : {firstMomentMs})});
  t.after(async () => { hold.armed = false; hold.release?.(); svc.dispose(); await svc.idle(); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  const {mission} = await svc.act({action: 'mission.create', mission: {title: 'Release', objective: 'Do the release', cwd: root, checks: [{id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt'}], steps: [{id: 'publish', title: 'Publish', prompt: 'Publish to everyone.', waitForGo: true, waitLimitMinutes: 30}]}});
  const started = await svc.act({action: 'mission.start', id: mission.id, revision: mission.revision});
  // Waited for by time, not by a count of turns: the wait is open and its run is still at work.
  for (const end = Date.now() + 30_000; !hold.held; ) { assert.ok(Date.now() < end, 'the wait opened'); await delay(2); }
  const runOf = async () => (await real.read()).runs.find((one) => one.id === started.run.id);
  const settled = async () => { for (let i = 0; i < 5; i++) { await svc.idle(); await delay(5); } };
  return {svc, hold, runOf, settled};
}

for (const [action, check] of [
  ['run.go', async (answer, run) => { assert.equal(answer.after.state, 'started'); assert.equal(run.steps[0].go.answer, 'go'); assert.equal(run.steps[0].go.by, 'person'); assert.equal(run.status, 'verified'); }],
  ['run.stop', async (answer, run) => { assert.equal(answer.run.status, 'cancelled'); assert.equal(run.steps[0].go.answer, 'stop'); assert.equal(run.steps[0].attempts, 0); }],
  ['run.more', async (answer, run) => { assert.equal(answer.more.text, MORE_DONE); assert.equal(run.status, 'waiting'); assert.equal(run.wait.until, new Date(T0 + 90 * MIN).toISOString()); assert.equal(run.wait.more.at, new Date(T0).toISOString()); }],
]) {
  test(`${action} asked in the first moment of a wait is tried once more and goes through`, async (t) => {
    const w = await world(t, {firstMomentMs: 30_000});
    const run = await w.runOf();
    assert.equal(run.status, 'waiting');
    let done = false;
    const asking = w.svc.act({action, id: run.id, revision: run.revision}).then((answer) => { done = true; return answer; }, (error) => { done = true; throw error; });
    // The ask is not refused while the run is still at work: it waits for its short moment.
    await delay(40); assert.equal(done, false, 'not answered at once');
    w.hold.release();
    const answer = await asking;
    await w.settled();
    await check(answer, await w.runOf());
  });
}

test('an ask whose run is still at work after the short moment hears the refusal, once: it is not tried again and again', async (t) => {
  const w = await world(t, {firstMomentMs: 20});
  const run = await w.runOf();
  // Round 24: the refusal says that the run is busy (its wait is still open), in place of "not waiting for you" and "this wait is over".
  for (const [action, words] of [['run.go', 'This run is busy. Try again in a moment.'], ['run.stop', 'This run is busy. Try again in a moment.'], ['run.more', 'This run is busy. Try again in a moment.']]) {
    const before = Date.now(), error = await w.svc.act({action, id: run.id, revision: run.revision}).then(() => null, (e) => e);
    assert.equal(error?.status, 409); assert.equal(error.message, words);
    assert.ok(Date.now() - before >= 15, 'it waited its short moment first');
  }
  const now = await w.runOf();
  assert.equal(now.status, 'waiting'); assert.equal(now.wait.more, undefined); assert.equal(now.steps[0].go.answer, undefined);
  // Once the run has left the list, the same ask goes through at once.
  w.hold.release(); await w.settled();
  const answer = await w.svc.act({action: 'run.stop', id: run.id, revision: run.revision});
  assert.equal(answer.run.status, 'cancelled');
});

test('a run that does not wait is refused at once, with no short moment', async (t) => {
  const w = await world(t, {firstMomentMs: 30_000});
  const run = await w.runOf();
  w.hold.release(); await w.settled();
  await w.svc.act({action: 'run.stop', id: run.id, revision: run.revision});
  const ended = await w.runOf(), before = Date.now();
  for (const [action, words] of [['run.go', 'This run is not waiting for you.'], ['run.more', MORE_OVER]]) {
    const error = await w.svc.act({action, id: ended.id, revision: ended.revision}).then(() => null, (e) => e);
    assert.equal(error?.status, 409); assert.equal(error.message, words);
  }
  assert.ok(Date.now() - before < 20_000);
});
