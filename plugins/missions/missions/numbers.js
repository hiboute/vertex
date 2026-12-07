/**
 * Numbers per mission over the last 30 days: how many runs, the share that
 * ended verified, the median running time, and the tokens.
 *
 * Only what runs already record is counted:
 * - a run is in the window when it was created in the last 30 days;
 * - the share is over the runs that ended verified, failed or without passing
 *   evidence. A cancelled run and a run still going are not in it (the same
 *   rule as the rate of a workflow). A run verified after its end (its pull
 *   request was merged later) counts as verified;
 * - the time of a run is the time its steps spent running (`step.usage.ms`),
 *   so waiting for a person, for the night or for budget is not in it. The
 *   median is over the ended runs that have a time;
 * - tokens are what the model reported (`step.usage.tokens`). When no step of
 *   any run reported tokens, the number is not known: null, shown as a dash,
 *   never a zero. Attempts without a report are counted beside the number.
 *
 * Each row also carries a small trend: the runs started on each day the 30 days reach into
 * (`trendOf`), with a sentence that says the same to a screen reader. A day is a calendar day in
 * the time zone of the person who reads: the page sends its IANA zone with the reading, and a
 * zone that is missing or unknown is read as UTC (`zoneOf`). The CSV is the same for everyone.
 *
 * Each row also sets this week against last week (`weekOf`): the runs started, those that ended
 * verified, and the time their steps spent running. A week is a calendar week, Monday to Sunday,
 * in the zone of the person who reads, so "this week" is that person's week so far.
 *
 * Each row also has the trend of the last 8 weeks (`weeksOf`): for each week, the runs started, the
 * share of them that ended verified and the median time their steps spent running. The weeks are
 * those of `weekOf` (Monday to Sunday in the zone of the person who reads), the last one being this
 * week so far. It reaches further back than the 30 days of the row.
 *
 * The table is computed once and kept until a run or a mission changes (see
 * `numbersKey`), so a page that asks every few seconds costs one cheap pass. One table is kept
 * per zone, for a few zones at most (`MAX_ZONES`).
 */
import { verifiedAt } from './chain.js';

export const DAYS = 30;
const DAY_MS = 86_400_000, HOUR_MS = 3_600_000;
const ENDED = ['verified', 'unverified', 'failed'];
// How many zones have their table kept at once: people of one harness read from a few places at most.
export const MAX_ZONES = 8;
const positive = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

/** The middle value of a list of numbers (the mean of the two middle ones), or null for none. */
export function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** "40 s", "3.5 min", "2 h 5 min". */
export function shortTime(ms) {
  if (!Number.isFinite(ms)) return null;
  // The unit is chosen on the rounded value, so 59.6 seconds reads "1 min" and never "60 s".
  if (Math.round(ms / 1000) < 60) return `${Math.round(ms / 1000)} s`;
  if (Math.round(ms / 6000) < 600) return `${(Math.round(ms / 6000) / 10).toLocaleString('en-US')} min`;
  const minutes = Math.round(ms / 60_000);
  return `${Math.floor(minutes / 60).toLocaleString('en-US')} h ${minutes % 60} min`;
}

/** What one run recorded: `{ms, tokens, untracked}`, each null when no step recorded it. */
export function runUsage(run) {
  let ms = null, tokens = null, untracked = 0;
  for (const step of run.steps ?? []) {
    const usage = step.usage; if (!usage) continue;
    ms = (ms ?? 0) + positive(usage.ms);
    untracked += positive(usage.untracked);
    // A count is known when tokens were reported at least once, or every attempt reported (even zero).
    if (positive(usage.tokens) || !positive(usage.untracked)) tokens = (tokens ?? 0) + positive(usage.tokens);
  }
  return { ms, tokens, untracked };
}

const count = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * The IANA name of a time zone as this runtime writes it, or `UTC` when the value is missing, is not
 * a name, or names a zone the runtime does not know.
 */
export function zoneOf(value) {
  if (typeof value !== 'string' || !/^[A-Za-z][\w+\-/]{0,63}$/.test(value)) return 'UTC';
  try { return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

// The number of the calendar day a time falls on in a zone (days since 1970, as the zone's own calendar counts them).
const dayReaders = new Map();
function dayReader(timeZone) {
  if (timeZone === 'UTC') return (ms) => Math.floor(ms / DAY_MS);
  if (!dayReaders.has(timeZone)) {
    if (dayReaders.size >= MAX_ZONES) dayReaders.delete(dayReaders.keys().next().value);
    const format = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    dayReaders.set(timeZone, (ms) => {
      const part = {}; for (const { type, value } of format.formatToParts(ms)) part[type] = Number(value);
      return Math.floor(Date.UTC(part.year, part.month - 1, part.day) / DAY_MS);
    });
  }
  return dayReaders.get(timeZone);
}
/** The number of the calendar day of a time in a zone: two times on the same day there give the same number. */
export function dayOf(ms, timeZone = 'UTC') { return dayReader(zoneOf(timeZone))(ms); }

/**
 * The trend of one mission: how many runs started on each day of the window, the oldest day first.
 * Bounded: one whole number per day, `days + 1` of them, whatever the number of runs. The window is
 * `days` times 24 hours back from now, so it reaches into one calendar day more than `days`: today
 * so far, the days between, and the end of the day `days` ago. That day has its own bar, or its runs
 * would be added to the day after it (a mission that runs every evening would show two on one day).
 * A day is a calendar day of `timeZone` (UTC when unknown), and "today" and "N days ago" are that
 * person's days. Where the clocks went forward inside the window, its first hour can fall one day
 * further back: those runs are counted with the oldest day, so the bars stay `days + 1`.
 * @param starts - the times (ms) the runs in the window were created.
 * @param timeZone - the IANA zone of the person who reads.
 * @returns `{counts, max, text}`; `text` says the same in words, for a screen reader.
 */
export function trendOf(starts, nowMs, days = DAYS, timeZone = 'UTC') {
  // A day is a calendar day, so that a bar does not move from one day to the next as the hours pass.
  const day = dayReader(zoneOf(timeZone)), today = day(nowMs), counts = new Array(days + 1).fill(0);
  for (const at of starts) if (Number.isFinite(at)) counts[Math.min(days, Math.max(0, days - (today - day(at))))]++;
  const total = counts.reduce((sum, n) => sum + n, 0), max = Math.max(0, ...counts), last = counts.findLastIndex((n) => n > 0);
  if (!total) return { counts, max, text: `No run in the last ${days} days.` };
  const ago = days - last, busy = counts.filter((n) => n > 0).length;
  return { counts, max, text: `${count(total, 'run', 'runs')} in the last ${days} days, on ${count(busy, 'day', 'days')}. The most in one day: ${max}. The last one started ${ago === 0 ? 'today' : `${count(ago, 'day', 'days')} ago`}.` };
}

// The Monday of the week a day is in. Day 0 (1 January 1970) was a Thursday: three days after a Monday.
const mondayOf = (day) => day - ((((day + 3) % 7) + 7) % 7);

/**
 * This week against last week for the runs of one mission: how many started, how many of those
 * ended verified, and the time their steps spent running. A week is Monday to Sunday on the
 * calendar of `timeZone` (UTC when unknown): this week is the days since Monday, today included,
 * and last week the seven days before it.
 * @param runs - the runs of one mission (those of the last 14 days at least).
 * @returns `{now, before, change, text}`; `now` and `before` are `{runs, verified, ms, timeText}`
 *   (`ms` is null when no step of those runs recorded a time), `change` is the runs of this week
 *   minus those of last week, and `text` says it all in one sentence.
 */
export function weekOf(runs, nowMs, timeZone = 'UTC') {
  const day = dayReader(zoneOf(timeZone)), today = day(nowMs);
  const monday = mondayOf(today);
  const now = { runs: 0, verified: 0, ms: null }, before = { runs: 0, verified: 0, ms: null };
  for (const run of runs) {
    const at = Date.parse(run.createdAt ?? ''); if (!Number.isFinite(at)) continue;
    const on = day(at), week = on >= monday && on <= today ? now : on >= monday - 7 && on < monday ? before : null;
    if (!week) continue;
    week.runs++;
    if (ENDED.includes(run.status) && Number.isFinite(verifiedAt(run))) week.verified++;
    const used = runUsage(run).ms; if (used !== null) week.ms = (week.ms ?? 0) + used;
  }
  for (const week of [now, before]) week.timeText = shortTime(week.ms ?? NaN);
  const say = (week) => (week.runs ? `${count(week.runs, 'run', 'runs')}, ${week.verified} verified${week.timeText ? `, ${week.timeText} running` : ''}` : 'no run');
  return { now, before, change: now.runs - before.runs, text: `This week: ${say(now)}. Last week: ${say(before)}.` };
}

export const WEEKS = 8;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The trend of one mission over the last weeks, the oldest first and this week (so far) last. The
 * weeks are those of `weekOf`: Monday to Sunday on the calendar of `timeZone` (UTC when unknown).
 * For each week: the runs started in it, how many of them ended (verified, failed or without passing
 * evidence) and ended verified, that share in percent, and the median time the steps of the ended
 * runs spent running (the rules of the 30 days of the row). A share or a time nothing says is null.
 * @param runs - the runs of one mission, of any age.
 * @returns `{weeks: [{from, label, runs, ended, verified, rate, medianMs, medianText}], total, max, text}`;
 *   `from` is the date of the Monday (`2026-11-09`), `label` the same for a person (`9 Nov`), `max`
 *   the most runs in one week, and `text` says it all in words.
 */
export function weeksOf(runs, nowMs, timeZone = 'UTC', weeks = WEEKS) {
  const day = dayReader(zoneOf(timeZone)), today = day(nowMs), first = mondayOf(today) - 7 * (weeks - 1);
  const list = Array.from({ length: weeks }, (_, i) => { const on = new Date((first + 7 * i) * DAY_MS); return { from: on.toISOString().slice(0, 10), label: `${on.getUTCDate()} ${MONTHS[on.getUTCMonth()]}`, runs: 0, ended: 0, verified: 0, times: [] }; });
  for (const run of runs) {
    const at = Date.parse(run.createdAt ?? ''); if (!Number.isFinite(at)) continue;
    const on = day(at); if (on < first || on > today) continue;
    const week = list[Math.floor((on - first) / 7)];
    week.runs++;
    if (!ENDED.includes(run.status)) continue;
    week.ended++;
    if (Number.isFinite(verifiedAt(run))) week.verified++;
    const used = runUsage(run).ms; if (used !== null) week.times.push(used);
  }
  for (const week of list) { week.rate = week.ended ? Math.round((100 * week.verified) / week.ended) : null; week.medianMs = median(week.times); week.medianText = shortTime(week.medianMs ?? NaN); delete week.times; }
  const total = list.reduce((sum, week) => sum + week.runs, 0), max = Math.max(0, ...list.map((week) => week.runs));
  if (!total) return { weeks: list, total, max, text: `No run in the last ${weeks} weeks.` };
  // In words: each week with runs, and the weeks without any said once per stretch.
  const parts = [], say = (week) => `${count(week.runs, 'run', 'runs')}, ${week.rate === null ? 'none ended' : `${week.rate}% ended verified`}${week.medianText ? `, median ${week.medianText}` : ''}`;
  for (let i = 0; i < list.length; i++) {
    const week = list[i], last = i === list.length - 1;
    if (week.runs) { parts.push(`${last ? 'This week' : `Week of ${week.label}`}: ${say(week)}.`); continue; }
    let end = i; while (end + 1 < list.length && !list[end + 1].runs) end++;
    parts.push(end === list.length - 1 ? (end === i ? 'This week: no run.' : `Weeks of ${week.label} to this week: no run.`) : end === i ? `Week of ${week.label}: no run.` : `Weeks of ${week.label} to ${list[end].label}: no run.`);
    i = end;
  }
  return { weeks: list, total, max, text: `The last ${weeks} weeks, the oldest first. ${parts.join(' ')}` };
}

/**
 * One row per mission, in the order of the missions.
 * @param nowMs - the end of the window.
 * @param timeZone - the zone the days of the trend (`trendOf`) and the weeks (`weekOf`) are counted in. Nothing else depends on it.
 * @returns `[{id, title, runs, ended, verified, rate, medianMs, medianText, tokens, untracked, trend, week, weeks}]`;
 *   `rate`, `medianMs` and `tokens` are null when nothing recorded says them. `trend` is `trendOf`, `week` is `weekOf`,
 *   `weeks` is `weeksOf` (over every run of the mission, older than `days` too).
 */
export function missionNumbers(missions, runs, nowMs, days = DAYS, timeZone = 'UTC') {
  const from = nowMs - days * DAY_MS, own = new Map(), every = new Map();
  for (const run of runs) {
    if (!run.missionId) continue;
    if (!every.has(run.missionId)) every.set(run.missionId, []);
    every.get(run.missionId).push(run);
    const at = Date.parse(run.createdAt ?? '');
    if (!(at >= from && at <= nowMs + DAY_MS)) continue;
    if (!own.has(run.missionId)) own.set(run.missionId, []);
    own.get(run.missionId).push(run);
  }
  return missions.map((mission) => {
    const mine = own.get(mission.id) ?? [], ended = mine.filter((r) => ENDED.includes(r.status));
    const verified = ended.filter((r) => Number.isFinite(verifiedAt(r))).length;
    const used = mine.map((r) => [r, runUsage(r)]);
    const medianMs = median(used.filter(([r, u]) => ENDED.includes(r.status) && u.ms !== null).map(([, u]) => u.ms));
    const counted = used.filter(([, u]) => u.tokens !== null);
    return { id: mission.id, title: String(mission.title ?? '').slice(0, 160), runs: mine.length, ended: ended.length, verified,
      rate: ended.length ? Math.round((100 * verified) / ended.length) : null, medianMs, medianText: shortTime(medianMs ?? NaN),
      tokens: counted.length ? counted.reduce((sum, [, u]) => sum + u.tokens, 0) : null, untracked: used.reduce((sum, [, u]) => sum + u.untracked, 0),
      trend: trendOf(mine.map((r) => Date.parse(r.createdAt)), nowMs, days, timeZone), week: weekOf(mine, nowMs, timeZone), weeks: weeksOf(every.get(mission.id) ?? [], nowMs, timeZone) };
  });
}

/**
 * What the table depends on, as one short text. Every change to a run or a
 * mission raises its revision, and the window moves by the hour, so the same
 * key means the same table. One pass, with no date read and nothing sorted.
 * Outside UTC the key also names the zone and its day: a day can begin there at a half or a
 * quarter of an hour, and the trend moves with it.
 */
export function numbersKey(missions, runs, nowMs, timeZone = 'UTC') {
  let runRevisions = 0, missionRevisions = 0;
  for (const run of runs) runRevisions += run.revision || 0;
  for (const mission of missions) missionRevisions += mission.revision || 0;
  const zone = zoneOf(timeZone);
  return `${runs.length}:${runRevisions}:${missions.length}:${missionRevisions}:${Math.floor(nowMs / HOUR_MS)}${zone === 'UTC' ? '' : `:${zone}:${dayReader(zone)(nowMs)}`}`;
}

/**
 * The numbers, kept between two changes: one table per time zone, for the `MAX_ZONES` zones read
 * last. A zone read after those takes the place of the one that was read longest ago.
 * @returns a function `(missions, runs, nowMs, timeZone) => {key, days, at, timeZone, rows}`.
 */
export function numbersCache() {
  const tables = new Map(); let computed = 0;
  const read = (missions, runs, nowMs, timeZone) => {
    const zone = zoneOf(timeZone), key = numbersKey(missions, runs, nowMs, zone);
    let kept = tables.get(zone);
    if (kept?.key !== key) { kept = { key, days: DAYS, at: new Date(nowMs).toISOString(), timeZone: zone, rows: missionNumbers(missions, runs, nowMs, DAYS, zone) }; computed++; }
    // Read last, kept longest.
    tables.delete(zone); tables.set(zone, kept);
    if (tables.size > MAX_ZONES) tables.delete(tables.keys().next().value);
    return kept;
  };
  // How many times the table was really computed, and how many are kept: for the tests.
  read.computed = () => computed;
  read.kept = () => tables.size;
  return read;
}

// A cell a spreadsheet would run as a formula is written as text.
const cell = (value) => { const text = String(value ?? ''); return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""').replace(/[\r\n]+/g, ' ')}"`; };
const plain = (value) => (value === null || value === undefined ? '' : String(value));

/**
 * The table as CSV. A number that is not known is an empty cell. The file starts with a byte order
 * mark: without it Excel reads the accents of a title as another alphabet.
 */
export const CSV_MARK = '\uFEFF';
export function numbersCsv(numbers) {
  const lines = ['mission,runs,ended,verified,verified_percent,median_running_seconds,tokens,attempts_without_token_report'];
  for (const row of numbers.rows ?? []) lines.push([cell(row.title), row.runs, row.ended, row.verified, plain(row.rate), row.medianMs === null ? '' : Math.round(row.medianMs / 1000), plain(row.tokens), row.untracked].join(','));
  return `${CSV_MARK}${lines.join('\r\n')}\r\n`;
}

/** "mission-numbers-2026-11-11.csv". */
export function numbersFilename(numbers) { return `mission-numbers-${String(numbers.at ?? '').slice(0, 10) || 'today'}.csv`; }

/**
 * The last 8 weeks of every mission (`weeksOf`) as CSV: one line per mission and week, the oldest
 * week first. The same care as `numbersCsv`: the byte order mark, commas, and a title a spreadsheet
 * would run as a formula written as text. `week_from` is the date of the Monday, in the time zone
 * the table was computed for (the last column says which). A share or a time nothing says is an empty cell.
 */
export function weeksCsv(numbers) {
  const lines = ['mission,week_from,runs,ended,verified,verified_percent,median_running_seconds,time_zone'], zone = zoneOf(numbers.timeZone);
  for (const row of numbers.rows ?? []) for (const week of Array.isArray(row.weeks?.weeks) ? row.weeks.weeks : []) lines.push([cell(row.title), cell(week.from), week.runs, week.ended, week.verified, plain(week.rate), week.medianMs === null || week.medianMs === undefined ? '' : Math.round(week.medianMs / 1000), cell(zone)].join(','));
  return `${CSV_MARK}${lines.join('\r\n')}\r\n`;
}

/**
 * "mission-weeks-2026-11-11.csv". The date is the day the table was computed, in the time zone of its
 * weeks: the day of the person who reads, as `week_from` is. Far from UTC the file would otherwise be
 * named a day before (or after) the last week it holds.
 */
export function weeksFilename(numbers) {
  const at = Date.parse(numbers.at ?? '');
  return `mission-weeks-${Number.isFinite(at) ? new Date(dayOf(at, numbers.timeZone) * DAY_MS).toISOString().slice(0, 10) : 'today'}.csv`;
}
