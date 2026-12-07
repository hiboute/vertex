/**
 * spark-console: Host half of the Sparks panel (left sidebar).
 *
 * The Spark Console runs on the first Spark, usually
 * behind a tunnel. This half is the only part that talks to it, server side,
 * so the browser never needs a login to the console's host and the console
 * token never reaches the browser:
 *
 *   GET  /api/spark-console/state  both Sparks in one compact answer: memory,
 *        GPU, live throughput, what each slot serves and under which route
 *        (`spark`, `jev`), the engine's loading step, running and recent
 *        jobs, and the recipes each Spark can start. Cached STATE_TTL_MS.
 *   POST /api/spark-console/act    { action, ... } for the few actions the
 *        panel offers (ACTIONS below), passed to the console's POST
 *        /api/control with the console token.
 *   GET  /api/spark-console/log?job=  the job's log lines (console job_log).
 *
 * Route to the console: SPARK_CONSOLE_URL, with no default. Cloudflare Access
 * may admit the host's own addresses on that app; the console itself still wants its control token for
 * every change, SPARK_CONSOLE_TOKEN (the console's SWITCH_TOKEN). When SPARK_CONSOLE_ACCESS_ID/_SECRET are
 * set (an Access service token), they are sent too, so the route can move to
 * a service token without a code change.
 *
 * Who gets it: in Vertex, admins only. The gate hands SPARK_CONSOLE_URL and
 * the token to an admin's dsh alone (gate/users.mjs); in any other dsh the
 * routes answer 404 and `GET /api/spark-console/enabled` says false, so the
 * Client half registers no sidebar row. In a dsh of one's own (no
 * HARNESS_USER), `enabled` also names the missing variables (`setup`), and
 * the Client half shows a page that asks for them.
 */

/** Cordis services: the authenticated Fetch route table. */
export const inject = ['connection'];

export const STATE_PATH = '/api/spark-console/state';
export const ACT_PATH = '/api/spark-console/act';
export const LOG_PATH = '/api/spark-console/log';
export const ENABLED_PATH = '/api/spark-console/enabled';
export const LIBRARY_PATH = '/api/spark-console/library';
export const SEARCH_PATH = '/api/spark-console/hub/search';
export const MODEL_PATH = '/api/spark-console/hub/model';

/** A console answer is reused this long (the panel polls every 4 s while visible). */
const STATE_TTL_MS = 2_500;
/** Jobs shown: every running one, then the newest finished ones up to this many. */
const RECENT_JOBS = 6;
const JOB_ID = /^[\w-]{1,64}$/;
const NAME = /^[\w.:@/+-]{1,200}$/;
/** A Hugging Face repo id, as the console checks it (control.py REPO_RE). */
export const REPO = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/;
/** A file pattern of a partial download (control.py INCLUDE_RE). */
const GLOB = /^(?!.*\.\.)[\w*?[\]][\w.*?[\]/+-]{0,159}$/;
/** The library view is reused this long (On Device polls it every 15 s while open). */
const LIBRARY_TTL_MS = 10_000;
/** Hugging Face answers are reused this long. */
const HUB_TTL_MS = 5 * 60_000;
const HUB_BASE = 'https://huggingface.co';
const README_MAX = 64 * 1024;

/**
 * The actions the panel may send, each with the fields it may carry. Anything
 * else (delete, reboot, downloads, raw container actions) stays on the console.
 */
export const ACTIONS = {
	preset: ['preset', 'node', 'route'],
	launch: ['model', 'placement', 'route'],
	stop_serving: ['node'],
	job_cancel: ['job'],
	job_dismiss: ['job'],
	refresh: [],
	// The model hub: a download from Hugging Face (whole repo, or the files of one quant),
	// a copy to the other Spark, a check of the copy on disk, and Delete, which the console
	// refuses unless `confirm` is the model's name (the page asks for it to be typed).
	download: ['repo', 'revision', 'node', 'label'],
	copy: ['model', 'to'],
	verify: ['model', 'node'],
	library_delete: ['model', 'node'],
};
/** Fields that are lists of names, per action. */
const LISTS = { download: { include: GLOB, copy_to: NAME } };

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
	const on = enabled();
	ctx.connection.fetch.register({
		path: ENABLED_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => json({ enabled: on, ...(on ? {} : setupOf()) }),
	});
	if (!on) return;
	const console_ = createConsole();
	let cached = null;
	let inflight = null;

	const state = async () => {
		if (cached !== null && Date.now() - cached.at < STATE_TTL_MS) return cached.body;
		inflight ??= (async () => {
			try {
				const [cluster, control] = await Promise.all([console_.get('/api/cluster'), console_.get('/api/control')]);
				// What each job works on rides beside the summary (which the gate shares, unchanged),
				// so the hub can show a download's progress in the model's own row.
				const body = { ...summarize(cluster, control), jobRefs: jobRefs(control) };
				cached = { at: Date.now(), body };
				return body;
			} finally {
				inflight = null;
			}
		})();
		return inflight;
	};

	ctx.effect(() => () => {
		cached = null;
	}, 'spark-console: state cache');

	ctx.connection.fetch.register({
		path: STATE_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => {
			try {
				return json({ ...(await state()), controls: console_.canAct, consoleUrl: (process.env.SPARK_CONSOLE_URL ?? '').replace(/\/+$/, '') || null });
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	ctx.connection.fetch.register({
		path: ACT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			const checked = checkAction(body);
			if (checked.error) return json({ error: checked.error }, 400);
			if (!console_.canAct) return json({ error: 'SPARK_CONSOLE_TOKEN is not set on the harness.' }, 503);
			try {
				const { status, data } = await console_.post(checked.body);
				cached = null;
				return json(data, status);
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	ctx.connection.fetch.register({
		path: LOG_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const job = new URL(request.url).searchParams.get('job') ?? '';
			if (!JOB_ID.test(job)) return json({ error: 'Pass ?job=.' }, 400);
			if (!console_.canAct) return json({ error: 'SPARK_CONSOLE_TOKEN is not set on the harness.' }, 503);
			try {
				const { status, data } = await console_.post({ action: 'job_log', job });
				return json(status === 200 ? { lines: logLines(data) } : data, status);
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	// On Device: the console's library view (what is on each Spark's disk, the recipes using
	// each model, when it last served, what Delete would refuse).
	let library = null;
	ctx.connection.fetch.register({
		path: LIBRARY_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const fresh = new URL(request.url).searchParams.has('fresh');
			try {
				if (fresh || library === null || Date.now() - library.at > LIBRARY_TTL_MS) {
					library = { at: Date.now(), body: summarizeLibrary(await console_.get('/api/library')) };
				}
				return json(library.body);
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});

	// Discover: Hugging Face, read by the harness (metadata only, no token).
	const hub = createHub();
	ctx.connection.fetch.register({
		path: SEARCH_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const p = new URL(request.url).searchParams;
			try {
				return json(await hub.search({ q: p.get('q') ?? '', sort: p.get('sort') ?? '', task: p.get('task') ?? '' }));
			} catch (error) {
				return json({ error: messageOf(error) }, 502);
			}
		},
	});
	ctx.connection.fetch.register({
		path: MODEL_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const repo = new URL(request.url).searchParams.get('repo') ?? '';
			if (!REPO.test(repo)) return json({ error: 'Pass ?repo=org/name.' }, 400);
			try {
				return json(await hub.model(repo));
			} catch (error) {
				return json({ error: messageOf(error) }, error?.status === 404 ? 404 : 502);
			}
		},
	});
}

/** The gate passes SPARK_CONSOLE_URL to admins' dsh only. */
export function enabled(env = process.env) {
	return Boolean(env.SPARK_CONSOLE_URL);
}

/** The variables a person sets to use the panel. */
export const SETUP_VARS = ['SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN'];

/**
 * What the Client half shows in place of the panel while the console is not
 * configured: nothing inside Vertex (HARNESS_USER is set, and the gate decides
 * who gets the panel), the missing variables in a dsh of one's own.
 */
export function setupOf(env = process.env) {
	if (env.HARNESS_USER) return {};
	const setup = SETUP_VARS.filter((name) => !env[name]);
	return setup.length ? { setup } : {};
}

/** Keep only the fields an action may carry, and check their shape. */
export function checkAction(body) {
	const action = typeof body?.action === 'string' ? body.action : '';
	const fields = ACTIONS[action];
	if (fields === undefined) return { error: `Unknown action. Allowed: ${Object.keys(ACTIONS).join(', ')}.` };
	const out = { action };
	for (const field of fields) {
		const value = body[field];
		if (value === undefined || value === null || value === '') continue;
		if (typeof value !== 'string' || !NAME.test(value)) return { error: `${field} must be a name.` };
		out[field] = value;
	}
	for (const [field, shape] of Object.entries(LISTS[action] ?? {})) {
		const value = body[field];
		if (value === undefined || value === null) continue;
		if (!Array.isArray(value) || value.length > 16 || !value.every((v) => typeof v === 'string' && shape.test(v))) return { error: `${field} must be a list of names.` };
		if (value.length > 0) out[field] = value;
	}
	if (action === 'library_delete') {
		const confirm = typeof body.confirm === 'string' ? body.confirm : '';
		if (confirm === '' || confirm.length > 200 || /[\u0000-\u001f]/.test(confirm)) return { error: 'Type the model name to confirm.' };
		out.confirm = confirm;
	}
	if (action === 'download' && (out.repo === undefined || !REPO.test(out.repo))) return { error: 'repo must be a Hugging Face model id like Qwen/Qwen3-8B.' };
	if (['copy', 'verify', 'library_delete'].includes(action) && out.model === undefined) return { error: 'model is required.' };
	if (action === 'preset' && out.preset === undefined) return { error: 'preset is required.' };
	if (action === 'launch' && out.model === undefined) return { error: 'model is required.' };
	if (action.startsWith('job_') && (out.job === undefined || !JOB_ID.test(out.job))) return { error: 'job is required.' };
	return { body: out };
}

/** The console client: base URL, token, optional Access service token. */
export function createConsole({
	base = process.env.SPARK_CONSOLE_URL ?? '',
	token = process.env.SPARK_CONSOLE_TOKEN ?? '',
	accessId = process.env.SPARK_CONSOLE_ACCESS_ID ?? '',
	accessSecret = process.env.SPARK_CONSOLE_ACCESS_SECRET ?? '',
	fetchImpl = globalThis.fetch,
} = {}) {
	const root = base.replace(/\/+$/, '');
	const headers = (extra = {}) => {
		const h = { accept: 'application/json', 'user-agent': 'deepseek-harness-spark-console/1', ...extra };
		if (token) h.authorization = `Bearer ${token}`;
		if (accessId && accessSecret) {
			h['cf-access-client-id'] = accessId;
			h['cf-access-client-secret'] = accessSecret;
		}
		return h;
	};
	const read = async (response, path) => {
		const text = await response.text();
		let data;
		try {
			data = JSON.parse(text);
		} catch {
			// Cloudflare Access answers a sign-in page (HTML) when the route is not admitted.
			const hint = /cloudflareaccess|<html/i.test(text) ? ': Cloudflare Access did not let the harness through' : '';
			throw new Error(`The Spark Console answered ${response.status} on ${path}${hint}.`);
		}
		return data;
	};
	return {
		canAct: token !== '',
		async get(path) {
			const response = await fetchImpl(`${root}${path}`, { headers: headers(), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
			const data = await read(response, path);
			if (!response.ok) throw new Error(data?.error ?? `The Spark Console answered ${response.status} on ${path}.`);
			return data;
		},
		async post(body) {
			const response = await fetchImpl(`${root}/api/control`, {
				method: 'POST',
				headers: headers({ 'content-type': 'application/json' }),
				body: JSON.stringify(body),
				redirect: 'manual',
				signal: AbortSignal.timeout(60_000),
			});
			return { status: response.status, data: await read(response, '/api/control') };
		},
	};
}

/**
 * Both console answers, reduced to what the panel shows.
 * @param cluster - GET /api/cluster
 * @param control - GET /api/control
 */
export function summarize(cluster, control) {
	const names = Array.isArray(control?.nodes) && control.nodes.length > 0
		? control.nodes
		: (cluster?.nodes ?? []).map((n) => n.node);
	const samples = new Map((cluster?.nodes ?? []).map((n) => [n.node, n]));
	const slots = control?.slots ?? {};
	const routes = Array.isArray(control?.routes?.routes) ? control.routes.routes : [];
	const jobs = (Array.isArray(control?.jobs) ? control.jobs : []).map(slimJob);
	const running = jobs.filter((j) => j.state === 'running' || j.state === 'queued');
	const recent = jobs.filter((j) => !running.includes(j)).slice(0, Math.max(0, RECENT_JOBS - running.length));

	const sparks = names.map((name) => {
		const s = samples.get(name) ?? {};
		const slot = slotFor(slots, name);
		const engines = (s.vllm ?? []).filter((v) => v?.up);
		const engine = engines[0] ?? null;
		const loading = (s.containers ?? []).map((c) => c?.engine?.load).find((l) => l && l.label) ?? null;
		const mem = s.memory ?? {};
		return {
			name,
			ok: s.ok !== false && samples.has(name),
			controller: s.controller === true,
			memory: { used: mem.used_bytes ?? null, total: mem.total_bytes ?? null, swap: mem.swap_used_bytes ?? 0 },
			gpu: { util: s.gpu?.util_pct ?? null, temp: s.gpu?.temp_c ?? null, power: s.gpu?.power_w ?? null },
			link: s.interconnect ? { state: s.interconnect.state, rx: s.interconnect.rx_bps ?? 0, tx: s.interconnect.tx_bps ?? 0 } : null,
			slot: slot === null ? null : {
				id: slot.id ?? null,
				kind: slot.kind ?? null,
				repo: slot.repo ?? null,
				label: slot.label ?? slot.id ?? '',
				nodes: slot.nodes ?? [name],
				started: slot.started ?? null,
				shared: (slot.nodes ?? [name]).length > 1,
				// The recipe's tags (`vision`, ...) when the slot runs a known recipe.
				tags: Array.isArray(slot.tags) ? slot.tags : recipeFor(control?.presets, slot, routes.filter((r) => r.node === name).map((r) => r.name))?.tags ?? null,
				// The LoRAs the recipe's engine serves beside its model (presets.json
				// `adapters`): `model` is their LiteLLM model, `name` what people read.
				adapters: adaptersOf(recipeFor(control?.presets, slot, routes.filter((r) => r.node === name).map((r) => r.name))),
			},
			routes: routes.filter((r) => r.node === name).map((r) => r.name),
			engine: engine === null ? null : {
				model: (engine.models ?? []).map((m) => m.id).find((id) => !['spark', 'jev'].includes(id)) ?? engine.models?.[0]?.id ?? null,
				context: Math.max(0, ...(engine.models ?? []).map((m) => m.max_model_len ?? 0)) || null,
				genRate: round(engine.gen_tokens_per_s),
				promptRate: round(engine.prompt_tokens_per_s),
				running: engine.requests_running ?? 0,
				waiting: engine.requests_waiting ?? 0,
				kv: engine.kv_cache_pct ?? null,
			},
			loading: loading === null || engine !== null ? null : { label: loading.label, progress: loading.progress ?? null },
			busy: (control?.busy_nodes ?? []).includes(name),
			// A load, a stop or a recipe change running on this Spark (the console drains it first).
			switching: running.filter((j) => j.state === 'running' && ['preset', 'launch', 'stop'].includes(j.kind) && j.nodes.includes(name)).map((j) => ({ title: j.title, phase: j.phase }))[0] ?? null,
		};
	});

	const presets = (Array.isArray(control?.presets) ? control.presets : [])
		.filter((p) => !p.hidden && p.kind !== 'service')
		.map((p) => ({
			id: p.id,
			label: p.label,
			nodes: p.nodes ?? [],
			runsOn: p.runs_on ?? p.nodes ?? [],
			both: (p.nodes ?? []).length > 1,
			tags: p.tags ?? [],
			route: p.route ?? null,
			available: p.available !== false,
		}));

	const models = (Array.isArray(control?.library) ? control.library : [])
		.filter((m) => m.on && Object.values(m.on).some((o) => o && !o.partial))
		.map((m) => ({
			id: m.id,
			name: m.name,
			quant: m.quant ?? m.format ?? null,
			size: m.size ?? null,
			on: Object.entries(m.on).filter(([, o]) => o && !o.partial).map(([n]) => n),
		}));

	return {
		ts: cluster?.ts ?? Date.now() / 1000,
		head: control?.head ?? names[0] ?? null,
		busy: control?.busy === true,
		routeNames: routes.map((r) => r.name),
		sparks,
		jobs: [...running, ...recent],
		presets,
		models,
	};
}

/**
 * The recipe a slot runs. By id first (a slot started from a preset carries
 * its id); otherwise the one recipe with the slot's label, or the one recipe
 * on the same Sparks that answers on a route this Spark serves. A slot whose
 * id is not a preset id (a launch, a renamed recipe) would otherwise lose the
 * recipe's tags, and with them its `vision`.
 */
function recipeFor(presets, slot, routes) {
	const list = (Array.isArray(presets) ? presets : []).filter((p) => p && p.kind !== 'service');
	const byId = list.find((p) => p.id === slot.id);
	if (byId) return byId;
	const one = (found) => (found.length === 1 ? found[0] : null);
	if (slot.label) {
		const byLabel = one(list.filter((p) => p.label === slot.label));
		if (byLabel) return byLabel;
	}
	const nodes = [...(slot.nodes ?? [])].sort().join(',');
	return one(list.filter((p) => p.route && routes.includes(p.route) && [...(p.nodes ?? [])].sort().join(',') === nodes));
}

/** A recipe's adapters, cleaned: `{model, name}` each, none when unknown. */
function adaptersOf(recipe) {
	const list = Array.isArray(recipe?.adapters) ? recipe.adapters : [];
	return list
		.filter((a) => a && typeof a.model === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(a.model))
		.map((a) => ({ model: a.model, name: typeof a.name === 'string' && a.name ? a.name.slice(0, 80) : a.model }));
}

/** serving.json slots are keyed by the head Spark; a two-Spark model sits on both. */
function slotFor(slots, name) {
	if (slots[name]) return slots[name];
	return Object.values(slots).find((s) => Array.isArray(s?.nodes) && s.nodes.includes(name)) ?? null;
}

function slimJob(j) {
	return {
		id: j.id,
		kind: j.kind,
		title: j.title,
		nodes: j.nodes ?? [],
		state: j.state,
		phase: j.phase ?? null,
		detail: j.detail ?? '',
		progress: typeof j.progress === 'number' ? j.progress : null,
		started: j.started ?? null,
		finished: j.finished ?? null,
		cancellable: j.cancellable === true,
		tail: Array.isArray(j.log) ? j.log.slice(-3) : [],
	};
}

/** Job id -> the Hugging Face repo or library model it works on. */
export function jobRefs(control) {
	const out = {};
	for (const j of Array.isArray(control?.jobs) ? control.jobs : []) {
		if (typeof j?.id !== 'string') continue;
		const repo = typeof j.repo === 'string' ? j.repo : typeof j.ref?.repo === 'string' ? j.ref.repo : null;
		const model = typeof j.ref?.model === 'string' ? j.ref.model : null;
		if (repo || model) out[j.id] = { repo, model };
	}
	return out;
}

/** The console's job_log answer: { sources: [{ lines }] } or { log: [...] }. */
export function logLines(data) {
	if (Array.isArray(data?.lines)) return data.lines.slice(-400);
	if (Array.isArray(data?.log)) return data.log.slice(-400);
	if (Array.isArray(data?.sources)) return data.sources.flatMap((s) => (s.lines ?? []).map((l) => (s.label ? `${s.label}: ${l}` : l))).slice(-400);
	return [];
}

function round(n) {
	return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

function messageOf(error) {
	if (error?.name === 'TimeoutError') return 'The Spark Console did not answer in time.';
	return error instanceof Error ? error.message : String(error);
}

// ------------------------------------------------------------------ model hub

/** The console's GET /api/library, reduced to what On Device shows. */
export function summarizeLibrary(view) {
	const models = (Array.isArray(view?.models) ? view.models : []).map((m) => ({
		id: m.id,
		name: m.name,
		repo: m.repo ?? null,
		format: m.format ?? null,
		quant: m.quant ?? null,
		size: m.size ?? null,
		on: Object.fromEntries(Object.entries(m.on ?? {}).map(([node, d]) => [node, {
			size: d?.size ?? null,
			partial: d?.partial === true,
			busy: d?.busy ?? null,
			revision: d?.revision ?? null,
			verified: d?.verified ? { ok: d.verified.ok === true, ts: d.verified.ts ?? null } : null,
		}])),
		presets: (m.presets ?? []).filter((p) => p && !p.hidden).map((p) => ({ id: p.id, label: p.label, kind: p.kind ?? null })),
		serving: (m.serving ?? []).map((b) => b?.node).filter(Boolean),
		inUse: (m.in_use ?? []).map((b) => b?.text).filter(Boolean).slice(0, 4),
		lastUsed: m.last_used ?? null,
		onDiskSince: m.on_disk_since ?? null,
		unused: m.unused === true,
		newer: m.hf?.newer === true,
		deletable: Object.fromEntries(Object.entries(m.deletable ?? {}).map(([node, d]) => [node, { ok: d?.ok !== false, reason: d?.reason ?? null }])),
	}));
	const totals = Object.fromEntries(Object.entries(view?.totals ?? {}).map(([node, t]) => [node, { bytes: t?.bytes ?? 0, models: t?.models ?? 0, free: t?.free ?? null, total: t?.total ?? null }]));
	return { ts: view?.ts ?? null, models, totals };
}

/** Bytes per parameter of a safetensors dtype (U8 holds packed FP4 in NVFP4 and MXFP4 builds). */
const DTYPE_BYTES = { F64: 8, I64: 8, U64: 8, F32: 4, I32: 4, U32: 4, BF16: 2, F16: 2, I16: 2, U16: 2, F8_E4M3: 1, F8_E5M2: 1, F8_E8M0: 1, I8: 1, U8: 1, BOOL: 1, F4: 0.5 };

/** Weights size from Hugging Face's safetensors parameter counts, or null. */
export function weightBytes(safetensors) {
	const params = safetensors?.parameters;
	if (!params || typeof params !== 'object') return null;
	let bytes = 0;
	for (const [dtype, n] of Object.entries(params)) bytes += (Number(n) || 0) * (DTYPE_BYTES[dtype] ?? 2);
	return bytes > 0 ? Math.round(bytes) : null;
}

const TASKS = {
	text: 'text-generation',
	vision: 'image-text-to-text',
	image: 'text-to-image',
	video: 'text-to-video',
	speech: 'text-to-speech',
	asr: 'automatic-speech-recognition',
};
const SORTS = { trending: 'trendingScore', likes: 'likes', downloads: 'downloads', created: 'createdAt', updated: 'lastModified' };
const KEEP_TAGS = /^(gguf|safetensors|transformers|mlx|vllm|conversational|moe|text-generation-inference|license:|base_model:(?!adapter|merge|finetune|quantized)|exl[23]|awq|gptq|fp8|nvfp4|mxfp4)/;

function searchRow(m) {
	const id = String(m.id ?? m.modelId ?? '');
	const [org, ...rest] = id.split('/');
	const tags = Array.isArray(m.tags) ? m.tags : [];
	return {
		id,
		org,
		name: rest.join('/'),
		likes: m.likes ?? 0,
		downloads: m.downloads ?? 0,
		created: m.createdAt ?? null,
		updated: m.lastModified ?? null,
		pipeline: m.pipeline_tag ?? null,
		gguf: tags.includes('gguf'),
		gated: m.gated === true || m.gated === 'auto' || m.gated === 'manual',
		params: m.safetensors?.total ?? null,
		bytes: weightBytes(m.safetensors),
		tags: tags.filter((t) => KEEP_TAGS.test(t)).slice(0, 12),
	};
}

const SHARD = /-(\d{3,})-of-(\d{3,})(?=\.gguf$)/;
const QUANT = /(?:^|[-_.])((?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|TQ\d_\d|BF16|F16|F32|MXFP4(?:_MOE)?|NVFP4))(?=[-_.]|$)/i;

/**
 * A repo's downloadable variants. A GGUF repo holds one file set per quant (split files and
 * folders grouped); each becomes a variant with the patterns that select it, plus the vision
 * projector when there is one. Any other repo is one variant: the whole repo.
 */
export function variantsOf(siblings) {
	const files = (Array.isArray(siblings) ? siblings : []).filter((f) => typeof f?.rfilename === 'string');
	const total = files.reduce((n, f) => n + (f.size ?? 0), 0);
	const ggufs = files.filter((f) => f.rfilename.endsWith('.gguf'));
	const projectors = ggufs.filter((f) => /(^|\/)mmproj/i.test(f.rfilename));
	const weights = ggufs.filter((f) => !projectors.includes(f));
	if (weights.length === 0) return [{ id: 'all', label: 'Whole repo', bytes: total, include: [], files: files.length }];
	const groups = new Map();
	for (const f of weights) {
		const base = f.rfilename.split('/').pop();
		const folder = f.rfilename.includes('/') ? f.rfilename.slice(0, f.rfilename.lastIndexOf('/')) : '';
		const quant = (base.match(QUANT)?.[1] ?? folder.split('/').pop()?.match(QUANT)?.[1] ?? base.replace(SHARD, '').replace(/\.gguf$/, '')).toUpperCase();
		const key = `${folder}|${quant}`;
		const g = groups.get(key) ?? { id: key, label: quant, folder, bytes: 0, names: [] };
		g.bytes += f.size ?? 0;
		g.names.push(f.rfilename);
		groups.set(key, g);
	}
	const projector = [...projectors].sort((a, b) => (/F16/i.test(b.rfilename) ? 1 : 0) - (/F16/i.test(a.rfilename) ? 1 : 0) || (a.size ?? 0) - (b.size ?? 0))[0] ?? null;
	const labels = new Map();
	for (const g of groups.values()) labels.set(g.label, (labels.get(g.label) ?? 0) + 1);
	return [...groups.values()]
		.map((g) => {
			const include = g.names.length <= 15 ? [...g.names] : [`${g.folder ? `${g.folder}/` : ''}*${g.label}*.gguf`];
			if (projector) include.push(projector.rfilename);
			return {
				id: g.id,
				label: labels.get(g.label) > 1 && g.folder ? `${g.label} (${g.folder})` : g.label,
				bytes: g.bytes + (projector?.size ?? 0),
				include: include.filter((x) => GLOB.test(x)),
				files: g.names.length + (projector ? 1 : 0),
			};
		})
		.filter((v) => v.include.length > 0)
		.sort((a, b) => a.bytes - b.bytes);
}

/** A model card's README without its YAML front matter, capped. */
export function cleanReadme(text) {
	let s = typeof text === 'string' ? text : '';
	if (s.startsWith('---')) {
		const end = s.indexOf('\n---', 3);
		if (end !== -1) s = s.slice(s.indexOf('\n', end + 4) + 1);
	}
	return s.length > README_MAX ? `${s.slice(0, README_MAX)}\n\n…` : s;
}

/** Hugging Face client for the hub: search and one model's card, cached. */
export function createHub({ base = HUB_BASE, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
	const root = base.replace(/\/+$/, '');
	const cache = new Map();
	const cached = async (key, load) => {
		const hit = cache.get(key);
		if (hit && now() - hit.at < HUB_TTL_MS) return hit.value;
		const value = await load();
		cache.set(key, { at: now(), value });
		if (cache.size > 200) cache.delete(cache.keys().next().value);
		return value;
	};
	const get = async (path, kind = 'json') => {
		const response = await fetchImpl(`${root}${path}`, { headers: { accept: kind === 'json' ? 'application/json' : 'text/plain', 'user-agent': 'vertex-harness-model-hub/1' }, signal: AbortSignal.timeout(20_000) });
		if (!response.ok) {
			const error = new Error(response.status === 404 ? 'Hugging Face has no such model.' : response.status === 401 || response.status === 403 ? 'This model is gated or private on Hugging Face.' : `Hugging Face answered ${response.status}.`);
			error.status = response.status;
			throw error;
		}
		return kind === 'json' ? response.json() : response.text();
	};
	return {
		async search({ q = '', sort = '', task = '' } = {}) {
			const query = String(q).trim().slice(0, 100);
			const params = new URLSearchParams({ sort: SORTS[sort] ?? SORTS.trending, direction: '-1', limit: '50' });
			if (query) params.set('search', query);
			if (TASKS[task]) params.set('pipeline_tag', TASKS[task]);
			for (const e of ['likes', 'downloads', 'createdAt', 'lastModified', 'pipeline_tag', 'tags', 'safetensors', 'gated', 'trendingScore']) params.append('expand[]', e);
			return cached(`s:${params}`, async () => {
				const list = await get(`/api/models?${params}`);
				return { models: (Array.isArray(list) ? list : []).map(searchRow).filter((m) => REPO.test(m.id)) };
			});
		},
		async model(repo) {
			return cached(`m:${repo}`, async () => {
				const [info, readme] = await Promise.all([
					get(`/api/models/${repo}?blobs=true`),
					get(`/${repo}/raw/main/README.md`, 'text').catch(() => ''),
				]);
				const row = searchRow(info);
				const card = info.cardData ?? {};
				const baseModel = Array.isArray(card.base_model) ? card.base_model[0] : card.base_model;
				return {
					...row,
					sha: info.sha ?? null,
					license: typeof card.license === 'string' ? card.license : (row.tags.find((t) => t.startsWith('license:'))?.slice(8) ?? null),
					baseModel: typeof baseModel === 'string' ? baseModel : null,
					arch: info.config?.architectures?.[0] ?? null,
					modelType: info.config?.model_type ?? null,
					library: info.library_name ?? null,
					variants: variantsOf(info.siblings),
					readme: cleanReadme(readme),
				};
			});
		},
	};
}
