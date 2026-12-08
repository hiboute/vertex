/**
 * Budget alerts: a notification before a cap is hit, not after.
 *
 *   - The second model's month (gate/budget.mjs, counted by LiteLLM): the
 *     admins are told when 80% of its budget is spent, and again at 100%.
 *   - A person's own tokens for today (gate/limits.mjs): they are told when
 *     they pass 80% of their daily limit.
 *
 * Each threshold is told once per period (the budget's month, the UTC day).
 * What was told is kept in a file and written before anything is sent, so a
 * restart tells nothing twice. A person can turn these off: they are the
 * event kind `budget` in gate/notify.mjs.
 */
import { createStore } from '../lib/store.js';

export const BUDGET_STEPS = [80, 100], DAILY_STEPS = [80];

/**
 * The thresholds passed now that were not told yet.
 * @param used - what is used of `cap`, in the same unit.
 * @param told - the thresholds already told this period.
 * @returns `{tell, told}`: the highest new threshold (or null), and the new list.
 *   A jump over both tells the highest only: one notification, not two.
 */
export function crossed(used, cap, told, steps) {
  if (!(cap > 0) || !(used >= 0)) return {tell: null, told};
  const fresh = steps.filter((step) => used * 100 >= cap * step && !told.includes(step));
  return fresh.length ? {tell: Math.max(...fresh), told: [...told, ...fresh].sort((a, b) => a - b)} : {tell: null, told};
}

/** The period a budget reading belongs to: until its next reset when LiteLLM gives one, the UTC month otherwise. */
export const budgetPeriod = (budget, ms) => budget.resetAt || new Date(ms).toISOString().slice(0, 7);

const usd = (value) => `$${Number(value).toFixed(2)}`;
const whole = (value) => Math.round(value).toLocaleString('en-US');

/** What the admins read when the second model's budget passes a threshold. */
export function budgetNotice(budget, step, period) {
  const name = budget.name || 'The second model', spent = `${usd(budget.spend)} of ${usd(budget.max)} spent`;
  const again = budget.resetAt ? ` It starts again on ${budget.resetAt.slice(0, 10)}.` : '';
  return step >= 100
    ? {kind: 'budget', title: `${name}: the budget is used up`, body: `${spent}. It will not answer until the budget starts again or is raised in LiteLLM.${again}`.slice(0, 300), tag: `budget:100:${period}`}
    : {kind: 'budget', title: `${name}: ${step}% of the budget is spent`, body: `${spent}. At 100% it stops answering for everyone.${again}`.slice(0, 300), tag: `budget:${step}:${period}`};
}

/** What a person reads when they pass a threshold of their own daily limit. */
export function dailyNotice(used, limit, step, day) {
  return {kind: 'budget', title: `You used ${step}% of your tokens for today`, body: `${whole(used)} of ${whole(limit)} tokens. At the limit new requests are refused until midnight UTC. An admin can raise it in Settings, User access.`, tag: `limit:${step}:${day}`};
}

/**
 * @param storagePath - the JSON file with what was told this period.
 * @param budget - `async () => {name, spend, max, resetAt} | null` (gate/budget.mjs).
 * @param admins - `() => [user]`: who hears about the second model's budget.
 * @param people - `() => [{user, used, limit}]`: each person's tokens today and daily limit (null: no limit).
 * @param notify - `async (user, notice)`: sends, after the person's own choices (gate/push.mjs).
 * @returns `{tick, start, dispose}`.
 */
export function createAlerts({storagePath, budget = async () => null, admins = () => [], people = () => [], notify = async () => 0, now = () => Date.now(), everyMs = 60_000, log = () => {}}) {
  if (!storagePath) throw new Error('Alerts storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, budget: {period: null, told: []}, daily: {day: null, told: {}}}));
  let timer = null, busy = false;

  async function tellAll(users, notice) {
    let sent = 0;
    for (const user of users) try { sent += await notify(user, notice); } catch (error) { log(`alerts: @${user.login}: ${error.message}`); }
    return sent;
  }

  // Both checks read first and write only when there is something new to
  // tell, so a quiet minute does not rewrite the file. One tick runs at a
  // time, so nothing else writes between the reading and the writing.

  /** The second model's month: one reading, at most one notification to each admin. */
  async function checkBudget() {
    const reading = await budget();
    if (!reading || !(reading.max > 0)) return 0;
    const period = budgetPeriod(reading, now()), kept = (await store.read()).budget;
    const next = crossed(reading.spend, reading.max, kept?.period === period ? kept.told ?? [] : [], BUDGET_STEPS);
    if (!next.tell) return 0;
    await store.change((data) => { data.budget = {period, told: next.told}; });
    return tellAll(admins(), budgetNotice(reading, next.tell, period));
  }

  /** Each person against their own daily limit; the day is the UTC day the tokens are counted by. */
  async function checkDaily() {
    const day = new Date(now()).toISOString().slice(0, 10), kept = (await store.read()).daily;
    const told = kept?.day === day ? {...kept.told} : {}, due = [];
    for (const {user, used, limit} of people()) {
      // `Object.hasOwn`: a login like "constructor" must not read what every object carries.
      const next = crossed(used, limit, Object.hasOwn(told, user.login) ? told[user.login] : [], DAILY_STEPS);
      if (!next.tell) continue;
      told[user.login] = next.told;
      due.push({user, notice: dailyNotice(used, limit, next.tell, day)});
    }
    if (!due.length) return 0;
    await store.change((data) => { data.daily = {day, told}; });
    let sent = 0;
    for (const {user, notice} of due) sent += await tellAll([user], notice);
    return sent;
  }

  async function tick() {
    if (busy) return {skipped: 'busy'};
    busy = true;
    try {
      let sent = 0;
      // One failing check must not keep the other from running.
      for (const check of [checkBudget, checkDaily]) try { sent += await check(); } catch (error) { log(`alerts: ${error.message}`); }
      return {sent};
    } finally { busy = false; }
  }

  function start() { if (!timer && everyMs > 0) { timer = setInterval(() => tick().catch((error) => log(`alerts: ${error.message}`)), everyMs); timer.unref?.(); } }
  return {tick, start, dispose() { clearInterval(timer); timer = null; }};
}
