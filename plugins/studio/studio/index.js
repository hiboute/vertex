/**
 * studio: Host half of the Studio (images and videos made with ComfyUI on the
 * Sparks, through the Spark Console).
 *
 * Routes, behind dsh's own authentication (only the person's own browser and
 * their own agent reach them):
 *
 *   GET  /api/studio/enabled           { enabled }
 *   GET  /api/studio/state             the console's studio state (cached 3 s), comfyUrl, comfyPairUrl
 *   POST /api/studio/start             { drain? } -> console studio_start
 *   POST /api/studio/stop              console studio_stop
 *   GET  /api/studio/presets           presets with their knobs
 *   GET  /api/studio/jobs              this person's jobs, newest first
 *   POST /api/studio/jobs              create a job (see presets.normalize)
 *   GET  /api/studio/job?id=           one job
 *   POST /api/studio/cancel            { id }
 *   POST /api/studio/delete            { id } a job and its files (gallery)
 *   POST /api/studio/upload?name=      raw image bytes -> { id } (job input)
 *   POST /api/studio/improve           { preset, prompt, image?, model? } -> { prompt }
 *                                      (prompt generator, prompter.js); a Sparks helper
 *                                      still loading answers 202 { loading, error }
 *   POST /api/studio/describe          { image, kind?, model? } -> { prompt } (a picture
 *                                      described by a vision helper on the Sparks)
 *   GET  /api/studio/bench             the test set's cases, runs and whether one runs
 *   POST /api/studio/bench             { cases? } start a test set run (bench.js)
 *   GET  /api/studio/bench/file?run=&id=  a test set output or input
 *   GET  /api/studio/file?id=          an output or an upload (Range for video)
 *
 * Agent tools: studio_generate and studio_status (tools.js).
 *
 * Who gets it: the gate hands STUDIO_CONSOLE_URL / SPARK_CONSOLE_URL and the
 * console token to admins' dsh only (gate/users.mjs). Without a console route
 * the Host half registers only /enabled ({ enabled: false }) and no tool.
 */
import { createStudioConsole, consoleUrl } from './console.js';
import { createJobs, pairPolicy, isFileId, isJobId, progressOf, ACTIVE, httpError, fileUrl, MEDIA_TYPES } from './jobs.js';
import { extname } from 'node:path';
import { listPresets, getPreset, buildGraph } from './presets.js';
import { describePicture, helperOf, improvePrompt, promptModels } from './prompter.js';
import { createHelperClient } from './helpers.js';
import { pairable } from './pair.js';
import { benchFile, benchRoot, CASES, listRuns, runBench } from './bench.js';
import { readFile } from 'node:fs/promises';
import { createStudio, slimState, llmAway } from './state.js';
import { registerTools } from './tools.js';

export { fileUrl, createStudio, slimState, llmAway };

export const inject = ['connection', 'tools'];

export const BASE = '/api/studio';
const MAX_IMPROVE_IMAGE = 4 * 1024 * 1024;
const MAX_HELPER_IMAGE = 12 * 1024 * 1024; // fileUrl (jobs.js) builds on the same prefix

export function enabled(env = process.env) {
	return Boolean(consoleUrl(env));
}

/** The variables a person sets to use the studio. */
export const SETUP_VARS = ['SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN'];

/**
 * What the Client half shows while the console is not configured: nothing
 * inside Vertex (HARNESS_USER is set, and the gate decides who gets the
 * studio), the missing variables in a dsh of one's own.
 */
export function setupOf(env = process.env) {
	if (env.HARNESS_USER) return {};
	const setup = SETUP_VARS.filter((name) => !env[name] && !(name === 'SPARK_CONSOLE_URL' && env.STUDIO_CONSOLE_URL));
	return setup.length ? { setup } : {};
}

/**
 * The full ComfyUI page (the "Full studio" link): STUDIO_COMFY_URL, with no
 * default, so the link is hidden until it is set; "off" hides it too. Behind
 * an access proxy it opens nothing to the internet.
 */
export function comfyUrl(env = process.env, name = 'STUDIO_COMFY_URL') {
	const raw = String(env[name] ?? '').trim();
	if (!raw || raw.toLowerCase() === 'off') return '';
	try {
		const parsed = new URL(raw);
		return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
	} catch {
		return '';
	}
}

/**
 * The ComfyUI that runs jobs on both Sparks (DGX Monarch driver, media-comfy-pair):
 * STUDIO_COMFY_PAIR_URL, with no default; unset or "off" hides the link.
 */
export const comfyPairUrl = (env = process.env) => comfyUrl(env, 'STUDIO_COMFY_PAIR_URL');

/** A job as the routes and tools show it. */
export function publicJob(job, now = Date.now()) {
	return {
		id: job.id,
		preset: job.preset,
		label: job.label,
		kind: job.kind,
		state: job.state,
		error: job.error || '',
		notice: job.notice || '',
		params: job.params,
		createdAt: job.createdAt,
		startedAt: job.startedAt,
		finishedAt: job.finishedAt,
		durationMs: job.durationMs,
		estimateS: job.estimateS,
		progress: progressOf(job, now),
		queuePosition: job.queuePosition ?? 0,
		enhancedPrompt: job.enhancedPrompt ?? null,
		node: job.node || null,
		pair: job.pair === true,
		source: job.source,
		outputs: (job.outputs ?? []).map((o) => ({ ...o, url: fileUrl(o.id) })),
		input: job.params?.image ? { id: job.params.image, url: fileUrl(job.params.image) } : null,
	};
}


/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 * @param config - test hooks: { enabled, console, root, pollMs, stateTtlMs, notify }.
 */
export async function apply(ctx, config = {}) {
	const on = config.enabled ?? enabled();
	const comfy = config.comfyUrl ?? comfyUrl();
	const comfyPair = config.comfyPairUrl ?? comfyPairUrl();
	const route = (path, methods, handler, requestBody = 'buffered') => ctx.connection.fetch.register({
		path: `${BASE}${path}`,
		methods,
		requestBody,
		fetch: async (request) => {
			try {
				return await handler(request);
			} catch (error) {
				return json({ error: error?.name === 'TimeoutError' ? 'The Spark Console did not answer in time.' : error.message }, error.status ?? 400);
			}
		},
	});
	route('/enabled', ['GET'], async () => json({ enabled: on, ...(on ? {} : setupOf()) }));
	if (!on) return;

	const consoleClient = config.console ?? createStudioConsole();
	const studio = createStudio(consoleClient, { ttlMs: config.stateTtlMs });
	const notifier = { send: config.notify ?? null };
	const jobs = createJobs({ root: config.root, console: consoleClient, studio, pollMs: config.pollMs, notify: (job) => notifier.send?.(job) });
	ctx.effect(() => () => jobs.stop(), 'studio: job runner');
	// Jobs left active by a restart carry on.
	jobs.kick();

	route('/state', ['GET'], async () => {
		try {
			const state = await studio.state();
			const list = await jobs.list();
			return json({ ...state, controls: consoleClient.canAct, comfyUrl: comfy, comfyPairUrl: comfyPair, active: list.filter((j) => ACTIVE.has(j.state)).length });
		} catch (error) {
			return json({ state: 'unknown', error: error.message, controls: consoleClient.canAct, comfyUrl: comfy, comfyPairUrl: comfyPair }, 502);
		}
	});
	route('/start', ['POST'], async (request) => {
		const body = await readJson(request, {});
		const { status, data } = await studio.start(body.drain);
		jobs.kick();
		return json(data, status);
	});
	route('/stop', ['POST'], async () => {
		const { status, data } = await studio.stop();
		return json(data, status);
	});
	// pair: the preset may run on both Sparks (when the pair is ready); promptModels: Improve prompt's choices.
	const policy = pairPolicy();
	const presetList = listPresets().map((p) => {
		const preset = getPreset(p.id);
		let pair = false;
		if (policy === 'all' || policy === p.kind) {
			try { pair = pairable(buildGraph(preset, { ...preset.normalize({ prompt: 'x', seed: 0 }), image: preset.knobs.image ? 'studio/input.png' : undefined, shape: {} })); } catch { pair = false; }
		}
		return { ...p, pair };
	});
	const helperClient = config.helpers ?? createHelperClient(consoleClient, studio);
	const models = promptModels(process.env, { helpers: consoleClient.canAct });
	route('/presets', ['GET'], async () => json({ presets: presetList, promptModels: models }));
	route('/jobs', ['GET', 'POST'], async (request) => {
		if (request.method === 'POST') {
			const body = await readJson(request);
			const job = await jobs.create({ ...body, autoStart: body.autoStart === true, source: 'ui', notify: null });
			return json({ job: publicJob(job) }, 201);
		}
		const url = new URL(request.url);
		const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
		const list = await jobs.list();
		return json({ jobs: list.slice(0, limit).map((j) => publicJob(j)), total: list.length });
	});
	route('/job', ['GET'], async (request) => {
		const id = new URL(request.url).searchParams.get('id');
		if (!isJobId(id)) throw httpError(400, 'Pass ?id=.');
		const job = await jobs.get(id);
		if (!job) throw httpError(404, 'No such job.');
		return json({ job: publicJob(job) });
	});
	route('/cancel', ['POST'], async (request) => {
		const { id } = await readJson(request);
		if (!isJobId(id)) throw httpError(400, 'Send { id }.');
		return json({ job: publicJob(await jobs.cancel(id)) });
	});
	route('/delete', ['POST'], async (request) => {
		const { id } = await readJson(request);
		if (!isJobId(id)) throw httpError(400, 'Send { id }.');
		return json(await jobs.remove(id));
	});
	route('/upload', ['POST'], async (request) => {
		const bytes = await readCapped(request, 20 * 1024 * 1024);
		const type = (request.headers.get('content-type') ?? '').split(';')[0].trim();
		const saved = await jobs.saveUpload(bytes, type);
		return json({ ...saved, url: fileUrl(saved.id) }, 201);
	}, 'streaming');
	// The Sparks helpers take bigger pictures than the gateway (the console proxy allows 50 MB).
	const imageOf = async (id, max = MAX_IMPROVE_IMAGE) => {
		if (!id || !isFileId(id)) return null;
		const found = await jobs.pathOf(id);
		// Big photos stay home: the model gets the words only.
		if (found && found.size <= max && found.mediaType.startsWith('image/')) return { bytes: await readFile(found.path), mediaType: found.mediaType };
		return null;
	};
	// A helper still loading: 202 with the reason, the page asks again a little later.
	const loading = (error) => (error?.loading ? json({ loading: true, error: error.message }, 202) : null);
	route('/improve', ['POST'], async (request) => {
		const body = await readJson(request);
		const preset = getPreset(body.preset);
		if (!preset) throw httpError(400, 'Unknown preset.');
		const image = await imageOf(body.image, String(body.model ?? '').startsWith('sparks:') ? MAX_HELPER_IMAGE : MAX_IMPROVE_IMAGE);
		try {
			return json(await (config.improve ?? improvePrompt)(preset, body.prompt, { image, helperClient, ...(typeof body.model === 'string' && body.model ? { model: body.model } : {}) }));
		} catch (error) {
			const answer = loading(error);
			if (answer) return answer;
			throw error;
		}
	});
	// The page picked a model under Improve prompt: a Sparks helper loads now (unloading the one
	// loaded before), any other model unloads the helpers. 202 { loading, error } while it swaps.
	route('/helper', ['POST'], async (request) => {
		const body = await readJson(request, {});
		const id = typeof body.model === 'string' ? body.model : '';
		const helper = helperOf(id);
		try {
			if (!helper) return json({ ready: false, ...(await helperClient.unloadAll()) });
			await helperClient.ensure(helper);
			return json({ ready: true, id: helper });
		} catch (error) {
			const answer = loading(error);
			if (answer) return answer;
			throw error;
		}
	});
	route('/describe', ['POST'], async (request) => {
		const body = await readJson(request);
		if (!isFileId(body.image)) throw httpError(400, 'Send { image } (an uploaded picture).');
		const image = await imageOf(body.image, MAX_HELPER_IMAGE);
		if (!image) throw httpError(400, 'That picture is not here or is over 12 MB.');
		try {
			return json(await (config.describe ?? describePicture)(image, { helperClient, kind: body.kind === 'video' ? 'video' : 'image', ...(typeof body.model === 'string' && body.model ? { model: body.model } : {}) }));
		} catch (error) {
			const answer = loading(error);
			if (answer) return answer;
			throw error;
		}
	});
	const bench = { running: null, root: config.benchRoot ?? benchRoot() };
	route('/bench', ['GET', 'POST'], async (request) => {
		if (request.method === 'POST') {
			if (bench.running) throw httpError(409, 'A test set run is already going.');
			const body = await readJson(request, {});
			const cases = Array.isArray(body.cases) ? body.cases.filter((c) => CASES.some((x) => x.id === c)) : null;
			bench.running = (config.runBench ?? runBench)({ console: consoleClient, studio, cases: cases?.length ? cases : null, root: bench.root, improve: config.improve ?? improvePrompt, pollMs: config.pollMs })
				.catch((error) => console.error('[studio] test set:', error))
				.finally(() => { bench.running = null; });
			return json({ started: true }, 202);
		}
		return json({ cases: CASES, running: Boolean(bench.running), runs: await listRuns(bench.root) });
	});
	route('/bench/file', ['GET', 'HEAD'], async (request) => {
		const url = new URL(request.url);
		const found = await benchFile(url.searchParams.get('run'), url.searchParams.get('id'), bench.root);
		if (!found) throw httpError(404, 'No such file.');
		return serveFile({ ...found, mediaType: MEDIA_TYPES[extname(found.path)] ?? 'application/octet-stream' }, request, jobs);
	});
	route('/file', ['GET', 'HEAD'], async (request) => {
		const id = new URL(request.url).searchParams.get('id');
		if (!isFileId(id)) throw httpError(400, 'Pass ?id=.');
		const found = await jobs.pathOf(id);
		if (!found) throw httpError(404, 'No such file.');
		return serveFile(found, request, jobs);
	});

	await registerTools(ctx, { jobs, studio, notifier, publicJob });
}

/** A file with Range support (video seeking). */
export async function serveFile({ path, size, mediaType }, request, io) {
	const headers = {
		'content-type': mediaType,
		'accept-ranges': 'bytes',
		'cache-control': 'private, max-age=86400, immutable',
		'x-content-type-options': 'nosniff',
		'content-disposition': 'inline',
	};
	let start = 0;
	let end = size - 1;
	let status = 200;
	const range = request.headers.get('range');
	if (range) {
		const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
		if (!m || (m[1] === '' && m[2] === '')) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
		if (m[1] === '') {
			start = Math.max(0, size - Number(m[2]));
		} else {
			start = Number(m[1]);
			if (m[2] !== '') end = Math.min(end, Number(m[2]));
		}
		if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
		status = 206;
		headers['content-range'] = `bytes ${start}-${end}/${size}`;
	}
	headers['content-length'] = String(size === 0 ? 0 : end - start + 1);
	if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
	const stream = io.createReadStream(path, { start, end });
	const body = new ReadableStream({
		start(controller) {
			stream.on('data', (chunk) => controller.enqueue(new Uint8Array(chunk)));
			stream.on('end', () => controller.close());
			stream.on('error', (error) => controller.error(error));
		},
		cancel() {
			stream.destroy();
		},
	});
	return new Response(body, { status, headers });
}

async function readJson(request, fallback) {
	const text = await request.text();
	if (text.trim() === '' && fallback !== undefined) return fallback;
	try {
		const body = JSON.parse(text);
		if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error();
		return body;
	} catch {
		throw httpError(400, 'Send a JSON object.');
	}
}

async function readCapped(request, max) {
	if (!request.body) return Buffer.alloc(0);
	const chunks = [];
	let total = 0;
	for await (const chunk of request.body) {
		total += chunk.byteLength;
		if (total > max) throw httpError(413, 'Images are limited to 20 MB.');
		chunks.push(Buffer.from(chunk));
	}
	return Buffer.concat(chunks);
}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}
