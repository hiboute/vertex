/**
 * Steel browser panel backend: the eight /api/steel-browser/* routes a signed-in
 * person's panel talks to (state, control, work, session, stream, input, inspect,
 * open), with Steel's REST client, the casts and the caches behind them.
 *
 * It knows nothing of Cordis or of a dsh: createPanel takes what it needs (Steel's
 * address, the headers that say who asks, a fetch, a logger, an optional reader of
 * the agent's last Steel call) and gives back its routes, one handler for them and
 * stop(). index.js hosts it in a dsh and, through gate/steel.mjs, in the gate; a
 * program of its own can host it the same way. See README.md for the route contract.
 *
 * Viewing uses read-only cast tickets. Input uses a separate CDP connection
 * with a fresh one-use ticket bound to the caller's explicit control lease.
 * Steel fences each CDP message against the current lease generation.
 * A per-user backend shares observer streams without sharing control tokens.
 */

import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Demonstrations, LearningError, assertionSpec, checkProcedure, semanticAction, evaluateAssertion, digest } from './learning.js';

export const STATE_PATH = '/api/steel-browser/state';
export const STREAM_PATH = '/api/steel-browser/stream';
export const INPUT_PATH = '/api/steel-browser/input';
export const INSPECT_PATH = '/api/steel-browser/inspect';
export const OPEN_PATH = '/api/steel-browser/open';
export const SESSION_PATH = '/api/steel-browser/session';
export const CONTROL_PATH = '/api/steel-browser/control';
export const WORK_PATH = '/api/steel-browser/work';

const STATE_TTL_MS = 1_500;
/** At most ~12 frames a second reach the browser; Steel produces up to 30. */
const FRAME_MIN_MS = 80;
const CAST_IDLE_MS = 15_000;
const KEEPALIVE_MS = 20_000;
const CDP_TIMEOUT_MS = 8_000;
const PAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SESSION_ID = /^[\w.:-]{1,200}$/;
const INPUT_TYPES = new Set(['mouseEvent', 'keyEvent', 'navigation', 'insertText']);
/** The longest text one insertText message may carry (a paste). */
const INSERT_TEXT_MAX = 4000;

/**
 * The panel backend for one person.
 * @param options.apiUrl - Steel API base (STEEL_API_URL); without a usable one the
 *   panel is off and /state alone answers `{ enabled: false }`.
 * @param options.headers - what Steel is sent with every call (who asks, and the proof).
 * @param options.resolve - DNS lookup of Steel's host, for its CDP socket.
 * @param options.viewerUrl - Steel's own viewer, linked from the tab (STEEL_VIEWER_URL), or null.
 * @param options.fetch - the fetch that reaches Steel; the global one otherwise.
 * @param options.client - the X-Steel-Client value, or a function giving it.
 * @param options.log - told when an observer stream could not open.
 * @param options.activity - async (sessionId, request) => the chat's last Steel tool
 *   mark `{ at, tool, url, steel, key }` or null.
 * @returns `{ enabled, routes, handle, stop }`: the routes in the order a host
 *   registers them (/state first), `handle(request)` answering one of them (null for
 *   a path or method that is not the panel's), and `stop()` ending casts and controls.
 */
export function createPanel({ apiUrl, headers = {}, resolve = lookup, viewerUrl = null, fetch: fetchImpl, client, log = () => {}, activity } = {}) {
	const api = normalizeBase(apiUrl ?? '');
	const enabled = api !== null;
	const routes = [];
	const register = (route) => { routes.push(route); };
	const handle = async (request) => {
		const path = new URL(request.url).pathname;
		const route = routes.find((r) => r.path === path);
		if (!route || !route.methods.includes(request.method)) return null;
		return route.fetch(request);
	};

	const steel = enabled ? createSteel(api, headers, resolve, { fetch: fetchImpl, client }) : null;
	const controls = new Map();
	const demonstrations = new Demonstrations();
	const casts = new Map();
	const stop = () => {
		for (const cast of [...casts.values(), ...controls.values()]) cast.dispose();
		controls.clear();
		casts.clear();
	};

	/** pageId → the cast being set up, so viewers reconnecting together share one screencast. */
	const starting = new Map();
	const castFor = async (pageId) => {
		const cast = casts.get(pageId);
		if (cast !== undefined && !cast.dead) return cast;
		let run = starting.get(pageId);
		if (run === undefined) {
			run = (async () => {
				const owner = await steel.ownerOf(pageId);
				// A viewer reconnecting after Steel restarted, or after the session ended,
				// learns here whether the page still exists rather than retrying forever.
				const current = await steel.state(owner);
				if (current?.id !== owner || !current.pages.some((p) => p.id === pageId)) throw new HttpError(409, 'That page is not in a live Steel session.');
				const next = createObserverCast(() => steel.castEndpoint(owner, pageId), pageId, (_reason, opened) => {
					if (casts.get(pageId) === next) casts.delete(pageId);
					if (!opened) { steel.forgetAddress(); log(`Steel observer for page ${pageId} did not open: ${_reason}`); }
				}, current.dimensions?.width);
				casts.set(pageId, next);
				return next;
			})().finally(() => starting.delete(pageId));
			starting.set(pageId, run);
		}
		return run;
	};

	const controllerFor = async (pageId, token) => {
		if (typeof token !== 'string' || !token) throw new HttpError(409, 'Take control of this browser before interacting.');
		const owner = await steel.ownerOf(pageId);
		const key = `${pageId}:${createHash('sha256').update(token).digest('hex')}`;
		let cast = controls.get(key);
		if (!cast || cast.dead) { cast = createCast(() => steel.connect(owner, token), pageId, () => controls.delete(key), () => casts.get(pageId)?.scale?.() ?? 1); controls.set(key, cast); }
		return cast;
	};

	register({
		path: STATE_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			if (!enabled) return json({ enabled: false });
			const params = new URL(request.url).searchParams;
			const sessionId = params.get('sessionId') ?? '';
			// The chat's last Steel tool mark: asked of the host's reader when there is
			// one. A host that cannot ask the person's dsh has none, and the panel's
			// page, which read the mark itself, names its browser in two hints.
			const mark = SESSION_ID.test(sessionId) ? (activity ? await activity(sessionId, request) : hintedMark(params)) : null;
			const answer = activity ? { used: mark } : { used: null, hinted: true };
			// The person's pick, else the Steel session this chat's agent used
			// last, else this chat's own browser (empty until it opens a page),
			// never another chat's.
			const mine = SESSION_ID.test(sessionId) ? steelIdFor(chatBrowser(sessionId)) : '';
			const picked = params.get('steel') || mark?.steel || mine;
			try {
				return json({ enabled: true, viewerUrl, ...answer, steel: await steel.state(SESSION_ID.test(picked) ? picked : '', mine, params.has('steel') && params.get('steel') ? '' : mark?.key ?? chatBrowser(sessionId)) });
			} catch (error) {
				return json({ enabled: true, viewerUrl, ...answer, steel: null, error: messageOf(error) });
			}
		},
	});
	if (!enabled) return { enabled, routes, handle, stop };

	register({
		path: CONTROL_PATH, methods: ['GET','POST'], requestBody:'buffered',
		fetch: async request => {
			const params=new URL(request.url).searchParams;
			const body=request.method==='POST'?await readJson(request):{};
			const id=body?.steel??params.get('steel')??'';
			if(!SESSION_ID.test(id))return json({error:'A Steel session is required.'},400);
			const action=body?.action;
			if(request.method==='POST'&&!['acquire','renew','release','transfer'].includes(action))return json({error:'Unknown control action.'},400);
			try {
				if(action==='acquire')await steel.ensureSession(id);
				const value=await steel.requestSession(id,request.method==='GET'?'control':`control/${action}`,request.method,
					action==='transfer'?{mode:'human',ttlMs:60_000}:action==='acquire'?{mode:'human',ttlMs:60_000}:action==='renew'?{ttlMs:60_000}:{},body?.controlToken);
				if(action==='release'||action==='transfer'){for(const cast of controls.values())cast.dispose();controls.clear();}
				return json(value);
			}catch(error){return json({error:messageOf(error)},error instanceof HttpError?error.status:502);}
		},
	});
	register({
		path: WORK_PATH,methods:['GET','POST'],requestBody:'buffered',
		fetch:async request=>{
			const params=new URL(request.url).searchParams,body=request.method==='POST'?await readJson(request):{};
			const action=body?.action??params.get('action')??'inbox';const id=body?.id??params.get('id');
			if(id!=null&&(typeof id!=='string'||id.length>200||/[\\/\x00]/.test(id)))return json({error:'Invalid work identifier.'},400);
			if(request.method==='POST'&&['assertion-check','assertion-save','demonstration-start','demonstration-read','demonstration-save','demonstration-discard'].includes(action)) {
                try {
                    const pageId=typeof body.pageId==='string'?body.pageId:'';
                    if(!PAGE_ID.test(pageId)||typeof body.controlToken!=='string'||!body.controlToken)throw new LearningError('Take control of a live page first.',409);
                    const owner=await steel.ownerOf(pageId);
                    // Every operation verifies the live lease through a fenced CDP ticket.
                    const client=await steel.connect(owner,body.controlToken);client.close();
                    if(action==='assertion-check')return json(await steel.check(pageId,assertionSpec(body.spec),body.controlToken));
                    if(action==='assertion-save'){
                        const recipe=checkProcedure(body);
                        if(body.id&&(!Number.isInteger(body.expectedVersion)||body.expectedVersion<1))throw new LearningError('The current procedure version is required.',409);
                        return json(await steel.request(body.id?`/v1/procedures/${encodeURIComponent(body.id)}`:'/v1/procedures',body.id?'PUT':'POST',recipe));
                    }
                    if(action==='demonstration-start'){
                        const element=await steel.inspect(pageId,{x:0,y:0,w:1,h:1},body.controlToken);
                        const state=await steel.state(owner);const url=element?.url||state?.pages?.find(p=>p.id===pageId)?.url;
                        if(!normalizeUrl(url))throw new LearningError('Open an HTTP page before recording.');
                        return json({demonstration:demonstrations.start(pageId,owner,body.controlToken,url)});
                    }
                    const demo=demonstrations.own(body.id,pageId,body.controlToken);
                    await demonstrations.settled(body.id);
                    if(action==='demonstration-read')return json({demonstration:demonstrations.view(demo)});
                    if(action==='demonstration-discard'){demonstrations.items.delete(body.id);return json({discarded:true});}
                    const recipe=demonstrations.procedure(demo,body);
                    const proof=await steel.check(pageId,assertionSpec(body.spec),body.controlToken);
                    if(proof.result.status!=='passed')throw new LearningError('The completion check does not pass on the demonstrated page. Review its selector and expectation.',409);
                    const result=await steel.request('/v1/procedures','POST',recipe);demonstrations.items.delete(body.id);return json(result);
                }catch(error){return json({error:messageOf(error)},error.status||502);}
            }
			let path,method=request.method,payload;
			if(method==='GET'&&action==='inbox')path='/v1/inbox';
			else if(method==='GET'&&action==='procedures')path='/v1/procedures';
			else if(method==='GET'&&action==='receipts')path='/v1/receipts';
			else if(method==='GET'&&action==='receipt'&&id)path=`/v1/receipts/${encodeURIComponent(id)}`;
			else if(method==='POST'&&action==='inbox-action'&&id){
				if(!['answer','retry','approve','reject'].includes(body.decision)||typeof body.expectedRevision!=='string')return json({error:'Current inbox revision and action are required.'},400);
				path=`/v1/inbox/${encodeURIComponent(id)}/actions`;payload={expectedRevision:body.expectedRevision,action:body.decision,note:typeof body.note==='string'?body.note.slice(0,2000):undefined,contentHash:body.contentHash};
				if(body.resolution!==undefined){const value=body.resolution;if(!value||typeof value.stepId!=='string'||!value.stepId||!['applied','not_applied'].includes(value.outcome)||typeof value.evidence!=='string'||!value.evidence.trim()||value.evidence.length>4000)return json({error:'A verified outcome and evidence are required.'},400);payload.resolution={stepId:value.stepId,outcome:value.outcome,evidence:value.evidence};}
			}else if(method==='POST'&&action==='procedure-run'&&id){
				if(!Number.isInteger(body.version)||body.version<1||!body.inputs||typeof body.inputs!=='object'||Array.isArray(body.inputs)||typeof body.idempotencyKey!=='string')return json({error:'Procedure version, object inputs and idempotency key are required.'},400);
				if(body.steel&&!SESSION_ID.test(body.steel))return json({error:'Invalid browser session.'},400);
				path=`/v1/procedures/${encodeURIComponent(id)}/run`;payload={version:body.version,inputs:body.inputs,idempotencyKey:body.idempotencyKey.slice(0,200),sessionId:body.steel||undefined};
			}else return json({error:'Unknown work action.'},400);
			try{return json(await steel.request(path,method,payload,body?.controlToken));}catch(error){return json({error:messageOf(error)},error instanceof HttpError?error.status:502);}
		},
	});

	register({
		path: SESSION_PATH,
		methods: ['GET', 'POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const params = new URL(request.url).searchParams;
			const body = request.method === 'POST' ? await readJson(request) : null;
			const id = body?.steel ?? params.get('steel') ?? '';
			const action = body?.action ?? params.get('action') ?? '';
			if (!SESSION_ID.test(id)) return json({ error: 'A Steel session is required.' }, 400);
			if (request.method === 'GET' && (action === 'file' || action === 'screenshot')) {
				const path = params.get('path') ?? '';
				const seq = params.get('seq') ?? '';
				if (action === 'file' && (!path || path.length > 4096 || /[\\\x00]/.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..'))) {
					return json({ error: 'A relative download path is required.' }, 400);
				}
				if (action === 'screenshot' && !/^[1-9]\d*$/.test(seq)) return json({ error: 'A timeline sequence is required.' }, 400);
				try {
					return await steel.readAsset(id, action === 'file'
						? `files/${path.split('/').map(encodeURIComponent).join('/')}`
						: `timeline/${seq}/screenshot`, request.signal, action === 'file' ? path.split('/').at(-1) : null);
				} catch (error) {
					return json({ error: messageOf(error) }, error instanceof HttpError ? error.status : 502);
				}
			}
			const paths = request.method === 'POST'
				? { park: 'park', resume: 'resume', done: 'handoff/done', cancel: 'handoff/cancel' }
				: { timeline: 'timeline', files: 'files', handoff: 'handoff', explanation: 'explanation' };
			if (!Object.hasOwn(paths, action)) return json({ error: 'Unknown session action.' }, 400);
			try {
				return json(await steel.requestSession(id, paths[action], request.method,
					action === 'resume' ? { queueTimeout: 45_000 } : { note: typeof body?.note === 'string' ? body.note.slice(0, 2000) : undefined }, body?.controlToken));
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof HttpError ? error.status : 502);
			}
		},
	});

	register({
		path: STREAM_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const pageId = new URL(request.url).searchParams.get('pageId') ?? '';
			if (!PAGE_ID.test(pageId)) return json({ error: 'Pass ?pageId=.' }, 400);
			let cast;
			try {
				cast = await castFor(pageId);
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof HttpError ? error.status : 502);
			}
			const encoder = new TextEncoder();
			let detach = () => {};
			const body = new ReadableStream({
				start(controller) {
					let keepalive = null, leave = null, done = false;
					detach = () => {
						if (done) return;
						done = true;
						clearInterval(keepalive);
						leave?.();
					};
					const write = (event, data) => {
						try {
							controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
						} catch { detach(); }
					};
					// The viewer left while the cast was being set up: watch nothing.
					if (request.signal?.aborted) { done = true; try { controller.close(); } catch { /* noop */ } return; }
					request.signal?.addEventListener('abort', () => detach(), { once: true });
					write('hello', { pageId });
					keepalive = setInterval(() => {
						try { controller.enqueue(encoder.encode(': keepalive\n\n')); } catch { detach(); }
					}, KEEPALIVE_MS);
					keepalive.unref?.();
					leave = cast.watch({
						frame: (frame) => write('frame', frame),
						// `closed` only when the page closed (the panel stops). Any other end
						// is `ended`, and the stream finishing makes the panel reconnect.
						closed: (why, final) => {
							write(final ? 'closed' : 'ended', { reason: why });
							detach();
							try { controller.close(); } catch { /* already closed */ }
						},
					});
					if (done) leave();
				},
				cancel() { detach(); },
			});
			return new Response(body, {
				status: 200,
				headers: {
					'content-type': 'text/event-stream; charset=utf-8',
					'cache-control': 'no-store, no-transform',
					'x-accel-buffering': 'no',
				},
			});
		},
	});

	register({
		path: INPUT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const body = await readJson(request);
			if (body === undefined) return json({ error: 'Send JSON.' }, 400);
			const pageId = typeof body.pageId === 'string' ? body.pageId : '';
			if (!PAGE_ID.test(pageId)) return json({ error: 'pageId is required.' }, 400);
			const messages = Array.isArray(body.messages) ? body.messages : [body.message];
			const clean = [];
			for (const message of messages.slice(0, 50)) {
				const valid = validInput(message);
				if (valid === null) return json({ error: 'message must be a mouseEvent, keyEvent or navigation.' }, 400);
				clean.push({ ...valid, pageId });
			}
			try {
				const cast = await controllerFor(pageId, body.controlToken);
                const demo=body.demonstrationId?demonstrations.own(body.demonstrationId,pageId,body.controlToken):null;
                const perform=async()=>{
                for (const message of clean) {
                    let action=null;
                    if(demo){
                        let element=null;
                        if(message.type==='mouseEvent'&&message.event.type==='mouseReleased'){
                            const k=casts.get(pageId)?.scale?.()??1;
                            element=await steel.inspect(pageId,{x:message.event.x*k,y:message.event.y*k,w:1,h:1},body.controlToken);
                        } else if(message.type==='keyEvent'||message.type==='insertText')element=await steel.inspect(pageId,{active:true},body.controlToken);
                        action=semanticAction(message,element);
                        if(message.type==='mouseEvent'&&message.event.type==='mousePressed')demo.pointerStart={x:message.event.x,y:message.event.y};
                        if(message.type==='mouseEvent'&&message.event.type==='mouseReleased'){
                            if(message.event.button!=='left'||(demo.pointerStart&&Math.hypot(message.event.x-demo.pointerStart.x,message.event.y-demo.pointerStart.y)>8))action={blocked:true,reason:'This recording includes a drag or non-left click. Record a sequence using semantic left clicks.'};
                            delete demo.pointerStart;
                        }
                        if(message.type==='keyEvent'&&message.event.type==='keyDown'&&(message.event.modifiers&6)&&message.event.key.length===1)action={blocked:true,reason:'This recording includes a keyboard shortcut. Record navigation and text entry directly.'};
                    }
                    await cast.send(message);
                    if(demo)demonstrations.append(demo,action);
                }
                return json({ok:true,...(demo?{demonstration:demonstrations.view(demo)}:{})});
                };
                return demo?await demonstrations.serial(demo.id,perform):await perform();
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof HttpError ? error.status : 502);
			}
		},
	});

	register({
		path: INSPECT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const body = await readJson(request);
			if (body === undefined) return json({ error: 'Send JSON.' }, 400);
			const pageId = typeof body.pageId === 'string' ? body.pageId : '';
			if (!PAGE_ID.test(pageId)) return json({ error: 'pageId is required.' }, 400);
			const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100_000, v)) : 0);
			// The panel speaks in screenshot pixels; the page in CSS pixels.
			const k = casts.get(pageId)?.scale?.() ?? 1;
			const rect = { x: num(body.x) * k, y: num(body.y) * k, w: num(body.w) * k, h: num(body.h) * k };
			try {
				if (!body.controlToken) return json({element:null,observer:true});
				return json({ element: await steel.inspect(pageId, rect, body.controlToken) });
			} catch (error) {
				return json({ element: null, error: messageOf(error) });
			}
		},
	});

	register({
		path: OPEN_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const body = await readJson(request);
			const url = normalizeUrl(body?.url);
			if (url === null) return json({ error: 'Pass an http(s) url.' }, 400);
			const steelId = typeof body?.steel === 'string' && SESSION_ID.test(body.steel) ? body.steel : '';
			try {
				return json({ pageId: await steel.open(url, steelId, body?.controlToken) });
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof HttpError ? error.status : 502);
			}
		},
	});
	return { enabled, routes, handle, stop };
}

/**
 * The browser the panel's page says the chat's agent used last: `markSteel` (a
 * Steel session id) and `markKey` (its MCP name), each given once and made of
 * the characters of a session id, 200 at most. Anything else is as if not sent.
 * They choose among the browsers `steel=` already lets the same person choose,
 * and nothing more: a hint names a browser, it proves nothing.
 */
export function hintedMark(params) {
	const one = (name) => {
		const values = params.getAll(name);
		return values.length === 1 && SESSION_ID.test(values[0]) ? values[0] : undefined;
	};
	const steel = one('markSteel');
	const key = one('markKey');
	if (steel === undefined && key === undefined) return null;
	return { ...(steel !== undefined ? { steel } : {}), ...(key !== undefined ? { key } : {}) };
}

/** The Steel MCP session name for a chat: stable, short, and only [a-z0-9-]. */
export function chatBrowser(chat) {
	return `chat-${createHash('sha256').update(chat).digest('hex').slice(0, 10)}`;
}

/**
 * The Steel session id of an MCP session name: uuid5(STEEL_ID_NAMESPACE, name),
 * the same id the Steel MCP connector gives that browser (its steel_id_for).
 */
const STEEL_ID_NAMESPACE = '5b0f3d1e-6c2a-5e8f-9a47-3e6d2c1b7f10';
export function steelIdFor(name) {
	const ns = Buffer.from(STEEL_ID_NAMESPACE.replace(/-/g, ''), 'hex');
	const b = createHash('sha1').update(ns).update(String(name), 'utf8').digest().subarray(0, 16);
	b[6] = (b[6] & 0x0f) | 0x50;
	b[8] = (b[8] & 0x3f) | 0x80;
	const h = b.toString('hex');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

/**
 * A failed call to Steel as the panel reports it: 504 when Steel took too long,
 * 503 when it cannot be reached (refused, reset, no such host while its
 * container restarts). A caller's own abort is passed through unchanged.
 */
function unreachable(error, signal) {
	if (error instanceof HttpError) return error;
	if (signal?.aborted) {
		const reason = signal.reason;
		if (reason?.name === 'TimeoutError') return new HttpError(504, 'Steel did not answer in time.');
		return error;
	}
	return new HttpError(503, 'Steel is not reachable right now.');
}

/**
 * Steel's REST API and a short-lived raw CDP client over its browser socket.
 * @param api - Steel API base (http://steel-api:3000).
 */
export function createSteel(api, verifiedHeaders = {}, resolve = lookup, { fetch: fetchImpl, client } = {}) {
	// The global fetch is read at each call, as is HARNESS_USER, unless the host gave its own.
	const send = fetchImpl ?? ((url, init) => fetch(url, init));
	const clientName = typeof client === 'function' ? client : client ? () => client : () => `harness:${process.env.HARNESS_USER || 'anonymous'}`;
	const cached = new Map();
	const inflight = new Map();
	const headers = token => ({'X-Steel-Client':clientName(),...verifiedHeaders,...(token?{'X-Steel-Control':token}:{})});
	// Values never echoed to a browser, even when Steel repeats a request header in an error.
	const secrets = Object.values(verifiedHeaders).filter((v) => typeof v === 'string' && v.length >= 8);
	/** Steel's own error text, bounded and without any credential this gateway sends. */
	const said = (value, status) => {
		const text = [value?.message, value?.error].find((v) => typeof v === 'string' && v.trim());
		let out = text ? text.trim().slice(0, 500) : `Steel returned HTTP ${status}`;
		for (const secret of secrets) out = out.split(secret).join('[redacted]');
		return out;
	};
	/** fetch to Steel; a refused connection, missing host or timeout becomes a typed 503/504. */
	const upstream = async (url, init) => {
		try {
			return await send(url, init);
		} catch (error) {
			throw unreachable(error, init?.signal);
		}
	};
	const request = async(path,method='GET',body,token,timeoutMs=55_000)=>{
		const signal=AbortSignal.timeout(timeoutMs);
		const res=await upstream(`${api}${path}`,{method,headers:{...headers(token),'content-type':'application/json'},...(body!==undefined&&method!=='GET'?{body:JSON.stringify(body)}:{}),signal});
		let value;
		try{value=await res.json();}catch(error){if(signal.aborted)throw unreachable(error,signal);value={};}
		if(!value||typeof value!=='object')value={};
		if(!res.ok)throw new HttpError(res.status,said(value,res.status));return value;
	};
	const get = (path, timeoutMs=5_000) => request(path,'GET',undefined,undefined,timeoutMs);
	/** Steel sessions that still have a browser, newest first. */
	const sessions = async () => {
		const body = await get('/v1/sessions?include=parked');
		const list = Array.isArray(body?.sessions) ? body.sessions : Array.isArray(body) ? body : [];
		return list
			.filter((s) => s && typeof s.id === 'string' && SESSION_ID.test(s.id) && ['live','idle','parked'].includes(s.status))
			.map((s) => ({ id: s.id, name: s.name, labels: s.labels ?? {}, status: String(s.status ?? ''), createdAt: String(s.createdAt ?? ''), dimensions: s.dimensions ?? null }))
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	};
	/**
	 * Which session the panel shows: the one picked, else the newest live
	 * session (the agent's, usually), else the idle browser.
	 */
	const pick = (list, preferred) =>
		list.find((s) => s.id === preferred) ?? list.find((s) => s.status === 'live') ?? list[0] ?? null;
	/** A chat's own browser before Steel has it: shown empty, never swapped for another chat's. */
	const absent = (id) => ({ id, status: 'none', createdAt: '', dimensions: null });
	/** pageId → Steel session id, from the last state reads. */
	const owners = new Map();
	const state = async (preferred = '', mine = '', label = '') => {
		const key = `${preferred || ''}|${mine || ''}|${label}`;
		const hit = cached.get(key);
		if (hit !== undefined && Date.now() - hit.at < STATE_TTL_MS) return hit.body;
		let run = inflight.get(key);
		if (run === undefined) {
			run = (async () => {
				try {
					const all = await sessions();
					const matching = label ? all.find((s) => s.labels['mcp.session'] === label && s.status === 'live') : undefined;
					if (matching) { preferred = matching.id; mine = matching.id; }
					const live = all.filter((s) => s.status !== 'parked' || s.id === preferred);
					const list = mine && !live.some((x) => x.id === mine) ? [absent(mine), ...live] : live;
					// A chat (mine set) only ever falls back to its own browser.
					const s = mine ? list.find((x) => x.id === preferred) ?? list.find((x) => x.id === mine) : pick(list, preferred);
					let pages = [];
					if (s && s.status !== 'none' && s.status !== 'parked') {
						const details = await get(`/v1/sessions/${encodeURIComponent(s.id)}/live-details`);
						pages = (Array.isArray(details?.pages) ? details.pages : [])
							.filter((p) => p && typeof p.id === 'string' && PAGE_ID.test(p.id))
							.map((p) => ({
								id: p.id,
								url: String(p.url ?? ''),
								title: String(p.title ?? ''),
								favicon: typeof p.favicon === 'string' && /^https?:/i.test(p.favicon) ? p.favicon : null,
							}));
						for (const p of pages) owners.set(p.id, s.id);
						while (owners.size > 500) owners.delete(owners.keys().next().value);
						const dims = details?.browserState?.initialDimensions;
						if (s.dimensions === null && dims) s.dimensions = dims;
					}
					const body = !s ? null : {
						id: s.id,
						status: s.status,
						dimensions: s.dimensions,
						pages,
						parked: all.filter((s) => s.status === 'parked').map(({id,name})=>({id,name})),
						sessions: list.map(({ id, name, status, createdAt }) => (id === mine ? { id, name, status, createdAt, mine: true } : { id, name, status, createdAt })),
					};
					cached.set(key, { at: Date.now(), body });
					while (cached.size > 50) cached.delete(cached.keys().next().value);
					return body;
				} finally {
					inflight.delete(key);
				}
			})();
			inflight.set(key, run);
		}
		return run;
	};
	/** The Steel session holding a page (looked up again once if unknown). */
	const ownerOf = async (pageId) => {
		if (!owners.has(pageId)) await state();
		const id = owners.get(pageId);
		if (id === undefined) throw new HttpError(409, 'That page is not in a live Steel session.');
		return id;
	};
	const create = async (id) => {
		const res = await upstream(`${api}/v1/sessions`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers() },
			body: JSON.stringify({ sessionId: id, dimensions: { width: 1280, height: 800 }, solveCaptcha: true, blockAds: true }),
			signal: AbortSignal.timeout(60_000),
		});
		const body = await res.json().catch(() => null);
		if (!res.ok && !/already live/.test(String(body?.message ?? ''))) {
			throw new HttpError(res.status === 429 ? 429 : 502, `Steel could not start this chat's browser: ${said(body, res.status)}`);
		}
		cached.clear();
	};
	const endpoint = cdpEndpoint(api, resolve);
	/** Each Steel session has its own browser: /v1/sessions/<id>/cdp reaches it. */
	const endpointFor = async (steelId, token, channel='cdp', pageId) => {
		if(channel==='cdp'&&!token)throw new HttpError(409,'Take control before interacting with this browser.');
		// A ticket is a small local call: a Steel that hangs must not hold a viewer for a minute.
		const grant=await request(`/v1/sessions/${encodeURIComponent(steelId)}/control/ticket`,'POST',{channel,...(channel==='cast'?{observer:true}:{})},token,CDP_TIMEOUT_MS);
		if(typeof grant?.ticket!=='string'||!grant.ticket)throw new HttpError(502,'Steel did not issue a browser ticket.');
		let base;
		try{base=await endpoint();}catch{throw new HttpError(503,'Steel is not reachable right now.');}
		const url=new URL(`${base}v1/sessions/${encodeURIComponent(steelId)}/${channel}`);url.searchParams.set('controlTicket',grant.ticket);if(pageId)url.searchParams.set('pageId',pageId);return url.href;
	};
	/** A CDP socket; a failed connection looks Steel's address up again next time (a restarted container). */
	const openSocket = async (url) => {
		try { return await openCdp(url); } catch (error) { endpoint.forget(); throw error; }
	};
	const cdp = async (steelId, fn, token) => {
		const client = await openSocket(await endpointFor(steelId,token));
		try {
			return await fn(client);
		} finally {
			client.close();
		}
	};
	return {
		state, request,
		ensureSession: async id => {if(!(await sessions()).some(s=>s.id===id))await create(id);},
		ownerOf,
		castEndpoint:(id,pageId)=>endpointFor(id,undefined,'cast',pageId),
		readAsset: async (id, path, signal, filename) => {
			const res = await upstream(`${api}/v1/sessions/${encodeURIComponent(id)}/${path}`, {
				headers: headers(),
				signal: AbortSignal.any([signal, AbortSignal.timeout(55_000)]),
			});
			if (!res.ok) {
				await res.body?.cancel();
				throw new HttpError(res.status, `Steel returned HTTP ${res.status}`);
			}
			const responseHeaders = new Headers({'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff'});
			for (const key of ['content-type', 'content-length']) if (res.headers.has(key)) responseHeaders.set(key, res.headers.get(key));
			if (filename) responseHeaders.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
			return new Response(res.body, {status: res.status, headers:responseHeaders});
		},
		requestSession: async (id, action, method, body, token) => {
			const result=await request(`/v1/sessions/${encodeURIComponent(id)}/${action}`,method,body,token);cached.clear();return result;
		},
		/** A CDP client on one Steel session's browser (closed by the caller). */
		connect: async (steelId,token) => openSocket(await endpointFor(steelId,token)),
		/** Forget Steel's resolved address (after an observer socket could not connect). */
		forgetAddress: () => endpoint.forget(),
		/** Element at the region's centre (and the region's visible text), read over CDP. */
		inspect: async (pageId, rect, token) => cdp(await ownerOf(pageId), async (client) => {
			const { sessionId } = await client.send('Target.attachToTarget', { targetId: pageId, flatten: true });
			const expression = `(${INSPECT_SCRIPT})(${JSON.stringify(rect)})`;
			const out = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false }, sessionId);
			return out?.result?.value ?? null;
		}, token),
        check: async(pageId,spec,token)=>cdp(await ownerOf(pageId),async client=>{
            const {sessionId}=await client.send('Target.attachToTarget',{targetId:pageId,flatten:true});
            const result=await client.send('Runtime.evaluate',{expression:`(${evaluateAssertion.toString()})(${JSON.stringify(spec)})`,returnByValue:true},sessionId);
            if(result.exceptionDetails)throw new LearningError('The selector could not be evaluated.');
            const shot=await client.send('Page.captureScreenshot',{format:'jpeg',quality:60},sessionId);
            return {spec,revision:digest(spec),result:result.result?.value||{status:'unavailable'},evidence:{type:'screenshot',mimeType:'image/jpeg',data:shot.data,sha256:createHash('sha256').update(Buffer.from(shot.data,'base64')).digest('hex')}};
        },token),
		open: async (url, steelId, token) => {
			if(!token)throw new HttpError(409,'Take control before opening a page.');
			const target = steelId || (await state())?.id;
			if (!target) throw new HttpError(409, 'Steel has no browser session right now.');
			// A chat's own browser that Steel does not have yet: start it under
			// that id (the Steel MCP attaches to it on the chat's next call).
			const existing = (await sessions()).find((s) => s.id === target);
			if (existing?.status === 'parked') throw new HttpError(409, 'This browser is parked. Resume it before opening a page.');
			if (!existing) await create(target);
			return cdp(target, async (client) => {
				const { targetId } = await client.send('Target.createTarget', { url });
				owners.set(targetId, target);
				cached.clear();
				return targetId;
			}, token);
		},
	};
}

/**
 * Runs in the page: describes the element at the centre of a viewport rect.
 * Kept free of outer references (it is sent as source).
 */
const INSPECT_SCRIPT = function inspect(rect) {
	const cx = rect.x + (rect.w || 0) / 2;
	const cy = rect.y + (rect.h || 0) / 2;
	const el = rect.active ? document.activeElement : document.elementFromPoint(cx, cy);
	if (!el) return null;
	const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'));
	const path = [];
	for (let node = el; node && node.nodeType === 1 && path.length < 6; node = node.parentElement) {
		let part = node.localName;
		if (node.id) { path.unshift(`${part}#${esc(node.id)}`); break; }
		const cls = [...node.classList].filter((c) => !/\d{3,}|^css-|^_/.test(c)).slice(0, 2);
		if (cls.length) part += cls.map((c) => `.${esc(c)}`).join('');
		const parent = node.parentElement;
		if (parent) {
			const same = [...parent.children].filter((c) => c.localName === node.localName);
			if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
		}
		path.unshift(part);
	}
	const clip = (s, n) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);
	const link = el.closest('a[href]');
	let regionText = '';
	if (rect.w > 4 && rect.h > 4) {
		const seen = new Set();
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		const range = document.createRange();
		for (let n = walker.nextNode(); n && regionText.length < 600; n = walker.nextNode()) {
			if (!n.nodeValue || !n.nodeValue.trim()) continue;
			range.selectNodeContents(n);
			const r = range.getBoundingClientRect();
			if (r.right < rect.x || r.left > rect.x + rect.w || r.bottom < rect.y || r.top > rect.y + rect.h) continue;
			const t = clip(n.nodeValue, 200);
			if (!seen.has(t)) { seen.add(t); regionText += (regionText ? ' ' : '') + t; }
		}
	}
	return {
		editable: ['input','textarea'].includes(el.localName)||el.isContentEditable,
		sensitive: el.type==='password'||/password|secret|token|one-time|credit-card|cc-number|cvc|cvv/i.test([el.name,el.id,el.getAttribute('autocomplete'),el.getAttribute('aria-label')].join(' ')),
		tag: el.localName,
		selector: path.join(' > '),
		text: clip(el.innerText || el.textContent, 200),
		regionText: clip(regionText, 600),
		role: el.getAttribute('role') || undefined,
		label: el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('placeholder') || undefined,
		href: link ? link.href : undefined,
		url: location.href,
		title: document.title,
	};
}.toString();

/**
 * The CDP socket URL for Steel's browser: STEEL_API_URL with its host resolved
 * to an IP address, because Chrome refuses any other Host header (see the top
 * of this file). The address is looked up again after a minute, or after a
 * failure, so a recreated container is followed.
 * @param api - Steel API base.
 * @returns an async function giving `ws://<ip>:<port>/`.
 */
export function cdpEndpoint(api, resolve = lookup) {
	const base = new URL(api);
	const host = base.hostname.replace(/^\[|\]$/g, '');
	let cached = null;
	const endpoint = async () => {
		if (isIP(host) || host === 'localhost') return `${toWs(base.origin)}/`;
		if (cached === null || Date.now() - cached.at > 60_000) {
			const { address, family } = await resolve(host);
			cached = { at: Date.now(), address, family };
		}
		const u = new URL(base.origin);
		u.hostname = cached.family === 6 ? `[${cached.address}]` : cached.address;
		return `${toWs(u.origin)}/`;
	};
	/** Called after a socket to the cached address failed: the next call resolves again. */
	endpoint.forget = () => { cached = null; };
	return endpoint;
}

/**
 * A minimal CDP client over one WebSocket (Node's global WebSocket).
 * @param url - the browser's CDP socket.
 * @returns { send, onEvent, onClose, close }.
 */
export function openCdp(url) {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url);
		let seq = 0;
		const waiting = new Map();
		const listeners = new Set();
		const closers = new Set();
		const timer = setTimeout(() => {
			reject(new Error('Steel CDP did not answer.'));
			try { ws.close(); } catch { /* noop */ }
		}, CDP_TIMEOUT_MS);
		ws.addEventListener('error', () => {
			clearTimeout(timer);
			reject(new Error('Could not reach Steel CDP.'));
		});
		ws.addEventListener('close', () => {
			for (const w of waiting.values()) w.reject(new Error('Steel CDP closed.'));
			waiting.clear();
			for (const fn of closers) { try { fn(); } catch { /* noop */ } }
			closers.clear();
		});
		ws.addEventListener('message', (event) => {
			let msg;
			try { msg = JSON.parse(String(event.data)); } catch { return; }
			if (!msg) return;
			if (msg.id === undefined) {
				for (const fn of listeners) { try { fn(msg); } catch { /* noop */ } }
				return;
			}
			const w = waiting.get(msg.id);
			if (!w) return;
			waiting.delete(msg.id);
			if (msg.error) w.reject(new Error(msg.error.message ?? 'CDP error'));
			else w.resolve(msg.result);
		});
		ws.addEventListener('open', () => {
			clearTimeout(timer);
			resolve({
				send(method, params = {}, sessionId) {
					if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Steel CDP closed.'));
					const id = ++seq;
					return new Promise((res, rej) => {
						const t = setTimeout(() => {
							waiting.delete(id);
							rej(new Error(`CDP ${method} timed out.`));
						}, CDP_TIMEOUT_MS);
						waiting.set(id, {
							resolve: (v) => { clearTimeout(t); res(v); },
							reject: (e) => { clearTimeout(t); rej(e); },
						});
						ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
					});
				},
				onEvent(fn) { listeners.add(fn); },
				onClose(fn) { closers.add(fn); },
				close() { try { ws.close(); } catch { /* noop */ } },
			});
		});
	});
}

/**
 * One page's screencast, shared by every viewer: a CDP session on the page
 * (Target.attachToTarget, flatten) running Page.startScreencast, which also
 * carries the page's input.
 * @param connect - async () => CDP client on Steel's browser.
 * @param pageId - the page (CDP target id).
 * @param onDead - called once the screencast is gone for good.
 */
/**
 * Observation uses Steel's read-only cast channel and never acquires browser control.
 * A watcher's `closed(reason, final)`: `final` only when the page itself closed.
 * Any other end (Steel restarted, the socket failed or timed out) is not final,
 * so a viewer reconnects. `onDead(reason, opened)` says whether the socket had opened.
 */
export function createObserverCast(endpoint, pageId, onDead, cssWidth=0) {
	const watchers=new Set();let ws,last=null,pending=null,idleTimer,timer,flushTimer,lastSentAt=0,opened=false;let scale=1;const cast={dead:false};
	const die=(reason,final=false)=>{if(cast.dead)return;cast.dead=true;clearTimeout(idleTimer);clearTimeout(timer);clearTimeout(flushTimer);last=pending=null;try{ws?.close();}catch{}for(const watcher of watchers){try{watcher.closed(reason,final);}catch{}}watchers.clear();onDead(reason,opened);};
	const idle=()=>{clearTimeout(idleTimer);if(!watchers.size){idleTimer=setTimeout(()=>die('idle'),CAST_IDLE_MS);idleTimer.unref?.();}};
	const flush=()=>{flushTimer=null;if(!pending)return;const frame=pending;pending=null;lastSentAt=Date.now();for(const watcher of watchers)watcher.frame(frame);};
	Promise.resolve().then(endpoint).then(url=>{
		if(cast.dead)return;ws=new WebSocket(url);timer=setTimeout(()=>die('Observer connection timed out'),CDP_TIMEOUT_MS);timer.unref?.();
		ws.addEventListener('open',()=>{opened=true;clearTimeout(timer);});
		// A throw in a WebSocket listener is an uncaught exception that ends the
		// whole gate process: every message is checked, and handled under try.
		ws.addEventListener('message',event=>{try{let value;try{value=JSON.parse(String(event.data));}catch{return;}
			if(!value||typeof value!=='object'||cast.dead)return;
			if(typeof value.data==='string'&&value.data.length<12*1024*1024){const size=jpegSize(value.data);if(size&&size.width>0&&cssWidth>0)scale=cssWidth/size.width;last={data:value.data,url:String(value.url??''),title:String(value.title??'')};pending=last;const wait=FRAME_MIN_MS-(Date.now()-lastSentAt);if(wait<=0)flush();else flushTimer??=setTimeout(flush,wait);}
			else if(['targetClosed','tabClosed'].includes(value.type))die('page closed',true);
		}catch(error){die(`Observer stream failed: ${messageOf(error)}`);}});
		ws.addEventListener('close',()=>die('screencast ended'));ws.addEventListener('error',()=>die('Observer connection failed'));
	}).catch(error=>die(messageOf(error)));
	cast.watch=watcher=>{if(cast.dead){watcher.closed('screencast ended');return()=>{};}watchers.add(watcher);clearTimeout(idleTimer);if(last)watcher.frame(last);return()=>{watchers.delete(watcher);idle();};};
	cast.scale=()=>scale;cast.dispose=()=>die('unloaded');idle();return cast;
}

/** Input-only CDP connection. Viewing stays on the separate observer channel. */
export function createCast(connect, pageId, onDead, getScale = () => 1) {
	let client, session, idleTimer;
	const cast = {dead:false};
	const die = () => {
		if(cast.dead)return;
		cast.dead=true;clearTimeout(idleTimer);client?.close();onDead();
	};
	const idle = () => {clearTimeout(idleTimer);idleTimer=setTimeout(die,CAST_IDLE_MS);idleTimer.unref?.();};
	const ready = (async()=>{
		const connection=await connect();
		if(cast.dead){connection.close();throw new Error('Browser control ended.');}
		client=connection;client.onClose(die);
		client.onEvent(message=>{
			if((message.method==='Target.targetDestroyed'&&message.params?.targetId===pageId)
				||(message.method==='Target.detachedFromTarget'&&message.params?.sessionId===session))die();
		});
		const attached=await client.send('Target.attachToTarget',{targetId:pageId,flatten:true});
		session=attached?.sessionId;
		if(!session)throw new Error('Steel did not attach to the page.');
	})();
	ready.catch(die);idle();
	cast.send=async message=>{
		try{await ready;}catch(error){throw new HttpError(409,`Browser control ended: ${messageOf(error)}`);}
		if(cast.dead)throw new HttpError(409,'Browser control ended.');
		const e = message.event;
		if (message.type === 'mouseEvent') {
			await client.send('Input.dispatchMouseEvent', {
				type: e.type,
				x: e.x * getScale(),
				y: e.y * getScale(),
				button: e.button,
				buttons: ({ left: 1, right: 2, middle: 4 })[e.button] ?? 0,
				clickCount: e.clickCount || 1,
				modifiers: e.modifiers || 0,
				deltaX: e.deltaX,
				deltaY: e.deltaY,
			}, session);
		} else if (message.type === 'keyEvent') {
			await client.send('Input.dispatchKeyEvent', {
				type: e.type,
				text: e.text,
				unmodifiedText: e.text ? e.text.toLowerCase() : undefined,
				code: e.code,
				key: e.key,
				windowsVirtualKeyCode: e.keyCode,
				nativeVirtualKeyCode: e.keyCode,
				modifiers: e.modifiers || 0,
			}, session);
		} else if (message.type === 'insertText') {
			await client.send('Input.insertText', { text: e.text }, session);
		} else if (e.action === 'refresh') {
			await client.send('Page.reload', {}, session);
		} else if (e.action === 'back' || e.action === 'forward') {
			const history = await client.send('Page.getNavigationHistory', {}, session);
			const entry = history?.entries?.[history.currentIndex + (e.action === 'back' ? -1 : 1)];
			if (entry) await client.send('Page.navigateToHistoryEntry', { entryId: entry.id }, session);
		} else if (e.url) {
			await client.send('Page.navigate', { url: e.url }, session);
		}
		idle();
	};
	cast.dispose=die;
	return cast;
}

/**
 * Width and height of a base64 JPEG, read from its SOF marker.
 * @param base64 - the image.
 * @returns { width, height } or null.
 */
export function jpegSize(base64) {
	let buf;
	try { buf = Buffer.from(base64.slice(0, 64_000), 'base64'); } catch { return null; }
	if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
	let i = 2;
	while (i + 9 < buf.length) {
		if (buf[i] !== 0xff) { i++; continue; }
		const marker = buf[i + 1];
		if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { i++; continue; }
		const len = buf.readUInt16BE(i + 2);
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
			return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
		}
		i += 2 + len;
	}
	return null;
}

/**
 * Keep the fields of one input event that the screencast replays, typed.
 * @param message - the browser's message.
 * @returns the clean message (without pageId) or null.
 */
export function validInput(message) {
	if (!message || typeof message !== 'object' || !INPUT_TYPES.has(message.type)) return null;
	const e = message.event && typeof message.event === 'object' ? message.event : null;
	if (e === null) return null;
	const n = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
	const s = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : undefined);
	if (message.type === 'insertText') {
		// Pasted text, inserted as text (CDP Input.insertText): a newline is not
		// an Enter key, so pasting never submits a form or a chat line by line.
		if (typeof e.text !== 'string' || e.text === '' || e.text.length > INSERT_TEXT_MAX) return null;
		return { type: 'insertText', event: { text: e.text } };
	}
	if (message.type === 'mouseEvent') {
		if (!['mousePressed', 'mouseReleased', 'mouseWheel', 'mouseMoved'].includes(e.type)) return null;
		const button = ['none', 'left', 'middle', 'right'].includes(e.button) ? e.button : 'none';
		return { type: 'mouseEvent', event: { type: e.type, x: n(e.x), y: n(e.y), button, modifiers: n(e.modifiers), clickCount: n(e.clickCount, 1), deltaX: n(e.deltaX), deltaY: n(e.deltaY) } };
	}
	if (message.type === 'keyEvent') {
		if (!['keyDown', 'keyUp', 'char'].includes(e.type)) return null;
		return { type: 'keyEvent', event: { type: e.type, text: s(e.text, 16), code: s(e.code) ?? '', key: s(e.key) ?? '', keyCode: n(e.keyCode), modifiers: n(e.modifiers) } };
	}
	if (e.action !== undefined) {
		return ['back', 'forward', 'refresh'].includes(e.action) ? { type: 'navigation', event: { action: e.action } } : null;
	}
	const url = normalizeUrl(e.url);
	return url === null ? null : { type: 'navigation', event: { url } };
}

/**
 * An http(s) URL the person typed, with https:// added to a bare host.
 * @param value - typed text.
 * @returns the URL or null.
 */
export function normalizeUrl(value) {
	if (typeof value !== 'string') return null;
	let text = value.trim();
	if (text === '' || text.length > 4000) return null;
	if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
	try {
		const u = new URL(text);
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
		if (u.username || u.password) return null;
		return u.href;
	} catch {
		return null;
	}
}

export function normalizeBase(value) {
	const text = String(value ?? '').trim().replace(/\/+$/, '');
	if (!/^https?:\/\/[^/]+/i.test(text)) return null;
	return text;
}

function toWs(base) {
	return base.replace(/^http/i, 'ws');
}

async function readJson(request) {
	try {
		const body = await request.json();
		return body && typeof body === 'object' ? body : undefined;
	} catch {
		return undefined;
	}
}

function json(body, status = 200) {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
