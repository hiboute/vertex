// Usage per person, from what the scheduler sees of every model request: who
// asked, in which chat, how many tokens went in and out, how long the request
// waited for a slot and how long the model took.
//
// One file, /data/auth/usage.json: per day (UTC) and per person a total, and
// the same per chat for the chats of that day (the 300 largest; the rest is
// added to "other"), and per model (`models`, since 11 Nov 2026; for older
// days the model of each chat stands in). Days older than `keepDays` are
// dropped. Written at most every few seconds, and on close.
import fs from 'node:fs'
import path from 'node:path'
import { budgetWords } from './budget.mjs'
import { csvRow } from './audit-export.mjs'

const MAX_SESSIONS = 300
// Models counted by name per person and day; a deployment has two or three.
const MAX_MODELS = 20
const zero = () => ({ calls: 0, failed: 0, input: 0, output: 0, cached: 0, cacheWrite: 0, waitMs: 0, modelMs: 0, cloud: 0 })
const count = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0)

/** What one finished request adds to a total. */
export function measure(request) {
  const usage = request?.usage ?? {}
  const started = request?.startedAt ?? request?.finishedAt ?? request?.queuedAt ?? 0
  const input = count(usage.inputTokens) + count(usage.cacheReadTokens) + count(usage.cacheWriteTokens)
  return {
    calls: 1,
    failed: request?.status === 'done' ? 0 : 1,
    input,
    output: count(usage.outputTokens),
    // Tokens that went to the cloud models (the optional second model,
    // provider `second`, and the sub-agents' provider `cloud`): the ones that
    // cost money, counted against the person's daily budget.
    cloud: request?.provider === 'second' || request?.provider === 'cloud' ? input + count(usage.outputTokens) : 0,
    cached: count(usage.cacheReadTokens),
    // Counted since 6 Dec 2026 (the Usage tab of a project's settings).
    cacheWrite: count(usage.cacheWriteTokens),
    waitMs: count(started - (request?.queuedAt ?? started)),
    modelMs: count((request?.finishedAt ?? started) - started),
  }
}
const add = (total, part) => { for (const key of Object.keys(part)) total[key] = (total[key] ?? 0) + part[key]; return total }
// Chat ids and model names come from a person's agent, so they are only ever
// read and written as an object's own keys: `__proto__` or `constructor` as a
// name must not reach what every object inherits.
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined)
const put = (object, key, value) => { Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true }); return value }

/**
 * One person's day split by model: `{<model>: {calls, input, output}}`. The
 * key '' holds what has no model name. A day stored before models were
 * counted is split by the model of each chat, and a day that is only partly
 * counted (the day of the update) puts the rest under ''.
 */
export function modelsOf(entry) {
  const out = new Map()
  const tally = (name, part) => {
    const key = typeof name === 'string' ? name : ''
    const model = out.get(key) ?? { calls: 0, input: 0, output: 0 }
    out.set(key, model)
    for (const field of ['calls', 'input', 'output']) model[field] += count(part?.[field])
  }
  if (entry?.models && typeof entry.models === 'object') {
    const rest = { calls: count(entry.total?.calls), input: count(entry.total?.input), output: count(entry.total?.output) }
    for (const [name, part] of Object.entries(entry.models)) {
      tally(name, part)
      for (const key of Object.keys(rest)) rest[key] -= count(part?.[key])
    }
    if (rest.input + rest.output > 0) tally('', rest)
  } else for (const chat of Object.values(entry?.sessions ?? {})) tally(chat?.model ?? '', chat)
  return Object.fromEntries(out)
}

export const CSV_COLUMNS = ['Day (UTC)', 'Person', 'Model', 'Tokens read', 'Tokens written', 'Model calls']

/**
 * A small bar chart of one number per day, as an SVG string, in the style of
 * the Status page's charts (gate/history.mjs). It runs in the page (its source
 * is put there), so it uses nothing from outside itself.
 * @param values - one number per day, oldest first.
 * @param days - the days as text (`2026-11-11`), same length.
 * @param options - `{label, top, unit}`; `top` is the value of a full-height
 *   bar (default: the largest value), so charts side by side can share a scale.
 */
export function dayBars(values, days, options) {
  const o = options || {}
  const W = 300, H = 56, pad = 3
  const text = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
  const short = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' B' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + ' k' : String(n))
  const list = (Array.isArray(values) ? values : []).map((v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0))
  const top = Math.max(1, typeof o.top === 'number' && o.top > 0 ? o.top : 0, ...list)
  const slot = W / Math.max(1, list.length), width = Math.max(0.6, Math.round(slot * 0.78 * 10) / 10)
  let body = ''
  for (let i = 0; i < list.length; i++) {
    if (!list[i]) continue
    const height = Math.max(1.5, Math.round((list[i] / top) * (H - 1 - pad) * 10) / 10)
    body += '<rect x="' + Math.round((i * slot + (slot - width) / 2) * 10) / 10 + '" y="' + Math.round((H - 1 - height) * 10) / 10 + '" width="' + width + '" height="' + height + '" rx="1" fill="var(--accent,#4d6bfe)"><title>' + text((days && days[i]) || '') + ': ' + text(short(list[i])) + ' ' + text(o.unit || 'tokens') + '</title></rect>'
  }
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" role="img" aria-label="' + text(o.label || 'Per day') + '" style="display:block">' + body
    + '<line x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>'
}

export function createUsage({ authDir, now = Date.now, keepDays = 120, saveMs = 5000, log = () => {} } = {}) {
  const file = authDir ? path.join(authDir, 'usage.json') : null
  let data = { version: 1, days: {} }
  if (file) {
    try {
      const read = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (read && read.days && typeof read.days === 'object' && !Array.isArray(read.days)) data = { version: 1, days: read.days }
    } catch { /* first run, or an unreadable file: start over */ }
  }
  let timer = null
  const save = () => {
    timer = null
    if (!file) return
    try {
      const tmp = `${file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
      fs.renameSync(tmp, file)
    } catch (error) { log(`usage: not saved: ${error.message}`) }
  }
  const day = (at) => new Date(at).toISOString().slice(0, 10)
  // A whole number of days: half a day would move every day of the window and leave today out.
  const spanOf = (days, fallback) => Math.max(1, Math.min(Math.floor(Number(days)) || fallback, keepDays))
  const prune = () => {
    const oldest = day(now() - keepDays * 86_400_000)
    for (const key of Object.keys(data.days)) if (key < oldest) delete data.days[key]
  }

  return {
    /**
     * Count a finished model request.
     * @param login - the person whose agent made it.
     * @param request - the scheduler's record: status, usage, queuedAt, startedAt, finishedAt, sessionId, lane, model.
     */
    record(login, request) {
      if (typeof login !== 'string' || !login || !request) return
      const part = measure(request)
      const today = (data.days[day(request.finishedAt ?? now())] ??= {})
      const person = own(today, login) ?? put(today, login, { total: zero(), sessions: {} })
      add(person.total, part)
      const id = typeof request.sessionId === 'string' && request.sessionId ? request.sessionId.slice(0, 150) : 'none'
      const key = own(person.sessions, id) || Object.keys(person.sessions).length < MAX_SESSIONS ? id : 'other'
      const chat = own(person.sessions, key) ?? put(person.sessions, key, { ...zero(), lane: request.lane ?? null, model: typeof request.model === 'string' ? request.model.slice(0, 120) : null })
      add(chat, part)
      const models = (person.models ??= {})
      const name = typeof request.model === 'string' ? request.model.slice(0, 120) : ''
      const slot = Object.hasOwn(models, name) || Object.keys(models).length < MAX_MODELS ? name : ''
      const model = own(models, slot) ?? put(models, slot, { calls: 0, input: 0, output: 0 })
      add(model, { calls: part.calls, input: part.input, output: part.output })
      prune()
      if (file && !timer) { timer = setTimeout(save, saveMs); timer.unref?.() }
    },
    /**
     * Totals for the last `days` days (today included).
     * @returns {{from, to, days: string[], people: [{login, total, perDay: number[], models: [], sessions: []}], total, perDay: number[], models: []}}
     *   `models` (per person, and for all of them together) is
     *   `[{model, calls, input, output, perDay: number[]}]`, largest first.
     */
    /**
     * One person's totals for the given chats over every day kept: the Usage tab of a
     * project's settings, which knows the project's chats. `input` counts what was read from
     * the cache and written to it too (as everywhere here).
     * @returns {{ [sessionId]: { calls, input, output, cached, cacheWrite } }}
     */
    sessions({ login, ids }) {
      const wanted = new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && id && id !== 'none' && id !== 'other').slice(0, 500))
      const out = {}
      if (typeof login !== 'string' || !login || !wanted.size) return out
      for (const entry of Object.values(data.days)) {
        const person = own(entry, login)
        if (!person?.sessions) continue
        for (const id of wanted) {
          const chat = own(person.sessions, id)
          if (!chat) continue
          const total = own(out, id) ?? put(out, id, { calls: 0, input: 0, output: 0, cached: 0, cacheWrite: 0 })
          for (const key of ['calls', 'input', 'output', 'cached', 'cacheWrite']) total[key] += count(chat[key])
        }
      }
      return out
    },
    report({ days = 30, login = '' } = {}) {
      const span = spanOf(days, 30)
      const keys = Array.from({ length: span }, (_, i) => day(now() - (span - 1 - i) * 86_400_000))
      const people = new Map(), everyone = new Map()
      for (const [index, key] of keys.entries()) {
        for (const [who, entry] of Object.entries(data.days[key] ?? {})) {
          if (login && who !== login) continue
          const person = people.get(who) ?? { login: who, total: zero(), perDay: keys.map(() => 0), models: new Map(), sessions: new Map() }
          people.set(who, person)
          add(person.total, entry.total)
          person.perDay[index] = entry.total.input + entry.total.output
          for (const [name, part] of Object.entries(modelsOf(entry))) {
            for (const into of [person.models, everyone]) {
              const model = into.get(name) ?? { model: name, calls: 0, input: 0, output: 0, perDay: keys.map(() => 0) }
              into.set(name, model)
              add(model, part)
              model.perDay[index] += part.input + part.output
            }
          }
          for (const [id, chat] of Object.entries(entry.sessions ?? {})) {
            const { lane, model, ...numbers } = chat
            const known = person.sessions.get(id) ?? { id, lane, model, lastDay: key, ...zero() }
            add(known, numbers)
            known.lastDay = key
            person.sessions.set(id, known)
          }
        }
      }
      const tokens = (t) => t.input + t.output
      const largest = (map) => [...map.values()].sort((a, b) => tokens(b) - tokens(a))
      const list = [...people.values()]
        .map((p) => ({ ...p, models: largest(p.models), sessions: largest(p.sessions).slice(0, 25) }))
        .sort((a, b) => tokens(b.total) - tokens(a.total))
      return {
        from: keys[0], to: keys.at(-1), days: keys, people: list, total: list.reduce((sum, p) => add(sum, p.total), zero()),
        perDay: keys.map((_, index) => list.reduce((sum, p) => sum + p.perDay[index], 0)), models: largest(everyone),
      }
    },
    /**
     * The same days as a CSV file, piece by piece: a header line, then one
     * line per day, person and model, oldest day first. Cells are escaped,
     * and made plain text where a spreadsheet would read a formula.
     */
    *csv({ days = 30, login = '' } = {}) {
      const span = spanOf(days, 30)
      // The mark tells a spreadsheet that the file is UTF-8.
      yield `\uFEFF${csvRow(CSV_COLUMNS)}`
      for (let i = span - 1; i >= 0; i--) {
        const key = day(now() - i * 86_400_000)
        for (const who of Object.keys(data.days[key] ?? {}).sort()) {
          if (login && who !== login) continue
          const models = modelsOf(data.days[key][who])
          for (const name of Object.keys(models).sort()) yield csvRow([key, who, name || 'Not recorded', models[name].input, models[name].output, models[name].calls])
        }
      }
    },
    /**
     * What each person did in the last `days` days (today included), for the
     * People page: `{<login>: {chats, tokens, calls}}`. A chat counts when one
     * of its model requests finished in those days; requests outside a chat,
     * and the chats past the 300 kept per day, add tokens but no chat.
     */
    activity({ days = 7 } = {}) {
      const span = spanOf(days, 7)
      const seen = new Map()
      for (let i = 0; i < span; i++) {
        for (const [who, entry] of Object.entries(data.days[day(now() - i * 86_400_000)] ?? {})) {
          const person = seen.get(who) ?? { chats: new Set(), tokens: 0, calls: 0 }
          seen.set(who, person)
          person.tokens += count(entry.total?.input) + count(entry.total?.output)
          person.calls += count(entry.total?.calls)
          for (const id of Object.keys(entry.sessions ?? {})) if (id !== 'none' && id !== 'other') person.chats.add(id)
        }
      }
      return Object.fromEntries([...seen].map(([who, person]) => [who, { ...person, chats: person.chats.size }]))
    },
    /** A file name that says which days the CSV holds. */
    csvName({ days = 30 } = {}) {
      const span = spanOf(days, 30)
      return `usage-${day(now() - (span - 1) * 86_400_000)}-to-${day(now())}.csv`
    },
    /**
     * What one person used from one day to another (UTC days, both included):
     * the tokens read and written, the model calls, and the chats that had at
     * least one request (a mission step or a sub-agent has a chat of its own).
     */
    between(login, from, to) {
      const total = zero(), chats = new Set()
      for (const [key, people] of Object.entries(data.days)) {
        const entry = key >= from && key <= to ? own(people, login) : null
        if (!entry) continue
        add(total, entry.total)
        for (const id of Object.keys(entry.sessions ?? {})) if (id !== 'none' && id !== 'other') chats.add(id)
      }
      return { tokens: total.input + total.output, calls: total.calls, chats: chats.size }
    },
    /** Tokens a person sent to and got from the second model today (UTC). */
    cloudToday(login) { return own(data.days[day(now())] ?? {}, login)?.total?.cloud ?? 0 },
    /** Tokens read and written by a person's model requests today (UTC): what a daily limit is counted against. */
    tokensToday(login) { const total = own(data.days[day(now())] ?? {}, login)?.total; return total ? total.input + total.output : 0 },
    /** Write now (shutdown). */
    close() { if (timer) { clearTimeout(timer); save() } },
  }
}

export const USAGE_BODY = `<div style="max-width:980px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><span id="adminlinks" hidden><a class="mut" href="/__harness/status" style="text-decoration:none">Status</a> · <a class="mut" href="/__harness/audit" style="text-decoration:none">Audit trail</a> · </span><a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Usage</h1>
<p class="mut" style="margin:0 0 20px;line-height:1.5">Model requests counted by the harness: tokens read and written, time spent waiting for a slot and time with the model. <span id="scope"></span></p>
<div style="display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap;align-items:center"><span id="spans" style="display:flex;gap:8px"></span><span id="scopes" style="display:flex;gap:8px;margin-left:8px"></span><span style="flex:1"></span><a class="ghost" id="csv" href="/__harness/api/usage/export?days=30" style="display:inline-flex;align-items:center;text-decoration:none" title="One line per day, person and model. Days are counted in UTC.">Download CSV</a></div>
<div id="tiles" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:26px"></div>
<h2 id="chartsHead" hidden style="font-size:15px;font-weight:600;margin:0 0 4px">Tokens per day</h2>
<p id="chartsNote" hidden class="mut small" style="margin:0 0 10px;line-height:1.5">Read and written, all models together and then each model. The charts share one scale, and days are counted in UTC.</p>
<div id="charts" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:30px"></div>
<div id="people"></div>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const num=(n)=>n>=1e9?(n/1e9).toFixed(1)+' B':n>=1e6?(n/1e6).toFixed(1)+' M':n>=1e3?(n/1e3).toFixed(n>=1e4?0:1)+' k':String(n);
const dur=(ms)=>{const s=Math.round(ms/1000);if(s<90)return s+' s';const m=Math.round(s/60);if(m<90)return m+' min';return (m/60).toFixed(1)+' h'};
const tile=(label,value,note)=>'<div style="border:1px solid var(--line);border-radius:12px;padding:14px 16px"><div class="mut small">'+esc(label)+'</div><div style="font-size:20px;font-weight:600;margin:4px 0 2px">'+esc(value)+'</div><div class="mut small" style="line-height:1.4">'+esc(note)+'</div></div>';
const cell='padding:8px 12px 8px 0;border-top:1px solid var(--line);vertical-align:top;white-space:nowrap';
const bars=(values,days)=>{const max=Math.max(1,...values);return '<div style="display:flex;align-items:flex-end;gap:2px;height:44px" role="img" aria-label="Tokens per day">'+values.map((v,i)=>'<div title="'+esc(days[i]+': '+num(v)+' tokens')+'" style="flex:1;min-width:2px;border-radius:2px 2px 0 0;background:var(--accent,#4d6bfe);opacity:'+(v?0.9:0.15)+';height:'+Math.max(2,Math.round(44*v/max))+'px"></div>').join('')+'</div>'};
// The second model's money this month, from LiteLLM (gate/budget.mjs).
const budgetWords=${budgetWords.toString()};
// One small chart per model (dayBars, gate/usage.mjs), in the cards of the Status page.
const dayBars=${dayBars.toString()};
const chartCard=(label,note,values,u,top)=>'<div style="border:1px solid var(--line);border-radius:12px;padding:12px 14px"><div style="display:flex;justify-content:space-between;gap:10px;align-items:baseline;margin-bottom:8px"><span class="small" style="font-weight:500;overflow-wrap:anywhere">'+esc(label)+'</span><span class="mut small" style="text-align:right">'+esc(note)+'</span></div>'+dayBars(values,u.days,{label:label+', tokens per day. '+note,top})+'<div class="mut small" style="display:flex;justify-content:space-between;margin-top:4px"><span>'+esc(u.from)+'</span><span>'+esc(u.to)+'</span></div></div>';
function charts(u){
  const any=u.perDay.some((v)=>v>0);
  $('#chartsHead').hidden=$('#chartsNote').hidden=!any;
  if(!any){$('#charts').innerHTML='';return}
  const top=Math.max(1,...u.perDay),t=u.total;
  // The six largest models get a chart each; a deployment has two or three.
  $('#charts').innerHTML=chartCard('All models',num(t.input+t.output)+' tokens · '+t.calls+' calls',u.perDay,u,top)
    +u.models.slice(0,6).map((m)=>chartCard(m.model||'Model not recorded',num(m.input+m.output)+' tokens · '+m.calls+' calls',m.perDay,u,top)).join('');
}
let span=30,mine=false;
const pick='font-weight:600;border-color:var(--fg)';
function spans(admin){
  $('#spans').innerHTML=[7,30,90].map((d)=>'<button class="ghost" data-d="'+d+'" style="'+(d===span?pick:'')+'">'+d+' days</button>').join(''); for(const b of $('#spans').children)b.onclick=()=>{span=Number(b.dataset.d);load()};
  $('#scopes').innerHTML=admin?'<button class="ghost" data-m="" style="'+(mine?'':pick)+'">Everyone</button><button class="ghost" data-m="1" style="'+(mine?pick:'')+'">Only me</button>':''; for(const b of $('#scopes').children)b.onclick=()=>{mine=Boolean(b.dataset.m);load()};
  $('#csv').href='/__harness/api/usage/export?days='+span+(mine?'&mine=1':'');
}
function person(p,days,solo){
  const t=p.total;
  return '<section style="margin-bottom:30px"><div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;margin-bottom:8px"><div><div style="font-weight:600;font-size:16px">@'+esc(p.login)+'</div><div class="mut small">'+num(t.input)+' tokens in · '+num(t.output)+' out · '+t.calls+' model calls'+(t.failed?' · '+t.failed+' not finished':'')+' · '+dur(t.modelMs)+' with the model · '+dur(t.waitMs)+' waiting</div></div><div style="width:'+(solo?'46%':'38%')+'">'+bars(p.perDay,days)+'</div></div>'
   +(p.sessions.length?'<details'+(solo?' open':'')+'><summary class="small mut" style="cursor:pointer">Chats, largest first</summary><table style="width:100%;border-collapse:collapse;margin-top:6px"><thead><tr class="mut small" style="text-align:left"><th style="padding:4px 12px 4px 0;font-weight:500">Chat</th><th style="font-weight:500">Tokens in</th><th style="font-weight:500">Out</th><th style="font-weight:500">Calls</th><th style="font-weight:500">With the model</th><th style="font-weight:500">Waiting</th><th style="font-weight:500">Last day</th></tr></thead><tbody>'
     +p.sessions.map((s)=>'<tr><td style="'+cell+';white-space:normal;overflow-wrap:anywhere">'+(s.id==='other'?'<span class="mut">Other chats</span>':s.id==='none'?'<span class="mut">Outside a chat</span>':'<span class="chat" data-id="'+esc(s.id)+'">'+esc(s.id.slice(0,18))+'</span>')+(s.lane==='background'?' <span class="mut small">background</span>':'')+'</td><td style="'+cell+'">'+num(s.input)+'</td><td style="'+cell+'">'+num(s.output)+'</td><td style="'+cell+'">'+s.calls+'</td><td style="'+cell+'">'+dur(s.modelMs)+'</td><td style="'+cell+'">'+dur(s.waitMs)+'</td><td style="'+cell+'" class="mut small">'+esc(s.lastDay)+'</td></tr>').join('')+'</tbody></table></details>':'')+'</section>';
}
async function load(){
  spans(false);
  const r=await fetch('/__harness/api/usage?days='+span+(mine?'&mine=1':''),{headers:{'x-harness':'1'}});
  if(!r.ok){$('#people').innerHTML='<p class="mut">Could not load the usage ('+r.status+').</p>';return}
  const u=await r.json();
  $('#adminlinks').hidden=!u.admin;
  spans(u.admin);
  $('#scope').textContent=u.admin&&!mine?'Everyone, by person.':'Your own.';
  charts(u);
  const t=u.total;
  $('#tiles').innerHTML=[
    tile('Tokens read',num(t.input),t.cached?num(t.cached)+' reused by the model':'Prompts, every request'),
    tile('Tokens written',num(t.output),'Answers and tool calls'),
    ...(t.cloud?[tile('Cloud models',num(t.cloud),'tokens to and from the cloud models')]:[]),
    ...(u.budget?[(()=>{const w=budgetWords(u.budget,Date.now());return tile((u.budget.name||'Second model')+' budget',w.value,w.note+'. Shared by everyone.')})()]:[]),
    tile('Model calls',String(t.calls),t.failed?t.failed+' not finished':'All finished'),
    tile('With the model',dur(t.modelMs),t.calls?dur(t.modelMs/t.calls)+' per call':''),
    tile('Waiting for a slot',dur(t.waitMs),t.calls?dur(t.waitMs/t.calls)+' per call':''),
  ].join('');
  $('#people').innerHTML=u.people.length?u.people.map((p)=>person(p,u.days,u.people.length===1)).join(''):'<p class="mut">No model request counted in these '+span+' days. Counting started when this page was added.</p>';
}
load();
</script>`
