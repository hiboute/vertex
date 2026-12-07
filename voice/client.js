/* Voice: answers read aloud, and the microphone hidden until dictation is live. */
window.__ModuleLoader__.load({id:'@local/voice',factory:(require)=>{
  const React=require('react'),h=React.createElement;
  const {useEffect,useRef,useState,useSyncExternalStore}=React;
  const GATE='/__harness/api/voice';
  async function call(path,init={}){const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...init,headers:{'x-harness':'1',...(init.headers||{})}});let value={};try{value=await response.json();}catch{}if(!response.ok)throw new Error(value.error||`HTTP ${response.status}`);return value;}
  // dsh's microphone asks for a setup when its recognizer is not ready. Here
  // that means LiteLLM does not list the speech model yet, and there is
  // nothing for a person to set up: the button stays out of sight until then.
  const HIDE_MIC='span[class*="_triggerAnchor"]:has(> button[aria-haspopup="dialog"]){display:none!important}';

  /** A value with listeners, for useSyncExternalStore. */
  function createValue(initial){
    let value=initial;const listeners=new Set();
    return {get:()=>value,set:(next)=>{value=typeof next==='function'?next(value):next;for(const listener of [...listeners])listener();},subscribe:(listener)=>{listeners.add(listener);return()=>listeners.delete(listener);}};
  }

  /**
   * Plays the pieces of an answer in order. While one plays, the audio of
   * the next is already being made, so there is no gap between sentences.
   * `fetchAudio(text, signal)` resolves to something `play(source)` can play.
   * `release(source)` frees a piece that was fetched and will not be played
   * (the one made ahead when the person presses Stop); `play` frees its own.
   */
  function createPlayer({fetchChunks,fetchAudio,play,release=()=>{},state=createValue({key:null,status:'idle',index:0,total:0,error:''})}){
    let run=null;
    function stop(error=''){
      if(run){run.controller.abort();run.halt?.();run.drop?.();run=null;}
      state.set({key:null,status:'idle',index:0,total:0,error});
    }
    async function start(key,request){
      stop();
      const mine=run={controller:new AbortController(),halt:null,drop:null};
      const alive=()=>run===mine;
      state.set({key,status:'loading',index:0,total:0,error:''});
      try{
        const pieces=await fetchChunks(request,mine.controller.signal);
        if(!alive())return;
        if(!pieces.length){stop('There is nothing to read in this answer.');return;}
        // A small queue: the piece that plays, and the one after it.
        const ready=new Map();
        // What was made ahead and is not played is freed, also when it arrives after the stop.
        const free=(source)=>{try{release(source);}catch{}};
        mine.drop=()=>{for(const audio of ready.values())audio.then(free,()=>{});ready.clear();};
        const want=(i)=>{if(i<pieces.length&&!ready.has(i)){const audio=fetchAudio(pieces[i],mine.controller.signal);audio.catch(()=>{});ready.set(i,audio);}return ready.get(i);};
        for(let i=0;i<pieces.length;i++){
          const source=await want(i);
          if(!alive())return;
          // From here `play` holds this piece and frees it itself.
          ready.delete(i);
          want(i+1);
          state.set({key,status:'playing',index:i+1,total:pieces.length,error:''});
          await new Promise((done,fail)=>{mine.halt=play(source,done,fail);});
          if(!alive())return;
        }
        stop();
      }catch(error){if(alive())stop(error&&error.name==='NotAllowedError'?'The browser blocked the sound. Press Read aloud to hear the answer.':(error&&error.message)||'Reading aloud failed.');}
    }
    return {state,start,stop,toggle:(key,request)=>state.get().key===key?stop():start(key,request)};
  }

  const voice=createValue({stt:false,tts:false,voices:[],settings:{autoRead:false,voice:'auto',speed:1}});
  const refresh=()=>call(GATE).then((value)=>voice.set({voices:[],...value})).catch(()=>{});
  const saveSettings=(changes)=>call(GATE,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'set',...changes})}).then((value)=>voice.set({voices:[],...value}));

  function browserPlayer(){
    let element=null;
    return createPlayer({
      fetchChunks:async({sessionId,messageId},signal)=>(await call('/api/voice/answer?sessionId='+encodeURIComponent(sessionId)+(messageId?'&messageId='+encodeURIComponent(messageId):''),{signal})).chunks||[],
      fetchAudio:async(text,signal)=>{
        const response=await fetch(GATE+'/speak',{method:'POST',credentials:'same-origin',signal,headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify({text})});
        if(!response.ok){let value={};try{value=await response.json();}catch{}throw new Error(value.error||'Reading aloud failed.');}
        return URL.createObjectURL(await response.blob());
      },
      release:(url)=>URL.revokeObjectURL(url),
      play:(url,done,fail)=>{
        element=element||new Audio();
        const end=()=>{element.onended=element.onerror=null;URL.revokeObjectURL(url);};
        element.onended=()=>{end();done();};
        element.onerror=()=>{end();fail(new Error('This audio could not be played.'));};
        element.src=url;
        element.play().catch((error)=>{end();fail(error);});
        return()=>{element.pause();end();element.removeAttribute('src');};
      },
    });
  }

  const ICON={width:16,height:16,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true};
  const Speaker=()=>h('svg',ICON,h('path',{d:'M4 9.5v5h3.5L12 18V6L7.5 9.5z'}),h('path',{d:'M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11'}));
  const Square=()=>h('svg',ICON,h('rect',{x:7,y:7,width:10,height:10,rx:1.5,fill:'currentColor'}));
  const quiet={display:'inline-flex',alignItems:'center',justifyContent:'center',width:28,height:28,padding:0,border:0,borderRadius:8,cursor:'pointer',background:'transparent',color:'var(--dsw-alias-label-secondary,currentColor)'};
  const chip={font:'inherit',fontSize:12.5,lineHeight:'18px',padding:'2px 9px',borderRadius:999,cursor:'pointer',border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',background:'var(--dsw-alias-bg-layer-1,transparent)',color:'var(--dsw-alias-label-primary,currentColor)'};

  function createUi(){
    const player=browserPlayer();
    const useValue=(store)=>useSyncExternalStore(store.subscribe,store.get);
    // "Read aloud" under each finished answer; the same button stops it.
    function ReadAloud({messageId,sessionId}){
      const can=useValue(voice).tts,now=useValue(player.state);
      const session=sessionId||window.__vxSession;
      if(!can||!messageId||!session)return null;
      const key=session+'/'+messageId,mine=now.key===key;
      const label=mine?'Stop reading':'Read aloud';
      return h('button',{type:'button','data-testid':'read-aloud','aria-label':label,title:label,'aria-pressed':mine,style:{...quiet,...(mine?{color:'var(--dsw-alias-label-primary,currentColor)'}:{})},onClick:()=>player.toggle(key,{sessionId:session,messageId})},mine?h(Square):h(Speaker));
    }
    // Above the composer while an answer is read: where it is, Stop, and the
    // person's settings. Leaving the chat stops the voice.
    function ReadingBar({sessionId,useSessions}){
      const can=useValue(voice),now=useValue(player.state);
      const running=useSessions?useSessions((state)=>state.byId[sessionId]?.running===true):false;
      const [open,setOpen]=useState(false),[note,setNote]=useState('');
      const was=useRef(false);
      useEffect(()=>()=>player.stop(),[sessionId]);
      // "Read answers aloud automatically": when a turn of the chat in front
      // of the person ends, its last answer is read.
      useEffect(()=>{
        const ended=was.current&&!running;was.current=running;
        if(ended&&can.tts&&can.settings.autoRead&&sessionId&&!document.hidden)player.start(sessionId+'/last',{sessionId});
      },[running]);
      if(!can.tts||(now.status==='idle'&&!now.error&&!open))return null;
      const change=(changes)=>{setNote('');saveSettings(changes).catch((error)=>setNote(error.message));};
      const field={font:'inherit',fontSize:12.5,color:'inherit',background:'var(--dsw-alias-bg-layer-1,transparent)',border:'1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35))',borderRadius:8,padding:'2px 6px'};
      return h('div',{'data-testid':'reading-bar',style:{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,boxSizing:'border-box',width:'100%',maxWidth:'var(--dsh-composer-card-max-width,774px)',margin:'0 auto 6px',padding:'0 12px',fontSize:12.5,color:'var(--dsw-alias-label-secondary,currentColor)'}},
        h('span',{role:'status'},now.error?now.error:now.status==='loading'?'Preparing the voice…':now.status==='playing'?`Reading aloud, part ${now.index} of ${now.total}`:'Voice settings'),
        now.status!=='idle'&&h('button',{type:'button',style:chip,onClick:()=>player.stop()},'Stop'),
        h('button',{type:'button',style:chip,'aria-expanded':open,onClick:()=>setOpen(!open)},open?'Close settings':'Settings'),
        now.status==='idle'&&!open&&h('button',{type:'button',style:chip,onClick:()=>player.stop()},'Dismiss'),
        open&&h('div',{style:{flexBasis:'100%',display:'flex',flexWrap:'wrap',alignItems:'center',gap:12}},
          h('label',{style:{display:'inline-flex',alignItems:'center',gap:6}},'Voice',h('select',{style:field,value:can.settings.voice,onChange:(event)=>change({voice:event.target.value})},h('option',{value:'auto'},'Follows the language'),(can.voices||[]).map((name)=>h('option',{key:name,value:name},name)))),
          h('label',{style:{display:'inline-flex',alignItems:'center',gap:6}},'Speed',h('select',{style:field,value:String(can.settings.speed),onChange:(event)=>change({speed:Number(event.target.value)})},[0.75,1,1.25,1.5,2].map((speed)=>h('option',{key:speed,value:String(speed)},speed+'×')))),
          h('label',{style:{display:'inline-flex',alignItems:'center',gap:6}},h('input',{type:'checkbox',checked:can.settings.autoRead,onChange:(event)=>change({autoRead:event.target.checked})}),'Read answers aloud automatically'),
          note&&h('span',{role:'alert'},note)));
    }
    return {player,ReadAloud,ReadingBar};
  }

  function apply(ctx){
    if(typeof document==='undefined')return;
    const style=document.createElement('style');style.setAttribute('data-vertex-voice','');style.textContent=HIDE_MIC;document.head.append(style);
    const ui=createUi();
    refresh();
    const timer=setInterval(()=>{if(!document.hidden)refresh();},180000);
    const stop=()=>ui.player.stop();
    window.addEventListener('pagehide',stop);
    ctx.effect?.(()=>()=>{clearInterval(timer);window.removeEventListener('pagehide',stop);stop();style.remove();});
    ctx.slots.inject('conversation.chat.assistant-actions',()=>ctx.slots.register({name:'conversation.chat.assistant-actions',id:'vertex-read-aloud',order:20},ui.ReadAloud));
    ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register({name:'conversation.input.dock',id:'vertex-reading-bar',order:14},ui.ReadingBar));
  }
  return {inject:['slots'],apply,createPlayer,createValue,HIDE_MIC};
}});
