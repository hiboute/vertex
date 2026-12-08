// node environments/test.mjs: .env parsing, export quoting, checks, the
// context note, and BASH_ENV end to end (a real bash sources the export file).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, checkEnvironment, contextNote, exportScript, foldersOf, githubToken, sidebarName, parseEnv, repoSlug } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
let n = 0;
const test = (name, fn) => {
	fn();
	n++;
	console.log(`ok ${n} ${name}`);
};

test('parseEnv: plain, export, comments, quotes, multiline, last wins', () => {
	const { vars, errors } = parseEnv([
		'NODE_ENV=production',
		'export GIT_AUTHOR_NAME=Your Name  # trailing comment',
		'',
		'# Multiline values: wrap in quotes',
		'CONFIG="key1=val1',
		'key2=val2"',
		"SINGLE='a \"b\" $HOME'",
		'ESC="tab\\n\\"q\\""',
		'NODE_ENV=dev',
	].join('\n'));
	assert.deepEqual(errors, []);
	assert.deepEqual(Object.fromEntries(vars), {
		GIT_AUTHOR_NAME: 'Your Name',
		CONFIG: 'key1=val1\nkey2=val2',
		SINGLE: 'a "b" $HOME',
		ESC: 'tab\n"q"',
		NODE_ENV: 'dev',
	});
});

test('parseEnv: errors for junk, unclosed quotes and DSH_ names', () => {
	const { errors } = parseEnv('just words\nA="open\nDSH_HOME=/x');
	assert.equal(errors.length, 2);
	assert.match(errors[0], /Line 1/);
	assert.match(errors[1], /A: missing closing/);
	assert.equal(parseEnv('DSH_X=1').errors.length, 1);
});

test('exportScript + bash-env.sh: values reach bash verbatim', () => {
	const dir = mkdtempSync(join(tmpdir(), 'env-test-'));
	const file = join(dir, 'e.sh');
	const vars = [['A', "it's $(echo nope) `x` \\ done"], ['B', 'two\nlines']];
	writeFileSync(file, exportScript(vars));
	// bash-env.sh is sourced explicitly: some hosts' bash wrappers replace
	// BASH_ENV; in the image it is the real BASH_ENV (checked in a live dsh).
	const script = join(here, 'bash-env.sh');
	const out = execFileSync('/bin/bash', ['-c', `. '${script}'; printf "%s|%s" "$A" "$B"`], { env: { PATH: '/usr/bin:/bin', DSH_ENVIRONMENT_FILE: file } }).toString();
	assert.equal(out, "it's $(echo nope) `x` \\ done|two\nlines");
	const none = execFileSync('/bin/bash', ['-c', `. '${script}'; printf "%s" "\${A:-unset}"`], { env: { PATH: '/usr/bin:/bin' } }).toString();
	assert.equal(none, 'unset');
});

test('bash-env.sh: per-person installs go to ~/.local, on PATH, and an environment wins', () => {
	const dir = mkdtempSync(join(tmpdir(), 'env-tools-'));
	const script = join(here, 'bash-env.sh');
	const run = (env) => execFileSync('/bin/bash', ['-c', `. '${script}'; printf "%s|%s|%s" "$NPM_CONFIG_PREFIX" "$PATH" "$COREPACK_ENABLE_DOWNLOAD_PROMPT"`], { env: { PATH: '/usr/bin:/bin', HOME: dir, ...env } }).toString().split('|');
	const [prefix, path, prompt] = run({});
	if (process.getuid?.() === 0) {
		assert.equal(prefix, '', 'root keeps the image prefix');
	} else {
		assert.equal(prefix, join(dir, '.local'));
		// Some hosts' bash adds its own entries after ours (nix); ours comes first, once.
		const bin = join(dir, '.local', 'bin');
		assert.equal(path.split(':')[0], bin);
		const file = join(dir, 'e.sh');
		writeFileSync(file, exportScript([['NPM_CONFIG_PREFIX', '/opt/custom']]));
		assert.equal(run({ DSH_ENVIRONMENT_FILE: file })[0], '/opt/custom');
		assert.equal(run({ PATH: `${bin}:/usr/bin:/bin` })[1].split(':').filter((p) => p === bin).length, 1, 'not added twice');
	}
	assert.equal(prompt, '0');
});

test('repoSlug accepts owner/repo, URLs and ssh remotes', () => {
	assert.equal(repoSlug('acme/infra'), 'acme/infra');
	assert.equal(repoSlug('https://github.com/acme/infra.git'), 'acme/infra');
	assert.equal(repoSlug('git@github.com:acme/infra.git'), 'acme/infra');
	assert.equal(repoSlug('../etc'), null);
	assert.equal(repoSlug('a/b/c'), null);
});

test('checkEnvironment: kinds, folders, repos, unavailable tabs explained', () => {
	const env = checkEnvironment({ name: ' App ', kind: 'server', folders: [{ path: '/srv/a', worktree: false }, '/srv/a', { path: '/srv/b' }], env: 'X=1', setup: '' });
	assert.equal(env.name, 'App');
	assert.deepEqual(env.folders, [{ path: '/srv/a', worktree: false }, { path: '/srv/b', worktree: true }]);
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'server', folders: ['relative'] }), /absolute/);
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'ssh' }), /SSH/);
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'remote' }), /kind must be one of/);
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'device' }), /Device/);
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'device', device: { id: 'mac-1', name: 'Mac', root: '/' } }), /other than \//);
	assert.deepEqual(checkEnvironment({ name: 'm', kind: 'device', device: { id: 'mac-1', name: ' Mac mini ', root: '/Users/me/app' } }).device, { id: 'mac-1', name: 'Mac mini', root: '/Users/me/app' });
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'repos', repos: ['nope'] }), /owner\/repo/);
	assert.throws(() => checkEnvironment({ name: 'x', kind: 'server', env: 'bad line' }), /Line 1/);
	assert.deepEqual(checkEnvironment({ name: 'r', kind: 'repos', repos: ['a/b', 'https://github.com/a/b'] }).repos, ['a/b']);
	assert.deepEqual(checkEnvironment({ setup: 'x' }, { partial: true }), { setup: 'x' });
});

test('foldersOf and contextNote', () => {
	const env = { name: 'R', kind: 'repos', repos: ['a/b', 'c/d'], folders: [], env: 'TOKEN=s3cret', setup: 'x' };
	const folders = foldersOf(env, '/h/repos');
	assert.deepEqual(folders.map((f) => f.path), ['/h/repos/a/b', '/h/repos/c/d']);
	const note = contextNote(env, folders, { status: 'failed', exitCode: 2, output: 'npm ERR!' });
	assert.match(note, /environment "R"/);
	assert.match(note, /\/h\/repos\/c\/d \(c\/d\)/);
	assert.match(note, /TOKEN/);
	assert.doesNotMatch(note, /s3cret/);
	assert.match(note, /exit code 2[\s\S]*npm ERR!/);
});

{
	const home = mkdtempSync(join(tmpdir(), 'env-gh-'));
	assert.equal(await githubToken({ DSH_HOME: home }), '');
	execFileSync('mkdir', ['-p', join(home, 'git-workspace')]);
	writeFileSync(join(home, 'git-workspace', 'github.json'), JSON.stringify({ token: 'stored' }));
	assert.equal(await githubToken({ DSH_HOME: home }), 'stored');
	assert.equal(await githubToken({ DSH_HOME: home, GH_TOKEN: ' fromenv ' }), 'fromenv');
	test('githubToken: environment first, then the git-workspace sign-in file', () => {});
}

test('sidebarName: a control folder is named like Claude\'s sidebar, never by its id', () => {
	assert.equal(sidebarName({ kind: 'device', name: 'x', device: { id: 'm', name: 'Mac mini', root: '/Users/me/GIT/Perso/rea' } }), 'rea · Mac mini');
	assert.equal(sidebarName({ kind: 'ssh', name: 'Box', ssh: { host: 'box.lan', user: 'deploy', port: 22, root: '/srv/app' } }), 'app · deploy@box.lan');
	assert.equal(sidebarName({ kind: 'server', name: 'Plain' }), 'Plain');
});

{
	// A plugin's environment (the Coder dev box): made and kept through manage().
	process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'env-managed-'));
	const provided = {}, routes = {};
	apply({
		get: (name) => { if (name === 'vertexRuntime') return {}; throw new Error(`no ${name}`); },
		inject: () => {},
		provide: (name, value) => { provided[name] = value; },
		on: () => {},
		connection: { fetch: { register: (r) => { routes[r.path] = r; } } },
	});
	const call = async (path, body) => (await routes[path].fetch(new Request('http://x' + path, { method: 'POST', body: JSON.stringify(body) }))).json();
	const coder = provided.vertexEnvironments.manage('coder', { label: 'Coder' });
	assert.throws(() => provided.vertexEnvironments.manage('Bad Id'), /plugin id/);
	const ssh = { host: 'coder-me-devbox', user: 'coder', port: 2222, root: '/home/coder/workspace' };
	const made = await coder.upsert({ key: 'me', name: 'Coder dev box', ssh });
	assert.equal(made.kind, 'ssh');
	assert.deepEqual(made.managed, { by: 'coder', label: 'Coder' });
	const again = await coder.upsert({ key: 'me', ssh: { ...ssh, port: 2223 } });
	assert.equal(again.id, made.id);
	assert.equal(again.ssh.port, 2223);
	assert.equal(again.name, 'Coder dev box');
	assert.equal((await coder.list()).length, 1);
	assert.equal((await provided.vertexEnvironments.manage('other').list()).length, 0);

	const blocked = await call('/api/environments/act', { action: 'update', id: made.id, environment: { ssh: { ...ssh, host: 'elsewhere' } } });
	assert.match(blocked.error, /kept by Coder/);
	const renamed = await call('/api/environments/act', { action: 'update', id: made.id, environment: { name: 'My box', env: 'A=1' } });
	assert.equal(renamed.environment.name, 'My box');
	// What the edit dialog sends for a managed environment: every field but kind and ssh.
	const dialog = await call('/api/environments/act', { action: 'update', id: made.id, environment: { name: 'My box', folders: [], repos: [], env: 'A=2', setup: 'echo hi' } });
	assert.equal(dialog.error, undefined);
	assert.equal(dialog.environment.setup, 'echo hi');
	assert.equal(dialog.environment.ssh.host, renamed.environment.ssh.host);

	const nobody = await call('/api/environments/start', { id: made.id });
	assert.match(nobody.error, /Coder is not running/);
	const stop = coder.prepare(async () => { throw new Error('Coder said no.'); });
	assert.match((await call('/api/environments/start', { id: made.id })).error, /Coder said no/);
	stop();
	let seen;
	coder.prepare(async (env) => { seen = env; return { ssh: { ...ssh, host: '127.0.0.1', port: 1 } }; });
	await call('/api/environments/start', { id: made.id }); // the preflight fails: nothing listens on port 1
	assert.equal(seen.id, made.id);
	assert.equal((await coder.list())[0].ssh.host, '127.0.0.1');

	// Deferred (the web picker): the session is bound at once; its first command makes the box ready
	// (one prepare for commands at once), and the session's copy of where it is follows.
	let prepares = 0, release;
	coder.prepare(async () => { prepares++; await new Promise((r) => { release = r; }); return { ssh: { ...ssh, host: '127.0.0.2', port: 1 } }; });
	const deferred = await call('/api/environments/start', { id: made.id, defer: true });
	assert.equal(deferred.error, undefined);
	assert.equal(deferred.deferred, true);
	assert.equal(prepares, 0);
	await call('/api/environments/bind', { sessionId: 's-defer', id: made.id });
	const header = { id: 's-defer', cwd: '/x' };
	const first = provided.vertexEnvironments.readyForSession('s-defer', header);
	const second = provided.vertexEnvironments.readyForSession('s-defer', header);
	await new Promise((r) => setTimeout(r, 20));
	assert.equal(prepares, 1);
	release();
	await assert.rejects(first, /./); // the preflight fails: nothing listens on port 1
	await assert.rejects(second, /./);
	assert.equal((await provided.vertexEnvironments.runtimeForSession('s-defer', header)).runner.ssh.host, '127.0.0.2');

	assert.equal(await coder.remove('me'), true);
	assert.equal(await coder.remove('me'), false);
	assert.equal((await coder.list()).length, 0);
	test('manage: a plugin keeps its environment, prepares it on start, the person cannot move it', () => {});
}

{
	// The Coder dev box with a sandbox provider: each session gets a workspace of its own, made
	// when its first message is sent, and the first answer waits for it.
	process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'env-own-'));
	const provided = {}, routes = {}, hooks = {};
	apply({
		get: (name) => { if (name === 'vertexRuntime') return {}; throw new Error(`no ${name}`); },
		inject: () => {},
		provide: (name, value) => { provided[name] = value; },
		on: (event, fn) => { (hooks[event] ??= []).push(fn); },
		connection: { fetch: { register: (r) => { routes[r.path] = r; } } },
	});
	const call = async (path, body) => (await routes[path].fetch(new Request('http://x' + path, { method: 'POST', body: JSON.stringify(body) }))).json();
	const coder = provided.vertexEnvironments.manage('coder', { label: 'Coder' });
	const ssh = { host: 'coder-devbox', user: 'coder', port: 2222, root: '/home/coder/workspace' };
	const devbox = await coder.upsert({ key: 'devbox', name: 'Coder dev box', ssh });
	let prepares = 0;
	coder.prepare(async () => { prepares++; return {}; });
	const made = [], removed = [];
	let finish;
	const building = new Promise((r) => { finish = r; });
	coder.sandbox({
		// Nothing listens on port 1: the workspace's check fails once made.
		create: async ({ key }) => { made.push(key); await building; return { ssh: { ...ssh, host: '127.0.0.1', port: 1 } }; },
		remove: async ({ key }) => { removed.push(key); },
	});
	// Picked, from any app: nothing is made yet, not even the shared dev box.
	const picked = await call('/api/environments/start', { id: devbox.id });
	assert.equal(picked.error, undefined);
	assert.equal(picked.deferred, true);
	assert.equal(prepares, 0);
	assert.equal(made.length, 0);
	const withRepos = await call('/api/environments/bind', { sessionId: 's1', id: devbox.id, repos: ['acme/infra', 'https://github.com/acme/vertex-harness'] });
	assert.deepEqual(withRepos.binding.repos, ['acme/infra', 'acme/vertex-harness']);
	assert.equal(withRepos.binding.managed, true);
	assert.match((await call('/api/environments/bind', { sessionId: 's1', id: devbox.id, repos: ['not a repo'] })).error, /owner\/repo/);
	await call('/api/environments/bind', { sessionId: 's1', id: devbox.id, repos: ['acme/infra'] });
	await call('/api/environments/bind', { sessionId: 's2', id: devbox.id });

	const firstStep = hooks['agent/pre-step'].at(-1);
	const stepOf = (id) => firstStep({ agent: { session: { header: { id, cwd: '/x' } } }, turn: 1, step: 1 }, async () => ({ kind: 'continue', messages: [] }));
	const one = stepOf('s1'), two = stepOf('s2');
	let answered = false;
	void one.then(() => { answered = true; });
	// Both makings start without waiting for each other; a loaded machine may take a while to reach them.
	for (const end = Date.now() + 10_000; made.length < 2 && Date.now() < end;) await new Promise((r) => setTimeout(r, 10));
	assert.equal(made.length, 2, 'one workspace per session');
	assert.notEqual(made[0], made[1]);
	assert.equal(answered, false, 'the first answer waits for the workspace');
	finish();
	const [d1, d2] = await Promise.all([one, two]);
	const note = d1.messages.at(-1).content[0].text;
	assert.match(note, /Coder workspace of its own, which could not be made/);
	assert.match(note, /Do not run commands/);
	assert.match(d2.messages.at(-1).content[0].text, /could not be made/);
	// Each session is bound to its own workspace; its commands say it is gone rather than reach the shared dev box.
	const r1 = await provided.vertexEnvironments.runtimeForSession('s1', { id: 's1', cwd: '/x' });
	const r2 = await provided.vertexEnvironments.runtimeForSession('s2', { id: 's2', cwd: '/x' });
	assert.equal(r1.environment.sandbox.via, 'coder');
	assert.notEqual(r1.environment.id, r2.environment.id);
	assert.notEqual(r1.environment.id, devbox.id);
	assert.match(r1.runner.replaced, /could not be made/);
	assert.equal(r1.environment.name, 'infra (sandbox)', 'the repositories picked are cloned in its own workspace');
	assert.equal(r2.environment.name, 'Coder dev box (sandbox)');
	assert.equal(prepares, 0, 'the shared dev box is never started');
	test('the Coder dev box: a workspace per session, made at the first message, waited for', () => {});
}

{
	// A sandboxed session archived (its workspace deleted), then unarchived: a new workspace is made
	// at once, a command sent meanwhile waits for it, and the next step tells the agent. A session
	// unarchived before this existed gets one at its next command.
	process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'env-restore-'));
	const provided = {}, routes = {}, hooks = {};
	const archived = new Set();
	const registry = { get archivedSessionIds() { return [...archived]; }, list: () => [] };
	const ops = [];
	apply({
		get: (name) => { if (name === 'vertexRuntime') return {}; if (name === 'workspaceRegistry') return registry; throw new Error(`no ${name}`); },
		inject: () => {},
		provide: (name, value) => { provided[name] = value; },
		on: (event, fn) => { (hooks[event] ??= []).push(fn); },
		connection: { fetch: { register: (r) => { routes[r.path] = r; } } },
	}, { operation: (runner, request) => {
		ops.push({ runner, request });
		return { done: Promise.resolve(request.action === 'preflight' ? { ready: true, checks: [] } : { status: 'done', exitCode: 0 }) };
	} });
	const coder = provided.vertexEnvironments.manage('coder', { label: 'Coder' });
	const ssh = { host: 'coder-devbox', user: 'coder', port: 2222, root: '/home/coder/workspace' };
	const devbox = await coder.upsert({ key: 'devbox', name: 'Coder dev box', ssh });
	const made = [], removed = [];
	let gate = Promise.resolve();
	coder.sandbox({
		create: async ({ key }) => { made.push(key); await gate; return { ssh: { ...ssh, host: `coder-${key}` } }; },
		remove: async ({ key }) => { removed.push(key); },
	});
	const call = async (path, body) => (await routes[path].fetch(new Request('http://x' + path, { method: 'POST', body: JSON.stringify(body) }))).json();
	await call('/api/environments/bind', { sessionId: 'a1', id: devbox.id });
	await call('/api/environments/bind', { sessionId: 'a2', id: devbox.id });
	const header = (id) => ({ id, cwd: '/x' });
	const firstStep = hooks['agent/pre-step'].at(-1);
	const step = (hook, id, turn = 1) => hook({ agent: { session: { header: header(id) } }, turn, step: 1 }, async () => ({ kind: 'continue', messages: [] }));
	await step(firstStep, 'a1');
	await step(firstStep, 'a2');
	assert.equal(made.length, 2);
	const env = provided.vertexEnvironments;
	assert.equal((await env.readyForSession('a1', header('a1'))).runner.ssh.host, `coder-${made[0]}`);

	// Archived: deleted, and its commands say so.
	const settle = () => new Promise((r) => setTimeout(r, 30));
	archived.add('a1');
	hooks['workspace/session-archived'][0]({ sessionId: 'a1' });
	await settle();
	assert.deepEqual(removed, [made[0]]);
	assert.match((await env.runtimeForSession('a1', header('a1'))).runner.replaced, /deleted when the session was archived/);
	assert.match((await env.readyForSession('a1', header('a1'))).runner.replaced, /Unarchive the session/, 'still archived: not made again');

	// Unarchived: made again right away, without holding the unarchive.
	let open;
	gate = new Promise((r) => { open = r; });
	await hooks['workspace/session-unarchiving'][0]({ sessionId: 'a1' });
	archived.delete('a1');
	await settle();
	assert.equal(made.length, 3, 'a new workspace is being made');
	let ready = null;
	const waiting = env.readyForSession('a1', header('a1')).then((r) => { ready = r; });
	await settle();
	assert.equal(ready, null, 'a command waits for the new workspace');
	open();
	await waiting;
	assert.equal(ready.runner.replaced, undefined);
	assert.equal(ready.runner.ssh.host, `coder-${made[2]}`, 'the new workspace, not the deleted one');
	await settle();
	const noteHook = hooks['agent/pre-step'][0];
	const next = await step(noteHook, 'a1', 3);
	assert.match(next.messages.at(-1)?.content[0].text ?? '', /archived, which deleted its Coder workspace, then unarchived/);
	assert.equal((await step(noteHook, 'a1', 4)).messages.length, 0, 'told once');

	// a2: archived and unarchived before this existed (no unarchive event): its next command makes it.
	archived.add('a2');
	hooks['workspace/session-archived'][0]({ sessionId: 'a2' });
	await settle();
	archived.delete('a2');
	assert.equal(removed.length, 2);
	const lazy = await env.readyForSession('a2', header('a2'));
	assert.equal(made.length, 4);
	assert.equal(lazy.runner.ssh.host, `coder-${made[3]}`);
	assert.equal(lazy.runner.replaced, undefined);
	test('a sandboxed session unarchived: its workspace made again, at once or at its next command', () => {});
}

console.log(`${n} tests passed`);
