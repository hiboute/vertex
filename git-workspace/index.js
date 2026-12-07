/**
 * git-workspace: Host half of the "new workspace from a GitHub clone" flow.
 *
 * The browser dialog drives three exact Fetch routes inside Connection's
 * authentication fence:
 *
 *   GET    /api/git-workspace/config       → { defaultRoot, depth, auth }
 *   GET    /api/git-workspace/auth         → { signedIn, login, source }
 *   DELETE /api/git-workspace/auth         → forget the stored GitHub token
 *   POST   /api/git-workspace/auth/device  → { id, userCode, verificationUri } (starts GitHub device sign-in)
 *   GET    /api/git-workspace/auth/device  → { state, login, error }           (one sign-in attempt)
 *   POST   /api/git-workspace/auth/token  → { signedIn, login, via, scopes }     (operator-supplied token)
 *   GET    /api/git-workspace/repos        → { repos, hasMore, page }          (the account's repositories)
 *   POST   /api/git-workspace/clone        → { id }          (starts one clone job)
 *   GET    /api/git-workspace/status       → { state, lines, path, error }
 *   DELETE /api/git-workspace/clone        → { cancelled }   (aborts one clone job)
 *
 * A clone is one managed subprocess, so the request that starts it returns
 * immediately and the browser polls for progress: no HTTP request has to
 * survive a slow clone, and the dialog can show git's own output. The
 * destination is prepared here (absolute, empty) and rolled back when the
 * clone fails and this plugin created the directory.
 *
 * GitHub sign-in uses the OAuth device flow: the browser shows a short code,
 * the operator approves it on github.com, and this Host half polls GitHub for
 * the token. The token never reaches the browser; it is kept in a 0600 file
 * under the Harness home, and `GITHUB_TOKEN`/`GH_TOKEN` in the Host
 * environment take precedence over it.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/** Services this Host half cannot run without. */
export const inject = ['connection', 'subprocess'];

const CONFIG_PATH = '/api/git-workspace/config';
const CLONE_PATH = '/api/git-workspace/clone';
const STATUS_PATH = '/api/git-workspace/status';
const AUTH_PATH = '/api/git-workspace/auth';
const DEVICE_PATH = '/api/git-workspace/auth/device';
const TOKEN_PATH = '/api/git-workspace/auth/token';
const REPOS_PATH = '/api/git-workspace/repos';

/** GitHub endpoints used by the device-flow sign-in. */
const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
/** GitHub CLI's public OAuth application; override `clientId` to use your own. */
const DEFAULT_CLIENT_ID = 'Iv1.b507a08c87ecfe98';

/** How long a settled job stays readable before it is dropped. */
const JOB_TTL_MS = 15 * 60 * 1000;
/** How long a settled sign-in attempt stays readable before it is dropped. */
const FLOW_TTL_MS = 15 * 60 * 1000;
/** Retained progress lines; earlier output is dropped and reported as truncated. */
const MAX_LINES = 120;
const MAX_LINE_CHARS = 400;

/**
 * Host plugin body: register the clone routes with their own lifetime.
 * @param ctx - Host plugin context.
 * @param config - row config (`defaultRoot`, `depth`); read leniently because
 *   this bundle declares no Config schema.
 */
export function apply(ctx, config) {
	const settings = readSettings(config);
	const auth = createAuthStore();
	/** Live and recently settled clone jobs, keyed by job id. */
	const jobs = new Map();
	/** Live and recently settled sign-in attempts, keyed by attempt id. */
	const flows = new Map();

	const prune = () => {
		const now = Date.now();
		for (const [id, job] of jobs) {
			if (job.state !== 'running' && job.settledAt !== 0 && now - job.settledAt > JOB_TTL_MS) jobs.delete(id);
		}
		for (const [id, flow] of flows) {
			if (flow.state !== 'pending' && flow.settledAt !== 0 && now - flow.settledAt > FLOW_TTL_MS) flows.delete(id);
		}
	};

	ctx.effect(() => async () => {
		for (const job of jobs.values()) {
			if (job.state !== 'running') continue;
			job.cancelled = true;
			try {
				job.handle.terminate();
			} catch {
				// The process already exited; nothing left to stop.
			}
		}
		jobs.clear();
		for (const flow of flows.values()) flow.stopped = true;
		flows.clear();
	}, 'git-workspace: clone jobs and sign-in attempts');

	ctx.connection.fetch.register({
		path: CONFIG_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => Response.json({
			defaultRoot: settings.defaultRoot,
			depth: settings.depth,
			auth: await auth.summary(),
		}, { headers: { 'cache-control': 'no-store' } }),
	});

	ctx.connection.fetch.register({
		path: AUTH_PATH,
		methods: ['GET', 'DELETE'],
		requestBody: 'buffered',
		fetch: async (request) => {
			if (request.method === 'DELETE') await auth.clear();
			return Response.json(await auth.summary(), { headers: { 'cache-control': 'no-store' } });
		},
	});

	ctx.connection.fetch.register({
		path: DEVICE_PATH,
		methods: ['GET', 'POST', 'DELETE'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const id = new URL(request.url).searchParams.get('id');
			if (request.method === 'DELETE') {
				const flow = id === null ? undefined : flows.get(id);
				if (flow === undefined) return Response.json({ cancelled: false }, { status: 404 });
				flow.stopped = true;
				flows.delete(id);
				return Response.json({ cancelled: true });
			}
			if (request.method === 'POST') {
				try {
					prune();
					const flow = await startDeviceFlow(settings, auth, flows);
					return Response.json(describeFlow(flow));
				} catch (error) {
					return Response.json({ error: messageOf(error) }, { status: 400 });
				}
			}
			prune();
			const flow = id === null ? undefined : flows.get(id);
			if (flow === undefined) return Response.json({ error: 'Unknown sign-in request.' }, { status: 404 });
			return Response.json(describeFlow(flow), { headers: { 'cache-control': 'no-store' } });
		},
	});

	ctx.connection.fetch.register({
		path: TOKEN_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const body = await request.json().catch(() => null);
			const token = typeof body?.token === 'string' ? body.token.trim() : '';
			if (token === '') return Response.json({ error: 'Paste a GitHub token first.' }, { status: 400 });
			try {
				const account = await fetchAccount(token);
				await auth.save(token, account.login, { via: 'token', scopes: account.scopes });
				return Response.json(await auth.summary());
			} catch (error) {
				return Response.json({ error: messageOf(error) }, { status: 400 });
			}
		},
	});

	ctx.connection.fetch.register({
		path: REPOS_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const token = await auth.token();
			if (token === '') return Response.json({ error: 'Sign in with GitHub to list repositories.' }, { status: 401 });
			const requested = Number.parseInt(new URL(request.url).searchParams.get('page') ?? '1', 10);
			const page = Number.isInteger(requested) && requested > 0 ? requested : 1;
			try {
				return Response.json(await fetchRepositories(token, page), { headers: { 'cache-control': 'no-store' } });
			} catch (error) {
				return Response.json({ error: messageOf(error) }, { status: 502 });
			}
		},
	});

	ctx.connection.fetch.register({
		path: CLONE_PATH,
		methods: ['POST', 'DELETE'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const id = new URL(request.url).searchParams.get('id');
			if (request.method === 'DELETE') {
				const job = id === null ? undefined : jobs.get(id);
				if (job === undefined) return Response.json({ cancelled: false }, { status: 404 });
				await cancelJob(job);
				return Response.json({ cancelled: true });
			}
			let body;
			try {
				body = await request.json();
			} catch {
				return Response.json({ error: 'Request body must be JSON.' }, { status: 400 });
			}
			try {
				prune();
				const job = await startClone(ctx, body, settings, auth);
				jobs.set(job.id, job);
				return Response.json({ id: job.id });
			} catch (error) {
				return Response.json({ error: messageOf(error) }, { status: 400 });
			}
		},
	});

	ctx.connection.fetch.register({
		path: STATUS_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: (request) => {
			prune();
			const id = new URL(request.url).searchParams.get('id');
			const job = id === null ? undefined : jobs.get(id);
			if (job === undefined) return Promise.resolve(Response.json({ error: 'Unknown clone job.' }, { status: 404 }));
			return Promise.resolve(Response.json({
				state: job.state,
				lines: job.lines,
				truncated: job.truncated,
				path: job.path,
				error: job.error,
			}, { headers: { 'cache-control': 'no-store' } }));
		},
	});
}

/**
 * Read this row's settings, falling back to the mounted filesystem's home.
 * @param config - raw row config.
 * @returns absolute clone root, optional shallow depth, and the GitHub sign-in application.
 */
function readSettings(config) {
	const raw = config !== null && typeof config === 'object' ? config : {};
	const configured = typeof raw.defaultRoot === 'string' && raw.defaultRoot.trim() !== '' ? raw.defaultRoot.trim() : '~/repos';
	const depth = Number.isInteger(raw.depth) && raw.depth > 0 ? raw.depth : 0;
	const clientId = typeof raw.clientId === 'string' && raw.clientId.trim() !== '' ? raw.clientId.trim() : DEFAULT_CLIENT_ID;
	const scope = typeof raw.scope === 'string' && raw.scope.trim() !== '' ? raw.scope.trim() : 'repo';
	// A deployment can supply the OAuth application through the environment
	// (GIT_APP_ID), which wins over the row so rotating the app needs no config
	// edit. Only client ids of the OAuth form are honoured: a GitHub App's numeric
	// id cannot be used as a device-flow client id.
	const envAppId = (process.env.GIT_APP_ID ?? '').trim();
	const deviceClientId = /^(Iv|Ov)[0-9A-Za-z]+$/.test(envAppId) ? envAppId : clientId;
	return { defaultRoot: resolve(expandHome(configured)), depth, clientId: deviceClientId, scope };
}

/**
 * The stored GitHub token, kept outside the profile so it survives a profile
 * rebuild. Environment tokens win and are never written to disk.
 * @returns token accessors, a summary for the browser, and the sign-out action.
 */
function createAuthStore() {
	const home = resolve(process.env.DSH_HOME ?? join(homedir(), '.dsh'));
	const file = join(home, 'git-workspace', 'github.json');

	const envToken = () => (process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '').trim();
	// Read the record on every use: a second session or an operator may change it
	// while this one runs, and the file is tiny.
	const stored = () => readAuthFile(file);

	return {
		/** @returns `{ signedIn, login, source, via, scopes }` for the browser; never the token itself. */
		async summary() {
			if (envToken() !== '') return { signedIn: true, login: '', source: 'env', via: 'env', scopes: '' };
			const record = await stored();
			if (record === null) return { signedIn: false, login: '', source: 'none', via: 'none', scopes: '' };
			return { signedIn: true, login: record.login, source: 'stored', via: record.via, scopes: record.scopes };
		},
		/** @returns the token a clone should present, or an empty string. */
		async token() {
			const fromEnv = envToken();
			if (fromEnv !== '') return fromEnv;
			const record = await stored();
			return record === null ? '' : record.token;
		},
		/**
		 * @param token - GitHub access token.
		 * @param login - its account name.
		 * @param meta - how it was obtained and the scopes GitHub reported.
		 */
		async save(token, login, meta) {
			const via = typeof meta?.via === 'string' ? meta.via : 'device';
			const scopes = typeof meta?.scopes === 'string' ? meta.scopes : '';
			await mkdir(dirname(file), { recursive: true, mode: 0o700 });
			await writeFile(file, `${JSON.stringify({ token, login, via, scopes, savedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
			await chmod(file, 0o600).catch(() => {});
		},
		/** Forget the stored token; an environment token stays in effect. */
		async clear() {
			await rm(file, { force: true }).catch(() => {});
		},
	};
}

/**
 * Read the stored sign-in record, treating an unreadable file as signed out.
 * @param file - absolute path of the record.
 * @returns the token and login, or null.
 */
async function readAuthFile(file) {
	let text;
	try {
		text = await readFile(file, 'utf8');
	} catch {
		return null;
	}
	try {
		const parsed = JSON.parse(text);
		if (typeof parsed?.token !== 'string' || parsed.token === '') return null;
		return {
			token: parsed.token,
			login: typeof parsed.login === 'string' ? parsed.login : '',
			via: typeof parsed.via === 'string' ? parsed.via : 'device',
			scopes: typeof parsed.scopes === 'string' ? parsed.scopes : '',
		};
	} catch {
		return null;
	}
}

/**
 * Start one GitHub device-flow sign-in and follow it in the background.
 * @param settings - row settings carrying the application id and scope.
 * @param auth - token store that receives the approved token.
 * @param flows - attempt registry.
 * @returns the live attempt record.
 */
async function startDeviceFlow(settings, auth, flows) {
	const payload = await githubCall(DEVICE_CODE_URL, {
		client_id: settings.clientId,
		scope: settings.scope,
	});
	if (typeof payload.device_code !== 'string' || typeof payload.user_code !== 'string') {
		throw new Error(typeof payload.error_description === 'string' ? payload.error_description : 'GitHub did not return a device code.');
	}
	const interval = Number.isInteger(payload.interval) && payload.interval > 0 ? payload.interval : 5;
	const expiresIn = Number.isInteger(payload.expires_in) && payload.expires_in > 0 ? payload.expires_in : 900;
	const flow = {
		id: randomUUID(),
		deviceCode: payload.device_code,
		userCode: payload.user_code,
		verificationUri: typeof payload.verification_uri === 'string' ? payload.verification_uri : 'https://github.com/login/device',
		state: 'pending',
		login: '',
		error: null,
		interval,
		expiresAt: Date.now() + expiresIn * 1000,
		stopped: false,
		settledAt: 0,
	};
	flows.set(flow.id, flow);
	void pollDeviceFlow(settings, auth, flow);
	return flow;
}

/**
 * Poll GitHub until the operator approves or the code expires.
 * @param settings - row settings carrying the application id.
 * @param auth - token store that receives the approved token.
 * @param flow - the attempt record.
 */
async function pollDeviceFlow(settings, auth, flow) {
	let waitMs = flow.interval * 1000;
	while (!flow.stopped && Date.now() < flow.expiresAt) {
		await delay(waitMs);
		if (flow.stopped) return;
		let payload;
		try {
			payload = await githubCall(ACCESS_TOKEN_URL, {
				client_id: settings.clientId,
				device_code: flow.deviceCode,
				grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
			});
		} catch (error) {
			flow.state = 'error';
			flow.error = messageOf(error);
			break;
		}
		if (typeof payload.access_token === 'string' && payload.access_token !== '') {
			const account = await fetchAccount(payload.access_token).catch(() => ({ login: '', scopes: '' }));
			try {
				await auth.save(payload.access_token, account.login, { via: 'device', scopes: account.scopes });
			} catch (error) {
				flow.state = 'error';
				flow.error = `Signed in, but the token could not be saved: ${messageOf(error)}`;
				break;
			}
			flow.state = 'done';
			flow.login = account.login;
			flow.scopes = account.scopes;
			break;
		}
		const code = typeof payload.error === 'string' ? payload.error : '';
		if (code === 'authorization_pending') continue;
		if (code === 'slow_down') {
			waitMs += 5000;
			continue;
		}
		flow.state = code === 'expired_token' ? 'expired' : code === 'access_denied' ? 'denied' : 'error';
		flow.error = typeof payload.error_description === 'string'
			? payload.error_description
			: (code === '' ? 'GitHub did not return a token.' : code);
		break;
	}
	if (flow.state === 'pending') {
		flow.state = 'expired';
		flow.error = 'The device code expired.';
	}
	flow.settledAt = Date.now();
}

/**
 * Describe one attempt for the browser, without the device code.
 * @param flow - the attempt record.
 * @returns its public state.
 */
function describeFlow(flow) {
	return {
		id: flow.id,
		userCode: flow.userCode,
		verificationUri: flow.verificationUri,
		state: flow.state,
		login: flow.login,
		error: flow.error,
	};
}

/**
 * POST to a GitHub endpoint and decode its JSON answer.
 * @param url - absolute endpoint.
 * @param fields - form fields to send.
 * @returns the decoded payload, or an empty object.
 */
async function githubCall(url, fields) {
	const response = await fetch(url, {
		method: 'POST',
		headers: {
			accept: 'application/json',
			'content-type': 'application/x-www-form-urlencoded',
			'user-agent': 'dsh-git-workspace',
		},
		body: new URLSearchParams(fields).toString(),
		signal: AbortSignal.timeout(20_000),
	});
	const payload = await response.json().catch(() => null);
	if (payload === null || typeof payload !== 'object') {
		throw new Error(`GitHub answered ${response.status} without JSON.`);
	}
	return payload;
}

/**
 * Read the account name and the granted scopes behind an access token.
 * @param token - GitHub access token.
 * @returns `{ login, scopes }`; throws when GitHub rejects the token.
 */
async function fetchAccount(token) {
	const response = await fetch(USER_URL, {
		headers: {
			accept: 'application/vnd.github+json',
			authorization: `Bearer ${token}`,
			'user-agent': 'dsh-git-workspace',
		},
		signal: AbortSignal.timeout(10_000),
	});
	if (response.status === 401) throw new Error('GitHub rejected that token.');
	if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
	const user = await response.json().catch(() => null);
	return {
		login: typeof user?.login === 'string' ? user.login : '',
		// GitHub reports OAuth scopes here; a GitHub App token reports none because
		// its access comes from an installation instead.
		scopes: (response.headers.get('x-oauth-scopes') ?? '').trim(),
	};
}

/**
 * List one page of repositories the token can clone: repositories the account
 * owns, collaborates on, or reaches through an organization membership.
 * @param token - GitHub access token.
 * @param page - 1-based page of 50 repositories, most recently updated first.
 * @returns the mapped repositories and whether GitHub offers another page.
 */
async function fetchRepositories(token, page) {
	const url = new URL('https://api.github.com/user/repos');
	url.searchParams.set('per_page', '50');
	url.searchParams.set('sort', 'updated');
	url.searchParams.set('direction', 'desc');
	url.searchParams.set('affiliation', 'owner,collaborator,organization_member');
	url.searchParams.set('page', String(page));

	const response = await fetch(url, {
		headers: {
			accept: 'application/vnd.github+json',
			authorization: `Bearer ${token}`,
			'user-agent': 'dsh-git-workspace',
		},
		signal: AbortSignal.timeout(15_000),
	});
	if (response.status === 401) throw new Error('GitHub rejected the saved token. Sign in again.');
	if (response.status === 403) throw new Error('GitHub refused the request, probably a rate limit. Try again shortly.');
	if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
	const payload = await response.json().catch(() => null);
	if (!Array.isArray(payload)) throw new Error('GitHub returned no repository list.');

	const repos = [];
	for (const item of payload) {
		if (typeof item?.full_name !== 'string' || item.full_name === '') continue;
		repos.push({
			fullName: item.full_name,
			private: item.private === true,
			description: typeof item.description === 'string' ? item.description : '',
			defaultBranch: typeof item.default_branch === 'string' ? item.default_branch : '',
			updatedAt: typeof item.updated_at === 'string' ? item.updated_at : '',
		});
	}
	const link = response.headers.get('link') ?? '';
	return { repos, hasMore: /rel="next"/.test(link), page };
}

/**
 * Wait one delay.
 * @param ms - milliseconds to wait.
 * @returns a promise settling after the delay.
 */
function delay(ms) {
	return new Promise((settle) => setTimeout(settle, ms));
}

/**
 * Start one clone job: validate the request, prepare the destination, and spawn git.
 * @param ctx - Host plugin context owning the subprocess service.
 * @param body - decoded `{ url, branch, destination }` request.
 * @param settings - resolved plugin settings.
 * @param auth - token store used for private GitHub repositories.
 * @returns the live job record.
 */
async function startClone(ctx, body, settings, auth) {
	const url = normalizeRepository(body?.url);
	const branch = normalizeBranch(body?.branch);
	// Already cloned there: open it, like picking the repository again in the Claude app.
	const existing = await existingClone(body?.destination, url, settings.defaultRoot);
	if (existing !== null) {
		return {
			id: randomUUID(),
			handle: null,
			lines: [`Already cloned at ${existing}; opening it.`],
			truncated: false,
			state: 'done',
			path: existing,
			error: null,
			cancelled: false,
			createdDirectory: false,
			settledAt: Date.now(),
		};
	}
	const destination = await prepareDestination(body?.destination, url, settings.defaultRoot);
	const token = await auth.token();

	let executable = 'git';
	try {
		executable = await ctx.subprocess.resolveExecutable('git');
	} catch {
		// Keep the bare name: the provider may still resolve it from its own PATH.
	}

	const argv = [executable];
	if (token !== '' && /^https?:\/\/(?:www\.)?github\.com\//i.test(url)) {
		const credentials = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
		argv.push('-c', `http.extraheader=AUTHORIZATION: basic ${credentials}`);
	}
	argv.push('clone', '--progress');
	if (branch !== '') argv.push('--branch', branch);
	if (settings.depth > 0) argv.push('--depth', String(settings.depth));
	// `--` keeps a URL that begins with "-" from being read as an option.
	argv.push('--', url, destination.path);

	const env = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (typeof value === 'string') env[key] = value;
	}
	// A clone must never block on an interactive credential prompt.
	env.GIT_TERMINAL_PROMPT = '0';

	const handle = ctx.subprocess.spawn({
		argv,
		cwd: dirname(destination.path),
		stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
		graceMs: 5000,
		env,
	});

	const job = {
		id: randomUUID(),
		handle,
		lines: [],
		truncated: false,
		state: 'running',
		path: destination.path,
		error: null,
		cancelled: false,
		createdDirectory: !destination.existed,
		settledAt: 0,
	};

	const absorb = (chunk) => pushLines(job, String(chunk));
	const detach = () => {
		handle.stdout?.off('data', absorb);
		handle.stderr?.off('data', absorb);
	};
	handle.stdout?.on('data', absorb);
	handle.stderr?.on('data', absorb);
	handle.done.then(
		(outcome) => finishJob(job, detach, outcome, null),
		(error) => finishJob(job, detach, null, error),
	);
	return job;
}

/**
 * Settle one job: record its outcome and drop the directory when this plugin
 * created it and the clone did not land.
 * @param job - the job record.
 * @param detach - removes the output listeners.
 * @param outcome - exit facts, or null for a provider failure.
 * @param failure - the provider rejection, or null.
 */
async function finishJob(job, detach, outcome, failure) {
	detach();
	job.settledAt = Date.now();
	if (job.cancelled) {
		job.state = 'cancelled';
	} else if (failure !== null) {
		job.state = 'error';
		job.error = messageOf(failure);
	} else if (outcome !== null && outcome.exitCode === 0) {
		job.state = 'done';
	} else {
		job.state = 'error';
		job.error = `git clone exited with ${outcome?.exitCode ?? outcome?.signal ?? 'no status'}.`;
	}
	if (job.state !== 'done' && job.createdDirectory) {
		await rm(job.path, { recursive: true, force: true }).catch(() => {});
	}
}

/**
 * Stop one running job and wait for its process to settle.
 * @param job - the job record.
 */
async function cancelJob(job) {
	if (job.state !== 'running') return;
	job.cancelled = true;
	try {
		job.handle.terminate();
	} catch {
		// Already exited.
	}
	await job.handle.done.catch(() => {});
}

/**
 * Append subprocess output to the bounded progress log.
 * @param job - the job record.
 * @param text - raw chunk from git.
 */
function pushLines(job, text) {
	const clean = text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n?/g, '\n');
	for (const raw of clean.split('\n')) {
		const line = raw.trim();
		if (line === '') continue;
		job.lines.push(line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line);
		if (job.lines.length > MAX_LINES) {
			job.lines.shift();
			job.truncated = true;
		}
	}
}

/**
 * The destination when it already holds a clone of the same repository.
 * @param input - operator-supplied destination, or empty for the default.
 * @param url - repository URL.
 * @param root - configured clone root.
 * @returns its absolute path, or null.
 */
export async function existingClone(input, url, root) {
	const raw = typeof input === 'string' ? input.trim() : '';
	const expanded = expandHome(raw === '' ? `${root}/${repositorySlug(url)}` : raw);
	if (!isAbsolute(expanded)) return null;
	const target = resolve(expanded);
	if (!(await stat(join(target, '.git')).then(() => true, () => false))) return null;
	const remote = await new Promise((done) => {
		execFile('git', ['-C', target, 'remote', 'get-url', 'origin'], { timeout: 10_000 }, (error, stdout) => done(error ? '' : String(stdout).trim()));
	});
	const key = (u) => repositorySlug(u.replace(/^[^@/]+@([^:/]+):/, 'ssh://$1/').replace(/\/\/[^@/]+@/, '//')).toLowerCase();
	return remote !== '' && key(remote) === key(url) ? target : null;
}

/**
 * Prepare the destination directory: absolute, empty, with its parent created.
 * @param input - operator-supplied destination, or empty for the default.
 * @param url - repository URL used to derive the default destination.
 * @param root - configured clone root.
 * @returns the absolute path and whether it already existed.
 */
async function prepareDestination(input, url, root) {
	const raw = typeof input === 'string' ? input.trim() : '';
	const expanded = expandHome(raw === '' ? `${root}/${repositorySlug(url)}` : raw);
	if (!isAbsolute(expanded)) throw new Error('Destination must be an absolute path.');
	const target = resolve(expanded);

	let info;
	try {
		info = await stat(target);
	} catch (error) {
		if (error?.code !== 'ENOENT') throw error;
	}
	let existed = false;
	if (info !== undefined) {
		if (!info.isDirectory()) throw new Error(`Destination ${target} exists and is not a directory.`);
		const entries = await readdir(target);
		if (entries.length > 0) throw new Error(`Destination ${target} is not empty.`);
		existed = true;
	}
	try {
		await mkdir(dirname(target), { recursive: true });
	} catch (error) {
		throw new Error(`Cannot create ${dirname(target)}: ${messageOf(error)}`);
	}
	return { path: target, existed };
}

/**
 * Accept `owner/repo`, an http(s) URL, or an scp-like SSH remote.
 * @param input - operator-supplied repository reference.
 * @returns the clone URL.
 */
function normalizeRepository(input) {
	const raw = typeof input === 'string' ? input.trim() : '';
	if (raw === '') throw new Error('Repository is required.');
	if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) return `https://github.com/${raw}`;
	if (/^https?:\/\/[^\s]+$/.test(raw)) return raw;
	// `git@host:owner/repo` is git's own shorthand for an SSH remote.
	if (/^[A-Za-z0-9_.-]+@[A-Za-z0-9.-]+:[^\s]+$/.test(raw)) return `ssh://${raw.replace(':', '/')}`;
	throw new Error('Use an https:// or ssh:// URL, git@host:owner/repo, or owner/repo.');
}

/**
 * Validate an optional branch name.
 * @param input - operator-supplied branch.
 * @returns the branch, or an empty string when unset.
 */
function normalizeBranch(input) {
	const raw = typeof input === 'string' ? input.trim() : '';
	if (raw === '') return '';
	if (!/^[A-Za-z0-9._/@+-]+$/.test(raw)) throw new Error('Branch name contains unsupported characters.');
	return raw;
}

/**
 * Derive a safe `<owner>/<repo>` directory suffix from a repository URL.
 * @param url - clone URL.
 * @returns a path-safe slug.
 */
function repositorySlug(url) {
	const cleaned = url.replace(/\.git$/i, '').replace(/\/+$/, '');
	const match = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]+\/)?([^/]+)\/([^/]+)$/.exec(cleaned);
	const owner = match === null ? 'repo' : match[1];
	const repo = match === null ? cleaned.split('/').pop() ?? 'repo' : match[2];
	return `${slugSegment(owner)}/${slugSegment(repo)}`;
}

/**
 * Reduce one path segment to characters that are safe in a directory name.
 * @param value - raw segment.
 * @returns the sanitized segment.
 */
function slugSegment(value) {
	const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
	return cleaned === '' ? 'repo' : cleaned;
}

/**
 * Expand a leading `~` to the host account's home directory.
 * @param path - possibly home-relative path.
 * @returns an absolute or home-expanded path.
 */
function expandHome(path) {
	if (path === '~') return homedir();
	if (path.startsWith('~/')) return resolve(homedir(), path.slice(2));
	return path;
}

/**
 * Read a human-readable message from a thrown value.
 * @param error - thrown value.
 * @returns its message.
 */
function messageOf(error) {
	if (error instanceof Error) return error.message;
	return String(error);
}
