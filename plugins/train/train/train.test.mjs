/**
 * Unit tests of the Train plugin: the Host half (index.js) against a fake
 * Spark Console, and the Client half's config helpers (Load YAML, Save YAML,
 * the form to the console's config and back), loaded without a browser.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';
import { apply } from './index.js';

function fakeConsole({ canAct = true } = {}) {
	const calls = [];
	return {
		calls,
		canAct,
		get: async (path) => {
			calls.push(['GET', path]);
			if (path === '/api/train') return { status: 200, data: { runs: [], hold: null } };
			return { status: 200, data: { path } };
		},
		act: async (action, body = {}) => {
			calls.push([action, body]);
			if (action === 'train_start') return { status: 202, data: { run: { id: '0123456789', state: 'queued' } } };
			return { status: 200, data: { ok: true, action } };
		},
	};
}

async function routesFor(config) {
	const routes = new Map();
	await apply({ connection: { fetch: { register: (r) => routes.set(r.path, r) } } }, config);
	const call = (path, init = {}) => routes.get(`/api/train${path.split('?')[0]}`).fetch(new Request(`http://dsh/api/train${path}`, init));
	return { routes, call };
}

test('off: only /enabled answers, with false', async () => {
	const { routes, call } = await routesFor({ enabled: false });
	assert.deepEqual([...routes.keys()], ['/api/train/enabled']);
	const saved = { HARNESS_USER: process.env.HARNESS_USER, SPARK_CONSOLE_URL: process.env.SPARK_CONSOLE_URL, SPARK_CONSOLE_TOKEN: process.env.SPARK_CONSOLE_TOKEN, TRAIN_CONSOLE_URL: process.env.TRAIN_CONSOLE_URL };
	try {
		for (const name of Object.keys(saved)) delete process.env[name];
		assert.deepEqual(await (await call('/enabled')).json(), { enabled: false, setup: ['SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN'] }, 'a dsh of one\'s own is told what to set');
		process.env.HARNESS_USER = 'member';
		assert.deepEqual(await (await call('/enabled')).json(), { enabled: false }, 'inside Vertex the gate decides: no setup page');
	} finally {
		for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
	}
});

test('state carries controls; start, stop and plan reach the console', async () => {
	const sparks = fakeConsole();
	const { call } = await routesFor({ enabled: true, console: sparks });
	const state = await (await call('/state')).json();
	assert.equal(state.controls, true);
	const cfg = { name: 'demo', base: 'unsloth/Llama-3.2-1B-Instruct' };
	const started = await call('/start', { method: 'POST', body: JSON.stringify({ config: cfg }) });
	assert.equal(started.status, 202);
	assert.deepEqual(sparks.calls.at(-1), ['train_start', { config: cfg }]);
	assert.equal((await call('/stop', { method: 'POST', body: '{"id":"0123456789"}' })).status, 200);
	assert.deepEqual(sparks.calls.at(-1), ['train_stop', { id: '0123456789' }]);
	assert.equal((await call('/plan', { method: 'POST', body: JSON.stringify({ config: cfg }) })).status, 200);
});

test('bad ids, bad JSON and file names are refused before the console', async () => {
	const sparks = fakeConsole();
	const { call } = await routesFor({ enabled: true, console: sparks });
	assert.equal((await call('/run?id=../x')).status, 400);
	assert.equal((await call('/stop', { method: 'POST', body: '{"id":"x"}' })).status, 400);
	assert.equal((await call('/start', { method: 'POST', body: '[1]' })).status, 400);
	assert.equal((await call('/dataset?name=evil.sh', { method: 'POST', body: 'x' })).status, 400);
	assert.equal(sparks.calls.length, 0);
});

test('no token: the harness can watch but not act', async () => {
	const sparks = fakeConsole({ canAct: false });
	const { call } = await routesFor({ enabled: true, console: sparks });
	assert.equal((await call('/state')).status, 200);
	assert.equal((await call('/start', { method: 'POST', body: '{}' })).status, 403);
	assert.equal((await call('/delete', { method: 'POST', body: '{"id":"0123456789"}' })).status, 403);
});

test('a dataset upload goes on in 4 MB base64 parts, the last one marked', async () => {
	const sparks = fakeConsole();
	const { call } = await routesFor({ enabled: true, console: sparks });
	const bytes = Buffer.alloc(9 * 1024 * 1024, 'a');
	const res = await call('/dataset?name=chat.jsonl', { method: 'POST', body: bytes, duplex: 'half' });
	assert.equal(res.status, 200);
	const parts = sparks.calls.filter(([a]) => a === 'train_dataset').map(([, b]) => b);
	assert.equal(parts.length, 3);
	assert.deepEqual(parts.map((p) => [p.part, p.last]), [[0, false], [1, false], [2, true]]);
	assert.equal(parts.reduce((n, p) => n + Buffer.from(p.b64, 'base64').length, 0), bytes.length);
});

async function clientHelpers() {
	const source = await readFile(new URL('./client.js', import.meta.url), 'utf8');
	const react = { createElement: () => null, useState: () => [], useEffect: () => {}, useRef: () => ({}), useMemo: (f) => f(), useCallback: (f) => f };
	const sandbox = { window: { __ModuleLoader__: { load: (def) => def.factory((name) => { if (name === 'react') return react; throw new Error(name); }) } } };
	sandbox.globalThis = sandbox;
	vm.runInNewContext(source, sandbox);
	return sandbox.__trainTest;
}

test('client: the default form gives a config, and Save YAML then Load YAML gives it back', async () => {
	const t = await clientHelpers();
	const form = { ...t.DEFAULT_FORM, name: 'my-run', base: 'unsloth/Llama-3.2-1B-Instruct', file: 'chat.jsonl', eval_split: '0.1' };
	const cfg = t.toConfig(form);
	assert.equal(cfg.name, 'my-run');
	const yaml = t.toYaml(form);
	assert.ok(!yaml.includes(String.fromCharCode(0x2014)));
	const back = t.fromYaml(t.parseYaml(yaml), t.DEFAULT_FORM, []);
	assert.deepEqual(t.toConfig({ ...back, name: 'my-run' }), cfg);
});
