// The audit trail, for admins: /__harness/audit (page) and /__harness/api/audit
// (JSON). One line per action with real reach: sign-ins, what admins changed,
// commands and file writes on remote machines, previews opened to others,
// capability profiles changed.
//
// The gate records its own actions directly. Each person's dsh reports the
// rest by printing a line `[audit] {"kind":…,"detail":…,"sessionId":…}`, which
// the gate reads from the process output it already relays (gate/users.mjs),
// so the login on a record is the Linux user the gate started, never a claim.
//
// A plugin's own program (gate/services.mjs) writes lines too, when its approved block asks for it
// (gate/service-asks.mjs): their kind is `plugin:<id>`, set by the gate and never by the program,
// and each is marked with the plugin's name (`plugin`) and `source: "plugin"`. What such a line says,
// who it names included, is the plugin's word, and reads as such.
//
// Kept in <auth dir>/audit.jsonl, append only; at 4 MB the file becomes
// audit.1.jsonl and a new one starts, so the trail holds 4 to 8 MB. Secrets
// are cut from details before they are stored (scrub, gate/status.mjs).

import fs from 'node:fs'
import path from 'node:path'
import { scrub } from './status.mjs'

export const KINDS = {
  'sign-in': 'Sign-in',
  'sign-in-denied': 'Sign-in refused',
  'sign-out': 'Sign-out',
  admin: 'Admin action',
  'remote-command': 'Remote command',
  'remote-file': 'Remote file written',
  preview: 'Preview',
  capability: 'Capability profile',
  mcp: 'Outside agent (MCP)',
  studio: 'Studio on the Sparks',
  // Foundry (gate/foundry/): what an owner decided with a command typed on GitHub, a command that was
  // refused, and what an admin set up. The login is the GitHub account GitHub itself named.
  'foundry-gate': 'Foundry decision',
  'foundry-admin': 'Foundry setup',
}
/** The kind of the lines a plugin's own program writes: `plugin:<its id>`. */
export const PLUGIN_KIND = /^plugin:([a-z0-9][a-z0-9-]{0,39})$/
/** A kind the trail keeps: one of the list, or a plugin's. */
export const isKind = (kind) => typeof kind === 'string' && (Object.hasOwn(KINDS, kind) || PLUGIN_KIND.test(kind))
/** How a kind reads, on the page and in the export: `plugin` is the name a plugin's line is marked with. */
export const kindName = (kind, plugin = '') => (Object.hasOwn(KINDS, kind) ? KINDS[kind] : PLUGIN_KIND.test(kind) ? `Plugin: ${plugin || PLUGIN_KIND.exec(kind)[1]}` : String(kind))
const MARK = '[audit] '
/**
 * The kinds a dsh may report by printing a line: what its plugins do. Every
 * other kind is the gate's own word (a sign-in, what an admin changed, a
 * decision of Foundry): a process of the person could print such a line, so a
 * line that claims one is not recorded.
 */
export const AGENT_KINDS = new Set(['remote-command', 'remote-file', 'preview', 'capability', 'studio'])

export function createAudit({ authDir, now = Date.now, maxBytes = 4 * 1024 * 1024, log = () => {} } = {}) {
  const file = path.join(authDir, 'audit.jsonl'), older = path.join(authDir, 'audit.1.jsonl')
  function record({ who, kind, detail = '', sessionId = '', source = 'gate', plugin = '' }) {
    if (!isKind(kind)) return null
    // A plugin's kind and a plugin's mark go together: no other line carries the mark, and none of that kind goes without.
    const own = PLUGIN_KIND.exec(kind)
    const entry = {
      at: new Date(now()).toISOString(),
      who: String(who || 'unknown').slice(0, 80),
      kind,
      detail: scrub(detail).slice(0, 400),
      ...(typeof sessionId === 'string' && /^[A-Za-z0-9._:-]{1,160}$/.test(sessionId) ? { sessionId } : {}),
      source: own ? 'plugin' : source === 'agent' ? 'agent' : 'gate',
      ...(own ? { plugin: String(plugin || own[1]).slice(0, 80) } : {}),
    }
    try {
      fs.mkdirSync(authDir, { recursive: true })
      try { if (fs.statSync(file).size > maxBytes) fs.renameSync(file, older) } catch { /* no file yet */ }
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    } catch (e) { log(`audit: could not record ${kind}: ${e.message}`) }
    return entry
  }
  /** One relayed output line of a person's dsh; true when it was an audit line. */
  function agentLine(login, line) {
    const at = String(line).indexOf(MARK)
    if (at < 0 || at > 40) return false
    let data
    try { data = JSON.parse(String(line).slice(at + MARK.length)) } catch { return false }
    if (!data || typeof data !== 'object' || typeof data.kind !== 'string') return false
    if (AGENT_KINDS.has(data.kind)) record({ who: login, kind: data.kind, detail: typeof data.detail === 'string' ? data.detail : '', sessionId: data.sessionId, source: 'agent' })
    else if (isKind(data.kind)) log(`audit: the dsh of @${login} printed a line of the kind "${data.kind}", which only the gate records: not kept`)
    return true
  }
  /** Newest first. Filters: who (login), kind, q (text in the detail). */
  function list({ limit = 200, who = '', kind = '', q = '' } = {}) {
    const lines = []
    for (const name of [older, file]) { try { lines.push(...fs.readFileSync(name, 'utf8').split('\n')) } catch { /* absent */ } }
    const needle = String(q).toLowerCase(), out = []
    for (let i = lines.length - 1; i >= 0 && out.length < Math.min(1000, Math.max(1, Number(limit) || 200)); i--) {
      if (!lines[i]) continue
      let entry
      try { entry = JSON.parse(lines[i]) } catch { continue }
      if (who && entry.who !== who) continue
      if (kind && entry.kind !== kind) continue
      if (needle && !`${entry.detail} ${entry.who}`.toLowerCase().includes(needle)) continue
      out.push(entry)
    }
    return out
  }
  // `files`, oldest first, is what the CSV export reads (gate/audit-export.mjs).
  return { record, agentLine, list, files: [older, file] }
}

export const AUDIT_BODY = `<div style="max-width:980px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><a class="mut" href="/__harness/status" style="text-decoration:none">Status</a> · <a class="mut" href="/__harness/admin" style="text-decoration:none">People</a> · <a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Audit trail</h1>
<p class="mut" style="margin:0 0 20px;line-height:1.5">What people and agents did with real reach: sign-ins, admin changes, commands and files on remote machines, previews, capability profiles. Newest first.</p>
<form id="f" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
<select id="kind" style="height:38px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 10px;font:inherit"><option value="">Every kind</option><!--kinds--></select>
<select id="who" style="height:38px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 10px;font:inherit"><option value="">Everyone</option></select>
<input id="q" placeholder="Search the details" autocomplete="off" style="flex:1;min-width:160px;height:38px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 14px;font:inherit">
<button class="ghost" type="submit">Refresh</button></form>
<form id="x" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
<label class="small mut" for="from">From</label><input id="from" type="date" style="height:38px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 10px;font:inherit">
<label class="small mut" for="to">to</label><input id="to" type="date" style="height:38px;border-radius:10px;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 10px;font:inherit">
<button class="ghost" type="submit">Export CSV</button>
<span class="small mut">Downloads these days with the filters above. Days are counted in UTC, like the times in the file.</span></form>
<div id="msg" class="small mut" style="min-height:22px;margin-bottom:6px"></div>
<table style="width:100%;border-collapse:collapse"><tbody id="rows"><tr><td class="mut">Loading…</td></tr></tbody></table>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const KINDS=/*kindmap*/{};
let known=new Set();
function row(e){
  const when=new Date(e.at);
  return '<tr style="border-top:1px solid var(--line)"><td class="mut small" style="padding:9px 12px 9px 0;white-space:nowrap;vertical-align:top" title="'+esc(e.at)+'">'+esc(when.toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))+'</td>'
   +'<td style="padding:9px 12px 9px 0;white-space:nowrap;vertical-align:top">@'+esc(e.who)+'</td>'
   +'<td style="padding:9px 12px 9px 0;white-space:nowrap;vertical-align:top">'+esc(KINDS[e.kind]||(e.plugin?'Plugin: '+e.plugin:e.kind))+'</td>'
   +'<td style="padding:9px 0;vertical-align:top;overflow-wrap:anywhere">'+esc(e.detail)+(e.sessionId?' <span class="mut small">'+esc(e.sessionId.slice(0,16))+'</span>':'')+'</td></tr>';
}
async function load(){
  const p=new URLSearchParams({kind:$('#kind').value,who:$('#who').value,q:$('#q').value.trim()});
  try{
    const r=await fetch('/__harness/api/audit?'+p,{headers:{'x-harness':'1'}});const j=await r.json();if(!r.ok)throw new Error(j.error||'HTTP '+r.status);
    for(const e of j.entries)if(!known.has(e.who)){known.add(e.who);const o=document.createElement('option');o.value=e.who;o.textContent='@'+e.who;$('#who').append(o);}
    $('#rows').innerHTML=j.entries.length?j.entries.map(row).join(''):'<tr><td class="mut">Nothing recorded'+(p.get('kind')||p.get('who')||p.get('q')?' for this filter':' yet')+'.</td></tr>';
    $('#msg').textContent=j.entries.length?j.entries.length+(j.entries.length>=j.limit?' newest entries':' entries'):'';
  }catch(e){$('#msg').textContent=e.message;}
}
$('#f').addEventListener('submit',(e)=>{e.preventDefault();load();});
$('#kind').addEventListener('change',load);$('#who').addEventListener('change',load);
// The export is a plain download: the browser saves what the gate streams.
const utcDay=(ms)=>new Date(ms).toISOString().slice(0,10);
$('#to').value=utcDay(Date.now());$('#from').value=utcDay(Date.now()-30*86400000);
$('#x').addEventListener('submit',(e)=>{
  e.preventDefault();
  const from=$('#from').value,to=$('#to').value;
  if(from&&to&&from>to){$('#msg').textContent='The first day is after the last day.';return}
  location.href='/__harness/api/audit/export?'+new URLSearchParams({from,to,kind:$('#kind').value,who:$('#who').value,q:$('#q').value.trim()});
});
load();
</script>`
