/**
 * The built-in GitHub connector: added once when the image carries the GitHub
 * MCP server, signed in with the person's GitHub sign-in (never a stored
 * secret), restarted when that sign-in changes, and opened to chats.
 */
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

const HOME = `/tmp/mc-github-${process.pid}`;
process.env.DSH_HOME = HOME;
delete process.env.GITHUB_TOKEN;
delete process.env.GH_TOKEN;
const SERVER = join(HOME, 'bin', 'github-mcp-server');
const { apply } = await import('./index.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what) {
	for (let i = 0; i < 200; i += 1) {
		const value = await check();
		if (value) return value;
		await sleep(10);
	}
	throw new Error(`timed out waiting for ${what}`);
}

/** A Host stub: routes, the tool registry, a bridge that records its configs. */
function host() {
	const routes = new Map();
	const effects = [];
	const starts = [];
	const schemas = [];
	const allows = [];
	const bridge = { name: 'bridge-stub', apply: () => {} };
	const ctx = {
		effect: (body) => { const d = body(); effects.push(d); return d; },
		connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path); } } },
		webServer: { register: () => () => {} },
		tools: { schemas: () => schemas.slice() },
		logger: { warn: () => {}, error: () => {}, info: () => {}, exporter: () => () => {} },
		inject: (names, fn) => fn({ vertexChatTools: { allow: (t) => { allows.push(t); return () => {}; } }, effect: (body) => effects.push(body()) }),
		plugin: (mod, config) => {
			assert.equal(mod, bridge);
			starts.push(config);
			let disposed = false;
			const done = sleep(5).then(() => { if (!disposed) schemas.push({ name: `mcp__${config.serverName}__list_issues` }); });
			return { then: (a, b) => done.then(a, b), dispose: async () => { disposed = true; schemas.splice(0, schemas.length, ...schemas.filter((s) => !s.name.startsWith(`mcp__${config.serverName}__`))); } };
		},
	};
	const list = async () => (await routes.get('/api/mcp-connectors/connectors').fetch(new Request('http://h/api/mcp-connectors/connectors'))).json();
	return { ctx, bridge, starts, allows, list, routes, effects };
}

let signIn = { token: '', login: '' };
const config = (bridge) => ({ mcpClient: bridge, stderrLog: false, githubServer: SERVER, githubWatchMs: 20, readGitHubSignIn: async () => signIn });

test.before(async () => {
	await rm(HOME, { recursive: true, force: true });
	await mkdir(join(HOME, 'bin'), { recursive: true });
	await writeFile(SERVER, '#!/bin/sh\n');
	await chmod(SERVER, 0o755);
});
test.after(() => rm(HOME, { recursive: true, force: true }));

test('the GitHub connector is added once and waits for a sign-in, then starts with the token', async () => {
	const h = host();
	await apply(h.ctx, config(h.bridge));
	let body = await h.list();
	const github = body.connectors.find((c) => c.name === 'github');
	assert.ok(github, 'the built-in connector exists');
	assert.equal(github.auth, 'github');
	assert.equal(github.command, SERVER);
	assert.deepEqual(github.args, ['stdio']);
	body = await until(async () => { const b = await h.list(); return b.connectors[0].status.state === 'error' ? b : null; }, 'the sign-in error');
	assert.match(body.connectors[0].status.error, /Sign in to GitHub first/);
	assert.equal(h.starts.length, 0, 'nothing runs without a token');

	signIn = { token: 'tok-one', login: 'acme' };
	await until(() => h.starts.length === 1, 'a start once signed in');
	assert.equal(h.starts[0].env.GITHUB_PERSONAL_ACCESS_TOKEN, 'tok-one');
	assert.ok(h.starts[0].env.GITHUB_TOOLSETS);
	body = await until(async () => { const b = await h.list(); return b.connectors[0].status.state === 'ready' ? b : null; }, 'ready');
	assert.deepEqual(body.connectors[0].github, { enabled: true, signedIn: true, login: 'acme' });
	// The token never reaches the browser or the registry file.
	assert.doesNotMatch(JSON.stringify(body), /tok-one/);
	assert.doesNotMatch(await readFile(join(HOME, 'mcp-connectors', 'connectors.json'), 'utf8'), /tok-one/);

	// The gate refreshes the token: the server restarts on the new one.
	signIn = { token: 'tok-two', login: 'acme' };
	await until(() => h.starts.length === 2, 'a restart on the new token');
	assert.equal(h.starts[1].env.GITHUB_PERSONAL_ACCESS_TOKEN, 'tok-two');

	// Chats keep the GitHub tools and only them.
	assert.equal(h.allows.length, 1);
	assert.equal(h.allows[0]('mcp__github__list_issues'), true);
	assert.equal(h.allows[0]('mcp__Steel-Browser__navigate'), false);
	for (const d of h.effects.reverse()) if (typeof d === 'function') await d();
});

test('a deleted GitHub connector stays deleted on the next start', async () => {
	const h = host();
	await apply(h.ctx, config(h.bridge));
	const [github] = (await h.list()).connectors;
	await h.routes.get('/api/mcp-connectors/connectors/delete').fetch(new Request(`http://h/api/mcp-connectors/connectors/delete?id=${github.id}`, { method: 'POST' }));
	for (const d of h.effects.reverse()) if (typeof d === 'function') await d();
	const again = host();
	await apply(again.ctx, config(again.bridge));
	assert.deepEqual((await again.list()).connectors, []);
	for (const d of again.effects.reverse()) if (typeof d === 'function') await d();
});
