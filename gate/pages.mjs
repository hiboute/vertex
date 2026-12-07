// The gate's own pages, in dsh's look (white or near-black, black primary
// button) with the Vertex Harness logo (vertex-brand/brand/logo.svg): sign-in, "not allowed", first-time setup
// of the sign-in GitHub App, and the People page for admins. Plus account.js,
// the small account button the gate adds to dsh's page.
//
// Plain HTML, no external requests: everything is inline, so the pages work
// without loading anything from elsewhere.

import fs from 'node:fs'
import { STATUS_BODY } from './status.mjs'
import { AUDIT_BODY, KINDS as AUDIT_KINDS, PLUGIN_KIND } from './audit.mjs'
import { USAGE_BODY } from './usage.mjs'
import { TESTSET_BODY } from './testset.mjs'
import { BROWSERS_BODY } from './browsers.mjs'
import { ADMIN_HTML as ANNOUNCE_ADMIN, BANNER_JS } from './announce.mjs'
import { REPORTER_JS } from './client-errors.mjs'
import { SWITCHES_BODY } from './switches.mjs'
import { PLUGINS_BODY } from './plugins-page.mjs'
import { SELFTEST_BODY } from './selftest.mjs'
import { PAGE_JS as PWA_JS } from './pwa-client.mjs'

const BRAND = new URL('../vertex-brand/brand/', import.meta.url)
const LOGO = fs.readFileSync(new URL('logo.svg', BRAND), 'utf8').trim().replace('<svg ', '<svg aria-label="Vertex Harness" role="img" ')
/** The favicons the gate serves at /__harness/<name> (its pages load before dsh's). */
export const FAVICONS = Object.fromEntries(['favicon.svg', 'favicon-dark.svg'].map((n) => [n, fs.readFileSync(new URL(n, BRAND))]))

export const GITHUB_MARK = '<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>'

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const CSS = `
:root{--bg:#fff;--fg:#0f1115;--mut:#6b7280;--line:#e5e7eb;--btn:#0f1115;--btnfg:#fff;--blue:#4d6bfe;--chip:#eef1ff;--danger:#dc2626;--field:#fff;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#151517;--fg:#f9fafb;--mut:#9ca3af;--line:#2c2c30;--btn:#f9fafb;--btnfg:#0f1115;--chip:#1f2747;--danger:#f87171;--field:#1c1c1f;color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--fg)}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Helvetica Neue",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;font-size:15px}
.word{display:flex;align-items:center;color:var(--fg)}.word svg{height:100%;width:auto;display:block}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;height:44px;padding:0 20px;border-radius:10px;background:var(--btn);color:var(--btnfg);font:inherit;font-weight:500;border:0;cursor:pointer;text-decoration:none}
.btn:hover{opacity:.88}.btn[disabled]{opacity:.5;cursor:default}
.ghost{background:transparent;color:var(--fg);border:1px solid var(--line);height:32px;padding:0 12px;border-radius:8px;font:inherit;font-size:13px;cursor:pointer}
.ghost:hover{background:color-mix(in srgb,var(--fg) 6%,transparent)}
.danger{color:var(--danger)}
.mut{color:var(--mut)}.small{font-size:13px}
a{color:inherit}
.center{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px}
.card{width:380px;max-width:100%;text-align:center}
.card h1{font-size:24px;font-weight:600;margin:0 0 8px}
.card p{line-height:1.5}
.err{background:color-mix(in srgb,var(--danger) 10%,transparent);color:var(--danger);border-radius:10px;padding:10px 14px;margin:0 0 20px;font-size:14px;line-height:1.45}
`

/** One page in the look of the gate: other modules that draw their own page use it too. */
export const page = (title, body, extra = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="icon" type="image/svg+xml" href="/__harness/favicon.svg" media="(prefers-color-scheme: light)"><link rel="icon" type="image/svg+xml" href="/__harness/favicon-dark.svg" media="(prefers-color-scheme: dark)"><meta name="robots" content="noindex"><style>${CSS}${extra}</style></head><body>${body}</body></html>`

// The pages of a signed-in person also show the announcements (gate/announce.mjs),
// and report their own errors to the error log (gate/client-errors.mjs). The
// reporter comes first, so it also hears an error of the page's own script.
export const signedPage = (title, body, extra) => page(title, `<script data-harness-errors>${REPORTER_JS}</script>${body}<script>${BANNER_JS}</script>`, extra)

export const wordmark = (size = 26) => `<div class="word" style="height:${Math.round(size * 1.3)}px">${LOGO}</div>`

/** Sign-in (design A). `next` is where to go afterwards. */
export function loginPage({ next = '/', error = '', ready = true } = {}) {
  const href = `/__harness/auth/start?next=${encodeURIComponent(next)}`
  return page('Sign in · Vertex Harness', `<main class="center"><div class="card">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>Sign in</h1>
<p class="mut" style="margin:0 0 28px">Your sessions, workspaces and repositories, under your GitHub account.</p>
${error ? `<div class="err">${esc(error)}</div>` : ''}
${ready ? `<a class="btn" href="${esc(href)}">${GITHUB_MARK}Continue with GitHub</a>` : `<p class="err">GitHub sign-in is not set up yet. An admin opens the setup link printed in the harness log, once.</p>`}
<p class="mut small" style="margin-top:22px;line-height:1.5">Only accounts an admin has allowed can sign in.<br>You stay signed in on this device until you sign out.</p>
</div></main>`)
}

export function deniedPage(login) {
  return page('Not allowed · Vertex Harness', `<main class="center"><div class="card">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>Not allowed yet</h1>
<p class="mut" style="margin:0 0 28px">The GitHub account <b>@${esc(login)}</b> is not on this harness's list yet. Your request is waiting on the admins' People page; once they allow it, sign in again.</p>
<a class="btn" href="/__harness/login">Back to sign in</a>
<p class="mut small" style="margin-top:22px;line-height:1.5">Wrong account? Sign out of GitHub at <a href="https://github.com/logout">github.com/logout</a> first.</p>
</div></main>`)
}

export function messagePage(title, text, link = '/') {
  return page(`${title} · Vertex Harness`, `<main class="center"><div class="card">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>${esc(title)}</h1><p class="mut" style="margin:0 0 28px">${esc(text)}</p>
<a class="btn" href="${esc(link)}">Continue</a></div></main>`)
}

/**
 * The page of a plugin's own dsh (gate/agent.mjs, a declared "agent" with a "view"), for admins:
 * what the plugin says of it, whether it runs, and the button that switches this browser to it.
 * The harness's own page: the plugin gives two sentences and no markup. `api` answers its status.
 */
export function agentPage({ name, says = '', page: at, api, hours, plugin = '' }) {
  return signedPage(`${name} · Vertex Harness`, `<div style="max-width:720px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px">${wordmark(20)}<a class="mut small" href="/" style="text-decoration:none">← Back to sessions</a></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">${esc(name)}</h1>
<p class="mut" style="margin:0 0 28px;line-height:1.5">${esc(says)}</p>
<div id="run" class="small" style="min-height:20px">Loading…</div>
<form method="post" action="${esc(at)}/open" style="margin:14px 0 0"><button class="btn" type="submit">Open the ${esc(name)}</button></form>
<p class="mut small" style="margin:10px 0 0;line-height:1.5">Opens its harness in this browser (for ${hours === 1 ? 'one hour' : `${Number(hours)} hours`}, or until <b>Back to mine</b>). It is a harness of its own, run by this one${plugin ? ` for the plugin ${esc(plugin)}` : ''}: its account, its settings and its panels are there.</p>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
let timer=null;
function draw(s){
  let r;
  if(!s.enabled)r='<span class="danger">Off on this deployment.</span>';
  else if(s.starting)r='Starting…';
  else if(s.restartsAt)r='<span class="danger">It stopped by itself; it restarts at '+esc(new Date(s.restartsAt).toLocaleTimeString())+'. Open it to start it now.</span>';
  else if(!s.running)r='<span class="mut">Not running. It starts when you open it.</span>';
  else r='<span>Running since '+esc(new Date(s.startedAt).toLocaleString())+'.</span>';
  $('#run').innerHTML=r;
  return s;
}
async function tick(){clearTimeout(timer);try{const r=await fetch(${JSON.stringify(api)},{headers:{'x-harness':'1'}});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));const s=draw(j);timer=setTimeout(tick,s.starting?3000:15000)}catch(e){$('#run').innerHTML='<span class="danger">'+esc(e.message)+'</span>';timer=setTimeout(tick,15000)}}
tick();
</script>`, 'a{color:var(--blue)}')
}

/**
 * The page of a plugin's own dsh that runs in several copies (a declared "agent" with "copies"), for
 * admins: the copies there are, whether each runs, the button that switches this browser to one, and
 * the adding and the removing of a copy. `api` answers the list and takes the two changes; `noun`: what
 * a copy stands for (a repository), `max`: how many the plugin's declaration allows.
 */
export function agentCopiesPage({ name, says = '', page: at, api, hours, plugin = '', id = '', max, noun = 'copy' }) {
  return signedPage(`${name} · Vertex Harness`, `<div style="max-width:720px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px">${wordmark(20)}<a class="mut small" href="/" style="text-decoration:none">← Back to sessions</a></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">${esc(name)}</h1>
<p class="mut" style="margin:0 0 28px;line-height:1.5">${esc(says)}</p>
<p class="small" style="margin:0 0 14px;line-height:1.5">One copy per ${esc(noun)}, up to ${Number(max)}. Each copy is a harness of its own, run by this one${plugin ? ` for the plugin ${esc(plugin)}` : ''}: its own program, folder, port and Linux user, its account, its settings and its panels. No copy can read another's files.</p>
<div id="err" class="small danger" style="min-height:18px"></div>
<div id="list" class="small">Loading…</div>
<form id="add" style="display:flex;gap:8px;align-items:center;margin:22px 0 0;flex-wrap:wrap">
<label for="key" class="small">Add one, named</label>
<input id="key" name="key" required maxlength="31" pattern="[a-z0-9][a-z0-9-]{0,30}" placeholder="${esc(String(noun).replace(/ /g, '-'))}-name" autocomplete="off" spellcheck="false" style="flex:1;min-width:160px;height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);font:inherit">
<button class="btn" type="submit" style="height:36px">Add</button></form>
<p class="mut small" style="margin:10px 0 0;line-height:1.5">A name is lowercase letters, digits and dashes: it is the name of the copy's folder and is not changed afterwards. <b>Open</b> shows that copy's harness in this browser (for ${hours === 1 ? 'one hour' : `${Number(hours)} hours`}, or until <b>Back to mine</b>). <b>Remove</b> stops the copy and forgets it here; its folder${id ? ` (${esc(id)}/its name, on the data volume)` : ''} is kept, and adding the same name again finds it as it was.</p>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const API=${JSON.stringify(api)},AT=${JSON.stringify(at)};
let timer=null;
function runs(s,c){
  if(!s.enabled)return '<span class="danger">Off on this deployment.</span>';
  if(c.starting)return 'Starting…';
  if(c.restartsAt)return '<span class="danger">It stopped by itself; it restarts at '+esc(new Date(c.restartsAt).toLocaleTimeString())+'. Open it to start it now.</span>';
  if(!c.running)return '<span class="mut">Not running. It starts when you open it.</span>';
  return 'Running since '+esc(new Date(c.startedAt).toLocaleString())+'.';
}
function draw(s){
  $('#list').innerHTML=s.copies.length?s.copies.map((c)=>'<div style="display:flex;gap:12px;align-items:center;padding:10px 0;border-top:1px solid var(--line)"><div style="flex:1;min-width:0;overflow-wrap:anywhere"><b>'+esc(c.key)+'</b><div class="mut">'+runs(s,c)+' Port '+esc(c.port)+', user h'+esc(c.uid)+'.</div></div><form method="post" action="'+esc(AT)+'/'+esc(c.key)+'/open" style="margin:0"><button class="btn" type="submit" style="height:32px;font-size:13px">Open</button></form><button class="ghost" type="button" data-remove="'+esc(c.key)+'">Remove</button></div>').join(''):'<p class="mut">None yet. Add one below.</p>';
  $('#add').style.display=s.copies.length>=s.max?'none':'flex';
  return s;
}
async function call(body){
  const r=await fetch(API,body?{method:'POST',headers:{'x-harness':'1','content-type':'application/json'},body:JSON.stringify(body)}:{headers:{'x-harness':'1'}});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||('HTTP '+r.status));
  return j;
}
async function tick(){clearTimeout(timer);try{const s=draw(await call());timer=setTimeout(tick,s.copies.some((c)=>c.starting)?3000:15000)}catch(e){$('#err').textContent=e.message;timer=setTimeout(tick,15000)}}
async function change(body){$('#err').textContent='';try{draw(await call(body))}catch(e){$('#err').textContent=e.message}}
$('#add').addEventListener('submit',async(e)=>{e.preventDefault();const key=$('#key').value.trim();if(!key)return;await change({action:'add',key});if(!$('#err').textContent)$('#key').value=''});
$('#list').addEventListener('click',(e)=>{const b=e.target.closest('[data-remove]');if(!b)return;const key=b.dataset.remove;if(confirm('Remove '+key+'? Its program stops. Its folder is kept.'))change({action:'remove',key})});
tick();
</script>`, 'a{color:var(--blue)}')
}

/**
 * The text of a shared snapshot as HTML: headings, fenced code and paragraphs,
 * everything escaped. Nothing in a snapshot can become markup or a link.
 */
export function shareBody(text) {
  const out = []
  let code = null, para = []
  const flush = () => { if (para.length) out.push(`<p>${esc(para.join('\n'))}</p>`); para = [] }
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (code) {
      if (/^\s*```/.test(line)) { out.push(`<pre>${esc(code.join('\n'))}</pre>`); code = null } else code.push(line)
    } else if (/^\s*```/.test(line)) { flush(); code = [] }
    else if (/^#{1,3} \S/.test(line)) { flush(); const level = line.indexOf(' '); out.push(`<h${level + 1}>${esc(line.slice(level + 1).trim())}</h${level + 1}>`) }
    else if (!line.trim()) flush()
    else para.push(line)
  }
  if (code) out.push(`<pre>${esc(code.join('\n'))}</pre>`)
  flush()
  return out.join('\n')
}

const SHARE_CSS = `
.share{max-width:820px;margin:0 auto;padding:28px 20px 64px}
.share header{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding-bottom:18px;border-bottom:1px solid var(--line)}
.share h1{font-size:24px;font-weight:600;margin:26px 0 6px;overflow-wrap:anywhere}
.share h2{font-size:20px;font-weight:600;margin:28px 0 8px}
.share h3{font-size:15px;font-weight:600;margin:26px 0 8px;color:var(--blue)}.share h4{font-size:15px;font-weight:600;margin:18px 0 6px}
.share p{line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 12px}
.share pre{background:color-mix(in srgb,var(--fg) 6%,transparent);border-radius:10px;padding:12px 14px;overflow:auto;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;margin:0 0 14px}
.tagline{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:12px}
`
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** A read-only snapshot for someone outside the harness: no script, no sign-in. */
export function sharePage({ title, kind, body, authorLogin, createdAt, expiresAt }) {
  const what = { session: 'A chat', artifact: 'An artifact', note: 'A note' }[kind] ?? 'A note'
  return page(`${title} · Vertex Harness`, `<main class="share">
<header>${wordmark(22)}<span style="flex:1"></span><span class="tagline mut">Read only</span></header>
<h1>${esc(title)}</h1>
<p class="mut small">${esc(what)} shared by ${esc(authorLogin)} on ${esc(day(createdAt))}. This is a copy made that day; the link stops working on ${esc(day(expiresAt))}.</p>
${shareBody(body)}
</main>`, SHARE_CSS)
}

/** A link that expired, was revoked, or never existed: the same page for all three. */
export function shareGonePage() {
  return page('Link not available · Vertex Harness', `<main class="center"><div class="card">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>This link is not available</h1><p class="mut" style="margin:0">It expired or was withdrawn by the person who shared it. Ask them for a new one.</p></div></main>`)
}

/** First-time setup: post the app manifest to GitHub. */
export function setupPage({ manifest, state, githubUrl }) {
  return page('Set up sign-in · Vertex Harness', `<main class="center"><div class="card" style="width:440px">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>Set up GitHub sign-in</h1>
<p class="mut" style="margin:0 0 28px">One click creates the GitHub App people sign in with, on your GitHub account. GitHub then sends its keys straight back to the harness: nothing to copy.</p>
<form method="post" action="${esc(githubUrl)}/settings/apps/new?state=${esc(state)}">
<input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}">
<button class="btn" style="width:100%" type="submit">${GITHUB_MARK}Create the GitHub App</button></form>
<p class="mut small" style="margin-top:22px;line-height:1.5">App name: ${esc(manifest.name)}. It asks for repository contents, pull requests, issues and workflows, used with each person's own sign-in only.</p>
</div></main>`)
}

/** People page for admins; the data comes from /__harness/api/users. */
/** Status for admins: gate, model route, requests, disk, people, errors. */
export function statusPage() {
  return signedPage('Status · Vertex Harness', STATUS_BODY.replace('<!--wordmark-->', wordmark(20)).replace('<!--announcements-->', () => ANNOUNCE_ADMIN))
}

/** @param more - kinds beside the harness's own, `{kind: name}`: those of the plugins whose program may write lines (`plugin:<id>`). */
export function auditPage(more = {}) {
  const kinds = { ...AUDIT_KINDS, ...Object.fromEntries(Object.entries(more).filter(([kind]) => PLUGIN_KIND.test(kind))) }
  return signedPage('Audit trail · Vertex Harness', AUDIT_BODY.replace('<!--wordmark-->', wordmark(20))
    .replace('<!--kinds-->', () => Object.entries(kinds).map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join(''))
    // In a script: a name is text there, and "<" never ends the script early.
    .replace('/*kindmap*/{}', () => JSON.stringify(kinds).replace(/</g, '\\u003c')))
}

export function usagePage() {
  return signedPage('Usage · Vertex Harness', USAGE_BODY.replace('<!--wordmark-->', wordmark(20)))
}

const CONNECT_BODY = `<div style="max-width:760px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><a class="mut small" href="/" style="text-decoration:none">← Back to sessions</a></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Connect an outside agent</h1>
<p class="mut" style="margin:0 0 20px;line-height:1.5">The harness is an MCP server. With a key, Claude (in the app or in Claude Code) or a script can start a chat here, send it a prompt, read where it stands, list your missions and check that the harness is up. A key acts as you, in your own harness only. Each call is written to the audit trail.</p>
<form id="new" style="display:flex;gap:8px;margin-bottom:8px"><input id="name" required maxlength="80" placeholder="What the key is for, e.g. Claude app" aria-label="Key name" style="flex:1;min-width:0;height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);font:inherit"><button class="btn" style="height:36px">Make a key</button></form>
<p id="msg" class="small mut" role="status" style="min-height:18px;margin:0 0 12px"></p>
<div id="made" hidden style="border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:24px">
<strong>The key is shown only now. Copy what you need.</strong>
<p class="small mut" style="margin:12px 0 4px">Claude app (Settings, Connectors, Add custom connector), address:</p>
<div style="display:flex;gap:8px"><input id="urlkey" readonly aria-label="Connector address" style="flex:1;min-width:0;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);font:13px ui-monospace,Menlo,monospace"><button class="ghost" data-copy="urlkey" style="height:34px">Copy</button></div>
<p class="small mut" style="margin:14px 0 4px">Claude Code, in a terminal:</p>
<div style="display:flex;gap:8px"><input id="cli" readonly aria-label="Claude Code command" style="flex:1;min-width:0;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);font:13px ui-monospace,Menlo,monospace"><button class="ghost" data-copy="cli" style="height:34px">Copy</button></div>
<p class="small mut" style="margin:14px 0 4px">Anything else: POST to <code id="url"></code> with the header <code>Authorization: Bearer</code> and this key:</p>
<div style="display:flex;gap:8px"><input id="secret" readonly aria-label="Key" style="flex:1;min-width:0;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);font:13px ui-monospace,Menlo,monospace"><button class="ghost" data-copy="secret" style="height:34px">Copy</button></div>
</div>
<h2 style="font-size:16px;font-weight:600;margin:0 0 8px">Your keys</h2>
<div id="keys" class="small"></div>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const say=(t,bad)=>{const m=$('#msg');m.textContent=t;m.className='small'+(bad?' danger':' mut')};
async function api(body){const r=await fetch('/__harness/api/mcp',{method:body?'POST':'GET',headers:{'content-type':'application/json','x-harness':'1'},body:body?JSON.stringify(body):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error||'HTTP '+r.status);return j}
const day=(t)=>t?new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):'never';
const abs=(u)=>u.startsWith('/')?location.origin+u:u;
async function load(){
  try{const d=await api();$('#keys').innerHTML=d.keys.length?d.keys.map((k)=>'<div style="display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--line)"><div style="flex:1;min-width:0"><div style="font-weight:500;font-size:15px;overflow-wrap:anywhere">'+esc(k.name)+'</div><div class="mut">Made '+esc(day(k.createdAt))+' · last used '+esc(day(k.lastUsedAt))+' · '+(k.calls||0)+' calls</div></div><button class="ghost danger" data-revoke="'+esc(k.id)+'" data-name="'+esc(k.name)+'">Revoke</button></div>').join(''):'<p class="mut">No key yet.</p>'}
  catch(e){say(e.message,true)}
}
$('#new').onsubmit=async(e)=>{e.preventDefault();say('');try{const m=await api({action:'create',name:$('#name').value});$('#urlkey').value=abs(m.urlWithKey);$('#secret').value=m.secret;$('#url').textContent=abs(m.url);$('#cli').value='claude mcp add --transport http vertex-harness '+abs(m.url)+' --header "Authorization: Bearer '+m.secret+'"';$('#made').hidden=false;$('#name').value='';load()}catch(err){say(err.message,true)}};
document.addEventListener('click',async(e)=>{
  const c=e.target.closest('[data-copy]');if(c){try{await navigator.clipboard.writeText($('#'+c.dataset.copy).value);c.textContent='Copied';setTimeout(()=>{c.textContent='Copy'},1500)}catch{$('#'+c.dataset.copy).select()}return}
  const r=e.target.closest('[data-revoke]');if(r&&confirm('Revoke the key "'+r.dataset.name+'"? What uses it stops working at once.')){try{await api({action:'revoke',id:r.dataset.revoke});$('#made').hidden=true;load()}catch(err){say(err.message,true)}}
});
load();
</script>`

/** Keys for outside agents: the harness as an MCP server (gate/mcp.mjs). */
export function connectPage() {
  return signedPage('Connect · Vertex Harness', CONNECT_BODY.replace('<!--wordmark-->', wordmark(20)))
}

/** Where a person is signed in, and signing one browser out (gate/browsers.mjs). */
export function browsersPage() {
  return signedPage('Signed-in browsers · Vertex Harness', BROWSERS_BODY.replace('<!--wordmark-->', wordmark(20)))
}

/** The self-test for admins (gate/selftest.mjs). */
export function selftestPage() {
  return signedPage('Self-test · Vertex Harness', SELFTEST_BODY.replace('<!--wordmark-->', wordmark(20)))
}

/** Feature switches for admins (gate/switches.mjs). */
export function pluginsPage() {
  return signedPage('Plugins · Vertex Harness', PLUGINS_BODY.replace('<!--wordmark-->', wordmark(20)))
}

export function switchesPage() {
  return signedPage('Feature switches · Vertex Harness', SWITCHES_BODY.replace('<!--wordmark-->', wordmark(20)))
}

export function testsetPage() {
  return signedPage('Test set · Vertex Harness', TESTSET_BODY.replace('<!--wordmark-->', wordmark(20)))
}

export function adminPage(me) {
  return signedPage('People · Vertex Harness', `<div style="max-width:880px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px">${wordmark(20)}<a class="mut small" href="/" style="text-decoration:none">← Back to sessions</a></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">People</h1>
<p class="mut" style="margin:0 0 24px;line-height:1.5">Who can sign in to the harness. Removing someone signs them out at once and stops their agent; their files are kept unless you also delete them. Under each person: when they were last seen, and the chats and tokens of their last seven days (days counted in UTC, as on the Usage page).</p>
<form id="add" style="display:flex;gap:10px;margin-bottom:8px">
<input id="login" name="login" placeholder="GitHub username" autocomplete="off" required style="flex:1;min-width:0;height:42px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 14px;font:inherit">
<button class="btn" style="height:42px" type="submit">Allow</button></form>
<div id="msg" class="small" style="min-height:22px;margin-bottom:12px"></div>
<section id="reqs" hidden style="margin-bottom:28px"><h2 style="font-size:15px;font-weight:600;margin:0 0 4px">Waiting for access</h2>
<p class="mut small" style="margin:0 0 8px">These GitHub accounts tried to sign in but are not on the list.</p>
<table style="width:100%;border-collapse:collapse"><tbody id="reqrows"></tbody></table></section>
<table style="width:100%;border-collapse:collapse"><tbody id="rows"><tr><td class="mut">Loading…</td></tr></tbody></table>
<section style="margin-top:28px"><h2 style="font-size:15px;font-weight:600;margin:0 0 4px">Limits per person</h2>
<p class="mut small" style="margin:0;line-height:1.6">Under each person: what they use now against their limits. <b>Answers at once</b> is how many model requests of that person run at the same time (a chat that is answering uses one, its sub-agents use more); over it, the next request waits its turn. <b>Tokens per day</b> counts the tokens read and written by their model requests since midnight UTC, as on the Usage page; at the limit a new request is refused with a message that says why. The harness counts tokens, not turns. Leave a field empty for the default (<span id="defaults"></span>). Admins are not held by the default daily limit, only by one set on their own row, and this page stays reachable to raise it.</p></section>
</div>
<script>
const ME=${JSON.stringify(me.login)};
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const ago=(t)=>{if(!t)return'Never signed in';const m=Math.round((Date.now()-Date.parse(t))/60000);if(m<15)return'Active now';if(m<60)return m+' min ago';const h=Math.round(m/60);if(h<48)return h+' h ago';return Math.round(h/24)+' days ago'};
const say=(t,bad)=>{const m=$('#msg');m.textContent=t;m.className='small'+(bad?' danger':' mut')};
async function api(method,path,body){const r=await fetch('/__harness/api/users'+path,{method,headers:{'content-type':'application/json','x-harness':'1'},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j}
function avatar(u){return u.avatar?'<img src="'+esc(u.avatar+(u.avatar.includes('?')?'&':'?')+'s=64')+'" alt="" width="32" height="32" style="border-radius:50%;display:block" referrerpolicy="no-referrer">':'<div style="width:32px;height:32px;border-radius:50%;background:#4d6bfe;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:13px">'+esc(u.login[0].toUpperCase())+'</div>'}
const num=(n)=>n>=1e9?(n/1e9).toFixed(1)+' B':n>=1e6?(n/1e6).toFixed(1)+' M':n>=1e3?(n/1e3).toFixed(n>=1e4?0:1)+' k':String(n);
const field='width:120px;height:32px;border-radius:8px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 10px;font:inherit';
let editing='',CAP=64;
function limitsRow(u){
  const l=u.limits;if(!l)return'';
  const c=l.concurrent,d=l.daily;
  const daily=d.limit===null?num(d.used)+' tokens today, no daily limit'+(d.exempt?' (admins are not held by the default)':''):num(d.used)+' of '+num(d.limit)+' tokens today ('+(d.own?'own limit':'default')+')'+(d.used>=d.limit?' <span class="danger">· stopped until midnight UTC</span>':'');
  const line='<span class="mut small">Answers at once: '+c.running+' running, limit '+c.limit+' ('+(c.own?'own limit':'default')+') · '+daily+'</span>';
  if(editing!==u.login)return '<tr><td colspan="4" style="border-top:0;padding-top:0"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">'+line+'<button class="ghost" data-limits="'+esc(u.login)+'">Limits</button></div></td></tr>';
  return '<tr><td colspan="4" style="border-top:0;padding-top:0"><form data-limits-form="'+esc(u.login)+'" style="display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap"><label class="small">Answers at once (1 to '+CAP+')<br><input name="concurrent" inputmode="numeric" pattern="[0-9]*" maxlength="3" placeholder="default" value="'+esc(l.own.concurrent??'')+'" style="'+field+'"></label><label class="small">Tokens per day<br><input name="dailyTokens" inputmode="numeric" pattern="[0-9]*" maxlength="12" placeholder="default" value="'+esc(l.own.dailyTokens??'')+'" style="'+field+'"></label><button class="btn" style="height:32px" type="submit">Save</button><button class="ghost" type="button" data-limits="">Cancel</button></form></td></tr>'}
// Under each person: when they were last seen, and their last seven days.
function activityRow(u){
  const a=u.activity;if(!a)return'';
  const seen=u.lastSeen?'Last seen '+new Date(u.lastSeen).toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Never signed in';
  const did=a.calls?a.chats+(a.chats===1?' chat':' chats')+' and '+num(a.tokens)+' tokens in the last seven days':'nothing asked of a model in the last seven days';
  return '<tr><td colspan="4" style="border-top:0;padding-top:0;padding-bottom:6px"><span class="mut small">'+esc(seen)+' · '+esc(did)+'</span></td></tr>'}
function row(u){
  const role='<span style="font-size:12px;padding:3px 9px;border-radius:999px;'+(u.role==='admin'?'background:var(--chip);color:var(--blue)':'border:1px solid var(--line)')+'">'+(u.role==='admin'?'Admin':'Member')+'</span>';
  let act='';
  const out='<button class="ghost" data-signout="'+esc(u.login)+'">Sign out everywhere</button> ';
  if(u.login===ME)act='<span class="mut small">You</span>';
  else if(u.protected)act=out+'<span class="mut small">Set by the deployment</span>';
  else act=out+'<button class="ghost" data-role="'+esc(u.login)+'" data-to="'+(u.role==='admin'?'member':'admin')+'">'+(u.role==='admin'?'Make member':'Make admin')+'</button> <button class="ghost danger" data-remove="'+esc(u.login)+'">Remove</button>';
  return '<tr><td><div style="display:flex;align-items:center;gap:12px">'+avatar(u)+'<div style="min-width:0"><div style="font-weight:500;overflow:hidden;text-overflow:ellipsis">'+esc(u.name||u.login)+'</div><div class="mut small">@'+esc(u.login)+'</div></div></div></td><td>'+role+'</td><td class="mut small hide-phone">'+ago(u.lastSeen)+'</td><td class="acts">'+act+'</td></tr>'+activityRow(u)+limitsRow(u)}
const tried=(r)=>{const t=ago(r.lastAt);return(t==='Active now'?'Just now':t)+(r.count>1?' · '+r.count+' tries':'')};
function reqRow(r){return '<tr><td><div style="display:flex;align-items:center;gap:12px">'+avatar(r)+'<div style="min-width:0"><div style="font-weight:500;overflow:hidden;text-overflow:ellipsis">'+esc(r.name||r.login)+'</div><div class="mut small"><a href="https://github.com/'+esc(r.login)+'" target="_blank" rel="noopener noreferrer">@'+esc(r.login)+'</a></div></div></div></td><td class="mut small hide-phone">'+tried(r)+'</td><td class="acts"><button class="ghost" data-allow="'+esc(r.id)+'" data-login="'+esc(r.login)+'">Allow</button> <button class="ghost" data-dismiss="'+esc(r.id)+'" data-login="'+esc(r.login)+'">Dismiss</button></td></tr>'}
async function refresh(){try{const j=await api('GET','');const df=j.limitDefaults;if(df){CAP=df.capacity;$('#defaults').textContent=df.concurrent+' answers at once, '+(df.dailyTokens?num(df.dailyTokens)+' tokens per day':'no daily limit')}$('#rows').innerHTML=j.users.map(row).join('');const rq=j.requests||[];$('#reqs').hidden=!rq.length;$('#reqrows').innerHTML=rq.map(reqRow).join('')}catch(e){say(e.message,true)}}
$('#reqrows').addEventListener('click',async(e)=>{const b=e.target.closest('button');if(!b)return;b.disabled=true;
  try{if(b.dataset.allow){const u=await api('POST','/requests/'+encodeURIComponent(b.dataset.allow));say('@'+u.login+' can now sign in.')}
  else if(b.dataset.dismiss){await api('DELETE','/requests/'+encodeURIComponent(b.dataset.dismiss));say('Request from @'+b.dataset.login+' dismissed.')}}
  catch(err){say(err.message,true)}refresh()});
$('#add').addEventListener('submit',async(e)=>{e.preventDefault();const login=$('#login').value.trim().replace(/^@/,'');if(!login)return;say('Checking @'+login+' on GitHub…');try{const u=await api('POST','',{login});$('#login').value='';say('@'+u.login+' can now sign in.');refresh()}catch(err){say(err.message,true)}});
$('#rows').addEventListener('submit',async(e)=>{const f=e.target.closest('form[data-limits-form]');if(!f)return;e.preventDefault();const login=f.dataset.limitsForm;
  try{await api('POST','/'+encodeURIComponent(login)+'/limits',{concurrent:f.concurrent.value.trim(),dailyTokens:f.dailyTokens.value.trim()});editing='';say('Limits of @'+login+' saved.');refresh()}catch(err){say(err.message,true)}});
$('#rows').addEventListener('click',async(e)=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.limits!==undefined){editing=b.dataset.limits;refresh();return}
  if(b.dataset.signout){if(!confirm('Sign @'+b.dataset.signout+' out of every browser? They sign in with GitHub again. Their agent keeps running.'))return;
    try{const o=await api('POST','/'+encodeURIComponent(b.dataset.signout)+'/signout');say('@'+o.login+' is signed out everywhere ('+o.count+(o.count===1?' browser).':' browsers).'))}catch(err){say(err.message,true)}return}
  if(b.dataset.role){try{await api('POST','/'+encodeURIComponent(b.dataset.role)+'/role',{role:b.dataset.to});refresh()}catch(err){say(err.message,true)}return}
  const login=b.dataset.remove;if(!login)return;
  if(!confirm('Remove @'+login+'? They are signed out and their agent stops.'))return;
  const wipe=confirm('Also delete @'+login+"'s files (sessions, repositories, workspace)? This cannot be undone. Cancel keeps them.");
  try{await api('DELETE','/'+encodeURIComponent(login)+(wipe?'?deleteData=1':''));say('@'+login+' removed'+(wipe?' and their files deleted.':'; their files are kept.'));refresh()}catch(err){say(err.message,true)}});
refresh();
</script>`, 'td{padding:14px 8px;border-top:1px solid var(--line);vertical-align:middle}td.acts{text-align:right;white-space:nowrap}@media (max-width:560px){.hide-phone{display:none}td.acts{white-space:normal}td.acts button{margin:2px 0}}')
}

/**
 * Script the gate adds to dsh's page. The account itself lives in Settings ->
 * Account (the harness-account bundle); this only sends a page whose sign-in
 * ended (signed out in another tab, removed by an admin) back to sign-in,
 * instead of leaving it retrying a connection the gate refuses.
 */
const ACCOUNT_CORE = `(() => {
  if (window.__harnessAccount) return; window.__harnessAccount = true;
  // One small notice at the top of the page: an update is waiting for running
  // answers, or the harness was updated under this open page.
  let boot = null, fast = null, note = null;
  const show = (text, action) => {
    if (!note) {
      note = document.createElement('div');
      note.setAttribute('role', 'status');
      note.setAttribute('data-harness-note', '');
      note.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483000;display:flex;gap:10px;align-items:center;max-width:calc(100vw - 32px);padding:7px 12px;border-radius:999px;font:13px/1.3 system-ui,sans-serif;background:#1f2128;color:#f2f3f5;border:1px solid rgba(128,128,128,.35);box-shadow:0 4px 18px rgba(0,0,0,.25)';
      document.body.appendChild(note);
    }
    note.textContent = text;
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = action;
      b.style.cssText = 'font:inherit;font-weight:600;background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer';
      b.onclick = () => location.reload();
      note.appendChild(b);
    }
  };
  const hide = () => { if (note) { note.remove(); note = null; } };
  const pace = (on) => {
    if (on && !fast) fast = setInterval(check, 4000);
    if (!on && fast) { clearInterval(fast); fast = null; }
  };
  const check = () => fetch('/__harness/api/me', { headers: { 'x-harness': '1' } }).then((r) => {
    if (r.status === 401) { location.href = '/__harness/login?next=' + encodeURIComponent(location.pathname + location.search); return null; }
    return r.ok ? r.json() : null;
  }).then((me) => {
    if (!me) return;
    if (boot === null) { boot = me.boot; changed(me.changes || []); }
    if (me.boot !== boot) { pace(false); show('Vertex Harness was updated. ', 'Reload'); return; }
    if (me.updating) { pace(true); show('An update is waiting for running answers to finish. A new message may be cut short.'); }
    else { pace(false); hide(); }
  }).catch(() => {});
  // What changed since this person last looked: a card, once per change. A
  // first visit only records the newest one.
  const changed = (list) => {
    if (!list.length) return;
    let seen = null;
    try { seen = localStorage.getItem('harness.changes.seen'); localStorage.setItem('harness.changes.seen', list[0].id); } catch { return; }
    if (!seen || seen === list[0].id) return;
    const at = list.findIndex((c) => c.id === seen);
    const fresh = at < 0 ? list.slice(0, 1) : list.slice(0, at);
    const card = document.createElement('div');
    card.setAttribute('role', 'status');
    card.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;width:min(360px,calc(100vw - 32px));padding:14px 16px;border-radius:14px;font:13px/1.45 system-ui,sans-serif;background:#1f2128;color:#f2f3f5;border:1px solid rgba(128,128,128,.35);box-shadow:0 8px 28px rgba(0,0,0,.25)';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;gap:12px;align-items:baseline;margin-bottom:6px';
    const title = document.createElement('strong'); title.textContent = 'What changed';
    const close = document.createElement('button');
    close.type = 'button'; close.textContent = 'Dismiss';
    close.style.cssText = 'font:inherit;background:none;border:0;padding:0;color:inherit;opacity:.7;text-decoration:underline;cursor:pointer';
    close.onclick = () => card.remove();
    head.append(title, close); card.appendChild(head);
    for (const c of fresh) {
      const t = document.createElement('div'); t.textContent = c.title; t.style.cssText = 'font-weight:600;margin-top:6px';
      const ul = document.createElement('ul'); ul.style.cssText = 'margin:4px 0 0;padding-left:18px;opacity:.9';
      for (const item of c.items) { const li = document.createElement('li'); li.textContent = item; ul.appendChild(li); }
      card.append(t, ul);
    }
    document.body.appendChild(card);
  };
  check();
  setInterval(check, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
})();
`
// The announcements' banners ride along (gate/announce.mjs), so the app's page shows them too.
// Page errors go to the harness's error log (Status page): gate/client-errors.mjs.
export const ACCOUNT_JS = REPORTER_JS + ACCOUNT_CORE + BANNER_JS + PWA_JS
