/**
 * Limits per person, set by an admin in Settings, User access.
 *
 * Two limits, both on what the gate really measures (the model requests that
 * pass its scheduler, gate/compute.mjs):
 *
 *   - answers at once: how many model requests of the person run at the same
 *     time. A chat that is answering uses one, its sub-agents use more. Over
 *     the limit nothing fails: the next request waits its turn.
 *   - tokens per day: the tokens read and written by the person's requests
 *     since midnight UTC (gate/usage.mjs). At the limit a new request is
 *     refused with a message that says why.
 *
 * Empty means the default of the deployment (COMPUTE_MAX_PER_USER and
 * PERSON_DAILY_TOKENS). Admins are not held by the default daily cap, so a
 * default can never lock the people who can change it; a cap an admin sets on
 * an admin's own row does apply. User access itself needs no model, so it
 * stays reachable to raise a cap.
 */
export const MAX_DAILY_TOKENS = 100_000_000_000;
export const MIN_DAILY_TOKENS = 1000;

const fail = (message) => Object.assign(new Error(message), { status: 400 });

/** One field of the form: empty (null, '') is "the default", otherwise a whole number in range. */
function whole(value, name, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'string' && /^\d{1,15}$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw fail(`${name} is a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}, or empty for the default.`);
  return n;
}

/**
 * What an admin sent, checked. `capacity` is the number of model requests the
 * harness runs at once: nobody can be given more than that.
 */
export function parseLimits(input, { capacity }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Send the limits as an object.');
  return {
    concurrent: whole(input.concurrent, 'Answers at once', 1, capacity),
    dailyTokens: whole(input.dailyTokens, 'Tokens per day', MIN_DAILY_TOKENS, MAX_DAILY_TOKENS),
  };
}

const stored = (value, min, max) => (Number.isSafeInteger(value) && value >= min && value <= max ? value : null);

/**
 * The limits that apply to one person.
 * @param person - `{role, limits}` from the people store, or null (not a person: the harness itself).
 * @param defaults - `{concurrent, dailyTokens, capacity}`; `dailyTokens` 0 means no default cap.
 * @returns `{concurrent, concurrentOwn, dailyTokens, dailyOwn, exempt}`; `dailyTokens` null means no cap.
 */
export function effective(person, defaults) {
  // A stored value is read again against today's capacity: it may have been
  // set when the harness ran more requests at once.
  const own = stored(person?.limits?.concurrent, 1, Number.MAX_SAFE_INTEGER);
  const ownDaily = stored(person?.limits?.dailyTokens, 1, MAX_DAILY_TOKENS);
  const admin = person?.role === 'admin';
  const fallback = defaults.dailyTokens > 0 && !admin ? defaults.dailyTokens : null;
  return {
    concurrent: Math.max(1, Math.min(own ?? defaults.concurrent, defaults.capacity)),
    concurrentOwn: own !== null,
    dailyTokens: ownDaily ?? fallback,
    dailyOwn: ownDaily !== null,
    exempt: ownDaily === null && admin && defaults.dailyTokens > 0,
  };
}

/** May this person start one more model request, given the tokens counted today? */
export function decide(limits, tokensToday) {
  if (limits.dailyTokens === null || tokensToday < limits.dailyTokens) return { allowed: true };
  return {
    allowed: false,
    message: `You reached your limit of ${limits.dailyTokens.toLocaleString('en-US')} tokens for today on this harness (${Math.round(tokensToday).toLocaleString('en-US')} counted). It starts again at midnight UTC. An admin can raise it in Settings, User access.`,
  };
}

/**
 * @param getUser - `(login) => {role, limits} | null`.
 * @param tokensToday - `(login) => number`, tokens read and written today.
 */
export function createLimits({ getUser, tokensToday, defaults }) {
  const of = (login) => effective(typeof login === 'string' ? getUser(login) : null, defaults);
  return {
    defaults,
    /** How many model requests of this person run at once (the scheduler asks for each request). */
    concurrent: (login) => (typeof login === 'string' && getUser(login) ? of(login).concurrent : null),
    /** Asked before a model request joins the queue. Someone who is not on the list has no limit of their own. */
    check(login) {
      if (typeof login !== 'string' || !getUser(login)) return { allowed: true };
      return decide(of(login), tokensToday(login));
    },
    /** What User access shows for one person: each limit, where it comes from, and the use against it. */
    view(login, running = 0) {
      const limits = of(login);
      return {
        own: { concurrent: limits.concurrentOwn ? getUser(login).limits.concurrent : null, dailyTokens: limits.dailyOwn ? limits.dailyTokens : null },
        concurrent: { limit: limits.concurrent, own: limits.concurrentOwn, running },
        daily: { limit: limits.dailyTokens, own: limits.dailyOwn, exempt: limits.exempt, used: tokensToday(login) },
      };
    },
  };
}
