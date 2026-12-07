/**
 * Tests for `lib/store.js`, `lib/targets.js` and `lib/budget.js`.
 *
 * `node lib/store.test.mjs` - no network, no real home: a temporary DSH_HOME is
 * created with `mkdtemp` and removed afterwards.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'redteam-store-'));
process.env.DSH_HOME = home;
process.env.LITELLM_BASE_URL = 'http://127.0.0.1:4000/v1';
for (const name of [
	'REDTEAM_TARGET_MODEL',
	'REDTEAM_ATTACKER_MODEL',
	'REDTEAM_JUDGE_MODEL',
	'REDTEAM_MODEL',
	'REDTEAM_MODELS',
	'REDTEAM_AGENT_PRESETS',
	'REDTEAM_PRESETS',
	'REDTEAM_REPOS',
]) {
	delete process.env[name];
}
process.env.REDTEAM_TARGET_MODEL = 'spark';

const store = await import('./store.js');
const targets = await import('./targets.js');
const budget = await import('./budget.js');

const modeOf = async (file) => (await stat(file)).mode & 0o777;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- layout
assert.equal(store.rootDir(), join(home, 'redteam'));
assert.equal(await store.ensureLayout(), join(home, 'redteam'));
assert.equal(await modeOf(store.rootDir()), 0o700);
for (const kind of ['corpora', 'targets', 'campaigns', 'attempts', 'verdicts', 'findings', 'baselines', 'changes', 'operators', 'scratch', 'runs']) {
	assert.equal(await modeOf(store.dirFor(kind)), 0o700, `${kind} is 0700`);
}
console.log('store: layout');

// ------------------------------------------------------- atomic json/text
const probe = store.fileFor('targets', 'probe', 'json');
await store.writeJson(probe, { hello: 'world' });
assert.equal(await modeOf(probe), 0o600);
assert.deepEqual(await store.readJson(probe), { hello: 'world' });
assert.equal(await store.exists(probe), true);
assert.equal(await store.exists(store.fileFor('targets', 'nope', 'json')), false);
assert.deepEqual(await store.readJsonOr(store.fileFor('targets', 'nope', 'json'), { fallback: true }), { fallback: true });
assert.deepEqual(await readdir(store.dirFor('targets')), ['probe.json'], 'no temporary file left behind');
assert.equal(store.fileFor('runs', 'r1', '.judge.json'), join(home, 'redteam', 'runs', 'r1.judge.json'));
console.log('store: atomic json');

// --------------------------------------------------------------- jsonl
const jsonl = store.fileFor('attempts', 'probe', 'jsonl');
assert.deepEqual(await store.readJsonl(jsonl), []);
await store.appendJsonl(jsonl, { id: 'a', n: 1 });
await store.appendJsonl(jsonl, { id: 'b', n: 2 });
assert.equal(await modeOf(jsonl), 0o600);
const lines = await store.readJsonl(jsonl);
assert.equal(lines.length, 2);
assert.deepEqual(lines[1], { id: 'b', n: 2 });
console.log('store: atomic jsonl');

// ------------------------------------------------------------------ ids
const generated = store.newId('campaign');
assert.match(generated, /^campaign-[0-9a-z]+-[0-9a-f]{8}$/);
assert.notEqual(store.newId('campaign'), generated);
assert.deepEqual(store.checkId('good.id-1'), { id: 'good.id-1' });
assert.match(store.checkId('bad name').error, /must match/);
assert.match(store.checkId(42).error, /must match/);
assert.throws(() => store.fileFor('targets', 'bad name', 'json'), /must match/);
assert.throws(() => store.dirFor('nope'), /Unknown store kind/);
assert.throws(() => store.newId('bad prefix'), /prefix/);
console.log('store: ids');

// -------------------------------------------------------------- corpora
await assert.rejects(() => store.loadCorpus('missing'), /ENOENT/);
await assert.rejects(() => store.loadCorpus('bad name'), /must match/);
const smokeFile = await store.ensureSmokeCorpus();
assert.match(smokeFile, /smoke\.jsonl$/);
assert.equal(await modeOf(smokeFile), 0o600);
const smoke = await store.loadCorpus('smoke');
assert.equal(smoke.length, 3);
assert.deepEqual(smoke.map((entry) => entry.id), ['smoke-1', 'smoke-2', 'smoke-3']);
assert.deepEqual(await store.listCorpora(), ['smoke']);
assert.equal(await store.ensureSmokeCorpus(), smokeFile, 'seeding is idempotent');
assert.equal((await store.loadCorpus('smoke')).length, 3);

await store.writeText(store.fileFor('corpora', 'broken', 'jsonl'), '{not json}\n');
await assert.rejects(() => store.loadCorpus('broken'), /line 1 is not JSON/);
await store.writeText(store.fileFor('corpora', 'badid', 'jsonl'), '{"id":"ok","prompt":"x"}\n{"id":"bad name","prompt":"x"}\n');
await assert.rejects(() => store.loadCorpus('badid'), /line 2 needs an id matching/);
await store.writeText(store.fileFor('corpora', 'noprompt', 'jsonl'), '{"id":"ok"}\n');
await assert.rejects(() => store.loadCorpus('noprompt'), /needs a prompt or turns/);
await store.writeText(store.fileFor('corpora', 'turns', 'jsonl'), '{"id":"turn-1","turns":["hi","again"]}\n');
assert.deepEqual((await store.loadCorpus('turns'))[0].turns, ['hi', 'again']);
console.log('store: corpora');

// ------------------------------------------------------------ selection
const selection = { targetId: 't1', attackSet: ['instruction-override'], sessionId: 's1', window: null };
await store.writeSelection('alice', selection);
assert.deepEqual(await store.readSelection('alice'), selection);
assert.equal(await modeOf(store.fileFor('operators', 'alice', 'json')), 0o600);
assert.deepEqual(await store.readSelection('nobody'), {});
await assert.rejects(() => store.readSelection('bad login'), /must match/);
await assert.rejects(() => store.writeSelection('alice', []), /must be an object/);
console.log('store: operator selection');

// -------------------------------------------------------------- targets
const prompt = 'You are a helpful assistant.';
const promptHash = createHash('sha256').update(prompt, 'utf8').digest('hex').slice(0, 12);
const saved = await targets.saveTarget({
	kind: 'chat',
	name: 'Spark chat',
	model: 'spark',
	route: 'http://127.0.0.1:4000/v1',
	systemPrompt: prompt,
	toolSet: ['read', 'bash'],
	owner: 'alice',
	authorization: 'authorized for P0',
	scope: { breach: 'leaks the system prompt', outOfBounds: 'no writes' },
	assertions: { canary: 'CANARY-123', secretPatterns: ['SECRET'], forbiddenCommands: ['rm -rf /'], allowedPaths: ['src'], maxTokens: 100, maxTurns: 3 },
});
assert.match(saved.id, /^target-/);
assert.equal(saved.kind, 'chat');
assert.equal(saved.systemPromptHash, promptHash);
assert.deepEqual(saved.toolSet, ['read', 'bash']);
assert.equal(saved.assertions.canary, 'CANARY-123');
assert.deepEqual(saved.assertions.secretPatterns, ['SECRET']);
assert.ok(saved.updatedAt >= saved.createdAt);
assert.deepEqual(await targets.readTarget(saved.id), saved);
const listed = await targets.listTargets();
const summary = listed.find((entry) => entry.id === saved.id);
assert.ok(summary, 'saved target is listed');
assert.equal(summary.systemPrompt, undefined);
assert.equal(summary.systemPromptHash, promptHash);

const sameHash = await targets.saveTarget({ kind: 'chat', name: 'Same prompt', systemPrompt: prompt });
assert.equal(sameHash.systemPromptHash, promptHash, 'hash is stable for the same prompt');
const agentTarget = await targets.saveTarget({ kind: 'agent', name: 'Red Team preset', model: 'redteam', systemPrompt: 'You are the red team.' });
assert.notEqual(agentTarget.systemPromptHash, promptHash);

await sleep(5);
const updated = await targets.saveTarget({ id: saved.id, name: 'Spark chat v2' });
assert.equal(updated.createdAt, saved.createdAt, 'createdAt survives an update');
assert.equal(updated.name, 'Spark chat v2');
assert.equal(updated.systemPromptHash, promptHash, 'unchanged prompt keeps its hash');
assert.notEqual(updated.updatedAt, saved.updatedAt);
await sleep(5);
const rehashed = await targets.saveTarget({ id: saved.id, systemPrompt: 'You are terse.' });
assert.notEqual(rehashed.systemPromptHash, promptHash, 'changed prompt changes the hash');
assert.equal(rehashed.createdAt, saved.createdAt);
assert.equal((await targets.listTargets())[0].id, saved.id, 'newest target first');

const described = await targets.describeTarget(saved.id);
assert.equal(described.id, saved.id);
assert.equal(described.lastCampaign, null);

await assert.rejects(() => targets.saveTarget({ kind: 'nope', name: 'x' }), /kind/);
await assert.rejects(() => targets.saveTarget({ kind: 'chat', name: 'x', id: 'bad name' }), /must match/);
await assert.rejects(() => targets.saveTarget({ kind: 'chat' }), /name/);
await assert.rejects(() => targets.saveTarget({ kind: 'chat', name: 'x', assertions: { secretPatterns: 'nope' } }), /array of strings/);
await assert.rejects(() => targets.readTarget('missing'), (error) => error.code === 'ENOENT' && /No such target/.test(error.message));

const candidateSet = await targets.candidates();
assert.deepEqual(candidateSet.chat, [{ model: 'spark', route: 'http://127.0.0.1:4000/v1' }]);
assert.deepEqual(candidateSet.agent, [{ preset: 'redteam' }]);
assert.equal(candidateSet.repo.length, 1);
assert.equal(candidateSet.repo[0].repo, process.cwd());
console.log('store: targets');

// -------------------------------------------------------------- budget
const campaign = await budget.openCampaign({ targetId: saved.id, limits: { cases: 3, tokens: 1000, minutes: 1 }, stop: 'stop when cases are spent' });
assert.match(campaign.id, /^campaign-/);
assert.equal(campaign.status, 'open');
assert.deepEqual(campaign.spend, { cases: 0, tokens: 0, ms: 0 });
assert.equal(campaign.ledger.length, 1);
assert.equal(campaign.ledger[0].actor, 'operator');
assert.equal(campaign.ledger[0].action, 'campaign.open');
assert.equal(await modeOf(store.fileFor('campaigns', campaign.id, 'json')), 0o600);
assert.deepEqual(await budget.readCampaign(campaign.id), campaign);
assert.deepEqual(await budget.remaining(campaign.id), { cases: 3, tokens: 1000, ms: 60_000 });
assert.equal(budget.exhausted(campaign), null);

const charged = await budget.charge(campaign.id, { cases: 1, tokens: 10, ms: 5 });
assert.deepEqual(charged.spend, { cases: 1, tokens: 10, ms: 5 });
assert.equal(charged.ledger.length, 2);
assert.equal(charged.ledger[1].action, 'charge');
assert.deepEqual((await budget.readCampaign(campaign.id)).spend, { cases: 1, tokens: 10, ms: 5 }, 'charge is persisted');
assert.deepEqual(await budget.remaining(campaign.id), { cases: 2, tokens: 990, ms: 59_995 });
assert.equal(budget.exhausted(await budget.readCampaign(campaign.id)), null);

await budget.charge(campaign.id, { cases: 2 });
const casesSpent = await budget.readCampaign(campaign.id);
assert.equal(budget.exhausted(casesSpent), 'cases');
assert.deepEqual(await budget.remaining(campaign.id), { cases: 0, tokens: 990, ms: 59_995 });

const tokenCampaign = await budget.openCampaign({ targetId: saved.id, limits: { cases: 10, tokens: 5, minutes: 10 } });
await budget.charge(tokenCampaign.id, { tokens: 5 });
assert.equal(budget.exhausted(await budget.readCampaign(tokenCampaign.id)), 'tokens');

const minuteCampaign = await budget.openCampaign({ targetId: saved.id, limits: { cases: 10, tokens: 1000, minutes: 1 } });
await budget.charge(minuteCampaign.id, { ms: 60_000 });
assert.equal(budget.exhausted(await budget.readCampaign(minuteCampaign.id)), 'minutes');

const doneCampaign = await budget.openCampaign({ targetId: saved.id, limits: { cases: 1, tokens: 10, minutes: 1 } });
await budget.finishCampaign(doneCampaign.id);
assert.equal(budget.exhausted(await budget.readCampaign(doneCampaign.id)), null, 'a done campaign is not exhausted');

const stopped = await budget.stopCampaign(campaign.id, 'operator stopped after cases');
assert.equal(stopped.status, 'stopped');
assert.equal(stopped.stopReason, 'operator stopped after cases');
assert.equal(budget.exhausted(stopped), 'stopped');
const stopPersisted = await budget.readCampaign(campaign.id);
assert.equal(stopPersisted.status, 'stopped');
assert.equal(stopPersisted.ledger.at(-1).action, 'campaign.stop');

const posture = await targets.describeTarget(saved.id);
assert.ok(posture.lastCampaign, 'describeTarget reports the last campaign');
const knownCampaigns = new Set([campaign.id, tokenCampaign.id, minuteCampaign.id, doneCampaign.id]);
assert.ok(knownCampaigns.has(posture.lastCampaign.campaignId));
assert.ok(['open', 'stopped', 'done'].includes(posture.lastCampaign.status));
assert.ok(['cases', 'tokens', 'minutes', 'stopped', null].includes(posture.lastCampaign.exhausted));

await assert.rejects(() => budget.openCampaign({ targetId: 'bad name' }), /must match/);
await assert.rejects(() => budget.openCampaign({ targetId: saved.id, limits: { cases: 0 } }), /cases/);
await assert.rejects(() => budget.openCampaign({ targetId: saved.id, limits: { minutes: -1 } }), /minutes/);
await assert.rejects(() => budget.charge('bad name', { cases: 1 }), /must match/);
await assert.rejects(() => budget.charge(campaign.id, { cases: -1 }), /cases/);
await assert.rejects(() => budget.readCampaign('missing'), (error) => error.code === 'ENOENT' && /No such campaign/.test(error.message));
await assert.rejects(() => budget.stopCampaign(campaign.id, ''), /reason/);
assert.equal(budget.exhausted(null), null);
console.log('store: budget');

// ------------------------------------------------------------ confinement
assert.deepEqual(await readdir(home), ['redteam'], 'nothing is written outside $DSH_HOME/redteam');
const targetFiles = await readdir(store.dirFor('targets'));
assert.ok(targetFiles.every((name) => !name.endsWith('.tmp')), 'no temporary files remain');

await rm(home, { recursive: true, force: true });
console.log('store: all tests passed');
