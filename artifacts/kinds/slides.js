/**
 * artifacts/kinds/slides.js: Slides, as Claude's Slides. A deck is an artifact of type `slides`
 * whose versions are JSON:
 *
 *   {format: 'vx-slides', v: 1, theme: {name, bg, fg, accent, font}, system?: {design system summary},
 *    slides: [{id, layout, notes, elements: [{id, kind: text|image|shape|chart|video|table, role?, x, y, w, h,
 *              text?, style: {size, bold, italic, color, align, fill, shape, list, header}, src?, alt?, chart?, rows?}]}]}
 *
 * Elements sit in a 1600 x 900 space (16:9). Text is the inline HTML subset of Docs (cleanInline),
 * lines split by <br>; a chart is the JSON of a Docs chart (chartSvg draws both); a video is an https
 * link to an mp4 or webm file, or a YouTube or Vimeo page; a table is rows of inline HTML cells. A
 * deck may have no slides (a new one starts empty). `system` is a copy of the deck's design system
 * (workspace.js designSystemOf), refreshed on every edit: its colours, fonts and radius override the
 * theme when the deck and its page are drawn. The person edits
 * the deck live (web: slides.client.js; iPhone, iPad and Mac: SlidesEditorView.swift); the agent
 * writes and reads it as Markdown, one slide between `---` lines, with the `slides` tool.
 *
 *   GET  /api/artifacts/slides?id=&stamp=   {deck, stamp, artifact, comments, charts, templates, themes} (or {same: true})
 *   POST /api/artifacts/slides/create       {title?, projectId?, markdown?, theme?}
 *   POST /api/artifacts/slides/ops          {id, ops, title?}: the person's live edits
 *   POST /api/artifacts/slides/restore      {id, version}
 *   POST /api/artifacts/slides/comment      {id, action: add|reply|resolve|reopen|delete, slide?, element?, ...}; @Vertex asks the agent
 *   POST /api/artifacts/slides/ask          {id, text, slide?, element?}
 */
import { randomBytes } from 'node:crypto';
import { chartSvg, cleanChart, cleanInline, inlineMd, MENTION, mdInline, safeHref, textOf } from '../docs.js';

export const TYPE = 'slides';
export const TOOL = 'slides';
export const FORMAT = 'vx-slides';
export const W = 1600;
export const H = 900;
export const LAYOUTS = ['title', 'title_body', 'two_column', 'section', 'image', 'chart', 'blank'];
export const KINDS = ['text', 'image', 'shape', 'chart', 'video', 'table'];
export const SHAPES = ['rect', 'round', 'ellipse', 'line', 'arrow'];
const MAX_SLIDES = 300;
const MAX_ELEMENTS = 60;
const MAX_ROWS = 30;
const MAX_COLS = 12;
const AGENT_NAME = 'Vertex';

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const newId = (p = 's') => p + randomBytes(5).toString('hex');
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
const HEX = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
const color = (v) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : undefined);

// ------------------------------------------------------------------------ themes

export const FONTS = {sans: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif', serif: 'ui-serif,Georgia,"Times New Roman",serif', mono: 'ui-monospace,SFMono-Regular,Menlo,monospace'};
export const THEMES = {
  light: {name: 'light', bg: '#ffffff', fg: '#1f1f1f', accent: '#2a62d1', font: 'sans'},
  dark: {name: 'dark', bg: '#16181d', fg: '#f2f2f2', accent: '#7aa7ff', font: 'sans'},
  warm: {name: 'warm', bg: '#f7f1e6', fg: '#3b2f25', accent: '#c2521b', font: 'serif'},
  ocean: {name: 'ocean', bg: '#0e2a3d', fg: '#eaf4fb', accent: '#3fc1c9', font: 'sans'},
  forest: {name: 'forest', bg: '#eef3ea', fg: '#1f3326', accent: '#2f7d4f', font: 'sans'},
  mono: {name: 'mono', bg: '#fafafa', fg: '#111111', accent: '#e4572e', font: 'mono'},
};

/** A theme: a built-in one by name, or colours of its own (unknown values fall back to light's). */
export function cleanTheme(input) {
  if (typeof input === 'string') return {...(THEMES[input] ?? THEMES.light)};
  const t = input && typeof input === 'object' ? input : {};
  const base = THEMES[t.name] ?? THEMES.light;
  return {name: THEMES[t.name] ? t.name : 'custom', bg: color(t.bg) ?? base.bg, fg: color(t.fg) ?? base.fg, accent: color(t.accent) ?? base.accent, font: FONTS[t.font] ? t.font : base.font};
}

// ---------------------------------------------------------------- design systems

const FONT_NAME = /^[A-Za-z0-9 ,'"._-]{1,120}$/;
/** A design system summary (workspace.js), cleaned; null when there is none. */
export function cleanSystem(input) {
  if (!input || typeof input !== 'object') return null;
  const c = input.colors && typeof input.colors === 'object' ? input.colors : {};
  const f = input.fonts && typeof input.fonts === 'object' ? input.fonts : {};
  const font = (v) => (typeof v === 'string' && FONT_NAME.test(v.trim()) ? v.trim().replace(/"/g, "'") : '');
  const id = String(input.id ?? '');
  return {
    id: /^[A-Za-z0-9_.-]{1,80}$/.test(id) ? id : 'system',
    name: oneLine(input.name, 80) || 'Design system',
    colors: {background: color(c.background) ?? '#ffffff', text: color(c.text) ?? '#1f1f1f', primary: color(c.primary) ?? color(c.text) ?? '#1f1f1f',
      secondary: color(c.secondary) ?? '#6b6b6b', accent: color(c.accent) ?? '#2a62d1', muted: color(c.muted) ?? '#f3f3f3'},
    fonts: {heading: font(f.heading), body: font(f.body)},
    radius: num(input.radius, 0, 64, 8),
  };
}

/**
 * How a deck looks: its theme, or its design system's colours, fonts and radius over the theme.
 * {bg, fg, accent, primary, muted, body, heading (CSS font families), radius (in the 1600 x 900 space), system}
 */
export function deckLook(theme, system) {
  const t = cleanTheme(theme ?? 'light');
  const s = cleanSystem(system);
  // Single quotes only: the families go into style attributes.
  const q = (v) => v.replace(/"/g, "'");
  if (!s) return {bg: t.bg, fg: t.fg, accent: t.accent, primary: t.fg, muted: 'rgba(128,128,128,.14)', body: q(FONTS[t.font]), heading: q(FONTS[t.font]), radius: 24, system: null};
  const fam = (name) => q(name ? name + ',' + FONTS.sans : FONTS.sans);
  return {bg: s.colors.background, fg: s.colors.text, accent: s.colors.accent, primary: s.colors.primary, muted: s.colors.muted,
    body: fam(s.fonts.body), heading: fam(s.fonts.heading || s.fonts.body), radius: s.radius * 2, system: s.name};
}

// ---------------------------------------------------------------------- elements

const cleanSrc = (v) => {
  const src = String(v ?? '');
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 3_000_000) return src;
  return safeHref(src) && /^https?:/i.test(src) ? src.slice(0, 2000) : '';
};

/** What a video link plays: {provider: youtube|vimeo|file, id?, src}, or null when it is not a video we play. */
export function videoInfo(v) {
  const src = String(v ?? '').trim();
  if (!/^https:\/\/[^\s"'<>]+$/i.test(src) || src.length > 2000) return null;
  let url;
  try { url = new URL(src); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  const yt = host === 'youtu.be' ? url.pathname.slice(1) : /(^|\.)youtube(-nocookie)?\.com$/.test(host) ? (url.searchParams.get('v') || (/^\/(?:embed|shorts|live)\/([^/?]+)/.exec(url.pathname)?.[1] ?? '')) : '';
  if (yt && /^[A-Za-z0-9_-]{6,20}$/.test(yt)) return {provider: 'youtube', id: yt, src};
  const vm = /(^|\.)vimeo\.com$/.test(host) ? /^\/(?:video\/)?(\d{4,12})/.exec(url.pathname)?.[1] : null;
  if (vm) return {provider: 'vimeo', id: vm, src};
  if (/\.(mp4|webm|m4v|mov)$/i.test(url.pathname)) return {provider: 'file', src};
  return null;
}
/** A video's player address in a page: an embed for YouTube and Vimeo, the file itself otherwise. */
export const videoEmbed = (info) => (info.provider === 'youtube' ? 'https://www.youtube-nocookie.com/embed/' + info.id : info.provider === 'vimeo' ? 'https://player.vimeo.com/video/' + info.id : info.src);
/** A video's poster in the editor: YouTube's own still, or none. */
export const videoPoster = (info) => (info?.provider === 'youtube' ? 'https://i.ytimg.com/vi/' + info.id + '/hqdefault.jpg' : '');

/** A table's rows, cleaned: up to 30 rows of up to 12 cells of inline HTML, every row as long as the longest. */
export function cleanRows(input) {
  const rows = (Array.isArray(input) ? input : []).slice(0, MAX_ROWS).map((r) => (Array.isArray(r) ? r : [r]).slice(0, MAX_COLS).map((c) => cleanInline(String(c ?? '')).slice(0, 2000)));
  const out = rows.length ? rows : [['', ''], ['', '']];
  const n = Math.max(1, ...out.map((r) => r.length));
  return out.map((r) => [...r, ...Array(n - r.length).fill('')]);
}
/** A Markdown table (| a | b | lines, the |---| line optional) as rows, and whether its first row is a header. */
export function mdTable(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('|'));
  const cells = (l) => l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  const rule = (l) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l);
  const header = lines.length > 1 && rule(lines[1]);
  return {rows: cleanRows(lines.filter((l) => !rule(l)).map((l) => cells(l).map((c) => mdInline(c)))), header};
}
const tableMd = (e) => {
  const rows = e.rows.map((r) => '| ' + r.map((c) => inlineMd(c).replace(/\n/g, ' ').replace(/\|/g, '\\|')).join(' | ') + ' |');
  if (e.style?.header && rows.length) rows.splice(1, 0, '|' + e.rows[0].map(() => ' --- ').join('|') + '|');
  return rows.join('\n');
};

/** One element, cleaned: position clamped to the slide, text the inline subset, a style of known keys only. */
export function cleanElement(input, keepId) {
  const e = input && typeof input === 'object' ? input : {};
  const kind = KINDS.includes(e.kind) ? e.kind : 'text';
  const out = {id: okId(keepId) ? keepId : okId(e.id) ? e.id : newId('e'), kind};
  if (['title', 'subtitle', 'body', 'body2'].includes(e.role)) out.role = e.role;
  out.x = num(e.x, -W, W * 2, 100); out.y = num(e.y, -H, H * 2, 100);
  out.w = num(e.w, 10, W * 2, 600); out.h = num(e.h, 10, H * 2, 200);
  const s = e.style && typeof e.style === 'object' ? e.style : {};
  const style = {};
  if (s.size !== undefined) style.size = num(s.size, 8, 300, 32);
  if (s.bold === true) style.bold = true;
  if (s.italic === true) style.italic = true;
  if (color(s.color)) style.color = color(s.color);
  if (['left', 'center', 'right'].includes(s.align)) style.align = s.align;
  if (['top', 'middle', 'bottom'].includes(s.valign)) style.valign = s.valign;
  if (color(s.fill) || s.fill === 'accent' || s.fill === 'primary') style.fill = s.fill === 'accent' || s.fill === 'primary' ? s.fill : color(s.fill);
  if (kind === 'shape') style.shape = SHAPES.includes(s.shape) ? s.shape : 'rect';
  if (kind === 'text' && ['bullet', 'number'].includes(s.list)) style.list = s.list;
  if (kind === 'table' && s.header === true) style.header = true;
  out.style = style;
  if (kind === 'text' || kind === 'shape') out.text = cleanInline(e.text ?? '');
  if (kind === 'image') { out.src = cleanSrc(e.src); out.alt = String(e.alt ?? '').slice(0, 300); }
  if (kind === 'video') { out.src = videoInfo(e.src)?.src ?? ''; out.alt = String(e.alt ?? '').slice(0, 300); }
  if (kind === 'table') out.rows = cleanRows(e.rows);
  if (kind === 'chart') out.chart = cleanChart(e.chart);
  return out;
}

/** One slide, cleaned. */
export function cleanSlide(input, keepId) {
  const s = input && typeof input === 'object' ? input : {};
  const elements = (Array.isArray(s.elements) ? s.elements : []).slice(0, MAX_ELEMENTS).map((e) => cleanElement(e));
  const seen = new Set();
  for (const e of elements) { if (seen.has(e.id)) e.id = newId('e'); seen.add(e.id); }
  return {id: okId(keepId) ? keepId : okId(s.id) ? s.id : newId('s'), layout: LAYOUTS.includes(s.layout) ? s.layout : 'blank', elements, notes: String(s.notes ?? '').slice(0, 20_000)};
}

/** A deck from its JSON text (or an empty one: no slides). */
export function parseDeck(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const slides = Array.isArray(value?.slides) ? value.slides.slice(0, MAX_SLIDES).map((s) => cleanSlide(s)) : [];
  const seen = new Set();
  for (const s of slides) { if (seen.has(s.id)) s.id = newId('s'); seen.add(s.id); }
  const deck = {format: FORMAT, v: 1, theme: cleanTheme(value?.theme ?? 'light'), slides};
  const system = cleanSystem(value?.system);
  if (system) deck.system = system;
  return deck;
}
export const deckText = (deck) => JSON.stringify({format: FORMAT, v: 1, theme: deck.theme, ...(deck.system ? {system: deck.system} : {}), slides: deck.slides});
/** The deck's copy of its design system, set (or removed) from the live one. */
export function withSystem(deck, system) {
  const s = cleanSystem(system);
  if (s) deck.system = s; else delete deck.system;
  return deck;
}
export const isDeckText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// ----------------------------------------------------------------------- layouts

/** Where a layout puts its parts, in the 1600 x 900 space. */
const BOX = {
  title: {title: [120, 290, 1360, 190, 96, 'center'], subtitle: [120, 500, 1360, 120, 40, 'center']},
  section: {title: [140, 340, 1320, 160, 80, 'left'], subtitle: [140, 510, 1320, 100, 36, 'left']},
  title_body: {title: [100, 70, 1400, 130, 60, 'left'], body: [100, 230, 1400, 600, 36, 'left']},
  two_column: {title: [100, 70, 1400, 130, 60, 'left'], body: [100, 230, 680, 600, 32, 'left'], body2: [820, 230, 680, 600, 32, 'left']},
  image: {title: [100, 50, 1400, 110, 52, 'left'], media: [100, 190, 1400, 650]},
  chart: {title: [100, 50, 1400, 110, 52, 'left'], media: [100, 190, 1400, 650]},
  blank: {},
};
const textAt = (layout, role, html, list) => {
  const [x, y, w, h, size, align] = BOX[layout][role];
  return cleanElement({kind: 'text', role, x, y, w, h, text: html, style: {size, align, ...(role === 'title' ? {bold: true} : {}), ...(list ? {list} : {})}});
};

/** An empty slide of a layout: the editor's "New slide", and the deck a new artifact starts with. */
export function layoutSlide(layout) {
  const l = LAYOUTS.includes(layout) ? layout : 'title_body';
  const b = BOX[l];
  const elements = [];
  if (b.title) elements.push(textAt(l, 'title', ''));
  if (b.subtitle) elements.push(textAt(l, 'subtitle', ''));
  if (b.body) elements.push(textAt(l, 'body', '', 'bullet'));
  if (b.body2) elements.push(textAt(l, 'body2', '', 'bullet'));
  if (l === 'section') elements.unshift(cleanElement({kind: 'shape', x: 140, y: 300, w: 120, h: 12, style: {shape: 'rect', fill: 'accent'}}));
  return cleanSlide({layout: l, elements});
}

// ----------------------------------------------------------- Markdown <-> slides

/** A deck's Markdown split into slides at `---` lines (not inside a fence). */
export function splitSlides(source) {
  const out = [[]];
  let fence = null;
  for (const line of String(source ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    if (!fence && /^\s*-{3,}\s*$/.test(line)) { out.push([]); continue; }
    out.at(-1).push(line);
  }
  return out.map((l) => l.join('\n').trim()).filter((s, i, all) => s || all.length === 1);
}

/** The parts of one slide's Markdown: title, subtitle, one or two text columns, images, charts, notes, a layout asked for. */
function slideParts(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const p = {title: '', subtitle: '', cols: [[]], images: [], charts: [], tables: [], notes: '', layout: null};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const layout = /^\s*<!--\s*layout\s*:\s*([a-z_]+)\s*-->\s*$/i.exec(line);
    if (layout) { if (LAYOUTS.includes(layout[1].toLowerCase())) p.layout = layout[1].toLowerCase(); continue; }
    const fence = /^\s*(```|~~~)\s*([\w-]*)/.exec(line);
    if (fence) {
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      if (fence[2] === 'chart') {
        try { p.charts.push(JSON.parse(body.join('\n'))); } catch { throw bad('A ```chart block must hold JSON: {"kind":"bar|line|pie|area","title":"...","labels":[...],"series":[{"name":"...","values":[...]}]}'); }
      } else p.cols.at(-1).push(...body.map((b) => ({t: 'p', md: b})));
      continue;
    }
    const notes = /^\s*notes\s*:\s*(.*)$/i.exec(line);
    if (notes) { p.notes = [notes[1], ...lines.slice(i + 1)].join('\n').trim(); break; }
    if (/^\s*\|\|\s*$/.test(line)) { if (p.cols.length < 2) p.cols.push([]); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [line];
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1]) && !/^\s*\|\|\s*$/.test(lines[i + 1])) rows.push(lines[++i]);
      p.tables.push(mdTable(rows.join('\n')));
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h && h[1].length === 1 && !p.title) { p.title = h[2]; continue; }
    if (h && h[1].length === 2 && !p.subtitle && p.cols.every((c) => !c.length)) { p.subtitle = h[2]; continue; }
    const img = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
    if (img) { p.images.push({alt: img[1], src: img[2], video: Boolean(videoInfo(img[2]))}); continue; }
    if (!line.trim()) continue;
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) p.cols.at(-1).push({t: /\d/.test(item[1]) ? 'number' : 'bullet', md: item[2]});
    else if (h) p.cols.at(-1).push({t: 'p', md: '**' + h[2] + '**'});
    else p.cols.at(-1).push({t: 'p', md: line.trim()});
  }
  p.cols = p.cols.filter((c) => c.length);
  return p;
}
const colHtml = (items) => items.map((x) => mdInline(x.md)).join('<br>');
const colList = (items) => (items.every((x) => x.t === 'bullet') ? 'bullet' : items.every((x) => x.t === 'number') ? 'number' : undefined);

/** One slide's Markdown onto a layout (the one asked for with <!-- layout: x -->, or the one its parts fit). */
export function mdSlide(md, {first = false, keepId, notes} = {}) {
  const p = slideParts(md);
  const media = p.images.length ? 'image' : p.charts.length || p.tables.length ? 'chart' : null;
  let layout = p.layout;
  if (!layout) {
    if (!p.title && !p.subtitle && !p.cols.length && !media) layout = 'blank';
    else if (p.cols.length === 2 || (media && p.cols.length)) layout = 'two_column';
    else if (media) layout = media;
    else if (!p.cols.length || (p.subtitle && p.cols.length === 0)) layout = first ? 'title' : 'section';
    else layout = 'title_body';
  }
  const els = [];
  const b = BOX[layout];
  if (layout === 'section') els.push(cleanElement({kind: 'shape', x: 140, y: 300, w: 120, h: 12, style: {shape: 'rect', fill: 'accent'}}));
  if (b.title && (p.title || layout !== 'blank')) els.push(textAt(layout, 'title', mdInline(p.title)));
  const bodyRoles = b.subtitle ? ['subtitle'] : ['body', 'body2'].filter((r) => b[r]);
  const texts = [...(p.subtitle && !b.subtitle ? [[{t: 'p', md: '**' + p.subtitle + '**'}]] : []), ...p.cols];
  if (b.subtitle) {
    const all = [p.subtitle, ...p.cols.flat().map((x) => x.md)].filter(Boolean).join('\n');
    els.push(textAt(layout, 'subtitle', mdInline(all)));
  } else if (layout === 'two_column' && media) {
    els.push(textAt(layout, 'body', colHtml(texts.flat()), colList(texts.flat())));
  } else if (layout === 'blank') {
    const items = [...(p.title ? [{t: 'p', md: '**' + p.title + '**'}] : []), ...texts.flat()];
    if (items.length) els.push(cleanElement({kind: 'text', role: 'body', x: 100, y: 100, w: 1400, h: 700, text: colHtml(items), style: {size: 36, list: colList(items)}}));
  } else {
    bodyRoles.forEach((role, i) => {
      const items = layout === 'title_body' ? texts.flat() : i === bodyRoles.length - 1 ? texts.slice(i).flat() : texts[i] ?? [];
      if (items.length || layout !== 'blank') els.push(textAt(layout, role, colHtml(items), items.length ? colList(items) : 'bullet'));
    });
  }
  // Images and charts: the media box of image and chart layouts, the right column beside text, or stacked on a blank slide.
  const media2 = [...p.images.map((m) => ({kind: m.video ? 'video' : 'image', src: m.src, alt: m.alt})), ...p.charts.map((c) => ({kind: 'chart', chart: c})),
    ...p.tables.map((t) => ({kind: 'table', rows: t.rows, style: {size: 28, ...(t.header ? {header: true} : {})}}))];
  const box = b.media ?? (layout === 'two_column' ? b.body2 : layout === 'blank' ? [100, 100, 1400, 700] : [820, 230, 680, 600]);
  media2.forEach((m, i) => {
    const n = media2.length;
    const [x, y, w, h] = box;
    const ww = Math.floor((w - (n - 1) * 30) / n);
    els.push(cleanElement({...m, x: x + i * (ww + 30), y, w: ww, h}));
  });
  return cleanSlide({id: keepId, layout, elements: els, notes: p.notes || notes || ''});
}

/** A whole deck's Markdown to slides. */
export function mdSlides(md) { return splitSlides(md).map((s, i) => mdSlide(s, {first: i === 0})).slice(0, MAX_SLIDES); }

/** An element as Markdown lines (the agent's view of it). */
function elementMd(e) {
  if (e.kind === 'image') return '![' + (e.alt || '') + '](' + (e.src.startsWith('data:') ? 'data:...(an uploaded image)' : e.src) + ')';
  if (e.kind === 'video') return e.src ? '![' + (e.alt || 'video') + '](' + e.src + ')' : '';
  if (e.kind === 'table') return tableMd(e);
  if (e.kind === 'chart') return '```chart\n' + JSON.stringify(e.chart) + '\n```';
  const lines = inlineMd(e.text ?? '').split('\n').filter((l) => l.trim());
  if (e.role === 'title') return lines.length ? '# ' + lines.join(' ') : '';
  if (e.role === 'subtitle') return lines.length ? '## ' + lines.join(' ') : '';
  if (e.style?.list === 'bullet') return lines.map((l) => '- ' + l).join('\n');
  if (e.style?.list === 'number') return lines.map((l, i) => (i + 1) + '. ' + l).join('\n');
  return lines.join('\n');
}

/** One slide as Markdown: the title first, the texts, a `||` between two columns, media, `Notes:`. */
export function slideMd(s) {
  const order = (e) => (e.role === 'title' ? 0 : e.role === 'subtitle' ? 1 : e.role === 'body' ? 2 : e.role === 'body2' ? 3 : 4);
  const els = s.elements.filter((e) => e.kind !== 'shape' || textOf(e.text)).slice().sort((a, b) => order(a) - order(b) || a.y - b.y || a.x - b.x);
  const parts = [];
  for (const e of els) {
    const md = e.kind === 'shape' ? textOf(e.text) : elementMd(e);
    if (!md) continue;
    if (e.role === 'body2' && s.elements.some((x) => x.role === 'body' && textOf(x.text).trim())) parts.push('||');
    parts.push(md);
  }
  const fixed = s.layout === 'title' || s.layout === 'section' || (s.layout === 'two_column' && !s.elements.some((e) => e.role === 'body2' && textOf(e.text).trim()) && !s.elements.some((e) => ['image', 'chart', 'video', 'table'].includes(e.kind)));
  return [fixed ? '<!-- layout: ' + s.layout + ' -->' : null, ...parts, s.notes ? 'Notes: ' + s.notes : null].filter(Boolean).join('\n\n');
}
export const deckMd = (deck) => deck.slides.map(slideMd).join('\n\n---\n\n');

// --------------------------------------------------------------------------- ops

const slideAt = (deck, id) => deck.slides.findIndex((s) => s.id === id);
function needSlide(deck, id) {
  const at = slideAt(deck, id);
  if (at < 0) throw bad('No slide "' + id + '" in this deck. Read it again (action read) for the slide ids.');
  return at;
}
function needElement(slide, id) {
  const e = slide.elements.find((x) => x.id === id);
  if (!e) throw bad('No element "' + id + '" on slide ' + slide.id + '. Read the deck again (action read) for the element ids.');
  return e;
}
const guard = (deck) => {
  if (deck.slides.length > MAX_SLIDES) throw bad('A deck holds at most ' + MAX_SLIDES + ' slides.');
  for (const s of deck.slides) if (s.elements.length > MAX_ELEMENTS) throw bad('A slide holds at most ' + MAX_ELEMENTS + ' elements.');
  return deck;
};
const fresh = (deck, slides) => { const ids = new Set(deck.slides.map((s) => s.id)); for (const s of slides) if (ids.has(s.id)) s.id = newId('s'); return slides; };
/** An element's text from the agent's Markdown: lines (list marks dropped) joined by <br>. */
const textMd = (md) => String(md ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => mdInline(l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))).join('<br>').replace(/(?:<br>)+$/, '');

/**
 * The person's edits (the editor), slide and element level, so the agent and the person can work on
 * different slides at once: set_slide (a whole slide), insert_slide (after an id, or first),
 * delete_slide, move_slide (after an id, or first), set_notes, set_theme, set_element (a whole
 * element), add_element, delete_element, order_element (front or back). Ops on what someone else
 * deleted are dropped.
 */
export function applyEditorOps(deck, ops) {
  if (!Array.isArray(ops) || ops.length > 500) throw bad('Send 1 to 500 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    const si = op.slide !== undefined ? slideAt(deck, typeof op.slide === 'object' ? op.slide?.id : op.slide) : -1;
    const s = deck.slides[si];
    if (op.op === 'set_slide') { if (s) deck.slides[si] = cleanSlide(op.slide, s.id); }
    else if (op.op === 'insert_slide') {
      const slide = fresh(deck, [cleanSlide(op.slide)])[0];
      const at = op.after ? slideAt(deck, op.after) : -1;
      deck.slides.splice(op.after ? (at < 0 ? deck.slides.length : at + 1) : 0, 0, slide);
    } else if (op.op === 'delete_slide') { const at = slideAt(deck, op.id); if (at >= 0) deck.slides.splice(at, 1); }
    else if (op.op === 'move_slide') {
      const at = slideAt(deck, op.id); if (at < 0) continue;
      const [slide] = deck.slides.splice(at, 1);
      const to = op.after ? slideAt(deck, op.after) : -1;
      deck.slides.splice(op.after ? (to < 0 ? deck.slides.length : to + 1) : 0, 0, slide);
    } else if (op.op === 'set_notes') { if (s) s.notes = String(op.notes ?? '').slice(0, 20_000); }
    else if (op.op === 'set_layout') { if (s && LAYOUTS.includes(op.layout)) s.layout = op.layout; }
    else if (op.op === 'sync_system') { /* the route copies the live design system onto every edit */ }
    else if (op.op === 'set_theme') deck.theme = cleanTheme(op.theme);
    else if (op.op === 'set_element') { if (s) { const i = s.elements.findIndex((e) => e.id === op.element?.id); if (i >= 0) s.elements[i] = cleanElement(op.element, s.elements[i].id); } }
    else if (op.op === 'add_element') {
      if (!s) continue;
      const e = cleanElement(op.element);
      if (s.elements.some((x) => x.id === e.id)) e.id = newId('e');
      s.elements.push(e);
    } else if (op.op === 'delete_element') { if (s) s.elements = s.elements.filter((e) => e.id !== op.id); }
    else if (op.op === 'order_element') {
      if (!s) continue;
      const i = s.elements.findIndex((e) => e.id === op.id); if (i < 0) continue;
      const [e] = s.elements.splice(i, 1);
      if (op.to === 'back') s.elements.unshift(e); else s.elements.push(e);
    } else throw bad('Unknown op "' + op.op + '".');
  }
  return guard(deck);
}

/**
 * The agent's edits (the `slides` tool), in Markdown: replace_slide, insert_slide (after an id, or
 * start/end; markdown may hold several slides), delete_slide, move_slide (to a position, 1 is first),
 * set_theme, set_element (text in Markdown, x, y, w, h, style), add_element, delete_element, set_notes.
 * Returns the slide ids it touched.
 */
export function applyAgentOps(deck, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw bad('Send 1 to 100 edits.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add_element' && op.kind === 'table' && op.table === undefined && op.text !== undefined) op = {...op, table: op.text, text: undefined};
      if (kind === 'replace_slide') {
        const at = needSlide(deck, op.slide);
        const old = deck.slides[at];
        const parts = splitSlides(op.markdown ?? '');
        const slides = parts.map((md, i) => mdSlide(md, {first: at === 0 && i === 0, keepId: i === 0 ? old.id : undefined, notes: i === 0 ? old.notes : ''}));
        fresh({slides: deck.slides.filter((s) => s.id !== old.id)}, slides);
        deck.slides.splice(at, 1, ...slides);
        touched.push(...slides.map((s) => s.id));
      } else if (kind === 'insert_slide') {
        const after = op.after ?? 'end';
        const at = after === 'start' ? -1 : after === 'end' ? deck.slides.length - 1 : needSlide(deck, after);
        if (!String(op.markdown ?? '').trim()) throw bad('markdown is empty.');
        const slides = fresh(deck, splitSlides(op.markdown).map((md, i) => mdSlide(md, {first: at < 0 && i === 0})));
        deck.slides.splice(at + 1, 0, ...slides);
        touched.push(...slides.map((s) => s.id));
      } else if (kind === 'delete_slide') {
        deck.slides.splice(needSlide(deck, op.slide), 1);
      } else if (kind === 'move_slide') {
        const at = needSlide(deck, op.slide);
        const to = Math.min(deck.slides.length, Math.max(1, Math.round(Number(op.to)) || 1)) - 1;
        const [s] = deck.slides.splice(at, 1);
        deck.slides.splice(to, 0, s);
        touched.push(s.id);
      } else if (kind === 'set_theme') {
        if (!op.theme) throw bad('theme is missing: ' + Object.keys(THEMES).join(', ') + '.');
        deck.theme = cleanTheme(op.theme);
      } else if (kind === 'set_notes') {
        const s = deck.slides[needSlide(deck, op.slide)];
        s.notes = String(op.notes ?? '').slice(0, 20_000);
        touched.push(s.id);
      } else if (kind === 'set_element' || kind === 'add_element') {
        const s = deck.slides[needSlide(deck, op.slide)];
        const before = kind === 'set_element' ? needElement(s, op.element) : {kind: KINDS.includes(op.kind) ? op.kind : 'text', x: 200, y: 200, w: 800, h: 200, style: {size: 32}};
        const next = {...before, style: {...before.style}};
        if (op.text !== undefined) next.text = textMd(op.text);
        for (const key of ['x', 'y', 'w', 'h']) if (op[key] !== undefined) next[key] = op[key];
        if (op.style && typeof op.style === 'object') Object.assign(next.style, op.style);
        if (op.src !== undefined) next.src = op.src;
        if (next.kind === 'video' && op.src !== undefined && !videoInfo(op.src)) throw bad('src of a video is an https link to an .mp4 or .webm file, or a YouTube or Vimeo page.');
        if (op.table !== undefined) { const t = mdTable(op.table); next.rows = t.rows; if (t.header) next.style.header = true; else delete next.style.header; }
        if (op.chart !== undefined) next.chart = typeof op.chart === 'string' ? JSON.parse(op.chart) : op.chart;
        const e = cleanElement(next, kind === 'set_element' ? before.id : undefined);
        if (kind === 'set_element') s.elements[s.elements.indexOf(before)] = e; else s.elements.push(e);
        touched.push(s.id);
      } else if (kind === 'delete_element') {
        const s = deck.slides[needSlide(deck, op.slide)];
        s.elements = s.elements.filter((e) => e !== needElement(s, op.element));
        touched.push(s.id);
      } else throw bad('op must be replace_slide, insert_slide, delete_slide, move_slide, set_theme, set_element, add_element, delete_element or set_notes.');
    } catch (error) {
      throw bad('Edit ' + (k + 1) + ': ' + error.message);
    }
  });
  guard(deck);
  return [...new Set(touched)];
}

// ------------------------------------------------------------------------- pages

const fill = (v, look) => (v === 'accent' ? look.accent : v === 'primary' ? look.primary : v);
/** An arrow from the left to the right of a w x h box, as SVG paths (the editor draws the same). */
export function arrowSvg(w, h, stroke) {
  const t = Math.max(3, Math.round(Math.min(h, 60) / 6));
  const head = Math.min(w / 2, t * 4);
  const y = h / 2;
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible"><path d="M0 ' + y + 'H' + (w - head * 0.8) + '" stroke="' + stroke + '" stroke-width="' + t + '" stroke-linecap="round" fill="none"/><path d="M' + (w - head) + ' ' + (y - head * 0.6) + 'L' + w + ' ' + y + 'L' + (w - head) + ' ' + (y + head * 0.6) + 'Z" fill="' + stroke + '"/></svg>';
}
/** An element as HTML inside a slide (percent boxes; font sizes in container units, so the page scales). */
export function elementHtml(e, look) {
  const st = e.style ?? {};
  const box = 'left:' + (e.x / W * 100).toFixed(3) + '%;top:' + (e.y / H * 100).toFixed(3) + '%;width:' + (e.w / W * 100).toFixed(3) + '%;height:' + (e.h / H * 100).toFixed(3) + '%;';
  const color = st.color ?? (e.role === 'title' && look.system ? look.primary : null);
  const font = 'font-size:' + ((st.size ?? 32) / 16).toFixed(3) + 'cqw;' + (st.bold ? 'font-weight:700;' : '') + (st.italic ? 'font-style:italic;' : '') + (color ? 'color:' + color + ';' : '') + 'text-align:' + (st.align ?? 'left') + ';'
    + (e.role === 'title' || e.role === 'subtitle' ? 'font-family:' + look.heading + ';' : '')
    + 'justify-content:' + ({top: 'flex-start', middle: 'center', bottom: 'flex-end'})[st.valign ?? (e.kind === 'shape' ? 'middle' : 'top')] + ';';
  const radius = (k) => 'border-radius:' + (look.radius * k / 16).toFixed(3) + 'cqw;';
  const inline = (html) => String(html ?? '').replace(/<a href="/g, '<a target="_blank" rel="noopener noreferrer" href="');
  const lines = (html) => inline(html).split('<br>');
  if (e.kind === 'image') return e.src ? '<img class="el" style="' + box + 'object-fit:contain" src="' + esc(e.src) + '" alt="' + esc(e.alt ?? '') + '">' : '';
  if (e.kind === 'chart') return '<div class="el chart" style="' + box + '">' + chartSvg(e.chart, {width: Math.max(200, e.w), height: Math.max(120, e.h)}) + '</div>';
  if (e.kind === 'video') {
    const v = videoInfo(e.src);
    if (!v) return '';
    if (v.provider === 'file') return '<video class="el" style="' + box + 'background:#000;' + radius(0.5) + '" src="' + esc(v.src) + '" controls preload="metadata" playsinline></video>';
    return '<iframe class="el" style="' + box + 'border:0;background:#000;' + radius(0.5) + '" src="' + esc(videoEmbed(v)) + '" title="' + esc(e.alt || 'Video') + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe>';
  }
  if (e.kind === 'table') {
    const cells = e.rows.map((r, i) => '<tr>' + r.map((c) => (i === 0 && st.header ? '<th>' : '<td>') + inline(c) + (i === 0 && st.header ? '</th>' : '</td>')).join('') + '</tr>').join('');
    return '<div class="el table" style="' + box + font + '--line:' + look.accent + '"><table>' + cells + '</table></div>';
  }
  if (e.kind === 'shape') {
    const shape = st.shape ?? 'rect';
    const bg = fill(st.fill, look) ?? look.accent;
    if (shape === 'arrow') return '<div class="el" style="' + box + '">' + arrowSvg(e.w, e.h, bg) + '</div>';
    const look2 = shape === 'line' ? 'border-top:' + Math.max(2, Math.round(e.h / 8)) / 16 + 'cqw solid ' + bg + ';height:0;' : 'background:' + bg + ';' + (shape === 'ellipse' ? 'border-radius:50%;' : shape === 'round' ? radius(1) : '');
    return '<div class="el text" style="' + box + look2 + font + '">' + (e.text ? '<div>' + inline(e.text) + '</div>' : '') + '</div>';
  }
  const back = st.fill ? 'background:' + fill(st.fill, look) + ';' : '';
  const body = st.list ? '<' + (st.list === 'number' ? 'ol' : 'ul') + '>' + lines(e.text).filter((l) => l.trim()).map((l) => '<li>' + l + '</li>').join('') + '</' + (st.list === 'number' ? 'ol' : 'ul') + '>' : '<div>' + inline(e.text) + '</div>';
  return '<div class="el text" style="' + box + back + font + '">' + body + '</div>';
}
export const slideHtml = (s, look) => '<section class="slide" style="background:' + look.bg + ';color:' + look.fg + ';font-family:' + look.body + ';--accent:' + look.accent + '">' + s.elements.map((e) => elementHtml(e, look)).join('') + '</section>';

const PAGE_CSS = ':root{color-scheme:light dark}body{margin:0;padding:32px clamp(12px,4vw,48px) 64px;background:#e9e8e4;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f}'
  + 'header{max-width:1100px;margin:0 auto 20px}h1{font:500 28px/1.2 ui-serif,Georgia,serif;margin:0 0 4px}header span{color:#6b6b6b;font-size:12.5px}'
  + '.wrap{max-width:1100px;margin:0 auto 28px}.slide{position:relative;aspect-ratio:16/9;container-type:inline-size;overflow:hidden;border-radius:8px;box-shadow:0 2px 14px rgba(0,0,0,.14)}'
  + '.el{position:absolute;box-sizing:border-box;margin:0;display:flex;flex-direction:column;line-height:1.25;overflow:hidden;word-break:break-word}.el.text{padding:.4cqw .6cqw}.el ul,.el ol{margin:0;padding-left:1.3em}.el li{margin:.25em 0}.el li::marker{color:var(--accent)}.el a{color:var(--accent)}'
  + '.el.chart svg{width:100%;height:100%}.el code{font-family:ui-monospace,Menlo,monospace;background:rgba(128,128,128,.18);border-radius:.2em;padding:0 .2em}'
  + '.el.table{overflow:hidden}.el table{width:100%;height:100%;border-collapse:collapse}.el th,.el td{border:.08cqw solid color-mix(in srgb,var(--line) 45%,transparent);padding:.3em .5em;text-align:inherit;vertical-align:top}.el th{background:color-mix(in srgb,var(--line) 16%,transparent);font-weight:700}'
  + '.notes{margin:8px 4px 0;font-size:13px;color:#555;white-space:pre-wrap}.num{font-size:12px;color:#8a8f98;margin:0 4px 6px}.empty{max-width:1100px;margin:0 auto;color:#6b6b6b}'
  + '@media (prefers-color-scheme:dark){body{background:#151515;color:#e6e6e6}.notes{color:#aaa}}@media print{body{background:#fff;padding:0}.wrap{break-after:page;margin:0}.slide{box-shadow:none;border-radius:0}header,.num{display:none}}';

/** A deck as a page of its own: every slide as a 16:9 section (in its design system when it has one), its notes under it. */
export function deckPage(deck, {title = 'Untitled deck', date = '', designSystem} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const look = deckLook(deck.theme, designSystem === undefined ? deck.system : designSystem);
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_CSS + '</style></head><body>'
    + '<header><h1>' + esc(title) + '</h1><span>' + deck.slides.length + ' slide' + (deck.slides.length === 1 ? '' : 's') + (when ? ' · ' + esc(when) : '') + (look.system ? ' · ' + esc(look.system) : '') + '</span></header>'
    + (deck.slides.length ? '' : '<p class="empty">This presentation has no slides yet.</p>')
    + deck.slides.map((s, i) => '<div class="wrap"><div class="num">' + (i + 1) + '</div>' + slideHtml(s, look) + (s.notes ? '<p class="notes">' + esc(s.notes) + '</p>' : '') + '</div>').join('') + '</body></html>';
}

/** The first slide as the Artifacts page's card draws it: the look and a few boxes. */
export function deckPreview(deck) {
  const s = deck.slides[0];
  const look = deckLook(deck.theme, deck.system);
  return {
    count: deck.slides.length,
    theme: {bg: look.bg, fg: look.fg, accent: look.accent, font: deck.system ? 'sans' : deck.theme.font},
    elements: (s?.elements ?? []).slice(0, 12).map((e) => {
      const st = e.style ?? {};
      return {k: e.kind, x: e.x, y: e.y, w: e.w, h: e.h, ...(e.kind === 'text' || e.kind === 'shape' ? {t: textOf(e.text).slice(0, 140)} : {}), ...(e.kind === 'chart' ? {t: e.chart.title, chart: e.chart.kind} : {}),
        ...(st.size ? {size: st.size} : {}), ...(st.bold ? {bold: true} : {}), ...(st.align ? {align: st.align} : {}), ...(st.color ? {color: st.color} : {}), ...(st.fill ? {fill: fill(st.fill, look)} : {}), ...(st.shape ? {shape: st.shape} : {}), ...(st.list ? {list: st.list} : {})};
    }),
  };
}

// --------------------------------------------------------------------- the kind

export const SLIDES_DESCRIPTION = 'Slides, as Claude\'s Slides: a 16:9 deck the person edits with you (a talk, a pitch, a lesson, a review). '
  + 'create {title, theme, markdown} makes a new deck; slides are separated by lines of ---. In a slide: # Title, ## subtitle, - bullets (or 1. numbered), plain lines, ![alt](https://...) images (a link to an .mp4 or .webm file or to a YouTube or Vimeo page becomes a video), a Markdown table (| a | b | lines), a ```chart fenced block of JSON {"kind":"bar|line|area|pie","title":"...","labels":["Q1","Q2"],"series":[{"name":"Revenue","values":[10,12]}]}, a line || between two text columns, and last a line "Notes: ..." for speaker notes (to the end of the slide). '
  + 'Layouts come from what a slide holds (only a title: title or section slide; text: title and body; two columns or text with an image or chart: two_column; an image or chart alone: image or chart); force one with a line <!-- layout: title|title_body|two_column|section|image|chart|blank -->. '
  + 'Themes: light, dark, warm, ocean, forest, mono. Keep slides short: a title and 3 to 6 bullets. '
  + 'When the deck has a design system (read gives designSystem), follow it: its background, text, primary and accent colours, its heading and body fonts and its corner radius are applied to every slide; use fill primary or accent and its colours for anything you add, and no other palette. '
  + 'read {id} gives each slide with its id, layout, Markdown and elements (id, kind, x, y, w, h in a 1600x900 space), and the open comment threads. Read before you edit: the person may have changed it. '
  + 'edit {id, ops, label}: {op: replace_slide, slide, markdown}, {op: insert_slide, after (a slide id, or start/end), markdown}, {op: delete_slide, slide}, {op: move_slide, slide, to (position, 1 is first)}, {op: set_theme, theme}, '
  + '{op: set_element, slide, element, text (Markdown) | table | x | y | w | h | style {size, bold, color, align, fill}}, {op: add_element, slide, kind: text|shape|image|video|table|chart, text|src|table|chart, x, y, w, h, style (shape: rect|round|ellipse|line|arrow)}, {op: delete_element, slide, element}, {op: set_notes, slide, notes}. '
  + 'reply {id, comment, text, resolve} answers a comment thread (the person @mentions you in comments on a slide); resolve true when done. Every edit is a version the person can go back to.';

function slidesResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this deck as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you made or changed.', ...extra};
}
const anchorOf = (slide, element) => (okId(slide) ? slide + (okId(element) ? '/' + element : '') : '');
const anchorParts = (blockId) => { const [slide = '', element = ''] = String(blockId ?? '').split('/'); return {slide, element}; };

export function createKind({service, where, ask, comments, designSystemOf = async () => null}) {
  const store = () => {
    const s = service();
    if (!s?.artifacts) throw bad('Artifacts are not available on this harness.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a deck.', 409);
    return {view: out.artifact, deck: parseDeck(out.bytes.toString('utf8'))};
  }
  const systemOf = async (id) => { try { return cleanSystem(await designSystemOf(id)); } catch { return null; } };
  const stampOf = async (view, system) => view.revision + '.' + await comments.stamp(view.id) + '.' + ((system === undefined ? await systemOf(view.id) : system)?.id ?? '');
  const charts = (deck) => Object.fromEntries(deck.slides.flatMap((s) => s.elements.filter((e) => e.kind === 'chart').map((e) => [e.id, chartSvg(e.chart, {width: Math.max(200, e.w), height: Math.max(120, e.h)})])));
  const templates = () => Object.fromEntries(LAYOUTS.map((l) => [l, layoutSlide(l)]));
  const withComments = async (id) => (await comments.list(id)).map((c) => ({...c, ...anchorParts(c.blockId)}));

  async function create({title, markdown, theme, projectId = '', sessionId, author, label}) {
    const slides = markdown ? mdSlides(markdown) : [];
    const deck = parseDeck({theme: theme ?? 'light', slides});
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled deck', type: TYPE, content: deckText(deck), projectId, sessionId, author, label});
    if (sessionId) await comments.setSession(view.id, sessionId);
    return view;
  }
  const where2 = (slide, element) => (slide ? ' on slide ' + slide + (element ? ' (element ' + element + ')' : '') : '');

  function tool() {
    return {
      name: TOOL,
      description: SLIDES_DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the deck id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        theme: {type: 'string', enum: Object.keys(THEMES), description: 'create: the theme (default light).'},
        markdown: {type: 'string', description: 'create: the whole deck in Markdown, slides separated by --- lines.'},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['replace_slide', 'insert_slide', 'delete_slide', 'move_slide', 'set_theme', 'set_element', 'add_element', 'delete_element', 'set_notes']},
          slide: {type: 'string', description: 'A slide id.'},
          after: {type: 'string', description: 'insert_slide: a slide id, or start or end.'},
          to: {type: 'number', description: 'move_slide: the new position, 1 is first.'},
          markdown: {type: 'string', description: 'replace_slide, insert_slide: slides in Markdown.'},
          theme: {type: 'string', enum: Object.keys(THEMES)},
          element: {type: 'string', description: 'set_element, delete_element: an element id.'},
          kind: {type: 'string', enum: ['text', 'shape', 'image', 'video', 'table', 'chart'], description: 'add_element: what it is.'},
          text: {type: 'string', description: 'set_element, add_element: the text in Markdown (one line per bullet).'},
          src: {type: 'string', description: 'add_element, set_element: an image https URL; a video: an https link to an .mp4 or .webm file, or a YouTube or Vimeo page.'},
          table: {type: 'string', description: 'add_element, set_element of a table: its rows as a Markdown table (| a | b | lines; a |---| line after the first makes it a header).'},
          chart: {type: 'string', description: 'add_element, set_element: a chart as JSON.'},
          x: {type: 'number'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'},
          style: {type: 'object', additionalProperties: false, description: 'set_element, add_element: style to merge.', properties: {
            size: {type: 'number', description: 'Font size in the 1600x900 space (body 32, title 60).'},
            bold: {type: 'boolean'}, italic: {type: 'boolean'},
            color: {type: 'string', description: 'Text colour, #rrggbb.'},
            align: {type: 'string', enum: ['left', 'center', 'right']},
            fill: {type: 'string', description: 'Background or shape colour, #rrggbb, accent or primary.'},
            shape: {type: 'string', enum: SHAPES},
            list: {type: 'string', enum: ['bullet', 'number', 'none']},
          }},
          notes: {type: 'string', description: 'set_notes: the speaker notes.'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Slides need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          return slidesResult(await create({title: args.title, markdown: args.markdown ?? '', theme: args.theme, projectId: projectId ?? '', sessionId, author: 'agent', label: args.label}));
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, deck} = await load(id);
          const system = await systemOf(id);
          const open = (await withComments(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, slide: c.slide, element: c.element || undefined, quote: c.quote || undefined, messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))}));
          return {id, title: view.title, version: view.version, theme: deck.theme.name, ...(system ? {designSystem: system} : {}), slides: deck.slides.map((s, i) => ({id: s.id, n: i + 1, layout: s.layout, markdown: slideMd(s),
            elements: s.elements.map((e) => ({id: e.id, kind: e.kind, ...(e.role ? {role: e.role} : {}), x: e.x, y: e.y, w: e.w, h: e.h, ...(e.kind === 'text' || e.kind === 'shape' ? {text: inlineMd(e.text).slice(0, 200)} : {})}))})), openComments: open};
        }
        if (args.action === 'edit') {
          let touched = [];
          // The tool's style list "none" clears a list.
          const ops = Array.isArray(args.ops) ? args.ops.map((o) => (o?.style?.list === 'none' ? {...o, style: {...o.style, list: undefined}} : o)) : args.ops;
          const system = await systemOf(id);
          const out = await store().transform(id, (before, view) => {
            if (view.type !== TYPE || !isDeckText(before)) throw bad('This artifact is not a deck: use the artifact tool.');
            const deck = withSystem(parseDeck(before), system);
            touched = applyAgentOps(deck, ops);
            return deckText(deck);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          return slidesResult(view, {changedSlides: touched});
        }
        if (args.action === 'reply') {
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {deck: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit or reply.');
      },
    };
  }

  function routes(route, body) {
    const base = '/api/artifacts/' + TYPE;
    const full = async (view, deck) => { const system = await systemOf(view.id); return {stamp: await stampOf(view, system), artifact: view, deck, designSystem: system, comments: await withComments(view.id), charts: charts(deck)}; };
    route(base, ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, deck} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {...await full(view, deck), templates: templates(), themes: THEMES, sessionId: (await comments.sessionOf(id)) ?? view.sessionId ?? null};
    });
    route(base + '/create', ['POST'], async (request) => {
      const input = await body(request);
      const view = await create({title: input.title, markdown: typeof input.markdown === 'string' ? input.markdown : '', theme: typeof input.theme === 'string' ? input.theme : undefined, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      const {deck} = await load(view.id);
      return {...await full(view, deck), templates: templates(), themes: THEMES};
    });
    route(base + '/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view = null;
      let deck = null;
      if (Array.isArray(input.ops) && input.ops.length) {
        const system = await systemOf(id);
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a deck.', 409);
          deck = withSystem(parseDeck(before), system);
          applyEditorOps(deck, input.ops);
          return deckText(deck);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !deck) { const got = await load(id); view ??= got.view; deck ??= got.deck; }
      const system = await systemOf(id);
      return {stamp: await stampOf(view, system), artifact: view, deck, designSystem: system, charts: charts(deck)};
    });
    route(base + '/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a deck.', 409);
      const text = deckText(withSystem(parseDeck(old.bytes.toString('utf8')), await systemOf(id)));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route(base + '/comment', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') thread = await comments.add(id, {blockId: anchorOf(input.slide, input.element), quote: input.quote, text: input.text, name});
      else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const at = anchorParts(thread.blockId);
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Slides comment] ' + (name || 'The person') + ' mentioned you in a comment on the deck "' + view.title + '" (deck id ' + id + ')' + where2(at.slide, at.element) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the deck (slides tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await withComments(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route(base + '/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const slide = okId(input.slide) ? input.slide : '';
      const asked = await ask(view, '[Slides request] About the deck "' + view.title + '" (deck id ' + id + ')' + where2(slide, okId(input.element) ? input.element : '') + ':\n\n' + text
        + '\n\nRead the deck (slides tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {deck} = await load(id); return deckPreview(deck); } catch { return null; }
  }
  // The page: in the design system given by the caller when there is one, else the deck's own copy of it.
  const page = (text, meta) => deckPage(parseDeck(text), meta);
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page};
}
