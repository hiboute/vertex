/**
 * git-pr-status: Host half of per-session branches and the pull-request chip.
 *
 * Branches: a session started in a GitHub clone works in its own git worktree
 * on its own branch, like Claude Code on the web, so sessions never share a
 * checkout. Just before the session's first model step, the branch picked in
 * the composer (`POST /api/git-pr-status/choice`) is checked out in
 * `<clone>/.agents/worktrees/<branch>` and the session's working directory
 * moves there. Without a pick: a new branch `harness/<first words>-<id>` from
 * the default branch. An existing branch already checked out in a worktree
 * reuses that worktree; the clone's own branch (usually main) stays in the
 * clone. `GET /api/git-pr-status/branches?cwd=` lists the remote branches for
 * the picker. Sessions started before this, subagents, and folders that are
 * not the top of a GitHub clone are left alone.
 *
 * Cleanup: every few hours, a worktree this plugin made whose sessions have been
 * idle for IDLE_MS is removed, but only when it has nothing uncommitted and no
 * commit that is not on the remote; its empty or pushed harness/* branch goes
 * too. If such a session comes back, its worktree is recreated on its branch
 * before the next model step.
 *
 * Chip: `GET /api/git-pr-status/session?sessionId=&cwd=` answers
 *   { repo, branch, pending, pr: { number, title, url, state, branch, base,
 *   headSha, mergeable, mergeState, conflicts, checks, merge } | null }
 * from git in the session's worktree (or its folder) and the GitHub API: the
 * newest pull request whose head is the branch, remembered per session so the
 * chip stays if the branch later changes. `checks` aggregates the head
 * commit's check runs and legacy statuses (none, pending, success, failure,
 * unknown when the API errors); `merge` carries the squash title and message
 * built from the PR's commits while the PR is open. State is stored in
 * $DSH_HOME/git-pr-status/sessions.json. With no pull request yet on a
 * branch that has commits, the answer carries `create: { base, ahead }`, and
 * the chip offers "Create PR": `POST /api/git-pr-status/create { sessionId,
 * cwd, draft }` pushes the branch and opens the pull request against `base`
 * (the branch it was made from), titled from its commits.
 *
 * Merge: `POST /api/git-pr-status/merge { sessionId, cwd, method?, title?,
 * message?, sha? }` merges the session's open, conflict-free pull request
 * through the GitHub API, always with an explicit commit title and message so
 * a squash merge carries no branch trailer. `POST /api/git-pr-status/ready
 * { sessionId, cwd }` marks the session's draft pull request ready for
 * review.
 *
 * GitHub token: `git credential fill` for github.com (git-workspace's helper:
 * GitHub App installation token, or the stored sign-in), then the stored
 * sign-in directly. Without one, public repositories still answer. The token
 * never reaches the browser.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

/** Cordis services: the authenticated Fetch route table and Session working directories. */
export const inject = ['connection', 'workingDirectory'];

export const SESSION_PATH = '/api/git-pr-status/session';
export const BRANCHES_PATH = '/api/git-pr-status/branches';
export const CHOICE_PATH = '/api/git-pr-status/choice';
export const CREATE_PATH = '/api/git-pr-status/create';
export const MERGE_PATH = '/api/git-pr-status/merge';
export const READY_PATH = '/api/git-pr-status/ready';
export const GITHUB_PATH = '/api/git-pr-status/github';
export const ATTENTION_PATH = '/api/git-pr-status/attention';
/** Issue and pull request lists for the start screen are reused this long per repository. */
const LIST_TTL_MS = 60_000;
/** Longest issue or pull request body handed to the browser (it goes into the first message). */
const BODY_MAX = 4000;

/** A branch picked at start waits this long for its session's first step. */
const PENDING_MS = 30 * 60_000;
/** Branches answered by `?repo=` (GitHub's own limit for one page). */
const MAX_BRANCHES = 100;

/** Worktree pool inside each clone (where dsh's own worktree tool puts them too). */
const POOL = join('.agents', 'worktrees');
/** A settled chip answer per session is reused for this long (the chip polls every 15 s). */
const ANSWER_TTL_MS = 10_000;
/** A fetch of origin is reused this long by the branch list and the first step. */
const FETCH_TTL_MS = 60_000;
/** The resolved GitHub token is reused for this long (installation tokens last an hour). */
const TOKEN_TTL_MS = 5 * 60_000;
const GITHUB_API = process.env.GIT_PR_STATUS_GITHUB_API ?? 'https://api.github.com';
const SESSION_ID = /^[\w.:-]{1,200}$/;
/** Check-run conclusions GitHub reports as a failed check. */
const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out', 'action_required', 'cancelled', 'stale']);
/** A session worktree untouched this long is removed if nothing in it would be lost. */
export const IDLE_MS = 7 * 86_400_000;
/** How often the cleanup runs (and first, a minute after start). */
const SWEEP_MS = 6 * 3_600_000;

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
	const home = resolve(process.env.DSH_HOME ?? join(homedir(), '.dsh'));
	const memory = createMemory(join(home, 'git-pr-status', 'sessions.json'));
	const tokens = createTokenSource(join(home, 'git-workspace', 'github.json'));
	const fetches = createFetcher();
	/** clone root → { at, choice }: picks made before their session existed (vertexBranches.expect) */
	const pending = new Map();
	/** `${sessionId}\n${cwd}` → { at, body } */
	const answers = new Map();

	ctx.effect(() => () => answers.clear(), 'git-pr-status: answer cache');

	// A session moved by the environments bundle (between the cloud and a Mac) keeps its
	// branch record in step: in the cloud, the worktree it landed in (so the cleanup and a
	// later restore use that one). On a Mac the record keeps its old cloud worktree, which
	// the cleanup removes once idle and clean (the move stashed its changes).
	// Lines added and removed by pull requests (project-settings' Usage tab): cached, a merged
	// or closed one for good, an open one for ten minutes.
	const pullSizes = new Map();
	ctx.provide?.('vertexBranches', {
		pullStats: async (pulls) => {
			const token = await tokens.get();
			const list = (Array.isArray(pulls) ? pulls : []).filter((p) => typeof p?.repo === 'string' && repoSlugOf(p.repo) && Number.isInteger(p.number) && p.number > 0).slice(0, 200);
			return Promise.all(list.map(async ({ repo, number }) => {
				const key = `${repo.toLowerCase()}#${number}`;
				const known = pullSizes.get(key);
				if (known && (known.final || Date.now() - known.at < 600_000)) return known.value;
				try {
					const p = await github(token, `/repos/${repo}/pulls/${number}`);
					const value = { repo, number, additions: Number(p?.additions) || 0, deletions: Number(p?.deletions) || 0, state: p?.merged_at ? 'merged' : p?.state === 'closed' ? 'closed' : 'open', draft: Boolean(p?.draft), title: typeof p?.title === 'string' ? p.title.slice(0, 300) : '' };
					if (pullSizes.size > 2000) pullSizes.delete(pullSizes.keys().next().value);
					pullSizes.set(key, { at: Date.now(), final: value.state !== 'open', value });
					return value;
				} catch {
					return { repo, number, additions: 0, deletions: 0, state: 'unknown' };
				}
			}));
		},
		adopt: async (sessionId, placed) => {
			if (!SESSION_ID.test(sessionId)) return;
			const record = (await memory.get(sessionId)) ?? {};
			await memory.set(sessionId, placed?.worktree
				? { ...record, started: true, repo: placed.repo ?? record.repo, branch: placed.branch ?? record.branch, worktree: placed.worktree, cleaned: false, at: Date.now() }
				: { ...record, started: true });
			answers.clear();
		},
		/**
		 * The branch a session works on, picked when it was started (environments' `git`): like POST
		 * /choice. `path`, its clone, drops a pick left there for a session not made yet (expect).
		 */
		choose: async (sessionId, choice, path) => {
			if (!SESSION_ID.test(sessionId)) throw new Error('sessionId is not a session id.');
			const checked = await checkChoice(choice);
			const record = (await memory.get(sessionId)) ?? {};
			if (record.worktree !== undefined || record.started === true) throw new Error('This session already has its branch.');
			await memory.set(sessionId, { ...record, choice: checked });
			if (typeof path === 'string' && isAbsolute(path)) pending.delete(await realpath(path).catch(() => resolve(path)));
			answers.clear();
			return checked;
		},
		/**
		 * A pick made before the session exists (start without a session id): the first new
		 * session that starts in this clone within PENDING_MS takes it, unless it has its own.
		 */
		expect: async (path, choice) => {
			const checked = await checkChoice(choice);
			// One pick waits at a time: the newest start is what the person picked.
			pending.clear();
			pending.set(await realpath(path).catch(() => resolve(path)), { at: Date.now(), choice: checked });
		},
		/** Drops the pick left by `expect` (a start without a Git source, or with one on another machine). */
		forget: async () => {
			pending.clear();
		},
	});

	ctx.effect(() => {
		const sweep = () => {
			sweepWorktrees({ memory }).then((removed) => {
				for (const path of removed) console.log(`git-pr-status: removed idle worktree ${path}`);
			}, (error) => console.error(`git-pr-status: worktree cleanup: ${messageOf(error)}`));
		};
		const first = setTimeout(sweep, 60_000);
		const timer = setInterval(sweep, SWEEP_MS);
		first.unref?.();
		timer.unref?.();
		return () => {
			clearTimeout(first);
			clearInterval(timer);
		};
	}, 'git-pr-status: worktree cleanup');

	ctx.connection.fetch.register({
		path: SESSION_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const params = new URL(request.url).searchParams;
			const sessionId = params.get('sessionId') ?? '';
			const cwd = params.get('cwd') ?? '';
			if (!SESSION_ID.test(sessionId)) return json({ error: 'Pass ?sessionId=.' }, 400);
			if (!isAbsolute(cwd) || cwd.includes('\0')) return json({ error: 'Pass an absolute ?cwd=.' }, 400);
			const key = `${sessionId}\n${cwd}`;
			const cached = answers.get(key);
			if (cached !== undefined && Date.now() - cached.at < ANSWER_TTL_MS) return json(cached.body);
			try {
				const body = await resolveSession({ sessionId, cwd, memory, tokens });
				answers.set(key, { at: Date.now(), body });
				for (const [k, v] of answers) if (Date.now() - v.at > 10 * ANSWER_TTL_MS) answers.delete(k);
				return json(body);
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	// What the open pull requests of the person's chats need: failed checks
	// and review comments, for the Inbox (workbench). GitHub is asked at most
	// every two minutes.
	let attention = null;
	ctx.connection.fetch.register({
		path: ATTENTION_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => {
			if (attention !== null && Date.now() - attention.at < 120_000) return json(attention.body);
			try {
				const body = { attention: await pullAttention({ memory, tokens }) };
				attention = { at: Date.now(), body };
				return json(body);
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	/** repo → { at, body } of the branch list by repository */
	const repoLists = new Map();
	ctx.connection.fetch.register({
		path: BRANCHES_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const params = new URL(request.url).searchParams;
			// By repository (the composer's Git source, before anything is cloned): from the GitHub API.
			if (params.has('repo')) {
				const repo = repoSlugOf(params.get('repo') ?? '');
				if (repo === null) return json({ error: 'repo must be owner/name.' }, 400);
				const cached = repoLists.get(repo);
				if (cached !== undefined && params.get('refresh') !== '1' && Date.now() - cached.at < LIST_TTL_MS) return json(cached.body);
				try {
					const body = await repoBranches(repo, await tokens.get());
					repoLists.set(repo, { at: Date.now(), body });
					for (const [k, v] of repoLists) if (Date.now() - v.at > 10 * LIST_TTL_MS) repoLists.delete(k);
					return json(body);
				} catch (error) {
					return json({ error: messageOf(error) }, error?.status === 404 ? 404 : 502);
				}
			}
			const cwd = params.get('cwd') ?? '';
			if (!isAbsolute(cwd) || cwd.includes('\0')) return json({ error: 'Pass ?repo=owner/name or an absolute ?cwd=.' }, 400);
			try {
				const clone = await readClone(cwd);
				if (clone === null) return json({ repo: null, branches: [] });
				await fetches.fetch(clone.root).catch(() => {});
				return json({ repo: clone.repo, defaultBranch: clone.defaultBranch, branches: await remoteBranches(clone.root) });
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	ctx.connection.fetch.register({
		path: CHOICE_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
			if (!SESSION_ID.test(sessionId)) return json({ error: 'sessionId is required.' }, 400);
			const record = (await memory.get(sessionId)) ?? {};
			if (record.worktree !== undefined || record.started === true) {
				return json({ error: 'This session already has its branch.' }, 409);
			}
			let choice;
			try {
				choice = await checkChoice(body);
			} catch (error) {
				return json({ error: messageOf(error) }, 400);
			}
			await memory.set(sessionId, { ...record, choice });
			for (const k of answers.keys()) if (k.startsWith(`${sessionId}\n`)) answers.delete(k);
			return json({ ok: true, choice });
		},
	});

	/** repo → { at, body } */
	const lists = new Map();
	ctx.connection.fetch.register({
		path: GITHUB_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const params = new URL(request.url).searchParams;
			const cwd = params.get('cwd') ?? '';
			if (!isAbsolute(cwd) || cwd.includes('\0')) return json({ error: 'Pass an absolute ?cwd=.' }, 400);
			try {
				const git = await readGit(cwd);
				if (git === null) return json({ repo: null, issues: [], pulls: [] });
				const cached = lists.get(git.repo);
				if (cached !== undefined && params.get('refresh') !== '1' && Date.now() - cached.at < LIST_TTL_MS) return json(cached.body);
				const body = await listWork(git.repo, await tokens.get());
				lists.set(git.repo, { at: Date.now(), body });
				return json(body);
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	ctx.connection.fetch.register({
		path: CREATE_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
			const cwd = typeof body?.cwd === 'string' ? body.cwd : '';
			if (!SESSION_ID.test(sessionId)) return json({ error: 'sessionId is required.' }, 400);
			if (!isAbsolute(cwd) || cwd.includes('\0')) return json({ error: 'cwd must be an absolute path.' }, 400);
			try {
				const pr = await createPull({ sessionId, cwd, draft: body?.draft === true, memory, tokens });
				for (const k of answers.keys()) if (k.startsWith(`${sessionId}\n`)) answers.delete(k);
				return json({ pr });
			} catch (error) {
				return json({ error: messageOf(error) }, error?.status ?? 502);
			}
		},
	});

	ctx.connection.fetch.register({
		path: MERGE_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
			const cwd = typeof body?.cwd === 'string' ? body.cwd : '';
			if (!SESSION_ID.test(sessionId)) return json({ error: 'sessionId is required.' }, 400);
			if (!isAbsolute(cwd) || cwd.includes('\0')) return json({ error: 'cwd must be an absolute path.' }, 400);
			const method = body?.method ?? 'squash';
			if (method !== 'squash' && method !== 'merge' && method !== 'rebase') {
				return json({ error: 'method must be squash, merge or rebase.' }, 400);
			}
			try {
				const pr = await mergePull({
					sessionId,
					cwd,
					method,
					title: typeof body?.title === 'string' ? body.title : null,
					message: typeof body?.message === 'string' ? body.message : null,
					sha: typeof body?.sha === 'string' ? body.sha : null,
					memory,
					tokens,
				});
				for (const k of answers.keys()) if (k.startsWith(`${sessionId}\n`)) answers.delete(k);
				return json({ pr });
			} catch (error) {
				return json({ error: messageOf(error) }, error?.status ?? 502);
			}
		},
	});

	ctx.connection.fetch.register({
		path: READY_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
			const cwd = typeof body?.cwd === 'string' ? body.cwd : '';
			if (!SESSION_ID.test(sessionId)) return json({ error: 'sessionId is required.' }, 400);
			if (!isAbsolute(cwd) || cwd.includes('\0')) return json({ error: 'cwd must be an absolute path.' }, 400);
			try {
				const pr = await readyPull({ sessionId, cwd, memory, tokens });
				for (const k of answers.keys()) if (k.startsWith(`${sessionId}\n`)) answers.delete(k);
				return json({ pr });
			} catch (error) {
				return json({ error: messageOf(error) }, error?.status ?? 502);
			}
		},
	});

	// First model step of a new session: put it on its own branch.
	ctx.on('agent/pre-step', async (payload, next) => {
		try {
			await enterSessionBranch({ ctx, payload, memory, fetches, pending });
		} catch (error) {
			console.error(`git-pr-status: session branch: ${messageOf(error)}`);
		}
		return next();
	});
}

/**
 * Move a new session onto its own branch and worktree, once.
 */
export async function enterSessionBranch({ ctx, payload, memory, fetches, pending = new Map() }) {
	const { agent, turn, step, messages, signal } = payload;
	const session = agent?.session;
	const header = session?.header;
	if (header === undefined || typeof header.id !== 'string' || typeof header.cwd !== 'string') return;
	if ((header.delegationDepth ?? 0) > 0) return;
	const record = (await memory.get(header.id)) ?? {};
	// Programmatic environment binding (for example a workflow-created session)
	// has no browser picker to POST /choice. Honor the same environment contract
	// here before either creating or restoring a local worktree.
	let environments;
	try { environments = ctx.get?.('vertexEnvironments'); } catch { /* optional bundle */ }
	if (environments?.runtimeForSession) {
		const runtime = await environments.runtimeForSession(header.id, header);
		// A server folder without Worktree keeps its checkout, unless a Git source was picked for the session (a clone).
		if (runtime?.runner?.kind === 'ssh' || runtime?.runner?.kind === 'device' || (runtime?.environment?.kind === 'server' && runtime.environment.folders?.[0]?.worktree === false && record.choice === undefined && !pending.has(await realpath(header.cwd).catch(() => resolve(header.cwd))))) {
			await memory.set(header.id, { ...record, started: true });
			return;
		}
	}
	if (record.cleaned === true && typeof record.worktree === 'string') {
		// The cleanup removed this session's worktree; it is back, so put it back.
		// dsh may already have moved it to the clone (its folder was gone): move it in again.
		await restoreWorktree(record);
		if (resolve(ctx.workingDirectory.get(session)) !== record.worktree) {
			await ctx.workingDirectory.set(agent, record.worktree, signal);
		}
		await memory.set(header.id, { ...record, cleaned: false });
		return;
	}
	if (record.started === true) return;
	// Only a session's very first step; older sessions are marked and left alone.
	if (turn !== 1 || step !== 1) {
		await memory.set(header.id, { ...record, started: true });
		return;
	}
	const current = ctx.workingDirectory.get(session);
	const clone = await readClone(header.cwd);
	if (clone !== null && record.choice === undefined) {
		// A pick made at start, before this session existed (taken once).
		for (const [path, entry] of pending) if (Date.now() - entry.at > PENDING_MS) pending.delete(path);
		const waiting = pending.get(clone.root);
		if (waiting !== undefined) {
			pending.delete(clone.root);
			record.choice = waiting.choice;
		}
	}
	if (clone === null || resolve(current) !== clone.root || record.choice?.mode === 'none') {
		await memory.set(header.id, { ...record, started: true });
		return;
	}
	await fetches.fetch(clone.root).catch(() => {});
	const placed = await placeWorktree(clone, record.choice, firstWords(messages));
	if (placed.path !== clone.root) {
		await ctx.workingDirectory.set(agent, placed.path, signal);
	}
	await memory.set(header.id, { ...record, started: true, repo: clone.repo, branch: placed.branch, worktree: placed.path });
}

/**
 * Check out the chosen branch in a worktree of the clone.
 * @returns `{ path, branch }`; `path` is the clone itself for its own branch.
 */
export async function placeWorktree(clone, choice, words) {
	const git = (...args) => run('git', ['-C', clone.root, ...args]);
	const worktrees = await listWorktrees(clone.root);
	if (choice?.mode === 'existing') {
		const branch = choice.branch;
		const taken = worktrees.find((w) => w.branch === branch);
		if (taken !== undefined) return { path: taken.path, branch };
		const path = await freePath(clone.root, branch);
		await ensurePool(clone.root);
		const local = await git('show-ref', '--verify', '--quiet', `refs/heads/${branch}`).then(() => true, () => false);
		if (local) await git('worktree', 'add', path, branch);
		else await git('worktree', 'add', '--track', '-b', branch, path, `origin/${branch}`);
		return { path, branch };
	}
	const base = choice?.mode === 'new' ? choice.base : clone.defaultBranch;
	const branch = `harness/${words === '' ? 'session' : words}-${randomBytes(2).toString('hex')}`;
	const path = await freePath(clone.root, branch);
	await ensurePool(clone.root);
	const start = await git('rev-parse', '--verify', '--quiet', `origin/${base}^{commit}`).catch(() => null)
		?? await git('rev-parse', '--verify', `${base}^{commit}`);
	await git('worktree', 'add', '--no-track', '-b', branch, path, start);
	return { path, branch };
}

/** The clone a pool worktree path belongs to, or null. */
function cloneOf(path) {
	const marker = `${sep}${POOL}${sep}`;
	const at = path.lastIndexOf(marker);
	return at <= 0 ? null : path.slice(0, at);
}

const exists = (path) => stat(path).then(() => true, () => false);

/**
 * Remove the worktrees this plugin made for sessions idle for `idleMs`, when
 * nothing in them would be lost.
 * @returns the removed paths.
 */
export async function sweepWorktrees({ memory, now = Date.now(), idleMs = IDLE_MS }) {
	const all = await memory.all();
	/** worktree path → [[sessionId, record]] */
	const users = new Map();
	for (const [id, record] of Object.entries(all)) {
		if (typeof record?.worktree !== 'string' || record.cleaned === true) continue;
		if (!users.has(record.worktree)) users.set(record.worktree, []);
		users.get(record.worktree).push([id, record]);
	}
	const removed = [];
	for (const [path, entries] of users) {
		const root = cloneOf(path);
		if (root === null) continue;
		const mark = async () => {
			for (const [id, record] of entries) await memory.set(id, { ...record, cleaned: true });
		};
		if (!(await exists(path))) {
			await mark();
			continue;
		}
		const last = Math.max(...entries.map(([, r]) => (Number.isFinite(r.at) ? r.at : 0)), await lastActivity(path));
		if (now - last < idleMs) continue;
		const git = (cwd, ...args) => run('git', ['-C', cwd, ...args]);
		try {
			if ((await git(path, 'status', '--porcelain')) !== '') continue;
			if ((await git(path, 'rev-list', '--count', 'HEAD', '--not', '--remotes')) !== '0') continue;
			const branch = await git(path, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch(() => '');
			await git(root, 'worktree', 'remove', path);
			if (branch.startsWith('harness/')) await git(root, 'branch', '-D', branch).catch(() => {});
		} catch (error) {
			console.error(`git-pr-status: worktree cleanup of ${path}: ${messageOf(error)}`);
			continue;
		}
		await mark();
		removed.push(path);
	}
	return removed;
}

/** Last time git saw work in a worktree: its index, HEAD and reflog. */
async function lastActivity(path) {
	const gitDir = await run('git', ['-C', path, 'rev-parse', '--path-format=absolute', '--git-dir']).catch(() => null);
	if (gitDir === null) return Date.now();
	let last = 0;
	for (const file of ['index', 'HEAD', join('logs', 'HEAD')]) {
		last = Math.max(last, await stat(join(gitDir, file)).then((s) => s.mtimeMs, () => 0));
	}
	return last;
}

/** Put back a session worktree the cleanup removed, on its branch. */
export async function restoreWorktree(record) {
	const path = record.worktree;
	const root = cloneOf(path);
	if (root === null || typeof record.branch !== 'string' || await exists(path) || !(await exists(root))) return;
	const git = (...args) => run('git', ['-C', root, ...args]);
	await ensurePool(root);
	await git('worktree', 'prune').catch(() => {});
	const branch = record.branch;
	const has = (ref) => git('show-ref', '--verify', '--quiet', ref).then(() => true, () => false);
	if (await has(`refs/heads/${branch}`)) {
		await git('worktree', 'add', path, branch);
	} else if (await has(`refs/remotes/origin/${branch}`)) {
		await git('worktree', 'add', '--track', '-b', branch, path, `origin/${branch}`);
	} else {
		const info = await readGit(root);
		const base = info?.defaultBranch ?? 'main';
		const start = await git('rev-parse', '--verify', '--quiet', `origin/${base}^{commit}`).catch(() => null)
			?? await git('rev-parse', '--verify', `${base}^{commit}`);
		await git('worktree', 'add', '--no-track', '-b', branch, path, start);
	}
}

/** Up to five words of the first user message, as a branch slug. */
export function firstWords(messages) {
	const texts = [];
	const walk = (value, depth) => {
		if (depth > 4 || texts.join(' ').length > 200) return;
		if (typeof value === 'string') texts.push(value);
		else if (Array.isArray(value)) for (const v of value) walk(v, depth + 1);
		else if (value !== null && typeof value === 'object') {
			if (typeof value.text === 'string') texts.push(value.text);
			else if (value.content !== undefined) walk(value.content, depth + 1);
		}
	};
	walk(Array.isArray(messages) ? messages.filter((m) => m?.role === 'user').slice(0, 1) : [], 0);
	return texts.join(' ').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 5).join('-').slice(0, 40).replace(/-+$/, '');
}

async function ensurePool(root) {
	const pool = join(root, POOL);
	await mkdir(pool, { recursive: true });
	// Keep the pool out of the clone's status, as dsh's worktree tool does.
	try {
		await writeFile(join(pool, '.gitignore'), '*\n', { flag: 'wx' });
	} catch {
		// already there
	}
}

async function freePath(root, branch) {
	const slug = branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'branch';
	for (let i = 0; ; i += 1) {
		const path = join(root, POOL, i === 0 ? slug : `${slug}-${i + 1}`);
		const exists = await stat(path).then(() => true, () => false);
		if (!exists) return path;
	}
}

async function listWorktrees(root) {
	const out = await run('git', ['-C', root, 'worktree', 'list', '--porcelain']);
	const list = [];
	let current = null;
	for (const line of out.split('\n')) {
		if (line.startsWith('worktree ')) {
			current = { path: line.slice('worktree '.length), branch: null };
			list.push(current);
		} else if (line.startsWith('branch ') && current !== null) {
			current.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
		}
	}
	return list;
}

async function remoteBranches(root) {
	const out = await run('git', ['-C', root, 'for-each-ref', '--sort=-committerdate', '--count=300', '--format=%(refname:short)\t%(committerdate:unix)', 'refs/remotes/origin']);
	return out.split('\n').filter(Boolean).map((line) => {
		const [ref, at] = line.split('\t');
		return { name: ref.replace(/^origin\//, ''), at: Number(at) * 1000 };
	}).filter((b) => b.name !== 'HEAD' && b.name !== 'origin');
}

/**
 * A branch pick: `{ mode: 'new', base }`, `{ mode: 'existing', branch }` or `{ mode: 'none' }`.
 * @returns the pick with only its own fields; throws a plain sentence otherwise.
 */
export async function checkChoice(body) {
	if (body?.mode === 'new') {
		if (typeof body.base !== 'string' || !(await validBranch(body.base))) throw new Error('base must be a branch name.');
		return { mode: 'new', base: body.base };
	}
	if (body?.mode === 'existing') {
		if (typeof body.branch !== 'string' || !(await validBranch(body.branch))) throw new Error('branch must be a branch name.');
		return { mode: 'existing', branch: body.branch };
	}
	if (body?.mode === 'none') return { mode: 'none' };
	throw new Error('mode must be new, existing or none.');
}

async function validBranch(name) {
	if (name.length === 0 || name.length > 200 || name.startsWith('-')) return false;
	return run('git', ['check-ref-format', '--branch', name]).then(() => true, () => false);
}

/** Fetches of origin, at most one per clone per FETCH_TTL_MS. */
function createFetcher() {
	const last = new Map();
	return {
		async fetch(root) {
			const entry = last.get(root);
			if (entry !== undefined && Date.now() - entry.at < FETCH_TTL_MS) return entry.promise;
			const promise = run('git', ['-C', root, 'fetch', '--quiet', '--prune', 'origin'], undefined, { GIT_TERMINAL_PROMPT: '0' }, 60_000);
			last.set(root, { at: Date.now(), promise });
			return promise;
		},
	};
}

/**
 * The GitHub clone whose top folder is `cwd`.
 * @returns `{ root, repo, defaultBranch }` or null.
 */
export async function readClone(cwd) {
	const git = await readGit(cwd);
	if (git === null) return null;
	const top = await run('git', ['-C', cwd, 'rev-parse', '--show-toplevel']).catch(() => '');
	const common = await run('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => '');
	const root = await realpath(cwd).catch(() => cwd);
	if (top === '' || resolve(top) !== root) return null; // a subfolder of a clone
	if (resolve(common) !== join(root, '.git')) return null; // already a linked worktree
	return { root, repo: git.repo, defaultBranch: git.defaultBranch };
}

/**
 * Work out the session's pull request.
 * @returns `{ repo, branch, pending, pr }`.
 */
export async function resolveSession({ sessionId, cwd, memory, tokens }) {
	const remembered = await memory.get(sessionId);
	const where = await sessionFolder(remembered, cwd);
	const git = await readGit(where);
	const pending = remembered?.started === true ? null : (remembered?.choice ?? null);
	if (git === null) return { repo: null, branch: null, pending, pr: null };
	const { repo, branch, defaultBranch } = git;
	const token = await tokens.get();

	const number = await pullNumber({ sessionId, remembered, git, token, memory });
	if (number === null) {
		if (branch === null || branch === defaultBranch) return { repo, branch, pending, pr: null };
		const base = baseOf(remembered, defaultBranch);
		const ahead = (await commitsAhead(where, base)).length;
		return { repo, branch, pending, pr: null, create: ahead > 0 ? { base, ahead } : null };
	}

	const pull = await github(token, `/repos/${repo}/pulls/${number}`);
	return { repo, branch, pending, pr: await enrich(summarize(pull, repo, number), { where, token, repo }) };
}

/**
 * What the open pull requests of recent chats need from the person: checks
 * that failed on the head commit, a review that asks for changes, and review
 * comments by someone else written after the last push. Each item carries
 * `fix`, the instruction "Start a fix" sends to the chat that owns the branch.
 * @param limit - pull requests looked at, most recently used chats first.
 * @returns attention items `{ id, kind, title, message, sessionId, href, revision, updatedAt, fix }`.
 */
export async function pullAttention({ memory, tokens, limit = 8 }) {
	const rows = Object.entries(await memory.all())
		.filter(([id, record]) => SESSION_ID.test(id) && typeof record?.repo === 'string' && Number.isInteger(record?.number))
		.sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0));
	const token = await tokens.get();
	const seen = new Set();
	const items = [];
	for (const [sessionId, record] of rows) {
		const name = `${record.repo}#${record.number}`;
		if (seen.has(name)) continue;
		if (seen.size >= limit) break;
		seen.add(name);
		try {
			const pull = await github(token, `/repos/${record.repo}/pulls/${record.number}`);
			const pr = summarize(pull, record.repo, record.number);
			if ((pr.state !== 'open' && pr.state !== 'draft') || pr.headSha === '') continue;
			const short = pr.headSha.slice(0, 7);
			const [runs, status] = await Promise.all([
				github(token, `/repos/${record.repo}/commits/${pr.headSha}/check-runs?per_page=100`),
				github(token, `/repos/${record.repo}/commits/${pr.headSha}/status`),
			]);
			const failed = [
				...(Array.isArray(runs?.check_runs) ? runs.check_runs : []).filter((run) => FAILED_CONCLUSIONS.has(run?.conclusion)).map((run) => String(run.name ?? 'check')),
				...(Array.isArray(status?.statuses) ? status.statuses : []).filter((entry) => entry?.state === 'failure' || entry?.state === 'error').map((entry) => String(entry.context ?? 'status')),
			].slice(0, 6);
			if (failed.length > 0) {
				items.push({
					id: `ci:${name}`, kind: 'checks failed', title: `Checks failed on ${name}`,
					message: `${failed.join(', ')} failed on "${pr.title}" (${short}).`.slice(0, 500),
					sessionId, href: `${pr.url}/checks`, revision: pr.headSha, updatedAt: typeof pull?.updated_at === 'string' ? pull.updated_at : null,
					fix: `The checks ${failed.join(', ')} failed on pull request ${pr.url} at ${short}. Read the log of each failing job, find the cause, fix it on this branch and push. Do not skip or disable a test to get there.`,
				});
			}
			const [reviews, comments, commit] = await Promise.all([
				github(token, `/repos/${record.repo}/pulls/${record.number}/reviews?per_page=100`),
				github(token, `/repos/${record.repo}/pulls/${record.number}/comments?per_page=100&sort=created&direction=desc`),
				github(token, `/repos/${record.repo}/commits/${pr.headSha}`),
			]);
			const author = pull?.user?.login;
			const pushed = Date.parse(commit?.commit?.committer?.date ?? '') || 0;
			const latest = new Map();
			for (const review of Array.isArray(reviews) ? reviews : []) if (review?.user?.login && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) latest.set(review.user.login, review.state);
			const asking = [...latest].filter(([, state]) => state === 'CHANGES_REQUESTED').map(([login]) => login);
			const fresh = (Array.isArray(comments) ? comments : []).filter((c) => c?.user?.login && c.user.login !== author && Date.parse(c.created_at ?? '') > pushed);
			if (asking.length > 0 || fresh.length > 0) {
				const who = [...new Set([...asking, ...fresh.map((c) => c.user.login)])].slice(0, 4).join(', ');
				items.push({
					id: `review:${name}`, kind: 'review', title: `Review comments on ${name}`,
					message: `${fresh.length > 0 ? `${fresh.length} comment${fresh.length === 1 ? '' : 's'} since the last push` : 'Changes requested'} by ${who} on "${pr.title}".`.slice(0, 500),
					sessionId, href: pr.url, revision: `${pr.headSha}:${fresh.length}:${asking.join(',')}`, updatedAt: fresh[0]?.created_at ?? (typeof pull?.updated_at === 'string' ? pull.updated_at : null),
					fix: `Pull request ${pr.url} has review comments since the last push (${who}). Read each comment, check whether it is right, fix what is and push to this branch; for a comment that is wrong, say why in your answer instead of changing the code.`,
				});
			}
		} catch {
			// One unreadable pull request does not hide the others.
		}
	}
	return items;
}

/**
 * Number of the session's pull request: the newest one whose head is the
 * branch (remembered for the session), else the one remembered earlier.
 * @returns the number, or null when the session has no pull request.
 */
async function pullNumber({ sessionId, remembered, git, token, memory }) {
	const { repo, branch, defaultBranch } = git;
	let number = null;
	if (branch !== null && branch !== defaultBranch) {
		const owner = repo.split('/')[0];
		const pulls = await github(token, `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}&sort=created&direction=desc&per_page=1`);
		if (Array.isArray(pulls) && pulls.length > 0 && Number.isInteger(pulls[0].number)) {
			number = pulls[0].number;
			if (remembered?.repo !== repo || remembered?.number !== number) {
				await memory.set(sessionId, { ...(remembered ?? {}), repo, number });
			}
		}
	}
	if (number === null && remembered?.repo === repo && Number.isInteger(remembered.number)) {
		number = remembered.number;
	}
	return number;
}

/** The session's worktree when it still exists, else the folder the browser named. */
async function sessionFolder(record, cwd) {
	return typeof record?.worktree === 'string' && await stat(record.worktree).then(() => true, () => false)
		? record.worktree
		: cwd;
}

/** Base of a session's pull request: the branch its own branch was made from. */
function baseOf(record, defaultBranch) {
	return record?.choice?.mode === 'new' && typeof record.choice.base === 'string' && record.choice.base !== ''
		? record.choice.base
		: defaultBranch;
}

/**
 * Commits on HEAD that are not on the base branch, oldest first.
 * @returns `[{ subject, body }]`; empty when the base is unknown.
 */
export async function commitsAhead(cwd, base) {
	for (const ref of [`origin/${base}`, base]) {
		const ok = await run('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(() => true, () => false);
		if (!ok) continue;
		const out = await run('git', ['-C', cwd, 'log', '--reverse', '--format=%s%x1f%b%x1e', `${ref}..HEAD`]).catch(() => '');
		return out.split('\x1e').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
			const [subject, body = ''] = entry.split('\x1f');
			return { subject: subject.trim(), body: body.trim() };
		});
	}
	return [];
}

/** Pull request title and body from the branch's commits, like a one-click "Create PR". */
export function describe(commits, branch) {
	if (commits.length === 1) return { title: commits[0].subject || branch, body: commits[0].body };
	const title = commits[0]?.subject || branch;
	return { title, body: commits.map((c) => `- ${c.subject}`).join('\n') };
}

/**
 * Commit subjects of a branch against its base, oldest first, for a squash
 * merge message.
 * @returns the subjects; empty when the base is unknown or nothing is ahead.
 */
export async function commitSubjects(cwd, base) {
	if (typeof base !== 'string' || base === '') return [];
	for (const ref of [`origin/${base}`, base]) {
		const ok = await run('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(() => true, () => false);
		if (!ok) continue;
		const out = await run('git', ['-C', cwd, 'log', '--reverse', '--format=%s', `${ref}..HEAD`]).catch(() => '');
		return out.split('\n').map((line) => line.trim()).filter(Boolean);
	}
	return [];
}

/**
 * Push the session's branch and open its pull request (the chip's "Create PR").
 * @returns the chip summary of the new (or already open) pull request.
 */
export async function createPull({ sessionId, cwd, draft, memory, tokens }) {
	const fail = (message, status) => Object.assign(new Error(message), { status });
	const remembered = await memory.get(sessionId);
	const where = await sessionFolder(remembered, cwd);
	const git = await readGit(where);
	if (git === null) throw fail('This session is not in a GitHub clone.', 409);
	const { repo, branch, defaultBranch } = git;
	if (branch === null || branch === defaultBranch) throw fail(`The session is on ${branch ?? 'a detached HEAD'}: nothing to open a pull request from.`, 409);
	const base = baseOf(remembered, defaultBranch);
	const commits = await commitsAhead(where, base);
	if (commits.length === 0) throw fail(`No commits on ${branch} that are not on ${base} yet.`, 409);
	const token = await tokens.get();
	if (token === '') throw fail('No GitHub sign-in: connect GitHub from "Add workspace" first.', 401);

	await run('git', ['-C', where, 'push', '--quiet', '-u', 'origin', `HEAD:refs/heads/${branch}`], undefined,
		{ GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_ASKPASS: '/bin/false' }, 120_000);

	const { title, body } = describe(commits, branch);
	let pull;
	try {
		pull = await github(token, `/repos/${repo}/pulls`, { method: 'POST', body: { title, head: branch, base, body, draft } });
	} catch (error) {
		if (error?.status !== 422) throw error;
		// Already one for this branch (opened meanwhile, by the agent or by hand): show that one.
		const owner = repo.split('/')[0];
		const open = await github(token, `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=1`);
		if (!Array.isArray(open) || open.length === 0) throw error;
		pull = open[0];
	}
	const number = pull.number;
	await memory.set(sessionId, { ...((await memory.get(sessionId)) ?? {}), repo, number });
	return summarize(pull, repo, number);
}

/**
 * Merge the session's pull request through the GitHub API, with an explicit
 * commit title and message so a squash merge carries no branch trailer.
 * @returns the merged pull request summary.
 */
export async function mergePull({ sessionId, cwd, method = 'squash', title = null, message = null, sha = null, memory, tokens }) {
	const fail = (text, status) => Object.assign(new Error(text), { status });
	const remembered = await memory.get(sessionId);
	const where = await sessionFolder(remembered, cwd);
	const git = await readGit(where);
	if (git === null) throw fail('This session is not in a GitHub clone.', 409);
	const { repo, branch } = git;
	const token = await tokens.get();
	const number = await pullNumber({ sessionId, remembered, git, token, memory });
	if (number === null) throw fail('This session has no pull request to merge.', 409);
	const pull = await github(token, `/repos/${repo}/pulls/${number}`);
	const current = summarize(pull, repo, number);
	if (current.state !== 'open') {
		throw fail(`Pull request #${number} is ${current.state === 'draft' ? 'still a draft' : current.state}: it cannot be merged.`, 409);
	}
	if (current.conflicts) {
		throw fail(`Pull request #${number} has conflicts with ${current.base !== '' ? current.base : branch ?? 'its base'}: resolve them before merging.`, 409);
	}
	const commitTitle = typeof title === 'string' && title.trim() !== ''
		? title.trim()
		: typeof pull?.title === 'string' && pull.title !== '' ? pull.title : `Merge pull request #${number}`;
	const commitMessage = typeof message === 'string' ? message.trimEnd() : (await commitSubjects(where, current.base)).join('\n');
	const headSha = typeof sha === 'string' && sha !== '' ? sha : current.headSha;
	const payload = { merge_method: method, commit_title: commitTitle, commit_message: commitMessage };
	if (headSha !== '') payload.sha = headSha;
	let answer;
	try {
		answer = await github(token, `/repos/${repo}/pulls/${number}/merge`, { method: 'PUT', body: payload });
	} catch (error) {
		if (error?.status === 409) throw fail('The branch changed while merging; try again.', 409);
		throw error;
	}
	if (answer?.merged !== true) {
		const why = typeof answer?.message === 'string' && answer.message !== '' ? `: ${answer.message}` : '.';
		throw fail(`GitHub did not merge pull request #${number}${why}`, 502);
	}
	const merged = summarize(await github(token, `/repos/${repo}/pulls/${number}`), repo, number);
	if (merged.state !== 'merged') {
		merged.state = 'merged';
		merged.mergeable = null;
		merged.mergeState = '';
		merged.conflicts = false;
		merged.checks = null;
		merged.merge = null;
	}
	return merged;
}

/**
 * Mark the session's draft pull request ready for review.
 * @returns the pull request summary, now open, with its checks and merge
 * suggestion.
 */
export async function readyPull({ sessionId, cwd, memory, tokens }) {
	const fail = (text, status) => Object.assign(new Error(text), { status });
	const remembered = await memory.get(sessionId);
	const where = await sessionFolder(remembered, cwd);
	const git = await readGit(where);
	if (git === null) throw fail('This session is not in a GitHub clone.', 409);
	const { repo } = git;
	const token = await tokens.get();
	const number = await pullNumber({ sessionId, remembered, git, token, memory });
	if (number === null) throw fail('This session has no pull request.', 409);
	const pull = await github(token, `/repos/${repo}/pulls/${number}`);
	const current = summarize(pull, repo, number);
	if (current.state !== 'draft') {
		const why = current.state === 'open' ? 'already open' : current.state;
		throw fail(`Pull request #${number} is ${why}: only a draft can be marked ready for review.`, 409);
	}
	await github(token, `/repos/${repo}/pulls/${number}/ready_for_review`, { method: 'POST' });
	const after = await github(token, `/repos/${repo}/pulls/${number}`);
	return enrich(summarize(after, repo, number), { where, token, repo });
}

/** `owner/name` from what a client sends (owner/name or a github.com URL), or null. */
export function repoSlugOf(value) {
	const text = String(value).trim().replace(/\/+$/, '');
	const slug = repoFromRemote(text) ?? (/^[\w.-]+\/[\w.-]+$/.test(text) ? text.replace(/\.git$/, '') : null);
	if (slug === null || slug.split('/').some((part) => part === '.' || part === '..')) return null;
	return slug;
}

/** A pull request's state as the chip names it: open, draft, merged or closed. */
function prState({ merged, closed, draft }) {
	if (merged) return 'merged';
	if (closed) return 'closed';
	return draft ? 'draft' : 'open';
}

const BRANCHES_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    refs(refPrefix: "refs/heads/", first: ${MAX_BRANCHES}, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
      nodes {
        name
        target { ... on Commit { committedDate } }
        associatedPullRequests(first: 1, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number state isDraft } }
      }
    }
  }
}`;

/**
 * The branches of a GitHub repository for the composer's branch menu, before anything is
 * cloned: the default branch first, then the most recently updated, at most MAX_BRANCHES.
 * With a token, one GraphQL query (dates and pull requests); without one, the REST API,
 * which knows no dates (`at` null).
 * @returns `{ repo, defaultBranch, branches: [{ name, at, pr: { number, state } | null }] }`.
 */
export async function repoBranches(repo, token) {
	const [owner, name] = repo.split('/');
	let defaultBranch = null;
	let branches = [];
	if (token !== '') {
		const answer = await github(token, '/graphql', { method: 'POST', body: { query: BRANCHES_QUERY, variables: { owner, name } } });
		const found = answer?.data?.repository;
		if (!found) throw Object.assign(new Error(`GitHub did not find ${repo}, or this sign-in cannot see it.`), { status: 404 });
		defaultBranch = typeof found.defaultBranchRef?.name === 'string' ? found.defaultBranchRef.name : null;
		branches = (Array.isArray(found.refs?.nodes) ? found.refs.nodes : []).filter((n) => typeof n?.name === 'string').map((n) => {
			const pull = n.associatedPullRequests?.nodes?.[0];
			const at = typeof n.target?.committedDate === 'string' ? n.target.committedDate : null;
			return { name: n.name, at, pr: Number.isInteger(pull?.number) ? { number: pull.number, state: prState({ merged: pull.state === 'MERGED', closed: pull.state === 'CLOSED', draft: pull.isDraft === true }) } : null };
		});
	} else {
		const [info, list, pulls] = await Promise.all([
			github(token, `/repos/${repo}`),
			github(token, `/repos/${repo}/branches?per_page=${MAX_BRANCHES}`),
			github(token, `/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100`).catch(() => []),
		]);
		defaultBranch = typeof info?.default_branch === 'string' ? info.default_branch : null;
		/** head branch → its most recently updated pull request from this repository */
		const byHead = new Map();
		for (const p of Array.isArray(pulls) ? pulls : []) {
			const head = p?.head?.ref;
			const own = typeof p?.head?.repo?.full_name !== 'string' || p.head.repo.full_name.toLowerCase() === repo.toLowerCase();
			if (typeof head !== 'string' || !own || !Number.isInteger(p.number) || byHead.has(head)) continue;
			byHead.set(head, { number: p.number, state: prState({ merged: typeof p.merged_at === 'string' && p.merged_at !== '', closed: p.state === 'closed', draft: p.draft === true }) });
		}
		branches = (Array.isArray(list) ? list : []).filter((b) => typeof b?.name === 'string').map((b) => ({ name: b.name, at: null, pr: byHead.get(b.name) ?? null }));
	}
	const time = (b) => (b.at === null ? -Infinity : Date.parse(b.at));
	branches.sort((a, b) => (a.name === defaultBranch ? -1 : b.name === defaultBranch ? 1 : (time(b) - time(a)) || a.name.localeCompare(b.name)));
	return { repo, defaultBranch, branches: branches.slice(0, MAX_BRANCHES) };
}

/**
 * Open issues and pull requests of a repository, newest activity first, for the start screen.
 * @returns `{ repo, issues: [...], pulls: [...] }`.
 */
export async function listWork(repo, token) {
	const [issues, pulls] = await Promise.all([
		github(token, `/repos/${repo}/issues?state=open&sort=updated&direction=desc&per_page=30`),
		github(token, `/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=30`),
	]);
	const text = (value) => (typeof value === 'string' ? value : '');
	const clip = (value) => (text(value).length > BODY_MAX ? `${text(value).slice(0, BODY_MAX)}…` : text(value));
	return {
		repo,
		issues: (Array.isArray(issues) ? issues : []).filter((i) => i && i.pull_request === undefined && Number.isInteger(i.number)).map((i) => ({
			number: i.number,
			title: text(i.title),
			url: text(i.html_url),
			labels: (Array.isArray(i.labels) ? i.labels : []).map((l) => (typeof l === 'string' ? l : text(l?.name))).filter(Boolean).slice(0, 3),
			author: text(i.user?.login),
			comments: Number.isInteger(i.comments) ? i.comments : 0,
			updatedAt: text(i.updated_at),
			body: clip(i.body),
		})),
		pulls: (Array.isArray(pulls) ? pulls : []).filter((p) => p && Number.isInteger(p.number)).map((p) => ({
			number: p.number,
			title: text(p.title),
			url: text(p.html_url),
			branch: text(p.head?.ref),
			base: text(p.base?.ref),
			fork: text(p.head?.repo?.full_name) !== '' && text(p.head?.repo?.full_name).toLowerCase() !== repo.toLowerCase(),
			draft: p.draft === true,
			author: text(p.user?.login),
			updatedAt: text(p.updated_at),
			body: clip(p.body),
		})),
	};
}

/**
 * Trim a GitHub pull request to what the chip shows.
 * @returns `{ number, title, url, state, branch, base, headSha, mergeable,
 * mergeState, conflicts, checks, merge }`; `checks` and `merge` are filled by
 * the session route.
 */
export function summarize(pull, repo, number) {
	let state = 'open';
	if (typeof pull?.merged_at === 'string' && pull.merged_at !== '') state = 'merged';
	else if (pull?.state === 'closed') state = 'closed';
	else if (pull?.draft === true) state = 'draft';
	const settled = state === 'merged' || state === 'closed';
	const mergeable = settled ? null : pull?.mergeable === true ? true : pull?.mergeable === false ? false : null;
	return {
		number,
		title: typeof pull?.title === 'string' ? pull.title : '',
		url: typeof pull?.html_url === 'string' ? pull.html_url : `https://github.com/${repo}/pull/${number}`,
		state,
		branch: typeof pull?.head?.ref === 'string' ? pull.head.ref : '',
		base: typeof pull?.base?.ref === 'string' ? pull.base.ref : '',
		headSha: typeof pull?.head?.sha === 'string' ? pull.head.sha : '',
		mergeable,
		mergeState: settled ? '' : typeof pull?.mergeable_state === 'string' ? pull.mergeable_state : '',
		conflicts: mergeable === false,
		checks: null,
		merge: null,
	};
}

/**
 * Aggregate the head commit's check runs and legacy statuses.
 * @returns `{ state, total, failing, pending, url }`, with url pointing at the
 * pull request's checks page; state is 'unknown' when the checks API errors,
 * so it never fails the session answer.
 */
async function checksOf(token, repo, sha, url) {
	const checksUrl = `${url}/checks`;
	try {
		const [runs, status] = await Promise.all([
			github(token, `/repos/${repo}/commits/${sha}/check-runs?per_page=100`),
			github(token, `/repos/${repo}/commits/${sha}/status`),
		]);
		const checkRuns = Array.isArray(runs?.check_runs) ? runs.check_runs : [];
		const statuses = Array.isArray(status?.statuses) ? status.statuses : [];
		let failing = 0;
		let pending = 0;
		for (const run of checkRuns) {
			const conclusion = typeof run?.conclusion === 'string' ? run.conclusion : '';
			const state = typeof run?.status === 'string' ? run.status : '';
			if (FAILED_CONCLUSIONS.has(conclusion)) failing += 1;
			else if (state === 'queued' || state === 'in_progress') pending += 1;
		}
		for (const entry of statuses) {
			const state = typeof entry?.state === 'string' ? entry.state : '';
			if (state === 'failure' || state === 'error') failing += 1;
			else if (state === 'pending') pending += 1;
		}
		const total = checkRuns.length + statuses.length;
		const state = failing > 0 ? 'failure' : pending > 0 ? 'pending' : total === 0 ? 'none' : 'success';
		return { state, total, failing, pending, url: checksUrl };
	} catch {
		return { state: 'unknown', total: 0, failing: 0, pending: 0, url: checksUrl };
	}
}

/**
 * Add the CI checks and the merge suggestion to a pull request summary, as
 * the chip shows them.
 * @returns the same summary, filled in.
 */
async function enrich(pr, { where, token, repo }) {
	if ((pr.state === 'open' || pr.state === 'draft') && pr.headSha !== '') {
		pr.checks = await checksOf(token, repo, pr.headSha, pr.url);
	}
	if (pr.state === 'open') {
		pr.merge = { method: 'squash', title: pr.title, message: (await commitSubjects(where, pr.base)).join('\n') };
	}
	return pr;
}

/**
 * Read the GitHub repository and checked-out branch of a folder.
 * @returns `{ repo, branch, defaultBranch }`, or null when it is not a GitHub clone.
 */
export async function readGit(cwd) {
	try {
		if (!(await stat(cwd)).isDirectory()) return null;
	} catch {
		return null;
	}
	const remote = await run('git', ['-C', cwd, 'remote', 'get-url', 'origin']).catch(() => null);
	const repo = remote === null ? null : repoFromRemote(remote);
	if (repo === null) return null;
	const head = await run('git', ['-C', cwd, 'symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
	const originHead = await run('git', ['-C', cwd, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '');
	const defaultBranch = originHead.startsWith('origin/') ? originHead.slice('origin/'.length) : 'main';
	return { repo, branch: head === '' ? null : head, defaultBranch };
}

/**
 * `owner/repo` from a GitHub remote URL (https, ssh or scp form).
 * @returns `owner/repo`, or null for anything else.
 */
export function repoFromRemote(url) {
	const match = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
	return match === null ? null : `${match[1]}/${match[2]}`;
}

/**
 * GitHub token source: git's credential helpers first, then the stored sign-in.
 * @param file - git-workspace's stored sign-in record.
 */
function createTokenSource(file) {
	let cached = null;
	return {
		async get() {
			if (cached !== null && Date.now() - cached.at < TOKEN_TTL_MS) return cached.token;
			let token = '';
			try {
				const out = await run('git', ['credential', 'fill'], 'protocol=https\nhost=github.com\n\n', { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', SSH_ASKPASS: '/bin/false' });
				token = /^password=(.+)$/m.exec(out)?.[1] ?? '';
			} catch {
				token = '';
			}
			if (token === '') {
				try {
					const record = JSON.parse(await readFile(file, 'utf8'));
					if (typeof record?.token === 'string') token = record.token;
				} catch {
					// signed out
				}
			}
			cached = { at: Date.now(), token };
			return token;
		},
	};
}

/**
 * Session records, persisted as one small JSON file. Re-read when the file
 * changed on disk, so an edit by hand takes effect without a restart.
 * @param file - absolute path of the store.
 */
export function createMemory(file) {
	let data = null;
	let mtime = -1;
	const load = async () => {
		const now = await stat(file).then((s) => s.mtimeMs, () => 0);
		if (data !== null && now === mtime) return data;
		try {
			const parsed = JSON.parse(await readFile(file, 'utf8'));
			data = parsed !== null && typeof parsed === 'object' ? parsed : {};
		} catch {
			data = {};
		}
		mtime = now;
		return data;
	};
	let chain = Promise.resolve();
	return {
		async get(sessionId) {
			return (await load())[sessionId];
		},
		async all() {
			await chain;
			return { ...(await load()) };
		},
		set(sessionId, value) {
			chain = chain.then(async () => {
				const all = await load();
				all[sessionId] = { ...value, at: Date.now() };
				await mkdir(join(file, '..'), { recursive: true, mode: 0o700 });
				const tmp = `${file}.${process.pid}.tmp`;
				await writeFile(tmp, `${JSON.stringify(all, null, 1)}\n`, { mode: 0o600 });
				await rename(tmp, file);
				mtime = await stat(file).then((s) => s.mtimeMs, () => mtime);
			});
			return chain;
		},
	};
}

/**
 * Call a GitHub API path (GET unless `method` says otherwise).
 * @returns the decoded JSON.
 */
async function github(token, path, { method = 'GET', body } = {}) {
	const headers = {
		accept: 'application/vnd.github+json',
		'user-agent': 'dsh-git-pr-status',
		'x-github-api-version': '2022-11-28',
	};
	if (token !== '') headers.authorization = `Bearer ${token}`;
	if (body !== undefined) headers['content-type'] = 'application/json';
	const response = await fetch(`${GITHUB_API}${path}`, {
		method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000),
	});
	if (response.status === 422) {
		const detail = await response.json().catch(() => ({}));
		const why = [detail?.message, ...(Array.isArray(detail?.errors) ? detail.errors.map((e) => e?.message) : [])].filter(Boolean).join(': ');
		throw Object.assign(new Error(`GitHub refused it${why ? `: ${why}` : '.'}`), { status: 422 });
	}
	if (response.status === 405 || response.status === 409) {
		const detail = await response.json().catch(() => ({}));
		const why = typeof detail?.message === 'string' && detail.message !== '' ? detail.message : `GitHub answered ${response.status}.`;
		throw Object.assign(new Error(why), { status: response.status });
	}
	if (response.status === 401) throw new Error('GitHub rejected the token. Sign in again from "Add workspace".');
	if (response.status === 403 || response.status === 429) throw new Error('GitHub refused the request (rate limit or permissions).');
	if (response.status === 404) throw new Error('GitHub did not find this repository or pull request.');
	if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
	return response.json();
}

/**
 * Run a command without a shell.
 * @returns its trimmed stdout.
 */
function run(file, args, input, env, timeout = 15_000) {
	return new Promise((resolvePromise, reject) => {
		const child = execFile(file, args, { timeout, env: { ...process.env, ...env } }, (error, stdout, stderr) => {
			if (error) reject(new Error(`${file} ${args.filter((a) => !a.startsWith('/')).slice(0, 4).join(' ')}: ${String(stderr).trim() || error.message}`));
			else resolvePromise(String(stdout).trim());
		});
		if (input !== undefined) child.stdin.end(input);
		else child.stdin.end();
	});
}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
