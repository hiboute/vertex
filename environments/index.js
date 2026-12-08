/**
 * environments: Host half. Named environments a new session can start in,
 * picked in the composer like the Claude app's environment menu.
 *
 * An environment is where a session works and what its shell gets:
 *
 * - `server`: folders on this harness host (the Claude app's "Local"), each
 *   with a Worktree switch (a branch and worktree per session, git-pr-status).
 * - `repos`: GitHub repositories (the Claude app's "Cloud"), cloned under
 *   ~/repos/<owner>/<repo> on first use and reused after.
 *
 * Both carry environment variables (.env text) and an optional setup script.
 * SSH environments bind dedicated remote tools to one verified destination and
 * block ordinary local command/file tools. Device environments (`device`) do the
 * same with a computer running Vertex for Mac, which polls this host for the
 * session's commands and file operations (runtime-tools/devices.js).
 *
 * Starting a session in an environment:
 *   1. POST start {id}: clone what is missing, make sure the first folder is a
 *      workspace, answer its workspace id (the client opens a blank session in
 *      it the usual way).
 *   2. POST bind {sessionId, id}: that session now belongs to the environment.
 *   3. Every shell call of that session (and its subagents and forks) gets
 *      DSH_ENVIRONMENT and DSH_ENVIRONMENT_FILE; BASH_ENV
 *      (bash-env.sh, set in the image) exports the variables from that file.
 *   4. First model step: the setup script runs in the session's folder (after
 *      git-pr-status put it in its worktree), then the model gets one context
 *      note: the environment, its folders, variable names, setup outcome.
 *
 * A Git source (`git: {repo, branch?, newBranch?}` on start and bind, newBranch true by default)
 * is cloned where the session runs. Cloud and server folders: ~/repos/<owner>/<name> and the
 * git-pr-status choice (a new harness/ branch from `branch`, or `branch` itself), set for the
 * session. A Mac, an SSH runner or the Coder dev box: <root>/vertex-repos/<owner>/<name> on that
 * machine (a clone there is reused and fetched), `branch` checked out or a new branch
 * vertex/<title or session id> made from it, and the session works in that folder. Sandboxed:
 * cloned in the sandbox (sandboxes.js). The last picks are kept for the menu (recentRepos).
 *
 * Storage: $DSH_HOME/environments/environments.json (0600) and one generated
 * export file per environment under $DSH_HOME/environments/env/ (0600).
 */

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkDevice, checkSsh, oneRowPerMac } from '@local/vertex-kit/runners';
import { RUNTIME, service } from '@local/vertex-kit/services';
import { transferWorkspace } from './move.js';
import { createSandboxes, gitOutcome, gitPlaceScript, repoDir, sessionDir, SWEEP_MS } from './sandboxes.js';

export const inject = ['connection'];

export const STATE_PATH = '/api/environments/state';
export const ACT_PATH = '/api/environments/act';
export const START_PATH = '/api/environments/start';
export const BIND_PATH = '/api/environments/bind';
export const SESSION_PATH = '/api/environments/session';
export const MOVE_PATH = '/api/environments/move';

export const KINDS = ['server', 'repos', 'ssh', 'device'];
/** Kinds whose commands and files live on another machine than this host. */
export const isRemote = (environment) => environment?.kind === 'ssh' || environment?.kind === 'device';
/** The runtime-tools runner of a remote environment. */
export const runnerOf = (environment) => environment.kind === 'ssh' ? { kind: 'ssh', ssh: environment.ssh } : { kind: 'device', device: { id: environment.device.id, name: environment.device.name }, root: environment.device.root, ...(environment.sandbox?.container ? { sandbox: { container: environment.sandbox.container } } : {}) };
/** Environments counted against the limit of 100: not the sandboxes, which come and go with their sessions. */
const counted = (data) => data.environments.filter((e) => !e.sandbox).length;
const MAX_NAME = 80;
const MAX_ENV = 64_000;
const MAX_SETUP = 20_000;
const MAX_ITEMS = 20;
const SETUP_LIMIT_MS = 10 * 60_000;
const CLONE_LIMIT_MS = 5 * 60_000;
const OUTPUT_TAIL = 4_000;
const SOURCE = 'environments';
/** Git sources kept for the menu's Recent list. */
const MAX_RECENT = 8;
/** A Git source picked at start without a session waits this long for its bind. */
const PENDING_GIT_MS = 30 * 60_000;
/** What a new session can start from where no environment is picked (Cloud, Default). */
export const DEFAULT_MODES = ['folder', 'git'];

/** Tabs of the New environment dialog that have nothing to run on here. */
export const UNAVAILABLE = [];

class BadRequest extends Error {}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

function messageOf(error) {
	if (error && typeof error === 'object' && typeof error.message === 'string') return error.message;
	return String(error);
}

function dshHome() {
	return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

function home() {
	return process.env.HOME ?? homedir();
}

function expandHome(path) {
	if (path === '~') return home();
	if (path.startsWith('~/')) return join(home(), path.slice(2));
	return path;
}

// ---------------------------------------------------------------- .env text

/**
 * Parse .env text: KEY=value lines, `export ` allowed, # comments, single or
 * double quotes (double quotes may span lines and know \n \" \\).
 * @returns {{ vars: [string, string][], errors: string[] }}
 */
export function parseEnv(text) {
	const vars = [];
	const errors = [];
	const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
	for (let i = 0; i < lines.length; i++) {
		const raw = lines[i];
		const line = raw.trim();
		if (line === '' || line.startsWith('#')) continue;
		const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/s.exec(line);
		if (!m) {
			errors.push(`Line ${i + 1}: expected KEY=value.`);
			continue;
		}
		const key = m[1];
		let rest = raw.slice(raw.indexOf('=') + 1).replace(/^\s+/, '');
		let value;
		if (rest.startsWith('"') || rest.startsWith("'")) {
			const q = rest[0];
			let body = rest.slice(1);
			let end = findClose(body, q);
			while (end < 0 && i + 1 < lines.length) {
				i++;
				body += `\n${lines[i]}`;
				end = findClose(body, q);
			}
			if (end < 0) {
				errors.push(`${key}: missing closing ${q}.`);
				continue;
			}
			value = body.slice(0, end);
			if (q === '"') value = value.replace(/\\([n"\\$`])/g, (_, c) => (c === 'n' ? '\n' : c));
		} else {
			value = rest.replace(/\s+#.*$/, '').trim();
		}
		if (key.toUpperCase().startsWith('DSH_')) {
			errors.push(`${key}: DSH_ names belong to the harness.`);
			continue;
		}
		const at = vars.findIndex(([k]) => k === key);
		if (at >= 0) vars.splice(at, 1);
		vars.push([key, value]);
	}
	return { vars, errors };
}

function findClose(body, q) {
	for (let j = 0; j < body.length; j++) {
		if (q === '"' && body[j] === '\\') {
			j++;
			continue;
		}
		if (body[j] === q) return j;
	}
	return -1;
}

/** One `export K='v'` line per variable, safe for `.` in bash. */
export function exportScript(vars) {
	return `${vars.map(([k, v]) => `export ${k}='${v.replace(/'/g, `'\\''`)}'`).join('\n')}\n`;
}

// ---------------------------------------------------------------- checks

function text(value, field, max, { required = false } = {}) {
	if (value === undefined || value === null) {
		if (required) throw new BadRequest(`${field} is required.`);
		return '';
	}
	if (typeof value !== 'string') throw new BadRequest(`${field} must be text.`);
	if (value.length > max) throw new BadRequest(`${field} is longer than ${max} characters.`);
	if (required && value.trim() === '') throw new BadRequest(`${field} is required.`);
	return value;
}

/** Normalize `owner/repo`, a github.com URL or git@github.com:owner/repo. */
export function repoSlug(input) {
	const s = String(input ?? '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
	const m = /^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)?([\w.-]+)\/([\w.-]+)$/.exec(s);
	if (!m || m[1] === '.' || m[1] === '..' || m[2] === '.' || m[2] === '..') return null;
	return `${m[1]}/${m[2]}`;
}

/** A branch name git accepts and a shell script can carry safely. */
export function branchName(value) {
	return typeof value === 'string' && value.length > 0 && value.length <= 200 && /^[A-Za-z0-9._/-]+$/.test(value)
		&& !value.startsWith('-') && !value.startsWith('/') && !value.endsWith('/') && !value.endsWith('.') && !value.endsWith('.lock')
		&& !value.includes('..') && !value.includes('//') && !value.split('/').some((part) => part.startsWith('.'));
}

/**
 * Check the Git source of a new session: `{ repo, branch?, newBranch? }`.
 * @returns `{ repo, branch (null for the default branch), newBranch }`, or null when there is none.
 */
export function checkGit(input) {
	if (input === undefined || input === null) return null;
	if (typeof input !== 'object' || Array.isArray(input)) throw new BadRequest('git must be { repo, branch, newBranch }.');
	const repo = repoSlug(typeof input.repo === 'string' ? input.repo : '');
	if (!repo) throw new BadRequest('git.repo must be owner/repo or a github.com URL.');
	let branch = null;
	if (input.branch !== undefined && input.branch !== null && input.branch !== '') {
		if (!branchName(input.branch)) throw new BadRequest('git.branch must be a branch name.');
		branch = input.branch;
	}
	if (input.newBranch !== undefined && input.newBranch !== null && typeof input.newBranch !== 'boolean') throw new BadRequest('git.newBranch must be true or false.');
	return { repo, branch, newBranch: input.newBranch !== false };
}

/** The new branch of a session on a machine: vertex/<slug of its title>, else vertex/<its short id>. */
export function workBranch(title, sessionId) {
	const slug = String(title ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
		.replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '');
	const id = String(sessionId ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toLowerCase();
	return `vertex/${slug || id || randomUUID().slice(0, 8)}`;
}

/** What a session can start from in an environment: a folder as it is there, or a Git source. */
export function modesOf(environment) {
	// The Coder dev box and sandboxes make a machine per session (nothing persists), Repositories environments are repositories.
	if (environment.sandbox || environment.managed || environment.kind === 'repos') return ['git'];
	return ['folder', 'git'];
}

/**
 * Check one environment from the API; `partial` keeps absent fields.
 * @returns the fields to store.
 */
export function checkEnvironment(input, { partial = false } = {}) {
	if (input === null || typeof input !== 'object') throw new BadRequest('environment must be an object.');
	const out = {};
	if (!partial || input.name !== undefined) out.name = text(input.name, 'name', MAX_NAME, { required: true }).trim();
	if (!partial || input.kind !== undefined) {
		if (!KINDS.includes(input.kind)) {
			const off = UNAVAILABLE.find((u) => u.kind === input.kind);
			throw new BadRequest(off ? off.reason : `kind must be one of ${KINDS.join(', ')}.`);
		}
		out.kind = input.kind;
	}
	if (!partial || input.folders !== undefined) {
		const list = input.folders ?? [];
		if (!Array.isArray(list) || list.length > MAX_ITEMS) throw new BadRequest(`folders must be a list of at most ${MAX_ITEMS}.`);
		out.folders = list.map((f, i) => {
			const path = text(typeof f === 'string' ? f : f?.path, `folders[${i}].path`, 1024, { required: true }).trim();
			const abs = expandHome(path);
			if (!abs.startsWith('/')) throw new BadRequest(`folders[${i}].path must be absolute (or start with ~/).`);
			return { path: resolve(abs), worktree: typeof f === 'object' && f?.worktree === false ? false : true };
		}).filter((f, i, all) => all.findIndex((g) => g.path === f.path) === i);
	}
	if (!partial || input.repos !== undefined) {
		const list = input.repos ?? [];
		if (!Array.isArray(list) || list.length > MAX_ITEMS) throw new BadRequest(`repos must be a list of at most ${MAX_ITEMS}.`);
		out.repos = [...new Set(list.map((r, i) => {
			const slug = repoSlug(typeof r === 'string' ? r : r?.repo);
			if (!slug) throw new BadRequest(`repos[${i}] must be owner/repo or a github.com URL.`);
			return slug;
		}))];
	}
	if (!partial || input.env !== undefined) {
		out.env = text(input.env, 'env', MAX_ENV);
		const { errors } = parseEnv(out.env);
		if (errors.length) throw new BadRequest(`Environment variables: ${errors.join(' ')}`);
	}
	if (!partial || input.setup !== undefined) out.setup = text(input.setup, 'setup', MAX_SETUP);
	if (input.kind === 'ssh' || input.ssh !== undefined) out.ssh = checkSsh(input.ssh);
	if (input.kind === 'device' || input.device !== undefined) {
		try { out.device = checkDevice(input.device); } catch (error) { throw new BadRequest(messageOf(error)); }
	}
	return out;
}

// ---------------------------------------------------------------- store

function createStore(root = join(dshHome(), 'environments')) {
	const file = join(root, 'environments.json');
	let data = null;
	let loading = null, writing = Promise.resolve();
	return {
		root,
		envFile: (id) => join(root, 'env', `${id}.sh`),
		async load() {
			if (data) return data;
			if (loading) return loading;
			loading = (async () => {
			try {
				const parsed = JSON.parse(await readFile(file, 'utf8'));
				if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.environments)) throw new Error('Environment state is malformed; repair it before running sessions.');
				data = { environments: Array.isArray(parsed.environments) ? parsed.environments : [], sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {}, recentRepos: Array.isArray(parsed.recentRepos) ? parsed.recentRepos : [], pendingClones: parsed.pendingClones && typeof parsed.pendingClones === 'object' ? parsed.pendingClones : {} };
			} catch (error) {
				if (error.code !== 'ENOENT') throw error;
				data = { environments: [], sessions: {}, recentRepos: [], pendingClones: {} };
			}
			return data;
			})();
			return loading;
		},
		async save() {
			const snapshot = `${JSON.stringify(data, null, 2)}\n`;
			writing = writing.catch(() => {}).then(async () => {
			await mkdir(root, { recursive: true, mode: 0o700 });
			await chmod(root, 0o700).catch(() => {});
			const tmp = `${file}.${process.pid}.tmp`;
			await writeFile(tmp, snapshot, { mode: 0o600 });
			await rename(tmp, file);
			});
			await writing;
		},
		/** Write (or remove) the export file of one environment. */
		async writeEnv(environment) {
			const target = join(root, 'env', `${environment.id}.sh`);
			const { vars } = parseEnv(environment.env);
			await mkdir(join(root, 'env'), { recursive: true, mode: 0o700 });
			const tmp = `${target}.${process.pid}.tmp`;
			await writeFile(tmp, exportScript(vars), { mode: 0o600 });
			await rename(tmp, target);
		},
		async dropEnv(id) {
			await rm(join(root, 'env', `${id}.sh`), { force: true });
		},
	};
}

/** What the API shows of one environment. */
export function view(environment) {
	const { vars } = parseEnv(environment.env);
	return {
		id: environment.id,
		name: environment.name,
		kind: environment.kind,
		folders: environment.kind === 'server' ? environment.folders : [],
		repos: environment.kind === 'repos' ? environment.repos : [],
		env: environment.env,
		envNames: vars.map(([k]) => k),
		setup: environment.setup,
		ssh: environment.kind === 'ssh' ? environment.ssh : undefined,
		device: environment.kind === 'device' ? environment.device : undefined,
		controlPath: isRemote(environment) ? join(dshHome(), 'environments', 'control', environment.id) : undefined,
		createdAt: environment.createdAt,
		updatedAt: environment.updatedAt,
		lastUsedAt: environment.lastUsedAt ?? null,
		managed: environment.managed ? { by: environment.managed.by, label: environment.managed.label ?? null } : null,
		sandbox: environment.sandbox ? { key: environment.sandbox.key, via: environment.sandbox.via, state: environment.sandbox.state } : null,
		modes: modesOf(environment),
	};
}

/** The folders a session of this environment can work in, first = its cwd. */
export function foldersOf(environment, reposRoot = join(home(), 'repos')) {
	if (environment.kind === 'ssh') return [{ path: environment.ssh.root, worktree: false, remote: true }];
	if (environment.kind === 'device') return [{ path: environment.device.root, worktree: false, remote: true }];
	if (environment.kind === 'repos') return environment.repos.map((slug) => ({ path: join(reposRoot, ...slug.split('/')), worktree: true, repo: slug }));
	return environment.folders.map((f) => ({ ...f }));
}

// ---------------------------------------------------------------- processes

function run(argv, { cwd, env, timeoutMs, input, signal } = {}) {
	return new Promise((resolveRun) => {
		if (signal?.aborted) return resolveRun({ code: -1, output: 'Operation cancelled before dispatch.', aborted: true });
		let out = '';
		const child = spawn(argv[0], argv.slice(1), { cwd, env: env ?? process.env, detached: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
		const kill = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
		signal?.addEventListener('abort', kill, { once: true });
		const keep = (chunk) => {
			out += chunk.toString();
			if (out.length > OUTPUT_TAIL * 4) out = out.slice(-OUTPUT_TAIL * 2);
		};
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		if (input !== undefined) child.stdin.end(input);
		const timer = setTimeout(kill, timeoutMs ?? 60_000);
		child.on('error', (error) => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', kill);
			resolveRun({ code: -1, output: messageOf(error) });
		});
		child.on('close', (code, exitSignal) => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', kill);
			resolveRun({ code: code ?? (exitSignal ? -1 : 0), output: out.slice(-OUTPUT_TAIL), timedOut: exitSignal === 'SIGKILL' && !signal?.aborted, aborted: signal?.aborted === true });
		});
	});
}

/** The GitHub token the git-workspace bundle uses (environment first, then its sign-in file), or ''. */
export async function githubToken(env = process.env) {
	const fromEnv = (env.GITHUB_TOKEN ?? env.GH_TOKEN ?? '').trim();
	if (fromEnv) return fromEnv;
	const file = join(resolve(env.DSH_HOME ?? join(home(), '.dsh')), 'git-workspace', 'github.json');
	try { const record = JSON.parse(await readFile(file, 'utf8')); return typeof record?.token === 'string' ? record.token : ''; } catch { return ''; }
}

/** Clone a repository under the repos root unless a clone is already there. */
export async function ensureClone(slug, path) {
	if (existsSync(join(path, '.git'))) return { cloned: false };
	if (existsSync(path)) {
		const isDir = await stat(path).then((s) => s.isDirectory()).catch(() => false);
		if (!isDir || (await readdir(path)).length > 0) throw new Error(`${path} exists and is not a clone of ${slug}.`);
	}
	await mkdir(join(path, '..'), { recursive: true });
	// Private repositories clone with the GitHub sign-in of the repository picker; the token stays out of argv's URL and of .git/config.
	const token = await githubToken();
	const auth = token ? ['-c', `http.extraheader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')}`] : [];
	const result = await run(['git', ...auth, 'clone', '--', `https://github.com/${slug}.git`, path], { timeoutMs: CLONE_LIMIT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
	if (result.code !== 0) {
		await rm(path, { recursive: true, force: true }).catch(() => {});
		throw new Error(`git clone ${slug} failed: ${result.output.trim().split('\n').slice(-3).join(' ')}`);
	}
	return { cloned: true };
}

/** Sidebar name of a remote environment's control folder: "rea · Mac mini", "app · deploy@host". */
export function sidebarName(env) {
	if (env.kind === 'device') return `${env.device.root.split('/').filter(Boolean).pop() ?? env.device.root} · ${env.device.name}`.slice(0, MAX_NAME);
	if (env.kind === 'ssh') return `${(env.ssh?.root ?? '').split('/').filter(Boolean).pop() || env.name} · ${env.ssh?.user ? `${env.ssh.user}@` : ''}${env.ssh?.host ?? ''}`.slice(0, MAX_NAME);
	return env.name;
}

// Tools that act on this server's shell or file system, and the subset that
// runtime-tools runs on a session's Mac or SSH runner instead.
const LOCAL_ONLY = /^(bash|pwsh|read|read_image|write|edit|apply_patch|glob|grep|working_directory|plugin_manager|bash_persistent|pwsh_persistent|terminal_[a-z_]+)$/;
const ROUTED_ON_RUNNER = /^(bash|read|write|edit|glob|grep)$/;

/** The platform a device last reported when it polled (e.g. "macOS"), if it has. */
/** The device hub without runtime-tools: no Mac polls. */
const NO_HUB = Object.freeze({ list: () => [] });
const devicePlatform = (hub, id) => { try { return hub.list().find((d) => d.id === id)?.platform; } catch { return undefined; } };

/** The context note the model gets on a bound session's first step. `platform`: the Mac's, as its device last reported it. */
export function contextNote(environment, folders, setup, platform) {
	if (isRemote(environment)) {
		const { vars } = parseEnv(environment.env);
		const mac = environment.kind === 'device' && /^(darwin|mac)/i.test(platform ?? '');
		return [environment.kind === 'ssh' ? `This session targets SSH runner ${environment.ssh.user}@${environment.ssh.host}:${environment.ssh.port}, workspace ${environment.ssh.root}.` : `This session runs on the user's computer "${environment.device.name}" through Vertex for Mac, workspace ${environment.device.root} (a macOS file system). If it is offline, say so and ask the user to open Vertex on it.`,
			environment.sandbox ? (environment.kind === 'device'
				? `This is a sandboxed session: every command runs in a Docker container of its own (image ${environment.sandbox.image}, Linux, root user) that sees only this workspace, mounted at the same path. Files you read and write are the workspace's on the Mac; the rest of the Mac is out of reach. Install what you need in the container; it is deleted when the session is archived (the workspace folder stays) and made again when it is unarchived.`
				: 'This is a sandboxed session: it runs in a Coder workspace of its own (Linux, with Docker), made for this session and deleted when the session is archived (a new one is made, from GitHub, when it is unarchived). Install what you need there. Push your work to GitHub (git push works there) before the session ends: anything left only in the workspace is lost.') : '',
			mac && !environment.sandbox ? 'Commands there run in bash (often /bin/bash 3.2) with macOS BSD tools: write sed -i \'\' and stat -f; timeout, grep -P, date -d, stat -c, mapfile and ${var,,} may be unavailable.' : '',
			`read, write, edit, glob, grep and bash run there, in that workspace (relative paths resolve against it; absolute paths must stay inside it). remote_exec, remote_job and remote_files reach the same machine. PowerShell, read_image, apply_patch, persistent terminals and working-directory changes are unavailable. The browser, model and MCP connectors keep running on their configured services; the local session folder is only a control folder.`,
			vars.length ? `Configured remote variable names: ${vars.map(([key]) => key).join(', ')}. Never print their values.` : '',
			setup ? `Remote setup ${setup.status}${setup.status !== 'done' ? `: ${setup.output ?? ''}` : '.'}` : '',
		].filter(Boolean).join('\n');
	}
	const lines = [`This session runs in the environment "${environment.name}" (${environment.kind === 'repos' ? 'GitHub repositories cloned on the harness server' : 'folders on the harness server'}).`];
	if (folders.length > 1) {
		lines.push('Folders of this environment (the first is where the session started):');
		for (const f of folders) lines.push(`- ${f.path}${f.repo ? ` (${f.repo})` : ''}`);
	}
	const { vars } = parseEnv(environment.env);
	if (vars.length) lines.push(`Environment variables set in every shell command: ${vars.map(([k]) => k).join(', ')}. Use them by name; do not print their values.`);
	if (setup) {
		if (setup.status === 'done') lines.push('The environment setup script ran successfully before this turn.');
		else lines.push(`The environment setup script failed (${setup.timedOut ? 'timed out' : `exit code ${setup.exitCode}`}). Its last output:\n${setup.output.slice(-1500)}`);
	}
	return lines.join('\n');
}

/**
 * The note the model gets on the next step of a session whose sandbox was made again after an
 * unarchive (`at`): where it now works, what came back and what was lost.
 */
export function restoredNote(environment, setup, at) {
	const s = environment.sandbox;
	const g = s.git;
	const lines = [];
	if (environment.kind === 'device') {
		lines.push(`This session was archived, which deleted its Docker container on ${environment.device.name}, then unarchived at ${at}: a new container (image ${s.image}) was made over the same workspace ${environment.device.root}. The workspace's files are as they were; anything installed in the old container outside the workspace is gone, install it again when needed.`);
	} else {
		lines.push(`This session was archived, which deleted its Coder workspace, then unarchived at ${at}: a new Coder workspace was made for it, workspace ${environment.ssh?.root ?? '(unknown)'}. Files of the old workspace that were not pushed to GitHub are gone, and so is anything installed there: install dependencies and rebuild again when needed.`);
		if (g?.workBranch && g.resumed) lines.push(`${g.repo} was cloned again and its branch ${g.workBranch} checked out from GitHub, as last pushed.`);
		else if (g?.workBranch) lines.push(`${g.repo} was cloned again. Its branch ${g.workBranch} had never been pushed, so it was made again from ${g.branch ?? 'the default branch'}: its earlier commits are gone. Tell the user before redoing lost work.`);
		else if (g) lines.push(`${g.repo} was cloned again, on ${g.branch ?? 'its default branch'}.`);
		else if (s.repos?.length) lines.push(`${s.repos.join(', ')} ${s.repos.length === 1 ? 'was' : 'were'} cloned again, on the default branch.`);
	}
	if (setup) lines.push(`The environment setup script ran again: ${setup.status}${setup.status !== 'done' ? ` (${String(setup.output ?? '').slice(-600)})` : '.'}`);
	lines.push('Paths and command results in earlier messages refer to the old container; check the state again before relying on them.');
	return lines.join('\n');
}

// ---------------------------------------------------------------- plugin

/**
 * Commands on a runner (clone, setup script, preflight, a sandbox, a move) and the Macs that poll
 * this dsh are runtime-tools' (`vertexRuntime.runners`, kit/services.js), looked up at each use:
 * runtime-tools starts after this bundle, since it needs `vertexEnvironments`. Without it, server
 * folders still work; SSH, Mac and sandboxed environments are offered as unavailable, and a clone,
 * a setup script or a check fails with a message that names the bundle to enable.
 * @param options.hub - a device hub in place of runtime-tools' (tests).
 * @param options.operation - runs one worker operation in place of runtime-tools' (tests).
 */
export function apply(ctx, { hub: givenHub, operation: givenOperation } = {}) {
	const store = createStore();
	const setups = new Map();
	const optional = (name) => service(ctx, name);
	const runners = () => optional(RUNTIME)?.runners;
	/** The hub of the Macs, or an empty one without runtime-tools. */
	const hubOf = () => givenHub ?? runners()?.hub ?? NO_HUB;
	/** Runs one worker operation through runtime-tools (`startOperation(runner, request, options)`). */
	const startOperation = (runner, request, options = {}) => {
		if (givenOperation) return givenOperation(runner, request, { ...options, hub: options.hub ?? hubOf() });
		const run = runners();
		if (!run) throw new BadRequest('The runtime-tools bundle must be enabled to run commands for an environment (clone, setup script, checks).');
		return run.start(runner, request, givenHub ? { ...options, hub: options.hub ?? givenHub } : options);
	};
	const platformOf = (env) => (env.kind === 'device' ? devicePlatform(hubOf(), env.device.id) : undefined);

	const find = async (id) => {
		const env = (await store.load()).environments.find((e) => e.id === id);
		if (!env) throw new BadRequest('No such environment.');
		return env;
	};

	/** The environment a session belongs to: its own binding, else its parent's. */
	const bindingOf = (data, header) => {
		let id = header?.id;
		for (let hops = 0; id && hops < 16; hops++) {
			const record = data.sessions[id];
			if (record) return record;
			id = hops === 0 ? header.parentSession : undefined;
		}
		return null;
	};

	const workspaceFor = async (path, name) => {
		const registry = optional('workspaceRegistry');
		if (!registry) return null;
		const base = path.split('/').filter(Boolean).pop() ?? path;
		const title = name || base;
		const existing = registry.list().find((w) => resolve(w.path) === path);
		if (existing) {
			// A control folder made before it had a name shows its id in the sidebar: give it the environment's name.
			if (name && existing.title === base && existing.title !== name && typeof registry.rename === 'function') {
				try { await registry.rename(existing.id, name); return { ...existing, title: name }; } catch { /* keep the old title */ }
			}
			return existing;
		}
		return registry.create(path, title);
	};

	// Environments a plugin keeps for a person (the Coder dev box): the plugin
	// says what the environment is (`manage().upsert`) and makes its machine
	// ready each time a session starts in it (`prepare`), before the preflight.
	const preparers = new Map();
	const sandboxProviders = new Map();
	const prepareManaged = async (env) => {
		const prepare = preparers.get(env.managed.by);
		if (!prepare) throw new BadRequest(`${env.managed.label ?? env.managed.by} is not running in this harness, so this environment cannot start.`);
		let patch;
		try { patch = await prepare(view(env)); } catch (error) { throw new BadRequest(messageOf(error)); }
		if (patch?.ssh && env.kind === 'ssh') {
			let ssh;
			try { ssh = checkSsh(patch.ssh); } catch (error) { throw new BadRequest(messageOf(error)); }
			if (JSON.stringify(ssh) !== JSON.stringify(env.ssh)) { env.ssh = ssh; env.updatedAt = new Date().toISOString(); await store.save(); }
		}
	};
	/**
	 * The handle a plugin gets for its environments, by its name (`by`).
	 * upsert({key, name, ssh}) makes or updates one environment of kind ssh,
	 * found again by `key`; prepare(fn) registers what makes its machine ready
	 * (fn(view) -> {ssh?}); remove(key) deletes it.
	 */
	function manage(by, { label } = {}) {
		if (typeof by !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(by)) throw new Error('manage: `by` must be a plugin id.');
		const mine = (data, key) => data.environments.find((e) => e.managed?.by === by && e.managed?.key === key);
		return {
			/**
			 * Registers what makes and deletes sandboxes (a container per sandboxed session):
			 * create({key, name, repos, onStep}) -> {ssh, workspace?}, remove({key}); `repos` are the
			 * session's repositories (owner/name), which the Coder plugin names the workspace after. Answers the undo.
			 */
			sandbox({ create, remove }) {
				if (typeof create !== 'function' || typeof remove !== 'function') throw new Error('sandbox needs create and remove functions.');
				const entry = { create, remove, label: label ?? by };
				sandboxProviders.set(by, entry);
				return () => { if (sandboxProviders.get(by) === entry) sandboxProviders.delete(by); };
			},
			prepare(fn) {
				if (typeof fn !== 'function') throw new Error('prepare needs a function.');
				preparers.set(by, fn);
				return () => { if (preparers.get(by) === fn) preparers.delete(by); };
			},
			async upsert({ key, name, ssh }) {
				if (typeof key !== 'string' || !key || key.length > 80) throw new BadRequest('upsert: key is required.');
				const checked = checkSsh(ssh);
				const data = await store.load();
				const now = new Date().toISOString();
				const existing = mine(data, key);
				if (existing) {
					const nextName = typeof name === 'string' && name.trim() ? name.trim().slice(0, MAX_NAME) : existing.name;
					if (JSON.stringify(existing.ssh) !== JSON.stringify(checked) || existing.name !== nextName || existing.managed.label !== (label ?? null)) {
						Object.assign(existing, { ssh: checked, name: nextName, managed: { by, key, label: label ?? null }, updatedAt: now });
						await store.save();
					}
					return view(existing);
				}
				if (counted(data) >= 100) throw new BadRequest('Too many environments.');
				const env = { id: randomUUID(), name: (typeof name === 'string' && name.trim() ? name.trim() : key).slice(0, MAX_NAME), kind: 'ssh', folders: [], repos: [], env: '', setup: '', ssh: checked, managed: { by, key, label: label ?? null }, createdAt: now, updatedAt: now };
				data.environments.push(env);
				await store.writeEnv(env);
				await store.save();
				return view(env);
			},
			async remove(key) {
				const data = await store.load();
				const env = mine(data, key);
				if (!env) return false;
				await act({ action: 'delete', id: env.id });
				return true;
			},
			async list() {
				return (await store.load()).environments.filter((e) => e.managed?.by === by).map(view);
			},
		};
	}

	const act = async (body) => {
		const data = await store.load();
		const now = new Date().toISOString();
		switch (body?.action) {
			case 'create': {
				const fields = checkEnvironment(body.environment);
				if (counted(data) >= 100) throw new BadRequest('Too many environments.');
				const env = { id: randomUUID(), ...fields, createdAt: now, updatedAt: now };
				data.environments.push(env);
				await store.writeEnv(env);
				await store.save();
				return { environment: view(env) };
			}
			case 'update': {
				const env = await find(body.id);
				if (env.sandbox) throw new BadRequest('A sandbox belongs to its session: it cannot be edited.');
				const fields = checkEnvironment(body.environment, { partial: true });
				// A plugin's environment: its kind and destination are the plugin's, the rest is the person's.
				if (env.managed && (fields.kind !== undefined && fields.kind !== env.kind || fields.ssh !== undefined || fields.device !== undefined)) throw new BadRequest(`This environment is kept by ${env.managed.label ?? env.managed.by}: its destination cannot be edited here.`);
				Object.assign(env, fields, { updatedAt: now });
				await store.writeEnv(env);
				await store.save();
				return { environment: view(env) };
			}
			case 'delete': {
				const env = await find(body.id);
				if (env.sandbox) throw new BadRequest('A sandbox is deleted when its session is archived.');
				data.environments.splice(data.environments.indexOf(env), 1);
				for (const [sid, record] of Object.entries(data.sessions)) if (record.envId === env.id && !record.snapshot) delete data.sessions[sid];
				await store.dropEnv(env.id);
				await store.save();
				return { deleted: env.id };
			}
			case 'device': {
				// "This Mac" in the picker: one environment per Mac and folder, made on first use.
				let device;
				try { device = checkDevice(body.device); } catch (error) { throw new BadRequest(messageOf(error)); }
				const existing = data.environments.find((e) => e.kind === 'device' && e.device?.id === device.id && e.device?.root === device.root);
				if (existing) {
					if (existing.device.name !== device.name) { existing.device.name = device.name; existing.updatedAt = now; await store.save(); }
					return { environment: view(existing) };
				}
				if (counted(data) >= 100) throw new BadRequest('Too many environments.');
				const folder = device.root.split('/').filter(Boolean).pop() ?? device.root;
				const env = { id: randomUUID(), name: `${folder} (${device.name})`.slice(0, MAX_NAME), kind: 'device', folders: [], repos: [], env: '', setup: '', device, createdAt: now, updatedAt: now };
				data.environments.push(env);
				await store.writeEnv(env);
				await store.save();
				return { environment: view(env) };
			}
			default:
				throw new BadRequest('Unknown action. Allowed: create, update, delete, device.');
		}
	};

	// A plugin's environment (the Coder dev box) is made ready once, then again after READY_MS:
	// picking it waits for nothing (defer), its session's first command makes it ready.
	const READY_MS = 10 * 60_000;
	const READY_WAIT_MS = 15 * 60_000;
	const readyAt = new Map();
	const readying = new Map();
	const makeReady = async (env) => {
		// The plugin answers "still starting" when its machine takes longer than a request may wait: ask again.
		for (const until = Date.now() + READY_WAIT_MS; ;) {
			try { await prepareManaged(env); break; } catch (error) {
				if (!/still starting/i.test(messageOf(error)) || Date.now() > until) throw error;
				await new Promise((r) => { setTimeout(r, 5_000); });
			}
		}
		// Sessions bound before it was ready keep a copy of where it was: give them where it is now.
		const data = await store.load();
		let changed = false;
		for (const r of Object.values(data.sessions)) {
			// A session on a Git source keeps its clone as its root.
			const ssh = r.git?.path ? { ...env.ssh, root: r.git.path } : env.ssh;
			if (r.envId === env.id && r.snapshot && JSON.stringify(r.snapshot.ssh) !== JSON.stringify(ssh)) { r.snapshot.ssh = structuredClone(ssh); changed = true; }
		}
		if (changed) await store.save();
		let checked;
		try { checked = await startOperation(runnerOf(env), { action: 'preflight', tools: env.kind === 'ssh' ? ['bash', 'python3'] : ['bash'], timeoutMs: 20_000 }).done; }
		catch (error) { throw new BadRequest(messageOf(error)); }
		if (!checked.ready) throw new BadRequest(checked.checks.filter((c) => c.status === 'failed').map((c) => c.message).join(' '));
		readyAt.set(env.id, Date.now());
		return checked;
	};
	/** Makes the plugin environment of a session ready before its commands run there (one at a time per environment). */
	const readyForSession = async (sessionId, header) => {
		const runtime = await runtimeForSession(sessionId, header);
		const id = runtime.environment?.id;
		// A session's own workspace still being made (its first step was stopped meanwhile): wait for it.
		if (runtime.environment?.sandbox) {
			const sid = header?.id ?? sessionId;
			let live = (await store.load()).environments.find((e) => e.id === id);
			// Deleted when its session was archived, which is unarchived now: made again before this command runs.
			if (restorable(live?.sandbox) && !archivedNow(sid)) {
				try { await restoreSandbox(sid); } catch (error) { console.error(`[environments] sandbox of ${sid} not made again: ${messageOf(error)}`); }
				return runtimeForSession(sessionId, header);
			}
			const job = live?.sandbox?.state === 'creating' && sandboxes.jobs.get(live.sandbox.key);
			if (!job) return runtime;
			await job;
			await snapshotSandbox(header?.id ?? sessionId);
			return runtimeForSession(sessionId, header);
		}
		if (!runtime.environment?.managed || !id) return runtime;
		if (Date.now() - (readyAt.get(id) ?? 0) < READY_MS) return runtime;
		if (!readying.has(id)) readying.set(id, (async () => makeReady(await find(id)))().finally(() => readying.delete(id)));
		await readying.get(id);
		return runtimeForSession(sessionId, header);
	};

	// ------------------------------------------------------------ Git sources

	/**
	 * Git sources picked at start for a remote environment, by its id: start answers a `pick`
	 * token, and only a bind that sends it back takes the pick (a bind without it, of a session
	 * started in Folder mode, never gets a clone it did not ask for). A later start replaces it.
	 */
	const pendingGit = new Map();
	const takePendingGit = (id, token) => {
		for (const [k, v] of pendingGit) if (Date.now() - v.at > PENDING_GIT_MS) pendingGit.delete(k);
		const entry = pendingGit.get(id);
		if (!entry || typeof token !== 'string' || entry.token !== token) return null;
		pendingGit.delete(id);
		return entry.git;
	};
	/** The branch pick git-pr-status keeps for the next session in a clone: a start without one drops it. */
	const forgetExpected = async () => {
		try { await optional('vertexBranches')?.forget?.(); } catch { /* git-pr-status off */ }
	};
	/** Keeps a Git pick at the top of recentRepos (one entry per repository). */
	const recordRecent = async (git) => {
		const data = await store.load();
		const at = new Date().toISOString();
		data.recentRepos = [{ repo: git.repo, branch: git.branch ?? null, at }, ...(data.recentRepos ?? []).filter((r) => r?.repo !== git.repo)].slice(0, MAX_RECENT);
		await store.save();
	};
	const placeName = (env) => (env.kind === 'device' ? env.device.name : `${env.ssh.user}@${env.ssh.host}`);
	const rootOf = (env) => (env.kind === 'ssh' ? env.ssh.root : env.device.root);
	/**
	 * Puts a Git source on a Mac or SSH runner. The shared clone <root>/vertex-repos/<owner>/<name>
	 * is cloned or fetched (and stays on its default branch); with a `session`, that session gets a
	 * git worktree of its own, <root>/vertex-worktrees/<owner>/<name>/<session>, on `branch` or on
	 * `work` made from it, and `drop` (its previous worktree) goes when clean.
	 * @returns `{ path, branch, work }`, path being where the session works.
	 */
	const placeOnRunner = async (env, git, { work = null, session = null, drop = '' } = {}) => {
		const dir = repoDir(rootOf(env), git.repo);
		const token = await githubToken();
		const command = gitPlaceScript({ dir, repo: git.repo, branch: git.branch, work, ...(session ? { mode: 'worktree', into: sessionDir(rootOf(env), git.repo, session), drop } : { mode: 'check' }) });
		let output = '', result;
		try {
			result = await startOperation(runnerOf(env), { action: 'exec', command, env: token ? { VERTEX_GIT_TOKEN: token } : {}, timeoutMs: CLONE_LIMIT_MS }, { onEvent: (event) => { if (typeof event?.text === 'string') output = (output + event.text).slice(-OUTPUT_TAIL); } }).done;
		} catch (error) { throw new BadRequest(messageOf(error)); }
		const outcome = gitOutcome(output);
		if (outcome.error) throw new BadRequest(outcome.error);
		if (result?.status !== 'done' || (result.exitCode ?? 0) !== 0 || !outcome.branch) throw new BadRequest(`Cloning ${git.repo} on ${placeName(env)} failed${result?.status === 'timed_out' ? ' (timed out)' : ''}: ${output.trim().split('\n').slice(-3).join(' ') || `exit code ${result?.exitCode}`}`);
		return { path: outcome.path ?? dir, branch: outcome.branch, work: outcome.work };
	};
	/**
	 * A Git source on this server: ~/repos/<owner>/<name> cloned (or fetched), its branch checked.
	 * @returns `{ path, branch, choice }`, choice being the git-pr-status pick for the session.
	 */
	const placeOnServer = async (git) => {
		const [folder] = foldersOf({ kind: 'repos', repos: [git.repo] });
		let cloned = false;
		try { cloned = (await ensureClone(git.repo, folder.path)).cloned; } catch (error) { throw new BadRequest(messageOf(error)); }
		const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(await serverGitEnv()) };
		if (!cloned) await run(['git', '-C', folder.path, 'fetch', '--quiet', '--prune', 'origin'], { env: gitEnv, timeoutMs: CLONE_LIMIT_MS });
		let branch = git.branch;
		if (!branch) {
			const head = await run(['git', '-C', folder.path, 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { env: gitEnv });
			branch = head.code === 0 && head.output.trim().startsWith('origin/') ? head.output.trim().slice('origin/'.length) : 'main';
		}
		const known = await run(['git', '-C', folder.path, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { env: gitEnv });
		if (known.code !== 0) throw new BadRequest(`${git.repo} has no branch ${branch}.`);
		return { path: folder.path, branch, cloned, choice: git.newBranch ? { mode: 'new', base: branch } : { mode: 'existing', branch } };
	};
	/**
	 * A Git source on this server, at pick: only its folder, ~/repos/<owner>/<name> (made empty when
	 * there is no clone yet, so that its workspace opens). Nothing is fetched or cloned until the
	 * session's first message (cloneAtFirstMessage).
	 */
	const serverFolderFor = async (git) => {
		const [folder] = foldersOf({ kind: 'repos', repos: [git.repo] });
		if (!existsSync(folder.path)) await mkdir(folder.path, { recursive: true });
		return folder.path;
	};
	let expectedClone = null; // { git, path, at }: a start without a session id, taken by the next session in that folder
	/** Git sources picked on this server and not cloned yet: by session id, and the last one picked before its session existed. */
	const keepServerClone = async (sessionId, git, path) => {
		const data = await store.load();
		data.pendingClones = data.pendingClones ?? {};
		for (const [k, v] of Object.entries(data.pendingClones)) if (Date.now() - Date.parse(v.at) > 86_400_000) delete data.pendingClones[k];
		if (git) {
			data.pendingClones[sessionId] = { git, path, at: new Date().toISOString() };
			// The pick left by a start without a session id is this session's: nobody else takes it.
			if (expectedClone?.path === path) expectedClone = null;
		}
		else delete data.pendingClones[sessionId];
		await store.save();
	};
	/** Sets the git-pr-status pick of a session (or of the next session in that clone, without one). */
	const chooseBranch = async (sessionId, path, choice) => {
		const branches = optional('vertexBranches');
		if (!branches?.choose) return;
		try {
			if (sessionId) await branches.choose(sessionId, choice, path);
			else await branches.expect(path, choice);
		} catch (error) { throw Object.assign(new BadRequest(messageOf(error)), { status: /already has its branch/.test(messageOf(error)) ? 409 : 400 }); }
	};

	/** A Git source sent for a sandbox: the one it was made with is fine (and ignored), another is refused. */
	const sandboxGit = (env, git) => {
		if (!git) return;
		const made = env.sandbox.git?.repo ?? (env.sandbox.repos?.length === 1 ? env.sandbox.repos[0] : null);
		if (made !== git.repo) throw new BadRequest('A sandbox keeps the repository it was made with: start a new sandboxed session for another.');
	};

	const start = async (body) => {
		if (body?.sandbox) return startSandbox(body);
		const git = checkGit(body?.git);
		// No environment but repositories picked ("Default" in the picker): clone them, no environment to bind.
		const bare = (body?.id === undefined || body?.id === null || body?.id === '') && ((Array.isArray(body?.repos) && body.repos.length > 0) || git !== null);
		const env = bare ? { kind: 'repos', repos: [], folders: [] } : await find(body?.id);
		if (env.sandbox) {
			if (env.sandbox.state !== 'ready') throw new BadRequest(env.sandbox.state === 'creating' ? 'This sandbox is still being made.' : 'This sandbox is gone: start a new sandboxed session.');
			sandboxGit(env, git);
			return remoteReady(env);
		}
		const sessionId = typeof body?.sessionId === 'string' && body.sessionId ? text(body.sessionId, 'sessionId', 200) : null;
		// The newest start is the pick: an earlier one's Git source left for a session not made yet goes.
		if (!git || isRemote(env)) await forgetExpected();
		if (env.id) pendingGit.delete(env.id);
		if (isRemote(env)) {
			if (!optional('vertexRuntime')) throw new BadRequest('The runtime-tools bundle must be enabled before starting a session on another machine.');
			// `defer` (the web picker): a plugin's environment is made ready by its session's first command, not now.
			let checked = null;
			if (env.managed && (body?.defer === true || sandboxProviders.has(env.managed.by))) { /* its own workspace at the first message, or readyForSession */ }
			else if (env.managed) checked = await makeReady(env);
			else {
				try { checked = await startOperation(runnerOf(env), { action: 'preflight', tools: env.kind === 'ssh' ? ['bash', 'python3'] : ['bash'], timeoutMs: 20_000 }).done; }
				catch (error) { throw new BadRequest(messageOf(error)); }
				if (!checked.ready) throw new BadRequest(checked.checks.filter((c) => c.status === 'failed').map((c) => c.message).join(' '));
			}
			// A Git source: kept for the session bound next (a client that sends git only here gets a `pick`
			// token to send to bind); the clone and the session's own worktree are made at its first message.
			// Nothing is cloned now: the session's first message clones it there (cloneAtFirstMessage).
			let gitAnswer = null, pick = null;
			if (git) {
				gitAnswer = { repo: git.repo, branch: git.branch, newBranch: git.newBranch, path: null };
				pick = randomUUID();
				pendingGit.set(env.id, { at: Date.now(), token: pick, git: { ...git, branch: gitAnswer.branch } });
				await recordRecent(git);
			}
			const path = join(store.root, 'control', env.id);
			await mkdir(path, { recursive: true, mode: 0o700 });
			// The sidebar groups sessions by workspace: name it like Claude's "x100v · ~/GIT/Perso", never by its id.
			const workspace = await workspaceFor(path, sidebarName(env));
			env.lastUsedAt = new Date().toISOString(); await store.save();
			return { environment: view(env), workspaceId: workspace?.id ?? null, path, worktree: false, cloned: [], preflight: checked, ...(checked ? {} : { deferred: true }), ...(gitAnswer ? { git: gitAnswer, pick } : {}) };
		}
		// A Git source on this server: its clone, and the branch the session works on (git-pr-status).
		// Its folder only: the clone is made at the session's first message (cloneAtFirstMessage).
		if (git) {
			const path = await serverFolderFor(git);
			if (sessionId) await keepServerClone(sessionId, git, path);
			else expectedClone = { git, path, at: Date.now() };
			await recordRecent(git);
			const workspace = await workspaceFor(path);
			const gitAnswer = { repo: git.repo, branch: git.branch, newBranch: git.newBranch, path };
			if (bare) return { environment: null, workspaceId: workspace?.id ?? null, path, worktree: true, cloned: [], git: gitAnswer };
			env.lastUsedAt = new Date().toISOString();
			await store.save();
			return { environment: view(env), workspaceId: workspace?.id ?? null, path, worktree: true, cloned: [], git: gitAnswer };
		}
		// The repository button next to a cloud environment: repositories picked for this one session.
		let folders = foldersOf(env);
		if (body?.repos !== undefined && body.repos !== null) {
			if (!Array.isArray(body.repos) || body.repos.length > MAX_ITEMS) throw new BadRequest(`repos must be a list of at most ${MAX_ITEMS}.`);
			const picked = [...new Set(body.repos.map((r, i) => {
				const slug = repoSlug(r);
				if (!slug) throw new BadRequest(`repos[${i}] must be owner/repo or a github.com URL.`);
				return slug;
			}))];
			if (picked.length) folders = foldersOf({ kind: 'repos', repos: picked });
		}
		if (folders.length === 0) throw new BadRequest(env.kind === 'repos' ? 'Add a repository to this environment first.' : 'Add a folder to this environment first.');
		const cloned = [];
		for (const f of folders) {
			if (f.repo) {
				if ((await ensureClone(f.repo, f.path)).cloned) cloned.push(f.repo);
			} else if (!existsSync(f.path)) {
				throw new BadRequest(`${f.path} does not exist on the harness server.`);
			}
		}
		const workspace = await workspaceFor(folders[0].path);
		if (bare) return { environment: null, workspaceId: workspace?.id ?? null, path: folders[0].path, worktree: folders[0].worktree, cloned };
		env.lastUsedAt = new Date().toISOString();
		await store.save();
		return { environment: view(env), workspaceId: workspace?.id ?? null, path: folders[0].path, worktree: folders[0].worktree, cloned };
	};

	// ------------------------------------------------------------ sandboxed sessions

	/** The answer of start for a remote environment that is ready: its control folder and workspace. */
	const remoteReady = async (env, extra = {}) => {
		const path = join(store.root, 'control', env.id);
		await mkdir(path, { recursive: true, mode: 0o700 });
		// The sidebar groups sessions by workspace: name it like Claude's "x100v · ~/GIT/Perso", never by its id.
		const workspace = await workspaceFor(path, env.sandbox ? env.name : sidebarName(env));
		return { environment: view(env), workspaceId: workspace?.id ?? null, path, worktree: false, cloned: [], ...extra };
	};
	const sandboxes = createSandboxes({
		store,
		operation: (runner, request, options = {}) => startOperation(runner, request, options),
		runnerOf,
		providers: sandboxProviders,
		githubToken: () => githubToken(),
		ready: (env) => remoteReady(env),
		scripts: () => {
			const sandbox = runners()?.sandbox;
			if (!sandbox) throw new BadRequest('The runtime-tools bundle must be enabled for sandboxed sessions.');
			return sandbox;
		},
		isArchived: async (sessionId) => archivedNow(sessionId),
	});
	const archivedNow = (sessionId) => {
		try { return (optional('workspaceRegistry')?.archivedSessionIds ?? []).includes(sessionId); } catch { return false; }
	};

	/**
	 * Makes the sandbox of an unarchived session again (sandboxes.restore), waits until it is made,
	 * reruns the environment's setup script in it, and leaves the agent a note on what came back and
	 * what was lost. One at a time per session; resolves once done (or failed: the sandbox keeps why).
	 */
	const restoring = new Map();
	const restoreSandbox = (sessionId) => {
		if (restoring.has(sessionId)) return restoring.get(sessionId);
		const job = (async () => {
			const begun = await sandboxes.restore(sessionId);
			if (!begun) return;
			let data = await store.load();
			if (begun.restored && data.sessions[sessionId]) {
				// The copy of the deleted sandbox (its old workspace or container) must not be used again.
				delete data.sessions[sessionId].snapshot;
				await store.save();
			}
			await sandboxes.jobs.get(begun.key)?.catch(() => {});
			if (!begun.restored) return;
			data = await store.load();
			const record = data.sessions[sessionId];
			const env = record && data.environments.find((e) => e.id === record.envId);
			if (env?.sandbox?.state !== 'ready') return;
			await snapshotSandbox(sessionId);
			let setup = null;
			if (env.setup?.trim()) {
				setups.delete(sessionId);
				setup = await runSetup(sessionId, env, null).finally(() => setups.delete(sessionId));
			}
			data = await store.load();
			if (data.sessions[sessionId]) {
				data.sessions[sessionId].note = restoredNote(env, setup, new Date().toISOString());
				await store.save();
			}
		})().finally(() => restoring.delete(sessionId));
		restoring.set(sessionId, job);
		return job;
	};
	/** A deleted sandbox of a session that is not archived (now) is made again: once ready before, and not after a failed try under five minutes ago. */
	const RESTORE_RETRY_MS = 5 * 60_000;
	const restorable = (s) => Boolean(s) && (s.state === 'deleted' || s.state === 'deleting') && Boolean(s.readyAt || s.restoredFrom)
		&& (!s.error || Date.now() - Date.parse(s.deletedAt ?? s.createdAt) > RESTORE_RETRY_MS);
	const startSandbox = async (body) => {
		if (!optional('vertexRuntime')) throw new BadRequest('The runtime-tools bundle must be enabled for sandboxed sessions.');
		if (typeof body.sandbox === 'object' && body.sandbox !== null && body.sandbox.key !== undefined) {
			const key = text(body.sandbox.key, 'sandbox.key', 40, { required: true });
			try { return await sandboxes.status(key); } catch (error) { throw Object.assign(new BadRequest(messageOf(error)), { status: error.status ?? 400 }); }
		}
		const source = body.id === undefined || body.id === null || body.id === '' ? null : await find(body.id);
		if (source?.sandbox) throw new BadRequest('Pick the environment to sandbox, not a sandbox.');
		let repos = [];
		if (body.repos !== undefined && body.repos !== null) {
			if (!Array.isArray(body.repos) || body.repos.length > MAX_ITEMS) throw new BadRequest(`repos must be a list of at most ${MAX_ITEMS}.`);
			repos = [...new Set(body.repos.map((r, i) => {
				const slug = repoSlug(r);
				if (!slug) throw new BadRequest(`repos[${i}] must be owner/repo or a github.com URL.`);
				return slug;
			}))];
		}
		const git = checkGit(body.git);
		const title = typeof body.title === 'string' && body.title.trim() ? body.title : null;
		let begun;
		try { begun = await sandboxes.begin({ source, repos, git: git ? { ...git, work: title ? workBranch(title) : null } : null }); } catch (error) { throw Object.assign(new BadRequest(messageOf(error)), { status: error.status ?? 400 }); }
		if (git) await recordRecent(git);
		return begun;
	};

	/**
	 * The Coder dev box picked: each session gets a Coder workspace of its own (a sandbox made from
	 * the dev box, with its setup script and variables), made when its first message is sent and
	 * deleted when it is archived. The session is bound to it at once, so that archiving it while
	 * it is being made deletes it too. Answers the sandbox environment once made, or {error}.
	 */
	const SANDBOX_WAIT_MS = 20 * 60_000;
	const ownWorkspace = async (sessionId, env, signal, repos = []) => {
		let key;
		// The Git source picked for the session is cloned in its workspace (bind kept it); older clients send repos.
		const picked = (await store.load()).sessions[sessionId]?.git ?? null;
		try { key = (await sandboxes.begin({ source: env, repos: picked ? [] : repos, waitMs: 0, ...(picked ? { git: picked } : {}) })).sandbox.key; } catch (error) { return { error: messageOf(error) }; }
		let data = await store.load();
		const made = data.environments.find((e) => e.sandbox?.key === key);
		const record = data.sessions[sessionId];
		Object.assign(record, { envId: made.id, from: env.id });
		delete record.snapshot;
		await store.save();
		const job = sandboxes.jobs.get(key);
		if (job) {
			let stop;
			const stopped = new Promise((r) => { stop = r; signal?.addEventListener?.('abort', r, { once: true }); });
			const timer = setTimeout(stop, SANDBOX_WAIT_MS);
			try { await Promise.race([job, stopped]); } finally { clearTimeout(timer); signal?.removeEventListener?.('abort', stop); }
		}
		data = await store.load();
		const now = data.environments.find((e) => e.id === made.id);
		if (now?.sandbox?.state === 'ready') { await snapshotSandbox(sessionId); return { env: now }; }
		if (now?.sandbox?.state === 'creating') return { error: signal?.aborted ? 'stopped' : 'Coder is taking over twenty minutes to make the workspace: see it in Coder.' };
		return { error: now?.sandbox?.error ?? 'The workspace could not be made.' };
	};
	/** Keeps a copy of a session's own workspace once made, like any bound remote environment. */
	const snapshotSandbox = async (sessionId) => {
		const data = await store.load();
		const record = data.sessions[sessionId];
		const env = record && data.environments.find((e) => e.id === record.envId);
		if (!env?.sandbox || env.sandbox.state !== 'ready' || record.snapshot) return;
		record.snapshot = structuredClone(env);
		await store.save();
	};

	const bind = async (body, { pending = true } = {}) => {
		const sessionId = text(body?.sessionId, 'sessionId', 200, { required: true });
		const data = await store.load();
		const record = data.sessions[sessionId];
		if (record?.started) throw Object.assign(new BadRequest('This session has already started; its environment is fixed.'), { status: 409 });
		const git = checkGit(body.git);
		if (body.id === null || body.id === undefined || body.id === '') {
			delete data.sessions[sessionId];
			await store.save();
			// Cloud, Default with a Git source: kept for its first message, which clones it.
			if (git) {
				const path = await serverFolderFor(git);
				await keepServerClone(sessionId, git, path);
				await recordRecent(git);
				return { binding: null, git: { repo: git.repo, branch: git.branch, newBranch: git.newBranch, path } };
			}
			await keepServerClone(sessionId, null);
			return { binding: null };
		}
		const env = await find(body.id);
		if (env.sandbox && env.sandbox.state !== 'ready') throw new BadRequest(env.sandbox.state === 'creating' ? 'This sandbox is still being made.' : 'This sandbox is gone: start a new sandboxed session.');
		if (env.sandbox && Object.entries(data.sessions).some(([sid, r]) => sid !== sessionId && r.envId === env.id && !r.inherited)) throw Object.assign(new BadRequest('This sandbox already belongs to another session.'), { status: 409 });
		// The Coder dev box: the GitHub repositories picked for this session, cloned in its own workspace.
		let repos = [];
		if (body.repos !== undefined && body.repos !== null) {
			if (!env.managed || env.sandbox) throw new BadRequest('Repositories are picked per session only on the Coder dev box.');
			if (!Array.isArray(body.repos) || body.repos.length > MAX_ITEMS) throw new BadRequest(`repos must be a list of at most ${MAX_ITEMS}.`);
			repos = [...new Set(body.repos.map((r, i) => {
				const slug = repoSlug(r);
				if (!slug) throw new BadRequest(`repos[${i}] must be owner/repo or a github.com URL.`);
				return slug;
			}))];
		}
		// A sandbox has its repository already: the same one sent again is fine (clients send the pick to bind too).
		if (env.sandbox) sandboxGit(env, git);
		// A Git source sent here, or picked at start for this environment and handed back by its `pick` token.
		const pick = env.sandbox ? null : git ?? (isRemote(env) && pending ? takePendingGit(env.id, body.pick) : null);
		if (git && isRemote(env) && env.id) pendingGit.delete(env.id);
		let snapshot = isRemote(env) ? structuredClone(env) : null, gitRecord = null;
		if (env.sandbox?.git) gitRecord = { repo: env.sandbox.git.repo, branch: env.sandbox.git.branch ?? null, newBranch: env.sandbox.git.newBranch !== false, path: env.sandbox.git.path ?? null, workBranch: env.sandbox.git.workBranch ?? null };
		if (pick && isRemote(env)) {
			const work = pick.newBranch ? workBranch(body.title, sessionId) : null;
			if (env.managed && sandboxProviders.has(env.managed.by)) {
				// The Coder dev box: cloned in the session's own workspace when it is made (first message).
				gitRecord = { repo: pick.repo, branch: pick.branch, newBranch: pick.newBranch, work, path: null, workBranch: null };
			} else {
				// Cloned there, with the session's own worktree, at its first message (cloneAtFirstMessage).
				gitRecord = { repo: pick.repo, branch: pick.branch ?? null, newBranch: pick.newBranch, work, path: null, workBranch: null, pending: true };
			}
			if (git) await recordRecent(git);
		} else if (git && !env.sandbox) {
			// Cloud or server folders: the clone on this server and the session's branch, at its first message.
			const path = await serverFolderFor(git);
			await keepServerClone(sessionId, git, path);
			gitRecord = { repo: git.repo, branch: git.branch, newBranch: git.newBranch, path, workBranch: null };
			await recordRecent(git);
		}
		if (!git && !env.sandbox) await keepServerClone(sessionId, null);
		data.sessions[sessionId] = { envId: env.id, boundAt: new Date().toISOString(), ...(snapshot ? { snapshot } : {}), ...(gitRecord ? { git: gitRecord } : {}), ...(repos.length && !gitRecord ? { repos } : {}) };
		// Forget bindings of sessions that never started, after a day.
		const cutoff = Date.now() - 86_400_000;
		for (const [sid, r] of Object.entries(data.sessions)) if (!r.started && !r.snapshot && Date.parse(r.boundAt) < cutoff && sid !== sessionId) delete data.sessions[sid];
		await store.save();
		return { binding: bindingView(data.sessions[sessionId], env) };
	};

	const bindingView = (record, env) => (record && env ? {
		envId: env.id,
		name: env.name,
		kind: env.kind,
		sandbox: Boolean(env.sandbox),
		managed: Boolean(env.managed),
		repos: record.repos ?? [],
		started: record.started === true,
		setup: record.setup ? { status: record.setup.status, exitCode: record.setup.exitCode ?? null, output: record.setup.output ?? '' } : (env.setup.trim() ? { status: 'pending', exitCode: null, output: '' } : null),
		...(record.git ? { git: { repo: record.git.repo, branch: record.git.branch ?? null, newBranch: record.git.newBranch !== false, path: record.git.path ?? null, workBranch: record.git.workBranch ?? null } } : {}),
	} : null);

	/** Run the setup script once for a session, in its folder, with its variables. */
	const runSetup = (sessionId, env, cwd, signal) => {
		if (setups.has(sessionId)) return setups.get(sessionId);
		const promise = (async () => {
			const { vars } = parseEnv(env.env);
			if (isRemote(env)) {
				try {
					let output = '';
					const result = await startOperation(runnerOf(env), { action: 'exec', command: `set -e\n${env.setup}`, env: Object.fromEntries(vars), timeoutMs: SETUP_LIMIT_MS }, { signal, onEvent: (event) => { if (event.text) output = (output + event.text).slice(-OUTPUT_TAIL); } }).done;
					return { status: result.status === 'done' ? 'done' : 'failed', exitCode: result.exitCode, timedOut: result.status === 'timed_out', output, finishedAt: new Date().toISOString() };
				} catch (error) { return { status: 'failed', exitCode: null, output: messageOf(error), finishedAt: new Date().toISOString() }; }
			}
			const result = await run(['bash', '-e', '-s'], {
				cwd,
				input: env.setup,
				signal,
				timeoutMs: SETUP_LIMIT_MS,
				env: { ...process.env, ...Object.fromEntries(vars), DSH_ENVIRONMENT: env.name, BASH_ENV: '' },
			});
			return { status: result.code === 0 ? 'done' : 'failed', exitCode: result.code, timedOut: result.timedOut === true, output: result.output, finishedAt: new Date().toISOString() };
		})();
		setups.set(sessionId, promise);
		return promise;
	};

	// Shell calls: name and export file of the session's environment.
	ctx.inject(['shellEnv'], (sub) => {
		sub.shellEnv.register({
			name: 'environments',
			variables: {
				DSH_ENVIRONMENT: { description: 'Name of the Vertex Harness environment this session runs in.' },
				DSH_ENVIRONMENT_FILE: { description: 'Export file of that environment, sourced by BASH_ENV.' },
			},
			resolve: (execution) => {
				const header = execution.agent?.session?.header;
				if (!header) return {};
				// Synchronous: the store is loaded at start and kept in memory.
				const data = cached;
				if (!data) return {};
				const record = bindingOf(data, header);
				const env = record && data.environments.find((e) => e.id === record.envId);
				if (!env || isRemote(env)) return {};
				return { DSH_ENVIRONMENT: env.name, DSH_ENVIRONMENT_FILE: store.envFile(env.id) };
			},
		});
	});
	let cached = null;
	void store.load().then((d) => {
		cached = d;
	}).catch((error) => console.error(`[environments] state unavailable: ${messageOf(error)}`));

	// A session keeps the runner id it was bound with (its snapshot). After "Reset runner id" the
	// same Mac comes back under a new id, and the old one stays offline for good. Then the runner
	// carries `replaced`, the text every operation on it fails with (runtime-tools), rather than
	// "offline" forever. The session is not moved to the new id: two Macs can share a name and a
	// folder path, and a command must never land on another machine than the one chosen.
	const RECENT_MS = 60 * 60_000;
	const replacedRunner = (device) => {
		let devices;
		const hub = hubOf();
		try { devices = hub.list(); } catch { return; }
		if (!Array.isArray(devices)) return;
		// Right after a restart every Mac is still reconnecting; an id seen in the last hour is a
		// Mac that is asleep or offline, not one whose id was reset.
		if (typeof hub.booting === 'function' && hub.booting()) return;
		const bound = devices.find((d) => d.id === device.id);
		if (bound?.online || (bound?.lastSeen && Date.now() - Date.parse(bound.lastSeen) < RECENT_MS)) return;
		const holds = (d) => (d.roots ?? []).some((r) => typeof r === 'string' && (device.root === r || device.root.startsWith(r.endsWith('/') ? r : `${r}/`)));
		if (!devices.some((d) => d.id !== device.id && d.online && d.name === device.name && holds(d))) return;
		return `This session is bound to ${device.name}'s previous runner id, which has been offline for over an hour, while a Mac named ${device.name} with this folder is online under another id. If ${device.name}'s runner id was reset, start a new session on ${device.name}; its files there are unchanged. If it is another Mac with the same name, wake the Mac this session was started on.`;
	};

	/** Shared runtime resolution keeps commands and file tools on one destination. */
	const runtimeForSession = async (sessionId, suppliedHeader) => {
		let header = suppliedHeader, session = null;
		if (!header) {
			const sc = optional('sessionController');
			if (!sc) throw new BadRequest('Session service is unavailable.');
			const resolved = await sc.resolveAgent(sessionId);
			if (resolved.error || !resolved.agent) throw new BadRequest('No such session.');
			session = resolved.agent.session; header = session.header;
		}
		const data = await store.load(), record = bindingOf(data, header);
		const environment = record?.snapshot ?? (record && data.environments.find((e) => e.id === record.envId));
		if (record && header.id && !data.sessions[header.id]) { data.sessions[header.id] = { ...record, inherited: true }; await store.save(); }
		const vars = Object.fromEntries(parseEnv(environment?.env ?? '').vars);
		// A moved session: where it started (its tool list stays the one it started with, capability-profiles/lean.js).
		const startedOn = record?.moves?.[0]?.from;
		const moved = typeof startedOn === 'string' ? { startedOn } : {};
		if (isRemote(environment)) {
			const live = environment.sandbox ? data.environments.find((e) => e.id === environment.id) : undefined;
			const runner = runnerOf(environment), replaced = environment.sandbox ? sandboxes.gone(live ?? { sandbox: { state: 'deleted' } }) : environment.kind === 'device' ? replacedRunner(environment.device) : undefined;
			return { environment: view(environment), runner: replaced ? { ...runner, replaced } : runner, vars, sessionId: header.id, ...moved };
		}
		let cwd = header.cwd;
		try { if (session) cwd = optional('workingDirectory')?.get(session) ?? cwd; } catch { /* header */ }
		return { environment: environment ? view(environment) : null, runner: { kind: 'server', root: cwd }, vars, sessionId: header.id, ...moved };
	};
	// The repository a session was started on (a sandbox, a clone), for project-memory: a sandbox's
	// folder does not tell which repository it holds.
	const repoOfSession = async (sessionId) => {
		const data = await store.load();
		const record = data.sessions?.[sessionId];
		if (!record) return null;
		if (record.git?.repo) return record.git.repo;
		if (record.repos?.length === 1) return record.repos[0];
		// A sandbox started with `repos` keeps them on its environment (live, or its snapshot).
		const env = data.environments.find((e) => e.id === record.envId) ?? record.snapshot;
		const sandbox = env?.sandbox;
		return sandbox?.git?.repo ?? (sandbox?.repos?.length === 1 ? sandbox.repos[0] : null);
	};
	ctx.provide?.('vertexEnvironments', { find, runtimeForSession, readyForSession, manage, repoOfSession, prepareEnvironment: (environmentId) => start({ id: environmentId }), startGit: ({ sessionId, repo }) => start({ sessionId, git: { repo, newBranch: true } }), list: async () => (await store.load()).environments.filter((e) => !e.sandbox).map(view), bindSession: async (sessionId, environmentId, { preserveWorkingDirectory = false } = {}) => {
		const ready = await start({ id: environmentId });
		const resolved = await optional('sessionController')?.resolveAgent(sessionId);
		if (!resolved?.agent || resolved.error) throw new BadRequest('No such session.');
		const result = await bind({ sessionId, id: environmentId }, { pending: false });
		const wd = optional('workingDirectory');
		if (!wd?.set) throw new BadRequest('Working directory service is unavailable.');
		if (!preserveWorkingDirectory || isRemote(ready.environment)) await wd.set(resolved.agent, ready.path);
		return { ...result, ...ready };
	}, hosts: () => hostList(), placeOf: (sessionId) => placeOf(sessionId), prepareHost: (input) => prepareHost(input), move: (body) => move(body), moveState: (sessionId) => moveView(sessionId) });

	// ------------------------------------------------------------ hosts: where a new session (a project thread) runs

	/** The Coder dev box (a plugin's environment that also makes sandboxes): where `sandbox` hosts come from. */
	const sandboxSource = async () => (await store.load()).environments.find((e) => e.managed && !e.sandbox && sandboxProviders.has(e.managed.by)) ?? null;
	/**
	 * Where a new session can run: the harness server (`cloud`), a Coder workspace of its own (`sandbox`,
	 * when the Coder dev box plugin is active), and each computer running Vertex for Mac (`device`).
	 */
	const hostList = async () => {
		const out = [{ id: 'cloud', kind: 'cloud', name: 'Cloud', detail: 'The harness server: repositories cloned there, its own branch and worktree.', online: true }];
		const source = await sandboxSource();
		if (source) out.push({ id: 'sandbox', kind: 'sandbox', name: 'Sandbox', detail: `A Coder workspace of its own (${source.managed.label ?? source.managed.by}), Docker inside, deleted when the thread is archived.`, online: true });
		let devices = [];
		try { const hub = hubOf(); devices = hub.macs?.() ?? oneRowPerMac(hub.list() ?? []); } catch { /* no hub */ }
		for (const d of devices) {
			const home = d.roots?.find((r) => typeof r === 'string' && r.startsWith('/') && r !== '/') ?? null;
			out.push({ id: d.id, kind: 'device', name: d.name, detail: 'A computer running Vertex for Mac: its own files, commands run there.', online: d.online === true, home, folders: (d.folders ?? []).slice(0, 50) });
		}
		return out;
	};
	/** Where a session runs now, from its binding alone (no agent needed): `{ kind: cloud | sandbox | device | ssh, name, deviceId?, path? }`. */
	const placeOf = async (sessionId) => {
		const data = await store.load();
		const record = data.sessions[sessionId];
		if (!record) return { kind: 'cloud', name: 'Cloud' };
		const env = data.environments.find((e) => e.id === record.envId) ?? record.snapshot ?? null;
		if (!env) return { kind: 'cloud', name: 'Cloud' };
		if (env.sandbox) return { kind: 'sandbox', name: 'Sandbox', ...(env.sandbox.via === 'device' || env.kind === 'device' ? { deviceId: env.device?.id ?? null } : {}) };
		if (env.managed && sandboxProviders.has(env.managed.by)) return { kind: 'sandbox', name: 'Sandbox' };
		if (env.kind === 'device') return { kind: 'device', name: env.device.name, deviceId: env.device.id, path: (record.snapshot?.device ?? env.device).root };
		if (env.kind === 'ssh') return { kind: 'ssh', name: env.name, path: (record.snapshot?.ssh ?? env.ssh).root };
		return { kind: 'cloud', name: 'Cloud' };
	};
	/**
	 * Get a new session's place ready before the session exists: `{ host, repo?, root?, title? }` with host
	 * 'cloud', 'sandbox', or a computer (id or name). Answers `{ workspaceId, host, path?, bind }`: call
	 * `bind(sessionId)` once the session is made (cloud with a repository is kept by `startGit` instead).
	 */
	const prepareHost = async ({ sessionId, host = 'cloud', repo = null, root = null, title = null } = {}) => {
		const git = repo ? checkGit({ repo, newBranch: true }) : null;
		const wanted = typeof host === 'string' ? host.trim() : '';
		if (!wanted || /^cloud$/i.test(wanted)) {
			if (!git) return { host: { kind: 'cloud', name: 'Cloud' }, workspaceId: null, bind: async () => null };
			const ready = await start({ sessionId, git });
			return { host: { kind: 'cloud', name: 'Cloud' }, workspaceId: ready.workspaceId ?? null, path: ready.path, bind: async () => null };
		}
		if (/^sandbox$/i.test(wanted)) {
			const source = await sandboxSource();
			if (!source) throw new BadRequest('No sandbox here: the Coder dev box plugin is not active. Use the cloud or a computer.');
			const ready = await start({ id: source.id, defer: true });
			return { host: { kind: 'sandbox', name: 'Sandbox' }, workspaceId: ready.workspaceId ?? null, path: ready.path,
				bind: (id) => bind({ sessionId: id, id: source.id, ...(git ? { git } : {}), ...(title ? { title } : {}) }, { pending: false }) };
		}
		let devices = [];
		try { const hub = hubOf(); devices = hub.macs?.() ?? oneRowPerMac(hub.list() ?? []); } catch { /* no hub */ }
		const lower = wanted.toLowerCase();
		const device = devices.find((d) => d.id === wanted) ?? devices.find((d) => String(d.name ?? '').toLowerCase() === lower) ?? devices.find((d) => String(d.name ?? '').toLowerCase().includes(lower));
		if (!device) throw new BadRequest(`No computer "${wanted}". Hosts: cloud${(await sandboxSource()) ? ', sandbox' : ''}${devices.length ? ', ' + devices.map((d) => d.name).join(', ') : ' (no computer has signed in with Vertex for Mac)'}.`);
		if (!device.online) throw new BadRequest(`${device.name} is offline: Vertex for Mac must be open on it. Start the thread in the cloud, or try again once it is back.`);
		const homeDir = runnerHome(device);
		let folder = typeof root === 'string' && root.trim() ? root.trim() : null;
		if (folder?.startsWith('~/')) folder = `${homeDir}/${folder.slice(2)}`;
		if (!folder && !git) throw new BadRequest(`Name the folder on ${device.name} the thread works in (an absolute path, or ~/...).`);
		// With a repository the clone goes under the folder (default ~/Vertex), in the session's own worktree.
		folder ??= `${homeDir}/Vertex`;
		if (git) {
			// The clone goes under the folder at the first message, but the start below checks the folder now: make it.
			let dir;
			try { dir = await startOperation({ kind: 'device', device: { id: device.id, name: device.name }, root: homeDir }, { action: 'exec', command: `mkdir -p -- '${folder.replace(/'/g, "'\\''")}'`, timeoutMs: 20_000 }).done; } catch (error) { throw new BadRequest(messageOf(error)); }
			if (dir?.status !== 'done' || (dir.exitCode ?? 0) !== 0) throw new BadRequest(`${folder} could not be made on ${device.name}.`);
		}
		const made = await act({ action: 'device', device: { id: device.id, name: device.name, root: folder } });
		const ready = await start({ id: made.environment.id });
		return { host: { kind: 'device', name: device.name, deviceId: device.id }, workspaceId: ready.workspaceId ?? null, path: folder,
			bind: (id) => bind({ sessionId: id, id: made.environment.id, ...(git ? { git } : {}), ...(title ? { title } : {}) }, { pending: false }) };
	};

	// ------------------------------------------------------------ moving a started session

	const moving = new Set();
	/** The last move of each session: `{ state: 'running' | 'done' | 'failed', step, copied, size, error?, result?, startedAt, finishedAt? }`. */
	const moves = new Map();
	const moveView = (sessionId) => { const m = moves.get(sessionId); return m ? { ...m } : null; };
	const runnerHome = (device) => {
		const home = device?.roots?.find((r) => typeof r === 'string' && r.startsWith('/') && r !== '/');
		if (!home) throw new BadRequest(`${device?.name ?? 'This Mac'} has not said where its home folder is yet: open Vertex on it and try again.`);
		return home;
	};
	const deviceOf = (id) => {
		let devices = [];
		try { devices = hubOf().list() ?? []; } catch { /* no hub */ }
		return devices.find((d) => d.id === id);
	};
	/** Where a session works now: `{ kind: 'cloud' | 'device', path, device?, environment }`, or a refusal. */
	const locate = async (sessionId) => {
		const sc = optional('sessionController');
		if (!sc) throw new BadRequest('Session service is unavailable.');
		const resolved = await sc.resolveAgent(sessionId);
		if (resolved?.error || !resolved?.agent) throw Object.assign(new BadRequest('No such session.'), { status: 404 });
		const agent = resolved.agent, header = agent.session?.header ?? {};
		const runtime = await runtimeForSession(sessionId, header.id ? header : undefined);
		const base = { agent, header, environment: runtime.environment };
		if (runtime.environment?.sandbox) return { ...base, kind: runtime.runner.kind, refusal: 'A sandboxed session stays in its sandbox: it cannot be moved.' };
		if (runtime.runner.kind === 'ssh') return { ...base, kind: 'ssh', refusal: 'A session on an SSH runner cannot be moved; only between the cloud and a Mac.' };
		if (runtime.runner.kind === 'device') return { ...base, kind: 'device', path: runtime.runner.root, device: runtime.environment?.device ?? runtime.runner.device };
		let path = header.cwd;
		try { path = optional('workingDirectory')?.get(agent.session) ?? path; } catch { /* header */ }
		return { ...base, kind: 'cloud', path };
	};
	const folderName = (path) => String(path ?? '').split('/').filter(Boolean).pop() || 'workspace';
	/** GitHub credentials for git on this server, as git's environment (never argv, never .git/config). */
	const serverGitEnv = async () => {
		const token = await githubToken();
		if (!token) return {};
		return { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')}` };
	};

	/** What a session can move to: `GET /api/environments/move?sessionId=`. */
	const moveOptions = async (sessionId) => {
		const here = await locate(sessionId);
		let devices = [];
		// One row per Mac (runtime-tools/devices.js oneRowPerMac): its other copies of Vertex share it.
		try { const hub = hubOf(); devices = hub.macs?.() ?? oneRowPerMac(hub.list() ?? []); } catch { /* no hub */ }
		const name = folderName(here.path);
		return {
			from: { kind: here.kind, path: here.path ?? null, device: here.device ? { id: here.device.id, name: here.device.name } : null },
			refusal: here.refusal ?? (here.agent.status && here.agent.status !== 'idle' ? 'Wait until the current answer has finished.' : null),
			cloud: here.kind === 'device',
			move: moveView(sessionId),
			devices: devices.map((d) => {
				const home = d.roots?.[0] ?? null;
				const same = (d.folders ?? []).filter((f) => folderName(f) === name);
				return { id: d.id, name: d.name, online: d.online === true, home, suggested: same[0] ?? (home ? `${home}/Vertex/${name}` : null), folders: (d.folders ?? []).slice(0, 50) };
			}),
		};
	};

	/**
	 * Move a started session's workspace and rebind it: `POST /api/environments/move`
	 * `{ sessionId, to: 'cloud' }` or `{ sessionId, to: { deviceId, root? } }`.
	 */
	const move = async (body) => {
		const sessionId = text(body?.sessionId, 'sessionId', 200, { required: true });
		if (moving.has(sessionId)) throw Object.assign(new BadRequest(`This session is already being moved (${moves.get(sessionId)?.step ?? 'under way'} since ${moves.get(sessionId)?.startedAt?.slice(11, 16) ?? '?'} UTC): wait until it is done or fails.`), { status: 409 });
		moving.add(sessionId);
		const state = { state: 'running', step: 'checking', copied: 0, size: null, startedAt: new Date().toISOString() };
		moves.delete(sessionId); moves.set(sessionId, state);
		if (moves.size > 200) moves.delete(moves.keys().next().value);
		const running = runMove(sessionId, body, state).then((result) => {
			Object.assign(state, { state: 'done', step: 'done', result, finishedAt: new Date().toISOString() });
			return result;
		}, (error) => {
			Object.assign(state, { state: 'failed', error: messageOf(error), finishedAt: new Date().toISOString() });
			throw error;
		}).finally(() => moving.delete(sessionId));
		// A move takes from seconds to minutes, longer than a proxy lets one request wait: the
		// answer comes once it is done, or after a few seconds with its progress (clients then
		// read GET ?sessionId= until `move.state` is done or failed). What is refused at once is
		// still answered as an error.
		if (body?.wait === true) return running;
		running.catch(() => {});
		const early = await Promise.race([running.then(() => true, () => true), new Promise((r) => setTimeout(() => r(false), 4000).unref?.())]);
		if (early) return running;
		return { move: moveView(sessionId) };
	};

	const runMove = async (sessionId, body, state) => {
		{
			const here = await locate(sessionId);
			if (here.refusal) throw new BadRequest(here.refusal);
			if (here.header.parentSession || (here.header.delegationDepth ?? 0) > 0) throw new BadRequest('A sub-agent moves with its parent session: move the parent instead.');
			if (here.agent.status && here.agent.status !== 'idle') throw Object.assign(new BadRequest('Wait until the current answer has finished, then move the session.'), { status: 409 });
			const toCloud = body?.to === 'cloud';
			const toDevice = !toCloud && body?.to && typeof body.to === 'object' ? body.to : null;
			if (!toCloud && !toDevice) throw new BadRequest("to must be 'cloud' or { deviceId, root? }.");
			if (toCloud && here.kind === 'cloud') throw new BadRequest('This session already runs in the cloud.');
			const wd = optional('workingDirectory');
			if (!wd?.set) throw new BadRequest('Working directory service is unavailable.');
			const op = (runner, request, options = {}) => startOperation(runner, request, options);

			// The source runner, rooted at its home folder (where the package is staged).
			let source;
			if (here.kind === 'device') {
				const device = deviceOf(here.device.id);
				if (!device?.online) throw new BadRequest(`${here.device.name} is offline: open Vertex on it, then move the session.`);
				source = { runner: { kind: 'device', device: { id: device.id, name: device.name }, root: runnerHome(device) }, path: here.path, env: {} };
			} else {
				source = { runner: { kind: 'server', root: home() }, path: here.path, env: await serverGitEnv() };
			}
			// A move carries one project folder; a whole home folder would pack everything in it.
			const trim = (p) => String(p ?? '').replace(/\/+$/, '');
			if (!trim(source.path) || trim(source.path) === trim(source.runner.root)) throw new BadRequest(`This session works in the whole home folder of ${here.kind === 'device' ? here.device.name : 'the harness server'} (${source.path || '/'}), not in one project folder, so it cannot be moved: a move carries one folder.`);

			let deviceTarget = null;
			const id = randomUUID();
			const pick = async (info) => {
				if (toCloud) {
					const env = await serverGitEnv();
					const slug = info.kind === 'git' ? repoSlug(info.origin) : null;
					if (slug) {
						const clone = join(home(), 'repos', ...slug.split('/'));
						await ensureClone(slug, clone);
						return { runner: { kind: 'server', root: home() }, target: clone, mode: 'pool', fetch: true, env };
					}
					// No GitHub remote: a folder of its own on this server.
					const target = join(home(), 'moved', `${folderName(here.path)}-${id.slice(0, 8)}`);
					return { runner: { kind: 'server', root: home() }, target, mode: 'inplace', env };
				}
				const device = deviceOf(text(toDevice.deviceId, 'deviceId', 200, { required: true }));
				if (!device) throw new BadRequest('No such Mac.');
				if (!device.online) throw new BadRequest(`${device.name} is offline: open Vertex on it, then move the session.`);
				const homeDir = runnerHome(device);
				const root = toDevice.root ? String(toDevice.root) : `${homeDir}/Vertex/${info.kind === 'git' && repoSlug(info.origin) ? repoSlug(info.origin).split('/')[1] : folderName(here.path)}`;
				try { deviceTarget = checkDevice({ id: device.id, name: device.name, root }); } catch (error) { throw new BadRequest(messageOf(error)); }
				if (here.kind === 'device' && here.device.id === device.id && deviceTarget.root === here.path) throw new BadRequest('This session already works in that folder.');
				return {
					runner: { kind: 'device', device: { id: device.id, name: device.name }, root: homeDir }, target: deviceTarget.root, mode: 'inplace', env: {},
					check: (found, about) => {
						if (found.state === 'dirty') throw new BadRequest(`${deviceTarget.root} on ${device.name} has uncommitted changes: commit or stash them there, or pick another folder.`);
						if (about.kind === 'files' && (found.state === 'repo' || found.state === 'files')) throw new BadRequest(`${deviceTarget.root} on ${device.name} is not empty: pick an empty or new folder.`);
						if (about.kind === 'git' && found.state === 'files') throw new BadRequest(`${deviceTarget.root} on ${device.name} has files but is not a git repository: pick another folder.`);
						if (about.kind === 'git' && found.state === 'repo') {
							const a = repoSlug(found.origin) ?? found.origin, b = repoSlug(about.origin) ?? about.origin;
							if (a !== b) throw new BadRequest(`${deviceTarget.root} on ${device.name} is a clone of ${found.origin || 'another repository'}, not ${about.origin || 'this one'}: pick another folder.`);
							if (found.toplevel !== '1') throw new BadRequest(`${deviceTarget.root} is inside another repository: pick its top folder.`);
						}
					},
				};
			};

			const where = (kind, device) => kind === 'cloud' ? 'the cloud (the harness server)' : `${device?.name ?? 'the Mac'}`;
			const target = toCloud ? { kind: 'cloud' } : { kind: 'device' };
			const fromLabel = where(here.kind, here.device);
			const moved = await transferWorkspace({ startOperation: op, id, source, pick, onStep: (step, extra) => { state.step = step; if (extra?.size) state.size = extra.size; }, onProgress: (copied) => { state.copied = copied; }, stashMessage: `Vertex: moved to ${toCloud ? 'the cloud' : 'a Mac'} ${new Date().toISOString().slice(0, 16)}Z (session ${sessionId})` });

			// Rebind: the same session, its tools now act on the new place.
			const data = await store.load();
			const now = new Date().toISOString();
			const history = [...(data.sessions[sessionId]?.moves ?? []), { from: here.kind, fromPath: here.path, to: target.kind, toPath: moved.path, at: now }].slice(-20);
			let env = null, cwd;
			if (toCloud) {
				data.sessions[sessionId] = { envId: null, boundAt: now, started: true, moved: true, moves: history };
				cwd = moved.path;
				if (!moved.path.includes('/.agents/worktrees/')) await workspaceFor(moved.path);
			} else {
				const device = deviceOf(deviceTarget.id);
				({ environment: env } = await act({ action: 'device', device: { id: deviceTarget.id, name: device?.name ?? deviceTarget.name, root: moved.path } }));
				env = await find(env.id);
				data.sessions[sessionId] = { envId: env.id, boundAt: now, snapshot: structuredClone(env), started: true, moved: true, moves: history };
				cwd = join(store.root, 'control', env.id);
				await mkdir(cwd, { recursive: true, mode: 0o700 });
				await workspaceFor(cwd, sidebarName(env));
			}
			const toLabel = toCloud ? where('cloud') : where('device', env.device);
			const copied = moved.kind === 'git'
				? `Branch ${moved.branch ?? '(detached HEAD)'} at ${moved.head?.slice(0, 12)} was carried over${moved.ahead ? ` (with ${moved.ahead} commit${moved.ahead === 1 ? '' : 's'} the remote may not have)` : ''}, with ${moved.changed} changed file${moved.changed === 1 ? '' : 's'} and ${moved.untracked} new file${moved.untracked === 1 ? '' : 's'}. Files git ignores (dependencies, build output, logs) were not copied: install or rebuild them there when needed.`
				: 'The folder\'s files were copied.';
			data.sessions[sessionId].note = [
				`This session was moved from ${fromLabel} (${here.path}) to ${toLabel} (${moved.path}) at ${now}. The conversation continues unchanged, but its workspace is now ${moved.path} on ${toLabel}: paths and command results in earlier messages refer to the old place.`,
				copied,
				moved.stashed ? 'The old folder was cleaned: its changes were put in a git stash there, nothing was deleted.' : '',
				'Background jobs started before the move keep running where they were started.',
				env ? contextNote(env, foldersOf(env), null, platformOf(env)) : 'read, write, edit, glob, grep and bash act on the harness server again; remote_exec, remote_job and remote_files no longer apply to this session.',
				env && history[0]?.from === 'cloud' ? 'This session started in the cloud, so remote_exec, remote_job and remote_files stay out of its tool list (changing the list would make the model read the whole conversation again): use read, write, edit, glob, grep and bash, which run on the Mac.' : '',
			].filter(Boolean).join('\n');
			await store.save();
			cached = data;
			await wd.set(here.agent, cwd);
			// git-pr-status follows the branch in its new place (its chip, its worktree cleanup).
			try { await optional('vertexBranches')?.adopt?.(sessionId, toCloud && moved.kind === 'git' ? { branch: moved.branch, worktree: moved.path, repo: repoSlug(moved.origin) } : null); } catch (error) { console.error(`[environments] move: branch record: ${messageOf(error)}`); }
			return { moved: { ...moved, from: { kind: here.kind, path: here.path, device: here.device ? { id: here.device.id, name: here.device.name } : null }, to: { kind: target.kind, path: moved.path, device: env ? { id: env.device.id, name: env.device.name } : null } }, binding: env ? bindingView(data.sessions[sessionId], env) : null, cwd };
		}
	};

	// The next model step of a moved session tells the agent where it now works.
	// A sandboxed session's container goes with it: deleted when the session is archived
	// (dsh's own archive). The listener only admits the work; the delete runs after.
	ctx.on('workspace/session-archived', ({ sessionId }) => {
		if (typeof sessionId !== 'string') return;
		void sandboxes.archived(sessionId).catch((error) => console.error(`[environments] sandbox of ${sessionId}: ${messageOf(error)}`));
	});
	// Unarchived: its sandbox is made again at once, in the background (a Coder workspace takes
	// minutes, and the unarchive must not wait); a command sent meanwhile waits for it (readyForSession).
	ctx.on('workspace/session-unarchiving', ({ sessionId }) => {
		if (typeof sessionId !== 'string') return;
		void restoreSandbox(sessionId).catch((error) => console.error(`[environments] sandbox of ${sessionId} not made again: ${messageOf(error)}`));
	});
	const sweepSandboxes = () => {
		let archivedIds = new Set();
		try { archivedIds = new Set(optional('workspaceRegistry')?.archivedSessionIds ?? []); } catch { /* none */ }
		void sandboxes.sweep({ archivedIds }).catch((error) => console.error(`[environments] sandbox sweep: ${messageOf(error)}`));
	};
	const sweepTimer = setInterval(sweepSandboxes, SWEEP_MS);
	sweepTimer.unref?.();
	const firstSweep = setTimeout(sweepSandboxes, 30_000);
	firstSweep.unref?.();
	ctx.on?.('dispose', () => { clearInterval(sweepTimer); clearTimeout(firstSweep); });

	ctx.on('agent/pre-step', async (payload, next) => {
		const decision = await next();
		try {
			const header = payload.agent?.session?.header;
			if (decision?.kind === 'reject' || payload.signal?.aborted || !header?.id) return decision;
			const data = cached ?? await store.load();
			const record = data.sessions[header.id];
			if (!record?.note) return decision;
			const note = record.note;
			delete record.note;
			await store.save();
			const message = Object.freeze({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: note }], source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text: note }] } });
			return { ...decision, messages: [...(decision.messages ?? []), message] };
		} catch (error) {
			console.error(`[environments] move note: ${messageOf(error)}`);
			return decision;
		}
	}, { prepend: true });

	ctx.on('tools/pre-execute', async (execution, next) => {
		const header = execution.agent?.session?.header;
		if (!header) return next();
		const runtime = await runtimeForSession(header.id, header);
		if (runtime.runner.kind === 'ssh' || runtime.runner.kind === 'device') {
			// runtime-tools runs read/write/edit/glob/grep/bash on the runner itself;
			// without it, or for tools it cannot route, nothing may fall back to this server.
			const routing = optional('vertexRuntime')?.routesLocalTools === true;
			if (!(routing && ROUTED_ON_RUNNER.test(execution.name)) && LOCAL_ONLY.test(execution.name)) return { kind: 'deny', reason: `This session runs on ${runtime.runner.kind === 'ssh' ? 'an SSH host' : runtime.runner.device.name}, and ${execution.name} would act on the harness server instead. Use ${routing ? 'read, write, edit, glob, grep and bash (they run there), or ' : ''}remote_exec and remote_files.` };
		}
		return next();
	});

	/**
	 * A Git source is cloned when the session's first message is sent, never when it is picked:
	 * on this server, its clone and branch pick (before git-pr-status puts the session on its
	 * branch, so this runs first); on a Mac or SSH runner, the clone and the session's own worktree.
	 */
	/** sessionId → what its first message waits for now: { step: 'clone' | 'setup', repo?, place?, error?, at } */
	const preparing = new Map();
	const preparingOf = (data, sessionId) => {
		const now = preparing.get(sessionId);
		if (now && !(now.error && Date.now() - now.at > 120_000)) return { step: now.step, repo: now.repo ?? null, place: now.place ?? null, error: now.error ?? null };
		const record = data.sessions[sessionId];
		const waiting = data.pendingClones?.[sessionId]?.git ?? (record?.git?.pending && !record.started ? record.git : null);
		if (waiting) return { step: 'waiting', repo: waiting.repo, place: record?.snapshot ? placeName(record.snapshot) : null, error: null };
		if (record?.setup?.status === 'running') return { step: 'setup', repo: null, place: null, error: null };
		return null;
	};
	const cloneAtFirstMessage = async (header) => {
		const data = await store.load();
		const own = data.pendingClones?.[header.id];
		let server = own ?? null;
		if (!server && expectedClone && Date.now() - expectedClone.at < PENDING_GIT_MS && typeof header.cwd === 'string' && resolve(header.cwd) === resolve(expectedClone.path)) server = expectedClone;
		if (server) {
			if (own) delete data.pendingClones[header.id]; else expectedClone = null;
			await store.save();
			preparing.set(header.id, { step: 'clone', repo: server.git.repo, place: null, at: Date.now() });
			const placed = await placeOnServer(server.git);
			await chooseBranch(header.id, placed.path, placed.choice);
			const record = data.sessions[header.id];
			if (record?.git) { record.git.branch = placed.branch; await store.save(); }
			return null;
		}
		const record = data.sessions[header.id];
		if (!record?.git?.pending || record.started || !record.snapshot) return null;
		let env = record.snapshot;
		if (env.managed && Date.now() - (readyAt.get(env.id) ?? 0) >= READY_MS) await makeReady(await find(env.id));
		const git = record.git;
		delete git.pending;
		await store.save();
		preparing.set(header.id, { step: 'clone', repo: git.repo, place: placeName(env), at: Date.now() });
		const placed = await placeOnRunner(env, { repo: git.repo, branch: git.branch }, { work: git.work ?? null, session: header.id });
		env = record.snapshot;
		if (env.kind === 'ssh') env.ssh = { ...env.ssh, root: placed.path };
		else env.device = { ...env.device, root: placed.path };
		record.git = { repo: git.repo, branch: placed.branch, newBranch: git.newBranch, path: placed.path, workBranch: placed.work };
		await store.save();
		return null;
	};
	ctx.on('agent/pre-step', async (payload, next) => {
		const { agent, turn, step, signal } = payload;
		const header = agent?.session?.header;
		if (!header?.id || turn !== 1 || step !== 1 || (header.delegationDepth ?? 0) > 0 || signal?.aborted) return next();
		let failed = null;
		try {
			await cloneAtFirstMessage(header);
			preparing.delete(header.id);
		} catch (error) {
			failed = messageOf(error);
			console.error(`[environments] clone at first message: ${failed}`);
			preparing.set(header.id, { ...(preparing.get(header.id) ?? { step: 'clone' }), error: failed, at: Date.now() });
		}
		const decision = await next();
		if (!failed || decision?.kind === 'reject') return decision;
		const note = `The Git repository picked for this session could not be cloned: ${failed}\nTell the user, in one or two sentences, and suggest picking another repository or branch in a new session.`;
		return { ...decision, messages: [...(decision.messages ?? []), Object.freeze({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: note }], source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text: note }] } })] };
	}, { prepend: true });

	// First step of a bound session: setup script, then one context note.
	ctx.on('agent/pre-step', async (payload, next) => {
		const decision = await next();
		try {
			const { agent, turn, step, signal } = payload;
			const header = agent?.session?.header;
			if (decision?.kind === 'reject' || signal?.aborted || !header || turn !== 1 || step !== 1) return decision;
			const data = await store.load();
			const inherited = bindingOf(data, header);
			if (inherited && !data.sessions[header.id]) data.sessions[header.id] = { ...inherited, inherited: true, started: false };
			const record = data.sessions[header.id];
			if (!record || record.started) return decision;
			let env = record.snapshot ?? data.environments.find((e) => e.id === record.envId);
			record.started = true;
			if (!env) {
				await store.save();
				return decision;
			}
			// The Coder dev box: a workspace of this session's own, fully made before the first answer.
			if (env.managed && !env.sandbox && !record.inherited && sandboxProviders.has(env.managed.by)) {
				await store.save();
				const own = await ownWorkspace(header.id, env, signal, record.repos ?? []);
				if (own.error === 'stopped') return decision;
				if (own.error) {
					const note = `This session was to run in a Coder workspace of its own, which could not be made: ${own.error}\nTell the user, in one or two sentences, and suggest starting a new session on the Coder dev box. Do not run commands: there is no machine for them.`;
					return { ...decision, messages: [...(decision.messages ?? []), Object.freeze({ id: randomUUID(), role: 'user', content: [{ type: 'text', text: note }], source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text: note }] } })] };
				}
				env = own.env;
			}
			const wd = optional('workingDirectory');
			let cwd = header.cwd;
			try {
				cwd = wd?.get(agent.session) ?? cwd;
			} catch { /* header cwd */ }
			let setup = null;
			if (env.setup.trim() && !record.inherited) {
				try {
					optional('vertexCapabilities')?.assertToolAllowed(header.id, isRemote(env) ? 'remote_exec' : 'bash');
					record.setup = { status: 'running', startedAt: new Date().toISOString() };
					await store.save();
					setup = await runSetup(header.id, env, cwd, signal);
				} catch (error) { setup = { status: 'failed', exitCode: null, output: messageOf(error) }; }
				record.setup = setup;
				setups.delete(header.id);
			}
			await store.save();
			const note = contextNote(env, foldersOf(env), setup, platformOf(env));
			const message = Object.freeze({
				id: randomUUID(),
				role: 'user',
				content: [{ type: 'text', text: note }],
				source: { kind: SOURCE, form: 'snapshot', sections: [{ name: SOURCE, text: note }] },
			});
			return { ...decision, messages: [...(decision.messages ?? []), message] };
		} catch (error) {
			console.error(`[environments] first step: ${messageOf(error)}`);
			return decision;
		}
	}, { prepend: true });

	const options = () => {
		const out = { sandbox: sandboxes.available(Boolean(optional('vertexRuntime'))), workspaces: [], reposRoot: join(home(), 'repos'), home: home(), kinds: [{ kind: 'server', available: true }, { kind: 'repos', available: true }, { kind: 'ssh', available: Boolean(optional('vertexRuntime')) }, { kind: 'device', available: Boolean(optional('vertexRuntime')) }, ...UNAVAILABLE.map((u) => ({ ...u, available: false }))] };
		const registry = optional('workspaceRegistry');
		try {
			if (registry) out.workspaces = registry.list().map((w) => ({ id: w.id, title: w.title, path: w.path }));
		} catch (error) {
			console.error(`[environments] workspaces: ${messageOf(error)}`);
		}
		return out;
	};

	const route = (path, methods, handler) => ctx.connection.fetch.register({
		path,
		methods,
		requestBody: 'buffered',
		fetch: async (request) => {
			let body = null;
			if (request.method === 'POST') {
				try {
					body = await request.json();
				} catch {
					return json({ error: 'Send JSON.' }, 400);
				}
			}
			try {
				return json(await handler(body, request));
			} catch (error) {
				return json({ error: messageOf(error) }, error?.status ?? (error instanceof BadRequest ? 400 : 500));
			}
		},
	});

	route(STATE_PATH, ['GET'], async () => {
		const data = await store.load();
		// Sandboxes are not offered in the picker, but the sidebar marks where their workspaces run.
		return { environments: data.environments.filter((e) => !e.sandbox).map(view), sandboxes: data.environments.filter((e) => e.sandbox).map(view), options: options(), recentRepos: (data.recentRepos ?? []).slice(0, MAX_RECENT), defaultModes: DEFAULT_MODES };
	});
	route(SESSION_PATH, ['GET'], async (_body, request) => {
		const sessionId = new URL(request.url).searchParams.get('sessionId') ?? '';
		const data = await store.load();
		const record = data.sessions[sessionId];
		const env = record?.snapshot ?? (record && data.environments.find((e) => e.id === record.envId));
		return { binding: bindingView(record, env), preparing: preparingOf(data, sessionId) };
	});
	route(ACT_PATH, ['POST'], act);
	route(START_PATH, ['POST'], start);
	route(BIND_PATH, ['POST'], (body) => bind(body));
	route(MOVE_PATH, ['GET', 'POST'], async (body, request) => request.method === 'POST' ? move(body) : moveOptions(text(new URL(request.url).searchParams.get('sessionId'), 'sessionId', 200, { required: true })));
}
