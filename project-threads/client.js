// Project threads, web half. As the Claude app: a project opens on its project chat (the
// coordinator), a Threads panel at the right lists the threads it started (Waiting on you, Working,
// Failed, Idle, Done), the project's artifacts and its settings, and a strip above the composer says
// where a chat stands (the project chat with its counts, or a thread with a way back).
// Routes: /api/project-threads/* (index.js). Text stays ASCII: other characters as \u escapes.
window.__ModuleLoader__.load({
  id: '@local/project-threads',
  factory: (require) => {
    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const {useState, useEffect, useCallback, useRef} = React;
    const BASE = '/api/project-threads';
    const TYPE_ID = '@local/project-threads';
    const KIND = 'project-threads';
    const CONTEXT_ID = '@local/project-threads/context', CONTEXT_KIND = 'project-context';
    const SCHEDULED_ID = '@local/project-threads/scheduled', SCHEDULED_KIND = 'project-scheduled';
    // A pinned artifact is a tab of its own: one address per artifact (dsh-resource://vx-artifact/<id>).
    const ARTIFACT_ID = '@local/project-threads/artifact', ARTIFACT_KIND = 'project-artifact';
    const ARTIFACT_PREFIX = 'dsh-resource://vx-artifact/';
    const POLL_MS = 4000;
    const GROUPS = [
      {state: 'blocked', label: 'Waiting on you'},
      {state: 'working', label: 'Working'},
      {state: 'failed', label: 'Stopped on an error'},
      {state: 'idle', label: 'Idle'},
      {state: 'done', label: 'Done'},
    ];
    const CSS = '.vpt{height:100%;width:100%;min-width:0;overflow-y:auto;overflow-x:hidden;color:var(--dsw-alias-label-primary,#dedee3);font-size:14px}.vpt *{box-sizing:border-box}.vpt-in{padding:10px 12px 40px;min-width:0}'
      + '.vpt-seg{display:flex;gap:2px;padding:3px;border-radius:9px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));margin-bottom:12px}.vpt-seg button{flex:1;border:0;background:none;color:var(--dsw-alias-label-secondary,#9a9aa3);font:inherit;font-size:13px;padding:6px 4px;border-radius:7px;cursor:pointer}.vpt-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-base,#26262c);color:var(--dsw-alias-label-primary,#eee);box-shadow:0 1px 2px rgba(0,0,0,.25)}'
      + '.vpt-head{display:flex;align-items:center;gap:8px;margin:4px 0 10px}.vpt-head h2{flex:1;font-size:15px;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.vpt button.vpt-btn{font:inherit;font-size:13px;color:inherit;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.14));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;padding:5px 10px;cursor:pointer}.vpt button.vpt-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary,#ddd));color:var(--dsw-alias-label-primary-inverted,#141417);border-color:transparent}.vpt button:disabled{opacity:.5;cursor:default}'
      + '.vpt-link{border:0;background:none;color:var(--dsw-alias-link,#4d6bfe);font:inherit;font-size:13px;cursor:pointer;padding:0}'
      + '.vpt-strip{display:flex;gap:8px;overflow-x:auto;margin:0 0 14px;padding-bottom:2px}.vpt-art{flex:none;width:116px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));border-radius:10px;padding:8px;color:inherit;text-decoration:none;font-size:12px;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.06))}.vpt-art b{display:block;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:6px}.vpt-ext{display:inline-block;font-size:10px;padding:2px 5px;border-radius:4px;background:rgba(77,107,254,.14);color:#4d6bfe}'
      + '.vpt-group{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa3);margin:14px 2px 6px;border:0;background:none;padding:0;font-family:inherit;cursor:default}.vpt-group.amber{color:var(--dsw-alias-state-warn-primary,#d98a1c)}.vpt-group button{all:unset;cursor:pointer}'
      + '.vpt-row{position:relative;display:flex;gap:10px;width:100%;text-align:left;border:0;background:none;color:inherit;font:inherit;padding:9px 8px;border-radius:9px;cursor:pointer}.vpt-row:hover,.vpt-row[aria-current=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}.vpt-row .vpt-ic{flex:none;margin-top:2px}.vpt-main{flex:1;min-width:0}.vpt-t{display:flex;gap:6px;align-items:baseline}.vpt-t b{flex:1;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpt-ago{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-st{font-size:12.5px;color:var(--dsw-alias-label-secondary,#9a9aa3);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;margin-top:2px;overflow-wrap:anywhere;word-break:break-word}.vpt-st.amber{color:var(--dsw-alias-state-warn-primary,#d98a1c)}.vpt-st.red{color:#ff9b8f}'
      + '.vpt-chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.vpt-chip{font-size:11.5px;padding:2px 7px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.16));color:var(--dsw-alias-label-secondary,#b5b5bd);text-decoration:none}.vpt-chip.pr{background:rgba(137,87,229,.16);color:#8957e5}'
      + '.vpt-done{position:absolute;right:6px;bottom:6px;display:none;font-size:11.5px}.vpt-row:hover .vpt-done,.vpt-row:focus-within .vpt-done{display:inline-block}'
      + '.vpt-form{display:grid;gap:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:10px;padding:10px;margin-bottom:12px}.vpt-form textarea,.vpt-form input{width:100%;font:inherit;font-size:13px;color:inherit;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.08));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:7px;padding:7px}.vpt-form textarea{min-height:76px;resize:vertical}.vpt-bar{display:flex;gap:6px;align-items:center}.vpt-grow{flex:1}'
      + '.vpt-meta{font-size:12.5px;color:var(--dsw-alias-label-secondary,#9a9aa3);line-height:1.45}.vpt-err{color:#ff9b8f;font-size:12.5px;margin:6px 0}.vpt-empty{padding:26px 8px;text-align:center;color:var(--dsw-alias-label-secondary,#9a9aa3);font-size:13px;line-height:1.5}'
      + '.vpt-file{display:flex;gap:8px;align-items:center;padding:8px 4px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18))}.vpt-file a{color:inherit;text-decoration:none;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.vpt-th{display:flex;flex-direction:column;height:100%;min-height:0}.vpt-th-h{display:flex;align-items:center;gap:6px;padding:8px 10px}.vpt-th-h b{flex:1;min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpt-icon{border:0;background:none;color:inherit;font:inherit;font-size:15px;line-height:1;cursor:pointer;padding:5px 7px;border-radius:7px}.vpt-icon:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}'
      + '.vpt-th-body{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:10px 12px}.vpt-card{box-sizing:border-box;width:100%;background:var(--dsw-alias-bg-layer-1,rgba(128,128,128,.07));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.16));border-radius:14px;padding:10px 16px;margin:4px 0 14px}.vpt-card .vpt-step{display:flex;gap:12px;align-items:flex-start;padding:5px 0;font-size:13.5px;line-height:1.45;color:var(--dsw-alias-label-primary,#ddd)}.vpt-card .vpt-step.done span{text-decoration:line-through;color:var(--dsw-alias-label-secondary,#8a8a93)}.vpt-card .vpt-step svg{flex:none;margin-top:2px;color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-card .vpt-more{border:0;background:none;color:var(--dsw-alias-label-secondary,#9a9aa3);font:inherit;font-size:13px;cursor:pointer;padding:5px 0 3px 28px}.vpt-card .vpt-more:hover{color:var(--dsw-alias-label-primary,#ddd)}.vpt-dockcard{width:100%;max-width:768px;margin:0 auto 6px}.vpt-dockcard .vpt-card{margin:0;padding:8px 16px}'
      + '.vpt-msg{margin:0 0 12px;font-size:13.5px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}.vpt-msg.user,.vpt-msg.coordinator{margin-left:18%;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));border-radius:12px;padding:8px 11px}.vpt-msg .who{display:block;font-size:11.5px;color:var(--dsw-alias-label-secondary,#9a9aa3);margin-bottom:2px}.vpt-msg a{color:var(--dsw-alias-link,#4d6bfe)}.vpt-brief{display:block;width:100%;text-align:left;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));background:none;color:inherit;font:inherit;font-size:13px;line-height:1.45;border-radius:12px;padding:8px 11px;margin:0 0 12px;cursor:pointer;white-space:pre-wrap;overflow-wrap:anywhere}.vpt-brief .who{display:block;font-size:11.5px;color:var(--dsw-alias-label-secondary,#9a9aa3);margin-bottom:2px}.vpt-brief.short .t{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}.vpt-tools{font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa3);margin:0 0 10px}'
      + '.vpt-steer{padding:6px 12px 12px}.vpt-steer-box{display:flex;gap:6px;align-items:flex-end;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:16px;padding:9px 8px 8px 14px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-1,transparent));box-shadow:0 1px 4px rgba(0,0,0,.05)}.vpt-steer textarea{flex:1;border:0;background:none;color:inherit;font:inherit;font-size:13.5px;resize:none;min-height:22px;max-height:140px;outline:none}'
      + '.vpt-spin{animation:vpt-spin .9s linear infinite}@keyframes vpt-spin{to{transform:rotate(360deg)}}'
      + '.vpt-tools-bar{display:flex;gap:4px;align-items:center;margin:0 0 10px}.vpt-search{flex:1;min-width:0;display:flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:9px;padding:4px 8px;color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-search input{flex:1;min-width:0;border:0;background:none;color:var(--dsw-alias-label-primary,#ddd);font:inherit;font-size:13px;outline:none}.vpt-icon.on{color:var(--dsw-alias-link,#4d6bfe)}'
      + '.vpt-menu{position:absolute;z-index:40;right:6px;top:34px;min-width:210px;padding:5px;border-radius:12px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#222));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));box-shadow:0 10px 30px rgba(0,0,0,.22)}.vpt-mi{display:flex;width:100%;align-items:center;gap:8px;border:0;background:none;color:var(--dsw-alias-label-primary,#ddd);font:inherit;font-size:13px;text-align:left;padding:7px 9px;border-radius:7px;cursor:pointer}.vpt-mi:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}.vpt-mi.danger{color:#e5484d}.vpt-mi-h{color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-sep{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l2,rgba(128,128,128,.2))}'
      + '.vpt-moving{color:#9a5b00}.vpt-movefail{background:rgba(217,45,32,.1);color:#b42318;white-space:normal;max-width:100%}'
      + '.vpt-host{display:inline-flex;align-items:center;gap:3px}.vpt-host.device{background:rgba(224,145,42,.14);color:#9a5b00}.vpt-host.sandbox{background:rgba(77,107,254,.12);color:#3b55d9}.vpt-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#bbb;margin-right:5px;vertical-align:1px}.vpt-dot.on{background:#2e9d5b}.vpt-mi[disabled]{opacity:.5;cursor:default}.vpt-runchip{display:inline-flex;align-items:center;gap:3px}.vpt-runon .vpt-meta{margin-left:4px}'
      + '.vpt-dots{position:absolute;right:4px;top:6px;opacity:0}.vpt-row:hover .vpt-dots,.vpt-row:focus-within .vpt-dots,.vpt-row.menu .vpt-dots{opacity:1}.vpt-row:hover .vpt-ago,.vpt-row.menu .vpt-ago{visibility:hidden}.vpt-rename{flex:1;min-width:0;font:inherit;font-size:14px;color:inherit;background:var(--dsw-alias-bg-layer-1,transparent);border:1px solid var(--dsw-alias-link,#4d6bfe);border-radius:6px;padding:1px 5px}.vpt-pin{display:inline-flex;vertical-align:-3px;margin-right:4px;color:var(--dsw-alias-label-secondary,#9a9aa3)}'
      + '.vpt-fold{cursor:pointer !important;font-family:inherit}.vpt-fold:hover{color:var(--dsw-alias-label-primary,#ddd)}.vpt-caret{display:inline-block;transition:transform .15s}.vpt-caret.open{transform:rotate(90deg)}.vpt-resolved{margin-top:18px}button.vpt-art{cursor:pointer;text-align:left;font:inherit;font-size:12px;color:inherit}'
      + '.vpt-ctx{margin:0 0 16px}.vpt-ctx-h{font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa3);margin:0 0 6px}.vpt-ctx-text{font-size:13px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));border-radius:10px;padding:8px 10px}'
      + '.vpt-task{border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:12px;padding:10px 12px;margin:0 0 10px}.vpt-task .vpt-bar{gap:14px}.vpt-form select{font:inherit;font-size:13px;color:inherit;background:var(--dsw-alias-bg-layer-1,transparent);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:7px;padding:6px}.vpt-form input[type=time],.vpt-form input[type=number],.vpt-form input[type=date]{width:auto}'
      + '.vpt-tl{display:inline-flex;align-items:center;gap:5px;max-width:100%;border:0;background:none;padding:2px 0;color:var(--dsw-alias-label-secondary,#9a9aa3);font:inherit;font-size:13px;cursor:pointer}.vpt-tl:hover{color:var(--dsw-alias-label-primary,#ddd)}.vpt-tl b{font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpt-tls{display:flex;flex-direction:column;align-items:flex-start;gap:2px;margin:2px 0 6px;position:relative}.vpt-pop{position:absolute;z-index:50;left:0;bottom:calc(100% + 4px);width:min(420px,80vw);box-shadow:0 8px 28px rgba(0,0,0,.25);border-radius:14px}.vpt-pop .vpt-card{margin:0;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#222))}.vpt-pop-h{font-size:12.5px;color:var(--dsw-alias-label-secondary,#9a9aa3);padding:0 0 6px}'
      + '.vpt-md{font-size:14px;line-height:1.6;margin:0 0 12px;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary,#ddd)}.vpt-md p{margin:0 0 10px}.vpt-md h3,.vpt-md h4,.vpt-md h5,.vpt-md h6{font-size:14.5px;font-weight:600;margin:16px 0 6px}.vpt-md ul,.vpt-md ol{margin:0 0 10px;padding-left:22px}.vpt-md li{margin:3px 0}.vpt-md li::marker{color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-md code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.14))}.vpt-md pre{margin:0 0 10px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.12));overflow-x:auto}.vpt-md pre code{padding:0;background:none}.vpt-md a{color:var(--dsw-alias-link,#4d6bfe);text-decoration:none}.vpt-md a:hover{text-decoration:underline}.vpt-md blockquote{margin:0 0 10px;padding-left:12px;border-left:3px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-md hr{border:0;border-top:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));margin:14px 0}.vpt-md strong{font-weight:600}'
      + '.vpt-prlist{padding:6px}.vpt-pr{display:flex;align-items:center;gap:2px}.vpt-pr .vpt-mi{flex:1;min-width:0;text-decoration:none}.vpt-pr-n{flex:none;color:var(--dsw-alias-label-secondary,#777)}.vpt-pr-t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary,#777)}.vpt-pr-s{flex:none;display:inline-flex;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary,#777)}.vpt-pr-s i{width:6px;height:6px;border-radius:50%;display:inline-block}.vpt-pr-x{flex:none}'
      + '.vpt-conv{padding:4px 6px 8px}.vpt-prs{position:relative;display:flex;justify-content:center;margin:0 0 10px}.vpt-prpill{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:13px;color:inherit;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));border-radius:999px;padding:5px 14px;cursor:pointer;box-shadow:0 1px 3px rgba(0,0,0,.06)}'
      + '.vpt-resolved-bar{display:flex;align-items:center;gap:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));border-radius:14px;padding:8px 8px 8px 14px;margin:0 0 8px;font-size:13.5px}.vpt-resolved-bar b{font-weight:500}.vpt-resolved-bar svg{flex:none;color:var(--dsw-alias-label-secondary,#9a9aa3)}'
      + '.vpt-send{flex:none;width:28px;height:28px;border-radius:50%;border:0;display:grid;place-items:center;background:var(--dsw-alias-label-primary,#222);color:var(--dsw-alias-label-primary-inverted,#fff);cursor:pointer}.vpt-send:disabled{opacity:.25;cursor:default}';


    // ------------------------------------------------------------ requests
    async function request(path, input) {
      const response = await fetch(path.startsWith('/') ? path : BASE + '/' + path, {credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(input ? 45000 : 20000), ...(input ? {method: 'POST', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify(input)} : {})});
      let data = null;
      try { data = await response.json(); } catch { /* reported below */ }
      if (!response.ok) throw new Error(data?.error || 'Request failed (' + response.status + ').');
      return data;
    }
    // What a session is to a project, kept a little while: the dock, the panel and the auto-open ask.
    const roles = new Map();
    function roleOf(sessionId, fresh) {
      const hit = roles.get(sessionId);
      if (hit && !fresh && Date.now() - hit.at < 15000) return hit.promise;
      const entry = {at: Date.now(), promise: null, settled: null};
      entry.promise = request('of?sessionId=' + encodeURIComponent(sessionId)).then((r) => { entry.settled = r; return r; }).catch(() => { roles.delete(sessionId); return {role: null, failed: true}; });
      roles.set(sessionId, entry);
      return entry.promise;
    }
    const ago = (value) => {
      const t = typeof value === 'number' ? value : Date.parse(value || '');
      if (!Number.isFinite(t)) return '';
      const s = Math.max(0, (Date.now() - t) / 1000);
      if (s < 60) return 'now';
      if (s < 3600) return Math.floor(s / 60) + 'm';
      if (s < 86400) return Math.floor(s / 3600) + 'h';
      return Math.floor(s / 86400) + 'd';
    };
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

    // ------------------------------------------------------------ icons
    function StateIcon({state}) {
      const p = {width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', className: 'vpt-ic', 'aria-hidden': true};
      if (state === 'working') return h('svg', {...p, className: 'vpt-ic vpt-spin'}, h('circle', {cx: 8, cy: 8, r: 6, stroke: 'rgba(128,128,128,.35)', strokeWidth: 2}), h('path', {d: 'M8 2a6 6 0 0 1 6 6', stroke: '#7f97ff', strokeWidth: 2, strokeLinecap: 'round'}));
      if (state === 'blocked') return h('svg', p, h('circle', {cx: 8, cy: 8, r: 6, stroke: '#f0b35a', strokeWidth: 1.6}), h('path', {d: 'M8 4.8v3.6M8 10.8v.2', stroke: '#f0b35a', strokeWidth: 1.8, strokeLinecap: 'round'}));
      if (state === 'failed') return h('svg', p, h('circle', {cx: 8, cy: 8, r: 6, stroke: '#ff8f80', strokeWidth: 1.6}), h('path', {d: 'M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4', stroke: '#ff8f80', strokeWidth: 1.6, strokeLinecap: 'round'}));
      if (state === 'done') return h('svg', p, h('circle', {cx: 8, cy: 8, r: 6, fill: 'rgba(110,200,140,.22)'}), h('path', {d: 'M5.3 8.2l1.9 1.9 3.6-3.8', stroke: '#7fd39a', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round'}));
      return h('svg', p, h('circle', {cx: 8, cy: 8, r: 6, stroke: 'rgba(160,160,170,.7)', strokeWidth: 1.5, strokeDasharray: '2 2.4'}));
    }
    function ContextIcon(props) {
      const size = props?.size ?? 16;
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true},
        h('path', {d: 'M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5zM13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13z'}));
    }
    function ClockIcon(props) {
      const size = props?.size ?? 16;
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', 'aria-hidden': true}, h('circle', {cx: 12, cy: 12, r: 8.5}), h('path', {d: 'M12 7.5V12l3 2'}));
    }
    function GuideIcon(props) {
      const size = props?.size ?? 16;
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', 'aria-hidden': true},
        h('path', {d: 'M5 6h14M5 12h9M5 18h12'}), h('circle', {cx: 19, cy: 12, r: 1.4}));
    }

    // ------------------------------------------------------------ the panel
    function NewThread({projectId, repo, onDone, onCancel}) {
      const [kind, setKind] = useState('code'), [prompt, setPrompt] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
      const [hostId, setHostId] = useState('cloud'), [folder, setFolder] = useState(''), [picking, setPicking] = useState(false);
      const {hosts} = useHosts(projectId, true);
      const host = (hosts || []).find((x) => x.id === hostId) || {id: 'cloud', kind: 'cloud', name: 'Cloud'};
      const pickHost = (x) => { setHostId(x.id); setPicking(false); if (x.kind === 'device') setFolder(tildeFolder(x, x.projectFolders?.[0]) || (kind === 'code' && repo ? '' : '~/')); };
      const start = async () => {
        if (!prompt.trim() || busy) return;
        setBusy(true); setError('');
        try { const r = await request('act', {action: 'thread.new', projectId, kind, prompt: prompt.trim(), ...(kind === 'code' && repo ? {repo} : {}), ...(host.id !== 'cloud' ? {host: host.id} : {}), ...(host.kind === 'device' && folder.trim() ? {folder: folder.trim()} : {})}); onDone(r.sessionId); }
        catch (e) { setError(e.message); setBusy(false); }
      };
      return h('div', {className: 'vpt-form', 'data-testid': 'vpt-new'},
        h('div', {className: 'vpt-seg', style: {margin: 0}, role: 'group', 'aria-label': 'Kind of thread'},
          h('button', {type: 'button', 'aria-pressed': kind === 'chat', onClick: () => setKind('chat')}, 'Chat'),
          h('button', {type: 'button', 'aria-pressed': kind === 'code', onClick: () => setKind('code')}, 'Code')),
        h('textarea', {'aria-label': 'What the thread should do', autoFocus: true, placeholder: kind === 'code' ? 'What should this code thread do' + (repo ? ' in ' + repo : '') + '?' : 'What should this chat look into?', value: prompt, onChange: (e) => setPrompt(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void start(); } }}),
        host.kind === 'device' ? h('input', {className: 'vpt-rename', 'aria-label': 'Folder on ' + host.name, 'data-testid': 'vpt-new-folder', placeholder: kind === 'code' && repo ? 'Folder (default: its clone under ~/Vertex)' : 'Folder on ' + host.name, value: folder, onChange: (e) => setFolder(e.target.value)}) : null,
        error ? h('div', {className: 'vpt-err', role: 'alert'}, error) : null,
        h('div', {className: 'vpt-bar'},
          h('span', {style: {position: 'relative'}},
            h('button', {type: 'button', className: 'vpt-btn vpt-runchip', 'data-testid': 'vpt-new-host', 'aria-haspopup': 'menu', 'aria-expanded': picking, onClick: () => setPicking(!picking), title: 'Where the thread runs'}, h(HostIcon, {kind: host.kind, size: 13}), ' ', host.name, ' \u25be'),
            picking ? h('div', {className: 'vpt-menu', role: 'menu', style: {left: 0, right: 'auto', top: 'auto', bottom: 34}},
              (hosts || [{id: 'cloud', kind: 'cloud', name: 'Cloud', online: true}]).map((x) => { const off = x.kind === 'device' && (!x.online || x.allowed === false);
                return h('button', {key: x.id, type: 'button', role: 'menuitemradio', 'aria-checked': x.id === host.id, disabled: off, className: 'vpt-mi', 'data-host': x.id, onClick: () => pickHost(x)},
                  h(HostIcon, {kind: x.kind, size: 14}), h('span', {className: 'vpt-grow'}, x.name), h('span', {className: 'vpt-meta'}, x.id === host.id ? '\u2713' : x.kind === 'device' ? (x.allowed === false ? 'off in settings' : x.online ? 'online' : 'offline') : '')); })) : null),
          h('span', {className: 'vpt-grow vpt-meta'}, 'Its turns are reported to the project chat.'),
          h('button', {type: 'button', className: 'vpt-btn', onClick: onCancel}, 'Cancel'),
          h('button', {type: 'button', className: 'vpt-btn vpt-primary', disabled: busy || !prompt.trim(), onClick: () => void start()}, busy ? 'Starting\u2026' : 'Start')));
    }
    // ------------------------------------------------------------ the Threads tab, as Claude's
    const FILTERS = [['all', 'All threads'], ['blocked', 'Waiting on you'], ['working', 'Working'], ['failed', 'Stopped on an error'], ['idle', 'Idle'], ['mine', 'Started by me'], ['scheduled', 'Scheduled runs'], ['code', 'Code'], ['chat', 'Chat']];
    const fits = (t, filter) => filter === 'all' ? true : filter === 'mine' ? t.startedBy === 'person' && !t.scheduledTask : filter === 'scheduled' ? Boolean(t.scheduledTask) : filter === 'code' || filter === 'chat' ? t.kind === filter : t.state === filter;
    // A small menu that closes on a click elsewhere or Escape.
    function useDismiss(open, close) {
      const ref = useRef(null);
      useEffect(() => {
        if (!open) return undefined;
        const down = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest?.('[data-menu-toggle]')) close(); };
        const key = (e) => { if (e.key === 'Escape') close(); };
        document.addEventListener('mousedown', down, true); document.addEventListener('keydown', key, true);
        return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true); };
      }, [open, close]);
      return ref;
    }
    const remindTimes = () => {
      const now = new Date();
      const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
      const week = new Date(now); week.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7)); week.setHours(9, 0, 0, 0);
      return [['In 1 hour', new Date(now.getTime() + 3600_000)], ['In 3 hours', new Date(now.getTime() + 3 * 3600_000)], ['Tomorrow, 9:00', tomorrow], ['Next Monday, 9:00', week]];
    };
    // Where a thread runs: a chip on its row, "Run on" in its menu and in New thread (his pick A).
    const HOST_ICON = {cloud: 'M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 9.1 4.5 4.5 0 0 0 7 18z', device: 'M4 5h16v10H4zM9 19h6M12 15v4', sandbox: 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10', ssh: 'M4 6l5 5-5 5M11 18h9'};
    function HostIcon({kind, size = 12}) {
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true}, h('path', {d: HOST_ICON[kind] || HOST_ICON.cloud}));
    }
    const hostsCache = new Map();
    function useHosts(projectId, on) {
      const [hosts, setHosts] = useState(hostsCache.get(projectId) || null), [error, setError] = useState('');
      useEffect(() => {
        if (!on || !projectId) return;
        let live = true;
        request('hosts?projectId=' + encodeURIComponent(projectId)).then((r) => { hostsCache.set(projectId, r.hosts); if (live) setHosts(r.hosts); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [projectId, on]);
      return {hosts, error};
    }
    const tildeFolder = (host, path) => host?.home && path && path.startsWith(host.home + '/') ? '~' + path.slice(host.home.length) : path;
    const folderFor = (host, t) => tildeFolder(host, host?.projectFolders?.[0]) || '~/Vertex/' + (t?.repo ? t.repo.split('/').pop() : 'thread');
    const sessionLink = (id) => location.origin + location.pathname + '?session=' + encodeURIComponent(id);
    function ThreadMenu({t, act, onRename, onClose, ctx, projectId}) {
      const [sub, setSub] = useState(null), [confirm, setConfirm] = useState(false), [folder, setFolder] = useState('');
      const {hosts, error: hostError} = useHosts(projectId, sub === 'host' || (typeof sub === 'string' && sub.startsWith('folder:')));
      const here = t.host || {kind: 'cloud', name: 'Cloud'};
      const isHere = (x) => x.kind === 'cloud' ? here.kind === 'cloud' : x.kind === 'device' ? here.kind === 'device' && here.deviceId === x.id : here.kind === x.kind;
      const ref = useDismiss(true, onClose);
      const item = (label, onClick, extra = {}) => h('button', {type: 'button', role: 'menuitem', className: 'vpt-mi' + (extra.danger ? ' danger' : ''), onClick: (e) => { e.stopPropagation(); onClick(); }, ...(extra.attrs || {})}, h('span', {className: 'vpt-grow'}, label), extra.more ? '\u203a' : null);
      const run = (action, body) => { onClose(); void act(action, body); };
      return h('div', {ref, className: 'vpt-menu', role: 'menu', 'data-testid': 'vpt-menu', onClick: (e) => e.stopPropagation()},
        sub === 'host' ? [
          h('button', {key: 'b', type: 'button', className: 'vpt-mi vpt-mi-h', onClick: () => setSub(null)}, '\u2039 Run on'),
          !hosts ? h('div', {key: 'l', className: 'vpt-mi vpt-mi-h'}, hostError || 'Loading\u2026') : null,
          ...(hosts || []).map((x) => {
            const cur = isHere(x), off = x.kind === 'device' && (!x.online || x.allowed === false), sbx = x.kind === 'sandbox' && !cur;
            const note = cur ? '\u2713' : x.kind === 'device' ? (x.allowed === false ? 'off in settings' : x.online ? 'online' : 'offline') : sbx ? 'new threads only' : '';
            return h('button', {key: x.id, type: 'button', role: 'menuitemradio', 'aria-checked': cur, disabled: cur || off || sbx, className: 'vpt-mi', 'data-host': x.id, title: x.detail || '',
              onClick: (e) => { e.stopPropagation(); if (x.kind === 'cloud') run('thread.move', {sessionId: t.id, to: 'cloud'}); else { setFolder(folderFor(x, t)); setSub('folder:' + x.id); } }},
              h(HostIcon, {kind: x.kind, size: 14}), h('span', {className: 'vpt-grow'}, x.name),
              h('span', {className: 'vpt-meta'}, x.kind === 'device' && !cur ? h('span', {className: 'vpt-dot' + (x.online && x.allowed !== false ? ' on' : '')}) : null, note));
          }),
          h('div', {key: 'n', className: 'vpt-meta', style: {padding: '6px 9px 4px', maxWidth: 230, whiteSpace: 'normal'}}, 'Moving keeps the conversation; its branch and changes go with it.'),
        ] : typeof sub === 'string' && sub.startsWith('folder:') ? (() => {
          const x = (hosts || []).find((y) => 'folder:' + y.id === sub);
          return [
            h('button', {key: 'b', type: 'button', className: 'vpt-mi vpt-mi-h', onClick: () => setSub('host')}, '\u2039 Folder on ' + (x?.name || 'the computer')),
            h('form', {key: 'f', style: {padding: '4px 6px 6px', display: 'flex', flexDirection: 'column', gap: 6}, onSubmit: (e) => { e.preventDefault(); if (x && folder.trim()) run('thread.move', {sessionId: t.id, to: x.id, folder: folder.trim()}); }},
              h('input', {className: 'vpt-rename', autoFocus: true, 'aria-label': 'Folder', 'data-testid': 'vpt-move-folder', value: folder, onChange: (e) => setFolder(e.target.value), onKeyDown: (e) => e.stopPropagation()}),
              h('button', {type: 'submit', className: 'vpt-btn vpt-primary', 'data-testid': 'vpt-move-go', disabled: !folder.trim()}, 'Move to ' + (x?.name || 'the computer'))),
          ];
        })() : sub === 'remind' ? [
          h('button', {key: 'b', type: 'button', className: 'vpt-mi vpt-mi-h', onClick: () => setSub(null)}, '\u2039 Add a reminder'),
          ...remindTimes().map(([label, at]) => h('button', {key: label, type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => run('thread.remind', {sessionId: t.id, at: at.toISOString()})}, label)),
          t.remindAt ? h('button', {key: 'x', type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => run('thread.remind', {sessionId: t.id, at: null})}, 'Remove the reminder') : null,
        ] : [
          item('Open in the main view', () => { onClose(); ctx.uiWorkspace.openSession(t.id); }, {attrs: {key: 'o'}}),
          item('Open in new window', () => { onClose(); window.open(sessionLink(t.id), '_blank', 'noopener'); }, {attrs: {key: 'w'}}),
          item('Copy link', () => { onClose(); void navigator.clipboard?.writeText(sessionLink(t.id)); }, {attrs: {key: 'l'}}),
          h('div', {key: 's1', className: 'vpt-sep'}),
          item('Rename', () => { onClose(); onRename(); }, {attrs: {key: 'r'}}),
          item(t.pinnedAt ? 'Unpin' : 'Pin', () => run('thread.pin', {sessionId: t.id, pinned: !t.pinnedAt}), {attrs: {key: 'p'}}),
          item(t.remindAt ? 'Reminder: ' + new Date(t.remindAt).toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'}) : 'Add a reminder', () => setSub('remind'), {more: true, attrs: {key: 'm'}}),
          item(h('span', {className: 'vpt-runon'}, 'Run on ', h('span', {className: 'vpt-meta'}, here.name)), () => setSub('host'), {more: true, attrs: {key: 'h', 'data-testid': 'vpt-runon'}}),
          item(t.state === 'done' ? 'Open again' : 'Resolve', () => run('thread.resolve', {sessionId: t.id, resolved: t.state !== 'done'}), {attrs: {key: 'v'}}),
          h('div', {key: 's2', className: 'vpt-sep'}),
          item('Remove from project', () => run('thread.detach', {sessionId: t.id}), {attrs: {key: 'x', 'data-testid': 'vpt-detach', title: 'It stays a code session of its own, outside the project'}}),
          item(confirm ? 'Delete this thread?' : 'Delete', () => { if (confirm) run('thread.delete', {sessionId: t.id}); else setConfirm(true); }, {danger: true, attrs: {key: 'd', 'data-testid': 'vpt-delete'}}),
        ]);
    }
    function ThreadRow({thread: t, current, open, act, ctx, projectId}) {
      const [menu, setMenu] = useState(false), [renaming, setRenaming] = useState(false), [name, setName] = useState(t.title);
      const tone = t.state === 'blocked' ? ' amber' : t.state === 'failed' ? ' red' : '';
      const close = useCallback(() => setMenu(false), []);
      const save = () => { setRenaming(false); if (name.trim() && name.trim() !== t.title) void act('thread.rename', {sessionId: t.id, title: name.trim()}); };
      return h('div', {className: 'vpt-row' + (menu ? ' menu' : ''), role: 'button', tabIndex: 0, 'aria-current': current, 'data-thread': t.id, onClick: () => { if (!renaming) open(t.id); }, onKeyDown: (e) => { if (e.key === 'Enter' && !renaming && e.target === e.currentTarget) open(t.id); },
        onContextMenu: (e) => { e.preventDefault(); setMenu(true); }},
        h(StateIcon, {state: t.state}),
        h('div', {className: 'vpt-main'},
          h('div', {className: 'vpt-t'},
            renaming ? h('input', {className: 'vpt-rename', autoFocus: true, value: name, 'aria-label': 'Thread name', onClick: (e) => e.stopPropagation(), onChange: (e) => setName(e.target.value), onBlur: save,
              onKeyDown: (e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') { setName(t.title); setRenaming(false); } }})
              : h('b', {title: t.title}, t.pinnedAt ? h('span', {className: 'vpt-pin', 'aria-label': 'pinned'}, h(Glyph, {d: 'M8 2.5v6M5 8.5h6M8 8.5V14M5.5 2.5h5'})) : null, t.title),
            h('span', {className: 'vpt-ago'}, ago(t.updatedAt))),
          t.status ? h('div', {className: 'vpt-st' + tone}, t.status) : null,
          h('div', {className: 'vpt-chips'},
            h('span', {className: 'vpt-chip vpt-host ' + (t.host?.kind || 'cloud'), 'data-testid': 'vpt-host', title: t.host?.path ? t.host.name + ': ' + t.host.path : 'Runs on ' + (t.host?.name || 'Cloud')}, h(HostIcon, {kind: t.host?.kind || 'cloud'}), ' ', t.host?.name || 'Cloud'),
            t.host?.move?.state === 'running' ? h('span', {className: 'vpt-chip vpt-moving', 'data-testid': 'vpt-moving', role: 'status'}, 'Moving\u2026 ' + (t.host.move.step || '')) : null,
            t.host?.move?.state === 'failed' ? h('span', {className: 'vpt-chip vpt-movefail', 'data-testid': 'vpt-move-failed', role: 'alert', title: t.host.move.error}, 'Move failed: ' + (t.host.move.error.length > 140 ? t.host.move.error.slice(0, 139) + '\u2026' : t.host.move.error)) : null,
            t.progress ? h('span', {className: 'vpt-chip', title: 'Steps done'}, t.progress.done + '/' + t.progress.total) : null,
            t.scheduledTask ? h('span', {className: 'vpt-chip', title: 'A run of a scheduled task'}, t.scheduledTask) : null,
            t.kind === 'code' ? h('span', {className: 'vpt-chip'}, t.repo ? t.repo.split('/').pop() : 'code') : null,
            t.remindAt ? h('span', {className: 'vpt-chip', title: 'Reminder'}, 'Reminder ' + new Date(t.remindAt).toLocaleString([], {weekday: 'short', hour: '2-digit', minute: '2-digit'})) : null,
            (t.pullRequests || []).slice(-3).map((pr) => h('a', {key: pr.url, className: 'vpt-chip pr', href: pr.url, target: '_blank', rel: 'noopener noreferrer', onClick: (e) => e.stopPropagation()}, '#' + pr.number)))),
        h('button', {type: 'button', 'data-menu-toggle': '', className: 'vpt-icon vpt-dots', 'aria-label': 'Thread menu', 'aria-haspopup': 'menu', 'aria-expanded': menu, title: 'More', onClick: (e) => { e.stopPropagation(); setMenu(!menu); }}, h(Glyph, {d: 'M3.5 8h.01M8 8h.01M12.5 8h.01', wide: true})),
        menu ? h(ThreadMenu, {t, act, ctx, projectId, onClose: close, onRename: () => { setName(t.title); setRenaming(true); }}) : null);
    }
    function ArtifactsRow({files, projectId}) {
      const [open, setOpen] = useState(true);
      const outputs = (files || []).filter((f) => f.kind !== 'knowledge');
      if (!outputs.length) return null;
      const show = (f) => { if (typeof window.__vxOpenArtifact === 'function' && window.__vxOpenArtifact({projectId, id: f.id, file: f}) !== false) return; if (f.downloadUrl) window.open(f.downloadUrl, '_blank', 'noopener'); };
      return h('div', {'data-testid': 'vpt-artifacts'},
        h('button', {type: 'button', className: 'vpt-group vpt-fold', 'aria-expanded': open, onClick: () => setOpen(!open)}, 'Artifacts ', h('span', {className: 'vpt-caret' + (open ? ' open' : '')}, '\u203a')),
        open ? h('div', {className: 'vpt-strip'}, outputs.slice(0, 12).map((f) => h('button', {key: f.id, type: 'button', className: 'vpt-art', title: f.title, onClick: () => show(f)},
          h('span', {className: 'vpt-ext'}, (f.filename?.split('.').pop() || 'file').slice(0, 4).toUpperCase()), h('b', null, f.title), h('span', {className: 'vpt-meta'}, ago(f.updatedAt))))) : null);
    }
    function ThreadsList({data, files, sessionId, open, act, projectId, ctx, reload}) {
      const [adding, setAdding] = useState(false), [query, setQuery] = useState(''), [filter, setFilter] = useState('all'), [filtering, setFiltering] = useState(false);
      const [resolved, setResolved] = useState(false), [workingOpen, setWorkingOpen] = useState(true);
      const closeFilter = useCallback(() => setFiltering(false), []);
      const filterRef = useDismiss(filtering, closeFilter);
      const words = query.trim().toLowerCase();
      const all = (data.threads || []).filter((t) => fits(t, filter) && (!words || (t.title + ' ' + (t.status || '') + ' ' + (t.repo || '')).toLowerCase().includes(words)));
      const done = all.filter((t) => t.state === 'done');
      const live = all.filter((t) => t.state !== 'done');
      const row = (t) => h(ThreadRow, {key: t.id, thread: t, current: t.id === sessionId, open, act, ctx, projectId});
      const group = (key, label, list, extra = {}) => list.length ? h('section', {key, 'data-group': key},
        extra.fold ? h('button', {type: 'button', className: 'vpt-group vpt-fold', 'aria-expanded': extra.open, onClick: extra.toggle}, label + ' \u00b7 ' + list.length + ' ', h('span', {className: 'vpt-caret' + (extra.open ? ' open' : '')}, '\u203a'))
          : h('div', {className: 'vpt-group' + (key === 'blocked' ? ' amber' : '')}, label + ' \u00b7 ' + list.length),
        extra.fold && !extra.open ? null : list.map(row)) : null;
      const toolbar = h('div', {className: 'vpt-tools-bar'},
        h('div', {className: 'vpt-search'}, h(Glyph, {d: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.6 10.6L14 14'}),
          h('input', {type: 'search', placeholder: 'Search threads', 'aria-label': 'Search threads', value: query, onChange: (e) => setQuery(e.target.value)})),
        h('div', {ref: filterRef, style: {position: 'relative'}},
          h('button', {type: 'button', className: 'vpt-icon' + (filter !== 'all' ? ' on' : ''), 'aria-label': 'Filter threads', title: 'Filter', 'aria-expanded': filtering, onClick: () => setFiltering(!filtering)}, h(Glyph, {d: 'M2.5 4h11M4.5 8h7M6.5 12h3'})),
          filtering ? h('div', {className: 'vpt-menu', role: 'menu', style: {right: 0, left: 'auto', top: 30}}, FILTERS.map(([id, label]) => h('button', {key: id, type: 'button', role: 'menuitemradio', 'aria-checked': filter === id, className: 'vpt-mi', onClick: () => { setFilter(id); setFiltering(false); }},
            h('span', {className: 'vpt-grow'}, label), filter === id ? '\u2713' : null))) : null),
        h(PinButton, {project: data.project, reload}),
        h('button', {type: 'button', className: 'vpt-icon', 'aria-label': 'New thread', title: 'New thread', onClick: () => setAdding(true)}, h(Glyph, {d: 'M8 3v10M3 8h10'})));
      if (resolved) return h('div', null, toolbar,
        h('button', {type: 'button', className: 'vpt-group vpt-fold', onClick: () => setResolved(false)}, '\u2039 Resolved \u00b7 ' + done.length),
        done.length ? done.map(row) : h('div', {className: 'vpt-empty'}, 'No resolved thread' + (words || filter !== 'all' ? ' matches.' : ' yet.')));
      const pinned = live.filter((t) => t.pinnedAt).sort((a, b) => b.pinnedAt.localeCompare(a.pinnedAt));
      const rest = live.filter((t) => !t.pinnedAt);
      return h('div', null, toolbar,
        adding ? h(NewThread, {projectId, repo: data.project.repo, onCancel: () => setAdding(false), onDone: (id) => { setAdding(false); open(id); }}) : null,
        words || filter !== 'all' ? null : h(ArtifactsRow, {files, projectId}),
        !(data.threads || []).length ? h('div', {className: 'vpt-empty'}, 'No thread yet. Ask in the project chat and the coordinator starts one, or start one with +.')
          : !all.length ? h('div', {className: 'vpt-empty'}, 'No thread matches.') : null,
        group('pinned', 'Pinned', pinned),
        group('blocked', 'Waiting on you', rest.filter((t) => t.state === 'blocked')),
        group('working', 'Working', rest.filter((t) => t.state === 'working'), {fold: true, open: workingOpen, toggle: () => setWorkingOpen(!workingOpen)}),
        group('failed', 'Stopped on an error', rest.filter((t) => t.state === 'failed')),
        group('idle', 'Idle', rest.filter((t) => t.state === 'idle')),
        done.length ? h('button', {type: 'button', className: 'vpt-group vpt-fold vpt-resolved', 'data-testid': 'vpt-resolved', onClick: () => setResolved(true)}, 'Resolved \u00b7 ' + done.length + ' ', h('span', {className: 'vpt-caret'}, '\u203a')) : null);
    }
    // ------------------------------------------------------------ the Context tab
    // Pin or unpin the project in the sidebar's Pinned list (project-memory's project.pin).
    function PinButton({project, reload, label}) {
      const [busy, setBusy] = useState(false), [error, setError] = useState('');
      const on = !!project.pinnedAt;
      const toggle = async () => {
        setBusy(true); setError('');
        try { await request('/api/project-memory/act', {action: 'project.pin', projectId: project.id, pinned: !on}); window.dispatchEvent(new Event('vx-projects-changed')); await reload(); }
        catch (e) { setError(e.message); } finally { setBusy(false); }
      };
      return h('button', {type: 'button', className: label ? 'vpt-btn' : 'vpt-icon', 'data-testid': 'vpt-pin', 'aria-pressed': on, disabled: busy, title: error || (on ? 'Unpin from the sidebar' : 'Pin to the sidebar'), 'aria-label': on ? 'Unpin from the sidebar' : 'Pin to the sidebar', onClick: () => void toggle()},
        h('svg', {width: 15, height: 15, viewBox: '0 0 24 24', fill: on ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true, style: {verticalAlign: '-2px'}}, h('path', {d: 'M9 4h6l-1 6 3 3v2H7v-2l3-3z'}), h('path', {d: 'M12 15v5', fill: 'none'})),
        label ? ' ' + (on ? 'Unpin from the sidebar' : 'Pin to the sidebar') : null);
    }
    // As Claude's Context tab: "All files" with add, search and sort; the Instructions card; Pinned
    // (the files every chat and thread of the project reads, a file dropped here joins them); then
    // Name / Edited: the linked repositories and folders, the memory, and the project's files.
    const agoLong = (value) => { const a = ago(value); return !a ? '' : a === 'now' ? 'just now' : a + ' ago'; };
    function CtxIcon({kind}) {
      const p = {width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: 'vpt-cx-ic' + (kind === 'linked' ? ' linked' : '')};
      if (kind === 'linked') return h('svg', p, h('path', {d: 'M3.5 7.5A2 2 0 0 1 5.5 5.5h3.6l2 2h7.4a2 2 0 0 1 2 2v2.5'}), h('path', {d: 'M3.5 7.5v9a2 2 0 0 0 2 2h5'}), h('path', {d: 'M15.2 15.4l-1 1a1.9 1.9 0 0 0 2.7 2.7l1-1M17.8 16.6l1-1a1.9 1.9 0 0 0-2.7-2.7l-1 1M15.6 17.4l1.8-1.8'}));
      if (kind === 'memory') return h('svg', p, h('path', {d: 'M12 4.5a4.5 4.5 0 0 0-4.5 4.5c0 1.6.8 2.7 1.7 3.6.6.6.8 1.2.8 2v.9h4v-.9c0-.8.2-1.4.8-2 .9-.9 1.7-2 1.7-3.6A4.5 4.5 0 0 0 12 4.5zM10 19h4'}));
      if (kind === 'file') return h('svg', p, h('path', {d: 'M7 3.5h6.5L18 8v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z'}), h('path', {d: 'M13.5 3.5V8H18'}));
      return h('svg', p, h('path', {d: 'M3.5 7.5A2 2 0 0 1 5.5 5.5h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z'}));
    }
    const CTX_CSS = '.vpt-cx{display:flex;flex-direction:column;min-height:100%}.vpt-cx-bar{display:flex;align-items:center;gap:4px;padding:8px 10px 8px 14px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));font-size:13.5px}.vpt-cx-bar b{font-weight:500;flex:1}.vpt-cx-bar input{flex:1;min-width:0;border:0;background:none;color:inherit;font:inherit;outline:none}'
      + '.vpt-cx-in{padding:12px 14px 20px}.vpt-cx-ins{display:block;width:100%;text-align:left;border:0;cursor:pointer;font:inherit;color:inherit;padding:10px 10px 0;border-radius:14px;background:rgba(128,128,128,.1)}.vpt-cx-ins>div{background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));border-bottom:0;border-radius:10px 10px 0 0;padding:12px 14px 14px}.vpt-cx-ins b{display:block;font-weight:500;font-size:14px;margin-bottom:4px}.vpt-cx-ins span{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:13px;color:var(--dsw-alias-label-secondary,#777);white-space:pre-wrap}'
      + '.vpt-cx-h{font-size:12.5px;color:var(--dsw-alias-label-secondary,#777);margin:16px 0 8px}.vpt-cx-drop{border:1.5px dashed var(--dsw-alias-border-l2,rgba(128,128,128,.35));border-radius:12px;min-height:56px;display:flex;flex-direction:column;justify-content:center}.vpt-cx-drop.over{border-color:#2f6fe4;background:rgba(47,111,228,.06)}.vpt-cx-drop>.vpt-meta{text-align:center;padding:16px;font-size:13px}.vpt-cx-drop .vpt-cx-row{border-bottom:0}'
      + '.vpt-cx-cols{display:flex;justify-content:space-between;font-size:12.5px;color:var(--dsw-alias-label-secondary,#777);padding:16px 2px 8px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2))}.vpt-cx-cols button{border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:0}'
      + '.vpt-cx-row{display:flex;align-items:center;gap:12px;padding:10px 4px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.14));min-width:0;position:relative}.vpt-cx-row[draggable=true]{cursor:grab}.vpt-cx-row:hover{background:rgba(128,128,128,.05)}.vpt-cx-ic{flex:none;color:var(--dsw-alias-label-secondary,#777)}.vpt-cx-ic.linked{color:#2f6fe4}'
      + '.vpt-cx-main{flex:1;min-width:0}.vpt-cx-name{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:14px}.vpt-cx-name>a,.vpt-cx-name>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit;text-decoration:none}.vpt-cx-name>a:hover{text-decoration:underline}.vpt-cx-name i{font-style:normal;font-size:12px;color:var(--dsw-alias-label-secondary,#888);flex:none}.vpt-cx-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary,#888)}.vpt-cx-when{flex:none;font-size:12.5px;color:var(--dsw-alias-label-secondary,#888);min-width:56px;text-align:right}'
      + '.vpt-cx-acts{display:none;gap:2px;flex:none}.vpt-cx-row:hover .vpt-cx-acts,.vpt-cx-row:focus-within .vpt-cx-acts{display:flex}.vpt-cx-row:hover .vpt-cx-when{display:none}';
    function ContextBody(props) {
      const {ctx} = props;
      const {who, projectId} = useProjectOf(props);
      const [o, setO] = useState(null), [files, setFiles] = useState(null), [settings, setSettings] = useState(null), [error, setError] = useState('');
      const [query, setQuery] = useState(null), [byName, setByName] = useState(false), [over, setOver] = useState(false), [busy, setBusy] = useState('');
      const reloadRef = useRef(() => Promise.resolve());
      const picker = useRef(null);
      useEffect(() => {
        if (!projectId) return undefined;
        let alive = true;
        const load = reloadRef.current = () => Promise.all([request('/api/project-memory/overview?projectId=' + encodeURIComponent(projectId)), request('/api/project-memory/files?projectId=' + encodeURIComponent(projectId)).catch(() => ({files: []}))])
          .then(([a, b]) => { if (alive) { setO(a); setFiles(b.files || []); setError(''); } }).catch((e) => { if (alive) setError(e.message); });
        void load();
        // The linked folders and repositories (project settings), read once: they change in Settings.
        request('/api/project-settings/state?projectId=' + encodeURIComponent(projectId)).then((d) => { if (alive) setSettings(d?.settings || null); }).catch(() => {});
        const timer = setInterval(() => { if (!document.hidden) void load(); }, 30000);
        return () => { alive = false; clearInterval(timer); };
      }, [projectId]);
      const memoryAct = async (label, body) => {
        setBusy(label);
        try { await request('/api/project-memory/act', {projectId, ...body}); await reloadRef.current(); setError(''); } catch (e) { setError(e.message); } finally { setBusy(''); }
      };
      const pin = (f, on) => memoryAct(f.id, {action: 'knowledge.context', id: f.id, revision: f.revision, inContext: on});
      const upload = async (list) => {
        for (const file of [...list].slice(0, 10)) {
          if (file.size > 8 * 1024 * 1024) { setError(file.name + ' is over 8 MB.'); continue; }
          const data = await new Promise((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result).split(',')[1] || ''); r.onerror = () => fail(r.error); r.readAsDataURL(file); });
          await memoryAct('upload', {action: 'knowledge.upload', file: {name: file.name, mime: file.type || 'application/octet-stream', data}});
        }
      };
      const remove = (f) => memoryAct(f.id, {action: 'artifact.remove', id: f.id, revision: f.revision});
      const iconBtn = (label, d, onClick, extra = {}) => h('button', {type: 'button', className: 'vpt-icon', 'aria-label': label, title: label, onClick, ...extra}, h(Glyph, {d}));
      let body;
      if (!who) body = h('div', {className: 'vpt-empty'}, 'Loading…');
      else if (!projectId) body = h('div', {className: 'vpt-empty'}, 'This chat is not part of a project.');
      else if (!o) body = error ? h('div', {className: 'vpt-err'}, error) : h('div', {className: 'vpt-empty'}, 'Loading…');
      else {
        const p = o.project, q = (query || '').trim().toLowerCase();
        const match = (text) => !q || String(text || '').toLowerCase().includes(q);
        const all = (files || []).filter((f) => match(f.title) || match(f.filename));
        const pinned = all.filter((f) => f.inContext);
        const rest = all.filter((f) => !f.inContext).sort((x, y) => byName ? String(x.title).localeCompare(String(y.title)) : Date.parse(y.updatedAt || 0) - Date.parse(x.updatedAt || 0));
        const linked = [
          ...(p.repo ? [{key: 'repo', name: p.repo, chip: 'GitHub', sub: 'Linked repository', href: 'https://github.com/' + p.repo}] : []),
          ...((settings?.repos || []).filter((r) => r && r !== p.repo).map((r) => ({key: 'repo:' + r, name: r, chip: 'GitHub', sub: 'Linked repository', href: 'https://github.com/' + r}))),
          ...((settings?.computer?.folders || []).map((f) => ({key: 'dir:' + f.deviceId + f.path, name: String(f.path).split('/').filter(Boolean).pop() || f.path, chip: f.deviceName || 'Computer', sub: 'Linked folder', title: f.path}))),
        ].filter((l) => match(l.name));
        const fileRow = (f, inPinned) => h('div', {key: f.id, className: 'vpt-cx-row', 'data-testid': 'vpt-cx-file', draggable: !inPinned && f.readable ? 'true' : undefined,
          onDragStart: (e) => { e.dataTransfer.setData('text/x-vx-file', f.id); e.dataTransfer.effectAllowed = 'move'; }},
          h(CtxIcon, {kind: 'file'}),
          h('div', {className: 'vpt-cx-main'},
            h('div', {className: 'vpt-cx-name'}, f.downloadUrl ? h('a', {href: f.downloadUrl, title: f.title}, f.title) : h('span', {title: f.title}, f.title)),
            h('div', {className: 'vpt-cx-sub'}, f.kind === 'knowledge' ? (f.filename?.split('.').pop() || 'File').toUpperCase() + ' file' : 'Saved by a thread' + (f.kind ? ' · ' + f.kind : ''))),
          h('span', {className: 'vpt-cx-when'}, agoLong(f.updatedAt)),
          h('span', {className: 'vpt-cx-acts'},
            f.readable ? iconBtn(f.inContext ? 'Unpin' : 'Pin: every chat reads it', 'M9.5 2.5h5M10.5 2.5v4.2l-2.8 3.1h8.6l-2.8-3.1V2.5M12 9.8v4.7', () => pin(f, !f.inContext), {disabled: busy === f.id, 'aria-pressed': f.inContext}) : null,
            iconBtn('Remove from the project', 'M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.6 8.5h4.8l.6-8.5', () => { if (window.confirm('Remove ' + f.title + ' from the project?')) void remove(f); }, {disabled: busy === f.id})));
        body = h('div', {className: 'vpt-cx', 'data-testid': 'vpt-context'},
          h('div', {className: 'vpt-cx-bar'},
            query === null ? h('b', null, 'All files') : h('input', {autoFocus: true, value: query, placeholder: 'Search files', 'aria-label': 'Search files', onChange: (e) => setQuery(e.target.value), onKeyDown: (e) => { if (e.key === 'Escape') setQuery(null); }}),
            iconBtn('Add files', 'M8 3v10M3 8h10', () => picker.current?.click(), {disabled: busy === 'upload', 'data-testid': 'vpt-cx-add'}),
            iconBtn(query === null ? 'Search files' : 'Close the search', query === null ? 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.6 10.6L14 14' : 'M4 4l8 8M12 4l-8 8', () => setQuery(query === null ? '' : null)),
            iconBtn(byName ? 'Sort by last edited' : 'Sort by name', 'M3 4.5h10M5 8h6M7 11.5h2', () => setByName(!byName)),
            h('input', {ref: picker, type: 'file', multiple: true, hidden: true, onChange: (e) => { void upload(e.target.files); e.target.value = ''; }})),
          h('div', {className: 'vpt-cx-in',
            onDragOver: (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); },
            onDrop: (e) => { if (e.dataTransfer.files?.length) { e.preventDefault(); void upload(e.dataTransfer.files); } }},
            error ? h('div', {className: 'vpt-err', role: 'alert'}, error) : null,
            h('button', {type: 'button', className: 'vpt-cx-ins', 'data-testid': 'vpt-cx-instructions', onClick: () => openProjectPage(ctx, projectId)},
              h('div', null, h('b', null, 'Instructions'), h('span', null, p.instructions ? String(p.instructions).slice(0, 600) : 'Tell the project chat and its threads how to work in this project.'))),
            h('div', {className: 'vpt-cx-h'}, 'Pinned'),
            h('div', {className: 'vpt-cx-drop' + (over ? ' over' : ''), 'data-testid': 'vpt-cx-pinned',
              onDragOver: (e) => { if ([...e.dataTransfer.types].some((t) => t === 'text/x-vx-file' || t === 'Files')) { e.preventDefault(); setOver(true); } },
              onDragLeave: () => setOver(false),
              onDrop: (e) => {
                setOver(false);
                const id = e.dataTransfer.getData('text/x-vx-file');
                if (id) { e.preventDefault(); e.stopPropagation(); const f = (files || []).find((x) => x.id === id); if (f) void pin(f, true); }
              }},
              pinned.length ? pinned.map((f) => fileRow(f, true)) : h('div', {className: 'vpt-meta'}, 'Drag a file here to pin it')),
            h('div', {className: 'vpt-cx-cols'}, h('span', null, 'Name'), h('button', {type: 'button', onClick: () => setByName(!byName)}, byName ? 'Name ↓' : 'Edited ↓')),
            ...linked.map((l) => h('div', {key: l.key, className: 'vpt-cx-row', 'data-testid': 'vpt-cx-linked'},
              h(CtxIcon, {kind: 'linked'}),
              h('div', {className: 'vpt-cx-main'},
                h('div', {className: 'vpt-cx-name'}, l.href ? h('a', {href: l.href, target: '_blank', rel: 'noopener noreferrer', title: l.title || l.name}, l.name) : h('span', {title: l.title || l.name}, l.name), h('i', null, l.chip)),
                h('div', {className: 'vpt-cx-sub'}, l.sub)))),
            match('memory') || !q ? h('div', {className: 'vpt-cx-row', 'data-testid': 'vpt-cx-memory', role: 'button', tabIndex: 0, style: {cursor: 'pointer'},
              onClick: () => (typeof window.__vxProjectSettings === 'function' ? window.__vxProjectSettings(projectId, 'memory') : openProjectPage(ctx, projectId)),
              onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.click(); }},
              h(CtxIcon, {kind: 'memory'}),
              h('div', {className: 'vpt-cx-main'},
                h('div', {className: 'vpt-cx-name'}, h('span', null, 'Memory')),
                h('div', {className: 'vpt-cx-sub'}, plural(o.counts?.memories ?? 0, 'memory', 'memories') + ' kept' + (o.counts?.review ? ', ' + o.counts.review + ' to review' : '')))) : null,
            ...rest.map((f) => fileRow(f, false)),
            !all.length && !linked.length ? h('div', {className: 'vpt-meta', style: {padding: '14px 4px'}}, q ? 'No file matches.' : 'No files yet. Add one with +, or drop it here.') : null));
      }
      return h('div', {className: 'vpt', 'data-testid': 'project-context'}, h('style', null, CSS + CTX_CSS), body.props?.className === 'vpt-cx' ? body : h('div', {className: 'vpt-in'}, body));
    }
    // ------------------------------------------------------------ the Scheduled tasks tab
    const KIND_LABEL = {hourly: 'Every hour', daily: 'Every day', weekdays: 'Weekdays', weekly: 'Every week', monthly: 'Every month', once: 'Once'};
    function ScheduledBody(props) {
      const {ctx} = props;
      const {who, projectId} = useProjectOf(props);
      const [d, setD] = useState(null), [error, setError] = useState(''), [adding, setAdding] = useState(false), [deleting, setDeleting] = useState(null);
      const zone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
      const [form, setForm] = useState({name: '', prompt: '', kind: 'daily', time: '09:00', minute: '0', weekday: '1', day: '1', date: (() => { const x = new Date(Date.now() + 86400000); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); })()});
      const load = useCallback(async () => { if (!projectId) return; try { setD(await request('scheduled?projectId=' + encodeURIComponent(projectId))); setError(''); } catch (e) { setError(e.message); } }, [projectId]);
      useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 10000); return () => clearInterval(t); }, [load]);
      const act = async (action, body) => { try { await request('act', {action, projectId, ...body}); await load(); return true; } catch (e) { setError(e.message); return false; } };
      const schedule = () => {
        const f = form, base = {kind: f.kind, timeZone: zone};
        if (f.kind === 'hourly') return {...base, minute: Number(f.minute) || 0};
        if (f.kind === 'weekly') return {...base, time: f.time, weekdays: [Number(f.weekday)]};
        if (f.kind === 'monthly') return {...base, time: f.time, day: Number(f.day)};
        if (f.kind === 'once') return {...base, time: f.time, date: f.date};
        return {...base, time: f.time};
      };
      const create = async () => { if (await act('schedule.create', {name: form.name.trim(), prompt: form.prompt.trim(), schedule: schedule()})) { setAdding(false); setForm({...form, name: '', prompt: ''}); } };
      const set = (k) => (e) => setForm({...form, [k]: e.target.value});
      let body;
      if (!who) body = h('div', {className: 'vpt-empty'}, 'Loading\u2026');
      else if (!projectId) body = h('div', {className: 'vpt-empty'}, 'This chat is not part of a project.');
      else if (!d) body = error ? h('div', {className: 'vpt-err'}, error) : h('div', {className: 'vpt-empty'}, 'Loading\u2026');
      else if (!d.available) body = h('div', {className: 'vpt-empty'}, 'Scheduled tasks need Automations, which is off on this harness.');
      else body = h('div', {'data-testid': 'vpt-scheduled'},
        h('div', {className: 'vpt-head'}, h('h2', null, 'Scheduled tasks'), adding ? null : h('button', {type: 'button', className: 'vpt-btn', onClick: () => setAdding(true)}, '+ New')),
        error ? h('div', {className: 'vpt-err', role: 'alert'}, error) : null,
        adding ? h('div', {className: 'vpt-form'},
          h('input', {placeholder: 'Name, like "Weekly dependency check"', 'aria-label': 'Name', value: form.name, onChange: set('name')}),
          h('textarea', {placeholder: 'What each run should do. Each run is a new thread of the project and reports to the project chat.', 'aria-label': 'Instructions', value: form.prompt, onChange: set('prompt')}),
          h('div', {className: 'vpt-bar', style: {flexWrap: 'wrap'}},
            h('select', {'aria-label': 'How often', value: form.kind, onChange: set('kind')}, Object.entries(KIND_LABEL).map(([k, l]) => h('option', {key: k, value: k}, l))),
            form.kind === 'hourly' ? h('input', {type: 'number', min: 0, max: 59, 'aria-label': 'Minute', value: form.minute, onChange: set('minute'), style: {width: 70}}) : h('input', {type: 'time', 'aria-label': 'Time', value: form.time, onChange: set('time'), style: {width: 110}}),
            form.kind === 'weekly' ? h('select', {'aria-label': 'Day', value: form.weekday, onChange: set('weekday')}, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((n, i) => h('option', {key: n, value: String(i + 1)}, n))) : null,
            form.kind === 'monthly' ? h('input', {type: 'number', min: 1, max: 31, 'aria-label': 'Day of the month', value: form.day, onChange: set('day'), style: {width: 70}}) : null,
            form.kind === 'once' ? h('input', {type: 'date', 'aria-label': 'Date', value: form.date, onChange: set('date')}) : null),
          h('div', {className: 'vpt-bar'}, h('span', {className: 'vpt-grow vpt-meta'}, zone),
            h('button', {type: 'button', className: 'vpt-btn', onClick: () => setAdding(false)}, 'Cancel'),
            h('button', {type: 'button', className: 'vpt-btn vpt-primary', disabled: !form.name.trim() || !form.prompt.trim(), onClick: () => void create()}, 'Schedule'))) : null,
        !d.tasks.length && !adding ? h('div', {className: 'vpt-empty'}, 'No scheduled task. Ask the coordinator ("every Monday, check the dependencies") or add one with New.') : null,
        d.tasks.map((t) => h('div', {key: t.id, className: 'vpt-task', 'data-task': t.id},
          h('div', {className: 'vpt-t'}, h('b', null, t.name), h('span', {className: 'vpt-ago'}, t.status === 'paused' ? 'Paused' : t.running ? 'Running' : t.status === 'ended' ? 'Ended' : '')),
          h('div', {className: 'vpt-meta'}, (t.label || '') + (t.nextRunAt && t.status === 'active' ? ' \u00b7 next ' + new Date(t.nextRunAt).toLocaleString([], {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '')),
          t.runs.length ? h('div', {className: 'vpt-chips'}, t.runs.slice(0, 3).map((r) => h('button', {key: r.id, type: 'button', className: 'vpt-chip', disabled: !r.sessionId, onClick: () => r.sessionId && openThreadInPanel(ctx, r.sessionId), title: 'Open this run'}, (r.startedAt ? ago(r.startedAt) + ' ago' : 'run') + (r.status ? ' \u00b7 ' + r.status : '')))) : null,
          h('div', {className: 'vpt-bar', style: {marginTop: 6}},
            h('button', {type: 'button', className: 'vpt-link', disabled: t.running, onClick: () => void act('schedule.run', {id: t.id})}, 'Run now'),
            h('button', {type: 'button', className: 'vpt-link', onClick: () => void act(t.status === 'paused' ? 'schedule.resume' : 'schedule.pause', {id: t.id})}, t.status === 'paused' ? 'Resume' : 'Pause'),
            h('button', {type: 'button', className: 'vpt-link', style: {color: '#e5484d'}, onClick: () => { if (deleting === t.id) { setDeleting(null); void act('schedule.delete', {id: t.id}); } else setDeleting(t.id); }}, deleting === t.id ? 'Delete it?' : 'Delete')))));
      return h('div', {className: 'vpt', 'data-testid': 'project-scheduled'}, h('style', null, CSS), h('div', {className: 'vpt-in'}, body));
    }
    // Markdown as Claude renders it in a thread: headings, lists, code, quotes, bold, italic, links.
    // Small on purpose (no HTML is ever injected: every node is a React element).
    function inline(text, key) {
      const parts = [];
      const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)\]]+[^\s)\].,;:!?])|(?:^|(?<=[\s(]))[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g;
      let at = 0, m, k = 0;
      while ((m = re.exec(text))) {
        if (m.index > at) parts.push(text.slice(at, m.index));
        const id = key + ':' + k++;
        if (m[1] != null) parts.push(h('code', {key: id}, m[1]));
        else if (m[2] != null) parts.push(h('strong', {key: id}, inline(m[2], id)));
        else if (m[3] != null) parts.push(h('s', {key: id}, m[3]));
        else if (m[4] != null) parts.push(h('a', {key: id, href: m[5], target: '_blank', rel: 'noopener noreferrer'}, inline(m[4], id)));
        else if (m[6] != null) parts.push(h('a', {key: id, href: m[6], target: '_blank', rel: 'noopener noreferrer'}, prLabel(m[6])));
        else parts.push(h('em', {key: id}, m[7]));
        at = m.index + m[0].length;
      }
      if (at < text.length) parts.push(text.slice(at));
      return parts;
    }
    // A bare pull request link reads as "PR 927", as in Claude.
    const prLabel = (url) => { const m = /github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/.exec(url); return m ? 'PR ' + m[1] : url; };
    function markdown(text) {
      const lines = String(text || '').replace(/\r/g, '').split('\n');
      const out = [];
      let i = 0, k = 0;
      const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
      while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i++; continue; }
        const key = 'b' + k++;
        const fence = /^\s*```/.exec(line);
        if (fence) {
          const code = [];
          for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
          i++;
          out.push(h('pre', {key}, h('code', null, code.join('\n'))));
          continue;
        }
        const head = /^(#{1,6})\s+(.*)$/.exec(line);
        if (head) { out.push(h('h' + Math.min(6, head[1].length + 2), {key}, inline(head[2], key))); i++; continue; }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(h('hr', {key})); i++; continue; }
        if (/^\s*>/.test(line)) {
          const quote = [];
          for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''));
          out.push(h('blockquote', {key}, markdown(quote.join('\n'))));
          continue;
        }
        const first = item.exec(line);
        if (first) {
          const ordered = /\d/.test(first[2]);
          const items = [];
          while (i < lines.length) {
            const m = item.exec(lines[i]);
            if (m && /\d/.test(m[2]) === ordered && m[1].length <= first[1].length + 1) { items.push(m[3]); i++; continue; }
            // A continuation line or a nested item joins the item above it.
            if (items.length && lines[i].trim() && /^\s+/.test(lines[i])) { items[items.length - 1] += '\n' + lines[i].trim(); i++; continue; }
            break;
          }
          const start = ordered ? parseInt(first[2], 10) : undefined;
          out.push(h(ordered ? 'ol' : 'ul', {key, ...(ordered && start !== 1 ? {start} : {})}, items.map((x, j) => h('li', {key: j}, inline(x, key + j)))));
          continue;
        }
        const para = [];
        for (; i < lines.length && lines[i].trim() && !item.test(lines[i]) && !/^(#{1,6})\s|^\s*```|^\s*>/.test(lines[i]); i++) para.push(lines[i]);
        out.push(h('p', {key}, para.map((x, j) => [j ? h('br', {key: 'br' + j}) : null, ...inline(x, key + 'l' + j)])));
      }
      return out;
    }
    // The steps as Claude shows them: a quiet card in the conversation, done steps struck through,
    // the current one on a dotted circle; a long list folds its done steps but the last one.
    function StepCard({progress, testid}) {
      return h('div', {className: 'vpt-card', 'data-testid': testid || 'vpt-steps'}, h(StepList, {progress}));
    }
    function StepList({progress}) {
      const [all, setAll] = useState(false);
      const steps = progress.steps;
      const lastDone = steps.map((x) => x.state).lastIndexOf('done');
      const folded = !all && steps.length > 5 && lastDone > 0 ? steps.filter((x, i) => x.state !== 'done' || i === lastDone) : steps;
      return h('div', {role: 'list', 'aria-label': (progress.title || 'Progress') + ', ' + progress.done + ' of ' + progress.total + ' done'},
        folded.length < steps.length ? h('button', {type: 'button', className: 'vpt-more', style: {paddingTop: 0}, onClick: () => setAll(true)}, 'Show ' + (steps.length - folded.length) + ' more') : null,
        folded.map((step, i) => h('div', {key: i, role: 'listitem', className: 'vpt-step ' + step.state}, h(StepIcon, {state: step.state}), h('span', null, step.text))),
        all && steps.length > 5 ? h('button', {type: 'button', className: 'vpt-more', onClick: () => setAll(false)}, 'Show less') : null);
    }
    function Brief({text}) {
      const [all, setAll] = useState(false);
      return h('button', {type: 'button', className: 'vpt-brief' + (all ? '' : ' short'), 'aria-expanded': all, onClick: () => setAll(!all)}, h('span', {className: 'who'}, 'Brief from the coordinator'), h('span', {className: 't'}, text));
    }
    function Glyph({d, circle, filled, wide}) {
      return h('svg', {width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true},
        circle ? h('circle', {cx: 8, cy: 8, r: 6.6, stroke: 'currentColor', strokeWidth: 1.3, fill: filled ? 'currentColor' : 'none', fillOpacity: filled ? .18 : 0}) : null,
        h('path', {d, stroke: 'currentColor', strokeWidth: wide ? 2.4 : 1.5, strokeLinecap: 'round', strokeLinejoin: 'round'}));
    }
    // A thread opened in the panel, as Claude's: back to the list, its steps, its conversation, and a box to steer it.
    function ThreadPane({id, ctx, back, resolve}) {
      const [d, setD] = useState(null), [error, setError] = useState(''), [draft, setDraft] = useState(''), [sending, setSending] = useState(false);
      const [menu, setMenu] = useState(false), [prs, setPrs] = useState(false);
      const scroller = useRef(null), stick = useRef(true);
      const closeMenu = useCallback(() => setMenu(false), []), closePrs = useCallback(() => setPrs(false), []);
      const menuRef = useDismiss(menu, closeMenu), prsRef = useDismiss(prs, closePrs);
      const load = useCallback(async () => {
        try { setD(await request('thread?sessionId=' + encodeURIComponent(id))); setError(''); } catch (e) { setError(e.message); }
      }, [id]);
      useEffect(() => { setD(null); void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 3000); return () => clearInterval(t); }, [load]);
      useEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [d]);
      const removePull = async (pr) => {
        try { await request('act', {action: 'thread.pr.remove', sessionId: id, repo: pr.repo, number: pr.number}); await load(); } catch (e) { setError(e.message); }
      };
      const send = async () => {
        const text = draft.trim();
        if (!text || sending) return;
        setSending(true); setError('');
        try { await request('act', {action: 'thread.message', sessionId: id, text}); setDraft(''); stick.current = true; await load(); }
        catch (e) { setError(e.message); } finally { setSending(false); }
      };
      const t = d?.thread;
      const done = t?.state === 'done';
      const pulls = t?.pullRequests || [];
      // As Claude: the steps card sits above the thread's last answer once the turn is over.
      const messages = d?.messages || [];
      const lastAnswer = d && !d.running ? messages.map((m) => m.role).lastIndexOf('assistant') : -1;
      const steps = t?.progress ? h(StepCard, {key: 'steps', progress: t.progress}) : null;
      const item = (label, onClick, attrs = {}) => h('button', {type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => { setMenu(false); onClick(); }, ...attrs}, h('span', {className: 'vpt-grow'}, label));
      return h('div', {className: 'vpt-th', 'data-testid': 'vpt-thread', 'data-open-thread': id},
        h('div', {className: 'vpt-th-h'},
          h('button', {type: 'button', className: 'vpt-icon', 'aria-label': 'Back to the threads', title: 'Back to the threads', onClick: back}, h(Glyph, {d: 'M10 3.5L5.5 8l4.5 4.5'})),
          h('b', {title: t?.title || ''}, t?.title || 'Thread'),
          h('span', {ref: menuRef, style: {position: 'relative'}},
            h('button', {type: 'button', className: 'vpt-icon', 'data-menu-toggle': '', 'aria-label': 'Thread actions', title: 'More', 'aria-haspopup': 'menu', 'aria-expanded': menu, onClick: () => setMenu(!menu)}, h(Glyph, {d: 'M3.5 8h.01M8 8h.01M12.5 8h.01', wide: true})),
            menu ? h('div', {className: 'vpt-menu', role: 'menu', 'data-testid': 'vpt-thread-menu', style: {top: 30, right: 0}},
              item('Open in the main view', () => ctx.uiWorkspace.openSession(id)),
              item('Open in new window', () => window.open(sessionLink(id), '_blank', 'noopener')),
              item('Copy link', () => void navigator.clipboard?.writeText(sessionLink(id))),
              t ? h('div', {className: 'vpt-sep'}) : null,
              t ? item(done ? 'Open again' : 'Resolve', () => void resolve(id, !done).then(load)) : null,
              t?.repo ? h('a', {className: 'vpt-mi', role: 'menuitem', href: 'https://github.com/' + t.repo, target: '_blank', rel: 'noopener noreferrer'}, h('span', {className: 'vpt-grow'}, t.repo)) : null) : null)),
        h('div', {className: 'vpt-th-body', ref: scroller, onScroll: (e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }},
          error ? h('div', {className: 'vpt-err', role: 'alert'}, error) : null,
          !d ? (error ? null : h('div', {className: 'vpt-empty'}, 'Loading…')) : h('div', {className: 'vpt-conv'},
            t.state === 'blocked' && t.status ? h('div', {className: 'vpt-st amber', style: {marginBottom: 10}}, t.status) : null,
            messages.map((m, i) => [
              i === lastAnswer ? steps : null,
              m.role === 'brief' ? h(Brief, {key: i, text: m.text}) : m.role === 'tools'
                ? h('div', {key: i, className: 'vpt-tools'}, (m.count === 1 ? 'Used ' : 'Used ' + m.count + ' tools: ') + m.names.join(', '))
                : m.role === 'assistant' ? h('div', {key: i, className: 'vpt-md'}, markdown(m.text))
                  : h('div', {key: i, className: 'vpt-msg ' + m.role}, m.role === 'coordinator' ? h('span', {className: 'who'}, 'From the coordinator') : null, m.text)]),
            lastAnswer < 0 ? steps : null,
            d.running ? h('div', {className: 'vpt-tools'}, h(StateIcon, {state: 'working'}), ' Working…') : null,
            done ? h('div', {className: 'vpt-tools', style: {marginTop: 14}}, 'Resolved this thread') : null)),
        h('div', {className: 'vpt-steer'},
          pulls.length ? h('div', {className: 'vpt-prs', ref: prsRef},
            h('button', {type: 'button', className: 'vpt-prpill', 'data-testid': 'vpt-prs', 'aria-expanded': prs, onClick: () => setPrs(!prs)}, h(PrIcon), ' ', plural(pulls.length, 'PR', 'PRs')),
            prs ? h('div', {className: 'vpt-menu vpt-prlist', role: 'menu', 'data-testid': 'vpt-pr-list', style: {left: 8, right: 8, top: 'auto', bottom: 40}},
              pulls.map((pr) => {
                const [label, color] = PR_STATES[pr.state] || ['', 'var(--dsw-alias-label-secondary,#888)'];
                return h('div', {key: pr.url, className: 'vpt-pr', 'data-pr-state': pr.state || ''},
                  h('a', {className: 'vpt-mi', role: 'menuitem', href: pr.url, target: '_blank', rel: 'noopener noreferrer', title: (pr.repo || '') + '#' + pr.number + (pr.title ? ' ' + pr.title : '')},
                    h(PrIcon, {color: pr.state ? color : undefined}),
                    h('span', {className: 'vpt-pr-n', style: pr.state === 'merged' || pr.state === 'closed' ? {color} : null}, '#' + pr.number),
                    h('span', {className: 'vpt-pr-t'}, pr.title || pr.repo || ''),
                    label ? h('span', {className: 'vpt-pr-s', style: {color: pr.state === 'merged' || pr.state === 'closed' ? color : undefined}}, pr.state === 'draft' || pr.state === 'open' ? h('i', {style: {background: color}}) : null, label) : null),
                  h('button', {type: 'button', className: 'vpt-icon vpt-pr-x', 'aria-label': 'Remove #' + pr.number + ' from this thread', title: 'Remove from this thread',
                    style: pr.state === 'merged' || pr.state === 'closed' ? {color} : null, onClick: () => void removePull(pr)}, h(Glyph, {d: 'M4.5 4.5l7 7M11.5 4.5l-7 7'})));
              })) : null) : null,
          done ? h('div', {className: 'vpt-resolved-bar', 'data-testid': 'vpt-resolved-bar'},
            h(Glyph, {circle: true, d: 'M5.4 8.1l1.8 1.8 3.5-3.7'}),
            h('span', {className: 'vpt-grow'}, h('b', null, 'This thread is resolved.'), ' ', h('span', {className: 'vpt-meta'}, 'Send a message to reopen it.')),
            h('button', {type: 'button', className: 'vpt-btn', onClick: () => void resolve(id, false).then(load)}, 'Reopen')) : null,
          h('div', {className: 'vpt-steer-box'},
            h('textarea', {rows: 1, 'aria-label': 'Steer this thread', placeholder: 'Steer this thread…', value: draft, onChange: (e) => setDraft(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }}),
            h('button', {type: 'button', className: 'vpt-send', disabled: !draft.trim() || sending, onClick: () => void send(), 'aria-label': 'Send'},
              h('svg', {width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true}, h('path', {d: 'M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round'}))))));
    }
    // GitHub's pull request colors, as Claude's PR list shows them.
    const PR_STATES = {open: ['Open', '#1a7f37'], draft: ['Draft', '#768390'], merged: ['Merged', '#8957e5'], closed: ['Closed', '#cf222e']};
    function PrIcon(props = {}) {
      return h('svg', {width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: {color: props.color || '#8957e5', flex: 'none'}},
        h('circle', {cx: 4.5, cy: 3.5, r: 1.6, stroke: 'currentColor', strokeWidth: 1.4}), h('circle', {cx: 4.5, cy: 12.5, r: 1.6, stroke: 'currentColor', strokeWidth: 1.4}), h('circle', {cx: 11.5, cy: 12.5, r: 1.6, stroke: 'currentColor', strokeWidth: 1.4}),
        h('path', {d: 'M4.5 5.1v5.8M11.5 10.9V7a2.5 2.5 0 0 0-2.5-2.5H7.2M8.6 3l-1.6 1.5 1.6 1.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round'}));
    }
    // What the panel's session is to a project (retried, so a slow harness never leaves it on Loading).
    function useProjectOf(props) {
      const tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
      const sessionId = props.sessionId || tabInfo?.tab?.sessionId || null;
      const [who, setWho] = useState(null);
      useEffect(() => {
        let live = true, timer = null;
        setWho(null);
        if (!sessionId) { setWho({role: null}); return undefined; }
        const ask = (attempt) => roleOf(sessionId, true).then((r) => {
          if (!live) return;
          if (r?.failed && attempt < 5) { timer = setTimeout(() => ask(attempt + 1), 1500 * (attempt + 1)); return; }
          setWho(r);
        });
        void ask(0);
        return () => { live = false; clearTimeout(timer); };
      }, [sessionId]);
      return {sessionId, who, projectId: who?.projectId || null};
    }
    function ThreadsBody(props) {
      const {ctx} = props;
      const {sessionId, who, projectId} = useProjectOf(props);
      const [openId, setOpenId] = useState(() => { const id = window.__vxThreadToOpen || null; window.__vxThreadToOpen = null; return id; });
      useEffect(() => {
        const on = (e) => { if (e.detail?.id) { window.__vxThreadToOpen = null; setOpenId(e.detail.id); } };
        window.addEventListener('vx-thread-open', on);
        return () => window.removeEventListener('vx-thread-open', on);
      }, []);
      const [data, setData] = useState(null), [files, setFiles] = useState(null), [error, setError] = useState('');
      const load = useCallback(async () => {
        if (!projectId) return;
        try { const d = await request('project?projectId=' + encodeURIComponent(projectId)); setData(d); setError(''); noteWaiting(projectId, d?.counts?.blocked || 0); } catch (e) { setError(e.message); }
      }, [projectId]);
      const loadFiles = useCallback(() => projectId ? request('/api/project-memory/files?projectId=' + encodeURIComponent(projectId)).then((d) => setFiles(d.files || [])).catch(() => setFiles([])) : null, [projectId]);
      useEffect(() => {
        if (!projectId) return undefined;
        void load(); void loadFiles();
        const a = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
        const b = setInterval(() => { if (!document.hidden) void loadFiles(); }, 20000);
        return () => { clearInterval(a); clearInterval(b); };
      }, [projectId, load, loadFiles]);
      const openMain = (id) => { try { ctx.uiWorkspace.openSession(id); } catch (e) { setError(e.message); } };
      // A thread opens here, beside the project chat; the project chat itself opens in the main view.
      const open = (id) => { if (id === who?.coordinatorId) openMain(id); else setOpenId(id); };
      const act = async (action, body) => { try { const r = await request('act', {action, ...body}); await load(); return r; } catch (e) { setError(e.message); return null; } };
      const resolve = (id, resolved) => act('thread.resolve', {sessionId: id, resolved});
      if (openId && projectId) return h('div', {className: 'vpt', 'data-testid': 'project-threads', style: {overflow: 'hidden'}}, h('style', null, CSS), h(ThreadPane, {key: openId, id: openId, ctx, resolve, back: () => { setOpenId(null); void load(); }}));
      let body;
      if (!who) body = h('div', {className: 'vpt-empty'}, 'Loading\u2026');
      else if (!projectId) body = h('div', {className: 'vpt-empty'}, 'This chat is not part of a project. Open a project from the sidebar: its project chat lists the threads here.');
      else if (!data) body = error ? h('div', {className: 'vpt-err', role: 'alert'}, error) : h('div', {className: 'vpt-empty'}, 'Loading\u2026');
      else body = h('div', null,
        error ? h('div', {className: 'vpt-err', role: 'alert'}, error) : null,
        h(ThreadsList, {data, files, sessionId, open, act, projectId, ctx, reload: load}));
      return h('div', {className: 'vpt', 'data-testid': 'project-threads'}, h('style', null, CSS), h('div', {className: 'vpt-in'}, body));
    }
    const tabIcon = (d) => h('svg', {className: 'vpt-tabic', width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true}, h('path', {d}));
    // ------------------------------------------------------------ waiting on you, as Claude's badges
    // One read of /summary for the whole page (every project's counts), shared by the Threads tab's
    // badge and the dot on a pinned project in the sidebar.
    const waiting = {byProject: {}, listeners: new Set(), timer: null, at: 0};
    async function readWaiting() {
      try {
        const d = await request('summary');
        const next = {};
        for (const [id, p] of Object.entries(d?.projects || {})) if (p?.counts?.blocked > 0) next[id] = p.counts.blocked;
        waiting.byProject = next; waiting.at = Date.now();
        for (const f of waiting.listeners) f(next);
      } catch { /* keep the last counts */ }
    }
    // A fresher read of one project (its Threads panel) updates the badges at once.
    function noteWaiting(projectId, n) {
      if ((waiting.byProject[projectId] || 0) === n) return;
      const next = {...waiting.byProject};
      if (n > 0) next[projectId] = n; else delete next[projectId];
      waiting.byProject = next;
      for (const f of waiting.listeners) f(next);
    }
    function watchWaiting(f) {
      waiting.listeners.add(f);
      if (!waiting.timer) { void readWaiting(); waiting.timer = setInterval(() => { if (!document.hidden) void readWaiting(); }, 15000); }
      else f(waiting.byProject);
      return () => { waiting.listeners.delete(f); if (!waiting.listeners.size) { clearInterval(waiting.timer); waiting.timer = null; } };
    }
    function useWaiting() {
      const [by, setBy] = useState(waiting.byProject);
      useEffect(() => watchWaiting(setBy), []);
      return by;
    }
    function WaitBadge({n}) { return n > 0 ? h('span', {className: 'vpt-badge', 'data-testid': 'vpt-wait-badge', 'aria-label': n + ' waiting on you', title: n + ' waiting on you'}, n > 99 ? '99+' : String(n)) : null; }
    // The dot on a pinned project in the sidebar (project-memory draws the rows; they carry data-project-id).
    function mountWaitingDots() {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
      let by = waiting.byProject;
      const paint = () => {
        for (const row of document.querySelectorAll('[data-testid="pinned-projects"] .vpp-row[data-project-id]')) {
          const n = by[row.dataset.projectId] || 0;
          if (n > 0) { if (row.getAttribute('data-vx-waiting') !== String(n)) { row.setAttribute('data-vx-waiting', String(n)); row.setAttribute('aria-description', n + ' waiting on you'); } }
          else if (row.hasAttribute('data-vx-waiting')) { row.removeAttribute('data-vx-waiting'); row.removeAttribute('aria-description'); }
        }
      };
      const stop = watchWaiting((next) => { by = next; paint(); });
      const mo = new MutationObserver(() => paint());
      mo.observe(document.body, {childList: true, subtree: true});
      return () => { stop(); mo.disconnect(); };
    }
    function TabTitle(props) {
      const {projectId} = useProjectOf(props);
      const by = useWaiting();
      return h('span', {className: 'vpt-tabt', 'data-vx-fixed-tab': ''}, tabIcon('M6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4zM8.5 9h7M8.5 12.5h7M8.5 16h4'), 'Threads', h(WaitBadge, {n: projectId ? by[projectId] || 0 : 0}));
    }
    function ContextTitle() { return h('span', {className: 'vpt-tabt', 'data-vx-fixed-tab': ''}, tabIcon('M3.5 6c3-1.3 5.8-1.3 8.5.6 2.7-1.9 5.5-1.9 8.5-.6v12.5c-3-1.3-5.8-1.3-8.5.6-2.7-1.9-5.5-1.9-8.5-.6zM12 6.6v12.5'), 'Context'); }
    function ScheduledTitle() { return h('span', {className: 'vpt-tabt'}, tabIcon('M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2'), 'Scheduled'); }


    // ------------------------------------------------------------ pinned artifacts (the + menu)
    // As the Claude app: the + of a project's right panel opens a menu (Scheduled tasks, then the
    // artifacts pinned to the project, each opening as its own tab with the live page), with
    // "Pin an artifact" to choose one of the project's artifacts. Pins are the person's, per
    // project (artifacts/pins.js, GET/POST /api/artifacts/pins); the page is the artifacts
    // viewer embedded (window.__vxArtifactPane), connectors included. dsh's + opens its New tab
    // page and has no slot for a menu, so the click is taken first (capture) on a project's
    // panel only; "More tabs" in the menu opens that page.
    const artifactAddress = (id) => ARTIFACT_PREFIX + encodeURIComponent(id);
    const artifactOfAddress = (address) => { try { return decodeURIComponent(String(address || '').slice(ARTIFACT_PREFIX.length).split('/')[0] || ''); } catch { return ''; } };
    const pinTitles = new Map();
    const pinCache = new Map(); // projectId -> {at, promise}
    function pinsOf(projectId, fresh) {
      const hit = pinCache.get(projectId);
      if (hit && !fresh && Date.now() - hit.at < 20000) return hit.promise;
      const promise = request('/api/artifacts/pins?projectId=' + encodeURIComponent(projectId)).then((d) => {
        const pins = d.pins || [];
        for (const a of pins) pinTitles.set(a.id, a.title);
        return pins;
      }).catch(() => { pinCache.delete(projectId); return []; });
      pinCache.set(projectId, {at: Date.now(), promise});
      return promise;
    }
    async function setPin(projectId, id, pinned) {
      const d = await request('/api/artifacts/pins', {projectId, id, pinned});
      const pins = d.pins || [];
      for (const a of pins) pinTitles.set(a.id, a.title);
      pinCache.set(projectId, {at: Date.now(), promise: Promise.resolve(pins)});
      window.dispatchEvent(new CustomEvent('vx-artifact-pins', {detail: {projectId, pins}}));
      return pins;
    }
    function StarIcon(props) {
      const size = props?.size ?? 16;
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round', 'aria-hidden': true}, h('path', {d: 'M12 3.8l2.5 5.1 5.6.8-4.05 3.95.95 5.6L12 16.6l-5 2.65.95-5.6L3.9 9.7l5.6-.8z'}));
    }
    function PinIcon(props) {
      const size = props?.size ?? 16;
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true}, h('path', {d: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7'}));
    }
    function GridIcon(props) {
      const size = props?.size ?? 16;
      return h('svg', {viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true}, h('rect', {x: 4, y: 4, width: 7, height: 7, rx: 1.5}), h('rect', {x: 13, y: 4, width: 7, height: 7, rx: 1.5}), h('rect', {x: 4, y: 13, width: 7, height: 7, rx: 1.5}), h('rect', {x: 13, y: 13, width: 7, height: 7, rx: 1.5}));
    }
    function openArtifactTab(ctx, id, title) {
      if (title) pinTitles.set(id, title);
      try { ctx.sidebarRight.openResource(artifactAddress(id), {kind: ARTIFACT_KIND}); }
      catch (error) { console.error('[project-threads] could not open the artifact tab', error?.message ?? String(error)); }
    }
    function closeArtifactTabs(ctx, id) {
      try {
        const sr = ctx.sidebarRight;
        const sessionId = sr.mounted?.getSnapshot?.();
        for (const tb of sr.openTabs?.getSnapshot?.() ?? []) {
          if (tb.sessionId === sessionId && tb.kind === ARTIFACT_KIND && artifactOfAddress(tb.contentId ?? tb.address) === id) sr.close(tb.tabId);
        }
      } catch { /* the tab stays; its Unpin is done */ }
    }
    // The tab's page: the artifact, live (artifacts/client.js mounts its viewer into the element).
    function ArtifactTabBody(props) {
      const {ctx} = props;
      const tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
      const address = tabInfo?.tab?.contentId ?? props.tab?.contentId ?? '';
      const id = artifactOfAddress(address);
      const {projectId} = useProjectOf(props);
      const box = useRef(null);
      useEffect(() => {
        if (!box.current || !id || typeof window.__vxArtifactPane !== 'function') return undefined;
        const unpin = projectId ? async () => {
          try { await setPin(projectId, id, false); } catch (e) { console.error('[project-threads] unpin', e?.message ?? String(e)); }
          closeArtifactTabs(ctx, id);
        } : null;
        return window.__vxArtifactPane(box.current, {id, onUnpin: unpin});
      }, [id, projectId]);
      if (!id) return h('div', {className: 'vpt'}, h('style', null, CSS), h('div', {className: 'vpt-empty'}, 'This tab has no artifact.'));
      return h('div', {ref: box, style: {height: '100%', width: '100%', minHeight: 0, display: 'flex', flexDirection: 'column'}, 'data-testid': 'project-artifact-tab', 'data-artifact': id});
    }
    function ArtifactTabTitle(props) {
      const tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
      const id = artifactOfAddress(tabInfo?.tab?.contentId ?? '');
      const [title, setTitle] = useState(pinTitles.get(id) || tabInfo?.tab?.title || 'Artifact');
      useEffect(() => {
        if (!id || pinTitles.get(id)) return undefined;
        let live = true;
        request('/api/artifacts/item?id=' + encodeURIComponent(id)).then((d) => { if (live && d.artifact) { pinTitles.set(id, d.artifact.title); setTitle(d.artifact.title); } }).catch(() => {});
        return () => { live = false; };
      }, [id]);
      return h('span', {style: {display: 'inline-flex', alignItems: 'center', gap: 5}}, h(StarIcon, {size: 13}), title);
    }

    const MENU_CSS = '.vpt-plus{position:fixed;z-index:1000;min-width:220px;max-width:320px;padding:5px;border-radius:12px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));color:var(--dsw-alias-label-primary,#1f1f1f);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));box-shadow:0 10px 30px rgba(0,0,0,.18);font-size:13.5px}'
      + '.vpt-plus .vpt-mi{display:flex;width:100%;align-items:center;gap:9px;border:0;background:none;color:inherit;font:inherit;text-align:left;padding:7px 9px;border-radius:7px;cursor:pointer}.vpt-plus .vpt-mi:hover,.vpt-plus .vpt-mi:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14));outline:none}.vpt-plus .vpt-mi b{flex:1;min-width:0;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpt-plus .vpt-mi svg{flex:none;color:var(--dsw-alias-label-secondary,#8a8f98)}'
      + '.vpt-plus .vpt-x{flex:none;opacity:0;border:0;background:none;color:var(--dsw-alias-label-secondary,#8a8f98);font:inherit;padding:0 4px;cursor:pointer}.vpt-plus .vpt-mi:hover .vpt-x{opacity:1}.vpt-plus .vpt-sep{height:1px;margin:4px 6px;background:var(--dsw-alias-border-l2,rgba(128,128,128,.2))}.vpt-plus .vpt-mh{padding:6px 9px 4px;font-size:12px;color:var(--dsw-alias-label-secondary,#8a8f98)}'
      + '.vpt-plus input{width:100%;box-sizing:border-box;height:32px;margin:2px 0 4px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px;padding:0 9px}.vpt-plus .vpt-list{max-height:320px;overflow:auto}.vpt-plus .vpt-none{padding:10px 9px;font-size:12.5px;color:var(--dsw-alias-label-secondary,#8a8f98);line-height:1.45}';
    // The menu itself: rendered into its own root next to the + it came from.
    function PlusMenu({ctx, projectId, anchor, close, moreTabs}) {
      const [pins, setPins] = useState(null);
      const [picking, setPicking] = useState(false);
      const [all, setAll] = useState(null);
      const [query, setQuery] = useState('');
      const [error, setError] = useState('');
      const menu = useRef(null);
      useEffect(() => { let live = true; pinsOf(projectId, true).then((p) => { if (live) setPins(p); }); return () => { live = false; }; }, [projectId]);
      useEffect(() => {
        if (!picking) return undefined;
        let live = true;
        request('/api/artifacts/list?projectId=' + encodeURIComponent(projectId)).then((d) => { if (live) setAll(d.artifacts || []); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [picking, projectId]);
      useEffect(() => {
        const away = (e) => { if (menu.current && !menu.current.contains(e.target) && !anchor.contains(e.target)) close(); };
        const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('pointerdown', away, true);
        document.addEventListener('keydown', key, true);
        return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
      }, []);
      useEffect(() => { menu.current?.querySelector('button, input')?.focus(); }, [picking, pins === null]);
      const r = anchor.getBoundingClientRect();
      const width = 260;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const style = {left, top: r.bottom + 6, width};
      const pick = async (a) => {
        try { await setPin(projectId, a.id, true); } catch (e) { setError(e.message); return; }
        close();
        openArtifactTab(ctx, a.id, a.title);
      };
      const unpin = async (e, a) => {
        e.stopPropagation();
        try { setPins(await setPin(projectId, a.id, false)); } catch (err) { setError(err.message); }
        closeArtifactTabs(ctx, a.id);
      };
      let body;
      if (picking) {
        const q = query.trim().toLowerCase();
        const pinned = new Set((pins || []).map((p) => p.id));
        const list = (all || []).filter((a) => !pinned.has(a.id) && (!q || (a.title + ' ' + (a.description || '')).toLowerCase().includes(q)));
        body = [
          h('div', {key: 'h', className: 'vpt-mh'}, 'Pin an artifact to this project'),
          h('input', {key: 'q', type: 'search', placeholder: 'Search the project’s artifacts', value: query, 'aria-label': 'Search artifacts', onChange: (e) => setQuery(e.target.value)}),
          h('div', {key: 'l', className: 'vpt-list', role: 'listbox', 'aria-label': 'Artifacts'},
            !all ? h('div', {className: 'vpt-none'}, error || 'Loading…')
              : !list.length ? h('div', {className: 'vpt-none'}, all.length ? (q ? 'No artifact matches.' : 'Every artifact of the project is pinned.') : 'No artifacts in this project yet. Ask the project chat for a page or a report and it shows here.')
              : list.map((a) => h('button', {key: a.id, type: 'button', role: 'option', className: 'vpt-mi', 'data-testid': 'vpt-pick-artifact', onClick: () => pick(a)}, h(StarIcon), h('b', {title: a.title}, a.title)))),
          h('div', {key: 's', className: 'vpt-sep'}),
          h('button', {key: 'b', type: 'button', className: 'vpt-mi', onClick: () => { setPicking(false); setQuery(''); }}, h('b', null, 'Back')),
        ];
      } else {
        body = [
          h('button', {key: 'sch', type: 'button', role: 'menuitem', className: 'vpt-mi', 'data-testid': 'vpt-plus-scheduled', onClick: () => { close(); openTab(ctx, SCHEDULED_KIND); }}, h(ClockIcon), h('b', null, 'Scheduled tasks')),
          ...(pins || []).map((a) => h('div', {key: a.id, role: 'menuitem', tabIndex: -1, className: 'vpt-mi', 'data-testid': 'vpt-plus-artifact', onClick: () => { close(); openArtifactTab(ctx, a.id, a.title); },
            onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); close(); openArtifactTab(ctx, a.id, a.title); } }},
            h(StarIcon), h('b', {title: a.title}, a.title),
            h('button', {type: 'button', className: 'vpt-x', 'aria-label': 'Unpin ' + a.title, title: 'Unpin', onClick: (e) => unpin(e, a)}, '×'))),
          pins === null ? h('div', {key: 'l', className: 'vpt-none'}, 'Loading…') : null,
          h('div', {key: 's', className: 'vpt-sep'}),
          h('button', {key: 'pin', type: 'button', role: 'menuitem', className: 'vpt-mi', 'data-testid': 'vpt-plus-pin', onClick: () => setPicking(true)}, h(PinIcon), h('b', null, 'Pin an artifact…')),
          h('button', {key: 'more', type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => { close(); moreTabs(); }}, h(GridIcon), h('b', null, 'More tabs')),
          error ? h('div', {key: 'e', className: 'vpt-none', role: 'alert'}, error) : null,
        ];
      }
      return h('div', {ref: menu, className: 'vpt-plus', role: 'menu', 'aria-label': 'New tab', style, 'data-testid': 'vpt-plus-menu'}, body);
    }
    function installPlusMenu(ctx) {
      let createRoot = null;
      try { createRoot = require('react-dom/client').createRoot; } catch { return () => {}; }
      const style = document.createElement('style'); style.textContent = CSS + MENU_CSS;
      document.head.append(style);
      let host = null, root = null;
      const close = () => { if (root) { root.unmount(); root = null; } if (host) { host.remove(); host = null; } };
      const onClick = (e) => {
        const button = e.target instanceof Element ? e.target.closest('[data-dockkit-add-tab]') : null;
        if (!button) return;
        const panel = button.closest('[data-sidebar-right-session]');
        const sessionId = panel?.dataset.sidebarRightSession;
        const known = sessionId ? roles.get(sessionId) : null;
        // Only a project's panel, and only once its role is known (else dsh's own + works as ever).
        if (!known) { if (sessionId) void roleOf(sessionId); return; }
        // Settled for any panel on screen a moment ago (the panel asks for its role as it opens).
        if (!known.settled) return;
        const projectId = known.settled.projectId;
        if (!projectId) return;
        e.preventDefault(); e.stopPropagation();
        if (root) { close(); return; }
        const paneId = button.getAttribute('data-dockkit-add-tab');
        host = document.createElement('div'); document.body.append(host);
        root = createRoot(host);
        root.render(h(PlusMenu, {ctx, projectId, anchor: button, close,
          moreTabs: () => { try { ctx.sidebarRight.openTab('guide', {paneId, revealIfOpened: false}); } catch (err) { console.error('[project-threads] New tab page', err?.message ?? String(err)); } }}));
      };
      document.addEventListener('click', onClick, true);
      return () => { document.removeEventListener('click', onClick, true); close(); style.remove(); };
    }

    // ------------------------------------------------------------ the strip above the composer
    function openTab(ctx, kind = KIND) {
      try {
        const sr = ctx.sidebarRight;
        const sessionId = sr.mounted?.getSnapshot?.();
        const held = (sr.openTabs?.getSnapshot?.() ?? []).find((tb) => tb.sessionId === sessionId && tb.kind === kind);
        if (held) { if (!sr.isExpanded()) sr.toggleExpanded(); sr.focus?.(held.tabId); }
        else sr.openTab(kind);
      } catch (error) { console.error('[project-threads] could not open the panel', error?.message ?? String(error)); }
    }
    function openProjectPage(ctx, projectId) {
      window.__vxProjectPage = projectId;
      window.__vxProjectOpen = projectId;
      ctx.layout.selectPanel('projects');
      setTimeout(() => window.dispatchEvent(new Event('vx-project-open')), 50);
    }
    function StepIcon({state}) {
      const p = {width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none'};
      if (state === 'done') return h('svg', {...p, 'aria-label': 'done'}, h('circle', {cx: 8, cy: 8, r: 6.6, stroke: 'currentColor', strokeOpacity: .55, strokeWidth: 1.2}), h('path', {d: 'M5.4 8.1l1.8 1.8 3.5-3.7', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round'}));
      if (state === 'doing') return h('svg', {...p, 'aria-label': 'in progress', style: {color: 'var(--dsw-alias-label-primary,#ddd)'}}, h('circle', {cx: 8, cy: 8, r: 6.6, stroke: 'currentColor', strokeWidth: 1.3, strokeDasharray: '1.6 2.2', strokeLinecap: 'round'}));
      return h('svg', {...p, 'aria-label': 'not started'}, h('circle', {cx: 8, cy: 8, r: 6.6, stroke: 'currentColor', strokeOpacity: .55, strokeWidth: 1.2}));
    }
    // A thread opened in the main view: its steps as a card at the end of the conversation, as Claude,
    // and nothing else (back to the project is the panel's arrow). The project chat shows nothing here.
    function createDock() {
      return function ProjectThreadsDock({sessionId}) {
        const [who, setWho] = useState(null);
        useEffect(() => {
          let alive = true;
          if (!sessionId) return undefined;
          const tick = async () => { const r = await roleOf(sessionId, true); if (alive) setWho(r); };
          void tick();
          const timer = setInterval(() => { if (!document.hidden) void tick(); }, 5000);
          return () => { alive = false; clearInterval(timer); };
        }, [sessionId]);
        if (who?.role !== 'thread' || !who.progress?.steps?.length) return null;
        return h('div', {className: 'vpt-dockcard', 'data-testid': 'vpt-dock'}, h('style', null, CSS), h(StepCard, {progress: who.progress}));
      };
    }

    // ------------------------------------------------------------ thread links under the coordinator's replies
    // As Claude: a reply that started, messaged or read a thread carries a small link to it; a click opens the
    // thread in the panel, a hover (or a long press) shows its steps.
    const linkCache = new Map();
    function linksOf(sessionId) {
      const hit = linkCache.get(sessionId);
      if (hit && Date.now() - hit.at < 4000) return hit.promise;
      const promise = request('links?sessionId=' + encodeURIComponent(sessionId)).catch(() => ({turns: {}}));
      linkCache.set(sessionId, {at: Date.now(), promise});
      return promise;
    }
    function openThreadInPanel(ctx, id) {
      window.__vxThreadToOpen = id;
      openTab(ctx);
      window.dispatchEvent(new CustomEvent('vx-thread-open', {detail: {id}}));
    }
    function ThreadLink({link, ctx}) {
      const [hover, setHover] = useState(false);
      const press = useRef(null);
      useEffect(() => () => { if (typeof press.current === 'number') clearTimeout(press.current); }, []);
      useEffect(() => {
        if (!hover) return undefined;
        const off = () => { setHover(false); press.current = null; };
        document.addEventListener('touchstart', off, true);
        return () => document.removeEventListener('touchstart', off, true);
      }, [hover]);
      return h('div', {style: {position: 'relative', maxWidth: '100%'}, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false)},
        h('button', {type: 'button', className: 'vpt-tl', 'data-thread-link': link.id, title: 'Open the thread',
          onClick: () => { if (press.current !== 'long') openThreadInPanel(ctx, link.id); press.current = null; },
          onTouchStart: () => { press.current = setTimeout(() => { press.current = 'long'; setHover(true); }, 450); },
          onTouchEnd: () => { if (press.current !== 'long') clearTimeout(press.current); }},
          h(StateIcon, {state: link.state}), h('b', null, link.title), h(Glyph, {d: 'M6 4h6v6M12 4L5 11'})),
        hover && link.progress ? h('div', {className: 'vpt-pop', 'data-testid': 'vpt-link-steps'},
          h('div', {className: 'vpt-card'}, h('div', {className: 'vpt-pop-h'}, link.title + ' \u00b7 ' + link.progress.done + '/' + link.progress.total),
            h(StepList, {progress: link.progress}))) : null);
    }
    function createTurnLinks(ctx) {
      return function ProjectThreadLinks({sessionId, turn}) {
        const [links, setLinks] = useState(null);
        const n = turn?.turn;
        useEffect(() => {
          let alive = true;
          if (!sessionId || n === undefined) return undefined;
          const tick = async () => {
            const r = await roleOf(sessionId);
            if (r?.role !== 'coordinator') { if (alive) setLinks([]); return; }
            const d = await linksOf(sessionId);
            if (alive) setLinks(d.turns?.[n] || []);
          };
          void tick();
          const timer = setInterval(() => { if (!document.hidden) void tick(); }, 6000);
          return () => { alive = false; clearInterval(timer); };
        }, [sessionId, n]);
        const ref = useRef(null);
        const count = links?.length || 0;
        // As Claude: "2 threads" above the reply that started or followed them. dsh has no slot
        // there, so the label is placed before the turn's first answer, found from this tail.
        useEffect(() => {
          const tail = ref.current?.closest('[data-chat-flow-kind="turn-tail"]');
          const flow = tail?.parentElement;
          if (!count || !flow || n === undefined) return undefined;
          const first = [...flow.querySelectorAll('[data-chat-turn="' + n + '"]')].find((el) => el.parentElement === flow && el.getAttribute('data-chat-group-part') === 'response');
          if (!first) return undefined;
          const label = document.createElement('div');
          label.className = 'vpt-turn-label'; label.dataset.testid = 'vpt-turn-label';
          label.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 3v5.5A2.5 2.5 0 0 0 5.5 11H13M10.5 8.5L13 11l-2.5 2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          label.append(document.createTextNode(plural(count, 'thread', 'threads')));
          first.before(label);
          return () => label.remove();
        }, [count, n]);
        // As Claude: each of the coordinator's messages gets a hover toolbar (react, reply, copy, more).
        const anchor = useRef(null);
        const [steps, setSteps] = useState([]);
        const [coordinator, setCoordinator] = useState(false);
        useEffect(() => {
          let alive = true;
          if (sessionId) void roleOf(sessionId).then((r) => { if (alive) setCoordinator(r?.role === 'coordinator'); });
          return () => { alive = false; };
        }, [sessionId]);
        useEffect(() => {
          if (!coordinator || n === undefined) return undefined;
          const find = () => {
            const tail = anchor.current?.closest('[data-chat-flow-kind="turn-tail"]');
            const flow = tail?.parentElement;
            if (!flow) return;
            const found = [...flow.querySelectorAll('[data-chat-turn="' + n + '"][data-chat-flow-kind="assistant-step"]')].filter((el) => el.parentElement === flow);
            setSteps((old) => (old.length === found.length && old.every((el, i) => el === found[i]) ? old : found));
          };
          find();
          const timer = setInterval(find, 1500);
          return () => clearInterval(timer);
        }, [coordinator, n]);
        const actions = steps.map((el, i) => ReactDOM.createPortal(h(MessageActions, {sessionId, el}), hostOf(el), 'ma' + i));
        if (!count) return h('span', {ref: anchor, hidden: true}, actions);
        return h('div', {ref, className: 'vpt-tls', 'data-testid': 'vpt-links'}, h('span', {ref: anchor, hidden: true}), h('style', null, CSS), links.map((l) => h(ThreadLink, {key: l.id, link: l, ctx})), actions);
      };
    }

    // The box a coordinator message's toolbar and marks live in, made once per message element.
    function hostOf(el) {
      let host = el.querySelector(':scope > .vpt-ma-host');
      if (!host) { host = document.createElement('div'); host.className = 'vpt-ma-host'; el.append(host); el.setAttribute('data-vx-msg', ''); }
      return host;
    }
    const MA_EMOJI = ['\u{1F44D}', '\u2764\uFE0F', '\u{1F602}', '\u{1F389}', '\u{1F440}', '\u2705', '\u{1F64F}', '\u{1F525}'];
    const MA_CSS = '[data-vx-msg]{position:relative;border-radius:14px;outline:1px solid transparent;outline-offset:6px;transition:outline-color .12s}'
      + '[data-vx-msg]:hover,[data-vx-msg][data-vx-msg-open]{outline-color:#2f6fe4}'
      + '.vpt-ma-bar{position:absolute;top:-30px;right:4px;z-index:30;display:none;gap:2px;padding:3px;border-radius:10px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));box-shadow:0 2px 8px rgba(0,0,0,.08)}'
      + '[data-vx-msg]:hover .vpt-ma-bar,[data-vx-msg]:focus-within .vpt-ma-bar,[data-vx-msg][data-vx-msg-open] .vpt-ma-bar{display:flex}'
      + '.vpt-ma-bar .vpt-icon{width:28px;height:28px}.vpt-ma-pop{position:absolute;right:0;top:34px;z-index:40}'
      + '.vpt-ma-emoji{display:flex;gap:2px;padding:5px;border-radius:12px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));box-shadow:0 10px 30px rgba(0,0,0,.18)}.vpt-ma-emoji button{border:0;background:none;font-size:18px;width:32px;height:32px;border-radius:8px;cursor:pointer}.vpt-ma-emoji button:hover,.vpt-ma-emoji button[aria-pressed=true]{background:rgba(128,128,128,.14)}'
      + '.vpt-ma-marks{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.vpt-ma-chip{display:inline-flex;align-items:center;gap:4px;font:inherit;font-size:13px;line-height:20px;padding:1px 8px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:none;color:inherit;cursor:pointer}.vpt-ma-chip.mine{border-color:#2f6fe4;background:rgba(47,111,228,.08)}'
      + '.vpt-ma-reply{display:flex;align-items:baseline;gap:6px;margin-top:8px;font-size:13px;color:var(--dsw-alias-label-secondary,#777)}.vpt-ma-reply span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.vpt-ma-box{margin-top:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));border-radius:12px;padding:8px 10px;display:flex;gap:8px;align-items:flex-end;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff))}.vpt-ma-box textarea{flex:1;border:0;outline:0;resize:none;background:none;color:inherit;font:inherit;font-size:14px;min-height:22px;max-height:160px}';
    // The person's marks on one project chat's messages (their emoji and replies), shared by its messages.
    const marksCache = new Map();
    function marksOf(sessionId, fresh) {
      const hit = marksCache.get(sessionId);
      if (hit && !fresh && Date.now() - hit.at < 4000) return hit.promise;
      const promise = request('reactions?sessionId=' + encodeURIComponent(sessionId)).catch(() => ({mine: [], replies: []}));
      marksCache.set(sessionId, {at: Date.now(), promise});
      return promise;
    }
    function MessageActions({sessionId, el}) {
      const [marks, setMarks] = useState({mine: [], replies: []});
      const [pop, setPop] = useState(null); // 'emoji' | 'more' | null
      const [replying, setReplying] = useState(false), [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false);
      const textOf = () => { const c = el.cloneNode(true); c.querySelector(':scope > .vpt-ma-host')?.remove(); return c.innerText.trim(); };
      const key = messageKey(textOf());
      const close = useCallback(() => setPop(null), []);
      const popRef = useDismiss(Boolean(pop), close);
      const load = useCallback(async (fresh) => { const d = await marksOf(sessionId, fresh); setMarks({mine: d.mine || [], replies: d.replies || []}); }, [sessionId]);
      useEffect(() => { void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 6000); return () => clearInterval(t); }, [load]);
      useEffect(() => { if (pop || replying) el.setAttribute('data-vx-msg-open', ''); else el.removeAttribute('data-vx-msg-open'); }, [pop, replying, el]);
      const mine = marks.mine.filter((m) => m.key === key).map((m) => m.emoji);
      const replies = marks.replies.filter((r) => r.key === key);
      const react = async (emoji) => {
        setPop(null);
        try { await request('act', {action: 'message.react', sessionId, key, emoji}); await load(true); } catch (e) { console.error('[project-threads] react', e?.message); }
      };
      const copy = async () => { try { await navigator.clipboard?.writeText(textOf()); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ } };
      const send = async () => {
        const t = draft.trim();
        if (!t || busy) return;
        setBusy(true);
        try { await request('act', {action: 'message.reply', sessionId, key, quote: textOf().slice(0, 300), text: t}); setDraft(''); setReplying(false); await load(true); }
        catch (e) { console.error('[project-threads] reply', e?.message); } finally { setBusy(false); }
      };
      const btn = (label, d, onClick, extra = {}) => h('button', {type: 'button', className: 'vpt-icon', 'aria-label': label, 'data-vx-tip': label, 'data-vx-tip-up': '', onClick, ...extra}, h(Glyph, {d}));
      return h('div', {className: 'vpt', style: {height: 'auto', overflow: 'visible'}},
        h('style', null, MA_CSS),
        h('div', {className: 'vpt-ma-bar', 'data-testid': 'vpt-msg-actions', ref: popRef},
          btn('Add reaction', 'M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM5.6 9.6c.6.8 1.4 1.2 2.4 1.2s1.8-.4 2.4-1.2M6 6.3h.01M10 6.3h.01', () => setPop(pop === 'emoji' ? null : 'emoji'), {'data-menu-toggle': '', 'aria-expanded': pop === 'emoji'}),
          btn('Reply', 'M6.5 4L3 7.5 6.5 11M3.5 7.5H10a3 3 0 0 1 3 3V12', () => setReplying(true)),
          btn(copied ? 'Copied' : 'Copy', 'M5.5 5.5V3.8c0-.7.6-1.3 1.3-1.3h5.4c.7 0 1.3.6 1.3 1.3v5.4c0 .7-.6 1.3-1.3 1.3h-1.7M3.8 5.5h5.4c.7 0 1.3.6 1.3 1.3v5.4c0 .7-.6 1.3-1.3 1.3H3.8c-.7 0-1.3-.6-1.3-1.3V6.8c0-.7.6-1.3 1.3-1.3z', () => void copy()),
          btn('More', 'M3.5 8h.01M8 8h.01M12.5 8h.01', () => setPop(pop === 'more' ? null : 'more'), {'data-menu-toggle': '', 'aria-expanded': pop === 'more'}),
          pop === 'emoji' ? h('div', {className: 'vpt-ma-pop vpt-ma-emoji', 'data-testid': 'vpt-msg-emoji'}, MA_EMOJI.map((e) => h('button', {key: e, type: 'button', 'aria-pressed': mine.includes(e), onClick: () => void react(e)}, e))) : null,
          pop === 'more' ? h('div', {className: 'vpt-menu vpt-ma-pop', role: 'menu', style: {top: 34, right: 0}},
            h('button', {type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => { setPop(null); setReplying(true); }}, h('span', {className: 'vpt-grow'}, 'Reply to this message')),
            h('button', {type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => { setPop(null); void copy(); }}, h('span', {className: 'vpt-grow'}, 'Copy text')),
            mine.length ? h('button', {type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: () => { setPop(null); void Promise.all(mine.map((e) => request('act', {action: 'message.react', sessionId, key, emoji: e}))).then(() => load(true)); }}, h('span', {className: 'vpt-grow'}, 'Remove my reactions')) : null) : null),
        mine.length ? h('div', {className: 'vpt-ma-marks', 'data-testid': 'vpt-msg-reactions'}, mine.map((e) => h('button', {key: e, type: 'button', className: 'vpt-ma-chip mine', title: 'Your reaction. Click to remove it.', onClick: () => void react(e)}, e, h('span', {style: {fontSize: 12, color: 'var(--dsw-alias-label-secondary,#9a9aa3)'}}, '1')))) : null,
        replies.map((r, i) => h('div', {key: i, className: 'vpt-ma-reply', 'data-testid': 'vpt-msg-reply'},
          h('svg', {width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: {flex: 'none', alignSelf: 'center'}}, h('path', {d: 'M3 3v5.5A2.5 2.5 0 0 0 5.5 11H13M10.5 8.5L13 11l-2.5 2.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round'})),
          h('span', {title: r.text}, 'You replied: ' + r.text))),
        replying ? h('div', {className: 'vpt-ma-box', 'data-testid': 'vpt-msg-replybox'},
          h('textarea', {rows: 1, autoFocus: true, 'aria-label': 'Reply to this message', placeholder: 'Reply to this message…', value: draft, onChange: (e) => setDraft(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Escape') { setReplying(false); setDraft(''); } if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }}),
          h('button', {type: 'button', className: 'vpt-btn', onClick: () => { setReplying(false); setDraft(''); }}, 'Cancel'),
          h('button', {type: 'button', className: 'vpt-btn vpt-primary', disabled: !draft.trim() || busy, onClick: () => void send()}, 'Send')) : null);
    }

    // ------------------------------------------------------------ the project chat, as Claude's
    // A project chat shows the conversation only: the project's name with a menu at the top left, the
    // settings and the Threads panel at the right, no tool calls, context notices or turn statistics,
    // and a small composer. Everything else is in the name's menu, which can also bring the full
    // view back ("Show activity and stats", kept in this browser). The marks sit on dsh's conversation
    // element: data-vx-pc (the header) and data-vx-pc-clean (the clean view); data-vx-pc-view shows the
    // view tabs (Trajectory and the rest) while one of them is open.
    const DETAILS_KEY = 'vx-project-chat-details';
    const PC_CSS = [
      // Every right panel's tabs as Claude's: the open tab is a raised button, the others plain.
      '[data-dockkit-strip-tabs]{gap:4px}',
      '[data-dockkit-tab]{border-radius:10px;border:1px solid transparent;background:transparent}',
      '[data-dockkit-tab]::before,[data-dockkit-tab]::after{display:none!important}',
      '[data-dockkit-tab][class*="_tabActive"]{background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));border-color:var(--dsw-alias-border-l2,rgba(0,0,0,.12));box-shadow:0 1px 2px rgba(0,0,0,.06)}',
      // The close button sits in the row after the label (dockkit puts it over the tab's right edge), seen on hover and on the open tab.
      '[data-dockkit-tab]{height:32px;padding:0 6px 0 12px!important;gap:4px}',
      '[data-dockkit-tab] [data-dockkit-tab-close]{position:static!important;display:inline-grid!important;place-items:center;flex:none;width:18px;height:18px;margin:0!important;border-radius:5px;visibility:hidden;opacity:.7}',
      '[data-dockkit-tab]:hover [data-dockkit-tab-close],[data-dockkit-tab][class*="_tabActive"] [data-dockkit-tab-close],[data-dockkit-tab] [data-dockkit-tab-close]:focus-visible{visibility:visible}',
      // As Claude's: Threads and Context stay; only the tabs added from + close.
      '[data-dockkit-tab]:has([data-vx-fixed-tab]) [data-dockkit-tab-close]{display:none!important}[data-dockkit-tab]:has([data-vx-fixed-tab]){padding-right:12px!important}',
      '[data-dockkit-tab]:focus:not(:focus-visible){outline:none!important;box-shadow:none}',
      '[data-dockkit-tab] [data-dockkit-tab-close]:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.16))}',
      '[data-dockkit-tab]:not([class*="_tabActive"]):hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.08))}',
      '.vpt-tabt{display:inline-flex;align-items:center;gap:7px}.vpt-tabic{flex:none}',
      '.vpt-badge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#2f6fe4;color:#fff;font-size:11.5px;font-weight:600;line-height:1;flex:none}',
      '[data-testid="pinned-projects"] .vpp-row[data-vx-waiting]::after{content:"";width:7px;height:7px;border-radius:50%;background:#2f6fe4;flex:none;margin-right:4px}',
      '[data-dockkit-tab]{width:auto!important;max-width:none!important;flex:none!important}[data-dockkit-tab] [data-dockkit-tab-title],[data-dockkit-tab] [data-dockkit-tab-title] *{max-width:none!important;overflow:visible!important;text-overflow:clip!important;-webkit-mask-image:none!important;mask-image:none!important}',
      // The header of a project chat.
      '[data-vx-pc] nav[aria-label="Session hierarchy"]{display:none!important}',
      '[data-vx-pc] [data-slot="conversation.session.header.actions"]>span[title]{display:none!important}',
      // As Claude's: the header row lines up with the side menu's logo row and the panel's tabs.
      '[data-vx-pc] [class*="wSkVaW_header"]{min-height:0!important;padding-top:4px!important;padding-bottom:4px!important}[data-vx-pc] [class*="_titleRow"]{min-height:0!important}',
      '[data-vx-pc] [class*="_titleCluster"]{flex:1 1 auto;max-width:none;min-width:0}',
      '[data-vx-pc] [class*="_headerActions"]{flex:1 1 auto;min-width:0;display:flex;align-items:center}',
      '[data-vx-pc] [data-slot="conversation.session.header.actions"]{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0}',
      '[data-vx-pc] [data-testid="project-settings-gear"]{margin-left:auto}',
      '[data-vx-pc] [data-testid="project-settings-gear"],[data-vx-pc] .sbt-btn,[data-vx-pc] [data-slot="conversation.session.header"] [data-context-menu-trigger]{width:34px;height:34px;border-radius:9px;display:inline-grid;place-items:center;padding:0;opacity:1}',
      '[data-vx-pc] [data-testid="project-settings-gear"]:hover,[data-vx-pc] .sbt-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}',
      '.vpt-pctitle{display:inline-flex;align-items:center;gap:10px;min-width:0;max-width:100%;border:0;background:none;color:inherit;font:inherit;font-size:15px;font-weight:500;padding:2px 8px 2px 2px;border-radius:10px;cursor:pointer}',
      '.vpt-pctitle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}.vpt-pctitle b{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.vpt-pctile{flex:none;width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:rgba(128,128,128,.12);color:var(--dsw-alias-label-secondary,#666)}',
            '.vpt-tip{position:fixed;z-index:2000;pointer-events:none;padding:5px 9px;border-radius:7px;background:#1f1f1e;color:#fff;font-size:12.5px;line-height:1.3;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.18)}',
      '.vpt-pcmenu{position:absolute;z-index:60;left:0;top:calc(100% + 6px);min-width:240px;padding:5px;border-radius:12px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-base,#fff));border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));box-shadow:0 12px 32px rgba(0,0,0,.16);font-size:13.5px}',
      // The clean view.
      '[data-vx-pc-clean]:not([data-vx-pc-view]) [data-slot="conversation.session.header"] :has(>[data-conversation-tabs]){display:none!important}',
      '[data-vx-pc-clean] .sbt [data-sidebar-tool]:not([data-sidebar-tool="project-threads"]){display:none!important}',
      '[data-vx-pc-clean] [data-chat-group-key^=\'["process"\']{display:none!important}',
      '[data-vx-pc-clean] [data-chat-flow-kind="turn-process"]:has(~[data-chat-flow-kind="turn-tail"]){display:none!important}',
      '[data-vx-pc-clean] [data-chat-flow-kind]:has([data-turn-trigger]){display:none!important}',
      '[data-vx-pc-clean] [data-slot="conversation.input.permission"],[data-vx-pc-clean] [data-slot="conversation.composer.dock"],[data-vx-pc-clean] .cl-wait:not(:has(button)),[data-vx-pc-clean] [data-testid="session-links"]{display:none!important}',
      // dsh's per-reply usage button (TurnUsagePanel), the context meter by the composer and the subagent model chip.
      '[data-vx-pc-clean] [class*="Q51KRG_root"],[data-vx-pc-clean] [class*="JObwrW_root"],[data-vx-pc-clean] [data-testid="subagent-models-trigger"]{display:none!important}',
      '[data-vx-pc-clean] [data-clock]{opacity:0;transition:opacity .15s}[data-vx-pc-clean] [data-chat-flow-kind]:hover [data-clock],[data-vx-pc-clean] [data-actions-reveal="always"] [data-clock]{opacity:1}',
      '.vpt-turn-label{display:flex;align-items:center;gap:6px;font-size:13px;color:var(--dsw-alias-label-secondary,#8a8a93);margin:18px 0 4px}',
    ].join('\n');
    function useRole(sessionId) {
      const [who, setWho] = useState(null);
      useEffect(() => {
        let alive = true;
        if (!sessionId) { setWho(null); return undefined; }
        void roleOf(sessionId).then((r) => { if (alive) setWho(r); });
        return () => { alive = false; };
      }, [sessionId]);
      return who;
    }
    function createProjectHeader(ctx) {
      return function ProjectChatHeader({sessionId}) {
        const who = useRole(sessionId);
        const ref = useRef(null);
        const [menu, setMenu] = useState(false), [items, setItems] = useState(null);
        const [details, setDetails] = useState(() => { try { return localStorage.getItem(DETAILS_KEY) === '1'; } catch { return false; } });
        const close = useCallback(() => setMenu(false), []);
        const menuRef = useDismiss(menu, close);
        const on = who?.role === 'coordinator' && Boolean(who.projectId);
        const root = () => ref.current?.closest('[data-slot="main.conversation"]') || null;
        useEffect(() => {
          const el = root();
          if (!on || !el) return undefined;
          el.setAttribute('data-vx-pc', '');
          if (details) el.removeAttribute('data-vx-pc-clean'); else el.setAttribute('data-vx-pc-clean', '');
          // Back on Chat, the view tabs hide again.
          const tabs = (e) => { const tab = e.target.closest?.('[data-conversation-tabs] [role="tab"]'); if (tab && tab === tab.parentElement.querySelector('[role="tab"]')) el.removeAttribute('data-vx-pc-view'); };
          el.addEventListener('click', tabs, true);
          return () => { el.removeEventListener('click', tabs, true); el.removeAttribute('data-vx-pc'); el.removeAttribute('data-vx-pc-clean'); el.removeAttribute('data-vx-pc-view'); };
        }, [on, details]);
        if (!on) return h('span', {ref, hidden: true});
        const openMenu = () => {
          const el = root();
          // The views and the panel tools dsh and the plugins put in the header, read when the menu opens.
          const views = el ? [...el.querySelectorAll('[data-conversation-tabs] [role="tab"]')].map((tab, i) => ({label: tab.textContent.trim(), first: i === 0, tab})) : [];
          const more = el?.querySelector('[aria-label="More conversation views"]');
          const tools = el ? [...el.querySelectorAll('.sbt [data-sidebar-tool]')].filter((b) => b.getAttribute('data-sidebar-tool') !== 'project-threads').map((b) => ({label: b.getAttribute('aria-label') || b.title, button: b})) : [];
          const r = ref.current?.getBoundingClientRect();
          setItems({views, more, tools, at: r ? {left: r.left, top: r.bottom + 6} : {left: 12, top: 56}});
          setMenu(!menu);
        };
        const pick = (fn) => () => { setMenu(false); fn(); };
        const showView = (v) => { const el = root(); if (v.first) el?.removeAttribute('data-vx-pc-view'); else el?.setAttribute('data-vx-pc-view', ''); v.tab.click(); };
        const toggleDetails = () => { const next = !details; try { localStorage.setItem(DETAILS_KEY, next ? '1' : '0'); } catch { /* private mode */ } setDetails(next); };
        const mi = (label, onClick, extra) => h('button', {key: label, type: 'button', role: 'menuitem', className: 'vpt-mi', onClick: pick(onClick)}, h('span', {className: 'vpt-grow'}, label), extra || null);
        const sep = (k) => h('div', {key: k, className: 'vpt-sep'});
        return h('span', {ref, style: {position: 'relative', minWidth: 0, display: 'inline-flex'}},
          h('span', {ref: menuRef, style: {position: 'relative', minWidth: 0, display: 'inline-flex'}},
            h('button', {type: 'button', className: 'vpt-pctitle', 'data-testid': 'vpt-project-title', 'data-menu-toggle': '', 'aria-haspopup': 'menu', 'aria-expanded': menu, title: who.projectName, onClick: openMenu},
              h('span', {className: 'vpt-pctile', 'aria-hidden': true}, h('svg', {width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: 'M6 6.5h12M5 10h14'}), h('rect', {x: 4, y: 13, width: 16, height: 6.5, rx: 1.8}))),
              h('b', null, who.projectName || 'Project'),
              h('svg', {width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: {flex: 'none', opacity: .7}}, h('path', {d: 'M4 6l4 4 4-4', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round'}))),
            menu && items ? ReactDOM.createPortal(h('div', {className: 'vpt-pcmenu vpt', role: 'menu', 'data-testid': 'vpt-project-menu', 'data-menu-toggle': '', style: {position: 'fixed', left: items.at.left, top: items.at.top, zIndex: 1000, height: 'auto', width: 'auto', minWidth: 240, overflow: 'visible'}},
              h('style', null, CSS),
              typeof window.__vxProjectSettings === 'function' ? mi('Project settings', () => window.__vxProjectSettings(who.projectId)) : null,
              mi('Instructions and files', () => openProjectPage(ctx, who.projectId)),
              items.views.length > 1 || items.more ? sep('s1') : null,
              ...(items.views.length > 1 ? items.views.slice(1).map((v) => mi(v.label, () => showView(v))) : []),
              items.more ? mi('More views', () => { root()?.setAttribute('data-vx-pc-view', ''); }) : null,
              items.tools.length ? sep('s2') : null,
              ...items.tools.map((t) => mi(t.label, () => t.button.click())),
              sep('s3'),
              mi('Show activity and stats', toggleDetails, h('span', {className: 'vpt-meta'}, details ? 'on' : 'off'))), document.body) : null));
      };
    }
    function mountProjectChatStyle() {
      if (typeof document === 'undefined') return () => {};
      const style = document.createElement('style');
      style.dataset.vx = 'project-chat';
      style.textContent = PC_CSS;
      document.head.append(style);
      // As Claude: a dark tip under the header's icon buttons, in place of the browser's own title box.
      const tip = document.createElement('div');
      tip.className = 'vpt-tip';
      tip.setAttribute('role', 'tooltip');
      let held = null;
      const hide = () => { tip.remove(); if (held?.el.isConnected && held.title) held.el.setAttribute('title', held.title); held = null; };
      const over = (e) => {
        const el = e.target.closest?.('[data-vx-pc] [data-slot="conversation.header"] button, [data-dockkit-tab] ~ button, [data-vx-tip]');
        if (!el || el === held?.el) return;
        hide();
        const label = el.getAttribute('data-vx-tip') || el.getAttribute('aria-label') || el.getAttribute('title');
        if (!label || el.textContent.trim()) return;
        held = {el, title: el.getAttribute('title')};
        el.removeAttribute('title');
        tip.textContent = label;
        document.body.append(tip);
        const r = el.getBoundingClientRect(), w = tip.offsetWidth;
        tip.style.left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + 'px';
        tip.style.top = (el.hasAttribute('data-vx-tip-up') ? r.top - tip.offsetHeight - 6 : r.bottom + 6) + 'px';
      };
      const out = (e) => { if (held && !held.el.contains(e.relatedTarget)) hide(); };
      document.addEventListener('mouseover', over, true);
      document.addEventListener('mouseout', out, true);
      document.addEventListener('mousedown', hide, true);
      return () => { hide(); style.remove(); document.removeEventListener('mouseover', over, true); document.removeEventListener('mouseout', out, true); document.removeEventListener('mousedown', hide, true); };
    }

    // ------------------------------------------------------------ the coordinator's reactions
    // Under the person's message in a project chat, as Claude: the emoji the coordinator put there (its react tool).
    // The row of a message is a column, so this element, first in it, is drawn last (order).
    const reactionCache = new Map();
    function reactionsOf(sessionId) {
      const hit = reactionCache.get(sessionId);
      if (hit && Date.now() - hit.at < 4000) return hit.promise;
      const promise = request('reactions?sessionId=' + encodeURIComponent(sessionId)).catch(() => ({reactions: []}));
      reactionCache.set(sessionId, {at: Date.now(), promise});
      return promise;
    }
    // As the server's (model.messageKey): letters and digits only, so Markdown does not matter.
    const messageKey = (text) => String(text || '').replace(/\]\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 80);
    function createReactions(ctx) {
      return function ProjectReaction(props) {
        const ref = useRef(null);
        const [emoji, setEmoji] = useState(null);
        const sessionId = props.sessionId || ctx.sidebarRight.mounted?.getSnapshot?.() || null;
        useEffect(() => {
          let alive = true;
          if (!sessionId) return undefined;
          const tick = async () => {
            const r = await roleOf(sessionId);
            if (r?.role !== 'coordinator' || !ref.current) { if (alive) setEmoji(null); return; }
            // The chain wraps this element in a display:contents box: the message row is above it.
            const row = (ref.current.closest('[data-slot="conversation.chat.user.before"]') || ref.current).parentElement;
            const bubble = row?.querySelector('[data-message-bubble]');
            const key = messageKey(bubble ? bubble.textContent : '');
            // A reply to one of the coordinator's messages: its quoted line reads as a quote.
            const d = await reactionsOf(sessionId);
            if (alive) setEmoji(d.reactions?.find((x) => x.key === key)?.emoji ?? null);
          };
          void tick();
          const timer = setInterval(() => { if (!document.hidden) void tick(); }, 5000);
          return () => { alive = false; clearInterval(timer); };
        }, [sessionId]);
        return h('span', {ref, 'data-testid': emoji ? 'vpt-reaction' : undefined, title: emoji ? 'Reaction from the coordinator' : undefined,
          style: emoji ? {order: 9, display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, lineHeight: '20px', padding: '1px 8px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3))', background: 'var(--dsw-alias-bg-layer-1,transparent)'} : {order: 9, display: 'none'}},
          emoji ? [h('span', {key: 'e'}, emoji), h('span', {key: 'n', style: {fontSize: 12, color: 'var(--dsw-alias-label-secondary,#9a9aa3)'}}, '1')] : null);
      };
    }

    // ------------------------------------------------------------ opening a project, auto-open
    // project-memory's Projects page calls window.__vxProjectChat(projectId) when a project is
    // opened: the project chat opens instead (made at first use). It answers false when it cannot.
    function installProjectChat(ctx) {
      window.__vxProjectChat = (projectId) => {
        if (!projectId) return false;
        void request('act', {action: 'coordinator.ensure', projectId}).then((r) => {
          roles.delete(r.sessionId);
          ctx.uiWorkspace.openSession(r.sessionId);
        }).catch((error) => {
          console.error('[project-threads] project chat failed', error?.message ?? String(error));
          openProjectPage(ctx, projectId);
        });
        return true;
      };
      return () => { delete window.__vxProjectChat; };
    }
    // A project chat on screen gets its Threads panel, once per page load (a closed panel stays closed).
    function watchMounted(ctx) {
      const opened = new Set();
      let alive = true, timer = null, last = null;
      const tick = async () => {
        try {
          const sessionId = ctx.sidebarRight.mounted?.getSnapshot?.();
          if (sessionId && sessionId !== last && !opened.has(sessionId) && !document.hidden) {
            last = sessionId;
            const r = await roleOf(sessionId);
            if (alive && r?.role === 'coordinator' && ctx.sidebarRight.mounted.getSnapshot() === sessionId) {
              opened.add(sessionId);
              const tabs = ctx.sidebarRight.openTabs?.getSnapshot?.() ?? [];
              const has = (kind) => tabs.some((tb) => tb.sessionId === sessionId && tb.kind === kind);
              // As Claude: Threads and Context side by side, Threads in front.
              if (!has(KIND)) openTab(ctx);
              if (!has(CONTEXT_KIND)) { openTab(ctx, CONTEXT_KIND); openTab(ctx); }
            }
          } else if (!sessionId) last = null;
        } catch { /* next tick */ }
        if (alive) timer = setTimeout(tick, 1200);
      };
      timer = setTimeout(tick, 600);
      return () => { alive = false; clearTimeout(timer); };
    }

    // ?session=<id> (Open in new window, Copy link): opens that session, then leaves the address clean.
    function openLinkedSession(ctx) {
      let timer = null;
      try {
        const params = new URLSearchParams(location.search);
        const id = params.get('session');
        if (id && /^[\w.-]{1,200}$/.test(id)) {
          params.delete('session');
          history.replaceState(history.state, '', location.pathname + (String(params) ? '?' + params : '') + location.hash);
          timer = setTimeout(() => { try { ctx.uiWorkspace.openSession(id); } catch (e) { console.error('[project-threads] open', e?.message ?? String(e)); } }, 300);
        }
      } catch { /* no link */ }
      return () => clearTimeout(timer);
    }
    // ------------------------------------------------------------ the session tree's hierarchy
    // A thread works in a folder of its own (a clone, a Coder workspace), so dsh's tree lists it
    // under that folder, away from its project chat. Here each project chat row gets the threads it
    // started nested under it, and those rows leave the other folder; only while the project chat
    // row is on screen, so a thread never goes out of reach. dsh has no slot for it: an element is
    // placed after the row (found by dsh's data-row-key), as project-memory's Pinned list does.
    const TREE_CSS = '.vpt-tree{position:relative;margin:0 0 2px 22px;padding-left:10px;border-left:1.5px solid var(--dsw-alias-border-primary,rgba(128,128,128,.28))}.vpt-tree-row{display:flex;align-items:center;gap:8px;width:100%;border:0;background:none;color:var(--dsw-alias-label-primary,#ddd);font:inherit;font-size:13.5px;height:30px;padding:0 8px;border-radius:8px;cursor:pointer;text-align:left}.vpt-tree-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.14))}.vpt-tree-row[aria-current=true]{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.2))}.vpt-tree-row b{font-weight:400;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vpt-tree-row i{font-style:normal;font-size:12px;color:var(--dsw-alias-label-secondary,#9a9aa3);flex:none}.vpt-tree-row.done b{color:var(--dsw-alias-label-secondary,#9a9aa3)}.vpt-tree-st{width:11px;height:11px;border-radius:50%;flex:none;border:1.5px solid #9aa0a6}.vpt-tree-st.working{border-color:#4d6bfe;border-right-color:transparent;animation:vpt-tree-spin .8s linear infinite}.vpt-tree-st.blocked{background:#e0912a;border-color:#e0912a}.vpt-tree-st.failed{background:#d4483b;border-color:#d4483b}.vpt-tree-st.done{background:#2e9d5b;border-color:#2e9d5b}.vpt-tree-st.idle{border-style:dashed}@keyframes vpt-tree-spin{to{transform:rotate(360deg)}}.vpt-tree-more{border:0;background:none;color:var(--dsw-alias-label-secondary,#9a9aa3);font:inherit;font-size:12.5px;padding:3px 8px;cursor:pointer}[class*="_collapsed"] .vpt-tree{display:none}';
    const TREE_SHOWN = 6;
    const shortAgo = (iso) => {
      const t = Date.parse(iso); if (!Number.isFinite(t)) return '';
      const m = Math.max(0, (Date.now() - t) / 60000);
      return m < 1 ? 'now' : m < 60 ? Math.floor(m) + 'min' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd';
    };
    /** The tree's rows to hide: the threads of each project chat whose row is shown. */
    function treeHideRules(projects, shown) {
      const key = (id) => '[data-row-key="session:' + window.CSS.escape(String(id)) + '"]';
      const hide = [];
      for (const p of projects) for (const c of p.coordinators) if (shown.has(c)) for (const t of p.threads) hide.push(key(t.id));
      return hide.length ? [...new Set(hide)].join(',\n') + '{display:none!important}' : '';
    }
    /** The element of a row that sits in the tree's list (dsh wraps a session row in a hover card). */
    function listItemOf(row) {
      let el = row;
      while (el.parentElement && el.parentElement !== document.body && el.parentElement.querySelectorAll('[data-row-key]').length <= 1) el = el.parentElement;
      return el;
    }
    function mountTree(ctx) {
      if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
      const style = document.createElement('style'); style.textContent = TREE_CSS;
      const filter = document.createElement('style');
      document.head.append(style, filter);
      let projects = [], live = true, current = null;
      const boxes = new Map(); // coordinatorId -> element
      const unfolded = new Set();
      const open = (id) => { try { ctx.uiWorkspace.openSession(id); current = id; paintAll(); } catch (e) { console.error('[project-threads] open', e?.message ?? String(e)); } };
      const paint = (box, p) => {
        box.replaceChildren();
        const list = unfolded.has(p.projectId) ? p.threads : p.threads.slice(0, TREE_SHOWN);
        for (const t of list) {
          const row = document.createElement('button'); row.type = 'button'; row.className = 'vpt-tree-row' + (t.state === 'done' ? ' done' : '');
          row.dataset.thread = t.id; row.title = t.title; row.setAttribute('aria-current', String(current === t.id));
          const st = document.createElement('span'); st.className = 'vpt-tree-st ' + t.state; st.setAttribute('aria-label', t.state);
          const name = document.createElement('b'); name.textContent = t.title;
          const age = document.createElement('i'); age.textContent = (t.progress && t.state !== 'done' ? t.progress.done + '/' + t.progress.total + ' · ' : '') + shortAgo(t.updatedAt);
          row.append(st, name, age);
          row.addEventListener('click', (e) => { e.stopPropagation(); open(t.id); });
          box.append(row);
        }
        if (p.threads.length > TREE_SHOWN) {
          const more = document.createElement('button'); more.type = 'button'; more.className = 'vpt-tree-more';
          more.textContent = unfolded.has(p.projectId) ? 'Show less' : 'Show ' + (p.threads.length - TREE_SHOWN) + ' more';
          more.addEventListener('click', (e) => { e.stopPropagation(); if (unfolded.has(p.projectId)) unfolded.delete(p.projectId); else unfolded.add(p.projectId); paintAll(); });
          box.append(more);
        }
      };
      const place = () => {
        const shown = new Set();
        for (const p of projects) {
          // The threads go under the newest project chat on screen.
          const at = p.coordinators.find((c) => document.querySelector('[data-row-key="session:' + window.CSS.escape(c) + '"]')?.getClientRects().length > 0);
          for (const c of p.coordinators) if (c !== at && boxes.has(c)) { boxes.get(c).remove(); boxes.delete(c); }
          if (!at || !p.threads.length) continue;
          shown.add(at);
          const item = listItemOf(document.querySelector('[data-row-key="session:' + window.CSS.escape(at) + '"]'));
          let box = boxes.get(at);
          if (!box) { box = document.createElement('div'); box.className = 'vpt-tree'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Threads of this project chat'); box.dataset.testid = 'vpt-tree'; box.dataset.coordinator = at; boxes.set(at, box); paint(box, p); }
          if (item.nextElementSibling !== box) item.after(box);
        }
        for (const [c, box] of boxes) if (!projects.some((p) => p.coordinators.includes(c))) { box.remove(); boxes.delete(c); }
        const rules = treeHideRules(projects.map((p) => ({...p, coordinators: p.coordinators.filter((c) => shown.has(c))})), shown);
        if (filter.textContent !== rules) filter.textContent = rules;
      };
      const paintAll = () => { for (const [c, box] of boxes) { const p = projects.find((x) => x.coordinators.includes(c)); if (p) paint(box, p); } };
      const load = () => request('/api/project-threads/tree').then((d) => { if (!live) return; projects = d.projects || []; paintAll(); place(); }).catch(() => {});
      let queued = false;
      const observer = new MutationObserver((records) => {
        if (queued || records.every((r) => [...boxes.values()].some((b) => b.contains(r.target)))) return;
        queued = true; requestAnimationFrame(() => { queued = false; place(); });
      });
      observer.observe(document.body, {childList: true, subtree: true});
      const every = setInterval(() => { if (!document.hidden) void load(); }, 15000);
      let timer = null;
      const off = (() => { try { return ctx.sessions?.list?.subscribe?.(() => { clearTimeout(timer); timer = setTimeout(load, 1500); }) ?? (() => {}); } catch { return () => {}; } })();
      void load();
      return () => { live = false; observer.disconnect(); clearInterval(every); clearTimeout(timer); off(); for (const b of boxes.values()) b.remove(); style.remove(); filter.remove(); };
    }
    function apply(ctx) {
      ctx.effect(() => {
        const disposers = [];
        disposers.push(ctx.sidebarRightTabs.register({
          id: TYPE_ID, kind: KIND, priority: 'extension', title: () => 'Threads',
          guide: [{id: 'open', order: 20, title: () => 'Threads', description: () => 'The threads of this project: what each one does, what waits on you, their pull requests.', icon: GuideIcon}],
        }));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({name: 'sidebar.right.pane.tab', key: TYPE_ID, inject: (sessionId) => ({ctx, sessionId})}, ThreadsBody)));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({name: 'sidebar.right.pane.tab.title', key: TYPE_ID, inject: () => ({})}, TabTitle)));
        disposers.push(ctx.sidebarRightTabs.register({
          id: CONTEXT_ID, kind: CONTEXT_KIND, priority: 'extension', title: () => 'Context',
          guide: [{id: 'open', order: 21, title: () => 'Context', description: () => 'What every chat of this project is given: its instructions, files, repository and memory.', icon: ContextIcon}],
        }));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({name: 'sidebar.right.pane.tab', key: CONTEXT_ID, inject: (sessionId) => ({ctx, sessionId})}, ContextBody)));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({name: 'sidebar.right.pane.tab.title', key: CONTEXT_ID, inject: () => ({})}, ContextTitle)));
        disposers.push(ctx.sidebarRightTabs.register({
          id: SCHEDULED_ID, kind: SCHEDULED_KIND, priority: 'extension', title: () => 'Scheduled',
          guide: [{id: 'open', order: 22, title: () => 'Scheduled tasks', description: () => 'Work this project runs on a schedule: each run is a thread that reports to the project chat.', icon: ClockIcon}],
        }));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({name: 'sidebar.right.pane.tab', key: SCHEDULED_ID, inject: (sessionId) => ({ctx, sessionId})}, ScheduledBody)));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({name: 'sidebar.right.pane.tab.title', key: SCHEDULED_ID, inject: () => ({})}, ScheduledTitle)));
        disposers.push(ctx.sidebarRightTabs.register({
          id: ARTIFACT_ID, kind: ARTIFACT_KIND, priority: 'extension', patterns: [ARTIFACT_PREFIX + '[\\s\\S]+'],
          title: (address) => pinTitles.get(artifactOfAddress(address)) || 'Artifact',
        }));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({name: 'sidebar.right.pane.tab', key: ARTIFACT_ID, inject: (sessionId) => ({ctx, sessionId})}, ArtifactTabBody)));
        disposers.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({name: 'sidebar.right.pane.tab.title', key: ARTIFACT_ID, inject: () => ({})}, ArtifactTabTitle)));
        disposers.push(installPlusMenu(ctx));
        disposers.push(openLinkedSession(ctx));
        disposers.push(ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({name: 'conversation.input.dock', id: 'project-threads', order: 13}, createDock())));
        disposers.push(ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({name: 'conversation.chat.turnTail', id: 'project-threads-links', inject: (sessionId) => ({sessionId})}, createTurnLinks(ctx))));
        // The person's own messages only (a [Thread report] notice has a source of its own).
        disposers.push(ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({name: 'conversation.chat.user.before', id: 'project-threads-reactions',
          select: (owner) => owner?.kind === 'user' && [undefined, null, 'user'].includes(owner.source?.kind) ? {} : null}, createReactions(ctx))));
        disposers.push(mountProjectChatStyle());
        disposers.push(mountWaitingDots());
        disposers.push(ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({name: 'conversation.session.header.actions', id: 'project-chat-title', order: 1, label: 'Project'}, createProjectHeader(ctx))));
        disposers.push(installProjectChat(ctx));
        disposers.push(watchMounted(ctx));
        disposers.push(mountTree(ctx));
        return () => { for (const dispose of disposers.reverse()) if (typeof dispose === 'function') dispose(); };
      }, 'project-threads: panel, dock and project chat');
    }
    return {inject: ['slots', 'layout', 'uiWorkspace', 'sessions', 'conversation', 'sidebarRight', 'sidebarRightTabs'], apply};
  },
});
