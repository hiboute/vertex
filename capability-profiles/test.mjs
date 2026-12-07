import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, createStore, validateProfile, effectiveBinding, denialFor, HANDIN_TOOLS, SANDBOX_TOOLS, SAFE_TOOLS } from './index.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-capabilities-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const routes = new Map(), events = new Map(), guards = [], registry = new Map(), agents = new Map(), effects = [];
  for (const name of ['mcp__mail__read', 'mcp__mail__send', 'mcp__files__read', 'bash', 'run_code', 'ask_user_question']) registry.set(name, { name, description: name, parameters: { type: 'object' }, execute: async () => name });
  const ctx = {
    connection: { fetch: { register: (r) => routes.set(r.path, r) } },
    tools: {
      guard: (fn) => guards.push(fn), register: (def) => registry.set(def.name, def),
      // dsh 0.2.3-alpha.2 and later: getAll() lists definitions (the lean test below keeps schemas()).
      getAll: (agent) => [...registry.values()].filter((d) => !agent?.hidden?.has(d.name)),
    },
    ...withSessionQuery({
      resolveAgent: async (id) => agents.has(id) ? { agent: agents.get(id) } : { error: 'missing' },
      inspect: async (id) => ({ events: agents.get(id).events }),
      list: async () => ({ items: [...agents].map(([id]) => ({ id, title: id })) }),
    }),
    on: (name, fn) => events.set(name, fn),
    effect: (fn) => effects.push(fn()),
    provide: (name, value) => { ctx[name] = value; },
  };
  apply(ctx, { storePath: join(dir, 'policies', 'state.json'), leanTools: false });
  t.after(() => effects.forEach((fn) => fn?.()));
  async function agent(id, parentSession) {
    const item = { session: { id, header: { id, parentSession } }, status: 'idle', events: [], hidden: new Set(), ctx: { tools: { restrict({ deny }) { deny.forEach((n) => item.hidden.add(n)); return () => deny.forEach((n) => item.hidden.delete(n)); } } } };
    agents.set(id, item);
    await events.get('agent/created')({ agent: item });
    return item;
  }
  const call = async (body) => {
    const response = await routes.get('/api/capability-profiles/act').fetch(new Request('http://localhost/api/capability-profiles/act', { method: 'POST', body: JSON.stringify(body) }));
    return { status: response.status, ...await response.json() };
  };
  const create = async (override = {}) => (await call({ action: 'profile.save', profile: { name: 'Research', tools: ['mcp__mail__read'], lazyTools: true, ...override } })).profile;
  const dispatch = async (item, name) => {
    const denied = guards.map((g) => g({ agent: item, name })).find(Boolean);
    return denied ? { denied } : { value: await registry.get(name)?.execute({}, { agent: item }) };
  };
  return { ctx, dir, events, agents, registry, routes, agent, call, create, dispatch };
}

test('limited profiles reject shell and execution tools instead of trusting descriptions', () => {
  assert.throws(() => validateProfile({ name: 'bad', tools: ['bash'] }), /exact MCP/);
  assert.throws(() => validateProfile({ name: 'bad', tools: ['run_code'] }), /exact MCP/);
  assert.throws(() => validateProfile({ name: 'bad', lazyTools: 'yes' }), /boolean/);
  const profile = validateProfile({ name: 'read', tools: ['mcp__mail__read'] });
  assert.equal(denialFor({ policy: profile }, 'mcp__mail__read'), undefined);
  assert.match(denialFor({ policy: profile }, 'mcp__mail__read_extra'), /does not permit/);
});

test('corrupt policy state fails closed rather than resetting permissions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-bad-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'state.json'), '{broken');
  assert.throws(() => createStore(join(dir, 'state.json')));
});

test('binding grants exact operations and denies shell, files and delegation', async (t) => {
  const f = fixture(t), a = await f.agent('a');
  const p = await f.create();
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'a', profileId: p.id })).status, 200);
  assert.equal((await f.dispatch(a, 'mcp__mail__read')).value, 'mcp__mail__read');
  for (const name of ['mcp__mail__send', 'mcp__files__read', 'bash', 'run_code', 'read_file', 'spawn_agent', 'plugin_manager']) assert.match((await f.dispatch(a, name)).denied, /does not permit/);
  assert.equal((await f.dispatch(a, 'ask_user_question')).denied, undefined);
});

test('new connector registration never expands an existing exact grant', async (t) => {
  const f = fixture(t), a = await f.agent('a'), p = await f.create();
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  f.registry.set('mcp__mail__admin', { name: 'mcp__mail__admin', execute: async () => 'unsafe' });
  assert.match((await f.dispatch(a, 'mcp__mail__admin')).denied, /does not permit/);
});

test('discovery reduces catalog and expands only permitted tools with stable names', async (t) => {
  const f = fixture(t), a = await f.agent('a'), p = await f.create();
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  assert.equal(f.ctx.tools.getAll(a).filter((x) => x.name.startsWith('mcp__')).length, 0);
  const found = f.ctx.vertexCapabilities.discover(a, { query: 'mail' });
  assert.deepEqual(found.tools.map((x) => x.name), ['mcp__mail__read']);
  assert.deepEqual(f.ctx.tools.getAll(a).filter((x) => x.name.startsWith('mcp__')).map((x) => x.name), ['mcp__mail__read']);
  assert.equal((await f.dispatch(a, 'mcp__mail__read')).value, 'mcp__mail__read');
  assert.equal(f.ctx.vertexCapabilities.discover(a, { query: 'send' }).tools.length, 0);
});

test('profile updates and deletion do not mutate bound snapshots', async (t) => {
  const f = fixture(t), a = await f.agent('a'), p = await f.create();
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  const update = await f.call({ action: 'profile.save', id: p.id, revision: 1, profile: { ...p, tools: ['mcp__mail__send'] } });
  assert.equal(update.profile.revision, 2);
  assert.equal((await f.call({ action: 'profile.delete', id: p.id, revision: 1 })).status, 409);
  assert.equal((await f.call({ action: 'profile.delete', id: p.id, revision: 2 })).status, 200);
  assert.equal((await f.dispatch(a, 'mcp__mail__read')).denied, undefined);
  assert.match((await f.dispatch(a, 'mcp__mail__send')).denied, /does not permit/);
});

test('children inherit permissions and cannot rebind to a broader profile', async (t) => {
  const f = fixture(t), a = await f.agent('a'), p = await f.create();
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  const b = await f.agent('b', 'a'), c = await f.agent('c', 'b');
  assert.match((await f.dispatch(c, 'bash')).denied, /does not permit/);
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'b', profileId: null })).status, 409);
  f.ctx.vertexCapabilities.discover(b, { query: 'mail' });
  assert.equal(a.hidden.has('mcp__mail__read'), true);
  assert.equal(b.hidden.has('mcp__mail__read'), false);
  assert.match((await f.dispatch(c, 'mcp__mail__send')).denied, /does not permit/);
});

test('started and running sessions reject binding even without an old policy', async (t) => {
  const f = fixture(t), a = await f.agent('a'), p = await f.create();
  a.status = 'running';
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'a', profileId: p.id })).status, 409);
  a.status = 'idle'; a.events = [{ type: 'turn/start' }];
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'a', profileId: p.id })).status, 409);
});

test('first step locks policy durably and includes accurate model guidance', async (t) => {
  const f = fixture(t), a = await f.agent('a'), p = await f.create();
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  const result = await f.events.get('agent/pre-step')({ agent: a }, async () => ({ messages: [] }));
  assert.match(result.messages[0].content[0].text, /capabilities_discover/);
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'a', profileId: null })).status, 409);
  const file = join(f.dir, 'policies', 'state.json');
  assert.equal(JSON.parse(readFileSync(file)).sessions.a.locked, true);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const restored = createStore(file);
  assert.match(denialFor(effectiveBinding(restored.get(), 'a'), 'bash'), /does not permit/);
});

test('normal sessions retain existing permissions; unrestricted lazy profiles only reduce catalog', async (t) => {
  const f = fixture(t), a = await f.agent('a');
  assert.equal((await f.dispatch(a, 'bash')).value, 'bash');
  const p = await f.create({ mode: 'unrestricted' });
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  assert.equal((await f.dispatch(a, 'bash')).value, 'bash');
  assert.equal(f.ctx.vertexCapabilities.discover(a, { query: 'mail' }).tools.length, 2);
});

test('malformed input, nonexistent sessions and optimistic revisions fail cleanly', async (t) => {
  const f = fixture(t), p = await f.create();
  assert.equal((await f.call({ action: 'session.bind', sessionId: '__proto__', profileId: p.id })).status, 400);
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'missing', profileId: p.id })).status, 404);
  assert.equal((await f.call({ action: 'profile.save', id: p.id, revision: 7, profile: p })).status, 409);
  assert.equal((await f.call({ action: 'unknown' })).status, 400);
  const bad = await f.routes.get('/api/capability-profiles/act').fetch(new Request('http://localhost/', { method: 'POST', body: '{' }));
  assert.equal(bad.status, 400);
});

test('lean tool list: tools a session cannot use stay out of its requests and come back when it can', async () => {
  const { applyLean, hiddenTools } = await import('./lean.js');
  const all = ['bash', 'read', 'remote_exec', 'remote_files', 'remote_job', 'capabilities_discover'];
  assert.deepEqual(hiddenTools(all, {}), ['capabilities_discover'], 'an unknown environment keeps the remote tools');
  assert.deepEqual(hiddenTools(all, { ssh: false }), ['capabilities_discover', 'remote_exec', 'remote_files', 'remote_job']);
  assert.deepEqual(hiddenTools([...all, 'mcp__mail__read'], { ssh: true }), []);
  assert.deepEqual(hiddenTools(['bash'], { ssh: false }), [], 'a name the host does not have is never masked');

  const events = new Map(), registry = new Set(all), kinds = new Map([['plain', 'local'], ['remote', 'ssh'], ['mac', 'device']]);
  const ctx = { tools: { schemas: () => [...registry].map((name) => ({ name })) }, on: (name, fn) => events.set(name, fn), effect: () => {} };
  applyLean(ctx, { enabled: true, runtimeFor: async (id) => { if (id === 'broken') throw new Error('store down'); return { runner: { kind: kinds.get(id) } }; } });
  const agent = (id) => { const item = { session: { id, header: { id } }, masks: new Set(), ctx: { tools: { restrict({ deny }) { for (const name of deny) if (!registry.has(name)) throw new Error('unknown'); const mine = new Set(deny); item.masks.add(mine); return () => item.masks.delete(mine); } } }, sees: () => [...registry].filter((name) => ![...item.masks].some((mask) => mask.has(name))) }; return item; };
  const plain = agent('plain'), remote = agent('remote'), broken = agent('broken'), mac = agent('mac');
  for (const item of [plain, remote, broken, mac]) await events.get('agent/created')({ agent: item });
  assert.deepEqual(mac.sees(), ['bash', 'read', 'remote_exec', 'remote_files', 'remote_job'], 'a Mac environment keeps the remote tools');
  assert.deepEqual(plain.sees(), ['bash', 'read']);
  assert.deepEqual(remote.sees(), ['bash', 'read', 'remote_exec', 'remote_files', 'remote_job']);
  assert.ok(broken.sees().includes('remote_exec'), 'unknown keeps them');
  kinds.set('plain', 'ssh'); registry.add('mcp__mail__read');
  assert.equal(await events.get('agent/pre-step')({ agent: plain }, async () => 'next'), 'next');
  assert.equal(plain.sees().length, registry.size, 'an SSH environment and a connector bring the tools back');
  assert.equal(plain.masks.size, 0);
  events.get('agent/disposed')({ agent: remote });
  assert.equal(remote.masks.size, 0);
  assert.equal(applyLean({ tools: { schemas: () => [] } }, { enabled: false }), null);
});

test('a moved session keeps the tool list it started with', async () => {
  const { remoteFact } = await import('./lean.js');
  assert.equal(remoteFact({ runner: { kind: 'device' } }), true, 'a Mac session has the remote tools');
  assert.equal(remoteFact({ runner: { kind: 'server' } }), false);
  assert.equal(remoteFact({ runner: { kind: 'device' }, startedOn: 'cloud' }), false, 'moved from the cloud to a Mac: still without them');
  assert.equal(remoteFact({ runner: { kind: 'server' }, startedOn: 'device' }), true, 'moved from a Mac to the cloud: still with them');
});

test('the Lean preset is the Standard preset of the installed dsh without six rows', async () => {
  const { buildLean, readStandard, findDsh, checkLean, versionFile, DROPPED } = await import('../lean-preset/build.mjs');
  const dsh = findDsh(), standard = readStandard(dsh), lean = buildLean(standard, dsh.version);
  // The committed file for this dsh is what the image build installs (build.mjs --install).
  assert.equal(checkLean(dsh).problem, undefined, 'run: node lean-preset/build.mjs --write');
  assert.equal(readFileSync(versionFile(dsh.version), 'utf8'), lean);
  const ids = (text) => [...text.matchAll(/^\s*- id: (\S+)$/gm)].map((match) => match[1]);
  assert.deepEqual(ids(standard).filter((id) => !Object.hasOwn(DROPPED, id) && id !== 'preset-standard'), ids(lean).filter((id) => id !== 'preset-lean'));
  assert.match(lean, /id: lean\n\s+name: Lean mode\n/);
  assert.match(lean, new RegExp(`from @deepseek-ai/dsh ${dsh.version.replaceAll('.', '\\.')}:`));
  assert.doesNotMatch(lean, /workflowEngine|tool-schedule|tool-goal|subagent_fork/);
  assert.throws(() => buildLean(standard.replace('- id: tool-schedule', '- id: tool-renamed'), dsh.version), /no longer has: tool-schedule/);
});

test('every committed Lean preset names its dsh release and leaves out the six rows', async () => {
  const { DROPPED } = await import('../lean-preset/build.mjs');
  const dir = new URL('../lean-preset/versions/', import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith('.patch.yml'));
  assert.ok(files.length >= 1);
  for (const name of files) {
    const text = readFileSync(new URL(name, dir), 'utf8'), version = name.slice(0, -'.patch.yml'.length);
    assert.ok(text.includes(`from @deepseek-ai/dsh ${version}: do not edit.`), name);
    assert.match(text, /- id: preset-lean\n/, name);
    for (const id of Object.keys(DROPPED)) assert.ok(!text.includes(`- id: ${id}\n`), `${name}: ${id}`);
  }
});

test('a limited profile may list the hand-in tool, which stays visible and callable; other plain tools are still refused', async (t) => {
  assert.deepEqual(HANDIN_TOOLS, ['foundry_submit']); assert.ok(Object.isFrozen(HANDIN_TOOLS));
  const profile = validateProfile({ name: 'hand-in', tools: ['foundry_submit'] });
  assert.ok(profile.tools.includes('foundry_submit'));
  assert.equal(denialFor({ policy: profile }, 'foundry_submit'), undefined);
  assert.match(denialFor({ policy: profile }, 'bash'), /does not permit/);
  assert.throws(() => validateProfile({ name: 'bad', tools: ['some_plain_tool'] }), /exact MCP tool names, hand-in tools \(foundry_submit\)/);
  // Bound to a session: not masked, not left for discovery, and allowed when called.
  const f = fixture(t), a = await f.agent('a');
  f.registry.set('foundry_submit', { name: 'foundry_submit', description: 'hand in', parameters: { type: 'object' }, execute: async () => 'submitted' });
  const p = await f.create({ tools: ['foundry_submit'], lazyTools: true });
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  assert.ok(f.ctx.tools.getAll(a).some((s) => s.name === 'foundry_submit'));
  assert.equal((await f.dispatch(a, 'foundry_submit')).value, 'submitted');
  assert.match((await f.dispatch(a, 'bash')).denied, /does not permit/);
});

test('a limited profile without conversation tools allows only what it lists; one saved before the field reads as before', () => {
  const quiet = validateProfile({ name: 'Foundry reader', tools: ['foundry_submit'], conversationTools: false });
  assert.deepEqual(quiet.tools, ['foundry_submit']);
  assert.equal(quiet.conversationTools, false);
  for (const name of SAFE_TOOLS) assert.match(denialFor({ policy: quiet }, name), /does not permit/);
  assert.equal(denialFor({ policy: quiet }, 'foundry_submit'), undefined);
  // The default keeps the conversation tools, and the stored shape does not change.
  const before = validateProfile({ name: 'old', tools: ['foundry_submit'] });
  assert.deepEqual(before, { name: 'old', mode: 'limited', tools: [...SAFE_TOOLS, 'foundry_submit'].sort(), lazyTools: true });
  assert.deepEqual(validateProfile({ name: 'old', tools: ['foundry_submit'], conversationTools: true }), before);
  assert.throws(() => validateProfile({ name: 'bad', tools: ['create_goal'], conversationTools: false }), /cannot list one/);
  assert.throws(() => validateProfile({ name: 'bad', mode: 'unrestricted', conversationTools: false }), /Only a limited profile/);
  assert.throws(() => validateProfile({ name: 'bad', conversationTools: 'no' }), /boolean/);
});

test('a session under a profile without conversation tools cannot set a goal, ask a question or be asked to approve a call', async (t) => {
  const f = fixture(t), a = await f.agent('a');
  for (const name of ['create_goal', 'foundry_submit', 'capabilities_discover']) f.registry.set(name, { name, description: name, parameters: { type: 'object' }, execute: async () => name });
  const saved = await f.call({ action: 'profile.save', profile: { name: 'Foundry reader', mode: 'limited', tools: ['foundry_submit'], lazyTools: true, conversationTools: false } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.profile.tools, ['foundry_submit']);
  assert.equal((await f.call({ action: 'session.bind', sessionId: 'a', profileId: saved.profile.id })).status, 200);
  // Refused when called, whatever runs before the guard.
  for (const name of ['create_goal', 'ask_user_question', 'capabilities_discover', 'bash']) assert.match((await f.dispatch(a, name)).denied, /does not permit/);
  assert.equal((await f.dispatch(a, 'foundry_submit')).value, 'foundry_submit');
  // Refused before any listener of dsh can turn the call into an approval asked of a person.
  const pre = f.events.get('tools/pre-execute');
  let asked = 0;
  const ask = async () => { asked += 1; return { kind: 'ask' }; };
  for (const name of ['ask_user_question', 'create_goal', 'bash']) {
    const decision = await pre({ agent: a, name }, ask);
    assert.equal(decision.kind, 'deny');
    assert.match(decision.reason, /does not permit/);
  }
  assert.equal(asked, 0);
  assert.deepEqual(await pre({ agent: a, name: 'foundry_submit' }, ask), { kind: 'ask' }, 'an allowed call goes on as before');
  // Out of the list the model reads too.
  const seen = f.ctx.tools.getAll(a).map((s) => s.name);
  for (const name of ['ask_user_question', 'create_goal', 'capabilities_discover']) assert.ok(!seen.includes(name), name);
  assert.ok(seen.includes('foundry_submit'));
  // Discovery adds nothing, and the note of the first step does not offer it.
  assert.equal(f.ctx.vertexCapabilities.discover(a, { query: '' }).tools.length, 0);
  const note = (await f.events.get('agent/pre-step')({ agent: a }, async () => ({ messages: [] }))).messages[0].content[0].text;
  assert.match(note, /no conversation tool, no goal, no question to a person/);
  assert.doesNotMatch(note, /capabilities_discover|safe conversation tools/);
  // A session with no profile is not touched by the early refusal.
  const b = await f.agent('b');
  assert.deepEqual(await pre({ agent: b, name: 'ask_user_question' }, ask), { kind: 'ask' });
});

test('a profile stored before conversationTools existed still allows the conversation tools after a restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-old-policy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = { id: 'p1', revision: 3, name: 'Foundry reader', mode: 'limited', tools: [...SAFE_TOOLS, 'foundry_submit'].sort(), lazyTools: true, updatedAt: '2026-11-01T00:00:00.000Z' };
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ version: 1, profiles: [old], sessions: { s: { profileId: 'p1', policy: old, discovered: [], locked: true } }, lineage: {} }));
  const store = createStore(join(dir, 'state.json'));
  assert.deepEqual(store.get().profiles[0], old);
  assert.equal(denialFor(effectiveBinding(store.get(), 's'), 'ask_user_question'), undefined);
});

test('the profile of a Foundry Build may list the three sandbox tools beside the hand-in; the profile of a reader does not get them', async (t) => {
  assert.deepEqual(SANDBOX_TOOLS, ['foundry_sandbox_exec', 'foundry_sandbox_read', 'foundry_sandbox_write']); assert.ok(Object.isFrozen(SANDBOX_TOOLS));
  const builder = validateProfile({ name: 'Foundry builder', tools: ['foundry_submit', ...SANDBOX_TOOLS], conversationTools: false });
  assert.deepEqual(builder.tools, ['foundry_sandbox_exec', 'foundry_sandbox_read', 'foundry_sandbox_write', 'foundry_submit']);
  for (const name of SANDBOX_TOOLS) assert.equal(denialFor({ policy: builder }, name), undefined);
  // Still no shell, no file and no network of this machine.
  for (const name of ['bash', 'read', 'write', 'web_fetch']) assert.match(denialFor({ policy: builder }, name), /does not permit/);
  const reader = validateProfile({ name: 'Foundry reader', tools: ['foundry_submit'], conversationTools: false });
  for (const name of SANDBOX_TOOLS) assert.match(denialFor({ policy: reader }, name), /does not permit/);
  assert.throws(() => validateProfile({ name: 'bad', tools: ['foundry_exec'] }), /the sandbox tools of a Foundry Build \(foundry_sandbox_exec, foundry_sandbox_read, foundry_sandbox_write\)/);
  // Bound to a session: the note says where those tools act.
  const f = fixture(t), a = await f.agent('a');
  f.registry.set('foundry_sandbox_exec', { name: 'foundry_sandbox_exec', description: 'run', parameters: { type: 'object' }, execute: async () => 'ran' });
  const p = await f.create({ tools: ['foundry_submit', 'foundry_sandbox_exec'], lazyTools: true, conversationTools: false });
  await f.ctx.vertexCapabilities.bindSession('a', p.id);
  assert.equal((await f.dispatch(a, 'foundry_sandbox_exec')).value, 'ran');
  assert.match((await f.dispatch(a, 'bash')).denied, /does not permit/);
});
