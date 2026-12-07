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
