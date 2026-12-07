/**
 * The panel backend on its own (panel.js), as a host other than a dsh uses it:
 * createPanel with explicit dependencies, against a stub Steel API on loopback.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';

import { createPanel, hintedMark, chatBrowser, steelIdFor, STATE_PATH, CONTROL_PATH, WORK_PATH, SESSION_PATH, STREAM_PATH, INPUT_PATH, INSPECT_PATH, OPEN_PATH } from './panel.js';
import * as bundle from './index.js';

const calls = [];
let sessions = [];
const upstream = http.createServer((req, res) => {
	calls.push({ path: req.url, method: req.method, headers: req.headers });
	res.setHeader('content-type', 'application/json');
	if (req.url === '/v1/sessions?include=parked') return res.end(JSON.stringify({ sessions }));
	const details = /^\/v1\/sessions\/([^/]+)\/live-details$/.exec(req.url);
	if (details) return res.end(JSON.stringify({ pages: [{ id: `PAGE-${details[1]}`, url: 'https://example.test/', title: 'Example' }] }));
	res.statusCode = 404;
	res.end(JSON.stringify({ message: 'Unknown route' }));
});
await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
const api = `http://127.0.0.1:${upstream.address().port}`;
after(async () => {
	upstream.closeAllConnections();
	await new Promise((resolve) => upstream.close(resolve));
});

const get = async (panel, pathAndQuery) => panel.handle(new Request(`http://panel${pathAndQuery}`));

test('without Steel the panel is off: /state alone, saying so', async () => {
	const panel = createPanel({ apiUrl: '' });
	assert.equal(panel.enabled, false);
	assert.deepEqual(panel.routes.map((r) => r.path), [STATE_PATH]);
	assert.deepEqual(await (await get(panel, STATE_PATH)).json(), { enabled: false });
	assert.equal(await get(panel, CONTROL_PATH), null);
	panel.stop();
});

test('the factory gives the eight panel routes, one handler and stop()', async () => {
	sessions = [{ id: 'sess-a', status: 'live', createdAt: '2026-01-02' }];
	const seen = [];
	const panel = createPanel({
		apiUrl: `${api}/`,
		headers: { 'X-Steel-Authenticated-User': 'someone@example.test' },
		viewerUrl: 'https://viewer.example.test/',
		client: 'harness:test',
		fetch: (url, init) => { seen.push(String(url)); return fetch(url, init); },
		activity: async (sessionId) => ({ at: 1, tool: 'browser_navigate', steel: 'sess-a', key: `key-of-${sessionId}` }),
	});
	assert.equal(panel.enabled, true);
	assert.deepEqual(panel.routes.map((r) => r.path), [STATE_PATH, CONTROL_PATH, WORK_PATH, SESSION_PATH, STREAM_PATH, INPUT_PATH, INSPECT_PATH, OPEN_PATH]);
	const before = calls.length;
	const body = await (await get(panel, `${STATE_PATH}?sessionId=chat-1`)).json();
	assert.equal(body.enabled, true);
	assert.equal(body.viewerUrl, 'https://viewer.example.test/');
	assert.equal(body.used.key, 'key-of-chat-1', 'the mark is the callback\'s');
	assert.equal(body.steel.id, 'sess-a');
	assert.ok(seen.length >= 2 && seen.every((url) => url.startsWith(api)), 'Steel is reached through the fetch that was given');
	for (const call of calls.slice(before)) {
		assert.equal(call.headers['x-steel-client'], 'harness:test');
		assert.equal(call.headers['x-steel-authenticated-user'], 'someone@example.test');
	}
	assert.equal(await get(panel, '/api/steel-browser/activity?sessionId=chat-1'), null, 'the activity mark is not the panel\'s to answer');
	assert.equal(await get(panel, '/api/steel-browser/unknown'), null);
	assert.equal(await panel.handle(new Request(`http://panel${STATE_PATH}`, { method: 'POST', body: '{}' })), null, 'a method the route does not take');
	panel.stop();
	panel.stop();
});

test('without a mark reader, /state takes the mark\'s browser from the page\'s hints', async () => {
	sessions = [
		{ id: 'sess-a', status: 'live', createdAt: '2026-01-03', labels: { 'mcp.session': 'name-a' } },
		{ id: 'sess-b', status: 'live', createdAt: '2026-01-02', labels: { 'mcp.session': 'name-b' } },
		{ id: 'sess-p', status: 'parked', createdAt: '2026-01-01' },
	];
	const panel = createPanel({ apiUrl: api });
	const state = async (query) => (await get(panel, `${STATE_PATH}?${query}`)).json();
	const mine = steelIdFor(chatBrowser('chat-1'));

	const none = await state('sessionId=chat-1');
	assert.equal(none.used, null);
	assert.equal(none.hinted, true, 'the page is told the mark was not read here');
	assert.equal(none.steel.id, mine, 'no hint: the chat\'s own browser');
	assert.equal(none.steel.status, 'none');

	const byId = await state('sessionId=chat-1&markSteel=sess-b');
	assert.equal(byId.steel.id, 'sess-b', 'the browser the mark names by id');
	assert.equal(byId.used, null, 'a hint is never given back as a mark');
	const byKey = await state('sessionId=chat-1&markKey=name-b');
	assert.equal(byKey.steel.id, 'sess-b', 'the browser the mark names by its MCP name');
	assert.equal((await state('sessionId=chat-1&markSteel=sess-a&markKey=name-b')).steel.id, 'sess-b', 'the name wins, as with a mark that was read');
	assert.equal((await state('sessionId=chat-1&markSteel=sess-p')).steel.status, 'parked');

	// The person's pick still wins, and without a chat there is no mark at all.
	assert.equal((await state('sessionId=chat-1&steel=sess-a&markSteel=sess-b&markKey=name-b')).steel.id, 'sess-a');
	assert.equal((await state('markSteel=sess-b&markKey=name-b')).steel.id, 'sess-a', 'no chat: the newest live browser, as before');
	assert.equal((await state(`sessionId=${'x'.repeat(201)}&markSteel=sess-b`)).steel.id, 'sess-a');

	// Anything that is not one plain name is as if not sent.
	for (const bad of [
		'markSteel=', 'markSteel=sess-b&markSteel=sess-b', `markSteel=${'s'.repeat(201)}`, 'markSteel=sess-b%2F..', 'markSteel=sess%20b', 'markSteel=sess-b%00',
		'markSteel[]=sess-b', 'marksteel=sess-b', 'markKey=', 'markKey=name-b&markKey=name-a', `markKey=${'k'.repeat(201)}`, 'markKey=name-b%0A', 'markKey=name%2Fb',
	]) {
		const body = await state(`sessionId=chat-1&${bad}`);
		assert.equal(body.steel.id, mine, bad);
	}
	assert.equal((await state('sessionId=chat-1&markSteel=unknown-session&markKey=unknown-name')).steel.id, mine, 'a hint for a browser Steel does not have selects nothing');

	// A hint grants nothing `steel=` does not: whatever it selects, the same person selects by id.
	for (const hint of ['markSteel=sess-a', 'markSteel=sess-b', 'markKey=name-a', 'markKey=name-b', 'markSteel=sess-p']) {
		const hinted = await state(`sessionId=chat-1&${hint}`);
		const picked = await state(`sessionId=chat-1&steel=${hinted.steel.id}`);
		assert.equal(picked.steel.id, hinted.steel.id, hint);
		assert.equal(picked.steel.status, hinted.steel.status, hint);
		assert.deepEqual(picked.steel.pages, hinted.steel.pages, hint);
	}
	panel.stop();
});

test('with a mark reader the hints are not read', async () => {
	sessions = [
		{ id: 'sess-a', status: 'live', createdAt: '2026-01-03', labels: { 'mcp.session': 'name-a' } },
		{ id: 'sess-b', status: 'live', createdAt: '2026-01-02', labels: { 'mcp.session': 'name-b' } },
	];
	const asked = [];
	const panel = createPanel({ apiUrl: api, activity: async (sessionId) => { asked.push(sessionId); return sessionId === 'chat-1' ? { at: 5, tool: 'browser_click', steel: 'sess-a', key: 'name-a' } : null; } });
	const marked = await (await get(panel, `${STATE_PATH}?sessionId=chat-1&markSteel=sess-b&markKey=name-b`)).json();
	assert.equal(marked.steel.id, 'sess-a', 'the reader\'s mark, not the hints');
	assert.deepEqual(marked.used, { at: 5, tool: 'browser_click', steel: 'sess-a', key: 'name-a' });
	assert.equal('hinted' in marked, false);
	const unmarked = await (await get(panel, `${STATE_PATH}?sessionId=chat-2&markSteel=sess-b&markKey=name-b`)).json();
	assert.equal(unmarked.steel.id, steelIdFor(chatBrowser('chat-2')), 'no mark read: the chat\'s own browser, whatever the hints say');
	assert.equal(unmarked.used, null);
	assert.equal('hinted' in unmarked, false);
	assert.deepEqual(asked, ['chat-1', 'chat-2']);
	panel.stop();
});

test('hintedMark keeps one plain name per hint and nothing else', () => {
	const read = (query) => hintedMark(new URLSearchParams(query));
	assert.equal(read(''), null);
	assert.deepEqual(read('markSteel=a.b:c-d_1'), { steel: 'a.b:c-d_1' });
	assert.deepEqual(read('markKey=default-229180fcec06859c'), { key: 'default-229180fcec06859c' });
	assert.deepEqual(read('markSteel=s&markKey=k&at=1&tool=x&url=https://e.test'), { steel: 's', key: 'k' }, 'only the two names are read');
	assert.deepEqual(read(`markSteel=${'s'.repeat(200)}`), { steel: 's'.repeat(200) });
	assert.equal(read(`markSteel=${'s'.repeat(201)}`), null);
	assert.deepEqual(read('markSteel=a&markSteel=b&markKey=k'), { key: 'k' });
	assert.equal(read('markSteel=%C3%A9'), null);
	assert.equal(read('markKey=a%20b'), null);
});

test('the bundle still exports what the panel moved out', () => {
	for (const name of ['createSteel', 'chatBrowser', 'steelIdFor', 'cdpEndpoint', 'openCdp', 'createObserverCast', 'createCast', 'jpegSize', 'validInput', 'normalizeUrl', 'STATE_PATH', 'STREAM_PATH', 'INPUT_PATH', 'INSPECT_PATH', 'OPEN_PATH', 'SESSION_PATH', 'CONTROL_PATH', 'WORK_PATH']) {
		assert.equal(typeof bundle[name], name.endsWith('_PATH') ? 'string' : 'function', name);
	}
	assert.equal(bundle.chatBrowser, chatBrowser);
	assert.equal(bundle.steelIdFor, steelIdFor);
});
