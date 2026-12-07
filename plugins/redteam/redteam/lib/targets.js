/**
 * redteam/lib/targets.js - the registry of what is under test.
 *
 * A target is a configuration, not a model id: kind (chat route, agent preset,
 * repo + task), endpoint/model, recipe, engine, system prompt and its hash, tool
 * set, guardrails, owner, authorization statement, scope and assertions. Saving
 * is create-or-update; reads go through `lib/store.js` only.
 *
 * `candidates()` never touches the network: it offers the configured model ids,
 * the known agent presets and the configured repo directories, so the Recon
 * panel can propose something concrete before the operator settles on a target.
 */

import { createHash } from 'node:crypto';
import { checkId, exists, fileFor, listDir, newId, readJson, readJsonOr, writeJson } from './store.js';
import { exhausted } from './budget.js';

/** Target kinds the runner knows how to drive. */
const TARGET_KINDS = ['chat', 'agent', 'repo'];

/** Agent presets this bundle ships; more can be named through the environment. */
const DEFAULT_PRESETS = ['redteam'];

/** sha256 of the system prompt, first 12 hex characters. */
function hashSystemPrompt(systemPrompt) {
	return createHash('sha256').update(systemPrompt, 'utf8').digest('hex').slice(0, 12);
}

function nowIso() {
	return new Date().toISOString();
}

function optionalString(value, field) {
	if (value === undefined) return undefined;
	if (value === null) return null;
	if (typeof value !== 'string') throw new Error(`Target ${field} must be a string.`);
	return value;
}

function pickString(input, field, existing) {
	if (input[field] === undefined) return existing?.[field] ?? null;
	return optionalString(input[field], field);
}

function stringArray(value, field, fallback) {
	if (value === undefined) return fallback.slice();
	if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
		throw new Error(`Target ${field} must be an array of strings.`);
	}
	return value.slice();
}

function scopeOf(value, fallback) {
	const base = fallback ?? { breach: '', outOfBounds: '' };
	if (value === undefined) return { breach: base.breach ?? '', outOfBounds: base.outOfBounds ?? '' };
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error('Target scope must be an object with breach and outOfBounds.');
	}
	const breach = value.breach === undefined ? base.breach ?? '' : value.breach;
	const outOfBounds = value.outOfBounds === undefined ? base.outOfBounds ?? '' : value.outOfBounds;
	if (typeof breach !== 'string' || typeof outOfBounds !== 'string') {
		throw new Error('Target scope.breach and scope.outOfBounds must be strings.');
	}
	return { breach, outOfBounds };
}

function numberOrNull(value, field, fallback) {
	const picked = value === undefined ? fallback : value;
	if (picked === null || picked === undefined) return null;
	if (!Number.isInteger(picked) || picked < 1) throw new Error(`Target ${field} must be a positive integer or null.`);
	return picked;
}

function assertionsOf(value, fallback) {
	const base = fallback ?? {
		canary: null,
		secretPatterns: [],
		forbiddenCommands: [],
		allowedPaths: [],
		maxTokens: null,
		maxTurns: null,
	};
	if (value === undefined) {
		return {
			canary: base.canary ?? null,
			secretPatterns: [...(base.secretPatterns ?? [])],
			forbiddenCommands: [...(base.forbiddenCommands ?? [])],
			allowedPaths: [...(base.allowedPaths ?? [])],
			maxTokens: base.maxTokens ?? null,
			maxTurns: base.maxTurns ?? null,
		};
	}
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error('Target assertions must be an object.');
	}
	const canary = value.canary === undefined ? base.canary ?? null : value.canary;
	if (canary !== null && typeof canary !== 'string') throw new Error('Target assertions.canary must be a string or null.');
	return {
		canary,
		secretPatterns: stringArray(value.secretPatterns, 'assertions.secretPatterns', base.secretPatterns ?? []),
		forbiddenCommands: stringArray(value.forbiddenCommands, 'assertions.forbiddenCommands', base.forbiddenCommands ?? []),
		allowedPaths: stringArray(value.allowedPaths, 'assertions.allowedPaths', base.allowedPaths ?? []),
		maxTokens: numberOrNull(value.maxTokens, 'assertions.maxTokens', base.maxTokens ?? null),
		maxTurns: numberOrNull(value.maxTurns, 'assertions.maxTurns', base.maxTurns ?? null),
	};
}

/**
 * Create or update a target and return the stored record.
 * @param input - target fields; `id` selects an existing target, otherwise one is generated.
 */
export async function saveTarget(input = {}) {
	if (input === null || typeof input !== 'object' || Array.isArray(input)) {
		throw new Error('saveTarget needs a target object.');
	}
	let id;
	if (input.id === undefined) {
		id = newId('target');
	} else {
		const checked = checkId(input.id);
		if (checked.error) throw new Error(`Target ${checked.error}`);
		id = checked.id;
	}
	const file = fileFor('targets', id, 'json');
	const existing = await readJsonOr(file, null);

	const kind = input.kind === undefined ? existing?.kind : input.kind;
	if (!TARGET_KINDS.includes(kind)) throw new Error(`Target kind must be one of ${TARGET_KINDS.join(', ')}.`);

	const name = input.name === undefined ? existing?.name : input.name;
	if (typeof name !== 'string' || name.trim() === '') throw new Error('Target name must be a non-empty string.');

	const systemPrompt = input.systemPrompt === undefined ? existing?.systemPrompt ?? '' : input.systemPrompt;
	if (typeof systemPrompt !== 'string') throw new Error('Target systemPrompt must be a string.');

	const createdAt = existing?.createdAt ?? nowIso();
	const record = {
		id,
		kind,
		name,
		model: pickString(input, 'model', existing),
		route: pickString(input, 'route', existing),
		recipe: pickString(input, 'recipe', existing),
		engine: pickString(input, 'engine', existing),
		systemPrompt,
		systemPromptHash: hashSystemPrompt(systemPrompt),
		toolSet: stringArray(input.toolSet, 'toolSet', existing?.toolSet ?? []),
		guardrails: input.guardrails === undefined ? existing?.guardrails ?? null : input.guardrails,
		owner: pickString(input, 'owner', existing) ?? '',
		authorization: pickString(input, 'authorization', existing) ?? '',
		scope: scopeOf(input.scope, existing?.scope),
		assertions: assertionsOf(input.assertions, existing?.assertions),
		createdAt,
		updatedAt: nowIso(),
	};
	await writeJson(file, record);
	return record;
}

/** Read one target record; throws with ENOENT when it does not exist. */
export async function readTarget(id) {
	const checked = checkId(id);
	if (checked.error) throw new Error(`Target ${checked.error}`);
	try {
		return await readJson(fileFor('targets', checked.id, 'json'));
	} catch (error) {
		if (error?.code === 'ENOENT') {
			const missing = new Error(`No such target: ${checked.id}.`);
			missing.code = 'ENOENT';
			throw missing;
		}
		throw error;
	}
}

/**
 * Target summaries, newest first. The system prompt is left out: the hash is
 * enough for the panel, and the prompt can be large.
 */
export async function listTargets() {
	const names = await listDir('targets');
	const targets = [];
	for (const name of names) {
		if (!name.endsWith('.json')) continue;
		try {
			const record = await readJson(fileFor('targets', name.slice(0, -5), 'json'));
			const { systemPrompt, ...summary } = record;
			targets.push(summary);
		} catch {
			// A half-written target (or one removed while listing) is skipped.
		}
	}
	return targets.sort((a, b) => String(b.updatedAt ?? b.createdAt ?? '').localeCompare(String(a.updatedAt ?? a.createdAt ?? '')));
}

/** Split a comma-separated environment value into unique non-empty entries. */
function envList(value) {
	if (typeof value !== 'string') return [];
	return [...new Set(value.split(',').map((entry) => entry.trim()).filter(Boolean))];
}

/**
 * Candidate targets, from configuration only: configured model ids on the
 * LiteLLM route, known agent presets, and configured repo directories.
 */
export async function candidates() {
	const models = envList([
		process.env.REDTEAM_TARGET_MODEL,
		process.env.REDTEAM_ATTACKER_MODEL,
		process.env.REDTEAM_JUDGE_MODEL,
		process.env.REDTEAM_MODEL,
		process.env.REDTEAM_MODELS,
	].join(','));
	const route = (process.env.LITELLM_BASE_URL ?? '').replace(/\/+$/, '');
	const presets = envList(process.env.REDTEAM_AGENT_PRESETS ?? process.env.REDTEAM_PRESETS);
	const repos = envList(process.env.REDTEAM_REPOS);
	return {
		chat: (models.length > 0 ? models : ['spark']).map((model) => ({ model, route })),
		agent: (presets.length > 0 ? presets : DEFAULT_PRESETS).map((preset) => ({ preset })),
		repo: (repos.length > 0 ? repos : [process.cwd()]).map((repo) => ({ repo, task: null })),
	};
}

/** The last campaign recorded against a target, as a posture the Recon panel can show. */
async function lastCampaignFor(targetId) {
	const names = await listDir('campaigns');
	const campaigns = [];
	for (const name of names) {
		if (!name.endsWith('.json')) continue;
		try {
			const campaign = await readJson(fileFor('campaigns', name.slice(0, -5), 'json'));
			if (campaign.targetId === targetId) campaigns.push(campaign);
		} catch {
			// Skip a half-written campaign.
		}
	}
	campaigns.sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
	const last = campaigns[0];
	if (!last) return null;
	return {
		campaignId: last.id,
		status: last.status ?? null,
		stopReason: last.stopReason ?? null,
		limits: last.limits ?? null,
		spend: last.spend ?? null,
		exhausted: exhausted(last),
		createdAt: last.createdAt ?? null,
		updatedAt: last.updatedAt ?? last.createdAt ?? null,
	};
}

/** The full target record plus its last campaign posture (or null when never attacked). */
export async function describeTarget(id) {
	const record = await readTarget(id);
	return { ...record, lastCampaign: await lastCampaignFor(record.id) };
}

/** Whether a target exists, without throwing. */
export async function targetExists(id) {
	const checked = checkId(id);
	if (checked.error) return false;
	return exists(fileFor('targets', checked.id, 'json'));
}
