/**
 * project-threads, Host half: Claude-style projects. A project has one
 * project chat, a session in the `coordinator` preset in the project's
 * folder; each piece of work is a thread, its own chat or code session, which
 * the coordinator starts, follows, unblocks and reports back from. The person
 * can open and talk to any thread.
 *
 *   GET  /api/project-threads/project?projectId=   the project chat id (null until made), threads, counts
 *   GET  /api/project-threads/summary              per project: chat id and counts (sidebar, project lists)
 *   GET  /api/project-threads/tree                 every project chat with the threads it started (the sidebars' hierarchy)
 *   GET  /api/project-threads/of?sessionId=        what a session is to a project (coordinator, thread, nothing)
 *   POST /api/project-threads/act {action, ...}
 *     coordinator.ensure {projectId}               -> {sessionId}: makes the project chat when there is none
 *     coordinator.restart {projectId}              -> {sessionId}: a fresh project chat, the threads kept
 *     thread.new {projectId, kind, prompt, title?, repo?}  -> {sessionId}: a thread the person starts
 *     thread.resolve {sessionId, resolved}          done / open again
 *     thread.pr.remove {sessionId, repo, number}    takes a pull request off the thread (not added back)
 *     message.react {sessionId, key, emoji}         the person's emoji under a coordinator message (toggle)
 *     message.reply {sessionId, key, quote, text}   the person answers one coordinator message (quoted to it)
 *     thread.message {sessionId, text}              the person writes to a thread (steers a running turn)
 *     thread.rename {sessionId, title} | thread.pin {sessionId, pinned} | thread.remind {sessionId, at|null}
 *     thread.delete {sessionId}                     archives its session; it leaves the lists
 *     thread.detach {sessionId}                     takes it out of the project; it stays a code session of its own
 *     schedule.create {projectId, name, prompt, schedule} | schedule.update|pause|resume|run|delete {projectId, id, ...}
 *   GET  /api/project-threads/scheduled?projectId= the project's scheduled tasks (Automations with its projectId)
 *   GET  /api/project-threads/thread?sessionId=    one thread: its row, steps and conversation (the panel)
 *   GET  /api/project-threads/links?sessionId=     per turn of a project chat, the threads it touched (links under replies)
 *   GET  /api/project-threads/reactions?sessionId= the coordinator's emoji under the person's messages
 *
 * Project settings (projectSettings service, when installed): a paused project
 * starts nothing; coordinatorModel goes on a new project chat, threadModel and
 * threadEffort on each new thread; the person's own default model is kept.
 *
 * The coordinator's tools (only in a project chat): start_thread,
 * message_thread, read_thread, list_threads, resolve_thread, stop_thread, react,
 * schedule_task, list_scheduled_tasks, change_scheduled_task.
 * A thread's tools: update_progress (its step list, shown as 3/5 and a checklist) and
 * message_coordinator. When a thread ends a turn, stops on an
 * error, waits on the person or writes to its coordinator, the project chat is
 * woken with a [Thread report] notice (debounced, at most REPORTS_PER_HOUR an
 * hour per project).
 *
 * Which project a session belongs to is project-memory's answer
 * (its thread record, then projectKnowledge.projectOfSession: link, folder;
 * never its repository alone); this
 * bundle keeps only what project-memory does not: the project chat of each
 * project and the thread records (who started it, its brief, status, PRs,
 * done). State: $DSH_HOME/project-threads/state.json.
 */
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createStore, InputError } from '@local/vertex-kit/store';
import { redact } from '@local/vertex-kit/redact';
import { inspectSession } from '@local/vertex-kit/session-inspect';
import {
  COORDINATOR_PRESET, REPORT_SOURCE, REPORTS_PER_HOUR, briefText, clip, countStates, eventText, lastSpeaker, oneLine,
  conversationOf, turnLinks, REACTIONS, lastPersonKey, parseProgress, presetOf, progressSummary, pullRequestsIn, reportText, sortThreads, threadView, titleOf,
} from './model.js';

export * from './model.js';
export const inject = ['connection'];
export const BASE = '/api/project-threads';
/** How long reports wait for others before the project chat is woken with them all. */
export const REPORT_DEBOUNCE_MS = 2500;
const REPO = /^[\w.-]+\/[\w.-]+$/;

const json = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'}});

export function apply(ctx, config = {}) {
  const store = createStore(config.statePath || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'project-threads', 'state.json'),
    () => ({version: 1, projects: {}, threads: {}}));
  const optional = (name) => { try { return ctx.get(name); } catch { return undefined; } };
  const sc = () => optional('sessionController');
  const knowledge = () => optional('projectKnowledge');
  const debounceMs = config.debounceMs ?? REPORT_DEBOUNCE_MS;

  // What the process knows without reading the file: the project chats, and
  // what each session waits on now (approvals and questions, from the hooks).
  let cache = null;
  const load = async () => (cache ??= await store.read());
  const change = async (fn) => { const result = await store.change(async (data) => { const r = await fn(data); cache = data; return r; }); return result; };
  const waiting = new Map(); // sessionId -> Map(id -> {kind, tool, reason, question})

  const coordinatorOf = async (sessionId) => {
    const data = await load();
    for (const [projectId, p] of Object.entries(data.projects)) if (p.coordinatorId === sessionId || p.previousCoordinatorIds?.includes(sessionId)) return projectId;
    return null;
  };
  /**
   * A record that makes its session the project's: a thread started from the project (by the person
   * from its Threads panel, by the project chat, by a scheduled task). A record kept only for a
   * session the project took in by itself (adopted) is not: that session is the project's while
   * project-memory says so (a link or the project's folder), never because its repository matches.
   * Records written before `adopted` was kept are told apart by what only a start writes.
   */
  const held = (record) => record && !record.detachedAt && !(record.adopted || (record.adopted === undefined && !record.origin && record.startedBy === 'person' && !record.repo && !record.brief && !record.scheduledTask)) ? record : null;
  /** The project a session works for: its thread record, else project-memory (link, folder); null when none or taken out. */
  const membership = new Map();
  async function projectOf(sessionId, cwd) {
    const data = await load();
    if (data.threads[sessionId]?.detachedAt) return null;
    if (held(data.threads[sessionId])) return data.threads[sessionId].projectId;
    const key = `${sessionId}\0${cwd ?? ''}`;
    const hit = membership.get(key);
    // A link made or removed since is seen within a minute (and at once after a change here).
    if (hit && Date.now() - hit.at < 60_000) return hit.id;
    let id = null;
    try { id = await knowledge()?.projectOfSession?.(sessionId, cwd) ?? null; } catch { id = null; }
    membership.delete(key);
    if (membership.size > 2000) membership.delete(membership.keys().next().value);
    membership.set(key, {id, at: Date.now()});
    return id;
  }
  async function projectInfo(projectId) {
    let state;
    try { state = await knowledge()?.state?.(projectId); } catch { state = null; }
    if (!state?.project) throw new InputError('Project not found.', 404);
    return state.project;
  }
  async function workspaceOf(project) {
    const registry = optional('workspaceRegistry');
    if (!registry) throw new InputError('Workspaces are not available in this build.', 503);
    const found = (registry.list?.() ?? []).find((w) => w.path === project.root);
    return found ?? await registry.create(project.root, project.name);
  }
  const rowsOf = async (signal) => (await sc()?.list({}, signal ?? AbortSignal.timeout(15_000)))?.items ?? [];

  // ------------------------------------------------------------ project chat

  const ensuring = new Map();
  function ensureCoordinator(projectId) {
    if (!ensuring.has(projectId)) {
      ensuring.set(projectId, (async () => {
        const data = await load();
        const known = data.projects[projectId]?.coordinatorId;
        if (known) {
          const resolved = await sc()?.resolveAgent(known).catch(() => null);
          if (resolved?.agent && !resolved.error) return known;
        }
        const project = await projectInfo(projectId);
        const workspace = await workspaceOf(project);
        const sessionId = randomUUID();
        // Recorded first: the agent made next is known as a coordinator when it appears.
        await change((d) => { d.projects[projectId] = {...(d.projects[projectId] ?? {}), coordinatorId: sessionId, createdAt: new Date().toISOString()}; });
        await sc().create({sessionId, workspaceId: workspace.id, agentPreset: COORDINATOR_PRESET});
        await applyModel(sessionId, (await settingsOf(projectId)).coordinatorModel, null);
        await sc().rename({sessionId, title: clip(`${project.name}: project chat`, 120)}).catch(() => {});
        return sessionId;
      })().finally(() => ensuring.delete(projectId)));
    }
    return ensuring.get(projectId);
  }

  // ------------------------------------------------------------ threads

  /**
   * Puts a new coordinator or thread on the project's model (and effort), when
   * its settings name one; null means the default, so nothing is selected.
   * selectModel also saves the pick as the model the person's new chats start
   * with: their own default is put back afterwards, one selection at a time.
   */
  let modelTurn = Promise.resolve();
  function applyModel(sessionId, route, effort) {
    const wanted = route && typeof route.provider === 'string' && route.provider && typeof route.model === 'string' && route.model ? route : null;
    if (!wanted) return Promise.resolve(false);
    const turn = modelTurn.then(async () => {
      const defaults = optional('agentDefaultModel');
      let own = null; try { own = defaults?.currentSelection?.() ?? null; } catch { /* none */ }
      const select = (withEffort) => sc().selectModel({sessionId, provider: wanted.provider, model: wanted.model, ...(withEffort ? {reasoningEffort: effort} : {})});
      try {
        const withEffort = typeof effort === 'string' && effort !== '';
        try { await select(withEffort); }
        catch (error) {
          // An effort the model does not offer: the model alone, on its own default effort.
          if (!withEffort || !/does not support reasoning effort/i.test(String(error?.message ?? error))) throw error;
          console.error(`[project-threads] ${sessionId}: ${wanted.model} does not offer the effort "${effort}", its default is used.`);
          await select(false);
        }
        return true;
      } catch (error) {
        console.error(`[project-threads] ${sessionId} stays on the default model, ${wanted.provider}/${wanted.model} could not be selected: ${error?.message ?? error}`);
        return false;
      } finally {
        if (own && typeof defaults?.saveSelection === 'function') { try { await defaults.saveSelection(own); } catch (error) { console.error(`[project-threads] the model new chats start with could not be put back: ${error?.message ?? error}`); } }
      }
    });
    modelTurn = turn.catch(() => {});
    return turn;
  }
  /** The project's settings (project-settings bundle), when it is installed: paused, repositories, models. */
  const settingsOf = async (projectId) => { try { return (await optional('projectSettings')?.get?.(projectId)) ?? {}; } catch { return {}; } };
  /** The project's computer setting: off keeps threads off the person's computers. */
  const computerAllowed = (settings) => settings?.computer?.on !== false;
  /** Where the threads of a project can run (environments' hosts), with the project's own folders on each computer. */
  async function hostsOf(projectId) {
    const environments = optional('vertexEnvironments');
    const settings = await settingsOf(projectId);
    let hosts = [];
    try { hosts = (await environments?.hosts?.()) ?? []; } catch { hosts = []; }
    if (!hosts.length) hosts = [{id: 'cloud', kind: 'cloud', name: 'Cloud', online: true}];
    const folders = Array.isArray(settings.computer?.folders) ? settings.computer.folders : [];
    return hosts.map((h) => h.kind !== 'device' ? h : {...h, allowed: computerAllowed(settings), projectFolders: folders.filter((f) => f.deviceId === h.id).map((f) => f.path)});
  }
  /** A computer of the hosts by id, exact name, or part of its name (as environments' prepareHost reads it). */
  const deviceIn = (hosts, wanted) => {
    const lower = String(wanted).toLowerCase(), devices = hosts.filter((h) => h.kind === 'device');
    return devices.find((h) => h.id === wanted) ?? devices.find((h) => String(h.name).toLowerCase() === lower) ?? devices.find((h) => String(h.name).toLowerCase().includes(lower)) ?? null;
  };
  /** The folder a thread on a computer works in when the coordinator names none: the project's first folder on it. */
  async function defaultFolder(projectId, host) {
    return deviceIn(await hostsOf(projectId), host)?.projectFolders?.[0] ?? null;
  }
  async function startThread({projectId, kind, prompt, title, repo, startedBy, brief, host, folder}) {
    if (kind !== 'chat' && kind !== 'code') throw new InputError('kind must be chat or code.');
    const project = await projectInfo(projectId);
    const settings = await settingsOf(projectId);
    if (settings.paused) throw new InputError('This project is paused: resume it in its settings to start threads.', 409);
    const repository = kind === 'code' ? (repo || project.repo || (Array.isArray(settings.repos) ? settings.repos.find((r) => REPO.test(r)) : null) || null) : null;
    if (repository && !REPO.test(repository)) throw new InputError('repo must be owner/name.');
    const sessionId = randomUUID();
    let workspaceId = null, place = null, bindPlace = null;
    const environments = optional('vertexEnvironments');
    const wanted = typeof host === 'string' && host.trim() ? host.trim() : 'cloud';
    if (!/^cloud$/i.test(wanted)) {
      if (!environments?.prepareHost) throw new InputError('Threads run in the cloud only here: the environments bundle is not installed.');
      if (!/^sandbox$/i.test(wanted) && !computerAllowed(settings)) throw new InputError('This project keeps threads off your computers (project settings, Your computer: Off). Start it in the cloud.', 409);
      const root = folder || (!/^sandbox$/i.test(wanted) && !repository ? await defaultFolder(projectId, wanted) : null);
      const prepared = await environments.prepareHost({sessionId, host: wanted, repo: repository, root, title: title || null});
      workspaceId = prepared.workspaceId; place = prepared.host; bindPlace = prepared.bind;
    } else if (repository && environments?.startGit) {
      // A code thread on the project's repository works in its own clone and branch, made at its first message.
      workspaceId = (await environments.startGit({sessionId, repo: repository}))?.workspaceId ?? null;
    }
    if (!workspaceId) workspaceId = (await workspaceOf(project)).id;
    const now = new Date().toISOString();
    const name = clip(String(title ?? '').trim() || oneLine(prompt, 80) || 'New thread', 120);
    await change((d) => {
      d.threads[sessionId] = {projectId, kind, title: name, startedBy, origin: 'project', createdAt: now, updatedAt: now, ...(repository ? {repo: repository} : {}), ...(brief ? {brief: clip(brief, 4000)} : {})};
    });
    if (bindPlace) await bindPlace(sessionId);
    await sc().create({sessionId, workspaceId, ...(kind === 'chat' ? {agentPreset: 'chat'} : {})});
    await applyModel(sessionId, settings.threadModel, settings.threadEffort);
    if (title) await sc().rename({sessionId, title: name}).catch(() => {});
    await sc().prompt({requestId: randomUUID(), sessionId, mode: 'queue', content: [{type: 'text', text: prompt}]}, AbortSignal.timeout(30_000));
    return {sessionId, title: name, kind, ...(repository ? {repo: repository} : {}), host: place ?? {kind: 'cloud', name: 'Cloud'}};
  }

  /** Move a thread to another host, keeping its conversation: to 'cloud', or to a computer (id or name) and a folder. */
  async function moveThread(sessionId, to, folder) {
    const environments = optional('vertexEnvironments');
    if (!environments?.move) throw new InputError('Moving threads needs the environments bundle.');
    const record = (await load()).threads[sessionId];
    const settings = record ? await settingsOf(record.projectId) : {};
    const wanted = typeof to === 'string' ? to.trim() : '';
    if (!wanted) throw new InputError("to must be 'cloud' or a computer.");
    if (/^sandbox$/i.test(wanted)) throw new InputError('A thread cannot move into a sandbox: start a new thread with host "sandbox" and brief it to continue.');
    let target = 'cloud';
    if (!/^cloud$/i.test(wanted)) {
      if (!computerAllowed(settings)) throw new InputError('This project keeps threads off your computers (project settings, Your computer: Off).', 409);
      const device = deviceIn(await hostsOf(record?.projectId), wanted);
      if (!device) throw new InputError(`No computer "${wanted}". list_hosts gives the hosts.`);
      let root = typeof folder === 'string' && folder.trim() ? folder.trim() : null;
      if (root?.startsWith('~/') && device.home) root = `${device.home}/${root.slice(2)}`;
      target = {deviceId: device.id, ...(root ? {root} : {})};
    }
    const where = target === 'cloud' ? 'the cloud' : (await hostsOf(record?.projectId)).find((h) => h.id === target.deviceId)?.name ?? 'the computer';
    let answer;
    try { answer = await environments.move({sessionId, to: target}); } catch (error) {
      // Say what failed: the environments service's refusals and step errors are written for people.
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 400;
      throw new InputError(`Moving the thread to ${where} failed: ${clip(String(error?.message ?? error), 600)}`, status);
    }
    if (answer?.move) return {moving: true, step: answer.move.step, note: 'The move is under way (a big folder takes minutes). read_thread shows where it runs once it is done.'};
    if (record) await change((d) => { if (d.threads[sessionId]) d.threads[sessionId].updatedAt = new Date().toISOString(); });
    return {moved: true, host: await placeOf(sessionId), cwd: answer?.cwd ?? null};
  }
  /** The thread's last move, for read_thread: `{move: {state: running | done | failed, step, error?}}`, or nothing. */
  async function moveOf(sessionId) {
    let m = null;
    try { m = (await optional('vertexEnvironments')?.moveState?.(sessionId)) ?? null; } catch { m = null; }
    if (!m) return {};
    return {move: {state: m.state, step: m.step, ...(m.error ? {error: clip(String(m.error), 600)} : {}), ...(m.finishedAt ? {finishedAt: m.finishedAt} : {startedAt: m.startedAt})}};
  }
  /** Where a thread runs now. */
  async function placeOf(sessionId) {
    let place;
    try { place = (await optional('vertexEnvironments')?.placeOf?.(sessionId)) ?? {kind: 'cloud', name: 'Cloud'}; } catch { place = {kind: 'cloud', name: 'Cloud'}; }
    const move = await moveChip(sessionId);
    return move ? {...place, move} : place;
  }
  /** A move under way, or one that failed in the last half hour, for the host chip: `{state, step?, error?}`. */
  async function moveChip(sessionId) {
    let m = null;
    try { m = (await optional('vertexEnvironments')?.moveState?.(sessionId)) ?? null; } catch { return null; }
    if (m?.state === 'running') return {state: 'running', step: m.step};
    if (m?.state === 'failed' && Date.now() - Date.parse(m.finishedAt ?? 0) < 30 * 60_000) return {state: 'failed', error: clip(String(m.error ?? 'The move failed.'), 600), finishedAt: m.finishedAt};
    return null;
  }

  /** How many artifacts each chat of a project made (artifacts/: the chips of a thread). */
  async function artifactCounts(projectId) {
    const counts = new Map();
    try {
      for (const f of await knowledge()?.files?.(projectId) ?? []) {
        if (f.kind !== 'knowledge' && f.sessionId) counts.set(f.sessionId, (counts.get(f.sessionId) ?? 0) + 1);
      }
    } catch { /* no project files: no chips */ }
    return counts;
  }

  /** The threads of a project as the lists show them (the project chat and sub-agents left out). */
  async function threadsOf(projectId, signal) {
    const data = await load();
    const coordinatorId = data.projects[projectId]?.coordinatorId ?? null;
    const made = await artifactCounts(projectId);
    const out = [];
    const seen = new Set();
    for (const row of (await rowsOf(signal)).slice(0, 1000)) {
      if (row.sessionId === coordinatorId || row.parentSessionId || row.origin === 'subagent') continue;
      const record = data.threads[row.sessionId];
      if (record?.deletedAt) continue;
      if (record?.detachedAt || (held(record) ? record.projectId !== projectId : (row.blank || await projectOf(row.sessionId, row.cwd) !== projectId))) continue;
      if (presetOf(row) === COORDINATOR_PRESET) continue;
      seen.add(row.sessionId);
      out.push(threadView({sessionId: row.sessionId, record: made.has(row.sessionId) ? {...record, artifacts: made.get(row.sessionId)} : record, row, waiting: [...(waiting.get(row.sessionId)?.values() ?? [])], coordinatorId, host: await placeOf(row.sessionId)}));
    }
    return sortThreads(out);
  }

  async function resolveThread(sessionId, resolved) {
    return change((d) => {
      const record = d.threads[sessionId] ?? null;
      if (!record) throw new InputError('Not a thread of a project yet: open it from the project first.', 404);
      if (resolved) record.resolvedAt = new Date().toISOString(); else delete record.resolvedAt;
      record.updatedAt = new Date().toISOString();
      return {sessionId, resolved: Boolean(resolved)};
    });
  }
  /** Adopt a session that belongs to a project by its folder or repository, so it can be resolved and reported. */
  async function adopt(sessionId, cwd, row) {
    const data = await load();
    const projectId = await projectOf(sessionId, cwd);
    if (held(data.threads[sessionId])) return data.threads[sessionId];
    if (!projectId || data.projects[projectId]?.coordinatorId === sessionId) return null;
    const now = new Date().toISOString();
    // Kept for its menu state (resolved, pinned): it stays the project's only while project-memory says so.
    return change((d) => {
      const record = d.threads[sessionId] ??= {projectId, kind: presetOf(row) === 'chat' ? 'chat' : 'code', title: titleOf(row) || 'Thread', startedBy: 'person', createdAt: now, updatedAt: now};
      record.projectId = projectId; record.adopted = true;
      return record;
    });
  }

  // ------------------------------------------------------------ reports to the project chat

  const queues = new Map(); // projectId -> {reports, timer}
  function report(projectId, item) {
    let q = queues.get(projectId);
    if (!q) queues.set(projectId, q = {reports: [], timer: null});
    // One report per thread and kind: the newest wins.
    q.reports = q.reports.filter((r) => !(r.thread.id === item.thread.id && r.kind === item.kind));
    q.reports.push(item);
    clearTimeout(q.timer);
    q.timer = setTimeout(() => { flush(projectId).catch((e) => console.warn('[project-threads] report:', e?.message ?? e)); }, debounceMs);
    q.timer.unref?.();
  }
  async function flush(projectId) {
    const q = queues.get(projectId);
    queues.delete(projectId);
    if (!q?.reports.length) return;
    const data = await load();
    const coordinatorId = data.projects[projectId]?.coordinatorId;
    if (!coordinatorId) return;
    const hour = Date.now() - 3600_000;
    const recent = (data.projects[projectId].reports ?? []).filter((t) => t > hour);
    if (recent.length >= REPORTS_PER_HOUR) {
      if (!data.projects[projectId].pausedAt || data.projects[projectId].pausedAt < hour) {
        await change((d) => { d.projects[projectId].pausedAt = Date.now(); });
        console.warn(`[project-threads] ${projectId}: ${REPORTS_PER_HOUR} reports in an hour, the next ones wait`);
      }
      return;
    }
    await change((d) => { d.projects[projectId].reports = [...recent, Date.now()]; });
    const resolved = await sc()?.resolveAgent(coordinatorId).catch(() => null);
    const agent = resolved?.agent;
    if (!agent?.followup) return;
    const summary = q.reports.length === 1 ? `${q.reports[0].thread.title}: ${q.reports[0].kind === 'blocked' ? 'waiting on you' : q.reports[0].kind === 'message' ? 'message' : q.reports[0].kind === 'failed' ? 'stopped' : 'reported'}` : `${q.reports.length} thread reports`;
    agent.followup({id: randomUUID(), role: 'user', content: [{type: 'text', text: reportText(q.reports)}], source: {kind: REPORT_SOURCE, form: 'notice', summary: clip(summary, 120)}});
  }
  async function threadFor(sessionId) {
    const data = await load();
    const record = data.threads[sessionId];
    const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
    return {id: sessionId, title: clip(titleOf(row) || record?.title || 'Thread', 120), kind: record?.kind ?? (presetOf(row) === 'chat' ? 'chat' : 'code'), record, row};
  }

  // A turn of a project's session ended: keep its status line and pull requests, and tell the project chat.
  ctx.on?.('session/event', (session, event) => {
    if (event?.type !== 'turn/end') return;
    // dsh passes the Session: its id, and its header (cwd, parentSession).
    const sessionId = session?.id ?? session?.header?.id;
    const header = session?.header ?? {};
    if (!sessionId || header.parentSession) return;
    (async () => {
      if (await coordinatorOf(sessionId)) return;
      const projectId = await projectOf(sessionId, header.cwd);
      if (!projectId) return;
      const reason = event.data?.reason?.kind ?? 'completed';
      let events = [];
      try { events = (await inspectSession(ctx, sessionId, AbortSignal.timeout(10_000))).events ?? []; } catch { /* reported without its answer */ }
      const answer = eventText(events.findLast((e) => e.type === 'assistant/message' && eventText(e)));
      const prs = pullRequestsIn(events.filter((e) => e.type === 'assistant/message' || e.type === 'tool/result' || e.type === 'tool/end').map((e) => JSON.stringify(e.data ?? '')).join('\n'));
      const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
      await adopt(sessionId, header.cwd, row);
      await change((d) => {
        const record = d.threads[sessionId];
        if (!record) return;
        record.lastEnd = reason;
        record.updatedAt = new Date().toISOString();
        if (answer) record.status = oneLine(answer, 140);
        if (reason !== 'completed' && event.data?.reason?.error?.message) record.error = clip(redact(String(event.data.reason.error.message)), 400); else delete record.error;
        const hidden = new Set(record.hiddenPulls ?? []);
        const kept = prs.filter((p) => !hidden.has(`${p.repo}#${p.number}`.toLowerCase()));
        if (kept.length) record.pullRequests = [...new Map([...(record.pullRequests ?? []), ...kept].map((p) => [`${p.repo}#${p.number}`, p])).values()].slice(-5);
      });
      if (reason === 'aborted' || reason === 'interrupted') return;
      const thread = await threadFor(sessionId);
      if (thread.record?.resolvedAt || thread.record?.deletedAt) return;
      report(projectId, reason === 'completed'
        ? {kind: 'turn', thread, answer, by: lastSpeaker(events)}
        : {kind: 'failed', thread, error: event.data?.reason?.error?.message ?? reason});
    })().catch((e) => console.warn('[project-threads] turn end:', e?.stack ?? e));
  });

  // What a session waits on now; a thread that starts waiting is reported.
  const observe = (kind, request, next) => {
    const sessionId = request.agent?.session?.id;
    if (!sessionId || request.agent?.session?.header?.parentSession) return next();
    const id = request.callId || randomUUID();
    const item = kind === 'approval'
      ? {kind, tool: request.toolName ?? '', reason: request.reason ?? ''}
      : {kind, question: (request.questions ?? []).map((q) => q?.question).filter(Boolean).join(' / ')};
    if (!waiting.has(sessionId)) waiting.set(sessionId, new Map());
    waiting.get(sessionId).set(id, item);
    const remove = () => { waiting.get(sessionId)?.delete(id); if (!waiting.get(sessionId)?.size) waiting.delete(sessionId); };
    request.signal?.addEventListener?.('abort', remove, {once: true});
    (async () => {
      if (await coordinatorOf(sessionId)) return;
      const projectId = await projectOf(sessionId, request.agent?.session?.header?.cwd);
      if (!projectId) return;
      const thread = await threadFor(sessionId);
      report(projectId, {kind: 'blocked', thread, waiting: [...(waiting.get(sessionId)?.values() ?? [item])]});
    })().catch(() => {});
    return Promise.resolve().then(next).finally(remove);
  };
  ctx.on?.('approval/request', (request, next) => observe('approval', request, next));
  ctx.on?.('user-questions/request', (request, next) => observe('question', request, next));

  // ------------------------------------------------------------ the thread menu: rename, pin, remind, delete

  const ownRecord = async (sessionId) => {
    const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
    if (row && await coordinatorOf(sessionId)) throw new InputError('The project chat is not a thread.');
    const record = row ? await adopt(sessionId, row.cwd, row) : (await load()).threads[sessionId];
    if (!record || record.deletedAt) throw new InputError('Not a thread of a project.', 404);
    return record;
  };
  async function renameThread(sessionId, title) {
    await ownRecord(sessionId);
    const name = clip(title, 120);
    await sc()?.rename({sessionId, title: name}).catch(() => {});
    await change((d) => { d.threads[sessionId].title = name; d.threads[sessionId].updatedAt = new Date().toISOString(); });
    return {sessionId, title: name};
  }
  async function pinThread(sessionId, pinned) {
    await ownRecord(sessionId);
    await change((d) => { if (pinned) d.threads[sessionId].pinnedAt = new Date().toISOString(); else delete d.threads[sessionId].pinnedAt; });
    return {sessionId, pinned: Boolean(pinned)};
  }
  async function remindThread(sessionId, at) {
    await ownRecord(sessionId);
    const when = at === null ? null : Date.parse(at);
    if (when !== null && (!Number.isFinite(when) || when < Date.now() - 60_000 || when > Date.now() + 366 * 86_400_000)) throw new InputError('at must be a time within the next year, or null.');
    await change((d) => { if (when === null) delete d.threads[sessionId].remindAt; else d.threads[sessionId].remindAt = new Date(when).toISOString(); });
    return {sessionId, remindAt: when === null ? null : new Date(when).toISOString()};
  }
  async function deleteThread(sessionId) {
    await ownRecord(sessionId);
    // Its session is archived (its work stopped first), as the sidebar's archive: it leaves every list.
    try { await optional('workspaceRegistry')?.archiveSession?.(sessionId, {stopActivity: true}); } catch (e) { if (!/not.?found|unknown/i.test(String(e?.message))) throw e; }
    await change((d) => { d.threads[sessionId].deletedAt = new Date().toISOString(); delete d.threads[sessionId].remindAt; });
    return {sessionId, deleted: true};
  }
  /**
   * A deleted project (project-memory, project.remove): its scheduled tasks go and its records are
   * dropped. Returns its project chats (to archive: they cannot work without the project) and its
   * threads (archived only if the person asked for its chats to go).
   */
  async function forgetProject(projectId) {
    const data = await load();
    const p = data.projects[projectId] ?? {};
    const coordinatorIds = [p.coordinatorId, ...(p.previousCoordinatorIds ?? [])].filter(Boolean);
    const threadIds = Object.entries(data.threads).filter(([, r]) => r.projectId === projectId && !r.deletedAt).map(([id]) => id);
    try {
      const a = optional('vertexAutomations');
      for (const t of (await a?.tasks?.()) ?? []) if (t.projectId === projectId) await a.act({action: 'delete', id: t.id});
    } catch (error) { console.error('[project-threads] scheduled tasks of a deleted project not removed', error?.message ?? String(error)); }
    await change((d) => {
      delete d.projects[projectId];
      for (const id of threadIds) { delete d.threads[id]; waiting.delete(id); }
    });
    for (const id of coordinatorIds) { for (const dispose of scoped.get(id) ?? []) { try { dispose(); } catch { /* gone */ } } scoped.delete(id); }
    return {coordinatorIds, threadIds};
  }
  /**
   * Take a session out of its project (the thread menu's Remove from project): its link goes and it
   * is never the project's again by its folder; its session stays, as a code session of its own.
   */
  async function detachThread(sessionId) {
    if (await coordinatorOf(sessionId)) throw new InputError('The project chat cannot leave its project.');
    const data = await load();
    const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
    const projectId = held(data.threads[sessionId])?.projectId ?? (row ? await projectOf(sessionId, row.cwd) : null);
    if (!projectId) throw new InputError('Not a thread of a project.', 404);
    try { await knowledge()?.act?.({action: 'session.unlink', sessionId}); } catch (e) { console.warn('[project-threads] unlink:', e?.message ?? e); }
    const now = new Date().toISOString();
    await change((d) => {
      const record = d.threads[sessionId] ??= {projectId, kind: row && presetOf(row) === 'chat' ? 'chat' : 'code', title: (row && titleOf(row)) || 'Thread', startedBy: 'person', createdAt: now};
      record.detachedAt = now; record.updatedAt = now; delete record.remindAt; delete record.pinnedAt;
    });
    for (const key of [...membership.keys()]) if (key.startsWith(sessionId + '\0')) membership.delete(key);
    waiting.delete(sessionId);
    return {sessionId, detached: true, projectId};
  }
  ctx.provide?.('projectThreads', {
    forget: forgetProject,
    // project-memory: a thread started from the project is the project's wherever it runs (a clone
    // of its repository, a sandbox, a computer); a session taken out of it (false) is no project's.
    projectOfSession: async (sessionId) => {
      const record = (await load()).threads[sessionId];
      if (record?.detachedAt) return false;
      return held(record)?.projectId ?? null;
    },
  });
  // A reminder that falls due tells the project chat, which tells the person where the thread stands.
  const reminders = setInterval(() => {
    (async () => {
      const data = await load();
      const now = Date.now();
      for (const [sessionId, record] of Object.entries(data.threads)) {
        if (!record.remindAt || Date.parse(record.remindAt) > now || record.deletedAt || !data.projects[record.projectId]?.coordinatorId) continue;
        await change((d) => { delete d.threads[sessionId].remindAt; });
        report(record.projectId, {kind: 'reminder', thread: await threadFor(sessionId)});
      }
    })().catch((e) => console.warn('[project-threads] reminders:', e?.message ?? e));
  }, config.reminderMs ?? 30_000);
  reminders.unref?.();

  // ------------------------------------------------------------ scheduled tasks of a project (Automations)

  const automations = () => {
    const a = optional('vertexAutomations');
    if (!a) throw new InputError('Scheduled tasks need the Automations bundle.', 503);
    // Automations' own refusals (a bad schedule, already running) reach the person as they are.
    return {tasks: a.tasks, act: (body) => Promise.resolve(a.act(body)).catch((e) => { throw e?.constructor?.name === 'BadRequest' ? new InputError(String(e.message), 400) : e; })};
  };
  /** A task as the project shows it: never its secret or hook. */
  const taskView = (t) => ({id: t.id, name: t.name, prompt: t.prompt, schedule: t.schedule ?? null, label: t.label ?? '', status: t.status, running: Boolean(t.running), nextRunAt: t.nextRunAt ?? null,
    runs: (t.runs ?? []).slice(0, 5).map((r) => ({id: r.id, sessionId: r.sessionId ?? null, status: r.status, startedAt: r.startedAt ?? null}))});
  async function scheduledOf(projectId) {
    return (await automations().tasks()).filter((t) => t.projectId === projectId).map(taskView);
  }
  async function ownTask(projectId, id) {
    const task = (await automations().tasks()).find((t) => t.id === id);
    if (!task || task.projectId !== projectId) throw new InputError('No such scheduled task in this project.', 404);
    return task;
  }
  async function scheduleAct(projectId, action, input) {
    const project = await projectInfo(projectId);
    if ((action === 'create' || action === 'run' || action === 'resume') && (await settingsOf(projectId)).paused) throw new InputError('This project is paused: resume it in its settings first.', 409);
    if (action === 'create') {
      const workspace = await workspaceOf(project);
      const r = await automations().act({action: 'create', task: {name: input.name, prompt: input.prompt, schedule: input.schedule, workspaceId: workspace.id, projectId}});
      return {task: taskView(r.task)};
    }
    await ownTask(projectId, input.id);
    if (action === 'update') {
      const fields = {};
      for (const k of ['name', 'prompt', 'schedule']) if (input[k] !== undefined) fields[k] = input[k];
      return {task: taskView((await automations().act({action: 'update', id: input.id, task: fields})).task)};
    }
    if (!['pause', 'resume', 'run', 'delete'].includes(action)) throw new InputError('Unknown scheduled task action.');
    const r = await automations().act({action, id: input.id});
    if (r.task) {
      // A run is a thread of the project: it reports to the project chat like any other.
      if (action === 'run' && r.run?.sessionId) await markScheduled(r.run.sessionId, projectId, r.task.name);
      return {task: taskView(r.task)};
    }
    return r;
  }
  async function markScheduled(sessionId, projectId, name) {
    const now = new Date().toISOString();
    await change((d) => { const rec = d.threads[sessionId] ??= {projectId, kind: 'code', title: clip(name, 120), startedBy: 'schedule', origin: 'project', createdAt: now, updatedAt: now}; rec.scheduledTask = clip(name, 120); delete rec.adopted; delete rec.detachedAt; });
  }

  // ------------------------------------------------------------ tools

  const output = {schema: {type: 'object', additionalProperties: true}, render: (_a, value) => [{type: 'text', text: JSON.stringify(value)}]};
  const threadArg = {type: 'string', required: true, description: 'The thread id (from start_thread or list_threads).'};
  const ownThread = async (projectId, id) => {
    const data = await load();
    const record = data.threads[id];
    if (held(record)?.projectId === projectId) return record;
    const row = (await rowsOf()).find((r) => r.sessionId === id);
    if (row && await projectOf(id, row.cwd) === projectId && id !== data.projects[projectId]?.coordinatorId) return adopt(id, row.cwd, row);
    throw new InputError(`No thread ${id} in this project. list_threads gives the ids.`);
  };
  function coordinatorTools(projectId) {
    return [
      {
        name: 'start_thread',
        description: 'Start a thread: a new session of this project that works on one piece of work, with a brief from you. kind "code" for work on a repository, files or commands (it gets the project repository unless repo names another); kind "chat" for research, writing or questions that need no code. Returns its id at once; the thread reports back to you when it ends a turn, is blocked or writes to you.',
        parameters: {
          title: {type: 'string', required: true, description: 'Three to six words naming the goal, in sentence case, like "Fix Safari export button".'},
          brief: {type: 'string', required: true, description: 'A self-contained brief: the goal, what the thread needs to know (it sees nothing of this chat), what done means, and the rules that apply.'},
          kind: {type: 'string', enum: ['code', 'chat'], required: true},
          repo: {type: 'string', description: 'code only: owner/name of the repository, when not the project one.'},
          host: {type: 'string', description: 'Where it runs (list_hosts): "cloud" (default, the harness server), "sandbox" (a Coder workspace of its own, Docker inside), or a computer by name, such as "Mac mini", when the work needs files or apps on that computer.'},
          folder: {type: 'string', description: 'On a computer: the folder it works in (absolute or ~/...). Default: the project\'s first folder on that computer; with a repository, its clone under ~/Vertex.'},
        },
        output,
        execute: async (args) => {
          const project = await projectInfo(projectId);
          const brief = String(args.brief ?? '').trim();
          if (!brief) throw new InputError('Write a brief for the thread.');
          const repo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined;
          const host = typeof args.host === 'string' && args.host.trim() ? args.host.trim() : undefined;
          const folder = typeof args.folder === 'string' && args.folder.trim() ? args.folder.trim() : undefined;
          const started = await startThread({projectId, kind: args.kind, title: args.title, repo, startedBy: 'coordinator', brief, host, folder,
            prompt: briefText({projectName: project.name, title: args.title, brief, kind: args.kind, repo: repo || project.repo, host})});
          return {...started, state: 'working', note: 'Started. It reports back to you; tell the person in a sentence which threads you started.'};
        },
      },
      {
        name: 'message_thread',
        description: 'Send a message to a thread of this project: an answer to its question, more context, a nudge, a change of plan. It is queued after its current turn, or steers it now with steer true. A message from you is never the person\'s approval.',
        parameters: {thread: threadArg, message: {type: 'string', required: true}, steer: {type: 'boolean'}},
        output,
        execute: async (args) => {
          await ownThread(projectId, args.thread);
          const text = String(args.message ?? '').trim();
          if (!text) throw new InputError('Write the message.');
          await sc().prompt({requestId: randomUUID(), sessionId: args.thread, mode: args.steer ? 'steer' : 'queue', content: [{type: 'text', text: `[From the project coordinator]\n\n${text}`}]}, AbortSignal.timeout(30_000));
          return {sent: true, thread: args.thread};
        },
      },
      {
        name: 'read_thread',
        description: 'Read a thread: its state, what it waits on, the last request and its last answer. With wait_seconds (up to 120) it waits for a running thread to finish its turn first.',
        parameters: {thread: threadArg, wait_seconds: {type: 'number'}},
        output,
        execute: async (args, execution) => {
          await ownThread(projectId, args.thread);
          const until = Date.now() + Math.min(120, Math.max(0, Number(args.wait_seconds) || 0)) * 1000;
          let row;
          for (;;) {
            row = (await rowsOf()).find((r) => r.sessionId === args.thread);
            if (!row?.running || Date.now() >= until || execution?.signal?.aborted) break;
            await new Promise((r) => setTimeout(r, 2000));
          }
          let events = [];
          try { events = (await inspectSession(ctx, args.thread, AbortSignal.timeout(10_000))).events ?? []; } catch { /* state only */ }
          const data = await load();
          const view = threadView({sessionId: args.thread, record: data.threads[args.thread], row, waiting: [...(waiting.get(args.thread)?.values() ?? [])], host: await placeOf(args.thread)});
          const asked = eventText(events.findLast((e) => e.type === 'user/message' && eventText(e)));
          const answer = eventText(events.findLast((e) => e.type === 'assistant/message' && eventText(e)));
          return {...view, ...(await moveOf(args.thread)), waitingOn: [...(waiting.get(args.thread)?.values() ?? [])], lastRequest: clip(redact(asked), 2000), lastAnswer: clip(redact(answer), 12_000)};
        },
      },
      {
        name: 'list_threads',
        description: 'List the threads of this project with their state (blocked, working, failed, idle, done), status line and pull requests. Done threads are left out unless include_done is true.',
        parameters: {include_done: {type: 'boolean'}},
        output,
        execute: async (args) => {
          const threads = await threadsOf(projectId);
          return {counts: countStates(threads), threads: threads.filter((t) => args.include_done || t.state !== 'done').slice(0, 60)
            .map(({id, title, kind, state, status, startedBy, updatedAt, pullRequests, repo, host}) => ({id, title, kind, state, status, startedBy, updatedAt, host: host?.name ?? 'Cloud', ...(repo ? {repo} : {}), ...(pullRequests.length ? {pullRequests: pullRequests.map((p) => p.url)} : {})}))};
        },
      },
      {
        name: 'list_hosts',
        description: 'Where threads can run: the cloud (default), a sandbox when there is one, and the person\'s computers running Vertex for Mac (online or not, their home folder, the project\'s folders on each). Pick a computer only when the work needs its local files or apps.',
        parameters: {},
        output,
        execute: async () => ({hosts: (await hostsOf(projectId)).map(({id, kind, name, detail, online, home, allowed, projectFolders}) => ({id, kind, name, ...(detail ? {detail} : {}), online, ...(home ? {home} : {}), ...(allowed === false ? {allowed: false} : {}), ...(projectFolders?.length ? {projectFolders} : {})}))}),
      },
      {
        name: 'move_thread',
        description: 'Move a thread to another host, keeping its conversation: to "cloud", or to a computer by name with the folder it should work in. Its git branch, commits and uncommitted changes (or its files) are copied; the old folder\'s changes are stashed, nothing is deleted. The thread must not be answering (read_thread with wait_seconds first); a sandboxed or SSH thread cannot move.',
        parameters: {thread: threadArg, to: {type: 'string', required: true, description: '"cloud" or a computer name or id (list_hosts).'}, folder: {type: 'string', description: 'On a computer: the folder (absolute or ~/...). Default ~/Vertex/<repository or folder name>.'}},
        output,
        execute: async (args) => { await ownThread(projectId, args.thread); return moveThread(args.thread, args.to, args.folder); },
      },
      {
        name: 'resolve_thread',
        description: 'Mark a thread done when its work has ended and nobody owes a next step (resolved false opens it again). Its session stays; the person can still open it.',
        parameters: {thread: threadArg, resolved: {type: 'boolean'}},
        output,
        execute: async (args) => { await ownThread(projectId, args.thread); return resolveThread(args.thread, args.resolved !== false); },
      },
      {
        name: 'react',
        description: 'Put an emoji under the person\'s last message in this chat, as an acknowledgement: +1 (a go-ahead, thanks), eyes (you are on it), check (done), tada, heart, pray, thinking. A second reaction to the same message replaces the first; none removes it.',
        parameters: {emoji: {type: 'string', enum: [...Object.keys(REACTIONS), 'none'], required: true}},
        output,
        execute: async (args) => {
          const coordinatorId = (await load()).projects[projectId]?.coordinatorId;
          let events = [];
          try { events = (await inspectSession(ctx, coordinatorId, AbortSignal.timeout(10_000))).events ?? []; } catch { /* none */ }
          const key = lastPersonKey(events);
          if (!key) throw new InputError('The person has not written in this chat yet.');
          const emoji = args.emoji === 'none' ? null : REACTIONS[args.emoji];
          if (args.emoji !== 'none' && !emoji) throw new InputError('Pick one of the listed emoji.');
          await change((d) => {
            const p = d.projects[projectId];
            const list = (p.reactions ?? []).filter((r) => !(r.key === key && (!r.chat || r.chat === coordinatorId)));
            if (emoji) list.push({key, emoji, chat: coordinatorId, at: new Date().toISOString()});
            p.reactions = list.slice(-200);
          });
          return {reacted: emoji ?? 'removed'};
        },
      },
      {
        name: 'schedule_task',
        description: 'Schedule recurring work for this project: at each run a new thread of the project starts with these instructions and reports to you like any other. schedule: {kind: hourly (minute) | daily | weekdays | weekly (weekdays: [1..7], Monday 1) | monthly (day) | once (date YYYY-MM-DD), time "HH:MM", timeZone (IANA, the person\'s)}. Only when the person asks for it.',
        parameters: {name: {type: 'string', required: true}, instructions: {type: 'string', required: true, description: 'A self-contained brief for each run.'}, schedule: {type: 'object', required: true, additionalProperties: false, description: 'The schedule, as above.', properties: {
          kind: {type: 'string', enum: ['hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'once']}, time: {type: 'string'}, minute: {type: 'number'}, weekdays: {type: 'array', items: {type: 'number'}}, day: {type: 'number'}, date: {type: 'string'}, timeZone: {type: 'string'},
        }}},
        output,
        execute: async (args) => scheduleAct(projectId, 'create', {name: args.name, prompt: args.instructions, schedule: args.schedule}),
      },
      {
        name: 'list_scheduled_tasks',
        description: 'List the scheduled tasks of this project: name, schedule, status, next run, last runs.',
        parameters: {},
        output,
        execute: async () => ({tasks: await scheduledOf(projectId)}),
      },
      {
        name: 'change_scheduled_task',
        description: 'Pause, resume, run now or delete a scheduled task of this project (delete only when the person asks).',
        parameters: {id: {type: 'string', required: true}, action: {type: 'string', enum: ['pause', 'resume', 'run', 'delete'], required: true}},
        output,
        execute: async (args) => scheduleAct(projectId, args.action, {id: args.id}),
      },
      {
        name: 'stop_thread',
        description: 'Stop the current turn of a thread (it stays open and can be messaged again).',
        parameters: {thread: threadArg},
        output,
        execute: async (args) => { await ownThread(projectId, args.thread); await sc().cancel({sessionId: args.thread}); return {stopped: true}; },
      },
    ];
  }
  function threadTools(sessionId) {
    return [{
      name: 'update_progress',
      description: 'Show your progress to the person, at the top of this thread and in the project\'s thread list. Send the whole list each time: a short header, a blank line, then one step per line that starts with \u2713 (done), \u2731 (in progress) or \u25cb (not started). Post it when you start and update it as each step completes; keep it to the steps you do yourself.',
      parameters: {text: {type: 'string', required: true}},
      output,
      execute: async (args) => {
        const progress = parseProgress(args.text);
        if (!progress) throw new InputError('Write at least one step: one per line, starting with \u2713, \u2731 or \u25cb.');
        const data = await load();
        const projectId = await projectOf(sessionId);
        if (!projectId) throw new InputError('This session is not a thread of a project.');
        const now = new Date().toISOString();
        await change((d) => {
          const record = d.threads[sessionId] ??= {projectId, kind: 'code', title: 'Thread', startedBy: 'person', createdAt: now};
          record.progress = {...progress, updatedAt: now};
          record.updatedAt = now;
        });
        const s = progressSummary(progress);
        return {shown: true, done: s.done, total: s.total};
      },
    }, {
      name: 'message_coordinator',
      description: 'Write to the coordinator of your project (it reads your replies anyway when your turn ends): use it to ask something only it knows, flag a blocker, or report a result in the middle of a long turn. It cannot approve anything for the person.',
      parameters: {message: {type: 'string', required: true}},
      output,
      execute: async (args) => {
        const data = await load();
        const projectId = await projectOf(sessionId);
        if (!projectId || !data.projects[projectId]?.coordinatorId) throw new InputError('This project has no project chat yet.');
        const text = String(args.message ?? '').trim();
        if (!text) throw new InputError('Write the message.');
        report(projectId, {kind: 'message', thread: await threadFor(sessionId), text});
        return {sent: true};
      },
    }];
  }

  const scoped = new Map(); // sessionId -> disposers
  const install = async (agent, defs) => {
    const tools = agent?.ctx?.tools;
    if (!tools?.register) return;
    const {defineTool} = config.defineTool ? {defineTool: config.defineTool} : await import('@deepseek-ai/dsh-tools');
    tools.presentAs?.('native');
    const disposers = defs.map((d) => tools.register(defineTool(d))).filter((d) => typeof d === 'function');
    scoped.set(agent.session.id, disposers);
  };
  ctx.on?.('agent/created', async ({agent}) => {
    const id = agent?.session?.id;
    if (!id || scoped.has(id)) return;
    try {
      const coordinated = await coordinatorOf(id);
      if (coordinated) { if ((await load()).projects[coordinated]?.coordinatorId === id) await install(agent, coordinatorTools(coordinated)); return; }
      if (agent.session.header?.parentSession) return;
      const data = await load();
      const projectId = await projectOf(id, agent.session.header?.cwd);
      if (projectId && data.projects[projectId]?.coordinatorId) await install(agent, threadTools(id));
    } catch (e) { console.warn('[project-threads] tools:', e?.message ?? e); }
  });
  ctx.on?.('agent/disposed', ({agent}) => {
    const id = agent?.session?.id;
    for (const dispose of scoped.get(id) ?? []) { try { dispose(); } catch { /* gone */ } }
    scoped.delete(id);
  });

  // ------------------------------------------------------------ routes

  function route(path, methods, handler) {
    ctx.connection.fetch.register({
      path, methods, requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const result = await handler(request, new URL(request.url));
          return result instanceof Response ? result : json(result);
        } catch (error) {
          if (error instanceof InputError) return json({error: error.message}, error.status);
          console.error('[project-threads] request failed', error?.message ?? String(error));
          return json({error: 'Project threads could not complete this operation.'}, 500);
        }
      },
    });
  }
  const text = (value, name, max) => {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new InputError(`${name} must be text of 1 to ${max} characters.`);
    return value.trim();
  };

  route(`${BASE}/project`, ['GET'], async (request, url) => {
    const projectId = text(url.searchParams.get('projectId') ?? '', 'projectId', 200);
    const project = await projectInfo(projectId);
    const threads = await threadsOf(projectId, request.signal);
    // A run of one of the project's scheduled tasks says so on its row.
    try {
      const runs = new Map();
      for (const t of await optional('vertexAutomations')?.tasks?.() ?? []) if (t.projectId === projectId) for (const r of t.runs ?? []) if (r.sessionId) runs.set(r.sessionId, t.name);
      for (const t of threads) if (runs.has(t.id)) t.scheduledTask = clip(runs.get(t.id), 120);
    } catch { /* no automations */ }
    const data = await load();
    return {project: {id: project.id, name: project.name, repo: project.repo ?? null, pinnedAt: project.pinnedAt ?? null}, coordinatorId: data.projects[projectId]?.coordinatorId ?? null, counts: countStates(threads), threads};
  });
  route(`${BASE}/summary`, ['GET'], async (request) => {
    const data = await load();
    const projects = {};
    const rows = await rowsOf(request.signal);
    for (const row of rows.slice(0, 1000)) {
      if (row.parentSessionId || row.origin === 'subagent' || row.blank) continue;
      const projectId = await coordinatorOf(row.sessionId) ? null : await projectOf(row.sessionId, row.cwd);
      if (!projectId) continue;
      const p = projects[projectId] ??= {coordinatorId: data.projects[projectId]?.coordinatorId ?? null, counts: {blocked: 0, working: 0, failed: 0, idle: 0, done: 0}};
      const view = threadView({sessionId: row.sessionId, record: data.threads[row.sessionId], row, waiting: [...(waiting.get(row.sessionId)?.values() ?? [])]});
      p.counts[view.state]++;
    }
    for (const [projectId, p] of Object.entries(data.projects)) projects[projectId] ??= {coordinatorId: p.coordinatorId, counts: {blocked: 0, working: 0, failed: 0, idle: 0, done: 0}};
    return {projects};
  });
  // The sidebars' hierarchy: every project chat (current and earlier ones) with the threads it
  // started under it, so the session trees show a thread beside its project chat, not in the
  // folder it works in. Records only (no per-session project lookup): cheap enough to poll.
  route(`${BASE}/tree`, ['GET'], async (request) => {
    const data = await load();
    const rows = new Map((await rowsOf(request.signal)).map((r) => [r.sessionId, r]));
    const projects = [];
    for (const [projectId, p] of Object.entries(data.projects)) {
      const coordinators = [p.coordinatorId, ...(p.previousCoordinatorIds ?? []).slice().reverse()].filter((id) => id && rows.has(id));
      if (!coordinators.length) continue;
      const threads = [];
      for (const [sessionId, record] of Object.entries(data.threads)) {
        if (record.projectId !== projectId || record.deletedAt || record.detachedAt || !(record.startedBy === 'coordinator' || record.startedBy === 'schedule' || record.scheduledTask)) continue;
        const row = rows.get(sessionId);
        if (!row || row.parentSessionId || row.blank) continue;
        const v = threadView({sessionId, record, row, waiting: [...(waiting.get(sessionId)?.values() ?? [])]});
        threads.push({id: v.id, title: v.title, state: v.state, updatedAt: v.updatedAt, ...(v.progress ? {progress: {done: v.progress.done, total: v.progress.total}} : {}), ...(v.resolvedAt ? {resolvedAt: v.resolvedAt} : {})});
      }
      threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      projects.push({projectId, coordinatorId: p.coordinatorId ?? null, coordinators, threads});
    }
    return {projects};
  });
  route(`${BASE}/of`, ['GET'], async (_request, url) => {
    const sessionId = text(url.searchParams.get('sessionId') ?? '', 'sessionId', 200);
    const data = await load();
    const coordinated = await coordinatorOf(sessionId);
    if (coordinated) return {role: 'coordinator', projectId: coordinated, coordinatorId: sessionId, projectName: (await projectInfo(coordinated).catch(() => null))?.name ?? null};
    const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
    const projectId = row ? await projectOf(sessionId, row.cwd) : await projectOf(sessionId);
    if (!projectId) return {role: null};
    const record = data.threads[sessionId];
    return {role: 'thread', projectId, projectName: (await projectInfo(projectId).catch(() => null))?.name ?? null, coordinatorId: data.projects[projectId]?.coordinatorId ?? null,
      startedBy: record?.startedBy === 'coordinator' ? 'coordinator' : 'person', resolved: Boolean(record?.resolvedAt),
      title: titleOf(row) || record?.title || null, state: row ? threadView({sessionId, record, row, waiting: [...(waiting.get(sessionId)?.values() ?? [])]}).state : null,
      progress: record?.progress?.steps?.length ? {title: record.progress.title || '', steps: record.progress.steps, updatedAt: record.progress.updatedAt ?? null, ...progressSummary(record.progress)} : null};
  });
  // One thread as the Threads panel opens it: its row, its steps and its conversation.
  route(`${BASE}/thread`, ['GET'], async (request, url) => {
    const sessionId = text(url.searchParams.get('sessionId') ?? '', 'sessionId', 200);
    const data = await load();
    const row = (await rowsOf(request.signal)).find((r) => r.sessionId === sessionId);
    if (!row) throw new InputError('No such session.', 404);
    const record = data.threads[sessionId] ?? null;
    const projectId = await projectOf(sessionId, row.cwd);
    if (!projectId || await coordinatorOf(sessionId)) throw new InputError('Not a thread of a project.', 404);
    let events = [];
    try { events = (await inspectSession(ctx, sessionId, AbortSignal.timeout(10_000))).events ?? []; } catch { /* the row alone */ }
    const thread = threadView({sessionId, record: record ?? {}, row, waiting: [...(waiting.get(sessionId)?.values() ?? [])], coordinatorId: data.projects[projectId]?.coordinatorId ?? null, host: await placeOf(sessionId)});
    // As Claude's PR list: each pull request with its title and state (open, draft, merged, closed).
    if (thread.pullRequests.length) {
      let stats = [];
      try { stats = (await Promise.race([optional('vertexBranches')?.pullStats?.(thread.pullRequests) ?? [], new Promise((done) => setTimeout(() => done([]), 6000))])) ?? []; } catch { stats = []; }
      const by = new Map(stats.map((p) => [`${p.repo}#${p.number}`.toLowerCase(), p]));
      thread.pullRequests = thread.pullRequests.map((p) => {
        const s = by.get(`${p.repo}#${p.number}`.toLowerCase());
        if (!s || s.state === 'unknown') return p;
        return {...p, ...(s.title ? {title: s.title} : {}), state: s.state === 'open' && s.draft ? 'draft' : s.state};
      });
    }
    return {projectId, thread, running: Boolean(row.running), messages: conversationOf(events)};
  });
  // The threads each turn of a project chat touched (started, messaged, read, reported on): the links
  // under the coordinator's replies, each with its state and steps for the hover card.
  route(`${BASE}/links`, ['GET'], async (request, url) => {
    const sessionId = text(url.searchParams.get('sessionId') ?? '', 'sessionId', 200);
    const projectId = await coordinatorOf(sessionId);
    if (!projectId) return {turns: {}};
    const threads = await threadsOf(projectId, request.signal);
    let events = [];
    try { events = (await inspectSession(ctx, sessionId, AbortSignal.timeout(10_000))).events ?? []; } catch { /* none */ }
    return {turns: turnLinks(events, threads)};
  });
  // The coordinator's reactions under the person's messages, by message key (model.messageKey).
  route(`${BASE}/reactions`, ['GET'], async (_request, url) => {
    const sessionId = text(url.searchParams.get('sessionId') ?? '', 'sessionId', 200);
    const projectId = await coordinatorOf(sessionId);
    if (!projectId) return {reactions: []};
    const p = (await load()).projects[projectId] ?? {};
    const marks = (p.marks ?? []).filter((m) => m.chat === sessionId);
    return {reactions: (p.reactions ?? []).filter((r) => !r.chat || r.chat === sessionId).map(({key, emoji}) => ({key, emoji})),
      // The person's own marks on the coordinator's messages: their emoji, and the replies they sent to one message.
      mine: marks.filter((m) => m.kind === 'reaction').map(({key, emoji}) => ({key, emoji})),
      replies: marks.filter((m) => m.kind === 'reply').map(({key, text: t, at}) => ({key, text: t, at}))};
  });
  route(`${BASE}/hosts`, ['GET'], async (_request, url) => {
    const projectId = text(url.searchParams.get('projectId') ?? '', 'projectId', 200);
    await projectInfo(projectId);
    const sessionId = url.searchParams.get('sessionId');
    let move = null;
    if (sessionId) { try { move = (await optional('vertexEnvironments')?.moveState?.(text(sessionId, 'sessionId', 200))) ?? null; } catch { move = null; } }
    return {hosts: await hostsOf(projectId), ...(sessionId ? {host: await placeOf(sessionId), move} : {})};
  });
  route(`${BASE}/scheduled`, ['GET'], async (_request, url) => {
    const projectId = text(url.searchParams.get('projectId') ?? '', 'projectId', 200);
    await projectInfo(projectId);
    if (!optional('vertexAutomations')) return {available: false, tasks: []};
    return {available: true, tasks: await scheduledOf(projectId)};
  });
  route(`${BASE}/act`, ['POST'], async (request) => {
    let input;
    try { input = JSON.parse(await request.text()); } catch { throw new InputError('Request must be valid JSON.'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Send a JSON object.');
    switch (input.action) {
      case 'coordinator.ensure': return {sessionId: await ensureCoordinator(text(input.projectId, 'projectId', 200))};
      case 'coordinator.restart': {
        // A fresh project chat; the threads, their records and the reactions stay with the project.
        const projectId = text(input.projectId, 'projectId', 200);
        await projectInfo(projectId);
        await ensuring.get(projectId)?.catch(() => null);
        const old = (await load()).projects[projectId]?.coordinatorId;
        // The old project chat is archived (its work stopped) and stays known as a coordinator, never a thread.
        if (old) { try { await optional('workspaceRegistry')?.archiveSession?.(old, {stopActivity: true}); } catch { /* gone */ } for (const dispose of scoped.get(old) ?? []) { try { dispose(); } catch { /* gone */ } } scoped.delete(old); }
        await change((d) => { if (d.projects[projectId]) { d.projects[projectId].previousCoordinatorIds = [...(d.projects[projectId].previousCoordinatorIds ?? []), d.projects[projectId].coordinatorId].filter(Boolean).slice(-10); delete d.projects[projectId].coordinatorId; } });
        return {sessionId: await ensureCoordinator(projectId)};
      }
      case 'thread.new': {
        const projectId = text(input.projectId, 'projectId', 200);
        const prompt = text(input.prompt, 'prompt', 100_000);
        const repo = typeof input.repo === 'string' && input.repo.trim() ? input.repo.trim() : undefined;
        const host = typeof input.host === 'string' && input.host.trim() ? input.host.trim().slice(0, 200) : undefined;
        const folder = typeof input.folder === 'string' && input.folder.trim() ? input.folder.trim().slice(0, 1000) : undefined;
        return startThread({projectId, kind: input.kind === 'chat' ? 'chat' : 'code', prompt, title: typeof input.title === 'string' ? input.title.slice(0, 120) : '', repo, startedBy: 'person', host, folder});
      }
      case 'thread.move': {
        const sessionId = text(input.sessionId, 'sessionId', 200);
        const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
        if (!row) throw new InputError('No such session.', 404);
        if (await coordinatorOf(sessionId) || !(await projectOf(sessionId, row.cwd))) throw new InputError('Not a thread of a project.', 404);
        await adopt(sessionId, row.cwd, row);
        return moveThread(sessionId, text(input.to, 'to', 200), typeof input.folder === 'string' ? input.folder.slice(0, 1000) : undefined);
      }
      case 'thread.message': {
        // The person writes to a thread from the Threads panel: steers a running turn, or starts the next one.
        const sessionId = text(input.sessionId, 'sessionId', 200);
        const message = text(input.text, 'text', 100_000);
        const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
        if (!row) throw new InputError('No such session.', 404);
        if (await coordinatorOf(sessionId) || !(await projectOf(sessionId, row.cwd))) throw new InputError('Not a thread of a project.', 404);
        const mode = row.running ? 'steer' : 'queue';
        // As Claude: a message to a resolved thread opens it again.
        if ((await load()).threads[sessionId]?.resolvedAt) await resolveThread(sessionId, false);
        await sc().prompt({requestId: randomUUID(), sessionId, mode, content: [{type: 'text', text: message}]}, AbortSignal.timeout(30_000));
        return {sent: true, mode};
      }
      case 'thread.rename': return renameThread(text(input.sessionId, 'sessionId', 200), text(input.title, 'title', 120));
      case 'thread.pin': return pinThread(text(input.sessionId, 'sessionId', 200), input.pinned !== false);
      case 'thread.remind': return remindThread(text(input.sessionId, 'sessionId', 200), input.at === null ? null : text(input.at, 'at', 40));
      case 'thread.delete': return deleteThread(text(input.sessionId, 'sessionId', 200));
      case 'thread.detach': return detachThread(text(input.sessionId, 'sessionId', 200));
      case 'schedule.create': case 'schedule.update': case 'schedule.pause': case 'schedule.resume': case 'schedule.run': case 'schedule.delete':
        return scheduleAct(text(input.projectId, 'projectId', 200), input.action.slice(9), input);
      case 'thread.pr.remove': {
        // Takes a pull request off a thread's list (as Claude's ×); a later mention does not bring it back.
        const sessionId = text(input.sessionId, 'sessionId', 200);
        const repo = text(input.repo, 'repo', 200);
        const number = Number(input.number);
        if (!Number.isInteger(number) || number <= 0) throw new InputError('number must be a pull request number.');
        const key = `${repo}#${number}`.toLowerCase();
        return change((d) => {
          const record = d.threads[sessionId];
          if (!record) throw new InputError('No such thread.', 404);
          record.pullRequests = (record.pullRequests ?? []).filter((p) => `${p.repo}#${p.number}`.toLowerCase() !== key);
          record.hiddenPulls = [...new Set([...(record.hiddenPulls ?? []), key])].slice(-50);
          return {ok: true, pullRequests: record.pullRequests};
        });
      }
      case 'message.react': {
        // The person's emoji under one of the coordinator's messages (toggles), as Claude's add reaction.
        const sessionId = text(input.sessionId, 'sessionId', 200);
        const key = text(input.key, 'key', 200);
        const emoji = text(input.emoji, 'emoji', 16);
        const projectId = await coordinatorOf(sessionId);
        if (!projectId) throw new InputError('Not a project chat.', 404);
        return change((d) => {
          const p = d.projects[projectId];
          const list = p.marks ?? [];
          const hit = list.findIndex((m) => m.kind === 'reaction' && m.chat === sessionId && m.key === key && m.emoji === emoji);
          if (hit >= 0) list.splice(hit, 1); else list.push({kind: 'reaction', chat: sessionId, key, emoji, at: new Date().toISOString()});
          p.marks = list.slice(-400);
          return {reacted: hit < 0};
        });
      }
      case 'message.reply': {
        // The person answers one of the coordinator's messages: it reaches the coordinator with that
        // message quoted, and stays listed under the message.
        const sessionId = text(input.sessionId, 'sessionId', 200);
        const key = text(input.key, 'key', 200);
        const message = text(input.text, 'text', 20_000).trim();
        if (!message) throw new InputError('Write a reply.');
        const quote = oneLine(String(input.quote ?? ''), 140);
        const projectId = await coordinatorOf(sessionId);
        if (!projectId) throw new InputError('Not a project chat.', 404);
        const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
        if (!row) throw new InputError('No such session.', 404);
        await sc().prompt({requestId: randomUUID(), sessionId, mode: row.running ? 'steer' : 'queue',
          content: [{type: 'text', text: (quote ? `↩ Replying to "${quote}"\n\n` : '') + message}]}, AbortSignal.timeout(30_000));
        await change((d) => {
          const p = d.projects[projectId];
          p.marks = [...(p.marks ?? []), {kind: 'reply', chat: sessionId, key, text: clip(message, 2000), at: new Date().toISOString()}].slice(-400);
        });
        return {sent: true};
      }
      case 'thread.resolve': {
        const sessionId = text(input.sessionId, 'sessionId', 200);
        const row = (await rowsOf()).find((r) => r.sessionId === sessionId);
        if (row) await adopt(sessionId, row.cwd, row);
        return resolveThread(sessionId, input.resolved !== false);
      }
      default: throw new InputError('Unknown action.');
    }
  });

  ctx.effect?.(() => () => { clearInterval(reminders); for (const q of queues.values()) clearTimeout(q.timer); queues.clear(); waiting.clear(); }, 'project-threads: timers');
  return {ensureCoordinator, startThread, threadsOf, flush};
}
