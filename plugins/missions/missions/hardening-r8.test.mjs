/**
 * Round 8 hardening of the round 6 and 7 mission features: chains (also after a
 * late verification), a step that waits for Go, and the numbers per mission.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createStore } from './store.js';
import { createMissionService } from './index.js';
import { skippedMessages } from './chain.js';
import { shortTime, missionNumbers, numbersCsv } from './numbers.js';

const root = await mkdtemp(join(tmpdir(), 'vertex-missions-r8-'));
let files = 0;
const newFile = () => join(root, `state-${files++}.json`);
const EM_DASH = String.fromCharCode(0x2014);
const noDash = (value) => assert.ok(!JSON.stringify(value).includes(EM_DASH), 'no em dash in text for people');
const remote = (code, message) => Object.assign(new Error(message), { code });
process.env.GH_TOKEN ??= 'test-fixture';

/** A session controller that answers like dsh. `end(request, n)` says how the nth turn ends. */
function controller({ hold = false, end = () => 'completed' } = {}) {
  const agents = new Map(), prompts = [];
  const finishTurn = (sessionId, kind) => { const agent = agents.get(sessionId); agent.status = 'idle'; agent.events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } }, { type: 'turn/end', data: { reason: kind === 'error' ? { kind, error: { message: 'The model failed.' } } : { kind } } }); };
  const sc = {
    agents, prompts, made: 0,
    async create(request) { const sessionId = `session-${++sc.made}`, events = []; agents.set(sessionId, { status: 'idle', session: { header: { id: sessionId, cwd: request.cwd ?? root }, ownEvents: () => events }, events }); return { sessionId }; },
    async resolveAgent(id) { return agents.has(id) ? { agent: agents.get(id) } : { error: remote('session/not-found', `session "${id}" not found`) }; },
    async rename() {}, async selectModel() {},
    async prompt(request) { prompts.push(request); const agent = agents.get(request.sessionId); agent.status = 'running'; agent.events.push({ type: 'user/message', data: { source: { kind: 'user' }, content: request.content } }); if (!hold) finishTurn(request.sessionId, end(request, prompts.length)); },
    async cancel({ sessionId }) { const agent = agents.get(sessionId); agent.status = 'idle'; agent.events.push({ type: 'turn/end', data: { reason: { kind: 'aborted' } } }); },
    finish(sessionId, kind = 'completed') { finishTurn(sessionId, kind); },
  };
  return sc;
}
const make = (sc, file = newFile(), options = {}) => createMissionService({ sc, store: createStore(file), pollMs: 1, followMs: 2000, backgroundLane: async () => {}, ...options });
const until = async (check, what = 'the condition') => { for (let i = 0; i < 600; i++) { if (await check()) return; await delay(5); } assert.fail(`${what} never came`); };
const settled = async (svc) => { for (let i = 0; i < 5; i++) { await svc.idle(); await delay(5); } };
const fresh = async (svc, id) => (await svc.state()).missions.find((m) => m.id === id);
const runsOf = async (svc, id) => [...(await svc.state()).runs].filter((r) => r.missionId === id);
const runOf = async (svc, id) => (await runsOf(svc, id)).at(-1);
await writeFile(join(root, 'ok.txt'), 'ok');
const passing = (title, more = {}) => ({ title, objective: `Do ${title}`, cwd: root, checks: [{ id: 'ok', kind: 'file_exists', label: 'ok.txt is there', path: 'ok.txt' }], ...more });
const twoSteps = (title, wait = { waitForGo: true }, more = {}) => passing(title, { steps: [{ id: 'prepare', title: 'Prepare', prompt: 'Write the release notes.' }, { id: 'publish', title: 'Publish', prompt: 'Publish the release to everyone.', dependsOn: ['prepare'], ...wait }], ...more });
const create = async (svc, mission) => (await svc.act({ action: 'mission.create', mission })).mission;
const start = async (svc, id) => { const m = await fresh(svc, id); return (await svc.act({ action: 'mission.start', id, revision: m.revision })).run; };
const chain = async (svc, id, afterId) => { const m = await fresh(svc, id); return svc.act({ action: 'mission.chain', id, revision: m.revision, afterId }); };

// A GitHub that holds one issue, o/r#12, and the pull request that closes it.
function github() {
  const state = { merged: false };
  const fetchImpl = async (url) => {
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

// ------------------------------------------------------------------ chains

test('one late verification starts the chained mission once: verified again by hand, the issue read again, the link set again', async () => {
  const hub = github(), sc = controller(), svc = make(sc, newFile(), { fetchImpl: hub.fetchImpl });
  const first = await fromIssue(svc), second = await create(svc, passing('Tell the team'));
  await chain(svc, second.id, first.id); await start(svc, first.id); await settled(svc);
  hub.state.merged = true;
  assert.equal(await svc.issueTick(), 1);
  await until(async () => (await runsOf(svc, second.id)).some((r) => r.status === 'verified'), 'the chained run'); await settled(svc);
  const marked = (await runOf(svc, first.id)).verifiedLater;
  assert.equal(marked.why, 'issue');
  // Verify outcomes, pressed twice after the merge already counted.
  for (let i = 0; i < 2; i++) {
    const mission = await fresh(svc, first.id);
    assert.equal((await svc.act({ action: 'mission.verify', id: first.id, revision: mission.revision })).mission.status, 'verified');
    await settled(svc); assert.deepEqual(await svc.chainTick(), []);
  }
  assert.deepEqual((await runOf(svc, first.id)).verifiedLater, marked, 'the moment of the verification is written once');
  // The link turned off and on again forgets the answered runs, and still starts nothing for that old verification.
  await chain(svc, second.id, null); await chain(svc, second.id, first.id);
  const mission = await fresh(svc, first.id);
  await svc.act({ action: 'mission.verify', id: first.id, revision: mission.revision }); await settled(svc);
  assert.deepEqual(await svc.chainTick(), []); assert.equal(await svc.issueTick(), 0);
  assert.equal((await runsOf(svc, second.id)).length, 1);
  svc.dispose();
});

test('two ticks at the same moment, and the end of the run, start the chained mission once', async () => {
  const sc = controller(), svc = make(sc);
  const first = await create(svc, passing('Build')), second = await create(svc, passing('Ship')), third = await create(svc, passing('Tell'));
  await chain(svc, second.id, first.id); await chain(svc, third.id, first.id);
  await start(svc, first.id);
  // The timer, a second timer and the end of the run all look at once.
  await Promise.all([svc.chainTick(), svc.chainTick(), svc.chainTick()]);
  await until(async () => (await runsOf(svc, second.id)).some((r) => r.status === 'verified') && (await runsOf(svc, third.id)).some((r) => r.status === 'verified'), 'both chained runs');
  await Promise.all([svc.chainTick(), svc.chainTick()]); await settled(svc);
  assert.equal((await runsOf(svc, second.id)).length, 1); assert.equal((await runsOf(svc, third.id)).length, 1);
  assert.equal((await fresh(svc, first.id)).timeline.filter((e) => e.kind === 'chain.fired').length, 2, 'one line per mission that follows');
  svc.dispose();
});

test('a late verification that starts nothing says what happened, not that the run ended verified', async () => {
  const hub = github(), sc = controller(), svc = make(sc, newFile(), { fetchImpl: hub.fetchImpl });
  const first = await fromIssue(svc), second = await create(svc, twoSteps('Announce', { waitForGo: true }));
  await chain(svc, second.id, first.id);
  // The mission that follows waits for a person, so it cannot be started again.
  await start(svc, second.id); await settled(svc);
  assert.equal((await runOf(svc, second.id)).status, 'waiting');
  await start(svc, first.id); await settled(svc);
  assert.equal((await runOf(svc, first.id)).status, 'unverified');
  hub.state.merged = true; assert.equal(await svc.issueTick(), 1); await settled(svc);
  const follower = await fresh(svc, second.id), skipped = follower.timeline.find((e) => e.kind === 'chain.skipped');
  assert.match(skipped.message, /was verified after its run ended, but no run was started: the previous run of this mission was not finished \(waiting\)\.$/);
  assert.doesNotMatch(skipped.message, /ended verified/);
  assert.match((await fresh(svc, first.id)).timeline.find((e) => e.kind === 'chain.notFired').message, /^Its verification, after the run ended, did not start "Announce"/);
  assert.equal((await runsOf(svc, second.id)).length, 1);
  // A run that did end verified keeps its words.
  assert.match(skippedMessages('A', 'B', 'why.').follower, /^"A" ended verified, but no run was started: why\.$/);
  noDash([follower.timeline]);
  svc.dispose();
});

// ------------------------------------------------------------------ a step that waits for Go

test('Go and Stop pressed at the same moment: one answer counts, and the step is sent at most once', async () => {
  for (const pair of [['run.go', 'run.stop'], ['run.go', 'run.go'], ['run.stop', 'run.stop']]) {
    const sc = controller(), svc = make(sc), mission = await create(svc, twoSteps('Release'));
    await start(svc, mission.id); await settled(svc);
    const run = await runOf(svc, mission.id);
    const answers = await Promise.allSettled(pair.map((action) => svc.act({ action, id: run.id, revision: run.revision })));
    assert.equal(answers.filter((a) => a.status === 'fulfilled').length, 1, pair.join(' and '));
    assert.equal(answers.find((a) => a.status === 'rejected').reason.status, 409);
    await settled(svc);
    const after = await runOf(svc, mission.id), won = pair[answers.findIndex((a) => a.status === 'fulfilled')];
    assert.equal(after.status, won === 'run.go' ? 'verified' : 'cancelled'); assert.equal(after.steps[1].go.answer, won === 'run.go' ? 'go' : 'stop');
    assert.equal(sc.prompts.length, won === 'run.go' ? 2 : 1);
    assert.equal((await fresh(svc, mission.id)).timeline.filter((e) => ['wait.go', 'wait.stopped'].includes(e.kind)).length, 1);
    svc.dispose();
  }
});

test('the process stops right after Go: the step starts once it is back, and nobody is asked again', async () => {
  const file = newFile(), sc = controller(), one = make(sc, file), mission = await create(one, twoSteps('Release'));
  await start(one, mission.id); await settled(one); one.dispose();
  // Go was written (the run is in line again) and the process died before the step started.
  const stored = JSON.parse(await readFile(file, 'utf8')), kept = stored.runs[0];
  kept.status = 'queued'; kept.steps[1].go = { askedAt: kept.wait.askedAt, answer: 'go', at: new Date().toISOString() }; kept.wait = null;
  await writeFile(file, JSON.stringify(stored));
  const two = make(sc, file);
  assert.equal((await runOf(two, mission.id)).status, 'interrupted');
  assert.deepEqual(await two.waitTick(), []);
  assert.deepEqual(await two.recoverAfterRestart(), [kept.id]); await settled(two);
  const run = await runOf(two, mission.id);
  assert.equal(run.status, 'verified'); assert.equal(sc.prompts.length, 2); assert.equal(run.steps[1].go.answer, 'go');
  assert.equal((await fresh(two, mission.id)).timeline.filter((e) => e.kind === 'wait.asked').length, 1);
  two.dispose();
});

test('a limit of one minute holds to the millisecond, and a wait without a limit is still there a year later', async () => {
  let t = Date.parse('2026-11-11T09:00:00.000Z'); const sc = controller(), svc = make(sc, newFile(), { clock: () => new Date(t) });
  const mission = await create(svc, passing('Two waits', { steps: [{ id: 'a', title: 'A', prompt: 'Do a.', waitForGo: true, waitLimitMinutes: 1 }, { id: 'b', title: 'B', prompt: 'Do b.', dependsOn: ['a'], waitForGo: true, waitLimitMinutes: 0 }] }));
  assert.equal(mission.steps[1].waitLimitMinutes, undefined, 'zero is no limit');
  await start(svc, mission.id); await settled(svc);
  t += 59_999; assert.deepEqual(await svc.waitTick(), []);
  let run = await runOf(svc, mission.id);
  await svc.act({ action: 'run.go', id: run.id, revision: run.revision }); await settled(svc);
  run = await runOf(svc, mission.id);
  assert.equal(run.status, 'waiting'); assert.equal(run.wait.stepId, 'b'); assert.equal(run.wait.until, null);
  t += 365 * 86_400_000; assert.deepEqual(await svc.waitTick(), []);
  await svc.act({ action: 'run.go', id: run.id, revision: run.revision }); await settled(svc);
  run = await runOf(svc, mission.id);
  assert.equal(run.status, 'verified'); assert.deepEqual(run.steps.map((s) => s.go.answer), ['go', 'go']); assert.equal(sc.prompts.length, 2);
  // The same limit, one millisecond later: not approved.
  await start(svc, mission.id); await settled(svc); t += 60_000;
  run = await runOf(svc, mission.id);
  assert.deepEqual(await svc.waitTick(), [run.id]);
  assert.equal((await runOf(svc, mission.id)).steps[0].go.answer, 'expired'); assert.equal(sc.prompts.length, 2);
  svc.dispose();
});

// ------------------------------------------------------------------ numbers per mission

test('a short time never reads "60 s" or "60 min"', () => {
  assert.equal(shortTime(59_499), '59 s'); assert.equal(shortTime(59_500), '1 min'); assert.equal(shortTime(59_999), '1 min'); assert.equal(shortTime(60_000), '1 min');
  assert.equal(shortTime(3_596_999), '59.9 min'); assert.equal(shortTime(3_597_000), '1 h 0 min'); assert.equal(shortTime(3_599_999), '1 h 0 min'); assert.equal(shortTime(3_600_000), '1 h 0 min');
  assert.equal(shortTime(0), '0 s'); assert.equal(shortTime(90_000), '1.5 min'); assert.equal(shortTime(NaN), null);
});

/** Reads CSV back the way a spreadsheet does: quoted cells, doubled quotes, line ends inside quotes. */
function parseCsv(text) {
  const rows = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); i++; }
    else cell += c;
  }
  return rows.slice(0, -1);
}

test('the file of numbers keeps one line per mission whatever its title holds, and no cell is a formula', () => {
  const now = Date.parse('2026-11-11T12:00:00.000Z'), at = (days) => new Date(now - days * 86_400_000).toISOString();
  const titles = ['Plain', 'Commas, and "quotes", too', 'Two\r\nlines\nhere', '=HYPERLINK("http://x","y")', '+1+1', '-2+3', '@SUM(A1)', '\tTab first', '\r=1', "'already quoted", ';=1;2'];
  const missions = titles.map((title, i) => ({ id: `m${i}`, title, revision: 1 }));
  const runs = [
    { id: 'old', missionId: 'm0', status: 'verified', createdAt: at(31), finishedAt: at(31), steps: [{ id: 's', usage: { ms: 5000, tokens: 10, untracked: 0 } }] },
    { id: 'new', missionId: 'm1', status: 'verified', createdAt: at(1), finishedAt: at(1), steps: [{ id: 's', usage: { ms: 90_000, tokens: 1234, untracked: 0 } }] },
  ];
  const rows = missionNumbers(missions, runs, now), csv = numbersCsv({ rows });
  // A mission whose runs are all older than 30 days has no run in the table, and nothing made up.
  assert.deepEqual([rows[0].runs, rows[0].ended, rows[0].verified, rows[0].rate, rows[0].medianMs, rows[0].medianText, rows[0].tokens, rows[0].untracked], [0, 0, 0, null, null, null, null, 0]);
  assert.equal(csv[0], '\uFEFF'); const table = parseCsv(csv.slice(1));
  assert.equal(table.length, titles.length + 1); assert.ok(table.every((row) => row.length === 8), 'eight cells on every line');
  assert.deepEqual(table[1], ['Plain', '0', '0', '0', '', '', '', '0']);
  assert.deepEqual(table[2], ['Commas, and "quotes", too', '1', '1', '1', '100', '90', '1234', '0']);
  assert.equal(table[3][0], 'Two lines here');
  for (const row of table.slice(1)) assert.doesNotMatch(row[0], /^[=+\-@\t\r\n]/, row[0]);
  assert.deepEqual(table.slice(4, 10).map((row) => row[0]), ["'=HYPERLINK(\"http://x\",\"y\")", "'+1+1", "'-2+3", "'@SUM(A1)", "'\tTab first", "' =1"]);
  assert.equal(csv.split('\r\n').length, titles.length + 2, 'no line end is left inside a cell');
  // Without any mission the file has its header only.
  assert.equal(numbersCsv({ rows: [] }), '\uFEFFmission,runs,ended,verified,verified_percent,median_running_seconds,tokens,attempts_without_token_report\r\n');
});

test('the numbers of a mission with no run, and of one verified after its run ended, through the service', async () => {
  const hub = github(), sc = controller(), svc = make(sc, newFile(), { fetchImpl: hub.fetchImpl });
  const issue = await fromIssue(svc), never = await create(svc, passing('Never run, "quoted", =1'));
  await start(svc, issue.id); await settled(svc);
  let rows = (await svc.state()).numbers.rows;
  assert.deepEqual([rows[0].runs, rows[0].ended, rows[0].verified, rows[0].rate], [1, 1, 0, 0]);
  assert.deepEqual([rows[1].id, rows[1].runs, rows[1].rate, rows[1].medianMs, rows[1].tokens], [never.id, 0, null, null, null]);
  hub.state.merged = true; assert.equal(await svc.issueTick(), 1);
  rows = (await svc.state()).numbers.rows;
  assert.deepEqual([rows[0].runs, rows[0].ended, rows[0].verified, rows[0].rate], [1, 1, 1, 100], 'the table is computed again when the run is verified later');
  const { csv } = await svc.act({ action: 'numbers.csv' });
  assert.ok(csv.includes('"Never run, ""quoted"", =1",0,0,0,,,,0\r\n'), csv);
  svc.dispose();
});

test('a run started after a late verification says so on its card and in its report', async () => {
  const { runReport } = await import('./report.js');
  const hub = github(), sc = controller(), svc = make(sc, newFile(), { fetchImpl: hub.fetchImpl });
  const first = await fromIssue(svc), second = await create(svc, passing('Tell the team')), third = await create(svc, passing('Archive'));
  await chain(svc, second.id, first.id); await chain(svc, third.id, second.id);
  await start(svc, first.id); await settled(svc);
  hub.state.merged = true; assert.equal(await svc.issueTick(), 1);
  await until(async () => (await runsOf(svc, third.id)).some((r) => r.status === 'verified'), 'the last chained run'); await settled(svc);
  const late = await runOf(svc, second.id), plain = await runOf(svc, third.id);
  assert.equal(late.chainedFrom.late, true); assert.equal(plain.chainedFrom.late, undefined);
  assert.match(runReport(late, await fresh(svc, second.id)), /- Started: by a chain, after "A usage page \(#12\)" was verified after its run ended/);
  assert.match(runReport(plain, await fresh(svc, third.id)), /- Started: by a chain, after "Tell the team" ended verified/);
  svc.dispose();
});

test('a duration in a report never reads "60 seconds"', async () => {
  const { duration } = await import('./report.js');
  assert.deepEqual([0, 59_400, 59_500, 59_999, 60_000].map(duration), ['0 seconds', '59 seconds', '1 minute', '1 minute', '1 minute']);
});
