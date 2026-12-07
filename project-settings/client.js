// Project settings, web half: the Claude app's Project settings dialog for a harness project.
// A gear in the project chat's header (and window event `vx-project-settings` {projectId, tab})
// opens it: General, Memory, Environment, Usage and Advanced, a nav at the left, the page at the
// right; on a phone the nav is a row of tabs above the page.
// Reads: /api/project-settings/* (index.js), /api/project-memory/act (name, icon, description,
// instructions, repository, environment, archive, delete, memories), /api/project-threads/*
// (project chat, threads), /api/environments/state, /api/runtime-tools/devices,
// /api/automations/* (recurring tasks), /__harness/api/usage/sessions (tokens per chat).
// Text stays ASCII: other characters as \u escapes.
window.__ModuleLoader__.load({
  id: '@local/project-settings',
  factory: (require) => {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const {useState, useEffect, useCallback, useRef, useMemo} = React;
    const BASE = '/api/project-settings';
    const EVENT = 'vx-project-settings';
    const MAX_DESCRIPTION = 8000;
    const MAX_INSTRUCTIONS = 16000;
    const THREADS_SHOWN = 8;

    async function call(path, input, method) {
      const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store', ...(input !== undefined ? {method: method || 'POST', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)} : {})});
      const text = await response.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = null; }
      if (!response.ok) throw new Error(body?.error || 'Request failed (' + response.status + ').');
      return body;
    }
    const act = (input) => call(BASE + '/act', input);
    const memoryAct = (input) => call('/api/project-memory/act', input);

    // ------------------------------------------------------------------ look

    const CSS = '.vps-dim{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:24px}'
      + '.vps{--b:var(--dsw-alias-border-l2,rgba(255,255,255,.1));--fg:var(--dsw-alias-label-primary,#ececec);--mut:var(--dsw-alias-label-secondary,#9b9a97);--bg:var(--dsw-alias-bg-base,#262624);--bg2:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.05));--bg3:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.09));color:var(--fg);background:var(--bg);border:1px solid var(--b);border-radius:16px;box-shadow:0 24px 80px rgba(0,0,0,.5);width:min(1040px,100%);height:min(1200px,calc(100vh - 48px));display:grid;grid-template-rows:auto 1fr;overflow:hidden;font-size:14px}'
      + '.vps *{box-sizing:border-box}.vps-top{display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid var(--b)}.vps-top h1{flex:1;margin:0;font-size:15px;font-weight:500}'
      + '.vps-body{display:grid;grid-template-columns:210px minmax(0,1fr);min-height:0}.vps-nav{border-right:1px solid var(--b);padding:16px 14px;display:flex;flex-direction:column;gap:2px}.vps-nav button{display:flex;align-items:center;gap:12px;border:0;background:none;color:var(--fg);font:inherit;padding:8px 12px;border-radius:8px;cursor:pointer;text-align:left}.vps-nav button:hover{background:var(--bg2)}.vps-nav button[aria-current=page]{background:var(--bg3)}.vps-nav .vps-gap{height:14px}'
      + '.vps-page{overflow:auto;padding:18px 18px 28px;min-width:0;display:flex;flex-direction:column}.vps-page h2{font-size:15px;font-weight:500;margin:0 0 18px}.vps-page h3{font-size:14px;font-weight:500;margin:0}'
      + '.vps-row{display:flex;align-items:center;gap:12px;min-height:44px}.vps-row>.vps-label{flex:1;min-width:0}.vps-sub{color:var(--mut);font-size:13.5px;margin-top:3px}.vps-sec{margin-top:26px}.vps-hr{border:0;border-top:1px solid var(--b);margin:18px 0}'
      + '.vps button.vps-btn{display:inline-flex;align-items:center;gap:7px;font:inherit;color:var(--fg);background:var(--bg3);border:1px solid var(--b);border-radius:8px;padding:5px 10px;cursor:pointer;white-space:nowrap}.vps button.vps-btn:hover{filter:brightness(1.15)}.vps button.vps-danger{color:#f08a7e;background:rgba(220,80,60,.14);border-color:rgba(220,80,60,.25)}.vps button:disabled{opacity:.5;cursor:default}.vps button.vps-icon{border:0;background:none;color:var(--fg);padding:6px;border-radius:7px;cursor:pointer;display:inline-grid;place-items:center}.vps button.vps-icon:hover{background:var(--bg2)}.vps button.vps-plain{border:0;background:none;color:var(--fg);font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 6px;border-radius:7px}.vps button.vps-plain:hover{background:var(--bg2)}'
      + '.vps-link{border:0;background:none;color:var(--fg);font:inherit;text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--mut);cursor:pointer;padding:0}.vps-link.mut{color:var(--mut)}'
      + '.vps textarea,.vps input[type=text],.vps select{font:inherit;color:var(--fg);background:var(--bg2);border:1px solid var(--b);border-radius:9px;padding:10px 13px;width:100%;outline:none}.vps textarea{resize:vertical;min-height:88px;line-height:1.5}.vps textarea::placeholder,.vps input::placeholder{color:var(--mut)}.vps textarea:focus,.vps input:focus{border-color:rgba(120,140,255,.6)}.vps-count{text-align:right;color:var(--mut);font-size:13px;margin-top:10px}'
      + '.vps-pick{position:relative}.vps-pick>button{display:flex;align-items:center;gap:8px;min-width:280px;justify-content:space-between;font:inherit;color:var(--fg);background:var(--bg2);border:1px solid var(--b);border-radius:8px;padding:6px 10px;cursor:pointer}.vps-pick>button.vps-btn,.vps-pick>button.vps-plain{min-width:0;border:0;background:none}.vps-pick>button.vps-btn{border:1px solid var(--b);background:var(--bg3)}.vps-pick>button>span{display:inline-flex;align-items:center;gap:7px}.vps-pick .vps-mut{color:var(--mut)}.vps-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:5;min-width:100%;max-height:340px;overflow:auto;background:var(--bg);border:1px solid var(--b);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);padding:5px}.vps-menu button{display:flex;width:100%;align-items:center;gap:8px;border:0;background:none;color:var(--fg);font:inherit;text-align:left;padding:7px 10px;border-radius:7px;cursor:pointer}.vps-menu button:hover{background:var(--bg2)}.vps-menu .vps-cap{font-size:12px;color:var(--mut);padding:8px 10px 4px}.vps-menu .vps-on{margin-left:auto}'
      + '.vps-switch{width:40px;height:22px;border-radius:999px;border:0;background:var(--bg3);position:relative;cursor:pointer;flex:none}.vps-switch::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}.vps-switch[aria-checked=true]{background:#3b74e6}.vps-switch[aria-checked=true]::after{left:21px}'
      + '.vps-table{width:100%;border-collapse:collapse}.vps-table td,.vps-table th{padding:11px 0;border-top:1px solid var(--b);text-align:left;vertical-align:middle}.vps-table th{font-weight:400;color:var(--mut);font-size:13.5px;border-top:0}.vps-table td.r,.vps-table th.r{text-align:right;padding-left:14px;white-space:nowrap}.vps-table td.m{color:var(--mut);font-size:13.5px;padding-right:12px}.vps-file{color:var(--fg);text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--mut);border:0;background:none;font:inherit;padding:0;cursor:pointer;text-align:left}'
      + '.vps-badge{display:inline-block;font-size:12px;padding:2px 8px;border-radius:6px;background:rgba(220,80,60,.16);color:#f08a7e}.vps-badge.amber{background:rgba(214,150,40,.16);color:#e0a84a}'
      + '.vps-box{border:1px solid var(--b);border-radius:12px;padding:6px 0}.vps-box-head{display:flex;align-items:center;padding:8px 18px;color:var(--mut);font-size:13.5px}.vps-box-head>span{flex:1}.vps-item{display:flex;align-items:center;gap:12px;padding:9px 18px}.vps-item>.vps-grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vps-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13.5px}'
      + '.vps-note{display:flex;gap:10px;border:1px solid var(--b);border-radius:12px;padding:14px 18px;margin-top:14px;color:var(--fg);line-height:1.45}.vps-note svg{flex:none;margin-top:2px;color:var(--mut)}'
      + '.vps-warn{background:rgba(214,150,40,.12);border:1px solid rgba(214,150,40,.25);border-radius:12px;padding:16px 18px;margin-top:16px}.vps-warn b{display:flex;gap:10px;align-items:center;font-weight:500}.vps-warn p{margin:6px 0 10px;color:var(--mut);line-height:1.45}.vps-warn button{font:inherit;background:rgba(214,150,40,.28);color:#f3c46e;border:0;border-radius:7px;padding:5px 10px;cursor:pointer}'
      + '.vps-ask{position:sticky;bottom:-28px;margin-top:auto;padding:14px 0 0;background:linear-gradient(transparent,var(--bg) 30%)}.vps-ask form{display:flex;align-items:center;gap:8px;border:1px solid var(--b);background:var(--bg2);border-radius:999px;padding:6px 6px 6px 18px}.vps-ask input{border:0!important;background:none!important;padding:8px 0!important}.vps-ask button{width:34px;height:34px;border-radius:50%;border:0;background:var(--bg3);color:var(--fg);display:grid;place-items:center;cursor:pointer}'
      + '.vps-tiles{display:flex;gap:44px;flex-wrap:wrap;margin:16px 0 8px}.vps-tile b{display:block;font-size:36px;font-weight:400;letter-spacing:-.5px;line-height:1.1}.vps-tile span{color:var(--mut)}.vps-plus{color:#62c073}.vps-minus{color:#e06c63}'
      + '.vps-bar{display:flex;height:6px;border-radius:4px;overflow:hidden;margin:14px 0 12px;background:var(--bg3)}.vps-bar i{display:block;height:100%}.vps-legend{display:flex;gap:28px;flex-wrap:wrap;color:var(--mut);font-size:13.5px}.vps-legend span{display:inline-flex;align-items:center;gap:7px}.vps-legend i{width:10px;height:10px;border-radius:2px;display:inline-block}.vps-legend b{color:var(--fg);font-weight:400}'
      + '.vps-foot{color:var(--mut);font-size:12.5px;margin-top:6px;line-height:1.9}.vps-err{border:1px solid rgba(220,80,60,.35);color:#f08a7e;border-radius:9px;padding:8px 12px;margin-bottom:12px}.vps-ok{color:var(--mut);font-size:13px}'
      + '.vps-doc{line-height:1.55;overflow:auto;padding-right:4px}.vps-doc ul{margin:0;padding-left:22px}.vps-doc li{margin:0 0 6px}.vps-doc pre{white-space:pre-wrap;font:inherit;margin:0}.vps-doc code{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;background:var(--bg3);padding:1px 5px;border-radius:5px}.vps-size{display:inline-flex;align-items:center;gap:10px;color:var(--mut)}.vps-size i{display:inline-block;width:52px;height:4px;border-radius:2px;background:var(--bg3);overflow:hidden}.vps-size i b{display:block;height:100%;background:#4d8f5a}.vps-size.over i b{background:#e0534a}'
      + '.vps-confirm{border:1px solid rgba(220,80,60,.35);border-radius:12px;padding:14px 16px;margin-top:10px}.vps-confirm p{margin:0 0 10px;color:var(--mut)}'
      + '@media(max-width:720px){.vps-dim{padding:0}.vps{width:100%;height:100%;border-radius:0}.vps-body{grid-template-columns:1fr;grid-template-rows:auto 1fr}.vps-nav{flex-direction:row;overflow-x:auto;border-right:0;border-bottom:1px solid var(--b);padding:8px}.vps-nav .vps-gap{display:none}.vps-nav button{padding:7px 10px;flex:none}.vps-pick>button{min-width:180px}.vps-tiles{gap:22px}.vps-tile b{font-size:28px}.vps-table td.m.hide,.vps-table th.hide{display:none}.vps-row{flex-wrap:wrap}}';

    const svg = (d, size = 18) => h('svg', {width: size, height: size, style: {width: size, height: size, flex: 'none'}, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true}, ...[].concat(d).map((p, i) => h('path', {key: i, d: p})));
    const I = {
      gear: () => svg(['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z']),
      brain: () => svg(['M12 5a3 3 0 0 0-5.8-1A3 3 0 0 0 3.5 8a3 3 0 0 0 .5 5.5A3 3 0 0 0 7 18a3 3 0 0 0 5 1.5z', 'M12 5a3 3 0 0 1 5.8-1A3 3 0 0 1 20.5 8a3 3 0 0 1-.5 5.5A3 3 0 0 1 17 18a3 3 0 0 1-5 1.5z', 'M12 5v14.5']),
      cloud: () => svg('M17.5 19H8a5 5 0 1 1 1.4-9.8A6 6 0 0 1 21 12.5 3.5 3.5 0 0 1 17.5 19z'),
      chart: () => svg(['M3 3v18h18', 'm7 15 4-5 3 3 5-7']),
      wrench: () => svg('M14.7 6.3a4 4 0 0 0 5 5L17 14l-7 7a2.1 2.1 0 0 1-3-3l7-7 2.7-2.7a4 4 0 0 1-2-2z'),
      x: (p) => svg(['M18 6 6 18', 'M6 6l12 12'], p?.size ?? 18),
      down: () => svg('m6 9 6 6 6-6', 15),
      plus: () => svg(['M12 5v14', 'M5 12h14'], 16),
      branch: () => svg(['M6 3v12', 'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 9a9 9 0 0 1-9 9'], 15),
      folder: () => svg('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 16),
      more: () => svg(['M5 12h.01', 'M12 12h.01', 'M19 12h.01'], 18),
      info: () => svg(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'], 16),
      archive: () => svg(['M21 8v13H3V8', 'M1 3h22v5H1z', 'M10 12h4'], 16),
      trash: () => svg(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'], 16),
      moon: () => svg('M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z', 16),
      play: () => svg('m6 4 14 8-14 8z', 16),
      rotate: () => svg(['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'], 16),
      key: () => svg(['M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8z', 'm15.5 7.5 3 3L22 7l-3-3'], 16),
      back: () => svg(['M19 12H5', 'm12 19-7-7 7-7'], 16),
      copy: () => svg(['M9 9h11v11H9z', 'M5 15H4V4h11v1'], 16),
      up: () => svg(['M12 19V5', 'm5 12 7-7 7 7'], 16),
      download: () => svg(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'], 15),
      upload: () => svg(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'], 15),
      alert: () => svg(['M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4', 'M12 17h.01'], 17),
      help: () => svg(['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01'], 16),
      tile: () => svg(['M4 7h16', 'M6 7v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7', 'M9 4h6'], 15),
    };

    // ------------------------------------------------------------------ words

    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function updated(at) {
      const t = Date.parse(at || '');
      if (!t) return '';
      const s = Math.max(0, (Date.now() - t) / 1000);
      if (s < 60) return 'Updated just now';
      if (s < 3600) { const m = Math.round(s / 60); return 'Updated ' + m + (m === 1 ? ' minute ago' : ' minutes ago'); }
      if (s < 86400) { const n = Math.round(s / 3600); return 'Updated ' + n + (n === 1 ? ' hour ago' : ' hours ago'); }
      if (s < 2 * 86400) return 'Updated yesterday';
      if (s < 7 * 86400) return 'Updated ' + Math.floor(s / 86400) + ' days ago';
      const d = new Date(t);
      return 'Updated ' + MONTHS[d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() !== new Date().getFullYear() ? ', ' + d.getFullYear() : '');
    }
    function short(n) {
      const v = Number(n) || 0;
      const unit = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']].find(([d]) => Math.abs(v) >= d);
      if (!unit) return String(Math.round(v));
      const x = v / unit[0];
      return (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10) + unit[1];
    }
    const kb = (chars) => (Math.round(chars / 102.4) / 10) + ' KB';
    const fileName = (title) => String(title || 'note').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) + '.md';
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    /** The threads' pull requests, each once (several threads can link the same one). */
    const uniquePulls = (threads) => [...new Map(threads.flatMap((t) => t.pullRequests ?? []).map((p) => [String(p.repo).toLowerCase() + '#' + p.number, {repo: p.repo, number: p.number}])).values()];
    const modelKey = (m) => (m ? m.provider + '/' + m.model : '');

    // ------------------------------------------------------------------ small parts

    function Switch({on, onChange, label, disabled}) {
      return h('button', {type: 'button', role: 'switch', 'aria-checked': Boolean(on), 'aria-label': label, className: 'vps-switch', disabled, onClick: () => onChange(!on)});
    }
    function useOutside(ref, close) {
      useEffect(() => {
        const down = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
        document.addEventListener('pointerdown', down, true);
        return () => document.removeEventListener('pointerdown', down, true);
      }, [ref, close]);
    }
    function Pick({label, children, testid, plain, bare, chevron = true}) {
      const [open, setOpen] = useState(false);
      const ref = useRef(null);
      const close = useCallback(() => setOpen(false), []);
      useOutside(ref, close);
      return h('div', {className: 'vps-pick', ref},
        h('button', {type: 'button', className: bare ? 'vps-plain' : plain ? 'vps-btn' : undefined, 'aria-haspopup': 'menu', 'aria-expanded': open, 'data-testid': testid, onClick: () => setOpen(!open)}, h('span', null, label), chevron ? h(I.down) : null),
        open ? h('div', {className: 'vps-menu', role: 'menu', onClick: (e) => { if (e.target.closest('button[data-close]')) setOpen(false); }}, typeof children === 'function' ? children(close) : children) : null);
    }
    const Item = ({on, onClick, children, testid}) => h('button', {type: 'button', role: 'menuitemradio', 'aria-checked': Boolean(on), 'data-close': '1', 'data-testid': testid, onClick}, children, on ? h('span', {className: 'vps-on'}, '✓') : null);

    function ModelPick({value, effort, models, defaultModel, withEffort, onChange, testid}) {
      const current = value ? models.find((m) => modelKey(m) === modelKey(value)) : null;
      const shown = current ?? (value ? {name: value.model, efforts: []} : models.find((m) => modelKey(m) === modelKey(defaultModel)) ?? {name: defaultModel?.model ?? 'Default', efforts: []});
      const efforts = shown.efforts ?? [];
      const label = h(React.Fragment, null, shown.name, withEffort && effort ? h('span', {className: 'vps-mut', style: {marginLeft: 8}}, effort[0].toUpperCase() + effort.slice(1)) : null);
      return h(Pick, {label, testid},
        h('div', {className: 'vps-cap'}, 'Model'),
        models.map((m) => h(Item, {key: modelKey(m), on: modelKey(m) === modelKey(value ?? (current ? value : null)) || (!value && modelKey(m) === modelKey(defaultModel)), onClick: () => onChange({model: {provider: m.provider, model: m.model}, effort: (m.efforts ?? []).includes(effort) ? effort : null})}, m.name, h('span', {className: 'vps-mut', style: {fontSize: 12}}, m.providerName))),
        withEffort && efforts.length ? h(React.Fragment, null, h('div', {className: 'vps-cap'}, 'Effort'),
          h(Item, {on: !effort, onClick: () => onChange({model: value, effort: null})}, 'Default'),
          efforts.filter((e) => e !== 'off').map((e) => h(Item, {key: e, on: effort === e, onClick: () => onChange({model: value ?? (current ? {provider: current.provider, model: current.model} : null), effort: e})}, e[0].toUpperCase() + e.slice(1)))) : null);
    }

    /** A text that saves itself a moment after the person stops typing, and on leaving the field. */
    function SavedText({value, max, placeholder, onSave, rows = 4, testid, label}) {
      const [text, setText] = useState(value || '');
      const [state, setState] = useState('');
      const timer = useRef(null), last = useRef(value || '');
      useEffect(() => { if (document.activeElement?.dataset?.testid !== testid) { setText(value || ''); last.current = value || ''; } }, [value, testid]);
      const save = useCallback(async (v) => {
        clearTimeout(timer.current);
        if (v === last.current) return;
        setState('Saving…');
        try { await onSave(v); last.current = v; setState('Saved'); } catch (e) { setState(e.message); }
      }, [onSave]);
      return h('div', null,
        h('textarea', {value: text, maxLength: max, rows, placeholder, 'aria-label': label, 'data-testid': testid, onChange: (e) => { const v = e.target.value; setText(v); setState(''); clearTimeout(timer.current); timer.current = setTimeout(() => void save(v), 1200); }, onBlur: () => void save(text)}),
        h('div', {className: 'vps-count'}, state ? h('span', {style: {marginRight: 12}}, state) : null, text.length.toLocaleString('en-US') + ' / ' + max.toLocaleString('en-US')));
    }

    // ------------------------------------------------------------------ General

    function NameAndIcon({project, onSave}) {
      const [edit, setEdit] = useState(false);
      const [name, setName] = useState(project.name), [icon, setIcon] = useState(project.icon || '');
      const [error, setError] = useState('');
      if (!edit) return h('button', {type: 'button', className: 'vps-btn', style: {minWidth: 245, justifyContent: 'flex-start', padding: '6px 10px'}, 'data-testid': 'ps-name', onClick: () => { setName(project.name); setIcon(project.icon || ''); setEdit(true); }},
        h('span', {style: {width: 26, height: 26, borderRadius: 7, display: 'inline-grid', placeItems: 'center', background: 'var(--bg2)', fontSize: 15}}, project.icon || h(I.tile)), project.name);
      return h('form', {style: {display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap'}, onSubmit: async (e) => { e.preventDefault(); try { await onSave({name: name.trim(), icon: icon.trim()}); setEdit(false); setError(''); } catch (err) { setError(err.message); } }},
        h('input', {type: 'text', value: icon, onChange: (e) => setIcon(e.target.value), 'aria-label': 'Icon (one emoji)', placeholder: 'Icon', maxLength: 16, style: {width: 64, textAlign: 'center'}}),
        h('input', {type: 'text', value: name, onChange: (e) => setName(e.target.value), 'aria-label': 'Project name', maxLength: 120, required: true, style: {width: 220}, autoFocus: true}),
        h('button', {className: 'vps-btn'}, 'Save'), h('button', {type: 'button', className: 'vps-plain', onClick: () => setEdit(false)}, 'Cancel'),
        error ? h('div', {className: 'vps-err', style: {width: '100%'}}, error) : null);
    }

    function General({data, saveProject, saveSettings}) {
      const {project, settings, models, defaultModel} = data;
      const [error, setError] = useState('');
      const run = (fn) => async (...a) => { try { setError(''); await fn(...a); } catch (e) { setError(e.message); } };
      return h('div', null,
        h('h2', null, 'General'),
        error ? h('div', {className: 'vps-err', role: 'alert'}, error) : null,
        h('div', {className: 'vps-row'}, h('div', {className: 'vps-label'}, 'Name and icon'), h(NameAndIcon, {project, onSave: (v) => saveProject(v)})),
        h('div', {style: {margin: '14px 0 8px'}}, 'What do you want to work on?'),
        h(SavedText, {value: project.description, max: MAX_DESCRIPTION, rows: 3, label: 'What do you want to work on?', testid: 'ps-description', placeholder: 'Redesign onboarding so more new users finish setup', onSave: (v) => saveProject({description: v})}),
        h('div', {className: 'vps-sec'}, h('h3', null, 'Models')),
        h('div', {className: 'vps-row', style: {marginTop: 8}}, h('div', {className: 'vps-label'}, 'Coordinator ', settings.coordinatorModel ? h('button', {className: 'vps-link mut', 'data-testid': 'ps-coordinator-default', onClick: run(() => saveSettings({coordinatorModel: null}))}, 'Use default') : null, h('div', {className: 'vps-sub'}, 'A change applies to a new project chat: Restart the coordinator in Advanced.')),
          h(ModelPick, {testid: 'ps-coordinator-model', value: settings.coordinatorModel, models, defaultModel, onChange: run(({model}) => saveSettings({coordinatorModel: model}))})),
        h('div', {className: 'vps-row', style: {marginTop: 6}}, h('div', {className: 'vps-label'}, 'Threads ', settings.threadModel || settings.threadEffort ? h('button', {className: 'vps-link mut', onClick: run(() => saveSettings({threadModel: null, threadEffort: null}))}, 'Use default') : null),
          h(ModelPick, {testid: 'ps-thread-model', value: settings.threadModel, effort: settings.threadEffort, models, defaultModel, withEffort: true, onChange: run(({model, effort}) => saveSettings({threadModel: model, threadEffort: effort}))})),
        h('hr', {className: 'vps-hr'}),
        h('div', {className: 'vps-row'}, h('div', {className: 'vps-label'}, 'Continue threads automatically when usage limits reset'), h(Switch, {on: settings.continueOnReset, label: 'Continue threads automatically when usage limits reset', onChange: run((v) => saveSettings({continueOnReset: v}))})),
        h('div', {className: 'vps-row'}, h('div', {className: 'vps-label'}, project.archivedAt ? 'Unarchive project' : 'Archive project', project.archivedAt ? h('div', {className: 'vps-sub'}, 'Archived: it is out of the project list and the sidebar.') : null),
          h('button', {className: 'vps-btn', 'data-testid': 'ps-archive', onClick: run(() => saveProject({archived: !project.archivedAt}, 'project.archive'))}, h(I.archive), project.archivedAt ? 'Unarchive' : 'Archive')),
        null);
    }

    // ------------------------------------------------------------------ Memory

    const inline = (text) => {
      const parts = String(text).split(/(`[^`]+`)/g);
      return parts.map((p, i) => (p.startsWith('`') && p.endsWith('`') && p.length > 2 ? h('code', {key: i}, p.slice(1, -1)) : p));
    };

    function MemoryDoc({doc, memory, onBack, onDraft, onRemove, onPin, busy}) {
      const index = doc === 'index';
      const item = index ? null : doc;
      const chars = index ? memory.characters : item.text.length;
      const limit = index ? memory.charLimit : 8000;
      const over = index && memory.overLimit;
      return h('div', {style: {display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1}},
        h('button', {className: 'vps-plain', style: {alignSelf: 'flex-start', marginLeft: -6}, onClick: onBack, 'data-testid': 'ps-memory-back'}, h(I.back), 'Memory'),
        h('div', {style: {display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', margin: '14px 0 14px'}},
          h('span', null, index ? 'MEMORY.md' : fileName(item.title)),
          h('span', {className: 'vps-ok'}, updated(index ? memory.pinned[0]?.updatedAt : item.updatedAt)),
          h('span', {className: 'vps-size' + (over ? ' over' : '')}, h('i', null, h('b', {style: {width: Math.min(100, Math.round(100 * chars / limit)) + '%'}})), kb(chars) + ' of ' + kb(limit) + (index ? ' · ' + memory.pinned.length + ' of ' + memory.limit + ' notes' : ''))),
        h('div', {className: 'vps-doc', 'data-testid': 'ps-memory-doc'},
          index ? (memory.pinned.length ? h('ul', null, memory.pinned.map((m) => h('li', {key: m.id}, h('b', {style: {fontWeight: 500}}, m.title), ': ', inline(m.text))))
            : h('p', {className: 'vps-ok'}, 'Nothing is read by every thread yet. Open a memory file and choose Read in every thread.'))
            : h('pre', null, inline(item.text)),
          !index && item.source?.value ? h('p', {className: 'vps-ok', style: {marginTop: 12}}, 'Source: ' + item.source.type + ' ' + item.source.value) : null),
        !index ? h('div', {style: {display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap'}},
          h('button', {className: 'vps-btn', disabled: busy, onClick: () => onPin(item, !item.pinned)}, item.pinned ? 'Stop reading in every thread' : 'Read in every thread'),
          h('button', {className: 'vps-btn vps-danger', disabled: busy, onClick: () => onRemove(item)}, h(I.trash), 'Remove')) : null,
        over ? h('div', {className: 'vps-warn', role: 'note'}, h('b', null, h(I.alert), 'This file is over its limit'),
          h('p', null, 'Past ' + kb(memory.charLimit) + ' or ' + memory.limit + ' notes, threads skip the rest of it. The coordinator can make room by moving notes a thread rarely needs, like logs and finished work, out of it.'),
          h('button', {type: 'button', onClick: onDraft, 'data-testid': 'ps-memory-draft'}, 'Draft request to the coordinator')) : null);
    }

    function Memory({data, saveProject, reload, coordinatorId}) {
      const {project, memory} = data;
      const [doc, setDoc] = useState(null);
      const [ask, setAsk] = useState('');
      const [note, setNote] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
      const fileRef = useRef(null), askRef = useRef(null);
      const run = async (fn) => { setBusy(true); setError(''); setNote(''); try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
      const send = (e) => { e.preventDefault(); const text = ask.trim(); if (!text) return; void run(async () => {
        const id = coordinatorId || (await call('/api/project-threads/act', {action: 'coordinator.ensure', projectId: project.id})).sessionId;
        await act({action: 'memory.ask', projectId: project.id, coordinatorId: id, text});
        setAsk(''); setNote('Sent to the project chat. It proposes the changes there for you to accept.');
      }); };
      const importFiles = (files) => void run(async () => {
        let imported = 0, pinned = 0, review = 0;
        for (const file of [...files].slice(0, 50)) {
          const text = await file.text();
          const r = await call(BASE + '/memory/import', {projectId: project.id, filename: file.name, text});
          imported += r.imported || 0; pinned += r.pinned || 0; if (r.review) review += r.imported || 0;
          if (r.failed?.length) setError(r.failed.join('\n'));
        }
        await reload();
        setNote('Imported ' + plural(imported, 'note', 'notes') + (pinned ? ', ' + pinned + ' read by every thread' : '') + (review ? '; ' + review + ' wait for your review in Knowledge' : '') + '.');
      });
      const remove = (m) => void run(async () => { await memoryAct({action: 'memory.remove', projectId: project.id, id: m.id, revision: m.revision ?? undefined}); setDoc(null); await reload(); });
      const pin = (m, pinned) => void run(async () => { const r = await memoryAct({action: 'memory.pin', projectId: project.id, id: m.id, revision: m.revision, pinned}); setDoc({...m, ...(r?.memory ?? {}), pinned}); await reload(); });
      const askBox = h('div', {className: 'vps-ask'}, h('form', {onSubmit: send},
        h('input', {ref: askRef, type: 'text', value: ask, onChange: (e) => setAsk(e.target.value), maxLength: 4000, placeholder: doc ? 'Note that releases go out on Tuesdays' : 'Tell the coordinator what to change or remove', 'aria-label': 'Tell the coordinator what to change or remove', 'data-testid': 'ps-memory-ask'}),
        h('button', {type: 'submit', 'aria-label': 'Send', disabled: busy || !ask.trim()}, h(I.up))));
      const messages = h(React.Fragment, null, error ? h('div', {className: 'vps-err', role: 'alert', style: {whiteSpace: 'pre-wrap'}}, error) : null, note ? h('div', {className: 'vps-ok', role: 'status', style: {margin: '0 0 10px'}}, note) : null);
      if (doc) {
        const fresh = doc === 'index' ? 'index' : [...memory.pinned, ...memory.files].find((m) => m.id === doc.id) ?? doc;
        return h(React.Fragment, null, h('h2', null, 'Memory'), messages,
          h(MemoryDoc, {doc: fresh, memory, busy, onBack: () => setDoc(null), onRemove: remove, onPin: pin,
            onDraft: () => { setAsk('MEMORY.md is over its limit. Keep in it only what every thread needs; move logs, finished work and details a thread rarely needs into separate memories that are not read by every thread.'); setTimeout(() => askRef.current?.focus(), 0); }}),
          askBox);
      }
      const rows = memory.files;
      return h(React.Fragment, null,
        h('h2', null, 'Memory'), messages,
        h('h3', null, 'Project instructions'), h('div', {className: 'vps-sub', style: {marginBottom: 12}}, 'Instructions and rules you write that every new thread reads and follows.'),
        h(SavedText, {value: project.instructions, max: MAX_INSTRUCTIONS, rows: 4, label: 'Project instructions', testid: 'ps-instructions', placeholder: 'Think step by step and show reasoning for complex problems. Use specific examples.', onSave: (v) => saveProject({instructions: v})}),
        h('div', {className: 'vps-sec', style: {display: 'flex', alignItems: 'flex-start', gap: 8}},
          h('div', {style: {flex: 1}}, h('h3', null, 'Auto memory'), h('div', {className: 'vps-sub'}, 'Notes the coordinator and threads write as they work in this project.')),
          h(Pick, {plain: true, testid: 'ps-memory-export', label: h(React.Fragment, null, h(I.download), 'Export')},
            h('button', {type: 'button', 'data-close': '1', 'data-testid': 'ps-memory-export-md', onClick: () => { window.location.href = BASE + '/memory/export?projectId=' + encodeURIComponent(project.id); }}, 'Markdown (MEMORY.md and notes)'),
            h('button', {type: 'button', 'data-close': '1', onClick: () => { window.location.href = BASE + '/memory/export?format=json&projectId=' + encodeURIComponent(project.id); }}, 'Harness package (JSON)')),
          h('button', {className: 'vps-btn', disabled: busy, 'data-testid': 'ps-memory-import', onClick: () => fileRef.current?.click()}, h(I.upload), 'Import'),
          h('input', {ref: fileRef, type: 'file', multiple: true, accept: '.md,.markdown,.txt,.json,text/markdown,text/plain,application/json', hidden: true, onChange: (e) => { if (e.target.files?.length) importFiles(e.target.files); e.target.value = ''; }})),
        h('div', {style: {margin: '16px 0 4px', fontWeight: 500}}, 'Read every thread'),
        h('table', {className: 'vps-table'}, h('tbody', null, h('tr', null,
          h('td', null, h('button', {className: 'vps-file', 'data-testid': 'ps-memory-index', onClick: () => setDoc('index')}, 'MEMORY.md')),
          h('td', {className: 'm'}, memory.overLimit ? h('span', {className: 'vps-badge', 'data-testid': 'ps-over-limit'}, 'Over limit') : plural(memory.pinned.length, 'note', 'notes')),
          h('td', {className: 'r m'}, updated(memory.pinned.map((m) => m.updatedAt).sort().pop()) || '-')))),
        h('div', {style: {margin: '24px 0 4px', fontWeight: 500}}, 'Memory files'),
        rows.length ? h('table', {className: 'vps-table'}, h('tbody', null, rows.map((m) => h('tr', {key: m.id},
          h('td', {style: {width: '45%'}}, h('button', {className: 'vps-file', onClick: () => setDoc(m)}, fileName(m.title))),
          h('td', {className: 'm hide'}, m.status === 'proposed' ? h('span', {className: 'vps-badge amber'}, 'Needs review') : m.stale ? h('span', {className: 'vps-badge amber'}, 'Check it') : '---'),
          h('td', {className: 'r m'}, updated(m.updatedAt))))))
          : h('p', {className: 'vps-ok'}, 'No memory yet. The coordinator and the threads propose notes as they work; you can also import them.'),
        askBox);
    }

    // ------------------------------------------------------------------ Environment

    function Environment({data, saveProject, saveSettings, environments, devices}) {
      const {project, settings} = data;
      const [adding, setAdding] = useState(false), [repo, setRepo] = useState('');
      const [folder, setFolder] = useState(null);
      const [error, setError] = useState('');
      const run = (fn) => async (...a) => { try { setError(''); await fn(...a); } catch (e) { setError(e.message); } };
      const repos = [...(project.repo ? [project.repo] : []), ...settings.repos.filter((r) => r.toLowerCase() !== String(project.repo).toLowerCase())];
      const env = environments.find((e) => e.id === project.environmentId);
      const removeRepo = run(async (r) => { if (r === project.repo) await saveProject({repo: ''}); else await saveSettings({repos: settings.repos.filter((x) => x !== r)}); });
      const addRepo = run(async (e) => { e.preventDefault(); const r = repo.trim(); if (!r) return; if (!project.repo) await saveProject({repo: r}); else await saveSettings({repos: [...settings.repos, r]}); setRepo(''); setAdding(false); });
      const macs = devices.filter((d) => d.kind === 'mac' || d.platform === 'mac' || d.name);
      return h('div', null,
        h('h2', null, 'Environment'),
        error ? h('div', {className: 'vps-err', role: 'alert'}, error) : null,
        h('div', {className: 'vps-row'}, h('div', {className: 'vps-label', style: {display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500}}, 'Cloud environment', h('span', {title: 'Where the threads of this project run: the default server folder, or an environment you set up (folders, repositories, a Coder dev box).', style: {color: 'var(--mut)', display: 'inline-flex'}}, h(I.help))),
          h(Pick, {plain: true, testid: 'ps-environment', label: env?.name ?? 'Default'},
            h(Item, {on: !env, onClick: run(() => saveProject({environmentId: null}))}, 'Default'),
            environments.map((e) => h(Item, {key: e.id, on: e.id === env?.id, onClick: run(() => saveProject({environmentId: e.id}))}, e.name))),
          h('button', {className: 'vps-btn', 'data-testid': 'ps-environment-edit', onClick: () => window.dispatchEvent(new CustomEvent('environments:edit', {detail: {id: env?.id ?? null}}))}, env ? 'Edit' : 'New')),
        h('div', {className: 'vps-box', style: {marginTop: 8}},
          h('div', {className: 'vps-box-head'}, h('span', null, 'Repositories in every thread'), h('button', {className: 'vps-plain', 'data-testid': 'ps-repo-add', onClick: () => setAdding(!adding)}, h(I.plus), 'Add')),
          adding ? h('form', {className: 'vps-item', onSubmit: addRepo}, h('input', {type: 'text', autoFocus: true, value: repo, onChange: (e) => setRepo(e.target.value), placeholder: 'owner/name, like acme/infra', 'aria-label': 'Repository'}), h('button', {className: 'vps-btn'}, 'Add')) : null,
          repos.length ? repos.map((r) => h('div', {key: r, className: 'vps-item'}, h(I.branch), h('span', {className: 'vps-grow'}, r), h('button', {className: 'vps-icon', 'aria-label': 'Remove ' + r, onClick: () => removeRepo(r)}, h(I.x, {size: 17}))))
            : h('div', {className: 'vps-item vps-ok'}, 'No repository yet: threads work in the project’s folder.')),
        h('div', {className: 'vps-note'}, h(I.info), h('span', null, 'Threads find and add other repositories as needed. Each code thread clones every repository added here, so too many can slow threads down.')),
        h('div', {className: 'vps-row', style: {marginTop: 26}}, h('div', {className: 'vps-label', style: {fontWeight: 500}}, 'Your computer'),
          h(Pick, {plain: true, testid: 'ps-computer', label: settings.computer.on ? 'On' : 'Off'},
            h(Item, {on: settings.computer.on, onClick: run(() => saveSettings({computerOn: true}))}, 'On'),
            h(Item, {on: !settings.computer.on, onClick: run(() => saveSettings({computerOn: false}))}, 'Off'))),
        settings.computer.on ? h('div', {className: 'vps-box', style: {marginTop: 8}},
          h('div', {className: 'vps-box-head'}, h('span', null, 'Folders threads can use without asking'),
            h(Pick, {testid: 'ps-folder-add', label: 'Add', bare: true}, (close) => macs.length
              ? macs.map((d) => h('button', {key: d.id, type: 'button', 'data-close': '1', onClick: () => setFolder({deviceId: d.id, deviceName: d.name, path: d.home ? d.home + '/' : '~/'})}, h(I.folder), d.name || d.id, d.online === false ? h('span', {className: 'vps-mut', style: {marginLeft: 'auto', fontSize: 12}}, 'offline') : null))
              : h('div', {className: 'vps-cap', style: {maxWidth: 260}}, 'No computer yet. Sign in from Vertex for Mac and it shows here.'))),
          folder ? h('form', {className: 'vps-item', onSubmit: run(async (e) => { e.preventDefault(); await saveSettings({folders: [...settings.computer.folders, folder]}); setFolder(null); })},
            h('span', {className: 'vps-ok'}, folder.deviceName || folder.deviceId), h('input', {type: 'text', autoFocus: true, className: 'vps-mono', value: folder.path, onChange: (e) => setFolder({...folder, path: e.target.value}), 'aria-label': 'Folder on ' + (folder.deviceName || 'the computer')}), h('button', {className: 'vps-btn'}, 'Add'), h('button', {type: 'button', className: 'vps-plain', onClick: () => setFolder(null)}, 'Cancel')) : null,
          settings.computer.folders.length ? settings.computer.folders.map((f) => h('div', {key: f.deviceId + f.path, className: 'vps-item'}, h(I.folder), h('span', {className: 'vps-grow vps-mono', title: (f.deviceName || f.deviceId) + ': ' + f.path}, f.path),
            macs.length > 1 ? h('span', {className: 'vps-ok'}, f.deviceName || f.deviceId) : null,
            h(Pick, {label: h(I.more), bare: true, chevron: false}, h('button', {type: 'button', 'data-close': '1', onClick: run(() => saveSettings({folders: settings.computer.folders.filter((x) => !(x.deviceId === f.deviceId && x.path === f.path))}))}, h(I.trash), 'Remove'))))
            : h('div', {className: 'vps-item vps-ok'}, 'No folder yet.')) : null);
    }

    // ------------------------------------------------------------------ Usage

    function Usage({data, threads, coordinatorId}) {
      const {project, memory} = data;
      const [tokens, setTokens] = useState(null), [changes, setChanges] = useState(null), [tasks, setTasks] = useState(null);
      const [all, setAll] = useState(false), [copied, setCopied] = useState(false), [error, setError] = useState('');
      const loadTasks = useCallback(() => call('/api/automations/state').then((s) => setTasks((s.tasks ?? []).filter((t) => t.projectId === project.id))).catch(() => setTasks([])), [project.id]);
      useEffect(() => {
        const ids = [...threads.map((t) => t.id), ...(coordinatorId ? [coordinatorId] : [])];
        call('/__harness/api/usage/sessions?ids=' + encodeURIComponent(ids.slice(0, 500).join(','))).then((r) => setTokens(r.sessions || {})).catch(() => setTokens({}));
        const pulls = uniquePulls(threads);
        (pulls.length ? call(BASE + '/changes', {pulls}) : Promise.resolve({additions: 0, deletions: 0})).then(setChanges).catch(() => setChanges({additions: 0, deletions: 0}));
        void loadTasks();
      }, [threads, coordinatorId, loadTasks]);
      useEffect(() => {
        if (!tasks?.length) return;
        const ids = tasks.flatMap((t) => (t.runs ?? []).map((r) => r.sessionId).filter(Boolean));
        if (ids.length) call('/__harness/api/usage/sessions?ids=' + encodeURIComponent(ids.slice(0, 500).join(','))).then((r) => setTokens((old) => ({...(old || {}), ...(r.sessions || {})}))).catch(() => {});
      }, [tasks]);
      const of = (id) => tokens?.[id] ?? null;
      const sum = (t) => (t ? t.input + t.output : 0);
      const runsOf = (task) => (task.runs ?? []).map((r) => of(r.sessionId)).filter(Boolean);
      const totals = {input: 0, output: 0, cached: 0, cacheWrite: 0};
      const counted = [...threads.map((t) => of(t.id)), of(coordinatorId), ...(tasks ?? []).flatMap(runsOf)].filter(Boolean);
      for (const t of counted) { totals.input += Math.max(0, t.input - t.cached - t.cacheWrite); totals.output += t.output; totals.cached += t.cached; totals.cacheWrite += t.cacheWrite; }
      const total = totals.input + totals.output + totals.cached + totals.cacheWrite;
      const done = threads.filter((t) => t.state === 'done').length;
      const prs = uniquePulls(threads).length;
      const artifacts = threads.reduce((n, t) => n + (t.artifacts || 0), 0) + (memory.artifacts || 0);
      const rows = [...threads].sort((a, b) => sum(of(b.id)) - sum(of(a.id)) || b.updatedAt.localeCompare(a.updatedAt));
      const shown = all ? rows : rows.slice(0, THREADS_SHOWN);
      const share = (n) => (total ? Math.round(100 * n / total) + '%' : '-');
      const made = (t) => [t.pullRequests?.length ? plural(t.pullRequests.length, 'pull request', 'pull requests') : '', t.artifacts ? plural(t.artifacts, 'artifact', 'artifacts') : ''].filter(Boolean).join(' · ');
      const colors = [['Input', totals.input, '#3b74e6'], ['Output', totals.output, '#d9733b'], ['Cache write', totals.cacheWrite, '#3aa08a'], ['Cache read', totals.cached, '#c9952e']];
      const copy = () => {
        const text = project.name + ' usage: ' + done + ' threads done, ' + prs + ' pull requests, +' + (changes?.additions ?? 0) + ' -' + (changes?.deletions ?? 0) + ' lines, ' + artifacts + ' artifacts, ' + (memory.knowledge || 0) + ' files, ' + short(total) + ' tokens.';
        navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
      };
      const toggle = async (task) => { try { setError(''); await call('/api/automations/act', {action: task.status === 'active' ? 'pause' : 'resume', id: task.id}); await loadTasks(); } catch (e) { setError(e.message); } };
      return h('div', null,
        h('h2', null, 'Usage'),
        error ? h('div', {className: 'vps-err', role: 'alert'}, error) : null,
        h('div', {style: {display: 'flex', alignItems: 'center'}}, h('h3', {style: {flex: 1}}, 'Activity'), h('button', {className: 'vps-icon', title: copied ? 'Copied' : 'Copy the numbers', 'aria-label': 'Copy the numbers', onClick: copy}, h(I.copy))),
        h('div', {className: 'vps-tiles', 'data-testid': 'ps-activity'},
          h('div', {className: 'vps-tile'}, h('b', null, done), h('span', null, 'Threads done')),
          h('div', {className: 'vps-tile'}, h('b', null, prs + (threads.some((t) => (t.pullRequests?.length ?? 0) >= 3) ? '+' : '')), h('span', null, 'Pull requests')),
          h('div', {className: 'vps-tile'}, h('b', null, changes ? h(React.Fragment, null, h('span', {className: 'vps-plus'}, '+' + short(changes.additions)), ' ', h('span', {className: 'vps-minus'}, '−' + short(changes.deletions))) : '…'), h('span', null, 'Code changes')),
          h('div', {className: 'vps-tile'}, h('b', null, artifacts), h('span', null, 'Artifacts')),
          h('div', {className: 'vps-tile'}, h('b', null, memory.knowledge || 0), h('span', null, 'Files'))),
        h('div', {className: 'vps-sec', style: {display: 'flex'}}, h('h3', {style: {flex: 1}}, 'Tokens'), h('span', null, tokens ? short(total) : '…')),
        h('div', {className: 'vps-bar', 'aria-hidden': true}, total ? colors.map(([name, n, c]) => (n ? h('i', {key: name, style: {width: Math.max(0.6, 100 * n / total) + '%', background: c}}) : null)) : null),
        h('div', {className: 'vps-legend'}, colors.map(([name, n, c]) => h('span', {key: name}, h('i', {style: {background: c}}), name, h('b', null, short(n))))),
        h('table', {className: 'vps-table', style: {marginTop: 26}},
          h('thead', null, h('tr', null, h('th', {style: {color: 'var(--fg)', fontWeight: 500}}, 'Recurring'), h('th', {className: 'hide'}, 'Runs'), h('th', {className: 'r'}, 'Tokens'), h('th', {className: 'r'}, 'Share'), h('th', {className: 'r'}))),
          h('tbody', null, tasks === null ? h('tr', null, h('td', {colSpan: 5, className: 'm'}, 'Loading…'))
            : !tasks.length ? h('tr', null, h('td', {colSpan: 5, className: 'm'}, 'No recurring task in this project. Ask the coordinator to schedule one.'))
            : tasks.map((t) => { const n = runsOf(t).reduce((a, x) => a + sum(x), 0); return h('tr', {key: t.id},
              h('td', null, t.name), h('td', {className: 'm hide'}, t.label || '-'), h('td', {className: 'r'}, n ? short(n) : '-'), h('td', {className: 'r'}, n ? share(n) : '-'),
              h('td', {className: 'r'}, h(Switch, {on: t.status === 'active', label: (t.status === 'active' ? 'Pause ' : 'Resume ') + t.name, onChange: () => void toggle(t)}))); }))),
        h('table', {className: 'vps-table', style: {marginTop: 26}, 'data-testid': 'ps-threads'},
          h('thead', null, h('tr', null, h('th', {style: {color: 'var(--fg)', fontWeight: 500}}, 'Threads'), h('th', {className: 'hide'}, 'Made'), h('th', {className: 'r'}, 'Tokens'), h('th', {className: 'r'}, 'Share'))),
          h('tbody', null, !rows.length ? h('tr', null, h('td', {colSpan: 4, className: 'm'}, 'No thread yet.'))
            : shown.map((t) => { const n = sum(of(t.id)); return h('tr', {key: t.id},
              h('td', {style: {maxWidth: 360}}, h('a', {className: 'vps-file', href: '/?session=' + encodeURIComponent(t.id), style: {display: 'inline-block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'bottom'}}, t.title), t.state === 'working' ? h('span', {className: 'vps-ok', style: {marginLeft: 8}}, '◌') : null),
              h('td', {className: 'm hide'}, made(t) || ''), h('td', {className: 'r'}, n ? short(n) : '-'), h('td', {className: 'r'}, n ? share(n) : '-')); }))),
        rows.length > THREADS_SHOWN ? h('button', {className: 'vps-plain', style: {marginTop: 10, marginLeft: -6}, onClick: () => setAll(!all)}, all ? 'Show fewer' : 'Show ' + (rows.length - THREADS_SHOWN) + ' more') : null,
        h('div', {className: 'vps-foot'},
          h('div', null, 'Tokens count every model request of the project chat, its threads and its recurring runs on this harness.'),
          h('div', null, 'Cache write is counted since 6 Dec 2026; earlier cache writes are in Input.'),
          h('div', null, 'Pull requests and code changes cover the last pull requests each thread linked.')));
    }

    // ------------------------------------------------------------------ Advanced

    function Advanced({data, saveSettings, reload, onDelete}) {
      const {project, settings} = data;
      const [link, setLink] = useState(''), [days, setDays] = useState(7);
      const [note, setNote] = useState(''), [error, setError] = useState('');
      const run = (fn) => async (...a) => { try { setError(''); setNote(''); await fn(...a); } catch (e) { setError(e.message); } };
      return h('div', null,
        h('h2', null, 'Advanced'),
        error ? h('div', {className: 'vps-err', role: 'alert'}, error) : null,
        note ? h('div', {className: 'vps-ok', role: 'status', style: {marginBottom: 10}}, note) : null,
        h('div', {className: 'vps-row', style: {alignItems: 'flex-start'}}, h('div', {className: 'vps-label'}, settings.paused ? 'Resume project' : 'Pause project', h('div', {className: 'vps-sub'}, settings.paused ? 'Paused ' + updated(settings.pausedAt).replace(/^Updated /, '') + '. The coordinator starts no thread here until you resume.' : 'Take a break or save usage. The coordinator stops starting threads here until you resume.')),
          h('button', {className: 'vps-btn', 'data-testid': 'ps-pause', onClick: run(() => saveSettings({paused: !settings.paused}))}, settings.paused ? h(I.play) : h(I.moon), settings.paused ? 'Resume' : 'Pause')),
        h('div', {className: 'vps-row', style: {alignItems: 'flex-start', marginTop: 10}}, h('div', {className: 'vps-label'}, 'Restart the coordinator', h('div', {className: 'vps-sub'}, 'Try this if the coordinator stops responding in the project chat. A new project chat starts; the threads stay.')),
          h('button', {className: 'vps-btn', 'data-testid': 'ps-restart', onClick: run(async () => { const r = await call('/api/project-threads/act', {action: 'coordinator.restart', projectId: project.id}); setNote('The coordinator restarted in a new project chat.'); if (r?.sessionId && typeof window.__vxProjectChat === 'function') window.__vxProjectChat(project.id); })}, h(I.rotate), 'Restart')),
        h('hr', {className: 'vps-hr'}),
        h('div', {style: {display: 'flex', alignItems: 'center', gap: 10}}, h(I.key), h('h3', null, 'Debug access')),
        h('div', {style: {margin: '16px 0 8px'}}, 'Give another project debug access'),
        h('form', {style: {display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap'}, onSubmit: run(async (e) => { e.preventDefault(); await act({action: 'debug.grant', projectId: project.id, link, days}); setLink(''); await reload(); })},
          h('input', {type: 'text', value: link, onChange: (e) => setLink(e.target.value), placeholder: 'Paste a project link', 'aria-label': 'Project link', style: {flex: 1, minWidth: 200, padding: '7px 12px'}, 'data-testid': 'ps-debug-link'}),
          h('span', {className: 'vps-ok'}, 'for'),
          h(Pick, {plain: true, label: plural(days, 'day', 'days')}, [1, 7, 30].map((d) => h(Item, {key: d, on: d === days, onClick: () => setDays(d)}, plural(d, 'day', 'days')))),
          h('button', {className: 'vps-btn', disabled: !link.trim()}, 'Add')),
        h('div', {className: 'vps-sub', style: {marginTop: 10}}, 'The coordinator of that project can read this project’s chat and threads, but not change them.'),
        settings.debugAccess.length ? h('div', {className: 'vps-box', style: {marginTop: 14}}, settings.debugAccess.map((d) => h('div', {key: d.projectId, className: 'vps-item'}, h('span', {className: 'vps-grow vps-mono'}, d.projectId), h('span', {className: 'vps-ok'}, 'until ' + new Date(d.until).toLocaleDateString()),
          h('button', {className: 'vps-icon', 'aria-label': 'Remove debug access', onClick: run(async () => { await act({action: 'debug.revoke', projectId: project.id, readerId: d.projectId}); await reload(); })}, h(I.x, {size: 16}))))) : null,
        h('hr', {className: 'vps-hr'}),
        h('div', {className: 'vps-row', style: {alignItems: 'flex-start'}}, h('div', {className: 'vps-label'}, 'Delete project', h('div', {className: 'vps-sub'}, 'Deletes its instructions, files, memories, project chat and scheduled tasks. You choose what happens to its chats and threads, and its folder stays on disk unless you tick it. This can\u2019t be undone.')),
          h('button', {className: 'vps-btn vps-danger', 'data-testid': 'ps-delete', onClick: run(onDelete)}, h(I.trash), 'Delete')));
    }

    // ------------------------------------------------------------------ dialog

    const TABS = [['general', 'General', I.gear], ['memory', 'Memory', I.brain], ['gap'], ['environment', 'Environment', I.cloud], ['gap'], ['usage', 'Usage', I.chart], ['advanced', 'Advanced', I.wrench]];

    function SettingsDialog({projectId, initialTab, onClose}) {
      const [tab, setTab] = useState(initialTab || 'general');
      const [data, setData] = useState(null), [threads, setThreads] = useState([]), [coordinatorId, setCoordinatorId] = useState(null);
      const [environments, setEnvironments] = useState([]), [devices, setDevices] = useState([]);
      const [error, setError] = useState('');
      const reload = useCallback(async () => {
        try {
          const [state, page] = await Promise.all([call(BASE + '/state?projectId=' + encodeURIComponent(projectId)), call('/api/project-threads/project?projectId=' + encodeURIComponent(projectId)).catch(() => null)]);
          setData(state); setError('');
          if (page) { setThreads(page.threads || []); setCoordinatorId(page.coordinatorId || null); }
        } catch (e) { setError(e.message); }
      }, [projectId]);
      useEffect(() => {
        void reload();
        call('/api/environments/state').then((s) => setEnvironments(s.environments || [])).catch(() => {});
        call('/api/runtime-tools/devices').then((s) => setDevices(s.devices || [])).catch(() => {});
        const changed = () => call('/api/environments/state').then((s) => setEnvironments(s.environments || [])).catch(() => {});
        window.addEventListener('environments:changed', changed);
        return () => window.removeEventListener('environments:changed', changed);
      }, [reload]);
      useEffect(() => { const key = (e) => { if (e.key === 'Escape' && !document.querySelector('.env-veil, .vdp-dim')) onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);
      const saveProject = useCallback(async (fields, action = 'project.update') => {
        const current = data?.project;
        const r = await memoryAct({action, projectId, ...(action === 'project.update' ? {revision: current?.revision} : {}), ...fields});
        if (r?.project) setData((d) => ({...d, project: r.project}));
        window.dispatchEvent(new Event('vx-projects-changed'));
      }, [data, projectId]);
      const saveSettings = useCallback(async (fields) => {
        const r = await act({action: 'settings.update', projectId, ...fields});
        setData((d) => ({...d, settings: r.settings}));
      }, [projectId]);
      // The Delete project dialog of project-memory (what goes, what stays, the name typed to confirm).
      const removeProject = useCallback(async () => {
        if (typeof window.__vxDeleteProject !== 'function' || !window.__vxDeleteProject(projectId, {onDone: (r) => { if (r?.deleted || r?.archived) onClose(); }})) throw new Error('Deleting needs a newer page: reload it.');
      }, [projectId, onClose]);
      const page = !data ? h('div', {className: 'vps-ok'}, error || 'Loading…')
        : tab === 'general' ? h(General, {data, saveProject, saveSettings})
        : tab === 'memory' ? h(Memory, {data, saveProject, reload, coordinatorId})
        : tab === 'environment' ? h(Environment, {data, saveProject, saveSettings, environments, devices})
        : tab === 'usage' ? h(Usage, {data, threads, coordinatorId})
        : h(Advanced, {data, saveSettings, reload, onDelete: removeProject});
      return h('div', {className: 'vps-dim', onPointerDown: (e) => { if (e.target === e.currentTarget) onClose(); }},
        h('style', null, CSS),
        h('div', {className: 'vps', role: 'dialog', 'aria-modal': true, 'aria-label': 'Project settings', 'data-testid': 'project-settings'},
          h('div', {className: 'vps-top'}, h('h1', null, 'Project settings'), h('button', {className: 'vps-icon', 'aria-label': 'Close', onClick: onClose, 'data-testid': 'ps-close'}, h(I.x, {size: 20}))),
          h('div', {className: 'vps-body'},
            h('nav', {className: 'vps-nav', 'aria-label': 'Settings sections'}, TABS.map(([id, label, Icon], i) => (id === 'gap' ? h('div', {key: 'g' + i, className: 'vps-gap'})
              : h('button', {key: id, 'aria-current': tab === id ? 'page' : undefined, 'data-testid': 'ps-tab-' + id, onClick: () => setTab(id)}, h(Icon), label)))),
            h('div', {className: 'vps-page', key: tab}, error && data ? h('div', {className: 'vps-err', role: 'alert'}, error) : null, page))));
    }

    // One dialog per page, in a box at the end of <body>, opened by the gear or by the event.
    const hosts = [];
    function Host() {
      const [open, setOpen] = useState(null);
      const me = useRef(null);
      const [, bump] = useState(0);
      useEffect(() => {
        // With several chats open side by side, the first header mounted holds the dialog.
        me.current = {bump: () => bump((n) => n + 1)};
        hosts.push(me.current);
        return () => { hosts.splice(hosts.indexOf(me.current), 1); hosts[0]?.bump(); };
      }, []);
      useEffect(() => {
        const onOpen = (e) => { const d = e.detail || {}; if (d.projectId && hosts[0] === me.current) setOpen({projectId: d.projectId, tab: d.tab || 'general', at: Date.now()}); };
        window.addEventListener(EVENT, onOpen);
        return () => window.removeEventListener(EVENT, onOpen);
      }, []);
      const box = useMemo(() => { if (typeof document === 'undefined') return null; let el = document.getElementById('vx-project-settings'); if (!el) { el = document.createElement('div'); el.id = 'vx-project-settings'; document.body.append(el); } return el; }, []);
      if (!open || !box) return null;
      return ReactDOM.createPortal(h(SettingsDialog, {key: open.at, projectId: open.projectId, initialTab: open.tab, onClose: () => setOpen(null)}), box);
    }

    /** The gear in the header of a project chat (and of a project's thread). */
    const roles = new Map();
    function Gear({sessionId}) {
      const [role, setRole] = useState(() => roles.get(sessionId) ?? null);
      useEffect(() => {
        let live = true;
        if (!sessionId) return undefined;
        call('/api/project-threads/of?sessionId=' + encodeURIComponent(sessionId)).then((r) => { roles.set(sessionId, r); if (live) setRole(r); }).catch(() => {});
        return () => { live = false; };
      }, [sessionId]);
      const [mounted, setMounted] = useState(false);
      useEffect(() => { setMounted(true); }, []);
      if (!role?.projectId || role.role !== 'coordinator') return mounted ? h(Host) : null;
      return h(React.Fragment, null,
        h('button', {type: 'button', title: 'Project settings', 'aria-label': 'Project settings', 'data-testid': 'project-settings-gear',
          style: {border: 0, background: 'none', color: 'inherit', padding: 6, borderRadius: 7, cursor: 'pointer', display: 'inline-grid', placeItems: 'center', opacity: 0.8},
          onClick: () => window.dispatchEvent(new CustomEvent(EVENT, {detail: {projectId: role.projectId}}))}, h(I.gear)),
        h(Host));
    }

    function apply(ctx) {
      // The dialog host also lives outside any chat, so the Projects page and the Threads
      // panel can open it with the event: a hidden entry of the input dock carries it there.
      window.__vxProjectSettings = (projectId, tab) => window.dispatchEvent(new CustomEvent(EVENT, {detail: {projectId, tab}}));
      ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({name: 'conversation.session.header.actions', id: 'project-settings', order: 5, label: 'Project settings'}, Gear));
    }
    return {inject: ['slots'], apply};
  },
});
