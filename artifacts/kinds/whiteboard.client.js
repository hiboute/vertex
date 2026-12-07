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
