/**
 * Round 5: the items round 4 left open in the missions plugin. A schedule after
 * an old chat was removed, the one retry when the second model cannot be
 * selected, time and tokens counted once, a set time lost on a crash, budgets
 * that are not plain numbers, deep drift snapshots and very long reports.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createStore } from './store.js';
import { createMissionService } from './index.js';
import { validateBudget, InputError } from './model.js';
import { addBudget } from './budget.js';
import { runReport, bounded } from './report.js';

const root = await mkdtemp(join(tmpdir(), 'vertex-missions-r5-'));
let files = 0;
const newFile = () => join(root, `state-${files++}.json`);
const EM_DASH = String.fromCharCode(0x2014);
const remote = (code, message) => Object.assign(new Error(message), { code });

/**
 * A session controller that answers like dsh: a session it no longer has is
 * `session/not-found`, and `down` makes every resolve fail the way a dsh that
 * cannot answer does (`gateway/internal`, or a throw).
 */
function controller({ hold = false, usage = null, catalog = null, end = () => 'completed' } = {}) {
  const agents = new Map(), prompts = [], created = [], cancelled = [], selected = [], resolved = [];
  const finishTurn = (sessionId, kind) => { const agent = agents.get(sessionId); agent.status = 'idle'; agent.events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] }, ...(usage ? { usage } : {}) } }, { type: 'turn/end', data: { reason: kind === 'error' ? { kind, error: { message: 'The model failed.' } } : { kind } } }); };
  const sc = {
    agents, prompts, created, cancelled, selected, resolved, down: null, made: 0,
    async create(request) { const sessionId = `session-${++sc.made}`, events = []; created.push(request); agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
    async resolveAgent(id) {
      resolved.push(id);
      if (sc.down === 'throw') throw new Error('socket hang up');
      if (sc.down) return { error: remote('gateway/internal', `resume failed for session "${id}"`) };
      return agents.has(id) ? { agent: agents.get(id) } : { error: remote('session/not-found', `session "${id}" not found`) };
    },
    async rename() {},
    async selectModel(request) { selected.push(request); },
    ...(catalog ? { async modelCatalog() { return catalog(); } } : {}),
    async prompt(request) { prompts.push(request); const agent = agents.get(request.sessionId); agent.status = 'running'; agent.events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: request.content } }); if (!hold) finishTurn(request.sessionId, end(request, prompts.length)); },
    async cancel({ sessionId }) { cancelled.push(sessionId); const agent = agents.get(sessionId); agent.status = 'idle'; agent.events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } }); },
    finish(sessionId, kind = 'completed') { finishTurn(sessionId, kind); },
  };
  return sc;
}
const service = (sc, options = {}) => createMissionService({ sc, store: createStore(newFile()), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, ...options });
const until = async (check, what = 'the condition') => { for (let i = 0; i < 400; i++) { if (await check()) return; await delay(5); } assert.fail(`${what} never came`); };
const SECOND = { groups: [{ id: 'litellm', models: [{ id: 'spark', name: 'Nemotron' }] }, { id: 'second', models: [{ id: 'opus', name: 'Claude Opus' }] }] };
const noDash = (value) => assert.ok(!JSON.stringify(value).includes(EM_DASH), 'no em dash in text for people');

// ---------------------------------------------------------------- schedules

test('a schedule goes on after the chat of an old run was removed, and still waits for a session that runs or a dsh that cannot answer', async () => {
  const sc = controller(); let at = Date.parse('2026-11-11T07:59:50Z');
  const svc = service(sc, { clock: () => new Date(at) });
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Daily', objective: 'work' } });
  await svc.act({ action: 'mission.schedule', id: mission.id, revision: 1, enabled: true, kind: 'daily', time: '09:00', timeZone: 'Europe/Paris' });
  const tick = async () => { at += 86_400_000; const rows = await svc.recurringTick(); await svc.idle(); return rows[0]; };
  assert.ok((await tick()).runId); assert.equal(sc.prompts.length, 1);
  // The person removes the chat of that run: dsh no longer has the session.
  sc.agents.delete('session-1');
  const second = await tick(); assert.equal(second.note, null); assert.ok(second.runId, 'a session that is gone has ended'); assert.equal(sc.prompts.length, 2);
  // dsh cannot answer right now: nobody knows whether the last session stopped, so nothing starts.
  for (const down of ['internal', 'throw']) {
    sc.down = down; const blocked = await tick();
    assert.equal(blocked.runId, null); assert.match(blocked.note, /^No run was started: A previous mission session is still active or unavailable\./); noDash(blocked.note);
  }
  sc.down = null; assert.ok((await tick()).runId); assert.equal(sc.prompts.length, 3);
  assert.equal((await svc.state()).runs.length, 3);
  // A run that was cancelled, whose session is then found running: never seen ended, it still blocks.
  const fresh = controller({ hold: true }), other = service(fresh);
  const m = (await other.act({ action: 'mission.create', mission: { title: 'Cut', objective: 'work' } })).mission;
  await other.act({ action: 'mission.start', id: m.id, revision: 1 }); await until(() => fresh.prompts.length === 1, 'the prompt');
  const run = (await other.state()).runs[0];
  await other.act({ action: 'run.cancel', id: run.id, revision: run.revision }); await other.idle();
  assert.equal((await other.state()).runs[0].status, 'cancelled');
  fresh.agents.get('session-1').status = 'running';
  const revision = () => other.state().then((state) => state.missions[0].revision);
  await assert.rejects(other.act({ action: 'mission.start', id: m.id, revision: await revision() }), /still active or unavailable/);
  fresh.agents.delete('session-1');
  assert.ok((await other.act({ action: 'mission.start', id: m.id, revision: await revision() })).run.id);
});

test('the sessions of an ended run are asked for once, not at every start', async () => {
  const sc = controller(), svc = service(sc);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Often', objective: 'work' } });
  const counts = [];
  for (let i = 0; i < 5; i++) {
    sc.resolved.length = 0;
    await svc.act({ action: 'mission.start', id: mission.id, revision: (await svc.state()).missions[0].revision });
    counts.push(sc.resolved.filter((id) => id !== `session-${i + 1}`).length); await svc.idle();
    // The chat of the run that just ended is removed: nothing can write in it again.
    sc.agents.delete(`session-${i + 1}`);
  }
  // Each start looks at the one run that ended since the last start, never at all of them again.
  assert.deepEqual(counts, [0, 1, 1, 1, 1]);
  const runs = (await svc.state()).runs; assert.deepEqual(runs.map((r) => r.sessionsEnded === true), [true, true, true, true, false]);
  assert.ok(runs.every((r) => r.revision > 0));
});

test('a set time whose start was cut by a crash is never started again, and the mission says it was missed', async () => {
  const file = newFile(), sc = controller(); let at = Date.parse('2026-11-11T07:59:50Z');
  // A store that stops answering after its nth write of a tick: the process died there.
  const open = (dieAfter = Infinity) => {
    const inner = createStore(file); let writes = 0, armed = false; const dead = () => armed && writes >= dieAfter;
    const store = { read: () => (dead() ? Promise.reject(new Error('killed')) : inner.read()), update: (fn) => (dead() ? Promise.reject(new Error('killed')) : inner.update(fn).then((value) => { if (armed) writes++; return value; })) };
    return { svc: createMissionService({ sc, store, pollMs: 1, followMs: 2000, backgroundLane: async () => {}, clock: () => new Date(at) }), arm: () => { armed = true; } };
  };
  let { svc, arm } = open(1);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Daily', objective: 'work' } });
  await svc.act({ action: 'mission.schedule', id: mission.id, revision: 1, enabled: true, kind: 'daily', time: '09:00', timeZone: 'Europe/Paris' });
  // 09:00: the next set time is written, and the process dies before the run is created.
  at += 30_000; arm(); await assert.rejects(svc.recurringTick(), /killed/); svc.dispose();
  let stored = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(stored.runs.length, 0); assert.equal(stored.missions[0].recurrence.nextRunAt, '2026-11-12T08:00:00.000Z', 'never twice: the set time is not there any more');
  // The harness is back: the next tick starts nothing for that time, and says so.
  ({ svc, arm } = open(2)); at += 30_000;
  const said = 'The set time 2026-11-11 08:00 UTC was missed: the harness stopped or failed while starting it. No run was started for it.'; noDash(said);
  assert.deepEqual(await svc.recurringTick(), [{ missionId: mission.id, runId: null, scheduledAt: '2026-11-11T08:00:00.000Z', note: said }]);
  assert.deepEqual(await svc.recurringTick(), [], 'said once');
  let state = await svc.state(), recurrence = state.missions[0].recurrence;
  assert.equal(state.runs.length, 0); assert.equal(sc.prompts.length, 0); assert.equal(recurrence.claimed, undefined);
  assert.deepEqual([recurrence.last.outcome, recurrence.last.scheduledAt, recurrence.last.note], ['missed', '2026-11-11T08:00:00.000Z', said]);
  assert.deepEqual(state.missions[0].timeline.filter((e) => e.kind.startsWith('recurring.')).map((e) => [e.kind, e.message]), [['recurring.set', 'Schedule on: Daily at 09:00 (Europe/Paris).'], ['recurring.missed', said]]);
  // The next day the process dies after the run was created: nothing is said to be missed.
  at += 86_400_000; arm(); await assert.rejects(svc.recurringTick(), /killed/); svc.dispose();
  ({ svc } = open()); at += 30_000;
  assert.deepEqual(await svc.recurringTick(), []);
  state = await svc.state(); recurrence = state.missions[0].recurrence;
  assert.equal(state.runs.length, 1); assert.equal(state.runs[0].scheduledAt, '2026-11-12T08:00:00.000Z'); assert.equal(recurrence.claimed, undefined);
  assert.deepEqual([recurrence.last.outcome, recurrence.last.runId, recurrence.last.note], ['started', state.runs[0].id, 'Started by its schedule.']);
  assert.equal(state.missions[0].timeline.filter((e) => e.kind === 'recurring.missed').length, 1);
  svc.dispose();
});

// ------------------------------------------------------------------- budget

test('an ended run whose chat is still there is looked at again at every start: a chat written in again blocks the next run', async () => {
  const sc = controller(), svc = service(sc);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Kept', objective: 'work' } });
  const start = async () => svc.act({ action: 'mission.start', id: mission.id, revision: (await svc.state()).missions[0].revision });
  await start(); await svc.idle(); await start(); await svc.idle();
  assert.deepEqual((await svc.state()).runs.map((r) => r.sessionsEnded === true), [false, false], 'idle is not ended for good');
  // The person opens the first run's chat and writes in it: it runs again.
  sc.agents.get('session-1').status = 'running';
  await assert.rejects(start(), /still active or unavailable/);
  sc.agents.get('session-1').status = 'idle';
  assert.ok((await start()).run.id); await svc.idle();
});

test('a step whose checks cannot be read after its turn ended is counted once, in time and in tokens', async () => {
  const sc = controller({ hold: true, usage: { inputTokens: 900, outputTokens: 300 } }); let at = Date.parse('2026-11-11T10:00:00Z');
  // The runtime service fails when the checks are read: `follow` throws after it counted the step.
  const svc = service(sc, { clock: () => new Date(at), optional: (name) => { if (name === 'vertexRuntime') throw new Error('The runtime is down.'); } });
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Counted', objective: 'work', budget: { minutes: 60, tokens: 100_000 } } });
  await svc.act({ action: 'mission.start', id: mission.id, revision: 1 }); await until(() => sc.prompts.length === 1, 'the prompt');
  at += 10 * 60_000; sc.finish('session-1'); await svc.idle();
  const run = (await svc.state()).runs[0];
  assert.equal(run.status, 'uncertain'); assert.equal(run.error, 'The runtime is down.');
  assert.deepEqual(run.usage, { ms: 10 * 60_000, tokens: 1200, untracked: 0 }); assert.deepEqual(run.steps[0].usage, { ms: 10 * 60_000, tokens: 1200, untracked: 0 });
});

// -------------------------------------------------------------------- retry

test('the retry on the second model when that model cannot be selected: the step is not sent again, and the timeline and the report say so', async () => {
  const sc = controller({ catalog: () => SECOND, end: () => 'error' });
  sc.selectModel = async (request) => { sc.selected.push(request); throw new Error('the key of the second model is over its budget'); };
  const svc = service(sc);
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Build', objective: 'work', retryOnSecond: true } });
  await svc.act({ action: 'mission.start', id: mission.id, revision: 1 }); await svc.idle();
  const state = await svc.state(), run = state.runs[0], step = run.steps[0];
  // The second model was asked for once, and nothing was sent to the default model in its place.
  assert.equal(sc.selected.length, 1); assert.equal(sc.prompts.length, 1);
  assert.equal(run.status, 'failed'); assert.equal(step.status, 'failed'); assert.equal(step.attempts, 1); assert.equal(step.history.length, 1);
  const said = 'Build: the retry on Claude Opus was not run, because Claude Opus could not be selected (the key of the second model is over its budget). The step stays failed: The model failed.';
  assert.equal(run.error, said); assert.equal(step.error, said); noDash(said);
  assert.deepEqual(run.retries.map((r) => [r.notRun, r.message]), [[true, said]]);
  const kinds = state.missions[0].timeline.map((e) => e.kind); assert.deepEqual(kinds.filter((k) => k.startsWith('retry.')), ['retry.second', 'retry.notRun']);
  assert.equal(state.missions[0].timeline.at(-1).message, said);
  await svc.act({ action: 'run.cancel', id: run.id, revision: run.revision }).catch(() => {});
  const report = runReport(run, state.missions[0]);
  assert.match(report, /- Retries on the second model: none \(one more was not run: see Retries\)/); assert.ok(report.includes(`: ${said}`)); assert.ok(!report.includes('tried once more')); assert.ok(!report.includes('automatic retry'));

  // Work a reviewer rejected: the same, and the review is not asked for again.
  const reject = controller({ catalog: () => SECOND });
  const prompt = reject.prompt.bind(reject); reject.prompt = async (request) => { await prompt(request); if (/review/i.test(request.content[0].text.split('\n')[0])) { const events = reject.agents.get(request.sessionId).events; events.at(-2).data.message.content[0].text = 'VERDICT: REJECT\nREASON: no test'; } };
  reject.selectModel = async (request) => { if (request.provider === 'second') throw new Error('unknown model'); reject.selected.push(request); };
  const r = service(reject);
  const steps = [{ id: 'build', title: 'Build', prompt: 'build it', role: 'coder' }, { id: 'review', title: 'Review', prompt: 'review it', role: 'reviewer', dependsOn: ['build'] }];
  const m = (await r.act({ action: 'mission.create', mission: { title: 'Crew', objective: 'work', retryOnSecond: true, steps } })).mission;
  await r.act({ action: 'mission.start', id: m.id, revision: 1 }); await r.idle();
  const crew = (await r.state()).runs[0];
  assert.equal(crew.status, 'failed'); assert.equal(reject.prompts.length, 2);
  assert.match(crew.error, /^Build: the retry on Claude Opus was not run, because Claude Opus could not be selected \(unknown model\)\. The work stays rejected by the reviewer\.$/);
});

test('two rejected steps, the second model selected for the first only: the retry that ran stays counted', async () => {
  const sc = controller({ catalog: () => SECOND }); let reviews = 0, second = 0;
  const prompt = sc.prompt.bind(sc); sc.prompt = async (request) => { await prompt(request); if (/review/i.test(request.content[0].text.split('\n')[0]) && ++reviews === 1) { const events = sc.agents.get(request.sessionId).events; events.at(-2).data.message.content[0].text = 'VERDICT: REJECT\nREASON: no test'; } };
  sc.selectModel = async (request) => { if (request.provider === 'second' && ++second > 1) throw new Error('unknown model'); sc.selected.push(request); };
  const svc = service(sc);
  const steps = [{ id: 'one', title: 'One', prompt: 'build one', role: 'coder' }, { id: 'two', title: 'Two', prompt: 'build two', role: 'coder' }, { id: 'review', title: 'Review', prompt: 'review it', role: 'reviewer', dependsOn: ['one', 'two'] }];
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Pair', objective: 'work', retryOnSecond: true, steps } });
  await svc.act({ action: 'mission.start', id: mission.id, revision: 1 }); await svc.idle();
  const state = await svc.state(), run = state.runs[0];
  assert.equal(run.status, 'failed'); assert.equal(second, 2); assert.equal(sc.prompts.length, 4, 'one, two, the review, and one again on the second model');
  assert.equal(run.retries.length, 1); const [entry] = run.retries;
  assert.equal(entry.notRun, undefined); assert.deepEqual(entry.stepIds, ['one', 'two']); assert.deepEqual(entry.notRunSteps, ['two']);
  assert.match(entry.message, /^One, Two: rejected by the reviewer, tried once more on Claude Opus\. Two: the retry on Claude Opus was not run, because Claude Opus could not be selected \(unknown model\)\. The work stays rejected by the reviewer\.$/); noDash(entry.message);
  assert.match(runReport(run, state.missions[0]), /- Retries on the second model: 1\n/);
});

test('a budget is a plain positive whole number, or the digits a form sends: nothing else is read as a limit', () => {
  assert.deepEqual(validateBudget({ minutes: 30, tokens: '50000' }), { minutes: 30, tokens: 50_000 });
  assert.deepEqual(validateBudget({ minutes: ' 30 ', tokens: '' }), { minutes: 30 });
  assert.equal(validateBudget({ minutes: null, tokens: 0 }), null);
  for (const bad of [[5], ['5'], '5e2', '0x10', '1.0', '+5', '-5', '5 000', '5,000', '0', true, {}, { valueOf: () => 5 }, 1.5, -1, Infinity, NaN, '1'.repeat(20)]) {
    for (const unit of ['minutes', 'tokens']) assert.throws(() => validateBudget({ [unit]: bad }), (error) => error instanceof InputError && /whole number from 1 to/.test(error.message), `${unit}: ${JSON.stringify(bad)}`);
  }
  // More budget for a paused run follows the same rule.
  assert.deepEqual(addBudget({ minutes: 10 }, { minutes: '15' }), { minutes: 25 }); assert.deepEqual(addBudget({ minutes: 10 }, { minutes: 15 }), { minutes: 25 });
  for (const bad of [[15], '1e3', '0x10', '15.0', true, 0, -5, '']) assert.equal(addBudget({ minutes: 10, tokens: 10 }, { minutes: bad, tokens: bad }), null, JSON.stringify(bad));
});

// -------------------------------------------------------------------- drift

test('drift snapshots that are deep or differ everywhere are refused: what is kept on disk stays near what was sent', async () => {
  const file = newFile(), svc = createMissionService({ sc: controller(), store: createStore(file) });
  const { mission } = await svc.act({ action: 'mission.create', mission: { title: 'Drift', objective: 'Compare snapshots', kind: 'drift' } });
  let revision = 1;
  const compare = (desired, observed) => svc.act({ action: 'drift.compare', id: mission.id, revision, source: 'state file', desired, observed }).then((answer) => { revision = answer.mission.revision; return answer; });
  const nest = (depth, leaf) => { let value = leaf; for (let i = 0; i < depth; i++) value = { a: value }; return value; };
  const before = (await stat(file)).size;
  // 3,000 levels are 18 kB as sent and tens of megabytes once written indented, three times over.
  for (const depth of [33, 3000, 9000]) await assert.rejects(compare(nest(depth, 1), nest(depth, 2)), (error) => error instanceof InputError && /^The snapshots are nested too deeply \(at most 32 levels\)\.$/.test(error.message), `depth ${depth}`);
  await assert.rejects(compare({ list: nest(40, [1]) }, {}), /nested too deeply/); await assert.rejects(compare({}, { list: [nest(40, 1)] }), /nested too deeply/);
  // Thousands of small differences: each would be kept with both values and a proposal line.
  const many = (value) => Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, value]));
  await assert.rejects(compare(many(1), many(2)), (error) => error instanceof InputError && /^These snapshots differ in 5,000 places \(at most 1,000 are kept\)\. Compare a smaller part\.$/.test(error.message));
  await assert.rejects(compare({ text: 'x'.repeat(100_000) }, {}), /bounded desired and observed/);
  assert.equal((await stat(file)).size, before, 'a refused comparison writes nothing');
  // What is allowed: 32 levels, and a large flat snapshot. The file stays within a few times what was sent.
  const deep = await compare(nest(31, { replicas: 2 }), nest(31, { replicas: 1 })); assert.equal(deep.mission.drift.changes.length, 1); assert.equal(deep.mission.drift.changes[0].path, `${'/a'.repeat(31)}/replicas`);
  const wide = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`key${i}`, 'x'.repeat(40)]));
  const sent = JSON.stringify([wide, { ...wide, key7: 'other' }]).length;
  const answer = await compare(wide, { ...wide, key7: 'other' }); assert.equal(answer.mission.drift.changes.length, 1);
  assert.ok((await stat(file)).size < 3 * sent, `${(await stat(file)).size} bytes kept for ${sent} sent`);
});

// ------------------------------------------------------------------- report

test('the report of a very long run is a bounded file, cut between two lines, with a note that says what is left out', () => {
  const long = (text, n) => `${text} `.repeat(n);
  const step = (i) => ({ id: `s${i}`, title: `Step ${i} ${long('émoji 🚀', 30)}`, status: 'verified', attempts: 2, usage: { ms: 60_000, tokens: 1000, untracked: 0 }, summary: long('Résumé `code` with a ``` fence and more 🚀', 60),
    history: Array.from({ length: 10 }, (_, a) => ({ attempt: a + 1, model: null, automatic: false, outcome: 'failed', reason: long('raison 🚀', 80) })),
    receipt: { status: 'verified', checks: Array.from({ length: 30 }, (_, c) => ({ id: `c${c}`, kind: 'http_json', label: `Check ${c} ${long('étiquette', 40)}`, status: 'passed', evidence: { body: long('preuve `x` ``` 🚀 <b>', 60) } })) } });
  const run = { id: 'r', name: 'Long', version: 1, status: 'verified', createdAt: '2026-11-11T08:00:00.000Z', finishedAt: '2026-11-11T20:00:00.000Z', steps: Array.from({ length: 400 }, (_, i) => step(i + 1)),
    retries: Array.from({ length: 30 }, () => ({ at: '2026-11-11T08:10:00.000Z', message: long('retry', 200) })), receipt: { status: 'verified', checks: [] } };
  const whole = runReport(run, null, { max: Infinity }), md = runReport(run);
  const few = { ...run, steps: run.steps.slice(0, 2) }, fewWhole = runReport(few, null, { max: Infinity });
  assert.ok(Buffer.byteLength(whole) > 8 * 1024 * 1024, 'the uncut report is far over the limit');
  const check = (text, max, whole) => {
    assert.ok(Buffer.byteLength(text) <= max + 200, `${Buffer.byteLength(text)} bytes for a limit of ${max}`);
    const lines = text.split('\n'), all = whole.split('\n'), note = lines.at(-2);
    // The note is the last paragraph, after a blank line, at the start of its line.
    assert.match(note, /^\[The rest of this report is left out: it is too long for one file\. [\d,]+ more lines? (is|are) not shown\.\]$/); assert.equal(lines.at(-1), ''); assert.equal(lines.at(-3), '');
    // Everything before it is whole lines of the report, in order: nothing is cut inside a line.
    const body = lines.slice(0, -3); assert.deepEqual(body, all.slice(0, body.length)); assert.equal(Number(note.match(/([\d,]+) more/)[1].replaceAll(',', '')), all.length - body.length);
    // So every code span is closed on its line, no character is cut in half, and the note follows text.
    for (const line of body) assert.equal((line.match(/(?<!\\)`/g) ?? []).length % 2, 0, line.slice(0, 80));
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text), 'no half character');
    assert.ok(body.at(-1).trim() && !/^#{1,6} /.test(body.at(-1))); assert.ok(!/^[> ]*(`{3,}|~{3,}|\\t| {4})/m.test(text), 'no line opens a code block'); assert.ok(!text.includes(EM_DASH));
  };
  check(md, 2 * 1024 * 1024, whole);
  // What a reader needs first is still there: the outcome, and the first steps whole.
  assert.ok(md.startsWith('# Run report: Long\n\n- Outcome: **verified**')); assert.ok(md.includes('### 1. Step 1 ')); assert.ok(!md.includes('### 400. '));
  // Wherever the limit falls (inside evidence, a quote, a heading, an emoji), the same holds.
  for (let max = 3000; max < 60_000; max += 331) check(runReport(few, null, { max }), max, fewWhole);
  // An answer that starts with a fence is still read as text in its quote, and backticks in prose open no code span.
  const fenced = runReport({ name: 'Fence', version: 1, status: 'failed', error: 'see `a', steps: [{ title: 'S', status: 'failed', summary: '```sh\nrm -rf x\n```\nDone <b>.' }] });
  assert.ok(fenced.includes('> \\`\\`\\`sh rm -rf x \\`\\`\\` Done \\<b>.')); assert.ok(fenced.includes('- Last message: see \\`a')); assert.ok(!/(?<!\\)`/.test(fenced));
  // A report under the limit is not touched, and a limit smaller than the first line gives the note alone.
  const small = runReport({ name: 'Short', version: 1, status: 'verified', steps: [] }); assert.ok(!small.includes('left out')); assert.equal(bounded(small), small);
  assert.match(bounded(small, 5), /^\[The rest of this report is left out: it is too long for one file\. \d+ more lines are not shown\.\]\n$/);
});
