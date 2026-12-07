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
