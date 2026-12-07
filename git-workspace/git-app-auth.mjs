/**
 * GitHub App credentials for git and the Host half.
 *
 * A GitHub App authenticates by signing a short-lived JWT with its private key
 * and exchanging it for an installation access token. The token lasts an hour,
 * so it is cached next to the dialog's sign-in record and refreshed on demand.
 *
 * The deployment provides the credentials as GIT_APP_ID and GIT_APP_SECRET;
 * GIT_APP_SECRET is the app's private key (PEM), possibly stored with literal
 * "\n" escapes, which are unfolded here. An OAuth App client secret is not a
 * PEM and is ignored by this module.
 */
import { createSign } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

const API = 'https://api.github.com';
/** Refresh margin: a cached token this close to expiry is re-minted. */
const MARGIN_MS = 120_000;

/**
 * @returns `{ appId, privateKey }` when the environment carries a GitHub App
 * private key, otherwise null.
 */
export function appCredentials() {
	const appId = (process.env.GIT_APP_ID ?? '').trim();
	const secret = (process.env.GIT_APP_SECRET ?? '').trim();
	if (appId === '' || secret === '') return null;
	const privateKey = secret.replace(/\\n/g, '\n');
	if (!privateKey.includes('BEGIN') || !privateKey.includes('PRIVATE KEY')) return null;
	return { appId, privateKey };
}

/**
 * @returns the cache file for installation tokens.
 */
export function tokenCacheFile() {
	const home = resolve(process.env.DSH_HOME ?? join(homedir(), '.dsh'));
	return join(home, 'git-workspace', 'app-token.json');
}

/**
 * Sign a GitHub App JWT (RS256), valid for the next few minutes.
 * @param appId - the app's numeric id.
 * @param privateKey - PEM private key.
 * @returns the compact JWT.
 */
export function signAppJwt(appId, privateKey) {
	const now = Math.floor(Date.now() / 1000);
	const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
	// 60s back for clock drift, 9 minutes ahead: GitHub rejects anything over 10.
	const payload = Buffer.from(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId })).toString('base64url');
	const signer = createSign('RSA-SHA256');
	signer.update(`${header}.${payload}`);
	return `${header}.${payload}.${signer.sign(privateKey).toString('base64url')}`;
}

/**
 * Call the GitHub API with a JWT.
 * @param path - API path beginning with a slash.
 * @param jwt - the app JWT.
 * @param init - extra request options.
 * @returns the parsed body; throws on a non-ok answer.
 */
async function appCall(path, jwt, init = {}) {
	const response = await fetch(`${API}${path}`, {
		...init,
		headers: {
			accept: 'application/vnd.github+json',
			authorization: `Bearer ${jwt}`,
			'user-agent': 'dsh-git-workspace',
			...(init.headers ?? {}),
		},
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}.`);
	return response.json().catch(() => null);
}

/**
 * Mint an installation access token, reusing the cached one while it is valid.
 * @param creds - `{ appId, privateKey }` from appCredentials().
 * @returns the token.
 */
export async function installationToken(creds) {
	const cache = tokenCacheFile();
	try {
		const cached = JSON.parse(await readFile(cache, 'utf8'));
		if (typeof cached?.token === 'string' && cached.token !== ''
			&& Date.parse(cached.expiresAt ?? '') - Date.now() > MARGIN_MS) {
			return cached.token;
		}
	} catch {
		// No usable cache: mint one.
	}

	const jwt = signAppJwt(creds.appId, creds.privateKey);
	const installations = await appCall('/app/installations', jwt);
	if (!Array.isArray(installations) || installations.length === 0) {
		throw new Error('The GitHub App is not installed on any account.');
	}
	const created = await appCall(`/app/installations/${installations[0].id}/access_tokens`, jwt, { method: 'POST' });
	if (typeof created?.token !== 'string' || created.token === '') {
		throw new Error('GitHub did not return an installation token.');
	}
	try {
		await mkdir(dirname(cache), { recursive: true, mode: 0o700 });
		await writeFile(cache, `${JSON.stringify({ token: created.token, expiresAt: created.expires_at, installationId: installations[0].id }, null, 2)}\n`, { mode: 0o600 });
	} catch {
		// A cache that cannot be written still yields a usable token.
	}
	return created.token;
}
