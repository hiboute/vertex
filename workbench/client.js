/* Workbench: deliberate attention, capture, context and sharing. */
window.__ModuleLoader__.load({id:'@local/workbench',factory:(require)=>{
  const React=require('react'),h=React.createElement;
  const {useState,useEffect,useRef,useCallback}=React;
  async function call(path,init={}){const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...init});let value={};try{value=await response.json();}catch{}if(!response.ok)throw new Error(value.error||`HTTP ${response.status}`);return value;}
  const post=(path,body)=>call(path,{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify(body)});
  // One list of recent sessions behind every panel's session field
  // (list="vx-sessions"): pick by title instead of pasting an id.
  if(typeof document!=='undefined'&&!window.__vxSessionList){window.__vxSessionList=true;let loadedAt=0;document.addEventListener('focusin',(event)=>{if(event.target?.getAttribute?.('list')!=='vx-sessions'||Date.now()-loadedAt<15000)return;loadedAt=Date.now();let list=document.getElementById('vx-sessions');if(!list){list=document.createElement('datalist');list.id='vx-sessions';document.body.appendChild(list);}call('/api/workbench/state').then((state)=>{list.replaceChildren(...(state.sessions||[]).map((row)=>{const option=document.createElement('option');option.value=row.id;option.label=(row.running?'Running: ':'')+row.title;return option;}));}).catch(()=>{loadedAt=0;});});}
  const date=(value)=>value?new Date(value).toLocaleString():'';
  const label=(value)=>String(value||'').replaceAll('_',' ').replaceAll('-',' ');
  // One look for the panels (the "Grouped" design): header, segmented tabs,
  // buttons, fields, tables and cards share these rules, whatever each panel's
  // own stylesheet says. The sidebar rows are no longer grouped here: the list
  // is short (@local/sidebar-more) and More groups the other pages under Work,
  // Build and Lab. Selectors use the rows' accessible names, which are ours.
  const KIT_ROOTS='[data-slot="main"][data-slot]>:is(.vwb,.vm-page,.vkm,.vrt,.vcp,.il,.compute-lab)';
  const NAV='nav[aria-label="Global panels"]';
  const KIT=`
${NAV} button[data-vx-count]::after,.vx-count{content:attr(data-vx-count);margin-left:auto;min-width:18px;box-sizing:border-box;padding:0 6px;border-radius:9px;font-size:11px;line-height:18px;text-align:center;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.18));color:var(--dsw-alias-label-secondary,inherit)}
${NAV} button[aria-label="Today"][data-vx-count]::after,.vx-count[data-vx-trailing="Today"]{background:var(--dsw-alias-state-business-primary,#4d6bfe);color:#fff}
[data-sidebar-collapsed] ${NAV} button[data-vx-count]::after,.vx-count:empty{display:none}
${KIT_ROOTS}{font:14px/1.5 inherit;color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-bg-base,transparent)}
[data-slot="main"][data-slot]>:is(.vwb,.vm-page,.vkm,.vrt,.compute-lab){padding:32px 40px 80px;box-sizing:border-box}
[data-slot="main"][data-slot]>.vwb>main,[data-slot="main"][data-slot]>.vm-page>.vm-wrap,[data-slot="main"][data-slot]>.vkm>.vkm-wrap{max-width:1100px;margin:0 auto;padding:0}
${KIT_ROOTS} h1{font-size:26px;line-height:1.25;font-weight:700;letter-spacing:-.01em;margin:0}
${KIT_ROOTS} h1+p,${KIT_ROOTS} h1+div{margin:6px 0 14px;font-size:15px;color:var(--dsw-alias-label-secondary,inherit)}
${KIT_ROOTS} h2{font-size:15px;line-height:1.4;font-weight:600;margin:0 0 12px}
${KIT_ROOTS} h3{font-size:14px;font-weight:600;margin:0 0 8px}
${KIT_ROOTS} :is(button,a[class*="button"]){font:inherit;font-size:14px;font-weight:500;line-height:20px;min-height:0;padding:7px 14px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,inherit);cursor:pointer;text-decoration:none}
${KIT_ROOTS} button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.1))}
${KIT_ROOTS} button:disabled{opacity:.5;cursor:default}
${KIT_ROOTS} button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:2px}
${KIT_ROOTS} :is(button[type=submit],button.primary,button.vx-primary){background:var(--dsw-alias-state-business-primary,#4d6bfe);border-color:transparent;color:#fff}
${KIT_ROOTS} :is(button[type=submit],button.primary,button.vx-primary):hover:not(:disabled){background:var(--dsw-alias-state-business-primary,#4d6bfe);filter:brightness(1.08)}
${KIT_ROOTS} :is(nav,div):has(>button[aria-pressed]){display:inline-flex;flex-wrap:wrap;gap:2px;padding:4px;margin:20px 0;border-radius:12px;background:color-mix(in srgb,currentColor 7%,transparent);width:auto;max-width:100%}
${KIT_ROOTS} :is(nav,div):has(>button[aria-pressed])>button{border:0!important;outline-offset:-2px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);padding:6px 14px;border-radius:9px;box-shadow:none}
${KIT_ROOTS} :is(nav,div):has(>button[aria-pressed])>button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe)}
${KIT_ROOTS} :is(nav,div):has(>button[aria-pressed])>button[aria-pressed=true]{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,inherit);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12)}
${KIT_ROOTS} :is(input:not([type=checkbox]):not([type=radio]):not([type=range]),select,textarea){font:inherit;color:inherit;box-sizing:border-box;padding:8px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:var(--dsw-alias-bg-base,transparent)}
${KIT_ROOTS} :is(input,select,textarea):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4d6bfe);outline-offset:1px}
${KIT_ROOTS} table{width:100%;border-collapse:collapse}
${KIT_ROOTS} th{text-align:left;font-size:13px;font-weight:500;color:var(--dsw-alias-label-secondary,inherit);padding:10px 8px;border:0;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:transparent}
${KIT_ROOTS} td{padding:14px 8px;border:0;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.25));vertical-align:middle}
${KIT_ROOTS} :is(.card,.vm-card,.vm-editor,.vrt-card,.vkm-card,.cl-card,article,fieldset){border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.3));border-radius:14px;background:var(--dsw-alias-bg-base,transparent);box-shadow:none}
`;
  // Phone width: dsh keeps its sidebar in the page's grid, which leaves the
  // chat 110 px beside an open sidebar and takes 56 px for the closed one.
  // Under 700 px the chat gets the whole width, the closed sidebar is only its
  // button, and the open one is a drawer above the chat that closes when a
  // chat or a page is chosen, or when the dimmed chat is tapped. The selectors
  // use dsh's slot names and state attributes, not its generated class names.
  // The drawer scrolls as a whole: on a short screen the pages list alone
  // filled it and the chats below had no room at all.
  const PHONE='(max-width:700px)';
  const FRAME='[data-slot="root"]>div';
  const SIDE=`${FRAME}>div:has(>[data-slot="sidebar"])`;
  // dsh 0.2.2 has a phone drawer of its own (data-sidebar-drawer on the frame, its "Open sidebar" in
  // shell.leading, a mask that closes it): these rules then step aside, but for the room Vertex pages keep for that button.
  const OWN=`${FRAME}:not([data-sidebar-drawer])`;
  const PHONE_CSS=`@media ${PHONE}{
${OWN}{grid-template-columns:0px minmax(0,1fr) minmax(0,0px)!important}
${OWN}>div:has(>[data-slot="sidebar"]){min-width:0;overflow:visible}
${OWN}>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div{position:fixed;top:0;left:0;bottom:0;z-index:60}
${OWN}[data-sidebar-collapsed]>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div{bottom:auto;width:52px!important;height:52px;overflow:hidden;background:transparent!important;border:0!important;box-shadow:none!important;z-index:40}
${OWN}[data-sidebar-collapsed]>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div>:not(:first-child){display:none!important}
${OWN}:not([data-sidebar-collapsed])>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div{width:min(86vw,320px)!important;box-shadow:0 0 40px rgba(0,0,0,.45)}
${OWN}:not([data-sidebar-collapsed])>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div{overflow-y:auto!important;overscroll-behavior:contain}
${OWN}:not([data-sidebar-collapsed])>div:has(>[data-slot="sidebar"])>[data-slot="sidebar"]>div>nav+div{flex:0 0 auto!important;height:70vh;min-height:320px}
${OWN}:not([data-sidebar-collapsed])::before{content:"";position:fixed;inset:0;z-index:59;background:rgba(0,0,0,.5)}
${OWN}[data-sidebar-collapsed] [data-slot="main"] header[data-window-drag]{padding-left:52px}
${FRAME}[data-sidebar-collapsed] ${KIT_ROOTS}{padding-top:26px}
}`;
  function installPhone(layout){
    if(typeof document==='undefined'||!document.head||document.getElementById('vx-phone')||!window.matchMedia)return;
    const style=document.createElement('style');style.id='vx-phone';style.textContent=PHONE_CSS;document.head.append(style);
    const phone=()=>window.matchMedia(PHONE).matches;
    // dsh's frame marks a closed sidebar with data-sidebar-collapsed; ctx.layout.toggleSidebar() is what its collapse button calls.
    const open=()=>{const frame=document.querySelector(FRAME);return !!frame&&!frame.hasAttribute('data-sidebar-collapsed');};
    const close=()=>{if(open())layout?.toggleSidebar?.();};
    document.addEventListener('click',(event)=>{
      if(!phone()||!open())return;
      const target=event.target;
      // The dimmed chat behind the drawer is the frame's own pseudo-element.
      if(target instanceof Element&&target.matches(FRAME)){close();return;}
      const side=document.querySelector(SIDE);
      if(!(target instanceof Element)||!side?.contains(target))return;
      const control=target.closest('a,button,[role="button"],[role="treeitem"],[role="option"],[role="link"]');
      // What opens a menu, a search or a folder leaves the drawer open; what
      // goes somewhere closes it.
      if(!control||control.matches('[aria-haspopup],[aria-expanded],[aria-label="Search sessions"],[aria-label="View options"],[aria-label="Add workspace"],[aria-label="More"]')||/^Show \d+ more/.test(control.textContent||''))return;
      setTimeout(close,120);
    },true);
  }
  function installKit(){if(typeof document==='undefined'||!document.head||document.getElementById('vx-kit'))return;const style=document.createElement('style');style.id='vx-kit';style.textContent=KIT;document.head.append(style);}
  // Counts beside Today and Missions in the sidebar, refreshed once a minute.
  // From dsh 0.2.3-alpha.4 they render in the row's `sidebar.panellist.trailing`
  // slot (PanelCount below); a dsh without that slot (0.2.2) gets the count as an
  // attribute of the row's button, drawn by the stylesheet. The button sits in
  // an entry box of the panel list, so it is found at any depth under the list.
  const counts={values:{},listeners:new Set(),get:(name)=>counts.values[name]||0,subscribe:(fn)=>{counts.listeners.add(fn);return()=>counts.listeners.delete(fn);}};
  const countText=(count)=>count>99?'99+':String(count);
  function watchCounts(){
    if(typeof document==='undefined'||window.__vxCounts)return;window.__vxCounts=true;
    const set=(name,count)=>{
      if(counts.values[name]!==count){counts.values[name]=count;for(const fn of counts.listeners)fn();}
      const row=document.querySelector(`${NAV} button[aria-label="${name}"]`);if(!row)return;
      if(count>0&&!row.querySelector('[data-vx-trailing]'))row.setAttribute('data-vx-count',countText(count));else row.removeAttribute('data-vx-count');
    };
    const read=async()=>{if(document.hidden)return;const [base,missions]=await Promise.all([call('/api/workbench/state').catch(()=>null),call('/api/missions/state').catch(()=>null)]);if(!base)return;const mine=(missions?.attention||[]).length;set('Missions',mine);set('Today',(base.attention||[]).length+mine+(Number(base.remindersDue)||0));};
    window.__vxCountsRefresh=read;setTimeout(read,4000);setInterval(read,60000);
  }
  // What a new approval or question does while you look elsewhere: a count in
  // the tab title, and a desktop notification once you allowed them.
  function pendingChange(seen,items,first){
    const ids=new Set(items.map((item)=>item.id));
    return {ids,fresh:first?[]:items.filter((item)=>!seen.has(item.id)),title:(base)=>(ids.size?`(${ids.size}) `:'')+String(base).replace(/^\(\d+\) /,'')};
  }
  // What an open tab may tell about: nothing during quiet hours or while it is quiet for a while (the gate's `quietNow` is both), and no kind that is off.
  function tabNotices(fresh,prefs){
    if(prefs?.quietNow)return [];
    return fresh.filter((item)=>prefs?.events?.[item.kind==='question'?'question':'approval']!==false).slice(0,3);
  }
  // Are these quiet hours at this instant, by the wall clock of their zone (the rule of
  // gate/notify.mjs)? null when it cannot be told here.
  function quietAt(quiet,ms){
    if(!quiet||typeof quiet!=='object')return null;
    if(!quiet.enabled)return false;
    const minutes=(value)=>{const found=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value??''));return found?Number(found[1])*60+Number(found[2]):null;};
    const start=minutes(quiet.start),end=minutes(quiet.end);
    if(start===null||end===null)return null;
    if(start===end)return false;
    let minute;
    try{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:quiet.timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms));minute=Number(parts.find((part)=>part.type==='hour').value)%24*60+Number(parts.find((part)=>part.type==='minute').value);}catch{return null;}
    if(!Number.isFinite(minute))return null;
    return start<end?minute>=start&&minute<end:minute>=start||minute<end;
  }
  // The push choices as they were last read. When a later read fails, the last ones
  // stand, with the quiet hours worked out for now, so that a failed read does not
  // tell everything. Only with no choices ever read is nothing held back.
  // "Quiet for a while" is kept as the time it still lasted (`pauseMs`), counted on the clock of this page.
  function keptChoices(){
    let last=null,until=0;
    return (prefs,now=Date.now())=>{
      if(prefs&&typeof prefs==='object'&&prefs.events&&typeof prefs.events==='object'){last=prefs;until=Number(prefs.pauseMs)>0?now+Number(prefs.pauseMs):0;return prefs;}
      if(!last)return null;
      const quietNow=quietAt(last.quiet,now),paused=now<until;
      return {...last,pauseMs:paused?until-now:0,quietNow:paused||(quietNow===null?last.quietNow===true:quietNow)};
    };
  }
  function watchPending(ctx){
    if(typeof document==='undefined'||window.__vxPending)return;window.__vxPending=true;
    let seen=new Set(),first=true,reminded=null,retitle=(base)=>base;const choices=keptChoices();
    // The app rewrites the tab title when you change chat: put the count back.
    const title=()=>{const next=retitle(document.title);if(next!==document.title)document.title=next;};
    const head=document.querySelector('title');if(head&&typeof MutationObserver!=='undefined')new MutationObserver(title).observe(head,{childList:true,characterData:true,subtree:true});
    const read=async()=>{
      const front=!document.hidden&&document.hasFocus();
      const value=await call('/api/workbench/pending'+(front?'?front=1':'')).catch(()=>null);if(!value)return;
      const change=pendingChange(seen,value.pending||[],first);seen=change.ids;first=false;
      retitle=change.title;title();
      if(change.fresh.length)window.__vxCountsRefresh?.();
      // A reminder that came due since the last reading: Today and its count follow, and a page in front says it.
      const due=Array.isArray(value.reminders)?value.reminders:[],news=reminded?due.filter((item)=>!reminded.has(item.id)):[];reminded=new Set(due.map((item)=>item.id));
      // A reminder the list still shows as due and that is no longer so (Done or In an hour on its notification, known to the agent since; another device): the list is read again.
      const gone=(chatReminders.get()?.due||[]).some((item)=>!reminded.has('reminder:'+item.id+':'+Math.floor(Date.parse(item.toldAt??item.dueAt)/60000).toString(36)));
      if(news.length||gone){window.__vxCountsRefresh?.();chatReminders.load().catch(()=>{});}
      if(!change.fresh.length&&!news.length)return;
      // The same choices as for a push: the kinds that are off, quiet hours, and quiet for a while. They are read at each
      // reading that has something to tell, so quiet asked for elsewhere (the inbox page, a phone) holds here at once.
      // An answer that does not come (a stalled connection) counts as a failed read after a moment: the tab must not wait on it for ever.
      const prefs=choices(await Promise.race([call('/__harness/api/push',{headers:{'x-harness':'1'}}),new Promise((_,late)=>setTimeout(late,5000))]).catch(()=>null));
      // Quiet for a while: nothing pops up in the page either. Today, the counts and the inbox still have it.
      if(front&&!(prefs?.pauseMs>0))for(const item of news.slice(0,3))notice(item.title+(item.message?'. '+item.message:''));
      if(typeof Notification==='undefined'||Notification.permission!=='granted'||(!document.hidden&&document.hasFocus()))return;
      for(const item of [...tabNotices(change.fresh,prefs),...reminderNotices(news,prefs)]){try{const note=new Notification(item.title||'Vertex Harness needs you',{body:item.message||'',tag:item.id});note.onclick=()=>{window.focus();if(item.sessionId)ctx.uiWorkspace.openSession(item.sessionId);else ctx.layout.selectPanel('workbench');note.close();};}catch{}}
    };
    setTimeout(read,3000);setInterval(read,15000);
    // A notification that was clicked while no page was open, or from the worker.
    const go=(target)=>{if(target?.sessionId)ctx.uiWorkspace.openSession(target.sessionId);else if(target?.panel)ctx.layout.selectPanel(target.panel);};
    const hash=/^#vx-(open|panel)=([\w.:-]{1,160})$/.exec(location.hash);
    if(hash){history.replaceState(null,'',location.pathname+location.search);setTimeout(()=>go(hash[1]==='open'?{sessionId:decodeURIComponent(hash[2])}:{panel:hash[2]}),1200);}
    // The "New chat" shortcut on the icon of the installed app (gate/pwa.mjs).
    if(location.hash==='#vx-new=1'){history.replaceState(null,'',location.pathname+location.search);setTimeout(()=>{try{ctx.uiWorkspace.startSession();}catch{}},1200);}
    try{navigator.serviceWorker?.addEventListener('message',(event)=>{if(event.data?.type==='vx-open')go(event.data);});}catch{}
  }
  // Read-only links for someone outside the harness (gate/shares.mjs): a
  // reviewed copy of a chat or a text, on a plain page, until it expires.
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
  // Whether this device says it is on the clocks of that zone. A device whose zone the harness does not know gets the days of UTC, and is told so.
  const sameZone=(zone)=>zoneName()===zone||new Date().getTimezoneOffset()===0&&['UTC','Etc/UTC','GMT','Etc/GMT','Etc/Unknown',''].includes(zoneName());
  const REMIND_CHOICES=[['hour','In an hour'],['tomorrow','Tomorrow morning'],['week','Next week']];
  // How a reminder can repeat (workbench/reminders.js): what the dialog offers, and how Today says it.
  const REMIND_REPEATS=[['','Once','once'],['day','Every day','every day'],['weekdays','Every week day (Monday to Friday)','every week day'],['week','Every week','every week']];
  const repeatText=(repeat)=>REMIND_REPEATS.find(([id])=>id&&id===repeat)?.[2]||'';
  // When a repeating reminder comes next, in words: what the server says of its series ("then every Tuesday at 09:00",
  // with its zone when that is not the one of this device), or how it repeats when the list is an older one.
  const thenText=(item)=>!repeatText(item?.repeat)?'':typeof item.then==='string'&&item.then?item.then:'then '+repeatText(item.repeat);
  const heldReminder=(id)=>{const held=chatReminders.get();return held?[...held.due,...held.upcoming].find((item)=>item.id===id):null;};
  const whenText=(value)=>{const at=new Date(value);return Number.isNaN(at.getTime())?'':at.toLocaleString(undefined,{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});};
  // The value of a date and time field (the clock of this device) as an instant, or '' when it is not one.
  const fieldInstant=(value)=>{const at=new Date(String(value||''));return value&&!Number.isNaN(at.getTime())?at.toISOString():'';};
  // What a page may tell about due reminders by a desktop notification: nothing in quiet hours, nothing when the kind is off.
  const reminderNotices=(fresh,prefs)=>prefs?.quietNow||prefs?.events?.reminder===false?[]:fresh.slice(0,3);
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
  // "Remind me of this chat" in the menu of a chat in the sidebar.
  function createRemindMenuItem(require){
    return function RemindMenuItem({sessionId,useMenuOpenState}){
      const [,setMenuOpen]=useMenuOpenState?useMenuOpenState():[false,()=>{}];
      const run=()=>{setMenuOpen(false);remindDialog(sessionId);};
      let MenuItemButton=null;try{MenuItemButton=require('@deepseek-ai/dsh-client-ui-primitives').MenuItemButton;}catch{/* a plain button below */}
      if(MenuItemButton)return h(MenuItemButton,{onSelect:run},'Remind me of this chat');
      return h('button',{type:'button',role:'menuitem',onClick:run},'Remind me of this chat');
    };
  }
  // The Move choice of a row of the week view. A pointer or a touch moves at once, as a choice does. With the keyboard the
  // arrows go through the days and move nothing (a closed list changes at each arrow, and the first day would be the only one
  // in reach): Enter moves, Escape or leaving the choice gives it up. It is never disabled: the keyboard keeps its place.
  // Enter is heard when it goes down (the list is closed) and when it comes up (it just closed an open list on a day).
  // The words for a device whose time zone the harness does not know: the days and hours of Next 7 days, and those of Move, are then on UTC clocks.
  const UTC_WORDS='These days and hours are on UTC clocks: the harness does not know the time zone of this device.';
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
  // The bookmark button in the row of actions under a finished answer.
  function BookmarkAction({messageId,sessionId}){
    const list=useBookmarks(),[busy,setBusy]=useState(false);
    useEffect(()=>{answerMarks.ensure();},[]);
    const session=sessionId||window.__vxSession;
    if(!messageId||!session)return null;
    const on=(list||[]).some((item)=>item.sessionId===session&&item.messageId===String(messageId));
    const label=on?'Remove the bookmark':'Bookmark this answer';
    const toggle=async()=>{setBusy(true);try{await answerMarks.set(session,String(messageId),!on);}catch(error){notice(error.message);}finally{setBusy(false);}};
    return h('button',{type:'button','data-testid':'bookmark-answer','data-vx-bookmark':session+'/'+messageId,'aria-label':label,title:label,'aria-pressed':on,disabled:busy,onClick:toggle,style:{display:'inline-flex',alignItems:'center',justifyContent:'center',width:28,height:28,padding:0,border:0,borderRadius:8,cursor:'pointer',background:'transparent',color:on?'var(--dsw-alias-label-primary,currentColor)':'var(--dsw-alias-label-secondary,currentColor)'}},
      h('svg',{viewBox:'0 0 24 24',width:16,height:16,fill:on?'currentColor':'none',stroke:'currentColor',strokeWidth:1.7,'aria-hidden':true},h('path',{d:'M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z',strokeLinejoin:'round'})));
  }
  // The days are the person's own: the zone follows summer time, the offset is the fallback.
  const zoneName=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||'';}catch{return '';}};
  // Download a chat as a Markdown file. The server writes the text (title,
  // date, model, the turns); the page only saves it under the name it is given.
  async function downloadMarkdown(sessionId){
    const file=await call('/api/workbench/export?sessionId='+encodeURIComponent(sessionId));
    const name=/^[a-z0-9-]{1,80}\.md$/.test(file.filename||'')?file.filename:'chat.md';
    const url=URL.createObjectURL(new Blob([String(file.markdown??'')],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=name;link.style.display='none';document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    return name;
  }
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
  // "Download as Markdown" in the menu of a chat in the sidebar, after dsh's
  // own rows. dsh's menu button gives the row its look; a plain button stands
  // in where that module is not there.
  function createExportMenuItem(require){
    return function ExportMenuItem({sessionId,useMenuOpenState}){
      const [,setMenuOpen]=useMenuOpenState?useMenuOpenState():[false,()=>{}];
      const run=()=>{setMenuOpen(false);downloadMarkdown(sessionId).catch((error)=>notice(error.message));};
      let MenuItemButton=null;try{MenuItemButton=require('@deepseek-ai/dsh-client-ui-primitives').MenuItemButton;}catch{/* a plain button below */}
      if(MenuItemButton)return h(MenuItemButton,{onSelect:run},'Download as Markdown');
      return h('button',{type:'button',role:'menuitem',onClick:run},'Download as Markdown');
    };
  }
  // Move the open chat between the cloud and a Mac (environments bundle, POST /api/environments/move): the same chat
  // goes on; its folder (branch, commits, changes, new files) is copied to the other place and its tools act there.
  function moveDialog(sessionId){
    if(typeof document==='undefined'||!sessionId)return;
    const before=document.getElementById('vx-move');before?.vxClose?.();before?.remove();
    const make=(tag,props={},...children)=>{const node=document.createElement(tag);for(const [key,value] of Object.entries(props)){if(key==='style')node.style.cssText=value;else if(key==='text')node.textContent=value;else node.setAttribute(key,value);}node.append(...children);return node;};
    const BUTTON='font:inherit;cursor:pointer;padding:8px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit';
    const FIELD='font:inherit;color:inherit;box-sizing:border-box;padding:8px 10px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.4));background:var(--dsw-alias-bg-base,transparent);min-width:0;width:100%';
    const status=make('p',{role:'status','data-testid':'move-status',style:'margin:10px 0 0;opacity:.75;overflow-wrap:anywhere',text:'Looking where this chat can go…'});
    const body=make('div');
    const root=make('div',{id:'vx-move','data-testid':'move-dialog',role:'dialog','aria-modal':'true','aria-label':'Move this chat',style:'position:fixed;inset:0;z-index:2147482000;background:rgba(0,0,0,.32);display:flex;justify-content:center;align-items:flex-start;padding:12vh 16px 0;font:14px/1.4 system-ui,sans-serif'});
    let busy=false;
    const close=()=>{if(busy)return;root.remove();document.removeEventListener('keydown',keys,true);};
    const keys=(event)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}};
    root.vxClose=close;
    const cancel=make('button',{type:'button',style:BUTTON+';margin-left:auto',text:'Cancel'});cancel.onclick=close;
    const card=make('div',{style:'width:min(500px,100%);box-sizing:border-box;padding:18px;border-radius:14px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35));box-shadow:0 8px 30px rgba(0,0,0,.25)'},
      make('strong',{style:'display:block;font-size:16px',text:'Move this chat'}),
      make('div',{style:'margin-top:2px;opacity:.7',text:'The conversation, its model and its connectors stay as they are. Its folder moves: the branch, its commits, staged and unstaged changes and new files. Files git ignores stay behind, and the old folder keeps its changes in a git stash.'}),
      body,status,make('div',{style:'display:flex;margin-top:14px'},cancel));
    root.append(card);root.addEventListener('mousedown',(event)=>{if(event.target===root)close();});
    document.addEventListener('keydown',keys,true);document.body.append(root);cancel.focus();
    const go=async(to,label)=>{
      if(busy)return;busy=true;status.textContent='Moving to '+label+'… this copies the folder and can take a minute.';
      for(const b of body.querySelectorAll('button,input,select'))b.disabled=true;
      try{let result=await post('/api/environments/move',{sessionId,to});
        // A long move answers with its progress: follow it until it is done.
        const STEPS={checking:'Checking both places',packing:'Packing the folder',copying:'Copying',unpacking:'Unpacking it there',finishing:'Cleaning up the old folder'};
        while(result.move&&!result.moved){const m=result.move;if(m.state==='failed')throw new Error(m.error||'The move failed.');if(m.state==='done'){result=m.result;break;}
          status.textContent=(STEPS[m.step]||'Moving')+(m.step==='copying'&&m.size?' ('+Math.round(100*m.copied/m.size)+'%)':'')+'…';
          await new Promise((r)=>setTimeout(r,1500));result={move:(await call('/api/environments/move?sessionId='+encodeURIComponent(sessionId))).move};}
        busy=false;close();
        const m=result.moved;notice('Moved to '+label+': '+m.to.path+(m.branch?' on '+m.branch:'')+'. Send your next message to continue there.');}
      catch(error){busy=false;status.textContent=error.message;for(const b of body.querySelectorAll('button,input,select'))b.disabled=false;}
    };
    call('/api/environments/move?sessionId='+encodeURIComponent(sessionId)).then((o)=>{
      status.textContent=o.refusal||(o.from.kind==='device'?'This chat works in '+o.from.path+' on '+(o.from.device?.name||'a Mac')+'.':'This chat works in '+o.from.path+' on the harness server.');
      if(o.refusal)return;
      if(o.cloud){const b=make('button',{type:'button','data-testid':'move-cloud',style:BUTTON+';margin-top:12px',text:'Continue in the cloud'});b.onclick=()=>go('cloud','the cloud');body.append(b);}
      for(const d of o.devices){
        const list=make('datalist',{id:'vx-move-folders-'+d.id},...(d.folders||[]).map((f)=>make('option',{value:f})));
        const folder=make('input',{type:'text','aria-label':'Folder on '+d.name,list:list.id,style:FIELD,value:d.suggested||''});
        const b=make('button',{type:'button','data-testid':'move-device',style:BUTTON,text:'Continue on '+d.name});
        b.onclick=()=>go({deviceId:d.id,root:folder.value.trim()||undefined},d.name);
        if(!d.online){b.disabled=true;b.title='Open Vertex on '+d.name+' first.';}
        body.append(make('div',{style:'margin-top:12px;display:grid;gap:6px'},make('span',{style:'font-size:12.5px;opacity:.75',text:d.name+(d.online?'':' (offline: open Vertex on it)')+' · folder (a clean clone of the same repository, or a new or empty folder)'}),folder,list,b));
      }
      if(!o.cloud&&!o.devices.length)status.textContent+=' No Mac has connected yet: open Vertex for Mac, signed in to this harness, then try again.';
    }).catch((error)=>{status.textContent=error.message;});
  }
  // Cmd+K palette (vertex-defaults/page.js sends the key here): one search over panels,
  // recent sessions, what needs attention, missions and project knowledge.
  function createPalette(ctx){
    // Today, Missions and Compute are plugins now: they add themselves below when they are active.
    const PANELS=[['automations','Automations'],['project-memory','Knowledge'],['runtime-tools','Runners & previews'],['capability-profiles','Capabilities']];
    // The panels of the plugins installed here: each one adds itself (window.__vertexPanels: [id, title]).
    const allPanels=()=>[...PANELS,...(Array.isArray(window.__vertexPanels)?window.__vertexPanels:[]).filter((p)=>Array.isArray(p)&&typeof p[0]==='string'&&typeof p[1]==='string'&&!PANELS.some(([id])=>id===p[0]))];
    const panel=(id)=>()=>ctx.layout.selectPanel(id);
    const toast=notice;
    // Continue the open chat in a new one: the server writes the hand-off, a
    // new chat of the same workspace opens with it in the composer, and
    // nothing is sent for you.
    const handoff=async()=>{
      const from=window.__vxSession;if(!from){toast('Open the chat you want to continue first.');return;}
      try{
        const result=await post('/api/workbench/act',{action:'handoff',sessionId:from});
        ctx.uiWorkspace.startSession(undefined,{prompt:result.text,whenDraftExists:'replace'});
        toast('The hand-off is in the composer. Say what you want next, then send.');
      }catch(error){toast(error.message);}
    };
    // A read-only link to the open chat: its text goes to Today, Rooms, where
    // it is read and confirmed before any link exists.
    const shareLink=async()=>{
      const from=window.__vxSession;if(!from){toast('Open the chat you want to share first.');return;}
      try{
        const result=await post('/api/workbench/act',{action:'share.text',sessionId:from});
        window.__vxLinkDraft={kind:'session',title:result.title,body:result.text};
        ctx.layout.selectPanel('workbench');window.dispatchEvent(new Event('vx-link-draft'));
        toast('Read the text, then make the link.');
      }catch(error){toast(error.message);}
    };
    const download=async()=>{
      const from=window.__vxSession;if(!from){toast('Open the chat you want to download first.');return;}
      try{toast('Saved as '+await downloadMarkdown(from)+'.');}catch(error){toast(error.message);}
    };
    // A module an admin switched off (gate/switches.mjs) leaves the palette as it leaves the sidebar:
    // the gate writes the names of the hidden rows in a meta tag of the page.
    const switchedOff=()=>{try{const rows=JSON.parse(document.querySelector('meta[name="harness-switched-off"]')?.content||'[]');return Array.isArray(rows)?rows:[];}catch{return [];}};
    const base=()=>[...allPanels().filter(([,title])=>!switchedOff().includes(title)).map(([id,title])=>({kind:'Panel',title,run:panel(id)})),{kind:'Action',title:'Continue this chat in a new one',note:'hand-off',run:handoff},{kind:'Action',title:'Move this chat to a Mac or the cloud',note:'continue it elsewhere',run:()=>{const from=window.__vxSession;if(!from){toast('Open the chat you want to move first.');return;}moveDialog(from);}},{kind:'Action',title:'Share this chat with a link',note:'read only, expires',run:shareLink},{kind:'Action',title:'Download this chat as Markdown',note:'.md file',run:download},{kind:'Action',title:'Remind me of this chat',note:'in an hour, tomorrow, a time you choose',run:()=>{const from=window.__vxSession;if(!from){toast('Open the chat you want to be reminded of first.');return;}remindDialog(from);}},{kind:'Action',title:'Download all bookmarks as Markdown',note:'.md file',run:async()=>{try{toast('Saved as '+await downloadBookmarks()+'.');}catch(error){toast(error.message);}}},{kind:'Help',title:'Keyboard shortcuts',note:'?',run:()=>window.__vertexShortcuts?.open()}];
    let root=null,input=null,list=null,items=[],shown=[],index=0;
    // Chats whose title or messages hold what is typed. The server searches
    // (the person's own chats only); the page waits for a pause in the typing
    // and drops the answer to an earlier query.
    let chats=[],shownChats=[],chatNote='',chatTimer=null,chatAbort=null,knowledge=[];
    // The chats found stay on screen while the next search runs (about 0.3 s after the text
    // changes), and `chatsFor` says which text they answer: Enter never opens a row of an earlier
    // text. It waits for the rows of this one (`awaited`) instead. The knowledge rows of an
    // earlier text are taken away at once.
    let chatsFor='',awaited=null;
    const asked=(value)=>value.trim().slice(0,100);
    const onlyBookmarks=(value)=>/^bookmark:/i.test(value.trim());
    const stopChats=()=>{clearTimeout(chatTimer);chatTimer=null;if(chatAbort)chatAbort.abort();chatAbort=null;};
    const findChats=(value)=>{
      stopChats();const query=asked(value);awaited=null;knowledge=[];
      // "bookmark:" lists the marked answers, which the page already holds.
      if(query.length<2||onlyBookmarks(query)){chats=[];chatNote='';chatsFor=query;return;}
      chatNote='Searching chats…';
      chatTimer=setTimeout(()=>{
        const abort=chatAbort=new AbortController();
        call('/api/workbench/search?q='+encodeURIComponent(query),{signal:abort.signal}).then((found)=>{
          if(chatAbort!==abort||!root)return;
          chatsFor=query;chats=Array.isArray(found.results)?found.results:[];chatNote=chats.length?(found.truncated?'the most recent matches':''):found.tags&&!query.replace(/(^|\s)tag:\S+/gi,'').trim()?'No chat has this tag.':'No chat holds this text.';render();settle();
        }).catch((error)=>{if(chatAbort!==abort||!root)return;chatsFor=query;chats=[];chatNote=error.name==='AbortError'?'':'Chat search is not available right now.';render();settle();});
        // Memories and artifact names of the person's projects (project-memory/search.js). A row opens the project at that entry.
        call('/api/project-memory/search?q='+encodeURIComponent(query),{signal:abort.signal}).then((found)=>{if(chatAbort!==abort||!root)return;knowledge=(found.results||[]).map((hit)=>({kind:hit.kind==='artifact'?'Artifact':'Knowledge',title:text(hit.title),note:text(hit.project).slice(0,40),run:()=>{window.__vxKnowledgeOpen={projectId:hit.projectId,kind:hit.kind,id:hit.id};ctx.layout.selectPanel('project-memory');window.dispatchEvent(new Event('vx-knowledge-open'));}}));render();}).catch(()=>{if(chatAbort===abort){knowledge=[];if(root)render();}});
      },220);
    };
    // After a chat opens, bring the matching message into view when the page
    // shows it. Best effort: the conversation is dsh's own, so this only looks
    // for the matched words in what is on screen and gives up after 3 seconds.
    const reveal=(hit)=>{
      const needle=(hit.parts||[]).find((part)=>part.hit)?.text?.toLowerCase();if(!needle)return;
      let tries=0;
      const look=()=>{
        if(tries++>12)return;
        if(window.__vxSession!==hit.sessionId){setTimeout(look,250);return;}
        const found=textOnScreen(needle);
        if(!found){setTimeout(look,250);return;}
        flash(found);
      };
      setTimeout(look,250);
    };
    const openChat=(hit)=>()=>{ctx.uiWorkspace.openSession(hit.sessionId);if(hit.where==='message')reveal(hit);};
    // A snippet arrives as parts of plain text. Each part is written with
    // textContent, so nothing a chat says is ever read as markup.
    const marked=(parts,fallback)=>{const span=document.createElement('span');if(!parts||!parts.length){span.textContent=fallback||'';return span;}for(const part of parts){const piece=document.createElement(part.hit?'mark':'span');piece.textContent=String(part.text??'');if(part.hit)piece.style.cssText='background:rgba(77,107,254,.3);color:inherit;border-radius:3px;padding:0 1px';span.append(piece);}return span;};
    const day=(value)=>{const time=new Date(value);return value&&!Number.isNaN(time.getTime())?time.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):'';};
    const ROW='display:flex;gap:10px;align-items:baseline;padding:8px 12px;border-radius:8px;cursor:pointer',SELECTED=';background:var(--dsw-alias-fill-secondary,rgba(128,128,128,.16))',EARLIER=';opacity:.5',// a chat that answers an earlier text, until those of this text arrive
      ONE_LINE='min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    const chatRow=(hit,i)=>{
      const row=document.createElement('div');row.setAttribute('role','option');row.setAttribute('aria-selected',String(i===index));row.setAttribute('data-testid','palette-chat');row.style.cssText=ROW+(i===index?SELECTED:'')+(chatsFor!==asked(input.value)?EARLIER:'');
      const kind=document.createElement('span');kind.textContent=hit.role==='user'?'You wrote':hit.role==='assistant'?'Answer':hit.where==='tag'?'Tag':'Title';kind.style.cssText='flex:none;width:86px;font-size:12px;opacity:.6';
      const body=document.createElement('span');body.style.cssText='flex:1;min-width:0;display:grid;gap:2px';
      const title=marked(hit.titleParts,String(hit.title??''));title.style.cssText=ONE_LINE;body.append(title);
      if(hit.parts&&hit.parts.length){const piece=marked(hit.parts);piece.style.cssText=ONE_LINE+';font-size:12.5px;opacity:.75';body.append(piece);}
      const date=document.createElement('span');date.textContent=day(hit.date);date.style.cssText='flex:none;font-size:12px;opacity:.6';
      row.append(kind,body,date);row.onmousemove=()=>{if(index!==i){index=i;render();}};row.onclick=()=>pick({run:openChat(hit)});return row;
    };
    const text=(value)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,140);
    const close=()=>{stopChats();chats=[];chatNote='';knowledge=[];chatsFor='';awaited=null;if(root){root.remove();root=null;}};
    // Enter on the selected row. A panel, an action, a session or a knowledge row answers the text
    // as it is now, so it opens at once. A chat that was found opens only when it answers this
    // text; while that search runs, Enter is kept and acts when its rows are here.
    const enter=()=>{
      if(!root)return;
      if(shown[index]){pick(shown[index]);return;}
      const query=asked(input.value);
      if(chatsFor!==query){awaited=query;return;}
      awaited=null;
      if(shownChats[index-shown.length])pick({run:openChat(shownChats[index-shown.length])});
    };
    // The chats of a search arrived: an Enter that waited for them acts now, if the text is still the same.
    const settle=()=>{if(!root||awaited===null)return;const query=asked(input.value);if(awaited!==query){awaited=null;return;}if(chatsFor===query)enter();};
    const pick=(item)=>{close();try{item.run();}catch{}};
    // "bookmark:" alone lists every bookmark, the latest first; words after it narrow the list.
    const match=(query)=>{const only=onlyBookmarks(query);const terms=(only?query.trim().slice(9):query).toLowerCase().split(/\s+/).filter(Boolean);const hits=items.filter((item)=>{if(only&&item.kind!=='Bookmark')return false;const hay=(item.title+' '+item.kind+' '+(item.note||'')+' '+(item.words||'')).toLowerCase();return terms.every((term)=>hay.includes(term));});if(only)return hits.slice(0,40);const first=terms[0]||'';return hits.sort((a,b)=>Number(b.title.toLowerCase().startsWith(first))-Number(a.title.toLowerCase().startsWith(first))).slice(0,12);};
    const render=(follow)=>{
      if(!root)return;
      shown=match(input.value).concat(knowledge);
      // A chat found only by its title is already in the list as a session.
      const listed=new Set(shown.filter((item)=>item.kind==='Session').map((item)=>item.id));
      shownChats=chats.filter((hit)=>hit.where!=='title'||!listed.has(hit.sessionId));
      const total=shown.length+shownChats.length;index=Math.min(index,Math.max(0,total-1));
      const rows=shown.map((item,i)=>{const row=document.createElement('div');row.setAttribute('role','option');row.setAttribute('aria-selected',String(i===index));row.style.cssText=ROW+(i===index?SELECTED:'');const kind=document.createElement('span');kind.textContent=item.kind;kind.style.cssText='flex:none;width:86px;font-size:12px;opacity:.6';const title=document.createElement('span');title.textContent=item.title;title.style.cssText='flex:1;'+ONE_LINE;row.append(kind,title);if(item.note){const note=document.createElement('span');note.textContent=item.note;note.style.cssText='flex:none;font-size:12px;opacity:.6';row.append(note);}row.onmousemove=()=>{if(index!==i){index=i;render();}};row.onclick=()=>pick(item);return row;});
      if(shownChats.length||chatNote){const head=document.createElement('div');head.setAttribute('role','presentation');head.setAttribute('data-testid','palette-chats');head.style.cssText='display:flex;gap:8px;align-items:baseline;padding:10px 12px 4px;font-size:12px;opacity:.7';const name=document.createElement('strong');name.textContent='Chats';name.style.fontWeight='600';const note=document.createElement('span');note.setAttribute('role','status');note.textContent=chatNote;head.append(name,note);rows.push(head,...shownChats.map((hit,i)=>chatRow(hit,shown.length+i)));}
      else if(!total)rows.push(Object.assign(document.createElement('div'),{textContent:!onlyBookmarks(input.value)?'Nothing matches.':items.some((item)=>item.kind==='Bookmark')?'No bookmark holds these words.':'No bookmark yet. The bookmark button is under each answer of a chat.',style:'padding:10px 12px;opacity:.6'}));
      list.replaceChildren(...rows);
      if(follow)list.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});
    };
    const add=(more)=>{const name=(item)=>item.key||item.kind+'\n'+item.title;const seen=new Set(items.map(name));items=items.concat(more.filter((item)=>item.title&&!seen.has(name(item))));render();};
    const load=()=>{
      call('/api/workbench/state').then((state)=>add([...(state.attention||[]).map((item)=>({kind:'Needs you',title:text(item.title),run:()=>item.sessionId?ctx.uiWorkspace.openSession(item.sessionId):ctx.layout.selectPanel('workbench')})),...(state.sessions||[]).map((row)=>({kind:'Session',id:row.id,title:text(row.title),note:row.running?'running':'',run:()=>ctx.uiWorkspace.openSession(row.id)}))])).catch(()=>{});
      // The answers the person marked: "bookmark:" lists them, and their words find them.
      answerMarks.load().then((list)=>add(list.map((mark)=>({kind:'Bookmark',key:'bookmark\n'+mark.sessionId+'/'+mark.messageId,title:text(mark.text)||'An answer without text',note:(mark.note?text(mark.note).slice(0,48)+' · ':'')+text(mark.title).slice(0,40),words:text(mark.note||'')+' '+text(mark.title),run:()=>{ctx.uiWorkspace.openSession(mark.sessionId);revealAnswer(mark);}})))).catch(()=>{});
      call('/api/missions/state').then((state)=>add((state.missions||[]).map((m)=>({kind:'Mission',title:text(m.title||m.name||m.objective),note:text(m.status),run:panel('missions')})))).catch(()=>{});
      // The optional second model, when one is set up: this chat on it, or back on the Spark.
      call('/api/compute/wait?sessionId='+encodeURIComponent(window.__vxSession||'')).then((wait)=>{const second=wait&&wait.second;if(!second)return;const choose=(action,done)=>async()=>{const sessionId=window.__vxSession;if(!sessionId){toast('Open a chat first.');return;}try{await post('/api/compute/act',{action,sessionId});toast(done);}catch(error){toast(error.message);}};add([{kind:'Models',title:'Use '+text(second.name)+' in this chat',note:'second model, cloud',run:choose('second.use',text(second.name)+' answers this chat from the next message on.')},{kind:'Models',title:'Put this chat back on the Spark',note:'second model',run:choose('second.back','The Spark answers this chat from the next message on.')}]);}).catch(()=>{});
      add([{kind:'Account',title:'Usage',run:()=>{location.href='/__harness/usage';}},{kind:'Account',title:'Connect an outside agent',note:'MCP keys',run:()=>{location.href='/__harness/connect';}},{kind:'Models',title:'Test set',run:()=>{location.href='/__harness/testset';}}]);
      call('/__harness/api/me',{headers:{'x-harness':'1'}}).then((me)=>{if(me.role==='admin')add([{kind:'Admin',title:'Status',run:()=>{location.href='/__harness/status';}},{kind:'Admin',title:'People',run:()=>{location.href='/__harness/admin';}},{kind:'Admin',title:'Audit trail',run:()=>{location.href='/__harness/audit';}}]);}).catch(()=>{});
    };
    const open=()=>{
      if(root){close();return;}
      items=base();index=0;
      root=document.createElement('div');root.setAttribute('data-testid','vertex-palette');
      root.style.cssText='position:fixed;inset:0;z-index:2147482000;background:rgba(0,0,0,.32);display:flex;justify-content:center;align-items:flex-start;padding:12vh 16px 0;font:14px/1.4 system-ui,sans-serif';
      const box=document.createElement('div');box.setAttribute('role','dialog');box.setAttribute('aria-label','Search everything');
      box.style.cssText='width:min(640px,100%);max-height:70vh;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35));box-shadow:0 18px 60px rgba(0,0,0,.3)';
      input=document.createElement('input');input.placeholder='Search chats, panels, missions, knowledge… (tag:name, bookmark:)';input.setAttribute('aria-label','Search everything');
      input.style.cssText='font:inherit;font-size:16px;padding:14px 16px;border:0;border-bottom:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35));outline:0;background:transparent;color:inherit';
      list=document.createElement('div');list.setAttribute('role','listbox');list.style.cssText='overflow:auto;padding:6px';
      box.append(input,list);root.append(box);document.body.append(root);
      root.onmousedown=(event)=>{if(event.target===root)close();};
      input.oninput=()=>{index=0;findChats(input.value);render();};
      input.onkeydown=(event)=>{if(event.key==='Escape'){event.preventDefault();close();}else if(event.key==='ArrowDown'){event.preventDefault();awaited=null;index=Math.min(index+1,shown.length+shownChats.length-1);render(true);}else if(event.key==='ArrowUp'){event.preventDefault();awaited=null;index=Math.max(index-1,0);render(true);}else if(event.key==='Enter'){event.preventDefault();if(event.isComposing)return;enter();}};
      render();input.focus();load();
    };
    return {open,close};
  }
  // The keyboard shortcuts that exist, grouped. The first groups are the
  // harness's own keys, written here from the code that listens for them
  // (vertex-defaults/page.js, the palette above, the browser panel's comment box). The rest
  // is read live from dsh's shortcut registry, so a key the person changed in
  // Settings, or one a plugin adds, is shown as it is now.
  function shortcutGroups(shortcuts,mac){
    const mod=mac?'⌘':'Ctrl';
    const groups=[
      {title:'Harness',rows:[{keys:[mod,'K'],label:'Search chats, panels and actions'},{keys:['?'],label:'Show the keyboard shortcuts'}]},
      {title:'In the search',rows:[{keys:['↑','↓'],label:'Move in the list'},{keys:['Enter'],label:'Open the selected row'},{keys:['Esc'],label:'Close'}]},
      {title:'Browser panel, in a comment',rows:[{keys:[mod,'Enter'],label:'Add the comment'},{keys:['Esc'],label:'Cancel'}]},
    ];
    const read=(source)=>{try{const rows=source?.getSnapshot?.();return Array.isArray(rows)?rows:[];}catch{return [];}};
    const row=(entry)=>({keys:(entry.keys||[]).map((key)=>String(key).slice(0,24)).slice(0,8),label:String(entry.label||entry.id||'').slice(0,120)});
    const usable=(entry)=>entry&&Array.isArray(entry.keys)&&entry.keys.length&&(entry.label||entry.id);
    const live=read(shortcuts?.catalog).filter(usable).map(row);
    if(live.length)groups.push({title:'App',note:'You can change these in Settings, Shortcuts.',rows:live.slice(0,80)});
    const FIXED=[['application','App, fixed keys'],['input','Composer'],['menus','Menus'],['approval','Approvals']];
    const fixed=read(shortcuts?.fixedCatalog).filter(usable);
    for(const [id,title] of FIXED){const rows=fixed.filter((entry)=>entry.group===id).map(row);if(rows.length)groups.push({title,rows:rows.slice(0,40)});}
    return groups;
  }
  // Where a typed "?" is text, or a key for something else (a terminal, the
  // remote browser's page), and must not open the list.
  const typingTarget=(element)=>Boolean(element?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=dialog],.xterm,.stb-view,canvas,iframe'));
  // The list of shortcuts: "?" outside a text field, or Cmd+K, "Keyboard
  // shortcuts". A dialog that keeps the focus inside, closes with Escape and
  // gives the focus back to where it was.
  function createShortcuts(ctx){
    let root=null,box=null,back=null;
    const close=()=>{if(!root)return;root.remove();root=null;document.removeEventListener('keydown',onKey,true);const target=back;back=null;if(target&&target.isConnected)try{target.focus();}catch{}};
    const focusable=()=>[...box.querySelectorAll('button,[tabindex="0"]')];
    function onKey(event){
      if(!root)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
      if(event.key!=='Tab')return;
      // Tab stays inside the dialog.
      const stops=focusable(),at=stops.indexOf(document.activeElement);event.preventDefault();
      stops[(at+(event.shiftKey?-1:1)+stops.length)%stops.length]?.focus();
    }
    const open=()=>{
      if(root){close();return;}
      const mac=/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent);
      let service=null;try{service=ctx.get?.('shortcuts')??ctx.shortcuts??null;}catch{/* the list still shows the harness keys */}
      back=document.activeElement&&document.activeElement!==document.body?document.activeElement:null;
      root=document.createElement('div');root.setAttribute('data-testid','vertex-shortcuts');
      root.style.cssText='position:fixed;inset:0;z-index:2147482000;background:rgba(0,0,0,.32);display:flex;justify-content:center;align-items:flex-start;padding:10vh 16px 0;font:14px/1.4 system-ui,sans-serif';
      box=document.createElement('div');box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-labelledby','vx-shortcuts-title');
      box.style.cssText='width:min(640px,100%);max-height:76vh;display:flex;flex-direction:column;border-radius:14px;overflow:hidden;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35));box-shadow:0 18px 60px rgba(0,0,0,.3)';
      const head=document.createElement('div');head.style.cssText='display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35))';
      const title=document.createElement('h2');title.id='vx-shortcuts-title';title.textContent='Keyboard shortcuts';title.style.cssText='flex:1;margin:0;font-size:16px;font-weight:600';
      const done=document.createElement('button');done.type='button';done.textContent='Close';done.style.cssText='font:inherit;font-size:13px;padding:5px 12px;border-radius:8px;cursor:pointer;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35))';done.onclick=close;
      head.append(title,done);
      // The list scrolls with the arrow keys when it is longer than the dialog.
      const body=document.createElement('div');body.tabIndex=0;body.setAttribute('aria-label','Shortcuts');body.style.cssText='overflow:auto;padding:6px 16px 14px;outline:0';
      for(const group of shortcutGroups(service,mac)){
        const section=document.createElement('section');const name=document.createElement('h3');name.textContent=group.title;name.style.cssText='margin:14px 0 4px;font-size:12px;font-weight:600;opacity:.7';section.append(name);
        if(group.note){const note=document.createElement('p');note.textContent=group.note;note.style.cssText='margin:0 0 4px;font-size:12px;opacity:.6';section.append(note);}
        const rows=document.createElement('dl');rows.style.cssText='margin:0;display:grid;grid-template-columns:1fr auto;gap:2px 16px;align-items:center';
        for(const item of group.rows){
          const what=document.createElement('dt');what.textContent=item.label;what.style.cssText='padding:5px 0;min-width:0';
          // dsh writes its keys with a "+" between them off macOS: a separator, not a key.
          const keys=document.createElement('dd');keys.style.cssText='margin:0;display:flex;gap:4px;justify-content:flex-end;flex-wrap:wrap';
          for(const key of item.keys){if(key==='+'){const plus=document.createElement('span');plus.textContent='+';plus.setAttribute('aria-hidden','true');plus.style.opacity='.6';keys.append(plus);continue;}const cap=document.createElement('kbd');cap.textContent=key;cap.style.cssText='font:inherit;font-size:12px;min-width:22px;text-align:center;padding:2px 6px;border-radius:6px;background:var(--dsw-alias-fill-secondary,rgba(128,128,128,.16));border:1px solid var(--dsw-alias-border-default,rgba(128,128,128,.35))';keys.append(cap);}
          rows.append(what,keys);
        }
        section.append(rows);body.append(section);
      }
      box.append(head,body);root.append(box);document.body.append(root);
      root.onmousedown=(event)=>{if(event.target===root)close();};
      document.addEventListener('keydown',onKey,true);
      done.focus();
    };
    // "?" opens the list, unless it is being typed somewhere.
    window.addEventListener('keydown',(event)=>{
      if(event.key!=='?'||event.ctrlKey||event.metaKey||event.altKey||event.isComposing||event.repeat||event.defaultPrevented)return;
      if(root||typingTarget(event.target)||typingTarget(document.activeElement))return;
      event.preventDefault();open();
    });
    return {open,close};
  }
  // A template asks for 12 blanks at most. The others stay in the text as written, and this says which.
  function leftNote(names){
    if(!names||!names.length)return '';
    const shown=names.slice(0,8).map((name)=>'{{'+name+'}}').join(', '),more=names.length-8;
    return `A template asks for 12 blanks at most. ${names.length===1?'This one stays':'These stay'} in the text as written: ${shown}${more>0?` and ${more} more`:''}.`;
  }
  // The small form of a template with blanks: one field per blank, with its
  // default already in it. Nothing reaches the composer before it is sent.
  function BlankForm({item,values,setValues,onSubmit,onCancel}){
    const field={font:'inherit',fontSize:13,padding:'5px 8px',borderRadius:8,border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',background:'var(--dsw-alias-bg-layer-1,transparent)',color:'var(--dsw-alias-label-primary,currentColor)',minWidth:0};
    return h('form',{'data-testid':'template-blanks','aria-label':'Fill in '+item.name,onSubmit,style:{flexBasis:'100%',display:'grid',gap:6,padding:'8px 10px',borderRadius:10,border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))'}},
      h('strong',{style:{color:'var(--dsw-alias-label-primary,currentColor)'}},item.name),
      item.blanks.map((blank,i)=>h('label',{key:blank.name,style:{display:'grid',gap:2}},h('span',null,blank.name+(blank.default===null?'':' (optional)')),h('input',{style:field,value:values[blank.name]??'',required:blank.default===null,maxLength:2000,autoFocus:i===0,onChange:(event)=>setValues((current)=>({...current,[blank.name]:event.target.value}))}))),
      item.left&&item.left.length>0&&h('span',{'data-testid':'template-left'},leftNote(item.left)),
      h('div',{style:{display:'flex',gap:6,flexWrap:'wrap'}},h('button',{type:'submit',style:{...field,cursor:'pointer'}},'Put in the composer'),h('button',{type:'button',style:{...field,cursor:'pointer'},onClick:onCancel},'Cancel')));
  }
  function createTemplateRow(ctx){
    return function TemplateRow({sessionId,useSessions}){
      const blank=useSessions((state)=>state.byId[sessionId]?.blank!==false);
      const [templates,setTemplates]=useState([]),[note,setNote]=useState('');
      // A template with blanks ({{name}}) asks for each value first.
      const [asking,setAsking]=useState(null),[values,setValues]=useState({});
      useEffect(()=>{setAsking(null);},[sessionId]);
      useEffect(()=>{setNote('');if(!blank||!sessionId)return undefined;let active=true;call('/api/workbench/state').then((state)=>{if(active)setTemplates(state.templates||[]);}).catch(()=>{});return()=>{active=false;};},[sessionId,blank]);
      if(!blank||!templates.length)return null;
      const start=(item)=>{if(!item.blanks||!item.blanks.length){setAsking(null);return use(item);}setNote('');setValues(Object.fromEntries(item.blanks.map((blank)=>[blank.name,blank.default||''])));setAsking(item);};
      async function fill(event){event.preventDefault();const item=asking;try{const filled=await post('/api/workbench/act',{action:'template.fill',id:item.id,values});setAsking(null);await use(item,filled.text,filled.left);}catch(error){setNote(error.message);}}
      async function use(item,prompt=item.prompt,left=[]){
        const failed=[];
        try{const input=ctx.conversation.input.for(ctx.sessions.scope(sessionId));input.setDraft(prompt);try{input.focus();}catch{}}catch{failed.push('the prompt');}
        if(item.environmentId)await post('/api/environments/bind',{sessionId,id:item.environmentId}).catch(()=>failed.push('the environment'));
        if(item.capabilityProfileId)await post('/api/capability-profiles/act',{action:'session.bind',sessionId,profileId:item.capabilityProfileId}).catch(()=>failed.push('the capability profile'));
        setNote(failed.length?`"${item.name}": could not set ${failed.join(' and ')}.`:`"${item.name}" is in the composer. Edit it, then send.${left&&left.length?' '+leftNote(left):''}`);
      }
      const chip={font:'inherit',fontSize:12.5,lineHeight:'18px',padding:'2px 9px',borderRadius:999,cursor:'pointer',border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',background:'var(--dsw-alias-bg-layer-1,transparent)',color:'var(--dsw-alias-label-primary,currentColor)'};
      return h('div',{'data-testid':'session-templates',style:{display:'flex',flexWrap:'wrap',alignItems:'center',gap:6,boxSizing:'border-box',width:'100%',maxWidth:'var(--dsh-composer-card-max-width,774px)',margin:'0 auto 6px',padding:'0 12px',fontSize:12.5,color:'var(--dsw-alias-label-secondary,currentColor)'}},h('span',null,'Start from'),templates.slice(0,8).map((item)=>h('button',{key:item.id,type:'button',style:chip,title:item.prompt.slice(0,300),onClick:()=>start(item)},item.name)),asking&&h(BlankForm,{item:asking,values,setValues,onSubmit:fill,onCancel:()=>setAsking(null)}),note&&h('span',{role:'status',style:{flexBasis:'100%'}},note));
    };
  }
  // Drafts kept per chat (workbench/drafts.js). dsh keeps what is typed and
  // not sent in the browser that typed it; this also keeps it on the server,
  // so it comes back on another device. The composer is dsh's own: it is read
  // through the published state of its input and filled with setDraft, as a
  // template is. Only the text travels: a file that waits in the composer
  // stays on its device, and a mention of a file arrives as plain text.
  //
  // What to do when a chat opens, from the text here (`local`), the text this
  // device last exchanged with the server (`synced`: undefined when it never
  // did, null when the text here is no longer that one) and the server's entry
  // (`server`: {text}, or null when it holds nothing about the chat).
  // "adopt" takes the server's text, "clear" empties the composer (the draft
  // was sent from another device), "push" sends the text here, "same" does
  // nothing. A change made on this device is never replaced.
  function draftChoice({local,synced,server}){
    const there=server&&typeof server.text==='string'?server.text:null;
    if(there===null)return local?'push':'same';
    if(local===there)return 'same';
    if(synced===undefined)return local?'push':'adopt';
    if(local===synced)return there?'adopt':'clear';
    return 'push';
  }
  // A short print of a text, so the device remembers what it exchanged without keeping a second copy.
  const draftPrint=(text)=>{let a=5381,b=52711;for(let i=0;i<text.length;i++){const code=text.charCodeAt(i);a=(Math.imul(a,33)^code)>>>0;b=(Math.imul(b,31)+code)>>>0;}return text.length+':'+a.toString(36)+':'+b.toString(36);};
  function createDraftKeeper(ctx){
    const KEY='vx.drafts';
    const prints=()=>{try{const all=JSON.parse(localStorage.getItem(KEY)||'{}');return all&&typeof all==='object'&&!Array.isArray(all)?all:{};}catch{return {};}};
    const printOf=(id)=>{const all=prints();return Object.hasOwn(all,id)&&typeof all[id]==='string'?all[id]:undefined;};
    const remember=(id,text)=>{try{const all=prints();delete all[id];all[id]=draftPrint(text);const ids=Object.keys(all);for(const old of ids.slice(0,Math.max(0,ids.length-200)))delete all[old];localStorage.setItem(KEY,JSON.stringify(all));}catch{/* a browser without storage still sends its drafts */}};
    const blank=(text)=>text.trim()?text:'';
    return function DraftKeeper({sessionId}){
      const [note,setNote]=useState('');
      useEffect(()=>{
        setNote('');if(!sessionId)return undefined;
        let input=null;try{input=ctx.conversation.input.for(ctx.sessions.scope(sessionId));}catch{/* no composer for this chat */}
        const state=input?.state;
        // Without a composer that can be read, nothing is kept and nothing is changed.
        if(!state||typeof state.getSnapshot!=='function'||typeof state.subscribe!=='function'||typeof input.setDraft!=='function')return undefined;
        const here=()=>{const snapshot=state.getSnapshot();return typeof snapshot?.draft==='string'?blank(snapshot.draft):'';};
        // `sent` is the text the server holds, as far as this page knows; null before it knows.
        let active=true,ready=false,sent=null,timer=null,busy=false,again=false;
        const flush=async(leaving)=>{
          clearTimeout(timer);timer=null;
          if(!ready)return;
          if(busy){again=true;return;}
          const text=here();if(text===sent)return;
          busy=true;
          try{
            await call('/api/workbench/draft',{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify({sessionId,text}),...(leaving?{keepalive:true}:{})});
            sent=text;remember(sessionId,text);
          }catch(error){
            // Too long for the server: said once, and not tried again until the text changes.
            if(/stays on this device/.test(error.message)){sent=text;if(active)setNote(error.message);}
          }finally{busy=false;if(again){again=false;flush(leaving);}}
        };
        let edits=0,reading=false,retry=null,wait=2000,missed=false;
        // The first reading failed or could not be used yet: typing asks for it again, each time a little later (a minute at most).
        // Typed while a reading was on its way: if that reading fails, it is asked again without waiting for one more keystroke.
        const later=()=>{if(ready||retry||!active)return;if(reading){missed=true;return;}retry=setTimeout(()=>{retry=null;sync();},wait);wait=Math.min(wait*2,60000);};
        const changed=()=>{
          if(!ready){later();return;}
          const text=here();clearTimeout(timer);timer=null;
          if(text===sent)return;
          edits++;
          if(active)setNote('');
          // An emptied composer (the message was sent) is told at once.
          timer=setTimeout(flush,text?1200:0);
        };
        const sync=async()=>{
          // What the server said before this device typed is old news: a change made while the reading was on its way wins, also when it was already saved.
          if(reading)return;
          const before=edits;
          let server;reading=true;
          let failed=false;
          try{server=(await call('/api/workbench/draft?sessionId='+encodeURIComponent(sessionId))).draft;}catch{failed=true;}finally{reading=false;}
          const typed=missed;missed=false;
          if(failed){if(typed)later();return;}
          // A change of this device that is on its way wins.
          if(!active||timer||busy||edits!==before)return;
          const local=here(),print=printOf(sessionId);
          const what=draftChoice({local,synced:print===undefined?undefined:print===draftPrint(local)?local:null,server});
          const phase=state.getSnapshot()?.phase;
          if((what==='adopt'||what==='clear')&&phase&&phase!=='plain')return;
          ready=true;
          if(what==='adopt'){sent=server.text;remember(sessionId,sent);input.setDraft(sent);setNote('This draft comes from another of your devices.');}
          else if(what==='clear'){sent='';remember(sessionId,'');input.setDraft('');}
          else if(what==='same'){sent=local;if(server)remember(sessionId,local);}
          else{sent=server?server.text:null;flush();}
        };
        const off=state.subscribe(changed);
        const seen=()=>{if(document.hidden){if(timer)flush(true);}else sync();};
        const leave=()=>{if(timer)flush(true);};
        document.addEventListener('visibilitychange',seen);window.addEventListener('pagehide',leave);
        sync();
        return()=>{if(timer)flush(true);active=false;clearTimeout(retry);if(typeof off==='function')off();document.removeEventListener('visibilitychange',seen);window.removeEventListener('pagehide',leave);};
      },[sessionId]);
      if(!note)return null;
      return h('div',{'data-testid':'draft-note',role:'status',style:{boxSizing:'border-box',width:'100%',maxWidth:'var(--dsh-composer-card-max-width,774px)',margin:'0 auto 6px',padding:'0 12px',fontSize:12.5,color:'var(--dsw-alias-label-secondary,currentColor)'}},note);
    };
  }
  // Links from a chat to what the panels hold about it: its missions, the
  // project knowledge the last turn was given, the artifacts captured from it.
  // Sits under the composer beside the pull request chip; nothing when empty.
  function sessionLinks(sessionId,missions,context,knowledge){
    const out=[];
    const mine=(missions?.missions||[]).filter((m)=>(m.sessionIds||[]).includes(sessionId));
    const runs=(missions?.runs||[]).filter((r)=>r.sessionId===sessionId||(r.steps||[]).some((s)=>s.sessionId===sessionId||(s.sessionIds||[]).includes(sessionId)));
    for(const m of mine.slice(0,2))out.push({key:'m'+m.id,panel:'missions',label:'Mission',text:m.title||m.name||'Untitled',note:label(m.status)});
    for(const r of runs.filter((r)=>!mine.some((m)=>m.id===r.missionId)).slice(0,2))out.push({key:'r'+r.id,panel:'missions',label:'Workflow run',text:r.name||'Run',note:label(r.status)});
    const used=context?.context?.memoryIds?.length||0;
    if(used)out.push({key:'k',panel:'project-memory',label:'Knowledge',text:`${used} ${used===1?'note':'notes'} given to the last turn`});
    const made=(knowledge?.artifacts||[]).filter((a)=>a.sessionId===sessionId).length;
    if(made)out.push({key:'a',panel:'project-memory',label:'Artifacts',text:`${made} captured here`});
    return out;
  }
  function createSessionChips(ctx){
    return function SessionChips({sessionId,useSessions}){
      const running=useSessions((state)=>state.byId[sessionId]?.running===true);
      const [links,setLinks]=useState([]),[children,setChildren]=useState([]),[open,setOpen]=useState(false),[note,setNote]=useState('');
      useEffect(()=>{if(sessionId)window.__vxSession=sessionId;return()=>{if(window.__vxSession===sessionId)window.__vxSession=null;};},[sessionId]);
      useEffect(()=>{
        setChildren([]);setOpen(false);setNote('');if(!sessionId)return undefined;
        let active=true;
        const read=async()=>{if(document.hidden)return;const value=await call('/api/workbench/children?sessionId='+encodeURIComponent(sessionId)).catch(()=>null);if(active&&value)setChildren(value.children||[]);};
        read();const timer=setInterval(read,running?8000:60000);
        return()=>{active=false;clearInterval(timer);};
      },[sessionId,running]);
      async function stop(child){setNote('');try{await post('/api/workbench/act',{action:'child.stop',sessionId:child.id,parentId:sessionId});setChildren((list)=>list.map((item)=>item.id===child.id?{...item,running:false}:item));}catch(error){setNote(error.message);}}
      useEffect(()=>{
        if(!sessionId){setLinks([]);return undefined;}
        let active=true;const quiet=(path)=>call(path).catch(()=>null);
        const read=async()=>{
          if(document.hidden)return;
          const [missions,context]=await Promise.all([quiet('/api/missions/state'),quiet('/api/project-memory/context?sessionId='+encodeURIComponent(sessionId))]);
          const projectId=context?.context?.projectId??context?.projectId;
          const knowledge=projectId?await quiet('/api/project-memory/state?projectId='+encodeURIComponent(projectId)):null;
          if(active)setLinks(sessionLinks(sessionId,missions,context,knowledge));
        };
        read();const timer=setInterval(read,60000);
        return()=>{active=false;clearInterval(timer);};
      },[sessionId,running]);
      if(!links.length&&!children.length)return null;
      const busy=children.filter((child)=>child.running).length;
      const chip={font:'inherit',fontSize:12.5,lineHeight:'18px',padding:'2px 9px',borderRadius:999,cursor:'pointer',border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',background:'var(--dsw-alias-bg-layer-1,transparent)',color:'var(--dsw-alias-label-secondary,currentColor)'};
      return h('div',{'data-testid':'session-links',style:{display:'flex',flexWrap:'wrap',gap:6,boxSizing:'border-box',width:'100%',maxWidth:'var(--dsh-composer-card-max-width,774px)',margin:'0 auto 6px',padding:'0 12px'}},links.map((link)=>h('button',{key:link.key,type:'button',title:`Open ${link.panel==='missions'?'Missions':'Project knowledge'}`,onClick:()=>ctx.layout.selectPanel(link.panel),style:{font:'inherit',fontSize:12.5,lineHeight:'18px',padding:'2px 9px',borderRadius:999,cursor:'pointer',border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',background:'var(--dsw-alias-bg-layer-1,transparent)',color:'var(--dsw-alias-label-secondary,currentColor)',maxWidth:'100%',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},h('strong',{style:{fontWeight:600,color:'var(--dsw-alias-label-primary,currentColor)'}},link.label),' ',link.text,link.note?` · ${link.note}`:'')),
        children.length>0&&h('button',{type:'button','data-testid':'subagents-chip','aria-expanded':open,onClick:()=>setOpen(!open),style:chip},h('strong',{style:{fontWeight:600,color:'var(--dsw-alias-label-primary,currentColor)'}},'Sub-agents'),` ${children.length}${busy?` · ${busy} running`:''}`),
        open&&children.length>0&&h('div',{'data-testid':'subagents',style:{flexBasis:'100%',display:'grid',gap:4,padding:'6px 8px',borderRadius:10,border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',fontSize:12.5,color:'var(--dsw-alias-label-primary,currentColor)'}},
          children.map((child)=>h('div',{key:child.id,style:{display:'flex',alignItems:'center',gap:8,paddingLeft:(child.depth-1)*14}},h('span',{style:{flex:1,minWidth:0,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},child.title),h('span',{style:{opacity:.65}},child.running?'Running':'Finished'),h('button',{type:'button',style:chip,onClick:()=>ctx.uiWorkspace.openSession(child.id)},'Open'),child.running&&h('button',{type:'button',style:chip,onClick:()=>stop(child)},'Stop'))),
          note&&h('span',{role:'alert'},note)));
    };
  }
  /** The count of one sidebar row, in its `sidebar.panellist.trailing` cell; nothing on the collapsed rail. */
  const panelCount=(name)=>function PanelCount({wide}){
    const count=React.useSyncExternalStore(counts.subscribe,()=>counts.get(name));
    return h('span',{className:'vx-count','data-vx-trailing':name},wide!==false&&count>0?countText(count):null);
  };
  function apply(ctx){if(typeof document!=='undefined'){window.__vertexPalette=createPalette(ctx);if(!window.__vertexShortcuts)window.__vertexShortcuts=createShortcuts(ctx);installKit();installPhone(ctx.layout);watchCounts();watchPending(ctx);}ctx.slots.inject('sidebar.panellist.trailing',function*(){yield ctx.slots.register({name:'sidebar.panellist.trailing',id:'workbench'},panelCount('Today'));yield ctx.slots.register({name:'sidebar.panellist.trailing',id:'missions'},panelCount('Missions'));});ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'workbench-session-links',order:15},createSessionChips(ctx)));ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'workbench-session-templates',order:16},createTemplateRow(ctx)));ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'workbench-draft-keeper',order:17},createDraftKeeper(ctx)));ctx.slots.inject('conversation.chat.assistant-actions',()=>ctx.slots.register({name:'conversation.chat.assistant-actions',id:'workbench-bookmark',order:21},BookmarkAction));ctx.slots.inject('sidebar.workspaces.session.menu.item',()=>ctx.slots.register({name:'sidebar.workspaces.session.menu.item',id:'workbench-export-markdown',order:460},createExportMenuItem(require)));ctx.slots.inject('sidebar.workspaces.session.menu.item',()=>ctx.slots.register({name:'sidebar.workspaces.session.menu.item',id:'workbench-remind',order:461},createRemindMenuItem(require)));}
  return {inject:['slots','uiWorkspace','layout','sessions','conversation'],apply,sessionLinks,pendingChange,tabNotices,leftNote,keptChoices,quietAt,shortcutGroups,plainPiece,draftChoice,draftPrint,reminderNotices,fieldInstant,weekDays};}});
