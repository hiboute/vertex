// Signed-in browsers: where a person is signed in, and a way to end one.
//
// Each harness sign-in is a session in <auth dir>/sessions.json, stored under
// a hash of its cookie value (gate/store.mjs). This module shows a person
// their own sessions as "Chrome 142 on macOS, first seen, last seen", lets
// them sign one out, and lets an admin sign a person out everywhere.
//
// Nothing here hands a cookie value or a stored key to a page. A row is named
// by a short id derived from the stored key with one more hash, which is
// enough to point at one of a person's own rows and useless anywhere else.
// The raw User-Agent text stays on the server too: the page gets only the
// browser and system names read from it.

import crypto from 'node:crypto'

/** The short id a page uses for one session. */
export const shortId = (key) => crypto.createHash('sha256').update(`browser:${key}`).digest('hex').slice(0, 12)

const BROWSERS = [
  // Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
  [/Edg(?:e|A|iOS)?\/(\d+)/, 'Edge'],
  [/OPR\/(\d+)/, 'Opera'],
  [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/Version\/(\d+)\S* (?:Mobile\/\S+ )?Safari\//, 'Safari'],
]
const SYSTEMS = [
  [/iPhone|iPod/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'], [/Macintosh|Mac OS X/, 'macOS'], [/Linux|X11/, 'Linux'],
]

/**
 * Browser and system from a User-Agent header.
 * @param agent - the header as the browser sent it (anything else reads as unknown).
 * @param via - how the session was made; `ios-app` is the native app.
 * @returns {{browser: string, system: string}} names only, never the header itself.
 */
export function describeAgent(agent, via = '') {
  const text = typeof agent === 'string' ? agent.slice(0, 400) : ''
  const system = SYSTEMS.find(([test]) => test.test(text))?.[1] ?? ''
  if (via === 'ios-app') return { browser: 'Harness app', system: system === 'iPad' ? 'iPad' : 'iPhone' }
  for (const [test, name] of BROWSERS) {
    const found = text.match(test)
    if (found) return { browser: `${name} ${found[1]}`, system }
  }
  return { browser: 'Unknown browser', system }
}

const label = (d) => (d.system ? `${d.browser} on ${d.system}` : d.browser)
const fail = (message, status) => Object.assign(new Error(message), { status })

/**
 * @param sessions - `{listUserSessions(login), deleteSessionKey(key), deleteUserSessions(login)}` (gate/store.mjs).
 * @param audit - called with `{who, kind, detail}` for each sign-out.
 * @param ended - called with `(login, ids)` after sign-ins were ended here: the short ids of those
 *   sessions, so that what belongs to them can go too (their push devices, gate/push.mjs `signedOut`).
 */
export function createBrowsers({ sessions, audit = () => {}, ended = () => {} } = {}) {
  // Open WebSockets per session, so a sign-out also ends a page that is
  // already connected instead of leaving it live until it reloads.
  const sockets = new Map()
  const cut = (key) => {
    for (const socket of sockets.get(key) ?? []) { try { socket.destroy() } catch { /* already gone */ } }
    sockets.delete(key)
  }
  const view = (s, currentKey) => ({
    id: shortId(s.key),
    ...describeAgent(s.agent, s.via),
    firstSeen: new Date(s.createdAt).toISOString(),
    lastSeen: new Date(s.lastSeen).toISOString(),
    current: s.key === currentKey,
  })
  const end = (s) => { sessions.deleteSessionKey(s.key); cut(s.key) }
  // Never in the way of a sign-out: what follows it is told, and a failure there changes nothing here.
  const tell = (login, list) => { try { if (list.length) ended(login, list.map((s) => shortId(s.key))) } catch { /* the sign-out is done */ } }

  return {
    /** A person's sign-ins, this one first, then the most recently used. */
    list(login, currentKey = null) {
      return sessions.listUserSessions(login)
        .sort((a, b) => (b.key === currentKey) - (a.key === currentKey) || b.lastSeen - a.lastSeen)
        .map((s) => view(s, currentKey))
    },
    /**
     * Signs one of the person's own browsers out.
     * @returns {{id, current, label}}; `current` tells the route to clear the cookie.
     */
    signOut(login, id, currentKey = null) {
      if (typeof id !== 'string' || !/^[0-9a-f]{12}$/.test(id)) throw fail('That is not one of your browsers.', 400)
      const found = sessions.listUserSessions(login).find((s) => shortId(s.key) === id)
      if (!found) throw fail('That browser is already signed out.', 404)
      const name = label(describeAgent(found.agent, found.via))
      end(found)
      tell(login, [found])
      audit({ who: login, kind: 'sign-out', detail: `Signed out ${name} (browser ${id})` })
      return { id, current: found.key === currentKey, label: name }
    },
    /** Signs the person out of every browser but the one asking. */
    signOutOthers(login, currentKey) {
      const others = sessions.listUserSessions(login).filter((s) => s.key !== currentKey)
      for (const s of others) end(s)
      tell(login, others)
      if (others.length) audit({ who: login, kind: 'sign-out', detail: `Signed out of ${others.length} other browser${others.length === 1 ? '' : 's'}` })
      return { count: others.length }
    },
    /** An admin signs a person out of every browser. */
    signOutEverywhere(login, by) {
      const all = sessions.listUserSessions(login)
      sessions.deleteUserSessions(login)
      for (const s of all) cut(s.key)
      tell(login, all)
      audit({ who: by, kind: 'admin', detail: `Signed @${login} out everywhere (${all.length} browser${all.length === 1 ? '' : 's'})` })
      return { login, count: all.length }
    },
    /** Closes the WebSockets of a session that was ended elsewhere (the Sign out button). */
    drop(key) { if (key) cut(key) },
    /** Remembers a WebSocket opened with a session, until it closes. */
    hold(key, socket) {
      if (!key || !socket) return
      const set = sockets.get(key) ?? new Set()
      sockets.set(key, set)
      set.add(socket)
      socket.once('close', () => { set.delete(socket); if (!set.size && sockets.get(key) === set) sockets.delete(key) })
    },
  }
}

export const BROWSERS_BODY = `<div style="max-width:760px;margin:0 auto;padding:40px 16px">
<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:36px;gap:12px"><!--wordmark--><a class="mut small" href="/" style="text-decoration:none">← Back to sessions</a></div>
<h1 style="font-size:24px;font-weight:600;margin:0 0 6px">Signed-in browsers</h1>
<p class="mut" style="margin:0 0 20px;line-height:1.5">Where you are signed in to the harness. Sign out a browser you no longer use or do not know: it must sign in with GitHub again. Your agent keeps running.</p>
<p id="msg" class="small mut" role="status" style="min-height:18px;margin:0 0 8px"></p>
<div id="rows"><p class="mut">Loading…</p></div>
<div id="more" hidden style="margin-top:18px"><button class="ghost danger" id="others">Sign out everywhere else</button></div>
</div>
<script>
const $=(s)=>document.querySelector(s);
const esc=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const say=(t,bad)=>{const m=$('#msg');m.textContent=t;m.className='small'+(bad?' danger':' mut')};
const day=(t)=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
const ago=(t)=>{const m=Math.round((Date.now()-Date.parse(t))/60000);if(m<15)return'active now';if(m<60)return m+' min ago';const h=Math.round(m/60);if(h<48)return h+' h ago';return Math.round(h/24)+' days ago'};
async function api(body){const r=await fetch('/__harness/api/browsers',{method:body?'POST':'GET',headers:{'content-type':'application/json','x-harness':'1'},body:body?JSON.stringify(body):undefined});if(r.status===401){location.href='/__harness/login?stay=1';throw new Error('Signed out.')}const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'HTTP '+r.status);return j}
const name=(b)=>b.browser+(b.system?' on '+b.system:'');
function row(b){
  return '<div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--line)"><div style="flex:1;min-width:0"><div style="font-weight:500;overflow-wrap:anywhere">'+esc(name(b))+(b.current?' <span style="font-size:12px;padding:3px 9px;border-radius:999px;background:var(--chip);color:var(--blue);margin-left:6px">This one</span>':'')+'</div><div class="mut small">First seen '+esc(day(b.firstSeen))+' · last seen '+esc(ago(b.lastSeen))+'</div></div><button class="ghost danger" data-out="'+esc(b.id)+'" data-name="'+esc(name(b))+'" data-current="'+(b.current?'1':'')+'">Sign out</button></div>';
}
async function load(){
  try{const d=await api();$('#rows').innerHTML=d.browsers.map(row).join('')||'<p class="mut">No browser is signed in.</p>';$('#more').hidden=d.browsers.filter((b)=>!b.current).length<1}
  catch(e){say(e.message,true)}
}
// Signing out the browser in front of the person also takes it off their push devices, as the Sign out
// button of Settings does: the gate is told its address, the browser unsubscribes. Never waits long.
async function forgetPush(){
  if(typeof navigator==='undefined'||!navigator.serviceWorker||typeof navigator.serviceWorker.getRegistrations!=='function')return;
  for(const reg of await navigator.serviceWorker.getRegistrations()){
    try{for(const shown of await reg.getNotifications())shown.close()}catch{}
    const sub=reg.pushManager?await reg.pushManager.getSubscription().catch(()=>null):null;
    if(!sub||!sub.endpoint)continue;
    await fetch('/__harness/api/push',{method:'POST',headers:{'content-type':'application/json','x-harness':'1'},body:JSON.stringify({action:'unsubscribe',endpoint:sub.endpoint})}).catch(()=>{});
    await sub.unsubscribe().catch(()=>{});
  }
}
document.addEventListener('click',async(e)=>{
  const b=e.target.closest('[data-out]');
  if(b){
    if(!confirm(b.dataset.current?'Sign out this browser?':'Sign out '+b.dataset.name+'?'))return;
    if(b.dataset.current){b.disabled=true;await Promise.race([forgetPush().catch(()=>{}),new Promise((done)=>setTimeout(done,2500))])}
    try{const out=await api({action:'signout',id:b.dataset.out});if(out.current){location.href='/__harness/login?stay=1';return}say(out.label+' is signed out.');load()}catch(err){say(err.message,true);load()}
    return;
  }
  if(e.target.closest('#others')&&confirm('Sign out every browser but this one?')){
    try{const out=await api({action:'others'});say(out.count+(out.count===1?' browser is':' browsers are')+' signed out.');load()}catch(err){say(err.message,true)}
  }
});
load();
</script>`
