/**
 * The installed app (the harness added to a phone's home screen or a
 * computer's dock): what the gate adds to it.
 *
 * The number on its icon: how many things wait for the person, plus what is
 * unread in their inbox (gate/push.mjs keeps the count, also across a
 * restart). The page sets it while it is in the background, the worker sets
 * it on a push when no page is open, and it is zero while the page is looked
 * at. A browser without the Badging API does nothing, silently.
 *
 * Sharing into it: the manifest names `/__harness/share` as the share target
 * (gate/share.mjs). The manifest and its icons are served here without
 * sign-in: a browser asks for them without the cookie, and they say nothing
 * about anyone.
 *
 * Shortcuts on its icon (a long press on a phone, a right click on a
 * computer): the manifest names four, each an address of `/__harness/go`,
 * which sends the person to the right place, through sign-in when needed.
 *
 * The notification inbox (gate/inbox.mjs): its page and its routes, for the
 * signed-in person and nobody else.
 *
 * Away: the worker (notifications, and gate/offline.mjs) is served here with
 * leave to watch the whole site, and so is the page it shows when the network
 * or the harness cannot be reached.
 */
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { WORKER as PUSH_WORKER } from './push.mjs';
import { OFFLINE_PAGE, OFFLINE_PATH, OFFLINE_WORKER } from './offline.mjs';
import { READ_AGAIN, endedOf, inboxPage } from './inbox.mjs';
import { MORE_TEXT, RUN_GONE, WAIT_TEXT } from './waits.mjs';
import { MAX_SHARE_BYTES, carryQuery, createShareBox, draftOf, isEmpty, parseShared, sharePage, shareSignInPage, titleFor } from './share.mjs';

const BRAND = new URL('../vertex-brand/brand/', import.meta.url);
const ICONS = Object.fromEntries(['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'].map((name) => [name, fs.readFileSync(new URL(name, BRAND))]));
/** The one worker of the harness: notifications and the number on the icon, then the page for when it is away. */
export const WORKER = PUSH_WORKER + OFFLINE_WORKER;
/** The web manifest of the installed app (vertex-brand/brand/manifest.webmanifest), as the gate serves it. */
export const MANIFEST = fs.readFileSync(new URL('manifest.webmanifest', BRAND), 'utf8');
const html = (res, status, body, headers = {}) => send(res, status, body, {'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', ...headers});
const see = (res, location) => send(res, 303, '', {location});

/**
 * Where a shortcut of the installed app leads (`shortcuts` in the manifest):
 * `at` for someone signed in, `carried` for what rides through sign-in as
 * `next`. Sign-in only returns to the app itself, so a place under
 * /__harness/ is carried as a mark the page reads (as the share target does).
 */
export const SHORTCUTS = {
  new: {at: '/#vx-new=1', carried: '/#vx-new=1'},
  capture: {at: '/__harness/share', carried: `/#vx-share=${encodeURIComponent('new=1')}`},
  missions: {at: '/#vx-panel=missions', carried: '/#vx-panel=missions'},
  today: {at: '/#vx-panel=workbench', carried: '/#vx-panel=workbench'},
};

// A body that is too large is still read to its end (and dropped), so the browser gets the answer and not a cut connection.
const DRAIN_BYTES = 64 * 1024 * 1024;

/** Reads a body up to `limit`; beyond it the rest is dropped and `over` is true. */
async function readBytes(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
    else if (size > DRAIN_BYTES) { req.destroy(); break; }
  }
  return {buffer: Buffer.concat(chunks), over: size > limit};
}

const send = (res, status, body, headers = {}) => { res.writeHead(status, {'cache-control': 'no-store', ...headers}); res.end(body); };
const json = (res, status, value) => send(res, status, JSON.stringify(value), {'content-type': 'application/json'});

async function readJson(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('body too large'), {status: 413});
    chunks.push(chunk);
  }
  try { const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { throw Object.assign(new Error('expected JSON'), {status: 400}); }
}

/**
 * @param badge - `(user) => {count}`: the number for the icon, read now.
 * @param seen - `(login, {away})`: the person looks at a page, or (`away`) just left it.
 * @param capture - `(user, body) => {status, value}`: one capture through the
 *   person's own dsh (`POST /api/workbench/capture`), with its JSON answer.
 * @param inbox - `{list(user), read(user, {id} | {kind, tag}), readAll(user)}`: the
 *   notification inbox of a person (gate/push.mjs gives it). With `quiet(user)` and
 *   `setQuiet(user, hours)` too, the page offers "Quiet for 1, 4 or 8 hours".
 * @param waits - `{open(user), answer(user, {runId, waitId, action})}`: Go or Stop for a mission
 *   that waits, through the person's own dsh when it is running (gate/waits.mjs). The inbox then
 *   also gives `get(user, id)` and `settle(user, id, outcome)`.
 *   `off()`, when it is there, is the sentence shown in place of Go and Stop while Missions is switched off.
 * @param box - where shared drafts wait (`createShareBox`), replaced in the tests.
 * @returns `{handle}`; `handle(req, res, {me, url, trusted})` answers the
 *   routes of the installed app and says whether it did. `me` is the signed-in
 *   person or null; `trusted` says the request comes from one of our own pages
 *   (same origin and the `x-harness` header).
 * @param waitMs - how long the inbox page waits for the person's dsh to say which waits are open.
 */
export function createPwa({badge = async () => ({count: 0}), seen = () => {}, capture = async () => ({status: 503, value: {}}), box = createShareBox(), inbox = {list: () => [], read: () => 0, readAll: () => 0}, waits = {open: async () => null, answer: async () => 'away'}, waitMs = 3000, log = () => {}, manifest = (text) => text} = {}) {
  /** What a promise gives, or null when it took longer than `ms`. */
  const soon = (promise, ms) => { let timer; return Promise.race([promise, new Promise((done) => { timer = setTimeout(done, ms, null); })]).finally(() => clearTimeout(timer)); };
  // The readings of a page left open (every 20 seconds, per tab) and each load of the page ask the person's agent which waits are open. One that is slow
  // or does not answer is asked once: the readings that come meanwhile wait on that same question, each up to its own bound.
  const asking = new Map();
  const openFor = (me) => {
    const key = typeof me?.login === 'string' ? me.login : '';
    if (!key) return Promise.resolve().then(() => waits.open(me)).catch(() => null);
    if (!asking.has(key)) asking.set(key, Promise.resolve().then(() => waits.open(me)).catch(() => null).finally(() => asking.delete(key)));
    return asking.get(key);
  };
  /** A share arrives from another app: kept for the person, then shown in the Capture form. */
  async function shared(req, res, me) {
    // Another site may not put a draft in front of someone: only the browser itself or our own pages post here.
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, 'Forbidden\n', {'content-type': 'text/plain; charset=utf-8'});
    const type = req.headers['content-type'];
    if (!me) {
      // Nobody to keep files for. A short text is carried through sign-in; the rest is shared again.
      const small = Number(req.headers['content-length']) <= 64 * 1024;
      const {buffer, over} = await readBytes(req, small ? 64 * 1024 : 1);
      const query = small && !over ? carryQuery(draftOf({...parseShared(buffer, type), files: []})) : '';
      return see(res, `/__harness/share?${query || 'again=1'}${/^multipart\//i.test(String(type)) && !small ? '&files=1' : ''}`);
    }
    const {buffer, over} = await readBytes(req, MAX_SHARE_BYTES);
    if (over) return see(res, '/__harness/share?large=1');
    const draft = draftOf(parseShared(buffer, type));
    return see(res, `/__harness/share?id=${box.put(me.login, draft)}`);
  }

  /** The Capture form, or what to do first when signed out. */
  function sharePageFor(res, me, url) {
    const asked = url.searchParams, typed = draftOf({title: asked.get('title'), text: asked.get('text'), url: asked.get('url')});
    if (!me) {
      const query = carryQuery(typed);
      return html(res, 200, shareSignInPage({next: query ? `/#vx-share=${encodeURIComponent(query)}` : '/', hadFiles: asked.has('files'), carried: Boolean(query)}));
    }
    const id = asked.get('id'), kept = id ? box.get(me.login, id) : null, notes = [];
    if (id && !kept) notes.push('What you shared is no longer kept here (it stays 15 minutes). Share it again.');
    if (asked.has('large')) notes.push('That was too large to take: a capture holds four files, 8 MiB each and 12 MiB in all. Share less at once.');
    return html(res, 200, sharePage({draft: kept ?? typed, id: kept ? id : null, notes}));
  }

  // What a share made, kept a while by person and request (bounded): see sendShare.
  const done = new Map(), DONE_MS = 15 * 60_000, DONE_MAX = 200;
  /** "Create session": through Capture of the person's own dsh, with the files the gate kept. */
  async function sendShare(me, body) {
    // The same request again (its answer was lost on the way): the session it made, not a second one and not a refusal.
    const requestId = /^[A-Za-z0-9_-]{16,80}$/.test(String(body.requestId ?? '')) ? body.requestId : null;
    const made = requestId ? done.get(`${me.login}\n${requestId}`) : null;
    if (made && Date.now() - made.at < DONE_MS) return {sessionId: made.sessionId};
    const kept = body.id ? box.get(me.login, body.id) : null;
    if (body.id && !kept) throw Object.assign(new Error('What you shared is no longer kept here. Share it again.'), {status: 410});
    const draft = draftOf({title: body.title, text: body.text, url: body.url});
    if (typeof body.url === 'string' && body.url.trim() && draft.url !== body.url.trim()) throw Object.assign(new Error('Enter an HTTP or HTTPS URL without a name and password in it.'), {status: 400});
    const files = kept?.files ?? [];
    if (isEmpty({...draft, files})) throw Object.assign(new Error('Add instructions, a URL, or a file.'), {status: 400});
    const out = await capture(me, {
      requestId: requestId ?? randomUUID(),
      title: titleFor({...draft, files}), text: draft.text, url: draft.url, workspaceId: String(body.workspaceId ?? '').slice(0, 160),
      files: files.map((file) => ({name: file.name, data: file.data.toString('base64')})),
    });
    const sessionId = out?.value?.capture?.sessionId;
    if (!(out?.status >= 200 && out.status < 300) || !sessionId) {
      const said = typeof out?.value?.error === 'string' ? out.value.error : out?.value?.capture?.error;
      throw Object.assign(new Error(typeof said === 'string' && said ? said.slice(0, 300) : 'The capture did not go through. Try again in a moment.'), {status: out?.status >= 400 && out.status < 500 ? out.status : 502});
    }
    if (body.id) box.drop(me.login, body.id);
    if (requestId) { done.set(`${me.login}\n${requestId}`, {sessionId, at: Date.now()}); while (done.size > DONE_MAX) done.delete(done.keys().next().value); }
    return {sessionId};
  }

  // An answer or An hour more that heard "This run is gone.": the entry keeps it (it was dealt with, and says so again later). The refusal goes on as it is.
  const gone = (me, entry) => (error) => { if (error?.over === true && error.message === RUN_GONE) inbox.settle?.(me, entry.id, 'gone'); throw error; };
  async function handle(req, res, {me, url, trusted = false}) {
    const path = url.pathname;
    // `service-worker-allowed` lets a page register it for the whole site: it is served under /__harness/.
    if (path === '/__harness/sw.js') return send(res, 200, WORKER, {'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'service-worker-allowed': '/'}), true;
    if (path === OFFLINE_PATH) return html(res, 200, OFFLINE_PAGE, {'cache-control': 'no-cache', 'x-robots-tag': 'noindex'}), true;
    if (path === '/__harness/manifest.webmanifest') return send(res, 200, manifest(MANIFEST), {'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff'}), true;
    if (path === '/__harness/icon.png') return send(res, 200, ICONS['icon-192.png'], {'content-type': 'image/png', 'cache-control': 'public, max-age=86400'}), true;
    if (Object.hasOwn(ICONS, path.slice('/__harness/'.length))) return send(res, 200, ICONS[path.slice('/__harness/'.length)], {'content-type': 'image/png', 'cache-control': 'public, max-age=86400'}), true;
    if (path === '/__harness/go') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed\n', {'content-type': 'text/plain'}), true;
      const asked = url.searchParams.get('to'), place = Object.hasOwn(SHORTCUTS, asked) ? SHORTCUTS[asked] : {at: '/', carried: '/'};
      return see(res, me ? place.at : `/__harness/login?next=${encodeURIComponent(place.carried)}`), true;
    }
    if (path === '/__harness/share') {
      if (req.method === 'POST') return await shared(req, res, me), true;
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed\n', {'content-type': 'text/plain'}), true;
      return sharePageFor(res, me, url), true;
    }
    if (path === '/__harness/api/share') {
      if (!me) return json(res, 401, {error: 'signed out'}), true;
      if (req.method !== 'POST') return json(res, 405, {error: 'method not allowed'}), true;
      if (!trusted) return json(res, 403, {error: 'cross-site request refused'}), true;
      try {
        const body = await readJson(req);
        if (body.action === 'send') return json(res, 200, await sendShare(me, body)), true;
        if (body.action === 'discard') return json(res, 200, {discarded: box.drop(me.login, body.id)}), true;
        return json(res, 400, {error: 'unknown action'}), true;
      } catch (error) {
        if (!error.status) log(`share: ${error.message}`);
        return json(res, error.status || 502, {error: error.status ? error.message : 'The capture did not go through. Try again in a moment.'}), true;
      }
    }
    if (path === '/__harness/inbox') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed\n', {'content-type': 'text/plain'}), true;
      if (!me) return see(res, '/__harness/login?next=%2F'), true;
      // Which waits for Go are still open is asked only when an entry could offer Go and Stop.
      // Missions switched off: one sentence in place of Go and Stop, and no dsh is asked.
      // A dsh that is slow to answer must not hold the page: after a moment nothing is known, and the page says to open the app.
      // It is asked once: the load shares the question the readings of open pages have in flight (openFor), and they share its own.
      // An entry that said "the step started" is read again from its run: it says so when the run paused, failed or
      // was cancelled since. Only while the dsh runs: without it the entry keeps its last known word.
      let items = inbox.list(me);
      const off = waits.off?.() || null, again = (entry) => entry.wait && READ_AGAIN.includes(entry.outcome);
      const open = !off && items.some((entry) => entry.wait && (!entry.outcome || again(entry))) ? await soon(openFor(me), waitMs) : null;
      if (open?.now && inbox.reread) {
        let changed = false;
        for (const entry of items.filter(again)) { const word = open.now(entry.wait.runId, entry.wait.waitId); if (word && word !== entry.outcome && inbox.reread(me, entry.id, word)) changed = true; }
        if (changed) items = inbox.list(me);
      }
      return html(res, 200, inboxPage({items, open, off, quiet: inbox.quiet ? await inbox.quiet(me) : null})), true;
    }
    if (path === '/__harness/api/inbox') {
      if (!me) return json(res, 401, {error: 'signed out'}), true;
      const state = () => { const items = inbox.list(me); return {items, unread: items.filter((entry) => !entry.read).length}; };
      // With the quiet the person asked for, for a while (`{until, hours}`), where pushes can be silenced.
      if (req.method === 'GET') {
        const now = state();
        // A Notifications page left open asks at each reading (`x-harness-waits`) how its waits ended: each entry whose wait is over
        // says so (`ended`, the words the page would show after a reload). Their agent is asked only while an entry still waits, and never started.
        if (req.headers['x-harness-waits'] === '1') {
          const off = waits.off?.() || null;
          const open = !off && now.items.some((entry) => entry.wait && !entry.outcome) ? await soon(openFor(me), waitMs) : null;
          now.items = now.items.map((entry) => { const ended = endedOf(entry, open, off); return ended ? {...entry, ended} : entry; });
          // What the page says of a row whose entry is no longer kept (a later wait of the same run took its place).
          now.over = WAIT_TEXT.over;
        }
        return json(res, 200, {...now, ...(inbox.quiet ? {quiet: await inbox.quiet(me)} : {})}), true;
      }
      if (req.method !== 'POST') return json(res, 405, {error: 'method not allowed'}), true;
      if (!trusted) return json(res, 403, {error: 'cross-site request refused'}), true;
      try {
        const body = await readJson(req);
        // One entry by its id (the page), or by the kind and tag of its notice (the worker, when a notification is opened).
        if (body.action === 'read') return json(res, 200, {changed: inbox.read(me, {id: body.id, kind: body.kind, tag: body.tag}), unread: state().unread}), true;
        // Everything, or with `ids` only the entries the page shows under its chip and its search.
        if (body.action === 'readAll') {
          if (body.ids !== undefined && !(Array.isArray(body.ids) && body.ids.length <= 500 && body.ids.every((id) => typeof id === 'string'))) return json(res, 400, {error: 'ids must be a list of notification ids'}), true;
          return json(res, 200, {changed: body.ids === undefined ? inbox.readAll(me) : inbox.readAll(me, body.ids), unread: state().unread}), true;
        }
        // Done or In an hour from the notification of a reminder (the worker): taken here while the person's agent is not running, which starts nothing.
        if (body.action === 'reminder') return json(res, 200, inbox.reminderAct ? await inbox.reminderAct(me, {act: body.act, tag: body.tag}) : {kept: false}), true;
        // Quiet for 1, 4 or 8 hours, or 0 to resume now: never without an end.
        if (body.action === 'quiet' && inbox.setQuiet) return json(res, 200, {quiet: await inbox.setQuiet(me, body.hours)}), true;
        // Go or Stop for the wait one entry is about, as this person. Answered once: asking again says what was kept.
        if (body.action === 'go' || body.action === 'stop') {
          const entry = inbox.get?.(me, body.id);
          if (!entry?.wait) return json(res, 404, {error: 'This notification has no wait to answer.'}), true;
          // A tap that started nothing (Go was said before it) hears `already`; the entry keeps `started`.
          const said = entry.outcome ? (entry.outcome === 'started' ? 'already' : entry.outcome) : await Promise.resolve(waits.answer(me, {...entry.wait, action: body.action})).catch(gone(me, entry));
          // Another answer may have been kept meanwhile (two at the same moment): the kept one is what both hear.
          const kept = !entry.outcome && said !== 'away' && said !== 'goSaid' ? inbox.settle(me, entry.id, said === 'already' ? 'started' : said)?.outcome ?? said : said;
          const outcome = said === 'already' && kept === 'started' ? 'already' : kept;
          return json(res, 200, {outcome, text: WAIT_TEXT[outcome], unread: state().unread}), true;
        }
        // An hour more for the wait one entry is about (a wait with a limit, once): the page then counts to the new limit.
        if (body.action === 'more' && waits.more) {
          const entry = inbox.get?.(me, body.id);
          // A wait that is over says so (`over`), with what was answered to it when that is kept: the page then takes its three buttons away.
          if (!entry?.wait || entry.outcome) return json(res, entry?.wait ? 409 : 404, entry?.wait ? {error: 'This wait is over: there is no limit to move.', over: true, outcome: entry.outcome, text: WAIT_TEXT[entry.outcome]} : {error: 'This notification has no wait to answer.'}), true;
          const moved = await Promise.resolve(waits.more(me, entry.wait)).catch(gone(me, entry));
          // An entry "A mission wait ends soon" named the time left to the old limit: it names the new one, and the page is given its text.
          const now = moved.away || !moved.limit?.until ? null : await inbox.moved?.(me, entry.id, moved.limit);
          return json(res, 200, moved.away ? {away: true, text: WAIT_TEXT.away} : {limit: moved.limit, text: MORE_TEXT, ...(typeof now?.body === 'string' ? {body: now.body} : {})}), true;
        }
        return json(res, 400, {error: 'unknown action'}), true;
      } catch (error) { return json(res, error.status || 500, {error: error.status ? error.message : 'The notifications are unavailable.', ...(error.status && error.over === true ? {over: true} : {})}), true; }
    }
    if (path === '/__harness/api/badge') {
      if (!me) return json(res, 401, {error: 'signed out'}), true;
      if (req.method === 'GET') {
        const value = await badge(me).catch(() => ({count: 0}));
        return json(res, 200, {count: Math.max(0, Math.min(99, Number(value?.count) || 0))}), true;
      }
      if (req.method !== 'POST') return json(res, 405, {error: 'method not allowed'}), true;
      if (!trusted) return json(res, 403, {error: 'cross-site request refused'}), true;
      try {
        const body = await readJson(req);
        if (body.action !== 'seen') return json(res, 400, {error: 'unknown action'}), true;
        seen(me.login, {away: body.away === true});
        return json(res, 200, {count: 0}), true;
      } catch (error) { return json(res, error.status || 500, {error: error.status ? error.message : 'The badge is unavailable.'}), true; }
    }
    return false;
  }
  return {handle};
}
