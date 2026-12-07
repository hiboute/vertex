/**
 * A fake Spark Console with a fake ComfyUI, for working on the Studio page
 * without the Sparks: the browser test (client.test.mjs) and a local dsh.
 *
 *   node studio/fake-console.mjs [--port 8790] [--state off|ready] [--speed 1]
 *
 * then start dsh with STUDIO_CONSOLE_URL / SPARK_CONSOLE_URL=http://127.0.0.1:8790
 * and SPARK_CONSOLE_TOKEN=anything. It answers what the Studio and the Sparks
 * panel read: GET /api/studio, POST /api/control (studio_start, studio_stop),
 * GET /api/cluster and GET /api/control (DeepSeek V4.1 on both Sparks), and
 * ComfyUI under /api/comfy (/upload/image, /prompt, /history, /queue,
 * /interrupt, /view). A start takes 25 s (plan "fallback": the LLM stops and a
 * smaller one starts on node-2), a job runs its preset's estimate
 * (divided by --speed), and the outputs are generated pictures, and short clips when
 * ffmpeg is on the PATH.
 */
import http from 'node:http';
import { deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- media

const CRC = new Int32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c;
});
const crc32 = (buf) => {
	let c = -1;
	for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, 'latin1');
	data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
};
const hash = (s) => [...String(s)].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7);
const hsl = (h, s, l) => {
	const a = s * Math.min(l, 1 - l);
	const f = (n) => {
		const k = (n + h / 30) % 12;
		return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
	};
	return [f(0), f(8), f(4)];
};

/** A landscape-like picture (sky, sun, hills), its colours from `seed`. */
export function picture(seed, width = 512, height = 384) {
	const r = hash(seed);
	const hue = r % 360;
	const sky = [hsl(hue, 0.55, 0.32), hsl((hue + 40) % 360, 0.7, 0.75)];
	const hills = [hsl((hue + 180) % 360, 0.25, 0.45), hsl((hue + 200) % 360, 0.3, 0.3), hsl((hue + 210) % 360, 0.35, 0.18)];
	const sun = [width * (0.25 + ((r >> 9) % 50) / 100), height * (0.25 + ((r >> 5) % 15) / 100)];
	const wave = (x, i) => height * (0.58 + i * 0.12) - Math.sin(x / (40 + i * 15) + i * 2 + (r % 7)) * (22 - i * 4) - Math.sin(x / 13 + i) * 4;
	const raw = Buffer.alloc((width * 3 + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (width * 3 + 1)] = 0;
		for (let x = 0; x < width; x++) {
			const t = y / height;
			let c = sky[0].map((v, i) => v + (sky[1][i] - v) * t);
			const d = Math.hypot(x - sun[0], y - sun[1]);
			if (d < height * 0.08) c = [255, 236, 200];
			else if (d < height * 0.3) c = c.map((v, i) => v + ([255, 220, 170][i] - v) * (1 - d / (height * 0.3)) * 0.5);
			for (let i = 0; i < 3; i++) if (y > wave(x, i)) c = hills[i];
			const o = y * (width * 3 + 1) + 1 + x * 3;
			raw[o] = c[0];
			raw[o + 1] = c[1];
			raw[o + 2] = c[2];
		}
	}
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	head[8] = 8;
	head[9] = 2;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A 3 s clip (ffmpeg), or a stub MP4 header when ffmpeg is missing. */
export function clip(seed) {
	try {
		const dir = mkdtempSync(join(tmpdir(), 'fake-comfy-'));
		const out = join(dir, 'clip.mp4');
		const hue = hash(seed) % 360;
		execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `gradients=s=480x270:d=3:speed=0.02:c0=0x${hsl(hue, 0.6, 0.4).map((v) => v.toString(16).padStart(2, '0')).join('')}:c1=0x${hsl((hue + 60) % 360, 0.7, 0.75).map((v) => v.toString(16).padStart(2, '0')).join('')}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-movflags', '+faststart', out], { timeout: 20_000 });
		return readFileSync(out);
	} catch {
		return Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(1000, 7)]);
	}
}

// ---------------------------------------------------------------- console

/**
 * @param options.state - the studio at the start: 'off' or 'ready'.
 * @param options.startMs - how long a studio_start takes.
 * @param options.jobMs - (graph) => ms a prompt runs.
 */
export async function createFakeConsole({ port = 0, state = 'off', startMs = 25_000, stopMs = 6_000, jobMs = () => 20_000, refuseStart = null } = {}) {
	const now = () => Date.now() / 1000;
	const fake = {
		state, since: now() - 3600, lastUsed: now() - 7200, plan: '', why: '', error: '', fallbackState: null,
		prompts: new Map(), uploads: 0, refuseStart, controls: [],
		files: new Map(),
	};
	const llm = { label: 'DeepSeek V4.1 EXL3', nodes: ['node-1', 'node-2'], route: 'spark' };
	const timers = new Set();
	const later = (ms, fn) => {
		const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
		timers.add(id);
	};
	const studio = () => ({
		state: fake.state, node: 'node-1', since: fake.since, last_used: fake.lastUsed, idle_stop_min: 20, job: null,
		error: fake.error, plan: fake.plan, why: fake.why, note: '', manual: false,
		comfy: fake.state === 'ready' ? 'ready' : fake.state === 'starting' ? 'starting' : 'off',
		prev: fake.state === 'off' ? [] : [llm], moved_routes: {},
		fallback: fake.state === 'off' ? null : { id: 'qwen38-27b', label: 'Qwen3.8-27B', node: 'node-2', nodes: ['node-2'], state: fake.fallbackState, error: '' },
		queue: { running: [...fake.prompts.values()].filter((p) => !p.done).length ? 1 : 0, pending: Math.max(0, [...fake.prompts.values()].filter((p) => !p.done).length - 1) },
		settings: { idle_stop_min: 20, fallback_preset: 'qwen38-27b' },
	});
	const serving = () => fake.state === 'off' || fake.state === 'restoring';
	const cluster = () => ({
		nodes: ['node-1', 'node-2'].map((node, i) => ({
			node, ok: true, controller: i === 0,
			memory: { used_bytes: (serving() ? 112 : 64) * 2 ** 30, total_bytes: 122 * 2 ** 30, swap_used_bytes: 0 },
			gpu: { util_pct: serving() ? 71 : 12, temp_c: 58, power_w: 41 },
			vllm: serving() ? [{ up: true, models: [{ id: 'deepseek-v4.1', max_model_len: 131072 }], gen_tokens_per_s: 38.2, prompt_tokens_per_s: 410, requests_running: i === 0 ? 2 : 0, requests_waiting: 0 }] : [],
		})),
	});
	const control = () => ({
		nodes: ['node-1', 'node-2'],
		slots: serving() ? { 'node-1': { id: 'deepseek-v41-exl3', kind: 'model', label: llm.label, nodes: llm.nodes, started: now() - 86400 } } : fake.fallbackState === 'ready' ? { 'node-2': { id: 'qwen38-27b', kind: 'model', label: 'Qwen3.8-27B', nodes: ['node-2'] } } : {},
		routes: { routes: serving() ? [{ name: 'spark', node: 'node-1' }] : [] },
		presets: [{ id: 'deepseek-v41-exl3', label: llm.label, nodes: llm.nodes, kind: 'model' }, { id: 'qwen38-27b', label: 'Qwen3.8-27B', nodes: ['node-2'], kind: 'model' }],
		jobs: [], busy_nodes: [],
	});
	const start = () => {
		fake.state = 'starting';
		fake.since = now();
		fake.error = '';
		fake.plan = 'fallback';
		fake.why = `${llm.label} serves on node-1 + node-2: stopping it, then starting Qwen3.8-27B beside ComfyUI on route spark`;
		fake.fallbackState = 'waiting';
		later(startMs * 0.4, () => { if (fake.state === 'starting') fake.fallbackState = 'starting'; });
		later(startMs, () => {
			if (fake.state !== 'starting') return;
			fake.state = 'ready';
			fake.since = now();
			fake.fallbackState = 'ready';
		});
	};
	const stop = () => {
		fake.state = 'stopping';
		for (const p of fake.prompts.values()) p.done = true;
		later(stopMs / 2, () => { fake.state = 'restoring'; fake.fallbackState = null; });
		later(stopMs, () => { fake.state = 'off'; fake.plan = ''; fake.why = ''; fake.since = now(); });
	};

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url, 'http://x');
		let raw = Buffer.alloc(0);
		for await (const c of req) raw = Buffer.concat([raw, c]);
		const send = (status, body, type = 'application/json') => {
			res.statusCode = status;
			res.setHeader('content-type', type);
			res.end(type === 'application/json' ? JSON.stringify(body) : body);
		};
		if (url.pathname === '/api/studio') return send(200, studio());
		if (url.pathname === '/api/cluster') return send(200, cluster());
		if (url.pathname === '/api/control' && req.method === 'GET') return send(200, control());
		if (url.pathname === '/api/control') {
			const body = JSON.parse(raw.toString() || '{}');
			fake.controls.push(body);
			if (body.action === 'studio_start') {
				if (fake.state === 'ready') return send(200, { ok: true, already: true });
				if (fake.state !== 'off') return send(409, { error: `The Studio is ${fake.state}.` });
				if (fake.refuseStart) {
					const answer = fake.refuseStart;
					fake.refuseStart = null;
					return send(409, answer);
				}
				start();
				return send(202, { ok: true, job: `start-${Date.now()}` });
			}
			if (body.action === 'studio_stop') {
				if (fake.state === 'off') return send(200, { ok: true, already: true });
				stop();
				return send(202, { ok: true, job: `stop-${Date.now()}` });
			}
			return send(400, { error: `Unknown action ${body.action}.` });
		}
		if (url.pathname.startsWith('/api/comfy/')) {
			if (fake.state !== 'ready') return send(409, { error: 'studio is off', state: fake.state });
			fake.lastUsed = now();
			const path = url.pathname.slice('/api/comfy'.length);
			if (path === '/upload/image') {
				fake.uploads++;
				const name = /filename="([^"]+)"/.exec(raw.toString('latin1'))?.[1] ?? 'in.png';
				return send(200, { name, subfolder: 'studio', type: 'input' });
			}
			if (path === '/prompt') {
				const { prompt: graph } = JSON.parse(raw.toString());
				const id = `p${fake.prompts.size + 1}`;
				const pending = [...fake.prompts.values()].filter((p) => !p.done);
				const after = pending.length ? Math.max(...pending.map((p) => p.end)) : Date.now();
				const video = Object.values(graph).some((n) => n.class_type === 'SaveVideo');
				const text = Object.values(graph).map((n) => n.inputs?.text ?? n.inputs?.prompt ?? n.inputs?.value).find((v) => typeof v === 'string' && v.length > 3) ?? id;
				fake.prompts.set(id, { id, start: after, end: after + jobMs(graph), video, seed: `${text}${id}`, done: false });
				return send(200, { prompt_id: id, number: fake.prompts.size, node_errors: {} });
			}
			if (path.startsWith('/history/')) {
				const p = fake.prompts.get(path.slice('/history/'.length));
				if (!p) return send(200, {});
				if (!p.done && Date.now() < p.end) return send(200, {});
				p.done = true;
				const name = p.video ? `${p.id}_00001_.mp4` : `${p.id}_00001_.png`;
				if (!fake.files.has(name)) fake.files.set(name, p.video ? clip(p.seed) : picture(p.seed, 768, 512));
				const outputs = p.video ? { 75: { images: [{ filename: name, subfolder: 'studio', type: 'output' }], animated: [true] } } : { 9: { images: [{ filename: name, subfolder: 'studio', type: 'output' }] } };
				return send(200, { [p.id]: { status: { status_str: 'success', completed: true, messages: [] }, outputs } });
			}
			if (path === '/view') {
				const file = fake.files.get(url.searchParams.get('filename'));
				return file ? send(200, file, 'application/octet-stream') : send(404, { error: 'no file' });
			}
			if (path === '/queue' && req.method === 'GET') {
				const live = [...fake.prompts.values()].filter((p) => !p.done).sort((a, b) => a.start - b.start).map((p, i) => [i, p.id, {}, {}, []]);
				return send(200, { queue_running: live.slice(0, 1), queue_pending: live.slice(1) });
			}
			if (path === '/queue') {
				for (const id of JSON.parse(raw.toString()).delete ?? []) fake.prompts.delete(id);
				return send(200, {});
			}
			if (path === '/interrupt') {
				const id = JSON.parse(raw.toString() || '{}').prompt_id;
				if (id) fake.prompts.delete(id);
				return send(200, {});
			}
		}
		send(404, { error: 'not found' });
	});
	await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
	return {
		fake,
		base: `http://127.0.0.1:${server.address().port}`,
		close: () => {
			for (const id of timers) clearTimeout(id);
			server.close();
		},
	};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const arg = (name, fallback) => {
		const i = process.argv.indexOf(`--${name}`);
		return i > 0 ? process.argv[i + 1] : fallback;
	};
	const speed = Number(arg('speed', '1')) || 1;
	const estimate = (graph) => {
		const classes = Object.values(graph).map((n) => n.class_type ?? '').join(' ');
		const base = /WanImageToVideo|EmptyHunyuanLatentVideo/.test(classes) ? 200 : /LTXV/.test(classes) ? 120 : /Flux/i.test(classes) ? 90 : 35;
		return (base * 1000) / speed;
	};
	const { base } = await createFakeConsole({ port: Number(arg('port', '8790')), state: arg('state', 'off'), startMs: 25_000 / speed, jobMs: estimate });
	console.log(`fake Spark Console on ${base}`);
}
