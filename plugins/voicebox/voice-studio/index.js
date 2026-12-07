/**
 * voice-studio: Host half of the Voice page (left sidebar, Lab).
 *
 * Voicebox (https://github.com/jamiepine/voicebox) runs on a GPU of your own, reached through a proxy that wants `Authorization: Bearer $VOICEBOX_TOKEN`. This half is the only part of the
 * harness that talks to it, server side, so the token never reaches a browser:
 *
 *   GET  /api/voice-studio/enabled           { enabled }
 *   GET  /api/voice-studio/state             voices, recent generations, models
 *   GET  /api/voice-studio/presets?engine=   preset voices of kokoro / qwen_custom_voice
 *   POST /api/voice-studio/act               { action, ... } (ACTIONS below)
 *   POST /api/voice-studio/sample?voice=&text=  body: the audio file (a sample)
 *   POST /api/voice-studio/transcribe        body: the audio file; its words, by Parakeet on
 *                                            the Sparks (LiteLLM spark-stt, stt.js)
 *   GET  /api/voice-studio/audio?id=         a generation's audio (wav)
 *   GET  /api/voice-studio/sample-audio?id=  a voice sample's audio
 *   POST /api/voice-studio/translate         { text, from, to }: the text in the spoken
 *                                            language, by the Sparks' LLM (translate.js)
 *   POST /api/voice-studio/write             { prompt, language, length, text? }: a text to
 *                                            speak, written by the Sparks' LLM (write.js)
 *   GET  /api/voice-studio/power             the voice service on the Sparks (power.js)
 *   POST /api/voice-studio/power             { action: 'start' }: the Spark Console recipe that
 *                                            brings Voicebox, Parakeet and a text model up
 *   /api/voice-studio/catalog/*              find a voice in the catalog and create it through
 *                                            the Voicebox MCP's creation queue (catalog.js)
 *
 * Model tools for every chat: voice_list (the voices) and voice_generate (text
 * in a voice, written as an audio file into the chat's working directory).
 *
 * Who gets it: in Vertex, admins only. The gate hands VOICEBOX_URL and
 * VOICEBOX_TOKEN to an admin's dsh alone (gate/users.mjs); in any other dsh
 * `enabled` is false, no route answers and no tool is registered. In a dsh of
 * one's own (no HARNESS_USER), `enabled` also names the missing variables
 * (`setup`) and the Client half shows a page that asks for them. Voicebox has no users of its
 * own, so every admin sees the same voices.
 */

import { lstat, mkdir, open as openFile, realpath } from 'node:fs/promises';
import { constants as fsc } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { ENGINE_LANGUAGES, translate, translateEnabled } from './translate.js';
import { transcribeOnSparks } from './stt.js';
import { writeText } from './write.js';
import { catalogEnabled, createCatalog, registerCatalog } from './catalog.js';
import { createPower, powerEnabled } from './power.js';

export const inject = ['connection', 'tools', 'workingDirectory'];

export const ENGINES = ['qwen', 'qwen_custom_voice', 'qwen_voice_design', 'luxtts', 'chatterbox', 'chatterbox_turbo', 'tada', 'kokoro', 'omnivoice'];
export const LANGUAGES = ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'pt', 'es', 'it', 'he', 'ar', 'da', 'el', 'fi', 'hi', 'ms', 'nl', 'no', 'pl', 'sv', 'sw', 'tr'];
const SIZES = ['0.6B', '1.7B', '1B', '3B'];
const ID = /^[A-Za-z0-9-]{1,64}$/;
const MODEL = /^[\w.-]{1,80}$/;
const MAX_TEXT = 50_000;
const MAX_UPLOAD = 50 * 1024 * 1024;
const HISTORY = 40;
const GENERATE_WAIT_MS = 15 * 60_000;

// Never 502 or 504 out of here: Cloudflare, in front of the harness, swaps an origin's 502 and
// 504 for its own error page and the person saw that instead of the reason. 503 passes through.
export const passable = (status) => (status === 502 || status === 504 ? 503 : status);
const json = (value, status = 200) => new Response(JSON.stringify(value), { status: passable(status), headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const messageOf = (error) => (error instanceof Error ? error.message : String(error));
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** The voice service is off: the page offers Start (power.js) instead of the error. */
export const OFF_MESSAGE = 'The voice service is off on the Sparks.';
export function offError(detail) {
	return Object.assign(new Error(`${OFF_MESSAGE} ${detail}`), { status: 503, off: true });
}
/** A gateway status, or an HTML page where Voicebox always answers JSON or audio. */
export function isOffAnswer(status, text) {
	const t = String(text ?? '').trim();
	if (/^<(!doctype|html)/i.test(t.slice(0, 200))) return true;
	if (![502, 503, 504, 520, 521, 522, 523, 524, 530].includes(status)) return false;
	try { JSON.parse(t); return false; } catch { return true; } // Voicebox's own 503s are JSON
}

export function enabled(env = process.env) {
	return Boolean(env.VOICEBOX_URL && env.VOICEBOX_TOKEN);
}

/** The variables a person sets to use the Voice page. */
export const SETUP_VARS = ['VOICEBOX_URL', 'VOICEBOX_TOKEN'];

/**
 * What the Client half shows while Voicebox is not configured: nothing inside
 * Vertex (HARNESS_USER is set, and the gate decides who gets the page), the
 * missing variables in a dsh of one's own.
 */
export function setupOf(env = process.env) {
	if (env.HARNESS_USER) return {};
	const setup = SETUP_VARS.filter((name) => !env[name]);
	return setup.length ? { setup } : {};
}

/** The Voicebox client: every call carries the token, none follows a redirect. */
export function createVoicebox(env = process.env, fetchImpl = fetch) {
	const base = String(env.VOICEBOX_URL ?? '').replace(/\/+$/, '');
	const headers = { authorization: `Bearer ${env.VOICEBOX_TOKEN ?? ''}` };
	const call = async (path, init = {}) => {
		try {
			return await fetchImpl(`${base}${path}`, { ...init, redirect: 'manual', headers: { ...headers, ...(init.headers ?? {}) } });
		} catch (error) {
			throw offError(`Voicebox could not be reached: ${error?.message ?? error}`);
		}
	};
	const data = async (path, init) => {
		const response = await call(path, init);
		const text = await response.text();
		// An HTML page or a gateway error instead of Voicebox's JSON: the tunnel or the proxy
		// answered for a Voicebox that is not running (after a Switch planner drain, say).
		if (isOffAnswer(response.status, text)) throw offError(`Voicebox is not answering (${response.status}).`);
		let body = null;
		try { body = text ? JSON.parse(text) : null; } catch { body = { detail: text.slice(0, 300) }; }
		if (!response.ok) {
			const detail = body?.detail ?? body?.error?.message ?? `Voicebox answered ${response.status}`;
			throw fail(typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 300), response.status === 401 ? 502 : response.status);
		}
		return body;
	};
	const send = (method, path, body) => data(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
	return { call, get: (path) => data(path), post: (path, body) => send('POST', path, body), put: (path, body) => send('PUT', path, body), del: (path) => data(path, { method: 'DELETE' }) };
}

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const text = (value, label, max, required = true) => {
	if (value === undefined || value === null || value === '') {
		if (required) throw fail(`${label} is required.`);
		return undefined;
	}
	if (typeof value !== 'string') throw fail(`${label} must be text.`);
	const trimmed = value.trim();
	if (required && !trimmed) throw fail(`${label} is required.`);
	if (trimmed.length > max) throw fail(`${label} is longer than ${max} characters.`);
	return trimmed;
};
const id = (value, label = 'id') => {
	if (typeof value !== 'string' || !ID.test(value)) throw fail(`A valid ${label} is required.`);
	return value;
};

/** A generation request in Voicebox's shape, from the page's or a tool's fields. */
export function generationBody(input) {
	const engine = input.engine === undefined || input.engine === '' ? undefined : pick(input.engine, ENGINES, null);
	if (engine === null) throw fail(`Engine must be one of ${ENGINES.join(', ')}.`);
	const body = {
		profile_id: id(input.voice, 'voice'),
		text: text(input.text, 'Text', MAX_TEXT),
		language: pick(input.language, LANGUAGES, 'en'),
	};
	if (engine) body.engine = engine;
	if (input.modelSize !== undefined && input.modelSize !== '') {
		if (!SIZES.includes(input.modelSize)) throw fail(`Model size must be one of ${SIZES.join(', ')}.`);
		body.model_size = input.modelSize;
	}
	const instruct = text(input.instruct, 'Delivery instructions', 500, false);
	if (instruct) body.instruct = instruct;
	if (Number.isInteger(input.seed) && input.seed >= 0) body.seed = input.seed;
	return body;
}

/** A new voice: cloned (samples follow), preset (Kokoro / Qwen CustomVoice) or designed (Qwen VoiceDesign). */
export function profileBody(input) {
	const voiceType = pick(input.voiceType, ['cloned', 'preset', 'designed'], 'cloned');
	const body = {
		name: text(input.name, 'Name', 100),
		language: pick(input.language, LANGUAGES, 'en'),
		voice_type: voiceType,
	};
	const description = text(input.description, 'Description', 500, false);
	if (description) body.description = description;
	if (voiceType === 'preset') {
		body.preset_engine = pick(input.presetEngine, ['kokoro', 'qwen_custom_voice'], null);
		if (!body.preset_engine) throw fail('A preset voice comes from kokoro or qwen_custom_voice.');
		body.preset_voice_id = text(input.presetVoice, 'Preset voice', 100);
		body.default_engine = body.preset_engine;
	}
	if (voiceType === 'designed') {
		body.design_prompt = text(input.designPrompt, 'Voice description', 2000);
		body.default_engine = 'qwen_voice_design';
	}
	if (voiceType === 'cloned' && input.defaultEngine) {
		const engine = pick(input.defaultEngine, ENGINES, null);
		if (!engine) throw fail(`Engine must be one of ${ENGINES.join(', ')}.`);
		body.default_engine = engine;
	}
	return body;
}

// Voicebox stores UTC without a zone (2026-11-22T04:39:27.68); a browser would read that as its own local time.
const utc = (t) => (typeof t === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(t) ? `${t}Z` : t ?? null);
// The Voicebox MCP records a clone's declared license in the description (licenses.py).
const LICENSE_PREFIX = 'Voicebox MCP license declaration: ';
export function readLicense(description) {
	if (typeof description !== 'string' || !description.startsWith(LICENSE_PREFIX)) return null;
	try {
		const v = JSON.parse(description.slice(LICENSE_PREFIX.length));
		return { license: typeof v?.license === 'string' ? v.license : 'unknown', licenseReference: typeof v?.license_reference === 'string' ? v.license_reference : null };
	} catch { return null; }
}
const voiceView = (p) => ({ id: p.id, name: p.name, description: readLicense(p.description) ? null : p.description ?? null, license: readLicense(p.description)?.license ?? null, licenseReference: readLicense(p.description)?.licenseReference ?? null, language: p.language, type: p.voice_type ?? 'cloned', engine: p.default_engine ?? p.preset_engine ?? null, preset: p.preset_voice_id ?? null, samples: p.sample_count ?? 0, generations: p.generation_count ?? 0, createdAt: utc(p.created_at) });
const generationView = (g) => ({ id: g.id, voiceId: g.profile_id, voice: g.profile_name ?? null, text: g.text, language: g.language, engine: g.engine ?? null, modelSize: g.model_size ?? null, status: g.status ?? 'completed', error: g.error ?? null, duration: g.duration ?? null, createdAt: utc(g.created_at) });
const modelView = (m) => ({ name: m.model_name, label: m.display_name, downloaded: Boolean(m.downloaded), downloading: Boolean(m.downloading), loaded: Boolean(m.loaded), sizeMb: m.size_mb ?? null });

/** The actions the page may send. Everything else (settings, MCP bindings, stories) stays in Voicebox. */
export const ACTIONS = {
	'voice.create': async (vb, body) => ({ voice: voiceView(await vb.post('/profiles', profileBody(body))) }),
	'voice.update': async (vb, body) => {
		const voiceId = id(body.voice, 'voice');
		const current = await vb.get(`/profiles/${voiceId}`);
		const next = { name: current.name, description: current.description, language: current.language, voice_type: current.voice_type, preset_engine: current.preset_engine, preset_voice_id: current.preset_voice_id, design_prompt: current.design_prompt, default_engine: current.default_engine, personality: current.personality };
		if (body.name !== undefined) next.name = text(body.name, 'Name', 100);
		if (body.description !== undefined) next.description = text(body.description, 'Description', 500, false) ?? null;
		if (body.language !== undefined) next.language = pick(body.language, LANGUAGES, current.language);
		if (body.defaultEngine !== undefined) next.default_engine = body.defaultEngine ? pick(body.defaultEngine, ENGINES, current.default_engine) : null;
		return { voice: voiceView(await vb.put(`/profiles/${voiceId}`, next)) };
	},
	'voice.delete': async (vb, body) => { await vb.del(`/profiles/${id(body.voice, 'voice')}`); return { ok: true }; },
	'voice.samples': async (vb, body) => ({ samples: (await vb.get(`/profiles/${id(body.voice, 'voice')}/samples`)).map((s) => ({ id: s.id, text: s.reference_text })) }),
	'sample.delete': async (vb, body) => { await vb.del(`/profiles/samples/${id(body.sample, 'sample')}`); return { ok: true }; },
	generate: async (vb, body) => ({ generation: generationView(await vb.post('/generate', generationBody(body))) }),
	'generation.cancel': async (vb, body) => { await vb.post(`/generate/${id(body.generation, 'generation')}/cancel`); return { ok: true }; },
	'generation.retry': async (vb, body) => ({ generation: generationView(await vb.post(`/generate/${id(body.generation, 'generation')}/retry`)) }),
	'generation.delete': async (vb, body) => { await vb.del(`/history/${id(body.generation, 'generation')}`); return { ok: true }; },
	'generation.favorite': async (vb, body) => { await vb.post(`/history/${id(body.generation, 'generation')}/favorite`); return { ok: true }; },
	'model.download': async (vb, body) => {
		if (typeof body.model !== 'string' || !MODEL.test(body.model)) throw fail('A model name is required.');
		await vb.post('/models/download', { model_name: body.model });
		return { ok: true };
	},
	'model.delete': async (vb, body) => {
		if (typeof body.model !== 'string' || !MODEL.test(body.model)) throw fail('A model name is required.');
		await vb.del(`/models/${encodeURIComponent(body.model)}`);
		return { ok: true };
	},
};

export async function readState(vb) {
	const [profiles, history, models, health] = await Promise.all([
		vb.get('/profiles'),
		vb.get(`/history?limit=${HISTORY}&offset=0`),
		vb.get('/models/status').catch(() => ({ models: [] })),
		vb.get('/health').catch(() => null),
	]);
	return {
		voices: (profiles ?? []).map(voiceView),
		generations: (history?.items ?? []).map(generationView),
		total: history?.total ?? 0,
		models: (models?.models ?? []).map(modelView),
		device: health?.gpu_type ?? health?.backend_type ?? (health?.gpu_available ? 'GPU' : 'CPU'),
		engines: ENGINES,
		languages: LANGUAGES,
		engineLanguages: ENGINE_LANGUAGES,
	};
}

async function readUpload(request) {
	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > MAX_UPLOAD) throw fail('The file is larger than 50 MB.', 413);
	const buffer = Buffer.from(await request.arrayBuffer());
	if (!buffer.length) throw fail('Send the audio file as the request body.');
	if (buffer.length > MAX_UPLOAD) throw fail('The file is larger than 50 MB.', 413);
	return buffer;
}

const extension = (type, name) => {
	const fromName = /\.(wav|mp3|m4a|ogg|flac|aac|webm|opus)$/i.exec(name ?? '')?.[1];
	if (fromName) return fromName.toLowerCase();
	if (/webm/.test(type)) return 'webm';
	if (/ogg|opus/.test(type)) return 'ogg';
	if (/mpeg|mp3/.test(type)) return 'mp3';
	if (/mp4|m4a|aac/.test(type)) return 'm4a';
	if (/flac/.test(type)) return 'flac';
	return 'wav';
};

function audioForm(buffer, request, fields) {
	const type = request.headers.get('content-type') || 'application/octet-stream';
	const name = new URL(request.url).searchParams.get('name') ?? '';
	const form = new FormData();
	form.set('file', new Blob([buffer], { type }), `sample.${extension(type, name)}`);
	for (const [key, value] of Object.entries(fields)) if (value !== undefined) form.set(key, value);
	return form;
}

async function streamAudio(vb, path) {
	const upstream = await vb.call(path);
	if (isOffAnswer(upstream.status, '')) throw offError(`Voicebox is not answering (${upstream.status}).`);
	if (!upstream.ok) return json({ error: `Voicebox answered ${upstream.status}` }, upstream.status === 404 ? 404 : 502);
	const headers = { 'content-type': upstream.headers.get('content-type') ?? 'audio/wav', 'cache-control': 'private, max-age=3600' };
	const size = upstream.headers.get('content-length');
	if (size) headers['content-length'] = size;
	return new Response(upstream.body, { status: 200, headers });
}

const slug = (value) => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 48) || 'voice';

/** Resolve a voice by id or name (case-insensitive). */
export function findVoice(voices, wanted) {
	if (typeof wanted !== 'string' || !wanted.trim()) return null;
	const w = wanted.trim().toLowerCase();
	return voices.find((v) => v.id === wanted) ?? voices.find((v) => v.name.toLowerCase() === w) ?? null;
}

/** Wait for a generation to finish (Voicebox runs one at a time on CPU). */
export async function waitFor(vb, generationId, { signal, timeoutMs = GENERATE_WAIT_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	const until = Date.now() + timeoutMs;
	for (;;) {
		if (signal?.aborted) {
			await vb.post(`/generate/${generationId}/cancel`).catch(() => {});
			throw fail('Cancelled.');
		}
		const g = await vb.get(`/history/${generationId}`);
		if (g.status === 'completed') return g;
		if (g.status === 'failed' || g.status === 'cancelled') throw fail(`Generation ${g.status}${g.error ? `: ${g.error}` : ''}.`);
		if (Date.now() > until) throw fail('Voicebox is still generating after 15 minutes; it continues on the Voice page.');
		await sleep(2000);
	}
}

/** Where voice_generate writes: inside the chat's working directory only. */
export function outputPath(cwd, wanted, voiceName) {
	const base = resolve(cwd);
	const name = wanted ? String(wanted) : join('audio', `${slug(voiceName)}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.wav`);
	const target = resolve(base, name.endsWith('.wav') ? name : `${name}.wav`);
	const rel = relative(base, target);
	if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw fail('The file must be inside the working directory.');
	return target;
}

/**
 * Write a file under cwd without following a symlink out of it: the real parent
 * directory must stay inside the real cwd, and the file itself is never a symlink.
 */
export async function writeInside(cwd, target, data) {
	const base = await realpath(resolve(cwd));
	const dir = resolve(target, '..');
	await mkdir(dir, { recursive: true });
	const realDir = await realpath(dir);
	const rel = relative(base, realDir);
	if (rel.startsWith('..') || isAbsolute(rel)) throw fail('The file must be inside the working directory.');
	const file = join(realDir, basename(target));
	const st = await lstat(file).catch(() => null);
	if (st && !st.isFile()) throw fail('The file must be a regular file inside the working directory.');
	const fh = await openFile(file, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_TRUNC | (fsc.O_NOFOLLOW ?? 0), 0o644);
	try { await fh.writeFile(data); } finally { await fh.close(); }
	return file;
}

const toolOutput = { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] };

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 */
export async function apply(ctx) {
	const vbOn = enabled();
	const catOn = vbOn && catalogEnabled();
	const trOn = translateEnabled();
	ctx.connection.fetch.register({ path: '/api/voice-studio/enabled', methods: ['GET'], requestBody: 'buffered', fetch: async () => json({ enabled: vbOn, voicebox: vbOn, catalog: catOn, translate: vbOn && trOn, write: vbOn && trOn, power: vbOn && powerEnabled(), fullStudio: Boolean(process.env.HARNESS_USER), ...(vbOn ? {} : setupOf()) }) });
	if (!vbOn) return;
	const route = (path, methods, handler) => ctx.connection.fetch.register({
		path, methods, requestBody: 'buffered',
		fetch: async (request) => {
			try { return await handler(request, new URL(request.url).searchParams); } catch (error) { return json({ error: messageOf(error), ...(error.off ? { off: true } : {}) }, error.status && error.status < 600 ? error.status : 502); }
		},
	});
	if (trOn) {
		route('/api/voice-studio/translate', ['POST'], async (request) => {
			let body;
			try { body = await request.json(); } catch { throw fail('Send JSON.'); }
			return json(await translate(body));
		});
		route('/api/voice-studio/write', ['POST'], async (request) => {
			let body;
			try { body = await request.json(); } catch { throw fail('Send JSON.'); }
			return json(await writeText(body));
		});
	}
	if (catOn) registerCatalog({ route, json, catalog: createCatalog() });
	if (powerEnabled()) {
		const power = createPower();
		route('/api/voice-studio/power', ['GET', 'POST'], async (request) => {
			if (request.method === 'GET') return json(await power.state());
			let body;
			try { body = await request.json(); } catch { throw fail('Send JSON.'); }
			if (body?.action !== 'start') throw fail('Unknown action.');
			const { status, data } = await power.start();
			if (status === 202 || status === 200) return json({ ok: true, job: data?.job ?? null, already: Boolean(data?.already) }, 202);
			throw fail(data?.error ?? `The Spark Console answered ${status}.`, status === 409 || status === 404 ? 409 : 503);
		});
	}
	const { defineTool } = await import('@deepseek-ai/dsh-tools');
	const cwdOf = (execution) => {
		const session = execution?.agent?.session;
		try { if (session && ctx.workingDirectory) return ctx.workingDirectory.get(session); } catch { /* fall back */ }
		return join(homedir(), 'workspace');
	};
	ctx.tools.register(defineTool({
		name: 'voice_list',
		description: 'List the voices of the Voice page (Voicebox: cloned, preset, designed; engine = their default). Use a name or id with voice_generate.',
		parameters: {},
		output: toolOutput,
		execute: async () => ({ voices: (await createVoicebox().get('/profiles')).map(voiceView) }),
	}));
	const vb = createVoicebox();

	route('/api/voice-studio/state', ['GET'], async () => json(await readState(vb)));
	route('/api/voice-studio/presets', ['GET'], async (_r, q) => {
		const engine = pick(q.get('engine'), ['kokoro', 'qwen_custom_voice'], null);
		if (!engine) throw fail('Pass ?engine=kokoro or qwen_custom_voice.');
		return json(await vb.get(`/profiles/presets/${engine}`));
	});
	route('/api/voice-studio/act', ['POST'], async (request) => {
		let body;
		try { body = await request.json(); } catch { throw fail('Send JSON.'); }
		const action = ACTIONS[body?.action];
		if (!action || !Object.hasOwn(ACTIONS, body.action)) throw fail('Unknown action.');
		return json(await action(vb, body));
	});
	route('/api/voice-studio/sample', ['POST'], async (request, q) => {
		const voice = id(q.get('voice'), 'voice');
		const reference = text(q.get('text'), 'The words spoken in the sample', 1000);
		const form = audioForm(await readUpload(request), request, { reference_text: reference });
		const response = await vb.call(`/profiles/${voice}/samples`, { method: 'POST', body: form });
		const value = await response.json().catch(() => ({}));
		if (!response.ok) throw fail(typeof value.detail === 'string' ? value.detail : `Voicebox answered ${response.status}`, response.status === 401 ? 502 : response.status);
		return json({ sample: { id: value.id, text: value.reference_text } });
	});
	route('/api/voice-studio/transcribe', ['POST'], async (request, q) => {
		const language = pick(q.get('language'), LANGUAGES, undefined);
		const audio = await readUpload(request);
		const type = request.headers.get('content-type') || 'audio/wav';
		const { text, model } = await transcribeOnSparks({ audio, type, name: `sample.${extension(type, q.get('name') ?? '')}`, language });
		return json({ text, model });
	});
	route('/api/voice-studio/audio', ['GET'], async (_r, q) => streamAudio(vb, `/audio/${id(q.get('id'), 'generation')}`));
	route('/api/voice-studio/sample-audio', ['GET'], async (_r, q) => streamAudio(vb, `/samples/${id(q.get('id'), 'sample')}`));

	ctx.tools.register(defineTool({
		name: 'voice_generate',
		description: 'Speak text in one of the Voice page\'s voices (Voicebox on its GPU: a sentence takes a few seconds, long scripts minutes) and write it as a WAV file in the working directory. The person hears and downloads it from the Voice page too. Only when asked for audio.',
		parameters: {
			voice: { type: 'string', required: true, description: 'Voice name or id (voice_list).' },
			text: { type: 'string', required: true, description: 'What to say, in the voice\'s language. Long text is split and crossfaded.' },
			language: { type: 'string', description: `One of ${LANGUAGES.join(', ')}; default the voice's language.` },
			engine: { type: 'string', enum: ENGINES, description: 'Default: the voice\'s engine. qwen and tada clone, kokoro is fastest, chatterbox_turbo reads [laugh]-style tags.' },
			modelSize: { type: 'string', enum: SIZES, description: 'qwen: 0.6B (faster on CPU) or 1.7B; tada: 1B or 3B.' },
			instruct: { type: 'string', description: 'Delivery instructions for qwen engines, e.g. "slowly, warm".' },
			path: { type: 'string', description: 'File to write, relative to the working directory (default audio/<voice>-<time>.wav).' },
		},
		output: toolOutput,
		execute: async (args, execution) => {
			const voices = (await vb.get('/profiles')).map(voiceView);
			const voice = findVoice(voices, args.voice);
			if (!voice) throw fail(`No voice named "${args.voice}". Voices: ${voices.map((v) => v.name).join(', ') || 'none yet (create one on the Voice page)'}.`);
			const target = outputPath(cwdOf(execution), args.path, voice.name);
			const body = generationBody({ ...args, voice: voice.id, language: args.language ?? voice.language, modelSize: args.modelSize ?? (!args.engine || args.engine === 'qwen' ? '0.6B' : undefined) });
			const started = await vb.post('/generate', body);
			const done = await waitFor(vb, started.id, { signal: execution?.signal });
			const audio = await vb.call(`/audio/${started.id}`);
			if (!audio.ok) throw fail(`Voicebox answered ${audio.status} for the audio.`);
			await writeInside(cwdOf(execution), target, Buffer.from(await audio.arrayBuffer()));
			return { file: target, voice: voice.name, seconds: done.duration ?? null, engine: done.engine ?? body.engine ?? null, generation: started.id, page: 'Voice page, History' };
		},
	}));
}
