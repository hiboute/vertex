/**
 * Notifications that reach a person when no harness tab is open: web push to
 * the browsers and installed phone apps they turned it on in.
 *
 * The gate reads each person's own dsh (`/api/workbench/feed`) and tells them
 * about what changed: something waits for them, an answer is ready, a mission
 * run ended. Nothing is sent while one of their pages is in front of them.
 *
 * The message is encrypted for the browser (RFC 8291, aes128gcm) and the
 * request signed with the harness's own key pair (VAPID, RFC 8292), made on
 * first use and kept beside the links: no third party and no env variable.
 */
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, randomUUID, sign as signWith, generateKeyPairSync } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createStore, InputError } from '../lib/store.js';
import { createKept } from './kept.mjs';
import { createInbox } from './inbox.mjs';
import { createRemindersKept } from './reminders-kept.mjs';
import { REMINDER_ACTIONS } from '../workbench/reminders.js';
import { createWebhooks } from './webhook.mjs';
import { EVENTS, PAUSE_HOURS, allows, digest, eventsOf, hold, inQuiet, knownZone, pauseOf, personIn, personMade, quietAt, quietOf, setEvents, setPause, setQuiet } from './notify.mjs';
import { SOON_TITLE, soonDue, soonNotice } from './wait-soon.mjs';

const MAX_DEVICES = 10, RECORD = 4096;
// A summary of the quiet hours that no device got is tried again after these waits, then dropped.
const RETRY_AFTER_MS = [60_000, 5 * 60_000, 15 * 60_000];
const b64 = (value) => Buffer.from(value).toString('base64url');
const raw = (value) => Buffer.from(String(value ?? ''), 'base64url');
const hkdf = (salt, ikm, info, length) => Buffer.from(hkdfSync('sha256', ikm, salt, info, length));
// Only the browsers' push services are ever called.
const SERVICES = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

/** The push service address of a subscription, or null when it is not one. */
export function serviceOf(endpoint) {
  let url;
  try { url = new URL(String(endpoint)); } catch { return null; }
  return url.protocol === 'https:' && !url.username && !url.port && SERVICES.some((host) => host.test(url.hostname)) ? url : null;
}

/** A new signing key pair: `{publicKey}` as browsers take it, `{privateJwk}` to keep. */
export function newKeys() {
  const pair = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
  const jwk = pair.privateKey.export({format: 'jwk'});
  return {publicKey: b64(Buffer.concat([Buffer.from([4]), raw(jwk.x), raw(jwk.y)])), privateJwk: jwk};
}

/** The `Authorization` value a push service checks (a 12 hour ES256 token). */
export function vapid({endpoint, keys, subject, now = Date.now()}) {
  const head = b64(JSON.stringify({typ: 'JWT', alg: 'ES256'}));
  const claims = b64(JSON.stringify({aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject}));
  const signature = signWith('sha256', Buffer.from(`${head}.${claims}`), {key: createPrivateKey({key: keys.privateJwk, format: 'jwk'}), dsaEncoding: 'ieee-p1363'});
  return `vapid t=${head}.${claims}.${b64(signature)}, k=${keys.publicKey}`;
}

const secrets = ({shared, auth, clientKey, serverKey, salt}) => {
  const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), clientKey, serverKey]), 32);
  return {key: hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce: hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)};
};

/** One encrypted record for a subscription `{p256dh, auth}`. */
export function encrypt({p256dh, auth}, text) {
  const clientKey = raw(p256dh), secret = raw(auth);
  if (clientKey.length !== 65 || secret.length !== 16) throw new InputError('This subscription has no usable keys.');
  const plain = Buffer.from(String(text), 'utf8');
  if (plain.length > RECORD - 120) throw new InputError('The notification is too long.');
  const ecdh = createECDH('prime256v1'), serverKey = ecdh.generateKeys(), salt = randomBytes(16);
  const {key, nonce} = secrets({shared: ecdh.computeSecret(clientKey), auth: secret, clientKey, serverKey, salt});
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const size = Buffer.alloc(4); size.writeUInt32BE(RECORD);
  return Buffer.concat([salt, size, Buffer.from([serverKey.length]), serverKey, body]);
}

/** What a browser does with a record: used by the tests to read one back. */
export function decrypt({ecdh, auth}, record) {
  const salt = record.subarray(0, 16), length = record[20], serverKey = record.subarray(21, 21 + length), body = record.subarray(21 + length);
  const {key, nonce} = secrets({shared: ecdh.computeSecret(serverKey), auth: raw(auth), clientKey: ecdh.getPublicKey(), serverKey, salt});
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(body.subarray(body.length - 16));
  const plain = Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString('utf8');
}

const ACTIVE = new Set(['queued', 'running']), QUIET = new Set(['cancelled', 'tonight']);
// A reminder the person set on a chat (workbench/reminders.js) is what they asked to be told at that
// time: a page in front does not swallow it.
const ALWAYS = new Set(['reminder']);
// One reading tells this many things at most. When other news comes with reminders, this many places are theirs.
const MAX_NOTICES = 5, OTHERS_FIRST = 3;
// What a mission run is at, as far as telling goes. A wait for Go is named by the feed (`waitId`: the
// step and when it was asked), so a second wait of the same run is news even when both readings say
// "waiting". A run that ended because nobody answered a wait is `cancelled`, which is quiet, and `expired`.
const runState = (run) => (run.status === 'waiting' && run.waitId ? `waiting:${run.waitId}` : run.status === 'cancelled' && run.expired === true ? 'expired' : run.status);
// What is told when a wait ended with no answer. The entry "A mission waits for you" of that run is then dealt with.
// One wait of one run, for the waits told shortly before their limit: two runs can have a wait of the same id.
// A wait that was given an hour more is another one here: it is told once more before its new limit.
const soonKey = (run) => `${run.id}\n${run.waitId}${run.waitMoreAt ? `\n${run.waitUntil}` : ''}`;
const WAIT_ENDED = 'A mission stopped: nobody said Go in time', WAIT_OPEN = 'A mission waits for you';
// What is told when the limit of a wait passed and its step started by itself (Go by default, missions/wait.js).
export const WENT_ALONE = 'A mission step started by itself';
// The tag of that notice is the one of its run (`went:<run>`): a second step of the same run told with it, in the same reading or read
// from the run later (`aloneOf`), has its own, so that each is told and each keeps its entry.
const wentTag = (runId, waitId) => `went:${runId}:${waitId}`.slice(0, 200);
/**
 * The end of a notice about a wait that ends by itself: when, on the clock of the person (their
 * saved zone, UTC without one), and what happens then. Empty for a wait without a limit.
 */
export function deadlineText(run, timeZone) {
  const at = Date.parse(run?.waitUntil ?? '');
  if (!Number.isFinite(at)) return '';
  const zone = knownZone(timeZone) ? timeZone : 'UTC';
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date(at)).map((item) => [item.type, item.value]));
  return ` Without an answer by ${part.weekday} ${part.day} ${part.month}, ${part.hour}:${part.minute}${zone === 'UTC' ? ' UTC' : ''}, ${run.waitDefault === 'go' ? 'the step starts by itself.' : 'the run stops.'}`;
}
const short = (value, max) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };

/**
 * What changed between two readings of a person's feed. Each notice carries
 * its `kind` (one of EVENTS in notify.mjs), which a person's choices are
 * checked against before anything is sent.
 * @param kept - `(tag) => boolean`: was this reminder already told to the person (it is in their
 *   inbox). Asked on a first reading only.
 * @param waited - what a reading before the restart left for later: its tags (`left`), or `{tag, title}`
 *   as `later` gives them. Used on a first reading only: those that still wait are told then, and only
 *   those. The title names the chat of an answer, which the feed no longer does.
 * @param timeZone - the zone the person saved, for the time a wait ends by itself (`deadlineText`).
 * @param toldWait - `(runId, waitId) => boolean`: was the person told of this wait (their inbox has its entry). Asked on a
 *   first reading only, for the waits that are open: one they were never told about is told then, once. Without it, nothing is asked.
 * @returns `{snapshot, notices, left, later, missed}`; the first reading (no `before`: the gate restarted, or their dsh
 *   was not running) tells nothing, except every due reminder that was not told yet, and what
 *   `waited` names. One that came due while nobody read the feed is told late, never lost, and
 *   never told twice. `left` is the tags of the news this reading had no place for, and `later` the same
 *   with the short title each would show (`{tag, title}`; for an answer, the title of its chat). `missed` is those of
 *   `notices` that say a wait ended while nobody read the feed.
 */
export function changes(before, feed, {kept = () => false, waited = [], timeZone = null, past = [], toldWait = () => true} = {}) {
  // A feed that could not read the missions (`runsFailed`, workbench/index.js) names no run because it knows of none:
  // nothing is said of the runs, and what the reading before knew of them is kept for the next one.
  const unread = feed.runsFailed === true;
  if (unread) feed = {...feed, runs: []};
  const snapshot = {
    pending: new Set((feed.pending ?? []).map((item) => item.id)),
    running: new Map((feed.running ?? []).map((row) => [row.id, row.title])),
    runs: new Map((feed.runs ?? []).map((run) => [run.id, runState(run)])),
    night: new Set((feed.night ?? []).map((item) => item.id)),
    reminders: new Set((feed.reminders ?? []).map((item) => item.id)),
    // The waits that say Go by default when their limit passes: which one, until when, and the names its notice would show.
    waits: new Map((feed.runs ?? []).flatMap((run) => (run.status === 'waiting' && run.waitId && run.waitDefault === 'go' && Number.isFinite(Date.parse(run.waitUntil ?? '')) ? [[run.id, {waitId: String(run.waitId).slice(0, 160), until: Date.parse(run.waitUntil), title: run.waitTitle ? short(run.waitTitle, 80) : ''}]] : []))),
    // The waits already told shortly before their limit (gate/wait-soon.mjs): each is told once. A first reading
    // knows nothing of before: a wait already that close to its limit then counts as told, never told twice.
    soon: new Set((feed.runs ?? []).flatMap((run) => (run.status === 'waiting' && run.waitId && (before && before.runsFirst !== true ? before.soon?.has(soonKey(run)) : soonDue(run, Number.isFinite(Date.parse(feed.at)) ? Date.parse(feed.at) : Date.now())) ? [soonKey(run)] : []))),
    // When the feed says it was read, on the clock its runs are dated with.
    at: Number.isFinite(Date.parse(feed.at)) ? Date.parse(feed.at) : null,
    // The waits that ended while nobody read the feed and that this reading had no place to tell (`past`, below), each
    // as the inbox gave it: the next reading tells them, and the inbox keeps their entry open until then (`waitsSeen`).
    late: unread ? [...(before ? before.late ?? [] : Array.isArray(past) ? past : [])] : [],
    // No reading has read the missions since the first one (the gate restarted, or their agent was away, and the feed could not
    // read them): the first reading that does says of the waits what a first reading says (ended meanwhile, never told, left for later).
    runsFirst: unread && (!before || before.runsFirst === true),
    // The waits a first reading found open and never told, and had no place to tell (their tags): the reading that tells them
    // says so (`missed`), so that a page in front does not swallow them when it did not swallow the first five.
    untold: unread && before ? [...(before.untold ?? [])] : [],
  };
  if (unread && before) Object.assign(snapshot, {runs: new Map(before.runs), waits: new Map(before.waits ?? []), soon: new Set(before.soon ?? [])});
  // A reminder is told once, when it is first read as due. On a first reading nothing says which
  // ones were read before, so the inbox does: what it already keeps was told.
  const tagOf = (item) => short(item.id, 60);
  const isDue = (item) => { const due = Date.parse(item.dueAt); return Number.isFinite(due) && due <= (snapshot.at ?? Date.now()); };
  const fresh = (feed.reminders ?? []).filter((item) => (before ? !(before.reminders ?? new Set()).has(item.id) : isDue(item) && !kept(tagOf(item))));
  // Several can be due at once ("tomorrow morning" puts them all at the same hour). What one reading
  // does not tell is left out of the snapshot, so the next readings tell it: none is dropped.
  const reminders = (room) => {
    for (const item of fresh.slice(room)) snapshot.reminders.delete(item.id);
    return fresh.slice(0, room).map((item) => ({kind: 'reminder', title: short(item.title || 'Reminder', 90), body: short(item.message, 180), tag: tagOf(item), sessionId: item.sessionId ?? null}));
  };
  // A first reading knows nothing of before, except the tags an earlier reading left for later
  // (kept across a restart): it is read as if everything were new, and only those tags are told.
  const names = new Map(waited.map((item) => (typeof item === 'string' ? [item, ''] : [String(item?.tag ?? ''), typeof item?.title === 'string' ? item.title : ''])));
  const only = before ? null : new Set(names.keys());
  // A first reading also asks about the waits whose kept limit passed while nobody read the feed (`past`, from
  // the inbox: the gate was down, or their agent was): one that is no longer the open one ended by itself
  // meanwhile, and that is told now, as it is when it happens under the gate's eyes. One still open is left to
  // the next readings. The inbox then keeps it as closed, so it is told once. Those a reading had no place for are
  // asked about again by the next one (`snapshot.late`), with their wait, and not by their tag only.
  const late = [], lateOf = new Map();
  // The first reading that reads the missions after one that could not is given `past` again: a limit that passed in between is asked about too.
  const again = before?.runsFirst === true && Array.isArray(past) ? past.filter((wait) => !(before.late ?? []).some((old) => old?.runId === wait?.runId && old?.waitId === wait?.waitId)) : [];
  if (!(unread && before)) for (const wait of !before ? (Array.isArray(past) ? past : []) : [...before.late ?? [], ...again]) {
    const run = (feed.runs ?? []).find((item) => String(item?.id) === wait?.runId), count = late.length;
    if (!run || !(wait.until <= (snapshot.at ?? Date.now())) || runState(run) === `waiting:${wait.waitId}`) continue;
    if (wait.answer === 'go') { if (run.status !== 'cancelled') late.push({kind: 'mission_waiting', title: WENT_ALONE, body: short(wait.title ? `${run.name}: nobody answered in time, so the step "${wait.title}" started (Go by default).` : `${run.name}: nobody answered in time, so the step started (Go by default).`, 180), tag: wait.extra === true ? wentTag(run.id, wait.waitId) : `went:${run.id}`, panel: 'missions', closes: `run:${run.id}`, closesWait: wait.waitId, ...(wait.extra === true ? {} : {confirm: {runId: String(run.id), waitId: wait.waitId, until: wait.until, title: wait.title ?? ''}})}); }
    else if (runState(run) === 'expired') late.push({kind: 'mission_failed', title: WAIT_ENDED, body: short(run.name, 180), tag: `run:${run.id}`, panel: 'missions'});
    if (late.length > count) lateOf.set(late.at(-1), wait);
  }
  // A wait that is open at a first reading and that the person was never told about (it opened while the gate was down or
  // their agent away, or after a step started by itself meanwhile): told now, like a wait left for later.
  if (!before) for (const run of feed.runs ?? []) if (run?.status === 'waiting' && run.waitId && !toldWait(String(run.id), String(run.waitId).slice(0, 160))) only.add(`run:${run.id}`);
  if (only && !only.size) {
    const now = late.slice(0, MAX_NOTICES), rest = late.slice(MAX_NOTICES);
    snapshot.late.push(...rest.map((notice) => lateOf.get(notice)));
    return {snapshot, notices: [...reminders(MAX_NOTICES - now.length), ...now], left: rest.map((notice) => String(notice.tag)), later: rest.map((notice) => ({tag: String(notice.tag), title: short(notice.title, LATER_TITLE)})), missed: now};
  }
  const runsFirst = before?.runsFirst === true && !unread;
  const leftUntold = before?.untold ?? [], untold = (notice) => notice.title === WAIT_OPEN && Boolean(notice.waitId) && (Boolean(only) || runsFirst || leftUntold.includes(notice.tag));
  // An answer left for later is no longer in the feed: its chat is named by its tag.
  before ??= {pending: new Set(), running: new Map([...only].filter((tag) => tag.startsWith('turn:')).map((tag) => [tag.slice(5), names.get(tag)])), runs: new Map((feed.runs ?? []).map((run) => [run.id, ''])), night: new Set(), at: null};
  // Beside each notice, how to leave it out of the snapshot: what one reading has no place for is
  // then told by the next ones, as for reminders.
  const notices = [], later = [];
  for (const notice of late) { only?.add(notice.tag); later.push(() => snapshot.late.push(lateOf.get(notice))); notices.push(notice); }
  for (const item of feed.pending ?? []) if (!before.pending.has(item.id)) later.push(() => snapshot.pending.delete(item.id)), notices.push({kind: item.kind === 'question' ? 'question' : 'approval', title: short(item.title || 'The harness needs you', 90), body: short(item.message, 180), tag: item.id, sessionId: item.sessionId ?? null});
  const asked = new Set((feed.pending ?? []).map((item) => item.sessionId));
  for (const [id, title] of before.running) if (!snapshot.running.has(id) && !asked.has(id)) later.push(() => snapshot.running.set(id, title)), notices.push({kind: 'answer', title: 'Answer ready', body: short(title, 180), tag: `turn:${id}`, sessionId: id});
  for (const run of feed.runs ?? []) {
    // Told when the state is new and the run is not at work: a run can end within one
    // reading (the last step after an approval), so its state before need not be "running".
    // A run never read before is told only when it was created after the previous reading (it
    // started and ended within one). Without dates, or when it is older, it tells nothing: it may
    // be an old one that came back into the list, or the previous reading was empty for a moment.
    const was = before.runs.get(run.id) ?? (runsFirst && (names.has(`run:${run.id}`) || (run?.status === 'waiting' && run.waitId && !toldWait(String(run.id), String(run.waitId).slice(0, 160)))) ? '' : undefined), created = Date.parse(run.createdAt);
    const fresh = was === undefined && Number.isFinite(before.at) && Number.isFinite(created) && created > before.at;
    const state = runState(run);
    // A wait that says Go by default was open at the reading before, its limit has passed and the run is no
    // longer at it (nor cancelled: Stop was said): its step started by itself, and the person is told so. The
    // gate asks the run itself before it says so (`confirm`, see `createPushGate`): a Go said by the person
    // just before the limit reads the same here. Under its own tag: what the run does next is told too.
    const alone = before.waits?.get(run.id);
    if (alone && state !== `waiting:${alone.waitId}` && run.status !== 'cancelled' && Number.isFinite(snapshot.at) && snapshot.at >= alone.until) {
      later.push(() => snapshot.waits.set(run.id, alone));
      notices.push({kind: 'mission_waiting', title: WENT_ALONE, body: short(alone.title ? `${run.name}: nobody answered in time, so the step "${alone.title}" started (Go by default).` : `${run.name}: nobody answered in time, so the step started (Go by default).`, 180), tag: late.some((notice) => notice.tag === `went:${run.id}` && notice.closesWait !== alone.waitId) ? wentTag(run.id, alone.waitId) : `went:${run.id}`, panel: 'missions', closes: `run:${run.id}`, closesWait: alone.waitId, confirm: {runId: String(run.id), ...alone}});
    }
    // A wait with a limit that was told and is still open, shortly before its limit: told once more, with what
    // happens at the limit. In place of its entry and its notification (same kind and tag), with Go and Stop.
    if (was === state && run.status === 'waiting' && run.waitId && !snapshot.soon.has(soonKey(run)) && soonDue(run, snapshot.at ?? Date.now())) {
      snapshot.soon.add(soonKey(run)); later.push(() => snapshot.soon.delete(soonKey(run)));
      notices.push(soonNotice(run, snapshot.at ?? Date.now()));
    }
    if ((was === undefined && !fresh) || was === state || ACTIVE.has(run.status) || (QUIET.has(run.status) && state !== 'expired')) continue;
    later.push(() => snapshot.runs.set(run.id, was ?? ''));
    // A wait nobody answered in time: the run stopped by itself, so the person is told.
    if (state === 'expired') { notices.push({kind: 'mission_failed', title: WAIT_ENDED, body: short(run.name, 180), tag: `run:${run.id}`, panel: 'missions'}); continue; }
    // A wait for Go carries which wait it is: the inbox answers that one, and no other (gate/waits.mjs).
    if (run.status === 'waiting' && run.waitId) { notices.push({kind: 'mission_waiting', title: WAIT_OPEN, body: ((main, end) => short(main, Math.max(60, 180 - end.length)) + end)(run.waitTitle ? `${run.name}: say Go or Stop before the step "${run.waitTitle}"${run.waitUntil ? '.' : ''}` : `${run.name}${run.waitUntil ? '.' : ''}`, deadlineText(run, timeZone)), tag: `run:${run.id}`, panel: 'missions', waitId: String(run.waitId).slice(0, 160)}); continue; }
    notices.push({kind: run.status === 'verified' ? 'mission_done' : run.status === 'waiting' ? 'mission_waiting' : 'mission_failed', title: run.status === 'verified' ? 'Mission done' : run.status === 'waiting' ? 'A mission waits for you' : `Mission stopped: ${run.status}`, body: short(run.name, 180), tag: `run:${run.id}`, panel: 'missions'});
  }
  // The morning summary of the night queue, told once when it appears.
  for (const item of feed.night ?? []) if (!(before.night ?? new Set()).has(item.id)) later.push(() => snapshot.night.delete(item.id)), notices.push({kind: 'night', title: short(item.title || 'Night queue', 90), body: short(item.message, 180), tag: short(item.id, 60), panel: 'missions'});
  // Reminders come first, and leave room for the other news of the same reading.
  // One notice per tag: a feed that names a thing twice must not have its second copy "left for later",
  // which would take the first one out of the snapshot too and tell it again at every reading.
  const tags = new Set(), once = notices.map((notice) => (!only || only.has(notice.tag)) && !tags.has(notice.tag) && Boolean(tags.add(notice.tag)));
  const told = notices.filter((_, i) => once[i]), leave = later.filter((_, i) => once[i]);
  const first = reminders(MAX_NOTICES - Math.min(told.length, OTHERS_FIRST)), room = MAX_NOTICES - first.length;
  for (const out of leave.slice(room)) out();
  snapshot.untold = told.slice(room).filter(untold).map((notice) => String(notice.tag));
  return {snapshot, missed: told.slice(0, room).filter((notice) => lateOf.has(notice) || (!only && untold(notice))), notices: [...first, ...told.slice(0, room)], left: told.slice(room).map((notice) => String(notice.tag)), later: told.slice(room).map((notice) => ({tag: String(notice.tag), title: short(notice.kind === 'answer' ? notice.body : notice.title, LATER_TITLE)}))};
}

/**
 * What changed in the items the gate itself raises for a person (nightly
 * upkeep findings, commands it stopped). `before` is the set of ids already
 * seen; the first reading tells nothing.
 */
export function attentionChanges(before, items) {
  const seen = new Set(items.map((item) => item.id));
  if (!before) return {seen, notices: []};
  // Three at a reading: the others are not marked as seen, so the next readings tell them.
  const ids = new Set(), fresh = items.filter((item) => !before.has(item.id) && !ids.has(item.id) && Boolean(ids.add(item.id)));
  for (const item of fresh.slice(3)) seen.delete(item.id);
  return {seen, notices: fresh.slice(0, 3).map((item) => ({kind: 'upkeep', title: short(item.title || 'The harness needs attention', 90), body: short(item.message, 180), tag: short(item.id, 60), ...(item.sessionId ? {sessionId: item.sessionId} : {})}))};
}

// What a notice tells that is over when read (an answer, a run that ended): counted on the app's
// icon until the person looks. The other kinds are states, counted for as long as they wait.
const STATES = new Set(['question', 'approval', 'mission_waiting', 'night', 'upkeep', 'reminder']);

/** The ids of what waits for a person in one reading of their feed; each is the tag its notice carries. */
export function waitingIds(feed) {
  return [
    ...(feed?.pending ?? []).map((item) => String(item.id)),
    ...(feed?.runs ?? []).filter((run) => run.status === 'waiting').map((run) => `run:${run.id}`),
    ...(feed?.night ?? []).map((item) => short(item.id, 60)),
    ...(feed?.reminders ?? []).map((item) => short(item.id, 60)),
  ];
}

/**
 * The number on the icon of the installed app, for one person: what waits for
 * them (in their feed, or raised by the gate) and they have not looked at, plus
 * what they were told since they last looked. Looking (`seen`) clears it; what
 * still waits is not counted again, only what comes after. The time of that
 * look is kept too (`looked`): the gate counts an unread entry of their inbox
 * only when it was told after it.
 *
 * What a person has looked at and what they were told is given by `dump` and
 * taken back by `restore`, so that the gate can keep it across a restart
 * (`createPushGate` does). What waits is read again from the feed.
 */
export function createBadge({maxEvents = 99, maxSeen = 300} = {}) {
  const people = new Map();
  const of = (login) => {
    const key = String(login).toLowerCase();
    if (!people.has(key)) people.set(key, {waiting: new Set(), raised: new Set(), events: new Set(), seen: new Set(), known: {waiting: false, raised: false}, looked: null, fresh: true});
    return people.get(key);
  };
  // What was looked at is forgotten once it no longer waits. Only a real reading of both lists can say so:
  // after a restart, or while their dsh is not running, an id that is missing may still wait.
  const sure = (state) => state.known.waiting && state.known.raised;
  const trim = (state) => { if (sure(state)) for (const id of state.seen) if (!state.waiting.has(id) && !state.raised.has(id)) state.seen.delete(id); };
  const unseen = (state) => new Set([...state.waiting, ...state.raised].filter((id) => !state.seen.has(id)));
  return {
    /** What waits in their feed now (`waitingIds`), read from their running dsh. */
    /** With `runsUnread` (the feed could not read the missions), the runs that waited stay counted, and what was looked at is not forgotten. */
    waiting(login, ids, runsUnread = false) { const state = of(login); state.waiting = new Set([...ids, ...(runsUnread ? [...state.waiting].filter((id) => id.startsWith('run:')) : [])]); state.known.waiting = !runsUnread; trim(state); },
    /** Their dsh is not running: nothing waits live, and what they looked at is kept for when it is back. */
    away(login) { const state = of(login); state.waiting = new Set(); state.known.waiting = false; },
    /** What the gate itself raises for them now. */
    raised(login, ids) { const state = of(login); state.raised = new Set(ids); state.known.raised = true; trim(state); },
    /** A notice they were told about while no page was in front. */
    told(login, notice) { const state = of(login); if (!STATES.has(notice?.kind) && notice?.tag && state.events.size < maxEvents) state.events.add(`${notice.kind}:${notice.tag}`); },
    seen(login) { const state = of(login); state.seen = new Set([...(sure(state) ? [] : state.seen), ...state.waiting, ...state.raised].slice(-maxSeen)); state.events.clear(); },
    /** Something was just kept in their inbox: their next look is worth keeping the time of. */
    noted(login) { of(login).fresh = true; },
    /** They looked at the app at `at` (ms). Kept only when something was told since their last look, so that looking again and again writes nothing. */
    looked(login, at) { const state = of(login); if (state.fresh && Number.isFinite(at)) { state.looked = at; state.fresh = false; } },
    /** When they last looked (ms), as far as it matters: nothing was kept in their inbox between that time and a later look. */
    lookedAt(login) { return of(login).looked ?? -Infinity; },
    count(login) { const state = of(login); return unseen(state).size + state.events.size; },
    /** What the count is made of, one key per thing, so that something counted elsewhere too is counted once. */
    keys(login) { const state = of(login); return new Set([...unseen(state), ...state.events]); },
    /** They read this notice in their inbox: it is no longer counted here either. */
    read(login, {kind, tag} = {}) { const state = of(login); state.events.delete(`${kind}:${tag}`); if (state.waiting.has(tag) || state.raised.has(tag)) state.seen.add(tag); },
    forget(login) { people.delete(String(login).toLowerCase()); },
    /** What to keep of one person: `{seen, events}`, both lists of short texts, and `looked` (a date) once they looked. */
    dump(login) { const state = of(login); return {seen: [...state.seen], events: [...state.events], ...(state.looked === null ? {} : {looked: new Date(state.looked).toISOString()})}; },
    /** Takes back what `dump` gave. What does not look like it is left out. */
    restore(login, kept) {
      const state = of(login), texts = (list, max) => (Array.isArray(list) ? list : []).filter((id) => typeof id === 'string' && id && id.length <= 200).slice(-max);
      state.seen = new Set(texts(kept?.seen, maxSeen)); state.events = new Set(texts(kept?.events, maxEvents));
      state.known = {waiting: false, raised: false};
      const looked = typeof kept?.looked === 'string' ? Date.parse(kept.looked) : NaN;
      state.looked = Number.isFinite(looked) ? looked : null; state.fresh = true;
    },
  };
}

// What one reading left for later is kept per person as tags, each with the short title its notice would
// show (for an answer, the title of its chat) and no other text: this many, each this long at most.
const LATER_TAGS = 50, LATER_TAG = 200, LATER_TITLE = 90, LATER_PEOPLE = 500;

// A person's record of the number on the icon is dropped when nothing touched it for this long.
const BADGE_KEPT_MS = 30 * 86_400_000, BADGE_PEOPLE = 500;

async function post(url, {headers, body}) {
  const response = await fetch(url, {method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000)});
  await response.arrayBuffer().catch(() => {});
  return response.status;
}

/**
 * @param storagePath - the JSON file with the key pair and the devices.
 * @param subject - an https address a push service may contact about misuse.
 * @param people - a function returning `[{user, feed}]` for the people whose
 *   dsh is running; `feed()` reads their `/api/workbench/feed`.
 * @param attention - `(login) => [{id, title, message}]`: what the gate itself
 *   raises for a person, told under the kind `upkeep`.
 * @param send - `(url, {headers, body}) => status`, replaced in the tests.
 * @param origin - the public address of the harness, for the link in a webhook event.
 * @param aheadPath - the JSON file of the reminders to come (gate/reminders-kept.mjs), beside `storagePath` by default.
 * @param known - `(login) => boolean`: is this still someone of the harness. What is kept to tell a reminder later is dropped for the others.
 * @param inboxPath - the JSON file of the notification inbox (gate/inbox.mjs), beside `storagePath` by default.
 * @param badgePath - the JSON file that keeps the number on the app's icon across a restart (beside `storagePath` by default).
 * @param laterPath - the JSON file that keeps, per person, the tags a reading left for later, each with its short title (beside `storagePath` by default).
 * @param webhook - `{lookup, request}`, replaced in the tests (see webhook.mjs).
 * @param aloneOf - `async (user, {runId}) => [{waitId, asked, at, title}] | null`: the steps of this run that started by themselves
 *   (gate/waits.mjs `aloneOf`), or null when the run cannot be asked. Asked when a step is told late as started by itself: the waits of
 *   the same run that opened and ended after it, while nobody read the feed, are told too. Without it, only the wait the gate knew is told.
 * @param wentAlone - `async (user, {runId, waitId}) => true | false | null`: did this wait end with Go by default, its step
 *   started (gate/waits.mjs `answeredOf` says `defaultGo`)? Asked before "A mission step started by itself" is told:
 *   false tells nothing, null (the run could not be read now) asks again at the next reading. Without it, what the feed shows is trusted.
 * The quiet a person asks for, for a while ("Quiet for 1, 4 or 8 hours"), is `inbox.quiet(user)` and
 * `inbox.setQuiet(user, hours)`: its switch is on the inbox page.
 * `left(login)` is called when a person is removed from the harness: the reminders kept to tell them later go at once.
 * @returns `{state, subscribe, unsubscribe, setPrefs, setZone, webhooks, test, notify, recipients, seen, badge, inbox, left, tick, start, idle, dispose}`; `idle()` resolves when what is kept on disk is written.
 */
export function createPushGate({storagePath, subject, origin = subject, webhook = {}, people = () => [], attention = () => [], send = post, now = () => Date.now(), everyMs = 20_000, frontMs = 40_000, log = () => {}, wentAlone = null, aloneOf = null, badgePath = storagePath ? join(dirname(storagePath), 'badge.json') : null, laterPath = storagePath ? join(dirname(storagePath), 'later.json') : null, inboxPath = storagePath ? join(dirname(storagePath), 'inbox.json') : null, aheadPath = storagePath ? join(dirname(storagePath), 'reminders-ahead.json') : null, known = () => true}) {
  if (!storagePath) throw new Error('Push storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, keys: null, devices: []}));
  const owner = (user) => String(user.id ?? user.login);
  const snapshots = new Map(), attended = new Map(), front = new Map(), badges = createBadge();
  let timer = null, busy = false;
  // What each person was told, for their inbox page: kept whether or not a device got it.
  // Read there, a notice no longer counts in the number on the icon.
  // The reminders to come of each person, to tell one that comes due while their dsh is not running (gate/reminders-kept.mjs).
  const ahead = createRemindersKept({storagePath: aheadPath, now, log});
  const inbox = createInbox({storagePath: inboxPath, now, log, onRead: (login, notice) => { if (login) { badges.read(login, notice); keepBadge(login); } }});
  // A notice as the number on the icon counts it: a state by the id of what waits, anything else by its kind too.
  const badgeKey = ({kind, tag}) => (STATES.has(kind) ? tag : `${kind}:${tag}`);
  /**
   * The number for the icon: what waits and was not looked at, what was told since, and what is unread in
   * the inbox, of the last day and told after their last look, each thing once. What was told with the
   * page in front, or handled in the app, stays unread on the inbox page and does not come back on the icon.
   */
  const countFor = (key, login) => new Set([...badges.keys(login), ...inbox.unread(key, 86_400_000, badges.lookedAt(login)).map(badgeKey)]).size;

  // The number on the app's icon across a restart: per person, what they looked at and what they were told
  // since (ids and tags only, never a text), and when they last looked. Written when it changed, whole and renamed (gate/kept.mjs).
  const keptBadges = createKept(badgePath, () => ({version: 1, people: {}}), {log}), written = new Map();
  if (!keptBadges.data.people || typeof keptBadges.data.people !== 'object' || Array.isArray(keptBadges.data.people)) keptBadges.data.people = {};
  for (const [key, record] of Object.entries(keptBadges.data.people)) {
    if (now() - (Date.parse(record?.at ?? '') || 0) >= BADGE_KEPT_MS) { delete keptBadges.data.people[key]; continue; }
    badges.restore(key, record);
    written.set(key, JSON.stringify(badges.dump(key)));
  }
  /** Writes what the number of one person is made of, when it changed. */
  function keepBadge(login) {
    const key = String(login).toLowerCase(), value = badges.dump(key), text = JSON.stringify(value);
    if ((written.get(key) ?? '{"seen":[],"events":[]}') === text) return;
    written.set(key, text);
    const all = keptBadges.data.people;
    if (!value.seen.length && !value.events.length && !value.looked) delete all[key];
    else Object.defineProperty(all, key, {value: {...value, at: new Date(now()).toISOString()}, enumerable: true, writable: true, configurable: true});
    // Bounded: the records nobody touched for the longest go first.
    const keys = Object.keys(all);
    if (keys.length > BADGE_PEOPLE) for (const old of keys.sort((a, b) => String(all[a]?.at).localeCompare(String(all[b]?.at))).slice(0, keys.length - BADGE_PEOPLE)) { delete all[old]; written.delete(old); }
    keptBadges.save();
  }
  // What a reading had no place for (five things at most are told at once) is told by the next one. A
  // restart forgets the reading before, so the tags left for later are kept: the first reading after it
  // tells those that still wait, once.
  const keptLater = createKept(laterPath, () => ({version: 1, people: {}}), {log});
  if (!keptLater.data.people || typeof keptLater.data.people !== 'object' || Array.isArray(keptLater.data.people)) keptLater.data.people = {};
  // `titles` runs beside `tags`, one for one. A file written before titles were kept has none: its tags still load.
  const laterOf = (key) => {
    const record = Object.hasOwn(keptLater.data.people, key) ? keptLater.data.people[key] : null, titles = Array.isArray(record?.titles) ? record.titles : [];
    return (Array.isArray(record?.tags) ? record.tags : []).map((tag, i) => ({tag, title: typeof titles[i] === 'string' ? short(titles[i], LATER_TITLE) : ''})).filter(({tag}) => typeof tag === 'string' && tag && tag.length <= LATER_TAG).slice(0, LATER_TAGS);
  };
  /** Writes what one person's last reading left for later (`{tag, title}`), when it changed. */
  function keepLater(key, left) {
    const all = keptLater.data.people, kept = left.filter(({tag}) => tag && tag.length <= LATER_TAG).slice(0, LATER_TAGS).map(({tag, title}) => ({tag, title: short(title, LATER_TITLE)}));
    if (JSON.stringify(laterOf(key)) === JSON.stringify(kept)) return;
    if (!kept.length) delete all[key];
    else Object.defineProperty(all, key, {value: {tags: kept.map((item) => item.tag), titles: kept.map((item) => item.title), at: new Date(now()).toISOString()}, enumerable: true, writable: true, configurable: true});
    const keys = Object.keys(all);
    if (keys.length > LATER_PEOPLE) for (const old of keys.sort((a, b) => String(all[a]?.at).localeCompare(String(all[b]?.at))).slice(0, keys.length - LATER_PEOPLE)) delete all[old];
    keptLater.save();
  }
  // A person's webhook is kept in the same file, so it shares this store.
  const webhooks = createWebhooks({store, origin, now, log, ...webhook});

  const keysOf = async () => (await store.read()).keys ?? store.change((data) => (data.keys ??= newKeys()));
  const view = ({id, label, createdAt, lastSentAt}) => ({id, label, createdAt, lastSentAt: lastSentAt ?? null});

  async function state(user) {
    const keys = await keysOf(), data = await store.read();
    return {publicKey: keys.publicKey, devices: data.devices.filter((device) => device.owner === owner(user)).map(view), maxDevices: MAX_DEVICES, ...prefsView(personIn(data, owner(user))), webhook: await webhooks.state(user)};
  }

  // A person's choices live beside their devices, under `people[<owner>]`.
  // `quietNow` is what an open tab goes by: the quiet hours, or the quiet asked for a while. `pauseMs` is how long that
  // one still lasts (0 when there is none), so that a tab can count it down on its own clock, right or wrong.
  const prefsView = (person) => { const pause = pauseOf(person, now()); return {kinds: EVENTS, events: eventsOf(person), quiet: quietOf(person), quietNow: quietAt(person, now()), pause, pauseMs: pause ? Date.parse(pause) - now() : 0, held: person?.held?.count ?? 0}; };
  const personOf = (data, user) => personMade(data, owner(user), user.login);

  /** Keeps which kinds of events a person wants to be told about, and their quiet hours. */
  function setPrefs(user, {events, quiet} = {}) {
    return store.change((data) => {
      const person = personOf(data, user);
      if (events !== undefined) setEvents(person, events);
      if (quiet !== undefined) setQuiet(person, quiet);
      return prefsView(person);
    });
  }

  /** The quiet a person asked for, for a while: `{until, hours}`; `until` is an ISO date, or null when pushes are told. */
  const pause = async (user) => ({until: pauseOf(personIn(await store.read(), owner(user)), now()), hours: PAUSE_HOURS});
  /**
   * Silences the pushes of a person for `hours` (one of PAUSE_HOURS), or resumes them now (0).
   * Everything still lands in their inbox; when it is over, the next reading sends one summary.
   */
  const setPauseFor = (user, hours) => store.change((data) => ({until: setPause(personOf(data, user), hours, now()), hours: PAUSE_HOURS}));

  // The zone of the browser, written only where no zone is stored: one the person saved stays.
  const zoneInto = (person, timeZone) => { if (knownZone(timeZone) && !quietOf(person).timeZone) person.quiet = {...quietOf(person), timeZone}; return quietOf(person).timeZone; };

  /**
   * Keeps the time zone a browser reports (an IANA name), when the person has
   * none stored yet: "Monday morning" and the quiet hours are read in it.
   * A name the runtime does not know is left out.
   * @returns `{timeZone}`: the zone now stored, or null.
   */
  async function setZone(user, timeZone) {
    const stored = quietOf(personIn(await store.read(), owner(user))).timeZone;
    if (stored || !knownZone(timeZone)) return {timeZone: stored};
    return store.change((data) => ({timeZone: zoneInto(personOf(data, user), timeZone)}));
  }

  // The sign-in a device was turned on in, or last seen with: the short id the Signed-in browsers page
  // names it by (gate/browsers.mjs `shortId`), never a cookie value or a stored key.
  const sessionOf = (value) => (typeof value === 'string' && /^[0-9a-f]{12}$/.test(value) ? value : null);

  /**
   * Keeps a browser's subscription; the same browser again replaces its entry. `timeZone` is the browser's own, see `setZone`.
   * `session` is the sign-in it was made with (`sessionOf`): when that browser is signed out from another one, its device goes too (`signedOut`).
   */
  async function subscribe(user, subscription, label, timeZone, session) {
    const endpoint = String(subscription?.endpoint ?? '');
    if (endpoint.length > 2000 || !serviceOf(endpoint)) throw new InputError('This browser gave an address that is not a known push service.');
    const p256dh = String(subscription?.keys?.p256dh ?? ''), auth = String(subscription?.keys?.auth ?? '');
    if (raw(p256dh).length !== 65 || raw(auth).length !== 16) throw new InputError('This subscription has no usable keys.');
    await keysOf();
    return store.change((data) => {
      data.devices = data.devices.filter((device) => device.endpoint !== endpoint);
      if (data.devices.filter((device) => device.owner === owner(user)).length >= MAX_DEVICES) throw new InputError('Device limit reached: remove one first.');
      const device = {id: randomUUID(), owner: owner(user), login: user.login, endpoint, p256dh, auth, label: short(label || 'Browser', 60), createdAt: new Date(now()).toISOString(), lastSentAt: null, ...(sessionOf(session) ? {session: sessionOf(session)} : {})};
      data.devices.push(device);
      zoneInto(personOf(data, user), timeZone);
      return view(device);
    });
  }

  /**
   * A page of a browser that holds a subscription says so: its device is tied to the sign-in the page
   * was asked with. A browser signs in again now and then, and a device turned on before sign-ins were
   * kept has none. Written only when it changed.
   * @returns `{known}`: false when this person has no device with that address (it was removed here).
   */
  async function here(user, {endpoint, session} = {}) {
    const address = typeof endpoint === 'string' ? endpoint : '', id = sessionOf(session);
    const mine = (data) => data.devices.find((item) => item.owner === owner(user) && item.endpoint === address);
    const found = address ? mine(await store.read()) : null;
    if (!found) return {known: false};
    if (!id || found.session === id) return {known: true};
    return store.change((data) => { const device = mine(data); if (device) device.session = id; return {known: Boolean(device)}; });
  }

  /**
   * Sign-ins of this person were ended from elsewhere (the Signed-in browsers page, or an admin): the
   * devices turned on in those browsers go with them, so nothing more is told there. The others stay.
   * @param sessions - the short ids of the sign-ins that ended.
   * @returns how many devices were removed.
   */
  async function signedOut(user, sessions) {
    const ids = new Set((Array.isArray(sessions) ? sessions : []).map(sessionOf).filter(Boolean));
    const gone = (device) => device.owner === owner(user) && ids.has(device.session);
    if (!ids.size || !(await store.read()).devices.some(gone)) return 0;
    return store.change((data) => { const before = data.devices.length; data.devices = data.devices.filter((device) => !gone(device)); return before - data.devices.length; });
  }

  /** Removes one device by id, or by the address its browser holds. */
  function unsubscribe(user, {id, endpoint} = {}) {
    return store.change((data) => {
      const device = data.devices.find((item) => item.owner === owner(user) && ((id && item.id === id) || (endpoint && item.endpoint === endpoint)));
      if (!device) throw new InputError('Device not found.', 404);
      data.devices = data.devices.filter((item) => item !== device);
      return view(device);
    });
  }

  /** Sends one notice to every device of a person (by owner key); a device its service forgot is dropped. */
  async function deliver(key, notice) {
    const keys = await keysOf(), devices = (await store.read()).devices.filter((device) => device.owner === key);
    const gone = [], sent = [];
    for (const device of devices) {
      try {
        const status = await send(device.endpoint, {
          headers: {authorization: vapid({endpoint: device.endpoint, keys, subject, now: now()}), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '3600', urgency: 'high', topic: b64(notice.tag ?? 'harness').replace(/[^A-Za-z0-9_-]/g, '').slice(-32)},
          body: encrypt(device, JSON.stringify(notice)),
        });
        if (status === 404 || status === 410) { gone.push(device.id); log(`push: "${device.label}" of @${device.login} is no longer known to its push service, forgotten`); }
        else if (status >= 200 && status < 300) sent.push(device.id);
        else log(`push: ${new URL(device.endpoint).hostname} answered ${status}`);
      } catch (error) { log(`push: ${error.message}`); }
    }
    if (gone.length || sent.length) await store.change((data) => {
      data.devices = data.devices.filter((device) => !gone.includes(device.id));
      for (const device of data.devices) if (sent.includes(device.id)) device.lastSentAt = new Date(now()).toISOString();
    });
    return {sent: sent.length, removed: gone.length, devices: devices.length};
  }

  async function test(user) {
    const result = await deliver(owner(user), {title: 'Notifications are on', body: 'This device will hear from the harness when no tab is open.', tag: 'test'});
    if (!result.devices) throw new InputError('Turn notifications on in this browser first.', 409);
    if (!result.sent) throw new InputError('The push service did not accept the test.', 502);
    return result;
  }

  /**
   * A page of this person is in front of them: nothing is pushed for a moment, and the number on the app's icon starts again from zero.
   * `away`: they just left the page. The number starts again from zero too, and no page is in front any more (the mark an earlier look left is dropped; another page still in front marks it again): what comes next is told.
   */
  const seen = (login, {away = false} = {}) => { if (away) front.delete(String(login).toLowerCase()); else front.set(String(login).toLowerCase(), now()); badges.seen(login); badges.looked(login, now()); keepBadge(login); };

  /**
   * The number for the icon of the installed app (see `createBadge`), read
   * now: from the person's dsh when it is running (never started for this),
   * and from what the gate raises for them.
   * @returns `{count}`.
   */
  async function badge(user) {
    const mine = (await people()).find((entry) => owner(entry.user) === owner(user));
    let ids = null;
    let unreadRuns = false;
    if (mine) try { const value = await mine.feed(); ids = waitingIds(value); unreadRuns = value?.runsFailed === true; } catch { ids = null; }
    if (!mine) badges.away(user.login);
    else if (ids) badges.waiting(user.login, ids, unreadRuns);
    try { const items = await attention(user.login); badges.raised(user.login, (Array.isArray(items) ? items : []).map((item) => short(item.id, 60))); } catch { /* the last reading stays */ }
    keepBadge(user.login);
    return {count: countFor(owner(user), user.login)};
  }

  /**
   * Tells one person what happened, unless they chose not to hear of that
   * kind. Their webhook gets it at once: it is for a machine, so a page in
   * front and quiet hours do not hold it. For their devices, the notice is
   * kept for the summary during quiet hours. `evenInFront` is for what no
   * page shows by itself (a weekly summary, a budget alert): a page in front
   * must not swallow it.
   */
  async function announce(key, login, notices, pushed = true, {evenInFront = false} = {}) {
    if (!notices.length) return 0;
    const person = personIn(await store.read(), key);
    let sent = 0;
    for (const notice of notices) {
      if (!allows(person, notice.kind)) continue;
      await webhooks.send(key, notice);
      if (!evenInFront && !ALWAYS.has(notice.kind) && now() - (front.get(String(login).toLowerCase()) ?? 0) < frontMs) continue;
      // Their inbox keeps it, with or without a device, in quiet hours too.
      inbox.add(key, login, notice);
      // The wait this run stopped on can no longer be answered: its entry is read, so the icon counts one thing for the run.
      if (notice.kind === 'mission_failed' && notice.title === WAIT_ENDED) inbox.read(key, {kind: 'mission_waiting', tag: notice.tag});
      // The same for the wait a step started by itself after: its own entry (kept just above, under another tag) says what happened.
      // Only the entry of that wait: told late, the run may already wait before a later step, and that entry is still to answer.
      if (notice.kind === 'mission_waiting' && notice.title === WENT_ALONE && notice.closes) inbox.read(key, {kind: 'mission_waiting', tag: notice.closes, ...(notice.closesWait ? {waitId: notice.closesWait} : {})});
      badges.noted(login);
      if (!pushed) continue;
      badges.told(login, notice);
      keepBadge(login);
      // "A mission wait ends soon" is not held for the summary: when quiet hours end, the wait is over. The inbox keeps it.
      if (quietAt(person, now())) { if (notice.title !== SOON_TITLE) await store.change((data) => { hold(personMade(data, key, login), notice, now()); }); continue; }
      // The device also gets the number for the app's icon: its worker sets it with no page open.
      sent += (await deliver(key, {...notice, badge: countFor(key, login)})).sent;
    }
    return sent;
  }

  /**
   * Tells one person something the gate decided to say by itself (their week
   * in short, a budget alert). Their choices, their webhook and their quiet
   * hours apply as for anything else.
   * @returns how many devices got it.
   */
  async function notify(user, notice) {
    const key = owner(user), pushed = (await store.read()).devices.some((device) => device.owner === key);
    return announce(key, user.login, [notice], pushed, {evenInFront: true});
  }

  /** Who can be told anything at all (a device, or a webhook), with the time zone they saved for their quiet hours, or null. */
  async function recipients() {
    const data = await store.read();
    const owners = new Map([...(await webhooks.owners()), ...data.devices.map((device) => [device.owner, device.login])]);
    return [...owners].map(([key, login]) => ({login, timeZone: quietOf(personIn(data, key)).timeZone}));
  }

  /**
   * Quiet hours that ended (or were turned off): one summary of what was held, not a burst.
   * What was held is forgotten only once a device got the summary. A failed
   * delivery is tried again after a wait (RETRY_AFTER_MS), a few times, then
   * dropped: a device that always answers 403 must not be tried forever.
   */
  async function flush() {
    let sent = 0;
    for (const [key, person] of Object.entries((await store.read()).people ?? {})) {
      const held = person.held;
      if (!held?.count || quietAt(person, now()) || now() < (Date.parse(held.retryAt ?? '') || 0)) continue;
      // Nothing counted (it was all looked at): a summary then leaves the number on the icon as it is.
      const waits = countFor(key, person.login ?? key);
      const notice = {...digest({held}), ...(waits ? {badge: waits} : {})}, result = await deliver(key, notice);
      sent += result.sent;
      await store.change((data) => {
        const record = personIn(data, key), kept = record?.held;
        if (!kept) return;
        // Told, or nobody left to tell (no device, or every device was forgotten by its service).
        if (result.sent || result.removed >= result.devices) {
          // What was held while the summary was on its way stays for the next one.
          const later = kept.count - held.count;
          if (later > 0) record.held = {count: later, items: kept.items.slice(-later), ...(pauseOf(record, now()) ? {pause: true} : {})};
          else delete record.held;
          return;
        }
        const tries = (kept.tries ?? 0) + 1;
        if (tries > RETRY_AFTER_MS.length) { delete record.held; log(`push: the summary of the quiet hours of @${person.login} was dropped after ${tries} tries`); return; }
        kept.tries = tries; kept.retryAt = new Date(now() + RETRY_AFTER_MS[tries - 1]).toISOString();
      });
    }
    return sent;
  }

  /** One reading of everyone who has a device or a webhook, or whose dsh is running: their feed, then what the gate raises. */
  async function tick() {
    if (busy) return {skipped: 'busy'};
    busy = true;
    let sent = 0;
    try {
      const devices = new Set((await store.read()).devices.map((device) => device.owner));
      // Everyone to tell: the people with a device, and those with a webhook.
      const owners = new Map([...(await webhooks.owners()), ...(await store.read()).devices.map((device) => [device.owner, device.login])]);
      const here = new Set();
      // Everyone whose dsh is running is read: someone with no device still has an inbox.
      for (const {user, feed, ask} of await people()) {
        owners.set(owner(user), user.login);
        here.add(owner(user));
        // Done and In an hour pressed on a notification while this dsh was away are handed to it first: its feed then says what is true.
        // An In an hour whose hour passed without being told (their dsh came back just before this tick) is told now.
        if (ask) await ahead.deliver(owner(user), ask, {announce: async (notices) => { sent += await announce(owner(user), user.login, notices, devices.has(owner(user))); }}).catch(() => 0);
        let value;
        const asked = ++readings;
        try { value = await feed(); } catch { continue; }
        badges.waiting(user.login, waitingIds(value), value?.runsFailed === true);
        // A first reading (a restart, or a dsh that was away) asks the inbox which due reminders were told.
        keepAhead(user, value, asked);
        // A first reading that could not read the missions is taken as it is: the reminders and the approvals are told at once. What a first
        // reading says of the waits (ended meanwhile, never told, left for later) is said by the first one that reads them (`runsFirst`, in `changes`).
        // The first reading that reads the missions after one that could not counts as a first one for what it says of the waits.
        const first = !snapshots.has(owner(user)) || snapshots.get(owner(user)).runsFirst === true;
        const {snapshot, notices, later, missed: lateTold = []} = changes(snapshots.get(owner(user)), value, {past: snapshots.has(owner(user)) && !(snapshots.get(owner(user)).runsFirst === true && value?.runsFailed !== true) ? [] : inbox.waitsPast(owner(user), Number.isFinite(Date.parse(value?.at)) ? Date.parse(value.at) : now()), kept: (tag) => inbox.has(owner(user), {kind: 'reminder', tag}) || ahead.told(owner(user), tag), waited: laterOf(owner(user)), toldWait: (runId, waitId) => inbox.hasWait(owner(user), runId, waitId), timeZone: quietOf(personIn(await store.read(), owner(user))).timeZone});
        // "A step started by itself" is said only once the run itself says so (`wentAlone`).
        // A wait that ended while nobody read the feed, or that opened then (told at a first reading), is news no page shows by itself: the page
        // in front, often the app the person just opened, which started their agent, must not swallow it.
        const sure = [], missed = [], unsure = [], lateRuns = [];
        for (const notice of notices) {
          const {confirm, ...told} = notice, into = lateTold.includes(notice) || confirm?.late === true || first && (notice.title === WENT_ALONE || notice.title === WAIT_ENDED || (notice.title === WAIT_OPEN && notice.waitId)) ? missed : sure;
          if (!confirm) { into.push(notice); continue; }
          let said = true;
          if (wentAlone) try { said = await wentAlone(user, {runId: confirm.runId, waitId: confirm.waitId}); } catch { said = null; }
          // The run answered about a wait that ended while nobody read the feed: its later waits may have ended meanwhile too.
          if (said !== null && into === missed && notice.tag === `went:${confirm.runId}`) lateRuns.push(confirm);
          if (said === true) into.push(told);
          // Not known now: the wait is put back, so the next reading asks again. One that ended while nobody read the feed stays so (`late`):
          // the reading that can ask its run tells it with a page in front too.
          else if (said !== false) { snapshot.waits.set(confirm.runId, {waitId: confirm.waitId, until: confirm.until, title: confirm.title, ...(into === missed ? {late: true} : {})}); unsure.push(confirm); }
        }
        // The waits of the same run that opened after that one and whose step started by itself too were never known here (one entry per
        // run in the inbox): each is told by the next reading, under its own tag, unless a step of that run was already told so since.
        for (const known of aloneOf ? lateRuns : []) {
          let steps = null;
          try { steps = await aloneOf(user, {runId: known.runId}); } catch { /* not known: only the wait the gate knew is told */ }
          const said = inbox.list(owner(user)).filter((entry) => entry.kind === 'mission_waiting' && entry.tag === `went:${known.runId}`).map((entry) => Date.parse(entry.at));
          for (const step of (Array.isArray(steps) ? steps : []).slice(0, 50)) {
            if (typeof step?.waitId !== 'string' || step.waitId === known.waitId || !(step.asked >= known.until) || !(step.at <= (snapshot.at ?? now()))) continue;
            if (snapshot.waits.get(known.runId)?.waitId === step.waitId || snapshot.late.some((wait) => wait.runId === known.runId && wait.waitId === step.waitId)) continue;
            // Told by this very reading (it ended under the gate's eyes, with its own tag): not once more by the next.
            if (notices.some((notice) => notice.title === WENT_ALONE && notice.closes === `run:${known.runId}` && notice.closesWait === step.waitId)) continue;
            if (said.some((at) => at >= step.at) || inbox.has(owner(user), {kind: 'mission_waiting', tag: wentTag(known.runId, step.waitId)})) continue;
            snapshot.late.push({runId: known.runId, waitId: step.waitId, until: step.at, answer: 'go', title: typeof step.title === 'string' ? short(step.title, 80) : '', extra: true});
          }
        }
        snapshots.set(owner(user), snapshot);
        // A reading that could not read the missions says nothing of the runs: what was left for later about them stays kept.
        keepLater(owner(user), value?.runsFailed === true ? [...later, ...laterOf(owner(user)).filter(({tag}) => /^(run|went):/.test(tag) && !later.some((item) => item.tag === tag))] : later);
        sent += await announce(owner(user), user.login, sure, devices.has(owner(user)));
        if (missed.length) sent += await announce(owner(user), user.login, missed, devices.has(owner(user)), {evenInFront: true});
        // What the inbox keeps of each wait it has an entry for: its limit while it is open, or that it is closed (gate/inbox.mjs).
        // The entry of a wait whose end is still to be told (no place at this reading, or its run could not be asked) stays open there:
        // a gate that stops before it is told asks about it again at its first reading.
        // The same for a step that started by itself under the gate's eyes and that this reading had no place to tell (its wait is put back in the snapshot).
        // An entry "A mission wait ends soon" whose wait was given an hour more since names the new limit, on the clock of the person.
        const zone = quietOf(personIn(await store.read(), owner(user))).timeZone;
        inbox.waitsSeen(owner(user), value?.runsFailed === true ? null : value?.runs, [...snapshot.late, ...unsure, ...[...snapshot.waits].map(([runId, wait]) => ({runId: String(runId), waitId: wait.waitId}))], (run) => deadlineText(run, zone));
      }
      // A dsh that stopped starts from a clean reading when it is back.
      for (const key of snapshots.keys()) if (!here.has(key)) snapshots.delete(key);
      for (const [key, login] of owners) if (!here.has(key)) badges.away(login);
      // A reminder that came due while its person's dsh is not running is told from what was kept of their last feed.
      // It counts as told once its announce returned; one person's failure does not stop the others.
      sent += await ahead.tell(here, {only: known, announce: async ({key, login, notices}) => { const reached = await announce(key, login, notices, devices.has(key)); keepBadge(login); return reached; }});
      // What the gate raises needs no running dsh: the upkeep runs at night.
      for (const [key, login] of owners) {
        let items;
        try { items = await attention(login); } catch { continue; }
        badges.raised(login, (Array.isArray(items) ? items : []).map((item) => short(item.id, 60)));
        const {seen: ids, notices} = attentionChanges(attended.get(key), Array.isArray(items) ? items : []);
        attended.set(key, ids);
        sent += await announce(key, login, notices, devices.has(key));
      }
      for (const key of attended.keys()) if (!owners.has(key)) attended.delete(key);
      for (const login of owners.values()) keepBadge(login);
      sent += await flush();
      return {sent};
    } finally { busy = false; }
  }

  /**
   * A reading of the reminders only, outside the tick: what a person just changed reaches what is kept
   * for them (gate/reminders-kept.mjs) at once, not at the next tick. A reminder set a few seconds
   * before their dsh stops was otherwise lost from the kept list, and told late. Nothing is announced
   * here and no dsh is started; a feed that does not answer within `withinMs` is left as it was.
   * @param login - one person, or everyone whose dsh is running when left out (before the gate stops them).
   * @returns how many feeds were read.
   */
  // The tick and these readings can cross: each reading has a number when it is asked, and one asked before
  // the reading already kept for that person (or before they were removed) is older news, and changes nothing.
  let readings = 0;
  const keptFrom = new Map(), leftFrom = new Map();
  function keepAhead(user, value, asked) {
    const key = owner(user);
    if (asked < (keptFrom.get(key) ?? 0) || asked < (leftFrom.get(String(user.login).toLowerCase()) ?? 0)) return;
    keptFrom.set(key, asked);
    ahead.keep(key, user.login, value);
  }
  /** This person left the harness: what is kept for them goes, and no reading on its way brings it back. */
  function left(login) {
    const name = String(login ?? '').toLowerCase();
    clearTimeout(soon.get(login)); soon.delete(login);
    if (leftFrom.size > 500) leftFrom.clear();
    if (name) leftFrom.set(name, ++readings);
    return ahead.forget(login);
  }
  async function keepReminders({login, withinMs = 1500} = {}) {
    let read = 0, list = [];
    try { list = (await people()).filter(({user}) => login == null || user.login === login); } catch { /* nobody to read */ }
    await Promise.all(list.map(async ({user, feed}) => {
      let late;
      const asked = ++readings;
      try {
        const value = await Promise.race([feed(), new Promise((_, no) => { late = setTimeout(() => no(new Error('late')), withinMs); })]);
        keepAhead(user, value, asked); read++;
      } catch { /* the tick reads it again */ } finally { clearTimeout(late); }
    }));
    await ahead.idle();
    return read;
  }
  // One reading a moment after the last change of a person: several changes in a row make one.
  const soon = new Map();
  function remindersChanged(login, afterMs = 500) {
    if (typeof login !== 'string' || !login || soon.size > 500) return;
    clearTimeout(soon.get(login));
    const wait = setTimeout(() => { soon.delete(login); keepReminders({login}).catch((error) => log(`push: reminders of @${login} were not read: ${error.message}`)); }, afterMs);
    wait.unref?.();
    soon.set(login, wait);
  }

  /**
   * Watches one `POST /api/workbench/act` on its way to a person's dsh: once it is answered, their
   * reminders are read again when its action can change them (`actChangesReminders`), and only then.
   * The body is looked at as it passes, never held back: call this before the request is piped on.
   * A body that is too large, cut short or packed in a way this does not read counts as one that can.
   */
  function afterAct(req, res, login, afterMs) {
    const chunks = [];
    let size = 0, whole = !req.headers?.['content-encoding'];
    req.on('data', (chunk) => { size += chunk.length; if (size <= ACT_MAX) chunks.push(Buffer.from(chunk)); else { whole = false; chunks.length = 0; } });
    req.once('error', () => { whole = false; });
    res.once('finish', () => { if (!whole || req.complete === false || actChangesReminders(Buffer.concat(chunks))) remindersChanged(login, afterMs); });
  }

  /**
   * Done or In an hour pressed on the notification of a reminder (`{act: 'done' | 'later', tag}`). While the person's
   * dsh is not running the gate takes it (gate/reminders-kept.mjs `act`) and no dsh is started: `{kept: true}`.
   * `{kept: false}`: their dsh runs, or the gate does not know this notice, and the worker asks the dsh as before.
   * `{kept: false, open: true}`: the notice is an old one of a reminder due again at a newer time, the worker opens the app.
   */
  async function reminderAct(user, {act, tag} = {}) {
    let away = false;
    try { away = !(await people()).some((one) => owner(one.user) === owner(user)); } catch { /* not known: the dsh answers */ }
    const taken = away ? ahead.act(owner(user), user.login, {act, tag}) : null;
    // An old notice of a reminder that is due again at a newer time: nothing is done, and the worker opens the app without asking the dsh first.
    if (taken?.stale) return {kept: false, open: true};
    if (taken) await ahead.idle();
    // Done after In an hour, once that hour was told from here: its notice is read too, it no longer counts on the icon.
    if (taken?.closes) inbox.read(owner(user), {kind: 'reminder', tag: taken.closes});
    // And the notice of an hour the dsh took before that, when the reminder was snoozed again from its first notice (`also`).
    for (const one of Array.isArray(taken?.also) ? taken.also : []) inbox.read(owner(user), {kind: 'reminder', tag: one});
    // Not taken, and the notice is one an In an hour taken here led to: the tag their dsh names that reminder by (`tag`), for the worker.
    const of = taken ? null : ahead.of(owner(user), tag);
    return {kept: Boolean(taken), ...(taken?.until ? {until: taken.until} : {}), ...(of ? {tag: of} : {})};
  }

  function start() { if (!timer && everyMs > 0) { timer = setInterval(() => tick().catch((error) => log(`push: ${error.message}`)), everyMs); timer.unref?.(); } }
  return {state, subscribe, unsubscribe, here, signedOut, setPrefs, setZone, webhooks, test, notify, recipients, seen, badge, left, keepReminders, remindersChanged, afterAct, tick, start, idle: () => Promise.all([keptBadges.idle(), keptLater.idle(), inbox.idle(), ahead.idle()]),
    /** The notification inbox of a person (gate/inbox.mjs): `list(user)`, `read(user, {id} | {kind, tag})`, `readAll(user)`. */
    inbox: {reminderAct, list: (user) => inbox.list(owner(user)), read: (user, which) => inbox.read(owner(user), which), readAll: (user, ids) => inbox.readAll(owner(user), ids), quiet: pause, setQuiet: setPauseFor,
      // For Go and Stop from the inbox page (gate/waits.mjs): one entry, and what came of its answer.
      get: (user, id) => inbox.get(owner(user), id), settle: (user, id, outcome) => inbox.settle(owner(user), id, outcome), reread: (user, id, outcome) => inbox.reread(owner(user), id, outcome),
      // An hour more was asked from the inbox page: an entry "A mission wait ends soon" names the new limit, on the clock of the person.
      moved: async (user, id, limit) => inbox.moved(owner(user), id, limit?.until, deadlineText({waitUntil: limit?.until, waitDefault: limit?.answer}, quietOf(personIn(await store.read(), owner(user))).timeZone))}, dispose() { clearInterval(timer); timer = null; for (const wait of soon.values()) clearTimeout(wait); soon.clear(); }};
}

/** The most of a body sent to `POST /api/workbench/act` that is looked at: the workbench refuses a larger one. */
export const ACT_MAX = 64 * 1024;
/**
 * Whether a body sent to `POST /api/workbench/act` can change the reminders: its action is one of
 * `REMINDER_ACTIONS` (workbench/reminders.js), the only ones the workbench sends to `changeReminders`.
 * `raw` is the body as it was sent (a Buffer or a text). A body that can not be read here says yes:
 * in doubt the reminders are read again, a reading too many costs nothing and one too few loses a reminder.
 */
export function actChangesReminders(raw) {
  let body;
  try { body = JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw)); } catch { return true; }
  // Read as the workbench reads it: by the name of the action, of an object.
  return REMINDER_ACTIONS.includes(body?.action);
}

/** The worker a browser keeps for the harness: it shows a notice, sets the number on the app's icon and opens the chat. */
export const WORKER = `self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',(event)=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',(event)=>{
  let notice={};try{notice=event.data?event.data.json():{};}catch{}
  // The number on the icon of the installed app, where the browser has one (nothing happens elsewhere).
  try{if(Number.isInteger(notice.badge)&&self.navigator&&typeof self.navigator.setAppBadge==='function')event.waitUntil((notice.badge>0?self.navigator.setAppBadge(notice.badge):self.navigator.clearAppBadge()).catch(()=>{}));}catch{}
  // What this notice makes out of date goes from the screen (the wait of a step that started by itself, with its Go and Stop).
  // Only the notification of that wait (closesWait): a later wait of the same run has the same tag, and is still open.
  try{if(notice.closes&&typeof self.registration.getNotifications==='function')event.waitUntil(self.registration.getNotifications({tag:String(notice.closes)}).then((list)=>{for(const old of list)if(!notice.closesWait||(old.data&&old.data.waitId===notice.closesWait))old.close();}).catch(()=>{}));}catch{}
  // A notice with the tag of an earlier one takes its place (a run that waits a second time): it alerts again.
  // renotify is only valid with a tag, and there always is one here.
  // Buttons on the notification, where the browser shows them (two or more): Done and In an hour on a
  // reminder, Go and Stop on a step that waits. Elsewhere the notification is as it always was.
  const buttons=vxButtons(notice);
  event.waitUntil(self.registration.showNotification(String(notice.title||'Vertex Harness'),{body:String(notice.body||''),tag:String(notice.tag||'harness'),renotify:true,icon:'/__harness/icon.png',...(buttons.length?{actions:buttons}:{}),data:{sessionId:notice.sessionId||null,panel:notice.panel||null,kind:notice.kind||null,tag:notice.tag||null,of:notice.of||null,inbox:notice.inbox===true,waitId:notice.waitId||null}}));
});
// A reminder is named by its tag: "reminder:<id>:<the minute it was due>" (workbench/reminders.js dueNotices).
const vxReminder=(tag)=>/^reminder:([^:]{1,40}):([0-9a-z]{1,12})$/.exec(String(tag||''));
function vxButtons(notice){
  let max=0;try{max=Number(self.Notification&&self.Notification.maxActions)||0;}catch{}
  if(max<2||!notice)return [];
  if(notice.kind==='reminder'&&vxReminder(notice.tag))return [{action:'done',title:'Done'},{action:'later',title:'In an hour'}];
  if(notice.kind==='mission_waiting'&&notice.waitId&&String(notice.tag||'').startsWith('run:'))return [{action:'go',title:'Go'},{action:'stop',title:'Stop'}];
  return [];
}
// One request as a page of the harness makes it: the session cookie goes with it. Anything but a good answer throws.
async function vxAsk(url,body){
  const response=await fetch(url,body?{method:'POST',credentials:'same-origin',headers:{'x-harness':'1','content-type':'application/json'},body:JSON.stringify(body)}:{credentials:'same-origin',cache:'no-store',headers:{'x-harness':'1'}});
  if(!response.ok)throw Object.assign(new Error('HTTP '+response.status),{status:response.status});
  return response.json();
}
/**
 * What a button of a notification does, through the routes the pages use. Safe to press twice: each
 * reads what is there first, and what was already dealt with is left as it is.
 * @returns 'done' (nothing more to show), 'inbox' (the answer is there to read) or 'app' (open the app as a plain tap does).
 */
async function vxAct(act,data){
  if(act==='go'||act==='stop'){
    // The entry of the inbox this wait has: Go and Stop are answered once there (gate/pwa.mjs), as on the inbox page.
    const entry=((await vxAsk('/__harness/api/inbox')).items||[]).find((item)=>item&&item.kind==='mission_waiting'&&item.wait&&item.wait.waitId===data.waitId&&'run:'+item.wait.runId===data.tag);
    if(!entry)return 'app';
    // Refused in words about the wait itself (its run was removed: "This run is gone.", kept on the entry): the inbox says it.
    let out;try{out=await vxAsk('/__harness/api/inbox',{action:act,id:entry.id});}catch(error){if(error.status===404)return 'inbox';throw error;}
    // Their agent is not running: the app starts it. Any other end than the one asked for is said in the inbox.
    return (act==='go'?out.outcome==='started'||out.outcome==='already':out.outcome==='stopped')?'done':out.outcome==='away'?'app':'inbox';
  }
  let named=vxReminder(data.tag);
  if(!named||(act!=='done'&&act!=='later'))return 'app';
  // Their agent is not running: the gate takes it and starts nothing (gate/reminders-kept.mjs). Otherwise the agent is asked, as below.
  // A notice the gate told an hour after In an hour, the agent stopped: the gate says by which time the agent knows that reminder.
  try{const out=await vxAsk('/__harness/api/inbox',{action:'reminder',act,tag:data.tag});if(out.kept===true)return 'done';if(out.open===true)return 'app';named=vxReminder(out.tag)||named;}catch{}
  // Done or moved already (a second press, or from a page): nothing is left to do.
  const item=((await vxAsk('/api/workbench/reminders')).due||[]).find((one)=>one&&one.id===named[1]);
  if(!item)return 'done';
  // Due again at another time than this notification told: the app shows which.
  if(Math.floor(Date.parse(item.toldAt||item.dueAt)/60000).toString(36)!==named[2])return 'app';
  try{await vxAsk('/api/workbench/act',act==='done'?{action:'reminder.done',id:item.id,dueAt:item.dueAt,...(item.repeat?{repeat:item.repeat}:{})}:{action:'reminder.later',id:item.id,when:'hour'});}
  catch(error){if(error.status!==404)throw error;}
  return 'done';
}
self.addEventListener('notificationclick',(event)=>{
  event.notification.close();
  const data=event.notification.data||{};
  // Opened from here: read in the inbox too (gate/inbox.mjs), so the number on the icon goes down.
  // It runs beside the opening and is never waited for: on a stalled network the tap must still open the app.
  // A summary of what was held is no entry of the inbox. When it stands for one notice (of), that one is read; a summary of several reads nothing.
  const which=data.kind==='digest'?(data.of&&data.of.kind&&data.of.tag?data.of:null):data.kind&&data.tag?data:null;
  if(which)event.waitUntil(Promise.resolve().then(()=>fetch('/__harness/api/inbox',{method:'POST',keepalive:true,headers:{'x-harness':'1','content-type':'application/json'},body:JSON.stringify({action:'read',kind:which.kind,tag:which.tag})})).catch(()=>{}));
  event.waitUntil((async()=>{
    // A button was pressed: its action, within a few seconds. Signed out, away, or anything that fails: the app opens, as for a plain tap.
    if(event.action){
      let late,end='app';
      try{end=await Promise.race([vxAct(String(event.action),data),new Promise((resolve)=>{late=setTimeout(resolve,6000,'app');})]);}catch{}
      clearTimeout(late);
      if(end==='done')return;
      if(end==='inbox'){await self.clients.openWindow('/__harness/inbox');return;}
    }
    // A summary of several: the inbox lists them.
    if(data.kind==='digest'&&data.inbox===true){await self.clients.openWindow('/__harness/inbox');return;}
    const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const page=pages.find((client)=>new URL(client.url).origin===self.location.origin&&!new URL(client.url).pathname.startsWith('/__harness/'));
    if(page){await page.focus().catch(()=>{});page.postMessage({type:'vx-open',sessionId:data.sessionId,panel:data.panel});return;}
    await self.clients.openWindow('/'+(data.sessionId?'#vx-open='+encodeURIComponent(data.sessionId):data.panel?'#vx-panel='+encodeURIComponent(data.panel):''));
  })());
});
`;
