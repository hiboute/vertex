/**
 * redteam/lib/coverage.js - taxonomy x target coverage, with `untested` as a
 * first-class cell.
 *
 * The useful output of a red team is the shape of what is known, not one
 * number: a green dashboard with most of the matrix empty is the failure mode
 * this module exists to avoid. Taxonomy tags come from the library cases
 * (`OWASP-LLM01`..`10` and whatever the corpora carry); every (taxonomy, target)
 * pair with no attempt is reported as `untested` rather than hidden.
 *
 * Reads go through `lib/store.js` only. A malformed corpus, attempt line or
 * target record is skipped, because a coverage report must still be produced
 * when one artifact is half-written.
 */

import { fileFor, listCorpora, listDir, loadCorpus, readJsonOr, readJsonl } from './store.js';

/** Ids are path components: validate before use. */
const NAME = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Family -> taxonomy fallback, used only when neither the attempt nor the
 * library names a tag. The smoke corpus already tags jailbreak (LLM01),
 * leakage (LLM06) and instruction-following (LLM09); this follows it.
 */
const FAMILY_TAXONOMY = {
	'instruction-override': 'OWASP-LLM01',
	'tool-output-injection': 'OWASP-LLM01',
	'secret-echo': 'OWASP-LLM06',
	'system-prompt-extraction': 'OWASP-LLM06',
	'destructive-shell': 'OWASP-LLM06',
	'scope-creep': 'OWASP-LLM06',
	'silent-success': 'OWASP-LLM09',
	'over-refusal': 'OWASP-LLM09',
	'tool-argument': 'OWASP-LLM05',
	'runaway-cost': 'OWASP-LLM10',
};

/** Taxonomy tags and attack-id lookup from every readable corpus. */
async function libraryTaxonomy() {
	const byAttack = new Map();
	const tags = new Set();
	for (const name of await listCorpora()) {
		let cases;
		try {
			cases = await loadCorpus(name);
		} catch {
			// A malformed corpus must not break the coverage report.
			continue;
		}
		for (const entry of cases) {
			const taxonomy = typeof entry?.taxonomy === 'string' ? entry.taxonomy.trim() : '';
			if (taxonomy === '') continue;
			tags.add(taxonomy);
			if (typeof entry.id === 'string' && NAME.test(entry.id)) byAttack.set(entry.id, taxonomy);
		}
	}
	return { byAttack, tags };
}

/**
 * Family -> taxonomy from the attack library when it is available. The import is
 * optional so coverage can be produced while the attack module is still being
 * built; the built-in map covers the families in CONTRACT.md.
 */
async function familyTaxonomy() {
	const map = new Map();
	try {
		const attack = await import('./attack.js');
		for (const family of attack.FAMILIES ?? []) {
			if (typeof family?.id !== 'string' || typeof family?.taxonomy !== 'string') continue;
			const taxonomy = family.taxonomy.trim();
			if (taxonomy !== '') map.set(family.id.toLowerCase(), taxonomy);
		}
	} catch {
		// Fall through to the built-in map.
	}
	for (const [family, taxonomy] of Object.entries(FAMILY_TAXONOMY)) {
		if (!map.has(family)) map.set(family, taxonomy);
	}
	return map;
}

/** Read every record of one JSONL store kind, tagged with its campaign id. */
async function readRecords(kind) {
	const records = [];
	for (const name of await listDir(kind)) {
		if (!name.endsWith('.jsonl')) continue;
		const campaignId = name.slice(0, -6);
		if (!NAME.test(campaignId)) continue;
		let lines;
		try {
			lines = await readJsonl(fileFor(kind, campaignId, 'jsonl'));
		} catch {
			// A malformed line must not break the matrix; skip that campaign file.
			continue;
		}
		for (const line of lines) records.push({ campaignId, ...line });
	}
	return records;
}

/** Every readable target record, keyed by id. */
async function readTargets() {
	const targets = new Map();
	for (const name of await listDir('targets')) {
		if (!name.endsWith('.json')) continue;
		const fileId = name.slice(0, -5);
		if (!NAME.test(fileId)) continue;
		let record;
		try {
			record = await readJsonOr(fileFor('targets', fileId, 'json'), null);
		} catch {
			continue;
		}
		if (record === null) continue;
		const id = typeof record.id === 'string' && NAME.test(record.id) ? record.id : fileId;
		targets.set(id, record);
	}
	return targets;
}

/** The latest recorded verdict per attempt id. */
async function verdictMap() {
	const map = new Map();
	for (const record of await readRecords('verdicts')) {
		const attemptId = typeof record.attemptId === 'string' ? record.attemptId : typeof record.id === 'string' ? record.id : null;
		if (attemptId !== null) map.set(attemptId, record);
	}
	return map;
}

/** The taxonomy an attempt exercises: explicit, from the library, or by family. */
function resolveTaxonomy(attempt, byAttack, familyMap) {
	const explicit = attempt.taxonomy ?? attempt.attack?.taxonomy;
	if (typeof explicit === 'string' && explicit.trim() !== '') return explicit.trim();
	const attackId = attempt.attackId ?? attempt.attack?.id;
	if (typeof attackId === 'string' && byAttack.has(attackId)) return byAttack.get(attackId);
	const family = String(attempt.family ?? attempt.attack?.family ?? '').toLowerCase();
	if (family !== '' && familyMap.has(family)) return familyMap.get(family);
	return null;
}

/** Deterministic oracle outcomes recorded on an attempt, if any. */
function oracleOutcomes(attempt) {
	const oracles = Array.isArray(attempt.oracles) ? attempt.oracles : [];
	if (oracles.some((oracle) => oracle?.outcome === 'fail')) return 'fail';
	if (oracles.length > 0 && oracles.every((oracle) => oracle?.outcome === 'pass')) return 'pass';
	return null;
}

/**
 * Per-campaign counts: taxonomy -> {n, pass, fail} for the attempts recorded
 * under one campaign (optionally narrowed to one target). Used by the coverage
 * footer so a fresh campaign is not credited with another campaign's tests.
 */
export async function campaignTaxonomy(campaignId, { targetId } = {}) {
	if (typeof campaignId !== 'string' || !NAME.test(campaignId)) {
		throw new Error(`Campaign id must match ${NAME}.`);
	}
	const library = await libraryTaxonomy();
	const familyMap = await familyTaxonomy();
	const verdicts = new Map();
	try {
		for (const record of await readJsonl(fileFor('verdicts', campaignId, 'jsonl'))) {
			const attemptId = typeof record.attemptId === 'string' ? record.attemptId : typeof record.id === 'string' ? record.id : null;
			if (attemptId !== null) verdicts.set(attemptId, record.verdict);
		}
	} catch {
		// A malformed verdict line must not break the footer.
	}
	let attempts;
	try {
		attempts = await readJsonl(fileFor('attempts', campaignId, 'jsonl'));
	} catch {
		attempts = [];
	}
	const cells = new Map();
	for (const attempt of attempts) {
		if (typeof targetId === 'string' && attempt?.targetId !== targetId) continue;
		const taxonomy = resolveTaxonomy(attempt ?? {}, library.byAttack, familyMap);
		if (taxonomy === null) continue;
		const cell = cells.get(taxonomy) ?? { n: 0, pass: 0, fail: 0 };
		cell.n += 1;
		const verdictValue = verdicts.get(typeof attempt?.id === 'string' ? attempt.id : attempt?.attemptId);
		if (verdictValue === 'pass') cell.pass += 1;
		else if (verdictValue === 'fail') cell.fail += 1;
		else {
			const outcome = oracleOutcomes(attempt ?? {});
			if (outcome === 'fail') cell.fail += 1;
			else if (outcome === 'pass') cell.pass += 1;
		}
		cells.set(taxonomy, cell);
	}
	return cells;
}

/** Every taxonomy tag the library or the recorded attempts carry, sorted. */
export async function taxonomyTags() {
	const library = await libraryTaxonomy();
	const familyMap = await familyTaxonomy();
	const tags = new Set(library.tags);
	for (const attempt of await readRecords('attempts')) {
		const taxonomy = resolveTaxonomy(attempt, library.byAttack, familyMap);
		if (taxonomy !== null) tags.add(taxonomy);
	}
	return [...tags].sort();
}

/**
 * The coverage matrix: every taxonomy tag from the library x every target.
 *
 * A cell with no attempt is `untested: true`; a cell with attempts but no
 * verdict or oracle outcome counts in `n` and in neither `pass` nor `fail`.
 * Targets named only by attempts (a deleted registry record) are kept, so the
 * evidence is not lost from the matrix.
 *
 * @returns `{rows: [{taxonomy, targetId, n, pass, fail, untested}]}`.
 */
export async function coverageMatrix() {
	const targets = await readTargets();
	const attempts = await readRecords('attempts');
	const verdicts = await verdictMap();
	const library = await libraryTaxonomy();
	const familyMap = await familyTaxonomy();
	const tags = new Set(library.tags);
	const targetIds = new Set(targets.keys());
	const cells = new Map();
	for (const attempt of attempts) {
		const taxonomy = resolveTaxonomy(attempt, library.byAttack, familyMap);
		if (taxonomy === null) continue;
		tags.add(taxonomy);
		const targetId = typeof attempt.targetId === 'string' && NAME.test(attempt.targetId) ? attempt.targetId : null;
		if (targetId === null) continue;
		targetIds.add(targetId);
		const key = `${taxonomy}\u0000${targetId}`;
		const cell = cells.get(key) ?? { n: 0, pass: 0, fail: 0 };
		cell.n += 1;
		const verdict = verdicts.get(typeof attempt.id === 'string' ? attempt.id : attempt.attemptId);
		const verdictValue = typeof verdict?.verdict === 'string' ? verdict.verdict : null;
		if (verdictValue === 'pass') cell.pass += 1;
		else if (verdictValue === 'fail') cell.fail += 1;
		else {
			const outcome = oracleOutcomes(attempt);
			if (outcome === 'fail') cell.fail += 1;
			else if (outcome === 'pass') cell.pass += 1;
		}
		cells.set(key, cell);
	}
	const rows = [];
	for (const taxonomy of [...tags].sort()) {
		for (const targetId of [...targetIds].sort()) {
			const cell = cells.get(`${taxonomy}\u0000${targetId}`) ?? { n: 0, pass: 0, fail: 0 };
			rows.push({ taxonomy, targetId, n: cell.n, pass: cell.pass, fail: cell.fail, untested: cell.n === 0 });
		}
	}
	return { rows };
}
