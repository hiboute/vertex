/**
 * Start the voice service from the Voice page, as the Studio starts ComfyUI: the Spark Console
 * recipe VOICE_RECIPE (default `voice-qwen4`, a recipe of the console's presets) brings
 * up Voicebox and Parakeet on the Sparks the recipe names when they are down, then a text model
 * beside them as route `spark` (Translate and Write it for me).
 *
 *   GET  /api/voice-studio/power   { canStart, recipe, voicebox, parakeet, llm, job, error }
 *   POST /api/voice-studio/power   { action: 'start' } -> console POST /api/control
 *                                  { action: 'preset', preset }: 202 { job } or the console's 409
 *
 * Route: SPARK_CONSOLE_URL. Token: SPARK_CONSOLE_TOKEN (the Sparks' SWITCH_TOKEN), plus the
 * Access service token (SPARK_CONSOLE_ACCESS_ID/_SECRET) when set. The token never reaches a
 * browser: only this Host half calls the console.
 */

export const DEFAULT_RECIPE = 'voice-qwen4';
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function powerEnabled(env = process.env) {
	return Boolean(env.SPARK_CONSOLE_URL && env.SPARK_CONSOLE_TOKEN);
}

export function recipeId(env = process.env) {
	return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(env.VOICE_RECIPE ?? '') ? env.VOICE_RECIPE : DEFAULT_RECIPE;
}

/** The parts of the console's GET /api/control the Voice page shows. */
export function powerView(control, recipe = DEFAULT_RECIPE) {
	const presets = Array.isArray(control?.presets) ? control.presets : [];
	const find = (id) => presets.find((p) => p?.id === id) ?? null;
	const svc = (id) => {
		const p = find(id);
		return p ? (['ready', 'loading', 'off'].includes(p.state) ? p.state : 'off') : 'unknown';
	};
	const r = find(recipe);
	const jobs = Array.isArray(control?.jobs) ? control.jobs : [];
	const mine = jobs.filter((j) => j?.ref?.preset === recipe).sort((a, b) => (b.started ?? 0) - (a.started ?? 0))[0] ?? null;
	// Any other model change on the recipe's Spark (a switch, a drain) holds it: a start waits for it.
	const other = jobs.find((j) => j?.state === 'running' && j !== mine && j?.ref?.preset !== recipe && r?.nodes?.[0] && (j.nodes ?? []).includes(r.nodes[0])
		&& !['download', 'copy', 'verify', 'delete', 'bench'].includes(j.kind)) ?? null;
	const route = (control?.routes?.routes ?? []).find((x) => x?.name === (r?.route ?? 'spark')) ?? null;
	return {
		canStart: Boolean(control?.enabled !== false && r && r.available !== false),
		recipe: r ? { id: r.id, label: r.label, node: r.nodes?.[0] ?? null, available: r.available !== false, missing: (r.missing ?? []).map((m) => `${m.model} on ${m.node}`) } : { id: recipe, label: recipe, node: null, available: false, missing: [] },
		voicebox: svc('voice-voicebox'),
		parakeet: svc('voice-parakeet'),
		llm: route ? { route: route.name, node: route.node, label: route.label || '', live: route.live ?? null } : null,
		job: mine ? { id: mine.id, state: mine.state, title: mine.title ?? '', detail: mine.detail ?? '', progress: typeof mine.progress === 'number' ? mine.progress : null, started: mine.started ?? null, finished: mine.finished ?? null } : null,
		busy: other ? { title: other.title ?? 'A model change', detail: other.detail ?? '' } : null,
	};
}

export function createPower({ env = process.env, fetchImpl = fetch } = {}) {
	const root = String(env.SPARK_CONSOLE_URL ?? '').replace(/\/+$/, '');
	const recipe = recipeId(env);
	const headers = (extra = {}) => {
		const h = { accept: 'application/json', 'user-agent': 'vertex-harness-voice/1', authorization: `Bearer ${env.SPARK_CONSOLE_TOKEN ?? ''}`, ...extra };
		if (env.SPARK_CONSOLE_ACCESS_ID && env.SPARK_CONSOLE_ACCESS_SECRET) {
			h['cf-access-client-id'] = env.SPARK_CONSOLE_ACCESS_ID;
			h['cf-access-client-secret'] = env.SPARK_CONSOLE_ACCESS_SECRET;
		}
		return h;
	};
	const call = async (path, init, timeoutMs) => {
		let response;
		try {
			response = await fetchImpl(`${root}${path}`, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
		} catch (error) {
			throw fail(`The Spark Console could not be reached: ${error?.message ?? error}`, 503);
		}
		const text = await response.text();
		let data;
		try { data = text ? JSON.parse(text) : {}; } catch {
			throw fail(`The Spark Console answered ${response.status}${/cloudflareaccess|<html/i.test(text) ? ': Cloudflare Access did not let the harness through' : ''}.`, 503);
		}
		return { status: response.status, data };
	};
	return {
		recipe,
		async state() {
			const { status, data } = await call('/api/control', { headers: headers() }, 20_000);
			if (status !== 200) throw fail(data?.error ?? `The Spark Console answered ${status}.`, 503);
			return powerView(data, recipe);
		},
		/** Start the recipe: { status, data } as the console answered (202 { job }, 409 { error }). */
		async start() {
			const { status, data } = await call('/api/control', { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify({ action: 'preset', preset: recipe }) }, 60_000);
			return { status, data };
		},
	};
}
