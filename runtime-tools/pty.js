// Interactive terminals for Mac and SSH sessions.
//
// dsh's terminal pane asks the session's subprocess provider for a terminal
// (`spawnTerminal`). For a Mac session that provider is replaced by one whose
// terminal lives on the Mac: Vertex for Mac opens a pseudo-terminal running a
// login shell in the session's folder (`pty` operation) and streams its output
// back as events; keystrokes and resizes travel as short `pty.input` and
// `pty.resize` operations over the same long-poll link. For an SSH session the
// ordinary local terminal runs `ssh -tt` into the remote workspace.
import { PassThrough } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { quote, sshArgs } from './runner.js';

const PTY_LIFETIME_MS = 7 * 24 * 3600 * 1000;
const INPUT_TIMEOUT_MS = 15_000;
const MAX_INPUT_BATCH = 64 * 1024;
const START_TIMEOUT_MS = 30_000;
const STOP_WAIT_MS = 10_000;

/** The ssh command line for an interactive login shell in the SSH workspace. */
export function sshTerminalArgv(ssh) {
  return ['ssh', ...sshArgs(ssh).map((arg) => arg === '-T' ? '-tt' : arg), `cd ${quote(ssh.root)} && exec "\${SHELL:-/bin/bash}" -l`];
}

/**
 * A SubprocessTerminalHandle whose process is a pseudo-terminal on a device.
 * @param hub - the device hub (devices.js).
 * @param runner - the session's device runner {device, root}.
 * @param spec - { cols, rows, env, signal, startMs, stopMs }.
 */
export async function openDevicePty(hub, runner, { cols, rows, env = {}, signal, startMs = START_TIMEOUT_MS, stopMs = STOP_WAIT_MS } = {}) {
  signal?.throwIfAborted();
  const id = randomUUID(), root = runner.root, name = runner.device?.name ?? 'The Mac';
  const output = new PassThrough();
  // busy: the Mac's last `activity` event (round 2) said a program other than the shell holds the terminal.
  let pid = 0, exited = false, stopping = false, revision = 0, busy = false, started, closeLocally;
  const ready = new Promise((resolve, reject) => { started = { resolve, reject }; });
  const closed = new Promise((resolve) => { closeLocally = resolve; });
  const op = hub.start(runner, { action: 'pty', id, root, cols, rows, env, timeoutMs: PTY_LIFETIME_MS }, {
    onEvent: (event) => {
      if (event.type === 'started') { pid = Number(event.pid) || 0; started.resolve(); }
      if (event.type === 'output' && typeof event.base64 === 'string' && !exited) { revision += 1; output.write(Buffer.from(event.base64, 'base64')); }
      if (event.type === 'activity' && typeof event.busy === 'boolean' && event.busy !== busy) { busy = event.busy; revision += 1; }
    },
  });
  // Tell the Mac to close its shell, even once the hub has settled the operation.
  let cancelSent = false;
  const hangUp = () => {
    if (cancelSent) return;
    cancelSent = true;
    try { void hub.start(runner, { action: 'cancel', id, root, timeoutMs: 15_000 }).done.catch(() => {}); } catch { /* best effort */ }
  };
  const done = Promise.race([
    op.done.then((result) => ({ exitCode: Number.isInteger(result.exitCode) ? result.exitCode : null, signal: null }), (error) => {
      if (stopping) return { exitCode: null, signal: null };
      hangUp(); // the hub gave up (timer, offline): the shell may still run there
      throw error;
    }),
    closed,
  ]).finally(() => { exited = true; output.end(); started.resolve(); });
  done.catch((error) => { started.reject(error); });
  const stop = async () => {
    if (exited) return;
    stopping = true;
    const cancelled = op.cancel().catch(() => {});
    // An unreachable Mac never answers: close here after a short wait.
    const timer = setTimeout(() => closeLocally({ exitCode: null, signal: null }), stopMs);
    await Promise.race([cancelled.then(() => done), done]).catch(() => {});
    clearTimeout(timer);
  };
  // The shell must start within startMs, or the open fails and the Mac is told to drop it.
  let deadline, onAbort;
  const late = new Promise((_resolve, reject) => {
    deadline = setTimeout(() => reject(new Error(`${name} did not open a terminal in time; check that Vertex is running on it.`)), startMs);
    onAbort = () => reject(signal.reason ?? new Error('Opening the terminal was cancelled.'));
  });
  signal?.addEventListener('abort', onAbort, { once: true });
  try { await Promise.race([ready, late]); }
  catch (error) { if (!exited) { void stop(); closeLocally({ exitCode: null, signal: null }); } throw error; }
  finally { clearTimeout(deadline); signal?.removeEventListener('abort', onAbort); }
  if (exited) await done; // a shell that could not start reports its error here

  // One short operation at a time, in order; keystrokes typed meanwhile are sent together.
  const call = (request) => hub.start(runner, { ...request, id, root, timeoutMs: INPUT_TIMEOUT_MS }).done;
  let pending = '', sending = null;
  const flush = () => {
    if (sending || !pending || exited) return sending;
    let size = Math.min(pending.length, MAX_INPUT_BATCH);
    if (size < pending.length && /[\uD800-\uDBFF]/.test(pending[size - 1])) size -= 1; // keep a surrogate pair together
    const chunk = pending.slice(0, size); pending = pending.slice(size);
    sending = call({ action: 'pty.input', base64: Buffer.from(chunk).toString('base64') })
      .catch((error) => {
        if (exited) return;
        // The Mac no longer has this terminal (its app restarted, or the shell ended unseen).
        if (/This terminal has closed/.test(error.message)) { pending = ''; stopping = true; void op.cancel().catch(() => {}); closeLocally({ exitCode: null, signal: null }); return; }
        output.write(`\r\n[Vertex: input not delivered: ${error.message}]\r\n`);
      })
      .finally(() => { sending = null; void flush(); });
    return sending;
  };
  return {
    get pid() { return pid; },
    output,
    done,
    async write(data) { if (exited) throw new Error('Terminal has exited.'); pending += data; revision += 1; void flush(); },
    async resize(c, r) { if (!exited) await call({ action: 'pty.resize', cols: c, rows: r }).catch(() => {}); },
    async inspectForeground() { return undefined; },
    // dsh (TerminalRetention) closes a terminal nobody watches once it stays idle with an unchanged
    // revision; input, output and activity changes move the revision. While the Mac reports a program
    // in the foreground (activity busy), the terminal is busy and never reclaimed, even when quiet.
    // A Mac that sends no activity events keeps the round-1 behaviour: idle.
    async inspectActivity() { return { state: busy && !exited ? 'busy' : 'idle', revision }; },
    async signalForeground(name) { await call({ action: 'pty.signal', signal: name }); return pid; },
    async terminate() { await stop(); await done.catch(() => {}); },
  };
}

/** A subprocess provider for the terminal pane of a remote session. */
export function remoteTerminalSubprocess({ runner, local, hub, localCwd }) {
  if (runner.kind === 'ssh') {
    return {
      terminalEnvironment: async () => ({ platform: 'posix', defaultShell: 'ssh' }),
      resolveExecutable: (path, dirs, signal) => local.resolveExecutable(path === 'ssh' ? 'ssh' : path, dirs, signal),
      // The pane shows host:folder as cwd; ssh itself starts in the local control folder.
      spawnTerminal: (spec) => local.spawnTerminal({ ...spec, ...(localCwd ? { cwd: localCwd } : {}), argv: sshTerminalArgv(runner.ssh), shellActivity: false }),
    };
  }
  return {
    terminalEnvironment: async () => ({ platform: 'posix', defaultShell: 'zsh' }),
    resolveExecutable: async (path) => path,
    spawnTerminal: (spec) => openDevicePty(hub, runner, { cols: spec.cols, rows: spec.rows, env: spec.env, signal: spec.signal }),
  };
}
