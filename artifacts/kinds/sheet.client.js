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
