/**
 * artifacts/design-systems.js: design systems as the Claude app keeps them (Settings >
 * Capabilities > Design systems): a folder of guidelines, tokens, components and assets that
 * the agent follows when it makes slides, designs, docs and dashboards.
 *
 * A design system is the folder $DSH_HOME/artifacts/design-systems/<id>/:
 *   README.md                          the guidelines in Markdown (the Overview page)
 *   tokens.json                        {name, version, color: {themes, tokens}, type: {fonts, families, groups},
 *                                       spacing | radius | size | border | shadow: {note, tokens}, summary?}
 *   tokens.css                         made from tokens.json on every save (custom properties, @font-face)
 *   components/<Name>/README.md        usage, props and an example; components/<Name>/preview.html a preview
 *   components/bundle.css              optional shared component CSS
 *   assets/<Group>/<files>, fonts/*, licenses/*
 *   manifest.json                      {manifestVersion: 3, name, namespace, files, components, assetGroups, summary}, made on every save
 *   .chat                              the system's own chat (hidden: never listed, exported or written)
 *
 * The built-in systems (ids builtin-*) are made here in the same format and are read-only.
 *
 *   GET  /api/artifacts/design-systems              -> {systems: [{id, name, builtin, updatedAt, summary, components, assets, files}]}
 *   GET  /api/artifacts/design-systems/item?id=     -> {system, readme, tokens, components, assets, files}
 *   GET  /api/artifacts/design-systems/file?id=&path=&download=1   the file's bytes (HTML and SVG sandboxed)
 *   GET  /api/artifacts/design-systems/export?id=   a .zip with one top folder
 *   POST /api/artifacts/design-systems              {action: create | import | delete | rename | write | remove-file | tokens | ask, ...}
 *   POST /api/artifacts/design-systems/import?name= a raw .zip body (application/zip), for very large files
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { readZip, safeName, writeZip } from './zip.js';

export const LIMITS = {systems: 50, bytes: 100 * 1024 * 1024, files: 2000};
const bad = (message, status = 400) => Object.assign(new Error(message), {status});
const oneLine = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const ID = /^ds-[a-z0-9-]{4,40}$/;
const isBuiltin = (id) => String(id ?? '').startsWith('builtin-');
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const DEFAULT_COLORS = {background: '#ffffff', text: '#1f2328', primary: '#1f2328', secondary: '#57606a', accent: '#2f6feb', muted: '#f3f4f6'};
const DEFAULT_FONT = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif';

// ----------------------------------------------------------------------------- paths and types

/** A path inside a design system: safe (zip.js safeName), no hidden segment, or null. */
export function cleanPath(p) {
  const n = safeName(String(p ?? '').trim().replace(/^\.\/+/, ''));
  if (!n || n.length > 300) return null;
  const parts = n.split('/');
  if (parts.length > 8 || parts.some((x) => x.startsWith('.') || x.length > 120)) return null;
  return n;
}
const ext = (p) => (String(p).match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
const TYPES = {md: 'document', markdown: 'document', txt: 'document', html: 'document', htm: 'document', pdf: 'document',
  json: 'data', css: 'data', js: 'data', jsx: 'data', ts: 'data', tsx: 'data', mjs: 'data', csv: 'data', yaml: 'data', yml: 'data', xml: 'data',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', ico: 'image',
  woff: 'font', woff2: 'font', ttf: 'font', otf: 'font'};
export const fileType = (p) => TYPES[ext(p)] ?? (/^licen[cs]e/i.test(String(p).split('/').pop()) ? 'document' : 'other');
const MIMES = {md: 'text/markdown', markdown: 'text/markdown', txt: 'text/plain', html: 'text/html', htm: 'text/html', pdf: 'application/pdf',
  json: 'application/json', css: 'text/css', csv: 'text/csv', js: 'text/plain', jsx: 'text/plain', ts: 'text/plain', tsx: 'text/plain', mjs: 'text/plain', yaml: 'text/plain', yml: 'text/plain', xml: 'text/plain',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf'};
export const mimeOf = (p) => MIMES[ext(p)] ?? (fileType(p) === 'document' ? 'text/plain' : 'application/octet-stream');
const SANDBOX_CSP = "sandbox allow-scripts; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; frame-ancestors 'self'";

// ----------------------------------------------------------------------------- tokens

const cssText = (v, n = 160) => {
  const s = String(v ?? '').trim();
  if (!s || s.length > n || /[;{}<>\\]|\/\*|\*\/|url\s*\(|expression\s*\(|@import/i.test(s)) return '';
  return s;
};
const cssValue = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : cssText(v));
const COLOR = /^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([0-9a-z.,%\s/+-]{1,80}\)|transparent|currentcolor|[a-z]{3,20})$/i;
const colorValue = (v) => { const s = String(v ?? '').trim(); return COLOR.test(s) ? s : ''; };
const tokenName = (v) => String(v ?? '').trim().replace(/^--/, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const usageText = (v) => oneLine(v, 300);
const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
const GROUPS = ['spacing', 'radius', 'size', 'border', 'shadow'];

/** tokens.json as we read it: every field checked, unknown ones dropped. */
export function cleanTokens(input, fallbackName = 'Untitled design system') {
  const t = input && typeof input === 'object' ? input : {};
  let themes = list(t.color?.themes, 8).map((x) => ({id: tokenName(x?.id ?? x?.name), name: oneLine(x?.name ?? x?.id, 40)})).filter((x) => x.id);
  if (!themes.length) themes = [{id: 'light', name: 'Light'}];
  themes = themes.filter((x, i) => themes.findIndex((y) => y.id === x.id) === i);
  const colors = list(t.color?.tokens, 500).map((x) => {
    const name = tokenName(x?.name);
    let value = {};
    if (typeof x?.value === 'string') value[themes[0].id] = colorValue(x.value);
    else for (const th of themes) value[th.id] = colorValue(x?.value?.[th.id]);
    value = Object.fromEntries(Object.entries(value).filter(([, v]) => v));
    return {name, value, usage: usageText(x?.usage)};
  }).filter((x) => x.name && Object.keys(x.value).length);
  const fam = t.type?.families ?? {};
  const families = {};
  for (const k of ['sans', 'serif', 'mono']) { const v = cssText(fam[k], 200); if (v) families[k] = v; }
  const fonts = list(t.type?.fonts, 60).map((f) => ({family: cssText(f?.family, 80).replace(/["']/g, ''), file: cleanPath(f?.file) ?? '', weight: cssValue(f?.weight ?? 400) || 400, style: /^(normal|italic|oblique)$/.test(String(f?.style)) ? String(f.style) : 'normal'})).filter((f) => f.family && f.file);
  const groups = list(t.type?.groups, 20).map((g) => ({
    name: oneLine(g?.name, 60) || 'Text', family: cssText(g?.family, 200) || 'sans', note: oneLine(g?.note, 300),
    styles: list(g?.styles, 40).map((s) => ({name: oneLine(s?.name, 60), fontSize: cssValue(s?.fontSize) || 16, lineHeight: cssValue(s?.lineHeight) || 1.4, fontWeight: cssValue(s?.fontWeight) || 400,
      letterSpacing: cssValue(s?.letterSpacing) || 0, sample: oneLine(s?.sample, 200), usage: usageText(s?.usage)})).filter((s) => s.name),
  }));
  const out = {name: oneLine(t.name, 80) || fallbackName, version: oneLine(t.version, 20) || '1.0.0', color: {themes, tokens: colors}, type: {fonts, families, groups}};
  for (const k of GROUPS) {
    const g = t[k];
    out[k] = {note: oneLine(g?.note, 300), tokens: list(g?.tokens, 200).map((x) => ({name: tokenName(x?.name), value: cssValue(x?.value), usage: usageText(x?.usage)})).filter((x) => x.name && x.value !== '')};
  }
  if (t.summary && typeof t.summary === 'object') {
    const s = t.summary;
    const sum = {};
    if (s.colors && typeof s.colors === 'object') sum.colors = Object.fromEntries(Object.keys(DEFAULT_COLORS).map((k) => [k, toHex(s.colors[k])]).filter(([, v]) => v));
    if (s.fonts && typeof s.fonts === 'object') sum.fonts = Object.fromEntries(['heading', 'body'].map((k) => [k, cssText(s.fonts[k], 200)]).filter(([, v]) => v));
    if (Number.isFinite(Number(s.radius)) && s.radius !== '' && s.radius !== null) sum.radius = Math.max(0, Math.min(64, Math.round(Number(s.radius))));
    if (typeof s.notes === 'string') sum.notes = s.notes.slice(0, 1000);
    out.summary = sum;
  }
  return out;
}

/** A colour as #rrggbb when it is one (#rgb, #rrggbb, #rrggbbaa, rgb()/rgba()), else ''. */
export function toHex(v) {
  const s = String(v ?? '').trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,4})$/);
  if (m) return '#' + m[1].slice(0, 3).split('').map((c) => c + c).join('');
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/);
  if (m) return '#' + m[1];
  m = s.match(/^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/);
  if (m) return '#' + [m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('');
  return '';
}
const px = (v) => {
  const s = String(v ?? '').trim();
  const m = s.match(/^(-?[\d.]+)\s*(px|rem|em)?$/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] === 'rem' || m[2] === 'em' ? 16 : 1));
};

const ROLES = {
  background: [/^(background|bg|ground|canvas|paper)$/, /(^|-)(background|bg|ground)(-|$)/, /(^|-)(surface|canvas|paper|base)(-|$)/],
  text: [/^(text|ink|fg|foreground)$/, /(^|-)(text|ink|fg|foreground)(-|$)/, /(^|-)label(-|$)/],
  primary: [/^(primary|brand)$/, /(^|-)(primary|brand)(-|$)/],
  secondary: [/^secondary$/, /(^|-)secondary(-|$)/],
  accent: [/^(accent|highlight)$/, /(^|-)(accent|highlight)(-|$)/],
  muted: [/^(muted|subtle)$/, /(^|-)(muted|subtle|sunken)(-|$)/, /(^|-)(neutral|gray|grey)(-|$)/],
};
const firstLine = (md) => {
  for (const block of String(md ?? '').split(/\n\s*\n/)) {
    const b = block.trim();
    if (!b || /^(#|```|---|\||!\[|<)/.test(b)) continue;
    return oneLine(b.replace(/[*_`]/g, ''), 300);
  }
  return '';
};

/** The summary the kinds read, guessed from token names and overridden by tokens.summary. */
export function summarize(id, tokensInput, readme = '') {
  const t = cleanTokens(tokensInput);
  const theme = t.color.themes[0].id;
  const used = new Set();
  const colors = {};
  for (const [role, tests] of Object.entries(ROLES)) {
    for (const re of tests) {
      const hit = t.color.tokens.find((x) => !used.has(x.name) && re.test(x.name) && toHex(x.value[theme] ?? Object.values(x.value)[0]));
      if (hit) { used.add(hit.name); colors[role] = toHex(hit.value[theme] ?? Object.values(hit.value)[0]); break; }
    }
  }
  if (!colors.secondary && colors.text) colors.secondary = colors.text;
  if (!colors.primary && colors.text) colors.primary = colors.text;
  const fam = t.type.families;
  const headingGroup = t.type.groups.find((g) => /display|head|title/i.test(g.name));
  const famOf = (f) => fam[f] ?? (/^(sans|serif|mono)$/.test(f) ? '' : f);
  const heading = (headingGroup && famOf(headingGroup.family)) || fam.serif || fam.sans || DEFAULT_FONT;
  const body = fam.sans || fam.serif || DEFAULT_FONT;
  const r = t.radius.tokens.map((x) => px(x.value)).find((n) => n !== null && n < 999);
  const o = t.summary ?? {};
  return {id, name: t.name,
    colors: {...DEFAULT_COLORS, ...colors, ...(o.colors ?? {})},
    fonts: {heading, body, ...(o.fonts ?? {})},
    radius: o.radius ?? (r === undefined ? 8 : Math.max(0, Math.min(64, r))),
    notes: o.notes ?? firstLine(readme)};
}

/** tokens.css: one custom property per token, the first theme on :root, @font-face per font. */
export function tokensCss(tokensInput) {
  const t = cleanTokens(tokensInput);
  const note = (u) => (u ? ' /* ' + u.replace(/\*\//g, '* /') + ' */' : '');
  const lines = ['/* Made from tokens.json on every save: edit tokens.json instead. */'];
  for (const f of t.type.fonts) {
    const format = {woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype'}[ext(f.file)] ?? 'woff2';
    lines.push('@font-face { font-family: "' + f.family + '"; src: url("' + encodeURI(f.file) + '") format("' + format + '"); font-weight: ' + f.weight + '; font-style: ' + f.style + '; font-display: swap; }');
  }
  const [first, ...rest] = t.color.themes;
  lines.push(':root, [data-theme="' + first.id + '"] {');
  for (const c of t.color.tokens) { const v = c.value[first.id] ?? Object.values(c.value)[0]; lines.push('  --' + c.name + ': ' + v + ';' + note(c.usage)); }
  for (const [k, v] of Object.entries(t.type.families)) lines.push('  --font-' + k + ': ' + v + ';');
  for (const g of GROUPS) for (const x of t[g].tokens) lines.push('  --' + x.name + ': ' + (typeof x.value === 'number' && g !== 'border' ? x.value + 'px' : x.value) + ';' + note(x.usage));
  lines.push('}');
  for (const th of rest) {
    const own = t.color.tokens.filter((c) => c.value[th.id]);
    if (!own.length) continue;
    lines.push('[data-theme="' + th.id + '"] {', ...own.map((c) => '  --' + c.name + ': ' + c.value[th.id] + ';'), '}');
  }
  for (const g of t.type.groups) {
    const family = t.type.families[g.family] ? 'var(--font-' + g.family + ')' : g.family;
    for (const s of g.styles) {
      const unit = (v, u) => (typeof v === 'number' ? v + u : v);
      lines.push('.type-' + tokenName(s.name) + ' { font-family: ' + family + '; font-size: ' + unit(s.fontSize, 'px') + '; line-height: ' + s.lineHeight + '; font-weight: ' + s.fontWeight + '; letter-spacing: ' + unit(s.letterSpacing, 'em') + '; }');
    }
  }
  return lines.join('\n') + '\n';
}

// ----------------------------------------------------------------------------- built-in systems

const BUILTIN_SPECS = [
  {key: 'neutral', name: 'Neutral', notes: 'Quiet and clear: near-black type, one blue accent, plenty of white space.', radius: 8, heading: 'sans',
    families: {sans: DEFAULT_FONT, mono: 'ui-monospace, SFMono-Regular, Menlo, monospace'},
    light: {background: '#ffffff', surface: '#f6f7f9', text: '#1f2328', 'text-muted': '#57606a', primary: '#1f2328', secondary: '#57606a', accent: '#2f6feb', muted: '#f3f4f6', border: '#d0d7de'},
    dark: {background: '#0d1117', surface: '#161b22', text: '#e6edf3', 'text-muted': '#8d96a0', primary: '#e6edf3', secondary: '#8d96a0', accent: '#4c8dff', muted: '#21262d', border: '#30363d'}},
  {key: 'editorial', name: 'Editorial', notes: 'Serif headings on warm paper, an orange accent used sparingly.', radius: 4, heading: 'serif',
    families: {sans: DEFAULT_FONT, serif: 'Georgia, "Times New Roman", serif'},
    light: {background: '#fbf8f3', surface: '#f4eee4', text: '#1b1b1b', 'text-muted': '#6b6257', primary: '#1b1b1b', secondary: '#6b6257', accent: '#c2410c', muted: '#efe9df', border: '#ddd3c4'},
    dark: {background: '#1a1816', surface: '#24211e', text: '#f1ece4', 'text-muted': '#a89f93', primary: '#f1ece4', secondary: '#a89f93', accent: '#f0773a', muted: '#2e2a26', border: '#3d3833'}},
  {key: 'ocean', name: 'Ocean', notes: 'Deep blues and teal, a coral accent for highlights.', radius: 12, heading: 'sans',
    families: {sans: 'Avenir, "Avenir Next", ' + DEFAULT_FONT},
    light: {background: '#f4fafb', surface: '#e8f3f5', text: '#0b2230', 'text-muted': '#4a6572', primary: '#0b3954', secondary: '#087e8b', accent: '#ff5a5f', muted: '#dcecef', border: '#c2dbe0'},
    dark: {background: '#061823', surface: '#0b2433', text: '#e3f1f5', 'text-muted': '#8fb0bc', primary: '#7cc4e4', secondary: '#2bb3c0', accent: '#ff7a7e', muted: '#12303f', border: '#1c4052'}},
  {key: 'forest', name: 'Forest', notes: 'Greens and cream with a golden accent; calm and natural.', radius: 10, heading: 'serif',
    families: {sans: DEFAULT_FONT, serif: 'Palatino, "Palatino Linotype", "Book Antiqua", serif'},
    light: {background: '#f7f6ef', surface: '#eeede2', text: '#1f2a1d', 'text-muted': '#5b6a55', primary: '#2d4a2b', secondary: '#7a9a65', accent: '#e0a526', muted: '#e5e8d8', border: '#cfd4bd'},
    dark: {background: '#141a13', surface: '#1c241b', text: '#e8ecdf', 'text-muted': '#a3b09a', primary: '#9cc48f', secondary: '#7a9a65', accent: '#f0bb45', muted: '#253024', border: '#34412f'}},
  {key: 'mono', name: 'Mono', notes: 'Black and white only, strong type, square corners.', radius: 0, heading: 'sans',
    families: {sans: 'Helvetica, Arial, sans-serif', mono: 'ui-monospace, Menlo, monospace'},
    light: {background: '#ffffff', surface: '#f5f5f5', text: '#000000', 'text-muted': '#4b4b4b', primary: '#000000', secondary: '#4b4b4b', accent: '#000000', muted: '#ededed', border: '#000000'},
    dark: {background: '#000000', surface: '#111111', text: '#ffffff', 'text-muted': '#b5b5b5', primary: '#ffffff', secondary: '#b5b5b5', accent: '#ffffff', muted: '#1c1c1c', border: '#ffffff'}},
];
const COLOR_USAGE = {background: 'Page and slide background', surface: 'Cards, panels and raised areas', text: 'Body text and headings', 'text-muted': 'Captions, labels and secondary text',
  primary: 'Primary buttons and key shapes', secondary: 'Secondary elements and supporting shapes', accent: 'Links, highlights and one focal point per view', muted: 'Quiet fills: table stripes, tags, inputs', border: 'Dividers and outlines'};

function builtinTokens(spec) {
  const r = spec.radius;
  return {
    name: spec.name, version: '1.0.0',
    color: {themes: [{id: 'light', name: 'Light'}, {id: 'dark', name: 'Dark'}],
      tokens: Object.keys(spec.light).map((k) => ({name: k, value: {light: spec.light[k], dark: spec.dark[k]}, usage: COLOR_USAGE[k]}))},
    type: {fonts: [], families: spec.families, groups: [
      {name: 'Display', family: spec.heading, note: 'Headlines and slide titles.', styles: [
        {name: 'Display', fontSize: 48, lineHeight: 1.1, fontWeight: 700, letterSpacing: -0.02, sample: 'Make the point first', usage: 'Cover slides and hero titles'},
        {name: 'Heading 1', fontSize: 34, lineHeight: 1.2, fontWeight: 650, letterSpacing: -0.01, sample: 'A clear page title', usage: 'Page and slide titles'},
        {name: 'Heading 2', fontSize: 26, lineHeight: 1.25, fontWeight: 600, letterSpacing: 0, sample: 'A section heading', usage: 'Sections'},
        {name: 'Heading 3', fontSize: 20, lineHeight: 1.3, fontWeight: 600, letterSpacing: 0, sample: 'A smaller heading', usage: 'Cards and sub-sections'}]},
      {name: 'Body', family: 'sans', note: 'Reading text and interface labels.', styles: [
        {name: 'Body large', fontSize: 18, lineHeight: 1.55, fontWeight: 400, letterSpacing: 0, sample: 'An opening paragraph that sets the scene.', usage: 'Lead paragraphs'},
        {name: 'Body', fontSize: 16, lineHeight: 1.55, fontWeight: 400, letterSpacing: 0, sample: 'The quick brown fox jumps over the lazy dog.', usage: 'Running text'},
        {name: 'Small', fontSize: 14, lineHeight: 1.45, fontWeight: 400, letterSpacing: 0, sample: 'Supporting details and labels.', usage: 'Labels and table cells'},
        {name: 'Caption', fontSize: 12, lineHeight: 1.4, fontWeight: 500, letterSpacing: 0.02, sample: 'Source: sample data', usage: 'Captions and footnotes'}]},
    ]},
    spacing: {note: 'A 4 px grid. Use the larger steps between sections.', tokens: [4, 8, 12, 16, 24, 32, 48, 64].map((v, i) => ({name: 'space-' + (i + 1), value: v + 'px', usage: i < 2 ? 'Inside small controls' : i < 4 ? 'Between related items' : 'Between groups and sections'}))},
    radius: {note: 'Corners stay consistent across components.', tokens: [
      {name: 'radius-md', value: r + 'px', usage: 'Buttons, inputs and cards'}, {name: 'radius-sm', value: Math.round(r / 2) + 'px', usage: 'Tags and small chips'},
      {name: 'radius-lg', value: r * 2 + 'px', usage: 'Dialogs and large panels'}, {name: 'radius-full', value: r ? '999px' : '0px', usage: 'Pills and avatars'}]},
    size: {note: 'Control heights and icon sizes.', tokens: [{name: 'size-control-sm', value: '28px', usage: 'Compact buttons'}, {name: 'size-control', value: '36px', usage: 'Buttons and inputs'}, {name: 'size-control-lg', value: '44px', usage: 'Touch targets'}, {name: 'size-icon', value: '20px', usage: 'Icons'}]},
    border: {note: 'Thin lines in the border colour.', tokens: [{name: 'border-thin', value: '1px solid var(--border)', usage: 'Dividers, cards, inputs'}, {name: 'border-strong', value: '2px solid var(--text)', usage: 'Focus and emphasis'}]},
    shadow: {note: 'Use shadows sparingly, for things that float.', tokens: [{name: 'shadow-sm', value: '0 1px 2px rgba(0,0,0,0.08)', usage: 'Cards'}, {name: 'shadow-md', value: '0 6px 18px rgba(0,0,0,0.12)', usage: 'Menus and popovers'}, {name: 'shadow-lg', value: '0 18px 48px rgba(0,0,0,0.18)', usage: 'Dialogs'}]},
  };
}
const BUNDLE_CSS = [
  '/* Component styles shared by the previews; they read tokens.css. */',
  '.ds-button { display: inline-flex; align-items: center; gap: var(--space-2); height: var(--size-control); padding: 0 var(--space-4); border: 1px solid transparent; border-radius: var(--radius-md); background: var(--primary); color: var(--background); font: 600 14px/1 var(--font-sans); cursor: pointer; }',
  '.ds-button--secondary { background: transparent; color: var(--text); border: var(--border-thin); }',
  '.ds-button--accent { background: var(--accent); color: var(--background); }',
  '.ds-card { max-width: 320px; padding: var(--space-5); border: var(--border-thin); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); color: var(--text); font-family: var(--font-sans); }',
  '.ds-card h3 { margin: 0 0 var(--space-2); font-size: 18px; } .ds-card p { margin: 0; color: var(--text-muted); font-size: 14px; line-height: 1.5; }',
  '.ds-heading { margin: 0 0 var(--space-3); color: var(--text); }',
].join('\n') + '\n';
const COMPONENTS = {
  Button: {group: 'Actions', summary: 'Starts an action. One primary button per view.',
    props: '| Prop | Values | Default |\n| --- | --- | --- |\n| variant | primary, secondary, accent | primary |\n| size | sm, md, lg | md |\n| disabled | true, false | false |',
    example: '<button class="ds-button">Save changes</button>\n<button class="ds-button ds-button--secondary">Cancel</button>',
    body: '<button class="ds-button">Save changes</button> <button class="ds-button ds-button--secondary">Cancel</button> <button class="ds-button ds-button--accent">Try it</button>'},
  Card: {group: 'Layout', summary: 'Groups a title, a short text and an action on a raised surface.',
    props: '| Prop | Values | Default |\n| --- | --- | --- |\n| title | text | none |\n| children | content | none |\n| action | a Button | none |',
    example: '<div class="ds-card">\n  <h3>Weekly summary</h3>\n  <p>Three items need a review before Friday.</p>\n</div>',
    body: '<div class="ds-card"><h3>Weekly summary</h3><p>Three items need a review before Friday.</p><p style="margin-top:12px"><button class="ds-button ds-button--secondary">Open</button></p></div>'},
  Heading: {group: 'Typography', summary: 'Titles in the type scale: Display, Heading 1 to 3.',
    props: '| Prop | Values | Default |\n| --- | --- | --- |\n| level | display, 1, 2, 3 | 1 |',
    example: '<h1 class="ds-heading type-heading-1">A clear page title</h1>',
    body: '<h1 class="ds-heading type-display">Make the point first</h1><h2 class="ds-heading type-heading-1">A clear page title</h2><h3 class="ds-heading type-heading-2">A section heading</h3><h4 class="ds-heading type-heading-3">A smaller heading</h4>'},
};
/** A self-contained preview page: tokens.css and bundle.css inlined in marked style elements. */
export function previewHtml(title, body, css, bundle = '') {
  return '<!doctype html>\n<html><head><meta charset="utf-8"><title>' + title.replace(/[<&]/g, '') + '</title>\n<style data-tokens>\n' + css + '</style>\n<style data-bundle>\n' + bundle + '</style>\n'
    + '<style>body { margin: 0; padding: 24px; background: var(--background); color: var(--text); font-family: var(--font-sans, system-ui, sans-serif); }</style>\n</head>\n<body>\n' + body + '\n</body></html>\n';
}
function builtinReadme(spec) {
  return '# ' + spec.name + '\n\n' + spec.notes + '\n\n## Principles\n\n- Say one thing per slide, screen or section.\n- Use the accent colour for a single focal point; everything else stays quiet.\n- Keep generous space: use the spacing scale, never arbitrary gaps.\n\n'
    + '## Colour\n\nBackground and text carry most of the page. Primary is for main actions and key shapes, secondary for supporting ones, muted for quiet fills. A dark theme ships with the same token names.\n\n'
    + '## Type\n\n' + (spec.heading === 'serif' ? 'Headings use the serif family; body text uses the sans family.' : 'One sans family for headings and body; hierarchy comes from size and weight.') + ' Follow the scale in Typography.\n\n'
    + '## Layout\n\nCorners use a ' + spec.radius + ' px radius. Align to the 4 px grid.\n\n## Components\n\nButton, Card and Heading. Their previews show the intended look; reuse their classes from components/bundle.css.\n';
}
function builtinFiles(spec) {
  const tokens = builtinTokens(spec);
  const css = tokensCss(tokens);
  const files = {'README.md': builtinReadme(spec), 'tokens.json': JSON.stringify(tokens, null, 2) + '\n', 'tokens.css': css, 'components/bundle.css': BUNDLE_CSS};
  for (const [name, c] of Object.entries(COMPONENTS)) {
    files['components/' + name + '/README.md'] = '# ' + name + '\n\nGroup: ' + c.group + '\n\n' + c.summary + '\n\n## Props\n\n' + c.props + '\n\n## Example\n\n```html\n' + c.example + '\n```\n';
    files['components/' + name + '/preview.html'] = previewHtml(name, c.body, css, BUNDLE_CSS);
  }
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]));
}
function starterFiles(name) {
  const spec = BUILTIN_SPECS[0];
  const tokens = {name, version: '1.0.0', color: {themes: [{id: 'light', name: 'Light'}], tokens: ['background', 'text', 'primary', 'accent', 'muted'].map((k) => ({name: k, value: {light: spec.light[k]}, usage: COLOR_USAGE[k]}))},
    type: {fonts: [], families: {sans: DEFAULT_FONT}, groups: []}, spacing: {note: '', tokens: []}, radius: {note: '', tokens: [{name: 'radius-md', value: '8px', usage: 'Buttons, inputs and cards'}]}, size: {note: '', tokens: []}, border: {note: '', tokens: []}, shadow: {note: '', tokens: []}};
  return {'README.md': Buffer.from('# ' + name + '\n\nDescribe the look and feel in a sentence or two.\n\n## Principles\n\n## Colour\n\n## Type\n\n## Layout\n\n## Components\n'), 'tokens.json': Buffer.from(JSON.stringify(tokens, null, 2) + '\n')};
}

// ----------------------------------------------------------------------------- manifest

function componentInfo(name, readme) {
  const text = String(readme ?? '');
  const group = oneLine(text.match(/^group:\s*(.+)$/im)?.[1], 60) || 'Components';
  const body = text.replace(/^---[\s\S]*?---\s*/, '').split(/\n\s*\n/).map((b) => b.trim()).filter((b) => b && !/^(#|group:|```|\||<|!\[)/i.test(b));
  return {name, group, summary: oneLine((body[0] ?? '').replace(/[*_`]/g, ''), 240)};
}
/** manifest.json for a set of files ({path: Buffer | null}; null: present, content not needed). */
export function buildManifest(paths, read) {
  const files = paths.filter((p) => p !== 'manifest.json').sort();
  let tokens = {};
  try { tokens = JSON.parse(read('tokens.json') ?? '{}'); } catch { tokens = {}; }
  const names = [...new Set(files.filter((p) => /^components\/[^/]+\//.test(p)).map((p) => p.split('/')[1]))].sort();
  const components = names.map((n) => componentInfo(n, read('components/' + n + '/README.md')));
  const groups = new Map();
  for (const p of files.filter((x) => x.startsWith('assets/'))) {
    const parts = p.split('/');
    const g = parts.length > 2 ? parts[1] : 'Assets';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({path: p});
  }
  const clean = cleanTokens(tokens);
  return {manifestVersion: 3, name: clean.name, namespace: slug(clean.name) || 'design-system', files, components,
    assetGroups: [...groups.entries()].map(([name, f]) => ({name, files: f})), summary: summarize('', tokens, read('README.md') ?? '')};
}

// ----------------------------------------------------------------------------- the store

export function createDesignSystems({home = process.env.DSH_HOME ?? join(homedir(), '.dsh'), optional = () => undefined, workspaceFor = null} = {}) {
  const root = join(home, 'artifacts', 'design-systems');
  const dirOf = (id) => join(root, id);
  let builtins = null;
  const builtinMap = () => (builtins ??= new Map(BUILTIN_SPECS.map((s) => ['builtin-' + s.key, builtinFiles(s)])));
  const locks = new Map();
  const lock = (id, fn) => {
    const run = (locks.get(id) ?? Promise.resolve()).then(fn);
    locks.set(id, run.catch(() => {}));
    return run;
  };
  let migrated = null;

  async function atomicWrite(file, data) {
    await mkdir(join(file, '..'), {recursive: true, mode: 0o700});
    const tmp = file + '.' + process.pid + '.' + randomUUID().slice(0, 6) + '.tmp';
    await writeFile(tmp, data, {mode: 0o600});
    await rename(tmp, file);
  }
  const ownId = (id) => {
    const s = String(id ?? '');
    if (isBuiltin(s)) { if (!builtinMap().has(s)) throw bad('No such design system.', 404); throw bad('Built-in design systems are read-only: duplicate it to change it.'); }
    if (!ID.test(s)) throw bad('No such design system.', 404);
    return s;
  };
  /** The files of an own system: [{path, bytes}], hidden entries and links skipped. */
  async function walk(id) {
    const base = dirOf(id);
    const out = [];
    const visit = async (rel) => {
      let entries;
      try { entries = await readdir(join(base, rel), {withFileTypes: true}); } catch (e) { if (rel === '') throw bad('No such design system.', 404); return; }
      for (const e of entries) {
        if (e.name.startsWith('.') || e.name.endsWith('.tmp') || out.length > LIMITS.files * 2) continue;
        const p = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) await visit(p);
        else if (e.isFile()) out.push({path: p, bytes: (await stat(join(base, p))).size});
      }
    };
    await visit('');
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  async function readOwn(id, path) { try { return await readFile(join(dirOf(id), path)); } catch { return null; } }

  async function migrateOld() {
    const file = join(home, 'artifacts', 'design-systems.json');
    let old;
    try { old = JSON.parse(await readFile(file, 'utf8')); } catch { return; }
    for (const s of Array.isArray(old?.systems) ? old.systems : []) {
      if (!ID.test(String(s?.id ?? '')) || await exists(s.id)) continue;
      const c = s.colors ?? {};
      const family = (f) => (/georgia|times|palatino/i.test(f) ? f + ', serif' : /menlo/i.test(f) ? f + ', monospace' : (f || 'Inter') + ', system-ui, sans-serif');
      const tokens = {name: oneLine(s.name, 80) || 'My design system', version: '1.0.0', color: {themes: [{id: 'light', name: 'Light'}], tokens: Object.keys(DEFAULT_COLORS).map((k) => ({name: k, value: {light: toHex(c[k]) || DEFAULT_COLORS[k]}, usage: ''}))},
        type: {fonts: [], families: {sans: family(s.fonts?.body), ...(s.fonts?.heading !== s.fonts?.body ? {serif: family(s.fonts?.heading)} : {})}, groups: [{name: 'Display', family: s.fonts?.heading !== s.fonts?.body ? 'serif' : 'sans', note: '', styles: []}]},
        radius: {note: '', tokens: [{name: 'radius-md', value: (Number(s.radius) || 0) + 'px', usage: ''}]}};
      await saveAll(s.id, {'README.md': Buffer.from('# ' + tokens.name + '\n\n' + String(s.notes ?? '') + '\n'), 'tokens.json': Buffer.from(JSON.stringify(tokens, null, 2) + '\n')});
    }
    await rename(file, file + '.migrated').catch(() => {});
  }
  const ready = () => (migrated ??= migrateOld().catch(() => {}));
  async function exists(id) { try { return (await stat(join(dirOf(id), 'manifest.json'))).isFile(); } catch { return false; } }
  async function ownIds() {
    let names = [];
    try { names = await readdir(root); } catch { names = []; }
    return names.filter((n) => ID.test(n));
  }

  /** Makes tokens.css (when asked or missing), refreshes previews' inlined tokens, writes manifest.json. */
  async function regenerate(id, {css = false} = {}) {
    const base = dirOf(id);
    const tokensRaw = (await readOwn(id, 'tokens.json'))?.toString('utf8') ?? '{}';
    let tokens;
    try { tokens = JSON.parse(tokensRaw); } catch { tokens = {}; }
    let files = await walk(id);
    if (css || !files.some((f) => f.path === 'tokens.css')) {
      const out = tokensCss(tokens);
      await atomicWrite(join(base, 'tokens.css'), out);
      const bundle = (await readOwn(id, 'components/bundle.css'))?.toString('utf8');
      for (const f of files.filter((x) => /^components\/[^/]+\/preview\.html$/.test(x.path))) {
        const html = (await readOwn(id, f.path))?.toString('utf8') ?? '';
        let next = html.replace(/(<style data-tokens>\n?)[\s\S]*?(<\/style>)/, (_m, a, b) => a + out + b);
        if (bundle !== undefined) next = next.replace(/(<style data-bundle>\n?)[\s\S]*?(<\/style>)/, (_m, a, b) => a + bundle + b);
        if (next !== html) await atomicWrite(join(base, f.path), next);
      }
      files = await walk(id);
    }
    const texts = new Map();
    for (const f of files) if (f.path === 'README.md' || f.path === 'tokens.json' || /^components\/[^/]+\/README\.md$/.test(f.path)) texts.set(f.path, (await readOwn(id, f.path))?.toString('utf8') ?? '');
    const manifest = buildManifest(files.map((f) => f.path), (p) => texts.get(p) ?? null);
    manifest.summary.id = id;
    await atomicWrite(join(base, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
  }
  function checkSize(files) {
    if (files.length > LIMITS.files) throw bad('A design system holds ' + LIMITS.files + ' files at most.', 413);
    if (files.reduce((n, f) => n + f.bytes, 0) > LIMITS.bytes) throw bad('A design system holds 100 MB at most.', 413);
  }
  /** A new own system from a map of files. */
  async function saveAll(id, files) {
    const entries = Object.entries(files).map(([p, d]) => [cleanPath(p), d]).filter(([p]) => p && p !== 'manifest.json');
    checkSize(entries.map(([path, d]) => ({path, bytes: d.length})));
    await mkdir(dirOf(id), {recursive: true, mode: 0o700});
    for (const [p, d] of entries) await atomicWrite(join(dirOf(id), p), d);
    if (!entries.some(([p]) => p === 'tokens.json')) await atomicWrite(join(dirOf(id), 'tokens.json'), JSON.stringify({...starterTokensJson(), name: 'Imported design system'}, null, 2) + '\n');
    return regenerate(id, {css: !entries.some(([p]) => p === 'tokens.css')});
  }
  const starterTokensJson = () => JSON.parse(starterFiles('x')['tokens.json'].toString('utf8'));
  async function newId() {
    await ready();
    if ((await ownIds()).length >= LIMITS.systems) throw bad('Fifty design systems at most: delete one first.');
    return 'ds-' + randomUUID().replace(/-/g, '').slice(0, 10);
  }
  async function setName(files, name) {
    let t = {};
    try { t = JSON.parse(files['tokens.json']?.toString('utf8') ?? '{}'); } catch { t = {}; }
    if (!t || typeof t !== 'object' || Array.isArray(t)) t = {};
    files['tokens.json'] = Buffer.from(JSON.stringify({...t, name}, null, 2) + '\n');
    return files;
  }

  // ------------------------------------------------------------------- reading

  async function manifestOf(id) {
    if (isBuiltin(id)) {
      const files = builtinMap().get(id);
      if (!files) return null;
      const m = buildManifest(Object.keys(files), (p) => files[p]?.toString('utf8') ?? null);
      m.summary.id = id;
      return m;
    }
    if (!ID.test(String(id ?? ''))) return null;
    const raw = await readOwn(id, 'manifest.json');
    if (raw) { try { const m = JSON.parse(raw.toString('utf8')); m.summary = {...m.summary, id}; return m; } catch { /* regenerate */ } }
    try { return await lock(id, () => regenerate(id)); } catch { return null; }
  }
  async function updatedOf(id) { try { return (await stat(join(dirOf(id), 'manifest.json'))).mtime.toISOString(); } catch { return null; } }
  const row = (id, m, updatedAt) => ({id, name: m.name, builtin: isBuiltin(id), updatedAt, summary: m.summary,
    components: m.components.length, assets: m.assetGroups.reduce((n, g) => n + g.files.length, 0), files: m.files.length});
  async function list() {
    await ready();
    const out = [];
    for (const id of builtinMap().keys()) out.push(row(id, await manifestOf(id), null));
    const own = [];
    for (const id of await ownIds()) { const m = await manifestOf(id); if (m) own.push(row(id, m, await updatedOf(id))); }
    own.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return [...out, ...own];
  }
  /** The summary the kinds read, or null. */
  async function summaryOf(id) { if (!id) return null; await ready(); return (await manifestOf(String(id)))?.summary ?? null; }
  async function fileList(id) {
    if (isBuiltin(id)) return Object.entries(builtinMap().get(id) ?? {}).map(([path, d]) => ({path, bytes: d.length})).concat([{path: 'manifest.json', bytes: 0}]).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return walk(id);
  }
  async function readFileOf(id, path) {
    const p = cleanPath(path);
    if (!p) throw bad('That path is not allowed.');
    if (isBuiltin(id)) {
      const files = builtinMap().get(id);
      if (!files) throw bad('No such design system.', 404);
      if (p === 'manifest.json') return Buffer.from(JSON.stringify(await manifestOf(id), null, 2) + '\n');
      if (!files[p]) throw bad('No such file.', 404);
      return files[p];
    }
    if (!ID.test(String(id ?? ''))) throw bad('No such design system.', 404);
    const full = join(dirOf(id), p);
    if (!full.startsWith(dirOf(id) + sep)) throw bad('That path is not allowed.');
    try { if (!(await lstat(full)).isFile()) throw new Error('x'); } catch { throw bad('No such file.', 404); }
    return readFile(full);
  }
  async function item(id) {
    await ready();
    const m = await manifestOf(String(id ?? ''));
    if (!m) throw bad('No such design system.', 404);
    const text = async (p) => { try { return (await readFileOf(id, p)).toString('utf8'); } catch { return ''; } };
    let tokens;
    try { tokens = cleanTokens(JSON.parse(await text('tokens.json') || '{}'), m.name); } catch { tokens = cleanTokens({}, m.name); }
    const files = (await fileList(id)).map((f) => ({...f, type: fileType(f.path)}));
    const assets = new Map();
    for (const f of files.filter((x) => x.path.startsWith('assets/'))) {
      const parts = f.path.split('/');
      const g = parts.length > 2 ? parts[1] : 'Assets';
      if (!assets.has(g)) assets.set(g, []);
      assets.get(g).push(f);
    }
    const components = [];
    for (const c of m.components) components.push({...c, readme: await text('components/' + c.name + '/README.md'), preview: files.some((f) => f.path === 'components/' + c.name + '/preview.html')});
    return {system: {id, name: m.name, builtin: isBuiltin(id), updatedAt: isBuiltin(id) ? null : await updatedOf(id), summary: m.summary},
      readme: await text('README.md'), tokens, components, assets: [...assets.entries()].map(([group, f]) => ({group, files: f})), files};
  }
  async function exportZip(id) {
    const m = await manifestOf(String(id ?? ''));
    if (!m) throw bad('No such design system.', 404);
    const top = slug(m.name) || 'design-system';
    const out = [];
    for (const f of await fileList(id)) out.push({name: top + '/' + f.path, data: await readFileOf(id, f.path)});
    return {name: top + '.zip', bytes: writeZip(out)};
  }

  // ------------------------------------------------------------------- changing

  async function create({name, from} = {}) {
    const id = await newId();
    let files;
    let title = oneLine(name, 80);
    if (from) {
      if (isBuiltin(from)) { const b = builtinMap().get(String(from)); if (!b) throw bad('No such design system.', 404); files = {...b}; }
      else {
        const src = ownId(from);
        files = {};
        for (const f of await walk(src)) if (f.path !== 'manifest.json') files[f.path] = await readFile(join(dirOf(src), f.path));
      }
      let was = '';
      try { was = cleanTokens(JSON.parse(files['tokens.json']?.toString('utf8') ?? '{}')).name; } catch { was = ''; }
      if (!title) title = was ? was + ' copy' : 'Design system copy';
      await setName(files, title);
      const readme = files['README.md']?.toString('utf8');
      if (readme && was && readme.startsWith('# ' + was + '\n')) files['README.md'] = Buffer.from('# ' + title + readme.slice(2 + was.length));
    } else files = starterFiles(title || 'Untitled design system');
    await lock(id, () => saveAll(id, files));
    return (await item(id)).system;
  }
  async function importZip({filename = '', bytes, name = ''}) {
    if (!bytes?.length) throw bad('The file is empty.');
    const entries = readZip(bytes, {maxEntries: 25_000, maxBytes: 600 * 1024 * 1024})
      .map((e) => ({name: cleanPath(e.name), data: e.data})).filter((e) => e.name);
    if (!entries.length) throw bad('The zip holds no files.');
    // A zip of one top folder (as an export is) unpacks without it.
    const tops = new Set(entries.map((e) => (e.name.includes('/') ? e.name.split('/')[0] : '')));
    const strip = tops.size === 1 && !tops.has('') && !entries.some((e) => e.name === 'README.md' || e.name === 'tokens.json');
    const files = {};
    for (const e of entries) { const p = strip ? e.name.split('/').slice(1).join('/') : e.name; if (p) files[p] = e.data; }
    if (!files['README.md'] && !files['tokens.json']) throw bad('This zip is not a design system: it has no README.md or tokens.json at its top.');
    checkSize(Object.entries(files).map(([path, d]) => ({path, bytes: d.length})));
    let title = oneLine(name, 80);
    if (!title) { try { title = oneLine(JSON.parse(files['tokens.json']?.toString('utf8') ?? '{}').name, 80); } catch { title = ''; } }
    if (!title) { try { title = oneLine(JSON.parse(files['manifest.json']?.toString('utf8') ?? '{}').name, 80); } catch { title = ''; } }
    if (!title) title = oneLine(String(filename).split(/[\\/]/).pop().replace(/\.zip$/i, '').replace(/[-_]+/g, ' '), 80) || (strip ? [...tops][0] : '') || 'Imported design system';
    if (!files['tokens.json']) files['tokens.json'] = Buffer.from(JSON.stringify({...starterTokensJson(), name: title}, null, 2) + '\n');
    else {
      let t = null;
      try { t = JSON.parse(files['tokens.json'].toString('utf8')); } catch { t = null; }
      if (t && typeof t === 'object' && !t.name) await setName(files, title);
    }
    const id = await newId();
    await lock(id, () => saveAll(id, files));
    return (await item(id)).system;
  }
  async function remove(id) {
    const s = ownId(id);
    await lock(s, () => rm(dirOf(s), {recursive: true, force: true}));
    return true;
  }
  async function renameSystem(id, name) {
    const s = ownId(id);
    const title = oneLine(name, 80);
    if (!title) throw bad('Give it a name.');
    return lock(s, async () => {
      const files = await setName({'tokens.json': (await readOwn(s, 'tokens.json')) ?? Buffer.from('{}')}, title);
      await atomicWrite(join(dirOf(s), 'tokens.json'), files['tokens.json']);
      return regenerate(s);
    });
  }
  async function write(id, path, data) {
    const s = ownId(id);
    const p = cleanPath(path);
    if (!p) throw bad('That path is not allowed: use a relative path such as components/Button/README.md.');
    if (p === 'manifest.json') throw bad('manifest.json is made on every save; change the other files.');
    let buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''));
    if (p === 'tokens.json') {
      let parsed;
      try { parsed = JSON.parse(buf.toString('utf8')); } catch { throw bad('tokens.json must be valid JSON.'); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw bad('tokens.json must be a JSON object.');
      buf = Buffer.from(JSON.stringify(parsed, null, 2) + '\n');
    }
    return lock(s, async () => {
      if (!(await exists(s))) throw bad('No such design system.', 404);
      const files = (await walk(s)).filter((f) => f.path !== p);
      checkSize([...files, {path: p, bytes: buf.length}]);
      await atomicWrite(join(dirOf(s), p), buf);
      return regenerate(s, {css: p === 'tokens.json' || p === 'components/bundle.css'});
    });
  }
  async function removeFile(id, path) {
    const s = ownId(id);
    const p = cleanPath(path);
    if (!p || p === 'manifest.json') throw bad('That file cannot be removed.');
    return lock(s, async () => {
      await rm(join(dirOf(s), p), {force: true});
      return regenerate(s, {css: p === 'tokens.json' || p === 'tokens.css'});
    });
  }
  async function setTokens(id, tokens) {
    let t = tokens;
    if (typeof t === 'string') { try { t = JSON.parse(t); } catch { throw bad('tokens must be valid JSON.'); } }
    if (!t || typeof t !== 'object' || Array.isArray(t)) throw bad('tokens must be a JSON object.');
    return write(id, 'tokens.json', JSON.stringify(t));
  }

  // ------------------------------------------------------------------- its chat

  const chatFile = (id) => join(dirOf(id), '.chat');
  async function chatOf(id, name) {
    const sc = optional('sessionController');
    if (!sc?.prompt || !workspaceFor) throw bad('Chats are not available on this harness.', 503);
    let known = null;
    try { known = JSON.parse(await readFile(chatFile(id), 'utf8')).sessionId ?? null; } catch { known = null; }
    if (known) {
      let rows = [];
      try { rows = (await sc.list({}, AbortSignal.timeout(15_000)))?.items ?? []; } catch { rows = []; }
      const r = rows.find((x) => x.sessionId === known);
      if (r && !r.archived && !r.archivedAt) return {sc, sessionId: known, made: false};
    }
    const workspace = await workspaceFor('');
    const sessionId = randomUUID();
    await sc.create({sessionId, workspaceId: workspace.id, agentPreset: 'chat'});
    await sc.rename?.({sessionId, title: oneLine('Design system: ' + name, 100)})?.catch?.(() => {});
    await atomicWrite(chatFile(id), JSON.stringify({sessionId}));
    return {sc, sessionId, made: true};
  }
  async function ask(id, text) {
    const s = ownId(id);
    const words = String(text ?? '').trim().slice(0, 8000);
    if (!words) throw bad('Write what to change.');
    const m = await manifestOf(s);
    if (!m) throw bad('No such design system.', 404);
    const {sc, sessionId, made} = await chatOf(s, m.name);
    const prompt = '[Design system request] The person asks you to work on their design system "' + m.name + '" (id ' + s + '). Use the design_system tool: get it first, read the files you change, '
      + 'then write README.md (the guidelines), tokens.json (action tokens: colours with usage, type scale, spacing, radius, shadows) and components/<Name>/README.md with a preview.html. Their words: ' + words;
    await sc.prompt({requestId: randomUUID(), sessionId, mode: 'queue', content: [{type: 'text', text: prompt}]}, AbortSignal.timeout(30_000));
    return {sessionId, made};
  }

  // ------------------------------------------------------------------- routes

  function routes(route, body) {
    route('/api/artifacts/design-systems', ['GET', 'POST'], async (request) => {
      if (request.method === 'GET') return {systems: await list()};
      const input = await body(request);
      const id = String(input.id ?? '');
      switch (input.action) {
        case 'create': return {system: await create({name: input.name, from: input.from ? String(input.from) : ''})};
        case 'import': return {system: await importZip({filename: input.filename, name: input.name, bytes: Buffer.from(String(input.base64 ?? ''), 'base64')})};
        case 'delete': await remove(id); return {deleted: true};
        case 'rename': await renameSystem(id, input.name); return {system: (await item(id)).system};
        case 'write': await write(id, input.path, input.base64 !== undefined ? Buffer.from(String(input.base64), 'base64') : String(input.content ?? '')); return {system: (await item(id)).system};
        case 'remove-file': await removeFile(id, input.path); return {system: (await item(id)).system};
        case 'tokens': await setTokens(id, input.tokens); return {system: (await item(id)).system};
        case 'ask': return {asked: true, ...(await ask(id, input.text))};
        default: throw bad('Use create, import, delete, rename, write, remove-file, tokens or ask.');
      }
    });
    route('/api/artifacts/design-systems/import', ['POST'], async (request, url) => {
      const bytes = Buffer.from(await request.arrayBuffer());
      return {system: await importZip({filename: url.searchParams.get('filename') ?? '', name: url.searchParams.get('name') ?? '', bytes})};
    });
    route('/api/artifacts/design-systems/item', ['GET'], async (_r, url) => item(url.searchParams.get('id') ?? ''));
    route('/api/artifacts/design-systems/file', ['GET'], async (_r, url) => {
      const path = cleanPath(url.searchParams.get('path'));
      const bytes = await readFileOf(url.searchParams.get('id') ?? '', path);
      const mime = mimeOf(path);
      const active = mime === 'text/html' || mime === 'image/svg+xml';
      const name = path.split('/').pop();
      return new Response(bytes, {headers: {
        'content-type': mime + (/^text\/|json|svg/.test(mime) ? '; charset=utf-8' : ''),
        'content-disposition': (url.searchParams.get('download') === '1' ? 'attachment' : 'inline') + '; filename="file"; filename*=UTF-8\'\'' + encodeURIComponent(name),
        'content-security-policy': active ? SANDBOX_CSP : "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
        'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer'}});
    });
    route('/api/artifacts/design-systems/export', ['GET'], async (_r, url) => {
      const out = await exportZip(url.searchParams.get('id') ?? '');
      return new Response(out.bytes, {headers: {'content-type': 'application/zip', 'content-disposition': 'attachment; filename="design-system.zip"; filename*=UTF-8\'\'' + encodeURIComponent(out.name),
        'x-content-type-options': 'nosniff', 'cache-control': 'no-store'}});
    });
  }

  // ------------------------------------------------------------------- the agent tool

  const DESCRIPTION = 'Design systems, as in the Claude app: a folder of guidelines (README.md), tokens (tokens.json: colours, type, spacing, radius, size, border, shadow, each with a usage note), '
    + 'components (components/<Name>/README.md with usage, props and an example, and components/<Name>/preview.html) and assets that Slides, Design, Data and Docs follow. '
    + 'list gives them all (built-in ones, ids builtin-*, are read-only: create {name, from: <builtin id>} makes an editable copy). get {id} gives the summary, a README excerpt, token names and values and the components. '
    + 'read {id, path} reads a file. write {id, path, content} writes a text file (README.md, components/Button/README.md, components/Button/preview.html, components/bundle.css, any text file). '
    + 'tokens {id, tokens} replaces tokens.json: tokens is a JSON string {name, version, color: {themes: [{id, name}], tokens: [{name, value: {<themeId>: "#hex or rgba()"}, usage}]}, '
    + 'type: {fonts: [{family, file, weight, style}], families: {sans, serif, mono: CSS font stacks}, groups: [{name, family: sans|serif|mono, note, styles: [{name, fontSize, lineHeight, fontWeight, letterSpacing, sample, usage}]}]}, '
    + 'spacing|radius|size|border|shadow: {note, tokens: [{name, value, usage}]}, summary?: {colors, fonts, radius, notes}}; tokens.css and manifest.json are made from it on every save. '
    + 'Name colour tokens by role (background, surface, text, text-muted, primary, secondary, accent, muted, border) so every kind picks them up. '
    + 'A good design system has a README with principles and do and do not guidance, every token with its usage, and a few components each with a preview.html that inlines tokens.css in a <style data-tokens> element (it is refreshed when tokens change). '
    + 'create {name, from?} makes one. use {artifact, id} sets the design system of an artifact (id empty: none). When an artifact has a design system, follow it in every edit of slides, designs, docs and dashboards: its colours, fonts, radius and components.';

  function tool({useFor} = {}) {
    return {
      name: 'design_system',
      description: DESCRIPTION,
      parameters: {
        action: {type: 'string', enum: ['list', 'get', 'read', 'write', 'tokens', 'create', 'use'], required: true},
        id: {type: 'string', description: 'get, read, write, tokens, use: the design system id.'},
        path: {type: 'string', description: 'read, write: a path inside the design system, such as README.md or components/Button/preview.html.'},
        content: {type: 'string', description: 'write: the whole text of the file.'},
        tokens: {type: 'string', description: 'tokens: the whole tokens.json, as a JSON string.'},
        name: {type: 'string', description: 'create: the name.'},
        from: {type: 'string', description: 'create: a design system id to copy (a built-in or one of the person\'s).'},
        artifact: {type: 'string', description: 'use: the artifact id.'},
      },
      output: {schema: {type: 'object', additionalProperties: true}, render: (_args, value) => [{type: 'text', text: JSON.stringify(value)}]},
      execute: async (args) => {
        const id = String(args.id ?? '');
        if (args.action === 'list') return {systems: (await list()).map((s) => ({id: s.id, name: s.name, builtin: s.builtin, notes: s.summary.notes, components: s.components}))};
        if (args.action === 'get') {
          const it = await item(id);
          const t = it.tokens;
          const theme = t.color.themes[0].id;
          return {system: it.system, readme: it.readme.slice(0, 4000) + (it.readme.length > 4000 ? '\n[... read README.md for the rest]' : ''),
            tokens: {themes: t.color.themes.map((x) => x.id), colors: t.color.tokens.map((x) => x.name + ' ' + (x.value[theme] ?? Object.values(x.value)[0])), families: t.type.families,
              type: t.type.groups.map((g) => g.name + ': ' + g.styles.map((s) => s.name).join(', ')), ...Object.fromEntries(GROUPS.map((k) => [k, t[k].tokens.map((x) => x.name + ' ' + x.value)]))},
            components: it.components.map((c) => ({name: c.name, group: c.group, summary: c.summary})), files: it.files.length};
        }
        if (args.action === 'read') {
          const buf = await readFileOf(id, args.path);
          if (['image', 'font'].includes(fileType(args.path)) || buf.includes(0)) return {path: args.path, bytes: buf.length, note: 'A binary file.'};
          return {path: args.path, text: buf.toString('utf8').slice(0, 60_000), more: buf.length > 60_000};
        }
        if (args.action === 'write') { await write(id, args.path, String(args.content ?? '')); return {written: args.path, system: (await item(id)).system}; }
        if (args.action === 'tokens') { await setTokens(id, String(args.tokens ?? '')); return {system: (await item(id)).system, note: 'tokens.json saved; tokens.css and manifest.json were made from it.'}; }
        if (args.action === 'create') return {system: await create({name: args.name, from: args.from ? String(args.from) : ''})};
        if (args.action === 'use') {
          if (!useFor) throw new Error('Not available here.');
          return {meta: await useFor(String(args.artifact ?? ''), id)};
        }
        throw new Error('Use list, get, read, write, tokens, create or use.');
      },
    };
  }

  return {list, item, summaryOf, exists: async (id) => (isBuiltin(id) ? builtinMap().has(id) : ID.test(String(id ?? '')) && exists(id)),
    readFile: readFileOf, exportZip, create, importZip, remove, rename: renameSystem, write, removeFile, setTokens, ask, routes, tool};
}
