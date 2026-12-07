/**
 * The Studio's agent tools, so a chat can make an image or a video mid-turn:
 *
 *   studio_generate  preset + prompt (+ knobs, an input image path). Starts
 *                    the studio when it is off (unless start_studio is false),
 *                    waits up to wait_seconds, and returns the files: an image
 *                    comes back as an image block (shown in the chat, and seen
 *                    by a vision model), plus its path and harness URL. A render
 *                    that outlasts the wait returns the job id; the result is
 *                    then posted into the chat as a queued message when done.
 *   studio_status    the studio's state, the presets, and this person's recent
 *                    jobs (or one job).
 *
 * A tool call that waits holds no model slot: the scheduler (compute-lab)
 * holds a slot only while a model request streams. Starting the studio stops
 * the model on node-1; the console may start a one-Spark model on node-2 in
 * the meantime, and the next model request of the turn waits in the
 * scheduler's queue while the Sparks switch.
 *
 * Output files are also linked (hard link, or copy) into $HOME/studio/, so the
 * agent can open, present or attach them like any file of the person.
 */
import { copyFile, link, mkdir, readFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, extname } from 'node:path';
import { listPresets, PRESET_IDS, ASPECTS } from './presets.js';
import { ACTIVE, MEDIA_TYPES, fileUrl } from './jobs.js';
import { llmAway } from './state.js';

export const DEFAULT_WAIT_S = 300;
export const MAX_WAIT_S = 900;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_INLINE_IMAGE = 8 * 1024 * 1024;

const optional = (ctx, key) => {
	try { return ctx.get(key); } catch { return undefined; }
};

async function loadDefineTool() {
	try {
		return (await import('@deepseek-ai/dsh-tools')).defineTool;
	} catch {
		return (options) => options;
	}
}

/** Where outputs are linked for the agent: $HOME/studio. */
export function outputDir(env = process.env) {
	return join(env.HOME ?? homedir(), 'studio');
}

/** The value the tool returns, rendered as text plus one image block per image. */
export function renderResult(value) {
	const blocks = [{ type: 'text', text: summary(value) }];
	for (const file of value.files ?? []) {
		if (file.attachment) blocks.push({ type: 'image', attachment: file.attachment });
	}
	return blocks;
}

function summary(value) {
	if (value.status === 'done') {
		const lines = [`Studio job ${value.jobId} (${value.preset}) is done in ${Math.round((value.durationMs ?? 0) / 1000)} s, seed ${value.seed}.`];
		for (const f of value.files) lines.push(`- ${f.kind}: ${f.path} (${f.markdown})`);
		lines.push('Show it to the person with the markdown above (or the present tool with the path).');
		if (value.files.some((f) => f.kind === 'image' && !f.attachment)) lines.push('The image is not attached because this model does not take images; read_image would need an image model.');
		return lines.join('\n');
	}
	if (value.status === 'failed' || value.status === 'cancelled') return `Studio job ${value.jobId} ${value.status}: ${value.error || 'no detail'}`;
	return `Studio job ${value.jobId} is ${value.status.replaceAll('_', ' ')} (about ${value.estimateS} s of rendering${value.studio ? `; studio ${value.studio}` : ''}).${value.notice ? ` Console: ${value.notice}` : ''} ${value.note}`;
}

/** Does the calling chat's model take images? */
async function routeTakesImages(ctx, exec) {
	try {
		const routed = exec.agent?.session.requestHeader?.()?.config;
		const provider = routed?.provider ?? exec.agent?.options?.provider;
		const model = routed?.model ?? exec.agent?.options?.model;
		const llm = optional(ctx, 'llm');
		if (!provider || !model || !llm) return false;
		const info = await llm.resolveModelInfo(provider, model, exec.signal);
		return Array.isArray(info?.inputModalities) && info.inputModalities.includes('image');
	} catch {
		return false;
	}
}

/**
 * Link a job's outputs into $HOME/studio and describe them; attach images
 * when `attach` is set and an attachment store is mounted.
 */
export async function deliver(ctx, jobs, job, { attach = false, dir = outputDir() } = {}) {
	await mkdir(dir, { recursive: true });
	const attachments = attach ? optional(ctx, 'attachments') : undefined;
	const files = [];
	for (const out of job.outputs ?? []) {
		const found = await jobs.pathOf(out.id);
		if (!found) continue;
		const path = join(dir, out.id);
		try {
			await stat(path);
		} catch {
			try { await link(found.path, path); } catch { await copyFile(found.path, path); }
		}
		const url = fileUrl(out.id);
		const file = { kind: out.kind, path, url, mediaType: out.mediaType, bytes: out.bytes, markdown: out.kind === 'image' ? `![${job.label}](${url})` : `[${job.label} (${out.kind})](${url})` };
		if (attachments && out.kind === 'image' && IMAGE_TYPES.has(out.mediaType) && out.bytes <= MAX_INLINE_IMAGE) {
			try {
				const ref = await attachments.saveImage({ data: new Uint8Array(await readFile(found.path)), mediaType: out.mediaType, name: out.id });
				file.attachment = {
					attachmentId: ref.attachmentId, mediaType: ref.mediaType, bytes: ref.bytes, width: ref.width, height: ref.height,
					...(ref.name === undefined ? {} : { name: ref.name }),
					...(ref.originalDimensions === undefined ? {} : { originalDimensions: { ...ref.originalDimensions } }),
				};
			} catch { /* shown by link only */ }
		}
		files.push(file);
	}
	return files;
}

/**
 * Post a finished job into the chat that asked for it (the tool stopped
 * waiting): a queued message with the files, and the image itself for a
 * model that takes images.
 */
export function createNotifier(ctx, jobs) {
	return async (job) => {
		const controller = optional(ctx, 'sessionController');
		const sessionId = job.notify?.sessionId;
		if (!controller || !sessionId) return;
		const content = [];
		if (job.state === 'done') {
			const files = await deliver(ctx, jobs, job, { attach: false });
			content.push({ type: 'text', text: [
				`[Studio] Job ${job.id} (${job.label}) is done in ${Math.round((job.durationMs ?? 0) / 1000)} s, seed ${job.params.seed}. Prompt: ${job.params.prompt}`,
				...files.map((f) => `- ${f.path} ${f.markdown}`),
				'Show it to the person (the markdown above) and carry on.',
			].join('\n') });
			if (job.notify.vision) {
				for (const out of job.outputs ?? []) {
					if (out.kind !== 'image' || !IMAGE_TYPES.has(out.mediaType) || out.bytes > MAX_INLINE_IMAGE) continue;
					const found = await jobs.pathOf(out.id);
					if (found) content.push({ type: 'image', mediaType: out.mediaType, data: (await readFile(found.path)).toString('base64'), name: out.id });
				}
			}
		} else {
			content.push({ type: 'text', text: `[Studio] Job ${job.id} (${job.label}) ${job.state}: ${job.error || 'no detail'}. Tell the person.` });
		}
		await controller.prompt({ requestId: randomUUID(), sessionId, mode: 'queue', content }, AbortSignal.timeout(30_000));
	};
}

/**
 * Wait for a job to end, at most `ms`. Returns early when the studio's start
 * took the chat's model away (plan "fallback" before the fallback serves, or
 * "stopped"): then the result is posted into the chat later instead.
 */
export async function waitForJob(jobs, studio, id, ms, signal, sliceMs = 2000) {
	const deadline = Date.now() + ms;
	let studioState = null;
	for (;;) {
		const job = await jobs.wait(id, { timeoutMs: Math.max(0, Math.min(sliceMs, deadline - Date.now())), signal });
		if (!ACTIVE.has(job.state) || Date.now() >= deadline || signal?.aborted) return { job, studioState, early: false };
		try { studioState = await studio.state(); } catch { studioState = null; }
		if (llmAway(studioState)) return { job, studioState, early: true };
	}
}

const output = { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => renderResult(value) };
const statusOutput = { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 1) }] };

/** Register studio_generate and studio_status. */
export async function registerTools(ctx, { jobs, studio, notifier, publicJob }) {
	notifier.send = notifier.send ?? createNotifier(ctx, jobs);
	const defineTool = await loadDefineTool();
	const presetHelp = listPresets().map((p) => `${p.id}: ${p.label}, ${p.description} (~${p.estimateS} s${p.needsImage ? ', needs image' : ''})`).join('; ');

	ctx.tools.register(defineTool({
		name: 'studio_generate',
		description: `Make an image or a short video with ComfyUI on the DGX Sparks. Write a detailed visual prompt in English. Presets: ${presetHelp}. When the studio is off, this starts it, which stops the language model that shares its Spark for the session (a smaller model may answer meanwhile, and your next reply may wait a few minutes). Waits up to wait_seconds; a longer render returns a job id and its result is posted into this chat when done, so do not poll.`,
		parameters: {
			preset: { type: 'string', enum: PRESET_IDS, required: true },
			prompt: { type: 'string', required: true, description: 'What to show (or, for edit_image, what to change). Images: 60 to 120 words, subject, setting, composition, lighting, style. Videos: 80 to 150 words, present tense, one shot, the precise motion and camera movement; nobody talks unless asked. Image to video: say what moves and how, never just a zoom. Edits: one imperative sentence naming the object and what to keep.' },
			negative: { type: 'string', description: 'What to avoid (presets that use it).' },
			aspect: { type: 'string', enum: ASPECTS, description: 'Default square for images, widescreen for videos.' },
			seconds: { type: 'number', description: 'Video length in seconds (video presets).' },
			seed: { type: 'integer', description: 'Repeat a result with its seed; random when left out.' },
			steps: { type: 'integer', description: 'Sampling steps (quality); the preset default when left out.' },
			image: { type: 'string', description: 'Path of an input image (edit_image and image-to-video presets).' },
			rewrite: { type: 'string', enum: ['auto', 'on', 'off'], description: 'Let the preset\'s prompt rewriter expand the prompt first (presets that have one). auto (default): only prompts under 25 words; the rewriter adds about a minute.' },
			start_studio: { type: 'boolean', description: 'Start the studio when it is off (default true).' },
			wait_seconds: { type: 'integer', description: `How long to wait for the render (default ${DEFAULT_WAIT_S}, at most ${MAX_WAIT_S}).` },
		},
		output,
		timeoutMs: (MAX_WAIT_S + 120) * 1000,
		execute: async (args, exec) => {
			const header = exec.agent?.session?.header;
			const sessionId = typeof header?.id === 'string' ? header.id : null;
			const cwd = typeof header?.cwd === 'string' ? header.cwd : (process.env.HOME ?? homedir());
			let image;
			if (typeof args.image === 'string' && args.image.trim()) {
				const path = isAbsolute(args.image) ? args.image : resolve(cwd, args.image);
				const bytes = await readFile(path);
				const type = MEDIA_TYPES[extname(path).toLowerCase()];
				image = (await jobs.saveUpload(bytes, type)).id;
			}
			const vision = await routeTakesImages(ctx, exec);
			const job = await jobs.create({
				preset: args.preset, prompt: args.prompt, negative: args.negative, aspect: args.aspect, seconds: args.seconds,
				seed: args.seed, steps: args.steps, image, rewrite: args.rewrite,
				autoStart: args.start_studio !== false, source: 'agent', sessionId,
				notify: sessionId ? { sessionId, vision, armed: false, sent: false } : null,
			});
			const waitS = Math.min(MAX_WAIT_S, Math.max(0, Number.isFinite(args.wait_seconds) ? args.wait_seconds : DEFAULT_WAIT_S));
			const { job: ended, studioState, early } = await waitForJob(jobs, studio, job.id, waitS * 1000, exec.signal);
			if (ACTIVE.has(ended.state)) {
				await jobs.arm(job.id);
				const away = early ? ` The chat's model is away while the studio starts (plan ${studioState?.plan}${studioState?.fallback ? `, ${studioState.fallback.label} takes over when ready` : ''}), so your next reply may wait a few minutes.` : '';
				return {
					status: ended.state, jobId: job.id, preset: job.preset, estimateS: job.estimateS, studio: studioState?.state ?? null,
					notice: ended.notice || undefined,
					note: (sessionId ? 'Its result will be posted into this chat when it is ready; tell the person and carry on, do not poll.' : 'Check it later with studio_status.') + away,
				};
			}
			if (ended.state !== 'done') return { status: ended.state, jobId: job.id, preset: job.preset, error: ended.error };
			const files = await deliver(ctx, jobs, ended, { attach: vision });
			return { status: 'done', jobId: job.id, preset: job.preset, seed: ended.params.seed, durationMs: ended.durationMs, files };
		},
	}));

	ctx.tools.register(defineTool({
		name: 'studio_status',
		description: 'The image/video studio: whether it is on, its presets, and your recent studio jobs (or one job by id, with its files).',
		parameters: { job: { type: 'string', description: 'A job id from studio_generate.' } },
		output: statusOutput,
		isConcurrencySafe: () => true,
		execute: async (args) => {
			let state;
			try { state = await studio.state(); } catch (error) { state = { state: 'unknown', error: error.message }; }
			if (typeof args.job === 'string' && args.job) {
				const job = await jobs.get(args.job);
				if (!job) return { studio: state.state, error: 'No such job.' };
				const view = publicJob(job);
				if (job.state === 'done') view.files = await deliver(ctx, jobs, job);
				return { studio: state.state, job: view };
			}
			const list = (await jobs.list()).slice(0, 8).map((j) => ({ id: j.id, preset: j.preset, state: j.state, prompt: String(j.params?.prompt ?? '').slice(0, 120), error: j.error || undefined, files: (j.outputs ?? []).map((o) => fileUrl(o.id)) }));
			return {
				studio: state.state,
				fallback: state.fallback ?? null,
				error: state.error || undefined,
				presets: listPresets().map((p) => ({ id: p.id, label: p.label, kind: p.kind, estimateS: p.estimateS, needsImage: p.needsImage })),
				jobs: list,
			};
		},
	}));
}
