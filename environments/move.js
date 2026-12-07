/**
 * Moving a started session between the harness server ("the cloud") and a folder
 * on a Mac running Vertex for Mac, in either direction.
 *
 * The session itself never moves: its history, model, preset, connectors and
 * logs stay in this dsh. What moves is the workspace its tools act on:
 *
 * - a git folder: the commits of its branch that the remote may not have (a git
 *   bundle; the whole history of HEAD when the destination cannot fetch the
 *   remote), its staged and unstaged changes (two binary patches) and its new
 *   files that git does not ignore (a tar). Ignored files (build output,
 *   node_modules, most logs) stay behind.
 * - any other folder: its files (a tar).
 *
 * Every step runs through the worker protocol of runtime-tools (`exec`, ranged
 * `read`, `write`), so the same code drives this server's own worker and a Mac's
 * Vertex, and needs nothing new on the Mac. Each runner works in its home folder:
 * the package is staged in `<home>/.vertex-runtime/move-<id>/` and removed after.
 *
 * Only once the destination has everything is the source cleaned: its changes
 * go into a `git stash` named after the move, so nothing is ever deleted and the
 * old folder no longer competes with the new one.
 */

import { posix } from 'node:path';

/** At most this much travels in one move (the packed, compressed size). */
export const MAX_PACKAGE = 512 * 1024 * 1024;
/** Bytes per read and write: the worker protocol's 4 MiB file limit. */
export const CHUNK = 4 * 1024 * 1024;
const STEP_MS = 10 * 60_000;

export const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/** Shell prelude shared by the scripts: strict mode, the staging folder, a failure helper. */
const prelude = (id) => [
	'set -eu',
	'export GIT_TERMINAL_PROMPT=0 LC_ALL=C',
	`ID=${quote(id)}`,
	'R=$(pwd -P)',
	'D="$R/.vertex-runtime/move-$ID"',
	'fail() { echo "VERTEX_MOVE error=$*"; exit 3; }',
	'say() { echo "VERTEX_MOVE $1=$2"; }',
	// The folders git status and stash must never count: the runner's own, and git-pr-status's worktree pool.
	'X1=":(exclude).vertex-runtime"; X2=":(exclude).agents"',
].join('\n');

/**
 * What the destination folder is: run on the destination, in its home.
 * Prints `state` (missing | empty | repo | files | dirty), `origin`, `branch`,
 * `top` and `fetch` (1 when `git ls-remote` reaches ORIGIN from there).
 */
export function probeScript({ id, target, origin = '' }) {
	return [prelude(id),
		`T=${quote(target)}; O=${quote(origin)}`,
		'if [ ! -e "$T" ]; then say state missing',
		'elif [ ! -d "$T" ]; then fail "$T is a file, not a folder."',
		'elif [ -z "$(ls -A "$T" 2>/dev/null | grep -v "^.vertex-runtime$" || true)" ]; then say state empty',
		'elif top=$(git -C "$T" rev-parse --show-toplevel 2>/dev/null); then',
		'  say top "$top"',
		'  [ "$(cd "$top" && pwd -P)" != "$(cd "$T" && pwd -P)" ] || say toplevel 1',
		'  say origin "$(git -C "$T" remote get-url origin 2>/dev/null || true)"',
		'  say branch "$(git -C "$T" symbolic-ref --short -q HEAD || true)"',
		'  if [ -n "$(git -C "$T" status --porcelain -- . "$X1" "$X2")" ]; then say state dirty; else say state repo; fi',
		'else say state files; fi',
		'if [ -n "$O" ] && command -v git >/dev/null 2>&1 && git ls-remote -q --exit-code -- "$O" HEAD >/dev/null 2>&1; then say fetch 1; else say fetch 0; fi',
	].join('\n');
}

/**
 * Pack the source folder SOURCE into `$D/pack.tgz`: run on the source, in its home.
 * `full` bundles the whole history of HEAD (the destination cannot fetch the remote).
 */
export function packScript({ id, source, full = false, max = MAX_PACKAGE }) {
	return [prelude(id),
		`S=${quote(source)}; FULL=${full ? 1 : 0}; MAX=${Number(max)}`,
		// tar into a file of at most MAX+1 bytes: a folder too big to move stops packing as soon as that is known.
		'big() { echo "VERTEX_MOVE error=$S packs to more than $((MAX / 1048576)) MiB, more than a move carries. Commit and push the large files, or git-ignore them, then move again."; rm -rf "$D"; exit 3; }',
		// tar's own status is kept (no pipefail in sh): past MAX it dies of SIGPIPE, which is the size error; any other failure stops the move.
		'bounded() { out=$1; shift; { t=0; tar -czf - "$@" || t=$?; echo "$t" > "$out.rc"; } | head -c $((MAX + 1)) > "$out"; [ "$(wc -c < "$out" | tr -d " ")" -le "$MAX" ] || big; rc=$(cat "$out.rc"); rm -f "$out.rc"; [ "$rc" = 0 ] || fail "tar could not read everything in $S (exit $rc): check the permissions of its files."; }',
		'[ -d "$S" ] || fail "$S does not exist any more."',
		'rm -rf "$D"; mkdir -p "$D/p"',
		'cd "$S"',
		'if top=$(git rev-parse --show-toplevel 2>/dev/null) && [ "$(cd "$top" && pwd -P)" = "$(pwd -P)" ]; then',
		'  head=$(git rev-parse --verify -q "HEAD^{commit}" || true)',
		'  [ -n "$head" ] || fail "This repository has no commit yet: commit once, then move the session."',
		'  branch=$(git symbolic-ref --short -q HEAD || true)',
		'  say kind git; say head "$head"; say branch "$branch"',
		'  say origin "$(git remote get-url origin 2>/dev/null || true)"',
		'  refs="HEAD"; [ -z "$branch" ] || refs="HEAD refs/heads/$branch"',
		// The commits the remote may lack; none at all is fine (the destination fetches HEAD from the remote).
		'  if [ "$FULL" = 1 ]; then git bundle create "$D/p/repo.bundle" $refs >/dev/null 2>&1 || fail "git bundle failed."',
		'  else git bundle create "$D/p/repo.bundle" $refs --not --remotes >/dev/null 2>&1 || rm -f "$D/p/repo.bundle"; fi',
		'  git diff --binary HEAD -- . "$X1" "$X2" > "$D/p/changes.patch"',
		'  git diff --binary --cached -- . "$X1" "$X2" > "$D/p/staged.patch"',
		'  git ls-files -z --others --exclude-standard -- . "$X1" "$X2" > "$D/untracked.list"',
		'  if [ -s "$D/untracked.list" ]; then bounded "$D/p/untracked.tgz" --null -T "$D/untracked.list"; fi',
		'  say changed "$(git diff --name-only HEAD -- . "$X1" "$X2" | wc -l | tr -d " ")"',
		'  say untracked "$(tr -cd "\\0" < "$D/untracked.list" | wc -c | tr -d " ")"',
		'  say ahead "$(git rev-list --count HEAD --not --remotes 2>/dev/null || echo 0)"',
		'else',
		'  say kind files',
		'  bounded "$D/p/files.tgz" --exclude ./.vertex-runtime .',
		'fi',
		'tar -czf "$D/pack.tgz" -C "$D/p" .',
		'say size "$(wc -c < "$D/pack.tgz" | tr -d " ")"',
	].join('\n');
}

/**
 * Unpack `$D/part-*` into the destination: run on the destination, in its home.
 *
 * - `mode: 'inplace'`: TARGET is the folder itself (a Mac folder): cloned when
 *   missing or empty, else it must be a clean clone of the same repository.
 * - `mode: 'pool'`: TARGET is a clone on this server; the session gets a worktree
 *   of the branch in `<clone>/.agents/worktrees/` (git-pr-status's pool), or the
 *   worktree that already has that branch.
 * - `kind: 'files'`: TARGET must be missing or empty and gets the files.
 */
export function applyScript({ id, target, mode, kind, origin = '', branch = '', head = '', fetch = true, worktreeName = '' }) {
	return [prelude(id),
		`T=${quote(target)}; O=${quote(origin)}; B=${quote(branch)}; H=${quote(head)}; FETCH=${fetch ? 1 : 0}; W=${quote(worktreeName)}`,
		'ls "$D"/part-* >/dev/null 2>&1 || fail "The package did not arrive."',
		'cat "$D"/part-* > "$D/pack.tgz"; rm -f "$D"/part-*',
		'mkdir -p "$D/p"; tar -xzf "$D/pack.tgz" -C "$D/p"; P="$D/p"',
		kind === 'files' ? [
			'if [ -e "$T" ] && [ -n "$(ls -A "$T" | grep -v "^.vertex-runtime$" || true)" ]; then fail "$T is not empty."; fi',
			// The session works in TARGET from now on: the path said below is where the shell stands.
			'mkdir -p "$T"; tar -xzf "$P/files.tgz" -C "$T"; cd "$T"',
		].join('\n') : [
			mode === 'pool' ? [
				'cd "$T"',
				'[ ! -f "$P/repo.bundle" ] || git fetch -q "$P/repo.bundle" HEAD || fail "The branch commits could not be added to the clone."',
				'[ "$FETCH" = 0 ] || git fetch -q origin || true',
				'git cat-file -e "$H^{commit}" 2>/dev/null || fail "Commit $H is neither on the remote nor in the package."',
				'grep -qx ".agents/" .git/info/exclude 2>/dev/null || { mkdir -p .git/info; echo ".agents/" >> .git/info/exclude; }',
				'wt=""',
				'if [ -n "$B" ]; then wt=$(git worktree list --porcelain | awk -v b="branch refs/heads/$B" \'/^worktree /{w=substr($0,10)} $0==b{print w; exit}\'); fi',
				'if [ -n "$wt" ]; then',
				'  [ -z "$(git -C "$wt" status --porcelain -- . "$X1" "$X2")" ] || fail "$wt already has $B checked out with uncommitted changes."',
				'  cd "$wt"; T="$wt"',
				'  cur=$(git rev-parse HEAD)',
				'  if [ "$cur" != "$H" ]; then git merge-base --is-ancestor "$cur" "$H" || fail "Branch $B has commits here that the moved session does not have."; git merge -q --ff-only "$H"; fi',
				'else',
				'  T="$PWD/.agents/worktrees/$W"; n=2; while [ -e "$T" ]; do T="$PWD/.agents/worktrees/$W-$n"; n=$((n+1)); done',
				'  mkdir -p "$PWD/.agents/worktrees"',
				'  if [ -z "$B" ]; then git worktree add -q --detach "$T" "$H"',
				'  elif tip=$(git rev-parse -q --verify "refs/heads/$B"); then',
				'    [ "$tip" = "$H" ] || git merge-base --is-ancestor "$tip" "$H" || fail "Branch $B has commits here that the moved session does not have."',
				'    git branch -q -f "$B" "$H"; git worktree add -q "$T" "$B"',
				'  else git worktree add -q -b "$B" "$T" "$H"; fi',
				'  cd "$T"',
				'  [ -z "$B" ] || git branch -q --set-upstream-to="origin/$B" >/dev/null 2>&1 || true',
				'fi',
			].join('\n') : [
				'if [ ! -e "$T" ] || [ -z "$(ls -A "$T" | grep -v "^.vertex-runtime$" || true)" ]; then',
				'  if [ "$FETCH" = 1 ] && [ -n "$O" ]; then',
				// git clone wants a missing or empty folder: keep a runner folder aside meanwhile.
				'    keep=""; if [ -d "$T/.vertex-runtime" ]; then keep="$D/runtime-kept"; mv "$T/.vertex-runtime" "$keep"; fi',
				'    git clone -q -- "$O" "$T" || fail "git clone of $O failed on this computer."',
				'    [ -z "$keep" ] || mv "$keep" "$T/.vertex-runtime"',
				'  else',
				'    mkdir -p "$T"; git -C "$T" init -q; [ -z "$O" ] || git -C "$T" remote add origin "$O"',
				'  fi',
				'  say cloned 1',
				'fi',
				'cd "$T"',
				'top=$(git rev-parse --show-toplevel 2>/dev/null) || fail "$T is not a git repository."',
				'[ "$(cd "$top" && pwd -P)" = "$(pwd -P)" ] || fail "$T is inside another repository ($top): choose its top folder."',
				'[ -z "$(git status --porcelain -- . "$X1" "$X2")" ] || fail "$T has uncommitted changes: commit or stash them there first."',
				'[ ! -f "$P/repo.bundle" ] || git fetch -q "$P/repo.bundle" HEAD || fail "The branch commits could not be added to this repository."',
				'[ "$FETCH" = 0 ] || git fetch -q origin || true',
				'git cat-file -e "$H^{commit}" 2>/dev/null || fail "Commit $H is neither on the remote nor in the package."',
				'say previous "$(git symbolic-ref --short -q HEAD || git rev-parse --short HEAD 2>/dev/null || true)"',
				'if [ -n "$B" ]; then',
				'  if tip=$(git rev-parse -q --verify "refs/heads/$B"); then [ "$tip" = "$H" ] || git merge-base --is-ancestor "$tip" "$H" || fail "Branch $B has commits here that the moved session does not have."; fi',
				'  git checkout -q -B "$B" "$H" || fail "Branch $B could not be checked out here (is it checked out in another worktree?)."',
				'  git branch -q --set-upstream-to="origin/$B" >/dev/null 2>&1 || true',
				'else git checkout -q --detach "$H"; fi',
			].join('\n'),
			'[ ! -s "$P/changes.patch" ] || git apply --binary --whitespace=nowarn "$P/changes.patch" || fail "The uncommitted changes did not apply."',
			'[ ! -s "$P/staged.patch" ] || git apply --cached --binary --whitespace=nowarn "$P/staged.patch" || say warning "staged changes are unstaged here"',
			'[ ! -f "$P/untracked.tgz" ] || tar -xzkf "$P/untracked.tgz" 2>/dev/null || say warning "some new files already existed here and were kept"',
		].join('\n'),
		'say path "$(pwd -P)"',
		'cd "$R"; rm -rf "$D"',
	].join('\n');
}

/** After a successful move: stash what the source still has, and remove its package. */
export function finishSourceScript({ id, source, message }) {
	return [prelude(id),
		`S=${quote(source)}; M=${quote(message)}`,
		'rm -rf "$D"',
		'cd "$S" 2>/dev/null || exit 0',
		'if git rev-parse --show-toplevel >/dev/null 2>&1 && [ -n "$(git status --porcelain -- . "$X1" "$X2")" ]; then',
		// A stash is a commit: without a git identity here, sign it as Vertex rather than fail.
		'  who=""; git config user.email >/dev/null 2>&1 || [ -n "${GIT_COMMITTER_EMAIL:-}" ] || who="-c user.name=Vertex -c user.email=vertex@localhost"',
		'  git $who stash push -q -u -m "$M" -- . "$X1" "$X2" && say stashed 1',
		'fi',
	].join('\n');
}

export function cleanupScript({ id }) {
	return [prelude(id), 'rm -rf "$D"'].join('\n');
}

/** `VERTEX_MOVE key=value` lines of a script's output. */
export function parseSays(output) {
	const out = {};
	for (const line of String(output).split('\n')) {
		const m = /^VERTEX_MOVE ([a-z]+)=(.*)$/.exec(line);
		if (m) out[m[1]] = m[2];
	}
	return out;
}

/** A worktree folder name for a branch: like git-pr-status's, slashes become dashes. */
export function worktreeName(branch, id) {
	const name = String(branch || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
	return name || `moved-${String(id).slice(0, 8)}`;
}

/**
 * Run one script on a runner and parse it. Throws the script's own `error=` text,
 * or the end of its output when it failed some other way.
 */
export async function runScript(startOperation, runner, command, { env = {}, signal, timeoutMs = STEP_MS } = {}) {
	let output = '';
	const op = startOperation(runner, { action: 'exec', command, env, timeoutMs }, { signal, onEvent: (event) => { if (typeof event?.text === 'string') output += event.text; } });
	const result = await op.done;
	const says = parseSays(output);
	if (says.error) throw new Error(says.error);
	if (result?.status !== 'done' || (result.exitCode ?? 0) !== 0) {
		const tail = output.split('\n').filter((l) => l && !l.startsWith('VERTEX_MOVE ')).slice(-4).join(' ').slice(-600);
		throw new Error(`${result?.status === 'timed_out' ? 'Timed out' : `Failed (exit ${result?.exitCode ?? '?'})`}${tail ? `: ${tail}` : '.'}`);
	}
	return says;
}

/**
 * Copy `<home>/.vertex-runtime/move-<id>/pack.tgz` from one runner to `part-*` files
 * on the other, 4 MiB at a time.
 * @returns the number of bytes copied.
 */
export async function copyPackage(startOperation, from, to, { id, size, signal, onProgress = () => {} }) {
	const dir = posix.join('.vertex-runtime', `move-${id}`);
	let offset = 0, part = 0;
	do {
		const read = await startOperation(from, { action: 'read', path: posix.join(dir, 'pack.tgz'), offset, length: CHUNK, timeoutMs: 120_000 }, { signal }).done;
		const bytes = Buffer.from(read?.base64 ?? '', 'base64');
		if (bytes.length === 0 && offset < size) throw new Error('The package could not be read back from the source.');
		await startOperation(to, { action: 'write', path: posix.join(dir, `part-${String(part).padStart(5, '0')}`), base64: bytes.toString('base64'), timeoutMs: 120_000 }, { signal }).done;
		offset += bytes.length; part++;
		onProgress(offset, size);
	} while (offset < size);
	return offset;
}

/**
 * Move a workspace from one runner to another.
 *
 * `source`: `{ runner, path, env? }`, the runner rooted at its home folder.
 * `pick(info)`: given what the source is (`{ kind: 'git' | 'files', origin, branch }`),
 * answers the destination: `{ runner, target, mode: 'inplace' | 'pool', env?,
 * fetch?, check?(probe) }`. Without `fetch` the destination is probed first and
 * `check` may refuse what it found.
 * @returns what was moved and where it landed.
 */
export async function transferWorkspace({ startOperation, id, source, pick, signal, onProgress, onStep = () => {}, stashMessage, maxPackage = MAX_PACKAGE }) {
	const step = (runner, command, env) => runScript(startOperation, runner, command, { env: env ?? {}, signal });
	onStep('checking');
	const about = await step(source.runner, probeScript({ id, target: source.path }), source.env);
	if (about.state === 'missing') throw new Error(`${source.path} does not exist any more.`);
	const kind = (about.state === 'repo' || about.state === 'dirty') && about.toplevel === '1' ? 'git' : 'files';
	const info = { kind, origin: kind === 'git' ? about.origin ?? '' : '', branch: kind === 'git' ? about.branch ?? '' : '' };
	const dest = await pick(info);
	let destination = null;
	try {
		let fetch = dest.fetch;
		if (fetch === undefined) {
			const found = await step(dest.runner, probeScript({ id, target: dest.target, origin: info.origin }), dest.env);
			dest.check?.(found, info);
			fetch = found.fetch === '1';
		}
		destination = dest.runner;
		onStep('packing');
		const packed = await step(source.runner, packScript({ id, source: source.path, full: kind === 'git' && !fetch, max: maxPackage }), source.env);
		if (packed.kind !== kind) throw new Error('The folder changed while it was being moved: try again.');
		const size = Number(packed.size);
		if (!Number.isFinite(size) || size <= 0) throw new Error('The package could not be made.');
		if (size > maxPackage) throw new Error(`The folder packs to ${Math.round(size / 1048576)} MiB, more than the ${Math.round(maxPackage / 1048576)} MiB a move carries. Commit and push the large files, or git-ignore them, then move again.`);
		onStep('copying', { size });
		await copyPackage(startOperation, source.runner, dest.runner, { id, size, signal, onProgress });
		onStep('unpacking');
		const applied = await step(dest.runner, applyScript({ id, target: dest.target, mode: dest.mode, kind, origin: info.origin, branch: packed.branch ?? '', head: packed.head ?? '', fetch, worktreeName: worktreeName(packed.branch, id) }), dest.env);
		const warnings = applied.warning ? [applied.warning] : [];
		onStep('finishing');
		let stashed = false;
		try { stashed = (await step(source.runner, finishSourceScript({ id, source: source.path, message: stashMessage }), source.env)).stashed === '1'; }
		catch (error) { warnings.push(`the old folder kept its changes (${error.message})`); }
		return {
			kind, path: applied.path, origin: info.origin, branch: packed.branch || null, head: packed.head || null,
			changed: Number(packed.changed ?? 0), untracked: Number(packed.untracked ?? 0), ahead: Number(packed.ahead ?? 0),
			bytes: size, cloned: applied.cloned === '1', previous: applied.previous ?? null, stashed, warnings,
		};
	} catch (error) {
		await Promise.allSettled([step(source.runner, cleanupScript({ id })), destination && step(destination, cleanupScript({ id }))].filter(Boolean));
		throw error;
	}
}
