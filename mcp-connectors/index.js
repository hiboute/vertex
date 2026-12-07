/**
 * mcp-connectors: Host half of the MCP connectors manager.
 *
 * The operator registers MCP servers in Settings -> MCP connectors; the Client
 * half drives the exact Fetch routes registered below. Every enabled connector
 * is started as a child fork of the shipped `@deepseek-ai/dsh-mcp-client`
 * bridge, resolved from the Harness installation through this bundle's
 * `peerDependencies` declaration. That bridge owns the MCP protocol: it starts
 * stdio servers or opens Streamable HTTP sessions, negotiates the protocol,
 * discovers tools, and registers each tool on `ctx.tools` under the stable name
 * `mcp__<serverName>__<rawName>`. The tool registry is global to the Host, so
 * every agent session sees the enabled connector's tools exactly as if the
 * server had been configured statically in a Cordis patch. The shipped
 * `@deepseek-ai/dsh-mcp-resources` row mounted by dsh-base reads the same
 * server registration and adds the shared resource-discovery tools.
 *
 * Persistence: `$DSH_HOME/mcp-connectors/connectors.json`, directory 0700, file
 * 0600, written atomically (temporary file + rename). Environment and header
 * values are secrets. They are stored in clear text on the Host (that is where
 * the child process and the HTTP client need them) but are NEVER sent to the
 * browser: every response replaces each value with the SECRET_MASK sentinel.
 * On update, a submitted sentinel means "keep the stored value"; a new string
 * replaces it; an omitted key removes it. A real value that happens to equal
 * the sentinel is indistinguishable from "unchanged", documented limitation.
 *
 * Lifecycle: routes answer immediately; connector activation runs on a
 * serialized background queue so a slow stdio handshake never blocks a route.
 * A connector whose initial activation fails is retried with capped exponential
 * backoff while it stays enabled; the mcp-client bridge owns reconnection after
 * a server that was already up drops. Disposing the plugin stops every child
 * fiber (the Cordis parent effect cascades) and clears retry timers.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { access, chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toolSchemas } from '@local/vertex-kit/tools';

/** Cordis services this plugin needs: Fetch routes, the tool registry, and the raw browser HTTP carrier for the OAuth callback. */
export const inject = ['connection', 'tools', 'webServer'];

/** Exact Fetch routes owned by this plugin; all sit below `/api/mcp-connectors`. */
const LIST_PATH = '/api/mcp-connectors/connectors';
const UPDATE_PATH = '/api/mcp-connectors/connectors/update';
const DELETE_PATH = '/api/mcp-connectors/connectors/delete';
const TOGGLE_PATH = '/api/mcp-connectors/connectors/toggle';

/** Connection-authenticated OAuth control routes driven by the management UI. */
const OAUTH_START_PATH = '/api/mcp-connectors/oauth/start';
const OAUTH_DISCONNECT_PATH = '/api/mcp-connectors/oauth/disconnect';

/**
 * The OAuth redirect lands in a top-level browser navigation from the
 * authorization server. The dsh browser cookie is SameSite=Strict, so it is not
 * sent on that cross-site navigation; the callback therefore lives on the raw
 * `webServer` route table (outside Connection's auth fence) instead of under
 * `/api`, declared `auth: 'anonymous'`: from dsh 0.2.2-rc.2 on (upgrade guide
 * `connection-page-peer`) a route without it requires a signed-in Peer, and
 * earlier versions ignore the field. The handler checks the OAuth `state`. It
 * is still behind Cloudflare Access at the deployment edge.
 */
const OAUTH_CALLBACK_PATH = '/__mcp-connectors/oauth/callback';

/** Sentinel returned instead of every stored secret value. */
const SECRET_MASK = '••••••••';

/** The mcp-client bridge accepts server names matching this pattern; it is the tool namespace. */
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

const MAX_CONNECTORS = 50;
const MAX_ARGS = 64;
const MAX_ARG_CHARS = 4096;
const MAX_COMMAND_CHARS = 4096;
const MAX_PATH_CHARS = 4096;
const MAX_MAP_KEYS = 64;
const MAX_VALUE_CHARS = 8192;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const DEFAULT_TOOL_CALL_TIMEOUT_MS = 60000;
const MIN_TOOL_CALL_TIMEOUT_MS = 1000;
const MAX_TOOL_CALL_TIMEOUT_MS = 600000;
const DEFAULT_RETRY_INITIAL_MS = 2000;
const DEFAULT_RETRY_MAX_MS = 300000;
/**
 * Floor for the next attempt after the server answered 429. A rate limit such
 * as Cloudflare's Workers daily request quota (error 1027) does not lift in
 * seconds, and hammering it only burns more of the quota.
 */
const DEFAULT_RATE_LIMIT_RETRY_MS = 900000;
/** Longest error text kept for the Settings card; HTML error pages get cut. */
const MAX_ERROR_CHARS = 400;
const REGISTRY_VERSION = 1;

const OAUTH_STORE_VERSION = 1;
const OAUTH_HTTP_TIMEOUT_MS = 15000;
const OAUTH_PENDING_TTL_MS = 600000;
const OAUTH_REFRESH_SKEW_MS = 60000;
/** Delay before another try when a scheduled refresh fails for a transient reason. */
const OAUTH_REFRESH_RETRY_MS = 10000;
/**
 * Shortest wait before a scheduled refresh-and-restart. A token that comes
 * back already near expiry must not turn the restart into a tight loop.
 */
const OAUTH_REFRESH_FLOOR_MS = 30000;
/**
 * Longest delay setTimeout honors. Above it Node fires the timer after 1 ms,
 * which once turned a 365-day token's refresh timer into a reconnect loop of
 * several requests per second against the MCP server.
 */
const MAX_TIMER_DELAY_MS = 2147483647;
const OAUTH_MAX_SCOPES = 16;
const OAUTH_SCOPE_CHARS = 256;
const OAUTH_CLIENT_NAME = 'Vertex Harness MCP connectors';

/**
 * `auth: "github"`: the connector authenticates with the person's GitHub
 * sign-in, the token git-workspace and the gate keep at
 * `$DSH_HOME/git-workspace/github.json` (or `GITHUB_TOKEN` / `GH_TOKEN` in the
 * Host environment). A stdio server receives it as
 * `GITHUB_PERSONAL_ACCESS_TOKEN`, an HTTP server as a bearer header.
 */
const GITHUB_AUTH = 'github';
/** The official GitHub MCP server, copied into the image (Dockerfile). */
const DEFAULT_GITHUB_SERVER = '/usr/local/bin/github-mcp-server';
/** Toolsets of the built-in GitHub connector; the operator may edit them in Settings. */
const DEFAULT_GITHUB_TOOLSETS = 'context,repos,issues,pull_requests,users,actions';
/** How often the sign-in file is read again: the gate rewrites it before its 8 h token expires. */
const DEFAULT_GITHUB_WATCH_MS = 60000;
/** Marks that the built-in GitHub connector was added once, so deleting it is not undone. */
const GITHUB_PROVISIONED_FILE = 'github-provisioned';
const GITHUB_SIGN_IN_HINT = 'Sign in to GitHub first: Add workspace, Clone from GitHub.';

/**
 * A route-level validation or lookup failure; `status` becomes the HTTP status.
 */
class RouteError extends Error {
	/**
	 * @param message - operator-facing message.
	 * @param status - HTTP status to answer with (400 or 404 or 409).
	 */
	constructor(message, status = 400) {
		super(message);
		this.name = 'RouteError';
		this.status = status;
	}
}

/**
 * The connector is enabled and configured for OAuth but no usable token is
 * stored (or the refresh token was rejected). Retrying cannot fix it; the
 * operator must click Authorize.
 */
class AuthorizationRequired extends Error {
	/**
	 * @param message - operator-facing message.
	 */
	constructor(message) {
		super(message);
		this.name = 'AuthorizationRequired';
	}
}

/**
 * @param value - any value.
 * @returns whether it is a plain object (not null, not an array).
 */
function isPlainObject(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param error - thrown value.
 * @returns its message, or a String() fallback.
 */
function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Collapse whitespace and cut a message to the Settings card's budget.
 * @param text - raw text.
 * @returns the trimmed text.
 */
function clip(text) {
	const flat = String(text).replace(/\s+/g, ' ').trim();
	return flat.length > MAX_ERROR_CHARS ? `${flat.slice(0, MAX_ERROR_CHARS - 3)}...` : flat;
}

/**
 * The HTTP status carried by an MCP SDK transport error (`SdkHttpError` puts
 * `{ status, statusText, text }` on `data`), if any.
 * @param error - one link of a cause chain.
 * @returns the status details, or undefined.
 */
function httpDetailsOf(error) {
	const data = isPlainObject(error) || error instanceof Error ? error.data : undefined;
	if (!isPlainObject(data) || !Number.isInteger(data.status)) return undefined;
	return {
		status: data.status,
		statusText: typeof data.statusText === 'string' ? data.statusText : '',
		text: typeof data.text === 'string' ? data.text : '',
	};
}

/**
 * Explain an activation failure from its whole cause chain. The mcp-client
 * bridge wraps every startup failure in the same "initial connection or tool
 * synchronization failed" error and keeps the real reason in `cause`; showing
 * only the outer message hides a 401, a 429 or a DNS failure alike.
 * @param error - the error the bridge fiber rejected with.
 * @returns the operator-facing message and the HTTP status found, if any.
 */
function describeFailure(error) {
	const parts = [];
	let status;
	let current = error;
	for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth += 1) {
		const http = httpDetailsOf(current);
		if (http !== undefined) {
			status ??= http.status;
			let part = `HTTP ${http.status}${http.statusText === '' ? '' : ` ${http.statusText}`}`;
			if (http.status === 429 && /\b1027\b/.test(http.text)) part += ' (Cloudflare Workers plan limit reached, error 1027: the account is over its daily request quota)';
			parts.push(part);
			break;
		}
		const message = messageOf(current);
		if (message !== '' && !parts.some((seen) => seen.includes(message))) parts.push(message);
		current = current instanceof Error ? current.cause : undefined;
	}
	return { message: clip(parts.join(': ') || messageOf(error)), status };
}

/**
 * @param value - candidate integer.
 * @param min - inclusive lower bound.
 * @param max - inclusive upper bound.
 * @param fallback - value used when the candidate is not an integer in range.
 * @returns the clamped integer or the fallback.
 */
function integerInRange(value, min, max, fallback) {
	return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

/**
 * Expand a leading `~` to the Host user's home directory (no shell is involved).
 * @param path - operator-supplied path.
 * @returns the expanded path.
 */
function expandHome(path) {
	if (path === '~') return homedir();
	if (path.startsWith('~/')) return join(homedir(), path.slice(2));
	return path;
}

/**
 * Read the optional plugin config leniently. The deployment patch carries no
 * required fields; `mcpClient` is a test seam that lets `test.mjs` inject a stub
 * bridge instead of importing the shipped package, and the retry knobs keep the
 * backoff short in tests.
 * @param config - row config.
 * @returns normalized settings.
 */
function readSettings(config) {
	const source = isPlainObject(config) ? config : {};
	return {
		mcpClient: isPlainObject(source.mcpClient) ? source.mcpClient : undefined,
		retryInitialMs: integerInRange(source.retryInitialMs, 20, 600000, DEFAULT_RETRY_INITIAL_MS),
		retryMaxMs: integerInRange(source.retryMaxMs, 20, 3600000, DEFAULT_RETRY_MAX_MS),
		rateLimitRetryMs: integerInRange(source.rateLimitRetryMs, 20, 3600000, DEFAULT_RATE_LIMIT_RETRY_MS),
		stderrLog: source.stderrLog !== false,
		githubServer: typeof source.githubServer === 'string' && source.githubServer.trim() !== '' ? source.githubServer.trim() : DEFAULT_GITHUB_SERVER,
		githubWatchMs: integerInRange(source.githubWatchMs, 20, 3600000, DEFAULT_GITHUB_WATCH_MS),
		/** Tests replace the sign-in reader; the Host reads the files below. */
		readGitHubSignIn: typeof source.readGitHubSignIn === 'function' ? source.readGitHubSignIn : readGitHubSignIn,
	};
}

/**
 * The person's GitHub sign-in, as git-workspace and the gate keep it: a token
 * in the Host environment wins, then `$DSH_HOME/git-workspace/github.json`.
 * Read on every use, because the gate rewrites the file when it refreshes the
 * token.
 * @returns `{ token, login }`; an empty token when nobody signed in.
 */
async function readGitHubSignIn() {
	const fromEnv = (process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '').trim();
	if (fromEnv !== '') return { token: fromEnv, login: '' };
	const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
	try {
		const record = JSON.parse(await readFile(join(home, 'git-workspace', 'github.json'), 'utf8'));
		const token = typeof record?.token === 'string' ? record.token.trim() : '';
		return { token, login: token !== '' && typeof record?.login === 'string' ? record.login : '' };
	} catch {
		return { token: '', login: '' };
	}
}

/**
 * @param token - a secret.
 * @returns a short digest that tells two tokens apart without keeping either.
 */
function tokenKey(token) {
	return token === '' ? '' : createHash('sha256').update(token).digest('hex').slice(0, 16);
}

/**
 * The built-in GitHub connector: the official GitHub MCP server over stdio,
 * signed in with the person's GitHub sign-in.
 * @param command - path of the server binary.
 * @returns a stored connector.
 */
export function githubConnector(command = DEFAULT_GITHUB_SERVER) {
	const now = new Date().toISOString();
	return {
		id: randomUUID(),
		name: 'github',
		transport: 'stdio',
		command,
		args: ['stdio'],
		env: { GITHUB_TOOLSETS: DEFAULT_GITHUB_TOOLSETS },
		cwd: '',
		url: '',
		headers: {},
		auth: GITHUB_AUTH,
		oauthScopes: [],
		enabled: true,
		toolCallTimeoutMs: DEFAULT_TOOL_CALL_TIMEOUT_MS,
		createdAt: now,
		updatedAt: now,
	};
}

/**
 * Replace every value in a secret map with the mask sentinel.
 * @param map - stored env or header map.
 * @returns a same-key map of masks.
 */
function masked(map) {
	return Object.fromEntries(Object.keys(map).map((key) => [key, SECRET_MASK]));
}

/**
 * Merge a browser-submitted secret map over the stored one, resolving masks.
 * @param existing - stored map (may be empty).
 * @param incoming - submitted map.
 * @param label - field name used in validation messages.
 * @returns the merged map with real values restored for masked keys.
 */
function mergeSecretMap(existing, incoming, label) {
	if (!isPlainObject(incoming)) throw new RouteError(`${label} must be an object of string values.`);
	const entries = Object.entries(incoming);
	if (entries.length > MAX_MAP_KEYS) throw new RouteError(`${label} accepts at most ${MAX_MAP_KEYS} entries.`);
	const merged = {};
	for (const [key, value] of entries) {
		if (typeof value !== 'string') throw new RouteError(`${label}.${key} must be a string.`);
		if (value.length > MAX_VALUE_CHARS) throw new RouteError(`${label}.${key} exceeds ${MAX_VALUE_CHARS} characters.`);
		if (value === SECRET_MASK) merged[key] = Object.hasOwn(existing, key) ? existing[key] : '';
		else merged[key] = value;
	}
	return merged;
}

/**
 * Rebuild one connector from stored JSON, dropping entries this build cannot
 * understand instead of failing the whole registry.
 * @param raw - one element of `connectors`.
 * @returns a normalized connector, or undefined when unusable.
 */
function sanitizeStored(raw) {
	if (!isPlainObject(raw)) return undefined;
	const name = typeof raw.name === 'string' ? raw.name.trim() : '';
	if (!SERVER_NAME_PATTERN.test(name)) return undefined;
	if (raw.transport !== 'stdio' && raw.transport !== 'streamable-http') return undefined;
	const args = Array.isArray(raw.args) ? raw.args.filter((arg) => typeof arg === 'string') : [];
	const command = typeof raw.command === 'string' ? raw.command : '';
	const url = typeof raw.url === 'string' ? raw.url : '';
	if (raw.transport === 'stdio' && command.trim() === '') return undefined;
	if (raw.transport === 'streamable-http') {
		try {
			const parsed = new URL(url);
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
		} catch {
			return undefined;
		}
	}
	const env = isPlainObject(raw.env)
		? Object.fromEntries(Object.entries(raw.env).filter(([, value]) => typeof value === 'string'))
		: {};
	const headers = isPlainObject(raw.headers)
		? Object.fromEntries(Object.entries(raw.headers).filter(([, value]) => typeof value === 'string'))
		: {};
	let auth = raw.auth === 'oauth' && raw.transport === 'streamable-http' ? 'oauth' : 'none';
	if (raw.auth === GITHUB_AUTH) auth = GITHUB_AUTH;
	const oauthScopes = Array.isArray(raw.oauthScopes)
		? raw.oauthScopes
			.filter((scope) => typeof scope === 'string' && scope.trim() !== '')
			.map((scope) => scope.trim())
			.slice(0, OAUTH_MAX_SCOPES)
		: [];
	const now = new Date().toISOString();
	return {
		id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : randomUUID(),
		name,
		transport: raw.transport,
		command,
		args,
		env,
		cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
		url,
		headers,
		auth,
		oauthScopes,
		enabled: raw.enabled !== false,
		toolCallTimeoutMs: integerInRange(raw.toolCallTimeoutMs, MIN_TOOL_CALL_TIMEOUT_MS, MAX_TOOL_CALL_TIMEOUT_MS, DEFAULT_TOOL_CALL_TIMEOUT_MS),
		createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
		updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
	};
}

/**
 * Build the candidate connector from a request body and an optional existing
 * record. Omitted fields keep the existing value; for a create the defaults
 * apply.
 * @param body - parsed JSON request body.
 * @param existing - stored connector for updates, undefined for creates.
 * @returns the merged candidate, not yet validated.
 */
function candidateFrom(body, existing) {
	if (!isPlainObject(body)) throw new RouteError('Request body must be a JSON object.');
	const now = new Date().toISOString();
	const base = existing ?? {
		id: randomUUID(),
		name: '',
		transport: undefined,
		command: '',
		args: [],
		env: {},
		cwd: '',
		url: '',
		headers: {},
		auth: 'none',
		oauthScopes: [],
		enabled: true,
		toolCallTimeoutMs: DEFAULT_TOOL_CALL_TIMEOUT_MS,
		createdAt: now,
	};
	const pick = (field) => (body[field] === undefined ? base[field] : body[field]);
	return {
		id: base.id,
		name: pick('name'),
		transport: pick('transport'),
		command: pick('command'),
		args: pick('args'),
		env: body.env === undefined ? base.env : mergeSecretMap(base.env, body.env, 'env'),
		cwd: pick('cwd'),
		url: pick('url'),
		headers: body.headers === undefined ? base.headers : mergeSecretMap(base.headers, body.headers, 'headers'),
		auth: pick('auth'),
		oauthScopes: pick('oauthScopes'),
		enabled: pick('enabled'),
		toolCallTimeoutMs: pick('toolCallTimeoutMs'),
		createdAt: base.createdAt,
		updatedAt: now,
	};
}

/**
 * Validate and normalize a candidate connector in place.
 * @param candidate - merged connector.
 * @param connectors - every stored connector, used for name uniqueness.
 * @returns the same candidate, normalized.
 */
function validateCandidate(candidate, connectors) {
	const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
	if (!SERVER_NAME_PATTERN.test(name)) {
		throw new RouteError('name must be 1-32 characters from A-Z, a-z, 0-9, "_" and "-" (it is the MCP tool namespace).');
	}
	if (connectors.some((other) => other.name === name && other.id !== candidate.id)) {
		throw new RouteError(`A connector named "${name}" already exists.`, 409);
	}
	candidate.name = name;
	if (candidate.transport !== 'stdio' && candidate.transport !== 'streamable-http') {
		throw new RouteError('transport must be "stdio" or "streamable-http".');
	}
	if (candidate.auth !== 'none' && candidate.auth !== 'oauth' && candidate.auth !== GITHUB_AUTH) {
		throw new RouteError('auth must be "none", "oauth" or "github".');
	}
	if (candidate.transport === 'stdio' && candidate.auth === 'oauth') {
		throw new RouteError('auth "oauth" is only supported for streamable-http transports.');
	}
	if (!Array.isArray(candidate.oauthScopes)) throw new RouteError('oauthScopes must be an array of strings.');
	if (candidate.oauthScopes.length > OAUTH_MAX_SCOPES) {
		throw new RouteError(`oauthScopes accepts at most ${OAUTH_MAX_SCOPES} entries.`);
	}
	const scopes = [];
	for (const scope of candidate.oauthScopes) {
		if (typeof scope !== 'string') throw new RouteError('oauthScopes must be an array of strings.');
		const trimmed = scope.trim();
		if (trimmed === '' || trimmed.length > OAUTH_SCOPE_CHARS) {
			throw new RouteError(`each OAuth scope must be 1-${OAUTH_SCOPE_CHARS} characters.`);
		}
		if (/\s/.test(trimmed)) throw new RouteError(`OAuth scope "${trimmed}" must not contain whitespace.`);
		if (!scopes.includes(trimmed)) scopes.push(trimmed);
	}
	candidate.oauthScopes = scopes;
	if (typeof candidate.enabled !== 'boolean') throw new RouteError('enabled must be a boolean.');
	if (!Number.isInteger(candidate.toolCallTimeoutMs)
		|| candidate.toolCallTimeoutMs < MIN_TOOL_CALL_TIMEOUT_MS
		|| candidate.toolCallTimeoutMs > MAX_TOOL_CALL_TIMEOUT_MS) {
		throw new RouteError(`toolCallTimeoutMs must be an integer between ${MIN_TOOL_CALL_TIMEOUT_MS} and ${MAX_TOOL_CALL_TIMEOUT_MS}.`);
	}

	if (typeof candidate.command !== 'string') throw new RouteError('command must be a string.');
	if (candidate.command.length > MAX_COMMAND_CHARS) throw new RouteError(`command exceeds ${MAX_COMMAND_CHARS} characters.`);
	if (candidate.transport === 'stdio' && candidate.command.trim() === '') {
		throw new RouteError('command is required for stdio transports (the executable to spawn).');
	}
	if (!Array.isArray(candidate.args)) throw new RouteError('args must be an array of strings.');
	if (candidate.args.length > MAX_ARGS) throw new RouteError(`args accepts at most ${MAX_ARGS} entries.`);
	for (const arg of candidate.args) {
		if (typeof arg !== 'string') throw new RouteError('args must be an array of strings.');
		if (arg.length > MAX_ARG_CHARS) throw new RouteError(`each argument must be at most ${MAX_ARG_CHARS} characters.`);
	}
	if (typeof candidate.cwd !== 'string') throw new RouteError('cwd must be a string.');
	if (candidate.cwd.length > MAX_PATH_CHARS) throw new RouteError(`cwd exceeds ${MAX_PATH_CHARS} characters.`);
	if (candidate.cwd !== '') {
		candidate.cwd = expandHome(candidate.cwd.trim());
		if (!candidate.cwd.startsWith('/')) throw new RouteError('cwd must be an absolute path (a leading "~" expands to the Host home).');
	}

	if (!isPlainObject(candidate.env)) throw new RouteError('env must be an object of string values.');
	for (const [key, value] of Object.entries(candidate.env)) {
		if (!ENV_KEY_PATTERN.test(key)) throw new RouteError(`env key "${key}" must match A-Z, a-z, 0-9 and "_", not starting with a digit.`);
		if (typeof value !== 'string') throw new RouteError(`env.${key} must be a string.`);
		if (value.length > MAX_VALUE_CHARS) throw new RouteError(`env.${key} exceeds ${MAX_VALUE_CHARS} characters.`);
	}

	if (typeof candidate.url !== 'string') throw new RouteError('url must be a string.');
	if (candidate.transport === 'streamable-http') {
		const url = candidate.url.trim();
		if (url === '') throw new RouteError('url is required for streamable-http transports.');
		let parsed;
		try {
			parsed = new URL(url);
		} catch {
			throw new RouteError('url must be an absolute http:// or https:// URL.');
		}
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			throw new RouteError('url must use http:// or https://.');
		}
		candidate.url = url;
	} else if (candidate.url.length > MAX_PATH_CHARS) {
		throw new RouteError(`url exceeds ${MAX_PATH_CHARS} characters.`);
	}

	if (!isPlainObject(candidate.headers)) throw new RouteError('headers must be an object of string values.');
	for (const [key, value] of Object.entries(candidate.headers)) {
		if (!HEADER_NAME_PATTERN.test(key)) throw new RouteError(`header name "${key}" is not a valid HTTP header name.`);
		if (typeof value !== 'string') throw new RouteError(`headers.${key} must be a string.`);
		if (value.length > MAX_VALUE_CHARS) throw new RouteError(`headers.${key} exceeds ${MAX_VALUE_CHARS} characters.`);
	}

	return candidate;
}

/**
 * Identity used to decide whether a running connector still matches its stored
 * configuration. Secret values participate; the fingerprint never leaves the Host.
 * @param connector - stored connector.
 * @returns a stable string.
 */
function fingerprint(connector) {
	return JSON.stringify([
		connector.name,
		connector.transport,
		connector.command,
		connector.args,
		connector.env,
		connector.cwd,
		connector.url,
		connector.headers,
		connector.auth,
		connector.oauthScopes,
		connector.toolCallTimeoutMs,
	]);
}

/**
 * Translate one connector into the config of a child `@deepseek-ai/dsh-mcp-client`
 * fork.
 * @param connector - stored connector.
 * @param headers - request headers to use; defaults to the stored ones (the
 *   supervisor adds the OAuth bearer token here).
 * @returns the bridge config.
 */
function bridgeConfig(connector, headers = connector.headers, env = connector.env) {
	const config = {
		serverName: connector.name,
		transport: connector.transport,
		toolCallTimeoutMs: connector.toolCallTimeoutMs,
		failOnStartupError: true,
	};
	if (connector.transport === 'stdio') {
		config.command = connector.command;
		config.args = connector.args;
		if (Object.keys(env).length > 0) config.env = env;
		if (connector.cwd !== '') config.cwd = connector.cwd;
	} else {
		config.url = connector.url;
		if (Object.keys(headers).length > 0) config.headers = headers;
	}
	return config;
}

/**
 * Create the persisted registry. Reads and writes are atomic; the directory and
 * file modes are re-asserted on every write so a restored volume cannot widen
 * them.
 * @param ctx - Host plugin context (used for diagnostics).
 * @returns the registry handle.
 */
function createStore(ctx) {
	const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
	const directory = join(home, 'mcp-connectors');
	const file = join(directory, 'connectors.json');
	let connectors = [];
	let loaded = false;

	/**
	 * Log a diagnostic without letting a missing logger break the Host half.
	 * @param message - text to log.
	 */
	function warn(message) {
		try {
			ctx.logger?.warn?.(`mcp-connectors: ${message}`);
		} catch {
			// Logger is optional outside the Harness (tests).
		}
	}

	/**
	 * Load the registry from disk, dropping unusable entries.
	 * @returns the stored connectors.
	 */
	async function load() {
		loaded = true;
		let text;
		try {
			text = await readFile(file, 'utf8');
		} catch (error) {
			if (error?.code !== 'ENOENT') warn(`could not read ${file}: ${messageOf(error)}`);
			connectors = [];
			return connectors;
		}
		let data;
		try {
			data = JSON.parse(text);
		} catch (error) {
			warn(`ignoring invalid JSON in ${file}: ${messageOf(error)}`);
			connectors = [];
			return connectors;
		}
		const rawList = Array.isArray(data?.connectors) ? data.connectors : [];
		const seenIds = new Set();
		const seenNames = new Set();
		const accepted = [];
		for (const raw of rawList) {
			const connector = sanitizeStored(raw);
			if (connector === undefined) {
				warn('ignored one invalid stored connector entry');
				continue;
			}
			if (seenIds.has(connector.id) || seenNames.has(connector.name)) {
				warn(`ignored duplicate stored connector "${connector.name}"`);
				continue;
			}
			seenIds.add(connector.id);
			seenNames.add(connector.name);
			accepted.push(connector);
		}
		connectors = accepted.slice(0, MAX_CONNECTORS);
		return connectors;
	}

	/**
	 * Persist the current connector list atomically with tight permissions.
	 * @returns a promise settling when the rename completed.
	 */
	async function save() {
		const payload = `${JSON.stringify({ version: REGISTRY_VERSION, connectors }, null, 2)}\n`;
		await mkdir(directory, { recursive: true, mode: 0o700 });
		await chmod(directory, 0o700).catch(() => {});
		const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
		await writeFile(temporary, payload, { mode: 0o600 });
		await rename(temporary, file);
		await chmod(file, 0o600).catch(() => {});
	}

	return {
		directory,
		file,
		load,
		/** @returns the live connector list (internal representation). */
		list: () => connectors,
		/**
		 * @param id - connector id.
		 * @returns the stored connector or undefined.
		 */
		find: (id) => connectors.find((connector) => connector.id === id),
		/**
		 * Append a connector and persist.
		 * @param connector - validated connector.
		 */
		async insert(connector) {
			connectors.push(connector);
			await save();
		},
		/**
		 * Replace a connector by id and persist.
		 * @param connector - validated connector with an existing id.
		 */
		async replace(connector) {
			const index = connectors.findIndex((other) => other.id === connector.id);
			if (index >= 0) connectors[index] = connector;
			await save();
		},
		/**
		 * Remove a connector and persist.
		 * @param id - connector id.
		 */
		async remove(id) {
			connectors = connectors.filter((connector) => connector.id !== id);
			await save();
		},
		/** @returns whether load() has run. */
		get loaded() {
			return loaded;
		},
	};
}

/**
 * Create the persisted OAuth store: dynamic client registrations and token sets
 * keyed by connector id, at `$DSH_HOME/mcp-connectors/oauth.json` (0600, atomic
 * writes). Tokens never leave the Host.
 * @param ctx - Host plugin context (used for diagnostics).
 * @returns the store handle.
 */
function createOAuthStore(ctx) {
	const home = process.env.DSH_HOME ?? join(homedir(), '.dsh');
	const directory = join(home, 'mcp-connectors');
	const file = join(directory, 'oauth.json');
	let clients = {};
	let tokens = {};

	/**
	 * @param message - diagnostic text.
	 */
	function warn(message) {
		try {
			ctx.logger?.warn?.(`mcp-connectors: ${message}`);
		} catch {
			// Logger is optional outside the Harness (tests).
		}
	}

	/**
	 * Load clients and tokens from disk, dropping unusable entries.
	 */
	async function load() {
		let text;
		try {
			text = await readFile(file, 'utf8');
		} catch (error) {
			if (error?.code !== 'ENOENT') warn(`could not read ${file}: ${messageOf(error)}`);
			clients = {};
			tokens = {};
			return;
		}
		let data;
		try {
			data = JSON.parse(text);
		} catch (error) {
			warn(`ignoring invalid JSON in ${file}: ${messageOf(error)}`);
			clients = {};
			tokens = {};
			return;
		}
		const acceptedClients = {};
		if (isPlainObject(data?.clients)) {
			for (const [id, client] of Object.entries(data.clients)) {
				if (!isPlainObject(client)) continue;
				if (typeof client.clientId !== 'string' || typeof client.tokenEndpoint !== 'string') continue;
				acceptedClients[id] = {
					clientId: client.clientId,
					clientSecret: typeof client.clientSecret === 'string' ? client.clientSecret : null,
					tokenEndpointAuthMethod: typeof client.tokenEndpointAuthMethod === 'string' ? client.tokenEndpointAuthMethod : 'none',
					redirectUri: typeof client.redirectUri === 'string' ? client.redirectUri : '',
					issuer: typeof client.issuer === 'string' ? client.issuer : '',
					authorizationEndpoint: typeof client.authorizationEndpoint === 'string' ? client.authorizationEndpoint : '',
					tokenEndpoint: client.tokenEndpoint,
					registrationEndpoint: typeof client.registrationEndpoint === 'string' ? client.registrationEndpoint : null,
					resource: typeof client.resource === 'string' ? client.resource : '',
					scopes: Array.isArray(client.scopes) ? client.scopes.filter((scope) => typeof scope === 'string') : [],
					registeredAt: typeof client.registeredAt === 'string' ? client.registeredAt : new Date().toISOString(),
				};
			}
		}
		const acceptedTokens = {};
		if (isPlainObject(data?.tokens)) {
			for (const [id, record] of Object.entries(data.tokens)) {
				if (!isPlainObject(record)) continue;
				if (typeof record.accessToken !== 'string' || record.accessToken === '') continue;
				acceptedTokens[id] = {
					accessToken: record.accessToken,
					refreshToken: typeof record.refreshToken === 'string' ? record.refreshToken : null,
					tokenType: typeof record.tokenType === 'string' ? record.tokenType : 'Bearer',
					scope: typeof record.scope === 'string' ? record.scope : null,
					expiresAt: Number.isFinite(record.expiresAt) ? record.expiresAt : null,
					obtainedAt: typeof record.obtainedAt === 'string' ? record.obtainedAt : new Date().toISOString(),
				};
			}
		}
		clients = acceptedClients;
		tokens = acceptedTokens;
	}

	/**
	 * Persist the OAuth store atomically with tight permissions.
	 * @returns a promise settling when the rename completed.
	 */
	async function save() {
		const payload = `${JSON.stringify({ version: OAUTH_STORE_VERSION, clients, tokens }, null, 2)}\n`;
		await mkdir(directory, { recursive: true, mode: 0o700 });
		await chmod(directory, 0o700).catch(() => {});
		const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
		await writeFile(temporary, payload, { mode: 0o600 });
		await rename(temporary, file);
		await chmod(file, 0o600).catch(() => {});
	}

	return {
		directory,
		file,
		load,
		/** @param id - connector id. @returns the registered client or undefined. */
		client: (id) => clients[id],
		/**
		 * @param id - connector id.
		 * @param client - registered client record.
		 */
		async setClient(id, client) {
			clients[id] = client;
			await save();
		},
		/** @param id - connector id. @returns the token record or undefined. */
		tokens: (id) => tokens[id],
		/**
		 * @param id - connector id.
		 * @param record - token record.
		 */
		async setTokens(id, record) {
			tokens[id] = record;
			await save();
		},
		/** @param id - connector id. Clears tokens but keeps the client registration. */
		async clearTokens(id) {
			delete tokens[id];
			await save();
		},
		/** @param id - connector id. Removes client registration and tokens. */
		async forget(id) {
			delete clients[id];
			delete tokens[id];
			await save();
		},
	};
}

/**
 * One HTTP request against an authorization server, with a timeout and JSON
 * decoding. Network failures become route errors; HTTP failures are returned so
 * callers can interpret them.
 * @param url - absolute URL.
 * @param init - Fetch init.
 * @returns the status, decoded body, and headers.
 */
async function oauthRequest(url, init) {
	let response;
	try {
		response = await fetch(url, { ...init, redirect: 'follow', signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS) });
	} catch (error) {
		throw new RouteError(`Could not reach ${url}: ${messageOf(error)}`, 502);
	}
	const text = await response.text().catch(() => '');
	let body = null;
	try {
		body = text === '' ? null : JSON.parse(text);
	} catch {
		body = text;
	}
	return { ok: response.ok, status: response.status, body, headers: response.headers };
}

/**
 * Discover the protected-resource metadata and authorization-server metadata for
 * one connector, following the MCP authorization rules (WWW-Authenticate
 * resource_metadata first, then the well-known fallback).
 * @param connector - streamable-http connector with `auth: 'oauth'`.
 * @returns the discovered endpoints and advertised scopes.
 */
async function discoverOAuth(connector) {
	const url = new URL(connector.url);
	let metadataUrl = null;
	const probeBody = JSON.stringify({
		jsonrpc: '2.0',
		id: 1,
		method: 'initialize',
		params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-connectors', version: '1.0.0' } },
	});
	const probe = await oauthRequest(connector.url, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
		body: probeBody,
	});
	if (probe.status === 401) {
		const header = probe.headers.get('www-authenticate') ?? '';
		const quoted = /resource_metadata="([^"]+)"/i.exec(header);
		const bare = /resource_metadata=([^\s,]+)/i.exec(header);
		if (quoted !== null) metadataUrl = quoted[1];
		else if (bare !== null) metadataUrl = bare[1];
	}
	if (metadataUrl === null) {
		metadataUrl = new URL(`/.well-known/oauth-protected-resource${url.pathname}`, url.origin).toString();
	}
	const metadata = await oauthRequest(metadataUrl, { headers: { accept: 'application/json' } });
	if (!metadata.ok || !isPlainObject(metadata.body)) {
		throw new RouteError(`Could not read OAuth resource metadata from ${metadataUrl} (HTTP ${metadata.status}).`, 502);
	}
	const issuers = Array.isArray(metadata.body.authorization_servers)
		? metadata.body.authorization_servers.filter((issuer) => typeof issuer === 'string')
		: [];
	if (issuers.length === 0) throw new RouteError('The MCP server did not advertise an OAuth authorization server.', 502);
	const issuer = issuers[0];
	const asUrl = new URL('.well-known/oauth-authorization-server', issuer.endsWith('/') ? issuer : `${issuer}/`).toString();
	const as = await oauthRequest(asUrl, { headers: { accept: 'application/json' } });
	if (!as.ok || !isPlainObject(as.body)) {
		throw new RouteError(`Could not read authorization server metadata from ${asUrl} (HTTP ${as.status}).`, 502);
	}
	if (typeof as.body.authorization_endpoint !== 'string' || typeof as.body.token_endpoint !== 'string') {
		throw new RouteError(`Authorization server metadata at ${asUrl} is missing the authorize or token endpoint.`, 502);
	}
	return {
		issuer,
		authorizationEndpoint: as.body.authorization_endpoint,
		tokenEndpoint: as.body.token_endpoint,
		registrationEndpoint: typeof as.body.registration_endpoint === 'string' ? as.body.registration_endpoint : null,
		scopesSupported: Array.isArray(metadata.body.scopes_supported)
			? metadata.body.scopes_supported.filter((scope) => typeof scope === 'string')
			: [],
		resource: typeof metadata.body.resource === 'string' ? metadata.body.resource : connector.url,
	};
}

/**
 * Register this Host as a public OAuth client through dynamic client
 * registration, or explain why the authorization server refused.
 * @param discovered - discovery result.
 * @param redirectUri - callback URI the browser will land on.
 * @param scopes - scopes to request.
 * @returns the client record to persist.
 */
async function registerOAuthClient(discovered, redirectUri, scopes) {
	if (discovered.registrationEndpoint === null) {
		throw new RouteError('The authorization server does not support dynamic client registration; use a static Authorization header instead.', 502);
	}
	const payload = {
		client_name: OAUTH_CLIENT_NAME,
		redirect_uris: [redirectUri],
		grant_types: ['authorization_code', 'refresh_token'],
		response_types: ['code'],
		token_endpoint_auth_method: 'none',
	};
	if (scopes.length > 0) payload.scope = scopes.join(' ');
	const result = await oauthRequest(discovered.registrationEndpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify(payload),
	});
	const detail = isPlainObject(result.body)
		? result.body.error_description ?? result.body.error ?? ''
		: '';
	if (!result.ok || !isPlainObject(result.body) || typeof result.body.client_id !== 'string') {
		if (isPlainObject(result.body) && result.body.error === 'invalid_redirect_uri') {
			throw new RouteError(`The authorization server rejected the redirect URI ${redirectUri}. Add it to that server's allowed redirect URIs.`, 502);
		}
		throw new RouteError(`Client registration failed at ${discovered.registrationEndpoint}: ${detail !== '' ? detail : `HTTP ${result.status}`}`, 502);
	}
	return {
		clientId: result.body.client_id,
		clientSecret: typeof result.body.client_secret === 'string' ? result.body.client_secret : null,
		tokenEndpointAuthMethod: typeof result.body.token_endpoint_auth_method === 'string' ? result.body.token_endpoint_auth_method : 'none',
		redirectUri,
		issuer: discovered.issuer,
		authorizationEndpoint: discovered.authorizationEndpoint,
		tokenEndpoint: discovered.tokenEndpoint,
		registrationEndpoint: discovered.registrationEndpoint,
		resource: discovered.resource,
		scopes,
		registeredAt: new Date().toISOString(),
	};
}

/**
 * @param body - token endpoint response body.
 * @returns the normalized token record.
 */
function tokenRecord(body) {
	let expiresIn = null;
	if (Number.isFinite(body?.expires_in)) expiresIn = body.expires_in;
	else if (typeof body?.expires_in === 'string' && /^\d+$/.test(body.expires_in)) expiresIn = Number(body.expires_in);
	return {
		accessToken: body.access_token,
		refreshToken: typeof body?.refresh_token === 'string' ? body.refresh_token : null,
		tokenType: typeof body?.token_type === 'string' ? body.token_type : 'Bearer',
		scope: typeof body?.scope === 'string' ? body.scope : null,
		expiresAt: expiresIn === null ? null : Date.now() + expiresIn * 1000,
		obtainedAt: new Date().toISOString(),
	};
}

/**
 * Exchange an authorization code for tokens.
 * @param client - registered client.
 * @param code - authorization code.
 * @param verifier - PKCE code verifier.
 * @returns the token record.
 */
async function exchangeOAuthCode(client, code, verifier) {
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		code,
		redirect_uri: client.redirectUri,
		client_id: client.clientId,
		code_verifier: verifier,
	});
	if (client.clientSecret !== null) body.set('client_secret', client.clientSecret);
	if (client.resource !== '') body.set('resource', client.resource);
	const result = await oauthRequest(client.tokenEndpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
		body: body.toString(),
	});
	if (!result.ok || !isPlainObject(result.body) || typeof result.body.access_token !== 'string') {
		const detail = isPlainObject(result.body) ? result.body.error_description ?? result.body.error ?? '' : '';
		throw new RouteError(`Token exchange failed: ${detail !== '' ? detail : `HTTP ${result.status}`}`, 502);
	}
	return tokenRecord(result.body);
}

/**
 * Refresh the access token with the stored refresh token.
 * @param oauthStore - OAuth store.
 * @param connector - connector whose tokens should be refreshed.
 * @returns the refreshed token record.
 */
async function refreshOAuthToken(oauthStore, connector) {
	const client = oauthStore.client(connector.id);
	const tokens = oauthStore.tokens(connector.id);
	if (client === undefined || tokens === undefined || tokens.refreshToken === null) {
		throw new AuthorizationRequired('Authorization required: click Authorize to sign in.');
	}
	const body = new URLSearchParams({
		grant_type: 'refresh_token',
		refresh_token: tokens.refreshToken,
		client_id: client.clientId,
	});
	if (client.clientSecret !== null) body.set('client_secret', client.clientSecret);
	if (client.resource !== '') body.set('resource', client.resource);
	const result = await oauthRequest(client.tokenEndpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
		body: body.toString(),
	});
	if (!result.ok) {
		if (result.status === 400 || result.status === 401) {
			throw new AuthorizationRequired('The authorization expired; click Authorize to sign in again.');
		}
		throw new RouteError(`Token refresh failed at ${client.tokenEndpoint} (HTTP ${result.status}).`, 502);
	}
	if (!isPlainObject(result.body) || typeof result.body.access_token !== 'string') {
		throw new RouteError('Token refresh response did not contain an access token.', 502);
	}
	const next = tokenRecord(result.body);
	if (next.refreshToken === null) next.refreshToken = tokens.refreshToken;
	await oauthStore.setTokens(connector.id, next);
	return next;
}

/**
 * Return a usable access token, refreshing it shortly before expiry.
 * @param oauthStore - OAuth store.
 * @param connector - connector with `auth: 'oauth'`.
 * @returns the access token, or null when the operator must authorize again.
 */
async function ensureAccessToken(oauthStore, connector) {
	const tokens = oauthStore.tokens(connector.id);
	if (tokens === undefined) return null;
	if (tokens.expiresAt === null || Date.now() < tokens.expiresAt - OAUTH_REFRESH_SKEW_MS) return tokens.accessToken;
	try {
		const next = await refreshOAuthToken(oauthStore, connector);
		return next.accessToken;
	} catch (error) {
		if (error instanceof AuthorizationRequired) return null;
		throw error;
	}
}

/**
 * Create the OAuth flow controller: discovery, dynamic client registration,
 * PKCE authorization URLs, callback token exchange, and disconnect. Pending
 * flows are in memory; a Host restart mid-flow simply requires clicking
 * Authorize again.
 * @param ctx - Host plugin context.
 * @param store - connector registry.
 * @param oauthStore - OAuth store.
 * @param supervisor - connector supervisor (reconciled after a token lands).
 * @returns the flow handle.
 */
function createOAuthFlows(ctx, store, oauthStore, supervisor) {
	/** @type {Map<string, { connectorId: string, verifier: string, redirectUri: string, createdAt: number }>} */
	const pending = new Map();

	/**
	 * @param origin - browser origin, e.g. `https://vertex.example.com`.
	 * @returns the callback URI registered with the authorization server.
	 */
	function redirectUriFor(origin) {
		return `${origin}${OAUTH_CALLBACK_PATH}`;
	}

	/**
	 * Drop stale pending flows.
	 */
	function prunePending() {
		const now = Date.now();
		for (const [state, flow] of pending) {
			if (now - flow.createdAt > OAUTH_PENDING_TTL_MS) pending.delete(state);
		}
	}

	/**
	 * Begin an authorization flow for one connector.
	 * @param connector - stored connector with `auth: 'oauth'`.
	 * @param origin - browser origin from the management UI.
	 * @returns the authorization URL and the redirect URI.
	 */
	async function start(connector, origin) {
		prunePending();
		const redirectUri = redirectUriFor(origin);
		const discovered = await discoverOAuth(connector);
		const scopes = connector.oauthScopes.length > 0 ? connector.oauthScopes : discovered.scopesSupported.slice(0, OAUTH_MAX_SCOPES);
		let client = oauthStore.client(connector.id);
		if (client === undefined || client.redirectUri !== redirectUri) {
			client = await registerOAuthClient(discovered, redirectUri, scopes);
			await oauthStore.setClient(connector.id, client);
		}
		const verifier = randomBytes(32).toString('base64url');
		const challenge = createHash('sha256').update(verifier).digest('base64url');
		const state = randomBytes(24).toString('base64url');
		pending.set(state, { connectorId: connector.id, verifier, redirectUri, createdAt: Date.now() });
		const url = new URL(client.authorizationEndpoint);
		url.searchParams.set('response_type', 'code');
		url.searchParams.set('client_id', client.clientId);
		url.searchParams.set('redirect_uri', redirectUri);
		url.searchParams.set('code_challenge', challenge);
		url.searchParams.set('code_challenge_method', 'S256');
		url.searchParams.set('state', state);
		if (scopes.length > 0) url.searchParams.set('scope', scopes.join(' '));
		url.searchParams.set('resource', client.resource !== '' ? client.resource : connector.url);
		return { authorizationUrl: url.toString(), redirectUri };
	}

	/**
	 * Complete an authorization flow from the callback query parameters.
	 * @param params - callback query parameters.
	 * @returns the connector name that was authorized.
	 */
	async function finish(params) {
		const error = params.get('error');
		if (error !== null && error !== '') {
			throw new RouteError(`Authorization failed: ${params.get('error_description') ?? error}`);
		}
		const state = params.get('state') ?? '';
		const code = params.get('code') ?? '';
		if (state === '' || code === '') throw new RouteError('The authorization callback is missing its code or state.');
		const flow = pending.get(state);
		if (flow === undefined) throw new RouteError('Unknown or expired authorization state; click Authorize again.');
		pending.delete(state);
		const connector = store.find(flow.connectorId);
		if (connector === undefined) throw new RouteError('The connector was deleted while authorizing.');
		const client = oauthStore.client(connector.id);
		if (client === undefined) throw new RouteError('The client registration disappeared; click Authorize again.');
		const tokens = await exchangeOAuthCode(client, code, flow.verifier);
		await oauthStore.setTokens(connector.id, tokens);
		const record = supervisor.adopt(connector);
		void supervisor.restart(record);
		return connector.name;
	}

	/**
	 * Forget the tokens for one connector (the client registration is kept).
	 * @param connector - stored connector.
	 */
	async function disconnect(connector) {
		await oauthStore.clearTokens(connector.id);
	}

	/**
	 * Answer the raw webServer callback request.
	 * @param req - incoming request.
	 * @param res - server response.
	 * @returns a promise settling when the response was written.
	 */
	async function handleCallback(req, res) {
		const url = new URL(req.url ?? OAUTH_CALLBACK_PATH, 'http://localhost');
		let status = 200;
		let title = 'Connected';
		let message = 'The connector is authorized. This window can be closed.';
		try {
			const name = await finish(url.searchParams);
			message = `“${name}” is authorized. This window can be closed.`;
		} catch (error) {
			status = error instanceof RouteError ? error.status : 500;
			title = 'Authorization failed';
			message = messageOf(error);
		}
		const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
body { font: 14px/1.5 system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; background: #f7f7f8; color: #1c1c1e; }
main { max-width: 32rem; padding: 2rem; text-align: center; }
h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
p { margin: 0 0 1rem; color: #555; }
a { color: #3b6fd4; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>${message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</p>
<a href="/">Back to the Harness</a>
</main>
<script>
setTimeout(() => { try { window.close(); } catch {} }, 1500);
</script>
</body>
</html>`;
		res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
		res.end(body);
	}

	return { start, finish, disconnect, handleCallback };
}

/**
 * Create the connector supervisor: it owns one child mcp-client fiber per
 * enabled connector, serializes start/stop transitions, retries failed
 * activations, refreshes OAuth tokens, and turns captured bridge log lines into
 * operator-visible error state.
 * @param ctx - Host plugin context.
 * @param settings - normalized plugin settings.
 * @param oauthStore - persisted OAuth clients and tokens.
 * @returns the supervisor handle.
 */
function createSupervisor(ctx, settings, oauthStore) {
	/** @type {Map<string, object>} live records keyed by connector id. */
	const records = new Map();
	let queue = Promise.resolve();
	let active = true;
	let clientPromise;
	let clientFailure;
	/** What the browser is told about the GitHub sign-in (never the token). */
	let githubSignIn = { signedIn: false, login: '' };
	let githubWatch = null;

	/**
	 * Read the GitHub sign-in and remember its public half.
	 * @returns `{ token, login }`.
	 */
	async function readGitHub() {
		let signIn;
		try {
			signIn = await settings.readGitHubSignIn();
		} catch {
			signIn = { token: '', login: '' };
		}
		const token = typeof signIn?.token === 'string' ? signIn.token : '';
		githubSignIn = { signedIn: token !== '', login: token !== '' && typeof signIn?.login === 'string' ? signIn.login : '' };
		return { token, login: githubSignIn.login };
	}

	/**
	 * Log through the Cordis logger when present.
	 * @param level - logger method name.
	 * @param message - text.
	 */
	function log(level, message) {
		try {
			ctx.logger?.[level]?.(`mcp-connectors: ${message}`);
		} catch {
			// Logger is optional outside the Harness (tests).
		}
		// The Harness logger does not reach the container's stdout, so connector
		// events (OAuth refreshes above all) are mirrored to stderr for `docker
		// logs`. Messages carry names and statuses, never tokens.
		if (settings.stderrLog) {
			try {
				process.stderr.write(`${new Date().toISOString()} mcp-connectors ${level}: ${message}\n`);
			} catch {
				// stderr may be closed; logging must never throw.
			}
		}
	}

	/**
	 * Resolve the shipped mcp-client bridge. The profile link is routed to the
	 * installation package by dsh-app-boot because this bundle declares it as a
	 * peer dependency; tests inject `settings.mcpClient` instead.
	 * @returns the module namespace.
	 */
	async function loadClient() {
		if (settings.mcpClient !== undefined) return settings.mcpClient;
		if (clientFailure !== undefined) throw clientFailure;
		clientPromise ??= import('@deepseek-ai/dsh-mcp-client');
		try {
			return await clientPromise;
		} catch (error) {
			clientFailure = error;
			throw error;
		}
	}

	/**
	 * Run one supervisor transition after every earlier transition settled.
	 * Failures are logged, never rethrown to the caller.
	 * @param task - async transition.
	 * @returns the task promise (for tests that want to await one transition).
	 */
	function enqueue(task) {
		const run = queue.then(task);
		queue = run.catch((error) => log('warn', `supervisor transition failed: ${messageOf(error)}`));
		return run;
	}

	/**
	 * Register or refresh the live record for one stored connector.
	 * @param connector - stored connector.
	 * @returns its record.
	 */
	function adopt(connector) {
		let record = records.get(connector.id);
		if (record === undefined) {
			record = {
				connector,
				fiber: null,
				fingerprint: '',
				state: connector.enabled ? 'configured' : 'disabled',
				error: null,
				lastError: null,
				retrying: false,
				attempts: 0,
				nextRetryAt: null,
				timer: null,
				oauthTimer: null,
				generation: 0,
			};
			records.set(connector.id, record);
		} else {
			record.connector = connector;
		}
		if (connector.enabled !== true) {
			record.state = 'disabled';
			record.retrying = false;
			clearTimer(record);
		}
		return record;
	}

	/**
	 * @param name - server name.
	 * @returns the tool names the bridge registered for that server.
	 */
	function toolsOf(name) {
		const prefix = `mcp__${name}__`;
		let schemas;
		try {
			schemas = toolSchemas(ctx.tools);
		} catch {
			return [];
		}
		const tools = [];
		for (const schema of schemas) {
			if (typeof schema?.name !== 'string' || !schema.name.startsWith(prefix)) continue;
			const description = typeof schema.description === 'string' ? schema.description : '';
			tools.push({ name: schema.name, description: description.length > 240 ? `${description.slice(0, 237)}...` : description });
		}
		return tools;
	}

	/**
	 * Describe one connector for the browser: configuration with masked secrets
	 * plus live status. Never includes a real secret.
	 * @param connector - stored connector.
	 * @returns the wire representation.
	 */
	function describe(connector) {
		const record = records.get(connector.id);
		const tools = connector.enabled ? toolsOf(connector.name) : [];
		let state;
		if (!connector.enabled) state = 'disabled';
		else if (record === undefined) state = 'configured';
		else if (record.state === 'error') state = 'error';
		else if (record.state === 'ready') state = 'ready';
		else if (record.state === 'connecting') state = 'connecting';
		else state = 'configured';
		const tokens = oauthStore.tokens(connector.id);
		return {
			id: connector.id,
			name: connector.name,
			transport: connector.transport,
			command: connector.command,
			args: connector.args,
			env: masked(connector.env),
			cwd: connector.cwd,
			url: connector.url,
			headers: masked(connector.headers),
			auth: connector.auth,
			oauthScopes: connector.oauthScopes,
			github: {
				enabled: connector.auth === GITHUB_AUTH,
				signedIn: connector.auth === GITHUB_AUTH && githubSignIn.signedIn,
				login: connector.auth === GITHUB_AUTH ? githubSignIn.login : '',
			},
			oauth: {
				enabled: connector.auth === 'oauth',
				connected: tokens !== undefined,
				expiresAt: tokens?.expiresAt === null || tokens?.expiresAt === undefined ? null : new Date(tokens.expiresAt).toISOString(),
				scopes: tokens?.scope === null || tokens?.scope === undefined ? connector.oauthScopes : tokens.scope.split(' '),
			},
			enabled: connector.enabled,
			toolCallTimeoutMs: connector.toolCallTimeoutMs,
			createdAt: connector.createdAt,
			updatedAt: connector.updatedAt,
			status: {
				state,
				tools,
				error: record === undefined ? null : record.error ?? record.lastError ?? null,
				retrying: record === undefined ? false : record.retrying === true,
				attempts: record === undefined ? 0 : record.attempts,
				nextRetryAt: record === undefined || record.retrying !== true || record.nextRetryAt === null ? null : new Date(record.nextRetryAt).toISOString(),
			},
		};
	}

	/**
	 * Clear a pending retry timer.
	 * @param record - live record.
	 */
	function clearTimer(record) {
		if (record.timer !== null) {
			clearTimeout(record.timer);
			record.timer = null;
		}
		record.nextRetryAt = null;
		if (record.oauthTimer !== null) {
			clearTimeout(record.oauthTimer);
			record.oauthTimer = null;
		}
	}

	/**
	 * Dispose the record's child fiber, if any.
	 * @param record - live record.
	 * @returns a promise settling when the child unloaded.
	 */
	async function disposeFiber(record) {
		const fiber = record.fiber;
		record.fiber = null;
		if (fiber === null) return;
		try {
			await fiber.dispose();
		} catch (error) {
			log('warn', `dispose failed for "${record.connector.name}": ${messageOf(error)}`);
		}
	}

	/**
	 * Stop a record and reset its transient state.
	 * @param record - live record.
	 * @returns a promise settling when stopped.
	 */
	async function stop(record) {
		record.generation += 1;
		clearTimer(record);
		record.retrying = false;
		record.error = null;
		record.lastError = null;
		await disposeFiber(record);
		record.state = record.connector.enabled ? 'configured' : 'disabled';
		record.fingerprint = '';
	}

	/**
	 * Schedule another activation attempt with capped exponential backoff
	 * (2 s doubling up to `retryMaxMs`, 5 min by default). A 429 answer waits at
	 * least `rateLimitRetryMs` (15 min by default).
	 * @param record - live record.
	 * @param status - HTTP status of the failure, when the server answered.
	 */
	function scheduleRetry(record, status) {
		if (!active || !record.connector.enabled) return;
		record.attempts += 1;
		const exponent = Math.min(record.attempts - 1, 30);
		let delay = Math.min(settings.retryInitialMs * 2 ** exponent, settings.retryMaxMs);
		if (status === 429) delay = Math.max(delay, settings.rateLimitRetryMs);
		record.retrying = true;
		record.nextRetryAt = Date.now() + delay;
		if (record.timer !== null) clearTimeout(record.timer);
		record.timer = setTimeout(() => {
			record.timer = null;
			record.nextRetryAt = null;
			void enqueue(async () => {
				if (!active || !record.connector.enabled || record.state !== 'error') return;
				await stop(record);
				await start(record);
			});
		}, delay);
	}

	/**
	 * Schedule a token refresh shortly before expiry and restart the connector
	 * with the fresh bearer token.
	 * @param record - live record.
	 * @param expiresAt - token expiry in epoch milliseconds.
	 */
	function scheduleOAuthRefresh(record, expiresAt) {
		if (!active || !record.connector.enabled) return;
		if (record.oauthTimer !== null) {
			clearTimeout(record.oauthTimer);
			record.oauthTimer = null;
		}
		// Without a refresh token there is nothing to renew early: wake at the
		// actual expiry, when the restart surfaces "Authorization required".
		const refreshable = (oauthStore.tokens(record.connector.id)?.refreshToken ?? null) !== null;
		const due = refreshable ? expiresAt - OAUTH_REFRESH_SKEW_MS : expiresAt;
		const wanted = Math.max(OAUTH_REFRESH_FLOOR_MS, due - Date.now());
		if (wanted > MAX_TIMER_DELAY_MS) {
			// Far-off expiry (a token valid for months): re-arm in steps rather
			// than hand setTimeout a delay it would treat as 1 ms.
			record.oauthTimer = setTimeout(() => {
				record.oauthTimer = null;
				scheduleOAuthRefresh(record, expiresAt);
			}, MAX_TIMER_DELAY_MS);
			if (typeof record.oauthTimer.unref === 'function') record.oauthTimer.unref();
			return;
		}
		const delay = wanted;
		record.oauthTimer = setTimeout(() => {
			record.oauthTimer = null;
			void enqueue(async () => {
				if (!active || !record.connector.enabled || record.connector.auth !== 'oauth') return;
				try {
					const next = await refreshOAuthToken(oauthStore, record.connector);
					log('info', `oauth token refreshed for "${record.connector.name}" (expires ${next.expiresAt === null ? 'never' : new Date(next.expiresAt).toISOString()})`);
				} catch (error) {
					log('warn', `oauth refresh failed for "${record.connector.name}": ${messageOf(error)}`);
					// A network or server hiccup must not cost the sign-in: while the
					// current token is still valid, try again shortly instead of
					// restarting with a token about to expire. Only an answer that
					// rejects the refresh token itself (AuthorizationRequired) or an
					// expired token falls through to the restart, which surfaces
					// "Authorization required" when nothing else can help.
					const current = oauthStore.tokens(record.connector.id)?.expiresAt ?? null;
					if (!(error instanceof AuthorizationRequired) && current !== null && Date.now() < current - OAUTH_REFRESH_RETRY_MS) {
						scheduleOAuthRefresh(record, Date.now() + OAUTH_REFRESH_SKEW_MS + OAUTH_REFRESH_RETRY_MS);
						return;
					}
				}
				await stop(record);
				await start(record);
			});
		}, delay);
		if (typeof record.oauthTimer.unref === 'function') record.oauthTimer.unref();
	}

	/**
	 * Start the record's child mcp-client fiber and wait for its initial tool
	 * synchronization. OAuth connectors obtain (or refresh) a bearer token first;
	 * without one the record becomes an error that only Authorize can clear.
	 * @param record - live record.
	 * @returns a promise settling when the activation attempt ended.
	 */
	async function start(record) {
		record.generation += 1;
		const generation = record.generation;
		clearTimer(record);
		record.retrying = false;
		let client;
		try {
			client = await loadClient();
		} catch (error) {
			record.state = 'error';
			record.error = `MCP client bridge unavailable: ${messageOf(error)}`;
			scheduleRetry(record);
			return;
		}
		if (!active || !record.connector.enabled || generation !== record.generation) return;
		record.state = 'connecting';
		record.error = null;
		let headers = record.connector.headers;
		let expiresAt = null;
		if (record.connector.auth === 'oauth') {
			let token;
			try {
				token = await ensureAccessToken(oauthStore, record.connector);
			} catch (error) {
				if (generation !== record.generation) return;
				record.state = 'error';
				record.error = messageOf(error);
				record.lastError = record.error;
				scheduleRetry(record);
				return;
			}
			if (token === null) {
				record.state = 'error';
				record.error = 'Authorization required. Click Authorize to sign in.';
				record.retrying = false;
				record.attempts = 0;
				return;
			}
			headers = { ...record.connector.headers, Authorization: `Bearer ${token}` };
			expiresAt = oauthStore.tokens(record.connector.id)?.expiresAt ?? null;
		}
		let env = record.connector.env;
		record.githubKey = '';
		if (record.connector.auth === GITHUB_AUTH) {
			const { token } = await readGitHub();
			if (!active || !record.connector.enabled || generation !== record.generation) return;
			if (token === '') {
				// Nothing to retry with: the sign-in watch starts it once a token appears.
				record.state = 'error';
				record.error = GITHUB_SIGN_IN_HINT;
				record.lastError = record.error;
				record.retrying = false;
				record.attempts = 0;
				return;
			}
			record.githubKey = tokenKey(token);
			if (record.connector.transport === 'stdio') env = { ...record.connector.env, GITHUB_PERSONAL_ACCESS_TOKEN: token };
			else headers = { ...record.connector.headers, Authorization: `Bearer ${token}` };
		}
		if (!active || !record.connector.enabled || generation !== record.generation) return;
		let fiber;
		try {
			fiber = ctx.plugin(client, bridgeConfig(record.connector, headers, env));
		} catch (error) {
			record.state = 'error';
			record.error = messageOf(error);
			scheduleRetry(record);
			return;
		}
		record.fiber = fiber;
		record.fingerprint = fingerprint(record.connector);
		try {
			await fiber;
		} catch (error) {
			if (generation !== record.generation) return;
			record.fiber = null;
			try {
				await fiber.dispose();
			} catch {
				// A failed fiber may already be unloaded.
			}
			const failure = describeFailure(error);
			record.state = 'error';
			record.error = failure.message;
			record.lastError = record.error;
			log('warn', `activation failed for "${record.connector.name}": ${failure.message}`);
			if (failure.status === 401 || failure.status === 403) {
				// The server rejected our credentials; retrying with the same ones
				// cannot succeed and only adds load. Authorize, Reconnect or a
				// saved edit starts it again.
				record.error = record.connector.auth === 'oauth'
					? `${failure.message}. The server rejected the stored sign-in; click Reconnect or Authorize to sign in again.`
					: record.connector.auth === GITHUB_AUTH
						? `${failure.message}. GitHub rejected the sign-in; sign in to GitHub again (Add workspace, Clone from GitHub).`
						: `${failure.message}. The server rejected the configured credentials; check the connector's headers, then save or Reconnect.`;
				record.lastError = record.error;
				record.retrying = false;
				return;
			}
			scheduleRetry(record, failure.status);
			return;
		}
		if (generation !== record.generation || !active) return;
		record.state = 'ready';
		record.error = null;
		record.lastError = null;
		record.retrying = false;
		record.attempts = 0;
		if (record.connector.auth === 'oauth' && expiresAt !== null) scheduleOAuthRefresh(record, expiresAt);
	}

	/**
	 * Converge one record to its stored configuration: stop disabled or changed
	 * connectors, start enabled ones, leave unchanged running ones alone.
	 * @param record - live record.
	 * @returns the queued transition promise.
	 */
	function reconcile(record) {
		return enqueue(async () => {
			if (!active) return;
			const connector = record.connector;
			if (!connector.enabled) {
				await stop(record);
				return;
			}
			const desired = fingerprint(connector);
			if (record.fiber !== null && record.fingerprint === desired) return;
			if (record.fiber !== null || record.timer !== null) await stop(record);
			record.attempts = 0;
			await start(record);
		});
	}

	/**
	 * Force a stop and start for one record, even when the stored connector did
	 * not change. OAuth token changes use this because they are not part of the
	 * connector fingerprint.
	 * @param record - live record.
	 * @returns the queued transition promise.
	 */
	function restart(record) {
		return enqueue(async () => {
			if (!active) return;
			if (!record.connector.enabled) {
				await stop(record);
				return;
			}
			if (record.fiber !== null || record.timer !== null || record.oauthTimer !== null) await stop(record);
			record.attempts = 0;
			await start(record);
		});
	}

	/**
	 * Start every adopted record once, after the initial registry load.
	 */
	function reconcileAll() {
		for (const record of records.values()) void reconcile(record);
	}

	/**
	 * Drop one record and stop its fiber.
	 * @param id - connector id.
	 */
	function forget(id) {
		const record = records.get(id);
		if (record === undefined) return;
		records.delete(id);
		void enqueue(async () => {
			await stop(record);
		});
	}

	/**
	 * Turn one captured bridge log line into record state. Only lines emitted by
	 * this connector's child fiber (matched by the bridge's stable label) count.
	 * @param message - structured logger message.
	 */
	function captureLog(message) {
		if (!active) return;
		const type = message?.type;
		if (type !== 'error' && type !== 'warn' && type !== 'info') return;
		const args = Array.isArray(message?.args) ? message.args : [];
		const text = typeof args[0] === 'string' ? args[0] : '';
		if (text === '') return;
		for (const record of records.values()) {
			const label = `mcp-client(${record.connector.name})`;
			if (!text.startsWith(label)) continue;
			if (type === 'info') {
				if (text.includes('reconnected and re-synced')) {
					record.lastError = null;
					if (record.state === 'error') record.state = 'ready';
				}
				continue;
			}
			record.lastError = clip(text);
			if (record.state === 'ready') record.state = 'error';
			if (type === 'error' && text.includes('giving up after') && record.timer === null) scheduleRetry(record);
			break;
		}
	}

	/**
	 * Stop everything: clear retry timers, dispose every child fiber, and mark the
	 * supervisor inactive so queued transitions become no-ops.
	 * @returns a promise settling when every child unloaded.
	 */
	/**
	 * Follow the GitHub sign-in: when its token changes (the gate refreshes it
	 * every few hours, a person signs in or out), restart every connector that
	 * uses it, so the server never runs on an expired token.
	 */
	function watchGitHub() {
		if (githubWatch !== null) return;
		const tick = async () => {
			if (!active) return;
			const users = [...records.values()].filter((record) => record.connector.enabled && record.connector.auth === GITHUB_AUTH);
			if (users.length === 0) return;
			const key = tokenKey((await readGitHub()).token);
			for (const record of users) {
				if (record.state === 'connecting' || record.state === 'configured') continue;
				if ((record.githubKey ?? '') !== key) {
					log('info', `GitHub sign-in changed; restarting "${record.connector.name}"`);
					void restart(record);
				}
			}
		};
		githubWatch = setInterval(() => { void tick().catch(() => {}); }, settings.githubWatchMs);
		if (typeof githubWatch.unref === 'function') githubWatch.unref();
		void readGitHub();
	}

	/**
	 * @param name - a tool name.
	 * @returns whether it belongs to an enabled connector that uses the GitHub sign-in.
	 */
	function isGitHubTool(name) {
		if (typeof name !== 'string') return false;
		for (const record of records.values()) {
			if (record.connector.enabled && record.connector.auth === GITHUB_AUTH && name.startsWith(`mcp__${record.connector.name}__`)) return true;
		}
		return false;
	}

	async function shutdown() {
		active = false;
		if (githubWatch !== null) {
			clearInterval(githubWatch);
			githubWatch = null;
		}
		const disposals = [];
		for (const record of records.values()) {
			record.generation += 1;
			clearTimer(record);
			const fiber = record.fiber;
			record.fiber = null;
			if (fiber !== null) disposals.push(fiber.dispose().catch(() => {}));
		}
		await Promise.all(disposals);
		records.clear();
	}

	return {
		adopt,
		describe,
		reconcile,
		restart,
		reconcileAll,
		forget,
		captureLog,
		watchGitHub,
		isGitHubTool,
		shutdown,
	};
}

/**
 * Build a JSON response with no-store caching.
 * @param body - serializable body.
 * @param status - HTTP status.
 * @returns the Fetch response.
 */
function jsonResponse(body, status = 200) {
	return Response.json(body, {
		status,
		headers: { 'cache-control': 'no-store' },
	});
}

/**
 * Read a JSON request body, turning parse failures into a route error.
 * @param request - Fetch request.
 * @returns the parsed body.
 */
async function readJsonBody(request) {
	try {
		return await request.json();
	} catch {
		throw new RouteError('Request body must be valid JSON.');
	}
}

/**
 * Read the `id` query parameter.
 * @param request - Fetch request.
 * @returns the id.
 */
function queryId(request) {
	const id = new URL(request.url).searchParams.get('id');
	if (id === null || id === '') throw new RouteError('Query parameter "id" is required.');
	return id;
}

/**
 * Register the exact Fetch routes the management UI drives. All mutations are
 * POST so they stay inside the documented GET/HEAD/POST exact-route method set.
 * @param ctx - Host plugin context.
 * @param store - persisted registry.
 * @param supervisor - connector supervisor.
 * @param flows - OAuth flow controller.
 * @param oauthStore - persisted OAuth clients and tokens.
 */
function registerRoutes(ctx, store, supervisor, flows, oauthStore) {
	/**
	 * Answer one route handler, mapping route errors to their status and other
	 * failures to a logged 500.
	 * @param handler - async handler.
	 * @returns the Fetch response.
	 */
	async function guarded(handler) {
		try {
			return await handler();
		} catch (error) {
			if (error instanceof RouteError) return jsonResponse({ error: error.message }, error.status);
			try {
				ctx.logger?.error?.(`mcp-connectors: route failed: ${messageOf(error)}`);
			} catch {
				// Logger is optional outside the Harness (tests).
			}
			return jsonResponse({ error: messageOf(error) }, 500);
		}
	}

	ctx.connection.fetch.register({
		path: LIST_PATH,
		methods: ['GET', 'POST'],
		requestBody: 'buffered',
		fetch: (request) => guarded(async () => {
			if (request.method === 'GET') {
				return jsonResponse({
					connectors: store.list().map((connector) => supervisor.describe(connector)),
					mask: SECRET_MASK,
					maxConnectors: MAX_CONNECTORS,
					registryPath: store.file,
				});
			}
			if (store.list().length >= MAX_CONNECTORS) {
				throw new RouteError(`At most ${MAX_CONNECTORS} connectors can be registered.`, 409);
			}
			const body = await readJsonBody(request);
			const candidate = validateCandidate(candidateFrom(body, undefined), store.list());
			await store.insert(candidate);
			const record = supervisor.adopt(candidate);
			void supervisor.reconcile(record);
			return jsonResponse({ connector: supervisor.describe(candidate) }, 201);
		}),
	});

	ctx.connection.fetch.register({
		path: UPDATE_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: (request) => guarded(async () => {
			const id = queryId(request);
			const existing = store.find(id);
			if (existing === undefined) throw new RouteError('Unknown connector.', 404);
			const body = await readJsonBody(request);
			const candidate = validateCandidate(candidateFrom(body, existing), store.list());
			await store.replace(candidate);
			const record = supervisor.adopt(candidate);
			void supervisor.reconcile(record);
			return jsonResponse({ connector: supervisor.describe(candidate) });
		}),
	});

	ctx.connection.fetch.register({
		path: DELETE_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: (request) => guarded(async () => {
			const id = queryId(request);
			const existing = store.find(id);
			if (existing === undefined) throw new RouteError('Unknown connector.', 404);
			await store.remove(id);
			await oauthStore.forget(id);
			supervisor.forget(id);
			return jsonResponse({ deleted: true, id });
		}),
	});

	ctx.connection.fetch.register({
		path: TOGGLE_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: (request) => guarded(async () => {
			const id = queryId(request);
			const existing = store.find(id);
			if (existing === undefined) throw new RouteError('Unknown connector.', 404);
			const body = await readJsonBody(request);
			if (typeof body?.enabled !== 'boolean') throw new RouteError('enabled must be a boolean.');
			const candidate = { ...existing, enabled: body.enabled, updatedAt: new Date().toISOString() };
			await store.replace(candidate);
			const record = supervisor.adopt(candidate);
			void supervisor.reconcile(record);
			return jsonResponse({ connector: supervisor.describe(candidate) });
		}),
	});

	ctx.connection.fetch.register({
		path: OAUTH_START_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: (request) => guarded(async () => {
			const id = queryId(request);
			const connector = store.find(id);
			if (connector === undefined) throw new RouteError('Unknown connector.', 404);
			if (connector.auth !== 'oauth') throw new RouteError('This connector does not use OAuth.');
			const body = await readJsonBody(request);
			const originText = typeof body?.origin === 'string' ? body.origin.trim() : '';
			let origin;
			try {
				origin = new URL(originText);
			} catch {
				throw new RouteError('origin must be an absolute URL (the browser origin of this Harness).');
			}
			if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
				throw new RouteError('origin must use http:// or https://.');
			}
			return jsonResponse(await flows.start(connector, origin.origin));
		}),
	});

	ctx.connection.fetch.register({
		path: OAUTH_DISCONNECT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: (request) => guarded(async () => {
			const id = queryId(request);
			const connector = store.find(id);
			if (connector === undefined) throw new RouteError('Unknown connector.', 404);
			await flows.disconnect(connector);
			const record = supervisor.adopt(connector);
			void supervisor.restart(record);
			return jsonResponse({ connector: supervisor.describe(connector) });
		}),
	});
}

/**
 * Register the bridge log capture exporter. The exporter is disposed with this
 * plugin's fiber; a missing logger (plain tests) is tolerated.
 * @param ctx - Host plugin context.
 * @param supervisor - connector supervisor.
 */
function registerLogCapture(ctx, supervisor) {
	if (typeof ctx.logger?.exporter !== 'function') return;
	ctx.effect(() => ctx.logger.exporter({
		levels: { default: 3 },
		export: (message) => supervisor.captureLog(message),
	}), 'mcp-connectors: connector log capture');
}

/**
 * Host plugin body: load the persisted registry, register the Fetch routes, and
 * bring every enabled connector up in the background.
 * @param ctx - Host plugin context.
 * @param config - row config; read leniently because this bundle declares no
 *   Config schema (all fields are optional).
 * @returns a promise settling once routes are live and connectors were adopted.
 */
export async function apply(ctx, config) {
	const settings = readSettings(config);
	const store = createStore(ctx);
	const oauthStore = createOAuthStore(ctx);
	const supervisor = createSupervisor(ctx, settings, oauthStore);
	const flows = createOAuthFlows(ctx, store, oauthStore, supervisor);

	registerRoutes(ctx, store, supervisor, flows, oauthStore);
	registerLogCapture(ctx, supervisor);
	ctx.effect(() => ctx.webServer.register({
		kind: 'exact',
		path: OAUTH_CALLBACK_PATH,
		auth: 'anonymous',
		handler: (req, res) => flows.handleCallback(req, res),
	}), 'mcp-connectors: oauth callback');
	ctx.effect(() => async () => {
		await supervisor.shutdown();
	}, 'mcp-connectors: connector supervisor');

	// A chat (chat-mode) keeps no global tool, but GitHub through the person's
	// own sign-in is one of the connectors a chat uses, as in the Claude app.
	ctx.inject?.(['vertexChatTools'], (inner) => {
		inner.effect(() => inner.vertexChatTools.allow((name) => supervisor.isGitHubTool(name)));
	});

	await oauthStore.load();
	const connectors = await store.load();
	await provisionGitHub(store, settings);
	for (const connector of store.list()) supervisor.adopt(connector);
	supervisor.reconcileAll();
	supervisor.watchGitHub();
}

/**
 * Add the built-in GitHub connector once, when the image carries the GitHub
 * MCP server and no connector uses the GitHub sign-in yet. A marker file keeps
 * a deleted connector deleted.
 * @param store - the registry.
 * @param settings - plugin settings.
 */
async function provisionGitHub(store, settings) {
	const marker = join(store.directory, GITHUB_PROVISIONED_FILE);
	try {
		await access(marker);
		return;
	} catch {
		// Not provisioned yet.
	}
	try {
		await access(settings.githubServer, fsConstants.X_OK);
	} catch {
		return;
	}
	const list = store.list();
	if (list.some((connector) => connector.auth === GITHUB_AUTH)) return;
	if (list.length >= MAX_CONNECTORS) return;
	const connector = githubConnector(settings.githubServer);
	if (list.some((other) => other.name === connector.name)) connector.name = 'github-signin';
	try {
		await store.insert(connector);
		await writeFile(marker, `${new Date().toISOString()}\n`, { mode: 0o600 });
	} catch {
		// A registry that cannot be written stays as it was; the next start tries again.
	}
}
