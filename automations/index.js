/**
 * automations: Host half of the Automation tasks page.
 *
 * An automation is a prompt that runs on a schedule, each run in a new session
 * of its own (like scheduled tasks in the Claude app), with the model,
 * permission mode and workspace chosen for it. dsh's own Schedule service only
 * sends reminders back into the chat that created them, with no pause, no run
 * now and no form; its reminders keep working and stay reachable from the page.
 *
 * Routes (behind dsh's auth, `cache-control: no-store`):
 *   GET  /api/automations/state  tasks with their next run and recent runs,
 *        plus what the form offers: models, permission modes, workspaces,
 *        MCP connectors, the count of chat reminders, the Host time zone.
 *   POST /api/automations/act    { action, ... }: create, update, delete,
 *        pause, resume, run (run now).
 *   POST /api/automations/draft  { description }: asks the default LiteLLM
 *        model for a name, instructions and schedule, for the form to review.
 *
 * Storage: $DSH_HOME/automations/tasks.json (0600, atomic writes). One timer
 * for the earliest next run. A run missed while the harness was down runs once
 * when it comes back, if it is less than CATCH_UP_MS late; older ones are
 * skipped. A task whose run fails to start three times in a row is disabled.
 *
 * A run: create a session (workspace or folder), select the model, set the
 * permission mode, title it "<name> · <date>", send the instructions as the
 * first message, then follow the agent until it is idle again (or RUN_LIMIT_MS)
 * and record the outcome. A run that waits on an approval stays "running"
 * until someone answers it in that session.
 */

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { RuleError, checkRule, describe, nextRun } from '@local/vertex-kit/schedule';
import { validateChecks, verifyChecks } from '@local/vertex-kit/acceptance';
import { COMPUTE } from '@local/vertex-kit/services';
import { modelCatalog } from '@local/vertex-kit/models';

/** Cordis services: the authenticated Fetch route table and the Session API. */
export const inject = ['connection', 'sessionController'];

export const STATE_PATH = '/api/automations/state';
export const ACT_PATH = '/api/automations/act';
export const DRAFT_PATH = '/api/automations/draft';
export const HOOK_PATH = '/api/automations/hook';

/** GitHub webhook events a task can listen to (the form offers these). */
export const GITHUB_EVENTS = ['push', 'pull_request', 'pull_request_review', 'issues', 'issue_comment', 'release', 'workflow_run', 'check_suite', 'create', 'delete'];
const MAX_INPUT = 12_000;

const MAX_NAME = 120;
const MAX_PROMPT = 20_000;
const MAX_RUNS = 20;
const MAX_FAILURES = 3;
const CATCH_UP_MS = 12 * 3_600_000;
const RUN_LIMIT_MS = 6 * 3_600_000;
const MAX_TIMER_MS = 3_600_000;
const NOTIFY = ['never', 'failure', 'always'];

class BadRequest extends Error {}
function validateWorkflowSettings(task) {
  if (task.workflow && (task.capabilityProfileId || task.model || task.permission || task.workspaceId || task.connectors?.length || task.checks?.length)) throw new BadRequest('Configure execution settings and acceptance checks on the workflow steps.');
}

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

function messageOf(error) {
	if (error?.name === 'TimeoutError') return 'The model did not answer in time.';
	if (error && typeof error === 'object' && typeof error.message === 'string') return error.message;
	return String(error);
}

function dshHome() {
	return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

/** The Host's own zone, the form's default. */
export function hostZone() {
	return process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

// ------------------------------------------------------------------ store

/** tasks.json: read once, written whole on every change. */
export function createStore(file = join(dshHome(), 'automations', 'tasks.json')) {
	let tasks = null;
	let writing = Promise.resolve();
	return {
		async load() {
			if (tasks !== null) return tasks;
			try {
				const data = JSON.parse(await readFile(file, 'utf8'));
				tasks = Array.isArray(data?.tasks) ? data.tasks : [];
			} catch (error) {
				if (error?.code !== 'ENOENT') console.error(`[automations] could not read ${file}: ${messageOf(error)}`);
				tasks = [];
			}
			return tasks;
		},
		save() {
			const payload = `${JSON.stringify({ version: 1, tasks }, null, 2)}\n`;
			writing = writing.then(async () => {
				await mkdir(join(file, '..'), { recursive: true, mode: 0o700 });
				const tmp = `${file}.${process.pid}.tmp`;
				await writeFile(tmp, payload, { mode: 0o600 });
				await rename(tmp, file);
			}).catch((error) => console.error(`[automations] could not write ${file}: ${messageOf(error)}`));
			return writing;
		},
	};
}

// -------------------------------------------------------------- validation

function text(value, field, max, required) {
	if (value === undefined || value === null) {
		if (required) throw new BadRequest(`${field} is required.`);
		return undefined;
	}
	if (typeof value !== 'string') throw new BadRequest(`${field} must be text.`);
	const trimmed = value.trim();
	if (required && trimmed === '') throw new BadRequest(`${field} is required.`);
	if (trimmed.length > max) throw new BadRequest(`${field} is longer than ${max} characters.`);
	return trimmed;
}

/** Keep the fields a task may carry, checked. `partial` for updates. */
export function checkTask(input, partial = false) {
	if (input === null || typeof input !== 'object') throw new BadRequest('task must be an object.');
	const out = {};
	const name = text(input.name, 'Name', MAX_NAME, !partial);
	if (name !== undefined) out.name = name;
	const prompt = text(input.prompt, 'Instructions', MAX_PROMPT, !partial);
	if (prompt !== undefined) out.prompt = prompt;
	if (input.workflow !== undefined) {
		const w = input.workflow;
		if (w !== null && (typeof w?.id !== 'string' || !/^[\w.-]{1,100}$/.test(w.id) || !Number.isSafeInteger(w.version) || w.version < 1 || (w.inputs !== undefined && (w.inputs === null || typeof w.inputs !== 'object' || Array.isArray(w.inputs) || JSON.stringify(w.inputs).length > 20_000)))) throw new BadRequest('workflow must contain id, version and bounded named inputs.');
		out.workflow = w === null ? null : { id: w.id, version: w.version, inputs: w.inputs ?? {} };
	}
	if (input.schedule !== undefined) {
		try {
			out.schedule = input.schedule === null ? null : checkRule(input.schedule);
		} catch (error) {
			if (error instanceof RuleError) throw new BadRequest(error.message);
			throw error;
		}
	}
	if (input.github !== undefined) {
		const g = input.github;
		if (g !== null) {
			const events = Array.isArray(g?.events) ? [...new Set(g.events)] : [];
			if (events.length === 0 || events.some((e) => !GITHUB_EVENTS.includes(e))) throw new BadRequest(`github.events must list events from ${GITHUB_EVENTS.join(', ')}.`);
			const repo = typeof g.repo === 'string' ? g.repo.trim() : '';
			if (repo !== '' && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new BadRequest('github.repo must be owner/name, or empty for any repository.');
			const actions = typeof g.actions === 'string' ? g.actions.split(',').map((a) => a.trim()).filter(Boolean) : Array.isArray(g.actions) ? g.actions.filter((a) => typeof a === 'string' && a) : [];
			if (actions.some((a) => !/^[a-z_]{1,40}$/.test(a))) throw new BadRequest('github.actions must be action names like opened, closed.');
			out.github = { events, repo, actions };
		} else out.github = null;
	}
	if (input.api !== undefined) out.api = input.api === true;
	if (input.permission !== undefined) {
		if (input.permission !== null && (typeof input.permission !== 'string' || !/^[\w-]{1,64}$/.test(input.permission))) throw new BadRequest('permission must be a preset name.');
		out.permission = input.permission || null;
	}
	if (input.model !== undefined) {
		const m = input.model;
		if (m !== null && (typeof m?.provider !== 'string' || typeof m?.model !== 'string' || m.provider === '' || m.model === '')) throw new BadRequest('model must be { provider, model } or null.');
		out.model = m === null ? null : { provider: m.provider, model: m.model, ...(typeof m.reasoningEffort === 'string' && m.reasoningEffort ? { reasoningEffort: m.reasoningEffort } : {}) };
	}
	// A project's own scheduled task (project-threads): its runs are threads of that project.
	if (input.projectId !== undefined) {
		if (input.projectId !== null && (typeof input.projectId !== 'string' || !/^[\w.-]{1,200}$/.test(input.projectId))) throw new BadRequest('projectId must name a project, or be null.');
		out.projectId = input.projectId || null;
	}
	if (input.workspaceId !== undefined) {
		if (input.workspaceId !== null && typeof input.workspaceId !== 'string') throw new BadRequest('workspaceId must be text or null.');
		out.workspaceId = input.workspaceId || null;
	}
	if (input.capabilityProfileId !== undefined) {
		if (input.capabilityProfileId !== null && (typeof input.capabilityProfileId !== 'string' || !/^[\w.-]{1,100}$/.test(input.capabilityProfileId))) throw new BadRequest('capabilityProfileId must name a capability profile.');
		out.capabilityProfileId = input.capabilityProfileId;
	}
	if (input.connectors !== undefined) {
		if (input.connectors !== null && (!Array.isArray(input.connectors) || input.connectors.some((c) => typeof c !== 'string' || !/^[\w.-]{1,64}$/.test(c)))) throw new BadRequest('connectors must be a list of connector names, or null for all.');
		out.connectors = input.connectors === null ? null : [...new Set(input.connectors)];
	}
	if (input.checks !== undefined) {
		try { out.checks = validateChecks(input.checks); } catch (error) { throw new BadRequest(error.message); }
	}
	if (input.notify !== undefined) {
		const n = input.notify ?? {};
		const mode = n.mode ?? 'never';
		if (!NOTIFY.includes(mode)) throw new BadRequest(`notify.mode must be one of ${NOTIFY.join(', ')}.`);
		const url = typeof n.url === 'string' ? n.url.trim() : '';
		if (url !== '') {
			let parsed;
			try {
				parsed = new URL(url);
			} catch {
				throw new BadRequest('notify.url must be a URL.');
			}
			if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new BadRequest('notify.url must be http or https.');
		}
		if (mode !== 'never' && url === '') throw new BadRequest('Add a webhook URL to be notified.');
		out.notify = { mode, url };
	}
	return out;
}

/** True when the task has at least one way to start. */
export function hasTrigger(task) {
	return Boolean(task.schedule || task.github || task.api);
}

const newSecret = () => randomBytes(24).toString('hex');

function safeEqual(a, b) {
	const x = Buffer.from(String(a));
	const y = Buffer.from(String(b));
	return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Check one hook request against a task. Returns { ok, input, why, pong }.
 * GitHub: X-Hub-Signature-256 over the raw body, event in the task's list,
 * repository and action filters. API: `Authorization: Bearer <secret>`, the
 * body (JSON `input`, or text) appended to the instructions.
 */
export function checkHook(task, headers, raw) {
	const event = headers.get('x-github-event');
	if (event) {
		if (!task.github) return { ok: false, why: 'no GitHub trigger' };
		const signature = headers.get('x-hub-signature-256') ?? '';
		const expected = `sha256=${createHmac('sha256', task.secret).update(raw).digest('hex')}`;
		if (!safeEqual(signature, expected)) return { ok: false, why: 'bad signature' };
		if (event === 'ping') return { ok: true, pong: true };
		if (!task.github.events.includes(event)) return { ok: true, ignored: `event ${event} is not one this task listens to` };
		let payload;
		try {
			payload = JSON.parse(raw.toString('utf8'));
		} catch {
			return { ok: true, ignored: 'the payload is not JSON (set the webhook content type to application/json)' };
		}
		const repo = payload?.repository?.full_name ?? '';
		if (task.github.repo && repo.toLowerCase() !== task.github.repo.toLowerCase()) return { ok: true, ignored: `repository ${repo} is filtered out` };
		const action = payload?.action ?? '';
		if (task.github.actions?.length && !task.github.actions.includes(action)) return { ok: true, ignored: `action ${action || '(none)'} is filtered out` };
		return { ok: true, input: githubInput(event, payload, headers.get('x-github-delivery')) };
	}
	if (!task.api) return { ok: false, why: 'no API trigger' };
	const auth = headers.get('authorization') ?? '';
	if (!safeEqual(auth, `Bearer ${task.secret}`)) return { ok: false, why: 'bad token' };
	let input = '';
	const text = raw.toString('utf8').trim();
	if (text) {
		try {
			const body = JSON.parse(text);
			input = typeof body?.input === 'string' ? body.input : JSON.stringify(body, null, 2);
		} catch {
			input = text;
		}
	}
	return { ok: true, input: input ? `Input from the API call:\n${input.slice(0, MAX_INPUT)}` : '' };
}

/** A readable summary of a GitHub event, then the payload, capped. */
function githubInput(event, p, delivery) {
	const lines = [`This run was triggered by the GitHub event \`${event}\`${p?.action ? ` (action \`${p.action}\`)` : ''}${p?.repository?.full_name ? ` on ${p.repository.full_name}` : ''}.`];
	const item = p?.pull_request ?? p?.issue ?? p?.release ?? p?.workflow_run ?? p?.check_suite ?? null;
	if (item?.title || item?.name) lines.push(`Title: ${item.title ?? item.name}`);
	if (item?.html_url) lines.push(`Link: ${item.html_url}`);
	if (p?.ref) lines.push(`Ref: ${p.ref}`);
	if (p?.sender?.login) lines.push(`By: ${p.sender.login}`);
	if (event === 'push' && Array.isArray(p?.commits)) lines.push(`Commits: ${p.commits.length}${p.compare ? ` (${p.compare})` : ''}`);
	if (delivery) lines.push(`Delivery: ${delivery}`);
	let json = JSON.stringify(p);
	if (json.length > MAX_INPUT) json = `${json.slice(0, MAX_INPUT)}…(truncated)`;
	lines.push('', 'Payload:', '```json', json, '```');
	return lines.join('\n');
}

// ------------------------------------------------------------------- runs

/** The first message of a run: the instructions, plus the connector scope. */
export function runPrompt(task, input) {
	const parts = [task.prompt];
	if (input) parts.push(input);
	if (Array.isArray(task.connectors)) {
		parts.push(task.connectors.length === 0
			? '(This is a scheduled task. Do not use any MCP connector tools.)'
			: `(This is a scheduled task. Of the MCP connectors, use only: ${task.connectors.join(', ')}.)`);
	}
	return parts.join('\n\n');
}

function runTitle(task, ms, zone) {
	const when = new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
	return `${task.name} · ${when}`.slice(0, 200);
}

async function notify(task, run) {
	const mode = task.notify?.mode ?? 'never';
	if (mode === 'never' || !task.notify?.url) return;
	if (mode === 'failure' && run.status !== 'failed') return;
	const title = run.status === 'failed' ? `Automation failed: ${task.name}` : `Automation finished: ${task.name}`;
	const body = run.status === 'failed' ? (run.error ?? 'The run failed.') : `Run started ${run.startedAt}, finished ${run.finishedAt}.`;
	try {
		await fetch(task.notify.url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', title, tags: run.status === 'failed' ? 'warning' : 'white_check_mark' },
			body: JSON.stringify({ title, message: body, task: { id: task.id, name: task.name }, run }),
			signal: AbortSignal.timeout(15_000),
		});
	} catch (error) {
		console.error(`[automations] notify ${task.id}: ${messageOf(error)}`);
	}
}

/** How the session's last turn ended: { kind, error? }, or null. */
function lastTurnEnd(agent, after = 0) {
	try {
		const events = agent.session.ownEvents();
		for (let i = events.length - 1; i >= after; i--) {
			const event = events[i];
			if (event?.type === 'turn/end') return (event.data ?? event).reason ?? null;
		}
	} catch (error) {
		console.error(`[automations] read turn end: ${messageOf(error)}`);
	}
	return null;
}

/** Public view of a task, with what the list needs. */
function view(task, running) {
	const login = process.env.VERTEX_USER || process.env.HARNESS_USER;
	return {
		...task,
		label: task.schedule ? describe(task.schedule) : '',
		running: running.has(task.id),
		hookPath: login ? `/__hooks/${login}/${task.id}` : `${HOOK_PATH}?task=${task.id}`,
	};
}

// -------------------------------------------------------------------- body

/**
 * Host plugin body.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
	const store = createStore();
	const running = new Map();
	let timer = null;
	let stopped = false;
	const sc = ctx.sessionController;
	const optional = (name) => {
		try {
			return ctx.get(name);
		} catch {
			return undefined;
		}
	};

	const find = async (id) => {
		const task = (await store.load()).find((t) => t.id === id);
		if (task === undefined) throw new BadRequest('No such task. Refresh the page.');
		return task;
	};

	const reschedule = (task, now = Date.now()) => {
		task.nextRunAt = task.status === 'active' && task.schedule ? (nextRun(task.schedule, now) ?? null) : null;
		// A one-time schedule that has passed ends the task, unless a webhook can still start it.
		if (task.status === 'active' && task.schedule && task.nextRunAt === null && !task.github && !task.api) {
			task.status = 'ended';
		}
		if (typeof task.nextRunAt === 'number') task.nextRunAt = new Date(task.nextRunAt).toISOString();
	};

	const arm = async () => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
		if (stopped) return;
		const tasks = await store.load();
		const next = tasks.filter((t) => t.status === 'active' && t.nextRunAt).map((t) => Date.parse(t.nextRunAt)).sort((a, b) => a - b)[0];
		if (next === undefined) return;
		const delay = Math.min(Math.max(next - Date.now(), 0), MAX_TIMER_MS);
		timer = setTimeout(() => {
			timer = null;
			tick().catch((error) => console.error(`[automations] tick: ${messageOf(error)}`));
		}, delay);
	};

	const tick = async () => {
		const now = Date.now();
		const tasks = await store.load();
		let changed = false;
		for (const task of tasks) {
			if (task.status !== 'active' || !task.nextRunAt) continue;
			const due = Date.parse(task.nextRunAt);
			if (due > now) continue;
			const late = now - due;
			reschedule(task, now);
			changed = true;
			if (late > CATCH_UP_MS) {
				record(task, { id: randomUUID(), trigger: 'schedule', scheduledAt: new Date(due).toISOString(), startedAt: new Date(now).toISOString(), finishedAt: new Date(now).toISOString(), status: 'skipped', error: 'The harness was not running at that time.' });
				continue;
			}
			if (running.has(task.id)) {
				record(task, { id: randomUUID(), trigger: 'schedule', scheduledAt: new Date(due).toISOString(), startedAt: new Date(now).toISOString(), finishedAt: new Date(now).toISOString(), status: 'skipped', error: 'The previous run was still going.' });
				continue;
			}
			// A paused project (project settings) starts nothing, its scheduled tasks included.
			if (task.projectId && await projectPaused(task.projectId)) {
				record(task, { id: randomUUID(), trigger: 'schedule', scheduledAt: new Date(due).toISOString(), startedAt: new Date(now).toISOString(), finishedAt: new Date(now).toISOString(), status: 'skipped', error: 'The project is paused.' });
				continue;
			}
			start(task, 'schedule', due);
		}
		if (changed) await store.save();
		await arm();
	};

	const projectPaused = async (projectId) => {
		try { return Boolean((await optional('projectSettings')?.get?.(projectId))?.paused); } catch { return false; }
	};

	const record = (task, run) => {
		task.runs = [run, ...(task.runs ?? []).filter((r) => r.id !== run.id)].slice(0, MAX_RUNS);
	};

	/** Start one run in the background; resolves once the session has the prompt. */
	const start = (task, trigger, scheduledMs = Date.now(), input = '') => {
		const run = { id: randomUUID(), checks: structuredClone(task.checks ?? []), trigger, scheduledAt: new Date(scheduledMs).toISOString(), startedAt: new Date().toISOString(), status: 'starting', sessionId: null };
		record(task, run);
		running.set(task.id, run);
		const admitted = (async () => {
			if (task.workflow) {
				validateWorkflowSettings(task);
				const missions = optional('vertexMissions');
				if (!missions?.act || !missions?.state) throw new BadRequest('The workflow runner is unavailable.');
				const answer = await missions.act({ action: 'workflow.run', ...task.workflow });
				run.workflowRunId = answer.run.id;
				run.status = 'running';
				await store.save();
				return { workflowRunId: answer.run.id, missions };
			}
			const registry = optional('workspaceRegistry');
			const request = {};
			if (task.workspaceId && registry?.get(task.workspaceId)) request.workspaceId = task.workspaceId;
			else request.cwd = join(process.env.HOME ?? homedir(), 'workspace');
			const { sessionId } = await sc.create(request);
			run.sessionId = sessionId;
			if (task.capabilityProfileId) {
				const capabilities = optional('vertexCapabilities');
				if (!capabilities?.bindSession) throw new BadRequest('Capability enforcement is unavailable; the automation cannot start.');
				await capabilities.bindSession(sessionId, task.capabilityProfileId);
			}
			// The run's model requests wait in the background lane of the model queue
			// (compute-queue's `vertexCompute`); without the queue they go out as they are.
			await optional(COMPUTE)?.setLane?.(sessionId, 'background');
			if (task.model) await sc.selectModel({ sessionId, ...task.model });
			const resolved = await sc.resolveAgent(sessionId);
			if ('error' in resolved) throw resolved.error;
			const agent = resolved.agent;
			if (task.permission) {
				const presets = optional('permissionPresets');
				if (presets === undefined) throw new Error('Permission modes are not available on this harness.');
				presets.set(agent.session, task.permission);
			}
			try {
				await sc.rename({ sessionId, title: runTitle(task, scheduledMs, task.schedule?.timeZone ?? hostZone()) });
			} catch (error) {
				console.error(`[automations] rename ${sessionId}: ${messageOf(error)}`);
			}
			run.startEventCount = agent.session.ownEvents().length;
			await sc.prompt({ requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text: runPrompt(task, input) }] }, AbortSignal.timeout(60_000));
			run.status = 'running';
			task.failures = 0;
			await store.save();
			return agent;
		})();
		admitted.then(async (agent) => {
			if (agent.workflowRunId) {
				const deadline = Date.now() + RUN_LIMIT_MS;
				while (!stopped && Date.now() < deadline) {
					const child = (await agent.missions.state()).runs.find((r) => r.id === agent.workflowRunId);
					if (!child) { run.status = 'uncertain'; run.error = 'The workflow run is no longer available.'; return; }
					run.sessionId = child.sessionId;
					if (!['queued', 'running'].includes(child.status)) { run.status = child.status === 'cancelled' ? 'failed' : child.status; run.receipt = child.receipt; run.error = child.error; return; }
					await new Promise((resolve) => setTimeout(resolve, 500));
				}
				run.status = 'uncertain'; run.error = 'The workflow is no longer followed; inspect its run before retrying.'; return;
			}
			// Let the driver claim the message, then wait for quiet.
			await new Promise((resolve) => setTimeout(resolve, 1_000));
			const limit = new Promise((resolve) => setTimeout(() => resolve('limit'), RUN_LIMIT_MS).unref?.());
			const outcome = await Promise.race([agent.whenIdle().then(() => 'idle'), limit]);
			if (outcome !== 'idle') {
				run.status = 'failed';
				run.error = 'Still running after 6 hours; outcome is uncertain. Open the session before starting another run.';
				run.status = 'uncertain';
				return;
			}
			const end = lastTurnEnd(agent, run.startEventCount ?? 0);
			if (end?.kind === 'error') {
				run.status = 'failed';
				run.error = String(end.error?.message ?? 'The turn failed.').slice(0, 500);
			} else if (end?.kind === 'aborted') {
				run.status = 'failed';
				run.error = 'The run was stopped.';
			} else if (end?.kind !== 'completed') {
				run.status = end ? 'unverified' : 'uncertain';
				run.error = end ? `The turn ended with ${end.kind}; completion has not been verified.` : 'No completed turn was observed for this prompt.';
			} else {
				let cwd = agent.session?.header?.cwd ?? agent.session?.meta?.cwd;
				try { cwd = optional('workingDirectory')?.get(agent.session) ?? cwd; } catch {}
				run.receipt = await verifyChecks(run.checks, { cwd });
				run.status = run.receipt.status;
				if (run.status === 'failed') run.error = 'One or more acceptance checks failed.';
			}
		}, async (error) => {
			run.status = 'failed';
			run.error = messageOf(error);
			task.failures = (task.failures ?? 0) + 1;
			if (trigger === 'schedule' && task.failures >= MAX_FAILURES && task.status === 'active') {
				task.status = 'disabled';
				task.disabledReason = `Disabled after ${task.failures} failed runs: ${run.error}`;
				task.nextRunAt = null;
			}
		}).catch((error) => { run.status = 'uncertain'; run.error = `Outcome tracking failed: ${messageOf(error)}`; }).finally(async () => {
			run.finishedAt = new Date().toISOString();
			if (running.get(task.id) === run) running.delete(task.id);
			await store.save();
			await arm();
			await notify(task, run);
		});
		return admitted.then(() => run, () => run);
	};

	const options = async () => {
		const capabilityProfiles = optional('vertexCapabilities');
		const missionService = optional('vertexMissions');
		const workflowOptions = missionService?.state ? (await missionService.state()).workflows.map((w) => ({ id: w.id, name: w.name, versions: w.versions.map((v) => ({ number: v.number, inputs: v.inputs })) })) : [];
		const out = { workflows: workflowOptions, capabilityProfiles: capabilityProfiles?.state ? (await capabilityProfiles.state()).profiles ?? [] : [], timeZone: hostZone(), githubEvents: GITHUB_EVENTS, models: [], defaultModel: null, permissions: [], defaultPermission: null, workspaces: [], connectors: [], reminders: 0 };
		try {
			const catalog = await modelCatalog({ modelController: optional('modelController'), sessionController: sc });
			out.defaultModel = catalog.default ?? null;
			out.models = (catalog.groups ?? []).flatMap((g) => g.models.map((m) => ({ provider: g.id, providerName: g.name, model: m.id, name: m.name, efforts: Object.keys(m.reasoning?.efforts ?? {}) })));
		} catch (error) {
			console.error(`[automations] model catalog: ${messageOf(error)}`);
		}
		const presets = optional('permissionPresets');
		if (presets) {
			try {
				const catalog = presets.catalog();
				out.permissions = catalog.defaultOptions.map((o) => {
					let approval = null;
					try {
						approval = presets.resolve(o.value).approval ?? null;
					} catch {
						// An option the service cannot resolve keeps no approval hint.
					}
					return { value: o.value, name: o.name, description: o.description ?? '', approval };
				});
				out.defaultPermission = presets.defaultPreset;
			} catch (error) {
				console.error(`[automations] permission catalog: ${messageOf(error)}`);
			}
		}
		const registry = optional('workspaceRegistry');
		if (registry) {
			try {
				out.workspaces = registry.list().map((w) => ({ id: w.id, title: w.title, path: w.path }));
			} catch (error) {
				console.error(`[automations] workspaces: ${messageOf(error)}`);
			}
		}
		try {
			const raw = JSON.parse(await readFile(join(dshHome(), 'mcp-connectors', 'connectors.json'), 'utf8'));
			const list = Array.isArray(raw) ? raw : (raw?.connectors ?? []);
			out.connectors = list.filter((c) => typeof c?.name === 'string').map((c) => ({ name: c.name, enabled: c.enabled !== false }));
		} catch {
			// No connector registered yet.
		}
		const schedule = optional('schedule');
		if (schedule) {
			try {
				out.reminders = (await schedule.catalog()).filter((entry) => (entry.status ?? 'active') === 'active').length;
			} catch {
				// Reminders are a side note; the page works without them.
			}
		}
		return out;
	};

	const act = async (body) => {
		const action = body?.action;
		const tasks = await store.load();
		switch (action) {
			case 'create': {
				const fields = checkTask(body.task);
				const now = new Date().toISOString();
				const task = { id: randomUUID(), status: 'active', schedule: null, github: null, api: false, permission: null, model: null, workspaceId: null, connectors: null, notify: { mode: 'never', url: '' }, ...fields, secret: newSecret(), createdAt: now, updatedAt: now, failures: 0, runs: [] };
				if (!hasTrigger(task)) throw new BadRequest('Add at least one trigger.');
				validateWorkflowSettings(task);
				reschedule(task);
				tasks.push(task);
				await store.save();
				await arm();
				return { task: view(task, running) };
			}
			case 'update': {
				const task = await find(body.id);
				const fields = checkTask(body.task, true);
				validateWorkflowSettings({ ...task, ...fields });
				if (!hasTrigger({ ...task, ...fields })) throw new BadRequest('Add at least one trigger.');
				Object.assign(task, fields, { updatedAt: new Date().toISOString() });
				if (task.status === 'ended' && (fields.schedule || fields.github || fields.api)) task.status = 'active';
				if (fields.schedule || task.status === 'active') reschedule(task);
				await store.save();
				await arm();
				return { task: view(task, running) };
			}
			case 'pause':
			case 'resume': {
				const task = await find(body.id);
				task.status = action === 'pause' ? 'paused' : 'active';
				task.failures = 0;
				delete task.disabledReason;
				task.updatedAt = new Date().toISOString();
				reschedule(task);
				await store.save();
				await arm();
				return { task: view(task, running) };
			}
			case 'delete': {
				const task = await find(body.id);
				tasks.splice(tasks.indexOf(task), 1);
				await store.save();
				await arm();
				return { deleted: task.id };
			}
			case 'run': {
				const task = await find(body.id);
				if (running.has(task.id)) throw new BadRequest('This task is already running.');
				const input = typeof body.input === 'string' && body.input.trim() ? `Input:\n${body.input.trim().slice(0, MAX_INPUT)}` : '';
				const run = await start(task, 'manual', Date.now(), input);
				await store.save();
				return { run, task: view(task, running) };
			}
			case 'verify': {
				const task = await find(body.id);
				const run = task.runs.find((r) => r.id === body.runId);
				if (!run?.sessionId) throw new BadRequest('No session exists for this run.');
				if (running.has(task.id)) throw new BadRequest('This run is still being followed.');
				const resolved = await sc.resolveAgent(run.sessionId);
				if ('error' in resolved) throw resolved.error;
				const agent = resolved.agent;
				if (agent.status !== 'idle' || lastTurnEnd(agent)?.kind !== 'completed') throw new BadRequest('The original session must be idle after a completed turn before rechecking its final outcome.');
				let cwd = agent.session?.header?.cwd ?? agent.session?.meta?.cwd;
				try { cwd = optional('workingDirectory')?.get(agent.session) ?? cwd; } catch {}
				run.receipt = await verifyChecks(run.checks ?? task.checks ?? [], { cwd });
				run.status = run.receipt.status;
				run.error = run.status === 'failed' ? 'One or more acceptance checks failed.' : null;
				await store.save();
				return { run, task: view(task, running) };
			}
			case 'rotate': {
				const task = await find(body.id);
				task.secret = newSecret();
				task.updatedAt = new Date().toISOString();
				await store.save();
				return { task: view(task, running) };
			}
			default:
				throw new BadRequest('Unknown action. Allowed: create, update, pause, resume, delete, run, rotate.');
		}
	};

	// For other bundles (project-threads: a project's scheduled tasks), the same as the routes.
	ctx.provide?.('vertexAutomations', {
		tasks: async () => (await store.load()).map((t) => view(t, running)),
		act,
	});

	ctx.connection.fetch.register({
		path: STATE_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => {
			try {
				const tasks = await store.load();
				return json({ tasks: tasks.map((t) => view(t, running)), options: await options() });
			} catch (error) {
				return json({ error: messageOf(error) }, 500);
			}
		},
	});

	ctx.connection.fetch.register({
		path: ACT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			try {
				return json(await act(body));
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof BadRequest ? 400 : 500);
			}
		},
	});

	ctx.connection.fetch.register({
		path: HOOK_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const id = new URL(request.url).searchParams.get('task') ?? '';
			const task = (await store.load()).find((t) => t.id === id);
			const raw = Buffer.from(await request.arrayBuffer());
			const verdict = task ? checkHook(task, request.headers, raw) : { ok: false, why: 'no such task' };
			if (!verdict.ok) {
				console.error(`[automations] hook ${id.slice(0, 8)} refused: ${verdict.why}`);
				return json({ error: 'not found' }, 404);
			}
			if (verdict.pong) return json({ ok: true, pong: true });
			if (verdict.ignored) return json({ ok: true, ignored: verdict.ignored }, 202);
			if (task.status !== 'active') return json({ ok: true, ignored: `the task is ${task.status}` }, 202);
			if (running.has(task.id)) return json({ ok: true, ignored: 'the previous run is still going' }, 202);
			const trigger = request.headers.get('x-github-event') ? 'github' : 'api';
			const run = await start(task, trigger, Date.now(), verdict.input);
			return json({ ok: run.status !== 'failed', run: { id: run.id, status: run.status, sessionId: run.sessionId, error: run.error } }, run.status === 'failed' ? 500 : 202);
		},
	});

	ctx.connection.fetch.register({
		path: DRAFT_PATH,
		methods: ['POST'],
		requestBody: 'buffered',
		fetch: async (request) => {
			let body;
			try {
				body = await request.json();
			} catch {
				return json({ error: 'Send JSON.' }, 400);
			}
			try {
				const description = text(body?.description, 'Description', 4_000, true);
				const zone = typeof body?.timeZone === 'string' && body.timeZone ? body.timeZone : hostZone();
				return json({ draft: await draft(description, zone) });
			} catch (error) {
				return json({ error: messageOf(error) }, error instanceof BadRequest ? 400 : 502);
			}
		},
	});

	// Start: compute next runs that were never set, then arm the timer.
	(async () => {
		const tasks = await store.load();
		let changed = false;
		for (const task of tasks) {
			if (task.status === 'active' && !task.nextRunAt) {
				reschedule(task);
				changed = true;
			}
			// A run cut short by a restart is not followed any more.
			for (const run of task.runs ?? []) {
				if (run.status === 'starting' || run.status === 'running') {
					run.status = 'interrupted';
					run.finishedAt = run.finishedAt ?? new Date().toISOString();
					changed = true;
				}
			}
		}
		if (changed) await store.save();
		await tick();
	})().catch((error) => console.error(`[automations] start: ${messageOf(error)}`));

	ctx.effect(() => () => {
		stopped = true;
		if (timer !== null) clearTimeout(timer);
		timer = null;
	}, 'automations: timer');
}

// ------------------------------------------------------------------ draft

const DRAFT_SYSTEM = `You turn a short description of a recurring job into a scheduled task for an AI agent.
Answer with one JSON object and nothing else:
{"name": "...", "prompt": "...", "schedule": {"kind": "...", "time": "HH:MM", "weekdays": [..], "day": N, "minute": N, "date": "YYYY-MM-DD"}}
- name: at most 60 characters, a title like "Weekly dependency check".
- prompt: the full instructions the agent follows on every run, written to the agent in the second person. It runs unattended in a fresh session, so say what to do, where to look, and what to produce. Keep the user's language.
- schedule.kind: one of hourly, daily, weekdays, weekly, monthly, once. Include only the fields that kind uses: hourly {minute}; daily and weekdays {time}; weekly {time, weekdays: ISO numbers, Monday = 1}; monthly {time, day}; once {date, time}.
- When the description gives no time, pick a sensible one (09:00 for morning reports).`;

/** Ask the LiteLLM default model for a task draft. */
export async function draft(description, timeZone, fetchImpl = globalThis.fetch) {
	const base = (process.env.LITELLM_BASE_URL ?? '').replace(/\/+$/, '');
	const key = process.env.LITELLM_API_KEY ?? '';
	if (!base || !key) throw new Error('LITELLM_BASE_URL or LITELLM_API_KEY is not set on the harness, so drafting is off. Set the task up manually.');
	const model = process.env.AUTOMATIONS_DRAFT_MODEL ?? process.env.LITELLM_MODEL ?? 'spark';
	const today = new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'full' }).format(new Date());
	const response = await fetchImpl(`${base}/chat/completions`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
		body: JSON.stringify({
			model,
			temperature: 0.2,
			max_tokens: 2048,
			messages: [
				{ role: 'system', content: DRAFT_SYSTEM },
				{ role: 'user', content: `Today is ${today} (${timeZone}).\n\n${description}` },
			],
		}),
		signal: AbortSignal.timeout(180_000),
	});
	if (!response.ok) throw new Error(`LiteLLM answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
	const data = await response.json();
	const content = data?.choices?.[0]?.message?.content;
	const raw = typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => p?.text ?? '').join('') : '';
	const match = raw.replace(/<think>[\s\S]*?<\/think>/g, '').match(/\{[\s\S]*\}/);
	if (match === null) throw new Error('The model did not answer with a task. Try again or set it up manually.');
	let parsed;
	try {
		parsed = JSON.parse(match[0]);
	} catch {
		throw new Error('The model answered something that is not JSON. Try again or set it up manually.');
	}
	const out = {
		name: typeof parsed.name === 'string' ? parsed.name.trim().slice(0, MAX_NAME) : '',
		prompt: typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '',
		schedule: null,
	};
	try {
		out.schedule = checkRule({ ...parsed.schedule, timeZone });
	} catch {
		out.schedule = { kind: 'daily', time: '09:00', timeZone };
	}
	return out;
}
