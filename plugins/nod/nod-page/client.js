window.__ModuleLoader__.load({
  id: '@vertex-harness/nod-page',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;
    const css = `.vnod{height:100%;overflow:auto;padding:28px 32px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font:14px/1.5 system-ui}
.vnod header{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:18px}.vnod header>div.vnod-title{flex:1;min-width:200px}.vnod h1{font-size:24px;margin:0}
.vnod h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-secondary,#777);margin:22px 0 8px;font-weight:500}.vnod h2:first-child{margin-top:0}
.vnod p{margin:4px 0}.vnod .vnod-muted,.vnod small{color:var(--dsw-alias-label-secondary,#777)}.vnod small{font-size:12.5px}
.vnod-logo{width:46px;height:46px;border-radius:13px;background:linear-gradient(135deg,#ff7a45,#ff4d6d);color:#fff;display:grid;place-items:center;font-size:24px;font-weight:700;flex:none}
.vnod-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:26px;align-items:start}
.vnod-card{border:1px solid var(--dsw-alias-border-l3,#8884);background:var(--dsw-alias-bg-base,Canvas);border-radius:14px;padding:12px 14px;margin-bottom:10px}
.vnod-me{background:var(--dsw-alias-bg-layer-1,#8881);border-radius:16px;padding:9px 13px;margin:10px 0 10px auto;max-width:78%;width:fit-content;white-space:pre-wrap;word-break:break-word}
.vnod-it{margin:10px 0;white-space:pre-wrap;word-break:break-word}.vnod-it .vnod-who{display:flex;gap:7px;align-items:center;font-weight:600;margin-bottom:3px}
.vnod-dot{width:20px;height:20px;border-radius:6px;background:linear-gradient(135deg,#ff7a45,#ff4d6d);color:#fff;display:inline-grid;place-items:center;font-size:11px;font-weight:700}
.vnod-appr{border-color:#f5c451;background:color-mix(in srgb,#fde68a 22%,var(--dsw-alias-bg-base,Canvas))}.vnod-appr strong{display:block;margin-bottom:4px}
.vnod-fields{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:6px 0;font-size:13px}.vnod-fields span:nth-child(odd){color:var(--dsw-alias-label-secondary,#777)}
.vnod-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.vnod button{background:var(--dsw-alias-bg-layer-1,#8881);border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:8px;color:inherit;padding:6px 12px;font:inherit;cursor:pointer}.vnod button:disabled{opacity:.5;cursor:default}
.vnod button.vnod-p{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#3b6ff0));border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}
.vnod-chip{display:inline-flex;gap:6px;align-items:center;border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:999px;padding:3px 11px;font-size:12.5px}.vnod-chip i{width:8px;height:8px;border-radius:50%;background:#16a34a;display:inline-block}.vnod-chip.busy i{background:#d97706;animation:vnodp 1.2s infinite}
@keyframes vnodp{50%{opacity:.3}}
.vnod-comp{border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:16px;padding:10px 12px;margin-top:14px;background:var(--dsw-alias-bg-base,Canvas);position:sticky;bottom:0}
.vnod-comp textarea{width:100%;box-sizing:border-box;border:0;background:transparent;color:inherit;font:inherit;resize:none;min-height:48px;outline:none}
.vnod-sch{display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l3,#8884);font-size:13.5px}.vnod-sch>div{flex:1;min-width:0}.vnod-sch small{white-space:nowrap}
.vnod-screen{width:100%;border-radius:10px;border:1px solid var(--dsw-alias-border-l3,#8884);display:block;background:#0f1115}
.vnod-sug{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.vnod-sug button{font-size:12.5px;border-radius:999px;padding:4px 11px}
.vnod .vnod-err{color:var(--dsw-alias-state-error-primary,#d33)}.vnod a{color:inherit}
.vnod-narrow{display:none}
.vnod-it{white-space:normal}.vnod-md p{margin:0 0 8px}.vnod-md ul,.vnod-md ol,.vnod-pres ul{margin:4px 0 8px;padding-left:22px}.vnod-md li{margin:2px 0}.vnod-md code,.vnod code{font:12.5px ui-monospace,monospace;background:var(--dsw-alias-bg-layer-1,#8881);padding:1px 5px;border-radius:5px}
.vnod-pres{max-width:640px;padding:14px 16px;margin-top:8px}.vnod-pres-title{font-weight:600;font-size:15px;margin-bottom:6px}
.vnod-item{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--dsw-alias-border-l3,#8884)}.vnod-item:first-child{border-top:0;padding-top:2px}.vnod-item-main{flex:1;min-width:0}.vnod-item-title{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.vnod-item-side{display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex:none;text-align:right}.vnod-open{text-decoration:none;font-size:15px;opacity:.7}.vnod-rank{width:20px;height:20px;border-radius:50%;background:var(--dsw-alias-bg-layer-1,#8882);display:inline-grid;place-items:center;font-size:11.5px;font-weight:600}
.vnod-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}.vnod-tiles .vnod-item{flex-direction:column;border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:10px;padding:10px}.vnod-tiles .vnod-item-side{align-items:flex-start;text-align:left}
.vnod-pill{display:inline-block;font-size:11px;line-height:1.5;padding:0 7px;border-radius:999px;background:color-mix(in srgb,#ff4d6d 14%,transparent);color:#e0315a;font-weight:500}.vnod-pill.vnod-tag{background:var(--dsw-alias-bg-layer-1,#8882);color:inherit}
.vnod-pill.vnod-done{background:#16a34a22;color:#15803d}.vnod-pill.vnod-waiting,.vnod-pill.vnod-new{background:#d9770622;color:#b45309}.vnod-pill.vnod-failed{background:#dc262622;color:#dc2626}
.vnod-warn{color:#b45309;font-size:13px}.vnod-thumb{width:64px;height:64px;object-fit:cover;border-radius:8px;flex:none}.vnod-thumb-l{width:140px;height:auto;max-height:140px}.vnod-img{max-width:100%;border-radius:10px;display:block}
.vnod-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin:8px 0}.vnod-stats>div{display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1,#8881);border-radius:10px;padding:8px 10px}.vnod-stats strong{font-size:18px}
.vnod-scroll{overflow-x:auto}.vnod-table{border-collapse:collapse;width:100%;font-size:13px}.vnod-table th,.vnod-table td{padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l3,#8884);text-align:left;vertical-align:top}.vnod-table tbody th{font-weight:500;color:var(--dsw-alias-label-secondary,#777)}.vnod-win{background:#16a34a14}.vnod-best{font-weight:600;color:#15803d}
.vnod-quiet{opacity:.6}.vnod-clash{color:#dc2626}.vnod-alt{margin-top:10px;padding-top:10px;border-top:1px dashed var(--dsw-alias-border-l3,#8884);font-size:13px}.vnod-body{white-space:pre-wrap;background:var(--dsw-alias-bg-layer-1,#8881);border-radius:8px;padding:8px 10px;margin:6px 0;font-size:13.5px}
.vnod-bar{display:grid;grid-template-columns:minmax(70px,30%) 1fr auto;gap:8px;align-items:center;font-size:13px;margin:3px 0}.vnod-bar>div{background:var(--dsw-alias-bg-layer-1,#8881);border-radius:4px;height:10px}.vnod-bar i{display:block;height:100%;border-radius:4px;min-width:2px}.vnod-svg{width:100%;max-height:180px}.vnod-sw{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px}
.vnod-seats{display:flex;flex-direction:column;gap:2px;margin-top:4px}.vnod-seats>div{display:flex;gap:8px;align-items:center}.vnod-seats small{width:22px}.vnod-seat-g{display:inline-flex;gap:2px}.vnod-seat{width:14px;height:14px;border-radius:3px;display:inline-block;background:#8883}.vnod-seat-available{background:#16a34a88}.vnod-seat-unavailable{background:#8885}.vnod-seat-none{visibility:hidden}.vnod-seat-rec{outline:2px solid #4d6bfe}
.vnod-node{border:1px solid var(--dsw-alias-border-l3,#8884);border-radius:8px;padding:3px 9px;font-size:13px}.vnod-src{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l3,#8884);font-size:12px}.vnod-src a{color:var(--dsw-alias-label-secondary,#777)}
.vnod button.vnod-mini{padding:2px 9px;font-size:12px}.vnod-rec{background:#16a34a0d}
.vnod-choices{display:flex;flex-direction:column;gap:6px;margin-top:8px;max-width:520px}.vnod-choices button{text-align:left;display:flex;flex-direction:column;gap:1px}.vnod-choices button.vnod-on{border-color:var(--dsw-alias-brand-primary,#3b6ff0)}.vnod-choices button.vnod-p{align-self:flex-start}
.vnod-file{font-size:13px}
@media(max-width:900px){.vnod{padding:16px}.vnod-grid{grid-template-columns:1fr}.vnod-me{max-width:90%}.vnod-wide{display:none}.vnod-narrow{display:block}.vnod-comp{position:static}}`;
    const BASE = '/api/nod/';
    const flags = { site: null };
    const call = async (path, body) => {
      const init = { credentials: 'same-origin', cache: 'no-store' };
      if (body) Object.assign(init, { method: 'POST', headers: { 'content-type': 'application/json', 'x-harness': '1' }, body: JSON.stringify(body) });
      const response = await fetch(BASE + path, init);
      const value = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(value.error ?? `Request failed (${response.status})`);
      return value;
    };
    const time = (iso) => { if (!iso) return ''; const d = new Date(iso); const today = new Date().toDateString() === d.toDateString(); return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
    const when = (s) => (s.running ? 'running now' : s.nextRun ? `next ${time(s.nextRun)}` : s.enabled ? '' : 'paused');

    // ---- Nod's message text (a light Markdown) and its cards (Nod's presentation schema) ----
    const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);
    // A Nod page path (/apps, /tasks/...) opens on Nod's own site.
    const nodUrl = (u) => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') && flags.site ? flags.site.replace(/\/$/, '') + u : safeUrl(u));
    const fileUrl = (id) => `${BASE}file?id=${encodeURIComponent(id)}`;
    const ext = (url, label, key) => h('a', { key, href: url, target: '_blank', rel: 'noopener noreferrer' }, label);

    function inline(text, key = 'i') {
      const out = [];
      const re = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[([^\]]+)\]\((https:\/\/[^)\s]+)\))|(https:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
      let last = 0; let m; let n = 0;
      while ((m = re.exec(text))) {
        if (m.index > last) out.push(text.slice(last, m.index));
        const k = `${key}-${n++}`;
        if (m[2]) out.push(h('strong', { key: k }, m[2]));
        else if (m[4]) out.push(h('code', { key: k }, m[4]));
        else if (m[6]) out.push(ext(m[7], m[6], k));
        else if (m[8]) out.push(ext(m[8], m[8], k));
        last = re.lastIndex;
      }
      if (last < text.length) out.push(text.slice(last));
      return out;
    }

    function Md({ text }) {
      const blocks = []; let list = null; let para = [];
      const flush = () => { if (para.length) blocks.push({ t: 'p', lines: para }); para = []; };
      for (const raw of String(text).split('\n')) {
        const line = raw.replace(/\s+$/, '');
        const bullet = line.match(/^\s*[-*•]\s+(.*)$/); const num = line.match(/^\s*(\d+)[.)]\s+(.*)$/); const head = line.match(/^#{1,4}\s+(.*)$/);
        if (bullet || num) {
          flush(); const kind = bullet ? 'ul' : 'ol';
          if (!list || list.t !== kind) { list = { t: kind, items: [] }; blocks.push(list); }
          list.items.push(bullet ? bullet[1] : num[2]); continue;
        }
        list = null;
        if (!line.trim()) { flush(); continue; }
        if (head) { flush(); blocks.push({ t: 'h', text: head[1] }); continue; }
        para.push(line);
      }
      flush();
      return h('div', { className: 'vnod-md' }, blocks.map((b, i) =>
        b.t === 'p' ? h('p', { key: i }, b.lines.flatMap((l, j) => (j ? [h('br', { key: `b${j}` }), ...inline(l, `${i}.${j}`)] : inline(l, `${i}.${j}`))))
          : b.t === 'h' ? h('p', { key: i }, h('strong', null, inline(b.text, `${i}`)))
            : h(b.t, { key: i }, b.items.map((it, j) => h('li', { key: j }, inline(it, `${i}.${j}`))))));
    }

    const Pill = ({ children, tone }) => h('span', { className: `vnod-pill${tone ? ` vnod-${tone}` : ''}` }, children);
    const Facts = ({ items }) => h('div', { className: 'vnod-fields' }, items.flatMap((f, i) => [h('span', { key: `l${i}` }, f.label), h('span', { key: `v${i}`, style: f.strong ? { fontWeight: 600 } : null }, f.value)]));
    const Photo = ({ image, alt }) => (image && typeof image === 'object' && image.artifactId ? h('img', { className: 'vnod-thumb', src: fileUrl(image.artifactId), alt: image.alt || alt || '', loading: 'lazy' }) : null);
    const Status = ({ s }) => (s ? h(Pill, { tone: s.tone }, s.label) : null);
    const Place = ({ p }) => h('span', null, h('strong', null, p.place), p.time ? ` ${p.time}` : '', p.note ? h('small', null, ` ${p.note}`) : null);

    function Copy({ value }) {
      const [done, setDone] = useState(false);
      return h('button', { className: 'vnod-mini', onClick: () => { navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); } }, done ? 'Copied' : 'Copy');
    }

    function ItemsCard({ p, onPick, busy }) {
      const ranked = p.ranked;
      return h('div', { className: p.layout === 'tiles' ? 'vnod-tiles' : null },
        p.label && h('small', null, p.label),
        p.items.map((it, i) => h('div', { key: i, className: 'vnod-item' },
          h(Photo, { image: it.image, alt: it.title }),
          h('div', { className: 'vnod-item-main' },
            h('div', { className: 'vnod-item-title' },
              ranked && h('span', { className: 'vnod-rank' }, i + 1),
              h('strong', null, it.title),
              it.badge && h(Pill, null, it.badge),
              (it.tags || []).map((t) => h(Pill, { key: t, tone: 'tag' }, t)),
              h(Status, { s: it.status })),
            it.sub && h('div', { className: 'vnod-muted' }, it.sub),
            it.route && h('div', null, h(Place, { p: it.route.from }), ' → ', (it.route.middle || []).map((m) => `${m} → `), h(Place, { p: it.route.to }), it.route.duration ? h('small', null, ` · ${it.route.duration}`) : null),
            (it.journeys || []).map((j, k) => h('div', { key: k }, h('small', null, j.label, j.summary ? ` · ${j.summary}` : ''), j.legs.map((l, x) => h('div', { key: x }, h(Place, { p: l.from }), ' → ', h(Place, { p: l.to }), h('small', null, ` ${l.name}${l.detail ? ` · ${l.detail}` : ''}`))))),
            it.detail && h('div', { className: 'vnod-muted' }, it.detail),
            it.facts && h(Facts, { items: it.facts }),
            it.warning && h('div', { className: 'vnod-warn' }, it.warning),
            p.pick && h('button', { className: 'vnod-mini', style: { marginTop: 6 }, disabled: busy, onClick: () => onPick(it.title) }, 'Choose')),
          (it.value || it.url) && h('div', { className: 'vnod-item-side' },
            it.value && h('strong', null, it.value), it.valueSub && h('small', null, it.valueSub),
            safeUrl(it.url) && h('a', { href: it.url, target: '_blank', rel: 'noopener noreferrer', title: 'Open', className: 'vnod-open' }, '↗')))),
        p.note && h('small', null, p.note));
    }

    function FactsCard({ p }) {
      const action = p.action && nodUrl(p.action.url);
      return h('div', null,
        (p.status || p.reference) && h('div', { className: 'vnod-row' }, h(Status, { s: p.status }), p.reference && h('span', null, h('small', null, `${p.reference.label} `), h('code', null, p.reference.value), ' ', h(Copy, { value: p.reference.value }))),
        p.stats && h('div', { className: 'vnod-stats' }, p.stats.map((s, i) => h('div', { key: i }, h('small', null, s.label), h('strong', null, s.value), s.sub && h('small', null, s.sub)))),
        p.items && p.items.length > 0 && h('div', { className: 'vnod-fields' }, p.items.flatMap((f, i) => [h('span', { key: `l${i}` }, f.label), h('span', { key: `v${i}`, style: f.strong ? { fontWeight: 600 } : null }, f.value, f.copy ? [' ', h(Copy, { key: 'c', value: f.value })] : null)])),
        action && h('p', null, ext(action, `${p.action.label || 'Open'} ↗`, 'a')),
        p.note && h('small', null, p.note));
    }

    function CompareCard({ p, onPick, busy }) {
      const cols = p.columns.map((c) => (typeof c === 'string' ? { label: c } : c));
      return h('div', null,
        p.verdict && h('p', null, h('strong', null, p.verdict)),
        h('div', { className: 'vnod-scroll' }, h('table', { className: 'vnod-table' },
          h('thead', null, h('tr', null, h('th'), cols.map((c, i) => h('th', { key: i, className: p.winner === i ? 'vnod-win' : null },
            h(Photo, { image: c.image, alt: c.label }),
            safeUrl(c.url) ? ext(c.url, c.label, 'l') : c.label, c.sub && h('div', null, h('small', null, c.sub)),
            p.pick && h('div', null, h('button', { className: 'vnod-mini', disabled: busy, onClick: () => onPick(c.label) }, 'Choose')))))),
          h('tbody', null, p.rows.map((r, i) => h('tr', { key: i }, h('th', null, r.label), r.values.map((v, j) => h('td', { key: j, className: r.best === j ? 'vnod-best' : null }, v))))))),
        p.note && h('small', null, p.note));
    }

    const ScheduleCard = ({ p }) => h('div', null, p.items.map((it, i) => h('div', { key: i, className: `vnod-sch${it.quiet ? ' vnod-quiet' : ''}${it.clash ? ' vnod-clash' : ''}` },
      h('small', { style: { width: 120, flex: 'none' } }, [it.day, it.start + (it.end ? `–${it.end}` : '')].filter(Boolean).join(' · ')),
      h('div', null, h('div', null, it.title, it.clash ? h(Pill, { tone: 'failed' }, 'clash') : null), it.detail && h('small', null, it.detail)))), p.note && h('small', null, p.note));

    function Booking({ b, small }) {
      return h('div', { className: small ? 'vnod-alt' : null },
        h('div', { className: 'vnod-row' }, h('strong', null, b.name), h(Pill, { tone: b.status === 'confirmed' ? 'done' : b.status === 'cancelled' ? 'failed' : 'waiting' }, b.status), safeUrl(b.url) && ext(b.url, '↗', 'u')),
        b.photos && h('div', { className: 'vnod-row' }, b.photos.map((ph, i) => h(Photo, { key: i, image: ph }))),
        h(Facts, { items: b.facts }),
        b.rating && h('small', null, `${b.rating.value}/${b.rating.scale}${b.rating.count ? ` (${b.rating.count})` : ''} on ${b.rating.sourceLabel}`),
        b.notes && h('ul', null, b.notes.map((n, i) => h('li', { key: i }, n))));
    }

    const DraftCard = ({ p }) => h('div', null,
      h('div', { className: 'vnod-row' }, p.status && h(Pill, { tone: p.status === 'sent' ? 'done' : 'waiting' }, p.status), p.via && h('small', null, p.via), p.when && h('small', null, p.when)),
      h(Facts, { items: [p.from && { label: 'From', value: p.from }, { label: 'To', value: p.to.join(', ') }, p.cc && { label: 'Cc', value: p.cc.join(', ') }, p.subject && { label: 'Subject', value: p.subject }].filter(Boolean) }),
      h('div', { className: 'vnod-body' }, p.body),
      p.attachments && h('small', null, `Attached: ${p.attachments.join(', ')}`),
      safeUrl(p.open) && h('p', null, ext(p.open, 'Open in its app ↗', 'o')));

    function ChartCard({ p }) {
      const unit = p.unit ? ` ${p.unit}` : '';
      if (p.chart === 'line') {
        const all = p.series.flatMap((s) => s.points.map((x) => x.value)); const lo = Math.min(0, ...all); const hi = Math.max(...all, lo + 1);
        const n = Math.max(...p.series.map((s) => s.points.length)); const W = 520; const H = 160;
        const xy = (i, v) => `${n > 1 ? (i * W) / (n - 1) : W / 2},${H - ((v - lo) / (hi - lo)) * H}`;
        return h('div', null, h('svg', { viewBox: `-8 -8 ${W + 16} ${H + 16}`, className: 'vnod-svg', role: 'img', 'aria-label': p.title },
          p.series.map((s, k) => h('polyline', { key: k, fill: 'none', strokeWidth: 2.5, stroke: COLORS[k], points: s.points.map((x, i) => xy(i, x.value)).join(' ') }))),
        h('div', { className: 'vnod-row' }, h('small', null, p.series[0].points.map((x) => x.label).join(' · '))), p.series.length > 1 && Legend(p.series));
      }
      const sum = (s) => s.points.reduce((a, x) => a + Math.max(0, x.value), 0);
      // One scale for every series, so bars compare across them; pie and donut are shares of each series.
      const max = Math.max(...p.series.flatMap((s) => s.points.map((x) => Math.abs(x.value))), 1);
      return h('div', null, p.series.map((s, k) => {
        const total = sum(s) || 1; const share = p.chart === 'pie' || p.chart === 'donut';
        return h('div', { key: k }, p.series.length > 1 && h('small', null, s.label), s.points.map((x, i) => h('div', { key: i, className: 'vnod-bar' },
          h('span', null, x.label), h('div', null, h('i', { style: { width: `${(Math.abs(share ? x.value / total : x.value / max)) * 100}%`, background: COLORS[share ? i % COLORS.length : k] } })),
          h('small', null, `${x.value.toLocaleString()}${unit}${share ? ` · ${Math.round((x.value / total) * 100)}%` : ''}`))));
      }), (p.xLabel || p.yLabel) && h('small', null, [p.xLabel, p.yLabel].filter(Boolean).join(' / ')));
    }
    const COLORS = ['#4d6bfe', '#ff6b4a', '#16a34a', '#a855f7', '#d97706', '#0891b2'];
    const Legend = (series) => h('div', { className: 'vnod-row' }, series.map((s, k) => h('small', { key: k }, h('i', { className: 'vnod-sw', style: { background: COLORS[k] } }), s.label)));

    const MapCard = ({ p }) => h('div', null, p.places.map((pl) => h('div', { key: pl.id, className: 'vnod-item' }, h('div', { className: 'vnod-item-main' },
      h('strong', null, pl.name), pl.description && h('div', { className: 'vnod-muted' }, pl.description)),
    h('div', { className: 'vnod-item-side' }, ext(safeUrl(pl.url) || `https://www.openstreetmap.org/?mlat=${pl.latitude}&mlon=${pl.longitude}#map=15/${pl.latitude}/${pl.longitude}`, 'Map ↗', 'm')))));

    function FlightsCard({ p }) {
      return h('div', null, p.options.map((o) => h('div', { key: o.id, className: `vnod-item${o.recommended ? ' vnod-rec' : ''}` }, h('div', { className: 'vnod-item-main' },
        h('div', { className: 'vnod-item-title' }, h('strong', null, o.label || 'Option'), o.recommended && h(Pill, { tone: 'done' }, 'recommended'), o.status && o.status !== 'unknown' && h(Pill, null, o.status), o.bookingReference && h('code', null, o.bookingReference)),
        o.journeys.map((j) => h('div', { key: j.id, style: { marginTop: 4 } }, h('small', null, j.label, j.duration ? ` · ${j.duration}` : ''),
          j.segments.map((s, i) => h('div', { key: i }, h('strong', null, `${s.departure.time} ${s.departure.airport}`), ' → ', h('strong', null, `${s.arrival.time} ${s.arrival.airport}`),
            h('small', null, ` ${s.airline}${s.flightNumber ? ` ${s.flightNumber}` : ''}${s.cabin ? ` · ${s.cabin}` : ''}${s.duration ? ` · ${s.duration}` : ''}`),
            s.connectionAfter && h('div', null, h('small', { className: 'vnod-muted' }, `Connection${s.connectionAfter.duration ? ` ${s.connectionAfter.duration}` : ''}${s.connectionAfter.selfTransfer === 'yes' ? ' · self-transfer' : ''}${s.connectionAfter.airportChange === 'yes' ? ' · change airport' : ''}`)))))),
        o.baggage && h('small', null, o.baggage)),
      h('div', { className: 'vnod-item-side' }, o.price && h('strong', null, o.price), safeUrl(o.url) && h('a', { href: o.url, target: '_blank', rel: 'noopener noreferrer', className: 'vnod-open' }, '↗')))));
    }

    function SeatsCard({ p }) {
      const rec = (sec, st) => p.recommended?.sectionId === sec.id && p.recommended.seatLabel === st.label;
      const seat = (sec, st, key) => (st
        ? h('i', { key, title: `${st.label}${st.price ? ` ${st.price}` : ''}${st.note ? ` · ${st.note}` : ''}`, className: `vnod-seat vnod-seat-${st.status}${rec(sec, st) ? ' vnod-seat-rec' : ''}` })
        : h('i', { key, className: 'vnod-seat vnod-seat-none' }));
      const row = (sec, r) => h('div', { key: r.label }, h('small', null, r.label),
        r.groups.map((g, gi) => h('span', { key: gi, className: 'vnod-seat-g' }, g.map((st, si) => seat(sec, st, si)))));
      return h('div', null,
        p.flight && h('small', null, p.flight),
        p.sections.map((sec) => h('div', { key: sec.id, style: { marginTop: 6 } }, h('small', null, sec.name), h('div', { className: 'vnod-seats' }, sec.rows.map((r) => row(sec, r))))),
        p.recommended && h('small', null, `Recommended: ${p.recommended.seatLabel}`));
    }

    const DiagramCard = ({ p }) => {
      const name = Object.fromEntries(p.nodes.map((n) => [n.id, n.label]));
      return h('div', null, h('div', { className: 'vnod-row' }, p.nodes.map((n) => h('span', { key: n.id, className: 'vnod-node', title: n.detail || '' }, n.label))),
        p.edges.length > 0 && h('ul', null, p.edges.map((e, i) => h('li', { key: i }, `${name[e.from] ?? e.from} → ${name[e.to] ?? e.to}${e.label ? ` (${e.label})` : ''}`))));
    };

    // A card Nod drew in a shape this page does not expect stays a note, and the conversation still shows.
    class Guard extends React.Component {
      constructor(props) { super(props); this.state = { failed: false }; }
      static getDerivedStateFromError() { return { failed: true }; }
      render() { return this.state.failed ? h('div', { className: 'vnod-card vnod-pres' }, h('small', null, 'Open Nod to see this card.')) : this.props.children; }
    }

    function Card({ p, onPick, busy }) {
      const body = {
        items: ItemsCard, facts: FactsCard, compare: CompareCard, schedule: ScheduleCard, draft: DraftCard, chart: ChartCard, map: MapCard, flights: FlightsCard, seats: SeatsCard, diagram: DiagramCard,
        booking: ({ p: b }) => h('div', null, h(Booking, { b }), (b.alternatives || []).map((a, i) => h(Booking, { key: i, b: a, small: true }))),
        image: ({ p: im }) => h('img', { className: 'vnod-img', src: fileUrl(im.artifactId), alt: im.alt }),
        apps: ({ p: a }) => h('div', { className: 'vnod-row' }, a.services.map((s) => h(Pill, { key: s }, s)), flags.site && ext(`${flags.site.replace(/\/$/, '')}/apps`, 'Connect in Nod ↗', 'c')),
        'bug-report': ({ p: b }) => h('div', { className: 'vnod-body' }, b.summary),
        'schedule-run': ({ p: r }) => h('div', null, h(Pill, { tone: r.outcome === 'failed' ? 'failed' : 'done' }, r.outcome), r.reason && h('p', null, r.reason), r.nextRunAt && h('small', null, `Next run ${time(r.nextRunAt)}`)),
      }[p.type];
      return h('div', { className: 'vnod-card vnod-pres' },
        p.title && h('div', { className: 'vnod-pres-title' }, p.title),
        p.caption && h('small', { style: { display: 'block', marginBottom: 6 } }, p.caption),
        p.pick?.question && h('p', null, p.pick.question),
        body ? h(body, { p, onPick, busy }) : h('small', null, 'Open Nod to see this card.'),
        (p.sources?.length > 0 || p.asOf) && h('div', { className: 'vnod-src' }, p.asOf && h('small', null, p.asOf), (p.sources || []).filter((s) => safeUrl(s.url)).map((s, i) => ext(s.url, s.label, i))));
    }

    function Choices({ m, onChoose, busy }) {
      const c = m.choices; const [picked, setPicked] = useState([]);
      if (!c.open) {
        const chosen = c.options.filter((o) => c.selected.includes(o.id)).map((o) => o.label);
        return chosen.length ? h('small', null, `You chose: ${chosen.join(', ')}`) : null;
      }
      const send = (ids) => onChoose(m, ids, c.options.filter((o) => ids.includes(o.id)).map((o) => (o.description && o.description.toLowerCase() !== o.label.toLowerCase() ? `${o.label}: ${o.description}` : o.label)).join('\n'));
      return h('div', { className: 'vnod-choices' }, c.options.map((o) => h('button', {
        key: o.id, disabled: busy, className: picked.includes(o.id) ? 'vnod-on' : null,
        onClick: () => (c.multiple ? setPicked((x) => (x.includes(o.id) ? x.filter((y) => y !== o.id) : [...x, o.id])) : send([o.id])),
      }, h('strong', null, o.label), o.description && h('small', null, o.description))),
      c.multiple && h('button', { className: 'vnod-p', disabled: busy || !picked.length, onClick: () => send(picked) }, 'Send'));
    }

    function Files({ files }) {
      return h('div', { className: 'vnod-row', style: { marginTop: 6 } }, files.map((f) => (/^image\/(png|jpeg|webp|gif|avif)$/.test(f.type)
        ? h('a', { key: f.id, href: fileUrl(f.id), target: '_blank', rel: 'noopener' }, h('img', { className: 'vnod-thumb vnod-thumb-l', src: fileUrl(f.id), alt: f.name, loading: 'lazy' }))
        : h('a', { key: f.id, className: 'vnod-file', href: fileUrl(f.id), download: f.name }, `File: ${f.name}`))));
    }

    function Approval({ m, onAnswer, busy }) {
      const a = m.approval;
      const verb = (a.title || '').split(' ')[0] || 'Approve';
      const decline = a.decline || 'Decline';
      return h('div', { className: 'vnod-card vnod-appr' },
        h('strong', null, a.app ? `${a.app}: ${a.title}` : a.title),
        a.question && h('p', null, a.question),
        a.fields.length > 0 && h('div', { className: 'vnod-fields' }, a.fields.flatMap((f, i) => [h('span', { key: `l${i}` }, f.label), h('span', { key: `v${i}` }, f.value)])),
        a.body && h('p', { className: 'vnod-muted', style: { whiteSpace: 'pre-wrap', fontSize: 13 } }, a.body),
        h('div', { className: 'vnod-row', style: { marginTop: 8 } },
          h('button', { className: 'vnod-p', disabled: busy, onClick: () => onAnswer(m, true, verb) }, verb),
          h('button', { disabled: busy, onClick: () => onAnswer(m, false, decline) }, decline)));
    }

    function Message({ m, onAnswer, busy, onSuggest, onChoose, onPick }) {
      if (m.role === 'user') return h('div', { className: 'vnod-me' }, m.text, m.files?.length > 0 && h(Files, { files: m.files }));
      const settled = m.approval && m.approval.state !== 'pending';
      return h('div', { className: 'vnod-it' },
        h('div', { className: 'vnod-who' }, h('span', { className: 'vnod-dot' }, 'n'), 'Nod', h('small', { style: { fontWeight: 400 } }, time(m.createdAt))),
        m.text && h(Md, { text: m.text }),
        m.presentation && h(Guard, { key: `g${m.id}` }, h(Card, { p: m.presentation, busy, onPick: (label) => onPick(m, label) })),
        m.files?.length > 0 && h(Files, { files: m.files }),
        m.choices && h(Choices, { m, onChoose, busy }),
        m.approval && m.approval.state === 'pending' && h('div', { className: 'vnod-narrow' }, h(Approval, { m, onAnswer, busy })),
        m.approval && m.approval.state === 'pending' && h('small', { className: 'vnod-wide' }, `Waiting for your answer: ${m.approval.title}`),
        settled && h('small', null, `${m.approval.title}: ${m.approval.state}`),
        m.suggestions.length > 0 && h('div', { className: 'vnod-sug' }, m.suggestions.map((s) => h('button', { key: s, disabled: busy, onClick: () => onSuggest(s) }, s))));
    }

    function Screen({ working }) {
      const [src, setSrc] = useState(null);
      const [note, setNote] = useState('');
      const last = useRef(null);
      const grab = useCallback(async () => {
        try {
          const r = await fetch(`${BASE}screen`, { credentials: 'same-origin', cache: 'no-store' });
          if (!r.ok) { const v = await r.json().catch(() => ({})); setNote(v.error ?? 'No picture of the browser yet.'); return; }
          const url = URL.createObjectURL(await r.blob());
          if (last.current) URL.revokeObjectURL(last.current);
          last.current = url; setSrc(url); setNote('');
        } catch { setNote('The browser cannot be reached.'); }
      }, []);
      useEffect(() => { grab(); const t = setInterval(grab, working ? 4000 : 30000); return () => clearInterval(t); }, [working, grab]);
      useEffect(() => () => { if (last.current) URL.revokeObjectURL(last.current); }, []);
      return h('div', null, src ? h('img', { className: 'vnod-screen', src, alt: "Nod's browser" }) : h('small', null, note || 'Loading…'), src && note && h('small', null, note));
    }

    function Page() {
      const [state, setState] = useState(null);
      const [error, setError] = useState('');
      const [text, setText] = useState('');
      const [busy, setBusy] = useState(false);
      const end = useRef(null);
      const count = useRef(0);
      const load = useCallback(async () => {
        try { const s = await call('state'); setState(s); setError(''); } catch (e) { setError(e.message); }
      }, []);
      useEffect(() => { load(); }, [load]);
      useEffect(() => { const t = setInterval(load, state?.working ? 2500 : 15000); return () => clearInterval(t); }, [load, state?.working]);
      useEffect(() => { const n = state?.messages.length ?? 0; if (n !== count.current) { count.current = n; end.current?.scrollIntoView({ block: 'end' }); } }, [state]);
      const run = async (fn) => { setBusy(true); setError(''); try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } };
      // Only a draft that was sent is cleared: text typed meanwhile, or a draft beside a suggestion, stays.
      const send = (value, fromDraft, extra) => run(async () => { await call('send', { text: value, ...extra }); if (fromDraft) setText((t) => (t.trim() === value ? '' : t)); });
      const choose = (m, choiceIds, label) => send(label, false, { replyToMessageId: m.id, choiceIds });
      const pick = (m, label) => send(label, false, { replyToMessageId: m.id, cardChoice: true });
      const answer = (m, approved, label) => run(() => call('answer', { messageId: m.id, approvalId: m.approval.id, approved, label }));
      const waiting = state ? state.messages.filter((m) => m.approval?.state === 'pending') : [];
      const doing = state?.activity?.[0];
      return h('div', { className: 'vnod' }, h('style', null, css),
        h('header', null,
          h('div', { className: 'vnod-logo' }, 'n'),
          h('div', { className: 'vnod-title' }, h('h1', null, 'Nod'), h('p', { className: 'vnod-muted' }, 'Your assistant with its own computer', state?.model ? ` · model ${state.model}` : '')),
          state && h('span', { className: `vnod-chip${state.working ? ' busy' : ''}` }, h('i'), state.working ? (doing?.step || doing?.title || 'Working') : state.ready ? 'Ready' : 'No model'),
          state?.working && h('button', { disabled: busy, onClick: () => run(() => call('stop', {})) }, 'Stop'),
          flags.site && h('a', { href: flags.site, target: '_blank', rel: 'noopener' }, h('button', null, 'Open Nod ↗'))),
        error && h('p', { className: 'vnod-err', role: 'alert' }, error),
        !state ? h('p', null, error ? '' : 'Loading…') : h('div', { className: 'vnod-grid' },
          h('section', null,
            state.messages.length === 0 && h('p', { className: 'vnod-muted' }, 'Nothing yet. Ask Nod to do something for you.'),
            state.messages.map((m) => h(Message, { key: m.id, m, busy, onAnswer: answer, onSuggest: (s) => send(s), onChoose: choose, onPick: pick })),
            h('div', { ref: end }),
            h('div', { className: 'vnod-comp' },
              h('textarea', { 'aria-label': 'Message to Nod', value: text, maxLength: 20000, placeholder: 'Ask Nod to do something for you…', onChange: (e) => setText(e.target.value),
                onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim() && !busy) send(text.trim(), true); } } }),
              h('div', { className: 'vnod-row' }, h('small', { style: { flex: 1 } }, 'Nod asks before it sends, buys or deletes anything.'), h('button', { className: 'vnod-p', disabled: busy || !text.trim(), onClick: () => send(text.trim(), true) }, 'Send')))),
          h('aside', { className: 'vnod-side' },
            h('div', { className: 'vnod-wide' }, h('h2', null, `Waiting for you · ${waiting.length}`),
              waiting.length === 0 ? h('small', null, 'Nothing waits on you.') : waiting.map((m) => h(Approval, { key: m.id, m, busy, onAnswer: answer }))),
            h('h2', null, "Nod's computer"),
            h(Screen, { working: state.working }),
            state.tasks.length > 0 && h(React.Fragment, null, h('h2', null, 'Tasks'),
              state.tasks.map((t) => h('div', { key: t.id, className: 'vnod-sch' }, h('div', null, t.title, t.question && h('div', null, h('small', null, t.question))), h('small', null, t.status)))),
            h('h2', null, 'Scheduled'),
            state.schedules.length === 0 ? h('small', null, 'No schedule yet. Ask Nod for a daily brief or a weekly recap.')
              : state.schedules.map((s) => h('div', { key: s.id, className: 'vnod-sch' }, h('div', null, s.title), h('small', null, when(s)))))));
    }

    const Icon = () => h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('rect', { x: 3.5, y: 3.5, width: 17, height: 17, rx: 5 }), h('path', { d: 'M9 16v-5a3 3 0 0 1 6 0v5' }));
    return { inject: ['slots'], async apply(ctx) {
      // Listed in the command palette of the workbench (Vertex Server's workbench).
      if (typeof window !== 'undefined') { const panels = (window.__vertexPanels ??= []); if (!panels.some(([id]) => id === 'nod-page')) panels.push(['nod-page', 'Nod']); }
      let on = false;
      let setup = null;
      try { const v = await (await fetch(`${BASE}enabled`, { credentials: 'same-origin' })).json(); on = v.enabled === true; flags.site = typeof v.site === 'string' ? v.site : null; setup = Array.isArray(v.setup) && v.setup.length ? v.setup : null; } catch { on = false; }
      if (!on && setup) {
        // A dsh of one's own without Nod: the row opens a page that asks for the variables.
        const Setup = () => h('div', { style: { padding: 32, maxWidth: 640, lineHeight: 1.5 } }, h('h2', null, 'Nod: not configured'),
          h('p', null, 'This page talks to a Nod instance of your own (n8n-io/nod). Set these variables in the environment dsh starts with, then restart dsh:'),
          h('ul', null, setup.map((name) => h('li', { key: name }, h('code', null, name)))));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'nod-page', order: 41, label: () => 'Nod' }, Icon));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'nod-page' }, Setup));
        return;
      }
      if (!on) return;
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'nod-page', order: 41, label: () => 'Nod' }, Icon));
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'nod-page' }, Page));
    } };
  },
});
