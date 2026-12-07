/**
 * What a person chose to be told about. The choices are kept per person in
 * the same file as their push devices (`people[<owner>]` in push.json), and
 * the gate asks here before it sends anything: a page can not turn a choice
 * around, because the check is made on the server.
 *
 * Everything here is a plain function over a person's record, so the tests
 * need no file and no clock of their own.
 */
import { InputError } from '../lib/store.js';

// A person's record is kept in `people[<owner>]`, where the owner is their
// GitHub id, or their login while no id is known. A login can be a name every
// object has (`constructor`), so the record is read and made as an own entry
// only: never what objects inherit, and never written onto it.

/** The record of one person in `data.people`, or undefined. */
export const personIn = (data, key) => (data?.people && Object.hasOwn(data.people, key) ? data.people[key] : undefined);

/** The record of one person in `data.people`, made when there is none yet. */
export function personMade(data, key, login) {
  data.people ??= {};
  if (!Object.hasOwn(data.people, key)) Object.defineProperty(data.people, key, {value: {login}, enumerable: true, writable: true, configurable: true});
  return data.people[key];
}

/** The kinds of events the gate tells about, in the order the settings show them. */
export const EVENTS = [
  {id: 'approval', label: 'A chat asks for an approval'},
  {id: 'question', label: 'A chat asks you a question'},
  {id: 'answer', label: 'A chat finished its answer'},
  {id: 'mission_waiting', label: 'A mission needs a decision'},
  {id: 'mission_done', label: 'A mission finished'},
  {id: 'mission_failed', label: 'A mission failed or stopped'},
  {id: 'night', label: 'The night queue is done'},
  {id: 'reminder', label: 'A reminder you set on a chat is due'},
  {id: 'upkeep', label: 'The harness needs attention (nightly upkeep, commands stopped)'},
  {id: 'weekly', label: 'Your week in short, on Monday morning'},
  {id: 'budget', label: 'A budget or your daily limit is nearly used up'},
];
const KINDS = new Set(EVENTS.map((event) => event.id));

/** The choices of a person, every kind present: a kind never set is on. */
export function eventsOf(person) {
  return Object.fromEntries(EVENTS.map(({id}) => [id, person?.events?.[id] !== false]));
}

/** May this kind of event reach this person? A kind the list does not know is let through. */
export const allows = (person, kind) => person?.events?.[kind] !== false;

/**
 * Writes new choices into a person's record. Only the kinds that are off are
 * kept, so a kind added later starts on for everyone.
 * @param input - `{<kind>: true|false}`; kinds left out keep their value.
 */
export function setEvents(person, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Choose the events as a list of on and off.');
  const next = eventsOf(person);
  for (const [kind, on] of Object.entries(input)) {
    if (!KINDS.has(kind)) throw new InputError('This kind of event is not known.');
    if (typeof on !== 'boolean') throw new InputError('An event is either on or off.');
    next[kind] = on;
  }
  person.events = Object.fromEntries(Object.entries(next).filter(([, on]) => !on));
  return eventsOf(person);
}

// Quiet hours: a daily window, in the person's own time zone, during which
// pushes are held. When it ends, one summary of what was held is sent.

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/, HELD_TITLES = 5;
const QUIET_DEFAULT = {enabled: false, start: '22:00', end: '07:00', timeZone: null};

/** "07:30" as minutes after midnight, or null when it is not a time of day. */
export function minutesOf(text) {
  const match = TIME.exec(String(text ?? ''));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Is this the name of a time zone the runtime knows? */
export function knownZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 64) return false;
  try { new Intl.DateTimeFormat('en-GB', {timeZone}); return true; } catch { return false; }
}

/** The minutes after midnight on the wall clock of a time zone, at an instant. */
export function minuteOfDay(timeZone, ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date(ms));
  const part = (type) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  return (part('hour') % 24) * 60 + part('minute');
}

/** The quiet hours of a person; `timeZone` is null until they saved one. */
export const quietOf = (person) => ({...QUIET_DEFAULT, ...(person?.quiet ?? {})});

/**
 * Is this instant inside the quiet hours? The start is inside and the end is
 * not. A window whose start is after its end crosses midnight ("22:00" to
 * "07:00"). The wall clock of the zone is compared, so a change of summer
 * time needs no care here.
 * @param quiet - `{enabled, start, end, timeZone}`.
 * @param ms - the instant, from the caller's clock.
 */
export function inQuiet(quiet, ms) {
  if (!quiet?.enabled || !knownZone(quiet.timeZone)) return false;
  const start = minutesOf(quiet.start), end = minutesOf(quiet.end);
  if (start === null || end === null || start === end) return false;
  const minute = minuteOfDay(quiet.timeZone, ms);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** Writes new quiet hours into a person's record; fields left out keep their value. */
export function setQuiet(person, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Give the quiet hours as a start, an end and a time zone.');
  const next = {...quietOf(person)};
  if (input.enabled !== undefined) { if (typeof input.enabled !== 'boolean') throw new InputError('Quiet hours are either on or off.'); next.enabled = input.enabled; }
  for (const field of ['start', 'end']) if (input[field] !== undefined) {
    if (minutesOf(input[field]) === null) throw new InputError('Give each time as hours and minutes, like 22:00.');
    next[field] = input[field];
  }
  if (input.timeZone !== undefined) { if (!knownZone(input.timeZone)) throw new InputError('This time zone is not known. Use a name like Europe/Paris.'); next.timeZone = input.timeZone; }
  if (next.start === next.end) throw new InputError('The start and the end of the quiet hours must differ.');
  if (next.enabled && !next.timeZone) throw new InputError('Choose a time zone for the quiet hours.');
  person.quiet = next;
  return quietOf(person);
}

// Quiet for a while: the person silences pushes for a few hours, from now. The same mechanics as the
// quiet hours (what comes is held, one summary when it is over), and always a bounded time: it ends
// by itself. Kept in the person's record as `pause: {until}`, so it survives a restart of the gate.

/** For how many hours a person may ask for quiet. */
export const PAUSE_HOURS = [1, 4, 8];

/** Until when a person asked for quiet (an ISO date), or null when they did not, or when it is over. */
export function pauseOf(person, ms) {
  const until = Date.parse(person?.pause?.until ?? '');
  return Number.isFinite(until) && until > ms && until - ms <= Math.max(...PAUSE_HOURS) * 3_600_000 ? new Date(until).toISOString() : null;
}

/**
 * Starts the quiet time of a person, from `ms`, or ends it now.
 * @param hours - one of PAUSE_HOURS, or 0 to resume.
 * @returns until when it is quiet (an ISO date), or null.
 */
export function setPause(person, hours, ms) {
  if (hours === 0) { delete person.pause; return null; }
  if (!PAUSE_HOURS.includes(hours)) throw new InputError(`Choose ${PAUSE_HOURS.slice(0, -1).join(', ')} or ${PAUSE_HOURS.at(-1)} hours of quiet.`);
  person.pause = {until: new Date(ms + hours * 3_600_000).toISOString()};
  return person.pause.until;
}

/** Are pushes held for this person at this instant: their quiet hours, or the quiet they asked for. */
export const quietAt = (person, ms) => pauseOf(person, ms) !== null || inQuiet(quietOf(person), ms);

// Which notice a held title is: its kind and tag, as its inbox entry carries them (bounded, and left out when they are not short texts).
const HELD_KIND = 40, HELD_TAG = 200;
const whichOf = ({kind, tag} = {}) => (typeof kind === 'string' && kind && kind.length <= HELD_KIND && typeof tag === 'string' && tag && tag.length <= HELD_TAG ? {kind, tag} : null);

/** Keeps a notice for the summary: the count, and the latest few titles only (each with which notice it is). */
export function hold(person, notice, ms) {
  const held = person.held ?? {count: 0, items: []};
  held.count += 1;
  // Held in a quiet time the person asked for: the summary says so, not "your quiet hours".
  if (pauseOf(person, ms)) held.pause = true;
  // New quiet hours: the summary that ends them gets its full number of tries (gate/push.mjs).
  delete held.tries; delete held.retryAt;
  held.items = [...held.items, {title: String(notice.title ?? '').slice(0, 90), at: new Date(ms).toISOString(), ...(notice.sessionId ? {sessionId: notice.sessionId} : {}), ...(notice.panel ? {panel: notice.panel} : {}), ...(whichOf(notice) ?? {})}].slice(-HELD_TITLES);
  person.held = held;
  return held.count;
}

/**
 * The one notice that tells what was held, and forgets it. Null when nothing
 * was held. One held notice is told as itself, so a tap still opens its chat,
 * and it says which notice it stands for (`of: {kind, tag}`): the tap marks
 * that one read in the inbox. A summary of several says `inbox: true`: the tap
 * opens the inbox and marks nothing.
 */
export function digest(person) {
  const held = person.held;
  delete person.held;
  if (!held?.count) return null;
  const latest = [...held.items].reverse(), when = held.pause ? 'while it was quiet' : 'during your quiet hours';
  if (held.count === 1 && latest[0]) return {kind: 'digest', title: latest[0].title, body: `Held ${when}.`, tag: 'digest', ...(latest[0].sessionId ? {sessionId: latest[0].sessionId} : {}), ...(latest[0].panel ? {panel: latest[0].panel} : {}), ...(whichOf(latest[0]) ? {of: whichOf(latest[0])} : {})};
  const shown = latest.slice(0, 3).map((item) => item.title), more = held.count - shown.length;
  return {kind: 'digest', title: `${held.count} notifications ${when}`, body: `Latest: ${shown.join(' · ')}${more > 0 ? `, and ${more} more` : ''}`.slice(0, 300), tag: 'digest', inbox: true};
}
