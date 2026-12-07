// node environments/move.service.test.mjs: POST /api/environments/move through the real
// environments bundle. The "Mac" is a device hub whose operations run in this machine's worker
// (runtime-tools/worker.py) rooted where the Mac would root them, so the cloud → Mac → cloud
// round trip runs every real script; only the polling link is left out.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startOperation } from '../runtime-tools/runner.js';
import { apply as applyEnvironments } from './index.js';

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log(`ok ${n} ${name}`); };
const ident = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, ...ident }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const base = realpathSync(mkdtempSync(join(tmpdir(), 'move-svc-')));
const serverHome = join(base, 'server'), macHome = join(base, 'mac');
mkdirSync(serverHome); mkdirSync(macHome);
const remote = join(base, 'remote.git');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
// The cloud session works in a clone on the server (a repository without a GitHub remote,
// so moving back lands in a folder of its own under ~/moved).
const cloudFolder = join(serverHome, 'work', 'app');
execFileSync('git', ['clone', '-q', remote, cloudFolder], { stdio: 'ignore' });
writeFileSync(join(cloudFolder, 'app.js'), 'v1\n'); git(cloudFolder, 'add', '.'); git(cloudFolder, 'commit', '-qm', 'init');
execFileSync('git', ['-C', cloudFolder, 'push', '-q', 'origin', 'HEAD:main'], { stdio: 'ignore' });
git(cloudFolder, 'checkout', '-qb', 'harness/fix-login');
writeFileSync(join(cloudFolder, 'app.js'), 'v2 in progress\n');
writeFileSync(join(cloudFolder, 'notes.md'), 'todo\n');

const env0 = { HOME: process.env.HOME, DSH_HOME: process.env.DSH_HOME };
process.env.HOME = serverHome; process.env.DSH_HOME = join(serverHome, '.dsh');
for (const [k, v] of Object.entries(ident)) process.env[k] = v;

const services = new Map(), routes = new Map(), hooks = new Map();
const session = { header: { id: 'sess-1', cwd: cloudFolder }, cwd: cloudFolder };
const agent = { status: 'idle', session };
const workspaces = [];
const agents = new Map([['sess-1', agent]]);
services.set('sessionController', { resolveAgent: async (id) => (agents.has(id) ? { agent: agents.get(id) } : { error: new Error('none') }) });
services.set('workingDirectory', { get: (s) => s.cwd, set: async (a, path) => { a.session.cwd = path; } });
services.set('workspaceRegistry', { list: () => workspaces, create: (path, title) => { const w = { id: `w${workspaces.length}`, path, title }; workspaces.push(w); return w; } });
let adopted = null;
services.set('vertexBranches', { adopt: async (id, placed) => { adopted = { id, placed }; } });
const mac = { id: 'mac-mini', name: 'Mac mini', roots: [macHome], folders: [], platform: 'macOS', online: true };
const ops = [];
let slow = 0;
const hub = {
	list: () => [mac],
	start: (runner, request, options) => {
		ops.push(request.action); assert.equal(runner.kind, 'device');
		if (!slow) return startOperation({ kind: 'server', root: request.root }, request, options);
		// A slow link: each operation waits before it starts.
		const done = new Promise((r) => setTimeout(r, slow)).then(() => startOperation({ kind: 'server', root: request.root }, request, options).done);
		return { id: request.id, done, cancel: async () => false };
	},
};
const ctx = { connection: { fetch: { register: (r) => routes.set(r.path, r) } }, on: (name, fn) => { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); }, inject: (_n, fn) => fn({ shellEnv: { register() {} } }), get: (k) => { if (!services.has(k)) throw new Error(`no ${k}`); return services.get(k); }, provide: (k, v) => services.set(k, v) };
applyEnvironments(ctx, { hub, operation: startOperation });
const call = async (method, body, query = '') => {
	const r = await routes.get('/api/environments/move').fetch(new Request(`http://h/api/environments/move${query}`, method === 'POST' ? { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { method }));
	return { status: r.status, body: await r.json() };
};
/** The notes the next model step gets (the move hook only). */
const nextStepNotes = async () => {
	let out = { kind: 'continue', messages: [] };
	for (const fn of hooks.get('agent/pre-step')) out = await fn({ agent, turn: 3, step: 1 }, async () => out);
	return out.messages.map((m) => m.content[0].text);
};
const envs = () => services.get('vertexEnvironments');

try {
	await test('options: a cloud session can go to the online Mac, suggested folder ~/Vertex/<name>', async () => {
		const { status, body } = await call('GET', null, '?sessionId=sess-1');
		assert.equal(status, 200);
		assert.equal(body.from.kind, 'cloud'); assert.equal(body.refusal, null); assert.equal(body.cloud, false);
		assert.deepEqual(body.devices.map((d) => [d.id, d.online, d.suggested]), [['mac-mini', true, `${macHome}/Vertex/app`]]);
	});

	await test('a running answer is not moved', async () => {
		agent.status = 'running';
		const { status, body } = await call('POST', { sessionId: 'sess-1', to: { deviceId: 'mac-mini' } });
		agent.status = 'idle';
		assert.equal(status, 409); assert.match(body.error, /current answer/);
	});

	await test('cloud → Mac: the workspace arrives, the session is rebound to the Mac and told so once', async () => {
		const { status, body } = await call('POST', { sessionId: 'sess-1', to: { deviceId: 'mac-mini' } });
		assert.equal(status, 200, JSON.stringify(body));
		const there = join(macHome, 'Vertex', 'app');
		assert.equal(body.moved.to.path, there); assert.equal(body.moved.branch, 'harness/fix-login');
		assert.equal(git(there, 'symbolic-ref', '--short', 'HEAD'), 'harness/fix-login');
		assert.equal(readFileSync(join(there, 'app.js'), 'utf8'), 'v2 in progress\n');
		assert.equal(readFileSync(join(there, 'notes.md'), 'utf8'), 'todo\n');
		assert.equal(git(cloudFolder, 'status', '--porcelain'), '', 'the cloud folder was stashed');
		assert.ok(ops.includes('exec') && ops.includes('write'), 'the Mac half ran through the device hub');
		const runtime = await envs().runtimeForSession('sess-1', session.header);
		assert.equal(runtime.runner.kind, 'device'); assert.equal(runtime.runner.root, there);
		assert.equal(runtime.startedOn, 'cloud', 'the tool list stays the one it started with (capability-profiles/lean.js)');
		assert.match(session.cwd, /environments\/control\//, 'the session folder is the Mac control folder');
		assert.ok(workspaces.some((w) => w.title === 'app · Mac mini'));
		assert.equal(adopted.placed, null);
		const notes = await nextStepNotes();
		assert.equal(notes.length, 1);
		assert.match(notes[0], /moved from the cloud .* to Mac mini/);
		assert.match(notes[0], /Branch harness\/fix-login/);
		assert.match(notes[0], /read, write, edit, glob, grep and bash run there/);
		assert.match(notes[0], /remote_exec, remote_job and remote_files stay out of its tool list/);
		assert.deepEqual(await nextStepNotes(), [], 'the note is given once');
	});

	await test('options list a Mac once: an old runner id of an online Mac is left out', async () => {
		const stale = [{ id: 'old-1', name: 'Mac mini', roots: [macHome], folders: [], online: false, lastSeen: '2026-11-01T00:00:00Z' },
			{ id: 'old-2', name: 'Mac mini', roots: [macHome], folders: [], online: false, lastSeen: '2026-11-20T00:00:00Z' },
			{ id: 'air', name: 'MacBook Air', roots: ['/Users/x'], folders: [], online: false, lastSeen: '2026-11-02T00:00:00Z' },
			{ id: 'air-old', name: 'MacBook Air', roots: ['/Users/x'], folders: [], online: false, lastSeen: '2026-10-02T00:00:00Z' }];
		const list = hub.list;
		hub.list = () => [...stale, mac];
		try {
			const { body } = await call('GET', null, '?sessionId=sess-1');
			assert.deepEqual(body.devices.map((d) => d.id), ['air', 'mac-mini'], 'one row per Mac name: the online one, else the last seen');
		} finally { hub.list = list; }
	});

	await test('options from the Mac offer the cloud', async () => {
		const { body } = await call('GET', null, '?sessionId=sess-1');
		assert.equal(body.from.kind, 'device'); assert.equal(body.cloud, true);
	});

	await test('Mac → cloud: work done on the Mac comes back, the session runs on the server again', async () => {
		const there = join(macHome, 'Vertex', 'app');
		writeFileSync(join(there, 'app.js'), 'v3 from the Mac\n'); git(there, 'commit', '-qam', 'mac commit');
		writeFileSync(join(there, 'mac.txt'), 'new on the Mac\n');
		const { status, body } = await call('POST', { sessionId: 'sess-1', to: 'cloud' });
		assert.equal(status, 200, JSON.stringify(body));
		const back = body.moved.to.path;
		assert.match(back, new RegExp(`^${serverHome}/moved/app-`), 'no GitHub remote: a folder of its own');
		assert.equal(readFileSync(join(back, 'app.js'), 'utf8'), 'v3 from the Mac\n');
		assert.equal(readFileSync(join(back, 'mac.txt'), 'utf8'), 'new on the Mac\n');
		assert.equal(git(back, 'log', '-1', '--format=%s'), 'mac commit', 'the unpushed Mac commit came in the bundle');
		const runtime = await envs().runtimeForSession('sess-1', session.header);
		assert.equal(runtime.runner.kind, 'server'); assert.equal(runtime.environment, null);
		assert.equal(session.cwd, back);
		const notes = await nextStepNotes();
		assert.match(notes[0], /moved from Mac mini .* to the cloud/);
		assert.match(notes[0], /act on the harness server again/);
		assert.equal(git(there, 'status', '--porcelain', '--', '.', ':(exclude).vertex-runtime'), '', 'the Mac folder was stashed');
	});

	await test('a session already in the cloud is not moved to the cloud; the Mac being offline is said plainly', async () => {
		assert.match((await call('POST', { sessionId: 'sess-1', to: 'cloud' })).body.error, /already runs in the cloud/);
		mac.online = false;
		assert.match((await call('POST', { sessionId: 'sess-1', to: { deviceId: 'mac-mini' } })).body.error, /Mac mini is offline/);
		mac.online = true;
	});

	await test('a Mac folder with uncommitted changes is refused before anything moves', async () => {
		const busy = join(macHome, 'busy');
		execFileSync('git', ['clone', '-q', remote, busy], { stdio: 'ignore' });
		writeFileSync(join(busy, 'wip.txt'), 'x');
		const before = git(session.cwd, 'status', '--porcelain');
		writeFileSync(join(session.cwd, 'pending.txt'), 'p');
		const { status, body } = await call('POST', { sessionId: 'sess-1', to: { deviceId: 'mac-mini', root: busy } });
		assert.equal(status, 400); assert.match(body.error, /uncommitted changes/);
		assert.notEqual(git(session.cwd, 'status', '--porcelain'), before, 'the cloud folder kept its own change');
		assert.equal((await envs().runtimeForSession('sess-1', session.header)).runner.kind, 'server', 'still in the cloud');
	});
	await test('a long move answers with its progress at once, and GET follows it to the end', async () => {
		writeFileSync(join(session.cwd, 'later.txt'), 'later\n');
		slow = 2000;
		const target = join(macHome, 'slow');
		const { status, body } = await call('POST', { sessionId: 'sess-1', to: { deviceId: 'mac-mini', root: target } });
		assert.equal(status, 200, JSON.stringify(body));
		assert.ok(body.move, JSON.stringify(body)); assert.equal(body.move.state, 'running'); assert.ok(['checking', 'packing', 'copying', 'unpacking'].includes(body.move.step), body.move.step);
		assert.match((await call('POST', { sessionId: 'sess-1', to: 'cloud' })).body.error, /already being moved/);
		let seen;
		for (let i = 0; i < 100; i++) { seen = (await call('GET', null, '?sessionId=sess-1')).body.move; if (seen.state !== 'running') break; await new Promise((r) => setTimeout(r, 200)); }
		slow = 0;
		assert.equal(seen.state, 'done', JSON.stringify(seen));
		assert.equal(seen.result.moved.to.path, target);
		assert.equal(readFileSync(join(target, 'later.txt'), 'utf8'), 'later\n');
	});
	await test('hosts: the cloud and each Mac (no sandbox without the Coder plugin); placeOf follows a move', async () => {
		const hosts = await envs().hosts();
		assert.deepEqual(hosts.map((h) => [h.id, h.kind, h.online]), [['cloud', 'cloud', true], ['mac-mini', 'device', true]]);
		assert.equal(hosts[1].home, macHome);
		assert.deepEqual(await envs().placeOf('sess-1'), { kind: 'device', name: 'Mac mini', deviceId: 'mac-mini', path: join(macHome, 'slow') });
		assert.deepEqual(await envs().placeOf('never-bound'), { kind: 'cloud', name: 'Cloud' });
		const answer = await envs().move({ sessionId: 'sess-1', to: 'cloud', wait: true });
		assert.ok(answer.moved, JSON.stringify(answer));
		assert.equal((await envs().placeOf('sess-1')).kind, 'cloud');
	});

	await test('prepareHost: a new session on the Mac by name, in a folder, bound once made; unknown or offline hosts refused', async () => {
		services.set('vertexRuntime', {});
		const folder = join(macHome, 'Documents');
		mkdirSync(folder, { recursive: true });
		const prepared = await envs().prepareHost({ sessionId: 'sess-2', host: 'mac mini', root: '~/Documents' });
		assert.deepEqual(prepared.host, { kind: 'device', name: 'Mac mini', deviceId: 'mac-mini' });
		assert.equal(prepared.path, folder);
		assert.ok(prepared.workspaceId, 'a control folder workspace to make the session in');
		await prepared.bind('sess-2');
		assert.deepEqual(await envs().placeOf('sess-2'), { kind: 'device', name: 'Mac mini', deviceId: 'mac-mini', path: folder });
		await assert.rejects(envs().prepareHost({ sessionId: 'sess-3', host: 'Mac mini' }), /Name the folder/);
		await assert.rejects(envs().prepareHost({ sessionId: 'sess-3', host: 'sandbox' }), /No sandbox here/);
		await assert.rejects(envs().prepareHost({ sessionId: 'sess-3', host: 'Studio' }), /No computer "Studio"\. Hosts: cloud, Mac mini/);
		mac.online = false;
		await assert.rejects(envs().prepareHost({ sessionId: 'sess-3', host: 'Mac mini', root: folder }), /Mac mini is offline/);
		mac.online = true;
		// A repository with no folder: ~/Vertex is made on the Mac (the clone itself comes at the first message).
		rmSync(join(macHome, 'Vertex'), { recursive: true, force: true });
		const withRepo = await envs().prepareHost({ sessionId: 'sess-4', host: 'mini', repo: 'acme/app' });
		assert.equal(withRepo.path, join(macHome, 'Vertex'));
		assert.ok(existsSync(join(macHome, 'Vertex')), 'the folder was made before the start checked it');
		await withRepo.bind('sess-4');
		assert.equal((await envs().placeOf('sess-4')).kind, 'device');
		const cloud = await envs().prepareHost({ sessionId: 'sess-3', host: 'cloud' });
		assert.deepEqual(cloud.host, { kind: 'cloud', name: 'Cloud' }); assert.equal(cloud.workspaceId, null);
	});
	await test('a plain folder (no git) goes to a Mac folder and back: it works in that folder, never the Mac home', async () => {
		const notes = join(serverHome, 'projects', 'infra');
		mkdirSync(notes, { recursive: true }); writeFileSync(join(notes, '.vertex-project'), 'p\n');
		const s5 = { header: { id: 'sess-5', cwd: notes }, cwd: notes };
		agents.set('sess-5', { status: 'idle', session: s5 });
		const there = join(macHome, 'Vertex', 'thread');
		const out = await call('POST', { sessionId: 'sess-5', to: { deviceId: 'mac-mini', root: there } });
		assert.equal(out.status, 200, JSON.stringify(out.body));
		assert.equal(out.body.moved.to.path, there);
		assert.equal((await envs().placeOf('sess-5')).path, there);
		assert.equal((await envs().runtimeForSession('sess-5', s5.header)).runner.root, there);
		writeFileSync(join(there, 'from-mac.md'), 'mac\n');
		const back = await call('POST', { sessionId: 'sess-5', to: 'cloud' });
		assert.equal(back.status, 200, JSON.stringify(back.body));
		assert.match(back.body.moved.to.path, new RegExp(`^${serverHome}/moved/thread-`));
		assert.equal(readFileSync(join(back.body.moved.to.path, 'from-mac.md'), 'utf8'), 'mac\n');
		assert.equal((await envs().placeOf('sess-5')).kind, 'cloud');
	});

	await test('a session working in the whole Mac home folder is refused at once, saying why', async () => {
		const s6 = { header: { id: 'sess-6', cwd: serverHome }, cwd: serverHome };
		agents.set('sess-6', { status: 'idle', session: s6 });
		const refused = await call('POST', { sessionId: 'sess-6', to: { deviceId: 'mac-mini', root: join(macHome, 'h') } });
		assert.equal(refused.status, 400); assert.match(refused.body.error, /whole home folder of the harness server/);
		assert.equal(envs().moveState('sess-6').state, 'failed');
	});
} finally {
	for (const [k, v] of Object.entries(env0)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
}
console.log(`${n} passed`);
