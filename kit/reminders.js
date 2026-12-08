/** Reminders on chats: "remind me of this" at a time the person chose.
 *
 * A reminder is the person's own mark on one of their chats, kept in their
 * workbench store beside the pins and the bookmarks: the chat id, when it is
 * due, and an optional short note. A chat holds one reminder at a time: set
 * again, it moves. When it is due it shows on Today until the person says
 * Done or Later, and it is listed in the feed the gate reads (`feedView` in
 * the workbench plugin's index.js), which tells the person through their notifications, with their
 * choices and their quiet hours (gate/push.mjs). Nothing is ever sent into
 * the chat: this is not dsh's own schedule, which prompts the agent.
 *
 * A reminder can repeat: every day, every week day (Monday to Friday) or every
 * week, at the hour it was set for, on the clocks of the person's zone. It
 * then holds `repeat`, `zone` and `anchor` (the time the series started from;
 * Later moves `dueAt` only, never the hour of the series). Done moves it to its
 * next time. Move puts one time on another day, instead of that time (`skip`). "Stop repeating" (`reminder.stop`) keeps it for the time it is at
 * and makes it a reminder told once: it no longer comes back after that time.
 * While it stays due, each new time of the series is told again (`dueNotices`).
 */
import { randomUUID } from 'node:crypto';
import { InputError } from './store.js';

export const REMINDER_LIMITS = Object.freeze({
  maxReminders: 50, // per person, due ones included
  maxNote: 200,
  maxAheadMs: 366 * 24 * 60 * 60_000, // no reminder further than a year
  morningHour: 9, // "tomorrow morning" and "next week" are at 09:00
});

/** The choices a person has, in the order the page shows them. */
export const REMINDER_CHOICES = Object.freeze([
  { id: 'hour', label: 'In an hour' },
  { id: 'tomorrow', label: 'Tomorrow morning' },
  { id: 'week', label: 'Next week' },
]);

/**
 * Every action of `POST /api/workbench/act` that can change the reminders, and no other: the workbench
 * sends these to `changeReminders`, and the gate reads the reminders again after one of them (gate/push.mjs).
 * A new action that changes reminders is added here, nowhere else.
 */
export const REMINDER_ACTIONS = Object.freeze(['reminder.set', 'reminder.later', 'reminder.done', 'reminder.stop', 'reminder.move']);

/** How a reminder can repeat, in the order the page shows them. `text` is how Today says it. */
export const REMINDER_REPEATS = Object.freeze([
  { id: 'day', label: 'Every day', text: 'every day' },
  { id: 'weekdays', label: 'Every week day', text: 'every week day' },
  { id: 'week', label: 'Every week', text: 'every week' },
]);
const REPEATS = new Set(REMINDER_REPEATS.map((item) => item.id));
/** How a stored reminder repeats: 'day', 'weekdays', 'week', or '' when it does not. */
export const repeatOf = (item) => (typeof item?.repeat === 'string' && REPEATS.has(item.repeat) ? item.repeat : '');

/** A time zone name this runtime knows, or 'UTC'. */
export function zoneOf(value) {
  if (typeof value !== 'string' || !value || value.length > 64) return 'UTC';
  return clockOf(value) ? value : 'UTC';
}
// One formatter per zone: making one is slow, and the lists of reminders are read every few seconds.
const clocks = new Map();
function clockOf(zone) {
  if (!clocks.has(zone)) {
    let made = null;
    try { made = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }); } catch { /* not a zone this runtime knows */ }
    if (clocks.size > 200) clocks.clear();
    clocks.set(zone, made);
  }
  return clocks.get(zone);
}

/** The wall clock of an instant in a zone: {year, month, day, hour, minute, weekday} (weekday 0 is Sunday). */
export function wallClock(ms, zone) {
  const parts = Object.fromEntries(clockOf(zoneOf(zone)).formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday) };
}

/**
 * The instant at which the clocks of a zone show this day and hour. `day` may
 * run past the end of the month (the 32nd is the 1st or 2nd of the next one).
 * An hour that a clock change skips has no instant: the hour beside it is given.
 */
export function instantOf({ year, month, day, hour = 0, minute = 0 }, zone) {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const shown = wallClock(guess, zone);
    const diff = wanted - Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute);
    if (!diff) break;
    guess += diff;
  }
  return guess;
}

/**
 * When a choice is due, as an ISO date. "hour" is an hour from now.
 * "tomorrow" is 09:00 of the next day and "week" 09:00 of the next Monday,
 * both on the clocks of the person's zone. "at" is an instant the page chose
 * (`at`, an ISO date): it must be in the future and within a year.
 */
export function dueFor(when, { now = Date.now(), zone = 'UTC', at, limits = REMINDER_LIMITS } = {}) {
  if (when === 'hour') return new Date(now + 60 * 60_000).toISOString();
  if (when === 'tomorrow' || when === 'week') {
    const today = wallClock(now, zone);
    // Next Monday: seven days from a Monday, one day from a Sunday.
    const days = when === 'tomorrow' ? 1 : ((8 - today.weekday) % 7) || 7;
    return new Date(instantOf({ year: today.year, month: today.month, day: today.day + days, hour: limits.morningHour }, zone)).toISOString();
  }
  if (when === 'at') {
    const time = typeof at === 'string' && at.length <= 40 ? Date.parse(at) : NaN;
    if (!Number.isFinite(time)) throw new InputError('Choose a date and a time.');
    // A minute of grace: the clock of the page and this one are not the same.
    if (time < now - 60_000) throw new InputError('Choose a time that is still to come.');
    if (time - now > limits.maxAheadMs) throw new InputError('Choose a time within a year.');
    return new Date(time).toISOString();
  }
  throw new InputError('Choose when to be reminded.');
}

const DAY = 86_400_000;
/**
 * The times of a series: the hour and minute of its anchor on the clocks of
 * its zone, `k` days after it. A week day series skips Saturday and Sunday,
 * a weekly one keeps every seventh day.
 */
function series(item) {
  const start = Date.parse(Number.isFinite(Date.parse(item.anchor)) ? item.anchor : item.dueAt), zone = zoneOf(item.zone), repeat = repeatOf(item), base = wallClock(start, zone);
  const at = (k) => instantOf({ year: base.year, month: base.month, day: base.day + k, hour: base.hour, minute: base.minute }, zone);
  const day = (k) => new Date(Date.UTC(base.year, base.month - 1, base.day + k)).getUTCDay();
  const ok = (k) => repeat === 'day' || (repeat === 'week' ? k % 7 === 0 : day(k) >= 1 && day(k) <= 5);
  return { start, at, ok };
}

/**
 * The time of its series a repeating reminder was moved away from ("instead of this time", `reminder.move`), in ms:
 * that one time is not a time of the reminder any more, so it is neither told nor listed. NaN when there is none.
 */
export const skipOf = (item) => (typeof item?.skip === 'string' && item.skip.length <= 40 ? Date.parse(item.skip) : NaN);

/** The first time of a repeating reminder after `after` (ms), in ms. The time it was moved away from (`skip`) is passed over. */
export function nextTime(item, after) {
  const { start, at, ok } = series(item), skip = skipOf(item);
  // A day before by the count of days: a clock change moves a time by an hour, never by a day.
  // The anchor itself is the first time of the series, whatever its day.
  let k = Math.max(0, Math.floor((after - start) / DAY) - 1);
  while (!((k === 0 || ok(k)) && at(k) > after && at(k) !== skip)) k++;
  return at(k);
}

/** The last time of a repeating reminder at or before `now` (ms), or null when the series has none yet. */
export function lastTime(item, now) {
  const { start, at, ok } = series(item), skip = skipOf(item);
  let k = Math.floor((now - start) / DAY) + 1;
  while (k > 0 && !(ok(k) && at(k) <= now && at(k) !== skip)) k--;
  return k > 0 ? at(k) : start <= now && start !== skip ? start : null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Whether two zones show the same clocks from this instant on, for a year: `Asia/Calcutta` is `Asia/Kolkata`. */
// Each day of that year is looked at: two zones can differ for the few days between their clock changes only
// (Athens and Jerusalem in March). The answer for a pair and a time is kept: the lists are read every minute.
const alike = new Map();
function sameClocks(one, other, from) {
  if (one === other) return true;
  const key = `${one}|${other}|${Math.floor(from / 60_000)}`;
  if (!alike.has(key)) {
    let same = true;
    for (let k = 0; same && k <= 366; k++) same = JSON.stringify(wallClock(from + k * DAY, one)) === JSON.stringify(wallClock(from + k * DAY, other));
    if (alike.size > 200) alike.clear();
    alike.set(key, same);
  }
  return alike.get(key);
}
/**
 * In words, when a repeating reminder comes after its next time: "then every
 * day at 09:00", "then every week day at 09:00", "then every Tuesday at 09:00".
 * The day and the hour are those of the series on the clocks of its own zone
 * (its anchor: Later moves one time, never the series), so they stay the same
 * across a clock change. `deviceZone` is the zone of the device that reads:
 * when the series follows other clocks, or the device names no zone the
 * runtime knows, the zone is named ("then every Tuesday at 09:00 (Europe/Paris time)").
 * '' for a reminder that does not repeat.
 */
export function repeatWords(item, deviceZone, now = Date.now()) {
  const repeat = repeatOf(item), start = Date.parse(Number.isFinite(Date.parse(item?.anchor)) ? item.anchor : item?.dueAt);
  if (!repeat || !Number.isFinite(start)) return '';
  const zone = zoneOf(item.zone), clock = wallClock(start, zone), two = (n) => String(n).padStart(2, '0');
  const every = repeat === 'week' ? `every ${WEEKDAYS[clock.weekday]}` : REMINDER_REPEATS.find((entry) => entry.id === repeat).text;
  const here = typeof deviceZone === 'string' && zoneOf(deviceZone) === deviceZone && sameClocks(zone, deviceZone, start);
  // The day passed over is the one of the series, as the day and the hour are; "today" is said when it is today on the device too.
  const not = notWords(item, now, zone, typeof deviceZone === 'string' && zoneOf(deviceZone) === deviceZone ? deviceZone : undefined);
  return `then ${every} at ${two(clock.hour)}:${two(clock.minute)}${here ? '' : ` (${zone} time)`}${not ? `, ${not}` : ''}`;
}

/**
 * In words, the one time of its series a repeating reminder was moved away from ("instead of this time"), while that
 * time is still to come: "not this Tuesday" (within the six days after today), "not today", or "not on Tuesday 24
 * November" when it is further. The day is the one the clocks of `zone` show (those of the series when it is left
 * out; the week view gives the clocks its days are on). `deviceZone`, when given: "not today" is said only when
 * that day is today on those clocks too. '' when no time is replaced.
 */
export function notWords(item, now = Date.now(), zone = item?.zone, deviceZone) {
  const skip = skipOf(item);
  if (!repeatOf(item) || !(skip > Date.parse(item.dueAt)) || !(skip > now)) return '';
  // A time added before the series and then moved is remembered as replaced too: no time of the series is passed over for it.
  if (nextTime({ ...item, skip: undefined }, skip - 1) !== skip) return '';
  const away = (place) => { const there = wallClock(skip, place), today = wallClock(now, place); return Math.round((Date.UTC(there.year, there.month - 1, there.day) - Date.UTC(today.year, today.month - 1, today.day)) / DAY); };
  const on = wallClock(skip, zone), days = away(zone);
  return days <= 0 && !(deviceZone && away(deviceZone) > 0) ? 'not today' : days < 7 ? `not this ${WEEKDAYS[on.weekday]}` : `not on ${WEEKDAYS[on.weekday]} ${on.day} ${MONTHS[on.month - 1]}`;
}

/**
 * In words, the time of a repeating reminder on the clocks of its own zone, when those are not the clocks the row
 * shows it on: "00:30 Asia/Tokyo time", with the day when it is another day there ("Tuesday 00:30 Asia/Tokyo time").
 * `at` (ms) is the time the row shows, `deviceZone` the zone of the device that reads (UTC when it names none the
 * runtime knows, as the week view counts then). '' when both clocks show the same day and hour at that time, and
 * for a reminder that does not repeat (it follows no zone).
 */
export function thereWords(item, at, deviceZone) {
  if (!repeatOf(item) || !Number.isFinite(at)) return '';
  const zone = zoneOf(item.zone), there = wallClock(at, zone), here = wallClock(at, typeof deviceZone === 'string' && zoneOf(deviceZone) === deviceZone ? deviceZone : 'UTC'), two = (n) => String(n).padStart(2, '0');
  if (JSON.stringify(there) === JSON.stringify(here)) return '';
  return `${there.year === here.year && there.month === here.month && there.day === here.day ? '' : `${WEEKDAYS[there.weekday]} `}${two(there.hour)}:${two(there.minute)} ${zone} time`;
}

/** The reminders held in a store, whatever its age: [{id, sessionId, dueAt, createdAt, note?}]. */
export function remindersOf(data) {
  const list = data?.reminders;
  return Array.isArray(list) ? list.filter((item) => item && typeof item.id === 'string' && typeof item.sessionId === 'string' && Number.isFinite(Date.parse(item.dueAt))) : [];
}

const noteOf = (item) => (typeof item?.note === 'string' ? item.note : '');

/**
 * Set, move or end a reminder. `known` is the set of the person's chat ids:
 * only their chats are reminded of, and the reminders of chats that no longer
 * exist are dropped here (an empty set is taken as "not read").
 *  - `reminder.set` {sessionId, when, at?, zone?, note?, repeat?}: one per chat; set again, it moves.
 *    `repeat` is 'day', 'weekdays' or 'week'; '' or 'none' is once. Left out, a reminder set again keeps how it repeats.
 *  - `reminder.later` {id, when, at?, zone?}: the same reminder at a later time (a repeating one keeps its hour for the next times).
 *    A repeating one is never moved past the next time of its series: it is then at that time, and the answer says `seriesFirst`.
 *  - `reminder.done` {id}: it is over, and leaves the store. A repeating one moves to its next time instead.
 *    `repeat` is how the page saw it repeat, when it did: a series stopped elsewhere since is not ended by that Done (409).
 *  - `reminder.stop` {id}: a repeating reminder no longer repeats. It stays for the time it is at (its next
 *    time, or the last time of the series when it is due), as a reminder told once: no `repeat`, `zone` or `anchor`.
 *  - `reminder.move` {id, day, zone?}: the same reminder on another day ("2026-11-14", a day of the clocks of `zone`), at the
 *    hour it has on those clocks. Its note and how it repeats are kept. A repeating one moves this time only, and the
 *    day is instead of that time: the time of the series it stood for is not told as well (`skip` on the stored reminder
 *    while that time is still ahead; the answer says which time, `replaced`). It can go as far as the time of the series
 *    after that one, never past it: such a day is refused (409) with the reason, nothing is moved.
 *    `instead: false` adds a time, as Later does: the series keeps every one of its times, the moved one is one more,
 *    and it never goes past the next time of the series.
 */
export function changeReminders(data, body, { known, now = () => Date.now(), limits = REMINDER_LIMITS, makeId = () => randomUUID().replaceAll('-', '').slice(0, 12) }) {
  let list = remindersOf(data);
  if (known.size) list = list.filter((item) => known.has(item.sessionId));
  const at = now(), stamp = new Date(at).toISOString();
  let result, seriesFirst = false, replaced = null;
  if (body?.action === 'reminder.set') {
    const sessionId = body.sessionId;
    if (typeof sessionId !== 'string' || !known.has(sessionId)) throw new InputError('That chat is not one of yours.', 404);
    if (body.note != null && typeof body.note !== 'string') throw new InputError('A note must be text.');
    const prior = list.find((item) => item.sessionId === sessionId);
    // No note in the request (the page did not know the reminder yet): the note it had is kept. An empty one removes it.
    const note = body.note == null ? (prior?.note ?? '') : body.note.replace(/\s+/g, ' ').trim();
    if (note.length > limits.maxNote) throw new InputError(`A note has at most ${limits.maxNote} characters.`);
    if (body.repeat != null && body.repeat !== '' && body.repeat !== 'none' && !REPEATS.has(body.repeat)) throw new InputError('Choose every day, every week day, every week, or once.');
    const repeat = body.repeat == null ? repeatOf(prior) : repeatOf(body);
    // A series follows the clocks of its zone: one this harness does not know would silently become UTC, and fall on other days.
    // The same when the device names no zone at all (''). With no word on the zone, a series set again keeps its own.
    if (repeat && body.zone != null && (typeof body.zone !== 'string' || zoneOf(body.zone) !== body.zone)) throw new InputError('The time zone of this device is not one the harness knows, so this reminder can not repeat. Set it once, or choose another time zone on the device.');
    const zone = body.zone ?? (repeat ? prior?.zone : undefined);
    // A series is on the minute at every time, the first one too: "In an hour" at 10:15:42 is 11:15:00, then 11:15 each day.
    // (The times after the first were on the minute already; an anchor kept with seconds before this still reads as it did.)
    const asked = dueFor(body.when, { now: at, zone, at: body.at, limits }), dueAt = repeat ? new Date(Math.floor(Date.parse(asked) / 60_000) * 60_000).toISOString() : asked;
    if (!prior && list.length >= limits.maxReminders) throw new InputError(`Keep at most ${limits.maxReminders} reminders. Mark one as done first.`, 409);
    result = { id: prior?.id ?? makeId(), sessionId, dueAt, createdAt: stamp, ...(note ? { note } : {}), ...(repeat ? { repeat, zone: zoneOf(zone), anchor: dueAt } : {}) };
    list = [...list.filter((item) => item !== prior), result];
  } else if (body?.action === 'reminder.later' || body?.action === 'reminder.done' || body?.action === 'reminder.stop' || body?.action === 'reminder.move') {
    const prior = typeof body.id === 'string' ? list.find((item) => item.id === body.id) : null;
    if (!prior) throw new InputError('That reminder is no longer there.', 404);
    if (body.action === 'reminder.stop' && !repeatOf(prior)) throw new InputError('That reminder does not repeat. Mark it as done to end it.', 409);
    // Done "for this time" from a page that still shows a series, stopped elsewhere since and kept for one last time
    // that is still to come: ending it here would lose that time without a word. The page reads the list again.
    if (body.action === 'reminder.done' && REPEATS.has(body.repeat) && !repeatOf(prior) && Date.parse(prior.dueAt) > at) throw new InputError('That reminder no longer repeats: it is kept for one last time. Mark it as done again to end it.', 409);
    // Done on a repeating reminder: this time is over, the next one of the series is ahead (after its own time when it was not due yet).
    // The page says which time it saw: when another tab already marked that one as done, nothing moves again (a time would be skipped).
    if (body.action === 'reminder.done' && repeatOf(prior) && typeof body.dueAt === 'string' && Number.isFinite(Date.parse(body.dueAt)) && Date.parse(body.dueAt) !== Date.parse(prior.dueAt)) result = prior;
    else if (body.action === 'reminder.done' && repeatOf(prior)) { result = { ...prior, dueAt: new Date(nextTime(prior, Math.max(at, Date.parse(prior.dueAt)))).toISOString() }; list = list.map((item) => (item === prior ? result : item)); }
    else if (body.action === 'reminder.stop') {
      // The time it is at: its own when that is still to come. Left due, the last time of the series, the one the
      // feed names now (`toldAt` in `remindersView`): its notice keeps its id, so stopping tells nothing again.
      const { repeat: _repeat, zone: _zone, anchor: _anchor, skip: _skip, ...single } = prior, due = Date.parse(prior.dueAt);
      result = due > at ? single : { ...single, dueAt: new Date(Math.max(due, lastTime(prior, at) ?? 0)).toISOString() };
      list = list.map((item) => (item === prior ? result : item));
    }
    else if (body.action === 'reminder.move') {
      // Another day, the same hour on the clocks of the device (the zone the week view counted its days in).
      const named = typeof body.day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(body.day) : null, zone = zoneOf(body.zone), was = wallClock(Date.parse(prior.dueAt), zone), two = (n) => String(n).padStart(2, '0');
      const day = named ? { year: Number(named[1]), month: Number(named[2]), day: Number(named[3]) } : null, noon = day ? wallClock(instantOf({ ...day, hour: 12 }, zone), zone) : null;
      // A day the calendar has: the 31st of a month of 30 days is not silently the 1st of the next.
      if (!day || noon.year !== day.year || noon.month !== day.month || noon.day !== day.day) throw new InputError('Choose a day.');
      const chosen = instantOf({ ...day, hour: was.hour, minute: was.minute }, zone);
      if (chosen <= at) throw new InputError(`${two(was.hour)}:${two(was.minute)} of that day has already passed. Choose another day, or use Later.`, 409);
      if (chosen - at > limits.maxAheadMs) throw new InputError('Choose a time within a year.');
      if (repeatOf(prior) && body.instead !== false) {
        // Instead of this time. The time of the series this one stands for: the one it was moved away from before, or the
        // last one at or before the time it is at (the one told now, when it was left due). The day can be before it, or
        // after it up to the time of the series that follows: past that one, a second time would be lost without a word.
        const every = { ...prior, skip: undefined }, due = Date.parse(prior.dueAt), now = due > at ? due : Math.max(due, lastTime(prior, at) ?? 0);
        const stood = skipOf(prior) > now ? skipOf(prior) : lastTime(every, now) ?? now;
        if (chosen > nextTime(every, stood)) throw new InputError('This reminder repeats, and the time after the one you move comes before that day. Choose an earlier day, or stop repeating it first.', 409);
        // A day before a time of the series that lies ahead of now and before the one it moves: that time was passed with
        // Done, and the reminder would be told on it again (one time only is remembered as replaced).
        if (nextTime(every, chosen) < stood) throw new InputError('This reminder repeats, and a time you marked as done comes between that day and the time you move: it would come back. Choose a later day, or move it as one more time.', 409);
        // To come, at a time added before the series (Later, or one more time), whose last time has passed: that added time is the one that moves.
        replaced = new Date(due > at && stood <= at ? due : stood).toISOString();
        result = { ...prior, dueAt: new Date(chosen).toISOString(), skip: replaced };
      } else {
        // One more time, as Later: a series keeps every one of its times. Later puts the reminder at the time that comes
        // first; a day was asked for here, so nothing is moved and the reason is said.
        if (repeatOf(prior) && chosen > nextTime(prior, Math.max(at, Date.parse(prior.dueAt) - 1))) throw new InputError('This reminder repeats, and a time of its series comes before that day: it can not be moved past it. Choose an earlier day, or stop repeating it first.', 409);
        result = { ...prior, dueAt: new Date(chosen).toISOString() };
      }
      list = list.map((item) => (item === prior ? result : item));
    }
    else if (body.action !== 'reminder.later') { list = list.filter((item) => item !== prior); result = { id: prior.id, sessionId: prior.sessionId, done: true }; }
    else {
      // Later moves this time only. A series keeps every one of its times: a time chosen past the next one of
      // the series would silently swallow that one, so the reminder is then at that next time (`seriesFirst`).
      // One already moved ahead of that next time (Done before its time) is never brought back: the time it is at comes first.
      const chosen = Date.parse(dueFor(body.when, { now: at, zone: body.zone, at: body.at, limits })), next = repeatOf(prior) ? nextTime(prior, Math.max(at, Date.parse(prior.dueAt) - 1)) : Infinity;
      seriesFirst = chosen > next;
      result = { ...prior, dueAt: new Date(Math.min(chosen, next)).toISOString() }; list = list.map((item) => (item === prior ? result : item));
    }
  } else throw new InputError('Unknown reminder action.');
  // Reached only by an action that is listed: the gate reads the reminders again after those, and after no other.
  if (!REMINDER_ACTIONS.includes(body.action)) throw new InputError('Unknown reminder action.');
  // The time a reminder was moved away from is kept only while it is still ahead of the time the reminder is at.
  if (!result.done && 'skip' in result && !(repeatOf(result) && skipOf(result) > Date.parse(result.dueAt))) { const { skip: _skip, ...clean } = result; list = list.map((item) => (item === result ? clean : item)); result = clean; }
  if (list.length) data.reminders = list; else delete data.reminders;
  return { reminder: result.done ? result : { id: result.id, sessionId: result.sessionId, dueAt: result.dueAt, note: noteOf(result), ...(repeatOf(result) ? { repeat: repeatOf(result) } : {}), ...(seriesFirst ? { seriesFirst: true } : {}), ...(replaced ? { replaced } : {}) } };
}

/**
 * The reminders as Today lists them: those that are due (the one due longest
 * first), then those to come (the next one first), each with the title of its
 * chat. `rows` are [{id, title}]; a reminder of a chat that is not among them
 * is left out. A repeating one says in words when it comes next (`then`, see
 * `repeatWords`); `zone` is the zone of the device that reads, when it said so.
 * One whose own clocks show another hour than the device at the time it is at says that hour too (`there`, see `thereWords`).
 */
export function remindersView({ rows, reminders, now = Date.now(), zone, limits = REMINDER_LIMITS }) {
  const titles = new Map(rows.map((row) => [row.id, row.title]));
  const all = reminders.filter((item) => titles.has(item.sessionId))
    .map((item) => ({ id: item.id, sessionId: item.sessionId, title: titles.get(item.sessionId), note: noteOf(item), dueAt: new Date(Date.parse(item.dueAt)).toISOString(), ...(thereWords(item, Date.parse(item.dueAt), zone) ? { there: thereWords(item, Date.parse(item.dueAt), zone) } : {}), ...(repeatOf(item) ? { repeat: repeatOf(item), then: repeatWords(item, zone, now), toldAt: new Date(Date.parse(item.dueAt) > now ? Date.parse(item.dueAt) : Math.max(Date.parse(item.dueAt), lastTime(item, now) ?? 0)).toISOString() } : {}) }))
    .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  return {
    due: all.filter((item) => Date.parse(item.dueAt) <= now),
    upcoming: all.filter((item) => Date.parse(item.dueAt) > now),
    choices: REMINDER_CHOICES,
    repeats: REMINDER_REPEATS,
    limits: { maxReminders: limits.maxReminders, maxNote: limits.maxNote },
  };
}

/**
 * The next 7 days, grouped by day on the clocks of the person's zone (`zone`,
 * UTC when the device named none the runtime knows): today first, each day
 * with what falls on it, the earliest first. Days with nothing are listed too,
 * with no item.
 *
 * A repeating reminder is shown on each day it falls: the time it is at now
 * (which Later may have moved), then every time of its series after that one.
 * A reminder that is due is on today, marked `due`, whatever the day it came
 * due. `rows` are [{id, title}]; a reminder of a chat that is not among them
 * is left out. Each item: {id, sessionId, title, note, at, time, repeat?, due?, laterToday?},
 * `time` being the hour on the clocks of the zone ("09:00"). `laterToday` is on a due one whose hour is
 * still to come today (due since yesterday 22:00, read at 15:00): Move then offers today as well.
 * The row of the time a repeating reminder is at also holds `moreDays`, the days of this view Move takes "as one
 * more time" (`reminder.move` with `instead: false`: never past the next time of the series), and `not` when that
 * time stands instead of one of the series ("not this Tuesday", see `notWords`).
 * A row of a series whose own clocks show another hour than `zone` at that time holds `there` ("09:00 Europe/Paris time", see `thereWords`).
 */
export function weekView({ rows, reminders, now = Date.now(), zone, days = 7 }) {
  const place = zoneOf(zone), today = wallClock(now, place), titles = new Map(rows.map((row) => [row.id, row.title])), two = (n) => String(n).padStart(2, '0');
  const out = Array.from({ length: days }, (_, k) => {
    // Noon of that day names it: midnight is an hour some zones skip on the day their clocks change.
    const clock = wallClock(instantOf({ year: today.year, month: today.month, day: today.day + k, hour: 12 }, place), place);
    return { day: `${clock.year}-${two(clock.month)}-${two(clock.day)}`, label: `${k === 0 ? 'Today, ' : k === 1 ? 'Tomorrow, ' : ''}${WEEKDAYS[clock.weekday]} ${clock.day} ${MONTHS[clock.month - 1]}`, items: [] };
  });
  const end = instantOf({ year: today.year, month: today.month, day: today.day + days }, place);
  for (const item of reminders) {
    if (!titles.has(item.sessionId)) continue;
    const at = Date.parse(item.dueAt), repeat = repeatOf(item), times = [];
    // A day is the date the clocks show, not the time since a midnight: some zones skip midnight on the day their
    // clocks change (Cairo), and the evening before must stay on its own day. So a little past the end is looked at too.
    if (at < end + DAY) times.push(at);
    // The times of the series after the one it is at: a time that passed while it stayed due is not a day to come.
    if (repeat) for (let next = nextTime(item, Math.max(at, now)), n = 0; next < end + DAY && n < days * 2; next = nextTime(item, next), n++) times.push(next);
    for (const time of times) {
      const due = time <= now, clock = wallClock(time, place), index = due ? 0 : out.findIndex((day) => day.day === `${clock.year}-${two(clock.month)}-${two(clock.day)}`);
      if (index < 0) continue;
      // Due, and its hour is still to come today on these clocks: Move can put it on today (`laterToday`).
      const laterToday = due && instantOf({ year: today.year, month: today.month, day: today.day, hour: clock.hour, minute: clock.minute }, place) > now;
      // The time the reminder is at, of a series: the days "As one more time" takes (the same test as `reminder.move`), and the time it stands instead of.
      const there = thereWords(item, time, place), own = repeat && time === at, limit = own ? nextTime(item, Math.max(now, at - 1)) : 0, not = own ? notWords(item, now, place) : '';
      const moreDays = own ? out.map((day) => day.day).filter((name) => { const [year, month, date] = name.split('-').map(Number), chosen = instantOf({ year, month, day: date, hour: clock.hour, minute: clock.minute }, place); return chosen > now && chosen <= limit; }) : null;
      out[index].items.push({ id: item.id, sessionId: item.sessionId, title: titles.get(item.sessionId), note: noteOf(item), at: new Date(time).toISOString(), time: `${two(clock.hour)}:${two(clock.minute)}`, ...(repeat ? { repeat } : {}), ...(due ? { due: true } : {}), ...(laterToday ? { laterToday: true } : {}), ...(moreDays ? { moreDays } : {}), ...(not ? { not } : {}), ...(there ? { there } : {}) });
    }
  }
  for (const day of out) day.items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { zone: place, days: out };
}

/**
 * The due reminders as the feed and the open pages are told of them. The id
 * names the reminder and the minute it was due, so a reminder moved to later
 * is a new thing to tell when it is due again. A repeating reminder left due
 * is named by the last time of its series (`toldAt`): each new time is told.
 */
export function dueNotices(view) {
  return view.due.map((item) => ({ id: `reminder:${item.id}:${Math.floor(Date.parse(item.toldAt ?? item.dueAt) / 60_000).toString(36)}`, sessionId: item.sessionId, title: `Reminder: ${item.title || 'a chat'}`, message: item.note || 'You asked to be reminded of this chat.', dueAt: item.dueAt }));
}

/**
 * The reminders to come as the gate keeps them (gate/reminders-kept.mjs), to
 * tell one that comes due while the person's dsh is not running: the id its
 * notice will carry, the chat, its title and the time. Nothing else: no note.
 *
 * A repeating one also says how it repeats, in which zone and from which
 * anchor (and the one time it was moved away from, `skip`), so the gate can tell each time of the series while the dsh is away,
 * under the id `dueNotices` would give that time. One that is due now is in
 * the list too, with its next time: the feed tells the time it is at.
 * `reminders` is the stored list (`remindersOf`); without it nothing repeats.
 */
export function aheadNotices(view, reminders = []) {
  const stored = new Map(reminders.map((item) => [item.id, item]));
  const one = (item, ms) => {
    const from = stored.get(item.id), repeat = repeatOf(from);
    return { id: `reminder:${item.id}:${Math.floor(ms / 60_000).toString(36)}`, sessionId: item.sessionId, title: `Reminder: ${item.title || 'a chat'}`, dueAt: new Date(ms).toISOString(),
      ...(repeat ? { repeat, zone: zoneOf(from.zone), anchor: new Date(Date.parse(Number.isFinite(Date.parse(from.anchor)) ? from.anchor : from.dueAt)).toISOString() } : {}),
      // The time it was moved away from, while that is still ahead: the gate does not tell it either.
      ...(repeat && skipOf(from) > ms ? { skip: new Date(skipOf(from)).toISOString() } : {}) };
  };
  return [
    ...view.upcoming.map((item) => one(item, Date.parse(item.dueAt))),
    // Due and repeating: the time after the one the feed names now (`toldAt`).
    ...view.due.filter((item) => repeatOf(stored.get(item.id))).map((item) => one(item, nextTime(stored.get(item.id), Date.parse(item.toldAt ?? item.dueAt)))),
  ].sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}
