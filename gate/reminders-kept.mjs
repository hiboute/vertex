/**
 * Reminders to come, kept by the gate so that one reaches the person when
 * their dsh is not running.
 *
 * A reminder lives in the person's workbench (workbench/reminders.js), and the
 * gate hears of a due one by reading the feed of their dsh. A dsh that stopped
 * (nobody used it for a while, or the harness restarted) says nothing: the
 * reminder was told late, at the person's next visit. So each reading of a
 * feed also gives the reminders that are still to come (`ahead`), and this
 * module keeps the last list per person on the data volume
 * (`reminders-ahead.json` beside the push devices). While their dsh is not
 * running, the gate's own tick (gate/push.mjs) tells the ones that came due.
 * No dsh is ever started for this.
 *
 * What is kept of a reminder: the id its notice carries, the chat, the title
 * of the chat and the time. Never the note, never a text of the chat.
 *
 * Told once: a notice carries the same id whether it is told from here or
 * from the feed, and what was told from here is remembered (`told`), so the
 * first reading of a dsh that is back does not tell it again, even when the
 * person's inbox no longer keeps it. A reminder counts as told only once the
 * person was told (`mark`, after the announce returned): one whose telling
 * failed stays in the list and is tried at the next tick.
 *
 * A repeating reminder: its entry also holds how it repeats, its zone and its
 * anchor. Each time of the series is told under the id the feed would give
 * that same time (`reminder:<id>:<minutes in base 36>`, see `dueNotices` in
 * workbench/reminders.js), then the entry moves to the next time. After a
 * long silence only the last time is told, as the feed does. A time the person
 * moved the reminder away from (`skip`, "instead of this time") is not told. The file stays
 * small: one entry per reminder, and one remembered tag per reminder.
 *
 * Someone who leaves the harness: what was kept for them goes at once
 * (`forget`, called where an admin removes a person). A reminder is never told
 * for a login the gate does not know (`only` in `due`), and the record of such
 * a login goes at the next tick, a few at a time. When the gate can not say
 * whether a login is known (`only` throws: the list of people could not be
 * read), nothing is told and nothing is removed for it.
 *
 * Done and In an hour, pressed on the notification of a reminder while the
 * person's dsh is not running (`act`): no dsh is started for it. The gate
 * knows which reminders are due (`due` of a record: the tags the last feed
 * named, and those told from here since), so a notice it does not know, or one
 * of a time that is over, is left to the dsh. What was pressed is applied to
 * what is kept (In an hour: the reminder is told again from here an hour
 * later) and kept in `acts`. When their dsh runs again, the acts are handed to
 * it before its feed is read (`deliver`), by the routes a page uses, with the
 * same care as the worker: a reminder that is no longer due at the time the
 * notification told is left as it is.
 *
 * An In an hour the dsh took: the reminder is then at that hour for the dsh, and
 * its first notice may still show on a device. Which hour it became is
 * remembered (`handed`: the tag of that hour and the tag of the first notice,
 * a few per person, for a week), so that Done or In an hour on the first
 * notice, once that hour is due and the dsh away again, is taken for it as when
 * the In an hour was never handed over. Before that hour too (the dsh stopped
 * again in between): the hour is then still kept in `ahead`, Done ends it there
 * and In an hour moves it, and the act waits for the dsh, which is not started.
 * An In an hour pressed on a notice told from here in between (the notice of an
 * earlier hour) is remembered with it (`via`, one tag more on the same entry),
 * so that this middle notice is known as the same time after the dsh took it.
 */
import { redact } from '../lib/store.js';
// Pure functions of time (the module needs nothing of dsh): the same ones the feed names a time with.
import { lastTime, nextTime, repeatOf, skipOf, zoneOf } from '../workbench/reminders.js';
import { createKept } from './kept.mjs';

export const AHEAD_MAX = 50, TOLD_MAX = 100, TOLD_DAYS = 30;
// The due reminders remembered per person, the acts kept for their dsh, and for how long an act waits for it.
export const DUE_MAX = 50, ACTS_MAX = 20, ACT_DAYS = 7;
// The hours an In an hour became once the dsh took it, remembered per person (`handed`), for as long as an act.
export const HANDED_MAX = 20;
/** "In an hour" on a notification: how much later. */
export const LATER_MS = 3_600_000;
// One tick tells this many reminders of one person at most; the others follow at the next ticks.
const AT_ONCE = 5;
// One tick forgets the records of this many logins the gate does not know at most; the others follow at the next ticks.
export const FORGET_AT_ONCE = 20;
const MAX_PEOPLE = 2000;
const SESSION = /^[\w.:-]{1,160}$/, ID = /^reminder:[\w.:-]{1,51}$/;
const line = (value, max) => { const text = redact(String(value ?? '').replace(/\s+/g, ' ').trim()); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };

// A series is read only when its anchor is a date of this century and not far ahead.
const SERIES_FROM = Date.UTC(2000, 0, 1), SERIES_AHEAD = 2 * 366 * 86_400_000;
/** What names one reminder whatever its time: its tag without the minutes. A tag with no minutes is its own name. */
const nameOf = (tag) => (tag.lastIndexOf(':') > 'reminder:'.length ? tag.slice(0, tag.lastIndexOf(':')) : tag);
/** The tag of the time `ms` of the reminder this tag is of. */
const tagAt = (tag, ms) => `${nameOf(tag)}:${Math.floor(ms / 60_000).toString(36)}`;
/** The time an entry is at: its own, or for a series left due the last time of it. */
const timeOf = (entry, at) => (entry.repeat ? Math.max(Date.parse(entry.dueAt), lastTime(entry, at) ?? 0) : Date.parse(entry.dueAt));
/** A series after one of its times was dealt with: at its next time, named for it. A reminder that does not repeat is over (null). */
const moved = (entry, at) => { if (!entry.repeat) return null; const next = nextTime(entry, at); return {...entry, id: tagAt(entry.id, next), dueAt: new Date(next).toISOString()}; };
/** The reminder a tag names and the minute of its time, as the workbench writes them: `reminder:<id>:<minutes in base 36>`. */
const partsOf = (tag) => /^reminder:([^:]{1,40}):([0-9a-z]{1,12})$/.exec(String(tag ?? ''));
/** A due reminder as it is remembered: the tag of its notice, the chat and the title. Null when it does not look like one. */
const dueOne = (item) => (item && typeof item.id === 'string' && ID.test(item.id) && partsOf(item.id) && typeof item.sessionId === 'string' && SESSION.test(item.sessionId) ? {id: item.id, sessionId: item.sessionId, title: line(item.title || 'Reminder', 90)} : null);
// Which entry a notice given by `due` came from, for `mark`.
const origin = new WeakMap();

/**
 * One reminder of a feed as it is kept, or null when it does not look like one.
 * `repeat`, `zone` and `anchor` are kept only when all three can be read and the id names the
 * minute of the time: anything else is a reminder told once.
 */
function entryOf(item, at = Date.now()) {
  if (!item || typeof item.id !== 'string' || !ID.test(item.id) || typeof item.sessionId !== 'string' || !SESSION.test(item.sessionId)) return null;
  const due = typeof item.dueAt === 'string' && item.dueAt.length <= 40 ? Date.parse(item.dueAt) : NaN;
  if (!Number.isFinite(due)) return null;
  const entry = {id: item.id, sessionId: item.sessionId, title: line(item.title || 'Reminder', 90), dueAt: new Date(due).toISOString()};
  const repeat = repeatOf(item), anchor = typeof item.anchor === 'string' && item.anchor.length <= 40 ? Date.parse(item.anchor) : NaN;
  const sane = (ms) => Number.isFinite(ms) && ms >= SERIES_FROM && ms <= at + SERIES_AHEAD;
  if (repeat && typeof item.zone === 'string' && zoneOf(item.zone) === item.zone && sane(anchor) && sane(due) && item.id === tagAt(item.id, due)) Object.assign(entry, {repeat, zone: item.zone, anchor: new Date(anchor).toISOString(), ...(sane(skipOf(item)) ? {skip: new Date(skipOf(item)).toISOString()} : {})});
  return entry;
}

/**
 * @param storagePath - the JSON file.
 * @param maxLateMs - a reminder due longer ago than this while the dsh was away is left for the
 *   dsh to tell when it is back (it then says "due 3 days ago" on Today), not told from here.
 * @returns `{keep, due, mark, tell, act, acts, deliver, forget, told, list, idle}`; `key` is the owner of gate/push.mjs.
 */
export function createRemindersKept({storagePath, now = () => Date.now(), maxLateMs = 7 * 86_400_000, log = () => {}}) {
  if (!storagePath) throw new Error('Reminders storagePath is required.');
  const kept = createKept(storagePath, () => ({version: 1, people: {}}), {log});
  if (!kept.data.people || typeof kept.data.people !== 'object' || Array.isArray(kept.data.people)) kept.data.people = {};
  const people = kept.data.people;
  // Whether the last call of `due` could not say who is still of the harness.
  let unread = false;
  // A key can be a name every object has (`constructor`): own entries only.
  const record = (key) => (Object.hasOwn(people, String(key)) && people[String(key)] && typeof people[String(key)] === 'object' ? people[String(key)] : null);
  const aheadOf = (person) => (Array.isArray(person?.ahead) ? person.ahead.map((item) => entryOf(item, now())).filter(Boolean) : []);
  /** What was told from here and is still remembered: `[{tag, at}]`, oldest first. */
  const toldOf = (person) => (Array.isArray(person?.told) ? person.told.filter((item) => item && typeof item.tag === 'string' && now() - (Date.parse(item.at) || 0) < TOLD_DAYS * 86_400_000) : []);
  /** The reminders that are due for a person, as far as the gate knows: `[{id, sessionId, title}]`, `id` being the tag of the notice. */
  const dueOf = (person) => (Array.isArray(person?.due) ? person.due.map(dueOne).filter(Boolean) : []);
  /** What was pressed on a notification and waits for the person's dsh: `[{act, tag, from, at, until?, sessionId?, title?}]`, oldest first. */
  const actsOf = (person) => (Array.isArray(person?.acts) ? person.acts.filter((item) => item && (item.act === 'done' || item.act === 'later') && partsOf(item.tag) && partsOf(item.from) && now() - (Date.parse(item.at) || 0) < ACT_DAYS * 86_400_000 && (item.act === 'done' || Number.isFinite(Date.parse(item.until)))) : []);
  /**
   * The hours an In an hour became once the dsh took it: `[{tag, of, at, via?}]`, `tag` of the hour, `of` the notice it was pressed for
   * as the dsh named it. `via`: the notice it was pressed on, when that is one told from here between the two (a tag that is not one, is left out).
   */
  const between = (item) => { const minute = (one) => parseInt(partsOf(one)?.[2] ?? '', 36); return Boolean(partsOf(item.via)) && nameOf(item.via) === nameOf(item.tag) && minute(item.via) > minute(item.of) && minute(item.via) < minute(item.tag); };
  const handedOf = (person) => (Array.isArray(person?.handed) ? person.handed.filter((item) => item && partsOf(item.tag) && partsOf(item.of) && item.tag !== item.of && nameOf(item.tag) === nameOf(item.of) && now() - (Date.parse(item.at) || 0) < ACT_DAYS * 86_400_000)
    .map((item) => { if (item.via === undefined || between(item)) return item; const {via: _via, ...rest} = item; return rest; }) : []);
  /** The reminder an act of In an hour is told as, an hour later, while it waits for the dsh. Null when the series tells first. */
  const laterEntry = (item) => (item.act === 'later' && item.alone === true ? entryOf({id: tagAt(item.tag, Date.parse(item.until)), sessionId: item.sessionId, title: item.title, dueAt: item.until}, now()) : null);
  // `more` gives the due reminders and the acts when they change; left out, they stay as they are.
  const put = (key, login, ahead, told, more = {}) => {
    const before = record(key), due = more.due ?? dueOf(before), acts = more.acts ?? actsOf(before), handed = (more.handed ?? handedOf(before)).slice(-HANDED_MAX);
    if (!ahead.length && !told.length && !due.length && !acts.length) { delete people[String(key)]; return; }
    Object.defineProperty(people, String(key), {value: {login: String(login ?? '').slice(0, 100), ahead, told, ...(due.length ? {due} : {}), ...(acts.length ? {acts} : {}), ...(handed.length ? {handed} : {}), at: new Date(now()).toISOString()}, enumerable: true, writable: true, configurable: true});
    // Bounded in all: the records nobody touched for the longest go first.
    const keys = Object.keys(people);
    if (keys.length > MAX_PEOPLE) for (const old of keys.sort((a, b) => String(people[a]?.at).localeCompare(String(people[b]?.at))).slice(0, keys.length - MAX_PEOPLE)) delete people[old];
  };

  // A file of a gate from before `of` was kept (see `mark`): a notice told from here an hour after In an hour does not say which
  // notice it stands for. The In an hour that still waits says it (the notice it was pressed on, or the notice of its hour, when
  // the dsh names the reminder by an earlier time), and it is written with the next change. Done once, when the gate starts.
  for (const key of Object.keys(people)) {
    const person = record(key), waiting = actsOf(person).filter((item) => item.act === 'later'), minute = (one) => parseInt(partsOf(one)?.[2] ?? '', 36);
    for (const item of toldOf(person)) {
      if (item.of !== undefined || !partsOf(item.tag)) continue;
      const from = waiting.find((one) => nameOf(one.from) === nameOf(item.tag) && minute(one.from) < minute(item.tag) && (one.tag === item.tag || tagAt(one.tag, Date.parse(one.until)) === item.tag))?.from;
      if (from) item.of = from;
    }
  }

  const api = {
    /**
     * One reading of a person's feed: its reminders to come take the place of the list kept for them.
     * A feed that names none (or comes from a workbench that does not list them) empties it.
     * Nothing is written when the list is the one already kept.
     */
    keep(key, login, feed) {
      const ids = new Set(), ahead = (Array.isArray(feed?.ahead) ? feed.ahead : []).map((item) => entryOf(item, now())).filter((item) => item && !ids.has(item.id) && Boolean(ids.add(item.id))).slice(0, AHEAD_MAX);
      const person = record(key), told = toldOf(person);
      // The reminders this feed says are due: Done and In an hour are taken for these while the dsh is away (`act`).
      const tags = new Set(), due = (Array.isArray(feed?.reminders) ? feed.reminders : []).map(dueOne).filter((item) => item && !tags.has(item.id) && Boolean(tags.add(item.id))).slice(0, DUE_MAX);
      // An In an hour that still waits for this dsh: the feed does not know it yet, and it is kept to be told.
      for (const entry of actsOf(person).map(laterEntry)) if (entry && !ids.has(entry.id) && Boolean(ids.add(entry.id))) ahead.push(entry);
      if (!person && !ahead.length && !due.length) return;
      if (person && JSON.stringify([person.ahead, person.told, person.login, person.due ?? []]) === JSON.stringify([ahead, told, String(login ?? '').slice(0, 100), due])) return;
      put(key, login, ahead, told, {due});
      kept.save();
    },
    /**
     * The reminders that came due for the people whose dsh is not running, as notices to tell now.
     * A notice stays due until `mark` says its person was told. What is due and not news (too late,
     * or told already) leaves the list here, or moves to its next time when it repeats.
     * @param here - the keys of the people whose dsh is running: their feed tells them.
     * @param only - `(login) => boolean`: is this still someone of the harness. The others are never told, and
     *   are forgotten (`FORGET_AT_ONCE` of them at each call). When it throws (the people could not be read),
     *   that person is neither told nor forgotten: they are asked about again at the next call.
     * @returns `[{key, login, notices}]`.
     */
    due(here = new Set(), {only = () => true} = {}) {
      const out = [];
      let changed = false, gone = 0, unsure = 0, sure = 0;
      for (const key of Object.keys(people)) {
        if (here.has(key)) continue;
        const person = record(key), login = String(person?.login ?? '');
        if (!login) { delete people[key]; changed = true; continue; }
        let member;
        try { member = Boolean(only(login)); sure++; } catch { unsure++; continue; }
        if (!member) { if (gone < FORGET_AT_ONCE) { delete people[key]; gone++; changed = true; } continue; }
        const ahead = aheadOf(person), told = toldOf(person), known = new Set(told.map((item) => item.tag));
        const ready = ahead.filter((item) => Date.parse(item.dueAt) <= now()).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt)).slice(0, AT_ONCE);
        if (!ready.length) continue;
        const notices = [], over = new Set();
        for (const item of ready) {
          // A series left due is at its last time: that one is told, under the id the feed gives it.
          const time = timeOf(item, now()), tag = item.repeat ? tagAt(item.id, time) : item.id;
          // Too late to be news: left out here, and the dsh tells it when it is back.
          if (now() - time > maxLateMs || known.has(tag)) { over.add(item); continue; }
          const notice = {kind: 'reminder', title: item.title, body: 'You asked to be reminded of this chat.', tag, sessionId: item.sessionId};
          origin.set(notice, item.id);
          notices.push(notice);
        }
        if (over.size) { put(key, login, ahead.map((item) => (over.has(item) ? moved(item, now()) : item)).filter(Boolean), told); changed = true; }
        if (notices.length) out.push({key, login, notices});
      }
      // Said once for a stretch of calls, not at each tick: a list that stays unread would fill the log.
      if (unsure && !unread) log(`reminders: the people of the harness could not be read for ${unsure} kept list(s): nothing told, nothing removed`);
      else if (unread && !unsure && sure) log('reminders: the people of the harness can be read again');
      if (unsure || sure) unread = unsure > 0;
      if (changed) kept.save();
      return out;
    },
    /**
     * This person left the harness: everything kept for their login goes (their times to come and
     * what was told), so nothing is told to them, nor to someone who takes that login later.
     * @returns how many records went.
     */
    forget(login) {
      const name = String(login ?? '').toLowerCase();
      if (!name) return 0;
      let count = 0;
      for (const key of Object.keys(people)) if (String(record(key)?.login ?? '').toLowerCase() === name) { delete people[key]; count++; }
      if (count) kept.save();
      return count;
    },
    /**
     * These notices of `due` reached their person: each is remembered as told, and its reminder
     * leaves the list, or moves to its next time when it repeats. One tag is remembered per
     * reminder: the feed only ever names the last time of a series.
     */
    mark(key, notices) {
      const person = record(key), given = (Array.isArray(notices) ? notices : []).filter((notice) => origin.has(notice));
      if (!person || !given.length) return;
      const ids = new Set(given.map((notice) => origin.get(notice))), names = new Set(given.map((notice) => nameOf(notice.tag))), stamp = new Date(now()).toISOString();
      // An In an hour that waits for the dsh: the dsh still names the reminder by the time it was first told at (`from`).
      // That tag stays told, and the notice told now says which one it stands for (`of`), for a button pressed on it later.
      const waiting = actsOf(person), froms = new Set(waiting.map((item) => item.from)), ofTag = (tag) => waiting.find((item) => item.act === 'later' && tagAt(item.tag, Date.parse(item.until)) === tag)?.from;
      put(key, person.login, aheadOf(person).map((item) => (ids.has(item.id) ? moved(item, now()) : item)).filter(Boolean),
        [...toldOf(person).filter((item) => !names.has(nameOf(item.tag)) || froms.has(item.tag)), ...given.map((notice) => ({tag: notice.tag, at: stamp, ...(ofTag(notice.tag) ? {of: ofTag(notice.tag)} : {})}))].slice(-TOLD_MAX),
        // Told from here: it is due now, under this tag (the last time of a series takes the place of the one before).
        {due: [...dueOf(person).filter((item) => !names.has(nameOf(item.id))), ...given.map((notice) => dueOne({id: notice.tag, sessionId: notice.sessionId, title: notice.title})).filter(Boolean)].slice(-DUE_MAX)});
      kept.save();
    },
    /**
     * Done or In an hour, pressed on the notification `tag` while the person's dsh is not running.
     * Taken only for a reminder the gate knows to be due under that tag. Done: nothing more is told of
     * this time. In an hour: it is told again from here an hour later, unless the next time of its
     * series comes first. The act is kept for the dsh (`deliver`). Pressed again, nothing changes,
     * except Done after In an hour: Done wins, the reminder is done and is not told again an hour later.
     * @returns `{act, tag, until?, closes?, also?}` when it was taken (or was taken before), null when it is for the dsh to answer.
     *   `{stale: true}` for an old notice of a reminder that is due again at a newer time: nothing is taken, the app is to be opened.
     */
    act(key, login, {act, tag} = {}) {
      const person = record(key), named = partsOf(tag);
      if (!person || !named || (act !== 'done' && act !== 'later')) return null;
      const acts = actsOf(person), name = nameOf(tag);
      // An old notice of a reminder that is due again at a newer time (a series whose next time was told since, or that the
      // last feed named): nothing is done to the newer time and nothing is kept, the app shows which time is due (`stale`).
      // The notice an In an hour led to is of the same time as the first one (`of`): never stale against it.
      // The same for the hour an In an hour became once the dsh took it (`handed`): it is the time of the first notice, later.
      const handed = handedOf(person), back = (one) => api.of(key, one) ?? handed.find((item) => item.tag === one)?.of ?? handed.find((item) => item.via === one)?.of;
      const minute = (one) => parseInt(partsOf(one)?.[2] ?? '', 36), root = (one) => { for (let n = 0, to; n < 4 && (to = back(one)); n++) one = to; return one; };
      const newer = dueOf(person).find((item) => nameOf(item.id) === name && minute(root(item.id)) > minute(root(tag)));
      // Unless that newer time was dealt with here since (Done or In an hour taken on its notice, kept for the dsh): it is
      // not due for the person now, so there is nothing to show and nothing to do. Answered as dealt with, nothing is written.
      // The same when Done ended a newer time here and nothing of it is due any more (Done after its In an hour was told).
      // (An act taken on the first notice of an hour the dsh took is kept under that notice, for the hour the dsh names: `from`.)
      const dealt = acts.find((item) => (newer ? item.tag === newer.id || item.from === newer.id : nameOf(item.from) === name && minute(root(item.from)) > minute(root(tag))));
      if (newer || dealt) return dealt ? {act: dealt.act, tag} : {stale: true};
      // The same when the In an hour of a newer time was taken by the dsh since (`handed`) and its hour is still to come
      // (kept in `ahead` under that hour): the reminder is not due for the person now. Nothing is written.
      if (handed.some((item) => nameOf(item.tag) === name && minute(root(item.of)) > minute(root(tag)) && aheadOf(person).some((one) => one.id === item.tag))) return {act: 'later', tag};
      // The same notification again (a second press, or the same notice on another device): dealt with already.
      // Or the notice an In an hour led to, when Done was pressed since on the first one: that reminder is done.
      const alias = api.of(key, tag), again = acts.find((item) => item.tag === tag || item.from === tag) ?? acts.find((item) => item.act === 'done' && alias && item.from === alias)
        // Or the first notice of a reminder whose In an hour the dsh took, when Done was pressed since on the notice of that hour.
        ?? acts.find((item) => item.act === 'done' && handed.some((one) => one.tag === item.from) && root(item.from) === root(tag))
        // Or Done on another notice of that same time, after In an hour was taken on one of them: Done wins, as below.
        // In an hour on another notice of it, while the hour of that In an hour is still to come: taken already, nothing changes.
        ?? acts.find((item) => item.act === 'later' && (act === 'done' || Date.parse(item.until) > now()) && handed.some((one) => one.tag === item.from) && root(item.from) === root(tag));
      // Done on a reminder whose In an hour the dsh took, snoozed again since from its first notice: the notice of the hour
      // the dsh took was told too, and is of the reminder that is done now (`also`, for the inbox, beside `closes`).
      // And the notice told from here between the two, on which an In an hour the dsh took was pressed (`via`).
      const alsoOf = (but) => { const tags = [...new Set([...toldOf(person).map((item) => item.tag).filter((one) => handed.some((item) => item.tag === one)), ...handed.map((item) => item.via).filter(Boolean)])].filter((one) => one !== tag && one !== but && root(one) === root(tag)); return tags.length ? {also: tags} : {}; };
      // Done after In an hour (the notice still shows on a second device): Done wins. The reminder is done for the
      // dsh, and nothing is told an hour later from here. In an hour after Done changes nothing.
      if (again && again.act === 'later' && act === 'done') {
        const hour = tagAt(again.tag, Date.parse(again.until)), entry = laterEntry(again), stamp = new Date(now()).toISOString();
        put(key, login ?? person.login, aheadOf(person).filter((item) => !entry || item.id !== entry.id), toldOf(person),
          {due: dueOf(person).filter((item) => item.id !== hour), acts: acts.map((item) => (item === again ? {act: 'done', tag: again.tag, from: again.from, at: stamp} : item))});
        kept.save();
        // The notice of that hour, when it was told from here: it is of a reminder that is done (`closes`, for the inbox).
        return {act: 'done', tag, ...(hour !== tag && api.told(key, hour) ? {closes: hour} : {}), ...alsoOf(hour)};
      }
      if (again) return {act: again.act, tag, ...(again.until ? {until: again.until} : {})};
      // Or the notice an In an hour led to, told from here, when the dsh still has the reminder due at its first time (`of`).
      const mine0 = dueOf(person).find((item) => item.id === tag) ?? dueOf(person).find((item) => item.id === api.of(key, tag));
      // Or the first notice of a reminder whose In an hour the dsh took since: it is due at that hour, the tag the dsh names it by.
      const later = mine0 ? null : dueOf(person).find((item) => handed.some((one) => one.tag === item.id) && root(item.id) === root(tag));
      // Or a notice of a reminder whose In an hour the dsh took, while that hour is still to come (kept in `ahead` under that hour,
      // as the last feed of the dsh named it): the reminder is at that hour for the dsh. Done ends it here (that hour is not told),
      // In an hour moves it, and the act waits for the dsh under the tag of that hour.
      const coming = mine0 || later ? null : aheadOf(person).find((entry) => handed.some((one) => one.tag === entry.id && root(one.tag) === root(tag)));
      const known = mine0 ?? later ?? (coming ? dueOne(coming) : null);
      if (!known) return null;
      // Pressed on the notice an earlier In an hour led to: one act for the dsh, of the time it knows the reminder at.
      const first = acts.find((item) => item.act === 'later' && tagAt(item.tag, Date.parse(item.until)) === tag), stamp = new Date(now()).toISOString();
      // (The hour that was still to come leaves the list: a series is then at the time that follows it.)
      const ahead = aheadOf(person).map((item) => (coming && item.id === coming.id ? moved(item, Date.parse(item.dueAt)) : item)).filter((item) => item && (item.repeat || nameOf(item.id) !== name)), series = ahead.find((item) => item.repeat && nameOf(item.id) === name);
      const until = new Date(now() + LATER_MS).toISOString();
      // A series tells its next time by itself: an hour later is told only when that comes before it.
      const alone = act === 'later' && (!series || Date.parse(until) < Date.parse(series.dueAt));
      const mine = {act, tag, from: first?.from ?? known.id, at: stamp, ...(act === 'later' ? {until, alone, sessionId: known.sessionId, title: known.title} : {})};
      const entry = laterEntry(mine);
      // The tag the dsh names it by counts as told: its first reading does not tell it again.
      const told = toldOf(person);
      put(key, login ?? person.login, entry ? [...ahead, entry].slice(-AHEAD_MAX) : ahead, told.some((item) => item.tag === mine.from) ? told : [...told, {tag: mine.from, at: stamp}].slice(-TOLD_MAX),
        {acts: [...acts.filter((item) => item !== first), mine].slice(-ACTS_MAX)});
      kept.save();
      // Done on the first notice: the notice of that hour, told from here, is of a reminder that is done (`closes`, for the inbox).
      return {act, tag, ...(act === 'later' ? {until} : {}), ...(later && act === 'done' && api.told(key, later.id) ? {closes: later.id} : {}), ...(act === 'done' ? alsoOf(later?.id) : {})};
    },
    /**
     * The tag the person's dsh names a reminder by, when `tag` is the notice an In an hour taken here led to
     * (told from here at its hour, while the dsh has kept the reminder at its first time). Null for any other tag.
     */
    of(key, tag) { const item = toldOf(record(key)).find((one) => one.tag === tag); return item && partsOf(item.of) && item.of !== tag ? item.of : null; },
    /** The acts that wait for a person's dsh, oldest first (for the tests and for a look at the file). */
    acts: (key) => actsOf(record(key)).map((item) => ({...item})),
    /**
     * The person's dsh runs again: the acts kept for it are handed over, before its feed is read.
     * `ask(path, body?)` asks their dsh as a page does (`GET` without a body, `POST` with one) and
     * resolves `{status, value}`. As the worker of a notification does: the reminder must still be due
     * at the time the notification told, or nothing is asked of it. An In an hour whose hour has
     * passed is not handed over: the reminder is due, and Today shows it. When that hour was not told
     * from here yet (the dsh came back in the seconds before the tick that would have told it, or the
     * gate itself was away), it is told now, once, under the tag of that hour (`announce`): the person
     * asked to hear of it again. An act the dsh could not take now (it does not answer), or an hour
     * that could not be told now, waits for the next call.
     * @param announce - `async (notices) => any`: tells this person now. Left out, a passed hour is not told.
     * @returns how many acts the dsh took.
     */
    async deliver(key, ask, {announce} = {}) {
      const waiting = actsOf(record(key));
      if (!waiting.length || typeof ask !== 'function') return 0;
      let list, taken = 0;
      try { list = await ask('/api/workbench/reminders'); } catch { return 0; }
      if (list?.status !== 200) return 0;
      const due = Array.isArray(list.value?.due) ? list.value.due.filter((item) => item && typeof item.id === 'string') : [], over = new Set(), dropped = new Set(), late = [], became = [];
      const upcoming = Array.isArray(list.value?.upcoming) ? list.value.upcoming.filter((item) => item && typeof item.id === 'string') : [], hours = new Set(handedOf(record(key)).map((item) => item.tag));
      for (const mine of waiting) {
        const named = partsOf(mine.from), minutes = (value) => Math.floor(Date.parse(value) / 60_000).toString(36);
        // An act taken before the hour the dsh had put the reminder at (`handed`): the reminder is then still to come at that hour, not due.
        const next = hours.has(mine.from) && (mine.act === 'done' || Date.parse(mine.until) > now()) ? upcoming.find((one) => one.id === named[1] && minutes(one.dueAt) === named[2]) : null;
        const item = due.find((one) => one.id === named[1]) ?? next;
        const same = item && (item === next || minutes(item.toldAt || item.dueAt) === named[2]);
        const body = !same ? null : mine.act === 'done' ? {action: 'reminder.done', id: item.id, dueAt: item.dueAt, ...(item.repeat ? {repeat: item.repeat} : {})}
          : Date.parse(mine.until) > now() ? {action: 'reminder.later', id: item.id, when: 'at', at: mine.until} : null;
        if (body) {
          let out;
          try { out = await ask('/api/workbench/act', body); } catch { out = null; }
          // No answer, or the dsh is not ready: asked again at the next call. A refusal is an answer.
          if (!out || !(out.status >= 200 && out.status < 500)) continue;
          if (out.status < 300) {
            taken++; (item === next ? upcoming : due).splice((item === next ? upcoming : due).indexOf(item), 1); over.add(mine.tag);
            // An In an hour the dsh put at that very hour (not at a time of its series that comes first): which hour the first notice became.
            const hour = tagAt(mine.from, Date.parse(mine.until));
            if (mine.act === 'later' && hour !== mine.from && Date.parse(out.value?.reminder?.dueAt) === Date.parse(mine.until)) became.push({tag: hour, of: mine.from, at: new Date(now()).toISOString(), ...(between({tag: hour, of: mine.from, via: mine.tag}) ? {via: mine.tag} : {})});
            continue;
          }
        }
        // An In an hour the dsh did not take: nothing is told an hour later from here either.
        const entry = laterEntry(mine);
        // Its hour has passed, the reminder is still due at the time the dsh knows, and that hour was never told: told now.
        // The dsh names the reminder by its first time (`of`): a button pressed on this notice finds it.
        if (entry && same && !body && typeof announce === 'function' && now() - Date.parse(mine.until) <= maxLateMs && !api.told(key, entry.id)) {
          try { await announce([{kind: 'reminder', title: entry.title, body: 'You asked to be reminded of this chat.', tag: entry.id, sessionId: entry.sessionId}]); } catch { continue; }
          late.push({tag: entry.id, at: new Date(now()).toISOString(), ...(mine.from !== entry.id ? {of: mine.from} : {})});
        }
        if (entry) dropped.add(entry.id);
        over.add(mine.tag);
      }
      const person = record(key);
      if (person && over.size) { put(key, person.login, aheadOf(person).filter((item) => !dropped.has(item.id)), [...toldOf(person), ...late].slice(-TOLD_MAX), {acts: actsOf(person).filter((item) => !over.has(item.tag)), handed: [...handedOf(person).filter((item) => !became.some((one) => one.tag === item.tag)), ...became]}); kept.save(); }
      return taken;
    },
    /**
     * Tells what is due, one person after the other, and marks as told what `announce` returned for.
     * An `announce` that throws leaves that person's reminders due (they are tried at the next
     * call) and does not stop the others.
     * @param announce - `async ({key, login, notices}) => number` of devices reached.
     * @returns the sum of what `announce` returned.
     */
    async tell(here, {only, announce} = {}) {
      let sent = 0;
      for (const entry of api.due(here, {only})) {
        try { sent += Number(await announce(entry)) || 0; api.mark(entry.key, entry.notices); }
        catch (error) { log(`reminders: @${entry.login} was not told of ${entry.notices.length} due, tried again later: ${error?.message ?? error}`); }
      }
      return sent;
    },
    /** Whether a reminder with this tag was told from here: the feed must not tell it again. */
    told: (key, tag) => typeof tag === 'string' && tag !== '' && toldOf(record(key)).some((item) => item.tag === tag),
    /** The reminders kept for one person, the next one first (for the tests and for a look at the file). */
    list: (key) => aheadOf(record(key)).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt)),
    idle: () => kept.idle(),
  };
  return api;
}
