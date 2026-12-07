import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { checkSsh, createJobs, knownHostsFiles, quote, sshArgs, startOperation } from './runner.js';
import { createPreviews, previewPath, tunnelArgs } from './previews.js';
import { createRuntime } from './index.js';
import { createRuntimeGate } from './gate.mjs';
import { createDeviceHub } from './devices.js';
import { apply as applyEnvironments, checkEnvironment, contextNote } from '../environments/index.js';

const root = await mkdtemp(join(tmpdir(), 'vertex-runtime-'));
const runner = { kind: 'server', root };
const oldDsh = process.env.DSH_HOME;
process.env.DSH_HOME = join(root, 'dsh');
const op = (request, options) => startOperation(runner, request, options).done;
const port = async () => { const s = createTcpServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening'); const p = s.address().port; await new Promise((r) => s.close(r)); return p; };

try {
  await test('SSH arguments never accept options, scripts, or unchecked host keys', () => {
    const good = checkSsh({ host: 'mac.example.net', user: 'developer', root: '/Users/developer/app', identityFile: '/home/agent/.ssh/id' });
    assert.equal(good.port, 22);
    assert.ok(sshArgs(good).includes('StrictHostKeyChecking=yes'));
    assert.ok(sshArgs(good).includes('BatchMode=yes'));
    assert.ok(sshArgs(good).includes(`UserKnownHostsFile=${knownHostsFiles()}`));
    assert.equal(knownHostsFiles('/data/home/'), '/data/home/.ssh/known_hosts ~/.ssh/known_hosts');
    for (const home of [null, '', 'rel/home', '/with space', '/q"uote']) assert.equal(knownHostsFiles(home), '~/.ssh/known_hosts');
    for (const host of ['-oProxyCommand=touch /tmp/pwn', 'x y', 'x;echo', '$(id)', 'x\n-oA']) assert.throws(() => checkSsh({ ...good, host }));
    assert.throws(() => checkSsh({ ...good, user: '-root' }));
    assert.throws(() => checkSsh({ ...good, port: 0 }));
    assert.throws(() => checkSsh({ ...good, root: '/' }));
    assert.throws(() => checkSsh({ ...good, identityFile: '~/.ssh/id' }));
  });

  await test('same worker performs quoted commands and bounded workspace file operations', async () => {
    const content = "quotes ' $HOME `x` $(id)\nsecond line";
    await op({ action: 'write', path: 'nested/file.txt', base64: Buffer.from(content).toString('base64') });
    assert.equal(Buffer.from((await op({ action: 'read', path: 'nested/file.txt' })).base64, 'base64').toString(), content);
    assert.equal((await op({ action: 'list', path: 'nested' })).entries[0].name, 'file.txt');
    const events = [];
    process.env.VERTEX_PRIVATE_TEST_TOKEN = 'do-not-inherit';
    const result = await op({ action: 'exec', command: 'printf "%s|%s" "$TEST_VALUE" "${VERTEX_PRIVATE_TEST_TOKEN-unset}"', env: { TEST_VALUE: content } }, { onEvent: (event) => { if (event.text) events.push(event.text); } });
    delete process.env.VERTEX_PRIVATE_TEST_TOKEN;
    assert.equal(result.status, 'done');
    assert.equal(events.join(''), `${content}|unset`);
  });

  await test('OpenSSH resolves exactly one deliberate loopback preview forwarding', () => {
    const args = tunnelArgs({ host: 'example.test', user: 'tester', root: '/workspace/app' }, 15000, 16000);
    const config = execFileSync('ssh', ['-G', ...args], { encoding: 'utf8' });
    assert.match(config, /clearallforwardings no/);
    assert.match(config, /localforward \[127\.0\.0\.1\]:15000 \[127\.0\.0\.1\]:16000/);
    assert.throws(() => tunnelArgs({ host: 'example.test', user: 'tester', root: '/app' }, 80, 16000), /port/);
  });

  await test('file traversal and symlink escapes are rejected without writing outside root', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'vertex-outside-'));
    try {
      await writeFile(join(outside, 'private'), 'private');
      await symlink(outside, join(root, 'escape'));
      await assert.rejects(op({ action: 'read', path: join(outside, 'private') }), /leaves/);
      await assert.rejects(op({ action: 'read', path: 'escape/private' }), /leaves/);
      await assert.rejects(op({ action: 'write', path: 'escape/new', base64: 'eA==' }), /leaves/);
      await assert.rejects(readFile(join(outside, 'new')), /ENOENT/);
      await assert.rejects(op({ action: 'write', path: 'too-big', base64: Buffer.alloc(4 * 1024 * 1024 + 1).toString('base64') }), /too large/);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  await test('a fake SSH transport exercises real remote command framing and filesystem coherence', async () => {
    const ssh = join(root, 'fake-ssh');
    await writeFile(ssh, `#!/usr/bin/env node\nconst {spawn}=require('node:child_process');const fs=require('node:fs');const args=process.argv.slice(2);fs.writeFileSync(${JSON.stringify(join(root, 'ssh-args.json'))},JSON.stringify(args.slice(0,-1)));const c=spawn('bash',['-c',args.at(-1)],{stdio:'inherit'});c.on('exit',code=>process.exit(code??1));\n`);
    await chmod(ssh, 0o700);
    const remote = { kind: 'ssh', ssh: { host: 'example.test', user: 'tester', root, port: 2222 } };
    await startOperation(remote, { action: 'write', path: "quote'file", base64: Buffer.from('remote content').toString('base64') }, { sshCommand: ssh }).done;
    const result = await startOperation(remote, { action: 'read', path: "quote'file" }, { sshCommand: ssh }).done;
    assert.equal(Buffer.from(result.base64, 'base64').toString(), 'remote content');
    const args = JSON.parse(await readFile(join(root, 'ssh-args.json'), 'utf8'));
    assert.equal(args.at(-1), 'tester@example.test');
    assert.ok(args.includes('StrictHostKeyChecking=yes'));
  });

  await test('timeout and explicit cancellation stop the process group and classify outcomes', async () => {
    const timeout = await op({ action: 'exec', command: 'sleep 20', timeoutMs: 150 });
    assert.equal(timeout.status, 'timed_out');
    let started;
    const announced = new Promise((resolve) => { started = resolve; });
    const handle = startOperation(runner, { action: 'exec', command: 'sleep 20', timeoutMs: 30000 }, { onEvent: (event) => { if (event.type === 'started') started(event); } });
    const { pid } = await announced;
    assert.equal(await handle.cancel(), true);
    assert.equal((await handle.done).status, 'cancelled');
    assert.throws(() => process.kill(pid, 0), /ESRCH/);
  });

  await test('jobs retain evidence and interrupted persisted jobs recover as uncertain', async () => {
    const storage = join(root, 'jobs-test'), jobs = createJobs({ root: storage });
    const started = await jobs.start({ runner, sessionId: 'session-a', command: 'printf verified', timeoutMs: 1000 });
    const settled = await started.done;
    assert.equal(settled.status, 'done'); assert.equal(settled.output, 'verified');
    const data = JSON.parse(await readFile(join(storage, 'jobs.json'), 'utf8'));
    data[0].status = 'running'; await writeFile(join(storage, 'jobs.json'), JSON.stringify(data));
    const restored = createJobs({ root: storage });
    assert.equal((await restored.list())[0].status, 'uncertain');
    await assert.rejects(restored.cancel(data[0].id), /no longer controlled/);
    await assert.rejects(jobs.start({ runner, sessionId: 'a', command: 'true', timeoutMs: -10 }), /Timeout/);
    assert.equal((await jobs.list())[0].status, 'failed');
    await jobs.dispose();
  });

  await test('concurrent admissions reserve job and preview slots before awaiting I/O', async () => {
    const completions = [];
    const jobs = createJobs({ root: join(root, 'concurrent-jobs'), operation: () => { let complete; const done = new Promise((resolve) => { complete = resolve; }); completions.push(complete); return { done, cancel: async () => complete({ status: 'cancelled', exitCode: -1 }) }; } });
    const attempts = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => jobs.start({ runner, sessionId: `burst-${i % 4}`, command: 'fixture' })));
    assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 12);
    assert.equal(completions.length, 12);
    for (const complete of completions) complete({ status: 'done', exitCode: 0 });
    await Promise.all(attempts.filter((result) => result.status === 'fulfilled').map((result) => result.value.done));
    await jobs.dispose();
    const probes = [];
    const previews = createPreviews({ jobs: { cancel: async () => {} }, operation: () => ({ done: new Promise((resolve) => probes.push(resolve)) }) });
    const starting = Array.from({ length: 8 }, (_, i) => previews.start({ runner, sessionId: 'burst', command: 'fixture', port: 20000 + i }).then(() => 'unexpected', (error) => error.message));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(probes.length, 4);
    for (const complete of probes) complete({ ready: false, checks: [{ status: 'failed', message: 'fixture preflight refusal' }] });
    const failures = await Promise.all(starting);
    assert.equal(failures.filter((message) => message.includes('Four previews')).length, 4);
    await previews.dispose();
  });

  await test('preflight distinguishes missing tools and unknown connector health', async () => {
    const envService = { find: async () => ({ kind: 'server', folders: [{ path: root }] }), list: async () => [], runtimeForSession: async (sessionId) => ({ runner, vars: {}, sessionId }) };
    const runtime = createRuntime({ vertexEnvironments: envService, tools: { schemas: () => [{ name: 'mcp__example__read' }] }, get: (key) => key === 'vertexEnvironments' ? envService : undefined }, { jobs: createJobs({ root: join(root, 'preflight-jobs') }) });
    const result = await runtime.preflight({ environmentId: 'env-a', tools: ['python3', 'vertex_tool_not_installed_123'], connectors: ['example'] });
    assert.equal(result.ready, false);
    assert.equal(result.checks.find((c) => c.name === 'vertex_tool_not_installed_123').status, 'failed');
    assert.equal(result.checks.find((c) => c.kind === 'connector').status, 'unknown');
    await runtime.dispose();
  });

  await test('programmatic runtime paths cannot bypass a session capability restriction', async () => {
    const blocked = [];
    const envService = { list: async () => [{ id: 'env', name: 'Secret env', kind: 'server', env: 'TOKEN=private', setup: 'echo private' }], runtimeForSession: async () => { throw new Error('must not resolve a denied runtime'); } };
    const caps = { assertToolAllowed: (_session, name) => { blocked.push(name); throw Object.assign(new Error('Capability denied'), { status: 403 }); } };
    const runtime = createRuntime({ get: (key) => ({ vertexEnvironments: envService, vertexCapabilities: caps })[key] }, { jobs: createJobs({ root: join(root, 'denied-jobs') }) });
    await assert.rejects(runtime.executeForSession('restricted', { command: 'touch marker' }), /Capability denied/);
    await assert.rejects(runtime.readFileForSession('restricted', 'secret'), /Capability denied/);
    await assert.rejects(runtime.act({ action: 'preview.start', sessionId: 'restricted', command: 'true', port: 3000 }), /Capability denied/);
    assert.deepEqual(blocked, ['remote_exec', 'remote_files', 'preview_start']);
    assert.equal((await runtime.state()).environments[0].env, undefined);
    await runtime.dispose();
  });

  await test('SSH bindings freeze their destination, block local tools, and survive environment deletion', async () => {
    const routes = new Map(), hooks = new Map(), services = new Map();
    const sessions = { 'session-a': { header: { id: 'session-a', cwd: root } } };
    services.set('sessionController', { resolveAgent: async (id) => ({ agent: sessions[id] ? { session: sessions[id] } : null }) });
    services.set('workingDirectory', { get: (s) => s.header.cwd, set: async (agent, path) => { agent.session.header.cwd = path; } });
    const ctx = { connection: { fetch: { register: (route) => routes.set(route.path, route) } }, on: (name, fn) => hooks.set(name, fn), inject: (_names, fn) => fn({ shellEnv: { register() {} } }), get: (key) => services.get(key), provide: (key, value) => services.set(key, value) };
    applyEnvironments(ctx);
    const request = async (path, body) => (await routes.get(`/api/environments/${path}`).fetch(new Request(`http://h/api/environments/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))).json();
    const made = await request('act', { action: 'create', environment: { name: 'Mac', kind: 'ssh', ssh: { host: 'mac.test', user: 'dev', root: '/Users/dev/app' } } });
    assert.ok(made.environment.id);
    await request('bind', { sessionId: 'session-a', id: made.environment.id });
    const guard = hooks.get('tools/pre-execute'), exec = { name: 'bash', agent: { session: sessions['session-a'] } };
    assert.equal((await guard(exec, async () => ({ kind: 'allow' }))).kind, 'deny');
    assert.equal((await guard({ ...exec, name: 'remote_exec' }, async () => ({ kind: 'allow' }))).kind, 'allow');
    await request('act', { action: 'update', id: made.environment.id, environment: { ssh: { host: 'different.test', user: 'dev', root: '/other' } } });
    assert.equal((await services.get('vertexEnvironments').runtimeForSession('session-a')).runner.ssh.host, 'mac.test');
    await request('act', { action: 'delete', id: made.environment.id });
    assert.equal((await guard(exec, async () => ({ kind: 'allow' }))).kind, 'deny');
    const child = { id: 'child-a', parentSession: 'session-a', cwd: root };
    assert.equal((await guard({ name: 'read', agent: { session: { header: child } } }, async () => ({ kind: 'allow' }))).kind, 'deny');
    assert.match(contextNote(checkEnvironment({ name: 'SSH', kind: 'ssh', ssh: { host: 'host.test', user: 'dev', root: '/app' } }), [], null), /remote_exec/);
    // A Mac (device) binding blocks local tools the same way and resolves to its device runner.
    const mac = await request('act', { action: 'create', environment: { name: 'Mac mini', kind: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/Users/me/app' } } });
    sessions['session-b'] = { header: { id: 'session-b', cwd: root } };
    await request('bind', { sessionId: 'session-b', id: mac.environment.id });
    const execB = { name: 'write', agent: { session: sessions['session-b'] } };
    const denied = await guard(execB, async () => ({ kind: 'allow' }));
    assert.equal(denied.kind, 'deny'); assert.match(denied.reason, /Mac mini/);
    assert.equal((await guard({ name: 'terminal_open', agent: { session: sessions['session-b'] } }, async () => ({ kind: 'allow' }))).kind, 'deny', 'a persistent terminal would run on the harness server');
    const resolved = await services.get('vertexEnvironments').runtimeForSession('session-b');
    assert.deepEqual(resolved.runner, { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' });
    // "This Mac" in the picker: one environment per Mac and folder, reused.
    const quick = await request('act', { action: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/Users/me/site' } });
    assert.equal(quick.environment.kind, 'device'); assert.equal(quick.environment.name, 'site (Mac mini)');
    assert.equal((await request('act', { action: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/Users/me/site' } })).environment.id, quick.environment.id);
    assert.match((await request('act', { action: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/' } })).error, /other than/);
    // The repository button: picked repositories are checked before any clone, with or without an environment.
    assert.match((await request('start', { repos: ['not a repo'] })).error, /owner\/repo/);
    assert.match((await request('start', { repos: Array.from({ length: 21 }, (_, i) => `a/r${i}`) })).error, /at most 20/);
    assert.match(contextNote(checkEnvironment({ name: 'Mac', kind: 'device', device: { id: 'mac-1', name: 'Mac mini', root: '/Users/me/app' } }), [], null), /Vertex for Mac/);
  });

  await test('preview starts a real server, rewrites local assets, isolates scripts, and strips credentials', async () => {
    const p = await port(), jobs = createJobs({ root: join(root, 'preview-jobs') }), previews = createPreviews({ jobs });
    const server = `const http=require('node:http');http.createServer((q,s)=>{if(q.url==='/headers'){s.setHeader('content-type','application/json');s.end(JSON.stringify(q.headers));return}s.setHeader('content-type','text/html');s.end('<html><head></head><body><a href="/next">next</a><h1>Preview works</h1></body></html>')}).listen(process.env.PORT,'127.0.0.1')`;
    const preview = await previews.start({ runner, sessionId: 'session-preview', command: `node -e ${quote(server)}`, port: p, timeoutMs: 30000 });
    try {
      assert.equal(preview.status, 'ready');
      const response = await previews.proxy(preview.id, '/', new Request('http://h/__preview/x/'));
      assert.match(response.headers.get('content-security-policy'), /sandbox allow-scripts/);
      assert.doesNotMatch(response.headers.get('content-security-policy'), /allow-same-origin/);
      const html = await response.text(); assert.ok(html.includes(`${preview.url}next`)); assert.match(html, /Preview works/);
      const headers = await (await previews.proxy(preview.id, '/headers', new Request('http://h/x', { headers: { cookie: 'private=cookie', authorization: 'Bearer private' } }))).json();
      assert.equal(headers.cookie, undefined); assert.equal(headers.authorization, undefined);
      await assert.rejects(previews.proxy(preview.id, '/%2e%2e/private', new Request('http://h/x')), /traversal/);
      assert.throws(() => previewPath('//external.test'), /Invalid/);
      assert.throws(() => previewPath('/a\\b'), /Invalid/);
      await previews.stop(preview.id);
      assert.equal((await previews.proxy(preview.id, '/', new Request('http://h/x'))).status, 404);
    } finally { await previews.dispose(); await jobs.dispose(); }
  });

  await test('gate authenticates preview ownership and forwards only to the signed-in dsh', async () => {
    const calls = [];
    const gate = createRuntimeGate({ cookieForDsh: () => 'dsh=owned', resolveDshForUser: async () => ({ port: 12345, generation: 'process-a' }), fetchImpl: async (url, options) => { calls.push({ url: String(url), options }); return new Response('isolated', { headers: { 'content-security-policy': 'sandbox allow-scripts', 'set-cookie': 'bad=1' } }); } });
    const server = createServer(async (req, res) => { if (await gate.handleCapability(req, res)) return; if (!await gate.handle(req, res, { user: req.headers.cookie ? { id: 1, uid: 1000, login: 'test' } : null, dsh: { port: 12345, generation: 'process-a' }, origin: 'http://h' })) { res.statusCode = 404; res.end(); } });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}/__preview/preview-id/assets/a.js`;
    try {
      assert.equal((await fetch(url)).status, 404);
      const response = await fetch(url, { headers: { cookie: 'session=valid', authorization: 'Bearer never-forward' } });
      assert.equal(await response.text(), 'isolated'); assert.equal(response.headers.get('set-cookie'), null);
      const forwarded = calls.find((call) => call.options.method === 'GET');
      assert.match(forwarded.url, /^http:\/\/127.0.0.1:12345\/api\/runtime-tools\/preview/);
      assert.equal(new URL(forwarded.url).searchParams.get('path'), '/assets/a.js');
      assert.equal(forwarded.options.headers.cookie, 'dsh=owned');
      assert.equal(forwarded.options.headers.authorization, undefined);
      assert.match(response.url, /~[a-zA-Z0-9_-]{43}/);
      assert.equal((await fetch(response.url, { method: 'POST', headers: { origin: 'https://evil.example' }, body: 'bad' })).status, 403);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  });
  await test('a device runs worker operations over its polling link, and offline devices fail fast', async () => {
    const hub = createDeviceHub({ pollMs: 200 });
    const device = { kind: 'device', device: { id: 'mac-1', name: 'Mac mini' }, root: '/Users/me/app' };
    await assert.rejects(startOperation(device, { action: 'list', path: '.' }, { hub }).done, /offline/);
    // The Mac polls; an operation started meanwhile is handed over at once.
    const first = hub.poll({ id: 'mac-1', name: 'Mac mini', roots: ['/Users/me'] });
    const events = [];
    const started = startOperation(device, { action: 'exec', command: 'echo hi' }, { hub, onEvent: (event) => events.push(event) });
    const { ops } = await first;
    assert.equal(ops.length, 1);
    assert.equal(ops[0].request.action, 'exec');
    assert.equal(ops[0].request.root, '/Users/me/app');
    assert.equal(ops[0].request.id, started.id);
    assert.deepEqual(hub.events('mac-1', [{ op: ops[0].op, event: { type: 'stdout', text: 'hi\n' } }, { op: ops[0].op, event: { type: 'result', exitCode: 0, status: 'done' } }, { op: 'other', event: { type: 'result' } }]), { accepted: 2, unknown: ['other'] });
    assert.equal((await started.done).status, 'done');
    assert.equal(events[0].text, 'hi\n');
    assert.deepEqual(hub.list().map((d) => [d.id, d.online, d.roots]), [['mac-1', true, ['/Users/me']]]);
    // A device error rejects; cancelling an exec sends a cancel operation.
    const failing = startOperation(device, { action: 'read', path: 'x' }, { hub });
    const second = await hub.poll({ id: 'mac-1', name: 'Mac mini' });
    hub.events('mac-1', [{ op: second.ops[0].op, event: { type: 'error', error: 'Path leaves the configured workspace.' } }]);
    await assert.rejects(failing.done, /leaves the configured workspace/);
    const job = startOperation(device, { action: 'exec', command: 'sleep 9' }, { hub });
    const third = await hub.poll({ id: 'mac-1', name: 'Mac mini' });
    const cancelling = job.cancel();
    const fourth = await hub.poll({ id: 'mac-1', name: 'Mac mini' });
    assert.equal(fourth.ops[0].request.action, 'cancel');
    assert.equal(fourth.ops[0].request.id, job.id);
    hub.events('mac-1', [{ op: fourth.ops[0].op, event: { type: 'result', requested: true } }, { op: third.ops[0].op, event: { type: 'result', exitCode: -15, status: 'cancelled' } }]);
    assert.equal(await cancelling, true);
    assert.equal((await job.done).status, 'cancelled');
    assert.throws(() => hub.poll({ id: '../x' }), /Device id/);
    assert.throws(() => hub.events('nope', []), /Unknown device/);
  });
} finally {
  if (oldDsh === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = oldDsh;
  await rm(root, { recursive: true, force: true });
}
