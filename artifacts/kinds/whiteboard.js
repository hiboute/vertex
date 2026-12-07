/**
 * artifacts/kinds/whiteboard.js: the Whiteboard kind, as Claude's Whiteboard: an infinite canvas
 * of sticky notes, shapes, text, frames, images, freehand strokes, lines and arrows that attach
 * to items. The person draws on it live (web: whiteboard.client.js, iPhone, iPad and Mac:
 * WhiteboardEditorView.swift), comments on an item or a point and @mentions the agent there;
 * the agent reads and edits it with the `whiteboard` tool. Every edit is a version; the
 * person's own edits within ten minutes of each other share one.
 *
 * A version is JSON: {format: 'vx-board', v: 1, items: [...]}, an item being
 *   {id, kind: sticky|rect|ellipse|diamond|text|arrow|line|pen|frame|image, x, y, w, h, rot?,
 *    text, color (a palette name), stroke (line width), size? (text), points? (line, pen: [x, y]
 *    relative to x, y), from?/to? (arrow: an item id or a point {x, y}), src? (image), z}.
 * Board coordinates are pixels, y down. An arrow has no box of its own: its ends make it.
 *
 *   GET  /api/artifacts/whiteboard?id=&stamp=   {board, stamp, artifact, comments, sessionId} (or {same: true})
 *   POST /api/artifacts/whiteboard/create       {title?, projectId?, items?} -> a new board ("Untitled whiteboard")
 *   POST /api/artifacts/whiteboard/ops          {id, ops, title?}: the person's live edits, item by item
 *   POST /api/artifacts/whiteboard/restore      {id, version}: an earlier version becomes the newest
 *   POST /api/artifacts/whiteboard/comment      {id, action: add|reply|resolve|reopen|delete, item?, x?, y?, ...}
 *   POST /api/artifacts/whiteboard/ask          {id, text, items?, x?, y?}: "Ask" in the editor's bar
 */
import { randomBytes } from 'node:crypto';
import { MENTION } from '../docs.js';

export const TYPE = 'whiteboard';
export const TOOL = 'whiteboard';
export const FORMAT = 'vx-board';
export const AGENT_NAME = 'Vertex';
export const KINDS = ['sticky', 'rect', 'ellipse', 'diamond', 'text', 'arrow', 'line', 'pen', 'frame', 'image'];
export const MAX_ITEMS = 2000;
const MAX_TEXT = 4000;
const MAX_POINTS = 2000;
const LIMIT = 1_000_000;

/** The palette: each name has a fill (notes, shapes), a line (outlines, strokes, arrows) and a text colour. */
export const COLORS = {
  yellow: {fill: '#fff1a8', line: '#d4a800', text: '#7a5c00'},
  orange: {fill: '#ffdcbf', line: '#e07a2e', text: '#a4501a'},
  red: {fill: '#ffcdc8', line: '#d64541', text: '#a12a26'},
  pink: {fill: '#ffd3e8', line: '#c2417a', text: '#8f2a5a'},
  purple: {fill: '#e4d9ff', line: '#7a5af5', text: '#5638c4'},
  blue: {fill: '#d5e5ff', line: '#3b6fd8', text: '#2a52a8'},
  teal: {fill: '#ccefea', line: '#1f9c8f', text: '#16736a'},
  green: {fill: '#d6f2d3', line: '#2f9e44', text: '#22743a'},
  gray: {fill: '#eceae4', line: '#7b7f87', text: '#4a4d52'},
  white: {fill: '#ffffff', line: '#c9c6be', text: '#1f1f1f'},
  black: {fill: '#ffffff', line: '#1f1f1f', text: '#1f1f1f'},
};
export const COLOR_NAMES = Object.keys(COLORS);
const DEFAULT_COLOR = {sticky: 'yellow', rect: 'blue', ellipse: 'blue', diamond: 'blue', text: 'black', arrow: 'black', line: 'black', pen: 'black', frame: 'gray', image: 'gray'};
export const DEFAULT_SIZE = {sticky: [200, 200], rect: [220, 120], ellipse: [200, 130], diamond: [200, 140], text: [260, 48], arrow: [0, 0], line: [200, 0], pen: [100, 100], frame: [640, 420], image: [320, 220]};
const GAP = 40;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
export const newId = () => 'i' + randomBytes(5).toString('hex');
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const r1 = (n) => Math.round(n * 10) / 10;
const finite = (v) => typeof v === 'number' ? Number.isFinite(v) : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)));
const coord = (v, d = 0) => finite(v) ? r1(Math.min(LIMIT, Math.max(-LIMIT, Number(v)))) : d;
const size = (v, d) => finite(v) ? r1(Math.min(20000, Math.max(1, Number(v)))) : d;
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return finite(v) && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

// ----------------------------------------------------------------------- items

/** An arrow's end: an item id, or a point ({x, y}, [x, y] or "x,y"). */
export function cleanEnd(v, d) {
  if (typeof v === 'string') {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
    if (m) return {x: coord(m[1]), y: coord(m[2])};
    if (ID.test(v)) return v;
    return d;
  }
  if (Array.isArray(v) && v.length >= 2 && finite(v[0]) && finite(v[1])) return {x: coord(v[0]), y: coord(v[1])};
  if (v && typeof v === 'object') {
    if (typeof v.item === 'string' && ID.test(v.item)) return v.item;
    if (finite(v.x) && finite(v.y)) return {x: coord(v.x), y: coord(v.y)};
  }
  return d;
}
function cleanPoints(list) {
  const out = [];
  for (const p of (Array.isArray(list) ? list : []).slice(0, MAX_POINTS)) {
    const x = Array.isArray(p) ? p[0] : p?.x, y = Array.isArray(p) ? p[1] : p?.y;
    if (finite(x) && finite(y)) out.push([coord(x), coord(y)]);
  }
  return out;
}
function cleanSrc(v) {
  const src = String(v ?? '').trim();
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 2_000_000) return src;
  return /^https:\/\/[^\s"'<>]+$/i.test(src) && src.length <= 2000 ? src : '';
}

/** One item, cleaned: unknown kinds become sticky notes, numbers are clamped, text is plain. */
export function cleanItem(input, keepId) {
  const i = input && typeof input === 'object' ? input : {};
  const kind = KINDS.includes(i.kind) ? i.kind : 'sticky';
  const id = typeof keepId === 'string' ? keepId : (typeof i.id === 'string' && ID.test(i.id) ? i.id : newId());
  const out = {id, kind};
  const [dw, dh] = DEFAULT_SIZE[kind];
  if (kind === 'arrow') {
    out.from = cleanEnd(i.from, {x: 0, y: 0});
    out.to = cleanEnd(i.to, {x: 120, y: 0});
  } else {
    out.x = coord(i.x); out.y = coord(i.y);
    out.w = size(i.w, dw || 1); out.h = kind === 'line' ? (finite(i.h) ? r1(Math.min(20000, Math.max(0, Number(i.h)))) : 0) : size(i.h, dh || 1);
    const rot = Number(i.rot);
    if (finite(i.rot) && rot % 360 !== 0 && !['line', 'pen'].includes(kind)) { let a = ((rot % 360) + 360) % 360; if (a > 180) a -= 360; out.rot = r1(a); }
  }
  out.text = kind === 'pen' || kind === 'line' ? '' : String(i.text ?? i.label ?? '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXT);
  out.color = COLOR_NAMES.includes(i.color) ? i.color : DEFAULT_COLOR[kind];
  if (['rect', 'ellipse', 'diamond', 'arrow', 'line', 'pen', 'frame'].includes(kind)) out.stroke = clampInt(i.stroke, 1, 16, kind === 'pen' ? 3 : 2);
  if (kind === 'text') out.size = clampInt(i.size, 10, 120, 20);
  if (kind === 'pen') { out.points = cleanPoints(i.points); if (!out.points.length) out.points = [[0, 0]]; }
  if (kind === 'line') { out.points = cleanPoints(i.points); if (out.points.length < 2) out.points = [[0, 0], [out.w, out.h]]; }
  if (kind === 'image') out.src = cleanSrc(i.src);
  out.z = finite(i.z) ? Math.round(Number(i.z) * 1000) / 1000 : 0;
  return out;
}

/** Arrows whose item ends are gone are dropped (the item they pointed at was deleted). */
function dropDangling(board) {
  const ids = new Set(board.items.filter((x) => x.kind !== 'arrow').map((x) => x.id));
  board.items = board.items.filter((x) => x.kind !== 'arrow' || [x.from, x.to].every((e) => typeof e !== 'string' || ids.has(e)));
  return board;
}

/** A board from its JSON text (or an empty one). */
export function parseBoard(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const items = Array.isArray(value?.items) ? value.items.slice(0, MAX_ITEMS).map((x) => cleanItem(x)) : [];
  const seen = new Set();
  for (const x of items) { if (seen.has(x.id)) x.id = newId(); seen.add(x.id); }
  return dropDangling({format: FORMAT, v: 1, items});
}
export const boardText = (board) => JSON.stringify({format: FORMAT, v: 1, items: board.items});
export const isBoardText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// -------------------------------------------------------------------- geometry

const byIdOf = (items) => new Map(items.map((x) => [x.id, x]));
const centre = (b) => ({x: b.x + b.w / 2, y: b.y + b.h / 2});

/** Where a line from the centre of `it` towards (tx, ty) leaves its outline. */
export function edgePoint(it, tx, ty) {
  const hw = Math.max(1, it.w / 2), hh = Math.max(1, it.h / 2);
  const cx = it.x + hw, cy = it.y + hh;
  const dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return {x: cx, y: cy};
  let t;
  if (it.kind === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
  else if (it.kind === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  t = Math.min(1, t);
  return {x: cx + dx * t, y: cy + dy * t};
}

/** The two ends of an arrow, on the outline of the items it joins: {x1, y1, x2, y2}. */
export function arrowEnds(arrow, byId) {
  const it = (e) => (typeof e === 'string' ? byId.get(e) : null);
  const a = it(arrow.from), b = it(arrow.to);
  const pa = a ? centre(a) : (typeof arrow.from === 'object' ? arrow.from : {x: 0, y: 0});
  const pb = b ? centre(b) : (typeof arrow.to === 'object' ? arrow.to : {x: 0, y: 0});
  const s = a ? edgePoint(a, pb.x, pb.y) : pa;
  const e = b ? edgePoint(b, pa.x, pa.y) : pb;
  return {x1: s.x, y1: s.y, x2: e.x, y2: e.y};
}

/** The box an item takes on the board (an arrow's: the box of its ends). */
export function boxOf(item, byId) {
  if (item.kind === 'arrow') {
    const e = arrowEnds(item, byId);
    return {x: Math.min(e.x1, e.x2), y: Math.min(e.y1, e.y2), w: Math.abs(e.x2 - e.x1), h: Math.abs(e.y2 - e.y1)};
  }
  return {x: item.x, y: item.y, w: item.w, h: item.h};
}
/** The box around items, or null. */
export function boundsOf(items, byId = byIdOf(items)) {
  let b = null;
  for (const it of items) {
    const x = boxOf(it, byId);
    if (!b) { b = {...x}; continue; }
    const x2 = Math.max(b.x + b.w, x.x + x.w), y2 = Math.max(b.y + b.h, x.y + x.h);
    b.x = Math.min(b.x, x.x); b.y = Math.min(b.y, x.y); b.w = x2 - b.x; b.h = y2 - b.y;
  }
  return b;
}
const inside = (a, f) => a.x >= f.x && a.y >= f.y && a.x + a.w <= f.x + f.w && a.y + a.h <= f.y + f.h;
/** The frame an item sits in (the smallest that holds it), or null. */
export function frameOf(item, items) {
  if (item.kind === 'arrow') return null;
  let best = null;
  for (const f of items) if (f.kind === 'frame' && f.id !== item.id && inside(item, f) && (!best || f.w * f.h < best.w * best.h)) best = f;
  return best;
}
/** Moves an item to (x, y); a frame takes the items in it along. */
function moveTo(board, item, x, y) {
  const dx = coord(x) - item.x, dy = coord(y) - item.y;
  if (!dx && !dy) return;
  const riders = item.kind === 'frame' ? board.items.filter((o) => o !== item && o.kind !== 'arrow' && inside(o, item)) : [];
  item.x = r1(item.x + dx); item.y = r1(item.y + dy);
  for (const o of riders) { o.x = r1(o.x + dx); o.y = r1(o.y + dy); }
  // Arrows with a free end inside a moved frame follow it too.
  if (item.kind === 'frame') {
    const old = {x: item.x - dx, y: item.y - dy, w: item.w, h: item.h};
    for (const a of board.items) if (a.kind === 'arrow') for (const k of ['from', 'to']) {
      const e = a[k];
      if (typeof e === 'object' && e.x >= old.x && e.y >= old.y && e.x <= old.x + old.w && e.y <= old.y + old.h) a[k] = {x: r1(e.x + dx), y: r1(e.y + dy)};
    }
  }
}
const topZ = (items) => items.reduce((m, x) => Math.max(m, x.z || 0), 0);

// ------------------------------------------------------------------ placement

/** Rows of boxes from (0, 0): positions and the extent. */
function flow(items, cols, gap = GAP) {
  const pos = [];
  let y = 0, width = 0;
  for (let r = 0; r * cols < items.length; r++) {
    const row = items.slice(r * cols, r * cols + cols);
    const rowH = Math.max(...row.map((x) => x.h));
    let x = 0;
    for (const it of row) { pos.push({x, y: y + (rowH - it.h) / 2}); x += it.w + gap; }
    width = Math.max(width, x - gap);
    y += rowH + gap;
  }
  return {pos, w: width, h: Math.max(0, y - gap)};
}
const colsFor = (n) => n <= 4 ? Math.max(1, n) : Math.min(6, Math.ceil(Math.sqrt(n)));

/**
 * Puts the new items that came without coordinates where they fit: inside the frame named by
 * their `in`, or in rows below what the board already holds, so the agent never has to work
 * out positions. `fresh` are cleaned items, `placed` the set of those given x and y, `parent`
 * maps an item id to the frame it goes in.
 */
function place(board, fresh, placed, parent) {
  const byId = byIdOf(board.items);
  const loose = fresh.filter((x) => x.kind !== 'arrow' && !placed.has(x.id));
  const groups = new Map();
  for (const it of loose) {
    const f = parent.get(it.id);
    if (f && byId.get(f)?.kind === 'frame' && f !== it.id) { if (!groups.has(f)) groups.set(f, []); groups.get(f).push(it); }
  }
  const children = new Set([...groups.values()].flat().map((x) => x.id));
  // The size of a frame comes from what goes in it.
  const plans = new Map();
  for (const [fid, list] of groups) {
    const f = byId.get(fid);
    const fits = placed.has(fid) || !loose.includes(f) ? Math.max(1, Math.floor((f.w - 48 + GAP) / (Math.max(...list.map((x) => x.w)) + GAP))) : colsFor(list.length);
    const plan = flow(list, fits);
    plans.set(fid, plan);
    if (loose.includes(f)) { f.w = Math.max(f.w, plan.w + 48); f.h = Math.max(f.h, plan.h + 80); }
  }
  // The rest, below the board as it is.
  const top = loose.filter((x) => !children.has(x.id));
  if (top.length) {
    const others = board.items.filter((x) => !top.includes(x) && !children.has(x.id) && (x.kind !== 'arrow'));
    const b = boundsOf(others, byId);
    const ox = b ? b.x : 0, oy = b ? b.y + b.h + 80 : 0;
    const plan = flow(top, colsFor(top.length));
    top.forEach((it, k) => { it.x = r1(ox + plan.pos[k].x); it.y = r1(oy + plan.pos[k].y); });
  }
  for (const [fid, list] of groups) {
    const f = byId.get(fid);
    const plan = plans.get(fid);
    const already = board.items.filter((o) => o !== f && o.kind !== 'arrow' && !list.includes(o) && inside(o, f));
    const floor = already.reduce((m, o) => Math.max(m, o.y + o.h + GAP), f.y + 56);
    list.forEach((it, k) => { it.x = r1(f.x + 24 + plan.pos[k].x); it.y = r1(floor + plan.pos[k].y); });
    const right = Math.max(...list.map((x) => x.x + x.w)) + 24, bottom = Math.max(...list.map((x) => x.y + x.h)) + 24;
    f.w = r1(Math.max(f.w, right - f.x)); f.h = r1(Math.max(f.h, bottom - f.y));
  }
}

/**
 * Adds items (the agent's add and create, the editor's create): ids the caller chose are kept
 * when free, so the items of one call can point at each other (an arrow's from and to, an
 * item's `in`); items without x and y are placed. Returns the new items and the id map.
 */
export function addItems(board, list) {
  if (!Array.isArray(list)) throw bad('items must be a list.');
  if (board.items.length + list.length > MAX_ITEMS) throw bad('A whiteboard holds at most ' + MAX_ITEMS + ' items.');
  const taken = new Set(board.items.map((x) => x.id));
  const map = new Map();
  const fresh = [];
  const placed = new Set();
  const parent = new Map();
  let z = topZ(board.items);
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') throw bad('Each item is an object.');
    const want = typeof raw.id === 'string' && ID.test(raw.id) && !taken.has(raw.id) ? raw.id : newId();
    if (typeof raw.id === 'string' && raw.id) map.set(raw.id, want);
    taken.add(want);
    const it = cleanItem({...raw, z: finite(raw.z) ? raw.z : (raw.kind === 'frame' ? -1 : ++z)}, want);
    if (!['line', 'pen'].includes(it.kind) && it.kind !== 'arrow' && !finite(raw.w) && !finite(raw.h) && it.kind === 'text' && it.text) {
      // A text grows with its lines.
      const lines = it.text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 28)), 0);
      it.h = Math.max(it.h, Math.round(lines * it.size * 1.4 + 12));
    }
    if (finite(raw.x) && finite(raw.y)) placed.add(it.id);
    if (typeof raw.in === 'string' && raw.in) parent.set(it.id, raw.in);
    fresh.push(it);
  }
  const resolve = (v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v);
  for (const it of fresh) {
    if (it.kind === 'arrow') { it.from = resolve(it.from); it.to = resolve(it.to); }
    if (parent.has(it.id)) parent.set(it.id, resolve(parent.get(it.id)));
  }
  const ids = new Set([...taken]);
  for (const it of fresh) if (it.kind === 'arrow') for (const k of ['from', 'to']) if (typeof it[k] === 'string' && !ids.has(it[k])) throw bad('No item "' + it[k] + '" for an arrow to ' + (k === 'from' ? 'start' : 'end') + ' at.');
  board.items.push(...fresh);
  place(board, fresh, placed, parent);
  return {added: fresh, ids: Object.fromEntries([...map].filter(([k, v]) => k !== v))};
}

/** Arranges items (ids) as a grid, a row, a column or a tree (along the arrows between them), from where they start. */
export function layoutItems(board, ids, as = 'grid', gap = GAP) {
  const byId = byIdOf(board.items);
  const list = [...new Set(ids)].map((id) => byId.get(id)).filter((x) => x && x.kind !== 'arrow');
  if (!list.length) throw bad('layout needs the ids of items to arrange.');
  if (!['grid', 'row', 'column', 'tree'].includes(as)) throw bad('as must be grid, row, column or tree.');
  const g = Math.min(400, Math.max(0, finite(gap) ? Number(gap) : GAP));
  const start = boundsOf(list, byId);
  const target = new Map();
  if (as === 'row' || as === 'column') {
    const across = Math.max(...list.map((x) => (as === 'row' ? x.h : x.w)));
    let at = 0;
    for (const it of list) {
      target.set(it, as === 'row' ? {x: start.x + at, y: start.y + (across - it.h) / 2} : {x: start.x + (across - it.w) / 2, y: start.y + at});
      at += (as === 'row' ? it.w : it.h) + g;
    }
  } else if (as === 'grid') {
    const cols = Math.ceil(Math.sqrt(list.length));
    const cw = Math.max(...list.map((x) => x.w)), ch = Math.max(...list.map((x) => x.h));
    list.forEach((it, k) => target.set(it, {x: start.x + (k % cols) * (cw + g) + (cw - it.w) / 2, y: start.y + Math.floor(k / cols) * (ch + g) + (ch - it.h) / 2}));
  } else {
    // A tidy tree, top down: each node centred over its children.
    const set = new Set(list.map((x) => x.id));
    const kids = new Map(list.map((x) => [x.id, []]));
    const hasParent = new Set();
    for (const a of board.items) {
      if (a.kind !== 'arrow' || typeof a.from !== 'string' || typeof a.to !== 'string') continue;
      if (set.has(a.from) && set.has(a.to) && a.from !== a.to && !hasParent.has(a.to)) { kids.get(a.from).push(a.to); hasParent.add(a.to); }
    }
    const seen = new Set();
    const roots = list.filter((x) => !hasParent.has(x.id));
    const depthH = [];
    const levels = (id, d) => { if (seen.has(id)) return; seen.add(id); depthH[d] = Math.max(depthH[d] ?? 0, byId.get(id).h); for (const k of kids.get(id)) levels(k, d + 1); };
    for (const r of roots) levels(r.id, 0);
    for (const x of list) if (!seen.has(x.id)) { roots.push(x); levels(x.id, 0); }
    const placedIds = new Set();
    const widthOf = new Map();
    const measure = (id) => {
      if (placedIds.has(id)) return 0;
      placedIds.add(id);
      const ks = kids.get(id).filter((k) => !placedIds.has(k));
      const sum = ks.map(measure).reduce((a, b) => a + b, 0) + Math.max(0, ks.length - 1) * g;
      const w = Math.max(byId.get(id).w, sum);
      widthOf.set(id, {w, ks});
      return w;
    };
    const tops = []; let acc = 0;
    for (const d of depthH) { tops.push(acc); acc += (d ?? 0) + g * 2; }
    const put = (id, left, d) => {
      const {w, ks} = widthOf.get(id);
      const it = byId.get(id);
      target.set(it, {x: left + (w - it.w) / 2, y: start.y + (tops[d] ?? acc) + ((depthH[d] ?? it.h) - it.h) / 2});
      const sum = ks.reduce((s, k) => s + widthOf.get(k).w, 0) + Math.max(0, ks.length - 1) * g;
      let x = left + (w - sum) / 2;
      for (const k of ks) { put(k, x, d + 1); x += widthOf.get(k).w + g; }
    };
    let left = start.x;
    for (const r of roots) { const w = measure(r.id); if (!widthOf.has(r.id)) continue; put(r.id, left, 0); left += w + g * 2; }
  }
  for (const [it, p] of target) moveTo(board, it, p.x, p.y);
  return list.map((x) => x.id);
}

// ------------------------------------------------------------------------- ops

const need = (board, id) => {
  const it = board.items.find((x) => x.id === id);
  if (!it) throw bad('No item "' + id + '" on this whiteboard. Read it again (action read) for the item ids.');
  return it;
};
function removeItem(board, id) {
  need(board, id);
  board.items = board.items.filter((x) => x.id !== id && !(x.kind === 'arrow' && (x.from === id || x.to === id)));
}
const FIELDS = ['text', 'color', 'w', 'h', 'rot', 'stroke', 'size', 'src', 'kind', 'z', 'points'];

/** One item changed by the agent: the fields given, the rest kept. */
function updateItem(board, op) {
  const it = need(board, String(op.item ?? ''));
  const next = {...it};
  for (const k of FIELDS) if (op[k] !== undefined && op[k] !== null) next[k] = op[k];
  if (op.label !== undefined && op.label !== null && op.text == null) next.text = op.label;
  if (it.kind === 'arrow') {
    if (op.from != null) next.from = op.from;
    if (op.to != null) next.to = op.to;
    if (next.kind !== 'arrow') throw bad('an arrow stays an arrow.');
  } else if (next.kind === 'arrow') throw bad('only an arrow can be an arrow: connect the items instead.');
  if (op.color != null && !COLOR_NAMES.includes(op.color)) throw bad('color must be one of ' + COLOR_NAMES.join(', ') + '.');
  const clean = cleanItem(next, it.id);
  if (clean.kind === 'arrow') for (const k of ['from', 'to']) if (typeof clean[k] === 'string' && clean[k] !== it[k]) need(board, clean[k]);
  board.items[board.items.indexOf(it)] = clean;
  // A frame takes along what is in it.
  if (clean.kind !== 'arrow' && (finite(op.x) || finite(op.y))) moveTo(board, clean, finite(op.x) ? op.x : it.x, finite(op.y) ? op.y : it.y);
  return it.id;
}

/**
 * The agent's edits (the `whiteboard` tool): add items (placed when they come without x and
 * y), update fields of one, delete one (and the arrows on it), connect two with an arrow,
 * layout some as a grid, row, column or tree. Returns the ids it touched and the id map.
 */
export function applyAgentOps(board, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw bad('Send 1 to 100 ops.');
  const touched = [];
  const ids = {};
  const own = (v) => (typeof v === 'string' && ids[v] ? ids[v] : v);
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add') {
        const items = (Array.isArray(op.items) ? op.items : []).map((x) => (x && typeof x === 'object' ? {...x, from: own(x.from), to: own(x.to), in: own(x.in)} : x));
        if (!items.length) throw bad('items is empty.');
        const out = addItems(board, items);
        Object.assign(ids, out.ids);
        touched.push(...out.added.map((x) => x.id));
      } else if (kind === 'update') {
        touched.push(updateItem(board, {...op, item: own(op.item), from: own(op.from), to: own(op.to)}));
      } else if (kind === 'delete') {
        const list = Array.isArray(op.ids) && op.ids.length ? op.ids : [op.item];
        for (const id of list) removeItem(board, own(String(id ?? '')));
      } else if (kind === 'connect') {
        const from = cleanEnd(own(op.from), null), to = cleanEnd(own(op.to), null);
        if (from === null || to === null) throw bad('connect needs from and to: item ids, or points "x,y".');
        for (const e of [from, to]) if (typeof e === 'string') need(board, e);
        const out = addItems(board, [{kind: 'arrow', from, to, text: op.label ?? op.text ?? '', color: op.color, stroke: op.stroke}]);
        touched.push(out.added[0].id);
      } else if (kind === 'layout') {
        const list = (Array.isArray(op.ids) && op.ids.length ? op.ids : Array.isArray(op.items) ? op.items : []).map((x) => own(String(x)));
        for (const id of list) need(board, id);
        touched.push(...layoutItems(board, list, op.as ?? 'grid', op.gap));
      } else throw bad('op must be add, update, delete, connect or layout.');
    } catch (error) {
      throw bad('Op ' + (k + 1) + ': ' + error.message);
    }
  });
  dropDangling(board);
  return {touched: [...new Set(touched)], ids};
}

/**
 * The editor's changes, item by item (so the person and the agent can work on different
 * items at once): set (a whole item, by id), add, delete. A set of an item someone else
 * deleted is dropped; an add whose id is taken gets a new one.
 */
export function applyEditorOps(board, ops) {
  if (!Array.isArray(ops) || ops.length > 2000) throw bad('Send 1 to 2000 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    if (op.op === 'set') {
      const at = board.items.findIndex((x) => x.id === op.item?.id);
      if (at >= 0) board.items[at] = cleanItem(op.item, board.items[at].id);
    } else if (op.op === 'add') {
      const it = cleanItem(op.item);
      if (board.items.some((x) => x.id === it.id)) it.id = newId();
      board.items.push(it);
    } else if (op.op === 'delete') {
      board.items = board.items.filter((x) => x.id !== op.id);
    } else throw bad('Unknown op "' + op.op + '".');
  }
  if (board.items.length > MAX_ITEMS) throw bad('A whiteboard holds at most ' + MAX_ITEMS + ' items.');
  return dropDangling(board);
}

/** The agent's view of an item: short, with its frame. */
export function compactItem(it, items, byId = byIdOf(items)) {
  const out = {id: it.id, kind: it.kind};
  if (it.kind === 'arrow') {
    out.from = it.from; out.to = it.to;
  } else {
    out.x = Math.round(it.x); out.y = Math.round(it.y); out.w = Math.round(it.w); out.h = Math.round(it.h);
    if (it.rot) out.rot = it.rot;
    const f = frameOf(it, items);
    if (f) out.in = f.id;
  }
  if (it.text) out.text = it.text.length > 1000 ? it.text.slice(0, 1000) + '...' : it.text;
  if (it.color !== DEFAULT_COLOR[it.kind]) out.color = it.color;
  if (it.kind === 'image') out.src = it.src.startsWith('data:') ? '(an uploaded image)' : it.src;
  if (it.kind === 'pen') out.points = it.points.length;
  void byId;
  return out;
}

// ------------------------------------------------------------------- rendering

const FONT = '-apple-system,BlinkMacSystemFont,&quot;Segoe UI&quot;,Roboto,sans-serif';
const textBox = (x, y, w, h, text, style) => '<foreignObject x="' + r1(x) + '" y="' + r1(y) + '" width="' + r1(Math.max(1, w)) + '" height="' + r1(Math.max(1, h)) + '"><div xmlns="http://www.w3.org/1999/xhtml" style="' + style + '">' + esc(text).replace(/\n/g, '<br/>') + '</div></foreignObject>';
const centred = (size, color, weight = 400) => 'width:100%;height:100%;display:flex;align-items:center;justify-content:center;text-align:center;box-sizing:border-box;padding:10px 12px;overflow:hidden;word-break:break-word;font:' + weight + ' ' + size + 'px/1.35 ' + FONT + ';color:' + color;
const headOf = (x1, y1, x2, y2, s) => {
  const a = Math.atan2(y2 - y1, x2 - x1), l = 10 + s * 2;
  const p = (da) => r1(x2 - l * Math.cos(a + da)) + ',' + r1(y2 - l * Math.sin(a + da));
  return p(0.42) + ' ' + r1(x2) + ',' + r1(y2) + ' ' + p(-0.42);
};
const sorted = (items) => [...items].sort((a, b) => (a.kind === 'frame' ? 0 : 1) - (b.kind === 'frame' ? 0 : 1) || (a.z || 0) - (b.z || 0));

/** One item as SVG markup (the shared page; the editors draw the same shapes). */
export function itemSvg(it, byId) {
  const c = COLORS[it.color] ?? COLORS.gray;
  const rot = it.rot ? ' transform="rotate(' + it.rot + ' ' + r1(it.x + it.w / 2) + ' ' + r1(it.y + it.h / 2) + ')"' : '';
  const box = (it2) => 'x="' + r1(it2.x) + '" y="' + r1(it2.y) + '" width="' + r1(it2.w) + '" height="' + r1(it2.h) + '"';
  const label = (size = 15) => it.text ? textBox(it.x, it.y, it.w, it.h, it.text, centred(size, '#1f1f1f')) : '';
  switch (it.kind) {
    case 'sticky': return '<g' + rot + '><rect ' + box({...it, x: it.x + 2, y: it.y + 3}) + ' rx="4" fill="#000" fill-opacity=".08"/><rect ' + box(it) + ' rx="4" fill="' + c.fill + '"/>' + label(16) + '</g>';
    case 'rect': return '<g' + rot + '><rect ' + box(it) + ' rx="8" fill="' + c.fill + '" stroke="' + c.line + '" stroke-width="' + it.stroke + '"/>' + label() + '</g>';
    case 'ellipse': return '<g' + rot + '><ellipse cx="' + r1(it.x + it.w / 2) + '" cy="' + r1(it.y + it.h / 2) + '" rx="' + r1(it.w / 2) + '" ry="' + r1(it.h / 2) + '" fill="' + c.fill + '" stroke="' + c.line + '" stroke-width="' + it.stroke + '"/>' + label() + '</g>';
    case 'diamond': return '<g' + rot + '><polygon points="' + [[it.w / 2, 0], [it.w, it.h / 2], [it.w / 2, it.h], [0, it.h / 2]].map(([x, y]) => r1(it.x + x) + ',' + r1(it.y + y)).join(' ') + '" fill="' + c.fill + '" stroke="' + c.line + '" stroke-width="' + it.stroke + '"/>' + (it.text ? textBox(it.x + it.w / 4, it.y + it.h / 4, it.w / 2, it.h / 2, it.text, centred(14, '#1f1f1f')) : '') + '</g>';
    case 'text': return '<g' + rot + '>' + textBox(it.x, it.y, it.w, it.h, it.text, 'width:100%;height:100%;box-sizing:border-box;padding:4px;overflow:hidden;word-break:break-word;font:' + it.size + 'px/1.35 ' + FONT + ';color:' + c.text) + '</g>';
    case 'frame': return '<g' + rot + '><rect ' + box(it) + ' rx="10" fill="#fbfaf7" stroke="' + c.line + '" stroke-opacity=".55" stroke-width="' + it.stroke + '"/>' + (it.text ? '<text x="' + r1(it.x + 4) + '" y="' + r1(it.y - 10) + '" font-size="15" font-weight="600" fill="' + c.text + '" font-family="' + FONT + '">' + esc(oneLine(it.text, 120)) + '</text>' : '') + '</g>';
    case 'image': return '<g' + rot + '>' + (it.src ? '<image ' + box(it) + ' href="' + esc(it.src) + '" preserveAspectRatio="xMidYMid meet"><title>' + esc(it.text) + '</title></image>' : '<rect ' + box(it) + ' fill="#eceae4"/>') + '<rect ' + box(it) + ' fill="none" stroke="#c9c6be"/></g>';
    case 'line': return '<polyline points="' + it.points.map(([x, y]) => r1(it.x + x) + ',' + r1(it.y + y)).join(' ') + '" fill="none" stroke="' + c.line + '" stroke-width="' + it.stroke + '" stroke-linecap="round" stroke-linejoin="round"/>';
    case 'pen': return '<polyline points="' + it.points.map(([x, y]) => r1(it.x + x) + ',' + r1(it.y + y)).join(' ') + '" fill="none" stroke="' + c.line + '" stroke-width="' + it.stroke + '" stroke-linecap="round" stroke-linejoin="round"/>';
    case 'arrow': {
      const e = arrowEnds(it, byId);
      let out = '<g><line x1="' + r1(e.x1) + '" y1="' + r1(e.y1) + '" x2="' + r1(e.x2) + '" y2="' + r1(e.y2) + '" stroke="' + c.line + '" stroke-width="' + it.stroke + '" stroke-linecap="round"/><polyline points="' + headOf(e.x1, e.y1, e.x2, e.y2, it.stroke) + '" fill="none" stroke="' + c.line + '" stroke-width="' + it.stroke + '" stroke-linecap="round" stroke-linejoin="round"/>';
      if (it.text) {
        const t = oneLine(it.text, 80), w = t.length * 7 + 14, mx = (e.x1 + e.x2) / 2, my = (e.y1 + e.y2) / 2;
        out += '<rect x="' + r1(mx - w / 2) + '" y="' + r1(my - 11) + '" width="' + r1(w) + '" height="22" rx="5" fill="#fff"/><text x="' + r1(mx) + '" y="' + r1(my + 4.5) + '" text-anchor="middle" font-size="13" fill="' + c.text + '" font-family="' + FONT + '">' + esc(t) + '</text>';
      }
      return out + '</g>';
    }
    default: return '';
  }
}

/** The whole board as an SVG (viewBox around what it holds). */
export function boardSvg(board) {
  const byId = byIdOf(board.items);
  const b = boundsOf(board.items, byId) ?? {x: 0, y: 0, w: 400, h: 240};
  const pad = 48;
  const vb = [b.x - pad, b.y - pad - 20, b.w + pad * 2, b.h + pad * 2 + 20].map(r1);
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb.join(' ') + '" role="img" aria-label="Whiteboard">' + sorted(board.items).map((it) => itemSvg(it, byId)).join('') + '</svg>';
}

const PAGE_STYLE = ':root{color-scheme:light}body{margin:0;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#f6f5f1}'
  + 'header{padding:28px clamp(16px,5vw,56px) 8px}h1{font:500 30px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 6px}.meta{font-size:12.5px;color:#6b6b6b}'
  + '.board{margin:16px clamp(8px,3vw,40px) 48px;background:#fff radial-gradient(#d9d6ce 1px,transparent 1px) 0 0/22px 22px;border:1px solid #e2e0da;border-radius:14px;padding:12px;overflow:auto}.board svg{display:block;width:100%;height:auto;max-height:none}'
  + '.empty{padding:60px;text-align:center;color:#8a8f98}';

/** A board as a page of its own: the title, the date, the board drawn. */
export function boardPage(board, {title = 'Untitled whiteboard', date = ''} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_STYLE + '</style></head><body>'
    + '<header><h1>' + esc(title) + '</h1>' + (when ? '<div class="meta">' + esc(when) + ' \u00b7 ' + board.items.length + ' item' + (board.items.length === 1 ? '' : 's') + '</div>' : '') + '</header>'
    + '<div class="board">' + (board.items.length ? boardSvg(board) : '<div class="empty">This whiteboard is empty.</div>') + '</div></body></html>';
}

const KIND_CODE = {sticky: 's', rect: 'r', ellipse: 'e', diamond: 'd', text: 't', frame: 'f', image: 'i'};
/**
 * What the Artifacts page's card draws: the board fitted in a 1000-unit box. {w, h, s: [[k, x,
 * y, w, h, color, text]], p: [[color, x1, y1, x2, y2, ...]] (strokes and lines), a: [[x1, y1,
 * x2, y2]] (arrows)}, a few KB at most.
 */
export function boardPreview(board) {
  const byId = byIdOf(board.items);
  const b = boundsOf(board.items, byId);
  if (!b) return {w: 1000, h: 625, s: [], p: [], a: []};
  const k = 1000 / Math.max(b.w, b.h, 1);
  const X = (x) => Math.round((x - b.x) * k), Y = (y) => Math.round((y - b.y) * k);
  const s = [], p = [], a = [];
  for (const it of sorted(board.items)) {
    if (KIND_CODE[it.kind] && s.length < 120) s.push([KIND_CODE[it.kind], X(it.x), Y(it.y), Math.max(1, Math.round(it.w * k)), Math.max(1, Math.round(it.h * k)), it.color, oneLine(it.text, 28)]);
    else if ((it.kind === 'pen' || it.kind === 'line') && p.length < 40) {
      const step = Math.max(1, Math.ceil(it.points.length / 16));
      const pts = it.points.filter((_q, i) => i % step === 0 || i === it.points.length - 1);
      p.push([it.color, ...pts.flatMap(([x, y]) => [X(it.x + x), Y(it.y + y)])]);
    } else if (it.kind === 'arrow' && a.length < 80) { const e = arrowEnds(it, byId); a.push([X(e.x1), Y(e.y1), X(e.x2), Y(e.y2)]); }
  }
  return {w: Math.max(1, Math.round(b.w * k)), h: Math.max(1, Math.round(b.h * k)), s, p, a};
}

// ----------------------------------------------------------------------- the kind

export const DESCRIPTION = 'Whiteboards, as Claude\'s Whiteboard: an infinite canvas the person draws on with you, for brainstorms, flows, maps, retros, plans. '
  + 'create {title, items} makes a new board; the person sees it as a card, opens it beside the chat and edits it live. '
  + 'An item is {kind: sticky|rect|ellipse|diamond|text|frame|image|line, text, color, x, y, w, h, id?, in?}. Leave out x and y and the board places the items for you in rows below what it holds; '
  + 'in (a frame id) puts an item inside that frame, which grows to fit. Give your own short id (a1, idea2) to an item to connect it or put items in it within the same call. Colors: ' + COLOR_NAMES.join(', ') + '. '
  + 'Sticky notes default to yellow 200x200, shapes 220x120, frames hold and title a group (text is the title). image needs src (an https URL). '
  + 'read {id} gives the items (ids, kind, x, y, w, h, text, color, the frame each is in, arrows with from and to) and the open comment threads. Read before you edit: the person may have changed it. '
  + 'edit {id, ops, label} changes it; ops in order: {op: add, items}, {op: update, item, text?, color?, x?, y?, w?, h?, kind?} (moving a frame moves what is in it), {op: delete, item}, '
  + '{op: connect, from, to, label?} (an arrow between two items, or from/to a point "x,y"; it follows the items when they move), {op: layout, ids, as: grid|row|column|tree, gap?} (arranges the items from where they start; tree follows the arrows between them, top down). '
  + 'reply {id, comment, text, resolve} answers a comment thread (the person @mentions you in comments on an item or a point); resolve true when the thread is done. Every edit is a version the person can go back to.';

const ITEM_SCHEMA = {type: 'object', additionalProperties: false, properties: {
  kind: {type: 'string', enum: KINDS.filter((k) => k !== 'arrow' && k !== 'pen'), required: true},
  id: {type: 'string', description: 'Optional: your own short id (letters, digits) to connect it or put items in it within this call.'},
  text: {type: 'string', description: 'The text (a frame: its title; an image: its description).'},
  color: {type: 'string', enum: COLOR_NAMES},
  x: {type: 'number'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'},
  in: {type: 'string', description: 'A frame id: the item goes inside that frame.'},
  src: {type: 'string', description: 'image: an https URL.'},
  size: {type: 'number', description: 'text: the font size (default 20).'},
}};

/** What the chat card reads (client.js ToolCard), like the `artifact` tool's. */
function boardResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this whiteboard as a card in the chat and can open it beside the chat. Do not describe every item in your reply; say in a sentence what you drew or changed.', ...extra};
}

/** A comment's anchor: an item id, or "pt:x,y" for a point of the board. */
export function anchorOf({item, x, y} = {}) {
  if (typeof item === 'string' && ID.test(item)) return item;
  if (finite(x) && finite(y)) return 'pt:' + Math.round(Number(x)) + ',' + Math.round(Number(y));
  return '';
}
const pointOf = (anchor) => { const m = /^pt:(-?\d+),(-?\d+)$/.exec(anchor ?? ''); return m ? {x: Number(m[1]), y: Number(m[2])} : null; };

export function createKind({service, where, ask, comments} = {}) {
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this harness.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
    return {view: out.artifact, board: parseBoard(out.bytes.toString('utf8'))};
  }
  const stampOf = async (view) => view.revision + '.' + (comments ? await comments.stamp(view.id) : '0');
  const listComments = async (id) => (comments ? comments.list(id) : []);

  async function create({title, items, projectId = '', sessionId, author, label}) {
    const board = parseBoard({items: []});
    const out = Array.isArray(items) && items.length ? addItems(board, items) : {ids: {}, added: []};
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled whiteboard', type: TYPE, content: boardText(board), projectId, sessionId, author, label});
    if (sessionId && comments) await comments.setSession(view.id, sessionId);
    return {view, board, ids: out.ids};
  }
  const where2 = (item, anchor, board) => {
    const p = pointOf(anchor);
    if (p) return ' at the point ' + p.x + ',' + p.y;
    const it = board?.items.find((x) => x.id === (item || anchor));
    return it ? ' on the ' + it.kind + ' ' + it.id + (it.text ? ' ("' + oneLine(it.text, 120) + '")' : '') : '';
  };

  function tool() {
    return {
      name: TOOL,
      description: DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the whiteboard id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        items: {type: 'array', description: 'create: the items, placed for you when they come without x and y.', items: ITEM_SCHEMA},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['add', 'update', 'delete', 'connect', 'layout']},
          items: {type: 'array', description: 'add: the new items.', items: ITEM_SCHEMA},
          item: {type: 'string', description: 'update, delete: the item id.'},
          ids: {type: 'array', description: 'layout: the ids of the items to arrange (delete: several ids).', items: {type: 'string'}},
          as: {type: 'string', enum: ['grid', 'row', 'column', 'tree'], description: 'layout: how to arrange them.'},
          gap: {type: 'number', description: 'layout: the space between items (default 40).'},
          from: {type: 'string', description: 'connect (update of an arrow): an item id, or a point "x,y".'},
          to: {type: 'string', description: 'connect (update of an arrow): an item id, or a point "x,y".'},
          label: {type: 'string', description: 'connect: the arrow\'s label.'},
          text: {type: 'string'}, color: {type: 'string', enum: COLOR_NAMES},
          kind: {type: 'string', enum: KINDS.filter((k) => k !== 'arrow' && k !== 'pen')},
          x: {type: 'number'}, y: {type: 'number'}, w: {type: 'number'}, h: {type: 'number'},
          src: {type: 'string'}, size: {type: 'number'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Whiteboards need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const {view, board, ids} = await create({title: args.title, items: args.items ?? [], projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          return boardResult(view, {items: board.items.length, ...(Object.keys(ids).length ? {ids} : {})});
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, board} = await load(id);
          const byId = byIdOf(board.items);
          const open = (await listComments(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, ...(pointOf(c.blockId) ? {at: pointOf(c.blockId)} : {item: c.blockId}), messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))}));
          const b = boundsOf(board.items, byId);
          return {id, title: view.title, version: view.version, bounds: b ? {x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h)} : null, items: sorted(board.items).map((it) => compactItem(it, board.items, byId)), openComments: open};
        }
        if (args.action === 'edit') {
          let result = {touched: [], ids: {}};
          const out = await store().transform(id, (before, view) => {
            if (view.type !== TYPE || !isBoardText(before)) throw bad('This artifact is not a whiteboard.');
            const board = parseBoard(before);
            result = applyAgentOps(board, args.ops);
            return boardText(board);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          return boardResult(view, {changedItems: result.touched, ...(Object.keys(result.ids).length ? {ids: result.ids} : {})});
        }
        if (args.action === 'reply') {
          if (!comments) throw new Error('Comments are not available.');
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {whiteboard: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit or reply.');
      },
    };
  }

  function routes(route, body) {
    const base = '/api/artifacts/' + TYPE;
    route(base, ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, board} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {stamp, artifact: view, board, comments: await listComments(id), sessionId: (comments ? await comments.sessionOf(id) : null) ?? view.sessionId ?? null};
    });
    route(base + '/create', ['POST'], async (request) => {
      const input = await body(request);
      const {view, board} = await create({title: input.title, items: Array.isArray(input.items) ? input.items : [], projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      return {artifact: view, board, stamp: await stampOf(view)};
    });
    route(base + '/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view;
      let board = null;
      if (Array.isArray(input.ops) && input.ops.length) {
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
          board = parseBoard(before);
          applyEditorOps(board, input.ops);
          return boardText(board);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !board) { const got = await load(id); view = view ?? got.view; board = board ?? got.board; }
      return {stamp: await stampOf(view), artifact: view, board};
    });
    route(base + '/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a whiteboard.', 409);
      const text = boardText(parseBoard(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route(base + '/comment', ['POST'], async (request) => {
      if (!comments) throw bad('Comments are not available.', 503);
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, board} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const anchor = anchorOf(input);
        const it = board.items.find((x) => x.id === anchor);
        thread = await comments.add(id, {blockId: anchor, quote: it ? oneLine(it.text, 200) : '', text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        if (!ask) throw bad('The agent cannot be asked here.', 503);
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Whiteboard comment] ' + (name || 'The person') + ' mentioned you in a comment on the whiteboard "' + view.title + '" (whiteboard id ' + id + ')' + where2(null, thread.blockId, board) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the board (whiteboard tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await listComments(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route(base + '/ask', ['POST'], async (request) => {
      if (!ask) throw bad('The agent cannot be asked here.', 503);
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, board} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const chosen = (Array.isArray(input.items) ? input.items : []).slice(0, 50).map((x) => board.items.find((it) => it.id === x)).filter(Boolean);
      const about = chosen.length ? ', about the selected items ' + chosen.map((it) => it.id + (it.text ? ' ("' + oneLine(it.text, 80) + '")' : ' (' + it.kind + ')')).join(', ')
        : (finite(input.x) && finite(input.y) ? ', around the point ' + Math.round(input.x) + ',' + Math.round(input.y) : '');
      const asked = await ask(view, '[Whiteboard request] About the whiteboard "' + view.title + '" (whiteboard id ' + id + ')' + about + ':\n\n' + text
        + '\n\nRead the board (whiteboard tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {board} = await load(id); return boardPreview(board); } catch { return null; }
  }
  function page(text, opts = {}) {
    return boardPage(parseBoard(text), opts);
  }
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page};
}
