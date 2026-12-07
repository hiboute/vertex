/**
 * Steel browser, the half a person's dsh needs: it watches the agent's Steel
 * tool calls (the mark /api/steel-browser/activity answers with), gives each
 * chat its own browser and tells the agent how a person takes over.
 *
 * The panel backend (every other /api/steel-browser/* route) is panel.js;
 * `apply` hosts it here as well, and gate/steel.mjs hosts this `apply` for
 * authenticated humans: reusable operator credentials stay in the root
 * gateway. See README.md for the route contract.
 */

import { randomUUID } from 'node:crypto';
import { createPanel, normalizeBase, chatBrowser } from './panel.js';

export {
	createSteel, chatBrowser, steelIdFor, cdpEndpoint, openCdp, createObserverCast, createCast, jpegSize, validInput, normalizeUrl,
	STATE_PATH, STREAM_PATH, INPUT_PATH, INSPECT_PATH, OPEN_PATH, SESSION_PATH, CONTROL_PATH, WORK_PATH,
} from './panel.js';

/** Cordis services: the authenticated Fetch route table, and the tools an agent sees (for HUMAN_NOTE). */
export const inject = ['connection', 'tools'];

/** Steel's own viewer, linked from the tab when set (STEEL_VIEWER_URL, e.g. https://steel.example.com/). */
const VIEWER_URL = (process.env.STEEL_VIEWER_URL ?? '').trim() || null;
export const ACTIVITY_PATH = '/api/steel-browser/activity';

const SESSION_ID = /^[\w.:-]{1,200}$/;
/** An MCP tool from a connector whose name says Steel: `mcp__steel-browser__browser_navigate`. */
export const STEEL_TOOL = /^mcp__([A-Za-z0-9_-]*steel[A-Za-z0-9_-]*)__((?:browser|web)_[a-z_]+)$/i;
const NOTE_SOURCE = 'vertex-steel-browser';
/**
 * What a chat with Steel browser tools is told once (again after a compaction):
 * in Vertex the person watches and takes control in the sidebar, so the Steel
 * MCP's Google-gated live URL is not the way to hand over a login.
 */
export const HUMAN_NOTE = 'Vertex: if the Steel browser tab is available in the right sidebar (the browser panel of the Mac and iPad apps), the person can watch this chat\'s Steel browser live there. For a login, 2FA or CAPTCHA, call browser_request_human so that tab shows the handoff, then ask them to open the tab and use Take control. Wait with browser_wait_human (or poll) and continue once they are done. In a run nobody is watching (a scheduled task), report what needs a person instead of waiting long. Do not offer the Google-gated live URL as the main path.';
/** Whether an agent's visible tools include a Steel browser_* tool. */
export function hasSteelBrowser(definitions) {
	return Array.isArray(definitions) && definitions.some((d) => { const m = STEEL_TOOL.exec(typeof d?.name === 'string' ? d.name : ''); return m !== null && m[2].startsWith('browser_'); });
}

/** The variables a person sets to use the tab. */
export const SETUP_VARS = ['STEEL_API_URL'];

/**
 * What the Client half shows while Steel is not configured: nothing inside
 * Vertex (HARNESS_USER is set, and the gate decides who gets the tab), the
 * missing variables in a dsh of one's own.
 */
export function setupOf(env = process.env) {
	if (env.HARNESS_USER) return {};
	const setup = SETUP_VARS.filter((name) => !env[name]);
	return setup.length ? { setup } : {};
}

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 * @param config - optional `{ steelApiUrl }`; the STEEL_API_URL environment
 *   variable otherwise. Tests pass a stub Steel there.
 */
export function apply(ctx, config = {}) {
	const apiUrl = normalizeBase(config?.steelApiUrl ?? process.env.STEEL_API_URL ?? '');
	const enabled = apiUrl !== null;

	/** sessionId → { at, tool, url, steel } (the last Steel tool call seen in that session). */
	const used = new Map();
	const schemaOf = (name) => {
		if (!name) return undefined;
		try { return ctx.tools?.schemas?.().find((tool) => tool?.name === name); } catch { return undefined; }
	};
	if (enabled) {
		// A chat (chat mode) keeps the Steel MCP tools, so asking a chat to use
		// the Steel browser works and its sidebar tab shows that browser. Only
		// here, where STEEL_API_URL reaches this dsh (admins).
		ctx.inject?.(['vertexChatTools'], (inner) => {
			inner.effect(() => inner.vertexChatTools.allow((name) => STEEL_TOOL.test(name)));
		});
		// One browser per chat: a Steel browser tool called without a session
		// gets denied once, with the session name this chat must use. Tool
		// arguments are frozen by then, so they cannot be filled in here.
		ctx.on('tools/pre-execute', async (exec, next) => {
			try {
				const m = STEEL_TOOL.exec(typeof exec?.name === 'string' ? exec.name : '');
				// dsh hands a schema to inner (PTC) calls only: else read the tool's own.
				const props = (exec?.schema ?? schemaOf(m?.[0]))?.parameters?.properties;
				const args = exec?.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
				const chat = chatOf(exec?.agent);
				if (m !== null && m[2].startsWith('browser_') && props && 'session_id' in props
					&& chat !== null && !args.session_id && !args.profile) {
					const name = chatBrowser(chat);
					return {
						kind: 'deny',
						reason: `Each chat has its own Steel browser. Call ${m[2]} again with session_id: "${name}", and pass session_id: "${name}" on every Steel browser_* call in this chat.`,
					};
				}
			} catch { /* a guard never breaks a tool call */ }
			return next();
		});
		ctx.on('tools/result', (exec, result) => {
			try {
				const name = typeof exec?.name === 'string' ? exec.name : '';
				const m = STEEL_TOOL.exec(name);
				const sessionId = exec?.agent?.id ?? exec?.agent?.session?.id;
				if (m === null || typeof sessionId !== 'string') return;
				const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
				const url = typeof args.url === 'string' ? args.url.slice(0, 2000) : undefined;
				const steelId = steelIdOf(result);
				// A subagent's browsing shows in the session that started it too.
				const parent = exec.agent?.session?.meta?.parentSession;
				for (const id of new Set([sessionId, typeof parent === 'string' ? parent : sessionId])) {
					const previous = used.get(id);
					used.delete(id);
					// The browser's MCP name: asked for, else the one the MCP chose
					// (default-<hash> when the agent named none), for the tab to find.
					const key = args.profile ?? args.session_id ?? steelNameOf(result);
					used.set(id, { at: Date.now(), tool: m[2], url: url ?? previous?.url, steel: steelId ?? previous?.steel,
						key: typeof key === 'string' && key ? key : previous?.key });
				}
				while (used.size > 500) used.delete(used.keys().next().value);
			} catch { /* an observer never breaks a tool call */ }
		});
		// STEEL_API_URL reaches admins' dsh only (plugin.json), so this runs for
		// admins. A main agent that can use Steel browser tools gets HUMAN_NOTE
		// once; a compaction may drop it, so it is given again after one.
		const noted = new Set();
		ctx.on('session/event', (session, event) => { if (String(event?.type).startsWith('compaction/')) noted.delete(session?.meta?.id ?? session?.id); });
		ctx.on('agent/disposed', ({ agent } = {}) => { noted.delete(agent?.session?.id); });
		ctx.on('agent/pre-step', async (payload, next) => {
			const decision = await next();
			try {
				const agent = payload?.agent;
				const header = agent?.session?.header;
				const id = agent?.session?.id ?? header?.id;
				// A sub-agent cannot talk to the person: its chat's main agent hands over.
				if (typeof id !== 'string' || noted.has(id) || header?.parentSession || (header?.delegationDepth ?? 0) > 0) return decision;
				if (payload.signal?.aborted || decision?.kind === 'reject' || !Array.isArray(decision?.messages)) return decision;
				if (!hasSteelBrowser(ctx.tools?.definitions?.(agent))) return decision;
				noted.add(id);
				while (noted.size > 2000) noted.delete(noted.keys().next().value);
				const text = `${HUMAN_NOTE} ${sessionNote(id)}`;
				const message = Object.freeze({ id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: NOTE_SOURCE, form: 'snapshot', sections: [{ name: NOTE_SOURCE, text }] } });
				return { ...decision, messages: [...decision.messages, message] };
			} catch {
				return decision; // a note never stops a step
			}
		}, { prepend: true });
	}

	// The panel backend. In a dsh the mark is the one seen above; the gate, which
	// sees no tool call, passes its own reader (config.activity).
	const panel = createPanel({
		apiUrl: apiUrl ?? '',
		headers: config.headers ?? {},
		resolve: config.resolve ?? undefined,
		viewerUrl: VIEWER_URL,
		activity: config.activity ?? ((sessionId) => used.get(sessionId) ?? null),
	});
	ctx.effect(() => () => panel.stop(), 'steel-browser: casts');
	const [state, ...others] = panel.routes;
	// The gate's module passes its own steelApiUrl and answers for Vertex: no setup tab there.
	const own = !(config && 'steelApiUrl' in config);
	ctx.connection.fetch.register(enabled || !own ? state : { ...state, fetch: async () => json({ enabled: false, ...setupOf() }) });
	if (!enabled) return;
	// The background tab opener only needs the last tool mark. Keep browser
	// discovery and live-details polling confined to a visible browser tab.
	ctx.connection.fetch.register({
		path: ACTIVITY_PATH, methods: ['GET'], requestBody: 'buffered',
		fetch: async (request) => {
			const id = new URL(request.url).searchParams.get('sessionId') ?? '';
			return json({enabled:true,used:SESSION_ID.test(id)?used.get(id)??null:null});
		},
	});
	for (const route of others) ctx.connection.fetch.register(route);
}

/** The chat a tool call belongs to: a subagent counts as its parent's chat. */
function chatOf(agent) {
	const parent = agent?.session?.meta?.parentSession;
	if (typeof parent === 'string' && parent) return parent;
	const id = agent?.session?.id ?? agent?.id;
	return typeof id === 'string' && id ? id : null;
}

/** The Steel session id a Steel MCP tool reported (browser_navigate's steel_session_id). */
export function steelIdOf(result) {
	return fieldOf(result, 'steel_session_id');
}

/** The Steel MCP's name for the browser a result came from (`session_id`), if it says. */
export function steelNameOf(result) {
	return fieldOf(result, 'session_id');
}

/** What a chat's agent is told about its own browser, with HUMAN_NOTE. */
export function sessionNote(chat) {
	const name = chatBrowser(chat);
	return `This chat has its own Steel browser: pass session_id: "${name}" on every Steel browser_* call (unless you use a saved profile).`;
}

/**
 * A string field of a Steel MCP result. The text is the tool's JSON, or that
 * JSON wrapped as a string (`{"result": "{\"steel_session_id\": ...}"}`, the
 * MCP's structured form), so it is read at any depth of escaping.
 */
function fieldOf(result, field) {
	const blocks = Array.isArray(result?.content) ? result.content : [];
	const pattern = new RegExp(`\\\\*"${field}\\\\*"\\s*:\\s*\\\\*"([\\w.:-]{1,200})\\\\*"`);
	for (const block of blocks) {
		if (block?.type !== 'text' || typeof block.text !== 'string') continue;
		const m = pattern.exec(block.text);
		if (m) return m[1];
	}
	return undefined;
}

function json(body, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
