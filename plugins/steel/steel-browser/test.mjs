/**
 * Tests for the steel-browser Host half: `node test.mjs`.
 *
 * Drives the routes and the tool observer through a stub Cordis context
 * against a stub Steel API on loopback (REST, and a CDP socket that, like
 * Chrome behind Steel, refuses a Host header that is not an IP address or
 * localhost; over a minimal WebSocket server written here). No network, no
 * dependencies.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

import { apply, HUMAN_NOTE, sessionNote, hasSteelBrowser, chatBrowser, steelIdOf, steelNameOf, steelIdFor, STEEL_TOOL, validInput, normalizeUrl, jpegSize, cdpEndpoint, STATE_PATH, STREAM_PATH, INPUT_PATH, INSPECT_PATH, OPEN_PATH, SESSION_PATH, ACTIVITY_PATH, CONTROL_PATH, WORK_PATH } from './index.js';

// --- a tiny WebSocket server (text frames) -----------------------------------

function accept(req, socket) {
	const key = req.headers['sec-websocket-key'];
	const digest = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
	socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${digest}\r\n\r\n`);
	const peer = { messages: [], onMessage: null, closed: false };
	peer.send = (text) => {
		const data = Buffer.from(text);
		let head;
		if (data.length < 126) head = Buffer.from([0x81, data.length]);
		else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2); }
		else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
		socket.write(Buffer.concat([head, data]));
	};
	peer.close = () => {
		if (peer.closed) return;
		peer.closed = true;
		socket.end(Buffer.from([0x88, 0]));
	};
	let buf = Buffer.alloc(0);
	socket.on('data', (chunk) => {
		buf = Buffer.concat([buf, chunk]);
		for (;;) {
			if (buf.length < 2) return;
			const op = buf[0] & 0x0f;
			let len = buf[1] & 0x7f;
			let off = 2;
			if (len === 126) { len = buf.readUInt16BE(2); off = 4; }
			else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); off = 10; }
			const masked = (buf[1] & 0x80) !== 0;
			const need = off + (masked ? 4 : 0) + len;
			if (buf.length < need) return;
			const mask = masked ? buf.subarray(off, off + 4) : null;
			const payload = Buffer.from(buf.subarray(off + (masked ? 4 : 0), need));
			if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
			buf = buf.subarray(need);
			if (op === 0x8) { peer.close(); return; }
			if (op === 0x1) {
				const text = payload.toString();
				peer.messages.push(text);
				peer.onMessage?.(text);
			}
		}
	});
	socket.on('error', () => {});
	socket.on('close', () => { peer.closed = true; });
	return peer;
}

// --- stub Steel ---------------------------------------------------------------

const SESSION = 'sess-1';
const pages = [
	{ id: 'PAGE1', url: 'https://example.com/', title: 'Example', favicon: null },
	{ id: 'PAGE2', url: 'https://example.org/a', title: 'Example', favicon: 'https://example.org/f.ico' },
];
/** A JPEG header (SOI + SOF0) of a 640x400 image. */
const jpeg = (w = 640, h = 400) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]).toString('base64');
const peers = [];
const cdpCalls = [];
const hosts = [];
const cdpPaths = [];
let steelUp = true;
/** Pages Steel no longer lists (their tab closed while no one watched). */
const hidden = new Set();
let frameNo = 0;

const posts = [];
const sessionCalls=[];
const ticketRequests=[];
const tickets=new Map();
const server = http.createServer((req, res) => {
	if (!steelUp) { res.statusCode = 503; res.end('{}'); return; }
	// Steel errors that must reach the panel bounded, typed and without the proof.
	if (req.url === '/v1/sessions/echo-secret/control') { res.statusCode = 400; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ message: `Rejected header ${req.headers['x-steel-proxy-secret']}` })); return; }
	if (req.url === '/v1/sessions/html-5xx/control') { res.statusCode = 502; res.setHeader('content-type', 'text/html'); res.end('<html><body>Bad Gateway</body></html>'); return; }
	if (req.method === 'POST' && req.url === '/v1/sessions') {
		let raw = '';
		req.on('data', (c) => { raw += c; });
		req.on('end', () => { posts.push(JSON.parse(raw)); res.setHeader('content-type', 'application/json'); res.end('{}'); });
		return;
	}
	res.setHeader('content-type', 'application/json');
	if(req.method==='POST'&&/\/control\/ticket$/.test(req.url)){let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{const body=JSON.parse(raw);ticketRequests.push({body,token:req.headers['x-steel-control']});const ticket=`ticket-${ticketRequests.length}`;tickets.set(ticket,body.observer?'observer':'controller');res.end(JSON.stringify({ticket,expiresAt:new Date(Date.now()+30000).toISOString()}));});return;}
	if(req.method==='POST'&&req.url==='/v1/sessions/sess-0/resume'){
		let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{sessionCalls.push({path:req.url,body:JSON.parse(raw),client:req.headers['x-steel-client']});res.end(JSON.stringify({id:'sess-0',status:'live'}));});return;
	}
	if(req.url==='/v1/sessions/sess-0/timeline')return res.end(JSON.stringify({entries:[{seq:1,kind:'action',tool:'browser_click'}]}));
	if(req.url==='/v1/sessions/sess-0/files/folder/report%20one.csv'){res.setHeader('content-type','text/csv');res.end('name,price\nWorkshop,49\n');return;}
	if(req.url==='/v1/sessions/sess-0/timeline/1/screenshot'){res.setHeader('content-type','image/jpeg');res.end(Buffer.from(jpeg(),'base64'));return;}
	if (req.url === '/v1/sessions?include=parked') return res.end(JSON.stringify({ sessions: [
		{ id: 'idle-1', status: 'idle', createdAt: '2026-11-10T01:00:00Z' },
		{ id: 'sess-0', status: 'live', createdAt: '2026-11-10T01:30:00Z', labels: {'mcp.session':'my-profile'} },
		{ id: SESSION, status: 'live', createdAt: '2026-11-10T02:00:00Z', dimensions: { width: 1280, height: 800 } },
		{ id: 'old', status: 'released', createdAt: '2026-11-10T03:00:00Z' },
		{ id: 'parked-1', name:'Saved research', status: 'parked', createdAt: '2026-11-10T03:00:00Z' },
		{ id: 'failed-1', status: 'failed', createdAt: '2026-11-10T03:00:00Z' },
	] }));
	if (req.url === '/v1/sessions/sess-0/live-details') return res.end(JSON.stringify({ pages: [{ id: 'PAGE0', url: 'https://jobs.example.org/', title: 'JD Hub' }], browserState: {} }));
	if (req.url === `/v1/sessions/${SESSION}/live-details`) return res.end(JSON.stringify({ pages: [...pages.filter((p) => !hidden.has(p.id)), { id: 'bad id!', url: 'x' }], browserState: {} }));
	res.statusCode = 404;
	res.end('{}');
});
server.on('upgrade', (req, socket) => {
	const url = new URL(req.url, 'http://x');
	hosts.push(req.headers.host);
	// Chrome's DevTools host check, as Steel's proxy passes the Host through.
	const host = String(req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
	if (!/^(\d+\.){3}\d+$/.test(host) && host !== 'localhost' && !host.includes(':')) {
		socket.end('HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\n\r\n');
		return;
	}
	if(/^\/v1\/sessions\/[^/]+\/cast$/.test(url.pathname)){
		const ticket=url.searchParams.get('controlTicket');assert.equal(tickets.get(ticket),'observer');tickets.delete(ticket);const peer=accept(req,socket);peer.cast='observer-PAGE1';peer.url='https://example.com/';peer.title='Example';peer.frame=(data=jpeg())=>peer.send(JSON.stringify({pageId:'PAGE1',data,url:peer.url,title:peer.title}));peers.push(peer);setImmediate(()=>peer.frame());return;
	}
	if (url.pathname === '/' || /^\/v1\/sessions\/[^/]+\/cdp$/.test(url.pathname)) {
		const ticket=url.searchParams.get('controlTicket');assert.equal(tickets.get(ticket),'controller');tickets.delete(ticket);
		cdpPaths.push(url.pathname);
		const peer = accept(req, socket);
		peers.push(peer);
		peer.onMessage = (text) => {
			const msg = JSON.parse(text);
			cdpCalls.push(msg);
			let result = {};
			if (msg.method === 'Target.attachToTarget') result = { sessionId: `cdp-${msg.params.targetId}` };
			if (msg.method === 'Target.getTargetInfo') result = { targetInfo: { targetId: msg.params.targetId, url: 'https://example.com/', title: 'Example' } };
			if (msg.method === 'Page.getLayoutMetrics') result = { cssLayoutViewport: { clientWidth: 1280, clientHeight: 800 } };
			if (msg.method === 'Page.getNavigationHistory') result = { currentIndex: 1, entries: [{ id: 7, url: 'a' }, { id: 8, url: 'b' }] };
			if (msg.method === 'Runtime.evaluate') result = { result: { value: { tag: 'button', selector: 'form > button', text: 'Send', url: 'https://example.com/', title: 'Example' } } };
			if (msg.method === 'Target.createTarget') result = { targetId: 'NEWPAGE' };
			peer.send(JSON.stringify(msg.sessionId ? { id: msg.id, result, sessionId: msg.sessionId } : { id: msg.id, result }));
			if (msg.method === 'Page.startScreencast') {
				peer.cast = msg.sessionId;
				peer.frame = (data = jpeg()) => peer.send(JSON.stringify({ method: 'Page.screencastFrame', sessionId: msg.sessionId, params: { data, sessionId: ++frameNo, metadata: { deviceWidth: 1280, deviceHeight: 800 } } }));
				peer.frame();
			}
		};
		return;
	}
	socket.destroy();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
// A host name, like the steel-api container's: CDP must go to its address.
const api = `http://localhost:${port}`;

// --- stub Cordis context -----------------------------------------------------

function makeCtx() {
	const routes = new Map();
	const listeners = new Map();
	const effects = [];
	return {
		routes,
		listeners,
		effects,
		connection: { fetch: { register: (route) => { routes.set(route.path, route); return async () => {}; } } },
		on: (name, fn) => { listeners.set(name, fn); return () => {}; },
		effect: (fn) => { effects.push(fn()); },
		// The tools an agent sees: the stub agent carries them.
		tools: { definitions: (agent) => agent?.tools ?? [], schemas: () => [{ name: 'mcp__Steel-Browser__browser_navigate', description: '', parameters: { type: 'object', properties: { url: {}, session_id: {} } } }] },
	};
}
const call = async (ctx, path, init = {}) => {
	const route = ctx.routes.get(path.split('?')[0]);
	assert.ok(route, `route ${path}`);
	if(init.method==='POST'&&typeof init.body==='string'){try{const body=JSON.parse(init.body);if(body&&typeof body==='object'&&!Array.isArray(body))init={...init,body:JSON.stringify({controlToken:'test-control',...body})};}catch{}}
	return route.fetch(new Request(`http://dsh${path}`, init));
};
const post = (ctx, path, body) => call(ctx, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// --- disabled ----------------------------------------------------------------

{
	const ctx = makeCtx();
	const saved = process.env.STEEL_API_URL;
	delete process.env.STEEL_API_URL;
	ctx.inject = () => assert.fail('no chat tools without Steel');
	apply(ctx, {});
	assert.deepEqual([...ctx.routes.keys()], [STATE_PATH], 'only /state without Steel');
	const savedUser = process.env.HARNESS_USER;
	delete process.env.HARNESS_USER;
	assert.deepEqual(await (await call(ctx, STATE_PATH)).json(), { enabled: false, setup: ['STEEL_API_URL'] }, 'a dsh of one\'s own is told what to set');
	process.env.HARNESS_USER = 'member';
	assert.deepEqual(await (await call(ctx, STATE_PATH)).json(), { enabled: false }, 'inside Vertex the gate decides: no setup tab');
	if (savedUser === undefined) delete process.env.HARNESS_USER; else process.env.HARNESS_USER = savedUser;
	assert.equal(ctx.listeners.size, 0, 'no tool observer without Steel');
	if (saved !== undefined) process.env.STEEL_API_URL = saved;
}

// --- enabled -----------------------------------------------------------------

const ctx = makeCtx();
// Chat mode's vertexChatTools: the Steel tools are opened to chats, nothing else.
const chatAllows = [];
ctx.inject = (names, fn) => {
	assert.deepEqual(names, ['vertexChatTools']);
	fn({ vertexChatTools: { allow: (test) => { chatAllows.push(test); return () => {}; } }, effect: (body) => ctx.effects.push(body()) });
};
apply(ctx, { steelApiUrl: `${api}/` });
assert.equal(chatAllows.length, 1, 'the Steel tools are kept in chats');
assert.equal(chatAllows[0]('mcp__Steel-Browser__browser_navigate'), true);
assert.equal(chatAllows[0]('mcp__Steel-Browser__web_search'), true);
assert.equal(chatAllows[0]('mcp__Steel-Browser__watch_page'), false);
assert.equal(chatAllows[0]('mcp__Breakglass__cf_request'), false);
assert.equal(chatAllows[0]('shell'), false);
assert.deepEqual([...ctx.routes.keys()].sort(), [INPUT_PATH, INSPECT_PATH, OPEN_PATH, STATE_PATH, STREAM_PATH, SESSION_PATH, ACTIVITY_PATH, CONTROL_PATH, WORK_PATH].sort());

// Tool observer: Steel tools mark the session; others do not.
const observe = ctx.listeners.get('tools/result');
observe({ name: 'mcp__Steel_Browser__browser_navigate', arguments: { url: 'https://example.com/' }, agent: { id: 's-1' } },
	{ content: [{ type: 'text', text: '{"steel_session_id":"sess-1"}' }] });
observe({ name: 'mcp__github__get_me', arguments: {}, agent: { id: 's-2' } }, {});
observe({ name: 'mcp__steel-browser__browser_click', arguments: { selector: 'a' }, agent: { id: 's-1' } }, {});
observe({ name: 'mcp__steel__browser_click' }, {}); // no agent: ignored
observe({ name: 'mcp__steel__browser_screenshot', arguments: {}, agent: { id: 'child', session: { meta: { parentSession: 's-3' } } } }, {});
assert.equal((await (await call(ctx, `${STATE_PATH}?sessionId=s-3`)).json()).used.tool, 'browser_screenshot', 'a subagent marks its parent');
assert.equal((await (await call(ctx, `${ACTIVITY_PATH}?sessionId=s-3`)).json()).used.tool,'browser_screenshot','tab opener reads only the lightweight activity marker');
assert.ok(STEEL_TOOL.test('mcp__steel__web_screenshot'));
assert.ok(!STEEL_TOOL.test('mcp__github__browser_x'));

let state = await (await call(ctx, `${STATE_PATH}?sessionId=s-1`)).json();
assert.equal(state.enabled, true);
assert.equal(state.used.tool, 'browser_click');
assert.equal(state.used.url, 'https://example.com/', 'keeps the last URL across calls');
assert.equal(state.steel.id, SESSION);
assert.deepEqual(state.steel.pages.map((p) => p.id), ['PAGE1', 'PAGE2'], 'drops pages with odd ids');
assert.equal(state.steel.pages[1].favicon, 'https://example.org/f.ico');
assert.deepEqual(state.steel.sessions.map((x) => x.id), [steelIdFor(chatBrowser('s-1')), 'sess-1', 'sess-0', 'idle-1'], 'the chat\'s own browser first, released sessions left out, newest first');
assert.equal(state.steel.sessions[0].mine, true);
assert.deepEqual(state.steel.parked, [{id:'parked-1',name:'Saved research'}]);
observe({name:'mcp__steel__browser_click',arguments:{profile:'my-profile'},agent:{id:'profile-chat'}},{});
const profileState = await (await call(ctx, `${STATE_PATH}?sessionId=profile-chat`)).json();
assert.equal(profileState.steel.id,'sess-0','matches the profile label even when tool results have no session ID');
assert.equal(profileState.steel.sessions.find(s=>s.id==='sess-0').mine,true);
assert.equal((await call(ctx, SESSION_PATH, {method:'POST',body:JSON.stringify({steel:'sess-0',action:'arbitrary'})})).status,400);
assert.equal((await call(ctx, SESSION_PATH, {method:'POST',body:JSON.stringify({steel:'../escape',action:'resume'})})).status,400);
assert.equal((await call(ctx, SESSION_PATH, {method:'POST',body:JSON.stringify({steel:'sess-0',action:'resume',queueTimeout:999999})})).status,200);
assert.deepEqual(sessionCalls.at(-1),{path:'/v1/sessions/sess-0/resume',body:{queueTimeout:45000},client:`harness:${process.env.HARNESS_USER||'anonymous'}`});
assert.deepEqual((await (await call(ctx,`${SESSION_PATH}?steel=sess-0&action=timeline`)).json()).entries,[{seq:1,kind:'action',tool:'browser_click'}]);
const fileResponse=await call(ctx,`${SESSION_PATH}?steel=sess-0&action=file&path=folder%2Freport%20one.csv`);
assert.equal(fileResponse.status,200);
assert.equal(fileResponse.headers.get('content-type'),'text/csv');
assert.match(fileResponse.headers.get('content-disposition'),/^attachment;/);
assert.equal(await fileResponse.text(),'name,price\nWorkshop,49\n');
const screenshotResponse=await call(ctx,`${SESSION_PATH}?steel=sess-0&action=screenshot&seq=1`);
assert.equal(screenshotResponse.status,200);
assert.equal(screenshotResponse.headers.get('content-type'),'image/jpeg');
assert.deepEqual(Buffer.from(await screenshotResponse.arrayBuffer()),Buffer.from(jpeg(),'base64'));
for(const path of ['../secret','/absolute','folder/../secret','folder\\secret','folder//file'])assert.equal((await call(ctx,`${SESSION_PATH}?steel=sess-0&action=file&path=${encodeURIComponent(path)}`)).status,400);
assert.equal((await call(ctx,`${SESSION_PATH}?steel=sess-0&action=screenshot&seq=../1`)).status,400);
assert.equal((await call(ctx,`${SESSION_PATH}?steel=sess-0&action=file&path=missing.csv`)).status,404);
assert.equal((await call(ctx,OPEN_PATH,{method:'POST',body:JSON.stringify({steel:'parked-1',url:'https://example.com'})})).status,409,'opening a parked browser never connects or resumes it implicitly');
state = await (await call(ctx, `${STATE_PATH}?sessionId=s-2`)).json();
assert.equal(state.used, null);
// A chat that has not browsed yet sees its own (empty) browser, never another chat's.
assert.equal(state.steel.id, steelIdFor(chatBrowser('s-2')));
assert.equal(state.steel.status, 'none');
assert.deepEqual(state.steel.pages, []);
state = await (await call(ctx, `${STATE_PATH}?sessionId=s-2&steel=sess-0`)).json();
assert.equal(state.steel.id, 'sess-0', 'a picked session is shown');
assert.deepEqual(state.steel.pages.map((p) => p.id), ['PAGE0']);

// Stream: an SSE response with the first frame.
const abort = new AbortController();
const res = await call(ctx, `${STREAM_PATH}?pageId=PAGE1`, { signal: abort.signal });
assert.equal(res.status, 200);
assert.match(res.headers.get('content-type'), /text\/event-stream/);
const reader = res.body.getReader();
let text = '';
while (!text.includes('event: frame')) {
	const { value, done } = await reader.read();
	assert.ok(!done, 'stream ended early');
	text += new TextDecoder().decode(value);
}
assert.match(text, /event: hello/);
assert.ok(text.includes(`"data":"${jpeg()}"`));
assert.match(text, /"title":"Example"/);
const castPeers = () => peers.filter((p) => p.cast);
assert.equal(castPeers().length, 1);
const castPeer = castPeers()[0];
assert.equal(castPeer.cast, 'observer-PAGE1', 'observation uses a read-only cast ticket');
assert.equal(castPeer.messages.length,0,'opening a panel sends no CDP mutations or acquisition');
const castCalls = () => cdpCalls;

// A second viewer shares the screencast and gets the last frame at once.
const res2 = await call(ctx, `${STREAM_PATH}?pageId=PAGE1`);
const r2 = res2.body.getReader();
let t2 = '';
while (!t2.includes('event: frame')) t2 += new TextDecoder().decode((await r2.read()).value);
assert.equal(castPeers().length, 1, 'one upstream screencast per page');
await r2.cancel();

// The page navigates: frames carry the new address. Frames are throttled but the latest arrives.
castPeer.url='https://example.com/next';castPeer.title='Next';
for (let i = 0; i < 5; i++) castPeer.frame(jpeg(640 + i, 400));
const last = jpeg(644, 400);
let more = '';
const deadline = Date.now() + 2000;
while (!more.includes(last) && Date.now() < deadline) more += new TextDecoder().decode((await reader.read()).value);
assert.ok(more.includes(last), 'the newest frame is delivered');
assert.match(more, /"url":"https:\/\/example.com\/next","title":"Next"/);
assert.ok(!more.includes(jpeg(641, 400)) || !more.includes(jpeg(642, 400)), 'bursts are coalesced');
castPeer.frame(jpeg(640, 400)); // 1280 CSS px shown as 640 screenshot px
await new Promise((ok) => setTimeout(ok, 150));

// Input is replayed over CDP on the page, cleaned, in CSS pixels.
let r = await post(ctx, INPUT_PATH, { pageId: 'PAGE1', messages: [
	{ type: 'mouseEvent', event: { type: 'mousePressed', x: 10, y: 20, button: 'left', clickCount: 1, evil: 1 } },
	{ type: 'keyEvent', event: { type: 'keyDown', key: 'a', code: 'KeyA', keyCode: 65, text: 'a' } },
	{ type: 'navigation', event: { url: 'example.org' } },
	{ type: 'navigation', event: { action: 'back' } },
	{ type: 'navigation', event: { action: 'refresh' } },
	{ type: 'insertText', event: { text: 'pasted\nlines' } },
] });
assert.equal(r.status, 200);
const input = castCalls().filter((m) => /^(Input|Page\.(navigate|reload))/.test(m.method));
assert.deepEqual(input.map((m) => m.method), ['Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Page.navigate', 'Page.navigateToHistoryEntry', 'Page.reload', 'Input.insertText']);
assert.deepEqual(input[5].params, { text: 'pasted\nlines' }, 'a paste is inserted as text, newlines included, with no Enter key');
assert.ok(input.every((m) => m.sessionId === 'cdp-PAGE1'));
assert.deepEqual(input[0].params, { type: 'mousePressed', x: 20, y: 40, button: 'left', buttons: 1, clickCount: 1, modifiers: 0, deltaX: 0, deltaY: 0 });
assert.equal(input[1].params.text, 'a');
assert.equal(input[1].params.windowsVirtualKeyCode, 65);
assert.equal(input[2].params.url, 'https://example.org/');
assert.equal(input[3].params.entryId, 7, 'back is the previous history entry');
r = await post(ctx, INPUT_PATH, { pageId: 'PAGE1', message: { type: 'closeTab', event: {} } });
assert.equal(r.status, 400, 'only mouse, key and navigation');
r = await post(ctx, INPUT_PATH, { pageId: 'PAGE1', message: { type: 'navigation', event: { url: 'javascript:alert(1)' } } });
assert.equal(r.status, 400, 'no javascript: navigation');
r = await post(ctx, INPUT_PATH, { pageId: '../x', message: { type: 'navigation', event: { action: 'back' } } });
assert.equal(r.status, 400);

// Inspect over CDP: attach to the page, evaluate there, in CSS pixels.
cdpCalls.length = 0;
r = await post(ctx, INSPECT_PATH, { pageId: 'PAGE1', x: 50, y: 25, w: 10, h: 5 });
const inspected = await r.json();
assert.equal(inspected.element.selector, 'form > button');
assert.deepEqual(cdpCalls[0].params, { targetId: 'PAGE1', flatten: true });
assert.equal(cdpCalls[1].sessionId, 'cdp-PAGE1');
assert.match(cdpCalls[1].params.expression, /elementFromPoint/);
assert.match(cdpCalls[1].params.expression, /"x":100,"y":50,"w":20,"h":10/);

// Open a new tab.
r = await post(ctx, OPEN_PATH, { url: 'example.org' });
assert.deepEqual(await r.json(), { pageId: 'NEWPAGE' });
assert.equal(cdpCalls.at(-1).params.url, 'https://example.org/');
r = await post(ctx, OPEN_PATH, { url: 'file:///etc/passwd' });
assert.equal(r.status, 400);

// The page goes away: viewers get `closed`.
castPeer.send(JSON.stringify({type:'targetClosed',pageId:'PAGE1'}));
let end = '';
for (;;) {
	const { value, done } = await reader.read();
	if (done) break;
	end += new TextDecoder().decode(value);
}
assert.match(end, /event: closed/);
assert.match(end, /page closed/);

// Every CDP socket went to an address Chrome accepts.
assert.ok(hosts.length > 0 && hosts.every((h) => h === `localhost:${port}`), hosts.join());

// Steel down: /state still answers.
steelUp = false;
await new Promise((ok) => setTimeout(ok, 1600));
state = await (await call(ctx, `${STATE_PATH}?sessionId=s-1`)).json();
assert.equal(state.steel, null);
assert.match(state.error, /HTTP 503/);
steelUp = true;

// Helpers.
assert.deepEqual(jpegSize(jpeg(1280, 720)), { width: 1280, height: 720 });
assert.equal(jpegSize('aGVsbG8='), null);
{
	const resolved = [];
	const fake = async (name) => { resolved.push(name); return { address: '10.0.1.7', family: 4 }; };
	assert.equal(await cdpEndpoint('http://compose-steel-api-1:3000', fake)(), 'ws://10.0.1.7:3000/', 'a container name goes by its address');
	assert.deepEqual(resolved, ['compose-steel-api-1']);
	assert.equal(await cdpEndpoint('http://10.0.0.5:3000', fake)(), 'ws://10.0.0.5:3000/');
	assert.equal(await cdpEndpoint('http://localhost:3000', fake)(), 'ws://localhost:3000/');
	const v6 = async () => ({ address: 'fd00::7', family: 6 });
	assert.equal(await cdpEndpoint('http://steel:3000', v6)(), 'ws://[fd00::7]:3000/');
}
assert.equal(normalizeUrl('  example.com/x '), 'https://example.com/x');
assert.equal(normalizeUrl('http://user:pw@x.com'), null);
assert.equal(normalizeUrl('data:text/html,hi'), null);
assert.equal(validInput({ type: 'navigation', event: { action: 'refresh' } }).event.action, 'refresh');
assert.equal(validInput({ type: 'mouseEvent', event: { type: 'drag' } }), null);
assert.deepEqual(validInput({ type: 'insertText', event: { text: 'line one\nline two', key: 'Enter' } }), { type: 'insertText', event: { text: 'line one\nline two' } }, 'paste is text, never an Enter key');
assert.equal(validInput({ type: 'insertText', event: { text: '' } }), null);
assert.equal(validInput({ type: 'insertText', event: { text: 'x'.repeat(4001) } }), null, 'paste text is capped');
assert.equal(validInput({ type: 'insertText', event: { text: 42 } }), null);

// One browser per chat: a Steel browser tool without a session is denied
// with the chat's name; with one (or a profile, or a web_ tool) it passes.
{
	const guard = ctx.listeners.get('tools/pre-execute');
	const schema = { name: 'x', description: '', parameters: { type: 'object', properties: { url: {}, session_id: {} } } };
	const allow = async () => ({ kind: 'allow' });
	const agent = { id: 'a-1', session: { id: 'chat-A', meta: {} } };
	const denied = await guard({ name: 'mcp__Steel_Browser__browser_navigate', schema, arguments: { url: 'https://x/' }, agent }, allow);
	assert.equal(denied.kind, 'deny');
	assert.ok(denied.reason.includes(chatBrowser('chat-A')), 'names the chat\'s session');
	const child = { id: 'a-2', session: { id: 'sub', meta: { parentSession: 'chat-A' } } };
	assert.ok((await guard({ name: 'mcp__Steel_Browser__browser_click', schema, arguments: {}, agent: child }, allow)).reason.includes(chatBrowser('chat-A')), 'a subagent shares its chat\'s browser');
	assert.equal((await guard({ name: 'mcp__Steel_Browser__browser_navigate', schema, arguments: { session_id: 'mine' }, agent }, allow)).kind, 'allow');
	assert.equal((await guard({ name: 'mcp__Steel_Browser__browser_navigate', schema, arguments: { profile: 'p' }, agent }, allow)).kind, 'allow');
	assert.equal((await guard({ name: 'mcp__Steel_Browser__web_content', schema, arguments: {}, agent }, allow)).kind, 'allow');
	assert.equal((await guard({ name: 'mcp__Steel_Browser__browser_list_sessions', schema: { name: 'x', description: '', parameters: { properties: {} } }, arguments: {}, agent }, allow)).kind, 'allow');
	assert.notEqual(chatBrowser('chat-A'), chatBrowser('chat-B'));
	// The Steel session the agent's navigate reported becomes that chat's view.
	observe({ name: 'mcp__Steel_Browser__browser_navigate', arguments: { url: 'https://jobs.example.org/', session_id: chatBrowser('chat-A') }, agent: { id: 'chat-A' } },
		{ content: [{ type: 'text', text: '{"title":"JD Hub","steel_session_id":"sess-0","persistent":false}' }] });
	const view = await (await call(ctx, `${STATE_PATH}?sessionId=chat-A`)).json();
	assert.equal(view.used.steel, 'sess-0');
	assert.equal(view.steel.id, 'sess-0', 'the chat shows its own Steel session');
	assert.equal(steelIdOf({ content: [{ type: 'text', text: 'no id' }] }), undefined);
	// dsh gives a schema to inner (PTC) calls only: a plain call is checked against the tool's own schema.
	const plain = await guard({ name: 'mcp__Steel-Browser__browser_navigate', arguments: { url: 'https://www.google.fr' }, agent }, allow);
	assert.equal(plain.kind, 'deny', 'no schema on the execution: the registered one says session_id');
	assert.ok(plain.reason.includes(chatBrowser('chat-A')));
	// The real Steel MCP result, as the connector hands it over: the tool's JSON
	// wrapped as a string ({"result": "{\"steel_session_id\": ...}"}).
	const wrapped = { content: [{ type: 'text', text: JSON.stringify({ result: JSON.stringify({ title: 'Google', session_id: 'default-229180fcec06859c', steel_session_id: '10adba1c-6003-55e0-8a3f-640d1a2e2a37', persistent: false }, null, 2) }) }] };
	assert.equal(steelIdOf(wrapped), '10adba1c-6003-55e0-8a3f-640d1a2e2a37');
	assert.equal(steelNameOf(wrapped), 'default-229180fcec06859c');
	assert.equal(steelNameOf({ content: [{ type: 'text', text: '{"steel_session_id":"only"}' }] }), undefined, 'steel_session_id is not session_id');
	observe({ name: 'mcp__Steel-Browser__browser_navigate', arguments: { url: 'https://www.google.fr' }, agent: { id: 'chat-D' } }, wrapped);
	const fromDefault = await (await call(ctx, `${STATE_PATH}?sessionId=chat-D`)).json();
	assert.equal(fromDefault.used.steel, '10adba1c-6003-55e0-8a3f-640d1a2e2a37', 'a wrapped result still names the browser');
	assert.equal(fromDefault.used.key, 'default-229180fcec06859c', 'and its MCP name, for the label match');
	// Same derivation as the Steel MCP (sessions.py steel_id_for).
	assert.equal(steelIdFor('chat-1a2b3c4d5e'), '31789542-5bf6-5ebd-adf9-83302b043c28');
	// Typing an address in a chat with no browser starts that chat's own one.
	const mine = steelIdFor(chatBrowser('chat-new'));
	const opened = await (await call(ctx, OPEN_PATH, { method: 'POST', body: JSON.stringify({ url: 'example.com', steel: mine }) })).json();
	assert.equal(opened.pageId, 'NEWPAGE');
	assert.equal(posts.at(-1).sessionId, mine);
	assert.ok(cdpPaths.includes(`/v1/sessions/${mine}/cdp`));
}
// --- the Vertex handoff note for agents with Steel browser tools -------------

{
	assert.ok(HUMAN_NOTE.length < 600, 'the note stays short');
	assert.match(HUMAN_NOTE, /^Vertex: if the Steel browser tab is available in the right sidebar/, 'conditional: the tab may not be open or watched');
	assert.match(HUMAN_NOTE, /nobody is watching/);
	assert.match(HUMAN_NOTE, /Take control/);
	assert.match(HUMAN_NOTE, /browser_request_human/);
	assert.match(HUMAN_NOTE, /browser_wait_human/);
	assert.doesNotMatch(HUMAN_NOTE, /\u2014/, 'no em dash');
	assert.ok(hasSteelBrowser([{ name: 'mcp__Steel_Browser__browser_navigate' }]));
	assert.ok(!hasSteelBrowser([{ name: 'mcp__Steel_Browser__web_content' }]), 'web_* tools alone have no live browser');
	assert.ok(!hasSteelBrowser([{ name: 'mcp__github__browser_x' }, { name: 'bash' }]));
	const step = ctx.listeners.get('agent/pre-step');
	assert.ok(step, 'a pre-step note is registered when Steel is configured');
	const steelTools = [{ name: 'bash' }, { name: 'mcp__Steel_Browser__browser_navigate' }];
	const enter = async () => ({ kind: 'enter', messages: [{ id: 'm1', role: 'user', content: [{ type: 'text', text: 'hi' }] }] });
	const agentOf = (id, tools, header = {}) => ({ tools, session: { id, header: { id, ...header } } });
	const notes = (decision) => decision.messages.filter((m) => m.source?.kind === 'vertex-steel-browser');
	const main = agentOf('note-chat', steelTools);
	let decision = await step({ agent: main, step: 1 }, enter);
	assert.equal(decision.kind, 'enter');
	assert.equal(decision.messages[0].id, 'm1', 'the turn\'s own messages are kept first');
	assert.deepEqual(notes(decision).map((m) => m.content[0].text), [`${HUMAN_NOTE} ${sessionNote('note-chat')}`]);
	assert.ok(sessionNote('note-chat').includes(`session_id: "${chatBrowser('note-chat')}"`), 'the note names the chat\'s own browser');
	assert.equal(notes(decision)[0].source.form, 'snapshot');
	assert.equal(notes(await step({ agent: main, step: 2 }, enter)).length, 0, 'once per chat, not every step');
	// A compaction may drop the note: the next step gives it again.
	ctx.listeners.get('session/event')({ meta: { id: 'note-chat' } }, { type: 'compaction/applied' });
	assert.equal(notes(await step({ agent: main, step: 3 }, enter)).length, 1);
	assert.equal(notes(await step({ agent: agentOf('plain-chat', [{ name: 'bash' }]), step: 1 }, enter)).length, 0, 'no note without Steel browser tools');
	assert.equal(notes(await step({ agent: agentOf('child', steelTools, { parentSession: 'note-chat' }), step: 1 }, enter)).length, 0, 'a sub-agent cannot talk to the person');
	// Tools that arrive later (an MCP server connecting) still get the note once.
	const late = agentOf('late-chat', [{ name: 'bash' }]);
	assert.equal(notes(await step({ agent: late, step: 1 }, enter)).length, 0);
	late.tools = steelTools;
	assert.equal(notes(await step({ agent: late, step: 2 }, enter)).length, 1);
	assert.deepEqual(await step({ agent: agentOf('rejected', steelTools), step: 1 }, async () => ({ kind: 'reject' })), { kind: 'reject' });
	const broken = agentOf('broken', steelTools);
	ctx.tools.definitions = () => { throw new Error('tools unavailable'); };
	assert.equal(notes(await step({ agent: broken, step: 1 }, enter)).length, 0, 'a failing tool view never stops a step');
	ctx.tools.definitions = (agent) => agent?.tools ?? [];
	ctx.listeners.get('agent/disposed')({ agent: main });
	assert.equal(notes(await step({ agent: main, step: 1 }, enter)).length, 1, 'a new agent for the chat is told again');
}

// --- reliability: Steel restarting, malformed messages, typed errors ---------

{
	const observers = () => peers.filter((p) => p.cast === 'observer-PAGE1');
	const readUntil = async (reader, needle, ms = 2000) => {
		let out = '';
		const until = Date.now() + ms;
		while (!out.includes(needle) && Date.now() < until) {
			const { value, done } = await reader.read();
			if (done) return { out, done: true };
			out += new TextDecoder().decode(value);
		}
		return { out, done: false };
	};
	await new Promise((ok) => setTimeout(ok, 1600)); // past the state cache
	const before = observers().length;
	let stream = await call(ctx, `${STREAM_PATH}?pageId=PAGE1`);
	assert.equal(stream.status, 200);
	let rd = stream.body.getReader();
	assert.match((await readUntil(rd, 'event: frame')).out, /event: frame/);
	const peer = observers().at(-1);
	assert.equal(observers().length, before + 1);
	// A malformed cast message (JSON null, a string, an array) must not throw in
	// the WebSocket listener: that would be an uncaught exception ending the gate.
	for (const bad of ['null', '"text"', '[]', '{"data":42}']) peer.send(bad);
	await new Promise((ok) => setTimeout(ok, 100));
	peer.frame(jpeg(700, 400));
	assert.ok((await readUntil(rd, jpeg(700, 400))).out.includes(jpeg(700, 400)), 'frames still flow after malformed messages');

	// Steel restarts mid-stream: the socket closes without the page closing. The
	// viewer gets `ended` (never `closed`, which makes the panel drop the page)
	// and the stream finishes, so the panel's retry reconnects.
	peer.close();
	let rest = await readUntil(rd, '\u0000never', 2000);
	assert.ok(rest.done, 'the stream ends when the upstream socket closes');
	assert.match(rest.out, /event: ended/);
	assert.doesNotMatch(rest.out, /event: closed/);
	stream = await call(ctx, `${STREAM_PATH}?pageId=PAGE1`);
	assert.equal(stream.status, 200, 'a reconnect opens a fresh screencast');
	rd = stream.body.getReader();
	assert.match((await readUntil(rd, 'event: frame')).out, /event: frame/);
	assert.equal(observers().length, before + 2);
	await rd.cancel();

	// Several viewers reconnecting at once share one new screencast.
	observers().at(-1).close();
	await new Promise((ok) => setTimeout(ok, 100));
	const together = await Promise.all([1, 2, 3].map(() => call(ctx, `${STREAM_PATH}?pageId=PAGE1`)));
	assert.ok(together.every((r) => r.status === 200));
	const readers = together.map((r) => r.body.getReader());
	for (const reader of readers) assert.match((await readUntil(reader, 'event: frame')).out, /event: frame/);
	assert.equal(observers().length, before + 3, 'one upstream cast for simultaneous viewers');
	for (const reader of readers) await reader.cancel();

	// A viewer that leaves while its cast is being set up holds no watcher.
	const gone = new AbortController();
	const pending = call(ctx, `${STREAM_PATH}?pageId=PAGE2`, { signal: gone.signal });
	gone.abort();
	const early = await pending;
	if (early.status === 200) assert.equal((await early.body.getReader().read()).done, true, 'an aborted viewer gets an empty, finished stream');

	// The page closed while no one watched: the reconnect is told 409 (the panel
	// stops retrying), rather than reconnecting to a page Steel no longer has.
	observers().at(-1).close();
	hidden.add('PAGE1');
	await new Promise((ok) => setTimeout(ok, 1600));
	assert.equal((await call(ctx, `${STREAM_PATH}?pageId=PAGE1`)).status, 409);
	hidden.delete('PAGE1');

	// Steel errors: bounded, typed, never carrying the operator proof.
	const proof = 'operator-proof-that-stays-in-the-gate';
	const guarded = makeCtx();
	apply(guarded, { steelApiUrl: api, headers: { 'X-Steel-Proxy-Secret': proof } });
	let reply = await call(guarded, `${CONTROL_PATH}?steel=echo-secret`);
	let value = await reply.json();
	assert.equal(reply.status, 400);
	assert.ok(!JSON.stringify(value).includes(proof), 'an echoed proof is redacted');
	assert.match(value.error, /\[redacted\]/);
	reply = await call(guarded, `${CONTROL_PATH}?steel=html-5xx`);
	assert.equal(reply.status, 502);
	assert.equal((await reply.json()).error, 'Steel returned HTTP 502', 'an HTML error page becomes a plain status');
	for (const dispose of guarded.effects) if (typeof dispose === 'function') dispose();

	// Steel not reachable (container restarting): a clear 503, not "fetch failed".
	const closed = http.createServer();
	await new Promise((ok) => closed.listen(0, '127.0.0.1', ok));
	const deadPort = closed.address().port;
	await new Promise((ok) => closed.close(ok));
	const down = makeCtx();
	apply(down, { steelApiUrl: `http://127.0.0.1:${deadPort}` });
	reply = await call(down, `${CONTROL_PATH}?steel=sess-1`);
	assert.equal(reply.status, 503);
	assert.equal((await reply.json()).error, 'Steel is not reachable right now.');
	assert.equal((await (await call(down, `${STATE_PATH}?sessionId=s-1`)).json()).error, 'Steel is not reachable right now.');
	assert.equal((await call(down, `${STREAM_PATH}?pageId=PAGE1`)).status, 503);
	assert.equal((await post(down, INPUT_PATH, { pageId: 'PAGE1', message: { type: 'navigation', event: { action: 'back' } } })).status, 503);
	for (const dispose of down.effects) if (typeof dispose === 'function') dispose();

	// A restarted container gets a new address: a failed socket forgets the cached one.
	const answers = ['10.0.0.1', '10.0.0.2'];
	let lookups = 0;
	const moving = cdpEndpoint('http://steel-api:3000', async () => ({ address: answers[Math.min(lookups++, 1)], family: 4 }));
	assert.equal(await moving(), 'ws://10.0.0.1:3000/');
	assert.equal(await moving(), 'ws://10.0.0.1:3000/', 'cached while it works');
	moving.forget();
	assert.equal(await moving(), 'ws://10.0.0.2:3000/', 'looked up again after a failure');
	assert.equal(lookups, 2);
}

for (const dispose of ctx.effects) if (typeof dispose === 'function') dispose();
server.close();
for (const c of peers) c.close();
assert.ok(cdpPaths.includes('/v1/sessions/sess-1/cdp'), 'CDP goes to the shown session\'s browser');
assert.ok(!cdpPaths.includes('/'), 'never the primary browser by default');
assert.ok(ticketRequests.some(request=>request.body.observer&&request.token===undefined),'observer grants never carry a controller token');
assert.ok(ticketRequests.filter(request=>request.body.channel==='cdp').every(request=>request.token==='test-control'),'each controller connection receives a fresh ticket bound to its lease');
assert.equal(tickets.size,0,'every minted socket ticket is used exactly once');
assert.ok(!cdpCalls.some(message=>message.method==='Page.startScreencast'),'controlled input never starts a competing screencast');
console.log('steel-browser: all tests passed');
process.exit(0);
