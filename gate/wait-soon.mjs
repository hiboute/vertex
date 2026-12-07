/**
 * A wait for Go with a limit is told once more, shortly before the limit: what will happen then (the
 * step starts by itself, or the run ends) and that the person can still answer.
 *
 * "Shortly" is 10 minutes before the limit, or a fifth of the wait when the wait is shorter than 50
 * minutes. A wait shorter than 5 minutes has no early notice. The length of a wait is read from the
 * feed: its limit (`waitUntil`) and the time it was asked, which is the end of its id (`step@asked`,
 * workbench/index.js `waitOf`). A wait whose id does not say when it was asked has no early notice.
 *
 * A step can say how early its notice comes, in whole minutes (`waitEarlyMinutes`, set with its limit in the
 * mission editor; the feed gives it as `waitEarly`). It is kept within the same bounds: a wait shorter than 5
 * minutes has no early notice, and a notice asked as early as the wait is long, or earlier, comes as the usual rule says.
 *
 * A wait that was given an hour more (missions/wait.js `moreWait`; the feed says when: `waitMoreAt`) is told again
 * before its new limit, also when it was told before the old one. Its length then counts from that moment, so the
 * notice never comes at once after the person asked for the hour.
 *
 * The notice goes the way a wait is told (gate/push.mjs `changes`): the same kind and the same tag as
 * "A mission waits for you", with the id of the wait. It takes the place of that entry in the inbox,
 * unread again, and of its notification, and offers Go and Stop as they do.
 */
export const SOON_TITLE = 'A mission wait ends soon';
export const SOON_MS = 10 * 60_000, SOON_SHARE = 5, SOON_MIN_WAIT_MS = 5 * 60_000;

/**
 * How long before its limit a wait of this length is told, in ms; null for a wait too short to be told early.
 * @param waitMs - how long the wait is, from when it was asked to its limit, in ms.
 * @param askedMinutes - how early the step asks to be told, in whole minutes; anything else, or as long as the wait or longer: the usual rule.
 */
export function earlyMs(waitMs, askedMinutes) {
  if (!(waitMs >= SOON_MIN_WAIT_MS)) return null;
  if (Number.isInteger(askedMinutes) && askedMinutes >= 1 && askedMinutes * 60_000 < waitMs) return askedMinutes * 60_000;
  return waitMs < SOON_MS * SOON_SHARE ? waitMs / SOON_SHARE : SOON_MS;
}

/** When a wait was asked, from its id (`step@2026-11-11T09:00:00.000Z`), in ms; NaN when the id does not say. */
export function askedAtOf(waitId) {
  const text = String(waitId ?? ''), cut = text.lastIndexOf('@');
  // Only a whole date as the missions write it: `Date.parse` alone reads "1" as a year.
  return cut >= 0 && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(text.slice(cut + 1)) ? Date.parse(text.slice(cut + 1)) : NaN;
}

/**
 * The moment the early notice of a waiting run of the feed is due, in ms, or null when it has none (it
 * does not wait for Go, has no limit, is too short, or does not say when it was asked).
 */
export function soonAt(run) {
  if (run?.status !== 'waiting' || !run.waitId) return null;
  const until = Date.parse(run.waitUntil ?? ''), asked = askedAtOf(run.waitId), more = Date.parse(typeof run.waitMoreAt === 'string' ? run.waitMoreAt : '');
  // An hour more: the wait is counted from the moment it was asked (never from before the wait itself).
  const from = Number.isFinite(more) && Number.isFinite(asked) && more > asked ? more : asked;
  const early = Number.isFinite(until) && Number.isFinite(from) ? earlyMs(until - from, run.waitEarly) : null;
  return early === null ? null : until - early;
}

/** Is the early notice of this run due now: its moment has come, and the limit has not passed. */
export function soonDue(run, nowMs) {
  const at = soonAt(run);
  return at !== null && nowMs >= at && nowMs < Date.parse(run.waitUntil);
}

const cut = (value, max) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };

/** "About 10 minutes", "About 1 minute", "Less than a minute"; from an hour on "About 2 hours", "About 1 hour 30 min". */
export function leftWords(ms) {
  const minutes = Math.round(ms / 60_000), hours = Math.floor(minutes / 60);
  if (hours >= 1) return `About ${hours} ${hours === 1 ? 'hour' : 'hours'}${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  return ms < 45_000 ? 'Less than a minute' : `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** The early notice of a waiting run of the feed, as gate/push.mjs tells it. */
export function soonNotice(run, nowMs) {
  const left = Date.parse(run.waitUntil) - nowMs, step = run.waitTitle ? ` before the step "${cut(run.waitTitle, 80)}"` : '';
  const end = ` ${leftWords(left)} left to answer${step}. Then ${run.waitDefault === 'go' ? 'the step starts by itself (Go by default)' : 'the run ends, as nobody said Go'}. You can still say Go or Stop.`;
  return {kind: 'mission_waiting', title: SOON_TITLE, body: `${cut(run.name, Math.max(40, 260 - end.length))}:${end}`, tag: `run:${run.id}`, panel: 'missions', waitId: String(run.waitId).slice(0, 160)};
}
