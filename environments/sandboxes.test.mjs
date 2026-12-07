// The lifecycle of sandboxes (sandboxes.js): made, followed, bound, deleted on archive, swept.
import assert from 'node:assert/strict';
import test from 'node:test';

import { cloneDirs, cloneScript, createSandboxes, UNBOUND_MS } from './sandboxes.js';
import { containerName, createScript, removeScript } from '../runtime-tools/sandbox.js';

const SSH = { host: 'coder-me-sbx-1', port: 2222, user: 'coder', root: '/home/coder/workspace', identityFile: '/home/node/.ssh/id_vertex_coder' };
const runnerOf = (e) => (e.kind === 'ssh' ? { kind: 'ssh', ssh: e.ssh } : { kind: 'device', device: { id: e.device.id, name: e.device.name }, root: e.device.root, ...(e.sandbox?.container ? { sandbox: { container: e.sandbox.container } } : {}) });

function fixture({ provider = true, operation, clock = { t: Date.parse('2026-12-01T00:00:00Z') } } = {}) {
  const data = { environments: [], sessions: {} };
  const store = { load: async () => data, save: async () => {}, writeEnv: async () => {}, dropEnv: async () => {} };
  const calls = [];
  const providers = new Map();
  let release;
  const gate = new Promise((r) => { release = r; });
  if (provider) {
    providers.set('coder', {
      label: 'Coder',
      create: async ({ key, repos, onStep }) => { calls.push(['create', key, repos]); onStep('Building'); onStep('Building', 'Starting workspace: docker_container.workspace[0]: Creating...'); await gate; return { ssh: SSH, workspace: `me/sbx-${key}` }; },
      remove: async ({ key }) => { calls.push(['remove', key]); },
    });
  }
  const ops = [];
  const op = operation ?? ((runner, request) => {
    ops.push({ runner, request });
    if (request.action === 'preflight') return { done: Promise.resolve({ ready: true, checks: [] }) };
    return { done: Promise.resolve({ status: 'done', exitCode: 0 }) };
  });
  const sandboxes = createSandboxes({ store, operation: (r, q, o) => { const s = op(r, q, o); s.done.then((res) => { if (q.action === 'exec' && /ready/.test(q.command)) o?.onEvent?.({ text: 'ready\n' }); return res; }, () => {}); return s; }, runnerOf, providers, githubToken: async () => 'tok', ready: async (env) => ({ environment: { id: env.id, name: env.name }, path: `/control/${env.id}`, workspaceId: 'w1' }), scripts: () => ({ containerName, createScript, removeScript, image: () => 'node:22-bookworm' }), image: () => 'node:22-bookworm', log: () => {}, now: () => clock.t });
  return { data, sandboxes, calls, ops, release, clock };
}

test('clone folders: the repository name, owner-repo when two share it', () => {
  assert.deepEqual(cloneDirs(['a/app', 'b/app', 'a/web']), ['a-app', 'b-app', 'web']);
  assert.deepEqual(cloneDirs(['a/app', 'b/app', 'c/a-app']), ['a-app', 'b-app', 'a-app-2'], 'never two alike');
  const script = cloneScript('/home/coder/workspace', ['acme/vertex-harness']);
  assert.match(script, /clone --quiet -- 'https:\/\/github.com\/acme\/vertex-harness.git' 'vertex-harness'/);
  assert.match(script, /VERTEX_GIT_TOKEN/, 'the token comes from the environment of the command');
});

test('a Coder sandbox is made in the background, cloned, then ready with its own root', async () => {
  const f = fixture();
  const first = await f.sandboxes.begin({ source: null, repos: ['acme/vertex-harness'], waitMs: 10 });
  assert.equal(first.sandbox.state, 'creating');
  assert.equal(first.environment, undefined);
  const env = f.data.environments[0];
  assert.equal(env.sandbox.via, 'coder');
  assert.equal(env.sandbox.provider, 'coder', 'known before the making ends, for a delete after a restart');
  assert.equal(env.name, 'vertex-harness (sandbox)');
  // The provider gets the session's repositories: the Coder plugin names the workspace after them.
  assert.deepEqual(f.calls.find((c) => c[0] === 'create')?.[2], ['acme/vertex-harness']);
  f.release();
  await f.sandboxes.jobs.get(first.sandbox.key);
  const done = await f.sandboxes.status(first.sandbox.key);
  assert.equal(done.sandbox.state, 'ready');
  assert.equal(done.workspaceId, 'w1');
  assert.equal(env.ssh.root, '/home/coder/workspace/vertex-harness');
  const clone = f.ops.find((o) => o.request.action === 'exec');
  assert.equal(clone.request.env.VERTEX_GIT_TOKEN, 'tok', 'the token rides in the environment, not the command');
  assert.doesNotMatch(clone.request.command, /tok\b/);
});

test('without a provider, only a Mac folder can be sandboxed', async () => {
  const f = fixture({ provider: false });
  await assert.rejects(f.sandboxes.begin({ source: null }), /Coder dev box plugin/);
  await assert.rejects(f.sandboxes.begin({ source: { id: 's', kind: 'server', folders: [], env: '', setup: '' } }), /cannot be sandboxed/);
  const mac = await f.sandboxes.begin({ source: { id: 'm', kind: 'device', device: { id: 'mac1', name: 'Mac mini', root: '/Users/me/app' }, env: 'A=1', setup: 'true' }, waitMs: 50 });
  assert.equal(mac.sandbox.state, 'ready');
  const env = f.data.environments[0];
  assert.equal(env.sandbox.container, `vertex-sbx-${mac.sandbox.key}`);
  assert.equal(env.env, 'A=1');
  // The container is made from the Mac itself, not through the container.
  const made = f.ops.find((o) => o.request.action === 'exec');
  assert.equal(made.runner.sandbox, undefined);
  assert.match(made.request.command, /docker run -d --name 'vertex-sbx-/);
});

test('archiving the session deletes its sandbox; the session then says it is gone', async () => {
  const f = fixture();
  const s = await f.sandboxes.begin({ source: null, waitMs: 10 });
  f.release();
  await f.sandboxes.jobs.get(s.sandbox.key);
  const env = f.data.environments[0];
  f.data.sessions.s1 = { envId: env.id, snapshot: structuredClone(env) };
  f.data.sessions.child = { envId: env.id, inherited: true };
  assert.equal(f.sandboxes.gone(env), undefined);
  await f.sandboxes.archived('child');
  assert.equal(env.sandbox.state, 'ready', 'a child session does not own the sandbox');
  await f.sandboxes.archived('s1');
  assert.equal(env.sandbox.state, 'deleted');
  assert.deepEqual(f.calls.filter((c) => c[0] === 'remove'), [['remove', s.sandbox.key]]);
  assert.match(f.sandboxes.gone(env), /deleted when the session was archived/);
});

test('the sweep deletes unbound sandboxes after an hour, retries failed deletes, and fails makings cut by a restart', async () => {
  const f = fixture();
  const s = await f.sandboxes.begin({ source: null, waitMs: 10 });
  f.release();
  await f.sandboxes.jobs.get(s.sandbox.key);
  const env = f.data.environments[0];
  await f.sandboxes.sweep();
  assert.equal(env.sandbox.state, 'ready', 'young: kept');
  f.clock.t += UNBOUND_MS + 1000;
  await f.sandboxes.sweep();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(env.sandbox.state, 'deleted');
  await f.sandboxes.sweep();
  assert.equal(f.data.environments.length, 0, 'a deleted, unbound sandbox is forgotten');

  // A making the harness lost (restart): failed, then deleted.
  f.data.environments.push({ id: 'x', name: 'x', kind: 'ssh', ssh: null, env: '', setup: '', sandbox: { key: 'abcdef', via: 'coder', state: 'creating', provider: 'coder' } });
  await f.sandboxes.sweep();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(f.data.environments.find((e) => e.id === 'x').sandbox.state, 'deleted');
});

test('a delete that cannot reach the Mac is kept and retried', async () => {
  let online = false;
  const f = fixture({ provider: false, operation: (runner, request) => {
    if (request.action === 'exec' && /echo removed/.test(request.command) && !online) return { done: Promise.reject(new Error('Mac mini is offline')) };
    return { done: Promise.resolve({ status: 'done', exitCode: 0 }) };
  } });
  const s = await f.sandboxes.begin({ source: { id: 'm', kind: 'device', device: { id: 'mac1', name: 'Mac mini', root: '/Users/me/app' }, env: '', setup: '' }, waitMs: 50 });
  assert.equal(s.sandbox.state, 'ready');
  const env = f.data.environments[0];
  assert.equal(await f.sandboxes.remove(s.sandbox.key, 'test'), false);
  assert.equal(env.sandbox.state, 'deleting');
  assert.match(env.sandbox.removeError, /offline/);
  online = true;
  await f.sandboxes.sweep();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(env.sandbox.state, 'deleted');
});

test('at most 12 live sandboxes', async () => {
  const f = fixture();
  f.release();
  for (let i = 0; i < 12; i++) await f.sandboxes.begin({ source: null, waitMs: 0 });
  await assert.rejects(f.sandboxes.begin({ source: null }), /already 12 sandboxes/);
});

test('a Coder sandbox whose plugin is not running is kept, to delete when it is back', async () => {
  const f = fixture({ provider: false });
  f.data.environments.push({ id: 'y', name: 'y', kind: 'ssh', ssh: null, env: '', setup: '', sandbox: { key: 'ghijkl', via: 'coder', state: 'ready', provider: 'coder' } });
  assert.equal(await f.sandboxes.remove('ghijkl', 'test'), false);
  const env = f.data.environments[0];
  assert.equal(env.sandbox.state, 'deleting');
  assert.match(env.sandbox.removeError, /not running/);
});

test('the Coder dev box as source: a workspace of the session\'s own, with its setup and variables', async () => {
  const f = fixture();
  const devbox = { id: 'd', kind: 'ssh', name: 'Coder dev box', ssh: SSH, repos: [], folders: [], env: 'A=1', setup: 'echo hi', managed: { by: 'coder', key: 'devbox' } };
  const a = await f.sandboxes.begin({ source: devbox, waitMs: 0 });
  const b = await f.sandboxes.begin({ source: devbox, waitMs: 0 });
  assert.notEqual(a.sandbox.key, b.sandbox.key, 'one workspace per session');
  const env = f.data.environments.find((e) => e.sandbox.key === a.sandbox.key);
  assert.equal(env.name, 'Coder dev box (sandbox)');
  assert.equal(env.sandbox.via, 'coder');
  assert.equal(env.sandbox.from, 'd');
  assert.equal(env.env, 'A=1');
  assert.equal(env.setup, 'echo hi');
  f.release();
  await Promise.all([f.sandboxes.jobs.get(a.sandbox.key), f.sandboxes.jobs.get(b.sandbox.key)]);
  assert.deepEqual(f.calls.filter(([c]) => c === 'create').length, 2);
});

// An operation that answers what gitPlaceScript prints: the branch picked and the one checked out.
const placing = (ops) => (runner, request, options) => {
  ops.push({ runner, request });
  if (request.action === 'preflight') return { done: Promise.resolve({ ready: true, checks: [] }) };
  if (request.action === 'exec' && /VERTEX_GIT /.test(request.command)) {
    const work = /work='([^']*)'/.exec(request.command)[1];
    const mode = /mode=(\w+)/.exec(request.command)[1];
    const where = mode === 'here' ? /dir='([^']*)'/.exec(request.command)[1] : /into='([^']*)'/.exec(request.command)[1];
    options?.onEvent?.({ text: `VERTEX_GIT feat/x ${work || 'feat/x'} ${where}\n` });
  }
  return { done: Promise.resolve({ status: 'done', exitCode: 0 }) };
};

test('a Coder sandbox with a Git source: that repository cloned, then a new vertex/ branch from the branch picked', async () => {
  const ops = [];
  const f = fixture({ operation: placing(ops) });
  const s = await f.sandboxes.begin({ source: null, repos: ['other/ignored'], git: { repo: 'acme/app', branch: 'feat/x', newBranch: true }, waitMs: 0 });
  f.release();
  await f.sandboxes.jobs.get(s.sandbox.key);
  const env = f.data.environments[0];
  assert.deepEqual(env.sandbox.repos, ['acme/app'], 'the Git source alone');
  assert.equal(env.ssh.root, '/home/coder/workspace/app');
  const execs = ops.filter((o) => o.request.action === 'exec');
  assert.match(execs[0].request.command, /clone --quiet -- 'https:\/\/github.com\/acme\/app.git' 'app'/);
  assert.match(execs[1].request.command, /dir='\/home\/coder\/workspace\/app'; repo='acme\/app'; branch='feat\/x'; work='vertex\/[0-9a-f]{12}'; mode=here/, 'the workspace is the session\'s own: checked out in place');
  assert.equal(execs[1].request.env.VERTEX_GIT_TOKEN, 'tok');
  assert.match(env.sandbox.git.workBranch, /^vertex\/[0-9a-f]{12}$/);
  const status = await f.sandboxes.status(s.sandbox.key);
  assert.deepEqual(status.sandbox.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, workBranch: env.sandbox.git.workBranch });
});

test('a Mac sandbox with a Git source: the shared clone under vertex-repos copied into a clone of its own, the only folder the container sees', async () => {
  const ops = [];
  const f = fixture({ provider: false, operation: placing(ops) });
  const s = await f.sandboxes.begin({ source: { id: 'm', kind: 'device', device: { id: 'mac1', name: 'Mac mini', root: '/Users/me' }, env: '', setup: '' }, git: { repo: 'acme/app', branch: null, newBranch: false, work: 'vertex/ignored' }, waitMs: 50 });
  await f.sandboxes.jobs.get(s.sandbox.key);
  const env = f.data.environments[0];
  assert.equal(env.name, 'app (sandbox on Mac mini)');
  const execs = ops.filter((o) => o.request.action === 'exec');
  assert.equal(execs[0].runner.sandbox, undefined, 'cloned from the Mac itself');
  const own = `/Users/me/vertex-worktrees/acme/app/${s.sandbox.key}`;
  assert.match(execs[0].request.command, /dir='\/Users\/me\/vertex-repos\/acme\/app'; repo='acme\/app'; branch=''; work=''; mode=clone; into='\/Users\/me\/vertex-worktrees\/acme\/app\/[0-9a-f]{12}'/);
  assert.equal(env.device.root, own);
  assert.ok(execs[1].request.command.includes(own), 'the container mounts the sandbox\'s own clone');
});

test('a Git source that cannot be placed fails the sandbox with the script\'s own sentence', async () => {
  const f = fixture({ provider: false, operation: (runner, request, options) => {
    if (request.action === 'exec' && /VERTEX_GIT /.test(request.command)) {
      options?.onEvent?.({ text: 'VERTEX_ERR acme/app has no branch nope.\n' });
      return { done: Promise.resolve({ status: 'done', exitCode: 3 }) };
    }
    return { done: Promise.resolve({ status: 'done', exitCode: 0 }) };
  } });
  const s = await f.sandboxes.begin({ source: { id: 'm', kind: 'device', device: { id: 'mac1', name: 'Mac mini', root: '/Users/me' }, env: '', setup: '' }, git: { repo: 'acme/app', branch: 'nope' }, waitMs: 50 });
  await f.sandboxes.jobs.get(s.sandbox.key);
  const status = await f.sandboxes.status(s.sandbox.key);
  assert.equal(status.sandbox.state, 'failed');
  assert.equal(status.sandbox.error, 'acme/app has no branch nope.');
});

test('progress: each step is kept once with its start time, the last log line goes with the current one', async () => {
  const { sandboxes, release } = fixture();
  const first = await sandboxes.begin({ source: null, repos: ['acme/infra'], waitMs: 20 });
  const s = first.sandbox;
  assert.equal(s.state, 'creating');
  assert.equal(s.step, 'Building');
  assert.equal(s.detail, 'Starting workspace: docker_container.workspace[0]: Creating...');
  assert.deepEqual(s.phases.map((p) => p.text), ['Making a Coder workspace', 'Building'], 'a repeated step is not a new one');
  assert.ok(s.phases.every((p) => !Number.isNaN(Date.parse(p.at))));
  assert.equal(s.startedAt, '2026-12-01T00:00:00.000Z', 'when the making began, for the elapsed time');
  release();
  await new Promise((r) => setTimeout(r, 50));
  const done = await sandboxes.status(s.key);
  assert.equal(done.sandbox.state, 'ready');
  assert.equal(done.sandbox.detail, null);
});
