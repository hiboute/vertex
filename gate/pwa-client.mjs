/**
 * What the gate adds to each page of the harness for the installed app: the
 * browser half of gate/pwa.mjs, appended to account.js (gate/pages.mjs).
 * Kept apart so that pages.mjs can take it without loading the routes.
 */

/**
 * What the gate adds to each page of the harness for the installed app
 * (part of account.js). The number on the icon: zero while the page is
 * looked at, read from the gate every minute while it is in the background.
 */
const BADGE_JS = `(() => {
  if (window.__harnessBadge) return; window.__harnessBadge = true;
  if (typeof navigator.setAppBadge !== 'function' || typeof navigator.clearAppBadge !== 'function') return;
  const set = (count) => { try { (count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {}); } catch {} };
  const hidden = () => document.visibilityState === 'hidden';
  // A page that was just left says so (away): the number is cleared, and the gate does not take it for a page in front.
  const ask = (method) => fetch('/__harness/api/badge', method === 'POST' ? { method, headers: { 'x-harness': '1', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'seen', away: hidden() }) } : { headers: { 'x-harness': '1' } });
  let timer = null;
  const read = () => ask('GET').then((r) => (r.ok ? r.json() : null)).then((value) => { if (value && hidden()) set(Number(value.count) || 0); }).catch(() => {});
  // Looked at, or just left: what is there now has been seen. Away, only what comes after counts.
  const turn = () => {
    clearInterval(timer); timer = null;
    set(0); ask('POST').catch(() => {});
    if (hidden()) timer = setInterval(read, 60000);
  };
  document.addEventListener('visibilitychange', turn);
  turn();
})();
`;

/**
 * Something shared while signed out comes back from sign-in as
 * `/#vx-share=<query>` (the sign-in only returns to the app itself): the page
 * moves on to the Capture form with it.
 */
const SHARE_JS = `(() => {
  const carried = /^#vx-share=(.+)$/.exec(location.hash);
  if (!carried) return;
  let query = '';
  try { query = decodeURIComponent(carried[1]); } catch { return; }
  location.replace('/__harness/share?' + query.replace(/#/g, '%23'));
})();
`;

/**
 * The worker watches the whole site from here on, so that a page asked for
 * while the network or the harness is away gets the calm page of
 * gate/offline.mjs. It is the worker of the notifications: a browser that
 * turned them on keeps its subscription.
 */
const WORKER_JS = `(() => {
  try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/__harness/sw.js', { scope: '/' }).catch(() => {}); } catch {}
})();
`;

/**
 * A browser that holds a push subscription says so once per page: the gate ties the device to the
 * sign-in of this browser, so that signing this browser out from another one removes the device too.
 * When the gate no longer has the device (it was removed that way), the browser lets go of its
 * subscription: the switch in Settings then says off, which is true.
 */
const DEVICE_JS = `(() => {
  if (window.__harnessDevice) return; window.__harnessDevice = true;
  try {
    if (!('serviceWorker' in navigator) || typeof navigator.serviceWorker.getRegistration !== 'function') return;
    setTimeout(async () => {
      try {
        const held = async () => { const reg = await navigator.serviceWorker.getRegistration('/__harness/'); const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null; return sub && sub.endpoint ? sub : null; };
        // True when the gate says it has no device with this address; anything else (known, signed out, away) is false.
        const unknown = async (sub) => { const r = await fetch('/__harness/api/push', { method: 'POST', headers: { 'x-harness': '1', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'here', endpoint: sub.endpoint }) }); const said = r.ok ? await r.json() : null; return Boolean(said && said.known === false); };
        const sub = await held();
        if (!sub || !(await unknown(sub))) return;
        // Notifications may be turned on at this very moment: the browser has its subscription a moment before
        // the gate does. Asked once more a little later, and only an address still unknown then is let go of.
        await new Promise((done) => setTimeout(done, 5000));
        const still = await held();
        if (still && still.endpoint === sub.endpoint && await unknown(still)) await still.unsubscribe();
      } catch {}
    }, 4000);
  } catch {}
})();
`;

/** Everything the gate adds to a page for the installed app, appended to account.js (gate/pages.mjs). */
export const PAGE_JS = BADGE_JS + SHARE_JS + WORKER_JS + DEVICE_JS;

