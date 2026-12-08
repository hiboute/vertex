#!/usr/bin/env node
/**
 * Git credential helper for github.com.
 *
 * Git runs this as `git-credential-git-workspace get|store|erase` and speaks the
 * credential protocol on stdin. On `get` it answers with a token minted from the
 * deployment's GitHub App credentials (GIT_APP_ID + GIT_APP_SECRET, a private
 * key), or, when those are absent, with the token the dialog's sign-in stored.
 * With neither, it prints nothing and git falls back to its other helpers.
 *
 * `--dsh-home <dir>` before the operation names the dsh home that holds the
 * stored token. dsh runs git for plugin installs and plugin indexes without
 * its DSH_* variables, so the helper cannot rely on DSH_HOME there.
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { appCredentials, installationToken } from './git-app-auth.mjs';

/** @returns the credential request git sent. */
async function readRequest() {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	const fields = {};
	for (const line of Buffer.concat(chunks).toString('utf8').split('\n')) {
		if (line === '') continue;
		const split = line.indexOf('=');
		if (split > 0) fields[line.slice(0, split)] = line.slice(split + 1);
	}
	return fields;
}

/**
 * @returns the stored sign-in token, or an empty string.
 */
async function storedToken(dshHome) {
	const home = resolve(dshHome || process.env.DSH_HOME || join(homedir(), '.dsh'));
	try {
		const record = JSON.parse(await readFile(join(home, 'git-workspace', 'github.json'), 'utf8'));
		return typeof record?.token === 'string' ? record.token : '';
	} catch {
		return '';
	}
}

const args = process.argv.slice(2);
const at = args.indexOf('--dsh-home');
const dshHome = at >= 0 ? args[at + 1] : undefined;
const operation = args.at(-1) ?? 'get';
// store/erase are no-ops: the token is cached by git-app-auth.mjs.
if (operation !== 'get') process.exit(0);

const request = await readRequest();
const host = request.host ?? '';
if (host !== 'github.com') process.exit(0);

let token = '';
const creds = appCredentials();
if (creds !== null) {
	try {
		token = await installationToken(creds);
	} catch {
		token = '';
	}
}
if (token === '') token = await storedToken(dshHome);
if (token !== '') {
	// GitHub accepts any username when the password is a valid token.
	process.stdout.write(`username=x-access-token\npassword=${token}\n\n`);
}
