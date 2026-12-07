/**
 * Tests for the Studio Host half and its agent tools: `node --test test.mjs`.
 *
 * Drives the routes and tools through a stub Cordis context against a stub
 * Spark Console on loopback (its /api/studio, /api/control and the
 * /api/comfy proxy to a fake ComfyUI). No network.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, stat, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, after } from 'node:test';

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(1000, 7)]);

const fake = {
	state: 'off',
	error: '',
	controls: [],
	prompts: [],
	uploads: [],
	interrupts: 0,
	deletes: [],
	historyAfter: 2, // polls before a prompt is done
	polls: new Map(),
	done: new Set(),
	outputs: 'image',
	llm: [],
	helpers: { 'prompt-gemma': { state: 'off' }, 'prompt-caption': { state: 'off' } },
	helperCalls: [],
	workers: null,
	secondFiles: [],
	promptNodes: [],
	failNext: false,
	auth: new Set(),
	refuseStart: null, // a 409 body for the next studio_start
	startFails: null, // the console takes the start, then goes back to off with this error
	plan: 'none',
	fallbackState: null,
	uploadLengths: [],
	since: 1, // a new value is a new studio session (model lists read again)
	pair: null, // the console's pair entry while the studio is ready
	pairRefuse: false,
	frees: [],
};

const server = http.createServer(async (req, res) => {
	fake.auth.add(req.headers.authorization ?? '');
	const url = new URL(req.url, 'http://x');
	let raw = Buffer.alloc(0);
	for await (const chunk of req) raw = Buffer.concat([raw, chunk]);
	const send = (status, body, type = 'application/json') => {
		res.statusCode = status;
		res.setHeader('content-type', type);
		res.end(type === 'application/json' ? JSON.stringify(body) : body);
	};
	if (url.pathname === '/v1/chat/completions') {
		const body = JSON.parse(raw.toString());
		fake.llm.push(body);
		return send(200, { choices: [{ message: { content: `Prompt: A detailed take on ${JSON.stringify(body.messages[1].content).length > 200 ? 'the picture' : 'the idea'}.` } }] });
	}
	if (url.pathname.startsWith('/api/llm/')) {
		const id = url.pathname.split('/')[3];
		const h = fake.helpers[id];
		if (!h || h.state !== 'ready') return send(409, { error: `${id} is not loaded.`, state: h?.state ?? 'off' });
		const body = JSON.parse(raw.toString());
		fake.helperCalls.push({ id, body });
		return send(200, { choices: [{ message: { content: `From ${body.model}: an explicit prompt.` } }] });
	}
	if (url.pathname === '/api/studio') return send(200, { prompters: Object.entries(fake.helpers).map(([id, h]) => ({ id, label: id, node: 'node-2', state: h.state, vision: true })), state: fake.state, node: 'node-1', since: fake.since, last_used: 2, idle_stop_min: 20, job: null, error: fake.error, plan: fake.plan, why: '', note: '', manual: false, comfy: fake.state === 'ready' ? 'ready' : 'off', prev: [{ label: 'DeepSeek V4.1', nodes: ['node-1', 'node-2'], route: 'spark' }], moved_routes: {}, fallback: { id: 'qwen-27b-studio', label: 'Qwen 27B', node: 'node-2', nodes: ['node-2'], state: fake.fallbackState, error: '' }, queue: { running: 0, pending: 0 }, settings: { idle_stop_min: 20, fallback_preset: 'qwen-27b-studio' }, ...(fake.workers && fake.state === 'ready' ? { workers: fake.workers } : {}), ...(fake.pair && fake.state === 'ready' ? { pair: fake.pair } : {}) });
	if (url.pathname === '/api/control') {
		const body = JSON.parse(raw.toString());
		fake.controls.push(body);
		if (body.action === 'studio_start') {
			if (fake.state === 'ready') return send(200, { ok: true, already: true });
			if (fake.refuseStart) { const body = fake.refuseStart; fake.refuseStart = null; return send(409, body); }
			fake.state = 'starting';
			fake.error = '';
			const fails = fake.startFails;
			fake.startFails = null;
			setTimeout(() => { if (fails) { fake.state = 'off'; fake.error = fails; } else fake.state = 'ready'; }, 150);
			return send(202, { ok: true, job: 'j1' });
		}
		if (body.action === 'studio_stop') { fake.state = 'off'; return send(202, { ok: true, job: 'j2' }); }
		if (body.action === 'prompter_load') {
			const h = fake.helpers[body.id];
			if (!h) return send(404, { error: 'Unknown prompt helper.' });
			if (h.noRoom) return send(409, { error: 'needs about 32 GB free on node-2, which has 5 GB now', reason: 'memory' });
			if (h.state === 'ready') return send(200, { ok: true, already: true });
			h.state = 'loading';
			setTimeout(() => { h.state = 'ready'; }, 100);
			return send(202, { ok: true, job: 'j3' });
		}
		if (body.action === 'prompter_unload') {
			const ids = body.id === '*' || !body.id ? Object.keys(fake.helpers) : [body.id];
			const unloading = ids.filter((i) => fake.helpers[i] && fake.helpers[i].state !== 'off');
			for (const i of unloading) fake.helpers[i].state = 'off';
			return send(unloading.length ? 202 : 200, { ok: true, unloading });
		}
		return send(400, { error: 'unknown' });
	}
	if (url.pathname.startsWith('/api/comfy/')) {
		if (fake.state !== 'ready') return send(409, { error: 'studio is off', state: fake.state });
		let path = url.pathname.slice('/api/comfy'.length);
		const at = /^\/@([a-z0-9-]+)(\/.*)$/.exec(path);
		if (at) {
			path = at[2];
			if (path === '/models') return send(200, ['diffusion_models', 'text_encoders', 'vae']);
			if (path.startsWith('/models/')) return send(200, fake.secondFiles.filter((f) => f.startsWith(`${path.slice(8)}/`)).map((f) => f.split('/')[1]));
		}
		if (path === '/free' && req.method === 'POST') { fake.frees.push(at ? at[1] : 'node-1'); return send(200, {}); }
		if (path === '/prompt' && req.method === 'POST' && at?.[1] === 'pair' && fake.pairRefuse) {
			fake.pairRefuse = false;
			return send(400, { error: { message: 'Cannot execute because node DGXMonarchInit does not exist.' }, node_errors: {} });
		}
		if (path === '/prompt' && req.method === 'POST') fake.promptNodes.push(at ? at[1] : 'node-1');
		if (path === '/upload/image') {
			const name = /filename="([^"]+)"/.exec(raw.toString('latin1'))?.[1];
			fake.uploads.push({ name, type: req.headers['content-type'], bytes: raw.length });
			fake.uploadLengths.push(req.headers['content-length']);
			return send(200, { name, subfolder: 'studio', type: 'input' });
		}
		if (path === '/prompt') {
			const body = JSON.parse(raw.toString());
			if (fake.failNext) { fake.failNext = false; return send(400, { error: { message: 'Prompt outputs failed validation' }, node_errors: { 9: { class_type: 'SaveImage', errors: [{ details: 'bad' }] } } }); }
			const id = `p${fake.prompts.length + 1}`;
			fake.prompts.push({ id, ...body });
			fake.polls.set(id, 0);
			return send(200, { prompt_id: id, number: fake.prompts.length, node_errors: {} });
		}
		if (path.startsWith('/history/')) {
			const id = path.slice('/history/'.length);
			const n = (fake.polls.get(id) ?? 0) + 1;
			fake.polls.set(id, n);
			if (n < fake.historyAfter) return send(200, {});
			fake.done.add(id);
			const outputs = fake.outputs === 'video'
				? { 75: { images: [{ filename: 'clip_00001_.mp4', subfolder: 'studio', type: 'output' }], animated: [true] } }
				: { 461: { images: [{ filename: 'img_00001_.png', subfolder: 'studio', type: 'output' }, { filename: 'prev.png', subfolder: '', type: 'temp' }] }, '459:472': { text: ['an enhanced prompt'] } };
			return send(200, { [id]: { status: { status_str: 'success', completed: true, messages: [] }, outputs } });
		}
		if (path === '/view') return send(200, url.searchParams.get('filename').endsWith('.mp4') ? MP4 : PNG, 'application/octet-stream');
		if (path === '/queue' && req.method === 'GET') {
			const running = fake.prompts.filter((p) => !fake.done.has(p.id)).map((p, i) => [i, p.id, {}, {}, []]);
			return send(200, { queue_running: running.slice(0, 1), queue_pending: running.slice(1) });
		}
		if (path === '/queue') { fake.deletes.push(JSON.parse(raw.toString())); return send(200, {}); }
		if (path === '/interrupt') { fake.interrupts++; return send(200, {}); }
	}
	send(404, { error: 'not found' });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(join(tmpdir(), 'studio-test-'));
process.env.HOME = join(dir, 'home');
process.env.DSH_HOME = join(dir, 'dsh');
process.env.STUDIO_CONSOLE_URL = base;
process.env.SPARK_CONSOLE_TOKEN = 'tok';
process.env.STUDIO_MAX_GB = '20';
process.env.LITELLM_BASE_URL = `${base}/v1`;
process.env.LITELLM_API_KEY = 'llm-key';

const { apply, enabled, comfyUrl, comfyPairUrl, slimState, serveFile } = await import('./index.js');
const { createStudioConsole, consoleUrl } = await import('./console.js');

const routes = new Map();
const tools = new Map();
const effects = [];
const prompts = [];
const saved = [];
const ctx = {
	effect: (fn) => effects.push(fn()),
	connection: { fetch: { register: (route) => routes.set(route.path, route) } },
	tools: { register: (tool) => tools.set(tool.name, tool) },
	get: (key) => ({
		sessionController: { prompt: async (request) => { prompts.push(request); return { accepted: true }; } },
		attachments: { saveImage: async ({ data, mediaType, name }) => { saved.push(name); return { attachmentId: `att-${saved.length}`, mediaType, bytes: data.length, width: 1, height: 1, name }; } },
		llm: { resolveModelInfo: async (_provider, model) => ({ inputModalities: model === 'vision' ? ['text', 'image'] : ['text'] }) },
	})[key],
};
await apply(ctx, { pollMs: 40, stateTtlMs: 0, comfyUrl: 'https://comfy.example.org/' });

after(async () => {
	for (const dispose of effects) dispose?.();
	server.close();
	await rm(dir, { recursive: true, force: true });
});

const call = async (path, init = {}) => {
	const request = new Request(`http://h${path}`, init);
	const response = await routes.get(path.split('?')[0]).fetch(request);
	const type = response.headers.get('content-type') ?? '';
	return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
};
const post = (path, body) => call(path, { method: 'POST', body: JSON.stringify(body) });
const until = async (fn, ms = 15_000) => {
	const end = Date.now() + ms;
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (Date.now() > end) throw new Error('timed out');
		await new Promise((r) => setTimeout(r, 20));
	}
};
const jobState = async (id) => (await call(`/api/studio/job?id=${id}`)).body.job;
const exec = (model = 'vision', signal = AbortSignal.timeout(20_000)) => ({ signal, agent: { options: { provider: 'litellm', model }, session: { header: { id: 'sess-1', cwd: join(dir, 'home') }, requestHeader: () => undefined } } });

test('enabled follows the console route; members get only /enabled', async () => {
	assert.equal(enabled({}), false);
	assert.equal(enabled({ SPARK_CONSOLE_URL: 'https://console.example.org' }), true);
	assert.equal(consoleUrl({ SPARK_CONSOLE_URL: 'a', STUDIO_CONSOLE_URL: 'b' }), 'b');
	assert.equal(comfyUrl({}), '', 'no default host: the link is hidden until STUDIO_COMFY_URL is set');
	assert.equal(comfyUrl({ STUDIO_COMFY_URL: 'https://comfy.example.org/x' }), 'https://comfy.example.org/x');
	assert.equal(comfyUrl({ STUDIO_COMFY_URL: 'off' }), '');
	assert.equal(comfyUrl({ STUDIO_COMFY_URL: 'javascript:alert(1)' }), '');
	assert.equal(comfyPairUrl({}), '');
	assert.equal(comfyPairUrl({ STUDIO_COMFY_PAIR_URL: 'https://pair.example.org' }), 'https://pair.example.org/');
	assert.equal(comfyPairUrl({ STUDIO_COMFY_PAIR_URL: 'off' }), '');
	const off = new Map();
	await apply({ effect: () => {}, connection: { fetch: { register: (r) => off.set(r.path, r) } }, tools: { register: () => assert.fail('no tools for a member') } }, { enabled: false });
	assert.deepEqual([...off.keys()], ['/api/studio/enabled']);
	assert.deepEqual((await call('/api/studio/enabled')).body, { enabled: true });
});

test('state, presets, start and stop', async () => {
	const s = await call('/api/studio/state');
	assert.equal(s.status, 200);
	assert.equal(s.body.state, 'off');
	assert.equal(s.body.fallback.node, 'node-2');
	assert.equal(s.body.controls, true);
	assert.equal(s.body.comfyUrl, 'https://comfy.example.org/', 'the Full studio link');
	assert.deepEqual(slimState({ state: 'weird' }).state, 'unknown');
	const listed = (await call('/api/studio/presets')).body;
	const presets = listed.presets;
	assert.equal(presets.length, 13);
	assert.equal(presets.find((p) => p.id === 'image_edit').pair, true, 'images may run on both Sparks');
	assert.equal(presets.find((p) => p.id === 'video_fast').pair, false, 'videos stay on one Spark by default');
	assert.equal(presets.find((p) => p.id === 'image_edit').defaults.rewrite, 'auto');
	assert.equal(listed.promptModels[0].label, 'Sparks LLM');
	assert.deepEqual(presets.find((p) => p.id === 'video_fast').knobs.seconds, { min: 2, max: 10, default: 5 });
	assert.ok(fake.auth.has('Bearer tok'), 'the console token is sent');
});

test('a job waits for the studio, then runs, downloads and serves its image', async () => {
	const created = await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'a red fox in snow', aspect: 'portrait', seed: 42 });
	assert.equal(created.status, 201);
	const id = created.body.job.id;
	await until(async () => (await jobState(id)).state === 'waiting_for_studio');
	assert.equal(fake.prompts.length, 0, 'nothing is sent while the studio is off');
	assert.equal((await post('/api/studio/start', {})).status, 202);
	assert.deepEqual(fake.controls.at(-1), { action: 'studio_start', drain: true });
	const done = await until(async () => { const j = await jobState(id); return j.state === 'done' && j; });
	const graph = fake.prompts[0].prompt;
	assert.equal(graph['459:458'].inputs.seed, 42);
	assert.equal(graph['13'].inputs.aspect_ratio, '2:3 (Portrait Photo)');
	assert.equal(graph['459:474'].inputs.on_false, 'a red fox in snow');
	assert.ok(Object.values(graph).every((n) => !('_meta' in n)));
	assert.equal(done.outputs.length, 1, 'temp previews are not kept');
	assert.equal(done.outputs[0].kind, 'image');
	assert.equal(done.outputs[0].width, 1);
	assert.equal(done.enhancedPrompt, 'an enhanced prompt');
	assert.ok(done.durationMs >= 0);
	assert.equal(done.params.seed, 42);
	const file = await call(done.outputs[0].url);
	assert.equal(file.status, 200);
	assert.equal(file.headers.get('content-type'), 'image/png');
	assert.deepEqual(file.body, PNG);
	const list = (await call('/api/studio/jobs')).body;
	assert.equal(list.jobs[0].id, id);
	const persisted = JSON.parse(await readFile(join(process.env.DSH_HOME, 'studio', 'jobs.json'), 'utf8'));
	assert.equal(persisted.jobs[0].id, id);
});

test('upload, image-to-video, Range on the video, delete', async () => {
	const up = await call('/api/studio/upload', { method: 'POST', body: PNG, headers: { 'content-type': 'image/png' } });
	assert.equal(up.status, 201);
	assert.match(up.body.id, /\.png$/);
	assert.equal((await call('/api/studio/upload', { method: 'POST', body: Buffer.from('hello'), headers: { 'content-type': 'text/plain' } })).status, 415);
	assert.equal((await post('/api/studio/jobs', { preset: 'video_fast_from_image', prompt: 'x' })).status, 400, 'an image preset needs an image');
	fake.outputs = 'video';
	const created = await post('/api/studio/jobs', { preset: 'video_fast_from_image', prompt: 'the fox runs', image: up.body.id, seconds: 3 });
	const done = await until(async () => { const j = await jobState(created.body.job.id); return j.state === 'done' && j; });
	fake.outputs = 'image';
	assert.equal(fake.uploads.at(-1).name, up.body.id);
	assert.match(fake.uploads.at(-1).type, /^multipart\/form-data; boundary=/);
	assert.equal(Number(fake.uploadLengths.at(-1)), fake.uploads.at(-1).bytes, 'the upload carries a Content-Length');
	const graph = fake.prompts.at(-1).prompt;
	assert.equal(graph['395'].inputs.image, `studio/${up.body.id}`);
	assert.equal(graph['398:362'].inputs.value, 3);
	const video = done.outputs[0];
	assert.equal(video.kind, 'video');
	assert.equal(video.mediaType, 'video/mp4');
	const part = await call(video.url, { headers: { range: 'bytes=10-19' } });
	assert.equal(part.status, 206);
	assert.equal(part.headers.get('content-range'), `bytes 10-19/${MP4.length}`);
	assert.deepEqual(part.body, MP4.subarray(10, 20));
	const tail = await call(video.url, { headers: { range: 'bytes=-5' } });
	assert.deepEqual(tail.body, MP4.subarray(MP4.length - 5));
	assert.equal((await call(video.url, { headers: { range: 'bytes=99999-' } })).status, 416);
	assert.equal((await call('/api/studio/file?id=../../etc/passwd')).status, 400);
	assert.equal((await post('/api/studio/delete', { id: done.id })).status, 200);
	assert.equal((await call(video.url)).status, 404);
	assert.equal((await call(`/api/studio/job?id=${done.id}`)).status, 404);
});

test('improve: the prompt generator rewrites the idea, with the uploaded image when there is one', async () => {
	const text = await post('/api/studio/improve', { preset: 'image_fast', prompt: 'a perfume packshot' });
	assert.equal(text.status, 200);
	assert.deepEqual(text.body, { prompt: 'A detailed take on the idea.', model: 'spark', usedImage: false });
	assert.match(fake.llm.at(-1).messages[0].content, /text-to-image/);
	const up = await call('/api/studio/upload', { method: 'POST', body: PNG, headers: { 'content-type': 'image/png' } });
	const edit = await post('/api/studio/improve', { preset: 'image_edit', prompt: 'remove the couch', image: up.body.id });
	assert.equal(edit.body.usedImage, true);
	assert.match(fake.llm.at(-1).messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
	assert.equal((await post('/api/studio/improve', { preset: 'image_fast', prompt: 'x', model: 'gpt-6' })).status, 400);
	assert.equal((await post('/api/studio/improve', { preset: 'nope', prompt: 'x' })).status, 400);
	assert.equal((await post('/api/studio/improve', { preset: 'image_fast', prompt: ' ' })).status, 400);
});

test('improve and describe with a Sparks helper: loaded on demand, 202 while it loads', async () => {
	const listed = (await call('/api/studio/presets')).body.promptModels.map((m) => m.id);
	assert.deepEqual(listed, ['spark', 'sparks:prompt-gemma', 'sparks:prompt-caption']);
	const first = await post('/api/studio/improve', { preset: 'image_fast', prompt: 'a nude portrait', model: 'sparks:prompt-gemma' });
	assert.equal(first.status, 202);
	assert.equal(first.body.loading, true);
	assert.match(first.body.error, /Loading Gemma 4 26B NSFW on node-2/);
	assert.ok(fake.controls.some((c) => c.action === 'prompter_load' && c.id === 'prompt-gemma'));
	const still = await post('/api/studio/improve', { preset: 'image_fast', prompt: 'a nude portrait', model: 'sparks:prompt-gemma' });
	assert.ok([200, 202].includes(still.status));
	await new Promise((r) => setTimeout(r, 150));
	const done = await post('/api/studio/improve', { preset: 'image_fast', prompt: 'a nude portrait', model: 'sparks:prompt-gemma' });
	assert.equal(done.status, 200, JSON.stringify(done.body));
	assert.deepEqual(done.body, { prompt: 'From spark-prompt-gemma: an explicit prompt.', model: 'sparks:prompt-gemma', usedImage: false });
	assert.match(fake.helperCalls.at(-1).body.messages[0].content, /adults/);
	const up = await call('/api/studio/upload', { method: 'POST', body: PNG, headers: { 'content-type': 'image/png' } });
	fake.helpers['prompt-caption'].state = 'ready';
	const described = await post('/api/studio/describe', { image: up.body.id });
	assert.equal(described.status, 200, JSON.stringify(described.body));
	assert.equal(described.body.model, 'sparks:prompt-caption');
	assert.equal(fake.helperCalls.at(-1).body.messages[1].content[0].type, 'image_url');
	assert.equal((await post('/api/studio/describe', {})).status, 400);
	fake.helpers['prompt-caption'] = { state: 'off', noRoom: true };
	const full = await post('/api/studio/describe', { image: up.body.id });
	assert.equal(full.status, 409);
	assert.match(full.body.error, /32 GB free on node-2/);
});

test('switching the prompt model loads the new helper and a gateway model unloads them', async () => {
	fake.helpers['prompt-gemma'] = { state: 'off' };
	fake.helpers['prompt-caption'] = { state: 'off' };
	const first = await post('/api/studio/helper', { model: 'sparks:prompt-gemma' });
	assert.equal(first.status, 202, JSON.stringify(first.body));
	assert.equal(first.body.loading, true);
	await new Promise((r) => setTimeout(r, 150));
	const ready = await post('/api/studio/helper', { model: 'sparks:prompt-gemma' });
	assert.equal(ready.status, 200, JSON.stringify(ready.body));
	assert.equal(ready.body.ready, true);
	const back = await post('/api/studio/helper', { model: 'spark' });
	assert.equal(back.status, 200, JSON.stringify(back.body));
	assert.equal(back.body.ready, false);
	assert.deepEqual(back.body.unloading, ['prompt-gemma']);
	assert.ok(fake.controls.some((c) => c.action === 'prompter_unload' && c.id === '*'));
	assert.equal(fake.helpers['prompt-gemma'].state, 'off');
});

test('test set: a run makes the input first, rewrites the after prompts, and is served with its files', async () => {
	const first = await call('/api/studio/bench');
	assert.ok(first.body.cases.some((c) => c.id === 'edit_couch'));
	assert.equal((await post('/api/studio/bench', { cases: ['edit_couch'] })).status, 202);
	assert.equal((await post('/api/studio/bench', {})).status, 409, 'one run at a time');
	const run = await until(async () => { const b = (await call('/api/studio/bench')).body; return !b.running && b.runs[0]; }, 30_000);
	assert.deepEqual(run.cases.map((c) => c.id), ['room', 'edit_couch']);
	const edit = run.cases[1].variants;
	assert.equal(edit.before.prompt, 'remove the couch');
	assert.equal(edit.before.enhance, false);
	assert.equal(edit.after.improved, true);
	assert.match(edit.after.prompt, /^A detailed take on/);
	assert.equal(edit.after.state, 'done', edit.after.error);
	assert.ok(edit.after.checks.find((c) => c.name === 'finished').ok);
	const file = await call(`/api/studio/bench/file?run=${run.run}&id=${edit.after.outputs[0].id}`);
	assert.equal(file.status, 200);
	assert.equal((await call(`/api/studio/bench/file?run=../x&id=${edit.after.outputs[0].id}`)).status, 404);
});

test('two workers: jobs run on both Sparks, each on one that has its models', async () => {
	fake.state = 'ready';
	fake.workers = [{ node: 'node-1', path: '', state: 'ready', queue: { running: 0, pending: 0 } }, { node: 'node-2', path: '@node-2', state: 'ready', queue: { running: 0, pending: 0 } }];
	fake.secondFiles = ['diffusion_models/qwen_image_2.1_int8_convrot.safetensors', 'text_encoders/qwen3vl_8b_int8_convrot.safetensors', 'vae/qwen_image_2.1_vae_bf16.safetensors', 'text_encoders/qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.safetensors'];
	fake.promptNodes.length = 0;
	fake.historyAfter = 6;
	try {
		const best = (await post('/api/studio/jobs', { preset: 'image_best', prompt: 'flux only on node-1' })).body.job;
		const a = (await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'qwen one' })).body.job;
		const b = (await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'qwen two' })).body.job;
		await until(async () => fake.promptNodes.length >= 2);
		assert.deepEqual(fake.promptNodes.slice(0, 2).sort(), ['node-1', 'node-2'], 'two at once, one per Spark');
		const done = await until(async () => { const js = await Promise.all([best, a, b].map((j) => jobState(j.id))); return js.every((j) => j.state === 'done') && js; }, 30_000);
		assert.equal(done[0].node, 'node-1', 'FLUX is not on node-2');
		assert.ok(done.some((j) => j.node === 'node-2'));
		assert.equal(done.find((j) => j.node === 'node-2').preset, 'image_fast');
	} finally {
		fake.workers = null;
		fake.historyAfter = 2;
	}
});

test('pair: a lone image job runs on both Sparks after the one-Spark ComfyUIs unload; a refusal falls back', async () => {
	const { requiredFiles, getPreset } = await import('./presets.js');
	fake.state = 'ready';
	fake.workers = [{ node: 'node-1', path: '', state: 'ready', queue: { running: 0, pending: 0 } }, { node: 'node-2', path: '@node-2', state: 'ready', queue: { running: 0, pending: 0 } }];
	fake.pair = { node: 'node-1', state: 'ready', error: '', path: '@pair', nodes: ['node-1', 'node-2'], queue: { running: 0, pending: 0 } };
	const files = ['image_fast', 'video_fast'].flatMap((id) => requiredFiles(getPreset(id), getPreset(id).normalize({ prompt: 'x', seed: 1 })));
	fake.secondFiles = files.map((f) => `diffusion_models/${f}`);
	fake.since = 2;
	fake.promptNodes.length = 0;
	fake.frees.length = 0;
	fake.outputs = 'image';
	try {
		const i = (await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'a lighthouse' })).body.job;
		const done = await until(async () => { const j = await jobState(i.id); return j.state === 'done' && j; }, 30_000);
		assert.equal(done.pair, true);
		assert.equal(fake.promptNodes.at(-1), 'pair');
		assert.deepEqual(fake.frees.slice(0, 2).sort(), ['node-1', 'node-2'], 'the one-Spark ComfyUIs unload first');
		const graph = fake.prompts.at(-1).prompt;
		assert.ok(Object.values(graph).some((n) => n.class_type === 'DGXMonarchInit'));
		assert.ok(!Object.values(graph).some((n) => n.class_type === 'UNETLoader'));
		// While a pair render runs, nothing else starts: it holds both Sparks.
		fake.historyAfter = 1000;
		const h = (await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'a lighthouse, held' })).body.job;
		await until(async () => { const j = await jobState(h.id); return j.state === 'running' && j.pair && j; }, 30_000);
		const held = (await post('/api/studio/jobs', { preset: 'video_fast', prompt: 'a fox, waiting' })).body.job;
		await new Promise((r) => setTimeout(r, 2500));
		assert.equal((await jobState(held.id)).state, 'queued', 'a one-Spark job waits for the pair render');
		assert.equal(fake.promptNodes.at(-1), 'pair');
		fake.historyAfter = 2;
		await until(async () => { const j = await jobState(h.id); return j.state === 'done' && j; }, 30_000);
		fake.outputs = 'video';
		const after = await until(async () => { const j = await jobState(held.id); return j.state === 'done' && j; }, 30_000);
		assert.equal(after.pair, false);
		// A video stays on one Spark (STUDIO_PAIR defaults to image), and the pair frees its models first.
		fake.outputs = 'video';
		const v = (await post('/api/studio/jobs', { preset: 'video_fast', prompt: 'a fox in the snow' })).body.job;
		const vid = await until(async () => { const j = await jobState(v.id); return j.state === 'done' && j; }, 30_000);
		assert.equal(vid.pair, false);
		assert.ok(fake.frees.includes('pair'), 'the pair gives its memory back before a one-Spark job');
		// The pair refuses the graph: the job runs on one Spark instead.
		fake.outputs = 'image';
		fake.pairRefuse = true;
		const r = (await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'a lighthouse again' })).body.job;
		const back = await until(async () => { const j = await jobState(r.id); return j.state === 'done' && j; }, 30_000);
		assert.equal(back.pair, false);
		assert.notEqual(fake.promptNodes.at(-1), 'pair');
		// Busy one-Spark ComfyUIs: no pair.
		fake.workers[1].queue = { running: 1, pending: 0 };
		const b = (await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'a lighthouse, busy' })).body.job;
		const busy = await until(async () => { const j = await jobState(b.id); return j.state === 'done' && j; }, 30_000);
		assert.equal(busy.pair, false);
	} finally {
		fake.workers = null;
		fake.pair = null;
		fake.pairRefuse = false;
		fake.outputs = 'image';
		fake.historyAfter = 2;
	}
});

test('cancel a running job interrupts ComfyUI; a refused graph fails the job', async () => {
	fake.historyAfter = 1000;
	const created = await post('/api/studio/jobs', { preset: 'image_best', prompt: 'slow' });
	await until(async () => (await jobState(created.body.job.id)).state === 'running');
	const cancelled = await post('/api/studio/cancel', { id: created.body.job.id });
	assert.equal(cancelled.body.job.state, 'cancelled');
	assert.equal(fake.interrupts, 1);
	fake.historyAfter = 2;
	fake.failNext = true;
	const bad = await post('/api/studio/jobs', { preset: 'image_fast', prompt: 'refused' });
	const failed = await until(async () => { const j = await jobState(bad.body.job.id); return j.state === 'failed' && j; });
	assert.match(failed.error, /refused the graph/);
});

test('studio_generate: starts the studio, waits, returns the image attached and linked', async () => {
	await post('/api/studio/stop', {});
	assert.equal(fake.state, 'off');
	const tool = tools.get('studio_generate');
	assert.ok(tool.timeoutMs > 900_000);
	const value = await tool.execute({ preset: 'image_fast', prompt: 'a lighthouse', wait_seconds: 20 }, exec('vision'));
	assert.equal(value.status, 'done');
	assert.equal(fake.controls.at(-1).action, 'studio_start', 'the tool started the studio itself');
	const [file] = value.files;
	assert.equal(file.attachment.attachmentId, `att-${saved.length}`);
	assert.match(file.markdown, /^!\[Quick image\]\(\/api\/studio\/file\?id=/);
	assert.equal((await stat(file.path)).size, PNG.length, 'linked into $HOME/studio');
	assert.ok(file.path.startsWith(join(process.env.HOME, 'studio')));
	const blocks = tool.output.render({}, value);
	assert.equal(blocks[0].type, 'text');
	assert.deepEqual(blocks.slice(1).map((b) => b.type), ['image']);
	const textOnly = await tool.execute({ preset: 'image_fast', prompt: 'a boat', wait_seconds: 20 }, exec('text-only'));
	assert.equal(textOnly.files[0].attachment, undefined, 'no image block for a text-only model');
});

test('studio_generate: a long render returns a job id, then posts the result into the chat', async () => {
	fake.historyAfter = 6;
	const tool = tools.get('studio_generate');
	const value = await tool.execute({ preset: 'image_fast', prompt: 'a slow sunset', wait_seconds: 0 }, exec('vision'));
	assert.ok(['queued', 'running', 'uploading'].includes(value.status));
	assert.match(value.note, /posted into this chat/);
	const message = await until(() => prompts.find((p) => JSON.stringify(p).includes(value.jobId)));
	assert.equal(message.sessionId, 'sess-1');
	assert.equal(message.mode, 'queue');
	assert.match(message.content[0].text, /is done/);
	assert.equal(message.content[1].type, 'image');
	assert.equal(message.content[1].mediaType, 'image/png');
	fake.historyAfter = 2;
	const status = await tools.get('studio_status').execute({ job: value.jobId }, exec());
	assert.equal(status.job.state, 'done');
	assert.ok(status.job.files[0].path.endsWith('.png'));
	const overview = await tools.get('studio_status').execute({}, exec());
	assert.equal(overview.presets.length, 13);
	assert.ok(overview.jobs.length > 0);
});

test('a refused start (409) is shown as is and tried again; a failed start fails the job', async () => {
	const { retryDelay } = await import('./jobs.js');
	assert.equal(retryDelay('A night eval campaign is stopping: try again in about 4 min.'), 4 * 60_000);
	assert.equal(retryDelay('busy'), 3 * 60_000);
	await post('/api/studio/stop', {});
	fake.refuseStart = { error: 'A night eval campaign is stopping: try again in about 1 min.', reason: 'evals' };
	const refused = await post('/api/studio/start', {});
	assert.equal(refused.status, 409);
	assert.deepEqual(refused.body, { error: 'A night eval campaign is stopping: try again in about 1 min.', reason: 'evals' }, 'the console answer is passed on');

	const { createJobs } = await import('./jobs.js');
	const { createStudio } = await import('./state.js');
	let clock = Date.now();
	const consoleClient = createStudioConsole({ base, token: 'tok' });
	const studio = createStudio(consoleClient, { ttlMs: 0 });
	const jobs = createJobs({ root: join(dir, 'retry'), console: consoleClient, studio, pollMs: 20, now: () => clock });
	fake.refuseStart = { error: 'Another model change is still running on node-1: try again in about 2 min.', reason: 'busy' };
	const job = await jobs.create({ preset: 'image_fast', prompt: 'later', autoStart: true });
	const waiting = await until(async () => { const j = await jobs.get(job.id); return j.notice && j; });
	assert.equal(waiting.state, 'waiting_for_studio');
	assert.match(waiting.notice, /Another model change is still running/);
	assert.equal(fake.state, 'off', 'not started yet');
	clock += 2 * 60_000 + 1000; // the minutes the console named
	jobs.kick();
	await until(async () => (await jobs.get(job.id)).state === 'done');
	assert.equal((await jobs.get(job.id)).notice, '', 'the notice goes once the studio is ready');

	await post('/api/studio/stop', {});
	fake.startFails = 'ComfyUI did not answer /system_stats in 300 s.';
	const doomed = await jobs.create({ preset: 'image_fast', prompt: 'never', autoStart: true });
	const failed = await until(async () => { const j = await jobs.get(doomed.id); return j.state === 'failed' && j; });
	assert.match(failed.error, /did not start: ComfyUI did not answer/);
	jobs.stop();
});

test('studio_generate returns early while the studio start takes the chat model away', async () => {
	await post('/api/studio/stop', {});
	fake.plan = 'fallback';
	fake.fallbackState = 'starting';
	fake.historyAfter = 150; // about 6 s of rendering
	const started = Date.now();
	const value = await tools.get('studio_generate').execute({ preset: 'image_fast', prompt: 'while the LLM is away', wait_seconds: 60 }, exec('vision'));
	assert.ok(Date.now() - started < 30_000, 'did not wait the full minute');
	assert.ok(['starting_studio', 'running', 'queued', 'uploading'].includes(value.status), value.status);
	assert.match(value.note, /model is away/);
	const { llmAway } = await import('./state.js');
	assert.equal(llmAway({ state: 'ready', plan: 'fallback', fallback: { state: 'ready' } }), false);
	assert.equal(llmAway({ state: 'ready', plan: 'stopped' }), true);
	assert.equal(llmAway({ state: 'ready', plan: 'moved_route' }), false);
	assert.equal(llmAway({ state: 'off', plan: 'fallback' }), false);
	await until(() => prompts.find((p) => JSON.stringify(p).includes(value.jobId)), 15_000);
	fake.plan = 'none';
	fake.fallbackState = null;
	fake.historyAfter = 2;
});

test('the gallery is capped: oldest first', async () => {
	const { createJobs } = await import('./jobs.js');
	const root = join(dir, 'cap');
	const consoleClient = createStudioConsole({ base, token: 'tok' });
	const studio = { state: async () => ({ state: 'ready' }), start: async () => {} };
	const jobs = createJobs({ root, console: consoleClient, studio, pollMs: 20, limitBytes: PNG.length * 2 });
	const ids = [];
	for (const prompt of ['one', 'two', 'three']) {
		const job = await jobs.create({ preset: 'image_fast', prompt });
		ids.push(job.id);
		await until(async () => (await jobs.get(job.id)).state === 'done');
	}
	// The job is saved done just before the prune runs.
	const left = (await until(async () => { const l = await jobs.list(); return l.length === 2 && l; })).map((j) => j.id);
	assert.deepEqual(left, [ids[2], ids[1]], 'the oldest job and its file went');
	assert.equal(await jobs.pathOf(`${ids[0]}-0.png`), null);
	jobs.stop();
});

test('serveFile answers HEAD with the size', async () => {
	const response = await serveFile({ path: '/nonexistent', size: 10, mediaType: 'video/mp4' }, new Request('http://h/', { method: 'HEAD' }), {});
	assert.equal(response.headers.get('content-length'), '10');
	assert.equal(response.headers.get('accept-ranges'), 'bytes');
});

// ---------------------------------------------------------------- review fixes
// A fake ComfyUI in memory, for the queue alone (no server).
function fakeComfy({ history, view, onHistory } = {}) {
	const calls = { view: 0, history: 0, prompt: 0, upload: 0 };
	return {
		calls,
		comfy: async (path, options = {}) => {
			if (path === '/prompt') { calls.prompt++; return { prompt_id: `p${calls.prompt}` }; }
			if (path.startsWith('/history/')) {
				calls.history++;
				await onHistory?.();
				const id = decodeURIComponent(path.slice('/history/'.length));
				return history ? history(id) : { [id]: { status: { completed: true, status_str: 'success' }, outputs: { 9: { images: [{ filename: 'a.png', subfolder: 'studio', type: 'output' }] } } } };
			}
			if (path === '/queue') return options.method ? {} : { queue_running: [], queue_pending: [] };
			if (path === '/interrupt') return {};
			throw new Error(`unexpected ${path}`);
		},
		comfyRaw: async () => { calls.view++; return view ? view() : new Response(PNG); },
		uploadImage: async () => { calls.upload++; return { name: 'x.png', subfolder: 'studio' }; },
	};
}
const ready = { state: async () => ({ state: 'ready' }), start: async () => ({ status: 202, data: {} }) };

test('a failed download is tried again, then fails the job; the queue moves on', async () => {
	const { createJobs, MAX_TRANSFER_TRIES } = await import('./jobs.js');
	const fake = fakeComfy({ view: () => { throw new Error('view timed out'); } });
	const jobs = createJobs({ root: join(dir, 'retry-dl'), console: fake, studio: ready, pollMs: 10 });
	const first = await jobs.create({ preset: 'image_fast', prompt: 'one' });
	const second = await jobs.create({ preset: 'image_fast', prompt: 'two' });
	await until(async () => (await jobs.get(first.id)).state === 'failed');
	assert.equal(fake.calls.view, MAX_TRANSFER_TRIES);
	assert.match((await jobs.get(first.id)).error, /Could not download the result: view timed out/);
	await until(async () => (await jobs.get(second.id)).promptId !== null); // the next job was not blocked
	jobs.stop();
});

test('uploading and downloading jobs left by a restart are recovered on load, a bounded number of times', async () => {
	const { createJobs, MAX_TRANSFER_TRIES } = await import('./jobs.js');
	const root = join(dir, 'recover');
	await mkdir(root, { recursive: true });
	const base = { preset: 'image_fast', kind: 'image', label: 'Quick image', params: { prompt: 'x', aspect: 'square', quality: 'normal', seed: 1 }, error: '', createdAt: 1, outputs: [], enhancedPrompt: null, notify: null };
	await writeFile(join(root, 'jobs.json'), JSON.stringify({ version: 1, jobs: [
		{ ...base, id: 'job-upload-1', state: 'uploading', promptId: null },
		{ ...base, id: 'job-downld-1', state: 'downloading', promptId: 'p-old', startedAt: 1 },
		{ ...base, id: 'job-worn-out', state: 'downloading', promptId: 'p-worn', transferTries: MAX_TRANSFER_TRIES - 1 },
	] }));
	const fake = fakeComfy();
	const jobs = createJobs({ root, console: fake, studio: { state: async () => ({ state: 'off' }), start: ready.start }, pollMs: 10 });
	const byId = Object.fromEntries((await jobs.list()).map((j) => [j.id, j]));
	assert.equal(byId['job-upload-1'].state, 'queued', 'an upload is sent again');
	assert.equal(byId['job-downld-1'].state, 'running', 'a download reads /history again');
	assert.equal(byId['job-worn-out'].state, 'failed');
	assert.match(byId['job-worn-out'].error, /download was cut off 3 times/);
	const onDisk = JSON.parse(await readFile(join(root, 'jobs.json'), 'utf8')).jobs;
	assert.deepEqual(onDisk.map((j) => j.state), ['queued', 'running', 'failed'], 'the recovery is saved');
	jobs.stop();
});

test('concurrent first calls share one load: no job is lost', async () => {
	const { createJobs } = await import('./jobs.js');
	const jobs = createJobs({ root: join(dir, 'concurrent'), console: fakeComfy(), studio: { state: async () => ({ state: 'off' }), start: ready.start }, pollMs: 10_000 });
	const made = await Promise.all(['a', 'b', 'c', 'd'].map((prompt) => jobs.create({ preset: 'image_fast', prompt })));
	const listed = new Set((await jobs.list()).map((j) => j.id));
	for (const job of made) assert.ok(listed.has(job.id), `${job.id} is kept`);
	jobs.stop();
});

test('past maxJobs only finished jobs are evicted, with their files', async () => {
	const { createJobs } = await import('./jobs.js');
	const root = join(dir, 'evict');
	await mkdir(join(root, 'files'), { recursive: true });
	const base = { preset: 'image_fast', kind: 'image', label: 'Quick image', params: { prompt: 'x', aspect: 'square', quality: 'normal', seed: 1 }, error: '', outputs: [], notify: null };
	// Newest first: an old unfinished job sits at the very end.
	const stored = [
		{ ...base, id: 'job-done-new', state: 'done', createdAt: 3, outputs: [{ id: 'job-done-new-0.png', bytes: 1 }] },
		{ ...base, id: 'job-done-old', state: 'done', createdAt: 2, outputs: [{ id: 'job-done-old-0.png', bytes: 1 }] },
		{ ...base, id: 'job-waiting', state: 'waiting_for_studio', createdAt: 1 },
	];
	for (const j of stored) for (const o of j.outputs) await writeFile(join(root, 'files', o.id), 'x');
	await writeFile(join(root, 'jobs.json'), JSON.stringify({ version: 1, jobs: stored }));
	const jobs = createJobs({ root, console: fakeComfy(), studio: { state: async () => ({ state: 'off' }), start: ready.start }, pollMs: 10_000, maxJobs: 3 });
	const fresh = await jobs.create({ preset: 'image_fast', prompt: 'new' });
	assert.deepEqual((await jobs.list()).map((j) => j.id), [fresh.id, 'job-done-new', 'job-waiting'], 'the oldest finished job went, the unfinished one stayed');
	assert.deepEqual(await readdir(join(root, 'files')), ['job-done-new-0.png'], 'its file went with it');
	jobs.stop();
});

test('a cancel during an in-flight /history read stands', async () => {
	const { createJobs } = await import('./jobs.js');
	let jobs;
	let target;
	const notified = [];
	const fake = fakeComfy({ onHistory: async () => { if (target) await jobs.cancel(target); } });
	jobs = createJobs({ root: join(dir, 'cancel-race'), console: fake, studio: ready, pollMs: 10, notify: async (j) => notified.push(j.id) });
	const job = await jobs.create({ preset: 'image_fast', prompt: 'x', notify: { armed: true } });
	target = job.id; // armed before the runner's first tick (50 ms): the first /history read cancels it
	await until(async () => fake.calls.history > 0 && (await jobs.get(job.id)).state === 'cancelled');
	await new Promise((r) => setTimeout(r, 100));
	const after = await jobs.get(job.id);
	assert.equal(after.state, 'cancelled');
	assert.deepEqual(after.outputs, []);
	assert.equal(fake.calls.view, 0, 'nothing was downloaded');
	assert.deepEqual(notified, [], 'no completion notice');
	jobs.stop();
});

test('a refused start changes the state and the notice in one update', async () => {
	const { createJobs } = await import('./jobs.js');
	const studio = { state: async () => ({ state: 'off' }), start: async () => ({ status: 409, data: { error: 'Busy: try again in about 2 min.' } }) };
	const jobs = createJobs({ root: join(dir, 'notice-atomic'), console: fakeComfy(), studio, pollMs: 10_000 });
	const job = await jobs.create({ preset: 'image_fast', prompt: 'x', autoStart: true });
	const seen = [];
	const stopWaiting = new AbortController();
	const waited = jobs.wait(job.id, { timeoutMs: 20_000, signal: stopWaiting.signal, onChange: (j) => seen.push([j.state, j.notice]) });
	await until(async () => seen.some(([, notice]) => notice));
	jobs.stop();
	stopWaiting.abort();
	await waited;
	for (const [state, notice] of seen) if (notice) assert.equal(state, 'waiting_for_studio', 'no notice on a job still queued');
	assert.deepEqual(seen.at(-1), ['waiting_for_studio', 'Busy: try again in about 2 min.']);
});
