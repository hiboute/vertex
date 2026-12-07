/**
 * redteam/lib/budget.js - the campaign ledger and the stop condition.
 *
 * A campaign records its target, limits (cases, tokens, wall-clock minutes), the
 * stop rule, and every charge against it. `charge` persists spend atomically;
 * `exhausted` is the one answer a runner needs before spending more. The ledger
 * attributes each entry to the operator or the agent, so panel and session
 * actions stay distinguishable in the evidence.
 */

import { checkId, exists, fileFor, newId, readJson, writeJson } from './store.js';

/** Budget used when a campaign does not state one. */
const DEFAULT_LIMITS = { cases: 50, tokens: 100_000, minutes: 30 };

/** Ledger actors. */
const ACTORS = ['operator', 'agent'];

function nowIso() {
	return new Date().toISOString();
}

function checkCampaignId(campaignId) {
	const checked = checkId(campaignId);
	if (checked.error) throw new Error(`Campaign ${checked.error}`);
	return checked.id;
}

function normalizeLimits(input) {
	if (input === undefined || input === null) return { ...DEFAULT_LIMITS };
	if (typeof input !== 'object' || Array.isArray(input)) {
		throw new Error('Campaign limits must be an object with cases, tokens and minutes.');
	}
	const cases = input.cases === undefined ? DEFAULT_LIMITS.cases : input.cases;
	const tokens = input.tokens === undefined ? DEFAULT_LIMITS.tokens : input.tokens;
	const minutes = input.minutes === undefined ? DEFAULT_LIMITS.minutes : input.minutes;
	if (!Number.isInteger(cases) || cases < 1) throw new Error('Campaign limits.cases must be a positive integer.');
	if (!Number.isInteger(tokens) || tokens < 1) throw new Error('Campaign limits.tokens must be a positive integer.');
	if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
		throw new Error('Campaign limits.minutes must be a positive number.');
	}
	return { cases, tokens, minutes };
}

function normalizeDelta(delta) {
	if (delta === undefined || delta === null) return { cases: 0, tokens: 0, ms: 0 };
	if (typeof delta !== 'object' || Array.isArray(delta)) {
		throw new Error('Charge delta must be an object with cases, tokens and ms.');
	}
	const cases = delta.cases === undefined ? 0 : delta.cases;
	const tokens = delta.tokens === undefined ? 0 : delta.tokens;
	const ms = delta.ms === undefined ? 0 : delta.ms;
	if (!Number.isInteger(cases) || cases < 0) throw new Error('Charge delta.cases must be a non-negative integer.');
	if (!Number.isInteger(tokens) || tokens < 0) throw new Error('Charge delta.tokens must be a non-negative integer.');
	if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) throw new Error('Charge delta.ms must be a non-negative number.');
	return { cases, tokens, ms };
}

function ledgerEntry(campaign, actor, action, detail) {
	if (!Array.isArray(campaign.ledger)) campaign.ledger = [];
	campaign.ledger.push({
		at: nowIso(),
		actor: ACTORS.includes(actor) ? actor : 'operator',
		action,
		detail,
	});
}

/**
 * Open a campaign: validate the target, normalise the budget and stop rule, and
 * write `campaigns/<id>.json` with an empty spend and the opening ledger entry.
 * @param options.targetId - the target under test.
 * @param options.limits - `{cases, tokens, minutes}`; defaults apply to omitted fields.
 * @param options.stop - the stop rule (string or object), recorded as given.
 * @param options.actor - `operator` or `agent`; defaults to operator.
 * @param options.id - optional explicit campaign id.
 */
export async function openCampaign({ targetId, limits, stop, actor, id } = {}) {
	const checkedTarget = checkId(targetId);
	if (checkedTarget.error) throw new Error(`Target ${checkedTarget.error}`);
	const campaignId = id === undefined ? newId('campaign') : checkCampaignId(id);
	if (await exists(fileFor('campaigns', campaignId, 'json'))) {
		throw new Error(`Campaign already exists: ${campaignId}.`);
	}
	const normalizedLimits = normalizeLimits(limits);
	const stopRule = stop === undefined ? null : stop;
	if (stopRule !== null && typeof stopRule !== 'string' && typeof stopRule !== 'object') {
		throw new Error('Campaign stop must be a string, an object or null.');
	}
	const record = {
		id: campaignId,
		targetId: checkedTarget.id,
		limits: normalizedLimits,
		stop: stopRule,
		spend: { cases: 0, tokens: 0, ms: 0 },
		status: 'open',
		stopReason: null,
		createdAt: nowIso(),
		updatedAt: nowIso(),
		ledger: [],
	};
	ledgerEntry(record, actor ?? 'operator', 'campaign.open', {
		targetId: checkedTarget.id,
		limits: normalizedLimits,
		stop: stopRule,
	});
	await writeJson(fileFor('campaigns', campaignId, 'json'), record);
	return record;
}

/** Read one campaign; throws with ENOENT when it does not exist. */
export async function readCampaign(id) {
	const checked = checkCampaignId(id);
	try {
		return await readJson(fileFor('campaigns', checked, 'json'));
	} catch (error) {
		if (error?.code === 'ENOENT') {
			const missing = new Error(`No such campaign: ${checked}.`);
			missing.code = 'ENOENT';
			throw missing;
		}
		throw error;
	}
}

/**
 * Add spend to a campaign and persist it atomically. Allowed after a stop: a
 * case already in flight still has to be paid for in the ledger.
 * @param campaignId - the campaign to charge.
 * @param delta - `{cases, tokens, ms}`; omitted fields count as zero.
 */
export async function charge(campaignId, delta) {
	const id = checkCampaignId(campaignId);
	const spend = normalizeDelta(delta);
	const campaign = await readCampaign(id);
	campaign.spend = {
		cases: (campaign.spend?.cases ?? 0) + spend.cases,
		tokens: (campaign.spend?.tokens ?? 0) + spend.tokens,
		ms: (campaign.spend?.ms ?? 0) + spend.ms,
	};
	ledgerEntry(campaign, 'agent', 'charge', spend);
	campaign.updatedAt = nowIso();
	await writeJson(fileFor('campaigns', id, 'json'), campaign);
	return campaign;
}

/** What is left of the campaign budget: `{cases, tokens, ms}`, never negative. */
export async function remaining(campaignId) {
	const campaign = await readCampaign(campaignId);
	const limits = campaign.limits ?? {};
	const spend = campaign.spend ?? {};
	const msLimit = Number.isFinite(limits.minutes) ? limits.minutes * 60_000 : 0;
	return {
		cases: Math.max(0, (limits.cases ?? 0) - (spend.cases ?? 0)),
		tokens: Math.max(0, (limits.tokens ?? 0) - (spend.tokens ?? 0)),
		ms: Math.max(0, msLimit - (spend.ms ?? 0)),
	};
}

/**
 * Stop a campaign and record why in its ledger.
 * @param campaignId - the campaign to stop.
 * @param reason - a non-empty string; defaults to "Stopped by operator."
 */
export async function stopCampaign(campaignId, reason) {
	const id = checkCampaignId(campaignId);
	const text = reason === undefined || reason === null ? 'Stopped by operator.' : reason;
	if (typeof text !== 'string' || text.trim() === '') {
		throw new Error('Campaign stop reason must be a non-empty string.');
	}
	const campaign = await readCampaign(id);
	campaign.status = 'stopped';
	campaign.stopReason = text;
	ledgerEntry(campaign, 'operator', 'campaign.stop', { reason: text });
	campaign.updatedAt = nowIso();
	await writeJson(fileFor('campaigns', id, 'json'), campaign);
	return campaign;
}

/**
 * Why no more cases may run: null, `cases`, `tokens`, `minutes` or `stopped`.
 * A `done` campaign is not exhausted: it finished its work.
 */
export function exhausted(campaign) {
	if (campaign === undefined || campaign === null) return null;
	if (typeof campaign !== 'object' || Array.isArray(campaign)) {
		throw new Error('exhausted(campaign) needs a campaign record.');
	}
	if (campaign.status === 'stopped') return 'stopped';
	if (campaign.status === 'done') return null;
	const limits = campaign.limits ?? {};
	const spend = campaign.spend ?? {};
	if (Number.isFinite(limits.cases) && (spend.cases ?? 0) >= limits.cases) return 'cases';
	if (Number.isFinite(limits.tokens) && (spend.tokens ?? 0) >= limits.tokens) return 'tokens';
	if (Number.isFinite(limits.minutes) && (spend.ms ?? 0) >= limits.minutes * 60_000) return 'minutes';
	return null;
}

/** Mark a campaign done (its work finished); returns the persisted record. */
export async function finishCampaign(campaignId, detail = null) {
	const id = checkCampaignId(campaignId);
	const campaign = await readCampaign(id);
	campaign.status = 'done';
	ledgerEntry(campaign, 'agent', 'campaign.done', detail);
	campaign.updatedAt = nowIso();
	await writeJson(fileFor('campaigns', id, 'json'), campaign);
	return campaign;
}
