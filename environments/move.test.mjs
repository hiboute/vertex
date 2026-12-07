// node environments/move.test.mjs: moving a workspace between two runners, end to end.
// Both runners are this machine's worker (runtime-tools/worker.py), each rooted at its own
// "home", so every step runs the real scripts, git, tar and the 4 MiB ranged copy.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { startOperation } from '../runtime-tools/runner.js';
import { CHUNK, parseSays, transferWorkspace, worktreeName } from './move.js';

let n = 0;
const test = async (name, opts, fn) => { if (typeof opts === 'function') fn = opts; else if (opts?.skip) { console.log(`skip ${name}`); return; } await fn(); n++; console.log(`ok ${n} ${name}`); };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'move-')));
const server = (root) => ({ kind: 'server', root });
const env = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

/** A bare "remote", a clone in home A with a branch, one pushed and one local commit, and changes. */
function fixture() {
	const base = tmp();
	const remote = join(base, 'remote.git'), homeA = join(base, 'a'), homeB = join(base, 'b');
	mkdirSync(homeA); mkdirSync(homeB);
	execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
	const src = join(homeA, 'proj');
	execFileSync('git', ['clone', '-q', remote, src], { stdio: 'ignore' });
	writeFileSync(join(src, 'a.txt'), 'one\n'); writeFileSync(join(src, '.gitignore'), 'build/\n');
	git(src, 'add', '.'); git(src, 'commit', '-qm', 'first'); execFileSync('git', ['-C', src, 'push', '-q', 'origin', 'HEAD:main'], { stdio: 'ignore' });
	git(src, 'checkout', '-qb', 'feature/x');
	writeFileSync(join(src, 'a.txt'), 'one\ntwo\n'); git(src, 'commit', '-qam', 'local only');
	writeFileSync(join(src, 'a.txt'), 'one\ntwo\nthree (unstaged)\n');
	writeFileSync(join(src, 'staged.txt'), 'staged\n'); git(src, 'add', 'staged.txt');
	mkdirSync(join(src, 'new')); writeFileSync(join(src, 'new', 'untracked.bin'), randomBytes(1000));
	mkdirSync(join(src, 'build')); writeFileSync(join(src, 'build', 'out.js'), 'ignored');
	mkdirSync(join(src, '.vertex-runtime')); writeFileSync(join(src, '.vertex-runtime', 'x.cancel'), 'runner');
	return { base, remote, homeA, homeB, src };
}

const pickInplace = (home, target, extra = {}) => async () => ({ runner: server(home), target, mode: 'inplace', ...extra });

await test('git folder → a missing folder elsewhere: branch, commits, staged, unstaged and new files arrive; ignored ones do not; the source is stashed', async () => {
	const f = fixture(), target = join(f.homeB, 'Vertex', 'proj');
	const head = git(f.src, 'rev-parse', 'HEAD'), bin = readFileSync(join(f.src, 'new', 'untracked.bin'));
	const moved = await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: f.src }, pick: pickInplace(f.homeB, target), stashMessage: 'Vertex: moved' });
	assert.equal(moved.kind, 'git'); assert.equal(moved.path, target); assert.equal(moved.branch, 'feature/x'); assert.equal(moved.head, head);
	assert.equal(moved.cloned, true); assert.equal(moved.ahead, 1); assert.equal(moved.untracked, 1); assert.equal(moved.stashed, true);
	assert.equal(git(target, 'rev-parse', 'HEAD'), head);
	assert.equal(git(target, 'symbolic-ref', '--short', 'HEAD'), 'feature/x');
	assert.equal(readFileSync(join(target, 'a.txt'), 'utf8'), 'one\ntwo\nthree (unstaged)\n');
	assert.deepEqual(git(target, 'diff', '--cached', '--name-only').split('\n'), ['staged.txt']);
	assert.deepEqual(readFileSync(join(target, 'new', 'untracked.bin')), bin);
	assert.equal(existsSync(join(target, 'build')), false, 'ignored files stay behind');
	assert.equal(existsSync(join(target, '.vertex-runtime', 'x.cancel')), false, "the runner's own folder never travels");
	// The source is clean, its changes kept in a stash; the staging folders are gone.
	assert.equal(git(f.src, 'status', '--porcelain', '--', '.', ':(exclude).vertex-runtime'), '');
	assert.match(git(f.src, 'stash', 'list'), /Vertex: moved/);
	assert.equal(existsSync(join(f.homeA, '.vertex-runtime', `move-x`)), false);
	assert.deepEqual(execFileSync('ls', ['-A', join(f.homeB, '.vertex-runtime')], { encoding: 'utf8' }).trim(), '');
});

await test('and back again into the original folder (clean after the stash): fast-forwards the branch', async () => {
	const f = fixture(), there = join(f.homeB, 'proj');
	await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: f.src }, pick: pickInplace(f.homeB, there), stashMessage: 'm1' });
	// Work continues there: one more commit and a new change.
	writeFileSync(join(there, 'b.txt'), 'made on the other side\n'); git(there, 'add', 'b.txt'); git(there, 'commit', '-qm', 'there');
	writeFileSync(join(there, 'a.txt'), 'changed there\n');
	const back = await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeB), path: there }, pick: pickInplace(f.homeA, f.src), stashMessage: 'm2' });
	assert.equal(back.cloned, false); assert.equal(back.previous, 'feature/x');
	assert.equal(git(f.src, 'rev-parse', 'HEAD'), git(there, 'rev-parse', 'HEAD'));
	assert.equal(readFileSync(join(f.src, 'a.txt'), 'utf8'), 'changed there\n');
	assert.equal(readFileSync(join(f.src, 'b.txt'), 'utf8'), 'made on the other side\n');
});

await test('a destination with uncommitted changes, or another repository, is refused and nothing changes', async () => {
	const f = fixture(), other = join(f.homeB, 'other');
	execFileSync('git', ['clone', '-q', f.remote, other], { stdio: 'ignore' });
	writeFileSync(join(other, 'dirty.txt'), 'x');
	const check = (found) => { if (found.state === 'dirty') throw new Error('dirty'); };
	await assert.rejects(transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: f.src }, pick: pickInplace(f.homeB, other, { check }), stashMessage: 'm' }), /dirty/);
	assert.notEqual(git(f.src, 'status', '--porcelain'), '', 'the source kept its changes');
	assert.equal(git(f.src, 'stash', 'list'), '');
	// Without a probe check, the apply script refuses the dirty folder itself.
	await assert.rejects(transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: f.src }, pick: pickInplace(f.homeB, other, { fetch: true }), stashMessage: 'm' }), /uncommitted changes/);
	assert.equal(git(f.src, 'stash', 'list'), '');
	assert.equal(execFileSync('ls', ['-A', join(f.homeA, '.vertex-runtime')], { encoding: 'utf8' }).trim(), '', 'staging removed on failure');
});

await test('a destination that cannot reach the remote gets the whole history in a bundle', async () => {
	const f = fixture(), target = join(f.homeB, 'offline');
	// The source's origin is an address the destination cannot fetch.
	git(f.src, 'remote', 'set-url', 'origin', join(f.base, 'nowhere.git'));
	const moved = await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: f.src }, pick: pickInplace(f.homeB, target), stashMessage: 'm' });
	assert.equal(moved.cloned, true);
	assert.equal(git(target, 'rev-parse', 'HEAD'), moved.head);
	assert.equal(git(target, 'rev-list', '--count', 'HEAD'), '2');
	assert.equal(git(target, 'remote', 'get-url', 'origin'), join(f.base, 'nowhere.git'));
});

await test('pool mode (cloud): a worktree of the branch in the clone, reusing the one that has it', async () => {
	const f = fixture(), clone = join(f.homeB, 'repos', 'o', 'proj');
	execFileSync('git', ['clone', '-q', f.remote, clone], { stdio: 'ignore' });
	const moved = await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: f.src }, pick: async () => ({ runner: server(f.homeB), target: clone, mode: 'pool', fetch: true }), stashMessage: 'm', env });
	assert.equal(moved.path, join(clone, '.agents', 'worktrees', 'feature-x'));
	assert.equal(git(moved.path, 'symbolic-ref', '--short', 'HEAD'), 'feature/x');
	assert.equal(readFileSync(join(moved.path, 'a.txt'), 'utf8'), 'one\ntwo\nthree (unstaged)\n');
	assert.equal(git(clone, 'symbolic-ref', '--short', 'HEAD'), 'main', "the clone's own checkout is untouched");
	assert.equal(git(clone, 'status', '--porcelain'), '', '.agents is excluded');
	// Moving the same branch in again lands in the same worktree (after its changes were moved out).
	const there = join(f.homeA, 'again');
	await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeB), path: moved.path }, pick: pickInplace(f.homeA, there), stashMessage: 'out' });
	writeFileSync(join(there, 'c.txt'), 'c\n');
	const again = await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(f.homeA), path: there }, pick: async () => ({ runner: server(f.homeB), target: clone, mode: 'pool', fetch: true }), stashMessage: 'm' });
	assert.equal(again.path, moved.path);
	assert.equal(readFileSync(join(again.path, 'c.txt'), 'utf8'), 'c\n');
});

await test('a plain folder moves as files, larger than one 4 MiB chunk', async () => {
	const base = tmp(), homeA = join(base, 'a'), homeB = join(base, 'b');
	mkdirSync(join(homeA, 'notes', 'sub'), { recursive: true }); mkdirSync(homeB);
	const big = randomBytes(CHUNK + 123_456);
	writeFileSync(join(homeA, 'notes', 'sub', 'big.bin'), big); writeFileSync(join(homeA, 'notes', 'n.md'), '# hi\n');
	const target = join(homeB, 'notes');
	const moved = await transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(homeA), path: join(homeA, 'notes') }, pick: pickInplace(homeB, target), stashMessage: 'm' });
	assert.equal(moved.kind, 'files'); assert.ok(moved.bytes > CHUNK);
	assert.equal(moved.path, target, 'the session works in the folder the files went to, not the runner home');
	assert.deepEqual(readFileSync(join(target, 'sub', 'big.bin')), big);
	assert.equal(readFileSync(join(target, 'n.md'), 'utf8'), '# hi\n');
	assert.equal(existsSync(join(homeA, 'notes', 'n.md')), true, 'a plain source folder is left as it was');
	// A non-empty destination is refused.
	await assert.rejects(transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(homeA), path: join(homeA, 'notes') }, pick: pickInplace(homeB, target, { fetch: false }), stashMessage: 'm' }), /not empty/);
});

await test('a folder too big to move stops while packing, says so, and leaves nothing staged', async () => {
	const base = tmp(), homeA = join(base, 'a'), homeB = join(base, 'b');
	mkdirSync(join(homeA, 'big'), { recursive: true }); mkdirSync(homeB);
	writeFileSync(join(homeA, 'big', 'noise.bin'), randomBytes(300_000));
	await assert.rejects(transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(homeA), path: join(homeA, 'big') }, pick: pickInplace(homeB, join(homeB, 'big')), stashMessage: 'm', maxPackage: 100_000 }), /packs to more than/);
	assert.equal(existsSync(join(homeA, '.vertex-runtime')) && execFileSync('ls', ['-A', join(homeA, '.vertex-runtime')], { encoding: 'utf8' }).trim(), '', 'no package left behind');
	assert.equal(existsSync(join(homeB, 'big')), false);
});

await test('a file tar cannot read stops the move instead of leaving it out', { skip: process.getuid?.() === 0 }, async () => {
	const base = tmp(), homeA = join(base, 'a'), homeB = join(base, 'b');
	mkdirSync(join(homeA, 'locked'), { recursive: true }); mkdirSync(homeB);
	writeFileSync(join(homeA, 'locked', 'ok.md'), 'ok\n'); writeFileSync(join(homeA, 'locked', 'secret.md'), 's\n'); chmodSync(join(homeA, 'locked', 'secret.md'), 0o000);
	await assert.rejects(transferWorkspace({ startOperation, id: randomUUID(), source: { runner: server(homeA), path: join(homeA, 'locked') }, pick: pickInplace(homeB, join(homeB, 'locked')), stashMessage: 'm' }), /tar could not read everything/);
	assert.equal(existsSync(join(homeB, 'locked')), false);
});

await test('helpers', async () => {
	assert.deepEqual(parseSays('x\nVERTEX_MOVE path=/a b\nVERTEX_MOVE error=No.\n'), { path: '/a b', error: 'No.' });
	assert.equal(worktreeName('harness/fix login', 'abcdef123'), 'harness-fix-login');
	assert.equal(worktreeName('', 'abcdef123'), 'moved-abcdef12');
});

console.log(`${n} passed`);
