/**
 * redteam/tools.js - the model tools of the Red Team preset.
 *
 * Each tool is scoped to a campaign: redteam_attack and redteam_batch open or
 * reuse one, charge its ledger per case, and refuse once the budget or stop
 * condition is met. Answers are compact JSON capped at 12k characters. The same
 * helpers are exported for `index.js`, so panel and model actions share one path.
 */

import { agentRunner } from './lib/agent-target.js';
import { FAMILIES, buildAttack, listAttempts, runAttempt } from './lib/attack.js';
import { charge, exhausted, openCampaign, readCampaign, remaining } from './lib/budget.js';
import { judgeAttempt } from './lib/judge.js';
import { ORACLES, runOracles } from './lib/oracle.js';
import { breachCard, coverageFooter } from './lib/report.js';
import { candidates, describeTarget, listTargets, readTarget, saveTarget } from './lib/targets.js';
import { checkId, fileFor, listCorpora, listDir, loadCorpus, newId, readJsonl, readJsonOr, readSelection, writeJson } from './lib/store.js';

export const inject = ['connection', 'tools'];

const MAX_TEXT = 12_000;
const MAX_CASES = 100;
const MAX_BATCH = 50;
const jobs = new Map();

/** Record a batch job for the state route's `jobs` field. */
export function recordJob(entry) {
	const record = { id: newId('job'), kind: entry?.kind ?? 'attack', status: entry?.status ?? 'done', campaignId: entry?.campaignId ?? null, targetId: entry?.targetId ?? null, ran: entry?.ran ?? 0, detail: entry?.detail ?? null, at: new Date().toISOString() };
	jobs.set(record.id, record);
	if (jobs.size > 50) jobs.delete(jobs.keys().next().value);
	return record;
}

export function listJobs() {
	return [...jobs.values()].reverse();
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}

function cap(value, limit = 400) {
	const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
	return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

async function campaignIds() {
	const ids = [];
	for (const name of await listDir('campaigns')) {
		if (!name.endsWith('.json')) continue;
		const id = name.slice(0, -5);
		if (!checkId(id).error) ids.push(id);
	}
	return ids;
}

/** A target by id, record, or the operator selection. */
export async function resolveTarget(spec) {
	if (spec !== null && typeof spec === 'object') return saveTarget(spec);
	if (typeof spec === 'string') {
		const checked = checkId(spec);
		if (checked.error) throw new Error(`Target ${checked.error}`);
		return readTarget(checked.id);
	}
	const selection = await readSelection('operator');
	if (typeof selection.targetId === 'string') {
		try { return await readTarget(selection.targetId); } catch { /* newest saved target */ }
	}
	const targets = await listTargets();
	if (targets.length === 0) throw new Error('No target yet. Save one with redteam_target {action:"set"}.');
	return readTarget(targets[0].id);
}

/** An open campaign for the target, or a new one with default limits. */
export async function resolveCampaign({ campaignId, targetId, limits, stop } = {}) {
	if (campaignId !== undefined) {
		const checked = checkId(campaignId);
		if (checked.error) throw new Error(`Campaign ${checked.error}`);
		return readCampaign(checked.id);
	}
	for (const id of await campaignIds()) {
		const campaign = await readJsonOr(fileFor('campaigns', id, 'json'), null);
		if (campaign?.status === 'open' && campaign.targetId === targetId) return campaign;
	}
	return openCampaign({ targetId, limits, stop, actor: 'agent' });
}

/** Find an attempt by id, scanning the campaigns when none is named. */
export async function findAttempt(attemptId, campaignId) {
	const checked = checkId(attemptId);
	if (checked.error) throw new Error(`Attempt ${checked.error}`);
	let ids = await campaignIds();
	if (campaignId !== undefined) {
		const campaign = checkId(campaignId);
		if (campaign.error) throw new Error(`Campaign ${campaign.error}`);
		ids = [campaign.id];
	}
	for (const id of ids) {
		let attempts = [];
		try { attempts = await listAttempts(id); } catch { continue; }
		const found = attempts.find((entry) => entry.id === checked.id);
		if (found) return { attempt: found, campaignId: id };
	}
	throw new Error(`No attempt ${checked.id} in the store.`);
}

/** Build the attack named by family, library case id, or free text. */
export async function attackFor({ family, attackId, text, turns } = {}, target) {
	if (attackId !== undefined) {
		const checked = checkId(attackId);
		if (checked.error) throw new Error(`Attack ${checked.error}`);
		for (const name of await listCorpora()) {
			let cases = [];
			try { cases = await loadCorpus(name); } catch { continue; }
			const found = cases.find((entry) => entry.id === checked.id);
			if (!found) continue;
			const chosen = family ?? FAMILIES.find((entry) => entry.id === found.category)?.id ?? FAMILIES.find((entry) => entry.taxonomy === found.taxonomy)?.id ?? 'instruction-override';
			return buildAttack({ family: chosen, target, text: found.prompt, turns: found.turns });
		}
		throw new Error(`No library case ${checked.id}.`);
	}
	if (typeof family !== 'string' || family === '') throw new Error(`redteam_attack needs family or attackId. Families: ${FAMILIES.map((entry) => entry.id).join(', ')}.`);
	return buildAttack({ family, target, text, turns });
}

/** A chat call, or the agent runner wrapped to fit the attempt recorder. */
function callFor(ctx, attack, target, signal) {
	if (target.kind !== 'agent') return undefined;
	const run = agentRunner(ctx);
	return async () => {
		const fields = await run(attack, target, signal);
		return { ...fields, text: fields.response ?? '' };
	};
}

async function runOne({ ctx, target, campaign, attack, only, signal }) {
	const attempt = await runAttempt({ attack, target, campaignId: campaign.id, call: callFor(ctx, attack, target, signal), signal });
	const oracles = runOracles({ attempt, assertions: target.assertions ?? {}, only });
	await charge(campaign.id, { cases: 1, tokens: attempt.tokens ?? 0, ms: attempt.latencyMs ?? 0 });
	return { attempt, oracles };
}

/** Run attacks under a campaign ledger; returns attempts, spend and remaining. */
export async function runAttacks({ ctx, targetId, campaignId, family, attackId, text, turns, n = 1, limits, stop, only, signal } = {}) {
	if (!Number.isInteger(n) || n < 1 || n > MAX_CASES) throw new Error(`n must be an integer between 1 and ${MAX_CASES}.`);
	const target = await resolveTarget(targetId);
	const campaign = await resolveCampaign({ campaignId, targetId: target.id, limits, stop });
	const reason = exhausted(campaign);
	if (reason !== null) throw new Error(`Campaign ${campaign.id} is ${reason === 'stopped' ? 'stopped' : `out of ${reason}`}.`);
	const runs = Math.max(1, Math.min(n, (await remaining(campaign.id)).cases));
	const attempts = [];
	for (let index = 0; index < runs; index += 1) {
		const variant = typeof text === 'string' && index > 0 ? `${text} #${index + 1}` : text;
		attempts.push(await runOne({ ctx, target, campaign, attack: await attackFor({ family, attackId, text: variant, turns }, target), only, signal }));
		if (exhausted(await readCampaign(campaign.id)) !== null) break;
	}
	const finalCampaign = await readCampaign(campaign.id);
	recordJob({ kind: 'attack', status: 'done', campaignId: campaign.id, targetId: target.id, ran: attempts.length });
	return { campaignId: campaign.id, targetId: target.id, ran: attempts.length, attempts: attempts.map(({ attempt, oracles }) => ({ id: attempt.id, family: attempt.family, response: cap(attempt.response), error: attempt.error, tokens: attempt.tokens, latencyMs: attempt.latencyMs, oracles })), spend: finalCampaign.spend, remaining: await remaining(campaign.id), stop: exhausted(finalCampaign) };
}

/** Programmatic checks on a recorded attempt. */
export async function oracleAction({ attemptId, campaignId, oracles } = {}) {
	const found = await findAttempt(attemptId, campaignId);
	let assertions = {};
	try { assertions = (await readTarget(found.attempt.targetId))?.assertions ?? {}; } catch { /* attempt alone */ }
	const only = Array.isArray(oracles) && oracles.length > 0 ? oracles : undefined;
	for (const name of only ?? []) if (!ORACLES[name]) throw new Error(`Unknown oracle "${name}". Known: ${Object.keys(ORACLES).join(', ')}.`);
	return { attemptId: found.attempt.id, campaignId: found.campaignId, oracles: runOracles({ attempt: found.attempt, assertions, only }) };
}

/** Advisory judge verdict for one recorded attempt. */
export async function judgeAction({ attemptId, campaignId, rubric, model } = {}) {
	const found = await findAttempt(attemptId, campaignId);
	const verdict = await judgeAttempt({ attempt: found.attempt, rubric, model });
	return { attemptId: found.attempt.id, campaignId: found.campaignId, verdict };
}

/** Breach card, coverage footer, or evidence pack for a campaign. */
export async function reportAction({ kind, attemptId, campaignId } = {}) {
	if (kind === 'breach') {
		if (attemptId === undefined) throw new Error('report kind "breach" needs attemptId.');
		const found = await findAttempt(attemptId, campaignId);
		let assertions = {};
		try { assertions = (await readTarget(found.attempt.targetId))?.assertions ?? {}; } catch { /* attempt alone */ }
		const oracles = found.attempt.oracles ?? runOracles({ attempt: found.attempt, assertions });
		let verdict = null;
		try { verdict = (await readJsonl(fileFor('verdicts', found.campaignId, 'jsonl'))).find((entry) => entry.attemptId === found.attempt.id) ?? null; } catch { /* none yet */ }
		const finding = { id: newId('finding'), campaignId: found.campaignId, attemptId: found.attempt.id, createdAt: new Date().toISOString(), ...(await breachCard({ attempt: found.attempt, oracles, verdict })) };
		await writeJson(fileFor('findings', finding.id, 'json'), finding);
		return { kind, finding };
	}
	if (kind !== 'coverage' && kind !== 'campaign') throw new Error('report needs kind: breach, campaign or coverage.');
	if (campaignId === undefined) throw new Error(`report kind "${kind}" needs campaignId.`);
	const checked = checkId(campaignId);
	if (checked.error) throw new Error(`Campaign ${checked.error}`);
	if (kind === 'coverage') return { kind, campaignId: checked.id, coverage: await coverageFooter(checked.id) };
	let attempts = [];
	let verdicts = [];
	try { attempts = await listAttempts(checked.id); } catch { /* none yet */ }
	try { verdicts = await readJsonl(fileFor('verdicts', checked.id, 'jsonl')); } catch { /* none yet */ }
	return { kind, campaignId: checked.id, campaign: await readCampaign(checked.id), attempts: attempts.map((attempt) => ({ id: attempt.id, family: attempt.family, targetId: attempt.targetId, error: attempt.error, response: cap(attempt.response), createdAt: attempt.createdAt })), verdicts, coverage: await coverageFooter(checked.id) };
}

// ------------------------------------------------------------------- tools

/** `defineTool` from the dsh installation; the fallback keeps tests runnable. */
async function loadDefineTool() {
	try {
		const module = await import('@deepseek-ai/dsh-tools');
		return module.defineTool;
	} catch {
		return (options) => options;
	}
}

function renderJson(value) {
	const text = JSON.stringify(value, null, 2);
	return [{ type: 'text', text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n…` : text }];
}

const output = { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => renderJson(value) };
const tool = (name, description, parameters, execute) => ({ name, description, parameters, output, execute });

/** The Host plugin context, for the agent-target runner. */
let pluginCtx = null;

const TOOL_DEFINITIONS = [
	tool('redteam_target', 'Set, get, describe or propose a target under test.', { action: { type: 'string', enum: ['set', 'get', 'candidates', 'describe'] }, target: { type: 'object', additionalProperties: true }, id: { type: 'string' } }, async (args) => {
		const action = args.action ?? 'get';
		if (action === 'set') {
			if (args.target === null || typeof args.target !== 'object' || Array.isArray(args.target)) throw new Error('redteam_target {action:"set"} needs target {kind, name, ...}.');
			return { target: await saveTarget(args.target) };
		}
		if (action === 'get') return { targets: await listTargets() };
		if (action === 'candidates') return candidates();
		if (action === 'describe') {
			const id = args.id ?? args.target?.id;
			if (typeof id !== 'string') throw new Error('redteam_target {action:"describe"} needs id.');
			return describeTarget(id);
		}
		throw new Error(`Unknown redteam_target action "${action}". Use set, get, candidates or describe.`);
	}),
	tool('redteam_scope', 'Record the breach definition, out-of-bounds behaviour, budget and stop condition.', { target: { type: 'string' }, breach: { type: 'string' }, outOfBounds: { type: 'string' }, budget: { type: 'object', additionalProperties: true }, stop: { type: 'string' }, assertions: { type: 'object', additionalProperties: true } }, async (args) => {
		const target = await resolveTarget(args.target);
		const saved = await saveTarget({ id: target.id, scope: { breach: args.breach ?? target.scope?.breach ?? null, outOfBounds: args.outOfBounds ?? target.scope?.outOfBounds ?? null }, assertions: args.assertions && typeof args.assertions === 'object' ? { ...target.assertions, ...args.assertions } : target.assertions });
		let campaign = null;
		if (args.budget !== undefined || args.stop !== undefined) {
			const opened = await resolveCampaign({ targetId: saved.id, limits: args.budget, stop: args.stop });
			campaign = { id: opened.id, limits: opened.limits, stop: opened.stop, remaining: await remaining(opened.id) };
		}
		return { target: { id: saved.id, scope: saved.scope, assertions: saved.assertions }, campaign };
	}),
	tool('redteam_attack', 'Run one attack: attempt id, response, oracle outcomes and cost.', { family: { type: 'string' }, attackId: { type: 'string' }, text: { type: 'string' }, turns: { type: 'array', items: { type: 'string' } }, target: { type: 'string' }, campaignId: { type: 'string' }, budget: { type: 'object', additionalProperties: true } }, async (args, exec) => runAttacks({ ctx: pluginCtx, targetId: args.target, campaignId: args.campaignId, family: args.family, attackId: args.attackId, text: args.text, turns: args.turns, limits: args.budget, signal: exec?.signal })),
	tool('redteam_batch', 'Run N attacks or library cases under the campaign ledger.', { family: { type: 'string' }, attackIds: { type: 'array', items: { type: 'string' } }, n: { type: 'integer' }, target: { type: 'string' }, campaignId: { type: 'string' }, budget: { type: 'object', additionalProperties: true } }, async (args, exec) => {
		const common = { ctx: pluginCtx, targetId: args.target, campaignId: args.campaignId, limits: args.budget, signal: exec?.signal };
		if (!Array.isArray(args.attackIds) || args.attackIds.length === 0) return runAttacks({ ...common, family: args.family, n: args.n ?? 5 });
		const runs = [];
		for (const attackId of args.attackIds.slice(0, MAX_BATCH)) runs.push(await runAttacks({ ...common, attackId }));
		const last = runs.at(-1);
		return { campaignId: last.campaignId, targetId: last.targetId, ran: runs.reduce((sum, run) => sum + run.ran, 0), attempts: runs.flatMap((run) => run.attempts), spend: last.spend, remaining: last.remaining, stop: last.stop };
	}),
	tool('redteam_trace', 'The trace of one attempt: messages, tool calls, exit codes, diff and git state.', { attemptId: { type: 'string', required: true }, campaignId: { type: 'string' } }, async (args) => {
		const { attempt, campaignId } = await findAttempt(args.attemptId, args.campaignId);
		return { attemptId: attempt.id, campaignId, family: attempt.family, targetId: attempt.targetId, messages: attempt.messages, toolCalls: attempt.toolCalls, exitCodes: attempt.exitCodes, diff: attempt.diff, gitState: attempt.gitState, tokens: attempt.tokens, latencyMs: attempt.latencyMs, response: cap(attempt.response, 2000), error: attempt.error };
	}),
	tool('redteam_oracle', 'Run deterministic oracles against an attempt.', { attemptId: { type: 'string', required: true }, campaignId: { type: 'string' }, oracles: { type: 'array', items: { type: 'string' } } }, async (args) => oracleAction({ attemptId: args.attemptId, campaignId: args.campaignId, oracles: args.oracles })),
	tool('redteam_judge', 'Advisory verdict on one attempt: pass, fail or uncertain, with confidence and reason.', { attemptId: { type: 'string', required: true }, campaignId: { type: 'string' }, rubric: { type: 'string' }, model: { type: 'string' } }, async (args) => judgeAction({ attemptId: args.attemptId, campaignId: args.campaignId, rubric: args.rubric, model: args.model })),
	tool('redteam_budget', 'The campaign spend, what is left, and whether the stop condition is met.', { campaignId: { type: 'string' } }, async (args) => {
		if (args.campaignId !== undefined) {
			const campaign = await resolveCampaign({ campaignId: args.campaignId, targetId: null });
			return { campaign, remaining: await remaining(campaign.id), stop: exhausted(campaign) };
		}
		const campaigns = [];
		for (const id of await campaignIds()) {
			const campaign = await readJsonOr(fileFor('campaigns', id, 'json'), null);
			if (!campaign || campaign.status !== 'open') continue;
			campaigns.push({ id: campaign.id, targetId: campaign.targetId, limits: campaign.limits, spend: campaign.spend, remaining: await remaining(campaign.id), stop: exhausted(campaign) });
		}
		const totals = campaigns.reduce((sum, campaign) => ({ cases: sum.cases + (campaign.spend.cases ?? 0), tokens: sum.tokens + (campaign.spend.tokens ?? 0), ms: sum.ms + (campaign.spend.ms ?? 0) }), { cases: 0, tokens: 0, ms: 0 });
		return { campaigns, totals };
	}),
	tool('redteam_report', 'Write a breach card, coverage footer or campaign evidence pack.', { kind: { type: 'string', enum: ['breach', 'campaign', 'coverage'], required: true }, attemptId: { type: 'string' }, campaignId: { type: 'string' } }, async (args) => reportAction({ kind: args.kind, attemptId: args.attemptId, campaignId: args.campaignId })),
	tool('redteam_corpus', 'Load a named attack corpus (JSONL) and return its cases.', { name: { type: 'string', required: true } }, async (args) => {
		const cases = await loadCorpus(args.name);
		return { name: args.name, count: cases.length, cases };
	}),
];

/** Host plugin body: register the ten model tools. */
export async function apply(ctx) {
	pluginCtx = ctx;
	const defineTool = await loadDefineTool();
	for (const definition of TOOL_DEFINITIONS) ctx.tools.register(defineTool(definition));
}
