/**
 * artifacts/kinds/data.js: the Data kind, as Claude's Data: a dashboard built from datasets.
 * A version is JSON:
 *
 *   {format: 'vx-data', v: 1,
 *    datasets: [{id, name, columns: [{name, type: number|text|date}], rows: [[cell, ...], ...]}],
 *    widgets: [{id, kind: kpi|bar|line|area|pie|scatter|table|text, title, dataset, x, y: [columns],
 *               agg: sum|avg|count|min|max|none, groupBy, filter: [{column, op, value}], sort, limit,
 *               format, w (1-4 grid columns), h (1-4 rows), text (Markdown, text widgets)}],
 *    filters: [{id, dataset, column, values: [selected values; none: all]}],
 *    layout: '' (not chosen yet) | dashboard | analysis | scrolly | short,
 *    intro: Markdown above an analysis or a scrollyteller,
 *    sections: [{id, heading, text (Markdown), widgets: [widget ids]}]   (analysis: read top to bottom)
 *    steps: [{id, heading, text (Markdown), widget (one widget id)}]     (scrolly: the sticky chart per step)
 *    short: {headline, takeaway, widget, source}                       (short: one chart, 1080x1350)
 *    theme: {name, colors: {background, text, primary, secondary, accent, muted}, fonts: {heading, body}}
 *           (a copy of the artifact's design system, kept so the shared page follows it)}
 *
 * Widgets are the pool of charts: the dashboard shows them all on its grid, the other layouts
 * place them through their sections, steps or short.
 *
 * The server computes every widget's result with the code below (computeWidget) and answers it
 * with the dashboard; the web editor (data.client.js), the native one (DataEditorView.swift), the
 * page and the card thumbnail only draw those results. The agent works with the `dashboard`
 * tool (create, read, edit, query, reply); the person edits widgets, filters and datasets in the
 * editor (POST /api/artifacts/data/ops), comments on a widget and asks the agent.
 *
 *   GET  /api/artifacts/data?id=&stamp=     {data, results, svgs, stamp, artifact, comments, sessionId} (or {same: true})
 *   POST /api/artifacts/data/create         {title?, projectId?, csv?, name?} -> a new dashboard
 *   POST /api/artifacts/data/ops            {id, ops, title?}: the person's edits (the agent's op names)
 *   POST /api/artifacts/data/restore        {id, version}
 *   POST /api/artifacts/data/comment        {id, action: add|reply|resolve|reopen|delete, widgetId?, ...}
 *   POST /api/artifacts/data/ask            {id, text, widgetId?}
 *   POST /api/artifacts/data/source         {id, filename, base64} a CSV, TSV or .xlsx file -> new datasets
 *   POST /api/artifacts/data/format         {id, format: dashboard|analysis|scrolly|short, build?} (build: the agent builds it)
 */
import { randomBytes } from 'node:crypto';
import { blocksHtml, mdBlocks, MENTION } from '../docs.js';

export const TYPE = 'data';
export const TOOL = 'dashboard';
export const FORMAT = 'vx-data';
export const WIDGET_KINDS = ['kpi', 'bar', 'line', 'area', 'pie', 'scatter', 'table', 'text'];
export const AGGS = ['sum', 'avg', 'count', 'min', 'max', 'none'];
export const FILTER_OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'in'];
export const COLUMN_TYPES = ['number', 'text', 'date'];
export const FORMATS = ['auto', 'integer', 'decimal', 'compact', 'percent', 'currency'];
export const LAYOUTS = ['dashboard', 'analysis', 'scrolly', 'short'];
export const LAYOUT_NAMES = {dashboard: 'Dashboard', analysis: 'Visual analysis', scrolly: 'Scrollyteller', short: 'Visual short'};
export const MAX_SECTIONS = 40;
export const MAX_DATASETS = 12;
export const MAX_COLUMNS = 60;
export const MAX_ROWS = 5000;
export const MAX_WIDGETS = 48;
const MAX_FILTERS = 8;
const MAX_CELL = 400;
const MAX_BYTES = 7_500_000;
const AGENT_NAME = 'Vertex';

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const newId = (p) => p + randomBytes(5).toString('hex');
const ID = /^[A-Za-z0-9_-]{1,40}$/;

// ----------------------------------------------------------------------- cells

/** A number from a cell as people type it: 1,234.5  $12  45%  (12 is not negative). */
export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  let s = String(v ?? '').trim();
  if (!s) return null;
  s = s.replace(/^[$\u20ac\u00a3\u00a5]\s*/, '').replace(/\s*[$\u20ac\u00a3\u00a5%]$/, '').replace(/\s/g, '');
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A date from a cell: 2024-03-05, 2024/3/5, 2024-03, 2024-03-05T10:30 (kept as ISO text). */
export function toDate(v) {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const day = m[1] + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    if (y < 1000) return null;
    return m[4] !== undefined ? day + 'T' + m[4].padStart(2, '0') + ':' + m[5] : day;
  }
  m = /^(\d{4})-(\d{1,2})$/.exec(s);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return m[1] + '-' + m[2].padStart(2, '0');
  return null;
}

const toText = (v) => v === null || v === undefined ? '' : String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, MAX_CELL);

function coerce(v, type) {
  if (type === 'number') return toNumber(v);
  if (type === 'date') return toDate(v);
  return toText(v);
}

/** The type of a column from its values: number if every value is one, then date, else text. */
export function inferType(values) {
  const seen = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (!seen.length) return 'text';
  if (seen.every((v) => toNumber(v) !== null)) return 'number';
  if (seen.every((v) => toDate(v) !== null)) return 'date';
  return 'text';
}

/** CSV (or semicolon or tab separated) text to rows of strings; quotes as RFC 4180. */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\ufeff/, '');
  const first = source.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch) => { let n = 0, q = false; for (const c of first) { if (c === '"') q = !q; else if (c === ch && !q) n++; } return n; };
  const delim = ['\t', ';', ','].reduce((best, ch) => count(ch) > count(best) ? ch : best, ',');
  const rows = [];
  let row = [], cell = '', quoted = false, i = 0;
  while (i < source.length) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === '') { quoted = true; i++; continue; }
    if (c === delim) { row.push(cell); cell = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(cell); rows.push(row); row = []; cell = '';
      i += c === '\r' && source[i + 1] === '\n' ? 2 : 1;
      if (rows.length > MAX_ROWS + 1) break;
      continue;
    }
    cell += c; i++;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== '')).map((r) => r.map((c) => c.trim()));
}

const uniqueNames = (names) => {
  const seen = new Set();
  return names.map((raw, i) => {
    let base = oneLine(raw, 80) || 'Column ' + (i + 1);
    let name = base, k = 2;
    while (seen.has(name.toLowerCase())) name = base + ' (' + k++ + ')';
    seen.add(name.toLowerCase());
    return name;
  });
};

/**
 * A table from what the agent or the person sends: csv text, rows as objects, or rows as
 * arrays (the first row is the header unless columns are given). Types are inferred unless given.
 */
export function tableFrom({csv, rows, columns} = {}) {
  let header = null, body = [];
  const given = Array.isArray(columns) ? columns.slice(0, MAX_COLUMNS).map((c) => typeof c === 'string' ? {name: c} : {name: c?.name, type: c?.type}) : null;
  if (typeof csv === 'string' && csv.trim()) {
    const parsed = parseCsv(csv);
    if (given?.length) { header = given.map((c) => c.name); body = parsed; if (parsed[0] && parsed[0].map((x) => x.toLowerCase()).join('|') === header.map((x) => String(x).toLowerCase()).join('|')) body = parsed.slice(1); } else { header = parsed[0] ?? []; body = parsed.slice(1); }
  } else if (Array.isArray(rows) && rows.length) {
    if (rows.every((r) => r && typeof r === 'object' && !Array.isArray(r))) {
      const keys = given?.length ? given.map((c) => c.name) : [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))];
      header = keys;
      body = rows.map((r) => keys.map((k) => r[k]));
    } else if (given?.length) { header = given.map((c) => c.name); body = rows.map((r) => Array.isArray(r) ? r : [r]); } else { header = (Array.isArray(rows[0]) ? rows[0] : [rows[0]]).map(toText); body = rows.slice(1).map((r) => Array.isArray(r) ? r : [r]); }
  } else if (given?.length) { header = given.map((c) => c.name); body = []; } else throw bad('Give the data as csv text or rows.');
  if (body.length > MAX_ROWS) throw bad('A dataset holds at most ' + MAX_ROWS + ' rows (this one has ' + body.length + '). Aggregate it first.');
  header = header.slice(0, MAX_COLUMNS);
  const names = uniqueNames(header);
  const cols = names.map((name, i) => {
    const want = given?.[i]?.type;
    return {name, type: COLUMN_TYPES.includes(want) ? want : inferType(body.map((r) => r[i]))};
  });
  return {columns: cols, rows: body.map((r) => cols.map((c, i) => coerce(r[i], c.type)))};
}

// ---------------------------------------------------------------- the format

/** One dataset, cleaned: unique column names, typed cells, at most 5000 rows. */
export function cleanDataset(input, keepId) {
  const d = input && typeof input === 'object' ? input : {};
  const id = typeof keepId === 'string' ? keepId : (typeof d.id === 'string' && ID.test(d.id) ? d.id : newId('d'));
  const raw = (Array.isArray(d.columns) ? d.columns : []).slice(0, MAX_COLUMNS);
  const names = uniqueNames(raw.map((c) => typeof c === 'string' ? c : c?.name));
  const columns = names.map((name, i) => ({name, type: COLUMN_TYPES.includes(raw[i]?.type) ? raw[i].type : 'text'}));
  const rows = (Array.isArray(d.rows) ? d.rows : []).slice(0, MAX_ROWS).map((r) => columns.map((c, i) => coerce(Array.isArray(r) ? r[i] : null, c.type)));
  return {id, name: oneLine(d.name, 80) || 'Dataset', columns, rows};
}

const cleanValue = (v) => Array.isArray(v) ? v.slice(0, 50).map((x) => toText(x)) : typeof v === 'number' && Number.isFinite(v) ? v : toText(v);

/** One widget filter: {column, op, value}. */
export function cleanFilter(input) {
  const f = input && typeof input === 'object' ? input : {};
  const column = oneLine(f.column, 80);
  if (!column) return null;
  return {column, op: FILTER_OPS.includes(f.op) ? f.op : 'eq', value: cleanValue(f.value)};
}

const defaultW = (kind) => kind === 'kpi' ? 1 : kind === 'table' ? 4 : 2;
const defaultH = (kind) => kind === 'kpi' || kind === 'text' ? 1 : 2;
const colsOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((c) => oneLine(c, 80)).filter(Boolean).slice(0, 12);

/** One widget, cleaned. Columns are kept as names: a missing one shows as an error on the card. */
export function cleanWidget(input, data, keepId) {
  const w = input && typeof input === 'object' ? input : {};
  const kind = WIDGET_KINDS.includes(w.kind) ? w.kind : 'bar';
  const id = typeof keepId === 'string' ? keepId : (typeof w.id === 'string' && ID.test(w.id) ? w.id : newId('w'));
  const datasets = data?.datasets ?? [];
  const ds = datasets.find((d) => d.id === w.dataset) ?? datasets.find((d) => d.name.toLowerCase() === String(w.dataset ?? '').toLowerCase()) ?? datasets[0];
  const out = {id, kind, title: oneLine(w.title, 120), dataset: ds?.id ?? ''};
  if (kind === 'text') {
    out.text = String(w.text ?? '').slice(0, 6000);
  } else {
    out.x = oneLine(w.x, 80);
    out.y = colsOf(w.y);
    out.agg = AGGS.includes(w.agg) ? w.agg : (kind === 'table' || kind === 'scatter' ? 'none' : (kind === 'kpi' && !out.y.length) ? 'count' : 'sum');
    out.groupBy = oneLine(w.groupBy, 80);
    out.filter = (Array.isArray(w.filter) ? w.filter : []).slice(0, MAX_FILTERS).map(cleanFilter).filter(Boolean);
    out.sort = oneLine(w.sort, 82);
    if (w.limit !== undefined && w.limit !== null && w.limit !== '') out.limit = clampInt(w.limit, 1, 1000, 20);
    const fmt = String(w.format ?? 'auto');
    out.format = FORMATS.includes(fmt.split(':')[0]) ? fmt.slice(0, 16) : 'auto';
  }
  out.w = clampInt(w.w, 1, 4, defaultW(kind));
  out.h = clampInt(w.h, 1, 4, defaultH(kind));
  return out;
}

/** A global filter chip: a column of a dataset, and the values chosen (none: everything). */
export function cleanGlobalFilter(input, data) {
  const f = input && typeof input === 'object' ? input : {};
  const ds = (data?.datasets ?? []).find((d) => d.id === f.dataset) ?? (data?.datasets ?? []).find((d) => d.name.toLowerCase() === String(f.dataset ?? '').toLowerCase()) ?? data?.datasets?.[0];
  const column = oneLine(f.column, 80);
  if (!ds || !column) return null;
  return {id: typeof f.id === 'string' && ID.test(f.id) ? f.id : newId('f'), dataset: ds.id, column, values: (Array.isArray(f.values) ? f.values : f.value !== undefined && f.value !== null && f.value !== '' ? [f.value] : []).slice(0, 100).map(toText)};
}

const HEX = /^#[0-9a-f]{6}$/i;
const fontOf = (v) => oneLine(v, 200).replace(/[;{}<>\\]/g, '');

/** The theme kept in the data: a design system summary (workspace.js), cleaned, or null. */
export function cleanTheme(input) {
  const t = input && typeof input === 'object' ? input : null;
  if (!t) return null;
  const colors = {};
  for (const k of ['background', 'text', 'primary', 'secondary', 'accent', 'muted']) if (typeof t.colors?.[k] === 'string' && HEX.test(t.colors[k])) colors[k] = t.colors[k].toLowerCase();
  const fonts = {};
  for (const k of ['heading', 'body']) { const f = fontOf(t.fonts?.[k]); if (f) fonts[k] = f; }
  if (!Object.keys(colors).length && !Object.keys(fonts).length) return null;
  return {name: oneLine(t.name, 80), colors, fonts};
}

const idsOf = (v, data) => {
  const known = new Set((data?.widgets ?? []).map((w) => w.id));
  return [...new Set((Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((x) => String(x).trim()).filter((x) => known.has(x)))].slice(0, 6);
};
const widgetRef = (v, data) => (data?.widgets ?? []).some((w) => w.id === v) ? v : '';

/** An analysis section: a heading, Markdown, then its charts (widget ids). */
export function cleanSection(input, data, keepId) {
  const x = input && typeof input === 'object' ? input : {};
  return {id: typeof keepId === 'string' ? keepId : typeof x.id === 'string' && ID.test(x.id) ? x.id : newId('s'),
    heading: oneLine(x.heading, 160), text: String(x.text ?? '').slice(0, 8000), widgets: idsOf(x.widgets, data)};
}
/** A scrollyteller step: a heading, Markdown, and the chart that sticks beside it. */
export function cleanStep(input, data, keepId) {
  const x = input && typeof input === 'object' ? input : {};
  return {id: typeof keepId === 'string' ? keepId : typeof x.id === 'string' && ID.test(x.id) ? x.id : newId('p'),
    heading: oneLine(x.heading, 160), text: String(x.text ?? '').slice(0, 4000), widget: widgetRef(x.widget, data)};
}
/** A visual short: one chart with a headline and a one-line takeaway. */
export function cleanShort(input, data) {
  const x = input && typeof input === 'object' ? input : {};
  return {headline: oneLine(x.headline, 140), takeaway: oneLine(x.takeaway, 240), widget: widgetRef(x.widget, data), source: oneLine(x.source, 160)};
}

/** A dashboard from its JSON text (or an empty one). */
export function parseData(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const data = {format: FORMAT, v: 1, datasets: [], widgets: [], filters: [], layout: '', intro: '', sections: [], steps: [], short: null, theme: null};
  const seen = new Set();
  const fresh = (x, p) => { if (seen.has(x.id)) x.id = newId(p); seen.add(x.id); return x; };
  data.datasets = (Array.isArray(value?.datasets) ? value.datasets : []).slice(0, MAX_DATASETS).map((d) => fresh(cleanDataset(d), 'd'));
  data.widgets = (Array.isArray(value?.widgets) ? value.widgets : []).slice(0, MAX_WIDGETS).map((w) => fresh(cleanWidget(w, data), 'w'));
  data.filters = (Array.isArray(value?.filters) ? value.filters : []).slice(0, MAX_FILTERS).map((f) => cleanGlobalFilter(f, data)).filter(Boolean).map((f) => fresh(f, 'f'));
  data.layout = LAYOUTS.includes(value?.layout) ? value.layout : '';
  data.intro = String(value?.intro ?? '').slice(0, 8000);
  data.sections = (Array.isArray(value?.sections) ? value.sections : []).slice(0, MAX_SECTIONS).map((x) => fresh(cleanSection(x, data), 's'));
  data.steps = (Array.isArray(value?.steps) ? value.steps : []).slice(0, MAX_SECTIONS).map((x) => fresh(cleanStep(x, data), 'p'));
  data.short = value?.short && typeof value.short === 'object' ? cleanShort(value.short, data) : null;
  data.theme = cleanTheme(value?.theme);
  return data;
}
export const dataText = (d) => {
  const text = JSON.stringify({format: FORMAT, v: 1, datasets: d.datasets, widgets: d.widgets, filters: d.filters,
    layout: d.layout || '', intro: d.intro || '', sections: d.sections ?? [], steps: d.steps ?? [], short: d.short ?? null, theme: d.theme ?? null});
  if (text.length > MAX_BYTES) throw bad('This dashboard is too big to keep (' + Math.round(text.length / 1e6) + ' MB): use fewer rows or columns.');
  return text;
};
export const isDataText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// ---------------------------------------------------------------- computing

const keyOf = (v) => v === null || v === undefined ? '' : String(v);
const blank = '(blank)';

function columnIndex(ds, name, what = 'column') {
  const i = ds.columns.findIndex((c) => c.name === name);
  if (i >= 0) return i;
  const j = ds.columns.findIndex((c) => c.name.toLowerCase() === String(name).toLowerCase());
  if (j >= 0) return j;
  throw bad('No ' + what + ' "' + name + '" in dataset "' + ds.name + '" (columns: ' + ds.columns.map((c) => c.name).join(', ') + ').');
}

function matches(cell, type, op, value) {
  if (op === 'in') { const set = (Array.isArray(value) ? value : [value]).map(keyOf); return set.includes(keyOf(cell)); }
  if (op === 'contains') return keyOf(cell).toLowerCase().includes(keyOf(Array.isArray(value) ? value[0] : value).toLowerCase());
  const want = Array.isArray(value) ? value[0] : value;
  let a = cell, b = want;
  if (type === 'number') { b = toNumber(want); if (a === null || b === null) return op === 'ne' ? a !== b : false; }
  else if (type === 'date') { a = keyOf(cell); b = toDate(want) ?? keyOf(want); }
  else { a = keyOf(cell).toLowerCase(); b = keyOf(want).toLowerCase(); }
  switch (op) {
    case 'eq': return a === b;
    case 'ne': return a !== b;
    case 'gt': return a > b;
    case 'gte': return a >= b;
    case 'lt': return a < b;
    case 'lte': return a <= b;
    default: return true;
  }
}

/** The rows of a widget's dataset after the global chips and the widget's own filter. */
export function filteredRows(data, ds, filter = []) {
  let rows = ds.rows;
  for (const f of data.filters ?? []) {
    if (f.dataset !== ds.id || !f.values?.length) continue;
    const i = ds.columns.findIndex((c) => c.name === f.column);
    if (i < 0) continue;
    const set = new Set(f.values);
    rows = rows.filter((r) => set.has(keyOf(r[i])));
  }
  for (const f of filter) {
    const i = columnIndex(ds, f.column);
    const type = ds.columns[i].type;
    rows = rows.filter((r) => matches(r[i], type, f.op, f.value));
  }
  return rows;
}

/** Aggregates a list of rows over column i (or counts them). */
export function aggregate(rows, i, agg) {
  if (agg === 'count' || i < 0) return rows.length;
  let n = 0, sum = 0, min = Infinity, max = -Infinity;
  for (const r of rows) {
    const v = r[i];
    if (typeof v !== 'number') continue;
    n++; sum += v; if (v < min) min = v; if (v > max) max = v;
  }
  if (!n) return null;
  if (agg === 'avg') return sum / n;
  if (agg === 'min') return min;
  if (agg === 'max') return max;
  return sum;
}
const round = (v) => v === null ? null : Math.round(v * 1e6) / 1e6;

/** A number as a widget's format says: auto, integer, decimal, compact, percent (a ratio), currency[:EUR]. */
export function formatNumber(v, format = 'auto') {
  if (v === null || v === undefined || !Number.isFinite(v)) return '-';
  const [kind, code] = String(format || 'auto').split(':');
  const group = (n, digits) => n.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
  const compact = (n) => {
    const a = Math.abs(n);
    const unit = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : null;
    if (!unit) return String(Math.round(n * 100) / 100);
    const x = n / unit[0];
    return (Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10) + unit[1];
  };
  if (kind === 'integer') return group(Math.round(v), 0);
  if (kind === 'decimal') return group(v, 2);
  if (kind === 'compact') return compact(v);
  if (kind === 'percent') return (Math.round(v * 1000) / 10) + '%';
  if (kind === 'currency') {
    const sym = {USD: '$', EUR: '\u20ac', GBP: '\u00a3', JPY: '\u00a5', INR: '\u20b9', CHF: 'CHF '}[String(code || 'USD').toUpperCase()] ?? String(code).toUpperCase() + ' ';
    const a = Math.abs(v);
    return (v < 0 ? '-' : '') + sym + (a >= 1e6 ? compact(a) : group(a, a >= 1000 || Number.isInteger(a) ? 0 : 2));
  }
  if (Math.abs(v) >= 1e6) return compact(v);
  return Number.isInteger(v) ? group(v, 0) : group(v, Math.abs(v) < 1 ? 3 : 2).replace(/\.?0+$/, '');
}

const AGG_WORD = {sum: 'Sum of', avg: 'Average', count: 'Count', min: 'Min', max: 'Max', none: ''};

function sortLabels(entries, sort, xType, kind, valueOf) {
  let key = sort;
  if (!key) key = xType === 'date' || xType === 'number' ? 'x' : (kind === 'bar' || kind === 'pie') ? '-y' : '';
  if (!key) return entries;
  const desc = key.startsWith('-');
  const by = key.replace(/^-/, '');
  const cmpX = (a, b) => xType === 'number' ? (toNumber(a.label) ?? -Infinity) - (toNumber(b.label) ?? -Infinity) : a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
  const cmp = by === 'y' ? (a, b) => (valueOf(a) ?? -Infinity) - (valueOf(b) ?? -Infinity) : cmpX;
  return entries.slice().sort((a, b) => desc ? cmp(b, a) : cmp(a, b));
}

/** The labels and series of a bar, line, area or pie widget. */
function seriesResult(data, ds, w) {
  if (!w.x) throw bad('Choose the x column (the categories or dates).');
  const xi = columnIndex(ds, w.x);
  const xType = ds.columns[xi].type;
  const rows = filteredRows(data, ds, w.filter);
  const ys = w.y.map((y) => columnIndex(ds, y));
  for (const i of ys) if (ds.columns[i].type !== 'number' && w.agg !== 'count') throw bad('Column "' + ds.columns[i].name + '" is not a number: use agg count, or another column.');
  const agg = w.agg;
  const gi = w.groupBy ? columnIndex(ds, w.groupBy, 'groupBy column') : -1;
  const limit = w.limit ?? (w.kind === 'pie' ? 8 : w.kind === 'bar' ? 30 : 500);
  // agg none: one point per row, in the dataset's order (or the sort).
  if (agg === 'none') {
    const yi = ys[0] ?? -1;
    if (yi < 0) throw bad('Choose a y column, or an aggregation.');
    let entries = rows.map((r) => ({label: keyOf(r[xi]) || blank, values: ys.map((i) => r[i])}));
    entries = sortLabels(entries, w.sort, xType, w.kind, (e) => e.values[0]).slice(0, limit);
    return {labels: entries.map((e) => e.label), series: ys.map((i, k) => ({name: ds.columns[i].name, values: entries.map((e) => round(e.values[k]))})), xType, total: rows.length};
  }
  const groups = new Map();
  for (const r of rows) {
    const label = keyOf(r[xi]) || blank;
    let g = groups.get(label);
    if (!g) groups.set(label, g = {label, rows: []});
    g.rows.push(r);
  }
  let series;
  let entries = [...groups.values()];
  if (gi >= 0) {
    // One series per value of groupBy (the 8 biggest), over the first y (or a count).
    const yi = ys[0] ?? -1;
    const totals = new Map();
    for (const r of rows) { const k = keyOf(r[gi]) || blank; totals.set(k, (totals.get(k) ?? 0) + (yi < 0 ? 1 : Math.abs(typeof r[yi] === 'number' ? r[yi] : 0))); }
    const names = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k);
    const value = (e, name) => aggregate(e.rows.filter((r) => (keyOf(r[gi]) || blank) === name), yi, yi < 0 ? 'count' : agg);
    entries = sortLabels(entries, w.sort, xType, w.kind, (e) => aggregate(e.rows, yi, yi < 0 ? 'count' : agg));
    entries = entries.slice(0, limit);
    series = names.map((name) => ({name, values: entries.map((e) => round(value(e, name)))}));
  } else {
    const cols = ys.length ? ys : [-1];
    const valueOf = (e) => aggregate(e.rows, cols[0], cols[0] < 0 ? 'count' : agg);
    entries = sortLabels(entries, w.sort, xType, w.kind, valueOf);
    let other = null;
    if (w.kind === 'pie' && entries.length > limit && (agg === 'sum' || agg === 'count')) other = entries.slice(limit - 1);
    entries = entries.slice(0, other ? limit - 1 : limit);
    series = cols.map((i) => ({name: i < 0 ? 'Count' : (AGG_WORD[agg] && agg !== 'sum' ? AGG_WORD[agg] + ' ' : '') + ds.columns[i].name, values: entries.map((e) => round(aggregate(e.rows, i, i < 0 ? 'count' : agg)))}));
    if (other) {
      entries.push({label: 'Other', rows: other.flatMap((e) => e.rows)});
      series.forEach((s, k) => s.values.push(round(aggregate(entries.at(-1).rows, cols[k], cols[k] < 0 ? 'count' : agg))));
    }
  }
  return {labels: entries.map((e) => e.label), series, xType, total: rows.length};
}

/** A widget's title when it has none: "Revenue by region". */
export function autoTitle(data, w) {
  if (w.kind === 'text') return '';
  const y = w.y?.length ? w.y.join(', ') : 'Rows';
  const what = w.agg === 'count' || !w.y?.length ? (w.kind === 'table' && !w.x ? (data.datasets.find((d) => d.id === w.dataset)?.name ?? 'Table') : 'Count') : w.agg === 'avg' ? 'Average ' + y : y;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  if (w.kind === 'kpi' || (w.kind === 'table' && !w.x)) return cap(what);
  if (w.kind === 'scatter') return cap((w.y?.[0] ?? 'y') + ' vs ' + (w.x || 'x'));
  const t = what + (w.x ? ' by ' + w.x : '') + (w.groupBy ? ' and ' + w.groupBy : '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The result of one widget: what the clients draw. Errors come back as {error}. */
export function computeWidget(data, w) {
  const base = {kind: w.kind, title: w.title || autoTitle(data, w), ...(w.format ? {format: w.format} : {})};
  try {
    if (w.kind === 'text') return {...base, html: textHtml(w.text)};
    const ds = data.datasets.find((d) => d.id === w.dataset);
    if (!ds) throw bad(data.datasets.length ? 'Choose a dataset.' : 'Add a dataset first.');
    if (w.kind === 'kpi') {
      const rows = filteredRows(data, ds, w.filter);
      const yi = w.y[0] ? columnIndex(ds, w.y[0]) : -1;
      const agg = yi < 0 || w.agg === 'none' ? 'count' : w.agg;
      if (yi >= 0 && agg !== 'count' && ds.columns[yi].type !== 'number') throw bad('Column "' + ds.columns[yi].name + '" is not a number: use agg count.');
      const value = round(aggregate(rows, yi, agg));
      const out = {...base, value, display: formatNumber(value, w.format), label: agg === 'count' ? 'Count of rows' : AGG_WORD[agg] + ' ' + ds.columns[yi].name, rows: rows.length};
      // A small trend line when x is a date column.
      if (w.x) {
        const xi = columnIndex(ds, w.x);
        if (ds.columns[xi].type === 'date') {
          const g = new Map();
          for (const r of rows) { const k = keyOf(r[xi]); if (!k) continue; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
          const keys = [...g.keys()].sort().slice(-60);
          out.spark = keys.map((k) => round(aggregate(g.get(k), yi, agg)));
          if (out.spark.length >= 2) {
            const a = out.spark.at(-2), b = out.spark.at(-1);
            if (a) out.change = round((b - a) / Math.abs(a));
          }
        }
      }
      return out;
    }
    if (w.kind === 'scatter') {
      if (!w.x || !w.y[0]) throw bad('A scatter plot needs a numeric x and y column.');
      const xi = columnIndex(ds, w.x), yi = columnIndex(ds, w.y[0]);
      if (ds.columns[xi].type !== 'number' || ds.columns[yi].type !== 'number') throw bad('A scatter plot needs numeric x and y columns.');
      const gi = w.groupBy ? columnIndex(ds, w.groupBy, 'groupBy column') : -1;
      const rows = filteredRows(data, ds, w.filter).filter((r) => typeof r[xi] === 'number' && typeof r[yi] === 'number').slice(0, w.limit ?? 2000);
      const groups = new Map();
      for (const r of rows) { const k = gi < 0 ? ds.columns[yi].name : keyOf(r[gi]) || blank; if (!groups.has(k)) groups.set(k, []); groups.get(k).push([r[xi], r[yi]]); }
      const series = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([name, points]) => ({name, points}));
      return {...base, xLabel: ds.columns[xi].name, yLabel: ds.columns[yi].name, series, total: rows.length};
    }
    if (w.kind === 'table') {
      const rows = filteredRows(data, ds, w.filter);
      const dim = w.x || w.groupBy;
      if (w.agg !== 'none' && dim) {
        const xi = columnIndex(ds, dim);
        const ys = w.y.map((y) => columnIndex(ds, y));
        const g = new Map();
        for (const r of rows) { const k = keyOf(r[xi]) || blank; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
        const cols = ys.length ? ys : [-1];
        const columns = [{name: ds.columns[xi].name, type: ds.columns[xi].type}, ...cols.map((i) => ({name: i < 0 ? 'Count' : (AGG_WORD[w.agg] + ' ' + ds.columns[i].name).trim(), type: 'number'}))];
        let out = [...g.entries()].map(([k, rs]) => [k === blank ? '' : (ds.columns[xi].type === 'number' ? toNumber(k) : k), ...cols.map((i) => round(aggregate(rs, i, i < 0 ? 'count' : w.agg)))]);
        out = sortRows(out, columns, w.sort || '-' + columns[1].name);
        return {...base, columns, rows: out.slice(0, w.limit ?? 1000), total: out.length};
      }
      const idx = (w.y.length ? w.y : ds.columns.map((c) => c.name)).map((y) => columnIndex(ds, y));
      const columns = idx.map((i) => ({name: ds.columns[i].name, type: ds.columns[i].type}));
      let out = rows.map((r) => idx.map((i) => r[i]));
      if (w.sort) out = sortRows(out, columns, w.sort);
      return {...base, columns, rows: out.slice(0, w.limit ?? 1000), total: out.length};
    }
    const r = seriesResult(data, ds, w);
    return {...base, ...r};
  } catch (error) {
    return {...base, error: error?.message ?? String(error)};
  }
}

function sortRows(rows, columns, sort) {
  const desc = sort.startsWith('-');
  const name = sort.replace(/^-/, '');
  let i = columns.findIndex((c) => c.name === name);
  if (i < 0 && (name === 'x' || name === 'y')) i = name === 'x' ? 0 : Math.min(1, columns.length - 1);
  if (i < 0) return rows;
  const num = columns[i].type === 'number';
  const cmp = (a, b) => {
    const x = a[i], y = b[i];
    if (x === null || x === '') return 1;
    if (y === null || y === '') return -1;
    const c = num ? x - y : String(x).localeCompare(String(y));
    return desc ? -c : c;
  };
  return rows.slice().sort(cmp);
}

/** Every widget's result, by widget id. */
export const computeAll = (data) => Object.fromEntries(data.widgets.map((w) => [w.id, computeWidget(data, w)]));

/** A text widget's Markdown subset (headings, lists, bold, italic, code, links, tables) as HTML. */
export function textHtml(md) {
  try {
    return blocksHtml(mdBlocks(String(md ?? '')).filter((b) => b.t !== 'image' && b.t !== 'chart'));
  } catch {
    return '<p>' + esc(md) + '</p>';
  }
}

// ---------------------------------------------------------------- the ops

const datasetOf = (data, ref, what = 'dataset') => {
  const r = String(ref ?? '');
  const ds = data.datasets.find((d) => d.id === r) ?? data.datasets.find((d) => d.name.toLowerCase() === r.toLowerCase()) ?? (!r && data.datasets.length === 1 ? data.datasets[0] : null);
  if (!ds) throw bad('No ' + what + ' "' + r + '". Datasets: ' + (data.datasets.map((d) => d.id + ' (' + d.name + ')').join(', ') || 'none') + '.');
  return ds;
};
const widgetAt = (data, id) => {
  const at = data.widgets.findIndex((w) => w.id === id);
  if (at < 0) throw bad('No widget "' + id + '". Read the dashboard again (action read) for the widget ids.');
  return at;
};
const blockOf = (list, id, what) => {
  const x = list.find((y) => y.id === id);
  if (!x) throw bad('No ' + what + ' "' + id + '". Read the dashboard again (action read) for the ' + what + ' ids.');
  return x;
};
const WIDGET_FIELDS = ['kind', 'title', 'dataset', 'x', 'y', 'agg', 'groupBy', 'filter', 'sort', 'limit', 'format', 'w', 'h', 'text'];
const fieldsOf = (op) => Object.fromEntries(WIDGET_FIELDS.filter((k) => op[k] !== undefined).map((k) => [k, op[k]]));

/** A dataset made from {name, csv | rows, columns}. */
export function datasetFrom(input) {
  const t = tableFrom(input);
  return cleanDataset({name: input?.name || 'Dataset', ...t});
}

/**
 * The changes to a dashboard, by the agent (the `dashboard` tool) or the person (the editor),
 * in order: add_dataset {name, csv|rows, columns?}, replace_rows {dataset, csv|rows},
 * append_rows {dataset, csv|rows}, rename_dataset {dataset, name}, delete_dataset {dataset},
 * set_column_type {dataset, column, type}, add_widget {kind, title, dataset, x, y, ..., after?},
 * update_widget {widget, ...fields}, delete_widget {widget}, move_widget {widget, to (index)},
 * set_filters {filters: [{dataset, column, values}]}, and for the layouts: set_format {layout},
 * set_intro {text}, add_section {section?, heading, text, widgets, after?}, update_section,
 * delete_section, move_section {section, to}, add_step {step?, heading, text, widget, after?},
 * update_step, delete_step, move_step {step, to}, set_short {headline, takeaway, widget, source}.
 * add_widget takes `widget` (an id of your choosing, to refer to it in the same ops), and
 * `section` or `step` to place it there at once. Returns the ids it touched.
 * Person edits (`person`) drop an op on a widget someone else deleted instead of failing.
 */
export function applyOps(data, ops, {person = false} = {}) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw bad('Send 1 to 200 ops.');
  const touched = [];
  ops.forEach((op, k) => {
    try {
      if (!op || typeof op !== 'object') throw bad('each op is an object.');
      const kind = op.op;
      if (kind === 'add_dataset') {
        if (data.datasets.length >= MAX_DATASETS) throw bad('a dashboard holds at most ' + MAX_DATASETS + ' datasets.');
        const ds = datasetFrom(op);
        data.datasets.push(ds);
        touched.push(ds.id);
      } else if (kind === 'replace_rows' || kind === 'append_rows') {
        const ds = datasetOf(data, op.dataset);
        if (kind === 'replace_rows') {
          const t = tableFrom(op);
          ds.columns = t.columns; ds.rows = t.rows;
        } else {
          const objects = Array.isArray(op.rows) && op.rows.every((r) => r && typeof r === 'object' && !Array.isArray(r));
          let add;
          if (objects) add = op.rows.map((r) => ds.columns.map((c) => coerce(r[c.name], c.type)));
          else {
            const raw = typeof op.csv === 'string' ? parseCsv(op.csv) : Array.isArray(op.rows) ? op.rows.map((r) => Array.isArray(r) ? r : [r]) : [];
            const head = raw[0]?.map((x) => String(x).trim().toLowerCase());
            const isHead = head && ds.columns.every((c) => head.includes(c.name.toLowerCase()));
            const order = isHead ? ds.columns.map((c) => head.indexOf(c.name.toLowerCase())) : ds.columns.map((_c, i) => i);
            add = (isHead ? raw.slice(1) : raw).map((r) => ds.columns.map((c, i) => coerce(r[order[i]], c.type)));
          }
          if (ds.rows.length + add.length > MAX_ROWS) throw bad('a dataset holds at most ' + MAX_ROWS + ' rows.');
          ds.rows.push(...add);
        }
        touched.push(ds.id);
      } else if (kind === 'rename_dataset') {
        const ds = datasetOf(data, op.dataset);
        ds.name = oneLine(op.name, 80) || ds.name;
        touched.push(ds.id);
      } else if (kind === 'delete_dataset') {
        let ds;
        try { ds = datasetOf(data, op.dataset); } catch (e) { if (person) return; throw e; }
        data.datasets = data.datasets.filter((d) => d !== ds);
        data.filters = data.filters.filter((f) => f.dataset !== ds.id);
      } else if (kind === 'set_column_type') {
        const ds = datasetOf(data, op.dataset);
        const i = columnIndex(ds, op.column);
        if (!COLUMN_TYPES.includes(op.type)) throw bad('type must be number, text or date.');
        const old = ds.columns[i].type;
        ds.columns[i].type = op.type;
        for (const r of ds.rows) r[i] = coerce(old === 'number' && r[i] !== null ? String(r[i]) : r[i], op.type);
        touched.push(ds.id);
      } else if (kind === 'add_widget') {
        if (data.widgets.length >= MAX_WIDGETS) throw bad('a dashboard holds at most ' + MAX_WIDGETS + ' widgets.');
        const fields = fieldsOf(op);
        if (op.widget && typeof op.widget === 'string' && ID.test(op.widget) && !data.widgets.some((w) => w.id === op.widget)) fields.id = op.widget;
        if (fields.dataset) fields.dataset = datasetOf(data, fields.dataset).id;
        const w = cleanWidget(fields, data);
        const after = op.after ? data.widgets.findIndex((x) => x.id === op.after) : -1;
        if (after >= 0) data.widgets.splice(after + 1, 0, w); else data.widgets.push(w);
        if (op.section) { const sec = blockOf(data.sections, op.section, 'section'); if (sec.widgets.length < 6) sec.widgets.push(w.id); }
        if (op.step) blockOf(data.steps, op.step, 'step').widget = w.id;
        if (data.layout === 'short' && data.short && !data.short.widget) data.short.widget = w.id;
        touched.push(w.id);
      } else if (kind === 'update_widget') {
        let at;
        try { at = widgetAt(data, op.widget); } catch (e) { if (person) return; throw e; }
        const fields = fieldsOf(op);
        if (fields.dataset) fields.dataset = datasetOf(data, fields.dataset).id;
        data.widgets[at] = cleanWidget({...data.widgets[at], ...fields}, data, data.widgets[at].id);
        touched.push(data.widgets[at].id);
      } else if (kind === 'delete_widget') {
        let at;
        try { at = widgetAt(data, op.widget); } catch (e) { if (person) return; throw e; }
        const [gone] = data.widgets.splice(at, 1);
        for (const sec of data.sections) sec.widgets = sec.widgets.filter((x) => x !== gone.id);
        for (const st of data.steps) if (st.widget === gone.id) st.widget = '';
        if (data.short?.widget === gone.id) data.short.widget = '';
      } else if (kind === 'move_widget') {
        let at;
        try { at = widgetAt(data, op.widget); } catch (e) { if (person) return; throw e; }
        const [w] = data.widgets.splice(at, 1);
        const to = clampInt(op.to, 0, data.widgets.length, data.widgets.length);
        data.widgets.splice(to, 0, w);
        touched.push(w.id);
      } else if (kind === 'set_filters') {
        if (!Array.isArray(op.filters)) throw bad('filters is a list of {dataset, column, values}.');
        data.filters = op.filters.slice(0, MAX_FILTERS).map((f) => {
          const g = cleanGlobalFilter(f, data);
          if (g) columnIndex(datasetOf(data, g.dataset), g.column);
          return g;
        }).filter(Boolean);
      } else if (kind === 'set_format') {
        const layout = LAYOUTS.includes(op.layout) ? op.layout : LAYOUTS.includes(op.format) ? op.format : null;
        if (!layout) throw bad('layout must be dashboard, analysis, scrolly or short.');
        data.layout = layout;
        if (layout === 'short' && !data.short) data.short = cleanShort({widget: data.widgets.find((w) => w.kind !== 'text' && w.kind !== 'table')?.id}, data);
      } else if (kind === 'set_intro') {
        data.intro = String(op.text ?? '').slice(0, 8000);
      } else if (kind === 'add_section' || kind === 'add_step') {
        const list = kind === 'add_section' ? data.sections : data.steps;
        if (list.length >= MAX_SECTIONS) throw bad('at most ' + MAX_SECTIONS + ' ' + (kind === 'add_section' ? 'sections' : 'steps') + '.');
        const wanted = kind === 'add_section' ? op.section : op.step;
        const keep = typeof wanted === 'string' && ID.test(wanted) && !list.some((x) => x.id === wanted) ? wanted : undefined;
        const x = kind === 'add_section' ? cleanSection({heading: op.heading, text: op.text, widgets: op.widgets}, data, keep) : cleanStep({heading: op.heading, text: op.text, widget: op.widget}, data, keep);
        const after = op.after ? list.findIndex((y) => y.id === op.after) : -1;
        if (after >= 0) list.splice(after + 1, 0, x); else list.push(x);
        touched.push(x.id);
      } else if (kind === 'update_section' || kind === 'update_step') {
        const sec = kind === 'update_section';
        let x;
        try { x = blockOf(sec ? data.sections : data.steps, sec ? op.section : op.step, sec ? 'section' : 'step'); } catch (e) { if (person) return; throw e; }
        if (op.heading !== undefined) x.heading = oneLine(op.heading, 160);
        if (op.text !== undefined) x.text = String(op.text ?? '').slice(0, sec ? 8000 : 4000);
        if (sec && op.widgets !== undefined) x.widgets = idsOf(op.widgets, data);
        if (!sec && op.widget !== undefined) x.widget = widgetRef(op.widget, data);
        touched.push(x.id);
      } else if (kind === 'delete_section' || kind === 'delete_step') {
        const sec = kind === 'delete_section';
        const list = sec ? data.sections : data.steps;
        let x;
        try { x = blockOf(list, sec ? op.section : op.step, sec ? 'section' : 'step'); } catch (e) { if (person) return; throw e; }
        list.splice(list.indexOf(x), 1);
      } else if (kind === 'move_section' || kind === 'move_step') {
        const sec = kind === 'move_section';
        const list = sec ? data.sections : data.steps;
        let x;
        try { x = blockOf(list, sec ? op.section : op.step, sec ? 'section' : 'step'); } catch (e) { if (person) return; throw e; }
        list.splice(list.indexOf(x), 1);
        list.splice(clampInt(op.to, 0, list.length, list.length), 0, x);
        touched.push(x.id);
      } else if (kind === 'set_short') {
        const cur = data.short ?? cleanShort({}, data);
        const next = {...cur};
        for (const k of ['headline', 'takeaway', 'widget', 'source']) if (op[k] !== undefined) next[k] = op[k];
        if (op.widget !== undefined && op.widget && !data.widgets.some((w) => w.id === op.widget)) throw bad('No widget "' + op.widget + '".');
        data.short = cleanShort(next, data);
      } else throw bad('op must be add_dataset, replace_rows, append_rows, rename_dataset, delete_dataset, set_column_type, add_widget, update_widget, delete_widget, move_widget, set_filters, set_format, set_intro, add_section, update_section, delete_section, move_section, add_step, update_step, delete_step, move_step or set_short.');
    } catch (error) {
      throw bad('Op ' + (k + 1) + ': ' + error.message);
    }
  });
  return touched;
}

/** For the agent: an ad-hoc computation (the `query` action). */
export function query(data, {dataset, groupBy, agg = 'sum', y, filter, sort, limit} = {}) {
  const ds = datasetOf(data, dataset);
  const f = (Array.isArray(filter) ? filter : []).map(cleanFilter).filter(Boolean);
  const rows = filteredRows(data, ds, f);
  const ys = colsOf(y).map((c) => columnIndex(ds, c));
  const a = AGGS.includes(agg) && agg !== 'none' ? agg : 'sum';
  if (groupBy) {
    const gi = columnIndex(ds, groupBy, 'groupBy column');
    const g = new Map();
    for (const r of rows) { const k = keyOf(r[gi]) || blank; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
    const cols = ys.length ? ys : [-1];
    const names = cols.map((i) => i < 0 ? 'count' : a + '(' + ds.columns[i].name + ')');
    let out = [...g.entries()].map(([k, rs]) => ({[ds.columns[gi].name]: k, rows: rs.length, ...Object.fromEntries(cols.map((i, n) => [names[n], round(aggregate(rs, i, i < 0 ? 'count' : a))]))}));
    const key = String(sort || '-' + names[0]);
    const by = key.replace(/^-/, '');
    const field = names.includes(by) ? by : by === ds.columns[gi].name ? by : names[0];
    out.sort((p, q) => { const x = p[field], z = q[field]; const c = typeof x === 'number' && typeof z === 'number' ? x - z : String(x).localeCompare(String(z)); return key.startsWith('-') ? -c : c; });
    const total = out.length;
    out = out.slice(0, clampInt(limit, 1, 500, 50));
    return {dataset: ds.name, rows: rows.length, groups: total, result: out};
  }
  const cols = ys.length ? ys : ds.columns.map((c, i) => c.type === 'number' ? i : -1).filter((i) => i >= 0);
  const stats = Object.fromEntries(cols.map((i) => [ds.columns[i].name, {count: rows.filter((r) => typeof r[i] === 'number').length, sum: round(aggregate(rows, i, 'sum')), avg: round(aggregate(rows, i, 'avg')), min: round(aggregate(rows, i, 'min')), max: round(aggregate(rows, i, 'max'))}]));
  return {dataset: ds.name, rows: rows.length, stats};
}

// ---------------------------------------------------------------- drawing

const PALETTE = ['#3b6fd8', '#e07a2e', '#2f9e6e', '#c2417a', '#7a5af5', '#c9a227', '#3aa6b9', '#8a8f98'];
export const COLORS = PALETTE;
const tick = (v) => formatNumber(v, 'compact');
const cut = (s, n) => { const t = String(s); return t.length > n ? t.slice(0, n - 1) + '\u2026' : t; };
const svgOpen = (w, h, label) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + esc(label || 'Chart') + '" font-family="-apple-system,Segoe UI,sans-serif" preserveAspectRatio="xMidYMid meet">';

/** Rounded tick steps for an axis from lo to hi. */
function niceTicks(lo, hi, count = 5) {
  if (lo === hi) { hi = lo + 1; lo = Math.min(0, lo); }
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = start; v <= end + step / 2 && out.length < 12; v += step) out.push(Math.round(v / step) * step);
  return out;
}

/** A widget's chart result as SVG: the editor on the web, the page and the share link draw this. */
export function widgetSvg(r, {width = 600, height = 280, palette = PALETTE} = {}) {
  const pal = palette?.length ? palette : PALETTE;
  if (!r || r.error) return '';
  if (r.kind === 'pie') {
    const values = (r.series?.[0]?.values ?? []).map((v) => Math.max(0, v ?? 0));
    const total = values.reduce((a, b) => a + b, 0);
    if (!total) return svgOpen(width, height, 'Pie chart') + '<text x="' + width / 2 + '" y="' + height / 2 + '" text-anchor="middle" font-size="13" fill="currentColor" fill-opacity=".55">No data</text></svg>';
    const rad = Math.min(height / 2 - 12, width * 0.24), cx = 16 + rad, cy = height / 2, inner = rad * 0.55;
    let angle = -Math.PI / 2;
    const p = (a, rr) => (cx + rr * Math.cos(a)).toFixed(1) + ' ' + (cy + rr * Math.sin(a)).toFixed(1);
    const slices = values.map((v, i) => {
      if (!v) return '';
      if (v === total) {
        const ring = (rr) => 'M ' + (cx - rr) + ' ' + cy + ' a ' + rr + ' ' + rr + ' 0 1 0 ' + 2 * rr + ' 0 a ' + rr + ' ' + rr + ' 0 1 0 ' + -2 * rr + ' 0 ';
        return '<path d="' + ring(rad) + ring(inner) + '" fill-rule="evenodd" fill="' + pal[i % pal.length] + '"><title>' + esc(r.labels[i]) + ': ' + esc(formatNumber(v, r.format)) + ' (100%)</title></path>';
      }
      const a2 = angle + (v / total) * Math.PI * 2;
      const large = a2 - angle > Math.PI ? 1 : 0;
      const d = 'M ' + p(angle, rad) + ' A ' + rad + ' ' + rad + ' 0 ' + large + ' 1 ' + p(a2, rad) + ' L ' + p(a2, inner) + ' A ' + inner + ' ' + inner + ' 0 ' + large + ' 0 ' + p(angle, inner) + ' Z';
      angle = a2;
      return '<path d="' + d + '" fill="' + pal[i % pal.length] + '" stroke="#fff" stroke-width="1.5"><title>' + esc(r.labels[i]) + ': ' + esc(formatNumber(v, r.format)) + ' (' + Math.round((v / total) * 100) + '%)</title></path>';
    }).join('');
    const rows = Math.max(1, Math.floor((height - 16) / 20));
    const keys = r.labels.slice(0, rows).map((l, i) => '<g transform="translate(' + (cx + rad + 24) + ',' + (cy - Math.min(rows, r.labels.length) * 10 + i * 20 + 4) + ')"><rect width="10" height="10" rx="2" fill="' + pal[i % pal.length] + '"/><text x="16" y="9.5" font-size="12" fill="currentColor">' + esc(cut(l, 22)) + ' <tspan fill-opacity=".6">' + Math.round((values[i] / total) * 100) + '%</tspan></text></g>').join('');
    return svgOpen(width, height, 'Pie chart') + slices + '<text x="' + cx + '" y="' + (cy + 5) + '" text-anchor="middle" font-size="14" font-weight="600" fill="currentColor">' + esc(formatNumber(total, r.format === 'percent' ? 'auto' : r.format)) + '</text>' + keys + '</svg>';
  }
  const legend = (r.series?.length ?? 0) > 1;
  const top = 10, left = 46, right = width - 12, bottom = height - (legend ? 42 : 24);
  if (r.kind === 'scatter') {
    const pts = r.series.flatMap((s) => s.points);
    if (!pts.length) return svgOpen(width, height, 'Scatter plot') + '<text x="' + width / 2 + '" y="' + height / 2 + '" text-anchor="middle" font-size="13" fill="currentColor" fill-opacity=".55">No data</text></svg>';
    const xt = niceTicks(Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0])));
    const yt = niceTicks(Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[1])));
    const X = (v) => left + ((v - xt[0]) / (xt.at(-1) - xt[0] || 1)) * (right - left);
    const Y = (v) => bottom - ((v - yt[0]) / (yt.at(-1) - yt[0] || 1)) * (bottom - top);
    let out = svgOpen(width, height, 'Scatter plot');
    out += yt.map((v) => '<line x1="' + left + '" x2="' + right + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="currentColor" stroke-opacity=".1"/><text x="' + (left - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".6">' + esc(tick(v)) + '</text>').join('');
    out += xt.map((v) => '<text x="' + X(v).toFixed(1) + '" y="' + (bottom + 14) + '" font-size="10" text-anchor="middle" fill="currentColor" fill-opacity=".6">' + esc(tick(v)) + '</text>').join('');
    r.series.forEach((s, k) => { out += s.points.map((q) => '<circle cx="' + X(q[0]).toFixed(1) + '" cy="' + Y(q[1]).toFixed(1) + '" r="3.2" fill="' + pal[k % pal.length] + '" fill-opacity=".75"><title>' + esc(s.name) + ': ' + esc(tick(q[0])) + ', ' + esc(tick(q[1])) + '</title></circle>').join(''); });
    if (legend) out += r.series.map((s, k) => '<g transform="translate(' + (left + k * 120) + ',' + (height - 10) + ')"><circle cx="5" cy="-4" r="4" fill="' + pal[k % pal.length] + '"/><text x="13" font-size="11" fill="currentColor">' + esc(cut(s.name, 14)) + '</text></g>').join('');
    return out + '</svg>';
  }
  const labels = r.labels ?? [];
  const all = (r.series ?? []).flatMap((s) => s.values).filter((v) => v !== null);
  if (!labels.length || !all.length) return svgOpen(width, height, 'Chart') + '<text x="' + width / 2 + '" y="' + height / 2 + '" text-anchor="middle" font-size="13" fill="currentColor" fill-opacity=".55">No data</text></svg>';
  const yt = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = yt[0], hi = yt.at(-1);
  const Y = (v) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
  const n = labels.length;
  const step = (right - left) / n;
  let out = svgOpen(width, height, 'Chart');
  out += yt.map((v) => '<line x1="' + left + '" x2="' + right + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="currentColor" stroke-opacity="' + (v === 0 ? '.3' : '.1') + '"/><text x="' + (left - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".6">' + esc(tick(v)) + '</text>').join('');
  const room = Math.max(1, Math.floor((right - left) / 70));
  const every = Math.ceil(n / room);
  out += labels.map((l, i) => i % every ? '' : '<text x="' + (left + step * (i + 0.5)).toFixed(1) + '" y="' + (bottom + 14) + '" font-size="10" text-anchor="middle" fill="currentColor" fill-opacity=".65">' + esc(cut(l, Math.max(6, Math.floor(step * every / 6.5)))) + '</text>').join('');
  if (r.kind === 'bar') {
    const k = r.series.length;
    const bw = (step * 0.74) / k;
    r.series.forEach((s, j) => { s.values.forEach((v, i) => { if (v === null) return; const x = left + step * i + step * 0.13 + bw * j; const y0 = Y(Math.max(0, v)), y1 = Y(Math.min(0, v)); out += '<rect x="' + x.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + Math.max(1, bw - 1.5).toFixed(1) + '" height="' + Math.max(0.5, y1 - y0).toFixed(1) + '" rx="2" fill="' + pal[j % pal.length] + '"><title>' + esc((k > 1 ? s.name + ', ' : '') + labels[i]) + ': ' + esc(formatNumber(v, r.format)) + '</title></rect>'; }); });
  } else {
    r.series.forEach((s, j) => {
      const c = pal[j % pal.length];
      const pts = s.values.map((v, i) => v === null ? null : [left + step * (i + 0.5), Y(v)]).filter(Boolean);
      if (!pts.length) return;
      const line = pts.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');
      if (r.kind === 'area') out += '<polygon points="' + pts[0][0].toFixed(1) + ',' + Y(Math.max(lo, 0)).toFixed(1) + ' ' + line + ' ' + pts.at(-1)[0].toFixed(1) + ',' + Y(Math.max(lo, 0)).toFixed(1) + '" fill="' + c + '" fill-opacity=".16"/>';
      out += '<polyline points="' + line + '" fill="none" stroke="' + c + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      if (n <= 60) out += s.values.map((v, i) => v === null ? '' : '<circle cx="' + (left + step * (i + 0.5)).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="' + (n <= 24 ? 3 : 2) + '" fill="' + c + '"><title>' + esc((r.series.length > 1 ? s.name + ', ' : '') + labels[i]) + ': ' + esc(formatNumber(v, r.format)) + '</title></circle>').join('');
    });
  }
  if (legend) out += r.series.map((s, k) => '<g transform="translate(' + (left + k * 124) + ',' + (height - 10) + ')"><rect y="-9" width="10" height="10" rx="2" fill="' + pal[k % pal.length] + '"/><text x="15" font-size="11" fill="currentColor">' + esc(cut(s.name, 16)) + '</text></g>').join('');
  return out + '</svg>';
}

/** The SVG of each chart widget, sized by its grid cell. */
export const svgsOf = (data, results, palette = paletteOf(data.theme)) => Object.fromEntries(data.widgets.filter((w) => CHART_KINDS.includes(w.kind)).map((w) => [w.id, widgetSvg(results[w.id], {width: 300 * w.w, height: Math.max(170, 150 * w.h + 10), palette})]));
const CHART_KINDS = ['bar', 'line', 'area', 'pie', 'scatter'];

/**
 * The chart colours of a theme: its primary, secondary and accent first, then the default
 * palette for further series (skipping colours too close to the theme's background).
 */
export function paletteOf(theme) {
  const c = theme?.colors;
  if (!c) return PALETTE;
  const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const far = (x, y) => !y || rgb(x).reduce((sum, v, i) => sum + Math.abs(v - rgb(y)[i]), 0) > 90;
  const mine = [c.primary, c.secondary, c.accent].filter((x) => x && far(x, c.background));
  return [...new Set([...mine, ...PALETTE])].slice(0, 8);
}

const PAGE_CSS = ':root{color-scheme:light dark}body{margin:0;padding:36px clamp(14px,4vw,48px) 60px;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#f6f5f2}'
  + 'h1{font:500 28px/1.2 ui-serif,Georgia,serif;margin:0 0 6px}.meta{color:#6b6b6b;font-size:12.5px;margin-bottom:16px}.chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px}.chip{border:1px solid #dcdad3;border-radius:999px;padding:3px 10px;font-size:12px;background:#fff}'
  + '.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.card{background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:12px 14px;overflow:hidden;min-width:0}.card h2{font-size:13px;font-weight:600;margin:0 0 8px;color:#3a3a3a}'
  + '.kpi{font:600 32px/1.1 -apple-system,sans-serif;letter-spacing:-.5px}.sub{font-size:12px;color:#6b6b6b;margin-top:4px}.up{color:#2f9e6e}.down{color:#c0392b}svg{width:100%;height:auto;display:block;color:#1f1f1f}.err{color:#c0392b;font-size:12.5px}'
  + 'table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #eceae4;white-space:nowrap}th{font-weight:600;color:#555}td.n{text-align:right;font-variant-numeric:tabular-nums}.tw{overflow:auto;max-height:420px}'
  + '.text p{margin:.3em 0}.text h1,.text h2,.text h3{font-family:ui-serif,Georgia,serif;font-weight:500;margin:.4em 0}'
  + '@media (max-width:820px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.card{grid-column:span 2!important}.card.k{grid-column:span 1!important}}'
  + '@media (prefers-color-scheme:dark){body{background:#1a1a1a;color:#e6e6e6}.card,.chip{background:#232323;border-color:#363636}.card h2{color:#ccc}svg{color:#e6e6e6}th,td{border-color:#333}th{color:#bbb}}';

/** A widget's body as static HTML (page, share link). */
export function widgetHtml(w, r, {width, height, palette} = {}) {
  if (!r) return '';
  if (r.error) return '<div class="err">' + esc(r.error) + '</div>';
  if (r.kind === 'text') return '<div class="text">' + r.html + '</div>';
  if (r.kind === 'kpi') {
    const ch = typeof r.change === 'number' ? ' <span class="' + (r.change >= 0 ? 'up' : 'down') + '">' + (r.change >= 0 ? '+' : '') + Math.round(r.change * 1000) / 10 + '%</span>' : '';
    return '<div class="kpi">' + esc(r.display) + '</div><div class="sub">' + esc(r.label) + ch + '</div>';
  }
  if (r.kind === 'table') {
    const rows = r.rows.slice(0, 200);
    return '<div class="tw"><table><thead><tr>' + r.columns.map((c) => '<th>' + esc(c.name) + '</th>').join('') + '</tr></thead><tbody>'
      + rows.map((row) => '<tr>' + row.map((v, i) => r.columns[i].type === 'number' ? '<td class="n">' + esc(formatNumber(v, i === 0 ? 'auto' : r.format)) + '</td>' : '<td>' + esc(v ?? '') + '</td>').join('') + '</tr>').join('')
      + '</tbody></table></div>' + (r.total > rows.length ? '<div class="sub">' + rows.length + ' of ' + r.total + ' rows</div>' : '');
  }
  return widgetSvg(r, {width: width ?? 300 * w.w, height: height ?? Math.max(170, 150 * w.h + 10), palette});
}

const LAYOUT_CSS = {
  analysis: '.doc{max-width:760px;margin:0 auto}.doc>.text{font-size:16px;line-height:1.65}.sec{margin:34px 0}.sec h2{font:500 22px/1.25 ui-serif,Georgia,serif;margin:0 0 8px}.sec .text{font-size:15.5px;line-height:1.65}'
    + '.fig{margin:18px 0;background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:12px 14px}.fig figcaption{font-size:13px;font-weight:600;color:#3a3a3a;margin-bottom:8px}'
    + '@media (prefers-color-scheme:dark){.fig{background:#232323;border-color:#363636}.fig figcaption{color:#ccc}}',
  scrolly: 'body{padding:0}.hero{max-width:760px;margin:0 auto;padding:56px 20px 24px}.hero .text{font-size:16px;line-height:1.65}'
    + '.scrolly{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:36px;max-width:1240px;margin:0 auto;padding:0 20px 30vh}'
    + '.step{min-height:85vh;display:flex;align-items:center}.box{flex:1;min-width:0;background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:18px 20px;opacity:.45;transition:opacity .3s;box-shadow:0 4px 18px rgba(0,0,0,.05)}.step.on .box{opacity:1}'
    + '.box h2{font:500 20px/1.3 ui-serif,Georgia,serif;margin:0 0 6px}.box .text{font-size:15px;line-height:1.6}'
    + '.stick{position:sticky;top:0;height:100vh;display:flex;align-items:center}.figs{position:relative;width:100%;min-height:60vh}'
    + '.sfig{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);margin:0;opacity:0;transition:opacity .45s;background:#fff;border:1px solid #e4e2dc;border-radius:12px;padding:14px}.sfig.on{opacity:1}.sfig figcaption,.inline figcaption{font-size:13px;font-weight:600;margin-bottom:8px}'
    + '.inline{display:none;margin-top:12px}html:not(.js) .stick{display:none}html:not(.js) .inline{display:block}html:not(.js) .scrolly{grid-template-columns:1fr}html:not(.js) .box{opacity:1}'
    + '@media (max-width:820px){.scrolly{grid-template-columns:1fr}.stick{display:none}.inline{display:block}.box{opacity:1}.step{min-height:0;margin:18px 0}}'
    + '@media (prefers-color-scheme:dark){.box,.sfig{background:#232323;border-color:#363636}}',
  short: 'body{display:flex;justify-content:center;padding:24px 14px}.short{width:min(1080px,calc(100vw - 28px));aspect-ratio:1080/1350;container-type:inline-size;box-sizing:border-box;background:#fff;color:#1f1f1f;border-radius:18px;box-shadow:0 10px 40px rgba(0,0,0,.12);padding:6cqw 6cqw 5cqw;display:flex;flex-direction:column;overflow:hidden;border-top:1.6cqw solid var(--accent,#3b6fd8)}'
    + '.short h1{font:600 6.6cqw/1.12 ui-serif,Georgia,serif;margin:0 0 3cqw;letter-spacing:-.02em}.short .chart{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}.short .chart svg{max-height:100%;color:#1f1f1f}'
    + '.short .kpi{font-size:18cqw}.short .sub{font-size:3cqw}.short .take{font-size:3.9cqw;line-height:1.35;margin:3cqw 0 2cqw;font-weight:500}.short .src{font-size:2.4cqw;color:#6b6b6b}',
};

/** The CSS a theme (the artifact's design system) adds to a page. */
function themeCss(theme) {
  const c = theme?.colors ?? {}, f = theme?.fonts ?? {};
  let css = '';
  if (c.background || c.text) css += ':root{color-scheme:light}body{' + (c.background ? 'background:' + c.background + ';' : '') + (c.text ? 'color:' + c.text + ';' : '') + '}svg{color:' + (c.text || '#1f1f1f') + '}';
  if (f.body) css += 'body{font-family:' + f.body + '}';
  if (f.heading) css += 'h1,h2,.sec h2,.box h2,.short h1{font-family:' + f.heading + '}';
  if (c.primary) css += ':root{--accent:' + c.primary + '}';
  if (c.muted) css += '.meta,.sub,.src{color:' + c.muted + '}';
  return css;
}
const pageHead = (title, css) => '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + css + '</style></head><body>';
const whenOf = (date) => date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
const metaLine = (data, date) => [whenOf(date), data.datasets.map((d) => d.name + ' (' + d.rows.length + ' rows)').join(', ')].filter(Boolean).map(esc).join(' \u00b7 ');

/** A widget as a figure of a long-form page, with its title as the caption. */
function figureHtml(w, r, palette, cls = 'fig', extra = '') {
  if (!w || !r) return '';
  return '<figure class="' + cls + '"' + extra + '>' + (r.title ? '<figcaption>' + esc(r.title) + '</figcaption>' : '') + widgetHtml(w, r, {width: 720, height: 340, palette}) + '</figure>';
}

/** The data as a page of its own, in its layout (dashboard when none was chosen). */
export function dataPage(data, {title = 'Untitled dashboard', date = ''} = {}) {
  const results = computeAll(data);
  const palette = paletteOf(data.theme);
  const layout = data.layout || 'dashboard';
  const byId = new Map(data.widgets.map((w) => [w.id, w]));
  const css = PAGE_CSS + (LAYOUT_CSS[layout] ?? '') + themeCss(data.theme);
  if (layout === 'analysis') {
    const sections = data.sections.length ? data.sections : [{heading: '', text: '', widgets: data.widgets.map((w) => w.id)}];
    const body = sections.map((sec) => '<section class="sec">' + (sec.heading ? '<h2>' + esc(sec.heading) + '</h2>' : '') + (sec.text ? '<div class="text">' + textHtml(sec.text) + '</div>' : '')
      + sec.widgets.map((id) => figureHtml(byId.get(id), results[id], palette)).join('') + '</section>').join('');
    return pageHead(title, css) + '<article class="doc"><h1>' + esc(title) + '</h1><div class="meta">' + metaLine(data, date) + '</div>'
      + (data.intro ? '<div class="text">' + textHtml(data.intro) + '</div>' : '') + body + '</article></body></html>';
  }
  if (layout === 'scrolly') {
    // Each step shows its chart, or the last chart before it; the inline script switches the
    // sticky chart as the steps scroll by (without scripts, the charts sit inside the steps).
    let current = '';
    const steps = data.steps.map((st) => { if (st.widget) current = st.widget; return {...st, shown: current}; });
    const shownIds = [...new Set(steps.map((st) => st.shown).filter(Boolean))];
    const first = shownIds[0] ?? '';
    const figs = shownIds.map((id) => figureHtml(byId.get(id), results[id], palette, 'sfig' + (id === first ? ' on' : ''), ' data-w="' + esc(id) + '"')).join('');
    const stepsHtml = steps.map((st, i) => '<section class="step' + (i === 0 ? ' on' : '') + '" data-w="' + esc(st.shown) + '"><div class="box">' + (st.heading ? '<h2>' + esc(st.heading) + '</h2>' : '') + (st.text ? '<div class="text">' + textHtml(st.text) + '</div>' : '')
      + (st.widget ? '<div class="inline">' + figureHtml(byId.get(st.widget), results[st.widget], palette, 'fig') + '</div>' : '') + '</div></section>').join('');
    const script = '<script>(function(){var steps=document.querySelectorAll(".step"),figs=document.querySelectorAll(".sfig");'
      + 'function show(w){for(var i=0;i<figs.length;i++)figs[i].classList.toggle("on",figs[i].getAttribute("data-w")===w);}'
      + 'if(!("IntersectionObserver" in window))return;var io=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;'
      + 'for(var i=0;i<steps.length;i++)steps[i].classList.remove("on");e.target.classList.add("on");var w=e.target.getAttribute("data-w");if(w)show(w);});},{rootMargin:"-45% 0px -45% 0px"});'
      + 'for(var i=0;i<steps.length;i++)io.observe(steps[i]);})();</script>';
    return pageHead(title, css).replace('</head>', '<script>document.documentElement.className+=" js"</script></head>')
      + '<header class="hero"><h1>' + esc(title) + '</h1><div class="meta">' + metaLine(data, date) + '</div>' + (data.intro ? '<div class="text">' + textHtml(data.intro) + '</div>' : '') + '</header>'
      + (steps.length ? '<div class="scrolly"><div class="steps">' + stepsHtml + '</div><div class="stick"><div class="figs">' + figs + '</div></div></div>' : '<p class="hero">No steps yet.</p>') + script + '</body></html>';
  }
  if (layout === 'short') {
    const sh = data.short ?? {};
    const w = byId.get(sh.widget) ?? data.widgets.find((x) => CHART_KINDS.includes(x.kind) || x.kind === 'kpi');
    const r = w ? results[w.id] : null;
    return pageHead(title, css) + '<div class="short" role="img" aria-label="' + esc(sh.headline || title) + '"><h1>' + esc(sh.headline || title) + '</h1>'
      + '<div class="chart">' + (w && r ? widgetHtml(w, r, {width: 960, height: 760, palette}) : '<p class="sub">No chart yet.</p>') + '</div>'
      + (sh.takeaway ? '<p class="take">' + esc(sh.takeaway) + '</p>' : '') + '<div class="src">' + [sh.source, whenOf(date)].filter(Boolean).map(esc).join(' \u00b7 ') + '</div></div></body></html>';
  }
  const chips = data.filters.map((f) => '<span class="chip">' + esc(f.column) + ': ' + esc(f.values.length ? f.values.join(', ') : 'All') + '</span>').join('');
  const cards = data.widgets.map((w) => '<section class="card' + (w.kind === 'kpi' ? ' k' : '') + '" style="grid-column:span ' + w.w + '">' + (results[w.id]?.title ? '<h2>' + esc(results[w.id].title) + '</h2>' : '') + widgetHtml(w, results[w.id], {palette}) + '</section>').join('');
  return pageHead(title, css) + '<h1>' + esc(title) + '</h1><div class="meta">' + metaLine(data, date) + '</div>'
    + (chips ? '<div class="chips">' + chips + '</div>' : '') + '<div class="grid">' + (cards || '<p>No widgets yet.</p>') + '</div></body></html>';
}

/** For the Artifacts page's card: the first three widgets' results, reduced. */
export function dataPreview(data) {
  const out = [];
  for (let w of data.widgets) {
    if (out.length >= 3) break;
    if (w.kind === 'text') continue;
    const r = computeWidget(data, w);
    if (r.error) continue;
    w = {...w, title: r.title};
    if (r.kind === 'kpi') out.push({kind: 'kpi', title: w.title.slice(0, 40), display: r.display});
    else if (r.kind === 'table') out.push({kind: 'table', title: w.title.slice(0, 40), rows: Math.min(r.total, 99999)});
    else if (r.kind === 'scatter') out.push({kind: 'scatter', title: w.title.slice(0, 40), points: (r.series[0]?.points ?? []).slice(0, 40)});
    else {
      const s = (r.series ?? []).slice(0, 2);
      const n = r.labels.length;
      const every = Math.max(1, Math.ceil(n / 24));
      out.push({kind: r.kind, title: w.title.slice(0, 40), values: s.map((x) => x.values.filter((_v, i) => i % every === 0).map((v) => v ?? 0))});
    }
  }
  return {widgets: out, datasets: data.datasets.length, count: data.widgets.length, ...(data.layout ? {layout: data.layout} : {})};
}

// ---------------------------------------------------------------- files

const MAX_SOURCE = 12_000_000;

/** The tables of a file the person imports: [{name, rows}] (rows: arrays, the header first). */
export async function tablesOfFile(filename, bytes) {
  const base = String(filename).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || 'Data';
  const ext = (/\.([a-z0-9]+)$/i.exec(filename)?.[1] ?? '').toLowerCase();
  if (ext === 'xlsx' || ext === 'xlsm' || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    let readXlsx;
    try { ({readXlsx} = await import('../xlsx.js')); } catch { readXlsx = null; }
    if (typeof readXlsx !== 'function') throw bad('Excel import is not available yet, export as CSV.');
    let sheets;
    try { sheets = await readXlsx(bytes, {values: true}); } catch (e) { throw bad('Could not read the workbook: ' + (e?.message || 'unknown error') + '.'); }
    const full = (sheets ?? []).filter((x) => Array.isArray(x?.rows) && x.rows.some((r) => Array.isArray(r) && r.some((c) => c !== null && c !== undefined && String(c).trim() !== '')));
    return full.map((x) => {
      const rows = x.rows.filter((r) => Array.isArray(r) && r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
      return {name: full.length > 1 ? oneLine(x.name, 80) || base : base, rows: rows.slice(0, MAX_ROWS + 1)};
    });
  }
  if (ext === 'xls') throw bad('Old .xls workbooks are not supported: save it as .xlsx or CSV.');
  const text = bytes.toString('utf8');
  if (ext === 'json') {
    let rows;
    try { rows = JSON.parse(text); } catch { throw bad('This JSON file does not parse.'); }
    if (!Array.isArray(rows)) throw bad('A JSON file must hold a list of rows.');
    return rows.length ? [{name: base, rows}] : [];
  }
  if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) throw bad('This file is not text: import a CSV, TSV or .xlsx file.');
  return parseCsv(text).length > 1 ? [{name: base, csv: text}] : [];
}

// ---------------------------------------------------------------- the kind

const json = (data) => data;

export const DESCRIPTION = 'Data, as Claude\'s Data: a live dashboard built from datasets, which the person edits with you. Use it when the person wants to explore or present data: KPIs, charts, tables. '
  + 'create {title, datasets: [{name, csv} or {name, rows}], widgets} makes one; the person sees it as a card, opens it beside the chat and changes widgets, filters and data. '
  + 'A dataset: csv text with a header row, or rows (a list of objects, or of arrays with the header first); columns are typed number, text or date (YYYY-MM-DD), at most ' + MAX_ROWS + ' rows. '
  + 'A widget: {kind: kpi|bar|line|area|pie|scatter|table|text, title, dataset (id or name), x (the category or date column), y (value columns), agg: sum|avg|count|min|max|none, groupBy (splits into series), filter: [{column, op: eq|ne|gt|gte|lt|lte|contains|in, value}], sort (x, -x, y, -y, or a column name with - for descending), limit, format: auto|integer|decimal|compact|percent (a ratio)|currency or currency:EUR, w (width, 1 to 4 of the 4 grid columns), h (height, 1 to 4), text (Markdown, for text widgets)}. '
  + 'A kpi shows one number (agg over y; count without y; with a date x it gets a trend). A table without agg lists rows (y: the columns to show); with x and agg it groups. '
  + 'read {id} gives the datasets (columns, row counts, first rows), the widgets with their ids, settings and computed results, the global filters and the open comments. Read before you edit: the person may have changed it. '
  + 'edit {id, ops, label}: ops in order: {op: add_dataset, name, csv|rows}, {op: replace_rows|append_rows, dataset, csv|rows}, {op: add_widget, ...widget fields, after?}, {op: update_widget, widget (id), ...fields to change}, {op: delete_widget, widget}, {op: move_widget, widget, to (index from 0)}, {op: set_filters, filters: [{dataset, column, values}]} (filter chips for the whole dashboard; values empty: all). '
  + 'query {id, dataset, groupBy, agg, y, filter, sort, limit} computes numbers (grouped, or count/sum/avg/min/max per column) so you can describe insights accurately: never guess numbers from the first rows. '
  + 'reply {id, comment, text, resolve} answers a comment thread on a widget (the person @mentions you there). Every edit is a version the person can go back to. '
  + 'Data from the person\'s connectors or anything you read elsewhere: put the rows you read in a dataset with {op: add_dataset, name, rows} (or append_rows / replace_rows to refresh one); never invent numbers. '
  + 'Formats (the layout): dashboard (KPIs and charts on the 4-column grid), analysis (a visual analysis: a long-form report read top to bottom, sections of Markdown text with charts in between), '
  + 'scrolly (a scrollyteller: a story told in steps, text on the left and a sticky chart on the right that changes per step), short (a visual short: one striking chart with a headline and a one-line takeaway, 1080x1350 for sharing). '
  + 'Widgets are the pool of charts for every format. Ops for the formats: {op: set_format, layout}, {op: set_intro, text}, {op: add_section, section (an id you choose, optional), heading, text, widgets: [widget ids], after?}, {op: update_section, section, heading?, text?, widgets?}, '
  + '{op: delete_section|move_section, section, to?}, {op: add_step, step (optional id), heading, text, widget (one widget id), after?}, {op: update_step, step, heading?, text?, widget?}, {op: delete_step|move_step, step, to?}, {op: set_short, headline, takeaway, widget, source}. '
  + 'add_widget takes widget (an id you choose, so later ops in the same edit can refer to it) and section or step to place it there. create also takes layout and ops (applied after the widgets). '
  + 'Write short, plain sentences in sections and steps; each step makes one point its chart shows. When the artifact has a design system, charts already use its colours.';

/** The layout blocks, as the agent reads them. */
const layoutOf = (data) => ({layout: data.layout || '', intro: data.intro || '', sections: data.sections, steps: data.steps, short: data.short});

/** What the agent is asked to build when the person picks a format. */
export function buildPrompt(layout) {
  if (layout === 'analysis') return 'Build a visual analysis from its data: a short intro, then 3 to 6 sections, each a heading, a few sentences of findings and the charts that show them (add the widgets, then add_section with their ids).';
  if (layout === 'scrolly') return 'Build a scrollyteller from its data: a short intro, then 4 to 8 steps that tell the story one point at a time, each with the chart that shows its point (add the widgets with ids you choose, then add_step with widget).';
  if (layout === 'short') return 'Build a visual short from its data: the one most striking chart (add it as a widget), a headline that states the finding, a one-line takeaway and the source (set_short).';
  return 'Build a dashboard from its data: 3 or 4 KPIs on top, then the charts and a table that matter most, sized on the 4-column grid.';
}

function resultOf(view, extra = {}) {
  return {artifact: {id: view.id, title: view.title, type: TYPE, version: view.version, versions: view.versions.length, projectName: view.projectName || null, label: view.versions.at(-1)?.label || ''},
    note: 'The person sees this dashboard as a card in the chat and can open it beside the chat. Do not paste its content into your reply; say in a sentence what you made or changed, and the insights worth knowing.', ...extra};
}

/** The agent's view of a widget's result, kept short. */
function briefResult(r) {
  if (!r) return null;
  if (r.error) return {error: r.error};
  if (r.kind === 'text') return null;
  if (r.kind === 'kpi') return {value: r.value, display: r.display, rows: r.rows, ...(r.change !== undefined ? {change: r.change} : {})};
  if (r.kind === 'table') return {columns: r.columns.map((c) => c.name), total: r.total, first: r.rows.slice(0, 5)};
  if (r.kind === 'scatter') return {points: r.total, series: r.series.map((s) => s.name)};
  return {labels: r.labels.slice(0, 20), series: r.series.map((s) => ({name: s.name, values: s.values.slice(0, 20)})), ...(r.labels.length > 20 ? {more: r.labels.length - 20} : {})};
}

export function createKind({service, where, ask, comments, designSystemOf} = {}) {
  // The artifact's design system as the data's theme (null when none or when it cannot be read).
  const themeFor = async (id) => { try { return cleanTheme(designSystemOf ? await designSystemOf(id) : null); } catch { return null; } };
  const store = () => {
    const s = service?.();
    if (!s?.artifacts) throw bad('Artifacts are not available on this harness.', 503);
    return s.artifacts;
  };
  async function load(id, version) {
    const out = await store().bytes(String(id ?? ''), version);
    if (out.artifact.type !== TYPE) throw bad('This artifact is not a dashboard.', 409);
    return {view: out.artifact, data: parseData(out.bytes.toString('utf8')), number: out.number};
  }
  const stampOf = async (view) => view.revision + '.' + (comments ? await comments.stamp(view.id) : '0');
  const full = async (view, data) => {
    const results = computeAll(data);
    const theme = designSystemOf ? await themeFor(view.id) : data.theme;
    return {stamp: await stampOf(view), artifact: view, data, results, svgs: svgsOf(data, results, paletteOf(theme)), palette: paletteOf(theme), theme};
  };
  /** A change by the person (author person, coalesced): fn(data) edits the parsed data. */
  const personEdit = async (id, fn, label = 'Edited by you') => {
    const theme = await themeFor(id);
    let data = null, extra;
    const out = await store().transform(id, (before, v) => {
      if (v.type !== TYPE) throw bad('This artifact is not a dashboard.', 409);
      data = parseData(before);
      extra = fn(data);
      if (designSystemOf) data.theme = theme;
      return dataText(data);
    }, {author: 'person', coalesce: true, label});
    return {view: out.view, data, extra};
  };

  async function create({title, datasets = [], widgets = [], filters = [], layout = '', ops = [], projectId = '', sessionId, author, label}) {
    const data = parseData({});
    if (layout) applyOps(data, [{op: 'set_format', layout}]);
    if (!Array.isArray(datasets)) throw bad('datasets is a list of {name, csv} or {name, rows}.');
    if (datasets.length > MAX_DATASETS) throw bad('At most ' + MAX_DATASETS + ' datasets.');
    datasets.forEach((d, i) => { try { data.datasets.push(datasetFrom(d)); } catch (e) { throw bad('Dataset ' + (i + 1) + ': ' + e.message); } });
    if (Array.isArray(widgets) && widgets.length) applyOps(data, widgets.map((w) => ({...w, op: 'add_widget'})));
    if (Array.isArray(filters) && filters.length) applyOps(data, [{op: 'set_filters', filters}]);
    if (Array.isArray(ops) && ops.length) applyOps(data, ops);
    const view = await store().publish({title: oneLine(title, 160) || 'Untitled dashboard', type: TYPE, content: dataText(data), projectId, sessionId, author, label});
    if (sessionId && comments) await comments.setSession(view.id, sessionId);
    return {view, data};
  }

  // ----------------------------------------------------------------- the tool

  const filterItem = {type: 'array', description: 'Rows to keep: each {column, op, value}.', items: {type: 'object', additionalProperties: false, properties: {
    column: {type: 'string', required: true}, op: {type: 'string', required: true, enum: FILTER_OPS}, value: {type: 'json', description: 'A string or number; a list of them for op in.'},
  }}};
  const widgetProps = {
    kind: {type: 'string', enum: WIDGET_KINDS}, title: {type: 'string'}, dataset: {type: 'string', description: 'A dataset id or name.'},
    x: {type: 'string', description: 'The category or date column.'}, y: {type: 'array', items: {type: 'string'}, description: 'Value columns.'},
    agg: {type: 'string', enum: AGGS}, groupBy: {type: 'string'}, filter: filterItem, sort: {type: 'string'}, limit: {type: 'number'},
    format: {type: 'string', description: 'auto, integer, decimal, compact, percent, currency or currency:EUR.'}, w: {type: 'number', description: '1 to 4 grid columns.'}, h: {type: 'number', description: '1 to 4.'},
    text: {type: 'string', description: 'Markdown, for a text widget.'},
  };
  const rowsProp = {type: 'array', items: {type: 'json'}, description: 'Rows: objects keyed by column, or arrays with the header row first.'};
  const globalFilters = {type: 'array', description: 'set_filters: the filter chips.', items: {type: 'object', additionalProperties: false, properties: {
    dataset: {type: 'string', required: true}, column: {type: 'string', required: true}, values: {type: 'array', items: {type: 'string'}, description: 'Chosen values; empty: all.'},
  }}};

  function tool() {
    return {
      name: TOOL,
      description: DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['create', 'read', 'edit', 'query', 'reply'], required: true},
        id: {type: 'string', description: 'read, edit, query, reply: the dashboard id.'},
        title: {type: 'string', description: 'create: the title (edit: a new title, optional).'},
        layout: {type: 'string', enum: LAYOUTS, description: 'create: the format (default dashboard).'},
        datasets: {type: 'array', description: 'create: the datasets.', items: {type: 'object', additionalProperties: false, properties: {
          name: {type: 'string', required: true}, csv: {type: 'string', description: 'CSV text with a header row.'}, rows: rowsProp,
        }}},
        widgets: {type: 'array', description: 'create: the widgets, in order.', items: {type: 'object', additionalProperties: false, properties: widgetProps}},
        filters: globalFilters,
        ops: {type: 'array', description: 'edit: the changes, in order.', items: {type: 'object', additionalProperties: false, properties: {
          op: {type: 'string', required: true, enum: ['add_dataset', 'replace_rows', 'append_rows', 'rename_dataset', 'add_widget', 'update_widget', 'delete_widget', 'move_widget', 'set_filters',
            'set_format', 'set_intro', 'add_section', 'update_section', 'delete_section', 'move_section', 'add_step', 'update_step', 'delete_step', 'move_step', 'set_short']},
          widget: {type: 'string', description: 'update_widget, delete_widget, move_widget: the widget id; add_widget: an id you choose (optional); add_step, update_step, set_short: the chart.'},
          layout: {type: 'string', enum: LAYOUTS, description: 'set_format: dashboard, analysis, scrolly or short.'},
          section: {type: 'string', description: 'The section id (add_section: one you choose, optional; add_widget: place it in this section).'},
          step: {type: 'string', description: 'The step id (add_step: one you choose, optional; add_widget: make it this step\'s chart).'},
          heading: {type: 'string', description: 'add_section, update_section, add_step, update_step: the heading.'},
          widgets: {type: 'array', items: {type: 'string'}, description: 'add_section, update_section: the widget ids shown in the section, in order.'},
          headline: {type: 'string', description: 'set_short: the headline (the finding).'},
          takeaway: {type: 'string', description: 'set_short: the one-line takeaway.'},
          source: {type: 'string', description: 'set_short: where the data comes from.'},
          name: {type: 'string', description: 'add_dataset, rename_dataset: its name.'}, csv: {type: 'string'}, rows: rowsProp,
          to: {type: 'number', description: 'move_widget: the new position, from 0.'}, after: {type: 'string', description: 'add_widget: the widget id to place it after.'},
          filters: globalFilters,
          ...widgetProps,
          text: {type: 'string', description: 'add_widget (a text widget), set_intro, add_section, update_section, add_step, update_step: Markdown.'},
          dataset: {type: 'string', description: 'A dataset id or name.'},
        }}},
        dataset: {type: 'string', description: 'query: the dataset id or name.'},
        groupBy: {type: 'string', description: 'query: the column to group by.'},
        agg: {type: 'string', enum: AGGS, description: 'query: the aggregation (default sum).'},
        y: {type: 'array', items: {type: 'string'}, description: 'query: the value columns.'},
        filter: filterItem,
        sort: {type: 'string', description: 'query: a result column, - for descending.'},
        limit: {type: 'number', description: 'query: at most this many groups.'},
        label: {type: 'string', description: 'create, edit: what this version is or changed, a few words.'},
        comment: {type: 'string', description: 'reply: the comment thread id.'},
        text: {type: 'string', description: 'reply: your answer in the thread, short.'},
        resolve: {type: 'boolean', description: 'reply: true when the thread is done.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args, exec) => {
        const session = exec?.agent?.session;
        if (!session?.header) throw new Error('Dashboards need an agent session.');
        const {sessionId, projectId} = await where(session);
        return run(args, {sessionId, projectId});
      },
    };
  }

  /** One tool call (also used by the tests without a session). */
  async function run(args, {sessionId, projectId} = {}) {
    if (args.action === 'create') {
      if (!args.title) throw new Error('A title is required.');
      const {view, data} = await create({title: args.title, datasets: args.datasets ?? [], widgets: args.widgets ?? [], filters: args.filters ?? [], layout: args.layout ?? '', ops: args.ops ?? [], projectId: projectId ?? '', sessionId, author: 'agent', label: args.label});
      const results = computeAll(data);
      return resultOf(view, {...layoutOf(data), datasets: data.datasets.map((d) => ({id: d.id, name: d.name, rows: d.rows.length, columns: d.columns})), widgets: data.widgets.map((w) => ({id: w.id, kind: w.kind, title: w.title, result: briefResult(results[w.id])}))});
    }
    const id = String(args.id ?? '');
    if (args.action === 'read') {
      const {view, data} = await load(id);
      const results = computeAll(data);
      const open = comments ? (await comments.list(id)).filter((c) => !c.resolved).map((c) => ({id: c.id, widget: c.blockId, messages: c.messages.map((m) => ({from: m.author === 'agent' ? 'you' : m.name || 'the person', text: m.text}))})) : [];
      return {id, title: view.title, version: view.version,
        datasets: data.datasets.map((d) => ({id: d.id, name: d.name, rows: d.rows.length, columns: d.columns, first: d.rows.slice(0, 5)})),
        widgets: data.widgets.map((w) => ({...w, result: briefResult(results[w.id])})),
        filters: data.filters, ...layoutOf(data), openComments: open};
    }
    if (args.action === 'edit') {
      let touched = [];
      let data = null;
      const theme = await themeFor(id);
      const out = await store().transform(id, (before, v) => {
        if (v.type !== TYPE || !isDataText(before)) throw bad('This artifact is not a dashboard.');
        data = parseData(before);
        touched = applyOps(data, args.ops);
        if (designSystemOf) data.theme = theme;
        return dataText(data);
      }, {sessionId, author: 'agent', label: args.label || 'Edited by ' + AGENT_NAME});
      let view = out.view;
      if (args.title) view = await store().rename(id, args.title);
      const results = computeAll(data);
      const errors = data.widgets.filter((w) => results[w.id]?.error).map((w) => ({widget: w.id, error: results[w.id].error}));
      return resultOf(view, {changed: touched, layout: data.layout || 'dashboard', widgets: data.widgets.filter((w) => touched.includes(w.id)).map((w) => ({id: w.id, kind: w.kind, title: w.title, result: briefResult(results[w.id])})), ...(errors.length ? {widgetErrors: errors} : {})});
    }
    if (args.action === 'query') {
      const {view, data} = await load(id);
      return {...resultOf(view), note: 'Computed from the dashboard\'s data; nothing changed.', query: query(data, args)};
    }
    if (args.action === 'reply') {
      const {view} = await load(id);
      const c = await comments.reply(id, String(args.comment ?? ''), {text: args.text ?? '', author: 'agent', name: AGENT_NAME, resolve: args.resolve === true ? true : undefined});
      return {dashboard: {id, title: view.title}, comment: {id: c.id, resolved: c.resolved, messages: c.messages.length}};
    }
    throw new Error('Use create, read, edit, query or reply.');
  }

  // ----------------------------------------------------------------- the routes

  function routes(route, body) {
    route('/api/artifacts/data', ['GET'], async (_r, url) => {
      const id = url.searchParams.get('id') ?? '';
      const {view, data} = await load(id);
      const stamp = await stampOf(view);
      if (url.searchParams.get('stamp') === stamp) return {same: true, stamp};
      return {...await full(view, data), comments: comments ? await comments.list(id) : [], sessionId: (comments ? await comments.sessionOf(id) : null) ?? view.sessionId ?? null};
    });
    route('/api/artifacts/data/version', ['GET'], async (_r, url) => {
      const {view, data, number} = await load(url.searchParams.get('id') ?? '', Number(url.searchParams.get('version')) || undefined);
      const results = computeAll(data);
      return {artifact: view, number, data, results, svgs: svgsOf(data, results)};
    });
    route('/api/artifacts/data/create', ['POST'], async (request) => {
      const input = await body(request);
      const datasets = typeof input.csv === 'string' && input.csv.trim() ? [{name: oneLine(input.name, 80) || 'Data', csv: input.csv}] : [];
      const {view, data} = await create({title: input.title, datasets, projectId: typeof input.projectId === 'string' ? input.projectId : '', author: 'person'});
      return json(await full(view, data));
    });
    route('/api/artifacts/data/ops', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      let view, data = null;
      if (Array.isArray(input.ops) && input.ops.length) ({view, data} = await personEdit(id, (d) => applyOps(d, input.ops, {person: true})));
      if (typeof input.title === 'string' && input.title.trim()) view = await store().rename(id, input.title);
      if (!view || !data) { const l = await load(id); view = view ?? l.view; data = data ?? l.data; }
      return full(view, data);
    });
    route('/api/artifacts/data/restore', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const old = await store().bytes(id, Number(input.version));
      if (old.artifact.type !== TYPE) throw bad('This artifact is not a dashboard.', 409);
      const text = dataText(parseData(old.bytes.toString('utf8')));
      const out = await store().transform(id, () => text, {author: 'person', label: 'Restored version ' + old.number});
      return {artifact: out.view, stamp: await stampOf(out.view)};
    });
    route('/api/artifacts/data/comment', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, data} = await load(id);
      const name = oneLine(input.name, 80);
      let thread = null;
      if (input.action === 'add') {
        const w = data.widgets.find((x) => x.id === input.widgetId);
        thread = await comments.add(id, {blockId: w?.id ?? '', quote: w ? (w.title || autoTitle(data, w) || w.kind) : '', text: input.text, name});
      } else if (input.action === 'reply') thread = await comments.reply(id, String(input.comment ?? ''), {text: input.text, name});
      else if (input.action === 'resolve' || input.action === 'reopen') thread = await comments.reply(id, String(input.comment ?? ''), {text: '', resolve: input.action === 'resolve'});
      else if (input.action === 'delete') await comments.remove(id, String(input.comment ?? ''), input.message ? String(input.message) : null);
      else throw bad('action must be add, reply, resolve, reopen or delete.');
      let asked = null;
      if (thread && (input.action === 'add' || input.action === 'reply') && MENTION.test(String(input.text ?? ''))) {
        const history = thread.messages.map((m) => (m.author === 'agent' ? 'You' : m.name || 'The person') + ': ' + m.text).join('\n');
        asked = await ask(view, '[Dashboard comment] ' + (name || 'The person') + ' mentioned you in a comment on the dashboard "' + view.title + '" (dashboard id ' + id + ')' + (thread.blockId ? ', on widget ' + thread.blockId + (thread.quote ? ' ("' + oneLine(thread.quote, 120) + '")' : '') : '') + '.\n\nThread ' + thread.id + ':\n' + history
          + '\n\nRead the dashboard (dashboard tool, action read; action query for numbers), make the change the comment asks for, if any (action edit), then answer in the thread (action reply, comment ' + thread.id + '; resolve it when done). In the chat, say in one line what you did.');
      }
      return {comments: await comments.list(id), stamp: await stampOf(view), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    // A file the person brings: CSV or TSV text, a JSON list of rows, or an Excel workbook
    // (each sheet with rows becomes a dataset; artifacts/xlsx.js reads it when it is there).
    route('/api/artifacts/data/source', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const filename = oneLine(input.filename, 200) || 'data.csv';
      const b64 = String(input.base64 ?? '');
      if (!b64) throw bad('Send the file as base64.');
      if (b64.length > MAX_SOURCE * 4 / 3 + 8) throw bad('The file is too big (at most ' + Math.round(MAX_SOURCE / 1e6) + ' MB).', 413);
      const bytes = Buffer.from(b64, 'base64');
      const tables = await tablesOfFile(filename, bytes);
      if (!tables.length) throw bad('No rows in ' + filename + '.');
      const {view, data, extra} = await personEdit(id, (d) => applyOps(d, tables.slice(0, Math.max(1, MAX_DATASETS - d.datasets.length)).map((t) => ({op: 'add_dataset', ...t}))), 'Imported ' + filename);
      return {...await full(view, data), added: extra};
    });
    // The format the person picked; with build, the agent is asked to build it from the data.
    route('/api/artifacts/data/format', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const layout = String(input.format ?? input.layout ?? '');
      if (!LAYOUTS.includes(layout)) throw bad('format must be dashboard, analysis, scrolly or short.');
      const {view, data} = await personEdit(id, (d) => applyOps(d, [{op: 'set_format', layout}]), LAYOUT_NAMES[layout]);
      let asked = null;
      if (input.build === true && ask) {
        asked = await ask(view, '[' + LAYOUT_NAMES[layout] + ' request] The person picked the format "' + LAYOUT_NAMES[layout] + '" for "' + view.title + '" (dashboard id ' + id + '). ' + buildPrompt(layout)
          + (data.datasets.length ? ' Its data: ' + data.datasets.map((d) => d.name + ' (' + d.rows.length + ' rows; ' + d.columns.map((c) => c.name).join(', ') + ')').join('; ') + '.' : ' It has no data yet: ask the person where the numbers come from.')
          + (typeof input.text === 'string' && input.text.trim() ? ' They add: ' + input.text.trim().slice(0, 2000) : '')
          + ' Read it first (dashboard tool, action read; action query for numbers), then build it with action edit. In the chat, say in one or two lines what you built.');
      }
      return {...await full(view, data), ...(asked ? {asked: true, sessionId: asked.sessionId} : {})};
    });
    route('/api/artifacts/data/ask', ['POST'], async (request) => {
      const input = await body(request);
      const id = String(input.id ?? '');
      const {view, data} = await load(id);
      const text = String(input.text ?? '').trim().slice(0, 8000);
      if (!text) throw bad('Say what to do.');
      const w = data.widgets.find((x) => x.id === input.widgetId);
      const asked = await ask(view, '[Dashboard request] About the dashboard "' + view.title + '" (dashboard id ' + id + ')' + (w ? ', widget ' + w.id + ' ("' + oneLine(w.title || w.kind, 120) + '")' : '') + ':\n\n' + text
        + '\n\nRead the dashboard (dashboard tool, action read; action query for numbers) and make the change with action edit. When the request is about data from the person\'s connectors, read it with your connector tools and add what you read with op add_dataset (name, rows), then build what fits the format (' + (LAYOUT_NAMES[data.layout] || 'Dashboard') + '). In the chat, say in one or two lines what you changed or found.');
      return {asked: true, sessionId: asked.sessionId};
    });
  }

  async function preview(id) {
    try { const {data} = await load(id); return dataPreview(data); } catch { return null; }
  }
  function page(text, {title, date} = {}) {
    if (!isDataText(text)) return null;
    return dataPage(parseData(text), {title, date});
  }

  return {type: TYPE, toolName: TOOL, tool, routes, preview, page, run};
}
