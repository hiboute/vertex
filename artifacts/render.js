/**
 * The document an artifact version is shown as (artifacts/): a page as it is, a
 * Markdown document rendered, code and text in a page of their own, an SVG drawn
 * as an image (its scripts do not run). The viewer puts the result in a
 * sandboxed frame without the harness origin (iframe srcdoc on the web, a
 * WKWebView with no base URL on iOS and the Mac); /api/artifacts/view serves it
 * with a CSP sandbox for "Open in a new tab".
 */

import { withRuntime } from './connectors.js';
import { docPage, parseDoc } from './docs.js';
import { KIND_PAGES } from './kinds/index.js';

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

/** Only these link targets survive in a rendered document. */
function safeUrl(url) {
  const value = String(url).trim();
  return /^(?:https?:|mailto:|#)/i.test(value) ? value : null;
}

function inline(source) {
  // Code spans first: their text is not formatted.
  const codes = [];
  let text = source.replace(/`([^`\n]+)`/g, (_m, code) => '\u0000' + (codes.push(code) - 1) + '\u0000');
  text = esc(text)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (m, alt, url) => {
      const href = /^(?:https?:|data:image\/(?:png|jpe?g|gif|webp);)/i.test(url) ? url : null;
      return href ? '<img alt="' + alt + '" src="' + href + '">' : m;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => { const href = safeUrl(url.replace(/&amp;/g, '&')); return href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : m; })
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  return text.replace(/\u0000(\d+)\u0000/g, (_m, i) => '<code>' + esc(codes[Number(i)]) + '</code>');
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

/** GitHub-flavoured Markdown, the parts documents use: headings, lists, tasks, quotes, code, tables, rules. */
export function markdownHtml(source) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const para = [];
  const flush = () => { if (para.length) { out.push('<p>' + inline(para.join('\n')).replace(/\n/g, '<br>') + '</p>'); para.length = 0; } };
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)\s*([\w+#.-]*)/.exec(line);
    if (fence) {
      flush();
      const body = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) body.push(lines[i]);
      i++;
      out.push('<pre><code' + (fence[2] ? ' class="language-' + esc(fence[2]) + '"' : '') + '>' + esc(body.join('\n')) + '</code></pre>');
      continue;
    }
    if (!line.trim()) { flush(); i++; continue; }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flush(); out.push('<h' + heading[1].length + '>' + inline(heading[2]) + '</h' + heading[1].length + '>'); i++; continue; }
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + markdownHtml(body.join('\n')) + '</blockquote>');
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flush();
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '');
      const attr = (k) => align[k] ? ' style="text-align:' + align[k] + '"' : '';
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      out.push('<table><thead><tr>' + head.map((c, k) => '<th' + attr(k) + '>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + head.map((_c, k) => '<td' + attr(k) + '>' + inline(r[k] ?? '') + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const indent = item[1].length;
      const items = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m && m[1].length === indent) { items.push([m[3]]); i++; continue; }
        if (lines[i].trim() && (/^\s+/.test(lines[i]) && (lines[i].match(/^\s*/)[0].length > indent)) && items.length) { items.at(-1).push(lines[i].slice(Math.min(indent + 2, lines[i].match(/^\s*/)[0].length))); i++; continue; }
        break;
      }
      out.push((ordered ? '<ol>' : '<ul>') + items.map(([first, ...rest]) => {
        const task = /^\[([ xX])\]\s+(.*)$/.exec(first);
        const head = task ? '<input type="checkbox" disabled' + (task[1] !== ' ' ? ' checked' : '') + '> ' + inline(task[2]) : inline(first);
        return '<li' + (task ? ' class="task"' : '') + '>' + head + (rest.length ? markdownHtml(rest.join('\n')) : '') + '</li>';
      }).join('') + (ordered ? '</ol>' : '</ul>'));
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return out.join('\n');
}

const STYLE = ':root{color-scheme:light dark}body{margin:0;padding:32px clamp(16px,5vw,56px) 64px;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1f1f1f;background:#fff;max-width:820px;margin-inline:auto}'
  + 'h1,h2,h3,h4{font-family:ui-serif,Georgia,"Times New Roman",serif;font-weight:600;line-height:1.25;margin:1.6em 0 .6em}h1{font-size:2em;margin-top:.4em}h2{font-size:1.5em}h3{font-size:1.2em}'
  + 'a{color:#2a62d1}code{font:13.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f2f1ee;border-radius:4px;padding:.1em .35em}pre{background:#f6f5f2;border-radius:8px;padding:14px 16px;overflow:auto}pre code{background:none;padding:0}'
  + 'blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid #d8d6cf;color:#555}table{border-collapse:collapse;margin:1em 0;display:block;overflow:auto}th,td{border:1px solid #e2e0da;padding:6px 10px}th{background:#f6f5f2}img{max-width:100%}hr{border:0;border-top:1px solid #e2e0da;margin:2em 0}li.task{list-style:none;margin-left:-1.3em}'
  + '@media (prefers-color-scheme:dark){body{color:#e6e6e6;background:#1e1e1e}a{color:#8ab4ff}code,pre,th{background:#2a2a2a}blockquote{border-color:#444;color:#bbb}th,td,hr{border-color:#3a3a3a}}';
const CODE_STYLE = 'body{margin:0;background:#1b1b1d;color:#e4e4e7}pre{margin:0;padding:18px 20px;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre;tab-size:2}.n{display:inline-block;width:3.2em;color:#6b6b73;user-select:none;text-align:right;margin-right:1.2em}';

const page = (title, style, body) => '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + style + '</style></head><body>' + body + '</body></html>';

/**
 * The HTML document of a version, and how to show it: `html` (put in a sandboxed frame),
 * `image` / `pdf` (show the raw bytes), or `binary` (nothing to show: download it).
 */
export function renderArtifact({bytes, mime, filename, title, date}) {
  const text = () => new TextDecoder('utf-8', {fatal: false}).decode(bytes);
  // A doc (docs.js): its blocks as a page, with the title and the date.
  if (mime === 'application/json' && /\.doc\.json$/i.test(filename ?? '')) return {kind: 'html', html: docPage(parseDoc(text()), {title, date})};
  // The other kinds (kinds/): a page of their own once the kind is made.
  const kind = mime === 'application/json' ? /\.(\w+)\.json$/i.exec(filename ?? '')?.[1] : null;
  const kindPage = kind ? KIND_PAGES.get(kind.toLowerCase())?.(text(), {title, date}) : null;
  if (kindPage) return {kind: 'html', html: kindPage};
  // A page gets window.claude.use('mcp'): the person's connectors, through the viewer (connectors.js).
  if (mime === 'text/html') return {kind: 'html', html: withRuntime(text())};
  if (mime === 'text/markdown') return {kind: 'html', html: page(title, STYLE, markdownHtml(text()))};
  if (mime === 'image/svg+xml') return {kind: 'html', html: page(title, 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff}img{max-width:100%;max-height:100vh}', '<img alt="' + esc(title) + '" src="data:image/svg+xml;base64,' + Buffer.from(bytes).toString('base64') + '">')};
  if (/^image\/(?:png|jpeg|gif|webp)$/.test(mime)) return {kind: 'image', html: page(title, 'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111}img{max-width:100%;max-height:100vh}', '<img alt="' + esc(title) + '" src="data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64') + '">')};
  if (mime === 'application/pdf') return {kind: 'pdf', html: null};
  if (/^text\/|^application\/(?:json|xml)$/.test(mime) || (!bytes.includes(0) && bytes.length < 2_000_000)) {
    const lines = text().split('\n');
    const prose = /\.(?:txt|text|log)$/i.test(filename ?? '');
    return {kind: 'html', html: prose ? page(title, STYLE + 'pre{white-space:pre-wrap;background:none;padding:0;font:15px/1.6 ui-monospace,Menlo,monospace}', '<pre>' + esc(text()) + '</pre>')
      : page(title, CODE_STYLE, '<pre>' + lines.map((l, k) => '<span class="n">' + (k + 1) + '</span>' + esc(l)).join('\n') + '</pre>')};
  }
  return {kind: 'binary', html: null};
}

/** The policy a rendered artifact is served with on its own tab: a sandbox, so it has no harness origin. */
export const VIEW_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads; frame-ancestors 'self'; base-uri 'none'";

/** A shared artifact's public page (/s/<login>/<token>): the same sandbox, and no site may frame it. */
export const SHARED_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads; frame-ancestors 'none'; base-uri 'none'";
