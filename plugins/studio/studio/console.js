/**
 * The Spark Console client of the Studio: the studio state, studio_start and
 * studio_stop, and the console's reverse proxy to ComfyUI (`/api/comfy/*`).
 *
 * Route: STUDIO_CONSOLE_URL, or SPARK_CONSOLE_URL when unset. Token:
 * STUDIO_CONSOLE_TOKEN, or SPARK_CONSOLE_TOKEN (the Sparks' SWITCH_TOKEN). An
 * Access service token (SPARK_CONSOLE_ACCESS_ID/_SECRET) is sent when set.
 * The token never reaches the browser: only the Host half calls the console.
 */

/** The console route the Studio uses, or '' when the Studio is off here. */
export function consoleUrl(env = process.env) {
	return env.STUDIO_CONSOLE_URL || env.SPARK_CONSOLE_URL || '';
}

/**
 * @param options.base - console root URL.
 * @param options.token - console control token.
 * @param options.fetchImpl - fetch, replaced in tests.
 */
export function createStudioConsole({
	base = consoleUrl(),
	token = process.env.STUDIO_CONSOLE_TOKEN || process.env.SPARK_CONSOLE_TOKEN || '',
	accessId = process.env.SPARK_CONSOLE_ACCESS_ID ?? '',
	accessSecret = process.env.SPARK_CONSOLE_ACCESS_SECRET ?? '',
	fetchImpl = globalThis.fetch,
} = {}) {
	const root = base.replace(/\/+$/, '');
	const headers = (extra = {}) => {
		const h = { accept: 'application/json', 'user-agent': 'vertex-harness-studio/1', ...extra };
		if (token) h.authorization = `Bearer ${token}`;
		if (accessId && accessSecret) {
			h['cf-access-client-id'] = accessId;
			h['cf-access-client-secret'] = accessSecret;
		}
		return h;
	};
	const parse = async (response, path) => {
		const text = await response.text();
		try {
			return text === '' ? {} : JSON.parse(text);
		} catch {
			const hint = /cloudflareaccess|<html/i.test(text) ? ': Cloudflare Access did not let the harness through' : '';
			throw new ConsoleError(`The Spark Console answered ${response.status} on ${path}${hint}.`, response.status);
		}
	};
	const call = async (path, { method = 'GET', body, json, contentType, timeoutMs = 30_000, signal } = {}) => {
		const type = json !== undefined ? 'application/json' : contentType;
		const init = { method, headers: headers(type ? { 'content-type': type } : {}), redirect: 'manual' };
		// Bodies are strings or Buffers, so fetch sends a Content-Length (the console proxy needs one).
		if (json !== undefined) init.body = JSON.stringify(json);
		else if (body !== undefined) init.body = body;
		init.signal = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
		return fetchImpl(`${root}${path}`, init);
	};
	const jsonCall = async (path, options) => {
		const response = await call(path, options);
		const data = await parse(response, path);
		if (!response.ok) throw new ConsoleError(data?.error ?? `The Spark Console answered ${response.status} on ${path}.`, response.status, data);
		return data;
	};
	return {
		canAct: token !== '',
		/** GET /api/studio */
		state: (signal) => jsonCall('/api/studio', { signal, timeoutMs: 15_000 }),
		/**
		 * POST /api/control studio_start / studio_stop: { status, data }. A 409
		 * carries { error, reason } (a model change or a night eval campaign in
		 * the way, "try again in about N min"): passed on as it is.
		 */
		async control(action, extra = {}, signal) {
			const response = await call('/api/control', { method: 'POST', json: { action, ...extra }, timeoutMs: 60_000, signal });
			return { status: response.status, data: await parse(response, '/api/control') };
		},
		/** A prompt helper's chat completion through the console (/api/llm/<id>/, prompters.py). */
		llm: (id, body, timeoutMs = 85_000) => jsonCall(`/api/llm/${encodeURIComponent(id)}/v1/chat/completions`, { method: 'POST', json: body, timeoutMs }),
		/** JSON call to ComfyUI through the console proxy. */
		comfy: (path, options = {}) => jsonCall(`/api/comfy${path}`, options),
		/** Binary GET through the console proxy (ComfyUI /view): the raw Response. */
		async comfyRaw(path, signal) {
			const response = await call(`/api/comfy${path}`, { signal, timeoutMs: 10 * 60_000 });
			if (!response.ok) {
				const data = await parse(response, `/api/comfy${path}`).catch(() => ({}));
				throw new ConsoleError(data?.error ?? `ComfyUI answered ${response.status} on ${path}.`, response.status, data);
			}
			return response;
		},
		/**
		 * POST /upload/image through the console proxy. The multipart body is
		 * built in memory: the console proxy wants a Content-Length (50 MB max).
		 */
		async uploadImage(bytes, name, mediaType, signal, worker = '') {
			const boundary = `----vertex-studio-${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
			const field = (key, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`;
			const body = Buffer.concat([
				Buffer.from(field('type', 'input') + field('subfolder', 'studio') + field('overwrite', 'true')),
				Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${name.replace(/["\r\n]/g, '')}"\r\nContent-Type: ${mediaType}\r\n\r\n`),
				Buffer.from(bytes),
				Buffer.from(`\r\n--${boundary}--\r\n`),
			]);
			return jsonCall(`/api/comfy${worker}/upload/image`, { method: 'POST', body, contentType: `multipart/form-data; boundary=${boundary}`, signal, timeoutMs: 120_000 });
		},
	};
}

export class ConsoleError extends Error {
	constructor(message, status = 0, data = null) {
		super(message);
		this.status = status;
		this.data = data;
	}
}
