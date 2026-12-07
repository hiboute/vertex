// Terminals of Mac sessions: the protocol between the harness and a device,
// with a stand-in device that runs bash on pipes in place of Vertex for Mac.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDeviceHub } from './devices.js';
import { openDevicePty, remoteTerminalSubprocess, sshTerminalArgv } from './pty.js';
import { remoteTerminals } from './surfaces.js';
import { TerminalController } from '@deepseek-ai/dsh-api-terminal-controller';

const root = await mkdtemp(join(tmpdir(), 'vertex-pty-'));
const hub = createDeviceHub({ pollMs: 200 });
const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root };

// The stand-in device: what MacRunner.swift does for pty operations.
const shells = new Map(), seen = [];
let running = true;
const device = (async () => {
  while (running) {
    const { ops } = await hub.poll({ id: 'mac-1', name: 'Mac mini' });
    for (const { op, request } of ops) {
      seen.push(request.action);
      const send = (event) => hub.events('mac-1', [{ op, event }]);
      if (request.action === 'pty') {
        const child = spawn('bash', ['--norc', '-i'], { cwd: request.root, env: { PATH: process.env.PATH, PS1: '$ ', ...request.env }, stdio: 'pipe' });
        shells.set(request.id, { child, cols: request.cols, rows: request.rows });
        send({ type: 'started', pid: child.pid });
        const out = (data) => send({ type: 'output', base64: data.toString('base64') });
        child.stdout.on('data', out); child.stderr.on('data', out);
        child.on('close', (code) => { shells.delete(request.id); send({ type: 'result', exitCode: code ?? 129, status: 'done' }); });
      } else if (request.action === 'pty.input') { shells.get(request.id)?.child.stdin.write(Buffer.from(request.base64, 'base64')); send({ type: 'result', ok: true }); }
      else if (request.action === 'pty.resize') { Object.assign(shells.get(request.id) ?? {}, { cols: request.cols, rows: request.rows }); send({ type: 'result', ok: true }); }
      else if (request.action === 'cancel') { shells.get(request.id)?.child.kill('SIGHUP'); send({ type: 'result', requested: true }); }
      else send({ type: 'error', error: `unexpected ${request.action}` });
    }
  }
})();
const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

try {
  await test('a Mac terminal runs in the session folder, takes input, resizes and closes', async () => {
    const handle = await openDevicePty(hub, runner, { cols: 80, rows: 24, env: { DSH_SESSION_ID: 's' } });
    let text = '';
    handle.output.on('data', (chunk) => { text += chunk.toString(); });
    assert.ok(handle.pid > 0);
    await handle.write('pwd; echo "id=$DSH_SESSION_ID"\n');
    await handle.write('echo a'); await handle.write('b\n'); // typed in pieces, delivered in order
    await until(() => text.includes('ab\n'));
    assert.match(text, new RegExp(`${root}\\n`)); assert.match(text, /id=s/);
    await handle.resize(120, 40);
    assert.deepEqual([...shells.values()].map((s) => [s.cols, s.rows]), [[120, 40]]);
    assert.equal((await handle.inspectActivity()).state, 'idle');
    await handle.terminate();
    assert.equal(shells.size, 0);
    await assert.rejects(handle.write('x'), /exited/);
  });

  await test('a shell that exits ends the output and reports its code', async () => {
    const handle = await openDevicePty(hub, runner, { cols: 80, rows: 24 });
    const chunks = []; handle.output.on('data', (c) => chunks.push(c));
    await handle.write('exit 3\n');
    assert.deepEqual(await handle.done, { exitCode: 3, signal: null });
    await new Promise((r) => handle.output.once('end', r).resume());
  });

  await test('an offline Mac fails at once', async () => {
    await assert.rejects(openDevicePty(hub, { ...runner, device: { id: 'mac-2', name: 'Other Mac' } }, { cols: 80, rows: 24 }), /Other Mac is offline/);
  });

  await test('the terminal pane spawns through the remote provider, and server sessions keep theirs', async () => {
    const spawned = [];
    const local = { spawnTerminal: async (spec) => { spawned.push(spec); return { pid: 1, output: new PassThrough(), done: new Promise(() => {}), inspectActivity: async () => ({ state: 'idle', revision: 0 }), terminate: async () => {} }; }, resolveExecutable: async (p) => `/usr/bin/${p}`, terminalEnvironment: async () => ({ platform: 'posix', defaultShell: 'bash' }) };
    // dsh's real spawn and user launch (the installed package), so a signature change fails here.
    const controller = Object.assign(Object.create(TerminalController.prototype), { config: { disposeGraceMs: 1000, scrollback: 100, maxBufferedBytes: 1e6, unattendedTimeoutMs: 0, activityPollIntervalMs: 1000 }, changed() {}, ctx: { logger: { error() {}, warn() {} } } });
    const runtimes = { mac: { runner }, reset: { runner: { ...runner, replaced: 'This session is bound to the previous runner id.' } }, ssh: { runner: { kind: 'ssh', ssh: { host: 'box.test', user: 'dev', root: '/srv/app', port: 22 } } } };
    const spawn = remoteTerminals({ runtimeFor: async (id) => runtimes[id] ?? { runner: { kind: 'server' } }, hub }).spawn(TerminalController.prototype.spawn);
    const agentFor = (id) => ({ id, session: { header: { id, cwd: '/data/control' } }, ctx: { get: (k) => k === 'subprocess' ? local : k === 'sandboxPolicy' ? { mode: 'workspace-write' } : k === 'workingDirectory' ? { ensure: async () => '/data/control' } : undefined } });
    const open = (agent, extra = {}) => {
      const owner = { closedIds: new Set(), allocations: new Map() }, id = `t-${agent.id}`;
      const prepare = (s) => controller.userLaunch(agent, { id, cols: 80, rows: 24, ...extra }, s);
      return { owner, terminal: spawn.call(controller, agent, owner, id, prepare, new AbortController().signal) };
    };

    const mac = open(agentFor('mac')), macTerminal = await mac.terminal;
    assert.equal(macTerminal.info.cwd, root);
    assert.equal(spawned.length, 0, 'nothing started on the server');
    assert.equal(mac.owner.closedIds.size, 0, 'the terminal was kept, not cleaned up');
    assert.equal([...shells.values()].length, 1, 'one shell opened on the Mac');
    await macTerminal.handle.terminate();
    assert.equal(shells.size, 0);

    // A Mac whose runner id was reset: the pane says so, and nothing opens there or on the server.
    await assert.rejects(open(agentFor('reset')).terminal, /previous runner id/);
    assert.deepEqual([spawned.length, shells.size], [0, 0]);

    const ssh = await open(agentFor('ssh')).terminal;
    assert.equal(spawned[0].argv[0], 'ssh'); assert.ok(spawned[0].argv.includes('-tt')); assert.ok(!spawned[0].argv.includes('-T'));
    assert.match(spawned[0].argv.at(-1), /^cd '\/srv\/app' && exec/);
    assert.equal(spawned[0].cwd, '/data/control', 'ssh itself starts in the local control folder');
    assert.equal(ssh.info.cwd, 'box.test:/srv/app');

    const server = await open(agentFor('server')).terminal;
    assert.equal(server.info.cwd, '/data/control'); assert.equal(spawned[1].argv[0], '/usr/bin/bash');

    // A sandboxed agent terminal cannot be confined on the Mac: it is refused, not opened unconfined.
    const owner = { closedIds: new Set(), allocations: new Map() };
    const agentLaunch = async () => ({ argv: ['/bin/bash'], env: {}, info: { id: 'a', cwd: '/data/control', cols: 80, rows: 24, origin: 'agent', sandboxMode: 'read-only' } });
    await assert.rejects(spawn.call(controller, agentFor('mac'), owner, 'a', agentLaunch, new AbortController().signal), /Sandboxed agent terminals are not available on Mac mini/);
    assert.equal(shells.size, 0);
  });

  await test('a terminal that does not start in time fails clearly and is cancelled on the Mac', async () => {
    const quiet = createDeviceHub({ pollMs: 50 }), requests = [];
    // A Mac that takes operations but never starts the shell.
    let serving = true;
    const loop = (async () => { while (serving) { const { ops } = await quiet.poll({ id: 'mac-3', name: 'Slow Mac' }); for (const { op, request } of ops) { requests.push(request.action); if (request.action === 'cancel') quiet.events('mac-3', [{ op, event: { type: 'result', requested: true } }]); } } })();
    try {
      await new Promise((r) => setTimeout(r, 20));
      const slow = { ...runner, device: { id: 'mac-3', name: 'Slow Mac' } };
      await assert.rejects(openDevicePty(quiet, slow, { cols: 80, rows: 24, startMs: 200 }), /Slow Mac did not open a terminal in time/);
      await until(() => requests.includes('cancel'));
      assert.equal(requests[0], 'pty');
    } finally { serving = false; await loop.catch(() => {}); }
  });

  await test('a terminal the Mac no longer has ends instead of failing every keystroke', async () => {
    let ptyOp;
    // A hub stand-in: the shell starts, then the Mac restarts and forgets it.
    const fake = { start: (_runner, request, { onEvent } = {}) => {
      if (request.action === 'pty') { let resolve; const done = new Promise((r) => { resolve = r; }); ptyOp = { request, resolve, cancelled: 0 }; setTimeout(() => onEvent({ type: 'started', pid: 7 }), 1); setTimeout(() => onEvent({ type: 'output', base64: Buffer.from('hi').toString('base64') }), 2); return { id: request.id, done, cancel: async () => { ptyOp.cancelled += 1; return true; } }; }
      if (request.action === 'pty.input') return { id: request.id, done: Promise.reject(new Error('This terminal has closed.')), cancel: async () => false };
      return { id: request.id, done: Promise.resolve({ type: 'result' }), cancel: async () => false };
    } };
    const handle = await openDevicePty(fake, runner, { cols: 80, rows: 24 });
    let text = ''; handle.output.on('data', (c) => { text += c; });
    await until(() => text === 'hi');
    const activity = await handle.inspectActivity();
    assert.equal(activity.state, 'idle', 'dsh may close an unattended terminal');
    await handle.write('ls\n');
    assert.ok((await handle.inspectActivity()).revision > activity.revision, 'input and output move the revision');
    assert.deepEqual(await handle.done, { exitCode: null, signal: null });
    assert.doesNotMatch(text, /not delivered/);
    assert.equal(ptyOp.cancelled, 1, 'the hub operation is released');
  });

  await test('when the hub gives up on a terminal, the Mac is told to close it', async () => {
    const sent = [];
    let fail;
    const fake = { start: (_runner, request, { onEvent } = {}) => {
      sent.push(request.action);
      if (request.action === 'pty') { const done = new Promise((_r, reject) => { fail = reject; }); setTimeout(() => onEvent({ type: 'started', pid: 7 }), 1); return { id: request.id, done, cancel: async () => false }; }
      return { id: request.id, done: Promise.resolve({ type: 'result' }), cancel: async () => false };
    } };
    const handle = await openDevicePty(fake, runner, { cols: 80, rows: 24 });
    fail(new Error('Mac mini did not confirm a result in time.'));
    await assert.rejects(handle.done, /did not confirm/);
    assert.deepEqual(sent, ['pty', 'cancel']);
  });

  await test('closing a terminal on an unreachable Mac still ends it', async () => {
    const fake = { start: (_runner, request, { onEvent } = {}) => {
      if (request.action === 'pty') { setTimeout(() => onEvent({ type: 'started', pid: 7 }), 1); return { id: request.id, done: new Promise(() => {}), cancel: async () => true }; }
      return { id: request.id, done: Promise.reject(new Error('Mac mini is offline.')), cancel: async () => false };
    } };
    const handle = await openDevicePty(fake, runner, { cols: 80, rows: 24, stopMs: 50 });
    await handle.terminate();
    assert.deepEqual(await handle.done, { exitCode: null, signal: null });
  });

  // A hub stand-in whose pty starts at once; `emit` sends later events of that pty, as the Mac would.
  const activityHub = () => {
    const hubState = { emit: null, cancelled: 0 };
    hubState.start = (_runner, request, { onEvent } = {}) => {
      if (request.action === 'pty') {
        let end; const done = new Promise((r) => { end = r; });
        hubState.emit = onEvent; hubState.end = end;
        setTimeout(() => onEvent({ type: 'started', pid: 9 }), 1);
        return { id: request.id, done, cancel: async () => { hubState.cancelled += 1; end({ type: 'result', status: 'cancelled', exitCode: null }); return true; } };
      }
      return { id: request.id, done: Promise.resolve({ type: 'result' }), cancel: async () => false };
    };
    return hubState;
  };

  await test('activity events from the Mac make a terminal busy, and idle again', async () => {
    const fake = activityHub();
    const handle = await openDevicePty(fake, runner, { cols: 80, rows: 24 });
    fake.emit({ type: 'activity', busy: false }); // the first one, right after started
    const first = await handle.inspectActivity();
    assert.equal(first.state, 'idle');
    fake.emit({ type: 'activity', busy: true });
    const busy = await handle.inspectActivity();
    assert.equal(busy.state, 'busy', 'a quiet program in the foreground is busy');
    assert.ok(busy.revision > first.revision, 'a change of activity moves the revision');
    fake.emit({ type: 'output', base64: Buffer.from('x').toString('base64') });
    assert.equal((await handle.inspectActivity()).state, 'busy', 'output does not end busy');
    const before = (await handle.inspectActivity()).revision;
    fake.emit({ type: 'activity', busy: true });
    assert.equal((await handle.inspectActivity()).revision, before, 'a repeated state is not a change');
    fake.emit({ type: 'activity', busy: 'yes' });
    assert.equal((await handle.inspectActivity()).state, 'busy', 'a malformed event is ignored');
    fake.emit({ type: 'activity', busy: false });
    const idle = await handle.inspectActivity();
    assert.equal(idle.state, 'idle'); assert.ok(idle.revision > before);
    fake.emit({ type: 'activity', busy: true });
    fake.end({ type: 'result', exitCode: 0 });
    await handle.done;
    assert.equal((await handle.inspectActivity()).state, 'idle', 'an exited terminal is not busy');
  });

  await test('dsh\'s retention never reclaims a terminal running a quiet program, and reclaims it once idle', async () => {
    // dsh's own TerminalRetention (not exported): taken from the cleanup its real spawn makes
    // when an allocation is aborted after the shell started.
    let Retention;
    const owner = { closedIds: new Set(), allocations: new Map() };
    const probe = { pid: 1, output: new PassThrough(), done: new Promise(() => {}), inspectActivity: async () => ({ state: 'idle', revision: 0 }), terminate: async () => { Retention = owner.allocations.get('probe').cleanup.constructor; } };
    const controller = Object.assign(Object.create(TerminalController.prototype), { config: { disposeGraceMs: 1000, scrollback: 100, maxBufferedBytes: 1e6, unattendedTimeoutMs: 0, activityPollIntervalMs: 1000, cleanupRetryMs: 1000 }, changed() {}, ctx: { logger: { error() {}, warn() {} } } });
    const agent = { id: 'a', ctx: { get: (k) => k === 'subprocess' ? { spawnTerminal: async () => probe } : k === 'sandboxPolicy' ? {} : k === 'workingDirectory' ? {} : undefined } };
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(TerminalController.prototype.spawn.call(controller, agent, owner, 'probe', async () => ({ info: { id: 'probe', cwd: '/', cols: 80, rows: 24 }, argv: ['sh'], env: {} }), aborted.signal));
    assert.equal(typeof Retention, 'function');

    const policy = { unattendedTimeoutMs: 150, activityPollIntervalMs: 20, cleanupRetryMs: 1000 };
    const watch = async (events) => {
      const fake = activityHub(), handle = await openDevicePty(fake, runner, { cols: 80, rows: 24 });
      for (const event of events) fake.emit(event);
      const state = { closed: false };
      state.retention = new Retention(policy, () => handle.inspectActivity(), async () => { state.closed = true; await handle.terminate(); }, () => {});
      return { fake, handle, state };
    };
    const quiet = await watch([{ type: 'activity', busy: false }, { type: 'activity', busy: true }]);
    const old = await watch([]); // a Mac without activity events: round-1 behaviour
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(quiet.state.closed, false, 'busy for four times the unattended timeout, still open');
    assert.equal(old.state.closed, true, 'without activity events an unwatched terminal is reclaimed');
    quiet.fake.emit({ type: 'activity', busy: false });
    await until(() => quiet.state.closed, 3000);
    assert.equal(quiet.fake.cancelled, 1, 'reclaiming closes the shell on the Mac');
  });

  await test('ssh terminal arguments keep the hardened options', () => {
    const argv = sshTerminalArgv({ host: 'h.test', user: 'u', root: "/w/it's", port: 2222 });
    assert.ok(argv.includes('StrictHostKeyChecking=yes')); assert.ok(argv.includes('BatchMode=yes'));
    assert.equal(argv.at(-1), `cd '/w/it'\\''s' && exec "\${SHELL:-/bin/bash}" -l`);
    assert.equal(remoteTerminalSubprocess({ runner, hub }).spawnTerminal.length, 1);
  });
} finally {
  running = false;
  await device.catch(() => {});
  for (const { child } of shells.values()) child.kill('SIGKILL');
  await rm(root, { recursive: true, force: true });
}
