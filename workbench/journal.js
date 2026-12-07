/** Journal: what was done, day by day, over the last two weeks.
 *
 * Built from what dsh and the missions already record: when each turn of a
 * chat ended and how, and how each mission run came out. Only titles, names
 * and states are read into it, never the text of a message. Days are the
 * person's own days: the page sends its time zone and its distance from UTC.
 */
import { redact } from '@local/vertex-kit/redact';

export const JOURNAL_LIMITS = Object.freeze({
  days: 14,
  maxChats: 150, // most recent chats whose turns are read
  maxPerDay: 80, // rows of one kind listed for one day
  maxMs: 5000,
});

const DAY = 24 * 60 * 60_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ms = (value) => { const time = new Date(value ?? NaN).getTime(); return Number.isNaN(time) ? null : time; };

/** Minutes east of UTC, from what a page sent. Anything odd is UTC. */
export function offsetOf(value) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= -14 * 60 && minutes <= 14 * 60 ? minutes : 0;
}
/** The day a moment falls on for someone `offset` minutes east of UTC. */
export const dayKey = (time, offset = 0) => new Date(time + offset * 60_000).toISOString().slice(0, 10);
/**
 * The day of a moment in a named time zone ("Europe/Paris"), which follows
 * summer time: a fixed distance from UTC is one hour off for the days before
 * the last clock change. Falls back on the distance when the zone is unknown.
 */
export function dayIn(zone, offset = 0) {
  const fixed = (time) => dayKey(time, offset);
  if (typeof zone !== 'string' || !zone || zone.length > 64) return fixed;
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const read = (time) => { const parts = Object.fromEntries(format.formatToParts(time).map((part) => [part.type, part.value])); return `${parts.year}-${parts.month}-${parts.day}`; };
    return /^\d{4}-\d\d-\d\d$/.test(read(0)) ? read : fixed;
  } catch { return fixed; }
}
/** "Wednesday 11 November 2026", the same on every machine. */
export function dayName(date) {
  const day = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
}
/** The Monday of the week a day belongs to. */
export function weekStart(date) {
  const day = new Date(`${date}T00:00:00Z`);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

/** When the turns of a chat ended and how: nothing else is kept of its events. */
export function turnEnds(events) {
  const ends = [];
  for (const event of events ?? []) {
    if (event?.type !== 'turn/end') continue;
    const time = ms(event.time);
    if (time !== null) ends.push({ time, kind: String(event.data?.reason?.kind ?? 'unknown').slice(0, 40) });
  }
  return ends;
}
/** How a turn ended, in plain words. */
export function turnState(kind) {
  return { completed: 'finished', aborted: 'stopped by you', error: 'failed', interrupted: 'cut by a restart', running: 'running' }[kind] ?? 'stopped';
}
/** How a mission run stands, in plain words. */
export function runState(status) {
  return { verified: 'verified', unverified: 'done, not verified', failed: 'failed', cancelled: 'cancelled', paused: 'paused', uncertain: 'uncertain', running: 'running', waiting: 'waiting for you', queued: 'queued', tonight: 'waiting for the night' }[status] ?? String(status || 'unknown').replace(/[_-]/g, ' ').slice(0, 40);
}
// The oldest day listed: counted in days of the calendar, not in hours.
const firstDay = (today, limits) => new Date(new Date(`${today}T00:00:00Z`).getTime() - (limits.days - 1) * DAY).toISOString().slice(0, 10);
const clean = (value, fallback) => redact(String(value ?? '')).replace(/\s+/g, ' ').trim().slice(0, 240) || fallback;

/**
 * The days, newest first, each with its chats and mission runs. A chat is
 * listed on every day one of its turns ended, with how the last turn of that
 * day ended. A chat with a turn running is on today as "running". A run is on
 * the day it finished, or on the day it last moved when it has not.
 * `chats` are [{id, title, running, ends}], `runs` the missions' own records.
 */
export function journalDays({ chats = [], runs = [], now = Date.now(), offset = 0, zone = null, limits = JOURNAL_LIMITS }) {
  const dayOf = dayIn(zone, offset);
  const today = dayOf(now);
  const first = firstDay(today, limits);
  const days = new Map();
  const day = (date) => { if (!days.has(date)) days.set(date, { date, name: dayName(date), chats: [], runs: [] }); return days.get(date); };
  const inside = (date) => date >= first && date <= today;
  for (const chat of chats) {
    const perDay = new Map();
    for (const end of chat.ends ?? []) {
      const date = dayOf(end.time);
      if (!inside(date)) continue;
      const prior = perDay.get(date);
      if (!prior) perDay.set(date, { turns: 1, at: end.time, kind: end.kind });
      else { prior.turns++; if (end.time >= prior.at) { prior.at = end.time; prior.kind = end.kind; } }
    }
    // The turn running now has not ended, so no event says so yet.
    if (chat.running) { const prior = perDay.get(today); perDay.set(today, { turns: prior?.turns ?? 0, at: now, kind: 'running' }); }
    for (const [date, entry] of perDay) day(date).chats.push({ id: chat.id, title: clean(chat.title, 'Untitled chat'), state: turnState(entry.kind), turns: entry.turns, at: new Date(entry.at).toISOString() });
  }
  for (const run of runs) {
    const active = ['running', 'queued', 'waiting'].includes(run?.status);
    const at = active ? now : ms(run?.finishedAt) ?? ms(run?.updatedAt) ?? ms(run?.createdAt);
    if (at === null || !inside(dayOf(at))) continue;
    const steps = Array.isArray(run.steps) ? run.steps.length : 0;
    day(dayOf(at)).runs.push({ id: String(run.id ?? '').slice(0, 80), name: clean(run.name, 'Mission run'), state: runState(run.status), steps, at: new Date(at).toISOString() });
  }
  const sorted = [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
  for (const entry of sorted) for (const key of ['chats', 'runs']) {
    entry[key].sort((a, b) => b.at.localeCompare(a.at));
    if (entry[key].length > limits.maxPerDay) { entry.more = (entry.more ?? 0) + entry[key].length - limits.maxPerDay; entry[key].length = limits.maxPerDay; }
  }
  return sorted;
}

// A title is data: it must not start a list, a heading or a link of its own.
const inline = (text) => String(text).replace(/([\\`*_[\]<>#|])/g, '\\$1');
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** One day as Markdown: a heading, then the chats and the mission runs. */
export function dayMarkdown(day, level = 2) {
  const lines = [`${'#'.repeat(level)} ${day.name}`, ''];
  if (day.chats.length) lines.push('Chats:', ...day.chats.map((chat) => `- ${inline(chat.title)}: ${chat.state}${chat.turns > 1 ? ` (${chat.turns} turns)` : ''}`), '');
  if (day.runs.length) lines.push('Mission runs:', ...day.runs.map((run) => `- ${inline(run.name)}: ${run.state}${run.steps ? ` (${count(run.steps, 'step', 'steps')})` : ''}`), '');
  if (day.more) lines.push(`And ${count(day.more, 'more row', 'more rows')}.`, '');
  if (!day.chats.length && !day.runs.length) lines.push('Nothing recorded.', '');
  return lines.join('\n');
}
/** The weeks the days fall in, newest first, Monday to Sunday, each as Markdown. */
export function journalWeeks(days) {
  const weeks = new Map();
  for (const day of days) { const from = weekStart(day.date); if (!weeks.has(from)) weeks.set(from, []); weeks.get(from).push(day); }
  return [...weeks].sort((a, b) => b[0].localeCompare(a[0])).map(([from, list]) => {
    const oldestFirst = [...list].sort((a, b) => a.date.localeCompare(b.date));
    return { from, to: new Date(new Date(`${from}T00:00:00Z`).getTime() + 6 * DAY).toISOString().slice(0, 10), days: list.length, markdown: [`# Week of ${dayName(from)}`, '', ...oldestFirst.map((day) => dayMarkdown(day, 2))].join('\n') };
  });
}

/**
 * The journal of one person. `list` and `inspect` are that person's own
 * session controller; `missionRuns` gives their runs (or nothing). The turn
 * ends of a chat are kept between two readings, keyed by its last change.
 */
export function createJournal({ list, inspect, titleOf, missionRuns = async () => [], now = () => Date.now(), limits = JOURNAL_LIMITS }) {
  const cache = new Map(); // sessionId -> {updatedAt, ends}
  async function endsOf(row, signal) {
    const prior = cache.get(row.sessionId);
    if (prior && prior.updatedAt === row.updatedAt && !row.running) return prior.ends;
    const ends = turnEnds((await inspect(row.sessionId, signal)).events);
    cache.set(row.sessionId, { updatedAt: row.updatedAt, ends });
    return ends;
  }
  return {
    async read(offsetValue, signal, zone = null) {
      const offset = offsetOf(offsetValue), started = now(), since = started - limits.days * DAY;
      let runs = [];
      try { runs = (await missionRuns()) ?? []; } catch { /* without missions there are no runs */ }
      // A chat a mission opened is told through its run, not a second time.
      const owned = new Set(runs.flatMap((run) => [run.sessionId, ...(run.steps ?? []).flatMap((step) => [step.sessionId, ...(step.sessionIds ?? [])])]).filter(Boolean));
      const rows = (await list(signal)).filter((row) => !row.blank && row.origin !== 'subagent' && !row.parentSessionId && !owned.has(row.sessionId) && (row.running || (ms(row.updatedAt) ?? 0) >= since))
        .sort((a, b) => (ms(b.updatedAt) ?? 0) - (ms(a.updatedAt) ?? 0));
      const listed = new Set(rows.map((row) => row.sessionId));
      for (const id of [...cache.keys()]) if (!listed.has(id)) cache.delete(id);
      const chats = [];
      let partial = rows.length > limits.maxChats;
      for (const row of rows.slice(0, limits.maxChats)) {
        signal?.throwIfAborted?.();
        if (now() - started > limits.maxMs) { partial = true; break; }
        try { chats.push({ id: row.sessionId, title: titleOf(row), running: Boolean(row.running), ends: await endsOf(row, signal) }); }
        catch (error) { if (signal?.aborted) throw error; partial = true; /* a chat that cannot be read is left out, and the page says so */ }
      }
      const days = journalDays({ chats, runs, now: started, offset, zone, limits });
      const today = dayIn(zone, offset)(started);
      return {
        days: days.map((day) => ({ ...day, markdown: dayMarkdown(day) })),
        weeks: journalWeeks(days), today, since: firstDay(today, limits), partial,
      };
    },
  };
}
