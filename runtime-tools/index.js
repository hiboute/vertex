import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createJobs, deviceHub, MAX_FILE, startOperation, within } from './runner.js';
import { createPreviews } from './previews.js';
import { bashBudgets, collector, queuedNote, ROUTED_TOOLS, runnerRoot, runRoutedTool, spillNotice } from './routed.js';
import { containerName, createScript, removeScript, sandboxImage, toolsScript } from './sandbox.js';
import { canListTools, toolSchemas } from '@local/vertex-kit/tools';
import { modelCatalog } from '@local/vertex-kit/models';
import { bindSurface, FILES_SURFACE, remoteTerminals, remoteWorkspaceFiles, TERMINAL_SURFACE } from './surfaces.js';

export const inject = ['connection', 'tools', 'vertexEnvironments'];
export const STATE_PATH = '/api/runtime-tools/state';
export const ACT_PATH = '/api/runtime-tools/act';
const optional = (ctx, key) => { try { return ctx.get(key); } catch { return undefined; } };
const envService = (ctx) => optional(ctx, 'vertexEnvironments') ?? ctx.vertexEnvironments;
// One line the gate turns into an audit record (gate/audit.mjs). Never throws.
const where = (runner) => runner?.kind === 'ssh' ? runner.ssh?.host ?? 'ssh' : runner?.kind === 'device' ? runner.device?.name ?? 'device' : 'this server';
const remote = (runner) => runner?.kind === 'ssh' || runner?.kind === 'device';
const audit = (kind, detail, sessionId) => { try { console.log(`[audit] ${JSON.stringify({ kind, detail: String(detail).replace(/\s+/g, ' ').slice(0, 400), sessionId })}`); } catch { /* reporting must not stop the action */ } };
const text = (value, key, max = 1024) => { if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) throw new Error(`${key} must be nonempty text of at most ${max} characters.`); return value; };
const output = { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] };
// How long a cancelled routed command waits for the runner to confirm it stopped.
export const CANCEL_GRACE_MS = 5_000;
/**
 * The refusal for a Vertex Mac or SSH session that also selects a host of upstream's
 * tool-environment plugin (dsh 0.2.3-alpha.4 and later, experimental).
 * @param runner - where the Vertex environment runs the session.
 * @param host - the dsh environment handle the session selected.
 */
export function doubleHost(runner, host) {
  return Object.assign(new Error(`This session runs on ${runner} (its Vertex environment) and also selects the dsh environment host "${host}", so its tool calls would split between two machines. Nothing was run. Select the local host in the session's environment option, or start a new session.`), { code: 'runtime/host-conflict' });
}

/**
 * Which upstream environment seams this dsh composes (experimental in 0.2.3-alpha.4): the
 * `environments` registry and the `toolEnvironments` host selection. Reported in the state route;
 * neither moves the Files panel or terminals, so surfaces.js stays in use either way.
 */
export const upstreamSeams = (get) => ({ environments: get('environments') !== undefined, toolEnvironments: get('toolEnvironments') !== undefined });

// How long after start a surface whose dsh service never appeared is reported as missing.
export const SURFACE_WAIT_MS = 60_000;

/**
 * The state of the remote Files panel and terminal (surfaces.js): pending until dsh injects the
 * service, then bound or refused; missing when the service never appeared.
 */
export function surfaceStatus() {
  const entries = { files: { state: 'pending', service: FILES_SURFACE.service }, terminal: { state: 'pending', service: TERMINAL_SURFACE.service } };
  return {
    entries,
    set(key, value) { entries[key] = { service: entries[key].service, ...value }; },
    list: () => Object.fromEntries(Object.entries(entries).map(([key, { state, service, problems, reason, guarded }]) => [key, { state, service, ...(problems?.length ? { problems } : {}), ...(reason ? { reason } : {}), ...(guarded === undefined ? {} : { guarded }) }])),
    // Inbox items for a surface that is not bound (workbench reads `attention` of the state route).
    attention: () => Object.entries(entries).filter(([, entry]) => entry.state === 'refused' || entry.state === 'missing').map(([key, entry]) => ({ id: `runtime:surface:${key}:${entry.state}`, kind: 'failed', title: `${key === 'files' ? 'Files panel' : 'Terminal'} of Mac and SSH sessions is off`, message: entry.reason, source: 'runtime-tools', panel: 'runtime-tools' })),
  };
}

/**
 * The result of a runner operation, or once signal aborts and the runner has not
 * answered within graceMs, a cancelled result whose remote effects are uncertain.
 * An unreachable Mac never answers, and the tool call must still end.
 */
export function untilCancelled(done, signal, graceMs = CANCEL_GRACE_MS) {
  if (!signal) return done;
  const cancelled = { status: 'cancelled', exitCode: null, uncertain: true };
  let timer, onAbort;
  const aborted = new Promise((resolve) => {
    onAbort = () => { timer = setTimeout(() => resolve(cancelled), graceMs); };
    if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
  });
  // After an abort, a runner error is the cancellation itself, not a tool failure.
  // One that never reached the runner is certain: nothing ran.
  const settled = done.catch((error) => { if (signal.aborted) return error.notDelivered ? { status: 'cancelled', exitCode: null } : cancelled; throw error; });
  return Promise.race([settled, aborted]).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); });
}

export function createRuntime(ctx, { operation: start = startOperation, jobs: configuredJobs, previews: configuredPreviews, hub = deviceHub } = {}) {
  const environments = optional(ctx, 'vertexEnvironments') ?? ctx.vertexEnvironments;
  const jobs = configuredJobs ?? createJobs();
  const previews = configuredPreviews ?? createPreviews({ jobs, operation: start });
  // Work a turn or a person waits on: every runner operation of a routed tool call (bash, read,
  // write...), a file action, a preflight check or a Files panel search, counted from the moment
  // it is asked. A deploy's drain waits while busy() is not 0 (GET /api/runtime-tools/busy);
  // background jobs, previews and terminals start their operations elsewhere and never count.
  let active = 0;
  const track = async (work) => { active += 1; try { return await work(); } finally { active -= 1; } };
  // A runner whose Mac now answers under another id (environments: replacedRunner) is not tried.
  const replaced = (runner) => { if (runner?.replaced) throw Object.assign(new Error(runner.replaced), { notDelivered: true }); };
  const operation = (runner, request, options) => {
    replaced(runner);
    active += 1;
    let started;
    try { started = start(runner, request, options); } catch (error) { active -= 1; throw error; }
    Promise.resolve(started.done).then(() => { active -= 1; }, () => { active -= 1; });
    return started;
  };
  const checks = new Map();
  const surfaces = surfaceStatus();
  // A session's commands and file actions: its environment made ready first when it waits for that (the Coder dev box).
  const runtime = async (sessionId) => (environments.readyForSession ?? environments.runtimeForSession)(text(sessionId, 'sessionId', 200));
  const authorize = (sessionId, tool) => optional(ctx, 'vertexCapabilities')?.assertToolAllowed(sessionId, tool);
  // A sandboxed Mac session runs its commands in its container: the tools are looked for there, not on the Mac.
  const sandboxTools = async (runner, tools, checks, sessionId) => {
    const mac = { ...runner };
    delete mac.sandbox;
    let output = '';
    let found;
    try {
      const done = await operation(mac, { action: 'exec', command: toolsScript({ container: runner.sandbox.container, tools }), timeoutMs: 20_000 }, { session: sessionId ?? null, onEvent: (event) => { if (typeof event?.text === 'string') output = (output + event.text).slice(-20_000); } }).done;
      if (done.status !== 'done' || (done.exitCode ?? 0) !== 0) throw new Error(output.trim().split('\n').slice(-2).join(' ') || `exit code ${done.exitCode}`);
      found = new Map(output.split('\n').filter((line) => line.includes('\t')).map((line) => line.split('\t')));
    } catch (error) {
      return [...checks.filter((check) => check.kind !== 'tool'), { kind: 'runner', name: 'sandbox', status: 'failed', message: `The sandbox container did not answer: ${error.message}` }];
    }
    return [...checks.filter((check) => check.kind !== 'tool'), ...tools.map((tool) => {
      const path = found.get(tool);
      return { kind: 'tool', name: tool, status: path ? 'ready' : 'failed', message: path || `Install ${tool} in the sandbox image (VERTEX_SANDBOX_IMAGE).` };
    })];
  };
  const preflight = async ({ environmentId, sessionId, tools = ['bash', 'python3', 'git'], connectors = [], model } = {}) => {
    if (!Array.isArray(tools) || tools.length > 30 || tools.some((name) => typeof name !== 'string' || !/^[a-zA-Z0-9_.+-]{1,80}$/.test(name))) throw new Error('Tools must be a list of up to 30 executable names.');
    if (!Array.isArray(connectors) || connectors.length > 30 || connectors.some((name) => typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(name))) throw new Error('Connectors must be a list of connector names.');
    let runner;
    if (sessionId) runner = (await runtime(sessionId)).runner;
    else {
      const environment = await environments.find(text(environmentId, 'environmentId', 100));
      runner = environment.kind === 'ssh' ? { kind: 'ssh', ssh: environment.ssh } : environment.kind === 'device' ? { kind: 'device', device: { id: environment.device.id, name: environment.device.name }, root: environment.device.root, ...(environment.sandbox?.container ? { sandbox: { container: environment.sandbox.container } } : {}) } : { kind: 'server', root: environment.kind === 'repos' ? join(process.env.HOME ?? homedir(), 'repos', environment.repos[0] ?? '') : environment.folders[0]?.path };
    }
    let result;
    try { result = await operation(runner, { action: 'preflight', tools, timeoutMs: 20_000 }, { session: sessionId ?? null }).done; }
    catch (error) { result = { checks: [{ kind: 'runner', name: runner.kind, status: 'failed', message: error.message }], ready: false }; }
    if (runner.sandbox?.container && result.checks.some((check) => check.kind === 'tool')) result.checks = await sandboxTools(runner, tools, result.checks, sessionId);
    let schemas = [];
    try { schemas = canListTools(ctx.tools) ? toolSchemas(ctx.tools) : []; } catch { /* no tool root yet: every connector reads as not registered */ }
    for (const name of connectors) {
      const registered = schemas.filter((tool) => tool.name.startsWith(`mcp__${name}__`)).length;
      result.checks.push({ kind: 'connector', name, status: registered ? 'unknown' : 'failed', message: registered ? `${registered} tools registered. Live connector health has not been probed; run a read-only tool before relying on it.` : 'No tools registered. Enable or reconnect this connector in Settings.' });
    }
    if (model) {
      const provider = text(model.provider, 'model.provider', 100), id = text(model.model, 'model.model', 200);
      try {
        const catalog = await modelCatalog({ modelController: optional(ctx, 'modelController'), sessionController: optional(ctx, 'sessionController') });
        const found = catalog?.groups?.find((group) => group.id === provider)?.models?.find((entry) => entry.id === id);
        result.checks.push({ kind: 'model', name: `${provider}/${id}`, status: found ? 'ready' : 'failed', message: found ? 'Model is configured in the catalog. No inference request was made.' : 'Model is not in the catalog; configure it in Settings.' });
      } catch (error) { result.checks.push({ kind: 'model', name: `${provider}/${id}`, status: 'unknown', message: error.message }); }
    }
    result.ready = result.checks.every((check) => check.status === 'ready' || (check.kind === 'repository' && check.status === 'unknown'));
    const record = { ...result, id: randomUUID(), environmentId: environmentId ?? null, sessionId: sessionId ?? null, checkedAt: new Date().toISOString() };
    checks.set(environmentId ?? sessionId, record);
    return record;
  };
  const executeForSession = async (sessionId, { command, timeoutMs, signal } = {}) => {
    authorize(sessionId, 'remote_exec');
    const selected = await runtime(sessionId);
    replaced(selected.runner);
    const started = await jobs.start({ runner: selected.runner, sessionId, command: text(command, 'command', 64_000), env: selected.vars, timeoutMs, signal });
    if (remote(selected.runner)) audit('remote-command', `${where(selected.runner)}: ${command}`, sessionId);
    return started;
  };
  const fileForSession = (sessionId, request, signal) => track(() => fileOperation(sessionId, request ?? {}, signal));
  const fileOperation = async (sessionId, { action, path = '.', content, base64, offset, length }, signal) => {
    authorize(sessionId, 'remote_files');
    const selected = await runtime(sessionId);
    if (!['read', 'write', 'list', 'download', 'stat'].includes(action)) throw new Error('Choose read, write, list, download or stat.');
    text(path, 'path');
    // A byte range of a read (round 2): offset >= 0, length 1..4 MiB; either may be left out.
    const range = {};
    if (offset !== undefined || length !== undefined) {
      if (action !== 'read' && action !== 'download') throw new Error('Only read and download take a byte range.');
      if (offset !== undefined) { if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be an integer of at least 0.'); range.offset = offset; }
      if (length !== undefined) { if (!Number.isInteger(length) || length < 1 || length > MAX_FILE) throw new Error('length must be an integer from 1 to 4194304 (4 MiB).'); range.length = length; }
    }
    let bytes;
    if (action === 'write') {
      if (typeof content === 'string') bytes = Buffer.from(content);
      else if (typeof base64 === 'string' && /^[a-zA-Z0-9+/]*={0,2}$/.test(base64)) bytes = Buffer.from(base64, 'base64');
      else throw new Error('Write requires text content or base64 bytes.');
      if (bytes.length > MAX_FILE) throw new Error('Files are limited to 4 MiB.');
    }
    // The runner's stable error code (ENOENT, ETOOBIG, ...) travels on the error as `code`.
    let code;
    const onEvent = (event) => { if (event?.type === 'error' && typeof event.code === 'string' && /^[A-Z]{2,20}$/.test(event.code)) code = event.code; };
    const done = await operation(selected.runner, { action, path, ...range, ...(bytes ? { base64: bytes.toString('base64') } : {}), timeoutMs: 30_000 }, { signal, onEvent, session: sessionId }).done
      .catch((error) => { if (code && error && typeof error === 'object' && error.code === undefined) error.code = code; throw error; });
    if (action === 'write' && remote(selected.runner)) audit('remote-file', `${where(selected.runner)}: ${path} (${bytes.length} bytes)`, sessionId);
    return done;
  };
  const state = async () => {
    const entries = await jobs.list();
    let sessions = [];
    try { const list = await optional(ctx, 'sessionController')?.list({}, AbortSignal.timeout(3000)); sessions = (list?.items ?? []).slice(0, 200).map((entry) => { const value = entry.projections?.values?.title; return { id: entry.sessionId, title: typeof value === 'string' ? value : value?.title ?? value?.text ?? entry.sessionId, cwd: entry.cwd }; }); } catch { /* Session listing can be unavailable during startup. */ }
    const safeEnvironments = (await environments.list()).map(({ id, name, kind, envNames = [], folders = [], repos = [], ssh, device }) => ({ id, name, kind, envNames, folders, repos, ...(ssh ? { ssh: { host: ssh.host, user: ssh.user, root: ssh.root, port: ssh.port } } : {}), ...(device ? { device } : {}) }));
    return { environments: safeEnvironments, devices: hub.list(), sessions, surfaces: surfaces.list(), seams: upstreamSeams((key) => optional(ctx, key)), jobs: entries.map(({ output, ...job }) => ({ ...job, output: output?.slice(-2000) ?? '' })), previews: previews.list(), checks: [...checks.values()], attention: [...surfaces.attention(), ...entries.filter((job) => ['failed', 'uncertain', 'timed_out'].includes(job.status)).map((job) => ({ id: `runtime:${job.id}`, kind: job.status === 'uncertain' ? 'uncertain' : 'failed', title: `Runtime job ${job.status}`, message: job.error ?? job.command, sessionId: job.sessionId, source: 'runtime-tools', href: `/api/runtime-tools/log?id=${encodeURIComponent(job.id)}` }))] };
  };
  // The session's jobs that still run (or have not started yet).
  const liveJobs = async (sessionId) => (await jobs.list()).filter((job) => job.sessionId === sessionId && ['starting', 'running'].includes(job.status));
  // Cancel every live job of a session (archived with its work). runner.js may offer it as
  // jobs.cancelSession(sessionId); until then, each job is cancelled as remote_job does.
  const cancelSession = async (sessionId) => {
    if (typeof jobs.cancelSession === 'function') return jobs.cancelSession(sessionId);
    const live = await liveJobs(sessionId);
    await Promise.all(live.map((job) => jobs.cancel(job.id).catch(() => undefined)));
    return { cancelled: live.map((job) => job.id) };
  };
  const act = async (body) => {
    switch (body?.action) {
      case 'preflight': return preflight(body);
      case 'run': { const started = await executeForSession(body.sessionId, body); return { job: started.job }; }
      case 'cancel': return jobs.cancel(text(body.id, 'id', 100));
      case 'files': return fileForSession(body.sessionId, { ...body, action: body.operation });
      case 'preview.start': { authorize(body.sessionId, 'preview_start'); const selected = await runtime(body.sessionId); if (selected.runner?.kind === 'device') throw new Error('App previews are not available for sessions on a Mac yet; open the app on that Mac instead.'); const preview = await previews.start({ ...body, runner: selected.runner, env: selected.vars }); audit('preview', `Started a preview on ${where(selected.runner)}${preview?.port ? `, port ${preview.port}` : ''}`, body.sessionId); return { preview }; }
      case 'preview.stop': { const preview = await previews.stop(text(body.id, 'id', 100)); audit('preview', `Stopped the preview ${String(body.id).slice(0, 60)}`, preview?.sessionId); return { preview }; }
      default: throw new Error('Unknown runtime action.');
    }
  };
  // What the environments bundle runs through this one (kit/services.js): the worker on each kind
  // of runner, with this dsh's one device hub, and the scripts of a Mac sandbox. Its own
  // operations (clone, setup, preflight, move) are not counted by busy().
  const runners = {
    start: (runner, request, options = {}) => start(runner, request, { hub, ...options }),
    hub,
    sandbox: { containerName, createScript, removeScript, image: () => sandboxImage() },
  };
  return { jobs, previews, hub, surfaces, runners, state, act, preflight, executeForSession, fileForSession, operation, busy: () => active, liveJobs, cancelSession, readFileForSession: (sessionId, path) => fileForSession(sessionId, { action: 'read', path }), prepareEnvironment: (environmentId) => environments.prepareEnvironment(environmentId), bindSession: (sessionId, environmentId, options) => environments.bindSession(sessionId, environmentId, options), dispose: async () => { await jobs.dispose(); await within(previews.dispose(), 2_000); } };
}

export async function apply(ctx, config = {}) {
  const runtime = createRuntime(ctx, config);
  ctx.provide('vertexRuntime', runtime);
  // Returned, so dsh waits for the store to be saved before it exits.
  ctx.effect(() => () => runtime.dispose(), 'runtime-tools: processes');
  const route = (path, methods, handler) => ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: async (request) => {
    try { return await handler(request); }
    catch (error) { return Response.json({ error: error.message }, { status: error.status ?? 400, headers: { 'cache-control': 'no-store' } }); }
  } });
  route(STATE_PATH, ['GET'], async () => Response.json(await runtime.state(), { headers: { 'cache-control': 'no-store' } }));
  route(ACT_PATH, ['POST'], async (request) => { const body = await request.text(); if (body.length > MAX_FILE * 2) return new Response('Body too large', { status: 413 }); return Response.json(await runtime.act(JSON.parse(body)), { headers: { 'cache-control': 'no-store' } }); });
  // Vertex for Mac: the device long-polls for operations and posts their events.
  // Protocol 2 fields (protocol, instance, replaces, received) and the device
  // `secret` may sit in `device` or next to it. The bodies carry the secret, so
  // nothing here logs them, and a parse error never quotes them back.
  const deviceRoute = (path, max, handler) => ctx.connection.fetch.register({ path, methods: ['POST'], requestBody: 'buffered', fetch: async (request) => {
    const headers = { 'cache-control': 'no-store' };
    try {
      const text = await request.text();
      if (text.length > max) return Response.json({ error: 'Body too large' }, { status: 413, headers });
      let body;
      try { body = JSON.parse(text); } catch { return Response.json({ error: 'The body must be JSON.' }, { status: 400, headers }); }
      return Response.json(await handler(body, request), { headers });
    } catch (error) {
      // 409: another Vertex app is serving this device id. 403 secretMismatch: this id has another app's secret.
      return Response.json({ error: error.message, ...(error.conflict ? { conflict: true } : {}), ...(error.secretMismatch ? { secretMismatch: true } : {}) }, { status: error.status ?? 400, headers });
    }
  } });
  deviceRoute('/api/runtime-tools/device/poll', 512 * 1024, (body, request) => {
    const device = body?.device && typeof body.device === 'object' ? { ...body.device } : {};
    for (const key of ['protocol', 'instance', 'replaces', 'received', 'secret']) if (device[key] === undefined && body?.[key] !== undefined) device[key] = body[key];
    return runtime.hub.poll(device, request.signal);
  });
  deviceRoute('/api/runtime-tools/device/events', MAX_FILE * 2, (body) => runtime.hub.events(body?.deviceId ?? body?.id, body?.events, { secret: body?.secret }));
  // Asked by the gate while a deploy drains (gate.mjs): how much Mac and SSH work is in flight.
  route('/api/runtime-tools/busy', ['GET'], async () => Response.json({ busy: runtime.busy() }, { headers: { 'cache-control': 'no-store' } }));
  route('/api/runtime-tools/devices', ['GET'], async () => Response.json({ devices: runtime.hub.macs?.() ?? runtime.hub.list(), surfaces: runtime.surfaces.list() }, { headers: { 'cache-control': 'no-store' } }));
  route('/api/runtime-tools/log', ['GET'], async (request) => { const id = new URL(request.url).searchParams.get('id'); return Response.json({ job: await runtime.jobs.get(id) }, { headers: { 'cache-control': 'no-store' } }); });
  route('/api/runtime-tools/download', ['GET'], async (request) => {
    const query = new URL(request.url).searchParams;
    const result = await runtime.fileForSession(query.get('sessionId'), { action: 'download', path: query.get('path') });
    const filename = (result.path.split('/').at(-1) || 'download').replace(/[^a-zA-Z0-9_.-]/g, '_');
    return new Response(Buffer.from(result.base64, 'base64'), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  });
  route('/api/runtime-tools/preview', ['GET', 'HEAD', 'POST'], async (request) => {
    const query = new URL(request.url).searchParams;
    return runtime.previews.proxy(query.get('id'), query.get('path') ?? '/', request, query.get('base') ?? undefined, query.get('origin') ?? undefined);
  });
  // Mac and SSH sessions: the ordinary read/write/edit/glob/grep/bash tools run
  // on the session's runner instead of failing (environments/ no longer denies them).
  // With upstream's experimental tool-environment composed, a session could also select a dsh
  // environment host: its calls would then split between that host and the Vertex runner. Refused.
  ctx.on('tools/execute', async (exec, next) => {
    const upstream = optional(ctx, 'toolEnvironments');
    if (!ROUTED_TOOLS.has(exec.name) && !upstream) return next();
    const header = exec.agent?.session?.header;
    if (!header?.id) return next();
    const selected = await envService(ctx).runtimeForSession(header.id, header);
    if (!remote(selected.runner)) return next();
    const host = upstream?.selectionOf?.(exec.agent.session)?.host;
    if (host !== undefined) throw doubleHost(where(selected.runner), host);
    if (!ROUTED_TOOLS.has(exec.name)) return next();
    const id = header.id, signal = exec.signal;
    const io = {
      root: runnerRoot(selected.runner),
      localCwd: header.cwd,
      where: where(selected.runner),
      file: (action, path, content, range) => runtime.fileForSession(id, { action, path, ...(content === undefined ? {} : { content }), ...range }, signal),
      run: async (command, timeoutMs, { audit: record = false, tail } = {}) => {
        optional(ctx, 'vertexCapabilities')?.assertToolAllowed(id, 'remote_exec');
        const out = collector({ tailChars: tail });
        if (record) audit('remote-command', `${where(selected.runner)}: ${command}`, id);
        const started = runtime.operation(selected.runner, { action: 'exec', command, env: selected.vars, timeoutMs }, { signal, onEvent: out.onEvent, session: id });
        let result;
        try { result = await untilCancelled(started.done, signal); }
        catch (error) { if (out.queued && error instanceof Error) error.message = `${error.message} ${queuedNote(where(selected.runner), out.queued)}`; throw error; }
        const note = result.uncertain ? `Cancelled; ${where(selected.runner)} did not confirm that the command stopped, so its effects are uncertain. Verify them before retrying.` : undefined;
        // With a tail budget, each stream is rendered within it: head, "[... N bytes omitted ...]", tail.
        // `tail` is the budget for both streams together (routed.js bashBudgets).
        const budgets = tail ? bashBudgets(out.size('stdout'), out.size('stderr'), tail) : null;
        const stdout = budgets ? out.render('stdout', budgets.stdout) : { text: out.stdout, truncated: out.stdoutTruncated };
        const stderr = budgets ? out.render('stderr', budgets.stderr) : { text: out.stderr, truncated: out.stderrTruncated };
        return { stdout: stdout.text, stderr: stderr.text, truncated: result.truncated === true, stdoutTruncated: stdout.truncated, stderrTruncated: stderr.truncated, gaps: out.gaps, exitCode: result.exitCode ?? null, status: result.status, ...(out.queued ? { queued: out.queued } : {}), ...(note ? { note } : {}) };
      },
      start: async (command, timeoutMs) => (await runtime.executeForSession(id, { command, timeoutMs })).job,
    };
    return { isError: false, value: await runRoutedTool(exec.name, exec.arguments ?? {}, io), content: [] };
  });
  // dsh's spill policy stores a large result in a file on this server and tells the model to read
  // it; in a Mac or SSH session read and grep act on the runner, so the pointer is replaced by an
  // honest hint. Prepended after the spill policy (also prepended), so this runs around it.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next();
    if (decision?.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision;
    const header = exec.agent?.session?.header;
    if (!header?.id || !spillNotice(decision.content)) return decision;
    let selected;
    try { selected = await envService(ctx).runtimeForSession(header.id, header); } catch { return decision; }
    if (!remote(selected?.runner)) return decision;
    return { ...decision, content: spillNotice(decision.content, where(selected.runner)) };
  }, { prepend: true });
  // Archiving a session (dsh's Workspace registry): its remote jobs that still run are its `job`
  // activity, so a plain archive is refused and says why, and an archive that stops the
  // session's work cancels them instead of leaving them running for up to an hour.
  ctx.on('workspace/session-activity', async ({ sessionId }, next) => {
    let own = [];
    try { own = await runtime.liveJobs(sessionId); } catch { /* the job store is not ready: nothing to report */ }
    const rest = await next();
    return own.length ? [{ kind: 'job', items: own.map((job) => ({ id: job.id, label: `Remote: ${String(job.command).slice(0, 80)}` })) }, ...rest] : rest;
  });
  ctx.on('workspace/session-stop', async ({ sessionId }) => { await runtime.cancelSession(sessionId); });
  runtime.routesLocalTools = true;
  // The Files panel and terminal pane of a Mac or SSH session (surfaces.js).
  const runtimeFor = async (id, header) => { try { return await envService(ctx).runtimeForSession(id, header); } catch { return null; } };
  const file = (id, action, path, signal, range) => runtime.fileForSession(id, { action, path, ...range }, signal);
  // The panel's file search: a fixed listing script on the runner (surfaces.js fileSearchScript).
  const listFiles = async (id, command, timeoutMs, signal) => {
    optional(ctx, 'vertexCapabilities')?.assertToolAllowed(id, 'remote_files');
    const selected = await envService(ctx).runtimeForSession(id), out = collector();
    const result = await untilCancelled(runtime.operation(selected.runner, { action: 'exec', command, timeoutMs }, { signal, onEvent: out.onEvent, session: id }).done, signal);
    return { stdout: out.stdout, stderr: out.stderr, exitCode: result.exitCode ?? null, status: result.status };
  };
  // Each binds only to the service shape it was tested with, else refuses loudly (surfaces.js bindSurface).
  // On stderr (the container log) and in dsh's log, whichever dsh writes where.
  const report = (message) => { console.error(message); try { ctx.logger?.error?.(message); } catch { /* stderr already has it */ } };
  const isRemote = async (id, header) => remote((await runtimeFor(id, header))?.runner);
  const bind = (sub, spec, methods) => {
    const result = bindSurface(sub[spec.service], spec, methods, isRemote);
    runtime.surfaces.set(spec.key, result);
    if (result.state !== 'bound') {
      const message = `runtime-tools: ${result.reason}${result.guarded ? ' Remote sessions get this message there.' : ' Its dsh entry points were not found either: remote sessions are not stopped from using it.'}`;
      report(message);
      audit('surface-refused', result.reason);
    }
    sub.effect(() => () => { result.undo(); runtime.surfaces.set(spec.key, { state: 'pending' }); }, `runtime-tools: remote ${spec.label}`);
  };
  ctx.inject?.(['workspaceFiles'], (sub) => bind(sub, FILES_SURFACE, remoteWorkspaceFiles({ runtimeFor, file, run: listFiles })));
  ctx.inject?.(['terminalController'], (sub) => bind(sub, TERMINAL_SURFACE, remoteTerminals({ runtimeFor, hub: runtime.hub })));
  // A service dsh never provides (renamed or removed) binds nothing: say so instead of staying quiet.
  const waiting = setTimeout(() => {
    for (const spec of [FILES_SURFACE, TERMINAL_SURFACE]) {
      if (runtime.surfaces.entries[spec.key].state !== 'pending') continue;
      const reason = `The ${spec.label} of Mac and SSH sessions is turned off: dsh provided no ${spec.service} service within ${SURFACE_WAIT_MS / 1000} s of start, so ${spec.consequence}. Update runtime-tools/surfaces.js for this dsh version.`;
      runtime.surfaces.set(spec.key, { state: 'missing', reason, guarded: false });
      report(`runtime-tools: ${reason}`);
      audit('surface-refused', reason);
    }
  }, config.surfaceWaitMs ?? SURFACE_WAIT_MS);
  waiting.unref?.();
  ctx.effect(() => () => clearTimeout(waiting), 'runtime-tools: surface check');
  const { defineTool } = await import('@deepseek-ai/dsh-tools');
  const sessionId = (execution) => text(execution.agent?.session?.header?.id, 'Caller session id', 200);
  const requireRemote = async (execution) => { const id = sessionId(execution); const selected = await ctx.vertexEnvironments.runtimeForSession(id, execution.agent.session.header); if (!remote(selected.runner)) throw new Error('This session has no SSH or Mac environment. Select one before its first turn.'); return id; };
  ctx.tools.register(defineTool({ name: 'remote_exec', description: 'Run a bounded command on this session’s configured runner (SSH host or Mac) and workspace. Returns a job id and initial output. Use remote_job to follow or cancel; remote effects are not undone by cancellation.', parameters: { command: { type: 'string', required: true }, timeoutMs: { type: 'integer' } }, output, execute: async (args, execution) => {
    const id = await requireRemote(execution), started = await runtime.executeForSession(id, { ...args, signal: execution.signal });
    const job = await Promise.race([started.done, new Promise((resolve) => setTimeout(() => resolve(started.job), 1000))]);
    return { job };
  } }));
  ctx.tools.register(defineTool({ name: 'remote_job', description: 'Read or request cancellation of this session’s remote job. An uncertain state requires checking remote effects before retrying.', parameters: { id: { type: 'string', required: true }, action: { type: 'string', enum: ['status', 'cancel'] } }, output, execute: async (args, execution) => {
    const id = await requireRemote(execution), job = await runtime.jobs.get(args.id);
    if (job.sessionId !== id) throw new Error('This job belongs to another session.');
    return args.action === 'cancel' ? runtime.jobs.cancel(args.id) : { job };
  } }));
  ctx.tools.register(defineTool({ name: 'remote_files', description: 'Read, write, list or download files inside this session’s runner workspace (SSH host or Mac), on the same machine as remote_exec. Paths cannot leave that workspace. Downloads return an authenticated link.', parameters: { action: { type: 'string', enum: ['read', 'write', 'list', 'download'], required: true }, path: { type: 'string', required: true }, content: { type: 'string' } }, output, execute: async (args, execution) => {
    const id = await requireRemote(execution);
    if (args.action === 'download') return { url: `/api/runtime-tools/download?sessionId=${encodeURIComponent(id)}&path=${encodeURIComponent(args.path)}` };
    const result = await runtime.fileForSession(id, args, execution.signal);
    if (result.base64) { const content = Buffer.from(result.base64, 'base64').toString('utf8'); const { base64, ...rest } = result; return { ...rest, content: content.slice(0, 32_000), truncated: content.length > 32_000 }; }
    return result;
  } }));
}
