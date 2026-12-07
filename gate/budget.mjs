// What the cloud second model has cost this month, and what is left of its
// budget, for the Status page and the Usage view.
//
// The money is counted by LiteLLM, not by the harness: the second model's key
// (SECOND_MODEL_API_KEY) has its own monthly budget there. The gate asks
// LiteLLM about that key, with the key itself, at most every few minutes.
//
// The key never leaves this module: what comes out is three numbers and a
// date. With no second model set there is nothing to show (null). When
// LiteLLM does not answer, the last answer is shown for up to an hour, then
// nothing: a missing tile, never an error on the page.
//
// One failure is read, not waited out: LiteLLM may refuse every call of a key
// that is over its budget, `/key/info` included, so the reading would fail
// exactly when the budget is used up and the alert at 100% (gate/alerts.mjs)
// would never be sent. When the answer says so itself (HTTP 400, 401 or 429
// with words about an exceeded budget) and the last reading was at 80% or
// more of the same period, the budget is shown as used up. Any other failure
// stays an outage: nothing is guessed from it.

/** Does a refused answer say that a budget is used up? LiteLLM: "Budget has been exceeded! Current cost: …", type `budget_exceeded`, "ExceededBudget: … over budget". */
export const saysOverBudget = (status, text) => [400, 401, 429].includes(status) && /budget[\s_-]*(has been |is |was )?exceeded|exceeded?[\s\w]{0,24}budget|over[\s_-]*budget/i.test(String(text ?? ''))

const money = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 10000) / 10000 : null)

/** LiteLLM's root from the model route: `http://host:4000/v1` is `http://host:4000`. */
export function litellmRoot(base) {
  try {
    const url = new URL(String(base ?? ''))
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '')}`
  } catch { return null }
}

/**
 * The numbers of LiteLLM's `/key/info` answer, or null when it has no spend.
 * @returns {{spend, max, left, resetAt}|null} dollars; `max` and `left` are
 *   null for a key without a budget, `resetAt` is an ISO date or null.
 */
export function readKeyInfo(answer) {
  const info = answer?.info
  const spend = money(info?.spend)
  if (spend === null) return null
  const max = money(info.max_budget)
  const reset = Date.parse(info.budget_reset_at ?? '')
  return {
    spend,
    max,
    left: max === null ? null : Math.max(0, Math.round((max - spend) * 10000) / 10000),
    resetAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
  }
}

export function createBudget({ env = process.env, fetchImpl = fetch, now = Date.now, cacheMs = 5 * 60_000, retryMs = 60_000, staleMs = 60 * 60_000, log = () => {} } = {}) {
  const key = env.SECOND_MODEL && env.SECOND_MODEL_API_KEY ? env.SECOND_MODEL_API_KEY : ''
  const root = key ? litellmRoot(env.LITELLM_BASE_URL) : null
  const name = String(env.SECOND_MODEL_NAME || env.SECOND_MODEL || '').trim().slice(0, 80)
  let good = null, goodAt = 0, askedAt = -Infinity, failed = false, pending = null, usedUp = false

  async function ask() {
    try {
      const r = await fetchImpl(`${root}/key/info`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4000) })
      if (!r.ok) {
        // Refused because the budget is used up, after a reading near the end of the same period: see the top of this file.
        const near = good && good.max > 0 && good.spend * 100 >= good.max * 80 && !(Date.parse(good.resetAt ?? '') <= now())
        if (near && saysOverBudget(r.status, await r.text?.().catch(() => ''))) {
          if (!usedUp) log('budget: LiteLLM refuses the key of the second model as over its budget, shown as used up')
          usedUp = true
          good = { ...good, spend: Math.max(good.spend, good.max), left: 0 }
          goodAt = now()
          failed = false
          return
        }
        throw new Error(`LiteLLM answered ${r.status}`)
      }
      const read = readKeyInfo(await r.json())
      if (!read) throw new Error('LiteLLM gave no spend for the key')
      good = { name, ...read }
      usedUp = false
      goodAt = now()
      failed = false
    } catch (e) {
      // Said once per outage, and never with the key in it.
      if (!failed) log(`budget: second model spend not read: ${String(e?.message ?? e).replaceAll(key, '…').replace(/\s+/g, ' ').slice(0, 200)}`)
      failed = true
    }
  }

  return {
    configured: Boolean(root),
    /** `{name, spend, max, left, resetAt, at}` or null. Never throws. */
    async get() {
      if (!root) return null
      const wait = failed ? retryMs : cacheMs
      if (now() - askedAt >= wait) {
        askedAt = now()
        pending ??= ask().finally(() => { pending = null })
      }
      if (pending) await pending
      if (!good || now() - goodAt > staleMs) return null
      return { ...good, at: new Date(goodAt).toISOString() }
    },
  }
}

/**
 * The tile's words, shared by the Status page and the Usage view. It runs in
 * the page (its source is put there), so it uses nothing from outside itself.
 * @returns {{value, note, low}} `low` when under a tenth of the budget is left.
 */
export function budgetWords(b, nowMs) {
  const usd = (v) => '$' + Number(v).toFixed(2)
  if (b.max == null) return { value: usd(b.spend) + ' spent', note: 'No budget is set on its key', low: false }
  const ms = b.resetAt ? Date.parse(b.resetAt) - nowMs : NaN
  const days = Math.ceil(ms / 86400000)
  const reset = !(ms > 0) ? '' : days <= 1 ? ' · starts again within a day' : ' · starts again in ' + days + ' days'
  return { value: usd(b.left) + ' left', note: usd(b.spend) + ' of ' + usd(b.max) + ' spent' + reset, low: b.max > 0 && b.left / b.max < 0.1 }
}
