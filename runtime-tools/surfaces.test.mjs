// The remote Files panel and terminal bind only to the dsh service shape they were tested
// with; any other shape is refused with a stated reason, never bound partly or silently.
import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkspaceFiles } from '@deepseek-ai/dsh-api-workspace-files';
import { TerminalController } from '@deepseek-ai/dsh-api-terminal-controller';
import { bindSurface, FILES_SURFACE, inspectSurface, remoteTerminals, remoteWorkspaceFiles, TERMINAL_SURFACE } from './surfaces.js';

const ORIGINAL = Symbol.for('cordis.original');
// What cordis hands out for a service: a proxy over the instance whose methods come back
// wrapped in an apply-only proxy, and whose cordis.original is the instance itself.
const cordisProxy = (instance) => new Proxy(instance, {
  get(target, key, receiver) {
    if (key === ORIGINAL) return target;
    const value = Reflect.get(target, key, receiver);
    return typeof value === 'function' ? new Proxy(value, { apply: (fn, self, args) => Reflect.apply(fn, self === receiver ? target : self, args) }) : value;
  },
});

class Files {
  constructor() { this.config = {}; }
  async list(scope, path, signal) { return `local list ${scope.sessionId}`; }
  async stat(scope, path, signal) { return 'local stat'; }
  async read(scope, path, range, signal) { return 'local read'; }
  async readBytes(scope, path, options, signal) { return 'local readBytes'; }
  async search(scope, request, signal) { return 'local search'; }
  changes(scope, path, signal) { return (async function* () { yield 'local changes'; })(); }
}
class Terminals {
  async create(agent, request, signal) { return this.allocate(agent, {}, 'id', async () => ({ info: {} }), signal); }
  async openForAgent(agent, request, signal) { return this.allocate(agent, {}, 'id', async () => ({ info: {} }), signal); }
  async allocate(agent, owner, id, prepare, signal) { return this.spawn(agent, owner, id, prepare, signal); }
  execution(agent) { return { subprocess: agent.ctx.get('subprocess') }; }
  async spawn(agent, owner, id, prepare, signal) { const launch = await prepare(signal); return { where: this.execution(agent).subprocess.spawnTerminal(launch) }; }
}
const agentFor = (id) => ({ id, session: { header: { id, cwd: '/data/control' } }, ctx: { get: (key) => (key === 'subprocess' ? { spawnTerminal: () => 'server' } : undefined) } });
const isRemote = async (id) => id.startsWith('mac');
const runtimeFor = async (id) => (id.startsWith('mac') ? { runner: { kind: 'device', device: { id: 'm', name: 'Mac' }, root: '/Users/me/app' } } : { runner: { kind: 'server' } });
const filesOverrides = () => remoteWorkspaceFiles({ runtimeFor, file: async () => ({ entries: [{ name: 'on-the-mac', type: 'file', size: 1 }] }), run: async () => ({ stdout: '', exitCode: 0 }) });

test('the installed dsh services have the shape surfaces.js binds to', () => {
  assert.deepEqual(inspectSurface(Object.create(WorkspaceFiles.prototype), FILES_SURFACE), []);
  assert.deepEqual(inspectSurface(Object.create(TerminalController.prototype), TERMINAL_SURFACE), []);
});

test('a matching service binds through the object cordis hands out, and unbinds', async () => {
  const instance = new Files(), service = cordisProxy(instance);
  const bound = bindSurface(service, FILES_SURFACE, filesOverrides(), isRemote);
  assert.equal(bound.state, 'bound');
  assert.deepEqual((await service.list({ sessionId: 'mac-1', workspaceRoot: '/data/control' }, '.')).entries.map((e) => e.name), ['on-the-mac']);
  assert.equal(await service.list({ sessionId: 'server-1', workspaceRoot: '/data/control' }, '.'), 'local list server-1');
  bound.undo();
  assert.equal(await service.list({ sessionId: 'mac-1', workspaceRoot: '/data/control' }, '.'), 'local list mac-1');
});

test('a missing method is refused, and the Files panel tells a remote session why', async () => {
  class Changed extends Files {}
  Changed.prototype.stat = undefined; // dsh renamed it
  const service = cordisProxy(new Changed());
  const result = bindSurface(service, FILES_SURFACE, filesOverrides(), isRemote);
  assert.equal(result.state, 'refused');
  assert.deepEqual(result.problems, ['workspaceFiles.stat() is missing']);
  assert.match(result.reason, /Files panel of Mac and SSH sessions is turned off: this dsh version changed workspaceFiles \(workspaceFiles\.stat\(\) is missing\)/);
  assert.equal(result.guarded, true);
  // Nothing of the remote listing was bound: a remote session gets the refusal, not the server folder.
  await assert.rejects(service.list({ sessionId: 'mac-1', workspaceRoot: '/data/control' }, '.'), (error) => error.code === 'workspace-file/unavailable' && error.isDSHRemoteError && /turned off/.test(error.message));
  await assert.rejects(service.changes({ sessionId: 'mac-1', workspaceRoot: '/data/control' }, '.', new AbortController().signal).next(), /turned off/);
  // Server sessions keep dsh's own panel.
  assert.equal(await service.list({ sessionId: 'server-1', workspaceRoot: '/data/control' }, '.'), 'local list server-1');
  assert.equal((await service.changes({ sessionId: 'server-1' }, '.').next()).value, 'local changes');
  result.undo();
  assert.equal(await service.list({ sessionId: 'mac-1', workspaceRoot: '/data/control' }, '.'), 'local list mac-1');
});

test('a changed parameter list is refused', () => {
  class Changed extends Files { async read(scope, path, range, encoding, signal) { return 'local read'; } }
  const result = bindSurface(cordisProxy(new Changed()), FILES_SURFACE, filesOverrides(), isRemote);
  assert.equal(result.state, 'refused');
  assert.deepEqual(result.problems, ['workspaceFiles.read() takes 5 parameters, not 4']);
});

test('a terminal path that no longer reaches spawn is refused, and the pane refuses remote sessions', async () => {
  // dsh moved the launch into another private method: an override of spawn would never run.
  class Changed extends Terminals { async allocate(agent, owner, id, prepare, signal) { return this.launch(agent, owner, id, prepare, signal); } async launch(...args) { return Terminals.prototype.spawn.apply(this, args); } }
  const service = cordisProxy(new Changed());
  const result = bindSurface(service, TERMINAL_SURFACE, remoteTerminals({ runtimeFor, hub: null }), isRemote);
  assert.equal(result.state, 'refused');
  assert.deepEqual(result.problems, ['terminalController: allocate() no longer calls spawn()']);
  assert.match(result.reason, /terminal of a Mac or SSH session would open on this server/);
  await assert.rejects(service.create(agentFor('mac-1'), {}, new AbortController().signal), (error) => error.code === 'terminal/unavailable' && /Terminal pane of Mac and SSH sessions is turned off/.test(error.message));
  assert.deepEqual(await service.create(agentFor('server-1'), {}, new AbortController().signal), { where: 'server' });
});

test('another method that starts terminal processes is refused', () => {
  class Changed extends Terminals { async respawn(agent) { return this.execution(agent).subprocess.spawnTerminal({}); } }
  const result = bindSurface(cordisProxy(new Changed()), TERMINAL_SURFACE, remoteTerminals({ runtimeFor, hub: null }), isRemote);
  assert.equal(result.state, 'refused');
  assert.deepEqual(result.problems, ['terminalController.respawn() starts terminal processes itself, outside spawn()']);
});

test('a service whose handed-out object does not reach the instance is refused', () => {
  const instance = new Files();
  // cordis.original names one object, but calls go to another.
  const service = new Proxy(new Files(), { get: (target, key, receiver) => (key === ORIGINAL ? instance : Reflect.get(target, key, receiver)) });
  const result = bindSurface(service, FILES_SURFACE, filesOverrides(), isRemote);
  assert.equal(result.state, 'refused');
  assert.match(result.problems[0], /does not reach the replaced list, stat, read, readBytes, search, changes/);
  assert.equal(result.guarded, false);
  assert.equal(Object.hasOwn(instance, 'list'), false, 'the instance was restored');
});

test('no service instance at all is refused, without guards', () => {
  const result = bindSurface(undefined, TERMINAL_SURFACE, remoteTerminals({ runtimeFor, hub: null }), isRemote);
  assert.deepEqual([result.state, result.guarded, result.problems], ['refused', false, ['dsh provides no terminalController service instance']]);
});
