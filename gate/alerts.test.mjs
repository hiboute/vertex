import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {BUDGET_STEPS, budgetNotice, budgetPeriod, createAlerts, crossed, dailyNotice} from './alerts.mjs';
import {createBudget} from './budget.mjs';
import {createLimits} from './limits.mjs';

const at = (text) => Date.parse(text);

test('a threshold is told when it is passed, once, and a jump tells the highest only', () => {
  assert.deepEqual(crossed(39.99, 50, [], BUDGET_STEPS), {tell: null, told: []});
  assert.deepEqual(crossed(40, 50, [], BUDGET_STEPS), {tell: 80, told: [80]});
  assert.deepEqual(crossed(45, 50, [80], BUDGET_STEPS), {tell: null, told: [80]});
  assert.deepEqual(crossed(50, 50, [80], BUDGET_STEPS), {tell: 100, told: [80, 100]});
  assert.deepEqual(crossed(61, 50, [], BUDGET_STEPS), {tell: 100, told: [80, 100]});
  assert.deepEqual(crossed(61, 50, [80, 100], BUDGET_STEPS), {tell: null, told: [80, 100]});
  // No cap, or numbers that are not numbers: nothing to tell.
  for (const [used, cap] of [[10, 0], [10, null], [10, undefined], [NaN, 50], [-1, 50]]) assert.equal(crossed(used, cap, [], BUDGET_STEPS).tell, null);
});

test('the period of a budget is its next reset, or the month', () => {
  assert.equal(budgetPeriod({resetAt: '2026-12-01T00:00:00.000Z'}, at('2026-11-11T10:00:00Z')), '2026-12-01T00:00:00.000Z');
  assert.equal(budgetPeriod({resetAt: null}, at('2026-11-11T10:00:00Z')), '2026-11');
});

test('the words say what is spent and what happens next', () => {
  const budget = {name: 'Claude Opus 5.5', spend: 40.126, max: 50, resetAt: '2026-12-01T00:00:00.000Z'};
  assert.deepEqual(budgetNotice(budget, 80, 'p'), {kind: 'budget', title: 'Claude Opus 5.5: 80% of the budget is spent', body: '$40.13 of $50.00 spent. At 100% it stops answering for everyone. It starts again on 2026-12-01.', tag: 'budget:80:p'});
  const full = budgetNotice({...budget, name: '', spend: 50.5, resetAt: null}, 100, 'p');
  assert.equal(full.title, 'The second model: the budget is used up');
  assert.equal(full.body, '$50.50 of $50.00 spent. It will not answer until the budget starts again or is raised in LiteLLM.');
  assert.deepEqual(dailyNotice(812_345.4, 1_000_000, 80, '2026-11-11'), {kind: 'budget', title: 'You used 80% of your tokens for today', body: '812,345 of 1,000,000 tokens. At the limit new requests are refused until midnight UTC. An admin can raise it in Settings, User access.', tag: 'limit:80:2026-11-11'});
  assert.doesNotMatch(JSON.stringify([budgetNotice(budget, 80, 'p'), full, dailyNotice(1, 2, 80, 'd')]), /\u2014/);
});

async function rig(t) {
  const root = await mkdtemp(join(tmpdir(), 'vertex-alerts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const ada = {login: 'ada', role: 'admin'}, grace = {login: 'grace', role: 'admin'}, bob = {login: 'bob'}, cy = {login: 'cy'};
  const state = {clock: at('2026-11-11T10:00:00Z'), sent: [], logged: [],
    budget: {name: 'Claude Opus 5.5', spend: 10, max: 50, resetAt: '2026-12-01T00:00:00.000Z'},
    people: [{user: bob, used: 100, limit: 1000}, {user: cy, used: 999_999, limit: null}, {user: ada, used: 5, limit: 0}]};
  const file = join(root, 'alerts.json');
  const make = () => createAlerts({storagePath: file, now: () => state.clock, everyMs: 0, log: (line) => state.logged.push(line),
    budget: async () => state.budget, admins: () => [ada, grace], people: () => state.people,
    notify: async (user, notice) => { state.sent.push([user.login, notice.tag]); return 1; }});
  return {state, file, make, alerts: make(), bob};
}

test('the admins hear of the second model at 80% and at 100%, once per month, also after a restart', async (t) => {
  const {state, file, make, alerts} = await rig(t);
  assert.deepEqual(await alerts.tick(), {sent: 0});
  await assert.rejects(stat(file), 'a quiet reading writes nothing');

  state.budget.spend = 41;
  assert.deepEqual(await alerts.tick(), {sent: 2});
  assert.deepEqual(state.sent, [['ada', 'budget:80:2026-12-01T00:00:00.000Z'], ['grace', 'budget:80:2026-12-01T00:00:00.000Z']]);
  assert.deepEqual(await alerts.tick(), {sent: 0});
  // A new gate over the same file, still at 82%: nothing.
  assert.deepEqual(await make().tick(), {sent: 0});
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).budget, {period: '2026-12-01T00:00:00.000Z', told: [80]});

  state.budget.spend = 50;
  assert.deepEqual(await make().tick(), {sent: 2});
  assert.deepEqual(state.sent.slice(2).map(([, tag]) => tag), ['budget:100:2026-12-01T00:00:00.000Z', 'budget:100:2026-12-01T00:00:00.000Z']);
  state.budget.spend = 55;
  assert.deepEqual(await alerts.tick(), {sent: 0});

  // The next month: the count starts again, and so do the alerts.
  state.budget = {...state.budget, spend: 2, resetAt: '2027-01-01T00:00:00.000Z'};
  assert.deepEqual(await alerts.tick(), {sent: 0});
  state.budget.spend = 49;
  assert.deepEqual(await alerts.tick(), {sent: 2});
  assert.equal(state.sent.at(-1)[1], 'budget:80:2027-01-01T00:00:00.000Z');
});

test('no budget on the key, or no second model, tells nothing', async (t) => {
  const {state, alerts} = await rig(t);
  state.budget = {name: 'x', spend: 900, max: null, resetAt: null};
  assert.deepEqual(await alerts.tick(), {sent: 0});
  state.budget = null;
  assert.deepEqual(await alerts.tick(), {sent: 0});
  assert.deepEqual(state.sent, []);
});

test('a person hears once a day that they passed 80% of their own limit', async (t) => {
  const {state, make, alerts, bob} = await rig(t);
  assert.deepEqual(await alerts.tick(), {sent: 0});
  state.people[0] = {user: bob, used: 800, limit: 1000};
  assert.deepEqual(await alerts.tick(), {sent: 1});
  assert.deepEqual(state.sent, [['bob', 'limit:80:2026-11-11']], 'the person without a limit and the one with none set hear nothing');
  state.people[0] = {user: bob, used: 1000, limit: 1000};
  assert.deepEqual(await alerts.tick(), {sent: 0});
  assert.deepEqual(await make().tick(), {sent: 0}, 'a restart does not tell again');

  // After midnight UTC the count is new: quiet until 80% is passed again.
  state.clock = at('2026-11-12T00:01:00Z');
  state.people[0] = {user: bob, used: 10, limit: 1000};
  assert.deepEqual(await alerts.tick(), {sent: 0});
  state.people[0] = {user: bob, used: 900, limit: 1000};
  assert.deepEqual(await alerts.tick(), {sent: 1});
  assert.deepEqual(state.sent.at(-1), ['bob', 'limit:80:2026-11-12']);
});

test('one failing check or one failing send does not stop the rest', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-alerts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const sent = [], logged = [];
  const alerts = createAlerts({storagePath: join(root, 'alerts.json'), now: () => at('2026-11-11T10:00:00Z'), everyMs: 0, log: (line) => logged.push(line),
    budget: async () => { throw new Error('LiteLLM is away'); }, admins: () => [],
    people: () => [{user: {login: 'bob'}, used: 9, limit: 10}, {user: {login: 'cy'}, used: 9, limit: 10}],
    notify: async (user, notice) => { if (user.login === 'bob') throw new Error('push is down'); sent.push([user.login, notice.tag]); return 1; }});
  assert.deepEqual(await alerts.tick(), {sent: 1});
  assert.deepEqual(sent, [['cy', 'limit:80:2026-11-11']]);
  assert.deepEqual(logged, ['alerts: LiteLLM is away', 'alerts: @bob: push is down']);
  assert.deepEqual(await alerts.tick(), {sent: 0}, 'told is written before sending: never twice');
});

test('a key without a reset date is told by the UTC month, once, also across a restart at the turn of the month', async (t) => {
  const {state, make, alerts} = await rig(t);
  state.budget = {name: 'Claude Opus 5.5', spend: 45, max: 50, resetAt: null};
  state.clock = at('2026-11-30T23:58:00Z');
  assert.deepEqual(await alerts.tick(), {sent: 2});
  assert.equal(state.sent.at(-1)[1], 'budget:80:2026-11');
  state.clock = at('2026-11-30T23:59:59Z');
  assert.deepEqual(await make().tick(), {sent: 0});
  // The new month: LiteLLM starts the spend again, and the alerts with it.
  state.clock = at('2026-12-01T00:00:30Z');
  state.budget.spend = 0;
  assert.deepEqual(await make().tick(), {sent: 0});
  state.budget.spend = 50;
  assert.deepEqual(await make().tick(), {sent: 2}, 'a jump over both thresholds is one notification');
  assert.equal(state.sent.at(-1)[1], 'budget:100:2026-12');
  state.budget.spend = 60;
  assert.deepEqual(await make().tick(), {sent: 0});
  // The budget is raised in LiteLLM in the same month: under 80% again, then over. Already told, so quiet.
  state.budget = {...state.budget, spend: 60, max: 200};
  assert.deepEqual(await alerts.tick(), {sent: 0});
  state.budget.spend = 199;
  assert.deepEqual(await alerts.tick(), {sent: 0});
  assert.equal(state.sent.length, 4);
});

test('with the real reading of LiteLLM: an outage tells nothing twice, and 100% is told when it is back', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-alerts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = at('2026-11-11T10:00:00Z'), spend = 39, down = false, asked = 0;
  const sent = [];
  const budget = createBudget({now: () => clock, env: {SECOND_MODEL: 'claude-opus', SECOND_MODEL_API_KEY: 'sk-second', SECOND_MODEL_NAME: 'Claude Opus 5.5', LITELLM_BASE_URL: 'http://litellm:4000/v1'},
    fetchImpl: async () => { asked += 1; if (down) throw new Error('connect ECONNREFUSED'); return {ok: true, json: async () => ({info: {spend, max_budget: 50, budget_reset_at: '2026-12-01T00:00:00Z'}})}; }});
  const make = () => createAlerts({storagePath: join(root, 'alerts.json'), now: () => clock, everyMs: 0, budget: () => budget.get(), admins: () => [{login: 'ada', role: 'admin'}],
    notify: async (user, notice) => { sent.push(notice.title); return 1; }});
  const minutes = async (count, alerts = make()) => { let total = 0; for (let i = 0; i < count; i += 1) { clock += 60_000; total += (await alerts.tick()).sent; } return total; };

  assert.equal(await minutes(10), 0);
  spend = 41;
  assert.equal(await minutes(10), 1, 'told within the few minutes the reading is kept');
  assert.deepEqual(sent, ['Claude Opus 5.5: 80% of the budget is spent']);
  // LiteLLM is away for two hours: the last reading is used for one, then there is none. A restart in between changes nothing.
  down = true;
  assert.equal(await minutes(60), 0);
  assert.equal(await minutes(60), 0);
  assert.equal(await budget.get(), null);
  // Back, and over the budget meanwhile.
  down = false; spend = 50.2;
  assert.equal(await minutes(3), 1);
  assert.equal(sent.at(-1), 'Claude Opus 5.5: the budget is used up');
  assert.equal(await minutes(120), 0);
  assert.ok(asked < 250 / 5 + 130, 'LiteLLM is asked every few minutes, and every minute only while it is away');
});

// The daily alert as the gate wires it: the limit and the use come from gate/limits.mjs.
test('with the real limits: the default cap, a cap of one\'s own, an admin without one, and a cap raised during the day', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-alerts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = at('2026-11-11T10:00:00Z');
  const users = {ada: {login: 'ada', role: 'admin'}, grace: {login: 'grace', role: 'admin', limits: {dailyTokens: 2000}}, bob: {login: 'bob', role: 'member'}, cy: {login: 'cy', role: 'member', limits: {dailyTokens: 100_000}}, constructor: {login: 'constructor', role: 'member'}};
  const used = {ada: 999_999, grace: 0, bob: 0, cy: 0, constructor: 0}, sent = [], logged = [];
  const limits = createLimits({getUser: (login) => (Object.hasOwn(users, login) ? users[login] : null), tokensToday: (login) => used[login] ?? 0, defaults: {capacity: 8, concurrent: 2, dailyTokens: 1000}});
  const make = () => createAlerts({storagePath: join(root, 'alerts.json'), now: () => clock, everyMs: 0, log: (line) => logged.push(line),
    people: () => Object.values(users).map((user) => { const daily = limits.view(user.login).daily; return {user, used: daily.used, limit: daily.limit}; }),
    notify: async (user, notice) => { sent.push([user.login, notice.title, notice.body.split('.')[0]]); return 1; }});
  const alerts = make();

  assert.deepEqual(await alerts.tick(), {sent: 0}, 'an admin is not held by the default cap, so nothing is told however much they used');
  Object.assign(used, {bob: 799, cy: 79_999, grace: 1599});
  assert.deepEqual(await alerts.tick(), {sent: 0});
  Object.assign(used, {bob: 800, cy: 80_000, grace: 1600});
  assert.deepEqual(await alerts.tick(), {sent: 3});
  assert.deepEqual(sent, [['grace', 'You used 80% of your tokens for today', '1,600 of 2,000 tokens'], ['bob', 'You used 80% of your tokens for today', '800 of 1,000 tokens'], ['cy', 'You used 80% of your tokens for today', '80,000 of 100,000 tokens']]);
  // At the limit the request is refused with its own message: no second notification.
  used.bob = 1000;
  assert.equal(limits.check('bob').allowed, false);
  assert.deepEqual(await alerts.tick(), {sent: 0});
  // An admin raises Bob's cap: the alert of today was told, and is not told again for the new cap.
  users.bob.limits = {dailyTokens: 5000};
  used.bob = 4500;
  assert.equal(limits.check('bob').allowed, true);
  assert.deepEqual(await make().tick(), {sent: 0});
  // A login that is also the name of something every object carries is counted like any other.
  used.constructor = 900;
  assert.deepEqual(await make().tick(), {sent: 1});
  assert.equal(sent.at(-1)[0], 'constructor');
  assert.deepEqual(await make().tick(), {sent: 0});
  assert.deepEqual(logged, []);
  // The next UTC day, one second after midnight: the use is new, and so is the alert.
  clock = at('2026-11-12T00:00:01Z');
  Object.assign(used, {bob: 0, cy: 0, grace: 0, constructor: 0});
  assert.deepEqual(await alerts.tick(), {sent: 0});
  used.bob = 4000;
  assert.deepEqual(await alerts.tick(), {sent: 1});
  assert.deepEqual(sent.at(-1), ['bob', 'You used 80% of your tokens for today', '4,000 of 5,000 tokens']);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'alerts.json'), 'utf8')).daily, {day: '2026-11-12', told: {bob: [80]}}, 'yesterday is not kept');
});

test('with the real reading of LiteLLM: a key refused as over its budget still tells 100%, once', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vertex-alerts-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = at('2026-11-11T10:00:00Z'), spend = 41, refused = false;
  const sent = [];
  const budget = createBudget({now: () => clock, env: {SECOND_MODEL: 'claude-opus', SECOND_MODEL_API_KEY: 'sk-second', SECOND_MODEL_NAME: 'Claude Opus 5.5', LITELLM_BASE_URL: 'http://litellm:4000/v1'},
    fetchImpl: async () => (refused
      ? {ok: false, status: 400, text: async () => '{"error":{"message":"Budget has been exceeded! Current cost: 50.4, Max budget: 50.0","type":"budget_exceeded"}}'}
      : {ok: true, json: async () => ({info: {spend, max_budget: 50, budget_reset_at: '2026-12-01T00:00:00Z'}})})});
  const alerts = createAlerts({storagePath: join(root, 'alerts.json'), now: () => clock, everyMs: 0, budget: () => budget.get(), admins: () => [{login: 'ada', role: 'admin'}],
    notify: async (user, notice) => { sent.push(notice); return 1; }});
  const minutes = async (count) => { let total = 0; for (let i = 0; i < count; i += 1) { clock += 60_000; total += (await alerts.tick()).sent; } return total; };

  assert.equal(await minutes(3), 1);
  assert.equal(sent[0].title, 'Claude Opus 5.5: 80% of the budget is spent');
  // The budget runs out between two readings, and from then on LiteLLM refuses the key, its own spend included.
  refused = true;
  assert.equal(await minutes(10), 1, 'told within the few minutes a reading is kept');
  assert.equal(sent[1].title, 'Claude Opus 5.5: the budget is used up');
  assert.match(sent[1].body, /^\$50\.00 of \$50\.00 spent\./);
  // Refused for the rest of the day: nothing more is told.
  assert.equal(await minutes(600), 0);
  assert.equal(sent.length, 2);
});
