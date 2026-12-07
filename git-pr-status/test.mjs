/**
 * Tests for the git-pr-status Host half: `node test.mjs`.
 *
 * Drives the session route through a stub Cordis context, against a real git
 * clone in a temp folder and a stub GitHub API on loopback. No network.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = await mkdtemp(join(tmpdir(), 'gpr-'));
process.env.DSH_HOME = join(root, 'dsh');
process.env.HOME = root; // no global git credential helper in the test
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_ALLOW_PROTOCOL = 'file'; // `git fetch` of github.com fails at once, offline

// Stub GitHub: PR #7 on branch feat/x (open, then merged) for widgets, PR #10
// (draft), #12 and #13 on widgets3 for the ready and merge routes.
let merged = false;
let mergeable = true;
let draft7 = false;
let checkRuns = [{ status: 'completed', conclusion: 'success' }];
let statuses = [];
let checksError = false;
let draft10 = true;
let merged12 = false;
let merged13 = false;
let mergeFail = null;
let readyFail = null;
const calls = [];
const graphql = [];
const created = [];
const mergePuts = [];
const readyCalls = [];
const server = http.createServer(async (req, res) => {
	calls.push({ url: req.url, auth: req.headers.authorization ?? '' });
	const url = new URL(req.url, 'http://x');
	res.setHeader('content-type', 'application/json');
	// acme/att: #20 with a failed check and a review comment after the last push,
	// #21 green and quiet, #22 merged.
	const att = /^\/repos\/acme\/att\/(.+)$/.exec(url.pathname);
	if (att !== null) {
		const pullOf = (n, more = {}) => ({ number: n, title: `Pull ${n}`, html_url: `https://github.com/acme/att/pull/${n}`, state: 'open', merged_at: null, draft: false, user: { login: 'owner' }, updated_at: '2026-11-10T10:00:00Z', head: { ref: `b${n}`, sha: `att${n}` }, base: { ref: 'main' }, ...more });
		const answers = {
			'pulls/20': pullOf(20), 'pulls/21': pullOf(21), 'pulls/22': pullOf(22, { state: 'closed', merged_at: '2026-11-09T00:00:00Z' }),
			'commits/att20/check-runs': { check_runs: [{ name: 'test', conclusion: 'failure' }, { name: 'image', conclusion: 'success' }] },
			'commits/att20/status': { statuses: [{ context: 'deploy', state: 'error' }] },
			'commits/att21/check-runs': { check_runs: [{ name: 'test', conclusion: 'success' }] },
			'commits/att21/status': { statuses: [] },
			'commits/att20': { commit: { committer: { date: '2026-11-10T09:00:00Z' } } },
			'commits/att21': { commit: { committer: { date: '2026-11-10T09:00:00Z' } } },
			'pulls/20/reviews': [{ user: { login: 'codex' }, state: 'COMMENTED' }],
			'pulls/20/comments': [{ user: { login: 'codex' }, created_at: '2026-11-10T09:30:00Z' }, { user: { login: 'codex' }, created_at: '2026-11-10T08:00:00Z' }, { user: { login: 'owner' }, created_at: '2026-11-10T09:40:00Z' }],
			'pulls/21/reviews': [{ user: { login: 'pat' }, state: 'CHANGES_REQUESTED' }, { user: { login: 'pat' }, state: 'APPROVED' }],
			'pulls/21/comments': [],
		};
		if (att[1] in answers) res.end(JSON.stringify(answers[att[1]]));
		else { res.statusCode = 404; res.end('{}'); }
		return;
	}
	// acme/brs: the branch menu by repository (REST without a token, GraphQL with one).
	if (url.pathname === '/graphql' && req.method === 'POST') {
		let raw = '';
		for await (const chunk of req) raw += chunk;
		const { variables } = JSON.parse(raw);
		calls.pop(); // kept apart: the anonymous-calls check below is about the other routes
		graphql.push({ variables, auth: req.headers.authorization ?? '' });
		if (variables.name !== 'brs') { res.end(JSON.stringify({ data: { repository: null }, errors: [{ type: 'NOT_FOUND' }] })); return; }
		const node = (name, committedDate, pull = null) => ({ name, target: { committedDate }, associatedPullRequests: { nodes: pull ? [pull] : [] } });
		res.end(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main' }, refs: { nodes: [
			node('feat/new', '2026-12-01T10:00:00Z', { number: 9, state: 'OPEN', isDraft: true }),
			node('main', '2026-11-30T10:00:00Z'),
			node('feat/done', '2026-11-01T10:00:00Z', { number: 8, state: 'MERGED', isDraft: false }),
			node('feat/mid', '2026-11-15T10:00:00Z', { number: 6, state: 'OPEN', isDraft: false }),
		] } } } }));
		return;
	}
	const brs = /^\/repos\/acme\/brs(\/branches|\/pulls)?$/.exec(url.pathname);
	if (brs !== null) {
		if (brs[1] === undefined) res.end(JSON.stringify({ full_name: 'acme/brs', default_branch: 'main' }));
		else if (brs[1] === '/branches') res.end(JSON.stringify([{ name: 'feat/a' }, { name: 'main' }, { name: 'old' }]));
		else res.end(JSON.stringify([
			{ number: 5, state: 'open', draft: true, merged_at: null, head: { ref: 'feat/a', repo: { full_name: 'acme/brs' } } },
			{ number: 4, state: 'open', draft: false, merged_at: null, head: { ref: 'old', repo: { full_name: 'someone/brs' } } },
			{ number: 3, state: 'closed', draft: false, merged_at: '2026-01-01T00:00:00Z', head: { ref: 'old', repo: { full_name: 'acme/brs' } } },
		]));
		return;
	}
	const commitChecks = /^\/repos\/acme\/widgets3?\/commits\/(\w+)\/(check-runs|status)$/.exec(url.pathname);
	if (commitChecks !== null) {
		if (checksError) {
			res.statusCode = 500;
			res.end('{}');
			return;
		}
		if (commitChecks[2] === 'check-runs') res.end(JSON.stringify({ total_count: checkRuns.length, check_runs: checkRuns }));
		else res.end(JSON.stringify({ state: 'pending', statuses }));
		return;
	}
	if (req.method === 'POST' && url.pathname === '/repos/acme/widgets/pulls') {
		let raw = '';
		for await (const chunk of req) raw += chunk;
		const body = JSON.parse(raw);
		created.push({ body, auth: req.headers.authorization ?? '' });
		if (created.length > 1) {
			res.statusCode = 422;
			res.end(JSON.stringify({ message: 'Validation Failed', errors: [{ message: 'A pull request already exists for acme:feat/pr.' }] }));
			return;
		}
		res.end(JSON.stringify({
			number: 9, title: body.title, html_url: 'https://github.com/acme/widgets/pull/9',
			state: 'open', merged_at: null, draft: body.draft,
			head: { ref: body.head, sha: 'sha9' }, base: { ref: body.base },
		}));
		return;
	}
	if (url.pathname === '/repos/acme/widgets/pulls' && url.searchParams.get('head') === 'acme:feat/pr') {
		res.end(JSON.stringify(created.length > 0 ? [{ number: 9, title: 'Add the pr thing', html_url: 'https://github.com/acme/widgets/pull/9', state: 'open', draft: true, head: { ref: 'feat/pr' } }] : []));
		return;
	}
	if (url.pathname === '/repos/acme/widgets/pulls' && url.searchParams.get('head') !== null) {
		const head = url.searchParams.get('head');
		res.end(JSON.stringify(head === 'acme:feat/x' ? [{ number: 7 }] : []));
		return;
	}
	if (url.pathname === '/repos/acme/widgets/issues') {
		res.end(JSON.stringify([
			{ number: 3, title: 'Bug', html_url: 'https://github.com/acme/widgets/issues/3', labels: [{ name: 'bug' }], updated_at: '2026-11-07T00:00:00Z', body: 'x'.repeat(5000) },
			{ number: 7, title: 'Add x', pull_request: {} },
		]));
		return;
	}
	if (url.pathname === '/repos/acme/widgets/pulls' && url.searchParams.get('head') === null) {
		res.end(JSON.stringify([
			{ number: 7, title: 'Add x', html_url: 'https://github.com/acme/widgets/pull/7', head: { ref: 'feat/x', repo: { full_name: 'acme/widgets' } }, base: { ref: 'main' }, draft: false, updated_at: '2026-11-07T00:00:00Z', body: 'pr body' },
			{ number: 8, title: 'From a fork', head: { ref: 'patch-1', repo: { full_name: 'someone/widgets' } }, base: { ref: 'main' }, draft: true },
		]));
		return;
	}
	if (url.pathname === '/repos/acme/widgets/pulls/7') {
		res.end(JSON.stringify({
			number: 7, title: 'Add x', html_url: 'https://github.com/acme/widgets/pull/7',
			state: merged ? 'closed' : 'open', merged_at: merged ? '2026-11-07T00:00:00Z' : null,
			draft: draft7, head: { ref: 'feat/x', sha: 'sha7' }, base: { ref: 'main' },
			mergeable: merged ? null : mergeable, mergeable_state: merged ? 'unknown' : mergeable ? 'clean' : 'dirty',
		}));
		return;
	}
	if (url.pathname === '/repos/acme/widgets3/pulls' && url.searchParams.get('head') !== null) {
		const head = url.searchParams.get('head');
		const number = head === 'acme:feat/merge' ? 12 : head === 'acme:feat/other' ? 13 : head === 'acme:feat/draft' ? 10 : null;
		res.end(JSON.stringify(number === null ? [] : [{ number }]));
		return;
	}
	if (url.pathname === '/repos/acme/widgets3/pulls/10') {
		res.end(JSON.stringify({
			number: 10, title: 'Draft work', html_url: 'https://github.com/acme/widgets3/pull/10',
			state: 'open', merged_at: null, draft: draft10, head: { ref: 'feat/draft', sha: 'sha10' }, base: { ref: 'main' },
			mergeable: true, mergeable_state: 'clean',
		}));
		return;
	}
	if (url.pathname === '/repos/acme/widgets3/pulls/12') {
		res.end(JSON.stringify({
			number: 12, title: 'Add merge support', html_url: 'https://github.com/acme/widgets3/pull/12',
			state: merged12 ? 'closed' : 'open', merged_at: merged12 ? '2026-11-08T00:00:00Z' : null,
			draft: false, head: { ref: 'feat/merge', sha: 'sha12' }, base: { ref: 'main' },
			mergeable: merged12 ? null : mergeable, mergeable_state: merged12 ? 'unknown' : mergeable ? 'clean' : 'dirty',
		}));
		return;
	}
	if (url.pathname === '/repos/acme/widgets3/pulls/13') {
		res.end(JSON.stringify({
			number: 13, title: 'From another branch', html_url: 'https://github.com/acme/widgets3/pull/13',
			state: merged13 ? 'closed' : 'open', merged_at: merged13 ? '2026-11-08T00:00:00Z' : null,
			draft: false, head: { ref: 'feat/other', sha: 'sha13' }, base: { ref: 'main' },
			mergeable: merged13 ? null : true, mergeable_state: merged13 ? 'unknown' : 'clean',
		}));
		return;
	}
	if (req.method === 'POST' && url.pathname === '/repos/acme/widgets3/pulls/10/ready_for_review') {
		readyCalls.push({ path: url.pathname, method: req.method, auth: req.headers.authorization ?? '' });
		if (readyFail !== null) {
			res.statusCode = readyFail.status;
			res.end(JSON.stringify({ message: readyFail.message }));
			return;
		}
		draft10 = false;
		res.end(JSON.stringify({ number: 10, state: 'open', draft: false }));
		return;
	}
	const mergePull = /^\/repos\/acme\/widgets3\/pulls\/(12|13)\/merge$/.exec(url.pathname);
	if (req.method === 'PUT' && mergePull !== null) {
		let raw = '';
		for await (const chunk of req) raw += chunk;
		const body = JSON.parse(raw);
		mergePuts.push({ number: Number(mergePull[1]), body, auth: req.headers.authorization ?? '' });
		if (mergeFail !== null) {
			res.statusCode = mergeFail.status;
			res.end(JSON.stringify({ message: mergeFail.message }));
			return;
		}
		if (mergePull[1] === '12') merged12 = true;
		else merged13 = true;
		res.end(JSON.stringify({ merged: true, message: 'Pull Request successfully merged' }));
		return;
	}
	res.statusCode = 404;
	res.end('{}');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.GIT_PR_STATUS_GITHUB_API = `http://127.0.0.1:${server.address().port}`;

const { apply, repoFromRemote, summarize, firstWords, sweepWorktrees, createMemory, createPull, describe, pullAttention, repoBranches, repoSlugOf } = await import('./index.js');

const routes = new Map();
const hooks = new Map();
/** session id → working directory, as dsh's workingDirectory service keeps it */
const folders = new Map();
const moves = [];
const environmentBindings = new Map();
const provided = new Map();
apply({
	get: (name) => name === 'vertexEnvironments' ? { runtimeForSession: async (id) => environmentBindings.get(id) ?? { runner: { kind: 'server' }, environment: null } } : undefined,
	effect: () => () => {},
	provide: (name, value) => provided.set(name, value),
	on: (name, fn) => hooks.set(name, fn),
	connection: { fetch: { register: (route) => routes.set(route.path, route) } },
	workingDirectory: {
		get: (session) => folders.get(session.header.id) ?? session.header.cwd,
		set: async (agent, path) => {
			folders.set(agent.session.header.id, path);
			moves.push({ id: agent.session.header.id, path });
		},
	},
});
const preStep = hooks.get('agent/pre-step');
assert.ok(preStep, 'pre-step hook registered');
const route = routes.get('/api/git-pr-status/session');
assert.ok(route, 'session route registered');

const ask = async (sessionId, cwd) => {
	const q = new URLSearchParams({ sessionId, cwd });
	const response = await route.fetch(new Request(`http://127.0.0.1:3080/api/git-pr-status/session?${q}`));
	return { status: response.status, body: await response.json() };
};

const choose = async (body) => {
	const response = await routes.get('/api/git-pr-status/choice').fetch(new Request('http://127.0.0.1:3080/api/git-pr-status/choice', {
		method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
	}));
	return { status: response.status, body: await response.json() };
};

const branches = async (cwd) => {
	const response = await routes.get('/api/git-pr-status/branches').fetch(new Request(`http://127.0.0.1:3080/api/git-pr-status/branches?${new URLSearchParams({ cwd })}`));
	return response.json();
};

/** Run the pre-step hook as dsh does for a session's step. */
const step = async (id, cwd, { turn = 1, step: n = 1, text = 'Fix the Safari export button please', depth = 0 } = {}) => {
	const agent = { session: { header: { id, cwd, delegationDepth: depth } } };
	let nextCalled = false;
	await preStep({ agent, turn, step: n, messages: [{ role: 'user', content: [{ type: 'text', text }] }] }, () => {
		nextCalled = true;
	});
	assert.ok(nextCalled, 'the hook always calls next');
	return folders.get(id) ?? cwd;
};

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString().trim();
const repo = join(root, 'widgets');
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');

let passed = 0;
const test = async (name, fn) => {
	await fn();
	passed += 1;
	console.log(`PASS  ${name}`);
};

await test('remote URL forms', () => {
	assert.equal(repoFromRemote('https://github.com/acme/widgets.git'), 'acme/widgets');
	assert.equal(repoFromRemote('https://x-access-token:abc@github.com/acme/widgets'), 'acme/widgets');
	assert.equal(repoFromRemote('git@github.com:acme/widgets.git'), 'acme/widgets');
	assert.equal(repoFromRemote('ssh://git@github.com/acme/my.repo.git'), 'acme/my.repo');
	assert.equal(repoFromRemote('https://gitlab.com/acme/widgets.git'), null);
});

await test('summarize states', () => {
	assert.equal(summarize({ state: 'open', draft: true }, 'a/b', 1).state, 'draft');
	assert.equal(summarize({ state: 'closed', merged_at: 'x' }, 'a/b', 1).state, 'merged');
	assert.equal(summarize({ state: 'closed', merged_at: null }, 'a/b', 1).state, 'closed');
	assert.equal(summarize({ state: 'open' }, 'a/b', 1).state, 'open');
});

await test('bad parameters are rejected', async () => {
	assert.equal((await ask('', repo)).status, 400);
	assert.equal((await ask('s1', 'relative/path')).status, 400);
});

await test('folder that is not a git clone: no PR', async () => {
	const { status, body } = await ask('s0', root);
	assert.equal(status, 200);
	assert.equal(body.pr, null);
});

await test('on main with nothing remembered: no PR', async () => {
	const { body } = await ask('s1', repo);
	assert.equal(body.repo, 'acme/widgets');
	assert.equal(body.branch, 'main');
	assert.equal(body.pr, null);
});

await test('branch without a PR: no PR', async () => {
	git(repo, 'checkout', '-q', '-b', 'feat/none');
	const { body } = await ask('s2', repo);
	assert.equal(body.branch, 'feat/none');
	assert.equal(body.pr, null);
});

await test('branch with a PR: chip data', async () => {
	git(repo, 'checkout', '-q', '-b', 'feat/x');
	git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'Add x');
	const { body } = await ask('s3', repo);
	assert.deepEqual(body.pr, {
		number: 7, title: 'Add x', url: 'https://github.com/acme/widgets/pull/7', state: 'open', branch: 'feat/x',
		base: 'main', headSha: 'sha7', mergeable: true, mergeState: 'clean', conflicts: false,
		checks: { state: 'success', total: 1, failing: 0, pending: 0, url: 'https://github.com/acme/widgets/pull/7/checks' },
		merge: { method: 'squash', title: 'Add x', message: 'Add x' },
	});
	const saved = JSON.parse(await readFile(join(process.env.DSH_HOME, 'git-pr-status', 'sessions.json'), 'utf8'));
	assert.equal(saved.s3.number, 7);
});

await test('back on main: the remembered PR stays, and its state is live', async () => {
	git(repo, 'checkout', '-q', 'main');
	merged = true;
	await new Promise((r) => setTimeout(r, 10));
	const { body } = await ask('s3b', repo); // fresh answer cache key, same memory entry below
	assert.equal(body.pr, null, 'another session does not inherit it');
	// s3's cached answer expires after 10 s; use a different cwd spelling to skip the cache.
	const again = await ask('s3', `${repo}/`);
	assert.equal(again.body.pr.number, 7);
	assert.equal(again.body.pr.state, 'merged');
	assert.equal(again.body.pr.mergeable, null);
	assert.equal(again.body.pr.mergeState, '');
	assert.equal(again.body.pr.conflicts, false);
	assert.equal(again.body.pr.checks, null);
	assert.equal(again.body.pr.merge, null);
});

await test('first words of the first message make the branch slug', () => {
	assert.equal(firstWords([{ role: 'user', content: 'Fix the Safari export button, please!' }]), 'fix-the-safari-export-button');
	assert.equal(firstWords([{ role: 'user', content: [{ type: 'text', text: 'Éclair à la crème' }] }]), 'eclair-a-la-creme');
	assert.equal(firstWords([{ role: 'assistant', content: 'hi' }]), '');
	assert.equal(firstWords(undefined), '');
});

// Branch per session. origin is github.com (fetch fails offline), so fake its refs.
git(repo, 'checkout', '-q', 'main');
git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
git(repo, 'update-ref', 'refs/remotes/origin/feat/remote', 'HEAD');
git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

await test('branches route lists origin branches', async () => {
	const body = await branches(repo);
	assert.equal(body.repo, 'acme/widgets');
	assert.equal(body.defaultBranch, 'main');
	assert.deepEqual(body.branches.map((b) => b.name).sort(), ['feat/remote', 'main']);
	assert.deepEqual(await branches(root), { repo: null, branches: [] });
});

await test('choice route validates its input', async () => {
	assert.equal((await choose({ sessionId: 'c1', mode: 'new', base: 'bad..name' })).status, 400);
	assert.equal((await choose({ sessionId: 'c1', mode: 'existing', branch: '-x' })).status, 400);
	assert.equal((await choose({ sessionId: 'c1', mode: 'other' })).status, 400);
	assert.equal((await choose({ mode: 'none' })).status, 400);
	const ok = await choose({ sessionId: 'c1', mode: 'new', base: 'main' });
	assert.equal(ok.status, 200);
	const { body } = await ask('c1', repo);
	assert.deepEqual(body.pending, { mode: 'new', base: 'main' });
});

await test('new session with no choice: own branch from main in a worktree', async () => {
	const where = await step('n1', repo);
	assert.notEqual(where, repo);
	assert.ok(where.startsWith(join(repo, '.agents', 'worktrees')));
	assert.match(git(where, 'branch', '--show-current'), /^harness\/fix-the-safari-export-button-[0-9a-f]{4}$/);
	assert.equal(git(repo, 'branch', '--show-current'), 'main', 'the clone itself stays put');
	assert.equal(git(repo, 'status', '--porcelain'), '', 'the pool is ignored');
	const { body } = await ask('n1', repo);
	assert.match(body.branch, /^harness\//);
	assert.equal(body.pending, null);
	assert.equal((await choose({ sessionId: 'n1', mode: 'none' })).status, 409, 'too late to choose');
});

await test('later steps and turns do not move the session again', async () => {
	const before = moves.length;
	await step('n1', repo, { step: 2 });
	await step('n1', repo, { turn: 2 });
	assert.equal(moves.length, before);
});

await test('existing session (not its first step) is left alone', async () => {
	const before = moves.length;
	assert.equal(await step('old', repo, { turn: 3 }), repo);
	assert.equal(await step('old', repo), repo, 'still alone on a later first-looking step');
	assert.equal(moves.length, before);
});

await test('subagents are left alone', async () => {
	assert.equal(await step('sub', repo, { depth: 1 }), repo);
});

await test('choice "existing" checks out a remote branch', async () => {
	await choose({ sessionId: 'e1', mode: 'existing', branch: 'feat/remote' });
	const where = await step('e1', repo);
	assert.equal(git(where, 'branch', '--show-current'), 'feat/remote');
	// A second session on the same branch reuses that worktree.
	await choose({ sessionId: 'e2', mode: 'existing', branch: 'feat/remote' });
	assert.equal(await step('e2', repo), where);
});

await test('choice "existing" with a branch that has a PR: chip follows it', async () => {
	await choose({ sessionId: 'e3', mode: 'existing', branch: 'feat/x' });
	const where = await step('e3', repo);
	assert.equal(git(where, 'branch', '--show-current'), 'feat/x');
	const { body } = await ask('e3', repo);
	assert.equal(body.pr.number, 7);
});

await test('choice "new" from another base', async () => {
	git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'on main');
	await choose({ sessionId: 'b1', mode: 'new', base: 'feat/remote' });
	const where = await step('b1', repo, { text: '' });
	assert.match(git(where, 'branch', '--show-current'), /^harness\/session-[0-9a-f]{4}$/);
	assert.equal(git(where, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'origin/feat/remote'));
});

await test('branches by repository: REST without a token, default branch first, own pull requests only', async () => {
	const response = await routes.get('/api/git-pr-status/branches').fetch(new Request(`http://127.0.0.1:3080/api/git-pr-status/branches?${new URLSearchParams({ repo: 'https://github.com/acme/brs.git' })}`));
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { repo: 'acme/brs', defaultBranch: 'main', branches: [
		{ name: 'main', at: null, pr: null },
		{ name: 'feat/a', at: null, pr: { number: 5, state: 'draft' } },
		{ name: 'old', at: null, pr: { number: 3, state: 'merged' } },
	] });
	const bad = await routes.get('/api/git-pr-status/branches').fetch(new Request('http://127.0.0.1:3080/api/git-pr-status/branches?repo=..%2Fx'));
	assert.equal(bad.status, 400);
	assert.equal(repoSlugOf('acme/brs'), 'acme/brs');
	assert.equal(repoSlugOf('a/b/c'), null);
});

await test('branches by repository with a token: one GraphQL query, dates, newest first, pull request states', async () => {
	const body = await repoBranches('acme/brs', 'tok');
	assert.equal(graphql.at(-1).auth, 'Bearer tok');
	assert.deepEqual(graphql.at(-1).variables, { owner: 'acme', name: 'brs' });
	assert.equal(body.defaultBranch, 'main');
	assert.deepEqual(body.branches.map((b) => b.name), ['main', 'feat/new', 'feat/mid', 'feat/done']);
	assert.deepEqual(body.branches[1], { name: 'feat/new', at: '2026-12-01T10:00:00Z', pr: { number: 9, state: 'draft' } });
	assert.deepEqual(body.branches[3].pr, { number: 8, state: 'merged' });
	assert.equal(body.branches[0].pr, null);
	await assert.rejects(repoBranches('acme/nope', 'tok'), /did not find acme\/nope/);
});

await test('vertexBranches.choose: the pick of environments\' git source, like POST /choice', async () => {
	const branchesService = provided.get('vertexBranches');
	assert.deepEqual(await branchesService.choose('g1', { mode: 'existing', branch: 'feat/remote' }), { mode: 'existing', branch: 'feat/remote' });
	await assert.rejects(branchesService.choose('g1', { mode: 'new', base: 'bad..name' }), /base must be a branch name/);
	const where = await step('g1', repo);
	assert.equal(git(where, 'branch', '--show-current'), 'feat/remote');
	await assert.rejects(branchesService.choose('g1', { mode: 'none' }), /already has its branch/);
});

await test('vertexBranches.expect: a pick made before the session exists goes to the next new session in that clone, once', async () => {
	const branchesService = provided.get('vertexBranches');
	await branchesService.expect(repo, { mode: 'new', base: 'feat/remote' });
	const where = await step('p1', repo, { text: 'Add the thing' });
	assert.match(git(where, 'branch', '--show-current'), /^harness\/add-the-thing-[0-9a-f]{4}$/);
	assert.equal(git(where, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'origin/feat/remote'));
	const next = await step('p2', repo, { text: 'Other work' });
	assert.equal(git(next, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'origin/main'), 'taken once: the next session starts from the default branch');
});

await test('vertexBranches.forget: a start without a Git source drops the pick left for the next session', async () => {
	const branchesService = provided.get('vertexBranches');
	await branchesService.expect(repo, { mode: 'existing', branch: 'feat/remote' });
	await branchesService.forget();
	const where = await step('fg1', repo, { text: 'Folder work' });
	assert.match(git(where, 'branch', '--show-current'), /^harness\/folder-work-/, 'not the dropped pick');
});

await test('choice "none" keeps the session in the clone', async () => {
	await choose({ sessionId: 'z1', mode: 'none' });
	assert.equal(await step('z1', repo), repo);
});

await test('programmatic SSH and Worktree off bindings never create local worktrees', async () => {
	const before = git(repo, 'worktree', 'list');
	environmentBindings.set('env-ssh', { runner: { kind: 'ssh', ssh: { host: 'mac.example', root: '/remote/app' } }, environment: { kind: 'ssh' } });
	environmentBindings.set('env-off', { runner: { kind: 'server', root: repo }, environment: { kind: 'server', folders: [{ path: repo, worktree: false }] } });
	assert.equal(await step('env-ssh', repo), repo);
	assert.equal(await step('env-off', repo), repo);
	assert.equal(git(repo, 'worktree', 'list'), before);
	assert.equal(moves.some((move) => ['env-ssh', 'env-off'].includes(move.id)), false);
});

await test('programmatic normal environments retain automatic worktree creation', async () => {
	environmentBindings.set('env-on', { runner: { kind: 'server', root: repo }, environment: { kind: 'server', folders: [{ path: repo, worktree: true }] } });
	const where = await step('env-on', repo);
	assert.notEqual(where, repo);
	assert.ok(where.startsWith(join(repo, '.agents', 'worktrees')));
	assert.equal(git(repo, 'branch', '--show-current'), 'main');
});

await test('a folder that is not a clone top is left alone', async () => {
	assert.equal(await step('f1', root), root);
});

const memoryFile = join(process.env.DSH_HOME, 'git-pr-status', 'sessions.json');
const sessions = async () => JSON.parse(await readFile(memoryFile, 'utf8'));
const later = Date.now() + 30 * 86_400_000;

await test('cleanup leaves recent worktrees alone', async () => {
	assert.deepEqual(await sweepWorktrees({ memory: createMemory(memoryFile) }), []);
});

await test('cleanup keeps idle worktrees with uncommitted or unpushed work', async () => {
	const all = await sessions();
	const dirty = all.n1.worktree;
	execFileSync('sh', ['-c', `echo wip > "${dirty}/wip.txt"`]);
	const ahead = all.b1.worktree;
	git(ahead, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'local only');
	const removed = await sweepWorktrees({ memory: createMemory(memoryFile), now: later });
	assert.ok(!removed.includes(dirty), 'uncommitted file kept');
	assert.ok(!removed.includes(ahead), 'unpushed commit kept');
	// e1/e2 share feat/remote (pushed, clean): removed once, both sessions marked.
	assert.ok(removed.includes(all.e1.worktree));
	const after = await sessions();
	assert.equal(after.e1.cleaned, true);
	assert.equal(after.e2.cleaned, true);
	assert.equal(after.n1.cleaned, undefined);
	assert.ok(!git(repo, 'worktree', 'list').includes(all.e1.worktree));
});

await test('cleanup drops an empty harness branch with its worktree', async () => {
	await choose({ sessionId: 'h1', mode: 'new', base: 'main' });
	const where = await step('h1', repo, { text: 'tidy me' });
	const branch = git(where, 'branch', '--show-current');
	const removed = await sweepWorktrees({ memory: createMemory(memoryFile), now: later });
	assert.ok(removed.includes(where));
	assert.equal(git(repo, 'branch', '--list', branch), '');
});

await test('a cleaned session that comes back gets its worktree again', async () => {
	const before = await sessions();
	// dsh found the folder gone and put the session back in the clone.
	folders.set('h1', repo);
	assert.equal(await step('h1', repo, { turn: 4 }), before.h1.worktree, 'moved back into its worktree');
	assert.equal(git(before.h1.worktree, 'branch', '--show-current'), before.h1.branch);
	await step('e1', before.e1.worktree, { turn: 2 });
	assert.equal(git(before.e1.worktree, 'branch', '--show-current'), 'feat/remote');
	const after = await sessions();
	assert.equal(after.h1.cleaned, false);
});

await test('no token: GitHub is asked anonymously', async () => {
	assert.ok(calls.length > 0);
	assert.ok(calls.every((c) => c.auth === ''));
});

await test('start screen lists open issues (not PRs) and PRs, with fork and draft flags', async () => {
	const response = await routes.get('/api/git-pr-status/github').fetch(new Request(`http://127.0.0.1:3080/api/git-pr-status/github?${new URLSearchParams({ cwd: repo })}`));
	const body = await response.json();
	assert.equal(body.repo, 'acme/widgets');
	assert.deepEqual(body.issues.map((i) => i.number), [3]);
	assert.deepEqual(body.issues[0].labels, ['bug']);
	assert.ok(body.issues[0].body.length <= 4001);
	assert.deepEqual(body.pulls.map((p) => [p.number, p.branch, p.fork, p.draft]), [[7, 'feat/x', false, false], [8, 'patch-1', true, true]]);
	const none = await routes.get('/api/git-pr-status/github').fetch(new Request(`http://127.0.0.1:3080/api/git-pr-status/github?${new URLSearchParams({ cwd: root })}`));
	assert.deepEqual(await none.json(), { repo: null, issues: [], pulls: [] });
});

await test('PR title and body come from the commits', () => {
	assert.deepEqual(describe([{ subject: 'Fix it', body: 'Because.' }], 'b'), { title: 'Fix it', body: 'Because.' });
	assert.deepEqual(describe([{ subject: 'One', body: '' }, { subject: 'Two', body: 'x' }], 'b'), { title: 'One', body: '- One\n- Two' });
});

const repo2 = join(root, 'widgets2');
const bare = join(root, 'widgets-remote.git');
execFileSync('git', ['init', '-q', '--bare', bare]);
execFileSync('git', ['init', '-q', '-b', 'main', repo2]);
git(repo2, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
git(repo2, 'config', 'remote.origin.pushurl', bare);
git(repo2, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
git(repo2, 'checkout', '-q', '-b', 'feat/pr');

await test('branch with no commits yet: no Create PR', async () => {
	const { body } = await ask('c1', repo2);
	assert.equal(body.pr, null);
	assert.equal(body.create, null);
});

await test('branch with commits and no PR: Create PR offered', async () => {
	git(repo2, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'Add the pr thing', '-m', 'Details here.');
	const { body } = await ask('c2', repo2);
	assert.equal(body.pr, null);
	assert.deepEqual(body.create, { base: 'main', ahead: 1 });
});

await test('create route without a GitHub sign-in: 401, nothing pushed', async () => {
	const response = await routes.get('/api/git-pr-status/create').fetch(new Request('http://127.0.0.1:3080/api/git-pr-status/create', {
		method: 'POST', body: JSON.stringify({ sessionId: 'c2', cwd: repo2 }), headers: { 'content-type': 'application/json' },
	}));
	assert.equal(response.status, 401);
	assert.equal(created.length, 0);
	assert.equal(execFileSync('git', ['-C', bare, 'branch', '--list', 'feat/pr']).toString().trim(), '');
});

await test('Create PR pushes the branch and opens a draft PR against main', async () => {
	const memory = createMemory(memoryFile);
	const pr = await createPull({ sessionId: 'c2', cwd: repo2, draft: true, memory, tokens: { get: async () => 'tok' } });
	assert.deepEqual(pr, {
		number: 9, title: 'Add the pr thing', url: 'https://github.com/acme/widgets/pull/9', state: 'draft', branch: 'feat/pr',
		base: 'main', headSha: 'sha9', mergeable: null, mergeState: '', conflicts: false, checks: null, merge: null,
	});
	assert.deepEqual(created[0].body, { title: 'Add the pr thing', head: 'feat/pr', base: 'main', body: 'Details here.', draft: true });
	assert.equal(created[0].auth, 'Bearer tok');
	assert.equal(execFileSync('git', ['-C', bare, 'rev-parse', 'feat/pr']).toString().trim(), git(repo2, 'rev-parse', 'HEAD'));
	assert.equal((await memory.get('c2')).number, 9);
});

await test('Create PR again when one exists: the existing PR comes back', async () => {
	const pr = await createPull({ sessionId: 'c2', cwd: repo2, draft: false, memory: createMemory(memoryFile), tokens: { get: async () => 'tok' } });
	assert.equal(pr.number, 9);
});

// Merge, ready-for-review and checks routes: widgets3 has PR #12 (open),
// #13 (open, another branch) and #10 (draft).
const repo3 = join(root, 'widgets3');
execFileSync('git', ['init', '-q', '-b', 'main', repo3]);
git(repo3, 'remote', 'add', 'origin', 'https://github.com/acme/widgets3.git');
git(repo3, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
git(repo3, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
git(repo3, 'checkout', '-q', '-b', 'feat/merge');
git(repo3, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'Add merge support');
git(repo3, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'Polish it');
git(repo3, 'checkout', '-q', 'main');
git(repo3, 'checkout', '-q', '-b', 'feat/draft');
git(repo3, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'Draft work');
git(repo3, 'checkout', '-q', 'main');
git(repo3, 'checkout', '-q', '-b', 'feat/other');
git(repo3, 'checkout', '-q', 'main');

const mergeRoute = routes.get('/api/git-pr-status/merge');
const readyRoute = routes.get('/api/git-pr-status/ready');
assert.ok(mergeRoute, 'merge route registered');
assert.ok(readyRoute, 'ready route registered');

const merge = async (body) => {
	const response = await mergeRoute.fetch(new Request('http://127.0.0.1:3080/api/git-pr-status/merge', {
		method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
	}));
	return { status: response.status, body: await response.json() };
};

const ready = async (body) => {
	const response = await readyRoute.fetch(new Request('http://127.0.0.1:3080/api/git-pr-status/ready', {
		method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
	}));
	return { status: response.status, body: await response.json() };
};

const checksUrl = 'https://github.com/acme/widgets3/pull/12/checks';

await test('checks aggregation: failed check-runs and legacy failure', async () => {
	git(repo3, 'checkout', '-q', 'feat/merge');
	checkRuns = [{ status: 'completed', conclusion: 'failure' }];
	statuses = [];
	const failed = await ask('k1', repo3);
	assert.equal(failed.status, 200);
	assert.deepEqual(failed.body.pr.checks, { state: 'failure', total: 1, failing: 1, pending: 0, url: checksUrl });
	checkRuns = [];
	statuses = [{ state: 'error' }];
	const legacy = await ask('k2', repo3);
	assert.deepEqual(legacy.body.pr.checks, { state: 'failure', total: 1, failing: 1, pending: 0, url: checksUrl });
});

await test('checks aggregation: pending check-runs and legacy pending', async () => {
	checkRuns = [{ status: 'in_progress', conclusion: null }];
	statuses = [];
	const pending = await ask('k3', repo3);
	assert.deepEqual(pending.body.pr.checks, { state: 'pending', total: 1, failing: 0, pending: 1, url: checksUrl });
	checkRuns = [];
	statuses = [{ state: 'pending' }];
	const legacy = await ask('k4', repo3);
	assert.deepEqual(legacy.body.pr.checks, { state: 'pending', total: 1, failing: 0, pending: 1, url: checksUrl });
});

await test('checks aggregation: success and none', async () => {
	checkRuns = [{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'neutral' }];
	statuses = [];
	const success = await ask('k5', repo3);
	assert.deepEqual(success.body.pr.checks, { state: 'success', total: 2, failing: 0, pending: 0, url: checksUrl });
	checkRuns = [];
	statuses = [];
	const none = await ask('k6', repo3);
	assert.deepEqual(none.body.pr.checks, { state: 'none', total: 0, failing: 0, pending: 0, url: checksUrl });
});

await test('checks API error never fails the session answer', async () => {
	checksError = true;
	const { status, body } = await ask('k7', repo3);
	assert.equal(status, 200);
	assert.deepEqual(body.pr.checks, { state: 'unknown', total: 0, failing: 0, pending: 0, url: checksUrl });
	assert.equal(body.pr.number, 12);
	checksError = false;
	checkRuns = [{ status: 'completed', conclusion: 'success' }];
	statuses = [];
});

await test('session payload: merge conflicts and merge suggestion', async () => {
	mergeable = false;
	const { body } = await ask('x1', repo3);
	assert.equal(body.pr.mergeable, false);
	assert.equal(body.pr.conflicts, true);
	assert.equal(body.pr.mergeState, 'dirty');
	assert.deepEqual(body.pr.merge, { method: 'squash', title: 'Add merge support', message: 'Add merge support\nPolish it' });
	mergeable = true;
});

await test('session payload: a draft PR gets checks but no merge suggestion', async () => {
	git(repo3, 'checkout', '-q', 'feat/draft');
	const { body } = await ask('x2', repo3);
	assert.equal(body.pr.state, 'draft');
	assert.equal(body.pr.mergeable, true);
	assert.equal(body.pr.merge, null);
	assert.equal(body.pr.checks.state, 'success');
});

await test('ready route rejects bad input', async () => {
	assert.equal((await ready({ sessionId: '', cwd: repo3 })).status, 400);
	assert.equal((await ready({ sessionId: 'r1', cwd: 'relative' })).status, 400);
});

await test('ready route: no PR for the session is 409', async () => {
	git(repo3, 'checkout', '-q', 'main');
	const { status, body } = await ready({ sessionId: 'none1', cwd: repo3 });
	assert.equal(status, 409);
	assert.match(body.error, /no pull request/i);
});

await test('ready route: a non-draft PR is 409', async () => {
	git(repo3, 'checkout', '-q', 'feat/merge');
	await ask('r2', repo3); // remembers #12, open
	const { status, body } = await ready({ sessionId: 'r2', cwd: repo3 });
	assert.equal(status, 409);
	assert.match(body.error, /already open/i);
});

await test('ready route: a GitHub 422 surfaces as an error', async () => {
	git(repo3, 'checkout', '-q', 'feat/draft');
	await ask('r3', repo3); // remembers #10, draft
	readyFail = { status: 422, message: 'Validation Failed' };
	const { status, body } = await ready({ sessionId: 'r3', cwd: repo3 });
	assert.equal(status, 422);
	assert.match(body.error, /Validation Failed/);
	assert.equal(draft10, true, 'nothing changed');
	readyFail = null;
});

await test('ready route: a draft PR becomes open with checks and a merge suggestion', async () => {
	const before = readyCalls.length;
	await ask('r4', repo3); // remembers #10, draft
	const { status, body } = await ready({ sessionId: 'r4', cwd: repo3 });
	assert.equal(status, 200);
	assert.equal(body.pr.number, 10);
	assert.equal(body.pr.state, 'open');
	assert.equal(body.pr.mergeable, true);
	assert.equal(body.pr.checks.state, 'success');
	assert.deepEqual(body.pr.merge, { method: 'squash', title: 'Draft work', message: 'Draft work' });
	assert.equal(readyCalls.length, before + 1);
	assert.deepEqual(readyCalls.at(-1), { path: '/repos/acme/widgets3/pulls/10/ready_for_review', method: 'POST', auth: '' });
	const after = await ask('r4', repo3);
	assert.equal(after.body.pr.state, 'open', 'the cached draft answer was dropped');
});

await test('merge route rejects bad input', async () => {
	assert.equal((await merge({ sessionId: '', cwd: repo3 })).status, 400);
	assert.equal((await merge({ sessionId: 'm1', cwd: 'relative' })).status, 400);
	assert.equal((await merge({ sessionId: 'm1', cwd: repo3, method: 'cherry-pick' })).status, 400);
});

await test('merge route: no PR for the session is 409', async () => {
	git(repo3, 'checkout', '-q', 'main');
	const { status, body } = await merge({ sessionId: 'none1', cwd: repo3 });
	assert.equal(status, 409);
	assert.match(body.error, /no pull request/i);
});

await test('merge route: conflicts are 409 and nothing is sent to GitHub', async () => {
	git(repo3, 'checkout', '-q', 'feat/merge');
	mergeable = false;
	await ask('m1', repo3); // remembers #12
	const before = mergePuts.length;
	const { status, body } = await merge({ sessionId: 'm1', cwd: repo3 });
	assert.equal(status, 409);
	assert.match(body.error, /conflicts/i);
	assert.equal(mergePuts.length, before);
	mergeable = true;
});

await test('merge route: a merged PR is 409', async () => {
	merged12 = true;
	const { status, body } = await merge({ sessionId: 'm1', cwd: repo3 });
	assert.equal(status, 409);
	assert.match(body.error, /merged/i);
	merged12 = false;
});

await test('merge route: GitHub 405 surfaces its message', async () => {
	mergeFail = { status: 405, message: 'Pull Request is not mergeable' };
	const { status, body } = await merge({ sessionId: 'm1', cwd: repo3 });
	assert.equal(status, 405);
	assert.equal(body.error, 'Pull Request is not mergeable');
	assert.equal(mergePuts.at(-1).body.merge_method, 'squash');
	mergeFail = null;
});

await test('merge route: squash merge sends explicit title and message, returns the merged PR', async () => {
	await ask('m1', repo3); // prime the answer cache with the open PR
	const { status, body } = await merge({ sessionId: 'm1', cwd: repo3 });
	assert.equal(status, 200);
	assert.deepEqual(mergePuts.at(-1), {
		number: 12,
		body: { merge_method: 'squash', commit_title: 'Add merge support', commit_message: 'Add merge support\nPolish it', sha: 'sha12' },
		auth: '',
	});
	assert.deepEqual(body.pr, {
		number: 12, title: 'Add merge support', url: 'https://github.com/acme/widgets3/pull/12', state: 'merged', branch: 'feat/merge',
		base: 'main', headSha: 'sha12', mergeable: null, mergeState: '', conflicts: false, checks: null, merge: null,
	});
	const after = await ask('m1', repo3);
	assert.equal(after.body.pr.state, 'merged');
});

await test('merge route: provided title, message, method and sha are used', async () => {
	git(repo3, 'checkout', '-q', 'feat/other');
	await ask('m2', repo3); // remembers #13
	const { status, body } = await merge({ sessionId: 'm2', cwd: repo3, method: 'merge', title: '  Custom title  ', message: 'Custom message\n\n', sha: 'sha13' });
	assert.equal(status, 200);
	assert.deepEqual(mergePuts.at(-1).body, { merge_method: 'merge', commit_title: 'Custom title', commit_message: 'Custom message', sha: 'sha13' });
	assert.equal(body.pr.number, 13);
	assert.equal(body.pr.state, 'merged');
});

await test('attention: failed checks and review comments since the last push, per open pull request', async () => {
	const memory = { all: async () => ({
		'chat-a': { repo: 'acme/att', number: 20, at: 3 }, 'chat-a2': { repo: 'acme/att', number: 20, at: 1 },
		'chat-b': { repo: 'acme/att', number: 21, at: 2 }, 'chat-c': { repo: 'acme/att', number: 22, at: 4 },
		'chat-d': { repo: 'acme/att', number: 99, at: 5 }, 'not a session': { repo: 'acme/att', number: 20 },
	}) };
	const items = await pullAttention({ memory, tokens: { get: async () => '' } });
	assert.deepEqual(items.map((item) => [item.id, item.sessionId]), [['ci:acme/att#20', 'chat-a'], ['review:acme/att#20', 'chat-a']]);
	assert.equal(items[0].message, 'test, deploy failed on "Pull 20" (att20).');
	assert.equal(items[0].revision, 'att20');
	assert.match(items[0].fix, /Do not skip or disable a test/);
	assert.equal(items[1].message, '1 comment since the last push by codex on "Pull 20".');
	assert.equal(items[1].href, 'https://github.com/acme/att/pull/20');
	assert.equal((await pullAttention({ memory, tokens: { get: async () => '' }, limit: 1 })).length, 0, 'the limit counts pull requests, most recent chat first');
});

server.close();
await rm(root, { recursive: true, force: true });
console.log(`${passed} passed`);
