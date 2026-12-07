/**
 * Announcements: a short banner an admin writes for everyone (maintenance,
 * news). It shows at the top of the app and of the harness pages until its
 * end time, or until the admin removes it. A person can dismiss one, and the
 * harness remembers that per announcement, on every device they use.
 *
 * One file under the auth dir: the announcements, and for each person the
 * ids they dismissed. The text is written by an admin and read by everyone,
 * so the pages always put it in as text, never as markup.
 */
import { randomUUID } from 'node:crypto';
import { createStore, InputError } from '../lib/store.js';

export const LEVELS = ['info', 'warning'];
export const MAX_TEXT = 280, MAX_ACTIVE = 5, MAX_KEPT = 30;
const YEAR_MS = 366 * 86_400_000, KEEP_ENDED_MS = 7 * 86_400_000;

/**
 * What an admin sent, checked.
 * @param input - `{text, level, until}`; `until` is a date and time, or empty for no end.
 * @param nowMs - the instant, from the caller's clock.
 * @returns `{text, level, until}` with `until` an ISO date or null.
 */
export function parseAnnouncement(input, nowMs) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Send the announcement as a text, a level and an end time.');
  if (typeof input.text !== 'string') throw new InputError('Write the text of the announcement.');
  // One line: a banner has no room for more, and control characters have no place in it.
  const text = input.text.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) throw new InputError('Write the text of the announcement.');
  if (text.length > MAX_TEXT) throw new InputError(`Keep the announcement under ${MAX_TEXT} characters.`);
  const level = input.level === undefined || input.level === null || input.level === '' ? 'info' : input.level;
  if (!LEVELS.includes(level)) throw new InputError('The level is either info or warning.');
  let until = null;
  if (input.until !== undefined && input.until !== null && input.until !== '') {
    const ms = typeof input.until === 'string' && input.until.length <= 40 ? Date.parse(input.until) : NaN;
    if (!Number.isFinite(ms)) throw new InputError('Give the end time as a date and a time.');
    if (ms <= nowMs) throw new InputError('The end time must be in the future.');
    if (ms - nowMs > YEAR_MS) throw new InputError('The end time must be within a year.');
    until = new Date(ms).toISOString();
  }
  return {text, level, until};
}

/** Is this announcement still to be shown at this instant? */
export const isActive = (item, nowMs) => !item.until || Date.parse(item.until) > nowMs;

/** What a person is shown: the active ones they did not dismiss, warnings first, then the newest. */
export function visibleTo(data, login, nowMs) {
  // `Object.hasOwn`: a login like "constructor" must not read what every object carries.
  const gone = new Set(Object.hasOwn(data.dismissed ?? {}, login) ? data.dismissed[login] : []);
  return (data.items ?? [])
    .filter((item) => isActive(item, nowMs) && !gone.has(item.id))
    .sort((a, b) => (a.level === b.level ? b.createdAt.localeCompare(a.createdAt) : a.level === 'warning' ? -1 : 1))
    .map(({id, text, level, until, createdAt}) => ({id, text, level, until, createdAt}));
}

/** Drops what ended a week ago, the oldest ended ones over the bound, and the dismissals of announcements that no longer exist. */
export function prune(data, nowMs) {
  data.items = (data.items ?? []).filter((item) => !item.until || Date.parse(item.until) > nowMs - KEEP_ENDED_MS);
  // Over the bound, the oldest ended ones go first: one that still shows is never dropped to make room.
  let extra = data.items.length - MAX_KEPT;
  if (extra > 0) data.items = data.items.filter((item) => isActive(item, nowMs) || extra-- <= 0);
  const ids = new Set(data.items.map((item) => item.id));
  for (const [login, list] of Object.entries(data.dismissed ?? {})) {
    const kept = list.filter((id) => ids.has(id));
    if (kept.length) data.dismissed[login] = kept; else delete data.dismissed[login];
  }
  return data;
}

/**
 * @param storagePath - the JSON file with the announcements and the dismissals.
 * @returns `{forPerson, all, add, remove, dismiss}`.
 */
export function createAnnouncements({storagePath, now = () => Date.now()}) {
  if (!storagePath) throw new Error('Announcements storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, items: [], dismissed: {}}));
  const checkId = (id) => { if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new InputError('Announcement not found.', 404); return id; };

  return {
    /** The banners to show this person now. */
    async forPerson(login) { return visibleTo(await store.read(), String(login), now()); },
    /** Everything kept, newest first, for the admin: who wrote it, whether it still shows, how many people dismissed it. */
    async all() {
      const data = await store.read();
      const counts = new Map();
      for (const list of Object.values(data.dismissed ?? {})) for (const id of list) counts.set(id, (counts.get(id) ?? 0) + 1);
      return [...(data.items ?? [])].reverse().map((item) => ({...item, active: isActive(item, now()), dismissedBy: counts.get(item.id) ?? 0}));
    },
    /** A new announcement by an admin. A few at once at most: a wall of banners is read by nobody. */
    add(admin, input) {
      const parsed = parseAnnouncement(input, now());
      return store.change((data) => {
        prune(data, now());
        if (data.items.filter((item) => isActive(item, now())).length >= MAX_ACTIVE) throw new InputError(`There are already ${MAX_ACTIVE} announcements. Remove one first.`, 409);
        const item = {id: randomUUID(), ...parsed, createdAt: new Date(now()).toISOString(), by: String(admin.login)};
        data.items.push(item);
        return item;
      });
    },
    /** Takes an announcement away for everyone. */
    remove(id) {
      checkId(id);
      return store.change((data) => {
        const item = (data.items ?? []).find((entry) => entry.id === id);
        if (!item) throw new InputError('Announcement not found.', 404);
        data.items = data.items.filter((entry) => entry !== item);
        prune(data, now());
        return item;
      });
    },
    /** One person no longer wants to see one announcement. Asking twice changes nothing. */
    dismiss(login, id) {
      checkId(id);
      return store.change((data) => {
        if (!(data.items ?? []).some((item) => item.id === id)) throw new InputError('Announcement not found.', 404);
        const all = (data.dismissed ??= {}), who = String(login);
        if (!Object.hasOwn(all, who)) all[who] = [];
        const list = all[who];
        if (!list.includes(id)) list.push(id);
        return {dismissed: id};
      });
    },
  };
}

/**
 * The script that shows the banners, on the app's page and on the harness
 * pages. Each banner is built with `textContent`: the text is data. A page of
 * someone signed out gets a 401 and shows nothing.
 */
export const BANNER_JS = `(() => {
  if (window.__harnessBanners) return; window.__harnessBanners = true;
  let box = null;
  const api = (init) => fetch('/__harness/api/announcements', { cache: 'no-store', ...init, headers: { 'x-harness': '1', ...(init && init.headers) } });
  const draw = (list) => {
    if (!list.length) { if (box) { box.remove(); box = null; } return; }
    if (!box) {
      box = document.createElement('div');
      box.setAttribute('data-harness-banners', '');
      document.body.appendChild(box);
    }
    // Below the small update notice when there is one, so neither hides the other.
    box.style.cssText = 'position:fixed;top:' + (document.querySelector('[data-harness-note]') ? 50 : 10) + 'px;left:50%;transform:translateX(-50%);z-index:2147482999;display:flex;flex-direction:column;gap:6px;width:max-content;max-width:min(720px,calc(100vw - 32px));font:13px/1.4 system-ui,sans-serif';
    box.textContent = '';
    for (const item of list.slice(0, 5)) {
      const warn = item.level === 'warning';
      const row = document.createElement('div');
      row.setAttribute('role', warn ? 'alert' : 'status');
      row.style.cssText = 'display:flex;gap:12px;align-items:flex-start;padding:8px 12px;border-radius:12px;background:#1f2128;color:#f2f3f5;border:1px solid ' + (warn ? '#e0a030' : 'rgba(128,128,128,.35)') + ';box-shadow:0 4px 18px rgba(0,0,0,.25)';
      const text = document.createElement('span');
      text.style.cssText = 'flex:1;overflow-wrap:anywhere';
      const label = document.createElement('strong');
      label.textContent = warn ? 'Warning: ' : 'Notice: ';
      if (warn) label.style.color = '#f0b849';
      text.append(label, document.createTextNode(String(item.text)));
      const close = document.createElement('button');
      close.type = 'button'; close.textContent = 'Dismiss';
      close.style.cssText = 'font:inherit;background:none;border:0;padding:0;color:inherit;opacity:.7;text-decoration:underline;cursor:pointer;white-space:nowrap';
      close.onclick = () => {
        row.remove();
        api({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'dismiss', id: item.id }) }).then(load).catch(() => {});
      };
      row.append(text, close);
      box.appendChild(row);
    }
  };
  const load = () => api().then((r) => (r.ok ? r.json() : null)).then((v) => { if (v && Array.isArray(v.announcements)) draw(v.announcements); }).catch(() => {});
  window.__harnessBannersReload = load;
  load();
  setInterval(() => { if (!document.hidden) load(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
`;

/**
 * The part of the Status page where an admin writes and removes
 * announcements. It is its own block with its own script, kept in a function
 * so that it shares no name with the page around it.
 */
export const ADMIN_HTML = `<div style="margin:0 0 28px">
<h2 style="font-size:15px;font-weight:600;margin:0 0 8px">Announcements</h2>
<p class="mut small" style="margin:0 0 8px;line-height:1.5">A short banner everyone sees at the top of the app and of these pages, until its end time or until you remove it. Each person can dismiss it for themselves.</p>
<form id="annform" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:0 0 8px">
<input id="anntext" maxlength="${MAX_TEXT}" required placeholder="Maintenance tonight from 22:00, chats may stop for a few minutes" aria-label="Text of the announcement" style="flex:1;min-width:240px;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--field);color:var(--fg);font:inherit;font-size:13px">
<select id="annlevel" aria-label="Level" style="height:32px;padding:0 8px;border:1px solid var(--line);border-radius:8px;background:var(--field);color:var(--fg);font:inherit;font-size:13px"><option value="info">Info</option><option value="warning">Warning</option></select>
<label class="mut small" style="display:flex;gap:6px;align-items:center">Ends <input id="annuntil" type="datetime-local" aria-label="End time, empty for none" style="height:32px;padding:0 8px;border:1px solid var(--line);border-radius:8px;background:var(--field);color:var(--fg);font:inherit;font-size:13px"></label>
<button class="ghost" type="submit">Post</button>
</form>
<p class="small" id="annmsg" role="status" style="margin:0 0 8px;min-height:1em"></p>
<table style="width:100%;border-collapse:collapse"><tbody id="annlist"></tbody></table>
</div>
<script>
(() => {
  const q = (s) => document.querySelector(s);
  const say = (text, bad) => { q('#annmsg').textContent = text || ''; q('#annmsg').style.color = bad ? 'var(--danger)' : 'var(--mut)'; };
  const cell = 'padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top';
  async function api(body) {
    const r = await fetch('/__harness/api/announcements' + (body ? '' : '?all=1'), { method: body ? 'POST' : 'GET', headers: { 'x-harness': '1', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'The harness answered ' + r.status + '.');
    return j;
  }
  function draw(all) {
    const list = q('#annlist');
    list.textContent = '';
    if (!all.length) { const tr = list.insertRow(); const td = tr.insertCell(); td.className = 'mut small'; td.style.cssText = cell; td.textContent = 'No announcement.'; return; }
    for (const item of all) {
      const tr = list.insertRow();
      const text = tr.insertCell(); text.style.cssText = cell + ';overflow-wrap:anywhere'; text.textContent = item.text;
      const note = tr.insertCell(); note.className = 'mut small'; note.style.cssText = cell + ';white-space:nowrap';
      note.textContent = (item.level === 'warning' ? 'Warning' : 'Info') + ' · ' + (item.active ? (item.until ? 'until ' + new Date(item.until).toLocaleString() : 'no end time') : 'ended') + ' · by @' + item.by + (item.dismissedBy ? ' · dismissed by ' + item.dismissedBy : '');
      const act = tr.insertCell(); act.style.cssText = cell + ';text-align:right';
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost'; b.textContent = 'Remove';
      b.onclick = async () => { say(''); try { await api({ action: 'remove', id: item.id }); await load(); window.__harnessBannersReload && window.__harnessBannersReload(); } catch (e) { say(e.message, true); } };
      act.appendChild(b);
    }
  }
  async function load() { try { draw((await api()).all || []); } catch (e) { say(e.message, true); } }
  q('#annform').onsubmit = async (event) => {
    event.preventDefault(); say('');
    const until = q('#annuntil').value;
    try {
      // The field holds the admin's own wall clock: sent as an instant, so the gate needs no time zone.
      await api({ action: 'add', text: q('#anntext').value, level: q('#annlevel').value, until: until ? new Date(until).toISOString() : '' });
      q('#anntext').value = ''; q('#annuntil').value = '';
      say('Posted.');
      await load(); window.__harnessBannersReload && window.__harnessBannersReload();
    } catch (e) { say(e.message, true); }
  };
  load();
})();
</script>`;
