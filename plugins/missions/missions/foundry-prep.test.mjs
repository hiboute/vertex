/**
 * A step sent verbatim (its text is the whole message), a mission removed with its runs,
 * a quiet mission, whose runs ask for nobody's attention, and the model of a step: it is
 * for that step only, and a step may be told to run on its model or not at all.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './store.js';
import { validateSteps, workflowPackage, readWorkflowPackage } from './model.js';
import { retryDecision } from './retry.js';
import { missionPackage, readMissionPackage } from './portable.js';
import { createMissionService } from './index.js';

const root = await mkdtemp(join(tmpdir(), 'vertex-missions-foundry-'));
let files = 0;
function fakeController({ mode = 'completed' } = {}) {
  const agents = new Map(), prompts = [];
  return {
    agents, prompts, async create(request) { const sessionId = `session-${agents.size + 1}`; const events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
    async resolveAgent(id) { return agents.has(id) ? { agent: agents.get(id) } : { error: new Error('No session') }; }, async rename() {},
    async prompt(request) { prompts.push(request); const agent = agents.get(request.sessionId); agent.status = mode === 'hang' ? 'running' : 'idle'; agent.events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: request.content } }); if (mode !== 'hang') agent.events.push({ type: 'turn/end', data: { reason: { kind: mode } } }); },
    async cancel({ sessionId }) { agents.get(sessionId).status = 'idle'; agents.get(sessionId).events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } }); },
  };
}
const service = (sc, options = {}) => createMissionService({ sc, store: createStore(join(root, `service-${files++}.json`)), pollMs: 1, followMs: 50, cancelWaitMs: 20, backgroundLane: async () => {}, ...options });
const sent = (sc, i = 0) => sc.prompts[i].content[0].text;

test('a verbatim step may be long, a normal one may not, and verbatim is only ever true', () => {
  const [long] = validateSteps([{ id: 'a', prompt: 'x'.repeat(150_000), verbatim: true }]);
  assert.equal(long.verbatim, true); assert.equal(long.prompt.length, 150_000);
  assert.throws(() => validateSteps([{ id: 'a', prompt: 'x'.repeat(200_001), verbatim: true }]), /at most 200000 characters/);
  assert.throws(() => validateSteps([{ id: 'a', prompt: 'x'.repeat(20_001) }]), /at most 20000 characters/);
  assert.throws(() => validateSteps([{ id: 'a', prompt: 'x'.repeat(20_001), verbatim: 'yes' }]), /at most 20000 characters/);
  const [dropped] = validateSteps([{ id: 'a', prompt: 'short', verbatim: 'yes' }]);
  assert.equal(Object.hasOwn(dropped, 'verbatim'), false);
  assert.equal(Object.hasOwn(validateSteps([{ id: 'a', prompt: 'short', verbatim: false }])[0], 'verbatim'), false);
  assert.throws(() => validateSteps([{ id: 'a', prompt: 'short', verbatim: true, role: 'coder' }]), /verbatim step cannot have a role/);
});

test('verbatim survives a mission file and a shared workflow', () => {
  const steps = validateSteps([{ id: 'a', title: 'Hand in', prompt: 'Do {{this}} exactly.', verbatim: true }, { id: 'b', prompt: 'normal', dependsOn: ['a'] }]);
  const file = readMissionPackage(JSON.parse(JSON.stringify(missionPackage({ title: 'T', objective: 'O', steps }))));
  assert.equal(file.steps[0].verbatim, true); assert.equal(Object.hasOwn(file.steps[1], 'verbatim'), false);
  const shared = readWorkflowPackage(JSON.parse(JSON.stringify(workflowPackage({ name: 'W' }, { number: 1, inputs: [], steps }))));
  assert.equal(shared.steps[0].verbatim, true); assert.equal(Object.hasOwn(shared.steps[1], 'verbatim'), false);
});

test('a verbatim step of 200,000 characters is created, started and sent exactly as written', async () => {
  const sc = fakeController(), svc = service(sc);
  const prompt = `Build the thing. Keep {{braces}} as they are.\n${'y'.repeat(200_000 - 46)}`;
  assert.equal(prompt.length, 200_000);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Forge', objective: 'One long step', steps: [{ id: 'forge', title: 'Forge', prompt, verbatim: true }] } });
  assert.equal(mission.steps[0].verbatim, true);
  await svc.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await svc.idle();
  assert.equal(sc.prompts.length, 1); assert.equal(sent(sc), prompt);
  const run = (await svc.state()).runs[0]; assert.equal(run.steps[0].verbatim, true); assert.equal(run.status, 'unverified');
  // A normal step still gets the trailer.
  const other = fakeController(), plain = service(other);
  const m = (await plain.act({ action: 'mission.create', mission: { title: 'Plain', objective: 'x', steps: [{ id: 'p', prompt: 'do it' }] } })).mission;
  await plain.act({ action: 'mission.start', id: m.id, revision: m.revision }); await plain.idle();
  assert.ok(sent(other).startsWith('do it\n\nWorkflow: Plain, version 1, step p.'));
});

test('mission.remove takes a finished mission and its runs, archived ones too, out of the state', async () => {
  const sc = fakeController(), svc = service(sc);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Gone', objective: 'x' } });
  const keep = (await svc.act({ action: 'mission.create', mission: { title: 'Kept', objective: 'y' } })).mission;
  const first = (await svc.act({ action: 'mission.start', id: mission.id, revision: 1 })).run; await svc.idle();
  let state = await svc.state();
  await svc.act({ action: 'run.archive', id: first.id, revision: state.runs.find((r) => r.id === first.id).revision });
  const rev = () => state.missions.find((m) => m.id === mission.id).revision;
  await svc.act({ action: 'mission.start', id: mission.id, revision: rev() }); await svc.idle();
  await svc.act({ action: 'mission.chain', id: keep.id, revision: keep.revision, afterId: mission.id });
  state = await svc.state(); assert.equal(state.runs.length + state.archivedRuns.length, 2);
  await assert.rejects(svc.act({ action: 'mission.remove', id: mission.id, revision: 99 }), (e) => e.status === 409 && /changed/.test(e.message));
  assert.deepEqual(await svc.act({ action: 'mission.remove', id: mission.id, revision: rev() }), { removed: mission.id, runs: 2 });
  state = await svc.state();
  assert.deepEqual(state.missions.map((m) => m.id), [keep.id]);
  assert.equal(state.runs.length, 0); assert.equal(state.archivedRuns.length, 0);
  assert.equal(state.missions[0].chain, undefined, 'the mission chained after it is unlinked');
  await assert.rejects(svc.act({ action: 'mission.remove', id: mission.id, revision: 1 }), (e) => e.status === 404);
});

test('mission.remove is refused while a run of the mission is not finished, and an unknown id is 404', async () => {
  const sc = fakeController({ mode: 'hang' }), svc = service(sc);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Busy', objective: 'x' } });
  const { run } = await svc.act({ action: 'mission.start', id: mission.id, revision: 1 });
  await assert.rejects(svc.act({ action: 'mission.remove', id: mission.id, revision: 1 }), (e) => e.status === 409 && /not finished/.test(e.message));
  await assert.rejects(svc.act({ action: 'mission.remove', id: 'no-such-mission', revision: 1 }), (e) => e.status === 404);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await svc.act({ action: 'run.cancel', id: run.id, revision: (await svc.state()).runs[0].revision }); await svc.idle();
  assert.equal((await svc.state()).missions.length, 1);
  svc.dispose();
});

test('a quiet mission runs like another one and asks for nobody: no attention row, whatever its end', async () => {
  const sc = fakeController(), svc = service(sc);
  const quiet = (await svc.act({ action: 'mission.create', mission: { title: 'Foundry: repo#7 spec', objective: 'Foundry run', quiet: true } })).mission;
  const loud = (await svc.act({ action: 'mission.create', mission: { title: 'Mine', objective: 'x' } })).mission;
  const almost = (await svc.act({ action: 'mission.create', mission: { title: 'Almost', objective: 'x', quiet: 'yes' } })).mission;
  assert.equal(quiet.quiet, true); assert.equal(Object.hasOwn(loud, 'quiet'), false); assert.equal(Object.hasOwn(almost, 'quiet'), false);
  for (const mission of [quiet, loud]) { await svc.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await svc.idle(); }
  const state = await svc.state();
  const run = state.runs.find((r) => r.missionId === quiet.id), other = state.runs.find((r) => r.missionId === loud.id);
  assert.equal(run.status, 'unverified'); assert.equal(run.quiet, true); assert.equal(Object.hasOwn(other, 'quiet'), false);
  assert.deepEqual(state.attention.map((row) => row.runId), [other.id]);
  svc.dispose();
});

/**
 * What dsh keeps as the model that person's new chats start with (its service `agentDefaultModel`):
 * saves are written one after the other, in the order asked. `hold` makes each save wait for `releaseOne`.
 */
function fakeDefaults(first) {
  let current = { ...first }, saves = Promise.resolve(), held = false;
  const saved = [], waiting = [];
  const label = (m) => `${m.provider}/${m.model}${m.reasoningEffort ? ` ${m.reasoningEffort}` : ''}`;
  return {
    saved, hold() { held = true; }, releaseOne() { waiting.shift()?.(); }, release() { held = false; for (const go of waiting.splice(0)) go(); },
    get atTheDoor() { return waiting.length; },
    currentSelection: () => ({ ...current }),
    saveSelection(next) {
      const done = saves.then(async () => { if (held) await new Promise((go) => waiting.push(go)); current = { ...next }; saved.push(label(next)); });
      saves = done.catch(() => {}); return done;
    },
  };
}
/** `selectModel` as dsh does it: the session is put on the model, and the model is saved as the default without waiting. */
function selecting(sc, defaults, known = () => true) {
  return Object.assign(sc, { selected: [], async selectModel(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (!known(request)) throw new Error('Select an available model before sending a message.');
    sc.selected.push(`${request.provider}/${request.model}`);
    defaults?.saveSelection({ provider: request.provider, model: request.model }).catch(() => {});
    return { selected: { provider: request.provider, model: request.model } };
  } });
}
const until = async (ok, ms) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise((resolve) => setTimeout(resolve, 1)); } return true; };
// The service lets go of its own timers (unref), as it must in a dsh that is ending. A test that waits on one of them
// alone would see its process end first: this keeps the process until the tests are over.
const awake = setInterval(() => {}, 1000);
test.after(() => clearInterval(awake));
const withDefaults = (defaults) => ({ optional: (name) => (name === 'agentDefaultModel' ? defaults : undefined) });
const oneStep = (svc, title, step) => svc.act({ action: 'mission.create', mission: { title, objective: 'x', steps: [{ id: 'a', title: 'Only step', prompt: 'do it', ...step }] } }).then((made) => made.mission);
const SPARK = { provider: 'litellm', model: 'spark' }, OTHER = { provider: 'litellm', model: 'other' };

test('modelOnly is only ever true and only with a model, and a mission file keeps it', () => {
  const [kept] = validateSteps([{ id: 'a', prompt: 'p', model: SPARK, modelOnly: true }]);
  assert.deepEqual(kept.model, SPARK); assert.equal(kept.modelOnly, true);
  for (const step of [{ model: SPARK, modelOnly: 'yes' }, { model: SPARK, modelOnly: 1 }, { model: SPARK }, { modelOnly: true }, { model: null, modelOnly: true }]) {
    assert.equal(Object.hasOwn(validateSteps([{ id: 'a', prompt: 'p', ...step }])[0], 'modelOnly'), false, JSON.stringify(step));
  }
  const steps = validateSteps([{ id: 'a', prompt: 'p', model: SPARK, modelOnly: true }, { id: 'b', prompt: 'q', model: OTHER }]);
  const file = readMissionPackage(JSON.parse(JSON.stringify(missionPackage({ title: 'T', objective: 'O', steps }))));
  assert.equal(file.steps[0].modelOnly, true); assert.equal(Object.hasOwn(file.steps[1], 'modelOnly'), false);
});

test('the model of a step is for that step: the model the new chats of that person start with is put back', async () => {
  const own = { provider: 'second', model: 'cloud', reasoningEffort: 'high' };
  const defaults = fakeDefaults(own), sc = selecting(fakeController(), defaults), svc = service(sc, withDefaults(defaults));
  const mission = await oneStep(svc, 'Pinned', { model: SPARK });
  await svc.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await svc.idle();
  assert.deepEqual(sc.selected, ['litellm/spark']);
  // dsh saved the model of the step as the default; their own choice came back after it, effort included.
  assert.deepEqual(defaults.saved, ['litellm/spark', 'second/cloud high']);
  assert.deepEqual(defaults.currentSelection(), own);
  const step = (await svc.state()).runs[0].steps[0];
  assert.deepEqual(step.ranOn, SPARK); assert.equal(step.modelNote, null); assert.equal(sc.prompts.length, 1);
  svc.dispose();
});

test('two steps that start together take turns: neither reads the model of the other as the choice to put back', async () => {
  const own = { provider: 'second', model: 'cloud' };
  const defaults = fakeDefaults(own), sc = selecting(fakeController(), defaults), svc = service(sc, withDefaults(defaults));
  const first = await oneStep(svc, 'First', { model: SPARK }), second = await oneStep(svc, 'Second', { model: OTHER });
  defaults.hold();
  await svc.act({ action: 'mission.start', id: first.id, revision: first.revision });
  assert.ok(await until(() => defaults.atTheDoor === 1, 2000), 'the save of the first model waits');
  // The model of the first step is now the saved default, and the person's own is not back yet.
  defaults.releaseOne();
  assert.ok(await until(() => defaults.saved.length === 1 && defaults.atTheDoor === 1, 2000), 'the first model is saved, their own waits');
  assert.deepEqual(defaults.currentSelection(), SPARK);
  await svc.act({ action: 'mission.start', id: second.id, revision: second.revision });
  // The second step waits for the first to have put the choice back: it has not looked at the default yet.
  assert.equal(await until(() => sc.selected.length === 2, 80), false, 'the second step selected its model before the choice of the person was back');
  defaults.release(); await svc.idle();
  assert.deepEqual(sc.selected, ['litellm/spark', 'litellm/other']);
  assert.deepEqual(defaults.saved, ['litellm/spark', 'second/cloud', 'litellm/other', 'second/cloud']);
  assert.deepEqual(defaults.currentSelection(), own);
  assert.equal(sc.prompts.length, 2);
  svc.dispose();
});

test('a model that cannot be selected changes nothing for new chats, and a choice that cannot be put back stops no step', async () => {
  const own = { provider: 'second', model: 'cloud' };
  const defaults = fakeDefaults(own), sc = selecting(fakeController(), defaults, (request) => request.model !== 'gone'), svc = service(sc, withDefaults(defaults));
  const gone = await oneStep(svc, 'Gone', { model: { provider: 'litellm', model: 'gone' } });
  await svc.act({ action: 'mission.start', id: gone.id, revision: gone.revision }); await svc.idle();
  assert.deepEqual(defaults.saved, []); assert.deepEqual(defaults.currentSelection(), own);
  let step = (await svc.state()).runs[0].steps[0];
  assert.equal(step.modelNote, 'gone was not available (Select an available model before sending a message.): the default model was used.');
  assert.equal(step.ranOn, null); assert.equal(sc.prompts.length, 1);
  svc.dispose();
  // The write of the profile fails when the choice is put back: the step is sent all the same.
  const broken = { currentSelection: () => ({ ...own }), saveSelection: async () => { throw new Error('the profile could not be written'); } };
  const other = selecting(fakeController(), null), plain = service(other, withDefaults(broken));
  const errors = [], real = console.error; console.error = (...words) => { errors.push(words.join(' ')); };
  try {
    const mission = await oneStep(plain, 'Kept going', { model: SPARK });
    await plain.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await plain.idle();
  } finally { console.error = real; }
  step = (await plain.state()).runs[0].steps[0];
  assert.deepEqual(step.ranOn, SPARK); assert.equal(other.prompts.length, 1);
  assert.deepEqual(errors, ['[missions] the model new chats start with could not be put back: the profile could not be written']);
  plain.dispose();
});

test('a step that runs on its model or not at all is not sent when that model cannot be selected', async () => {
  const own = { provider: 'second', model: 'cloud' };
  const defaults = fakeDefaults(own), sc = selecting(fakeController(), defaults, () => false), svc = service(sc, withDefaults(defaults));
  const mission = await oneStep(svc, 'Foundry: repo#7 spec', { model: SPARK, modelOnly: true, verbatim: true });
  assert.equal(mission.steps[0].modelOnly, true);
  await svc.act({ action: 'mission.start', id: mission.id, revision: mission.revision }); await svc.idle();
  const state = await svc.state(), run = state.runs[0], step = run.steps[0];
  const message = 'Only step: not sent, because spark could not be selected (Select an available model before sending a message.) and this step runs on no other model.';
  // Nothing went to the model a chat starts with, which here is the paid one.
  assert.equal(sc.prompts.length, 0);
  assert.equal(run.status, 'failed'); assert.equal(run.error, message);
  assert.equal(step.status, 'failed'); assert.equal(step.error, message); assert.equal(step.notSent, true); assert.equal(step.ranOn, null); assert.equal(step.attempts, 0);
  assert.deepEqual(defaults.saved, []);
  assert.equal(state.missions[0].timeline.at(-1).kind, 'step.notSent'); assert.equal(state.missions[0].timeline.at(-1).message, message);
  // The same step with a model that can be selected is sent, on that model.
  const fine = selecting(fakeController(), defaults), again = service(fine, withDefaults(defaults));
  const ok = await oneStep(again, 'Foundry: repo#7 spec', { model: SPARK, modelOnly: true, verbatim: true });
  await again.act({ action: 'mission.start', id: ok.id, revision: ok.revision }); await again.idle();
  const sentStep = (await again.state()).runs[0].steps[0];
  assert.equal(fine.prompts.length, 1); assert.deepEqual(sentStep.ranOn, SPARK); assert.equal(Object.hasOwn(sentStep, 'notSent'), false);
  svc.dispose(); again.dispose();
});

test('a workflow with a verbatim step holds at most 400,000 characters of instructions in all', async () => {
  const big = (id) => ({ id, prompt: 'x'.repeat(200_000), verbatim: true });
  assert.equal(validateSteps([big('a'), big('b')]).length, 2, 'exactly the cap is kept');
  assert.throws(() => validateSteps([big('a'), big('b'), { id: 'c', prompt: 'one more' }]), (e) => e.status === 400 && /at most 400,000 characters of instructions in all its steps together; this one has 400,008\./.test(e.message));
  // Thirty short steps without a verbatim one are not concerned.
  assert.equal(validateSteps(Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, prompt: 'y'.repeat(20_000) }))).length, 30);
  const svc = service(fakeController());
  await assert.rejects(svc.act({ action: 'mission.create', mission: { title: 'Huge', objective: 'x', steps: [big('a'), big('b'), { id: 'c', prompt: 'z' }] } }), /at most 400,000 characters/);
  assert.equal((await svc.state()).missions.length, 0);
  svc.dispose();
});

test('a selection of a model that never settles fails the step after the limit, and the choice of the person is put back when it settles late', async () => {
  const own = { provider: 'second', model: 'cloud' };
  const defaults = fakeDefaults(own), sc = fakeController();
  let settle;
  sc.selectModel = (request) => new Promise((resolve) => { settle = () => { defaults.saveSelection({ provider: request.provider, model: request.model }).catch(() => {}); resolve({}); }; });
  const svc = service(sc, { ...withDefaults(defaults), selectMs: 30 });
  const mission = await oneStep(svc, 'Foundry: repo#7 triage', { model: SPARK, modelOnly: true, verbatim: true });
  await svc.act({ action: 'mission.start', id: mission.id, revision: mission.revision });
  assert.ok(await until(() => settle, 2000), 'the selection was asked');
  await svc.idle();
  const step = (await svc.state()).runs[0].steps[0];
  // Not sent: the step waited for its model no longer than the limit, and went to no other model.
  assert.equal(sc.prompts.length, 0);
  assert.equal(step.notSent, true); assert.equal(step.status, 'failed');
  assert.match(step.error, /not sent, because spark could not be selected \(the model was not selected within 0 seconds\)/);
  // The selection settles after all: dsh saved the step's model as the default, and the person's own comes back.
  settle();
  assert.ok(await until(() => defaults.saved.length === 2, 2000), 'the own choice was put back');
  assert.deepEqual(defaults.saved, ['litellm/spark', 'second/cloud']);
  assert.deepEqual(defaults.currentSelection(), own);
  svc.dispose();
});

test('a step that runs on its own model only is never retried on the second model', async () => {
  const sc = Object.assign(fakeController({ mode: 'error' }), { selected: [], async selectModel(request) { sc.selected.push(`${request.provider}/${request.model}`); }, async modelCatalog() { return { groups: [{ id: 'litellm', models: [{ id: 'spark' }] }, { id: 'second', models: [{ id: 'paid' }] }] }; } });
  const svc = service(sc);
  const made = await svc.act({ action: 'mission.create', mission: { title: 'Foundry: repo#7 triage', objective: 'x', retryOnSecond: true, steps: [{ id: 'a', title: 'Only step', prompt: 'do it', model: SPARK, modelOnly: true, verbatim: true }] } });
  assert.equal(made.mission.retryOnSecond, true);
  await svc.act({ action: 'mission.start', id: made.mission.id, revision: made.mission.revision }); await svc.idle();
  const run = (await svc.state()).runs[0];
  assert.equal(sc.prompts.length, 1, 'sent once');
  assert.deepEqual(sc.selected, ['litellm/spark'], 'and only ever to its own model');
  assert.equal(run.status, 'failed'); assert.equal(run.retries ?? undefined, undefined);
  assert.equal(retryDecision({ enabled: true, step: { id: 'a', modelOnly: true, model: SPARK }, outcome: 'failed', models: [{ provider: 'second', model: 'paid' }] }).why, 'model only');
  svc.dispose();
});

test('mission.closeSessions archives every chat the runs of a mission worked in with its work stopped, whatever the state of its runs', async () => {
  const sc = fakeController({ mode: 'hang' });
  const archived = [];
  const registry = { async archiveSession(id, options) { if (id === 'session-2') throw Object.assign(new Error('unknown'), { name: 'WorkspaceUnknownSessionError' }); archived.push([id, options]); } };
  const svc = service(sc, { optional: (name) => (name === 'workspaceRegistry' ? registry : undefined) });
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Busy', objective: 'x' } });
  await svc.act({ action: 'mission.start', id: mission.id, revision: 1 });
  assert.ok(await until(() => sc.prompts.length === 1, 2000));
  // A chat a person attached by hand is theirs: it is not one the runs worked in, and it is left alone.
  const own = (await sc.create({})).sessionId;
  await svc.act({ action: 'mission.attach', id: mission.id, revision: (await svc.state()).missions[0].revision, sessionId: own });
  assert.ok((await svc.state()).missions[0].sessionIds.includes(own));
  // The run is still going on: its chat is archived all the same, with its work stopped.
  assert.deepEqual(await svc.act({ action: 'mission.closeSessions', id: mission.id }), { closed: ['session-1'], failed: [] });
  assert.deepEqual(archived, [['session-1', { stopActivity: true }]]);
  await assert.rejects(svc.act({ action: 'mission.closeSessions', id: 'nope' }), (e) => e.status === 404);
  svc.dispose();
  // A chat dsh no longer knows counts as closed; another failure is said.
  const other = fakeController(), broken = { async archiveSession(id) { if (id === 'session-2') throw Object.assign(new Error('unknown'), { name: 'WorkspaceUnknownSessionError' }); throw new Error('disk full'); } };
  const two = service(other, { optional: (name) => (name === 'workspaceRegistry' ? broken : undefined) });
  const made = (await two.act({ action: 'mission.create', mission: { title: 'Two', objective: 'x' } })).mission;
  await two.act({ action: 'mission.start', id: made.id, revision: 1 }); await two.idle();
  const again = (await two.state()).missions[0];
  await two.act({ action: 'mission.start', id: made.id, revision: again.revision }); await two.idle();
  assert.deepEqual(await two.act({ action: 'mission.closeSessions', id: made.id }), { closed: ['session-2'], failed: [{ id: 'session-1', reason: 'disk full' }] });
  two.dispose();
  // No registry: said plainly.
  const none = service(fakeController());
  const m = (await none.act({ action: 'mission.create', mission: { title: 'None', objective: 'x' } })).mission;
  await assert.rejects(none.act({ action: 'mission.closeSessions', id: m.id }), (e) => e.status === 503 && /Archiving is not available/.test(e.message));
  none.dispose();
});
