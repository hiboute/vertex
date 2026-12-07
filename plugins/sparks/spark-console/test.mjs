/**
 * Tests for the spark-console Host half: `node test.mjs`.
 *
 * Drives the routes through a stub Cordis context against a stub Spark
 * Console on loopback. No network.
 */
import assert from 'node:assert/strict';
import http from 'node:http';

const now = Date.now() / 1000;
const cluster = {
	ts: now,
	nodes: [
		{
			node: 'node-1', ok: true, controller: true,
			gpu: { util_pct: 96, temp_c: 63, power_w: 50.4 },
			memory: { total_bytes: 130e9, used_bytes: 109e9, swap_used_bytes: 7e9 },
			containers: [{ name: 'vllm-eugr', role: 'vllm', engine: { load: null } }],
			vllm: [
				{ url: 'http://127.0.0.1:8002', up: true, models: [{ id: 'spark', max_model_len: 131072 }, { id: 'autotrust/JEV-27B-VL', max_model_len: 131072 }], gen_tokens_per_s: 41.47, prompt_tokens_per_s: 478.97, requests_running: 1, requests_waiting: 0 },
				{ url: 'http://127.0.0.1:8000', up: false },
			],
		},
		{
			node: 'node-2', ok: true,
			gpu: { util_pct: 0 }, memory: { total_bytes: 130e9, used_bytes: 20e9 },
			containers: [{ name: 'vllm-x', role: 'vllm', engine: { load: { label: 'Loading weights', progress: 0.4 } } }],
			vllm: [{ url: 'http://127.0.0.1:8002', up: false }],
		},
	],
};
const control = {
	head: 'node-1', nodes: ['node-1', 'node-2'], busy: false, busy_nodes: ['node-2'],
	slots: { 'node-1': { kind: 'preset', id: 'jev-27b-vl', label: 'JEV', nodes: ['node-1'], started: now - 60 } },
	routes: { routes: [{ name: 'spark', node: 'node-2' }, { name: 'jev', node: 'node-1' }] },
	presets: [
		{ id: 'jev-27b-vl', label: 'JEV', nodes: ['node-1'], runs_on: ['node-1', 'node-2'], tags: ['vision'], kind: 'model', available: true, route: 'jev', hidden: false },
		{ id: 'dsv41', label: 'DeepSeek', nodes: ['node-1', 'node-2'], runs_on: ['node-1', 'node-2'], tags: ['redteam'], kind: 'model', available: true, hidden: false },
		{ id: 'secret', label: 'Hidden', nodes: ['node-1'], kind: 'model', hidden: true },
		{ id: 'stt', label: 'Speech', nodes: ['node-1'], kind: 'service', hidden: false },
	],
	library: [
		{ id: 'm1', name: 'Qwen3-8B', quant: 'BF16', size: 16e9, on: { 'node-1': {}, 'node-2': { partial: true } } },
		{ id: 'm2', name: 'Half', on: { 'node-2': { partial: true } } },
	],
	jobs: [
		{ id: 'old1', title: 'Old', nodes: ['node-1'], state: 'done', log: ['a', 'b', 'c', 'd'] },
		{ id: 'run1', title: 'Load', nodes: ['node-2'], state: 'running', progress: 0.4, cancellable: true },
	],
};

const libraryView = {
	ts: now,
	totals: { 'node-1': { bytes: 9e10, models: 2, free: 2e12, total: 3.6e12 }, 'node-2': { bytes: 1e10, models: 1, free: 1e12, total: 3.6e12 } },
	models: [{
		id: 'm1', name: 'Qwen3-8B', repo: 'Qwen/Qwen3-8B', format: 'safetensors', quant: 'BF16', size: 16e9,
		on: { 'node-1': { size: 16e9, verified: { ok: true, ts: now, files: 9 }, copies: [{}] }, 'node-2': { size: 4e9, partial: true, busy: 'copy' } },
		presets: [{ id: 'q8', label: 'Qwen3 8B', kind: 'model', hidden: false }, { id: 'old', label: 'Old', hidden: true }],
		serving: [{ node: 'node-1', why: 'serving', text: 'serving' }], in_use: [{ node: 'node-1', text: 'serving on node-1' }],
		last_used: now - 60, unused: false, hf: { newer: true }, deletable: { 'node-1': { ok: false, reason: 'serving' }, 'node-2': { ok: true } },
	}],
};
const posts = [];
let accessPage = false;
const server = http.createServer(async (req, res) => {
	if (accessPage) {
		res.setHeader('content-type', 'text/html');
		res.end('<html>example.cloudflareaccess.com sign in</html>');
		return;
	}
	res.setHeader('content-type', 'application/json');
	if (req.method === 'POST') {
		let raw = '';
		for await (const chunk of req) raw += chunk;
		posts.push({ auth: req.headers.authorization ?? '', body: JSON.parse(raw) });
		const body = JSON.parse(raw);
		if (body.action === 'job_log') {
			res.end(JSON.stringify({ lines: ['one', 'two'] }));
			return;
		}
		res.statusCode = 202;
		res.end(JSON.stringify({ ok: true, job: 'new1' }));
		return;
	}
	if (req.url === '/api/cluster') return res.end(JSON.stringify(cluster));
	if (req.url === '/api/control') return res.end(JSON.stringify(control));
	if (req.url === '/api/library') return res.end(JSON.stringify(libraryView));
	res.statusCode = 404;
	res.end('{}');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.SPARK_CONSOLE_URL = `http://127.0.0.1:${server.address().port}/`;
process.env.SPARK_CONSOLE_TOKEN = 'tok';

const { apply, enabled, checkAction, summarize, summarizeLibrary, variantsOf, weightBytes, cleanReadme, createHub, STATE_PATH, ACT_PATH, LOG_PATH, ENABLED_PATH, LIBRARY_PATH } = await import('./index.js');

const routes = new Map();
apply({
	effect: () => () => {},
	connection: { fetch: { register: (route) => routes.set(route.path, route) } },
});
const call = async (path, init = {}) => {
	const request = new Request(`http://h${path}`, init);
	const response = await routes.get(path.split('?')[0]).fetch(request);
	return { status: response.status, body: await response.json() };
};

// summarize: both Sparks, slot, route, engine, loading, presets, models, jobs
{
	const s = summarize(cluster, control);
	assert.deepEqual(s.sparks.map((x) => x.name), ['node-1', 'node-2']);
	const [one, two] = s.sparks;
	assert.equal(one.slot.id, 'jev-27b-vl');
	assert.deepEqual(one.slot.tags, ['vision']);
	assert.deepEqual(one.routes, ['jev']);
	assert.equal(one.engine.model, 'autotrust/JEV-27B-VL');
	assert.equal(one.engine.context, 131072);
	assert.equal(one.engine.genRate, 41.5);
	assert.equal(one.loading, null);
	assert.equal(two.engine, null);
	assert.deepEqual(two.loading, { label: 'Loading weights', progress: 0.4 });
	assert.equal(two.busy, true);
	assert.deepEqual(two.routes, ['spark']);
	assert.deepEqual(s.presets.map((p) => p.id), ['jev-27b-vl', 'dsv41'], 'hidden and service presets are left out');
	assert.equal(s.presets[1].both, true);
	assert.deepEqual(s.models, [{ id: 'm1', name: 'Qwen3-8B', quant: 'BF16', size: 16e9, on: ['node-1'] }], 'partial copies are not loadable');
	assert.deepEqual(s.jobs.map((j) => j.id), ['run1', 'old1'], 'running jobs first');
	assert.deepEqual(s.jobs[1].tail, ['b', 'c', 'd']);
}

// A two-Spark slot shows on both Sparks.
{
	const s = summarize(cluster, { ...control, slots: { 'node-1': { id: 'dsv41', label: 'DeepSeek', nodes: ['node-1', 'node-2'] } } });
	assert.equal(s.sparks[1].slot.id, 'dsv41');
	assert.equal(s.sparks[1].slot.shared, true);
}

// A slot whose id is not a preset id still finds its recipe's tags: by label,
// or as the one recipe on the same Sparks answering on this Spark's route.
{
	const both = { id: 'glm-flash', label: 'GLM Flash', nodes: ['node-1', 'node-2'], tags: ['redteam', 'vision'], kind: 'model', route: 'spark' };
	const presets = [...control.presets, both];
	const routes = { routes: [{ name: 'spark', node: 'node-1' }] };
	const byLabel = summarize(cluster, { ...control, presets, routes, slots: { 'node-1': { kind: 'launch', id: 'zai/GLM-5.3-Flash', label: 'GLM Flash', nodes: ['node-1', 'node-2'] } } });
	assert.deepEqual(byLabel.sparks[0].slot.tags, ['redteam', 'vision']);
	const byRoute = summarize(cluster, { ...control, presets, routes, slots: { 'node-1': { kind: 'launch', id: 'zai/GLM-5.3-Flash', label: 'other', nodes: ['node-2', 'node-1'] } } });
	assert.deepEqual(byRoute.sparks[0].slot.tags, ['redteam', 'vision']);
	const unknown = summarize(cluster, { ...control, presets, routes, slots: { 'node-1': { kind: 'launch', id: 'x', label: 'other', nodes: ['node-1'] } } });
	assert.equal(unknown.sparks[0].slot.tags, null);
}

// checkAction: allow-list and field shapes
assert.deepEqual(checkAction({ action: 'preset', preset: 'jev-27b-vl', node: 'node-2', extra: 'x' }).body, { action: 'preset', preset: 'jev-27b-vl', node: 'node-2' });
assert.match(checkAction({ action: 'delete', model: 'x' }).error, /Unknown action/);
assert.match(checkAction({ action: 'reboot', node: 'node-1' }).error, /Unknown action/);
assert.match(checkAction({ action: 'preset' }).error, /preset is required/);
assert.match(checkAction({ action: 'preset', preset: 'a b; rm' }).error, /must be a name/);
assert.match(checkAction({ action: 'job_cancel' }).error, /job is required/);
assert.deepEqual(checkAction({ action: 'stop_serving', node: 'node-1' }).body, { action: 'stop_serving', node: 'node-1' });

// enabled: only a dsh the gate gave the console route (admins)
assert.equal(enabled({}), false);
assert.equal(enabled({ SPARK_CONSOLE_URL: 'https://console.example.org' }), true);
{
	const off = new Map();
	const saved = process.env.SPARK_CONSOLE_URL;
	delete process.env.SPARK_CONSOLE_URL;
	apply({ effect: () => () => {}, connection: { fetch: { register: (route) => off.set(route.path, route) } } });
	process.env.SPARK_CONSOLE_URL = saved;
	assert.deepEqual([...off.keys()], [ENABLED_PATH], 'a member dsh gets no console routes');
	assert.deepEqual(await (await off.get(ENABLED_PATH).fetch(new Request('http://h/'))).json(), { enabled: false });
}
assert.deepEqual((await call(ENABLED_PATH)).body, { enabled: true });

// state route
{
	const { status, body } = await call(STATE_PATH);
	assert.equal(status, 200);
	assert.equal(body.controls, true);
	assert.equal(body.sparks.length, 2);
	assert.deepEqual(body.jobRefs, {});
}

// act route: passes the allowed fields with the console token
{
	const { status, body } = await call(ACT_PATH, { method: 'POST', body: JSON.stringify({ action: 'preset', preset: 'dsv41', node: 'node-1' }) });
	assert.equal(status, 202);
	assert.equal(body.job, 'new1');
	assert.deepEqual(posts.at(-1), { auth: 'Bearer tok', body: { action: 'preset', preset: 'dsv41', node: 'node-1' } });
	const bad = await call(ACT_PATH, { method: 'POST', body: JSON.stringify({ action: 'delete', model: 'm1' }) });
	assert.equal(bad.status, 400);
	assert.equal(posts.length, 1, 'a refused action never reaches the console');
}

// log route
{
	const { status, body } = await call(`${LOG_PATH}?job=run1`);
	assert.equal(status, 200);
	assert.deepEqual(body.lines, ['one', 'two']);
	assert.equal((await call(`${LOG_PATH}?job=../x`)).status, 400);
}

// Cloudflare Access answering its sign-in page: a clear error
{
	accessPage = true;
	await new Promise((r) => setTimeout(r, 2600)); // past the state cache
	const { status, body } = await call(STATE_PATH);
	assert.equal(status, 502);
	assert.match(body.error, /Cloudflare Access did not let the harness through/);
	accessPage = false;
}

// Model hub: the new actions and their fields
assert.deepEqual(checkAction({ action: 'download', repo: 'unsloth/Qwen4-35B-A3B-GGUF', node: 'node-1', include: ['Qwen4-35B-A3B-UD-Q4_K_XL.gguf', 'mmproj-F16.gguf'], copy_to: ['node-2'], label: 'UD-Q4_K_XL' }).body,
	{ action: 'download', repo: 'unsloth/Qwen4-35B-A3B-GGUF', node: 'node-1', label: 'UD-Q4_K_XL', include: ['Qwen4-35B-A3B-UD-Q4_K_XL.gguf', 'mmproj-F16.gguf'], copy_to: ['node-2'] });
assert.match(checkAction({ action: 'download', repo: 'not a repo' }).error, /must be a name|Hugging Face model id/);
assert.match(checkAction({ action: 'download', repo: 'a/b', include: ['../etc/passwd'] }).error, /include must be a list/);
assert.match(checkAction({ action: 'download', repo: 'a/b', include: '*.gguf' }).error, /include must be a list/);
assert.deepEqual(checkAction({ action: 'library_delete', model: 'm1', node: 'node-2', confirm: 'Qwen3 8B (base)' }).body, { action: 'library_delete', model: 'm1', node: 'node-2', confirm: 'Qwen3 8B (base)' });
assert.match(checkAction({ action: 'library_delete', model: 'm1', node: 'node-2' }).error, /Type the model name/);
assert.match(checkAction({ action: 'verify', node: 'node-1' }).error, /model is required/);
assert.deepEqual(checkAction({ action: 'copy', model: 'm1', to: 'node-2' }).body, { action: 'copy', model: 'm1', to: 'node-2' });
assert.match(checkAction({ action: 'delete', model: 'm1', node: 'node-1', confirm: 'x' }).error, /Unknown action/, 'only the library delete, with its in-use checks');

// summarizeLibrary: hidden recipes left out, per-Spark state kept
{
	const lib = summarizeLibrary(libraryView);
	assert.equal(lib.models.length, 1);
	const m = lib.models[0];
	assert.deepEqual(m.presets, [{ id: 'q8', label: 'Qwen3 8B', kind: 'model' }]);
	assert.deepEqual(m.serving, ['node-1']);
	assert.equal(m.on['node-2'].partial, true);
	assert.equal(m.on['node-2'].busy, 'copy');
	assert.deepEqual(m.on['node-1'].verified, { ok: true, ts: now });
	assert.equal(m.newer, true);
	assert.deepEqual(m.deletable['node-1'], { ok: false, reason: 'serving' });
	assert.equal(lib.totals['node-2'].free, 1e12);
	const { status, body } = await call(LIBRARY_PATH);
	assert.equal(status, 200);
	assert.equal(body.models[0].id, 'm1');
}

// weightBytes: from Hugging Face's parameter counts per dtype
assert.equal(weightBytes({ parameters: { BF16: 8e9 } }), 16e9);
assert.equal(weightBytes({ parameters: { F8_E4M3: 35e9, BF16: 1e9 } }), 37e9);
assert.equal(weightBytes(null), null);

// variantsOf: a GGUF repo is one variant per quant, split files grouped, projector added
{
	const v = variantsOf([
		{ rfilename: 'README.md', size: 10 },
		{ rfilename: 'Big-UD-Q4_K_XL.gguf', size: 20e9 },
		{ rfilename: 'Big-Q8_0.gguf', size: 40e9 },
		{ rfilename: 'BF16/Big-BF16-00001-of-00002.gguf', size: 40e9 },
		{ rfilename: 'BF16/Big-BF16-00002-of-00002.gguf', size: 30e9 },
		{ rfilename: 'mmproj-BF16.gguf', size: 2e9 },
		{ rfilename: 'mmproj-F16.gguf', size: 1e9 },
	]);
	assert.deepEqual(v.map((x) => x.label), ['UD-Q4_K_XL', 'Q8_0', 'BF16']);
	assert.deepEqual(v[0].include, ['Big-UD-Q4_K_XL.gguf', 'mmproj-F16.gguf']);
	assert.equal(v[0].bytes, 21e9);
	assert.deepEqual(v[2].include, ['BF16/Big-BF16-00001-of-00002.gguf', 'BF16/Big-BF16-00002-of-00002.gguf', 'mmproj-F16.gguf']);
	assert.equal(v[2].files, 3);
	const whole = variantsOf([{ rfilename: 'model-00001-of-00002.safetensors', size: 5 }, { rfilename: 'config.json', size: 1 }]);
	assert.deepEqual(whole, [{ id: 'all', label: 'Whole repo', bytes: 6, include: [], files: 2 }]);
	const many = variantsOf(Array.from({ length: 20 }, (_, i) => ({ rfilename: `Q4_K_M/X-Q4_K_M-${String(i + 1).padStart(5, '0')}-of-00020.gguf`, size: 1 })));
	assert.deepEqual(many[0].include, ['Q4_K_M/*Q4_K_M*.gguf'], 'a long shard set is one pattern');
}

assert.equal(cleanReadme('---\nlicense: mit\n---\n# Title\nbody'), '# Title\nbody');

// createHub against a stub Hugging Face
{
	const seen = [];
	const hf = http.createServer((req, res) => {
		seen.push(req.url);
		if (req.url.startsWith('/api/models?')) {
			res.setHeader('content-type', 'application/json');
			return res.end(JSON.stringify([
				{ id: 'Qwen/Qwen4-35B-A3B', likes: 5, downloads: 9, createdAt: '2026-12-03T00:00:00Z', pipeline_tag: 'image-text-to-text', tags: ['safetensors', 'license:apache-2.0', 'region:us'], safetensors: { parameters: { BF16: 10 }, total: 10 } },
				{ id: 'bad id', likes: 1 },
			]));
		}
		if (req.url === '/api/models/Qwen/Qwen4-35B-A3B?blobs=true') {
			res.setHeader('content-type', 'application/json');
			return res.end(JSON.stringify({ id: 'Qwen/Qwen4-35B-A3B', sha: 'abc', tags: ['license:apache-2.0'], cardData: { license: 'apache-2.0', base_model: ['Qwen/Base'] }, config: { architectures: ['Qwen4ForCausalLM'] }, siblings: [{ rfilename: 'a.safetensors', size: 7 }] }));
		}
		if (req.url === '/Qwen/Qwen4-35B-A3B/raw/main/README.md') return res.end('---\nx: y\n---\nHello');
		res.statusCode = 404;
		res.end('{}');
	});
	await new Promise((r) => hf.listen(0, '127.0.0.1', r));
	const hub = createHub({ base: `http://127.0.0.1:${hf.address().port}` });
	const found = await hub.search({ q: 'qwen4', sort: 'likes', task: 'vision' });
	assert.deepEqual(found.models.map((m) => m.id), ['Qwen/Qwen4-35B-A3B'], 'ids Hugging Face would not take are left out');
	assert.equal(found.models[0].bytes, 20);
	assert.deepEqual(found.models[0].tags, ['safetensors', 'license:apache-2.0']);
	const q = new URLSearchParams(seen[0].split('?')[1]);
	assert.equal(q.get('search'), 'qwen4');
	assert.equal(q.get('sort'), 'likes');
	assert.equal(q.get('pipeline_tag'), 'image-text-to-text');
	await hub.search({ q: 'qwen4', sort: 'likes', task: 'vision' });
	assert.equal(seen.length, 1, 'cached');
	const m = await hub.model('Qwen/Qwen4-35B-A3B');
	assert.equal(m.readme, 'Hello');
	assert.equal(m.license, 'apache-2.0');
	assert.equal(m.baseModel, 'Qwen/Base');
	assert.equal(m.arch, 'Qwen4ForCausalLM');
	assert.deepEqual(m.variants, [{ id: 'all', label: 'Whole repo', bytes: 7, include: [], files: 1 }]);
	await assert.rejects(hub.model('Nobody/Nothing'), /no such model/);
	hf.close();
}

server.close();
console.log('spark-console: all tests passed');
