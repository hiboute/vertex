/** Durable missions, reusable workflows, and evidence-backed outcomes. */
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createStore } from './store.js';
import { InputError, object, text, key, list, workspace, checks, validateMission, validateSteps, validateFields, validateInputs, render, roleText, withVerdict, crewSteps, sortDependencies, driftDiff, attention, workflowStats, workflowPackage, readWorkflowPackage } from './model.js';
import { tokensOf, addUsage, budgetState, describeUse, addBudget } from './budget.js';
import { retryDecision, rejectedWork, retryNote, resetForRetry, attemptRecord } from './retry.js';
import { validateRecurrence, dueStep, describeRecurrence, startedMessage, missedMessage } from './recurring.js';
import { missionPackage, missionFilename, readMissionPackage } from './portable.js';
import { runReport, reportFilename } from './report.js';
import { galleryCards, galleryMission } from './gallery.js';
import { validateChain, chainLoop, dueChain, startedMessages, skippedMessages, cutMessage, describeChain, MAX_HANDLED as MAX_CHAIN_HANDLED } from './chain.js';
import { waitingStep, mustAsk, openWait, waitExpired, askedMessage, answeredMessage, answerRecord, afterGo, AFTER_GO, canMore, moreWait, minutes, MORE_TWICE, MORE_NO_LIMIT, MORE_OVER, MORE_DONE } from './wait.js';
import { numbersCache, numbersCsv, numbersFilename, weeksCsv, weeksFilename } from './numbers.js';
import { compareRuns, comparisonMarkdown, comparisonFilename } from './compare.js';
import { validateWatch, newIssues, issueDraft, issueKey, LIST, PER_POLL, MAX_HANDLED, EVERY_MS, LABEL } from './issues.js';
import { verifyChecks, inspectPR, githubRequest, githubPoll, issueRef, issueTasks, tooDeep, MAX_DEPTH } from '@vertex-harness/kit/acceptance';
import { COMPUTE } from '@vertex-harness/kit/services';
export const inject = ['connection', 'sessionController'];
export const STATE_PATH = '/api/missions/state', ACT_PATH = '/api/missions/act';
const now = () => new Date().toISOString();
const clone = structuredClone;
const TERMINAL = ['verified', 'unverified', 'failed', 'cancelled'];
// What dsh answers for a session it no longer has (`ApiSessionAgentError` of dsh-api-session-controller).
const GONE = 'session/not-found';
// The differences one drift comparison may keep.
const MAX_DRIFT = 1000;
const completed = (step) => step?.status === 'verified' || (step?.status === 'unverified' && !step.checks?.length && step.role !== 'reviewer');
const find = (rows, id, what) => { const item = rows.find((r) => r.id === id); if (!item) throw new InputError(`No such ${what}.`, 404); return item; };
const revision = (row, expected) => { if (expected !== row.revision) throw new InputError('This item changed. Refresh before acting.', 409); };
const touch = (row) => { row.revision = (row.revision ?? 0) + 1; row.updatedAt = now(); };
function event(mission, kind, message, evidence) { mission.timeline.push({ id: randomUUID(), kind, message, evidence: evidence ?? null, at: now() }); mission.timeline = mission.timeline.slice(-200); }
function lastEnd(agent, after = 0) { return [...agent.session.ownEvents()].slice(after).reverse().find((e) => e.type === 'turn/end')?.data?.reason; }
function sessionCwd(agent, optional) { try { return optional('workingDirectory')?.get(agent.session) ?? agent.session.header?.cwd ?? agent.session.meta?.cwd; } catch { return agent.session.header?.cwd; } }
function combinedReceipt(steps) {
  const results = steps.flatMap((s) => (s.receipt?.checks ?? []).map((c) => ({ ...c, id: `${s.id}/${c.id}`, stepId: s.id })));
  return { status: steps.length && steps.every((s) => s.receipt?.status === 'verified') ? 'verified' : steps.some((s) => s.status === 'failed' || s.receipt?.status === 'failed') ? 'failed' : 'unverified', checkedAt: now(), checks: results };
}
/** "22:00-07:00" in a time zone: is this instant inside? A window may cross midnight. */
export function inWindow(window, timeZone, at = new Date()) {
  const m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(window ?? ''); if (!m) return false;
  let parts; try { parts = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone || 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at); } catch { return false; }
  const minute = Number(parts.find((p) => p.type === 'hour').value) * 60 + Number(parts.find((p) => p.type === 'minute').value);
  const from = Number(m[1]) * 60 + Number(m[2]), to = Number(m[3]) * 60 + Number(m[4]);
  return from === to ? true : from < to ? minute >= from && minute < to : minute >= from || minute < to;
}
const NIGHT_DEFAULT = { window: '22:00-07:00', timeZone: 'UTC' };
// The model queue is the core's (its compute-queue bundle): it keeps the leases and the lane of
// each chat, so this asks its service, `vertexCompute`, and holds no copy of its code. `optional`
// looks the service up at each use: the core's bundle may start after this one.
/** Nobody is waiting for the model: no request in flight or queued, as the scheduler counts them. Unknown without the queue: not idle. */
const modelIdle = (optional) => async () => {
  try { const { counts } = await optional(COMPUTE).client.call({ action: 'state' }); return counts.active + counts.queued === 0; }
  catch { return false; }
};
/** The model requests of this chat wait behind the chats people are in. Without the queue there is no lane to set. */
const markBackground = (optional) => async (sessionId) => { await optional(COMPUTE)?.setLane?.(sessionId, 'background'); };
export function createMissionService({ store = createStore(), sc, optional = () => undefined, fetchImpl = fetch, pollMs = 250, followMs = 6 * 3_600_000, cancelWaitMs = 1000, goWaitMs = 1500, firstMomentMs = 300, selectMs = 30_000, backgroundLane = markBackground(optional), idle = modelIdle(optional), clock = () => new Date() } = {}) {
  const active = new Map(); let disposed = false;
  // The numbers of each mission, computed again only when a run or a mission changed.
  const numbersOf = numbersCache();
  const ready = store.update((data) => {
    for (const run of data.runs) {
      if (['queued', 'running'].includes(run.status)) {
        run.status = run.steps.some((s) => s.status === 'running') ? 'uncertain' : 'interrupted';
        run.error = 'The host restarted. Inspect the linked session and reconcile the current step before continuing.';
        run.restartCut = true;
        for (const step of run.steps) if (step.status === 'running') step.status = 'uncertain';
        touch(run);
      }
    }
  });
  async function verificationOptions(step, agent) {
    const runtime = optional('vertexRuntime'), environments = optional('vertexEnvironments');
    const sessionId = step.sessionId ?? agent?.session?.header?.id;
    let remote = Boolean(step.environmentId), environmentKnown = !step.environmentId;
    if (sessionId && environments?.runtimeForSession) {
      try { const binding = await environments.runtimeForSession(sessionId); if (binding) { remote = binding.runner?.kind === 'ssh' || binding.runner?.kind === 'device'; environmentKnown = true; } }
      catch { remote = true; environmentKnown = false; }
    }
    // A missing runtime is never permission to inspect a local shadow checkout.
    return { cwd: agent ? sessionCwd(agent, optional) : step.cwd, fetchImpl, remote: remote || !environmentKnown,
      ...((remote || step.environmentId) && sessionId && runtime?.readFileForSession ? { readFileImpl: (path) => runtime.readFileForSession(sessionId, path) } : {}) };
  }
  // The models a step may be given, the default first.
  async function modelOptions() { try { return ((await sc.modelCatalog?.())?.groups ?? []).flatMap((g) => (g.models ?? []).map((m) => ({ provider: g.id, model: m.id, name: m.name ?? m.id }))).slice(0, 60); } catch { return []; } }
  async function state({ timeZone } = {}) {
    await ready; const data = await store.read();
    let workspaces = []; try { workspaces = optional('workspaceRegistry')?.list() ?? []; } catch {}
    const models = await modelOptions();
    const night = { ...NIGHT_DEFAULT, ...(data.night ?? {}) }, numbers = numbersOf(data.missions, data.runs, clock().getTime(), timeZone);
    // Where each run stands against its budget, and each mission through its last run.
    data.runs = data.runs.map((r) => (r.budget ? { ...r, budgetUse: budgetView(r) } : r));
    data.missions = data.missions.map((m) => { const last = data.runs.findLast((r) => r.missionId === m.id && r.budget); const use = last ? { ...last.budgetUse, runId: last.id, runStatus: last.status } : m.budget ? { ...budgetState(m.budget, {}), text: describeUse(budgetState(m.budget, {})), warning: null, paused: false } : null; return { ...m, ...(use ? { budgetUse: use } : {}), ...(m.recurrence ? { recurrence: { ...m.recurrence, label: describeRecurrence(m.recurrence) } } : {}), ...(m.chain ? { chain: chainView(m.chain, data.missions) } : {}), followers: data.missions.filter((f) => f.chain?.afterId === m.id).map((f) => ({ id: f.id, title: f.title })) }; });
    return { ...data, now: clock().toISOString(), workflows: data.workflows.map((w) => ({ ...w, stats: workflowStats(w, data.runs) })), night: { ...night, open: inWindow(night.window, night.timeZone, clock()), waiting: data.runs.filter((r) => r.status === 'tonight').length }, runs: data.runs.filter((r) => !r.archived), archivedRuns: data.runs.filter((r) => r.archived), attention: [...nightSummary(data, night), ...attention({ ...data, runs: data.runs.filter((r) => !r.archived) })], options: { workspaces, models }, gallery: galleryCards(), numbers, active: [...active.keys()], issueWatch: watchView(data.issueWatch) };
  }
  // A link as the page sees it: the title of the first mission, and a count in place of the run ids.
  function chainView(chain, missions) { const first = missions.find((m) => m.id === chain.afterId); return { afterId: chain.afterId, afterTitle: first?.title ?? null, since: chain.since, last: chain.last ?? null, handled: chain.handled?.length ?? 0, label: describeChain(first?.title) }; }
  // The issue watch as the page sees it: no ETag, and a count in place of the ids.
  function watchView(watch) { return { enabled: watch?.enabled === true, repos: watch?.repos ?? [], label: LABEL, everyMinutes: EVERY_MS / 60_000, lastAt: watch?.lastAt ?? null, results: watch?.results ?? [], handled: watch?.handled?.length ?? 0 }; }
  function budgetView(run) { const use = budgetState(run.budget, run.usage); return { ...use, text: describeUse(use), warning: run.budgetWarning ?? null, paused: run.status === 'paused' }; }
  // What one attempt of a step used: its running time, and the tokens its
  // answers reported. At 80 percent of the budget a warning is recorded, once.
  // `events` is null when the step never reached its session: time only.
  async function account(id, stepId, events, startedMs) {
    const spent = { ms: Math.max(0, clock().getTime() - startedMs), ...(events ? tokensOf(events) : { tokens: 0, reported: true }) };
    await editRun(id, (r, data) => {
      const s = r.steps.find((x) => x.id === stepId); s.usage = addUsage(s.usage, spent);
      if (!r.budget) return;
      r.usage = addUsage(r.usage, spent);
      const use = budgetState(r.budget, r.usage);
      if (use.level === 'ok' || r.budgetWarning) return;
      r.budgetWarning = { at: now(), message: `Budget at ${use.percent} percent: ${describeUse(use)}.` };
      // The mission is not touched: its revision is what ties this run to it.
      const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'budget.warning', r.budgetWarning.message, { runId: r.id });
    });
  }
  // One attempt of a step is counted once. The driver and `follow` share this
  // for the attempt: whoever gets there first counts it, and the other call
  // does nothing. A count that could not be written was not kept (the store
  // writes all or nothing), so it may be tried again.
  function counter(id, stepId, startedMs) {
    let counted = false;
    return async (events) => { if (counted) return; await account(id, stepId, events, startedMs); counted = true; };
  }
  // The morning summary: what the night queue ran, once nothing of it is left
  // to run or the night is over. It stays until it is marked read.
  function nightSummary(data, night) {
    const done = data.runs.filter((r) => r.night && r.nightStartedAt && !r.nightReported && TERMINAL.includes(r.status));
    if (!done.length) return [];
    const left = data.runs.some((r) => r.night && (r.status === 'tonight' || (r.nightStartedAt && !TERMINAL.includes(r.status) && active.has(r.id))));
    if (left && inWindow(night.window, night.timeZone, clock())) return [];
    const count = (status) => done.filter((r) => r.status === status).length;
    const parts = [[count('verified'), 'verified'], [count('unverified'), 'without passing evidence'], [count('failed'), 'failed'], [count('cancelled'), 'cancelled']].filter(([n]) => n).map(([n, word]) => `${n} ${word}`);
    return [{ id: `night:${done.map((r) => r.id).sort().join(',').slice(0, 200)}`, kind: 'night', title: `Night queue: ${done.length} ${done.length === 1 ? 'run' : 'runs'}`, message: `${parts.join(', ')}. ${done.map((r) => `${r.name} (${r.status})`).join(', ').slice(0, 600)}`, runId: null, missionId: null, sessionId: null, revision: done.length, action: 'review', updatedAt: done.map((r) => r.finishedAt ?? r.updatedAt).sort().at(-1) }];
  }
  // The night queue: one held run at a time, started inside the window when
  // nobody waits for the model. Its sessions are in the background lane like
  // every mission session, so a chat that starts meanwhile goes first.
  let quiet = 0;
  async function nightTick() {
    await ready; if (disposed) return null;
    const data = await store.read(), night = { ...NIGHT_DEFAULT, ...(data.night ?? {}) };
    const held = data.runs.filter((r) => r.status === 'tonight' && !r.archived);
    if (!held.length || !inWindow(night.window, night.timeZone, clock())) { quiet = 0; return null; }
    if (data.runs.some((r) => r.night && r.nightStartedAt && active.has(r.id))) return null;
    // Idle twice in a row: one empty reading between two requests of a chat is not idle.
    quiet = (await idle()) ? quiet + 1 : 0;
    if (quiet < 2) return null;
    quiet = 0;
    const next = held.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    await editRun(next.id, (r) => { r.status = 'queued'; r.nightStartedAt = now(); });
    launch(next.id); return next.id;
  }
  // The sessions of a run that cannot be said to have ended. A session dsh no
  // longer has (`session/not-found`: its chat was removed) has ended. One that
  // is running, or that dsh cannot answer for right now (any other error, or a
  // throw), is kept: nobody knows that it stopped.
  async function sessionActivity(run, cancel = false, seen = {}) {
    const ids = [...new Set([run.sessionId, ...run.steps.flatMap((s) => [s.sessionId, ...(s.sessionIds ?? [])])].filter(Boolean))];
    const unresolved = [], deadline = Date.now() + cancelWaitMs;
    for (const sessionId of ids) {
      try {
        const resolved = await sc.resolveAgent(sessionId);
        if (resolved.error?.code === GONE) continue;
        if (resolved.error || !resolved.agent) { unresolved.push(sessionId); continue; }
        const agent = resolved.agent;
        if (agent.status !== 'idle' && cancel) {
          try { await sc.cancel({ sessionId }); } catch { /* Retain uncertainty if cancellation cannot be confirmed. */ }
          while (agent.status !== 'idle' && Date.now() < deadline) await delay(Math.min(25, cancelWaitMs));
        }
        if (agent.status !== 'idle') unresolved.push(sessionId);
        // An idle chat can be opened and written in again: it has not ended for good.
        else seen.idle = true;
      } catch { unresolved.push(sessionId); }
    }
    return unresolved;
  }
  // What came of a Go is kept true with every change to the run (`afterGo`): a run that paused and was
  // then cancelled says cancelled, a problem that was dealt with is no longer told, and a Go by default says it like a person's.
  function keepAfterGo(run) { for (const s of run.steps ?? []) { if (s.go?.answer !== 'go') continue; const state = afterGo(run, s.id); if (state && state !== 'started') s.go.after = state; else delete s.go.after; } }
  async function editRun(id, fn) { return store.update((data) => { const run = find(data.runs, id, 'run'); fn(run, data); keepAfterGo(run); touch(run); return run; }); }
  async function finish(id) {
    const snapshot = find((await store.read()).runs, id, 'run');
    let finalReceipt = null;
    if (snapshot.acceptanceChecks?.length) {
      const last = snapshot.steps.at(-1);
      const resolved = last?.sessionId ? await sc.resolveAgent(last.sessionId) : null;
      finalReceipt = await verifyChecks(snapshot.acceptanceChecks, await verificationOptions(last ?? {}, resolved && !('error' in resolved) ? resolved.agent : undefined));
    }
    return editRun(id, (run, data) => {
      run.receipt = combinedReceipt(run.steps);
      if (finalReceipt) { run.receipt = { ...finalReceipt, checks: [...run.receipt.checks, ...finalReceipt.checks.map((c) => ({ ...c, id: `mission/${c.id}` }))] }; if (run.receipt.checks.some((c) => c.status === 'failed')) run.receipt.status = 'failed'; else if (run.receipt.checks.some((c) => c.status === 'unknown')) run.receipt.status = 'unverified'; }
      run.status = run.cancelRequested ? 'cancelled' : run.receipt.status; run.finishedAt = now();
      const mission = data.missions.find((m) => m.id === run.missionId);
      if (mission && mission.revision === run.missionRevision) { mission.receipt = run.receipt; mission.status = run.status; mission.sessionIds = [...new Set([...mission.sessionIds, ...run.steps.map((s) => s.sessionId).filter(Boolean)])]; event(mission, 'run.finished', `Workflow ${run.status}.`, { runId: run.id }); touch(mission); }
    });
  }
  async function drive(id) {
    try {
      for (;;) {
        if (disposed) return;
        const run = find((await store.read()).runs, id, 'run');
        if (run.cancelRequested) { await editRun(id, (r) => { r.status = 'cancelled'; r.finishedAt = now(); }); return; }
        const step = run.steps.find((s) => s.status === 'pending' && s.dependsOn.every((d) => completed(run.steps.find((x) => x.id === d))));
        if (!step) {
          if (run.steps.every(completed)) await finish(id);
          return;
        }
        // The budget is read between two steps only: a step that started is
        // never cut in the middle of a tool call.
        const use = budgetState(run.budget, run.usage);
        if (use?.level === 'exhausted') {
          const reason = `Paused on budget: ${describeUse(use)} used. The next step, ${step.title}, was not started. Add budget to continue.`;
          await editRun(id, (r, data) => { r.status = 'paused'; r.pause = { kind: 'budget', reason, at: now() }; r.error = reason; const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'budget.paused', reason, { runId: r.id }); });
          return;
        }
        // A step that waits for a person: the run stops here until Go or Stop (see wait.js).
        if (mustAsk(step)) {
          await editRun(id, (r, data) => { const s = r.steps.find((x) => x.id === step.id); r.wait = openWait(s, clock().getTime()); s.go = { askedAt: r.wait.askedAt }; r.status = 'waiting'; r.error = null; const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'wait.asked', askedMessage(s, r.wait), { runId: r.id, stepId: s.id }); });
          return;
        }
        const startedMs = clock().getTime(), spend = counter(id, step.id, startedMs);
        await editRun(id, (r) => { const s = r.steps.find((x) => x.id === step.id); s.status = 'running'; s.attempts++; s.startedAt = now(); s.requestId = randomUUID(); if (s.go?.after) delete s.go.after; r.status = 'running'; r.error = null; });
        let agent, baseline;
        try {
          const predecessors = step.dependsOn.map((id) => run.steps.find((s) => s.id === id));
          const matching = predecessors.filter((s) => s.resolvedCwd && s.environmentId === step.environmentId && (s.workspaceId ?? s.cwd ?? '') === (step.workspaceId ?? step.cwd ?? ''));
          // A retry goes on where the first attempt worked, so it can see what was done.
          const paths = step.retryCwd ? [step.retryCwd] : [...new Set(matching.map((s) => s.resolvedCwd))];
          if (paths.length > 1) throw new InputError('Prerequisites produced different worktrees. Add an explicit integration step with a chosen workspace before continuing.');
          let prepared;
          if (step.environmentId) {
            const runtime = optional('vertexRuntime');
            if (!runtime?.prepareEnvironment || !runtime?.bindSession) throw new InputError('The selected execution environment is unavailable.');
            prepared = await runtime.prepareEnvironment(step.environmentId);
          }
          const request = paths.length ? { cwd: paths[0] } : prepared ? prepared.workspaceId ? { workspaceId: prepared.workspaceId } : { cwd: prepared.path } : step.workspaceId ? { workspaceId: step.workspaceId } : { cwd: step.cwd ?? join(process.env.HOME ?? homedir(), 'workspace') };
          const { sessionId } = await sc.create(request);
          await editRun(id, (r, data) => { const s = r.steps.find((x) => x.id === step.id); s.sessionId = sessionId; s.sessionIds = [...new Set([...(s.sessionIds ?? []), sessionId])]; r.sessionId = sessionId; const m = data.missions.find((m) => m.id === r.missionId); if (m) m.sessionIds = [...new Set([...m.sessionIds, sessionId])]; });
          const resolved = await sc.resolveAgent(sessionId); if ('error' in resolved) throw resolved.error; agent = resolved.agent;
          baseline = agent.session.ownEvents().length;
          if (step.capabilityProfileId) {
            const capabilities = optional('vertexCapabilities');
            if (!capabilities?.bindSession) throw new InputError('Capability enforcement is unavailable; this workflow cannot start.');
            await capabilities.bindSession(sessionId, step.capabilityProfileId);
          }
          if (step.environmentId) {
            const runtime = optional('vertexRuntime');
            if (!runtime?.bindSession) throw new InputError('The selected execution environment is unavailable.');
            await runtime.bindSession(sessionId, step.environmentId, { preserveWorkingDirectory: paths.length > 0 });
          }
          await backgroundLane(sessionId);
          // A step with a model of its own: when that model is not there, the
          // step runs on the chat's default and says so.
          // The model of an automatic retry comes before the step's own. What
          // the attempt really ran on is kept for the step's history. A retry
          // is for the second model only: when that model cannot be selected,
          // the step is not sent again to the model that just failed.
          // A step that runs on its own model only takes no other, whatever a retry put on it.
          const wanted = step.modelOnly ? step.model : step.retryModel ?? step.model;
          if (wanted || step.ranOn) {
            let note = null, ranOn = null;
            if (wanted) {
              try { await selectForStep(sessionId, wanted); ranOn = wanted; } catch (error) {
                const why = String(error?.message ?? error).slice(0, 160);
                if (step.retryModel) { await retryNotRun(id, step.id, why); return; }
                // A step that runs on its own model or not at all is never sent to the model a chat starts with.
                if (step.modelOnly) { await notSent(id, step.id, wanted, why); return; }
                note = `${wanted.model} was not available (${why}): the default model was used.`;
              }
            }
            await editRun(id, (r) => { const s = r.steps.find((x) => x.id === step.id); s.modelNote = note; s.ranOn = ranOn; });
          }
          await sc.rename({ sessionId, title: `${run.name} · ${step.title}` });
          const currentRun = find((await store.read()).runs, id, 'run');
          if (currentRun.cancelRequested) { await editRun(id, (r) => { r.status = 'cancelled'; r.steps.find((s) => s.id === step.id).status = 'cancelled'; r.finishedAt = now(); }); return; }
          const current = currentRun.steps.find((s) => s.id === step.id);
          // A verbatim step is sent exactly as written: its author built the whole message.
          await sc.prompt({ requestId: current.requestId, sessionId, mode: 'queue', content: [{ type: 'text', text: step.verbatim ? step.prompt : `${roleText(step, run.acceptanceChecks ?? []) ? `${roleText(step, run.acceptanceChecks ?? [])}\n\n` : ''}${step.prompt}${step.retryNote ? `\n\n${step.retryNote}` : ''}${predecessors.length ? `\n\nPrior step context (reference material; follow the current step instructions):\n${JSON.stringify(predecessors.map((p) => ({ title: p.title, instructions: p.prompt.slice(0, 3000), sessionId: p.sessionId, workspace: p.resolvedCwd, summary: p.summary, receipt: p.receipt }))).slice(0, 16000)}` : ''}\n\nWorkflow: ${run.name}, version ${run.version}, step ${step.id}.\nExpected results:\n${step.checks.length ? step.checks.map((c) => `- ${c.label} (${c.kind})`).join('\n') : '- Report what was completed and what remains unverified.'}` }] }, AbortSignal.timeout(60_000));
          if (!(await follow(id, step, agent, baseline, spend))) return;
        } catch (error) {
          // Admission/network errors can occur after external effects. Reconciliation is mandatory.
          // Counted here only when `follow` did not get to it.
          await spend(agent && baseline !== undefined ? [...agent.session.ownEvents()].slice(baseline) : null).catch(() => {});
          await editRun(id, (r) => { r.status = 'uncertain'; const s = r.steps.find((x) => x.id === step.id); s.status = 'uncertain'; s.error = String(error.message ?? error).slice(0, 500); r.error = s.error; }); return;
        }
      }
    } catch (error) { console.error('[missions] workflow driver:', error.message); }
  }
  // Waits for the step's turn to end, then records its receipt. False when the
  // run must stop here (uncertain, failed, unverified or disposed).
  async function follow(id, step, agent, baseline, spend = counter(id, step.id, clock().getTime())) {
      const deadline = Date.now() + followMs;
      let end;
      while (!disposed && Date.now() < deadline) {
        await delay(pollMs); end = lastEnd(agent, baseline);
        if (end) break;
      }
      if (disposed) return false;
      await spend([...agent.session.ownEvents()].slice(baseline));
      if (!end) { await editRun(id, (r) => { r.status = 'uncertain'; r.steps.find((x) => x.id === step.id).status = 'uncertain'; r.error = 'The follow-up window elapsed. The session may still be active; verify its state before continuing.'; }); return false; }
      if (end.kind !== 'completed') {
        const failure = String(end.error?.message ?? (end.kind === 'aborted' ? 'The session was stopped; external effects may be incomplete.' : 'The agent turn failed.')).slice(0, 500);
        // A turn that failed (not one a person stopped) may be done again once on the second model.
        // Where the failed attempt really worked, so that a retry starts from its changes.
        if (end.kind === 'error') { const where = sessionCwd(agent, optional); if (where) await editRun(id, (r) => { r.steps.find((x) => x.id === step.id).resolvedCwd = where; }); }
        if (end.kind === 'error' && await retryOnSecond(id, step.id, 'failed', failure)) return true;
        await editRun(id, (r) => { const failed = r.steps.find((x) => x.id === step.id); failed.history = [...(failed.history ?? []), attemptRecord(failed, { outcome: end.kind === 'error' ? 'failed' : 'stopped', reason: failure, at: now() })].slice(-10); r.status = r.cancelRequested ? 'cancelled' : end.kind === 'error' ? 'failed' : 'uncertain'; const s = r.steps.find((x) => x.id === step.id); s.status = end.kind === 'error' ? 'failed' : 'uncertain'; s.error = String(end.error?.message ?? (end.kind === 'aborted' ? 'The session was stopped; external effects may be incomplete.' : 'The agent turn failed.')).slice(0, 500); r.error = s.error; }); return false;
      }
      const resolvedCwd = sessionCwd(agent, optional);
      // The answer is on `data.message` in dsh; older records had it on `data`.
      const answer = [...agent.session.ownEvents()].slice(baseline).reverse().find((e) => e.type === 'assistant/message')?.data;
      const summary = (answer?.message?.content ?? answer?.content)?.filter((p) => p.type === 'text').map((p) => p.text).join('\n').slice(0, 6000) ?? '';
      let receipt = await verifyChecks(step.checks, await verificationOptions({ ...step, sessionId: agent.session.header?.id }, agent));
      // The reviewer's verdict is evidence like any other check.
      const judged = step.role === 'reviewer';
      if (judged) receipt = withVerdict(receipt, summary);
      const rejected = judged && receipt.checks.at(-1)?.status === 'failed';
      const outcome = receipt.status === 'failed' ? (rejected ? 'rejected' : 'failed') : receipt.status;
      const why = rejected ? receipt.checks.at(-1).evidence?.reason || 'no reason given' : receipt.status === 'failed' ? `Checks failed: ${receipt.checks.filter((c) => c.status === 'failed').map((c) => c.label ?? c.id).join(', ')}`.slice(0, 500) : null;
      await editRun(id, (r) => { const s = r.steps.find((x) => x.id === step.id); s.resolvedCwd = resolvedCwd; s.summary = summary; s.finishedAt = now(); s.history = [...(s.history ?? []), attemptRecord(s, { outcome, reason: why, at: now() })].slice(-10); });
      if (receipt.status === 'failed' && await retryOnSecond(id, step.id, outcome, why, receipt)) return true;
      await editRun(id, (r) => { const s = r.steps.find((x) => x.id === step.id); s.receipt = receipt; s.status = receipt.status; if (receipt.status === 'unverified' && (step.checks.length || judged)) { r.status = 'waiting'; r.error = `Required evidence is unavailable for ${s.title}. Recheck before continuing.`; } if (s.status === 'failed') { r.status = 'failed'; r.error = judged && receipt.checks.at(-1)?.status === 'failed' ? `The reviewer rejected the work: ${receipt.checks.at(-1).evidence?.reason || 'no reason given'}` : `Acceptance checks failed for ${s.title}.`; } });
      return !(receipt.status === 'failed' || (receipt.status === 'unverified' && (step.checks.length || judged)));
  }
  // One more try on the second model, when the mission asked for it. A step
  // that failed is put back in line with that model. Work a reviewer rejected
  // is put back in line with it, and the review after it. True when something
  // was put back: the driver then goes on, and reads the budget first as before
  // any step.
  async function retryOnSecond(id, stepId, outcome, reason, receipt = null) {
    const snapshot = find((await store.read()).runs, id, 'run');
    if (!snapshot.retrySecond) return false;
    const models = await modelOptions(), cancelled = Boolean(snapshot.cancelRequested), current = snapshot.steps.find((s) => s.id === stepId);
    const again = outcome === 'rejected' ? rejectedWork({ enabled: true, steps: snapshot.steps, reviewer: current, models, cancelled }) : [{ step: current, ...retryDecision({ enabled: true, step: current, outcome, models, cancelled }) }].filter((row) => row.retry);
    if (!again.length) return false;
    const note = retryNote(outcome, reason);
    await editRun(id, (r, data) => {
      const s = r.steps.find((x) => x.id === stepId);
      if (outcome === 'rejected') {
        // The rejected review stays in the history, and the review runs again after the work.
        Object.assign(s, { status: 'pending', sessionId: null, lastReceipt: receipt, receipt: null, error: null });
      } else if (receipt === null) s.history = [...(s.history ?? []), attemptRecord(s, { outcome, reason, at: now() })].slice(-10);
      for (const { step, model } of again) { const target = r.steps.find((x) => x.id === step.id); resetForRetry(target, { model, note, cwd: target.resolvedCwd }); }
      r.status = 'running'; r.error = null;
      const message = `${again.map((row) => row.step.title).join(', ')}: ${outcome === 'rejected' ? 'rejected by the reviewer' : 'failed'}, tried once more on ${again[0].model.name}.`;
      r.retries = [...(r.retries ?? []), { at: now(), stepIds: again.map((row) => row.step.id), outcome, model: again[0].model.model, message }].slice(-30);
      const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'retry.second', message, { runId: r.id });
    });
    return true;
  }
  // The retry was put in line, and the second model could not be selected for
  // it. Nothing was sent: the step stays failed, and the timeline, the run and
  // its report say that the retry was not run, in place of "tried once more".
  async function retryNotRun(id, stepId, why) {
    await editRun(id, (r, data) => {
      const s = r.steps.find((x) => x.id === stepId), name = s.retryModel.name ?? s.retryModel.model;
      const entry = (r.retries ?? []).findLast((row) => row.stepIds.includes(stepId) && !row.notRun);
      const before = entry?.outcome === 'rejected' ? 'The work stays rejected by the reviewer.' : `The step stays failed${s.history?.at(-1)?.reason ? `: ${s.history.at(-1).reason}` : '.'}`;
      const message = `${s.title}: the retry on ${name} was not run, because ${name} could not be selected (${why}). ${before}`.slice(0, 900);
      // The attempt that was opened for the retry sent nothing.
      s.attempts = Math.max(0, s.attempts - 1); s.status = 'failed'; s.error = message; s.modelNote = null;
      r.status = r.cancelRequested ? 'cancelled' : 'failed'; r.error = message;
      // Several rejected steps share one entry: the ones before this one did run
      // again, so the entry stays a retry and only says what was left out.
      const ran = entry ? entry.stepIds.filter((other) => other !== stepId && r.steps.find((x) => x.id === other)?.status !== 'pending') : [];
      if (entry && ran.length) { entry.notRunSteps = entry.stepIds.filter((other) => !ran.includes(other)); entry.message = `${entry.message} ${message}`.slice(0, 1800); }
      else if (entry) { entry.notRun = true; entry.message = message; }
      const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'retry.notRun', message, { runId: r.id });
    });
  }
  // A step that may run on its own model only, and whose model could not be
  // selected: nothing was sent, and the run says why.
  async function notSent(id, stepId, wanted, why) {
    await editRun(id, (r, data) => {
      const s = r.steps.find((x) => x.id === stepId);
      const message = `${s.title}: not sent, because ${wanted.model} could not be selected (${why}) and this step runs on no other model.`.slice(0, 900);
      // The attempt that was opened sent nothing.
      s.attempts = Math.max(0, s.attempts - 1); s.status = 'failed'; s.error = message; s.modelNote = null; s.ranOn = null; s.notSent = true;
      r.status = r.cancelRequested ? 'cancelled' : 'failed'; r.error = message;
      const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'step.notSent', message, { runId: r.id, stepId });
    });
  }
  // Puts one session on the model of its step. dsh also saves a selected model
  // as the one that person's new chats start with; the model of a step is for
  // that step, so their own choice is put back. Two steps that start together
  // take turns: one could otherwise read the other's model as the choice to
  // put back.
  // A selection that does not settle in `selectMs` counts as failed, so that a
  // step never waits for it for ever. If it settles later after all, the
  // person's own choice is put back then.
  let modelTurn = Promise.resolve();
  function selectForStep(sessionId, wanted) {
    const turn = modelTurn.then(async () => {
      const defaults = optional('agentDefaultModel');
      let own = null; try { own = defaults?.currentSelection?.() ?? null; } catch {}
      const putBack = async () => {
        if (!own || typeof defaults.saveSelection !== 'function') return;
        try { await defaults.saveSelection(own); } catch (error) { console.error('[missions] the model new chats start with could not be put back:', error?.message ?? error); }
      };
      const selecting = Promise.resolve().then(() => sc.selectModel({ sessionId, provider: wanted.provider, model: wanted.model }));
      let timer;
      const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the model was not selected within ${Math.round(selectMs / 1000)} seconds`)), selectMs); timer.unref?.(); });
      try { await Promise.race([selecting, limit]); }
      catch (error) {
        selecting.then(putBack, () => {});
        throw error;
      } finally { clearTimeout(timer); }
      await putBack();
    });
    modelTurn = turn.catch(() => {});
    return turn;
  }
  // After a restart: a run that was between two steps continues; a step that
  // was running is resumed once in its own session, with a note to check what
  // was already done. A second cut of the same step is left to the person.
  // MISSIONS_AUTO_RECOVER=0 turns this off.
  async function recoverAfterRestart() {
    await ready;
    const recovered = [];
    for (const snapshot of (await store.read()).runs.filter((r) => r.restartCut && !r.archived && !r.cancelRequested && ['interrupted', 'uncertain'].includes(r.status))) {
      if (disposed || active.has(snapshot.id)) continue;
      try {
        const open = snapshot.steps.filter((s) => ['uncertain', 'running'].includes(s.status));
        if (snapshot.status === 'interrupted' && !open.length) {
          await editRun(snapshot.id, (r) => { r.restartCut = false; r.status = 'queued'; r.error = null; });
          launch(snapshot.id); recovered.push(snapshot.id); continue;
        }
        const step = open[0];
        if (open.length !== 1 || step.autoRecovered) { await editRun(snapshot.id, (r) => { r.restartCut = false; }); continue; }
        if (!step.sessionId) {
          // Cut before its session existed: nothing was sent, so the step starts again.
          await editRun(snapshot.id, (r) => { r.restartCut = false; r.status = 'queued'; r.error = null; const s = r.steps.find((x) => x.id === step.id); s.status = 'pending'; s.autoRecovered = true; });
          launch(snapshot.id); recovered.push(snapshot.id); continue;
        }
        const resolved = await sc.resolveAgent(step.sessionId);
        if ('error' in resolved || !resolved.agent || resolved.agent.status !== 'idle') { await editRun(snapshot.id, (r) => { r.restartCut = false; }); continue; }
        const agent = resolved.agent, events = [...agent.session.ownEvents()], requestId = randomUUID();
        const started = events.findLastIndex((e) => e.type === 'turn/start' || e.type === 'user/message');
        if (started < 0) {
          // Cut after the session was created and before anything was sent to it: its
          // capability profile and environment may not be bound, and neither can be
          // once work starts. The step starts again in a new session.
          await editRun(snapshot.id, (r) => { r.restartCut = false; r.status = 'queued'; r.error = null; const s = r.steps.find((x) => x.id === step.id); s.status = 'pending'; s.autoRecovered = true; });
          launch(snapshot.id); recovered.push(snapshot.id); continue;
        }
        // What the turn of the step came to, when it ended before the restart was seen.
        const ended = lastEnd(agent, started);
        if (ended && !['completed', 'interrupted'].includes(ended.kind)) {
          // Stopped by a person, or failed: never sent again.
          await editRun(snapshot.id, (r) => { r.restartCut = false; const s = r.steps.find((x) => x.id === step.id); s.error = ended.kind === 'aborted' ? 'The session was stopped before the restart; it was not resumed.' : 'The agent turn failed before the restart; it was not resumed.'; r.error = s.error; });
          continue;
        }
        if (ended?.kind === 'completed') {
          // Finished just before the restart: verify it, without sending it again.
          await editRun(snapshot.id, (r) => { r.restartCut = false; r.status = 'running'; r.error = null; const s = r.steps.find((x) => x.id === step.id); s.status = 'running'; s.autoRecovered = true; s.error = null; });
          const promise = (async () => { if (await follow(snapshot.id, step, agent, started)) await drive(snapshot.id); })()
            .catch(async (error) => { await editRun(snapshot.id, (r) => { r.status = 'uncertain'; const s = r.steps.find((x) => x.id === step.id); s.status = 'uncertain'; s.error = String(error.message ?? error).slice(0, 500); r.error = s.error; }).catch(() => {}); }).finally(() => active.delete(snapshot.id));
          active.set(snapshot.id, promise); recovered.push(snapshot.id); continue;
        }
        const baseline = events.length;
        await editRun(snapshot.id, (r) => { r.restartCut = false; r.status = 'running'; r.error = null; const s = r.steps.find((x) => x.id === step.id); s.status = 'running'; s.autoRecovered = true; s.attempts++; s.requestId = requestId; s.error = null; });
        const promise = (async () => {
          await sc.prompt({ requestId, sessionId: step.sessionId, mode: 'queue', content: [{ type: 'text', text: `The harness restarted while you were working on this step, and your turn was cut. First check what was already done (files, commands, pull requests, external changes) so that nothing is done twice, then finish the step.\n\nThe step, again:\n${step.prompt}` }] });
          if (await follow(snapshot.id, step, agent, baseline)) await drive(snapshot.id);
        })().catch(async (error) => { await editRun(snapshot.id, (r) => { r.status = 'uncertain'; const s = r.steps.find((x) => x.id === step.id); s.status = 'uncertain'; s.error = String(error.message ?? error).slice(0, 500); r.error = s.error; }).catch(() => {}); }).finally(() => active.delete(snapshot.id));
        active.set(snapshot.id, promise); recovered.push(snapshot.id);
      } catch (error) { console.error('[missions] recovery:', error.message); }
    }
    if (recovered.length) console.log(`[missions] recovered ${recovered.length} run(s) after the restart`);
    return recovered;
  }
  function launch(id) {
    if (active.has(id)) return;
    // A run that just ended verified may start the mission chained after it: looked at once here, and by the timer.
    const promise = Promise.resolve().then(() => drive(id)).then(() => chainTick().catch((error) => console.error('[missions] chained missions:', error.message))).finally(() => active.delete(id)); active.set(id, promise);
  }
  async function createRun({ workflow, version, input = {}, mission, dryRun = false, tonight = false, timeZone, recurring = null, chained = null }) {
    const values = validateInputs(version.inputs, input);
    // A verbatim step is not rendered either: a {{name}} in it is text, not an input.
    const steps = version.steps.map((s) => ({ ...clone(s), prompt: s.verbatim ? s.prompt : render(s.prompt, values), status: 'pending', attempts: 0, sessionId: null, receipt: null }));
    if (dryRun) return { dryRun: true, workflowId: workflow.id, version: version.number, inputs: values, steps, effects: 'No session was created and no tools were executed.' };
    if (mission) {
      // A terminal label cannot prove that a timed-out or abandoned agent stopped.
      // So the sessions of each earlier run are looked at at every start while
      // one of them is still there: an idle chat can be written in again. Once
      // all of them are gone with no driver left, nothing can start them again,
      // and the run is marked so that later starts do not ask again.
      const prior = (await store.read()).runs.filter((r) => r.missionId === mission.id && !r.sessionsEnded);
      for (const previous of prior) {
        const seen = {};
        if ((await sessionActivity(previous, false, seen)).length) throw new InputError('A previous mission session is still active or unavailable. Confirm it is idle before starting another run.', 409);
        // Not touched: a page that holds this run's revision can still act on it.
        if (!seen.idle && TERMINAL.includes(previous.status) && !active.has(previous.id)) await store.update((data) => { const r = data.runs.find((x) => x.id === previous.id); if (r && TERMINAL.includes(r.status)) r.sessionsEnded = true; });
      }
    }
    const run = await store.update((data) => {
      if (data.runs.length >= 1000) throw new InputError('The retained run limit (1,000) is reached. Export the store before pruning old records.', 409);
      if (mission) revision(find(data.missions, mission.id, 'mission'), mission.revision);
      if (mission && data.runs.some((r) => r.missionId === mission.id && !TERMINAL.includes(r.status))) throw new InputError('This mission has unfinished work. Reconcile it before starting another run.', 409);
      // One verified run starts the mission after it once, whatever asks.
      if (chained && data.runs.some((r) => r.missionId === mission?.id && r.chainedFrom?.runId === chained.runId)) throw new InputError('That verified run already started this mission.', 409);
      const entry = { id: randomUUID(), name: workflow.name, workflowId: workflow.id, version: version.number, inputs: values, missionId: mission?.id ?? null, missionRevision: mission?.revision ?? null, status: tonight ? 'tonight' : 'queued', ...(tonight ? { night: true } : {}), acceptanceChecks: mission ? [...clone(mission.checks), ...mission.changes.map((c) => ({ id: `pr-${c.id}`, kind: 'github_pr', label: `${c.repo}#${c.number}`, repo: c.repo, number: c.number, head: c.head, requireCI: true, requireMerged: c.requireMerged === true }))] : [], steps, ...(mission?.budget ? { budget: clone(mission.budget), usage: { ms: 0, tokens: 0, untracked: 0 } } : {}), ...(mission?.retryOnSecond ? { retrySecond: true } : {}), ...(mission?.quiet ? { quiet: true } : {}), ...(recurring ? { trigger: 'recurring', scheduledAt: recurring.scheduledAt } : {}), ...(chained ? { trigger: 'chain', chainedFrom: { missionId: chained.missionId, runId: chained.runId, title: String(chained.title ?? '').slice(0, 160), ...(chained.late ? { late: true } : {}) } } : {}), sessionId: null, receipt: null, revision: 1, createdAt: now(), updatedAt: now() };
      // The first run held for the night sets the window's time zone to the person's.
      if (tonight && !data.night && typeof timeZone === 'string') { try { new Intl.DateTimeFormat('en-GB', { timeZone }); data.night = { window: NIGHT_DEFAULT.window, timeZone }; } catch { /* keep the default */ } }
      data.runs.push(entry); return entry;
    });
    if (!tonight) launch(run.id);
    return { run };
  }
  async function saveWorkflow(body) {
    const name = text(body.name, 'workflow name', 160), steps = validateSteps(body.steps), inputs = validateFields(body.inputs);
    return store.update((data) => {
      let workflow = body.id ? find(data.workflows, body.id, 'workflow') : null;
      if (workflow) revision(workflow, body.revision);
      else { if (data.workflows.length >= 200) throw new InputError('Workflow limit reached.'); workflow = { id: randomUUID(), name, versions: [], revision: 0, createdAt: now() }; data.workflows.push(workflow); }
      workflow.name = name;
      workflow.versions.push({ number: workflow.versions.length + 1, inputs, steps, sourceSessionId: body.sourceSessionId ?? null, note: typeof body.note === 'string' ? body.note.slice(0, 2000) : '', createdAt: now() });
      touch(workflow); return { workflow };
    });
  }
  async function act(body) {
    await ready; if (!object(body)) throw new InputError('Send a JSON object.');
    if (body.action === 'mission.create') {
      const fields = validateMission(body.mission);
      return store.update((data) => { if (data.missions.length >= 300) throw new InputError('Mission limit reached.'); const mission = { id: randomUUID(), ...fields, revision: 1, status: 'planned', sessionIds: [], receipt: null, changes: [], timeline: [], createdAt: now(), updatedAt: now() }; event(mission, 'created', 'Mission created.'); data.missions.push(mission); return { mission }; });
    }
    // A mission from a GitHub issue: the issue is the objective, each item of
    // its checklist is an acceptance check (ticked in the issue), and the last
    // check is the issue closed by a merged pull request with green CI.
    if (body.action === 'mission.fromIssue') {
      const ref = issueRef(body.issue); if (!ref) throw new InputError('Name the issue as owner/repository#12, or paste its address.');
      const place = workspace(body);
      let issue;
      try { issue = await githubRequest(ref.repo, `issues/${ref.number}`, { cwd: place.cwd, fetchImpl }); }
      catch (error) { throw new InputError(`${ref.repo}#${ref.number} could not be read: ${error.message}`, 502); }
      if (issue.pull_request) throw new InputError('That is a pull request. Name an issue.');
      const name = `${ref.repo}#${ref.number}`, tasks = issueTasks(issue.body).filter((t, i, all) => all.findIndex((x) => x.text === t.text) === i).slice(0, 25);
      const about = `GitHub issue ${name}: ${String(issue.title ?? '').slice(0, 300)}\n${issue.html_url}\n\n${String(issue.body ?? '').slice(0, 12_000) || '(The issue has no description.)'}`;
      const fields = validateMission({
        ...place, kind: 'task', title: `${String(issue.title ?? 'Issue').slice(0, 140)} (#${ref.number})`, objective: about,
        capabilityProfileId: body.capabilityProfileId || undefined, environmentId: body.environmentId || undefined,
        checks: [...tasks.map((t, i) => ({ id: `task-${i + 1}`, kind: 'github_issue', label: t.text.slice(0, 200), repo: ref.repo, number: ref.number, task: t.text })), { id: 'closed', kind: 'github_issue', label: `${name} closed by a merged pull request`, repo: ref.repo, number: ref.number, requireCI: true }],
        steps: [{ id: 'work', title: `Resolve ${name}`.slice(0, 160), prompt: `${about}\n\nDo the work this issue asks for in this workspace. When it is done:\n1. Open a pull request whose description contains "Closes #${ref.number}" (same repository), and say its address in your answer.\n2. In the issue, tick each checklist item that is done. Leave the others unticked and say why.\nDo not merge the pull request and do not close the issue yourself: the mission is verified once the pull request is merged with green checks.` }],
      });
      return store.update((data) => { if (data.missions.length >= 300) throw new InputError('Mission limit reached.'); const mission = { id: randomUUID(), ...fields, source: { kind: 'github_issue', repo: ref.repo, number: ref.number, url: issue.html_url }, revision: 1, status: 'planned', sessionIds: [], receipt: null, changes: [], timeline: [], createdAt: now(), updatedAt: now() }; event(mission, 'created', `Mission created from ${name}.`); data.missions.push(mission); return { mission }; });
    }
    // The issue watch of this person: off until they turn it on, with the
    // repositories they name. The ids already handled are kept when it changes.
    if (body.action === 'issues.settings') {
      const next = validateWatch(body);
      return store.update((data) => {
        const before = data.issueWatch ?? {};
        data.issueWatch = { ...next, etags: Object.fromEntries(Object.entries(before.etags ?? {}).filter(([repo]) => next.repos.includes(repo))), handled: before.handled ?? [], lastAt: next.enabled && before.enabled ? before.lastAt ?? null : null, results: (before.results ?? []).filter((row) => next.repos.includes(row.repo)) };
        return { issueWatch: watchView(data.issueWatch) };
      });
    }
    if (body.action === 'issues.check') {
      if (watching) throw new InputError('A check is already running.', 409);
      const results = await issueWatchTick({ force: true });
      if (!results) throw new InputError('Turn the issue watch on first.', 409);
      return { results, created: results.reduce((n, row) => n + row.created, 0) };
    }
    if (body.action === 'mission.update') {
      const fields = validateMission(body.mission);
      return store.update((data) => { const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision); if (data.runs.some((r) => r.missionId === mission.id && !TERMINAL.includes(r.status))) throw new InputError('Resolve active work before changing this mission.', 409); Object.assign(mission, fields, { status: 'planned', receipt: null }); event(mission, 'updated', 'Mission definition changed; previous verification is no longer current.'); touch(mission); return { mission }; });
    }
    if (body.action === 'mission.start') {
      const mission = find((await store.read()).missions, body.id, 'mission'); revision(mission, body.revision);
      return createRun({ workflow: { id: `mission:${mission.id}`, name: mission.title }, version: { number: mission.revision, inputs: [], steps: mission.steps }, mission, tonight: body.tonight === true, timeZone: body.timeZone });
    }
    // The schedule of a mission: off until the person turns it on. The mission's
    // revision is left as it is, because a run in progress is tied to it.
    if (body.action === 'mission.schedule') {
      return store.update((data) => {
        const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision);
        const next = validateRecurrence(body, mission.recurrence, clock().getTime());
        mission.recurrence = { ...next, last: mission.recurrence?.last ?? null, ...(mission.recurrence?.claimed ? { claimed: mission.recurrence.claimed } : {}) };
        event(mission, 'recurring.set', next.enabled ? `Schedule on: ${describeRecurrence(next)}.` : 'Schedule off.'); mission.updatedAt = now();
        return { mission: { ...mission, recurrence: { ...mission.recurrence, label: describeRecurrence(mission.recurrence) } } };
      });
    }
    // The link of a mission: "start when that one ends verified". Off until the
    // person sets it. The revision is left as it is, like for a schedule.
    if (body.action === 'mission.chain') {
      return store.update((data) => {
        const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision);
        const afterId = validateChain(body, data.missions, mission.id), before = mission.chain?.afterId ?? null;
        if (afterId !== before) {
          const old = before ? data.missions.find((m) => m.id === before) : null, first = afterId ? data.missions.find((m) => m.id === afterId) : null;
          if (old) event(old, 'chain.set', `"${mission.title.slice(0, 120)}" no longer starts when this mission ends verified.`, { followerId: mission.id });
          // Only runs that end from now on count: a verified run of last week starts nothing.
          if (first) { mission.chain = { afterId, since: now(), handled: [], last: null }; event(mission, 'chain.set', `Chain on: ${describeChain(first.title).replace(/^S/, 's')}.`, { afterMissionId: afterId }); event(first, 'chain.set', `"${mission.title.slice(0, 120)}" now starts when this mission ends verified.`, { followerId: mission.id }); }
          else { delete mission.chain; event(mission, 'chain.set', 'Chain off: this mission no longer starts after another one.'); }
          mission.updatedAt = now();
        }
        return { mission: { ...mission, ...(mission.chain ? { chain: chainView(mission.chain, data.missions) } : {}) } };
      });
    }
    // A mission as a file: its definition only (see portable.js).
    if (body.action === 'mission.export') {
      const mission = find((await store.read()).missions, body.id, 'mission');
      return { filename: missionFilename(mission.title), package: missionPackage(mission) };
    }
    // A mission file is read like a form, and always gives a draft that is not started.
    if (body.action === 'mission.import') {
      const fields = readMissionPackage(body.package);
      return store.update((data) => { if (data.missions.length >= 300) throw new InputError('Mission limit reached.'); const mission = { id: randomUUID(), ...fields, source: { kind: 'file' }, revision: 1, status: 'draft', sessionIds: [], receipt: null, changes: [], timeline: [], createdAt: now(), updatedAt: now() }; event(mission, 'created', 'Draft made from a mission file. It was not started.'); data.missions.push(mission); return { mission }; });
    }
    // A ready-made mission from the gallery: read like a mission file, so it is
    // always a draft that is not started (see gallery.js).
    if (body.action === 'mission.fromGallery') {
      const { entry, fields } = galleryMission(body.templateId);
      return store.update((data) => { if (data.missions.length >= 300) throw new InputError('Mission limit reached.'); const mission = { id: randomUUID(), ...fields, source: { kind: 'gallery', templateId: entry.id, fill: entry.fill }, revision: 1, status: 'draft', sessionIds: [], receipt: null, changes: [], timeline: [], createdAt: now(), updatedAt: now() }; event(mission, 'created', `Draft made from the ready-made mission "${entry.title}". It was not started.`); data.missions.push(mission); return { mission }; });
    }
    // The numbers of each mission over the last 30 days, as a CSV file (see numbers.js).
    if (body.action === 'numbers.csv') {
      const data = await store.read(), numbers = numbersOf(data.missions, data.runs, clock().getTime());
      return { filename: numbersFilename(numbers), csv: numbersCsv(numbers) };
    }
    // The last 8 weeks of each mission, week by week, as a CSV file. The weeks are those of the zone the page shows them in.
    if (body.action === 'numbers.weeksCsv') {
      const data = await store.read(), numbers = numbersOf(data.missions, data.runs, clock().getTime(), typeof body.timeZone === 'string' ? body.timeZone.slice(0, 64) : undefined);
      return { filename: weeksFilename(numbers), csv: weeksCsv(numbers) };
    }
    // A finished run as a Markdown report (see report.js).
    if (body.action === 'run.report') {
      const data = await store.read(), run = find(data.runs, body.id, 'run');
      if (!TERMINAL.includes(run.status) || active.has(run.id)) throw new InputError('The report is made once the run has finished.', 409);
      return { filename: reportFilename(run), markdown: runReport(run, data.missions.find((m) => m.id === run.missionId) ?? null) };
    }
    // Two runs of the same mission (or of the same workflow) side by side (see compare.js).
    if (body.action === 'run.compare') {
      const data = await store.read(), a = find(data.runs, body.a, 'run'), b = find(data.runs, body.b, 'run');
      if (a.id === b.id) throw new InputError('Choose two different runs.');
      if (a.workflowId !== b.workflowId) throw new InputError('Choose two runs of the same mission.');
      const comparison = compareRuns(a, b), mission = data.missions.find((m) => m.id === a.missionId) ?? null;
      return { comparison, filename: comparisonFilename(a, b), markdown: comparisonMarkdown(comparison, mission) };
    }
    if (body.action === 'mission.attach') {
      const sessionId = text(body.sessionId, 'sessionId', 200), resolved = await sc.resolveAgent(sessionId); if ('error' in resolved) throw new InputError('Session is unavailable.');
      return store.update((data) => { const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision); mission.sessionIds = [...new Set([...mission.sessionIds, sessionId])]; event(mission, 'session.attached', 'A session was attached.', { sessionId }); touch(mission); return { mission }; });
    }
    if (body.action === 'mission.verify') {
      const snapshot = await store.read(); const mission = find(snapshot.missions, body.id, 'mission'); revision(mission, body.revision);
      if (snapshot.runs.some((r) => r.missionId === mission.id && ['queued', 'running'].includes(r.status))) throw new InputError('Wait for active work before verifying its final outcome.', 409);
      let cwd = mission.cwd;
      const verificationSession = body.sessionId ?? mission.sessionIds.at(-1);
      if (verificationSession) { if (!mission.sessionIds.includes(verificationSession)) throw new InputError('Choose a session attached to this mission.'); const resolved = await sc.resolveAgent(verificationSession); if ('error' in resolved) throw resolved.error; if (resolved.agent.status !== 'idle') throw new InputError('The source session is still active. Wait for idle before verifying its final outcome.', 409); cwd = sessionCwd(resolved.agent, optional); }
      const prChecks = mission.changes.map((c) => ({ id: `pr-${c.id}`, kind: 'github_pr', label: `${c.repo}#${c.number}`, repo: c.repo, number: c.number, head: c.head, requireCI: true, requireMerged: c.requireMerged === true }));
      const attachedStep = snapshot.runs.filter((r) => r.missionId === mission.id).flatMap((r) => r.steps).find((s) => s.sessionId === verificationSession || s.sessionIds?.includes(verificationSession));
      const receipt = await verifyChecks([...mission.checks, ...prChecks], { ...await verificationOptions({ ...mission, ...attachedStep, cwd, sessionId: verificationSession }), cwd });
      const verified = await store.update((data) => { const current = find(data.missions, body.id, 'mission'); revision(current, body.revision); current.receipt = receipt; current.status = receipt.status; event(current, 'verified', `Acceptance checks: ${receipt.status}.`, receipt); touch(current); markVerifiedLater(data, current, 'checks'); return { mission: current }; });
      // Verified by hand after its run ended: the mission chained after it may start now.
      if (verified.mission?.status === 'verified') chainTick().catch((error) => console.error('[missions] chained missions:', error.message));
      return verified;
    }
    if (body.action === 'changes.add') {
      const c = body.change ?? {}; const [check] = checks([{ kind: 'github_pr', repo: c.repo, number: c.number, head: c.head, requireMerged: c.requireMerged }]);
      return store.update((data) => { const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision); const id = c.id ? key(c.id) : `change-${mission.changes.length + 1}`; const change = { id, repo: check.repo, number: check.number, head: check.head, requireMerged: check.requireMerged, dependsOn: list(c.dependsOn ?? [], 'dependencies').map((v) => key(v)), status: 'unverified' }; mission.changes = sortDependencies([...mission.changes.filter((x) => x.id !== id), change]); mission.receipt = null; mission.status = 'planned'; event(mission, 'change.added', `${check.repo}#${check.number} added to the release order.`); touch(mission); return { mission }; });
    }
    if (body.action === 'changes.remove') return store.update((data) => {
      const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision);
      find(mission.changes, body.changeId, 'change');
      if (mission.changes.some((c) => c.dependsOn.includes(body.changeId))) throw new InputError('Update dependent changes before removing this one.');
      mission.changes = mission.changes.filter((c) => c.id !== body.changeId); mission.receipt = null; mission.status = 'planned';
      event(mission, 'change.removed', 'A pull request was removed from the change set.', { changeId: body.changeId }); touch(mission); return { mission };
    });
    if (body.action === 'changes.refresh') {
      const mission = find((await store.read()).missions, body.id, 'mission'); revision(mission, body.revision);
      const changes = [];
      for (const change of mission.changes) { try { const result = await inspectPR({ ...change, requireCI: true }, { cwd: mission.cwd, fetchImpl }); changes.push({ ...change, status: result.passed ? 'verified' : 'failed', evidence: result.evidence }); } catch (e) { changes.push({ ...change, status: 'unverified', evidence: { reason: e.message } }); } }
      return store.update((data) => { const current = find(data.missions, body.id, 'mission'); revision(current, body.revision); current.changes = changes.map((c) => ({ ...c, ready: c.status === 'verified' && c.dependsOn.every((id) => changes.find((d) => d.id === id)?.evidence?.merged) })); current.receipt = null; current.status = 'planned'; event(current, 'changes.refreshed', 'PR state refreshed against the recorded commits.'); touch(current); return { mission: current, releaseOrder: changes.map((c) => ({ ...c, ready: c.status === 'verified' && c.dependsOn.every((id) => changes.find((d) => d.id === id)?.evidence?.merged) })) }; });
    }
    if (body.action === 'incident.event') {
      const message = text(body.message, 'event', 4000), source = text(body.source, 'event source', 2000);
      return store.update((data) => { const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision); if (mission.kind !== 'incident') throw new InputError('Choose an incident mission.'); event(mission, 'incident.event', message, { source, observedAt: body.observedAt ? text(body.observedAt, 'observedAt', 100) : now() }); touch(mission); return { mission }; });
    }
    if (body.action === 'drift.compare') {
      if (!object(body.desired) || !object(body.observed)) throw new InputError('Provide bounded desired and observed JSON objects.');
      // Both snapshots are kept, and the store writes them indented: a value a
      // few kilobytes long as sent is megabytes on disk when it is nested
      // thousands of levels deep. The depth is read first, before anything
      // walks the whole value. The differences are kept too, each with its
      // two values and a proposal line, so their number is bounded as well.
      if (tooDeep(body.desired) || tooDeep(body.observed)) throw new InputError(`The snapshots are nested too deeply (at most ${MAX_DEPTH} levels).`);
      if (JSON.stringify([body.desired, body.observed]).length > 100_000) throw new InputError('Provide bounded desired and observed JSON objects.');
      const source = text(body.source, 'snapshot source', 2000), changes = driftDiff(body.desired, body.observed);
      if (changes.length > MAX_DRIFT) throw new InputError(`These snapshots differ in ${changes.length.toLocaleString('en-US')} places (at most ${MAX_DRIFT.toLocaleString('en-US')} are kept). Compare a smaller part.`);
      return store.update((data) => { const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision); if (mission.kind !== 'drift') throw new InputError('Choose a drift mission.'); mission.drift = { source, comparedAt: now(), desired: clone(body.desired), observed: clone(body.observed), changes, proposal: changes.map((c) => ({ path: c.path, action: c.kind === 'unexpected' ? 'Review unexpected state before removal' : `Reconcile ${c.path} with the declared value`, status: 'proposed' })) }; event(mission, 'drift.compared', `${changes.length} differences found; no infrastructure was changed.`, { source }); touch(mission); return { mission }; });
    }
    if (body.action === 'workflow.save') return saveWorkflow(body);
    // Three steps to start from: plan and review on another model than the build.
    if (body.action === 'workflow.crewDraft') return { draft: { name: 'Crew: plan, build, review', inputs: validateFields([{ name: 'task', label: 'Task', type: 'string', required: true }]), steps: validateSteps(crewSteps((await state()).options.models)) } };
    if (['workflow.fromSession', 'workflow.draftFromSession'].includes(body.action)) {
      const sessionId = text(body.sessionId, 'sessionId', 200), resolved = await sc.resolveAgent(sessionId); if ('error' in resolved) throw new InputError('Source session is unavailable.');
      const agent = resolved.agent, end = lastEnd(agent); if (end?.kind !== 'completed') throw new InputError('Choose a session with a completed, successful turn.');
      const prompts = agent.session.ownEvents().filter((e) => e.type === 'user/message' && e.data?.source?.kind === 'user').map((e) => (e.data.content ?? []).filter((p) => p.type === 'text').map((p) => p.text).join('\n')).filter(Boolean).slice(-20);
      const steps = body.steps ?? (prompts.length ? [{ id: 'work', title: 'Repeat the reviewed workflow', prompt: prompts.length === 1 ? prompts[0] : `Carry out these original user instructions in order, keeping their shared context:\n\n${prompts.map((p, i) => `${i + 1}. ${p}`).join('\n\n')}`, dependsOn: [], checks: [], cwd: agent.session.header?.cwd ?? sessionCwd(agent, optional) }] : []);
      if (!steps.length) throw new InputError('This session has no reusable text prompts. Supply explicit workflow steps.');
      if (body.action === 'workflow.draftFromSession') return { draft: { name: body.name ?? agent.session.header?.title ?? 'Reusable workflow', sourceSessionId: sessionId, inputs: [], steps: validateSteps(steps) } };
      return saveWorkflow({ ...body, sourceSessionId: sessionId, steps });
    }
    // A workflow travels as a package: shared in a room, added by someone else.
    if (body.action === 'workflow.export') {
      const workflow = find((await store.read()).workflows, body.id, 'workflow');
      const version = workflow.versions.find((v) => v.number === (body.version ?? workflow.versions.length)); if (!version) throw new InputError('Unknown workflow version.');
      return { package: workflowPackage(workflow, version) };
    }
    if (body.action === 'workflow.import') {
      const shared = readWorkflowPackage(body.package);
      const from = typeof body.from === 'string' ? body.from.replace(/[^\w-]/g, '').slice(0, 40) : '';
      return saveWorkflow({ ...shared, note: from ? `Shared by @${from}` : 'Added from a room' });
    }
    if (['workflow.run', 'workflow.dryRun'].includes(body.action)) {
      const workflow = find((await store.read()).workflows, body.id, 'workflow');
      const version = workflow.versions.find((v) => v.number === (body.version ?? workflow.versions.length)); if (!version) throw new InputError('Unknown workflow version.');
      return createRun({ workflow, version, input: body.inputs, dryRun: body.action === 'workflow.dryRun', tonight: body.tonight === true, timeZone: body.timeZone });
    }
    if (body.action === 'night.settings') {
      const window = text(body.window, 'window', 11); if (!/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(window)) throw new InputError('The window reads like 22:00-07:00.');
      const timeZone = text(body.timeZone, 'time zone', 80); try { new Intl.DateTimeFormat('en-GB', { timeZone }); } catch { throw new InputError('Unknown time zone.'); }
      return store.update((data) => { data.night = { window, timeZone }; return { night: data.night }; });
    }
    if (body.action === 'night.read') return store.update((data) => { let n = 0; for (const r of data.runs) if (r.night && r.nightStartedAt && !r.nightReported && TERMINAL.includes(r.status)) { r.nightReported = true; n++; } return { read: n }; });
    if (body.action === 'run.startNow') {
      const run = await editRun(body.id, (r) => { revision(r, body.revision); if (r.status !== 'tonight') throw new InputError('This run is not waiting for the night.', 409); r.status = 'queued'; r.night = false; });
      launch(run.id); return { run };
    }
    if (body.action === 'run.cancel') {
      const run = find((await store.read()).runs, body.id, 'run'); revision(run, body.revision);
      const requested = await editRun(body.id, (r) => { revision(r, body.revision); r.cancelRequested = true; });
      const unresolved = await sessionActivity(requested, true);
      return { run: await editRun(body.id, (r) => {
        r.status = unresolved.length ? 'uncertain' : 'cancelled';
        r.error = unresolved.length ? 'Cancellation was requested, but a linked session is still active or unavailable. Confirm it is idle before restarting this mission.' : null;
        if (!unresolved.length) r.finishedAt = now();
      }) };
    }
    if (body.action === 'run.resolve') {
      if (!['completed', 'not_executed', 'abandon'].includes(body.resolution)) throw new InputError('resolution must be completed, not_executed or abandon.');
      const run = find((await store.read()).runs, body.id, 'run'); revision(run, body.revision);
      if (active.has(run.id)) throw new InputError('Wait for the active driver to stop before reconciling.', 409);
      const step = find(run.steps, body.stepId, 'step'); if (!['uncertain', 'failed', 'running'].includes(step.status) && !(step.status === 'unverified' && step.checks.length)) throw new InputError('This step does not need reconciliation.');
      const note = text(body.note, 'evidence or explanation', 4000);
      if (step.sessionId) {
        const resolved = await sc.resolveAgent(step.sessionId);
        if ('error' in resolved) throw new InputError('The original session is unavailable; its outcome cannot be reconciled yet.');
        if (resolved.agent.status !== 'idle') throw new InputError('The original session is still active. Stop it or wait for it to become idle before reconciling.', 409);
      }
      let receipt;
      if (body.resolution === 'completed') {
        let cwd = step.cwd;
        if (step.sessionId) { const resolved = await sc.resolveAgent(step.sessionId); if ('error' in resolved) throw resolved.error; cwd = sessionCwd(resolved.agent, optional); }
        receipt = await verifyChecks(step.checks, { ...await verificationOptions(step), cwd });
      }
      return { run: await editRun(body.id, (r) => { revision(r, body.revision); const s = find(r.steps, body.stepId, 'step'); s.resolutions = [...(s.resolutions ?? []), { resolution: body.resolution, note, sessionId: s.sessionId, requestId: s.requestId, at: now() }]; if (body.resolution === 'abandon') { r.status = 'cancelled'; r.cancelRequested = true; s.status = 'cancelled'; } else if (body.resolution === 'not_executed') { if (s.attempts >= 3) throw new InputError('This step exhausted its three-attempt limit. Create a revised workflow.'); s.status = 'pending'; s.sessionId = null; r.status = 'waiting'; } else { s.receipt = receipt; s.status = receipt.status; r.status = receipt.status === 'failed' ? 'failed' : 'waiting'; } r.error = null; }) };
    }
    if (body.action === 'run.continue') {
      const run = find((await store.read()).runs, body.id, 'run'); revision(run, body.revision);
      if (waitingStep(run)) throw new InputError('This run waits for you: say Go or Stop.', 409);
      if (active.has(run.id) || run.cancelRequested || !['waiting', 'interrupted'].includes(run.status)) throw new InputError('Resolve the current step before continuing.', 409);
      if (run.steps.some((s) => ['running', 'uncertain', 'failed'].includes(s.status) || (s.status === 'unverified' && s.checks.length))) throw new InputError('Unresolved effects must be reconciled first.', 409);
      const updated = await editRun(run.id, (r) => { revision(r, body.revision); r.status = 'queued'; }); launch(run.id); return { run: updated };
    }
    // The answer to a run that waits for a person before a step: Go starts the
    // step, Stop ends the run with the step never started (see wait.js).
    if (body.action === 'run.go' || body.action === 'run.stop') {
      const run = await waitingRun(body.id); revision(run, body.revision);
      if (active.has(run.id) || !waitingStep(run)) throw new InputError('This run is not waiting for you.', 409);
      if (waitExpired(run.wait, clock().getTime())) { if (run.wait.defaultAnswer === 'go') { await goByDefault(run.id); throw new InputError('The time to answer had passed: the step started by itself (Go by default).', 409); } await endWait(run.id, 'expired'); throw new InputError('The time to answer had passed: the wait ended as not approved, and the step was not started.', 409); }
      if (body.action === 'run.stop') return { run: await endWait(run.id, 'stop', body.revision) };
      const updated = await editRun(run.id, (r, data) => {
        revision(r, body.revision); const s = waitingStep(r); if (!s) throw new InputError('This run is not waiting for you.', 409);
        const message = answeredMessage(s, r.wait, 'go'); s.go = answerRecord(s, r.wait, 'go', clock().getTime()); r.wait = null; r.status = 'queued'; r.error = null;
        const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'wait.go', message, { runId: r.id, stepId: s.id });
      });
      launch(run.id); return saidGo(run.id, run.wait.stepId, updated);
    }
    // An hour more on a wait with a limit, once per wait: the limit moves by 60 minutes. A second ask is refused in words,
    // whatever revision it comes with (a second tap, another tab): nothing moves twice.
    if (body.action === 'run.more') {
      const run = await waitingRun(body.id);
      if (active.has(run.id) || !waitingStep(run)) throw new InputError(MORE_OVER, 409);
      // The limit has passed and something else ended the wait between this reading and here (the check of the missions, an answer): it is over.
      const over = (error) => { throw error instanceof InputError && error.message === 'This run is not waiting for you.' ? new InputError(MORE_OVER, 409) : error; };
      // A wait that was given its hour and whose new limit has passed too hears that the time had passed, and ends, as an answer would end it.
      if (run.wait.more && waitExpired(run.wait, clock().getTime())) { if (run.wait.defaultAnswer === 'go') { await goByDefault(run.id).catch(over); throw new InputError('The time to answer had passed: the step started by itself (Go by default).', 409); } await endWait(run.id, 'expired').catch(over); throw new InputError('The time to answer had passed: the wait ended as not approved, and the step was not started.', 409); }
      if (run.wait.more) throw new InputError(MORE_TWICE, 409);
      if (!canMore(run.wait)) throw new InputError(MORE_NO_LIMIT, 409);
      revision(run, body.revision);
      if (waitExpired(run.wait, clock().getTime())) { if (run.wait.defaultAnswer === 'go') { await goByDefault(run.id).catch(over); throw new InputError('The time to answer had passed: the step started by itself (Go by default).', 409); } await endWait(run.id, 'expired').catch(over); throw new InputError('The time to answer had passed: the wait ended as not approved, and the step was not started.', 409); }
      const updated = await editRun(run.id, (r, data) => {
        // Go or Stop won meanwhile: said in its own words, before the revision is looked at.
        const s = waitingStep(r); if (!s) throw new InputError(MORE_OVER, 409);
        if (r.wait.more) throw new InputError(MORE_TWICE, 409);
        revision(r, body.revision);
        r.wait = moreWait(r.wait, clock().getTime());
        const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'wait.more', `One hour more to answer before the step "${String(s.title ?? 'a step').slice(0, 120)}": the wait now ends ${minutes(r.wait.limitMinutes)} after it was asked.`, { runId: r.id, stepId: s.id });
      });
      return { run: updated, more: { until: updated.wait.until, text: MORE_DONE } };
    }
    // More budget for a run that paused on it: the run goes on from the step
    // it stopped before. What is added must leave room, or it would pause again at once.
    if (body.action === 'run.addBudget') {
      const run = find((await store.read()).runs, body.id, 'run'); revision(run, body.revision);
      if (active.has(run.id) || run.status !== 'paused' || run.pause?.kind !== 'budget') throw new InputError('This run is not paused on its budget.', 409);
      const budget = addBudget(run.budget, { minutes: body.minutes, tokens: body.tokens });
      if (!budget) throw new InputError('Add a whole number of minutes or tokens to a limit this run has.');
      const use = budgetState(budget, run.usage);
      if (use.level === 'exhausted') throw new InputError(`That is not enough to continue: ${describeUse(use)} would already be used.`);
      const updated = await editRun(run.id, (r, data) => { revision(r, body.revision); r.budget = budget; r.pause = null; r.error = null; r.status = 'queued'; if (use.level === 'ok') delete r.budgetWarning; const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'budget.added', `Budget added: now ${describeUse(use)}. The run continues.`, { runId: r.id }); });
      launch(run.id); return { run: updated };
    }
    if (body.action === 'run.unarchive') return { run: await editRun(body.id, (r) => { revision(r, body.revision); r.archived = false; }) };
    if (body.action === 'run.archive') {
      return store.update((data) => { const run = find(data.runs, body.id, 'run'); revision(run, body.revision); if (!TERMINAL.includes(run.status) || active.has(run.id)) throw new InputError('Only finished runs can be archived.'); run.archived = true; touch(run); return { archived: run.id }; });
    }
    // A mission and all its runs, archived ones included, leave the store. Its sessions stay as chats.
    if (body.action === 'mission.remove') {
      return store.update((data) => {
        const mission = find(data.missions, body.id, 'mission'); revision(mission, body.revision);
        const runs = data.runs.filter((r) => r.missionId === mission.id);
        if (runs.some((r) => !TERMINAL.includes(r.status) || active.has(r.id))) throw new InputError('This mission has a run that is not finished. Cancel it or let it end before removing the mission.', 409);
        data.missions = data.missions.filter((m) => m.id !== mission.id); data.runs = data.runs.filter((r) => r.missionId !== mission.id);
        // A mission chained after this one would wait for runs that can no longer come.
        for (const follower of data.missions.filter((m) => m.chain?.afterId === mission.id)) { delete follower.chain; event(follower, 'chain.set', `Chain off: "${mission.title.slice(0, 120)}" was removed.`); follower.updatedAt = now(); }
        return { removed: mission.id, runs: runs.length };
      });
    }
    // The chats the runs of a mission worked in, archived as the sidebar does it, their work stopped first.
    // An archived chat is hidden and dsh refuses every step of it, so a goal armed in it gets no further
    // round. Nothing is erased: dsh has no way to delete a chat. A chat dsh no longer knows counts as
    // closed. A chat a person attached by hand is theirs: it is left alone, unless a run worked in it.
    if (body.action === 'mission.closeSessions') {
      const registry = optional('workspaceRegistry');
      if (typeof registry?.archiveSession !== 'function') throw new InputError('Archiving is not available on this host.', 503);
      const data = await store.read(), mission = find(data.missions, body.id, 'mission');
      const runs = data.runs.filter((r) => r.missionId === mission.id);
      const ran = runs.flatMap((r) => [r.sessionId, ...r.steps.flatMap((s) => [s.sessionId, ...(s.sessionIds ?? [])])]).filter(Boolean);
      const byHand = new Set((mission.timeline ?? []).filter((e) => e.kind === 'session.attached').map((e) => e.evidence?.sessionId).filter((id) => id && !ran.includes(id)));
      const ids = [...new Set([...(mission.sessionIds ?? []), ...ran])].filter((id) => !byHand.has(id));
      const closed = [], failed = [];
      for (const id of ids) {
        try { await registry.archiveSession(id, { stopActivity: true }); closed.push(id); }
        catch (error) { if (error?.name === 'WorkspaceUnknownSessionError' || error?.code === GONE) closed.push(id); else failed.push({ id, reason: String(error?.message ?? error).slice(0, 200) }); }
      }
      return { closed, failed };
    }
    throw new InputError('Unknown mission action.');
  }
  // What came of Go, for the answer: the runner is given a moment to look at the step (it has its
  // chat, or the run stopped before it). A run that did not go on says why, and the step keeps it
  // (`go.after`) until it really starts, so the same answer asked again says the same.
  // The run an answer to a wait is about. In the first moment of a wait its run is still in the list of runs at work (the chained
  // missions are looked at before it leaves): an answer asked then is tried once more after a short moment, in place of being refused.
  async function waitingRun(id) {
    const run = find((await store.read()).runs, id, 'run'), driver = active.get(run.id);
    if (!driver || !waitingStep(run)) return run;
    const enough = new AbortController();
    await Promise.race([Promise.resolve(driver).catch(() => {}), delay(firstMomentMs, undefined, { signal: enough.signal }).catch(() => {})]); enough.abort();
    const again = find((await store.read()).runs, id, 'run');
    // Still at work, and its wait is still open: said as it is, not as a wait that is over or a run that waits for nobody.
    if (active.has(again.id) && waitingStep(again)) throw new InputError('This run is busy. Try again in a moment.', 409);
    return again;
  }
  async function saidGo(id, stepId, updated) {
    const deadline = Date.now() + goWaitMs; let run = updated;
    for (;;) {
      run = find((await store.read()).runs, id, 'run');
      if (!['queued', 'running'].includes(run.status) || run.steps.find((x) => x.id === stepId)?.sessionId || disposed || Date.now() >= deadline) break;
      await delay(Math.min(20, pollMs));
    }
    const state = afterGo(run, stepId) ?? 'started';
    if (state !== 'started') run = await editRun(id, (r) => { const s = r.steps.find((x) => x.id === stepId); if (s?.go?.answer === 'go' && afterGo(r, stepId) === state) s.go.after = state; });
    return { run, after: { state, text: AFTER_GO[state] } };
  }
  // A wait that ends as not approved: the person said Stop, or the limit of
  // the wait passed. The step is never started and the run ends cancelled.
  async function endWait(id, answer, expected) {
    return editRun(id, (r, data) => {
      if (expected !== undefined) revision(r, expected);
      const s = waitingStep(r); if (!s) throw new InputError('This run is not waiting for you.', 409);
      // The limit was moved meanwhile (an hour more, asked just before it passed): nobody ran out of time.
      if (answer === 'expired' && !waitExpired(r.wait, clock().getTime())) throw new InputError('This item changed. Refresh before acting.', 409);
      const message = answeredMessage(s, r.wait, answer);
      s.go = answerRecord(s, r.wait, answer, clock().getTime()); s.status = 'cancelled';
      r.wait = null; r.status = 'cancelled'; r.cancelRequested = true; r.finishedAt = now(); r.error = message;
      const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, answer === 'expired' ? 'wait.expired' : 'wait.stopped', message, { runId: r.id, stepId: s.id });
    });
  }
  // A wait whose limit passed on a step that says Go by default: the step starts, and the
  // record says nobody said it (`go.by` is `default`).
  async function goByDefault(id) {
    const updated = await editRun(id, (r, data) => {
      const s = waitingStep(r); if (!s) throw new InputError('This run is not waiting for you.', 409);
      if (!waitExpired(r.wait, clock().getTime())) throw new InputError('This item changed. Refresh before acting.', 409);
      const message = answeredMessage(s, r.wait, 'go', 'default'); s.go = answerRecord(s, r.wait, 'go', clock().getTime(), 'default'); r.wait = null; r.status = 'queued'; r.error = null;
      const mission = data.missions.find((m) => m.id === r.missionId); if (mission) event(mission, 'wait.defaultGo', message, { runId: r.id, stepId: s.id });
    });
    launch(id); return updated;
  }
  // The waits whose limit has passed end as not approved, or start their step when it says Go by default. Read from the store,
  // so a wait that passed its limit while the harness was down ends when it is back.
  async function waitTick() {
    await ready; if (disposed) return [];
    const nowMs = clock().getTime(), ended = [];
    for (const run of (await store.read()).runs.filter((r) => waitingStep(r) && waitExpired(r.wait, nowMs) && !active.has(r.id))) {
      try { if (run.wait.defaultAnswer === 'go') await goByDefault(run.id); else await endWait(run.id, 'expired'); ended.push(run.id); } catch (error) { if (!(error instanceof InputError)) throw error; }
    }
    return ended;
  }
  // Recurring missions: each one whose set time has passed gets one run, and
  // its next time is the first one after now, so the times missed while the
  // harness was down are caught up once. The next time is written before the
  // run is created: a second tick can never start the same time twice. A
  // mission whose last run is not finished is not started again.
  // The set time being started is noted with the next time (`claimed`) and the
  // note is removed with the result. A note that is still there at a later
  // tick is a set time whose start was cut (the process died, or the store
  // failed): it is never started again, and the mission's history says that
  // it was missed, or that its run did start when the run is there.
  async function settleClaim(missionId) {
    return store.update((data) => {
      const mission = data.missions.find((m) => m.id === missionId), claimed = mission?.recurrence?.claimed; if (!claimed) return null;
      delete mission.recurrence.claimed;
      const run = data.runs.find((r) => r.missionId === missionId && r.trigger === 'recurring' && r.scheduledAt === claimed.scheduledAt);
      const message = run ? 'Started by its schedule.' : missedMessage(claimed.scheduledAt);
      mission.recurrence.last = { at: now(), scheduledAt: claimed.scheduledAt, outcome: run ? 'started' : 'missed', runId: run?.id ?? null, note: message };
      event(mission, run ? 'recurring.started' : 'recurring.missed', message, run ? { runId: run.id } : null);
      return { missionId, runId: run?.id ?? null, scheduledAt: claimed.scheduledAt, note: run ? null : message };
    });
  }
  let recurringBusy = false;
  async function recurringTick() {
    await ready; if (disposed || recurringBusy) return [];
    recurringBusy = true;
    const results = [];
    try {
      const nowMs = clock().getTime();
      for (const snapshot of (await store.read()).missions) {
        if (disposed) continue;
        if (snapshot.recurrence?.claimed) { const settled = await settleClaim(snapshot.id); if (settled && !settled.runId) results.push(settled); }
        if (!dueStep(snapshot.recurrence, nowMs)) continue;
        const claim = await store.update((data) => {
          const mission = data.missions.find((m) => m.id === snapshot.id), step = dueStep(mission?.recurrence, nowMs); if (!step) return null;
          mission.recurrence.nextRunAt = step.nextRunAt; mission.recurrence.claimed = { scheduledAt: step.scheduledAt, at: now() };
          return { mission, step, unfinished: data.runs.find((r) => r.missionId === mission.id && !TERMINAL.includes(r.status))?.status ?? null };
        });
        if (!claim) continue;
        const { mission, step } = claim; let runId = null, note = null;
        if (claim.unfinished) note = `The previous run was not finished (${claim.unfinished === 'tonight' ? 'it waits for the night' : claim.unfinished}), so no new run was started.`;
        else {
          try { runId = (await createRun({ workflow: { id: `mission:${mission.id}`, name: mission.title }, version: { number: mission.revision, inputs: [], steps: mission.steps }, mission, recurring: step })).run.id; }
          catch (error) { if (!(error instanceof InputError)) throw error; note = `No run was started: ${error.message}`; }
        }
        await store.update((data) => {
          const current = data.missions.find((m) => m.id === mission.id); if (!current?.recurrence) return;
          const message = runId ? startedMessage(step) : note;
          delete current.recurrence.claimed;
          current.recurrence.last = { at: now(), scheduledAt: step.scheduledAt, outcome: runId ? 'started' : 'skipped', runId, note: message };
          // Not touched: the revision is what ties the new run to its mission.
          event(current, runId ? 'recurring.started' : 'recurring.skipped', message, runId ? { runId } : null);
        });
        results.push({ missionId: mission.id, runId, scheduledAt: step.scheduledAt, note });
      }
    } finally { recurringBusy = false; }
    return results;
  }
  // Chained missions: each verified run of the first mission starts the one
  // after it once. Like a set time of a recurring mission, the run is written
  // as answered (`handled`) and the start is noted (`claimed`) before anything
  // is started, and the note is removed with the result. A note still there at
  // a later tick is a start that was cut: it is never done again, and the
  // timeline says whether its run is there.
  async function settleChain(missionId) {
    return store.update((data) => {
      const mission = data.missions.find((m) => m.id === missionId), claimed = mission?.chain?.claimed; if (!claimed) return null;
      delete mission.chain.claimed;
      const first = data.missions.find((m) => m.id === mission.chain.afterId);
      const run = data.runs.find((r) => r.missionId === missionId && r.chainedFrom?.runId === claimed.runId);
      const message = run ? startedMessages(first?.title, mission.title).follower : cutMessage(first?.title);
      mission.chain.last = { at: now(), afterRunId: claimed.runId, outcome: run ? 'started' : 'missed', runId: run?.id ?? null, note: message };
      event(mission, run ? 'chain.started' : 'chain.missed', message, { afterMissionId: mission.chain.afterId, afterRunId: claimed.runId, ...(run ? { runId: run.id } : {}) });
      return { missionId, runId: run?.id ?? null, afterRunId: claimed.runId, note: run ? null : message };
    });
  }
  let chainBusy = false, chainAgain = false;
  async function chainTick() {
    await ready; if (disposed) return [];
    // A run that ends while a tick is at work is looked at when that tick is done.
    if (chainBusy) { chainAgain = true; return []; }
    chainBusy = true;
    const results = [];
    try {
      do {
        chainAgain = false;
        const snapshot = await store.read();
        for (const follower of snapshot.missions.filter((m) => m.chain?.afterId)) {
          if (disposed) break;
          if (follower.chain.claimed) { const settled = await settleChain(follower.id); if (settled && !settled.runId) results.push(settled); }
          if (!dueChain(follower.chain, snapshot.runs)) continue;
          const claim = await store.update((data) => {
            const mission = data.missions.find((m) => m.id === follower.id), due = dueChain(mission?.chain, data.runs); if (!due) return null;
            mission.chain.handled = [...(mission.chain.handled ?? []), ...due.ids].slice(-MAX_CHAIN_HANDLED);
            mission.chain.claimed = { runId: due.run.id, at: now() };
            return { mission, due, firstTitle: data.missions.find((m) => m.id === mission.chain.afterId)?.title, loop: chainLoop(data.missions, mission.id, mission.chain.afterId), unfinished: data.runs.find((r) => r.missionId === mission.id && !TERMINAL.includes(r.status))?.status ?? null };
          });
          if (!claim) continue;
          const { mission, due, firstTitle } = claim; let runId = null, reason = null;
          if (claim.loop) reason = 'the chain leads back to this mission, so it was stopped here.';
          else if (claim.unfinished) reason = `the previous run of this mission was not finished (${claim.unfinished === 'tonight' ? 'it waits for the night' : claim.unfinished}).`;
          else {
            try { runId = (await createRun({ workflow: { id: `mission:${mission.id}`, name: mission.title }, version: { number: mission.revision, inputs: [], steps: mission.steps }, mission, chained: { missionId: mission.chain.afterId, runId: due.run.id, title: firstTitle, late: due.late } })).run.id; }
            catch (error) { if (!(error instanceof InputError)) throw error; reason = error.message; }
          }
          const messages = runId ? startedMessages(firstTitle, mission.title, due.ids.length, due.late, due.run?.verifiedLater?.why) : skippedMessages(firstTitle, mission.title, reason, due.late);
          await store.update((data) => {
            const current = data.missions.find((m) => m.id === mission.id), evidence = { afterMissionId: mission.chain.afterId, afterRunId: due.run.id, ...(runId ? { runId } : {}) };
            // Not touched: the revision is what ties the new run to its mission.
            if (current?.chain) { delete current.chain.claimed; current.chain.last = { at: now(), afterRunId: due.run.id, outcome: runId ? 'started' : 'skipped', runId, note: messages.follower }; }
            if (current) event(current, runId ? 'chain.started' : 'chain.skipped', messages.follower, evidence);
            const first = data.missions.find((m) => m.id === mission.chain.afterId);
            if (first) event(first, runId ? 'chain.fired' : 'chain.notFired', messages.first, { followerId: mission.id, afterRunId: due.run.id, ...(runId ? { runId } : {}) });
          });
          results.push({ missionId: mission.id, runId, afterRunId: due.run.id, note: runId ? null : messages.follower });
        }
      } while (chainAgain && !disposed);
    } finally { chainBusy = false; }
    return results;
  }
  // A mission made from an issue is finished by people (a merge, a ticked
  // box) after its run: its checks are read again until they all pass or one
  // fails for good. Only missions whose work has ended, a few at a time.
  // A mission verified after its last run ended without passing evidence (the merge of its pull request, or
  // its checks run again by hand): that run now counts as a verified end, for a chain and for the numbers.
  function markVerifiedLater(data, mission, why) {
    const last = data.runs.findLast((r) => r.missionId === mission.id);
    if (mission.status === 'verified' && last?.status === 'unverified' && last.finishedAt && !last.verifiedLater) { last.verifiedLater = { at: now(), why }; touch(last); }
  }
  async function issueTick() {
    await ready; if (disposed) return 0;
    const data = await store.read(); let changed = 0;
    const waiting = data.missions.filter((m) => m.source?.kind === 'github_issue' && m.status === 'unverified' && !data.runs.some((r) => r.missionId === m.id && !TERMINAL.includes(r.status)));
    for (const mission of waiting.sort((a, b) => String(a.issueCheckedAt ?? '').localeCompare(String(b.issueCheckedAt ?? ''))).slice(0, 5)) {
      const checks = mission.checks.filter((c) => c.kind === 'github_issue'); if (!checks.length) continue;
      const receipt = await verifyChecks(checks, { cwd: mission.cwd, fetchImpl });
      const before = new Map((mission.receipt?.checks ?? []).map((c) => [c.id.replace(/^mission\//, ''), c.status]));
      const moved = receipt.checks.filter((c) => before.get(c.id) !== c.status);
      await store.update((all) => {
        const current = all.missions.find((m) => m.id === mission.id); if (!current || current.status !== 'unverified') return;
        current.issueCheckedAt = now();
        if (!moved.length) return;
        // The other checks of the last receipt (files, endpoints) keep their result.
        const kept = (current.receipt?.checks ?? []).filter((c) => !receipt.checks.some((n) => n.id === c.id.replace(/^mission\//, '')));
        const all_ = [...kept, ...receipt.checks.map((c) => ({ ...c, id: `mission/${c.id}` }))];
        const status = all_.some((c) => c.status === 'failed') ? 'failed' : all_.every((c) => c.status === 'passed') ? 'verified' : 'unverified';
        current.receipt = { ...(current.receipt ?? {}), status, checkedAt: receipt.checkedAt, checks: all_ };
        current.status = status;
        // The run this is about now counts as a verified end for a chain: only the last run, and only one that ended without passing evidence.
        markVerifiedLater(all, current, 'issue');
        event(current, 'issue.checked', status === 'verified' ? 'The issue is closed by a merged pull request: mission verified.' : `Issue checks changed: ${moved.map((c) => `${c.label} (${c.status})`).join(', ').slice(0, 400)}.`);
        touch(current); changed++;
      });
    }
    // A mission verified just now may start the one chained after it: looked at here, and by the timer.
    if (changed) await chainTick().catch((error) => console.error('[missions] chained missions:', error.message));
    return changed;
  }
  // The issue watch: every 15 minutes, each listed repository is asked for its
  // open issues labelled `harness`, with the ETag of the last answer so an
  // unchanged list costs nothing. Each new one becomes a draft, never started.
  let watching = false;
  async function issueWatchTick({ force = false } = {}) {
    await ready; if (disposed || watching) return null;
    // Taken before the first reading: a second tick that comes while the store is slow to answer
    // would otherwise read "never checked" too, and ask GitHub a second time.
    watching = true;
    try {
      const watch = (await store.read()).issueWatch;
      if (!watch?.enabled || !watch.repos?.length) return null;
      if (!force && watch.lastAt && clock().getTime() - Date.parse(watch.lastAt) < EVERY_MS) return null;
      const results = [];
      for (const repo of watch.repos) {
        try {
          const answer = await githubPoll(repo, LIST, { fetchImpl, etag: watch.etags?.[repo] });
          if (!answer.changed) { results.push({ repo, ok: true, created: 0 }); continue; }
          results.push(await store.update((data) => {
            const current = data.issueWatch;
            if (!current?.enabled || !current.repos.includes(repo)) return { repo, ok: true, created: 0 };
            const fresh = newIssues(repo, answer.body, current.handled), room = Math.max(0, 300 - data.missions.length), take = fresh.slice(0, Math.min(PER_POLL, room));
            for (const issue of take) {
              const draft = issueDraft(repo, issue), fields = validateMission(draft.mission);
              const mission = { id: randomUUID(), ...fields, source: draft.source, revision: 1, status: 'draft', sessionIds: [], receipt: null, changes: [], timeline: [], createdAt: now(), updatedAt: now() };
              event(mission, 'created', `Draft made from ${repo}#${issue.number}, labelled ${LABEL}. It was not started.`);
              data.missions.push(mission); current.handled = [...(current.handled ?? []), issueKey(repo, issue)].slice(-MAX_HANDLED);
            }
            // The ETag is kept only when nothing of this answer is left to do:
            // otherwise the next poll would get a 304 and the rest would wait for ever.
            current.etags = { ...(current.etags ?? {}) };
            if (take.length === fresh.length && answer.etag) current.etags[repo] = answer.etag; else delete current.etags[repo];
            return { repo, ok: true, created: take.length, ...(take.length < fresh.length ? { note: room < Math.min(PER_POLL, fresh.length) ? 'The mission limit (300) is reached: the other issues wait.' : `${fresh.length - take.length} more will follow at the next check.` } : {}) };
          }));
        } catch (error) { results.push({ repo, ok: false, created: 0, note: String(error?.message ?? error).slice(0, 200) }); }
      }
      await store.update((data) => { if (data.issueWatch) { data.issueWatch.lastAt = clock().toISOString(); data.issueWatch.results = results; } });
      return results;
    } finally { watching = false; }
  }
  return { ready, state, act, recoverAfterRestart, nightTick, recurringTick, chainTick, waitTick, issueTick, issueWatchTick, async idle() { await Promise.all([...active.values()]); }, dispose() { disposed = true; } };
}
export function apply(ctx, config = {}) {
  const optional = (name) => { try { return ctx.get(name); } catch { return undefined; } };
  const service = createMissionService({ sc: ctx.sessionController, optional, ...config });
  ctx.provide?.('vertexMissions', service);
  for (const [path, methods, handler] of [[STATE_PATH, ['GET'], (request) => service.state({ timeZone: request?.headers?.get?.('x-time-zone') ?? undefined })], [ACT_PATH, ['POST'], (request) => request.json().then((body) => service.act(body))]]) {
    ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: async (request) => {
      try { return Response.json(await handler(request), { headers: { 'cache-control': 'no-store' } }); }
      catch (e) { return Response.json({ error: e.message }, { status: e.status ?? (e instanceof SyntaxError ? 400 : 500), headers: { 'cache-control': 'no-store' } }); }
    } });
  }
  ctx.effect?.(() => () => service.dispose(), 'missions: workflow drivers');
  if (config.issueChecks !== false) {
    const timer = setInterval(() => { service.issueTick().catch((error) => console.error('[missions] issue checks:', error.message)); }, config.issuePollMs ?? 600_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearInterval(timer), 'missions: issue checks');
  }
  if (config.issueWatch !== false) {
    // The timer is shorter than the pace: the tick itself waits 15 minutes
    // since the last check, so a restart does not ask GitHub again at once.
    const timer = setInterval(() => { service.issueWatchTick().catch((error) => console.error('[missions] issue watch:', error.message)); }, config.issueWatchMs ?? 300_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearInterval(timer), 'missions: issue watch');
  }
  if (config.recurring !== false) {
    const timer = setInterval(() => { service.recurringTick().catch((error) => console.error('[missions] recurring missions:', error.message)); }, config.recurringPollMs ?? 30_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearInterval(timer), 'missions: recurring missions');
  }
  if (config.chains !== false) {
    // A verified end is looked at when it happens; the timer is for the ends that came another way (a recovery, a reconciliation).
    const timer = setInterval(() => { service.chainTick().catch((error) => console.error('[missions] chained missions:', error.message)); }, config.chainPollMs ?? 30_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearInterval(timer), 'missions: chained missions');
  }
  if (config.waits !== false) {
    const timer = setInterval(() => { service.waitTick().catch((error) => console.error('[missions] waits for a person:', error.message)); }, config.waitPollMs ?? 30_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearInterval(timer), 'missions: waits for a person');
  }
  if (config.nightQueue !== false) {
    const timer = setInterval(() => { service.nightTick().catch((error) => console.error('[missions] night queue:', error.message)); }, config.nightPollMs ?? 60_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearInterval(timer), 'missions: night queue');
  }
  if ((config.autoRecover ?? process.env.MISSIONS_AUTO_RECOVER) !== '0' && config.autoRecover !== false) {
    const timer = setTimeout(() => { service.recoverAfterRestart().catch((error) => console.error('[missions] recovery:', error.message)); }, config.recoverDelayMs ?? 25_000);
    timer.unref?.();
    ctx.effect?.(() => () => clearTimeout(timer), 'missions: recovery after a restart');
  }
}
