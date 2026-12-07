/**
 * The notification inbox: the last things the harness told each person, kept
 * whether or not a push reached a device, so that "what did it tell me while
 * I was away" has an answer on a page (`/__harness/inbox`, linked from
 * Settings, Account).
 *
 * Kept on the data volume (`inbox.json` beside the push devices), per person,
 * bounded in count and in age. An entry holds a title, a text, a time, what
 * it is about (a chat or a panel) and whether it was read: no address of a
 * device, no key, and the two texts go through the shared `redact` first.
 *
 * The routes are in gate/pwa.mjs; gate/push.mjs writes an entry for each
 * notice it tells and counts in the number on the app's icon the unread ones
 * told since the person last looked at the app.
 */
import { randomUUID } from 'node:crypto';
import { redact } from '../lib/store.js';
import { createKept } from './kept.mjs';
import { esc, page, wordmark } from './pages.mjs';
import { SOON_TITLE } from './wait-soon.mjs';
import { AFTER_GO, LEFT_UNKNOWN, RUN_ID, WAIT_ID, WAIT_TEXT, leftHtml, leftLive, leftText, moreHtml } from './waits.mjs';

export const INBOX_MAX = 50, INBOX_DAYS = 14;
// How often an open Notifications page reads its entries again (the gate reads a person's feed every 20 seconds).
export const FOLLOW_MS = 20_000;
const MAX_PEOPLE = 2000;
// How many earlier ids an entry of a wait answers to (it is told again once, shortly before its limit).
const WAS_MAX = 3;
const line = (value, max) => { const text = redact(String(value ?? '').replace(/\s+/g, ' ').trim()); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
const SESSION = /^[\w.:-]{1,160}$/, PANEL = /^[a-z][a-z0-9-]{0,40}$/;

/**
 * The words of an entry that are read again from its run: Go was said and the step started, and what the run came to since
 * (gate/waits.mjs `LATER`). Also a Go whose run was paused on its budget or whose step ran into a problem: budget can be
 * added and the run can go on, and the entry must not say for good that it is paused or has a problem. The same for a run that
 * was interrupted, stopped at a step whose outcome is not known, or ended without passing evidence: it can be continued or checked.
 */
export const READ_AGAIN = ['started', 'laterPaused', 'laterFailed', 'laterCancelled', 'paused', 'trouble', 'laterInterrupted', 'laterUncertain', 'laterUnverified'];

/**
 * The text of an entry "A mission wait ends soon" (gate/wait-soon.mjs `soonNotice`) once its wait was given an hour more:
 * the time left it named is no longer true, so it names the new limit in its place.
 * @param body - the text of the entry as it was told.
 * @param words - when the wait ends now and what happens then (gate/push.mjs `deadlineText`).
 * @returns the new text, or null when `body` is not such a text (it is then left as it is).
 */
export function movedBody(body, words) {
  const said = /^(.*?): (?:About \d+ (?:minutes?|hours?)(?: \d+ min)?|Less than a minute) left to answer( before the step ".*")?\. Then (?:the step starts by itself \(Go by default\)|the run ends, as nobody said Go)\. You can still say Go or Stop\.$/.exec(String(body ?? ''));
  const end = String(words ?? '').trim();
  return said && end ? line(`${said[1]}: you asked for an hour more${said[2] ?? ''}. ${end} You can still say Go or Stop.`, 300) : null;
}

/** The title of the entry of a wait as it is first told (gate/push.mjs). */
const OPEN_TITLE = 'A mission waits for you';
const MORE_SAID = ' You asked for an hour more.';
/**
 * The text of an entry "A mission waits for you" once its wait was given an hour more: the limit it named as a time
 * ("Without an answer by ...") is no longer true, so it names the new one, and says that an hour more was asked.
 * @param body - the text of the entry as it was told. @param words - as for `movedBody`.
 * @returns the new text, or null when `body` names no limit (it is then left as it is).
 */
export function movedOpen(body, words) {
  const said = /^(.*\S) Without an answer by [^,]{1,40}, \d\d:\d\d(?: UTC)?, (?:the step starts by itself|the run stops)\.$/.exec(String(body ?? ''));
  const end = String(words ?? '').trim();
  if (!said || !end) return null;
  const main = said[1].endsWith(MORE_SAID) ? said[1].slice(0, -MORE_SAID.length) : said[1];
  return line(`${main}${MORE_SAID} ${end}`, 300);
}

/** Where an entry leads in the app: its chat, its panel, or the app itself. */
export function linkOf(entry) {
  if (typeof entry?.sessionId === 'string' && SESSION.test(entry.sessionId)) return `/#vx-open=${encodeURIComponent(entry.sessionId)}`;
  if (typeof entry?.panel === 'string' && PANEL.test(entry.panel)) return `/#vx-panel=${entry.panel}`;
  return '/';
}

// A mission that waits for Go (gate/waits.mjs): which run and which of its waits the entry is about,
// so that the page can offer Go and Stop, and what came of the answer once it was given.
const waitOf = (entry) => {
  const runId = entry.kind === 'mission_waiting' && typeof entry.tag === 'string' && entry.tag.startsWith('run:') ? entry.tag.slice(4) : '';
  return RUN_ID.test(runId) && typeof entry.waitId === 'string' && WAIT_ID.test(entry.waitId) ? {wait: {runId, waitId: entry.waitId, ...(limitOf(entry) ? {limit: limitOf(entry)} : {}), ...(entry.closed === true ? {closed: true} : {})}, ...(Object.hasOwn(WAIT_TEXT, entry.outcome) ? {outcome: entry.outcome} : {})} : {};
};
// What the gate kept of the limit of the wait of an entry, from the last reading of the person's feed that
// showed it open (`waitsSeen`): `{until, answer}`, `until` null for a wait with no limit. Null when nothing was kept.
function limitOf(entry) {
  const kept = entry.limit;
  if (!kept || typeof kept !== 'object') return null;
  const until = Date.parse(typeof kept.until === 'string' ? kept.until : '');
  // When the limit was moved by an hour (`waitsSeen`), for "Moved by one hour at" on the page (gate/waits.mjs `leftLive`).
  const moved = Number.isFinite(until) ? Date.parse(typeof kept.movedAt === 'string' ? kept.movedAt : '') : NaN;
  return {until: Number.isFinite(until) ? new Date(until).toISOString() : null, answer: kept.answer === 'go' ? 'go' : 'stop', ...(Number.isFinite(moved) ? {movedAt: new Date(moved).toISOString()} : {})};
}
// `was`: the ids this entry had before the same wait was told once more (`add`), so that a page drawn before still finds it.
const view = (entry) => ({id: entry.id, kind: entry.kind, title: entry.title, body: entry.body, at: entry.at, link: linkOf(entry), read: entry.read === true, ...waitOf(entry), ...(Array.isArray(entry.was) && entry.was.length ? {was: entry.was.filter((id) => typeof id === 'string')} : {})});

/**
 * @param storagePath - the JSON file.
 * @param max - how many entries a person keeps; the oldest go first.
 * @param maxAgeMs - how long an entry is kept.
 * @param onRead - `(login, {kind, tag})`: an entry was just marked read.
 * @returns `{add, list, get, settle, has, unread, read, readAll(key, ids?), idle}`; `key` is the owner of
 *   gate/push.mjs (a GitHub id, or a login while no id is known).
 */
export function createInbox({storagePath, now = () => Date.now(), max = INBOX_MAX, maxAgeMs = INBOX_DAYS * 86_400_000, onRead = () => {}, log = () => {}}) {
  if (!storagePath) throw new Error('Inbox storagePath is required.');
  const kept = createKept(storagePath, () => ({version: 1, people: {}}), {log});
  if (!kept.data.people || typeof kept.data.people !== 'object' || Array.isArray(kept.data.people)) kept.data.people = {};
  const people = kept.data.people;
  // A key can be a name every object has (`constructor`): own entries only.
  const record = (key) => (Object.hasOwn(people, key) && Array.isArray(people[key]?.items) ? people[key] : null);

  /** The entries of one person that are still kept, oldest first; what is too old is dropped here. */
  function itemsOf(key) {
    const person = record(String(key));
    if (!person) return [];
    const fresh = person.items.filter((entry) => entry && typeof entry.id === 'string' && now() - (Date.parse(entry.at) || 0) < maxAgeMs);
    if (fresh.length !== person.items.length) {
      person.items = fresh;
      if (!fresh.length) delete people[String(key)];
      kept.save();
    }
    return fresh;
  }

  // Someone who no longer comes (an account that was removed) never reads their inbox again: what is
  // too old is dropped for everyone now and then, when the gate starts and as people are told things.
  let swept = -Infinity;
  function sweep() {
    if (now() - swept < 3_600_000) return;
    swept = now();
    for (const key of Object.keys(people)) itemsOf(key);
  }
  sweep();

  /** Marks entries read. @returns how many changed. */
  function mark(key, which) {
    let changed = 0;
    const login = record(String(key))?.login;
    for (const entry of itemsOf(key)) if (entry.read !== true && which(entry)) { entry.read = true; changed++; onRead(login, {kind: entry.kind, tag: entry.tag}); }
    if (changed) kept.save();
    return changed;
  }

  // An hour more was asked after "A mission wait ends soon" was told: its text names the new limit (`movedBody`), once per limit.
  // The same for "A mission waits for you", which named the old limit as a time (`movedOpen`).
  // The entry itself stays: its ids, its time and whether it was read. @returns whether the text changed.
  function rewrite(entry, until, words) {
    const at = Date.parse(typeof until === 'string' ? until : '');
    if ((entry.title !== SOON_TITLE && entry.title !== OPEN_TITLE) || !waitOf(entry).wait || Object.hasOwn(WAIT_TEXT, entry.outcome) || !Number.isFinite(at) || entry.moved === new Date(at).toISOString()) return false;
    const body = entry.title === SOON_TITLE ? movedBody(entry.body, words) : movedOpen(entry.body, words);
    if (!body) return false;
    entry.body = body; entry.moved = new Date(at).toISOString();
    return true;
  }

  return {
    /**
     * Keeps one notice for a person (`{kind, title, body, tag, sessionId, panel}`).
     * The same thing told again (same kind and tag) takes the place of its
     * earlier entry, unread again.
     * @returns the entry as a page sees it.
     */
    add(key, login, notice) {
      const kind = line(notice?.kind || 'notice', 40), tag = String(notice?.tag ?? '').slice(0, 200);
      const entry = {
        id: randomUUID(), kind, tag, title: line(notice?.title || 'Vertex Harness', 120), body: line(notice?.body, 300), at: new Date(now()).toISOString(),
        ...(typeof notice?.sessionId === 'string' && SESSION.test(notice.sessionId) ? {sessionId: notice.sessionId} : {}),
        ...(typeof notice?.panel === 'string' && PANEL.test(notice.panel) ? {panel: notice.panel} : {}),
        ...(kind === 'mission_waiting' && typeof notice?.waitId === 'string' && WAIT_ID.test(notice.waitId) ? {waitId: notice.waitId} : {}),
      };
      sweep();
      // The same wait told once more (shortly before its limit, gate/wait-soon.mjs): the new entry keeps what the gate
      // knew of that wait (its limit), and the id a page drawn before names it by, so that Go and Stop there still answer it.
      const same = entry.waitId ? itemsOf(key).find((old) => old.kind === kind && old.tag === tag && old.waitId === entry.waitId && !Object.hasOwn(WAIT_TEXT, old.outcome)) : null;
      if (same) Object.assign(entry, same.limit && typeof same.limit === 'object' ? {limit: same.limit} : {}, {was: [same.id, ...(Array.isArray(same.was) ? same.was : [])].filter((id) => typeof id === 'string').slice(0, WAS_MAX)});
      const items = itemsOf(key).filter((old) => !(tag && old.kind === kind && old.tag === tag));
      const person = record(String(key)) ?? {};
      person.login = String(login ?? '').slice(0, 100);
      person.items = [...items, entry].slice(-max);
      Object.defineProperty(people, String(key), {value: person, enumerable: true, writable: true, configurable: true});
      // Bounded in all: the people told the longest ago go first.
      const keys = Object.keys(people);
      if (keys.length > MAX_PEOPLE) {
        const last = (name) => String(people[name]?.items?.at(-1)?.at ?? '');
        for (const old of keys.sort((a, b) => last(a).localeCompare(last(b))).slice(0, keys.length - MAX_PEOPLE)) delete people[old];
      }
      kept.save();
      return view(entry);
    },
    /** The entries of a person, newest first. */
    list: (key) => itemsOf(key).map(view).reverse(),
    /** One entry of a person by its id, or by the id it had before the same wait was told once more (`add`), as a page sees it, or null. */
    get(key, id) { const entry = typeof id === 'string' && id ? itemsOf(key).find((item) => item.id === id) ?? itemsOf(key).find((item) => Array.isArray(item.was) && item.was.includes(id)) : null; return entry ? view(entry) : null; },
    /**
     * Keeps what came of the answer to the wait of an entry (`started`, `stopped` or `over`), and
     * marks the entry read: it was dealt with. What is already kept stays: of two answers at the
     * same moment, the entry says what the first one did. Only `over` gives way, to the answer
     * that ended the wait (it can be kept a moment later than the `over` it caused).
     * @returns the entry as a page sees it (with the outcome that is kept), or null when there is
     *   no such entry with a wait.
     */
    settle(key, id, outcome) {
      const entry = itemsOf(key).find((item) => item.id === id);
      if (!entry || !waitOf(entry).wait || !Object.hasOwn(WAIT_TEXT, outcome) || outcome === 'away') return null;
      // `started` gives way too, to why the run did not go on: of two taps at the same moment, the second can
      // come back first, having found Go said before the runner looked at the step.
      if (Object.hasOwn(WAIT_TEXT, entry.outcome) && (entry.outcome !== 'over' || outcome === 'over') && !(entry.outcome === 'started' && AFTER_GO.includes(outcome))) return view(entry);
      entry.outcome = outcome;
      if (!mark(key, (item) => item === entry)) kept.save();
      return view(entry);
    },
    /**
     * An entry that said `started` was read again from its run (gate/waits.mjs `nowOf`): it keeps the word
     * that is true now (the run paused, failed or was cancelled since; it goes on again; or the step never
     * started after all, or did once the run went on). Only an entry whose word is one of `READ_AGAIN` changes, and it stays read or unread as it was.
     * @returns the entry as a page sees it, or null when nothing was changed.
     */
    reread(key, id, outcome) {
      const entry = itemsOf(key).find((item) => item.id === id);
      if (!entry || !waitOf(entry).wait || !READ_AGAIN.includes(entry.outcome) || entry.outcome === outcome || !(READ_AGAIN.includes(outcome) || AFTER_GO.includes(outcome))) return null;
      entry.outcome = outcome;
      kept.save();
      return view(entry);
    },
    /**
     * The wait of an entry "A mission wait ends soon" was just given an hour more (gate/pwa.mjs): its text names the new
     * limit. One entry as before, with its ids, and read or unread as it was.
     * @param until - the new limit (an ISO date). @param words - what `deadlineText` says of it (gate/push.mjs).
     * @returns the entry as a page sees it, or null when nothing was changed.
     */
    moved(key, id, until, words) {
      const entry = typeof id === 'string' && id ? itemsOf(key).find((item) => item.id === id) ?? itemsOf(key).find((item) => Array.isArray(item.was) && item.was.includes(id)) : null;
      if (!entry || !rewrite(entry, until, words)) return null;
      kept.save();
      return view(entry);
    },
    /** Whether a notice of this kind and tag is kept for a person, read or not: it was told already. */
    has: (key, {kind, tag} = {}) => typeof kind === 'string' && typeof tag === 'string' && tag !== '' && itemsOf(key).some((entry) => entry.kind === kind && entry.tag === tag),
    /** Whether an entry about this wait of a run is kept for a person (answered or not, read or not): they were told of that wait. */
    hasWait: (key, runId, waitId) => itemsOf(key).some((entry) => entry.kind === 'mission_waiting' && entry.tag === `run:${runId}` && entry.waitId === waitId),
    /**
     * The unread entries of a person, as `{kind, tag}`: what the number on the app's icon counts.
     * With `sinceMs`, only those told in that last stretch, and with `after` (ms), only those told after
     * that time (the person's last look at the app): the others stay unread on the page and stop
     * weighing on the icon.
     */
    unread: (key, sinceMs = Infinity, after = -Infinity) => itemsOf(key).filter((entry) => entry.read !== true && now() - Date.parse(entry.at) <= sinceMs && Date.parse(entry.at) > after).map(({kind, tag}) => ({kind, tag})),
    /** Marks one entry read, by its id, or by the kind and tag of its notice. @returns how many changed. */
    read(key, {id, kind, tag, waitId} = {}) {
      if (typeof id === 'string' && id) return mark(key, (entry) => entry.id === id);
      // With `waitId`, only the entry of that wait of a run: a later wait of the same run has the same tag.
      if (typeof kind === 'string' && typeof tag === 'string' && tag) return mark(key, (entry) => entry.kind === kind && entry.tag === tag && (typeof waitId !== 'string' || entry.waitId === waitId));
      return 0;
    },
    /**
     * Marks every entry read, or with `ids` (an array of entry ids: what a chip or a search shows on
     * the page) only those. Anything in `ids` that is not an id of this person is passed over.
     */
    readAll(key, ids) {
      if (ids === undefined) return mark(key, () => true);
      const these = new Set(Array.isArray(ids) ? ids.slice(0, 500).filter((id) => typeof id === 'string' && id) : []);
      return these.size ? mark(key, (entry) => these.has(entry.id)) : 0;
    },
    /**
     * One reading of a person's feed (`runs` of `/api/workbench/feed`), for their entries about a wait that
     * has no answer kept: a wait that is still the open one keeps its limit on the entry (until when, what
     * happens then, the name of the step), so that the page can say the time left while their agent is not
     * running; one that is no longer the open one is `closed`, and no time is shown for it.
     * @param keep - `[{runId, waitId}]`: waits that ended and whose end is still to be told (gate/push.mjs). Their
     *   entry is not closed yet, so that `waitsPast` names them again after a restart.
     * @param moved - `(run) => words`: what `deadlineText` says of the limit of a run (gate/push.mjs). With it, an entry "A mission wait
     *   ends soon" whose wait was given an hour more after it was told (from the run page) names the new limit too.
     * @returns how many entries changed.
     */
    waitsSeen(key, runs, keep = [], moved = null) {
      if (!Array.isArray(runs)) return 0;
      let changed = 0;
      for (const entry of itemsOf(key)) {
        const wait = waitOf(entry).wait;
        if (!wait || Object.hasOwn(WAIT_TEXT, entry.outcome)) continue;
        const run = runs.find((item) => item && String(item.id) === wait.runId);
        if (run && run.status === 'waiting' && String(run.waitId ?? '').slice(0, 160) === wait.waitId) {
          const until = Date.parse(typeof run.waitUntil === 'string' ? run.waitUntil : '');
          const more = Number.isFinite(until) ? Date.parse(typeof run.waitMoreAt === 'string' ? run.waitMoreAt : '') : NaN;
          const limit = {until: Number.isFinite(until) ? new Date(until).toISOString() : null, answer: Number.isFinite(until) && run.waitDefault === 'go' ? 'go' : 'stop', ...(run.waitTitle ? {title: line(run.waitTitle, 80)} : {}), ...(Number.isFinite(more) ? {movedAt: new Date(more).toISOString()} : {})};
          if (JSON.stringify(entry.limit) !== JSON.stringify(limit) || entry.closed) { entry.limit = limit; delete entry.closed; changed++; }
          if (moved && Date.parse(typeof run.waitMoreAt === 'string' ? run.waitMoreAt : '') > Date.parse(entry.at) && rewrite(entry, limit.until, moved(run))) changed++;
        } else if (entry.closed !== true && !keep.some((item) => item?.runId === wait.runId && item?.waitId === wait.waitId)) { entry.closed = true; changed++; }
      }
      if (changed) kept.save();
      return changed;
    },
    /**
     * The waits of a person whose kept limit has passed at `atMs`, that no reading saw closed and that have
     * no answer kept: `[{runId, waitId, until, answer, title}]` (`until` in ms). What a first reading after the
     * gate, or their agent, was away asks about (gate/push.mjs).
     */
    waitsPast(key, atMs) {
      return itemsOf(key).flatMap((entry) => {
        const wait = waitOf(entry).wait, until = Date.parse(wait?.limit?.until ?? '');
        if (!wait || wait.closed || Object.hasOwn(WAIT_TEXT, entry.outcome) || !Number.isFinite(until) || !(until <= atMs)) return [];
        return [{runId: wait.runId, waitId: wait.waitId, until, answer: wait.limit.answer, title: typeof entry.limit.title === 'string' ? entry.limit.title : ''}];
      });
    },
    idle: () => kept.idle(),
  };
}

const INBOX_CSS = `.inbox{max-width:680px;margin:0 auto;padding:28px 16px 64px}.inbox header{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:24px 0 8px}.inbox h1{font-size:24px;font-weight:600;margin:0;flex:1}
.inbox ul{list-style:none;margin:16px 0 0;padding:0}.inbox li{border-top:1px solid var(--line)}.inbox li a{display:block;padding:14px 4px 14px 18px;padding-inline:18px 4px;text-decoration:none;position:relative}
.inbox li a:hover,.inbox li a:focus-visible{background:color-mix(in srgb,var(--fg) 5%,transparent)}
.inbox .what{display:flex;gap:12px;align-items:baseline;justify-content:space-between}.inbox .what b{font-weight:500;overflow-wrap:anywhere}.inbox li.unread .what b{font-weight:700}
.inbox li.unread a::before{content:"";position:absolute;inset-inline-start:4px;top:21px;width:8px;height:8px;border-radius:50%;background:var(--blue)}
.inbox .text{margin:4px 0 0;font-size:14px;line-height:1.45;overflow-wrap:anywhere}.inbox .meta{white-space:nowrap;font-size:13px}
.inbox .quiet{margin:14px 0 0;font-size:13px;line-height:1.5}.inbox .quiet .ghost{margin:0 2px}
.inbox .filter{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:18px 0 0}.inbox .filter .ghost{border-radius:999px}
.inbox .filter .ghost[aria-pressed="true"]{background:var(--chip);color:var(--blue);border-color:transparent}
.inbox .filter input{flex:1 1 180px;min-width:0;height:32px;padding:0 12px;border:1px solid var(--line);border-radius:999px;background:var(--field);color:var(--fg);font:inherit;font-size:13px}
.inbox li[hidden]{display:none}
.inbox li .day{margin:0;padding:18px 4px 6px;font-size:13px;font-weight:600;letter-spacing:.02em;color:var(--mut,inherit);border-bottom:1px solid var(--line)}
.inbox .answer{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:0 4px 14px 18px;padding-inline:18px 4px}.inbox .answer button{height:36px;padding:0 16px}.inbox .answer .go{background:var(--fg);color:var(--bg);border-color:var(--fg)}.inbox .answer .said{font-size:14px;line-height:1.45}
.inbox ul[dir="rtl"] .text{text-align:right}.inbox ul[dir="rtl"] :is(.what b,.text,.said,.left){unicode-bidi:plaintext}.inbox ul[dir="rtl"] :is(.what b,.said,.left){text-align:right}`;

/** The chips of the page: what each one shows, by the kind of a notice. Anything else is "The harness". */
export const INBOX_FILTERS = [
  {id: 'all', label: 'All'},
  {id: 'answers', label: 'Answers', kinds: ['answer']},
  {id: 'asks', label: 'Approvals and questions', kinds: ['approval', 'question']},
  {id: 'missions', label: 'Missions', kinds: ['mission_waiting', 'mission_done', 'mission_failed', 'night']},
  {id: 'reminders', label: 'Reminders', kinds: ['reminder']},
  {id: 'harness', label: 'The harness'},
];
/**
 * The heading of the day an entry was told on, as the person's own calendar has it: "Today",
 * "Yesterday", then the date (with the year when it is not this one), in the words of `locale`
 * ("Aujourd'hui", "Hier" in French; English where the runtime can not say them). The page runs this
 * same function in the browser, with the zone and language of the device.
 * @param at - when the entry was told (anything `Date` reads).
 * @param now - the moment the page is drawn.
 * @param timeZone - an IANA zone, or nothing for the zone of the runtime.
 * @param locale - a language tag, or nothing for the language of the runtime.
 * @returns `{key, label}`: `key` is the calendar day of the heading (`2026-11-11`), or null for a time that cannot be read.
 */
export function dayLabel(at, now, timeZone, locale) {
  const told = new Date(at), today = new Date(now);
  if (isNaN(told) || isNaN(today)) return null;
  const parts = (date) => { const got = {}; for (const part of new Intl.DateTimeFormat('en-US', {timeZone, year: 'numeric', month: 'numeric', day: 'numeric'}).formatToParts(date)) got[part.type] = Number(part.value); return got; };
  const a = parts(told), b = parts(today), two = (n) => String(n).padStart(2, '0');
  const days = Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86400000);
  const key = a.year + '-' + two(a.month) + '-' + two(a.day);
  // A time a little ahead of this clock (a device that runs late) is still today, under the one heading of today.
  // The words of the language asked for ("Aujourd'hui", "Hier"), with a capital as a heading has; English when it has none.
  // A tag that is no language tag at all: English, as for a language with no words.
  try { Intl.DateTimeFormat.supportedLocalesOf(locale); } catch { locale = 'en'; }
  // The capital of the first letter, whole (some letters take two code units). Georgian writes none: what it has
  // as "upper case" (U+1C90 to U+1CBF) is for words all in capitals, and the first letter stays as it is.
  const capital = (text) => { const first = Array.from(text)[0] || '', up = first.toLocaleUpperCase(locale); return (/[\u1C90-\u1CBF]/.test(up) ? first : up) + text.slice(first.length); };
  const word = (ago, english) => { try { return capital(new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(-ago, 'day')) || english; } catch { return english; } };
  if (days <= 0) return {key: b.year + '-' + two(b.month) + '-' + two(b.day), label: word(0, 'Today')};
  if (days === 1) return {key, label: word(1, 'Yesterday')};
  const how = {timeZone, weekday: 'long', day: 'numeric', month: 'long'};
  if (a.year !== b.year) how.year = 'numeric';
  return {key, label: capital(new Intl.DateTimeFormat(locale, how).format(told))};
}
/**
 * The direction a language is written in: `rtl` for Arabic, Hebrew, Persian, Urdu and the others written from
 * the right, `ltr` for the rest and for anything that is no language tag. The inbox page runs this same
 * function with the language of the browser, and lays its day headings and rows out that way.
 */
export function dirOf(locale) {
  var tag = String(locale || ''), script = '';
  try { script = new Intl.Locale(tag).maximize().script || ''; } catch (e) { script = ''; }
  if (script) return /^(Arab|Hebr|Thaa|Syrc|Nkoo|Adlm|Rohg|Mand|Samr)$/.test(script) ? 'rtl' : 'ltr';
  return /^(ar|he|iw|fa|ur|ps|sd|ug|yi|dv|ckb)(-|$)/i.test(tag) ? 'rtl' : 'ltr';
}
// Data a script of the page reads: never the end of its own tag.
const data = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

/**
 * What an entry about a wait for Go offers: Go and Stop while that wait is the open one, or one
 * sentence (what the person answered, that the wait is over, or that the app must be opened).
 * @param open - the waits open now (`createWaits().open`): a Map of run id to wait id, or null when
 *   the person's dsh is not running. It is never started for this page.
 * @param off - the sentence that refuses an answer while Missions is switched off, or null.
 */
function answerOf(entry, open, off) {
  if (!entry.wait) return '';
  const said = (text) => `<div class="answer"><span class="said mut" role="status">${esc(text)}</span></div>`;
  if (entry.outcome) return said(WAIT_TEXT[entry.outcome]);
  if (off) return said(off);
  // Their agent is not running: nothing can be asked of the run. A wait a reading saw closed is over; for the
  // others the time left is said from the limit the gate kept, or said to be unknown, never guessed.
  if (!open) return entry.wait.closed ? said(WAIT_TEXT.over) : `<div class="answer"><span class="said mut" role="status">${esc(WAIT_TEXT.away)}</span>${entry.wait.limit ? leftHtml(entry.wait.limit, Date.now(), true) : `<span class="left mut" style="font-size:14px" data-left-unknown>${esc(LEFT_UNKNOWN)}</span>`}</div>`;
  // Closed: what was answered to it when the run kept it (an answer whose reply was lost), or over.
  if (open.get(entry.wait.runId) !== entry.wait.waitId) return said(WAIT_TEXT[open.answered?.(entry.wait.runId, entry.wait.waitId)] ?? WAIT_TEXT.over);
  const about = esc(entry.body || entry.title);
  return `<div class="answer"><button class="ghost go" type="button" data-answer="go" aria-label="Go: ${about}">Go</button><button class="ghost" type="button" data-answer="stop" aria-label="Stop: ${about}">Stop</button>${moreHtml(open.more?.(entry.wait.runId), about)}<span class="said mut" role="status"></span>${leftHtml(open.limit?.(entry.wait.runId))}</div>`;
}

/**
 * How the wait of an entry ended, in the words the page of the inbox would show for it now (`answerOf`), or null while it
 * is still to be answered or nothing is known (their agent is not running and no reading saw it closed, Missions is
 * switched off, or Go was said a moment ago and the runner has not looked at the step). What a page left open asks
 * at each of its readings (gate/pwa.mjs), to take Go, Stop and An hour more away from a wait answered or ended elsewhere.
 * @param open - as for `answerOf`. @param off - as for `answerOf`.
 */
export function endedOf(entry, open, off) {
  if (!entry?.wait) return null;
  if (entry.outcome) return WAIT_TEXT[entry.outcome] ?? null;
  if (off) return null;
  if (!open) return entry.wait.closed ? WAIT_TEXT.over : null;
  if (open.get(entry.wait.runId) === entry.wait.waitId || open.pending?.(entry.wait.runId, entry.wait.waitId)) return null;
  return WAIT_TEXT[open.answered?.(entry.wait.runId, entry.wait.waitId)] ?? WAIT_TEXT.over;
}

/**
 * The page of a person's inbox. `items` is `list(key)`. `quiet` is `{until, hours}` (the quiet the
 * person asked for, for a while; gate/notify.mjs), or null where pushes can not be silenced.
 * The chips and the search box work in the page, on the entries it has, and are kept in the
 * address (`?kind=&q=`). `open` is the waits for Go open now, `off` the sentence shown in place of
 * Go and Stop while Missions is switched off (see `answerOf`).
 */
export function inboxPage({items = [], quiet = null, open = null, off = null} = {}) {
  const unread = items.filter((entry) => !entry.read).length;
  const row = (entry) => `<li class="${entry.read ? 'read' : 'unread'}" data-id="${esc(entry.id)}"><a href="${esc(entry.link)}">
<div class="what"><b>${esc(entry.title)}</b><span class="meta mut"><span class="state">${entry.read ? 'Read' : 'Unread'}</span> · <time datetime="${esc(entry.at)}">${esc(String(entry.at).slice(0, 16).replace('T', ' '))} UTC</time></span></div>
${entry.body ? `<p class="text mut">${esc(entry.body)}</p>` : ''}</a>${answerOf(entry, open, off)}</li>`;
  return page('Notifications · Vertex Harness', `<main class="inbox">
${wordmark(20)}
<header><h1>Notifications</h1><button id="all" class="ghost" type="button" style="height:36px;padding:0 14px"${unread ? '' : ' hidden'}>Mark all read</button></header>
<p class="mut small" style="margin:0">What the harness told you in the last ${INBOX_DAYS} days, the newest first (the last ${INBOX_MAX} at most). <span id="count" role="status">${unread ? `${unread} unread.` : ''}</span> <a href="/">Back to the harness</a></p>
${quiet ? `<div id="quiet" class="quiet" data-until="${esc(quiet.until ?? '')}" data-now="${new Date().toISOString()}"><span id="quiet-off">Quiet for ${quiet.hours.map((hours) => `<button class="ghost" type="button" data-hours="${hours}">${hours} ${hours === 1 ? 'hour' : 'hours'}</button>`).join(' ')} <span class="mut">Nothing is pushed to your devices meanwhile. Everything still shows here and counts on the icon.</span></span><span id="quiet-on" hidden><b>Quiet until <time id="quiet-until"></time>.</b> <span class="mut">Nothing is pushed to your devices. Everything still shows here, and one summary comes when it is over.</span> <button id="resume" class="ghost" type="button">Resume now</button></span></div>` : ''}
<p id="error" class="err" role="alert" style="margin-top:16px" hidden></p>
${items.length ? `<div class="filter" role="group" aria-label="Show">${INBOX_FILTERS.map(({id, label}) => `<button class="ghost" type="button" data-kind="${id}" aria-pressed="${id === 'all'}">${label}</button>`).join('')}<input id="q" type="search" maxlength="100" placeholder="Search titles and texts" aria-label="Search notifications"></div>
<p id="none" class="mut" role="status" style="margin-top:28px" hidden>Nothing matches. <button id="clear" class="ghost" type="button">Show everything</button></p>
<script id="kinds" type="application/json">${data({kinds: Object.fromEntries(items.map((entry) => [entry.id, entry.kind])), groups: Object.fromEntries(INBOX_FILTERS.filter((filter) => filter.kinds).map(({id, kinds}) => [id, kinds]))})}</script>` : ''}
${items.length ? `<ul aria-label="Notifications">${items.map(row).join('')}</ul>` : '<p class="mut" style="margin-top:28px">Nothing yet. When the harness tells you something (an approval waits, an answer is ready, a mission ended), it shows here.</p>'}
</main>
<script>(() => {
  const $ = (name) => document.getElementById(name);
  const post = (body) => fetch('/__harness/api/inbox', { method: 'POST', keepalive: true, headers: { 'x-harness': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // The time of each entry, as this person's own clock and language write it.
  // Written again with the headings of the days (below): a device that changed time zone shows both on its new clock.
  const times = () => { for (const time of document.querySelectorAll('li[data-id] time[datetime]')) { const at = new Date(time.getAttribute('datetime')); if (!isNaN(at)) try { time.textContent = at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch {} } };
  times();
  // Day headings (Today, Yesterday, then the date) on this person's own calendar: one above the first
  // entry of each day that is shown, so that a chip or a search keeps a heading over what is left.
  const dayLabel = ${dayLabel};
  const today = () => { try { return dayLabel(Date.now(), Date.now()).key + ' ' + new Date().getTimezoneOffset(); } catch { return ''; } };
  // A language written from the right (Arabic, Hebrew, Persian, Urdu): the headings and the rows start on the right.
  // The texts of the harness stay in English, each read in its own direction, so their full stops stay at their end.
  try { if ((${dirOf})(navigator.language) === 'rtl') for (const list of document.querySelectorAll('ul[aria-label="Notifications"]')) list.dir = 'rtl'; } catch {}
  let drawn = '';
  const days = () => {
    drawn = today();
    for (const old of document.querySelectorAll('li[data-id] > .day')) old.remove();
    let last = null;
    for (const row of document.querySelectorAll('li[data-id]')) {
      if (row.hidden) continue;
      let day = null;
      try { day = dayLabel(row.querySelector('time').getAttribute('datetime'), Date.now()); } catch {}
      if (!day || day.key === last) continue;
      last = day.key;
      const head = document.createElement('h2');
      head.className = 'day mut'; head.textContent = day.label;
      row.prepend(head);
    }
  };
  days();
  // A page left open over midnight, or on a device that changed time zone: what was today moves under Yesterday without a reload.
  setInterval(() => { if (today() !== drawn) { times(); days(); } }, 30000);
  // With a chip or a search on, the button marks what is shown only, and says so.
  let narrowed = false;
  const shownUnread = () => [...document.querySelectorAll('li.unread')].filter((row) => !row.hidden);
  const count = () => {
    const unread = document.querySelectorAll('li.unread').length;
    $('count').textContent = unread ? unread + ' unread.' : '';
    $('all').hidden = !shownUnread().length;
    $('all').textContent = narrowed ? 'Mark these read' : 'Mark all read';
  };
  const seen = (row) => { row.className = 'read'; row.querySelector('.state').textContent = 'Read'; };
  // Opening one marks it read, then goes to what it is about.
  for (const row of document.querySelectorAll('li[data-id]')) row.querySelector('a').addEventListener('click', (event) => {
    if (row.className !== 'unread' || event.metaKey || event.ctrlKey || event.shiftKey || event.button) { if (row.className === 'unread') { post({ action: 'read', id: row.dataset.id }).catch(() => {}); seen(row); count(); } return; }
    event.preventDefault();
    const href = row.querySelector('a').href, go = () => { location.href = href; };
    seen(row); count();
    post({ action: 'read', id: row.dataset.id }).then(go, go);
  });
  // The time a wait has left before its limit, beside its Go and Stop, kept true every second (gate/waits.mjs).
  if (document.querySelector('[data-left]')) (${leftLive})(document, ${Date.now()}, ${leftText});
  // How many taps of Go, Stop or An hour more began or ended: a reading of the page that crossed one is not used (see follow below).
  let taps = 0;
  // An hour more that the page learned was given elsewhere while it could not be tapped (see follow below) goes in place of coming back.
  const back = (one) => { if (one.dataset.gone) one.remove(); else one.disabled = false; };
  // Go, Stop and An hour more name their entry for a screen reader: renamed together when its text is rewritten.
  const named = (row, text) => { for (const one of row.querySelectorAll('.answer button')) one.setAttribute('aria-label', (one.dataset.answer === 'go' ? 'Go: ' : one.dataset.answer === 'stop' ? 'Stop: ' : 'An hour more: ') + text); };
  // Buttons of a row go: the keyboard focus that was on one of them is put on the entry, not lost to the page.
  const within = (box) => box.contains(document.activeElement);
  const toEntry = (row, held) => { const link = held && row ? row.querySelector('a') : null; if (link && (document.activeElement === document.body || !document.activeElement || !document.activeElement.isConnected)) link.focus(); };
  // Go or Stop for a mission that waits: answered through the person's own harness, and the entry then says what happened.
  for (const button of document.querySelectorAll('button[data-answer]')) button.addEventListener('click', async () => {
    const box = button.parentElement, row = box.closest('li'), buttons = [...box.querySelectorAll('button')], held = within(box);
    $('error').hidden = true; taps++;
    for (const one of buttons) one.disabled = true;
    try {
      const r = await post({ action: button.dataset.answer, id: row.dataset.id });
      if (r.status === 401) { location.href = '/__harness/login?next=%2F'; return; }
      const said = await r.json().catch(() => ({}));
      taps++;
      // The run was removed while the answer was on its way: Go, Stop and An hour more go at once, and the entry says so.
      if (said.over && !said.text) { for (const one of buttons) one.remove(); for (const one of box.querySelectorAll('[data-left]')) one.remove(); box.querySelector('.said').textContent = said.error || 'This run is gone.'; if (said.error === 'This run is gone.') { seen(row); count(); } toEntry(row, held); return; }
      if (!r.ok || !said.text) throw new Error(said.error || '');
      for (const one of buttons) one.remove();
      box.querySelector('.said').textContent = said.text;
      toEntry(row, held);
      // Read once it was dealt with: not while the app must be opened, nor while nothing is known of a Go said elsewhere (the gate keeps it unread).
      if (said.outcome !== 'away' && said.outcome !== 'goSaid') { seen(row); count(); }
    } catch (error) {
      $('error').textContent = error.message || 'The answer did not go through. Try again in a moment.'; $('error').hidden = false;
      for (const one of buttons) back(one);
      // The button that was tapped takes the focus back when it is still there; else the entry does.
      if (held && button.isConnected) button.focus(); else toEntry(row, held);
    }
  });
  // An hour more for a wait with a limit, once per wait: the line beside it then counts to the new limit. Go and Stop stay.
  for (const button of document.querySelectorAll('button[data-more]')) button.addEventListener('click', async () => {
    const box = button.parentElement, row = box.closest('li'), held = within(box);
    $('error').hidden = true; button.disabled = true; taps++;
    try {
      const r = await post({ action: 'more', id: row.dataset.id });
      if (r.status === 401) { location.href = '/__harness/login?next=%2F'; return; }
      const said = await r.json().catch(() => ({}));
      taps++;
      // Go or Stop was answered while this was on its way: the entry keeps what the answer did.
      if (!box.querySelector('button[data-answer]')) return;
      // The wait is over (answered or ended elsewhere since the page was drawn): Go, Stop and An hour more go at once, and the entry says so.
      if (said.over) {
        for (const one of box.querySelectorAll('button')) one.remove();
        for (const one of box.querySelectorAll('[data-left]')) one.remove();
        box.querySelector('.said').textContent = said.text || said.error || 'This wait is over.';
        if (said.outcome || said.error === 'This run is gone.') { seen(row); count(); }
        toEntry(row, held);
        return;
      }
      if (!r.ok || !said.text) throw new Error(said.error || '');
      box.querySelector('.said').textContent = said.text;
      if (said.away) { back(button); if (held && button.isConnected) button.focus(); else toEntry(row, held); return; }
      button.remove();
      toEntry(row, held);
      // An entry that said how many minutes were left names the new limit.
      if (said.body && row.querySelector('.text')) { row.querySelector('.text').textContent = said.body; named(row, said.body); refit(row); }
      const line = box.querySelector('[data-left]');
      if (line && said.limit && said.limit.until) { line.setAttribute('data-until', said.limit.until); if (said.limit.movedAt) line.setAttribute('data-moved', said.limit.movedAt); }
    } catch (error) {
      if (!box.querySelector('button[data-answer]')) return;
      $('error').textContent = error.message || 'The hour more did not go through. Try again in a moment.'; $('error').hidden = false;
      back(button);
      if (held && button.isConnected) button.focus(); else toEntry(row, held);
    }
  });
  // A page left open follows an hour more asked from elsewhere (the run page, another device): at its next reading (every
  // ${FOLLOW_MS / 1000} seconds while it is in front, and when it comes back in front) the line counts to the new limit, the entry shows
  // its rewritten text, and An hour more goes (it can be asked once per wait). A wait answered or ended elsewhere loses Go, Stop and
  // An hour more, and its entry says how it ended. Only while an entry of the page still waits (buttons, or a time left).
  let following = false, rekey = () => {};
  // With a chip or a search on, a row whose title or text was rewritten (here, or by a reading) and that now matches is shown.
  // One that no longer matches stays where it is: nothing goes from under a finger. It is filtered again when the box or a chip is touched.
  let refit = () => {};
  // The same wait told once more ("A mission wait ends soon" in place of "A mission waits for you"): the row becomes the entry of now,
  // with its id (what opening it and Mark read name), its title, its time, and unread as a new notice is.
  const renew = (row, item) => {
    const was = row.dataset.id, title = row.querySelector('.what b'), time = row.querySelector('time'), at = new Date(item.at);
    row.dataset.id = item.id; rekey(was, item.id);
    if (title && typeof item.title === 'string' && item.title) title.textContent = item.title;
    // Its text too, also when its wait is over by now (the follow below writes the text of a wait that is still open only).
    const text = row.querySelector('.text');
    if (text && typeof item.body === 'string' && item.body && text.textContent !== item.body) { text.textContent = item.body; named(row, item.body); }
    refit(row);
    row.className = item.read === true ? 'read' : 'unread'; row.querySelector('.state').textContent = item.read === true ? 'Read' : 'Unread';
    if (time && !isNaN(at)) { time.setAttribute('datetime', at.toISOString()); try { time.textContent = at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch {} }
    // Told on a later day than rows above it (a wait of yesterday told once more today): it goes up to the entries of its day, as a reload
    // shows it, so that each day keeps one heading. On the same day it stays where it is. The keyboard focus it held stays with it.
    try {
      const dayOf = (one) => dayLabel(one.querySelector('time').getAttribute('datetime'), Date.now()).key;
      const mine = dayOf(row), older = [...row.parentElement.querySelectorAll('li[data-id]')].find((one) => one === row || dayOf(one) < mine);
      if (older && older !== row) { const held = row.contains(document.activeElement) ? document.activeElement : null; older.before(row); if (held) held.focus(); }
    } catch {}
    count(); days();
  };
  // A wait that is over: Go, Stop, An hour more and the time left go, and the entry says how it ended.
  const end = (row, box, text) => {
    const held = within(box);
    for (const one of box.querySelectorAll('button, [data-left], [data-left-unknown]')) one.remove();
    box.querySelector('.said').textContent = text;
    toEntry(row, held);
  };
  const WAITS = 'button[data-answer], [data-left], [data-left-unknown]';
  const follow = async () => {
    if (following || document.hidden || !document.querySelector('.answer ' + WAITS)) return;
    following = true;
    // A reading that does not come back (a phone that changed network) is given up before the next one is due.
    const stop = typeof AbortController === 'function' ? new AbortController() : null, giveUp = setTimeout(() => { if (stop) stop.abort(); }, ${FOLLOW_MS * 3 / 4});
    try {
      const before = taps;
      const r = await fetch('/__harness/api/inbox', { headers: { 'x-harness': '1', 'x-harness-waits': '1' }, signal: stop ? stop.signal : undefined });
      const got = r.ok ? await r.json().catch(() => ({})) : {};
      // Go, Stop or An hour more was tapped meanwhile: this reading may be older than what the tap wrote. The next one says.
      const whole = r.ok && Array.isArray(got.items) && taps === before;
      if (!whole) got.items = [];
      const rows = {}, has = (id) => Object.prototype.hasOwnProperty.call(rows, id), found = [];
      for (const row of document.querySelectorAll('li[data-id]')) rows[row.dataset.id] = row;
      for (const item of got.items) {
        let row = item && has(item.id) ? rows[item.id] : null;
        if (!row && item && Array.isArray(item.was)) {
          const old = item.was.find((id) => typeof id === 'string' && has(id) && found.indexOf(rows[id]) < 0);
          if (old !== undefined && typeof item.id === 'string' && item.id) { row = rows[old]; renew(row, item); }
        }
        const box = row && row.querySelector('.answer');
        if (row) found.push(row);
        if (!box || !item.wait || !box.querySelector(WAITS)) continue;
        if (typeof item.ended === 'string' && item.ended) {
          // A tap of this row that is on its way says by itself what came of it.
          if (box.querySelector('button[disabled]')) continue;
          end(row, box, item.ended);
          // Read or unread as the inbox has it now: read once it was answered, unread when it ended by itself.
          if (item.read === true) seen(row);
          count();
          continue;
        }
        const line = box.querySelector('[data-left]');
        if (!line || item.outcome) continue;
        const text = row.querySelector('.text');
        if (text && typeof item.body === 'string' && item.body && text.textContent !== item.body) {
          text.textContent = item.body;
          named(row, item.body);
          refit(row);
        }
        const until = Date.parse((item.wait.limit || {}).until || ''), had = Date.parse(line.getAttribute('data-until') || '');
        // When the limit was moved by an hour, here or elsewhere: the line says it (leftLive in gate/waits.mjs).
        const movedAt = Date.parse((item.wait.limit || {}).movedAt || '');
        if (isFinite(until) && isFinite(had) && until >= had && isFinite(movedAt)) line.setAttribute('data-moved', new Date(movedAt).toISOString());
        if (!isFinite(until) || !isFinite(had) || !(until > had)) continue;
        line.setAttribute('data-until', new Date(until).toISOString());
        // The hour was given elsewhere: there is none left to ask for. A tap of this page that is on its way says so by itself.
        const more = row.querySelector('button[data-more]');
        const held = more && document.activeElement === more;
        if (more && !more.disabled) { more.remove(); toEntry(row, held); } else if (more) more.dataset.gone = '1';
      }
      // A row that still waits and whose entry the inbox no longer has (a later wait of the same run took its place): that wait is over.
      // The sentence comes with the reading, as the others do.
      if (whole && typeof got.over === 'string' && got.over) for (const id of Object.keys(rows)) {
        const row = rows[id], box = row.querySelector('.answer');
        if (found.indexOf(row) < 0 && box && box.querySelector(WAITS) && !box.querySelector('button[disabled]')) end(row, box, got.over);
      }
    } catch {}
    clearTimeout(giveUp);
    following = false;
  };
  setInterval(follow, ${FOLLOW_MS});
  document.addEventListener('visibilitychange', follow);
  $('all').addEventListener('click', async () => {
    $('error').hidden = true; $('all').disabled = true;
    try {
      // What is hidden by the chip or the search stays unread: only the entries shown are named. Without one, the
      // entries of the page are named: what was told since it was drawn was never shown, and stays unread.
      const rows = narrowed ? shownUnread() : [...document.querySelectorAll('li.unread')];
      const r = await post({ action: 'readAll', ids: rows.map((row) => row.dataset.id) });
      if (r.status === 401) { location.href = '/__harness/login?next=%2F'; return; }
      if (!r.ok) throw new Error('refused');
      for (const row of rows) seen(row);
      count();
    } catch { $('error').textContent = 'The notifications could not be marked read. Try again in a moment.'; $('error').hidden = false; }
    $('all').disabled = false;
  });
  // The chips and the search box: done here, on the entries the page has, and kept in the address so a reload shows the same.
  if ($('kinds')) {
    const { kinds, groups } = JSON.parse($('kinds').textContent), chips = [...document.querySelectorAll('.filter [data-kind]')], list = document.querySelector('ul[aria-label="Notifications"]');
    const groupOf = (kind) => Object.keys(groups).find((name) => groups[name].includes(kind)) || 'harness';
    // A row that became the entry of now (see renew) keeps its kind under its new id, for the chips.
    rekey = (was, id) => { if (Object.prototype.hasOwnProperty.call(kinds, was)) Object.defineProperty(kinds, id, { value: kinds[was], enumerable: true, writable: true, configurable: true }); };
    const asked = new URLSearchParams(location.search);
    let kind = chips.some((chip) => chip.dataset.kind === asked.get('kind')) ? asked.get('kind') : 'all';
    $('q').value = (asked.get('q') || '').slice(0, 100);
    const fits = (row, words) => {
      const text = ((row.querySelector('.what b') || {}).textContent || '') + ' ' + ((row.querySelector('.text') || {}).textContent || '');
      return (kind === 'all' || groupOf(kinds[row.dataset.id]) === kind) && (!words || text.toLowerCase().includes(words));
    };
    refit = (row) => {
      if (!row.hidden || !fits(row, $('q').value.trim().toLowerCase())) return;
      row.hidden = false; list.hidden = false; $('none').hidden = true;
      count(); days();
    };
    const show = (keep) => {
      const words = $('q').value.trim().toLowerCase();
      let shown = 0;
      for (const row of list.querySelectorAll('li[data-id]')) {
        row.hidden = !fits(row, words);
        if (!row.hidden) shown++;
      }
      for (const chip of chips) chip.setAttribute('aria-pressed', String(chip.dataset.kind === kind));
      list.hidden = !shown; $('none').hidden = shown > 0;
      narrowed = kind !== 'all' || !!words; count();
      days();
      if (!keep) return;
      const next = new URLSearchParams(location.search);
      next.delete('kind'); next.delete('q');
      if (kind !== 'all') next.set('kind', kind);
      if (words) next.set('q', $('q').value.trim());
      try { history.replaceState(null, '', location.pathname + (String(next) ? '?' + next : '')); } catch {}
    };
    for (const chip of chips) chip.addEventListener('click', () => { kind = chip.dataset.kind; show(true); });
    $('q').addEventListener('input', () => show(true));
    $('clear').addEventListener('click', () => { kind = 'all'; $('q').value = ''; show(true); });
    show(false);
  }
  // Quiet for a while: pushes are silenced for a few hours, never without an end. It ends by itself, also on this page.
  if ($('quiet')) {
    let timer = null;
    // The clock of this device may be wrong by more than a moment: "until" is then read against the time
    // the gate gave with it (the page, or the date of an answer), and shown as this clock will say it.
    const skewOf = (told) => { const by = Date.parse(told || '') - Date.now(); return isNaN(by) ? null : Math.abs(by) > 30000 ? by : 0; };
    let skew = skewOf($('quiet').dataset.now) || 0;
    const draw = (until) => {
      const at = new Date(Date.parse(until || '') - skew), on = !isNaN(at) && at > Date.now();
      clearTimeout(timer);
      $('quiet-on').hidden = !on; $('quiet-off').hidden = on;
      if (!on) return;
      $('quiet-until').setAttribute('datetime', at.toISOString());
      try { $('quiet-until').textContent = at.toLocaleTimeString(undefined, { timeStyle: 'short' }); } catch { $('quiet-until').textContent = at.toISOString().slice(11, 16) + ' UTC'; }
      timer = setTimeout(() => draw(''), Math.min(at - Date.now() + 500, 2147483647));
    };
    const ask = async (hours) => {
      $('error').hidden = true;
      const buttons = $('quiet').querySelectorAll('button');
      for (const button of buttons) button.disabled = true;
      try {
        const r = await post({ action: 'quiet', hours });
        if (r.status === 401) { location.href = '/__harness/login?next=%2F'; return; }
        if (!r.ok) throw new Error('refused');
        skew = skewOf(r.headers.get('date')) ?? skew;
        draw(((await r.json()).quiet || {}).until);
      } catch { $('error').textContent = hours ? 'Quiet could not be turned on. Try again in a moment.' : 'Notifications could not be resumed. Try again in a moment.'; $('error').hidden = false; }
      for (const button of buttons) button.disabled = false;
    };
    for (const button of $('quiet').querySelectorAll('[data-hours]')) button.addEventListener('click', () => ask(Number(button.dataset.hours)));
    $('resume').addEventListener('click', () => ask(0));
    draw($('quiet').dataset.until);
  }
})();</script>`, INBOX_CSS);
}
