// The ordinary file and shell tools in a Mac (or SSH) session run on that runner.
// The runner here is the real worker on a temporary folder; values are checked
// against the real dsh tool schemas and rendered by the real tools.
import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply as fsApply } from '@deepseek-ai/dsh-tool-fs';
import { apply as searchApply } from '@deepseek-ai/dsh-tool-fs-search';
import { apply as bashApply } from '@deepseek-ai/dsh-tool-bash';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { apply, untilCancelled } from './index.js';
import { createJobs, startOperation } from './runner.js';
import { BASH_TAIL_BYTES, bashBudgets, collector, errorCode, expandBraces, globScript, grepScript, lineTail, parseGrepOutput, remotePath, runRoutedTool, spillNotice, tail } from './routed.js';
import { apply as spillPolicyApply } from '@deepseek-ai/dsh-spill-policy';
import { estimateContent } from '@deepseek-ai/dsh-token-meter/estimate';
import { execFileSync } from 'node:child_process';
import { fileSearchScript } from './surfaces.js';

// Stand-ins for dsh's live workspaceFiles and terminalController, with the method shapes and call
// path surfaces.js binds to (it refuses any other shape). `local(name)` answers a server session.
const shapedFiles = (local, { changes = () => (async function* () {})(), ...extra } = {}) => ({
  list(scope, path, signal) { return local('list')(scope, path, signal); },
  stat(scope, path, signal) { return local('stat')(scope, path, signal); },
  read(scope, path, range, signal) { return local('read')(scope, path, range, signal); },
  readBytes(scope, path, options, signal) { return local('readBytes')(scope, path, options, signal); },
  search(scope, request, signal) { return local('search')(scope, request, signal); },
  changes(scope, path, signal) { return changes(scope, path, signal); },
  ...extra,
});
const shapedTerminals = (local) => ({
  config: {},
  async create(agent, request, signal) { return this.allocate(agent, {}, request.id, async () => request, signal); },
  async openForAgent(agent, request, signal) { return this.allocate(agent, {}, request.id, async () => request, signal); },
  async allocate(agent, owner, id, prepare, signal) { return this.spawn(agent, owner, id, prepare, signal); },
  execution(agent) { return { subprocess: agent.ctx.get('subprocess') }; },
  async spawn(agent, owner, id, prepare, signal) { if (typeof prepare !== 'function') return local('spawn')(); await prepare(signal); return this.execution(agent); },
});
import { apply as applyEnvironments, contextNote } from '../environments/index.js';

// The real dsh tools, for their output schemas and renderers.
const real = new Map();
const toolCtx = { systemPrompt: { section() {}, getSectionOrder() { return 0; } }, tools: { register(t) { real.set(t.name, t); }, get() {} }, inject() {}, get() {}, on() {}, shell: {}, fs: {}, emit() {} };
fsApply(toolCtx, { read: true, readImage: false, write: true, edit: true, readLimit: 2000, readMaxLineLength: 2000, readMaxBytes: 50000, readStreamMinSize: 1e7 });
await searchApply(toolCtx, { sampleOverCapGlobResults: false, globMaxResults: 100, grepMaxMatches: 250, grepMaxLineBytes: 2000, searchMetaMaxBytes: 65536, rawOutputMaxBytes: 1e7, graceMs: 1000, stderrMaxBytes: 1e4, timeoutMs: 60000 });
bashApply(toolCtx, {});
const render = (name, args, value) => {
  // What dsh's registry does with a wrapper's value (createSuccessResult).
  const { output } = real.get(name);
  assert.deepEqual(validateJsonSchemaValue(output.schema, value, 'value'), [], `${name} value matches its schema`);
  output.presentationMeta?.(args, value);
  return output.render(args, value).map((b) => b.text).join('\n');
};

const root = await mkdtemp(join(tmpdir(), 'vertex-routed-'));
const workspace = join(root, 'mac'), control = join(root, 'control');
await mkdir(join(workspace, 'src', 'deep'), { recursive: true }); await mkdir(control);
await writeFile(join(workspace, 'HANDOFF.md'), '# Handoff\nline two\nline three\n');
await writeFile(join(workspace, 'src', 'a.ts'), 'export const a = 1;\n');
await writeFile(join(workspace, 'src', 'deep', 'b.ts'), 'export const b = a + 1;\n');
await writeFile(join(workspace, 'src', 'c.js'), 'const c = 3;\n');

// A Mac session: its runner is a device, served here by the real worker on `workspace`.
const hooks = new Map(), sent = [];
const runner = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: workspace };
const header = { id: 'session-mac', cwd: control };
const operation = (r, request, options) => { sent.push({ runner: r.kind, action: request.action }); return startOperation({ kind: 'server', root: r.root }, request, options); };
const ctx = {
  connection: { fetch: { register() {} } }, tools: { register() {}, schemas: () => [] }, provide() {}, effect() {}, get() { throw new Error('none'); },
  on: (name, fn) => hooks.set(name, fn),
  vertexEnvironments: { runtimeForSession: async (id) => id === header.id ? { runner, vars: { FROM_ENV: 'yes' }, sessionId: id } : { runner: { kind: 'server', root: control }, vars: {} } },
};
await apply(ctx, { operation, jobs: createJobs({ root: join(root, 'jobs') }) });
const execute = hooks.get('tools/execute');
const until = async (check, ms = 10_000) => { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 30)); } };
const call = async (name, args, h = header) => {
  let local = false;
  const result = await execute({ name, arguments: args, agent: { session: { header: h } }, signal: AbortSignal.timeout(60_000) }, async () => { local = true; return { isError: false, value: 'local' }; });
  return { local, result, text: local ? null : render(name, args, result.value) };
};

try {
  await test('read runs on the Mac, with absolute, relative and control-folder paths', async () => {
    const abs = await call('read', { file_path: join(workspace, 'HANDOFF.md') });
    assert.equal(abs.local, false);
    assert.equal(abs.result.value.path, join(workspace, 'HANDOFF.md'));
    assert.equal(abs.result.value.totalLines, 3);
    assert.match(abs.text, /# Handoff/);
    const window = await call('read', { file_path: 'HANDOFF.md', offset: 2, limit: 1 });
    assert.deepEqual(window.result.value.lines, [{ number: 2, text: 'line two' }]);
    assert.equal((await call('read', { file_path: join(control, 'HANDOFF.md') })).result.value.totalLines, 3, 'the local control folder maps onto the workspace');
    await assert.rejects(call('read', { file_path: join(root, 'elsewhere.md') }), /leaves the configured workspace|No such file/);
    assert.ok(sent.every((s) => s.runner === 'device'));
  });

  await test('write creates and updates, edit replaces once or everywhere', async () => {
    const created = await call('write', { file_path: 'notes/new.md', content: 'one\ntwo\n' });
    assert.equal(created.result.value.operation, 'create'); assert.equal(created.result.value.before, null);
    assert.match(created.text, /Created file/);
    const updated = await call('write', { file_path: 'notes/new.md', content: 'one\ntwo\ntwo\n' });
    assert.equal(updated.result.value.operation, 'update'); assert.equal(updated.result.value.before, 'one\ntwo\n');
    await assert.rejects(call('edit', { file_path: 'notes/new.md', old_string: 'two', new_string: '2' }), /appears 2 times/);
    await assert.rejects(call('edit', { file_path: 'notes/new.md', old_string: 'absent', new_string: 'x' }), /not found/);
    const edited = await call('edit', { file_path: 'notes/new.md', old_string: 'one', new_string: '$& 1' });
    assert.match(edited.text, /updated successfully/);
    await call('edit', { file_path: 'notes/new.md', old_string: 'two', new_string: '2', replace_all: true });
    assert.equal(await readFile(join(workspace, 'notes', 'new.md'), 'utf8'), '$& 1\n2\n2\n');
  });

  await test('glob and grep search the Mac workspace', async () => {
    const all = await call('glob', { pattern: '*.ts' });
    assert.deepEqual(all.result.value.paths.sort(), ['src/a.ts', 'src/deep/b.ts']);
    assert.deepEqual((await call('glob', { pattern: 'src/**/*.{ts,js}' })).result.value.paths.sort(), ['src/a.ts', 'src/c.js', 'src/deep/b.ts']);
    const found = await call('grep', { pattern: 'export const \\w+', include: '*.ts' });
    assert.deepEqual(found.result.value.matches.map((m) => [m.path, m.lineNumber]).sort(), [['src/a.ts', 1], ['src/deep/b.ts', 1]]);
    assert.match(found.text, /Found 2 matches/);
    assert.equal((await call('grep', { pattern: 'nothing-here' })).result.value.matches.length, 0);
    assert.equal((await call('grep', { pattern: 'const', path: 'src/deep' })).result.value.matches.length, 1);
  });

  await test('bash runs on the Mac with the environment variables, in workdir, and reports failure', async () => {
    const ok = await call('bash', { description: 'pwd', command: 'pwd; echo "$FROM_ENV"; echo oops >&2' });
    assert.equal(ok.result.value.exitCode, 0);
    assert.equal(ok.result.value.stdout.text, `${workspace}\nyes\n`);
    assert.equal(ok.result.value.stderr.text, 'oops\n');
    assert.equal((await call('bash', { description: 'pwd', command: 'pwd', workdir: 'src' })).result.value.stdout.text, `${join(workspace, 'src')}\n`);
    const failed = await call('bash', { description: 'fail', command: 'exit 3' });
    assert.match(failed.text, /exit code: 3/);
    const bg = await call('bash', { description: 'bg', command: 'true', run_in_background: true });
    assert.match(bg.text, /remote_job/);
  });

  await test('other tools and server sessions are left alone', async () => {
    assert.equal((await call('read', { file_path: 'x' }, { id: 'session-server', cwd: control })).local, true);
    assert.equal((await call('remote_exec', { command: 'true' })).local, true);
    assert.equal((await call('web_fetch', { url: 'x' })).local, true);
  });

  await test('environments allows the routed tools once runtime-tools routes them, and still blocks the rest', async () => {
    const pre = new Map(), services = new Map(), routes = new Map();
    const sessions = { s: { header: { id: 's', cwd: control } } };
    services.set('sessionController', { resolveAgent: async (id) => ({ agent: sessions[id] ? { session: sessions[id] } : null }) });
    services.set('workingDirectory', { get: (s) => s.header.cwd, set: async (agent, path) => { agent.session.header.cwd = path; } });
    const envCtx = { connection: { fetch: { register: (r) => routes.set(r.path, r) } }, on: (n, fn) => pre.set(n, fn), inject: (_n, fn) => fn({ shellEnv: { register() {} } }), get: (k) => services.get(k), provide: (k, v) => services.set(k, v) };
    const old = process.env.DSH_HOME; process.env.DSH_HOME = join(root, 'dsh');
    try {
      applyEnvironments(envCtx);
      const post = async (path, body) => (await routes.get(`/api/environments/${path}`).fetch(new Request(`http://h/api/environments/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))).json();
      const mac = await post('act', { action: 'create', environment: { name: 'Mac mini', kind: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/Users/me/app' } } });
      await post('bind', { sessionId: 's', id: mac.environment.id });
      const guard = pre.get('tools/pre-execute'), allow = async () => ({ kind: 'allow' });
      const decide = (name) => guard({ name, agent: { session: sessions.s } }, allow);
      assert.equal((await decide('read')).kind, 'deny', 'without runtime-tools nothing falls back to the server');
      services.set('vertexRuntime', { routesLocalTools: true });
      for (const name of ['read', 'write', 'edit', 'glob', 'grep', 'bash']) assert.equal((await decide(name)).kind, 'allow', name);
      for (const name of ['pwsh', 'read_image', 'apply_patch', 'terminal_open', 'working_directory', 'bash_persistent']) {
        const denied = await decide(name);
        assert.equal(denied.kind, 'deny', name); assert.match(denied.reason, /Mac mini/);
      }
    } finally { if (old === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = old; }
  });

  await test('a session bound to a Mac whose runner id was reset says so, and nothing is tried on another Mac', async () => {
    const services = new Map(), routes = new Map();
    const sessions = { s: { header: { id: 's', cwd: control } } };
    services.set('sessionController', { resolveAgent: async (id) => ({ agent: sessions[id] ? { session: sessions[id] } : null }) });
    const envCtx = { connection: { fetch: { register: (r) => routes.set(r.path, r) } }, on() {}, inject: (_n, fn) => fn({ shellEnv: { register() {} } }), get: (k) => services.get(k), provide: (k, v) => services.set(k, v) };
    let devices = [];
    const old = process.env.DSH_HOME; process.env.DSH_HOME = join(root, 'dsh-reset');
    try {
      applyEnvironments(envCtx, { hub: { list: () => devices } });
      const post = async (path, body) => (await routes.get(`/api/environments/${path}`).fetch(new Request(`http://h/api/environments/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))).json();
      const mac = await post('act', { action: 'create', environment: { name: 'Mac mini', kind: 'device', device: { id: 'mac-old', name: 'Mac mini', root: '/Users/me/app' } } });
      await post('bind', { sessionId: 's', id: mac.environment.id });
      const envs = services.get('vertexEnvironments');
      const replaced = async () => (await envs.runtimeForSession('s', sessions.s.header)).runner.replaced;
      const was = { id: 'mac-old', name: 'Mac mini', roots: ['/Users/me'], online: false };
      const now = { id: 'mac-new', name: 'Mac mini', roots: ['/Users/me'], online: true };
      devices = [was, now];
      assert.match(await replaced(), /^This session is bound to Mac mini's previous runner id, which has been offline for over an hour.*start a new session on Mac mini.*wake the Mac this session was started on/);
      devices = [now];
      assert.ok(await replaced(), 'also once the old id is forgotten');
      devices = [was, { ...now, roots: ['/Users/me/app'] }];
      assert.ok(await replaced(), 'the folder itself offered');
      for (const [why, list] of [
        ['the old id is online', [{ ...was, online: true }, now]],
        ['the new one is offline', [was, { ...now, online: false }]],
        ['another name', [was, { ...now, name: 'MacBook' }]],
        ['another folder', [was, { ...now, roots: ['/Users/other'] }]],
        ['a folder that only starts the same', [was, { ...now, roots: ['/Users/me/ap'] }]],
        ['no other Mac', [was]],
        ['the old id was seen in the last hour (a sleeping Mac with the same name)', [{ ...was, lastSeen: new Date(Date.now() - 10 * 60_000).toISOString() }, now]],
      ]) { devices = list; assert.equal(await replaced(), undefined, why); }
      // Every way into the Mac fails with that text, and no operation starts.
      devices = [was, now];
      let reached = 0;
      const on = new Map();
      let runtime;
      const counting = (r, request, options) => { reached += 1; return operation(r, request, options); };
      await apply({ ...ctx, vertexEnvironments: envs, on: (name, fn) => on.set(name, fn), provide: (name, value) => { if (name === 'vertexRuntime') runtime = value; } }, { operation: counting, jobs: createJobs({ root: join(root, 'jobs-reset'), operation: counting }) });
      const tool = (name, args) => on.get('tools/execute')({ name, arguments: args, agent: { session: sessions.s }, signal: AbortSignal.timeout(10_000) }, async () => ({ isError: false, value: 'local' }));
      await assert.rejects(tool('bash', { description: 'x', command: 'true' }), /previous runner id/);
      await assert.rejects(tool('bash', { description: 'x', command: 'true', run_in_background: true }), /previous runner id/);
      await assert.rejects(tool('read', { file_path: 'a.md' }), /previous runner id/);
      await assert.rejects(runtime.fileForSession('s', { action: 'list', path: '.' }), /previous runner id/);
      assert.equal(reached, 0);
      assert.equal(runtime.busy(), 0, 'a refused operation is not counted');
    } finally { if (old === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = old; }
  });

  await test('glob and grep fall back to find and grep -E when the runner has no rg', async () => {
    const bin = join(root, 'bin-without-rg');
    await mkdir(bin);
    for (const tool of ['bash', 'find', 'sed', 'head', 'grep', 'cat']) await symlink(execFileSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim(), join(bin, tool));
    const sh = (script) => execFileSync(join(bin, 'bash'), ['-c', script], { encoding: 'utf8', env: { PATH: bin } });
    assert.deepEqual(sh(globScript(workspace, '*.ts')).split('\n').filter(Boolean).sort(), ['src/a.ts', 'src/deep/b.ts']);
    assert.deepEqual(sh(globScript(workspace, 'src/**/*.{ts,js}')).split('\n').filter(Boolean).sort(), ['src/a.ts', 'src/c.js', 'src/deep/b.ts']);
    assert.deepEqual(parseGrepOutput(sh(grepScript(workspace, 'export const [a-z]+', undefined, '*.ts'))).map((m) => [m.path, m.lineNumber, m.line]).sort(), [['src/a.ts', 1, 'export const a = 1;'], ['src/deep/b.ts', 1, 'export const b = a + 1;']]);
    assert.deepEqual(parseGrepOutput(sh(grepScript(workspace, 'const', 'src/a.ts'))).map((m) => [m.path, m.lineNumber]), [['src/a.ts', 1]], 'a single file still names itself');
    assert.throws(() => sh(grepScript(workspace, '(', undefined)), /Command failed/, 'a bad regex is an error, not "no matches"');
    assert.equal(sh(fileSearchScript(workspace)).trim().split('\n').includes('src/deep/b.ts'), true);
  });

  await test('the Files panel lists and reads the Mac folder; server sessions keep the dsh panel and terminal', async () => {
    // Stand-ins for dsh's live services; apply() replaced their methods for remote sessions.
    const local = (name) => async () => `local ${name}`;
    const files = shapedFiles(local, { changes: () => (async function* () { yield 'local changes'; })() });
    const terminals = shapedTerminals(local);
    const services = { workspaceFiles: files, terminalController: terminals };
    const effects = [];
    const surfaceCtx = { ...ctx, on() {}, inject: (names, fn) => fn({ [names[0]]: services[names[0]], effect: (f) => effects.push(f()) }) };
    await apply(surfaceCtx, { operation, jobs: createJobs({ root: join(root, 'jobs-2') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    const top = await files.list(scope, control, AbortSignal.timeout(10_000));
    assert.equal(top.path, '');
    assert.deepEqual(top.entries.map((e) => [e.name, e.type]).sort(), [['HANDOFF.md', 'file'], ['notes', 'directory'], ['src', 'directory']]);
    assert.deepEqual((await files.list(scope, join(control, 'src'))).entries.map((e) => e.name).sort(), ['a.ts', 'c.js', 'deep']);
    const page = await files.read(scope, join(control, 'HANDOFF.md'), { offset: 2 });
    assert.deepEqual([page.text, page.lines, page.eof, page.absolutePath], ['line two\nline three', 2, true, join(control, 'HANDOFF.md')]);
    assert.equal((await files.stat(scope, 'HANDOFF.md')).bytes, Buffer.byteLength('# Handoff\nline two\nline three\n'));
    assert.equal(Buffer.from((await files.readBytes(scope, 'deep/b.ts', { baseFile: join(control, 'src', 'a.ts') })).data).toString(), 'export const b = a + 1;\n');
    const bytes = await files.readBytes(scope, 'HANDOFF.md', { range: { offset: 2, length: 7 } });
    assert.deepEqual([Buffer.from(bytes.data).toString(), bytes.eof], ['Handoff', false]);
    const abort = new AbortController(), stream = files.changes(scope, control, abort.signal);
    assert.deepEqual((await stream.next()).value, { kind: 'ready' });
    abort.abort(); assert.equal((await stream.next()).done, true);
    // Server sessions keep dsh's own behavior.
    assert.equal(await files.list({ sessionId: 'session-server', workspaceRoot: control }, control), 'local list');
    assert.equal(await terminals.spawn({ id: 'b', session: { header: { id: 'session-server', cwd: control } } }, {}, {}), 'local spawn');
    for (const undo of effects) undo();
    assert.equal(Object.hasOwn(files, 'list'), true, 'restores the original own method');
    assert.equal(await files.list(scope, control), 'local list');
  });

  await test('file tools refuse ~ paths instead of making a literal ~ folder', async () => {
    for (const [name, args] of [['write', { file_path: '~/notes.md', content: 'x' }], ['read', { file_path: '~' }], ['glob', { pattern: '*', path: '~/x' }], ['bash', { description: 'x', command: 'pwd', workdir: '~/x' }]]) {
      await assert.rejects(call(name, args), /"~" is not expanded/, name);
    }
    await assert.rejects(readFile(join(workspace, '~', 'notes.md')), /ENOENT/);
  });

  await test('glob and grep report errors and timeouts instead of partial or empty results', async () => {
    await assert.rejects(call('grep', { pattern: '(' }), /grep failed/);
    await assert.rejects(call('glob', { pattern: '*', path: 'missing-folder' }), /glob failed/);
    const io = (result) => ({ root: workspace, where: 'Mac mini', run: async () => ({ stdout: 'a.ts\n', stderr: '', exitCode: 0, ...result }) });
    await assert.rejects(runRoutedTool('glob', { pattern: '*.ts' }, io({ status: 'timed_out', exitCode: null })), /timed out after 60 s on Mac mini \(1 partial results discarded\)/);
    await assert.rejects(runRoutedTool('grep', { pattern: 'x' }, io({ status: 'cancelled', exitCode: null })), /cancelled/);
    await assert.rejects(runRoutedTool('glob', { pattern: '*' }, io({ stdout: '', exitCode: 2, stderr: 'rg: permission denied' })), /exit 2\): rg: permission denied/);
    // An unreadable folder elsewhere (exit 2) or grep cut by head (141) keeps what was found.
    assert.deepEqual((await runRoutedTool('glob', { pattern: '*' }, io({ stdout: './a.ts\n', exitCode: 2, stderr: 'rg: ./locked: Permission denied' }))).paths, ['a.ts']);
    assert.deepEqual((await runRoutedTool('glob', { pattern: '*' }, io({ stdout: './a.ts\n', exitCode: 141 }))).paths, ['a.ts']);
    assert.deepEqual((await runRoutedTool('glob', { pattern: '*' }, io({ stdout: './a.ts\n', exitCode: 1 }))).paths, ['a.ts']);
  });

  await test('write only treats a missing file as new', async () => {
    const io = (error) => ({ root: workspace, where: 'Mac mini', file: async (action, path) => { if (action === 'read') throw new Error(error); return { path }; } });
    assert.equal((await runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io('No such file or folder: a.txt'))).operation, 'create');
    assert.equal((await runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io("[Errno 2] No such file or directory: '/w/a.txt'"))).operation, 'create');
    const big = await runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io('Choose a regular file of at most 4 MiB.'));
    assert.deepEqual([big.operation, big.before], ['update', null]);
    await assert.rejects(runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io('Mac mini did not confirm a result in time.')), /cannot check "a.txt" before writing it/);
  });

  await test('bash returns the tail of long output and marks each stream', async () => {
    const big = await call('bash', { description: 'long', command: 'head -c 200000 /dev/zero | tr "\\0" a; echo; echo END; echo short >&2' });
    const out = big.result.value.stdout;
    assert.equal(out.truncated, true); assert.ok(Buffer.byteLength(out.text) <= BASH_TAIL_BYTES); assert.match(out.text, /END\n$/);
    assert.deepEqual(big.result.value.stderr, { text: 'short\n', truncated: false });
    assert.match(big.text, /output truncated/);
    assert.deepEqual(tail('h\u00e9llo', 4), { text: 'llo', truncated: true }, 'never starts inside a character');
  });

  await test('a cancelled routed command ends within the grace even when the runner never answers', async () => {
    const abort = new AbortController(), never = new Promise(() => {});
    const pending = untilCancelled(never, abort.signal, 30);
    abort.abort();
    assert.deepEqual(await pending, { status: 'cancelled', exitCode: null, uncertain: true });
    const confirmed = new AbortController();
    const answered = untilCancelled(new Promise((r) => setTimeout(() => r({ status: 'cancelled', exitCode: -15 }), 5)), confirmed.signal, 1000);
    confirmed.abort();
    assert.deepEqual(await answered, { status: 'cancelled', exitCode: -15 });
    const failed = new AbortController();
    const rejected = untilCancelled(Promise.reject(new Error('Operation cancelled.')), failed.signal, 1000);
    failed.abort();
    assert.equal((await rejected).status, 'cancelled');
    await assert.rejects(untilCancelled(Promise.reject(new Error('boom')), new AbortController().signal), /boom/);
    const shown = await runRoutedTool('bash', { command: 'sleep 100' }, { root: workspace, where: 'Mac mini', run: async () => ({ stdout: '', stderr: '', status: 'cancelled', exitCode: null, note: 'Cancelled; effects are uncertain.' }) });
    assert.equal(shown.aborted, true); assert.match(shown.stderr.text, /effects are uncertain/);
  });

  await test('the worker keeps a file\'s mode when it rewrites it', async () => {
    const script = join(workspace, 'deploy.sh');
    await writeFile(script, 'echo 1\n'); await chmod(script, 0o751);
    await call('write', { file_path: 'deploy.sh', content: 'echo 2\n' });
    assert.equal((await stat(script)).mode & 0o777, 0o751);
    await call('write', { file_path: 'fresh.txt', content: 'x' });
    assert.equal((await stat(join(workspace, 'fresh.txt'))).mode & 0o777, 0o666 & ~process.umask());
  });

  await test('the Mac context note names its shell and BSD tools only for a macOS device', () => {
    const mac = { name: 'Mac', kind: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/Users/me/app' }, env: '' };
    assert.match(contextNote(mac, [], null, 'macOS'), /bash \(often \/bin\/bash 3\.2\) with macOS BSD tools/);
    assert.match(contextNote(mac, [], null, 'darwin'), /sed -i ''/);
    assert.doesNotMatch(contextNote(mac, [], null, 'linux'), /BSD/);
    assert.doesNotMatch(contextNote(mac, [], null, undefined), /BSD/);
  });

  await test('a dsh whose terminal changed: the pane refuses Mac sessions, and state, Inbox and log say why', async () => {
    const terminals = shapedTerminals((name) => async () => `local ${name}`);
    // A dsh that moved the launch out of spawn: an override of spawn would never run.
    terminals.allocate = async function (agent, owner, id, prepare, signal) { return this.launch(agent, owner, id, prepare, signal); };
    terminals.launch = terminals.spawn;
    const logged = [];
    let runtime;
    const surfaceCtx = { ...ctx, on() {}, logger: { error: (message) => logged.push(message) }, provide: (name, value) => { if (name === 'vertexRuntime') runtime = value; },
      inject: (names, fn) => { if (names[0] === 'terminalController') fn({ terminalController: terminals, effect() {} }); } };
    await apply(surfaceCtx, { operation, jobs: createJobs({ root: join(root, 'jobs-surface') }), surfaceWaitMs: 50 });
    await assert.rejects(terminals.create({ id: 'a', session: { header } }, { id: 't' }, new AbortController().signal), (error) => error.code === 'terminal/unavailable' && /allocate\(\) no longer calls spawn\(\)/.test(error.message));
    const server = { id: 'b', session: { header: { id: 'session-server', cwd: control } }, ctx: { get: (key) => (key === 'subprocess' ? 'server subprocess' : undefined) } };
    assert.deepEqual(await terminals.create(server, { id: 't' }, new AbortController().signal), { subprocess: 'server subprocess' }, 'server sessions keep dsh terminals');
    // No workspaceFiles service ever came: reported as missing once the wait is over.
    await new Promise((resolve) => setTimeout(resolve, 120));
    const surfaces = runtime.surfaces.list();
    assert.deepEqual([surfaces.terminal.state, surfaces.terminal.guarded, surfaces.files.state], ['refused', true, 'missing']);
    assert.deepEqual(runtime.surfaces.attention().map((item) => item.title), ['Files panel of Mac and SSH sessions is off', 'Terminal of Mac and SSH sessions is off']);
    assert.equal(logged.length, 2);
    assert.match(logged[0], /Terminal pane of Mac and SSH sessions is turned off/);
    assert.match(logged[1], /dsh provided no workspaceFiles service/);
  });

  await test('the Files panel search lists the Mac workspace', async () => {
    const files = shapedFiles((name) => async () => `local ${name}`);
    const surfaceCtx = { ...ctx, on() {}, inject: (names, fn) => { if (names[0] === 'workspaceFiles') fn({ workspaceFiles: files, effect() {} }); } };
    await apply(surfaceCtx, { operation, jobs: createJobs({ root: join(root, 'jobs-3') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    const found = await files.search(scope, { query: 'b.ts', excludedPaths: [], includeHidden: false, respectGitignore: true }, AbortSignal.timeout(10_000));
    assert.deepEqual(found, { matches: [{ path: 'src/deep/b.ts', type: 'file' }], truncated: false, incomplete: false });
    assert.deepEqual((await files.search(scope, { query: 'src/d', excludedPaths: [] })).matches.map((m) => [m.path, m.type]), [['src/deep', 'directory'], ['src/deep/b.ts', 'file']]);
    assert.equal(await files.search({ sessionId: 'session-server', workspaceRoot: control }, { query: 'x' }), 'local search');
  });

  // Round 2: files over 4 MiB, error codes, output past the runner's limit.
  // A file of numbered lines with 2-byte characters, over the runner's 4 MiB whole-file cap.
  const LIMIT = 4 * 1024 * 1024;
  const bigLines = [];
  for (let i = 1, size = 0; size < LIMIT + 600_000; i += 1) { const line = `${i} ${'é'.repeat(i % 50)} end`; bigLines.push(line); size += Buffer.byteLength(line) + 1; }
  const bigText = `${bigLines.join('\n')}\n`;
  await mkdir(join(workspace, 'large'));
  await writeFile(join(workspace, 'large', 'big.log'), bigText);
  // The line that straddles the first 4 MiB range, so a character may be split between ranges.
  const straddle = bigText.slice(0, Buffer.from(bigText).subarray(0, LIMIT).toString('utf8').length).split('\n').length;

  await test('read pages a file over 4 MiB through ranged reads, with its exact line count', async () => {
    const end = await call('read', { file_path: 'large/big.log', offset: bigLines.length - 2 });
    assert.deepEqual(end.result.value.lines, [{ number: bigLines.length - 2, text: bigLines.at(-3) }, { number: bigLines.length - 1, text: bigLines.at(-2) }, { number: bigLines.length, text: bigLines.at(-1) }]);
    assert.equal(end.result.value.totalLines, bigLines.length);
    assert.equal(end.result.value.path, join(workspace, 'large', 'big.log'));
    assert.match(end.text, /End of file/);
    const middle = await call('read', { file_path: 'large/big.log', offset: straddle - 1, limit: 3 });
    assert.deepEqual(middle.result.value.lines.map((l) => l.text), bigLines.slice(straddle - 2, straddle + 1), 'a character split between ranges is joined');
    assert.equal(middle.result.value.totalLines, bigLines.length);
    const first = await call('read', { file_path: 'large/big.log', limit: 2 });
    assert.deepEqual(first.result.value.lines.map((l) => l.text), bigLines.slice(0, 2));
  });

  await test('read of a big file past the scan window counts lines on the runner; a page past it is refused', async () => {
    const data = Buffer.from('a\nbb\nccc\ndddd\neeeee');
    const reads = [], runs = [];
    const io = { root: workspace, where: 'Mac mini', chunkBytes: 4, scanBytes: 8,
      file: async (action, path, _content, range) => {
        reads.push(range);
        if (!range) throw Object.assign(new Error('too big'), { code: 'ETOOBIG' });
        const part = data.subarray(range.offset, range.offset + range.length);
        return { path: 'f.txt', size: data.length, offset: range.offset, base64: part.toString('base64') };
      },
      run: async (command) => { runs.push(command); return { stdout: '4\n', stderr: '', exitCode: 0, status: 'done' }; } };
    const page = await runRoutedTool('read', { file_path: 'f.txt', limit: 2 }, io);
    assert.deepEqual(page.lines, [{ number: 1, text: 'a' }, { number: 2, text: 'bb' }]);
    assert.equal(page.totalLines, 5, '4 newlines, then a last line without one');
    assert.match(runs[0], /wc -l < '.*f\.txt'/);
    assert.deepEqual(reads.at(-1), { offset: data.length - 1, length: 1 }, 'the last byte decides the last line');
    await assert.rejects(runRoutedTool('read', { file_path: 'f.txt', offset: 5 }, io), /past the first 8 bytes.*sed -n '5,2004p'/);
    // A runner without ranged reads (it refuses again, or answers without offset) keeps its refusal.
    const old = (answer) => ({ root: workspace, file: async (action, path, content, range) => { if (!range || answer === 'refuse') throw new Error('Choose a regular file of at most 4 MiB.'); return { path, size: 9, base64: '' }; } });
    await assert.rejects(runRoutedTool('read', { file_path: 'f.txt' }, old('refuse')), /at most 4 MiB/);
    await assert.rejects(runRoutedTool('read', { file_path: 'f.txt' }, old('whole')), /at most 4 MiB/);
    // A binary file is refused as before.
    const binary = { ...io, file: async (action, path, content, range) => { if (!range) throw Object.assign(new Error('x'), { code: 'ETOOBIG' }); return { path, size: 8, offset: range.offset, base64: Buffer.from([1, 0, 2]).toString('base64') }; } };
    await assert.rejects(runRoutedTool('read', { file_path: 'b.bin' }, binary), /binary file/);
  });

  // A ranged-read runner over an in-memory file, counting what it sends.
  const memoryIo = (data, extra = {}) => {
    const seen = { reads: 0, bytes: 0, runs: [] };
    const io = { root: workspace, where: 'Mac mini', ...extra, seen,
      file: async (_action, _path, _content, range) => {
        if (!range) throw Object.assign(new Error('File is too large'), { code: 'ETOOBIG' });
        const at = Math.min(range.offset, data.length), part = data.subarray(at, at + range.length);
        seen.reads += 1; seen.bytes += part.length;
        return { path: 'f.txt', size: data.length, offset: at, base64: part.toString('base64') };
      },
      run: async (command) => { seen.runs.push(command); return { stdout: `${data.toString('latin1').split('\n').length - 1}\n`, stderr: '', exitCode: 0, status: 'done' }; } };
    return io;
  };

  await test('read stops fetching once its page is full, and counts the rest on the runner', async () => {
    const data = Buffer.from('line of text\n'.repeat(100_000)); // 1.3 MB in 16 KiB ranges
    const io = memoryIo(data, { chunkBytes: 16_384 });
    const page = await runRoutedTool('read', { file_path: 'f.txt', limit: 10 }, io);
    assert.deepEqual([page.lines.length, page.totalLines], [10, 100_000]);
    assert.deepEqual([io.seen.reads, io.seen.bytes], [2, 16_385], 'one range and the last byte');
    assert.equal(io.seen.runs.length, 1);
    // A page ending at the end of the file needs no count.
    const end = memoryIo(Buffer.from('a\nb\n'), { chunkBytes: 16_384 });
    assert.equal((await runRoutedTool('read', { file_path: 'f.txt' }, end)).totalLines, 2);
    assert.equal(end.seen.runs.length, 0);
  });

  await test('read past the scan window finishes a page that already started, and refuses one that has not', async () => {
    const data = Buffer.from(Array.from({ length: 10 }, (_, i) => `l${String(i + 1).padStart(3, '0')}\n`).join(''));
    const started = await runRoutedTool('read', { file_path: 'f.txt', offset: 3, limit: 5 }, memoryIo(data, { chunkBytes: 10, scanBytes: 20 }));
    assert.deepEqual(started.lines.map((l) => l.text), ['l003', 'l004', 'l005', 'l006', 'l007']);
    assert.equal(started.totalLines, 10);
    // Starting on the line being read at the scan window counts as started.
    assert.deepEqual((await runRoutedTool('read', { file_path: 'f.txt', offset: 5, limit: 1 }, memoryIo(data, { chunkBytes: 10, scanBytes: 20 }))).lines.map((l) => l.text), ['l005']);
    await assert.rejects(runRoutedTool('read', { file_path: 'f.txt', offset: 6, limit: 1 }, memoryIo(data, { chunkBytes: 10, scanBytes: 20 })), /from line 6: it lies past the first 20 bytes/);
    // A long line crossing the window is part of the page: read to its end, shown truncated.
    const giant = Buffer.concat([Buffer.from('first\n'), Buffer.alloc(30_000, 'g'), Buffer.from('\nlast\n')]);
    const shown = await runRoutedTool('read', { file_path: 'f.txt' }, memoryIo(giant, { chunkBytes: 4096, scanBytes: 8192 }));
    assert.deepEqual(shown.lines.map((l) => l.text), ['first', `${'g'.repeat(2000)}... (line truncated)`, 'last']);
    assert.equal(shown.totalLines, 3);
  });

  await test('an unterminated last line keeps its \\r, as the whole-file read does, in ranged pages too', async () => {
    const tailText = 'one\r\ntwo\r\nlast\r';
    assert.deepEqual((await runRoutedTool('read', { file_path: 'f.txt' }, memoryIo(Buffer.from(tailText), { chunkBytes: 3 }))).lines.map((l) => l.text), ['one', 'two', 'last\r']);
    assert.deepEqual((await runRoutedTool('read', { file_path: 'f.txt' }, { root: workspace, file: async () => ({ path: 'f.txt', base64: Buffer.from(tailText).toString('base64') }) })).lines.map((l) => l.text), ['one', 'two', 'last\r'], 'the whole-file path');
    await writeFile(join(workspace, 'large', 'cr.log'), `${'x\r\n'.repeat(1_500_000)}${tailText}`);
    await writeFile(join(workspace, 'large', 'cr-small.log'), tailText);
    const big = await call('read', { file_path: 'large/cr.log', offset: 1_500_001 });
    assert.deepEqual(big.result.value.lines.map((l) => l.text), ['one', 'two', 'last\r']);
    const local = (name) => async () => `local ${name}`;
    const files = shapedFiles(local);
    await apply({ ...ctx, on() {}, inject: (names, fn) => { if (names[0] === 'workspaceFiles') fn({ workspaceFiles: files, effect() {} }); } }, { operation, jobs: createJobs({ root: join(root, 'jobs-9') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    assert.equal((await files.read(scope, 'large/cr.log', { offset: 1_500_001 })).text, 'one\ntwo\nlast\r', 'the panel, paged');
    assert.equal((await files.read(scope, 'large/cr-small.log', {})).text, 'one\ntwo\nlast\r', 'the panel, whole file');
  });

  await test('bash shows no omission line when the runner dropped nothing past its limit', async () => {
    const run = await call('bash', { description: 'edge', command: `head -c ${LIMIT - 1} /dev/zero | tr '\\0' a; printf 'é tail ok\\n'` });
    assert.doesNotMatch(run.result.value.stdout.text, /omitted|�/);
    assert.match(run.result.value.stdout.text, /aé tail ok\n$/);
  });

  await test('a remote job\'s output marks output the runner left out', async () => {
    const jobs = createJobs({ root: join(root, 'jobs-10'), operation });
    const started = await jobs.start({ runner, sessionId: header.id, command: `head -c ${LIMIT + 300_000} /dev/zero | tr '\\0' c; echo END`, timeoutMs: 60_000 });
    const job = await started.done;
    const m = /^\[\.\.\. (\d+) bytes omitted by the runner \(stdout\) \.\.\.\]\n(c+END\n)$/.exec(job.output);
    assert.ok(m, job.output.slice(0, 100));
    assert.equal(Number(m[1]), LIMIT + 300_000 + 4 - LIMIT - 256 * 1024, 'what the runner left out');
    assert.ok(job.output.length <= 64_000);
    assert.equal(job.status, 'done');
  });

  // Every line of a kept stream is whole: consecutive numbers from seq, ending at `last`.
  const wholeLines = (text, last) => {
    const numbers = text.replace(/^\[\.\.\. \d+ bytes omitted \.\.\.\]\n/, '').split('\n');
    assert.equal(numbers.pop(), '', 'ends with a newline');
    numbers.forEach((n, i) => { if (i) assert.equal(Number(n), Number(numbers[i - 1]) + 1, `line ${i} follows on`); });
    assert.equal(numbers.at(-1), String(last));
    return numbers;
  };

  await test('bash keeps whole lines and stays under dsh\'s spill cap, so nothing is stored on the server', async () => {
    const run = await call('bash', { description: 'seq', command: 'seq 1 300000' });
    const out = run.result.value.stdout;
    assert.ok(Buffer.byteLength(out.text) <= BASH_TAIL_BYTES);
    const kept = wholeLines(out.text, 300000);
    assert.ok(Buffer.byteLength(out.text) > BASH_TAIL_BYTES - 10, 'the budget is used');
    assert.equal(out.truncated, true);
    // What the spill policy (maxInlineTokens 12500 in dsh-base) measures: under it, nothing spills.
    assert.ok(estimateContent([{ type: 'text', text: run.text }]) <= 12500, `${estimateContent([{ type: 'text', text: run.text }])} tokens`);
    assert.ok(kept.length > 1000);
    // Past the runner's 4 MiB: the omission line, then whole lines, every byte accounted for.
    const big = await call('bash', { description: 'seq', command: 'seq 1 1000000' });
    const text = big.result.value.stdout.text, total = execFileSync('bash', ['-c', 'seq 1 1000000 | wc -c'], { encoding: 'utf8' }).trim();
    const m = /^\[\.\.\. (\d+) bytes omitted \.\.\.\]\n/.exec(text);
    assert.ok(m, text.slice(0, 60));
    wholeLines(text, 1000000);
    assert.equal(Number(m[1]) + Buffer.byteLength(text) - m[0].length, Number(total));
    // Both streams long: they share the budget, each cut at a line.
    const both = await call('bash', { description: 'seq', command: 'seq 1 100000; seq 1 100000 >&2' });
    assert.ok(Buffer.byteLength(both.result.value.stdout.text) + Buffer.byteLength(both.result.value.stderr.text) <= BASH_TAIL_BYTES);
    wholeLines(both.result.value.stdout.text, 100000); wholeLines(both.result.value.stderr.text, 100000);
    assert.ok(estimateContent([{ type: 'text', text: both.text }]) <= 12500);
    // Both past the runner's limit: each keeps its omission line within its share.
    const gaps = await call('bash', { description: 'seq', command: 'seq 1 1000000; seq 1 200000 >&2' });
    for (const [stream, last] of [['stdout', 1000000], ['stderr', 200000]]) {
      assert.match(gaps.result.value[stream].text, /^\[\.\.\. \d+ bytes omitted \.\.\.\]\n/, stream);
      wholeLines(gaps.result.value[stream].text, last);
    }
    assert.ok(Buffer.byteLength(gaps.result.value.stdout.text) + Buffer.byteLength(gaps.result.value.stderr.text) <= BASH_TAIL_BYTES);
  });

  await test('cuts fall at line boundaries unless one line is longer than the budget', () => {
    assert.deepEqual(lineTail('12\n345\n6789\n', 7), { text: '6789\n', truncated: true }, 'the partial "45" line is dropped');
    assert.deepEqual(lineTail('12\n345\n6789\n', 9), { text: '345\n6789\n', truncated: true }, 'a cut at a line start keeps that line');
    assert.deepEqual(lineTail('abcdefghij', 4), { text: 'ghij', truncated: true }, 'one long line: a byte cut');
    assert.deepEqual(lineTail('ab\ncdefghij\n', 5), { text: 'ghij\n', truncated: true }, 'the last line alone is too long: a byte cut');
    assert.deepEqual(lineTail('ab\ncd\n', 10), { text: 'ab\ncd\n', truncated: false });
    assert.deepEqual(lineTail('ab\ncd\n', 10, { whole: false }), { text: 'cd\n', truncated: true }, 'an earlier tail: its first line may be partial');
    // Head and tail around a gap end and start at lines; the dropped bytes are counted.
    const c = collector({ tailChars: 1000 });
    [{ type: 'stdout', text: 'a1\na2' }, { type: 'gap', stream: 'stdout', omittedBytes: 10 }, { type: 'stdout', text: 'b1\nb2\n', tail: true }].forEach(c.onEvent);
    assert.deepEqual(c.render('stdout', 1000), { text: 'a1\n[... 15 bytes omitted ...]\nb2\n', truncated: true });
    assert.deepEqual(bashBudgets(100, 50, 1000), { stdout: 100, stderr: 50 });
    assert.deepEqual(bashBudgets(5000, 100, 1000), { stdout: 900, stderr: 100 });
    assert.deepEqual(bashBudgets(100, 5000, 1000), { stdout: 100, stderr: 900 });
    assert.deepEqual(bashBudgets(5000, 5000, 1000), { stdout: 500, stderr: 500 });
  });

  await test('dsh\'s spill pointer to a server file becomes an honest hint in Mac sessions only', async () => {
    // dsh-base's order: the spill policy, then runtime-tools; both prepend their post-execute hook.
    const posts = [], saved = [];
    const on = (name, fn, options) => { if (name !== 'tools/post-execute') return; const prepend = options === true || options?.prepend; if (prepend) posts.unshift(fn); else posts.push(fn); };
    const spillStore = { saveText: async (entry) => { saved.push(entry); return { locator: `/tmp/dsh-spill-AbC123/session-x/r4nd-${entry.suggestedName}`, retrievalHint: 'Use read with offset/limit, or grep this path to search within it.' }; } };
    spillPolicyApply({ on, get: (k) => k === 'spillStore' ? spillStore : undefined, logger: { warn() {} } }, { maxInlineTokens: 2000 });
    await apply({ ...ctx, on, inject() {} }, { operation, jobs: createJobs({ root: join(root, 'jobs-11') }) });
    const post = (h, content, name = 'glob') => {
      const exec = { name, callId: 'c1', agent: { session: { header: h } } };
      const chain = [...posts];
      const dispatch = () => { const fn = chain.shift(); return fn ? fn(exec, { isError: false, content }, dispatch) : Promise.resolve({ kind: 'accept' }); };
      return dispatch();
    };
    const long = [{ type: 'text', text: Array.from({ length: 5000 }, (_, i) => `src/file-${i}.ts`).join('\n') }];
    const onMac = await post(header, long);
    const text = onMac.content.map((b) => b.text).join('');
    assert.equal(saved.length, 1, 'the spill policy did cut it');
    assert.doesNotMatch(text, /dsh-spill|Full formatted result stored at/);
    assert.match(text, /Omitted \d+ bytes\. The full result was kept only on the harness server, which this session's tools cannot read: they run on Mac mini\. Narrow the request instead; .*tail -n 200.*\)$/s);
    const onServer = await post({ id: 'session-server', cwd: control }, long);
    assert.match(onServer.content.map((b) => b.text).join(''), /Full formatted result stored at: \/tmp\/dsh-spill-AbC123\/session-x\/r4nd-glob\.txt\. Use read/, 'a server session can read the file');
    assert.equal((await post(header, [{ type: 'text', text: 'short' }])).content, undefined, 'a short result is untouched');
    assert.equal(spillNotice([{ type: 'text', text: 'no pointer here' }]), undefined);
  });

  await test('runner errors carry their code; write classifies the pre-read by it', async () => {
    const missing = await call('read', { file_path: 'large/none.txt' }).catch((error) => error);
    assert.deepEqual([missing.code, /No such file/.test(missing.message)], ['ENOENT', true]);
    assert.equal((await call('read', { file_path: 'large' }).catch((error) => error)).code, 'EISDIR');
    const created = await call('write', { file_path: 'large/created.txt', content: 'x' });
    assert.equal(created.result.value.operation, 'create');
    const big = await call('write', { file_path: 'large/big-copy.log', content: 'x' });
    assert.equal(big.result.value.operation, 'create');
    await writeFile(join(workspace, 'large', 'big-copy.log'), bigText);
    const over = await call('write', { file_path: 'large/big-copy.log', content: 'short' });
    assert.deepEqual([over.result.value.operation, over.result.value.before], ['update', null], 'a file over 4 MiB exists: an update');
    await assert.rejects(call('write', { file_path: 'large', content: 'x' }), /cannot check "large" before writing it/);
    // The code wins over the text, both ways.
    const io = (error) => ({ root: workspace, where: 'Mac mini', file: async (action, path) => { if (action === 'read') throw error; return { path }; } });
    assert.equal((await runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io(Object.assign(new Error('Datei fehlt'), { code: 'ENOENT' })))).operation, 'create');
    assert.equal((await runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io(Object.assign(new Error('zu gross'), { code: 'ETOOBIG' })))).operation, 'update');
    await assert.rejects(runRoutedTool('write', { file_path: 'a.txt', content: 'x' }, io(Object.assign(new Error('No such file (stale text)'), { code: 'EACCES' }))), /cannot check/);
    assert.deepEqual(['ENOENT', 'ETOOBIG', 'EOUTSIDE', 'ENOTDIR', 'EISDIR', 'EACCES', undefined].map((code, i) => errorCode(new Error(["[Errno 2] No such file or directory: 'x'", 'Choose a regular file of at most 4 MiB.', 'Path leaves the configured workspace.', '[Errno 20] Not a directory', '[Errno 21] Is a directory', '[Errno 13] Permission denied', 'Mac mini did not confirm a result in time.'][i])) === code), [true, true, true, true, true, true, true], 'older runners: by their text');
    assert.equal(errorCode(Object.assign(new Error('x'), { code: 'ECONNRESET' })), undefined, 'only the runner codes');
  });

  await test('bash past the runner limit shows the omission and the tail, inside the tail budget', async () => {
    // 4 MiB + 300 000 bytes on stdout; the runner streams 4 MiB, then sends a gap and its last 256 KiB.
    const total = LIMIT + 300_000;
    const run = await call('bash', { description: 'flood', command: `head -c ${total - 4} /dev/zero | tr '\\0' b; echo END; echo fine >&2` });
    const out = run.result.value.stdout;
    assert.ok(Buffer.byteLength(out.text) <= BASH_TAIL_BYTES);
    const m = /^\[\.\.\. (\d+) bytes omitted \.\.\.\]\n(b+END\n)$/.exec(out.text);
    assert.ok(m, out.text.slice(0, 80));
    assert.equal(Number(m[1]) + Buffer.byteLength(m[2]), total, 'every byte is shown or counted as omitted');
    assert.equal(out.truncated, true);
    assert.deepEqual(run.result.value.stderr, { text: 'fine\n', truncated: false }, 'the runner named the stream: stderr is whole');
    assert.match(run.text, /bytes omitted/);
  });

  await test('the collector places the omission between head and tail when both fit, and drops the tail when keeping heads', () => {
    const events = [{ type: 'stdout', text: 'head' }, { type: 'gap', stream: 'stdout', omittedBytes: 10 }, { type: 'stdout', text: 'tail\n', tail: true }];
    const tailed = collector({ tailChars: 1000 });
    events.forEach(tailed.onEvent);
    assert.deepEqual(tailed.render('stdout', 1000), { text: 'head\n[... 10 bytes omitted ...]\ntail\n', truncated: true });
    assert.deepEqual(tailed.render('stderr', 1000), { text: '', truncated: false });
    assert.equal(tailed.gaps, true);
    const headed = collector();
    events.forEach(headed.onEvent);
    assert.deepEqual([headed.stdout, headed.stdoutTruncated], ['head', true], 'a tail is not contiguous with a kept head');
    // A gap of 0 bytes: the tail follows the head directly.
    const joined = collector({ tailChars: 1000 });
    [{ type: 'stdout', text: 'a' }, { type: 'gap', stream: 'stdout', omittedBytes: 0 }, { type: 'stdout', text: 'b', tail: true }].forEach(joined.onEvent);
    assert.equal(joined.render('stdout', 1000).text, 'ab');
    const joinedHead = collector();
    [{ type: 'stdout', text: 'a' }, { type: 'gap', stream: 'stdout', omittedBytes: 0 }, { type: 'stdout', text: 'b', tail: true }].forEach(joinedHead.onEvent);
    assert.deepEqual([joinedHead.stdout, joinedHead.stdoutTruncated], ['ab', false]);
  });

  await test('the Files panel stats, pages and reads byte ranges of a file over 4 MiB on the Mac', async () => {
    const requests = [];
    const recording = (r, request, options) => { requests.push(request); return operation(r, request, options); };
    const local = (name) => async () => `local ${name}`;
    const files = shapedFiles(local);
    const surfaceCtx = { ...ctx, on() {}, inject: (names, fn) => { if (names[0] === 'workspaceFiles') fn({ workspaceFiles: files, effect() {} }); } };
    await apply(surfaceCtx, { operation: recording, jobs: createJobs({ root: join(root, 'jobs-4') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    const size = Buffer.byteLength(bigText);

    const info = await files.stat(scope, 'large/big.log');
    assert.deepEqual([info.bytes, info.absolutePath], [size, join(control, 'large', 'big.log')]);
    assert.deepEqual(requests.map((r) => r.action), ['stat'], 'no content is read for a stat');
    assert.equal((await files.stat(scope, 'large/big.log')).version, info.version, 'a stable version');

    const page = await files.read(scope, 'large/big.log', { offset: bigLines.length - 1, limit: 5 });
    assert.deepEqual([page.text, page.lines, page.eof, page.version], [bigLines.slice(-2).join('\n'), 2, true, info.version]);
    const middle = await files.read(scope, 'large/big.log', { offset: straddle, limit: 2 });
    assert.deepEqual([middle.text, middle.eof], [bigLines.slice(straddle - 1, straddle + 1).join('\n'), false]);
    assert.ok(requests.filter((r) => r.action === 'read').every((r) => Number.isInteger(r.offset) && r.length <= LIMIT), 'pages travel as ranges');

    requests.length = 0;
    const at = LIMIT + 1000;
    const window = await files.readBytes(scope, 'large/big.log', { range: { offset: at, length: 100 } });
    assert.deepEqual([Buffer.from(window.data).equals(Buffer.from(bigText).subarray(at, at + 100)), window.offset, window.eof, window.bytes], [true, at, false, size]);
    assert.deepEqual(requests.find((r) => r.action === 'read'), { ...requests.find((r) => r.action === 'read'), offset: at, length: 100 });
    const lastBytes = await files.readBytes(scope, 'large/big.log', { range: { offset: size - 4, length: 100 } });
    assert.deepEqual([Buffer.from(lastBytes.data).toString(), lastBytes.eof], ['end\n', true]);
    const past = await files.readBytes(scope, 'large/big.log', { range: { offset: size + 10, length: 5 } });
    assert.deepEqual([past.data.length, past.eof, past.bytes, past.version], [0, true, size, info.version], 'a window past the end is empty');
    const whole = await files.readBytes(scope, 'large/big.log', {});
    assert.equal(Buffer.from(whole.data).toString(), bigText, 'a whole file over 4 MiB is assembled from ranges');
    // Small files keep their single read, with the stat's version.
    const small = await files.read(scope, 'HANDOFF.md', { offset: 2 });
    assert.deepEqual([small.text, small.version], ['line two\nline three', (await files.stat(scope, 'HANDOFF.md')).version]);
  });

  await test('Files panel failures are dsh workspace-file RemoteErrors', async () => {
    const local = (name) => async () => `local ${name}`;
    const files = shapedFiles(local);
    const surfaceCtx = { ...ctx, on() {}, inject: (names, fn) => { if (names[0] === 'workspaceFiles') fn({ workspaceFiles: files, effect() {} }); } };
    await apply(surfaceCtx, { operation, jobs: createJobs({ root: join(root, 'jobs-5') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    await writeFile(join(workspace, 'large', 'zero.bin'), Buffer.from([1, 0, 2]));
    const code = async (promise) => { const error = await promise.then(() => null, (e) => e); assert.equal(error?.isDSHRemoteError, true, String(error)); return [error.code, error.details?.kind]; };
    assert.deepEqual(await code(files.stat(scope, 'large/none.txt')), ['workspace-file/not-found', undefined]);
    assert.deepEqual(await code(files.stat(scope, 'large')), ['workspace-file/not-regular-file', 'directory']);
    assert.deepEqual(await code(files.read(scope, 'large/none.txt', {})), ['workspace-file/not-found', undefined]);
    assert.deepEqual(await code(files.read(scope, 'large/zero.bin', {})), ['workspace-file/not-text', undefined]);
    assert.deepEqual(await code(files.list(scope, 'HANDOFF.md')), ['workspace-file/not-directory', 'file']);
    assert.deepEqual(await code(files.list(scope, 'missing-folder')), ['workspace-file/not-found', undefined]);
    await writeFile(join(root, 'outside.txt'), 'x');
    assert.deepEqual(await code(files.readBytes(scope, join(root, 'outside.txt'), {})), ['workspace-file/outside-workspace', undefined]);
    assert.deepEqual(await code(files.readBytes(scope, 'large/big.log', { range: { offset: 0, length: LIMIT + 1 } })), ['workspace-file/too-large', undefined]);
  });

  await test('the Files panel falls back for a runner without stat or ranged reads', async () => {
    // An older runner: "Unknown runtime operation." for stat, the whole file for any read (no `offset` in the answer).
    const requests = [];
    const older = (r, request, options) => {
      requests.push(request.action);
      if (request.action === 'stat') return { id: 'x', done: Promise.reject(new Error('Unknown runtime operation.')), cancel: async () => false };
      const { offset, length, ...plain } = request;
      const started = operation(r, plain, options);
      return { ...started, done: started.done.then(({ offset: _o, ...rest }) => rest) };
    };
    const local = (name) => async () => `local ${name}`;
    const files = shapedFiles(local);
    const surfaceCtx = { ...ctx, on() {}, inject: (names, fn) => { if (names[0] === 'workspaceFiles') fn({ workspaceFiles: files, effect() {} }); } };
    await apply(surfaceCtx, { operation: older, jobs: createJobs({ root: join(root, 'jobs-6') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    const size = Buffer.byteLength('# Handoff\nline two\nline three\n');
    assert.equal((await files.stat(scope, 'HANDOFF.md')).bytes, size);
    assert.deepEqual(requests, ['stat', 'read']);
    assert.equal((await files.stat(scope, 'HANDOFF.md')).bytes, size);
    assert.deepEqual(requests, ['stat', 'read', 'read'], 'stat is not asked again of a runner that lacks it');
    const bytes = await files.readBytes(scope, 'HANDOFF.md', { range: { offset: 2, length: 7 } });
    assert.deepEqual([Buffer.from(bytes.data).toString(), bytes.eof, bytes.bytes], ['Handoff', false, size]);
    assert.equal((await files.read(scope, 'HANDOFF.md', { offset: 3 })).text, 'line three');
    const refused = await files.read(scope, 'large/big.log', {}).catch((e) => e);
    assert.deepEqual([refused.code, refused.isDSHRemoteError], ['workspace-file/too-large', true]);
    // Some minutes later the runner may have been updated: stat is asked again.
    const now = Date.now;
    Date.now = () => now() + 6 * 60_000;
    try { await files.stat(scope, 'HANDOFF.md'); } finally { Date.now = now; }
    assert.equal(requests.filter((a) => a === 'stat').length, 2);
  });

  await test('the Files panel keeps dsh\'s page byte cap on a big file', async () => {
    const local = (name) => async () => `local ${name}`;
    const files = shapedFiles(local, { config: { maxBytes: 100 } });
    const surfaceCtx = { ...ctx, on() {}, inject: (names, fn) => { if (names[0] === 'workspaceFiles') fn({ workspaceFiles: files, effect() {} }); } };
    await apply(surfaceCtx, { operation, jobs: createJobs({ root: join(root, 'jobs-7') }) });
    const scope = { sessionId: header.id, workspaceRoot: control };
    const refused = await files.read(scope, 'large/big.log', { offset: 1, limit: 50 }).catch((e) => e);
    assert.deepEqual([refused.code, refused.details?.limit], ['workspace-file/too-large', 100]);
    assert.equal((await files.read(scope, 'large/big.log', { offset: 1, limit: 2 })).text, bigLines.slice(0, 2).join('\n'));
  });

  await test('file operations take a byte range only for reads, within 4 MiB', async () => {
    let runtime, reached = 0;
    const counting = (r, request, options) => { reached += 1; return operation(r, request, options); };
    await apply({ ...ctx, on() {}, provide: (name, value) => { if (name === 'vertexRuntime') runtime = value; } }, { operation: counting, jobs: createJobs({ root: join(root, 'jobs-8') }) });
    const read = (extra, action = 'read') => runtime.fileForSession(header.id, { action, path: 'large/big.log', ...extra });
    for (const bad of [{ offset: -1 }, { offset: 1.5 }, { length: 0 }, { length: LIMIT + 1 }]) await assert.rejects(read(bad), /offset must|length must/, JSON.stringify(bad));
    await assert.rejects(read({ offset: 0 }, 'list'), /Only read and download take a byte range/);
    assert.equal(reached, 0, 'refused before reaching the runner');
    const part = await read({ offset: LIMIT, length: 5 });
    assert.deepEqual([part.offset, part.size, Buffer.from(part.base64, 'base64').toString()], [LIMIT, Buffer.byteLength(bigText), Buffer.from(bigText).subarray(LIMIT, LIMIT + 5).toString()]);
    assert.equal((await runtime.fileForSession(header.id, { action: 'stat', path: 'large/big.log' })).kind, 'file');
  });

  await test('a deploy drain sees routed calls and file operations in flight, never background jobs', async () => {
    const routes = new Map(), on = new Map();
    let runtime;
    const jobs = createJobs({ root: join(root, 'jobs-busy'), operation });
    await apply({ ...ctx, connection: { fetch: { register: (r) => routes.set(r.path, r) } }, on: (name, fn) => on.set(name, fn), provide: (name, value) => { if (name === 'vertexRuntime') runtime = value; } }, { operation, jobs });
    const busy = async () => (await (await routes.get('/api/runtime-tools/busy').fetch(new Request('http://h/api/runtime-tools/busy'))).json()).busy;
    const run = (args) => on.get('tools/execute')({ name: 'bash', arguments: args, agent: { session: { header } }, signal: AbortSignal.timeout(30_000) }, async () => ({ isError: false, value: 'local' }));
    assert.equal(await busy(), 0);
    const foreground = run({ description: 'slow', command: 'sleep 1.5; echo done' });
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(await busy() > 0, 'a routed bash call holds the drain');
    assert.equal((await foreground).value.stdout.text, 'done\n');
    assert.equal(await busy(), 0);
    // A file operation (Files panel, remote_files) counts while it runs, and stops counting when it fails.
    const reading = runtime.fileForSession(header.id, { action: 'read', path: 'HANDOFF.md' });
    assert.ok(runtime.busy() > 0);
    await reading;
    await runtime.fileForSession(header.id, { action: 'read', path: 'absent.md' }).catch(() => {});
    assert.equal(runtime.busy(), 0);
    // A background job runs on: it does not hold a deploy for an hour.
    const bg = await run({ description: 'bg', command: 'sleep 2', run_in_background: true });
    const id = /Started remote job (\S+) /.exec(bg.value.stdout?.text ?? JSON.stringify(bg.value))?.[1];
    assert.ok(id, 'a job was started');
    // A loaded runner may take more than a moment to start it: wait for it, bounded.
    for (let i = 0; i < 60 && (await jobs.get(id)).status === 'starting'; i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.equal((await jobs.get(id)).status, 'running');
    assert.equal(await busy(), 0, 'a background job does not hold the drain');
    await jobs.cancel(id);
    for (let i = 0; i < 100 && ['running', 'starting', 'cancelling'].includes((await jobs.get(id)).status); i += 1) await new Promise((r) => setTimeout(r, 50));
  });

  await test('archiving a session reports its running remote jobs, and archiving it with its work cancels them', async () => {
    const on = new Map();
    const jobs = createJobs({ root: join(root, 'jobs-archive'), operation });
    await apply({ ...ctx, on: (name, fn) => on.set(name, fn) }, { operation, jobs });
    const run = (args) => on.get('tools/execute')({ name: 'bash', arguments: args, agent: { session: { header } }, signal: AbortSignal.timeout(30_000) }, async () => ({ isError: false, value: 'local' }));
    const activity = (sessionId) => on.get('workspace/session-activity')({ sessionId }, async () => [{ kind: 'turn' }]);
    assert.deepEqual(await activity(header.id), [{ kind: 'turn' }], 'no job: only what the other providers report');
    const bg = await run({ description: 'bg', command: 'sleep 30', run_in_background: true });
    const text = bg.value.stdout.text, id = /Started remote job (\S+) /.exec(text)[1];
    assert.match(text, /\(ends after 1 h\)/);
    assert.equal((await jobs.get(id)).timeoutMs, 3_600_000, 'the limit the text names is the one the job has');
    await until(async () => (await jobs.get(id)).status === 'running');
    assert.deepEqual(await activity(header.id), [{ kind: 'job', items: [{ id, label: 'Remote: sleep 30' }] }, { kind: 'turn' }]);
    assert.deepEqual(await activity('session-other'), [{ kind: 'turn' }], 'another session\'s archive does not see it');
    await on.get('workspace/session-stop')({ sessionId: 'session-other' });
    assert.equal((await jobs.get(id)).status, 'running', 'stopping another session leaves it running');
    await on.get('workspace/session-stop')({ sessionId: header.id });
    await until(async () => (await jobs.get(id)).status === 'cancelled');
    assert.deepEqual(await activity(header.id), [{ kind: 'turn' }]);
  });

  await test('a command still waiting for a free command slot on the Mac says so when it ends or fails', async () => {
    let script;
    const queuedOp = (_r, _request, { onEvent }) => { for (const event of script.events) onEvent(event); return { done: script.fail ? Promise.reject(new Error(script.fail)) : Promise.resolve(script.result) }; };
    const on = new Map();
    await apply({ ...ctx, on: (name, fn) => on.set(name, fn) }, { operation: queuedOp, jobs: createJobs({ root: join(root, 'jobs-queued') }) });
    const bash = (args = { description: 'x', command: 'make' }) => on.get('tools/execute')({ name: 'bash', arguments: args, agent: { session: { header } }, signal: AbortSignal.timeout(10_000) }, async () => ({ isError: false, value: 'local' }));
    const timedOut = { status: 'timed_out', exitCode: null };
    script = { events: [{ type: 'queued', running: 3, position: 1 }, { type: 'queued', running: 3, position: 2 }], result: timedOut };
    const waited = (await bash()).value;
    assert.equal(waited.timedOut, true);
    assert.equal(waited.stderr.text, '[It never started: it was still waiting for a free command slot on Mac mini (3 running there, this one 2 in line).]\n');
    script = { events: [{ type: 'queued' }], result: timedOut };
    assert.match((await bash()).value.stderr.text, /slot on Mac mini\.\]\n$/, 'without counts');
    // Once it started, the queue is not mentioned.
    for (const started of [{ type: 'started', pid: 1 }, { type: 'stdout', text: 'hi\n' }]) {
      script = { events: [{ type: 'queued', running: 3, position: 1 }, started], result: timedOut };
      assert.doesNotMatch((await bash()).value.stderr.text, /command slot/, started.type);
    }
    script = { events: [{ type: 'queued', running: 3, position: 1 }], fail: 'Mac mini did not answer in time.' };
    await assert.rejects(bash(), { message: 'Mac mini did not answer in time. It never started: it was still waiting for a free command slot on Mac mini (3 running there, this one 1 in line).' });
    script = { events: [], fail: 'Mac mini did not answer in time.' };
    await assert.rejects(bash(), { message: 'Mac mini did not answer in time.' });
  });

  await test('every foreground operation of a session reaches the Mac hub with its session, for the round-robin', async () => {
    const seen = [];
    // A hub that notes what it is handed and runs it with the real worker on the workspace.
    const hub = { start: (r, request, { session, background, onEvent, signal }) => { seen.push({ action: request.action, session, background }); return startOperation({ kind: 'server', root: r.root }, request, { onEvent, signal }); } };
    const viaHub = (r, request, options) => startOperation(r, request, { ...options, hub });
    const on = new Map();
    let runtime, files;
    const local = async () => 'local';
    await apply({ ...ctx, on: (name, fn) => on.set(name, fn), provide: (name, value) => { if (name === 'vertexRuntime') runtime = value; }, inject: (names, fn) => { if (names[0] === 'workspaceFiles') { files = shapedFiles(() => local); fn({ workspaceFiles: files, effect() {} }); } } }, { operation: viaHub, jobs: createJobs({ root: join(root, 'jobs-session') }) });
    const tool = (name, args) => on.get('tools/execute')({ name, arguments: args, agent: { session: { header } }, signal: AbortSignal.timeout(20_000) }, async () => ({ isError: false, value: 'local' }));
    await tool('bash', { description: 'x', command: 'true' });
    await tool('read', { file_path: 'HANDOFF.md' });
    await tool('glob', { pattern: '*.ts' });
    await runtime.fileForSession(header.id, { action: 'list', path: '.' });
    await runtime.preflight({ sessionId: header.id, tools: ['bash'] });
    await files.search({ sessionId: header.id, workspaceRoot: control }, { query: 'b.ts', excludedPaths: [] }, AbortSignal.timeout(10_000));
    assert.ok(seen.length >= 6);
    assert.deepEqual([...new Set(seen.map((s) => s.action))].sort(), ['exec', 'list', 'preflight', 'read']);
    for (const s of seen) assert.deepEqual([s.session, Boolean(s.background)], [header.id, false], JSON.stringify(s));
  });

  await test('a Vertex Mac session that also selects a dsh environment host is refused, for every tool', async () => {
    const on = new Map();
    let selected;
    const toolEnvironments = { selectionOf: (session) => (session.header.id === header.id || session.header.id === 'session-server' ? selected : undefined) };
    let runtime;
    await apply({ ...ctx, vertexEnvironments: { ...ctx.vertexEnvironments, list: async () => [] }, on: (name, fn) => on.set(name, fn), get: (key) => (key === 'toolEnvironments' ? toolEnvironments : undefined), provide: (name, value) => { if (name === 'vertexRuntime') runtime = value; } }, { operation, jobs: createJobs({ root: join(root, 'jobs-seams') }) });
    const tool = (name, h = header) => on.get('tools/execute')({ name, arguments: { file_path: 'HANDOFF.md' }, agent: { session: { header: h } }, signal: AbortSignal.timeout(20_000) }, async () => ({ isError: false, value: 'local' }));
    assert.equal((await tool('read')).value.lines[0].text, '# Handoff', 'no dsh host selected: routed to the Mac');
    assert.equal((await tool('web_fetch')).value, 'local');
    selected = { host: 'build', cwd: '/srv' };
    for (const name of ['read', 'web_fetch']) {
      await assert.rejects(tool(name), (error) => error.code === 'runtime/host-conflict' && /runs on Mac mini \(its Vertex environment\) and also selects the dsh environment host "build"/.test(error.message), name);
    }
    assert.equal((await tool('read', { id: 'session-server', cwd: control })).value, 'local', 'a server session keeps upstream\'s own routing');
    assert.deepEqual((await runtime.state()).seams, { environments: false, toolEnvironments: true });
  });

  await test('path mapping and brace expansion', () => {
    assert.equal(remotePath('/srv/control/a/b.md', { root: '/Users/me/app', localCwd: '/srv/control' }), 'a/b.md');
    assert.equal(remotePath('/srv/control', { root: '/Users/me/app', localCwd: '/srv/control' }), '.');
    assert.equal(remotePath('/Users/me/app/x', { root: '/Users/me/app', localCwd: '/srv/control' }), '/Users/me/app/x');
    assert.equal(remotePath('/srv/controlled/x', { root: '/r', localCwd: '/srv/control' }), '/srv/controlled/x');
    assert.deepEqual(expandBraces('*.{ts,tsx}'), ['*.ts', '*.tsx']);
  });
} finally {
  await rm(root, { recursive: true, force: true });
}
