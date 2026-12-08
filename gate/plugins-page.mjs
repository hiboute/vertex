// The Plugins page (/__harness/plugins, admins): the plugin catalog beside what this deployment runs,
// with Activate, Deactivate, Update and the restart that applies them, and for a plugin without a
// part in the gate the choice between linked and native (gate/plugin-store.mjs setNative). A plugin that
// declares its part in the gate shows what the declaration asks of the harness, with the buttons that
// approve it and withdraw the approval, and says when the choice is used (at once, or from the next restart).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** The admin page body; gate/pages.mjs wraps it in the gate's page shell. */
export const PLUGINS_BODY = `<div style="max-width:880px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><span class="small"><a class="mut" href="/__harness/status" style="text-decoration:none">Status</a> · <a class="mut" href="/__harness/switches" style="text-decoration:none">Feature switches</a> · <a class="mut" href="/__harness/audit" style="text-decoration:none">Audit trail</a> · <a class="mut" href="/" style="text-decoration:none">← Back to sessions</a></span></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Plugins</h1>
<p class="small" data-native-tab style="margin:0 0 14px;line-height:1.5">The same plugins are on your agent's own Plugins page, in its <a href="/#vertex-plugins">Vertex tab</a>.</p>
<p class="mut" style="margin:0 0 10px;line-height:1.5">What this harness adds to Vertex. Activate a plugin from the catalog, or deactivate it, for everyone on this harness. A change applies when the harness restarts: running answers finish first, then each agent starts again with its plugins.</p>
<p class="mut small" style="margin:0 0 20px;line-height:1.5">Active plugins update by themselves when the catalog has a new version, and the harness then restarts once nothing is running. An update that would change a plugin's approved part in the harness waits for an admin here.</p>
<p class="mut small" style="margin:0 0 20px;line-height:1.5">Deactivating a plugin keeps its data (pictures, voices, runs, settings): activating it again finds everything as it was. Each change is written to the audit trail with your name.</p>
<p class="mut small" style="margin:0 0 20px;line-height:1.5">A plugin's pages reach each agent in one of two ways. <b>Linked</b>: the harness links them into every agent, the same for everyone. <b>Native</b>: each agent installs them from this harness's own registry, as it installs any plugin, gets the active version at its next start, and a person who removes one in their own Plugins page keeps it removed. Switching applies at each person's next agent start, with no restart of the harness. A plugin with a part in the harness itself stays linked, unless that part is declared and approved: the plugin then says what it asks of the harness, an admin approves it here, and the harness carries it out itself with no code of the plugin, from the next restart.</p>
<div id="restart" hidden style="display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 16px;border:1px solid var(--line);border-radius:10px;margin:0 0 16px"><span class="small">Some changes wait for a restart of the harness.</span><button type="button" id="go">Restart now</button></div>
<p id="msg" class="small mut" role="status" style="min-height:18px;margin:0 0 8px"></p>
<p id="src" class="small mut" style="margin:0 0 8px"></p>
<div id="rows"><p class="mut">Loading…</p></div>
<h2 style="font-size:16px;font-weight:600;margin:32px 0 6px">Last changes</h2>
<div id="hist" class="small"><p class="mut">Loading…</p></div>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=${esc.toString()};
const say=(t,bad)=>{const m=$('#msg');m.textContent=t;m.className='small'+(bad?' danger':' mut')};
const when=(t)=>{const d=new Date(t||NaN);return isNaN(d.getTime())?'':d.toLocaleString(undefined,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})};
async function api(body){const r=await fetch('/__harness/api/plugins',{method:body?'POST':'GET',headers:{'content-type':'application/json','x-harness':'1'},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'HTTP '+r.status);return j}
function state(p){
  if(p.active&&!p.installed)return '<span style="color:var(--danger)">Active, not downloaded yet</span>';
  if(p.active)return 'Active · '+esc(p.active)+(p.running===p.active?'':' (after the restart)');
  if(p.running)return p.running==='image'?'Built into this image':'Running until the restart';
  return '<span class="mut">Not active</span>';
}
function delivery(p){
  if(!p.nativeEligible&&p.native!=='native')return '';
  if(p.nativeBy==='env')return '<div class="small mut" data-delivery="native" style="margin-top:4px">Native: each agent installs it from the harness registry (set by VERTEX_NATIVE_PLUGINS).</div>';
  return '<div class="small mut" data-delivery="'+esc(p.native)+'" style="margin-top:4px">'+(p.native==='native'?'Native: each agent installs it from the harness registry at its next start.':'Linked: the harness links it into every agent.')+'</div>';
}
function gatePart(p){
  const g=p.gate;if(!g||g.state==='code')return '';
  const calm=g.state==='active'||g.state==='offered'||g.state==='pending';
  return '<div class="small" data-gate="'+esc(g.state)+'" style="margin-top:8px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;line-height:1.5"><div'+(calm?' class="mut"':' style="color:var(--danger)"')+'>'+esc(g.why)+'</div>'+(g.asks.length?'<div class="mut" style="margin-top:6px">What the declaration asks of the harness'+(g.hash?' (block '+esc(g.hash.slice(0,12))+')':'')+':</div><ul class="mut" style="margin:4px 0 0;padding-left:18px">'+g.asks.map((a)=>'<li>'+esc(a)+'</li>').join('')+'</ul>':'')+(g.approvedBy&&g.state!=='pending'?'<div class="mut" style="margin-top:6px">Approved by @'+esc(g.approvedBy)+(g.approvedAt?', '+esc(when(g.approvedAt)):'')+'</div>':'')+'</div>';
}
function buttons(p){
  const b=[];
  if(p.gate&&p.gate.canApprove)b.push('<button type="button" data-act="approve-gate" data-id="'+esc(p.id)+'" data-name="'+esc(p.name)+'" data-hash="'+esc(p.gate.hash)+'" data-now="'+(p.gate.running==='code'?'0':'1')+'" data-asks="'+esc(p.gate.asks.join('\\n'))+'">Approve its part in the harness</button>');
  if(p.gate&&p.gate.canWithdraw)b.push('<button class="ghost" type="button" data-act="withdraw-gate" data-id="'+esc(p.id)+'" data-name="'+esc(p.name)+'" data-back="'+(p.gate.running==='declared'?'1':'0')+'">Withdraw the approval</button>');
  if(p.update)b.push('<button type="button" data-act="update" data-id="'+esc(p.id)+'">Update to '+esc(p.available)+'</button>');
  if(p.active)b.push('<button class="ghost danger" type="button" data-act="deactivate" data-id="'+esc(p.id)+'" data-name="'+esc(p.name)+'">Deactivate</button>');
  else if(p.available||p.kept)b.push('<button type="button" data-act="activate" data-id="'+esc(p.id)+'">Activate'+(p.available?'':' '+esc(p.kept)+' (kept here)')+'</button>');
  if(p.nativeEligible&&p.nativeBy!=='env')b.push('<button class="ghost" type="button" data-act="native" data-native="'+(p.native==='native'?'0':'1')+'" data-id="'+esc(p.id)+'" data-name="'+esc(p.name)+'" title="Applies at each person\u2019s next agent start">'+(p.native==='native'?'Link it again':'Make it native')+'</button>');
  return b.join('');
}
function show(out){
  $('#src').textContent=out.repo?('Catalog: '+out.repo+(out.release?', release '+out.release.tag+(out.release.publishedAt?' of '+when(out.release.publishedAt):''):'')):'No catalog is set up (VERTEX_PLUGINS_REPO).';
  const problems=[...(out.catalogError?['The catalog cannot be read: '+out.catalogError]:[]),...(out.problems||[])];
  if(problems.length)say(problems.join(' '),true);
  $('#restart').hidden=!out.restartNeeded;
  $('#rows').innerHTML=out.plugins.length?out.plugins.map((p)=>'<div data-plugin="'+esc(p.id)+'" style="display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-top:1px solid var(--line)"><div style="flex:1;min-width:0"><div style="font-weight:600">'+esc(p.name)+' <span class="small" data-state style="font-weight:500;margin-left:6px">'+state(p)+'</span></div>'+(p.description?'<div class="small" style="line-height:1.5;margin-top:4px">'+esc(p.description)+'</div>':'')+delivery(p)+gatePart(p)+(p.activeBy?'<div class="small mut" style="margin-top:4px">'+(p.activeBy==='auto'?'Updated by itself':'Activated by @'+esc(p.activeBy))+(p.activeAt?', '+esc(when(p.activeAt)):'')+'</div>':'')+'</div><div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;flex:none">'+buttons(p)+'</div></div>').join(''):'<p class="mut">The catalog has no plugin.</p>';
  $('#hist').innerHTML=(out.history||[]).length?out.history.map((c)=>'<div style="display:flex;gap:16px;padding:8px 0;border-top:1px solid var(--line)"><div style="width:130px;flex:none">'+esc(when(c.at))+'</div><div style="flex:1;min-width:0;overflow-wrap:anywhere">'+(c.action==='seed'?'First start: activated '+esc((c.ids||[]).join(', ')):c.action==='withdraw-gate'?'<b>'+esc(c.id)+'</b> approval of its part in the harness withdrawn'+(c.by?' by @'+esc(c.by):''):c.action==='approve-gate'?'<b>'+esc(c.id)+'</b> part in the harness approved'+(c.hash?' (block '+esc(c.hash)+')':'')+(c.by?' by @'+esc(c.by):''):c.action==='add-copy'||c.action==='remove-copy'?'<b>'+esc(c.id)+'</b> copy '+esc(c.key)+(c.action==='add-copy'?' added':' removed (its folder is kept)')+(c.by?' by @'+esc(c.by):''):c.action==='native'||c.action==='linked'?'<b>'+esc(c.id)+'</b> made '+esc(c.action)+(c.by?' by @'+esc(c.by):''):'<b>'+esc(c.id)+'</b> '+esc(c.action)+(c.version?' '+esc(c.version):'')+(c.by==='auto'?' by itself':c.by?' by @'+esc(c.by):''))+'</div></div>').join(''):'<p class="mut">No change yet.</p>';
}
async function load(){try{show(await api())}catch(e){say(e.message,true)}}
$('#rows').addEventListener('click',async(e)=>{
  const b=e.target.closest('button[data-act]');if(!b)return;
  if(b.dataset.act==='native'){
    const on=b.dataset.native==='1';
    if(!confirm(on?'Make '+b.dataset.name+' native? At their next agent start, each person\u2019s agent installs it from the harness registry in place of the link. A person can then remove it for themselves.':'Link '+b.dataset.name+' again? At their next agent start, each person\u2019s agent drops its installed copy and gets the link, also those who had removed it.'))return;
    b.disabled=true;say('Saving…');
    try{const out=await api({action:'native',id:b.dataset.id,native:on});show(out);const bad=(out.registryProblems||[]).join(' ');say(bad||('Done. It applies at each person\u2019s next agent start.'),Boolean(bad))}catch(err){say(err.message,true);b.disabled=false}
    return;
  }
  if(b.dataset.act==='approve-gate'||b.dataset.act==='withdraw-gate'){
    const approve=b.dataset.act==='approve-gate';
    if(!confirm(approve?'Approve the part of '+b.dataset.name+' in the harness, as declared? '+(b.dataset.now==='1'?'It is used at once.':'It is used from the next restart of the harness; until then the plugin\u2019s own code runs.')+'\\n\\n'+b.dataset.asks:'Withdraw the approval of '+b.dataset.name+'\u2019s declared part? '+(b.dataset.back==='1'?'Its part in the harness is off at once; if the plugin ships its own code, that runs again from the next restart.':'Its own code keeps running.')))return;
    b.disabled=true;say('Saving…');
    try{const out=await api({action:b.dataset.act,id:b.dataset.id,hash:b.dataset.hash});show(out);say(out.gateChange?out.gateChange.message:'Done.')}catch(err){say(err.message,true);b.disabled=false}
    return;
  }
  if(b.dataset.act==='deactivate'&&!confirm('Deactivate '+b.dataset.name+' for everyone at the next restart? Its data is kept.'))return;
  b.disabled=true;say(b.dataset.act==='deactivate'?'Deactivating…':'Downloading and checking the plugin…');
  try{show(await api({action:b.dataset.act,id:b.dataset.id}));say('Done. Restart the harness to apply it.')}catch(err){say(err.message,true);b.disabled=false}
});
$('#go').addEventListener('click',async()=>{
  if(!confirm('Restart the harness now? Running answers finish first; everyone reconnects by themselves.'))return;
  $('#go').disabled=true;
  try{await api({action:'restart'})}catch(err){say(err.message,true);$('#go').disabled=false;return}
  say('Restarting… this page reloads when the harness is back.');
  const back=async()=>{try{const r=await fetch('/__harness/api/plugins',{headers:{'x-harness':'1'}});if(r.ok){location.reload();return}}catch{}setTimeout(back,3000)};
  setTimeout(back,5000);
});
load();
</script>`
