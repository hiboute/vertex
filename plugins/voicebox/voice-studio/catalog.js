/**
 * The voice catalog on the Voice page: search a voice (by words or by its exact ID),
 * hear the catalog's own preview, and create it in Voicebox through the Voicebox MCP's
 * creation queue (its /api/* routes). The harness holds no catalog key:
 * the MCP does, and it runs every creation one at a time, the MCP tools' and these alike.
 *
 *   GET  /api/voice-studio/catalog/search?q=&limit=   voices: { voice_id, name, labels, languages, preview }
 *   GET  /api/voice-studio/catalog/preview?id=        the catalog's preview clip (audio)
 *   POST /api/voice-studio/catalog/clone              { voice_id, name, language, reference_text, license, license_reference, confirm }
 *   GET  /api/voice-studio/catalog/jobs               the creation queue (latest 20)
 *   POST /api/voice-studio/catalog/cancel             { job }: a job still waiting
 *
 * VOICEBOX_MCP_URL (the MCP's address) and VOICEBOX_MCP_KEY (the harness's
 * static MCP key) reach admins' dsh only (plugin.json env); without both, no catalog.
 */

export const LICENSES = ['unknown', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'explicit-permission', 'other'];
const VOICE_ID = /^[A-Za-z0-9]{20}$/;
const JOB_ID = /^[A-Za-z0-9_-]{8,40}$/;
const LANGUAGE = /^[a-z]{2}$/;
const TIMEOUT_MS = 30_000;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function catalogEnabled(env = process.env) {
	return Boolean(env.VOICEBOX_MCP_URL && env.VOICEBOX_MCP_KEY);
}

/** The MCP's harness routes: the key on every call, no redirect followed, its errors passed on. */
export function createCatalog(env = process.env, fetchImpl = fetch) {
	const base = String(env.VOICEBOX_MCP_URL ?? '').replace(/\/+$/, '');
	const headers = { authorization: `Bearer ${env.VOICEBOX_MCP_KEY ?? ''}` };
	const call = async (path, init = {}) => {
		let response;
		try {
			response = await fetchImpl(`${base}${path}`, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...headers, ...(init.headers ?? {}) } });
		} catch {
			throw fail('The Voicebox MCP is not answering.', 502);
		}
		if (response.status === 401) throw fail('The Voicebox MCP refused the harness key (VOICEBOX_MCP_KEY).', 502);
		return response;
	};
	const data = async (path, init) => {
		const response = await call(path, init);
		const value = await response.json().catch(() => null);
		if (!response.ok) throw fail(typeof value?.error === 'string' ? value.error : `The Voicebox MCP answered ${response.status}.`, response.status >= 500 ? 502 : response.status);
		return value;
	};
	return {
		call,
		search: (q, limit = 10) => data(`/api/catalog/search?${new URLSearchParams({ q, limit: String(limit) })}`),
		jobs: () => data('/api/clone/jobs'),
		clone: (body) => data('/api/clone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
		cancel: (job) => data(`/api/clone/jobs/${job}/cancel`, { method: 'POST' }),
	};
}

/** What the page may send to create a voice; the MCP checks it again. */
export function cloneInput(body) {
	if (!body || typeof body !== 'object') throw fail('Send JSON.');
	if (body.confirm !== true) throw fail('Confirm spending catalog credits first.');
	if (typeof body.voice_id !== 'string' || !VOICE_ID.test(body.voice_id)) throw fail('Choose a catalog voice.');
	const name = typeof body.name === 'string' ? body.name.trim() : '';
	if (!name || name.length > 80) throw fail('Give the new voice a name (80 characters at most).');
	if (typeof body.language !== 'string' || !LANGUAGE.test(body.language)) throw fail('Choose a language.');
	const text = typeof body.reference_text === 'string' ? body.reference_text.trim() : '';
	if (text.length < 40 || text.length > 500) throw fail('The reference text must be 40 to 500 characters (10 to 20 seconds of speech).');
	if (!LICENSES.includes(body.license)) throw fail('Choose a license, or Unknown.');
	const reference = typeof body.license_reference === 'string' ? body.license_reference.trim() : '';
	if (body.license !== 'unknown' && !reference) throw fail('Give a link or a reference for this license, or choose Unknown.');
	if (reference.length > 250) throw fail('The license reference is longer than 250 characters.');
	const out = { voice_id: body.voice_id, name, language: body.language, reference_text: text, license: body.license, license_reference: reference || null, confirm: true };
	if (typeof body.catalog_name === 'string' && body.catalog_name.trim()) out.catalog_name = body.catalog_name.trim().slice(0, 100);
	return out;
}

/**
 * Register the routes.
 * @param route - (path, methods, handler) from index.js: errors become { error } answers.
 */
export function registerCatalog({ route, json, catalog }) {
	const P = '/api/voice-studio/catalog';
	route(`${P}/search`, ['GET'], async (_r, q) => {
		const query = String(q.get('q') ?? '').trim();
		if (!query) throw fail('Type a voice name, words or a voice ID.');
		if (query.length > 100) throw fail('The search is longer than 100 characters.');
		const limit = Math.min(20, Math.max(1, Number.parseInt(q.get('limit') ?? '10', 10) || 10));
		return json(await catalog.search(query, limit));
	});
	route(`${P}/preview`, ['GET'], async (_r, q) => {
		const id = String(q.get('id') ?? '');
		if (!VOICE_ID.test(id)) throw fail('A catalog voice ID is required.');
		const upstream = await catalog.call(`/api/catalog/preview?${new URLSearchParams({ id })}`);
		if (!upstream.ok) {
			const value = await upstream.json().catch(() => null);
			throw fail(value?.error ?? `The Voicebox MCP answered ${upstream.status}.`, upstream.status >= 500 ? 502 : upstream.status);
		}
		const type = upstream.headers.get('content-type') ?? 'audio/mpeg';
		if (!/^audio\//.test(type)) throw fail('The preview is not audio.', 502);
		return new Response(upstream.body, { status: 200, headers: { 'content-type': type, 'cache-control': 'private, max-age=3600' } });
	});
	route(`${P}/clone`, ['POST'], async (request) => {
		let body;
		try { body = await request.json(); } catch { throw fail('Send JSON.'); }
		return json(await catalog.clone(cloneInput(body)), 202);
	});
	route(`${P}/jobs`, ['GET'], async () => json(await catalog.jobs()));
	route(`${P}/cancel`, ['POST'], async (request) => {
		let body;
		try { body = await request.json(); } catch { throw fail('Send JSON.'); }
		if (typeof body?.job !== 'string' || !JOB_ID.test(body.job)) throw fail('A job id is required.');
		return json(await catalog.cancel(body.job));
	});
}
