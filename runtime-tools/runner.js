import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDevice, checkSsh, oneRowPerMac } from '@local/vertex-kit/runners';
import { deviceHub } from './devices.js';
import { FILE_ACTIONS, sandboxFileOperation, wrapForSandbox } from './sandbox.js';

// The runner checks live in the kit (kit/runners.js): environments names runners with them too.
export { checkDevice, checkSsh, deviceHub, oneRowPerMac };

const here = dirname(fileURLToPath(import.meta.url));
const worker = await readFile(join(here, 'worker.py'), 'utf8');
const MAX_OUTPUT = 64_000;
export const MAX_FILE = 4 * 1024 * 1024;
export const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
export const idValid = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

// OpenSSH reads ~/.ssh/known_hosts from the passwd home, not $HOME, and dsh
// runs with HOME on the data volume. Check $HOME first, then the passwd home.
export function knownHostsFiles(home = process.env.HOME) {
  const own = typeof home === 'string' && isAbsolute(home) && !/[\s"'\\]/.test(home) ? `${home.replace(/\/+$/, '')}/.ssh/known_hosts ` : '';
  return `${own}~/.ssh/known_hosts`;
}

export function sshArgs(ssh) {
  const s = checkSsh(ssh);
  return ['-F', '/dev/null', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHostsFiles()}`, '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=3', '-o', 'ClearAllForwardings=yes', '-p', String(s.port), ...(s.identityFile ? ['-o', 'IdentitiesOnly=yes', '-i', s.identityFile] : []), `${s.user}@${s.host}`];
}

function cleanEnv() {
  // Local jobs receive no harness service tokens. Explicit environment variables
  // are applied by the worker after this minimal inherited environment.
  return Object.fromEntries(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'SSH_AUTH_SOCK', 'USER', 'LOGNAME', 'SSL_CERT_FILE', 'SSL_CERT_DIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
}

/**
 * Runs one worker operation on a runner. For a device, `background` marks a job that outlives the
 * tool call (it survives a restart of this host and gets the longer offline window) and `session`
 * names the session it belongs to (the device serves sessions' commands round-robin).
 */
export function startOperation(runner, request, { sshCommand = 'ssh', pythonCommand = 'python3', onEvent = () => {}, signal, hub, background = false, session = null } = {}) {
  const id = request.id ?? randomUUID();
  if (!idValid(id)) throw new Error('Invalid runtime job id.');
  const timeoutMs = request.timeoutMs ?? 120_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 3_600_000) throw new Error('Timeout must be 100–3600000 ms.');
  if (request.command !== undefined && (typeof request.command !== 'string' || request.command.length > 64_000 || !request.command.trim())) throw new Error('Provide a command of at most 64000 characters.');
  const root = runner.kind === 'ssh' ? checkSsh(runner.ssh).root : runner.kind === 'device' ? checkDevice({ ...runner.device, root: runner.root }).root : runner.root;
  if (typeof root !== 'string' || !isAbsolute(root) || root === '/') throw new Error('Choose an absolute workspace other than /.');
  if (signal?.aborted) throw new Error('Operation cancelled before dispatch.');
  // A device (Vertex for Mac) runs the same worker protocol over its polling link.
  if (runner.kind === 'device' && runner.sandbox?.container && FILE_ACTIONS.has(request.action)) {
    // File actions of a sandboxed Mac session run in its container too (sandbox.js).
    const handle = sandboxFileOperation({ runner, request: { ...request, id, root, timeoutMs }, worker, newId: () => randomUUID(), exec: (req, listen) => (hub ?? deviceHub).start(runner, { ...req, root }, { onEvent: (event) => { listen(event); }, signal, session }) });
    handle.done.then(() => {}, () => {});
    return handle;
  }
  if (runner.kind === 'device') return (hub ?? deviceHub).start(runner, { ...wrapForSandbox(runner, request, id), id, root, timeoutMs }, { onEvent, signal, background, session });
  const args = runner.kind === 'ssh' ? [...sshArgs(runner.ssh), `python3 -c ${quote(worker)}`] : ['-c', worker];
  const child = spawn(runner.kind === 'ssh' ? sshCommand : pythonCommand, args, { env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  let buffer = '', stderr = '', result = null, ended = false, cancelRequested = false;
  const cancel = async () => {
    if (ended || cancelRequested) return false;
    cancelRequested = true;
    // Send a workspace-scoped cancellation marker over a separate connection;
    // terminating ssh alone does not prove the remote child stopped.
    if (request.action === 'exec') {
      const stop = startOperation(runner, { action: 'cancel', id, timeoutMs: 15_000 }, { sshCommand, pythonCommand });
      await stop.done.catch(() => {});
    } else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* settled */ }
    }
    return true;
  };
  const onAbort = () => { void cancel(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  const done = new Promise((resolveDone, reject) => {
    const deadline = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* settled */ }
    }, timeoutMs + 20_000);
    const finish = (error) => {
      if (ended) return;
      ended = true; clearTimeout(deadline); signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else if (!result) reject(new Error(`Runner connection ended without a confirmed result${stderr ? `: ${stderr.slice(-1500)}` : '.'} Verify external effects before retrying.`));
      else if (result.type === 'error') reject(new Error(result.error));
      else resolveDone(result);
    };
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      if (buffer.length > MAX_FILE * 2) { finish(new Error('Runner response exceeded its limit.')); child.kill('SIGKILL'); return; }
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
        try {
          const event = JSON.parse(line);
          if (event.type === 'result' || event.type === 'error') result = event;
          onEvent(event);
        } catch { /* SSH banners must never become confirmed results. */ }
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.stdin.on('error', () => {});
    child.on('error', finish);
    child.on('close', () => finish());
    child.stdin.end(`${JSON.stringify({ ...request, id, root, timeoutMs })}\n`);
  });
  return { id, child, done, cancel };
}

const MAX_ACTIVE = 12;
const MAX_SESSION_ACTIVE = 6;
// Output and progress of a device job reach jobs.json at most this often while it runs.
const PERSIST_MS = 2_000;
/** Waits for a promise, at most ms. */
export const within = (promise, ms) => new Promise((done) => { const timer = setTimeout(done, ms); timer.unref?.(); Promise.resolve(promise).finally(() => { clearTimeout(timer); done(); }).catch(() => {}); });
const active = (job) => ['starting', 'running'].includes(job.status);

/**
 * The runtime jobs store (jobs.json). A device job keeps the link to its hub op
 * (`device: {opId, deviceId, name, root, lastSeq, kind}`): after a restart of this host it is
 * adopted again from the hub, so the Mac's events still settle it. Other jobs that were active
 * become uncertain. `dispose` (shutdown) stops only the jobs this process runs itself; device
 * and SSH jobs keep running.
 * @param hub - the device hub to adopt device jobs from (the process hub for the default store).
 */
export function createJobs({ root, operation = startOperation, hub } = {}) {
  if (hub === undefined) hub = root === undefined && operation === startOperation ? deviceHub : null;
  root ??= join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'runtime-tools');
  const jobs = new Map(), handles = new Map();
  let writes = Promise.resolve(), soon = null;
  const file = join(root, 'jobs.json');
  const persist = () => {
    if (soon) { clearTimeout(soon); soon = null; }
    for (const [id, handle] of handles) { const job = jobs.get(id); if (job?.device && handle.lastSeq) job.device.lastSeq = handle.lastSeq(); }
    const snapshot = JSON.stringify([...jobs.values()].map(({ runner, env, ...entry }) => entry));
    // One failed write fails its caller, not every later one.
    const write = writes.then(async () => { await mkdir(root, { recursive: true, mode: 0o700 }); const temp = `${file}.tmp`; await writeFile(temp, snapshot, { mode: 0o600 }); await rename(temp, file); });
    writes = write.catch(() => {});
    return write;
  };
  const persistSoon = () => { if (!soon) { soon = setTimeout(() => { soon = null; persist().catch(() => {}); }, PERSIST_MS); soon.unref?.(); } };

  /** The event handler of one job: status, the Mac's slot queue, and output kept to MAX_OUTPUT. */
  const listener = (entry) => {
    let omissions = '';
    const name = entry.device?.name ?? entry.runner?.name ?? 'the Mac';
    return (event) => {
      if (event.type === 'started' && !entry.archived) { entry.status = 'running'; delete entry.waiting; }
      if (event.type === 'queued') entry.waiting = `waiting for a free command slot on ${name}${Number.isInteger(event.running) ? ` (${event.running} running)` : ''}`;
      // Output past the runner's limit: a line saying what the runner left out, then that stream's
      // tail. The line stays at the top while the kept output is trimmed to MAX_OUTPUT.
      if (event.type === 'gap' && Number.isSafeInteger(event.omittedBytes) && event.omittedBytes > 0) {
        const line = `[... ${event.omittedBytes} bytes omitted by the runner (${event.stream === 'stderr' ? 'stderr' : 'stdout'}) ...]\n`;
        omissions += line;
        entry.output = `${entry.output}${entry.output && !entry.output.endsWith('\n') ? '\n' : ''}${line}`.slice(-MAX_OUTPUT);
      }
      if (event.text) {
        entry.output = entry.output + event.text;
        if (entry.output.length > MAX_OUTPUT) entry.output = omissions && !entry.output.slice(-MAX_OUTPUT).startsWith(omissions) ? omissions + entry.output.slice(-(MAX_OUTPUT - omissions.length)) : entry.output.slice(-MAX_OUTPUT);
      }
      if (entry.device) persistSoon();
    };
  };
  /** Follows a job's handle to its end: the job's final status, then the store trimmed and saved. */
  const track = (entry, handle) => {
    handles.set(entry.id, handle);
    return handle.done.then((result) => { entry.result = result; entry.status = entry.archived ? 'cancelled' : result.status; return entry; }, (error) => { entry.status = error.notDelivered ? (entry.archived ? 'cancelled' : 'failed') : 'uncertain'; entry.error = error.message; return entry; }).finally(async () => {
      delete entry.waiting;
      entry.finishedAt = new Date().toISOString(); handles.delete(entry.id);
      while (jobs.size > 100) { const old = [...jobs.values()].find((j) => !handles.has(j.id)); if (!old) break; jobs.delete(old.id); }
      await persist();
    });
  };

  const ready = readFile(file, 'utf8').then((text) => {
    for (const job of JSON.parse(text)) {
      if (!active(job)) { jobs.set(job.id, job); continue; }
      // A device job the hub kept: adopted again, so the Mac's events settle it.
      const link = job.device;
      const handle = link?.opId && hub ? hub.adopt(link.opId, { onEvent: listener(job), record: {
        deviceId: link.deviceId, name: link.name, session: job.sessionId ?? null, lastSeq: link.lastSeq ?? 0,
        request: { action: 'exec', id: job.id, root: link.root, timeoutMs: job.timeoutMs },
        deadlineAt: Date.parse(job.startedAt) + (job.timeoutMs ?? 120_000) + 40_000,
      } }) : null;
      if (!handle) { jobs.set(job.id, { ...job, status: 'uncertain', error: 'Harness restarted; remote effects must be checked before retrying.' }); continue; }
      jobs.set(job.id, job);
      void track(job, handle);
    }
  }).catch((error) => { if (error.code !== 'ENOENT') throw error; });

  const start = async ({ runner, sessionId, command, env = {}, timeoutMs = 120_000, signal }) => {
    await ready;
    // Reserve before persistence yields, including jobs still preparing handles.
    const running = [...jobs.values()].filter(active);
    if (running.length >= MAX_ACTIVE) throw new Error('Twelve runtime jobs are already active.');
    const own = running.filter((job) => job.sessionId === sessionId);
    if (own.length >= MAX_SESSION_ACTIVE) {
      const listed = own.map((job) => `${job.id} (${job.status}${job.waiting ? `, ${job.waiting}` : ''}): ${String(job.command ?? '').slice(0, 80)}`).join('; ');
      throw new Error(`This session already has ${own.length} active runtime jobs (at most ${MAX_SESSION_ACTIVE}): ${listed}. Wait for one to finish, or stop one with remote_job (action cancel).`);
    }
    const id = randomUUID();
    const entry = { id, sessionId, command, runner: runner.kind === 'ssh' ? { kind: 'ssh', host: runner.ssh.host } : runner.kind === 'device' ? { kind: 'device', name: runner.device?.name } : { kind: 'server' }, status: 'starting', output: '', startedAt: new Date().toISOString(), timeoutMs, result: null };
    jobs.set(id, entry); await persist();
    let handle;
    try { handle = operation(runner, { action: 'exec', id, command, env, timeoutMs }, { signal, onEvent: listener(entry), background: true, session: sessionId ?? null }); } catch (error) { entry.status = 'failed'; entry.error = error.message; entry.finishedAt = new Date().toISOString(); await persist(); throw error; }
    // Its session was archived while this job was being set up.
    if (entry.archived) void Promise.resolve().then(() => handle.cancel()).catch(() => {});
    if (runner.kind === 'device' && handle.opId) {
      entry.device = { opId: handle.opId, deviceId: runner.device?.id, name: runner.device?.name, root: runner.root, lastSeq: 0, kind: 'background' };
      persist().catch(() => {});
    }
    const done = track(entry, handle);
    return { job: entry, done };
  };
  return {
    ready, start,
    list: async () => { await ready; return [...jobs.values()].reverse(); },
    get: async (id) => { await ready; const job = jobs.get(id); if (!job) throw new Error('No such runtime job.'); return job; },
    cancel: async (id) => { await ready; const handle = handles.get(id); if (!handle) throw new Error('Job is no longer controlled by this host. Verify its state before retrying.'); return { requested: await handle.cancel() }; },
    /**
     * The session was archived: every starting or running job of it is cancelled, whatever its
     * runner, and its record ends as cancelled. Resolves to the number of jobs cancelled.
     */
    cancelSession: async (sessionId) => {
      await ready;
      const own = [...jobs.values()].filter((job) => active(job) && job.sessionId === sessionId);
      for (const job of own) { job.archived = true; job.status = 'cancelled'; delete job.waiting; }
      await persist().catch(() => {});
      // The stops are sent, not awaited: a Mac's answer can take up to 35 s, and the archive that
      // asked must not hold the Workspace registry that long. Each record settles on its own.
      for (const job of own) void Promise.resolve().then(() => handles.get(job.id)?.cancel()).catch(() => {});
      return own.length;
    },
    /** Shutdown: stop the jobs this process runs; device and SSH jobs run on, and the store is saved. */
    dispose: async () => {
      // Saved first: dsh exits soon after a shutdown starts, and the cancels below may not finish.
      await persist().catch(() => {});
      await hub?.flush?.();
      const own = [...handles.entries()].filter(([id]) => jobs.get(id)?.runner?.kind === 'server').map(([, handle]) => handle);
      await Promise.allSettled(own.map((handle) => handle.cancel()));
      await within(Promise.allSettled(own.map((handle) => handle.done)), 2_000);
      await persist().catch(() => {});
    },
  };
}
