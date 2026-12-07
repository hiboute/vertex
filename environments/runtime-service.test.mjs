// What environments asks of runtime-tools goes through its `vertexRuntime` service
// (kit/services.js), looked up at each use; without it, server folders still work.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'env-runtime-service-'));
process.env.HOME = mkdtempSync(join(tmpdir(), 'env-runtime-home-'));
const { apply } = await import('./index.js');

const services = new Map(), routes = new Map();
apply({
	get: (name) => { if (!services.has(name)) throw new Error(`no ${name}`); return services.get(name); },
	inject: () => {},
	provide: (name, value) => services.set(name, value),
	on: () => {},
	connection: { fetch: { register: (r) => routes.set(r.path, r) } },
});
const call = async (path, body) => {
	const response = await routes.get(path).fetch(new Request(`http://x${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }));
	return { status: response.status, body: await response.json() };
};

test('without runtime-tools: SSH and Mac kinds unavailable, starting on another machine names the bundle to enable', async () => {
	const state = (await call("/api/environments/state")).body.options;
	const kinds = Object.fromEntries(state.kinds.map((k) => [k.kind, k.available]));
	assert.equal(kinds.server, true);
	assert.equal(kinds.ssh, false);
	assert.equal(kinds.device, false);
	const made = (await call('/api/environments/act', { action: 'create', environment: { name: 'Box', kind: 'ssh', ssh: { host: 'box.test', user: 'dev', root: '/srv/app' } } })).body.environment;
	const started = await call('/api/environments/start', { id: made.id });
	assert.equal(started.status, 400);
	assert.match(started.body.error, /runtime-tools bundle must be enabled/);
});

test('with runtime-tools: the check of an SSH runner runs through vertexRuntime.runners.start', async () => {
	const ran = [];
	services.set('vertexRuntime', { runners: {
		start: (runner, request) => { ran.push({ runner, request }); return { id: 'op', done: Promise.resolve({ ready: false, checks: [{ status: 'failed', message: 'no python3 there' }] }), cancel: async () => false }; },
		hub: { list: () => [] },
	} });
	const state = (await call("/api/environments/state")).body.options;
	assert.equal(state.kinds.find((k) => k.kind === 'ssh').available, true);
	const made = (await call('/api/environments/act', { action: 'create', environment: { name: 'Box 2', kind: 'ssh', ssh: { host: 'box2.test', user: 'dev', root: '/srv/app' } } })).body.environment;
	const started = await call('/api/environments/start', { id: made.id });
	assert.match(started.body.error, /no python3 there/);
	assert.equal(ran[0]?.request.action, 'preflight');
	assert.deepEqual(ran[0].runner.ssh, { host: 'box2.test', user: 'dev', root: '/srv/app', port: 22, identityFile: '' });
});
