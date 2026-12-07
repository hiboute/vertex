/**
 * Standalone integration check for the git-workspace Host half.
 *
 * The Host registers its routes inside Connection's authentication fence, so a
 * plain curl from this container gets 401. This harness drives the same route
 * handlers through a stub context (real git, real filesystem) to exercise the
 * clone job end to end.
 */
import { spawn as spawnProcess } from 'node:child_process';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';

process.env.DSH_HOME = '/tmp/gw-home';
delete process.env.GITHUB_TOKEN;
delete process.env.GH_TOKEN;

const { apply } = await import('./index.js');

const spawned = [];
const routes = new Map();
const ctx = {
	effect: () => () => {},
	connection: { fetch: { register: (route) => routes.set(route.path, route) } },
	subprocess: {
		resolveExecutable: async (command) => command,
		spawn: (spec) => {
			spawned.push(spec);
			const child = spawnProcess(spec.argv[0], spec.argv.slice(1), {
				cwd: spec.cwd,
				env: spec.env,
				stdio: ['ignore', 'pipe', 'pipe'],
			});
			const done = new Promise((resolve, reject) => {
				child.on('error', reject);
				child.on('close', (exitCode, signal) => resolve({ exitCode, signal }));
			});
			return {
				stdout: child.stdout,
				stderr: child.stderr,
				done,
				terminate: () => child.kill('SIGTERM'),
			};
		},
	},
};

const ROOT = '/tmp/gw-test-repos';
apply(ctx, { defaultRoot: ROOT, depth: 0 });
await rm(ROOT, { recursive: true, force: true });

const hit = async (path, query, init) => {
	const route = routes.get(path);
	if (route === undefined) throw new Error(`route ${path} not registered; have ${[...routes.keys()]}`);
	const response = await route.fetch(new Request(`http://127.0.0.1:3080${path}${query ?? ''}`, init));
	return { status: response.status, body: await response.json().catch(() => null) };
};

const report = (name, ok, detail) => console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `, ${detail}`}`);

// 1. settings route
const config = await hit('/api/git-workspace/config');
report('config route', config.status === 200 && config.body?.defaultRoot === ROOT, JSON.stringify(config.body));

// 2. a destination that already holds files is refused
const busy = `${ROOT}/busy`;
await rm(busy, { recursive: true, force: true });
await import('node:fs/promises').then((fs) => fs.mkdir(busy, { recursive: true }).then(() => fs.writeFile(`${busy}/keep.txt`, 'x')));
const refused = await hit('/api/git-workspace/clone', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ url: 'octocat/Hello-World', destination: busy }),
});
report('non-empty destination refused', refused.status === 400 && /not empty/.test(refused.body?.error ?? ''), refused.body?.error);

// 2b. a destination that already holds a clone of the same repository opens it
{
	const { execFileSync } = await import('node:child_process');
	const already = `${ROOT}/octocat/Hello-World`;
	await mkdir(already, { recursive: true });
	execFileSync('git', ['init', '-q', already]);
	execFileSync('git', ['-C', already, 'remote', 'add', 'origin', 'git@github.com:octocat/Hello-World.git']);
	const reuse = await hit('/api/git-workspace/clone', '', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ url: 'https://github.com/octocat/Hello-World', destination: '' }),
	});
	const state = await hit('/api/git-workspace/status', `?id=${reuse.body?.id}`);
	report('existing clone of the same repository is opened', reuse.status === 200 && state.body?.state === 'done' && state.body?.path === already, JSON.stringify(state.body));
	const other = await hit('/api/git-workspace/clone', '', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ url: 'someone/else', destination: already }),
	});
	report('a clone of another repository there is still refused', other.status === 400 && /not empty/.test(other.body?.error ?? ''), other.body?.error);
	await rm(`${ROOT}/octocat`, { recursive: true, force: true });
}

// 3. a bad repository reference is refused
const bad = await hit('/api/git-workspace/clone', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ url: 'not a repo', destination: '' }),
});
report('invalid repository refused', bad.status === 400, bad.body?.error);

// 3b. SSH remotes and branch names containing @ are accepted
const ssh = await hit('/api/git-workspace/clone', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({
		url: 'git@github.com:octocat/Hello-World.git',
		branch: 'release@1.0',
		destination: `${ROOT}/ssh/Hello-World`,
	}),
});
const sshArgv = spawned.at(-1)?.argv ?? [];
report('ssh remote accepted', ssh.status === 200, JSON.stringify(ssh.body));
report(
	'ssh remote normalized for git and destination',
	sshArgv.includes('ssh://git@github.com/octocat/Hello-World.git') && sshArgv.at(-1) === `${ROOT}/ssh/Hello-World`,
	sshArgv.join(' '),
);
report('ssh clone sends no token header', !sshArgv.some((arg) => arg.startsWith('http.extraheader=')));
report(
	'branch with @ accepted',
	sshArgv[sshArgv.indexOf('--branch') + 1] === 'release@1.0',
	sshArgv.join(' '),
);

// 4. real clone of a public repository into the default destination
const started = await hit('/api/git-workspace/clone', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ url: 'octocat/Hello-World', destination: '' }),
});
report('clone started', started.status === 200 && typeof started.body?.id === 'string', started.body?.error);

let snapshot = null;
for (let attempt = 0; attempt < 120; attempt += 1) {
	await new Promise((settle) => setTimeout(settle, 500));
	snapshot = await hit('/api/git-workspace/status', `?id=${encodeURIComponent(started.body.id)}`);
	if (snapshot.body?.state !== 'running') break;
}
report('clone settled as done', snapshot?.body?.state === 'done', `${snapshot?.body?.state} ${snapshot?.body?.error ?? ''}`);
report('progress lines captured', Array.isArray(snapshot?.body?.lines) && snapshot.body.lines.length > 0, `${snapshot?.body?.lines?.length} lines`);
console.log('  last lines:', JSON.stringify((snapshot?.body?.lines ?? []).slice(-3)));

const clonePath = `${ROOT}/octocat/Hello-World`;
const listing = await readdir(clonePath).catch(() => []);
const gitDir = await stat(`${clonePath}/.git`).then((info) => info.isDirectory()).catch(() => false);
report('clone landed at the derived destination', gitDir && listing.includes('README'), `${clonePath} → ${listing.slice(0, 6).join(', ')}`);

// 5. an explicit branch that does not exist fails and rolls back
const branched = await hit('/api/git-workspace/clone', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ url: 'octocat/Hello-World', branch: 'no-such-branch', destination: `${ROOT}/branched` }),
});
let branchSnapshot = null;
for (let attempt = 0; attempt < 60; attempt += 1) {
	await new Promise((settle) => setTimeout(settle, 500));
	branchSnapshot = await hit('/api/git-workspace/status', `?id=${encodeURIComponent(branched.body?.id)}`);
	if (branchSnapshot.body?.state !== 'running') break;
}
const rolledBack = await stat(`${ROOT}/branched`).then(() => false).catch(() => true);
report('missing branch fails', branchSnapshot?.body?.state === 'error', branchSnapshot?.body?.error);
report('failed clone rolls back the created directory', rolledBack);

// 6. status of an unknown job is a 404
const unknown = await hit('/api/git-workspace/status', '?id=nope');
report('unknown job is 404', unknown.status === 404, JSON.stringify(unknown.body));

// 7. signed out until a token exists
await rm('/tmp/gw-home', { recursive: true, force: true });
const signedOut = await hit('/api/git-workspace/auth');
report('auth starts signed out', signedOut.status === 200 && signedOut.body?.signedIn === false, JSON.stringify(signedOut.body));
const configSignedOut = await hit('/api/git-workspace/config');
report('config reports the same auth state', configSignedOut.body?.auth?.signedIn === false, JSON.stringify(configSignedOut.body?.auth));

// 8. a stored token signs the host in and reaches git's argv
await mkdir('/tmp/gw-home/git-workspace', { recursive: true });
await writeFile('/tmp/gw-home/git-workspace/github.json', JSON.stringify({ token: 'ghp_test', login: 'octocat' }));
const signedIn = await hit('/api/git-workspace/auth');
report('stored token signs in', signedIn.body?.signedIn === true && signedIn.body?.login === 'octocat' && signedIn.body?.source === 'stored', JSON.stringify(signedIn.body));
await hit('/api/git-workspace/clone', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ url: 'octocat/Hello-World', destination: `${ROOT}/with-token` }),
});
const header = spawned.at(-1)?.argv?.find((arg) => arg.startsWith('http.extraheader='));
const expected = `http.extraheader=AUTHORIZATION: basic ${Buffer.from('x-access-token:ghp_test', 'utf8').toString('base64')}`;
report('clone presents the stored token', header === expected, header);

// 9. sign-out forgets the stored token
const signedOutAgain = await hit('/api/git-workspace/auth', '', { method: 'DELETE' });
const fileGone = await stat('/tmp/gw-home/git-workspace/github.json').then(() => false).catch(() => true);
report('sign-out clears the token', signedOutAgain.body?.signedIn === false && fileGone, JSON.stringify(signedOutAgain.body));

// 10. device sign-in starts and waits for approval
const started2 = await hit('/api/git-workspace/auth/device', '', { method: 'POST' });
report('device code requested', started2.status === 200 && /^[A-Z0-9-]{4,}$/.test(started2.body?.userCode ?? ''), `${started2.body?.userCode} ${started2.body?.verificationUri} ${started2.body?.error ?? ''}`);
const deviceState = await hit('/api/git-workspace/auth/device', `?id=${encodeURIComponent(started2.body?.id)}`);
report('device sign-in waits for approval', deviceState.body?.state === 'pending', JSON.stringify(deviceState.body));

// 10b. cancelling an attempt stops the host-side poll
const cancelledFlow = await hit('/api/git-workspace/auth/device', `?id=${encodeURIComponent(started2.body.id)}`, { method: 'DELETE' });
report('device cancel stops the attempt', cancelledFlow.body?.cancelled === true, JSON.stringify(cancelledFlow.body));
const forgotten = await hit('/api/git-workspace/auth/device', `?id=${encodeURIComponent(started2.body.id)}`);
report('cancelled attempt is forgotten', forgotten.status === 404, JSON.stringify(forgotten.body));

// 11. a stubbed approval completes the sign-in and stores the token
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
	const url = String(input);
	if (url === 'https://github.com/login/oauth/access_token') {
		return Response.json({ access_token: 'ghp_live', token_type: 'bearer', scope: 'repo' });
	}
	if (url === 'https://api.github.com/user') return Response.json({ login: 'hubot' });
	return realFetch(input, init);
};
const approval = await hit('/api/git-workspace/auth/device', '', { method: 'POST' });
let approvalState = null;
for (let attempt = 0; attempt < 40; attempt += 1) {
	await new Promise((settle) => setTimeout(settle, 1000));
	approvalState = await hit('/api/git-workspace/auth/device', `?id=${encodeURIComponent(approval.body.id)}`);
	if (approvalState.body?.state !== 'pending') break;
}
report('approved sign-in completes', approvalState?.body?.state === 'done' && approvalState.body.login === 'hubot', JSON.stringify(approvalState?.body));
const afterApproval = await hit('/api/git-workspace/auth');
report('approved token is stored and reported', afterApproval.body?.signedIn === true && afterApproval.body?.login === 'hubot' && afterApproval.body?.source === 'stored', JSON.stringify(afterApproval.body));
const storedFile = await import('node:fs/promises').then((fs) => fs.readFile('/tmp/gw-home/git-workspace/github.json', 'utf8')).catch(() => '');
report('token file is written', storedFile.includes('ghp_live') && storedFile.includes('hubot'), storedFile.replace(/\s+/g, ' ').trim());
globalThis.fetch = realFetch;

// 12. the signed-in account's repository list
await rm('/tmp/gw-home/git-workspace/github.json', { force: true });
const anonymous = await hit('/api/git-workspace/repos');
report('repository list requires sign-in', anonymous.status === 401, JSON.stringify(anonymous.body));
await mkdir('/tmp/gw-home/git-workspace', { recursive: true });
await writeFile('/tmp/gw-home/git-workspace/github.json', JSON.stringify({ token: 'ghp_list', login: 'hubot' }));
globalThis.fetch = async (input, init) => {
	const url = String(input);
	if (url.startsWith('https://api.github.com/user/repos')) {
		return Response.json([
			{ full_name: 'hubot/secret-thing', private: true, description: 'hidden work', default_branch: 'main', updated_at: '2026-01-01T00:00:00Z' },
			{ full_name: 'hubot/public-thing', private: false, description: null, default_branch: 'trunk', updated_at: '2026-02-02T00:00:00Z' },
			{ name: 'no-full-name' },
		], { headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' } });
	}
	return realFetch(input, init);
};
const listed = await hit('/api/git-workspace/repos', '?page=1');
report(
	'repositories listed for the account',
	listed.status === 200 && listed.body?.repos?.length === 2 && listed.body.repos[0].fullName === 'hubot/secret-thing',
	JSON.stringify(listed.body),
);
report(
	'private flag and pagination are reported',
	listed.body?.repos?.[0]?.private === true && listed.body?.hasMore === true && listed.body?.page === 1,
	JSON.stringify({ first: listed.body?.repos?.[0], hasMore: listed.body?.hasMore }),
);
const requestedPage = await hit('/api/git-workspace/repos', '?page=2');
report('page parameter reaches GitHub', requestedPage.status === 200 && requestedPage.body?.page === 2, JSON.stringify(requestedPage.body?.page));
globalThis.fetch = realFetch;

// 13. operator-supplied tokens (the path that reaches private repositories)
globalThis.fetch = async (input, init) => {
	const url = String(input);
	if (url === 'https://api.github.com/user') {
		const headers = new Headers((init?.headers ?? {}));
		const authorization = headers.get('authorization') ?? '';
		if (authorization !== 'Bearer ghp_pasted') {
			return Response.json({ message: 'Bad credentials' }, { status: 401 });
		}
		return Response.json({ login: 'pasted-user' }, { headers: { 'x-oauth-scopes': 'repo, read:org' } });
	}
	if (url.startsWith('https://api.github.com/user/repos')) {
		return Response.json([
			{ full_name: 'pasted-user/private-lab', private: true, description: 'secret', default_branch: 'main', updated_at: '2026-03-03T00:00:00Z' },
			{ full_name: 'pasted-user/notes', private: false, description: '', default_branch: 'main', updated_at: '2026-03-04T00:00:00Z' },
		]);
	}
	return realFetch(input, init);
};

const rejected = await hit('/api/git-workspace/auth/token', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ token: 'ghp_wrong' }),
});
report('a rejected token is refused', rejected.status === 400 && /rejected/i.test(rejected.body?.error ?? ''), JSON.stringify(rejected.body));

const blank = await hit('/api/git-workspace/auth/token', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ token: '   ' }),
});
report('a blank token is refused', blank.status === 400, JSON.stringify(blank.body));

const accepted = await hit('/api/git-workspace/auth/token', '', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ token: 'ghp_pasted' }),
});
report(
	'a pasted token signs in and reports its scopes',
	accepted.status === 200 && accepted.body?.signedIn === true && accepted.body?.login === 'pasted-user'
		&& accepted.body?.via === 'token' && accepted.body?.scopes === 'repo, read:org',
	JSON.stringify(accepted.body),
);

const pastedList = await hit('/api/git-workspace/repos');
report(
	'private repositories appear for a scoped token',
	pastedList.status === 200 && pastedList.body?.repos?.length === 2 && pastedList.body.repos[0].private === true,
	JSON.stringify(pastedList.body?.repos?.map((repo) => `${repo.fullName}${repo.private ? ' (private)' : ''}`)),
);

const record = JSON.parse(await readFile('/tmp/gw-home/git-workspace/github.json', 'utf8'));
report('the token file records how it was obtained', record.via === 'token' && record.scopes === 'repo, read:org', JSON.stringify(record));
globalThis.fetch = realFetch;

// The pending attempt keeps a timer alive; end the run explicitly.
process.exit(0);
