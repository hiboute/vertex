/**
 * artifacts/kinds/sheet.js: Sheets, as Claude's Sheets: a spreadsheet of several tabs, a grid of
 * cells with column letters and row numbers, formulas computed here (our own evaluator), cell
 * formats and column widths. The person edits it live (web: sheet.client.js, iPhone, iPad and Mac:
 * SheetEditorView.swift) cell by cell, so their edits and the agent's merge; comments anchor to a
 * cell and an @mention calls the agent; every edit is a version.
 *
 * A version is JSON:
 *   {format: 'vx-sheet', v: 1, tabs: [{id, name, rows, cols, widths: {A: 120},
 *     cells: {A1: {v, b, i, u, c, f, a, bd, n, d, cur, ty, opts}}, charts: [{id, type, range, title, at, w, h}]}]}
 * v is the raw input (a literal, or a formula starting with =); b bold, i italic, u underline,
 * c text colour, f fill (#rrggbb), a align (left|center|right), bd the borders drawn (a subset of
 * "trbl": top, right, bottom, left), n number format (number|percent|currency|date|text), d decimals,
 * cur the currency symbol. ty is the cell's type: checkbox (v TRUE or FALSE; formulas read a
 * boolean), date (v YYYY-MM-DD; formulas read a serial number), person (v a name, drawn as a chip)
 * or dropdown (opts: the choices). A chart draws a range of the tab (bar, line or pie) as SVG,
 * placed at a cell (at) with a size in px. rows and cols are the grid's extent.
 *
 * Interface (kinds/index.js): createKind(deps) -> {type, toolName, tool(), routes(route, body), preview(id), page(text, {title, date})}.
 */
import { randomBytes } from 'node:crypto';
import { readXlsx } from '../xlsx.js';

export const TYPE = 'sheet';
export const TOOL = 'sheet';
export const FORMAT = 'vx-sheet';
export const AGENT_NAME = 'Vertex';
export const MAX_TABS = 50;
export const MAX_ROWS = 10000;
export const MAX_COLS = 200;
export const MAX_CELLS = 100000;
const MAX_INPUT = 5000;
const DEFAULT_ROWS = 100;
const DEFAULT_COLS = 26;
export const ERRORS = ['#REF!', '#DIV/0!', '#NAME?', '#VALUE!', '#CYCLE!', '#N/A', '#NUM!', '#ERROR!'];
export const NUMBER_FORMATS = ['general', 'number', 'percent', 'currency', 'date', 'text'];
export const CELL_TYPES = ['checkbox', 'date', 'person', 'dropdown'];
export const BORDER_MODES = ['all', 'outer', 'bottom', 'none'];
export const CHART_TYPES = ['bar', 'line', 'pie'];
export const MAX_CHARTS = 20;
const MAX_OPTIONS = 50;
const MENTION = /(^|[\s(])@(?:claude|vertex|agent|assistant|ai)\b/i;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const newTabId = () => 't' + randomBytes(4).toString('hex');

// -------------------------------------------------------------------- addresses

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function colName(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) { const m = (n - 1) % 26; out = String.fromCharCode(65 + m) + out; n = Math.floor((n - 1) / 26); }
  return out;
}
/** A -> 0, AA -> 26; -1 when it is not a column. */
export function colIndex(name) {
  const s = String(name ?? '').toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) return -1;
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
/** "B12" -> {c: 1, r: 11}; null when it is not a cell address inside the limits. */
export function parseAddr(text) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const c = colIndex(m[1]);
  const r = Number(m[2]) - 1;
  if (c < 0 || c >= MAX_COLS || r < 0 || r >= MAX_ROWS) return null;
  return {c, r};
}
export const addr = (c, r) => colName(c) + (r + 1);
/** "A1:C3" (or one cell) -> {c1, r1, c2, r2}, ordered; null when it is not a range. */
export function parseRange(text) {
  const parts = String(text ?? '').trim().split(':');
  if (parts.length > 2) return null;
  const a = parseAddr(parts[0]);
  const b = parts.length === 2 ? parseAddr(parts[1]) : a;
  if (!a || !b) return null;
  return {c1: Math.min(a.c, b.c), r1: Math.min(a.r, b.r), c2: Math.max(a.c, b.c), r2: Math.max(a.r, b.r)};
}

// ------------------------------------------------------------------------ format

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const cleanColor = (v) => {
  if (typeof v !== 'string' || !HEX.test(v.trim())) return null;
  const s = v.trim().toLowerCase();
  return s.length === 4 ? '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3] : s;
};
/** A raw input as kept: a string (numbers and booleans the agent sends become their text). */
export function rawOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value).replace(/\r\n?/g, '\n').slice(0, MAX_INPUT);
}
const STYLE_KEYS = ['b', 'i', 'u', 'c', 'f', 'a', 'bd', 'n', 'd', 'cur', 'ty', 'opts'];
/** Borders as kept: the sides of "trbl" that are drawn, in that order; '' when none. */
export const cleanBorders = (v) => typeof v === 'string' ? ['t', 'r', 'b', 'l'].filter((k) => v.includes(k)).join('') : '';
/** Dropdown choices: up to 50 distinct one-line texts. */
export function cleanOptions(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out = [];
  for (const x of list) { const t = oneLine(rawOf(x), 100); if (t && !out.includes(t) && out.length < MAX_OPTIONS) out.push(t); }
  return out;
}
/** A cell's style and type props, cleaned (only what is set). */
export function cleanStyle(input) {
  const s = input && typeof input === 'object' ? input : {};
  const out = {};
  if (s.b === true) out.b = true;
  if (s.i === true) out.i = true;
  if (s.u === true) out.u = true;
  const c = cleanColor(s.c); if (c) out.c = c;
  const f = cleanColor(s.f); if (f) out.f = f;
  if (['left', 'center', 'right'].includes(s.a)) out.a = s.a;
  if (NUMBER_FORMATS.includes(s.n) && s.n !== 'general') out.n = s.n;
  if (Number.isInteger(s.d) && s.d >= 0 && s.d <= 8) out.d = s.d;
  if (typeof s.cur === 'string' && s.cur.trim() && s.cur.length <= 4) out.cur = s.cur.trim();
  const bd = cleanBorders(s.bd); if (bd) out.bd = bd;
  if (CELL_TYPES.includes(s.ty)) {
    out.ty = s.ty;
    if (s.ty === 'dropdown') { const opts = cleanOptions(s.opts); if (opts.length) out.opts = opts; }
  }
  return out;
}
const chartId = () => 'c' + randomBytes(3).toString('hex');
/** A chart, cleaned; null when its range is not one. */
export function cleanChart(input) {
  const ch = input && typeof input === 'object' ? input : {};
  const range = parseRange(ch.range);
  if (!range) return null;
  const at = parseAddr(ch.at) ?? {c: Math.min(MAX_COLS - 1, range.c2 + 2), r: range.r1};
  return {id: typeof ch.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(ch.id) ? ch.id : chartId(), type: CHART_TYPES.includes(ch.type) ? ch.type : 'bar',
    range: addr(range.c1, range.r1) + ':' + addr(range.c2, range.r2), title: oneLine(ch.title, 120), at: addr(at.c, at.r),
    w: clampInt(ch.w, 200, 1200, 480), h: clampInt(ch.h, 150, 900, 300)};
}
/** One cell, cleaned; null when it holds nothing. */
export function cleanCell(input) {
  const cell = input && typeof input === 'object' ? input : {v: input};
  const v = rawOf(cell.v);
  const out = {...(v ? {v} : {}), ...cleanStyle(cell)};
  return Object.keys(out).length ? out : null;
}
const BAD_NAME = /[\[\]*?\/\\:]/g;
const cleanName = (name) => oneLine(String(name ?? '').replace(BAD_NAME, ' ').replace(/^'+|'+$/g, ''), 60);
/** A tab name not used yet in the sheet (case-insensitive). */
function uniqueName(sheet, wanted, except = null) {
  const base = cleanName(wanted) || 'Sheet' + (sheet.tabs.length + 1);
  const taken = new Set(sheet.tabs.filter((t) => t !== except).map((t) => t.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) { const n = base.slice(0, 54) + ' (' + k + ')'; if (!taken.has(n.toLowerCase())) return n; }
}
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

/** One tab, cleaned: cells at valid addresses, the extent big enough for them. */
export function cleanTab(input, keepId) {
  const t = input && typeof input === 'object' ? input : {};
  const id = typeof keepId === 'string' ? keepId : (typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(t.id) ? t.id : newTabId());
  const cells = {};
  let maxR = 0, maxC = 0, count = 0;
  for (const [key, value] of Object.entries(t.cells && typeof t.cells === 'object' ? t.cells : {})) {
    const at = parseAddr(key);
    if (!at) continue;
    const cell = cleanCell(value);
    if (!cell) continue;
    if (++count > MAX_CELLS) break;
    cells[addr(at.c, at.r)] = cell;
    maxR = Math.max(maxR, at.r + 1); maxC = Math.max(maxC, at.c + 1);
  }
  const widths = {};
  for (const [key, w] of Object.entries(t.widths && typeof t.widths === 'object' ? t.widths : {})) {
    const c = colIndex(key);
    if (c >= 0 && c < MAX_COLS) widths[colName(c)] = clampInt(w, 30, 600, 100);
  }
  const charts = [];
  for (const ch of Array.isArray(t.charts) ? t.charts.slice(0, MAX_CHARTS) : []) {
    const clean = cleanChart(ch);
    if (clean && !charts.some((x) => x.id === clean.id)) charts.push(clean);
  }
  return {id, name: cleanName(t.name) || 'Sheet1', rows: clampInt(t.rows, Math.max(1, maxR), MAX_ROWS, Math.max(DEFAULT_ROWS, maxR)), cols: clampInt(t.cols, Math.max(1, maxC), MAX_COLS, Math.max(DEFAULT_COLS, maxC)), widths, cells, ...(charts.length ? {charts} : {})};
}

/** A sheet from its JSON text (or an empty one with one tab). */
export function parseSheet(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const sheet = {format: FORMAT, v: 1, tabs: []};
  const ids = new Set();
  let total = 0;
  for (const t of (Array.isArray(value?.tabs) ? value.tabs : []).slice(0, MAX_TABS)) {
    const tab = cleanTab(t);
    if (ids.has(tab.id)) tab.id = newTabId();
    ids.add(tab.id);
    tab.name = uniqueName(sheet, tab.name);
    total += Object.keys(tab.cells).length;
    if (total > MAX_CELLS) break;
    sheet.tabs.push(tab);
  }
  if (!sheet.tabs.length) sheet.tabs.push(cleanTab({name: 'Sheet1'}));
  return sheet;
}
export const sheetText = (sheet) => JSON.stringify({format: FORMAT, v: 1, tabs: sheet.tabs});
export const isSheetText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };
/** A tab by id, or by name (case-insensitive); null when there is none. */
export function findTab(sheet, key) {
  const k = String(key ?? '').trim();
  if (!k) return null;
  return sheet.tabs.find((t) => t.id === k) ?? sheet.tabs.find((t) => t.name.toLowerCase() === k.toLowerCase()) ?? null;
}
/** A sheet made from rows of raw inputs per tab (the agent's create). */
export function sheetFromTabs(tabs) {
  const sheet = {format: FORMAT, v: 1, tabs: []};
  for (const t of (Array.isArray(tabs) ? tabs : []).slice(0, MAX_TABS)) {
    const tab = cleanTab({name: uniqueName(sheet, t?.name)});
    sheet.tabs.push(tab);
    if (Array.isArray(t?.rows)) writeRows(tab, 0, 0, t.rows);
  }
  return parseSheet(sheetText(sheet.tabs.length ? sheet : {tabs: [{name: 'Sheet1'}]}));
}

// ---------------------------------------------------------------------- formulas

/** An error value (#REF!, #DIV/0!, ...). */
export class SheetError { constructor(code) { this.code = code; } toString() { return this.code; } }
const E = (code) => new SheetError(code);
const isErr = (v) => v instanceof SheetError;

const FUNCTIONS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'IF', 'AND', 'OR', 'NOT', 'ROUND', 'ABS', 'CONCAT', 'CONCATENATE', 'LEN', 'UPPER', 'LOWER', 'TODAY', 'IFERROR', 'SUMIF', 'COUNTIF', 'VLOOKUP',
  'SUMIFS', 'COUNTIFS', 'AVERAGEIF', 'AVERAGEIFS', 'MINIFS', 'MAXIFS', 'SUMPRODUCT', 'COUNTBLANK', 'MEDIAN',
  'INDEX', 'MATCH', 'IFS', 'LEFT', 'RIGHT', 'MID', 'TRIM', 'INT', 'MOD', 'ROUNDUP', 'ROUNDDOWN']);
export const FUNCTION_NAMES = [...FUNCTIONS].filter((f) => f !== 'CONCATENATE');

/**
 * The tokens of a formula (the text after =), each with its span in the text: num, str, bool,
 * err, ref ({sheet, a, b, cols}), fn, name, op, (, ), and ,.
 */
export function tokenize(src) {
  const out = [];
  let i = 0;
  const part = (m) => ({c: colIndex(m.col), r: m.row === undefined ? undefined : Number(m.row) - 1, ac: m.ac === '$', ar: m.ar === '$'});
  while (i < src.length) {
    const rest = src.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) { i += ws[0].length; continue; }
    let m;
    if ((m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest))) { out.push({t: 'num', v: Number(m[0]), s: i, e: i + m[0].length}); i += m[0].length; continue; }
    if (rest[0] === '"') {
      let j = 1, v = '';
      for (; j < rest.length; j++) { if (rest[j] === '"') { if (rest[j + 1] === '"') { v += '"'; j++; } else break; } else v += rest[j]; }
      if (j >= rest.length) throw E('#ERROR!');
      out.push({t: 'str', v, s: i, e: i + j + 1}); i += j + 1; continue;
    }
    if ((m = /^#(?:REF!|DIV\/0!|NAME\?|VALUE!|CYCLE!|N\/A|NUM!|ERROR!)/i.exec(rest))) { out.push({t: 'err', v: m[0].toUpperCase(), s: i, e: i + m[0].length}); i += m[0].length; continue; }
    // A reference, with its tab: 'Tab name'!A1, Tab!A1:B2, A:A.
    let sheet = null, prefix = '';
    if ((m = /^'((?:[^']|'')+)'!/.exec(rest)) || (m = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(rest))) { sheet = m[1].replace(/''/g, "'"); prefix = m[0]; }
    const after = rest.slice(prefix.length);
    const cell = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.])/;
    const colsRe = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.!])/;
    let a = null, b = null, cols = false, len = 0;
    if ((m = cell.exec(after))) {
      a = part({ac: m[1], col: m[2], ar: m[3], row: m[4]}); len = m[0].length;
      const tail = after.slice(len);
      const m2 = /^:(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(.])/.exec(tail);
      if (m2) { b = part({ac: m2[1], col: m2[2], ar: m2[3], row: m2[4]}); len += m2[0].length; }
    } else if ((m = colsRe.exec(after))) {
      a = part({ac: m[1], col: m[2]}); b = part({ac: m[3], col: m[4]}); cols = true; len = m[0].length;
    }
    if (a) { out.push({t: 'ref', sheet, prefix, a, b, cols, s: i, e: i + prefix.length + len}); i += prefix.length + len; continue; }
    if (prefix) throw E('#REF!');
    if ((m = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(rest))) { out.push({t: 'fn', v: m[1].toUpperCase(), s: i, e: i + m[0].length}); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest))) {
      const up = m[0].toUpperCase();
      out.push(up === 'TRUE' || up === 'FALSE' ? {t: 'bool', v: up === 'TRUE', s: i, e: i + m[0].length} : {t: 'name', v: m[0], s: i, e: i + m[0].length});
      i += m[0].length; continue;
    }
    if ((m = /^(?:<=|>=|<>|[-+*/^&=<>%])/.exec(rest))) { out.push({t: 'op', v: m[0], s: i, e: i + m[0].length}); i += m[0].length; continue; }
    if (rest[0] === '(' || rest[0] === ')') { out.push({t: rest[0], s: i, e: i + 1}); i++; continue; }
    if (rest[0] === ',' || rest[0] === ';') { out.push({t: ',', s: i, e: i + 1}); i++; continue; }
    throw E('#ERROR!');
  }
  return out;
}

/** A formula's syntax tree (the text after =). Throws a SheetError on bad syntax. */
export function parseFormula(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (...ops) => peek()?.t === 'op' && ops.includes(peek().v);
  const level = (next, ops) => () => {
    let left = next();
    while (isOp(...ops)) { const op = toks[p++].v; left = {k: 'bin', op, l: left, r: next()}; }
    return left;
  };
  const primary = () => {
    const tk = toks[p++];
    if (!tk) throw E('#ERROR!');
    if (tk.t === 'num') return {k: 'num', v: tk.v};
    if (tk.t === 'str') return {k: 'str', v: tk.v};
    if (tk.t === 'bool') return {k: 'bool', v: tk.v};
    if (tk.t === 'err') return {k: 'err', v: tk.v};
    if (tk.t === 'ref') return {k: 'ref', sheet: tk.sheet, a: tk.a, b: tk.b, cols: tk.cols};
    if (tk.t === 'name') return {k: 'name', v: tk.v};
    if (tk.t === '(') { const x = expr(); if (peek()?.t !== ')') throw E('#ERROR!'); p++; return x; }
    if (tk.t === 'fn') {
      const args = [];
      if (peek()?.t === ')') { p++; return {k: 'fn', name: tk.v, args}; }
      for (;;) {
        args.push(peek()?.t === ',' || peek()?.t === ')' ? {k: 'blank'} : expr());
        const n = toks[p++];
        if (n?.t === ')') break;
        if (n?.t !== ',') throw E('#ERROR!');
      }
      return {k: 'fn', name: tk.v, args};
    }
    throw E('#ERROR!');
  };
  const postfix = () => { let x = primary(); while (isOp('%')) { p++; x = {k: 'pct', x}; } return x; };
  const unary = () => { if (isOp('-', '+')) { const op = toks[p++].v; const x = unary(); return op === '-' ? {k: 'neg', x} : x; } return postfix(); };
  const power = level(unary, ['^']);
  const mult = level(power, ['*', '/']);
  const add = level(mult, ['+', '-']);
  const concat = level(add, ['&']);
  const expr = level(concat, ['=', '<>', '<', '>', '<=', '>=']);
  const tree = expr();
  if (p < toks.length) throw E('#ERROR!');
  return tree;
}

// Dates are serial days since 1899-12-30, as spreadsheets count them.
const EPOCH = Date.UTC(1899, 11, 30);
export const dateSerial = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 86400000);
export function serialDate(n) {
  const d = new Date(EPOCH + Math.floor(n) * 86400000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
const todaySerial = () => { const d = new Date(); return dateSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

/** A literal input's value and how it reads: 12 -> number, 12% -> 0.12 (percent), $5 -> 5 (currency), 2026-01-31 -> a date. */
export function literal(raw) {
  const s = String(raw ?? '');
  if (!s) return {v: null};
  if (s[0] === "'") return {v: s.slice(1)};
  const t = s.trim();
  if (/^(?:TRUE|FALSE)$/i.test(t)) return {v: t.toUpperCase() === 'TRUE'};
  let m;
  if ((m = /^([-+]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(?:[eE]([-+]?\d+))?$/.exec(t)) && (m[2] || m[3])) return {v: Number((m[1] + (m[2] || '0').replace(/,/g, '') + (m[3] || '') + (m[4] ? 'e' + m[4] : '')))};
  if ((m = /^([-+]?\d+(?:\.\d+)?)\s*%$/.exec(t))) return {v: Number(m[1]) / 100, hint: 'percent'};
  if ((m = /^(-?)([$\u20ac\u00a3\u00a5])\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$/.exec(t))) return {v: Number(m[1] + m[3].replace(/,/g, '') + (m[4] || '')), hint: 'currency', cur: m[2]};
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return {v: dateSerial(y, mo, d), hint: 'date'};
  }
  return {v: s};
}

const NUMERIC = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?\s*$/;
function toNum(v) {
  if (isErr(v)) return v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === undefined || v === '') return 0;
  if (NUMERIC.test(v)) return Number(v);
  const lit = literal(v);
  return typeof lit.v === 'number' ? lit.v : E('#VALUE!');
}
/** A number as general format shows it. */
export function generalNumber(n) {
  if (Object.is(n, -0)) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = String(Number(n.toPrecision(10)));
  return s;
}
function toStr(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return generalNumber(v);
  return String(v);
}
function toBool(v) {
  if (isErr(v)) return v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null || v === undefined || v === '') return false;
  const u = String(v).trim().toUpperCase();
  if (u === 'TRUE') return true;
  if (u === 'FALSE') return false;
  return E('#VALUE!');
}
const rank = (v) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
/** Compares two values as spreadsheets do: numbers < text < booleans, text case-insensitive. */
export function compare(a, b) {
  if (a === null || a === undefined) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null || b === undefined) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (ra === 1) { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  return a < b ? -1 : a > b ? 1 : 0;
}
/** The criteria of SUMIF / COUNTIF as a test: 5, ">5", "<>x", "app*". */
function criteria(c) {
  if (isErr(c)) return () => false;
  if (typeof c === 'number' || typeof c === 'boolean') return (v) => compare(v, c) === 0 && v !== null;
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(String(c ?? ''));
  const op = m[1] || '=';
  const operand = m[2];
  if (operand !== '' && NUMERIC.test(operand)) {
    const n = Number(operand);
    return (v) => {
      if (typeof v !== 'number') return op === '<>';
      return op === '=' ? v === n : op === '<>' ? v !== n : op === '<' ? v < n : op === '>' ? v > n : op === '<=' ? v <= n : v >= n;
    };
  }
  if (operand === '') return op === '<>' ? (v) => v !== null && v !== '' : (v) => v === null || v === '';
  if (op === '=' || op === '<>') {
    const re = new RegExp('^' + operand.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'i');
    return op === '=' ? (v) => typeof v === 'string' && re.test(v) : (v) => !(typeof v === 'string' && re.test(v));
  }
  return (v) => { if (typeof v !== 'string') return false; const r = compare(v, operand); return op === '<' ? r < 0 : op === '>' ? r > 0 : op === '<=' ? r <= 0 : r >= 0; };
}
function round(x, digits) {
  const d = Math.trunc(digits);
  const s = Math.sign(x);
  const out = Number(Math.round(Number(Math.abs(x) + 'e' + d)) + 'e' + (-d));
  return Number.isFinite(out) ? s * out : Math.round(x);
}

/** A range's cells: {range: true, rows: [[value]]}. */
class Range { constructor(rows) { this.rows = rows; } flat() { return this.rows.flat(); } }

const MAX_DEPTH = 1200;
class Deep { constructor(key) { this.key = key; } }

/**
 * The computed value of every cell of a sheet: {tabId: {A1: value}} with values number, string,
 * boolean, null or SheetError; plus hints (how a literal reads, or a TODAY() date).
 */
export function computeSheet(sheet) {
  const byName = new Map(sheet.tabs.map((t) => [t.name.toLowerCase(), t]));
  const cache = new Map();
  const hints = new Map();
  const asts = new Map();
  let visiting = new Set();
  let depth = 0;

  const tabOf = (own, name) => name === null || name === undefined ? own : byName.get(String(name).toLowerCase()) ?? null;
  function cellValue(tab, c, r) {
    const key = tab.id + '!' + c + ',' + r;
    if (cache.has(key)) return cache.get(key);
    const cell = tab.cells[addr(c, r)];
    if (!cell?.v) { if (cell?.ty !== 'checkbox') return null; cache.set(key, false); return false; }
    if (visiting.has(key)) return E('#CYCLE!');
    if (depth > MAX_DEPTH) throw new Deep({tab, c, r});
    visiting.add(key); depth++;
    let value;
    try { value = evalCell(tab, cell, key); } finally { visiting.delete(key); depth--; }
    cache.set(key, value);
    return value;
  }
  function evalCell(tab, cell, key) {
    const raw = cell.v;
    if (cell.ty === 'checkbox' && raw[0] !== '=') { const b = toBool(raw); return isErr(b) ? false : b; }
    if (cell.n === 'text' && raw[0] !== '=') return raw;
    if (raw[0] !== '=' || raw.length < 2) {
      const lit = literal(raw);
      if (lit.hint) hints.set(key, lit);
      return lit.v;
    }
    let tree = asts.get(raw);
    if (!tree) {
      try { tree = parseFormula(raw.slice(1)); } catch (e) { tree = {k: 'err', v: isErr(e) ? e.code : '#ERROR!'}; }
      asts.set(raw, tree);
    }
    if (/\bTODAY\s*\(/i.test(raw)) hints.set(key, {hint: 'date'});
    const v = scalar(evaluate(tree, tab));
    return v === null ? 0 : v;
  }
  function rangeOf(node, tab) {
    const t = tabOf(tab, node.sheet);
    if (!t) return E('#REF!');
    if (node.a.c < 0 || node.a.c >= MAX_COLS || (node.b && (node.b.c < 0 || node.b.c >= MAX_COLS))) return E('#REF!');
    const c1 = Math.min(node.a.c, (node.b ?? node.a).c), c2 = Math.max(node.a.c, (node.b ?? node.a).c);
    let r1, r2;
    if (node.cols) { r1 = 0; r2 = t.rows - 1; } else {
      if (node.a.r >= MAX_ROWS || (node.b && node.b.r >= MAX_ROWS)) return E('#REF!');
      r1 = Math.min(node.a.r, (node.b ?? node.a).r); r2 = Math.max(node.a.r, (node.b ?? node.a).r);
    }
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > MAX_CELLS) return E('#VALUE!');
    const rows = [];
    for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(cellValue(t, c, r)); rows.push(row); }
    return new Range(rows);
  }
  const scalar = (v) => {
    if (v instanceof Range) { if (v.rows.length === 1 && v.rows[0].length === 1) return v.rows[0][0]; return E('#VALUE!'); }
    return v;
  };
  function binOp(op, l, r) {
    if (isErr(l)) return l;
    if (isErr(r)) return r;
    if (op === '&') return toStr(l) + toStr(r);
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
      const c = compare(l, r);
      return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
    }
    const x = toNum(l), y = toNum(r);
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    let out;
    if (op === '+') out = x + y;
    else if (op === '-') out = x - y;
    else if (op === '*') out = x * y;
    else if (op === '/') { if (y === 0) return E('#DIV/0!'); out = x / y; }
    else out = Math.pow(x, y);
    return Number.isFinite(out) ? out : E('#NUM!');
  }
  // An argument of SUMPRODUCT, where operators work cell by cell on ranges: (A1:A5="x")*B1:B5.
  function arrayOf(node, tab) {
    if (node.k === 'bin') {
      const l = arrayOf(node.l, tab), r = arrayOf(node.r, tab);
      if (!(l instanceof Range) && !(r instanceof Range)) return binOp(node.op, l, r);
      const lr = l instanceof Range ? l.rows : null, rr = r instanceof Range ? r.rows : null;
      const h = Math.max(lr?.length ?? 1, rr?.length ?? 1), w = Math.max(lr?.[0]?.length ?? 1, rr?.[0]?.length ?? 1);
      if ((lr && (lr.length !== h || lr[0].length !== w)) || (rr && (rr.length !== h || rr[0].length !== w))) return E('#VALUE!');
      const rows = [];
      for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(binOp(node.op, lr ? lr[i][j] : l, rr ? rr[i][j] : r)); rows.push(row); }
      return new Range(rows);
    }
    if (node.k === 'neg') {
      const x = arrayOf(node.x, tab);
      if (!(x instanceof Range)) { const n = toNum(x); return isErr(n) ? n : -n; }
      return new Range(x.rows.map((row) => row.map((v) => { const n = toNum(v); return isErr(n) ? n : -n; })));
    }
    return evaluate(node, tab);
  }
  // A range argument: a single-cell reference is a one-cell range.
  function rangeArg(node, tab) {
    const v = evaluate(node, tab);
    return node.k === 'ref' && !(v instanceof Range) && !(isErr(v) && v.code === '#REF!') ? new Range([[v]]) : v;
  }
  function evaluate(node, tab) {
    switch (node.k) {
      case 'num': case 'str': case 'bool': return node.v;
      case 'blank': return null;
      case 'err': return E(node.v);
      case 'name': return E('#NAME?');
      case 'ref': {
        if (!node.b && !node.cols) {
          const t = tabOf(tab, node.sheet);
          if (!t || node.a.c >= MAX_COLS || node.a.r >= MAX_ROWS) return E('#REF!');
          return cellValue(t, node.a.c, node.a.r);
        }
        return rangeOf(node, tab);
      }
      case 'neg': { const x = toNum(scalar(evaluate(node.x, tab))); return isErr(x) ? x : -x; }
      case 'pct': { const x = toNum(scalar(evaluate(node.x, tab))); return isErr(x) ? x : x / 100; }
      case 'bin': return binOp(node.op, scalar(evaluate(node.l, tab)), scalar(evaluate(node.r, tab)));
      case 'fn': return call(node.name, node.args, tab);
      default: return E('#ERROR!');
    }
  }
  // Numbers of the arguments as SUM reads them: numbers in ranges, any coercible scalar.
  function numbers(args, tab) {
    const out = [];
    for (const a of args) {
      const v = evaluate(a, tab);
      if (v instanceof Range) { for (const x of v.flat()) { if (isErr(x)) return x; if (typeof x === 'number') out.push(x); } continue; }
      if (isErr(v)) return v;
      if (v === null) continue;
      const n = toNum(v);
      if (isErr(n)) return n;
      out.push(n);
    }
    return out;
  }
  function call(name, args, tab) {
    if (!FUNCTIONS.has(name)) return E('#NAME?');
    const arg = (i) => args[i] ? scalar(evaluate(args[i], tab)) : null;
    const need = (lo, hi) => args.length >= lo && args.length <= hi;
    switch (name) {
      case 'SUM': { const n = numbers(args, tab); return isErr(n) ? n : n.reduce((s, x) => s + x, 0); }
      case 'AVERAGE': { const n = numbers(args, tab); if (isErr(n)) return n; return n.length ? n.reduce((s, x) => s + x, 0) / n.length : E('#DIV/0!'); }
      case 'MIN': { const n = numbers(args, tab); return isErr(n) ? n : n.length ? Math.min(...n) : 0; }
      case 'MAX': { const n = numbers(args, tab); return isErr(n) ? n : n.length ? Math.max(...n) : 0; }
      case 'COUNT': {
        let k = 0;
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) if (typeof x === 'number' || (!(v instanceof Range) && typeof x === 'string' && NUMERIC.test(x))) k++; }
        return k;
      }
      case 'COUNTA': {
        let k = 0;
        for (const a of args) { if (a.k === 'blank') continue; const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) if (x !== null && x !== '') k++; }
        return k;
      }
      case 'IF': {
        if (!need(1, 3)) return E('#VALUE!');
        const c = toBool(arg(0));
        if (isErr(c)) return c;
        return c ? (args[1] ? arg(1) ?? 0 : true) : (args[2] ? arg(2) ?? 0 : false);
      }
      case 'AND': case 'OR': {
        if (!args.length) return E('#VALUE!');
        const vals = [];
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) { if (isErr(x)) return x; if (v instanceof Range && typeof x !== 'boolean' && typeof x !== 'number') continue; const b = toBool(x); if (isErr(b)) return b; vals.push(b); } }
        if (!vals.length) return E('#VALUE!');
        return name === 'AND' ? vals.every(Boolean) : vals.some(Boolean);
      }
      case 'NOT': { if (!need(1, 1)) return E('#VALUE!'); const b = toBool(arg(0)); return isErr(b) ? b : !b; }
      case 'ROUND': {
        if (!need(1, 2)) return E('#VALUE!');
        const x = toNum(arg(0)), d = toNum(arg(1));
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        return round(x, d);
      }
      case 'ABS': { if (!need(1, 1)) return E('#VALUE!'); const x = toNum(arg(0)); return isErr(x) ? x : Math.abs(x); }
      case 'CONCAT': case 'CONCATENATE': {
        let s = '';
        for (const a of args) { const v = evaluate(a, tab); for (const x of v instanceof Range ? v.flat() : [v]) { if (isErr(x)) return x; s += toStr(x); } }
        return s.length > 32767 ? E('#VALUE!') : s;
      }
      case 'LEN': case 'UPPER': case 'LOWER': {
        if (!need(1, 1)) return E('#VALUE!');
        const v = arg(0);
        if (isErr(v)) return v;
        const s = toStr(v);
        return name === 'LEN' ? s.length : name === 'UPPER' ? s.toUpperCase() : s.toLowerCase();
      }
      case 'TODAY': return args.length ? E('#VALUE!') : todaySerial();
      case 'IFERROR': {
        if (!need(2, 2)) return E('#VALUE!');
        const v = arg(0);
        return isErr(v) ? arg(1) ?? 0 : v ?? 0;
      }
      case 'SUMIF': case 'COUNTIF': {
        if (name === 'SUMIF' ? !need(2, 3) : !need(2, 2)) return E('#VALUE!');
        const range = rangeArg(args[0], tab);
        if (!(range instanceof Range)) return isErr(range) ? range : E('#VALUE!');
        const test = criteria(arg(1));
        let sums = range;
        if (name === 'SUMIF' && args[2]) {
          sums = rangeArg(args[2], tab);
          if (!(sums instanceof Range)) return isErr(sums) ? sums : E('#VALUE!');
        }
        let total = 0;
        range.rows.forEach((row, i) => row.forEach((v, j) => {
          if (!test(v)) return;
          if (name === 'COUNTIF') { total++; return; }
          const x = sums.rows[i]?.[j];
          if (typeof x === 'number') total += x;
        }));
        return total;
      }
      case 'SUMIFS': case 'COUNTIFS': case 'AVERAGEIF': case 'AVERAGEIFS': case 'MINIFS': case 'MAXIFS': {
        // AVERAGEIF(range, criteria, [values]); the others take (values,) range, criteria pairs.
        let target = null;
        const pairs = [];
        if (name === 'AVERAGEIF') {
          if (!need(2, 3)) return E('#VALUE!');
          pairs.push([args[0], args[1]]);
          target = args[2] ?? args[0];
        } else {
          const lead = name === 'COUNTIFS' ? 0 : 1;
          if (args.length < lead + 2 || (args.length - lead) % 2) return E('#VALUE!');
          if (lead) target = args[0];
          for (let i = lead; i < args.length; i += 2) pairs.push([args[i], args[i + 1]]);
        }
        const tests = [];
        for (const [ra, ca] of pairs) {
          const range = rangeArg(ra, tab);
          if (!(range instanceof Range)) return isErr(range) ? range : E('#VALUE!');
          tests.push([range, criteria(scalar(evaluate(ca, tab)))]);
        }
        const shape = tests[0][0];
        const h = shape.rows.length, w = shape.rows[0]?.length ?? 0;
        if (tests.some(([r]) => r.rows.length !== h || (r.rows[0]?.length ?? 0) !== w)) return E('#VALUE!');
        let values = null;
        if (target) {
          values = rangeArg(target, tab);
          if (!(values instanceof Range)) return isErr(values) ? values : E('#VALUE!');
          if (name !== 'AVERAGEIF' && (values.rows.length !== h || (values.rows[0]?.length ?? 0) !== w)) return E('#VALUE!');
        }
        let count = 0, total = 0, lo = Infinity, hi = -Infinity;
        for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
          if (!tests.every(([r, t]) => t(r.rows[i][j]))) continue;
          if (!values) { count++; continue; }
          const x = values.rows[i]?.[j];
          if (isErr(x)) return x;
          if (typeof x !== 'number') continue;
          count++; total += x; lo = Math.min(lo, x); hi = Math.max(hi, x);
        }
        if (name === 'COUNTIFS') return count;
        if (name === 'SUMIFS') return total;
        if (name === 'MINIFS') return count ? lo : 0;
        if (name === 'MAXIFS') return count ? hi : 0;
        return count ? total / count : E('#DIV/0!');
      }
      case 'SUMPRODUCT': {
        if (!args.length) return E('#VALUE!');
        const arrays = [];
        for (const a of args) {
          const v = arrayOf(a, tab);
          if (isErr(v)) return v;
          arrays.push(v instanceof Range ? v.rows : [[v]]);
        }
        const h = arrays[0].length, w = arrays[0][0]?.length ?? 0;
        if (arrays.some((r) => r.length !== h || (r[0]?.length ?? 0) !== w)) return E('#VALUE!');
        let total = 0;
        for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
          let p = 1;
          for (const r of arrays) {
            const x = r[i][j];
            if (isErr(x)) return x;
            p *= typeof x === 'number' ? x : typeof x === 'boolean' ? Number(x) : 0;
          }
          total += p;
        }
        return total;
      }
      case 'COUNTBLANK': {
        if (!need(1, 1)) return E('#VALUE!');
        const v = rangeArg(args[0], tab);
        if (!(v instanceof Range)) return isErr(v) ? v : E('#VALUE!');
        return v.flat().filter((x) => x === null || x === '').length;
      }
      case 'MEDIAN': {
        const n = numbers(args, tab);
        if (isErr(n)) return n;
        if (!n.length) return E('#NUM!');
        n.sort((a, b) => a - b);
        const m = n.length >> 1;
        return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
      }
      case 'INDEX': {
        if (!need(2, 3)) return E('#VALUE!');
        const v = evaluate(args[0], tab);
        if (isErr(v)) return v;
        const rows = v instanceof Range ? v.rows : [[v]];
        let r = toNum(arg(1)), c = args[2] ? toNum(arg(2)) : 0;
        if (isErr(r)) return r;
        if (isErr(c)) return c;
        r = Math.trunc(r); c = Math.trunc(c);
        if (rows.length === 1 && !args[2]) { c = r; r = 1; } else if ((rows[0]?.length ?? 0) === 1 && !args[2]) c = 1;
        if (r < 0 || c < 0) return E('#VALUE!');
        if (r > rows.length || c > (rows[0]?.length ?? 0) || (r === 0 && c === 0)) return E('#REF!');
        if (r === 0 || c === 0) return E('#VALUE!');
        return rows[r - 1][c - 1] ?? 0;
      }
      case 'MATCH': {
        if (!need(2, 3)) return E('#VALUE!');
        const key = arg(0);
        if (isErr(key)) return key;
        const v = rangeArg(args[1], tab);
        if (!(v instanceof Range)) return isErr(v) ? v : E('#N/A');
        const list = v.flat();
        const type = args[2] ? toNum(arg(2)) : 1;
        if (isErr(type)) return type;
        if (type === 0) {
          // Exact: same type, text case-insensitive with * ? ~ wildcards (no criteria operators).
          let test = (x) => rank(x) === rank(key) && compare(x, key) === 0;
          if (typeof key === 'string' && /[*?]/.test(key)) {
            const re = new RegExp('^' + key.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'i');
            test = (x) => typeof x === 'string' && re.test(x);
          }
          const i = list.findIndex((x) => x !== null && test(x));
          return i < 0 ? E('#N/A') : i + 1;
        }
        let found = -1;
        for (let i = 0; i < list.length; i++) {
          const x = list[i];
          if (x === null || rank(x) !== rank(key)) continue;
          const r = compare(x, key);
          if (type > 0 ? r <= 0 : r >= 0) found = i; else break;
        }
        return found < 0 ? E('#N/A') : found + 1;
      }
      case 'IFS': {
        if (args.length < 2 || args.length % 2) return E('#VALUE!');
        for (let i = 0; i < args.length; i += 2) {
          const c = toBool(arg(i));
          if (isErr(c)) return c;
          if (c) return arg(i + 1) ?? 0;
        }
        return E('#N/A');
      }
      case 'LEFT': case 'RIGHT': case 'MID': {
        if (name === 'MID' ? !need(3, 3) : !need(1, 2)) return E('#VALUE!');
        const v = arg(0);
        if (isErr(v)) return v;
        const s = toStr(v);
        if (name === 'MID') {
          const at = toNum(arg(1)), len = toNum(arg(2));
          if (isErr(at)) return at;
          if (isErr(len)) return len;
          if (at < 1 || len < 0) return E('#VALUE!');
          return s.substr(Math.trunc(at) - 1, Math.trunc(len));
        }
        const k = args[1] ? toNum(arg(1)) : 1;
        if (isErr(k)) return k;
        if (k < 0) return E('#VALUE!');
        const n = Math.trunc(k);
        return name === 'LEFT' ? s.slice(0, n) : n ? s.slice(-n) : '';
      }
      case 'TRIM': {
        if (!need(1, 1)) return E('#VALUE!');
        const v = arg(0);
        return isErr(v) ? v : toStr(v).trim().replace(/ {2,}/g, ' ');
      }
      case 'INT': { if (!need(1, 1)) return E('#VALUE!'); const x = toNum(arg(0)); return isErr(x) ? x : Math.floor(x); }
      case 'MOD': {
        if (!need(2, 2)) return E('#VALUE!');
        const x = toNum(arg(0)), d = toNum(arg(1));
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        if (d === 0) return E('#DIV/0!');
        return x - d * Math.floor(x / d);
      }
      case 'ROUNDUP': case 'ROUNDDOWN': {
        if (!need(1, 2)) return E('#VALUE!');
        const x = toNum(arg(0)), d = toNum(arg(1));
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        // Scaled by the decimal exponent (2.341e2, not 2.341*100) so binary artifacts do not cross a boundary.
        const k = Math.trunc(d);
        const shift = (n, by) => { const [m, e = '0'] = String(n).split('e'); return Number(m + 'e' + (Number(e) + by)); };
        const a = shift(Math.abs(x), k);
        const r = name === 'ROUNDUP' ? Math.ceil(a) : Math.floor(a);
        const out = Math.sign(x) * shift(r, -k);
        return Number.isFinite(out) ? out : E('#NUM!');
      }
      case 'VLOOKUP': {
        if (!need(3, 4)) return E('#VALUE!');
        const key = arg(0);
        if (isErr(key)) return key;
        const table = evaluate(args[1], tab);
        if (!(table instanceof Range)) return isErr(table) ? table : E('#VALUE!');
        const col = toNum(arg(2));
        if (isErr(col)) return col;
        const k = Math.trunc(col);
        if (k < 1) return E('#VALUE!');
        if (k > (table.rows[0]?.length ?? 0)) return E('#REF!');
        const approx = args[3] ? toBool(arg(3)) : true;
        if (isErr(approx)) return approx;
        let found = -1;
        for (let i = 0; i < table.rows.length; i++) {
          const v = table.rows[i][0];
          if (v === null) continue;
          if (!approx) { if (rank(v) === rank(key) && compare(v, key) === 0) { found = i; break; } continue; }
          if (rank(v) !== rank(key)) continue;
          if (compare(v, key) <= 0) found = i; else break;
        }
        if (found < 0) return E('#N/A');
        return table.rows[found][k - 1] ?? 0;
      }
      default: return E('#NAME?');
    }
  }

  // Every cell; a chain deeper than the stack allows is computed from its far end first.
  const result = {};
  for (const tab of sheet.tabs) {
    const values = {};
    for (const key of Object.keys(tab.cells)) {
      const at = parseAddr(key);
      if (!at || (!tab.cells[key].v && tab.cells[key].ty !== 'checkbox')) continue;
      const pending = [{tab, c: at.c, r: at.r}];
      let rounds = 0;
      while (pending.length) {
        const job = pending.at(-1);
        visiting = new Set(); depth = 0;
        try { cellValue(job.tab, job.c, job.r); pending.pop(); } catch (e) {
          if (!(e instanceof Deep) || ++rounds > 400) { cache.set(job.tab.id + '!' + job.c + ',' + job.r, E(e instanceof Deep ? '#CYCLE!' : '#ERROR!')); pending.pop(); continue; }
          pending.push(e.key);
        }
      }
      values[key] = cache.get(tab.id + '!' + at.c + ',' + at.r) ?? null;
    }
    result[tab.id] = values;
  }
  const hinted = {};
  for (const [key, h] of hints) {
    const [tabId, rc] = key.split('!');
    const [c, r] = rc.split(',').map(Number);
    (hinted[tabId] ??= {})[addr(c, r)] = h;
  }
  return {values: result, hints: hinted};
}

// -------------------------------------------------------------------- display

function grouped(n, decimals) {
  const fixed = round(Math.abs(n), decimals).toFixed(decimals);
  const [int, frac] = fixed.split('.');
  return (n < 0 && Number(fixed) !== 0 ? '-' : '') + int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? '.' + frac : '');
}
/** A value as the cell shows it, with its style and its hint: the text, and its kind (n, s, b, e). */
export function display(value, style = {}, hint = null) {
  if (isErr(value)) return {t: value.code, k: 'e'};
  if (value === null || value === undefined) return {t: '', k: 's'};
  if (typeof value === 'boolean') return {t: value ? 'TRUE' : 'FALSE', k: 'b'};
  if (typeof value === 'string') return {t: value, k: 's'};
  if (style.n === 'text') return {t: generalNumber(value), k: 's'};
  const n = style.n ?? (style.ty === 'date' ? 'date' : null) ?? hint?.hint ?? 'general';
  const d = style.d;
  if (n === 'number') return {t: grouped(value, d ?? 2), k: 'n'};
  if (n === 'percent') return {t: grouped(value * 100, d ?? (style.n ? 2 : Math.max(0, (String(round(value * 100, 6)).split('.')[1] ?? '').length))) + '%', k: 'n'};
  if (n === 'currency') { const cur = style.cur ?? hint?.cur ?? '$'; const s = grouped(Math.abs(value), d ?? 2); return {t: (value < 0 && s !== grouped(0, d ?? 2) ? '-' : '') + cur + s, k: 'n'}; }
  if (n === 'date') return Number.isFinite(value) && Math.abs(value) < 3e6 ? {t: serialDate(value), k: 'n'} : {t: generalNumber(value), k: 'n'};
  return {t: d !== undefined ? grouped(value, d).replace(/,/g, '') : generalNumber(value), k: 'n'};
}
/** What clients draw: {tabId: {A1: {t, k}}} for every cell with a value. */
export function computedView(sheet) {
  const {values, hints} = computeSheet(sheet);
  const out = {};
  for (const tab of sheet.tabs) {
    const row = {};
    for (const [key, v] of Object.entries(values[tab.id] ?? {})) row[key] = display(v, tab.cells[key] ?? {}, hints[tab.id]?.[key]);
    out[tab.id] = row;
  }
  return out;
}

// ----------------------------------------------------------- structure changes

const quoteName = (name) => /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^(?:TRUE|FALSE)$/i.test(name) ? name + '!' : "'" + name.replace(/'/g, "''") + "'!";
const partText = (p, cols) => (p.ac ? '$' : '') + colName(p.c) + (cols ? '' : (p.ar ? '$' : '') + (p.r + 1));

/** Every formula of the sheet with its references rewritten by fn(ref, ownTab) -> text | null (unchanged). */
function rewriteFormulas(sheet, fn) {
  for (const tab of sheet.tabs) {
    for (const [key, cell] of Object.entries(tab.cells)) {
      if (!cell.v || cell.v[0] !== '=') continue;
      let toks;
      try { toks = tokenize(cell.v.slice(1)); } catch { continue; }
      let out = '', at = 0, changed = false;
      for (const tk of toks) {
        if (tk.t !== 'ref') continue;
        const text = fn(tk, tab);
        if (text === null || text === undefined) continue;
        out += cell.v.slice(1).slice(at, tk.s) + text; at = tk.e; changed = true;
      }
      if (changed) tab.cells[key] = {...cell, v: ('=' + out + cell.v.slice(1).slice(at)).slice(0, MAX_INPUT)};
    }
  }
}
const pointsAt = (tk, own, target) => (tk.sheet === null ? own : null) === target || (tk.sheet !== null && tk.sheet.toLowerCase() === target.name.toLowerCase());

/**
 * Rows or columns inserted (count > 0) or deleted (count < 0) at index `at` (0-based) of a tab:
 * the cells move, and every reference to them in the sheet follows (a deleted cell becomes #REF!).
 */
export function shiftTab(sheet, tab, axis, at, count) {
  if (!count) return;
  const key = axis === 'row' ? 'r' : 'c';
  const n = Math.abs(count);
  const limit = axis === 'row' ? MAX_ROWS : MAX_COLS;
  const move = (i) => count > 0 ? (i >= at ? i + n : i) : (i >= at + n ? i - n : i >= at ? null : i);
  rewriteFormulas(sheet, (tk, own) => {
    if (!pointsAt(tk, own, tab)) return null;
    if (tk.cols && axis === 'row') return null;
    const a = {...tk.a}, b = tk.b ? {...tk.b} : null;
    if (!b) {
      const v = move(a[key]);
      if (v === null || v >= limit) return '#REF!';
      if (v === a[key]) return null;
      a[key] = v;
      return tk.prefix + partText(a, false);
    }
    const lo = Math.min(a[key], b[key]), hi = Math.max(a[key], b[key]);
    let nlo = move(lo), nhi = move(hi);
    if (count < 0) {
      if (nlo === null) nlo = at;
      if (nhi === null) nhi = at - 1;
      if (nlo > nhi) return '#REF!';
    } else if (nhi >= limit) nhi = limit - 1;
    if (nlo === lo && nhi === hi) return null;
    if (a[key] <= b[key]) { a[key] = nlo; b[key] = nhi; } else { b[key] = nlo; a[key] = nhi; }
    return tk.prefix + partText(a, tk.cols) + ':' + partText(b, tk.cols);
  });
  const cells = {};
  for (const [k, cell] of Object.entries(tab.cells)) {
    const p = parseAddr(k);
    const v = move(p[key]);
    if (v === null || v >= limit) continue;
    p[key] = v;
    cells[addr(p.c, p.r)] = cell;
  }
  tab.cells = cells;
  // Charts follow their data: the range grows, shrinks or moves like a formula's range, and a
  // chart whose whole range was deleted goes with it; the anchor cell moves with its cell.
  if (Array.isArray(tab.charts)) {
    tab.charts = tab.charts.flatMap((ch) => {
      const [s1, s2 = s1] = String(ch.range ?? '').split(':');
      const p1 = parseAddr(s1), p2 = parseAddr(s2);
      if (!p1 || !p2) return [ch];
      const lo = Math.min(p1[key], p2[key]), hi = Math.max(p1[key], p2[key]);
      let nlo = move(lo), nhi = move(hi);
      if (count < 0) {
        if (nlo === null) nlo = at;
        if (nhi === null) nhi = at - 1;
        if (nlo > nhi) return [];
      } else if (nhi >= limit) nhi = limit - 1;
      const a = {...p1, [key]: nlo}, b = {...p2, [key]: nhi};
      const next = {...ch, range: addr(Math.min(a.c, b.c), Math.min(a.r, b.r)) + ':' + addr(Math.max(a.c, b.c), Math.max(a.r, b.r))};
      const pa = parseAddr(String(ch.at ?? ''));
      if (pa) { const v = move(pa[key]); pa[key] = v === null ? at : Math.min(v, limit - 1); next.at = addr(pa.c, pa.r); }
      return [next];
    });
  }
  if (axis === 'col') {
    const widths = {};
    for (const [k, w] of Object.entries(tab.widths)) { const v = move(colIndex(k)); if (v !== null && v < MAX_COLS) widths[colName(v)] = w; }
    tab.widths = widths;
    tab.cols = Math.max(1, Math.min(MAX_COLS, tab.cols + count));
  } else tab.rows = Math.max(1, Math.min(MAX_ROWS, tab.rows + count));
}

/** A tab renamed: references to it by name follow. */
export function renameTab(sheet, tab, name) {
  const next = uniqueName(sheet, name, tab);
  if (next === tab.name) return;
  const old = {name: tab.name};
  rewriteFormulas(sheet, (tk) => tk.sheet !== null && tk.sheet.toLowerCase() === old.name.toLowerCase() ? quoteName(next) + partText(tk.a, tk.cols) + (tk.b ? ':' + partText(tk.b, tk.cols) : '') : null);
  tab.name = next;
}

const countCells = (sheet) => sheet.tabs.reduce((n, t) => n + Object.keys(t.cells).length, 0);
function guard(sheet) {
  if (!sheet.tabs.length) sheet.tabs.push(cleanTab({name: 'Sheet1'}));
  if (sheet.tabs.length > MAX_TABS) throw bad('A sheet holds at most ' + MAX_TABS + ' tabs.');
  if (countCells(sheet) > MAX_CELLS) throw bad('A sheet holds at most ' + MAX_CELLS + ' cells.');
  return sheet;
}
/** Sets one cell's raw input, keeping its style; grows the tab's extent. */
function setCell(tab, c, r, value) {
  const key = addr(c, r);
  const v = rawOf(value);
  const cell = {...(tab.cells[key] ?? {})};
  if (v) cell.v = v; else delete cell.v;
  if (Object.keys(cell).length) tab.cells[key] = cell; else delete tab.cells[key];
  if (v) { tab.rows = Math.max(tab.rows, r + 1); tab.cols = Math.max(tab.cols, c + 1); }
}
function writeRows(tab, c0, r0, rows) {
  if (!Array.isArray(rows)) throw bad('rows is a list of rows, each a list of values.');
  if (rows.length > MAX_ROWS) throw bad('Too many rows.');
  rows.forEach((row, i) => {
    if (!Array.isArray(row)) throw bad('Each row is a list of values.');
    row.slice(0, MAX_COLS).forEach((value, j) => {
      if (r0 + i >= MAX_ROWS || c0 + j >= MAX_COLS) throw bad('That goes past the last row or column (' + addr(MAX_COLS - 1, MAX_ROWS - 1) + ').');
      setCell(tab, c0 + j, r0 + i, value);
    });
  });
}
/** A style change (null or false removes a prop) applied to every cell of a range. */
function styleRange(tab, range, change) {
  if ((range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > MAX_CELLS) throw bad('That range is too big.');
  for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) {
    const key = addr(c, r);
    const cur = {...(tab.cells[key] ?? {})};
    for (const k of STYLE_KEYS) if (k in change) { if (change[k] === null || change[k] === false || change[k] === undefined) delete cur[k]; else cur[k] = change[k]; }
    const v = cur.v;
    const out = {...(v ? {v} : {}), ...cleanStyle(cur)};
    if (Object.keys(out).length) tab.cells[key] = out; else delete tab.cells[key];
  }
  tab.rows = Math.max(tab.rows, range.r2 + 1); tab.cols = Math.max(tab.cols, range.c2 + 1);
}
function clearRange(tab, range, what = 'all') {
  for (const key of Object.keys(tab.cells)) {
    const p = parseAddr(key);
    if (p.c < range.c1 || p.c > range.c2 || p.r < range.r1 || p.r > range.r2) continue;
    if (what === 'values') { const {v: _v, ...rest} = tab.cells[key]; if (Object.keys(rest).length) tab.cells[key] = rest; else delete tab.cells[key]; } else delete tab.cells[key];
  }
}
const rowIndex = (v, what) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 1 || n > MAX_ROWS) throw bad(what + ' is a row number from 1 to ' + MAX_ROWS + '.'); return n - 1; };
const colAt = (v, what) => {
  if (typeof v === 'string' && /^[A-Za-z]{1,3}$/.test(v.trim())) { const c = colIndex(v.trim()); if (c >= 0 && c < MAX_COLS) return c; }
  const n = Math.round(Number(v));
  if (Number.isFinite(n) && n >= 1 && n <= MAX_COLS) return n - 1;
  throw bad(what + ' is a column letter (A, B, ...) or number from 1.');
};
const countOf = (v) => clampInt(v ?? 1, 1, 1000, 1);
function insertTab(sheet, name, after, id) {
  if (sheet.tabs.length >= MAX_TABS) throw bad('A sheet holds at most ' + MAX_TABS + ' tabs.');
  const tab = cleanTab({name: 'x'}, id && /^[A-Za-z0-9_-]{1,24}$/.test(id) && !sheet.tabs.some((t) => t.id === id) ? id : undefined);
  tab.name = uniqueName(sheet, name);
  const at = after ? sheet.tabs.indexOf(findTab(sheet, after)) : sheet.tabs.length - 1;
  sheet.tabs.splice(at < 0 ? sheet.tabs.length : at + 1, 0, tab);
  return tab;
}
function dropTab(sheet, tab) {
  if (sheet.tabs.length === 1) throw bad('A sheet keeps at least one tab.');
  sheet.tabs.splice(sheet.tabs.indexOf(tab), 1);
}

/** Borders on a range: all (every side of every cell), outer (the range's edge), bottom (its last row), none. */
function setBorders(tab, range, mode) {
  if ((range.r2 - range.r1 + 1) * (range.c2 - range.c1 + 1) > MAX_CELLS) throw bad('That range is too big.');
  for (let r = range.r1; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) {
    const key = addr(c, r);
    const cur = {...(tab.cells[key] ?? {})};
    let sides = mode === 'none' ? '' : mode === 'all' ? 'trbl' : cur.bd ?? '';
    if (mode === 'outer') sides += (r === range.r1 ? 't' : '') + (c === range.c2 ? 'r' : '') + (r === range.r2 ? 'b' : '') + (c === range.c1 ? 'l' : '');
    if (mode === 'bottom' && r === range.r2) sides += 'b';
    const bd = cleanBorders(sides);
    if (bd) cur.bd = bd; else delete cur.bd;
    if (Object.keys(cur).length) tab.cells[key] = cur; else delete tab.cells[key];
  }
  tab.rows = Math.max(tab.rows, range.r2 + 1); tab.cols = Math.max(tab.cols, range.c2 + 1);
}
/** A chart added to a tab: {range, type, title, at, w, h, id?}. */
function addChart(tab, input) {
  if ((tab.charts ?? []).length >= MAX_CHARTS) throw bad('A tab holds at most ' + MAX_CHARTS + ' charts.');
  const chart = cleanChart(input);
  if (!chart) throw bad('A chart needs a range, as A1:B6.');
  if ((tab.charts ?? []).some((c) => c.id === chart.id)) chart.id = chartId();
  tab.charts = [...(tab.charts ?? []), chart];
  return chart;
}
function updateChart(tab, id, change) {
  const i = (tab.charts ?? []).findIndex((c) => c.id === id);
  if (i < 0) return null;
  const next = cleanChart({...tab.charts[i], ...Object.fromEntries(['range', 'type', 'title', 'at', 'w', 'h'].filter((k) => change[k] !== undefined).map((k) => [k, change[k]])), id});
  if (next) tab.charts[i] = next;
  return next;
}

// ------------------------------------------------------------------------- ops

/**
 * The editor's changes, cell by cell (so the person and the agent can edit different cells at
 * once). Tabs by id (or name). A change to a tab someone deleted is dropped.
 *   {op: set, tab, cell, v} or {op: set, tab, cells: {A1: v}}   raw inputs ('' clears the value, keeps the style)
 *   {op: style, tab, range, s: {b, i, u, c, f, a, n, d, cur, ty, opts}}  null removes a prop
 *   {op: borders, tab, range, mode: all|outer|bottom|none}
 *   {op: add_chart, tab, id?, range, type, title, at}, {op: update_chart, tab, chart, range?, type?, title?, at?, w?, h?}, {op: delete_chart, tab, chart}
 *   {op: clear, tab, range, what: values|all}
 *   {op: width, tab, col, w}, {op: extent, tab, rows, cols} (the grid grows)
 *   {op: insert_rows|delete_rows, tab, at (row number), count}, {op: insert_cols|delete_cols, tab, at (letter), count}
 *   {op: add_tab, id?, name, after?}, {op: rename_tab, tab, name}, {op: delete_tab, tab}, {op: move_tab, tab, to (index)}
 */
const EDITOR_OPS = new Set(['set', 'style', 'borders', 'add_chart', 'update_chart', 'delete_chart', 'clear', 'width', 'extent', 'insert_rows', 'delete_rows', 'insert_cols', 'delete_cols', 'add_tab', 'rename_tab', 'delete_tab', 'move_tab']);
export function applyEditorOps(sheet, ops) {
  if (!Array.isArray(ops) || ops.length > 2000) throw bad('Send 1 to 2000 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    if (!EDITOR_OPS.has(op.op)) throw bad('Unknown op "' + op.op + '".');
    if (op.op === 'add_tab') { insertTab(sheet, op.name, op.after, op.id); continue; }
    const tab = findTab(sheet, op.tab);
    if (!tab) continue;
    if (op.op === 'set') {
      const cells = op.cells && typeof op.cells === 'object' ? op.cells : {[op.cell]: op.v};
      for (const [k, v] of Object.entries(cells)) { const p = parseAddr(k); if (p) setCell(tab, p.c, p.r, v); }
    } else if (op.op === 'style') {
      const range = parseRange(op.range ?? op.cell);
      if (!range) continue;
      const s = op.s && typeof op.s === 'object' ? {...op.s} : {};
      // The native editors name the cell type `type` and send border modes in the style.
      if ('type' in s && !('ty' in s)) s.ty = s.type;
      if (typeof s.bd === 'string' && BORDER_MODES.includes(s.bd)) { setBorders(tab, range, s.bd); delete s.bd; }
      const change = {};
      for (const k of STYLE_KEYS) {
        if (!(k in s)) continue;
        if (s[k] === null || s[k] === false) change[k] = null;
        else if (k === 'opts') { const o = cleanOptions(s[k]); change[k] = o.length ? o : null; }
        else change[k] = cleanStyle({[k]: s[k]})[k] ?? null;
      }
      styleRange(tab, range, change);
    } else if (op.op === 'borders') {
      const range = parseRange(op.range ?? op.cell);
      if (range && BORDER_MODES.includes(op.mode)) setBorders(tab, range, op.mode);
    } else if (op.op === 'add_chart') {
      addChart(tab, op);
    } else if (op.op === 'update_chart') {
      updateChart(tab, op.chart, op);
    } else if (op.op === 'delete_chart') {
      tab.charts = (tab.charts ?? []).filter((c) => c.id !== op.chart);
      if (!tab.charts.length) delete tab.charts;
    } else if (op.op === 'clear') {
      const range = parseRange(op.range ?? op.cell);
      if (range) clearRange(tab, range, op.what === 'values' ? 'values' : 'all');
    } else if (op.op === 'width') {
      const c = colIndex(op.col);
      if (c >= 0 && c < MAX_COLS) { if (op.w === null) delete tab.widths[colName(c)]; else tab.widths[colName(c)] = clampInt(op.w, 30, 600, 100); }
    } else if (op.op === 'insert_rows' || op.op === 'delete_rows') {
      const at = rowIndex(op.at, 'at');
      shiftTab(sheet, tab, 'row', at, (op.op === 'insert_rows' ? 1 : -1) * countOf(op.count));
    } else if (op.op === 'insert_cols' || op.op === 'delete_cols') {
      const at = colAt(op.at, 'at');
      shiftTab(sheet, tab, 'col', at, (op.op === 'insert_cols' ? 1 : -1) * countOf(op.count));
    } else if (op.op === 'extent') {
      tab.rows = clampInt(op.rows, tab.rows, MAX_ROWS, tab.rows);
      tab.cols = clampInt(op.cols, tab.cols, MAX_COLS, tab.cols);
    } else if (op.op === 'rename_tab') {
      if (cleanName(op.name)) renameTab(sheet, tab, op.name);
    } else if (op.op === 'delete_tab') {
      if (sheet.tabs.length > 1) dropTab(sheet, tab);
    } else if (op.op === 'move_tab') {
      const to = clampInt(op.to, 0, sheet.tabs.length - 1, 0);
      sheet.tabs.splice(sheet.tabs.indexOf(tab), 1); sheet.tabs.splice(to, 0, tab);
    } else throw bad('Unknown op "' + op.op + '".');
  }
  return guard(sheet);
}

/**
 * The agent's edits (the `sheet` tool). Tabs by name. Returns what it touched, as 'Tab'!A1 ranges.
 *   set_cells {tab, cells: {A1: value}}, set_range {tab, start, rows}, clear {tab, range}
 *   insert_rows / delete_rows {tab, at, count}, insert_cols / delete_cols {tab, at, count}
 *   add_tab {name, rows?}, rename_tab {tab, name}, delete_tab {tab}
 *   format {tab, range, bold, italic, underline, color, fill, align, borders, number, decimals, currency, width}
 *   set_type {tab, range, type: checkbox|date|person|dropdown|none, options}
 *   add_chart {tab, range, chart_type, title, anchor}, delete_chart {tab, chart}
 */
export function applyAgentOps(sheet, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw bad('Send 1 to 200 edits.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      const kind = op?.op;
      if (kind === 'add_tab') {
        const tab = insertTab(sheet, op.name || op.tab, null);
        if (op.rows) writeRows(tab, 0, 0, op.rows);
        touched.push(quoteName(tab.name).slice(0, -1));
        return;
      }
      const tab = findTab(sheet, op?.tab ?? (sheet.tabs.length === 1 ? sheet.tabs[0].id : ''));
      if (!tab) throw bad('no tab "' + (op?.tab ?? '') + '". The tabs: ' + sheet.tabs.map((t) => t.name).join(', ') + '.');
      const where = (text) => quoteName(tab.name) + text;
      if (kind === 'set_cells') {
        if (!op.cells || typeof op.cells !== 'object' || Array.isArray(op.cells)) throw bad('cells is an object of address: value, as {"A1": "Total", "B1": "=SUM(B2:B9)"}.');
        for (const [key, value] of Object.entries(op.cells)) {
          const p = parseAddr(key);
          if (!p) throw bad('"' + key + '" is not a cell address (A1 to ' + addr(MAX_COLS - 1, MAX_ROWS - 1) + ').');
          setCell(tab, p.c, p.r, value);
          touched.push(where(addr(p.c, p.r)));
        }
      } else if (kind === 'set_range') {
        const p = parseAddr(op.start ?? 'A1');
        if (!p) throw bad('start is a cell address, as A1.');
        writeRows(tab, p.c, p.r, op.rows);
        const h = op.rows.length, w = Math.max(1, ...op.rows.map((r) => r.length));
        touched.push(where(addr(p.c, p.r) + ':' + addr(Math.min(MAX_COLS - 1, p.c + w - 1), Math.min(MAX_ROWS - 1, p.r + Math.max(1, h) - 1))));
      } else if (kind === 'clear') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1 or A1:C9.');
        clearRange(tab, range, 'values');
        touched.push(where(op.range));
      } else if (kind === 'insert_rows' || kind === 'delete_rows') {
        shiftTab(sheet, tab, 'row', rowIndex(op.at, 'at'), (kind === 'insert_rows' ? 1 : -1) * countOf(op.count));
        touched.push(where(String(op.at)));
      } else if (kind === 'insert_cols' || kind === 'delete_cols') {
        const at = colAt(op.at, 'at');
        shiftTab(sheet, tab, 'col', at, (kind === 'insert_cols' ? 1 : -1) * countOf(op.count));
        touched.push(where(colName(at)));
      } else if (kind === 'rename_tab') {
        if (!cleanName(op.name)) throw bad('name is empty.');
        renameTab(sheet, tab, op.name);
        touched.push(quoteName(tab.name).slice(0, -1));
      } else if (kind === 'delete_tab') {
        dropTab(sheet, tab);
      } else if (kind === 'format') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1 or A1:C9.');
        const change = {};
        if (op.bold !== undefined) change.b = op.bold === true ? true : null;
        if (op.italic !== undefined) change.i = op.italic === true ? true : null;
        if (op.underline !== undefined) change.u = op.underline === true ? true : null;
        if (op.color !== undefined) { const c = cleanColor(op.color); if (op.color && !c) throw bad('color is #rrggbb.'); change.c = c; }
        if (op.fill !== undefined) { const c = cleanColor(op.fill); if (op.fill && !c) throw bad('fill is #rrggbb.'); change.f = c; }
        if (op.align !== undefined) change.a = ['center', 'right'].includes(op.align) ? op.align : op.align === 'left' ? 'left' : null;
        if (op.number !== undefined) { if (!NUMBER_FORMATS.includes(op.number)) throw bad('number is ' + NUMBER_FORMATS.join(', ') + '.'); change.n = op.number === 'general' ? null : op.number; }
        if (op.decimals !== undefined) change.d = op.decimals === null ? null : clampInt(op.decimals, 0, 8, 2);
        if (op.currency !== undefined) change.cur = typeof op.currency === 'string' && op.currency.trim() ? op.currency.trim().slice(0, 4) : null;
        if (Object.keys(change).length) styleRange(tab, range, change);
        if (op.borders !== undefined) { if (!BORDER_MODES.includes(op.borders)) throw bad('borders is ' + BORDER_MODES.join(', ') + '.'); setBorders(tab, range, op.borders); }
        if (op.width !== undefined) for (let c = range.c1; c <= range.c2; c++) tab.widths[colName(c)] = clampInt(op.width, 30, 600, 100);
        touched.push(where(op.range));
      } else if (kind === 'set_type') {
        const range = parseRange(op.range);
        if (!range) throw bad('range is A1 or A1:C9.');
        const type = op.type ?? 'none';
        if (type !== 'none' && !CELL_TYPES.includes(type)) throw bad('type is ' + CELL_TYPES.join(', ') + ' or none.');
        const opts = cleanOptions(op.options);
        if (type === 'dropdown' && !opts.length) throw bad('a dropdown needs options, as ["Yes", "No"].');
        styleRange(tab, range, {ty: type === 'none' ? null : type, opts: type === 'dropdown' ? opts : null});
        touched.push(where(op.range));
      } else if (kind === 'add_chart') {
        const chart = addChart(tab, {range: op.range, type: op.chart_type ?? op.type, title: op.title, at: op.anchor});
        touched.push(where(chart.range) + ' (chart ' + chart.id + ')');
      } else if (kind === 'delete_chart') {
        if (!(tab.charts ?? []).some((c) => c.id === op.chart)) throw bad('no chart "' + (op.chart ?? '') + '" on this tab.');
        tab.charts = tab.charts.filter((c) => c.id !== op.chart);
        if (!tab.charts.length) delete tab.charts;
      } else throw bad('op must be set_cells, set_range, clear, insert_rows, delete_rows, insert_cols, delete_cols, add_tab, rename_tab, delete_tab, format, set_type, add_chart or delete_chart.');
    } catch (error) {
      throw bad('Edit ' + (k + 1) + ': ' + error.message);
    }
  });
  guard(sheet);
  return touched;
}

// --------------------------------------------------------------------- views

/** The used range of a tab: {c2, r2} (0-based, inclusive), or null when it is empty. */
export function usedRange(tab) {
  let c2 = -1, r2 = -1;
  for (const key of Object.keys(tab.cells)) { const p = parseAddr(key); if (tab.cells[key].v) { c2 = Math.max(c2, p.c); r2 = Math.max(r2, p.r); } }
  return c2 < 0 ? null : {c2, r2};
}
const styleNote = (cell) => {
  const parts = [];
  if (cell.b) parts.push('bold');
  if (cell.i) parts.push('italic');
  if (cell.u) parts.push('underline');
  if (cell.c) parts.push('color ' + cell.c);
  if (cell.f) parts.push('fill ' + cell.f);
  if (cell.a) parts.push(cell.a);
  if (cell.bd) parts.push('borders ' + cell.bd);
  if (cell.ty) parts.push(cell.ty + (cell.opts ? ' [' + cell.opts.join(', ') + ']' : ''));
  if (cell.n) parts.push(cell.n + (cell.d !== undefined ? ' ' + cell.d + 'dp' : '') + (cell.cur ? ' ' + cell.cur : ''));
  return parts.length ? ' {' + parts.join(', ') + '}' : '';
};
/**
 * The agent's view of a sheet: per tab, one line per row with each cell's address and raw input,
 * the computed value after => for formulas, and its format in braces.
 */
export function readView(sheet, maxCells = 4000) {
  const computed = computedView(sheet);
  let budget = maxCells;
  return sheet.tabs.map((tab) => {
    const used = usedRange(tab);
    const lines = [];
    const rows = new Map();
    for (const key of Object.keys(tab.cells)) { const p = parseAddr(key); if (!rows.has(p.r)) rows.set(p.r, []); rows.get(p.r).push(p); }
    let cut = false;
    for (const r of [...rows.keys()].sort((a, b) => a - b)) {
      const parts = [];
      for (const p of rows.get(r).sort((a, b) => a.c - b.c)) {
        const key = addr(p.c, p.r);
        const cell = tab.cells[key];
        if (budget-- <= 0) { cut = true; break; }
        const raw = cell.v ?? '';
        const shown = raw[0] === '=' ? raw + ' => ' + (computed[tab.id][key]?.t ?? '') : raw.includes('|') || raw.includes('\n') ? JSON.stringify(raw) : raw;
        parts.push(key + ' ' + (raw ? shown : '(empty)') + styleNote(cell));
      }
      if (parts.length) lines.push(parts.join(' | '));
      if (cut) break;
    }
    const widths = Object.entries(tab.widths).map(([c, w]) => c + '=' + w).join(' ');
    const charts = (tab.charts ?? []).map((ch) => ch.id + ' ' + ch.type + ' of ' + ch.range + ' at ' + ch.at + (ch.title ? ' "' + ch.title + '"' : ''));
    return {tab: tab.name, used: used ? 'A1:' + addr(used.c2, used.r2) : 'empty', ...(widths ? {widths} : {}), ...(charts.length ? {charts} : {}), cells: lines.join('\n') + (cut ? '\n(more cells not shown: read a smaller sheet or ask for a range)' : '')};
  });
}

// ---------------------------------------------------------------------- charts

const CHART_COLORS = ['#2a62d1', '#1e8449', '#d35400', '#7d3c98', '#c0392b', '#b7950b', '#c2417a', '#16a085'];
const shortNum = (n) => {
  const a = Math.abs(n);
  if (a >= 1e9) return generalNumber(Number((n / 1e9).toPrecision(3))) + 'B';
  if (a >= 1e6) return generalNumber(Number((n / 1e6).toPrecision(3))) + 'M';
  if (a >= 1e4) return generalNumber(Number((n / 1e3).toPrecision(3))) + 'K';
  return generalNumber(Number(n.toPrecision(4)));
};
/** A nice step for an axis from lo to hi in about `ticks` steps. */
function niceStep(span, ticks = 4) {
  const raw = span / ticks || 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/**
 * The data a chart draws from its range's computed values: {categories, series: [{name, values}]}.
 * The first row names the series when it holds text and the rows below hold numbers; the first
 * column names the categories when it holds text.
 */
export function chartData(sheet, tab, chart, values = computeSheet(sheet).values) {
  const range = parseRange(chart.range);
  const vals = values[tab.id] ?? {};
  const grid = [];
  for (let r = range.r1; r <= Math.min(range.r2, range.r1 + 199); r++) {
    const row = [];
    for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 19); c++) { const v = vals[addr(c, r)]; row.push(isErr(v) ? null : v ?? null); }
    grid.push(row);
  }
  const isText = (v) => typeof v === 'string' && v !== '';
  const header = grid.length > 1 && grid[0].some(isText) && grid.slice(1).some((row) => row.some((v) => typeof v === 'number'));
  const body = header ? grid.slice(1) : grid;
  const width = grid[0]?.length ?? 0;
  const labelCol = width > 1 && body.some((row) => isText(row[0]));
  const categories = body.map((row, i) => labelCol ? toStr(row[0]) : String(i + 1));
  const series = [];
  for (let c = labelCol ? 1 : 0; c < width; c++) {
    // Dates and checkboxes are not amounts: their columns are not drawn.
    const first = header ? range.r1 + 1 : range.r1;
    const isDate = body.some((_row, i) => { const cell = tab.cells[addr(range.c1 + c, first + i)]; return cell && (cell.ty === 'date' || cell.n === 'date' || /^\d{4}-\d{2}-\d{2}$/.test(cell.v ?? '')); });
    if (isDate) continue;
    const nums = body.map((row) => typeof row[c] === 'number' ? row[c] : null);
    if (!nums.some((n) => n !== null)) continue;
    series.push({name: header ? toStr(grid[0][c]) || colName(range.c1 + c) : colName(range.c1 + c), values: nums});
  }
  return {categories, series};
}

/** A chart as an SVG image (our own drawing): bars, lines or a pie, with its title and legend. */
export function chartSvg(data, {type = 'bar', title = '', w = 480, h = 300} = {}) {
  const parts = [];
  const text = (x, y, t, attrs = '') => parts.push('<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '"' + attrs + '>' + esc(t) + '</text>');
  const top = title ? 34 : 14;
  if (title) text(w / 2, 22, title.slice(0, 80), ' text-anchor="middle" font-size="14" font-weight="600" fill="#1f1f1f"');
  const series = data.series.slice(0, 8);
  const legendH = series.length > 1 || type === 'pie' ? 22 : 0;
  if (!series.length || !data.categories.length) {
    text(w / 2, h / 2, 'No numbers in this range', ' text-anchor="middle" font-size="13" fill="#8a8f98"');
  } else if (type === 'pie') {
    const vals = series[0].values.map((v) => Math.max(0, v ?? 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const cx = w / 2, cy = top + (h - top - legendH) / 2, rad = Math.max(10, Math.min(w, h - top - legendH) / 2 - 10);
    let a0 = -Math.PI / 2;
    if (total <= 0) text(cx, cy, 'No positive numbers', ' text-anchor="middle" font-size="13" fill="#8a8f98"');
    else vals.forEach((v, i) => {
      if (!v) return;
      const a1 = a0 + (v / total) * Math.PI * 2;
      const color = CHART_COLORS[i % CHART_COLORS.length];
      if (v === total) parts.push('<circle cx="' + cx + '" cy="' + cy.toFixed(1) + '" r="' + rad.toFixed(1) + '" fill="' + color + '"/>');
      else {
        const p = (a) => (cx + rad * Math.cos(a)).toFixed(1) + ' ' + (cy + rad * Math.sin(a)).toFixed(1);
        parts.push('<path d="M' + cx + ' ' + cy.toFixed(1) + ' L' + p(a0) + ' A' + rad.toFixed(1) + ' ' + rad.toFixed(1) + ' 0 ' + (a1 - a0 > Math.PI ? 1 : 0) + ' 1 ' + p(a1) + 'Z" fill="' + color + '" stroke="#fff" stroke-width="1"/>');
      }
      a0 = a1;
    });
    const names = data.categories.slice(0, 8);
    names.forEach((n, i) => {
      const x = 12 + i * ((w - 24) / names.length);
      parts.push('<rect x="' + x.toFixed(1) + '" y="' + (h - 15) + '" width="9" height="9" rx="2" fill="' + CHART_COLORS[i % CHART_COLORS.length] + '"/>');
      text(x + 13, h - 7, n.slice(0, 14), ' font-size="11" fill="#555"');
    });
  } else {
    const all = series.flatMap((s) => s.values).filter((v) => v !== null);
    let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    if (lo === hi) hi = lo + 1;
    const step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const left = 46, right = w - 12, bottom = h - 26 - legendH, plotH = bottom - top;
    const y = (v) => bottom - ((v - lo) / (hi - lo)) * plotH;
    for (let v = lo; v <= hi + step / 2; v += step) {
      parts.push('<line x1="' + left + '" x2="' + right + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="' + (Math.abs(v) < step / 1e6 ? '#9a9a9a' : '#e6e4de') + '"/>');
      text(left - 6, y(v) + 4, shortNum(Math.abs(v) < step / 1e6 ? 0 : v), ' text-anchor="end" font-size="10.5" fill="#6b6b6b"');
    }
    const n = data.categories.length;
    const band = (right - left) / n;
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((right - left) / 46))));
    data.categories.forEach((c, i) => { if (i % every === 0) text(left + band * (i + 0.5), bottom + 15, c.slice(0, 12), ' text-anchor="middle" font-size="10.5" fill="#6b6b6b"'); });
    if (type === 'line') {
      series.forEach((s, k) => {
        const color = CHART_COLORS[k % CHART_COLORS.length];
        const pts = s.values.map((v, i) => v === null ? null : (left + band * (i + 0.5)).toFixed(1) + ',' + y(v).toFixed(1));
        let run = [];
        const flush = () => { if (run.length > 1) parts.push('<polyline points="' + run.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round"/>'); run = []; };
        pts.forEach((p) => { if (p) run.push(p); else flush(); });
        flush();
        if (n <= 40) pts.forEach((p) => { if (p) { const [px, py] = p.split(','); parts.push('<circle cx="' + px + '" cy="' + py + '" r="2.6" fill="' + color + '"/>'); } });
      });
    } else {
      const inner = band * 0.75, bw = inner / series.length;
      series.forEach((s, k) => s.values.forEach((v, i) => {
        if (v === null) return;
        const x = left + band * i + (band - inner) / 2 + bw * k;
        const y0 = y(Math.max(0, lo)), y1 = y(v);
        parts.push('<rect x="' + x.toFixed(1) + '" y="' + Math.min(y0, y1).toFixed(1) + '" width="' + Math.max(1, bw - 1).toFixed(1) + '" height="' + Math.abs(y1 - y0).toFixed(1) + '" rx="1.5" fill="' + CHART_COLORS[k % CHART_COLORS.length] + '"/>');
      }));
    }
    if (legendH) series.forEach((s, k) => {
      const x = 12 + k * ((w - 24) / series.length);
      parts.push('<rect x="' + x.toFixed(1) + '" y="' + (h - 15) + '" width="9" height="9" rx="2" fill="' + CHART_COLORS[k % CHART_COLORS.length] + '"/>');
      text(x + 13, h - 7, s.name.slice(0, 16), ' font-size="11" fill="#555"');
    });
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif">'
    + '<rect width="' + w + '" height="' + h + '" rx="8" fill="#fff"/>' + parts.join('') + '</svg>';
}
/** One chart of a sheet as SVG; null when the tab or the chart is not there. */
export function sheetChartSvg(sheet, tabKey, id, values) {
  const tab = findTab(sheet, tabKey);
  const chart = tab?.charts?.find((c) => c.id === id);
  if (!chart) return null;
  return chartSvg(chartData(sheet, tab, chart, values), chart);
}

const PAGE_STYLE = ':root{color-scheme:light dark}body{margin:0;padding:36px clamp(14px,4vw,48px) 60px;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#fff}'
  + 'h1.title{font:500 30px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 8px}.meta{display:flex;gap:8px;margin:0 0 24px;font-size:12.5px;color:#6b6b6b}.meta span{border:1px solid #e2e0da;border-radius:6px;padding:1px 7px}'
  + 'h2{font:600 15px/1.3 -apple-system,sans-serif;margin:28px 0 8px}.wrap{overflow:auto;max-width:100%;border:1px solid #e2e0da;border-radius:8px}'
  + 'table{border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{border:1px solid #e6e4de;padding:3px 7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:600px}th{background:#f6f5f2;color:#6b6b6b;font-weight:500;font-size:12px;text-align:center}td.n{text-align:right}td.e{color:#c0392b}td.b{text-align:center}'
  + '.cb{display:inline-block;width:13px;height:13px;border:1.5px solid #8a8f98;border-radius:3px;vertical-align:middle;text-align:center;font-size:11px;line-height:13px;color:#fff}.cb.on{background:#1e8449;border-color:#1e8449}'
  + '.chip{display:inline-flex;align-items:center;gap:5px;padding:1px 8px 1px 2px;border-radius:999px;background:#eef1f5}.chip i{width:16px;height:16px;border-radius:50%;background:#2a62d1;color:#fff;font:600 10px/16px sans-serif;text-align:center;font-style:normal}'
  + '.dd{display:inline-block;padding:0 8px;border-radius:999px;background:#e6eefc}.chart{margin:14px 0 0}.chart svg{max-width:100%;height:auto;border:1px solid #e2e0da;border-radius:8px}'
  + '@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#1e1e1e}th{background:#2a2a2a;color:#aaa}th,td,.wrap,.meta span{border-color:#3a3a3a}}';

const SIDES = {t: 'top', r: 'right', b: 'bottom', l: 'left'};
/** A cell's inline style and content on the page: styles, borders, and its type drawn. */
export function cellHtml(cell, shown) {
  const style = [cell.b ? 'font-weight:600' : '', cell.i ? 'font-style:italic' : '', cell.u ? 'text-decoration:underline' : '', cell.c ? 'color:' + cell.c : '', cell.f ? 'background:' + cell.f : '', cell.a ? 'text-align:' + cell.a : '',
    ...[...(cell.bd ?? '')].map((k) => 'border-' + SIDES[k] + ':1px solid #1f1f1f')].filter(Boolean).join(';');
  let inner = esc(shown.t);
  if (cell.ty === 'checkbox') inner = '<span class="cb' + (shown.t === 'TRUE' ? ' on' : '') + '" role="img" aria-label="' + (shown.t === 'TRUE' ? 'Checked' : 'Not checked') + '">' + (shown.t === 'TRUE' ? '&#10003;' : '') + '</span>';
  else if (cell.ty === 'person' && shown.t) inner = '<span class="chip"><i>' + esc(shown.t.trim()[0]?.toUpperCase() ?? '') + '</i>' + esc(shown.t) + '</span>';
  else if (cell.ty === 'dropdown' && shown.t) inner = '<span class="dd">' + esc(shown.t) + '</span>';
  return {style, inner};
}
/** A sheet as a page of its own: the title, the date, then a table per tab with computed values. */
export function sheetPage(sheet, {title = 'Untitled spreadsheet', date = ''} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const {values} = computeSheet(sheet);
  const computed = computedView(sheet);
  const tables = sheet.tabs.map((tab) => {
    const used = usedRange(tab);
    const c2 = Math.min(used?.c2 ?? 2, 60), r2 = Math.min(used?.r2 ?? 4, 2000);
    let html = '<tr><th></th>';
    for (let c = 0; c <= c2; c++) html += '<th style="min-width:' + ((tab.widths[colName(c)] ?? 100) - 14) + 'px">' + colName(c) + '</th>';
    html += '</tr>';
    for (let r = 0; r <= r2; r++) {
      html += '<tr><th>' + (r + 1) + '</th>';
      for (let c = 0; c <= c2; c++) {
        const key = addr(c, r);
        const cell = tab.cells[key] ?? {};
        const shown = computed[tab.id][key] ?? {t: '', k: 's'};
        const drawn = cellHtml(cell, shown);
        html += '<td' + (shown.k !== 's' && !cell.ty ? ' class="' + shown.k + '"' : '') + (drawn.style ? ' style="' + drawn.style + '"' : '') + '>' + drawn.inner + '</td>';
      }
      html += '</tr>';
    }
    const charts = (tab.charts ?? []).map((ch) => '<figure class="chart">' + chartSvg(chartData(sheet, tab, ch, values), ch) + '</figure>').join('');
    return (sheet.tabs.length > 1 ? '<h2>' + esc(tab.name) + '</h2>' : '') + '<div class="wrap"><table>' + html + '</table></div>' + charts;
  }).join('\n');
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + PAGE_STYLE + '</style></head><body>'
    + '<h1 class="title">' + esc(title) + '</h1>' + (when ? '<div class="meta"><span>' + esc(when) + '</span></div>' : '') + tables + '</body></html>';
}

/** The first cells of the first tab, computed, for the Artifacts page's card: {tab, rows: [[{t, k, b?, f?}]]}. */
export function sheetPreview(sheet, cols = 6, rows = 5) {
  const tab = sheet.tabs[0];
  const computed = computedView({...sheet, tabs: [tab]})[tab.id];
  const out = [];
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < cols; c++) {
      const key = addr(c, r);
      const cell = tab.cells[key] ?? {};
      const shown = computed[key] ?? {t: '', k: 's'};
      row.push({t: shown.t.slice(0, 40), k: shown.k, ...(cell.b ? {b: true} : {}), ...(cell.i ? {i: true} : {}), ...(cell.u ? {u: true} : {}), ...(cell.c ? {c: cell.c} : {}), ...(cell.f ? {f: cell.f} : {}), ...(cell.ty ? {ty: cell.ty} : {})});
    }
    out.push(row);
  }
  return {tab: tab.name, tabs: sheet.tabs.length, rows: out, ...(tab.charts?.length ? {charts: tab.charts.length} : {})};
}

// --------------------------------------------------------------------- import

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const GOOGLE_TIMEOUT = 20_000;

/** File bytes as text: UTF-8 (a BOM dropped), or Latin-1 when they are not UTF-8. */
export function decodeText(buf) {
  const utf8 = new TextDecoder('utf-8', {fatal: false}).decode(buf).replace(/^\ufeff/, '');
  return utf8.includes('\ufffd') ? buf.toString('latin1') : utf8;
}
/** CSV or TSV text as rows (quoted fields may hold the delimiter, newlines and doubled quotes). The delimiter is guessed when not given. */
export function parseDelimited(text, delim) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!delim) {
    const head = src.slice(0, src.indexOf('\n') < 0 ? src.length : src.indexOf('\n'));
    const count = (ch) => head.split(ch).length - 1;
    delim = count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
  }
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0, cells = 0;
  const end = () => { row.push(cell); cell = ''; if (++cells > MAX_CELLS * 2) throw bad('This file has too many cells.'); };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i++; continue; }
    if (ch === delim) { end(); i++; continue; }
    if (ch === '\n') { end(); rows.push(row); row = []; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length) { end(); rows.push(row); }
  while (rows.length && rows.at(-1).every((v) => v === '')) rows.pop();
  return rows;
}
/** A Google Sheets link as its CSV export link; null when it is not a Google Sheets link. */
export function googleCsvUrl(link) {
  let u;
  try { u = new URL(String(link ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null;
  const m = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{10,})/.exec(u.pathname);
  if (!m) return null;
  const gid = /(?:^|[#&?])gid=(\d+)/.exec(u.hash)?.[1] ?? u.searchParams.get('gid');
  return 'https://docs.google.com/spreadsheets/d/' + m[1] + '/export?format=csv' + (gid && /^\d+$/.test(gid) ? '&gid=' + gid : '');
}
const NOT_PUBLIC = 'This Google Sheet is not public. In Google Sheets, choose Share, then General access: Anyone with the link (Viewer), and import it again; or download it as CSV and import the file.';
/** The CSV of a public Google Sheet, fetched here: docs.google.com (and its googleusercontent.com downloads) only, 20 s, 20 MB. */
export async function fetchGoogleCsv(link, fetchImpl = globalThis.fetch) {
  let url = googleCsvUrl(link);
  if (!url) throw bad('That is not a Google Sheets link. It looks like https://docs.google.com/spreadsheets/d/.../edit');
  const signal = AbortSignal.timeout(GOOGLE_TIMEOUT);
  let response;
  try {
    for (let hop = 0; ; hop++) {
      response = await fetchImpl(url, {redirect: 'manual', signal, headers: {accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1'}});
      if (response.status < 300 || response.status >= 400) break;
      const next = response.headers.get('location');
      if (!next || hop >= 5) throw bad('Google Sheets did not send the sheet.', 502);
      const to = new URL(next, url);
      if (to.protocol !== 'https:') throw bad(NOT_PUBLIC);
      if (to.hostname === 'accounts.google.com' || /ServiceLogin|signin/i.test(to.pathname)) throw bad(NOT_PUBLIC);
      if (to.hostname !== 'docs.google.com' && !to.hostname.endsWith('.googleusercontent.com')) throw bad(NOT_PUBLIC);
      url = to.href;
    }
  } catch (e) {
    if (e?.status) throw e;
    throw bad(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'Google Sheets did not answer within 20 seconds.' : 'Google Sheets could not be reached.', 502);
  }
  if (response.status === 401 || response.status === 403) throw bad(NOT_PUBLIC);
  if (response.status === 404) throw bad('There is no Google Sheet at that link (or its tab is gone).');
  if (!response.ok) throw bad('Google Sheets answered ' + response.status + '.', 502);
  if (/text\/html/i.test(response.headers.get('content-type') ?? '')) throw bad(NOT_PUBLIC);
  if (Number(response.headers.get('content-length')) > MAX_IMPORT_BYTES) throw bad('The sheet is larger than 20 MB.');
  const chunks = [];
  let size = 0;
  try {
    if (response.body?.getReader) {
      const reader = response.body.getReader();
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_IMPORT_BYTES) { await reader.cancel().catch(() => {}); throw bad('The sheet is larger than 20 MB.'); }
        chunks.push(Buffer.from(value));
      }
    } else chunks.push(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    if (e?.status) throw e;
    throw bad('Google Sheets did not send the whole sheet.', 502);
  }
  const buf = Buffer.concat(chunks);
  if (buf.length > MAX_IMPORT_BYTES) throw bad('The sheet is larger than 20 MB.');
  const text = decodeText(buf);
  if (/^\s*<(?:!doctype|html)/i.test(text)) throw bad(NOT_PUBLIC);
  return text;
}
/** A value of an Excel cell as a raw input: text that would read as a number or a formula is kept as text. */
function xlsxRaw(v) {
  if (typeof v !== 'string') return rawOf(v);
  if (!v) return '';
  if (v[0] === '=') return v.length > 1 ? v : "'" + v;
  return typeof literal(v).v === 'string' && v[0] !== "'" ? v : "'" + v;
}
/** The tabs a file or a link brings: [{name, rows (raw inputs)}]. */
export function importTabs({filename = '', bytes}) {
  const name = String(filename).split(/[\\/]/).pop() ?? '';
  const ext = (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? '').toLowerCase();
  const base = name.replace(/\.[A-Za-z0-9]+$/, '') || 'Imported';
  const isZip = bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (ext === 'xlsx' || ext === 'xlsm' || (isZip && !['csv', 'tsv', 'txt'].includes(ext))) {
    return readXlsx(bytes).map((t) => ({name: t.name, rows: t.rows.map((row) => row.map(xlsxRaw))}));
  }
  if (ext === 'xls') throw bad('Old Excel files (.xls) cannot be read: save it as .xlsx or CSV and import it again.');
  if (!['csv', 'tsv', 'txt', ''].includes(ext)) throw bad('Import a CSV, TSV or Excel (.xlsx) file.');
  return [{name: base, rows: parseDelimited(decodeText(bytes), ext === 'tsv' ? '\t' : undefined)}];
}
/** Whether a sheet has nothing in it yet (no value, no chart). */
export const isEmptySheet = (sheet) => sheet.tabs.every((t) => !Object.values(t.cells).some((c) => c.v) && !(t.charts ?? []).length);
/**
 * Tabs imported into a sheet: mode replace (the sheet becomes the imported tabs) or new-tab
 * (added after the others). Rows and columns past the limits are left out. -> {tab (the first
 * imported tab id), truncated}.
 */
export function importIntoSheet(sheet, tabs, mode = 'new-tab') {
  let truncated = false;
  const room = MAX_CELLS - (mode === 'replace' ? 0 : countCells(sheet));
  if (room <= 0) throw bad('This sheet is full (' + MAX_CELLS.toLocaleString('en-US') + ' cells): import into a new spreadsheet.');
  let left = room;
  const made = [];
  if (mode === 'replace') sheet.tabs = [];
  for (const t of tabs) {
    if (sheet.tabs.length >= MAX_TABS) { truncated = true; break; }
    const tab = cleanTab({name: 'x'});
    tab.name = uniqueName(sheet, t.name);
    sheet.tabs.push(tab);
    made.push(tab);
    const rows = t.rows.slice(0, MAX_ROWS);
    if (t.rows.length > MAX_ROWS) truncated = true;
    rows.forEach((row, r) => {
      if (row.length > MAX_COLS) truncated = true;
      row.slice(0, MAX_COLS).forEach((v, c) => {
        const raw = rawOf(v);
        if (!raw) return;
        if (left <= 0) { truncated = true; return; }
        left--;
        setCell(tab, c, r, raw);
      });
    });
  }
  if (!sheet.tabs.length) sheet.tabs.push(cleanTab({name: 'Sheet1'}));
  return {tab: made[0]?.id ?? sheet.tabs[0].id, truncated};
}

// ------------------------------------------------------------------ the kind

export const SHEET_DESCRIPTION = 'Sheets, as Claude\'s Sheets: a live spreadsheet the person edits with you, with tabs, formulas computed by the harness, cell formats and comments. Use it for tables of numbers, budgets, trackers, lists people keep updating. '
  + 'create {title, tabs: [{name, rows}]}: rows is a list of rows of raw inputs (text, numbers, or formulas starting with =), from A1. '
  + 'read {id} gives each tab as lines of cells: address, raw input, => the computed value of a formula, {format}; and the open comment threads with their cell. Read before you edit: the person may have changed it. '
  + 'edit {id, ops, label}, ops in order (tab is a tab name): {op: set_cells, tab, cells: {"A1": "Total", "B1": "=SUM(B2:B9)"}}, {op: set_range, tab, start: "A2", rows: [[...], [...]]}, {op: clear, tab, range}, '
  + '{op: insert_rows|delete_rows, tab, at (row number), count}, {op: insert_cols|delete_cols, tab, at (column letter), count}, {op: add_tab, name, rows?}, {op: rename_tab, tab, name}, {op: delete_tab, tab}, '
  + '{op: format, tab, range: "A1:D1", bold, italic, underline, color: "#rrggbb", fill: "#rrggbb", align: left|center|right, borders: all|outer|bottom|none, number: general|number|percent|currency|date|text, decimals, currency: "$", width (column width in px)}, '
  + '{op: set_type, tab, range, type: checkbox|date|person|dropdown|none, options: ["To do", "Done"] (dropdown)}: checkbox cells hold TRUE or FALSE (formulas read them as booleans), date cells hold YYYY-MM-DD (formulas read serial numbers), person cells hold a name shown as a chip, dropdown cells offer the options; '
  + '{op: add_chart, tab, range: "A1:C7", chart_type: bar|line|pie, title, anchor: "E2" (the top-left cell it sits on)}: the first row names the series when it is text, the first column names the categories; {op: delete_chart, tab, chart (its id, from read)}. '
  + 'Formulas: + - * / ^ & (join text), = <> < > <= >=, A1, A1:B5, A:A, \'Tab name\'!A1, and SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF, AND, OR, NOT, ROUND, ABS, CONCAT, LEN, UPPER, LOWER, TODAY, IFERROR, SUMIF, COUNTIF, SUMIFS, COUNTIFS, AVERAGEIF, AVERAGEIFS, MINIFS, MAXIFS, SUMPRODUCT (also with conditions: SUMPRODUCT((A2:A9="x")*(B2:B9>5)*C2:C9)), COUNTBLANK, MEDIAN, INDEX, MATCH, IFS, LEFT, RIGHT, MID, TRIM, INT, MOD, ROUNDUP, ROUNDDOWN, VLOOKUP. Errors: #REF!, #DIV/0!, #NAME?, #VALUE!, #CYCLE!, #N/A, #NUM!. Inserting or deleting rows and columns moves the references that point past them. Write 12% or $5 or 2026-01-31 to enter a percent, an amount or a date. '
  + 'reply {id, comment, text, resolve} answers a comment thread (the person @mentions you in a comment on a cell); resolve true when it is done. Every edit is a version the person can go back to.';

function sheetResult(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this spreadsheet as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you made or changed.', ...extra};
}
const cellLine = (blockId, quote) => {
  if (!blockId) return '';
  return ' at cell ' + blockId + (quote ? ' (which shows "' + oneLine(quote, 300) + '")' : '');
};

export function createKind({service, where, ask, comments, fetch: fetchImpl} = {}) {
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this harness.', 503);
    return s.artifacts;
  };
  async function load(id) {
    const out = await store().bytes(String(id ?? ''));
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
    return {view: out.artifact, sheet: parseSheet(out.bytes.toString('utf8'))};
  }
  const stampOf = async (view) => view.revision + '.' + (comments ? await comments.stamp(view.id) : '0');
  async function create({title, tabs, projectId = '', sessionId, author, label}) {
    const sheet = tabs ? sheetFromTabs(tabs) : parseSheet(null);
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled spreadsheet', type: TYPE, content: sheetText(sheet), projectId, sessionId, author, label});
    if (sessionId && comments) await comments.setSession(view.id, sessionId);
    return view;
  }
  /** "'Tab'!A1" of a comment's anchor (tab id ! address). */
  const anchorOf = (sheet, blockId) => {
    const [tabId, cell] = String(blockId ?? '').split('!');
    const tab = sheet.tabs.find((t) => t.id === tabId);
    return tab && cell ? quoteName(tab.name) + cell : String(blockId ?? '');
  };

  function tool() {
    return {
      name: TOOL,
      description: SHEET_DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, reply: the spreadsheet id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        tabs: {type: 'array', description: 'create: the tabs, each a name and rows of raw inputs from A1.', items: {type: 'object', additionalProperties: false, properties: {
          name: {type: 'string', required: true},
          rows: {type: 'array', items: {type: 'array', items: {type: 'json'}}},
        }}},
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['set_cells', 'set_range', 'clear', 'insert_rows', 'delete_rows', 'insert_cols', 'delete_cols', 'add_tab', 'rename_tab', 'delete_tab', 'format', 'set_type', 'add_chart', 'delete_chart']},
          tab: {type: 'string', description: 'The tab name (may be left out when there is one tab).'},
          cells: {type: 'object', additionalProperties: true, description: 'set_cells: {"A1": value}.'},
          start: {type: 'string', description: 'set_range: the top-left cell.'},
          rows: {type: 'array', description: 'set_range, add_tab: rows of raw inputs.', items: {type: 'array', items: {type: 'json'}}},
          range: {type: 'string', description: 'clear, format, set_type, add_chart: A1 or A1:C9.'},
          at: {type: 'json', description: 'insert_*, delete_*: a row number, or a column letter.'},
          count: {type: 'number'},
          name: {type: 'string', description: 'add_tab, rename_tab: the tab name.'},
          bold: {type: 'boolean'}, italic: {type: 'boolean'}, underline: {type: 'boolean'},
          borders: {type: 'string', enum: BORDER_MODES},
          type: {type: 'string', enum: [...CELL_TYPES, 'none'], description: 'set_type: the cell type.'},
          options: {type: 'array', items: {type: 'string'}, description: 'set_type dropdown: the choices.'},
          chart_type: {type: 'string', enum: CHART_TYPES}, title: {type: 'string', description: 'add_chart: the chart title.'},
          anchor: {type: 'string', description: 'add_chart: the cell the chart sits on.'}, chart: {type: 'string', description: 'delete_chart: the chart id.'},
          color: {type: 'string'}, fill: {type: 'string'},
          align: {type: 'string', enum: ['left', 'center', 'right']},
          number: {type: 'string', enum: NUMBER_FORMATS},
          decimals: {type: 'number'}, currency: {type: 'string'}, width: {type: 'number'},
        }}},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Sheets need an agent session.');
        const {sessionId, projectId} = await where(session);
        if (args.action === 'create') {
          if (!args.title) throw new Error('A title is required.');
          const view = await create({title: args.title, tabs: Array.isArray(args.tabs) && args.tabs.length ? args.tabs : null, projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
          return sheetResult(view);
        }
        const id = String(args.id ?? '');
        if (args.action === 'read') {
          const {view, sheet} = await load(id);
          const open = comments ? (await comments.list(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, cell: anchorOf(sheet, c.blockId), messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))})) : [];
          return {id, title: view.title, version: view.version, tabs: readView(sheet), openComments: open};
        }
        if (args.action === 'edit') {
          let touched = [];
          let computed = null;
          const out = await store().transform(id, (before, view) => {
            if (view.type !== TYPE || !isSheetText(before)) throw bad('This artifact is not a spreadsheet: use the artifact tool.');
            const sheet = parseSheet(before);
            touched = applyAgentOps(sheet, args.ops);
            computed = {sheet, values: computedView(sheet)};
            return sheetText(sheet);
          }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
          let view = out.view;
          if (args.title) view = await store().rename(id, args.title);
          // The formulas it wrote, computed: the agent sees its errors at once.
          const errors = [];
          if (computed) for (const tab of computed.sheet.tabs) for (const [key, shown] of Object.entries(computed.values[tab.id])) if (shown.k === 'e' && errors.length < 20) errors.push(quoteName(tab.name) + key + ' ' + tab.cells[key]?.v + ' => ' + shown.t);
          return sheetResult(view, {changed: touched.slice(0, 50), ...(errors.length ? {errors} : {})});
        }
        if (args.action === 'reply') {
          if (!comments) throw new Error('Comments are not available.');
          const {view} = await load(id);
          const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
          return {sheet: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
        }
        throw new Error('Use create, read, edit or reply.');
      },
    };
  }

  function routes(route, body) {
    const full = async (view, sheet) => ({stamp: await stampOf(view), artifact: view, sheet, computed: computedView(sheet)});
    route('/api/artifacts/sheet', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      // An earlier version, computed (version history): read only, no stamp.
      if (url.searchParams.get('version')) {
        const old = await store().bytes(id, Number(url.searchParams.get('version')));
        if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        const sheet = parseSheet(old.bytes.toString('utf8'));
        return {version: old.number, sheet, computed: computedView(sheet)};
      }
      const {view, sheet} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {...await full(view, sheet), comments: comments ? await comments.list(id) : [], sessionId: (comments ? await comments.sessionOf(id) : null) ?? view.sessionId ?? null};
    });
    route('/api/artifacts/sheet/create', ['POST'], async (request) => {
      const input = await body(request);
      const view = await create({title: input.title, tabs: Array.isArray(input.tabs) && input.tabs.length ? input.tabs : null, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      const {sheet} = await load(view.id);
      return {...await full(view, sheet), comments: []};
    });
    route('/api/artifacts/sheet/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view, sheet = null;
      if (Array.isArray(input.ops) && input.ops.length) {
        const out = await store().transform(id, (before, v) => {
          if (v.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
          sheet = parseSheet(before);
          applyEditorOps(sheet, input.ops);
          return sheetText(sheet);
        }, {author: 'person', coalesce: true, label: 'Edited by you'});
        view = out.view;
      }
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !sheet) { const got = await load(id); view ??= got.view; sheet ??= got.sheet; }
      return full(view, sheet);
    });
    // Import (a person's edit, a version): a CSV, TSV or Excel file, or a public Google Sheets link.
    route('/api/artifacts/sheet/import', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      await load(id);
      let tabs, source;
      if (typeof input.url === 'string' && input.url.trim()) {
        const text = await fetchGoogleCsv(input.url, fetchImpl ?? globalThis.fetch);
        tabs = [{name: 'Google Sheet', rows: parseDelimited(text, ',')}];
        source = 'a Google Sheet';
      } else {
        if (typeof input.base64 !== 'string' || !input.base64) throw bad('Send a file (filename, base64) or a Google Sheets link (url).');
        if (input.base64.length > Math.ceil(MAX_IMPORT_BYTES / 3) * 4 + 8) throw bad('The file is larger than 20 MB.');
        const bytes = Buffer.from(input.base64, 'base64');
        if (bytes.length > MAX_IMPORT_BYTES) throw bad('The file is larger than 20 MB.');
        tabs = importTabs({filename: input.filename, bytes});
        source = oneLine(String(input.filename ?? '').split(/[\\/]/).pop(), 80) || 'a file';
      }
      if (!tabs.some((t) => t.rows.some((row) => row.some((v) => v !== '' && v !== null)))) throw bad('There is nothing to import: the file has no cells.');
      let sheet = null, result = null, mode = null;
      const out = await store().transform(id, (before, v) => {
        if (v.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        sheet = parseSheet(before);
        mode = input.mode === 'replace' || input.mode === 'new-tab' ? input.mode : isEmptySheet(sheet) ? 'replace' : 'new-tab';
        result = importIntoSheet(sheet, tabs, mode);
        return sheetText(sheet);
      }, {author: 'person', label: 'Imported ' + source});
      return {...await full(out.view, sheet), tab: result.tab, mode, ...(result.truncated ? {truncated: true} : {})};
    });
    // A chart as an SVG image.
    route('/api/artifacts/sheet/chart', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const version = url.searchParams.get('version');
      let sheet;
      if (version) {
        const old = await store().bytes(id, Number(version));
        if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
        sheet = parseSheet(old.bytes.toString('utf8'));
      } else sheet = (await load(id)).sheet;
      const svg = sheetChartSvg(sheet, url.searchParams.get('tab'), url.searchParams.get('chart'));
      if (!svg) throw bad('There is no such chart.', 404);
      return new Response(svg, {headers: {'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'"}});
    });
    route('/api/artifacts/sheet/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a spreadsheet.', 409);
      const text = sheetText(parseSheet(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route('/api/artifacts/sheet/comment', ['POST'], async (request) => {
      if (!comments) throw bad('Comments are not available.', 503);
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, sheet} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const tab = findTab(sheet, input.tab);
        const p = parseAddr(input.cell);
        if (!tab || !p) throw bad('A comment needs a tab and a cell.');
        thread = await comments.add(id, {blockId: tab.id + '!' + addr(p.c, p.r), quote: typeof input.quote === 'string' ? input.quote : '', text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Sheet comment] ' + (name || 'The person') + ' mentioned you in a comment on the spreadsheet "' + view.title + '" (sheet id ' + id + ')' + cellLine(anchorOf(sheet, thread.blockId), thread.quote) + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the spreadsheet (sheet tool, action read), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await comments.list(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route('/api/artifacts/sheet/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, sheet} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const tab = findTab(sheet, input.tab);
      const range = tab && typeof input.range === 'string' && parseRange(input.range) ? quoteName(tab.name) + input.range.trim().toUpperCase() : '';
      const asked = await ask(view, '[Sheet request] About the spreadsheet "' + view.title + '" (sheet id ' + id + ')' + (range ? ', with ' + range + ' selected' : '') + ':\n\n' + text
        + '\n\nRead the spreadsheet (sheet tool, action read) and make the change with action edit. In the chat, say in one or two lines what you changed.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {sheet} = await load(id); return sheetPreview(sheet); } catch { return null; }
  }
  function page(text, {title, date} = {}) {
    if (!isSheetText(text)) return null;
    return sheetPage(parseSheet(text), {title, date});
  }
  return {type: TYPE, toolName: TOOL, tool, routes, preview, page, load, create};
}

