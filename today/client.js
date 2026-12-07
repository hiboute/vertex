/* Today: the page of the day, the inbox, capture, context, rooms, bookmarks, reminders and the journal. */
window.__ModuleLoader__.load({id:'@local/today',factory:(require)=>{
  const React=require('react'),h=React.createElement;
  const {useState,useEffect,useRef,useCallback}=React;
  const CSS=`
.vwb{height:100%;overflow:auto;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font:14px/1.5 system-ui}.vwb main{max-width:1060px;margin:auto;padding:28px 24px 80px}.vwb h1{font-size:25px;margin:0}.vwb h2{font-size:17px;margin:0 0 12px}.vwb p{margin:6px 0 12px}.vwb .muted{color:var(--dsw-alias-label-secondary)}.vwb nav,.vwb .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.vwb nav{margin:20px 0}.vwb button,.vwb input,.vwb select,.vwb textarea{font:inherit;color:inherit;border:1px solid var(--dsw-alias-border-l2,#8886);border-radius:9px;background:var(--dsw-alias-bg-layer-1,transparent);padding:9px 12px}.vwb button{cursor:pointer;min-height:40px}.vwb button[aria-pressed=true],.vwb .primary{background:var(--dsw-alias-label-primary,#222);color:var(--dsw-alias-bg-base,#fff)}.vwb button:disabled{opacity:.55;cursor:default}.vwb input:not([type=checkbox]),.vwb select,.vwb textarea{box-sizing:border-box;max-width:100%;width:100%}.vwb textarea{min-height:140px;resize:vertical}.vwb label{display:block;margin:12px 0 4px}.vwb label span{display:block;margin-bottom:4px}.vwb .card{border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:14px;padding:17px;margin:12px 0;overflow-wrap:anywhere}.vwb .card header{display:flex;justify-content:space-between;gap:12px;align-items:baseline}.vwb .tag{font-size:12px;border-radius:12px;padding:3px 8px;background:var(--dsw-alias-bg-layer-2,#8882)}.vwb .error{color:var(--dsw-alias-state-error-primary,#c13030)}.vwb .notice{padding:12px;border:1px solid var(--dsw-alias-border-l2,#8885);border-radius:10px;margin:12px 0}.vwb .grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.vwb .grow{flex:1}.vwb .small{font-size:12px}.vwb pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto;background:var(--dsw-alias-bg-layer-1,#8881);padding:12px;border-radius:8px;font-size:12px}.vwb a{color:var(--dsw-alias-state-business-primary,#467ed8)}.vwb details{margin:10px 0}.vwb summary{cursor:pointer}.vwb .stats{display:flex;gap:14px;flex-wrap:wrap}.vwb .stats div{border:1px solid var(--dsw-alias-border-l3,#8883);padding:12px;border-radius:10px;min-width:120px}.vwb .stats strong{display:block;font-size:20px}.vwb .rooms-layout{display:grid;grid-template-columns:230px 1fr;gap:22px}.vwb .rooms-list button{display:block;text-align:left;width:100%;margin-bottom:8px}.vwb .files{list-style:none;padding:0}.vwb .files li{display:flex;align-items:center;gap:10px;margin:6px 0}.vwb .files span{overflow-wrap:anywhere;flex:1}.vwb .filter{max-width:380px}.vwb .check{display:flex;gap:8px;align-items:flex-start}.vwb .check input{margin-top:4px}.vwb .inline{width:auto!important}.vwb .vx-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:4px 0 30px}.vwb .vx-tile{border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:14px;padding:16px 18px;min-width:0}.vwb .vx-tile span{display:block;font-size:13px;color:var(--dsw-alias-label-secondary)}.vwb .vx-tile strong{display:block;font-size:20px;line-height:1.3;margin-top:6px;overflow-wrap:anywhere}.vwb .vx-tile strong.muted{font-size:16px;font-weight:500}.vwb .vx-tile small{display:block;margin-top:2px;color:var(--dsw-alias-label-secondary)}.vwb .vx-cols{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:34px}.vwb .vx-item{display:flex;align-items:center;gap:10px;border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:14px;padding:14px 16px;margin:0 0 12px}.vwb .vx-click{cursor:pointer}.vwb .vx-click:hover{background:var(--dsw-alias-bg-layer-1,#8881)}.vwb .vx-item-text{flex:1;min-width:0}.vwb .vx-item-text strong{display:block;overflow-wrap:anywhere}.vwb .vx-item-text span{display:block;font-size:13px;color:var(--dsw-alias-label-secondary)}.vwb .vx-pill{font-size:12px;line-height:20px;padding:0 9px;border-radius:10px;color:var(--dsw-alias-state-business-primary,#4d6bfe);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4d6bfe) 12%,transparent);white-space:nowrap}.vwb .vx-empty{border:1px dashed var(--dsw-alias-border-l2,#8885);border-radius:14px;padding:18px;color:var(--dsw-alias-label-secondary);margin:0 0 12px}.vwb .vx-changed{margin-top:26px}.vwb .vx-changed ul{margin:6px 0 0;padding-left:18px;color:var(--dsw-alias-label-secondary)}.vwb .vx-changed li{margin:3px 0}@media(max-width:900px){.vwb .vx-tiles{grid-template-columns:1fr 1fr}.vwb .vx-cols{grid-template-columns:1fr}}.vwb audio{max-width:100%}@media(max-width:650px){.vwb main{padding:18px 14px 80px}.vwb .grid,.vwb .rooms-layout{grid-template-columns:1fr}.vwb nav{gap:5px}.vwb nav button{flex:1;padding:8px}.vwb .card header{display:block}.vwb .rooms-list{display:flex;gap:8px;overflow:auto}.vwb .rooms-list button{min-width:150px}.vwb h1{font-size:22px}}`;
  async function call(path,init={}){const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...init});let value={};try{value=await response.json();}catch{}if(!response.ok)throw new Error(value.error||`HTTP ${response.status}`);return value;}
  const post=(path,body)=>call(path,{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify(body)});
  // Dictation through the harness's own speech model (the gate's voice door).
  // What a browser can record: webm with opus (Chrome, Firefox), mp4 (Safari).
  const recorderType=(Recorder)=>['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'].find((type)=>{try{return Recorder.isTypeSupported(type);}catch{return false;}})||'';
  // Dictated words go where the cursor was, with a space on each side that needs one.
  const insertAt=(current,said,range)=>{const text=String(current||'');if(!range)return (text?text.replace(/\s+$/,'')+' ':'')+said;const start=Math.min(range[0],text.length),end=Math.min(Math.max(range[1],start),text.length);const before=text.slice(0,start),after=text.slice(end);return before+(before&&!/\s$/.test(before)?' ':'')+said+(after&&!/^\s/.test(after)?' ':'')+after;};
  const micError=(error)=>error?.name==='NotAllowedError'||error?.name==='SecurityError'?'The microphone is not allowed for this page. Allow it in the site settings of your browser, then try again.':error?.name==='NotFoundError'?'No microphone was found.':error?.name==='NotReadableError'?'The microphone is in use by another application.':error?.message||'Dictation is unavailable here.';
  const clock=(seconds)=>`${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
  const MAX_DICTATION_MS=300000;
  async function transcribe(blob,seconds){const response=await fetch('/__harness/api/voice/transcribe',{method:'POST',credentials:'same-origin',headers:{'content-type':blob.type||'audio/webm','x-harness':'1','x-audio-seconds':String(Math.round(seconds))},body:blob});let value={};try{value=await response.json();}catch{}if(!response.ok)throw new Error(value.error||'The recording could not be transcribed.');return String(value.text||'').trim();}
  const safeLink=(value)=>{try{const url=new URL(value,location.origin);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}};
  const date=(value)=>value?new Date(value).toLocaleString():'';
  const label=(value)=>String(value||'').replaceAll('_',' ').replaceAll('-',' ');
  function sourceItems(source,data){
    if(source.id==='browser')return (data.items||[]).map((item)=>({id:item.id,kind:item.status||item.kind,title:item.title,message:item.description||'Open the browser work inbox to review this item.',steelSessionId:item.sessionId,revision:item.revision,panel:'steel-browser'}));
    if(source.id==='connectors')return (data.connectors||[]).filter((item)=>item.enabled!==false && ['error','connecting'].includes(item.status?.state)).map((item)=>({id:`connector:${item.id}`,kind:'connector',title:`${item.name}: ${item.status.state}`,message:item.status.error||'The connector is connecting. Open connector settings to inspect its current status.',action:'open-panel',panel:'settings'}));
    if(source.id==='automations')return (data.tasks||[]).flatMap((task)=>(task.runs||[]).filter((run)=>['failed','interrupted','uncertain','waiting','unverified','verified'].includes(run.status)).slice(0,3).map((run)=>({id:`automation:${task.id}:${run.id}`,kind:run.status,title:`${task.name}: ${label(run.status)}`,message:run.error|| (run.status==='verified'?'The configured checks passed. Review the receipt.':run.status==='unverified'?'This run ended without a verified outcome. Review the checks and evidence.':'Open the run to inspect the next action.'),sessionId:run.sessionId,updatedAt:run.finishedAt||run.startedAt,revision:run.id,panel:'automations'})));
    return (data.attention||[]).map((item)=>({...item,message:item.message||item.detail||'',panel:item.panel||source.panel}));
  }
  function normalizeSources(base,results){
    const items=[...(base.attention||[]).map((item)=>({...item,source:'workbench'}))];
    const availability=[];
    for(const {source,data,error} of results){if(error&&source.optional)continue;availability.push({id:source.id,available:!error,error});if(data)items.push(...sourceItems(source,data).map((item)=>({...item,id:`${source.id}:${item.id}`,source:source.id,canAcknowledge:false})));}
    for(const item of items)if(item.steelSessionId)item.sessionId=base.sessions?.find((session)=>session.steelId===item.steelSessionId)?.id;
    const seen=new Set();return {items:items.filter((item)=>{if(seen.has(item.id))return false;seen.add(item.id);return true;}).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))),availability};
  }
  function useWorkbench(){
    const [data,setData]=useState(null),[error,setError]=useState(''),[tick,setTick]=useState(0);
    useEffect(()=>{let active=true;const abort=new AbortController();let timer;
      async function load(){if(document.hidden){timer=setTimeout(load,10000);return;}try{const base=await call('/api/workbench/state',{signal:abort.signal});const results=await Promise.all((base.sources||[]).map(async(source)=>{try{return {source,data:await call(source.path,{signal:abort.signal})};}catch(error){return {source,error:error.message};}}));if(active){setData({...base,...normalizeSources(base,results),raw:Object.fromEntries(results.map((result)=>[result.source.id,result.data||null]))});setError('');}}catch(error){if(active&&error.name!=='AbortError')setError(error.message);}if(active)timer=setTimeout(load,15000);}
      load();return()=>{active=false;abort.abort();clearTimeout(timer);};
    },[tick]);return {data,error,reload:()=>setTick((n)=>n+1)};
  }
  function Attention({data,onOpen,onPanel,reload,onShare,onFix}){
    const [filter,setFilter]=useState(''),[error,setError]=useState('');
    const items=(data?.items||[]).filter((item)=>`${item.title} ${item.message} ${item.kind}`.toLowerCase().includes(filter.toLowerCase()));
    // A proposed memory is settled here: accepted as it is, or dropped.
    async function review(item,action){try{await post('/api/project-memory/act',{action,projectId:item.projectId,id:item.targetId,revision:item.revision});reload();}catch(error){setError(error.message);}}
    async function acknowledge(item){try{await post('/api/workbench/act',{action:'acknowledge',id:item.id,revision:item.revision});reload();}catch(error){setError(error.message);}}
    return h('section',null,h('div',{className:'row'},h('h2',null,'Needs your attention'),h('span',{className:'grow'}),h('input',{className:'filter',type:'search',placeholder:'Filter attention items',value:filter,onChange:(e)=>setFilter(e.target.value),'aria-label':'Filter attention items'})),h('p',{className:'muted'},'Review the evidence, then act in the session or tool that owns the decision.'),error&&h('p',{className:'error',role:'alert'},error),!items.length&&h('div',{className:'notice'},data?'No matching attention items.':'Loading work…'),items.map((item)=>h('article',{key:item.id,className:'card'},h('header',null,h('strong',null,item.title),h('span',{className:'tag'},label(item.kind))),h('p',null,item.message),h('div',{className:'small muted'},date(item.updatedAt)),h('div',{className:'row'},item.kind==='memory_review'&&item.targetId&&h('button',{className:'vx-primary',onClick:()=>review(item,'memory.accept')},'Accept'),item.kind==='memory_review'&&item.targetId&&h('button',{onClick:()=>review(item,'memory.remove')},'Reject'),item.fix&&onFix&&h('button',{className:'vx-primary',onClick:()=>onFix(item).catch((error)=>setError(error.message))},'Start a fix'),item.sessionId&&h('button',{onClick:()=>onOpen(item.sessionId)},'Open session'),item.panel&&h('button',{onClick:()=>onPanel(item.panel,item.sessionId)},'Open '+label(item.source)),item.href&&safeLink(item.href)&&h('a',{href:safeLink(item.href),target:'_blank',rel:'noreferrer'},'Evidence'),item.canAcknowledge&&h('button',{onClick:()=>acknowledge(item)},'Mark reviewed'),h('button',{onClick:()=>onShare({kind:'task',title:item.title,body:item.message,sources:item.href&&safeLink(item.href)?[{label:'Evidence',url:safeLink(item.href)}]:[]})},'Share selected summary')))),h('details',null,h('summary',null,'Source coverage'),h('p',{className:'small muted'},`${data?.coverage?.inspectedSessions||0} recent session histories inspected. ${data?.coverage?.pending||''}`),(data?.availability||[]).map((source)=>h('p',{key:source.id,className:'small'},label(source.id),': ',source.available?'available':`unavailable (${source.error})`))));
  }
  // Web push: this browser's own subscription, kept by the gate.
  const pushSupported=()=>typeof navigator!=='undefined'&&'serviceWorker' in navigator&&typeof PushManager!=='undefined'&&typeof Notification!=='undefined';
  const deviceLabel=(agent=navigator.userAgent)=>{const where=/iPhone/.test(agent)?'iPhone':/iPad/.test(agent)?'iPad':/Android/.test(agent)?'Android':/Mac OS X/.test(agent)?'Mac':/Windows/.test(agent)?'Windows':/Linux/.test(agent)?'Linux':'Device';const what=/Edg\//.test(agent)?'Edge':/Firefox\//.test(agent)?'Firefox':/Chrome\//.test(agent)?'Chrome':/Safari\//.test(agent)?'Safari':'';return what?`${where} · ${what}`:where;};
  const keyBytes=(text)=>{const raw=atob(text.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(raw,(c)=>c.charCodeAt(0));};
  async function pushRegistration(make){
    if(!pushSupported())return null;
    let reg=await navigator.serviceWorker.getRegistration('/__harness/');
    if(!reg&&make)reg=await navigator.serviceWorker.register('/__harness/sw.js');
    if(reg&&make&&!reg.active)await new Promise((resolve)=>{const worker=reg.installing||reg.waiting;if(!worker)return resolve();worker.addEventListener('statechange',()=>{if(worker.state==='activated')resolve();});setTimeout(resolve,8000);});
    return reg||null;
  }
  async function pushState(){const reg=await pushRegistration(false).catch(()=>null);if(!pushSupported())return 'unsupported';return reg&&await reg.pushManager.getSubscription().catch(()=>null)?'on':'off';}
  async function pushOn(){
    const reg=await pushRegistration(true);if(!reg)throw new Error('This browser has no push notifications.');
    const state=await call('/__harness/api/push',{headers:{'x-harness':'1'}});
    let sub=await reg.pushManager.getSubscription();
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes(state.publicKey)});
    await post('/__harness/api/push',{action:'subscribe',subscription:sub.toJSON(),label:deviceLabel(),timeZone:(()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone}catch{return undefined}})()});
  }
  async function pushOff(){
    const reg=await pushRegistration(false),sub=reg&&await reg.pushManager.getSubscription();if(!sub)return;
    await post('/__harness/api/push',{action:'unsubscribe',endpoint:sub.endpoint}).catch(()=>{});
    await sub.unsubscribe();
  }
  const ago=(value)=>{const at=new Date(value).getTime();if(!at)return '';const minutes=Math.max(0,Math.round((Date.now()-at)/60000));return minutes<1?'just now':minutes<60?`${minutes} min ago`:minutes<1440?`${Math.round(minutes/60)} h ago`:`${Math.round(minutes/1440)} d ago`;};
  // Notification settings: kept per person by the gate, which applies them
  // before it sends. The panel is not shown where the gate does not answer.
  function NotifySettings(){
    const [state,setState]=useState(null),[error,setError]=useState(''),[quiet,setQuiet]=useState(null),[saved,setSaved]=useState(''),[hookUrl,setHookUrl]=useState(''),[secret,setSecret]=useState(''),[hookNote,setHookNote]=useState('');
    // The time zone of quiet hours starts as the one of this browser.
    const zoneHere=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';}catch{return 'UTC';}};
    useEffect(()=>{let active=true;call('/__harness/api/push',{headers:{'x-harness':'1'}}).then((value)=>{if(!active)return;setState(value);if(value.quiet)setQuiet({...value.quiet,timeZone:value.quiet.timeZone||zoneHere()});}).catch(()=>{});return()=>{active=false;};},[]);
    if(!state?.kinds)return null;
    async function save(body){setError('');try{const next=await post('/__harness/api/push',body);setState((current)=>({...current,...next}));return next;}catch(failure){setError(failure.message);return null;}}
    const hook=state.webhook;
    async function addHook(event){event.preventDefault();setHookNote('');const next=await save({action:'webhook.set',url:hookUrl});if(next){setSecret(next.secret);setHookUrl('');}}
    async function testHook(){setHookNote('Sending…');const next=await save({action:'webhook.test'});setHookNote(!next?'':next.ok?`Sent: the webhook answered ${next.status}.`:`The test failed. ${next.error}`);}
    async function dropHook(){setHookNote('');if(await save({action:'webhook.remove'}))setSecret('');}
    return h('details',{className:'card','data-testid':'notify-settings',style:{margin:'0 0 14px'}},h('summary',null,'Notification settings'),
      h('p',{className:'muted small'},'Choose what you are told about. This applies to all your devices.'),
      state.kinds.map((kind)=>h('label',{key:kind.id,className:'check',style:{margin:'6px 0'}},h('input',{type:'checkbox',checked:state.events?.[kind.id]!==false,onChange:(event)=>save({action:'prefs',events:{[kind.id]:event.target.checked}})}),h('span',null,kind.label))),
      quiet&&h('form',{'data-testid':'quiet-hours',style:{marginTop:16},onSubmit:async(event)=>{event.preventDefault();setSaved('');if(await save({action:'prefs',quiet}))setSaved('Saved.');}},
        h('label',{className:'check'},h('input',{type:'checkbox',checked:quiet.enabled,onChange:(event)=>setQuiet({...quiet,enabled:event.target.checked})}),h('span',null,'Quiet hours: hold notifications on my devices during these hours')),
        h('div',{className:'row'},h('label',null,h('span',null,'From'),h('input',{type:'time',className:'inline',required:true,value:quiet.start,onChange:(event)=>setQuiet({...quiet,start:event.target.value})})),h('label',null,h('span',null,'To'),h('input',{type:'time',className:'inline',required:true,value:quiet.end,onChange:(event)=>setQuiet({...quiet,end:event.target.value})})),h('label',{className:'grow'},h('span',null,'Time zone'),h('input',{value:quiet.timeZone,required:true,maxLength:64,onChange:(event)=>setQuiet({...quiet,timeZone:event.target.value.trim()})}))),
        h('p',{className:'muted small'},'When quiet hours end you get one summary of what was held: how many, and the latest titles. The hours may cross midnight.',state.held>0?` Held right now: ${state.held}.`:''),
        h('div',{className:'row'},h('button',null,'Save quiet hours'),saved&&h('span',{className:'muted',role:'status'},saved))),
      state.webhook!==undefined&&h('div',{'data-testid':'webhook',style:{marginTop:20}},h('strong',null,'Webhook'),
        h('p',{className:'muted small'},'Each event can also be sent to one https address of yours, as a signed JSON POST with event, title, body, url and at. Your choices of events above apply. Quiet hours do not: a webhook is sent at once.'),
        !hook&&h('form',{className:'row',onSubmit:addHook},h('input',{type:'url',className:'grow',required:true,maxLength:500,placeholder:'https://example.com/my-hook',value:hookUrl,onChange:(event)=>setHookUrl(event.target.value),'aria-label':'Webhook address'}),h('button',null,'Save webhook')),
        hook&&h('div',{className:'vx-item'},h('div',{className:'vx-item-text'},h('strong',null,hook.address),h('span',null,hook.paused?`Paused after ${hook.failures} failures in a row. Nothing is sent until you resume it.`:hook.failures?`${hook.failures} of ${hook.maxFailures} failures in a row before it is paused.`:'Events are sent as they happen.',hook.lastAt?` Last try ${ago(hook.lastAt)}: ${hook.lastError||`answered ${hook.lastStatus}`}`:'')),h('span',{className:'vx-pill','data-testid':'webhook-state'},hook.paused?'Paused':'Active')),
        secret&&h('div',{className:'notice',role:'status'},h('p',null,'Copy this secret now. It is not shown again.'),h('pre',{'data-testid':'webhook-secret'},secret),h('p',{className:'small muted'},'Each request has the header X-Harness-Signature: t=<seconds>,v1=<hex>. The hex is the HMAC-SHA256, with this secret, of the seconds, a dot, and the body as received.')),
        hook&&h('div',{className:'row'},h('button',{type:'button',onClick:testHook},'Send test'),hook.paused&&h('button',{type:'button',onClick:()=>{setHookNote('');save({action:'webhook.resume'});}},'Resume'),h('button',{type:'button',onClick:dropHook},'Remove'),hookNote&&h('span',{className:'muted',role:'status'},hookNote))),
      error&&h('p',{className:'error',role:'alert'},error));
  }
  // The person's last seven days in one line, counted by the gate (gate/weekly.mjs).
  function WeekCard(){const [week,setWeek]=useState(null);useEffect(()=>{let active=true;call('/__harness/api/week',{headers:{'x-harness':'1'}}).then((value)=>{if(active)setWeek(value);}).catch(()=>{});return()=>{active=false;};},[]);
    return week?.words?h('div',{className:'vx-item','data-testid':'week'},h('div',{className:'vx-item-text'},h('strong',null,'Your last 7 days'),h('span',null,week.words)),h('a',{href:'/__harness/usage'},'Usage')):null;}
  // What the Today page shows, from the workbench state and its sources.
  function todayView(data,me){
    const items=data?.items||[];
    const running=(data?.sessions||[]).filter((session)=>session.running).map((session)=>({key:session.id,title:session.title||'Untitled chat',note:'Chat',sessionId:session.id}));
    for(const run of data?.raw?.missions?.runs||[])if(['running','waiting'].includes(run.status)){const steps=run.steps||[],done=steps.filter((step)=>['verified','done','completed'].includes(step.status)).length;running.push({key:'run:'+run.id,title:run.name||'Mission run',note:`Mission · step ${Math.min(done+1,steps.length||1)} of ${steps.length||1}`,panel:'missions',state:run.status});}
    const serving=data?.raw?.compute?.scheduler?.serving||[];
    const loading=serving.find((spark)=>spark.loading);
    const up=serving.filter((spark)=>spark.model&&!spark.loading);
    const model=loading?{value:`${loading.loading.label||loading.name} · loading${Number.isFinite(loading.loading.progress)?` ${Math.round(loading.loading.progress<=1?loading.loading.progress*100:loading.loading.progress)}%`:''}`}:up.length?{value:`${up.map((spark)=>spark.model).join(', ')} · ready`}:{value:'Not reported',muted:true};
    const latest=me?.changes?.[0];
    // The day as written, whatever follows it (a time); an entry may have no date (the gate leaves out a date that is not one).
    const day=/^\d{4}-\d{2}-\d{2}/.exec(String(latest?.date??''))?.[0],at=day?new Date(day+'T12:00:00'):null,dated=at&&Number.isFinite(at.getTime());
    return {items,running,model,latest,update:latest?{value:dated?at.toLocaleDateString(undefined,{day:'numeric',month:'short'}):'No date',note:`${latest.items?.length||0} ${latest.items?.length===1?'change':'changes'}`,...(dated?{}:{muted:true})}:{value:'Unknown',muted:true}};
  }
  function Today({data,onOpen,onPanel,reload,onInbox}){
    const [me,setMe]=useState(null),[error,setError]=useState(''),[notify,setNotify]=useState(typeof Notification==='undefined'?'unsupported':Notification.permission),[push,setPush]=useState('unknown'),[pushNote,setPushNote]=useState('');
    useEffect(()=>{let active=true;pushState().then((value)=>{if(active)setPush(value);});return()=>{active=false;};},[]);
    async function turnOn(){setError('');try{const permission=await Notification.requestPermission();setNotify(permission);if(permission==='granted'&&pushSupported()){setPush('busy');await pushOn();setPush('on');}}catch(error){setPush(await pushState());setError(error.message||'Notifications could not be turned on.');}}
    async function turnOff(){try{await pushOff();}catch(error){setError(error.message);}setPush(await pushState());setPushNote('');}
    async function tryPush(){setPushNote('Sending…');try{await post('/__harness/api/push',{action:'test'});setPushNote('Sent: it should appear in a few seconds.');}catch(error){setPushNote(error.message);}}
    useEffect(()=>{let active=true;call('/__harness/api/me',{headers:{'x-harness':'1'}}).then((value)=>{if(active)setMe(value);}).catch(()=>{});return()=>{active=false;};},[]);
    const view=todayView(data,me);
    // A proposed memory is settled here: accepted as it is, or dropped.
    async function review(item,action){try{await post('/api/project-memory/act',{action,projectId:item.projectId,id:item.targetId,revision:item.revision});reload();}catch(error){setError(error.message);}}
    async function acknowledge(item){try{await post('/api/workbench/act',{action:'acknowledge',id:item.id,revision:item.revision});reload();window.__vxCountsRefresh?.();}catch(error){setError(error.message);}}
    const tile=(name,value,note,muted)=>h('div',{className:'vx-tile'},h('span',null,name),h('strong',{className:muted?'muted':''},value),note&&h('small',null,note));
    return h('section',{'data-testid':'today'},
      h('div',{className:'vx-tiles'},tile('Needs you',data?String(view.items.length):'…'),tile('Running',data?String(view.running.length):'…'),tile('Model',view.model.value,null,view.model.muted),tile('Last update',view.update.value,view.update.note,view.update.muted)),
      error&&h('p',{className:'error',role:'alert'},error),
      (notify==='default'||(notify==='granted'&&push==='off'))&&h('div',{className:'vx-item','data-testid':'notify-offer'},h('div',{className:'vx-item-text'},h('strong',null,'Get told when a chat needs you'),h('span',null,pushSupported()?'A notification for an approval, a question, a finished answer or a mission that ended, also when this tab is closed. On an iPhone, add the harness to the home screen first.':'A desktop notification for each approval or question, while this tab is in the background.')),h('button',{onClick:turnOn},'Turn on notifications')),
      notify==='granted'&&(push==='on'||push==='busy')&&h('div',{className:'row muted','data-testid':'push-on',style:{margin:'0 0 14px'}},push==='busy'?'Turning notifications on…':'Notifications are on for this device, also when the tab is closed. ',push==='on'&&h('button',{onClick:tryPush},'Send a test'),push==='on'&&h('button',{onClick:turnOff},'Turn off'),pushNote&&h('span',null,' '+pushNote)),
      h(NotifySettings),
      h(WeekCard),
      h(Reminders,{onOpen}),
      h(ChatMarks,{data,onOpen}),
      h(Bookmarks,{onOpen}),
      h('div',{className:'vx-cols'},
        h('div',null,h('h2',null,'Needs you'),
          !view.items.length&&h('div',{className:'vx-empty'},data?'Nothing is waiting for you.':'Loading…'),
          view.items.slice(0,6).map((item)=>h('div',{key:item.id,className:'vx-item'},h('div',{className:'vx-item-text'},h('strong',null,item.title),h('span',null,[label(item.source==='workbench'?item.kind:item.source),ago(item.updatedAt)].filter(Boolean).join(' · '))),
            item.sessionId?h('button',{className:'vx-primary',onClick:()=>onOpen(item.sessionId)},'Open'):item.panel?h('button',{onClick:()=>onPanel(item.panel,item.sessionId)},'Review'):null,
            item.canAcknowledge&&h('button',{onClick:()=>acknowledge(item)},'Dismiss'))),
          view.items.length>6&&h('button',{onClick:onInbox},`All ${view.items.length} items`)),
        h('div',null,h('h2',null,'Running now'),
          !view.running.length&&h('div',{className:'vx-empty'},data?'Nothing is running.':'Loading…'),
          view.running.slice(0,6).map((row)=>h('div',{key:row.key,className:'vx-item vx-click',role:'button',tabIndex:0,onClick:()=>row.sessionId?onOpen(row.sessionId):onPanel(row.panel),onKeyDown:(event)=>{if(event.key==='Enter')row.sessionId?onOpen(row.sessionId):onPanel(row.panel);}},h('div',{className:'vx-item-text'},h('strong',null,row.title),h('span',null,row.note)),h('span',{className:'vx-pill'},row.state==='waiting'?'Waiting':'Running'))),
          view.latest&&h('div',{className:'vx-changed'},h('h2',null,'What changed'),h('strong',null,view.latest.title),h('ul',null,(view.latest.items||[]).map((line,i)=>h('li',{key:i},line)))))));
  }
  async function encode(file){const bytes=new Uint8Array(await file.arrayBuffer());let value='';for(let i=0;i<bytes.length;i+=32768)value+=String.fromCharCode(...bytes.subarray(i,i+32768));return {name:file.name,data:btoa(value)};}
  function Capture({data,onOpen,reload}){
    const [title,setTitle]=useState(''),[text,setText]=useState(''),[url,setUrl]=useState(''),[workspaceId,setWorkspace]=useState(''),[files,setFiles]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[recording,setRecording]=useState(false),[notice,setNotice]=useState(''),[dictating,setDictating]=useState(false),[stt,setStt]=useState(false),[spoken,setSpoken]=useState(null);
    const requestId=useRef(crypto.randomUUID()),recorder=useRef(null),stream=useRef(null),timer=useRef(null),fileInput=useRef(null),speech=useRef(null),voice=useRef(null),textArea=useRef(null);
    // The harness's own speech model, when it is live: Dictate records here and
    // the gate answers with the text. Otherwise the browser's recognition, as before.
    useEffect(()=>{let active=true;call('/__harness/api/voice',{headers:{'x-harness':'1'}}).then((value)=>{if(active)setStt(value.stt===true);}).catch(()=>{});return()=>{active=false;voice.current?.cancel();};},[]);
    async function listen(){
      if(spoken?.phase==='recording'){voice.current?.finish();return;}
      if(spoken)return;
      try{
        if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('This browser cannot record here.');
        const area=textArea.current,range=area?[area.selectionStart,area.selectionEnd]:null;
        const media=await navigator.mediaDevices.getUserMedia({audio:true});
        const type=recorderType(window.MediaRecorder),taking=new MediaRecorder(media,type?{mimeType:type}:undefined);
        const chunks=[],started=Date.now();let cancelled=false;
        const tick=setInterval(()=>setSpoken({phase:'recording',seconds:(Date.now()-started)/1000}),500);
        const limit=setTimeout(()=>{if(taking.state==='recording')taking.stop();},MAX_DICTATION_MS);
        const cancel=()=>{cancelled=true;if(taking.state==='recording')taking.stop();};
        const onKey=(event)=>{if(event.key==='Escape'){event.preventDefault();cancel();}};
        taking.ondataavailable=(event)=>{if(event.data.size)chunks.push(event.data);};
        taking.onstop=async()=>{
          clearInterval(tick);clearTimeout(limit);media.getTracks().forEach((track)=>track.stop());window.removeEventListener('keydown',onKey,true);voice.current=null;
          if(cancelled){setSpoken(null);return;}
          setSpoken({phase:'transcribing',seconds:0});
          try{const said=await transcribe(new Blob(chunks,{type:taking.mimeType||type||'audio/webm'}),(Date.now()-started)/1000);if(said){requestId.current=crypto.randomUUID();setText((current)=>insertAt(current,said,range));}else setNotice('No speech was heard.');}
          catch(error){setError(error.message);}finally{setSpoken(null);}
        };
        voice.current={finish:()=>{if(taking.state==='recording')taking.stop();},cancel};
        window.addEventListener('keydown',onKey,true);
        taking.start(1000);setSpoken({phase:'recording',seconds:0});setError('');setNotice('');
      }catch(error){setSpoken(null);setError(micError(error));}
    }
    // Dictation where the browser has speech recognition (Safari, Chrome): the
    // words go into Instructions as text, so no transcription tool is needed.
    const Recognition=typeof window!=='undefined'?(window.SpeechRecognition||window.webkitSpeechRecognition):null;
    function dictate(){
      if(dictating){speech.current?.stop();return;}
      try{const listen=new Recognition();speech.current=listen;listen.lang=navigator.language||'en-US';listen.continuous=true;listen.interimResults=false;
        listen.onresult=(event)=>{let said='';for(let i=event.resultIndex;i<event.results.length;i++)if(event.results[i].isFinal)said+=event.results[i][0].transcript;said=said.trim();if(said){requestId.current=crypto.randomUUID();setText((current)=>(current?current.replace(/\s+$/,'')+' ':'')+said);}};
        listen.onerror=(event)=>{setError(event.error==='not-allowed'?'The microphone is not allowed for this page.':'Dictation stopped: '+(event.error||'unknown error')+'.');};
        listen.onend=()=>setDictating(false);listen.start();setDictating(true);setError('');}catch(error){setDictating(false);setError('Dictation is unavailable here. Record voice instead.');}
    }
    useEffect(()=>()=>{clearTimeout(timer.current);if(recorder.current?.state==='recording')recorder.current.stop();stream.current?.getTracks().forEach((track)=>track.stop());try{speech.current?.abort();}catch{}},[]);
    function changed(setter,value){requestId.current=crypto.randomUUID();setter(value);}
    function addFiles(added){const merged=[...files,...added];if(merged.length>4||merged.some((file)=>file.size>8*1024*1024)||merged.reduce((n,file)=>n+file.size,0)>12*1024*1024){setError('Attach up to four files, 8 MiB each and 12 MiB total.');return;}changed(setFiles,merged);setError('');}
    async function record(){
      if(recording){recorder.current?.stop();return;}
      try{if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('Voice recording is unavailable here. Attach an audio file instead.');const media=await navigator.mediaDevices.getUserMedia({audio:true});stream.current=media;const recording=new MediaRecorder(media);recorder.current=recording;const chunks=[];let bytes=0;recording.ondataavailable=(event)=>{if(event.data.size){chunks.push(event.data);bytes+=event.data.size;if(bytes>7*1024*1024&&recording.state==='recording')recording.stop();}};recording.onstop=()=>{clearTimeout(timer.current);media.getTracks().forEach((track)=>track.stop());setRecording(false);const type=recording.mimeType||'audio/webm';addFiles([new File(chunks,`voice-${Date.now()}.${type.includes('mp4')?'m4a':'webm'}`,{type})]);};recording.start(500);setRecording(true);timer.current=setTimeout(()=>{if(recording.state==='recording')recording.stop();},180000);}catch(error){setError(error.message);}
    }
    async function submit(event){event.preventDefault();setBusy(true);setError('');setNotice('');try{const result=await post('/api/workbench/capture',{requestId:requestId.current,title:title||'Captured task',text,url,workspaceId,files:await Promise.all(files.map(encode))});setNotice('Task queued. The session contains your capture.');setFiles([]);setTitle('');setText('');setUrl('');requestId.current=crypto.randomUUID();reload();onOpen(result.capture.sessionId);}catch(error){setError(error.message);}finally{setBusy(false);}}
    return h('section',null,h('h2',null,'Capture a task'),h('p',{className:'muted'},'Send a note, link, photo, document, or voice file into a project session.'),h('form',{onSubmit:submit},h('div',{className:'grid'},h('label',null,h('span',null,'Task title'),h('input',{value:title,maxLength:160,onChange:(e)=>changed(setTitle,e.target.value),placeholder:'What needs doing?'})),h('label',null,h('span',null,'Project workspace'),h('select',{value:workspaceId,onChange:(e)=>changed(setWorkspace,e.target.value)},h('option',{value:''},'Default workspace'),(data?.options?.workspaces||[]).map((workspace)=>h('option',{key:workspace.id,value:workspace.id},workspace.title))))),h('label',null,h('span',null,'Instructions'),h('textarea',{ref:textArea,value:text,maxLength:20000,onChange:(e)=>changed(setText,e.target.value),placeholder:'Describe the outcome you want.'})),h('label',null,h('span',null,'Source URL'),h('input',{type:'url',value:url,onChange:(e)=>changed(setUrl,e.target.value),placeholder:'https://…'})),h('div',{className:'row'},h('input',{ref:fileInput,type:'file',multiple:true,'aria-label':'Attach files',onChange:(e)=>{addFiles([...e.target.files]);e.target.value='';},className:'inline'}),(stt||Recognition)&&h('button',{type:'button',onClick:stt?listen:dictate,disabled:busy||recording||spoken?.phase==='transcribing','aria-pressed':stt?spoken?.phase==='recording':dictating},(stt?spoken?.phase==='recording':dictating)?'Stop dictation':spoken?'Transcribing…':'Dictate'),spoken?.phase==='recording'&&h('button',{type:'button',onClick:()=>voice.current?.cancel()},'Cancel'),h('button',{type:'button',onClick:record,disabled:busy||dictating||Boolean(spoken)},recording?'Stop recording':'Record voice')),dictating&&h('p',{role:'status'},'Listening… What you say is added to Instructions.'),spoken?.phase==='recording'&&h('p',{role:'status','data-testid':'dictation-status'},`Recording ${clock(spoken.seconds)}. Press Stop dictation to write it into Instructions, or Escape to cancel. Stops after five minutes.`),spoken?.phase==='transcribing'&&h('p',{role:'status'},'Writing what you said…'),recording&&h('p',{role:'status'},'Recording… Stops after three minutes.'),h('ul',{className:'files'},files.map((file,index)=>h('li',{key:index},h('span',null,file.name,` (${Math.ceil(file.size/1024)} KiB)`),h('button',{type:'button',onClick:()=>changed(setFiles,files.filter((_,i)=>i!==index)),'aria-label':`Remove ${file.name}`},'Remove')))),h('p',{className:'small muted'},(stt||Recognition)?'Four files maximum. Dictate writes what you say into Instructions. Record voice attaches the audio; its transcription depends on the session’s available tools.':'Four files maximum. Voice is attached as audio; transcription depends on the session’s available tools.'),error&&h('p',{className:'error',role:'alert'},error),notice&&h('p',{role:'status'},notice),h('button',{className:'primary',disabled:busy||recording||Boolean(spoken),type:'submit'},busy?'Sending…':'Create session')),h('h2',{style:{marginTop:30}},'Recent captures'),(data?.captures||[]).slice(0,10).map((capture)=>h('div',{key:capture.id,className:'card'},h('strong',null,capture.title),h('p',{className:'small muted'},label(capture.status),' · ',date(capture.createdAt)),capture.error&&h('p',{className:'error'},capture.error),h('button',{onClick:()=>onOpen(capture.sessionId)},'Open session'))));
  }
  function Context({data}){
    const [id,setId]=useState(''),[snapshot,setSnapshot]=useState(null),[error,setError]=useState(''),[query,setQuery]=useState('');
    useEffect(()=>{if(!id){setSnapshot(null);return;}const abort=new AbortController();setSnapshot(null);setError('');Promise.allSettled([call('/api/workbench/context?sessionId='+encodeURIComponent(id),{signal:abort.signal}),call('/api/project-memory/context?sessionId='+encodeURIComponent(id),{signal:abort.signal})]).then(([main,memory])=>{if(abort.signal.aborted)return;if(main.status==='rejected')throw main.reason;setSnapshot({...main.value,memory:memory.status==='fulfilled'?memory.value.context:null});}).catch((error)=>{if(error.name!=='AbortError')setError(error.message);});return()=>abort.abort();},[id]);
    return h('section',null,h('h2',null,'Inspect session context'),h('p',{className:'muted'},'Inspect the last recorded tool catalog and the current assembled message projection. Unavailable measurements stay unknown.'),h('label',null,h('span',null,'Session'),h('select',{'aria-label':'Session',value:id,onChange:(e)=>setId(e.target.value)},h('option',{value:''},'Choose a session'),(data?.sessions||[]).map((session)=>h('option',{key:session.id,value:session.id},session.title)))),error&&h('p',{className:'error',role:'alert'},error),snapshot&&h(React.Fragment,null,h('p',{className:'small muted'},label(snapshot.basis),' · ',date(snapshot.observedAt)),h('div',{className:'stats'},h('div',null,h('strong',null,snapshot.toolsKnown?snapshot.tools.length:'Unknown'),'Recorded tools'),h('div',null,h('strong',null,snapshot.totalCharacters?.toLocaleString()??'Unknown'),'Message characters'),h('div',null,h('strong',null,snapshot.contextWindow?.toLocaleString()??'Unknown'),'Model context window')),h('p',null,'Model: ',snapshot.model?`${snapshot.model.provider||'?'} / ${snapshot.model.model||'?'}`:'unknown'),h('details',null,h('summary',null,'Reported usage from the latest completed answer'),h('pre',null,JSON.stringify(snapshot.lastReportedUsage??{status:'not reported'},null,2))),snapshot.memory&&h('details',null,h('summary',null,'Retrieved project memory'),h('p',{className:'small muted'},'Last retrieval: ',date(snapshot.memory.retrievedAt),' · ',snapshot.memory.characters,' characters'),(snapshot.memory.sources||[]).map((source)=>h('p',{key:source.id},source.title,' · verified ',date(source.verifiedAt)))),h('h2',{style:{marginTop:24}},'Recorded tools'),h('input',{type:'search',placeholder:'Filter tool names',value:query,onChange:(e)=>setQuery(e.target.value),'aria-label':'Filter tool names'}),snapshot.tools.filter((tool)=>tool.name.toLowerCase().includes(query.toLowerCase())).map((tool)=>h('details',{key:tool.name},h('summary',null,tool.name,` · ${tool.schemaCharacters.toLocaleString()} schema characters`),h('p',{className:'small'},tool.description))),h('h2',{style:{marginTop:24}},'Assembled message components'),snapshot.components.map((component)=>h('details',{key:component.index},h('summary',null,`${component.index+1}. ${component.role} · ${component.source} · ${component.characters.toLocaleString()} characters · ${component.attachments} non-text blocks`),component.preview?h('pre',null,component.preview):h('p',{className:'small muted'},'Open the conversation to read this message.'))),h('div',{className:'notice'},snapshot.unknowns.map((unknown,index)=>h('p',{key:index,className:'small'},unknown)))));
  }
  // A workflow shared in a room: what it is, and one button to keep a copy.
  function SharedWorkflow({item,onError}){
    const [added,setAdded]=useState(false);let shared=null;try{shared=JSON.parse(item.body);}catch{}
    if(!shared||!Array.isArray(shared.steps))return h('p',{className:'muted'},'This shared workflow cannot be read.');
    const add=async()=>{try{await post('/api/missions/act',{action:'workflow.import',package:shared,from:item.authorLogin});setAdded(true);}catch(error){onError(error.message);}};
    return h('div',null,h('p',null,`Workflow, version ${shared.version||1}: ${shared.steps.length} ${shared.steps.length===1?'step':'steps'}${shared.inputs?.length?`, inputs ${shared.inputs.map((field)=>field.label||field.name).join(', ')}`:''}.`),h('details',null,h('summary',null,'Steps'),shared.steps.map((step,index)=>h('div',{key:index},h('strong',null,String(step.title||`Step ${index+1}`)),h('pre',null,String(step.prompt||''))))),added?h('p',{role:'status'},'Added. It is in Missions, Workflows.'):h('button',{className:'vx-primary',onClick:add},'Add to my workflows'));
  }
  function Rooms({draft,onDraftConsumed}){
    const [data,setData]=useState(null),[id,setId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[newTitle,setNewTitle]=useState(''),[login,setLogin]=useState(''),[kind,setKind]=useState(draft?.kind||'note'),[title,setTitle]=useState(draft?.title||''),[body,setBody]=useState(draft?.body||''),[sources,setSources]=useState(draft?.sources||[]),[confirmed,setConfirmed]=useState(false);
    const load=useCallback(async()=>{try{setData(await call('/api/rooms/state'));setError('');}catch(error){setError(error.message);}},[]);
    useEffect(()=>{load();},[load]);
    useEffect(()=>{if(draft){setKind(draft.kind||'note');setTitle(draft.title||'');setBody(draft.body||'');setSources(draft.sources||[]);setConfirmed(false);onDraftConsumed();}},[draft]);
    const room=data?.rooms?.find((room)=>room.id===id)||data?.rooms?.[0];
    useEffect(()=>setConfirmed(false),[room?.id,room?.revision]);
    async function act(input){setBusy(true);setError('');try{const result=await post('/api/rooms/act',{id:room?.id,revision:room?.revision,...input});await load();if(result.room)setId(result.room.id);return result;}catch(error){setError(error.message);return null;}finally{setBusy(false);}}
    async function create(event){event.preventDefault();if(await act({action:'create',title:newTitle}))setNewTitle('');}
    async function share(event){event.preventDefault();if(await act({action:'share',kind,title,body,sources,confirmShare:confirmed})){setTitle('');setBody('');setSources([]);setConfirmed(false);}}
    return h('section',null,h('div',{className:'row'},h('h2',null,'Shared project rooms'),h('span',{className:'grow'}),h('button',{onClick:load,disabled:busy},'Refresh rooms')),h('p',{className:'muted'},'Share a reviewed snapshot with selected people. Session history, files, credentials, and future edits remain private unless you explicitly share content.'),error&&h('p',{className:'error',role:'alert'},error),h('form',{onSubmit:create,className:'row'},h('input',{value:newTitle,onChange:(e)=>setNewTitle(e.target.value),placeholder:'New room title',required:true,maxLength:160,className:'grow','aria-label':'New room title'}),h('button',{disabled:busy},'Create room')),data&&h('div',{className:'rooms-layout',style:{marginTop:20}},h('aside',{className:'rooms-list'},data.rooms.map((item)=>h('button',{key:item.id,'aria-pressed':room?.id===item.id,onClick:()=>setId(item.id)},item.title))),room?h('div',null,h('header',{className:'row'},h('h2',null,room.title),h('span',{className:'tag'},room.isOwner?'Owner':'Member')),h('p',{className:'small muted'},'Owner: ',room.ownerLogin,' · Revision ',room.revision),h('details',null,h('summary',null,`People (${room.members.length+1})`),h('p',null,room.ownerLogin,' (owner)'),room.members.map((member)=>h('div',{key:member.id,className:'row'},h('span',{className:'grow'},member.login),room.isOwner&&h('button',{disabled:busy,onClick:()=>act({action:'member.remove',memberId:member.id})},'Remove'))),room.isOwner&&h('form',{onSubmit:async(event)=>{event.preventDefault();if(await act({action:'member.add',login}))setLogin('');},className:'row'},h('select',{value:login,onChange:(e)=>setLogin(e.target.value),required:true,'aria-label':'Add room member'},h('option',{value:''},'Choose a person'),data.people.filter((person)=>person.id!==room.ownerId&&!room.members.some((member)=>member.id===person.id)).map((person)=>h('option',{key:person.id,value:person.login},person.login))),h('button',{disabled:busy||!login},'Add member'))),h('form',{onSubmit:share,className:'card'},h('h2',null,'Share selected content'),h('label',null,h('span',null,'Kind'),h('select',{value:kind,onChange:(e)=>{setKind(e.target.value);setConfirmed(false);}},['task','artifact','decision','note'].map((value)=>h('option',{key:value,value},label(value))))),h('label',null,h('span',null,'Title'),h('input',{value:title,onChange:(e)=>{setTitle(e.target.value);setConfirmed(false);},required:true,maxLength:200})),h('label',null,h('span',null,'Reviewed content'),h('textarea',{value:body,onChange:(e)=>{setBody(e.target.value);setConfirmed(false);},required:true,maxLength:30000,placeholder:'Paste only the content you want this room to receive.'})),sources.length>0&&h('div',null,sources.map((source,index)=>h('p',{key:index,className:'small'},source.label,': ',source.url))),h('label',{className:'check'},h('input',{type:'checkbox',checked:confirmed,onChange:(e)=>setConfirmed(e.target.checked)}),h('span',null,`I reviewed this content and want to share it with ${room.ownerLogin} and ${room.members.length} room member(s).`)),h('button',{className:'primary',disabled:busy||!confirmed},'Share snapshot')),room.items.map((item)=>h('article',{key:item.id,className:'card'},h('header',null,h('strong',null,item.title),h('span',{className:'tag'},item.kind)),h('p',{className:'small muted'},item.authorLogin,' · ',date(item.createdAt)),item.kind==='workflow'?h(SharedWorkflow,{item,onError:setError}):h('pre',null,item.body),item.sources.map((source,index)=>safeLink(source.url)&&h('p',{key:index},h('a',{href:safeLink(source.url),target:'_blank',rel:'noreferrer'},source.label))),(room.isOwner||item.authorId===data.actorId)&&h('button',{disabled:busy,onClick:()=>act({action:'unshare',itemId:item.id})},'Unshare')))):h('p',{className:'notice'},'Create a room to share selected work.')));
  }
  // Read-only links for someone outside the harness (gate/shares.mjs): a
  // reviewed copy of a chat or a text, on a plain page, until it expires.
  function Links({draft,onDraftConsumed}){
    const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[kind,setKind]=useState('note'),[title,setTitle]=useState(''),[body,setBody]=useState(''),[days,setDays]=useState(7),[confirmed,setConfirmed]=useState(false),[made,setMade]=useState(null),[copied,setCopied]=useState(false);
    const load=useCallback(async()=>{try{setData(await call('/api/shares/state'));setError('');}catch(error){setError(error.message);}},[]);
    useEffect(()=>{load();},[load]);
    useEffect(()=>{if(draft){setKind(draft.kind||'note');setTitle(draft.title||'');setBody(draft.body||'');setConfirmed(false);setMade(null);onDraftConsumed();}},[draft]);
    async function create(event){event.preventDefault();setBusy(true);setError('');setCopied(false);try{const result=await post('/api/shares/act',{action:'create',kind,title,body,days:Number(days),confirmShare:confirmed});setMade({...result.share,url:result.url.startsWith('/')?location.origin+result.url:result.url});setTitle('');setBody('');setKind('note');setConfirmed(false);await load();}catch(error){setError(error.message);}finally{setBusy(false);}}
    async function revoke(share){if(!window.confirm('Withdraw this link? It stops working at once.'))return;setBusy(true);try{await post('/api/shares/act',{action:'revoke',id:share.id});if(made?.id===share.id)setMade(null);await load();}catch(error){setError(error.message);}finally{setBusy(false);}}
    const copy=async()=>{try{await navigator.clipboard.writeText(made.url);setCopied(true);}catch{setError('Copy the link from the field.');}};
    const until=(iso)=>new Date(iso).toLocaleDateString(undefined,{day:'numeric',month:'short'});
    return h('section',{'data-testid':'share-links',style:{marginBottom:28}},h('h2',null,'Links for people outside'),h('p',{className:'muted'},'A link shows a copy of one chat or one text, read only, to anyone who has it, without a sign-in. It stops working when it expires or when you withdraw it. Later messages are never added to it.'),error&&h('p',{className:'error',role:'alert'},error),
      made&&h('div',{className:'card',role:'status'},h('strong',null,'The link is ready. It is shown only now: copy it.'),h('div',{className:'row',style:{marginTop:8}},h('input',{readOnly:true,value:made.url,className:'grow','aria-label':'Link',onFocus:(e)=>e.target.select()}),h('button',{className:'vx-primary',onClick:copy},copied?'Copied':'Copy link')),h('p',{className:'small muted'},`Works until ${until(made.expiresAt)}.`)),
      h('form',{onSubmit:create,className:'card'},h('div',{className:'row'},h('select',{value:kind,onChange:(e)=>setKind(e.target.value),'aria-label':'What the link shows',style:{width:'auto',flex:'none'}},h('option',{value:'note'},'Note'),h('option',{value:'artifact'},'Artifact'),h('option',{value:'session'},'Chat')),h('input',{value:title,onChange:(e)=>setTitle(e.target.value),placeholder:'Title',required:true,maxLength:200,className:'grow',style:{width:'auto',minWidth:160},'aria-label':'Link title'}),h('select',{value:days,onChange:(e)=>setDays(e.target.value),'aria-label':'How long the link works',style:{width:'auto',flex:'none'}},[1,7,30].map((n)=>h('option',{key:n,value:n},n===1?'1 day':`${n} days`)))),h('textarea',{value:body,onChange:(e)=>{setBody(e.target.value);setConfirmed(false);},placeholder:'The text to share. To share a chat, open it and choose "Share this chat with a link" in the command palette (Cmd+K).',required:true,maxLength:120000,rows:body?12:4,style:{width:'100%',marginTop:8},'aria-label':'Text to share'}),h('label',{className:'row',style:{marginTop:8}},h('input',{type:'checkbox',checked:confirmed,onChange:(e)=>setConfirmed(e.target.checked)}),h('span',null,'I read this text. Anyone with the link may read it.')),h('div',{className:'row',style:{marginTop:8}},h('span',{className:'grow'}),h('button',{className:'vx-primary',disabled:busy||!confirmed},'Make the link'))),
      data&&(data.shares.length?h('div',null,data.shares.map((share)=>h('div',{key:share.id,className:'row',style:{padding:'8px 0',borderTop:'1px solid var(--dsw-alias-border-default,rgba(128,128,128,.25))'}},h('span',{className:'tag'},share.kind==='session'?'Chat':share.kind==='artifact'?'Artifact':'Note'),h('span',{className:'grow'},share.title),h('span',{className:'small muted'},`until ${until(share.expiresAt)} · ${share.views===1?'1 view':`${share.views||0} views`}`),h('button',{disabled:busy,onClick:()=>revoke(share)},'Withdraw')))):h('p',{className:'small muted'},'No link is active.')));
  }
  const TABS=[['today','Today'],['attention','Inbox'],['journal','Journal'],['capture','Capture'],['templates','Templates'],['context','Context'],['rooms','Rooms']];
  // Pinned chats and tags (workbench/marks.js). The marks are the person's
  // own, kept in their workbench store. Today shows the pinned chats first;
  // a tag narrows the list, and the recent chats open on request.
  const tagWords=(text)=>[...new Set(String(text||'').split(/[\s,]+/).map((word)=>word.replace(/^#+/,'').toLowerCase()).filter(Boolean))];
  function markedView(list,tag,recent){
    const chats=(list||[]).filter((chat)=>!tag||(chat.tags||[]).includes(tag));
    const pinned=chats.filter((chat)=>chat.pinned),others=chats.filter((chat)=>!chat.pinned);
    const shown=tag?others:others.slice(0,Math.max(0,recent||0));
    return {pinned,others:shown,hidden:others.length-shown.length};
  }
  // What an action on several chats did, in words: how many, and for the
  // chats left as they were, which and why. `result` is {done, failed}.
  function bulkNote(verb,result,titles){
    const done=(result?.done||[]).length,failed=result?.failed||[];
    const count=(n)=>`${n} ${n===1?'chat':'chats'}`;
    const parts=[done?`${count(done)} ${verb}.`:''];
    if(failed.length)parts.push(`${count(failed.length)} left as ${failed.length===1?'it was':'they were'}: ${failed.slice(0,3).map((item)=>`${titles?.[item.id]||'a chat'} (${String(item.reason||'').replace(/\.$/,'')})`).join(', ')}${failed.length>3?` and ${failed.length-3} more`:''}.`);
    return parts.filter(Boolean).join(' ')||'Nothing was changed.';
  }
  function ChatMarks({data,onOpen}){
    const [state,setState]=useState(null),[tag,setTag]=useState(''),[recent,setRecent]=useState(0),[editing,setEditing]=useState(''),[draft,setDraft]=useState(''),[error,setError]=useState('');
    // Several chats at once: the rows ticked, the step that is open (a tag to type, an archive to confirm), and what the last action did.
    const [picked,setPicked]=useState([]),[step,setStep]=useState(''),[word,setWord]=useState(''),[busy,setBusy]=useState(false),[done,setDone]=useState(null);
    const load=useCallback(()=>call('/api/workbench/chats').then((value)=>{setState(value);return value;}).catch(()=>null),[]);
    // Read again with the page's own refresh, so a new chat or title shows up.
    useEffect(()=>{load();},[data,load]);
    async function act(body){setError('');try{await post('/api/workbench/act',body);await load();return true;}catch(failure){setError(failure.message);return false;}}
    async function saveTags(event,chat){event.preventDefault();if(await act({action:'chat.tags',sessionId:chat.id,tags:tagWords(draft)}))setEditing('');}
    const tags=state?.tags||[];
    // A tag whose last chat lost it is no longer a filter.
    const active=tags.some((item)=>item.name===tag)?tag:'';
    const view=markedView(state?.chats,active,recent);
    // Only the rows on screen count: a chat hidden by a filter is never changed with the others.
    const visible=[...view.pinned,...view.others],chosen=visible.filter((chat)=>picked.includes(chat.id)),running=chosen.filter((chat)=>chat.running).length;
    const chats=(n)=>`${n} ${n===1?'chat':'chats'}`;
    const pick=(chat,on)=>{setDone(null);setPicked((list)=>on?[...new Set([...list,chat.id])]:list.filter((id)=>id!==chat.id));};
    const unpick=()=>{setPicked([]);setStep('');setWord('');};
    async function several(body,verb,undo){
      if(busy)return;
      setBusy(true);setError('');setDone(null);
      const titles=Object.fromEntries(chosen.map((chat)=>[chat.id,chat.title||'Untitled chat']));
      try{
        const result=await post('/api/workbench/act',{...body,sessionIds:chosen.map((chat)=>chat.id)});
        setDone({text:bulkNote(verb,result,titles),undo:undo&&result.done?.length?result.done:null});
        // The chats that were not changed stay ticked, so the person sees which.
        setPicked((result.failed||[]).map((item)=>item.id));setStep('');setWord('');
        await load();window.__vxCountsRefresh?.();
      }catch(failure){setError(failure.message);}finally{setBusy(false);}
    }
    async function restore(ids){
      if(busy)return;
      setBusy(true);setError('');
      try{const result=await post('/api/workbench/act',{action:'chats.archive',restore:true,sessionIds:ids});setDone({text:bulkNote('restored',result,{}),undo:null});await load();}
      catch(failure){setError(failure.message);}finally{setBusy(false);}
    }
    const tagMany=(remove)=>(event)=>{event.preventDefault();const name=tagWords(word)[0];if(!name){setError('Type one tag.');return;}several({action:'chats.tag',tag:name,remove},remove?`no longer tagged #${name}`:`tagged #${name}`);};
    const chip=(name,pressed,onClick,text)=>h('button',{key:name,type:'button',className:'vx-chip','aria-pressed':pressed,onClick},text);
    const row=(chat)=>h('div',{key:chat.id,className:'vx-item','data-testid':'chat-row',style:{flexWrap:'wrap'}},
      h('input',{type:'checkbox','aria-label':'Select '+(chat.title||'this chat'),checked:picked.includes(chat.id),onChange:(event)=>pick(chat,event.target.checked),style:{flex:'none',margin:0}}),
      h('div',{className:'vx-item-text',style:{minWidth:140}},h('strong',null,chat.title||'Untitled chat'),
        h('span',null,[chat.pinned?'Pinned':'',chat.running?'Running':'',chat.draft?'Draft not sent':'',ago(chat.updatedAt)].filter(Boolean).join(' · ')),
        chat.tags.length>0&&h('div',{className:'row',style:{gap:5,marginTop:5}},chat.tags.map((name)=>h('button',{key:name,type:'button',className:'vx-chip',title:'Show the chats tagged '+name,onClick:()=>setTag(name)},'#'+name)))),
      h('button',{className:'vx-primary',onClick:()=>onOpen(chat.id)},'Open'),
      h('button',{'aria-label':(chat.pinned?'Unpin ':'Pin ')+(chat.title||'this chat'),onClick:()=>act({action:chat.pinned?'chat.unpin':'chat.pin',sessionId:chat.id})},chat.pinned?'Unpin':'Pin'),
      h('button',{'aria-label':'Tags of '+(chat.title||'this chat'),'aria-expanded':editing===chat.id,onClick:()=>{setEditing(editing===chat.id?'':chat.id);setDraft(chat.tags.join(' '));}},'Tags'),
      h('button',{'aria-label':'Remind me of '+(chat.title||'this chat'),onClick:()=>remindDialog(chat.id,chat.title)},'Remind'),
      editing===chat.id&&h('form',{className:'row',style:{flexBasis:'100%'},onSubmit:(event)=>saveTags(event,chat)},
        h('input',{className:'grow',style:{width:'auto',flex:1,minWidth:150},'aria-label':'Tags, separated by spaces',placeholder:'work to-review',value:draft,maxLength:200,autoFocus:true,onChange:(event)=>setDraft(event.target.value)}),
        h('button',{type:'submit'},'Save tags'),h('button',{type:'button',onClick:()=>setEditing('')},'Cancel')));
    return h('div',{'data-testid':'chat-marks',style:{margin:'0 0 26px'}},h('style',null,MARKS_CSS),
      h('div',{className:'row',style:{marginBottom:10}},h('h2',{style:{margin:0}},'Your chats'),h('span',{className:'grow'}),
        tags.length>0&&h('div',{className:'row',role:'group','aria-label':'Filter by tag',style:{gap:5}},chip('',!active,()=>setTag(''),'All'),tags.map((item)=>chip(item.name,active===item.name,()=>setTag(active===item.name?'':item.name),`#${item.name} ${item.count}`)))),
      error&&h('p',{className:'error',role:'alert'},error),
      done&&h('p',{className:'row muted','data-testid':'chat-bulk-done',role:'status'},h('span',null,done.text),done.undo&&h('button',{disabled:busy,onClick:()=>restore(done.undo)},'Undo')),
      chosen.length>0&&h('div',{className:'vx-item','data-testid':'chat-bulk',role:'group','aria-label':'Selected chats',style:{flexWrap:'wrap'}},
        h('strong',{'data-testid':'chat-bulk-count'},`${chats(chosen.length)} selected`),h('span',{className:'grow'}),
        chosen.length<visible.length&&h('button',{onClick:()=>{setDone(null);setPicked(visible.map((chat)=>chat.id));}},`Select all ${visible.length}`),
        h('button',{'aria-expanded':step==='tag',onClick:()=>setStep(step==='tag'?'':'tag')},'Tag'),
        h('button',{'aria-expanded':step==='archive',onClick:()=>setStep(step==='archive'?'':'archive')},'Archive'),
        h('button',{onClick:unpick},'Clear selection'),
        step==='tag'&&h('form',{className:'row',style:{flexBasis:'100%'},onSubmit:tagMany(false)},
          h('input',{style:{width:'auto',flex:1,minWidth:150},'aria-label':'One tag for the selected chats',placeholder:'to-review',value:word,maxLength:40,autoFocus:true,onChange:(event)=>setWord(event.target.value)}),
          h('button',{type:'submit',disabled:busy},`Add to ${chats(chosen.length)}`),h('button',{type:'button',disabled:busy,onClick:tagMany(true)},`Remove from ${chats(chosen.length)}`),h('button',{type:'button',onClick:()=>setStep('')},'Cancel')),
        // Nothing is archived before this second button: it names the count again.
        step==='archive'&&h('div',{className:'row','data-testid':'chat-bulk-confirm',role:'group','aria-label':'Confirm the archive',style:{flexBasis:'100%'}},
          h('span',{style:{flex:1,minWidth:200}},`Archive ${chats(chosen.length)}? ${chosen.length===1?'It leaves':'They leave'} your lists and nothing is erased: Undo brings ${chosen.length===1?'it':'them'} back, and so does the sidebar later (filter archived sessions).${running?` ${running} ${running===1?'is':'are'} running and will be stopped.`:''}`),
          h('button',{className:'vx-primary',disabled:busy,onClick:()=>several({action:'chats.archive'},'archived',true)},busy?'Archiving…':`Archive ${chats(chosen.length)}`),h('button',{onClick:()=>setStep('')},'Cancel'))),
      view.pinned.map(row),
      !view.pinned.length&&!active&&!recent&&h('div',{className:'vx-empty'},state?'No pinned chat. Pin a chat to keep it here, and give chats short tags to find them again (in the search too: tag:name).':'Loading…'),
      view.others.map(row),
      !active&&state&&(view.hidden>0||recent>0)&&h('div',{className:'row'},view.hidden>0&&h('button',{onClick:()=>setRecent(recent?recent+20:8)},recent?'Show more':'Show recent chats'),recent>0&&h('button',{onClick:()=>setRecent(0)},'Hide recent chats')));
  }
  // Reminders on chats (workbench/reminders.js): "remind me of this" at a time
  // the person chooses. One list for the whole page: Today, the dialog that
  // sets one, and the watch that tells when one is due all read it.
  // One for the page: the core (workbench) and the Today plugin share it, so a change made by one is seen by the other.
  const chatReminders=typeof window!=='undefined'?(window.__vxChatReminders??=(()=>{
    let state=null,loading=null,wins=0;const listeners=new Set();
    const load=()=>loading||(loading=call('/api/workbench/reminders?week=1&zone='+encodeURIComponent(zoneName())).then((value)=>{state={due:Array.isArray(value.due)?value.due:[],upcoming:Array.isArray(value.upcoming)?value.upcoming:[],week:weekDays(value.week),weekUtc:value.week?.zone==='UTC'&&!sameZone('UTC')};for(const tell of listeners)tell();return state;}).finally(()=>{loading=null;}));
    // `wins` counts the changes that went through: the message of a refused one goes away at the next.
    return {get:()=>state,wins:()=>wins,load,subscribe:(tell)=>{listeners.add(tell);return()=>listeners.delete(tell);},
      // A reading that was on its way may have left before the change: wait for it, then read afresh.
      // A change that is refused (the reminder was ended in another tab) is read afresh too: the list shows what is there,
      // and when it is not the list the page had, the count beside Today follows.
      act:async(body)=>{let result;try{result=await post('/api/workbench/act',body);}catch(failure){const before=JSON.stringify(state);await load().catch(()=>{});if(JSON.stringify(state)!==before)window.__vxCountsRefresh?.();throw failure;}wins++;if(loading)await loading.catch(()=>{});await load().catch(()=>{});window.__vxCountsRefresh?.();return result;}};
  })()):(()=>{
    let state=null,loading=null,wins=0;const listeners=new Set();
    const load=()=>loading||(loading=call('/api/workbench/reminders?week=1&zone='+encodeURIComponent(zoneName())).then((value)=>{state={due:Array.isArray(value.due)?value.due:[],upcoming:Array.isArray(value.upcoming)?value.upcoming:[],week:weekDays(value.week),weekUtc:value.week?.zone==='UTC'&&!sameZone('UTC')};for(const tell of listeners)tell();return state;}).finally(()=>{loading=null;}));
    // `wins` counts the changes that went through: the message of a refused one goes away at the next.
    return {get:()=>state,wins:()=>wins,load,subscribe:(tell)=>{listeners.add(tell);return()=>listeners.delete(tell);},
      // A reading that was on its way may have left before the change: wait for it, then read afresh.
      // A change that is refused (the reminder was ended in another tab) is read afresh too: the list shows what is there,
      // and when it is not the list the page had, the count beside Today follows.
      act:async(body)=>{let result;try{result=await post('/api/workbench/act',body);}catch(failure){const before=JSON.stringify(state);await load().catch(()=>{});if(JSON.stringify(state)!==before)window.__vxCountsRefresh?.();throw failure;}wins++;if(loading)await loading.catch(()=>{});await load().catch(()=>{});window.__vxCountsRefresh?.();return result;}};
  })();
  // The next 7 days as the server grouped them on the clocks of this device's zone, the days that hold nothing too: a reminder can be added on each.
  // `offset` counts the days from today (0 is today, 1 tomorrow), for the words of the heading.
  const weekDays=(week)=>(Array.isArray(week?.days)?week.days:[]).map((day,offset)=>({day,offset})).filter(({day})=>day&&typeof day.day==='string'&&Array.isArray(day.items)).map(({day,offset})=>({day:day.day,offset,label:String(day.label||day.day),items:day.items.filter((item)=>item&&typeof item.id==='string')}));
  // The heading of a day of the week view in the language of the browser: "Today, Wednesday 11 November",
  // "Demain, jeudi 12 novembre". `day` is the calendar day the server counted on the clocks of the person's zone
  // ("2026-11-11"), so only its name is written here. English (`fallback`, from the server) when that can not be done.
  const dayHeading=(day,offset,fallback,locale)=>{
    try{
      const [year,month,date]=String(day).split('-').map(Number),at=new Date(Date.UTC(year,month-1,date,12));
      if(Number.isNaN(at.getTime()))return fallback;
      // The capital of the first letter, whole (some letters take two code units). Georgian writes none: what it has
      // as "upper case" (U+1C90 to U+1CBF) is for words all in capitals, and the first letter stays as it is.
      const capital=(text)=>{const first=Array.from(text)[0]||'',up=first.toLocaleUpperCase(locale);return(/[\u1C90-\u1CBF]/.test(up)?first:up)+text.slice(first.length);};
      const name=new Intl.DateTimeFormat(locale,{timeZone:'UTC',weekday:'long',day:'numeric',month:'long'}).format(at);
      return offset===0||offset===1?capital(new Intl.RelativeTimeFormat(locale,{numeric:'auto'}).format(offset,'day'))+', '+name:capital(name);
    }catch{return fallback;}
  };
  // Whether this device says it is on the clocks of that zone. A device whose zone the harness does not know gets the days of UTC, and is told so.
  const sameZone=(zone)=>zoneName()===zone||new Date().getTimezoneOffset()===0&&['UTC','Etc/UTC','GMT','Etc/GMT','Etc/Unknown',''].includes(zoneName());
  const useReminders=()=>React.useSyncExternalStore(chatReminders.subscribe,chatReminders.get);
  const REMIND_CHOICES=[['hour','In an hour'],['tomorrow','Tomorrow morning'],['week','Next week']];
  // How a reminder can repeat (workbench/reminders.js): what the dialog offers, and how Today says it.
  const REMIND_REPEATS=[['','Once','once'],['day','Every day','every day'],['weekdays','Every week day (Monday to Friday)','every week day'],['week','Every week','every week']];
  const repeatText=(repeat)=>REMIND_REPEATS.find(([id])=>id&&id===repeat)?.[2]||'';
  // When a repeating reminder comes next, in words: what the server says of its series ("then every Tuesday at 09:00",
  // with its zone when that is not the one of this device), or how it repeats when the list is an older one.
  const thenText=(item)=>!repeatText(item?.repeat)?'':typeof item.then==='string'&&item.then?item.then:'then '+repeatText(item.repeat);
  const heldReminder=(id)=>{const held=chatReminders.get();return held?[...held.due,...held.upcoming].find((item)=>item.id===id):null;};
  // The message of a refused action on Today: the person can close it, and it never stands in for the list.
  const refusal=(text,close)=>text&&h('p',{className:'error row',role:'alert','data-testid':'refusal',style:{gap:8}},h('span',{className:'grow'},text),h('button',{type:'button','aria-label':'Close this message',style:{fontSize:12,lineHeight:'18px',minHeight:0,padding:'2px 9px'},onClick:close},'Close'));
  // The changes that went through in a list (`wins`): at each one, the message of an earlier refusal goes away.
  const useWins=(store,clear)=>{const wins=React.useSyncExternalStore(store.subscribe,store.wins);useEffect(()=>{if(wins)clear();},[wins]);};
  // "Tue 12 Nov, 09:00", on the clock of this device.
  // The time of a series on its own clocks, when the device shows another hour for it ("09:00 Europe/Paris time", from the server): beside the time of the device.
  // A due row already says its time in a bracket: the hour of the series is then inside that one ("Due 3 h ago (Tue, Nov 10, 04:30 PM; 09:00 Europe/Paris time)").
  const thereText=(item)=>typeof item?.there==='string'&&item.there?' ('+item.there+')':'';
  const whenText=(value)=>{const at=new Date(value);return Number.isNaN(at.getTime())?'':at.toLocaleString(undefined,{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});};
  // The value of a date and time field (the clock of this device) as an instant, or '' when it is not one.
  const fieldInstant=(value)=>{const at=new Date(String(value||''));return value&&!Number.isNaN(at.getTime())?at.toISOString():'';};
  // What the date and time field holds when a reminder is added on a day of the week view: 09:00 of that day on the
  // clock of this device. `day` is "2026-11-13"; with `utc`, it is a day of UTC clocks (the harness does not know the zone
  // of this device), and the field holds what this clock shows at 09:00 UTC. Today after 09:00: the next full hour,
  // or ten minutes from now when that hour is already tomorrow. Never a time that has passed. The person can change it before saving.
  const dayDefault=(day,now=Date.now(),utc=false)=>{
    const two=(n)=>String(n).padStart(2,'0'),field=(ms)=>{const at=new Date(ms);return at.getFullYear()+'-'+two(at.getMonth()+1)+'-'+two(at.getDate())+'T'+two(at.getHours())+':'+two(at.getMinutes());};
    const [year,month,date]=String(day).split('-').map(Number),nine=utc?Date.UTC(year,month-1,date,9):new Date(year,month-1,date,9).getTime();
    if(Number.isNaN(nine))return '';
    if(nine>now)return field(nine);
    const on=(ms)=>(utc?new Date(ms).toISOString().slice(0,10):field(ms).slice(0,10))===day,here=new Date(now),hour=utc?Math.floor(now/3600000)*3600000+3600000:new Date(here.getFullYear(),here.getMonth(),here.getDate(),here.getHours()+1).getTime(),soon=Math.ceil(now/60000)*60000+600000;
    // The last minutes of the day: its last minute while that is two minutes away or more. After that nothing of the
    // day is left to offer: ten minutes from now, which is tomorrow, and the field shows that date.
    const last=utc?Date.UTC(year,month-1,date,23,59):new Date(year,month-1,date,23,59).getTime();
    return field(on(hour)?hour:on(soon)?soon:last-now>=120000?last:soon);
  };
  // The words of a day of the week view: its heading, the title of the window that adds a reminder on it (`title`) and the
  // name of its Add button (`add`). Each is in one language. English is written here, so "Add a reminder on" goes only
  // with a day written in English (an English browser, or the day as the server wrote it when Intl can not). In another
  // language the title is the day alone, as Intl writes it, and the button is named in English with the server's day.
  const dayWords=(day,offset,fallback,locale)=>{
    const heading=dayHeading(day,offset,fallback,locale);let english=heading===fallback;
    try{english=english||/^en(-|$)/i.test(new Intl.DateTimeFormat(locale).resolvedOptions().locale);}catch{/* the server's words */}
    return{heading,title:english?'Add a reminder on '+heading:heading,add:'Add a reminder on '+(english?heading:fallback||heading)};
  };
  // The small window that sets a reminder on one chat. It is the page's own (like the search), so it opens from the menu of a chat, from Today and from Cmd+K alike.
  // With `on` it adds a reminder on a day of the week view (`{heading, value, chats, note?}`): the chat is chosen in the
  // window, and the time field starts at `value` (09:00 of that day). The same rules apply: one reminder per chat.
  function remindDialog(sessionId,title,on){
    if(typeof document==='undefined'||(!sessionId&&!on))return;
    // A window drawn again takes the place of the one before, which lets go of the Escape key with it.
    const before=document.getElementById('vx-remind');before?.vxClose?.();before?.remove();
    const make=(tag,props={},...children)=>{const node=document.createElement(tag);for(const [key,value] of Object.entries(props)){if(key==='style')node.style.cssText=value;else if(key==='text')node.textContent=value;else node.setAttribute(key,value);}node.append(...children);return node;};
    const BUTTON='font:inherit;cursor:pointer;padding:8px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit';
    const FIELD='font:inherit;color:inherit;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:var(--dsw-alias-bg-base,transparent);min-width:0';
    const error=make('p',{role:'alert',style:'margin:10px 0 0;color:var(--dsw-alias-state-error-primary,#c13030)'});
    const note=make('input',{type:'text',maxlength:'200',placeholder:'A note for then (optional)','aria-label':'Note for the reminder',style:FIELD+';width:100%;margin:12px 0'});
    // A chat holds one reminder: set again, it moves, and its note is offered again.
    const held=chatReminders.get(),prior=held?[...held.due,...held.upcoming].find((item)=>item.sessionId===sessionId):null;
    if(on?.note)note.value=on.note;else if(prior?.note)note.value=prior.note;
    const time=make('input',{type:'datetime-local','aria-label':'Date and time of the reminder',style:FIELD+';flex:1'});
    if(on?.value)time.value=on.value;
    const label=on?on.title||'Add a reminder on '+on.heading:'Remind me of this chat';
    // Added on a day: which chat. Choosing one draws the window again for it, with what was typed, so that a reminder it already holds is said.
    const chat=on?make('select',{'aria-label':'Chat to be reminded of','data-testid':'remind-chat',style:FIELD+';width:100%;margin-top:12px'},make('option',{value:'',text:on.chats.length?'Choose a chat':'You have no chat yet'}),...on.chats.map((item)=>make('option',{value:item.id,text:item.title||'Untitled chat'}))):null;
    if(chat){chat.value=sessionId||'';chat.addEventListener('change',()=>{const chosen=on.chats.find((item)=>item.id===chat.value);remindDialog(chosen?.id||'',chosen?.title||'',{...on,value:time.value,note:note.value===(prior?.note||'')?on.note:note.value,...(repeatChosen?{repeat:repeat.value}:{})});document.querySelector('#vx-remind select')?.focus();});}
    // Once, or again every day, every week day or every week at the same hour on the clock of this device.
    const repeat=make('select',{'aria-label':'How often to be reminded','data-testid':'remind-repeat',style:FIELD},...REMIND_REPEATS.map(([id,name])=>make('option',{value:id,text:name})));
    repeat.value=prior?.repeat&&repeatText(prior.repeat)?prior.repeat:'';
    // Sent only when the page showed how the reminder repeats, or the person chose: a page that never read it must not make it a one-off.
    let repeatChosen=false;repeat.addEventListener('change',()=>{repeatChosen=true;});
    // Chosen before the chat was (a day of the week view): it stays chosen.
    if(typeof on?.repeat==='string'){repeat.value=on.repeat;repeatChosen=true;}
    const root=make('div',{id:'vx-remind','data-testid':'remind-dialog',role:'dialog','aria-modal':'true','aria-label':label,style:'position:fixed;inset:0;z-index:2147482000;background:rgba(0,0,0,.32);display:flex;justify-content:center;align-items:flex-start;padding:12vh 16px 0;font:14px/1.4 system-ui,sans-serif'});
    const close=()=>{root.remove();document.removeEventListener('keydown',keys,true);root.vxOff?.();};
    const keys=(event)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}};
    root.vxClose=close;
    let busy=false;
    const set=async(when,at)=>{
      if(busy)return;
      if(!sessionId){error.textContent='Choose a chat.';return;}
      if(when==='at'&&!at){error.textContent='Choose a date and a time.';return;}
      busy=true;error.textContent='';
      try{const result=await chatReminders.act({action:'reminder.set',sessionId,when,...(at?{at}:{}),zone:zoneName(),...(prior||repeatChosen?{repeat:repeat.value}:{}),...(prior||note.value?{note:note.value}:{})});close();const then=thenText(heldReminder(result.reminder.id)||result.reminder);notice('You will be reminded on '+whenText(result.reminder.dueAt)+(then?', '+then:'')+'. Today lists your reminders.');}
      catch(failure){error.textContent=failure.message;}finally{busy=false;}
    };
    const choices=REMIND_CHOICES.map(([when,name])=>{const button=make('button',{type:'button',style:BUTTON,text:name});button.onclick=()=>set(when);return button;});
    const atButton=make('button',{type:'button',style:BUTTON,text:on?'Add the reminder':'At this time'});atButton.onclick=()=>set('at',fieldInstant(time.value));
    const cancel=make('button',{type:'button',style:BUTTON+';margin-left:auto',text:'Cancel'});cancel.onclick=close;
    // A device whose time zone the harness does not know: Tomorrow morning and Next week are counted on UTC clocks, and the window says so
    // (the date and time field stays on the clock of the device). Said again once the list was read afresh (`said`).
    const hint=make('span',{'data-testid':'remind-hint',style:'opacity:.7;align-self:center;font-size:12.5px'}),utcLine=make('p',{'data-testid':'remind-utc',style:'margin:8px 0 0;opacity:.7;font-size:12.5px;overflow-wrap:anywhere'});
    const said=()=>{const utc=!on&&!!chatReminders.get()?.weekUtc;hint.textContent=on?'The time is on your clock. Change it before you add the reminder.':'Morning is 09:00 on '+(utc?'UTC clocks':'your clock')+'. Next week is Monday.';utcLine.textContent=utc?'Tomorrow morning and Next week: '+UTC_WORDS:'';utcLine.hidden=!utc;};
    said();
    // And at each later reading of the list while the window is open (its own reading may fail).
    root.vxOff=chatReminders.subscribe(()=>{if(root.isConnected)said();});
    const card=make('div',{style:'width:min(460px,100%);box-sizing:border-box;padding:18px;border-radius:14px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35));box-shadow:0 8px 30px rgba(0,0,0,.25)'},
      make('strong',{style:'display:block;font-size:16px',text:label}),
      on?chat:make('div',{style:'margin-top:2px;opacity:.7;overflow-wrap:anywhere',text:(title||prior?.title)?String(title||prior.title):'You get a notification at the time you choose, and Today lists it.'}),
      ...(prior?[make('div',{'data-testid':'remind-prior',style:'margin-top:6px;font-size:12.5px;opacity:.7',text:'It has a reminder on '+whenText(prior.dueAt)+(thenText(prior)?', '+thenText(prior):'')+'. A new time moves it.'})]:[]),
      note,
      make('label',{style:'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px'},make('span',{text:'Repeat'}),repeat),
      ...(on?[]:[make('div',{style:'display:flex;flex-wrap:wrap;gap:8px'},...choices)]),
      make('div',{style:'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px'},time,atButton),
      ...(on?[]:[utcLine]),
      make('div',{style:'display:flex;margin-top:14px'},hint,cancel),
      error);
    root.append(card);root.addEventListener('mousedown',(event)=>{if(event.target===root)close();});
    document.addEventListener('keydown',keys,true);document.body.append(root);(chat||choices[0]).focus();
    // What the page holds may be old, or was never read (a chat page that did not open Today): it is read afresh,
    // and the window shows what the chat holds now, unless the person already changed something in it.
    const shown=JSON.stringify(prior||null);
    chatReminders.load().then((fresh)=>{if(root.isConnected)said();const held=[...fresh.due,...fresh.upcoming].find((item)=>item.sessionId===sessionId)||null;if(root.isConnected&&!busy&&!on&&!repeatChosen&&!time.value&&note.value===(prior?.note||'')&&JSON.stringify(held)!==shown)remindDialog(sessionId,title);}).catch(()=>{});
  }
  // The reminders on Today: those that are due first, then those to come. Done ends one, Later moves it.
  // What "Stop repeating" answers: the reminder is kept for the time it is at, and no longer comes back after it.
  const stoppedText=(dueAt,now=Date.now())=>new Date(dueAt).getTime()<=now?'It no longer repeats. It stays due until you mark it as done.':'It no longer repeats. You will be reminded once more, on '+whenText(dueAt)+'.';
  // What Later answers on a repeating reminder: this time only is moved, and a time of the series is never passed over.
  // What Move answers on a repeating reminder: the day is instead of one time of the series, and which one is said.
  const insteadText=(reminder)=>'Moved to '+whenText(reminder.dueAt)+', instead of '+whenText(reminder.replaced)+'. The next times keep their hour.';
  const snoozedText=(reminder)=>reminder.seriesFirst?'This reminder repeats, and its next time comes first: '+whenText(reminder.dueAt)+'.':'Moved to '+whenText(reminder.dueAt)+' for this time only. The next times keep their hour.';
  // The Move choice of a row of the week view. A pointer or a touch moves at once, as a choice does. With the keyboard the
  // arrows go through the days and move nothing (a closed list changes at each arrow, and the first day would be the only one
  // in reach): Enter moves, Escape or leaving the choice gives it up. It is never disabled: the keyboard keeps its place.
  // Enter is heard when it goes down (the list is closed) and when it comes up (it just closed an open list on a day).
  // The words for a device whose time zone the harness does not know: the days and hours of Next 7 days, and those of Move, are then on UTC clocks.
  const UTC_WORDS='These days and hours are on UTC clocks: the harness does not know the time zone of this device.';
  function MoveChoice({item,busy,utc,onMove,children}){
    const [chosen,setChosen]=useState(''),keyed=useRef(false),held=useRef('');
    const set=(value)=>{held.current=value;setChosen(value);},go=()=>{const to=held.current;keyed.current=false;set('');if(to)onMove(to);},pointer=()=>{keyed.current=false;};
    return h(React.Fragment,null,
      h('select',{'data-testid':'reminder-move','data-id':item.id,'aria-label':'Move the reminder of '+(item.title||'this chat')+' to another day',title:(item.repeat?'Moves this time only, to the same hour of another day: instead of it, or as one more time':'Moves this reminder to the same hour of another day')+(utc?'. '+UTC_WORDS:''),value:chosen,'aria-disabled':busy?'true':undefined,style:{font:'inherit',fontSize:12.5,color:'inherit',background:'transparent',padding:'8px 8px',borderRadius:10,border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4))',maxWidth:110},
        onPointerDown:pointer,onMouseDown:pointer,onTouchStart:pointer,
        onKeyDown:(event)=>{if(event.key==='Enter'&&held.current){event.preventDefault();go();}else if(event.key==='Escape'){keyed.current=false;set('');}else if(!['Enter','Tab','Shift','Control','Alt','Meta'].includes(event.key))keyed.current=true;},
        onKeyUp:(event)=>{if(event.key==='Enter'&&held.current)go();},
        onBlur:()=>{keyed.current=false;set('');},
        onChange:(event)=>{set(event.target.value);if(!keyed.current)go();}},
        h('option',{value:''},'Move'),children),
      chosen&&h('span',{className:'muted',role:'status','data-testid':'reminder-move-hint',style:{fontSize:12}},'Enter moves it'));
  }
  function Reminders({onOpen}){
    const state=useReminders(),[acted,setError]=useState(''),[failed,setFailed]=useState(''),[later,setLater]=useState(''),[busy,setBusy]=useState(false);
    // A reading that failed is said only while there is no list to show.
    const error=acted||(!state&&failed);
    useEffect(()=>{chatReminders.load().catch((failure)=>setFailed(failure.message));const timer=setInterval(()=>{if(!document.hidden)chatReminders.load().catch(()=>{});},60000);return()=>clearInterval(timer);},[]);
    const act=async(body)=>{if(busy)return;setBusy(true);moved.current=body.action==='reminder.move'?body.id:'';try{const result=await chatReminders.act(body);setLater('');if(body.action==='reminder.done'&&result?.reminder?.dueAt)notice('Done for this time. Next: '+whenText(result.reminder.dueAt)+'.');if(body.action==='reminder.stop'&&result?.reminder?.dueAt)notice(stoppedText(result.reminder.dueAt));if(body.action==='reminder.later'&&result?.reminder?.repeat&&result.reminder.dueAt)notice(snoozedText(result.reminder));if(body.action==='reminder.move'&&result?.reminder?.dueAt)notice(result.reminder.replaced?insteadText(result.reminder):result.reminder.repeat?snoozedText(result.reminder):'Moved to '+whenText(result.reminder.dueAt)+'.');}catch(failure){setError(failure.message);}finally{setBusy(false);}};
    useWins(chatReminders,()=>setError(''));
    // A moved reminder is drawn on another day: the keyboard is put back on its Move, when it was left nowhere.
    const moved=useRef('');
    useEffect(()=>{const id=moved.current;if(!id||busy)return;moved.current='';if(document.activeElement&&document.activeElement!==document.body)return;for(const node of document.querySelectorAll('[data-testid="reminder-move"]'))if(node.dataset.id===id){node.focus();break;}},[state,busy]);
    const list=state?[...state.due,...state.upcoming]:[],now=Date.now();
    // Two views of the same reminders: the list (due first, then to come), or the next 7 days, day by day.
    const [view,setView]=useState('list'),week=state?.week||[];
    // The small Add of a day: the window that sets a reminder, on that day at 09:00, for a chat chosen in it.
    const addOn=async(day,heading,title)=>{if(busy)return;setBusy(true);try{const value=await call('/api/workbench/chats');setError('');remindDialog('','',{heading,title,value:dayDefault(day.day,Date.now(),!!state?.weekUtc),chats:(Array.isArray(value?.chats)?value.chats:[]).filter((item)=>item&&typeof item.id==='string').map((item)=>({id:item.id,title:String(item.title||'')}))});}catch(failure){setError(failure.message);}finally{setBusy(false);}};
    const count=list.filter((item)=>new Date(item.dueAt).getTime()<=now).length;
    // The Move choice of a reminder: `item` is its row of the week view (the time it is at) and `day` the day of that row.
    // The list has it too, on each row. A reminder further than the 7 days has no row there (`day` is null): every day is offered, and the server says why when one can not be taken.
    const moveOf=(item,day)=>h(MoveChoice,{item,busy,utc:!!state?.weekUtc,onMove:(to)=>act({action:'reminder.move',id:item.id,day:to.replace(/^\+/,''),zone:zoneName(),...(item.repeat?{instead:!to.startsWith('+')}:{})})},((options)=>item.repeat?[h('optgroup',{key:'instead',label:'Instead of this time'},options('')),options('+').length>0&&h('optgroup',{key:'more',label:'As one more time'},options('+'))]:options(''))((mark)=>week.filter((other)=>(!day||other.day!==day.day||item.laterToday)&&(mark!=='+'||!Array.isArray(item.moreDays)||item.moreDays.includes(other.day))).map((other)=>h('option',{key:mark+other.day,value:mark+other.day},dayHeading(other.day,other.offset,other.label)+(day&&other.day===day.day?' at '+item.time:'')))));
    const listMove=(item)=>{if(!week.length)return null;for(const day of week){const row=day.items.find((one)=>one.id===item.id);if(row)return moveOf(row,day);}return moveOf(item,null);};
    return h('div',{'data-testid':'reminders',style:{margin:'0 0 26px'}},
      h('div',{className:'row',style:{marginBottom:10}},h('h2',{style:{margin:0}},'Reminders'),count>0&&h('span',{className:'vx-pill','data-testid':'reminders-due'},count+' due'),
        list.length>0&&h('span',{role:'group','aria-label':'How to list the reminders',style:{marginLeft:'auto',display:'flex',gap:6}},[['list','List'],['week','Next 7 days']].map(([id,text])=>h('button',{key:id,'aria-pressed':view===id,style:view===id?{fontWeight:600}:undefined,onClick:()=>setView(id)},text)))),
      acted?refusal(acted,()=>setError('')):error&&h('p',{className:'error',role:'alert'},error),
      !list.length&&(state||!failed)&&h('div',{className:'vx-empty'},state?'No reminder. "Remind" on a chat below (or "Remind me of this chat" in the menu of a chat) tells you about it at the time you choose.':'Loading…'),
      view==='week'&&list.length>0&&h('div',{'data-testid':'reminders-week'},
        state.weekUtc&&h('p',{className:'muted',style:{margin:'0 0 8px'}},UTC_WORDS),
        !week.some((day)=>day.items.length)&&h('div',{className:'vx-empty'},'Nothing in the next 7 days. The list has what comes after.'),
        // Move, on the row of the time a reminder is at (the first one of a repeating reminder): the other six days, the same hour.
        // A due one whose hour is still to come today is offered today too (`laterToday`, from the server: it knows the clocks).
        // A repeating one has the days twice: instead of this time (first, what Move means), or as one more time (a value that starts with +).
        // As one more time lists only the days the server takes (`moreDays`: never past the next time of the series); with none, the group is left out.
        week.map((day)=>{const {heading,title,add}=dayWords(day.day,day.offset,day.label),first=(item)=>week.find((one)=>one.items.some((row)=>row.id===item.id))?.items.find((row)=>row.id===item.id)===item;return h('section',{key:day.day,'data-testid':'reminder-day','data-day':day.day,'aria-label':heading,style:{margin:'0 0 12px'}},
          h('div',{className:'row',style:{margin:'0 0 6px',gap:8}},h('h3',{style:{margin:0,fontSize:13,opacity:.75}},heading),
            h('button',{type:'button','data-testid':'reminder-day-add','aria-label':add,title:'Add a reminder on this day',disabled:busy,style:{fontSize:12,lineHeight:'18px',minHeight:0,padding:'2px 9px'},onClick:()=>addOn(day,heading,title)},'Add')),
          day.items.map((item)=>h('div',{key:item.id+item.at,className:'vx-item','data-testid':'reminder-day-row'},
            h('div',{className:'vx-item-text',style:{minWidth:140}},h('strong',null,(item.due?'':String(item.time||'')+' ')+(item.title||'Untitled chat')),
              h('span',null,[item.due?'Due '+ago(item.at):'',typeof item.there==='string'?item.there:'',(REMIND_REPEATS.find(([id])=>id===(item.repeat||''))?.[1]||'Once')+(item.repeat&&typeof item.not==='string'&&item.not?', '+item.not:'')].filter(Boolean).join(' · ')),
              item.note&&h('span',{style:{color:'var(--dsw-alias-label-primary,inherit)',marginTop:2}},'Note: '+item.note)),
            item.due&&h('span',{className:'vx-pill'},'Due'),
            first(item)&&moveOf(item,day),
            h('button',{'aria-label':'Open '+(item.title||'this chat'),onClick:()=>onOpen(item.sessionId)},'Open'))));})),
      // The list writes each time on the clock of the device; its Move choice counts days and hours as Next 7 days does. On a device whose zone is not known, it says so.
      view==='list'&&list.length>0&&week.length>0&&state.weekUtc&&h('p',{className:'muted','data-testid':'reminders-utc',style:{margin:'0 0 8px'}},'Move: '+UTC_WORDS),
      view==='list'&&list.map((item)=>{const due=new Date(item.dueAt).getTime()<=now,name=item.title||'this chat';return h('div',{key:item.id,className:'vx-item','data-testid':'reminder-row','data-due':String(due),style:{flexWrap:'wrap'}},
        h('div',{className:'vx-item-text',style:{minWidth:140}},h('strong',null,item.title||'Untitled chat'),h('span',null,(due?'Due '+ago(item.dueAt)+' ('+whenText(item.dueAt)+thereText(item).replace(/^ \((.*)\)$/,'; $1')+')':whenText(item.dueAt)+thereText(item))+(thenText(item)?' · '+thenText(item):'')),
          item.note&&h('span',{style:{color:'var(--dsw-alias-label-primary,inherit)',marginTop:2}},'Note: '+item.note)),
        due&&h('span',{className:'vx-pill'},'Due'),
        h('button',{className:'vx-primary','aria-label':'Open '+name,onClick:()=>onOpen(item.sessionId)},'Open'),
        h('button',{'aria-label':'Reminder of '+name+' is done'+(repeatText(item.repeat)?' for this time':''),title:repeatText(item.repeat)?'Done for this time: it comes back at its next time':undefined,disabled:busy,onClick:()=>act({action:'reminder.done',id:item.id,dueAt:item.dueAt,...(repeatText(item.repeat)?{repeat:item.repeat}:{})})},'Done'),
        repeatText(item.repeat)&&h('button',{'aria-label':'Stop repeating the reminder of '+name,title:'Keeps this reminder for its next time only: it does not come back after it',disabled:busy,onClick:()=>act({action:'reminder.stop',id:item.id})},'Stop repeating'),
        h('button',{'aria-label':'Remind me of '+name+' later','aria-expanded':later===item.id,disabled:busy,onClick:()=>setLater(later===item.id?'':item.id)},'Later'),
        later===item.id&&h('div',{className:'row','data-testid':'reminder-later',role:'group','aria-label':'When to be reminded again',style:{flexBasis:'100%'}},
          REMIND_CHOICES.map(([when,text])=>h('button',{key:when,disabled:busy,onClick:()=>act({action:'reminder.later',id:item.id,when,zone:zoneName()})},text)),
          h('button',{onClick:()=>{setLater('');remindDialog(item.sessionId,item.title);}},'Another time')),
        listMove(item));}));
  }
  // Bookmarks on answers (workbench/marks.js). One list for the whole page:
  // the button under each answer, the list on Today and the search read it.
  // One for the page: the core (workbench) and the Today plugin share it, so a change made by one is seen by the other.
  const answerMarks=typeof window!=='undefined'?(window.__vxAnswerMarks??=(()=>{
    let list=null,loading=null,wins=0;const listeners=new Set();
    // After a refusal the list is read again; when it is not the list the page had, the count beside Today follows.
    const refused=async()=>{const before=JSON.stringify(list);await load().catch(()=>{});if(JSON.stringify(list)!==before)window.__vxCountsRefresh?.();};
    const load=()=>loading||(loading=call('/api/workbench/bookmarks').then((value)=>{list=Array.isArray(value.bookmarks)?value.bookmarks:[];for(const tell of listeners)tell();return list;}).finally(()=>{loading=null;}));
    return {get:()=>list,wins:()=>wins,load,ensure:()=>{if(list===null)load().catch(()=>{});},subscribe:(tell)=>{listeners.add(tell);return()=>listeners.delete(tell);},
      set:async(sessionId,messageId,on)=>{try{await post('/api/workbench/act',{action:on?'bookmark.add':'bookmark.remove',sessionId,messageId});}
        // A refusal (the chat or the bookmark is gone elsewhere): the list is read again, then the reason is said.
        catch(error){await refused();throw error;}
        // A reading that was on its way may have left before the change: wait for it, then read afresh.
        wins++;if(loading)await loading.catch(()=>{});await load();},
      // The note of a bookmark: the person's own words, empty to take it away.
      // A note that is refused (the bookmark was removed in another tab) has the list read afresh too.
      note:async(sessionId,messageId,note)=>{try{await post('/api/workbench/act',{action:'bookmark.note',sessionId,messageId,note});}catch(failure){await refused();throw failure;}wins++;if(loading)await loading.catch(()=>{});await load();}};
  })()):(()=>{
    let list=null,loading=null,wins=0;const listeners=new Set();
    // After a refusal the list is read again; when it is not the list the page had, the count beside Today follows.
    const refused=async()=>{const before=JSON.stringify(list);await load().catch(()=>{});if(JSON.stringify(list)!==before)window.__vxCountsRefresh?.();};
    const load=()=>loading||(loading=call('/api/workbench/bookmarks').then((value)=>{list=Array.isArray(value.bookmarks)?value.bookmarks:[];for(const tell of listeners)tell();return list;}).finally(()=>{loading=null;}));
    return {get:()=>list,wins:()=>wins,load,ensure:()=>{if(list===null)load().catch(()=>{});},subscribe:(tell)=>{listeners.add(tell);return()=>listeners.delete(tell);},
      set:async(sessionId,messageId,on)=>{try{await post('/api/workbench/act',{action:on?'bookmark.add':'bookmark.remove',sessionId,messageId});}
        // A refusal (the chat or the bookmark is gone elsewhere): the list is read again, then the reason is said.
        catch(error){await refused();throw error;}
        // A reading that was on its way may have left before the change: wait for it, then read afresh.
        wins++;if(loading)await loading.catch(()=>{});await load();},
      // The note of a bookmark: the person's own words, empty to take it away.
      // A note that is refused (the bookmark was removed in another tab) has the list read afresh too.
      note:async(sessionId,messageId,note)=>{try{await post('/api/workbench/act',{action:'bookmark.note',sessionId,messageId,note});}catch(failure){await refused();throw failure;}wins++;if(loading)await loading.catch(()=>{});await load();}};
  })();
  const useBookmarks=()=>React.useSyncExternalStore(answerMarks.subscribe,answerMarks.get);
  // Text of the conversation that is on screen and holds these words, if any.
  function textOnScreen(needle){
    const walker=document.createTreeWalker(document.querySelector('main')||document.body,NodeFilter.SHOW_TEXT);let found=null;
    for(let node=walker.nextNode();node;node=walker.nextNode()){const parent=node.parentElement;if(!parent||parent.closest('nav,aside,textarea,input,script,style,[role=dialog],[contenteditable]'))continue;if(node.nodeValue.toLowerCase().includes(needle))found=parent;}
    return found;
  }
  const flash=(found)=>{found.scrollIntoView({block:'center'});const before=found.style.backgroundColor;found.style.backgroundColor='rgba(77,107,254,.22)';setTimeout(()=>{found.style.backgroundColor=before;},1800);};
  // The words of a bookmark that the page shows as they are stored: Markdown signs are not on screen.
  const plainPiece=(value)=>String(value||'').split(/[*_`#\[\]()>|~]+/).map((piece)=>piece.trim()).find((piece)=>piece.length>=12)?.slice(0,60).toLowerCase()||'';
  // After a chat opens, bring the marked answer into view when the page shows
  // it: by its own bookmark button, else by its first words. Best effort (the
  // conversation is dsh's own, and a long one is not all on screen): it gives
  // up after 4 seconds, and the chat is open either way.
  function revealAnswer(mark){
    const key=mark.sessionId+'/'+mark.messageId,words=plainPiece(mark.text);let tries=0;
    const look=()=>{
      if(tries++>16)return;
      let found=null;
      for(const button of document.querySelectorAll('[data-vx-bookmark]'))if(button.getAttribute('data-vx-bookmark')===key)found=button;
      if(found){found.scrollIntoView({block:'center'});const before=found.style.outline;found.style.outline='2px solid rgba(77,107,254,.8)';setTimeout(()=>{found.style.outline=before;},1800);return;}
      if(words&&window.__vxSession===mark.sessionId)found=textOnScreen(words);
      if(found)flash(found);else setTimeout(look,250);
    };
    setTimeout(look,250);
  }
  // The bookmarks on Today, under the chats: the latest first. A row opens
  // the chat at the answer.
  function Bookmarks({onOpen}){
    const list=useBookmarks(),[all,setAll]=useState(false),[acted,setError]=useState(''),[failed,setFailed]=useState(''),[editing,setEditing]=useState(null),[saved,setSaved]=useState('');
    // A reading that failed is said only while there is no list to show.
    const error=acted||(!list&&failed);
    const keyOf=(mark)=>mark.sessionId+'/'+mark.messageId;
    useWins(answerMarks,()=>setError(''));
    const saveNote=async(mark)=>{if(!editing||editing.busy)return;setEditing({...editing,busy:true});try{await answerMarks.note(mark.sessionId,mark.messageId,editing.text);setEditing(null);}catch(failure){setError(failure.message);setEditing((current)=>current&&{...current,busy:false});}};
    const download=async()=>{setSaved('');try{setSaved('Saved as '+await downloadBookmarks()+'.');setError('');}catch(failure){setError(failure.message);}};
    useEffect(()=>{answerMarks.load().catch((failure)=>setFailed(failure.message));},[]);
    const shown=all?list||[]:(list||[]).slice(0,5);
    const remove=async(mark)=>{try{await answerMarks.set(mark.sessionId,mark.messageId,false);}catch(failure){setError(failure.message);}};
    return h('div',{'data-testid':'bookmarks',style:{margin:'0 0 26px'}},
      h('div',{className:'row',style:{marginBottom:10}},h('h2',{style:{margin:0}},'Bookmarks'),list&&list.length>0&&h('span',{className:'muted'},String(list.length)),h('span',{className:'grow'}),saved&&h('span',{className:'muted',role:'status'},saved),list&&list.length>0&&h('button',{'data-testid':'bookmarks-download',title:'One file with every bookmark: the title of its chat, the date, your note and the whole answer',onClick:download},'Download as Markdown')),
      acted?refusal(acted,()=>setError('')):error&&h('p',{className:'error',role:'alert'},error),
      (!list||!list.length)&&(list||!failed)&&h('div',{className:'vx-empty'},list?'No bookmark yet. Under an answer of a chat, the bookmark button keeps it here (in the search too: bookmark:). You can add a note to each.':'Loading…'),
      shown.map((mark)=>{const edit=editing&&editing.key===keyOf(mark)?editing:null,name=mark.title||'this chat';return h('div',{key:keyOf(mark),className:'vx-item','data-testid':'bookmark-row',style:{flexWrap:'wrap'}},
        h('div',{className:'vx-item-text',style:{minWidth:140}},h('strong',null,mark.text||'An answer without text'),h('span',null,[mark.title||'Untitled chat',ago(mark.at)].filter(Boolean).join(' · ')),
          !edit&&mark.note&&h('span',{'data-testid':'bookmark-note',style:{color:'var(--dsw-alias-label-primary,inherit)',marginTop:2}},'Note: '+mark.note)),
        !edit&&h('button',{'aria-label':(mark.note?'Edit the note of the bookmark in ':'Add a note to the bookmark in ')+name,onClick:()=>setEditing({key:keyOf(mark),text:mark.note||'',busy:false})},mark.note?'Edit note':'Add note'),
        edit&&h('form',{'data-testid':'bookmark-note-form',className:'row',style:{flexBasis:'100%',order:9},onSubmit:(event)=>{event.preventDefault();saveNote(mark);}},
          h('input',{className:'grow',style:{flex:1,minWidth:160,width:'auto'},autoFocus:true,maxLength:280,value:edit.text,placeholder:'Why you keep this answer (empty for no note)','aria-label':'Note on the bookmark in '+name,onChange:(event)=>setEditing({...edit,text:event.target.value}),onKeyDown:(event)=>{if(event.key==='Escape'){event.preventDefault();setEditing(null);}}}),
          h('button',{className:'vx-primary',disabled:edit.busy},'Save note'),h('button',{type:'button',disabled:edit.busy,onClick:()=>setEditing(null)},'Cancel')),
        h('button',{className:'vx-primary','aria-label':'Open the bookmark in '+(mark.title||'this chat'),onClick:()=>{onOpen(mark.sessionId);revealAnswer(mark);}},'Open'),
        h('button',{'aria-label':'Remove the bookmark in '+(mark.title||'this chat'),onClick:()=>remove(mark)},'Remove'));}),
      list&&list.length>5&&h('div',{className:'row'},h('button',{onClick:()=>setAll(!all)},all?'Show fewer':`Show all ${list.length}`)));
  }
  const MARKS_CSS='.vwb .vx-chip{font-size:12px;line-height:18px;min-height:0;padding:2px 9px;border-radius:999px}.vwb .vx-day{margin:0 0 26px}.vwb .vx-day h2{margin:0}';
  // Journal: what was done, day by day (workbench/journal.js). The server
  // sends titles and states, and the same days as Markdown ready to copy.
  async function copyText(text){
    try{await navigator.clipboard.writeText(text);return;}catch{/* older browsers, or a page without the permission */}
    const area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');area.style.cssText='position:fixed;left:-999px;top:0';document.body.append(area);area.select();
    try{if(!document.execCommand('copy'))throw new Error('Copying is not allowed here.');}finally{area.remove();}
  }
  const weekLabel=(week,today)=>today>=week.from&&today<=week.to?'this week':'the week of '+new Date(week.from+'T12:00:00').toLocaleDateString(undefined,{day:'numeric',month:'long'});
  // The days are the person's own: the zone follows summer time, the offset is the fallback.
  const zoneName=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}};
  function Journal({onOpen,onPanel}){
    const [state,setState]=useState(null),[error,setError]=useState(''),[note,setNote]=useState('');
    useEffect(()=>{let active=true;call('/api/workbench/journal?offset='+(-new Date().getTimezoneOffset())+'&zone='+encodeURIComponent(zoneName())).then((value)=>{if(active)setState(value);}).catch((failure)=>{if(active)setError(failure.message);});return()=>{active=false;};},[]);
    const copy=async(text,what)=>{try{await copyText(text);setNote(what+' is copied as Markdown.');}catch{setNote('This browser did not allow the copy.');}};
    const go=(run)=>(event)=>{if(event.type==='click'||event.key==='Enter')run();};
    const line=(key,title,note,state,run)=>h('div',{key,className:'vx-item vx-click',role:'button',tabIndex:0,onClick:go(run),onKeyDown:go(run)},h('div',{className:'vx-item-text'},h('strong',null,title),note&&h('span',null,note)),h('span',{className:'vx-pill'},state));
    return h('section',{'data-testid':'journal'},h('style',null,MARKS_CSS),h('h2',null,'Journal'),
      h('p',{className:'muted'},'What was done in the last 14 days, day by day: your chats with how their last turn of the day ended, and the mission runs with their outcome. Titles and states only, never the text of a message. A deleted chat is no longer listed.'),
      error&&h('p',{className:'error',role:'alert'},error),
      !state&&!error&&h('div',{className:'vx-empty'},'Loading…'),
      state&&state.partial&&h('p',{className:'muted'},'Some chats could not be read in time, so a few rows may be missing.'),
      state&&state.weeks.length>0&&h('div',{className:'row',style:{margin:'0 0 18px'}},state.weeks.map((week)=>h('button',{key:week.from,onClick:()=>copy(week.markdown,weekLabel(week,state.today).replace(/^t/,'T'))},'Copy '+weekLabel(week,state.today)+' as Markdown')),note&&h('span',{role:'status',className:'muted'},note)),
      state&&!state.days.length&&h('div',{className:'vx-empty'},'Nothing was recorded in the last 14 days.'),
      state&&state.days.map((day)=>h('div',{key:day.date,className:'vx-day','data-testid':'journal-day'},
        h('div',{className:'row',style:{marginBottom:10}},h('h2',null,(day.date===state.today?'Today, ':'')+day.name),h('span',{className:'grow'}),h('button',{'aria-label':'Copy '+day.name+' as Markdown',onClick:()=>copy(day.markdown,day.name)},'Copy as Markdown')),
        day.chats.map((chat)=>line('c'+chat.id,chat.title,chat.turns>1?`Chat · ${chat.turns} turns`:'Chat',chat.state,()=>onOpen(chat.id))),
        day.runs.map((run)=>line('r'+run.id,run.name,run.steps?`Mission run · ${run.steps} ${run.steps===1?'step':'steps'}`:'Mission run',run.state,()=>onPanel('missions'))),
        day.more>0&&h('p',{className:'muted'},`And ${day.more} more.`))));
  }
  function Page({onOpen,onPanel,onStart,onNew}){const {data,error,reload}=useWorkbench();const [tab,setTab]=useState(window.__vxLinkDraft?'rooms':'today'),[draft,setDraft]=useState(null),[link,setLink]=useState(window.__vxLinkDraft);
    useEffect(()=>{const take=()=>{if(window.__vxLinkDraft){setLink(window.__vxLinkDraft);setTab('rooms');}};window.addEventListener('vx-link-draft',take);return()=>window.removeEventListener('vx-link-draft',take);},[]);
    // "Start a fix": the chat that owns the work gets the instruction and is
    // opened; an item without a chat opens a new one with it in the composer.
    const onFix=async(item)=>{if(item.sessionId){await post('/api/workbench/act',{action:'fix',sessionId:item.sessionId,text:item.fix});onOpen(item.sessionId);}else onStart?.(item.fix);};
    // What the sidebar's New session does (dsh-client-ui-sidebar: uiWorkspace.startSession()).
    const newSession=()=>onNew?.();
    return h('div',{className:'vwb','data-testid':'workbench'},h('style',null,CSS),h('main',null,h('header',{className:'row'},h('div',null,h('h1',null,'Today'),h('p',{className:'muted'},new Date().toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long'}))),h('span',{className:'grow'}),h('button',{onClick:reload},'Refresh'),h('button',{className:'vx-primary',onClick:newSession},'+ New session')),h('nav',{'aria-label':'Today sections'},TABS.map(([value,name])=>h('button',{key:value,'aria-pressed':tab===value,onClick:()=>setTab(value)},name))),error&&h('p',{className:'error',role:'alert'},error),tab==='today'&&h(Today,{data,onOpen,onPanel,reload,onInbox:()=>setTab('attention')}),tab==='attention'&&h(Attention,{data,onOpen,onPanel,reload,onFix,onShare:(value)=>{setDraft(value);setTab('rooms');}}),tab==='journal'&&h(Journal,{onOpen,onPanel}),tab==='capture'&&h(Capture,{data,onOpen,reload}),tab==='templates'&&h(Templates,{data,reload}),tab==='context'&&h(Context,{data}),tab==='rooms'&&h(Links,{draft:link,onDraftConsumed:()=>{window.__vxLinkDraft=null;setLink(null);}}),tab==='rooms'&&h(Rooms,{draft,onDraftConsumed:()=>setDraft(null)})));}
  // All the bookmarks as one Markdown file, written by the server (workbench/marks.js).
  async function downloadBookmarks(){
    const file=await call('/api/workbench/bookmarks/export');
    const name=/^bookmarks(-\d{4}-\d\d-\d\d)?\.md$/.test(file.filename||'')?file.filename:'bookmarks.md';
    const url=URL.createObjectURL(new Blob([String(file.markdown??'')],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=name;link.style.display='none';document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    return name;
  }
  const notice=(message)=>{const note=document.createElement('div');note.setAttribute('role','status');note.textContent=message;note.style.cssText='position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147482000;max-width:min(520px,90vw);padding:10px 14px;border-radius:10px;font:13px/1.4 system-ui,sans-serif;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35));box-shadow:0 8px 30px rgba(0,0,0,.25)';document.body.append(note);setTimeout(()=>note.remove(),6000);};
  // Session templates: a named first prompt, with an optional environment and
  // capability profile. Managed here, offered above the composer of a new chat.
  function Templates({data,reload}){
    const empty={id:'',name:'',prompt:'',environmentId:'',capabilityProfileId:''};
    const [form,setForm]=useState(empty),[error,setError]=useState(''),[busy,setBusy]=useState(false),[options,setOptions]=useState({environments:[],profiles:[]});
    useEffect(()=>{let active=true;Promise.all([call('/api/environments/state').catch(()=>({})),call('/api/capability-profiles/state').catch(()=>({}))]).then(([env,cap])=>{if(active)setOptions({environments:env.environments||[],profiles:cap.profiles||[]});});return()=>{active=false;};},[]);
    const set=(key)=>(event)=>setForm((value)=>({...value,[key]:event.target.value}));
    async function act(body){setBusy(true);setError('');try{await post('/api/workbench/act',body);reload();return true;}catch(error){setError(error.message);return false;}finally{setBusy(false);}}
    async function save(event){event.preventDefault();if(await act({action:'template.save',...form,id:form.id||undefined}))setForm(empty);}
    const nameOf=(list,id)=>list.find((item)=>item.id===id)?.name||list.find((item)=>item.id===id)?.title||'';
    const templates=data?.templates||[];
    return h('section',{'data-testid':'templates'},h('h2',null,'Session templates'),h('p',{className:'muted'},'A template is a first prompt you reuse, with the environment and capability profile it should start in. Templates appear above the composer of every new chat. Write a blank as {{name}}, or {{name|default}}: when you use the template, a small form asks for each value first.'),
      error&&h('p',{className:'error',role:'alert'},error),
      !templates.length?h('p',{className:'muted'},'No template yet. Save your first one below.'):h('ul',null,templates.map((item)=>h('li',{key:item.id},h('div',{className:'row'},h('strong',null,item.name),h('span',{className:'grow'}),h('button',{onClick:()=>setForm({...empty,...item}),disabled:busy},'Edit'),h('button',{onClick:()=>act({action:'template.delete',id:item.id}),disabled:busy},'Delete')),h('p',{className:'muted'},[nameOf(options.environments,item.environmentId),nameOf(options.profiles,item.capabilityProfileId)].filter(Boolean).join(' · ')),item.blanks&&item.blanks.length>0&&h('p',{className:'muted'},'Asks for: '+item.blanks.map((blank)=>blank.name).join(', ')),item.left&&item.left.length>0&&h('p',{className:'muted'},leftNote(item.left)),h('p',null,item.prompt.length>240?item.prompt.slice(0,240)+'…':item.prompt)))),
      h('form',{onSubmit:save},h('h2',null,form.id?'Edit template':'New template'),h('div',{className:'grid'},h('label',null,h('span',null,'Name'),h('input',{value:form.name,onChange:set('name'),required:true,maxLength:80,placeholder:'Review a pull request'})),
        h('label',null,h('span',null,'Environment (optional)'),h('select',{value:form.environmentId,onChange:set('environmentId')},h('option',{value:''},'Keep the default'),options.environments.map((item)=>h('option',{key:item.id,value:item.id},item.name||item.title||item.id)))),
        h('label',null,h('span',null,'Capability profile (optional)'),h('select',{value:form.capabilityProfileId,onChange:set('capabilityProfileId')},h('option',{value:''},'Keep the default'),options.profiles.map((item)=>h('option',{key:item.id,value:item.id},item.name||item.id))))),
        h('label',null,h('span',null,'First prompt'),h('textarea',{value:form.prompt,onChange:set('prompt'),required:true,maxLength:8000,rows:6,placeholder:'What the chat should start with. You can still edit it before sending.'})),
        h('div',{className:'row'},h('button',{type:'submit',disabled:busy},form.id?'Save changes':'Save template'),form.id&&h('button',{type:'button',onClick:()=>setForm(empty)},'Cancel'))));
  }
  // A template asks for 12 blanks at most. The others stay in the text as written, and this says which.
  function leftNote(names){
    if(!names||!names.length)return '';
    const shown=names.slice(0,8).map((name)=>'{{'+name+'}}').join(', '),more=names.length-8;
    return `A template asks for 12 blanks at most. ${names.length===1?'This one stays':'These stay'} in the text as written: ${shown}${more>0?` and ${more} more`:''}.`;
  }
  function Icon(){return h('svg',{viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor',strokeWidth:1.6},h('path',{d:'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z',strokeLinejoin:'round'}));}
  // The sidebar row and the page; the panel keeps the key 'workbench', which links and the apps open.
  function apply(ctx){if(typeof window!=='undefined'){const panels=(window.__vertexPanels??=[]);if(!panels.some(([id])=>id==='workbench'))panels.unshift(['workbench','Today']);}ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'workbench',order:8,label:()=>'Today'},Icon));ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'workbench',inject:()=>({onNew:()=>ctx.uiWorkspace.startSession(),onStart:(prompt)=>ctx.uiWorkspace.startSession(undefined,{prompt,whenDraftExists:'replace'}),onOpen:(id)=>ctx.uiWorkspace.openSession(id),onPanel:async(id,sessionId)=>{if(id==='steel-browser'){if(sessionId)await ctx.uiWorkspace.openSession(sessionId);const sr=ctx.get?.('sidebarRight');if(sr){if(!sessionId||sr.mounted?.getSnapshot?.()===sessionId)sr.openTab('steel-browser');else{let attempts=0;const wait=()=>{if(sr.mounted?.getSnapshot?.()===sessionId)sr.openTab('steel-browser');else if(attempts++<40)setTimeout(wait,50);};wait();}}}else ctx.layout.selectPanel(id);}})},Page));}
  return {inject:['slots','uiWorkspace','layout','sessions','conversation'],apply,normalizeSources,todayView,markedView,tagWords,weekLabel,leftNote,recorderType,insertAt,micError,clock,plainPiece,bulkNote,fieldInstant,snoozedText,insteadText,dayHeading,weekDays,dayDefault,dayWords};
}});
