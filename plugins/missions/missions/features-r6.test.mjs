/**
 * Round 6: the gallery of ready-made missions, chained missions, and two runs
 * of the same mission side by side.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createStore } from './store.js';
import { createMissionService } from './index.js';
import { InputError } from './model.js';
import { GALLERY, galleryCards, galleryMission } from './gallery.js';
import { readMissionPackage, missionPackage } from './portable.js';
import { chainLoop, validateChain, dueChain } from './chain.js';
import { compareRuns, comparisonMarkdown, comparisonFilename } from './compare.js';
import { runReport } from './report.js';

const root = await mkdtemp(join(tmpdir(), 'vertex-missions-r6-'));
let files = 0;
const newFile = () => join(root, `state-${files++}.json`);
const EM_DASH = String.fromCharCode(0x2014);
const noDash = (value) => assert.ok(!JSON.stringify(value).includes(EM_DASH), 'no em dash in text for people');
const remote = (code, message) => Object.assign(new Error(message), { code });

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

// ------------------------------------------------------------------ gallery

test('the gallery holds eight to ten ready-made missions, each a valid mission file with real instructions', () => {
  assert.ok(GALLERY.length >= 8 && GALLERY.length <= 10, `${GALLERY.length} entries`);
  assert.equal(new Set(GALLERY.map((g) => g.id)).size, GALLERY.length); assert.equal(new Set(GALLERY.map((g) => g.title)).size, GALLERY.length);
  for (const wanted of ['review-pull-request', 'fix-failing-test', 'update-dependencies', 'write-module-tests', 'weekly-health-report', 'release-notes', 'find-dead-code', 'security-pass-on-diff']) assert.ok(GALLERY.some((g) => g.id === wanted), wanted);
  noDash(GALLERY);
  for (const entry of GALLERY) {
    const fields = readMissionPackage(structuredClone(entry.package));
    assert.equal(fields.title, entry.title); assert.equal(fields.kind, 'task');
    // Nothing of a place on this machine, and nothing a mission cannot render.
    assert.equal(fields.cwd, undefined); assert.equal(fields.workspaceId, undefined); assert.equal(fields.environmentId, null); assert.equal(fields.capabilityProfileId, null);
    assert.ok(!JSON.stringify(entry.package).includes('{{'), `${entry.id}: a mission has no inputs`);
    assert.ok(fields.steps.every((s) => s.prompt.length > 300), `${entry.id}: instructions that say how to work`);
    assert.ok(entry.summary.length > 60 && entry.fill.length > 10, `${entry.id}: the card says what it does and what to fill in`);
    // A mission that ends without evidence is never "verified": each one has a check or a reviewer.
    assert.ok(fields.checks.length || fields.steps.some((s) => s.role === 'reviewer'), `${entry.id}: a way to be verified`);
    for (const check of [...fields.checks, ...fields.steps.flatMap((s) => s.checks)]) if (check.path) assert.ok(!check.path.startsWith('/') && !check.path.includes('..'), `${entry.id}: relative check path`);
    // It leaves again as a file like any mission.
    assert.equal(missionPackage({ ...fields }).format, 'vertex-mission/1');
  }
  const cards = galleryCards();
  assert.equal(cards.length, GALLERY.length); assert.ok(cards.every((c) => !('package' in c) && !('objective' in c) && c.steps >= 1));
  assert.equal(cards.find((c) => c.id === 'fix-failing-test').review, true); assert.equal(cards.find((c) => c.id === 'review-pull-request').steps, 1);
  assert.throws(() => galleryMission('nope'), (e) => e instanceof InputError && e.status === 404);
  assert.throws(() => galleryMission({ id: 'review-pull-request' }), InputError);
  assert.throws(() => galleryMission('__proto__'), InputError);
});

test('picking a ready-made mission makes a draft that is not started, and can be edited and started like any mission', async () => {
  const sc = controller(), svc = service(sc);
  const state = await svc.state();
  assert.equal(state.gallery.length, GALLERY.length);
  const { mission } = await svc.act({ action: 'mission.fromGallery', templateId: 'security-pass-on-diff' });
  assert.equal(mission.status, 'draft'); assert.equal(mission.title, 'Security pass on a diff'); assert.deepEqual(mission.source, { kind: 'gallery', templateId: 'security-pass-on-diff', fill: GALLERY.find((g) => g.id === 'security-pass-on-diff').fill });
  assert.equal(mission.revision, 1); assert.deepEqual(mission.sessionIds, []); assert.equal(mission.recurrence, undefined); assert.equal(mission.chain, undefined);
  assert.match(mission.timeline[0].message, /^Draft made from the ready-made mission "Security pass on a diff"\. It was not started\.$/);
  await settled(svc);
  assert.equal(sc.made, 0, 'no session'); assert.equal((await svc.state()).runs.length, 0, 'no run');
  // Twice gives two drafts: the gallery is not used up.
  const again = (await svc.act({ action: 'mission.fromGallery', templateId: 'security-pass-on-diff' })).mission; assert.notEqual(again.id, mission.id);
  await assert.rejects(svc.act({ action: 'mission.fromGallery', templateId: 'no-such' }), /No such ready-made mission\./);
  await assert.rejects(svc.act({ action: 'mission.fromGallery' }), /No such ready-made mission\./);
  // The person edits the draft, then starts it: the edited text is what the agent gets.
  const edited = (await svc.act({ action: 'mission.update', id: mission.id, revision: mission.revision, mission: { title: mission.title, objective: mission.objective.replace('WRITE A PULL REQUEST ADDRESS, A BRANCH, OR A COMMIT RANGE HERE', 'the branch fix/login'), kind: 'task', cwd: root, checks: mission.checks, steps: [] } })).mission;
  await start(svc, edited.id); await settled(svc);
  assert.equal(sc.prompts.length, 1); assert.match(sc.prompts[0].content[0].text, /Change to look at: the branch fix\/login/);
  // A crew entry keeps its roles: the second step is a review.
  const crew = (await svc.act({ action: 'mission.fromGallery', templateId: 'fix-failing-test' })).mission;
  assert.deepEqual(crew.steps.map((s) => [s.id, s.role, s.dependsOn]), [['fix', 'coder', []], ['review', 'reviewer', ['fix']]]); assert.equal(crew.retryOnSecond, true);
  svc.dispose();
});

// ------------------------------------------------------------------- chains

test('a link is refused when it would loop, names itself, or names a mission that is not there', () => {
  const missions = [{ id: 'a' }, { id: 'b', chain: { afterId: 'a' } }, { id: 'c', chain: { afterId: 'b' } }, { id: 'd' }];
  assert.equal(chainLoop(missions, 'a', 'c'), true, 'a after c, c after b, b after a');
  assert.equal(chainLoop(missions, 'a', 'b'), true); assert.equal(chainLoop(missions, 'd', 'c'), false); assert.equal(chainLoop(missions, 'c', 'a'), false);
  // A loop already in the store is never followed for ever, and nothing is added to it.
  const broken = [{ id: 'x', chain: { afterId: 'y' } }, { id: 'y', chain: { afterId: 'x' } }, { id: 'z' }];
  assert.equal(chainLoop(broken, 'z', 'x'), true);
  assert.equal(validateChain({ afterId: 'c' }, missions, 'd'), 'c');
  assert.equal(validateChain({ afterId: null }, missions, 'd'), null); assert.equal(validateChain({ afterId: '' }, missions, 'd'), null); assert.equal(validateChain({}, missions, 'd'), null);
  assert.throws(() => validateChain({ afterId: 'a' }, missions, 'a'), /cannot start after itself/);
  assert.throws(() => validateChain({ afterId: 'c' }, missions, 'a'), /This would make a loop/);
  assert.throws(() => validateChain({ afterId: 'nope' }, missions, 'a'), (e) => e.status === 404);
  assert.throws(() => validateChain({ afterId: { id: 'a' } }, missions, 'd'), InputError); assert.throws(() => validateChain(null, missions, 'd'), InputError);
});

test('only a verified run that ended after the link was made, and was not answered yet, is due', () => {
  const run = (id, status, finishedAt, missionId = 'a') => ({ id, missionId, status, finishedAt });
  const link = { afterId: 'a', since: '2026-11-11T10:00:00.000Z', handled: ['r3'] };
  assert.equal(dueChain(null, []), null); assert.equal(dueChain({ afterId: null }, [run('r', 'verified', '2026-11-11T11:00:00.000Z')]), null);
  for (const status of ['failed', 'cancelled', 'uncertain', 'unverified', 'waiting', 'interrupted', 'paused', 'running', 'queued', 'tonight']) assert.equal(dueChain(link, [run('r1', status, '2026-11-11T11:00:00.000Z')]), null, status);
  assert.equal(dueChain(link, [run('r1', 'verified', '2026-11-11T09:59:59.000Z')]), null, 'before the link');
  assert.equal(dueChain(link, [run('r3', 'verified', '2026-11-11T11:00:00.000Z')]), null, 'already answered');
  assert.equal(dueChain(link, [run('r1', 'verified', '2026-11-11T11:00:00.000Z', 'other')]), null, 'another mission');
  assert.equal(dueChain(link, [run('r1', 'verified', null)]), null, 'not finished');
  const due = dueChain(link, [run('r1', 'verified', '2026-11-11T11:00:00.000Z'), run('r2', 'verified', '2026-11-11T12:00:00.000Z'), run('r3', 'verified', '2026-11-11T13:00:00.000Z'), run('r4', 'failed', '2026-11-11T14:00:00.000Z')]);
  assert.equal(due.run.id, 'r2', 'one start, for the latest'); assert.deepEqual(due.ids, ['r1', 'r2'], 'and both are answered');
});

test('a verified end starts the mission chained after it once, and both timelines say so', async () => {
  const sc = controller(), svc = service(sc);
  const first = await create(svc, passing('Build the report')), second = await create(svc, passing('Send the report'));
  const linked = (await chain(svc, second.id, first.id)).mission;
  assert.equal(linked.chain.afterId, first.id); assert.equal(linked.chain.afterTitle, 'Build the report'); assert.equal(linked.chain.label, 'Starts when "Build the report" ends verified'); assert.equal(linked.revision, second.revision, 'a link does not change the revision');
  let view = await svc.state();
  assert.deepEqual(view.missions.find((m) => m.id === first.id).followers, [{ id: second.id, title: 'Send the report' }]); assert.deepEqual(view.missions.find((m) => m.id === second.id).followers, []);
  assert.match((await fresh(svc, second.id)).timeline.at(-1).message, /^Chain on: starts when "Build the report" ends verified\.$/);
  assert.match((await fresh(svc, first.id)).timeline.at(-1).message, /^"Send the report" now starts when this mission ends verified\.$/);
  // Nothing starts when the link is made.
  assert.deepEqual(await svc.chainTick(), []); assert.equal(view.runs.length, 0);
  const firstRun = await start(svc, first.id);
  await until(async () => (await runsOf(svc, second.id)).some((r) => r.status === 'verified'), 'the chained run');
  await settled(svc);
  const chained = await runsOf(svc, second.id);
  assert.equal(chained.length, 1); assert.equal(chained[0].trigger, 'chain'); assert.deepEqual(chained[0].chainedFrom, { missionId: first.id, runId: firstRun.id, title: 'Build the report' });
  const a = await fresh(svc, first.id), b = await fresh(svc, second.id);
  const fired = a.timeline.find((e) => e.kind === 'chain.fired'), startedBy = b.timeline.find((e) => e.kind === 'chain.started');
  assert.equal(fired.message, 'Its verified end started "Send the report".'); assert.deepEqual(fired.evidence, { followerId: second.id, afterRunId: firstRun.id, runId: chained[0].id });
  assert.equal(startedBy.message, 'Started because "Build the report" ended verified.'); assert.deepEqual(startedBy.evidence, { afterMissionId: first.id, afterRunId: firstRun.id, runId: chained[0].id });
  assert.equal(b.chain.last.outcome, 'started'); assert.equal(b.chain.last.runId, chained[0].id); assert.equal(b.chain.handled, 1); assert.equal(b.chain.claimed, undefined);
  // The same verified run never starts it again: not at the next ticks, and not after a restart.
  for (let i = 0; i < 3; i++) assert.deepEqual(await svc.chainTick(), []);
  assert.equal((await runsOf(svc, second.id)).length, 1); assert.equal(sc.made, 2);
  // The report of the chained run says how it started.
  assert.match(runReport((await runsOf(svc, second.id))[0], b), /- Started: by a chain, after "Build the report" ended verified/);
  // A second verified run of the first mission starts it a second time: once per run.
  await start(svc, first.id);
  await until(async () => (await runsOf(svc, second.id)).filter((r) => r.status === 'verified').length === 2, 'the second chained run');
  await settled(svc); assert.equal((await runsOf(svc, second.id)).length, 2);
  noDash(await svc.state());
  svc.dispose();
});

test('a chain survives a restart without firing twice for the same run', async () => {
  const file = newFile(), sc = controller();
  const one = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {} });
  const first = await create(one, passing('First')), second = await create(one, passing('Second'));
  await chain(one, second.id, first.id); await start(one, first.id);
  await until(async () => (await runsOf(one, second.id)).some((r) => r.status === 'verified'), 'the chained run'); await settled(one); one.dispose();
  const two = createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {} });
  for (let i = 0; i < 3; i++) assert.deepEqual(await two.chainTick(), []);
  assert.equal((await runsOf(two, second.id)).length, 1);
  two.dispose();
});

test('a run that failed, was cancelled, is uncertain or ended without evidence starts nothing', async () => {
  // Failed: the check of the first mission does not pass.
  { const sc = controller(), svc = service(sc); const first = await create(svc, failing('Failing')), second = await create(svc, passing('After failing')); await chain(svc, second.id, first.id);
    await start(svc, first.id); await settled(svc); assert.equal((await runsOf(svc, first.id))[0].status, 'failed');
    assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 0); assert.ok(!(await fresh(svc, second.id)).timeline.some((e) => ['chain.started', 'chain.skipped'].includes(e.kind))); svc.dispose(); }
  // The turn failed.
  { const sc = controller({ end: () => 'error' }), svc = service(sc); const first = await create(svc, passing('Erroring')), second = await create(svc, passing('After error')); await chain(svc, second.id, first.id);
    await start(svc, first.id); await settled(svc); assert.equal((await runsOf(svc, first.id))[0].status, 'failed'); assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 0); svc.dispose(); }
  // Stopped by a person: uncertain.
  { const sc = controller({ end: () => 'aborted' }), svc = service(sc); const first = await create(svc, passing('Stopped')), second = await create(svc, passing('After stop')); await chain(svc, second.id, first.id);
    await start(svc, first.id); await settled(svc); assert.equal((await runsOf(svc, first.id))[0].status, 'uncertain'); assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 0); svc.dispose(); }
  // No check at all: the run ends unverified, which is not "ended well".
  { const sc = controller(), svc = service(sc); const first = await create(svc, { title: 'No evidence', objective: 'work', cwd: root }), second = await create(svc, passing('After no evidence')); await chain(svc, second.id, first.id);
    await start(svc, first.id); await settled(svc); assert.equal((await runsOf(svc, first.id))[0].status, 'unverified'); assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 0); svc.dispose(); }
  // Cancelled while it ran.
  { const sc = controller({ hold: true }), svc = service(sc); const first = await create(svc, passing('Cancelled')), second = await create(svc, passing('After cancel')); await chain(svc, second.id, first.id);
    const run = await start(svc, first.id); await until(() => sc.prompts.length === 1, 'the prompt');
    const current = (await runsOf(svc, first.id))[0]; await svc.act({ action: 'run.cancel', id: run.id, revision: current.revision }); await settled(svc);
    assert.equal((await runsOf(svc, first.id))[0].status, 'cancelled'); assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 0); assert.equal(sc.made, 1); svc.dispose(); }
});

test('a run that was verified before the link was made starts nothing', async () => {
  const sc = controller(), svc = service(sc);
  const first = await create(svc, passing('Old success')), second = await create(svc, passing('Linked later'));
  await start(svc, first.id); await settled(svc); assert.equal((await runsOf(svc, first.id))[0].status, 'verified');
  await delay(5); await chain(svc, second.id, first.id);
  assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 0);
  svc.dispose();
});

test('a loop is refused through the page, and a chain of three runs each mission once', async () => {
  const sc = controller(), svc = service(sc);
  const a = await create(svc, passing('A')), b = await create(svc, passing('B')), c = await create(svc, passing('C'));
  await chain(svc, b.id, a.id); await chain(svc, c.id, b.id);
  await assert.rejects(chain(svc, a.id, c.id), /This would make a loop/);
  await assert.rejects(chain(svc, a.id, b.id), /This would make a loop/);
  await assert.rejects(chain(svc, a.id, a.id), /cannot start after itself/);
  await assert.rejects(chain(svc, a.id, 'missing'), /No such mission to start after\./);
  await assert.rejects(svc.act({ action: 'mission.chain', id: a.id, revision: 99, afterId: null }), /This item changed/);
  assert.equal((await fresh(svc, a.id)).chain, undefined);
  await start(svc, a.id);
  await until(async () => (await runsOf(svc, c.id)).some((r) => r.status === 'verified'), 'the end of the chain'); await settled(svc);
  for (const m of [a, b, c]) assert.equal((await runsOf(svc, m.id)).length, 1, m.title);
  assert.equal(sc.made, 3);
  // Turned off: both timelines say so, and the next verified end starts nothing.
  const off = (await chain(svc, b.id, null)).mission; assert.equal(off.chain, undefined);
  assert.equal((await fresh(svc, b.id)).timeline.at(-1).message, 'Chain off: this mission no longer starts after another one.');
  assert.ok((await fresh(svc, a.id)).timeline.some((e) => e.message === '"B" no longer starts when this mission ends verified.'));
  await start(svc, a.id); await settled(svc); await svc.chainTick(); await settled(svc);
  assert.equal((await runsOf(svc, b.id)).length, 1); assert.equal((await runsOf(svc, a.id)).length, 2);
  svc.dispose();
});

test('a loop written in the store by hand is stopped when it would fire', async () => {
  const file = newFile(), store = createStore(file), sc = controller();
  const svc = createMissionService({ sc, store, pollMs: 1, followMs: 2000, backgroundLane: async () => {} });
  const a = await create(svc, passing('Ping')), b = await create(svc, passing('Pong'));
  await chain(svc, b.id, a.id);
  await store.update((data) => { data.missions.find((m) => m.id === a.id).chain = { afterId: b.id, since: new Date(0).toISOString(), handled: [], last: null }; });
  await start(svc, a.id); await settled(svc); await svc.chainTick(); await settled(svc); await svc.chainTick(); await settled(svc);
  assert.equal((await runsOf(svc, a.id)).length, 1); assert.equal((await runsOf(svc, b.id)).length, 0); assert.equal(sc.made, 1);
  assert.match((await fresh(svc, b.id)).timeline.find((e) => e.kind === 'chain.skipped').message, /^"Ping" ended verified, but no run was started: the chain leads back to this mission, so it was stopped here\.$/);
  assert.match((await fresh(svc, a.id)).timeline.find((e) => e.kind === 'chain.notFired').message, /^Its verified end did not start "Pong": the chain leads back/);
  svc.dispose();
});

test('a mission whose own run is not finished is not started, and that verified run is not kept for later', async () => {
  let n = 0; const sc = controller({ hold: true }), svc = service(sc);
  const first = await create(svc, passing('Quick')), second = await create(svc, passing('Slow'));
  await chain(svc, second.id, first.id);
  await start(svc, second.id); await until(() => sc.prompts.length === 1, 'the slow run'); n = sc.prompts.length;
  await start(svc, first.id); await until(() => sc.prompts.length === n + 1, 'the quick run'); sc.finish('session-2');
  await until(async () => (await fresh(svc, second.id)).timeline.some((e) => e.kind === 'chain.skipped'), 'the skipped start');
  const skipped = (await fresh(svc, second.id)).timeline.find((e) => e.kind === 'chain.skipped');
  assert.equal(skipped.message, '"Quick" ended verified, but no run was started: the previous run of this mission was not finished (running).');
  assert.equal((await fresh(svc, second.id)).chain.last.outcome, 'skipped');
  assert.equal((await fresh(svc, first.id)).timeline.find((e) => e.kind === 'chain.notFired').message, 'Its verified end did not start "Slow": the previous run of this mission was not finished (running).');
  sc.finish('session-1'); await settled(svc);
  assert.deepEqual(await svc.chainTick(), []); assert.equal((await runsOf(svc, second.id)).length, 1, 'the missed start is not done later');
  svc.dispose();
});

test('a start that was cut is never done again, and the timeline says what happened to it', async () => {
  const file = newFile(), store = createStore(file), sc = controller();
  const svc = createMissionService({ sc, store, pollMs: 1, followMs: 2000, backgroundLane: async () => {} });
  const first = await create(svc, passing('Cut first')), second = await create(svc, passing('Cut second'));
  await chain(svc, second.id, first.id);
  // The process died after the claim and before the run was made.
  await store.update((data) => { const m = data.missions.find((x) => x.id === second.id); m.chain.handled = ['gone-run']; m.chain.claimed = { runId: 'gone-run', at: new Date().toISOString() }; });
  const results = await svc.chainTick();
  assert.equal(results.length, 1); assert.equal(results[0].runId, null);
  const after = await fresh(svc, second.id);
  assert.equal(after.chain.last.outcome, 'missed'); assert.equal(after.chain.claimed, undefined);
  assert.equal(after.timeline.at(-1).message, '"Cut first" ended verified, and the start that followed was cut: the harness stopped or failed while starting it. No run was started for it.');
  assert.equal((await runsOf(svc, second.id)).length, 0); assert.deepEqual(await svc.chainTick(), []);
  // The same verified run cannot make a second run even when something asks for it twice.
  const run = await start(svc, first.id);
  await until(async () => (await runsOf(svc, second.id)).some((r) => r.status === 'verified'), 'the chained run'); await settled(svc);
  await store.update((data) => { data.missions.find((x) => x.id === second.id).chain.handled = []; });
  const again = await svc.chainTick();
  assert.equal(again.length, 1); assert.equal(again[0].runId, null); assert.match(again[0].note, /That verified run already started this mission\./);
  assert.equal((await runsOf(svc, second.id)).filter((r) => r.chainedFrom?.runId === run.id).length, 1);
  svc.dispose();
});

test('a link does not travel in a mission file, and stays when the mission is edited', async () => {
  const sc = controller(), svc = service(sc);
  const first = await create(svc, passing('Source')), second = await create(svc, passing('Target'));
  await chain(svc, second.id, first.id);
  const exported = (await svc.act({ action: 'mission.export', id: second.id })).package;
  assert.ok(!('chain' in exported) && !JSON.stringify(exported).includes(first.id));
  const m = await fresh(svc, second.id);
  const edited = (await svc.act({ action: 'mission.update', id: second.id, revision: m.revision, mission: passing('Target, renamed') })).mission;
  assert.equal(edited.chain.afterId, first.id);
  assert.deepEqual((await fresh(svc, first.id)).followers, [{ id: second.id, title: 'Target, renamed' }]);
  svc.dispose();
});

// ------------------------------------------------------------------ compare

const SECOND = { groups: [{ id: 'litellm', models: [{ id: 'spark', name: 'Nemotron' }] }, { id: 'second', models: [{ id: 'opus', name: 'Claude Opus' }] }] };
const sample = (more = {}) => ({ id: 'aaaaaaaa-1', name: 'Weekly report', workflowId: 'mission:m1', missionId: 'm1', version: 3, status: 'verified', createdAt: '2026-11-10T09:00:00.000Z', finishedAt: '2026-11-10T09:10:00.000Z', acceptanceChecks: [{ id: 'pr-1', kind: 'github_pr', repo: 'acme/site', number: 7, head: 'a'.repeat(40) }],
  steps: [{ id: 'build', title: 'Build', status: 'verified', attempts: 1, checks: [], usage: { ms: 120_000, tokens: 4000, untracked: 0 }, history: [{ attempt: 1, model: null, outcome: 'verified' }] }, { id: 'review', title: 'Review', role: 'reviewer', status: 'verified', attempts: 1, checks: [], usage: { ms: 30_000, tokens: 900, untracked: 0 }, model: { provider: 'second', model: 'opus', name: 'Claude Opus' }, ranOn: { provider: 'second', model: 'opus', name: 'Claude Opus' } }],
  receipt: { status: 'verified', checkedAt: '2026-11-10T09:10:00.000Z', checks: [{ id: 'build/file', label: 'report.md is there', status: 'passed' }, { id: 'mission/pr-1', label: 'acme/site#7', status: 'passed' }] }, ...more });

test('two runs side by side: status, time, tokens, model of each step, checks, pull requests, and what differs', () => {
  const a = sample();
  const b = sample({ id: 'bbbbbbbb-2', version: 4, status: 'failed', createdAt: '2026-11-11T09:00:00.000Z', finishedAt: '2026-11-11T09:30:00.000Z', error: 'Acceptance checks failed for Build.', retries: [{ at: '2026-11-11T09:05:00.000Z', stepIds: ['build'], outcome: 'failed', model: 'opus', message: 'Build: failed, tried once more on Claude Opus.' }],
    acceptanceChecks: [{ id: 'pr-1', kind: 'github_pr', repo: 'acme/site', number: 7, head: 'a'.repeat(40) }, { id: 'pr-2', kind: 'github_pr', repo: 'acme/site', number: 9, head: 'b'.repeat(40) }],
    steps: [{ id: 'build', title: 'Build', status: 'failed', attempts: 2, checks: [], usage: { ms: 600_000, tokens: 21_000, untracked: 0 }, history: [{ attempt: 1, model: null, outcome: 'failed' }, { attempt: 2, model: { provider: 'second', model: 'opus', name: 'Claude Opus' }, automatic: true, outcome: 'failed' }] }, { id: 'review', title: 'Review', role: 'reviewer', status: 'pending', attempts: 0, checks: [] }, { id: 'publish', title: 'Publish', status: 'pending', attempts: 0, checks: [] }],
    receipt: { status: 'failed', checkedAt: '2026-11-11T09:30:00.000Z', checks: [{ id: 'build/file', label: 'report.md is there', status: 'failed' }, { id: 'mission/pr-1', label: 'acme/site#7', status: 'passed' }, { id: 'mission/pr-2', label: 'acme/site#9', status: 'unknown' }] } });
  const c = compareRuns(a, b);
  assert.equal(c.name, 'Weekly report'); assert.deepEqual(c.runs.map((r) => [r.short, r.status, r.version, r.elapsedMs, r.ms, r.tokens, r.attempts, r.retries, r.checksPassed, r.checksTotal]), [['aaaaaaaa', 'verified', 3, 600_000, 150_000, 4900, 2, 0, 2, 2], ['bbbbbbbb', 'failed', 4, 1_800_000, 600_000, 21_000, 2, 1, 1, 3]]);
  const row = (key) => c.rows.find((r) => r.key === key);
  assert.deepEqual([row('status').a, row('status').b, row('status').differs], ['verified', 'failed', true]);
  assert.deepEqual([row('time').a, row('time').b, row('time').differs], ['2.5 minutes', '10 minutes', true]);
  assert.deepEqual([row('tokens').a, row('tokens').b, row('tokens').differs], ['4,900', '21,000', true]);
  assert.deepEqual([row('checks').a, row('checks').b], ['2 of 2', '1 of 3']); assert.equal(row('started').differs, false); assert.equal(row('createdAt').differs, false);
  const step = (id) => c.steps.find((s) => s.id === id);
  assert.deepEqual([step('build').a.model, step('build').b.model, step('build').differs], ['default model', 'Claude Opus', ['status', 'model', 'attempts', 'time', 'tokens']]);
  assert.equal(step('review').a.model, 'Claude Opus'); assert.equal(step('review').b.model, null, 'a step that did not start ran on nothing'); assert.deepEqual(step('review').differs, ['status', 'attempts', 'time', 'tokens']);
  assert.equal(step('publish').a, null); assert.deepEqual(step('publish').differs, ['presence']);
  assert.deepEqual(c.checks.map((k) => [k.label, k.a, k.b, k.differs]), [['report.md is there', 'passed', 'failed', true], ['acme/site#7', 'passed', 'passed', false], ['acme/site#9', null, 'unknown', true]]);
  assert.deepEqual(c.pullRequests, { a: ['https://github.com/acme/site/pull/7'], b: ['https://github.com/acme/site/pull/7', 'https://github.com/acme/site/pull/9'], both: ['https://github.com/acme/site/pull/7'], onlyA: [], onlyB: ['https://github.com/acme/site/pull/9'] });
  for (const wanted of ['Run A ended verified, run B ended failed.', 'The definition changed between the two runs: version 3 for run A, version 4 for run B.', 'Run B ran 7.5 minutes longer (2.5 minutes for A, 10 minutes for B).', 'Run B used 16,100 more tokens (4,900 for A, 21,000 for B).', 'Retries on the second model: 0 in run A, 1 in run B.', 'Step "Build": verified in run A, failed in run B.', 'Step "Build" ran on default model in run A and on Claude Opus in run B.', 'Step "Build" took 1 attempt in run A and 2 in run B.', 'Step "Publish" is only in run B.', 'Check "report.md is there": passed in run A, failed in run B.', 'Check "acme/site#9": not there in run A, unknown in run B.', 'Only run B is about https://github.com/acme/site/pull/9.']) assert.ok(c.differences.includes(wanted), `${wanted}\n${c.differences.join('\n')}`);
  const md = comparisonMarkdown(c, { title: 'Weekly report', kind: 'task' });
  for (const wanted of ['# Comparison of two runs: Weekly report', '- Mission: Weekly report (task)', '- Run A: started 2026-11-10 09:00 UTC, verified (aaaaaaaa)', '- Run B: started 2026-11-11 09:00 UTC, failed (bbbbbbbb)', '## What differs', '- Run A ended verified, run B ended failed.', '## Side by side', '| Status | verified | failed | differs |', '| Tokens | 4,900 | 21,000 | differs |', '| Started | by hand | by hand | same |', '## Steps', '| Build | verified, default model, 1 attempt, 2 minutes, tokens: 4,000 | failed, Claude Opus, 2 attempts, 10 minutes, tokens: 21,000 | differs: status, model, attempts, time, tokens |', '| Publish | not in this run | pending (not started) | differs: presence |', '## Checks', '| report.md is there | passed | failed | differs |', '| acme/site#9 | not there | unknown | differs |', '## Pull requests', 'In both runs:', 'Only in run B:', '- https://github.com/acme/site/pull/9', '## Last messages', '- Run B: Acceptance checks failed for Build.']) assert.ok(md.includes(wanted), `${wanted}\n${md}`);
  assert.ok(!md.includes('Only in run A')); noDash(md); noDash(c);
  assert.equal(comparisonFilename(a, b), 'weekly-report-comparison-2026-11-11.md');
});

test('two runs that went the same way differ in nothing, and the file says so', () => {
  const c = compareRuns(sample(), sample({ id: 'cccccccc-3', createdAt: '2026-11-12T09:00:00.000Z', finishedAt: '2026-11-12T09:10:00.000Z' }));
  assert.deepEqual(c.differences, []); assert.ok(c.rows.every((r) => !r.differs)); assert.ok(c.steps.every((s) => !s.differs.length)); assert.ok(c.checks.every((k) => !k.differs));
  assert.ok(comparisonMarkdown(c).includes('Nothing differs between these two runs in status, models, attempts, checks or pull requests.'));
  // Runs with nothing in them still compare.
  const empty = compareRuns({ id: 'x', name: 'Empty', status: 'queued', version: 1, createdAt: '2026-11-12T09:00:00.000Z', steps: [] }, { id: 'y', name: 'Empty', status: 'cancelled', version: 1, createdAt: '2026-11-12T10:00:00.000Z', finishedAt: '2026-11-12T10:00:01.000Z', steps: [] });
  assert.ok(empty.differences.includes('Run A is queued, run B ended cancelled.'));
  const md = comparisonMarkdown(empty); assert.ok(md.includes('These runs have no steps.') && md.includes('Neither run has a check.') && md.includes('Neither run is about a pull request.') && md.includes('| To | not finished |'));
});

test('text of a model or a tool is data in the comparison file: no table is broken, no tag is opened, no credential leaves', () => {
  const token = `ghp_${'a1B2'.repeat(9)}`;
  const nasty = sample({ id: 'dddddddd-4', name: '# Report | <script>alert(1)</script>', error: `Failed with ${token} | <!-- hidden`, steps: [{ id: 'build', title: 'Build | <b>bold</b>\n| injected | row |', status: 'failed', attempts: 1, checks: [], usage: { ms: 1000, tokens: 5, untracked: 0 }, ranOn: { provider: 'p', model: 'm', name: 'Model | `x` [link](http://evil.test)' }, error: 'boom' }], receipt: { status: 'failed', checkedAt: '2026-11-10T09:10:00.000Z', checks: [{ id: 'c', label: 'check | [x](http://evil.test) <img src=x>', status: 'failed' }] } });
  const md = comparisonMarkdown(compareRuns(sample(), nasty));
  assert.ok(!md.includes(token), 'the token is removed'); assert.ok(!/(^|[^\\])<(script|b|img|!--)/.test(md), md); assert.ok(!/(^|[^\\])\[(link|x)\]/.test(md), md);
  // Every row of every table keeps its four cells: a bar in a text does not add one.
  for (const line of md.split('\n').filter((l) => l.startsWith('|'))) assert.equal(line.replace(/\\\|/g, '').split('|').length - 1, 5, line);
  assert.ok(md.split('\n').every((line) => !line.startsWith('| injected')));
  assert.ok(Buffer.byteLength(comparisonMarkdown(compareRuns(sample(), nasty), null, { max: 400 })) < 600);
});

test('the service compares two runs of the same mission, real ones, and refuses the rest', async () => {
  let turn = 0;
  const sc = controller({ catalog: SECOND, usage: () => ({ inputTokens: 100 * ++turn, outputTokens: 10 }) }), svc = service(sc);
  const mission = await create(svc, passing('Compared', { steps: [{ id: 'build', title: 'Build', prompt: 'build it', dependsOn: [], checks: [{ id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' }] }] }));
  const one = await start(svc, mission.id); await settled(svc);
  // The second run is of a changed definition: its step has a model of its own.
  const m = await fresh(svc, mission.id);
  await svc.act({ action: 'mission.update', id: mission.id, revision: m.revision, mission: passing('Compared', { steps: [{ id: 'build', title: 'Build', prompt: 'build it', dependsOn: [], model: { provider: 'second', model: 'opus' }, checks: [{ id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' }] }] }) });
  const two = await start(svc, mission.id); await settled(svc);
  const answer = await svc.act({ action: 'run.compare', a: one.id, b: two.id });
  assert.deepEqual(answer.comparison.runs.map((r) => r.status), ['verified', 'verified']); assert.deepEqual(answer.comparison.runs.map((r) => r.tokens), [110, 210]);
  assert.deepEqual(answer.comparison.steps.map((s) => [s.a.model, s.b.model]), [['default model', 'opus']]);
  assert.ok(answer.comparison.differences.includes('Step "Build" ran on default model in run A and on opus in run B.'));
  assert.ok(answer.comparison.differences.some((d) => d.startsWith('The definition changed between the two runs')));
  assert.match(answer.filename, /^compared-comparison-\d{4}-\d\d-\d\d\.md$/); assert.ok(answer.markdown.startsWith('# Comparison of two runs: Compared\n\n- Mission: Compared (task)'));
  // The order is the person's: A and B swap.
  assert.deepEqual((await svc.act({ action: 'run.compare', a: two.id, b: one.id })).comparison.runs.map((r) => r.id), [two.id, one.id]);
  // An archived run still compares.
  const archived = (await svc.state()).runs.find((r) => r.id === one.id); await svc.act({ action: 'run.archive', id: one.id, revision: archived.revision });
  assert.equal((await svc.act({ action: 'run.compare', a: one.id, b: two.id })).comparison.runs[0].id, one.id);
  const other = await create(svc, passing('Another')); const three = await start(svc, other.id); await settled(svc);
  await assert.rejects(svc.act({ action: 'run.compare', a: one.id, b: three.id }), /Choose two runs of the same mission\./);
  await assert.rejects(svc.act({ action: 'run.compare', a: one.id, b: one.id }), /Choose two different runs\./);
  await assert.rejects(svc.act({ action: 'run.compare', a: one.id, b: 'nope' }), (e) => e.status === 404);
  await assert.rejects(svc.act({ action: 'run.compare', a: one.id }), (e) => e.status === 404);
  svc.dispose();
});
