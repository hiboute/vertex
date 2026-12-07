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
