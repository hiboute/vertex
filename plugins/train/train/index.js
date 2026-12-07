/**
 * train: Host half of the Train page (fine-tuning on the DGX Sparks with
 * Unsloth Studio, through the Spark Console's train.py).
 *
 * Routes, behind dsh's own authentication (the person's browser, the Mac app
 * and the iOS app all use these, so the three stay the same):
 *
 *   GET  /api/train/enabled        { enabled }
 *   GET  /api/train/state          the console's view: runs (newest first,
 *                                  last loss), hold (what the run paused), the
 *                                  Sparks, base models of the Library, uploaded
 *                                  datasets, settings; plus `controls`
 *   GET  /api/train/run?id=        one run with its loss curve (metrics)
 *   GET  /api/train/log?id=&lines= the Studio container's last lines while it runs
 *   GET  /api/train/defaults       Unsloth Studio's per-model defaults
 *   POST /api/train/plan           { config } what a start would do, nothing changes
 *   POST /api/train/start          { config } 202 { run }
 *   POST /api/train/stop           { id }  stop: Studio saves at its next step
 *   POST /api/train/delete         { id }  forget a finished run (outputs stay)
 *   POST /api/train/dataset?name=  raw file bytes (CSV, JSONL, JSON, Parquet,
 *                                  TXT, MD; 512 MB max), sent on in 4 MB parts
 *   POST /api/train/dataset/delete { name }
 *   POST /api/train/settings       { settings }
 *
 * Who gets it: admins. The gate hands SPARK_CONSOLE_URL and the console token
 * to an admin's dsh only (gate/users.mjs); elsewhere only /enabled answers
 * ({ enabled: false }) and the Client half shows nothing. In a dsh of one's
 * own (no HARNESS_USER), /enabled also names the missing variables (`setup`)
 * and the Client half shows a page that asks for them.
 */
export const inject = ['connection'];

export const BASE = '/api/train';
const PART = 4 * 1024 * 1024;
const MAX_DATASET = 512 * 1024 * 1024;
const RUN_ID = /^[0-9a-f]{10}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.(?:jsonl|json|csv|parquet|txt|md)$/;

export function consoleUrl(env = process.env) {
	return env.TRAIN_CONSOLE_URL || env.SPARK_CONSOLE_URL || '';
}

export function enabled(env = process.env) {
	return Boolean(consoleUrl(env));
}

/** The variables a person sets to use Train. */
export const SETUP_VARS = ['SPARK_CONSOLE_URL', 'SPARK_CONSOLE_TOKEN'];

/**
 * What the Client half shows while the console is not configured: nothing
 * inside Vertex (HARNESS_USER is set, and the gate decides who gets Train),
 * the missing variables in a dsh of one's own.
 */
export function setupOf(env = process.env) {
	if (env.HARNESS_USER) return {};
	const setup = SETUP_VARS.filter((name) => !env[name] && !(name === 'SPARK_CONSOLE_URL' && env.TRAIN_CONSOLE_URL));
	return setup.length ? { setup } : {};
}

/** The Spark Console, server side: the token never reaches the browser. */
export function createConsole({
	base = consoleUrl(),
	token = process.env.SPARK_CONSOLE_TOKEN || '',
	accessId = process.env.SPARK_CONSOLE_ACCESS_ID ?? '',
	accessSecret = process.env.SPARK_CONSOLE_ACCESS_SECRET ?? '',
	fetchImpl = globalThis.fetch,
} = {}) {
	const root = base.replace(/\/+$/, '');
	const headers = (json) => {
		const h = { accept: 'application/json', 'user-agent': 'vertex-harness-train/1' };
		if (json) h['content-type'] = 'application/json';
		if (token) h.authorization = `Bearer ${token}`;
		if (accessId && accessSecret) {
			h['cf-access-client-id'] = accessId;
			h['cf-access-client-secret'] = accessSecret;
		}
		return h;
	};
	const call = async (path, { method = 'GET', json, timeoutMs = 30_000 } = {}) => {
		const response = await fetchImpl(`${root}${path}`, {
			method,
			headers: headers(json !== undefined),
			body: json === undefined ? undefined : JSON.stringify(json),
			redirect: 'manual',
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await response.text();
		let data;
		try {
			data = text === '' ? {} : JSON.parse(text);
		} catch {
			const hint = /cloudflareaccess|<html/i.test(text) ? ': Cloudflare Access did not let the harness through' : '';
			throw httpError(502, `The Spark Console answered ${response.status} on ${path}${hint}.`);
		}
		return { status: response.status, data };
	};
	return {
		canAct: token !== '',
		get: (path, timeoutMs) => call(path, { timeoutMs }),
		act: (action, body = {}, timeoutMs = 60_000) => call('/api/control', { method: 'POST', json: { ...body, action }, timeoutMs }),
	};
}

export async function apply(ctx, config = {}) {
	const on = config.enabled ?? enabled();
	const route = (path, methods, handler, requestBody = 'buffered') => ctx.connection.fetch.register({
		path: `${BASE}${path}`,
		methods,
		requestBody,
		fetch: async (request) => {
			try {
				return await handler(request);
			} catch (error) {
				return json({ error: error?.name === 'TimeoutError' ? 'The Spark Console did not answer in time.' : error.message }, error.status ?? 400);
			}
		},
	});
	route('/enabled', ['GET'], async () => json({ enabled: on, ...(on ? {} : setupOf()) }));
	if (!on) return;
	const sparks = config.console ?? createConsole();
	const pass = ({ status, data }) => json(data, status);
	const needToken = () => {
		if (!sparks.canAct) throw httpError(403, 'This harness has no Spark Console token: it can only watch.');
	};

	route('/state', ['GET'], async () => {
		const { status, data } = await sparks.get('/api/train', 20_000);
		return json(status === 200 ? { ...data, controls: sparks.canAct } : data, status);
	});
	route('/run', ['GET'], async (request) => {
		const id = new URL(request.url).searchParams.get('id') ?? '';
		if (!RUN_ID.test(id)) throw httpError(400, 'Pass ?id=.');
		return pass(await sparks.get(`/api/train/run?id=${id}`));
	});
	route('/log', ['GET'], async (request) => {
		const url = new URL(request.url);
		const id = url.searchParams.get('id') ?? '';
		if (!RUN_ID.test(id)) throw httpError(400, 'Pass ?id=.');
		const lines = Math.min(4000, Math.max(20, Number(url.searchParams.get('lines')) || 400));
		return pass(await sparks.get(`/api/train/log?id=${id}&lines=${lines}`));
	});
	route('/defaults', ['GET'], async () => pass(await sparks.act('train_defaults')));
	route('/plan', ['POST'], async (request) => {
		const { config: cfg } = await readJson(request);
		return pass(await sparks.act('train_plan', { config: cfg ?? {} }));
	});
	route('/start', ['POST'], async (request) => {
		needToken();
		const { config: cfg } = await readJson(request);
		return pass(await sparks.act('train_start', { config: cfg ?? {} }, 120_000));
	});
	for (const [path, action] of [['/stop', 'train_stop'], ['/delete', 'train_delete']]) {
		route(path, ['POST'], async (request) => {
			needToken();
			const { id } = await readJson(request);
			if (!RUN_ID.test(String(id ?? ''))) throw httpError(400, 'Send { id }.');
			return pass(await sparks.act(action, { id }));
		});
	}
	route('/settings', ['POST'], async (request) => {
		needToken();
		const { settings } = await readJson(request);
		return pass(await sparks.act('train_settings', { settings: settings ?? {} }));
	});
	route('/dataset/delete', ['POST'], async (request) => {
		needToken();
		const { name } = await readJson(request);
		if (!FILE.test(String(name ?? ''))) throw httpError(400, 'Send { name }.');
		return pass(await sparks.act('train_dataset_delete', { name }));
	});
	route('/dataset', ['POST'], async (request) => {
		needToken();
		const name = new URL(request.url).searchParams.get('name') ?? '';
		if (!FILE.test(name)) throw httpError(400, 'A dataset file is CSV, JSONL, JSON, Parquet, TXT or MD, named with letters, digits, ".", "_", "-" or spaces.');
		let part = 0;
		let total = 0;
		let pending = Buffer.alloc(0);
		let last = { status: 400, data: { error: 'The file is empty.' } };
		const send = async (chunk, final) => {
			last = await sparks.act('train_dataset', { name, b64: chunk.toString('base64'), part, last: final }, 120_000);
			if (last.status !== 200) throw httpError(last.status, last.data?.error ?? 'The Spark Console refused the upload.');
			part += 1;
		};
		if (request.body) {
			for await (const piece of request.body) {
				total += piece.byteLength;
				if (total > MAX_DATASET) throw httpError(413, 'A dataset is at most 512 MB: use a Hugging Face dataset for more.');
				pending = Buffer.concat([pending, Buffer.from(piece)]);
				while (pending.length > PART) {
					await send(pending.subarray(0, PART), false);
					pending = pending.subarray(PART);
				}
			}
		}
		if (total === 0) throw httpError(400, 'The file is empty.');
		await send(pending, true);
		return pass(last);
	}, 'streaming');
}

export function httpError(status, message) {
	return Object.assign(new Error(message), { status });
}

async function readJson(request) {
	const text = await request.text();
	try {
		const body = JSON.parse(text || '{}');
		if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error();
		return body;
	} catch {
		throw httpError(400, 'Send a JSON object.');
	}
}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}
