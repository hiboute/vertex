// Feature switches: an admin turns a module of the harness off, or back on,
// without a deploy (/__harness/switches).
//
// dsh loads its plugins when a person's agent starts and cannot unload one
// while it runs. So a switch works at the gate, which every browser request
// passes through:
//   - the routes of the module are refused (403, with a sentence that says so);
//   - its row in the left sidebar is hidden, by a style the gate adds to the
//     app's page (so from the next load of the page), and its panel leaves the
//     Cmd+K palette, which reads the names of the hidden rows from a meta tag
//     beside that style (workbench/client.js).
// The plugin itself stays loaded in each agent: see `MODULES` for what that
// means for each module, in the words the page shows.
//
// The state is one small file on the data volume (<auth dir>/switches.json):
// for each module that is off, who turned it off and when, and `until` when it
// comes back on by itself at a given time ("off until ..."). The same file
// keeps the last changes (`KEEP_CHANGES` of them): who turned what off or on,
// or that it came back by itself, and when. The page shows them as a short
// history, also after a restart of the gate. Every change is also written to
// the audit trail by the caller (gate.mjs), the return of a module by itself
// included (`onBack`).

import fs from 'node:fs'

const STAYS = 'The agent keeps its tools: a chat can still use them, and work already started goes on.'

/**
 * What can be switched. `routes` are refused when the module is off (a path
 * equal to one, or under it); `rows` are the names of its sidebar row, in the
 * languages the plugin has; `does` and `doesNot` are shown to the admin.
 */
export const MODULES = [
  {
    id: 'missions', name: 'Missions', routes: ['/api/missions'], rows: ['Missions'],
    does: 'Hides Missions in the sidebar and refuses its page, its workflows and new runs from a browser or an outside agent (MCP).',
    doesNot: `Runs that are going on are not stopped. ${STAYS}`,
  },
  {
    id: 'knowledge', name: 'Project knowledge', routes: ['/api/project-memory'], rows: ['Knowledge'],
    does: 'Hides Knowledge in the sidebar and refuses its page and everything the app reads from it.',
    doesNot: `Nothing is deleted. ${STAYS}`,
  },
  {
    id: 'compare', name: 'Compare two models', routes: ['/api/compute-lab/compare'], rows: [],
    does: 'Refuses a comparison. The Compare tab of Compute stays visible and shows an error.',
    doesNot: 'The rest of Compute, and the choice of a model per chat, are not touched.',
  },
  {
    id: 'journal', name: 'Journal', routes: ['/api/workbench/journal'], rows: [],
    does: 'Refuses the journal. The Journal tab of the Workbench stays visible and shows an error.',
    doesNot: 'Chats are not touched: the journal is only a reading of them.',
  },
  {
    id: 'voice', name: 'Voice (dictation and reading aloud)', routes: ['/api/voice', '/__harness/api/voice', '/api/project-threads/talk'], rows: [],
    does: 'Hides the microphone, Read aloud and talk mode at the next load of the page, and refuses a recording, a text to read or a new conversation.',
    doesNot: 'The speech models on the Sparks are not stopped. A reading or a conversation that is already going on ends by itself.',
  },
  {
    id: 'automations', name: 'Automations', routes: ['/api/automations', '/__hooks'], rows: ['Automations', '自动化'],
    does: 'Hides Automations in the sidebar, refuses its page, and refuses a task started by a GitHub webhook or an API call.',
    doesNot: 'A task on a schedule still runs inside the agent: pause it on its page first, then turn this off.',
  },
]

const under = (pathname, route) => pathname === route || pathname.startsWith(`${route}/`)
const attr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
/** "Off until" is at least a minute and at most thirty days away. */
export const MIN_UNTIL_MS = 60_000, MAX_UNTIL_MS = 30 * 86_400_000
/** How many changes the short history keeps, the newest first. */
export const KEEP_CHANGES = 50
const cssText = (label) => label.replace(/["\\\n]/g, (c) => `\\${c === '\n' ? 'a ' : c}`)

/** A kept date as ISO text, or null when it is no date: the page then says "date unknown". */
const dateOf = (value) => (typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null)

/**
 * What a request to change a switch asks, checked: the body must be a JSON object.
 * @throws an Error with `status` 400 and a sentence for the admin.
 */
export function changeOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Send a JSON object that names the module and says on or off, like {"id": "missions", "on": false}.'), { status: 400 })
  return body
}

/** The sentence a refused request gets. */
export const refusal = (module) => `${module.name} is turned off by an admin of this server.`

/**
 * @param onBack - `(module, entry)`: a module came back on by itself; `entry` is `{by, at, until}` of when it was turned off.
 * @param everyMs - how often the times are looked at when no request comes (a request always sees the right state).
 */
export function createSwitches({ storagePath, modules = [], now = Date.now, log = () => {}, onBack = () => {}, everyMs = 30_000 }) {
  if (!storagePath) throw new Error('Switches storagePath is required.')
  // The modules of the harness, then those the plugins declare (gate/plugins.mjs); an id taken twice keeps the first.
  const ALL = [...MODULES]
  for (const m of modules) if (m && typeof m.id === 'string' && typeof m.name === 'string' && !ALL.some((a) => a.id === m.id)) ALL.push({ does: '', doesNot: STAYS, ...m, routes: Array.isArray(m.routes) ? m.routes : [], rows: Array.isArray(m.rows) ? m.rows : [] })
  const BY_ID = new Map(ALL.map((m) => [m.id, m]))
  // id -> { by, at, until? }: only the modules that are off. Everything else is on.
  let off = {}
  // The last changes, the newest first: { id, on, by, at, until?, auto? }. `auto`: it came back on by
  // itself, and `by` is then who had turned it off.
  let changes = []
  try {
    const saved = JSON.parse(fs.readFileSync(storagePath, 'utf8'))
    for (const entry of Array.isArray(saved?.history) ? saved.history : []) {
      if (changes.length >= KEEP_CHANGES) break
      if (!entry || typeof entry !== 'object' || !BY_ID.has(entry.id) || typeof entry.on !== 'boolean' || !Number.isFinite(Date.parse(entry.at))) continue
      changes.push({ id: entry.id, on: entry.on, by: String(entry.by ?? '').slice(0, 80), at: new Date(entry.at).toISOString(), ...(Number.isFinite(Date.parse(entry.until)) ? { until: new Date(entry.until).toISOString() } : {}), ...(entry.on && entry.auto === true ? { auto: true } : {}) })
    }
    for (const [id, entry] of Object.entries(saved?.off ?? {})) {
      if (BY_ID.has(id) && entry && typeof entry === 'object') off[id] = { by: String(entry.by ?? '').slice(0, 80), at: dateOf(entry.at), ...(Number.isFinite(Date.parse(entry.until)) ? { until: new Date(entry.until).toISOString() } : {}) }
    }
  } catch (e) {
    // No file yet: everything is on. An unreadable file must not turn modules
    // back on silently, so it is said in the log.
    if (e.code !== 'ENOENT') log(`switches: could not read ${storagePath} (${e.message}): every module is on`)
  }
  // The last change of each module that is on again, for its row on the page: read back from the history.
  const changed = {}
  for (const entry of changes) if (entry.on && !Object.hasOwn(off, entry.id) && !Object.hasOwn(changed, entry.id)) changed[entry.id] = { by: entry.by, at: entry.at, ...(entry.auto ? { auto: true } : {}) }

  const write = (next, history = changes) => {
    fs.writeFileSync(`${storagePath}.tmp`, `${JSON.stringify({ version: 1, off: next, history })}\n`, { mode: 0o600 })
    fs.renameSync(`${storagePath}.tmp`, storagePath)
  }
  // The earliest "until" of what is off, so a request compares one number.
  let due = Infinity
  const plan = () => { due = Math.min(Infinity, ...Object.values(off).map((entry) => (entry.until ? Date.parse(entry.until) : Infinity))) }
  plan()

  /**
   * Turns back on what was off until a time that has passed. Called before
   * every reading, and by the timer of `start`, so the state is right at once
   * and the audit line is written even when nobody asks.
   * @returns the modules that came back.
   */
  function expire() {
    if (now() < due) return []
    const back = Object.entries(off).filter(([, entry]) => entry.until && Date.parse(entry.until) <= now())
    const next = { ...off }
    for (const [id] of back) delete next[id]
    const at = new Date(now()).toISOString()
    changes = [...back.map(([id, entry]) => ({ id, on: true, by: entry.by, at, until: entry.until, auto: true })).reverse(), ...changes].slice(0, KEEP_CHANGES)
    // A module is on again even when the file cannot be written: the time an admin chose is kept.
    try { write(next) } catch (e) { log(`switches: could not save: ${e.message}`) }
    off = next
    plan()
    return back.map(([id, entry]) => {
      const module = BY_ID.get(id)
      changed[id] = { by: entry.by, at, auto: true }
      log(`switches: ${module.name} is on again by itself (off until ${entry.until}, set by @${entry.by})`)
      try { onBack(module, entry) } catch (e) { log(`switches: ${e.message}`) }
      return module
    })
  }

  const isOff = (id) => { expire(); return Object.hasOwn(off, id) }

  /** The module that refuses this path, or null. Called for every request: no file is read. */
  function blocked(pathname) {
    expire()
    const route = String(pathname ?? '')
    for (const id of Object.keys(off)) {
      const module = BY_ID.get(id)
      if (module.routes.some((r) => under(route, r))) return module
    }
    return null
  }

  /** The style that hides the sidebar rows of what is off; empty when all is on. */
  const hiddenRows = () => { expire(); return Object.keys(off).flatMap((id) => BY_ID.get(id).rows) }
  function css() {
    const rows = hiddenRows()
    return rows.length ? `${rows.map((label) => `nav[aria-label="Global panels"]>button[aria-label="${cssText(label)}"]`).join(',')}{display:none!important}` : ''
  }

  /**
   * The style as a tag for the app's page, and the names of the hidden rows
   * for the Cmd+K palette (a JSON list in a meta tag); empty when all is on.
   */
  const tag = () => { const style = css(); return style ? `<style data-harness-switches>${style}</style><meta name="harness-switched-off" content="${attr(JSON.stringify(hiddenRows()))}">` : '' }

  function list() {
    expire()
    return ALL.map((m) => ({
      id: m.id, name: m.name, does: m.does, doesNot: m.doesNot, on: !Object.hasOwn(off, m.id),
      by: (off[m.id] ?? changed[m.id])?.by ?? null, at: (off[m.id] ?? changed[m.id])?.at ?? null,
      // Off until this time, then on again by itself; `auto`: it came back that way.
      until: off[m.id]?.until ?? null, auto: !Object.hasOwn(off, m.id) && changed[m.id]?.auto === true,
    }))
  }

  /** The time of "off until", checked. @returns an ISO time, or null for "until an admin turns it on". */
  function untilOf(value) {
    if (value === undefined || value === null || value === '') return null
    const at = typeof value === 'string' || typeof value === 'number' ? new Date(value).getTime() : NaN
    if (!Number.isFinite(at)) throw Object.assign(new Error('Give the time it comes back on as a date and an hour.'), { status: 400 })
    if (at - now() < MIN_UNTIL_MS) throw Object.assign(new Error('The time it comes back on must be at least a minute from now.'), { status: 400 })
    if (at - now() > MAX_UNTIL_MS) throw Object.assign(new Error('The time it comes back on must be within 30 days. For longer, turn it off without a time.'), { status: 400 })
    return new Date(at).toISOString()
  }

  /**
   * Turns one module on or off.
   * @param until - with `on: false`: the time it comes back on by itself (ISO text or ms), or nothing.
   *   For a module that is already off, a new time (or none) replaces the one it had.
   * @returns `{module, on, until, changed}`; `changed` is false when it was already so.
   * @throws an Error with `status` 400 or 404 for a bad request, 500 when the file cannot be written.
   */
  function set(id, on, by, { until } = {}) {
    if (typeof id !== 'string' || !BY_ID.has(id)) throw Object.assign(new Error('There is no such module.'), { status: 404 })
    if (typeof on !== 'boolean') throw Object.assign(new Error('Say on: true or on: false.'), { status: 400 })
    const module = BY_ID.get(id)
    const back = on ? null : untilOf(until)
    if (on === !isOff(id) && (on || (off[id].until ?? null) === back)) return { module, on, until: back, changed: false }
    const entry = { by: String(by ?? '').slice(0, 80), at: new Date(now()).toISOString(), ...(back ? { until: back } : {}) }
    const next = { ...off }
    if (on) delete next[id]
    else next[id] = entry
    const history = [{ id, on, ...entry }, ...changes].slice(0, KEEP_CHANGES)
    try {
      write(next, history)
    } catch (e) {
      log(`switches: could not save: ${e.message}`)
      throw Object.assign(new Error('The switch could not be saved on the data volume. Nothing changed.'), { status: 500 })
    }
    off = next
    changes = history
    plan()
    if (on) changed[id] = entry
    else delete changed[id]
    return { module, on, until: back, changed: true }
  }

  /** The last changes, the newest first, each with the name of its module: `{id, name, on, by, at, until?, auto?}`. */
  const history = () => { expire(); return changes.map((entry) => ({ ...entry, name: BY_ID.get(entry.id).name })) }

  let timer = null
  function start() { if (!timer && everyMs > 0) { timer = setInterval(expire, everyMs); timer.unref?.() } }

  return { list, history, set, isOff, blocked, css, tag, expire, start, dispose() { clearInterval(timer); timer = null } }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** The admin page body; gate/pages.mjs wraps it in the gate's page shell. */
export const SWITCHES_BODY = `<div style="max-width:880px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><a class="mut" href="/__harness/status" style="text-decoration:none">Status</a> · <a class="mut" href="/__harness/selftest" style="text-decoration:none">Self-test</a> · <a class="mut" href="/__harness/audit" style="text-decoration:none">Audit trail</a> · <a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Feature switches</h1>
<p class="mut" style="margin:0 0 10px;line-height:1.5">Turn a module off for everyone, or back on, without a deploy. A switch acts at once on requests, and on the sidebar and the Cmd+K palette at the next load of the page. Each change is written to the audit trail with your name.</p>
<p class="mut small" style="margin:0 0 10px;line-height:1.5">A module can be off until a time you choose: it comes back on by itself then, also after a restart of the server, and the audit trail says so.</p>
<p class="mut small" style="margin:0 0 20px;line-height:1.5">What a switch is: the server refuses the module's requests and hides its way in. What it is not: the plugin stays loaded in each agent until that agent restarts, so each row says what keeps working.</p>
<p id="msg" class="small mut" role="status" style="min-height:18px;margin:0 0 8px"></p>
<div id="rows"><p class="mut">Loading…</p></div>
<h2 style="font-size:16px;font-weight:600;margin:32px 0 6px">Last changes</h2>
<p class="mut small" style="margin:0 0 8px;line-height:1.5">Who turned a module off or back on, and when. The last ${KEEP_CHANGES} changes are kept, also across a restart of the server. The audit trail keeps them longer.</p>
<div id="hist" class="small"><p class="mut">Loading…</p></div>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=${esc.toString()};
const say=(t,bad)=>{const m=$('#msg');m.textContent=t;m.className='small'+(bad?' danger':' mut')};
const when=(t)=>{const d=new Date(t||NaN);return isNaN(d.getTime())?'date unknown':d.toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})};
async function api(body){const r=await fetch('/__harness/api/switches',{method:body?'POST':'GET',headers:{'content-type':'application/json','x-harness':'1'},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'HTTP '+r.status);return j}
const FOR=[['','until I turn it back on'],['1','for 1 hour'],['4','for 4 hours'],['24','for 24 hours'],['at','until a time I choose']];
const pad=(n)=>String(n).padStart(2,'0');
const local=(d)=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
function line(m){
  if(!m.on&&m.until)return 'Off until '+esc(when(m.until))+', then on again by itself. Turned off by @'+esc(m.by)+', '+esc(when(m.at))+'.';
  if(m.on&&m.auto)return 'Came back on by itself, '+esc(when(m.at))+' (it was turned off by @'+esc(m.by)+').';
  return m.by?'Turned '+(m.on?'on':'off')+' by @'+esc(m.by)+', '+esc(when(m.at)):'';
}
function show(list){
  $('#rows').innerHTML=list.map((m)=>'<div data-module="'+esc(m.id)+'" style="display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-top:1px solid var(--line)"><div style="flex:1;min-width:0"><div style="font-weight:600">'+esc(m.name)+' <span class="small" data-state style="font-weight:500;margin-left:6px;'+(m.on?'color:var(--mut)':'color:var(--danger)')+'">'+(m.on?'On':m.until?'Off until '+esc(when(m.until)):'Off')+'</span></div><div class="small" style="line-height:1.5;margin-top:4px"><b>Off does:</b> '+esc(m.does)+'</div><div class="small mut" style="line-height:1.5"><b>Off does not:</b> '+esc(m.doesNot)+'</div>'+(line(m)?'<div class="small mut" data-who style="margin-top:4px">'+line(m)+'</div>':'')+'</div><div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;flex:none">'+(m.on?'<select data-for="'+esc(m.id)+'" aria-label="How long '+esc(m.name)+' stays off" style="width:auto">'+FOR.map(([v,t])=>'<option value="'+v+'">Off '+t+'</option>').join('')+'</select><input type="datetime-local" data-at="'+esc(m.id)+'" aria-label="The time '+esc(m.name)+' comes back on" hidden style="width:auto">':'')+'<button class="ghost'+(m.on?' danger':'')+'" type="button" data-set="'+esc(m.id)+'" data-on="'+(m.on?'0':'1')+'" data-name="'+esc(m.name)+'" aria-label="Turn '+esc(m.name)+(m.on?' off':' on')+'">'+(m.on?'Turn off':'Turn on')+'</button></div></div>').join('');
}
/** The time the module comes back on, from the row's choice: null for none. Throws with a sentence when no time was given. */
function untilFor(id){
  const pick=$('select[data-for="'+id+'"]'),at=$('input[data-at="'+id+'"]');
  if(!pick||!pick.value)return null;
  if(pick.value!=='at')return new Date(Date.now()+Number(pick.value)*3600000).toISOString();
  const time=at&&at.value?new Date(at.value):null;
  if(!time||isNaN(time.getTime()))throw new Error('Choose the date and the hour it comes back on.');
  return time.toISOString();
}
/** One change in words: who did what, or that the module came back by itself. */
function changeWords(c){
  if(c.auto)return 'came back on by itself'+(c.until?', as planned for '+esc(when(c.until)):'')+(c.by?' (it was turned off by @'+esc(c.by)+')':'')+'.';
  return 'turned '+(c.on?'on':c.until?'off until '+esc(when(c.until)):'off')+' by @'+esc(c.by||'unknown')+'.';
}
function showHistory(list){
  const box=$('#hist');if(!box||!Array.isArray(list))return;
  box.innerHTML=list.length?list.map((c)=>'<div data-change="'+esc(c.id)+'" data-how="'+(c.auto?'auto':c.on?'on':'off')+'" style="display:flex;gap:16px;align-items:baseline;padding:8px 0;border-top:1px solid var(--line)"><div style="width:130px;flex:none">'+esc(when(c.at))+'</div><div style="flex:1;min-width:0;overflow-wrap:anywhere"><b>'+esc(c.name||c.id)+'</b> '+changeWords(c)+'</div></div>').join(''):'<p class="mut">No change yet: every module is as it came.</p>';
}
async function load(){try{const out=await api();show(out.modules);showHistory(out.history)}catch(e){say(e.message,true)}}
$('#rows').addEventListener('click',async(e)=>{
  const b=e.target.closest('button[data-set]');if(!b)return;
  const on=b.dataset.on==='1';
  let until=null;
  if(!on){try{until=untilFor(b.dataset.set)}catch(err){say(err.message,true);return}}
  if(!on&&!confirm('Turn '+b.dataset.name+' off for everyone'+(until?', until '+when(until):'')+'?'))return;
  b.disabled=true;
  try{const out=await api(on?{id:b.dataset.set,on}:{id:b.dataset.set,on,until});show(out.modules);showHistory(out.history);say(b.dataset.name+' is now '+(on?'on':until?'off until '+when(until)+'. It comes back on by itself':'off')+'.')}catch(err){say(err.message,true);b.disabled=false}
});
$('#rows').addEventListener('change',(e)=>{
  const pick=e.target.closest('select[data-for]');if(!pick)return;
  const at=$('input[data-at="'+pick.dataset.for+'"]');if(!at)return;
  at.hidden=pick.value!=='at';
  if(!at.hidden&&!at.value){at.min=local(new Date(Date.now()+60000));at.value=local(new Date(Date.now()+3600000))}
});
load();
</script>`
