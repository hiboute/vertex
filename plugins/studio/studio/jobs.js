/**
 * The Studio's job queue and gallery, one per person (each person has their
 * own dsh, so $DSH_HOME is theirs):
 *
 *   $DSH_HOME/studio/jobs.json    every job, newest first (0600, atomic writes)
 *   $DSH_HOME/studio/uploads/     images uploaded as job inputs
 *   $DSH_HOME/studio/files/       the outputs (png, mp4, webm, ...)
 *
 * One ComfyUI prompt at a time per person: the runner takes the oldest queued
 * job, uploads its input image, sends the graph to /prompt, follows
 * /history/<prompt_id> and downloads the outputs through /view. A job that is
 * sent while the studio is off waits in `waiting_for_studio`; starting the
 * studio is a separate call (or the job's own `autoStart`, set by the agent
 * tool). The gallery is capped by STUDIO_MAX_GB (default 20): the oldest
 * finished jobs and their files go first.
 */
import { randomUUID, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';
import { buildGraph, getPreset, requiredFiles } from './presets.js';
import { pairGraph } from './pair.js';

export const STATES = ['queued', 'waiting_for_studio', 'starting_studio', 'uploading', 'running', 'downloading', 'done', 'failed', 'cancelled'];
export const ACTIVE = new Set(['queued', 'waiting_for_studio', 'starting_studio', 'uploading', 'running', 'downloading']);
const MAX_JOBS = 2000;
/** The console's proxy path of the ComfyUI that runs one job on both Sparks. */
export const PAIR_PATH = '/@pair';
/** Tries of an upload or a download (restarts included) before the job fails. */
export const MAX_TRANSFER_TRIES = 3;
/** A refused or unreachable start is tried again after this long (or the minutes the console names). */
const START_RETRY_MS = 3 * 60_000;
const START_GRACE_MS = 60_000;
const ID = /^[a-z0-9-]{8,64}$/;
const FILE_ID = /^[a-z0-9-]{8,64}\.[a-z0-9]{2,5}$/;
export const MEDIA_TYPES = {
	'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
	'.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
	'.wav': 'audio/wav', '.flac': 'audio/flac', '.mp3': 'audio/mpeg',
};
const UPLOAD_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
export const MAX_UPLOAD = 20 * 1024 * 1024;

export function studioRoot(env = process.env) {
	return join(env.DSH_HOME ?? join(homedir(), '.dsh'), 'studio');
}

export function maxBytes(env = process.env) {
	const gb = Number(env.STUDIO_MAX_GB ?? 20);
	return (Number.isFinite(gb) && gb > 0 ? gb : 20) * 1024 ** 3;
}

/** The harness URL of a gallery output or an upload. */
export const fileUrl = (id) => `/api/studio/file?id=${encodeURIComponent(id)}`;

export const isJobId = (id) => typeof id === 'string' && ID.test(id);
export const isFileId = (id) => typeof id === 'string' && FILE_ID.test(id);

/**
 * @param options.root - storage folder.
 * @param options.studio - { state(), start() } the console side (index.js).
 * @param options.notify - called with a job when it ends and job.notify is set.
 */
/**
 * Which jobs may go to both Sparks at once (DGX Monarch, the console's `pair`):
 * STUDIO_PAIR = image (default) | video | all | off. Images by default: a
 * video model on the pair needs about 42 GB free on node-1, which the
 * Studio's fallback LLM takes (measured 2026-11-22: Monarch refuses LTX there).
 */
export function pairPolicy(env = process.env) {
	const v = String(env.STUDIO_PAIR ?? '').trim().toLowerCase();
	return ['all', 'off', 'video', 'image'].includes(v) ? v : 'image';
}

export function createJobs({ root = studioRoot(), console: consoleClient, studio, notify = async () => {}, pollMs = 3000, limitBytes = maxBytes(), maxJobs = MAX_JOBS, now = () => Date.now(), pair = pairPolicy() } = {}) {
	const file = join(root, 'jobs.json');
	let jobs = null;
	let loading = null;
	let saving = Promise.resolve();
	let timer = null;
	let ticking = false;
	let stopped = false;
	const waiters = new Set();
	/** The runner's own studio_start: when sent, whether it was seen starting, when to retry. */
	const start = { at: 0, seen: false, retryAt: 0 };
	const controllers = new Map();
	/**
	 * Whether the pair may hold models (they stay loaded until freed). It starts
	 * true: after a restart a pair render from before may still sit in memory, so
	 * the first one-Spark job frees the pair to be safe.
	 */
	let pairWarm = true;

	/**
	 * One read of jobs.json, shared by every caller that comes before it ends.
	 * A transfer a restart cut off goes back a step and counts as a try: an
	 * upload is sent again (ComfyUI overwrites it), a download reads
	 * /history again.
	 */
	const load = () => {
		if (jobs !== null) return Promise.resolve(jobs);
		loading ??= (async () => {
			let list = [];
			try {
				const data = JSON.parse(await readFile(file, 'utf8'));
				if (Array.isArray(data?.jobs)) list = data.jobs;
			} catch { /* none yet */ }
			let recovered = false;
			for (const job of list) {
				if (job.state !== 'uploading' && job.state !== 'downloading') continue;
				recovered = true;
				job.transferTries = (job.transferTries ?? 0) + 1;
				if (job.transferTries >= MAX_TRANSFER_TRIES) {
					job.error = `The ${job.state === 'uploading' ? 'upload' : 'download'} was cut off ${MAX_TRANSFER_TRIES} times.`;
					job.state = 'failed';
					job.finishedAt = now();
				} else {
					job.state = job.state === 'uploading' ? 'queued' : 'running';
				}
			}
			jobs = list;
			if (recovered) await save();
			return jobs;
		})();
		return loading;
	};
	const save = () => {
		saving = saving.then(async () => {
			await mkdir(root, { recursive: true, mode: 0o700 });
			const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}`;
			await writeFile(tmp, `${JSON.stringify({ version: 1, jobs }, null, 1)}\n`, { mode: 0o600 });
			await rename(tmp, file);
		}).catch(() => {});
		return saving;
	};
	const changed = async (job) => {
		job.updatedAt = now();
		await save();
		for (const w of waiters) w(job);
	};
	const find = async (id) => (await load()).find((j) => j.id === id) ?? null;

	const create = async (input) => {
		await load();
		const preset = getPreset(input.preset);
		if (!preset) throw httpError(400, 'Unknown preset.');
		const params = preset.normalize(input);
		if (preset.needsImage && !params.image) throw httpError(400, 'This preset needs an input image (upload it first).');
		if (params.image) {
			if (!isFileId(params.image)) throw httpError(400, 'image must be an uploaded file id.');
			try { await stat(join(root, 'uploads', params.image)); } catch { throw httpError(400, 'That uploaded image is gone; upload it again.'); }
		}
		const job = {
			id: `${new Date(now()).toISOString().slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 13)}`,
			preset: preset.id,
			kind: preset.kind,
			label: preset.label,
			params,
			state: 'queued',
			error: '',
			createdAt: now(),
			updatedAt: now(),
			startedAt: null,
			finishedAt: null,
			durationMs: null,
			estimateS: preset.estimate(params),
			promptId: null,
			outputs: [],
			enhancedPrompt: null,
			autoStart: input.autoStart === true,
			notice: '',
			source: input.source === 'agent' ? 'agent' : 'ui',
			sessionId: typeof input.sessionId === 'string' ? input.sessionId.slice(0, 200) : null,
			notify: input.notify ?? null,
		};
		jobs.unshift(job);
		await evict();
		await changed(job);
		kick();
		return job;
	};

	const cancel = async (id) => {
		const job = await find(id);
		if (!job) throw httpError(404, 'No such job.');
		if (!ACTIVE.has(job.state)) return job;
		const wasRunning = job.state === 'running' && job.promptId;
		controllers.get(job.id)?.abort();
		job.state = 'cancelled';
		job.finishedAt = now();
		if (wasRunning) {
			try {
				const w = job.worker ?? '';
				const queue = await consoleClient.comfy(`${w}/queue`);
				const running = (queue.queue_running ?? []).some((item) => item?.[1] === job.promptId);
				if (running) await consoleClient.comfy(`${w}/interrupt`, { method: 'POST', json: { prompt_id: job.promptId } });
				else await consoleClient.comfy(`${w}/queue`, { method: 'POST', json: { delete: [job.promptId] } });
			} catch { /* the studio may be gone already */ }
		}
		await changed(job);
		kick();
		return job;
	};

	const remove = async (id) => {
		await load();
		const job = jobs.find((j) => j.id === id);
		if (!job) throw httpError(404, 'No such job.');
		if (ACTIVE.has(job.state)) await cancel(id);
		await removeFiles(job);
		jobs = jobs.filter((j) => j !== job);
		await save();
		return { ok: true };
	};

	const removeFiles = async (job) => {
		for (const out of job.outputs ?? []) await rm(join(root, 'files', out.id), { force: true });
	};

	/** Past maxJobs records, the oldest finished jobs go, with their files. */
	const evict = async () => {
		for (let i = jobs.length - 1; i >= 0 && jobs.length > maxJobs; i--) {
			const job = jobs[i];
			if (ACTIVE.has(job.state)) continue;
			await removeFiles(job);
			jobs.splice(i, 1);
		}
	};

	/** Oldest finished jobs and their files go until the gallery fits. */
	const prune = async () => {
		await load();
		let total = 0;
		for (const job of jobs) for (const out of job.outputs ?? []) total += out.bytes ?? 0;
		for (let i = jobs.length - 1; i >= 0 && total > limitBytes; i--) {
			const job = jobs[i];
			if (ACTIVE.has(job.state) || !(job.outputs?.length)) continue;
			for (const out of job.outputs) total -= out.bytes ?? 0;
			await removeFiles(job);
			jobs.splice(i, 1);
		}
		await save();
	};

	const saveUpload = async (bytes, mediaType) => {
		const ext = UPLOAD_TYPES[mediaType] ?? sniffExt(bytes);
		if (!ext) throw httpError(415, 'Send a PNG, JPEG or WebP image.');
		if (bytes.length === 0 || bytes.length > MAX_UPLOAD) throw httpError(413, 'Images are limited to 20 MB.');
		const id = `${randomUUID()}${ext}`;
		await mkdir(join(root, 'uploads'), { recursive: true, mode: 0o700 });
		await writeFile(join(root, 'uploads', id), bytes, { mode: 0o600 });
		return { id, bytes: bytes.length, mediaType: MEDIA_TYPES[ext] };
	};

	/** Path of a gallery output or an upload, or null. */
	const pathOf = async (id) => {
		if (!isFileId(id)) return null;
		for (const dir of ['files', 'uploads']) {
			const path = join(root, dir, id);
			try {
				const info = await stat(path);
				if (info.isFile()) return { path, size: info.size, mediaType: MEDIA_TYPES[extname(id)] ?? 'application/octet-stream' };
			} catch { /* next */ }
		}
		return null;
	};

	// ------------------------------------------------------------- runner

	const kick = () => {
		if (stopped) return;
		clearTimeout(timer);
		timer = setTimeout(tick, 50);
	};
	const schedule = () => {
		if (stopped) return;
		clearTimeout(timer);
		timer = setTimeout(tick, pollMs);
	};

	const tick = async () => {
		if (ticking || stopped) return;
		ticking = true;
		try {
			await load();
			const active = jobs.filter((j) => ACTIVE.has(j.state));
			if (active.length === 0) return;
			let studioState;
			try {
				studioState = await studio.state();
			} catch (error) {
				studioState = { state: 'unknown', error: error.message };
			}
			const ready = studioState.state === 'ready';
			if (ready) { start.at = 0; start.seen = false; }
			// Jobs already in a ComfyUI: follow them (one per worker at most).
			const inFlight = active.filter((j) => ['uploading', 'running', 'downloading'].includes(j.state));
			for (const current of inFlight) {
				if (!ready && ['off', 'stopping', 'restoring'].includes(studioState.state)) {
					await fail(current, 'The studio stopped before the render finished.');
				} else if (ready && current.pair && current.state === 'running' && studioState.pair?.state !== 'ready') {
					pairWarm = false;
					await fail(current, 'The ComfyUI on both Sparks stopped before the render finished.');
				} else if (ready && (current.state === 'running' || current.state === 'downloading')) {
					await follow(current);
				}
			}
			const waiting = active.slice().reverse().filter((j) => ['queued', 'waiting_for_studio', 'starting_studio'].includes(j.state));
			if (waiting.length === 0) return;
			if (!ready) {
				if (inFlight.length === 0) await waitForStudio(active, studioState);
				return;
			}
			for (const j of waiting) if (j.notice) { j.notice = ''; await changed(j); }
			if (inFlight.length === 0 && waiting.length === 1 && await toPair(waiting[0], studioState)) return;
			// A pair render uses both Sparks: nothing else starts until it ends.
			if (inFlight.some((j) => j.worker === PAIR_PATH)) return;
			if (pairWarm && studioState.pair?.state === 'ready') {
				// The pair's models hold memory on both Sparks: give it back before a one-Spark job.
				pairWarm = false;
				await freeComfy(PAIR_PATH);
			}
			// Each free worker (shortest queue first) takes the oldest waiting job it has the models for.
			const busy = new Set(inFlight.map((j) => j.worker ?? ''));
			const free = workersOf(studioState).filter((w) => !busy.has(w.path));
			const taken = new Set();
			for (const w of free) {
				let pick = null;
				for (const j of waiting) {
					if (taken.has(j.id)) continue;
					if (await workerHas(w, j, studioState)) { pick = j; break; }
				}
				if (!pick) continue;
				taken.add(pick.id);
				pick.worker = w.path;
				pick.node = w.node;
				await submit(pick);
			}
		} catch {
			/* one bad tick must not stop the runner */
		} finally {
			ticking = false;
			if ((jobs ?? []).some((j) => ACTIVE.has(j.state))) schedule();
		}
	};

	/**
	 * The studio is not ready. A job of the agent tool (autoStart) asks the
	 * console to start it; a 409 (a model change, a night eval campaign
	 * stopping: "try again in about N min") is shown on the waiting jobs as is
	 * and the start is tried again later. A start the console took and then
	 * gave up (back to off, with its error) fails the jobs that asked for it.
	 */
	const waitForStudio = async (active, studioState) => {
		const st = studioState.state;
		if (st === 'starting' || st === 'stopping' || st === 'restoring') start.seen = start.seen || st === 'starting';
		if (start.at && st === 'off' && start.seen) {
			const error = studioState.error || 'the console gave no reason';
			start.at = 0;
			start.seen = false;
			for (const j of active.filter((x) => x.autoStart)) await fail(j, `The studio did not start: ${error}`);
			return;
		}
		if (start.at && st === 'off' && now() - start.at > START_GRACE_MS) start.at = 0; // never seen starting: ask again
		let notice = null; // null: leave the jobs' notice as it is
		if (st === 'off' && !start.at && now() >= start.retryAt && active.some((j) => j.autoStart)) {
			notice = '';
			try {
				const { status, data } = await studio.start();
				if (status === 409) {
					notice = String(data?.error || 'The Spark Console cannot start the studio now.');
					start.retryAt = now() + retryDelay(notice);
				} else {
					start.at = now();
					start.seen = status === 200; // already ready
				}
			} catch (error) {
				notice = `Could not reach the Spark Console: ${error.message}`;
				start.retryAt = now() + START_RETRY_MS;
			}
		}
		// The state and the console's word change together, in one update: no
		// reader sees the notice on a job still shown as queued.
		const starting = st === 'starting' || (start.at && st !== 'off');
		const want = starting ? 'starting_studio' : 'waiting_for_studio';
		for (const j of active) {
			const newNotice = notice ?? j.notice;
			if (j.state === want && j.notice === newNotice) continue;
			j.state = want;
			j.notice = newNotice;
			await changed(j);
		}
	};

	/**
	 * A lone job, with every ComfyUI idle, goes to both Sparks when the console
	 * runs the pair and the job's graph converts (pair.js). The one-Spark
	 * ComfyUIs unload their models first: the pair needs that memory. A graph
	 * the pair refuses runs on one Spark as before (submit falls back).
	 */
	const toPair = async (job, studioState) => {
		if (pair === 'off' || studioState.pair?.state !== 'ready') return false;
		const preset = getPreset(job.preset);
		if (!preset || (pair !== 'all' && preset.kind !== pair)) return false;
		if (job.pairRefused) return false;
		const busyNow = (q) => (q?.running ?? 0) + (q?.pending ?? 0) > 0;
		const fleet = workersOf(studioState);
		if (busyNow(studioState.pair.queue) || fleet.some((w) => busyNow(w.queue))) return false;
		// Both Sparks load the model: every one-Spark worker must have its files.
		for (const w of fleet) if (!(await workerHas(w, job, studioState))) return false;
		try {
			if (!pairGraph(buildGraph(preset, { ...job.params, image: job.params.image ? 'studio/input.png' : job.params.image, shape: {} }))) return false;
		} catch {
			return false;
		}
		for (const w of fleet) await freeComfy(w.path);
		job.worker = PAIR_PATH;
		job.node = studioState.pair.node || '';
		job.pair = true;
		pairWarm = true;
		await submit(job);
		return true;
	};
	const freeComfy = (path) => consoleClient.comfy(`${path}/free`, { method: 'POST', json: { unload_models: true, free_memory: true } }).catch(() => null);

	/** The ComfyUIs the studio runs, shortest queue first; an older console has only the one. */
	const workersOf = (studioState) => {
		const list = Array.isArray(studioState.workers) && studioState.workers.length
			? studioState.workers.filter((w) => w && w.state === 'ready' && (w.path === '' || /^@[A-Za-z0-9_-]+$/.test(w.path ?? '')))
			: [{ node: studioState.node ?? '', path: '', queue: studioState.queue ?? {} }];
		const load = (w) => (w.queue?.running ?? 0) + (w.queue?.pending ?? 0);
		return list.map((w) => ({ node: String(w.node ?? ''), path: w.path ? `/${w.path}` : '', queue: w.queue ?? {} }))
			.sort((a, b) => load(a) - load(b) || (a.path === '' ? -1 : b.path === '' ? 1 : 0));
	};
	// Model files per extra worker, read once per studio session (the first worker has them all).
	const modelCache = new Map();
	const workerHas = async (worker, job, studioState) => {
		if (worker.path === '') return true;
		const key = `${worker.path}|${studioState.since ?? ''}`;
		let files = modelCache.get(key);
		if (!files) {
			files = (async () => {
				const names = new Set();
				const folders = await consoleClient.comfy(`${worker.path}/models`);
				for (const folder of Array.isArray(folders) ? folders : []) {
					if (!/^[A-Za-z0-9_-]+$/.test(folder)) continue;
					const list = await consoleClient.comfy(`${worker.path}/models/${folder}`).catch(() => []);
					for (const name of Array.isArray(list) ? list : []) names.add(String(name));
				}
				return names;
			})().catch((error) => { modelCache.delete(key); throw error; });
			modelCache.set(key, files);
		}
		try {
			const have = await files;
			return requiredFiles(getPreset(job.preset), job.params).every((f) => have.has(f));
		} catch {
			return false;
		}
	};

	const submit = async (job) => {
		const controller = new AbortController();
		controllers.set(job.id, controller);
		try {
			const preset = getPreset(job.preset);
			let image = null;
			let imageShape = {};
			if (job.params.image) {
				job.state = 'uploading';
				await changed(job);
				const bytes = await readFile(join(root, 'uploads', job.params.image));
				imageShape = imageSize(bytes, extname(job.params.image));
				const uploaded = await consoleClient.uploadImage(bytes, job.params.image, MEDIA_TYPES[extname(job.params.image)], controller.signal, job.worker ?? '');
				image = uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
			}
			if (job.state === 'cancelled') return;
			// A video from an image takes the image's shape, not the form's aspect.
			const stock = buildGraph(preset, { ...job.params, image, shape: imageShape });
			const graph = job.pair ? pairGraph(stock) ?? stock : stock;
			const answer = await consoleClient.comfy(`${job.worker ?? ''}/prompt`, { method: 'POST', json: { prompt: graph, client_id: `vertex-studio-${job.id}` }, signal: controller.signal });
			if (job.pair && (answer?.error || !answer?.prompt_id) && job.state !== 'cancelled') {
				await backToOneSpark(job);
				return;
			}
			if (answer?.error || !answer?.prompt_id) {
				const detail = answer?.node_errors ? ` ${JSON.stringify(answer.node_errors).slice(0, 400)}` : '';
				throw new Error(`ComfyUI refused the graph: ${answer?.error?.message ?? answer?.error ?? 'no prompt id'}${detail}`);
			}
			if (job.state === 'cancelled') return;
			job.promptId = answer.prompt_id;
			job.state = 'running';
			job.startedAt = now();
			await changed(job);
		} catch (error) {
			if (job.state === 'cancelled') return;
			if (job.pair && !job.promptId) await backToOneSpark(job);
			else await fail(job, comfyError(error));
		} finally {
			controllers.delete(job.id);
		}
	};

	/** The pair refused the job or could not be reached: it runs on one Spark instead. */
	const backToOneSpark = async (job) => {
		job.pair = false;
		job.pairRefused = true;
		delete job.worker;
		delete job.node;
		job.state = 'queued';
		await changed(job);
	};

	const follow = async (job) => {
		let history;
		try {
			history = await consoleClient.comfy(`${job.worker ?? ''}/history/${encodeURIComponent(job.promptId)}`);
		} catch (error) {
			if (error.status === 409) return; // studio not ready this instant
			throw error;
		}
		if (job.state === 'cancelled') return; // cancelled while /history was read
		const entry = history?.[job.promptId];
		if (!entry) {
			// Still queued or running. Lost if ComfyUI no longer knows it.
			const queue = await consoleClient.comfy(`${job.worker ?? ''}/queue`).catch(() => null);
			if (queue && job.state !== 'cancelled') {
				const known = [...(queue.queue_running ?? []), ...(queue.queue_pending ?? [])].some((item) => item?.[1] === job.promptId);
				job.queuePosition = (queue.queue_pending ?? []).findIndex((item) => item?.[1] === job.promptId) + 1 || 0;
				if (!known && now() - (job.startedAt ?? now()) > 30_000) await fail(job, 'ComfyUI lost the job (it may have restarted).');
			}
			return;
		}
		const status = entry.status ?? {};
		if (status.status_str === 'error' || status.completed === false) {
			const message = (status.messages ?? []).find((m) => m?.[0] === 'execution_error')?.[1];
			if ((status.messages ?? []).some((m) => m?.[0] === 'execution_interrupted')) {
				if (job.state !== 'cancelled') await fail(job, 'Interrupted in ComfyUI.');
				return;
			}
			await fail(job, message ? `${message.node_type ?? 'ComfyUI'}: ${message.exception_message ?? 'failed'}`.trim() : 'ComfyUI reported an error.');
			return;
		}
		if (job.state !== 'downloading') {
			job.state = 'downloading';
			await changed(job);
		}
		const files = [];
		for (const [, out] of Object.entries(entry.outputs ?? {})) {
			for (const item of [...(out.images ?? []), ...(out.videos ?? []), ...(out.gifs ?? []), ...(out.audio ?? [])]) {
				if (!item?.filename || item.type === 'temp') continue;
				files.push(item);
			}
			if (Array.isArray(out.text) && job.enhancedPrompt === null) {
				const text = out.text.filter((t) => typeof t === 'string').join('\n').trim();
				if (text) job.enhancedPrompt = text.slice(0, 8000);
			}
		}
		if (files.length === 0) {
			await fail(job, 'ComfyUI finished without an output file.');
			return;
		}
		await mkdir(join(root, 'files'), { recursive: true, mode: 0o700 });
		const outputs = [];
		try {
			for (const [index, item] of files.entries()) {
				const ext = (extname(item.filename).toLowerCase() || '.bin').slice(0, 6);
				const id = `${job.id}-${index}${ext}`;
				const query = new URLSearchParams({ filename: item.filename, subfolder: item.subfolder ?? '', type: item.type ?? 'output' });
				const response = await consoleClient.comfyRaw(`${job.worker ?? ''}/view?${query}`);
				const bytes = Buffer.from(await response.arrayBuffer());
				if (job.state === 'cancelled') break;
				await writeFile(join(root, 'files', id), bytes, { mode: 0o600 });
				outputs.push({ id, name: item.filename, mediaType: MEDIA_TYPES[ext] ?? 'application/octet-stream', bytes: bytes.length, kind: kindOf(ext), ...imageSize(bytes, ext) });
			}
		} catch (error) {
			for (const out of outputs) await rm(join(root, 'files', out.id), { force: true });
			if (job.state === 'cancelled') return;
			job.transferTries = (job.transferTries ?? 0) + 1;
			if (job.transferTries >= MAX_TRANSFER_TRIES) await fail(job, `Could not download the result: ${error.message}`);
			else await changed(job); // stays downloading: the next tick reads /history again
			return;
		}
		if (job.state === 'cancelled') {
			for (const out of outputs) await rm(join(root, 'files', out.id), { force: true });
			return;
		}
		job.outputs = outputs;
		job.state = 'done';
		job.finishedAt = now();
		job.durationMs = job.startedAt ? job.finishedAt - job.startedAt : null;
		await changed(job);
		await prune();
		await notifyEnd(job);
	};

	const fail = async (job, message) => {
		if (job.state === 'cancelled') return; // a cancel stands
		job.state = 'failed';
		job.error = String(message).slice(0, 1000);
		job.finishedAt = now();
		await changed(job);
		await notifyEnd(job);
	};

	const notifyEnd = async (job) => {
		if (!job.notify || job.notify.sent) return;
		if (!job.notify.armed) return; // the tool call that made it is still waiting
		job.notify.sent = true;
		await save();
		try { await notify(job); } catch { /* the chat may be gone */ }
	};

	/** Resolve when the job leaves the active states, or at the deadline / abort. */
	const wait = async (id, { timeoutMs, signal, onChange } = {}) => {
		const job = await find(id);
		if (!job) throw httpError(404, 'No such job.');
		if (!ACTIVE.has(job.state)) return job;
		return new Promise((resolve) => {
			let done = false;
			const finish = () => {
				if (done) return;
				done = true;
				clearTimeout(deadline);
				waiters.delete(listener);
				signal?.removeEventListener('abort', finish);
				resolve(job);
			};
			const listener = (j) => {
				if (j.id !== id) return;
				try { onChange?.(j); } catch { /* progress is best effort */ }
				if (!ACTIVE.has(j.state)) finish();
			};
			const deadline = setTimeout(finish, Math.max(0, timeoutMs ?? 0));
			waiters.add(listener);
			signal?.addEventListener('abort', finish, { once: true });
		});
	};

	/** Hand the end of a job to `notify` (the tool stopped waiting). */
	const arm = async (id) => {
		const job = await find(id);
		if (!job?.notify) return;
		job.notify.armed = true;
		await save();
		if (!ACTIVE.has(job.state)) await notifyEnd(job);
	};

	return {
		root,
		load,
		list: async () => (await load()).slice(),
		get: find,
		create,
		cancel,
		remove,
		prune,
		wait,
		arm,
		saveUpload,
		pathOf,
		kick,
		tick,
		stop: () => {
			stopped = true;
			clearTimeout(timer);
			for (const c of controllers.values()) c.abort();
		},
		flush: () => saving,
		createReadStream,
		open,
	};
}

/** "try again in about N min" -> N minutes (1..15), else START_RETRY_MS. */
export function retryDelay(message) {
	const m = /about (\d+)\s*min/i.exec(message ?? '');
	return m ? Math.min(15, Math.max(1, Number(m[1]))) * 60_000 : START_RETRY_MS;
}

/** Progress estimate 0..1 from elapsed time and the preset's estimate. */
export function progressOf(job, now = Date.now()) {
	if (job.state === 'done') return 1;
	if (job.state !== 'running' && job.state !== 'downloading') return 0;
	const elapsed = (now - (job.startedAt ?? now)) / 1000;
	return Math.min(0.95, elapsed / Math.max(1, job.estimateS ?? 60));
}

function kindOf(ext) {
	if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'image';
	if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) return 'video';
	if (['.wav', '.flac', '.mp3'].includes(ext)) return 'audio';
	return 'file';
}

/** Width and height of a PNG, JPEG or WebP, when cheap to read. */
export function imageSize(b, ext) {
	try {
		if (ext === '.png' && b.length > 24 && b.readUInt32BE(12) === 0x49484452) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
		if ((ext === '.jpg' || ext === '.jpeg') && b[0] === 0xff && b[1] === 0xd8) {
			let i = 2;
			while (i + 9 < b.length) {
				if (b[i] !== 0xff) { i++; continue; }
				const marker = b[i + 1];
				const len = b.readUInt16BE(i + 2);
				if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
				i += 2 + len;
			}
		}
		if (ext === '.webp' && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 12, 16) === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
	} catch { /* unknown */ }
	return {};
}

function sniffExt(b) {
	if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return '.png';
	if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return '.jpg';
	if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return '.webp';
	return null;
}

function comfyError(error) {
	const data = error?.data;
	if (data?.error?.message) {
		const nodes = data.node_errors ? Object.entries(data.node_errors).map(([id, e]) => `${id} ${e.class_type}: ${(e.errors ?? []).map((x) => x.details || x.message).join('; ')}`).join(' | ') : '';
		return `ComfyUI refused the graph: ${data.error.message}${nodes ? ` (${nodes.slice(0, 600)})` : ''}`;
	}
	return error?.message ?? String(error);
}

export function httpError(status, message) {
	const error = new Error(message);
	error.status = status;
	return error;
}
