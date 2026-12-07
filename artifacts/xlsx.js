/**
 * artifacts/xlsx.js: reads an Excel workbook (.xlsx) with our own code: the zip (zip.js) and a
 * small XML reader for the parts a spreadsheet needs.
 *
 *   readXlsx(buffer, {maxCells}) -> [{name, rows}]
 *
 * rows is a list of rows from A1, each a list of values: a number, a string, a boolean, or a
 * formula as "=..." when the cell has one. Shared strings, inline strings (t="inlineStr"),
 * formula strings (t="str"), booleans (t="b") and errors (t="e") are read; dates stay serial
 * numbers; merged cells, styles and charts are ignored. At most maxCells cells (200,000) are read.
 */
import { readZip } from './zip.js';

export const MAX_XLSX_CELLS = 200_000;
const bad = (message) => Object.assign(new Error(message), {status: 400});

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
/** XML text with its entities (and Excel's _xHHHH_ escapes) decoded. */
export function xmlText(s) {
  return String(s ?? '')
    .replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[e] ?? m;
    })
    .replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/** The attributes of a start tag's text (`a="1" r:id='x'`), local names without their prefix too. */
export function attrs(text) {
  const out = {};
  const re = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(text))) {
    const value = xmlText(m[3] ?? m[4] ?? '');
    out[m[1]] = value;
    const local = m[1].includes(':') ? m[1].slice(m[1].indexOf(':') + 1) : null;
    if (local && !(local in out)) out[local] = value;
  }
  return out;
}

/**
 * The elements of an XML text as a flat list of events: {open: name, attrs, self} and
 * {close: name}, and {text} between them. Names lose their namespace prefix. Comments,
 * processing instructions and CDATA (as text) are handled.
 */
export function* xmlEvents(xml) {
  const s = String(xml);
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { if (i < s.length) yield {text: xmlText(s.slice(i))}; return; }
    if (lt > i) yield {text: xmlText(s.slice(i, lt))};
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? s.length : e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt + 9); yield {text: s.slice(lt + 9, e < 0 ? s.length : e)}; i = e < 0 ? s.length : e + 3; continue; }
    if (s[lt + 1] === '?' || s[lt + 1] === '!') { const e = s.indexOf('>', lt); i = e < 0 ? s.length : e + 1; continue; }
    // The tag's end, skipping > inside quoted attribute values.
    let j = lt + 1, quote = '';
    for (; j < s.length; j++) {
      const ch = s[j];
      if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch; else if (ch === '>') break;
    }
    const inner = s.slice(lt + 1, j);
    i = j + 1;
    if (inner[0] === '/') { yield {close: localName(inner.slice(1).trim())}; continue; }
    const self = inner.endsWith('/');
    const body = self ? inner.slice(0, -1) : inner;
    const sp = body.search(/\s/);
    const name = localName(sp < 0 ? body : body.slice(0, sp));
    yield {open: name, attrs: sp < 0 ? {} : attrs(body.slice(sp)), self};
  }
}
const localName = (n) => { const k = n.indexOf(':'); return k < 0 ? n : n.slice(k + 1); };

/** "AB12" -> {c: 27, r: 11}; null when it is not a cell reference. */
export function cellRef(ref) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(String(ref ?? ''));
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return {c: c - 1, r: Number(m[2]) - 1};
}

/** The shared strings table: each <si>, its <t> texts joined (rich text runs included, phonetic runs left out). */
export function sharedStrings(xml) {
  const out = [];
  let cur = null, inT = false, skip = 0;
  for (const e of xmlEvents(xml)) {
    if (e.open === 'si' && !e.self) { cur = ''; continue; }
    if (e.open === 'si' && e.self) { out.push(''); continue; }
    if (e.close === 'si') { out.push(cur ?? ''); cur = null; continue; }
    if (e.open === 'rPh' && !e.self) { skip++; continue; }
    if (e.close === 'rPh') { skip = Math.max(0, skip - 1); continue; }
    if (e.open === 't' && !e.self) { inT = true; continue; }
    if (e.close === 't') { inT = false; continue; }
    if (e.text !== undefined && inT && cur !== null && !skip) cur += e.text;
  }
  return out;
}

const decoder = (data) => data.toString('utf8').replace(/^\ufeff/, '');

/**
 * One worksheet's cells as rows. budget: {left} cells still allowed. values: a formula cell gives
 * its cached result (what Excel last computed) instead of "=formula", for readers that cannot
 * compute formulas themselves (dashboards).
 */
export function sheetRows(xml, strings, budget = {left: MAX_XLSX_CELLS}, {values = false} = {}) {
  const rows = [];
  let rowIndex = -1, cell = null, field = null, inIs = false, isT = false;
  const put = () => {
    if (!cell) return;
    const {r, c} = cell;
    let value;
    if (cell.f !== null && cell.f !== '' && !(values && cell.v !== null)) value = '=' + cell.f;
    else if (cell.t === 's') { const k = Number(cell.v); value = Number.isInteger(k) && k >= 0 && k < strings.length ? strings[k] : ''; }
    else if (cell.t === 'inlineStr') value = cell.is;
    else if (cell.t === 'str' || cell.t === 'e') value = cell.v ?? '';
    else if (cell.t === 'b') value = cell.v === '1' || /^true$/i.test(cell.v ?? '');
    else if (cell.v === null || cell.v === '') value = null;
    else { const n = Number(cell.v); value = Number.isFinite(n) ? n : cell.v; }
    if (value === null || value === '') return;
    if (budget.left <= 0) throw Object.assign(bad('The workbook has more than ' + MAX_XLSX_CELLS.toLocaleString('en-US') + ' cells.'), {tooBig: true});
    budget.left--;
    while (rows.length <= r) rows.push([]);
    const row = rows[r];
    while (row.length < c) row.push('');
    row[c] = value;
  };
  for (const e of xmlEvents(xml)) {
    if (e.open === 'row') {
      const n = Number(e.attrs.r);
      rowIndex = Number.isInteger(n) && n >= 1 ? n - 1 : rowIndex + 1;
      continue;
    }
    if (e.open === 'c') {
      const at = cellRef(e.attrs.r);
      const c = at ? at.c : (cell && cell.r === rowIndex ? cell.c + 1 : 0);
      const r = at ? at.r : Math.max(0, rowIndex);
      cell = {r, c, t: e.attrs.t ?? 'n', v: null, f: null, is: ''};
      if (e.self) { put(); }
      continue;
    }
    if (e.close === 'c') { put(); continue; }
    if (!cell) continue;
    if (e.open === 'v' || e.open === 'f') { if (!e.self) field = e.open; else if (e.open === 'f') cell.f = cell.f ?? null; continue; }
    if (e.close === 'v' || e.close === 'f') { field = null; continue; }
    if (e.open === 'is') { inIs = !e.self; continue; }
    if (e.close === 'is') { inIs = false; continue; }
    if (inIs && e.open === 't') { isT = !e.self; continue; }
    if (inIs && e.close === 't') { isT = false; continue; }
    if (e.text !== undefined) {
      if (field === 'v') cell.v = (cell.v ?? '') + e.text;
      else if (field === 'f') cell.f = (cell.f ?? '') + e.text;
      else if (inIs && isT) cell.is += e.text;
    }
  }
  // Rows of equal length are not needed; trailing empty rows are not kept.
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}

/** A target of workbook.xml.rels resolved against xl/. */
function partPath(target) {
  const t = String(target ?? '').replace(/\\/g, '/');
  if (t.startsWith('/')) return t.slice(1);
  const parts = ('xl/' + t).split('/');
  const out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
}

/** The sheets of a workbook, in order: [{name, rows}]. values: cached formula results, see sheetRows. */
export function readXlsx(input, {maxCells = MAX_XLSX_CELLS, values = false} = {}) {
  let files;
  try { files = readZip(input, {maxEntries: 5000, maxBytes: 400 * 1024 * 1024}); } catch (e) { throw bad(/zip/.test(e.message) ? 'This is not an Excel (.xlsx) file.' : e.message); }
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f.data]));
  const part = (name) => byName.get(name.toLowerCase()) ?? null;
  const workbook = part('xl/workbook.xml');
  if (!workbook) throw bad('This is not an Excel (.xlsx) file: it has no workbook.');
  const rels = new Map();
  const relsXml = part('xl/_rels/workbook.xml.rels');
  if (relsXml) for (const e of xmlEvents(decoder(relsXml))) if (e.open === 'Relationship' && e.attrs.Id) rels.set(e.attrs.Id, partPath(e.attrs.Target));
  const sheets = [];
  for (const e of xmlEvents(decoder(workbook))) if (e.open === 'sheet') sheets.push({name: e.attrs.name || 'Sheet' + (sheets.length + 1), rid: e.attrs['r:id'] ?? e.attrs.id});
  const ssXml = part('xl/sharedStrings.xml');
  const strings = ssXml ? sharedStrings(decoder(ssXml)) : [];
  const budget = {left: maxCells};
  const out = [];
  sheets.forEach((s, k) => {
    const path = rels.get(s.rid) ?? 'xl/worksheets/sheet' + (k + 1) + '.xml';
    const xml = part(path);
    if (!xml) return; // a chart sheet or a missing part
    out.push({name: s.name, rows: sheetRows(decoder(xml), strings, budget, {values})});
  });
  if (!out.length) throw bad('This workbook has no worksheets.');
  return out;
}
