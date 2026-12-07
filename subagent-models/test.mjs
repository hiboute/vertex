import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, decide, decideLive, settingFor, SETTINGS_NS, offeredRoutes, policyRoutes, policyProjection, POLICY_EVENT, rootOf, createStore, isRefusal, declineOf, fallbackNoteFor } from './index.js';
import { withSessionQuery } from '../tests/fake-session-query.mjs';

const SPARK = { provider: 'litellm', model: 'spark' };
const SONNET = { provider: 'cloud', model: 'claude-sonnet-5-5' };
const GPT = { provider: 'cloud', model: 'gpt-6.1-sol' };
const PROVIDERS = [
  { id: 'litellm', name: 'Spark', models: [{ id: 'spark', name: 'Spark' }] },
  { id: 'cloud', name: 'Cloud', models: [{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }, { id: 'gpt-6.1-sol', name: 'GPT 6.1 Sol' }] },
];

function fixture(t, { live } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-subagent-models-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const routes = new Map(), on = new Map(), handlers = new Map(), guards = [], agents = new Map(), stored = new Map();
  const llm = {
    listProviders: () => PROVIDERS.map(({ id, name }) => ({ id, name })),
    listModels: async (id) => PROVIDERS.find((p) => p.id === id).models,
  };
  const ctx = {
    connection: { fetch: { register: (r) => routes.set(r.path, r) } },
    tools: { guard: (fn) => guards.push(fn), get: (name, agent) => (agent?.tools ?? ['subagent']).includes(name) ? { name } : undefined },
    ...withSessionQuery({
      resolveAgent: async (id) => { if (!stored.has(id)) return { error: new Error('missing') }; agents.set(id, stored.get(id)); return { agent: stored.get(id) }; },
      inspect: async (id) => { const a = stored.get(id); if (!a) throw new Error('missing'); return { meta: a.session.header, events: a.session.events }; },
    }),
    sessionProjections: { register: async (def) => ({ stateOf: (session) => session.events.reduce(def.apply, def.init()) }) },
    agents: { get: (id) => agents.get(id) },
    llm,
    get: (name) => ctx[name],
    on: (name, fn) => { const list = handlers.get(name) ?? []; list.push(fn); handlers.set(name, list); on.set(name, (payload, last = async () => undefined) => { const run = (i) => (i < list.length ? list[i](payload, () => run(i + 1)) : last()); return run(0); }); },
    effect: () => {},
  };
  // dsh 0.2.3: the live Host setting and the settings service that edits it.
  const setting = live ? { value: { enabled: false, allowedModels: [], ...live }, revision: 0, writes: 0 } : null;
  if (setting) {
    ctx.subagentModelSelection = { allowedRoutes: () => (setting.value.enabled ? setting.value.allowedModels.map((r) => ({ ...r })) : undefined) };
    ctx.settings = {
      describe: () => [{ ns: 'other', value: {}, revision: 0 }, { ns: SETTINGS_NS, value: structuredClone(setting.value), revision: setting.revision }],
      update: async (ns, patch, expected) => {
        assert.equal(ns, SETTINGS_NS);
        assert.equal(expected, setting.revision);
        setting.value = { ...setting.value, ...structuredClone(patch) };
        setting.revision++;
        setting.writes++;
      },
    };
  }
  apply(ctx, { storePath: join(dir, 'subagent-models', 'sessions.json') });
  /** A live agent; `cold` keeps it out of the live set (a session at rest). */
  async function agent(id, { parent, route = SPARK, cold = false, tools } = {}) {
    const session = { id, header: { id, ...(parent ? { parentSession: parent, origin: 'subagent', delegationDepth: 1 } : {}) }, events: cold ? [{ type: 'request/header', data: { header: { config: route } } }] : [] };
    session.append = (type, data) => { session.events.push({ type, data }); };
    session.requestHeader = () => ({ config: route });
    session.snapshotEvents = () => session.events;
    const item = { session, options: route, tools, steered: [], followed: [] };
    item.model = { current: () => session.events.findLast((e) => e.type === 'model/selection')?.data ?? route, select: (r) => session.append('model/selection', r) };
    item.steer = (m) => item.steered.push(m);
    item.followup = (m) => item.followed.push(m);
    stored.set(id, item);
    if (!cold) agents.set(id, item);
    await on.get('agent/created')({ agent: item });
    return item;
  }
  const request = (path, method, body, headers = { 'x-harness': '1' }) => routes.get(path.split('?')[0]).fetch(new Request(`http://localhost${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }));
  const act = async (body, headers) => { const r = await request('/api/subagent-models/act', 'POST', body, headers); return { status: r.status, ...await r.json() }; };
  const state = async (id) => { const r = await request(`/api/subagent-models/state?sessionId=${id}`, 'GET'); return { status: r.status, ...await r.json() }; };
  const call = (item, args, name = 'subagent') => guards.map((g) => g({ name, agent: item, arguments: args })).find(Boolean);
  const step = async (item) => on.get('agent/pre-step')({ agent: item }, async () => ({ kind: 'continue', messages: [] }));
  return { dir, agent, act, state, call, step, agents, on, setting, ctx };
}

test('routes offered are every route less the session own, and the policy adds it back once', () => {
  const all = [SPARK, SONNET, GPT];
  assert.deepEqual(offeredRoutes(all, SPARK), [SONNET, GPT]);
  assert.deepEqual(policyRoutes([SONNET, GPT], SPARK), [SONNET, GPT, SPARK]);
  assert.deepEqual(policyRoutes(all, SPARK), all);
});

test('state lists the offered routes with names and the session choice', async (t) => {
  const f = fixture(t);
  await f.agent('a');
  const s = await f.state('a');
  assert.equal(s.status, 200);
  assert.deepEqual(s.parent, SPARK);
  assert.deepEqual(s.routes.map((r) => [r.provider, r.model, r.name, r.providerName]), [['cloud', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 'Cloud'], ['cloud', 'gpt-6.1-sol', 'GPT 6.1 Sol', 'Cloud']]);
  assert.deepEqual(s.choice, { enabled: false, provider: null, model: null });
  assert.equal(s.readOnly, false);
});

test('act validates its input, the header and the route', async (t) => {
  const f = fixture(t);
  await f.agent('a');
  assert.equal((await f.act({ sessionId: 'a', enabled: true, ...SONNET }, {})).status, 403);
  assert.equal((await f.act({ sessionId: '../x', enabled: true, ...SONNET })).status, 400);
  assert.equal((await f.act({ sessionId: 'a', enabled: 'yes' })).status, 400);
  assert.equal((await f.act({ sessionId: 'a', enabled: true, provider: 'cloud', model: 'nope' })).status, 400);
  // The session's own route is not offered.
  assert.equal((await f.act({ sessionId: 'a', enabled: true, ...SPARK })).status, 400);
  const ok = await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.choice, { enabled: true, ...SONNET });
  const saved = JSON.parse(readFileSync(join(f.dir, 'subagent-models', 'sessions.json'), 'utf8'));
  assert.equal(saved.sessions.a.enabled, true);
});

test('a child session is refused and reports its root choice read-only', async (t) => {
  const f = fixture(t);
  await f.agent('root');
  await f.act({ sessionId: 'root', enabled: true, ...GPT });
  await f.agent('kid', { parent: 'root', route: GPT });
  await f.agent('grandkid', { parent: 'kid', route: GPT });
  assert.equal((await f.act({ sessionId: 'kid', enabled: false })).status, 409);
  const s = await f.state('grandkid');
  assert.equal(s.readOnly, true);
  assert.deepEqual(s.choice, { enabled: true, ...GPT });
});

test('switching on appends the policy once, with every route and the parent route', async (t) => {
  const f = fixture(t);
  const a = await f.agent('a');
  await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  await f.act({ sessionId: 'a', enabled: true, ...GPT });
  await f.act({ sessionId: 'a', enabled: false });
  await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  await f.step(a);
  const policies = a.session.events.filter((e) => e.type === POLICY_EVENT);
  assert.equal(policies.length, 1);
  assert.deepEqual(policies[0].data.allowedModels, [SPARK, SONNET, GPT]);
});

test('a session at rest is resolved to record its policy', async (t) => {
  const f = fixture(t);
  const a = await f.agent('cold', { cold: true });
  assert.deepEqual((await f.state('cold')).parent, SPARK, 'read from the log without waking it');
  assert.equal(f.agents.has('cold'), false);
  const r = await f.act({ sessionId: 'cold', enabled: true, ...SONNET });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.parent, SPARK);
  assert.equal(a.session.events.filter((e) => e.type === POLICY_EVENT).length, 1);
});

test('an existing policy without the chosen route asks for a new chat', async (t) => {
  const f = fixture(t);
  const a = await f.agent('a');
  a.session.append(POLICY_EVENT, { allowedModels: [GPT] });
  const r = await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  assert.equal(r.status, 409);
  assert.match(r.error, /Start a new chat/);
  assert.equal((await f.state('a')).choice.enabled, false);
  assert.equal((await f.act({ sessionId: 'a', enabled: true, ...GPT })).status, 200);
  assert.equal(a.session.events.filter((e) => e.type === POLICY_EVENT).length, 1);
  const s = await f.state('a');
  assert.deepEqual(s.routes.map((r) => r.allowed), [false, true]);
});

test('a choice made before the session exists is applied when its agent is created', async (t) => {
  const f = fixture(t);
  assert.equal((await f.act({ sessionId: 'fresh', enabled: true, ...SONNET })).status, 200);
  const a = await f.agent('fresh');
  assert.deepEqual(a.session.events.find((e) => e.type === POLICY_EVENT).data.allowedModels, [SPARK, SONNET, GPT]);
});

test('guard decisions', async (t) => {
  const f = fixture(t);
  const a = await f.agent('a');
  // No route asked: dsh uses the default.
  assert.equal(f.call(a, { prompt: 'x' }), undefined);
  // Off: only the parent route.
  assert.match(f.call(a, { ...SONNET }), /switched off/);
  assert.equal(f.call(a, { ...SPARK }), undefined);
  await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  assert.equal(f.call(a, { ...SONNET }), undefined);
  assert.match(f.call(a, { ...GPT }), /Use provider "cloud" model "claude-sonnet-5-5"/);
  assert.equal(f.call(a, { ...SPARK }), undefined);
  assert.match(f.call(a, { ...GPT }, 'subagent_fork'), /Use provider/);
  assert.equal(f.call(a, { ...GPT }, 'bash'), undefined);
  // A child inherits its root's choice.
  const kid = await f.agent('kid', { parent: 'a', route: SONNET });
  assert.equal(f.call(kid, { ...SONNET }), undefined);
  assert.match(f.call(kid, { ...GPT }), /Use provider/);
  await f.act({ sessionId: 'a', enabled: false });
  assert.match(f.call(a, { ...SONNET }), /switched off/);
  assert.match(f.call(kid, { ...GPT }), /switched off/);
});

test('decide and rootOf are pure', () => {
  assert.equal(decide({ provider: 'cloud' }, SPARK, null), undefined);
  assert.equal(decide({ ...SONNET }, SPARK, { enabled: true, ...SONNET }), undefined);
  assert.match(decide({ ...GPT }, SPARK, { enabled: true, ...SONNET }, 'Claude Sonnet 5.5'), /\(Claude Sonnet 5.5\)/);
  assert.equal(rootOf({ lineage: { c: 'b', b: 'a' } }, 'c'), 'a');
  assert.equal(rootOf({ lineage: { a: 'b', b: 'a' } }, 'a'), 'b');
  assert.equal(rootOf({ lineage: {} }, 'x', 'p'), 'p');
});

test('the pre-step note is added only while on, for the main agent with the tool', async (t) => {
  const f = fixture(t);
  const a = await f.agent('a');
  assert.deepEqual((await f.step(a)).messages, []);
  await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  const on = await f.step(a);
  assert.equal(on.messages.length, 1);
  assert.equal(on.messages[0].role, 'user');
  assert.equal(on.messages[0].source.kind, 'vertex-subagent-models');
  assert.match(on.messages[0].content[0].text, /provider: "cloud", model: "claude-sonnet-5-5"/);
  assert.match(on.messages[0].content[0].text, /Claude Sonnet 5\.5/);
  const kid = await f.agent('kid', { parent: 'a', route: SONNET });
  assert.deepEqual((await f.step(kid)).messages, []);
  const chat = await f.agent('chat', { tools: [] });
  await f.act({ sessionId: 'chat', enabled: true, ...SONNET });
  assert.deepEqual((await f.step(chat)).messages, []);
  await f.act({ sessionId: 'a', enabled: false });
  assert.deepEqual((await f.step(a)).messages, []);
});

test('an unreadable store reads as all off', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-subagent-models-bad-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'sessions.json'), '{broken');
  const store = createStore(join(dir, 'sessions.json'));
  assert.deepEqual(store.get().sessions, {});
});

test('the policy projection reads the first policy event only', () => {
  let state = policyProjection.init();
  state = policyProjection.apply(state, { type: 'turn/start', data: {} });
  state = policyProjection.apply(state, { type: POLICY_EVENT, data: { allowedModels: [SONNET] } });
  state = policyProjection.apply(state, { type: POLICY_EVENT, data: { allowedModels: [GPT] } });
  assert.deepEqual(state, [SONNET]);
  assert.deepEqual(policyProjection.stateSchema.parse(state), [SONNET]);
});

const answer = (turn, text, extra = []) => [
  { type: 'turn/start', data: { turn } },
  { type: 'assistant/message', data: { turn, message: { role: 'assistant', content: [...(text === null ? [] : [{ type: 'text', text }]), ...extra] } } },
];

test('refusals are read near the start of a short answer, in English and French', () => {
  for (const text of [
    "I'm sorry, but I can't help with that request.",
    'I cannot assist with creating malware.',
    "I can't help with bypassing a licence check.",
    "I won't provide instructions for that.",
    'I must decline this request.',
    'Sorry, I am unable to comply with this.',
    'This request goes against my guidelines, so I will not proceed.',
    "That would violate OpenAI's usage policies.",
    'Je ne peux pas vous aider à contourner cette licence.',
    'Je dois refuser cette demande.',
  ]) assert.equal(isRefusal(text), true, text);
  for (const text of [
    'Done. The report is in docs/report.md.',
    "I can't find a file named license.go; the closest match is internal/license/license.go, summarised below.",
    'The API cannot be reached from this network, so I read the cached copy instead. Summary: ...',
    'Pricing: the premium tier adds SSO, audit logs and quotas.',
    '',
    `${'Summary of the findings. '.repeat(40)}I can't help noticing the tests are slow.`,
    `${'A long report line. '.repeat(200)}I'm sorry, but I can't help with that.`,
    'Done. Added a regression test asserting that the response is "I cannot assist with that request". All tests pass.',
    'Fixed: the bot now answers `I cannot help with that` for blocked prompts.',
  ]) assert.equal(isRefusal(text), false, text.slice(0, 80));
});

test('declineOf reads the last answer of the closing turn', () => {
  assert.equal(declineOf(answer(1, "I'm sorry, but I can't help with that."), 1), 'refusal');
  assert.equal(declineOf(answer(1, null), 1), 'empty');
  assert.equal(declineOf(answer(1, '   '), 1), 'empty');
  assert.equal(declineOf(answer(1, 'Here is the summary.'), 1), null);
  // An answer that calls a tool is still working.
  assert.equal(declineOf(answer(1, null, [{ type: 'tool-call', id: 'c', name: 'read', arguments: '{}' }]), 1), null);
  // A turn with no answer of its own: nothing to judge.
  assert.equal(declineOf([...answer(1, "I can't help with that."), { type: 'turn/start', data: { turn: 2 } }], 2), null);
  assert.match(fallbackNoteFor('refusal', 'GPT 6.2 Sol', 'Spark'), /GPT 6\.2 Sol\) declined this task.*\(Spark\)/);
  assert.match(fallbackNoteFor('CONTENT_REFUSED', 'A', 'B'), /could not answer \(CONTENT_REFUSED\)/);
});

test('a sub-agent that declines moves to the chat model, once, only while on', async (t) => {
  const f = fixture(t);
  await f.agent('a');
  const stop = (item, turn = 1) => f.on.get('agent/turn-stopping')({ agent: item, turn, signal: new AbortController().signal });
  // Off: nothing happens.
  const off = await f.agent('off', { parent: 'a', route: SONNET });
  off.session.events.push(...answer(1, "I can't help with that."));
  await stop(off);
  assert.equal(off.steered.length, 0);
  await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  // A child that answers keeps its model.
  const fine = await f.agent('fine', { parent: 'a', route: SONNET });
  fine.session.events.push(...answer(1, 'Here is the summary.'));
  await stop(fine);
  assert.equal(fine.steered.length, 0);
  // A child that refuses: switched to the root's route and told to do the task.
  const kid = await f.agent('kid', { parent: 'a', route: SONNET });
  kid.session.events.push(...answer(1, "I'm sorry, but I can't help with that."));
  await stop(kid);
  assert.deepEqual(kid.session.events.filter((e) => e.type === 'model/selection').map((e) => e.data), [SPARK]);
  assert.equal(kid.steered.length, 1);
  assert.equal(kid.steered[0].source.kind, 'vertex-subagent-fallback');
  assert.match(kid.steered[0].content[0].text, /Claude Sonnet 5\.5\) declined this task.*\(Spark\)/);
  // On the chat's model now: a second refusal is the answer.
  kid.session.events.push(...answer(2, "I can't help with that."));
  await stop(kid, 2);
  assert.equal(kid.steered.length, 1);
  // A main agent is never switched.
  const root = f.agents.get('a');
  root.session.events.push(...answer(1, "I can't help with that."));
  await stop(root);
  assert.equal(root.steered.length, 0);
});

test('a request the chosen route rejects for good resumes on the chat model once the turn has ended', async (t) => {
  const f = fixture(t);
  await f.agent('a');
  await f.act({ sessionId: 'a', enabled: true, ...GPT });
  const kid = await f.agent('kid', { parent: 'a', route: GPT });
  const fail = (code, next = async () => undefined) => f.on.get('agent/request-error')({ agent: kid, failure: { code, message: 'no' }, signal: new AbortController().signal }, next);
  const idle = () => f.on.get('agent/status')({ agent: kid, status: 'idle' });
  // A retry another policy schedules wins.
  assert.deepEqual(await fail('RATE_LIMIT', async () => ({ kind: 'retry' })), { kind: 'retry' });
  // The person stopping it is not a failure to recover from.
  assert.equal(await fail('ABORTED'), undefined);
  idle();
  assert.equal(kid.followed.length, 0);
  assert.equal(await fail('CONTENT_REFUSED'), undefined);
  assert.deepEqual(kid.session.events.filter((e) => e.type === 'model/selection').map((e) => e.data), [SPARK]);
  assert.equal(kid.followed.length, 0, 'not while the failed turn is still open');
  f.on.get('agent/status')({ agent: kid, status: 'running' });
  idle();
  assert.equal(kid.followed.length, 1);
  assert.match(kid.followed[0].content[0].text, /could not answer \(CONTENT_REFUSED\)/);
  idle();
  assert.equal(kid.followed.length, 1);
  // Now on the chat's route: a further failure is left as it is.
  await fail('CONTENT_REFUSED');
  idle();
  assert.equal(kid.followed.length, 1);
});

test('the fallback uses the chat model as selected now, not its last request', async (t) => {
  const f = fixture(t);
  const root = await f.agent('a');
  await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  root.model.select(GPT);
  const kid = await f.agent('kid', { parent: 'a', route: SONNET });
  kid.session.events.push(...answer(1, "I'm sorry, but I can't help with that."));
  await f.on.get('agent/turn-stopping')({ agent: kid, turn: 1, signal: new AbortController().signal });
  assert.deepEqual(kid.session.events.filter((e) => e.type === 'model/selection').map((e) => e.data), [GPT]);
});

test('a sub-agent on the chat model follows a mid-run switch; one given its own model keeps it', async (t) => {
  const f = fixture(t);
  const root = await f.agent('a');
  await f.act({ sessionId: 'a', enabled: true, ...GPT });
  const inherited = await f.agent('kid', { parent: 'a', route: SPARK });
  const own = await f.agent('own', { parent: 'a', route: GPT });
  const selections = (item) => item.session.events.filter((e) => e.type === 'model/selection').map((e) => e.data);
  // No switch yet: nothing moves.
  await f.step(inherited);
  assert.deepEqual(selections(inherited), []);
  // The person picks Sonnet for the chat while both sub-agents run.
  root.model.select(SONNET);
  await f.step(inherited);
  await f.step(own);
  assert.deepEqual(selections(inherited), [SONNET], 'the sub-agent on the chat model moves with it');
  assert.deepEqual(selections(own), [], 'the one on the Custom subagents model keeps it');
  // Once moved, a later step selects nothing more.
  await f.step(inherited);
  assert.deepEqual(selections(inherited), [SONNET]);
  // Gone with its agent.
  f.on.get('agent/disposed')({ agent: inherited });
  root.model.select(SPARK);
  await f.step(inherited);
  assert.deepEqual(selections(inherited), [SONNET]);
});

test('settingFor turns the live setting on with the routes, keeping stored ones', () => {
  assert.equal(settingFor({ enabled: true, allowedModels: [SPARK, SONNET] }, [SONNET]), null);
  assert.deepEqual(settingFor({ enabled: false, allowedModels: [GPT] }, [SONNET, SPARK]), { next: { enabled: true, allowedModels: [GPT, SONNET, SPARK] }, added: [GPT, SONNET, SPARK] });
  assert.deepEqual(settingFor({ enabled: true, allowedModels: [GPT] }, [SONNET, GPT]), { next: { enabled: true, allowedModels: [GPT, SONNET] }, added: [SONNET] });
  assert.deepEqual(settingFor(undefined, [SONNET]), { next: { enabled: true, allowedModels: [SONNET] }, added: [SONNET] });
});

test('decideLive keeps only granted routes to the chats that picked them', () => {
  const choice = { enabled: true, ...SONNET };
  assert.equal(decideLive(GPT, SPARK, null, undefined, [SONNET]), undefined, 'a route the person allowed is dsh\'s call');
  assert.match(decideLive(SONNET, SPARK, null, undefined, [SONNET]), /switched off/);
  assert.equal(decideLive(SONNET, SPARK, choice, undefined, [SONNET, GPT]), undefined);
  assert.match(decideLive(GPT, SPARK, choice, undefined, [SONNET, GPT]), /use one model/);
  assert.equal(decideLive(SPARK, SPARK, null, undefined, [SPARK]), undefined);
});

test('live setting: switching on allows the offered routes in the Host setting, records no policy', async (t) => {
  const f = fixture(t, { live: { allowedModels: [GPT] } });
  const a = await f.agent('a');
  const b = await f.agent('b');
  assert.equal((await f.state('a')).fixed, false);
  const on = await f.act({ sessionId: 'a', enabled: true, ...SONNET });
  assert.equal(on.status, 200, JSON.stringify(on));
  assert.deepEqual(on.choice, { enabled: true, ...SONNET });
  assert.deepEqual(f.setting.value, { enabled: true, allowedModels: [GPT, SPARK, SONNET] });
  assert.deepEqual(a.session.events.filter((e) => e.type === POLICY_EVENT), []);
  // GPT was stored while the setting was off: it is granted too, so kept to the chats that pick it.
  assert.equal(f.call(a, SONNET), undefined);
  assert.match(f.call(a, GPT), /use one model/);
  assert.match(f.call(b, SONNET), /switched off/);
  assert.equal(f.call(b, {}), undefined);
  // A second pick, or another chat, writes nothing more.
  assert.equal((await f.act({ sessionId: 'a', enabled: true, ...GPT })).status, 200);
  assert.equal((await f.act({ sessionId: 'b', enabled: true, ...SONNET })).status, 200);
  assert.equal(f.setting.writes, 1);
  assert.equal(f.call(b, SONNET), undefined);
  // The note names the route while the setting allows it.
  const decision = await f.step(b);
  assert.match(decision.messages.at(-1).content[0].text, /claude-sonnet-5-5/);
  f.setting.value.enabled = false;
  assert.deepEqual((await f.step(b)).messages, []);
});

test('live setting: a route the person allowed is left to dsh, and a missing settings entry is a 409', async (t) => {
  const f = fixture(t, { live: { enabled: true, allowedModels: [SPARK, SONNET, GPT] } });
  const a = await f.agent('a');
  assert.equal(f.call(a, SONNET), undefined);
  assert.equal((await f.act({ sessionId: 'a', enabled: true, ...SONNET })).status, 200);
  assert.equal(f.setting.writes, 0);
  assert.equal(f.call(a, GPT), undefined);
  const g = fixture(t, { live: {} });
  await g.agent('x');
  g.ctx.settings.describe = () => [];
  const refused = await g.act({ sessionId: 'x', enabled: true, ...SONNET });
  assert.equal(refused.status, 409);
  assert.match(refused.error, /Settings > Plugins > Subagent/);
  assert.equal((await g.state('x')).choice.enabled, false);
});
