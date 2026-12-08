/**
 * Sandboxed sessions: a session that runs in a container of its own, made for it when it
 * starts and deleted when it is archived.
 *
 * Two places can hold one:
 *
 * - `coder`: a Coder workspace of its own, made by a plugin that registered a sandbox provider
 *   (`vertexEnvironments.manage(by).sandbox({create, remove})`, the Coder dev box plugin). The
 *   session is an SSH session on it; the repositories picked are cloned there.
 * - `docker`: a Docker container on a Mac running Vertex for Mac, which sees only the folder
 *   picked (runtime-tools/sandbox.js). Files are the folder's; commands run in the container.
 *
 * A sandbox is an environment of its own (`sandbox` set), hidden from the picker's list, made by
 * POST /api/environments/start {sandbox: true, id?, repos?, git?} and followed by
 * POST /api/environments/start {sandbox: {key}} until it is ready (making one takes from a few
 * seconds on a Mac to about two minutes in Coder, longer than a request may wait). Then the client
 * binds the session to it like any environment.
 *
 * A Git source (`git: {repo, branch, newBranch}`) is cloned in the sandbox and its branch checked
 * out (a new branch vertex/<name> made from it when newBranch). On a Mac the clone is made in
 * <folder>/vertex-repos/<owner>/<name> first, and the container sees that folder.
 *
 * Its container is deleted when its session is archived, when it was never bound to a session
 * within an hour, or when it failed. A delete that cannot reach its Mac or Coder is retried.
 *
 * Unarchiving the session makes it again (`restore`), under a new key, in the same environment
 * record the session is bound to: a new Coder workspace with the repositories cloned again and the
 * session's branch checked out from GitHub when it was pushed (made again from its base branch
 * when not), or a new container on the Mac over the session's folder, which was kept.
 */

import { randomBytes, randomUUID } from 'node:crypto';

import { checkSsh } from '@local/vertex-kit/runners';

export const MAX_LIVE = 12;
/** A sandbox nobody bound is deleted after this long. */
export const UNBOUND_MS = 60 * 60_000;
export const SWEEP_MS = 10 * 60_000;
const CREATE_LIMIT_MS = 15 * 60_000;
const CLONE_LIMIT_MS = 10 * 60_000;
const LIVE = new Set(['creating', 'ready']);

const messageOf = (error) => String(error?.message ?? error ?? 'Unknown error').slice(0, 600);
const short = (slug) => slug.split('/').pop();

/** Folder names of cloned repositories under one root: the repository's name, its owner's too when two share it. */
export function cloneDirs(repos) {
	const names = repos.map(short);
	const wanted = repos.map((slug, i) => (names.filter((n) => n === names[i]).length > 1 ? slug.replace('/', '-') : names[i]));
	// Still two alike (a/app, b/app and c/a-app): a number after the later ones.
	const taken = new Set();
	return wanted.map((name) => {
		let dir = name;
		for (let n = 2; taken.has(dir); n++) dir = `${name}-${n}`;
		taken.add(dir);
		return dir;
	});
}

/** The script, run in a Coder sandbox, that clones `repos` under `root` with the GitHub token of VERTEX_GIT_TOKEN. */
export function cloneScript(root, repos) {
	const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
	const dirs = cloneDirs(repos);
	return [
		'set -eu',
		`cd ${q(root)}`,
		// The token stays out of argv and out of .git/config: a header for the clone, then git's own
		// credential store (0600, in the sandbox's home) so that the agent can push from there.
		'auth=()',
		'if [ -n "${VERTEX_GIT_TOKEN:-}" ]; then',
		'  auth=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic $(printf \'x-access-token:%s\' "$VERTEX_GIT_TOKEN" | base64 | tr -d \'\\n\')")',
		'  umask 077; printf \'https://x-access-token:%s@github.com\\n\' "$VERTEX_GIT_TOKEN" > "$HOME/.vertex-git-credentials"; umask 022',
		'  git config --global credential.https://github.com.helper "store --file $HOME/.vertex-git-credentials"',
		'fi',
		...repos.map((slug, i) => `[ -d ${q(`${dirs[i]}/.git`)} ] || GIT_TERMINAL_PROMPT=0 git "\${auth[@]}" clone --quiet -- ${q(`https://github.com/${slug}.git`)} ${q(dirs[i])}`),
		'echo cloned',
	].join('\n');
}

/** Where a Git source is cloned on a machine: `<root>/vertex-repos/<owner>/<name>` (kept on its default branch). */
export function repoDir(root, slug) {
	return `${String(root).replace(/\/+$/, '')}/vertex-repos/${slug}`;
}

/**
 * Where one session works on a Git source on a machine, beside the shared clone:
 * `<root>/vertex-worktrees/<owner>/<name>/<session>` (a git worktree, or a clone of its own for a container).
 */
export function sessionDir(root, slug, id) {
	const leaf = String(id ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'session';
	return `${String(root).replace(/\/+$/, '')}/vertex-worktrees/${slug}/${leaf}`;
}

/**
 * The script that puts a GitHub repository on a machine (bash 3.2 and BSD tools too). The shared
 * clone `dir` is cloned unless a clone of it is there (then fetched), and `branch` (the default
 * branch when null) must exist on origin. Then, by `mode`:
 * - `check`: nothing more (start: a wrong repository or branch says so at once);
 * - `worktree`: a git worktree of the session at `into` on a new branch `work` made from `branch`
 *   (a number added when the name is taken), or on `branch` itself (the worktree that already has
 *   it when there is one: a branch lives in one worktree only). Sessions never share a checkout;
 *   `drop`, the session's previous worktree, is removed when nothing in it would be lost;
 * - `clone`: a clone of its own at `into` (a container sees only that folder, so a worktree, whose
 *   git data stays in the shared clone, would not work there), origin pointing at GitHub;
 * - `here`: `dir` itself is checked out (a workspace made for one session, the Coder sandbox).
 * With `keep` (a sandbox made again after its session was unarchived), a new branch `work` already
 * on origin is checked out from there instead of being made under another name (`VERTEX_RESUMED`).
 * Prints `VERTEX_GIT <branch> <checked out branch> <folder>`, or `VERTEX_ERR <sentence>` and exits 3.
 * The GitHub token comes in VERTEX_GIT_TOKEN and goes to git as a header in its environment,
 * never in argv or .git/config.
 */
export function gitPlaceScript({ dir, repo, branch = null, work = null, mode = 'check', into = '', drop = '', keep = false }) {
	if (!['check', 'worktree', 'clone', 'here'].includes(mode)) throw new Error(`Unknown mode ${mode}.`);
	const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
	return [
		'set -eu',
		'export GIT_TERMINAL_PROMPT=0',
		`dir=${q(dir)}; repo=${q(repo)}; branch=${q(branch ?? '')}; work=${q(work ?? '')}; mode=${mode}; into=${q(into)}; drop=${q(drop)}; keep=${keep ? 1 : 0}`,
		'fail() { echo "VERTEX_ERR $*"; exit 3; }',
		'has() { git rev-parse --verify --quiet "$1" >/dev/null 2>&1; }',
		'if [ -n "${VERTEX_GIT_TOKEN:-}" ]; then',
		'  GIT_CONFIG_COUNT=1; GIT_CONFIG_KEY_0=http.https://github.com/.extraheader',
		'  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf \'x-access-token:%s\' "$VERTEX_GIT_TOKEN" | base64 | tr -d \'\\n\')"',
		'  export GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0',
		'fi',
		'command -v git >/dev/null 2>&1 || fail "git is not installed there."',
		'if [ -d "$dir/.git" ]; then',
		'  origin=$(git -C "$dir" config --get remote.origin.url 2>/dev/null || true)',
		'  case "$origin" in',
		'    "https://github.com/$repo"|"https://github.com/$repo.git"|"git@github.com:$repo"|"git@github.com:$repo.git"|"ssh://git@github.com/$repo"|"ssh://git@github.com/$repo.git") ;;',
		'    *) fail "$dir is a clone of ${origin:-another repository}, not $repo: move it away, then try again." ;;',
		'  esac',
		'  git -C "$dir" fetch --quiet --prune origin || fail "git fetch of $repo failed in $dir."',
		'elif [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then',
		'  fail "$dir exists and is not a clone of $repo: move it away, then try again."',
		'else',
		'  mkdir -p "$(dirname "$dir")"',
		'  git clone --quiet -- "https://github.com/$repo.git" "$dir" || fail "git clone of $repo failed: check that the GitHub sign-in can read it."',
		'fi',
		'cd "$dir"',
		'if [ -z "$branch" ]; then',
		'  branch=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || true); branch=${branch#origin/}',
		'  [ -n "$branch" ] || branch=main',
		'fi',
		'if has "refs/remotes/origin/$branch"; then start="origin/$branch"; elif has "refs/heads/$branch"; then start=$branch; else fail "$repo has no branch $branch."; fi',
		'free() { name=$work; n=2; while has "refs/heads/$name" || has "refs/remotes/origin/$name"; do name="$work-$n"; n=$((n + 1)); done; }',
		'fresh() { path=$into; n=2; while [ -e "$path" ]; do path="$into-$n"; n=$((n + 1)); done; mkdir -p "$(dirname "$path")"; }',
		'name=$branch; path=$dir',
		'case "$mode" in',
		'  worktree)',
		'    git worktree prune 2>/dev/null || true',
		'    # The session\'s previous pick: its worktree goes when clean, its empty new branch with it.',
		'    if [ -n "$drop" ] && [ -d "$drop" ] && [ "$drop" != "$dir" ]; then',
		'      old=$(git -C "$drop" symbolic-ref --quiet --short HEAD 2>/dev/null || true)',
		'      if [ -z "$(git -C "$drop" status --porcelain 2>/dev/null)" ] && git worktree remove "$drop" >/dev/null 2>&1; then',
		'        case "$old" in vertex/*) [ -n "$(git rev-list -n 1 "$old" --not --remotes 2>/dev/null)" ] || git branch -D "$old" >/dev/null 2>&1 || true ;; esac',
		'      fi',
		'    fi',
		'    if [ -n "$work" ]; then',
		'      free; fresh',
		'      git worktree add --quiet --no-track -b "$name" "$path" "$start" >/dev/null || fail "Could not make the branch $name from $branch."',
		'    else',
		'      held=$(git worktree list --porcelain | awk -v b="branch refs/heads/$branch" \'/^worktree /{p=substr($0, 10)} $0 == b {print p; exit}\')',
		'      if [ -n "$held" ]; then path=$held',
		'      elif has "refs/heads/$branch"; then fresh; git worktree add --quiet "$path" "$branch" >/dev/null || fail "Could not check out $branch."',
		'      else fresh; git worktree add --quiet --track -b "$branch" "$path" "$start" >/dev/null || fail "Could not check out $branch."',
		'      fi',
		'    fi ;;',
		'  clone)',
		'    fresh',
		'    git clone --quiet -- "$dir" "$path" || fail "Could not copy the clone of $repo to $path."',
		'    cd "$path"',
		'    git remote set-url origin "https://github.com/$repo.git"',
		'    git fetch --quiet --prune origin || fail "git fetch of $repo failed in $path."',
		'    has "refs/remotes/origin/$branch" && start="origin/$branch" || start=$branch',
		'    if [ -n "$work" ]; then free; git checkout --quiet --no-track -B "$name" "$start" || fail "Could not make the branch $name from $branch."',
		'    else git checkout --quiet -B "$branch" "$start" || fail "Could not check out $branch."; git branch --quiet --set-upstream-to="origin/$branch" >/dev/null 2>&1 || true',
		'    fi ;;',
		'  here)',
		'    [ -z "$(git status --porcelain --untracked-files=no)" ] || fail "$dir has uncommitted changes: commit or stash them there first."',
		'    if [ -n "$work" ] && [ "$keep" = 1 ] && has "refs/remotes/origin/$work"; then',
		'      name=$work; git checkout --quiet --track -b "$name" "origin/$work" || fail "Could not check out $work."; echo VERTEX_RESUMED',
		'    elif [ -n "$work" ]; then free; git checkout --quiet --no-track -b "$name" "$start" || fail "Could not make the branch $name from $branch."',
		'    elif has "refs/heads/$branch"; then',
		'      git checkout --quiet "$branch" || fail "Could not check out $branch."',
		'      [ "$start" = "$branch" ] || git merge --quiet --ff-only "$start" >/dev/null 2>&1 || true',
		'    else git checkout --quiet --track -b "$branch" "$start" || fail "Could not check out $branch."',
		'    fi ;;',
		'esac',
		'echo "VERTEX_GIT $branch $name $path"',
	].join('\n');
}

/** What gitPlaceScript printed: `{ branch, work, path, resumed? }`, `{ error }` (a sentence for the person) or `{}`. */
export function gitOutcome(output) {
	const error = /^VERTEX_ERR (.+)$/m.exec(String(output ?? ''));
	if (error) return { error: error[1].trim() };
	const done = /^VERTEX_GIT (\S+) (\S+)(?: (.+))?$/m.exec(String(output ?? ''));
	const resumed = /^VERTEX_RESUMED$/m.test(String(output ?? ''));
	return done ? { branch: done[1], work: done[2], ...(done[3] ? { path: done[3].trim() } : {}), ...(resumed ? { resumed } : {}) } : {};
}

/**
 * @param {object} deps
 * @param {object} deps.store            the environments store (load, save, writeEnv, dropEnv)
 * @param {Function} deps.operation      startOperation(runner, request, options)
 * @param {Function} deps.runnerOf       the runner of an environment
 * @param {Map} deps.providers           plugin id -> {create, remove, label}
 * @param {Function} deps.githubToken    the GitHub token of the harness, or ''
 * @param {Function} deps.ready          (env) -> the start answer of a ready sandbox (control folder, workspace)
 * @param {Function} deps.scripts        () -> the Mac sandbox scripts of runtime-tools: { containerName, createScript, removeScript, image }
 * @param {Function} [deps.isArchived]   (sessionId) -> whether the session is archived now (an archive undone before its delete keeps the sandbox)
 */
export function createSandboxes({ store, operation, runnerOf, providers, githubToken, ready, scripts, image = () => scripts().image(), isArchived = async () => true, log = (line) => console.error(`[environments] ${line}`), now = () => Date.now() }) {
	const jobs = new Map(); // key -> promise of the making
	const removing = new Map(); // key -> promise of the delete

	const provider = () => {
		for (const [by, p] of providers) return { by, ...p };
		return null;
	};
	const available = (hasRuntime) => ({ coder: provider() ? { label: provider().label ?? 'Coder' } : null, mac: Boolean(hasRuntime) });

	const byKey = (data, key) => data.environments.find((e) => e.sandbox?.key === key);
	const live = (data) => data.environments.filter((e) => e.sandbox && LIVE.has(e.sandbox.state));

	/**
	 * What the making does now (`text`), with the provider's last log line (`detail`). Each new
	 * step is kept with its start time in `phases`, so the picker shows what was done and how long
	 * each took, next to the one under way.
	 */
	const step = async (env, text, detail = null) => {
		const s = env.sandbox;
		const said = String(text ?? '').slice(0, 160);
		if (said && said !== s.step) {
			s.phases = [...(s.phases ?? []), { text: said, at: new Date(now()).toISOString() }].slice(-20);
		}
		s.step = said || s.step;
		s.detail = detail ? String(detail).slice(0, 200) : null;
		await store.save();
	};
	const fail = async (env, error) => {
		env.sandbox.state = 'failed';
		env.sandbox.error = messageOf(error);
		env.sandbox.step = null;
		env.sandbox.detail = null;
		await store.save();
		log(`sandbox ${env.sandbox.key} failed: ${env.sandbox.error}`);
		void remove(env.sandbox.key, 'failed').catch(() => {});
	};

	const run = async (exec, runner, command, { env = {}, timeoutMs }) => {
		let output = '';
		const result = await operation(runner, { action: 'exec', command, env, timeoutMs }, { onEvent: (event) => { if (typeof event?.text === 'string') output = (output + event.text).slice(-4000); } }).done;
		if (result.status !== 'done' || (result.exitCode ?? 0) !== 0) {
			// A sentence the script wrote for the person (gitPlaceScript) says it better than its output.
			const said = gitOutcome(output).error;
			throw new Error(said ?? `${exec} failed${result.status === 'timed_out' ? ' (timed out)' : ''}: ${output.trim().split('\n').slice(-4).join(' ') || `exit code ${result.exitCode}`}`);
		}
		return output;
	};
	/**
	 * Puts the sandbox's Git source on its branch (or a new one): checked out in `dir` itself
	 * (`here`), or in a clone of its own at `into` (`clone`). Keeps the branch and folder it works in.
	 */
	const placeGit = async (env, runner, dir, { mode = 'here', into = '' } = {}) => {
		const g = env.sandbox.git;
		const token = await githubToken();
		const keep = Boolean(env.sandbox.restoredFrom);
		const out = await run(`git clone of ${g.repo}`, runner, gitPlaceScript({ dir, repo: g.repo, branch: g.branch, work: g.work, mode, into, keep }), { env: token ? { VERTEX_GIT_TOKEN: token } : {}, timeoutMs: CLONE_LIMIT_MS });
		const placed = gitOutcome(out);
		env.sandbox.git = { ...g, branch: placed.branch ?? g.branch, workBranch: placed.work ?? null, path: placed.path ?? (mode === 'here' ? dir : into), ...(keep ? { resumed: Boolean(placed.resumed) } : {}) };
		await store.save();
		return env.sandbox.git.path;
	};

	const makeCoder = async (env) => {
		const p = provider();
		if (!p) throw new Error('No sandbox provider is running in this harness: activate the Coder dev box plugin.');
		env.sandbox.provider = p.by; // kept before the making, so a restart mid-way still knows who deletes it
		await step(env, `Making a ${p.label ?? 'Coder'} workspace`);
		const made = await p.create({ key: env.sandbox.key, name: env.name, repos: [...(env.sandbox.repos ?? [])], onStep: (text, detail) => { void step(env, String(text).slice(0, 120), detail); } });
		const ssh = checkSsh(made?.ssh);
		env.ssh = ssh;
		env.sandbox.provider = p.by;
		if (made?.workspace) env.sandbox.workspace = String(made.workspace).slice(0, 200);
		await store.save();
		await step(env, 'Checking the workspace');
		const checked = await operation(runnerOf(env), { action: 'preflight', tools: ['bash', 'python3', 'git'], timeoutMs: 30_000 }).done;
		if (!checked.ready) throw new Error(checked.checks.filter((c) => c.status === 'failed').map((c) => c.message).join(' ') || 'The workspace is not ready.');
		const repos = env.sandbox.repos ?? [];
		if (repos.length) {
			await step(env, `Cloning ${repos.map(short).join(', ')}`);
			const token = await githubToken();
			await run('git clone', runnerOf(env), cloneScript(ssh.root, repos), { env: token ? { VERTEX_GIT_TOKEN: token } : {}, timeoutMs: CLONE_LIMIT_MS });
			if (repos.length === 1) env.ssh = checkSsh({ ...ssh, root: `${ssh.root.replace(/\/$/, '')}/${cloneDirs(repos)[0]}` });
			if (env.sandbox.git && repos.length === 1) {
				await step(env, `Checking out ${env.sandbox.git.branch ?? 'the default branch'}`);
				await placeGit(env, runnerOf(env), env.ssh.root);
			}
		}
	};

	const makeDocker = async (env) => {
		await step(env, `Starting a container on ${env.device.name} (Docker is started there if it is not running; the first time, Docker downloads ${env.sandbox.image} before the container appears: a few minutes)`);
		const runner = { ...runnerOf(env) };
		delete runner.sandbox; // the container is made from the Mac itself
		if (env.sandbox.git && env.sandbox.restoredFrom && env.sandbox.git.path) {
			// Made again after an unarchive: the session's own clone on the Mac was kept (only the
			// container went), with its changes; the new container mounts it as it was.
			await step(env, `Using the session's folder ${env.device.root} on ${env.device.name}`);
		} else if (env.sandbox.git) {
			// The shared clone on the Mac (<folder>/vertex-repos/...) is copied into a clone of this
			// sandbox's own: the container sees only that copy, and no other session checks out there.
			await step(env, `Cloning ${env.sandbox.git.repo} on ${env.device.name}`);
			const own = await placeGit(env, runner, repoDir(env.device.root, env.sandbox.git.repo), { mode: 'clone', into: sessionDir(env.device.root, env.sandbox.git.repo, env.sandbox.key) });
			env.device = { ...env.device, root: own };
			await store.save();
		}
		const out = await run('Starting the container', runner, scripts().createScript({ container: env.sandbox.container, root: env.device.root, image: env.sandbox.image, key: env.sandbox.key }), { timeoutMs: CREATE_LIMIT_MS });
		if (!/ready/.test(out)) throw new Error(`The container started, but has no git: use an image with git (VERTEX_SANDBOX_IMAGE). ${out.trim().slice(-300)}`);
	};

	const make = (env) => {
		const key = env.sandbox.key;
		const job = (async () => {
			try {
				if (env.sandbox.via === 'docker') await makeDocker(env); else await makeCoder(env);
				// Archived or deleted while it was being made.
				if (env.sandbox.state !== 'creating') return;
				env.sandbox.state = 'ready';
				env.sandbox.step = null;
				env.sandbox.detail = null;
				env.sandbox.readyAt = new Date(now()).toISOString();
				await store.save();
			} catch (error) {
				if (env.sandbox.state === 'creating') await fail(env, error);
			} finally {
				jobs.delete(key);
			}
		})();
		jobs.set(key, job);
		return job;
	};

	/**
	 * Starts a sandbox from `source` (an environment, or null for none) and the repositories picked.
	 * Answers its status at once, or once ready if that comes within `waitMs`.
	 */
	const begin = async ({ source, repos = [], git = null, waitMs = 1_500 }) => {
		const data = await store.load();
		if (live(data).length >= MAX_LIVE) throw Object.assign(new Error(`There are already ${MAX_LIVE} sandboxes: archive sessions you are done with first.`), { status: 409 });
		const key = randomBytes(6).toString('hex');
		const at = new Date(now()).toISOString();
		// A Git source: that repository alone, on its branch, or on a new vertex/ branch made from it.
		const gitPick = git ? { repo: git.repo, branch: git.branch ?? null, newBranch: git.newBranch !== false, work: git.newBranch !== false ? (git.work || `vertex/${key}`) : null } : null;
		if (gitPick) repos = [gitPick.repo];
		const base = { id: randomUUID(), folders: [], repos: [], env: source?.env ?? '', setup: source?.setup ?? '', createdAt: at, updatedAt: at, lastUsedAt: at };
		let env;
		if (source?.kind === 'device') {
			const folder = source.device.root.split('/').filter(Boolean).pop() ?? source.device.root;
			const label = gitPick ? short(gitPick.repo) : folder;
			env = { ...base, name: `${label} (sandbox on ${source.device.name})`.slice(0, 80), kind: 'device', device: { ...source.device }, sandbox: { key, via: 'docker', state: 'creating', container: scripts().containerName(key), image: image(), from: source.id, createdAt: at, ...(gitPick ? { git: gitPick } : {}) } };
		} else if (!source || source.kind === 'repos' || source.managed || (gitPick && source.kind === 'server')) {
			if (!provider()) throw new Error('Sandboxed sessions on the server need the Coder dev box plugin, which is not active. Activate it, or pick a Mac folder to sandbox there.');
			const picked = repos.length ? repos : source?.repos ?? [];
			// The Coder dev box picked: a workspace of its own for the session, named like the dev box.
			const label = picked.length ? picked.map(short).join(', ') : source?.managed ? source.name : 'workspace';
			env = { ...base, name: `${label} (sandbox)`.slice(0, 80), kind: 'ssh', ssh: null, sandbox: { key, via: 'coder', state: 'creating', repos: picked, from: source?.id ?? null, createdAt: at, ...(gitPick ? { git: gitPick } : {}) } };
		} else {
			throw new Error('A sandboxed session runs in its own Coder workspace (Default or a Repositories environment) or in a container on a Mac (a Mac folder). Server folders and SSH runners cannot be sandboxed.');
		}
		data.environments.push(env);
		await store.writeEnv(env);
		await store.save();
		const job = make(env);
		await Promise.race([job, new Promise((r) => { setTimeout(r, waitMs); })]);
		return status(key);
	};

	/** What the picker shows of a sandbox; once ready, the start answer of its environment too. */
	const status = async (key) => {
		const data = await store.load();
		const env = byKey(data, key);
		if (!env) throw Object.assign(new Error('No such sandbox.'), { status: 404 });
		const s = env.sandbox;
		// A failed one is deleted at once: it stays "failed" for the picker that follows it.
		const out = { sandbox: { key, via: s.via, state: s.error && !LIVE.has(s.state) ? 'failed' : s.state, step: s.step ?? null, detail: s.detail ?? null, phases: s.phases ?? [], startedAt: s.createdAt ?? null, error: s.error ?? null, ...(s.git ? { git: { repo: s.git.repo, branch: s.git.branch, newBranch: s.git.newBranch, workBranch: s.git.workBranch ?? null } } : {}) } };
		if (s.state !== 'ready') return out;
		return { ...out, ...(await ready(env)) };
	};

	/** Deletes a sandbox's container (or workspace). Idempotent; a failure is kept for the sweep to retry. */
	const remove = (key, why) => {
		if (removing.has(key)) return removing.get(key);
		const job = (async () => {
			const data = await store.load();
			const env = byKey(data, key);
			if (!env || env.sandbox.state === 'deleted') return false;
			env.sandbox.state = 'deleting';
			env.sandbox.why = why;
			await store.save();
			await jobs.get(key)?.catch(() => {});
			try {
				if (env.sandbox.via === 'docker') {
					const runner = { ...runnerOf(env) };
					delete runner.sandbox;
					await run('Deleting the container', runner, scripts().removeScript({ container: env.sandbox.container }), { timeoutMs: 60_000 });
				} else {
					const p = (env.sandbox.provider && providers.get(env.sandbox.provider)) || provider();
					if (!p) throw new Error(`${env.sandbox.provider ?? 'The sandbox provider'} is not running in this harness`);
					await p.remove({ key });
				}
				env.sandbox.state = 'deleted';
				env.sandbox.deletedAt = new Date(now()).toISOString();
				delete env.sandbox.removeError;
				await store.save();
				log(`sandbox ${key} deleted (${why})`);
				return true;
			} catch (error) {
				env.sandbox.state = 'deleting';
				env.sandbox.removeError = messageOf(error);
				await store.save();
				log(`sandbox ${key}: delete failed, retried later: ${env.sandbox.removeError}`);
				return false;
			} finally {
				removing.delete(key);
			}
		})();
		removing.set(key, job);
		return job;
	};

	/** A session was archived: the sandboxes it (alone) was bound to go. */
	const archived = async (sessionId) => {
		const data = await store.load();
		const record = data.sessions[sessionId];
		if (!record || record.inherited) return;
		const env = data.environments.find((e) => e.id === record.envId && e.sandbox);
		if (!env || !LIVE.has(env.sandbox.state)) return;
		const others = Object.entries(data.sessions).filter(([sid, r]) => sid !== sessionId && !r.inherited && r.envId === env.id);
		if (others.length) return;
		// Unarchived again before the delete began: the sandbox stays.
		if (!(await isArchived(sessionId))) return;
		await remove(env.sandbox.key, 'session archived');
	};

	/**
	 * A session whose sandbox was deleted (archived, then unarchived): its sandbox is made again
	 * under a new key, in the environment record the session is bound to, from what was kept of the
	 * first one (the provider, the repositories, the Git source and its new branch, the Mac folder).
	 * Answers `{key, restored}` (restored false: its sandbox is there or under way), or null when the session
	 * has no sandbox to make again. A delete still running is waited for first.
	 */
	const restore = async (sessionId) => {
		const data = await store.load();
		const record = data.sessions[sessionId];
		if (!record || record.inherited) return null;
		const env = data.environments.find((e) => e.id === record.envId && e.sandbox);
		if (!env) return null;
		await removing.get(env.sandbox.key)?.catch(() => {});
		const old = env.sandbox;
		if (LIVE.has(old.state)) return { key: old.key, restored: false };
		if (old.state === 'deleting' || old.state === 'failed') {
			// A delete left to retry (its Mac or Coder did not answer): it must be done before a new one, or the old would be forgotten.
			await remove(old.key, old.why ?? 'retry');
			if (env.sandbox.state !== 'deleted') throw new Error(`The previous sandbox of this session could not be deleted yet (${env.sandbox.removeError ?? 'unknown error'}), so no new one was made: try again in a few minutes.`);
		}
		if (live(data).length >= MAX_LIVE) throw Object.assign(new Error(`There are already ${MAX_LIVE} sandboxes: archive sessions you are done with first.`), { status: 409 });
		const key = randomBytes(6).toString('hex');
		const at = new Date(now()).toISOString();
		const git = old.git ? { repo: old.git.repo, branch: old.git.branch ?? null, newBranch: old.git.newBranch, work: old.git.workBranch ?? old.git.work ?? null, ...(old.via === 'docker' && old.git.path ? { path: old.git.path, workBranch: old.git.workBranch ?? null } : {}) } : null;
		env.sandbox = {
			key, via: old.via, state: 'creating', from: old.from ?? null, createdAt: at,
			restoredFrom: old.key, restores: (old.restores ?? 0) + 1,
			...(old.provider ? { provider: old.provider } : {}),
			...(old.repos ? { repos: [...old.repos] } : {}),
			...(old.via === 'docker' ? { container: scripts().containerName(key), image: old.image ?? image() } : {}),
			...(git ? { git } : {}),
		};
		if (old.via !== 'docker') env.ssh = null;
		env.updatedAt = at;
		await store.writeEnv(env);
		await store.save();
		log(`sandbox ${old.key} of ${sessionId} made again as ${key}`);
		make(env);
		return { key, restored: true };
	};

	/** Unbound sandboxes past an hour, failed ones and deletes left to retry. Also after a restart: makings cut by it. */
	const sweep = async ({ archivedIds = new Set() } = {}) => {
		const data = await store.load();
		const bound = new Set(Object.values(data.sessions).map((r) => r.envId));
		for (const env of data.environments.filter((e) => e.sandbox)) {
			const s = env.sandbox;
			if (s.state === 'creating' && !jobs.has(s.key)) { await fail(env, new Error('The harness restarted while the sandbox was being made.')); continue; }
			if (s.state === 'deleting' && !removing.has(s.key)) { void remove(s.key, s.why ?? 'retry'); continue; }
			if (s.state === 'failed') { void remove(s.key, 'failed'); continue; }
			if (s.state !== 'ready') continue;
			const owners = Object.entries(data.sessions).filter(([, r]) => r.envId === env.id && !r.inherited).map(([sid]) => sid);
			if (!bound.has(env.id) && now() - Date.parse(s.readyAt ?? s.createdAt) > UNBOUND_MS) void remove(s.key, 'never used');
			else if (owners.length && owners.every((sid) => archivedIds.has(sid))) void remove(s.key, 'session archived');
		}
		// Deleted sandboxes no session is bound to are forgotten.
		const keep = data.environments.filter((e) => !(e.sandbox?.state === 'deleted' && !bound.has(e.id)));
		if (keep.length !== data.environments.length) {
			for (const e of data.environments) if (!keep.includes(e)) await store.dropEnv(e.id);
			data.environments.splice(0, data.environments.length, ...keep);
			await store.save();
		}
	};

	/** The text every operation of a session whose sandbox is gone fails with, or undefined. */
	const gone = (env) => {
		const s = env?.sandbox;
		if (!s || LIVE.has(s.state)) return undefined;
		// A failed one is being deleted (or is) at once: still say why it is not there.
		if (s.restoredFrom && (s.state === 'failed' || s.error)) return `This session's sandbox could not be made again after it was unarchived (${s.error ?? 'unknown error'}). It is tried again in a few minutes; or start a new sandboxed session.`;
		return s.state === 'failed' || s.error
			? `This session's sandbox could not be made (${s.error ?? 'unknown error'}). Start a new sandboxed session.`
			: 'This session\'s sandbox was deleted when the session was archived. Unarchive the session to make it again.';
	};

	return { available, begin, status, remove, archived, restore, sweep, gone, jobs };
}
