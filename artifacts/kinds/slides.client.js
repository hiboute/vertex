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
