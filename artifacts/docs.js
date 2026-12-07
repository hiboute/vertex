/**
 * artifacts: Docs, as Claude Docs. A doc is an artifact of type `doc` whose versions are
 * JSON: a list of blocks (paragraphs, a title, headings, small text, lists, checklists, toggle
 * lists, quotes, code, dividers, tables, images, charts, a table of contents, date chips) and
 * `wide` (the page is wide, about 1100 px). The person edits it live in the editor (web: client.js,
 * iPhone, iPad and Mac: DocEditor.swift), comments on a selection in the margin, and
 * @mentions the agent there; the agent reads and edits it with the `doc` tool and replies
 * in the comment thread. Every edit is a version; the person's own edits within ten
 * minutes of each other share one (Claude's history keeps one entry per editing stretch).
 *
 * Text of a block is a small HTML subset (b, i, u, s, code, a href, span color and
 * background, br), the same on the web and natively. The agent writes and reads Markdown:
 * this file converts both ways.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DOC_MIME = 'application/json';
export const DOC_EXT = 'doc.json';
export const FORMAT = 'vx-doc';
export const BLOCK_TYPES = ['p', 'title', 'h1', 'h2', 'h3', 'small', 'ul', 'ol', 'todo', 'toggle', 'quote', 'code', 'hr', 'table', 'image', 'chart', 'toc', 'date'];
const TEXT_TYPES = new Set(['p', 'title', 'h1', 'h2', 'h3', 'small', 'ul', 'ol', 'todo', 'toggle', 'quote']);
const ALIGNABLE = ['p', 'title', 'h1', 'h2', 'h3', 'small', 'quote'];
const ISO_DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
/** Today as YYYY-MM-DD (UTC): the date a date chip gets when it has none. */
export const today = () => new Date().toISOString().slice(0, 10);
/** A date chip's text: "7 Dec 2026". */
export const dayLabel = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}); };
export const MAX_BLOCKS = 4000;
const MAX_HTML = 40_000;

const bad = (message, status = 400) => Object.assign(new Error(message), {status});
export const newId = () => 'b' + randomBytes(5).toString('hex');
const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);
const unesc = (value) => String(value).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, k) => ({amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' '})[k]);

// ----------------------------------------------------------------- inline text

const COLOR = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\))$/i;
/** Only these link targets survive. */
export function safeHref(url) {
  const value = unesc(String(url ?? '')).trim();
  return /^(?:https?:|mailto:|#)/i.test(value) ? value : null;
}
const TAG_ALIAS = {strong: 'b', b: 'b', em: 'i', i: 'i', u: 'u', s: 's', strike: 's', del: 's', code: 'code', a: 'a', span: 'span', font: 'span', mark: 'span'};

/**
 * The inline HTML of a block, cleaned: only b, i, u, s, code, a[href], span[style color /
 * background-color] and br, balanced; everything else is dropped, its text kept.
 */
export function cleanInline(html) {
  const source = String(html ?? '').slice(0, MAX_HTML * 2);
  let out = '';
  const open = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>|<!--[\s\S]*?-->|([^<]+)|(<)/g;
  let m;
  while ((m = re.exec(source))) {
    if (m[4] !== undefined) { out += esc(unesc(m[4])); continue; }
    if (m[5] !== undefined) { out += '&lt;'; continue; }
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    if (name === 'br') { out += '<br>'; continue; }
    if (name === 'div' || name === 'p') { if (m[1] && out && !out.endsWith('<br>')) out += '<br>'; continue; }
    const tag = TAG_ALIAS[name];
    if (!tag) continue;
    if (m[1]) {
      const at = open.lastIndexOf(tag);
      if (at < 0) continue;
      while (open.length > at) out += '</' + open.pop() + '>';
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[a[1].toLowerCase()] = a[3] ?? a[4] ?? a[5] ?? '';
    if (tag === 'a') {
      const href = safeHref(attrs.href);
      if (!href) continue;
      out += '<a href="' + esc(href) + '">'; open.push('a'); continue;
    }
    if (tag === 'span') {
      const styles = [];
      const style = unesc(attrs.style ?? '');
      const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim() ?? (name === 'font' ? attrs.color : null);
      const back = /background(?:-color)?\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim() ?? (name === 'mark' ? '#fff3a3' : null);
      if (color && COLOR.test(color)) styles.push('color:' + color.toLowerCase());
      if (back && COLOR.test(back)) styles.push('background-color:' + back.toLowerCase());
      if (!styles.length) continue;
      out += '<span style="' + styles.join(';') + '">'; open.push('span'); continue;
    }
    out += '<' + tag + '>'; open.push(tag);
  }
  while (open.length) out += '</' + open.pop() + '>';
  return out.replace(/(?:<br>)+$/, '').replace(/<(b|i|u|s|code)><\/\1>/g, '').slice(0, MAX_HTML);
}

/** Plain text of inline HTML. */
export const textOf = (html) => unesc(String(html ?? '').replace(/<br>/g, '\n').replace(/<[^>]+>/g, ''));

/** Inline Markdown (as the agent writes it) to the block HTML subset. */
export function mdInline(source) {
  const keep = [];
  const hold = (html) => '\u0000' + (keep.push(html) - 1) + '\u0000';
  let text = String(source ?? '');
  // Code spans, then the HTML tags the subset allows (underline, colour) as they are.
  text = text.replace(/`([^`\n]+)`/g, (_m, code) => hold('<code>' + esc(code) + '</code>'));
  text = text.replace(/<\/?(?:u|span|b|i|s|br)\b[^>]*>/gi, (tag) => hold(tag));
  text = esc(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => { const href = safeHref(url); return href ? '<a href="' + esc(href) + '">' + label + '</a>' : m; })
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/\n/g, '<br>');
  text = text.replace(/\u0000(\d+)\u0000/g, (_m, i) => keep[Number(i)]);
  return cleanInline(text);
}

/** Block HTML back to inline Markdown for the agent (underline and colour stay as HTML). */
export function inlineMd(html) {
  return String(html ?? '')
    .replace(/<code>([\s\S]*?)<\/code>/g, (_m, c) => '`' + unesc(c.replace(/<[^>]+>/g, '')) + '`')
    .replace(/<b>([\s\S]*?)<\/b>/g, '**$1**')
    .replace(/<i>([\s\S]*?)<\/i>/g, '*$1*')
    .replace(/<s>([\s\S]*?)<\/s>/g, '~~$1~~')
    .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (_m, href, label) => '[' + label + '](' + unesc(href) + ')')
    .replace(/<br>/g, '\n')
    .replace(/(<\/?(?:u|span)[^>]*>)|<[^>]+>/g, (m, kept) => kept ?? '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (m, k) => ({amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"})[k]);
}

// ---------------------------------------------------------------------- blocks

const clampInt = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const shortText = (v, max) => String(v ?? '').slice(0, max);

/** A chart as a block keeps it: kind, title, labels and up to 8 series of numbers. */
export function cleanChart(input) {
  const c = input && typeof input === 'object' ? input : {};
  const kind = ['bar', 'line', 'pie', 'area'].includes(c.kind ?? c.type) ? (c.kind ?? c.type) : 'bar';
  const labels = (Array.isArray(c.labels) ? c.labels : []).slice(0, 200).map((l) => shortText(l, 80));
  const series = (Array.isArray(c.series) ? c.series : []).slice(0, 8).map((s, k) => ({
    name: shortText(s?.name ?? 'Series ' + (k + 1), 80),
    values: labels.map((_l, i) => { const n = Number(s?.values?.[i]); return Number.isFinite(n) ? n : 0; }),
  }));
  return {kind, title: shortText(c.title, 160), labels, series: series.length ? series : [{name: 'Series 1', values: labels.map(() => 0)}], ...(c.unit ? {unit: shortText(c.unit, 12)} : {})};
}

/** One block, cleaned: unknown types become paragraphs, text is the inline subset. */
export function cleanBlock(input, keepId) {
  const b = input && typeof input === 'object' ? input : {};
  const t = BLOCK_TYPES.includes(b.t) ? b.t : 'p';
  const id = typeof keepId === 'string' ? keepId : (typeof b.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(b.id) ? b.id : newId());
  const out = {id, t};
  if (TEXT_TYPES.has(t)) out.html = cleanInline(b.html ?? '');
  if (['ul', 'ol', 'todo'].includes(t)) out.indent = clampInt(b.indent, 0, 4, 0);
  if (t === 'todo') out.checked = b.checked === true;
  if (ALIGNABLE.includes(t) && ['center', 'right'].includes(b.align)) out.align = b.align;
  if (t === 'toggle') out.body = cleanInline(b.body ?? '');
  if (t === 'date') out.value = ISO_DAY.test(String(b.value ?? '')) ? String(b.value) : today();
  if (t === 'code') { out.text = shortText(b.text, MAX_HTML); out.lang = shortText(b.lang, 30).replace(/[^\w+#.-]/g, ''); }
  if (t === 'table') {
    const rows = (Array.isArray(b.rows) ? b.rows : [['', ''], ['', '']]).slice(0, 200);
    const width = Math.min(20, Math.max(1, ...rows.map((r) => Array.isArray(r) ? r.length : 0)));
    out.rows = rows.map((r) => Array.from({length: width}, (_x, i) => cleanInline(Array.isArray(r) ? r[i] ?? '' : '')));
    out.header = b.header !== false;
  }
  if (t === 'image') {
    const src = String(b.src ?? '');
    out.src = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src) && src.length <= 3_000_000 ? src : (safeHref(src) && /^https?:/i.test(src) ? src : '');
    out.alt = shortText(b.alt, 300);
    out.caption = cleanInline(b.caption ?? '');
    if (b.width) out.width = clampInt(b.width, 10, 100, 100);
  }
  if (t === 'chart') out.chart = cleanChart(b.chart);
  return out;
}

/** A doc from its JSON text (or an empty one). */
export function parseDoc(text) {
  let value = null;
  try { value = typeof text === 'string' ? JSON.parse(text) : text; } catch { value = null; }
  const blocks = Array.isArray(value?.blocks) ? value.blocks.slice(0, MAX_BLOCKS).map((b) => cleanBlock(b)) : [];
  const seen = new Set();
  for (const b of blocks) { if (seen.has(b.id)) b.id = newId(); seen.add(b.id); }
  return {format: FORMAT, v: 1, ...(value?.wide === true ? {wide: true} : {}), blocks: blocks.length ? blocks : [cleanBlock({t: 'p', html: ''})]};
}
export const docText = (doc) => JSON.stringify({format: FORMAT, v: 1, ...(doc.wide ? {wide: true} : {}), blocks: doc.blocks});
export const isDocText = (text) => { try { return JSON.parse(text)?.format === FORMAT; } catch { return false; } };

// -------------------------------------------------------------- Markdown <-> doc

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** Markdown (as the agent writes a doc) to blocks. ```chart holds a chart's JSON. */
export function mdBlocks(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const para = [];
  const flush = () => { if (para.length) { out.push(cleanBlock({t: 'p', html: mdInline(para.join('\n'))})); para.length = 0; } };
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flush();
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      i++;
      if (fence[2] === 'chart') {
        let chart = null;
        try { chart = JSON.parse(body.join('\n')); } catch { throw bad('A ```chart block must hold JSON: {"kind":"bar|line|pie|area","title":"...","labels":[...],"series":[{"name":"...","values":[...]}]}'); }
        out.push(cleanBlock({t: 'chart', chart}));
      } else out.push(cleanBlock({t: 'code', text: body.join('\n'), lang: fence[2]}));
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    if (/^\s*<details\b[^>]*>/i.test(line)) {
      // A toggle list: <details><summary>Summary</summary> the hidden text </details>.
      flush();
      const body = [];
      for (; i < lines.length; i++) { body.push(lines[i]); if (/<\/details\s*>/i.test(lines[i])) { i++; break; } }
      const whole = body.join('\n').replace(/^\s*<details\b[^>]*>/i, '').replace(/<\/details\s*>[\s\S]*$/i, '');
      const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(whole);
      const rest = (summary ? whole.replace(summary[0], '') : whole).replace(/^\s*\n|\n\s*$/g, '').trim();
      out.push(cleanBlock({t: 'toggle', html: mdInline((summary?.[1] ?? '').trim()), body: mdInline(rest)}));
      continue;
    }
    if (/^\s*\[TOC\]\s*$/i.test(line)) { flush(); out.push(cleanBlock({t: 'toc'})); i++; continue; }
    const day = /^\s*\[date:\s*(\d{4}-\d{2}-\d{2})\s*\]\s*$/i.exec(line);
    if (day) { flush(); out.push(cleanBlock({t: 'date', value: day[1]})); i++; continue; }
    const docTitle = /^%\s+(.+)$/.exec(line);
    if (docTitle) { flush(); out.push(cleanBlock({t: 'title', html: mdInline(docTitle[1].trim())})); i++; continue; }
    const small = /^\s*<small>([\s\S]*?)<\/small>\s*$/i.exec(line);
    if (small) { flush(); out.push(cleanBlock({t: 'small', html: mdInline(small[1])})); i++; continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flush(); out.push(cleanBlock({t: 'h' + Math.min(3, heading[1].length), html: mdInline(heading[2])})); i++; continue; }
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) { flush(); out.push(cleanBlock({t: 'hr'})); i++; continue; }
    const image = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/.exec(line);
    if (image) { flush(); out.push(cleanBlock({t: 'image', alt: image[1], src: image[2]})); i++; continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      out.push(cleanBlock({t: 'quote', html: mdInline(body.join('\n'))}));
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flush();
      const rows = [cells(line).map(mdInline)];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]).map(mdInline));
      out.push(cleanBlock({t: 'table', rows, header: true}));
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const indent = Math.floor(item[1].replace(/\t/g, '  ').length / 2);
      const task = /^\[([ xX])\]\s*(.*)$/.exec(item[3]);
      if (task) out.push(cleanBlock({t: 'todo', checked: task[1] !== ' ', html: mdInline(task[2]), indent}));
      else out.push(cleanBlock({t: /\d/.test(item[2]) ? 'ol' : 'ul', html: mdInline(item[3]), indent}));
      i++;
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return out;
}

/** One block as Markdown (the agent's view of it). */
export function blockMd(b) {
  const pad = '  '.repeat(b.indent ?? 0);
  switch (b.t) {
    case 'title': return '% ' + inlineMd(b.html).replace(/\n/g, ' ');
    case 'small': return '<small>' + inlineMd(b.html).replace(/\n/g, ' ') + '</small>';
    case 'toggle': return '<details><summary>' + inlineMd(b.html).replace(/\n/g, ' ') + '</summary>\n\n' + inlineMd(b.body) + '\n\n</details>';
    case 'toc': return '[TOC]';
    case 'date': return '[date: ' + b.value + ']';
    case 'h1': return '# ' + inlineMd(b.html);
    case 'h2': return '## ' + inlineMd(b.html);
    case 'h3': return '### ' + inlineMd(b.html);
    case 'ul': return pad + '- ' + inlineMd(b.html);
    case 'ol': return pad + '1. ' + inlineMd(b.html);
    case 'todo': return pad + '- [' + (b.checked ? 'x' : ' ') + '] ' + inlineMd(b.html);
    case 'quote': return inlineMd(b.html).split('\n').map((l) => '> ' + l).join('\n');
    case 'code': return '```' + (b.lang || '') + '\n' + b.text + '\n```';
    case 'hr': return '---';
    case 'table': {
      const rows = b.rows.map((r) => '| ' + r.map((c) => inlineMd(c).replace(/\n/g, ' ').replace(/\|/g, '\\|')).join(' | ') + ' |');
      return [rows[0], '|' + b.rows[0].map(() => ' --- |').join(''), ...rows.slice(1)].join('\n');
    }
    case 'image': return '![' + (b.alt || '') + '](' + (b.src.startsWith('data:') ? 'data:...(an uploaded image)' : b.src) + ')';
    case 'chart': return '```chart\n' + JSON.stringify(b.chart) + '\n```';
    default: return inlineMd(b.html);
  }
}
export const docMd = (doc) => doc.blocks.map(blockMd).join('\n\n');

// ------------------------------------------------------------------------- ops

const indexOf = (doc, id) => doc.blocks.findIndex((b) => b.id === id);
function need(doc, id, what = 'block') {
  const at = indexOf(doc, id);
  if (at < 0) throw bad('No ' + what + ' "' + id + '" in this doc. Read it again (action read) for the block ids.');
  return at;
}
const guard = (doc) => { if (doc.blocks.length > MAX_BLOCKS) throw bad('A doc holds at most ' + MAX_BLOCKS + ' blocks.'); if (!doc.blocks.length) doc.blocks.push(cleanBlock({t: 'p', html: ''})); return doc; };

/**
 * The editor's changes, block by block (so the person and the agent can edit different
 * blocks at once): set (a whole block, by id), insert (after an id, or first), delete,
 * move, and wide (the page width). A set of a block someone else deleted is dropped; an
 * insert after a block that is gone lands at the end.
 */
export function applyEditorOps(doc, ops) {
  if (!Array.isArray(ops) || ops.length > 500) throw bad('Send 1 to 500 ops.');
  for (const op of ops) {
    if (!op || typeof op !== 'object') throw bad('Each op is an object.');
    if (op.op === 'set') {
      const at = indexOf(doc, op.block?.id);
      if (at >= 0) doc.blocks[at] = cleanBlock(op.block, doc.blocks[at].id);
    } else if (op.op === 'insert') {
      const block = cleanBlock(op.block);
      if (indexOf(doc, block.id) >= 0) block.id = newId();
      const at = op.after ? indexOf(doc, op.after) : -1;
      doc.blocks.splice(op.after ? (at < 0 ? doc.blocks.length : at + 1) : 0, 0, block);
    } else if (op.op === 'delete') {
      const at = indexOf(doc, op.id);
      if (at >= 0) doc.blocks.splice(at, 1);
    } else if (op.op === 'move') {
      const at = indexOf(doc, op.id);
      if (at < 0) continue;
      const [block] = doc.blocks.splice(at, 1);
      const to = op.after ? indexOf(doc, op.after) : -1;
      doc.blocks.splice(op.after ? (to < 0 ? doc.blocks.length : to + 1) : 0, 0, block);
    } else if (op.op === 'wide') {
      if (op.wide === true) doc.wide = true; else delete doc.wide;
    } else throw bad('Unknown op "' + op.op + '".');
  }
  return guard(doc);
}

/**
 * The agent's edits (the `doc` tool), in Markdown: replace a block (with one or more
 * blocks), insert before or after one, append, delete, find and replace text found
 * exactly once, check a checklist item, align a block, make the page wide or not. Returns
 * the ids it touched.
 */
export function applyAgentOps(doc, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw bad('Send 1 to 100 edits.');
  const touched = [];
  ops.forEach((op, k) => {
    const n = 'Edit ' + (k + 1) + ': ';
    try {
      const kind = op?.op;
      const parsed = () => { const blocks = mdBlocks(op.markdown ?? ''); if (!blocks.length && kind !== 'replace') throw bad('markdown is empty.'); return blocks; };
      if (kind === 'replace') {
        const at = need(doc, op.block);
        const blocks = parsed();
        if (blocks[0]) { blocks[0].id = doc.blocks[at].id; if (doc.blocks[at].align && blocks[0].t === doc.blocks[at].t) blocks[0].align = doc.blocks[at].align; }
        doc.blocks.splice(at, 1, ...blocks);
        touched.push(...blocks.map((b) => b.id));
      } else if (kind === 'insert_after' || kind === 'insert_before') {
        const at = op.block === 'start' ? -1 : op.block === 'end' ? doc.blocks.length - 1 : need(doc, op.block);
        const blocks = parsed();
        doc.blocks.splice(kind === 'insert_after' ? at + 1 : Math.max(0, at), 0, ...blocks);
        touched.push(...blocks.map((b) => b.id));
      } else if (kind === 'append') {
        const blocks = parsed();
        // An empty first paragraph (a new doc) gives way to what is appended.
        if (doc.blocks.length === 1 && doc.blocks[0].t === 'p' && !doc.blocks[0].html) doc.blocks.splice(0, 1);
        doc.blocks.push(...blocks);
        touched.push(...blocks.map((b) => b.id));
      } else if (kind === 'delete') {
        doc.blocks.splice(need(doc, op.block), 1);
      } else if (kind === 'find_replace') {
        const old = String(op.old ?? '');
        if (!old) throw bad('old is empty.');
        const hits = [];
        doc.blocks.forEach((b, i) => { const md = blockMd(b); let from = md.indexOf(old); while (from >= 0) { hits.push(i); from = md.indexOf(old, from + 1); } });
        if (!hits.length) throw bad('the old text is not in the doc. Read it again (action read) and retry.');
        if (hits.length > 1) throw bad('the old text is found ' + hits.length + ' times. Add surrounding text, or use replace on the block.');
        const b = doc.blocks[hits[0]];
        const blocks = mdBlocks(blockMd(b).replace(old, String(op.new ?? '')));
        if (blocks[0]) { blocks[0].id = b.id; if (b.align && blocks[0].t === b.t) blocks[0].align = b.align; }
        doc.blocks.splice(hits[0], 1, ...blocks);
        touched.push(...blocks.map((x) => x.id));
      } else if (kind === 'check') {
        const b = doc.blocks[need(doc, op.block)];
        if (b.t !== 'todo') throw bad('block ' + b.id + ' is not a checklist item.');
        b.checked = op.checked !== false;
        touched.push(b.id);
      } else if (kind === 'align') {
        const b = doc.blocks[need(doc, op.block)];
        if (['center', 'right'].includes(op.align)) b.align = op.align; else delete b.align;
        touched.push(b.id);
      } else if (kind === 'wide') {
        if (op.wide === false) delete doc.wide; else doc.wide = true;
      } else throw bad('op must be replace, insert_after, insert_before, append, delete, find_replace, check, align or wide.');
    } catch (error) {
      throw bad(n + error.message);
    }
  });
  guard(doc);
  return touched;
}

// -------------------------------------------------------------------- rendering

const PALETTE = ['#3b6fd8', '#e07a2e', '#2f9e6e', '#c2417a', '#7a5af5', '#c9a227', '#3aa6b9', '#8a8f98'];
const num = (n) => Math.abs(n) >= 1000 ? (Math.round(n / 100) / 10) + 'k' : String(Math.round(n * 100) / 100);

/** A chart block as SVG (the editor, the shared page and the thumbnails draw this one). */
export function chartSvg(input, {width = 640, height = 320} = {}) {
  const c = cleanChart(input);
  const title = c.title ? '<text x="16" y="24" font-size="14" font-weight="600" fill="currentColor">' + esc(c.title) + '</text>' : '';
  const top = c.title ? 44 : 16;
  const legend = c.series.length > 1 || c.kind === 'pie';
  if (c.kind === 'pie') {
    const values = c.series[0].values.map((v) => Math.max(0, v));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(width * 0.3, (height - top - 16) / 2), cx = 24 + r, cy = top + r;
    let angle = -Math.PI / 2;
    const slices = values.map((v, i) => {
      const a2 = angle + (v / total) * Math.PI * 2;
      const large = a2 - angle > Math.PI ? 1 : 0;
      const p = (a) => (cx + r * Math.cos(a)).toFixed(1) + ' ' + (cy + r * Math.sin(a)).toFixed(1);
      const d = values.length === 1 || v === total ? 'M ' + (cx - r) + ' ' + cy + ' a ' + r + ' ' + r + ' 0 1 0 ' + 2 * r + ' 0 a ' + r + ' ' + r + ' 0 1 0 ' + -2 * r + ' 0' : 'M ' + cx + ' ' + cy + ' L ' + p(angle) + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + p(a2) + ' Z';
      angle = a2;
      return '<path d="' + d + '" fill="' + PALETTE[i % PALETTE.length] + '" stroke="#fff" stroke-width="1.5"><title>' + esc(c.labels[i] ?? '') + ': ' + num(v) + '</title></path>';
    }).join('');
    const keys = c.labels.slice(0, 12).map((l, i) => '<g transform="translate(' + (cx + r + 32) + ',' + (top + 8 + i * 20) + ')"><rect width="10" height="10" rx="2" fill="' + PALETTE[i % PALETTE.length] + '"/><text x="16" y="9.5" font-size="12" fill="currentColor">' + esc(l) + ' (' + Math.round((values[i] / total) * 100) + '%)</text></g>').join('');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + esc(c.title || 'Chart') + '" font-family="-apple-system,Segoe UI,sans-serif">' + title + slices + keys + '</svg>';
  }
  const all = c.series.flatMap((s) => s.values);
  const max = Math.max(0, ...all), min = Math.min(0, ...all);
  const span = max - min || 1;
  const left = 44, right = width - 12, bottom = height - (legend ? 46 : 28);
  const y = (v) => bottom - ((v - min) / span) * (bottom - top);
  const n = Math.max(1, c.labels.length);
  const step = (right - left) / n;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => { const v = min + span * f; return '<line x1="' + left + '" x2="' + right + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="currentColor" stroke-opacity=".12"/><text x="' + (left - 6) + '" y="' + (y(v) + 4).toFixed(1) + '" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".6">' + num(v) + '</text>'; }).join('');
  const every = Math.ceil(n / 12);
  const labels = c.labels.map((l, i) => i % every ? '' : '<text x="' + (left + step * (i + 0.5)).toFixed(1) + '" y="' + (bottom + 16) + '" font-size="10.5" text-anchor="middle" fill="currentColor" fill-opacity=".7">' + esc(l.length > 14 ? l.slice(0, 13) + '…' : l) + '</text>').join('');
  let marks = '';
  if (c.kind === 'bar') {
    const w = (step * 0.72) / c.series.length;
    c.series.forEach((s, k) => { s.values.forEach((v, i) => { const x = left + step * i + step * 0.14 + w * k; const y0 = y(Math.max(0, v)), y1 = y(Math.min(0, v)); marks += '<rect x="' + x.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + Math.max(1, w - 2).toFixed(1) + '" height="' + Math.max(0.5, y1 - y0).toFixed(1) + '" rx="2" fill="' + PALETTE[k % PALETTE.length] + '"><title>' + esc(s.name + ', ' + (c.labels[i] ?? '')) + ': ' + num(v) + '</title></rect>'; }); });
  } else {
    c.series.forEach((s, k) => {
      const pts = s.values.map((v, i) => (left + step * (i + 0.5)).toFixed(1) + ',' + y(v).toFixed(1));
      if (c.kind === 'area') marks += '<polygon points="' + (left + step * 0.5).toFixed(1) + ',' + y(0).toFixed(1) + ' ' + pts.join(' ') + ' ' + (left + step * (n - 0.5)).toFixed(1) + ',' + y(0).toFixed(1) + '" fill="' + PALETTE[k % PALETTE.length] + '" fill-opacity=".18"/>';
      marks += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + PALETTE[k % PALETTE.length] + '" stroke-width="2.2" stroke-linejoin="round"/>';
      marks += s.values.map((v, i) => '<circle cx="' + (left + step * (i + 0.5)).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="3" fill="' + PALETTE[k % PALETTE.length] + '"><title>' + esc(s.name + ', ' + (c.labels[i] ?? '')) + ': ' + num(v) + '</title></circle>').join('');
    });
  }
  const keys = legend ? c.series.map((s, k) => '<g transform="translate(' + (left + k * 130) + ',' + (height - 14) + ')"><rect y="-9" width="10" height="10" rx="2" fill="' + PALETTE[k % PALETTE.length] + '"/><text x="15" font-size="11.5" fill="currentColor">' + esc(s.name.slice(0, 16)) + '</text></g>').join('') : '';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + esc(c.title || 'Chart') + '" font-family="-apple-system,Segoe UI,sans-serif">' + title + grid + marks + labels + keys + '</svg>';
}

/** Block HTML for a page (the shared link, Open in a new tab, the reader). */
export function blocksHtml(blocks) {
  const out = [];
  // Headings carry their id (an anchor) when a table of contents links to them.
  const anchors = blocks.some((x) => x.t === 'toc');
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const align = b.align ? ' style="text-align:' + b.align + '"' : '';
    const inline = (html) => html.replace(/<a href="/g, '<a target="_blank" rel="noopener noreferrer" href="');
    if (['ul', 'ol', 'todo'].includes(b.t)) {
      const tag = b.t === 'ol' ? 'ol' : 'ul';
      const items = [];
      for (; i < blocks.length && blocks[i].t === b.t; i++) {
        const x = blocks[i];
        items.push('<li style="margin-left:' + (x.indent ?? 0) * 1.5 + 'em"' + (x.t === 'todo' ? ' class="task"' : '') + '>' + (x.t === 'todo' ? '<input type="checkbox" disabled' + (x.checked ? ' checked' : '') + '> ' : '') + inline(x.html) + '</li>');
      }
      i--;
      out.push('<' + tag + (b.t === 'todo' ? ' class="tasks"' : '') + '>' + items.join('') + '</' + tag + '>');
      continue;
    }
    if (b.t === 'h1' || b.t === 'h2' || b.t === 'h3') out.push('<' + b.t + (anchors ? ' id="' + esc(b.id) + '"' : '') + align + '>' + inline(b.html) + '</' + b.t + '>');
    else if (b.t === 'title') out.push('<p class="doc-title"' + align + '>' + inline(b.html) + '</p>');
    else if (b.t === 'small') out.push('<p class="small"' + align + '>' + (inline(b.html) || '<br>') + '</p>');
    else if (b.t === 'toggle') out.push('<details class="toggle"><summary>' + inline(b.html) + '</summary>' + (b.body ? '<div>' + inline(b.body) + '</div>' : '') + '</details>');
    else if (b.t === 'toc') {
      const heads = blocks.filter((x) => /^h[123]$/.test(x.t) && textOf(x.html).trim());
      out.push('<nav class="toc" aria-label="Contents">' + (heads.length ? heads.map((x) => '<a class="l' + x.t[1] + '" href="#' + esc(x.id) + '">' + esc(textOf(x.html).replace(/\n/g, ' ')) + '</a>').join('') : '<span>Add headings to fill the table of contents.</span>') + '</nav>');
    } else if (b.t === 'date') out.push('<p><time class="date" datetime="' + esc(b.value) + '">' + esc(dayLabel(b.value)) + '</time></p>');
    else if (b.t === 'quote') out.push('<blockquote' + align + '>' + inline(b.html) + '</blockquote>');
    else if (b.t === 'code') out.push('<pre><code>' + esc(b.text) + '</code></pre>');
    else if (b.t === 'hr') out.push('<hr>');
    else if (b.t === 'table') out.push('<table>' + b.rows.map((r, k) => '<tr>' + r.map((c) => k === 0 && b.header ? '<th>' + inline(c) + '</th>' : '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</table>');
    else if (b.t === 'image') out.push(b.src ? '<figure><img src="' + esc(b.src) + '" alt="' + esc(b.alt) + '"' + (b.width ? ' style="width:' + b.width + '%"' : '') + '>' + (b.caption ? '<figcaption>' + inline(b.caption) + '</figcaption>' : '') + '</figure>' : '');
    else if (b.t === 'chart') out.push('<figure class="chart">' + chartSvg(b.chart) + '</figure>');
    else out.push('<p' + align + '>' + (inline(b.html) || '<br>') + '</p>');
  }
  return out.join('\n');
}

export const DOC_STYLE = ':root{color-scheme:light dark}body{margin:0;padding:48px clamp(18px,6vw,72px) 80px;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1f1f1f;background:#fff;max-width:760px;margin-inline:auto}'
  + 'h1.title{font:500 34px/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:0 0 10px}.meta{display:flex;gap:8px;margin:0 0 28px;font-size:12.5px;color:#6b6b6b}.meta span{border:1px solid #e2e0da;border-radius:6px;padding:1px 7px}'
  + 'h1,h2,h3{font-family:ui-serif,Georgia,"Times New Roman",serif;font-weight:500;line-height:1.25;margin:1.5em 0 .5em}h1{font-size:1.75em}h2{font-size:1.4em}h3{font-size:1.15em}'
  + 'a{color:#2a62d1}code{font:13.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f2f1ee;border-radius:4px;padding:.1em .35em}pre{background:#f6f5f2;border-radius:8px;padding:14px 16px;overflow:auto}pre code{background:none;padding:0}'
  + 'blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid #d8d6cf;color:#555}table{border-collapse:collapse;margin:1em 0;width:100%}th,td{border:1px solid #e2e0da;padding:6px 10px;text-align:left;vertical-align:top}th{background:#f6f5f2;font-weight:600}'
  + 'figure{margin:1.2em 0}figure img{max-width:100%;border-radius:6px}figcaption{font-size:13px;color:#6b6b6b;margin-top:6px}figure.chart{border:1px solid #e2e0da;border-radius:10px;padding:8px}figure.chart svg{width:100%;height:auto;color:#1f1f1f}hr{border:0;border-top:1px solid #e2e0da;margin:2em 0}ul.tasks{padding-left:0}li.task{list-style:none}'
  + 'body.wide{max-width:1100px}p.doc-title{font:500 2.1em/1.2 ui-serif,Georgia,"Times New Roman",serif;margin:.6em 0 .3em}p.small{font-size:.85em;color:#6b6b6b}'
  + 'details.toggle{margin:.6em 0}details.toggle summary{cursor:pointer}details.toggle>div{padding:.3em 0 0 1.4em}nav.toc{display:flex;flex-direction:column;gap:2px;margin:1em 0;padding:10px 14px;border-left:2px solid #e2e0da}nav.toc a{text-decoration:none}nav.toc a.l2{padding-left:1em}nav.toc a.l3{padding-left:2em}nav.toc span{color:#6b6b6b}'
  + 'time.date{display:inline-block;border:1px solid #e2e0da;border-radius:6px;padding:0 7px;font-size:.92em}'
  + '@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#1e1e1e}a{color:#8ab4ff}code,pre,th{background:#2a2a2a}blockquote{border-color:#444;color:#bbb}th,td,hr,figure.chart,.meta span,nav.toc,time.date{border-color:#3a3a3a}p.small{color:#aaa}figure.chart svg{color:#e6e6e6}}';

/** A doc as a page of its own: the title, the date, then the blocks. */
export function docPage(doc, {title = 'Untitled document', date = ''} = {}) {
  const when = date ? new Date(date).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + DOC_STYLE + '</style></head><body' + (doc.wide ? ' class="wide"' : '') + '>'
    + '<h1 class="title">' + esc(title) + '</h1>' + (when ? '<div class="meta"><span>' + esc(when) + '</span></div>' : '') + blocksHtml(doc.blocks) + '</body></html>';
}

/** The first lines of a doc as the Artifacts page's card draws them: [{k: h|p|li, t}]. */
export function docPreview(doc, max = 10) {
  const out = [];
  for (const b of doc.blocks) {
    if (out.length >= max) break;
    if (b.t === 'toc') continue;
    const t = b.t === 'code' ? b.text : b.t === 'table' ? b.rows[0]?.map(textOf).join('  ') : b.t === 'chart' ? '[chart] ' + (b.chart.title || '') : b.t === 'date' ? dayLabel(b.value) : textOf(b.html ?? b.caption ?? '');
    if (!t?.trim()) continue;
    out.push({k: /^h|^title$/.test(b.t) ? 'h' : ['ul', 'ol', 'todo', 'toggle'].includes(b.t) ? 'li' : 'p', t: t.trim().slice(0, 240)});
  }
  return out;
}

// --------------------------------------------------------------------- comments

/** Who the person calls to the agent in a comment, as "@Claude" in Claude Docs. */
export const MENTION = /(^|[\s(])@(?:claude|vertex|agent|assistant|ai)\b/i;

/**
 * Comment threads, per doc: anchored to a block and the text the person selected in it
 * (`quote`); messages by the person or the agent; open or resolved. Kept in
 * `$DSH_HOME/artifacts/doc-comments.json`.
 */
export function createComments({home = process.env.DSH_HOME ?? join(homedir(), '.dsh')} = {}) {
  const file = join(home, 'artifacts', 'doc-comments.json');
  let cache = null;
  let queue = Promise.resolve();
  const load = async () => {
    if (cache) return cache;
    try { cache = JSON.parse(await readFile(file, 'utf8')); } catch { cache = {}; }
    if (!cache || typeof cache !== 'object' || Array.isArray(cache)) cache = {};
    return cache;
  };
  const save = async () => {
    await mkdir(join(home, 'artifacts'), {recursive: true, mode: 0o700});
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(cache) + '\n', {mode: 0o600});
    await rename(tmp, file);
    await chmod(file, 0o600).catch(() => {});
  };
  const change = (fn) => {
    const run = queue.then(async () => { const data = await load(); const out = await fn(data); await save(); return out; });
    queue = run.catch(() => {});
    return run;
  };
  const message = (author, name, text) => {
    const body = String(text ?? '').trim().slice(0, 8000);
    if (!body) throw bad('The comment is empty.');
    return {id: 'm' + randomBytes(5).toString('hex'), author: author === 'agent' ? 'agent' : 'person', name: String(name ?? '').slice(0, 80), text: body, at: new Date().toISOString()};
  };
  const find = (data, docId, commentId) => {
    const c = (data[docId] ?? []).find((x) => x.id === commentId);
    if (!c) throw bad('No comment "' + commentId + '" on this doc.', 404);
    return c;
  };
  return {
    list: async (docId) => docId.startsWith('@') ? [] : structuredClone((await load())[docId] ?? []),
    stamp: async (docId) => { const list = (await load())[docId] ?? []; return list.length + ':' + list.reduce((m, c) => Math.max(m, ...c.messages.map((x) => Date.parse(x.at) || 0), Date.parse(c.resolvedAt ?? 0) || 0), 0); },
    add: (docId, {blockId, quote, text, author = 'person', name = ''}) => change((data) => {
      const list = data[docId] ??= [];
      if (list.length >= 500) throw bad('This doc has 500 comments: resolve or delete some first.');
      const c = {id: 'c' + randomBytes(5).toString('hex'), blockId: String(blockId ?? '').slice(0, 40), quote: String(quote ?? '').slice(0, 600), resolved: false, createdAt: new Date().toISOString(), messages: [message(author, name, text)]};
      list.push(c);
      return structuredClone(c);
    }),
    reply: (docId, commentId, {text, author = 'person', name = '', resolve}) => change((data) => {
      const c = find(data, docId, commentId);
      if (String(text ?? '').trim()) c.messages.push(message(author, name, text));
      if (c.messages.length > 200) throw bad('This thread is full.');
      if (resolve === true) { c.resolved = true; c.resolvedAt = new Date().toISOString(); }
      if (resolve === false) { c.resolved = false; delete c.resolvedAt; }
      return structuredClone(c);
    }),
    remove: (docId, commentId, messageId) => change((data) => {
      const list = data[docId] ?? [];
      const c = find(data, docId, commentId);
      if (messageId && c.messages.length > 1) c.messages = c.messages.filter((m) => m.id !== messageId);
      else data[docId] = list.filter((x) => x.id !== commentId);
      return {deleted: messageId || commentId};
    }),
    drop: (docId) => change((data) => { delete data[docId]; if (data['@sessions']) delete data['@sessions'][docId]; return true; }),
    /** The chat a doc asks (a doc made from the Artifacts page has none until the person first asks). */
    sessionOf: async (docId) => (await load())['@sessions']?.[docId] ?? null,
    sessionsAll: async () => (await load())['@sessions'] ?? {},
    setSession: (docId, sessionId) => change((data) => { (data['@sessions'] ??= {})[docId] = sessionId; return sessionId; }),
  };
}
