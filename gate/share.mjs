/**
 * Sharing into the harness from another app (the share sheet of a phone, or
 * of a computer where the harness is installed).
 *
 * The manifest names `/__harness/share` as its share target (`share_target`,
 * a POST with the title, the text, the link and the files). The gate keeps
 * what was shared for the signed-in person, for a few minutes and in memory
 * only, and shows it in a Capture form. "Create session" sends it through
 * Capture itself (`/api/workbench/capture` of the person's own dsh), so the
 * rules and the history are those of Capture.
 *
 * This file is the part with no route: reading the POST, tidying what apps
 * send, keeping it, and the two pages. The routes are in gate/pwa.mjs.
 */
import { randomUUID } from 'node:crypto'
import { esc, page, wordmark } from './pages.mjs'

// The limits of Capture (workbench/index.js `validateCapture`).
export const MAX_FILES = 4, MAX_FILE_BYTES = 8 * 1024 * 1024, MAX_TOTAL_BYTES = 12 * 1024 * 1024
const MAX_TITLE = 160, MAX_TEXT = 20_000, MAX_URL = 2000
/** The most the gate reads of one share: the files, and room for the text and the form's own lines. */
export const MAX_SHARE_BYTES = MAX_TOTAL_BYTES + 1024 * 1024

const clean = (value, max) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max)
const oneLine = (value, max) => clean(value, max * 2).replace(/\s+/g, ' ').trim().slice(0, max)

/** An http or https address without a name and password in it, or ''. */
function webAddress(value) {
  const text = String(value ?? '').trim()
  if (!text || text.length > MAX_URL) return ''
  try { const url = new URL(text); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? text : '' } catch { return '' }
}

/** A file name Capture takes: no path, no control character, never empty. */
export function fileName(value, index = 0) {
  const name = String(value ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(-MAX_TITLE)
  return name && name !== '.' && name !== '..' ? name : `shared-file-${index + 1}`
}

/**
 * The parts of a `multipart/form-data` body.
 * @returns `{fields: {name: [text]}, files: [{field, name, type, data}]}`.
 */
export function parseMultipart(buffer, contentType) {
  const match = /boundary=(?:"([^"]{1,70})"|([^;\s]{1,70}))/i.exec(String(contentType ?? ''))
  const out = { fields: {}, files: [] }
  if (!match) return out
  const mark = Buffer.from(`--${match[1] ?? match[2]}`)
  let at = buffer.indexOf(mark)
  while (at >= 0) {
    const start = at + mark.length
    // The last mark is followed by two dashes.
    if (buffer[start] === 45 && buffer[start + 1] === 45) break
    const next = buffer.indexOf(mark, start)
    if (next < 0) break
    const head = buffer.indexOf('\r\n\r\n', start)
    if (head >= 0 && head < next) {
      const lines = buffer.subarray(start, head).toString('utf8')
      const data = buffer.subarray(head + 4, Math.max(head + 4, next - 2))
      const disposition = /^content-disposition:\s*form-data\s*;(.*)$/im.exec(lines)?.[1] ?? ''
      const name = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition)?.[1]
      const file = /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition)?.[1]
      if (name !== undefined && file !== undefined) out.files.push({ field: name, name: file.replace(/%22/g, '"').replace(/%0[AD]/gi, ''), type: (/^content-type:\s*([^\r\n;]+)/im.exec(lines)?.[1] ?? '').trim().toLowerCase().slice(0, 100), data })
      else if (name !== undefined) (out.fields[name] ??= []).push(data.toString('utf8'))
    }
    at = next
  }
  return out
}

/** What a share POST carries, whatever its encoding: `{title, text, url, files}`. */
export function parseShared(buffer, contentType) {
  const type = String(contentType ?? '').toLowerCase()
  if (type.startsWith('multipart/form-data')) {
    const { fields, files } = parseMultipart(buffer, contentType)
    const first = (name) => fields[name]?.[0] ?? ''
    return { title: first('title'), text: first('text'), url: first('url'), files: files.filter((file) => file.field === 'files') }
  }
  if (type.startsWith('application/x-www-form-urlencoded')) {
    const asked = new URLSearchParams(buffer.toString('utf8'))
    return { title: asked.get('title') ?? '', text: asked.get('text') ?? '', url: asked.get('url') ?? '', files: [] }
  }
  return { title: '', text: '', url: '', files: [] }
}

/**
 * What was shared, tidied for the Capture form.
 *
 * Apps do not agree on where a link goes: Android puts the address of a page
 * in `text` and leaves `url` empty. A text that is only an address becomes
 * the link; an address at the end of a text is also offered as the link. An
 * address Capture would refuse (not http, or with a password) stays in the
 * text. Files beyond what Capture takes are left out, and `left` says why.
 * @returns `{title, text, url, files: [{name, type, size, data}], left: [sentence]}`.
 */
export function draftOf({ title, text, url, files = [] } = {}) {
  const draft = { title: oneLine(title, MAX_TITLE), text: clean(text, MAX_TEXT), url: webAddress(url), files: [], left: [] }
  const given = clean(url, MAX_URL)
  if (given && !draft.url) draft.text = clean(draft.text ? `${draft.text}\n${given}` : given, MAX_TEXT)
  if (!draft.url) {
    const only = webAddress(draft.text)
    if (only && !/\s/.test(draft.text)) { draft.url = only; draft.text = '' }
    else { const last = webAddress(/(https?:\/\/\S+)$/.exec(draft.text)?.[1]); if (last) draft.url = last }
  }
  if (draft.url && draft.text === draft.url) draft.text = ''
  let total = 0, large = 0, many = 0, empty = 0
  for (const [index, file] of (Array.isArray(files) ? files : []).entries()) {
    const data = Buffer.isBuffer(file?.data) ? file.data : Buffer.alloc(0)
    if (!data.length) { empty++; continue }
    if (data.length > MAX_FILE_BYTES || total + data.length > MAX_TOTAL_BYTES) { large++; continue }
    if (draft.files.length >= MAX_FILES) { many++; continue }
    total += data.length
    // A copy: what arrives is a view on the whole request, and keeping the view would keep the files left out too.
    draft.files.push({ name: fileName(file.name, index), type: String(file.type ?? '').slice(0, 100), size: data.length, data: Buffer.from(data) })
  }
  if (large) draft.left.push(`${large === 1 ? 'One file was' : `${large} files were`} left out: a file can be 8 MiB, and all of them 12 MiB.`)
  if (many) draft.left.push(`${many === 1 ? 'One file was' : `${many} files were`} left out: a capture takes four files.`)
  if (empty) draft.left.push(`${empty === 1 ? 'One empty file was' : `${empty} empty files were`} left out.`)
  return draft
}

/** True when there is nothing to capture in a draft. */
export const isEmpty = (draft) => !draft.title && !draft.text && !draft.url && !draft.files.length

/** The title a capture gets when the person wrote none. */
export function titleFor(draft) {
  if (draft.title) return draft.title
  const line = oneLine(String(draft.text ?? '').split('\n').find((part) => part.trim()) ?? '', 80)
  if (line && line !== draft.url) return line
  if (draft.url) { try { return oneLine(`Shared from ${new URL(draft.url).hostname}`, MAX_TITLE) } catch { /* not an address */ } }
  return draft.files?.[0]?.name ? oneLine(draft.files[0].name, MAX_TITLE) : 'Shared item'
}

/**
 * What was shared and waits for its person to press "Create session": in
 * memory only, a few minutes, a few per person, and bounded in all.
 */
export function createShareBox({ now = () => Date.now(), ttlMs = 15 * 60_000, perPerson = 3, maxBytes = 48 * 1024 * 1024 } = {}) {
  const kept = new Map()
  const key = (login) => String(login).toLowerCase()
  const size = (draft) => draft.files.reduce((sum, file) => sum + file.size, 0) + draft.text.length
  const sweep = () => { for (const [id, entry] of kept) if (now() - entry.at >= ttlMs) kept.delete(id) }
  return {
    /** Keeps a draft for a person. @returns its id. */
    put(login, draft) {
      sweep()
      const mine = [...kept].filter(([, entry]) => entry.login === key(login))
      for (const [id] of mine.slice(0, Math.max(0, mine.length - perPerson + 1))) kept.delete(id)
      // The oldest of anyone goes first when memory is short.
      let total = [...kept.values()].reduce((sum, entry) => sum + size(entry.draft), 0)
      for (const [id, entry] of kept) { if (total + size(draft) <= maxBytes) break; total -= size(entry.draft); kept.delete(id) }
      const id = randomUUID()
      kept.set(id, { login: key(login), draft, at: now() })
      return id
    },
    /** The draft of this person under this id, or null: never someone else's. */
    get(login, id) { sweep(); const entry = kept.get(String(id ?? '')); return entry && entry.login === key(login) ? entry.draft : null },
    drop(login, id) { const entry = kept.get(String(id ?? '')); return Boolean(entry && entry.login === key(login) && kept.delete(String(id))) },
    get size() { sweep(); return kept.size },
  }
}

const FIELD = 'width:100%;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:10px 14px;font:inherit'
const FORM_CSS = '.card.wide{width:520px;text-align:left}.card.wide label{display:block;margin:0 0 14px}.card.wide label span{display:block;font-size:13px;color:var(--mut);margin-bottom:6px}.files{list-style:none;margin:0 0 14px;padding:0}.files li{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid var(--line);font-size:14px}.files li span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rowend{display:flex;gap:10px;align-items:center;margin-top:8px}.note{background:color-mix(in srgb,var(--fg) 6%,transparent);border-radius:10px;padding:10px 14px;margin:0 0 16px;font-size:14px;line-height:1.45}'
const kib = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MiB` : `${Math.max(1, Math.ceil(bytes / 1024))} KiB`)
const inScript = (value) => JSON.stringify(value).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** The Capture form filled with what was shared. `id` is the kept draft (it holds the files), or null. */
export function sharePage({ draft, id = null, notes = [] }) {
  const all = [...notes, ...draft.left]
  return page('Capture · Vertex Harness', `<main class="center"><div class="card wide">
<div style="margin-bottom:28px">${wordmark(22)}</div>
<h1>Capture a task</h1>
<p class="mut" style="margin:0 0 20px">This came from another app. Check it, then create the session.</p>
${all.map((note) => `<p class="note" role="status">${esc(note)}</p>`).join('')}
<form id="capture">
<label><span>Task title</span><input id="title" maxlength="${MAX_TITLE}" value="${esc(draft.title)}" placeholder="What needs doing?" style="${FIELD};height:42px;padding:0 14px"></label>
<label><span>Project workspace</span><select id="workspace" style="${FIELD};height:42px;padding:0 10px"><option value="">Default workspace</option></select></label>
<label><span>Instructions</span><textarea id="text" maxlength="${MAX_TEXT}" rows="6" placeholder="Describe the outcome you want." style="${FIELD};resize:vertical;line-height:1.45">${esc(draft.text)}</textarea></label>
<label><span>Source URL</span><input id="url" type="url" maxlength="${MAX_URL}" value="${esc(draft.url)}" placeholder="https://…" style="${FIELD};height:42px;padding:0 14px"></label>
${draft.files.length ? `<ul class="files" aria-label="Shared files">${draft.files.map((file) => `<li><span>${esc(file.name)}</span><span class="mut">${kib(file.size)}</span></li>`).join('')}</ul>` : ''}
<p id="error" class="err" role="alert" hidden></p>
<div class="rowend"><button id="send" class="btn" type="submit">Create session</button><button id="cancel" class="ghost" type="button" style="height:44px;padding:0 18px">Cancel</button></div>
</form>
</div></main>
<script>(() => {
  const id = ${inScript(id)};
  const $ = (name) => document.getElementById(name);
  const fresh = () => { try { return crypto.randomUUID(); } catch { return ''; } };
  // The same request sent twice makes one session; any change makes it a new request.
  let requestId = fresh();
  for (const name of ['title', 'text', 'url', 'workspace']) $(name).addEventListener('input', () => { requestId = fresh(); });
  const post = (body) => fetch('/__harness/api/share', { method: 'POST', headers: { 'x-harness': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // The person's own workspaces, from their harness. Without them the default one is used.
  fetch('/api/workbench/state').then((r) => (r.ok ? r.json() : null)).then((state) => {
    for (const workspace of (state && state.options && state.options.workspaces) || []) {
      const option = document.createElement('option');
      option.value = workspace.id; option.textContent = workspace.title;
      $('workspace').appendChild(option);
    }
  }).catch(() => {});
  const fail = (text) => { $('error').textContent = text; $('error').hidden = false; };
  $('capture').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('error').hidden = true; $('send').disabled = true; $('send').textContent = 'Sending…';
    try {
      const r = await post({ action: 'send', id, requestId, title: $('title').value, text: $('text').value, url: $('url').value, workspaceId: $('workspace').value });
      const value = await r.json().catch(() => ({}));
      if (r.status === 401) { location.href = '/__harness/login?next=%2F'; return; }
      if (!r.ok) throw new Error(value.error || 'The capture did not go through.');
      location.replace(value.sessionId ? '/#vx-open=' + encodeURIComponent(value.sessionId) : '/');
    } catch (error) { fail(error.message === 'Failed to fetch' ? 'The harness did not answer. Check the connection and try again.' : error.message); $('send').disabled = false; $('send').textContent = 'Create session'; }
  });
  $('cancel').addEventListener('click', async () => { if (id) await post({ action: 'discard', id }).catch(() => {}); location.replace('/'); });
})();</script>`, FORM_CSS)
}

/**
 * Signed out: what to do, with the text and the link carried through sign-in
 * (`next`, a path the sign-in accepts). Files are not kept for someone the
 * gate does not know.
 */
export function shareSignInPage({ next = '/', hadFiles = false, carried = false }) {
  return page('Sign in · Vertex Harness', `<main class="center"><div class="card">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>Sign in to capture this</h1>
<p class="mut" style="margin:0 0 28px">${carried ? 'The text and the link are kept while you sign in.' : 'Sign in, then share it again.'}${hadFiles ? ' Files are not kept: share them again after signing in.' : ''}</p>
<a class="btn" href="/__harness/login?next=${encodeURIComponent(next)}">Sign in</a>
</div></main>`)
}

/**
 * The text of a draft as a query string short enough to ride through
 * sign-in (it travels in a cookie), or '' when there is nothing to carry.
 */
const CARRY_MAX = 1400
export function carryQuery(draft) {
  const asked = new URLSearchParams()
  if (draft.title) asked.set('title', draft.title)
  if (draft.url && draft.url.length <= 600) asked.set('url', draft.url)
  if (!draft.text) return asked.toString()
  // The length that counts is the written one: a letter outside ASCII takes up to nine characters there, and a cookie that is too long is dropped by the browser.
  let text = [...draft.text.slice(0, 600)]
  for (;;) {
    asked.set('text', text.join(''))
    if (asked.toString().length <= CARRY_MAX || !text.length) break
    text = text.slice(0, Math.floor(text.length * 0.8))
  }
  if (!text.length) asked.delete('text')
  return asked.toString()
}
