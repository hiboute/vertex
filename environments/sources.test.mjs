// node --test environments/sources.test.mjs: a new session from a Git source (`git` on start and
// bind). GitHub is a folder of bare repositories (git's url.insteadOf in this test's HOME), the
// "Mac" a device hub whose operations run in this machine's worker (runtime-tools/worker.py)
// rooted where the Mac would root them, so every real script runs; only the polling link is left out.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'env-git-')));
const ident = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const serverHome = join(base, 'server'), macRoot = join(base, 'mac', 'work'), hub0 = join(base, 'gh');
mkdirSync(serverHome, { recursive: true }); mkdirSync(macRoot, { recursive: true });
for (const k of ['GITHUB_TOKEN', 'GH_TOKEN']) delete process.env[k];
process.env.HOME = serverHome; process.env.DSH_HOME = join(serverHome, '.dsh'); process.env.GIT_CONFIG_NOSYSTEM = '1';
for (const [k, v] of Object.entries(ident)) process.env[k] = v;
// github.com is this folder: https://github.com/acme/app.git is <base>/gh/acme/app.git.
writeFileSync(join(serverHome, '.gitconfig'), `[url "file://${hub0}/"]\n\tinsteadOf = https://github.com/\n[protocol "file"]\n\tallow = always\n`);
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
{
	const bare = join(hub0, 'acme', 'app.git');
	execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
	const seed = join(base, 'seed');
	execFileSync('git', ['clone', '-q', bare, seed], { stdio: 'ignore' });
	writeFileSync(join(seed, 'README.md'), 'app\n'); git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'init'); git(seed, 'push', '-q', 'origin', 'HEAD:main');
	git(seed, 'checkout', '-qb', 'feat/x'); writeFileSync(join(seed, 'x.txt'), 'x\n'); git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'x'); git(seed, 'push', '-q', 'origin', 'feat/x');
}

const { startOperation } = await import('../runtime-tools/runner.js');
const { apply, checkGit, modesOf, view, workBranch } = await import('./index.js');

const services = new Map(), routes = new Map(), hooks = new Map();
const chosen = [], expected = [];
let forgotten = 0;
// runtime-tools' service as environments uses it: the worker on each runner, and the Mac sandbox scripts.
const sandbox = await import('../runtime-tools/sandbox.js');
services.set('vertexRuntime', { runners: { start: startOperation, sandbox: { containerName: sandbox.containerName, createScript: sandbox.createScript, removeScript: sandbox.removeScript, image: () => sandbox.sandboxImage() } } });
services.set('vertexBranches', { choose: async (sessionId, choice, path) => { chosen.push({ sessionId, choice, path }); return choice; }, expect: async (path, choice) => { expected.push({ path, choice }); }, forget: async () => { forgotten++; } });
const workspaces = [];
services.set('workspaceRegistry', { list: () => workspaces, create: (path, title) => { const w = { id: `w${workspaces.length}`, path, title }; workspaces.push(w); return w; } });
const mac = { id: 'mac-mini', name: 'Mac mini', roots: [join(base, 'mac')], folders: [], platform: 'macOS', online: true };
const ops = [], dockerRuns = [];
const hub = {
	list: () => [mac],
	start: (runner, request, options) => {
		assert.equal(runner.kind, 'device');
		ops.push(request);
		// No Docker here: the container of a Mac sandbox is said made.
		if (request.action === 'exec' && /docker /.test(request.command)) {
			dockerRuns.push(request.command);
			options?.onEvent?.({ type: 'stdout', text: 'ready\n' });
			return { id: request.id, done: Promise.resolve({ status: 'done', exitCode: 0 }), cancel: async () => false };
		}
		return startOperation({ kind: 'server', root: request.root }, request, options);
	},
};
apply({
	connection: { fetch: { register: (r) => routes.set(r.path, r) } },
	on: (name, fn) => { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); },
	inject: (_n, fn) => fn({ shellEnv: { register() {} } }),
	get: (k) => { if (!services.has(k)) throw new Error(`no ${k}`); return services.get(k); },
	provide: (k, v) => services.set(k, v),
}, { hub });
const call = async (path, body) => {
	const response = await routes.get(path.split('?')[0]).fetch(new Request(`http://x${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
	return { status: response.status, body: await response.json() };
};
const state = async () => (await call('/api/environments/state')).body;

test('checkGit: repo forms, branch names, newBranch true by default', () => {
	assert.equal(checkGit(undefined), null);
	assert.deepEqual(checkGit({ repo: 'https://github.com/acme/app.git' }), { repo: 'acme/app', branch: null, newBranch: true });
	assert.deepEqual(checkGit({ repo: 'acme/app', branch: 'feat/x', newBranch: false }), { repo: 'acme/app', branch: 'feat/x', newBranch: false });
	assert.throws(() => checkGit({ repo: 'nope' }), /git.repo must be owner\/repo/);
	assert.throws(() => checkGit({ repo: 'acme/app', branch: 'a;rm -rf' }), /git.branch must be a branch name/);
	assert.throws(() => checkGit({ repo: 'acme/app', branch: '../x' }), /branch name/);
	assert.throws(() => checkGit({ repo: 'acme/app', newBranch: 'yes' }), /true or false/);
	assert.throws(() => checkGit('acme/app'), /git must be/);
	assert.equal(workBranch('Fix the Safari export!', 'sess-1234567890'), 'vertex/fix-the-safari-export');
	assert.equal(workBranch('', 'sess-1234567890'), 'vertex/sess1234');
});

test('modes: folder and git where files persist, git only on the Coder dev box, sandboxes and repositories', async () => {
	assert.deepEqual(modesOf({ kind: 'server' }), ['folder', 'git']);
	assert.deepEqual(modesOf({ kind: 'device' }), ['folder', 'git']);
	assert.deepEqual(modesOf({ kind: 'ssh' }), ['folder', 'git']);
	assert.deepEqual(modesOf({ kind: 'ssh', managed: { by: 'coder' } }), ['git']);
	assert.deepEqual(modesOf({ kind: 'device', sandbox: { key: 'k' } }), ['git']);
	assert.deepEqual(modesOf({ kind: 'repos' }), ['git']);
	assert.deepEqual(view({ id: 'e', name: 'R', kind: 'repos', repos: ['a/b'], folders: [], env: '', setup: '' }).modes, ['git']);
	const made = await call('/api/environments/act', { action: 'create', environment: { name: 'Box', kind: 'ssh', ssh: { host: 'box.lan', user: 'me', root: '/srv/app' } } });
	const s = await state();
	assert.deepEqual(s.environments.find((e) => e.id === made.body.environment.id).modes, ['folder', 'git']);
	assert.deepEqual(s.defaultModes, ['folder', 'git']);
	assert.deepEqual(s.recentRepos, []);
});

// The session's first message: every agent/pre-step hook, as dsh runs them.
const firstMessage = async (id, cwd = '/x', title = '') => {
	const list = hooks.get('agent/pre-step');
	const payload = { agent: { session: { header: { id, cwd, title } } }, turn: 1, step: 1, signal: new AbortController().signal };
	const run = (i) => (i >= list.length ? Promise.resolve({ kind: 'continue', messages: [] }) : list[i](payload, () => run(i + 1)));
	return run(0);
};
const preparing = async (sessionId) => (await call(`/api/environments/session?sessionId=${sessionId}`)).body.preparing;

test('Cloud, Default with git: nothing is cloned at pick, the first message clones it and sets the branch pick', async () => {
	const clone = join(serverHome, 'repos', 'acme', 'app');
	const { status, body } = await call('/api/environments/start', { git: { repo: 'acme/app', branch: 'feat/x' } });
	assert.equal(status, 200, body.error);
	assert.equal(body.environment, null);
	assert.equal(body.path, clone);
	assert.deepEqual(body.cloned, []);
	assert.deepEqual(body.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: clone });
	assert.equal(workspaces.at(-1).path, clone, 'its folder opens as the workspace');
	assert.equal(existsSync(join(clone, '.git')), false, 'not cloned at pick');
	// Bound with the session: still nothing cloned, the first message waits for it.
	const bound = await call('/api/environments/bind', { sessionId: 's-cloud', id: null, git: { repo: 'acme/app', branch: 'feat/x', newBranch: false } });
	assert.equal(bound.body.binding, null);
	assert.equal(existsSync(join(clone, '.git')), false);
	assert.deepEqual(await preparing('s-cloud'), { step: 'waiting', repo: 'acme/app', place: null, error: null });
	const before = chosen.length;
	await firstMessage('s-cloud', clone);
	assert.equal(git(clone, 'rev-parse', '--verify', 'origin/feat/x').length, 40, 'cloned at the first message');
	assert.deepEqual(chosen.slice(before), [{ sessionId: 's-cloud', choice: { mode: 'existing', branch: 'feat/x' }, path: clone }]);
	assert.equal(await preparing('s-cloud'), null);
	await firstMessage('s-cloud', clone);
	assert.equal(chosen.length, before + 1, 'once');
	// A start without a session id: the next session in that folder takes it, on the default branch.
	await call('/api/environments/start', { git: { repo: 'acme/app', newBranch: false } });
	await firstMessage('s-cloud2', clone);
	assert.deepEqual(chosen.at(-1), { sessionId: 's-cloud2', choice: { mode: 'existing', branch: 'main' }, path: clone });
	// A branch that is not there: said at the first message, to the session.
	await call('/api/environments/bind', { sessionId: 's-cloud3', id: null, git: { repo: 'acme/app', branch: 'nope' } });
	const failed = await firstMessage('s-cloud3', clone);
	assert.match(failed.messages.at(-1).content[0].text, /could not be cloned: acme\/app has no branch nope\./);
	assert.equal((await preparing('s-cloud3')).error, 'acme/app has no branch nope.');
	// Switched back to Folder before sending: nothing is cloned for it.
	await call('/api/environments/bind', { sessionId: 's-cloud4', id: null, git: { repo: 'acme/app' } });
	await call('/api/environments/bind', { sessionId: 's-cloud4', id: null });
	const n = chosen.length;
	await firstMessage('s-cloud4', '/elsewhere');
	assert.equal(chosen.length, n);
	// Old clients: repos keeps working unchanged.
	const old = await call('/api/environments/start', { repos: ['acme/app'] });
	assert.equal(old.body.path, clone);
	assert.equal(old.body.git, undefined);
});

test('a server environment with git works in the clone, and its session gets the pick at its first message', async () => {
	const folder = join(base, 'srv-folder'); mkdirSync(folder);
	const made = (await call('/api/environments/act', { action: 'create', environment: { name: 'Srv', kind: 'server', folders: [{ path: folder, worktree: false }] } })).body.environment;
	const started = await call('/api/environments/start', { id: made.id, git: { repo: 'acme/app' } });
	assert.equal(started.body.path, join(serverHome, 'repos', 'acme', 'app'));
	assert.equal(started.body.environment.id, made.id);
	const bound = await call('/api/environments/bind', { sessionId: 's-srv', id: made.id, git: { repo: 'acme/app' } });
	assert.equal(bound.body.binding.git.repo, 'acme/app');
	await firstMessage('s-srv', started.body.path);
	assert.deepEqual(chosen.at(-1), { sessionId: 's-srv', choice: { mode: 'new', base: 'main' }, path: started.body.path });
	assert.equal((await call('/api/environments/session?sessionId=s-srv')).body.binding.git.branch, 'main');
});

test('a Mac with git: nothing runs there at pick but the check; the first message clones it and makes the session\'s worktree', async () => {
	const env = (await call('/api/environments/act', { action: 'device', device: { id: 'mac-mini', name: 'Mac mini', root: macRoot } })).body.environment;
	assert.deepEqual(env.modes, ['folder', 'git']);
	ops.length = 0;
	const started = await call('/api/environments/start', { id: env.id, git: { repo: 'acme/app', branch: 'feat/x' } });
	assert.equal(started.status, 200, started.body.error);
	const clone = join(macRoot, 'vertex-repos', 'acme', 'app');
	const trees = join(macRoot, 'vertex-worktrees', 'acme', 'app');
	assert.deepEqual(started.body.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: null });
	assert.match(started.body.pick, /^[0-9a-f-]{36}$/);
	assert.deepEqual(ops.map((o) => o.action), ['preflight'], 'no clone at pick');
	assert.equal(existsSync(clone), false);

	// A client that sends git only on start hands its pick token to bind: still nothing cloned.
	ops.length = 0;
	const bound = await call('/api/environments/bind', { sessionId: 'sess-mac-0001', id: env.id, title: 'Fix login', pick: started.body.pick });
	assert.equal(bound.status, 200, bound.body.error);
	assert.equal(ops.length, 0);
	assert.deepEqual(bound.body.binding.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: null, workBranch: null });
	assert.deepEqual(await preparing('sess-mac-0001'), { step: 'waiting', repo: 'acme/app', place: 'Mac mini', error: null });
	// The first message: cloned there, the session's own worktree on a new vertex/ branch.
	await firstMessage('sess-mac-0001');
	assert.equal(ops.length, 1);
	assert.match(ops[0].command, /git clone --quiet -- "https:\/\/github.com\/\$repo.git"/);
	assert.match(ops[0].command, /mode=worktree/);
	assert.match(ops[0].command, /work='vertex\/fix-login'/);
	const tree1 = join(trees, 'sess-mac-0001');
	assert.deepEqual((await call('/api/environments/session?sessionId=sess-mac-0001')).body.binding.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: tree1, workBranch: 'vertex/fix-login' });
	assert.equal(await preparing('sess-mac-0001'), null);
	assert.equal(git(tree1, 'branch', '--show-current'), 'vertex/fix-login');
	assert.equal(git(tree1, 'rev-parse', 'HEAD'), git(clone, 'rev-parse', 'origin/feat/x'), 'made from the picked branch');
	assert.equal(git(clone, 'branch', '--show-current'), 'main', 'the shared clone stays on its default branch');
	const runtime = await services.get('vertexEnvironments').runtimeForSession('sess-mac-0001', { id: 'sess-mac-0001', cwd: '/x' });
	assert.equal(runtime.runner.kind, 'device');
	assert.equal(runtime.runner.root, tree1, 'commands run in the session\'s worktree');

	// Another session, git sent on bind: its own worktree, the branch name taken gets a number; the first one is untouched.
	writeFileSync(join(tree1, 'wip.txt'), 'work in progress\n');
	await call('/api/environments/bind', { sessionId: 'sess-mac-0002', id: env.id, title: 'Fix login', git: { repo: 'acme/app', branch: 'feat/x' } });
	// Picked again before sending: only the last pick is cloned.
	const repick = await call('/api/environments/bind', { sessionId: 'sess-mac-0002', id: env.id, git: { repo: 'acme/app', branch: 'feat/x', newBranch: false } });
	assert.equal(repick.status, 200, repick.body.error);
	await firstMessage('sess-mac-0002');
	const second = (await call('/api/environments/session?sessionId=sess-mac-0002')).body.binding.git;
	assert.equal(second.workBranch, 'feat/x');
	assert.equal(second.path, join(trees, 'sess-mac-0002'));
	assert.equal(git(tree1, 'branch', '--show-current'), 'vertex/fix-login');
	assert.equal(git(tree1, 'status', '--porcelain'), '?? wip.txt');
	// A branch that is not there: said at the first message.
	await call('/api/environments/bind', { sessionId: 'sess-mac-0003', id: env.id, git: { repo: 'acme/app', branch: 'nope' } });
	const nope = await firstMessage('sess-mac-0003');
	assert.match(nope.messages.at(-1).content[0].text, /acme\/app has no branch nope\./);
	// A folder there that is another repository's clone is left alone.
	const other = join(macRoot, 'vertex-repos', 'acme', 'other');
	mkdirSync(other, { recursive: true }); git(other, 'init', '-q'); git(other, 'remote', 'add', 'origin', 'https://github.com/someone/else.git');
	await call('/api/environments/bind', { sessionId: 'sess-mac-0004', id: env.id, git: { repo: 'acme/other' } });
	const wrong = await firstMessage('sess-mac-0004');
	assert.match(wrong.messages.at(-1).content[0].text, /is a clone of https:\/\/github.com\/someone\/else.git, not acme\/other/);
});

test('a pick left at start never reaches a session that did not ask for it', async () => {
	const env = (await call('/api/environments/act', { action: 'device', device: { id: 'mac-mini', name: 'Mac mini', root: macRoot } })).body.environment;
	const started = await call('/api/environments/start', { id: env.id, git: { repo: 'acme/app' } });
	assert.ok(started.body.pick);
	// The person switched to Folder: start without git, bind without git.
	await call('/api/environments/start', { id: env.id });
	const folder = await call('/api/environments/bind', { sessionId: 'folder-session', id: env.id });
	assert.equal(folder.body.binding.git, undefined);
	assert.equal((await services.get('vertexEnvironments').runtimeForSession('folder-session', { id: 'folder-session', cwd: '/x' })).runner.root, macRoot);
	// A bind without the token, right after a git start, does not take it either.
	const again = await call('/api/environments/start', { id: env.id, git: { repo: 'acme/app' } });
	const plain = await call('/api/environments/bind', { sessionId: 'folder-session-2', id: env.id });
	assert.equal(plain.body.binding.git, undefined);
	// A later start replaces the pick: the first token is spent.
	await call('/api/environments/start', { id: env.id });
	assert.equal((await call('/api/environments/bind', { sessionId: 'folder-session-3', id: env.id, pick: again.body.pick })).body.binding.git, undefined);
	// In the cloud, a start without git drops the branch pick left for the next session.
	const forgot = forgotten;
	await call('/api/environments/start', { git: { repo: 'acme/app' } });
	await call('/api/environments/start', { repos: ['acme/app'] });
	assert.equal(forgotten, forgot + 1);
});

test('a Mac sandbox with git: a clone of its own beside the shared one; bind takes its own repository sent again, refuses another', async () => {
	const mac = (await call('/api/environments/act', { action: 'device', device: { id: 'mac-mini', name: 'Mac mini', root: macRoot } })).body.environment;
	let res = await call('/api/environments/start', { id: mac.id, sandbox: true, git: { repo: 'acme/app', branch: 'feat/x' } });
	for (let i = 0; i < 100 && res.body.sandbox?.state === 'creating'; i++) {
		await new Promise((r) => setTimeout(r, 50));
		res = await call('/api/environments/start', { sandbox: { key: res.body.sandbox.key } });
	}
	assert.equal(res.body.sandbox.state, 'ready', res.body.sandbox.error ?? '');
	const key = res.body.sandbox.key;
	const own = join(macRoot, 'vertex-worktrees', 'acme', 'app', key);
	assert.equal(git(own, 'branch', '--show-current'), `vertex/${key}`);
	assert.equal(git(own, 'config', '--get', 'remote.origin.url'), 'https://github.com/acme/app.git', 'origin is GitHub, not the shared clone');
	assert.equal(git(own, 'rev-parse', '--git-dir'), '.git', 'a clone of its own: the container sees all its git data');
	assert.match(dockerRuns.at(-1), new RegExp(own.replace(/[/.]/g, '\\$&')));
	const bound = await call('/api/environments/bind', { sessionId: 'sess-sbx', id: res.body.environment.id, git: { repo: 'acme/app', branch: 'feat/x', newBranch: true } });
	assert.equal(bound.status, 200, bound.body.error);
	assert.equal(bound.body.binding.sandbox, true);
	assert.deepEqual(bound.body.binding.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: own, workBranch: `vertex/${key}` });
	const other = await call('/api/environments/bind', { sessionId: 'sess-sbx', id: res.body.environment.id, git: { repo: 'acme/other' } });
	assert.equal(other.status, 400);
	assert.match(other.body.error, /keeps the repository it was made with/);
});

test('recentRepos: every git pick, newest first, one per repository, at most 8', async () => {
	const s = await state();
	assert.equal(s.recentRepos[0].repo, 'acme/app');
	assert.equal(s.recentRepos.filter((r) => r.repo === 'acme/app').length, 1);
	assert.ok(Date.parse(s.recentRepos[0].at) > 0);
	// Sandboxed picks too (a Coder provider that fails at once: the pick still counts).
	services.get('vertexEnvironments').manage('coder', { label: 'Coder' }).sandbox({ create: async () => { throw new Error('no Coder here'); }, remove: async () => {} });
	for (let i = 0; i < 9; i++) assert.equal((await call('/api/environments/start', { sandbox: true, git: { repo: `acme/r${i}` } })).status, 200);
	const after = await state();
	assert.equal(after.recentRepos.length, 8);
	assert.equal(after.recentRepos[0].repo, 'acme/r8');
	assert.equal(after.recentRepos[0].branch, null);
});

test('the Coder dev box with git: nothing made at pick, the session\'s own workspace gets the repository and its branch', async () => {
	const coder = services.get('vertexEnvironments').manage('coder', { label: 'Coder' });
	const devbox = await coder.upsert({ key: 'devbox', name: 'Coder dev box', ssh: { host: 'coder-devbox', user: 'coder', port: 2222, root: '/home/coder/workspace' } });
	assert.deepEqual(devbox.modes, ['git']);
	ops.length = 0;
	const started = await call('/api/environments/start', { id: devbox.id, git: { repo: 'acme/app', branch: 'feat/x' } });
	assert.equal(started.status, 200, started.body.error);
	assert.equal(started.body.deferred, true);
	assert.deepEqual(started.body.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: null });
	const bound = await call('/api/environments/bind', { sessionId: 'sess-coder-1', id: devbox.id, title: 'Add search', pick: started.body.pick });
	assert.deepEqual(bound.body.binding.git, { repo: 'acme/app', branch: 'feat/x', newBranch: true, path: null, workBranch: null });
	assert.equal(ops.length, 0, 'nothing runs anywhere before the first message');
	const firstStep = hooks.get('agent/pre-step').at(-1);
	await firstStep({ agent: { session: { header: { id: 'sess-coder-1', cwd: '/x' } } }, turn: 1, step: 1 }, async () => ({ kind: 'continue', messages: [] }));
	const stored = JSON.parse(readFileSync(join(process.env.DSH_HOME, 'environments', 'environments.json'), 'utf8'));
	const own = stored.environments.find((e) => e.sandbox?.from === devbox.id);
	assert.deepEqual(own.sandbox.repos, ['acme/app']);
	assert.equal(own.sandbox.git.work, 'vertex/add-search');
	assert.equal(own.sandbox.git.branch, 'feat/x');
});
