/**
 * A person's week in short: the chats that worked, the mission runs and the
 * tokens. Today shows the last seven days, and on Monday morning one
 * notification tells the week that just ended.
 *
 * The tokens and the chats come from what the gate counts itself
 * (gate/usage.mjs), by UTC day. The mission runs live in the person's own
 * dsh: they are counted when that dsh is running, and left out otherwise,
 * because the gate never starts a dsh only to count.
 *
 * "Monday morning" is 08:00 in the person's time zone: the one they saved
 * with their quiet hours, or else the one their browser reported (kept by
 * gate/push.mjs `setZone`), or UTC when neither is known. The Monday that was told is
 * kept in a file, so a restart tells nothing twice, and a gate that was down
 * at 08:00 still tells later that Monday (never on Tuesday: old news).
 */
import { createStore } from '../lib/store.js';
import { knownZone } from './notify.mjs';

const DAY_MS = 86_400_000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The date, the weekday (1 is Monday, 7 is Sunday) and the minutes after midnight on the wall clock of a time zone. */
export function localTime(timeZone, ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date(ms));
  const part = (type) => parts.find((item) => item.type === type)?.value ?? '';
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(part('weekday')) + 1,
    minute: (Number(part('hour')) % 24) * 60 + Number(part('minute')),
  };
}

/**
 * The Monday to tell about, when this instant is a Monday morning or later
 * that Monday for the person; null on any other day and before the hour.
 * @returns the date of that Monday, "2026-11-09", or null.
 */
export function mondayDue(timeZone, ms, hour = 8) {
  const local = localTime(knownZone(timeZone) ? timeZone : 'UTC', ms);
  return local.weekday === 1 && local.minute >= hour * 60 ? local.date : null;
}

/** The seven days that end the day before a date: `{from, to}`, both included. */
export function weekBefore(date) {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return {from: dayOf(ms - 7 * DAY_MS), to: dayOf(ms - DAY_MS)};
}

/** The last seven days, today included (UTC). */
export const lastSevenDays = (ms) => ({from: dayOf(ms - 6 * DAY_MS), to: dayOf(ms)});

/** How many mission runs started in a span of days. A run without a readable date is not counted. */
export function countRuns(runs, {from, to}) {
  if (!Array.isArray(runs)) return null;
  return runs.filter((run) => { const at = Date.parse(run?.createdAt ?? ''); return Number.isFinite(at) && dayOf(at) >= from && dayOf(at) <= to; }).length;
}

const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;
/** "1.2 M", "34 k", "812": tokens as people read them. */
export const shortNumber = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e4 ? `${Math.round(n / 1e3)} k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} k` : String(Math.round(n)));

/** One line for a week: "12 chats · 3 mission runs · 1.2 M tokens". Missions are left out when they were not counted. */
export function weekWords(week) {
  return [plural(week.chats, 'chat'), ...(week.missions === null ? [] : [plural(week.missions, 'mission run')]), `${shortNumber(week.tokens)} tokens`].join(' · ');
}

/** The Monday notification, or null for a week in which the person did nothing: silence is better than "0 chats". */
export function weekNotice(week, monday) {
  if (!week.chats && !week.tokens && !week.missions) return null;
  return {kind: 'weekly', title: 'Your week on the harness', body: `${weekWords(week)}, from ${week.from} to ${week.to}.`, tag: `weekly:${monday}`, panel: 'workbench'};
}

/**
 * @param storagePath - the JSON file that keeps, per person, the Monday already told.
 * @param usage - `(login, from, to) => {chats, tokens, calls}` from gate/usage.mjs.
 * @param runs - `async (user) => [run] | null`: the mission runs of a person whose dsh is running, null otherwise.
 * @param recipients - `async () => [{user, timeZone}]`: the people who can be told anything.
 * @param notify - `async (user, notice)`: sends, after the person's own choices (gate/push.mjs).
 * @returns `{week, tick, start, dispose}`.
 */
export function createWeekly({storagePath, usage, runs = async () => null, recipients = async () => [], notify = async () => 0, now = () => Date.now(), hour = 8, everyMs = 5 * 60_000, log = () => {}}) {
  if (!storagePath) throw new Error('Weekly storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, told: {}}));
  let timer = null, busy = false;

  async function over(user, span) {
    let missions = null;
    try { missions = countRuns(await runs(user), span); } catch { /* a dsh that does not answer: missions are left out */ }
    const {chats, tokens, calls} = usage(user.login, span.from, span.to);
    const counted = {...span, chats, tokens, calls, missions};
    return {...counted, words: weekWords(counted)};
  }

  /** What Today shows: the last seven days of one person. */
  const week = (user) => over(user, lastSevenDays(now()));

  /** One look at everyone: whoever is at their Monday morning and was not told yet is told. */
  async function tick() {
    if (busy) return {skipped: 'busy'};
    busy = true;
    let sent = 0;
    try {
      const told = (await store.read()).told ?? {};
      for (const {user, timeZone} of await recipients()) {
        const monday = mondayDue(timeZone, now(), hour);
        if (!monday || told[user.login] === monday) continue;
        // Written before it is sent: a failure in between loses one summary, and never sends two.
        await store.change((data) => { (data.told ??= {})[user.login] = monday; });
        try {
          const notice = weekNotice(await over(user, weekBefore(monday)), monday);
          if (notice) sent += await notify(user, notice);
        } catch (error) { log(`weekly: @${user.login}: ${error.message}`); }
      }
      return {sent};
    } finally { busy = false; }
  }

  function start() { if (!timer && everyMs > 0) { timer = setInterval(() => tick().catch((error) => log(`weekly: ${error.message}`)), everyMs); timer.unref?.(); } }
  return {week, tick, start, dispose() { clearInterval(timer); timer = null; }};
}
