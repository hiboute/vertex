// The real worker.py, run as a subprocess and spoken to over stdin/stdout exactly
// as runner.js does: one JSON request line in, one JSON event per line out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The source runs with python3 -c, as runner.js starts it locally and over ssh.
const worker = await readFile(join(dirname(fileURLToPath(import.meta.url)), 'worker.py'), 'utf8');
const LIMIT = 4 * 1024 * 1024, TAIL = 256 * 1024;
const root = await mkdtemp(join(tmpdir(), 'vertex-worker-'));
const outside = await mkdtemp(join(tmpdir(), 'vertex-worker-outside-'));

/** Start one operation; `events` fills as lines arrive, `done` resolves with all events and the exit code. */
function start(request, { python = 'python3', ...options } = {}) {
  const child = spawn(python, ['-c', worker], { stdio: ['pipe', 'pipe', 'pipe'], ...options });
  const events = [];
  let buffer = '', stderr = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) { events.push(JSON.parse(buffer.slice(0, at))); buffer = buffer.slice(at + 1); }
  });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ events, code, stderr })));
  child.stdin.end(`${JSON.stringify({ id: 'op1', root, timeoutMs: 20_000, ...request })}\n`);
  return { events, done };
}
const run = async (request, options) => (await start(request, options).done).events;
const final = async (request, options) => (await run(request, options)).at(-1);
const until = async (check, ms = 10_000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

// A file over the 4 MiB whole-file cap whose every byte is known.
const bigSize = LIMIT + 700_000;
const big = Buffer.alloc(bigSize);
for (let i = 0; i < bigSize; i += 1) big[i] = 97 + (i % 26);
await writeFile(join(root, 'big.bin'), big);
await writeFile(join(root, 'small.txt'), 'hello\n');
await mkdir(join(root, 'dir'));
await writeFile(join(outside, 'secret'), 'no');
await symlink('small.txt', join(root, 'link-file'));
await symlink('dir', join(root, 'link-dir'));
await symlink(join(outside, 'secret'), join(root, 'link-out'));

try {
  await test('a ranged read returns bytes past 4 MiB with the file size and the offset read', async () => {
    const at = LIMIT + 123_457;
    const part = await final({ action: 'read', path: 'big.bin', offset: at, length: 1000 });
    assert.equal(part.type, 'result');
    assert.deepEqual([part.size, part.offset, part.path], [bigSize, at, 'big.bin']);
    assert.deepEqual(Buffer.from(part.base64, 'base64'), big.subarray(at, at + 1000));
    // A window running past the end stops at it; one starting past it is empty.
    const tailPart = await final({ action: 'read', path: 'big.bin', offset: bigSize - 10, length: 100 });
    assert.deepEqual(Buffer.from(tailPart.base64, 'base64'), big.subarray(bigSize - 10));
    const beyond = await final({ action: 'read', path: 'big.bin', offset: bigSize + 5, length: 10 });
    assert.deepEqual([beyond.type, beyond.offset, beyond.size, Buffer.from(beyond.base64, 'base64').length], ['result', bigSize, bigSize, 0], 'past the end: the start actually read is the size');
    const beyondSmall = await final({ action: 'read', path: 'small.txt', offset: 1000 });
    assert.deepEqual([beyondSmall.offset, beyondSmall.base64], [6, '']);
    // Only length: from the start; a full 4 MiB window is allowed.
    const head = await final({ action: 'read', path: 'big.bin', length: LIMIT });
    assert.deepEqual([head.offset, Buffer.from(head.base64, 'base64').equals(big.subarray(0, LIMIT))], [0, true]);
    // Only offset: up to 4 MiB from there.
    const rest = await final({ action: 'read', path: 'big.bin', offset: LIMIT });
    assert.deepEqual(Buffer.from(rest.base64, 'base64'), big.subarray(LIMIT));
    // download takes the same range.
    assert.deepEqual(Buffer.from((await final({ action: 'download', path: 'big.bin', offset: 1, length: 3 })).base64, 'base64').toString(), 'bcd');
  });

  await test('a whole-file read is unchanged, now with size and offset, and refuses a file over 4 MiB as ETOOBIG', async () => {
    assert.deepEqual(await final({ action: 'read', path: 'small.txt' }), { type: 'result', path: 'small.txt', size: 6, offset: 0, base64: Buffer.from('hello\n').toString('base64') });
    const refused = await final({ action: 'read', path: 'big.bin' });
    assert.deepEqual([refused.type, refused.code], ['error', 'ETOOBIG']);
    assert.match(refused.error, /at most 4 MiB/, 'older servers match this text');
    assert.match(refused.error, /too large/);
  });

  await test('a bad range is EINVAL', async () => {
    for (const range of [{ offset: -1 }, { offset: 1.5 }, { offset: '3' }, { length: 0 }, { length: LIMIT + 1 }, { length: true }]) {
      const refused = await final({ action: 'read', path: 'small.txt', ...range });
      assert.deepEqual([refused.type, refused.code], ['error', 'EINVAL'], JSON.stringify(range));
    }
  });

  await test('stat describes a file, a folder, and a symlink by its target, without the content', async () => {
    const file = await final({ action: 'stat', path: 'small.txt' });
    const real = await stat(join(root, 'small.txt'));
    assert.deepEqual(file, { type: 'result', path: 'small.txt', kind: 'file', size: 6, mtimeMs: file.mtimeMs, mode: real.mode & 0o7777 });
    assert.ok(Math.abs(file.mtimeMs - real.mtimeMs) < 1, 'mtimeMs in milliseconds');
    assert.deepEqual(await final({ action: 'stat', path: join(root, 'big.bin') }).then((r) => [r.kind, r.size, r.path]), ['file', bigSize, 'big.bin']);
    assert.deepEqual(await final({ action: 'stat', path: 'dir' }).then((r) => [r.kind, r.path]), ['directory', 'dir']);
    assert.deepEqual(await final({ action: 'stat', path: '.' }).then((r) => [r.kind, r.path]), ['directory', '.']);
    // A symlink inside the workspace resolves like read: its target is described.
    assert.deepEqual(await final({ action: 'stat', path: 'link-file' }).then((r) => [r.kind, r.path, r.size]), ['file', 'small.txt', 6]);
    assert.deepEqual(await final({ action: 'stat', path: 'link-dir' }).then((r) => [r.kind, r.path]), ['directory', 'dir']);
  });

  await test('stat of a missing path is ENOENT, and of one leaving the workspace EOUTSIDE', async () => {
    const missing = await final({ action: 'stat', path: 'nope/missing.txt' });
    assert.deepEqual([missing.type, missing.code], ['error', 'ENOENT']);
    assert.match(missing.error, /No such file/);
    for (const path of ['link-out', join(outside, 'secret'), '../']) {
      const refused = await final({ action: 'stat', path });
      assert.deepEqual([refused.type, refused.code], ['error', 'EOUTSIDE'], path);
      assert.match(refused.error, /leaves the configured workspace/);
    }
  });

  await test('every action reports a stable error code next to readable text', async () => {
    const expect = async (request, code, text) => {
      const event = await final(request);
      assert.deepEqual([event.type, event.code], ['error', code], JSON.stringify(request));
      if (text) assert.match(event.error, text);
    };
    await expect({ action: 'read', path: 'missing.txt' }, 'ENOENT', /No such file/);
    await expect({ action: 'read', path: 'dir' }, 'EISDIR', /not a folder/);
    await expect({ action: 'read', path: 'small.txt/x' }, 'ENOTDIR');
    await expect({ action: 'read', path: 'link-out' }, 'EOUTSIDE', /leaves the configured workspace/);
    await expect({ action: 'list', path: 'small.txt' }, 'ENOTDIR', /Not a directory/);
    await expect({ action: 'list', path: 'missing' }, 'ENOENT');
    await expect({ action: 'write', path: 'too-big', base64: Buffer.alloc(LIMIT + 1).toString('base64') }, 'ETOOBIG', /too large/);
    await expect({ action: 'write', path: 'x.txt', base64: '%%%' }, 'EINVAL');
    await expect({ action: 'write', path: 'dir', base64: 'eA==' }, 'EISDIR');
    await expect({ action: 'write', path: '.', base64: 'eA==' }, 'EISDIR');
    await expect({ action: 'write', path: 'small.txt/inner/x', base64: 'eA==' }, 'ENOTDIR');
    await expect({ action: 'write', path: join(outside, 'new'), base64: 'eA==' }, 'EOUTSIDE');
    await expect({ action: 'exec', command: 'true', cwd: 'missing' }, 'ENOENT');
    // An unknown action keeps its text: servers detect an older worker by it.
    await expect({ action: 'teleport', path: '.' }, 'EINVAL', /Unknown runtime operation/);
    assert.equal(await readdir(outside).then((names) => names.includes('new')), false);
  });

  await test('an unreadable file is EACCES', async () => {
    // As root every file is readable: the worker then runs as an unprivileged user.
    const asRoot = process.getuid?.() === 0, options = asRoot ? { uid: 65534, gid: 65534 } : {};
    if (asRoot) await chmod(root, 0o755);
    await writeFile(join(root, 'locked.txt'), 'x'); await chmod(join(root, 'locked.txt'), 0);
    try {
      const refused = await final({ action: 'read', path: 'locked.txt' }, options);
      assert.deepEqual([refused.type, refused.code], ['error', 'EACCES']);
      assert.match(refused.error, /Permission denied/);
    } finally { await chmod(join(root, 'locked.txt'), 0o600); await chmod(root, 0o700); }
  });

  await test('write replaces a file atomically, keeps its mode, and creates folders', async () => {
    await writeFile(join(root, 'run.sh'), 'echo 1\n'); await chmod(join(root, 'run.sh'), 0o751);
    assert.deepEqual(await final({ action: 'write', path: 'run.sh', base64: Buffer.from('echo 2\n').toString('base64') }), { type: 'result', path: 'run.sh', size: 7 });
    assert.equal(await readFile(join(root, 'run.sh'), 'utf8'), 'echo 2\n');
    assert.equal((await stat(join(root, 'run.sh'))).mode & 0o777, 0o751);
    assert.equal((await final({ action: 'write', path: 'new/deeper/f.txt', base64: 'eA==' })).path, 'new/deeper/f.txt');
    assert.equal((await stat(join(root, 'new/deeper/f.txt'))).mode & 0o777, 0o666 & ~process.umask());
    assert.deepEqual((await readdir(root)).filter((name) => name.includes('.vertex-')), [], 'no temporary file is left');
  });

  await test('exec past 4 MiB keeps streaming the head, then reports the gap and sends each stream\'s tail', async () => {
    // 4 MiB minus 100 bytes of a, then 300 000 numbered bytes; stderr writes after the limit too.
    const command = `head -c ${LIMIT - 100} /dev/zero | tr '\\0' a; seq 1 100000 | head -c 300000; echo END; echo late-error >&2`;
    const events = await run({ action: 'exec', command });
    const types = events.map((e) => e.type);
    const result = events.at(-1);
    assert.deepEqual([result.type, result.status, result.exitCode, result.truncated], ['result', 'done', 0, true]);
    const head = events.filter((e) => (e.type === 'stdout' || e.type === 'stderr') && !e.tail);
    assert.equal(head.reduce((n, e) => n + Buffer.byteLength(e.text), 0), LIMIT, 'exactly the first 4 MiB streams as it comes');
    const expected = Buffer.concat([Buffer.alloc(LIMIT - 100, 'a'), Buffer.from(execSeq().subarray(0, 300000)), Buffer.from('END\n')]);
    const gapOut = events.find((e) => e.type === 'gap' && e.stream === 'stdout');
    const pastOut = expected.length - LIMIT;
    assert.deepEqual(gapOut, { type: 'gap', stream: 'stdout', omittedBytes: pastOut - TAIL });
    const tailOut = events.filter((e) => e.type === 'stdout' && e.tail).map((e) => e.text).join('');
    assert.equal(tailOut, expected.subarray(expected.length - TAIL).toString(), 'the last 256 KiB of stdout');
    assert.ok(events.filter((e) => e.tail).every((e) => Buffer.byteLength(e.text) <= 8192), 'the tail travels in small events');
    // stderr came entirely after the limit: a gap of 0 bytes, then all of it.
    assert.deepEqual(events.find((e) => e.type === 'gap' && e.stream === 'stderr'), { type: 'gap', stream: 'stderr', omittedBytes: 0 });
    assert.equal(events.filter((e) => e.type === 'stderr' && e.tail).map((e) => e.text).join(''), 'late-error\n');
    // Order: every head event, then gap and tail per stream, then the result.
    assert.ok(types.indexOf('gap') > head.length, 'gaps come after the head');
    assert.ok(types.lastIndexOf('gap') < types.length - 1 && events.findIndex((e) => e.tail) > types.indexOf('gap'));
  });

  await test('exec within the limit sends no gap and splits no character', async () => {
    // One write of 'x' then 2-byte characters: the worker's 8 KiB reads split them; no U+FFFD may appear.
    const events = await run({ action: 'exec', command: `python3 -c "import sys; sys.stdout.buffer.write(b'x' + 'é'.encode() * 80000)"` });
    const text = events.filter((e) => e.type === 'stdout').map((e) => e.text).join('');
    assert.equal(text, `x${'é'.repeat(80_000)}`);
    assert.equal(events.some((e) => e.type === 'gap' || e.tail), false);
    assert.equal(events.at(-1).truncated, false);
  });

  // What a stream produced, split as the worker sent it: head (streamed), gap, tail.
  const split = (events, stream) => ({
    head: events.filter((e) => e.type === stream && !e.tail).map((e) => e.text).join(''),
    gap: events.find((e) => e.type === 'gap' && e.stream === stream),
    tail: events.filter((e) => e.type === stream && e.tail).map((e) => e.text).join(''),
  });

  await test('a character cut at the 4 MiB limit starts the tail; the head holds only whole characters', async () => {
    // At a read boundary: the limit falls one byte into "é", which arrives in the next read.
    const aligned = await run({ action: 'exec', command: `head -c ${LIMIT - 1} /dev/zero | tr '\\0' a; printf 'é tail ok\\n'` });
    assert.deepEqual([split(aligned, 'stdout').head, split(aligned, 'stdout').gap.omittedBytes, split(aligned, 'stdout').tail], ['a'.repeat(LIMIT - 1), 0, 'é tail ok\n']);
    // Inside one read: stderr spent 100 bytes, so stdout's one write is cut after the first byte of "é".
    const events = await run({ action: 'exec', command: `printf '%0100d' 0 >&2; sleep 0.3; python3 -c "import sys; sys.stdout.buffer.write(b'a' * ${LIMIT - 101} + 'é tail ok\\n'.encode())"` });
    const out = split(events, 'stdout');
    assert.equal(split(events, 'stderr').head, '0'.repeat(100));
    assert.equal(out.head, 'a'.repeat(LIMIT - 101), 'the head ends before the cut character');
    assert.deepEqual(out.gap, { type: 'gap', stream: 'stdout', omittedBytes: 0 });
    assert.equal(out.tail, 'é tail ok\n');
    assert.equal(events.some((e) => typeof e.text === 'string' && e.text.includes('�')), false, 'no replacement character');
  });

  await test('the other stream\'s incomplete character moves to its tail when it goes past the limit', async () => {
    // stderr starts "€" (3 bytes) with one byte, stdout fills the limit, then stderr completes it.
    const produced = 5_000_000;
    const events = await run({ action: 'exec', command: `printf '\\xe2' >&2; sleep 0.3; head -c ${produced} /dev/zero | tr '\\0' a; sleep 0.3; printf '\\x82\\xac ok\\n' >&2` });
    const err = split(events, 'stderr'), out = split(events, 'stdout');
    assert.deepEqual([err.head, err.gap?.omittedBytes, err.tail], ['', 0, '€ ok\n']);
    // omittedBytes = produced - head - tail, exactly: stderr's pending byte counted in the 4 MiB.
    assert.equal(Buffer.byteLength(out.head), LIMIT - 1);
    assert.equal(out.gap.omittedBytes, produced - (LIMIT - 1) - TAIL);
    assert.equal(Buffer.byteLength(out.tail), TAIL);
    assert.equal(events.some((e) => typeof e.text === 'string' && e.text.includes('�')), false, 'no replacement character');
  });

  await test('a symlink loop is EINVAL on every Python the worker may meet', async () => {
    await symlink('loop-b', join(root, 'loop-a')); await symlink('loop-a', join(root, 'loop-b'));
    const pythons = ['python3.8', 'python3.11', 'python3.12', 'python3.13', 'python3'].filter((name) => { try { execFileSync('bash', ['-c', `command -v ${name}`]); return true; } catch { return false; } });
    for (const python of pythons) {
      for (const action of ['read', 'stat']) {
        const refused = await final({ action, path: 'loop-a' }, { python });
        assert.deepEqual([refused.type, refused.code], ['error', 'EINVAL'], `${python} ${action}: ${refused.error}`);
      }
    }
    // 3.8 to 3.12 raise RuntimeError("Symlink loop ..."), 3.13 ELOOP.
    assert.ok(pythons.length >= 1);
  });

  await test('a cancel marker stops a running exec', async () => {
    const job = start({ action: 'exec', id: 'job-cancel', command: 'echo started; sleep 30' });
    await until(() => job.events.some((e) => e.type === 'stdout'));
    assert.deepEqual(await final({ action: 'cancel', id: 'job-cancel' }), { type: 'result', requested: true });
    const { events } = await job.done;
    const result = events.at(-1);
    assert.deepEqual([result.type, result.status], ['result', 'cancelled']);
    assert.ok(result.exitCode < 0, 'killed by a signal: -(signal)');
    assert.equal(await readdir(join(root, '.vertex-runtime')).then((names) => names.length), 0, 'the marker is removed');
  });

  await test('an exec past its timeout is stopped as timed_out', async () => {
    const began = Date.now();
    const result = await final({ action: 'exec', command: 'sleep 30', timeoutMs: 400 });
    assert.deepEqual([result.status, result.exitCode], ['timed_out', -15]);
    assert.ok(Date.now() - began < 10_000);
  });

  await test('an exec ends 2 s after its shell exits while a background child holds the output', async () => {
    // A killed child whose new parent never reaps it stays a zombie: kill(pid, 0) alone would pass.
    const alive = (pid) => {
      try { process.kill(pid, 0); } catch { return false; }
      try { return !/^\d+ \(.*\) Z/.test(execFileSync('cat', [`/proc/${pid}/stat`], { encoding: 'utf8' })); } catch { return true; }
    };
    const began = Date.now();
    const events = await run({ action: 'exec', command: 'sleep 30 & echo $! > bg.pid; echo hi' });
    const took = Date.now() - began;
    const result = events.at(-1);
    assert.equal(events.filter((e) => e.type === 'stdout').map((e) => e.text).join(''), 'hi\n');
    assert.deepEqual([result.type, result.status, result.exitCode], ['result', 'done', 0]);
    assert.ok(took >= 1_900 && took < 4_000, `ends about 2 s after the shell, took ${took} ms`);
    const pid = Number(await readFile(join(root, 'bg.pid'), 'utf8'));
    try {
      assert.ok(alive(pid), 'the background child keeps running');
    } finally {
      try { process.kill(pid, 'SIGKILL'); } catch {}
      await rm(join(root, 'bg.pid'), { force: true });
    }
    // The shell's own exit code is the result's.
    const failed = await final({ action: 'exec', command: 'sleep 30 & echo $! > bg.pid; exit 3' });
    const other = Number(await readFile(join(root, 'bg.pid'), 'utf8'));
    try { process.kill(other, 'SIGKILL'); } catch {}
    await rm(join(root, 'bg.pid'), { force: true });
    assert.deepEqual([failed.status, failed.exitCode], ['failed', 3]);
  });

  await test('a background child that keeps writing outlives the exec, and the drainer that keeps its pipes open then goes', { timeout: 20_000 }, async () => {
    const alive = (pid) => {
      try { process.kill(pid, 0); } catch { return false; }
      try { return !/^\d+ \(.*\) Z/.test(execFileSync('cat', [`/proc/${pid}/stat`], { encoding: 'utf8' })); } catch { return true; }
    };
    const pipeOf = (pid, fd) => { try { return execFileSync('readlink', [`/proc/${pid}/fd/${fd}`], { encoding: 'utf8' }).trim(); } catch { return null; } };
    // Every live process holding that pipe, from /proc.
    const holders = (pipe) => execFileSync('bash', ['-c', `for d in /proc/[0-9]*; do for f in $d/fd/*; do [ "$(readlink $f 2>/dev/null)" = '${pipe}' ] && echo \${d#/proc/} && break; done; done; true`], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number).filter(alive);
    const began = Date.now();
    const events = await run({ action: 'exec', command: '(sleep 1; while true; do echo tick; sleep 0.2; done) & echo $! > bg.pid; echo hi' });
    const took = Date.now() - began;
    // What the child wrote during the 2 s after the shell exited is part of the output.
    assert.match(events.filter((e) => e.type === 'stdout').map((e) => e.text).join(''), /^hi\n(tick\n)*$/);
    assert.deepEqual([events.at(-1).status, events.at(-1).exitCode], ['done', 0]);
    assert.ok(took < 4_000, `took ${took} ms`);
    const pid = Number(await readFile(join(root, 'bg.pid'), 'utf8'));
    try {
      await new Promise((r) => setTimeout(r, 3_000));
      assert.ok(alive(pid), 'still alive after writing for 2 s past the exec: no SIGPIPE');
      const pipe = pipeOf(pid, 1);
      assert.match(pipe ?? '', /^pipe:/);
      const drainers = holders(pipe).filter((p) => p !== pid && /python/.test(execFileSync('cat', [`/proc/${p}/comm`], { encoding: 'utf8' })));
      assert.equal(drainers.length, 1, 'one drainer holds the read end');
      const [drainer] = drainers;
      assert.equal(pipeOf(drainer, 1), pipeOf(drainer, 0), 'its stdin and stdout are /dev/null, not the event stream');
      assert.match(pipeOf(drainer, 0) ?? '', /\/dev\/null/);
      process.kill(pid, 'SIGKILL');
      await until(() => !alive(drainer), 5_000);
    } finally {
      try { process.kill(pid, 'SIGKILL'); } catch {}
      await rm(join(root, 'bg.pid'), { force: true });
    }
  });
} finally {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
}

function execSeq() {
  let text = '';
  for (let i = 1; text.length < 300_000; i += 1) text += `${i}\n`;
  return Buffer.from(text);
}
