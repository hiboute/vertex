/**
 * The budget of a mission run: a number of minutes of running time, a number
 * of tokens, or both. Everything here is arithmetic on plain values, so the
 * runner and the page count the same way.
 *
 * Time is the time steps spent running (waiting for a person does not count).
 * Tokens are what the model reported with each answer; an answer without a
 * report adds nothing, and the step is counted as "not reported" so the page
 * can say that only time was counted for it.
 */
export const WARN_AT = 0.8;
export const LIMITS = { minutes: 7 * 24 * 60, tokens: 2_000_000_000 };
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/**
 * A limit as a person or a form gives it: a number, or a string of plain
 * digits ("30"). Anything else (a list, "5e2", "0x10", "1.0") is not a number
 * here, so nothing is read as a limit that was not written as one.
 * @returns the number, or NaN.
 */
export function plainNumber(raw) {
  if (typeof raw === 'number') return raw;
  return typeof raw === 'string' && /^\s*\d{1,15}\s*$/.test(raw) ? Number(raw) : NaN;
}

/** The tokens of one model answer, as the adapter reported them. */
export function tokensOfUsage(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  // The provider's own total when there is one; otherwise the parts added up.
  return count(usage.totalTokens) || count(usage.inputTokens) + count(usage.outputTokens) + count(usage.cacheReadTokens) + count(usage.cacheWriteTokens);
}

/**
 * The tokens of a turn, from the events of its session.
 * @param events - session events after the step's baseline; `assistant/message`
 *   events carry `data.usage` when the model reported any.
 * @returns `{tokens, reported}`: `reported` is false when no answer carried a count.
 */
export function tokensOf(events = []) {
  let tokens = 0, reported = false;
  for (const event of events) {
    if (event?.type !== 'assistant/message' || !event.data?.usage) continue;
    tokens += tokensOfUsage(event.data.usage); reported = true;
  }
  return { tokens, reported };
}

/** Adds what one attempt of a step used to a running total `{ms, tokens, untracked}`. */
export function addUsage(usage, { ms = 0, tokens = 0, reported = false } = {}) {
  return { ms: count(usage?.ms) + count(ms), tokens: count(usage?.tokens) + count(tokens), untracked: count(usage?.untracked) + (reported ? 0 : 1) };
}

/**
 * Where a run stands against its budget.
 * @returns null without a budget, else `{level, fraction, percent, parts, untracked}`:
 *   `level` is `ok`, `warning` (80 percent of either limit) or `exhausted`
 *   (either limit reached); `parts` has one row per limit that is set.
 */
export function budgetState(budget, usage = {}) {
  const parts = [];
  if (count(budget?.minutes)) parts.push({ unit: 'minutes', used: Math.round(count(usage?.ms) / 6000) / 10, limit: budget.minutes, fraction: count(usage?.ms) / (budget.minutes * 60_000) });
  if (count(budget?.tokens)) parts.push({ unit: 'tokens', used: count(usage?.tokens), limit: budget.tokens, fraction: count(usage?.tokens) / budget.tokens });
  if (!parts.length) return null;
  const fraction = Math.max(...parts.map((part) => part.fraction));
  return { level: fraction >= 1 ? 'exhausted' : fraction >= WARN_AT ? 'warning' : 'ok', fraction, percent: Math.floor(fraction * 100), parts, untracked: count(usage?.untracked) };
}

/** "25 of 30 minutes, 12,000 of 50,000 tokens". */
export function describeUse(state) {
  return (state?.parts ?? []).map((part) => `${part.used.toLocaleString('en-US')} of ${part.limit.toLocaleString('en-US')} ${part.unit}`).join(', ');
}

/**
 * A budget with more added to it. Only a limit that exists grows: a run that
 * had no token limit does not get one from "add budget".
 * @returns the new budget, or null when nothing was added.
 */
export function addBudget(budget, add = {}) {
  const next = { ...budget }; let grew = false;
  for (const unit of ['minutes', 'tokens']) {
    const more = plainNumber(add?.[unit]);
    if (!count(budget?.[unit]) || !Number.isInteger(more) || more <= 0) continue;
    next[unit] = Math.min(LIMITS[unit], budget[unit] + more); grew = grew || next[unit] > budget[unit];
  }
  return grew ? next : null;
}
