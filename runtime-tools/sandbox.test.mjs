// Sandboxed Mac sessions: the scripts sent to the Mac, run here against a real Docker daemon when
// one answers (as Vertex for Mac would run them: bash in the session's folder).
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { startOperation } from './runner.js';
import { containerName, createScript, dockerUp, removeScript, sandboxCommand, sandboxImage, toolsScript, wrapForSandbox, DEFAULT_IMAGE } from './sandbox.js';

const docker = spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;
const IMAGE = process.env.VERTEX_SANDBOX_TEST_IMAGE || DEFAULT_IMAGE;

test('names, image and wrapping are strict', () => {
  assert.equal(containerName('abc123def456'), 'vertex-sbx-abc123def456');
  assert.throws(() => containerName('../x'), /Invalid sandbox key/);
  assert.equal(sandboxImage({}), DEFAULT_IMAGE);
  assert.equal(sandboxImage({ VERTEX_SANDBOX_IMAGE: 'ghcr.io/me/img:1' }), 'ghcr.io/me/img:1');
  assert.equal(sandboxImage({ VERTEX_SANDBOX_IMAGE: 'bad image; rm -rf' }), DEFAULT_IMAGE);
  assert.throws(() => sandboxCommand({ container: 'other', command: 'ls', id: 'a' }), /Invalid sandbox container/);
  assert.throws(() => createScript({ container: 'vertex-sbx-abc123', root: '/', image: 'x' }), /Invalid sandbox folder/);
  // Only exec is wrapped, and only for a sandboxed runner.
  const runner = { kind: 'device', sandbox: { container: 'vertex-sbx-abc123' } };
  assert.deepEqual(wrapForSandbox({ kind: 'device' }, { action: 'exec', command: 'ls' }, 'j'), { action: 'exec', command: 'ls' });
  assert.deepEqual(wrapForSandbox(runner, { action: 'read', path: 'a' }, 'j'), { action: 'read', path: 'a' });
  const wrapped = wrapForSandbox(runner, { action: 'exec', command: "echo 'x'", env: { FOO: '1', 'BAD-NAME': '2' } }, 'j1');
  assert.match(wrapped.command, /docker exec -w "\$PWD" -e VERTEX_SANDBOX_COMMAND -e FOO 'vertex-sbx-abc123'/);
  assert.doesNotMatch(wrapped.command, /BAD-NAME/);
  // A delete with Docker stopped fails (the sweep tries again); without a docker CLI there is nothing to delete.
  const fakeBin = mkdtempSync(join(tmpdir(), 'vertex-fake-docker-'));
  try {
    writeFileSync(join(fakeBin, 'docker'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const stopped = spawnSync('bash', ['-c', removeScript({ container: 'vertex-sbx-abc123' })], { env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin` }, encoding: 'utf8' });
    assert.equal(stopped.status, 125);
    assert.match(stopped.stderr, /does not answer/);
  } finally { rmSync(fakeBin, { recursive: true, force: true }); }
  const none = spawnSync('/bin/bash', ['-c', removeScript({ container: 'vertex-sbx-abc123' })], { env: { PATH: '/nonexistent' }, encoding: 'utf8' });
  assert.equal(none.status, 0);
  assert.match(toolsScript({ container: 'vertex-sbx-abc123', tools: ['git', 'bad;rm'] }), /docker exec 'vertex-sbx-abc123'/);
  assert.doesNotMatch(toolsScript({ container: 'vertex-sbx-abc123', tools: ['git', 'bad;rm'] }), /bad;rm/);
});

const bash = (script, { cwd, env = {}, timeout = 600_000 } = {}) => {
  const r = spawnSync('bash', ['-c', script], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('a sandbox container runs commands in the folder only, survives a restart of Docker\'s container, stops on cancel and is deleted', { skip: !docker && 'no Docker daemon', timeout: 900_000 }, async (t) => {
  const key = `t${Date.now().toString(36)}`;
  const container = containerName(key);
  const root = mkdtempSync(join(tmpdir(), 'vertex-sbx-'));
  const outside = mkdtempSync(join(tmpdir(), 'vertex-outside-'));
  writeFileSync(join(outside, 'secret.txt'), 'outside');
  try {
    // Made, from the Mac's side.
    const made = bash(createScript({ container, root, image: IMAGE, key }), { cwd: root });
    assert.equal(made.code, 0, made.out);
    assert.match(made.out, /ready/);
    // A Docker daemon that does not see this machine's files (a CI runner in a container, talking
    // to its host's Docker) mounts another folder of the same name: nothing below can be checked.
    // On a Mac, Docker Desktop shares the user's folders.
    writeFileSync(join(root, 'probe.txt'), 'probe');
    if (bash(`docker exec ${container} test -f ${root}/probe.txt`).code !== 0) { t.skip('this Docker daemon does not see this machine\'s files'); return; }

    // A command runs inside, in the folder, as on the Mac's path, with its variables.
    const run = bash(sandboxCommand({ container, command: 'echo "in:$PWD:$FOO"; echo made > made.txt; cat /etc/os-release | head -1; ls ' + outside + ' 2>&1 || echo no-outside', envNames: ['FOO'], id: 'job1' }), { cwd: root, env: { FOO: 'bar' } });
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, new RegExp(`in:${root}:bar`));
    assert.match(run.out, /Debian/);
    assert.match(run.out, /No such file or directory|no-outside/);
    assert.equal(readFileSync(join(root, 'made.txt'), 'utf8'), 'made\n');
    // The tools are looked for inside the container.
    const tools = bash(toolsScript({ container, tools: ['git', 'no-such-tool-x'] }), { cwd: root });
    assert.equal(tools.code, 0, tools.out);
    assert.match(tools.out, /^git\t\/usr\/bin\/git$/m);
    assert.match(tools.out, /^no-such-tool-x\t$/m);
    // File actions run inside the container, through execs on the "Mac" (here: bash, as the app runs them).
    const fakeHub = { start: (_runner, req, { onEvent }) => {
      const child = spawn('bash', ['-c', req.command], { cwd: req.root, env: { ...process.env, ...req.env }, detached: true });
      child.stdout.on('data', (d) => onEvent({ type: 'stdout', text: d.toString() }));
      child.stderr.on('data', (d) => onEvent({ type: 'stderr', text: d.toString() }));
      const done = new Promise((r) => child.once('close', (c) => r({ status: c === 0 ? 'done' : 'failed', exitCode: c })));
      return { id: req.id, done, cancel: async () => { try { process.kill(-child.pid, 'SIGTERM'); } catch {} return true; } };
    } };
    const sbx = { kind: 'device', device: { id: 'mac1', name: 'Mac' }, root, sandbox: { container } };
    const op = (request) => startOperation(sbx, { timeoutMs: 60_000, ...request }, { hub: fakeHub }).done;
    const small = Buffer.from('hello sandbox\n');
    assert.equal((await op({ action: 'write', path: 'dir/a.txt', base64: small.toString('base64') })).size, small.length);
    assert.equal(readFileSync(join(root, 'dir/a.txt'), 'utf8'), 'hello sandbox\n');
    const big = Buffer.alloc(3 * 1024 * 1024 + 17, 7);
    big[100] = 1; big[big.length - 1] = 9;
    assert.equal((await op({ action: 'write', path: 'big.bin', base64: big.toString('base64') })).size, big.length, 'a write past one exec is sent in pieces');
    assert.ok(readFileSync(join(root, 'big.bin')).equals(big));
    const back = await op({ action: 'read', path: 'big.bin' });
    assert.equal(back.size, big.length);
    assert.ok(Buffer.from(back.base64, 'base64').equals(big), 'a read past one exec comes back whole');
    const window = await op({ action: 'read', path: 'big.bin', offset: big.length - 3, length: 10 });
    assert.deepEqual([...Buffer.from(window.base64, 'base64')], [7, 7, 9]);
    writeFileSync(join(root, 'huge.bin'), Buffer.alloc(4 * 1024 * 1024 + 1));
    await assert.rejects(op({ action: 'read', path: 'huge.bin' }), /too large/);
    assert.ok((await op({ action: 'list', path: '.' })).entries.some((e) => e.name === 'big.bin'));
    assert.equal((await op({ action: 'stat', path: 'dir/a.txt' })).size, small.length);
    // A symlink to the rest of the Mac leads nowhere from inside the container.
    execFileSync('ln', ['-s', outside, join(root, 'escape')]);
    await assert.rejects(op({ action: 'read', path: 'escape/secret.txt' }), (error) => !/outside/.test(String(error.message)) || /leaves the configured workspace|No such file/.test(error.message));
    await assert.rejects(op({ action: 'write', path: 'escape/new.txt', base64: small.toString('base64') }));
    assert.equal(existsSync(join(outside, 'new.txt')), false);
    // Exit codes come through.
    assert.equal(bash(sandboxCommand({ container, command: 'exit 7', id: 'job2' }), { cwd: root }).code, 7);

    // The container stopped (the Mac restarted): the next command starts it again.
    execFileSync('docker', ['stop', '-t', '1', container]);
    const again = bash(sandboxCommand({ container, command: 'echo again', id: 'job3' }), { cwd: root });
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /again/);

    // A cancel (SIGTERM to the process group, as the Mac runner sends it) stops the command inside.
    const child = spawn('bash', ['-c', sandboxCommand({ container, command: 'sleep 300 & sleep 300; echo never', id: 'job4' })], { cwd: root, detached: true, stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 2500));
    const before = bash(`docker exec ${container} sh -c 'ps -eo args | grep -c "^sleep 300"'`).out.trim();
    assert.equal(before, '2', 'both sleeps run inside');
    process.kill(-child.pid, 'SIGTERM');
    const code = await new Promise((r) => child.once('exit', (c, s) => r(c ?? s)));
    assert.equal(code, 143);
    await new Promise((r) => setTimeout(r, 3500));
    const after = bash(`docker exec ${container} sh -c 'ps -eo args | grep -c "^sleep 300"'`).out.trim();
    assert.equal(after, '0', 'the cancelled command no longer runs inside');

    // Deleted; the folder on the Mac stays.
    const removed = bash(removeScript({ container }), { cwd: root });
    assert.equal(removed.code, 0, removed.out);
    assert.notEqual(spawnSync('docker', ['inspect', container], { stdio: 'ignore' }).status, 0);
    assert.ok(existsSync(join(root, 'made.txt')));
    // Deleting one already gone is done, not an error.
    assert.equal(bash(removeScript({ container }), { cwd: root }).code, 0);
    // A command after the delete says what happened.
    const gone = bash(sandboxCommand({ container, command: 'echo hi', id: 'job5' }), { cwd: root });
    assert.equal(gone.code, 125);
    assert.match(gone.out, /no longer exists/);
  } finally {
    spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' });
    // Files the container's root user wrote: removed from inside a container.
    spawnSync('docker', ['run', '--rm', '-v', `${root}:/r`, IMAGE, 'sh', '-c', 'rm -rf /r/*'], { stdio: 'ignore' });
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('a Mac whose Docker is not running: Vertex starts it and waits, or says why it cannot', () => {
  const bin = mkdtempSync(join(tmpdir(), 'vertex-docker-up-'));
  try {
    const flag = join(bin, 'running');
    const opened = join(bin, 'opened');
    // docker answers once "Docker Desktop" was opened; `open` knows only the apps in $APPS.
    writeFileSync(join(bin, 'docker'), `#!/bin/sh\n[ "$1" = info ] && { [ -e ${flag} ]; exit $?; }\nexit 0\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'open'), `#!/bin/sh\nfor a; do app=$a; done\ncase " $APPS " in *" $app "*) echo "$*" >> ${opened}; touch ${flag}; exit 0;; esac\nexit 1\n`, { mode: 0o755 });
    const run = (apps) => spawnSync('bash', ['-c', `set -eu\n${dockerUp}\necho up`], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: bin, APPS: apps }, encoding: 'utf8' });
    const started = run('Docker');
    assert.equal(started.status, 0, started.stderr);
    assert.match(started.stdout, /up/);
    assert.match(readFileSync(opened, 'utf8'), /-g -j -a Docker/, 'opened in the background, hidden');
    const already = run('Docker');
    assert.equal(already.status, 0);
    assert.equal(readFileSync(opened, 'utf8').trim().split('\n').length, 1, 'a running Docker is left alone');
    rmSync(flag);
    const orb = run('OrbStack');
    assert.equal(orb.status, 0, orb.stderr);
    assert.match(readFileSync(opened, 'utf8'), /-a OrbStack/);
    rmSync(flag);
    const none = run('');
    assert.equal(none.status, 125);
    assert.match(none.stderr, /found no Docker Desktop, OrbStack or Colima/);
    assert.match(createScript({ container: 'vertex-sbx-abc123', root: '/Users/me/app', key: 'abc123' }), /open -g -j -a "\$app"/);
    assert.match(sandboxCommand({ container: 'vertex-sbx-abc123', command: 'ls', id: 'j1' }), /open -g -j -a "\$app"/);
  } finally { rmSync(bin, { recursive: true, force: true }); }
});
