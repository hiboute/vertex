/**
 * The Nod page, the half a person's dsh runs: a narrow window on Nod's API
 * (n8n-io/nod, self-hosted) for the page in client.js.
 *
 *   GET  /api/nod/enabled   { enabled, site }   site: Nod's own address, for a link
 *   GET  /api/nod/state     the conversation, what waits on you, tasks, schedules
 *   POST /api/nod/send      { text, replyToMessageId?, choiceIds?, cardChoice? }  a message to Nod
 *                           (choiceIds answers a question's choices, cardChoice picks from a card)
 *   POST /api/nod/answer    { messageId, approvalId, approved, label }  an approval
 *   POST /api/nod/stop      stop what Nod is doing
 *   GET  /api/nod/screen    the last picture of Nod's browser (PNG)
 *   GET  /api/nod/file?id=  a picture or file Nod made or was sent (cards, attachments)
 *
 * Who gets it: admins only. The gate hands NOD_URL, NOD_PUBLIC_HOST and
 * NOD_AUTH_TOKEN to an admin's dsh alone (plugin.json); in any other dsh
 * `enabled` is false and nothing else is registered; in a dsh of one's own
 * (no HARNESS_USER) it also names the missing variables (`setup`), and the
 * page asks for them. Nod serves one person,
 * so every admin sees the same Nod.
 *
 * Nod checks the Host of each request against its public address and refuses
 * any Origin but its own: requests go to NOD_URL (an address only the server reaches) with Host set
 * to NOD_PUBLIC_HOST and no Origin, and the token as a Bearer. The browser
 * never sees the token.
 */

import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';

/** Cordis services the Host half needs (ctx.connection.fetch). */
export const inject = ['connection'];

const MAX_TEXT = 20_000;
const MAX_REPLY = 8 * 1024 * 1024;
const MESSAGES = 60;
const MAX_PRESENTATION = 48 * 1024;
const TIMEOUT_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const messageOf = (error) => (error instanceof Error ? error.message : String(error));
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function enabled(env = process.env) {
	return Boolean(env.NOD_URL && env.NOD_AUTH_TOKEN);
}

/** The variables a person sets to use the page. */
export const SETUP_VARS = ['NOD_URL', 'NOD_AUTH_TOKEN', 'NOD_PUBLIC_HOST'];

/**
 * What the Client half shows while Nod is not configured: nothing inside
 * Vertex (HARNESS_USER is set, and the gate decides who gets the page), the
 * missing variables in a dsh of one's own.
 */
export function setupOf(env = process.env) {
	if (env.HARNESS_USER) return {};
	const setup = SETUP_VARS.filter((name) => !env[name]);
	return setup.length ? { setup } : {};
}

/**
 * Nod's API: `call(method, path, body?)` resolves `{ status, type, body }` (a
 * Buffer). `request` is node's http/https request, swapped in tests.
 */
export function createNod(env = process.env, request = null) {
	const base = new URL(String(env.NOD_URL ?? '').replace(/\/+$/, '') || 'http://invalid');
	const host = String(env.NOD_PUBLIC_HOST ?? '').trim() || base.host;
	const send = request ?? (base.protocol === 'https:' ? https.request : http.request);
	const call = (method, path, body) => new Promise((resolve, reject) => {
		const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
		const headers = { host, authorization: `Bearer ${env.NOD_AUTH_TOKEN ?? ''}`, accept: 'application/json' };
		if (payload) Object.assign(headers, { 'content-type': 'application/json', 'content-length': String(payload.length) });
		const req = send({
			protocol: base.protocol, hostname: base.hostname, port: base.port || undefined,
			method, path: `${base.pathname.replace(/\/+$/, '')}${path}`, headers, agent: false, timeout: TIMEOUT_MS,
		}, (res) => {
			const chunks = [];
			let size = 0;
			res.on('data', (chunk) => { size += chunk.length; if (size > MAX_REPLY) { req.destroy(fail('Nod sent too much.', 502)); return; } chunks.push(chunk); });
			res.on('end', () => resolve({ status: res.statusCode ?? 502, type: String(res.headers['content-type'] ?? ''), disposition: String(res.headers['content-disposition'] ?? ''), body: Buffer.concat(chunks) }));
			res.on('error', reject);
		});
		req.on('timeout', () => req.destroy(fail('Nod did not answer in time.', 504)));
		req.on('error', (error) => reject(error.status ? error : fail(`Nod cannot be reached (${error.code ?? error.message}).`, 502)));
		req.end(payload ?? undefined);
	});
	const data = async (method, path, body) => {
		const answer = await call(method, path, body);
		let value = null;
		try { value = answer.body.length ? JSON.parse(answer.body.toString('utf8')) : null; } catch { value = null; }
		if (answer.status === 401) throw fail('Nod refused the harness token (NOD_AUTH_TOKEN).', 502);
		if (answer.status >= 400) throw fail(value?.error ?? `Nod answered ${answer.status}.`, answer.status >= 500 ? 502 : answer.status);
		return value;
	};
	return { call, data };
}

/** A card Nod drew for a message (Nod's own schema, at most 24 KB there), passed as is. */
export function presentationOf(value) {
	if (!value || typeof value !== 'object' || typeof value.type !== 'string') return null;
	try { return JSON.stringify(value).length <= MAX_PRESENTATION ? value : { type: 'too-large', title: String(value.title ?? '').slice(0, 120), version: 1, sources: [] }; } catch { return null; }
}

/** The choices of a question Nod asked, while it still waits for an answer. */
export function choicesOf(m) {
	const options = Array.isArray(m?.answerChoices?.options) ? m.answerChoices.options : [];
	if (!options.length) return null;
	const status = m.interaction?.status;
	return {
		multiple: Boolean(m.answerChoices.multiple),
		open: !status || status === 'open',
		selected: Array.isArray(m.interaction?.selectedOptionIds) ? m.interaction.selectedOptionIds : [],
		options: options.slice(0, 6).map((o) => ({ id: o.id, label: String(o.label ?? ''), description: o.description ? String(o.description) : null })),
	};
}

/** One message as the page shows it: what it says, an approval, and its time. */
export function messageView(m) {
	const approval = m?.approval && typeof m.approval === 'object' ? {
		id: m.approval.id,
		state: m.approval.state,
		title: m.approval.title,
		app: m.approval.app || null,
		fields: Array.isArray(m.approval.fields) ? m.approval.fields.slice(0, 12) : [],
		body: typeof m.approval.body === 'string' ? m.approval.body.slice(0, 4000) : null,
		decline: m.approval.decline || null,
		question: m.approval.cardQuestion || null,
	} : null;
	return {
		id: m.id,
		role: m.role,
		// A user's message can carry a shorter text for display (a card choice, a masked code).
		text: m.role === 'user' && typeof m.displayText === 'string' && m.displayText ? m.displayText : typeof m.text === 'string' ? m.text : '',
		createdAt: m.createdAt,
		approval,
		work: m.work ? { kind: m.work.kind, title: m.work.title } : null,
		attachments: Array.isArray(m.attachments) ? m.attachments.length : 0,
		suggestions: Array.isArray(m.suggestions?.tasks) ? m.suggestions.tasks.slice(0, 6).map((t) => t.title) : [],
		presentation: presentationOf(m.presentation),
		choices: choicesOf(m),
		files: Array.isArray(m.attachments) ? m.attachments.slice(0, 8).filter((a) => UUID.test(String(a?.id ?? ''))).map((a) => ({ id: a.id, name: String(a.name ?? 'file').slice(0, 200), type: String(a.mimeType ?? '') })) : [],
		cardChoice: Boolean(m.cardChoice),
		replyTo: typeof m.replyToMessageId === 'string' ? m.replyToMessageId : null,
	};
}

/** What the page needs, from Nod's /api/state, /api/schedules and /api/tasks. */
export function summarize(state, schedules, tasks) {
	const all = Array.isArray(state?.messages) ? state.messages : [];
	// The last MESSAGES, plus any older approval still pending, so it can be answered here.
	const older = all.slice(0, Math.max(0, all.length - MESSAGES)).filter((m) => m?.approval?.state === 'pending');
	const messages = [...older, ...all.slice(-MESSAGES)].map(messageView);
	const turns = Array.isArray(state?.turns) ? state.turns : [];
	const working = turns.some((t) => t.status === 'running' || t.status === 'queued');
	const activity = (Array.isArray(state?.activity) ? state.activity : []).slice(0, 5).map((a) => ({ title: a.title ?? null, step: a.step ?? null, site: a.site ?? null, doing: a.doing, since: a.since }));
	const waiting = messages.filter((m) => m.approval?.state === 'pending');
	const openTasks = (Array.isArray(tasks) ? tasks : []).filter((t) => !t.closedAt).slice(0, 20).map((t) => ({ id: t.id, title: t.title, status: t.status, now: t.now || null, question: t.question || null, nextCheck: t.nextCheck || null }));
	const scheduled = (Array.isArray(schedules) ? schedules : []).slice(0, 30).map((s) => ({
		id: s.id, title: s.title, kind: s.kind, cron: s.cron, timeZone: s.timeZone, enabled: s.enabled !== false,
		nextRun: s.nextRun, lastRun: s.lastRun ? { status: s.lastRun.status ?? null, at: s.lastRun.scheduledFor ?? s.lastRun.createdAt ?? null } : null,
		running: Boolean(s.activeRun),
	}));
	const config = state?.configuration ?? {};
	return {
		threadId: state?.threadId ?? null,
		ready: config.llmReady !== false,
		model: config.model ?? null,
		working,
		activity,
		waiting: waiting.length,
		messages,
		tasks: openTasks,
		schedules: scheduled,
	};
}

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 */
export function apply(ctx, config = {}) {
	const env = config.env ?? process.env;
	const on = enabled(env);
	const host = String(env.NOD_PUBLIC_HOST ?? '').trim();
	const site = on && /^[a-z0-9.-]+$/i.test(host) ? `https://${host}/` : null;
	ctx.connection.fetch.register({ path: '/api/nod/enabled', methods: ['GET'], requestBody: 'buffered', fetch: async () => json({ enabled: on, site, ...(on ? {} : setupOf(env)) }) });
	if (!on) return;
	const nod = createNod(env, config.request ?? null);
	const route = (path, methods, handler) => ctx.connection.fetch.register({
		path, methods, requestBody: 'buffered',
		fetch: async (request) => {
			try { return await handler(request); } catch (error) { return json({ error: messageOf(error) }, error.status && error.status < 600 ? error.status : 502); }
		},
	});
	const bodyOf = async (request) => {
		try { const value = await request.json(); if (value && typeof value === 'object') return value; } catch { /* below */ }
		throw fail('Send JSON.');
	};
	const threadOf = async () => {
		const state = await nod.data('GET', '/api/state');
		if (!state?.threadId) throw fail('Nod has no conversation open.', 502);
		return state.threadId;
	};

	route('/api/nod/state', ['GET'], async () => {
		const [state, schedules, tasks] = await Promise.all([
			nod.data('GET', '/api/state'),
			nod.data('GET', '/api/schedules').catch(() => []),
			nod.data('GET', '/api/tasks').catch(() => []),
		]);
		return json(summarize(state, schedules, tasks));
	});

	route('/api/nod/send', ['POST'], async (request) => {
		const body = await bodyOf(request);
		const text = typeof body.text === 'string' ? body.text.trim() : '';
		if (!text) throw fail('Write something for Nod.');
		if (text.length > MAX_TEXT) throw fail(`At most ${MAX_TEXT} characters.`);
		const reply = typeof body.replyToMessageId === 'string' && UUID.test(body.replyToMessageId) ? body.replyToMessageId : undefined;
		const choiceIds = Array.isArray(body.choiceIds) ? body.choiceIds : null;
		if (choiceIds && (!reply || !choiceIds.length || choiceIds.length > 6 || !choiceIds.every((id) => typeof id === 'string' && UUID.test(id)))) throw fail('Which choice?');
		const sent = await nod.data('POST', '/api/messages', {
			threadId: await threadOf(), clientMessageId: randomUUID(), text, attachmentIds: [],
			...(reply ? { replyToMessageId: reply } : {}),
			...(choiceIds ? { questionAnswer: { choiceIds } } : reply && body.cardChoice === true ? { cardChoice: true } : {}),
		});
		return json({ ok: true, messageId: sent?.messageId ?? null });
	});

	route('/api/nod/answer', ['POST'], async (request) => {
		const body = await bodyOf(request);
		if (!UUID.test(String(body.messageId ?? '')) || typeof body.approvalId !== 'string' || !body.approvalId || body.approvalId.length > 200) throw fail('Which approval?');
		if (typeof body.approved !== 'boolean') throw fail('Approve or decline?');
		const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : (body.approved ? 'Approve' : 'Decline');
		await nod.data('POST', '/api/messages', {
			threadId: await threadOf(), clientMessageId: randomUUID(), text: label, attachmentIds: [],
			replyToMessageId: body.messageId, approvalAnswer: { approvalId: body.approvalId, approved: body.approved },
		});
		return json({ ok: true });
	});

	route('/api/nod/stop', ['POST'], async () => {
		await nod.data('POST', '/api/thread/stop', {});
		return json({ ok: true });
	});

	route('/api/nod/file', ['GET'], async (request) => {
		const id = new URL(request.url, 'http://dsh.local').searchParams.get('id') ?? '';
		if (!UUID.test(id)) throw fail('Which file?');
		const answer = await nod.call('GET', `/api/artifacts/${id}`);
		const named = /filename\*=UTF-8''([^;]+)/i.exec(answer.disposition ?? '');
		if (answer.status === 401) throw fail('Nod refused the harness token (NOD_AUTH_TOKEN).', 502);
		if (answer.status !== 200) return json({ error: answer.status === 404 ? 'File not found.' : `Nod answered ${answer.status}.` }, answer.status === 404 ? 404 : 502);
		const type = answer.type.split(';')[0].trim().toLowerCase();
		// Pictures show in place (no SVG, which can carry script); anything else downloads.
		const inline = /^image\/(png|jpeg|webp|gif|avif)$/.test(type);
		return new Response(answer.body, { status: 200, headers: {
			'content-type': inline ? type : 'application/octet-stream',
			'content-disposition': `${inline ? 'inline' : 'attachment'}${named ? `; filename*=UTF-8''${named[1].replace(/[^A-Za-z0-9%._~!$&'()*+,=:@-]/g, '')}` : ''}`,
			'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox",
		} });
	});

	route('/api/nod/screen', ['GET'], async () => {
		const answer = await nod.call('GET', '/api/browser/screen');
		if (answer.status === 200 && answer.type.startsWith('image/')) return new Response(answer.body, { status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } });
		if (answer.status === 401) throw fail('Nod refused the harness token (NOD_AUTH_TOKEN).', 502);
		let error = null;
		try { error = JSON.parse(answer.body.toString('utf8'))?.error ?? null; } catch { /* no reason given */ }
		return json({ error: error ?? 'No picture of the browser yet.' }, answer.status >= 400 && answer.status < 500 ? answer.status : 502);
	});
}
