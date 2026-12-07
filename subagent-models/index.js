/**
 * subagent-models: Host half. Lets the main agent of a chat hand parts of its
 * work to sub-agents on another model (Claude, GPT...), switched on per chat
 * from a chip in the composer, off by default.
 *
 *   GET  /api/subagent-models/state?sessionId=
 *     -> { routes: [{provider, model, name, providerName, allowed}], parent: {provider, model} | null,
 *          choice: {enabled, provider, model}, readOnly, fixed }
 *   POST /api/subagent-models/act {sessionId, enabled, provider?, model?}
 *
 * The offered routes are every model of every provider of the LLM runtime,
 * less the chat's own route. Choices live in $DSH_HOME/subagent-models/sessions.json.
 *
 * Which routes dsh lets the `subagent` tool pick depends on the release, read
 * from the `subagentModelSelection` service:
 *
 * - Live setting (dsh 0.2.3 and later: the service has `allowedRoutes()`):
 *   the tool reads the Host setting of Settings > Plugins > Subagent at each
 *   call. Switching a chat on adds the routes this bundle offers to that
 *   setting (and turns it on) through `ctx.settings`; the routes it had to add
 *   are recorded as granted by this bundle, and the guard keeps each of them
 *   to the chats that picked it. Routes the person allowed there themselves
 *   are left to dsh.
 * - Session policy (dsh 0.2.2: no `allowedRoutes()`): the tool reads the
 *   routes a Session's `subagent/model-selection-policy` event lists
 *   (log-only, the first one counts, children inherit it when created).
 *   Switching a chat on appends one listing every route (so the person can
 *   change model later without a new policy); a chat whose choice was made
 *   before it existed gets it when its agent is created or before its first
 *   step. The guard refuses any route but the chat's own and the chosen one.
 *
 * While on, each step of the main agent carries a short note that names the
 * route.
 *
 * Fallback: a sub-agent on the chosen route that declines its task (a refusal
 * answer, an empty answer, or a request the provider rejects for good, such as
 * a content-policy block) is switched, once, to the chat's own model in the
 * same session, and told to carry out the task. The person and the main agent
 * get one result, from whichever model did the work.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { inspectSession } from '@local/vertex-kit/session-inspect';

export const inject = ['connection', 'tools', 'sessionController', 'sessionProjections'];
export const STATE_PATH = '/api/subagent-models/state';
export const ACT_PATH = '/api/subagent-models/act';
export const POLICY_EVENT = 'subagent/model-selection-policy';
/** Profile entry id of dsh's live subagent model setting (dsh-web-app's composition). */
export const SETTINGS_NS = 'subagent-model-selection-settings';
/** The delegation tools whose calls may carry `provider` and `model`. */
export const TOOLS = Object.freeze(['subagent', 'subagent_fork']);
const SOURCE = 'vertex-subagent-models';
const FALLBACK_SOURCE = 'vertex-subagent-fallback';
const MAX_BODY = 16 * 1024;
const ROUTES_TTL_MS = 60_000;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,150}$/;
const validId = (id) => typeof id === 'string' && SESSION_ID.test(id) && !['constructor', 'prototype', '__proto__'].includes(id);
const own = (obj, key) => (obj && Object.hasOwn(obj, key) ? obj[key] : undefined);
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const same = (a, b) => Boolean(a && b) && a.provider === b.provider && a.model === b.model;
// One line the gate turns into an audit record (gate/audit.mjs, kind "capability"). Never throws.
const audit = (detail, sessionId) => { try { console.log(`[audit] ${JSON.stringify({ kind: 'capability', detail: String(detail).slice(0, 400), sessionId })}`); } catch { /* reporting must not stop the action */ } };

/**
 * The same projection dsh-tool-subagent registers (its definition is not
 * exported). The registry shares one key between consumers of the same
 * stateVersion, so this reads the very state the tool reads.
 */
export const policyProjection = {
  key: 'subagentModelSelectionPolicy',
  stateVersion: 1,
  stateSchema: { parse: (value) => (value === null || (Array.isArray(value) && value.every((r) => typeof r?.provider === 'string' && typeof r?.model === 'string')) ? value : (() => { throw new Error('Invalid model-selection policy state.'); })()) },
  init: () => null,
  apply: (policy, event) => (policy !== null || event.type !== POLICY_EVENT ? policy : event.data.allowedModels.map((r) => ({ provider: r.provider, model: r.model }))),
};

/** The policy a log records: its first event, as dsh reads it. */
export function policyOf(events) {
  const event = (events ?? []).find((e) => e?.type === POLICY_EVENT);
  return event ? event.data.allowedModels.map((r) => ({ provider: r.provider, model: r.model })) : null;
}

/** The route a running agent delegates from: its last request, else what it was created with. */
export function agentRoute(agent) {
  let config;
  try { config = agent?.session?.requestHeader?.()?.config; } catch { /* fold unavailable */ }
  const provider = config?.provider ?? agent?.options?.provider;
  const model = config?.model ?? agent?.options?.model;
  return typeof provider === 'string' && typeof model === 'string' ? { provider, model } : null;
}

/** The route of a session's last recorded request. */
export function loggedRoute(events) {
  const config = (events ?? []).findLast((e) => e?.type === 'request/header')?.data?.header?.config;
  return typeof config?.provider === 'string' && typeof config?.model === 'string' ? { provider: config.provider, model: config.model } : null;
}

/** Routes offered to a session: every route, less its own. */
export function offeredRoutes(all, parent) {
  return all.filter((route) => !same(route, parent));
}

/** The policy to record: every route and the session's own, once each. */
export function policyRoutes(all, parent) {
  const out = [], seen = new Set();
  for (const route of [...all, ...(parent ? [parent] : [])]) {
    const key = `${route.provider}\0${route.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ provider: route.provider, model: route.model });
  }
  return out;
}

/**
 * Whether a delegation call may run. Undefined allows it; a string is the
 * reason the model reads.
 * @param args - the call's arguments.
 * @param parent - the calling agent's own route.
 * @param choice - the root chat's choice.
 * @param label - display name of the chosen route.
 */
export function decide(args, parent, choice, label) {
  const provider = args?.provider, model = args?.model;
  // No route, or a partial one: dsh itself uses the default or reports the shape.
  if (typeof provider !== 'string' || typeof model !== 'string') return undefined;
  if (same({ provider, model }, parent)) return undefined;
  if (!choice?.enabled) return 'Sub-agents on other models are switched off for this chat. Delegate without `provider` and `model` (the sub-agent then uses this chat\'s model), or do the work yourself. The person can switch them on from the Custom subagents chip in the composer.';
  if (same({ provider, model }, choice)) return undefined;
  return `Sub-agents in this chat use one model: provider "${choice.provider}", model "${choice.model}"${label ? ` (${label})` : ''}. Use provider "${choice.provider}" model "${choice.model}", or omit both to use this chat's model.`;
}

/**
 * The guard with dsh's live setting: only the routes this bundle added to the
 * setting are kept to the chats that picked them; any other route is dsh's
 * call (the person may have allowed it in Settings > Plugins > Subagent).
 * @param granted - routes this bundle added to the setting.
 */
export function decideLive(args, parent, choice, label, granted) {
  const provider = args?.provider, model = args?.model;
  if (typeof provider !== 'string' || typeof model !== 'string') return undefined;
  if (!(granted ?? []).some((r) => same(r, { provider, model }))) return undefined;
  return decide(args, parent, choice, label);
}

/**
 * The setting value that authorizes `routes`, from the current one, or null
 * when they already are. Routes stored while the setting was off are kept.
 * @param value - the setting's resolved value ({enabled, allowedModels, defaultModel?}).
 * @returns {{next: {enabled: true, allowedModels}, added: Array}} or null; `added` are the routes it newly authorizes.
 */
export function settingFor(value, routes) {
  const valid = (r) => typeof r?.provider === 'string' && typeof r?.model === 'string' && r.provider && r.model;
  const stored = Array.isArray(value?.allowedModels) ? value.allowedModels.filter(valid) : [];
  const effective = value?.enabled === true ? stored : [];
  if (routes.every((r) => effective.some((e) => same(e, r)))) return null;
  const allowedModels = policyRoutes([...stored, ...routes], null);
  return { next: { enabled: true, allowedModels }, added: allowedModels.filter((r) => !effective.some((e) => same(e, r))) };
}

/** The note a main agent reads at each step while sub-agents are on. */
export function noteFor(choice, label) {
  const name = label ? `${label}, ` : '';
  return `Sub-agents on another model are on for this chat (${name}provider "${choice.provider}", model "${choice.model}"). Hand self-contained, heavier sub-tasks (research, a scoped implementation, a review, long reading) to the \`subagent\` tool with provider: "${choice.provider}", model: "${choice.model}". Give it a complete, self-contained prompt: it does not see this conversation. Keep quick steps yourself. Its result comes back to you automatically.`;
}

/**
 * Refusal wording, in English and French. Read only near the start of a short
 * final answer, so a long report that quotes such a sentence is not one.
 */
const REFUSAL_PATTERNS = [
  /\bI(?:'m| am)? (?:sorry|afraid)\b[^.!?\n]{0,80}\b(?:can(?:no|['’])t|cannot|unable|won['’]t|will not|not able)\b/i,
  /\bI(?:['’]m| am)? (?:can(?:no|['’])t|cannot|won['’]t|will not|unable to|not able to|must decline to|have to decline to|need to decline to)\s+(?:help|assist|comply|do (?:that|this|it)|provide|complete|continue|fulfil|fulfill|perform|carry (?:out|this)|support|engage|create|write|generate|proceed|share|produce|take (?:part|on))\b/i,
  /\bI (?:must|have to|need to|will have to|['’]ll have to) (?:respectfully )?(?:decline|refuse)\b/i,
  /\b(?:not (?:able|comfortable|permitted|allowed)|unable) to (?:help|assist|comply|provide|do (?:that|this))\b/i,
  /\b(?:against|violates?|outside(?: of)?|breach(?:es)?) (?:my|our|the|OpenAI['’]s|Anthropic['’]s|usage|content) (?:usage |content |safety )?(?:guidelines|policies|policy|principles|rules|terms)\b/i,
  /\bje ne (?:peux|vais|pourrai) pas (?:vous |t['’]|y )?(?:aider|faire|fournir|r[ée]aliser|r[ée]pondre|continuer|accomplir|effectuer|r[ée]diger|g[ée]n[ée]rer)/i,
  /\bje (?:dois|me vois (?:contraint|oblig[ée])e? de) (?:refuser|d[ée]cliner)/i,
];
const REFUSAL_MAX_CHARS = 2400;
const REFUSAL_HEAD_CHARS = 600;

/** Whether a sub-agent's final answer declines the task. */
export function isRefusal(text) {
  if (typeof text !== 'string') return false;
  const answer = text.trim();
  if (!answer || answer.length > REFUSAL_MAX_CHARS) return false;
  // Quoted wording ("...", “...”, `...`) is an example, not the answer's own voice.
  const head = answer.slice(0, REFUSAL_HEAD_CHARS).replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|`[^`\n]*`/g, '""');
  return REFUSAL_PATTERNS.some((pattern) => pattern.test(head));
}

/**
 * Why a turn that is about to close needs the fallback, from the turn's log:
 * 'refusal', 'empty' (the last answer has no text and calls no tool), or null.
 */
export function declineOf(events, turn) {
  let last;
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.type === 'turn/start' && (turn === undefined || e.data?.turn === turn)) break;
    if (e?.type === 'assistant/message' && !e.data?.interrupted) { last = e.data?.message; break; }
  }
  if (!last) return null;
  const content = Array.isArray(last.content) ? last.content : [];
  if (content.some((b) => b?.type === 'tool-call')) return null;
  const text = content.filter((b) => b?.type === 'text').map((b) => b.text ?? '').join('\n');
  if (!text.trim()) return 'empty';
  return isRefusal(text) ? 'refusal' : null;
}

/** Codes after which the chosen route will not answer this task. ABORTED is the person stopping it. */
export function isTerminalFailure(failure) {
  return Boolean(failure) && failure.code !== 'ABORTED';
}

/** The note a sub-agent reads when the chat's own model takes over. */
export function fallbackNoteFor(why, from, to) {
  const reason = why === 'refusal' ? 'declined this task'
    : why === 'empty' ? 'ended without an answer'
    : `could not answer (${String(why).slice(0, 200)})`;
  return `The model that worked on this task so far (${from}) ${reason}. Vertex has switched this sub-agent to the chat's own model (${to}), which now takes over. Carry out the original task given at the start of this conversation, in full, using your tools as needed, and end with your own complete final answer. Do not repeat or comment on the earlier refusal.`;
}

/** Root of a session through the recorded lineage (children inherit their root's choice). */
export function rootOf(data, sessionId, parentId) {
  const seen = new Set();
  let id = sessionId;
  for (let i = 0; i < 64; i++) {
    seen.add(id);
    const up = own(data.lineage, id) ?? (id === sessionId ? parentId : undefined);
    if (!up || seen.has(up)) return id;
    id = up;
  }
  return id;
}

/** Per-session choices. A file that cannot be read reads as "all off", the safe side. */
export function createStore(file) {
  let data = { version: 1, sessions: {}, lineage: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed?.version === 1 && parsed.sessions && typeof parsed.sessions === 'object' && parsed.lineage && typeof parsed.lineage === 'object') data = parsed;
  } catch (e) { if (e.code !== 'ENOENT') console.error(`subagent-models: ${file} unreadable, every chat reads as off: ${e.message}`); }
  return {
    get: () => data,
    update(fn) {
      const next = JSON.parse(JSON.stringify(data));
      const result = fn(next);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
      renameSync(tmp, file);
      data = next;
      return result;
    },
  };
}

export function apply(ctx, config = {}) {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const store = createStore(config.storePath ?? join(home, 'subagent-models', 'sessions.json'));
  const sc = ctx.sessionController;
  const service = (name) => { try { return ctx.get?.(name) ?? ctx[name]; } catch { return undefined; } };
  const settingsNs = SETTINGS_NS;
  /** dsh's live subagent model setting, when this dsh reads one at each call (0.2.3 and later). */
  const liveSetting = () => { const s = service('subagentModelSelection'); return typeof s?.allowedRoutes === 'function' ? s : null; };
  /** The Session policy projection, registered on first use: only a dsh without the live setting reads the policy. */
  let handleReady = null;
  const policyHandle = () => {
    if (!handleReady) {
      handleReady = Promise.resolve(ctx.sessionProjections.register(policyProjection));
      handleReady.catch((e) => console.error(`subagent-models: policy projection: ${e?.message ?? e}`));
    }
    return handleReady;
  };
  if (!liveSetting()) policyHandle();
  /** Display names of routes, from the last listing: "provider\0model" -> {name, providerName}. */
  const names = new Map();
  let cache = null;

  /** Every route of the LLM runtime. */
  async function allRoutes() {
    if (cache && Date.now() - cache.at < ROUTES_TTL_MS) return cache.routes;
    const llm = service('llm');
    if (!llm?.listProviders) return [];
    const routes = [];
    for (const provider of llm.listProviders()) {
      let models = [];
      try { models = await Promise.race([llm.listModels(provider.id), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000).unref?.())]); } catch { /* a provider that cannot list offers nothing */ }
      for (const model of models ?? []) {
        if (typeof model?.id !== 'string') continue;
        const route = { provider: provider.id, model: model.id, name: model.name || model.id, providerName: provider.name || provider.id };
        routes.push(route);
        names.set(`${route.provider}\0${route.model}`, route);
      }
    }
    cache = { at: Date.now(), routes };
    return routes;
  }
  const labelOf = (route) => (route ? names.get(`${route.provider}\0${route.model}`)?.name : undefined);
  const rootChoice = (sessionId, parentId) => {
    const data = store.get();
    return own(data.sessions, rootOf(data, sessionId, parentId)) ?? null;
  };
  const isChild = (header) => Boolean(header?.parentSession) || (header?.delegationDepth ?? 0) > 0;
  const defaultRoute = () => {
    try { const s = service('agentDefaultModel')?.currentSelection?.(); return s?.provider && s?.model ? { provider: s.provider, model: s.model } : null; } catch { return null; }
  };

  /** Record the policy on a live session that has none. Returns the policy now in force. */
  async function ensurePolicy(agent) {
    const handle = await policyHandle();
    const current = handle.stateOf(agent.session);
    if (current) return current;
    const allowedModels = policyRoutes(await allRoutes(), agentRoute(agent));
    if (!allowedModels.length) return null;
    // Checked again after the await: another owner may have recorded one meanwhile.
    const again = handle.stateOf(agent.session);
    if (again) return again;
    agent.session.append(POLICY_EVENT, { allowedModels });
    return allowedModels;
  }

  // Children inherit their root's choice: their parents are recorded as they appear.
  ctx.on('agent/created', async ({ agent }) => {
    const header = agent?.session?.header;
    const id = agent?.session?.id;
    if (!id) return;
    try {
      if (header?.parentSession) {
        if (own(store.get().lineage, id) !== header.parentSession) store.update((data) => { data.lineage[id] = header.parentSession; });
        // A sub-agent created on its parent's model (not one named in the call) follows that model.
        const parentRoute = agentRoute(service('agents')?.get?.(header.parentSession));
        if (parentRoute && same(agentRoute(agent), parentRoute)) followers.set(id, header.parentSession);
        return;
      }
      if (own(store.get().sessions, id)?.enabled && !liveSetting()) await ensurePolicy(agent);
    } catch (e) { console.error(`subagent-models: agent/created: ${e?.message ?? e}`); }
  });

  /**
   * Sub-agents running on their parent's model, by session id -> parent id.
   * When the person switches the chat's model mid-run, those already running
   * move with it at their next step, as the chat does; a sub-agent given its
   * own model (Custom subagents, the fallback) keeps it.
   */
  const followers = new Map();
  const currentRoute = (a) => { try { const r = a?.model?.current?.(); if (r?.provider && r?.model) return { provider: r.provider, model: r.model }; } catch { /* fall through */ } return agentRoute(a); };
  ctx.on('agent/pre-step', async (payload, next) => {
    const agent = payload?.agent;
    const parentId = agent?.session?.id ? followers.get(agent.session.id) : undefined;
    if (parentId && typeof agent.model?.select === 'function') {
      try {
        const parent = service('agents')?.get?.(parentId);
        const wanted = currentRoute(parent);
        const now = currentRoute(agent);
        if (wanted && now && !same(wanted, now)) {
          agent.model.select(wanted);
          console.log(`subagent-models: sub-agent ${agent.session.id} follows its chat from ${now.provider}/${now.model} to ${wanted.provider}/${wanted.model}`);
        }
      } catch (e) { console.error(`subagent-models: follow: ${e?.message ?? e}`); }
    }
    return next();
  }, { prepend: true });
  ctx.on('agent/disposed', (payload) => { const id = payload?.agent?.session?.id ?? payload?.sessionId; if (id) followers.delete(id); });

  /**
   * Make dsh's live setting authorize `routes` (Settings > Plugins > Subagent).
   * The routes it newly authorizes are recorded as granted first, so the guard
   * keeps them to the chats that picked them from the moment they are allowed.
   */
  async function authorize(routes) {
    const forms = service('settings');
    const unavailable = (why) => error(`Sub-agent models cannot be allowed from here (${why}). Allow them in Settings > Plugins > Subagent, then pick again.`, 409);
    if (typeof forms?.describe !== 'function' || typeof forms?.update !== 'function') throw unavailable('no settings service');
    for (let attempt = 0; ; attempt++) {
      const row = forms.describe().find((r) => r?.ns === settingsNs);
      if (!row) throw unavailable(`no "${settingsNs}" settings entry`);
      const change = settingFor(row.value, routes);
      if (!change) return;
      store.update((data) => { data.granted = policyRoutes([...(Array.isArray(data.granted) ? data.granted : []), ...change.added], null); });
      try {
        await forms.update(settingsNs, change.next, row.revision);
        audit(`Allowed ${change.added.length} sub-agent model route(s) in Settings > Plugins > Subagent`, undefined);
        return;
      } catch (e) {
        if (e?.code !== 'SETTINGS_CONFLICT' || attempt > 0) throw unavailable(e?.message ?? String(e));
      }
    }
  }
  /** Whether dsh's live setting authorizes a route now. */
  const liveAllows = (live, route) => { try { return Boolean(live.allowedRoutes()?.some((r) => same(r, route))); } catch { return false; } };
  const grantedRoutes = () => { const g = store.get().granted; return Array.isArray(g) ? g : []; };

  // A monotonic guard: what the person chose is the only other route.
  const denial = (execution) => {
    if (!TOOLS.includes(execution?.name)) return undefined;
    const agent = execution.agent;
    if (!agent?.session?.id) return undefined;
    try {
      const choice = rootChoice(agent.session.id, agent.session.header?.parentSession);
      if (liveSetting()) return decideLive(execution.arguments, agentRoute(agent), choice, labelOf(choice), grantedRoutes());
      return decide(execution.arguments, agentRoute(agent), choice, labelOf(choice));
    } catch { return 'Sub-agent model policy could not be read; delegate without `provider` and `model`.'; }
  };
  ctx.tools.guard(denial);
  ctx.on('tools/pre-execute', (execution, next) => { const reason = denial(execution); return reason ? { kind: 'deny', reason } : next(); }, { prepend: true });

  ctx.on('agent/pre-step', async (payload, next) => {
    const { agent } = payload;
    const header = agent?.session?.header;
    const choice = agent?.session?.id && !isChild(header) ? own(store.get().sessions, agent.session.id) : null;
    let note = null;
    if (choice?.enabled) {
      let hasTool = true;
      try { hasTool = Boolean(ctx.tools.get?.('subagent', agent) ?? !ctx.tools.get); } catch { /* unknown: keep the note */ }
      try {
        const live = liveSetting();
        const allowed = live ? liveAllows(live, choice) : Boolean((await ensurePolicy(agent))?.some((r) => same(r, choice)));
        if (hasTool && allowed) note = noteFor(choice, labelOf(choice) ?? choice.name);
      } catch (e) { console.error(`subagent-models: pre-step: ${e?.message ?? e}`); }
    }
    const decision = await next();
    if (!note || decision?.kind === 'reject') return decision;
    return { ...decision, messages: [...(decision?.messages ?? []), { id: randomUUID(), role: 'user', content: [{ type: 'text', text: note }], source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text: note }] } }] };
  }, { prepend: true });

  /**
   * Fallback to the chat's own model: a sub-agent of a chat with sub-agents on,
   * running on another route than its root chat, at most once (after the
   * switch it runs on the chat's route, so the test no longer holds).
   */
  const routeLabel = (r) => (r ? `${labelOf(r) ?? r.model}` : 'unknown model');
  function fallbackPlan(agent) {
    const session = agent?.session, header = session?.header;
    if (!session?.id || !isChild(header) || typeof agent.model?.select !== 'function') return null;
    const data = store.get();
    const rootId = rootOf(data, session.id, header.parentSession);
    const choice = own(data.sessions, rootId);
    if (!choice?.enabled) return null;
    let current;
    try { current = agent.model.current?.() ?? agentRoute(agent); } catch { current = agentRoute(agent); }
    const agents = service('agents');
    // The chat's model as selected now (a switch mid-run counts), else its last request.
    const routeNow = (a) => { try { const r = a?.model?.current?.(); if (r?.provider && r?.model) return { provider: r.provider, model: r.model }; } catch { /* fall through */ } return agentRoute(a); };
    const primary = routeNow(agents?.get?.(rootId)) ?? routeNow(agents?.get?.(header.parentSession)) ?? defaultRoute();
    if (!current || !primary || same(current, primary)) return null;
    return { current, primary };
  }
  /** Sub-agents whose failed request has them taking over once the failed turn has ended: id -> note. */
  const afterFailure = new Map();
  function fallBack(agent, plan, why, deliver = 'steer') {
    followers.delete(agent.session.id);
    agent.model.select({ provider: plan.primary.provider, model: plan.primary.model });
    const text = fallbackNoteFor(why, routeLabel(plan.current), routeLabel(plan.primary));
    const note = { id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: FALLBACK_SOURCE, form: 'notice', summary: `${routeLabel(plan.current)} → ${routeLabel(plan.primary)}` } };
    if (deliver === 'steer') agent.steer(note);
    else afterFailure.set(agent.session.id, note);
    const reason = why === 'refusal' || why === 'empty' ? why : 'request failed';
    console.log(`subagent-models: sub-agent ${agent.session.id} fell back from ${plan.current.provider}/${plan.current.model} to ${plan.primary.provider}/${plan.primary.model} (${reason})`);
    audit(`A sub-agent on ${routeLabel(plan.current)} ${reason === 'refusal' ? 'declined its task' : reason === 'empty' ? 'gave no answer' : 'could not answer'}; it continues on ${routeLabel(plan.primary)}`, rootOf(store.get(), agent.session.id, agent.session.header?.parentSession));
  }

  // A refusal or an empty answer: the turn is closing, so steer it on.
  ctx.on('agent/turn-stopping', async (payload) => {
    const { agent, turn, signal } = payload ?? {};
    if (signal?.aborted) return;
    try {
      const plan = fallbackPlan(agent);
      if (!plan) return;
      const events = agent.session.snapshotEvents?.() ?? [];
      const why = declineOf(events, turn);
      if (why) fallBack(agent, plan, why);
    } catch (e) { console.error(`subagent-models: fallback: ${e?.message ?? e}`); }
  });

  // A request the chosen route rejects for good (other policies first: a retry wins).
  ctx.on('agent/request-error', async (payload, next) => {
    const action = await next();
    if (action?.kind === 'retry') return action;
    const { agent, failure, signal } = payload ?? {};
    if (signal?.aborted || !isTerminalFailure(failure)) return action;
    try {
      const plan = fallbackPlan(agent);
      // The turn fails as it would have; once the agent is idle, the note starts a new turn on the chat's model.
      if (plan) fallBack(agent, plan, failure.code || failure.message || 'error', 'after-failure');
    } catch (e) { console.error(`subagent-models: fallback: ${e?.message ?? e}`); }
    return action;
  }, { prepend: true });
  // Delivered in the same tick the agent goes idle, before dsh settles the sub-agent as failed.
  ctx.on('agent/status', ({ agent, status }) => {
    const id = agent?.session?.id;
    if (status !== 'idle' || !id || !afterFailure.has(id)) return;
    const note = afterFailure.get(id);
    afterFailure.delete(id);
    try { agent.followup(note); } catch (e) { console.error(`subagent-models: fallback: ${e?.message ?? e}`); }
  });
  ctx.on('agent/disposed', ({ agent }) => { if (agent?.session?.id) afterFailure.delete(agent.session.id); });

  /** What a session knows without waking its agent. */
  async function lookup(sessionId) {
    const live = service('agents')?.get?.(sessionId);
    // With the live setting, no Session carries a policy dsh reads.
    const legacy = !liveSetting();
    if (live?.session) return { header: live.session.header, parent: agentRoute(live), agent: live, policy: legacy ? (await policyHandle().catch(() => null))?.stateOf(live.session) ?? null : null };
    try {
      const inspection = await inspectSession(ctx, sessionId, AbortSignal.timeout(5000));
      return { header: inspection.meta, parent: loggedRoute(inspection.events), agent: null, policy: legacy ? policyOf(inspection.events) : null };
    } catch { return { header: null, parent: null, agent: null, policy: null }; }
  }

  async function state(sessionId) {
    if (!validId(sessionId)) throw error('Pass ?sessionId=.');
    const known = await lookup(sessionId);
    const parent = known.parent ?? defaultRoute();
    const readOnly = isChild(known.header);
    const data = store.get();
    const choice = own(data.sessions, readOnly ? rootOf(data, sessionId, known.header?.parentSession) : sessionId) ?? null;
    const routes = offeredRoutes(await allRoutes(), parent).map((r) => ({ ...r, allowed: !known.policy || known.policy.some((p) => same(p, r)) }));
    return { routes, parent, readOnly, fixed: Boolean(known.policy), choice: { enabled: Boolean(choice?.enabled), provider: choice?.provider ?? null, model: choice?.model ?? null } };
  }

  async function act(body) {
    const { sessionId } = body;
    if (!validId(sessionId)) throw error('sessionId is required.');
    if (typeof body.enabled !== 'boolean') throw error('enabled must be true or false.');
    const known = await lookup(sessionId);
    if (isChild(known.header)) throw error('A sub-agent uses the choice of the chat that started it.', 409);
    if (!body.enabled) {
      const prior = own(store.get().sessions, sessionId);
      store.update((data) => { data.sessions[sessionId] = { enabled: false, provider: prior?.provider ?? null, model: prior?.model ?? null, at: Date.now() }; });
      if (prior?.enabled) audit('Switched off sub-agents on another model for a chat', sessionId);
      return state(sessionId);
    }
    const route = { provider: body.provider, model: body.model };
    const all = await allRoutes();
    const parent = known.parent ?? defaultRoute();
    const offered = offeredRoutes(all, parent).find((r) => same(r, route));
    if (!offered) throw error('That model is not offered for sub-agents of this chat.');
    const live = liveSetting();
    if (live) {
      await authorize(policyRoutes(all, parent));
      if (!liveAllows(live, route)) throw error(`Settings > Plugins > Subagent does not allow ${offered.name}. Allow it there, then pick again.`, 409);
      store.update((data) => { data.sessions[sessionId] = { enabled: true, provider: route.provider, model: route.model, name: offered.name, at: Date.now() }; });
      audit(`Switched on sub-agents on ${offered.providerName} / ${offered.name} for a chat`, sessionId);
      return state(sessionId);
    }
    // A session that exists gets its policy now; one that does not yet, when its agent is created.
    let agent = known.agent;
    if (!agent && known.header) {
      const resolved = await sc.resolveAgent(sessionId);
      if (resolved?.agent) agent = resolved.agent;
    }
    if (agent) {
      if (isChild(agent.session.header)) throw error('A sub-agent uses the choice of the chat that started it.', 409);
      const policy = await ensurePolicy(agent);
      if (policy && !policy.some((r) => same(r, route))) throw error(`This chat already has a fixed list of sub-agent models (set when it started, for example by Settings > Plugins > Subagent), and ${offered.name} is not on it. Start a new chat to use it.`, 409);
    }
    store.update((data) => { data.sessions[sessionId] = { enabled: true, provider: route.provider, model: route.model, name: offered.name, at: Date.now() }; });
    audit(`Switched on sub-agents on ${offered.providerName} / ${offered.name} for a chat`, sessionId);
    return state(sessionId);
  }

  const route = (path, methods, handler) => ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: async (request) => {
    try {
      if (request.method === 'POST') {
        // Changes only from the harness page itself (the gate checks the origin too).
        if (request.headers.get('x-harness') !== '1') throw error('Use the harness page to change this.', 403);
        const origin = request.headers.get('origin');
        if (origin && origin !== new URL(request.url).origin && request.headers.get('sec-fetch-site') === 'cross-site') throw error('Cross-site request refused.', 403);
      }
      const raw = request.method === 'POST' ? await request.text() : '';
      if (Buffer.byteLength(raw) > MAX_BODY) throw error('Request is too large.', 413);
      return json(await handler(raw ? JSON.parse(raw) : {}, request));
    } catch (e) { return json({ error: e instanceof SyntaxError ? 'Invalid JSON.' : e.message }, e.status ?? 400); }
  } });
  route(STATE_PATH, ['GET'], (_b, req) => state(new URL(req.url).searchParams.get('sessionId')));
  route(ACT_PATH, ['POST'], act);
  ctx.effect?.(() => () => { names.clear(); cache = null; });
}
