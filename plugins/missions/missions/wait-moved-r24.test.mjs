// Round 14 hardening (issue 146, item 8): the moment a limit was moved (`step.go.movedAt`) on every end of a wait (Go, Stop, Go by
// default, not approved by default), across a restart, in the report of the run, and what does not carry it (the mission file, the CSV).
// The clock of the missions is the test's: nothing here depends on the hour of the machine.
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {createStore} from './store.js';
import {createMissionService} from './index.js';
import {runReport} from './report.js';

const MIN = 60_000, T0 = Date.parse('2026-11-11T23:50:00.000Z');

async function world(t) {
  const root = await mkdtemp(join(tmpdir(), 'wait-moved-r24-')); await writeFile(join(root, 'ok.txt'), 'ok');
  const agents = new Map(); let made = 0;
  const sc = {
    async create(request) { const sessionId = `session-${++made}`, events = []; agents.set(sessionId, {status: 'idle', session: {header: {id: sessionId, cwd: request.cwd}, ownEvents: () => events}, events}); return {sessionId}; },
    async resolveAgent(id) { return agents.has(id) ? {agent: agents.get(id)} : {error: new Error('not found')}; },
    async rename() {}, async selectModel() {}, async cancel() {},
    async prompt(request) { agents.get(request.sessionId).events.push({type: 'user/message', data: {source: {kind: 'user'}, content: request.content}}, {type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'Done.'}]}}}, {type: 'turn/end', data: {reason: {kind: 'completed'}}}); },
  };
  const file = join(root, 'state.json'), w = {now: T0, services: []};
  w.open = () => { const svc = createMissionService({sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, clock: () => new Date(w.now)}); w.services.push(svc); return svc; };
  w.settled = async (svc) => { for (let i = 0; i < 5; i++) { await svc.idle(); await delay(5); } };
  w.saved = async () => JSON.parse(await readFile(file, 'utf8'));
  t.after(async () => { for (const svc of w.services) { svc.dispose(); await svc.idle(); } await delay(20); await rm(root, {recursive: true, force: true, maxRetries: 5}); });
  // A run that waits before its only step, with a limit of 30 minutes, given an hour more five minutes in.
  w.moved = async (svc, title, step = {}) => {
    w.now = T0;
    const {mission} = await svc.act({action: 'mission.create', mission: {title, objective: 'Do the release', cwd: root, checks: [{id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt'}], steps: [{id: 'publish', title: 'Publish', prompt: 'Publish to everyone.', waitForGo: true, waitLimitMinutes: 30, ...step}]}});
    const {run} = await svc.act({action: 'mission.start', id: mission.id, revision: mission.revision}); await w.settled(svc);
    w.now = T0 + 5 * MIN;
    const waiting = (await svc.state()).runs.find((one) => one.id === run.id);
    const answer = await svc.act({action: 'run.more', id: run.id, revision: waiting.revision});
    return {mission, run: answer.run};
  };
  w.runOf = async (svc, id) => { const state = await svc.state(); return [...state.runs, ...state.archivedRuns].find((one) => one.id === id); };
  w.missionOf = async (svc, id) => (await svc.state()).missions.find((one) => one.id === id);
  return w;
}
const MOVED_AT = new Date(T0 + 5 * MIN).toISOString();

test('the moment a limit was moved stays on the step whatever ends the wait, and the report of the run says it', async (t) => {
  const w = await world(t), svc = w.open();
  // Go said by a person.
  let {mission, run} = await w.moved(svc, 'Go by a person');
  w.now = T0 + 40 * MIN; // past the first limit, inside the moved one
  await svc.act({action: 'run.go', id: run.id, revision: run.revision}); await w.settled(svc);
  let ended = await w.runOf(svc, run.id);
  assert.equal(ended.status, 'verified'); assert.equal(ended.steps[0].go.answer, 'go'); assert.equal(ended.steps[0].go.by, 'person'); assert.equal(ended.steps[0].go.movedAt, MOVED_AT);
  assert.match(runReport(ended, await w.missionOf(svc, mission.id)), /Go said 2026-11-12 00:30 UTC \([^)]*\)\n  - The limit of this wait had been moved by one hour, 2026-11-11 23:55 UTC\.\n/);
  // Stop said by a person.
  ({mission, run} = await w.moved(svc, 'Stop by a person'));
  await svc.act({action: 'run.stop', id: run.id, revision: run.revision});
  ended = await w.runOf(svc, run.id);
  assert.equal(ended.steps[0].go.answer, 'stop'); assert.equal(ended.steps[0].go.movedAt, MOVED_AT);
  assert.match(runReport(ended, await w.missionOf(svc, mission.id)), /Stop said .+ UTC\. Not approved: the step was not started\.\n  - The limit of this wait had been moved by one hour, 2026-11-11 23:55 UTC\.\n/);
  // Nobody answers, Stop by default: the wait ends at the moved limit, not at the first one.
  ({mission, run} = await w.moved(svc, 'Stop by default'));
  w.now = T0 + 31 * MIN; assert.deepEqual(await svc.waitTick(), []);
  w.now = T0 + 90 * MIN; assert.deepEqual(await svc.waitTick(), [run.id]);
  ended = await w.runOf(svc, run.id);
  assert.equal(ended.status, 'cancelled'); assert.equal(ended.steps[0].go.answer, 'expired'); assert.equal(ended.steps[0].go.by, 'default'); assert.equal(ended.steps[0].go.limitMinutes, 90); assert.equal(ended.steps[0].go.movedAt, MOVED_AT);
  assert.match(runReport(ended, await w.missionOf(svc, mission.id)), /no answer within 90 minutes\. Not approved: the step was not started\.\n  - The limit of this wait had been moved by one hour, 2026-11-11 23:55 UTC\.\n/);
  // Nobody answers, Go by default.
  ({mission, run} = await w.moved(svc, 'Go by default', {waitDefault: 'go'}));
  w.now = T0 + 31 * MIN; assert.deepEqual(await svc.waitTick(), []);
  w.now = T0 + 90 * MIN; assert.deepEqual(await svc.waitTick(), [run.id]); await w.settled(svc);
  ended = await w.runOf(svc, run.id);
  assert.equal(ended.status, 'verified'); assert.equal(ended.steps[0].go.answer, 'go'); assert.equal(ended.steps[0].go.by, 'default'); assert.equal(ended.steps[0].go.limitMinutes, 90); assert.equal(ended.steps[0].go.movedAt, MOVED_AT);
  assert.match(runReport(ended, await w.missionOf(svc, mission.id)), /no answer within 90 minutes\. Go by default, 2026-11-12 01:20 UTC: nobody said it \([^)]*\)\n  - The limit of this wait had been moved by one hour, 2026-11-11 23:55 UTC\.\n/);
  // A wait never moved says nothing of it.
  w.now = T0;
  const plain = await svc.act({action: 'mission.create', mission: {title: 'Plain', objective: 'Do', cwd: (await w.missionOf(svc, mission.id)).cwd, checks: [], steps: [{id: 'publish', title: 'Publish', prompt: 'Publish.', waitForGo: true, waitLimitMinutes: 30}]}});
  const started = await svc.act({action: 'mission.start', id: plain.mission.id, revision: plain.mission.revision}); await w.settled(svc);
  await svc.act({action: 'run.stop', id: started.run.id, revision: (await w.runOf(svc, started.run.id)).revision});
  ended = await w.runOf(svc, started.run.id);
  assert.equal('movedAt' in ended.steps[0].go, false); assert.doesNotMatch(runReport(ended, null), /had been moved/);
});

test('a moved wait across a restart: the wait is still moved, ends at its moved limit, and the step keeps the moment; the file on disk has it too', async (t) => {
  const w = await world(t), before = w.open();
  const {mission, run} = await w.moved(before, 'Restart');
  before.dispose(); await before.idle();
  // The harness comes back after the first limit, before the moved one.
  w.now = T0 + 45 * MIN;
  const svc = w.open(); assert.deepEqual(await svc.recoverAfterRestart(), []);
  let now = await w.runOf(svc, run.id);
  assert.equal(now.status, 'waiting'); assert.deepEqual(now.wait.more, {at: MOVED_AT, minutes: 60}); assert.equal(now.wait.until, new Date(T0 + 90 * MIN).toISOString());
  assert.deepEqual(await svc.waitTick(), []);
  // An hour more was asked once, before the restart: it is still once.
  const twice = await svc.act({action: 'run.more', id: run.id, revision: now.revision}).then(() => null, (error) => error);
  assert.equal(twice?.status, 409); assert.match(twice.message, /already given an hour more/);
  // It comes back again after the moved limit: the wait ends then, as not approved.
  svc.dispose(); await svc.idle(); w.now = T0 + 200 * MIN;
  const later = w.open(); assert.deepEqual(await later.waitTick(), [run.id]);
  now = await w.runOf(later, run.id);
  assert.equal(now.status, 'cancelled'); assert.equal(now.steps[0].go.answer, 'expired'); assert.equal(now.steps[0].go.movedAt, MOVED_AT);
  // What Download my data gives is this state: the moment is there as it was written, an ISO moment and nothing else.
  const disk = (await w.saved()).runs.find((one) => one.id === run.id);
  assert.equal(disk.steps[0].go.movedAt, MOVED_AT); assert.equal(disk.wait, null);
  // The mission as a file is its definition only, and the numbers count the run as any cancelled one: neither carries the moment.
  assert.doesNotMatch(JSON.stringify((await later.act({action: 'mission.export', id: mission.id})).package), /movedAt|"go"/);
  const csv = (await later.act({action: 'numbers.csv'})).csv, weeks = (await later.act({action: 'numbers.weeksCsv', timeZone: 'Pacific/Kiritimati'})).csv;
  assert.doesNotMatch(csv + weeks, /movedAt|moved/i); assert.match(csv, /Restart/);
});

test('a moved wait that is cancelled in place of answered: the step has no answer, and the report says that the run ended before one', async (t) => {
  const w = await world(t), svc = w.open();
  const {mission, run} = await w.moved(svc, 'Cancelled');
  const cancelled = await svc.act({action: 'run.cancel', id: run.id, revision: run.revision});
  assert.equal(cancelled.run.status, 'cancelled'); assert.equal(cancelled.run.steps[0].go.answer, undefined);
  // Nothing ends it a second time when its limit passes.
  w.now = T0 + 200 * MIN; assert.deepEqual(await svc.waitTick(), []);
  const ended = await w.runOf(svc, run.id);
  assert.equal(ended.status, 'cancelled'); assert.equal(ended.steps[0].go.answer, undefined);
  assert.match(runReport(ended, await w.missionOf(svc, mission.id)), /The run ended before an answer, and the step was not started\./); assert.doesNotMatch(runReport(ended, null), /had been moved/);
  for (const action of ['run.go', 'run.stop', 'run.more']) { const error = await svc.act({action, id: run.id, revision: ended.revision}).then(() => null, (e) => e); assert.equal(error?.status, 409); }
});
