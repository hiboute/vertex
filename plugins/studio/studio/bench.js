/**
 * The Studio test set: known prompts, run the same way every time, so a change
 * to the presets (or to the models on the Sparks) can be judged side by side.
 *
 * Each case is a short idea, as a person types it, with a fixed seed. Each
 * runs in two variants:
 *
 *   before  the idea as typed, the in-graph prompt enhancer off (how the first
 *           Studio jobs ran);
 *   after   the idea rewritten by the prompt generator (prompter.js), the
 *           enhancer on (today's defaults).
 *
 * Cases with `from` take the `after` output of another case as their input
 * image (the living room is edited and animated).
 *
 * A run has its own job queue and files under $DSH_HOME/studio-bench/<run>/
 * (the person's gallery is left alone) and writes report.json there: per case
 * and variant the prompt used, the job, the outputs and automatic checks (the
 * job finished, the right kind of file, the video length, sound, and for
 * image to video the input's shape). The Studio page's Test set tab shows it.
 */
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ACTIVE, createJobs, isFileId } from './jobs.js';
import { getPreset } from './presets.js';
import { improvePrompt } from './prompter.js';

export const CASES = [
	{ id: 'packshot', title: 'Product packshot', preset: 'image_fast', idea: "Packshot of a L'Oréal Paris perfume bottle", seed: 1101, aspect: 'portrait' },
	{ id: 'packshot_video', title: 'Same packshot as a video', preset: 'video_fast', idea: "Packshot of a L'Oréal Paris perfume bottle", seed: 1102, aspect: 'widescreen', seconds: 5 },
	{ id: 'room', title: 'Living room (input for the next three)', preset: 'image_fast', idea: 'A cozy living room with a grey couch against a white wall, daylight', seed: 1103, aspect: 'portrait' },
	{ id: 'edit_couch', title: 'Edit: remove the couch', preset: 'image_edit', idea: 'remove the couch', seed: 1104, from: 'room' },
	{ id: 'sit_fast', title: 'Image to video: someone sits down (LTX)', preset: 'video_fast_from_image', idea: 'someone is sitting down on the couch', seed: 1105, from: 'room', seconds: 5 },
	{ id: 'sit_cinematic', title: 'Image to video: someone sits down (Wan)', preset: 'video_cinematic_from_image', idea: 'someone is sitting down on the couch', seed: 1106, from: 'room', seconds: 5 },
	{ id: 'neon_sign', title: 'Text in the picture', preset: 'image_best', idea: "A neon sign that says 'Vertex Studio' in a rainy street at night", seed: 1107, aspect: 'widescreen' },
	{ id: 'paper_boat', title: 'Cinematic text to video', preset: 'video_cinematic', idea: 'A paper boat drifting down a rainy city gutter', seed: 1108, aspect: 'widescreen', seconds: 5 },
];
export const VARIANTS = ['before', 'after'];
const RUN_ID = /^\d{8}-\d{6}$/;

export const isRunId = (id) => typeof id === 'string' && RUN_ID.test(id);

export function benchRoot(env = process.env) {
	return join(env.DSH_HOME ?? join(homedir(), '.dsh'), 'studio-bench');
}

/** Width, height, duration (s) and whether there is a sound track, from an MP4's moov box. */
export function mp4Info(buf) {
	const out = { width: 0, height: 0, duration: 0, audio: false };
	const walk = (start, end, path) => {
		let at = start;
		let handler = '';
		let track = null;
		while (at + 8 <= end) {
			let size = buf.readUInt32BE(at);
			const type = buf.toString('latin1', at + 4, at + 8);
			let head = 8;
			if (size === 1) { size = Number(buf.readBigUInt64BE(at + 8)); head = 16; }
			if (size === 0) size = end - at;
			if (size < head || at + size > end) break;
			const body = at + head;
			if (['moov', 'trak', 'mdia'].includes(type)) {
				const inner = walk(body, at + size, `${path}/${type}`);
				if (type === 'trak' && inner.handler === 'vide' && inner.track && !out.width) Object.assign(out, inner.track);
				if (type === 'trak' && inner.handler === 'soun') out.audio = true;
				if (type === 'mdia') { handler = inner.handler; track = { ...track, ...inner.track }; }
			} else if (type === 'tkhd') {
				track = { ...track, width: buf.readUInt32BE(at + size - 8) >>> 16, height: buf.readUInt32BE(at + size - 4) >>> 16 };
			} else if (type === 'mdhd') {
				const v1 = buf[body] === 1;
				const scale = buf.readUInt32BE(body + (v1 ? 20 : 12));
				const dur = v1 ? Number(buf.readBigUInt64BE(body + 24)) : buf.readUInt32BE(body + 16);
				track = { ...track, duration: scale ? dur / scale : 0 };
			} else if (type === 'hdlr') {
				handler = buf.toString('latin1', body + 8, body + 12);
			}
			at += size;
		}
		return { handler, track };
	};
	try {
		walk(0, buf.length, '');
	} catch { /* a cut file: what was read so far */ }
	return out;
}

/** The automatic checks for one finished job. */
export function checksFor(job, preset, { files = [], input = null, seconds = null } = {}) {
	const checks = [];
	const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });
	add('finished', job.state === 'done', job.state === 'done' ? '' : `${job.state}${job.error ? `: ${job.error}` : ''}`);
	const main = files.find((f) => f.kind === preset.kind);
	add(`made ${preset.kind === 'video' ? 'a video' : 'an image'}`, main, main ? `${main.width ?? '?'}x${main.height ?? '?'}` : 'no output');
	if (main && preset.kind === 'video') {
		if (seconds) add('length', Math.abs(main.duration - seconds) <= 0.75, `${main.duration.toFixed(2)} s for ${seconds} s`);
		if (preset.sound) add('sound track', main.audio, main.audio ? '' : 'no audio track');
	}
	if (main && input?.width && main.width) {
		const want = input.width / input.height;
		const got = main.width / main.height;
		add("input image's shape", Math.abs(Math.log(got / want)) < 0.12, `${main.width}x${main.height} for ${input.width}x${input.height}`);
	}
	return checks;
}

async function writeJson(path, value) {
	await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2));
	await rename(`${path}.tmp`, path);
}

/**
 * Run the test set.
 * @param opts.console - the Spark Console client (console.js).
 * @param opts.studio - createStudio() (state.js).
 * @param opts.cases - case ids (default all).
 * @param opts.variants - default before and after.
 * @param opts.improve - prompt generator (default prompter.improvePrompt).
 * @param opts.root - default benchRoot().
 * @param opts.log - progress lines.
 * @returns the report.
 */
export async function runBench({ console: consoleClient, studio, cases = null, variants = VARIANTS, improve = improvePrompt, root = benchRoot(), log = () => {}, pollMs = 3000, now = () => Date.now(), timeoutMs = 30 * 60_000 } = {}) {
	const picked = CASES.filter((c) => !cases || cases.includes(c.id) || CASES.some((x) => cases.includes(x.id) && x.from === c.id));
	const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
	const dir = join(root, stamp);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const jobs = createJobs({ root: dir, console: consoleClient, studio, pollMs, maxJobs: 500 });
	const report = { run: stamp, startedAt: now(), finishedAt: null, variants, cases: [] };
	const save = () => writeJson(join(dir, 'report.json'), report);
	const inputs = new Map(); // case id -> { id, width, height } of the uploaded `after` output
	const sizeOf = async (out) => {
		if (out.kind !== 'video') return out;
		const found = await jobs.pathOf(out.id);
		return found ? { ...out, ...mp4Info(await readFile(found.path)) } : out;
	};
	try {
		for (const c of picked) {
			const preset = getPreset(c.preset);
			const entry = { id: c.id, title: c.title, preset: c.preset, engine: preset.engine, idea: c.idea, seed: c.seed, from: c.from ?? null, variants: {} };
			report.cases.push(entry);
			for (const variant of variants) {
				const v = { prompt: c.idea, enhance: variant !== 'before', improved: false, jobId: null, state: 'pending', error: '', outputs: [], checks: [], durationMs: null, enhancedPrompt: null };
				entry.variants[variant] = v;
				await save();
				try {
					const input = c.from ? inputs.get(c.from) : null;
					if (c.from && !input) throw new Error(`The input image (${c.from}) was not made.`);
					if (variant === 'after') {
						const better = await improve(preset, c.idea, { image: input ? { bytes: await readFile((await jobs.pathOf(input.id)).path), mediaType: input.mediaType } : null });
						v.prompt = better.prompt;
						v.improved = true;
					}
					const params = { preset: c.preset, prompt: v.prompt, seed: c.seed, autoStart: true, source: 'ui' };
					if (c.aspect && preset.knobs.aspect) params.aspect = c.aspect;
					if (c.seconds && preset.knobs.seconds) params.seconds = c.seconds;
					if (preset.knobs.enhance) params.enhance = v.enhance;
					if (input) params.image = input.id;
					log(`${c.id} ${variant}: ${preset.label}`);
					let job = await jobs.create(params);
					v.jobId = job.id;
					const end = now() + timeoutMs;
					while (ACTIVE.has(job.state)) {
						if (now() > end) { await jobs.cancel(job.id).catch(() => {}); throw new Error('Timed out.'); }
						await new Promise((r) => setTimeout(r, pollMs));
						job = await jobs.get(job.id);
						v.state = job.state;
					}
					v.state = job.state;
					v.error = job.error || '';
					v.durationMs = job.durationMs;
					v.enhancedPrompt = job.enhancedPrompt ?? null;
					v.outputs = await Promise.all((job.outputs ?? []).map(sizeOf));
					v.checks = checksFor(job, preset, { files: v.outputs, input, seconds: params.seconds ?? null });
					log(`  ${v.state} in ${Math.round((job.durationMs ?? 0) / 1000)} s; ${v.checks.filter((x) => !x.ok).map((x) => `${x.name} failed (${x.detail})`).join(', ') || 'all checks pass'}`);
					// The `after` image feeds the cases that start from it.
					const made = v.outputs.find((o) => o.kind === 'image');
					if (made && (variant === 'after' || !inputs.has(c.id)) && CASES.some((x) => x.from === c.id)) {
						const found = await jobs.pathOf(made.id);
						const saved = await jobs.saveUpload(await readFile(found.path), made.mediaType);
						inputs.set(c.id, { ...saved, width: made.width, height: made.height });
					}
				} catch (error) {
					v.state = v.state === 'pending' ? 'failed' : v.state;
					v.error = error.message;
					v.checks = [{ name: 'finished', ok: false, detail: error.message }];
					log(`  failed: ${error.message}`);
				}
				await save();
			}
		}
	} finally {
		jobs.stop();
		report.finishedAt = now();
		await save();
	}
	return report;
}

/** The runs on disk, newest first. */
export async function listRuns(root = benchRoot(), limit = 10) {
	let names = [];
	try { names = (await readdir(root)).filter(isRunId).sort().reverse().slice(0, limit); } catch { return []; }
	const runs = [];
	for (const name of names) {
		try { runs.push(JSON.parse(await readFile(join(root, name, 'report.json'), 'utf8'))); } catch { /* a run being written */ }
	}
	return runs;
}

/** Path of one of a run's files, or null. */
export async function benchFile(run, id, root = benchRoot()) {
	if (!isRunId(run) || !isFileId(id)) return null;
	for (const sub of ['files', 'uploads']) {
		const path = join(root, run, sub, id);
		try {
			const info = await stat(path);
			if (info.isFile()) return { path, size: info.size };
		} catch { /* next */ }
	}
	return null;
}
