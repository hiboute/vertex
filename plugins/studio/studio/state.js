/**
 * The studio as the Spark Console reports it (GET /api/studio), cached STATE_TTL_MS, and
 * studio_start / studio_stop through POST /api/control.
 */
import { httpError } from './jobs.js';

const STATE_TTL_MS = 3_000;

/**
 * Starting or stopping the studio changes what the Sparks serve for everyone:
 * one line the gate turns into an audit record (gate/audit.mjs). Never throws.
 */
function audit(action, status, data) {
	const what = action === 'studio_start' ? 'Started the studio (ComfyUI)' : 'Stopped the studio';
	const detail = status >= 400 ? `${what}: refused, ${String(data?.error ?? status)}` : data?.already ? `${what}: it already was` : what;
	try { console.log(`[audit] ${JSON.stringify({ kind: 'studio', detail: detail.slice(0, 400) })}`); } catch { /* reporting must not stop the action */ }
}

/**
 * The studio as the console reports it, cached, plus start/stop.
 * @param consoleClient - createStudioConsole()
 */
export function createStudio(consoleClient, { ttlMs = STATE_TTL_MS } = {}) {
	let cached = null;
	let inflight = null;
	const state = async () => {
		if (cached !== null && Date.now() - cached.at < ttlMs) return cached.body;
		inflight ??= (async () => {
			try {
				const body = slimState(await consoleClient.state());
				cached = { at: Date.now(), body };
				return body;
			} finally {
				inflight = null;
			}
		})();
		return inflight;
	};
	const control = async (action, extra) => {
		if (!consoleClient.canAct) throw httpError(503, 'SPARK_CONSOLE_TOKEN is not set on the harness.');
		const { status, data } = await consoleClient.control(action, extra);
		cached = null;
		audit(action, status, data);
		// 409 { error, reason }: the console cannot start or stop now; its text is shown as is.
		if (status >= 400 && status !== 409) throw httpError(502, data?.error ?? `The Spark Console answered ${status}.`);
		return { status, data };
	};
	return {
		state,
		forget: () => { cached = null; },
		/** Console answer: 202 { ok, job } when starting, 200 { ok, already } when ready. */
		start: (drain = true) => control('studio_start', { drain: drain !== false }),
		stop: () => control('studio_stop'),
	};
}

/** The console's GET /api/studio. */
export function slimState(s) {
	const fb = s?.fallback;
	return {
		state: ['off', 'starting', 'ready', 'stopping', 'restoring'].includes(s?.state) ? s.state : 'unknown',
		node: s?.node ?? null,
		since: s?.since ?? null,
		lastUsed: s?.last_used ?? null,
		idleStopMin: s?.idle_stop_min ?? null,
		job: s?.job ?? null,
		error: s?.error ?? '',
		// none | moved_route | fallback | stopped: what starting the studio did to the LLM.
		plan: s?.plan ?? '',
		why: s?.why ?? '',
		note: s?.note ?? '',
		manual: s?.manual === true,
		comfy: s?.comfy ?? null,
		prev: Array.isArray(s?.prev) ? s.prev.map((p) => ({ label: p?.label ?? '', nodes: p?.nodes ?? [], route: p?.route ?? null })) : [],
		movedRoutes: s?.moved_routes && typeof s.moved_routes === 'object' ? s.moved_routes : {},
		fallback: fb ? { id: fb.id ?? null, label: fb.label ?? '', node: fb.node ?? null, nodes: fb.nodes ?? [], state: fb.state ?? null, error: fb.error ?? '' } : null,
		queue: { running: s?.queue?.running ?? 0, pending: s?.queue?.pending ?? 0 },
		// The ComfyUIs jobs can go to (a second one on node-2 in Studio mode), and that second one's state.
		workers: Array.isArray(s?.workers) ? s.workers.map((w) => ({ node: w?.node ?? '', path: w?.path ?? '', state: w?.state ?? '', queue: { running: w?.queue?.running ?? 0, pending: w?.queue?.pending ?? 0 } })) : null,
		second: s?.second ? { node: s.second.node ?? '', state: s.second.state ?? '', error: s.second.error ?? '' } : null,
		// One job on both Sparks (DGX Monarch): its own ComfyUI, not one of the workers.
		pair: s?.pair ? { node: s.pair.node ?? '', state: s.pair.state ?? '', error: s.pair.error ?? '', path: s.pair.path ?? '', queue: { running: s.pair.queue?.running ?? 0, pending: s.pair.queue?.pending ?? 0 } } : null,
		// The prompt helpers the console loads on demand (prompters.py): id, label, node, state.
		prompters: Array.isArray(s?.prompters) ? s.prompters.map((p) => ({ id: p?.id ?? '', label: p?.label ?? '', node: p?.node ?? '', state: p?.state ?? 'off', vision: p?.vision === true, error: p?.error ?? '' })) : [],
		settings: s?.settings ?? null,
	};
}

/**
 * Is the chat's model away because of the studio? With plan "fallback" the
 * `spark` route has no model until the fallback serves (about 10 minutes);
 * with plan "stopped" there is none until the studio stops.
 */
export function llmAway(state) {
	if (!state || !['starting', 'ready'].includes(state.state)) return false;
	if (state.plan === 'stopped') return true;
	if (state.plan === 'fallback') return state.fallback?.state !== 'ready';
	return false;
}

