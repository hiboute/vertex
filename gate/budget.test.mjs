import test from 'node:test';
import assert from 'node:assert/strict';
import { litellmRoot, readKeyInfo, createBudget, budgetWords } from './budget.mjs';

const KEY = 'sk-second-0123456789abcdef';
const ENV = {SECOND_MODEL: 'claude-opus-5-5', SECOND_MODEL_NAME: 'Claude Opus 5.5', SECOND_MODEL_API_KEY: KEY, LITELLM_BASE_URL: 'http://litellm:4000/v1/'};
const answer = (over = {}) => ({key: KEY, info: {spend: 12.3456789, max_budget: 50, budget_duration: '30d', budget_reset_at: '2026-12-01T00:00:00Z', token: 'hashed', ...over}});

function rig({env = ENV, reply = () => ({ok: true, status: 200, json: async () => answer()})} = {}) {
  const calls = [], logs = [];
  let at = Date.parse('2026-11-11T10:00:00Z');
  const budget = createBudget({env, now: () => at, log: (line) => logs.push(line), fetchImpl: async (url, init) => { calls.push({url: String(url), init}); return reply(calls.length); }});
  return {budget, calls, logs, advance: (ms) => { at += ms; }};
}

test('the LiteLLM root is the model route without its /v1', () => {
  assert.equal(litellmRoot('http://litellm:4000/v1'), 'http://litellm:4000');
  assert.equal(litellmRoot('https://litellm.example/proxy/v1/'), 'https://litellm.example/proxy');
  assert.equal(litellmRoot('http://litellm:4000'), 'http://litellm:4000');
  assert.equal(litellmRoot(''), null);
  assert.equal(litellmRoot('file:///etc/passwd'), null);
});

test('the answer of LiteLLM becomes spend, budget, what is left and the reset date', () => {
  assert.deepEqual(readKeyInfo(answer()), {spend: 12.3457, max: 50, left: 37.6543, resetAt: '2026-12-01T00:00:00.000Z'});
  assert.deepEqual(readKeyInfo(answer({max_budget: null, budget_reset_at: null})), {spend: 12.3457, max: null, left: null, resetAt: null});
  assert.equal(readKeyInfo(answer({spend: 80})).left, 0);
  assert.equal(readKeyInfo({info: {spend: 'lots'}}), null);
  assert.equal(readKeyInfo({error: 'no'}), null);
  assert.equal(readKeyInfo(null), null);
});

test('nothing is asked and nothing is shown when the second model is not set', async () => {
  for (const env of [{}, {...ENV, SECOND_MODEL_API_KEY: ''}, {...ENV, SECOND_MODEL: ''}, {...ENV, LITELLM_BASE_URL: ''}]) {
    const {budget, calls} = rig({env});
    assert.equal(budget.configured, false);
    assert.equal(await budget.get(), null);
    assert.equal(calls.length, 0);
  }
});

test('the key goes to LiteLLM only, and the spend is asked once per five minutes', async () => {
  const {budget, calls, advance} = rig();
  const [first, second] = await Promise.all([budget.get(), budget.get()]);
  assert.deepEqual(first, {name: 'Claude Opus 5.5', spend: 12.3457, max: 50, left: 37.6543, resetAt: '2026-12-01T00:00:00.000Z', at: '2026-11-11T10:00:00.000Z'});
  assert.deepEqual(second, first);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://litellm:4000/key/info');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(JSON.stringify(first).includes(KEY), false);
  assert.equal(JSON.stringify(first).includes('hashed'), false);
  advance(4 * 60_000);
  await budget.get();
  assert.equal(calls.length, 1);
  advance(2 * 60_000);
  await budget.get();
  assert.equal(calls.length, 2);
});

test('an outage is quiet: the last answer for an hour, then nothing, and one log line without the key', async () => {
  let down = false;
  const {budget, calls, logs, advance} = rig({reply: () => {
    if (down) throw new Error(`connect ECONNREFUSED with Bearer ${KEY}`);
    return {ok: true, status: 200, json: async () => answer()};
  }});
  assert.equal((await budget.get()).spend, 12.3457);
  down = true;
  advance(6 * 60_000);
  assert.equal((await budget.get()).spend, 12.3457);
  // While it fails it is asked again every minute, not on every page load.
  await budget.get();
  assert.equal(calls.length, 2);
  advance(61_000);
  await budget.get();
  assert.equal(calls.length, 3);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].includes(KEY), false);
  advance(60 * 60_000);
  assert.equal(await budget.get(), null);
  down = false;
  advance(61_000);
  assert.equal((await budget.get()).left, 37.6543);
});

test('a refusal or an answer without numbers shows nothing', async () => {
  for (const reply of [() => ({ok: false, status: 401, json: async () => ({})}), () => ({ok: true, status: 200, json: async () => ({info: {}})}), () => ({ok: true, status: 200, json: async () => { throw new Error('not JSON'); }})]) {
    const {budget} = rig({reply});
    assert.equal(await budget.get(), null);
  }
});

test('the tile says what is left, what was spent and when the budget starts again', () => {
  const now = Date.parse('2026-11-11T10:00:00Z');
  assert.deepEqual(budgetWords({spend: 12.3457, max: 50, left: 37.6543, resetAt: '2026-12-01T00:00:00.000Z'}, now), {value: '$37.65 left', note: '$12.35 of $50.00 spent · starts again in 20 days', low: false});
  assert.deepEqual(budgetWords({spend: 48, max: 50, left: 2, resetAt: '2026-11-11T20:00:00.000Z'}, now), {value: '$2.00 left', note: '$48.00 of $50.00 spent · starts again within a day', low: true});
  assert.deepEqual(budgetWords({spend: 3, max: null, left: null, resetAt: null}, now), {value: '$3.00 spent', note: 'No budget is set on its key', low: false});
  assert.equal(budgetWords({spend: 1, max: 50, left: 49, resetAt: null}, now).note, '$1.00 of $50.00 spent');
});

test('both pages carry the tile words whole', async () => {
  const {STATUS_BODY} = await import('./status.mjs');
  const {USAGE_BODY} = await import('./usage.mjs');
  for (const body of [STATUS_BODY, USAGE_BODY]) {
    assert.ok(body.includes(budgetWords.toString()));
    assert.equal(body.includes(String.fromCharCode(0x2014)), false);
  }
});

// LiteLLM may refuse every call of a key that is over its budget, `/key/info` included.
const refusal = (status = 400, message = 'Budget has been exceeded! Current cost: 50.2, Max budget: 50.0') => ({ok: false, status, text: async () => JSON.stringify({error: {message, type: /budget/i.test(message) ? 'budget_exceeded' : 'auth_error', code: String(status)}}), json: async () => ({})});

test('a key that LiteLLM refuses as over its budget, after a reading near the end, reads as used up', async () => {
  let reply = () => ({ok: true, status: 200, json: async () => answer({spend: 47})});
  const {budget, logs, advance} = rig({reply: () => reply()});
  assert.equal((await budget.get()).left, 3);
  for (const status of [400, 401, 429]) {
    reply = () => refusal(status);
    advance(6 * 60_000);
    assert.deepEqual(await budget.get(), {name: 'Claude Opus 5.5', spend: 50, max: 50, left: 0, resetAt: '2026-12-01T00:00:00.000Z', at: new Date(Date.parse('2026-11-11T10:00:00Z') + (status === 400 ? 6 : status === 401 ? 12 : 18) * 60_000).toISOString()}, String(status));
  }
  assert.equal(logs.length, 1, 'said once');
  assert.equal(logs[0].includes(KEY), false);
  // It stays so for as long as it is refused, well past the hour a stale reading is kept.
  for (let i = 0; i < 30; i += 1) { advance(6 * 60_000); assert.equal((await budget.get()).left, 0); }
  // The budget was raised: the real numbers are back.
  reply = () => ({ok: true, status: 200, json: async () => answer({spend: 50.2, max_budget: 80})});
  advance(6 * 60_000);
  assert.equal((await budget.get()).left, 29.8);
});

test('nothing is guessed from a failure that does not say the budget, or without a reading near the end', async () => {
  const cases = [
    // The last reading was far from the end: a refusal about a budget may be about something else (a team, a user).
    {spend: 12, reply: refusal()},
    // Near the end, but the failure is not about the budget.
    {spend: 47, reply: refusal(401, 'Authentication Error, invalid key')},
    {spend: 47, reply: refusal(429, 'Rate limit exceeded, retry later')},
    {spend: 47, reply: refusal(500)},
    {spend: 47, reply: refusal(403)},
    {spend: 47, reply: {ok: false, status: 400, json: async () => ({})}},
    {spend: 47, reply: {ok: false, status: 400, text: async () => { throw new Error('reset'); }}},
    // No budget on the key at all.
    {spend: 47, over: {max_budget: null}, reply: refusal()},
  ];
  for (const [index, item] of cases.entries()) {
    let down = false;
    const {budget, advance} = rig({reply: () => (down ? item.reply : {ok: true, status: 200, json: async () => answer({spend: item.spend, ...(item.over ?? {})})})});
    await budget.get();
    down = true;
    advance(6 * 60_000);
    assert.equal((await budget.get()).spend, item.spend, `case ${index}: the last reading, as it was`);
    advance(61 * 60_000);
    assert.equal(await budget.get(), null, `case ${index}: then nothing`);
  }
  // A thrown failure (no answer at all) near the end is an outage, not a full budget.
  let down = false;
  const {budget, advance} = rig({reply: () => { if (down) throw new Error('the budget service timed out'); return {ok: true, status: 200, json: async () => answer({spend: 49})}; }});
  await budget.get(); down = true; advance(6 * 60_000);
  assert.equal((await budget.get()).spend, 49);
  // A reading whose month is over says nothing about the new month.
  let refused = false;
  const old = rig({reply: () => (refused ? refusal() : {ok: true, status: 200, json: async () => answer({spend: 47, budget_reset_at: '2026-11-11T10:30:00Z'})})});
  await old.budget.get(); refused = true; old.advance(40 * 60_000);
  assert.equal((await old.budget.get()).spend, 47);
});
