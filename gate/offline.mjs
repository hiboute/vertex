/**
 * When the network or the harness is away: a calm page instead of the
 * browser's error, in the installed app and in a tab alike.
 *
 * The worker (the same one as for notifications, gate/push.mjs) keeps one
 * thing: this page, which says nothing about anyone. It never keeps a page of
 * the app or an answer of the API, and it only steps in for the page itself
 * (a top-level navigation), when the request fails or a proxy in front says
 * the harness is not there. The page asks the gate now and then (`/__probe`,
 * which needs no sign-in) and reloads when it answers: the address is still
 * the one the person asked for, so they come back where they were.
 */
import { createHash } from 'node:crypto'
import { page, wordmark } from './pages.mjs'

/** The address the worker keeps the page from. */
export const OFFLINE_PATH = '/__harness/offline'

const OFFLINE_JS = `(() => {
  const status = document.getElementById('status'), why = document.getElementById('why'), now = document.getElementById('now');
  // Reloading too early shows this page again: each time in a row waits longer, up to half a minute.
  let tries = 0;
  try { const kept = JSON.parse(sessionStorage.getItem('harness.offline') || 'null'); if (kept && Date.now() - kept.at < 120000) tries = Math.min(6, Number(kept.tries) || 0); } catch {}
  let wait = Math.min(30, 3 * Math.pow(1.6, tries)), left = Math.round(wait), busy = false;
  const say = () => {
    why.textContent = navigator.onLine === false ? 'This device is offline.' : 'The harness is not answering. It may be restarting.';
    status.textContent = busy ? 'Trying now…' : 'Trying again in ' + left + ' s.';
  };
  const back = () => {
    try { sessionStorage.setItem('harness.offline', JSON.stringify({ tries: tries + 1, at: Date.now() })); } catch {}
    // Opened by its own address, there is nowhere to come back to: the app itself.
    if (location.pathname === ${JSON.stringify(OFFLINE_PATH)}) location.replace('/'); else location.reload();
  };
  const probe = async () => {
    if (busy) return;
    busy = true; say();
    let there = false;
    // The gate answers 404 here without any check. Anything else is a proxy in front of it, or no network.
    try { there = (await fetch('/__probe', { cache: 'no-store' })).status === 404; } catch {}
    if (there) { back(); return; }
    busy = false; wait = Math.min(30, wait * 1.6); left = Math.round(wait); say();
  };
  setInterval(() => { if (busy) return; left -= 1; if (left <= 0) probe(); else say(); }, 1000);
  now.addEventListener('click', probe);
  window.addEventListener('online', probe);
  window.addEventListener('offline', say);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') probe(); });
  say();
})();`

/** The page shown while the harness cannot be reached. Nothing in it depends on who looks. */
export const OFFLINE_PAGE = page('Vertex Harness', `<main class="center"><div class="card">
<div style="display:flex;justify-content:center;margin-bottom:36px">${wordmark()}</div>
<h1>Not connected</h1>
<p id="why" class="mut" style="margin:0 0 8px">The harness cannot be reached right now.</p>
<p class="mut" style="margin:0 0 28px">Nothing is lost. This page tries again by itself and brings you back where you were.</p>
<p id="status" class="small mut" role="status" style="margin:0 0 16px;min-height:1.4em"></p>
<button id="now" class="ghost" type="button" style="height:40px;padding:0 18px">Try now</button>
</div></main><script>${OFFLINE_JS}</script>`)

// A new page gets a new name, so a worker that was updated keeps the new page and drops the old.
const CACHE = `vx-offline-${createHash('sha256').update(OFFLINE_PAGE).digest('hex').slice(0, 12)}`

/**
 * The part of the worker for this: appended to the notification worker.
 * 502, 503 and 504 are what a proxy says while the gate restarts (and the gate
 * itself while a person's harness starts); 520 to 530 are Cloudflare's for an
 * origin that does not answer.
 */
export const OFFLINE_WORKER = `
const VX_OFFLINE=${JSON.stringify(OFFLINE_PATH)},VX_CACHE=${JSON.stringify(CACHE)},VX_AWAY=new Set([502,503,504,520,521,522,523,524,525,526,527,530]);
self.addEventListener('install',(event)=>event.waitUntil(caches.open(VX_CACHE).then((cache)=>cache.add(new Request(VX_OFFLINE,{cache:'reload'}))).catch(()=>{})));
self.addEventListener('activate',(event)=>event.waitUntil(caches.keys().then((names)=>Promise.all(names.filter((name)=>name.startsWith('vx-offline-')&&name!==VX_CACHE).map((name)=>caches.delete(name)))).catch(()=>{})));
self.addEventListener('fetch',(event)=>{
  const request=event.request;
  // Only the page itself: never a script, an API answer, a frame or anything that is sent.
  if(request.method!=='GET'||request.mode!=='navigate'||request.destination!=='document')return;
  // Not the harness's own page: the hand-off to the phone app, a preview of someone's app, a hook.
  if(/^\\/__(app|preview|hooks)\\//.test(new URL(request.url).pathname))return;
  event.respondWith((async()=>{
    const calm=async()=>{try{const cache=await caches.open(VX_CACHE);return await cache.match(VX_OFFLINE)||null;}catch{return null;}};
    let response;
    try{response=await fetch(request);}catch(error){const page=await calm();if(page)return page;throw error;}
    // The gate's own pages say what went wrong themselves (a sign-in that GitHub did not complete is a 502
    // with its own text): they are passed on, and never asked for again by the calm page.
    if(VX_AWAY.has(response.status)&&!new URL(request.url).pathname.startsWith('/__harness/')){const page=await calm();if(page)return page;}
    return response;
  })());
});
`
