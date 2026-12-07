/**
 * Round 7: a chain that fires when a mission is verified after its run ended,
 * a step that waits for a person, and the numbers of each mission.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createStore } from './store.js';
import { createMissionService } from './index.js';
import { dueChain, verifiedAt } from './chain.js';
import { validateSteps, attention, workflowPackage, readWorkflowPackage } from './model.js';
import { missionPackage, readMissionPackage } from './portable.js';
import { runReport } from './report.js';
import { DAYS, median, shortTime, runUsage, missionNumbers, numbersKey, numbersCache, numbersCsv, numbersFilename } from './numbers.js';
import { waitingStep, mustAsk, openWait, waitExpired } from './wait.js';

const root = await mkdtemp(join(tmpdir(), 'vertex-missions-r7-'));
let files = 0;
const newFile = () => join(root, `state-${files++}.json`);
const EM_DASH = String.fromCharCode(0x2014);
const noDash = (value) => assert.ok(!JSON.stringify(value).includes(EM_DASH), 'no em dash in text for people');
const remote = (code, message) => Object.assign(new Error(message), { code });
process.env.GH_TOKEN ??= 'test-fixture';

/** A session controller that answers like dsh. `end(request, n)` says how the nth turn ends. */
function controller({ hold = false, usage = null, catalog = null, end = () => 'completed', answer = () => 'Done.' } = {}) {
  const agents = new Map(), prompts = [], selected = [];
  const finishTurn = (sessionId, kind, text = 'Done.') => { const agent = agents.get(sessionId); agent.status = 'idle'; agent.events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] }, ...(usage ? { usage: typeof usage === 'function' ? usage(prompts.length) : usage } : {}) } }, { type: 'turn/end', data: { reason: kind === 'error' ? { kind, error: { message: 'The model failed.' } } : { kind } } }); };
  const sc = {
    agents, prompts, selected, made: 0,
    async create(request) { const sessionId = `session-${++sc.made}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
    async resolveAgent(id) { return agents.has(id) ? { agent: agents.get(id) } : { error: remote('session/not-found', `session "${id}" not found`) }; },
    async rename() {},
    async selectModel(request) { selected.push(request); },
    ...(catalog ? { async modelCatalog() { return catalog; } } : {}),
    async prompt(request) { prompts.push(request); const agent = agents.get(request.sessionId); agent.status = 'running'; agent.events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: request.content } }); if (!hold) finishTurn(request.sessionId, end(request, prompts.length), answer(request, prompts.length)); },
    async cancel({ sessionId }) { const agent = agents.get(sessionId); agent.status = 'idle'; agent.events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } }); },
    finish(sessionId, kind = 'completed') { finishTurn(sessionId, kind); },
  };
  return sc;
}
const service = (sc, options = {}) => createMissionService({ sc, store: createStore(newFile()), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, ...options });
const until = async (check, what = 'the condition') => { for (let i = 0; i < 600; i++) { if (await check()) return; await delay(5); } assert.fail(`${what} never came`); };
const settled = async (svc) => { for (let i = 0; i < 5; i++) { await svc.idle(); await delay(5); } };
const fresh = async (svc, id) => (await svc.state()).missions.find((m) => m.id === id);
const runsOf = async (svc, id) => [...(await svc.state()).runs].filter((r) => r.missionId === id);
// A mission that ends verified needs a check that passes: a file that is there.
await writeFile(join(root, 'ok.txt'), 'ok');
const passing = (title, more = {}) => ({ title, objective: `Do ${title}`, cwd: root, checks: [{ id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' }], ...more });
const failing = (title) => ({ title, objective: `Do ${title}`, cwd: root, checks: [{ id: 'missing', kind: 'file_exists', label: 'missing.txt is there', path: 'missing.txt' }] });
const create = async (svc, mission) => (await svc.act({ action: 'mission.create', mission })).mission;
const start = async (svc, id) => { const m = await fresh(svc, id); return (await svc.act({ action: 'mission.start', id, revision: m.revision })).run; };
const chain = async (svc, id, afterId) => { const m = await fresh(svc, id); return svc.act({ action: 'mission.chain', id, revision: m.revision, afterId }); };

// A GitHub that holds one issue, o/r#12, and the pull request that closes it.
function github() {
  const state = { merged: false, calls: 0 };
  const fetchImpl = async (url) => {
    state.calls++;
    if (url.endsWith('/issues/12')) return Response.json({ title: 'A usage page', body: 'Please add it.', state: state.merged ? 'closed' : 'open', state_reason: state.merged ? 'completed' : null, html_url: 'https://github.com/o/r/issues/12' });
    if (url.includes('/issues/12/timeline')) return Response.json(state.merged ? [{ event: 'cross-referenced', source: { issue: { number: 40, pull_request: { merged_at: '2026-11-10T10:00:00Z' }, repository: { full_name: 'o/r' } } } }, { event: 'closed' }] : []);
    if (url.endsWith('/pulls/40')) return Response.json({ number: 40, merged: state.merged, html_url: 'https://github.com/o/r/pull/40', head: { sha: 'c'.repeat(40) } });
    if (url.includes('/check-runs')) return Response.json({ total_count: 1, check_runs: [{ name: 'test', status: 'completed', conclusion: 'success' }] });
    if (url.includes('/status')) return Response.json({ total_count: 0, statuses: [] });
    return new Response('{}', { status: 404 });
  };
  return { state, fetchImpl };
}
const fromIssue = async (svc) => (await svc.act({ action: 'mission.fromIssue', issue: 'o/r#12', cwd: root })).mission;

// ------------------------------------------------------------------ a chain also fires late

test('a run verified after its end is due at that moment, and a failed, cancelled or uncertain run never is', () => {
  const link = { afterId: 'a', since: '2026-11-10T00:00:00.000Z', handled: [] };
  const run = (id, status, more = {}) => ({ id, missionId: 'a', status, finishedAt: '2026-11-09T08:00:00.000Z', ...more });
  const later = { verifiedLater: { at: '2026-11-11T09:00:00.000Z', why: 'issue' } };
  // Ended before the link was made, verified after it: the verification is what counts.
  assert.deepEqual(dueChain(link, [run('r1', 'unverified', later)]), { run: run('r1', 'unverified', later), ids: ['r1'], late: true });
  assert.equal(dueChain(link, [run('r1', 'unverified')]), null);
  for (const status of ['failed', 'cancelled', 'uncertain', 'interrupted', 'waiting', 'running', 'paused']) { assert.equal(dueChain(link, [run('r1', status, later)]), null, status); assert.ok(Number.isNaN(verifiedAt(run('r1', status, later))), status); }
  assert.equal(dueChain({ ...link, handled: ['r1'] }, [run('r1', 'unverified', later)]), null);
  assert.equal(dueChain({ ...link, since: '2026-11-12T00:00:00.000Z' }, [run('r1', 'unverified', later)]), null);
  // A run that ended verified at once is not late.
  assert.equal(dueChain(link, [run('r2', 'verified', { finishedAt: '2026-11-10T08:00:00.000Z' })]).late, false);
});

test('a mission made from an issue starts the one chained after it when its pull request is merged, once, also across a restart', async () => {
  const hub = github(), file = newFile(), sc = controller();
  const one = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
  const first = await fromIssue(one), second = await create(one, passing('Announce it'));
  await chain(one, second.id, first.id); await start(one, first.id); await settled(one);
  assert.equal((await fresh(one, first.id)).status, 'unverified');
  // The run ended without passing evidence: nothing starts, however often it is looked at.
  assert.equal(await one.issueTick(), 0); assert.deepEqual(await one.chainTick(), []); assert.equal((await runsOf(one, second.id)).length, 0);
  hub.state.merged = true;
  assert.equal(await one.issueTick(), 1);
  await until(async () => (await runsOf(one, second.id)).some((r) => r.status === 'verified'), 'the chained run'); await settled(one);
  const [firstRun] = await runsOf(one, first.id), [chained] = await runsOf(one, second.id);
  assert.equal(firstRun.status, 'unverified'); assert.equal(firstRun.verifiedLater.why, 'issue');
  assert.equal(chained.trigger, 'chain'); assert.equal(chained.chainedFrom.runId, firstRun.id);
  const follower = await fresh(one, second.id), source = await fresh(one, first.id);
  assert.equal(source.status, 'verified');
  assert.match(follower.timeline.find((e) => e.kind === 'chain.started').message, /was verified after its run ended \(its pull request was merged\)/);
  assert.match(source.timeline.find((e) => e.kind === 'chain.fired').message, /Its verification, after the run ended, started "Announce it"/);
  noDash([follower.timeline, source.timeline]);
  for (let i = 0; i < 3; i++) { assert.equal(await one.issueTick(), 0); assert.deepEqual(await one.chainTick(), []); }
  assert.equal((await runsOf(one, second.id)).length, 1);
  one.dispose();
  const two = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
  for (let i = 0; i < 3; i++) { assert.equal(await two.issueTick(), 0); assert.deepEqual(await two.chainTick(), []); }
  assert.equal((await runsOf(two, second.id)).length, 1);
  two.dispose();
});

test('verified by hand after the merge, before the issue is read again: the chained mission still starts, once', async () => {
  const hub = github(), sc = controller();
  const svc = createMissionService({ sc, store: createStore(newFile()), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
  const first = await fromIssue(svc), second = await create(svc, passing('Tell the team'));
  await chain(svc, second.id, first.id); await start(svc, first.id); await settled(svc);
  assert.equal((await fresh(svc, first.id)).status, 'unverified');
  hub.state.merged = true;
  const mission = await fresh(svc, first.id);
  const result = await svc.act({ action: 'mission.verify', id: first.id, revision: mission.revision });
  assert.equal(result.mission.status, 'verified');
  await until(async () => (await runsOf(svc, second.id)).some((r) => r.status === 'verified'), 'the chained run'); await settled(svc);
  const [firstRun] = await runsOf(svc, first.id), [chained] = await runsOf(svc, second.id);
  assert.equal(firstRun.verifiedLater.why, 'checks'); assert.equal(chained.chainedFrom.runId, firstRun.id);
  const follower = await fresh(svc, second.id);
  assert.match(follower.timeline.find((e) => e.kind === 'chain.started').message, /its checks passed when run again/);
  for (let i = 0; i < 3; i++) { assert.equal(await svc.issueTick(), 0); assert.deepEqual(await svc.chainTick(), []); }
  assert.equal((await runsOf(svc, second.id)).length, 1);
  noDash([follower.timeline]);
  svc.dispose();
});

test('a restart between the merge being recorded and the start still starts the chained mission once', async () => {
  const hub = github(), file = newFile(), sc = controller();
  const one = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
  const first = await fromIssue(one), second = await create(one, passing('Announce it'));
  await chain(one, second.id, first.id); await start(one, first.id); await settled(one); one.dispose();
  // The verification is written as the issue check writes it, and the process stops before the chain is looked at.
  const stored = JSON.parse(await readFile(file, 'utf8'));
  stored.missions.find((m) => m.id === first.id).status = 'verified'; stored.runs[0].verifiedLater = { at: new Date().toISOString(), why: 'issue' };
  await writeFile(file, JSON.stringify(stored));
  const two = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
  assert.equal((await two.chainTick()).filter((row) => row.runId).length, 1);
  await until(async () => (await runsOf(two, second.id)).some((r) => r.status === 'verified'), 'the chained run'); await settled(two);
  assert.deepEqual(await two.chainTick(), []); assert.equal((await runsOf(two, second.id)).length, 1);
  two.dispose();
});

test('a late verification starts nothing when the last run failed or was cancelled', async () => {
  for (const status of ['failed', 'cancelled']) {
    const hub = github(), file = newFile(), sc = controller();
    const one = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
    const first = await fromIssue(one), second = await create(one, passing('Announce it'));
    await chain(one, second.id, first.id); await start(one, first.id); await settled(one); one.dispose();
    const stored = JSON.parse(await readFile(file, 'utf8')); stored.runs[0].status = status; await writeFile(file, JSON.stringify(stored));
    const two = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, fetchImpl: hub.fetchImpl });
    hub.state.merged = true;
    assert.equal(await two.issueTick(), 1); await settled(two);
    assert.equal((await fresh(two, first.id)).status, 'verified');
    assert.equal((await runsOf(two, first.id))[0].verifiedLater, undefined, status);
    assert.deepEqual(await two.chainTick(), []); assert.equal((await runsOf(two, second.id)).length, 0, status);
    two.dispose();
  }
});

// ------------------------------------------------------------------ wait for a person

const T0 = Date.parse('2026-11-11T09:00:00.000Z');
const twoSteps = (title, wait = { waitForGo: true }, more = {}) => passing(title, { steps: [{ id: 'prepare', title: 'Prepare', prompt: 'Write the release notes.' }, { id: 'publish', title: 'Publish', prompt: 'Publish the release to everyone.', dependsOn: ['prepare'], ...wait }], ...more });
const runOf = async (svc, id) => (await runsOf(svc, id)).at(-1);
const answer = async (svc, missionId, action) => { const run = await runOf(svc, missionId); return svc.act({ action, id: run.id, revision: run.revision }); };

test('a step may wait for a person, with a limit in whole minutes, and the setting travels in files', () => {
  const step = (more) => validateSteps([{ id: 'a', title: 'A', prompt: 'do', ...more }])[0];
  assert.equal(step({}).waitForGo, undefined); assert.equal(step({ waitForGo: 'yes' }).waitForGo, undefined);
  assert.deepEqual([step({ waitForGo: true }).waitForGo, step({ waitForGo: true }).waitLimitMinutes], [true, undefined]);
  assert.equal(step({ waitForGo: true, waitLimitMinutes: '45' }).waitLimitMinutes, 45); assert.equal(step({ waitForGo: true, waitLimitMinutes: '' }).waitLimitMinutes, undefined);
  // A limit without the switch is nothing.
  assert.equal(step({ waitLimitMinutes: 45 }).waitLimitMinutes, undefined);
  for (const bad of [-1, 1.5, '5e2', 10081, 'soon', [5]]) assert.throws(() => step({ waitForGo: true, waitLimitMinutes: bad }), /whole number of minutes from 1 to 10,080/, String(bad));
  assert.equal(mustAsk({ waitForGo: true }), true); assert.equal(mustAsk({ waitForGo: true, go: { askedAt: 'x' } }), true); assert.equal(mustAsk({ waitForGo: true, go: { answer: 'go' } }), false); assert.equal(mustAsk({}), false);
  assert.deepEqual(openWait({ id: 'a', waitLimitMinutes: 30 }, T0), { stepId: 'a', askedAt: '2026-11-11T09:00:00.000Z', until: '2026-11-11T09:30:00.000Z', limitMinutes: 30 });
  assert.equal(waitExpired({ until: '2026-11-11T09:30:00.000Z' }, T0 + 29 * 60_000), false); assert.equal(waitExpired({ until: '2026-11-11T09:30:00.000Z' }, T0 + 30 * 60_000), true); assert.equal(waitExpired({ until: null }, T0 + 1e12), false);
  // A mission file and a shared workflow keep the setting, and nothing else is added to a step without it.
  const steps = validateSteps([{ id: 'a', title: 'A', prompt: 'do' }, { id: 'b', title: 'B', prompt: 'do', dependsOn: ['a'], waitForGo: true, waitLimitMinutes: 20 }]);
  const file = missionPackage({ title: 'T', objective: 'O', steps });
  assert.deepEqual(file.steps.map((x) => [x.waitForGo, x.waitLimitMinutes]), [[undefined, undefined], [true, 20]]);
  assert.deepEqual(readMissionPackage(JSON.parse(JSON.stringify(file))).steps.map((x) => [x.waitForGo, x.waitLimitMinutes]), [[undefined, undefined], [true, 20]]);
  assert.throws(() => readMissionPackage({ ...file, steps: [{ ...file.steps[1], dependsOn: [], waitLimitMinutes: 99999 }] }), /whole number of minutes/);
  const shared = workflowPackage({ name: 'W' }, { number: 1, inputs: [], steps });
  assert.deepEqual(readWorkflowPackage(JSON.parse(JSON.stringify(shared))).steps.map((x) => [x.waitForGo, x.waitLimitMinutes]), [[undefined, undefined], [true, 20]]);
});

test('a run stops before a step that waits, says what the step is about to do, and Go starts it', async () => {
  const sc = controller(), svc = service(sc), mission = await create(svc, twoSteps('Release'));
  await start(svc, mission.id); await settled(svc);
  let run = await runOf(svc, mission.id);
  assert.equal(run.status, 'waiting'); assert.equal(run.wait.stepId, 'publish'); assert.equal(run.wait.until, null); assert.equal(run.error, null);
  assert.equal(waitingStep(run).title, 'Publish'); assert.equal(sc.prompts.length, 1, 'the step that waits was not sent');
  assert.deepEqual(run.steps.map((s) => s.status), ['unverified', 'pending']);
  // The notification goes the usual way: the status the harness already tells about, and one line in the attention list.
  const state = await svc.state(), item = state.attention.find((row) => row.runId === run.id);
  assert.equal(item.kind, 'waiting'); assert.match(item.message, /^Waiting for you before the step "Publish"\. It is about to do this: Publish the release to everyone\. Say Go or Stop on the Missions page\.$/);
  assert.match((await fresh(svc, mission.id)).timeline.at(-1).message, /Waiting for you before the step "Publish"/);
  // It is not a run to continue or to report on, and a second run is not started beside it.
  await assert.rejects(svc.act({ action: 'run.continue', id: run.id, revision: run.revision }), /say Go or Stop/);
  await assert.rejects(svc.act({ action: 'run.report', id: run.id }), /once the run has finished/);
  await assert.rejects(start(svc, mission.id), /unfinished work/);
  await assert.rejects(svc.act({ action: 'run.go', id: run.id, revision: run.revision - 1 }), /changed/);
  await answer(svc, mission.id, 'run.go'); await settled(svc);
  run = await runOf(svc, mission.id);
  assert.equal(run.status, 'verified'); assert.equal(run.wait, null); assert.equal(sc.prompts.length, 2);
  assert.equal(run.steps[1].go.answer, 'go'); assert.ok(run.steps[1].go.askedAt && run.steps[1].go.at);
  await assert.rejects(svc.act({ action: 'run.go', id: run.id, revision: run.revision }), /not waiting for you/);
  await assert.rejects(svc.act({ action: 'run.stop', id: run.id, revision: run.revision }), /not waiting for you/);
  const report = runReport(run, await fresh(svc, mission.id));
  assert.match(report, /- Waited for a person: asked \d{4}-\d\d-\d\d \d\d:\d\d UTC, Go said \d{4}-\d\d-\d\d \d\d:\d\d UTC \(\d+ seconds of waiting, not counted in the running time\)/);
  assert.match((await fresh(svc, mission.id)).timeline.find((e) => e.kind === 'wait.go').message, /You said Go: the step "Publish" starts\./);
  noDash([report, item, (await fresh(svc, mission.id)).timeline]);
  svc.dispose();
});

test('Stop ends the run as not approved: the step is never started, and nothing chained after it starts', async () => {
  const sc = controller(), svc = service(sc), mission = await create(svc, twoSteps('Release')), after = await create(svc, passing('Announce'));
  await chain(svc, after.id, mission.id); await start(svc, mission.id); await settled(svc);
  const { run } = await answer(svc, mission.id, 'run.stop'); await settled(svc);
  assert.equal(run.status, 'cancelled'); assert.ok(run.finishedAt); assert.equal(run.wait, null);
  assert.match(run.error, /^Not approved: you said Stop before the step "Publish"\. The step was not started, and the run ended\.$/);
  assert.deepEqual([run.steps[1].status, run.steps[1].go.answer, run.steps[1].attempts, run.steps[1].sessionId], ['cancelled', 'stop', 0, null]);
  assert.equal(sc.prompts.length, 1);
  assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, after.id)).length, 0);
  assert.match(runReport(run, mission), /Stop said .+ UTC\. Not approved: the step was not started\./);
  // The mission can be started again, and asks again.
  await start(svc, mission.id); await settled(svc); assert.equal((await runOf(svc, mission.id)).status, 'waiting');
  svc.dispose();
});

test('a run that waits is still waiting after a restart, and Go then starts the step', async () => {
  const file = newFile(), sc = controller();
  const make = () => createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {} });
  const one = make(), mission = await create(one, twoSteps('Release'));
  await start(one, mission.id); await settled(one); one.dispose();
  const two = make();
  assert.deepEqual(await two.recoverAfterRestart(), []); assert.deepEqual(await two.waitTick(), []);
  const run = await runOf(two, mission.id);
  assert.equal(run.status, 'waiting'); assert.equal(run.wait.stepId, 'publish'); assert.equal(run.restartCut, undefined); assert.equal(sc.prompts.length, 1);
  await answer(two, mission.id, 'run.go'); await settled(two);
  assert.equal((await runOf(two, mission.id)).status, 'verified'); assert.equal(sc.prompts.length, 2);
  two.dispose();
});

test('waiting does not count against the time budget', async () => {
  let t = T0; const sc = controller(), send = sc.prompt;
  // Each step takes one minute on the clock of the service.
  sc.prompt = async (request) => { t += 60_000; return send(request); };
  const svc = service(sc, { clock: () => new Date(t) }), mission = await create(svc, twoSteps('Release', { waitForGo: true }, { budget: { minutes: 10 } }));
  await start(svc, mission.id); await settled(svc);
  assert.equal((await runOf(svc, mission.id)).usage.ms, 60_000);
  t += 5 * 3_600_000;
  assert.equal((await runOf(svc, mission.id)).budgetUse.level, 'ok');
  await answer(svc, mission.id, 'run.go'); await settled(svc);
  const run = await runOf(svc, mission.id);
  assert.equal(run.status, 'verified'); assert.equal(run.usage.ms, 120_000); assert.equal(run.budgetUse.text, '2 of 10 minutes'); assert.equal(run.budgetWarning, undefined);
  svc.dispose();
});

test('with a limit, a wait nobody answered ends as not approved, also when the limit passed while the harness was down', async () => {
  let t = T0; const file = newFile(), sc = controller();
  const make = () => createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, clock: () => new Date(t) });
  const one = make(), mission = await create(one, twoSteps('Release', { waitForGo: true, waitLimitMinutes: 30 }));
  await start(one, mission.id); await settled(one);
  let run = await runOf(one, mission.id);
  assert.equal(run.wait.until, new Date(T0 + 30 * 60_000).toISOString());
  assert.match((await one.state()).attention.find((row) => row.runId === run.id).message, /Without an answer within 30 minutes, the wait ends as not approved\.$/);
  t += 29 * 60_000; assert.deepEqual(await one.waitTick(), []); assert.equal((await runOf(one, mission.id)).status, 'waiting');
  one.dispose(); t += 2 * 60_000;
  const two = make();
  assert.deepEqual(await two.waitTick(), [run.id]); assert.deepEqual(await two.waitTick(), []);
  run = await runOf(two, mission.id);
  assert.equal(run.status, 'cancelled'); assert.equal(run.steps[1].go.answer, 'expired'); assert.equal(run.steps[1].status, 'cancelled'); assert.equal(sc.prompts.length, 1);
  assert.match(run.error, /^Not approved: nobody said Go within 30 minutes for the step "Publish"\. The step was not started, and the run ended\.$/);
  assert.match(runReport(run, mission), /no answer within 30 minutes\. Not approved: the step was not started\./);
  assert.equal((await fresh(two, mission.id)).timeline.at(-1).kind, 'wait.expired');
  // Go that comes after the limit, before the timer looked, is not followed.
  await start(two, mission.id); await settled(two); t += 31 * 60_000;
  await assert.rejects(answer(two, mission.id, 'run.go'), /The time to answer had passed/);
  run = await runOf(two, mission.id); assert.equal(run.status, 'cancelled'); assert.equal(run.steps[1].go.answer, 'expired'); assert.equal(sc.prompts.length, 2);
  two.dispose();
});

test('a wait on the first step, a wait cancelled, and a workflow that waits', async () => {
  const sc = controller(), svc = service(sc);
  const mission = await create(svc, passing('Deploy', { steps: [{ id: 'deploy', title: 'Deploy', prompt: 'Deploy to production.', waitForGo: true }] }));
  await start(svc, mission.id); await settled(svc);
  let run = await runOf(svc, mission.id);
  assert.equal(run.status, 'waiting'); assert.equal(sc.made, 0, 'no session was made while it waits');
  ({ run } = await svc.act({ action: 'run.cancel', id: run.id, revision: run.revision }));
  assert.equal(run.status, 'cancelled'); assert.equal(waitingStep(run), null); assert.equal(attention({ runs: [run] }).length, 0);
  assert.match(runReport(run, mission), /The run ended before an answer, and the step was not started\./);
  const { workflow } = await svc.act({ action: 'workflow.save', name: 'Careful', steps: [{ id: 'one', title: 'One', prompt: 'Do it.', cwd: root, waitForGo: true, waitLimitMinutes: 5 }] });
  const preview = await svc.act({ action: 'workflow.dryRun', id: workflow.id }); assert.equal(preview.steps[0].waitForGo, true);
  const started = (await svc.act({ action: 'workflow.run', id: workflow.id })).run; await settled(svc);
  run = (await svc.state()).runs.find((r) => r.id === started.id); assert.equal(run.status, 'waiting'); assert.equal(run.wait.limitMinutes, 5);
  await svc.act({ action: 'run.go', id: run.id, revision: run.revision }); await settled(svc);
  assert.equal((await svc.state()).runs.find((r) => r.id === started.id).status, 'unverified'); assert.equal(sc.prompts.length, 1);
  svc.dispose();
});

// ------------------------------------------------------------------ numbers per mission

const NOW = Date.parse('2026-11-11T12:00:00.000Z'), daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const stored = (id, missionId, status, { days = 1, steps = [], more = {} } = {}) => ({ id, missionId, status, revision: 1, createdAt: daysAgo(days), finishedAt: daysAgo(days), steps: steps.map((usage, i) => ({ id: `s${i}`, ...(usage ? { usage } : {}) })), ...more });

test('the middle value, a short time, and what one run recorded', () => {
  assert.equal(median([]), null); assert.equal(median([5]), 5); assert.equal(median([9, 1, 5]), 5); assert.equal(median([1, 3, 5, 100]), 4); assert.equal(median([NaN, 2]), 2);
  assert.deepEqual([shortTime(40_400), shortTime(210_000), shortTime(3_600_000), shortTime(7_500_000), shortTime(NaN)], ['40 s', '3.5 min', '1 h 0 min', '2 h 5 min', null]);
  assert.deepEqual(runUsage({ steps: [] }), { ms: null, tokens: null, untracked: 0 });
  assert.deepEqual(runUsage({ steps: [{}, { usage: { ms: 1000, tokens: 0, untracked: 1 } }] }), { ms: 1000, tokens: null, untracked: 1 }, 'tokens nobody reported are not a zero');
  assert.deepEqual(runUsage({ steps: [{ usage: { ms: 1000, tokens: 500, untracked: 1 } }, { usage: { ms: 2000, tokens: 0, untracked: 0 } }] }), { ms: 3000, tokens: 500, untracked: 1 });
});

test('numbers per mission: runs of the last 30 days, the share that ended verified, the median time and the tokens that were recorded', () => {
  const missions = [{ id: 'a', title: 'Alpha', revision: 1 }, { id: 'b', title: 'Beta', revision: 1 }, { id: 'c', title: 'Gamma', revision: 1 }, { id: 'd', title: 'Delta', revision: 1 }];
  const use = (ms, tokens, untracked = 0) => ({ ms, tokens, untracked });
  const runs = [
    stored('a1', 'a', 'verified', { steps: [use(60_000, 1000), use(60_000, 500)] }),
    stored('a2', 'a', 'failed', { days: 2, steps: [use(600_000, 2000)] }),
    stored('a3', 'a', 'unverified', { days: 3, steps: [use(240_000, 0, 1)] }),
    // Cancelled and still going: counted as runs, their tokens too, and left out of the share and of the median.
    stored('a4', 'a', 'cancelled', { days: 4, steps: [use(5_000_000, 100)] }),
    stored('a5', 'a', 'running', { days: 0, steps: [use(1000, 50)] }),
    // Too old, or of no mission: not counted at all.
    stored('a6', 'a', 'verified', { days: 31, steps: [use(1, 999_999)] }),
    stored('w1', null, 'verified', { steps: [use(1, 999_999)] }),
    // Verified after its end: counts as verified. A late mark on a failed run does not.
    stored('b1', 'b', 'unverified', { steps: [use(30_000, 0, 1)], more: { verifiedLater: { at: daysAgo(0), why: 'issue' } } }),
    stored('b2', 'b', 'failed', { steps: [use(90_000, 0, 2)], more: { verifiedLater: { at: daysAgo(0), why: 'issue' } } }),
    // A run from before usage was recorded: no time, no tokens.
    stored('c1', 'c', 'verified', { steps: [null] }),
  ];
  // The trend of each row has its own test (features-r9.test.mjs), its two weeks (numbers-week-r13.test.mjs) and its 8 weeks (numbers-weeks-r15.test.mjs) too.
  const rows = Object.fromEntries(missionNumbers(missions, runs, NOW).map(({ trend, week, weeks, ...row }) => [row.id, row]));
  assert.deepEqual(rows.a, { id: 'a', title: 'Alpha', runs: 5, ended: 3, verified: 1, rate: 33, medianMs: 240_000, medianText: '4 min', tokens: 3650, untracked: 1 });
  assert.deepEqual(rows.b, { id: 'b', title: 'Beta', runs: 2, ended: 2, verified: 1, rate: 50, medianMs: 60_000, medianText: '1 min', tokens: null, untracked: 3 });
  assert.deepEqual(rows.c, { id: 'c', title: 'Gamma', runs: 1, ended: 1, verified: 1, rate: 100, medianMs: null, medianText: null, tokens: null, untracked: 0 });
  assert.deepEqual(rows.d, { id: 'd', title: 'Delta', runs: 0, ended: 0, verified: 0, rate: null, medianMs: null, medianText: null, tokens: null, untracked: 0 });
  assert.equal(DAYS, 30);
  // The file: what is not known is an empty cell, and a title is never a formula or a second column.
  const csv = numbersCsv({ rows: [rows.a, rows.b, rows.d, { ...rows.d, title: '=HYPERLINK("http://x","y"), z\nnext' }] });
  assert.deepEqual(csv.split('\r\n'), ['\uFEFFmission,runs,ended,verified,verified_percent,median_running_seconds,tokens,attempts_without_token_report', '"Alpha",5,3,1,33,240,3650,1', '"Beta",2,2,1,50,60,,3', '"Delta",0,0,0,,,,0', '"\'=HYPERLINK(""http://x"",""y""), z next",0,0,0,,,,0', '']);
  assert.equal(numbersFilename({ at: '2026-11-11T12:00:00.000Z' }), 'mission-numbers-2026-11-11.csv');
});

test('the numbers are computed once and kept until a run or a mission changes, or the hour turns', () => {
  const missions = [{ id: 'a', title: 'Alpha', revision: 1 }], runs = [stored('a1', 'a', 'verified', { steps: [{ ms: 1000, tokens: 10, untracked: 0 }] })];
  const read = numbersCache(), first = read(missions, runs, NOW);
  for (let i = 0; i < 50; i++) assert.equal(read(structuredClone(missions), structuredClone(runs), NOW + i * 1000), first, 'the same table, not a new one');
  assert.equal(read.computed(), 1);
  // A run that changed (its revision moved), a new run, a mission that changed, the next hour: each is computed once.
  const changed = [{ ...runs[0], revision: 2, status: 'failed' }];
  assert.equal(read(missions, changed, NOW).rows[0].rate, 0); assert.equal(read(missions, changed, NOW).rows[0].rate, 0); assert.equal(read.computed(), 2);
  assert.equal(read(missions, [...changed, stored('a2', 'a', 'verified')], NOW).rows[0].runs, 2); assert.equal(read.computed(), 3);
  assert.equal(read([{ ...missions[0], title: 'Renamed', revision: 2 }], changed, NOW).rows[0].title, 'Renamed'); assert.equal(read.computed(), 4);
  assert.notEqual(numbersKey(missions, runs, NOW), numbersKey(missions, runs, NOW + 3_600_000));
});

test('the page gets the numbers of real runs with its state, and the same table as a file', async () => {
  let t = Date.now(); const sc = controller({ usage: { inputTokens: 500, outputTokens: 100 } }), send = sc.prompt;
  sc.prompt = async (request) => { t += 90_000; return send(request); };
  const svc = service(sc, { clock: () => new Date(t) });
  const good = await create(svc, passing('Good one')), bad = await create(svc, failing('Bad one')), idle = await create(svc, passing('Never run'));
  let state = await svc.state();
  assert.deepEqual(state.numbers.rows.map((row) => [row.title, row.runs, row.rate, row.medianMs, row.tokens]), [['Good one', 0, null, null, null], ['Bad one', 0, null, null, null], ['Never run', 0, null, null, null]]);
  const before = state.numbers.key;
  assert.equal((await svc.state()).numbers.key, before);
  await start(svc, good.id); await settled(svc); await start(svc, good.id); await settled(svc); await start(svc, bad.id); await settled(svc);
  state = await svc.state(); assert.notEqual(state.numbers.key, before); assert.equal(state.numbers.days, 30);
  assert.deepEqual(state.numbers.rows.map((row) => [row.title, row.runs, row.ended, row.verified, row.rate, row.medianMs, row.medianText, row.tokens, row.untracked]),
    [['Good one', 2, 2, 2, 100, 90_000, '1.5 min', 1200, 0], ['Bad one', 1, 1, 0, 0, 90_000, '1.5 min', 600, 0], ['Never run', 0, 0, 0, null, null, null, null, 0]]);
  const file = await svc.act({ action: 'numbers.csv' });
  assert.match(file.filename, /^mission-numbers-\d{4}-\d\d-\d\d\.csv$/);
  assert.deepEqual(file.csv.trim().split('\r\n').slice(1), ['"Good one",2,2,2,100,90,1200,0', '"Bad one",1,1,0,0,90,600,0', '"Never run",0,0,0,,,,0']);
  // A model that reports no tokens: the time is there, the tokens are not known.
  const quiet = controller(), other = service(quiet), silent = await create(other, passing('Silent'));
  await start(other, silent.id); await settled(other);
  const [row] = (await other.state()).numbers.rows; assert.equal(row.tokens, null); assert.equal(row.untracked, 1); assert.notEqual(row.medianMs, null);
  noDash([state.numbers, file]); assert.equal(idle.title, 'Never run');
  svc.dispose(); other.dispose();
});
