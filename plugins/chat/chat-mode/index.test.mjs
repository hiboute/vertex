/**
 * Tests of the chat-mode Host half: `node --test chat-mode/index.test.mjs`.
 *
 * Drives apply() through a stub Cordis context: the Chats space route, and the
 * guard that keeps a chat to web search whatever registers later.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, chatDenied, chatsFolder, KEEP, PRESET, REFUSED, TITLE } from './index.js';

function stubContext({ registry, presets = {}, tools = [] } = {}) {
	const routes = [];
	const handlers = {};
	const effects = [];
	const state = { tools: [...tools], guards: [], services: {} };
	const ctx = {
		connection: { fetch: { register: (route) => routes.push(route) } },
		tools: { schemas: () => state.tools.map((name) => ({ name })), guard: (fn) => state.guards.push(fn) },
		get: (name) => {
			if (name === 'workspaceRegistry') return registry;
			if (name === 'sessionProjections') return { stateOf: (session, key) => (key === 'agentPreset' ? presets[session.id] : undefined) };
			return undefined;
		},
		on: (event, fn, options) => { (handlers[event] ??= []).push({ fn, options }); },
		effect: (fn) => effects.push(fn),
		provide: (name, value) => { state.services[name] = value; },
	};
	return { ctx, routes, handlers, effects, state };
}

function stubAgent(id) {
	const masks = [];
	return {
		masks,
		session: { id },
		ctx: { tools: { restrict: ({ deny }) => { const mask = { deny, lifted: false }; masks.push(mask); return () => { mask.lifted = true; }; } } },
	};
}

test('chatDenied keeps only the web tools, once each, sorted', () => {
	assert.deepEqual(chatDenied(['shell', 'web_search', 'read_file', 'shell', 'web_fetch', 42]), ['read_file', 'shell']);
	assert.deepEqual(chatDenied([...KEEP]), []);
});

test('chatsFolder: CHAT_MODE_DIR, else $HOME/chats', () => {
	assert.equal(chatsFolder({ CHAT_MODE_DIR: '/data/chats', HOME: '/h' }), '/data/chats');
	assert.equal(chatsFolder({ HOME: '/h' }), join('/h', 'chats'));
});

test('POST /api/chat-mode/space makes the folder and registers the Chats workspace', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'chat-mode-'));
	try {
		const folder = join(dir, 'chats');
		const calls = [];
		const { ctx, routes } = stubContext({ registry: { create: async (path, title) => { calls.push([path, title]); return { id: 'ws1', path }; } } });
		apply(ctx, { folder });
		assert.equal(routes.length, 1);
		assert.equal(routes[0].path, '/api/chat-mode/space');
		assert.deepEqual(routes[0].methods, ['GET', 'POST']);
		const named = await routes[0].fetch(new Request('http://x/api/chat-mode/space'));
		assert.deepEqual(await named.json(), { path: folder });
		assert.equal(calls.length, 0, 'a GET makes nothing');
		await assert.rejects(stat(folder));
		const res = await routes[0].fetch(new Request('http://x/api/chat-mode/space', { method: 'POST' }));
		assert.equal(res.status, 200);
		assert.deepEqual(await res.json(), { workspaceId: 'ws1', path: folder });
		assert.deepEqual(calls, [[folder, TITLE]]);
		assert.ok((await stat(folder)).isDirectory());
	} finally { await rm(dir, { recursive: true, force: true }); }
});

test('the space route says so when there are no workspaces, or when it fails', async () => {
	const none = stubContext();
	apply(none.ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	assert.equal((await none.routes[0].fetch(new Request('http://x', { method: 'POST' }))).status, 503);

	const dir = await mkdtemp(join(tmpdir(), 'chat-mode-'));
	const warn = console.warn; console.warn = () => {};
	try {
		const broken = stubContext({ registry: { create: async () => { throw new Error('disk full'); } } });
		apply(broken.ctx, { folder: join(dir, 'chats') });
		const res = await broken.routes[0].fetch(new Request('http://x', { method: 'POST' }));
		assert.equal(res.status, 500);
		assert.doesNotMatch((await res.json()).error, /disk full/);
	} finally { console.warn = warn; await rm(dir, { recursive: true, force: true }); }
});

test('a chat agent loses every global tool but web search, and a tool added later too', async () => {
	const { ctx, handlers, state } = stubContext({ presets: { s1: PRESET }, tools: ['shell', 'web_search', 'web_fetch'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const agent = stubAgent('s1');
	handlers['agent/created'][0].fn({ agent });
	assert.deepEqual(agent.masks.map((m) => m.deny), [['shell']]);

	const step = handlers['agent/pre-step'][0];
	assert.equal(step.options?.prepend, true);
	let ran = 0;
	await step.fn({ agent }, async () => { ran++; });
	assert.equal(agent.masks.length, 1, 'same tools: the mask stays as it is');

	state.tools.push('ssh_exec');
	await step.fn({ agent }, async () => { ran++; });
	assert.equal(ran, 2);
	assert.equal(agent.masks[0].lifted, true);
	assert.deepEqual(agent.masks[1].deny, ['shell', 'ssh_exec']);

	handlers['agent/disposed'][0].fn({ agent });
	assert.equal(agent.masks[1].lifted, true);
});

test('a session in another preset keeps its tools', async () => {
	const { ctx, handlers } = stubContext({ presets: { s2: 'standard' }, tools: ['shell', 'web_search'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const agent = stubAgent('s2');
	handlers['agent/created'][0].fn({ agent });
	await handlers['agent/pre-step'][0].fn({ agent }, async () => {});
	assert.equal(agent.masks.length, 0);
});

test('a guard that cannot read the tools refuses the step', async () => {
	const { ctx, handlers } = stubContext({ presets: { s3: PRESET } });
	ctx.tools.schemas = () => { throw new Error('tools gone'); };
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	let ran = false;
	await assert.rejects(handlers['agent/pre-step'][0].fn({ agent: stubAgent('s3') }, async () => { ran = true; }), /tools gone/);
	assert.equal(ran, false);
});

test('the effect cleanup lifts every mask', () => {
	const { ctx, handlers, effects } = stubContext({ presets: { a: PRESET, b: PRESET }, tools: ['shell'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const a = stubAgent('a'), b = stubAgent('b');
	handlers['agent/created'][0].fn({ agent: a });
	handlers['agent/created'][0].fn({ agent: b });
	effects[0]()();
	assert.ok(a.masks[0].lifted && b.masks[0].lifted);
});

test('a global tool added between steps is masked at once, not at the next step', () => {
	const { ctx, handlers, state } = stubContext({ presets: { s4: PRESET }, tools: ['shell', 'web_search'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const agent = stubAgent('s4');
	handlers['agent/created'][0].fn({ agent });
	state.tools.push('mcp__LGC__ssh_exec');
	handlers['tools/change'][0].fn();
	assert.deepEqual(agent.masks.at(-1).deny, ['mcp__LGC__ssh_exec', 'shell']);
});

test('a blank session switched to the chat preset is masked when the preset is selected', () => {
	const presets = { s5: 'standard' };
	const { ctx, handlers } = stubContext({ presets, tools: ['shell', 'web_fetch'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const agent = stubAgent('s5');
	handlers['agent/created'][0].fn({ agent });
	assert.equal(agent.masks.length, 0);
	presets.s5 = PRESET;
	handlers['agent-preset/selected'][0].fn('s5', PRESET);
	assert.deepEqual(agent.masks[0].deny, ['shell']);
});

test('the running preset counts even when the session log says otherwise', () => {
	const { ctx, handlers } = stubContext({ presets: { s6: 'standard' }, tools: ['shell'] });
	const get = ctx.get;
	ctx.get = (name) => (name === 'agentPresets' ? { composedPreset: () => PRESET } : get(name));
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const agent = stubAgent('s6');
	handlers['agent/created'][0].fn({ agent });
	assert.deepEqual(agent.masks[0].deny, ['shell']);
});

test('the call guard refuses a global tool to a chat, and lets the rest through', () => {
	const { ctx, state } = stubContext({ presets: { c: PRESET, k: 'standard' }, tools: ['shell', 'web_search', 'project_memory'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const [check] = state.guards;
	const chat = stubAgent('c'), code = stubAgent('k');
	assert.equal(check({ name: 'shell', agent: chat }), REFUSED);
	state.tools.push('late_tool');
	assert.equal(check({ name: 'late_tool', agent: chat }), REFUSED, 'registered after the mask');
	assert.equal(check({ name: 'web_search', agent: chat }), undefined);
	assert.equal(check({ name: 'project_memory', agent: chat }), undefined);
	assert.equal(check({ name: 'preset_local_tool', agent: chat }), undefined, 'a tool of the preset itself');
	assert.equal(check({ name: 'shell', agent: code }), undefined);
	assert.equal(check({ name: 'shell' }), undefined, 'no agent: not a chat');
});

test('a mask that emits tools/change when set or lifted does not loop', () => {
	const { ctx, handlers, state } = stubContext({ presets: { r: PRESET }, tools: ['shell'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	let emits = 0;
	const fire = () => { if (++emits > 50) throw new Error('loop'); for (const h of handlers['tools/change']) h.fn(); };
	const agent = { session: { id: 'r' }, masks: [], ctx: { tools: { restrict: ({ deny }) => { const mask = { deny, lifted: false }; agent.masks.push(mask); fire(); return () => { mask.lifted = true; fire(); }; } } } };
	handlers['agent/created'][0].fn({ agent });
	state.tools.push('late');
	fire();
	assert.ok(emits < 10, `emitted ${emits} times`);
	assert.deepEqual(agent.masks.filter((m) => !m.lifted).map((m) => m.deny), [['late', 'shell']]);
});

test('vertexChatTools.allow keeps a bundle\'s tools in a chat, at once, and the undo masks them again', () => {
	const steel = 'mcp__Steel-Browser__browser_navigate';
	const { ctx, handlers, state } = stubContext({ presets: { st: PRESET }, tools: ['shell', 'web_search', steel, 'mcp__Ops__cf_request'] });
	apply(ctx, { folder: join(tmpdir(), 'chat-mode-unused') });
	const agent = stubAgent('st');
	handlers['agent/created'][0].fn({ agent });
	assert.deepEqual(agent.masks.at(-1).deny, ['mcp__Ops__cf_request', steel, 'shell']);
	const [check] = state.guards;
	assert.equal(check({ name: steel, agent }), REFUSED);

	const service = state.services.vertexChatTools;
	assert.throws(() => service.allow('steel'), TypeError);
	const undo = service.allow((name) => /^mcp__[^_]*steel[^_]*__browser_/i.test(name));
	const live = agent.masks.filter((m) => !m.lifted);
	assert.deepEqual(live.map((m) => m.deny), [['mcp__Ops__cf_request', 'shell']], 'the mask follows the allow without waiting for a step');
	assert.equal(check({ name: steel, agent }), undefined);
	assert.equal(check({ name: 'mcp__Ops__cf_request', agent }), REFUSED);
	assert.equal(service.kept(steel), true);
	assert.equal(service.kept('shell'), false);

	service.allow(() => { throw new Error('broken'); });
	assert.equal(check({ name: 'shell', agent }), REFUSED, 'a broken test keeps nothing');

	undo();
	assert.deepEqual(agent.masks.filter((m) => !m.lifted).map((m) => m.deny), [['mcp__Ops__cf_request', steel, 'shell']]);
	assert.equal(check({ name: steel, agent }), REFUSED);
	undo();
});

test('a chat keeps the tools of every artifact kind, so Ask and comments can edit them', async () => {
	const { KIND_MODULES } = await import('../../../artifacts/kinds/index.js');
	for (const tool of ['artifact', 'doc', ...KIND_MODULES.map((m) => m.TOOL)]) assert.ok(KEEP.has(tool), tool);
});
