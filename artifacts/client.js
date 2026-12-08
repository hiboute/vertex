// artifacts: Client half. Claude-style artifacts on the web: the viewer (a panel at the
// right of the window, the whole screen on a phone) with its versions, Preview / Code,
// Copy, Download and Open in a new tab; the card the `artifact` tool leaves in the chat;
// and the Artifacts page of all projects. window.__vxOpenArtifact(target) opens the
// viewer from anywhere (project-threads' Artifacts row): target is {id}, a files entry,
// or {projectId, id, file}. Routes: /api/artifacts/* (index.js). ASCII only: other
// characters as \u escapes.
window.__ModuleLoader__.load({
  id: '@local/artifacts',
  factory: (require) => {
    const React = require('react');
    const h = React.createElement;
    const {useState, useEffect, useMemo, useRef, useSyncExternalStore} = React;
    let createRoot = null;
    try { createRoot = require('react-dom/client').createRoot; } catch { /* the Artifacts page still works */ }
    const API = '/api/artifacts';
    const TYPES = {html: 'Page', markdown: 'Document', svg: 'Image', code: 'Code', text: 'Text', file: 'File', doc: 'Docs', slides: 'Slides', sheet: 'Sheets', design: 'Design', data: 'Data', whiteboard: 'Whiteboard'};

    const CSS = '.vxa-veil{position:fixed;inset:0;z-index:900;background:rgba(0,0,0,.18)}'
      + '.vxa-panel{position:fixed;top:0;right:0;bottom:0;z-index:901;width:min(860px,58vw);display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);border-left:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));box-shadow:-12px 0 40px rgba(0,0,0,.16);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}'
      + '@media (max-width:700px){.vxa-panel{width:100vw;border-left:0}}'
      + '.vxa-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));min-height:52px;box-sizing:border-box}'
      + '.vxa-title{flex:1;min-width:0;display:flex;flex-direction:column}.vxa-title b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxa-title span{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxa-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;min-width:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer;text-decoration:none;box-sizing:border-box}'
      + '.vxa-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}.vxa-btn.icon{padding:0;border-color:transparent}'
      + '.vxa-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;overflow:hidden}.vxa-seg button{height:30px;padding:0 10px;border:0;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}.vxa-seg button[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16));font-weight:600}'
      + '.vxa-select{height:32px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px;padding:0 8px;max-width:220px}'
      + '.vxa-body{flex:1;min-height:0;position:relative;background:#fff}.vxa-body iframe{border:0;width:100%;height:100%;display:block;background:#fff}'
      + '.vxa-code{margin:0;height:100%;overflow:auto;padding:16px 18px;box-sizing:border-box;background:#1b1b1d;color:#e4e4e7;font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}'
      + '.vxa-ask{position:absolute;left:12px;right:12px;top:12px;z-index:2;display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 8px 28px rgba(0,0,0,.14)}'
      + '.vxa-ask p{flex:1;min-width:220px;margin:0}.vxa-ask p b{font-weight:600}.vxa-ask p span{display:block;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-btn.primary{background:var(--dsw-alias-label-primary,#1f1f1f);color:var(--dsw-alias-bg-base,#fff);border-color:transparent}'
      + '.vxa-chip{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;cursor:pointer}.vxa-chip i{width:7px;height:7px;border-radius:50%;background:#2da44e}.vxa-chip.off i{background:#8a8f98}'
      // A pinned artifact inside a tab of the project's right panel (project-threads): no veil, no close.
      + '.vxa-panel.vxa-embed{position:relative;inset:auto;z-index:auto;width:100%;height:100%;border-left:0;box-shadow:none}.vxa-embed .vxa-head{min-height:44px;padding:6px 10px}.vxa-embed .vxa-tile{display:none}.vxa-embed .vxa-wide{display:none}.vxa-embed .vxa-title span{display:none}'
      // Share, as Claude's: who can open it, the link, Copy, Stop sharing.
      + '.vxa-share{position:absolute;right:12px;top:48px;z-index:5;width:340px;max-width:calc(100% - 24px);padding:14px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 12px 36px rgba(0,0,0,.18);box-sizing:border-box}'
      + '.vxa-share h3{margin:0 0 10px;font-size:15px;font-weight:600}.vxa-opt{display:flex;gap:10px;align-items:flex-start;width:100%;padding:9px 10px;margin:0 0 6px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:10px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.vxa-opt[aria-checked="true"]{border-color:var(--dsw-alias-label-primary,#1f1f1f)}.vxa-opt b{display:block;font-weight:600;font-size:13.5px}.vxa-opt span{display:block;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-opt i{flex:none;width:14px;height:14px;margin-top:2px;border-radius:50%;border:1.5px solid var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-opt[aria-checked="true"] i{border:4px solid var(--dsw-alias-label-primary,#1f1f1f)}'
      + '.vxa-link{display:flex;gap:6px;margin-top:8px}.vxa-link input{flex:1;min-width:0;height:32px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;background:var(--dsw-alias-bg-sunken,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:12px;padding:0 8px}.vxa-share p{margin:8px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-share .vxa-stop{margin-top:10px;width:100%}'
      + '.vxa-note{padding:40px 24px;text-align:center;color:var(--dsw-alias-label-secondary,#6b7280)}'
      + '.vxa-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap}@media (max-width:700px){.vxa-wide{display:none}.vxa-head{flex-wrap:wrap}.vxa-title{flex:1 1 calc(100% - 90px)}.vxa-close{order:2}.vxa-bar{order:3;width:100%}.vxa-bar .vxa-select{flex:1;max-width:none}}'
      // The card in the chat, as Claude's: an icon tile, the title, the type and version.
      + '.vxa-card{display:flex;align-items:center;gap:12px;width:min(440px,100%);margin:6px 0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:14px;background:var(--dsw-alias-bg-base,transparent);color:inherit;font:inherit;text-align:left;cursor:pointer;box-sizing:border-box}'
      + '.vxa-card:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08))}.vxa-tile{flex:none;width:44px;height:44px;border-radius:10px;display:grid;place-items:center;background:var(--dsw-alias-bg-sunken,rgba(128,128,128,.12));color:var(--dsw-alias-label-secondary,#6b7280)}'
      + '.vxa-card b{display:block;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxa-card span{display:block;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-row{display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;color:var(--dsw-alias-label-tertiary,#8a8f98)}'
      // The Artifacts page.
      + '.vxa-page{height:100%;overflow:auto;background:var(--dsw-alias-background-primary,transparent);color:var(--dsw-alias-label-primary,inherit)}.vxa-wrap{max-width:1080px;margin:auto;padding:28px 24px 60px}.vxa-page h1{font:600 26px/1.2 ui-serif,Georgia,serif;margin:0 0 4px}.vxa-sub{margin:0 0 18px;color:var(--dsw-alias-label-secondary,#6b7280)}'
      + '.vxa-filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px}.vxa-search{flex:1;min-width:200px;height:36px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:10px;background:transparent;color:inherit;font:inherit;padding:0 12px}'
      + '.vxa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px}.vxa-item{position:relative;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));border-radius:14px;overflow:hidden;cursor:pointer;background:var(--dsw-alias-bg-base,transparent)}'
      + '.vxa-item:hover{border-color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-thumb{height:132px;padding:12px 14px;overflow:hidden;font:600 11px/1.45 ui-serif,Georgia,serif;color:#3a3a3a;background:#f7f6f2;white-space:pre-wrap;word-break:break-word}.vxa-thumb.code{font:10.5px/1.5 ui-monospace,Menlo,monospace;background:#1b1b1d;color:#cfcfd4}.vxa-thumb.page{font-weight:400;font-family:-apple-system,sans-serif}'
      + '.vxa-meta{padding:10px 12px}.vxa-meta b{display:block;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxa-meta span{display:block;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxa-tabs{display:flex;align-items:center;gap:12px;margin:14px 0 22px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.18))}.vxa-tabs [role=tablist]{display:flex;gap:18px;flex:1}.vxa-tabs [role=tab]{border:0;background:none;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:14px;padding:6px 0 9px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}.vxa-tabs [role=tab][aria-selected="true"]{color:var(--dsw-alias-label-primary,#1f1f1f);border-bottom-color:currentColor;font-weight:500}'
      + '.vxa-tools{display:flex;align-items:center;gap:4px;padding-bottom:6px}.vxa-tools .vxa-search{height:32px;min-width:220px}.vxa-ibtn{width:32px;height:32px;display:grid;place-items:center;border:0;border-radius:8px;background:none;color:inherit;cursor:pointer}.vxa-ibtn:hover,.vxa-ibtn[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.vxa-make-l{font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b7280);margin-bottom:10px}.vxa-make{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:30px}.vxa-tilebtn{display:flex;flex-direction:column;align-items:flex-start;gap:6px;border:0;background:none;color:inherit;font:inherit;font-size:13px;cursor:pointer;padding:0}.vxa-tilebtn:disabled{cursor:progress;opacity:.7}'
      + '.vxa-tilebox{position:relative;width:96px;height:66px;border-radius:12px;display:grid;place-items:center;transition:transform .12s,box-shadow .12s}.vxa-tilebtn:hover .vxa-tilebox{transform:translateY(-1px);box-shadow:0 4px 14px rgba(0,0,0,.1)}.vxa-tilebox em{position:absolute;top:5px;left:6px;font:500 10px/1 sans-serif;font-style:normal;background:rgba(255,255,255,.75);color:#555;border-radius:5px;padding:3px 5px}'
      + '.vxa-pthumb{height:150px;overflow:hidden;background:#e6eefc;position:relative}.vxa-paper{position:absolute;left:12%;right:12%;top:18px;bottom:-8px;background:#fff;border-radius:4px 4px 0 0;box-shadow:0 1px 6px rgba(0,0,0,.12);padding:14px 14px 0;overflow:hidden;color:#1f1f1f}.vxa-paper-t{font:500 13px/1.2 ui-serif,Georgia,serif;margin-bottom:3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.vxa-paper-d{font-size:6.5px;color:#888;margin-bottom:6px}.vxa-paper-h{font:500 8.5px/1.3 ui-serif,Georgia,serif;margin:4px 0 2px}.vxa-paper-p{font-size:6.5px;line-height:1.45;color:#444;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}'
      + '.vxa-pframe{background:#fff}.vxa-pframe iframe{width:400%;height:400%;border:0;transform:scale(.25);transform-origin:0 0;pointer-events:none;background:#fff}.vxa-pthumb .vxa-thumb{height:100%;box-sizing:border-box}'
      + '.vxa-rows{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.18))}.vxa-rowi{position:relative;display:flex;align-items:center;gap:12px;padding:10px 8px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.18));cursor:pointer}.vxa-rowi:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.06))}.vxa-rowi b{flex:1;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxa-rowi>span:not(.vxa-rowicon){font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxa-rowicon{width:28px;height:28px;border-radius:7px;display:grid;place-items:center;background:rgba(128,128,128,.12)}.vxa-rowi .vxa-more{position:static;opacity:0}.vxa-rowi:hover .vxa-more{opacity:1}'
      + '@media (prefers-color-scheme:dark){.vxa-pthumb{background:#26303f}}'
      + '.vxa-more{position:absolute;top:8px;right:8px;opacity:0}.vxa-item:hover .vxa-more,.vxa-more:focus{opacity:1}.vxa-more .vxa-btn{background:var(--dsw-alias-bg-base,#fff);height:28px;font-size:12px}@media (hover:none){.vxa-more{opacity:1}}';

    function ensureStyle() {
      if (document.getElementById('vxa-style')) return;
      const style = document.createElement('style'); style.id = 'vxa-style'; style.textContent = CSS; document.head.appendChild(style);
    }
    async function get(path) {
      const response = await fetch(API + path, {credentials: 'same-origin', cache: 'no-store'});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Request failed.');
      return data;
    }
    async function post(path, input) {
      const response = await fetch(API + path, {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Request failed.');
      return data;
    }
    // The person's GitHub login: a shared link is /s/<login>/<token> (gate/artifact-links.mjs).
    let loginPromise = null;
    const myLogin = () => loginPromise ??= fetch('/__harness/api/me', {credentials: 'same-origin', cache: 'no-store'}).then((r) => r.ok ? r.json() : {}).then((d) => d.login || '', () => '');
    const shareUrl = (login, token) => location.origin + '/s/' + encodeURIComponent(login) + '/' + token;
    // A connector's name as the person reads it.
    const serverLabel = (server) => server === 'github' ? 'GitHub' : String(server || 'a connector');
    async function act(input) {
      const response = await fetch(API + '/act', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Request failed.');
      return data;
    }
    const ago = (iso) => {
      const s = (Date.now() - Date.parse(iso)) / 1000;
      if (!Number.isFinite(s)) return '';
      if (s < 60) return 'just now';
      if (s < 3600) return Math.floor(s / 60) + ' min ago';
      if (s < 86400) return Math.floor(s / 3600) + ' h ago';
      if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
      return new Date(iso).toLocaleDateString();
    };
    const typeLabel = (a) => KINDS[a?.type]?.label || TYPES[a?.type] || 'File';
    // A Markdown excerpt as it reads: without its marks and table rules.
    const plain = (md) => String(md || '').split('\n').filter((l) => !/^\s*\|?\s*:?-{2,}/.test(l)).map((l) => l.replace(/^#{1,6}\s+/, '').replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '\u2022 ').replace(/^\s*[-*+]\s+/, '\u2022 ').replace(/\*\*|__|`/g, '').replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, '   ')).join('\n');
    const textual = (mime) => /^text\/|^image\/svg|^application\/(?:json|xml)/.test(mime || '');

    // The one viewer of the page: which artifact is open, shared with the opener.
    let target = null;
    const listeners = new Set();
    const setTarget = (value) => { target = value; for (const f of listeners) f(); };
    const subscribe = (f) => { listeners.add(f); return () => listeners.delete(f); };
    function openArtifact(arg) {
      const id = arg?.id ?? arg?.file?.id ?? arg?.artifact?.id;
      if (typeof id !== 'string' || !id) return false;
      mountHost();
      setTarget({id, version: arg?.version ?? null});
      return true;
    }

    function Icon({type, size = 20}) {
      const p = {width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'};
      if (type === 'code') return h('svg', p, h('path', {d: 'M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14'}));
      if (type === 'html') return h('svg', p, h('rect', {x: 3, y: 4, width: 18, height: 16, rx: 2}), h('path', {d: 'M3 8h18'}));
      if (type === 'doc') return h('svg', p, h('path', {d: 'M7 3h7l5 5v13H7z'}), h('path', {d: 'M14 3v5h5'}));
      if (type === 'svg' || type === 'image') return h('svg', p, h('rect', {x: 3, y: 4, width: 18, height: 16, rx: 2}), h('circle', {cx: 9, cy: 10, r: 1.6}), h('path', {d: 'M21 16l-5-5-9 9'}));
      return h('svg', p, h('path', {d: 'M7 3h7l5 5v13H7z'}), h('path', {d: 'M14 3v5h5M10 13h6M10 17h6'}));
    }
    function Close() { return h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round'}, h('path', {d: 'M6 6l12 12M18 6L6 18'})); }

    function SharePanel({item, onClose}) {
      const [share, setShare] = useState(null);
      const [login, setLogin] = useState('');
      const [busy, setBusy] = useState(false);
      const [copied, setCopied] = useState(false);
      const [error, setError] = useState('');
      useEffect(() => {
        let live = true;
        get('/share?id=' + encodeURIComponent(item.id)).then((d) => { if (live) setShare(d.share); }, (e) => { if (live) setError(e.message); });
        myLogin().then((l) => { if (live) setLogin(l); });
        const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', key, true);
        return () => { live = false; window.removeEventListener('keydown', key, true); };
      }, [item.id]);
      const set = async (access) => {
        if (busy || share?.access === access) return;
        setBusy(true); setError('');
        try { setShare((await post('/share', {id: item.id, access})).share); } catch (e) { setError(e.message); }
        setBusy(false);
      };
      const url = share?.access === 'link' && login ? shareUrl(login, share.token) : '';
      const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) { setError('Could not copy: ' + e.message); } };
      const option = (access, title, line) => h('button', {type: 'button', role: 'radio', className: 'vxa-opt', 'aria-checked': share?.access === access, disabled: busy || !share, 'data-testid': 'artifact-share-' + access, onClick: () => set(access)},
        h('i'), h('span', null, h('b', null, title), h('span', null, line)));
      return h('div', {className: 'vxa-share', role: 'dialog', 'aria-label': 'Share artifact', 'data-testid': 'artifact-share'},
        h('h3', null, 'Share artifact'),
        h('div', {role: 'radiogroup', 'aria-label': 'Who can open it'},
          option('private', 'Private', 'Only you can see it.'),
          option('link', 'Anyone with the link', 'Opens without signing in. Shows the newest version; your connectors stay off.')),
        url ? h('div', {className: 'vxa-link'},
          h('input', {readOnly: true, value: url, 'aria-label': 'Link', 'data-testid': 'artifact-share-url', onFocus: (e) => e.target.select()}),
          h('button', {type: 'button', className: 'vxa-btn primary', onClick: copy}, copied ? 'Copied' : 'Copy link')) : null,
        share?.access === 'link' ? h('button', {type: 'button', className: 'vxa-btn vxa-stop', disabled: busy, onClick: () => set('private')}, 'Stop sharing') : null,
        share?.access === 'link' ? h('p', null, 'Stopping turns this link off at once. Sharing again makes a new link.') : null,
        error ? h('p', {role: 'alert'}, error) : null);
    }

    function Viewer({open, onClose, embedded = false, onUnpin = null}) {
      const [item, setItem] = useState(null);
      const [version, setVersion] = useState(open.version);
      const [shown, setShown] = useState(null);
      const [mode, setMode] = useState('preview');
      const [source, setSource] = useState(null);
      const [error, setError] = useState('');
      const [copied, setCopied] = useState(false);
      // Connectors (connectors.js): the page asks through postMessage, the Host answers,
      // and the person allows each connector once for this page.
      const frame = useRef(null);
      const [ask, setAsk] = useState(null);
      const [granted, setGranted] = useState([]);
      const [refused, setRefused] = useState([]);
      const bridge = useRef({waiting: [], refused: new Set()});
      useEffect(() => {
        if (!item) return undefined;
        let live = true;
        const state = {waiting: [], refused: new Set()};
        bridge.current = state;
        setAsk(null); setGranted([]); setRefused([]);
        get('/connectors/grants?id=' + encodeURIComponent(item.id)).then((d) => { if (live) setGranted(d.granted || []); }, () => {});
        const reply = (source, id, out) => { try { source.postMessage(Object.assign({vxConnectors: 1, id}, out), '*'); } catch { /* the page went away */ } };
        const run = async (source, m) => {
          let out;
          try { out = await post('/connectors', {id: item.id, op: m.op, data: m.data}); } catch (e) { out = {error: {code: 'tool_error', message: e.message}}; }
          const server = m.data && m.data.server;
          if (live && out.error && out.error.code === 'approval_required' && !state.refused.has(server)) {
            state.waiting.push({source, m});
            setAsk({server});
            return;
          }
          reply(source, m.id, out);
        };
        state.run = run;
        state.reply = reply;
        const onMessage = (e) => {
          const m = e.data;
          if (!frame.current || e.source !== frame.current.contentWindow || !m || m.vxConnectors !== 1 || typeof m.id !== 'string') return;
          void run(e.source, m);
        };
        window.addEventListener('message', onMessage);
        return () => { live = false; window.removeEventListener('message', onMessage); };
      }, [item?.id]);
      const decide = async (server, allow) => {
        const state = bridge.current;
        setAsk(null);
        const queued = state.waiting.filter((w) => w.m.data && w.m.data.server === server);
        state.waiting = state.waiting.filter((w) => !queued.includes(w));
        if (allow) {
          state.refused.delete(server);
          setRefused([...state.refused]);
          try { setGranted((await post('/connectors/grant', {id: item.id, server, allow: true})).granted || []); } catch (e) { setError(e.message); return; }
          for (const w of queued) void state.run(w.source, w.m);
        } else {
          state.refused.add(server);
          setRefused([...state.refused]);
          for (const w of queued) state.reply(w.source, w.m.id, {error: {code: 'approval_required', message: 'You did not allow ' + serverLabel(server) + ' for this page.'}});
        }
      };
      const stopServer = async (server) => {
        try { setGranted((await post('/connectors/grant', {id: item.id, server, allow: false})).granted || []); } catch (e) { setError(e.message); }
      };
      useEffect(() => {
        let live = true;
        setItem(null); setShown(null); setError(''); setMode('preview'); setVersion(open.version);
        get('/item?id=' + encodeURIComponent(open.id)).then((d) => { if (live) setItem(d.artifact); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [open.id, open.version]);
      const number = version || item?.version || null;
      useEffect(() => {
        if (!item || !number) return undefined;
        let live = true;
        setShown(null); setSource(null);
        get('/render?id=' + encodeURIComponent(item.id) + '&version=' + number).then((d) => { if (live) setShown(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [item?.id, number]);
      const current = item?.versions?.find((v) => v.number === number);
      const isText = textual(current?.mime);
      const rawUrl = item && number ? API + '/raw?id=' + encodeURIComponent(item.id) + '&version=' + number : null;
      // The source is kept with the address it came from: another version fetches its own.
      const loadSource = async () => {
        if (!rawUrl) return null;
        if (source && source.url === rawUrl) return source.text;
        const text = await (await fetch(rawUrl, {credentials: 'same-origin', cache: 'no-store'})).text();
        setSource({url: rawUrl, text});
        return text;
      };
      useEffect(() => { if (mode === 'code') loadSource().catch((e) => setError(e.message)); }, [mode, rawUrl]);
      useEffect(() => {
        if (embedded) return undefined;
        const key = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
      }, [onClose, embedded]);
      // Share, and pin to the project's right panel (as Claude's "Pin to project").
      const [sharing, setSharing] = useState(false);
      const [pinned, setPinned] = useState(null);
      useEffect(() => {
        setSharing(false); setPinned(null);
        if (!item?.projectId || embedded) return undefined;
        let live = true;
        get('/pins?projectId=' + encodeURIComponent(item.projectId)).then((d) => { if (live) setPinned((d.pins || []).some((p) => p.id === item.id)); }, () => {});
        return () => { live = false; };
      }, [item?.id, embedded]);
      const togglePin = async () => {
        try {
          const d = await post('/pins', {projectId: item.projectId, id: item.id, pinned: !pinned});
          const now = (d.pins || []).some((p) => p.id === item.id);
          setPinned(now);
          window.dispatchEvent(new CustomEvent('vx-artifact-pins', {detail: {projectId: item.projectId, pins: d.pins || []}}));
        } catch (e) { setError(e.message); }
      };
      const copy = async () => {
        try { await navigator.clipboard.writeText(await loadSource()); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) { setError('Could not copy: ' + e.message); }
      };
      // An editable kind opens with its chat: made when it has none, shown in the main area
      // at the left of the editor (ArtifactShell narrows it).
      const editable = Boolean(item && KINDS[item.type]?.Editor);
      useEffect(() => {
        if (!editable || embedded) return undefined;
        let live = true;
        post('/chat', {id: item.id}).then((d) => { if (live && d.sessionId) openChat?.(d.sessionId); }, (e) => console.error('[artifacts] chat', e?.message ?? String(e)));
        return () => { live = false; };
      }, [editable, item?.id, embedded]);
      // An editable kind (a doc, a sheet, a deck...) opens in its own editor.
      if (item && KINDS[item.type]?.Editor) return h(KINDS[item.type].Editor, {id: item.id, item, onClose, embedded});
      let body;
      if (error) body = h('div', {className: 'vxa-note', role: 'alert'}, error);
      else if (!shown) body = h('div', {className: 'vxa-note'}, 'Loading\u2026');
      else if (mode === 'code' && isText) body = h('pre', {className: 'vxa-code', 'data-testid': 'artifact-source'}, source && source.url === rawUrl ? source.text : 'Loading\u2026');
      else if (shown.kind === 'html' || shown.kind === 'image') {
        // No allow-same-origin: the page runs without the harness origin, its cookies or its API.
        body = h('iframe', {key: item.id + ':' + number, ref: frame, title: item.title, srcDoc: shown.html, 'data-testid': 'artifact-frame',
          sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads', referrerPolicy: 'no-referrer'});
      } else if (shown.kind === 'pdf') body = h('iframe', {key: item.id + ':' + number, title: item.title, src: rawUrl});
      else body = h('div', {className: 'vxa-note'}, 'This file cannot be shown here. ', h('a', {href: rawUrl + '&download=1'}, 'Download it'), '.');
      const meta = item ? [typeLabel(item), item.projectName || null, current ? ago(current.createdAt) : null].filter(Boolean).join(' \u00b7 ') : '';
      return h(React.Fragment, null,
        embedded ? null : h('div', {className: 'vxa-veil', onClick: onClose}),
        h('section', {className: 'vxa-panel' + (embedded ? ' vxa-embed' : ''), role: embedded ? 'region' : 'dialog', 'aria-label': item ? item.title : 'Artifact', 'data-testid': embedded ? 'artifact-pane' : 'artifact-viewer'},
          h('div', {className: 'vxa-head'},
            h('span', {className: 'vxa-tile', style: {width: 32, height: 32, borderRadius: 8}}, h(Icon, {type: item?.type, size: 17})),
            h('div', {className: 'vxa-title'}, h('b', null, item ? item.title : 'Artifact'), h('span', null, meta)),
            h('div', {className: 'vxa-bar'},
              granted.map((server) => h('button', {key: 'g-' + server, type: 'button', className: 'vxa-chip', title: 'This page reads ' + serverLabel(server) + ' through your connector. Click to stop it.', 'data-testid': 'artifact-connector', onClick: () => stopServer(server)}, h('i'), serverLabel(server))),
              refused.filter((server) => !granted.includes(server)).map((server) => h('button', {key: 'r-' + server, type: 'button', className: 'vxa-chip off', title: 'Allow ' + serverLabel(server) + ' for this page', onClick: () => decide(server, true)}, h('i'), serverLabel(server) + ' off')),
              item && item.versions.length > 1 ? h('select', {className: 'vxa-select', 'aria-label': 'Version', value: number || '', onChange: (e) => setVersion(Number(e.target.value))},
                [...item.versions].reverse().map((v) => h('option', {key: v.id, value: v.number}, 'Version ' + v.number + (v.number === item.version ? ' (latest)' : '') + (v.label ? ' \u00b7 ' + v.label : '')))) : null,
              isText && shown?.kind === 'html' ? h('div', {className: 'vxa-seg', role: 'group', 'aria-label': 'View'},
                h('button', {type: 'button', 'aria-pressed': mode === 'preview', onClick: () => setMode('preview')}, 'Preview'),
                h('button', {type: 'button', 'aria-pressed': mode === 'code', onClick: () => setMode('code')}, 'Code')) : null,
              isText ? h('button', {type: 'button', className: 'vxa-btn vxa-wide', onClick: copy}, copied ? 'Copied' : 'Copy') : null,
              rawUrl ? h('a', {className: 'vxa-btn vxa-wide', href: rawUrl + '&download=1', download: current?.filename || ''}, 'Download') : null,
              item && number ? h('a', {className: 'vxa-btn vxa-wide', href: API + '/view?id=' + encodeURIComponent(item.id) + '&version=' + number, target: '_blank', rel: 'noopener noreferrer', title: 'Open in a new tab'}, 'Open') : null,
              item && !embedded && item.projectId && pinned !== null ? h('button', {type: 'button', className: 'vxa-btn vxa-wide', 'aria-pressed': pinned, 'data-testid': 'artifact-pin', title: pinned ? 'Take it off the project\'s side panel' : 'Keep it in the + menu of the project\'s side panel', onClick: togglePin}, pinned ? 'Unpin' : 'Pin to project') : null,
              item && embedded && onUnpin ? h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'artifact-unpin', title: 'Take it off the project\'s side panel', onClick: onUnpin}, 'Unpin') : null,
              item ? h('button', {type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, 'data-testid': 'artifact-share-button', onClick: () => setSharing((v) => !v)}, 'Share') : null,
              ),
            embedded ? null : h('button', {type: 'button', className: 'vxa-btn icon vxa-close', 'aria-label': 'Close', onClick: onClose}, h(Close))),
          sharing && item ? h(SharePanel, {item, onClose: () => setSharing(false)}) : null,
          h('div', {className: 'vxa-body'},
            ask ? h('div', {className: 'vxa-ask', role: 'alertdialog', 'aria-label': 'Allow ' + serverLabel(ask.server), 'data-testid': 'artifact-connector-ask'},
              h('p', null, h('b', null, 'This page wants to use ' + serverLabel(ask.server)), h('span', null, ask.server === 'github' ? 'It reads through your GitHub sign-in, read only. No token is given to the page.' : 'It reads through your ' + serverLabel(ask.server) + ' connector, read only.')),
              h('button', {type: 'button', className: 'vxa-btn', onClick: () => decide(ask.server, false)}, 'Not now'),
              h('button', {type: 'button', className: 'vxa-btn primary', onClick: () => decide(ask.server, true)}, 'Allow')) : null,
            body)));
    }
    function Host() {
      const open = useSyncExternalStore(subscribe, () => target);
      return open ? h(Viewer, {open, onClose: () => setTarget(null)}) : null;
    }
    let host = null;
    function mountHost() {
      ensureStyle();
      if (host || !createRoot) return;
      const div = document.createElement('div'); div.id = 'vxa-host'; document.body.appendChild(div);
      host = createRoot(div); host.render(h(Host));
    }

    // A pinned artifact in a tab of the project's right panel (project-threads): the same viewer,
    // embedded. Returns a function that unmounts it.
    function mountPane(element, {id, onUnpin} = {}) {
      ensureStyle();
      if (!createRoot || !element || typeof id !== 'string' || !id) return () => {};
      const root = createRoot(element);
      root.render(h(Viewer, {open: {id, version: null}, onClose: () => {}, embedded: true, onUnpin: onUnpin || null}));
      return () => { try { root.unmount(); } catch { /* already gone */ } };
    }

    // The card the `artifact` tool leaves in the chat (tool.call.toolview, key "artifact").
    function resultOf(block) {
      for (const part of block?.content ?? []) {
        if (part?.type !== 'text') continue;
        try { const value = JSON.parse(part.text); if (value && typeof value === 'object') return value; } catch { /* not ours */ }
      }
      return null;
    }
    function ToolCard(props) {
      ensureStyle();
      const block = props.block;
      const args = block?.args;
      const read = (key) => { try { return args?.text?.(key); } catch { return undefined; } };
      const action = read('action') || 'publish';
      const title = read('title');
      const tool = props.toolName || block?.name || '';
      if (action === 'reply') return h('div', {className: 'vxa-row'}, h(Icon, {type: 'doc', size: 15}), 'Replied in a comment');
      if (action === 'read' && tool !== 'artifact' && read('id') && !read('version') && props.kind) return h('div', {className: 'vxa-row'}, h(Icon, {type: 'doc', size: 15}), 'Read the doc');
      if (action === 'read' || action === 'list') {
        const r = props.phase === 'result' ? resultOf(block) : null;
        return h('div', {className: 'vxa-row'}, h(Icon, {type: 'doc', size: 15}), action === 'list' ? 'Listed artifacts' : 'Read ' + (r?.title ? '"' + r.title + '"' : 'an artifact'));
      }
      if (props.phase !== 'result') {
        return h('div', {className: 'vxa-card', 'aria-busy': 'true', 'data-testid': 'artifact-card-pending'},
          h('span', {className: 'vxa-tile'}, h(KindIcon, {type: props.kind || read('type')})),
          h('div', {style: {minWidth: 0}}, h('b', null, title || (action === 'update' || action === 'edit' ? 'Updating ' + (props.kind ? 'the ' + kindLabel(props.kind).toLowerCase() : 'an artifact') : 'Writing ' + (props.kind ? kindLabel(props.kind).toLowerCase() : 'an artifact'))), h('span', null, action === 'update' || action === 'edit' ? 'Editing\u2026' : 'Writing\u2026')));
      }
      const r = resultOf(block);
      if (block.isError || !r?.artifact) {
        const reason = block?.error?.reason || (block?.content ?? []).map((p) => p?.text || '').join(' ').slice(0, 200);
        return h('div', {className: 'vxa-row', role: 'note'}, h(Icon, {type: 'doc', size: 15}), 'Artifact not saved' + (reason ? ': ' + reason : '.'));
      }
      const a = r.artifact;
      return h('button', {type: 'button', className: 'vxa-card', 'data-testid': 'artifact-tool-card', onClick: () => openArtifact({id: a.id, version: a.version})},
        h('span', {className: 'vxa-tile'}, h(KindIcon, {type: a.type})),
        h('div', {style: {minWidth: 0, flex: 1}}, h('b', null, a.title), h('span', null, [kindLabel(a.type), a.versions > 1 ? 'Version ' + a.version : null, a.label || null].filter(Boolean).join(' \u00b7 '))),
        h('span', {className: 'vxa-btn', 'aria-hidden': 'true', style: {pointerEvents: 'none'}}, 'Open'));
    }

    // The cards under a finished answer, as Claude shows them: the artifacts this chat published or
    // updated during the turn (conversation.chat.turnTail). The tool rows above stay folded with the work.
    const fetched = new Map();
    function sessionArtifacts(sessionId, after) {
      const known = fetched.get(sessionId);
      if (known && known.at >= after) return known.promise;
      const promise = get('/list?sessionId=' + encodeURIComponent(sessionId)).then((d) => d.artifacts, () => []);
      fetched.set(sessionId, {at: Date.now(), promise});
      return promise;
    }
    function TurnArtifacts(props) {
      const turn = props.turn;
      const sessionId = props.sessionId;
      const start = turn?.start?.time;
      const end = turn?.end?.time;
      const closed = turn?.status === 'closed' && Number.isFinite(start) && Number.isFinite(end);
      const [list, setList] = useState(null);
      useEffect(() => {
        if (!closed || !sessionId) return undefined;
        let live = true;
        sessionArtifacts(sessionId, end).then((all) => { if (live) setList(all); });
        return () => { live = false; };
      }, [closed, sessionId, end]);
      if (!closed || !list) return null;
      const made = [];
      for (const a of list) {
        const inTurn = a.versions.filter((v) => (v.sessionId === sessionId || (!v.sessionId && a.sessionId === sessionId)) && Date.parse(v.createdAt) >= start && Date.parse(v.createdAt) <= end);
        if (inTurn.length) made.push({a, v: inTurn.at(-1)});
      }
      if (!made.length) return null;
      ensureStyle();
      return h('div', {'data-testid': 'artifact-turn'}, made.map(({a, v}) => h('button', {key: a.id, type: 'button', className: 'vxa-card', 'data-testid': 'artifact-card', onClick: () => openArtifact({id: a.id, version: v.number})},
        h('span', {className: 'vxa-tile'}, h(KindIcon, {type: a.type})),
        h('div', {style: {minWidth: 0, flex: 1}}, h('b', null, a.title), h('span', null, [typeLabel(a), a.versions.length > 1 ? 'Version ' + v.number : null, v.label || null].filter(Boolean).join(' \u00b7 '))),
        h('span', {className: 'vxa-btn', 'aria-hidden': 'true', style: {pointerEvents: 'none'}}, 'Open'))));
    }


    // ---------------------------------------------------------------------------------- Docs
    // A doc (artifacts/docs.js) opens in this editor, as Claude Docs: the title, the date and
    // author chips, the blocks edited live, a toolbar over a selection, the bottom bar (text
    // style, table, image, checklist, divider, comment, Ask), comments in the margin where an
    // @mention calls the agent, Editing / Viewing, versions and Share. The panel leaves the chat
    // usable at its left. Edits are sent block by block (/api/artifacts/doc/ops); the doc is
    // read again every 2.5 s, so the agent's edits show while the person writes elsewhere.
    const DOC_CSS = '.vxd-panel{width:min(1040px,62vw)}.vxd-panel.vxd-wide{width:min(1400px,78vw)}.vxd-panel.vxa-embed{width:100%}@media (max-width:700px){.vxd-panel{width:100vw}}'
      + '.vxd-scroll{flex:1;min-height:0;overflow:auto;position:relative;background:var(--dsw-alias-bg-base,#fff)}'
      + '.vxd-cols{display:flex;justify-content:center;gap:24px;padding:40px clamp(14px,4vw,48px) 120px;min-height:100%;box-sizing:border-box}'
      + '.vxd-page{flex:1;max-width:700px;min-width:0;position:relative;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--dsw-alias-label-primary,#1f1f1f)}.vxd-page.vxd-widep{max-width:1100px}'
      + '.vxd-title{font:500 38px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 10px;outline:none;word-break:break-word}.vxd-page .vxd-t.vxd-title:empty:before{content:"Title";color:#b4b4b4}'
      + '.vxd-chips{display:flex;gap:8px;align-items:center;margin:0 0 26px;font-size:12.5px;color:var(--dsw-alias-label-secondary,#6b6b6b)}.vxd-chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));border-radius:6px;padding:1px 8px}'
      + '.vxd-b{position:relative;margin:0;padding:2px 0}.vxd-b:hover>.vxd-handle{opacity:1}.vxd-handle{position:absolute;left:-30px;top:4px;width:22px;height:22px;border:0;border-radius:5px;background:transparent;color:#9a9a9a;cursor:pointer;opacity:0;font:14px/22px sans-serif;padding:0}.vxd-handle:hover,.vxd-handle:focus{background:rgba(128,128,128,.14);opacity:1}@media (hover:none){.vxd-handle{display:none}}'
      + '.vxd-t{outline:none;min-height:1.65em;white-space:pre-wrap;word-break:break-word}.vxd-t:empty:before{content:attr(data-ph);color:#b4b4b4}.vxd-t:not(:focus):empty:before{content:""}.vxd-only .vxd-t:empty:before{content:attr(data-ph)}'
      + '.vxd-h1{font:500 1.7em/1.25 ui-serif,Georgia,serif;margin-top:.9em}.vxd-h2{font:500 1.38em/1.3 ui-serif,Georgia,serif;margin-top:.8em}.vxd-h3{font:600 1.12em/1.35 ui-serif,Georgia,serif;margin-top:.6em}'
      + '.vxd-li{display:flex;gap:8px;align-items:flex-start}.vxd-li>.vxd-mark{flex:none;min-width:18px;text-align:right;color:var(--dsw-alias-label-secondary,#6b6b6b);user-select:none}.vxd-li>.vxd-t{flex:1}.vxd-li input{margin:6px 2px 0 0;width:15px;height:15px;cursor:pointer}.vxd-done>.vxd-t{text-decoration:line-through;color:#8a8f98}'
      + '.vxd-quote{border-left:3px solid #d8d6cf;padding-left:14px;color:var(--dsw-alias-label-secondary,#555)}.vxd-code{font:13.5px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f6f5f2;color:#1f1f1f;border-radius:8px;padding:12px 14px;white-space:pre;overflow:auto;outline:none}'
      + '.vxd-page code{font:.88em ui-monospace,Menlo,monospace;background:rgba(128,128,128,.14);border-radius:4px;padding:.08em .3em}.vxd-page a{color:#2a62d1}.vxd-hr{border:0;border-top:1px solid #e2e0da;margin:14px 0}'
      + '.vxd-table{border-collapse:collapse;width:100%;margin:6px 0}.vxd-table td{border:1px solid #e2e0da;padding:5px 9px;vertical-align:top;min-width:40px}.vxd-table tr.vxd-th td{background:#f6f5f2;font-weight:600}.vxd-tools{display:flex;gap:4px;flex-wrap:wrap;margin:2px 0 4px;opacity:0}.vxd-b:hover .vxd-tools,.vxd-b:focus-within .vxd-tools{opacity:1}.vxd-tools button{font:12px/1 inherit;height:24px;padding:0 8px;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;cursor:pointer}@media (hover:none){.vxd-tools{opacity:1}}'
      + '.vxd-fig{margin:8px 0}.vxd-fig img{max-width:100%;border-radius:6px;display:block}.vxd-fig .vxd-t{font-size:13px;color:#6b6b6b;margin-top:4px}.vxd-chart{border:1px solid #e2e0da;border-radius:10px;padding:8px;margin:8px 0}.vxd-chart svg{width:100%;height:auto;display:block}.vxd-chart p{margin:4px 0 0;font-size:12px;color:#8a8f98}'
      + '.vxd-sel{position:absolute;z-index:20;display:flex;align-items:center;gap:1px;padding:3px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.14);white-space:nowrap;transform:translateX(-50%)}'
      + '.vxd-sel button,.vxd-bar button{height:28px;min-width:28px;padding:0 7px;border:0;border-radius:6px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:5px}.vxd-sel button:hover,.vxd-bar button:hover,.vxd-sel button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxd-sep{width:1px;height:18px;background:rgba(128,128,128,.25);margin:0 3px}'
      + '.vxd-pop{position:absolute;z-index:30;padding:6px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 8px 26px rgba(0,0,0,.16);display:flex;flex-direction:column;min-width:170px}.vxd-pop button{justify-content:flex-start;height:30px;width:100%}.vxd-pop .vxd-swatches{display:grid;grid-template-columns:repeat(6,22px);gap:6px;padding:4px}.vxd-pop .vxd-swatches button{min-width:22px;width:22px;height:22px;border-radius:50%;border:1px solid rgba(0,0,0,.1);padding:0}'
      + '.vxd-stage{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}'
      + '.vxd-dock{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:15;display:flex;flex-direction:column;align-items:center;gap:8px;max-width:calc(100% - 24px)}'
      + '.vxd-bar{display:flex;gap:2px;align-items:center;padding:4px 6px;border-radius:999px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.12);overflow-x:auto;max-width:100%;box-sizing:border-box}.vxd-bar button{height:32px;min-width:32px;border-radius:999px;justify-content:center}.vxd-bar button[aria-expanded="true"]{background:rgba(128,128,128,.14)}.vxd-bar .vxd-tt{font:600 14px/1 ui-serif,Georgia,serif;padding:0 9px}'
      + '.vxd-pop button{display:flex;align-items:center;gap:8px;border:0;border-radius:6px;background:transparent;color:inherit;font:13.5px/1 -apple-system,BlinkMacSystemFont,sans-serif;padding:0 8px;cursor:pointer;text-align:left}.vxd-pop button:hover{background:rgba(128,128,128,.12)}'
      + '.vxd-pop .vxd-count{font-size:12px;color:#8a8f98;padding:4px 8px 8px;margin-bottom:4px;border-bottom:1px solid rgba(128,128,128,.2);white-space:nowrap}.vxd-pop .vxd-mi{display:flex;gap:9px;align-items:center}.vxd-pop .vxd-mi>i{width:20px;font-style:normal;text-align:center;color:#8a8f98;font-size:12px}.vxd-pop button[aria-selected="true"]{background:rgba(128,128,128,.14)}.vxd-pop .vxd-line{height:1px;background:rgba(128,128,128,.2);margin:4px 2px}.vxd-pop .vxd-empty{padding:6px 8px;font-size:12.5px;color:#8a8f98}'
      + '.vxd-switch{margin-left:auto;width:28px;height:16px;border-radius:999px;background:rgba(128,128,128,.35);position:relative;flex:none}.vxd-switch:after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:left .12s}.vxd-switch.on{background:#2a62d1}.vxd-switch.on:after{left:14px}.vxd-menu{max-height:min(420px,60vh);overflow:auto}'
      + '.vxd-titleb{font:500 2.1em/1.2 ui-serif,Georgia,serif;margin-top:.4em}.vxd-small{font-size:.85em;color:var(--dsw-alias-label-secondary,#6b6b6b)}'
      + '.vxd-tog{display:flex;gap:2px;align-items:flex-start}.vxd-tog>button{flex:none;width:22px;height:22px;margin-top:2px;padding:0;border:0;border-radius:5px;background:transparent;color:inherit;cursor:pointer;display:grid;place-items:center;transition:transform .12s}.vxd-tog>button:hover{background:rgba(128,128,128,.14)}.vxd-tog>button.open{transform:rotate(90deg)}.vxd-tog>div{flex:1;min-width:0}.vxd-togbody{margin-top:2px;color:var(--dsw-alias-label-secondary,#444)}'
      + '.vxd-toc{display:flex;flex-direction:column;gap:2px;margin:6px 0;padding:6px 12px;border-left:2px solid #e2e0da;outline:none}.vxd-toc button{border:0;background:none;padding:1px 0;text-align:left;color:#2a62d1;font:inherit;font-size:14.5px;cursor:pointer}.vxd-toc button:hover{text-decoration:underline}.vxd-toc .l2{padding-left:16px}.vxd-toc .l3{padding-left:32px}.vxd-toc span{font-size:14px;color:#8a8f98}'
      + '.vxd-date{position:relative;display:inline-flex;align-items:center;gap:6px;margin:2px 0;padding:1px 9px;border:1px solid rgba(128,128,128,.3);border-radius:6px;font-size:.92em;outline:none}.vxd-date:focus{border-color:#2a62d1}.vxd-date input{position:absolute;inset:0;width:100%;opacity:0;cursor:pointer;border:0;padding:0}'
      + '.vxd-margin{width:270px;flex:none;position:relative}@media (max-width:1100px){.vxd-margin{width:230px}}@media (max-width:860px){.vxd-cols{flex-direction:column;align-items:stretch}.vxd-page{max-width:none}.vxd-margin{width:auto}.vxd-margin .vxd-card{position:static!important;margin-bottom:10px}}'
      + '.vxd-card{position:absolute;left:0;right:0;border:1px solid rgba(128,128,128,.25);border-radius:12px;background:var(--dsw-alias-bg-base,#fff);box-shadow:0 2px 10px rgba(0,0,0,.06);padding:10px 12px;font-size:13px;line-height:1.45;box-sizing:border-box;transition:top .15s}.vxd-card.on{border-color:#e0a43a;box-shadow:0 4px 18px rgba(224,164,58,.22)}'
      + '.vxd-card .q{font-size:11.5px;color:#8a8f98;border-left:2px solid #e0c27a;padding-left:6px;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxd-msg{margin:6px 0}.vxd-msg .who{display:flex;align-items:center;gap:6px;font-weight:600;font-size:12.5px}.vxd-msg .who i{width:18px;height:18px;border-radius:50%;display:grid;place-items:center;font:600 10px/1 sans-serif;color:#fff;background:#4b7bd8;font-style:normal}.vxd-msg .who i.agent{background:#d97757}.vxd-msg .who span{font-weight:400;color:#8a8f98;font-size:11.5px}.vxd-msg p{margin:2px 0 0 24px;white-space:pre-wrap;word-break:break-word}'
      + '.vxd-card textarea{width:100%;box-sizing:border-box;min-height:34px;resize:vertical;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;font:inherit;padding:6px 8px;margin-top:6px}.vxd-card .row{display:flex;gap:6px;justify-content:flex-end;margin-top:6px;align-items:center}.vxd-card .row span{flex:1;font-size:11.5px;color:#8a8f98}.vxd-card .vxa-btn{height:26px;font-size:12px}'
      + '.vxd-working{display:flex;align-items:center;gap:6px;font-size:12px;color:#8a8f98;margin-top:6px}.vxd-working i{width:6px;height:6px;border-radius:50%;background:#d97757;animation:vxdp 1s infinite alternate}@keyframes vxdp{from{opacity:.3}to{opacity:1}}'
      + '::highlight(vxd-comment){background-color:rgba(255,196,0,.32)}::highlight(vxd-comment-on){background-color:rgba(255,170,0,.6)}'
      + '.vxd-mode{position:relative}.vxd-status{font-size:12px;color:#8a8f98;white-space:nowrap}'
      + '.vxd-hist{position:absolute;right:12px;top:48px;z-index:6;width:320px;max-height:60vh;overflow:auto;padding:8px;border-radius:14px;border:1px solid rgba(128,128,128,.3);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 36px rgba(0,0,0,.18)}.vxd-hist button{display:flex;flex-direction:column;align-items:flex-start;width:100%;padding:8px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.vxd-hist button:hover,.vxd-hist button[aria-current="true"]{background:rgba(128,128,128,.12)}.vxd-hist b{font-size:13px}.vxd-hist span{font-size:12px;color:#8a8f98}'
      + '@media (prefers-color-scheme:dark){.vxd-code{background:#2a2a2a;color:#e6e6e6}.vxd-table td{border-color:#3a3a3a}.vxd-table tr.vxd-th td{background:#2a2a2a}.vxd-hr,.vxd-chart,.vxd-toc{border-color:#3a3a3a}.vxd-toc button{color:#8ab4ff}}';

    const DOC_TYPES = [['p', 'Body'], ['title', 'Title'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['small', 'Small'], ['ul', 'Bulleted list'], ['ol', 'Numbered list'], ['todo', 'Checklist'], ['toggle', 'Toggle list'], ['quote', 'Quote'], ['code', 'Code block']];
    const TEXTY = new Set(['p', 'title', 'h1', 'h2', 'h3', 'small', 'ul', 'ol', 'todo', 'toggle', 'quote']);
    // The bottom bar's Tt menu, and everything "/" (the slash menu) can insert: [kind, label, mark].
    const TT_TYPES = [['title', 'Title'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['p', 'Body'], ['small', 'Small']];
    const DOC_INSERTS = [['p', 'Body', 'T'], ['title', 'Title', 'T'], ['h1', 'Heading 1', 'H1'], ['h2', 'Heading 2', 'H2'], ['h3', 'Heading 3', 'H3'], ['small', 'Small', 't'],
      ['ul', 'Bulleted list', '\u2022'], ['ol', 'Numbered list', '1.'], ['todo', 'Checklist', '\u2610'], ['toggle', 'Toggle list', '\u25b8'], ['quote', 'Quote', '\u201c'], ['code', 'Code block', '{}'],
      ['table', 'Table', '\u25a6'], ['image', 'Image', '\u25a3'], ['hr', 'Divider', '\u2015'], ['toc', 'Table of contents', '\u2630'], ['date', 'Date', '\u25f7']];
    const ALIGN_TYPES = ['p', 'title', 'h1', 'h2', 'h3', 'small', 'quote'];
    const MORE_INSERTS = ['ul', 'ol', 'toggle', 'quote', 'code', 'hr', 'toc', 'date'];
    const ATOMIC = new Set(['hr', 'image', 'chart', 'table', 'code', 'toc', 'date']);
    const isoToday = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const dayText = (iso) => { const d = new Date(String(iso) + 'T00:00:00'); return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}); };
    const docPlain = (html) => String(html || '').replace(/<br>/g, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    // Words and characters of a doc, as the "..." menu's first line shows them.
    function docCounts(doc, title) {
      const parts = [title || ''];
      for (const b of doc?.blocks || []) {
        if (b.t === 'code') parts.push(b.text || '');
        else if (b.t === 'table') for (const r of b.rows || []) parts.push(...r.map(docPlain));
        else if (b.t === 'image') parts.push(docPlain(b.caption));
        else if (b.html != null) parts.push(docPlain(b.html), docPlain(b.body));
      }
      const text = parts.filter(Boolean).join('\n');
      return {words: (text.match(/\S+/g) || []).length, chars: text.replace(/\n/g, '').length};
    }
    // The bar's icons, drawn here (no icon font).
    function DocIcon({n, size = 17}) {
      const p = {width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'};
      if (n === 'table') return h('svg', p, h('rect', {x: 3.5, y: 4.5, width: 17, height: 15, rx: 2}), h('path', {d: 'M3.5 9.5h17M3.5 14.5h17M9.2 4.5v15M14.8 4.5v15'}));
      if (n === 'image') return h('svg', p, h('rect', {x: 3.5, y: 4.5, width: 17, height: 15, rx: 2}), h('circle', {cx: 9, cy: 10, r: 1.6}), h('path', {d: 'M20.5 16l-5-5-8.5 8.5'}));
      if (n === 'check') return h('svg', p, h('rect', {x: 4, y: 4, width: 16, height: 16, rx: 3}), h('path', {d: 'M8.5 12.2l2.4 2.4 4.8-5'}));
      if (n === 'toggle') return h('svg', p, h('path', {d: 'M5 7.5l3 2.5-3 2.5z', fill: 'currentColor'}), h('path', {d: 'M11 10h9M8 16h12'}));
      if (n === 'more') return h('svg', p, h('circle', {cx: 6, cy: 12, r: 1.2, fill: 'currentColor'}), h('circle', {cx: 12, cy: 12, r: 1.2, fill: 'currentColor'}), h('circle', {cx: 18, cy: 12, r: 1.2, fill: 'currentColor'}));
      if (n === 'comment') return h('svg', p, h('path', {d: 'M20 12.5a7.5 7.5 0 0 1-11 6.6L4 20l1.1-4.3A7.5 7.5 0 1 1 20 12.5z'}));
      if (n === 'link') return h('svg', p, h('path', {d: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'}));
      if (n === 'calendar') return h('svg', {...p, width: 14, height: 14}, h('rect', {x: 4, y: 5, width: 16, height: 15, rx: 2}), h('path', {d: 'M4 10h16M9 3v4M15 3v4'}));
      if (n === 'caret') return h('svg', {...p, width: 12, height: 12}, h('path', {d: 'M9 6l6 6-6 6'}));
      return null;
    }
    const SWATCHES = ['', '#1f1f1f', '#8a8f98', '#c0392b', '#d35400', '#b7950b', '#1e8449', '#2a62d1', '#7d3c98', '#c2417a', 'bg:#fff3a3', 'bg:#d6eaff'];
    const bid = () => 'b' + Math.random().toString(16).slice(2, 12).padEnd(10, '0');
    const escText = (s) => String(s).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
    const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}); } catch { return ''; } };
    const initial = (name) => (String(name || '?').trim()[0] || '?').toUpperCase();
    let myNamePromise = null;
    const myName = () => myNamePromise ??= fetch('/__harness/api/me', {credentials: 'same-origin', cache: 'no-store'}).then((r) => r.ok ? r.json() : {}).then((d) => d.name || d.login || 'You', () => 'You');
    // The chat beside a doc: the main view opens it (set by apply()).
    let openChat = null;

    function ensureDocStyle() {
      ensureStyle();
      if (document.getElementById('vxd-style')) return;
      const style = document.createElement('style'); style.id = 'vxd-style'; style.textContent = DOC_CSS; document.head.appendChild(style);
    }

    // Caret helpers for one contentEditable block.
    function caretOffsets(el) {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return null;
      const range = sel.getRangeAt(0);
      const pre = document.createRange(); pre.selectNodeContents(el); pre.setEnd(range.startContainer, range.startOffset);
      const start = pre.toString().length;
      return {start, end: start + range.toString().length, collapsed: range.collapsed, total: el.textContent.length};
    }
    function htmlOfRange(range) { const div = document.createElement('div'); div.appendChild(range.cloneContents()); return div.innerHTML; }
    function splitAtCaret(el) {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return [el.innerHTML, ''];
      const r = sel.getRangeAt(0);
      const before = document.createRange(); before.selectNodeContents(el); before.setEnd(r.startContainer, r.startOffset);
      const after = document.createRange(); after.selectNodeContents(el); after.setStart(r.endContainer, r.endOffset);
      return [htmlOfRange(before), htmlOfRange(after)];
    }
    function placeCaret(el, where) {
      if (!el) return;
      el.focus();
      const sel = window.getSelection();
      const range = document.createRange();
      if (typeof where === 'number') {
        // A character offset: walk the text nodes.
        let left = where; let node = null;
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while ((node = walk.nextNode())) { if (left <= node.length) { range.setStart(node, left); break; } left -= node.length; }
        if (!node) { range.selectNodeContents(el); range.collapse(false); }
      } else { range.selectNodeContents(el); range.collapse(where === 'start'); }
      range.collapse(true);
      sel.removeAllRanges(); sel.addRange(range);
    }
    // The browser's own HTML, down to what the doc keeps (the server cleans it again).
    function tidy(html) {
      return String(html || '').replace(/<(\/?)strong\b[^>]*>/g, '<$1b>').replace(/<(\/?)em\b[^>]*>/g, '<$1i>').replace(/<(\/?)(?:strike|del)\b[^>]*>/g, '<$1s>')
        .replace(/<font color="([^"]+)">/g, '<span style="color:$1">').replace(/<\/font>/g, '</span>').replace(/&nbsp;/g, ' ').replace(/<br>$/, '');
    }

    // A block's text, kept by the browser while it has focus: React sets it only from outside.
    function Editable({html, tag = 'div', className, editable, onInput, onKeyDown, onFocus, onPaste, placeholder, elRef, testid, plain = false}) {
      const ref = useRef(null);
      React.useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        if (plain) { if (el.textContent !== html && document.activeElement !== el) el.textContent = html; }
        else if (el.innerHTML !== html && document.activeElement !== el) el.innerHTML = html;
      });
      return h(tag, {ref: (el) => { ref.current = el; if (elRef) elRef(el); }, className: 'vxd-t' + (className ? ' ' + className : ''), contentEditable: editable ? (plain ? 'plaintext-only' : 'true') : 'false', suppressContentEditableWarning: true, spellCheck: true,
        'data-ph': placeholder || '', 'data-testid': testid, onInput: (e) => onInput?.(plain ? e.currentTarget.textContent : tidy(e.currentTarget.innerHTML)), onKeyDown, onFocus, onPaste});
    }

    function DocEditor({id, onClose, embedded = false}) {
      ensureDocStyle();
      const [state, setState] = useState(null); // {artifact, doc, comments, charts, stamp, sessionId}
      const [error, setError] = useState('');
      const [editing, setEditing] = useState(true);
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [toolbar, setToolbar] = useState(null); // {x, y, blockId, quote}
      const [pop, setPop] = useState(null); // {kind, x, y}
      const [draft, setDraft] = useState(null); // {blockId, quote}
      const [active, setActive] = useState(null); // comment id
      const [showResolved, setShowResolved] = useState(false);
      const [asking, setAsking] = useState(null); // {blockId, quote}: the Ask bar is open
      const [menu, setMenu] = useState(null); // the bottom bar's menus: {kind: tt|more|image, left}
      const [waiting, setWaiting] = useState(null); // {at, commentId?}
      const [sharing, setSharing] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, doc}
      const docRef = useRef(null);
      const pending = useRef(new Map()); // block id -> op (set/insert/delete/move), in order
      const inflight = useRef(false);
      const timer = useRef(null);
      const blockEls = useRef(new Map());
      const scrollRef = useRef(null);
      const pageRef = useRef(null);
      const focusNext = useRef(null);
      const lastBlock = useRef(null);
      const stampRef = useRef(null);
      const titleNext = useRef('');
      const stageRef = useRef(null);
      const imgBtnRef = useRef(null);
      const closed = useRef(new Set()); // toggle lists folded in this editor
      const tipsRef = useRef(false); // the tips show (an empty doc): the first keystroke hides them
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);
      const working = useWorking(id);
      const wasRunning = useRef(false);
      // The agent's run ends the "editing" note of an Ask.
      useEffect(() => {
        if (working.running) wasRunning.current = true;
        else if (wasRunning.current) { wasRunning.current = false; setWaiting((w) => (w && !w.commentId ? null : w)); }
      }, [working.running]);

      const adopt = (data) => {
        stampRef.current = data.stamp;
        docRef.current = structuredClone(data.doc);
        setState((s) => ({...(s || {}), ...data}));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current.clear();
        get('/doc?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      // Read again every 2.5 s: the agent's edits and replies show while the person works.
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || inflight.current || pending.current.size || !stampRef.current) return;
          try {
            const d = await get('/doc?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (!live || d.same || inflight.current || pending.current.size) return;
            adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);

      // ------------------------------------------------------------ saving, block by block
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.size) return;
        const ops = [...pending.current.values()];
        pending.current.clear();
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/doc/ops', {id, ops});
          stampRef.current = d.stamp;
          // Keep the blocks still being typed in; take the rest from the server.
          if (!pending.current.size) { docRef.current = structuredClone(d.doc); setState((s) => ({...s, artifact: d.artifact, doc: d.doc, charts: d.charts, stamp: d.stamp})); }
          else setState((s) => ({...s, artifact: d.artifact, stamp: d.stamp}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); for (const op of ops) if (!pending.current.has(keyOf(op))) pending.current.set(keyOf(op), op); }
        inflight.current = false;
        if (pending.current.size) schedule();
      };
      const keyOf = (op) => op.op === 'set' ? 's:' + op.block.id : op.op + ':' + (op.block?.id || op.id) + ':' + Math.random();
      const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 600); };
      const queue = (op) => { pending.current.set(keyOf(op), op); setSaving('Editing\u2026'); schedule(); };
      useEffect(() => () => { if (pending.current.size) { const ops = [...pending.current.values()]; pending.current.clear(); post('/doc/ops', {id, ops}).catch(() => {}); } }, [id]);
      useEffect(() => {
        const away = () => { if (pending.current.size) void flush(); };
        window.addEventListener('beforeunload', away); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('beforeunload', away); document.removeEventListener('visibilitychange', away); };
      }, [id]);

      const blocks = () => docRef.current?.blocks ?? [];
      const at = (bidv) => blocks().findIndex((b) => b.id === bidv);
      const commit = () => setState((s) => ({...s, doc: structuredClone(docRef.current)}));
      const setBlock = (b, structural = false) => {
        const i = at(b.id); if (i < 0) return;
        blocks()[i] = b; queue({op: 'set', block: b});
        if (structural) commit();
      };
      const insertAfter = (afterId, b) => {
        const i = afterId ? at(afterId) : -1;
        blocks().splice(i + 1, 0, b);
        queue({op: 'insert', after: afterId || null, block: b});
        commit();
      };
      const removeBlock = (bidv) => {
        const i = at(bidv); if (i < 0) return;
        blocks().splice(i, 1);
        queue({op: 'delete', id: bidv});
        if (!blocks().length) { const b = {id: bid(), t: 'p', html: ''}; blocks().push(b); queue({op: 'insert', after: null, block: b}); }
        commit();
      };
      const moveBlock = (bidv, delta) => {
        const i = at(bidv); const j = i + delta;
        if (i < 0 || j < 0 || j >= blocks().length) return;
        const [b] = blocks().splice(i, 1); blocks().splice(j, 0, b);
        queue({op: 'move', id: bidv, after: j > 0 ? blocks()[j - 1].id : null});
        commit();
      };
      const focusBlock = (bidv, where) => { focusNext.current = {id: bidv, where}; rerender(); };
      React.useLayoutEffect(() => {
        const f = focusNext.current;
        if (!f) return;
        focusNext.current = null;
        const el = blockEls.current.get(f.id);
        if (el) placeCaret(el, f.where);
      });

      // ------------------------------------------------------------------- keyboard
      const onKey = (b) => (e) => {
        const el = e.currentTarget;
        if (pop?.kind === 'slash' && pop.blockId === b.id) {
          const items = slashItems(pop.q);
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) { e.preventDefault(); setPop({...pop, i: (pop.i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length}); return; }
          if ((e.key === 'Enter' || e.key === 'Tab') && items.length) { e.preventDefault(); pickSlash(items[pop.i % items.length][0]); return; }
          if (e.key === 'Escape') { e.preventDefault(); setPop(null); return; }
        }
        if (b.t === 'code') {
          if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
          if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); const n = {id: bid(), t: 'p', html: ''}; insertAfter(b.id, n); focusBlock(n.id, 'start'); }
          return;
        }
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); document.execCommand({b: 'bold', i: 'italic', u: 'underline'}[e.key.toLowerCase()]); return; }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); linkSelection(); return; }
        const c = caretOffsets(el);
        if (b.t === 'toggle' && e.key === 'Enter' && !e.shiftKey) {
          // Enter in a toggle's summary opens it and goes to the text it hides.
          e.preventDefault(); closed.current.delete(b.id); focusNext.current = {id: b.id + ':body', where: 'start'}; rerender(); return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const list = ['ul', 'ol', 'todo'].includes(b.t);
          if (list && !el.textContent.trim()) { setBlock({...b, t: 'p', html: '', indent: undefined}, true); focusBlock(b.id, 'start'); return; }
          const [before, after] = splitAtCaret(el);
          const cur = {...b, html: tidy(before)};
          el.innerHTML = cur.html;
          setBlock(cur);
          const n = {id: bid(), t: list ? b.t : 'p', html: tidy(after), ...(list ? {indent: b.indent || 0} : {}), ...(b.t === 'todo' ? {checked: false} : {})};
          insertAfter(b.id, n); focusBlock(n.id, 'start');
          return;
        }
        if (e.key === 'Backspace' && c && c.collapsed && c.start === 0) {
          if (b.t !== 'p') { e.preventDefault(); if (['ul', 'ol', 'todo'].includes(b.t) && b.indent) setBlock({...b, indent: b.indent - 1}, true); else { const cur = blocks()[at(b.id)]; setBlock({id: b.id, t: 'p', html: tidy(el.innerHTML) + (cur?.t === 'toggle' && cur.body ? '<br>' + cur.body : '')}, true); } focusBlock(b.id, 'start'); return; }
          const i = at(b.id); const prev = blocks()[i - 1];
          if (prev && TEXTY.has(prev.t)) {
            e.preventDefault();
            const prevLen = (blockEls.current.get(prev.id)?.textContent ?? '').length;
            setBlock({...prev, html: (prev.html || '') + tidy(el.innerHTML)});
            removeBlock(b.id); focusBlock(prev.id, prevLen);
            return;
          }
          if (prev && !el.textContent && ATOMIC.has(prev.t)) { e.preventDefault(); removeBlock(prev.id); return; }
        }
        if (e.key === 'Tab' && ['ul', 'ol', 'todo'].includes(b.t)) { e.preventDefault(); setBlock({...b, html: tidy(el.innerHTML), indent: Math.max(0, Math.min(4, (b.indent || 0) + (e.shiftKey ? -1 : 1)))}, true); focusBlock(b.id, c?.start ?? 'end'); return; }
        if (e.key === 'ArrowUp' && c && c.start === 0) { const p = blocks()[at(b.id) - 1]; if (p && blockEls.current.get(p.id)) { e.preventDefault(); placeCaret(blockEls.current.get(p.id), 'end'); } }
        if (e.key === 'ArrowDown' && c && c.end === c.total) { const n = blocks()[at(b.id) + 1]; if (n && blockEls.current.get(n.id)) { e.preventDefault(); placeCaret(blockEls.current.get(n.id), 'start'); } }
      };
      // The text a toggle hides: Enter is a new line; Enter on an empty line leaves the toggle.
      const onBodyKey = (b) => (e) => {
        const el = e.currentTarget;
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); document.execCommand({b: 'bold', i: 'italic', u: 'underline'}[e.key.toLowerCase()]); return; }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          if (!el.textContent) { const n = {id: bid(), t: 'p', html: ''}; insertAfter(b.id, n); focusBlock(n.id, 'start'); return; }
          document.execCommand('insertLineBreak');
          return;
        }
        const c = caretOffsets(el);
        if ((e.key === 'Backspace' && !el.textContent) || (e.key === 'ArrowUp' && c && c.start === 0)) { e.preventDefault(); placeCaret(blockEls.current.get(b.id), 'end'); }
      };
      // "/" at the start of an empty line: the insert menu, filtered by what follows the slash.
      const slashItems = (q) => { const k = String(q || '').trim().toLowerCase(); return DOC_INSERTS.filter(([t, label]) => !k || label.toLowerCase().includes(k) || t.startsWith(k)); };
      const openSlash = (bidv) => {
        const el = blockEls.current.get(bidv); const scroll = scrollRef.current; if (!el || !scroll) return;
        const box = scroll.getBoundingClientRect(); const r = el.getBoundingClientRect();
        setMenu(null);
        setPop({kind: 'slash', blockId: bidv, q: '', i: 0, x: r.left - box.left, y: r.bottom - box.top + scroll.scrollTop + 4});
      };
      const pickSlash = (k) => {
        const bidv = pop?.blockId; setPop(null);
        if (!bidv) return;
        const el = blockEls.current.get(bidv); if (el) el.innerHTML = '';
        const cur = blocks()[at(bidv)]; if (cur) setBlock({...cur, html: ''});
        lastBlock.current = bidv;
        insertKind(k, bidv);
      };
      // Markdown shortcuts at the start of a paragraph: "# ", "- ", "1. ", "[] ", "> ", "```", "---".
      const onInput = (b) => (html) => {
        if (b.t === 'code') { setBlock({...b, text: html}); return; }
        const el = blockEls.current.get(b.id);
        const text = el?.textContent ?? '';
        if (b.t === 'p') {
          const m = /^(#{1,3}|[-*]|1[.)]|\[\]|\[ \]|>)\u00a0?\s/.exec(text.replace(/\u00a0/g, ' '));
          if (m) {
            const kind = m[1].startsWith('#') ? 'h' + m[1].length : /^[-*]$/.test(m[1]) ? 'ul' : /^1/.test(m[1]) ? 'ol' : m[1] === '>' ? 'quote' : 'todo';
            const rest = tidy(el.innerHTML).replace(/^(?:#{1,3}|[-*]|1[.)]|\[ ?\]|&gt;)(?:\s|&nbsp;)/, '');
            el.innerHTML = rest;
            setBlock({id: b.id, t: kind, html: rest, ...(kind === 'todo' ? {checked: false} : {}), ...(['ul', 'ol', 'todo'].includes(kind) ? {indent: 0} : {})}, true);
            focusBlock(b.id, 'start');
            return;
          }
          if (text === '```') { setBlock({id: b.id, t: 'code', text: '', lang: ''}, true); focusBlock(b.id, 'start'); return; }
          if (text === '---') { setBlock({id: b.id, t: 'hr'}, true); const n = {id: bid(), t: 'p', html: ''}; insertAfter(b.id, n); focusBlock(n.id, 'start'); return; }
        }
        const typed = text.replace(/\u00a0/g, ' ');
        if (b.t === 'p' && typed === '/') openSlash(b.id);
        else if (pop?.kind === 'slash' && pop.blockId === b.id) { if (typed.startsWith('/') && typed.length <= 30) setPop({...pop, q: typed.slice(1), i: 0}); else setPop(null); }
        setBlock({...blocks()[at(b.id)], html});
        // The tips go at the first keystroke; a table of contents follows its headings as they are typed.
        if (tipsRef.current || (/^h[123]$/.test(b.t) && blocks().some((x) => x.t === 'toc'))) rerender();
      };
      // Pasting text: lines become paragraphs; formatting from other apps is not brought in.
      const onPaste = (b) => (e) => {
        if (b.t === 'code') return;
        const text = e.clipboardData?.getData('text/plain');
        if (text == null) return;
        e.preventDefault();
        const parts = text.replace(/\r\n?/g, '\n').split(/\n{2,}|\n(?=\s*[-*] |\s*\d+[.)] )/);
        if (parts.length < 2) { document.execCommand('insertText', false, text); return; }
        document.execCommand('insertText', false, parts[0]);
        let after = b.id;
        for (const p of parts.slice(1)) { const n = {id: bid(), t: 'p', html: escText(p.trim()).replace(/\n/g, '<br>')}; insertAfter(after, n); after = n.id; }
        focusBlock(after, 'end');
      };
      const onFocusBlock = (b) => () => { lastBlock.current = b.id; };

      // ------------------------------------------------------------ selection toolbar
      useEffect(() => {
        const onSel = () => {
          const sel = window.getSelection();
          const scroll = scrollRef.current;
          if (!sel || sel.isCollapsed || !sel.rangeCount || !scroll || !editingRef.current) { setToolbar((t) => (t && !t.keep ? null : t)); return; }
          const range = sel.getRangeAt(0);
          let node = range.commonAncestorContainer; if (node.nodeType === 3) node = node.parentNode;
          const holder = node.closest?.('[data-block]');
          if (!holder || !scroll.contains(holder)) { setToolbar(null); return; }
          const rect = range.getBoundingClientRect(); const box = scroll.getBoundingClientRect();
          setToolbar({x: rect.left + rect.width / 2 - box.left, y: rect.top - box.top + scroll.scrollTop - 44, blockId: holder.getAttribute('data-block'), quote: sel.toString().slice(0, 600)});
        };
        document.addEventListener('selectionchange', onSel);
        return () => document.removeEventListener('selectionchange', onSel);
      }, []);
      const editingRef = useRef(editing); editingRef.current = editing;
      const afterFormat = () => { const bidv = toolbar?.blockId || lastBlock.current; const el = bidv && blockEls.current.get(bidv); if (el) { const b = blocks()[at(bidv)]; if (b) setBlock({...b, html: tidy(el.innerHTML)}); } };
      const fmt = (cmd, value) => { document.execCommand('styleWithCSS', false, cmd === 'foreColor' || cmd === 'hiliteColor'); document.execCommand(cmd, false, value); afterFormat(); };
      const inlineCode = () => {
        const sel = window.getSelection(); if (!sel?.rangeCount || sel.isCollapsed) return;
        const text = sel.toString();
        document.execCommand('insertHTML', false, '<code>' + escText(text) + '</code>\u200b');
        afterFormat();
      };
      const linkSelection = () => {
        const url = window.prompt('Link address', 'https://');
        if (!url || !/^(?:https?:|mailto:)/i.test(url.trim())) return;
        document.execCommand('createLink', false, url.trim()); afterFormat();
      };
      const turnInto = (bidv, t) => {
        const b = blocks()[at(bidv)]; if (!b) return;
        const el = blockEls.current.get(bidv);
        const own = TEXTY.has(b.t) ? tidy(el?.innerHTML ?? b.html ?? '') : escText(b.text ?? '');
        // A toggle turned into anything else keeps the text it hid, on the lines below.
        const html = b.t === 'toggle' && t !== 'toggle' && b.body ? (own ? own + '<br>' : '') + b.body : own;
        const n = t === 'code' ? {id: b.id, t, text: el?.textContent ?? '', lang: ''} : {id: b.id, t, html, ...(['ul', 'ol', 'todo'].includes(t) ? {indent: b.indent || 0} : {}), ...(t === 'todo' ? {checked: false} : {}), ...(t === 'toggle' ? {body: b.t === 'toggle' ? b.body || '' : ''} : {}), ...(b.align && ALIGN_TYPES.includes(t) ? {align: b.align} : {})};
        setBlock(n, true); focusBlock(b.id, 'end'); setPop(null); setMenu(null);
      };
      const align = (bidv) => { const b = blocks()[at(bidv)]; if (!b || !ALIGN_TYPES.includes(b.t)) return; const next = !b.align ? 'center' : b.align === 'center' ? 'right' : undefined; const n = {...b, html: tidy(blockEls.current.get(bidv)?.innerHTML ?? b.html)}; if (next) n.align = next; else delete n.align; setBlock(n, true); };

      // ----------------------------------------------------------------------- inserts
      const anchor = () => lastBlock.current && at(lastBlock.current) >= 0 ? lastBlock.current : blocks().at(-1)?.id;
      const blankAt = (bidv) => { const b = blocks()[at(bidv)]; return Boolean(b && b.t === 'p' && !(blockEls.current.get(bidv)?.textContent ?? docPlain(b.html)).trim()); };
      // A block goes after the one the person is in; an empty paragraph gives way to it, as in Claude Docs.
      const place = (input, where = anchor()) => {
        let b = input;
        if (where && blankAt(where)) { b = {...input, id: where}; setBlock(b, true); } else insertAfter(where, b);
        if (TEXTY.has(b.t) || b.t === 'code') focusBlock(b.id, 'start');
        else if (at(b.id) === blocks().length - 1) { const n = {id: bid(), t: 'p', html: ''}; insertAfter(b.id, n); focusBlock(n.id, 'start'); }
        setPop(null); setMenu(null);
        return b;
      };
      const addBlock = (b) => place(b);
      const newBlockOf = (k) => k === 'code' ? {id: bid(), t: 'code', text: '', lang: ''}
        : k === 'table' ? {id: bid(), t: 'table', header: true, rows: [['', '', ''], ['', '', ''], ['', '', '']]}
          : k === 'hr' || k === 'toc' ? {id: bid(), t: k}
            : k === 'date' ? {id: bid(), t: 'date', value: isoToday()}
              : {id: bid(), t: k, html: '', ...(k === 'todo' ? {checked: false} : {}), ...(['ul', 'ol', 'todo'].includes(k) ? {indent: 0} : {}), ...(k === 'toggle' ? {body: ''} : {})};
      const insertKind = (k, where) => { if (k === 'image') { openImageMenu(); return; } place(newBlockOf(k), where); };
      // Tt: the block the person is in takes the style; with none, a new block of that style.
      const applyStyle = (t) => { const b = lastBlock.current && blocks()[at(lastBlock.current)]; if (b && TEXTY.has(b.t)) turnInto(b.id, t); else insertKind(t); setMenu(null); };
      const stageLeft = (el) => { const stage = stageRef.current?.getBoundingClientRect(); const r = el?.getBoundingClientRect(); return stage && r ? Math.max(8, Math.min(r.left - stage.left, stage.width - 240)) : 16; };
      const openImageMenu = () => { setPop(null); setMenu({kind: 'image', left: stageLeft(imgBtnRef.current)}); };
      const imageLink = () => {
        setMenu(null);
        const url = window.prompt('Image address', 'https://');
        if (url && /^https?:\/\/\S+$/i.test(url.trim())) place({id: bid(), t: 'image', src: url.trim(), alt: '', caption: ''});
      };
      const toggleWide = () => {
        const next = !docRef.current.wide;
        if (next) docRef.current.wide = true; else delete docRef.current.wide;
        queue({op: 'wide', wide: next}); commit();
      };
      const fileRef = useRef(null);
      const addImage = async (file) => {
        if (!file) return;
        if (!/^image\/(?:png|jpeg|gif|webp)$/.test(file.type)) { setError('Pick a PNG, JPEG, GIF or WebP image.'); return; }
        try {
          let src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });
          // Big photos are scaled down to 1600 px so the doc stays light.
          const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
          if (img.width > 1600 || src.length > 1_500_000) {
            const scale = Math.min(1, 1600 / img.width); const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c.toDataURL('image/jpeg', 0.85);
          }
          addBlock({id: bid(), t: 'image', src, alt: file.name.replace(/\.[^.]+$/, ''), caption: ''});
        } catch (e) { setError('Could not read the image: ' + (e?.message || 'unknown error')); }
      };

      // ---------------------------------------------------------------------- comments
      const reload = async () => { try { const d = await get('/doc?id=' + encodeURIComponent(id)); if (!pending.current.size) adopt(d); else setState((s) => ({...s, comments: d.comments})); } catch { /* next poll */ } };
      const commentAct = async (input) => {
        try {
          const d = await post('/doc/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments, stamp: d.stamp}));
          stampRef.current = null; // the next poll takes the doc and the replies as they are
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return true;
        } catch (e) { setError(e.message); return false; }
      };
      const startComment = () => { if (!toolbar) return; setDraft({blockId: toolbar.blockId, quote: toolbar.quote}); setToolbar(null); window.getSelection()?.removeAllRanges(); };
      // The agent's answer ends the "working" note.
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, waiting]);
      // The Ask bar: the request goes to the doc's chat with the block (and the text) it is about.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/doc/ask', {id, text, ...(asking?.blockId ? {blockId: asking.blockId} : {}), ...(asking?.quote ? {quote: asking.quote} : {})});
        setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId}));
        stampRef.current = null;
      };
      const openAsk = (ctx) => { setAsking(ctx); setMenu(null); setPop(null); setToolbar(null); };
      // Comment: on the selected text, or on the page.
      const commentHere = () => { if (toolbar) startComment(); else setDraft({blockId: '', quote: ''}); setMenu(null); };
      // A click outside closes the menus.
      useEffect(() => {
        if (!menu && !pop) return undefined;
        const down = (e) => { if (!e.target.closest?.('.vxd-pop, .vxd-bar, .vxd-handle, .vxd-sel')) { setMenu(null); setPop(null); } };
        document.addEventListener('mousedown', down);
        return () => document.removeEventListener('mousedown', down);
      }, [Boolean(menu), Boolean(pop)]);
      useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);

      // Comment highlights (CSS Custom Highlight API): the quoted text in its block.
      const [positions, setPositions] = useState({});
      React.useLayoutEffect(() => {
        if (!state?.comments) return;
        const open = state.comments.filter((c) => showResolved || !c.resolved);
        try {
          if (window.CSS?.highlights && window.Highlight) {
            const all = [], on = [];
            for (const c of open) {
              const el = blockEls.current.get(c.blockId); if (!el || !c.quote) continue;
              const r = findText(el, c.quote); if (r) (c.id === active ? on : all).push(r);
            }
            CSS.highlights.set('vxd-comment', new Highlight(...all)); CSS.highlights.set('vxd-comment-on', new Highlight(...on));
          }
        } catch { /* no highlights in this browser */ }
        // Cards sit level with their block, pushed down so they never overlap.
        const page = pageRef.current; if (!page) return;
        const order = new Map(blocks().map((b, i) => [b.id, i]));
        const sorted = [...open].sort((a, b) => (order.get(a.blockId) ?? 1e9) - (order.get(b.blockId) ?? 1e9));
        const next = {}; let floor = 0;
        for (const c of sorted) {
          const el = blockEls.current.get(c.blockId)?.closest('[data-block]');
          const want = el ? el.getBoundingClientRect().top - page.getBoundingClientRect().top : floor;
          const top = Math.max(want, floor); next[c.id] = top;
          floor = top + (document.getElementById('vxd-c-' + c.id)?.offsetHeight ?? 120) + 10;
        }
        if (draft) { const el = blockEls.current.get(draft.blockId)?.closest('[data-block]'); next.__draft = Math.max(el ? el.getBoundingClientRect().top - page.getBoundingClientRect().top : 0, 0); }
        if (JSON.stringify(next) !== JSON.stringify(positions)) setPositions(next);
      });
      useEffect(() => () => { try { CSS.highlights?.delete('vxd-comment'); CSS.highlights?.delete('vxd-comment-on'); } catch { /* none */ } }, []);
      function findText(el, quote) {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const nodes = []; let text = ''; let n;
        while ((n = walk.nextNode())) { nodes.push([n, text.length]); text += n.data; }
        const i = text.indexOf(quote); if (i < 0) return null;
        const pos = (k) => { for (let j = nodes.length - 1; j >= 0; j--) if (nodes[j][1] <= k) return [nodes[j][0], Math.min(k - nodes[j][1], nodes[j][0].length)]; return null; };
        const s = pos(i), e = pos(i + quote.length); if (!s || !e) return null;
        const r = new Range(); r.setStart(s[0], s[1]); r.setEnd(e[0], e[1]); return r;
      }

      // -------------------------------------------------------------- versions, restore
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const r = await fetch(API + '/raw?id=' + encodeURIComponent(id) + '&version=' + number, {credentials: 'same-origin', cache: 'no-store'}); setPreview({number, doc: JSON.parse(await r.text())}); setHistory(false); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/doc/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; await reload(); } catch (e) { setError(e.message); }
      };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Doc'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.doc) return h(ArtifactShell, {onClose, embedded, title: 'Doc'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const shownDoc = preview ? preview.doc : docRef.current;
      const canEdit = editing && !preview;
      const openComments = (state.comments || []).filter((c) => showResolved || !c.resolved);
      const author = a.versions[0]?.author === 'agent' ? me : me;
      // A new doc: "Title", "Start typing" and the tips, until the person types or the agent writes.
      const untitled = !a.title || a.title === 'Untitled document';
      const blank = !preview && untitled && !titleNext.current.trim() && shownDoc.blocks.every((b) => b.t === 'p' && !docPlain(b.html).trim());
      tipsRef.current = blank;
      const wide = Boolean(shownDoc.wide);
      const atomKey = (b) => (e) => { if (canEdit && e.target === e.currentTarget && (e.key === 'Backspace' || e.key === 'Delete')) { e.preventDefault(); removeBlock(b.id); } };

      const renderBlock = (b, i, all) => {
        const ref = (el) => { if (el) blockEls.current.set(b.id, el); else blockEls.current.delete(b.id); };
        const common = {editable: canEdit, onKeyDown: onKey(b), onInput: onInput(b), onFocus: onFocusBlock(b), onPaste: onPaste(b), elRef: ref};
        let body;
        if (b.t === 'hr') body = h('hr', {className: 'vxd-hr', tabIndex: canEdit ? 0 : -1, onKeyDown: (e) => { if (canEdit && (e.key === 'Backspace' || e.key === 'Delete')) removeBlock(b.id); }});
        else if (b.t === 'code') body = h(Editable, {...common, html: b.text || '', plain: true, className: 'vxd-code', tag: 'pre', placeholder: 'Code'});
        else if (b.t === 'table') {
          const setCell = (r, c) => (html) => { const cur = blocks()[at(b.id)]; const rows = cur.rows.map((row) => row.slice()); rows[r][c] = html; setBlock({...cur, rows}); };
          const shape = (fn) => { const cur = blocks()[at(b.id)]; setBlock({...cur, rows: fn(cur.rows.map((row) => row.slice()))}, true); };
          body = h('div', null,
            h('table', {className: 'vxd-table'}, h('tbody', null, b.rows.map((row, r) => h('tr', {key: r, className: r === 0 && b.header ? 'vxd-th' : ''}, row.map((cell, c) => h('td', {key: c},
              h(Editable, {html: cell, editable: canEdit, onInput: setCell(r, c), onFocus: onFocusBlock(b), elRef: r === 0 && c === 0 ? ref : undefined}))))))),
            canEdit ? h('div', {className: 'vxd-tools'},
              h('button', {type: 'button', onClick: () => shape((rows) => [...rows, rows[0].map(() => '')])}, '+ Row'),
              h('button', {type: 'button', onClick: () => shape((rows) => rows.map((row) => [...row, '']))}, '+ Column'),
              b.rows.length > 1 ? h('button', {type: 'button', onClick: () => shape((rows) => rows.slice(0, -1))}, '\u2212 Row') : null,
              b.rows[0].length > 1 ? h('button', {type: 'button', onClick: () => shape((rows) => rows.map((row) => row.slice(0, -1)))}, '\u2212 Column') : null,
              h('button', {type: 'button', onClick: () => setBlock({...blocks()[at(b.id)], header: !b.header}, true)}, b.header ? 'No header' : 'Header row')) : null);
        } else if (b.t === 'image') {
          body = h('figure', {className: 'vxd-fig'}, b.src ? h('img', {src: b.src, alt: b.alt || '', style: b.width ? {width: b.width + '%'} : null}) : h('div', {className: 'vxa-note'}, 'Image not available'),
            h(Editable, {html: b.caption || '', editable: canEdit, placeholder: 'Add a caption', onInput: (html) => setBlock({...blocks()[at(b.id)], caption: html}), onFocus: onFocusBlock(b), elRef: ref}));
        } else if (b.t === 'chart') {
          body = h('div', {className: 'vxd-chart', tabIndex: canEdit ? 0 : -1, onKeyDown: (e) => { if (canEdit && (e.key === 'Backspace' || e.key === 'Delete')) removeBlock(b.id); }},
            h('div', {dangerouslySetInnerHTML: {__html: state.charts?.[b.id] || ''}}),
            canEdit ? h('p', null, 'To change this chart, select text near it and Ask, or comment with @Vertex.') : null);
        } else if (b.t === 'toggle') {
          const open = !closed.current.has(b.id);
          const bodyRef = (el) => { if (el) blockEls.current.set(b.id + ':body', el); else blockEls.current.delete(b.id + ':body'); };
          body = h('div', {className: 'vxd-tog', 'data-testid': 'doc-toggle'},
            h('button', {type: 'button', className: open ? 'open' : '', 'aria-expanded': open, 'aria-label': open ? 'Fold' : 'Unfold', onMouseDown: (e) => e.preventDefault(), onClick: () => { if (open) closed.current.add(b.id); else closed.current.delete(b.id); rerender(); }}, h(DocIcon, {n: 'caret'})),
            h('div', null,
              h(Editable, {...common, html: b.html || '', placeholder: 'Toggle'}),
              open ? h(Editable, {html: b.body || '', editable: canEdit, className: 'vxd-togbody', placeholder: 'Text inside the toggle', onInput: (html) => setBlock({...blocks()[at(b.id)], body: html}), onKeyDown: onBodyKey(b), onFocus: onFocusBlock(b), elRef: bodyRef}) : null));
        } else if (b.t === 'toc') {
          const heads = all.filter((x) => /^h[123]$/.test(x.t) && docPlain(x.html).trim());
          body = h('nav', {className: 'vxd-toc', 'aria-label': 'Table of contents', tabIndex: canEdit ? 0 : -1, onKeyDown: atomKey(b), 'data-testid': 'doc-toc'},
            heads.length ? heads.map((x) => h('button', {key: x.id, type: 'button', className: 'l' + x.t[1], onClick: () => blockEls.current.get(x.id)?.scrollIntoView({behavior: 'smooth', block: 'center'})}, docPlain(x.html).replace(/\n/g, ' ')))
              : h('span', null, 'Add headings to fill the table of contents.'));
        } else if (b.t === 'date') {
          body = h('div', null, h('span', {className: 'vxd-date', tabIndex: canEdit ? 0 : -1, onKeyDown: atomKey(b), title: canEdit ? 'Change the date' : undefined, 'data-testid': 'doc-date'},
            h(DocIcon, {n: 'calendar'}), dayText(b.value),
            canEdit ? h('input', {type: 'date', value: b.value || '', 'aria-label': 'Date', onClick: (e) => { try { e.currentTarget.showPicker?.(); } catch { /* the field still takes typing */ } },
              onChange: (e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setBlock({...blocks()[at(b.id)], value: e.target.value}, true); }}) : null));
        } else if (b.t === 'ul' || b.t === 'ol' || b.t === 'todo') {
          let n = 1; for (let k = i - 1; k >= 0 && all[k].t === 'ol' && (all[k].indent || 0) >= (b.indent || 0); k--) if ((all[k].indent || 0) === (b.indent || 0)) n++;
          body = h('div', {className: 'vxd-li' + (b.t === 'todo' && b.checked ? ' vxd-done' : ''), style: {marginLeft: (b.indent || 0) * 24}},
            b.t === 'todo' ? h('input', {type: 'checkbox', checked: Boolean(b.checked), disabled: !canEdit, 'aria-label': 'Done', onChange: (e) => setBlock({...blocks()[at(b.id)], html: tidy(blockEls.current.get(b.id)?.innerHTML ?? b.html), checked: e.target.checked}, true)})
              : h('span', {className: 'vxd-mark'}, b.t === 'ol' ? n + '.' : ['\u2022', '\u25e6', '\u25aa'][(b.indent || 0) % 3]),
            h(Editable, {...common, html: b.html || '', placeholder: b.t === 'todo' ? 'To do' : 'List'}));
        } else {
          const cls = b.t === 'quote' ? 'vxd-quote' : b.t === 'title' ? 'vxd-titleb' : b.t === 'small' ? 'vxd-small' : /^h/.test(b.t) ? 'vxd-' + b.t : '';
          const ph = i === 0 && all.length === 1 && b.t === 'p' ? 'Start typing' : b.t === 'title' ? 'Title' : /^h/.test(b.t) ? 'Heading' : b.t === 'small' ? 'Small text' : b.t === 'quote' ? 'Quote' : "Type '/' for blocks";
          body = h('div', {style: b.align ? {textAlign: b.align} : null}, h(Editable, {...common, html: b.html || '', className: cls, tag: /^h/.test(b.t) ? b.t : 'div', placeholder: ph, testid: 'doc-block'}));
        }
        return h('div', {key: b.id, className: 'vxd-b', 'data-block': b.id},
          canEdit ? h('button', {type: 'button', className: 'vxd-handle', 'aria-label': 'Block menu', title: 'Turn into, move, delete', onMouseDown: (e) => e.preventDefault(), onClick: (e) => { const box = scrollRef.current.getBoundingClientRect(); const r = e.currentTarget.getBoundingClientRect(); setPop({kind: 'block', blockId: b.id, x: r.left - box.left, y: r.bottom - box.top + scrollRef.current.scrollTop + 4}); }}, '\u22ee\u22ee') : null,
          body);
      };

      const sel = toolbar && canEdit ? h('div', {className: 'vxd-sel', role: 'toolbar', 'aria-label': 'Format', style: {left: toolbar.x, top: Math.max(4, toolbar.y)}, onMouseDown: (e) => e.preventDefault(), 'data-testid': 'doc-toolbar'},
        h('button', {type: 'button', title: 'Comment', 'aria-label': 'Comment', onClick: startComment}, h(DocIcon, {n: 'comment', size: 15})),
        h('button', {type: 'button', title: 'Ask the agent about this', 'data-testid': 'doc-sel-ask', onClick: () => openAsk({blockId: toolbar.blockId, quote: toolbar.quote})}, 'Ask'),
        h('span', {className: 'vxd-sep'}),
        h('button', {type: 'button', title: 'Text style', onClick: (e) => { const box = scrollRef.current.getBoundingClientRect(); const r = e.currentTarget.getBoundingClientRect(); setPop({kind: 'style', blockId: toolbar.blockId, x: r.left - box.left, y: r.bottom - box.top + scrollRef.current.scrollTop + 4}); }}, 'T\u25be'),
        h('button', {type: 'button', title: 'Bold', 'aria-label': 'Bold', onClick: () => fmt('bold')}, h('b', null, 'B')),
        h('button', {type: 'button', title: 'Italic', 'aria-label': 'Italic', onClick: () => fmt('italic')}, h('i', {style: {fontFamily: 'serif'}}, 'I')),
        h('button', {type: 'button', title: 'Underline', 'aria-label': 'Underline', onClick: () => fmt('underline')}, h('u', null, 'U')),
        h('button', {type: 'button', title: 'Strikethrough', 'aria-label': 'Strikethrough', onClick: () => fmt('strikeThrough')}, h('s', null, 'S')),
        h('button', {type: 'button', title: 'Code', 'aria-label': 'Code', onClick: inlineCode}, '</>'),
        h('button', {type: 'button', title: 'Colour', 'aria-label': 'Colour', onClick: (e) => { const box = scrollRef.current.getBoundingClientRect(); const r = e.currentTarget.getBoundingClientRect(); setPop({kind: 'color', x: r.left - box.left, y: r.bottom - box.top + scrollRef.current.scrollTop + 4}); }}, h('span', {style: {borderBottom: '3px solid #c0392b', lineHeight: '14px'}}, 'A')),
        h('button', {type: 'button', title: 'Clear formatting', onClick: () => fmt('removeFormat')}, '\u2298'),
        h('span', {className: 'vxd-sep'}),
        h('button', {type: 'button', title: 'Bulleted list', onClick: () => turnInto(toolbar.blockId, 'ul')}, '\u2022\u2261'),
        h('button', {type: 'button', title: 'Numbered list', onClick: () => turnInto(toolbar.blockId, 'ol')}, '1\u2261'),
        h('button', {type: 'button', title: 'Align', onClick: () => align(toolbar.blockId)}, '\u2261'),
        h('button', {type: 'button', title: 'Link', 'aria-label': 'Link', onClick: linkSelection}, h(DocIcon, {n: 'link', size: 15}))) : null;

      let popEl = null;
      if (pop && canEdit) {
        const close = () => setPop(null);
        const style = {left: pop.x, top: pop.y};
        if (pop.kind === 'color') popEl = h('div', {className: 'vxd-pop', style, onMouseDown: (e) => e.preventDefault()}, h('div', {className: 'vxd-swatches'}, SWATCHES.map((c) => h('button', {key: c || 'none', type: 'button', title: c ? (c.startsWith('bg:') ? 'Highlight ' + c.slice(3) : c) : 'Default colour', style: {background: c ? (c.startsWith('bg:') ? c.slice(3) : c) : 'linear-gradient(135deg,#fff 45%,#c0392b 50%,#fff 55%)'},
          onClick: () => { if (!c) fmt('foreColor', '#1f1f1f'); else if (c.startsWith('bg:')) fmt('hiliteColor', c.slice(3)); else fmt('foreColor', c); close(); }}))));
        else if (pop.kind === 'style' || pop.kind === 'insert') popEl = h('div', {className: 'vxd-pop', style, role: 'menu', onMouseDown: (e) => e.preventDefault()}, DOC_TYPES.map(([t, label]) => h('button', {key: t, type: 'button', role: 'menuitem', onClick: () => pop.kind === 'insert' ? addBlock(t === 'code' ? {id: bid(), t, text: '', lang: ''} : {id: bid(), t, html: '', ...(t === 'todo' ? {checked: false} : {}), ...(['ul', 'ol', 'todo'].includes(t) ? {indent: 0} : {})}) : turnInto(pop.blockId, t)}, label)));
        else if (pop.kind === 'slash') {
          const items = slashItems(pop.q);
          popEl = h('div', {className: 'vxd-pop vxd-menu', style, role: 'listbox', 'aria-label': 'Insert a block', onMouseDown: (e) => e.preventDefault(), 'data-testid': 'doc-slash'},
            items.length ? items.map(([k, label, mark], j) => h('button', {key: k, type: 'button', role: 'option', className: 'vxd-mi', 'aria-selected': j === pop.i % items.length, onClick: () => pickSlash(k)}, h('i', null, mark), label))
              : h('div', {className: 'vxd-empty'}, 'No matching block'));
        } else if (pop.kind === 'block') popEl = h('div', {className: 'vxd-pop', style, role: 'menu'},
          DOC_TYPES.map(([t, label]) => h('button', {key: t, type: 'button', role: 'menuitem', onClick: () => turnInto(pop.blockId, t)}, 'Turn into ' + label.toLowerCase())),
          h('button', {type: 'button', onClick: () => { moveBlock(pop.blockId, -1); close(); }}, 'Move up'),
          h('button', {type: 'button', onClick: () => { moveBlock(pop.blockId, 1); close(); }}, 'Move down'),
          h('button', {type: 'button', onClick: () => { const b = blocks()[at(pop.blockId)]; if (b) insertAfter(b.id, {...structuredClone(b), id: bid()}); close(); }}, 'Duplicate'),
          h('button', {type: 'button', onClick: () => { setDraft({blockId: pop.blockId, quote: ''}); close(); }}, 'Comment'),
          h('button', {type: 'button', style: {color: '#c0392b'}, onClick: () => { removeBlock(pop.blockId); close(); }}, 'Delete'));
      }

      // The bottom bar, a pill centred under the page as in Claude Docs: Tt, table, image,
      // checklist, toggle list, more, then comment and Ask.
      const barBtn = (key, title, onClick, child, extra = {}) => h('button', {key, type: 'button', title, 'aria-label': title, onClick, ...extra}, child);
      const menuAt = (kind) => (e) => { const left = stageLeft(e.currentTarget); setPop(null); setMenu((m) => (m?.kind === kind ? null : {kind, left})); };
      const agentBusy = working.running || Boolean(waiting && !waiting.commentId);
      const dock = canEdit ? h('div', {className: 'vxd-dock'},
        asking ? null : h(WorkingPill, {running: agentBusy}),
        h('div', {className: 'vxd-bar', role: 'toolbar', 'aria-label': 'Insert', 'data-testid': 'doc-bar', onMouseDown: (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }},
          barBtn('tt', 'Text style', menuAt('tt'), 'Tt', {className: 'vxd-tt', 'aria-haspopup': 'menu', 'aria-expanded': menu?.kind === 'tt', 'data-testid': 'doc-tt'}),
          barBtn('table', 'Table', () => insertKind('table'), h(DocIcon, {n: 'table'}), {'data-testid': 'doc-table'}),
          barBtn('image', 'Image', menuAt('image'), h(DocIcon, {n: 'image'}), {ref: imgBtnRef, 'aria-haspopup': 'menu', 'aria-expanded': menu?.kind === 'image'}),
          barBtn('todo', 'Checklist', () => insertKind('todo'), h(DocIcon, {n: 'check'})),
          barBtn('toggle', 'Toggle list', () => insertKind('toggle'), h(DocIcon, {n: 'toggle'}), {'data-testid': 'doc-toggle-btn'}),
          barBtn('more', 'More', menuAt('more'), h(DocIcon, {n: 'more'}), {'aria-haspopup': 'menu', 'aria-expanded': menu?.kind === 'more', 'data-testid': 'doc-more'}),
          h('span', {key: 'sep', className: 'vxd-sep'}),
          barBtn('comment', toolbar ? 'Comment on the selection' : 'Comment on the page', commentHere, h(DocIcon, {n: 'comment'}), {'data-testid': 'doc-comment-btn'}),
          h(AskButton, {key: 'ask', onClick: () => openAsk({blockId: toolbar?.blockId || lastBlock.current || null, quote: toolbar?.quote || ''})}),
          h('input', {key: 'file', ref: fileRef, type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onChange: (e) => { void addImage(e.target.files?.[0]); e.target.value = ''; }}))) : null;
      let menuEl = null;
      if (menu && canEdit) {
        const style = {left: menu.left, bottom: 66, top: 'auto'};
        const item = (k, onClick) => { const d = DOC_INSERTS.find((x) => x[0] === k); return h('button', {key: k, type: 'button', role: 'menuitem', className: 'vxd-mi', onClick}, h('i', null, d[2]), d[1]); };
        const keep = (e) => e.preventDefault();
        if (menu.kind === 'tt') menuEl = h('div', {className: 'vxd-pop', style, role: 'menu', 'aria-label': 'Text style', onMouseDown: keep, 'data-testid': 'doc-tt-menu'}, TT_TYPES.map(([t]) => item(t, () => applyStyle(t))));
        else if (menu.kind === 'image') menuEl = h('div', {className: 'vxd-pop', style, role: 'menu', 'aria-label': 'Image', onMouseDown: keep},
          h('button', {type: 'button', role: 'menuitem', onClick: () => { setMenu(null); fileRef.current?.click(); }}, 'Upload an image\u2026'),
          h('button', {type: 'button', role: 'menuitem', onClick: imageLink}, 'From a link\u2026'));
        else if (menu.kind === 'more') {
          const n = docCounts(docRef.current, untitled ? titleNext.current : a.title);
          menuEl = h('div', {className: 'vxd-pop vxd-menu', style, role: 'menu', 'aria-label': 'More', onMouseDown: keep, 'data-testid': 'doc-more-menu'},
            h('div', {className: 'vxd-count', 'data-testid': 'doc-counts'}, n.words + (n.words === 1 ? ' word' : ' words') + ' \u00b7 ' + n.chars + (n.chars === 1 ? ' character' : ' characters')),
            MORE_INSERTS.map((k) => item(k, () => insertKind(k))),
            h('div', {className: 'vxd-line'}),
            h('button', {type: 'button', role: 'menuitemcheckbox', 'aria-checked': wide, className: 'vxd-mi', onClick: toggleWide, 'data-testid': 'doc-wide'}, h('i', null, '\u2194'), 'Make page wide', h('span', {className: 'vxd-switch' + (wide ? ' on' : '')})));
        }
      }

      const commentCard = (c) => h('div', {key: c.id, id: 'vxd-c-' + c.id, className: 'vxd-card' + (active === c.id ? ' on' : ''), style: {top: positions[c.id] ?? 0}, onClick: () => setActive(c.id), 'data-testid': 'doc-comment'},
        c.quote ? h('div', {className: 'q', title: c.quote}, 're: ' + c.quote) : null,
        c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
          h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
          h('p', null, m.text))),
        waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
        c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
          : active === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null);

      const margin = h('div', {className: 'vxd-margin', 'aria-label': 'Comments'},
        openComments.map(commentCard),
        draft ? h('div', {className: 'vxd-card on', style: {top: positions.__draft ?? 0, zIndex: 3}, 'data-testid': 'doc-comment-draft'},
          draft.quote ? h('div', {className: 'q'}, 're: ' + draft.quote) : null,
          h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', blockId: draft.blockId, quote: draft.quote, text})) setDraft(null); }, onCancel: () => setDraft(null)})) : null,
        (state.comments || []).some((c) => c.resolved) ? h('button', {type: 'button', className: 'vxa-btn', style: {position: 'sticky', top: 0, fontSize: 12, height: 26}, onClick: () => setShowResolved((v) => !v)}, showResolved ? 'Hide resolved' : 'Show resolved') : null);

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      return h(ArtifactShell, {onClose, embedded, title: a.title, item: a,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : null, a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, waiting && !waiting.commentId ? 'Vertex is editing\u2026' : saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this doc', onClick: () => { openChat(state.sessionId); }}, 'Chat') : null,
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'doc-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
          h('select', {key: 'mode', className: 'vxa-select', value: editing ? 'edit' : 'view', 'aria-label': 'Mode', 'data-testid': 'doc-mode', onChange: (e) => setEditing(e.target.value === 'edit')}, h('option', {value: 'edit'}, '\u270e Editing'), h('option', {value: 'view'}, 'Viewing')),
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history', 'data-testid': 'doc-history-list'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        preview ? h('div', {className: 'vxa-ask', style: {position: 'sticky', top: 8, margin: '8px 12px', zIndex: 8}},
          h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
          h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
        error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'sticky', top: 8, margin: '8px 12px', zIndex: 8}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
        // Escape closes the Ask bar or a menu, not the editor around them.
        h('div', {className: 'vxd-stage', ref: stageRef, onKeyDown: (e) => { if (e.key === 'Escape' && (asking || menu || pop)) { e.stopPropagation(); e.nativeEvent.stopPropagation(); if (!asking) { setMenu(null); setPop(null); } } }},
        h('div', {className: 'vxd-scroll', ref: scrollRef, onScroll: () => setToolbar(null)},
          h('div', {className: 'vxd-cols'},
            h('div', {className: 'vxd-page' + (shownDoc.blocks.length === 1 ? ' vxd-only' : '') + (wide ? ' vxd-widep' : ''), ref: pageRef, 'data-testid': 'doc-page'},
              h(Editable, {html: untitled ? '' : escText(a.title), tag: 'h1', plain: true, className: 'vxd-title', editable: canEdit, testid: 'doc-title',
                onInput: (text) => { if (tipsRef.current) rerender(); clearTimeout(timer.current); titleNext.current = text; timer.current = setTimeout(async () => { const t = titleNext.current.trim(); if (t) { try { const d = await post('/doc/ops', {id, title: t, ops: [...pending.current.values()]}); pending.current.clear(); stampRef.current = d.stamp; setState((s) => ({...s, artifact: d.artifact})); setSaving('Saved'); } catch (e) { setError(e.message); } } }, 700); },
                onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); const first = blocks()[0]; if (first) focusBlock(first.id, 'start'); } }}),
              h('div', {className: 'vxd-chips'}, h('span', {className: 'vxd-chip'}, '\ud83d\uddd3 ' + fmtDate(a.createdAt)), h('span', {className: 'vxd-chip'}, author)),
              shownDoc.blocks.map((b, i, all) => renderBlock(b, i, all))),
            margin),
          sel, popEl),
        blank ? h(TipStage, {type: 'doc'}) : null,
        menuEl, dock,
        asking && canEdit ? h(AskBar, {id, onAsk: askAgent, onClose: () => setAsking(null), busy: agentBusy, placeholder: asking.quote ? 'Ask about "' + asking.quote.slice(0, 40) + (asking.quote.length > 40 ? '\u2026' : '') + '"' : 'Describe a change'}) : null));
    }
    function ReplyBox({first = false, onSend, onResolve, onCancel, onDelete}) {
      const [text, setText] = useState('');
      const [busy, setBusy] = useState(false);
      const send = async () => { const t = text.trim(); if (!t || busy) return; setBusy(true); await onSend(t); setBusy(false); setText(''); };
      return h('div', {onClick: (e) => e.stopPropagation()},
        h('textarea', {autoFocus: first, value: text, placeholder: first ? 'Comment, or @Vertex to ask the agent' : 'Reply, or @Vertex', 'aria-label': 'Comment', 'data-testid': 'doc-comment-input',
          onChange: (e) => setText(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } if (e.key === 'Escape') onCancel?.(); }}),
        h('div', {className: 'row'},
          h('span', null, '@Vertex calls the agent'),
          onDelete ? h('button', {type: 'button', className: 'vxa-btn', onClick: onDelete}, 'Delete') : null,
          onResolve ? h('button', {type: 'button', className: 'vxa-btn', onClick: onResolve}, '\u2713 Resolve') : null,
          onCancel ? h('button', {type: 'button', className: 'vxa-btn', onClick: onCancel}, 'Cancel') : null,
          h('button', {type: 'button', className: 'vxa-btn primary', disabled: busy || !text.trim(), onClick: send, 'data-testid': 'doc-comment-send'}, first ? 'Comment' : 'Reply')));
    }
    // The editor's frame, as the Claude app's artifacts: full screen in the main area with the
    // artifact's chat on the left (the chat is the real dsh session, shown in the main column,
    // narrowed), a "Hide chat" / "Show chat" switch, and a button that also covers the app's
    // sidebar. A phone shows the artifact first; "Show chat" shows the chat with a pill back.
    const WSL = {chat: true, max: false, open: 0};
    const wslListeners = new Set();
    const narrowScreen = () => window.innerWidth < 900;
    function measureMain() {
      const col = document.querySelector('[class*="_centerCol"]');
      const left = col ? Math.max(0, Math.round(col.getBoundingClientRect().left)) : 0;
      document.documentElement.style.setProperty('--vx-main-left', left + 'px');
    }
    function applyWsl() {
      const el = document.documentElement;
      if (!WSL.open) { el.removeAttribute('data-vx-art'); return; }
      el.setAttribute('data-vx-art', WSL.max ? 'max' : WSL.chat ? 'chat' : 'full');
      measureMain();
    }
    function setWsl(patch) { Object.assign(WSL, patch); applyWsl(); for (const f of wslListeners) f(); }
    let wslTick = null;
    function useWorkspaceLayout(active) {
      const [, force] = useState(0);
      useEffect(() => {
        if (!active) return undefined;
        const f = () => force((n) => n + 1);
        wslListeners.add(f);
        if (WSL.open++ === 0) {
          WSL.chat = !narrowScreen(); WSL.max = false;
          wslTick = setInterval(measureMain, 800);
          window.addEventListener('resize', applyWsl);
        }
        applyWsl();
        return () => {
          wslListeners.delete(f);
          if (--WSL.open === 0) { clearInterval(wslTick); window.removeEventListener('resize', applyWsl); }
          applyWsl();
        };
      }, [active]);
      return WSL;
    }
    const WSL_CSS = ':root{--vx-chat-w:420px}@media (max-width:1200px){:root{--vx-chat-w:360px}}'
      + '@media (min-width:900px){html[data-vx-art=chat] [class*="_centerCol"]{flex:0 0 var(--vx-chat-w)!important;width:var(--vx-chat-w)!important;max-width:var(--vx-chat-w)!important;min-width:0!important}}'
      + '.vxa-panel.vxa-ws,.vxd-panel.vxa-ws,.vxd-panel.vxd-wide.vxa-ws{left:calc(var(--vx-main-left,0px) + var(--vx-chat-w));width:auto!important;right:0;box-shadow:none;transition:left .18s ease}'
      + 'html[data-vx-art=full] .vxa-ws{left:var(--vx-main-left,0px)}html[data-vx-art=max] .vxa-ws{left:0;z-index:950}'
      + '@media (max-width:899px){.vxa-panel.vxa-ws,.vxd-panel.vxa-ws{left:0!important;border-left:0}html[data-vx-art=chat] .vxa-ws{display:none}}'
      + '.vxa-back{position:fixed;left:50%;bottom:92px;transform:translateX(-50%);z-index:960;display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:14px;box-shadow:0 8px 26px rgba(0,0,0,.16);cursor:pointer}'
      + '@media (min-width:900px){.vxa-back{display:none}}';
    function ensureWslStyle() {
      if (document.getElementById('vxa-wsl-style')) return;
      const style = document.createElement('style'); style.id = 'vxa-wsl-style'; style.textContent = WSL_CSS; document.head.appendChild(style);
    }
    function PanelIcon({off}) {
      return h('svg', {width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'},
        h('rect', {x: 3, y: 4, width: 18, height: 16, rx: 2.5}), h('path', {d: 'M9 4v16'}), off ? null : h('path', {d: 'M5.5 8h1.5M5.5 11h1.5'}));
    }
    function ExpandIcon({on}) {
      return h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round'},
        h('path', {d: on ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'}));
    }
    function ArtifactShell({onClose, embedded, title, meta = '', right = null, children, type = 'doc', label = 'Docs', wide = false}) {
      useEffect(() => {
        if (embedded) return undefined;
        const key = (e) => { if (e.key === 'Escape' && !document.activeElement?.isContentEditable && !e.target?.closest?.('.vxw-ask')) onClose(); };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
      }, [onClose, embedded]);
      ensureDocStyle(); ensureWslStyle();
      const ws = useWorkspaceLayout(!embedded);
      const narrow = narrowScreen();
      const chatButton = embedded ? null : h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'artifact-chat-toggle', 'aria-pressed': ws.chat && !ws.max, title: ws.chat && !ws.max ? 'Hide the chat' : 'Show the chat',
        onClick: () => setWsl(ws.max ? {max: false, chat: true} : {chat: !ws.chat})}, h(PanelIcon, {off: !ws.chat || ws.max}), ws.chat && !ws.max ? 'Hide chat' : 'Show chat');
      const maxButton = embedded || narrow ? null : h('button', {type: 'button', className: 'vxa-btn icon', 'data-testid': 'artifact-fullscreen', 'aria-pressed': ws.max, 'aria-label': ws.max ? 'Exit full screen' : 'Full screen', title: ws.max ? 'Exit full screen' : 'Full screen', onClick: () => setWsl({max: !ws.max})}, h(ExpandIcon, {on: ws.max}));
      const section = h('section', {key: 's', className: 'vxa-panel vxd-panel' + (wide ? ' vxd-wide' : '') + (embedded ? ' vxa-embed' : ' vxa-ws'), role: embedded ? 'region' : 'dialog', 'aria-label': title, 'data-testid': embedded ? 'artifact-pane' : type + '-editor'},
        h('div', {className: 'vxa-head'},
          chatButton,
          h('span', {className: 'vxa-tile', style: {width: 32, height: 32, borderRadius: 8, ...(TILE[type] ? {background: TILE[type].bg, color: TILE[type].fg} : {})}}, h(KindIcon, {type, size: 17})),
          h('div', {className: 'vxa-title'}, h('b', null, title), h('span', null, meta || label)),
          h('div', {className: 'vxa-bar'}, right),
          maxButton,
          embedded ? null : h('button', {type: 'button', className: 'vxa-btn icon vxa-close', 'aria-label': 'Close', onClick: onClose}, h(Close))),
        children);
      if (embedded || !(narrow && ws.chat)) return section;
      return h(React.Fragment, null, section,
        h('button', {key: 'b', type: 'button', className: 'vxa-back', 'data-testid': 'artifact-back', onClick: () => setWsl({chat: false})}, h(KindIcon, {type, size: 16}), 'Back to ' + (title || label)));
    }

    // The start screen of an artifact's chat (the hero of an empty chat, left of the editor), as
    // the Claude app's: an animated picture, a headline, Start from a file (Data: Use a connector
    // and Import a file) and the design system.
    const START = {
      doc: 'Start a doc, or ask for a draft',
      slides: 'Paste your ideas and turn them into slides',
      sheet: 'Import data or describe the sheet you need',
      design: 'Describe an idea and turn it into a design',
      data: 'Bring your numbers and choose a format',
      whiteboard: 'Brainstorm on a board',
    };
    const START_FROM = {slides: 'Notes, a doc, a PDF, or a spreadsheet', doc: 'Notes, a doc, a PDF, or a draft', design: 'A brief, a doc, a PDF, or an image', whiteboard: 'Notes, a doc, or a list of ideas'};
    // The chat look hides the hero's workspace row, where the options sit: shown again, options only.
    const START_CSS = 'html [class*="_heroWorkspaceRow"]:has(.vxa-start){display:flex!important;flex-wrap:wrap}html [class*="_heroWorkspaceRow"]:has(.vxa-start)>:not([class*="_heroOptions"]){display:none!important}[class*="_heroOptions"]:has(.vxa-start){flex:1 1 100%;order:-1;min-width:0;flex-wrap:wrap;justify-content:center;margin-bottom:12px}[data-phase=hero]:has(.vxa-start) [class*="_headline"]{display:none}'
      + '.vxa-start{flex:1 1 100%;width:100%;order:-1;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;gap:14px;margin:8px auto 4px;max-width:420px;text-align:center}'
      + '.vxa-start .vxw-tips{position:relative;inset:auto;gap:6px}.vxa-start .vxw-tips svg{width:170px;height:116px}.vxa-start .vxw-tip,.vxa-start .vxw-dots{display:none}'
      + '.vxa-start h2{margin:0;font:600 21px/1.3 ui-serif,Georgia,serif;color:var(--dsw-alias-label-primary,#222)}'
      + '.vxa-start-row{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;width:100%}'
      + '.vxa-start-card{display:flex;align-items:center;gap:12px;width:100%;max-width:360px;padding:12px 14px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);font:inherit;text-align:left;cursor:pointer}'
      + '.vxa-start-card:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08))}.vxa-start-card:disabled{opacity:.6;cursor:default}'
      + '.vxa-start-card-icon{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:10px;background:rgba(128,128,128,.12);color:var(--dsw-alias-label-secondary,#555)}'
      + '.vxa-start-card-text{display:flex;flex-direction:column;min-width:0}.vxa-start-card-text b{font-size:14px;font-weight:600}.vxa-start-card-text span{font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8a8f98)}';
    function ArtifactStart({sessionId}) {
      const [a, setA] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const fileRef = useRef(null);
      useEffect(() => {
        let live = true;
        setA(null);
        if (sessionId) get('/of-session?sessionId=' + encodeURIComponent(sessionId)).then((d) => { if (live) setA(d.artifact || null); }, () => {});
        return () => { live = false; };
      }, [sessionId]);
      if (!a || !START[a.type]) return null;
      if (!document.getElementById('vxa-start-style')) { const st = document.createElement('style'); st.id = 'vxa-start-style'; st.textContent = START_CSS; document.head.appendChild(st); }
      ensureStyle(); ensureWorkspaceStyle();
      const upload = async (file) => {
        if (!file) return;
        setBusy(true); setError('');
        try {
          const base64 = await new Promise((done, fail) => { const fr = new FileReader(); fr.onload = () => done(String(fr.result).split(',')[1] || ''); fr.onerror = () => fail(new Error('Could not read the file.')); fr.readAsDataURL(file); });
          if (a.type === 'data') await post('/data/source', {id: a.id, filename: file.name, base64});
          else if (a.type === 'sheet') await post('/sheet/import', {id: a.id, filename: file.name, base64});
          else await post('/start', {id: a.id, filename: file.name, base64});
        } catch (e) { setError(e.message); }
        setBusy(false);
      };
      const connector = async () => {
        setBusy(true); setError('');
        try { await post('/ask', {id: a.id, text: 'Read the numbers I need from my connectors (ask me which source if it is not clear) and build this data artifact from them.'}); } catch (e) { setError(e.message); }
        setBusy(false);
      };
      return h('div', {className: 'vxa-start', 'data-testid': 'artifact-start'},
        h(TipStage, {type: a.type}),
        h('h2', null, START[a.type]),
        h('div', {className: 'vxa-start-row'},
          h('input', {ref: fileRef, type: 'file', hidden: true, onChange: (e) => { upload(e.target.files?.[0]); e.target.value = ''; }}),
          a.type === 'data' ? h('button', {type: 'button', className: 'vxa-btn', disabled: busy, onClick: connector}, 'Use a connector') : null,
          a.type === 'data' || a.type === 'sheet'
            ? h('button', {type: 'button', className: 'vxa-btn', disabled: busy, onClick: () => fileRef.current?.click(), 'data-testid': 'artifact-start-file'}, 'Import a file')
            : h('button', {type: 'button', className: 'vxa-start-card', disabled: busy, onClick: () => fileRef.current?.click(), 'data-testid': 'artifact-start-file'},
              h('span', {className: 'vxa-start-card-icon', 'aria-hidden': 'true'}, h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z'}), h('path', {d: 'M14 3v5h5M12 18v-6M9 15l3-3 3 3'}))),
              h('span', {className: 'vxa-start-card-text'}, h('b', null, busy ? 'Reading the file\u2026' : 'Start from a file'), h('span', null, START_FROM[a.type] || 'Notes, a doc, a PDF, or a spreadsheet')))),
        ['slides', 'design', 'doc', 'data'].includes(a.type) ? h(DesignSystemPicker, {id: a.id}) : null,
        error ? h('p', {role: 'alert', className: 'vxa-sub'}, error) : null);
    }

    /** A new doc (the Artifacts page's Docs tile, the + button): made, then opened. */
    async function newDoc(projectId = '') {
      const d = await post('/doc/create', {title: '', projectId});
      openArtifact({id: d.artifact.id});
      return d.artifact;
    }
    // ------------------------------------------------------------------ artifact kinds
    // The editable kinds of artifact, as the Claude app's "Make something new": Docs, Slides,
    // Sheets, Design, Data, Whiteboard. Each registers here (kinds/<kind>.client.js, pasted
    // between the markers below by scripts/build-artifacts-client.mjs): its label, its tile,
    // its editor (in the viewer's place) and, if it has one, a thumbnail for the cards.
    //   KINDS[type] = {label, order, beta, tile: {bg, fg}, icon: (size) => svg, Editor({id, item, onClose, embedded}), Thumb({item})}
    // A tile makes a new one with POST /api/artifacts/<type>/create {title, projectId}.
    const KINDS = {};
    const TILE = {doc: {bg: '#dbe8ff', fg: '#2a62d1'}, slides: {bg: '#ffe2d3', fg: '#c2521b'}, sheet: {bg: '#d9f2df', fg: '#1e8449'}, design: {bg: '#e9e2ff', fg: '#6a4fd6'}, data: {bg: '#ffdede', fg: '#c0392b'}, whiteboard: {bg: '#ffe0ef', fg: '#c2417a'}};
    function KindIcon({type, size = 22}) {
      const p = {width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'};
      if (KINDS[type]?.icon) return KINDS[type].icon(size);
      if (type === 'slides') return h('svg', p, h('rect', {x: 3, y: 4, width: 18, height: 12, rx: 1.5}), h('path', {d: 'M12 16v4M8 20h8'}));
      if (type === 'sheet') return h('svg', p, h('rect', {x: 3, y: 4, width: 18, height: 16, rx: 2}), h('path', {d: 'M3 9h18M3 14h18M9 4v16M15 4v16'}));
      if (type === 'design') return h('svg', p, h('path', {d: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.5-.8 1.5-1.6 0-1.2-1-1.4-1-2.4 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.1-4-7.5-9-7.5z'}), h('circle', {cx: 7.5, cy: 11, r: 1}), h('circle', {cx: 10, cy: 7, r: 1}), h('circle', {cx: 15, cy: 7.5, r: 1}));
      if (type === 'data') return h('svg', p, h('path', {d: 'M5 20V11M10 20V5M15 20v-7M20 20V9'}));
      if (type === 'whiteboard') return h('svg', p, h('rect', {x: 4, y: 9, width: 9, height: 9, rx: 1.5}), h('circle', {cx: 15, cy: 9, r: 5}));
      return h(Icon, {type, size});
    }
    // The tool each kind's agent tool is called by, for its chat card: [toolName, type].
    const KIND_TOOLS = [];
    KINDS.doc = {label: 'Docs', order: 1, Editor: ({id, onClose, embedded}) => h(DocEditor, {id, onClose, embedded})};
    // <kinds>
    // kinds/_designsystems.client.js: design systems on the web, as the Claude app's (routes:
    // design-systems.js). A design system is a folder of guidelines (README.md), tokens, components
    // and assets that the agent follows in slides, designs, docs and dashboards.
    //   h(DesignSystemPicker, {id})   the "Design system: <name>" pill of an artifact (choose, create, manage)
    //   DsyPage                       the main panel 'design-systems': the list, or one system's viewer
    //   window.__vxOpenDesignSystems() opens the list; window.__vxOpenDesignSystem(id) opens a viewer
    const DSY_CSS = '.vxdsy-pill{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-secondary,#555);font:inherit;font-size:13px;cursor:pointer}.vxdsy-pill:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1))}.vxdsy-pill b{font-weight:600;color:var(--dsw-alias-label-primary,#1f1f1f)}'
      + '.vxdsy-dots{display:inline-flex}.vxdsy-dots i{width:10px;height:10px;border-radius:50%;border:1px solid rgba(128,128,128,.35);margin-left:-3px;box-sizing:border-box}.vxdsy-dots i:first-child{margin-left:0}'
      + '.vxdsy-menu{position:absolute;z-index:40;top:36px;left:0;min-width:260px;max-height:420px;overflow:auto;padding:6px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 10px 30px rgba(0,0,0,.16);font-size:13.5px;text-align:left}'
      + '.vxdsy-menu button{display:flex;align-items:center;gap:9px;width:100%;height:32px;padding:0 9px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}.vxdsy-menu button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}.vxdsy-menu button:disabled{opacity:.45;cursor:default}.vxdsy-menu button span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxdsy-menu h6{margin:8px 9px 4px;font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxdsy-menu hr{border:0;border-top:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));margin:6px 0}'
      + '.vxdsy-table{width:100%;border-collapse:collapse;font-size:14px}.vxdsy-table th{text-align:left;font-weight:500;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8a8f98);padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2))}'
      + '.vxdsy-table td{padding:10px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.15));vertical-align:middle}.vxdsy-table tr.vxdsy-click{cursor:pointer}.vxdsy-table tr.vxdsy-click:hover td{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.06))}.vxdsy-name{display:flex;align-items:center;gap:10px;font-weight:500}.vxdsy-dim{color:var(--dsw-alias-label-tertiary,#8a8f98);font-size:13px}'
      + '.vxdsy-head{display:flex;align-items:center;gap:10px;margin-bottom:6px}.vxdsy-head h1{flex:1}.vxdsy-rel{position:relative;display:inline-block}.vxdsy-rel .vxdsy-menu{left:auto;right:0}'
      + '.vxdsy-view{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}'
      + '.vxdsy-vhead{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));min-height:52px;box-sizing:border-box}.vxdsy-vhead b{flex:1;min-width:0;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxdsy-tag{font-size:11.5px;padding:1px 8px;border-radius:999px;background:rgba(128,128,128,.14);color:var(--dsw-alias-label-secondary,#6b7280);font-weight:500}'
      + '.vxdsy-body{flex:1;min-height:0;display:flex;position:relative}.vxdsy-nav{width:210px;flex:none;overflow:auto;padding:12px 10px;border-right:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));box-sizing:border-box}'
      + '.vxdsy-nav button{display:flex;align-items:center;width:100%;height:32px;padding:0 10px;border:0;border-radius:8px;background:none;color:var(--dsw-alias-label-secondary,#555);font:inherit;font-size:13.5px;text-align:left;cursor:pointer}.vxdsy-nav button span{flex:1}.vxdsy-nav button em{font-style:normal;font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}'
      + '.vxdsy-nav button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1))}.vxdsy-nav button[aria-current="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));color:var(--dsw-alias-label-primary,#1f1f1f);font-weight:500}.vxdsy-nav hr{border:0;border-top:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));margin:8px 4px}'
      + '.vxdsy-main{flex:1;min-width:0;overflow:auto;padding:28px 36px 120px;box-sizing:border-box;position:relative}.vxdsy-main h2{font-size:22px;font-weight:600;margin:0 0 6px}.vxdsy-main h3{font-size:15px;font-weight:600;margin:26px 0 10px}.vxdsy-note{color:var(--dsw-alias-label-secondary,#6b7280);margin:0 0 18px;font-size:13.5px}'
      + '.vxdsy-sw{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:14px}.vxdsy-swatch{border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));border-radius:12px;overflow:hidden}.vxdsy-swatch div{height:72px;border-bottom:1px solid rgba(128,128,128,.15)}.vxdsy-swatch p{margin:0;padding:8px 10px;font-size:12.5px;line-height:1.4}.vxdsy-swatch p b{display:block;font-size:13px}.vxdsy-swatch p code{font:11.5px ui-monospace,Menlo,monospace;color:var(--dsw-alias-label-secondary,#6b7280)}.vxdsy-swatch p span{display:block;color:var(--dsw-alias-label-tertiary,#8a8f98)}'
      + '.vxdsy-type{padding:16px 0;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.15))}.vxdsy-type .vxdsy-sample{color:var(--dsw-alias-label-primary,#1f1f1f);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:4px}.vxdsy-meta{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a8f98)}.vxdsy-meta b{color:var(--dsw-alias-label-secondary,#555);font-weight:600;margin-right:8px}'
      + '.vxdsy-tok{display:flex;align-items:center;gap:16px;padding:12px 0;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.15))}.vxdsy-tok .vxdsy-vis{flex:none;width:120px;display:flex;align-items:center;justify-content:flex-start;min-height:40px}.vxdsy-tok .vxdsy-txt{flex:1;min-width:0;font-size:13px}.vxdsy-tok code{font:12px ui-monospace,Menlo,monospace;color:var(--dsw-alias-label-secondary,#6b7280);margin-left:8px}'
      + '.vxdsy-frame{width:100%;height:180px;border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));border-radius:10px;background:#fff}.vxdsy-assets{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px}.vxdsy-asset{border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));border-radius:10px;overflow:hidden;font-size:12px}.vxdsy-asset div{height:100px;display:grid;place-items:center;background:repeating-conic-gradient(rgba(128,128,128,.12) 0 25%,transparent 0 50%) 0 0/16px 16px}.vxdsy-asset img{max-width:90%;max-height:90%}.vxdsy-asset p{margin:0;padding:6px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxdsy-files{display:flex;gap:0;height:100%;min-height:420px;border:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));border-radius:12px;overflow:hidden}.vxdsy-tree{width:280px;flex:none;overflow:auto;padding:6px;border-right:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));font-size:13px}.vxdsy-tree button{display:flex;align-items:center;gap:6px;width:100%;height:28px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden}.vxdsy-tree button:hover,.vxdsy-tree button[aria-current="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.vxdsy-prev{flex:1;min-width:0;display:flex;flex-direction:column}.vxdsy-prev header{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l3,rgba(128,128,128,.2));font-size:13px}.vxdsy-prev header b{flex:1;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vxdsy-prev pre{flex:1;margin:0;overflow:auto;padding:12px;font:12px/1.55 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-word}.vxdsy-prev .vxdsy-img{flex:1;display:grid;place-items:center;overflow:auto;padding:12px}.vxdsy-prev .vxdsy-img img{max-width:100%}.vxdsy-prev iframe{flex:1;border:0;background:#fff}'
      + '.vxdsy-md{max-width:760px;font-size:15px;line-height:1.65}.vxdsy-md h1{font:600 28px/1.25 ui-serif,Georgia,serif;margin:0 0 14px}.vxdsy-md h2{font-size:20px;margin:28px 0 8px}.vxdsy-md h3{font-size:16px;margin:22px 0 6px}.vxdsy-md p{margin:0 0 12px}.vxdsy-md ul,.vxdsy-md ol{margin:0 0 12px;padding-left:22px}.vxdsy-md code{font:13px ui-monospace,Menlo,monospace;background:rgba(128,128,128,.14);border-radius:4px;padding:1px 4px}'
      + '.vxdsy-md pre{background:rgba(128,128,128,.1);border-radius:8px;padding:12px 14px;overflow:auto;font:12.5px/1.55 ui-monospace,Menlo,monospace}.vxdsy-md pre code{background:none;padding:0}.vxdsy-md blockquote{margin:0 0 12px;padding-left:14px;border-left:3px solid rgba(128,128,128,.35);color:var(--dsw-alias-label-secondary,#555)}.vxdsy-md table{border-collapse:collapse;margin:0 0 14px;font-size:13.5px}.vxdsy-md th,.vxdsy-md td{border:1px solid rgba(128,128,128,.25);padding:5px 10px;text-align:left}.vxdsy-md img{max-width:100%}.vxdsy-md a{color:#2f6feb}.vxdsy-md hr{border:0;border-top:1px solid rgba(128,128,128,.25);margin:20px 0}'
      + '.vxdsy-bar{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:15;display:flex;gap:2px;align-items:center;padding:4px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.12)}'
      + '.vxdsy-sent{position:absolute;left:50%;bottom:66px;transform:translateX(-50%);z-index:16;font-size:12.5px;padding:6px 12px;border-radius:999px;background:var(--dsw-alias-bg-base,#fff);border:1px solid rgba(128,128,128,.28);box-shadow:0 4px 14px rgba(0,0,0,.1);display:flex;gap:8px;align-items:center}.vxdsy-sent button{border:0;background:none;color:#2f6feb;font:inherit;cursor:pointer;padding:0}'
      + '@media (max-width:760px){.vxdsy-nav{width:150px}.vxdsy-main{padding:18px 16px 120px}.vxdsy-tree{width:160px}}';
    function ensureDsyStyle() {
      if (document.getElementById('vxdsy-style')) return;
      const style = document.createElement('style'); style.id = 'vxdsy-style'; style.textContent = DSY_CSS; document.head.appendChild(style);
    }
    const DSY = '/design-systems';
    const dsyFileUrl = (id, path, download) => API + DSY + '/file?id=' + encodeURIComponent(id) + '&path=' + encodeURIComponent(path) + (download ? '&download=1' : '');
    // The list, shared by the pickers and the page (refreshed after every change).
    let dsyCache = null;
    const dsyWatchers = new Set();
    function dsyLoad() {
      return get(DSY).then((d) => { dsyCache = d.systems || []; dsyWatchers.forEach((f) => f()); return dsyCache; });
    }
    function useDsyList() {
      const [, tick] = useState(0);
      useEffect(() => { const f = () => tick((n) => n + 1); dsyWatchers.add(f); if (!dsyCache) dsyLoad().catch(() => {}); return () => { dsyWatchers.delete(f); }; }, []);
      return dsyCache;
    }
    // Which system the page shows (null: the list), set from anywhere.
    let dsyOpenId = null;
    const dsyRouteWatchers = new Set();
    const dsyRoute = (id) => { dsyOpenId = id || null; dsyRouteWatchers.forEach((f) => f()); };
    let dsySelect = () => {};
    function registerDesignSystems(ctx) {
      dsySelect = () => { try { ctx.layout.selectPanel('design-systems'); } catch (e) { console.error('[artifacts] design systems', e?.message ?? String(e)); } };
      window.__vxOpenDesignSystems = () => { dsyRoute(null); dsySelect(); };
      window.__vxOpenDesignSystem = (id) => { dsyRoute(id); dsySelect(); };
      ctx.slots.inject('main', () => ctx.slots.register({name: 'main', key: 'design-systems', inject: () => ({})}, DsyPage));
    }
    const dsyOpen = (id) => (window.__vxOpenDesignSystem ? window.__vxOpenDesignSystem(id) : dsyRoute(id));
    async function dsyAction(input) { const d = await post(DSY, input); await dsyLoad().catch(() => {}); return d; }
    async function dsyImport(file) {
      const response = await fetch(API + DSY + '/import?filename=' + encodeURIComponent(file.name) + '&name=', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/zip', 'x-harness': '1'}, body: file});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || (response.status === 413 ? 'The file is too large.' : 'Import failed.'));
      await dsyLoad().catch(() => {});
      return data.system;
    }
    function DsyDots({summary, size = 10}) {
      const c = summary?.colors || {};
      return h('span', {className: 'vxdsy-dots', 'aria-hidden': 'true'}, [c.background, c.primary, c.accent].map((v, i) => h('i', {key: i, style: {background: v || 'transparent', width: size, height: size}})));
    }
    function useDsyOutside(open, setOpen) {
      const ref = useRef(null);
      useEffect(() => {
        if (!open) return undefined;
        const f = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        const k = (e) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', f); document.addEventListener('keydown', k);
        return () => { document.removeEventListener('mousedown', f); document.removeEventListener('keydown', k); };
      }, [open]);
      return ref;
    }

    // ------------------------------------------------------------------ the picker of an artifact

    function DesignSystemPicker({id}) {
      ensureDsyStyle();
      const systems = useDsyList();
      const [current, setCurrent] = useState(null);
      const [open, setOpen] = useState(false);
      const [error, setError] = useState('');
      const ref = useDsyOutside(open, setOpen);
      useEffect(() => {
        if (!id) return undefined;
        let live = true;
        get('/meta?id=' + encodeURIComponent(id)).then((d) => { if (live) setCurrent(d.designSystem || null); }, () => {});
        return () => { live = false; };
      }, [id]);
      const choose = async (sysId) => {
        setOpen(false); setError('');
        try { const d = await post('/meta', {id, designSystem: sysId || ''}); setCurrent(d.designSystem || null); } catch (e) { setError(e.message); }
      };
      const createNew = async () => {
        setOpen(false);
        const name = window.prompt('Name the new design system', 'My design system');
        if (!name) return;
        try { const d = await dsyAction({action: 'create', name}); await choose(d.system.id); dsyOpen(d.system.id); } catch (e) { setError(e.message); }
      };
      const all = systems || [];
      const item = (s) => h('button', {key: s.id, type: 'button', role: 'menuitemradio', 'aria-checked': current?.id === s.id, onClick: () => choose(s.id)},
        h(DsyDots, {summary: s.summary}), h('span', null, s.name), current?.id === s.id ? '\u2713' : null);
      return h('div', {className: 'vxdsy-rel', ref, 'data-testid': 'design-system-picker', style: {display: 'inline-block'}},
        h('button', {type: 'button', className: 'vxdsy-pill', 'aria-haspopup': 'menu', 'aria-expanded': open, onClick: () => setOpen((v) => !v)},
          current ? h(DsyDots, {summary: current}) : null, 'Design system: ', h('b', null, current ? current.name : 'None'),
          h('svg', {width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round'}, h('path', {d: 'M6 9l6 6 6-6'}))),
        open ? h('div', {className: 'vxdsy-menu', role: 'menu', style: {left: '50%', transform: 'translateX(-50%)'}},
          h('button', {type: 'button', role: 'menuitemradio', 'aria-checked': !current, onClick: () => choose('')}, h('span', null, 'None'), !current ? '\u2713' : null),
          h('h6', null, 'Built-in'), all.filter((s) => s.builtin).map(item),
          all.some((s) => !s.builtin) ? [h('h6', {key: 'h'}, 'Yours'), ...all.filter((s) => !s.builtin).map(item)] : null,
          h('hr'),
          h('button', {type: 'button', role: 'menuitem', onClick: createNew}, h('span', null, '+ Create new design system')),
          h('button', {type: 'button', role: 'menuitem', onClick: () => { setOpen(false); window.__vxOpenDesignSystems?.(); }}, h('span', null, 'Manage design systems'))) : null,
        error ? h('div', {role: 'alert', style: {fontSize: 12, color: '#b42318', marginTop: 4}}, error) : null);
    }

    // ------------------------------------------------------------------ the page

    function DsyPage() {
      ensureStyle(); ensureDsyStyle();
      const [, tick] = useState(0);
      useEffect(() => { const f = () => tick((n) => n + 1); dsyRouteWatchers.add(f); return () => { dsyRouteWatchers.delete(f); }; }, []);
      if (dsyOpenId) return h('div', {style: {position: 'relative', height: '100%'}}, h(DsyViewer, {key: dsyOpenId, id: dsyOpenId, onBack: () => dsyRoute(null)}));
      return h(DsyList);
    }
    function DsyList() {
      const systems = useDsyList();
      const [query, setQuery] = useState('');
      const [adding, setAdding] = useState(false);
      const [dup, setDup] = useState(false);
      const [rowMenu, setRowMenu] = useState('');
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const fileRef = useRef(null);
      const addRef = useDsyOutside(adding, setAdding);
      useEffect(() => { dsyLoad().catch((e) => setError(e.message)); }, []);
      const run = async (label, fn) => {
        setBusy(label); setError(''); setAdding(false); setRowMenu('');
        try { await fn(); } catch (e) { setError(e.message); }
        setBusy('');
      };
      const blank = () => run('Creating', async () => { const d = await dsyAction({action: 'create', name: 'Untitled design system'}); dsyOpen(d.system.id); });
      const duplicate = (s) => run('Duplicating', async () => { const d = await dsyAction({action: 'create', from: s.id}); dsyOpen(d.system.id); });
      const describe = () => run('Creating', async () => {
        const d = await dsyAction({action: 'create', name: 'New design system'});
        const text = 'Help me build my design system "' + d.system.name + '" (id ' + d.system.id + ') with the design_system tool. Ask me about the look I want (colours, type, tone, components), then write its README.md, tokens.json and a few components with previews.';
        if (typeof window.__vxOpenChatPrompt === 'function') window.__vxOpenChatPrompt(text);
        else dsyOpen(d.system.id);
      });
      const importZip = (file) => { if (file) run('Importing', async () => { const s = await dsyImport(file); dsyOpen(s.id); }); };
      const rename = (s) => { const name = window.prompt('Rename design system', s.name); if (name && name !== s.name) run('Renaming', () => dsyAction({action: 'rename', id: s.id, name})); };
      const remove = (s) => { if (window.confirm('Delete the design system "' + s.name + '"? Artifacts that use it go back to none.')) run('Deleting', () => dsyAction({action: 'delete', id: s.id})); };
      const q = query.trim().toLowerCase();
      const shown = (systems || []).filter((s) => !q || (s.name + ' ' + (s.summary?.notes || '')).toLowerCase().includes(q));
      return h('div', {className: 'vxa-page', 'data-testid': 'design-systems-page'}, h('div', {className: 'vxa-wrap'},
        h('div', {className: 'vxdsy-head'},
          h('h1', null, 'Design systems'),
          h('span', {className: 'vxdsy-rel', ref: addRef},
            h('button', {type: 'button', className: 'vxa-btn primary', 'aria-haspopup': 'menu', 'aria-expanded': adding, disabled: Boolean(busy), onClick: () => { setAdding((v) => !v); setDup(false); }}, busy ? busy + '\u2026' : '+ New design system'),
            adding ? h('div', {className: 'vxdsy-menu', role: 'menu'},
              h('button', {type: 'button', role: 'menuitem', onClick: blank}, h('span', null, 'Blank')),
              h('button', {type: 'button', role: 'menuitem', 'aria-expanded': dup, onClick: () => setDup((v) => !v)}, h('span', null, 'Duplicate a built-in'), dup ? '\u25be' : '\u25b8'),
              dup ? (systems || []).filter((s) => s.builtin).map((s) => h('button', {key: s.id, type: 'button', role: 'menuitem', style: {paddingLeft: 24}, onClick: () => duplicate(s)}, h(DsyDots, {summary: s.summary}), h('span', null, s.name))) : null,
              h('button', {type: 'button', role: 'menuitem', onClick: () => fileRef.current?.click()}, h('span', null, 'Import a .zip')),
              h('button', {type: 'button', role: 'menuitem', onClick: describe}, h('span', null, 'Describe it to the agent'))) : null),
          h('input', {ref: fileRef, type: 'file', accept: '.zip,application/zip', hidden: true, onChange: (e) => { importZip(e.target.files?.[0]); e.target.value = ''; }})),
        h('p', {className: 'vxa-sub'}, 'Design systems give the agent your colours, type and components to use when making designs, decks and prototypes.'),
        h('div', {className: 'vxa-filters'}, h('input', {className: 'vxa-search', type: 'search', placeholder: 'Search design systems', 'aria-label': 'Search design systems', value: query, onChange: (e) => setQuery(e.target.value)})),
        error ? h('p', {role: 'alert', className: 'vxa-sub', style: {color: '#b42318'}}, error) : null,
        !systems ? h('p', {className: 'vxa-sub'}, 'Loading\u2026') : !shown.length ? h('p', {className: 'vxa-sub'}, 'No design system matches.')
          : h('table', {className: 'vxdsy-table'},
            h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', null, 'Kind'), h('th', null, 'Updated'), h('th', {style: {width: 40}, 'aria-label': 'Actions'}))),
            h('tbody', null, shown.map((s) => h('tr', {key: s.id, className: 'vxdsy-click', 'data-testid': 'design-system-row', onClick: () => dsyOpen(s.id)},
              h('td', null, h('div', {className: 'vxdsy-name'}, h(DsyDots, {summary: s.summary, size: 12}), h('span', null, s.name))),
              h('td', {className: 'vxdsy-dim'}, s.builtin ? 'Built-in' : 'Yours'),
              h('td', {className: 'vxdsy-dim'}, s.updatedAt ? ago(s.updatedAt) : '-'),
              h('td', {onClick: (e) => e.stopPropagation(), style: {position: 'relative'}},
                h('button', {type: 'button', className: 'vxa-ibtn', 'aria-label': 'More for ' + s.name, 'aria-haspopup': 'menu', onClick: () => setRowMenu((v) => (v === s.id ? '' : s.id))}, '\u2026'),
                rowMenu === s.id ? h('div', {className: 'vxdsy-menu', role: 'menu', style: {left: 'auto', right: 0}},
                  s.builtin ? null : h('button', {type: 'button', role: 'menuitem', onClick: () => rename(s)}, h('span', null, 'Rename')),
                  h('button', {type: 'button', role: 'menuitem', onClick: () => duplicate(s)}, h('span', null, 'Duplicate')),
                  h('button', {type: 'button', role: 'menuitem', onClick: () => { setRowMenu(''); location.href = API + DSY + '/export?id=' + encodeURIComponent(s.id); }}, h('span', null, 'Export .zip')),
                  s.builtin ? null : h('button', {type: 'button', role: 'menuitem', onClick: () => remove(s)}, h('span', {style: {color: '#b42318'}}, 'Delete'))) : null)))))));
    }

    // ------------------------------------------------------------------ Markdown, safely (React elements only)

    function dsyInline(text, sysId, key = 'i') {
      const out = [];
      const re = /(`[^`]+`)|(!\[[^\]]*\]\([^)\s]+\))|(\[[^\]]+\]\([^)\s]+\))|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
      let last = 0; let m; let n = 0;
      const s = String(text || '');
      while ((m = re.exec(s))) {
        if (m.index > last) out.push(s.slice(last, m.index));
        const t = m[0]; const k = key + '.' + (n++);
        if (m[1]) out.push(h('code', {key: k}, t.slice(1, -1)));
        else if (m[2]) {
          const mm = t.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
          const src = mm[2];
          if (/^https:\/\//i.test(src)) out.push(h('img', {key: k, alt: mm[1], src, referrerPolicy: 'no-referrer'}));
          else { const p = src.replace(/^\.\//, ''); out.push(/^[\w][\w ./-]*$/.test(p) && !p.includes('..') ? h('img', {key: k, alt: mm[1], src: dsyFileUrl(sysId, p)}) : mm[1]); }
        } else if (m[3]) {
          const mm = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
          const href = mm[2];
          out.push(/^(https?:|mailto:)/i.test(href) ? h('a', {key: k, href, target: '_blank', rel: 'noopener noreferrer'}, dsyInline(mm[1], sysId, k)) : h('span', {key: k, title: href}, dsyInline(mm[1], sysId, k)));
        } else if (m[4]) out.push(h('strong', {key: k}, dsyInline(t.slice(2, -2), sysId, k)));
        else out.push(h('em', {key: k}, dsyInline(t.slice(1, -1), sysId, k)));
        last = m.index + t.length;
      }
      if (last < s.length) out.push(s.slice(last));
      return out;
    }
    function DsyMarkdown({text, sysId}) {
      const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
      const blocks = [];
      let i = 0;
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const starts = (l) => /^(#{1,6}\s|```|>\s?|\s*([-*+]|\d+[.)])\s+|\s*(---+|\*\*\*+)\s*$)/.test(l) || /^\s*\|/.test(l);
      while (i < lines.length) {
        const l = lines[i];
        const k = 'b' + blocks.length;
        if (!l.trim()) { i++; continue; }
        if (/^```/.test(l)) {
          const body = []; i++;
          while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
          i++; blocks.push(h('pre', {key: k}, h('code', null, body.join('\n')))); continue;
        }
        const hm = l.match(/^(#{1,6})\s+(.*)$/);
        if (hm) { blocks.push(h('h' + Math.min(6, hm[1].length), {key: k}, dsyInline(hm[2], sysId, k))); i++; continue; }
        if (/^\s*(---+|\*\*\*+)\s*$/.test(l)) { blocks.push(h('hr', {key: k})); i++; continue; }
        if (/^\s*\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
          const head = cells(l); i += 2; const rows = [];
          while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
          blocks.push(h('table', {key: k}, h('thead', null, h('tr', null, head.map((c, j) => h('th', {key: j}, dsyInline(c, sysId, k + 'h' + j))))),
            h('tbody', null, rows.map((r, ri) => h('tr', {key: ri}, r.map((c, j) => h('td', {key: j}, dsyInline(c, sysId, k + 'r' + ri + 'c' + j))))))));
          continue;
        }
        if (/^>\s?/.test(l)) {
          const body = [];
          while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
          blocks.push(h('blockquote', {key: k}, dsyInline(body.join(' '), sysId, k))); continue;
        }
        const lm = l.match(/^\s*([-*+]|\d+[.)])\s+/);
        if (lm) {
          const ordered = /\d/.test(lm[1]); const items = [];
          while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, ''));
          blocks.push(h(ordered ? 'ol' : 'ul', {key: k}, items.map((t, j) => h('li', {key: j}, dsyInline(t, sysId, k + 'l' + j))))); continue;
        }
        const body = [l]; i++;
        while (i < lines.length && lines[i].trim() && !starts(lines[i])) body.push(lines[i++]);
        blocks.push(h('p', {key: k}, dsyInline(body.join(' '), sysId, k)));
      }
      return h('div', {className: 'vxdsy-md'}, blocks);
    }

    // ------------------------------------------------------------------ the viewer

    const DSY_SECTIONS = [['search', 'Search'], ['overview', 'Overview'], ['colors', 'Colors'], ['type', 'Typography'], ['spacing', 'Spacing'], ['radius', 'Corner radius'], ['shadow', 'Shadows'], ['size', 'Size'], ['border', 'Border'], ['components', 'Components'], ['assets', 'Assets']];
    const dsyUnit = (v, u) => (typeof v === 'number' ? v + u : v);
    const dsyTextual = (f) => f && (f.type === 'document' || f.type === 'data' || f.type === 'other') && !/\.(pdf|zip)$/i.test(f.path);
    function DsyViewer({id, onBack}) {
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const [section, setSection] = useState('overview');
      const [theme, setTheme] = useState('');
      const [asking, setAsking] = useState(false);
      const [sent, setSent] = useState(null);
      const [busy, setBusy] = useState(false);
      const load = () => get(DSY + '/item?id=' + encodeURIComponent(id)).then((d) => { setData(d); setError(''); }, (e) => setError(e.message));
      useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 6000); return () => clearInterval(t); }, [id]);
      if (error && !data) return h('div', {className: 'vxdsy-view'}, h('div', {className: 'vxdsy-vhead'}, h('button', {type: 'button', className: 'vxa-btn', onClick: onBack}, '\u2039 Design systems')), h('p', {className: 'vxa-note', role: 'alert'}, error));
      if (!data) return h('div', {className: 'vxdsy-view'}, h('p', {className: 'vxa-note'}, 'Loading\u2026'));
      const sys = data.system;
      const t = data.tokens;
      const th = theme || t.color.themes[0].id;
      const vars = {};
      for (const c of t.color.tokens) vars['--' + c.name] = c.value[th] || Object.values(c.value)[0];
      for (const [k, v] of Object.entries(t.type.families)) vars['--font-' + k] = v;
      for (const g of ['spacing', 'radius', 'size', 'border', 'shadow']) for (const x of t[g].tokens) vars['--' + x.name] = dsyUnit(x.value, 'px');
      const duplicate = async () => { setBusy(true); try { const d = await dsyAction({action: 'create', from: id}); dsyOpen(d.system.id); } catch (e) { setError(e.message); } setBusy(false); };
      const ask = async (text) => { const d = await post(DSY, {action: 'ask', id, text}); setSent(d.sessionId || null); setAsking(false); };
      const counts = {colors: t.color.tokens.length, type: t.type.groups.reduce((n, g) => n + g.styles.length, 0), spacing: t.spacing.tokens.length, radius: t.radius.tokens.length, shadow: t.shadow.tokens.length,
        size: t.size.tokens.length, border: t.border.tokens.length, components: data.components.length, assets: data.assets.reduce((n, g) => n + g.files.length, 0)};
      const nav = h('nav', {className: 'vxdsy-nav', 'aria-label': 'Sections'},
        DSY_SECTIONS.map(([k, label]) => h('button', {key: k, type: 'button', 'aria-current': section === k, onClick: () => setSection(k)}, h('span', null, label), counts[k] ? h('em', null, counts[k]) : null)),
        h('hr'),
        h('button', {type: 'button', 'aria-current': section === 'files', onClick: () => setSection('files')}, h('span', null, 'Files'), h('em', null, data.files.length)));
      const themeSwitch = t.color.themes.length > 1 ? h('div', {className: 'vxa-seg', style: {marginBottom: 16}}, t.color.themes.map((x) => h('button', {key: x.id, type: 'button', 'aria-pressed': th === x.id, onClick: () => setTheme(x.id)}, x.name || x.id))) : null;
      let main;
      if (section === 'overview') main = data.readme.trim() ? h(DsyMarkdown, {text: data.readme, sysId: id}) : h('p', {className: 'vxdsy-note'}, 'No README.md yet. Ask the agent to write the guidelines.');
      else if (section === 'colors') {
        const groups = new Map();
        for (const c of t.color.tokens) { const g = c.name.includes('-') ? c.name.split('-')[0] : 'Core'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
        main = [h('h2', {key: 'h'}, 'Colors'), h('div', {key: 's'}, themeSwitch), !t.color.tokens.length ? h('p', {key: 'n', className: 'vxdsy-note'}, 'No colour tokens yet.') : null,
          ...[...groups.entries()].map(([g, list]) => h('div', {key: g}, groups.size > 1 ? h('h3', null, g === 'Core' ? 'Core' : g.charAt(0).toUpperCase() + g.slice(1)) : null,
            h('div', {className: 'vxdsy-sw'}, list.map((c) => { const v = c.value[th] || Object.values(c.value)[0]; return h('div', {key: c.name, className: 'vxdsy-swatch'}, h('div', {style: {background: v}}), h('p', null, h('b', null, c.name), h('code', null, v), c.usage ? h('span', null, c.usage) : null)); }))))];
      } else if (section === 'type') {
        const fam = (f) => t.type.families[f] || f;
        main = [h('h2', {key: 'h'}, 'Typography'),
          h('div', {key: 'f', className: 'vxdsy-note'}, Object.entries(t.type.families).map(([k, v]) => h('div', {key: k}, h('b', null, k + ': '), h('code', null, v)))),
          !t.type.groups.length ? h('p', {key: 'n', className: 'vxdsy-note'}, 'No type styles yet.') : null,
          ...t.type.groups.map((g, gi) => h('div', {key: gi}, h('h3', null, g.name), g.note ? h('p', {className: 'vxdsy-note'}, g.note) : null,
            g.styles.map((s, si) => h('div', {key: si, className: 'vxdsy-type'},
              h('div', {className: 'vxdsy-sample', style: {fontFamily: fam(g.family), fontSize: dsyUnit(s.fontSize, 'px'), lineHeight: s.lineHeight, fontWeight: s.fontWeight, letterSpacing: dsyUnit(s.letterSpacing, 'em')}}, s.sample || s.name),
              h('div', {className: 'vxdsy-meta'}, h('b', null, s.name), [dsyUnit(s.fontSize, 'px'), 'line ' + s.lineHeight, 'weight ' + s.fontWeight, 'tracking ' + dsyUnit(s.letterSpacing, 'em')].join(' \u00b7 '), s.usage ? ' \u00b7 ' + s.usage : '')))))];
      } else if (['spacing', 'radius', 'shadow', 'size', 'border'].includes(section)) {
        const g = t[section];
        const vis = (x) => {
          const v = dsyUnit(x.value, 'px');
          const box = {background: 'var(--surface, rgba(128,128,128,.12))', border: '1px solid rgba(128,128,128,.3)'};
          if (section === 'spacing') return h('div', {style: {height: 14, width: v, maxWidth: 120, background: 'var(--accent, #2f6feb)', borderRadius: 2}});
          if (section === 'radius') return h('div', {style: {...box, width: 48, height: 48, borderRadius: v}});
          if (section === 'shadow') return h('div', {style: {width: 56, height: 40, borderRadius: 8, background: 'var(--background, #fff)', boxShadow: v}});
          if (section === 'size') return h('div', {style: {...box, width: v, height: v, maxWidth: 110, maxHeight: 110}});
          return h('div', {style: {width: 56, height: 36, borderRadius: 6, border: v}});
        };
        main = [h('h2', {key: 'h'}, DSY_SECTIONS.find(([k]) => k === section)[1]), g.note ? h('p', {key: 'n', className: 'vxdsy-note'}, g.note) : null,
          !g.tokens.length ? h('p', {key: 'e', className: 'vxdsy-note'}, 'No tokens yet.') : null,
          ...g.tokens.map((x) => h('div', {key: x.name, className: 'vxdsy-tok'}, h('div', {className: 'vxdsy-vis'}, vis(x)), h('div', {className: 'vxdsy-txt'}, h('b', null, x.name), h('code', null, String(x.value)), x.usage ? h('div', {className: 'vxdsy-meta'}, x.usage) : null)))];
      } else if (section === 'components') {
        main = [h('h2', {key: 'h'}, 'Components'), !data.components.length ? h('p', {key: 'n', className: 'vxdsy-note'}, 'No components yet. Ask the agent to add some, each with a README.md and a preview.html.') : null,
          data.components.length ? h(DsyComponents, {key: 't', id, components: data.components}) : null];
      } else if (section === 'assets') {
        main = [h('h2', {key: 'h'}, 'Assets'), !data.assets.length ? h('p', {key: 'n', className: 'vxdsy-note'}, 'No assets yet. Logos and pictures go in assets/<Group>/.') : null,
          ...data.assets.map((g) => h('div', {key: g.group}, h('h3', null, g.group), h('div', {className: 'vxdsy-assets'}, g.files.map((f) => h('a', {key: f.path, className: 'vxdsy-asset', href: dsyFileUrl(id, f.path), target: '_blank', rel: 'noopener', style: {color: 'inherit', textDecoration: 'none'}},
            h('div', null, f.type === 'image' ? h('img', {src: dsyFileUrl(id, f.path), alt: f.path.split('/').pop(), loading: 'lazy'}) : h('span', {className: 'vxdsy-dim'}, f.path.split('.').pop().toUpperCase())), h('p', null, f.path.split('/').pop()))))))];
      } else if (section === 'files') main = h(DsyFiles, {id, files: data.files, builtin: sys.builtin, onChange: load});
      else main = h(DsySearch, {data, go: setSection});
      return h('div', {className: 'vxdsy-view', 'data-testid': 'design-system-viewer'},
        h('div', {className: 'vxdsy-vhead'},
          h('button', {type: 'button', className: 'vxa-btn', onClick: onBack, title: 'All design systems'}, '\u2039 Design systems'),
          h(DsyDots, {summary: sys.summary, size: 12}), h('b', null, sys.name), sys.builtin ? h('span', {className: 'vxdsy-tag'}, 'Built-in') : null,
          error ? h('span', {role: 'alert', style: {fontSize: 12, color: '#b42318'}}, error) : null,
          h('a', {className: 'vxa-btn', href: API + DSY + '/export?id=' + encodeURIComponent(id), title: 'Download a .zip to share or import elsewhere'}, 'Share / Export .zip'),
          h('button', {type: 'button', className: 'vxa-btn' + (sys.builtin ? ' primary' : ''), disabled: busy, onClick: duplicate, title: sys.builtin ? 'Built-in systems are read-only: make your own copy' : 'Make a copy'}, busy ? 'Duplicating\u2026' : 'Duplicate')),
        h('div', {className: 'vxdsy-body'}, nav,
          h('div', {className: 'vxdsy-main', style: vars}, main),
          asking && !sys.builtin ? h(AskBar, {id: null, onAsk: ask, onClose: () => setAsking(false), placeholder: 'Describe a change to this design system'}) : null,
          sent !== null ? h('div', {className: 'vxdsy-sent', role: 'status'}, 'Sent to the design system\'s chat.', sent && openChat ? h('button', {type: 'button', onClick: () => openChat(sent)}, 'Open chat') : null, h('button', {type: 'button', 'aria-label': 'Dismiss', onClick: () => setSent(null)}, '\u00d7')) : null,
          sys.builtin ? null : h('div', {className: 'vxdsy-bar'}, h(AskButton, {onClick: () => { setSent(null); setAsking((v) => !v); }}))));
    }
    function DsyComponents({id, components}) {
      const [openName, setOpenName] = useState('');
      return h('table', {className: 'vxdsy-table'},
        h('thead', null, h('tr', null, h('th', {style: {width: '32%'}}, 'Name'), h('th', null, 'Preview'))),
        h('tbody', null, components.map((c) => h('tr', {key: c.name},
          h('td', {style: {verticalAlign: 'top'}}, h('b', null, c.name), h('div', {className: 'vxdsy-meta'}, c.group), c.summary ? h('div', {style: {fontSize: 13, marginTop: 4}}, c.summary) : null,
            c.readme ? h('button', {type: 'button', className: 'vxa-btn', style: {marginTop: 8, height: 28}, onClick: () => setOpenName((v) => (v === c.name ? '' : c.name))}, openName === c.name ? 'Hide usage' : 'Usage and props') : null,
            openName === c.name ? h('div', {style: {marginTop: 10}}, h(DsyMarkdown, {text: c.readme, sysId: id})) : null),
          h('td', null, c.preview ? h('iframe', {className: 'vxdsy-frame', title: c.name + ' preview', sandbox: 'allow-scripts', loading: 'lazy', referrerPolicy: 'no-referrer', src: dsyFileUrl(id, 'components/' + c.name + '/preview.html')}) : h('span', {className: 'vxdsy-dim'}, 'No preview.html'))))));
    }
    function DsySearch({data, go}) {
      const [q, setQ] = useState('');
      const s = q.trim().toLowerCase();
      const hits = !s ? [] : [
        ...data.tokens.color.tokens.filter((c) => (c.name + ' ' + c.usage).toLowerCase().includes(s)).map((c) => ['colors', 'Color', c.name, c.usage]),
        ...data.tokens.type.groups.flatMap((g) => g.styles.filter((x) => (x.name + ' ' + x.usage).toLowerCase().includes(s)).map((x) => ['type', 'Type', x.name, x.usage])),
        ...['spacing', 'radius', 'shadow', 'size', 'border'].flatMap((k) => data.tokens[k].tokens.filter((x) => (x.name + ' ' + x.usage).toLowerCase().includes(s)).map((x) => [k, k.charAt(0).toUpperCase() + k.slice(1), x.name, x.usage])),
        ...data.components.filter((c) => (c.name + ' ' + c.summary).toLowerCase().includes(s)).map((c) => ['components', 'Component', c.name, c.summary]),
        ...data.files.filter((f) => f.path.toLowerCase().includes(s)).map((f) => ['files', 'File', f.path, '']),
        ...(data.readme.toLowerCase().includes(s) ? [['overview', 'Guidelines', 'README.md', 'Mentions "' + q.trim() + '"']] : []),
      ];
      return h('div', null, h('h2', null, 'Search'),
        h('input', {className: 'vxa-search', type: 'search', autoFocus: true, placeholder: 'Tokens, components, files', 'aria-label': 'Search this design system', value: q, onChange: (e) => setQ(e.target.value), style: {width: '100%', maxWidth: 520, marginBottom: 14}}),
        s && !hits.length ? h('p', {className: 'vxdsy-note'}, 'Nothing matches.') : null,
        hits.slice(0, 200).map(([k, kind, name, note], i) => h('div', {key: i, className: 'vxdsy-tok', role: 'button', tabIndex: 0, style: {cursor: 'pointer'}, onClick: () => go(k), onKeyDown: (e) => { if (e.key === 'Enter') go(k); }},
          h('span', {className: 'vxdsy-tag'}, kind), h('div', {className: 'vxdsy-txt'}, h('b', null, name), note ? h('div', {className: 'vxdsy-meta'}, note) : null))));
    }
    function DsyFiles({id, files, builtin, onChange}) {
      const [sel, setSel] = useState(files.find((f) => f.path === 'README.md')?.path || files[0]?.path || '');
      const [shut, setShut] = useState({});
      const [text, setText] = useState(null);
      const [error, setError] = useState('');
      const file = files.find((f) => f.path === sel);
      useEffect(() => {
        setText(null); setError('');
        if (!file || !dsyTextual(file) || /\.html?$/i.test(file.path)) return undefined;
        if (file.bytes > 2 * 1024 * 1024) { setText('This file is too large to show here; download it.'); return undefined; }
        let live = true;
        fetch(dsyFileUrl(id, file.path), {credentials: 'same-origin', cache: 'no-store'}).then((r) => (r.ok ? r.text() : Promise.reject(new Error('Could not read the file.')))).then((v) => { if (live) setText(v); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id, sel, file?.bytes]);
      // The tree: folders first, then files, each folder can fold.
      const tree = {dirs: {}, files: []};
      for (const f of files) { const parts = f.path.split('/'); let node = tree; for (const p of parts.slice(0, -1)) node = node.dirs[p] ??= {dirs: {}, files: []}; node.files.push(f); }
      const icon = (f) => (f.type === 'image' ? '\u25a3' : f.type === 'data' ? '{ }' : f.type === 'font' ? 'Aa' : '\u2261');
      const rows = [];
      const walk = (node, prefix, depth) => {
        for (const name of Object.keys(node.dirs).sort()) {
          const path = prefix + name;
          rows.push(h('button', {key: 'd' + path, type: 'button', style: {paddingLeft: 6 + depth * 14}, 'aria-expanded': !shut[path], onClick: () => setShut((s) => ({...s, [path]: !s[path]}))}, (shut[path] ? '\u25b8 ' : '\u25be ') + name));
          if (!shut[path]) walk(node.dirs[name], path + '/', depth + 1);
        }
        for (const f of node.files) rows.push(h('button', {key: 'f' + f.path, type: 'button', style: {paddingLeft: 6 + depth * 14}, 'aria-current': sel === f.path, onClick: () => setSel(f.path), title: f.path},
          h('span', {className: 'vxdsy-dim', style: {width: 22, fontSize: 11, textAlign: 'center'}}, icon(f)), f.path.split('/').pop()));
      };
      walk(tree, '', 0);
      const remove = async () => {
        if (!file || !window.confirm('Delete ' + file.path + '?')) return;
        try { await post(DSY, {action: 'remove-file', id, path: file.path}); setSel(''); onChange(); } catch (e) { setError(e.message); }
      };
      let body = null;
      if (!file) body = h('p', {className: 'vxa-note'}, 'Choose a file.');
      else if (file.type === 'image') body = h('div', {className: 'vxdsy-img'}, h('img', {src: dsyFileUrl(id, file.path), alt: file.path}));
      else if (/\.html?$/i.test(file.path)) body = h('iframe', {title: file.path, sandbox: 'allow-scripts', src: dsyFileUrl(id, file.path), referrerPolicy: 'no-referrer'});
      else if (dsyTextual(file)) body = h('pre', null, error || (text === null ? 'Loading\u2026' : text));
      else body = h('p', {className: 'vxa-note'}, (file.type === 'font' ? 'A font file' : 'A file') + ' of ' + Math.max(1, Math.round(file.bytes / 1024)) + ' KB. Download it to open it.');
      return h('div', null, h('h2', null, 'Files'), h('p', {className: 'vxdsy-note'}, files.length + ' files: the folder you can export as a .zip.'),
        h('div', {className: 'vxdsy-files'},
          h('div', {className: 'vxdsy-tree', role: 'tree', 'aria-label': 'Files'}, rows),
          h('div', {className: 'vxdsy-prev'},
            file ? h('header', null, h('b', null, file.path), h('span', {className: 'vxdsy-dim'}, file.bytes < 1024 ? file.bytes + ' B' : Math.round(file.bytes / 1024) + ' KB'),
              h('a', {className: 'vxa-btn', href: dsyFileUrl(id, file.path, true)}, 'Download'),
              builtin || file.path === 'manifest.json' ? null : h('button', {type: 'button', className: 'vxa-btn', onClick: remove}, 'Delete')) : null,
            body)));
    }
    // kinds/_workspace.client.js: what every editable artifact shares around its editor, as the
    // Claude app's Docs, Slides, Sheets, Design, Data and Whiteboard (routes: workspace.js).
    //   useWorking(id) -> {running, sessionId}: the agent is working on it (polls /chat-status)
    //   h(WorkingPill, {id})                     the "Working" pill, nothing when idle
    //   h(AskBar, {onAsk(text) -> Promise, onClose, placeholder, busy})  the inline "Describe a change" composer
    //   h(AskButton, {onClick})                  the bottom bar's Ask button
    //   h(TipStage, {type})                      the animated tips in the centre of a new artifact
    const WS_CSS = '.vxw-pill{display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 12px;border-radius:999px;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));box-shadow:0 2px 10px rgba(0,0,0,.08);font-size:12.5px;color:var(--dsw-alias-label-secondary,#555)}'
      + '.vxw-pill i{width:8px;height:8px;border-radius:50%;background:#d97757;animation:vxw-pulse 1.2s ease-in-out infinite}@keyframes vxw-pulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}'
      + '.vxw-ask{width:min(560px,calc(100vw - 32px));box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:16px;background:var(--dsw-alias-bg-base,#fff);box-shadow:0 10px 34px rgba(0,0,0,.14);padding:10px 12px 8px}'
      + '.vxw-ask textarea{display:block;width:100%;min-height:44px;max-height:180px;resize:none;border:0;outline:0;background:transparent;color:inherit;font:14px/1.45 inherit;font-family:inherit;padding:2px}'
      + '.vxw-ask-row{display:flex;align-items:center;gap:6px;margin-top:4px}.vxw-ask-row span{flex:1}.vxw-ib{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:inherit;display:grid;place-items:center;cursor:pointer}.vxw-ib:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.vxw-send{width:30px;height:30px;border-radius:9px;border:0;background:#d97757;color:#fff;display:grid;place-items:center;cursor:pointer}.vxw-send:disabled{opacity:.4;cursor:default}'
      + '.vxw-askwrap{position:absolute;left:50%;bottom:74px;transform:translateX(-50%);z-index:20;display:flex;flex-direction:column;align-items:center;gap:8px}'
      + '.vxw-askbtn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:inherit;font:inherit;font-size:13.5px;cursor:pointer}.vxw-askbtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12))}'
      + '.vxw-tips{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;pointer-events:none;color:var(--dsw-alias-label-secondary,#6b6b6b)}'
      + '.vxw-tips svg{width:220px;height:150px;overflow:visible}.vxw-tip{max-width:340px;text-align:center;font-size:14px;line-height:1.45;min-height:42px;animation:vxw-fade .6s ease}.vxw-tip b{display:block;color:var(--dsw-alias-label-primary,#222);font-weight:600;margin-bottom:2px}'
      + '.vxw-dots{display:flex;gap:6px}.vxw-dots i{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.25}.vxw-dots i.on{opacity:.7}'
      + '@keyframes vxw-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}'
      + '@keyframes vxw-drop{0%{opacity:0;transform:translateY(-14px) rotate(-6deg)}20%,80%{opacity:1;transform:none}100%{opacity:0}}'
      + '@keyframes vxw-draw{0%{stroke-dashoffset:260}45%,85%{stroke-dashoffset:0}100%{stroke-dashoffset:0;opacity:0}}'
      + '@keyframes vxw-grow{0%,10%{transform:scaleY(.1)}40%,85%{transform:scaleY(1)}100%{transform:scaleY(1);opacity:0}}'
      + '@keyframes vxw-type{0%{width:0}40%,85%{width:var(--w)}100%{width:var(--w);opacity:0}}'
      + '@keyframes vxw-cell{0%,15%{fill:transparent}35%,85%{fill:var(--c)}100%{fill:var(--c);opacity:0}}'
      + '.vxw-s>*{transform-box:fill-box;transform-origin:center bottom}'
      + '@media (prefers-reduced-motion:reduce){.vxw-s *{animation:none!important}}';
    function ensureWorkspaceStyle() {
      if (document.getElementById('vxw-style')) return;
      const style = document.createElement('style'); style.id = 'vxw-style'; style.textContent = WS_CSS; document.head.appendChild(style);
    }
    function useWorking(id) {
      const [state, setState] = useState({running: false, sessionId: null});
      useEffect(() => {
        if (!id) return undefined;
        let live = true;
        const tick = () => { if (!document.hidden) get('/chat-status?id=' + encodeURIComponent(id)).then((d) => { if (live) setState((s) => (s.running === Boolean(d.running) && s.sessionId === d.sessionId ? s : {running: Boolean(d.running), sessionId: d.sessionId || null})); }, () => {}); };
        tick();
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);
      return state;
    }
    function WorkingPill({id, running}) {
      ensureWorkspaceStyle();
      const w = useWorking(running === undefined ? id : null);
      const on = running === undefined ? w.running : running;
      return on ? h('span', {className: 'vxw-pill', role: 'status', 'data-testid': 'artifact-working'}, h('i'), 'Working') : null;
    }
    function AskButton({onClick, label = 'Ask'}) {
      ensureWorkspaceStyle();
      return h('button', {type: 'button', className: 'vxw-askbtn', onClick, 'data-testid': 'artifact-ask', title: 'Ask the agent to change it'},
        h('svg', {width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'})), label);
    }
    // The inline composer above the bottom bar: "Describe a change", + (attach a file to the
    // chat), the microphone (browser dictation when there is one), and send / stop.
    function AskBar({id, onAsk, onClose, placeholder = 'Describe a change', busy = false}) {
      ensureWorkspaceStyle();
      const [text, setText] = useState('');
      const [sending, setSending] = useState(false);
      const [error, setError] = useState('');
      const [listening, setListening] = useState(false);
      const fileRef = useRef(null);
      const working = useWorking(id);
      const send = async () => {
        const t = text.trim();
        if (!t || sending) return;
        setSending(true); setError('');
        try { await onAsk(t); setText(''); } catch (e) { setError(e.message); }
        setSending(false);
      };
      const stop = async () => { try { await post('/chat-stop', {id}); } catch (e) { setError(e.message); } };
      const dictate = () => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) { setError('Dictation is not available in this browser.'); return; }
        const r = new SR(); r.interimResults = false;
        r.onresult = (e) => setText((v) => (v ? v + ' ' : '') + e.results[0][0].transcript);
        r.onend = () => setListening(false);
        setListening(true); r.start();
      };
      const attach = async (file) => {
        if (!file) return;
        try {
          const base64 = await new Promise((done, fail) => { const fr = new FileReader(); fr.onload = () => done(String(fr.result).split(',')[1] || ''); fr.onerror = () => fail(new Error('Could not read the file.')); fr.readAsDataURL(file); });
          await post('/start', {id, filename: file.name, base64, text: text.trim()});
          setText('');
        } catch (e) { setError(e.message); }
      };
      const running = working.running || busy;
      return h('div', {className: 'vxw-askwrap'},
        running ? h(WorkingPill, {running: true}) : null,
        h('div', {className: 'vxw-ask', 'data-testid': 'artifact-askbar'},
          h('textarea', {autoFocus: true, rows: 2, value: text, placeholder, 'aria-label': placeholder, onChange: (e) => setText(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } if (e.key === 'Escape') onClose?.(); }}),
          error ? h('div', {role: 'alert', style: {fontSize: 12, color: '#b42318'}}, error) : null,
          h('div', {className: 'vxw-ask-row'},
            h('input', {ref: fileRef, type: 'file', hidden: true, onChange: (e) => { attach(e.target.files?.[0]); e.target.value = ''; }}),
            h('button', {type: 'button', className: 'vxw-ib', 'aria-label': 'Add a file', title: 'Add a file', onClick: () => fileRef.current?.click()}, h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round'}, h('path', {d: 'M12 5v14M5 12h14'}))),
            h('button', {type: 'button', className: 'vxw-ib', 'aria-label': 'Dictate', title: 'Dictate', 'aria-pressed': listening, onClick: dictate}, h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round'}, h('rect', {x: 9, y: 3, width: 6, height: 11, rx: 3}), h('path', {d: 'M5 11a7 7 0 0 0 14 0M12 18v3'}))),
            h('span'),
            onClose ? h('button', {type: 'button', className: 'vxw-ib', 'aria-label': 'Close', title: 'Close', onClick: onClose}, h('svg', {width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round'}, h('path', {d: 'M6 6l12 12M18 6L6 18'}))) : null,
            running && !text.trim()
              ? h('button', {type: 'button', className: 'vxw-send', 'aria-label': 'Stop', title: 'Stop', onClick: stop, 'data-testid': 'artifact-ask-stop'}, h('svg', {width: 12, height: 12, viewBox: '0 0 12 12'}, h('rect', {x: 1, y: 1, width: 10, height: 10, rx: 2, fill: 'currentColor'})))
              : h('button', {type: 'button', className: 'vxw-send', 'aria-label': 'Send', title: 'Send', disabled: !text.trim() || sending, onClick: send, 'data-testid': 'artifact-ask-send'}, h('svg', {width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: 'M12 19V5M5 12l7-7 7 7'}))))));
    }

    // Tips: what each kind can do, shown in the centre of a new (empty) artifact as the Claude
    // app does, one animated scene and one line at a time.
    const TIPS = {
      doc: [['Write together', 'Type, or ask the agent to draft a section. You both edit the same page.'], ['Comment with @Vertex', 'Select text, comment, and mention @Vertex to have the agent answer or fix it.'], ['Tables, checklists, charts', 'Use the bar below to add structure, or paste Markdown.'], ['Every edit is a version', 'Open the history to see who changed what, and go back.']],
      slides: [['Paste your ideas', 'Paste notes or an outline in the chat and the agent turns them into slides.'], ['Start from a file', 'A document, notes or a spreadsheet becomes a deck.'], ['Follow a design system', 'Pick one and every slide uses its colours, type and logo.'], ['Present', 'Play the deck full screen when it is ready.']],
      sheet: [['Import your data', 'CSV, Excel or a Google Sheets link becomes a sheet you can edit.'], ['Formulas', 'SUM, AVERAGE, IF, VLOOKUP and more, computed live.'], ['Ask about a range', 'Select cells and ask the agent to clean, fill or explain them.'], ['Charts', 'Turn a range into a chart in one click.']],
      design: [['Describe an idea', 'Tell the agent what you want and it lays out artboards for you.'], ['Pages and artboards', 'Organise screens, posters or social posts side by side.'], ['Follow a design system', 'Colours, type and components come from the system you pick.'], ['Draw and edit', 'Frames, text, shapes and the pen are in the bar below.']],
      data: [['Bring your numbers', 'Import a CSV or Excel file, or read them through a connector.'], ['Choose a format', 'A dashboard, a visual analysis, a scrollyteller or a short visual.'], ['Ask questions', 'The agent adds charts and KPIs that answer them.'], ['Live filters', 'Filter every widget at once from the bar.']],
      whiteboard: [['Brainstorm', 'Drop sticky notes and let the agent group them.'], ['Sketch', 'Draw shapes and arrows to map an idea.'], ['Ask the agent', 'It adds notes, clusters and diagrams on the board.'], ['Comment', 'Pin a comment anywhere and mention @Vertex.']],
    };
    function TipScene({type, step}) {
      const k = type + '-' + step;
      const A = (delay, extra = {}) => ({style: {animation: extra.anim || 'vxw-drop 4.2s ease-in-out ' + delay + 's both', ...(extra.style || {})}});
      const ink = '#3a3a3a';
      if (type === 'sheet' || (type === 'data' && step % 2 === 0)) {
        const cells = [];
        for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) cells.push(h('rect', {key: r + '-' + c, x: 20 + c * 46, y: 18 + r * 28, width: 44, height: 26, rx: 3, stroke: '#cfd8d3', fill: 'transparent', style: {'--c': ['#d9f2df', '#cde4ff', '#ffe2d3', '#f3e8ff'][(r + c) % 4], animation: 'vxw-cell 4.2s ease ' + ((r * 4 + c) * 0.08) + 's both'}}));
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'}, cells,
          type === 'data' ? [0, 1, 2, 3].map((i) => h('rect', {key: 'b' + i, x: 36 + i * 46, y: 70 - i * 10, width: 24, height: 60 + i * 10, rx: 3, fill: '#d97757', opacity: 0.75, style: {animation: 'vxw-grow 4.2s ease ' + (0.4 + i * 0.15) + 's both'}})) : null);
      }
      if (type === 'data') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          h('path', {d: 'M20 120 L60 90 L100 100 L140 55 L190 35', fill: 'none', stroke: '#c0392b', strokeWidth: 3, strokeLinecap: 'round', style: {strokeDasharray: 260, animation: 'vxw-draw 4.2s ease both'}}),
          [[20, 120], [60, 90], [100, 100], [140, 55], [190, 35]].map(([x, y], i) => h('circle', {key: i, cx: x, cy: y, r: 4, fill: '#c0392b', ...A(0.4 + i * 0.25)})),
          h('path', {d: 'M20 130 H200', stroke: '#ccc'}));
      }
      if (type === 'slides') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          [0, 1, 2].map((i) => h('g', {key: i, ...A(i * 0.35)}, h('rect', {x: 30 + i * 22, y: 20 + i * 18, width: 120, height: 70, rx: 6, fill: '#fff', stroke: '#e0b9a3', strokeWidth: 1.5}),
            h('rect', {x: 42 + i * 22, y: 32 + i * 18, width: 60, height: 8, rx: 2, fill: '#c2521b', opacity: 0.8}), h('rect', {x: 42 + i * 22, y: 48 + i * 18, width: 90, height: 5, rx: 2, fill: '#bbb'}), h('rect', {x: 42 + i * 22, y: 58 + i * 18, width: 70, height: 5, rx: 2, fill: '#bbb'}))));
      }
      if (type === 'design') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          h('path', {d: 'M60 120 Q60 60 110 50 Q160 60 160 120', fill: 'none', stroke: '#6a4fd6', strokeWidth: 2.5, style: {strokeDasharray: 260, animation: 'vxw-draw 4.2s ease both'}}),
          h('path', {d: 'M85 120 H135 M110 50 V30', stroke: ink, strokeWidth: 2.5, strokeLinecap: 'round', style: {strokeDasharray: 260, animation: 'vxw-draw 4.2s ease .6s both'}}),
          h('circle', {cx: 110, cy: 26, r: 6, fill: '#f6c445', ...A(1.2)}),
          h('rect', {x: 30, y: 22, width: 160, height: 108, rx: 4, fill: 'none', stroke: '#c9bff5', strokeDasharray: '4 4', ...A(0)}));
      }
      if (type === 'doc') {
        return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
          h('rect', {x: 50, y: 10, width: 120, height: 135, rx: 6, fill: '#fff', stroke: '#c9d6f2'}),
          [[64, 28, 70, '#2a62d1', 7], [64, 46, 92, '#999', 5], [64, 58, 84, '#999', 5], [64, 70, 60, '#999', 5], [64, 90, 92, '#999', 5], [64, 102, 76, '#999', 5]].map(([x, y, w, c, hh], i) =>
            h('foreignObject', {key: i, x, y, width: w, height: hh + 2}, h('div', {style: {'--w': w + 'px', height: hh, background: c, borderRadius: 2, opacity: 0.8, animation: 'vxw-type 4.2s ease ' + (i * 0.25) + 's both'}}))));
      }
      // Whiteboard and the default: sticky notes landing one by one.
      const notes = [[40, 30, '#fde68a'], [110, 22, '#bbf7d0'], [70, 82, '#bfdbfe'], [140, 78, '#fbcfe8']];
      return h('svg', {key: k, viewBox: '0 0 220 150', className: 'vxw-s'},
        notes.map(([x, y, c], i) => h('g', {key: i, ...A(i * 0.4)}, h('rect', {x, y, width: 54, height: 50, rx: 3, fill: c}), h('rect', {x: x + 8, y: y + 14, width: 34, height: 4, rx: 2, fill: ink, opacity: 0.35}), h('rect', {x: x + 8, y: y + 24, width: 26, height: 4, rx: 2, fill: ink, opacity: 0.35}))));
    }
    function TipStage({type = 'doc'}) {
      ensureWorkspaceStyle();
      const tips = TIPS[type] || TIPS.doc;
      const [step, setStep] = useState(0);
      useEffect(() => { const t = setInterval(() => setStep((s) => (s + 1) % tips.length), 4200); return () => clearInterval(t); }, [tips.length]);
      const [title, line] = tips[step];
      return h('div', {className: 'vxw-tips', 'aria-live': 'polite', 'data-testid': 'artifact-tips'},
        h(TipScene, {type, step}),
        h('div', {key: step, className: 'vxw-tip'}, h('b', null, title), line),
        h('div', {className: 'vxw-dots', 'aria-hidden': 'true'}, tips.map((_, i) => h('i', {key: i, className: i === step ? 'on' : ''}))));
    }
    // kinds/data.client.js: the Data editor, as Claude's Data: a dashboard of widgets (KPIs, charts,
    // tables, text) computed by the server from datasets (artifacts/kinds/data.js). This draws the
    // results: SVG charts from the server, KPI numbers, sortable paged tables, a filter bar, an edit
    // panel per widget, a Data tab of the datasets (CSV paste or drop), comments on widgets, Ask,
    // and version history. A new one starts as Claude's Data does: where the numbers come from (a
    // connector, a file, pasted data), then the format (dashboard, visual analysis, scrollyteller,
    // visual short), each with its own editor view. Registers KINDS.data and KIND_TOOLS.
    const DATA_CSS = '.vxk-main{flex:1;min-height:0;display:flex;flex-direction:column;position:relative}.vxk-scroll{flex:1;min-height:0;overflow:auto;position:relative;background:var(--dsw-alias-bg-sunken,#f6f5f2)}'
      + '.vxk-wrap{padding:14px 16px 90px;max-width:1500px;margin:0 auto;box-sizing:border-box}'
      + '.vxk-tabs{display:flex;gap:16px;align-items:center;padding:0 16px;border-bottom:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-bg-base,#fff)}.vxk-tabs [role=tab]{border:0;background:none;color:#8a8f98;font:inherit;font-size:13.5px;padding:9px 0;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}.vxk-tabs [role=tab][aria-selected="true"]{color:inherit;border-bottom-color:currentColor;font-weight:500}.vxk-tabs .sp{flex:1}'
      + '.vxk-filters{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:12px;position:relative}.vxk-chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;border:1px solid rgba(128,128,128,.3);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:12.5px;cursor:pointer}.vxk-chip b{font-weight:600}.vxk-chip.on{border-color:#3b6fd8;color:#2a62d1}.vxk-chip.add{border-style:dashed;color:#8a8f98}'
      + '.vxk-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}@media (max-width:900px){.vxk-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.vxk-card{grid-column:span 2!important}.vxk-card.k{grid-column:span 1!important}}@media (max-width:520px){.vxk-card.k{grid-column:span 2!important}}'
      + '.vxk-card{position:relative;display:flex;flex-direction:column;min-width:0;background:var(--dsw-alias-bg-base,#fff);border:1px solid rgba(128,128,128,.22);border-radius:12px;padding:10px 12px;box-sizing:border-box;overflow:hidden}.vxk-card.sel{border-color:#3b6fd8;box-shadow:0 0 0 2px rgba(59,111,216,.18)}'
      + '.vxk-card h3{margin:0 0 6px;font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px;min-height:22px}.vxk-card h3 span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxk-tools{display:flex;gap:2px;opacity:0;transition:opacity .12s}.vxk-card:hover .vxk-tools,.vxk-card.sel .vxk-tools,.vxk-tools:focus-within{opacity:1}@media (hover:none){.vxk-tools{opacity:1}}.vxk-tools button{width:24px;height:24px;border:0;border-radius:6px;background:none;color:inherit;cursor:pointer;font-size:12px;padding:0}.vxk-tools button:hover{background:rgba(128,128,128,.14)}'
      + '.vxk-badge{font-size:11px;font-weight:600;color:#b7791f;background:#fff3d6;border-radius:999px;padding:1px 7px;cursor:pointer;border:0}'
      + '.vxk-body{flex:1;min-height:0;overflow:hidden;position:relative}.vxk-body svg{width:100%;height:100%;display:block;color:var(--dsw-alias-label-primary,#1f1f1f)}'
      + '.vxk-kpi{font:600 30px/1.1 -apple-system,sans-serif;letter-spacing:-.5px;margin-top:4px}.vxk-sub{font-size:12px;color:#8a8f98;margin-top:3px}.vxk-up{color:#2f9e6e}.vxk-down{color:#c0392b}.vxk-spark{height:28px;margin-top:6px}'
      + '.vxk-err{font-size:12.5px;color:#c0392b;padding:8px 0}.vxk-text{font-size:13.5px;line-height:1.55;overflow:auto;height:100%}.vxk-text p{margin:.3em 0}.vxk-text h1,.vxk-text h2,.vxk-text h3{font-family:ui-serif,Georgia,serif;font-weight:500;margin:.3em 0}.vxk-text ul,.vxk-text ol{margin:.3em 0;padding-left:1.3em}'
      + '.vxk-table{overflow:auto;height:100%}.vxk-table table{border-collapse:collapse;width:100%;font-size:12.5px}.vxk-table th,.vxk-table td{text-align:left;padding:5px 8px;border-bottom:1px solid rgba(128,128,128,.15);white-space:nowrap}.vxk-table th{position:sticky;top:0;background:var(--dsw-alias-bg-base,#fff);font-weight:600;cursor:pointer;user-select:none}.vxk-table td.n{text-align:right;font-variant-numeric:tabular-nums}'
      + '.vxk-pager{display:flex;gap:6px;align-items:center;justify-content:flex-end;font-size:12px;color:#8a8f98;padding-top:4px}.vxk-pager button{height:24px;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:none;color:inherit;cursor:pointer;padding:0 8px}'
      + '.vxk-panel{position:absolute;top:0;right:0;bottom:0;z-index:12;width:min(340px,100%);overflow:auto;padding:14px;box-sizing:border-box;background:var(--dsw-alias-bg-base,#fff);border-left:1px solid rgba(128,128,128,.25);box-shadow:-8px 0 26px rgba(0,0,0,.1)}'
      + '.vxk-panel h4{margin:0 0 10px;font-size:14px;display:flex;align-items:center;gap:8px}.vxk-panel h4 span{flex:1}.vxk-panel label{display:block;font-size:12px;color:#8a8f98;margin:10px 0 4px}.vxk-panel input,.vxk-panel select,.vxk-panel textarea{width:100%;box-sizing:border-box;height:32px;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px;padding:0 8px}.vxk-panel textarea{height:140px;padding:8px;resize:vertical}'
      + '.vxk-kinds{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}.vxk-kinds button{height:30px;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:none;color:inherit;font:inherit;font-size:12px;cursor:pointer}.vxk-kinds button[aria-pressed="true"]{border-color:#3b6fd8;background:rgba(59,111,216,.1);color:#2a62d1}'
      + '.vxk-checks{display:flex;flex-wrap:wrap;gap:4px}.vxk-checks button{height:26px;border:1px solid rgba(128,128,128,.3);border-radius:999px;background:none;color:inherit;font:inherit;font-size:12px;cursor:pointer;padding:0 9px}.vxk-checks button[aria-pressed="true"]{background:#3b6fd8;border-color:#3b6fd8;color:#fff}'
      + '.vxk-row2{display:grid;grid-template-columns:1fr 1fr;gap:8px}.vxk-pop{position:absolute;z-index:20;top:34px;min-width:220px;max-height:320px;overflow:auto;padding:8px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 8px 26px rgba(0,0,0,.16);font-size:13px}.vxk-pop label{display:flex;gap:8px;align-items:center;padding:3px 2px;cursor:pointer}.vxk-pop select{width:100%;height:30px;margin:4px 0;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit}'
      + '.vxk-ds{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;align-items:center}.vxk-dtable{background:var(--dsw-alias-bg-base,#fff);border:1px solid rgba(128,128,128,.22);border-radius:12px;overflow:auto;max-height:calc(100vh - 260px)}.vxk-dtable table{border-collapse:collapse;font-size:12.5px;width:100%}.vxk-dtable th,.vxk-dtable td{padding:5px 9px;border-bottom:1px solid rgba(128,128,128,.14);border-right:1px solid rgba(128,128,128,.1);white-space:nowrap;text-align:left}.vxk-dtable th{position:sticky;top:0;background:var(--dsw-alias-bg-base,#fff);z-index:1}.vxk-dtable th select{border:0;background:none;color:#8a8f98;font:inherit;font-size:11px;display:block}.vxk-dtable td.n{text-align:right;font-variant-numeric:tabular-nums}.vxk-dtable td.i{color:#8a8f98;font-size:11px}'
      + '.vxk-drop{position:absolute;inset:0;z-index:30;display:grid;place-items:center;background:rgba(59,111,216,.12);border:2px dashed #3b6fd8;font-size:15px;color:#2a62d1;pointer-events:none}'
      + '.vxk-paste textarea{width:100%;box-sizing:border-box;height:160px;font:12px/1.45 ui-monospace,Menlo,monospace;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;padding:8px}'
      + '.vxk-empty{padding:50px 20px;text-align:center;color:#8a8f98}.vxk-empty b{display:block;color:var(--dsw-alias-label-primary,#1f1f1f);font-size:16px;margin-bottom:6px}.vxk-empty .vxa-btn{margin:10px 4px 0}'
      + '.vxk-comments .vxd-card{position:static!important;margin-bottom:10px}.vxk-thumb{position:absolute;inset:10px;display:grid;grid-template-columns:1fr 1fr;gap:6px}.vxk-thumb>div{background:#fff;border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,.08);padding:5px 6px;overflow:hidden;color:#1f1f1f;font-size:8px;display:flex;flex-direction:column}.vxk-thumb>div.wide{grid-column:span 2}.vxk-thumb b{font-size:13px}.vxk-thumb svg{flex:1;width:100%;min-height:0}'
      // The two-step start: where the numbers come from, then the format.
      + '.vxk-start{max-width:760px;margin:0 auto;padding:8px 16px 110px;display:flex;flex-direction:column;align-items:center;text-align:center}.vxk-tipbox{position:relative;width:100%;height:250px}'
      + '.vxk-start h2{font:500 22px/1.25 ui-serif,Georgia,serif;margin:6px 0 16px}.vxk-start .lead{font-size:13.5px;color:#8a8f98;margin:-8px 0 16px}'
      + '.vxk-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;width:100%}.vxk-cards.four{grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}'
      + '.vxk-opt{display:flex;flex-direction:column;align-items:flex-start;gap:6px;text-align:left;padding:14px;border:1px solid rgba(128,128,128,.25);border-radius:14px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;cursor:pointer;transition:border-color .12s,box-shadow .12s}'
      + '.vxk-opt:hover,.vxk-opt:focus-visible{border-color:#d97757;box-shadow:0 4px 16px rgba(0,0,0,.08)}.vxk-opt b{font-size:14px;font-weight:600}.vxk-opt span{font-size:12.5px;color:#8a8f98;line-height:1.4}.vxk-opt svg{display:block}.vxk-opt .ill{width:100%;height:84px;border-radius:9px;background:var(--dsw-alias-bg-sunken,#f6f5f2);display:grid;place-items:center;margin-bottom:4px}'
      + '.vxk-links{display:flex;gap:16px;justify-content:center;flex-wrap:wrap;margin-top:16px;font-size:13px}.vxk-links button{border:0;background:none;color:#2a62d1;font:inherit;cursor:pointer;padding:2px}.vxk-links button:hover{text-decoration:underline}.vxk-ds-pick{margin-top:18px}'
      + '.vxk-working{position:absolute;left:50%;bottom:66px;transform:translateX(-50%);z-index:16;pointer-events:none}'
      // The long-form layouts: analysis sections, scrollyteller steps, the visual short.
      + '.vxk-doc{max-width:780px;margin:0 auto;padding:8px 16px 110px}.vxk-doc .vxk-card{margin:12px 0}'
      + '.vxk-blk{position:relative;margin:18px 0;padding:10px 12px;border-radius:12px;border:1px solid transparent}.vxk-blk:hover,.vxk-blk:focus-within{border-color:rgba(128,128,128,.22);background:var(--dsw-alias-bg-base,#fff)}'
      + '.vxk-blk .vxk-tools{position:absolute;top:6px;right:6px}.vxk-blk:hover .vxk-tools,.vxk-blk:focus-within .vxk-tools{opacity:1}'
      + '.vxk-h{display:block;width:100%;box-sizing:border-box;border:0;background:transparent;color:inherit;font:500 21px/1.3 ui-serif,Georgia,serif;padding:2px 0;outline:0}'
      + '.vxk-t{display:block;width:100%;box-sizing:border-box;border:0;background:transparent;color:inherit;font:15px/1.6 inherit;font-family:inherit;padding:2px 0;outline:0;resize:none;overflow:hidden;min-height:26px}.vxk-h::placeholder,.vxk-t::placeholder{color:#a3a3a3}'
      + '.vxk-addrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px}.vxk-addrow select{height:28px;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12.5px}'
      + '.vxk-scrolly{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:24px;max-width:1240px;margin:0 auto;padding:8px 16px 110px}.vxk-steps .vxk-blk{min-height:52vh;display:flex;flex-direction:column;justify-content:center;background:var(--dsw-alias-bg-base,#fff);border-color:rgba(128,128,128,.18);opacity:.6;transition:opacity .25s}.vxk-steps .vxk-blk.on{opacity:1;border-color:#d97757}'
      + '.vxk-stick{position:sticky;top:12px;height:calc(100vh - 260px);min-height:320px;display:flex;align-items:center}.vxk-stick .vxk-card{width:100%;height:100%}'
      + '@media (max-width:820px){.vxk-scrolly{grid-template-columns:1fr}.vxk-stick{display:none}}'
      + '.vxk-shortwrap{display:flex;justify-content:center;padding:16px 16px 110px}.vxk-short{width:min(540px,100%);aspect-ratio:1080/1350;box-sizing:border-box;display:flex;flex-direction:column;padding:28px 30px 24px;background:#fff;color:#1f1f1f;border-radius:16px;box-shadow:0 10px 36px rgba(0,0,0,.12);border-top:8px solid var(--vxk-accent,#3b6fd8)}'
      + '.vxk-short .vxk-h{font-size:30px;font-weight:600;line-height:1.12;color:#1f1f1f}.vxk-short .chart{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;margin:10px 0}.vxk-short .chart>div{width:100%;height:100%}.vxk-short .chart svg{width:100%;height:100%;color:#1f1f1f}'
      + '.vxk-short .take{font-size:17px;font-weight:500;line-height:1.35}.vxk-short .src{font-size:12px;color:#6b6b6b}.vxk-short input{border:0;background:transparent;outline:0;color:inherit;font:inherit;width:100%;padding:2px 0}'
      + '.vxk-scroll{display:flex;flex-direction:column}.vxk-scroll>.vxk-wrap,.vxk-scroll>.vxk-start,.vxk-scroll>.vxk-doc,.vxk-scroll>.vxk-scrolly,.vxk-scroll>.vxk-shortwrap{flex:1 0 auto;width:100%}'
      + '.vxk-short .take .vxk-h,.vxk-short .src .vxk-h{font:inherit;color:inherit}'
      + '.vxk-fmt{height:28px;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:12.5px;margin:4px 0}'
      + '@media (prefers-color-scheme:dark){.vxk-scroll{background:#1a1a1a}.vxk-badge{background:#4a3a14;color:#f0c46a}.vxk-opt .ill{background:#262626}}';
    function ensureDataStyle() {
      ensureDocStyle();
      if (document.getElementById('vxk-style')) return;
      const style = document.createElement('style'); style.id = 'vxk-style'; style.textContent = DATA_CSS; document.head.appendChild(style);
    }
    const DATA_PALETTE = ['#3b6fd8', '#e07a2e', '#2f9e6e', '#c2417a', '#7a5af5', '#c9a227', '#3aa6b9', '#8a8f98'];
    const DATA_KINDS = [['kpi', 'KPI'], ['bar', 'Bar'], ['line', 'Line'], ['area', 'Area'], ['pie', 'Pie'], ['scatter', 'Scatter'], ['table', 'Table'], ['text', 'Text']];
    const DATA_AGGS = [['sum', 'Sum'], ['avg', 'Average'], ['count', 'Count'], ['min', 'Min'], ['max', 'Max'], ['none', 'None (each row)']];
    const DATA_FORMATS = [['auto', 'Auto'], ['integer', 'Integer'], ['decimal', 'Decimal'], ['compact', 'Compact (1.2K)'], ['percent', 'Percent (ratio)'], ['currency', 'Currency $'], ['currency:EUR', 'Currency \u20ac'], ['currency:GBP', 'Currency \u00a3']];
    // Numbers in cells as the server formats them (data.js formatNumber), for tables only.
    function dataFmt(v, format) {
      if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) return v === null || v === undefined ? '' : String(v);
      const n = Number(v);
      const kind = String(format || 'auto').split(':')[0];
      if (kind === 'percent') return (Math.round(n * 1000) / 10) + '%';
      if (kind === 'integer') return Math.round(n).toLocaleString('en-US');
      if (kind === 'decimal') return n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
      if (kind === 'compact' && Math.abs(n) >= 1000) { const u = Math.abs(n) >= 1e9 ? [1e9, 'B'] : Math.abs(n) >= 1e6 ? [1e6, 'M'] : [1e3, 'K']; return Math.round(n / u[0] * 10) / 10 + u[1]; }
      return n.toLocaleString('en-US', {maximumFractionDigits: Math.abs(n) < 1 ? 3 : 2});
    }
    function Spark({values, color = '#3b6fd8'}) {
      const v = (values || []).map((x) => Number(x) || 0);
      if (v.length < 2) return null;
      const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
      const pts = v.map((x, i) => (i / (v.length - 1) * 100).toFixed(1) + ',' + (28 - (x - lo) / span * 24 - 2).toFixed(1)).join(' ');
      return h('svg', {className: 'vxk-spark', viewBox: '0 0 100 28', preserveAspectRatio: 'none', 'aria-hidden': 'true'}, h('polyline', {points: pts, fill: 'none', stroke: color, strokeWidth: 1.6, vectorEffect: 'non-scaling-stroke'}));
    }
    // A table result: sortable columns, ten rows a page (twenty-five on a tall card).
    function DataTable({r, size}) {
      const [sort, setSort] = useState(null); // {i, desc}
      const [page, setPage] = useState(0);
      const rows = useMemo(() => {
        if (!sort) return r.rows;
        const num = r.columns[sort.i]?.type === 'number';
        return r.rows.slice().sort((a, b) => { const x = a[sort.i], y = b[sort.i]; if (x === null || x === '') return 1; if (y === null || y === '') return -1; const c = num ? x - y : String(x).localeCompare(String(y)); return sort.desc ? -c : c; });
      }, [r, sort]);
      const pages = Math.max(1, Math.ceil(rows.length / size));
      const p = Math.min(page, pages - 1);
      return h('div', {style: {display: 'flex', flexDirection: 'column', height: '100%'}},
        h('div', {className: 'vxk-table'}, h('table', null,
          h('thead', null, h('tr', null, r.columns.map((c, i) => h('th', {key: i, onClick: () => setSort((s) => s && s.i === i ? (s.desc ? null : {i, desc: true}) : {i, desc: false}), 'aria-sort': sort?.i === i ? (sort.desc ? 'descending' : 'ascending') : 'none'}, c.name, sort?.i === i ? (sort.desc ? ' \u25be' : ' \u25b4') : '')))),
          h('tbody', null, rows.slice(p * size, p * size + size).map((row, k) => h('tr', {key: k}, row.map((v, i) => h('td', {key: i, className: r.columns[i]?.type === 'number' ? 'n' : ''}, r.columns[i]?.type === 'number' ? dataFmt(v, i === 0 ? 'auto' : r.format) : (v ?? '')))))))),
        pages > 1 || r.total > r.rows.length ? h('div', {className: 'vxk-pager'},
          h('span', null, (p * size + 1) + '-' + Math.min(rows.length, p * size + size) + ' of ' + r.total),
          h('button', {type: 'button', disabled: p === 0, onClick: () => setPage(p - 1), 'aria-label': 'Previous page'}, '\u2039'),
          h('button', {type: 'button', disabled: p >= pages - 1, onClick: () => setPage(p + 1), 'aria-label': 'Next page'}, '\u203a')) : null);
    }
    function WidgetBody({w, r, svg}) {
      if (!r) return h('div', {className: 'vxk-sub'}, 'Computing\u2026');
      if (r.error) return h('div', {className: 'vxk-err', role: 'note'}, r.error);
      if (r.kind === 'text') return h('div', {className: 'vxk-text', dangerouslySetInnerHTML: {__html: r.html || '<p style="color:#8a8f98">Empty text</p>'}});
      if (r.kind === 'kpi') return h('div', null,
        h('div', {className: 'vxk-kpi', 'data-testid': 'data-kpi'}, r.display),
        h('div', {className: 'vxk-sub'}, r.label, typeof r.change === 'number' ? h('span', {className: r.change >= 0 ? 'vxk-up' : 'vxk-down'}, '  ' + (r.change >= 0 ? '+' : '') + Math.round(r.change * 1000) / 10 + '%') : null),
        r.spark ? h(Spark, {values: r.spark}) : null);
      if (r.kind === 'table') return h(DataTable, {r, size: w.h >= 3 ? 25 : 10});
      return h('div', {style: {height: '100%'}, dangerouslySetInnerHTML: {__html: svg || ''}});
    }

    // The formats a data artifact takes (data.js LAYOUTS), with the start screen's words.
    const DATA_LAYOUTS = [
      ['dashboard', 'Dashboard', 'KPIs and charts on a grid, to monitor at a glance.'],
      ['analysis', 'Visual analysis', 'A long-form report: sections of text with charts in between, read top to bottom.'],
      ['scrolly', 'Scrollyteller', 'A story in steps: text on the left, a sticky chart on the right that changes per step.'],
      ['short', 'Visual short', 'One striking chart with a headline and a one-line takeaway, sized for sharing.'],
    ];
    const CONNECTOR_PROMPT = 'Read <describe> from my connectors and build the data';
    // The small pictures of the start cards.
    function DataIll({kind}) {
      const c = '#d97757', g = '#b9b5ab', l = '#e4e1d9';
      const box = (children) => h('svg', {width: 120, height: 72, viewBox: '0 0 120 72', 'aria-hidden': 'true'}, children);
      if (kind === 'connector') return box([h('rect', {key: 'a', x: 8, y: 22, width: 34, height: 28, rx: 6, fill: 'none', stroke: g, strokeWidth: 2}), h('path', {key: 'b', d: 'M42 36 H60 M70 36 H78', stroke: c, strokeWidth: 2.4, strokeLinecap: 'round'}), h('circle', {key: 'c', cx: 65, cy: 36, r: 5, fill: c}),
        h('rect', {key: 'd', x: 78, y: 18, width: 34, height: 36, rx: 6, fill: 'none', stroke: g, strokeWidth: 2}), [0, 1, 2].map((i) => h('rect', {key: 'r' + i, x: 84, y: 25 + i * 9, width: 22, height: 4, rx: 2, fill: l}))]);
      if (kind === 'file') return box([h('path', {key: 'a', d: 'M40 8 H70 L84 22 V64 H40 Z', fill: '#fff', stroke: g, strokeWidth: 2}), h('path', {key: 'b', d: 'M70 8 V22 H84', fill: 'none', stroke: g, strokeWidth: 2}),
        [0, 1, 2, 3].map((i) => h('rect', {key: 'r' + i, x: 47, y: 30 + i * 8, width: 30, height: 4, rx: 2, fill: i ? l : c}))]);
      if (kind === 'dashboard') return box([[[6, 6, 34, 18], [44, 6, 34, 18], [82, 6, 32, 18]].map(([x, y, w, hh], i) => h('rect', {key: 'k' + i, x, y, width: w, height: hh, rx: 4, fill: '#fff', stroke: l})),
        h('rect', {key: 'p', x: 6, y: 28, width: 66, height: 38, rx: 4, fill: '#fff', stroke: l}), [0, 1, 2, 3, 4].map((i) => h('rect', {key: 'b' + i, x: 12 + i * 12, y: 58 - (i % 3 + 1) * 8, width: 8, height: (i % 3 + 1) * 8, fill: c, opacity: 0.8})),
        h('rect', {key: 'q', x: 76, y: 28, width: 38, height: 38, rx: 4, fill: '#fff', stroke: l}), h('circle', {key: 'd', cx: 95, cy: 47, r: 12, fill: 'none', stroke: c, strokeWidth: 5, strokeDasharray: '45 30'})]);
      if (kind === 'analysis') return box([h('rect', {key: 'p', x: 30, y: 4, width: 60, height: 64, rx: 4, fill: '#fff', stroke: l}), h('rect', {key: 'h', x: 36, y: 10, width: 34, height: 5, rx: 2, fill: '#555'}),
        [0, 1].map((i) => h('rect', {key: 't' + i, x: 36, y: 19 + i * 6, width: 48 - i * 10, height: 3, rx: 1.5, fill: g})), h('path', {key: 'c', d: 'M36 50 L46 42 L56 46 L66 34 L84 30', fill: 'none', stroke: c, strokeWidth: 2.2}),
        [0, 1].map((i) => h('rect', {key: 'u' + i, x: 36, y: 56 + i * 6, width: 48 - i * 14, height: 3, rx: 1.5, fill: g}))]);
      if (kind === 'scrolly') return box([[0, 1, 2].map((i) => h('rect', {key: 's' + i, x: 8, y: 8 + i * 20, width: 40, height: 15, rx: 3, fill: '#fff', stroke: i === 1 ? c : l})),
        h('rect', {key: 'f', x: 56, y: 12, width: 58, height: 48, rx: 4, fill: '#fff', stroke: l}), [0, 1, 2, 3].map((i) => h('rect', {key: 'b' + i, x: 63 + i * 12, y: 52 - (i + 1) * 8, width: 8, height: (i + 1) * 8, fill: c, opacity: i === 2 ? 1 : 0.35}))]);
      return box([h('rect', {key: 'p', x: 38, y: 2, width: 44, height: 68, rx: 4, fill: '#fff', stroke: l}), h('rect', {key: 't', x: 38, y: 2, width: 44, height: 3, fill: c}), h('rect', {key: 'h', x: 43, y: 10, width: 30, height: 5, rx: 2, fill: '#555'}),
        [0, 1, 2].map((i) => h('rect', {key: 'b' + i, x: 46 + i * 10, y: 52 - (i + 1) * 9, width: 7, height: (i + 1) * 9, fill: c})), h('rect', {key: 'k', x: 43, y: 58, width: 34, height: 3, rx: 1.5, fill: g})]);
    }
    // A heading or Markdown field of a section or a step: it keeps what the person types and
    // saves when they leave it (the agent's changes show when the field is not being edited).
    function DataField({value, onSave, placeholder, heading = false, wrap = false, disabled = false, label}) {
      const [text, setText] = useState(value || '');
      const [focus, setFocus] = useState(false);
      const ref = useRef(null);
      useEffect(() => { if (!focus) setText(value || ''); }, [value, focus]);
      const multi = !heading || wrap;
      useEffect(() => { const el = ref.current; if (el && multi) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } }, [text, multi]);
      const props = {ref, value: text, placeholder, disabled, 'aria-label': label || placeholder, className: heading ? 'vxk-h' : 'vxk-t',
        onFocus: () => setFocus(true), onChange: (e) => setText(e.target.value),
        onBlur: () => { setFocus(false); if (text !== (value || '')) onSave(text); }};
      if (!heading) return h('textarea', {...props, rows: 1});
      const enter = {onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }};
      return wrap ? h('textarea', {...props, ...enter, rows: 1, style: {resize: 'none', overflow: 'hidden'}}) : h('input', {...props, ...enter});
    }

    function DataEditor({id, onClose, embedded = false}) {
      ensureDataStyle();
      const [state, setState] = useState(null); // {artifact, data, results, svgs, comments, stamp, sessionId}
      const [error, setError] = useState('');
      const [tab, setTab] = useState('dash');
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [editing, setEditingW] = useState(null); // widget id in the edit panel
      const [draftW, setDraftW] = useState(null); // the widget being edited, as typed
      const [panel, setPanel] = useState(null); // 'comments' | 'add-data'
      const [draft, setDraft] = useState(null); // {widgetId} a new comment
      const [active, setActive] = useState(null);
      const [askOpen, setAskOpen] = useState(false); // the Ask bar
      const [askWidget, setAskWidget] = useState(null); // the widget the Ask bar is about
      const [skipped, setSkipped] = useState(false); // past "Where do your numbers come from?"
      const [byHand, setByHand] = useState(false); // pick a format without asking the agent
      const [activeStep, setActiveStep] = useState(null); // the scrollyteller step in view
      const askRef = useRef(null);
      const pickRef = useRef(null);
      const scrollRef = useRef(null);
      // The scrollyteller's sticky chart follows the step in the middle of the editor.
      const stepKey = state?.data?.layout === 'scrolly' && tab === 'dash' ? (state.data.steps || []).map((st) => st.id).join(',') : '';
      useEffect(() => {
        const root = scrollRef.current;
        if (!stepKey || !root || typeof IntersectionObserver === 'undefined') return undefined;
        const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) setActiveStep(e.target.getAttribute('data-step')); }, {root, rootMargin: '-45% 0px -45% 0px'});
        root.querySelectorAll('[data-step]').forEach((el) => io.observe(el));
        return () => io.disconnect();
      }, [stepKey]);
      const [waiting, setWaiting] = useState(null);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, data, results, svgs}
      const [sharing, setSharing] = useState(false);
      const [chipPop, setChipPop] = useState(null); // filter id, or 'new'
      const [dsShown, setDsShown] = useState(null);
      const [dataPage, setDataPage] = useState(0);
      const [dropping, setDropping] = useState(false);
      const [paste, setPaste] = useState({name: '', csv: '', mode: 'new'});
      const stampRef = useRef(null);
      const busy = useRef(0);
      const timer = useRef(null);
      const fileRef = useRef(null);

      // The connector card opens the Ask bar with a sentence to complete: the shared AskBar has
      // no initial text, so it is typed into its field here, "<describe>" selected.
      const prefill = useRef('');
      useEffect(() => {
        if (!askOpen || !prefill.current) return;
        const el = askRef.current?.querySelector('textarea');
        if (!el) return;
        const text = prefill.current; prefill.current = '';
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, text);
        el.dispatchEvent(new Event('input', {bubbles: true}));
        const at = text.indexOf('<describe>');
        el.focus();
        if (at >= 0) el.setSelectionRange(at, at + '<describe>'.length);
      }, [askOpen]);
      const openAsk = (widgetId = null, text = '') => { prefill.current = text; setAskWidget(widgetId); setAskOpen(true); };

      const adopt = (d) => { stampRef.current = d.stamp; setState((s) => ({...(s || {}), ...d})); };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError('');
        get('/data?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      // Read again every 2.5 s: the agent's edits and replies show while the person works.
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || busy.current || timer.current || !stampRef.current) return;
          try {
            const d = await get('/data?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (live && !d.same && !busy.current && !timer.current) adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);

      const send = async (ops, extra = {}) => {
        busy.current++; setSaving('Saving\u2026');
        try {
          const d = await post('/data/ops', {id, ops, ...extra});
          adopt(d); setSaving('Saved'); return d;
        } catch (e) { setError(e.message); setSaving(''); return null; } finally { busy.current--; }
      };
      // The edit panel saves as the person types, half a second after the last change.
      const pendingOp = useRef(null);
      const flushEdit = async () => { clearTimeout(timer.current); timer.current = null; const op = pendingOp.current; pendingOp.current = null; if (op) await send([op]); };
      const editField = (patch) => {
        if (!draftW) return;
        setDraftW({...draftW, ...patch});
        pendingOp.current = {...(pendingOp.current || {}), ...patch, op: 'update_widget', widget: draftW.id};
        setSaving('Editing\u2026');
        clearTimeout(timer.current); timer.current = setTimeout(() => { void flushEdit(); }, 500);
      };
      useEffect(() => () => { clearTimeout(timer.current); if (pendingOp.current) post('/data/ops', {id, ops: [pendingOp.current]}).catch(() => {}); }, [id]);
      const openEdit = async (wid) => { await flushEdit(); setEditingW(wid); setDraftW(wid ? structuredClone(state.data.widgets.find((w) => w.id === wid)) : null); setPanel(null); };

      // ------------------------------------------------------------ datasets
      const readFile = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsText(file); });
      const addCsv = async (name, csv, mode = 'new', target = null) => {
        if (!csv.trim()) { setError('Paste or drop CSV text first.'); return; }
        const op = mode === 'new' ? {op: 'add_dataset', name: name || 'Data', csv} : {op: mode === 'append' ? 'append_rows' : 'replace_rows', dataset: target, csv};
        const d = await send([op]);
        if (!d) return;
        setPanel(null); setPaste({name: '', csv: '', mode: 'new'});
        const ds = mode === 'new' ? d.data.datasets.at(-1) : d.data.datasets.find((x) => x.id === target);
        setDsShown(ds?.id ?? null);
      };
      // A starting dashboard from a dataset: a KPI, a first chart and the table, for the person to change.
      const starterOps = (ds) => {
        const num = ds.columns.find((c) => c.type === 'number'), cat = ds.columns.find((c) => c.type === 'date') ?? ds.columns.find((c) => c.type === 'text');
        const ops = [{op: 'add_widget', kind: 'kpi', dataset: ds.id, y: num ? [num.name] : [], agg: num ? 'sum' : 'count'}];
        if (cat) ops.push({op: 'add_widget', kind: cat.type === 'date' ? 'line' : 'bar', dataset: ds.id, x: cat.name, y: num ? [num.name] : [], agg: num ? 'sum' : 'count', w: 3});
        ops.push({op: 'add_widget', kind: 'table', dataset: ds.id});
        return ops;
      };
      // A file (CSV, TSV, Excel, JSON) becomes datasets on the server (POST /data/source).
      const importFile = async (file) => {
        if (!file) return;
        busy.current++; setSaving('Importing ' + file.name + '\u2026');
        try {
          const base64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(r.error); r.readAsDataURL(file); });
          const d = await post('/data/source', {id, filename: file.name, base64});
          adopt(d); setSaving('Imported'); setPanel(null);
          if (d.added?.length) setDsShown(d.added[0]);
        } catch (err) { setError(err?.message || 'Could not import the file.'); setSaving(''); } finally { busy.current--; }
      };
      const onDrop = async (e) => {
        e.preventDefault(); setDropping(false);
        await importFile(e.dataTransfer?.files?.[0]);
      };
      // The format the person picked; with data, the agent builds it unless they build it by hand.
      const pickFormat = async (layout) => {
        const ds = state.data.datasets;
        const build = Boolean(ds.length) && !byHand;
        busy.current++;
        try {
          const d = await post('/data/format', {id, format: layout, build});
          adopt(d); setTab('dash');
          if (d.asked) { setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId})); stampRef.current = null; }
          else if (layout === 'dashboard' && ds.length && !d.data.widgets.length) await send(starterOps(ds[0]));
          else if (!ds.length) openAsk(null, CONNECTOR_PROMPT);
        } catch (e) { setError(e.message); } finally { busy.current--; }
      };

      // ------------------------------------------------------------ widgets
      // Where a new chart goes in the long-form layouts: the last section, or the step in view.
      const placeFor = () => {
        const dd = state.data;
        if (dd.layout === 'analysis' && dd.sections.length) return {section: dd.sections.at(-1).id};
        if (dd.layout === 'scrolly' && dd.steps.length) { const st = dd.steps.find((x) => x.id === activeStep) ?? dd.steps.at(-1); return st.widget ? {} : {step: st.id}; }
        return {};
      };
      const addWidget = async (kind = 'bar', place = placeFor()) => {
        const ds = state.data.datasets.find((d) => d.id === dsShown) ?? state.data.datasets[0];
        if (!ds && kind !== 'text') { setPanel('add-data'); return; }
        const num = ds?.columns.find((c) => c.type === 'number'), cat = ds?.columns.find((c) => c.type !== 'number');
        const d = await send([{op: 'add_widget', kind, dataset: ds?.id, x: cat?.name, y: num ? [num.name] : [], agg: num ? 'sum' : 'count', ...(kind === 'text' ? {text: '## Notes\nWrite what this dashboard shows.'} : {}), ...place}]);
        if (d) { const w = d.data.widgets.at(-1); setEditingW(w.id); setDraftW(structuredClone(w)); setTab('dash'); }
      };
      const moveWidget = (wid, delta) => {
        const list = state.data.widgets; const i = list.findIndex((w) => w.id === wid); const j = i + delta;
        if (i < 0 || j < 0 || j >= list.length) return;
        void send([{op: 'move_widget', widget: wid, to: j}]);
      };
      const removeWidget = (wid) => { if (editing === wid) { setEditingW(null); setDraftW(null); } void send([{op: 'delete_widget', widget: wid}]); };
      const duplicate = (w) => { const {id: _x, ...rest} = w; void send([{op: 'add_widget', ...rest, after: w.id}]); };

      // ------------------------------------------------------------ filters
      const setFilters = (filters) => send([{op: 'set_filters', filters}]);
      const valuesOf = (dsId, column) => {
        const ds = state.data.datasets.find((d) => d.id === dsId); if (!ds) return [];
        const i = ds.columns.findIndex((c) => c.name === column); if (i < 0) return [];
        const seen = new Set(); for (const r of ds.rows) { const v = r[i] === null || r[i] === undefined ? '' : String(r[i]); if (v) seen.add(v); if (seen.size > 200) break; }
        return [...seen].sort();
      };

      // ------------------------------------------------------------ comments, ask
      const commentAct = async (input) => {
        try {
          const d = await post('/data/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments}));
          stampRef.current = null;
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return true;
        } catch (e) { setError(e.message); return false; }
      };
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, waiting]);
      useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);
      // The Ask bar's send: the agent gets the widget it is about, if any. Errors show in the bar.
      const askAgent = async (text) => {
        await flushEdit();
        const d = await post('/data/ask', {id, text, widgetId: askWidget || undefined});
        setAskOpen(false); setAskWidget(null); setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId})); stampRef.current = null;
      };

      // ------------------------------------------------------------ versions
      const showVersion = async (number) => {
        setHistory(false);
        if (!number || number === state.artifact.version) { setPreview(null); return; }
        try { const d = await get('/data/version?id=' + encodeURIComponent(id) + '&version=' + number); setPreview({number, data: d.data, results: d.results, svgs: d.svgs}); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flushEdit(); await post('/data/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; adopt(await get('/data?id=' + encodeURIComponent(id))); } catch (e) { setError(e.message); }
      };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Data', type: 'data', label: 'Data'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.data) return h(ArtifactShell, {onClose, embedded, title: 'Data', type: 'data', label: 'Data'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const shown = preview || state;
      const data = shown.data;
      const canEdit = !preview;
      const comments = state.comments || [];
      const openCount = (wid) => comments.filter((c) => !c.resolved && c.blockId === wid).length;

      // ------------------------------------------------------------ the dashboard
      const chips = h('div', {className: 'vxk-filters', 'data-testid': 'data-filters'},
        data.filters.map((f) => {
          const on = f.values.length > 0;
          return h('span', {key: f.id, style: {position: 'relative'}},
            h('button', {type: 'button', className: 'vxk-chip' + (on ? ' on' : ''), disabled: !canEdit, onClick: () => setChipPop(chipPop === f.id ? null : f.id)}, h('b', null, f.column), on ? (f.values.length === 1 ? f.values[0] : f.values.length + ' selected') : 'All', ' \u25be'),
            chipPop === f.id ? h('div', {className: 'vxk-pop', role: 'dialog', 'aria-label': 'Filter ' + f.column},
              h('label', null, h('input', {type: 'checkbox', checked: !on, onChange: () => setFilters(data.filters.map((x) => x.id === f.id ? {...x, values: []} : x))}), 'All'),
              valuesOf(f.dataset, f.column).map((v) => h('label', {key: v}, h('input', {type: 'checkbox', checked: f.values.includes(v), onChange: (e) => setFilters(data.filters.map((x) => x.id === f.id ? {...x, values: e.target.checked ? [...x.values, v] : x.values.filter((y) => y !== v)} : x))}), v)),
              h('div', {style: {display: 'flex', gap: 6, marginTop: 6}},
                h('button', {type: 'button', className: 'vxa-btn', style: {height: 26, fontSize: 12}, onClick: () => { setChipPop(null); void setFilters(data.filters.filter((x) => x.id !== f.id)); }}, 'Remove filter'),
                h('button', {type: 'button', className: 'vxa-btn', style: {height: 26, fontSize: 12}, onClick: () => setChipPop(null)}, 'Done'))) : null);
        }),
        canEdit && data.datasets.length ? h('span', {style: {position: 'relative'}},
          h('button', {type: 'button', className: 'vxk-chip add', onClick: () => setChipPop(chipPop === 'new' ? null : 'new'), 'data-testid': 'data-add-filter'}, '+ Filter'),
          chipPop === 'new' ? h('div', {className: 'vxk-pop', role: 'dialog', 'aria-label': 'New filter'},
            h('div', {style: {fontSize: 12, color: '#8a8f98'}}, 'Filter the whole dashboard by a column'),
            data.datasets.map((ds) => h('div', {key: ds.id}, h('div', {style: {fontWeight: 600, marginTop: 6}}, ds.name),
              ds.columns.filter((c) => c.type !== 'number').map((c) => h('button', {key: c.name, type: 'button', className: 'vxk-chip', style: {margin: '4px 4px 0 0'}, onClick: () => { setChipPop(null); void setFilters([...data.filters, {dataset: ds.id, column: c.name, values: []}]); }}, c.name))))) : null) : null);

      // A widget card: on the dashboard grid, or full width in a section, a step or a short (long).
      const card = (w, opt = {}) => {
        const r = shown.results?.[w.id];
        const n = openCount(w.id);
        const style = opt.long ? {height: w.kind === 'kpi' ? 'auto' : (opt.height || (w.kind === 'table' ? 380 : 340)), minHeight: w.kind === 'kpi' ? 110 : 160}
          : {gridColumn: 'span ' + w.w, height: w.kind === 'kpi' && w.h === 1 ? 'auto' : 150 * w.h + 12 * (w.h - 1), minHeight: w.kind === 'kpi' ? 110 : 140};
        return h('section', {key: w.id, className: 'vxk-card' + (w.kind === 'kpi' ? ' k' : '') + (editing === w.id ? ' sel' : ''), style, 'data-testid': 'data-widget', 'data-widget': w.id},
          h('h3', null, h('span', {title: r?.title || w.title}, r?.title || w.title || '\u00a0'),
            n ? h('button', {type: 'button', className: 'vxk-badge', title: 'Comments', onClick: () => { setPanel('comments'); setActive(comments.find((c) => !c.resolved && c.blockId === w.id)?.id ?? null); }}, '\ud83d\udcac ' + n) : null,
            canEdit ? h('span', {className: 'vxk-tools'},
              h('button', {type: 'button', title: 'Edit widget', 'aria-label': 'Edit widget', onClick: () => openEdit(editing === w.id ? null : w.id)}, '\u270e'),
              h('button', {type: 'button', title: 'Comment', 'aria-label': 'Comment', onClick: () => { setDraft({widgetId: w.id}); setPanel('comments'); }}, '\ud83d\udcac'),
              h('button', {type: 'button', title: 'Ask the agent about this widget', 'aria-label': 'Ask about this widget', onClick: () => openAsk(w.id)}, '\u2726'),
              opt.onRemove ? h('button', {type: 'button', title: 'Take it out of here (the chart stays in the pool)', 'aria-label': 'Take out', onClick: opt.onRemove}, '\u2212') : null,
              opt.long ? null : h('button', {type: 'button', title: 'Move earlier', 'aria-label': 'Move earlier', onClick: () => moveWidget(w.id, -1)}, '\u2190'),
              opt.long ? null : h('button', {type: 'button', title: 'Move later', 'aria-label': 'Move later', onClick: () => moveWidget(w.id, 1)}, '\u2192'),
              h('button', {type: 'button', title: 'Duplicate', 'aria-label': 'Duplicate', onClick: () => duplicate(w)}, '\u29c9'),
              h('button', {type: 'button', title: 'Delete', 'aria-label': 'Delete widget', onClick: () => { if (window.confirm('Delete this widget?')) removeWidget(w.id); }}, '\u2715')) : null),
          h('div', {className: 'vxk-body'}, h(WidgetBody, {w, r, svg: shown.svgs?.[w.id]})));
      };

      const layout = data.layout || '';
      const byIdW = new Map(data.widgets.map((w) => [w.id, w]));
      const wTitle = (w) => shown.results?.[w.id]?.title || w.title || w.kind;
      const noWidgets = h('div', {className: 'vxk-empty'}, h('b', null, 'No charts yet'), data.datasets.length ? 'Add a chart, a KPI or a table from the bar, or ask the agent.' : 'Bring your numbers first: import a file, paste data or ask the agent to read them from a connector.',
        h('div', null, data.datasets.length ? h('button', {type: 'button', className: 'vxa-btn primary', onClick: () => addWidget('bar')}, '+ Chart') : h('button', {type: 'button', className: 'vxa-btn primary', onClick: () => pickRef.current?.click()}, 'Import a file'),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => openAsk(null, data.datasets.length ? '' : CONNECTOR_PROMPT)}, '\u2726 Ask the agent')));
      const dashboard = h('div', {className: 'vxk-wrap'},
        chips,
        data.widgets.length ? h('div', {className: 'vxk-grid', 'data-testid': 'data-grid'}, data.widgets.map((w) => card(w))) : noWidgets);

      // ------------------------------------------------------------ the start: source, then format
      const stage = !layout && !data.widgets.length && canEdit ? (!data.datasets.length && !skipped ? 'source' : 'format') : null;
      const fileInput = h('input', {ref: pickRef, type: 'file', accept: '.csv,.tsv,.txt,.xlsx,.xlsm,.json,text/csv', hidden: true, 'data-testid': 'data-file', onChange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; void importFile(f); }});
      const opt = (key, ill, title, line, onClick) => h('button', {key, type: 'button', className: 'vxk-opt', 'data-testid': 'data-opt-' + key, onClick}, h('div', {className: 'ill'}, h(DataIll, {kind: ill})), h('b', null, title), h('span', null, line));
      const start = stage === 'source' ? h('div', {className: 'vxk-start', 'data-testid': 'data-start'},
        h('div', {className: 'vxk-tipbox'}, h(TipStage, {type: 'data'})),
        h('h2', null, 'Where do your numbers come from?'),
        h('div', {className: 'vxk-cards'},
          opt('connector', 'connector', 'Use a connector', 'The agent reads them through your connected apps and builds the data.', () => openAsk(null, CONNECTOR_PROMPT)),
          opt('file', 'file', 'Import a file', 'CSV, TSV or Excel (.xlsx). You can also drop it here.', () => pickRef.current?.click())),
        h('div', {className: 'vxk-links'},
          h('button', {type: 'button', 'data-testid': 'data-paste-link', onClick: () => { setPaste({name: '', csv: '', mode: 'new'}); setPanel('add-data'); }}, 'Paste data'),
          h('button', {type: 'button', 'data-testid': 'data-skip', onClick: () => setSkipped(true)}, 'Skip for now')),
        h('div', {className: 'vxk-ds-pick'}, h(DesignSystemPicker, {id})))
        : stage === 'format' ? h('div', {className: 'vxk-start', 'data-testid': 'data-formats'},
          h('h2', {style: {marginTop: 40}}, 'Nothing here yet. Choose a format'),
          h('div', {className: 'lead'}, !data.datasets.length ? 'Pick a format, then bring your numbers.' : byHand ? 'You build it: pick a format, then add charts from the bar.' : 'The agent builds it from ' + data.datasets.map((d) => d.name).join(', ') + '.'),
          h('div', {className: 'vxk-cards four'}, DATA_LAYOUTS.map(([k, label, line]) => opt(k, k, label, line, () => pickFormat(k)))),
          h('div', {className: 'vxk-links'},
            data.datasets.length ? h('button', {type: 'button', 'data-testid': 'data-by-hand', onClick: () => setByHand((v) => !v)}, byHand ? 'Let the agent build it' : 'Build it myself instead')
              : h('button', {type: 'button', onClick: () => setSkipped(false)}, 'Back to the data')),
          h('div', {className: 'vxk-ds-pick'}, h(DesignSystemPicker, {id})))
          : null;

      // ------------------------------------------------------------ the long-form layouts
      const blockTools = (kind, list, i, x) => canEdit ? h('span', {className: 'vxk-tools'},
        h('button', {type: 'button', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onClick: () => send([{op: 'move_' + kind, [kind]: x.id, to: i - 1}])}, '\u2191'),
        h('button', {type: 'button', title: 'Move down', 'aria-label': 'Move down', disabled: i === list.length - 1, onClick: () => send([{op: 'move_' + kind, [kind]: x.id, to: i + 1}])}, '\u2193'),
        h('button', {type: 'button', title: 'Delete', 'aria-label': 'Delete ' + kind, onClick: () => { if (window.confirm('Delete this ' + kind + '? Its charts stay in the pool.')) void send([{op: 'delete_' + kind, [kind]: x.id}]); }}, '\u2715')) : null;
      const chartPicker = (value, exclude, onPick, place, none) => canEdit ? h('select', {value: value || '', 'aria-label': 'Chart', onChange: (e) => { const v = e.target.value; if (v === '+new') void addWidget('bar', place); else onPick(v); }},
        h('option', {value: ''}, none), data.widgets.filter((w) => !exclude.includes(w.id) || w.id === value).map((w) => h('option', {key: w.id, value: w.id}, wTitle(w))), h('option', {value: '+new'}, 'New chart\u2026')) : null;
      const intro = h(DataField, {value: data.intro, disabled: !canEdit, placeholder: 'Introduction: what this shows and why it matters', label: 'Introduction', onSave: (t) => send([{op: 'set_intro', text: t}])});
      const analysis = h('div', {className: 'vxk-doc', 'data-testid': 'data-analysis'},
        chips, intro,
        data.sections.map((sec, i) => h('section', {key: sec.id, className: 'vxk-blk', 'data-testid': 'data-section'},
          blockTools('section', data.sections, i, sec),
          h(DataField, {heading: true, disabled: !canEdit, value: sec.heading, placeholder: 'Section heading', onSave: (t) => send([{op: 'update_section', section: sec.id, heading: t}])}),
          h(DataField, {disabled: !canEdit, value: sec.text, placeholder: 'What the numbers say (Markdown)', onSave: (t) => send([{op: 'update_section', section: sec.id, text: t}])}),
          sec.widgets.map((wid) => byIdW.get(wid) ? card(byIdW.get(wid), {long: true, onRemove: () => send([{op: 'update_section', section: sec.id, widgets: sec.widgets.filter((x) => x !== wid)}])}) : null),
          canEdit && sec.widgets.length < 6 ? h('div', {className: 'vxk-addrow'}, chartPicker('', sec.widgets, (v) => v && send([{op: 'update_section', section: sec.id, widgets: [...sec.widgets, v]}]), {section: sec.id}, '+ Add a chart')) : null)),
        canEdit ? h('div', {className: 'vxk-addrow'}, h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'data-add-section', onClick: () => send([{op: 'add_section', heading: '', text: ''}])}, '+ Section')) : null,
        !data.widgets.length && !data.sections.length ? noWidgets : null);
      let cur = '';
      const stepShows = data.steps.map((st) => (cur = st.widget || cur));
      const activeIdx = Math.max(0, data.steps.findIndex((st) => st.id === activeStep));
      const stuck = byIdW.get(stepShows[activeIdx]);
      const scrolly = h('div', {className: 'vxk-scrolly', 'data-testid': 'data-scrolly'},
        h('div', {className: 'vxk-steps'},
          chips, intro,
          data.steps.map((st, i) => h('section', {key: st.id, className: 'vxk-blk' + (i === activeIdx ? ' on' : ''), 'data-step': st.id, 'data-testid': 'data-step', onFocusCapture: () => setActiveStep(st.id), onClick: () => setActiveStep(st.id)},
            blockTools('step', data.steps, i, st),
            h(DataField, {heading: true, disabled: !canEdit, value: st.heading, placeholder: 'Step ' + (i + 1), onSave: (t) => send([{op: 'update_step', step: st.id, heading: t}])}),
            h(DataField, {disabled: !canEdit, value: st.text, placeholder: 'One point, told in a few sentences', onSave: (t) => send([{op: 'update_step', step: st.id, text: t}])}),
            canEdit ? h('div', {className: 'vxk-addrow'}, chartPicker(st.widget, [], (v) => send([{op: 'update_step', step: st.id, widget: v}]), {step: st.id}, i ? 'Keep the chart before' : 'No chart')) : null)),
          canEdit ? h('div', {className: 'vxk-addrow'}, h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'data-add-step', onClick: () => send([{op: 'add_step', heading: '', text: ''}])}, '+ Step')) : null,
          !data.widgets.length && !data.steps.length ? noWidgets : null),
        h('div', {className: 'vxk-stick'}, stuck ? card(stuck, {long: true, height: '100%'}) : h('div', {className: 'vxk-empty', style: {width: '100%'}}, 'The chart of the step in view sticks here.')));
      const sh = data.short || {};
      const shortW = byIdW.get(sh.widget);
      const shortView = h('div', {className: 'vxk-shortwrap', 'data-testid': 'data-short'},
        h('div', null,
          h('div', {className: 'vxk-short', style: state.palette?.[0] ? {'--vxk-accent': state.palette[0]} : undefined},
            h(DataField, {heading: true, wrap: true, disabled: !canEdit, value: sh.headline, placeholder: 'Headline: the finding', onSave: (t) => send([{op: 'set_short', headline: t}])}),
            h('div', {className: 'chart'}, shortW ? h(WidgetBody, {w: shortW, r: shown.results?.[shortW.id], svg: shown.svgs?.[shortW.id]}) : h('div', {className: 'vxk-sub', style: {alignSelf: 'center', textAlign: 'center'}}, 'Pick the chart below.')),
            h('div', {className: 'take'}, h(DataField, {heading: true, wrap: true, disabled: !canEdit, value: sh.takeaway, placeholder: 'The one-line takeaway', onSave: (t) => send([{op: 'set_short', takeaway: t}])})),
            h('div', {className: 'src'}, h(DataField, {heading: true, disabled: !canEdit, value: sh.source, placeholder: 'Source', onSave: (t) => send([{op: 'set_short', source: t}])}))),
          canEdit ? h('div', {className: 'vxk-addrow', style: {justifyContent: 'center'}}, chartPicker(sh.widget, [], (v) => send([{op: 'set_short', widget: v}]), {}, 'Choose the chart'),
            shortW ? h('button', {type: 'button', className: 'vxa-btn', style: {height: 28}, onClick: () => openEdit(shortW.id)}, 'Edit the chart') : null) : null));
      const mainView = stage ? start : layout === 'analysis' ? analysis : layout === 'scrolly' ? scrolly : layout === 'short' ? shortView : dashboard;

      // ------------------------------------------------------------ the Data tab
      const ds = data.datasets.find((d) => d.id === dsShown) ?? data.datasets[0];
      const PAGE = 50;
      const dataTab = h('div', {className: 'vxk-wrap'},
        h('div', {className: 'vxk-ds'},
          data.datasets.map((d) => h('button', {key: d.id, type: 'button', className: 'vxk-chip' + (d === ds ? ' on' : ''), onClick: () => { setDsShown(d.id); setDataPage(0); }}, h('b', null, d.name), d.rows.length + ' rows')),
          canEdit ? h('button', {type: 'button', className: 'vxk-chip add', onClick: () => setPanel('add-data')}, '+ Add data') : null,
          ds && canEdit ? h('span', {style: {flex: 1}}) : null,
          ds && canEdit ? h('button', {type: 'button', className: 'vxa-btn', style: {height: 28}, onClick: () => { const name = window.prompt('Dataset name', ds.name); if (name && name.trim()) void send([{op: 'rename_dataset', dataset: ds.id, name: name.trim()}]); }}, 'Rename') : null,
          ds && canEdit ? h('button', {type: 'button', className: 'vxa-btn', style: {height: 28}, onClick: () => { setPaste({name: ds.name, csv: '', mode: 'replace'}); setPanel('add-data'); }}, 'Replace or append rows') : null,
          ds && canEdit ? h('button', {type: 'button', className: 'vxa-btn', style: {height: 28, color: '#c0392b'}, onClick: () => { if (window.confirm('Delete the dataset "' + ds.name + '"? Widgets that use it show an error.')) void send([{op: 'delete_dataset', dataset: ds.id}]); }}, 'Delete') : null),
        ds ? h('div', {className: 'vxk-dtable', 'data-testid': 'data-table'}, h('table', null,
          h('thead', null, h('tr', null, h('th', null, '#'), ds.columns.map((c) => h('th', {key: c.name}, c.name,
            h('select', {value: c.type, disabled: !canEdit, 'aria-label': 'Type of ' + c.name, onChange: (e) => send([{op: 'set_column_type', dataset: ds.id, column: c.name, type: e.target.value}])}, ['number', 'text', 'date'].map((t) => h('option', {key: t, value: t}, t))))))),
          h('tbody', null, ds.rows.slice(dataPage * PAGE, dataPage * PAGE + PAGE).map((row, k) => h('tr', {key: k}, h('td', {className: 'i'}, dataPage * PAGE + k + 1), row.map((v, i) => h('td', {key: i, className: ds.columns[i].type === 'number' ? 'n' : ''}, v === null ? '' : ds.columns[i].type === 'number' ? dataFmt(v) : String(v)))))))) : h('div', {className: 'vxk-empty'}, h('b', null, 'No data yet'), 'Paste CSV text or drop a CSV file.'),
        ds && ds.rows.length > PAGE ? h('div', {className: 'vxk-pager'}, h('span', null, (dataPage * PAGE + 1) + '-' + Math.min(ds.rows.length, dataPage * PAGE + PAGE) + ' of ' + ds.rows.length),
          h('button', {type: 'button', disabled: dataPage === 0, onClick: () => setDataPage(dataPage - 1)}, '\u2039'),
          h('button', {type: 'button', disabled: (dataPage + 1) * PAGE >= ds.rows.length, onClick: () => setDataPage(dataPage + 1)}, '\u203a')) : null);

      // ------------------------------------------------------------ side panels
      let side = null;
      if (draftW && editing && canEdit) {
        const w = draftW;
        const wds = data.datasets.find((d) => d.id === w.dataset);
        const cols = wds?.columns ?? [];
        const colSelect = (value, onChange, label, filter = () => true, none = 'None') => h('select', {value: value || '', 'aria-label': label, onChange: (e) => onChange(e.target.value)}, h('option', {value: ''}, none), cols.filter(filter).map((c) => h('option', {key: c.name, value: c.name}, c.name + ' (' + c.type + ')')));
        side = h('div', {className: 'vxk-panel', role: 'dialog', 'aria-label': 'Edit widget', 'data-testid': 'data-edit'},
          h('h4', null, h('span', null, 'Edit widget'), h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close', onClick: () => openEdit(null)}, h(Close))),
          h('label', null, 'Title'), h('input', {value: w.title || '', placeholder: shown.results?.[w.id]?.title || 'Title', onChange: (e) => editField({title: e.target.value})}),
          h('label', null, 'Kind'), h('div', {className: 'vxk-kinds'}, DATA_KINDS.map(([k, label]) => h('button', {key: k, type: 'button', 'aria-pressed': w.kind === k, onClick: () => editField({kind: k})}, label))),
          w.kind === 'text' ? [h('label', {key: 'l'}, 'Text (Markdown)'), h('textarea', {key: 't', value: w.text || '', onChange: (e) => editField({text: e.target.value})})] : [
            h('label', {key: 'dl'}, 'Dataset'), h('select', {key: 'd', value: w.dataset, onChange: (e) => editField({dataset: e.target.value})}, data.datasets.map((d) => h('option', {key: d.id, value: d.id}, d.name))),
            h('label', {key: 'xl'}, w.kind === 'kpi' ? 'Trend by (a date column)' : w.kind === 'table' ? 'Group rows by' : w.kind === 'scatter' ? 'X (a number column)' : 'X axis (categories or dates)'),
            h('div', {key: 'x'}, colSelect(w.x, (v) => editField({x: v}), 'X', w.kind === 'scatter' ? (c) => c.type === 'number' : w.kind === 'kpi' ? (c) => c.type === 'date' : () => true)),
            h('label', {key: 'yl'}, w.kind === 'table' ? 'Columns (none: all)' : w.kind === 'scatter' ? 'Y (a number column)' : 'Values'),
            h('div', {key: 'y', className: 'vxk-checks'}, cols.filter((c) => w.kind === 'table' || c.type === 'number' || w.agg === 'count').map((c) => h('button', {key: c.name, type: 'button', 'aria-pressed': (w.y || []).includes(c.name),
              onClick: () => { const has = (w.y || []).includes(c.name); const single = w.kind === 'kpi' || w.kind === 'scatter' || w.kind === 'pie'; editField({y: has ? w.y.filter((x) => x !== c.name) : single ? [c.name] : [...(w.y || []), c.name]}); }}, c.name))),
            h('div', {key: 'ag', className: 'vxk-row2'},
              h('div', null, h('label', null, 'Aggregation'), h('select', {value: w.agg, onChange: (e) => editField({agg: e.target.value})}, DATA_AGGS.map(([k, l]) => h('option', {key: k, value: k}, l)))),
              h('div', null, h('label', null, 'Format'), h('select', {value: w.format || 'auto', onChange: (e) => editField({format: e.target.value})}, DATA_FORMATS.map(([k, l]) => h('option', {key: k, value: k}, l))))),
            w.kind !== 'kpi' && w.kind !== 'table' ? [h('label', {key: 'gl'}, 'Split into series by'), h('div', {key: 'g'}, colSelect(w.groupBy, (v) => editField({groupBy: v}), 'Group by', (c) => c.type !== 'number'))] : null,
            h('div', {key: 'sl', className: 'vxk-row2'},
              h('div', null, h('label', null, 'Sort'), h('select', {value: w.sort || '', onChange: (e) => editField({sort: e.target.value})}, [['', 'Natural'], ['x', 'X ascending'], ['-x', 'X descending'], ['y', 'Value ascending'], ['-y', 'Value descending']].map(([k, l]) => h('option', {key: k, value: k}, l)))),
              h('div', null, h('label', null, 'Limit'), h('input', {type: 'number', min: 1, max: 1000, value: w.limit ?? '', placeholder: 'Default', onChange: (e) => editField({limit: e.target.value === '' ? null : Number(e.target.value)})}))),
          ],
          h('div', {className: 'vxk-row2'},
            h('div', null, h('label', null, 'Width'), h('select', {value: w.w, onChange: (e) => editField({w: Number(e.target.value)})}, [1, 2, 3, 4].map((n) => h('option', {key: n, value: n}, n + ' of 4')))),
            h('div', null, h('label', null, 'Height'), h('select', {value: w.h, onChange: (e) => editField({h: Number(e.target.value)})}, [1, 2, 3, 4].map((n) => h('option', {key: n, value: n}, n === 1 ? 'Short' : n === 2 ? 'Medium' : n === 3 ? 'Tall' : 'Very tall'))))),
          (w.filter || []).length ? h('div', {className: 'vxk-sub', style: {marginTop: 12}}, 'Widget filter: ' + w.filter.map((f) => f.column + ' ' + f.op + ' ' + (Array.isArray(f.value) ? f.value.join('|') : f.value)).join(', '), ' ', h('button', {type: 'button', className: 'vxa-btn', style: {height: 22, fontSize: 11}, onClick: () => editField({filter: []})}, 'Clear')) : null,
          h('div', {style: {display: 'flex', gap: 6, marginTop: 16}},
            h('button', {type: 'button', className: 'vxa-btn', onClick: () => { setDraft({widgetId: w.id}); setPanel('comments'); setEditingW(null); setDraftW(null); }}, '\ud83d\udcac Comment'),
            h('button', {type: 'button', className: 'vxa-btn', onClick: () => openAsk(w.id)}, '\u2726 Ask'),
            h('span', {style: {flex: 1}}),
            h('button', {type: 'button', className: 'vxa-btn primary', onClick: () => openEdit(null)}, 'Done')));
      } else if (panel === 'add-data' && canEdit) {
        const replacing = paste.mode !== 'new' && ds;
        side = h('div', {className: 'vxk-panel vxk-paste', role: 'dialog', 'aria-label': 'Add data', 'data-testid': 'data-paste'},
          h('h4', null, h('span', null, replacing ? 'Rows of ' + ds.name : 'Add data'), h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close', onClick: () => setPanel(null)}, h(Close))),
          ds ? h('div', {className: 'vxa-seg', style: {marginBottom: 8}}, [['new', 'New dataset'], ['append', 'Append'], ['replace', 'Replace']].map(([k, l]) => h('button', {key: k, type: 'button', 'aria-pressed': paste.mode === k, onClick: () => setPaste({...paste, mode: k})}, l))) : null,
          paste.mode === 'new' ? [h('label', {key: 'l'}, 'Name'), h('input', {key: 'n', value: paste.name, placeholder: 'Data', onChange: (e) => setPaste({...paste, name: e.target.value})})] : null,
          h('label', null, 'CSV (with a header row), or drop a file on the dashboard'),
          h('textarea', {value: paste.csv, placeholder: 'month,region,revenue\n2024-01,North,1200', onChange: (e) => setPaste({...paste, csv: e.target.value}), 'aria-label': 'CSV'}),
          h('div', {style: {display: 'flex', gap: 6, marginTop: 10}},
            h('button', {type: 'button', className: 'vxa-btn', onClick: () => fileRef.current?.click()}, 'Choose file'),
            h('span', {style: {flex: 1}}),
            h('button', {type: 'button', className: 'vxa-btn primary', 'data-testid': 'data-paste-add', onClick: () => addCsv(paste.name, paste.csv, paste.mode, ds?.id)}, paste.mode === 'new' ? 'Add' : paste.mode === 'append' ? 'Append' : 'Replace')),
          h('input', {ref: fileRef, type: 'file', accept: '.csv,.tsv,.txt,.xlsx,.xlsm,.json,text/csv', hidden: true, onChange: async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f && /\.(xlsx|xlsm|json)$/i.test(f.name)) { void importFile(f); return; } if (f) { try { const text = await readFile(f); setPaste((p) => ({...p, csv: text, name: p.name || f.name.replace(/\.[^.]+$/, '')})); } catch (err) { setError(err?.message || 'Could not read the file.'); } } }}));
      } else if (panel === 'comments') {
        const list = comments.filter((c) => !c.resolved || active === c.id);
        const titleOf = (wid) => data.widgets.find((w) => w.id === wid) ? (shown.results?.[wid]?.title || 'Widget') : 'Dashboard';
        side = h('div', {className: 'vxk-panel vxk-comments', role: 'dialog', 'aria-label': 'Comments'},
          h('h4', null, h('span', null, 'Comments'), h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close', onClick: () => { setPanel(null); setDraft(null); }}, h(Close))),
          draft ? h('div', {className: 'vxd-card on', 'data-testid': 'data-comment-draft'}, h('div', {className: 'q'}, 're: ' + titleOf(draft.widgetId)),
            h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', widgetId: draft.widgetId, text})) setDraft(null); }, onCancel: () => setDraft(null)})) : null,
          !list.length && !draft ? h('div', {className: 'vxk-sub'}, 'No open comments. Use \ud83d\udcac on a widget to comment; @Vertex calls the agent.') : null,
          list.map((c) => h('div', {key: c.id, className: 'vxd-card' + (active === c.id ? ' on' : ''), onClick: () => setActive(c.id), 'data-testid': 'data-comment'},
            h('div', {className: 'q'}, 're: ' + (c.quote || titleOf(c.blockId))),
            c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
              h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
              h('p', null, m.text))),
            waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
            c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
              : active === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null)));
      }

      const openComments = comments.filter((c) => !c.resolved).length;
      const bar = canEdit ? h('div', {className: 'vxd-bar', role: 'toolbar', 'aria-label': 'Dashboard', 'data-testid': 'data-bar'},
        h('button', {key: 'w', type: 'button', title: 'Add a chart', 'data-testid': 'data-add-widget', onClick: () => addWidget('bar')}, '\u25a5 Chart'),
        h('button', {key: 'k', type: 'button', title: 'Add a KPI', onClick: () => addWidget('kpi')}, '# KPI'),
        h('button', {key: 't', type: 'button', title: 'Add a table', onClick: () => addWidget('table')}, '\u25a6 Table'),
        layout === 'dashboard' || !layout ? h('button', {key: 'x', type: 'button', title: 'Add text', onClick: () => addWidget('text')}, 'T Text') : null,
        h('button', {key: 'd', type: 'button', title: 'Add data (CSV, Excel, paste)', onClick: () => { setPaste({name: '', csv: '', mode: 'new'}); setPanel('add-data'); setEditingW(null); setDraftW(null); }}, '\u2913 Data'),
        h('span', {key: 'sep', className: 'vxd-sep'}),
        h('button', {key: 'm', type: 'button', title: 'Comments', onClick: () => { setPanel(panel === 'comments' ? null : 'comments'); setEditingW(null); setDraftW(null); }}, '\ud83d\udcac' + (openComments ? ' ' + openComments : '')),
        h(AskButton, {key: 'a', onClick: () => { if (askOpen) { setAskOpen(false); setAskWidget(null); } else openAsk(null); }})) : null;
      const askWidgetTitle = askWidget ? (shown.results?.[askWidget]?.title || 'this widget').slice(0, 40) : '';
      const askBar = canEdit && askOpen ? h('div', {ref: askRef}, h(AskBar, {id, onAsk: askAgent, onClose: () => { setAskOpen(false); setAskWidget(null); },
        placeholder: askWidget ? 'Describe a change to "' + askWidgetTitle + '"' : 'Describe a change'})) : null;
      const working = canEdit && !askOpen ? h('div', {className: 'vxk-working'}, h(WorkingPill, {id})) : null;

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'data', label: 'Data', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : null, data.datasets.length ? data.datasets.map((d) => d.name).join(', ') : null, a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, waiting && !waiting.commentId ? 'Vertex is working\u2026' : saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this dashboard', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'ren', type: 'button', className: 'vxa-btn vxa-wide', title: 'Rename', onClick: () => { const t = window.prompt('Dashboard name', a.title); if (t && t.trim()) void send([], {title: t.trim()}); }}, 'Rename'),
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'data-history', onClick: () => { setHistory((v) => !v); setPanel(null); setDraft(null); void openEdit(null); }}, '\u21ba ' + a.version),
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => { setSharing((v) => !v); setPanel(null); setDraft(null); void openEdit(null); }}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        h('div', {className: 'vxk-main'},
        h('div', {className: 'vxk-tabs', role: 'tablist'},
          h('button', {type: 'button', role: 'tab', 'aria-selected': tab === 'dash', onClick: () => setTab('dash')}, (DATA_LAYOUTS.find(([k]) => k === (layout || 'dashboard')) || DATA_LAYOUTS[0])[1]),
          h('button', {type: 'button', role: 'tab', 'aria-selected': tab === 'data', 'data-testid': 'data-tab', onClick: () => setTab('data')}, 'Data' + (data.datasets.length ? ' (' + data.datasets.length + ')' : '')),
          h('span', {className: 'sp'}),
          layout && canEdit ? h('select', {className: 'vxk-fmt', value: layout, 'aria-label': 'Format', 'data-testid': 'data-format', onChange: (e) => { void post('/data/format', {id, format: e.target.value}).then(adopt, (err) => setError(err.message)); }},
            DATA_LAYOUTS.map(([k, label]) => h('option', {key: k, value: k}, label))) : null,
          h(DesignSystemPicker, {id})),
        preview ? h('div', {className: 'vxa-ask', style: {position: 'sticky', top: 8, margin: '8px 12px', zIndex: 8}},
          h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
          h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
        error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'sticky', top: 8, margin: '8px 12px', zIndex: 8}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
        h('div', {className: 'vxk-scroll', 'data-testid': 'data-page', ref: scrollRef,
          onDragOver: (e) => { if (canEdit && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDropping(true); } },
          onDragLeave: (e) => { if (e.currentTarget === e.target) setDropping(false); },
          onDrop: canEdit ? onDrop : undefined,
          onPaste: (e) => {
            if (!canEdit || panel === 'add-data' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
            const text = e.clipboardData?.getData('text/plain') || '';
            if (text.includes('\n') && /[,;\t]/.test(text.split('\n')[0])) { e.preventDefault(); setPaste({name: '', csv: text, mode: 'new'}); setPanel('add-data'); }
          }},
          tab === 'dash' ? mainView : dataTab,
          fileInput,
          dropping ? h('div', {className: 'vxk-drop'}, 'Drop a CSV or Excel file to add it as a dataset') : null,
          bar),
        working, askBar,
        side));
    }

    // The Artifacts page's card: the first widgets drawn small (data.js dataPreview).
    function DataThumb({item}) {
      const p = item.preview;
      const ws = p?.widgets || [];
      if (!ws.length) return h('div', {className: 'vxk-thumb'}, h('div', {className: 'wide', style: {alignItems: 'center', justifyContent: 'center', color: '#8a8f98', fontSize: 11}}, p?.datasets ? p.datasets + ' dataset' + (p.datasets > 1 ? 's' : '') : 'Empty dashboard'));
      const mini = (w) => {
        if (w.kind === 'kpi') return [h('span', {key: 't'}, w.title), h('b', {key: 'v'}, w.display)];
        if (w.kind === 'table') return [h('span', {key: 't'}, w.title || 'Table'), h('b', {key: 'v'}, w.rows + ' rows')];
        if (w.kind === 'scatter') {
          const pts = w.points || []; if (!pts.length) return null;
          const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
          const X = (v) => (v - Math.min(...xs)) / ((Math.max(...xs) - Math.min(...xs)) || 1) * 96 + 2, Y = (v) => 38 - (v - Math.min(...ys)) / ((Math.max(...ys) - Math.min(...ys)) || 1) * 36;
          return [h('span', {key: 't'}, w.title), h('svg', {key: 's', viewBox: '0 0 100 40', preserveAspectRatio: 'none'}, pts.map((q, i) => h('circle', {key: i, cx: X(q[0]), cy: Y(q[1]), r: 1.6, fill: DATA_PALETTE[0]})))];
        }
        const vals = w.values || [];
        const all = vals.flat(); if (!all.length) return [h('span', {key: 't'}, w.title)];
        const hi = Math.max(0, ...all), lo = Math.min(0, ...all), span = hi - lo || 1;
        const Y = (v) => 38 - (v - lo) / span * 36;
        let marks;
        if (w.kind === 'pie') {
          const v = (vals[0] || []).map((x) => Math.max(0, x)); const tot = v.reduce((s, x) => s + x, 0) || 1; let ang = -Math.PI / 2;
          marks = v.map((x, i) => { const a2 = ang + x / tot * Math.PI * 2; const p1 = [50 + 18 * Math.cos(ang), 20 + 18 * Math.sin(ang)], p2 = [50 + 18 * Math.cos(a2), 20 + 18 * Math.sin(a2)]; const d = 'M50 20 L' + p1[0] + ' ' + p1[1] + ' A18 18 0 ' + (a2 - ang > Math.PI ? 1 : 0) + ' 1 ' + p2[0] + ' ' + p2[1] + ' Z'; ang = a2; return h('path', {key: i, d, fill: DATA_PALETTE[i % 8]}); });
          return [h('span', {key: 't'}, w.title), h('svg', {key: 's', viewBox: '0 0 100 40'}, marks)];
        }
        if (w.kind === 'bar') {
          const n = vals[0].length, bw = 96 / n;
          marks = vals.slice(0, 1).flatMap((s) => s.map((v, i) => h('rect', {key: i, x: 2 + i * bw + bw * 0.15, y: Math.min(Y(v), Y(0)), width: bw * 0.7, height: Math.abs(Y(0) - Y(v)) || 0.5, fill: DATA_PALETTE[0]})));
        } else marks = vals.map((s, k) => h('polyline', {key: k, points: s.map((v, i) => (2 + i / Math.max(1, s.length - 1) * 96) + ',' + Y(v)).join(' '), fill: 'none', stroke: DATA_PALETTE[k], strokeWidth: 1.4, vectorEffect: 'non-scaling-stroke'}));
        return [h('span', {key: 't'}, w.title), h('svg', {key: 's', viewBox: '0 0 100 40', preserveAspectRatio: 'none'}, marks)];
      };
      return h('div', {className: 'vxk-thumb'}, ws.map((w, i) => h('div', {key: i, className: w.kind !== 'kpi' && (i === ws.length - 1 || ws.length < 3) ? 'wide' : ''}, mini(w))));
    }
    KINDS.data = {label: 'Data', order: 5, beta: false, Editor: ({id, onClose, embedded}) => h(DataEditor, {id, onClose, embedded}), Thumb: DataThumb};
    KIND_TOOLS.push(['dashboard', 'data']);
    // kinds/design.client.js: the Design editor, as Claude's Design: pages of artboards (frames)
    // with layers. A page picker at the top left ("Page 1": switch, add, rename, delete), a Layers
    // panel at the left, the canvas (pan, zoom, select, move, resize, snap), an Inspector and the
    // comments at the right, a floating bar at the bottom (select, hand, text, artboard, sticky
    // note, pen, shapes, comment, Ask) and the zoom at the bottom right; PNG and SVG export of a
    // frame and version history. An empty page shows the tips, "Add an artboard" and the design
    // system picker; the design system's colours and fonts are offered in the inspector.
    // Registers KINDS.design and KIND_TOOLS. Routes: /api/artifacts/design*.
    (() => {
      const DS_CSS = '.vds-wrap{flex:1;min-height:0;display:flex;position:relative;background:#e9e8e4;color:var(--dsw-alias-label-primary,#1f1f1f)}'
        + '.vds-side{width:232px;flex:none;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);border-right:1px solid rgba(128,128,128,.22);min-height:0;font-size:12.5px}.vds-side.r{border-right:0;border-left:1px solid rgba(128,128,128,.22);width:260px}'
        + '.vds-side h4{margin:0;padding:10px 12px 6px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:#8a8f98}.vds-scroll{flex:1;min-height:0;overflow:auto;padding:0 0 12px}'
        + '.vds-row{display:flex;align-items:center;gap:4px;height:26px;padding:0 6px 0 8px;cursor:pointer;white-space:nowrap}.vds-row:hover{background:rgba(128,128,128,.1)}.vds-row.on{background:rgba(106,79,214,.14)}.vds-row.fr{font-weight:600}.vds-row b{flex:1;min-width:0;font-weight:inherit;overflow:hidden;text-overflow:ellipsis}.vds-row.off b{opacity:.45}'
        + '.vds-row button{width:20px;height:20px;border:0;background:none;color:inherit;opacity:.35;cursor:pointer;padding:0;font-size:11px}.vds-row:hover button,.vds-row button[aria-pressed="true"]{opacity:.85}.vds-row input{flex:1;min-width:0;height:20px;font:inherit;border:1px solid #6a4fd6;border-radius:4px;padding:0 4px}'
        + '.vds-canvas{flex:1;min-width:0;position:relative;overflow:hidden;touch-action:none;outline:none;container:vdscanvas / inline-size}.vds-canvas svg.vds-svg{position:absolute;inset:0;width:100%;height:100%;display:block;user-select:none}'
        + '.vds-float{position:absolute;z-index:5;display:flex;gap:2px;align-items:center;padding:4px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 6px 22px rgba(0,0,0,.12)}'
        + '.vds-float button{height:32px;min-width:32px;padding:0 7px;border:0;border-radius:8px;background:none;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:4px}.vds-float button:hover,.vds-float button[aria-pressed="true"],.vds-float button[aria-expanded="true"]{background:rgba(106,79,214,.14)}.vds-float button:disabled{opacity:.35;cursor:default}.vds-float .sep{width:1px;height:20px;background:rgba(128,128,128,.3);margin:0 3px;flex:none}'
        + '.vds-bar{left:50%;bottom:14px;transform:translateX(-50%);border-radius:999px;max-width:calc(100% - 140px);overflow-x:auto}@container vdscanvas (max-width:560px){.vds-bar{left:10px;transform:none;max-width:calc(100% - 120px)}}.vds-bar button{border-radius:999px}.vds-bar .vxw-askbtn{border-radius:999px;height:32px}.vds-bar .car{min-width:14px;width:14px;padding:0;margin-left:-3px;opacity:.6}'
        + '.vds-pages{left:10px;top:10px}.vds-pages>button{font-weight:600;padding:0 10px}.vds-zoom{right:10px;bottom:14px}.vds-zoom>button{min-width:64px;font-variant-numeric:tabular-nums}'
        + '.vds-pill{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);z-index:5}'
        + '.vds-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:20px;pointer-events:none;color:var(--dsw-alias-label-secondary,#6b6b6b);font-size:14px;line-height:1.5}.vds-empty>*{pointer-events:auto}.vds-empty .tips{position:relative;width:360px;max-width:90%;pointer-events:none}.vds-empty .tips .vxw-tips{position:static}.vds-empty p{margin:0;max-width:420px}'
        + '.vds-pop{position:absolute;z-index:8;min-width:200px;padding:5px;border-radius:10px;border:1px solid rgba(128,128,128,.3);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 10px 30px rgba(0,0,0,.16)}.vds-pop button{display:flex;justify-content:space-between;gap:16px;width:100%;padding:7px 9px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}.vds-pop button:hover{background:rgba(128,128,128,.12)}.vds-pop button span{color:#8a8f98}.vds-pop button[aria-checked="true"]{font-weight:600}.vds-pop hr{border:0;border-top:1px solid rgba(128,128,128,.2);margin:4px 2px}.vds-pop input{width:100%;box-sizing:border-box;height:28px;border:1px solid #6a4fd6;border-radius:6px;padding:0 6px;font:inherit;font-size:13px;background:transparent;color:inherit}'
        + '.vds-sec{padding:4px 12px 10px;border-bottom:1px solid rgba(128,128,128,.16)}.vds-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}.vds-f{display:flex;align-items:center;gap:5px;min-width:0}.vds-f label{width:16px;flex:none;color:#8a8f98;font-size:11px}.vds-f.w label{width:auto}'
        + '.vds-in{width:100%;min-width:0;height:26px;box-sizing:border-box;border:1px solid rgba(128,128,128,.28);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;padding:0 6px}.vds-in:focus{border-color:#6a4fd6;outline:none}textarea.vds-in{height:64px;padding:5px 6px;resize:vertical}select.vds-in{padding:0 3px}'
        + '.vds-col{display:flex;gap:5px;align-items:center}.vds-col input[type=color]{width:26px;height:26px;padding:0;border:1px solid rgba(128,128,128,.28);border-radius:6px;background:none;flex:none;cursor:pointer}.vds-btns{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}.vds-btns .vxa-btn{height:26px;font-size:12px;padding:0 8px}'
        + '.vds-sw{display:flex;flex-wrap:wrap;gap:5px}.vds-sw button{width:20px;height:20px;border-radius:5px;border:1px solid rgba(128,128,128,.35);cursor:pointer;padding:0}.vds-tabs{display:flex;gap:2px;padding:6px 8px;border-bottom:1px solid rgba(128,128,128,.16)}.vds-tabs button{flex:1;height:26px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:12.5px;cursor:pointer}.vds-tabs button[aria-pressed="true"]{background:rgba(128,128,128,.14);font-weight:600}'
        + '.vds-cm{padding:8px 10px}.vds-cm .vxd-card{position:static;margin-bottom:10px}.vds-note{padding:14px 12px;color:#8a8f98;font-size:12.5px;line-height:1.5}'
        + '.vds-mob{display:none}@media (max-width:760px){.vds-side{position:absolute;top:0;bottom:0;z-index:7;box-shadow:0 8px 30px rgba(0,0,0,.2)}.vds-side.l{left:0}.vds-side.r{right:0}.vds-side.hide{display:none}.vds-mob{display:inline-flex}}'
        + '@media (max-width:700px){.vxd-panel[data-testid=design-editor]{width:100vw}}@media (min-width:761px){.vds-side.hide{display:flex}}@media (prefers-color-scheme:dark){.vds-wrap{background:#202020}}'
        + '.vxa-pthumb .vds-th{position:absolute;inset:0;display:grid;place-items:center;background:#ecebf7}.vds-th img{max-width:84%;max-height:84%;box-shadow:0 1px 6px rgba(0,0,0,.14);background:#fff}.vds-th em{position:absolute;right:8px;bottom:6px;font:500 10px/1 sans-serif;font-style:normal;color:#6a4fd6;background:rgba(255,255,255,.8);border-radius:5px;padding:3px 5px}';
      function ensureDesignStyle() {
        ensureDocStyle();
        if (document.getElementById('vds-style')) return;
        const style = document.createElement('style'); style.id = 'vds-style'; style.textContent = DS_CSS; document.head.appendChild(style);
      }

      // ----------------------------------------------------------------- the drawing (as design.js)
      const FONT_CSS = {sans: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif', serif: 'Georgia,"Times New Roman",Times,serif', mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace', rounded: 'ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",-apple-system,sans-serif'};
      const PRESETS = [['desktop', 'Desktop', 1440, 1024], ['tablet', 'Tablet', 834, 1194], ['phone', 'Phone', 390, 844], ['slide', 'Slide', 1920, 1080], ['square', 'Square post', 1080, 1080], ['story', 'Story', 1080, 1920], ['a4', 'A4', 794, 1123]];
      const LABEL = {rect: 'Rectangle', ellipse: 'Ellipse', text: 'Text', image: 'Image', line: 'Line', group: 'Group', frame: 'Artboard', sticky: 'Sticky note', path: 'Drawing'};
      const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
      const f2 = (n) => String(Math.round(n * 100) / 100);
      const paint = (c) => !c || c === 'none' ? 'none' : esc(c);
      const NARROW = new Set('il.,:;|!\'`ijtf()[] '.split(''));
      const charW = (ch, family) => family === 'mono' ? 0.6 : ch === ' ' ? 0.28 : NARROW.has(ch) ? 0.3 : 'mwMW'.includes(ch) ? 0.85 : /[A-Z]/.test(ch) ? 0.66 : /[0-9]/.test(ch) ? 0.56 : family === 'serif' ? 0.5 : 0.53;
      function wrapText(text, f, width) {
        const factor = f.size * (f.weight >= 600 ? 1.05 : 1);
        const w = (s) => [...s].reduce((sum, ch) => sum + charW(ch, f.family), 0) * factor;
        const out = [];
        for (const para of String(text || '').split('\n')) {
          let line = '';
          for (const word of para.split(/(\s+)/).filter((x) => x !== '')) {
            const next = line + word;
            if (line.trim() && w(next.trimEnd()) > width + 0.5) { out.push(line.trimEnd()); line = /^\s+$/.test(word) ? '' : word; } else line = next;
            while (w(line.trimEnd()) > width + 0.5 && line.trimEnd().length > 1) { let cut = line.length - 1; while (cut > 1 && w(line.slice(0, cut)) > width) cut--; out.push(line.slice(0, cut)); line = line.slice(cut); }
          }
          out.push(line.trimEnd());
        }
        return out;
      }
      // The CSS font of a text: its own face, the design system's for plain sans text, or its family's (as design.js fontCss).
      const fontCss = (f, sys) => {
        if (f.face) return f.face + ',' + (FONT_CSS[f.family] || FONT_CSS.sans);
        const s2 = sys?.fonts;
        if (s2 && (f.family || 'sans') === 'sans' && (s2.heading || s2.body)) return ((f.size >= 40 || f.weight >= 600) ? s2.heading || s2.body : s2.body || s2.heading) + ',' + FONT_CSS.sans;
        return FONT_CSS[f.family] || FONT_CSS.sans;
      };
      const pathD = (l) => {
        const pts = (l.points || []).map(([px, py]) => [l.x + px / 1000 * l.w, l.y + py / 1000 * l.h]);
        if (!pts.length) return '';
        if (pts.length === 1) return 'M' + f2(pts[0][0]) + ' ' + f2(pts[0][1]) + 'h0.01';
        let d = 'M' + f2(pts[0][0]) + ' ' + f2(pts[0][1]);
        for (let i = 1; i < pts.length - 1; i++) d += 'Q' + f2(pts[i][0]) + ' ' + f2(pts[i][1]) + ' ' + f2((pts[i][0] + pts[i + 1][0]) / 2) + ' ' + f2((pts[i][1] + pts[i + 1][1]) / 2);
        return d + 'L' + f2(pts[pts.length - 1][0]) + ' ' + f2(pts[pts.length - 1][1]);
      };
      const arrowHead = (l) => {
        const len = Math.hypot(l.w, l.h) || 1; const size = Math.max(10, Math.max(l.strokeWidth, 1) * 4);
        const ux = l.w / len, uy = l.h / len, ex = l.x + l.w, ey = l.y + l.h, bx = ex - ux * size, by = ey - uy * size;
        return 'M' + f2(ex) + ' ' + f2(ey) + 'L' + f2(bx - uy * size * 0.55) + ' ' + f2(by + ux * size * 0.55) + 'L' + f2(bx + uy * size * 0.55) + ' ' + f2(by - ux * size * 0.55) + 'Z';
      };
      const textEl = (f, sys, text, x, y, w) => {
        const step = f.size * f.lineHeight;
        const tx = f.align === 'center' ? x + w / 2 : f.align === 'right' ? x + w : x;
        const spans = wrapText(text, f, w).map((t, i) => '<tspan x="' + f2(tx) + '" y="' + f2(y + step * i + (step + f.size * 0.7) / 2) + '">' + (esc(t) || ' ') + '</tspan>').join('');
        return '<text font-family="' + esc(fontCss(f, sys)) + '" font-size="' + f2(f.size) + '" font-weight="' + f.weight + '"' + (f.italic ? ' font-style="italic"' : '') + ' fill="' + paint(f.color) + '" text-anchor="' + (f.align === 'center' ? 'middle' : f.align === 'right' ? 'end' : 'start') + '" xml:space="preserve">' + spans + '</text>';
      };
      function layerSvg(l, defs, ids, images = true, sys = null) {
        if (l.hidden) return '';
        const attrs = [];
        if (ids) attrs.push('data-layer="' + esc(l.id) + '"');
        const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
        if (l.rot) attrs.push('transform="rotate(' + f2(l.rot) + ' ' + f2(cx) + ' ' + f2(cy) + ')"');
        if (l.opacity !== undefined && l.opacity !== 1) attrs.push('opacity="' + f2(l.opacity) + '"');
        if (l.shadow) { const fid = 'sh-' + l.id; defs.push('<filter id="' + esc(fid) + '" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="' + f2(l.shadow.x) + '" dy="' + f2(l.shadow.y) + '" stdDeviation="' + f2(l.shadow.blur / 2) + '" flood-color="' + esc(l.shadow.color) + '"/></filter>'); attrs.push('filter="url(#' + esc(fid) + ')"'); }
        const stroke = l.stroke && l.stroke !== 'none' && l.strokeWidth > 0 ? ' stroke="' + paint(l.stroke) + '" stroke-width="' + f2(l.strokeWidth) + '"' : '';
        const box = (r) => '<rect x="' + f2(l.x) + '" y="' + f2(l.y) + '" width="' + f2(Math.max(0, l.w)) + '" height="' + f2(Math.max(0, l.h)) + '"' + (r ? ' rx="' + f2(Math.min(r, l.w / 2, l.h / 2)) + '"' : '');
        let body = '';
        if (l.kind === 'rect') body = box(l.radius) + ' fill="' + paint(l.fill) + '"' + stroke + '/>';
        else if (l.kind === 'ellipse') body = '<ellipse cx="' + f2(cx) + '" cy="' + f2(cy) + '" rx="' + f2(Math.max(0, l.w / 2)) + '" ry="' + f2(Math.max(0, l.h / 2)) + '" fill="' + paint(l.fill) + '"' + stroke + '/>';
        else if (l.kind === 'line') body = '<line x1="' + f2(l.x) + '" y1="' + f2(l.y) + '" x2="' + f2(l.x + l.w) + '" y2="' + f2(l.y + l.h) + '" stroke="' + paint(l.stroke) + '" stroke-width="' + f2(Math.max(l.strokeWidth, 0.5)) + '" stroke-linecap="round"/>' + (l.arrow ? '<path d="' + arrowHead(l) + '" fill="' + paint(l.stroke) + '"/>' : '');
        else if (l.kind === 'path') body = '<path d="' + pathD(l) + '" fill="none" stroke="' + paint(l.stroke) + '" stroke-width="' + f2(Math.max(l.strokeWidth, 0.5)) + '" stroke-linecap="round" stroke-linejoin="round"/>';
        else if (l.kind === 'sticky') { const pad = Math.min(16, l.w / 6, l.h / 6); body = box(l.radius) + ' fill="' + paint(l.fill) + '"' + stroke + (l.shadow ? '' : ' style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.18))"') + '/>' + textEl(l.font, sys, l.text, l.x + pad, l.y + pad, Math.max(1, l.w - pad * 2)); }
        else if (l.kind === 'image') {
          if (l.src && images) { const cid = 'cl-' + l.id; defs.push('<clipPath id="' + esc(cid) + '">' + box(l.radius) + '/></clipPath>'); body = (l.fill !== 'none' ? box(l.radius) + ' fill="' + paint(l.fill) + '"/>' : '') + '<image href="' + esc(l.src) + '" x="' + f2(l.x) + '" y="' + f2(l.y) + '" width="' + f2(l.w) + '" height="' + f2(l.h) + '" preserveAspectRatio="' + (l.fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice') + '" clip-path="url(#' + esc(cid) + ')"/>' + (stroke ? box(l.radius) + ' fill="none"' + stroke + '/>' : ''); }
          else body = box(l.radius) + ' fill="' + (l.fill !== 'none' ? paint(l.fill) : '#e4e2dc') + '"' + stroke + '/><path d="M' + f2(l.x + l.w * 0.3) + ' ' + f2(l.y + l.h * 0.68) + 'l' + f2(l.w * 0.14) + ' ' + f2(-l.h * 0.16) + 'l' + f2(l.w * 0.1) + ' ' + f2(l.h * 0.1) + 'l' + f2(l.w * 0.12) + ' ' + f2(-l.h * 0.18) + 'l' + f2(l.w * 0.14) + ' ' + f2(l.h * 0.24) + 'z" fill="#b9b6ad"/>';
        } else if (l.kind === 'text') {
          const back = l.fill !== 'none' || stroke ? box(l.radius) + ' fill="' + paint(l.fill) + '"' + stroke + '/>' : '';
          body = back + textEl(l.font, sys, l.text, l.x, l.y, l.w);
        } else if (l.kind === 'group') body = '<g transform="translate(' + f2(l.x) + ' ' + f2(l.y) + ')">' + (l.children || []).map((c) => layerSvg(c, defs, ids, images, sys)).join('') + '</g>';
        return '<g' + (attrs.length ? ' ' + attrs.join(' ') : '') + '>' + body + '</g>';
      }
      const layersSvg = (frame, ids, sys) => { const defs = []; const body = frame.layers.map((l) => layerSvg(l, defs, ids, true, sys)).join(''); return (defs.length ? '<defs>' + defs.join('') + '</defs>' : '') + body; };
      const frameSvg = (frame, scale = 1, sys = null) => '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ' + f2(frame.w) + ' ' + f2(frame.h) + '" width="' + f2(frame.w * scale) + '" height="' + f2(frame.h * scale) + '"><rect width="' + f2(frame.w) + '" height="' + f2(frame.h) + '" fill="' + paint(frame.fill) + '"/>' + layersSvg(frame, false, sys) + '</svg>';

      // ------------------------------------------------------------------------ the model
      const lid = (p = 'l') => p + Math.random().toString(16).slice(2, 12).padEnd(10, '0');
      const GAP = 120;
      /** Where each frame sits on its page's canvas: where it was placed, or in a row after the placed ones, tops aligned. */
      const layout = (design) => {
        const next = {};
        for (const f of design.frames) if (Number.isFinite(f.x) && Number.isFinite(f.y)) next[f.page] = Math.max(next[f.page] ?? 0, f.x + f.w + GAP);
        return design.frames.map((f) => {
          if (Number.isFinite(f.x) && Number.isFinite(f.y)) return {x: f.x, y: f.y};
          const x = next[f.page] ?? 0; next[f.page] = x + f.w + GAP; return {x, y: 0};
        });
      };
      /** A saved design (pages holding frames, or frames at the top) as the editor holds it: frames in one list, each with its page. */
      const flatten = (d) => {
        const pages = Array.isArray(d.pages) && d.pages.length ? d.pages.map((p) => ({id: p.id, name: p.name})) : [{id: 'p1', name: 'Page 1'}];
        const frames = Array.isArray(d.pages) && d.pages.some((p) => Array.isArray(p.frames)) ? d.pages.flatMap((p) => (p.frames || []).map((f) => ({...f, page: p.id}))) : (d.frames || []).map((f) => ({...f, page: f.page || pages[0].id}));
        return {pages, frames, styles: d.styles || {colors: [], fonts: []}, system: d.system || null};
      };
      /** A layer and where it is: {layer, list, index, frame, fi, parent, ox, oy (the offset of its parent groups)}. */
      function locate(design, id) {
        if (!id) return null;
        let out = null;
        const walk = (list, frame, fi, parent, ox, oy) => {
          for (let i = 0; i < list.length && !out; i++) {
            const l = list[i];
            if (l.id === id) { out = {layer: l, list, index: i, frame, fi, parent, ox, oy}; return; }
            if (l.children) walk(l.children, frame, fi, l, ox + l.x, oy + l.y);
          }
        };
        design.frames.forEach((f, fi) => { if (!out) walk(f.layers, f, fi, null, 0, 0); });
        return out;
      }
      const clone = (v) => JSON.parse(JSON.stringify(v));
      const baseLayer = (kind, x, y, w, h) => {
        const l = {id: lid(), kind, name: LABEL[kind], x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), fill: kind === 'rect' || kind === 'ellipse' ? '#d9d9d9' : 'none', stroke: kind === 'line' ? '#1f1f1f' : 'none', strokeWidth: kind === 'line' ? 2 : 0};
        if (kind === 'text') { l.text = 'Text'; l.font = {family: 'sans', size: 32, weight: 400, align: 'left', lineHeight: 1.25, color: '#1f1f1f'}; }
        if (kind === 'sticky') { l.text = ''; l.fill = '#fde68a'; l.radius = 4; l.font = {family: 'sans', size: 24, weight: 400, align: 'left', lineHeight: 1.3, color: '#1f1f1f'}; }
        if (kind === 'path') { l.stroke = '#1f1f1f'; l.strokeWidth = 3; l.points = []; }
        if (kind === 'arrow') { l.kind = 'line'; l.name = 'Arrow'; l.arrow = true; l.stroke = '#1f1f1f'; l.strokeWidth = 2; }
        if (kind === 'image') { l.src = ''; l.fit = 'cover'; }
        return l;
      };
      const hex6 = (c) => { const s = String(c || ''); if (/^#[0-9a-f]{6}/i.test(s)) return s.slice(0, 7); const m = /rgba?\((\d+),(\d+),(\d+)/.exec(s.replace(/\s/g, '')); return m ? '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('') : '#000000'; };

      async function inlineImages(frame) {
        const out = clone(frame);
        const all = []; const walk = (list) => { for (const l of list) { if (l.kind === 'image' && /^https:/.test(l.src || '')) all.push(l); if (l.children) walk(l.children); } }; walk(out.layers);
        for (const l of all) {
          try { const r = await fetch(l.src, {mode: 'cors'}); const b = await r.blob(); l.src = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(b); }); } catch { /* left as a link */ }
        }
        return out;
      }
      const saveBlob = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
      const fileName = (s) => (String(s || 'frame').replace(/[^\w\- ]+/g, '').trim() || 'frame').replace(/\s+/g, '-');
      async function exportFrame(frame, kind, sys) {
        const f = await inlineImages(frame);
        if (kind === 'svg') { saveBlob(new Blob([frameSvg(f, 1, sys)], {type: 'image/svg+xml'}), fileName(frame.name) + '.svg'); return; }
        const scale = Math.max(1, Math.min(2, 4096 / Math.max(frame.w, frame.h)));
        const img = new Image();
        await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('The frame could not be drawn.')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(frameSvg(f, scale, sys)); });
        const c = document.createElement('canvas'); c.width = Math.round(frame.w * scale); c.height = Math.round(frame.h * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const blob = await new Promise((ok, no) => { try { c.toBlob((b) => b ? ok(b) : no(new Error('PNG export failed.')), 'image/png'); } catch { no(new Error('An image from another site blocks the PNG export: export SVG instead.')); } });
        saveBlob(blob, fileName(frame.name) + '.png');
      }
      async function readImage(file) {
        if (!/^image\/(?:png|jpeg|gif|webp)$/.test(file?.type || '')) throw new Error('Pick a PNG, JPEG, GIF or WebP image.');
        let src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });
        const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
        if (img.width > 1600 || src.length > 1_500_000) { const s = Math.min(1, 1600 / img.width); const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c.toDataURL('image/jpeg', 0.85); }
        return {src, w: img.width, h: img.height};
      }

      // -------------------------------------------------------------------------- the editor
      const HANDLES = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
      const DI = (d, size = 18) => h('svg', {width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'}, h('path', {d}));
      const DICONS = {
        select: 'M5 3l14 8-6 2-3 6z', hand: 'M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3 13.5a1.5 1.5 0 0 1 2.5-1.6L8 15',
        text: 'M5 6V4h14v2M12 4v16M9 20h6', frame: 'M7 3v18M17 3v18M3 7h18M3 17h18', sticky: 'M4 4h16v10l-6 6H4zM14 20v-6h6', pen: 'M4 20c3-1 4-4 6-7s4-6 7-8l2 2c-2 3-5 5-8 7s-6 3-7 6z',
        rect: 'M4 6h16v12H4z', ellipse: 'M12 5c5 0 8 3.1 8 7s-3 7-8 7-8-3.1-8-7 3-7 8-7z', line: 'M5 19L19 5', arrow: 'M5 19L19 5M10 5h9v9', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4',
        comment: 'M4 5h16v11H9l-5 4z', caret: 'M7 10l5 5 5-5',
      };
      // The bar's tools [tool, key, title]; shapes share one button and its menu.
      const TOOLS = [['select', 'V', 'Select (V)'], ['hand', 'H', 'Hand (H)'], ['text', 'T', 'Text (T)'], ['frame', 'F', 'Artboard (F)'], ['sticky', 'S', 'Sticky note (S)'], ['pen', 'P', 'Pen (P)'], ['rect', 'R', 'Rectangle (R)'], ['ellipse', 'O', 'Ellipse (O)'], ['line', 'L', 'Line (L)'], ['arrow', 'A', 'Arrow (A)'], ['image', 'I', 'Image (I)']];
      const SHAPES = ['rect', 'ellipse', 'line', 'arrow'];
      const ZOOMS = [0.5, 1, 2];

      function DesignEditor({id, onClose, embedded = false}) {
        ensureDesignStyle();
        const [state, setState] = useState(null); // {artifact, design, comments, stamp, sessionId}
        const [error, setError] = useState('');
        const [saving, setSaving] = useState('');
        const [me, setMe] = useState('You');
        const [sel, setSel] = useState(null); // {kind: 'layer' | 'frame', id}
        const [tool, setTool] = useState('select');
        const [shape, setShape] = useState('rect');
        const [page, setPage] = useState(null);
        const [askOpen, setAskOpen] = useState(false);
        const [pageName, setPageName] = useState(null);
        const [view, setView] = useState({x: 40, y: 80, z: 0.3});
        const [guides, setGuides] = useState([]);
        const [pop, setPop] = useState(null); // {kind: 'frame' | 'export', x, y}
        const [tab, setTab] = useState('inspect');
        const [draft, setDraft] = useState(null); // {anchor}
        const [waiting, setWaiting] = useState(null);
        const [renaming, setRenaming] = useState(null);
        const [history, setHistory] = useState(false);
        const [preview, setPreview] = useState(null); // {number, design}
        const [sharing, setSharing] = useState(false);
        const [panels, setPanels] = useState({l: false, r: false});
        const [drawing, setDrawing] = useState(null);
        const [, force] = useState(0);
        const designRef = useRef(null);
        const pending = useRef(new Map());
        const inflight = useRef(false);
        const timer = useRef(null);
        const stampRef = useRef(null);
        const drag = useRef(null);
        const canvasRef = useRef(null);
        const fileRef = useRef(null);
        const fitted = useRef(false);
        const imageAt = useRef(null);
        const rerender = () => force((n) => n + 1);

        const adopt = (data) => {
          stampRef.current = data.stamp; designRef.current = clone(data.design);
          setState((s) => ({...(s || {}), ...data}));
          setPage((p) => (data.design.pages.some((x) => x.id === p) ? p : data.design.pages[0]?.id ?? null));
        };
        useEffect(() => { myName().then(setMe); }, []);
        useEffect(() => {
          let live = true;
          setState(null); setError(''); pending.current.clear(); fitted.current = false;
          get('/design?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
          return () => { live = false; };
        }, [id]);
        useEffect(() => {
          let live = true;
          const tick = async () => {
            if (!live || document.hidden || inflight.current || pending.current.size || drag.current || !stampRef.current) return;
            try {
              const d = await get('/design?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
              if (!live || d.same || inflight.current || pending.current.size || drag.current) return;
              adopt(d);
            } catch { /* next tick */ }
          };
          const t = setInterval(tick, 2500);
          return () => { live = false; clearInterval(t); };
        }, [id]);

        // -------------------------------------------------------------- saving, op by op
        const flush = async () => {
          clearTimeout(timer.current); timer.current = null;
          if (inflight.current || !pending.current.size) return;
          const ops = [...pending.current.values()];
          pending.current.clear();
          inflight.current = true; setSaving('Saving\u2026');
          try {
            const d = await post('/design/ops', {id, ops});
            stampRef.current = d.stamp;
            if (!pending.current.size && !drag.current) { designRef.current = clone(d.design); setState((s) => ({...s, artifact: d.artifact, design: d.design, stamp: d.stamp, designSystem: d.designSystem ?? null})); setPage((p) => (d.design.pages.some((x) => x.id === p) ? p : d.design.pages[0]?.id ?? null)); }
            else setState((s) => ({...s, artifact: d.artifact, stamp: d.stamp, designSystem: d.designSystem ?? null}));
            setSaving('Saved');
          } catch (e) { setSaving(''); setError(e.message); }
          inflight.current = false;
          if (pending.current.size) schedule();
        };
        const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 600); };
        const queue = (op) => { const key = op.op === 'set_layer' ? 's:' + op.layer.id : op.op === 'set_frame' ? 'f:' + op.frame.id : op.op === 'set_page' ? 'p:' + op.page.id : op.op === 'set_styles' ? 'styles' : op.op === 'sync_system' ? 'sys' : op.op + ':' + Math.random(); pending.current.set(key, op); setSaving('Editing\u2026'); schedule(); };
        useEffect(() => () => { if (pending.current.size) { const ops = [...pending.current.values()]; pending.current.clear(); post('/design/ops', {id, ops}).catch(() => {}); } }, [id]);
        useEffect(() => {
          const away = () => { if (pending.current.size) void flush(); };
          window.addEventListener('beforeunload', away); document.addEventListener('visibilitychange', away);
          return () => { window.removeEventListener('beforeunload', away); document.removeEventListener('visibilitychange', away); };
        }, [id]);

        const D = () => designRef.current;
        const commit = () => rerender();
        const readOnly = Boolean(preview);
        const setLayer = (l) => { const at = locate(D(), l.id); if (!at) return; at.list[at.index] = l; queue({op: 'set_layer', layer: l}); commit(); };
        const patchLayer = (lidv, patch) => { const at = locate(D(), lidv); if (!at) return; const l = {...at.layer, ...patch}; if (patch.font) l.font = {...at.layer.font, ...patch.font}; setLayer(l); };
        const setFrame = (fid, patch) => { const f = D().frames.find((x) => x.id === fid); if (!f) return; Object.assign(f, patch); queue({op: 'set_frame', frame: {id: f.id, name: f.name, w: f.w, h: f.h, fill: f.fill, ...(Number.isFinite(f.x) ? {x: f.x, y: f.y} : {})}}); commit(); };
        const addLayer = (frame, l, parent = null) => {
          const list = parent ? parent.children : frame.layers;
          const after = list.length ? list[list.length - 1].id : null;
          list.push(l);
          queue({op: 'add_layer', frame: frame.id, parent: parent ? parent.id : undefined, after, layer: l});
          setSel({kind: 'layer', id: l.id}); commit();
        };
        const removeLayer = (lidv) => { const at = locate(D(), lidv); if (!at) return; at.list.splice(at.index, 1); queue({op: 'delete_layer', id: lidv}); setSel(null); commit(); };
        const duplicate = (lidv) => {
          const at = locate(D(), lidv); if (!at) return;
          const copy = clone(at.layer); const reid = (l) => { l.id = lid(); (l.children || []).forEach(reid); }; reid(copy);
          copy.x += 16; copy.y += 16; copy.name = at.layer.name + ' copy';
          at.list.splice(at.index + 1, 0, copy);
          queue({op: 'add_layer', frame: at.frame.id, parent: at.parent ? at.parent.id : undefined, after: at.layer.id, layer: copy});
          setSel({kind: 'layer', id: copy.id}); commit();
        };
        const arrange = (lidv, to) => {
          const at = locate(D(), lidv); if (!at) return;
          const n = at.list.length - 1;
          const i = to === 'front' ? n : to === 'back' ? 0 : to === 'forward' ? Math.min(n, at.index + 1) : Math.max(0, at.index - 1);
          if (i === at.index) return;
          const [l] = at.list.splice(at.index, 1); at.list.splice(i, 0, l);
          queue({op: 'move_layer', id: l.id, frame: at.frame.id, parent: at.parent ? at.parent.id : undefined, after: i > 0 ? at.list[i - 1].id : null});
          commit();
        };
        // A new artboard on the page: of a preset size, or drawn (at, w, h); placed after the page's others.
        const addFrame = (preset, drawn = null) => {
          const [, name, w, h] = drawn ? [null, 'Artboard', drawn.w, drawn.h] : PRESETS.find((p) => p[0] === preset) || PRESETS[0];
          const f = {id: lid('f'), name, w, h, fill: '#ffffff', layers: [], page};
          if (drawn) { f.x = drawn.x; f.y = drawn.y; }
          const after = D().frames.at(-1)?.id || null;
          D().frames.push(f);
          queue({op: 'add_frame', after, page, frame: f});
          setSel({kind: 'frame', id: f.id}); setPop(null); setTool('select'); commit();
          const pos = layout(D()).at(-1); if (!drawn) focusOn(pos.x, pos.y, w, h);
        };
        // Pages: add, rename, delete (with its artboards; the last page stays).
        const addPage = () => {
          const p = {id: lid('p'), name: 'Page ' + (D().pages.length + 1)};
          const after = D().pages.at(-1)?.id || null;
          D().pages.push(p); queue({op: 'add_page', after, page: p});
          setPage(p.id); setSel(null); setPop(null); fitted.current = false; commit();
        };
        const renamePage = (pid, name) => { const p = D().pages.find((x) => x.id === pid); if (!p || !name.trim()) return; p.name = name.trim().slice(0, 60); queue({op: 'set_page', page: {id: p.id, name: p.name}}); commit(); };
        const deletePage = (pid) => {
          if (D().pages.length < 2) return;
          const n = D().frames.filter((f) => f.page === pid).length;
          if (n && !window.confirm('Delete this page and its ' + n + ' artboard' + (n === 1 ? '' : 's') + '?')) return;
          D().pages = D().pages.filter((x) => x.id !== pid); D().frames = D().frames.filter((f) => f.page !== pid);
          queue({op: 'delete_page', id: pid}); setPage(D().pages[0].id); setSel(null); setPop(null); fitted.current = false; commit();
        };
        const goPage = (pid) => { setPage(pid); setSel(null); setPop(null); fitted.current = false; };
        const removeFrame = (fid) => { if (!window.confirm('Delete this frame and its layers?')) return; D().frames = D().frames.filter((f) => f.id !== fid); queue({op: 'delete_frame', id: fid}); setSel(null); commit(); };
        const setStyles = (styles) => { D().styles = styles; queue({op: 'set_styles', styles}); commit(); };

        // ------------------------------------------------------------- the view: pan and zoom
        const focusOn = (x, y, w, h) => {
          const el = canvasRef.current; if (!el) return;
          const r = el.getBoundingClientRect();
          const z = Math.max(0.02, Math.min(4, Math.min((r.width - 80) / w, (r.height - 140) / h)));
          setView({z, x: (r.width - w * z) / 2 - x * z, y: (r.height - h * z) / 2 - y * z + 20});
        };
        // Fit the page's artboards; an empty page shows its origin at 50%.
        const fitAll = () => {
          const d = D(); const el = canvasRef.current; if (!d || !el) return;
          const pos = layout(d); const on = d.frames.map((f, i) => ({f, at: pos[i]})).filter((x) => x.f.page === page);
          if (!on.length) { const r = el.getBoundingClientRect(); setView({z: 0.5, x: r.width / 2, y: r.height / 2}); return; }
          const x0 = Math.min(...on.map((x) => x.at.x)), y0 = Math.min(...on.map((x) => x.at.y));
          const x1 = Math.max(...on.map((x) => x.at.x + x.f.w)), y1 = Math.max(...on.map((x) => x.at.y + x.f.h));
          focusOn(x0, y0, x1 - x0, y1 - y0);
        };
        const zoomTo = (z) => { const r = canvasRef.current.getBoundingClientRect(); zoomAt(z / view.z, r.width / 2, r.height / 2); setPop(null); };
        React.useLayoutEffect(() => { if (!fitted.current && state?.design && page && canvasRef.current) { fitted.current = true; fitAll(); } });
        // The design keeps a copy of its design system: when the one picked changes, an edit refreshes it.
        useEffect(() => {
          if (!state?.design || preview) return;
          const live = state.designSystem?.id || null; const kept = designRef.current?.system?.id || null;
          if (live !== kept && !pending.current.has('sys')) queue({op: 'sync_system'});
        }, [state?.designSystem?.id, state?.design?.system?.id]);
        const toCanvas = (e) => { const r = canvasRef.current.getBoundingClientRect(); return {x: (e.clientX - r.left - view.x) / view.z, y: (e.clientY - r.top - view.y) / view.z}; };
        const zoomAt = (factor, cx, cy) => setView((v) => { const z = Math.max(0.02, Math.min(8, v.z * factor)); return {z, x: cx - (cx - v.x) * (z / v.z), y: cy - (cy - v.y) * (z / v.z)}; });
        useEffect(() => {
          const el = canvasRef.current; if (!el) return undefined;
          const wheel = (e) => {
            e.preventDefault();
            const r = el.getBoundingClientRect();
            if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
            else setView((v) => ({...v, x: v.x - e.deltaX, y: v.y - e.deltaY}));
          };
          el.addEventListener('wheel', wheel, {passive: false});
          return () => el.removeEventListener('wheel', wheel);
        });

        // ------------------------------------------------------------------- pointer
        const frameAt = (p) => { const d = D(); const pos = layout(d); const i = d.frames.findIndex((f, k) => f.page === page && p.x >= pos[k].x && p.x <= pos[k].x + f.w && p.y >= pos[k].y && p.y <= pos[k].y + f.h); return i < 0 ? null : {frame: d.frames[i], at: pos[i]}; };
        const snapTargets = (at, skip) => {
          const f = at.frame; const xs = [0, f.w / 2, f.w], ys = [0, f.h / 2, f.h];
          for (const l of f.layers) if (l.id !== skip && !l.hidden && l.kind !== 'line') { xs.push(l.x, l.x + l.w / 2, l.x + l.w); ys.push(l.y, l.y + l.h / 2, l.y + l.h); }
          return {xs, ys};
        };
        const snap1 = (vals, targets, tol) => { let best = null; for (const v of vals) for (const t of targets) { const d = t - v; if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = {d, t}; } return best; };
        const onDown = (e) => {
          if (!D() || e.button === 2) return;
          canvasRef.current.focus();
          const p = toCanvas(e);
          setPop(null);
          if (e.button === 1 || tool === 'hand') { drag.current = {kind: 'pan', sx: e.clientX, sy: e.clientY, v: view}; e.currentTarget.setPointerCapture(e.pointerId); return; }
          if (readOnly) return;
          const handle = e.target.closest?.('[data-handle]')?.getAttribute('data-handle');
          if (handle && sel?.kind === 'layer') {
            const at = locate(D(), sel.id); if (!at || at.layer.locked) return;
            drag.current = {kind: 'resize', handle, start: p, orig: clone(at.layer), id: at.layer.id};
            e.currentTarget.setPointerCapture(e.pointerId); return;
          }
          if (tool === 'frame') { drag.current = {kind: 'frameDraw', start: p}; setDrawing({kind: 'frame', x: p.x, y: p.y, w: 0, h: 0}); e.currentTarget.setPointerCapture(e.pointerId); return; }
          if (tool === 'pen') {
            const hit = frameAt(p); if (!hit) { setError('Draw inside an artboard: add one with Artboard (F) first.'); return; }
            const pts = [[p.x - hit.at.x, p.y - hit.at.y]];
            drag.current = {kind: 'pen', hit, pts}; setDrawing({kind: 'pen', pts}); e.currentTarget.setPointerCapture(e.pointerId); return;
          }
          if (tool === 'image') { const hit = frameAt(p) || (D().frames[0] ? {frame: D().frames[0], at: layout(D())[0]} : null); if (!hit) return; imageAt.current = {frame: hit.frame, x: p.x - hit.at.x, y: p.y - hit.at.y}; pickImage(); return; }
          if (tool !== 'select') {
            const hit = frameAt(p); if (!hit) { setError('Draw inside an artboard: add one with Artboard (F) first.'); return; }
            const l = baseLayer(tool, p.x - hit.at.x, p.y - hit.at.y, 0, 0);
            drag.current = {kind: 'draw', start: p, hit, layer: l};
            setDrawing(l); e.currentTarget.setPointerCapture(e.pointerId); return;
          }
          const lnode = e.target.closest?.('[data-layer]');
          const label = e.target.closest?.('[data-frame]');
          if (lnode) {
            // A click picks the top group, or keeps a selection inside it; a double click goes in.
            const path = pathTo(lnode.getAttribute('data-layer'));
            let at = e.metaKey || e.ctrlKey ? path.at(-1) : path.find((x) => x.layer.id === sel?.id) || path[0];
            if (!at) return;
            if (at.layer.locked) { setSel({kind: 'frame', id: at.frame.id}); return; }
            setSel({kind: 'layer', id: at.layer.id});
            drag.current = {kind: 'move', start: p, orig: clone(at.layer), id: at.layer.id, moved: false};
            e.currentTarget.setPointerCapture(e.pointerId); return;
          }
          if (label) {
            // The artboard's name drags the artboard on the canvas.
            const fid = label.getAttribute('data-frame'); const fi = D().frames.findIndex((f) => f.id === fid);
            setSel({kind: 'frame', id: fid});
            if (fi >= 0) { const at = layout(D())[fi]; drag.current = {kind: 'frameMove', id: fid, start: p, o: {x: at.x, y: at.y}, moved: false}; e.currentTarget.setPointerCapture(e.pointerId); }
            return;
          }
          const hit = frameAt(p);
          if (hit) { setSel({kind: 'frame', id: hit.frame.id}); return; }
          setSel(null);
          drag.current = {kind: 'pan', sx: e.clientX, sy: e.clientY, v: view}; e.currentTarget.setPointerCapture(e.pointerId);
        };
        const onMove = (e) => {
          const g = drag.current; if (!g) return;
          if (g.kind === 'pan') { setView({...g.v, x: g.v.x + e.clientX - g.sx, y: g.v.y + e.clientY - g.sy}); return; }
          const p = toCanvas(e);
          const tol = 6 / view.z;
          if (g.kind === 'frameDraw') { setDrawing({kind: 'frame', x: Math.round(Math.min(g.start.x, p.x)), y: Math.round(Math.min(g.start.y, p.y)), w: Math.round(Math.abs(p.x - g.start.x)), h: Math.round(Math.abs(p.y - g.start.y))}); return; }
          if (g.kind === 'pen') {
            const q = [p.x - g.hit.at.x, p.y - g.hit.at.y]; const last = g.pts[g.pts.length - 1];
            if (Math.hypot(q[0] - last[0], q[1] - last[1]) * view.z >= 2 && g.pts.length < 2000) { g.pts.push(q); setDrawing({kind: 'pen', pts: g.pts.slice()}); }
            return;
          }
          if (g.kind === 'frameMove') {
            const f = D().frames.find((x) => x.id === g.id); if (!f) return;
            const dx = p.x - g.start.x, dy = p.y - g.start.y;
            if (!g.moved && Math.hypot(dx, dy) * view.z < 3) return;
            g.moved = true; f.x = Math.round(g.o.x + dx); f.y = Math.round(g.o.y + dy); commit(); return;
          }
          if (g.kind === 'draw') {
            const l = g.layer; const sx = g.start.x - g.hit.at.x, sy = g.start.y - g.hit.at.y; let ex = p.x - g.hit.at.x, ey = p.y - g.hit.at.y;
            if (e.shiftKey) { const s = Math.max(Math.abs(ex - sx), Math.abs(ey - sy)); ex = sx + Math.sign(ex - sx || 1) * s; ey = sy + Math.sign(ey - sy || 1) * s; }
            if (l.kind === 'line') Object.assign(l, {x: Math.round(sx), y: Math.round(sy), w: Math.round(ex - sx), h: Math.round(ey - sy)});
            else Object.assign(l, {x: Math.round(Math.min(sx, ex)), y: Math.round(Math.min(sy, ey)), w: Math.round(Math.abs(ex - sx)), h: Math.round(Math.abs(ey - sy))});
            setDrawing({...l}); return;
          }
          const at = locate(D(), g.id); if (!at) return;
          let dx = p.x - g.start.x, dy = p.y - g.start.y;
          if (g.kind === 'move') {
            if (!g.moved && Math.hypot(dx, dy) * view.z < 3) return;
            g.moved = true;
            if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
            const o = g.orig; let x = o.x + dx, y = o.y + dy;
            const lines = [];
            if (!at.parent) {
              const t = snapTargets(at, o.id);
              const bx = o.kind === 'line' ? [Math.min(x, x + o.w), x + o.w / 2, Math.max(x, x + o.w)] : [x, x + o.w / 2, x + o.w];
              const by = o.kind === 'line' ? [Math.min(y, y + o.h), y + o.h / 2, Math.max(y, y + o.h)] : [y, y + o.h / 2, y + o.h];
              const sx = snap1(bx, t.xs, tol), sy = snap1(by, t.ys, tol);
              if (sx) { x += sx.d; lines.push({v: true, at: sx.t, fi: at.fi}); }
              if (sy) { y += sy.d; lines.push({v: false, at: sy.t, fi: at.fi}); }
            }
            at.layer.x = Math.round(x); at.layer.y = Math.round(y);
            setGuides(lines); commit(); return;
          }
          if (g.kind === 'resize') {
            const o = g.orig; const l = at.layer;
            if (o.rot) { const a = -o.rot * Math.PI / 180; const rx = dx * Math.cos(a) - dy * Math.sin(a); const ry = dx * Math.sin(a) + dy * Math.cos(a); dx = rx; dy = ry; }
            if (o.kind === 'line') {
              if (g.handle === 'p1') { l.x = Math.round(o.x + dx); l.y = Math.round(o.y + dy); l.w = Math.round(o.w - dx); l.h = Math.round(o.h - dy); }
              else { l.w = Math.round(o.w + dx); l.h = Math.round(o.h + dy); }
              commit(); return;
            }
            let x = o.x, y = o.y, w = o.w, h = o.h;
            if (g.handle.includes('w')) { x = o.x + dx; w = o.w - dx; }
            if (g.handle.includes('e')) w = o.w + dx;
            if (g.handle.includes('n')) { y = o.y + dy; h = o.h - dy; }
            if (g.handle.includes('s')) h = o.h + dy;
            if (e.shiftKey && o.w && o.h && g.handle.length === 2) { const r = o.w / o.h; if (w / h > r) { const nw = h * r; if (g.handle.includes('w')) x += w - nw; w = nw; } else { const nh = w / r; if (g.handle.includes('n')) y += h - nh; h = nh; } }
            const lines = [];
            if (!at.parent && !o.rot) {
              const t = snapTargets(at, o.id);
              if (g.handle.includes('e')) { const s = snap1([x + w], t.xs, tol); if (s) { w += s.d; lines.push({v: true, at: s.t, fi: at.fi}); } }
              if (g.handle.includes('w')) { const s = snap1([x], t.xs, tol); if (s) { x += s.d; w -= s.d; lines.push({v: true, at: s.t, fi: at.fi}); } }
              if (g.handle.includes('s')) { const s = snap1([y + h], t.ys, tol); if (s) { h += s.d; lines.push({v: false, at: s.t, fi: at.fi}); } }
              if (g.handle.includes('n')) { const s = snap1([y], t.ys, tol); if (s) { y += s.d; h -= s.d; lines.push({v: false, at: s.t, fi: at.fi}); } }
            }
            if (w < 1) { x = Math.min(x, o.x + o.w - 1); w = 1; }
            if (h < 1) { y = Math.min(y, o.y + o.h - 1); h = 1; }
            if (o.kind === 'group' && o.w && o.h) {
              // A group scales its layers.
              const sx = w / o.w, sy = h / o.h;
              const scale = (c, k) => { const n = {...c, x: Math.round(c.x * sx), y: Math.round(c.y * sy), w: Math.round(c.w * sx), h: Math.round(c.h * sy)}; if (c.font) n.font = {...c.font, size: Math.max(4, Math.round(c.font.size * Math.min(sx, sy)))}; if (c.children) n.children = c.children.map((x2) => scale(x2, k + 1)); return n; };
              l.children = o.children.map((c) => scale(c, 0));
            }
            Object.assign(l, {x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h)});
            setGuides(lines); commit();
          }
        };
        const onUp = () => {
          const g = drag.current; drag.current = null; setGuides([]);
          if (!g) return;
          if (g.kind === 'frameDraw') {
            const r = drawing; setDrawing(null);
            if (!r || r.w < 8 || r.h < 8) addFrame('desktop', {x: Math.round(g.start.x), y: Math.round(g.start.y), w: 1440, h: 1024});
            else addFrame(null, {x: r.x, y: r.y, w: r.w, h: r.h});
            return;
          }
          if (g.kind === 'pen') {
            setDrawing(null);
            const xs = g.pts.map((q) => q[0]), ys = g.pts.map((q) => q[1]);
            const x0 = Math.min(...xs), y0 = Math.min(...ys); const w = Math.max(1, Math.max(...xs) - x0), hh = Math.max(1, Math.max(...ys) - y0);
            const l = baseLayer('path', x0, y0, w, hh);
            l.points = g.pts.map((q) => [Math.round((q[0] - x0) / w * 1000), Math.round((q[1] - y0) / hh * 1000)]);
            addLayer(g.hit.frame, l); return;
          }
          if (g.kind === 'frameMove') { if (g.moved) setFrame(g.id, {}); return; }
          if (g.kind === 'draw') {
            const l = g.layer; setDrawing(null);
            if (l.kind !== 'line' && (l.w < 4 || l.h < 4)) { const dw = l.kind === 'text' ? 240 : l.kind === 'sticky' ? 200 : 120, dh = l.kind === 'text' ? 48 : l.kind === 'sticky' ? 200 : 120; l.w = dw; l.h = dh; }
            if (l.kind === 'line' && Math.hypot(l.w, l.h) < 4) { l.w = 160; l.h = 0; }
            addLayer(g.hit.frame, l); setTool('select');
            if (l.kind === 'text' || l.kind === 'sticky') { setTab('inspect'); setPanels((x) => ({...x, r: true})); setTimeout(() => document.getElementById('vds-text')?.select(), 50); }
            return;
          }
          if ((g.kind === 'move' && g.moved) || g.kind === 'resize') { const at = locate(D(), g.id); if (at) queue({op: 'set_layer', layer: at.layer}); }
        };
        const onDouble = (e) => {
          // The pointer capture of the press retargets the double click: find what is under it.
          const node = (document.elementFromPoint(e.clientX, e.clientY) || e.target).closest?.('[data-layer]'); if (!node || readOnly) return;
          const path = pathTo(node.getAttribute('data-layer'));
          const i = path.findIndex((x) => x.layer.id === sel?.id);
          const at = path[Math.min(path.length - 1, i + 1)]; if (!at) return;
          setSel({kind: 'layer', id: at.layer.id}); setTab('inspect'); setPanels((p) => ({...p, r: true}));
          if (at.layer.kind === 'text' || at.layer.kind === 'sticky') setTimeout(() => document.getElementById('vds-text')?.select(), 30);
        };
        const pickTool = (t) => {
          setPop(null);
          if (t === 'image') { imageAt.current = null; pickImage(); return; }
          if (SHAPES.includes(t)) setShape(t);
          setTool(t);
        };
        /** The layers from the top of a frame down to this one. */
        const pathTo = (leaf) => { const out = []; let at = locate(D(), leaf); while (at) { out.unshift(at); at = at.parent ? locate(D(), at.parent.id) : null; } return out; };
        const pickImage = () => {
          const url = window.prompt('Image address (https). Leave it empty to upload a file instead.', 'https://');
          if (url === null) return;
          if (url.trim() && url.trim() !== 'https://') { if (!/^https:\/\/\S+$/.test(url.trim())) { setError('Use an https:// image address.'); return; } placeImage(url.trim(), 400, 300); return; }
          fileRef.current?.click();
        };
        const placeImage = (src, iw, ih) => {
          const where = imageAt.current || (D().frames[0] ? {frame: D().frames.find((f) => f.id === (sel?.kind === 'frame' ? sel.id : locate(D(), sel?.id)?.frame.id)) || D().frames[0], x: null, y: null} : null);
          if (!where) { setError('Add a frame first.'); return; }
          const f = where.frame; const s = Math.min(1, (f.w * 0.6) / iw, (f.h * 0.6) / ih);
          const w = Math.round(iw * s), hgt = Math.round(ih * s);
          const l = baseLayer('image', where.x ?? (f.w - w) / 2, where.y ?? (f.h - hgt) / 2, w, hgt); l.src = src;
          imageAt.current = null; addLayer(f, l); setTool('select');
        };

        // ----------------------------------------------------------------------- keyboard
        const onKey = (e) => {
          if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
          const k = e.key;
          if ((e.metaKey || e.ctrlKey) && (k === '=' || k === '+')) { e.preventDefault(); const r = canvasRef.current.getBoundingClientRect(); zoomAt(1.25, r.width / 2, r.height / 2); return; }
          if ((e.metaKey || e.ctrlKey) && k === '-') { e.preventDefault(); const r = canvasRef.current.getBoundingClientRect(); zoomAt(0.8, r.width / 2, r.height / 2); return; }
          if (e.shiftKey && k === '!') { fitAll(); return; }
          if (readOnly) return;
          if (sel?.kind === 'layer') {
            const at = locate(D(), sel.id); if (!at) return;
            if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); removeLayer(sel.id); return; }
            if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'd') { e.preventDefault(); duplicate(sel.id); return; }
            if ((e.metaKey || e.ctrlKey) && k === ']') { e.preventDefault(); arrange(sel.id, e.altKey ? 'front' : 'forward'); return; }
            if ((e.metaKey || e.ctrlKey) && k === '[') { e.preventDefault(); arrange(sel.id, e.altKey ? 'back' : 'backward'); return; }
            const step = e.shiftKey ? 10 : 1;
            const d = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[k];
            if (d && !at.layer.locked) { e.preventDefault(); patchLayer(sel.id, {x: at.layer.x + d[0], y: at.layer.y + d[1]}); return; }
          }
          if (k === 'Escape') { setSel(null); setTool('select'); setPop(null); return; }
          if (!e.metaKey && !e.ctrlKey && !e.altKey) { const t = TOOLS.find((x) => x[1] === k.toUpperCase()); if (t) pickTool(t[0]); }
        };

        // ------------------------------------------------------------------ comments, ask
        const commentAct = async (input) => {
          try {
            const d = await post('/design/comment', {id, name: me, ...input});
            setState((s) => ({...s, comments: d.comments, stamp: d.stamp})); stampRef.current = null;
            if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
            return true;
          } catch (e) { setError(e.message); return false; }
        };
        useEffect(() => {
          if (!waiting || !state?.comments) return;
          const c = state.comments.find((x) => x.id === waiting.commentId);
          if ((c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000)) || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
        }, [state?.comments, waiting]);
        useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);
        // Ask: the AskBar sends the request with the frame or layer selected.
        const askAgent = async (text) => {
          await flush();
          const d = await post('/design/ask', {id, text, anchor: sel?.id || ''});
          setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId})); stampRef.current = null;
        };
        const showVersion = async (number) => {
          if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
          try { const r = await fetch(API + '/raw?id=' + encodeURIComponent(id) + '&version=' + number, {credentials: 'same-origin', cache: 'no-store'}); const d = JSON.parse(await r.text()); setPreview({number, design: flatten(d)}); setHistory(false); setSel(null); } catch (e) { setError(e.message); }
        };
        const restore = async () => {
          if (!preview) return;
          try { await flush(); await post('/design/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; const d = await get('/design?id=' + encodeURIComponent(id)); adopt(d); } catch (e) { setError(e.message); }
        };

        if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Design', type: 'design', label: 'Design'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
        if (!state?.design || !designRef.current) return h(ArtifactShell, {onClose, embedded, title: 'Design', type: 'design', label: 'Design'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
        const a = state.artifact;
        const design = preview ? preview.design : designRef.current;
        const pos = layout(design);
        const sys = preview ? preview.design.system : (state.designSystem ?? designRef.current.system ?? null);
        const pageOf = design.pages.find((p) => p.id === page) || design.pages[0];
        const onPage = (f) => f.page === pageOf?.id;
        const pageEmpty = !design.frames.some(onPage);
        const selAt = sel?.kind === 'layer' ? locate(design, sel.id) : null;
        const selFrame = sel?.kind === 'frame' ? design.frames.find((f) => f.id === sel.id) : selAt?.frame || null;
        const comments = state.comments || [];
        const openComments = comments.filter((c) => !c.resolved);
        const anchorName = (anchor) => design.frames.find((f) => f.id === anchor)?.name || locate(design, anchor)?.layer.name || '';

        // ------------------------------------------------------------------------ canvas
        const z = view.z;
        const frameEls = design.frames.map((f, i) => !onPage(f) ? null : h('g', {key: f.id, transform: 'translate(' + pos[i].x + ' ' + pos[i].y + ')'},
          h('text', {'data-frame': f.id, x: 0, y: -8 / z, fontSize: 12 / z, fill: sel?.id === f.id ? '#6a4fd6' : '#77756f', style: {cursor: readOnly ? 'default' : 'move', fontFamily: FONT_CSS.sans}}, f.name + '  ' + f.w + ' \u00d7 ' + f.h),
          h('clipPath', {id: 'vds-clip-' + f.id}, h('rect', {width: f.w, height: f.h})),
          h('rect', {width: f.w, height: f.h, fill: f.fill === 'none' ? '#fff' : f.fill, style: {filter: 'drop-shadow(0 1px 3px rgba(0,0,0,.18))'}}),
          h('g', {clipPath: 'url(#vds-clip-' + f.id + ')', dangerouslySetInnerHTML: {__html: layersSvg(f, true, sys)}}),
          drawing && drawing.kind === 'pen' && drag.current?.hit?.frame.id === f.id ? h('polyline', {points: drawing.pts.map((q) => q[0] + ',' + q[1]).join(' '), fill: 'none', stroke: '#1f1f1f', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round'})
            : drawing && drawing.kind !== 'frame' && drag.current?.hit?.frame.id === f.id ? h('g', {dangerouslySetInnerHTML: {__html: layerSvg({...drawing, w: drawing.kind === 'line' ? drawing.w : Math.max(1, drawing.w), h: drawing.kind === 'line' ? drawing.h : Math.max(1, drawing.h), fill: drawing.kind === 'text' ? '#6a4fd61a' : drawing.fill}, [], false, true, sys)}}) : null,
          sel?.id === f.id ? h('rect', {width: f.w, height: f.h, fill: 'none', stroke: '#6a4fd6', strokeWidth: 1.5 / z, pointerEvents: 'none'}) : null));
        const frameDraft = drawing?.kind === 'frame' ? h('g', {pointerEvents: 'none'}, h('rect', {x: drawing.x, y: drawing.y, width: drawing.w, height: drawing.h, fill: '#ffffff', stroke: '#6a4fd6', strokeWidth: 1.5 / z}),
          h('text', {x: drawing.x, y: drawing.y - 8 / z, fontSize: 12 / z, fill: '#6a4fd6', style: {fontFamily: FONT_CSS.sans}}, drawing.w + ' \u00d7 ' + drawing.h)) : null;
        let selection = null;
        if (selAt && !preview) {
          const l = selAt.layer; const fp = pos[selAt.fi];
          const x = fp.x + selAt.ox + l.x, y = fp.y + selAt.oy + l.y;
          const hs = 8 / z;
          if (l.kind === 'line') {
            selection = h('g', null, h('line', {x1: x, y1: y, x2: x + l.w, y2: y + l.h, stroke: '#6a4fd6', strokeWidth: 1 / z, pointerEvents: 'none'}),
              !l.locked ? [['p1', x, y], ['p2', x + l.w, y + l.h]].map(([k2, hx, hy]) => h('rect', {key: k2, 'data-handle': k2, x: hx - hs / 2, y: hy - hs / 2, width: hs, height: hs, fill: '#fff', stroke: '#6a4fd6', strokeWidth: 1 / z, style: {cursor: 'move'}})) : null);
          } else {
            selection = h('g', {transform: l.rot ? 'rotate(' + l.rot + ' ' + (x + l.w / 2) + ' ' + (y + l.h / 2) + ')' : undefined},
              h('rect', {x, y, width: Math.max(0, l.w), height: Math.max(0, l.h), fill: 'none', stroke: '#6a4fd6', strokeWidth: 1.5 / z, pointerEvents: 'none'}),
              !l.locked ? HANDLES.map(([k2, fx, fy]) => h('rect', {key: k2, 'data-handle': k2, x: x + l.w * fx - hs / 2, y: y + l.h * fy - hs / 2, width: hs, height: hs, fill: '#fff', stroke: '#6a4fd6', strokeWidth: 1 / z, style: {cursor: k2 + '-resize'}})) : null,
              h('text', {x: x + l.w / 2, y: y + l.h + 16 / z, fontSize: 11 / z, textAnchor: 'middle', fill: '#6a4fd6', pointerEvents: 'none', style: {fontFamily: FONT_CSS.sans}}, Math.round(l.w) + ' \u00d7 ' + Math.round(l.h)));
          }
        }
        const guideEls = guides.map((g, i) => { const fp = pos[g.fi]; const f = design.frames[g.fi]; return g.v ? h('line', {key: i, x1: fp.x + g.at, x2: fp.x + g.at, y1: fp.y - 20, y2: fp.y + f.h + 20, stroke: '#e5484d', strokeWidth: 1 / z, pointerEvents: 'none'}) : h('line', {key: i, y1: fp.y + g.at, y2: fp.y + g.at, x1: fp.x - 20, x2: fp.x + f.w + 20, stroke: '#e5484d', strokeWidth: 1 / z, pointerEvents: 'none'}); });
        // Comment pins at the corner of what they are about.
        const pins = openComments.map((c) => {
          const fi = design.frames.findIndex((f) => f.id === c.blockId); let px, py;
          if (fi >= 0) { if (!onPage(design.frames[fi])) return null; px = pos[fi].x + design.frames[fi].w; py = pos[fi].y; } else { const at = locate(design, c.blockId); if (!at || !onPage(at.frame)) return null; px = pos[at.fi].x + at.ox + at.layer.x + Math.max(0, at.layer.w); py = pos[at.fi].y + at.oy + at.layer.y; }
          return h('g', {key: c.id, transform: 'translate(' + px + ' ' + py + ') scale(' + 1 / z + ')', style: {cursor: 'pointer'}, onPointerDown: (e) => { e.stopPropagation(); setTab('comments'); setPanels((p) => ({...p, r: true})); }},
            h('path', {d: 'M0 0h22a0 0 0 0 1 0 0v16a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6z', transform: 'translate(2 -24)', fill: '#e0a43a', stroke: '#fff', strokeWidth: 1.5}),
            h('text', {x: 13, y: -9, fontSize: 11, textAnchor: 'middle', fill: '#fff', style: {fontFamily: FONT_CSS.sans, fontWeight: 600}}, String(c.messages.length)));
        });

        // Menus open from a button of the canvas: under it, or above it for the bottom bar.
        const popAt = (ev, kind, up = false) => {
          ev.stopPropagation();
          const r = ev.currentTarget.getBoundingClientRect(); const c = canvasRef.current.getBoundingClientRect();
          setPop((p0) => (p0?.kind === kind ? null : {kind, x: Math.max(8, Math.min(r.left - c.left, c.width - 230)), y: up ? c.bottom - r.top + 6 : r.bottom - c.top + 6, up}));
        };
        const shapeTool = SHAPES.includes(tool) ? tool : shape;
        const barBtn = (t, title, icon, onClick, extra = {}) => h('button', {key: t, type: 'button', title, 'aria-label': title, 'aria-pressed': tool === t, 'data-testid': 'design-tool-' + t, onClick, ...extra}, icon);
        const toolbar = h('div', {className: 'vds-float vds-bar', role: 'toolbar', 'aria-label': 'Tools', 'data-testid': 'design-bar', onPointerDown: (e) => e.stopPropagation()},
          h('button', {type: 'button', className: 'vds-mob', title: 'Layers', 'aria-label': 'Layers', onClick: () => setPanels((p) => ({...p, l: !p.l}))}, '\u2630'),
          barBtn('select', 'Select (V)', DI(DICONS.select), () => pickTool('select')),
          barBtn('hand', 'Hand (H)', DI(DICONS.hand), () => pickTool('hand')),
          readOnly ? null : [
            barBtn('text', 'Text (T)', DI(DICONS.text), () => pickTool('text')),
            barBtn('frame', 'Artboard (F)', DI(DICONS.frame), () => pickTool('frame')),
            barBtn('sticky', 'Sticky note (S)', DI(DICONS.sticky), () => pickTool('sticky')),
            barBtn('pen', 'Pen (P)', DI(DICONS.pen), () => pickTool('pen')),
            h('button', {key: 'shape', type: 'button', title: shapeTool === 'arrow' ? 'Arrow' : LABEL[shapeTool], 'aria-label': shapeTool === 'arrow' ? 'Arrow' : LABEL[shapeTool], 'aria-pressed': SHAPES.includes(tool), 'data-testid': 'design-tool-shape', onClick: () => pickTool(shapeTool)}, DI(DICONS[shapeTool])),
            h('button', {key: 'car', type: 'button', className: 'car', title: 'Shapes', 'aria-label': 'Shapes', 'aria-haspopup': 'menu', 'aria-expanded': pop?.kind === 'shape', 'data-testid': 'design-shapes', onClick: (ev) => popAt(ev, 'shape', true)}, DI(DICONS.caret, 12)),
          ],
          h('span', {className: 'sep'}),
          readOnly ? null : h('button', {type: 'button', title: 'Comment', 'aria-label': 'Comment', 'data-testid': 'design-comment-btn', onClick: () => { setDraft({anchor: sel?.id || design.frames.find(onPage)?.id || ''}); setTab('comments'); setPanels((p) => ({...p, r: true})); }}, DI(DICONS.comment)),
          readOnly ? null : h(AskButton, {onClick: () => { setPop(null); setAskOpen((v) => !v); }}),
          h('button', {type: 'button', className: 'vds-mob', title: 'Inspector', 'aria-label': 'Inspector', onClick: () => setPanels((p) => ({...p, r: !p.r}))}, '\u2699'));
        const pagePicker = h('div', {className: 'vds-float vds-pages', onPointerDown: (e) => e.stopPropagation()},
          h('button', {type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': pop?.kind === 'pages', 'data-testid': 'design-pages', title: 'Pages', onClick: (ev) => popAt(ev, 'pages')}, pageOf?.name || 'Page 1', DI(DICONS.caret, 14)));
        const zoomBox = h('div', {className: 'vds-float vds-zoom', onPointerDown: (e) => e.stopPropagation()},
          h('button', {type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': pop?.kind === 'zoom', 'data-testid': 'design-zoom', title: 'Zoom', onClick: (ev) => popAt(ev, 'zoom', true)}, Math.round(z * 100) + '%', DI(DICONS.caret, 14)));
        let popEl = null;
        const popStyle = pop ? (pop.up ? {left: pop.kind === 'zoom' ? undefined : pop.x, right: pop.kind === 'zoom' ? 10 : undefined, bottom: pop.y} : {left: pop.x, top: pop.y}) : null;
        const sizeItems = (onPick) => PRESETS.map(([key, name, w, hh]) => h('button', {key, type: 'button', role: 'menuitem', 'data-testid': 'design-preset-' + key, onClick: () => onPick(key)}, name, h('span', null, w + ' \u00d7 ' + hh)));
        if (pop?.kind === 'frame') popEl = h('div', {className: 'vds-pop', style: popStyle, role: 'menu', onPointerDown: (e) => e.stopPropagation()}, sizeItems((key) => addFrame(key)));
        if (pop?.kind === 'shape') popEl = h('div', {className: 'vds-pop', style: popStyle, role: 'menu', onPointerDown: (e) => e.stopPropagation()},
          SHAPES.map((k2) => h('button', {key: k2, type: 'button', role: 'menuitemradio', 'aria-checked': shapeTool === k2, onClick: () => pickTool(k2)}, h('span', {style: {display: 'inline-flex', gap: 8, alignItems: 'center', color: 'inherit'}}, DI(DICONS[k2], 16), k2 === 'arrow' ? 'Arrow' : LABEL[k2]), h('span', null, TOOLS.find((t) => t[0] === k2)[1]))),
          h('hr'), h('button', {type: 'button', role: 'menuitem', onClick: () => pickTool('image')}, h('span', {style: {display: 'inline-flex', gap: 8, alignItems: 'center', color: 'inherit'}}, DI(DICONS.image, 16), 'Image\u2026'), h('span', null, 'I')));
        if (pop?.kind === 'zoom') popEl = h('div', {className: 'vds-pop', style: popStyle, role: 'menu', onPointerDown: (e) => e.stopPropagation()},
          h('button', {type: 'button', role: 'menuitem', onClick: () => zoomTo(Math.min(8, z * 1.25))}, 'Zoom in', h('span', null, '\u2318+')),
          h('button', {type: 'button', role: 'menuitem', onClick: () => zoomTo(Math.max(0.02, z * 0.8))}, 'Zoom out', h('span', null, '\u2318\u2212')),
          h('button', {type: 'button', role: 'menuitem', 'data-testid': 'design-zoom-fit', onClick: () => { setPop(null); fitAll(); }}, 'Zoom to fit', h('span', null, '\u21e71')),
          h('hr'), ZOOMS.map((v) => h('button', {key: v, type: 'button', role: 'menuitemradio', 'aria-checked': Math.abs(z - v) < 0.005, onClick: () => zoomTo(v)}, Math.round(v * 100) + '%')));
        if (pop?.kind === 'pages') popEl = h('div', {className: 'vds-pop', style: popStyle, role: 'menu', 'data-testid': 'design-pages-menu', onPointerDown: (e) => e.stopPropagation()},
          design.pages.map((p) => pageName?.id === p.id
            ? h('div', {key: p.id, style: {padding: '3px 4px'}}, h('input', {autoFocus: true, defaultValue: p.name, 'aria-label': 'Page name', onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setPageName(null); }, onBlur: (e) => { renamePage(p.id, e.target.value); setPageName(null); }}))
            : h('button', {key: p.id, type: 'button', role: 'menuitemradio', 'aria-checked': p.id === pageOf?.id, onClick: () => goPage(p.id)}, p.name, h('span', null, String(design.frames.filter((f) => f.page === p.id).length)))),
          readOnly ? null : [h('hr', {key: 'hr'}),
            h('button', {key: 'add', type: 'button', role: 'menuitem', 'data-testid': 'design-page-add', onClick: addPage}, 'Add a page'),
            h('button', {key: 'ren', type: 'button', role: 'menuitem', onClick: () => setPageName({id: pageOf.id})}, 'Rename \u201c' + (pageOf?.name || '') + '\u201d'),
            design.pages.length > 1 ? h('button', {key: 'del', type: 'button', role: 'menuitem', style: {color: '#c0392b'}, onClick: () => deletePage(pageOf.id)}, 'Delete \u201c' + (pageOf?.name || '') + '\u201d') : null]);
        if (pop?.kind === 'export') {
          const f = selFrame || design.frames.find(onPage);
          const run = (kind) => { setPop(null); exportFrame(f, kind, sys).catch((e) => setError(e.message)); };
          popEl = h('div', {className: 'vds-pop', style: popStyle, role: 'menu'},
            h('button', {type: 'button', role: 'menuitem', onClick: () => run('png')}, 'PNG', h('span', null, f?.name || '')),
            h('button', {type: 'button', role: 'menuitem', onClick: () => run('svg')}, 'SVG', h('span', null, f?.name || '')));
        }
        const emptyEl = pageEmpty ? h('div', {className: 'vds-empty', 'data-testid': 'design-empty'},
          h('div', {className: 'tips'}, h(TipStage, {type: 'design'})),
          h('p', null, 'This canvas has no artboards yet. Add one, or let the agent add some.'),
          readOnly ? null : h('button', {type: 'button', className: 'vxa-btn primary', 'aria-haspopup': 'menu', 'aria-expanded': pop?.kind === 'frame', 'data-testid': 'design-add-artboard', onPointerDown: (e) => e.stopPropagation(), onClick: (ev) => popAt(ev, 'frame')}, 'Add an artboard'),
          h('div', {onPointerDown: (e) => e.stopPropagation()}, h(DesignSystemPicker, {id}))) : null;
        // ------------------------------------------------------------------- Layers panel
        const layerRows = (list, depth, frame) => [...list].reverse().flatMap((l) => {
          const on = sel?.id === l.id;
          const row = h('div', {key: l.id, className: 'vds-row' + (on ? ' on' : '') + (l.hidden ? ' off' : ''), style: {paddingLeft: 8 + depth * 14}, onClick: () => { setSel({kind: 'layer', id: l.id}); setTab('inspect'); }, onDoubleClick: () => !readOnly && setRenaming(l.id), 'data-testid': 'design-layer-row'},
            h('span', {style: {width: 14, opacity: .6, textAlign: 'center'}}, {rect: '\u25ad', ellipse: '\u25ef', text: 'T', image: '\u25a3', line: '\u2571', group: '\u25a4'}[l.kind]),
            renaming === l.id ? h('input', {autoFocus: true, defaultValue: l.name, onClick: (e) => e.stopPropagation(), onBlur: (e) => { patchLayer(l.id, {name: e.target.value.trim() || l.name}); setRenaming(null); }, onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setRenaming(null); }}) : h('b', null, l.name),
            readOnly ? null : h('button', {type: 'button', title: l.locked ? 'Unlock' : 'Lock', 'aria-pressed': Boolean(l.locked), onClick: (e) => { e.stopPropagation(); patchLayer(l.id, {locked: !l.locked || undefined}); }}, l.locked ? '\ud83d\udd12' : '\ud83d\udd13'),
            readOnly ? null : h('button', {type: 'button', title: l.hidden ? 'Show' : 'Hide', 'aria-pressed': Boolean(l.hidden), onClick: (e) => { e.stopPropagation(); patchLayer(l.id, {hidden: !l.hidden || undefined}); }}, l.hidden ? '\u25cc' : '\u25c9'));
          return [row, ...(l.children ? layerRows(l.children, depth + 1, frame) : [])];
        });
        const layersPanel = h('div', {className: 'vds-side l' + (panels.l ? '' : ' hide'), 'aria-label': 'Layers'},
          h('h4', {style: {display: 'flex', alignItems: 'center'}}, h('span', {style: {flex: 1}}, 'Layers'), h('button', {type: 'button', className: 'vxa-btn icon vds-mob', style: {height: 22, minWidth: 22}, 'aria-label': 'Close the layers', onClick: () => setPanels((p) => ({...p, l: false}))}, h(Close))),
          h('div', {className: 'vds-scroll'}, !pageEmpty ? design.frames.filter(onPage).map((f) => h('div', {key: f.id},
            h('div', {className: 'vds-row fr' + (sel?.id === f.id ? ' on' : ''), onClick: () => setSel({kind: 'frame', id: f.id}), onDoubleClick: () => !readOnly && setRenaming(f.id)},
              h('span', {style: {width: 14, opacity: .6, textAlign: 'center'}}, '#'),
              renaming === f.id ? h('input', {autoFocus: true, defaultValue: f.name, onBlur: (e) => { setFrame(f.id, {name: e.target.value.trim() || f.name}); setRenaming(null); }, onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setRenaming(null); }}) : h('b', null, f.name),
              h('button', {type: 'button', title: 'Zoom to frame', onClick: (e) => { e.stopPropagation(); const i = design.frames.indexOf(f); focusOn(pos[i].x, pos[i].y, f.w, f.h); }}, '\u2922')),
            layerRows(f.layers, 1, f))) : h('div', {className: 'vds-note'}, 'No artboards on this page yet. Add one with the Artboard tool (F).')));

        // -------------------------------------------------------------------- Inspector
        const num = (label, value, onSet, opts = {}) => h('div', {className: 'vds-f' + (opts.wide ? ' w' : ''), key: label},
          h('label', null, label),
          h('input', {className: 'vds-in', type: 'number', step: opts.step || 1, min: opts.min, max: opts.max, value: Number.isFinite(value) ? Math.round(value * 100) / 100 : '', disabled: readOnly,
            onChange: (e) => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onSet(n); }}));
        const color = (label, value, onSet) => h('div', {className: 'vds-f w', key: label},
          h('label', {style: {width: 44}}, label),
          h('div', {className: 'vds-col', style: {flex: 1}},
            h('input', {type: 'color', value: hex6(value), disabled: readOnly, 'aria-label': label, onChange: (e) => onSet(e.target.value)}),
            h('input', {className: 'vds-in', value: value || 'none', disabled: readOnly, onChange: (e) => onSet(e.target.value.trim()), 'aria-label': label + ' value'}),
            value && value !== 'none' ? h('button', {type: 'button', className: 'vxa-btn icon', style: {height: 26, minWidth: 22}, title: 'None', disabled: readOnly, onClick: () => onSet('none')}, '\u2298') : null));
        // Colours to pick: the design system's first (named), then the design's own.
        const sysColors = sys?.colors ? Object.entries(sys.colors).map(([k2, c]) => ({c, title: sys.name + ': ' + k2 + ' ' + c})) : [];
        const allColors = [...sysColors, ...(design.styles?.colors || []).filter((c) => !sysColors.some((x) => x.c === c)).map((c) => ({c, title: c}))];
        const swatches = (onPick) => allColors.length ? h('div', {className: 'vds-sw', style: {marginTop: 6}, 'data-testid': 'design-swatches'}, allColors.map(({c, title}) => h('button', {key: title, type: 'button', title, 'aria-label': title, style: {background: c}, disabled: readOnly, onClick: () => onPick(c)}))) : null;
        let inspector;
        if (selAt) {
          const l = selAt.layer; const set = (patch) => patchLayer(l.id, patch);
          inspector = h('div', null,
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, l.arrow ? 'Arrow' : LABEL[l.kind]),
              h('input', {className: 'vds-in', value: l.name, disabled: readOnly, 'aria-label': 'Name', onChange: (e) => set({name: e.target.value})})),
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Position'),
              h('div', {className: 'vds-grid'}, num('X', l.x, (v) => set({x: v})), num('Y', l.y, (v) => set({y: v})), num('W', l.w, (v) => set({w: l.kind === 'line' ? v : Math.max(0, v)})), num('H', l.h, (v) => set({h: l.kind === 'line' ? v : Math.max(0, v)})),
                l.kind !== 'group' ? num('\u21bb', l.rot || 0, (v) => set({rot: v}), {min: -360, max: 360}) : null,
                ['rect', 'image', 'text'].includes(l.kind) ? num('\u25dc', l.radius || 0, (v) => set({radius: Math.max(0, v)}), {min: 0}) : null),
              selFrame && !selAt.parent ? h('div', {className: 'vds-btns'},
                h('button', {type: 'button', className: 'vxa-btn', title: 'Centre horizontally in the frame', disabled: readOnly, onClick: () => set({x: Math.round((selFrame.w - l.w) / 2)})}, '\u2194 Centre'),
                h('button', {type: 'button', className: 'vxa-btn', title: 'Centre vertically in the frame', disabled: readOnly, onClick: () => set({y: Math.round((selFrame.h - l.h) / 2)})}, '\u2195 Middle')) : null),
            l.kind === 'text' || l.kind === 'sticky' ? h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Text'),
              h('textarea', {id: 'vds-text', className: 'vds-in', value: l.text, disabled: readOnly, 'aria-label': 'Text', 'data-testid': 'design-text', onChange: (e) => set({text: e.target.value})}),
              h('div', {className: 'vds-grid', style: {marginTop: 6}},
                h('select', {className: 'vds-in', value: l.font.family, disabled: readOnly, 'aria-label': 'Font', onChange: (e) => set({font: {family: e.target.value}})}, [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono'], ['rounded', 'Rounded']].map(([v, t]) => h('option', {key: v, value: v}, t))),
                h('select', {className: 'vds-in', value: l.font.weight, disabled: readOnly, 'aria-label': 'Weight', onChange: (e) => set({font: {weight: Number(e.target.value)}})}, [[300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Heavy']].map(([v, t]) => h('option', {key: v, value: v}, t))),
                num('Aa', l.font.size, (v) => set({font: {size: Math.max(4, v)}}), {min: 4}),
                num('\u2195', l.font.lineHeight, (v) => set({font: {lineHeight: Math.max(0.8, Math.min(3, v))}}), {step: 0.05})),
              h('div', {className: 'vxa-seg', style: {marginTop: 6}}, ['left', 'center', 'right'].map((al) => h('button', {key: al, type: 'button', 'aria-pressed': l.font.align === al, disabled: readOnly, onClick: () => set({font: {align: al}})}, al === 'left' ? 'Left' : al === 'center' ? 'Centre' : 'Right')),
                h('button', {type: 'button', 'aria-pressed': Boolean(l.font.italic), disabled: readOnly, onClick: () => set({font: {italic: !l.font.italic || undefined}})}, h('i', null, 'I'))),
              h('div', {style: {marginTop: 6}}, color('Colour', l.font.color, (v) => set({font: {color: v}}))), swatches((c) => set({font: {color: c}})),
              design.styles?.fonts?.length ? h('div', {className: 'vds-btns'}, design.styles.fonts.map((f, i) => h('button', {key: i, type: 'button', className: 'vxa-btn', disabled: readOnly, onClick: () => set({font: {family: f.family, size: f.size, weight: f.weight}})}, f.name))) : null,
              // The design system's fonts, as the text's face; plain sans text without a face draws in them already.
              sys?.fonts && (sys.fonts.heading || sys.fonts.body) ? h('div', {className: 'vds-btns', 'data-testid': 'design-system-fonts'},
                [['Heading', sys.fonts.heading], ['Body', sys.fonts.body]].filter(([, face]) => face).map(([label, face]) => h('button', {key: label, type: 'button', className: 'vxa-btn', 'aria-pressed': l.font.face === face, disabled: readOnly, title: sys.name + ' ' + label.toLowerCase() + ' font', onClick: () => set({font: {face: l.font.face === face ? undefined : face}}), style: {fontFamily: face + ',' + FONT_CSS.sans}}, label + ': ' + face))) : null,
              l.font.face && !(sys?.fonts && [sys.fonts.heading, sys.fonts.body].includes(l.font.face)) ? h('div', {className: 'vds-btns'}, h('button', {type: 'button', className: 'vxa-btn', disabled: readOnly, title: 'Use the family again', onClick: () => set({font: {face: undefined}})}, 'Face: ' + l.font.face + ' \u2715')) : null) : null,
            l.kind === 'image' ? h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Image'),
              h('input', {className: 'vds-in', value: l.src && l.src.startsWith('data:') ? '(uploaded image)' : l.src || '', placeholder: 'https://', disabled: readOnly || (l.src || '').startsWith('data:'), 'aria-label': 'Image address', onChange: (e) => set({src: e.target.value.trim()})}),
              h('div', {className: 'vds-btns'},
                h('button', {type: 'button', className: 'vxa-btn', disabled: readOnly, onClick: () => { imageAt.current = {replace: l.id}; fileRef.current?.click(); }}, 'Upload\u2026'),
                h('button', {type: 'button', className: 'vxa-btn', 'aria-pressed': l.fit === 'contain', disabled: readOnly, onClick: () => set({fit: l.fit === 'contain' ? 'cover' : 'contain'})}, l.fit === 'contain' ? 'Fit: contain' : 'Fit: cover'))) : null,
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Appearance'),
              !['line', 'group', 'path'].includes(l.kind) ? h('div', null, color(l.kind === 'text' ? 'Back' : 'Fill', l.fill, (v) => set({fill: v})), swatches((c) => set({fill: c}))) : null,
              l.kind !== 'group' ? h('div', {style: {marginTop: 6}}, color('Stroke', l.stroke, (v) => set({stroke: v, strokeWidth: l.strokeWidth || (v === 'none' ? 0 : 1)})),
                l.kind === 'line' || l.kind === 'path' ? swatches((c) => set({stroke: c})) : null,
                h('div', {className: 'vds-grid', style: {marginTop: 6}}, num('\u2500', l.strokeWidth || 0, (v) => set({strokeWidth: Math.max(0, v)}), {min: 0})),
                l.kind === 'line' ? h('label', {className: 'vds-f w', style: {marginTop: 8, gap: 6}}, h('input', {type: 'checkbox', checked: Boolean(l.arrow), disabled: readOnly, onChange: (e) => set({arrow: e.target.checked || undefined, name: l.name === 'Line' || l.name === 'Arrow' ? (e.target.checked ? 'Arrow' : 'Line') : l.name})}), 'Arrowhead') : null) : null,
              h('div', {className: 'vds-f w', style: {marginTop: 8}}, h('label', {style: {width: 44}}, 'Opacity'),
                h('input', {type: 'range', min: 0, max: 100, value: Math.round((l.opacity ?? 1) * 100), disabled: readOnly, style: {flex: 1}, 'aria-label': 'Opacity', onChange: (e) => set({opacity: Number(e.target.value) / 100})}),
                h('span', {style: {width: 34, textAlign: 'right', fontSize: 11}}, Math.round((l.opacity ?? 1) * 100) + '%')),
              h('label', {className: 'vds-f w', style: {marginTop: 8, gap: 6}}, h('input', {type: 'checkbox', checked: Boolean(l.shadow), disabled: readOnly, onChange: (e) => set({shadow: e.target.checked ? {x: 0, y: 4, blur: 16, color: 'rgba(0,0,0,0.2)'} : undefined})}), 'Shadow'),
              l.shadow ? h('div', {className: 'vds-grid', style: {marginTop: 6}}, num('X', l.shadow.x, (v) => set({shadow: {...l.shadow, x: v}})), num('Y', l.shadow.y, (v) => set({shadow: {...l.shadow, y: v}})), num('Bl', l.shadow.blur, (v) => set({shadow: {...l.shadow, blur: Math.max(0, v)}}))) : null),
            readOnly ? null : h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Arrange'),
              h('div', {className: 'vds-btns'},
                h('button', {type: 'button', className: 'vxa-btn', title: 'Bring to front', onClick: () => arrange(l.id, 'front')}, '\u2912 Front'),
                h('button', {type: 'button', className: 'vxa-btn', title: 'Bring forward', onClick: () => arrange(l.id, 'forward')}, '\u2191'),
                h('button', {type: 'button', className: 'vxa-btn', title: 'Send backward', onClick: () => arrange(l.id, 'backward')}, '\u2193'),
                h('button', {type: 'button', className: 'vxa-btn', title: 'Send to back', onClick: () => arrange(l.id, 'back')}, '\u2913 Back')),
              h('div', {className: 'vds-btns'},
                h('button', {type: 'button', className: 'vxa-btn', onClick: () => duplicate(l.id)}, 'Duplicate'),
                h('button', {type: 'button', className: 'vxa-btn', onClick: () => { setDraft({anchor: l.id}); setTab('comments'); }}, 'Comment'),
                h('button', {type: 'button', className: 'vxa-btn', onClick: () => setAskOpen(true)}, '\u2726 Ask'),
                h('button', {type: 'button', className: 'vxa-btn', style: {color: '#c0392b'}, onClick: () => removeLayer(l.id)}, 'Delete'))));
        } else if (selFrame) {
          const f = selFrame; const set = (patch) => setFrame(f.id, patch);
          inspector = h('div', null,
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Frame'), h('input', {className: 'vds-in', value: f.name, disabled: readOnly, 'aria-label': 'Frame name', onChange: (e) => set({name: e.target.value})})),
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Size'),
              h('select', {className: 'vds-in', value: PRESETS.find((p) => p[2] === f.w && p[3] === f.h)?.[0] || '', disabled: readOnly, 'aria-label': 'Preset', onChange: (e) => { const p = PRESETS.find((x) => x[0] === e.target.value); if (p) set({w: p[2], h: p[3]}); }},
                h('option', {value: ''}, 'Custom'), PRESETS.map(([k2, name, w, hh]) => h('option', {key: k2, value: k2}, name + ' ' + w + '\u00d7' + hh))),
              h('div', {className: 'vds-grid', style: {marginTop: 6}}, num('W', f.w, (v) => set({w: Math.max(1, Math.min(10000, v))})), num('H', f.h, (v) => set({h: Math.max(1, Math.min(10000, v))})))),
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Fill'), color('Fill', f.fill, (v) => set({fill: v})), swatches((c) => set({fill: c}))),
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Export'),
              h('div', {className: 'vds-btns'},
                h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'design-export-png', onClick: () => exportFrame(f, 'png', sys).catch((e) => setError(e.message))}, 'PNG'),
                h('button', {type: 'button', className: 'vxa-btn', onClick: () => exportFrame(f, 'svg', sys).catch((e) => setError(e.message))}, 'SVG'))),
            readOnly ? null : h('div', {className: 'vds-sec'}, h('div', {className: 'vds-btns'},
              h('button', {type: 'button', className: 'vxa-btn', onClick: () => { setDraft({anchor: f.id}); setTab('comments'); }}, 'Comment'),
              h('button', {type: 'button', className: 'vxa-btn', onClick: () => setAskOpen(true)}, '\u2726 Ask'),
              h('button', {type: 'button', className: 'vxa-btn', style: {color: '#c0392b'}, onClick: () => removeFrame(f.id)}, 'Delete frame'))));
        } else {
          const st = design.styles || {colors: [], fonts: []};
          inspector = h('div', null,
            h('div', {className: 'vds-sec', 'data-testid': 'design-system-section'}, h('h4', {style: {padding: '6px 0'}}, 'Design system'),
              sys ? h('div', null,
                h('div', {style: {fontWeight: 600, marginBottom: 6}}, sys.name),
                swatches(() => {}),
                sys.fonts ? h('div', {className: 'vds-note', style: {padding: '6px 0 0'}}, [sys.fonts.heading && 'Headings: ' + sys.fonts.heading, sys.fonts.body && 'Body: ' + sys.fonts.body, 'Radius: ' + (sys.radius ?? 0) + ' px'].filter(Boolean).join(' \u00b7 ')) : null) : null,
              readOnly ? null : h(DesignSystemPicker, {id})),
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Colours'),
              h('div', {className: 'vds-sw'}, st.colors.map((c) => h('button', {key: c, type: 'button', title: 'Remove ' + c, style: {background: c}, disabled: readOnly, onClick: () => setStyles({...st, colors: st.colors.filter((x) => x !== c)})})),
                readOnly ? null : h('label', {title: 'Add a colour', style: {width: 20, height: 20, borderRadius: 5, border: '1px dashed #8a8f98', display: 'grid', placeItems: 'center', cursor: 'pointer', fontSize: 13}}, '+',
                  h('input', {type: 'color', style: {width: 0, height: 0, opacity: 0, position: 'absolute'}, onChange: (e) => setStyles({...st, colors: [...new Set([...st.colors, e.target.value])].slice(0, 40)})})))),
            h('div', {className: 'vds-sec'}, h('h4', {style: {padding: '6px 0'}}, 'Text styles'),
              st.fonts.length ? st.fonts.map((f, i) => h('div', {key: i, style: {fontFamily: FONT_CSS[f.family], fontSize: Math.min(22, f.size / 2 + 6), fontWeight: f.weight, padding: '2px 0'}}, f.name + ' \u00b7 ' + f.size)) : h('div', {className: 'vds-note', style: {padding: 0}}, 'None yet. Ask the agent to set up a type scale.')),
            h('div', {className: 'vds-note'}, 'Select an artboard or a layer to change it. Draw with the bar below; drag to move, the handles to resize (Shift keeps proportions), arrows to nudge. Comment with @Vertex to ask the agent.'));
        }
        const commentCard = (c) => h('div', {key: c.id, className: 'vxd-card' + (draft?.thread === c.id ? ' on' : ''), style: {position: 'static', marginBottom: 10}, onClick: () => { const fr = design.frames.find((f) => f.id === c.blockId) || locate(design, c.blockId)?.frame; if (fr && fr.page !== pageOf?.id) goPage(fr.page); if (design.frames.some((f) => f.id === c.blockId)) setSel({kind: 'frame', id: c.blockId}); else if (locate(design, c.blockId)) setSel({kind: 'layer', id: c.blockId}); setDraft((d) => d?.thread === c.id ? d : {thread: c.id}); }, 'data-testid': 'design-comment'},
          h('div', {className: 'q'}, 'on ' + (anchorName(c.blockId) || c.quote || 'the design')),
          c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
            h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
            h('p', null, m.text))),
          waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
          c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
            : draft?.thread === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null);
        const commentsPanel = h('div', {className: 'vds-cm'},
          draft?.anchor !== undefined ? h('div', {className: 'vxd-card on', style: {position: 'static', marginBottom: 10}, 'data-testid': 'design-comment-draft'},
            h('div', {className: 'q'}, 'on ' + (anchorName(draft.anchor) || 'the design')),
            h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', anchor: draft.anchor, text})) setDraft(null); }, onCancel: () => setDraft(null)})) : null,
          openComments.length || draft ? openComments.map(commentCard) : h('div', {className: 'vds-note'}, 'No comments. Select a frame or a layer and press Comment; @Vertex asks the agent.'),
          comments.some((c) => c.resolved) ? h('details', null, h('summary', {style: {fontSize: 12, color: '#8a8f98', cursor: 'pointer'}}, 'Resolved'), comments.filter((c) => c.resolved).map(commentCard)) : null);
        const rightPanel = h('div', {className: 'vds-side r' + (panels.r ? '' : ' hide')},
          h('div', {className: 'vds-tabs'},
            h('button', {type: 'button', 'aria-pressed': tab === 'inspect', onClick: () => setTab('inspect')}, 'Design'),
            h('button', {type: 'button', 'aria-pressed': tab === 'comments', onClick: () => setTab('comments'), 'data-testid': 'design-comments-tab'}, 'Comments' + (openComments.length ? ' ' + openComments.length : '')),
            h('button', {type: 'button', className: 'vds-mob', style: {flex: 'none', width: 28}, 'aria-label': 'Close the panel', onClick: () => setPanels((p) => ({...p, r: false}))}, h(Close))),
          h('div', {className: 'vds-scroll'}, tab === 'inspect' ? inspector : commentsPanel));

        const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
        return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'design', label: 'Design', wide: true,
          meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : 'Design', a.projectName || null].filter(Boolean).join(' \u00b7 '),
          right: [
            h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, waiting && !waiting.commentId ? 'Vertex is editing\u2026' : saving),
            state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this design', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
            h('button', {key: 'ren', type: 'button', className: 'vxa-btn vxa-wide', title: 'Rename', onClick: async () => { const t = window.prompt('Design title', a.title); if (!t?.trim()) return; try { await flush(); const d = await post('/design/ops', {id, title: t.trim()}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); } }}, 'Rename'),
            h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'design-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
            h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
          ]},
          sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
          history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
            [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
              h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
          preview ? h('div', {className: 'vxa-ask', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}},
            h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
            h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
            h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
          error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
          h('div', {className: 'vds-wrap'},
            layersPanel,
            h('div', {className: 'vds-canvas', ref: canvasRef, tabIndex: 0, onKeyDown: onKey, 'data-testid': 'design-canvas', onClick: () => pop && setPop(null), style: {cursor: tool === 'select' ? 'default' : tool === 'hand' ? 'grab' : 'crosshair'}},
              h('svg', {className: 'vds-svg', onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp, onDoubleClick: onDouble},
                h('g', {transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + z + ')'}, frameEls, frameDraft, guideEls, selection, pins)),
              emptyEl, pagePicker, zoomBox, toolbar,
              !askOpen && !readOnly ? h('div', {className: 'vds-pill'}, h(WorkingPill, {id})) : null,
              askOpen && !readOnly ? h('div', {onPointerDown: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation()},
                h(AskBar, {id, onAsk: askAgent, onClose: () => setAskOpen(false), placeholder: sel ? 'Describe a change to the selected ' + (sel.kind === 'frame' ? 'artboard' : 'layer') : 'Describe what to design or change'})) : null,
              popEl),
            rightPanel),
          h('input', {ref: fileRef, type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onChange: async (e) => {
            const file = e.target.files?.[0]; e.target.value = '';
            if (!file) return;
            try {
              const img = await readImage(file);
              if (imageAt.current?.replace) { patchLayer(imageAt.current.replace, {src: img.src}); imageAt.current = null; return; }
              placeImage(img.src, img.w, img.h);
            } catch (err) { setError(err.message || 'Could not read the image.'); }
          }}));
      }

      // The card's picture: the first frame, drawn small by the server (design.js designPreview).
      function DesignThumb({item}) {
        const p = item?.preview;
        if (!p?.svg) return h('div', {className: 'vds-th'}, h('span', {style: {color: '#6a4fd6'}}, h(KindIcon, {type: 'design', size: 34})));
        return h('div', {className: 'vds-th'}, h('img', {alt: '', src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(p.svg)}), p.frames > 1 ? h('em', null, p.frames + ' frames') : null);
      }

      KINDS.design = {label: 'Design', order: 4, beta: false, Editor: ({id, onClose, embedded}) => h(DesignEditor, {id, onClose, embedded}), Thumb: (props) => { ensureDesignStyle(); return h(DesignThumb, props); }};
      KIND_TOOLS.push(['design', 'design']);
    })();
    // kinds/sheet.client.js: the Sheets editor, as Claude's Sheets (Beta): the title, the formula
    // bar with the cell's address and raw input, the grid (column letters, row numbers, widths you
    // drag, charts on it), the floating toolbar at the bottom (bold, italic, underline, align,
    // colours, borders, chart, number formats, dropdown, person, date, checkbox, more, comment,
    // Ask), the import bar of an empty sheet (CSV, Excel, a Google Sheets link, or a file dropped
    // on the grid), the tab strip with +, comments on cells where an @mention calls the agent,
    // versions and Share. Values are computed on the server (kinds/sheet.js); edits are sent cell by
    // cell (/api/artifacts/sheet/ops) and the sheet is read again every 2.5 s.
    const SHEET_CSS = '.vxsh-wrap{flex:1;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);font:13px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}'
      + '.vxsh-tools{display:flex;align-items:center;gap:2px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2);overflow-x:auto;flex:none}.vxsh-tools button,.vxsh-tools select{height:28px;min-width:28px;padding:0 7px;border:0;border-radius:6px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}.vxsh-tools select{border:1px solid rgba(128,128,128,.3)}'
      + '.vxsh-tools button:hover,.vxsh-tools button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxsh-tools button:disabled{opacity:.4;cursor:default}.vxsh-sep{width:1px;height:18px;background:rgba(128,128,128,.25);margin:0 4px;flex:none}'
      + '.vxsh-title{height:28px;min-width:120px;max-width:260px;border:1px solid transparent;border-radius:6px;background:transparent;color:inherit;font:600 14px/1 -apple-system,sans-serif;padding:0 6px;margin-right:6px}.vxsh-title:hover,.vxsh-title:focus{border-color:rgba(128,128,128,.35);outline:none}'
      + '.vxsh-fbar{display:flex;align-items:center;gap:6px;padding:4px 10px;border-bottom:1px solid rgba(128,128,128,.2);flex:none}.vxsh-name{width:86px;height:26px;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;font:12.5px ui-monospace,Menlo,monospace;padding:0 6px;text-align:center}.vxsh-fx{color:#8a8f98;font:italic 600 13px Georgia,serif;padding:0 2px}'
      + '.vxsh-formula{flex:1;min-width:0;height:26px;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;font:12.5px ui-monospace,Menlo,monospace;padding:0 8px}.vxsh-formula:focus,.vxsh-name:focus{outline:2px solid #1e8449;outline-offset:-1px}'
      + '.vxsh-main{flex:1;min-height:0;display:flex}.vxsh-grid{flex:1;min-width:0;overflow:auto;position:relative;outline:none;user-select:none;-webkit-user-select:none}'
      + '.vxsh-t{border-collapse:separate;border-spacing:0;table-layout:fixed;font-variant-numeric:tabular-nums}.vxsh-t th,.vxsh-t td{height:23px;padding:0 6px;border-right:1px solid rgba(128,128,128,.2);border-bottom:1px solid rgba(128,128,128,.2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}'
      + '.vxsh-t thead th{position:sticky;top:0;z-index:3;background:var(--dsw-alias-bg-sunken,#f6f5f2);color:#6b6b6b;font-weight:500;font-size:12px;text-align:center;cursor:pointer}.vxsh-t thead th.on{background:#d9f2df;color:#1e5631}.vxsh-t tbody th{position:sticky;left:0;z-index:2;background:var(--dsw-alias-bg-sunken,#f6f5f2);color:#6b6b6b;font-weight:400;font-size:11.5px;text-align:center;cursor:pointer}.vxsh-t tbody th.on{background:#d9f2df;color:#1e5631}.vxsh-t thead th.vxsh-corner{left:0;z-index:4}'
      + '.vxsh-t td{position:relative;background:var(--dsw-alias-bg-base,#fff);cursor:cell}.vxsh-t td.n{text-align:right}.vxsh-t td.b{text-align:center}.vxsh-t td.e{color:#c0392b;text-align:center}.vxsh-t td.in{background-image:linear-gradient(rgba(30,132,73,.12),rgba(30,132,73,.12))}.vxsh-t td.act{outline:2px solid #1e8449;outline-offset:-2px;z-index:1}'
      + '.vxsh-t td.cm:after{content:"";position:absolute;top:0;right:0;border-style:solid;border-width:0 7px 7px 0;border-color:transparent #e0a43a transparent transparent}'
      + '.vxsh-in{position:absolute;inset:0;width:100%;height:100%;box-sizing:border-box;border:2px solid #1e8449;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;padding:0 4px;outline:none;z-index:5}'
      + '.vxsh-rz{position:absolute;top:0;right:-3px;width:7px;height:100%;cursor:col-resize;z-index:4}.vxsh-more{margin:8px 0 24px 52px}'
      + '.vxsh-tabs{display:flex;align-items:center;gap:2px;padding:4px 8px;border-top:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-bg-sunken,#f6f5f2);overflow-x:auto;flex:none;position:relative}.vxsh-tabs button{height:28px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:inherit;font:13px -apple-system,sans-serif;cursor:pointer;white-space:nowrap}.vxsh-tabs button[aria-selected="true"]{background:var(--dsw-alias-bg-base,#fff);box-shadow:0 1px 3px rgba(0,0,0,.12);font-weight:600;color:#1e8449}.vxsh-tabs button:hover{background:rgba(128,128,128,.12)}'
      + '.vxsh-pop{position:absolute;z-index:30;padding:6px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 8px 26px rgba(0,0,0,.16);display:flex;flex-direction:column;min-width:150px}.vxsh-pop button{justify-content:flex-start;height:30px;width:100%;border:0;background:none;color:inherit;font:13px -apple-system,sans-serif;text-align:left;padding:0 8px;border-radius:6px;cursor:pointer}.vxsh-pop button:hover{background:rgba(128,128,128,.12)}'
      + '.vxsh-sw{display:grid;grid-template-columns:repeat(6,22px);gap:6px;padding:4px}.vxsh-sw button{min-width:22px;width:22px;height:22px;border-radius:50%;border:1px solid rgba(0,0,0,.12);padding:0}'
      + '.vxsh-side{width:280px;flex:none;border-left:1px solid rgba(128,128,128,.2);overflow:auto;padding:10px;box-sizing:border-box;display:flex;flex-direction:column;gap:10px}@media (max-width:860px){.vxsh-side{width:220px}}@media (max-width:640px){.vxsh-main{flex-direction:column}.vxsh-side{width:auto;max-height:40%;border-left:0;border-top:1px solid rgba(128,128,128,.2)}}'
      + '.vxsh-side h4{margin:0;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:space-between}.vxsh-side .vxd-card{position:static}.vxsh-cell{font:600 11.5px ui-monospace,Menlo,monospace;color:#1e8449;margin-bottom:4px}'
      + '.vxsh-stage{flex:1;min-width:0;min-height:0;position:relative;display:flex;flex-direction:column}.vxsh-stage .vxsh-grid{flex:1}.vxsh-more{padding-bottom:84px}'
      + '.vxsh-pill{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:15;display:flex;align-items:center;gap:1px;padding:4px 6px;border-radius:14px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.13);max-width:calc(100% - 24px);overflow-x:auto;box-sizing:border-box}'
      + '.vxsh-pill>button{height:32px;min-width:32px;padding:0 7px;border:0;border-radius:8px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;flex:none}.vxsh-pill>button:hover,.vxsh-pill>button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxsh-pill>button:disabled{opacity:.4;cursor:default}.vxsh-pill .vxsh-sep{margin:0 3px}'
      + '.vxsh-imp{position:absolute;top:34px;left:50%;transform:translateX(-50%);z-index:12;width:max-content;display:flex;gap:6px;flex-wrap:wrap;justify-content:center;padding:6px;border-radius:12px;border:1px solid rgba(128,128,128,.25);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 4px 16px rgba(0,0,0,.08);max-width:calc(100% - 24px);box-sizing:border-box}'
      + '.vxsh-chart{position:absolute;z-index:3;background:#fff;border:1px solid rgba(128,128,128,.3);border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.08);cursor:move;overflow:hidden}.vxsh-chart.on{outline:2px solid #1e8449}.vxsh-chart img{display:block;width:100%;height:100%;pointer-events:none}'
      + '.vxsh-chart .x{position:absolute;top:5px;right:5px;width:24px;height:24px;border-radius:6px;border:1px solid rgba(128,128,128,.3);background:#fff;color:#1f1f1f;cursor:pointer;opacity:0;display:grid;place-items:center}.vxsh-chart:hover .x,.vxsh-chart .x:focus{opacity:1}'
      + '.vxsh-cb{display:inline-block;width:14px;height:14px;border:1.5px solid #8a8f98;border-radius:3px;vertical-align:middle;box-sizing:border-box;cursor:pointer;position:relative}.vxsh-cb.on{background:#1e8449;border-color:#1e8449}.vxsh-cb.on:after{content:"";position:absolute;left:3.5px;top:.5px;width:3px;height:7px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}'
      + '.vxsh-chip{display:inline-flex;align-items:center;gap:5px;height:18px;padding:0 8px 0 2px;border-radius:999px;background:rgba(42,98,209,.12);max-width:100%;overflow:hidden;vertical-align:middle}.vxsh-chip i{width:14px;height:14px;border-radius:50%;background:#2a62d1;color:#fff;font:600 9px/14px sans-serif;text-align:center;font-style:normal;flex:none}'
      + '.vxsh-dd{display:flex;align-items:center;justify-content:space-between;gap:4px}.vxsh-dd b{font-weight:inherit;padding:0 7px;border-radius:999px;background:rgba(42,98,209,.1);overflow:hidden;text-overflow:ellipsis}.vxsh-dd button{border:0;background:none;color:#8a8f98;cursor:pointer;padding:0 2px;font-size:10px;margin-left:auto}'
      + '.vxsh-drop{position:absolute;inset:0;z-index:25;border:2px dashed #1e8449;background:rgba(30,132,73,.06);display:grid;place-items:center;font-weight:600;color:#1e8449;pointer-events:none}'
      + '.vxsh-dlg{position:absolute;top:22%;left:50%;transform:translateX(-50%);z-index:30;width:min(420px,calc(100% - 32px));box-sizing:border-box;padding:16px;border-radius:14px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 36px rgba(0,0,0,.18)}.vxsh-dlg h3{margin:0 0 6px;font-size:15px;font-weight:600}.vxsh-dlg p{margin:0 0 10px;font-size:12.5px;color:#6b6b6b}'
      + '.vxsh-dlg input,.vxsh-pop input{width:100%;box-sizing:border-box;height:32px;border:1px solid rgba(128,128,128,.35);border-radius:8px;background:transparent;color:inherit;font:inherit;padding:0 9px}.vxsh-dlg .row,.vxsh-pop .row{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}.vxsh-pop .row button{width:auto}'
      + '@media (prefers-color-scheme:dark){.vxsh-t thead th.on,.vxsh-t tbody th.on{background:#1f3b2a;color:#bfe8cb}}';
    const SHEET_SWATCHES = ['', '#1f1f1f', '#8a8f98', '#c0392b', '#d35400', '#b7950b', '#1e8449', '#2a62d1', '#7d3c98', '#c2417a', '#ffffff', '#000000'];
    const SHEET_FILLS = ['', '#fde2e1', '#fdebd3', '#fff3a3', '#d9f2df', '#d6eaff', '#e9e2ff', '#f2f1ee', '#d8d6cf', '#c0392b', '#1e8449', '#2a62d1'];
    const SHEET_NUMBERS = [['general', 'Automatic'], ['number', 'Number 1,000.12'], ['percent', 'Percent 10.12%'], ['currency', 'Currency $1,000.12'], ['date', 'Date 2026-12-31'], ['text', 'Text']];
    const SHEET_BORDERS = [['all', 'All borders'], ['outer', 'Outer border'], ['bottom', 'Bottom border'], ['none', 'No borders']];
    const SHEET_CHARTS = [['bar', 'Bar chart'], ['line', 'Line chart'], ['pie', 'Pie chart']];
    const SHEET_MAX_IMPORT = 20 * 1024 * 1024;
    const sToday = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const sIcon = (d, extra) => h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'}, h('path', {d}), extra || null);
    const SIDE_CSS = {t: 'borderTop', r: 'borderRight', b: 'borderBottom', l: 'borderLeft'};
    // A file as base64 (the import route takes JSON).
    const sFileBase64 = (file) => new Promise((done, fail) => { const fr = new FileReader(); fr.onload = () => done(String(fr.result).split(',')[1] || ''); fr.onerror = () => fail(new Error('Could not read the file.')); fr.readAsDataURL(file); });
    const ROW_H = 23;
    const HEAD_W = 46;
    function ensureSheetStyle() {
      ensureDocStyle();
      if (document.getElementById('vxsh-style')) return;
      const style = document.createElement('style'); style.id = 'vxsh-style'; style.textContent = SHEET_CSS; document.head.appendChild(style);
    }
    const sColName = (i) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    const sColIndex = (name) => { const s = String(name || '').toUpperCase(); if (!/^[A-Z]{1,3}$/.test(s)) return -1; let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    const sAddr = (c, r) => sColName(c) + (r + 1);
    const sParse = (text) => { const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(String(text || '').trim()); return m ? {c: sColIndex(m[1]), r: Number(m[2]) - 1} : null; };
    const sBox = (sel) => ({c1: Math.min(sel.c, sel.c2), r1: Math.min(sel.r, sel.r2), c2: Math.max(sel.c, sel.c2), r2: Math.max(sel.r, sel.r2)});
    const sRangeText = (sel) => { const b = sBox(sel); return b.c1 === b.c2 && b.r1 === b.r2 ? sAddr(b.c1, b.r1) : sAddr(b.c1, b.r1) + ':' + sAddr(b.c2, b.r2); };
    // TSV as the clipboard carries it: quoted fields may hold tabs, newlines and doubled quotes.
    function parseTsv(text) {
      const rows = []; let row = [], cell = '', i = 0, quoted = false;
      const s = String(text || '').replace(/\r\n?/g, '\n');
      while (i < s.length) {
        const ch = s[i];
        if (quoted) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; } cell += ch; i++; continue; }
        if (ch === '"' && cell === '') { quoted = true; i++; continue; }
        if (ch === '\t') { row.push(cell); cell = ''; i++; continue; }
        if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
        cell += ch; i++;
      }
      if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
      return rows;
    }
    const tsvCell = (v) => /[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;

    function SheetEditor({id, onClose, embedded = false}) {
      ensureSheetStyle();
      const [state, setState] = useState(null); // {artifact, sheet, computed, comments, stamp, sessionId}
      const [error, setError] = useState('');
      const [tabId, setTabId] = useState(null);
      const [sel, setSel] = useState({c: 0, r: 0, c2: 0, r2: 0});
      const [edit, setEdit] = useState(null); // {c, r, text, mode: enter|edit, bar, orig}
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [pop, setPop] = useState(null); // {kind, x, y}
      const [side, setSide] = useState(false);
      const [draft, setDraft] = useState(null); // {tab, cell, quote}
      const [active, setActive] = useState(null);
      const [showResolved, setShowResolved] = useState(false);
      const [asking, setAsking] = useState(false);
      const [gdlg, setGdlg] = useState(null); // {url}: the Google Sheets link dialog
      const [importing, setImporting] = useState('');
      const [dropping, setDropping] = useState(false);
      const [chartSel, setChartSel] = useState(null);
      const fileRef = useRef(null);
      const [waiting, setWaiting] = useState(null);
      const [sharing, setSharing] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, sheet, computed}
      const [view, setView] = useState({top: 0, height: 600});
      const [title, setTitle] = useState(null);
      const [nameBox, setNameBox] = useState(null);
      const pending = useRef([]);
      const inflight = useRef(false);
      const timer = useRef(null);
      const stampRef = useRef(null);
      const gridRef = useRef(null);
      const dragRef = useRef(null);
      const sheetRef = useRef(null);
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);

      const adopt = (data) => {
        stampRef.current = data.stamp;
        sheetRef.current = structuredClone(data.sheet);
        setState((s) => ({...(s || {}), ...data}));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current = [];
        get('/sheet?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || inflight.current || pending.current.length || !stampRef.current) return;
          try {
            const d = await get('/sheet?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (!live || d.same || inflight.current || pending.current.length) return;
            adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);

      // ------------------------------------------------------------ saving, cell by cell
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.length) return;
        const ops = pending.current; pending.current = [];
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/sheet/ops', {id, ops});
          stampRef.current = d.stamp;
          if (!pending.current.length) { sheetRef.current = structuredClone(d.sheet); setState((s) => ({...s, artifact: d.artifact, sheet: d.sheet, computed: d.computed, stamp: d.stamp})); }
          else setState((s) => ({...s, artifact: d.artifact, stamp: d.stamp}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); stampRef.current = null; }
        inflight.current = false;
        if (pending.current.length) schedule();
      };
      const schedule = (ms = 500) => { clearTimeout(timer.current); timer.current = setTimeout(flush, ms); };
      const queue = (op, now = false) => {
        if (op.op === 'set' && op.cell) pending.current = pending.current.filter((o) => !(o.op === 'set' && o.tab === op.tab && o.cell === op.cell));
        pending.current.push(op); setSaving('Editing\u2026'); schedule(now ? 0 : 500);
      };
      useEffect(() => () => { if (pending.current.length) { post('/sheet/ops', {id, ops: pending.current}).catch(() => {}); pending.current = []; } }, [id]);
      useEffect(() => {
        const away = () => { if (pending.current.length) void flush(); };
        window.addEventListener('beforeunload', away); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('beforeunload', away); document.removeEventListener('visibilitychange', away); };
      }, [id]);

      const sheet = preview ? preview.sheet : sheetRef.current;
      const computed = preview ? preview.computed : state?.computed;
      const tab = sheet ? (sheet.tabs.find((t) => t.id === tabId) || sheet.tabs[0]) : null;
      const canEdit = !preview && Boolean(state);
      const cellOf = (c, r) => tab?.cells[sAddr(c, r)] || null;
      const rawOf = (c, r) => cellOf(c, r)?.v || '';

      // Local changes show at once; the server's computed values follow.
      const localSet = (cells) => {
        const t = sheetRef.current?.tabs.find((x) => x.id === tab.id); if (!t) return;
        const comp = {...(state.computed?.[t.id] || {})};
        for (const [key, v] of Object.entries(cells)) {
          const p = sParse(key); if (!p) continue;
          const cur = {...(t.cells[key] || {})};
          if (v) cur.v = v; else delete cur.v;
          if (Object.keys(cur).length) t.cells[key] = cur; else delete t.cells[key];
          if (!v) delete comp[key]; else comp[key] = {t: v[0] === '=' ? '\u2026' : v, k: /^[-+]?\d[\d,]*(\.\d+)?%?$/.test(v.trim()) ? 'n' : 's'};
          t.rows = Math.max(t.rows, p.r + 1); t.cols = Math.max(t.cols, p.c + 1);
        }
        setState((s) => ({...s, computed: {...s.computed, [t.id]: comp}}));
      };
      const setCells = (cells) => { if (!canEdit) return; localSet(cells); queue({op: 'set', tab: tab.id, cells}); };
      const setStyle = (s) => {
        if (!canEdit) return;
        const b = sBox(sel);
        const t = sheetRef.current.tabs.find((x) => x.id === tab.id);
        for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) {
          const key = sAddr(c, r); const cur = {...(t.cells[key] || {})};
          for (const [k, v] of Object.entries(s)) { if (v === null || v === false) delete cur[k]; else cur[k] = v; }
          if (Object.keys(cur).length) t.cells[key] = cur; else delete t.cells[key];
        }
        rerender();
        queue({op: 'style', tab: tab.id, range: sRangeText(sel), s});
      };
      const structural = (op) => { if (!canEdit) return; queue({tab: tab.id, ...op}, true); };

      // ------------------------------------------------------------------ editing a cell
      const startEdit = (text, mode = 'edit', bar = false) => {
        if (!canEdit) return;
        setEdit({c: sel.c, r: sel.r, text: text ?? rawOf(sel.c, sel.r), mode, bar, orig: rawOf(sel.c, sel.r)});
      };
      // The edit in progress, read by commit so a blur after Enter does not commit twice.
      const editRef = useRef(null); editRef.current = edit;
      const commit = (dc = 0, dr = 0) => {
        const ed = editRef.current;
        if (ed) { editRef.current = null; if (ed.text !== ed.orig) setCells({[sAddr(ed.c, ed.r)]: ed.text}); setEdit(null); }
        if (dc || dr) move(dc, dr, false);
        setTimeout(() => gridRef.current?.focus({preventScroll: true}), 0);
      };
      const cancel = () => { editRef.current = null; setEdit(null); setTimeout(() => gridRef.current?.focus({preventScroll: true}), 0); };
      const maxR = () => Math.max(1, tab?.rows || 1), maxC = () => Math.max(1, tab?.cols || 1);
      const move = (dc, dr, extend) => setSel((s) => {
        if (extend) return {...s, c2: Math.max(0, Math.min(maxC() - 1, s.c2 + dc)), r2: Math.max(0, Math.min(maxR() - 1, s.r2 + dr))};
        const c = Math.max(0, Math.min(maxC() - 1, s.c + dc)), r = Math.max(0, Math.min(maxR() - 1, s.r + dr));
        return {c, r, c2: c, r2: r};
      });
      // Keeps the active cell in view.
      useEffect(() => {
        const g = gridRef.current; if (!g || !tab) return;
        const c = sel.c2, r = sel.r2;
        let x = HEAD_W; for (let k = 0; k < c; k++) x += tab.widths[sColName(k)] || 100;
        const w = tab.widths[sColName(c)] || 100, y = ROW_H + r * ROW_H;
        if (y < g.scrollTop + ROW_H) g.scrollTop = y - ROW_H;
        else if (y + ROW_H > g.scrollTop + g.clientHeight) g.scrollTop = y + ROW_H - g.clientHeight;
        if (x < g.scrollLeft + HEAD_W) g.scrollLeft = x - HEAD_W;
        else if (x + w > g.scrollLeft + g.clientWidth) g.scrollLeft = x + w - g.clientWidth;
      }, [sel.c2, sel.r2, tab?.id]);
      useEffect(() => {
        const g = gridRef.current; if (!g) return undefined;
        const on = () => setView({top: g.scrollTop, height: g.clientHeight});
        on();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(on) : null; ro?.observe(g);
        return () => ro?.disconnect();
      }, [Boolean(state), tab?.id]);

      const onGridKey = (e) => {
        if (!tab || edit) return;
        const k = e.key; const mod = e.metaKey || e.ctrlKey;
        if (mod && (k === 'b' || k === 'B')) { e.preventDefault(); setStyle({b: cellOf(sel.c, sel.r)?.b ? null : true}); return; }
        if (mod && (k === 'i' || k === 'I')) { e.preventDefault(); setStyle({i: cellOf(sel.c, sel.r)?.i ? null : true}); return; }
        if (mod && (k === 'a' || k === 'A')) { e.preventDefault(); setSel({c: 0, r: 0, c2: maxC() - 1, r2: maxR() - 1}); return; }
        if (mod) return;
        const arrows = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]};
        if (arrows[k]) { e.preventDefault(); move(arrows[k][0], arrows[k][1], e.shiftKey); return; }
        if (k === 'Tab') { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0, false); return; }
        const ty = cellOf(sel.c, sel.r)?.ty;
        if (ty === 'checkbox' && (k === ' ' || k === 'Enter')) { e.preventDefault(); toggleCheck(sel.c, sel.r); return; }
        if (ty === 'dropdown' && k === 'Enter' && !e.shiftKey) { e.preventDefault(); const td = gridRef.current?.querySelector('td[data-c="' + sel.c + '"][data-r="' + sel.r + '"]'); if (td && canEdit) openPick(sel.c, sel.r, td); return; }
        if (ty === 'date' && (k === 'Enter' || (k.length === 1 && !e.altKey))) { e.preventDefault(); startEdit(null, 'edit'); return; }
        if (k === 'Enter') { e.preventDefault(); if (e.shiftKey) move(0, -1, false); else startEdit(null, 'edit'); return; }
        if (k === 'F2') { e.preventDefault(); startEdit(null, 'edit'); return; }
        if (k === 'Escape') { if (pop || chartSel) { e.stopPropagation(); setPop(null); setChartSel(null); return; } setSel((s) => ({...s, c2: s.c, r2: s.r})); return; }
        if (k === 'Delete' || k === 'Backspace') {
          e.preventDefault(); if (!canEdit) return;
          const b = sBox(sel); const cells = {};
          for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (rawOf(c, r)) cells[sAddr(c, r)] = '';
          if (Object.keys(cells).length) setCells(cells);
          return;
        }
        if (k.length === 1 && !e.altKey) { e.preventDefault(); startEdit(k, 'enter'); }
      };
      const onEditKey = (e) => {
        const k = e.key;
        if (k === 'Enter') { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); return; }
        if (k === 'Tab') { e.preventDefault(); commit(e.shiftKey ? -1 : 1, 0); return; }
        if (k === 'Escape') { e.preventDefault(); cancel(); return; }
        if (edit?.mode === 'enter' && !edit.bar) {
          const arrows = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]};
          if (arrows[k]) { e.preventDefault(); commit(arrows[k][0], arrows[k][1]); }
        }
      };

      // ----------------------------------------------------------------- mouse selection
      const cellAt = (e) => { const td = e.target.closest?.('td[data-c]'); return td ? {c: Number(td.getAttribute('data-c')), r: Number(td.getAttribute('data-r'))} : null; };
      const onMouseDown = (e) => {
        if (e.button !== 0) return;
        const th = e.target.closest?.('th[data-col],th[data-row]');
        if (th && !e.target.classList.contains('vxsh-rz')) {
          if (edit) commit();
          if (th.hasAttribute('data-col')) { const c = Number(th.getAttribute('data-col')); setSel((s) => e.shiftKey ? {...s, c2: c, r: 0, r2: maxR() - 1} : {c, r: 0, c2: c, r2: maxR() - 1}); }
          else { const r = Number(th.getAttribute('data-row')); setSel((s) => e.shiftKey ? {...s, r2: r, c: 0, c2: maxC() - 1} : {c: 0, r, c2: maxC() - 1, r2: r}); }
          gridRef.current?.focus({preventScroll: true});
          return;
        }
        const p = cellAt(e); if (!p) return;
        if (edit && edit.c === p.c && edit.r === p.r) return;
        if (edit) commit();
        e.preventDefault();
        gridRef.current?.focus({preventScroll: true});
        setSel((s) => e.shiftKey ? {...s, c2: p.c, r2: p.r} : {c: p.c, r: p.r, c2: p.c, r2: p.r});
        dragRef.current = {selecting: true};
      };
      const onMouseOver = (e) => {
        if (!dragRef.current?.selecting || !(e.buttons & 1)) return;
        const p = cellAt(e); if (p) setSel((s) => (s.c2 === p.c && s.r2 === p.r ? s : {...s, c2: p.c, r2: p.r}));
      };
      useEffect(() => { const up = () => { if (dragRef.current?.selecting) dragRef.current = null; }; window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up); }, []);
      // Column widths: drag the header's right edge.
      const startResize = (c) => (e) => {
        e.preventDefault(); e.stopPropagation();
        if (!canEdit) return;
        const startX = e.clientX; const start = tab.widths[sColName(c)] || 100;
        const t = sheetRef.current.tabs.find((x) => x.id === tab.id);
        const moveH = (ev) => { t.widths[sColName(c)] = Math.max(30, Math.min(600, Math.round(start + ev.clientX - startX))); rerender(); };
        const upH = () => { window.removeEventListener('mousemove', moveH); window.removeEventListener('mouseup', upH); queue({op: 'width', tab: tab.id, col: sColName(c), w: t.widths[sColName(c)]}); };
        window.addEventListener('mousemove', moveH); window.addEventListener('mouseup', upH);
      };

      // ---------------------------------------------------------------- copy and paste
      useEffect(() => {
        const g = gridRef.current; if (!g) return undefined;
        const copy = (e, cut) => {
          if (document.activeElement !== g || !tab) return;
          const b = sBox(sel); const shown = []; const raw = [];
          for (let r = b.r1; r <= b.r2; r++) {
            const sr = [], rr = [];
            for (let c = b.c1; c <= b.c2; c++) { sr.push(tsvCell(computed?.[tab.id]?.[sAddr(c, r)]?.t ?? '')); rr.push(rawOf(c, r)); }
            shown.push(sr.join('\t')); raw.push(rr);
          }
          e.clipboardData.setData('text/plain', shown.join('\n'));
          try { e.clipboardData.setData('web application/x-vx-sheet', JSON.stringify(raw)); } catch { /* text only */ }
          try { e.clipboardData.setData('application/x-vx-sheet', JSON.stringify(raw)); } catch { /* text only */ }
          e.preventDefault();
          if (cut && canEdit) { const cells = {}; for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (rawOf(c, r)) cells[sAddr(c, r)] = ''; if (Object.keys(cells).length) setCells(cells); }
        };
        const paste = (e) => {
          if (document.activeElement !== g || !tab || !canEdit || edit) return;
          let rows = null;
          try { const own = e.clipboardData.getData('application/x-vx-sheet') || e.clipboardData.getData('web application/x-vx-sheet'); if (own) rows = JSON.parse(own); } catch { rows = null; }
          if (!Array.isArray(rows)) rows = parseTsv(e.clipboardData.getData('text/plain'));
          if (!rows.length) return;
          e.preventDefault();
          const b = sBox(sel); const cells = {};
          rows.slice(0, 2000).forEach((row, i) => row.slice(0, 200).forEach((v, j) => { cells[sAddr(b.c1 + j, b.r1 + i)] = String(v ?? ''); }));
          setCells(cells);
          setSel({c: b.c1, r: b.r1, c2: b.c1 + Math.max(...rows.map((r) => r.length)) - 1, r2: b.r1 + rows.length - 1});
        };
        const onCopy = (e) => copy(e, false), onCut = (e) => copy(e, true);
        document.addEventListener('copy', onCopy); document.addEventListener('cut', onCut); document.addEventListener('paste', paste);
        return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCut); document.removeEventListener('paste', paste); };
      });

      // ---------------------------------------------------------------------- comments
      const commentAct = async (input) => {
        try {
          const d = await post('/sheet/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments}));
          stampRef.current = null;
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return true;
        } catch (e) { setError(e.message); return false; }
      };
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, waiting]);
      useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);
      // The Ask bar's request: the existing /sheet/ask with the selected range.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/sheet/ask', {id, text, tab: tab?.id, range: sRangeText(sel)});
        setState((s) => ({...s, sessionId: d.sessionId}));
        stampRef.current = null;
      };

      // ------------------------------------------------------------------------ import
      const importNow = async (input, label) => {
        if (!canEdit || importing) return;
        setImporting(label); setError('');
        try {
          await flush();
          const d = await post('/sheet/import', {id, ...input});
          adopt(d);
          if (d.tab) { setTabId(d.tab); setSel({c: 0, r: 0, c2: 0, r2: 0}); }
          if (d.truncated) setError('The file was larger than a sheet holds: the rows, columns or cells past the limits were left out.');
        } catch (e) { setError(e.message); }
        setImporting('');
      };
      const importFile = async (file) => {
        if (!file) return;
        if (file.size > SHEET_MAX_IMPORT) { setError('The file is larger than 20 MB.'); return; }
        if (!/\.(csv|tsv|txt|xlsx|xlsm)$/i.test(file.name)) { setError('Import a CSV, TSV or Excel (.xlsx) file.'); return; }
        try { await importNow({filename: file.name, base64: await sFileBase64(file)}, 'Importing ' + file.name + '\u2026'); } catch (e) { setError(e.message); }
      };
      const pickFile = (accept) => { const f = fileRef.current; if (!f) return; f.accept = accept; f.value = ''; f.click(); };
      const importGoogle = async () => {
        const url = (gdlg?.url || '').trim(); if (!url) return;
        setGdlg(null);
        await importNow({url}, 'Importing the Google Sheet\u2026');
      };
      const newComment = () => { if (!tab) return; setSide(true); setDraft({tab: tab.id, cell: sAddr(sel.c, sel.r), quote: computed?.[tab.id]?.[sAddr(sel.c, sel.r)]?.t || ''}); };

      // -------------------------------------------------------------- versions, restore
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const d = await get('/sheet?id=' + encodeURIComponent(id) + '&version=' + number); setPreview({number, sheet: d.sheet, computed: d.computed}); setHistory(false); setEdit(null); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/sheet/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; adopt(await get('/sheet?id=' + encodeURIComponent(id))); } catch (e) { setError(e.message); }
      };
      const saveTitle = async () => {
        const t = (title ?? '').trim(); setTitle(null);
        if (!t || t === state.artifact.title) return;
        try { const d = await post('/sheet/ops', {id, title: t, ops: []}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); }
      };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Sheet', type: 'sheet', label: 'Sheets'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.sheet || !tab) return h(ArtifactShell, {onClose, embedded, title: 'Sheet', type: 'sheet', label: 'Sheets'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const comp = computed?.[tab.id] || {};
      const box = sBox(sel);
      const act = cellOf(sel.c, sel.r) || {};
      const openThreads = (state.comments || []).filter((c) => showResolved || !c.resolved);
      const marked = new Set((state.comments || []).filter((c) => !c.resolved && c.blockId.startsWith(tab.id + '!')).map((c) => c.blockId.slice(tab.id.length + 1)));
      const anchorText = (blockId) => { const [tid, cell] = String(blockId).split('!'); const t = sheet.tabs.find((x) => x.id === tid); return (t && sheet.tabs.length > 1 ? t.name + '!' : '') + (cell || ''); };
      const goTo = (blockId) => { const [tid, cell] = String(blockId).split('!'); const p = sParse(cell); if (sheet.tabs.some((x) => x.id === tid)) setTabId(tid); if (p) setSel({c: p.c, r: p.r, c2: p.c, r2: p.r}); };

      // A cell drawn by its type: a checkbox, a person chip, a dropdown with its caret, or its text.
      const toggleCheck = (c, r) => { if (!canEdit) return; const on = comp[sAddr(c, r)]?.t === 'TRUE'; setCells({[sAddr(c, r)]: on ? 'FALSE' : 'TRUE'}); };
      const openPick = (c, r, target) => {
        const host = target.closest('.vxsh-wrap').getBoundingClientRect(); const b = target.closest('td').getBoundingClientRect();
        setSel({c, r, c2: c, r2: r}); setPop({kind: 'pick', c, r, x: b.left - host.left, y: b.bottom - host.top + 2});
      };
      const cellContent = (c, r, cell, shown) => {
        const t = shown?.t ?? '';
        if (cell?.ty === 'checkbox') {
          const on = t === 'TRUE';
          return h('span', {className: 'vxsh-cb' + (on ? ' on' : ''), role: 'checkbox', 'aria-checked': on, 'aria-label': 'Checkbox ' + sAddr(c, r), 'data-testid': 'sheet-checkbox',
            onMouseDown: (e) => e.stopPropagation(), onClick: (e) => { e.stopPropagation(); setSel({c, r, c2: c, r2: r}); toggleCheck(c, r); }});
        }
        if (cell?.ty === 'person' && t) return h('span', {className: 'vxsh-chip', 'data-testid': 'sheet-person'}, h('i', null, t.trim().charAt(0).toUpperCase()), t);
        if (cell?.ty === 'dropdown') return h('span', {className: 'vxsh-dd'}, t ? h('b', null, t) : null,
          canEdit ? h('button', {type: 'button', 'aria-label': 'Choose a value', tabIndex: -1, onMouseDown: (e) => e.stopPropagation(), onClick: (e) => { e.stopPropagation(); openPick(c, r, e.currentTarget); }}, '\u25be') : null);
        return t;
      };

      // ----------------------------------------------------------------------- the grid
      const cols = tab.cols, rows = tab.rows;
      const widths = Array.from({length: cols}, (_x, c) => tab.widths[sColName(c)] || 100);
      const first = Math.max(0, Math.floor(view.top / ROW_H) - 15);
      const last = Math.min(rows - 1, Math.ceil((view.top + view.height) / ROW_H) + 15);
      const body = [];
      if (first > 0) body.push(h('tr', {key: 'top', style: {height: first * ROW_H}}, h('td', {colSpan: cols + 1, style: {padding: 0, border: 0}})));
      for (let r = first; r <= last; r++) {
        const tds = [h('th', {key: 'h', 'data-row': r, className: r >= box.r1 && r <= box.r2 ? 'on' : ''}, r + 1)];
        for (let c = 0; c < cols; c++) {
          const key = sAddr(c, r);
          const cell = tab.cells[key];
          const shown = comp[key];
          const inBox = r >= box.r1 && r <= box.r2 && c >= box.c1 && c <= box.c2;
          const isAct = r === sel.r && c === sel.c;
          const cls = [shown && shown.k !== 's' && !cell?.a ? shown.k : '', inBox && (box.r1 !== box.r2 || box.c1 !== box.c2) ? 'in' : '', isAct ? 'act' : '', marked.has(key) ? 'cm' : ''].filter(Boolean).join(' ');
          const style = cell ? {fontWeight: cell.b ? 600 : undefined, fontStyle: cell.i ? 'italic' : undefined, textDecoration: cell.u ? 'underline' : undefined, color: cell.c, background: cell.f, textAlign: cell.a} : null;
          if (cell?.bd) for (const k of cell.bd) style[SIDE_CSS[k]] = '1px solid #1f1f1f';
          const editing = edit && !edit.bar && edit.c === c && edit.r === r;
          const isDate = cell?.ty === 'date';
          const input = editing ? h('input', {className: 'vxsh-in', autoFocus: true, type: isDate ? 'date' : 'text', value: edit.text, 'aria-label': 'Cell ' + key, 'data-testid': 'sheet-cell-input',
            onFocus: (e) => { if (isDate) { try { e.target.showPicker?.(); } catch { /* typed instead */ } return; } const n = e.target.value.length; e.target.setSelectionRange(n, n); },
            onChange: (e) => setEdit({...edit, text: e.target.value}), onKeyDown: onEditKey, onBlur: () => commit()}) : null;
          tds.push(h('td', {key, 'data-c': c, 'data-r': r, className: (cell?.ty ? cls.replace(/\b[nbe]\b/g, '').trim() : cls) || undefined, style, title: shown?.k === 'e' ? cell?.v : undefined,
            onDoubleClick: canEdit && cell?.ty !== 'checkbox' ? () => { setSel({c, r, c2: c, r2: r}); setEdit({c, r, text: rawOf(c, r), mode: 'edit', bar: false, orig: rawOf(c, r)}); } : undefined},
            input || cellContent(c, r, cell, shown)));
        }
        body.push(h('tr', {key: r, style: {height: ROW_H}}, tds));
      }
      if (last < rows - 1) body.push(h('tr', {key: 'bottom', style: {height: (rows - 1 - last) * ROW_H}}, h('td', {colSpan: cols + 1, style: {padding: 0, border: 0}})));
      const total = HEAD_W + widths.reduce((s, w) => s + w, 0);
      const colLeft = (c) => { let x = HEAD_W; for (let k = 0; k < c && k < widths.length; k++) x += widths[k]; return x; };

      // --------------------------------------------------------- charts on the grid
      const liveTab = () => sheetRef.current?.tabs.find((x) => x.id === tab.id);
      const addChart = (type) => {
        if (!canEdit) return;
        const t = liveTab(); if (!t) return;
        const cid = 'c' + Math.random().toString(16).slice(2, 8).padEnd(6, '0');
        const ch = {id: cid, type, range: sAddr(box.c1, box.r1) + ':' + sAddr(box.c2, box.r2), title: '', at: sAddr(Math.min(cols - 1, box.c2 + 2), box.r1), w: 480, h: 300};
        t.charts = [...(t.charts || []), ch];
        setChartSel(cid); rerender();
        queue({tab: tab.id, ...ch, op: 'add_chart'}, true);
      };
      const removeChart = (cid) => {
        const t = liveTab(); if (!t) return;
        t.charts = (t.charts || []).filter((x) => x.id !== cid);
        setChartSel(null); rerender();
        queue({op: 'delete_chart', tab: tab.id, chart: cid}, true);
      };
      // Drag a chart by its body: it snaps to the cell under its top-left corner.
      const startChartDrag = (ch) => (e) => {
        if (e.button !== 0) return;
        e.stopPropagation(); e.preventDefault();
        setChartSel(ch.id);
        if (!canEdit) return;
        const live = (liveTab()?.charts || []).find((x) => x.id === ch.id); if (!live) return;
        const p0 = sParse(live.at) || {c: 0, r: 0};
        const x0 = colLeft(p0.c), y0 = ROW_H * (p0.r + 1), sx = e.clientX, sy = e.clientY;
        let moved = false;
        const mv = (ev) => {
          const x = Math.max(HEAD_W, x0 + ev.clientX - sx), y = Math.max(ROW_H, y0 + ev.clientY - sy);
          let c = 0, acc = HEAD_W;
          while (c < widths.length - 1 && acc + widths[c] <= x) { acc += widths[c]; c++; }
          const r = Math.max(0, Math.min(rows - 1, Math.floor(y / ROW_H) - 1));
          const next = sAddr(c, r);
          if (next !== live.at) { live.at = next; moved = true; rerender(); }
        };
        const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); if (moved) queue({op: 'update_chart', tab: tab.id, chart: ch.id, at: live.at}, true); };
        window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
      };
      const chartEls = (tab.charts || []).map((ch) => {
        const p = sParse(ch.at) || {c: 0, r: 0};
        const src = API + '/sheet/chart?id=' + encodeURIComponent(id) + '&tab=' + encodeURIComponent(tab.id) + '&chart=' + encodeURIComponent(ch.id)
          + (preview ? '&version=' + preview.number : '&s=' + encodeURIComponent(String(state.stamp || '') + ch.range + ch.type + ch.w + ch.h));
        return h('div', {key: ch.id, className: 'vxsh-chart' + (chartSel === ch.id ? ' on' : ''), style: {left: colLeft(p.c), top: ROW_H * (p.r + 1), width: ch.w, height: ch.h}, 'data-testid': 'sheet-chart', onMouseDown: startChartDrag(ch)},
          h('img', {src, alt: (ch.title || ch.type + ' chart') + ' of ' + ch.range, draggable: false}),
          canEdit ? h('button', {type: 'button', className: 'x', 'aria-label': 'Delete chart', title: 'Delete chart', onMouseDown: (e) => e.stopPropagation(), onClick: () => removeChart(ch.id)}, h(Close)) : null);
      });

      const grid = h('div', {className: 'vxsh-grid', ref: gridRef, tabIndex: 0, role: 'grid', 'aria-label': tab.name, 'aria-rowcount': rows, 'aria-colcount': cols, 'data-testid': 'sheet-grid',
        onKeyDown: onGridKey, onMouseDown: (e) => { if (chartSel) setChartSel(null); onMouseDown(e); }, onMouseOver, onScroll: (e) => { const g = e.currentTarget; if (Math.abs(g.scrollTop - view.top) > ROW_H * 5 || g.clientHeight !== view.height) setView({top: g.scrollTop, height: g.clientHeight}); }},
        h('table', {className: 'vxsh-t', style: {width: total}},
          h('colgroup', null, h('col', {style: {width: HEAD_W}}), widths.map((w, c) => h('col', {key: c, style: {width: w}}))),
          h('thead', null, h('tr', {style: {height: ROW_H}}, h('th', {className: 'vxsh-corner', onClick: () => setSel({c: 0, r: 0, c2: cols - 1, r2: rows - 1})}),
            widths.map((_w, c) => h('th', {key: c, 'data-col': c, className: c >= box.c1 && c <= box.c2 ? 'on' : ''}, sColName(c), canEdit ? h('span', {className: 'vxsh-rz', onMouseDown: startResize(c), 'aria-hidden': 'true'}) : null)))),
          h('tbody', null, body)),
        canEdit ? h('div', {className: 'vxsh-more', style: {width: 'max-content'}},
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => structural({op: 'extent', rows: rows + 100})}, '+ 100 rows'), ' ',
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => structural({op: 'extent', cols: cols + 5})}, '+ 5 columns')) : null,
        chartEls);

      // ----------------------------------------------------------- the top bar
      const above = (e) => { const host = e.currentTarget.closest('.vxsh-wrap').getBoundingClientRect(); const r = e.currentTarget.getBoundingClientRect(); return {x: Math.max(4, Math.min(r.left - host.left, host.width - 240)), bottom: host.bottom - r.top + 6}; };
      const tools = h('div', {className: 'vxsh-tools', role: 'toolbar', 'aria-label': 'Sheet', onMouseDown: (e) => { if (!/^(INPUT|SELECT)$/.test(e.target.tagName)) e.preventDefault(); }},
        h('input', {key: 'title', className: 'vxsh-title', value: title ?? a.title, disabled: !canEdit, 'aria-label': 'Title', 'data-testid': 'sheet-title', onChange: (e) => setTitle(e.target.value), onBlur: saveTitle, onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setTitle(null); e.currentTarget.blur(); } }}),
        h('span', {key: 'sp', style: {flex: 1}}),
        h('button', {key: 'side', type: 'button', title: 'Comments', 'aria-pressed': side, onClick: () => setSide((v) => !v)}, 'Comments' + (marked.size ? ' (' + (state.comments || []).filter((c) => !c.resolved).length + ')' : '')));

      // ------------------------------------------ the floating toolbar at the bottom
      const setType = (ty) => {
        if (!canEdit) return;
        if (act.ty === ty) { setStyle({ty: null, opts: null}); return; }
        setStyle(ty === 'dropdown' ? {ty} : {ty, opts: null});
        if (ty === 'date') {
          const cells = {};
          for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) if (!rawOf(c, r)) cells[sAddr(c, r)] = sToday();
          if (Object.keys(cells).length && Object.keys(cells).length <= 500) setCells(cells);
        }
        if (ty === 'person' && !rawOf(sel.c, sel.r)) startEdit('', 'enter');
      };
      const pb = (key, label, title, onClick, opts = {}) => h('button', {key, type: 'button', title, 'aria-label': title, disabled: !canEdit || opts.disabled, 'aria-pressed': opts.pressed === undefined ? undefined : Boolean(opts.pressed), 'aria-haspopup': opts.menu ? 'menu' : undefined, 'data-testid': opts.testid, onClick}, label);
      const alignIcon = {left: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', right: 'M4 6h16M10 10h10M4 14h16M10 18h10'};
      const pill = h('div', {className: 'vxsh-pill', role: 'toolbar', 'aria-label': 'Format', 'data-testid': 'sheet-toolbar', onMouseDown: (e) => { if (!/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); }},
        pb('b', h('b', null, 'B'), 'Bold', () => setStyle({b: act.b ? null : true}), {pressed: act.b}),
        pb('i', h('i', {style: {fontFamily: 'serif'}}, 'I'), 'Italic', () => setStyle({i: act.i ? null : true}), {pressed: act.i}),
        pb('u', h('span', {style: {textDecoration: 'underline'}}, 'U'), 'Underline', () => setStyle({u: act.u ? null : true}), {pressed: act.u}),
        pb('al', sIcon(alignIcon[act.a || 'left']), 'Align', (e) => setPop({kind: 'align', ...above(e)}), {menu: true}),
        pb('c', h('span', {style: {borderBottom: '3px solid ' + (act.c || '#c0392b'), lineHeight: '14px', fontWeight: 600}}, 'A'), 'Text colour', (e) => setPop({kind: 'color', ...above(e)}), {menu: true}),
        pb('f', h('span', {style: {display: 'inline-block', width: 14, height: 14, borderRadius: 3, border: '1px solid rgba(128,128,128,.5)', background: act.f || 'linear-gradient(135deg,#fff 45%,#c0392b 50%,#fff 55%)'}}), 'Fill colour', (e) => setPop({kind: 'fill', ...above(e)}), {menu: true}),
        pb('bd', sIcon('M4 4h16v16H4zM4 12h16M12 4v16'), 'Borders', (e) => setPop({kind: 'borders', ...above(e)}), {menu: true}),
        pb('ch', sIcon('M4 20V10M10 20V4M16 20v-8M3 20h18'), 'Insert a chart from the selection', (e) => setPop({kind: 'chart', ...above(e)}), {menu: true, testid: 'sheet-chart-button'}),
        pb('n', h('span', {style: {fontSize: 11.5, fontWeight: 600, letterSpacing: '-.02em'}}, '123'), 'Number format', (e) => setPop({kind: 'number', ...above(e)}), {menu: true}),
        h('span', {key: 's1', className: 'vxsh-sep'}),
        pb('dd', sIcon('M4 6h16v12H4zM14 11l2 2 2-2'), 'Dropdown', (e) => setPop({kind: 'dd', text: (act.opts || []).join(', '), ...above(e)}), {pressed: act.ty === 'dropdown', menu: true}),
        pb('pe', sIcon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-6 8-6s6.5 2 8 6'), 'Person', () => setType('person'), {pressed: act.ty === 'person'}),
        pb('da', sIcon('M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'), 'Date', () => setType('date'), {pressed: act.ty === 'date'}),
        pb('cb', sIcon('M4 4h16v16H4zM8 12l3 3 5-6'), 'Checkbox', () => setType('checkbox'), {pressed: act.ty === 'checkbox', testid: 'sheet-checkbox-button'}),
        pb('more', '\u22ef', 'More', (e) => setPop({kind: 'more', ...above(e)}), {menu: true}),
        h('span', {key: 's2', className: 'vxsh-sep'}),
        pb('cm', sIcon('M4 5h16v11H9l-5 4z'), 'Comment on this cell', newComment),
        canEdit ? h(AskButton, {key: 'ask', onClick: () => setAsking((v) => !v)}) : null);

      let popEl = null;
      if (pop && canEdit) {
        const close = () => setPop(null);
        const style = pop.bottom !== undefined ? {left: pop.x, bottom: pop.bottom} : {left: pop.x, top: pop.y};
        const n = box.r2 - box.r1 + 1, m = box.c2 - box.c1 + 1;
        const item = (key, label, onClick, opts = {}) => h('button', {key, type: 'button', role: 'menuitem', 'aria-checked': opts.on === undefined ? undefined : Boolean(opts.on), style: opts.danger ? {color: '#c0392b'} : undefined, onClick: () => { onClick(); close(); }}, (opts.on ? '\u2713 ' : opts.on === false ? '\u2003 ' : '') + label);
        const menu = (items, label) => h('div', {className: 'vxsh-pop', style, role: 'menu', 'aria-label': label, onMouseDown: (e) => e.preventDefault()}, items);
        if (pop.kind === 'color' || pop.kind === 'fill') popEl = h('div', {className: 'vxsh-pop', style, onMouseDown: (e) => e.preventDefault()}, h('div', {className: 'vxsh-sw'}, (pop.kind === 'color' ? SHEET_SWATCHES : SHEET_FILLS).map((c) => h('button', {key: c || 'none', type: 'button', title: c || 'None', style: {background: c || 'linear-gradient(135deg,#fff 45%,#c0392b 50%,#fff 55%)'}, onClick: () => { setStyle({[pop.kind === 'color' ? 'c' : 'f']: c || null}); close(); }}))));
        else if (pop.kind === 'align') popEl = menu([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([v, l]) => item(v, l, () => setStyle({a: act.a === v ? null : v}), {on: act.a === v})), 'Align');
        else if (pop.kind === 'borders') popEl = menu(SHEET_BORDERS.map(([v, l]) => item(v, l, () => queue({op: 'borders', tab: tab.id, range: sRangeText(sel), mode: v}, true))), 'Borders');
        else if (pop.kind === 'chart') popEl = menu(SHEET_CHARTS.map(([v, l]) => item(v, l + ' of ' + sRangeText(sel), () => addChart(v))), 'Chart');
        else if (pop.kind === 'number') popEl = menu(SHEET_NUMBERS.map(([v, l]) => item(v, l, () => setStyle({n: v === 'general' ? null : v}), {on: (act.n || 'general') === v})), 'Number format');
        else if (pop.kind === 'dd') {
          const apply = () => { const opts = String(pop.text || '').split(',').map((x) => x.trim()).filter(Boolean); if (!opts.length) return; setStyle({ty: 'dropdown', opts}); close(); };
          popEl = h('div', {className: 'vxsh-pop', style: {...style, width: 260}, role: 'dialog', 'aria-label': 'Dropdown options'},
            h('div', {style: {fontSize: 12.5, fontWeight: 600, margin: '2px 2px 6px'}}, 'Dropdown options for ' + sRangeText(sel)),
            h('input', {autoFocus: true, value: pop.text || '', placeholder: 'To do, Doing, Done', 'aria-label': 'Options, separated by commas', 'data-testid': 'sheet-dropdown-options',
              onChange: (e) => setPop({...pop, text: e.target.value}), onKeyDown: (e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') { e.stopPropagation(); close(); } }}),
            h('div', {className: 'row'},
              act.ty === 'dropdown' ? h('button', {type: 'button', className: 'vxa-btn', onClick: () => { setStyle({ty: null, opts: null}); close(); }}, 'Remove') : null,
              h('button', {type: 'button', className: 'vxa-btn primary', onClick: apply}, 'Apply')));
        } else if (pop.kind === 'pick') {
          const cell = cellOf(pop.c, pop.r) || {};
          const cur = rawOf(pop.c, pop.r);
          popEl = menu([...(cell.opts || []).map((o, k) => item('o' + k, o, () => setCells({[sAddr(pop.c, pop.r)]: o}), {on: cur === o})),
            cur ? item('clear', 'Clear', () => setCells({[sAddr(pop.c, pop.r)]: ''})) : null], 'Choose a value');
        } else if (pop.kind === 'more') popEl = menu([
          item('ra', 'Insert ' + n + ' row' + (n > 1 ? 's' : '') + ' above', () => structural({op: 'insert_rows', at: box.r1 + 1, count: n})),
          item('rb', 'Insert ' + n + ' row' + (n > 1 ? 's' : '') + ' below', () => structural({op: 'insert_rows', at: box.r2 + 2, count: n})),
          item('cl', 'Insert ' + m + ' column' + (m > 1 ? 's' : '') + ' left', () => structural({op: 'insert_cols', at: sColName(box.c1), count: m})),
          item('cr', 'Insert ' + m + ' column' + (m > 1 ? 's' : '') + ' right', () => structural({op: 'insert_cols', at: sColName(box.c2 + 1), count: m})),
          item('d-', 'Fewer decimals', () => setStyle({d: Math.max(0, (act.d ?? 2) - 1)})),
          item('d+', 'More decimals', () => setStyle({d: Math.min(8, (act.d ?? 2) + 1)})),
          item('cf', 'Clear formatting', () => setStyle({b: null, i: null, u: null, c: null, f: null, a: null, bd: null, n: null, d: null, cur: null})),
          item('dr', 'Delete row' + (n > 1 ? 's ' + (box.r1 + 1) + '-' + (box.r2 + 1) : ' ' + (box.r1 + 1)), () => structural({op: 'delete_rows', at: box.r1 + 1, count: n}), {danger: true}),
          item('dc', 'Delete column' + (m > 1 ? 's ' + sColName(box.c1) + '-' + sColName(box.c2) : ' ' + sColName(box.c1)), () => structural({op: 'delete_cols', at: sColName(box.c1), count: m}), {danger: true}),
        ], 'More');
        else if (pop.kind === 'tab') {
          const t = sheet.tabs.find((x) => x.id === pop.tab); const i = sheet.tabs.indexOf(t);
          popEl = h('div', {className: 'vxsh-pop', style: {left: pop.x, bottom: 40}, role: 'menu'},
            h('button', {type: 'button', role: 'menuitem', onClick: () => { const name = window.prompt('Tab name', t.name); if (name && name.trim()) queue({op: 'rename_tab', tab: t.id, name: name.trim()}, true); close(); }}, 'Rename'),
            i > 0 ? h('button', {type: 'button', role: 'menuitem', onClick: () => { queue({op: 'move_tab', tab: t.id, to: i - 1}, true); close(); }}, 'Move left') : null,
            i < sheet.tabs.length - 1 ? h('button', {type: 'button', role: 'menuitem', onClick: () => { queue({op: 'move_tab', tab: t.id, to: i + 1}, true); close(); }}, 'Move right') : null,
            sheet.tabs.length > 1 ? h('button', {type: 'button', role: 'menuitem', style: {color: '#c0392b'}, onClick: () => { if (window.confirm('Delete the tab "' + t.name + '"?')) { queue({op: 'delete_tab', tab: t.id}, true); setTabId(sheet.tabs.find((x) => x.id !== t.id)?.id); } close(); }}, 'Delete') : null);
        }
      }

      const fbar = h('div', {className: 'vxsh-fbar'},
        h('input', {className: 'vxsh-name', value: nameBox ?? sRangeText(sel), 'aria-label': 'Cell', 'data-testid': 'sheet-name-box', onFocus: (e) => { setNameBox(sRangeText(sel)); e.target.select(); }, onChange: (e) => setNameBox(e.target.value),
          onBlur: () => setNameBox(null), onKeyDown: (e) => {
            if (e.key === 'Escape') { e.currentTarget.blur(); gridRef.current?.focus(); }
            if (e.key !== 'Enter') return;
            const [x, y] = String(nameBox || '').split(':').map(sParse);
            if (x) { setSel({c: x.c, r: x.r, c2: (y || x).c, r2: (y || x).r}); setNameBox(null); gridRef.current?.focus(); }
          }}),
        h('span', {className: 'vxsh-fx'}, 'fx'),
        h('input', {className: 'vxsh-formula', 'aria-label': 'Formula', 'data-testid': 'sheet-formula', readOnly: !canEdit, value: edit ? edit.text : rawOf(sel.c, sel.r),
          onFocus: () => { if (canEdit && !edit) setEdit({c: sel.c, r: sel.r, text: rawOf(sel.c, sel.r), mode: 'edit', bar: true, orig: rawOf(sel.c, sel.r)}); },
          onChange: (e) => { if (edit) setEdit({...edit, text: e.target.value}); },
          onBlur: () => { if (edit?.bar) commit(); }, onKeyDown: onEditKey}));

      const tabs = h('div', {className: 'vxsh-tabs', role: 'tablist', 'aria-label': 'Tabs'},
        canEdit ? h('button', {type: 'button', title: 'Add a tab', 'aria-label': 'Add a tab', 'data-testid': 'sheet-add-tab', onClick: () => { const tid = 't' + Math.random().toString(16).slice(2, 10).padEnd(8, '0'); queue({op: 'add_tab', id: tid, name: 'Sheet' + (sheet.tabs.length + 1)}, true); setTabId(tid); }}, '+') : null,
        sheet.tabs.map((t) => h('button', {key: t.id, type: 'button', role: 'tab', 'aria-selected': t.id === tab.id,
          onClick: (e) => { if (edit) commit(); if (t.id === tab.id && canEdit) { const r = e.currentTarget.getBoundingClientRect(); const host = e.currentTarget.closest('.vxsh-wrap').getBoundingClientRect(); setPop({kind: 'tab', tab: t.id, x: r.left - host.left}); } else { setTabId(t.id); setSel({c: 0, r: 0, c2: 0, r2: 0}); } },
          onDoubleClick: () => { if (!canEdit) return; const name = window.prompt('Tab name', t.name); if (name && name.trim()) queue({op: 'rename_tab', tab: t.id, name: name.trim()}, true); }}, t.name + (t.id === tab.id && canEdit ? ' \u25be' : ''))));

      const threadCard = (c) => h('div', {key: c.id, className: 'vxd-card' + (active === c.id ? ' on' : ''), onClick: () => { setActive(c.id); goTo(c.blockId); }, 'data-testid': 'sheet-comment'},
        h('div', {className: 'vxsh-cell'}, anchorText(c.blockId) + (c.quote ? '  ' + c.quote.slice(0, 40) : '')),
        c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
          h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
          h('p', null, m.text))),
        waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
        c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
          : active === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null);
      const sidePanel = side ? h('div', {className: 'vxsh-side', 'aria-label': 'Comments'},
        h('h4', null, 'Comments', h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close comments', onClick: () => setSide(false)}, h(Close))),
        draft ? h('div', {className: 'vxd-card on', 'data-testid': 'sheet-comment-draft'}, h('div', {className: 'vxsh-cell'}, anchorText(draft.tab + '!' + draft.cell)),
          h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', tab: draft.tab, cell: draft.cell, quote: draft.quote, text})) setDraft(null); }, onCancel: () => setDraft(null)})) : null,
        openThreads.map(threadCard),
        !openThreads.length && !draft ? h('div', {className: 'vxa-row'}, 'No comments. Select a cell and press Comment in the toolbar; @Vertex asks the agent.') : null,
        (state.comments || []).some((c) => c.resolved) ? h('button', {type: 'button', className: 'vxa-btn', style: {fontSize: 12, height: 26}, onClick: () => setShowResolved((v) => !v)}, showResolved ? 'Hide resolved' : 'Show resolved') : null) : null;

      // ---------------------------------------------------- an empty sheet: import bar
      const empty = canEdit && Boolean(sheetRef.current) && sheetRef.current.tabs.every((t) => !Object.values(t.cells).some((c) => c.v) && !(t.charts || []).length);
      const importBar = importing ? h('div', {className: 'vxsh-imp', role: 'status'}, h('span', {style: {padding: '6px 10px'}}, importing))
        : empty ? h('div', {className: 'vxsh-imp', role: 'toolbar', 'aria-label': 'Start the sheet', 'data-testid': 'sheet-import-bar'},
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setAsking(true)}, sIcon('M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'), 'Ask Claude'),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => pickFile('.csv,.tsv,.txt,text/csv,text/tab-separated-values')}, sIcon('M6 3h9l4 4v14H6zM14 3v5h5'), 'Import CSV'),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => pickFile('.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}, sIcon('M4 4h16v16H4zM4 9h16M4 14h16M10 4v16'), 'Import from Excel'),
          h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'sheet-import-google', onClick: () => setGdlg({url: ''})}, sIcon('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'), 'Import from Google Sheets')) : null;
      const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
      const onDragOver = (e) => { if (!canEdit || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!dropping) setDropping(true); };
      const onDragLeave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); };
      const onDrop = (e) => { if (!canEdit || !hasFiles(e)) return; e.preventDefault(); setDropping(false); importFile(e.dataTransfer.files?.[0]); };

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'sheet', label: 'Sheets', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : null, a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h(WorkingPill, {key: 'work', id}),
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, importing || saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this sheet', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'sheet-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        preview ? h('div', {className: 'vxa-ask', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}},
          h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
          h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
        error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
        h('div', {className: 'vxsh-wrap', style: {position: 'relative'}, onClick: (e) => { if (pop && !e.target.closest('.vxsh-pop') && !e.target.closest('.vxsh-tools button') && !e.target.closest('.vxsh-pill button') && !e.target.closest('.vxsh-dd button') && !e.target.closest('.vxsh-tabs button')) setPop(null); }},
          tools, fbar,
          h('div', {className: 'vxsh-main'},
            h('div', {className: 'vxsh-stage', 'data-testid': 'sheet-stage', onDragOver, onDragLeave, onDrop},
              grid,
              empty && !importing ? h(TipStage, {type: 'sheet'}) : null,
              importBar,
              pill,
              asking && canEdit ? h(AskBar, {id, onAsk: askAgent, onClose: () => setAsking(false), placeholder: 'Describe a change to ' + sRangeText(sel)}) : null,
              gdlg ? h('div', {className: 'vxsh-dlg', role: 'dialog', 'aria-label': 'Import from Google Sheets', 'data-testid': 'sheet-google-dialog'},
                h('h3', null, 'Import from Google Sheets'),
                h('p', null, 'Paste the link of a sheet shared as "Anyone with the link". The tab in the link is imported.'),
                h('input', {autoFocus: true, value: gdlg.url, placeholder: 'https://docs.google.com/spreadsheets/d/...', 'aria-label': 'Google Sheets link', onChange: (e) => setGdlg({url: e.target.value}),
                  onKeyDown: (e) => { if (e.key === 'Enter') importGoogle(); if (e.key === 'Escape') { e.stopPropagation(); setGdlg(null); } }}),
                h('div', {className: 'row'},
                  h('button', {type: 'button', className: 'vxa-btn', onClick: () => setGdlg(null)}, 'Cancel'),
                  h('button', {type: 'button', className: 'vxa-btn primary', disabled: !gdlg.url.trim(), onClick: importGoogle}, 'Import'))) : null,
              dropping ? h('div', {className: 'vxsh-drop'}, 'Drop a CSV, TSV or Excel file to import it') : null),
            sidePanel),
          tabs, popEl,
          h('input', {ref: fileRef, type: 'file', hidden: true, 'data-testid': 'sheet-file', onChange: (e) => { importFile(e.target.files?.[0]); }})));
    }
    // The card's picture: the first cells of the first tab, as a small grid.
    function SheetThumb({item}) {
      const p = item.preview;
      if (!p?.rows) return h('div', {className: 'vxa-thumb page'}, item.title);
      return h('div', {style: {position: 'absolute', inset: '14px 10px 0', background: '#fff', borderRadius: '4px 4px 0 0', boxShadow: '0 1px 6px rgba(0,0,0,.12)', overflow: 'hidden'}},
        h('table', {style: {borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed', font: '8px/1.2 -apple-system,sans-serif', color: '#1f1f1f'}},
          h('tbody', null, p.rows.map((row, r) => h('tr', {key: r}, row.map((c, k) => h('td', {key: k, style: {border: '1px solid #e2e0da', padding: '3px 4px', height: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: c.b ? 600 : 400, background: c.f || (r === 0 ? '#f6f5f2' : undefined), textAlign: c.k === 'n' ? 'right' : 'left', color: c.k === 'e' ? '#c0392b' : undefined}}, c.t)))))),
        p.tabs > 1 ? h('div', {style: {position: 'absolute', left: 6, bottom: 4, font: '8px sans-serif', color: '#1e8449'}}, p.tab + ' +' + (p.tabs - 1)) : null);
    }
    KINDS.sheet = {label: 'Sheets', order: 3, beta: true, Editor: ({id, onClose, embedded}) => h(SheetEditor, {id, onClose, embedded}), Thumb: SheetThumb};
    KIND_TOOLS.push(['sheet', 'sheet']);
    // kinds/slides.client.js: the Slides editor, as Claude's Slides (artifacts/kinds/slides.js). A
    // filmstrip of thumbnails at the left (drag to reorder, + for a new slide of a layout), the slide
    // on a stage scaled to fit, its elements selectable, draggable, resizable and edited in place
    // (double click), a toolbar for the selection (size, bold, colour, align, fill), the theme menu,
    // speaker notes, version history and Present (full screen, arrow keys); a floating bar at the
    // bottom inserts text, images, videos, tables and shapes, comments and Asks the agent (AskBar).
    // A deck without slides shows the tips, "Add slide" and the design system picker. When the deck
    // has a design system, its colours, fonts and radius draw the slides (slides.js deckLook).
    // Edits go to /api/artifacts/slides/ops; the deck is read again every 2.5 s.
    const SLIDES_CSS = '.vxs-wrap{flex:1;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-sunken,#f3f2ef)}'
      + '.vxs-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-bg-base,#fff)}'
      + '.vxs-tools button,.vxs-tools select{height:30px;min-width:30px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:5px}.vxs-tools button:hover,.vxs-tools button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxs-tools button:disabled{opacity:.4;cursor:default}'
      + '.vxs-tools select{border:1px solid rgba(128,128,128,.3)}.vxs-tools input[type=color]{width:28px;height:26px;padding:0;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:none;cursor:pointer}.vxs-tools .vxs-title{height:30px;width:180px;border:1px solid transparent;border-radius:7px;background:transparent;color:inherit;font:600 13.5px/1 -apple-system,sans-serif;padding:0 8px}.vxs-tools .vxs-title:hover,.vxs-tools .vxs-title:focus{border-color:rgba(128,128,128,.3);outline:none}'
      + '.vxs-main{flex:1;min-height:0;display:flex}.vxs-strip{width:170px;flex:none;overflow:auto;padding:10px 10px 60px 6px;box-sizing:border-box;border-right:1px solid rgba(128,128,128,.18);background:var(--dsw-alias-bg-base,#fff)}'
      + '.vxs-th{position:relative;display:flex;gap:4px;margin:0 0 10px;cursor:pointer}.vxs-th>span{width:16px;flex:none;font-size:11px;color:#8a8f98;text-align:right;padding-top:2px}.vxs-th .vxs-mini{flex:1;border-radius:5px;outline:2px solid transparent;outline-offset:1px;box-shadow:0 0 0 1px rgba(128,128,128,.3)}.vxs-th.on .vxs-mini{outline-color:#e0a43a}.vxs-th.drop .vxs-mini{box-shadow:0 -3px 0 #2a62d1}'
      + '.vxs-th .vxs-act{position:absolute;right:2px;top:2px;display:none;gap:2px}.vxs-th:hover .vxs-act{display:flex}.vxs-act button{width:20px;height:20px;border:0;border-radius:5px;background:rgba(255,255,255,.92);color:#333;font:12px/20px sans-serif;cursor:pointer;padding:0;box-shadow:0 1px 3px rgba(0,0,0,.2)}.vxs-th i{position:absolute;left:24px;bottom:4px;font:600 9px/14px sans-serif;font-style:normal;background:#e0a43a;color:#fff;border-radius:7px;padding:0 5px}'
      + '.vxs-new{width:100%;height:30px;border:1px dashed rgba(128,128,128,.45);border-radius:7px;background:none;color:inherit;font:13px -apple-system,sans-serif;cursor:pointer}'
      + '.vxs-center{flex:1;min-width:0;display:flex;flex-direction:column}.vxs-stage{flex:1;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;overflow:hidden}'
      + '.vxs-frame{position:relative;flex:none;box-shadow:0 4px 24px rgba(0,0,0,.16);border-radius:4px;overflow:hidden}.vxs-slide{position:absolute;left:0;top:0;width:1600px;height:900px;transform-origin:0 0;overflow:hidden}'
      + '.vxs-el{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;line-height:1.25;word-break:break-word;overflow:hidden}.vxs-el.t{padding:6px 10px}.vxs-el ul,.vxs-el ol{margin:0;padding-left:1.3em}.vxs-el li{margin:.25em 0}.vxs-el li::marker{color:var(--vxs-accent)}.vxs-el a{color:var(--vxs-accent)}.vxs-el img{width:100%;height:100%;object-fit:contain;pointer-events:none}.vxs-el svg{width:100%;height:100%;display:block}'
      + '.vxs-el .ph{opacity:.38}.vxs-ed .vxs-el{cursor:move}.vxs-el.sel{outline:3px solid #2a62d1;outline-offset:2px;overflow:visible}.vxs-el.hot{outline:3px dashed #e0a43a;outline-offset:2px}.vxs-el [contenteditable]{outline:none;min-height:1em;cursor:text}'
      + '.vxs-h{position:absolute;width:22px;height:22px;background:#fff;border:3px solid #2a62d1;border-radius:4px;box-sizing:border-box;z-index:5}.vxs-h.nw{left:-14px;top:-14px;cursor:nwse-resize}.vxs-h.ne{right:-14px;top:-14px;cursor:nesw-resize}.vxs-h.sw{left:-14px;bottom:-14px;cursor:nesw-resize}.vxs-h.se{right:-14px;bottom:-14px;cursor:nwse-resize}'
      + '.vxs-notes{flex:none;border-top:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-bg-base,#fff);padding:6px 12px}.vxs-notes textarea{width:100%;box-sizing:border-box;height:64px;resize:vertical;border:0;background:transparent;color:inherit;font:13px/1.45 -apple-system,sans-serif;outline:none}.vxs-notes label{font-size:11px;color:#8a8f98}'
      + '.vxs-side{width:280px;flex:none;overflow:auto;padding:10px;box-sizing:border-box;border-left:1px solid rgba(128,128,128,.18);background:var(--dsw-alias-bg-base,#fff)}.vxs-side .vxd-card{position:static;margin-bottom:10px;cursor:pointer}.vxs-side h4{margin:4px 0 10px;font-size:13px}'
      + '.vxs-stage.bar{padding-bottom:76px}.vxs-bar{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:15;display:flex;align-items:center;gap:2px;padding:4px;border-radius:999px;border:1px solid rgba(128,128,128,.26);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 6px 24px rgba(0,0,0,.12);max-width:calc(100% - 24px);overflow-x:auto}'
      + '.vxs-bar>button{height:34px;min-width:34px;padding:0 8px;border:0;border-radius:999px;background:transparent;color:inherit;display:inline-flex;align-items:center;justify-content:center;gap:4px;cursor:pointer;font:13px -apple-system,sans-serif}.vxs-bar>button:hover,.vxs-bar>button[aria-expanded="true"],.vxs-bar>button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxs-bar>button:disabled{opacity:.35;cursor:default}.vxs-bar .vxw-askbtn{border-radius:999px;height:34px}.vxs-bar i{width:1px;height:20px;background:rgba(128,128,128,.3);margin:0 4px;flex:none}'
      + '.vxs-pill{position:absolute;left:50%;bottom:66px;transform:translateX(-50%);z-index:14}'
      + '.vxs-empty{display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center;max-width:460px;color:var(--dsw-alias-label-secondary,#6b6b6b);font-size:14px;line-height:1.5}.vxs-empty .tips{position:relative;width:360px;max-width:90vw}.vxs-empty .tips .vxw-tips{position:static}.vxs-pager{display:inline-flex;align-items:center;gap:2px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b6b6b);font-variant-numeric:tabular-nums}.vxs-pager>span{padding:0 4px}.vxs-empty p{margin:0;font-size:13px}.vxs-empty-icon{color:var(--dsw-alias-label-tertiary,#9a9a9a);opacity:.8}.vxs-empty-icon svg{width:40px;height:40px;stroke-width:1.3}.vxs-empty .vxa-btn{font-size:13px}'
      + '.vxs-play{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}.vxs-play span{width:120px;height:120px;border-radius:50%;background:rgba(0,0,0,.55);display:grid;place-items:center}.vxs-vid{width:100%;height:100%;background:#111 center/cover no-repeat;position:relative}.vxs-vid video{width:100%;height:100%;object-fit:cover;pointer-events:none}'
      + '.vxs-el table{width:100%;height:100%;border-collapse:collapse}.vxs-el th,.vxs-el td{border:2px solid color-mix(in srgb,var(--vxs-accent) 45%,transparent);padding:.3em .5em;text-align:inherit;vertical-align:top}.vxs-el th{background:color-mix(in srgb,var(--vxs-accent) 16%,transparent);font-weight:700}.vxs-el td [contenteditable],.vxs-el th [contenteditable]{min-width:1em}'
      + '.vxs-pop{position:absolute;z-index:40;padding:6px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 8px 26px rgba(0,0,0,.16);display:flex;flex-direction:column;min-width:180px}.vxs-pop button{justify-content:flex-start;height:30px;width:100%;border:0;border-radius:6px;background:none;color:inherit;font:13px -apple-system,sans-serif;text-align:left;padding:0 8px;cursor:pointer;display:flex;align-items:center;gap:8px}.vxs-pop button:hover{background:rgba(128,128,128,.14)}.vxs-pop textarea{width:340px;height:160px;font:12px/1.4 ui-monospace,Menlo,monospace;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;padding:6px}'
      + '.vxs-sw{display:inline-block;width:14px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.15)}'
      + '.vxs-show{position:fixed;inset:0;z-index:2000;background:#000;display:flex;align-items:center;justify-content:center;cursor:pointer}.vxs-show .vxs-frame{box-shadow:none;border-radius:0}.vxs-count{position:absolute;right:14px;bottom:10px;color:rgba(255,255,255,.5);font:12px -apple-system,sans-serif}.vxs-x{position:absolute;right:12px;top:10px;color:#fff;background:rgba(255,255,255,.12);border:0;border-radius:8px;height:30px;padding:0 10px;font:13px -apple-system,sans-serif;cursor:pointer;opacity:.6}'
      + '.vxs-card{position:absolute;inset:14px 14% auto;aspect-ratio:16/9;container-type:inline-size;overflow:hidden;border-radius:4px;box-shadow:0 1px 6px rgba(0,0,0,.14)}.vxs-card div{position:absolute;overflow:hidden;line-height:1.2;white-space:pre-wrap;word-break:break-word}'
      + '@media (max-width:760px){.vxd-panel.vxd-wide{width:100vw}.vxs-main{flex-direction:column}.vxs-center{order:1}.vxs-strip{order:2;width:auto;height:66px;flex:none;display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;padding:6px;border-right:0;border-top:1px solid rgba(128,128,128,.18)}.vxs-th{margin:0;flex:none}.vxs-th>span{display:none}.vxs-new{width:auto;height:44px;padding:0 10px;flex:none}.vxs-side{display:none}.vxs-stage{padding:10px}.vxs-notes textarea{height:44px}}';
    function ensureSlidesStyle() {
      ensureDocStyle();
      if (document.getElementById('vxs-style')) return;
      const style = document.createElement('style'); style.id = 'vxs-style'; style.textContent = SLIDES_CSS; document.head.appendChild(style);
    }
    const SFONTS = {sans: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif', serif: 'ui-serif,Georgia,"Times New Roman",serif', mono: 'ui-monospace,SFMono-Regular,Menlo,monospace'};
    const LAYOUT_NAMES = [['title', 'Title'], ['title_body', 'Title and body'], ['two_column', 'Two columns'], ['section', 'Section'], ['image', 'Image'], ['chart', 'Chart'], ['blank', 'Blank']];
    const SIZES = [14, 18, 20, 24, 28, 32, 36, 40, 48, 56, 60, 72, 80, 96, 120, 144];
    const sid = (p) => p + Math.random().toString(16).slice(2, 12).padEnd(10, '0');
    const fillOf = (v, look) => (v === 'accent' ? look.accent : v === 'primary' ? look.primary : v);
    // How the deck looks: its theme, or its design system over it (as slides.js deckLook).
    const lookOf = (theme, system) => {
      const t = theme || {bg: '#ffffff', fg: '#1f1f1f', accent: '#2a62d1', font: 'sans'};
      if (!system?.colors) return {name: t.name, bg: t.bg, fg: t.fg, accent: t.accent, primary: t.fg, body: SFONTS[t.font] || SFONTS.sans, heading: SFONTS[t.font] || SFONTS.sans, radius: 24, system: null};
      const c = system.colors; const fam = (n) => (n ? n + ',' + SFONTS.sans : SFONTS.sans);
      return {name: t.name, bg: c.background || t.bg, fg: c.text || t.fg, accent: c.accent || t.accent, primary: c.primary || c.text || t.fg, body: fam(system.fonts?.body), heading: fam(system.fonts?.heading || system.fonts?.body), radius: (Number(system.radius) || 0) * 2, system: system.name};
    };
    // Which video a link plays, and its player and poster (as slides.js videoInfo).
    const videoOf = (src) => {
      let u; try { u = new URL(String(src || '')); } catch { return null; }
      if (u.protocol !== 'https:') return null;
      const host = u.hostname.replace(/^www\.|^m\./, '');
      const yt = host === 'youtu.be' ? u.pathname.slice(1) : /(^|\.)youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get('v') || (/^\/(?:embed|shorts|live)\/([^/?]+)/.exec(u.pathname) || [])[1] || '') : '';
      if (yt && /^[A-Za-z0-9_-]{6,20}$/.test(yt)) return {provider: 'youtube', embed: 'https://www.youtube-nocookie.com/embed/' + yt, poster: 'https://i.ytimg.com/vi/' + yt + '/hqdefault.jpg'};
      const vm = /(^|\.)vimeo\.com$/.test(host) ? (/^\/(?:video\/)?(\d{4,12})/.exec(u.pathname) || [])[1] : null;
      if (vm) return {provider: 'vimeo', embed: 'https://player.vimeo.com/video/' + vm, poster: ''};
      if (/\.(mp4|webm|m4v|mov)$/i.test(u.pathname)) return {provider: 'file', embed: u.href, poster: ''};
      return null;
    };
    const ICON = (d, extra) => h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'}, h('path', {d}), extra || null);
    const SICONS = {
      text: 'M5 6V4h14v2M12 4v16M9 20h6',
      image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1.5 1.5 0 1 0 0-.01',
      video: 'M3 6h13v12H3zM16 10l5-3v10l-5-3',
      table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14',
      rail: 'M4 4h5v16H4zM12 5h8M12 9h8M12 13h8M12 17h5',
      deck: 'M4 5h16v11H4zM12 16v4M8 20h8',
      shape: 'M4 13h7v7H4zM17.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM14 20l3.5-6 3.5 6z',
      comment: 'M4 5h16v11H9l-5 4z',
    };
    const hex6 = (c) => (/^#[0-9a-f]{3}$/i.test(c) ? '#' + c.slice(1).split('').map((x) => x + x).join('') : c);
    const plainOf = (html) => { const d = document.createElement('div'); d.innerHTML = String(html || '').replace(/<br>/g, '\n'); return d.textContent || ''; };
    const reid = (slide) => ({...structuredClone(slide), id: sid('s'), elements: slide.elements.map((e) => ({...structuredClone(e), id: sid('e')}))});

    // One element, drawn in the 1600 x 900 space (live: a video plays, as in Present).
    function SlideEl({e, look, charts, editable, selected, hot, editing, live, onDown, onEdit, onText, onRows}) {
      const st = e.style || {};
      const color = st.color || (e.role === 'title' && look.system ? look.primary : undefined);
      const box = {left: e.x, top: e.y, width: e.w, height: e.h, fontSize: st.size || 32, fontWeight: st.bold ? 700 : undefined, fontStyle: st.italic ? 'italic' : undefined, color, textAlign: st.align || 'left',
        fontFamily: e.role === 'title' || e.role === 'subtitle' ? look.heading : undefined,
        justifyContent: ({top: 'flex-start', middle: 'center', bottom: 'flex-end'})[st.valign || (e.kind === 'shape' ? 'middle' : 'top')]};
      if (e.kind === 'text' && st.fill) box.background = fillOf(st.fill, look);
      if (e.kind === 'shape' && st.shape !== 'arrow') {
        const bg = fillOf(st.fill, look) || look.accent;
        if (st.shape === 'line') { box.borderTop = Math.max(2, Math.round(e.h / 8)) + 'px solid ' + bg; box.height = Math.max(4, e.h); }
        else { box.background = bg; if (st.shape === 'ellipse') box.borderRadius = '50%'; if (st.shape === 'round') box.borderRadius = look.radius; }
      }
      if (e.kind === 'video') box.borderRadius = look.radius / 2;
      const cls = 'vxs-el' + (e.kind === 'text' || (e.kind === 'shape' && st.shape !== 'arrow') ? ' t' : '') + (selected ? ' sel' : '') + (hot ? ' hot' : '');
      const handles = selected && editable && !editing ? ['nw', 'ne', 'sw', 'se'].map((k) => h('span', {key: k, className: 'vxs-h ' + k, onPointerDown: (ev) => onDown(ev, e, k)})) : null;
      let body = null;
      if (e.kind === 'image') body = e.src ? h('img', {src: e.src, alt: e.alt || ''}) : h('div', {className: 'ph', style: {margin: 'auto', fontSize: 28}}, 'Image');
      else if (e.kind === 'chart') body = charts?.[e.id] ? h('div', {style: {width: '100%', height: '100%', color: look.fg}, dangerouslySetInnerHTML: {__html: charts[e.id]}}) : h('div', {className: 'ph', style: {margin: 'auto', fontSize: 28}}, 'Chart');
      else if (e.kind === 'video') {
        const v = videoOf(e.src);
        if (!v) body = h('div', {className: 'ph', style: {margin: 'auto', fontSize: 28}}, 'Video');
        else if (live) body = v.provider === 'file' ? h('video', {src: e.src, controls: true, preload: 'metadata', playsInline: true, style: {width: '100%', height: '100%', background: '#000'}, onClick: (ev) => ev.stopPropagation()})
          : h('iframe', {src: v.embed, title: e.alt || 'Video', allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullScreen: true, style: {width: '100%', height: '100%', border: 0, background: '#000'}});
        else body = h('div', {className: 'vxs-vid', style: v.poster ? {backgroundImage: 'url("' + v.poster + '")'} : undefined},
          v.provider === 'file' ? h('video', {src: e.src + '#t=0.5', preload: 'metadata', muted: true, playsInline: true}) : null,
          h('div', {className: 'vxs-play'}, h('span', null, h('svg', {width: 54, height: 54, viewBox: '0 0 24 24', 'aria-hidden': 'true'}, h('path', {d: 'M8 5v14l11-7z', fill: '#fff'})))));
      } else if (e.kind === 'table') {
        body = editing ? h(EditTable, {rows: e.rows || [], header: Boolean(st.header), onDone: onRows})
          : h('table', null, h('tbody', null, (e.rows || []).map((r, i) => h('tr', {key: i}, r.map((c, j) => h(i === 0 && st.header ? 'th' : 'td', {key: j, dangerouslySetInnerHTML: {__html: c}}))))));
      } else if (e.kind === 'shape' && st.shape === 'arrow') {
        const stroke = fillOf(st.fill, look) || look.accent;
        const t = Math.max(3, Math.round(Math.min(e.h, 60) / 6)); const head = Math.min(e.w / 2, t * 4); const y = e.h / 2;
        body = h('svg', {viewBox: '0 0 ' + e.w + ' ' + e.h, preserveAspectRatio: 'none', style: {overflow: 'visible'}},
          h('path', {d: 'M0 ' + y + 'H' + (e.w - head * 0.8), stroke, strokeWidth: t, strokeLinecap: 'round', fill: 'none'}),
          h('path', {d: 'M' + (e.w - head) + ' ' + (y - head * 0.6) + 'L' + e.w + ' ' + y + 'L' + (e.w - head) + ' ' + (y + head * 0.6) + 'Z', fill: stroke}));
      }
      else if (editing) body = h(EditText, {html: e.text || '', onDone: onText});
      else if (!plainOf(e.text).trim()) body = editable && e.kind === 'text' ? h('div', {className: 'ph'}, e.role === 'title' ? 'Click to add title' : e.role === 'subtitle' ? 'Click to add subtitle' : 'Click to add text') : null;
      else if (st.list) {
        const items = String(e.text).split('<br>').filter((l) => plainOf(l).trim());
        body = h(st.list === 'number' ? 'ol' : 'ul', null, items.map((l, i) => h('li', {key: i, dangerouslySetInnerHTML: {__html: l}})));
      } else body = h('div', {dangerouslySetInnerHTML: {__html: e.text}});
      const editableKind = e.kind === 'text' || e.kind === 'table' || (e.kind === 'shape' && st.shape !== 'arrow' && st.shape !== 'line');
      return h('div', {className: cls, style: box, 'data-el': e.id, 'data-kind': e.kind,
        onPointerDown: editable && !editing ? (ev) => onDown(ev, e, null) : undefined,
        onDoubleClick: editable && editableKind ? (ev) => { ev.stopPropagation(); onEdit(e.id); } : undefined}, body, handles);
    }
    // A table edited in place, cell by cell; its rows go back when the focus leaves it.
    function EditTable({rows, header, onDone}) {
      const ref = useRef(null);
      useEffect(() => { const c = ref.current?.querySelector('[contenteditable]'); if (c) c.focus(); }, []);
      const collect = () => [...(ref.current?.querySelectorAll('tr') || [])].map((tr) => [...tr.children].map((td) => td.innerHTML.replace(/<div>/g, '<br>').replace(/<\/div>/g, '').replace(/^<br>/, '').replace(/&nbsp;/g, ' ')));
      return h('table', {ref, onPointerDown: (ev) => ev.stopPropagation(), onBlur: (ev) => { if (ref.current && ev.relatedTarget && ref.current.contains(ev.relatedTarget)) return; onDone(collect()); }},
        h('tbody', null, rows.map((r, i) => h('tr', {key: i}, r.map((c, j) => h(i === 0 && header ? 'th' : 'td', {key: j},
          h('div', {contentEditable: true, suppressContentEditableWarning: true, dangerouslySetInnerHTML: {__html: c}, onKeyDown: (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.currentTarget.blur(); } }})))))));
    }
    // Text edited in place: the DOM keeps what is typed; the HTML goes back on blur.
    function EditText({html, onDone}) {
      const ref = useRef(null);
      useEffect(() => {
        const el = ref.current; if (!el) return;
        el.innerHTML = html; el.focus();
        const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      }, []);
      const done = () => onDone(String(ref.current?.innerHTML || '').replace(/<div>/g, '<br>').replace(/<\/div>/g, '').replace(/^<br>/, '').replace(/&nbsp;/g, ' '));
      return h('div', {ref, contentEditable: true, suppressContentEditableWarning: true, onBlur: done, onPointerDown: (ev) => ev.stopPropagation(),
        onKeyDown: (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.currentTarget.blur(); } if ((ev.metaKey || ev.ctrlKey) && ['b', 'i', 'u'].includes(ev.key.toLowerCase())) { ev.preventDefault(); document.execCommand({b: 'bold', i: 'italic', u: 'underline'}[ev.key.toLowerCase()]); } },
        onPaste: (ev) => { const t = ev.clipboardData?.getData('text/plain'); if (t == null) return; ev.preventDefault(); document.execCommand('insertText', false, t); }});
    }
    // A whole slide at a scale: the stage, the filmstrip, Present and the history preview draw this.
    function SlideView({slide, look, charts, scale, editable = false, live = false, sel = null, hot = null, editing = null, onDown, onEdit, onText, onRows, onBack}) {
      return h('div', {className: 'vxs-frame', style: {width: 1600 * scale, height: 900 * scale}},
        h('div', {className: 'vxs-slide' + (editable ? ' vxs-ed' : ''), style: {transform: 'scale(' + scale + ')', background: look.bg, color: look.fg, fontFamily: look.body, '--vxs-accent': look.accent}, onPointerDown: editable ? onBack : undefined},
          slide.elements.map((e) => h(SlideEl, {key: e.id, e, look, charts, editable, live, selected: sel === e.id, hot: hot === e.id, editing: editing === e.id, onDown, onEdit, onText: (html) => onText(e.id, html), onRows: (rows) => onRows?.(e.id, rows)}))));
    }

    function SlidesEditor({id, onClose, embedded = false}) {
      ensureSlidesStyle();
      const [state, setState] = useState(null); // {artifact, deck, comments, charts, stamp, sessionId, templates, themes}
      const [error, setError] = useState('');
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [cur, setCur] = useState(null);
      const [sel, setSel] = useState(null);
      const [editing, setEditing] = useState(null);
      const [pop, setPop] = useState(null); // {kind, x, y}
      const [side, setSide] = useState(false);
      // The slide rail at the left: hidden while the deck is empty, and on request.
      // Unset, it follows the layout: hidden while the chat sits beside the deck, shown otherwise.
      const [railPick, setRailPick] = useState(() => { try { const v = localStorage.getItem('vx.slides.rail'); return v === '1' ? true : v === '0' ? false : null; } catch { return null; } });
      const [, setLayoutTick] = useState(0);
      useEffect(() => {
        const mo = new MutationObserver(() => setLayoutTick((n) => n + 1));
        mo.observe(document.documentElement, {attributes: true, attributeFilter: ['data-vx-art']});
        return () => mo.disconnect();
      }, []);
      const rail = railPick ?? document.documentElement.getAttribute('data-vx-art') !== 'chat';
      const toggleRail = () => { const next = !rail; try { localStorage.setItem('vx.slides.rail', next ? '1' : '0'); } catch { /* private mode */ } setRailPick(next); };
      const [draft, setDraft] = useState(false);
      const [active, setActive] = useState(null);
      const [askOpen, setAskOpen] = useState(false);
      const [waiting, setWaiting] = useState(null);
      const [sharing, setSharing] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, deck}
      const [present, setPresent] = useState(null); // slide index
      const [dropAt, setDropAt] = useState(null);
      const [box, setBox] = useState({w: 800, h: 450});
      const [titleText, setTitleText] = useState(null);
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);
      const deckRef = useRef(null);
      const pending = useRef(new Map());
      const inflight = useRef(false);
      const timer = useRef(null);
      const stampRef = useRef(null);
      const drag = useRef(null);
      const stageRef = useRef(null);
      const fileRef = useRef(null);
      const dragSlide = useRef(null);

      const adopt = (data) => {
        stampRef.current = data.stamp;
        deckRef.current = structuredClone(data.deck);
        setState((s) => ({...(s || {}), ...data}));
        setCur((c) => (data.deck.slides.some((x) => x.id === c) ? c : data.deck.slides[0]?.id ?? null));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current.clear();
        get('/slides?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || inflight.current || pending.current.size || drag.current || !stampRef.current) return;
          try {
            const d = await get('/slides?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (!live || d.same || inflight.current || pending.current.size || drag.current) return;
            adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);
      // The stage's size: the slide is scaled to fit it.
      useEffect(() => {
        const el = stageRef.current; if (!el) return undefined;
        const ro = new ResizeObserver(() => setBox({w: el.clientWidth - 40, h: el.clientHeight - 96}));
        ro.observe(el);
        return () => ro.disconnect();
      }, [Boolean(state)]);

      // ---------------------------------------------------------------------- saving
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.size) return;
        const ops = [...pending.current.values()];
        pending.current.clear();
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/slides/ops', {id, ops});
          stampRef.current = d.stamp;
          if (!pending.current.size && !drag.current) { deckRef.current = structuredClone(d.deck); setState((s) => ({...s, artifact: d.artifact, deck: d.deck, charts: d.charts, stamp: d.stamp, designSystem: d.designSystem ?? null})); setCur((c) => (d.deck.slides.some((x) => x.id === c) ? c : d.deck.slides[0]?.id ?? null)); }
          else setState((s) => ({...s, artifact: d.artifact, charts: {...s.charts, ...d.charts}, stamp: d.stamp, designSystem: d.designSystem ?? null}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); }
        inflight.current = false;
        if (pending.current.size) schedule();
      };
      const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 500); };
      const queue = (op, key) => { pending.current.set(key || op.op + ':' + Math.random(), op); setSaving('Editing\u2026'); schedule(); rerender(); };
      useEffect(() => () => { if (pending.current.size) { const ops = [...pending.current.values()]; pending.current.clear(); post('/slides/ops', {id, ops}).catch(() => {}); } }, [id]);
      useEffect(() => {
        const away = () => { if (pending.current.size) void flush(); };
        window.addEventListener('beforeunload', away); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('beforeunload', away); document.removeEventListener('visibilitychange', away); };
      }, [id]);

      const deck = () => deckRef.current;
      const slideOf = (sidv) => deck()?.slides.find((s) => s.id === sidv);
      const slide = () => slideOf(cur) || deck()?.slides[0];
      const elOf = (eid) => slide()?.elements.find((e) => e.id === eid);
      const setEl = (e) => { const s = slide(); if (!s) return; const i = s.elements.findIndex((x) => x.id === e.id); if (i < 0) return; s.elements[i] = e; queue({op: 'set_element', slide: s.id, element: e}, 'e:' + s.id + ':' + e.id); };
      const styleSel = (patch) => { const e = elOf(sel); if (!e) return; const next = {...e, style: {...e.style, ...patch}}; for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next.style[k]; setEl(next); };
      const addEl = (e) => { const s = slide(); if (!s) { setPop(null); return e; } s.elements.push(e); queue({op: 'add_element', slide: s.id, element: e}); setSel(e.id); setPop(null); return e; };
      const removeEl = (eid) => { const s = slide(); if (!s) return; s.elements = s.elements.filter((e) => e.id !== eid); queue({op: 'delete_element', slide: s.id, id: eid}); setSel(null); setEditing(null); };
      const orderEl = (to) => { const s = slide(); if (!s) return; const i = s.elements.findIndex((e) => e.id === sel); if (i < 0) return; const [e] = s.elements.splice(i, 1); if (to === 'back') s.elements.unshift(e); else s.elements.push(e); queue({op: 'order_element', slide: s.id, id: sel, to}); };
      const insertSlide = (newSlide, afterId) => {
        const all = deck().slides; const i = afterId ? all.findIndex((s) => s.id === afterId) : -1;
        all.splice(i + 1, 0, newSlide);
        queue({op: 'insert_slide', after: afterId || null, slide: newSlide});
        setCur(newSlide.id); setSel(null); setPop(null);
      };
      const deleteSlide = (sidv) => {
        const all = deck().slides;
        const i = all.findIndex((s) => s.id === sidv); if (i < 0) return;
        all.splice(i, 1); queue({op: 'delete_slide', id: sidv});
        if (cur === sidv) setCur(all[Math.max(0, i - 1)]?.id ?? null);
        setSel(null);
      };
      const moveSlide = (sidv, toIndex) => {
        const all = deck().slides; const i = all.findIndex((s) => s.id === sidv); if (i < 0) return;
        const [s] = all.splice(i, 1); const j = Math.max(0, Math.min(all.length, toIndex > i ? toIndex - 1 : toIndex));
        all.splice(j, 0, s);
        queue({op: 'move_slide', id: sidv, after: j > 0 ? all[j - 1].id : null});
      };
      const setNotes = (text) => { const s = slide(); if (!s) return; s.notes = text; queue({op: 'set_notes', slide: s.id, notes: text}, 'n:' + s.id); };
      const setTheme = (name) => { const t = state.themes?.[name]; if (!t) return; deck().theme = {...t}; queue({op: 'set_theme', theme: name}, 'theme'); setPop(null); };

      // --------------------------------------------------- moving and resizing elements
      const stopEdit = () => { if (editing) document.activeElement?.blur?.(); setEditing(null); };
      const scale = Math.max(0.05, Math.min(box.w / 1600, box.h / 900));
      const onDown = (ev, e, corner) => {
        if (preview || ev.button !== 0) return;
        ev.stopPropagation(); ev.preventDefault();
        if (editing && editing !== e.id) stopEdit();
        setSel(e.id);
        drag.current = {id: e.id, corner, sx: ev.clientX, sy: ev.clientY, o: {x: e.x, y: e.y, w: e.w, h: e.h}, moved: false};
      };
      useEffect(() => {
        const move = (ev) => {
          const d = drag.current; if (!d) return;
          const dx = (ev.clientX - d.sx) / scale, dy = (ev.clientY - d.sy) / scale;
          if (!d.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
          d.moved = true;
          const e = elOf(d.id); if (!e) return;
          const o = d.o; let {x, y, w, h: hh} = o;
          if (!d.corner) { x = o.x + dx; y = o.y + dy; }
          else {
            if (d.corner.includes('w')) { x = Math.min(o.x + o.w - 20, o.x + dx); w = o.w - (x - o.x); }
            if (d.corner.includes('e')) w = Math.max(20, o.w + dx);
            if (d.corner.includes('n')) { y = Math.min(o.y + o.h - 20, o.y + dy); hh = o.h - (y - o.y); }
            if (d.corner.includes('s')) hh = Math.max(20, o.h + dy);
          }
          Object.assign(e, {x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh)});
          rerender();
        };
        const up = () => { const d = drag.current; drag.current = null; if (d?.moved) { const e = elOf(d.id); if (e) setEl({...e}); } };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
        return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      });
      // Keys on the stage: Delete removes the element, arrows nudge it.
      useEffect(() => {
        const key = (ev) => {
          if (present !== null || editing || !sel || preview) return;
          const t = ev.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
          const e = elOf(sel); if (!e) return;
          if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); removeEl(sel); return; }
          const step = ev.shiftKey ? 50 : 10;
          const d = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[ev.key];
          if (d) { ev.preventDefault(); setEl({...e, x: e.x + d[0], y: e.y + d[1]}); }
          if (ev.key === 'Enter' && (e.kind === 'text' || e.kind === 'shape')) { ev.preventDefault(); setEditing(e.id); }
        };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
      });

      // ----------------------------------------------------------------------- inserts
      const addText = () => addEl({id: sid('e'), kind: 'text', x: 400, y: 380, w: 800, h: 140, text: 'Text', style: {size: 40}});
      const addShape = (shape) => addEl({id: sid('e'), kind: 'shape', x: shape === 'line' || shape === 'arrow' ? 550 : 650, y: shape === 'line' || shape === 'arrow' ? 420 : 300, w: shape === 'line' || shape === 'arrow' ? 500 : 300, h: shape === 'line' ? 20 : shape === 'arrow' ? 60 : 300, text: '', style: {shape, fill: 'accent', color: '#ffffff', align: 'center', size: 32}});
      const addTable = () => addEl({id: sid('e'), kind: 'table', x: 200, y: 220, w: 1200, h: 420, rows: [['Column 1', 'Column 2', 'Column 3'], ['', '', ''], ['', '', '']], style: {size: 28, header: true}});
      const addVideo = () => {
        setPop(null);
        const url = window.prompt('Video address: a YouTube or Vimeo link, or an https link to an .mp4 or .webm file', 'https://');
        if (!url || url.trim() === 'https://') return;
        if (!videoOf(url.trim())) { setError('Use a YouTube or Vimeo link, or an https link to an .mp4 or .webm file.'); return; }
        addEl({id: sid('e'), kind: 'video', x: 260, y: 160, w: 1080, h: 608, src: url.trim(), alt: ''});
      };
      // A table's rows and columns, from the toolbar of a selected table.
      const tableAct = (act) => {
        const e = elOf(sel); if (!e || e.kind !== 'table') return;
        let rows = (e.rows || []).map((r) => [...r]); const n = rows[0]?.length || 1;
        if (act === 'row+') rows.push(Array(n).fill(''));
        if (act === 'row-' && rows.length > 1) rows.pop();
        if (act === 'col+' && n < 12) rows = rows.map((r) => [...r, '']);
        if (act === 'col-' && n > 1) rows = rows.map((r) => r.slice(0, -1));
        if (act === 'header') { setEl({...e, rows, style: {...e.style, header: e.style.header ? undefined : true}}); return; }
        setEl({...e, rows});
      };
      const addChart = () => addEl({id: sid('e'), kind: 'chart', x: 300, y: 220, w: 1000, h: 560, chart: {kind: 'bar', title: 'Chart', labels: ['A', 'B', 'C', 'D'], series: [{name: 'Series 1', values: [4, 7, 3, 6]}]}});
      const addImage = async (file) => {
        if (!file) return;
        if (!/^image\/(?:png|jpeg|gif|webp)$/.test(file.type)) { setError('Pick a PNG, JPEG, GIF or WebP image.'); return; }
        try {
          let src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });
          const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
          if (img.width > 1600 || src.length > 1_500_000) {
            const k = Math.min(1, 1600 / img.width); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c.toDataURL('image/jpeg', 0.85);
          }
          const ratio = img.height / img.width || 0.6; const w = Math.min(1000, 600 / ratio);
          addEl({id: sid('e'), kind: 'image', x: Math.round(800 - w / 2), y: 150, w: Math.round(w), h: Math.round(w * ratio), src, alt: file.name.replace(/\.[^.]+$/, '')});
        } catch (e) { setError('Could not read the image: ' + (e?.message || 'unknown error')); }
      };
      const imageLink = () => { const url = window.prompt('Image address', 'https://'); if (url && /^https?:\/\//i.test(url.trim())) addEl({id: sid('e'), kind: 'image', x: 400, y: 150, w: 800, h: 600, src: url.trim(), alt: ''}); else setPop(null); };

      // ---------------------------------------------------------------------- comments
      const reload = async () => { try { const d = await get('/slides?id=' + encodeURIComponent(id)); if (!pending.current.size) adopt(d); else setState((s) => ({...s, comments: d.comments})); } catch { /* next poll */ } };
      const commentAct = async (input) => {
        try {
          const d = await post('/slides/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments, stamp: d.stamp}));
          stampRef.current = null;
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return true;
        } catch (e) { setError(e.message); return false; }
      };
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, state?.artifact?.version]);
      // Ask: the AskBar sends the request with the slide and the element selected.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/slides/ask', {id, text, slide: cur || undefined, element: sel || undefined});
        setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId})); stampRef.current = null;
      };
      // The deck keeps a copy of its design system: when the one picked changes, an edit refreshes it.
      useEffect(() => {
        if (!state?.deck || preview) return;
        const live = state.designSystem?.id || null; const kept = deckRef.current?.system?.id || null;
        if (live !== kept && !pending.current.has('sys')) queue({op: 'sync_system'}, 'sys');
      }, [state?.designSystem?.id, state?.deck?.system?.id]);
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const r = await fetch(API + '/raw?id=' + encodeURIComponent(id) + '&version=' + number, {credentials: 'same-origin', cache: 'no-store'}); setPreview({number, deck: JSON.parse(await r.text())}); setHistory(false); setSel(null); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/slides/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; await reload(); } catch (e) { setError(e.message); }
      };
      const rename = async (t) => { setTitleText(null); if (!t.trim() || t.trim() === state.artifact.title) return; try { const d = await post('/slides/ops', {id, title: t.trim(), ops: []}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); } };

      // ----------------------------------------------------------------------- present
      useEffect(() => {
        if (present === null) return undefined;
        const n = deck()?.slides.length || 1;
        const key = (ev) => {
          if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(ev.key)) { ev.preventDefault(); setPresent((p) => Math.min(n - 1, p + 1)); }
          else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(ev.key)) { ev.preventDefault(); setPresent((p) => Math.max(0, p - 1)); }
          else if (ev.key === 'Home') setPresent(0);
          else if (ev.key === 'End') setPresent(n - 1);
          else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); setPresent(null); }
        };
        const off = () => { if (!document.fullscreenElement) setPresent(null); };
        window.addEventListener('keydown', key, true); document.addEventListener('fullscreenchange', off);
        return () => { window.removeEventListener('keydown', key, true); document.removeEventListener('fullscreenchange', off); };
      }, [present !== null]);
      const startShow = (from) => { setSel(null); setEditing(null); setPresent(from); document.documentElement.requestFullscreen?.().catch(() => {}); };
      const endShow = () => { setPresent(null); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Slides', type: 'slides', label: 'Slides'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.deck || !deck()) return h(ArtifactShell, {onClose, embedded, title: 'Slides', type: 'slides', label: 'Slides'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const shown = preview ? {...preview.deck, theme: preview.deck.theme || deck().theme} : deck();
      const slides = shown.slides || [];
      const curIndex = Math.max(0, slides.findIndex((s) => s.id === cur));
      const s = slides[curIndex] || slides[0] || null;
      const theme = shown.theme;
      const look = lookOf(theme, preview ? preview.deck.system : (state.designSystem ?? deck().system));
      const canEdit = !preview;
      const e = canEdit ? elOf(sel) : null;
      const comments = state.comments || [];
      const openOn = (sidv) => comments.filter((c) => !c.resolved && c.slide === sidv).length;
      // Menus open under a top button, or above a bottom bar button.
      const popAt = (ev, kind, up = false) => { ev.stopPropagation(); const r = ev.currentTarget.getBoundingClientRect(); setPop((p) => (p?.kind === kind ? null : {kind, x: r.left, y: up ? r.top - 6 : r.bottom + 4, up})); };
      const hotEl = active ? comments.find((c) => c.id === active)?.element : null;

      if (present !== null && deck().slides.length) {
        const ps = deck().slides[present] || deck().slides[0];
        const k = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
        return h('div', {className: 'vxs-show', role: 'dialog', 'aria-label': 'Presenting', 'data-testid': 'slides-present', onClick: () => setPresent((p) => Math.min(deck().slides.length - 1, p + 1))},
          h(SlideView, {slide: ps, look, charts: state.charts, scale: k, live: true}),
          h('span', {className: 'vxs-count'}, (present + 1) + ' / ' + deck().slides.length),
          h('button', {type: 'button', className: 'vxs-x', onClick: (ev) => { ev.stopPropagation(); endShow(); }}, 'Exit'));
      }

      const popEl = pop ? h('div', {className: 'vxs-pop', style: {position: 'fixed', left: Math.max(8, Math.min(pop.x, window.innerWidth - 380)), top: pop.y, transform: pop.up ? 'translateY(-100%)' : undefined}, role: 'menu', onClick: (ev) => ev.stopPropagation(), onPointerDown: (ev) => ev.stopPropagation()},
        pop.kind === 'layout' ? LAYOUT_NAMES.map(([l, label]) => h('button', {key: l, type: 'button', role: 'menuitem', 'data-testid': 'slides-layout-' + l, onClick: () => insertSlide(reid(state.templates?.[l] || {layout: l, elements: [], notes: ''}), s?.id)}, label))
          : pop.kind === 'theme' ? Object.values(state.themes || {}).map((t) => h('button', {key: t.name, type: 'button', role: 'menuitemradio', 'aria-checked': theme.name === t.name, onClick: () => setTheme(t.name)},
            h('span', {className: 'vxs-sw', style: {background: t.bg}}), h('span', {className: 'vxs-sw', style: {background: t.accent}}), (theme.name === t.name ? '\u2713 ' : '') + t.name[0].toUpperCase() + t.name.slice(1)))
          : pop.kind === 'image' ? [h('button', {key: 'u', type: 'button', role: 'menuitem', onClick: () => { setPop(null); fileRef.current?.click(); }}, 'Upload an image\u2026'), h('button', {key: 'l', type: 'button', role: 'menuitem', onClick: imageLink}, 'From a link\u2026')]
          : pop.kind === 'shape' ? [...[['rect', 'Rectangle'], ['round', 'Rounded rectangle'], ['ellipse', 'Ellipse'], ['line', 'Line'], ['arrow', 'Arrow']].map(([k2, label]) => h('button', {key: k2, type: 'button', role: 'menuitem', 'data-testid': 'slides-shape-' + k2, onClick: () => addShape(k2)}, label)),
            h('button', {key: 'chart', type: 'button', role: 'menuitem', onClick: addChart}, 'Chart')]
          : pop.kind === 'chart' && e?.kind === 'chart' ? h(ChartData, {chart: e.chart, onApply: (chart) => { setEl({...e, chart}); setPop(null); }, onCancel: () => setPop(null)})
          : null) : null;

      const tools = h('div', {className: 'vxs-tools', role: 'toolbar', 'aria-label': 'Slide tools', 'data-testid': 'slides-toolbar'},
        h('input', {className: 'vxs-title', value: titleText ?? a.title, 'aria-label': 'Title', 'data-testid': 'slides-title', onChange: (ev) => setTitleText(ev.target.value), onBlur: (ev) => rename(ev.target.value), onKeyDown: (ev) => { if (ev.key === 'Enter') ev.currentTarget.blur(); }}),
        h('span', {className: 'vxd-sep'}),
        e && (e.kind === 'text' || e.kind === 'shape' || e.kind === 'table') && e.style.shape !== 'arrow' && e.style.shape !== 'line' ? [
          h('select', {key: 'size', value: e.style.size || 32, 'aria-label': 'Font size', onChange: (ev) => styleSel({size: Number(ev.target.value)})}, [...new Set([...SIZES, e.style.size || 32])].sort((x, y) => x - y).map((n) => h('option', {key: n, value: n}, n))),
          h('button', {key: 'b', type: 'button', 'aria-pressed': Boolean(e.style.bold), title: 'Bold', onClick: () => styleSel({bold: e.style.bold ? undefined : true})}, h('b', null, 'B')),
          h('button', {key: 'i', type: 'button', 'aria-pressed': Boolean(e.style.italic), title: 'Italic', onClick: () => styleSel({italic: e.style.italic ? undefined : true})}, h('i', null, 'I')),
          h('input', {key: 'c', type: 'color', title: 'Text colour', value: hex6(e.style.color || look.fg), onChange: (ev) => styleSel({color: ev.target.value})}),
          h('button', {key: 'al', type: 'button', title: 'Align', onClick: () => styleSel({align: ({left: 'center', center: 'right', right: 'left'})[e.style.align || 'left']})}, ({left: '\u2261 Left', center: '\u2261 Center', right: '\u2261 Right'})[e.style.align || 'left']),
          e.kind === 'text' ? h('button', {key: 'li', type: 'button', 'aria-pressed': Boolean(e.style.list), title: 'Bullets', onClick: () => styleSel({list: e.style.list === 'bullet' ? 'number' : e.style.list === 'number' ? undefined : 'bullet'})}, e.style.list === 'number' ? '1. List' : '\u2022 List') : null,
        ] : null,
        e && (e.kind === 'shape' || e.kind === 'text') ? h('input', {type: 'color', title: e.kind === 'shape' ? 'Colour' : 'Fill', value: hex6(fillOf(e.style.fill, look) || (e.kind === 'shape' ? look.accent : '#ffffff')), onChange: (ev) => styleSel({fill: ev.target.value})}) : null,
        e && e.kind === 'shape' && look.system ? [h('button', {key: 'fp', type: 'button', title: 'Primary colour of the design system', onClick: () => styleSel({fill: 'primary'})}, h('span', {className: 'vxs-sw', style: {background: look.primary}})), h('button', {key: 'fa', type: 'button', title: 'Accent colour of the design system', onClick: () => styleSel({fill: 'accent'})}, h('span', {className: 'vxs-sw', style: {background: look.accent}}))] : null,
        e && e.kind === 'table' ? [
          h('button', {key: 'r+', type: 'button', title: 'Add a row', onClick: () => tableAct('row+')}, '+ Row'), h('button', {key: 'r-', type: 'button', title: 'Remove the last row', onClick: () => tableAct('row-')}, '\u2212 Row'),
          h('button', {key: 'c+', type: 'button', title: 'Add a column', onClick: () => tableAct('col+')}, '+ Column'), h('button', {key: 'c-', type: 'button', title: 'Remove the last column', onClick: () => tableAct('col-')}, '\u2212 Column'),
          h('button', {key: 'hd', type: 'button', 'aria-pressed': Boolean(e.style.header), title: 'First row as a header', onClick: () => tableAct('header')}, 'Header')] : null,
        e && e.kind === 'video' ? h('button', {type: 'button', title: 'Change the video link', onClick: () => { const url = window.prompt('Video address', e.src || 'https://'); if (url && videoOf(url.trim())) setEl({...e, src: url.trim()}); else if (url) setError('Use a YouTube or Vimeo link, or an https link to an .mp4 or .webm file.'); }}, 'Video link') : null,
        e && e.kind === 'chart' ? h('button', {type: 'button', onClick: (ev) => popAt(ev, 'chart')}, 'Edit data') : null,
        e ? [h('button', {key: 'f', type: 'button', title: 'Bring to front', onClick: () => orderEl('front')}, '\u2912'), h('button', {key: 'k', type: 'button', title: 'Send to back', onClick: () => orderEl('back')}, '\u2913'), h('button', {key: 'd', type: 'button', title: 'Delete', style: {color: '#c0392b'}, onClick: () => removeEl(e.id)}, '\u2715')] : null,
        h('span', {style: {flex: 1}}),
        slides.length ? h('button', {type: 'button', 'aria-pressed': rail, onClick: toggleRail, 'data-testid': 'slides-rail', title: rail ? 'Hide the slide list' : 'Show the slide list'}, ICON(SICONS.rail)) : null,
        slides.length && !rail ? h('span', {className: 'vxs-pager'},
          h('button', {type: 'button', title: 'Previous slide', disabled: curIndex <= 0, onClick: () => { stopEdit(); setSel(null); setCur(slides[curIndex - 1].id); }, 'data-testid': 'slides-prev'}, '\u2039'),
          h('span', null, (curIndex + 1) + ' / ' + slides.length),
          h('button', {type: 'button', title: 'Next slide', disabled: curIndex >= slides.length - 1, onClick: () => { stopEdit(); setSel(null); setCur(slides[curIndex + 1].id); }, 'data-testid': 'slides-next'}, '\u203a'),
          canEdit ? h('button', {type: 'button', title: 'New slide', onClick: (ev) => popAt(ev, 'layout')}, '+') : null) : null,
        look.system ? h('span', {className: 'vxa-wide', style: {fontSize: 12, color: '#8a8f98', padding: '0 6px'}, title: 'The design system of this deck'}, look.system) : null,
        h('button', {type: 'button', disabled: !canEdit, onClick: (ev) => popAt(ev, 'theme'), 'data-testid': 'slides-theme', title: look.system ? 'The design system draws the slides; the theme shows when there is none' : 'Theme'}, h('span', {className: 'vxs-sw', style: {background: theme.accent}}), 'Theme'),
        h('button', {type: 'button', 'aria-pressed': side, onClick: () => setSide((v) => !v), 'data-testid': 'slides-comments', title: 'Comments'}, ICON(SICONS.comment), String(comments.filter((c) => !c.resolved).length)),
        h('button', {type: 'button', disabled: !slides.length, onClick: () => startShow(curIndex), 'data-testid': 'slides-present-btn'}, '\u25b6 Present'),
        h('input', {ref: fileRef, type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onChange: (ev) => { void addImage(ev.target.files?.[0]); ev.target.value = ''; }}));

      const strip = h('div', {className: 'vxs-strip', 'aria-label': 'Slides', 'data-testid': 'slides-strip'},
        slides.map((x, i) => h('div', {key: x.id, className: 'vxs-th' + (x.id === s?.id ? ' on' : '') + (dropAt === i ? ' drop' : ''), draggable: canEdit, 'data-testid': 'slides-thumb',
          onClick: () => { stopEdit(); setCur(x.id); setSel(null); },
          onDragStart: (ev) => { dragSlide.current = x.id; ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', x.id); } catch { /* old browsers */ } },
          onDragOver: (ev) => { if (!dragSlide.current) return; ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(); setDropAt(ev.clientY > r.top + r.height / 2 ? i + 1 : i); },
          onDragEnd: () => { dragSlide.current = null; setDropAt(null); },
          onDrop: (ev) => { ev.preventDefault(); if (dragSlide.current != null && dropAt != null) moveSlide(dragSlide.current, dropAt); dragSlide.current = null; setDropAt(null); }},
          h('span', null, i + 1),
          h('div', {className: 'vxs-mini'}, h(SlideView, {slide: x, look, charts: state.charts, scale: (window.innerWidth <= 760 ? 74 : 132) / 1600})),
          openOn(x.id) ? h('i', null, openOn(x.id)) : null,
          canEdit ? h('div', {className: 'vxs-act', onClick: (ev) => ev.stopPropagation()},
            h('button', {type: 'button', title: 'Duplicate', onClick: () => insertSlide(reid(x), x.id)}, '\u29c9'),
            h('button', {type: 'button', title: 'Delete slide', onClick: () => deleteSlide(x.id)}, '\u2715')) : null)),
        canEdit ? h('button', {type: 'button', className: 'vxs-new', 'data-testid': 'slides-new', onClick: (ev) => popAt(ev, 'layout')}, '+ New slide') : null);

      const commentCard = (c) => h('div', {key: c.id, className: 'vxd-card' + (active === c.id ? ' on' : ''), 'data-testid': 'slides-comment', onClick: () => { setActive(c.id); if (c.slide && slideOf(c.slide)) setCur(c.slide); }},
        h('div', {className: 'q'}, 'Slide ' + (deck().slides.findIndex((x) => x.id === c.slide) + 1 || '?') + (c.element ? ' \u00b7 an element' : '')),
        c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
          h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
          h('p', null, m.text))),
        waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
        c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
          : active === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null);
      const here = s ? comments.filter((c) => c.slide === s.id && !c.resolved) : [];
      const elsewhere = comments.filter((c) => c.slide !== s?.id && !c.resolved);
      const sidePanel = side ? h('div', {className: 'vxs-side', 'aria-label': 'Comments'},
        h('h4', null, s ? 'Slide ' + (curIndex + 1) : 'Comments'),
        here.map(commentCard),
        draft && s ? h('div', {className: 'vxd-card on', 'data-testid': 'slides-comment-draft'}, h('div', {className: 'q'}, sel ? 'On the selected element' : 'On this slide'),
          h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', slide: s.id, element: sel || undefined, text})) setDraft(false); }, onCancel: () => setDraft(false)}))
          : canEdit && s ? h('button', {type: 'button', className: 'vxa-btn', style: {width: '100%', marginBottom: 14}, onClick: () => setDraft(true)}, '+ Comment on this slide') : null,
        elsewhere.length ? h('h4', null, 'Other slides') : null,
        elsewhere.map(commentCard),
        comments.some((c) => c.resolved) ? h('h4', null, 'Resolved') : null,
        comments.filter((c) => c.resolved).map(commentCard)) : null;

      // The floating bar at the bottom of the stage: inserts, comment, Ask.
      const barBtn = (key, title, icon, onClick, extra = {}) => h('button', {key, type: 'button', title, 'aria-label': title, disabled: !canEdit || (!s && key !== 'comment'), onClick, 'data-testid': 'slides-bar-' + key, ...extra}, icon);
      const bar = h('div', {className: 'vxs-bar', role: 'toolbar', 'aria-label': 'Insert', 'data-testid': 'slides-bar', onPointerDown: (ev) => ev.stopPropagation(), onClick: (ev) => ev.stopPropagation()},
        barBtn('text', 'Text box', ICON(SICONS.text), addText),
        barBtn('image', 'Image', ICON(SICONS.image), (ev) => popAt(ev, 'image', true), {'aria-expanded': pop?.kind === 'image', 'aria-haspopup': 'menu'}),
        barBtn('video', 'Video', ICON(SICONS.video), addVideo),
        barBtn('table', 'Table', ICON(SICONS.table), addTable),
        barBtn('shape', 'Shapes', ICON(SICONS.shape), (ev) => popAt(ev, 'shape', true), {'aria-expanded': pop?.kind === 'shape', 'aria-haspopup': 'menu'}),
        h('i', {'aria-hidden': 'true'}),
        barBtn('comment', 'Comment', ICON(SICONS.comment), () => { setSide(true); if (s) setDraft(true); }, {'aria-pressed': side}),
        canEdit ? h(AskButton, {onClick: () => { setPop(null); setAskOpen((v) => !v); }}) : null);
      const empty = !slides.length;
      const emptyStage = h('div', {className: 'vxs-empty', 'data-testid': 'slides-empty', onPointerDown: (ev) => ev.stopPropagation()},
        h('span', {className: 'vxs-empty-icon', 'aria-hidden': 'true'}, ICON(SICONS.deck)),
        h('p', null, 'This presentation has no slides yet. Add one, or let the agent add some.'),
        canEdit ? h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'slides-add-first', onClick: () => insertSlide(reid(state.templates?.title || {layout: 'title', elements: [], notes: ''}), null)}, 'Add slide') : null,
        // Embedded (no chat beside it), the tips and the design system picker show here instead.
        embedded ? h('div', {className: 'tips'}, h(TipStage, {type: 'slides'})) : null,
        embedded ? h(DesignSystemPicker, {id}) : null);

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'slides', label: 'Slides', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : slides.length + ' slide' + (slides.length === 1 ? '' : 's'), a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, waiting && !waiting.commentId ? 'Vertex is editing\u2026' : saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this deck', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'slides-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        h('div', {className: 'vxs-wrap', onClick: () => setPop(null)},
          preview ? h('div', {className: 'vxa-ask', style: {position: 'static', margin: 8}},
            h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
            h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
            h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
          error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'static', margin: 8}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
          tools,
          h('div', {className: 'vxs-main'},
            empty || !rail ? null : strip,
            h('div', {className: 'vxs-center'},
              h('div', {className: 'vxs-stage bar', ref: stageRef, 'data-testid': 'slides-stage', onPointerDown: () => { stopEdit(); setSel(null); }},
                empty ? emptyStage : s ? h(SlideView, {slide: s, look, charts: state.charts, scale, editable: canEdit, sel, hot: hotEl, editing,
                  onDown, onEdit: (eid) => { setSel(eid); setEditing(eid); },
                  onText: (eid, html) => { setEditing(null); const x = elOf(eid); if (x && x.text !== html) setEl({...x, text: html}); else rerender(); },
                  onRows: (eid, rows) => { setEditing(null); const x = elOf(eid); if (x && JSON.stringify(x.rows) !== JSON.stringify(rows)) setEl({...x, rows}); else rerender(); },
                  onBack: (ev) => { ev.stopPropagation(); stopEdit(); setSel(null); }}) : null,
                !askOpen && canEdit ? h('div', {className: 'vxs-pill'}, h(WorkingPill, {id})) : null,
                askOpen && canEdit ? h('div', {onPointerDown: (ev) => ev.stopPropagation(), onClick: (ev) => ev.stopPropagation()},
                  h(AskBar, {id, onAsk: askAgent, onClose: () => setAskOpen(false), placeholder: sel ? 'Describe a change to the selected element' : s ? 'Describe a change to this slide or the deck' : 'Describe the slides to make'})) : null,
                bar),
              s ? h('div', {className: 'vxs-notes'}, h('label', {htmlFor: 'vxs-notes-' + id}, 'Speaker notes'),
                h('textarea', {id: 'vxs-notes-' + id, key: s.id, readOnly: !canEdit, value: s.notes || '', placeholder: 'Click to add speaker notes', 'data-testid': 'slides-notes', onChange: (ev) => setNotes(ev.target.value)})) : null),
            sidePanel),
          popEl));
    }
    // A chart's data, edited as its JSON (kind, title, labels, series).
    function ChartData({chart, onApply, onCancel}) {
      const [text, setText] = useState(() => JSON.stringify(chart, null, 1));
      const [bad, setBad] = useState('');
      const apply = () => { try { const c = JSON.parse(text); if (!c || !Array.isArray(c.labels)) throw new Error('labels must be a list'); onApply(c); } catch (e) { setBad(e.message); } };
      return h('div', {style: {display: 'flex', flexDirection: 'column', gap: 6}},
        h('textarea', {value: text, autoFocus: true, 'aria-label': 'Chart data', onChange: (ev) => setText(ev.target.value)}),
        bad ? h('span', {style: {color: '#c0392b', fontSize: 12}}, bad) : h('span', {style: {fontSize: 11.5, color: '#8a8f98'}}, 'kind: bar, line, area or pie'),
        h('div', {style: {display: 'flex', gap: 6, justifyContent: 'flex-end'}}, h('button', {type: 'button', className: 'vxa-btn', onClick: onCancel}, 'Cancel'), h('button', {type: 'button', className: 'vxa-btn primary', onClick: apply}, 'Apply')));
    }
    // The card's picture on the Artifacts page: the first slide in its theme (slides.js deckPreview).
    function SlidesThumb({item}) {
      ensureSlidesStyle();
      const p = item.preview;
      if (!p?.theme) return h('div', {className: 'vxs-card', style: {background: '#fff'}});
      const pc = (v, of) => (v / of * 100) + '%';
      return h('div', {className: 'vxs-card', style: {background: p.theme.bg, color: p.theme.fg, fontFamily: SFONTS[p.theme.font] || SFONTS.sans}},
        (p.elements || []).map((e, i) => h('div', {key: i, style: {left: pc(e.x, 1600), top: pc(e.y, 900), width: pc(e.w, 1600), height: pc(e.h, 900), fontSize: ((e.size || 32) / 16) + 'cqw', fontWeight: e.bold ? 700 : 400, textAlign: e.align || 'left', color: e.color || undefined,
          background: e.k === 'shape' ? (e.shape === 'arrow' ? undefined : e.fill || p.theme.accent) : e.k === 'image' ? 'rgba(128,128,128,.25)' : e.k === 'video' ? '#111' : e.k === 'chart' || e.k === 'table' ? 'rgba(128,128,128,.12)' : (e.fill || undefined), borderRadius: e.shape === 'ellipse' ? '50%' : undefined, padding: e.k === 'text' ? '.3cqw .5cqw' : 0, boxSizing: 'border-box'}},
          e.k === 'chart' ? '\u2581\u2583\u2585\u2587' : e.k === 'shape' && e.shape === 'arrow' ? h('svg', {viewBox: '0 0 10 10', preserveAspectRatio: 'none', style: {width: '100%', height: '100%'}}, h('path', {d: 'M0 5H8M7 2L10 5L7 8', stroke: e.fill || p.theme.accent, fill: 'none'})) : e.list && e.t ? e.t.split('\n').map((l) => '\u2022 ' + l).join('\n') : e.t || '')),
        p.count > 1 ? h('div', {style: {right: '2%', bottom: '3%', fontSize: '3cqw', opacity: 0.5}}, p.count + ' slides') : null);
    }
    KINDS.slides = {label: 'Slides', order: 2, Editor: ({id, onClose, embedded}) => h(SlidesEditor, {id, onClose, embedded}), Thumb: SlidesThumb};
    KIND_TOOLS.push(['slides', 'slides']);
    // kinds/whiteboard.client.js: the Whiteboard editor, as Claude's Whiteboard: an infinite SVG
    // canvas (pan with a drag on the empty board, the hand tool, the wheel or two fingers; zoom with
    // ctrl/cmd + wheel, a pinch or the buttons; Fit), a toolbar (select, sticky note, rectangle,
    // ellipse, diamond, text, arrow, line, pen, frame, image, comment), select and multi-select
    // (shift, a marquee), move, resize, double-click to write, arrows that hold on to items,
    // colours, front and back, comments pinned to an item or a point, Ask, versions and Share.
    // Edits go item by item to /api/artifacts/whiteboard/ops; the board is read again every
    // 2.5 s so the agent's changes show while the person draws. Registers KINDS.whiteboard.
    const WB_COLORS = {
      yellow: {fill: '#fff1a8', line: '#d4a800', text: '#7a5c00'}, orange: {fill: '#ffdcbf', line: '#e07a2e', text: '#a4501a'},
      red: {fill: '#ffcdc8', line: '#d64541', text: '#a12a26'}, pink: {fill: '#ffd3e8', line: '#c2417a', text: '#8f2a5a'},
      purple: {fill: '#e4d9ff', line: '#7a5af5', text: '#5638c4'}, blue: {fill: '#d5e5ff', line: '#3b6fd8', text: '#2a52a8'},
      teal: {fill: '#ccefea', line: '#1f9c8f', text: '#16736a'}, green: {fill: '#d6f2d3', line: '#2f9e44', text: '#22743a'},
      gray: {fill: '#eceae4', line: '#7b7f87', text: '#4a4d52'}, white: {fill: '#ffffff', line: '#c9c6be', text: '#1f1f1f'},
      black: {fill: '#ffffff', line: '#1f1f1f', text: '#1f1f1f'},
    };
    const WB_DEFAULT = {sticky: 'yellow', rect: 'blue', ellipse: 'blue', diamond: 'blue', text: 'black', arrow: 'black', line: 'black', pen: 'black', frame: 'gray', image: 'gray'};
    const WB_SIZE = {sticky: [200, 200], rect: [220, 120], ellipse: [200, 130], diamond: [200, 140], text: [260, 48], frame: [640, 420], image: [320, 220]};
    const WB_TOOLS = [['select', 'Select (V)', 'v'], ['hand', 'Pan (H)', 'h'], ['sticky', 'Sticky note (S)', 's'], ['rect', 'Rectangle (R)', 'r'], ['ellipse', 'Ellipse (O)', 'o'], ['diamond', 'Diamond (D)', 'd'], ['text', 'Text (T)', 't'], ['arrow', 'Arrow (A)', 'a'], ['line', 'Line (L)', 'l'], ['pen', 'Pen (P)', 'p'], ['frame', 'Frame (F)', 'f'], ['image', 'Image from a link', ''], ['comment', 'Comment (C)', 'c']];
    const WB_ICON = {
      select: 'M5 3l13 8-6 1.5L9 19z', hand: 'M8 12V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.5L4 13.5a1.5 1.5 0 0 1 2.5-1.5L8 14',
      sticky: 'M5 4h14v10l-6 6H5zM13 20v-6h6', rect: 'M4 6h16v12H4z', ellipse: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z', diamond: 'M12 3l9 9-9 9-9-9z',
      text: 'M5 6V4h14v2M12 4v16M9 20h6', arrow: 'M5 19L19 5M10 5h9v9', line: 'M5 19L19 5', pen: 'M4 20c3-1 4-4 7-8s6-6 8-6M15 6l3 3', frame: 'M4 8h16M8 4v16M4 4h16v16H4z',
      image: 'M4 5h16v14H4zM8.5 10a1.5 1.5 0 1 0 0-.01M20 16l-5-5-9 8', comment: 'M5 5h14v10H10l-5 4z',
    };
    const WB_CSS = '.vxw-wrap{flex:1;min-height:0;position:relative;overflow:hidden;background:#fbfaf7;touch-action:none;user-select:none;-webkit-user-select:none}'
      + '.vxw-wrap svg.vxw-svg{position:absolute;inset:0;width:100%;height:100%;display:block}.vxw-wrap.pan{cursor:grab}.vxw-wrap.panning{cursor:grabbing}.vxw-wrap.draw{cursor:crosshair}'
      + '.vxw-fo{width:100%;height:100%;display:flex;align-items:center;justify-content:center;text-align:center;box-sizing:border-box;padding:10px 12px;overflow:hidden;word-break:break-word;white-space:pre-wrap;font:15px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f}'
      + '.vxw-fo.left{display:block;text-align:left;padding:4px}'
      + '.vxw-bar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:6;display:flex;gap:2px;align-items:center;padding:4px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.12);max-width:calc(100% - 24px);overflow-x:auto}'
      + '.vxw-bar button,.vxw-sel button,.vxw-zoom button{height:32px;min-width:32px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:none}'
      + '.vxw-bar button:hover,.vxw-sel button:hover,.vxw-zoom button:hover{background:rgba(128,128,128,.14)}.vxw-bar button[aria-pressed="true"]{background:rgba(42,98,209,.14);color:#2a62d1}'
      + '.vxw-sel{position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:6;display:flex;gap:2px;align-items:center;padding:4px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.12);max-width:calc(100% - 24px);overflow-x:auto}'
      + '.vxw-sel .sw{min-width:20px;width:20px;height:20px;padding:0;border-radius:50%;border:1px solid rgba(0,0,0,.15)}.vxw-sel .sw[aria-pressed="true"]{box-shadow:0 0 0 2px #2a62d1}'
      + '.vxw-zoom{position:absolute;right:12px;bottom:14px;z-index:6;display:flex;align-items:center;padding:3px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 4px 14px rgba(0,0,0,.08)}.vxw-zoom span{min-width:44px;text-align:center;font-size:12px}'
      + '.vxw-working{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);z-index:6;pointer-events:none}'
      + '.vxw-edit{position:absolute;z-index:7;margin:0;border:2px solid #2a62d1;border-radius:4px;background:rgba(255,255,255,.96);color:#1f1f1f;resize:none;outline:none;box-sizing:border-box;padding:8px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.35;text-align:center}'
      + '.vxw-pin{position:absolute;z-index:5;width:26px;height:26px;margin:-26px 0 0 0;border-radius:13px 13px 13px 2px;border:2px solid #fff;background:#e0a43a;color:#fff;font:600 11px/22px sans-serif;text-align:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2);padding:0}.vxw-pin.agent{background:#d97757}.vxw-pin.done{background:#8a8f98}'
      + '.vxw-card{position:absolute;z-index:8;width:280px;max-width:calc(100% - 24px);border:1px solid rgba(128,128,128,.25);border-radius:12px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 8px 28px rgba(0,0,0,.16);padding:10px 12px;font-size:13px;line-height:1.45;box-sizing:border-box;user-select:text;-webkit-user-select:text}'
      + '.vxw-card .q{font-size:11.5px;color:#8a8f98;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxw-card textarea{width:100%;box-sizing:border-box;min-height:34px;resize:vertical;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;font:inherit;padding:6px 8px;margin-top:6px}.vxw-card .row{display:flex;gap:6px;justify-content:flex-end;margin-top:6px;align-items:center}.vxw-card .row span{flex:1;font-size:11.5px;color:#8a8f98}.vxw-card .vxa-btn{height:26px;font-size:12px}'
      + '.vxw-list{position:absolute;right:12px;top:12px;z-index:9;width:300px;max-height:70%;overflow:auto;padding:8px;border-radius:14px;border:1px solid rgba(128,128,128,.3);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 36px rgba(0,0,0,.18)}.vxw-list button.th{display:block;width:100%;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;cursor:pointer}.vxw-list button.th:hover{background:rgba(128,128,128,.12)}.vxw-list b{font-size:12.5px}.vxw-list span{display:block;font-size:12px;color:#8a8f98;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxw-thumb{width:100%;height:100%;display:block;background:#f7f6f2}'
      + '@media (prefers-color-scheme:dark){.vxw-wrap{background:#f4f2ec}}';
    function ensureWbStyle() {
      ensureDocStyle();
      if (document.getElementById('vxwb-style')) return;
      const style = document.createElement('style'); style.id = 'vxwb-style'; style.textContent = WB_CSS; document.head.appendChild(style);
    }
    const wbId = () => 'i' + Math.random().toString(16).slice(2, 12).padEnd(10, '0');
    const wbRound = (n) => Math.round(n * 10) / 10;
    const wbColor = (it) => WB_COLORS[it.color] || WB_COLORS.gray;
    const wbHasText = (it) => !['pen', 'line', 'image'].includes(it.kind);
    // The same geometry as the server's (kinds/whiteboard.js): arrows meet the outline of their items.
    function wbEdge(it, tx, ty) {
      const hw = Math.max(1, it.w / 2), hh = Math.max(1, it.h / 2), cx = it.x + hw, cy = it.y + hh, dx = tx - cx, dy = ty - cy;
      if (!dx && !dy) return {x: cx, y: cy};
      let t;
      if (it.kind === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
      else if (it.kind === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
      else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
      t = Math.min(1, t);
      return {x: cx + dx * t, y: cy + dy * t};
    }
    function wbEnds(a, byId) {
      const A = typeof a.from === 'string' ? byId.get(a.from) : null, B = typeof a.to === 'string' ? byId.get(a.to) : null;
      const pa = A ? {x: A.x + A.w / 2, y: A.y + A.h / 2} : (a.from && typeof a.from === 'object' ? a.from : {x: 0, y: 0});
      const pb = B ? {x: B.x + B.w / 2, y: B.y + B.h / 2} : (a.to && typeof a.to === 'object' ? a.to : {x: 0, y: 0});
      const s = A ? wbEdge(A, pb.x, pb.y) : pa, e = B ? wbEdge(B, pa.x, pa.y) : pb;
      return {x1: s.x, y1: s.y, x2: e.x, y2: e.y};
    }
    function wbBox(it, byId) {
      if (it.kind !== 'arrow') return {x: it.x, y: it.y, w: it.w, h: it.h};
      const e = wbEnds(it, byId);
      return {x: Math.min(e.x1, e.x2), y: Math.min(e.y1, e.y2), w: Math.abs(e.x2 - e.x1), h: Math.abs(e.y2 - e.y1)};
    }
    function wbBounds(items, byId) {
      let b = null;
      for (const it of items) {
        const x = wbBox(it, byId);
        if (!b) { b = {...x}; continue; }
        const x2 = Math.max(b.x + b.w, x.x + x.w), y2 = Math.max(b.y + b.h, x.y + x.h);
        b.x = Math.min(b.x, x.x); b.y = Math.min(b.y, x.y); b.w = x2 - b.x; b.h = y2 - b.y;
      }
      return b;
    }
    const wbInside = (a, f) => a.x >= f.x && a.y >= f.y && a.x + a.w <= f.x + f.w && a.y + a.h <= f.y + f.h;
    const wbSorted = (items) => [...items].sort((a, b) => (a.kind === 'frame' ? 0 : 1) - (b.kind === 'frame' ? 0 : 1) || (a.z || 0) - (b.z || 0));
    const wbHead = (x1, y1, x2, y2, s) => {
      const a = Math.atan2(y2 - y1, x2 - x1), l = 10 + s * 2;
      const p = (da) => (x2 - l * Math.cos(a + da)) + ',' + (y2 - l * Math.sin(a + da));
      return p(0.42) + ' ' + x2 + ',' + y2 + ' ' + p(-0.42);
    };
    // One item as SVG elements (the editor's board and its version previews).
    function wbItem(it, byId) {
      const c = wbColor(it);
      const rot = it.rot ? 'rotate(' + it.rot + ' ' + (it.x + it.w / 2) + ' ' + (it.y + it.h / 2) + ')' : undefined;
      const fo = (x, y, w, hh, cls, style) => it.text ? h('foreignObject', {x, y, width: Math.max(1, w), height: Math.max(1, hh), style: {pointerEvents: 'none'}}, h('div', {className: 'vxw-fo' + (cls ? ' ' + cls : ''), style}, it.text)) : null;
      const g = (...children) => h('g', {key: it.id, 'data-wb': it.id, transform: rot}, ...children);
      const pts = (it.points || []).map(([x, y]) => (it.x + x) + ',' + (it.y + y)).join(' ');
      switch (it.kind) {
        case 'sticky': return g(h('rect', {x: it.x + 2, y: it.y + 3, width: it.w, height: it.h, rx: 4, fill: '#000', fillOpacity: 0.08}), h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 4, fill: c.fill}), fo(it.x, it.y, it.w, it.h, '', {fontSize: 16}));
        case 'rect': return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 8, fill: c.fill, stroke: c.line, strokeWidth: it.stroke || 2}), fo(it.x, it.y, it.w, it.h));
        case 'ellipse': return g(h('ellipse', {cx: it.x + it.w / 2, cy: it.y + it.h / 2, rx: it.w / 2, ry: it.h / 2, fill: c.fill, stroke: c.line, strokeWidth: it.stroke || 2}), fo(it.x, it.y, it.w, it.h));
        case 'diamond': return g(h('polygon', {points: [[it.w / 2, 0], [it.w, it.h / 2], [it.w / 2, it.h], [0, it.h / 2]].map(([x, y]) => (it.x + x) + ',' + (it.y + y)).join(' '), fill: c.fill, stroke: c.line, strokeWidth: it.stroke || 2}), fo(it.x + it.w / 4, it.y + it.h / 4, it.w / 2, it.h / 2, '', {fontSize: 14}));
        case 'text': return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, fill: '#fff', fillOpacity: 0.001}), it.text ? fo(it.x, it.y, it.w, it.h, 'left', {fontSize: it.size || 20, color: c.text}) : h('text', {x: it.x + 4, y: it.y + (it.size || 20), fontSize: it.size || 20, fill: '#b4b4b4'}, 'Text'));
        case 'frame': return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 10, fill: '#fff', stroke: c.line, strokeOpacity: 0.55, strokeWidth: it.stroke || 2}),
          h('text', {x: it.x + 4, y: it.y - 10, fontSize: 15, fontWeight: 600, fill: c.text, style: {fontFamily: '-apple-system,sans-serif'}}, it.text || 'Frame'));
        case 'image': return g(it.src ? h('image', {x: it.x, y: it.y, width: it.w, height: it.h, href: it.src, preserveAspectRatio: 'xMidYMid meet'}) : h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, fill: '#eceae4'}), h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, fill: '#fff', fillOpacity: 0.001, stroke: '#c9c6be'}));
        case 'line': case 'pen': return g(h('polyline', {points: pts, fill: 'none', stroke: 'transparent', strokeWidth: Math.max(14, (it.stroke || 2) + 10), strokeLinecap: 'round'}),
          h('polyline', {points: pts, fill: 'none', stroke: c.line, strokeWidth: it.stroke || 2, strokeLinecap: 'round', strokeLinejoin: 'round'}));
        case 'arrow': {
          const e = wbEnds(it, byId), s = it.stroke || 2;
          const t = String(it.text || '').replace(/\s+/g, ' ').slice(0, 80), mx = (e.x1 + e.x2) / 2, my = (e.y1 + e.y2) / 2, tw = t.length * 7 + 14;
          return g(h('line', {x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, stroke: 'transparent', strokeWidth: 14}),
            h('line', {x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, stroke: c.line, strokeWidth: s, strokeLinecap: 'round'}),
            h('polyline', {points: wbHead(e.x1, e.y1, e.x2, e.y2, s), fill: 'none', stroke: c.line, strokeWidth: s, strokeLinecap: 'round', strokeLinejoin: 'round'}),
            t ? h('rect', {x: mx - tw / 2, y: my - 11, width: tw, height: 22, rx: 5, fill: '#fff'}) : null,
            t ? h('text', {x: mx, y: my + 4.5, textAnchor: 'middle', fontSize: 13, fill: c.text, style: {fontFamily: '-apple-system,sans-serif'}}, t) : null);
        }
        default: return null;
      }
    }

    function WhiteboardEditor({id, onClose, embedded = false}) {
      ensureWbStyle();
      const [state, setState] = useState(null); // {artifact, comments, stamp, sessionId}
      const [error, setError] = useState('');
      const [editing, setEditing] = useState(true);
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [view, setViewState] = useState({x: 0, y: 0, k: 1});
      const [tool, setTool] = useState('select');
      const [sel, setSel] = useState([]);
      const [textEdit, setTextEdit] = useState(null); // {id, value}
      const [draft, setDraft] = useState(null); // a shape being drawn: {kind, ...}
      const [asking, setAsking] = useState(false); // the Ask bar is open
      const [waiting, setWaiting] = useState(null);
      const [sharing, setSharing] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, items}
      const [thread, setThread] = useState(null); // an open comment id
      const [newComment, setNewComment] = useState(null); // {item} | {x, y}
      const [listOpen, setListOpen] = useState(false);
      const [panning, setPanning] = useState(false);
      const boardRef = useRef(null);
      const viewRef = useRef(view);
      const wrapRef = useRef(null);
      const svgRef = useRef(null);
      const pending = useRef(new Map());
      const inflight = useRef(false);
      const timer = useRef(null);
      const stampRef = useRef(null);
      const gesture = useRef(null);
      const pointers = useRef(new Map());
      const spaceDown = useRef(false);
      const fitted = useRef(false);
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);
      const setView = (v) => { viewRef.current = v; setViewState(v); };
      const items = () => boardRef.current?.items ?? [];
      const canEdit = editing && !preview;

      const adopt = (d) => {
        stampRef.current = d.stamp;
        if (d.board) boardRef.current = {items: structuredClone(d.board.items)};
        setState((s) => ({...(s || {}), artifact: d.artifact ?? s?.artifact, comments: d.comments ?? s?.comments ?? [], stamp: d.stamp, sessionId: d.sessionId ?? s?.sessionId ?? null}));
        const ids = new Set(items().map((x) => x.id));
        setSel((list) => list.filter((x) => ids.has(x)));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current.clear(); fitted.current = false;
        get('/whiteboard?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || inflight.current || pending.current.size || gesture.current || !stampRef.current) return;
          try {
            const d = await get('/whiteboard?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (!live || d.same || inflight.current || pending.current.size || gesture.current) return;
            adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);

      // ------------------------------------------------------------ saving, item by item
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.size) return;
        const ops = [...pending.current.values()];
        pending.current.clear();
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/whiteboard/ops', {id, ops});
          stampRef.current = d.stamp;
          if (!pending.current.size && !gesture.current) adopt(d); else setState((s) => ({...s, artifact: d.artifact, stamp: d.stamp}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); }
        inflight.current = false;
        if (pending.current.size) schedule();
      };
      const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 500); };
      const queue = (op) => {
        const key = op.op === 'delete' ? op.id : op.item.id;
        const prev = pending.current.get(key);
        pending.current.delete(key);
        if (op.op === 'set' && prev?.op === 'add') pending.current.set(key, {op: 'add', item: op.item});
        else if (!(op.op === 'delete' && prev?.op === 'add')) pending.current.set(key, op);
        setSaving('Editing\u2026'); schedule();
      };
      useEffect(() => () => { if (pending.current.size) { const ops = [...pending.current.values()]; pending.current.clear(); post('/whiteboard/ops', {id, ops}).catch(() => {}); } }, [id]);
      const setItem = (it) => { const list = items(); const i = list.findIndex((x) => x.id === it.id); if (i < 0) return; list[i] = it; queue({op: 'set', item: it}); rerender(); };
      const topZ = () => items().reduce((m, x) => Math.max(m, x.z || 0), 0);
      const lowZ = () => items().reduce((m, x) => Math.min(m, x.z || 0), 0);
      const addItem = (raw) => {
        const it = {id: wbId(), text: '', color: WB_DEFAULT[raw.kind], z: raw.kind === 'frame' ? lowZ() - 1 : topZ() + 1, ...raw};
        if (['rect', 'ellipse', 'diamond', 'arrow', 'line', 'pen', 'frame'].includes(it.kind) && !it.stroke) it.stroke = it.kind === 'pen' ? 3 : 2;
        if (it.kind === 'text' && !it.size) it.size = 20;
        items().push(it); queue({op: 'add', item: it}); rerender();
        return it;
      };
      const removeItems = (ids) => {
        const gone = new Set(ids);
        for (const a of items()) if (a.kind === 'arrow' && (gone.has(a.from) || gone.has(a.to))) gone.add(a.id);
        boardRef.current.items = items().filter((x) => !gone.has(x.id));
        for (const g of gone) queue({op: 'delete', id: g});
        setSel([]); rerender();
      };

      // ---------------------------------------------------------------------- the view
      const sizeOf = () => { const r = wrapRef.current?.getBoundingClientRect(); return {w: r?.width || 800, h: r?.height || 600}; };
      const fit = (list = items()) => {
        const byId = new Map(items().map((x) => [x.id, x]));
        const b = wbBounds(list, byId);
        const {w, h: hh} = sizeOf();
        if (!b) { setView({x: w / 2, y: hh / 2, k: 1}); return; }
        const k = Math.max(0.1, Math.min(1.5, (w - 120) / Math.max(1, b.w), (hh - 160) / Math.max(1, b.h)));
        setView({x: w / 2 - (b.x + b.w / 2) * k, y: hh / 2 - (b.y + b.h / 2) * k, k});
      };
      React.useLayoutEffect(() => { if (state && boardRef.current && !fitted.current && wrapRef.current) { fitted.current = true; fit(); } });
      const zoomAt = (factor, sx, sy) => {
        const v = viewRef.current;
        const k = Math.max(0.1, Math.min(4, v.k * factor));
        setView({x: sx - (sx - v.x) * (k / v.k), y: sy - (sy - v.y) * (k / v.k), k});
      };
      const zoomBy = (factor) => { const {w, h: hh} = sizeOf(); zoomAt(factor, w / 2, hh / 2); };
      const local = (e) => { const r = wrapRef.current.getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top}; };
      const toBoard = (s) => { const v = viewRef.current; return {x: (s.x - v.x) / v.k, y: (s.y - v.y) / v.k}; };
      const toScreen = (p) => { const v = viewRef.current; return {x: p.x * v.k + v.x, y: p.y * v.k + v.y}; };
      useEffect(() => {
        const el = wrapRef.current; if (!el) return undefined;
        const onWheel = (e) => {
          if (e.target.closest?.('.vxw-card,.vxw-list,.vxw-bar,.vxw-sel,textarea')) return;
          e.preventDefault();
          const s = local(e);
          if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), s.x, s.y);
          else { const v = viewRef.current; setView({...v, x: v.x - e.deltaX, y: v.y - e.deltaY}); }
        };
        el.addEventListener('wheel', onWheel, {passive: false});
        return () => el.removeEventListener('wheel', onWheel);
      });

      // ---------------------------------------------------------------- hit testing
      const hitAt = (p, skip) => {
        const list = wbSorted(items()).reverse();
        return list.find((it) => it.id !== skip && !['arrow', 'pen', 'line'].includes(it.kind) && p.x >= it.x && p.y >= it.y && p.x <= it.x + it.w && p.y <= it.y + it.h) || null;
      };

      // ------------------------------------------------------------------- pointers
      const onPointerDown = (e) => {
        if (e.target.closest('.vxw-pin,.vxw-card,.vxw-edit')) return;
        if (textEdit) commitText();
        const s = local(e);
        pointers.current.set(e.pointerId, s);
        try { wrapRef.current.setPointerCapture(e.pointerId); } catch { /* fine */ }
        if (pointers.current.size === 2) {
          // Two fingers: pinch to zoom, move to pan.
          const [a, b] = [...pointers.current.values()];
          gesture.current = {type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), m: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}, v: viewRef.current};
          setDraft(null);
          return;
        }
        const p = toBoard(s);
        const hitEl = e.target.closest('[data-wb]');
        const hit = hitEl ? items().find((x) => x.id === hitEl.getAttribute('data-wb')) : null;
        const handle = e.target.closest('[data-handle]')?.getAttribute('data-handle');
        if (e.button === 1 || tool === 'hand' || spaceDown.current || (!canEdit && !hit)) { gesture.current = {type: 'pan', s, v: viewRef.current}; setPanning(true); return; }
        if (!canEdit) { setSel(hit ? [hit.id] : []); return; }
        if (handle && sel.length === 1) {
          const it = items().find((x) => x.id === sel[0]);
          if (it) { gesture.current = {type: 'resize', corner: handle, orig: structuredClone(it), p}; return; }
        }
        if (tool === 'select') {
          if (hit) {
            let ids = sel;
            if (e.shiftKey) { ids = sel.includes(hit.id) ? sel.filter((x) => x !== hit.id) : [...sel, hit.id]; setSel(ids); return; }
            if (!sel.includes(hit.id)) { ids = [hit.id]; setSel(ids); }
            // A frame takes along what is in it.
            const moving = new Set(ids);
            for (const fid of ids) { const f = items().find((x) => x.id === fid); if (f?.kind === 'frame') for (const o of items()) if (o.kind !== 'arrow' && o.id !== f.id && wbInside(o, f)) moving.add(o.id); }
            gesture.current = {type: 'move', p, moved: false, orig: new Map([...moving].map((mid) => [mid, structuredClone(items().find((x) => x.id === mid))]).filter(([, v]) => v))};
          } else {
            if (!e.shiftKey) setSel([]);
            gesture.current = {type: 'marquee', p, add: e.shiftKey ? sel : []};
            setDraft({kind: 'marquee', x0: p.x, y0: p.y, x1: p.x, y1: p.y});
          }
          return;
        }
        if (tool === 'comment') { setNewComment(hit && hit.kind !== 'arrow' ? {item: hit.id} : {x: Math.round(p.x), y: Math.round(p.y)}); setThread(null); setTool('select'); return; }
        if (tool === 'image') {
          const url = window.prompt('Image link (https)', 'https://');
          setTool('select');
          if (!url || !/^https:\/\/\S+$/i.test(url.trim())) return;
          const [w, hh] = WB_SIZE.image;
          const it = addItem({kind: 'image', src: url.trim(), x: wbRound(p.x - w / 2), y: wbRound(p.y - hh / 2), w, h: hh});
          setSel([it.id]);
          return;
        }
        if (tool === 'pen') { gesture.current = {type: 'pen', points: [[p.x, p.y]]}; setDraft({kind: 'pen', points: [[p.x, p.y]]}); return; }
        if (tool === 'arrow' || tool === 'line') {
          const from = tool === 'arrow' && hit && hit.kind !== 'arrow' && hit.kind !== 'pen' && hit.kind !== 'line' ? hit.id : null;
          gesture.current = {type: 'connect', kind: tool, from, p};
          setDraft({kind: tool, from, x0: p.x, y0: p.y, x1: p.x, y1: p.y});
          return;
        }
        gesture.current = {type: 'create', kind: tool, p};
        setDraft({kind: 'box', shape: tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y});
      };
      const onPointerMove = (e) => {
        if (!pointers.current.has(e.pointerId)) return;
        const s = local(e);
        pointers.current.set(e.pointerId, s);
        const g = gesture.current; if (!g) return;
        if (g.type === 'pinch') {
          const [a, b] = [...pointers.current.values()]; if (!b) return;
          const d = Math.hypot(a.x - b.x, a.y - b.y), m = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
          const k = Math.max(0.1, Math.min(4, g.v.k * d / Math.max(1, g.d)));
          setView({x: m.x - (g.m.x - g.v.x) * (k / g.v.k), y: m.y - (g.m.y - g.v.y) * (k / g.v.k), k});
          return;
        }
        if (g.type === 'pan') { setView({...g.v, x: g.v.x + s.x - g.s.x, y: g.v.y + s.y - g.s.y}); return; }
        const p = toBoard(s);
        if (g.type === 'move') {
          const dx = p.x - g.p.x, dy = p.y - g.p.y;
          if (!g.moved && Math.hypot(dx, dy) * viewRef.current.k < 3) return;
          g.moved = true;
          const list = items();
          for (const [mid, o] of g.orig) {
            const i = list.findIndex((x) => x.id === mid); if (i < 0) continue;
            if (o.kind === 'arrow') list[i] = {...o, from: typeof o.from === 'object' ? {x: wbRound(o.from.x + dx), y: wbRound(o.from.y + dy)} : o.from, to: typeof o.to === 'object' ? {x: wbRound(o.to.x + dx), y: wbRound(o.to.y + dy)} : o.to};
            else list[i] = {...o, x: wbRound(o.x + dx), y: wbRound(o.y + dy)};
          }
          rerender();
        } else if (g.type === 'resize') {
          const o = g.orig, c = g.corner;
          let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
          if (c.includes('w')) x1 = Math.min(p.x, x2 - 8); else x2 = Math.max(p.x, x1 + 8);
          if (c.includes('n')) y1 = Math.min(p.y, y2 - 8); else y2 = Math.max(p.y, y1 + 8);
          const it = {...o, x: wbRound(x1), y: wbRound(y1), w: wbRound(x2 - x1), h: wbRound(y2 - y1)};
          if (o.points) { const sx = it.w / Math.max(1, o.w), sy = o.h ? it.h / o.h : 1; it.points = o.points.map(([x, y]) => [wbRound(x * sx), wbRound(y * sy)]); }
          const list = items(); const i = list.findIndex((x) => x.id === o.id); if (i >= 0) list[i] = it;
          rerender();
        } else if (g.type === 'pen') {
          const last = g.points[g.points.length - 1];
          if (Math.hypot(p.x - last[0], p.y - last[1]) * viewRef.current.k < 2) return;
          g.points.push([p.x, p.y]); setDraft({kind: 'pen', points: g.points.slice()});
        } else if (g.type === 'connect' || g.type === 'create' || g.type === 'marquee') {
          setDraft((d) => (d ? {...d, x1: p.x, y1: p.y} : d));
        }
      };
      const onPointerUp = (e) => {
        if (!pointers.current.has(e.pointerId)) return;
        const s = local(e);
        pointers.current.delete(e.pointerId);
        const g = gesture.current;
        if (g?.type === 'pinch') { if (!pointers.current.size) gesture.current = null; return; }
        gesture.current = null; setPanning(false);
        if (!g) return;
        const p = toBoard(s);
        if (g.type === 'move' && g.moved) for (const mid of g.orig.keys()) { const it = items().find((x) => x.id === mid); if (it) queue({op: 'set', item: it}); }
        if (g.type === 'resize') { const it = items().find((x) => x.id === g.orig.id); if (it) queue({op: 'set', item: it}); }
        if (g.type === 'marquee') {
          setDraft(null);
          const x0 = Math.min(g.p.x, p.x), y0 = Math.min(g.p.y, p.y), x1 = Math.max(g.p.x, p.x), y1 = Math.max(g.p.y, p.y);
          if ((x1 - x0) * viewRef.current.k < 4 && (y1 - y0) * viewRef.current.k < 4) return;
          const byId = new Map(items().map((x) => [x.id, x]));
          const hits = items().filter((it) => { const b = wbBox(it, byId); return b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0 && !(it.kind === 'frame' && !wbInside(b, {x: x0, y: y0, w: x1 - x0, h: y1 - y0})); }).map((x) => x.id);
          setSel([...new Set([...g.add, ...hits])]);
        }
        if (g.type === 'pen') {
          setDraft(null); setTool('pen');
          const pts = g.points; if (pts.length < 2) return;
          const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
          const x = Math.min(...xs), y = Math.min(...ys);
          addItem({kind: 'pen', x: wbRound(x), y: wbRound(y), w: wbRound(Math.max(1, Math.max(...xs) - x)), h: wbRound(Math.max(1, Math.max(...ys) - y)), points: pts.map(([a, b]) => [wbRound(a - x), wbRound(b - y)])});
        }
        if (g.type === 'connect') {
          setDraft(null);
          const far = Math.hypot(p.x - g.p.x, p.y - g.p.y) * viewRef.current.k > 8;
          if (g.kind === 'arrow') {
            const target = hitAt(p, g.from);
            const to = target ? target.id : {x: wbRound(p.x), y: wbRound(p.y)};
            if (!far && !(target && g.from)) return;
            const it = addItem({kind: 'arrow', from: g.from || {x: wbRound(g.p.x), y: wbRound(g.p.y)}, to});
            setSel([it.id]);
          } else if (far) {
            const x = Math.min(g.p.x, p.x), y = Math.min(g.p.y, p.y);
            const it = addItem({kind: 'line', x: wbRound(x), y: wbRound(y), w: wbRound(Math.max(1, Math.abs(p.x - g.p.x))), h: wbRound(Math.abs(p.y - g.p.y)), points: [[wbRound(g.p.x - x), wbRound(g.p.y - y)], [wbRound(p.x - x), wbRound(p.y - y)]]});
            setSel([it.id]);
          }
          setTool('select');
        }
        if (g.type === 'create') {
          setDraft(null);
          const [dw, dh] = WB_SIZE[g.kind] || [200, 120];
          const big = Math.abs(p.x - g.p.x) * viewRef.current.k > 8 && Math.abs(p.y - g.p.y) * viewRef.current.k > 8;
          const box = big ? {x: Math.min(g.p.x, p.x), y: Math.min(g.p.y, p.y), w: Math.abs(p.x - g.p.x), h: Math.abs(p.y - g.p.y)} : {x: g.p.x - dw / 2, y: g.p.y - dh / 2, w: dw, h: dh};
          const it = addItem({kind: g.kind, x: wbRound(box.x), y: wbRound(box.y), w: wbRound(box.w), h: wbRound(box.h), ...(g.kind === 'frame' ? {text: 'Frame'} : {})});
          setSel([it.id]); setTool('select');
          if (g.kind === 'sticky' || g.kind === 'text') setTextEdit({id: it.id, value: ''});
        }
      };
      const onDoubleClick = (e) => {
        if (!canEdit || e.target.closest('.vxw-pin,.vxw-card,.vxw-edit,.vxw-bar,.vxw-sel,.vxw-zoom')) return;
        const hitEl = e.target.closest('[data-wb]');
        const hit = hitEl ? items().find((x) => x.id === hitEl.getAttribute('data-wb')) : null;
        if (hit && wbHasText(hit)) { setSel([hit.id]); setTextEdit({id: hit.id, value: hit.text || ''}); return; }
        if (!hit && tool === 'select') {
          const p = toBoard(local(e));
          const it = addItem({kind: 'sticky', x: wbRound(p.x - 100), y: wbRound(p.y - 100), w: 200, h: 200});
          setSel([it.id]); setTextEdit({id: it.id, value: ''});
        }
      };
      const commitText = () => {
        const t = textEdit; if (!t) return;
        setTextEdit(null);
        const it = items().find((x) => x.id === t.id);
        if (!it || it.text === t.value) return;
        let next = {...it, text: t.value};
        if (it.kind === 'text') { const lines = t.value.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length * (it.size || 20) * 0.55 / Math.max(40, it.w))), 0); next = {...next, h: Math.max(it.h, Math.round(lines * (it.size || 20) * 1.35 + 10))}; }
        setItem(next);
      };

      // ---------------------------------------------------------------- the keyboard
      useEffect(() => {
        const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable;
        const down = (e) => {
          if (typing(e) || !boardRef.current) return;
          if (e.key === ' ') { spaceDown.current = true; return; }
          if (!canEdit) return;
          const mod = e.metaKey || e.ctrlKey;
          if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) { e.preventDefault(); removeItems(sel); return; }
          if (e.key === 'Escape') { setSel([]); setTool('select'); setDraft(null); return; }
          if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSel(items().map((x) => x.id)); return; }
          if (mod && e.key.toLowerCase() === 'd' && sel.length) { e.preventDefault(); duplicate(); return; }
          if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.2); return; }
          if (mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.2); return; }
          if (mod && e.key === '0') { e.preventDefault(); fit(); return; }
          if (e.key === 'Enter' && sel.length === 1) { const it = items().find((x) => x.id === sel[0]); if (it && wbHasText(it)) { e.preventDefault(); setTextEdit({id: it.id, value: it.text || ''}); } return; }
          if (!mod && !e.altKey && e.key.length === 1) { const t = WB_TOOLS.find((x) => x[2] && x[2] === e.key.toLowerCase()); if (t) setTool(t[0]); }
        };
        const up = (e) => { if (e.key === ' ') spaceDown.current = false; };
        window.addEventListener('keydown', down); window.addEventListener('keyup', up);
        return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
      });

      // --------------------------------------------------------- selection actions
      const selected = () => sel.map((x) => items().find((it) => it.id === x)).filter(Boolean);
      const recolor = (color) => { for (const it of selected()) setItem({...it, color}); };
      const toFront = (front) => { let z = front ? topZ() : lowZ(); for (const it of selected()) { z = front ? z + 1 : z - 1; setItem({...it, z}); } };
      const duplicate = () => {
        const map = new Map();
        const made = [];
        for (const it of selected()) if (it.kind !== 'arrow') { const c = addItem({...structuredClone(it), id: wbId(), x: it.x + 24, y: it.y + 24, z: undefined}); map.set(it.id, c.id); made.push(c.id); }
        for (const it of selected()) if (it.kind === 'arrow') { const end = (v) => (typeof v === 'string' ? map.get(v) || v : {x: v.x + 24, y: v.y + 24}); const c = addItem({...structuredClone(it), id: wbId(), from: end(it.from), to: end(it.to), z: undefined}); made.push(c.id); }
        setSel(made);
      };

      // ------------------------------------------------------------------ comments
      const commentAct = async (input) => {
        try {
          const d = await post('/whiteboard/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments, stamp: d.stamp}));
          stampRef.current = null;
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return d;
        } catch (e) { setError(e.message); return null; }
      };
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, waiting]);
      useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);
      // The Ask bar's send: the agent gets the selected items as context. Errors show in the bar.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/whiteboard/ask', {id, text, items: sel});
        setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId}));
        stampRef.current = null;
      };
      // Where a thread sits: the top right corner of its item, or its point.
      const anchorPoint = (anchor, byId) => {
        const m = /^pt:(-?\d+),(-?\d+)$/.exec(anchor || '');
        if (m) return {x: Number(m[1]), y: Number(m[2])};
        const it = byId.get(anchor);
        if (!it) return null;
        const b = wbBox(it, byId);
        return {x: b.x + b.w, y: b.y};
      };
      const goTo = (pt) => { const {w, h: hh} = sizeOf(); const v = viewRef.current; setView({...v, x: w / 2 - pt.x * v.k, y: hh / 2 - pt.y * v.k}); };

      // ----------------------------------------------------------- versions, restore
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const r = await fetch(API + '/raw?id=' + encodeURIComponent(id) + '&version=' + number, {credentials: 'same-origin', cache: 'no-store'}); const v = JSON.parse(await r.text()); setPreview({number, items: Array.isArray(v?.items) ? v.items : []}); setHistory(false); setSel([]); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/whiteboard/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; adopt(await get('/whiteboard?id=' + encodeURIComponent(id))); } catch (e) { setError(e.message); }
      };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Whiteboard', type: 'whiteboard', label: 'Whiteboard'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.artifact || !boardRef.current) return h(ArtifactShell, {onClose, embedded, title: 'Whiteboard', type: 'whiteboard', label: 'Whiteboard'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const shown = preview ? preview.items : items();
      const byId = new Map(shown.map((x) => [x.id, x]));
      const k = view.k;

      // Selection marks, handles and what is being drawn, on the board.
      const marks = [];
      if (!preview) for (const sid of sel) {
        const it = byId.get(sid); if (!it) continue;
        if (it.kind === 'arrow') { const e = wbEnds(it, byId); marks.push(h('line', {key: 'm' + sid, x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, stroke: '#2a62d1', strokeOpacity: 0.35, strokeWidth: (it.stroke || 2) + 6 / k, pointerEvents: 'none'})); continue; }
        marks.push(h('rect', {key: 'm' + sid, x: it.x - 4 / k, y: it.y - 4 / k, width: it.w + 8 / k, height: it.h + 8 / k, fill: 'none', stroke: '#2a62d1', strokeWidth: 1.5 / k, strokeDasharray: sel.length > 1 ? 4 / k + ' ' + 3 / k : undefined, pointerEvents: 'none', transform: it.rot ? 'rotate(' + it.rot + ' ' + (it.x + it.w / 2) + ' ' + (it.y + it.h / 2) + ')' : undefined}));
        if (sel.length === 1 && canEdit && !it.rot) for (const c of ['nw', 'ne', 'sw', 'se']) {
          const hx = c.includes('w') ? it.x - 4 / k : it.x + it.w + 4 / k, hy = c.includes('n') ? it.y - 4 / k : it.y + it.h + 4 / k;
          marks.push(h('rect', {key: c, 'data-handle': c, x: hx - 5 / k, y: hy - 5 / k, width: 10 / k, height: 10 / k, fill: '#fff', stroke: '#2a62d1', strokeWidth: 1.5 / k, style: {cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize'}}));
        }
      }
      let ghost = null;
      if (draft?.kind === 'marquee') ghost = h('rect', {x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), width: Math.abs(draft.x1 - draft.x0), height: Math.abs(draft.y1 - draft.y0), fill: '#2a62d1', fillOpacity: 0.06, stroke: '#2a62d1', strokeWidth: 1 / k, pointerEvents: 'none'});
      else if (draft?.kind === 'box') ghost = h('rect', {x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), width: Math.abs(draft.x1 - draft.x0), height: Math.abs(draft.y1 - draft.y0), rx: draft.shape === 'ellipse' ? Math.abs(draft.x1 - draft.x0) / 2 : 4, fill: 'none', stroke: '#2a62d1', strokeWidth: 1.5 / k, strokeDasharray: 4 / k + ' ' + 3 / k, pointerEvents: 'none'});
      else if (draft?.kind === 'pen') ghost = h('polyline', {points: draft.points.map((q) => q.join(',')).join(' '), fill: 'none', stroke: '#1f1f1f', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round', pointerEvents: 'none'});
      else if (draft?.kind === 'arrow' || draft?.kind === 'line') {
        const tgt = draft.kind === 'arrow' ? hitAt({x: draft.x1, y: draft.y1}, draft.from) : null;
        const fake = {kind: 'arrow', from: draft.from || {x: draft.x0, y: draft.y0}, to: tgt ? tgt.id : {x: draft.x1, y: draft.y1}};
        const e = wbEnds(fake, byId);
        ghost = h('g', {pointerEvents: 'none'}, tgt ? h('rect', {x: tgt.x - 3 / k, y: tgt.y - 3 / k, width: tgt.w + 6 / k, height: tgt.h + 6 / k, fill: 'none', stroke: '#2a62d1', strokeWidth: 2 / k, rx: 6 / k}) : null,
          h('line', {x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, stroke: '#2a62d1', strokeWidth: 2}), draft.kind === 'arrow' ? h('polyline', {points: wbHead(e.x1, e.y1, e.x2, e.y2, 2), fill: 'none', stroke: '#2a62d1', strokeWidth: 2}) : null);
      }

      // The text being written, over its item.
      let textBox = null;
      const editingItem = textEdit ? byId.get(textEdit.id) : null;
      if (editingItem) {
        const it = editingItem;
        let box = {x: it.x, y: it.y, w: it.w, h: it.h};
        if (it.kind === 'arrow') { const e = wbEnds(it, byId); box = {x: (e.x1 + e.x2) / 2 - 90, y: (e.y1 + e.y2) / 2 - 18, w: 180, h: 36}; }
        if (it.kind === 'frame') box = {x: it.x, y: it.y - 34, w: Math.min(it.w, 360), h: 30};
        const sp = toScreen(box);
        const fs = (it.kind === 'text' ? it.size || 20 : it.kind === 'sticky' ? 16 : it.kind === 'frame' ? 15 : 14) * k;
        textBox = h('textarea', {className: 'vxw-edit', autoFocus: true, value: textEdit.value, 'aria-label': 'Text', 'data-testid': 'whiteboard-text',
          style: {left: sp.x, top: sp.y, width: Math.max(60, box.w * k), height: Math.max(28, box.h * k), fontSize: fs, textAlign: it.kind === 'text' || it.kind === 'frame' ? 'left' : 'center', background: it.kind === 'sticky' ? wbColor(it).fill : undefined},
          onChange: (e) => setTextEdit({...textEdit, value: e.target.value}), onBlur: commitText,
          onKeyDown: (e) => { e.stopPropagation(); if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey || it.kind === 'frame' || it.kind === 'arrow'))) { e.preventDefault(); commitText(); } }});
      }

      // Comment pins, and the open thread or the new comment.
      const comments = state.comments || [];
      const pins = [];
      let card = null;
      if (!preview) for (const c of comments) {
        if (c.resolved && thread !== c.id) continue;
        const pt = anchorPoint(c.blockId, byId); if (!pt) continue;
        const sp = toScreen(pt);
        const last = c.messages[c.messages.length - 1];
        pins.push(h('button', {key: c.id, type: 'button', className: 'vxw-pin' + (last?.author === 'agent' ? ' agent' : '') + (c.resolved ? ' done' : ''), style: {left: sp.x, top: sp.y}, title: last?.text || '', 'aria-label': 'Comment thread', 'data-testid': 'whiteboard-pin',
          onClick: () => { setThread(thread === c.id ? null : c.id); setNewComment(null); }}, String(c.messages.length)));
        if (thread === c.id) {
          card = h('div', {key: 'card', className: 'vxw-card', style: {left: Math.max(8, sp.x + 8), top: Math.max(8, sp.y - 8)}, 'data-testid': 'whiteboard-thread', onPointerDown: (e) => e.stopPropagation()},
            c.quote ? h('div', {className: 'q', title: c.quote}, 're: ' + c.quote) : null,
            c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
              h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
              h('p', null, m.text))),
            waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
            c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
              : h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: async () => { await commentAct({action: 'resolve', comment: c.id}); setThread(null); }, onCancel: () => setThread(null),
                onDelete: async () => { if (window.confirm('Delete this comment thread?')) { await commentAct({action: 'delete', comment: c.id}); setThread(null); } }}));
        }
      }
      if (newComment && !preview) {
        const pt = newComment.item ? anchorPoint(newComment.item, byId) : newComment;
        const sp = pt ? toScreen(pt) : {x: 40, y: 40};
        card = h('div', {key: 'new', className: 'vxw-card', style: {left: Math.max(8, sp.x + 8), top: Math.max(8, sp.y - 8)}, 'data-testid': 'whiteboard-comment-draft', onPointerDown: (e) => e.stopPropagation()},
          newComment.item ? h('div', {className: 'q'}, 'On ' + (byId.get(newComment.item)?.text?.slice(0, 60) || 'this ' + (byId.get(newComment.item)?.kind || 'item'))) : h('div', {className: 'q'}, 'On this spot'),
          h(ReplyBox, {first: true, onCancel: () => setNewComment(null), onSend: async (text) => { const d = await commentAct({action: 'add', ...newComment, text}); if (d) { setNewComment(null); setThread(d.comments.at(-1)?.id ?? null); } }}));
      }

      const icon = (name) => h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: WB_ICON[name]}));
      const bar = canEdit ? h('div', {className: 'vxw-bar', role: 'toolbar', 'aria-label': 'Tools', 'data-testid': 'whiteboard-tools', onPointerDown: (e) => e.stopPropagation()},
        ...WB_TOOLS.map(([t, label]) => h('button', {key: t, type: 'button', title: label, 'aria-label': label, 'aria-pressed': tool === t, 'data-testid': 'whiteboard-tool-' + t, onClick: () => setTool(t)}, icon(t))),
        h('span', {key: 'sep', className: 'vxd-sep'}),
        h(AskButton, {key: 'ask', onClick: () => setAsking((v) => !v)}),
      ) : null;
      const askBar = canEdit && asking ? h('div', {onPointerDown: (e) => e.stopPropagation(), onDoubleClick: (e) => e.stopPropagation()},
        h(AskBar, {id, onAsk: askAgent, onClose: () => setAsking(false), placeholder: sel.length ? 'Describe a change to the ' + sel.length + ' selected item' + (sel.length === 1 ? '' : 's') : 'Describe a change'})) : null;
      const working = canEdit && !asking ? h('div', {className: 'vxw-working'}, h(WorkingPill, {id})) : null;
      const one = sel.length === 1 ? byId.get(sel[0]) : null;
      const selBar = canEdit && sel.length && !asking ? h('div', {className: 'vxw-sel', role: 'toolbar', 'aria-label': 'Selection', 'data-testid': 'whiteboard-selection', onPointerDown: (e) => e.stopPropagation()},
        Object.keys(WB_COLORS).map((c) => h('button', {key: c, type: 'button', className: 'sw', title: c, 'aria-label': 'Colour ' + c, 'aria-pressed': selected().every((it) => it.color === c), style: {background: ['black', 'white'].includes(c) ? WB_COLORS[c].line : WB_COLORS[c].fill, borderColor: WB_COLORS[c].line}, onClick: () => recolor(c)})),
        h('span', {className: 'vxd-sep'}),
        one && wbHasText(one) ? h('button', {type: 'button', title: 'Edit text', onClick: () => setTextEdit({id: one.id, value: one.text || ''})}, 'Text') : null,
        h('button', {type: 'button', title: 'Bring to front', onClick: () => toFront(true)}, 'Front'),
        h('button', {type: 'button', title: 'Send to back', onClick: () => toFront(false)}, 'Back'),
        h('button', {type: 'button', title: 'Duplicate (Cmd+D)', onClick: duplicate}, 'Duplicate'),
        one && one.kind !== 'arrow' ? h('button', {type: 'button', title: 'Comment', 'aria-label': 'Comment', onClick: () => { setNewComment({item: one.id}); setThread(null); }}, icon('comment')) : null,
        h('button', {type: 'button', title: 'Ask the agent about this', onClick: () => setAsking(true)}, '\u2726'),
        h('button', {type: 'button', title: 'Delete', 'aria-label': 'Delete', style: {color: '#c0392b'}, onClick: () => removeItems(sel)}, 'Delete')) : null;
      const zoom = h('div', {className: 'vxw-zoom', onPointerDown: (e) => e.stopPropagation()},
        h('button', {type: 'button', 'aria-label': 'Zoom out', title: 'Zoom out', onClick: () => zoomBy(1 / 1.25)}, '\u2212'),
        h('span', null, Math.round(k * 100) + '%'),
        h('button', {type: 'button', 'aria-label': 'Zoom in', title: 'Zoom in', onClick: () => zoomBy(1.25)}, '+'),
        h('button', {type: 'button', title: 'Fit the board', 'data-testid': 'whiteboard-fit', onClick: () => fit(shown)}, 'Fit'));
      const open = comments.filter((c) => !c.resolved);
      const list = listOpen ? h('div', {className: 'vxw-list', role: 'dialog', 'aria-label': 'Comments', onPointerDown: (e) => e.stopPropagation()},
        comments.length ? comments.map((c) => h('button', {key: c.id, type: 'button', className: 'th', onClick: () => { const pt = anchorPoint(c.blockId, byId); if (pt) goTo(pt); setThread(c.id); setListOpen(false); }},
          h('b', null, (c.messages[0]?.name || 'You') + (c.resolved ? ' \u00b7 resolved' : '')), h('span', null, c.messages[c.messages.length - 1]?.text || ''))) : h('div', {className: 'vxa-note'}, 'No comments yet. Pick the comment tool and click an item or a spot.')) : null;

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      const cursor = panning ? ' panning' : tool === 'hand' ? ' pan' : ['select', 'comment'].includes(tool) ? '' : ' draw';
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'whiteboard', label: 'Whiteboard', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : null, a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, waiting && !waiting.commentId ? 'Vertex is drawing\u2026' : saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this whiteboard', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'title', type: 'button', className: 'vxa-btn vxa-wide', title: 'Rename', onClick: async () => { const t = window.prompt('Rename whiteboard', a.title); if (t && t.trim() && t !== a.title) { try { const d = await post('/whiteboard/ops', {id, title: t.trim(), ops: []}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); } } }}, 'Rename'),
          h('button', {key: 'com', type: 'button', className: 'vxa-btn', 'aria-expanded': listOpen, title: 'Comments', 'data-testid': 'whiteboard-comments', onClick: () => setListOpen((v) => !v)}, '\ud83d\udcac ' + open.length),
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'whiteboard-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
          h('select', {key: 'mode', className: 'vxa-select', value: editing ? 'edit' : 'view', 'aria-label': 'Mode', onChange: (e) => { setEditing(e.target.value === 'edit'); setSel([]); }}, h('option', {value: 'edit'}, '\u270e Editing'), h('option', {value: 'view'}, 'Viewing')),
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        preview ? h('div', {className: 'vxa-ask', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}},
          h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
          h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
        error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
        h('div', {className: 'vxw-wrap' + cursor, ref: wrapRef, 'data-testid': 'whiteboard-canvas', style: {backgroundImage: 'radial-gradient(#d6d3ca ' + Math.max(0.6, k) + 'px, transparent ' + Math.max(0.6, k) + 'px)', backgroundSize: 24 * k + 'px ' + 24 * k + 'px', backgroundPosition: view.x + 'px ' + view.y + 'px'},
          onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onDoubleClick},
          h('svg', {ref: svgRef, className: 'vxw-svg', xmlns: 'http://www.w3.org/2000/svg'},
            h('g', {transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + k + ')'},
              wbSorted(shown).map((it) => wbItem(it, byId)), marks, ghost)),
          !shown.length && !draft && !preview ? h(TipStage, {type: 'whiteboard'}) : null,
          pins, card, textBox, selBar, working, askBar, bar, zoom, list));
    }

    // The card's picture: the board drawn small from its preview (kinds/whiteboard.js boardPreview).
    function WhiteboardThumb({item}) {
      const p = item?.preview;
      if (!p || (!p.s?.length && !p.p?.length && !p.a?.length)) return h('div', {className: 'vxa-thumb page', style: {background: '#f7f6f2'}}, item?.title || 'Whiteboard');
      const pad = 40;
      const fill = (c) => (WB_COLORS[c] || WB_COLORS.gray).fill, line = (c) => (WB_COLORS[c] || WB_COLORS.gray).line;
      return h('svg', {className: 'vxw-thumb', viewBox: (-pad) + ' ' + (-pad) + ' ' + (p.w + pad * 2) + ' ' + (p.h + pad * 2), preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true'},
        (p.s || []).map(([kd, x, y, w, hh, c, t], i) => {
          const shape = kd === 'e' ? h('ellipse', {cx: x + w / 2, cy: y + hh / 2, rx: w / 2, ry: hh / 2, fill: fill(c), stroke: line(c), strokeWidth: 3})
            : kd === 'd' ? h('polygon', {points: (x + w / 2) + ',' + y + ' ' + (x + w) + ',' + (y + hh / 2) + ' ' + (x + w / 2) + ',' + (y + hh) + ' ' + x + ',' + (y + hh / 2), fill: fill(c), stroke: line(c), strokeWidth: 3})
            : kd === 't' ? null
            : h('rect', {x, y, width: w, height: hh, rx: kd === 'f' ? 10 : 4, fill: kd === 'f' ? '#fff' : kd === 'i' ? '#e3e1da' : fill(c), stroke: kd === 's' ? 'none' : line(c), strokeWidth: kd === 'f' ? 2 : 3, strokeOpacity: kd === 'f' ? 0.5 : 1});
          const fs = Math.max(10, Math.min(40, w / 8));
          const label = t && kd !== 'i' ? h('text', {x: kd === 't' || kd === 'f' ? x + 4 : x + w / 2, y: kd === 'f' ? y - 8 : y + hh / 2 + fs / 3, fontSize: fs, textAnchor: kd === 't' || kd === 'f' ? 'start' : 'middle', fill: '#333', style: {fontFamily: '-apple-system,sans-serif'}}, t.length > 18 ? t.slice(0, 17) + '\u2026' : t) : null;
          return h('g', {key: 's' + i}, shape, label);
        }),
        (p.p || []).map(([c, ...xy], i) => h('polyline', {key: 'p' + i, points: xy.reduce((acc, v, j) => acc + (j % 2 ? ',' : ' ') + v, '').trim(), fill: 'none', stroke: line(c), strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round'})),
        (p.a || []).map(([x1, y1, x2, y2], i) => h('g', {key: 'a' + i}, h('line', {x1, y1, x2, y2, stroke: '#555', strokeWidth: 3}), h('polyline', {points: wbHead(x1, y1, x2, y2, 3), fill: 'none', stroke: '#555', strokeWidth: 3}))));
    }

    KINDS.whiteboard = {label: 'Whiteboard', order: 6, beta: true, Editor: ({id, onClose, embedded}) => h(WhiteboardEditor, {id, onClose, embedded}), Thumb: WhiteboardThumb};
    KIND_TOOLS.push(['whiteboard', 'whiteboard']);
    // </kinds>
    const kindLabel = (type) => KINDS[type]?.label || TYPES[type] || 'File';
    const MAKE = [['doc', 'Docs'], ['slides', 'Slides'], ['sheet', 'Sheets'], ['design', 'Design'], ['data', 'Data'], ['whiteboard', 'Whiteboard']];
    /** A new artifact of a kind, made empty and opened in its editor. */
    async function makeNew(type, projectId = '') {
      const d = await post('/' + type + '/create', {title: '', projectId});
      openArtifact({id: d.artifact.id});
      return d.artifact;
    }
    window.__vxNewArtifact = makeNew;

    // A card's picture, as the Claude app draws it: a sheet of paper with the doc's first lines,
    // a page drawn small, or the kind's own thumbnail.
    function Thumb({a}) {
      const Own = KINDS[a.type]?.Thumb;
      if (Own) return h('div', {className: 'vxa-pthumb'}, h(Own, {item: a}));
      if (a.type === 'html') return h(PageThumb, {a});
      const lines = a.preview?.length ? a.preview : (a.type === 'markdown' ? plain(a.excerpt) : a.excerpt || '').split('\n').filter(Boolean).slice(0, 8).map((t) => ({k: 'p', t}));
      if (a.type === 'code' || a.type === 'text') return h('div', {className: 'vxa-pthumb'}, h('div', {className: 'vxa-thumb code'}, a.excerpt || a.title));
      return h('div', {className: 'vxa-pthumb'}, h('div', {className: 'vxa-paper'},
        h('div', {className: 'vxa-paper-t'}, a.title), h('div', {className: 'vxa-paper-d'}, new Date(a.createdAt).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'})),
        lines.slice(0, 7).map((l, i) => h('div', {key: i, className: 'vxa-paper-' + (l.k === 'h' ? 'h' : 'p')}, (l.k === 'li' ? '\u2022 ' : '') + l.t))));
    }
    // A page, drawn at a quarter of its size once its card is on screen.
    function PageThumb({a}) {
      const ref = useRef(null);
      const [html, setHtml] = useState(null);
      useEffect(() => {
        const el = ref.current; if (!el) return undefined;
        let live = true;
        const io = new IntersectionObserver((entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          io.disconnect();
          get('/render?id=' + encodeURIComponent(a.id)).then((d) => { if (live && d.kind === 'html') setHtml(d.html); }, () => {});
        });
        io.observe(el);
        return () => { live = false; io.disconnect(); };
      }, [a.id, a.version]);
      return h('div', {ref, className: 'vxa-pthumb vxa-pframe'}, html ? h('iframe', {title: a.title, srcDoc: html, sandbox: '', tabIndex: -1, 'aria-hidden': 'true', loading: 'lazy'}) : h('div', {className: 'vxa-thumb page'}, a.excerpt || a.title));
    }

    // The Artifacts page, as the Claude app's: All / Yours / Shared, search, filter, list or
    // grid, +; "Make something new" tiles; cards with a picture, the title, the kind and when.
    function ArtifactsPage() {
      ensureStyle(); ensureDocStyle();
      const [list, setList] = useState(null);
      const [error, setError] = useState('');
      const [query, setQuery] = useState('');
      const [searching, setSearching] = useState(false);
      const [tab, setTab] = useState('all');
      const [project, setProject] = useState('all');
      const [filtering, setFiltering] = useState(false);
      const [rows, setRows] = useState(() => { try { return localStorage.getItem('vxa-view') === 'list'; } catch { return false; } });
      const [adding, setAdding] = useState(false);
      const [busy, setBusy] = useState('');
      const load = () => get('/list').then((d) => setList(d.artifacts), (e) => setError(e.message));
      useEffect(() => { load(); const again = () => load(); window.addEventListener('focus', again); const t = setInterval(() => { if (!document.hidden) load(); }, 15000); return () => { window.removeEventListener('focus', again); clearInterval(t); }; }, []);
      useEffect(() => subscribe(() => { if (!target) load(); }), []);
      const projects = useMemo(() => {
        const seen = new Map();
        for (const a of list ?? []) seen.set(a.projectId, a.projectName || 'No project');
        return [...seen.entries()];
      }, [list]);
      const q = query.trim().toLowerCase();
      const yours = (a) => a.versions?.some((v) => v.author === 'person');
      const shown = (list ?? []).filter((a) => (tab === 'all' || (tab === 'yours' ? yours(a) : a.shared)) && (project === 'all' || a.projectId === project)
        && (!q || (a.title + ' ' + a.description + ' ' + a.projectName + ' ' + kindLabel(a.type)).toLowerCase().includes(q)));
      const make = async (type) => {
        if (busy) return;
        setBusy(type); setError(''); setAdding(false);
        try { await makeNew(type, project !== 'all' ? project : ''); await load(); } catch (e) { setError(kindLabel(type) + ': ' + e.message); }
        setBusy('');
      };
      const remove = async (a) => {
        if (!window.confirm('Delete "' + a.title + '" and its ' + a.versions.length + ' version' + (a.versions.length === 1 ? '' : 's') + '?')) return;
        try { await act({action: 'remove', id: a.id}); await load(); } catch (e) { setError(e.message); }
      };
      const rename = async (a) => {
        const title = window.prompt('Rename artifact', a.title);
        if (!title || title === a.title) return;
        try { await act({action: 'rename', id: a.id, title}); await load(); } catch (e) { setError(e.message); }
      };
      const setView = (v) => { setRows(v); try { localStorage.setItem('vxa-view', v ? 'list' : 'grid'); } catch { /* none */ } };
      const iconBtn = (label, onClick, path, pressed) => h('button', {type: 'button', className: 'vxa-ibtn', 'aria-label': label, title: label, 'aria-pressed': pressed, onClick}, h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round'}, h('path', {d: path})));
      const meta = (a) => [kindLabel(a.type), a.projectName || null, ago(a.updatedAt)].filter(Boolean).join(' \u00b7 ');
      const more = (a) => h('div', {className: 'vxa-more', onClick: (e) => e.stopPropagation()},
        h('button', {type: 'button', className: 'vxa-btn', onClick: () => rename(a)}, 'Rename'), ' ',
        h('button', {type: 'button', className: 'vxa-btn', onClick: () => remove(a)}, 'Delete'));
      return h('div', {className: 'vxa-page', 'data-testid': 'artifacts-page'}, h('div', {className: 'vxa-wrap'},
        h('h1', null, 'Artifacts'),
        h('div', {className: 'vxa-tabs'},
          h('div', {role: 'tablist', 'aria-label': 'Whose'}, [['all', 'All'], ['yours', 'Yours'], ['shared', 'Shared']].map(([k, label]) => h('button', {key: k, type: 'button', role: 'tab', 'aria-selected': tab === k, title: k === 'yours' ? 'Artifacts you made or edited yourself' : k === 'shared' ? 'Artifacts you share by link' : '', onClick: () => setTab(k)}, label))),
          h('div', {className: 'vxa-tools'},
            h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'open-design-systems', onClick: () => window.__vxOpenDesignSystems?.()}, 'Design systems'),
            searching ? h('input', {className: 'vxa-search', autoFocus: true, type: 'search', placeholder: 'Search artifacts', value: query, onChange: (e) => setQuery(e.target.value), onBlur: () => { if (!query) setSearching(false); }, 'aria-label': 'Search artifacts'})
              : iconBtn('Search', () => setSearching(true), 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4'),
            h('span', {style: {position: 'relative'}}, iconBtn('Filter by project', () => setFiltering((v) => !v), 'M4 6h16M7 12h10M10 18h4', project !== 'all'),
              filtering ? h('div', {className: 'vxd-pop', style: {right: 0, top: 36}, role: 'menu'},
                h('button', {type: 'button', role: 'menuitemradio', 'aria-checked': project === 'all', onClick: () => { setProject('all'); setFiltering(false); }}, (project === 'all' ? '\u2713 ' : '') + 'All projects'),
                projects.map(([pid, name]) => h('button', {key: pid || 'none', type: 'button', role: 'menuitemradio', 'aria-checked': project === pid, onClick: () => { setProject(pid); setFiltering(false); }}, (project === pid ? '\u2713 ' : '') + name))) : null),
            iconBtn(rows ? 'Show as grid' : 'Show as list', () => setView(!rows), rows ? 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' : 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01'),
            h('span', {style: {position: 'relative'}}, iconBtn('New artifact', () => setAdding((v) => !v), 'M12 5v14M5 12h14'),
              adding ? h('div', {className: 'vxd-pop', style: {right: 0, top: 36}, role: 'menu'}, MAKE.map(([type, label]) => h('button', {key: type, type: 'button', role: 'menuitem', onClick: () => make(type)}, h('span', {style: {color: TILE[type].fg, display: 'inline-flex'}}, h(KindIcon, {type, size: 16})), (KINDS[type]?.label || label)))) : null))),
        h('div', {className: 'vxa-make-l'}, 'Make something new'),
        h('div', {className: 'vxa-make', 'data-testid': 'artifact-make'},
          MAKE.map(([type, label]) => h('button', {key: type, type: 'button', className: 'vxa-tilebtn', disabled: Boolean(busy), 'aria-busy': busy === type, 'data-testid': 'make-' + type, onClick: () => make(type)},
            h('span', {className: 'vxa-tilebox', style: {background: TILE[type].bg, color: TILE[type].fg}}, (KINDS[type]?.beta ?? (type === 'sheet' || type === 'whiteboard')) ? h('em', null, 'Beta') : null, h(KindIcon, {type, size: 30})),
            h('span', null, busy === type ? 'Creating\u2026' : (KINDS[type]?.label || label))))),
        error ? h('p', {role: 'alert', className: 'vxa-sub'}, error) : null,
        !list ? h('p', {className: 'vxa-sub'}, 'Loading\u2026')
          : !shown.length ? h('p', {className: 'vxa-sub'}, list.length ? 'No artifact matches.' : 'Nothing yet. Make a doc above, or ask a chat for a page, a deck or a sheet.')
          : rows ? h('div', {className: 'vxa-rows'}, shown.map((a) => h('div', {key: a.id, className: 'vxa-rowi', role: 'button', tabIndex: 0, 'data-testid': 'artifact-item', onClick: () => openArtifact({id: a.id}), onKeyDown: (e) => { if (e.key === 'Enter') openArtifact({id: a.id}); }},
              h('span', {className: 'vxa-rowicon', style: TILE[a.type] ? {background: TILE[a.type].bg, color: TILE[a.type].fg} : null}, h(KindIcon, {type: a.type, size: 16})),
              h('b', null, a.title), h('span', null, meta(a)), more(a))))
          : h('div', {className: 'vxa-grid'}, shown.map((a) => h('div', {key: a.id, className: 'vxa-item', role: 'button', tabIndex: 0, 'data-testid': 'artifact-item',
            onClick: () => openArtifact({id: a.id}), onKeyDown: (e) => { if (e.key === 'Enter') openArtifact({id: a.id}); }},
            h(Thumb, {a}),
            h('div', {className: 'vxa-meta'}, h('b', null, a.title), h('span', null, meta(a))),
            more(a))))));
    }
    function PageIcon() { return h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round'}, h('rect', {x: 4, y: 4, width: 11, height: 11, rx: 2}), h('path', {d: 'M9 19h9a2 2 0 0 0 2-2V8'})); }

    function apply(ctx) {
      window.__vxOpenArtifact = openArtifact;
      window.__vxArtifactPane = mountPane;
      openChat = (sessionId) => { try { (window.__vxArtifactChats ??= new Set()).add(sessionId); ctx.uiWorkspace?.openSession?.(sessionId); } catch (e) { console.error('[artifacts] open chat', e?.message ?? String(e)); } };
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({name: 'tool.call.toolview', key: 'artifact'}, ToolCard));
      // The editable kinds' tools (doc, sheet, slides...) leave the same card, naming their kind.
      for (const [tool, kind] of [['doc', 'doc'], ...KIND_TOOLS]) ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({name: 'tool.call.toolview', key: tool}, (props) => h(ToolCard, {...props, kind, toolName: tool})));
      ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({name: 'conversation.hero.options', id: 'artifact-start', order: 1, inject: (sessionId) => ({sessionId})}, ArtifactStart));
      ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({name: 'conversation.chat.turnTail', id: '@local/artifacts', inject: (sessionId) => ({sessionId})}, TurnArtifacts));
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({name: 'sidebar.panellist', id: 'artifacts', order: 10, label: () => 'Artifacts'}, PageIcon));
      ctx.slots.inject('main', () => ctx.slots.register({name: 'main', key: 'artifacts', inject: () => ({})}, ArtifactsPage));
      registerDesignSystems(ctx);
      // A link to an artifact (?artifact=<id>) opens it.
      try {
        const id = new URLSearchParams(location.search).get('artifact');
        if (id) setTimeout(() => openArtifact({id}), 300);
      } catch { /* no URL */ }
    }
    return {inject: ['slots', 'layout', 'uiWorkspace'], apply};
  },
});
