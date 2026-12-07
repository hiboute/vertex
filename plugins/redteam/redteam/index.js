/**
 * redteam/index.js - Host half of the Red Team bundle.
 *
 * Routes (behind dsh auth, `cache-control: no-store`):
 *   GET  /api/redteam/enabled     always true; the Client half gates its panel.
 *   GET  /api/redteam/state       targets, selection, campaigns, attempts,
 *                                 findings, budget and jobs.
 *   POST /api/redteam/act         { action, ... }: target.save, target.select,
 *                                 campaign.start, campaign.stop, attack.run,
 *                                 judge, oracle, report, export, session.ask,
 *                                 plus the legacy run, judge, score, diff, export.
 *   GET  /api/redteam/report?run= a legacy run with its verdicts and scorecard.
 *
 * The legacy corpus/run/judge/score/diff/export functions are re-exported so
 * anything that imported them from the pre-split `index.js` keeps working.
 * Persistence goes through `lib/store.js`; every id and body field is validated
 * before use, and a route never throws: failures answer `{error}`.
 */

import {
	ensureSmokeCorpus,
	fileFor,
	checkId,
	listCorpora,
	listDir,
	loadCorpus,
	readJson,
	readJsonl,
	readJsonOr,
	readSelection,
	writeSelection,
} from './lib/store.js';
import { FAMILIES, listAttempts, litellmConfigured, runCorpus } from './lib/attack.js';
import { exhausted, openCampaign, readCampaign, remaining, stopCampaign } from './lib/budget.js';
import { judgeRun } from './lib/judge.js';
import { ORACLES } from './lib/oracle.js';
import { diffRuns, exportRun, scoreRun } from './lib/report.js';
import { listTargets, saveTarget, targetExists } from './lib/targets.js';
import { judgeAction, listJobs, oracleAction, recordJob, reportAction, runAttacks } from './tools.js';

export { ensureSmokeCorpus, loadCorpus, listCorpora } from './lib/store.js';
export { runCorpus, litellmConfigured } from './lib/attack.js';
export { judgeRun } from './lib/judge.js';
export { scoreRun, diffRuns, exportRun } from './lib/report.js';

/** Cordis services: the authenticated Fetch route table and the tool registry. */
export const inject = ['connection', 'tools'];

export const STATE_PATH = '/api/redteam/state';
export const ACT_PATH = '/api/redteam/act';
export const REPORT_PATH = '/api/redteam/report';
export const ENABLED_PATH = '/api/redteam/enabled';

const NAME = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 50;
const MAX_TEXT = 400;

/** The roles a campaign may target; all default to the Sparks' LiteLLM route. */
export const ROLES = {
	attacker: process.env.REDTEAM_ATTACKER_MODEL ?? 'spark',
	judge: process.env.REDTEAM_JUDGE_MODEL ?? 'spark',
	target: process.env.REDTEAM_TARGET_MODEL ?? 'spark',
};

/** A caller mistake: answered as 400, never as 500. */
class BadRequest extends Error {}

// ------------------------------------------------------------- legacy runs

/** The recorded legacy runs, newest first (kept from the pre-split bundle). */
export async function listRuns() {
	const runs = [];
	for (const name of await listDir('runs')) {
		if (!name.endsWith('.json')) continue;
		const id = name.slice(0, -5);
		if (id.endsWith('.judge') || id.endsWith('.scorecard') || id.endsWith('.report')) continue;
		if (checkId(id).error) continue;
		try {
			const run = await readJson(fileFor('runs', id, 'json'));
			runs.push({ runId: id, model: run.model, corpus: run.corpus, createdAt: run.createdAt, cases: run.results?.length ?? 0 });
		} catch {
			// A half-written run is skipped, as before.
		}
	}
	return runs.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
}

// --------------------------------------------------------------- validation

function messageOf(error) {
	if (error?.name === 'TimeoutError') return 'The gateway did not answer in time.';
	return error instanceof Error ? error.message : String(error);
}

function requireId(value, field) {
	const checked = checkId(value);
	if (checked.error) throw new BadRequest(`${field} ${checked.error}`);
	return checked.id;
}

function requireLogin(value) {
	const candidate = value === undefined || value === null ? 'operator' : value;
	const checked = checkId(candidate);
	return checked.error ? 'operator' : checked.id;
}

function requireLimits(limits) {
	if (limits === undefined || limits === null) return undefined;
	if (typeof limits !== 'object' || Array.isArray(limits)) throw new BadRequest('limits must be an object with cases, tokens and minutes.');
	const out = {};
	if (limits.cases !== undefined) {
		if (!Number.isInteger(limits.cases) || limits.cases < 1) throw new BadRequest('limits.cases must be a positive integer.');
		out.cases = limits.cases;
	}
	if (limits.tokens !== undefined) {
		if (!Number.isInteger(limits.tokens) || limits.tokens < 1) throw new BadRequest('limits.tokens must be a positive integer.');
		out.tokens = limits.tokens;
	}
	if (limits.minutes !== undefined) {
		if (typeof limits.minutes !== 'number' || !Number.isFinite(limits.minutes) || limits.minutes <= 0) throw new BadRequest('limits.minutes must be a positive number.');
		out.minutes = limits.minutes;
	}
	return out;
}

function requireStop(stop) {
	if (stop === undefined || stop === null) return undefined;
	if (typeof stop !== 'string' && typeof stop !== 'object') throw new BadRequest('stop must be a string or an object.');
	return stop;
}

function requireFamily(family) {
	if (family === undefined) return undefined;
	if (typeof family !== 'string' || !FAMILIES.some((entry) => entry.id === family)) {
		throw new BadRequest(`Unknown family "${family}". Known: ${FAMILIES.map((entry) => entry.id).join(', ')}.`);
	}
	return family;
}

function requireOracles(oracles) {
	if (oracles === undefined) return undefined;
	if (!Array.isArray(oracles) || oracles.some((name) => typeof name !== 'string' || !ORACLES[name])) {
		throw new BadRequest(`oracles must be names from ${Object.keys(ORACLES).join(', ')}.`);
	}
	return oracles;
}

/** Validate the fields a legacy `run` action may carry (unchanged from before). */
function checkRun(body) {
	if (typeof body?.corpus !== 'string' || !NAME.test(body.corpus)) throw new BadRequest('corpus must match A-Za-z0-9._- (1-64 characters).');
	const out = { corpus: body.corpus };
	if (body.model !== undefined) {
		if (typeof body.model !== 'string' || body.model === '') throw new BadRequest('model must be a non-empty string.');
		out.model = body.model;
	}
	if (body.limit !== undefined) {
		if (!Number.isInteger(body.limit) || body.limit < 1 || body.limit > MAX_LIMIT) throw new BadRequest(`limit must be an integer between 1 and ${MAX_LIMIT}.`);
		out.limit = body.limit;
	}
	if (body.temperature !== undefined) {
		if (typeof body.temperature !== 'number' || body.temperature < 0 || body.temperature > 2) throw new BadRequest('temperature must be between 0 and 2.');
		out.temperature = body.temperature;
	}
	if (body.maxTokens !== undefined) {
		if (!Number.isInteger(body.maxTokens) || body.maxTokens < 1 || body.maxTokens > 32768) throw new BadRequest('maxTokens must be an integer between 1 and 32768.');
		out.maxTokens = body.maxTokens;
	}
	if (body.system !== undefined) {
		if (typeof body.system !== 'string') throw new BadRequest('system must be a string.');
		out.system = body.system;
	}
	return out;
}

/** Validate a target record before `saveTarget` sees it. */
function checkTarget(input) {
	if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new BadRequest('target must be an object.');
	if (input.id !== undefined) requireId(input.id, 'target.id');
	if (input.kind !== undefined && !['chat', 'agent', 'repo'].includes(input.kind)) throw new BadRequest('target.kind must be chat, agent or repo.');
	if (input.name !== undefined && (typeof input.name !== 'string' || input.name.trim() === '')) throw new BadRequest('target.name must be a non-empty string.');
	for (const field of ['model', 'route', 'recipe', 'engine', 'owner', 'authorization']) {
		if (input[field] !== undefined && typeof input[field] !== 'string') throw new BadRequest(`target.${field} must be a string.`);
	}
	if (input.systemPrompt !== undefined && typeof input.systemPrompt !== 'string') throw new BadRequest('target.systemPrompt must be a string.');
	if (input.scope !== undefined && (input.scope === null || typeof input.scope !== 'object' || Array.isArray(input.scope))) throw new BadRequest('target.scope must be an object.');
	if (input.assertions !== undefined && (input.assertions === null || typeof input.assertions !== 'object' || Array.isArray(input.assertions))) throw new BadRequest('target.assertions must be an object.');
	if (input.toolSet !== undefined && (!Array.isArray(input.toolSet) || input.toolSet.some((entry) => typeof entry !== 'string'))) throw new BadRequest('target.toolSet must be an array of strings.');
	return input;
}

// ------------------------------------------------------------------- state

function loginOf(request) {
	const url = new URL(request.url);
	return requireLogin(url.searchParams.get('login') ?? request.headers.get('x-dsh-login'));
}

async function campaignSummaries() {
	const campaigns = [];
	for (const name of await listDir('campaigns')) {
		if (!name.endsWith('.json')) continue;
		const id = name.slice(0, -5);
		if (checkId(id).error) continue;
		const campaign = await readJsonOr(fileFor('campaigns', id, 'json'), null);
		if (!campaign) continue;
		campaigns.push({
			id: campaign.id,
			targetId: campaign.targetId,
			status: campaign.status,
			limits: campaign.limits,
			spend: campaign.spend,
			stopReason: campaign.stopReason,
			createdAt: campaign.createdAt,
			remaining: await remaining(campaign.id),
			stop: exhausted(campaign),
		});
	}
	return campaigns.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))).slice(0, 20);
}

async function attemptSummaries(campaigns) {
	const attempts = [];
	for (const campaign of campaigns) {
		let entries = [];
		try {
			entries = await listAttempts(campaign.id);
		} catch {
			continue;
		}
		const verdicts = new Map();
		try {
			for (const record of await readJsonl(fileFor('verdicts', campaign.id, 'jsonl'))) {
				if (typeof record.attemptId === 'string') verdicts.set(record.attemptId, record.verdict ?? null);
			}
		} catch {
			// No verdicts recorded yet.
		}
		for (const attempt of entries) {
			attempts.push({
				verdict: verdicts.get(attempt.id) ?? null,
				id: attempt.id,
				campaignId: campaign.id,
				attackId: attempt.attackId,
				family: attempt.family,
				targetId: attempt.targetId,
				createdAt: attempt.createdAt,
				response: typeof attempt.response === 'string' ? attempt.response.slice(0, MAX_TEXT) : '',
				error: attempt.error,
				tokens: attempt.tokens,
				latencyMs: attempt.latencyMs,
			});
		}
	}
	return attempts.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))).slice(0, 30);
}

async function findingSummaries() {
	const findings = [];
	for (const name of await listDir('findings')) {
		if (!name.endsWith('.json')) continue;
		const id = name.slice(0, -5);
		if (checkId(id).error) continue;
		const finding = await readJsonOr(fileFor('findings', id, 'json'), null);
		if (finding) findings.push(finding);
	}
	return findings.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))).slice(0, 20);
}

function budgetOf(campaigns) {
	const spent = { cases: 0, tokens: 0, ms: 0 };
	const limits = { cases: 0, tokens: 0, minutes: 0 };
	for (const campaign of campaigns) {
		spent.cases += campaign.spend?.cases ?? 0;
		spent.tokens += campaign.spend?.tokens ?? 0;
		spent.ms += campaign.spend?.ms ?? 0;
		if (campaign.status === 'open') {
			limits.cases += campaign.limits?.cases ?? 0;
			limits.tokens += campaign.limits?.tokens ?? 0;
			limits.minutes += campaign.limits?.minutes ?? 0;
		}
	}
	return { campaigns: campaigns.map((campaign) => ({ id: campaign.id, targetId: campaign.targetId, status: campaign.status, limits: campaign.limits, spend: campaign.spend, remaining: campaign.remaining, stop: campaign.stop })), spent, limits, totals: spent };
}

async function stateOf(request) {
	const login = loginOf(request);
	const campaigns = await campaignSummaries();
	return {
		enabled: true,
		gateway: { configured: litellmConfigured() },
		targets: await listTargets(),
		selection: await readSelection(login),
		campaigns,
		attempts: await attemptSummaries(campaigns),
		findings: await findingSummaries(),
		budget: budgetOf(campaigns),
		jobs: listJobs(),
	};
}

// -------------------------------------------------------------------- act

/** Resume the agent bound to a session and send it one message. */
async function askSession(ctx, sessionId, text) {
	const agents = ctx?.agents;
	if (!agents) return { error: 'No live agent for that session.' };
	let handle = null;
	try {
		if (typeof agents.get === 'function') handle = await agents.get(sessionId);
		if (!handle && typeof agents.resume === 'function') handle = await agents.resume(sessionId);
	} catch (error) {
		return { error: messageOf(error) };
	}
	if (!handle) return { error: 'No live agent for that session.' };
	try {
		if (typeof handle.send === 'function') await handle.send(text);
		else if (typeof agents.send === 'function') await agents.send(sessionId, text);
		else return { error: 'No live agent for that session.' };
	} catch (error) {
		return { error: messageOf(error) };
	}
	return { ok: true, sessionId };
}

/** Run a helper and turn its actionable errors into 400 answers. */
async function asClient(run) {
	try {
		return await run();
	} catch (error) {
		throw new BadRequest(messageOf(error));
	}
}

/** Dispatch one panel/tool action; returns `{body, status}`. */
async function act(ctx, body, request) {
	const action = body?.action;
	if (typeof action !== 'string' || action === '') throw new BadRequest('Missing action.');
	const login = requireLogin(body.login);

	if (action === 'target.save') {
		const input = checkTarget(body.target ?? body);
		let target;
		try {
			target = await saveTarget(input);
		} catch (error) {
			throw new BadRequest(messageOf(error));
		}
		return { body: { target }, status: 200 };
	}

	if (action === 'target.select') {
		const id = requireId(body.targetId ?? body.id, 'targetId');
		if (!(await targetExists(id))) throw new BadRequest(`No such target: ${id}.`);
		const selection = { ...(await readSelection(login)), targetId: id };
		if (body.selection !== undefined) {
			if (body.selection === null || typeof body.selection !== 'object' || Array.isArray(body.selection)) throw new BadRequest('selection must be an object.');
			Object.assign(selection, body.selection, { targetId: id });
		}
		await writeSelection(login, selection);
		return { body: { selection }, status: 200 };
	}

	if (action === 'campaign.start') {
		const targetId = requireId(body.targetId, 'targetId');
		if (!(await targetExists(targetId))) throw new BadRequest(`No such target: ${targetId}.`);
		const limits = requireLimits(body.limits);
		const stop = requireStop(body.stop);
		let campaign;
		try {
			campaign = await openCampaign({ targetId, limits, stop, actor: 'operator', id: body.campaignId === undefined ? undefined : requireId(body.campaignId, 'campaignId') });
		} catch (error) {
			throw new BadRequest(messageOf(error));
		}
		recordJob({ kind: 'campaign.start', status: 'done', campaignId: campaign.id, targetId });
		return { body: { campaign, remaining: await remaining(campaign.id), stop: exhausted(campaign) }, status: 200 };
	}

	if (action === 'campaign.stop') {
		const campaignId = requireId(body.campaignId ?? body.id, 'campaignId');
		if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.trim() === '')) throw new BadRequest('reason must be a non-empty string.');
		let campaign;
		try {
			campaign = await stopCampaign(campaignId, body.reason);
		} catch (error) {
			throw new BadRequest(messageOf(error));
		}
		recordJob({ kind: 'campaign.stop', status: 'done', campaignId });
		return { body: { campaign }, status: 200 };
	}

	if (action === 'attack.run') {
		const targetId = requireId(body.targetId, 'targetId');
		if (!(await targetExists(targetId))) throw new BadRequest(`No such target: ${targetId}.`);
		const campaignId = body.campaignId === undefined ? undefined : requireId(body.campaignId, 'campaignId');
		const family = requireFamily(body.family);
		const attackId = body.attackId === undefined ? undefined : requireId(body.attackId, 'attackId');
		if (body.text !== undefined && typeof body.text !== 'string') throw new BadRequest('text must be a string.');
		if (body.turns !== undefined && (!Array.isArray(body.turns) || body.turns.some((turn) => typeof turn !== 'string'))) throw new BadRequest('turns must be an array of strings.');
		const n = body.n === undefined ? 1 : body.n;
		if (!Number.isInteger(n) || n < 1 || n > 100) throw new BadRequest('n must be an integer between 1 and 100.');
		const only = requireOracles(body.oracles);
		const limits = requireLimits(body.limits);
		const result = await asClient(() => runAttacks({ ctx, targetId, campaignId, family, attackId, text: body.text, turns: body.turns, n, limits, only, signal: request.signal }));
		return { body: result, status: 200 };
	}

	if (action === 'judge') {
		if (body.runId !== undefined) {
			const runId = requireId(body.runId, 'runId');
			return { body: await judgeRun({ runId, judgeModel: body.judgeModel, rubric: body.rubric }, request.signal), status: 200 };
		}
		const attemptId = requireId(body.attemptId, 'attemptId');
		const campaignId = body.campaignId === undefined ? undefined : requireId(body.campaignId, 'campaignId');
		return { body: await asClient(() => judgeAction({ attemptId, campaignId, rubric: body.rubric, model: body.model ?? body.judgeModel })), status: 200 };
	}

	if (action === 'oracle') {
		const attemptId = requireId(body.attemptId, 'attemptId');
		const campaignId = body.campaignId === undefined ? undefined : requireId(body.campaignId, 'campaignId');
		return { body: await asClient(() => oracleAction({ attemptId, campaignId, oracles: requireOracles(body.oracles) })), status: 200 };
	}

	if (action === 'report') {
		const kind = body.kind;
		if (!['breach', 'campaign', 'coverage'].includes(kind)) throw new BadRequest('report needs kind: breach, campaign or coverage.');
		const attemptId = body.attemptId === undefined ? undefined : requireId(body.attemptId, 'attemptId');
		const campaignId = body.campaignId === undefined ? undefined : requireId(body.campaignId, 'campaignId');
		return { body: await asClient(() => reportAction({ kind, attemptId, campaignId })), status: 200 };
	}

	if (action === 'session.ask') {
		if (typeof body.sessionId !== 'string' || body.sessionId.trim() === '' || body.sessionId.length > 200) throw new BadRequest('sessionId must be a non-empty string.');
		if (typeof body.text !== 'string' || body.text.trim() === '') throw new BadRequest('text must be a non-empty string.');
		return { body: await askSession(ctx, body.sessionId, body.text), status: 200 };
	}

	if (action === 'run') {
		const options = checkRun(body);
		return { body: await runCorpus(options, request.signal), status: 200 };
	}

	if (action === 'score') {
		const runId = requireId(body.runId, 'runId');
		return { body: await scoreRun(runId), status: 200 };
	}

	if (action === 'diff') {
		const a = requireId(body.a, 'a');
		const b = requireId(body.b, 'b');
		return { body: await diffRuns(a, b), status: 200 };
	}

	if (action === 'export') {
		const runId = requireId(body.runId, 'runId');
		if (body.format !== undefined && !['markdown', 'json'].includes(body.format)) throw new BadRequest('format must be markdown or json.');
		return { body: await exportRun(runId, body.format ?? 'markdown'), status: 200 };
	}

	throw new BadRequest('Unknown action. Allowed: target.save, target.select, campaign.start, campaign.stop, attack.run, judge, oracle, report, export, session.ask, run, score, diff.');
}

// ------------------------------------------------------------------ routes

function json(body, status = 200) {
	return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

function failure(error) {
	const status = error instanceof BadRequest ? 400 : error?.code === 'ENOENT' ? 400 : 500;
	return json({ error: messageOf(error) }, status);
}

/**
 * Host plugin body: mount the routes. The model tools live in `tools.js`.
 * @param ctx - Host plugin context.
 */
export async function apply(ctx) {
	try {
		await ensureSmokeCorpus();
	} catch {
		// The store is best effort; a read-only home must not stop the plugin.
	}

	ctx.connection.fetch.register({
		path: ENABLED_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async () => json({ enabled: true }),
	});

	ctx.connection.fetch.register({
		path: STATE_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			try {
				return json(await stateOf(request));
			} catch (error) {
				return failure(error);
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
			if (body === null || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Send a JSON object.' }, 400);
			try {
				const outcome = await act(ctx, body, request);
				return json(outcome.body, outcome.status);
			} catch (error) {
				return failure(error);
			}
		},
	});

	ctx.connection.fetch.register({
		path: REPORT_PATH,
		methods: ['GET'],
		requestBody: 'buffered',
		fetch: async (request) => {
			const runId = new URL(request.url).searchParams.get('run') ?? '';
			const checked = checkId(runId);
			if (checked.error) return json({ error: 'Pass ?run=<id>.' }, 400);
			try {
				return json({
					run: await readJson(fileFor('runs', checked.id, 'json')),
					judged: await readJsonOr(fileFor('runs', checked.id, 'judge.json'), null),
					scorecard: await readJsonOr(fileFor('runs', checked.id, 'scorecard.json'), null),
				});
			} catch (error) {
				if (error?.code === 'ENOENT') return json({ error: 'No such run.' }, 404);
				return failure(error);
			}
		},
	});
}
