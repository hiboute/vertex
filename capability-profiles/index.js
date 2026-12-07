import { applyLean } from './lean.js';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { inspectSession } from '@local/vertex-kit/session-inspect';
import { toolSchemas } from '@local/vertex-kit/tools';

export const inject = ['connection', 'tools', 'sessionController'];
export const SAFE_TOOLS = Object.freeze(['capabilities_discover', 'ask_user_question', 'get_goal', 'update_goal', 'create_goal', 'todo_write']);
// Tools a session uses to hand its result back; a limited profile may list them, unlike other plain tools.
export const HANDIN_TOOLS = Object.freeze(['foundry_submit']);
// The tools of a Foundry Build run that reach its sandbox, an E2B microVM of the gate: never this machine. A
// limited profile may list them too. Foundry gives them only to the profile of its Build runs, and the gate
// answers them only for a session whose run has a sandbox (gate/foundry/tools.mjs).
export const SANDBOX_TOOLS = Object.freeze(['foundry_sandbox_exec', 'foundry_sandbox_read', 'foundry_sandbox_write']);
const FOUNDRY_TOOLS = Object.freeze([...HANDIN_TOOLS, ...SANDBOX_TOOLS]);
const SOURCE = 'vertex-capability-profiles';
const MAX_BODY = 128 * 1024;
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const validId = (id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,150}$/.test(id) && !['constructor', 'prototype', '__proto__'].includes(id);
const own = (obj, key) => Object.hasOwn(obj, key) ? obj[key] : undefined;
const clone = (value) => JSON.parse(JSON.stringify(value));
// One line the gate turns into an audit record (gate/audit.mjs). Never throws.
const audit = (detail, sessionId) => { try { console.log(`[audit] ${JSON.stringify({ kind: 'capability', detail: String(detail).slice(0, 400), sessionId })}`); } catch { /* reporting must not stop the action */ } };
const now = () => new Date().toISOString();
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function validateProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw error('A profile is required.');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120) throw error('Name must contain 1–120 characters.');
  const mode = input.mode ?? 'limited';
  if (!['limited', 'unrestricted'].includes(mode)) throw error('Choose limited or unrestricted.');
  const tools = input.tools ?? [];
  if (!Array.isArray(tools) || tools.length > 2000 || tools.some((t) => typeof t !== 'string' || t.length > 240 || (!t.startsWith('mcp__') && !SAFE_TOOLS.includes(t) && !FOUNDRY_TOOLS.includes(t)))) throw error(`Limited profiles accept exact MCP tool names, hand-in tools (${HANDIN_TOOLS.join(', ')}), the sandbox tools of a Foundry Build (${SANDBOX_TOOLS.join(', ')}) and safe conversation tools only.`);
  if (input.lazyTools !== undefined && typeof input.lazyTools !== 'boolean') throw error('lazyTools must be a boolean.');
  if (input.conversationTools !== undefined && typeof input.conversationTools !== 'boolean') throw error('conversationTools must be a boolean.');
  // Without conversation tools a session may call only the tools its profile lists: it cannot ask a person
  // a question or set a goal that goes on after its work. A profile saved before this field reads as before.
  const conversation = input.conversationTools !== false;
  if (!conversation && mode !== 'limited') throw error('Only a limited profile can leave out the conversation tools.');
  if (!conversation && tools.some((t) => SAFE_TOOLS.includes(t))) throw error('A profile without conversation tools cannot list one.');
  return { name, mode, tools: [...new Set([...(conversation ? SAFE_TOOLS : []), ...tools])].sort(), lazyTools: input.lazyTools ?? true, ...(conversation ? {} : { conversationTools: false }) };
}

/** Whether a limited policy leaves out the conversation tools. */
export const withoutConversation = (policy) => policy?.mode === 'limited' && policy.conversationTools === false;

/** A failed read/write never silently resets authorization to unrestricted. */
export function createStore(file) {
  let data = { version: 1, profiles: [], sessions: {}, lineage: {} };
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
    if (data.version !== 1 || !Array.isArray(data.profiles) || !data.sessions || !data.lineage) throw error('Invalid capability store. Restore it before starting agents.', 503);
    for (const p of data.profiles) validateProfile(p);
    for (const [id, binding] of Object.entries(data.sessions)) {
      if (!validId(id) || !binding.policy || !Array.isArray(binding.discovered)) throw error('Invalid capability binding.', 503);
      validateProfile(binding.policy);
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return {
    get: () => data,
    update(fn) {
      const next = clone(data);
      const result = fn(next);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      chmodSync(dirname(file), 0o700);
      const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
      renameSync(tmp, file);
      data = next;
      return result;
    },
  };
}

export function effectiveBinding(data, sessionId, parentId) {
  const seen = new Set();
  let id = sessionId;
  for (let i = 0; id && i < 64; i++) {
    if (seen.has(id)) throw error('Invalid session lineage.', 503);
    seen.add(id);
    const binding = own(data.sessions, id);
    if (binding) return { ...binding, inheritedFrom: id === sessionId ? null : id };
    id = own(data.lineage, id) ?? (id === sessionId ? parentId : null);
  }
  if (id) throw error('Session lineage is too deep.', 503);
  return null;
}

export function denialFor(binding, name) {
  if (!binding || binding.policy.mode === 'unrestricted') return undefined;
  if (binding.policy.tools.includes(name)) return undefined;
  return `Capability profile “${binding.policy.name}” revision ${binding.policy.revision} does not permit ${name}. Limited profiles withhold shell, filesystem, code execution, delegation, and configuration tools. Start a new session with a suitable profile to change access.`;
}

export function apply(ctx, config = {}) {
  const root = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  let store;
  try { store = createStore(config.storePath ?? join(root, 'capability-profiles', 'state.json')); }
  catch {
    // Throwing out of apply would roll back this bundle's effects while other
    // plugins kept running. Keep the dispatch guard mounted and deny work until
    // the operator restores policy state and restarts the host.
    const unavailable = () => { throw error('Capability policy storage is unavailable. Restore the policy file and restart before running tools.', 503); };
    store = { get: unavailable, update: unavailable };
  }
  const masks = new Map();
  const agents = new Map();
  const sc = ctx.sessionController;
  const getBinding = (agent) => effectiveBinding(store.get(), agent?.session?.id, agent?.session?.header?.parentSession);
  const removeMask = (id) => { const fn = masks.get(id); masks.delete(id); fn?.(); };

  function refreshMask(agent) {
    const id = agent.session.id;
    removeMask(id);
    const binding = getBinding(agent);
    if (!binding) return;
    // MCP connector tools are host-global. Do not reach into private registry
    // layers or remove scoped answer machinery. Monotonic dispatch enforcement
    // below also covers preset-local and subsequently registered tools.
    const hidden = toolSchemas(ctx.tools).filter((t) => t.name.startsWith('mcp__') && (
      denialFor(binding, t.name) || (binding.policy.lazyTools && !binding.discovered.includes(t.name))
    )).map((t) => t.name);
    // A profile without conversation tools also keeps out of the list the model reads the ones the host itself
    // registers (capabilities_discover). Those a preset brings (questions, goals, the todo list) stay listed:
    // only names the host knows can be masked. The guard below refuses every call of them all the same.
    const quiet = withoutConversation(binding.policy) ? toolSchemas(ctx.tools).filter((t) => SAFE_TOOLS.includes(t.name)).map((t) => t.name) : [];
    if (quiet.length) {
      try { masks.set(id, agent.ctx.tools.restrict({ deny: [...hidden, ...quiet] })); return; } catch { /* masked below without them */ }
    }
    if (hidden.length) masks.set(id, agent.ctx.tools.restrict({ deny: hidden }));
  }

  function discover(agent, input = {}) {
    if (!agent?.session?.id) throw error('Discovery needs a session.');
    const query = typeof input.query === 'string' ? input.query.trim().toLowerCase().slice(0, 200) : '';
    const limit = Math.min(20, Math.max(1, Number.isInteger(input.limit) ? input.limit : 8));
    removeMask(agent.session.id);
    try {
      const binding = getBinding(agent);
      const all = toolSchemas(ctx.tools, agent).filter((t) => t.name.startsWith('mcp__') && !denialFor(binding, t.name));
      const found = all.filter((t) => !query || `${t.name} ${t.description}`.toLowerCase().includes(query)).slice(0, limit);
      if (binding) {
        store.update((data) => {
          // A child has its own discovered catalog, while retaining its parent's
          // immutable permission snapshot. Discovery never broadens permission.
          const local = own(data.sessions, agent.session.id) ?? { ...clone(binding), inheritedFrom: undefined, boundAt: now(), locked: true };
          local.discovered = [...new Set([...local.discovered, ...found.map((t) => t.name)])];
          data.sessions[agent.session.id] = local;
        });
      }
      return { tools: found, matches: all.filter((t) => !query || `${t.name} ${t.description}`.toLowerCase().includes(query)).length, visible: found.length, policy: binding ? { name: binding.policy.name, revision: binding.policy.revision } : null };
    } finally { refreshMask(agent); }
  }

  async function bindSession(sessionId, profileId, options = {}) {
    if (!validId(sessionId)) throw error('Invalid session id.');
    const resolved = await sc.resolveAgent(sessionId);
    if (resolved.error || !resolved.agent) throw error('Session not found.', 404);
    const agent = resolved.agent;
    const current = getBinding(agent);
    const inspection = await inspectSession(ctx, sessionId, AbortSignal.timeout(5000));
    if (current?.locked || getBinding(agent)?.locked || agent.status === 'running' || inspection.events?.some((e) => ['turn/start', 'request/header', 'assistant/message'].includes(e.type))) throw error('Capabilities are fixed after work starts. Create a new session.', 409);
    const profile = profileId === null ? null : store.get().profiles.find((p) => p.id === profileId);
    if (profileId !== null && !profile) throw error('Capability profile not found.', 404);
    if (agent.session.header?.parentSession) throw error('Child sessions inherit their parent capability profile.', 409);
    store.update((data) => {
      if (!profile) delete data.sessions[sessionId];
      else data.sessions[sessionId] = { profileId, policy: { ...clone(profile), ...(typeof options.lazyTools === 'boolean' ? { lazyTools: options.lazyTools } : {}) }, discovered: [], locked: false, boundAt: now() };
    });
    agents.set(sessionId, agent);
    refreshMask(agent);
    return effectiveBinding(store.get(), sessionId);
  }

  // A monotonic guard cannot be undone by a later pre-execute listener.
  const denial = (execution) => {
    try { return denialFor(getBinding(execution.agent), execution.name); }
    catch { return 'Capability policy could not be resolved; tool execution is blocked.'; }
  };
  ctx.tools.guard(denial);
  // dsh runs the pre-execute listeners before the guard, and one of them may ask a person to approve the
  // call. A call the profile refuses is refused first, so that it never becomes a question to anyone.
  ctx.on('tools/pre-execute', (execution, next) => { const reason = denial(execution); return reason ? { kind: 'deny', reason } : next(); }, { prepend: true });
  ctx.tools.register({
    name: 'capabilities_discover',
    description: 'Find MCP connector tools by task or name. Returns permitted tool schemas and makes them available for subsequent calls. Discovery does not grant additional access.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false },
    output: { schema: {}, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async (args, exec) => discover(exec.agent, args),
  });
  // Tools a session cannot use stay out of its requests.
  applyLean(ctx, { enabled: config.leanTools ?? process.env.LEAN_TOOLS !== '0', runtimeFor: async (id, header) => { let environments; try { environments = ctx.get('vertexEnvironments'); } catch { return null; } return environments?.runtimeForSession ? environments.runtimeForSession(id, header) : null; } });
  ctx.on('agent/created', async ({ agent }) => {
    agents.set(agent.session.id, agent);
    const parent = agent.session.header?.parentSession;
    if (parent) store.update((data) => { data.lineage[agent.session.id] = parent; });
    refreshMask(agent);
  });
  ctx.on('agent/disposed', ({ agent }) => { removeMask(agent.session.id); agents.delete(agent.session.id); });
  ctx.on('agent/pre-step', async (payload, next) => {
    const { agent } = payload;
    const binding = getBinding(agent);
    if (binding && !binding.locked) store.update((data) => { data.sessions[agent.session.id] = { ...clone(binding), inheritedFrom: undefined, locked: true }; });
    refreshMask(agent);
    const decision = await next();
    if (!binding || decision?.kind === 'reject') return decision;
    const note = `Session capability profile: ${binding.policy.name} (revision ${binding.policy.revision}). ${binding.policy.mode === 'limited' ? `${withoutConversation(binding.policy) ? 'Only the tools this profile lists can run: no conversation tool, no goal, no question to a person.' : 'Only explicitly allowed connector tools and safe conversation tools can run.'}${binding.policy.tools.some((t) => HANDIN_TOOLS.includes(t)) ? ` The hand-in tool ${binding.policy.tools.filter((t) => HANDIN_TOOLS.includes(t)).join(', ')} is allowed too.` : ''}${binding.policy.tools.some((t) => SANDBOX_TOOLS.includes(t)) ? ` So are ${binding.policy.tools.filter((t) => SANDBOX_TOOLS.includes(t)).join(', ')}, which act in the sandbox of the run, not on this machine.` : ''} ${binding.policy.tools.some((t) => SANDBOX_TOOLS.includes(t)) ? 'On this machine, shell' : 'Shell'}, filesystem, code execution and delegation are unavailable. Do not attempt an alternate route around a denied capability.` : 'Tools retain their normal permissions.'} ${binding.policy.lazyTools && !withoutConversation(binding.policy) ? 'Use capabilities_discover to find relevant MCP tools; discovered tools retain their usual names.' : ''}`;
    return { ...decision, messages: [...(decision.messages ?? []), { id: randomUUID(), role: 'user', content: [{ type: 'text', text: note }], source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text: note }] } }] };
  }, { prepend: true });
  ctx.effect(() => () => { for (const id of [...masks.keys()]) removeMask(id); agents.clear(); });

  const service = {
    bindSession,
    effectiveSession: (id) => effectiveBinding(store.get(), id),
    assertToolAllowed(id, toolName) {
      const denial = denialFor(effectiveBinding(store.get(), id), toolName);
      if (denial) throw error(denial, 403);
    },
    discover, profiles: () => clone(store.get().profiles), state: (id) => state(id),
  };
  ctx.provide('vertexCapabilities', service);
  async function state(sessionId) {
    let sessions = [];
    try { sessions = (await sc.list({}, AbortSignal.timeout(5000))).items.map((s) => ({ id: s.sessionId ?? s.id, title: typeof s.projections?.values?.title === 'string' ? s.projections.values.title : s.projections?.values?.title?.title ?? s.title, cwd: s.cwd })); } catch { /* Existing profiles remain editable while sessions load. */ }
    const tools = toolSchemas(ctx.tools).filter((t) => t.name.startsWith('mcp__')).map((t) => ({ name: t.name, description: t.description }));
    return { profiles: clone(store.get().profiles), sessions, tools, safeTools: SAFE_TOOLS, binding: sessionId ? effectiveBinding(store.get(), sessionId) : null, bindings: clone(store.get().sessions) };
  }
  async function act(body) {
    switch (body.action) {
      case 'profile.save': {
        const profile = validateProfile(body.profile);
        const prior = body.id ? store.get().profiles.find((p) => p.id === body.id) : null;
        if (body.id && !prior) throw error('Profile not found.', 404);
        if (prior && body.revision !== prior.revision) throw error('Profile changed. Reload before saving.', 409);
        if (!prior && store.get().profiles.length >= 100) throw error('Profile limit reached.');
        const next = { ...profile, id: prior?.id ?? randomUUID(), revision: (prior?.revision ?? 0) + 1, updatedAt: now() };
        store.update((data) => { data.profiles = [...data.profiles.filter((p) => p.id !== next.id), next]; });
        audit(`${prior ? 'Changed' : 'Created'} the profile "${next.name}" (${next.mode}, revision ${next.revision}, ${next.tools.length} tools)`);
        return { profile: next };
      }
      case 'profile.delete': {
        const prior = store.get().profiles.find((p) => p.id === body.id);
        if (!prior) throw error('Profile not found.', 404);
        if (body.revision !== prior.revision) throw error('Profile changed. Reload before deleting.', 409);
        store.update((data) => { data.profiles = data.profiles.filter((p) => p.id !== body.id); });
        audit(`Deleted the profile "${prior.name}"`);
        return { deleted: true, note: 'Existing sessions retain their immutable policy snapshot.' };
      }
      case 'session.bind': { const binding = await bindSession(body.sessionId, body.profileId ?? null, body); audit(binding ? `Bound a chat to the profile "${binding.policy.name}" (revision ${binding.policy.revision})` : 'Removed the profile of a chat', body.sessionId); return { binding }; }
      case 'session.discover': {
        const resolved = await sc.resolveAgent(body.sessionId);
        if (resolved.error || !resolved.agent) throw error('Session not found.', 404);
        return discover(resolved.agent, body);
      }
      default: throw error('Unknown capability action.');
    }
  }
  const route = (path, methods, handler) => ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: async (request) => {
    try {
      const raw = request.method === 'POST' ? await request.text() : '';
      if (Buffer.byteLength(raw) > MAX_BODY) throw error('Request is too large.', 413);
      return json(await handler(raw ? JSON.parse(raw) : {}, request));
    } catch (e) { return json({ error: e instanceof SyntaxError ? 'Invalid JSON.' : e.message }, e.status ?? 400); }
  } });
  route('/api/capability-profiles/state', ['GET'], (_b, req) => state(new URL(req.url).searchParams.get('sessionId')));
  route('/api/capability-profiles/act', ['POST'], act);
}
