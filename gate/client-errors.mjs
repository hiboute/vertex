// Errors seen in a browser, on their way to the admin error log (gate/status.mjs).
//
// A page of the harness (the app, and the gate's own pages) posts what
// window.onerror and unhandledrejection saw to /__harness/api/client-error.
// This module is what stands between that request and the log: a limit per
// person, a bound on every field, and nothing kept that is not text. The log
// itself cuts tokens and keys out (`scrub`, which uses the shared `redact`).

export const MAX_BODY_BYTES = 4096
export const PER_MINUTE = 20
export const MAX_MESSAGE = 500, MAX_DETAIL = 300, MAX_PATH = 200
// How many people the limiter remembers at once: more than the harness has.
export const MAX_PEOPLE = 500

const text = (value, max) => (typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max) : '')

/**
 * What a page sent, checked. Unknown fields are dropped.
 * @param raw - the request body, as text.
 * @returns `{message, detail}` for `report`, where detail is "path · where".
 * @throws an Error with `status` 400 when it is not a report.
 */
export function parseReport(raw) {
  let body
  try { body = JSON.parse(raw) } catch { throw Object.assign(new Error('send JSON'), { status: 400 }) }
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.message !== 'string') throw Object.assign(new Error('message is required'), { status: 400 })
  const message = text(body.message, MAX_MESSAGE)
  if (!message) throw Object.assign(new Error('message is required'), { status: 400 })
  // A path of this site only, without its query: a query can carry a token.
  const where = text(body.path, MAX_PATH * 4).split(/[?#]/)[0].slice(0, MAX_PATH)
  const path = where.startsWith('/') && !where.startsWith('//') ? where : ''
  return { message, detail: [path, text(body.detail, MAX_DETAIL)].filter(Boolean).join(' · ') }
}

/**
 * @param report - `(source, message, {who, detail})`, the error log's own.
 * @returns `allow(login)` (false once the person is over the limit of the
 * minute) and `record(login, raw)` (checks, then writes one error).
 */
export function createClientErrors({ report, now = Date.now, perMinute = PER_MINUTE, windowMs = 60_000, maxPeople = MAX_PEOPLE }) {
  const seen = new Map() // login -> { at, n }
  function allow(login) {
    const at = now()
    let entry = seen.get(login)
    if (!entry || at - entry.at >= windowMs) {
      // A new minute for this person. The map keeps the people of the last minute only.
      seen.delete(login)
      if (seen.size >= maxPeople) for (const [who, other] of seen) if (at - other.at >= windowMs) seen.delete(who)
      if (seen.size >= maxPeople) seen.delete(seen.keys().next().value)
      entry = { at, n: 0 }
      seen.set(login, entry)
    }
    entry.n += 1
    return entry.n <= perMinute
  }
  function record(login, raw) {
    const { message, detail } = parseReport(raw)
    return report('page', message, { who: login, detail }) ? { recorded: true } : { recorded: false }
  }
  return { allow, record, remembered: () => seen.size }
}

/**
 * The part of a page that reports. It is put inside the script of the app
 * (account.js) and of the gate's own pages. A few reports per page load, the
 * same message once, and nothing for the two messages that say nothing.
 */
export const REPORTER_JS = `(() => {
  if (window.__harnessErrors) return; window.__harnessErrors = true;
  let sent = 0; const told = new Set();
  const quiet = /^Script error\\.?$|ResizeObserver loop/;
  const tell = (message, detail) => {
    message = String(message || '').slice(0, ${MAX_MESSAGE});
    if (!message || quiet.test(message) || told.has(message) || sent >= 5) return;
    sent += 1; told.add(message);
    try {
      fetch('/__harness/api/client-error', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-harness': '1' },
        body: JSON.stringify({ message, detail: String(detail || '').slice(0, ${MAX_DETAIL}), path: location.pathname.slice(0, ${MAX_PATH}) }) }).catch(() => {});
    } catch { /* no fetch: nothing to report with */ }
  };
  window.addEventListener('error', (e) => { if (e.message) tell(e.message, (e.filename || '').split('?')[0].split('/').slice(-2).join('/') + ':' + (e.lineno || 0)); });
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; tell(r && (r.message || String(r)), r && r.stack ? String(r.stack).split('\\n')[1] : ''); });
})();
`
