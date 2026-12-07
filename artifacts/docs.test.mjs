// Docs (docs.js, doc-routes.js): the block format, Markdown both ways, the person's live
// edits and the agent's edits on one doc, versions per editing stretch, comments that call
// the agent into the doc's chat.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../project-memory/index.js';
import {apply} from './index.js';
import {applyAgentOps, applyEditorOps, blockMd, blocksHtml, chartSvg, cleanBlock, cleanInline, docMd, docPage, docPreview, docText, mdBlocks, mdInline, parseDoc, today} from './docs.js';
import {createDocs} from './doc-routes.js';
import {renderArtifact} from './render.js';

test('inline text keeps only the subset, and Markdown goes both ways', () => {
  assert.equal(cleanInline('<b>bold</b> <script>x</script><img src=x onerror=1><a href="javascript:alert(1)">no</a><a href="https://e.com" onclick="x">yes</a>'), '<b>bold</b> x<a href="https://e.com">yes</a>'.replace('x<a', 'xno<a'));
  assert.equal(cleanInline('<span style="color: #C00; font-size: 40px">red</span><strong>s</strong><em>e</em><del>d</del>'), '<span style="color:#c00">red</span><b>s</b><i>e</i><s>d</s>');
  assert.equal(cleanInline('<b>open'), '<b>open</b>');
  assert.equal(mdInline('**b** *i* ~~s~~ `c<d>` [l](https://x.y) <u>u</u>'), '<b>b</b> <i>i</i> <s>s</s> <code>c&lt;d&gt;</code> <a href="https://x.y">l</a> <u>u</u>');
  const md = '# Plan\n\nSome **bold** text.\n\n- one\n  - two\n- [x] done\n1. first\n\n> quote\n\n```js\nlet a = 1;\n```\n\n---\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```chart\n{"kind":"line","title":"Growth","labels":["Q1","Q2"],"series":[{"name":"Users","values":[3,5]}]}\n```';
  const blocks = mdBlocks(md);
  assert.deepEqual(blocks.map((b) => b.t), ['h1', 'p', 'ul', 'ul', 'todo', 'ol', 'quote', 'code', 'hr', 'table', 'chart']);
  assert.equal(blocks[3].indent, 1);
  assert.equal(blocks[4].checked, true);
  assert.deepEqual(blocks[9].rows, [['A', 'B'], ['1', '2']]);
  assert.equal(blocks[10].chart.series[0].values[1], 5);
  assert.deepEqual(mdBlocks(docMd({blocks})).map((b) => b.t), blocks.map((b) => b.t));
  assert.throws(() => mdBlocks('```chart\nnot json\n```'), /must hold JSON/);
  assert.match(chartSvg(blocks[10].chart), /^<svg[\s\S]*polyline/);
  assert.match(chartSvg({kind: 'pie', labels: ['a', 'b'], series: [{values: [1, 3]}]}), /75%/);
});

test('the editor and the agent edit different blocks of the same doc', () => {
  const doc = parseDoc({blocks: mdBlocks('# T\n\nalpha\n\nbeta\n\n- [ ] task')});
  const [h, a, b, todo] = doc.blocks;
  applyEditorOps(doc, [{op: 'set', block: {...a, html: 'alpha <b>one</b>'}}, {op: 'insert', after: a.id, block: {t: 'p', html: 'new'}}, {op: 'set', block: {id: 'gone', t: 'p', html: 'x'}}]);
  assert.deepEqual(doc.blocks.map((x) => x.html ?? ''), ['T', 'alpha <b>one</b>', 'new', 'beta', 'task']);
  const touched = applyAgentOps(doc, [{op: 'find_replace', old: 'beta', new: 'gamma'}, {op: 'check', block: todo.id}, {op: 'insert_after', block: h.id, markdown: 'Intro'}, {op: 'align', block: h.id, align: 'center'}]);
  assert.equal(touched.includes(b.id), true);
  assert.deepEqual(doc.blocks.map((x) => blockMd(x)), ['# T', 'Intro', 'alpha **one**', 'new', 'gamma', '- [x] task']);
  assert.equal(doc.blocks[0].align, 'center');
  assert.throws(() => applyAgentOps(doc, [{op: 'find_replace', old: 'zzz', new: 'q'}]), /Edit 1: the old text is not in the doc/);
  assert.throws(() => applyAgentOps(doc, [{op: 'delete', block: 'nope'}]), /No block "nope"/);
  applyEditorOps(doc, [{op: 'move', id: doc.blocks[5].id, after: null}]);
  assert.equal(doc.blocks[0].t, 'todo');
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-docs-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const prompts = [];
  const created = [];
  const sessionController = {
    list: async () => ({items: created.map((sessionId) => ({sessionId}))}),
    create: async ({sessionId, workspaceId, agentPreset}) => { created.push(sessionId); assert.equal(agentPreset, 'chat'); assert.equal(workspaceId, 'w1'); },
    rename: async () => {},
    prompt: async (input) => { prompts.push(input); },
  };
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: () => {},
    provide: (name, value) => services.set(name, value),
    get: (name) => services.get(name) ?? (name === 'workingDirectory' ? {get: () => cwd} : name === 'workspaceRegistry' ? {list: () => [], create: async (path, title) => ({id: 'w1', path, title})} : name === 'sessionController' ? sessionController : undefined),
  };
  process.env.CHAT_MODE_DIR = join(temp, 'chats-space');
  process.env.DSH_HOME = join(temp, 'dsh');
  applyMemory(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  apply(ctx);
  const tools = [];
  ctx.inject = undefined;
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : await response.text()};
  };
  return {call, prompts, created, tools};
}

test('a doc made on the Artifacts page: live edits, one version per stretch, comments call the agent', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/doc/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled document');
  assert.equal(made.body.artifact.type, 'doc');
  const id = made.body.artifact.id;
  const first = made.body.doc.blocks[0];
  const e1 = await w.call('/api/artifacts/doc/ops', {id, title: 'Roadmap', ops: [{op: 'set', block: {...first, t: 'h1', html: 'Roadmap'}}, {op: 'insert', after: first.id, block: {t: 'p', html: 'Ship <b>docs</b>'}}]});
  assert.equal(e1.body.artifact.title, 'Roadmap');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/doc/ops', {id, ops: [{op: 'insert', after: null, block: {t: 'p', html: 'Top'}}]});
  // The same stretch of the person's editing stays one version.
  assert.equal(e2.body.artifact.versions.length, 2);
  assert.equal(e2.body.doc.blocks[0].html, 'Top');
  const got = await w.call('/api/artifacts/doc?id=' + id);
  assert.equal(got.body.doc.blocks.length, 3);
  const same = await w.call('/api/artifacts/doc?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.deepEqual(same.body.same, true);
  // The card and the page.
  const list = await w.call('/api/artifacts/list');
  assert.deepEqual(list.body.artifacts[0].preview.map((l) => l.t), ['Top', 'Roadmap', 'Ship docs']);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1 class="title">Roadmap<\/h1>[\s\S]*<p>Ship <b>docs<\/b><\/p>/);

  // A comment that does not mention the agent stays a comment; one that does asks it in a new chat.
  const c1 = await w.call('/api/artifacts/doc/comment', {id, action: 'add', blockId: first.id, quote: 'Roadmap', text: 'Nice title', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  assert.equal(w.prompts.length, 0);
  const thread = c1.body.comments[0];
  const c2 = await w.call('/api/artifacts/doc/comment', {id, action: 'reply', comment: thread.id, text: '@Vertex make it "Roadmap 2027"', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.equal(w.created.length, 1);
  assert.equal(c2.body.sessionId, w.created[0]);
  assert.match(w.prompts[0].content[0].text, /Thread c[0-9a-f]+:\nAna: Nice title\nAna: @Vertex make it "Roadmap 2027"/);
  assert.match(w.prompts[0].content[0].text, /doc id [0-9a-f-]{36}/);
  // The next question goes to the same chat.
  const asked = await w.call('/api/artifacts/doc/ask', {id, text: 'Add a timeline', blockId: first.id, quote: 'Roadmap'});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.equal(w.created.length, 1);
  assert.match(w.prompts[1].content[0].text, /\[Doc request\][\s\S]*Add a timeline/);

  // Resolve, restore an earlier version, delete the doc with its comments.
  const resolved = await w.call('/api/artifacts/doc/comment', {id, action: 'resolve', comment: thread.id});
  assert.equal(resolved.body.comments[0].resolved, true);
  const restored = await w.call('/api/artifacts/doc/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  const back = await w.call('/api/artifacts/doc?id=' + id);
  assert.deepEqual(back.body.doc.blocks.map((b) => b.html), ['']);
  await w.call('/api/artifacts/act', {action: 'remove', id});
  assert.equal((await w.call('/api/artifacts/doc?id=' + id)).status, 404);
});

test('a doc renders as a page with its date, charts drawn', () => {
  const doc = parseDoc({blocks: mdBlocks('Hello\n\n```chart\n{"kind":"bar","labels":["a"],"series":[{"name":"n","values":[2]}]}\n```')});
  const out = renderArtifact({bytes: Buffer.from(JSON.stringify(doc)), mime: 'application/json', filename: 'x.doc.json', title: 'T', date: '2026-12-07T00:00:00Z'});
  assert.equal(out.kind, 'html');
  assert.match(out.html, /7 Dec 2026/);
  assert.match(out.html, /<figure class="chart"><svg/);
});

test('title, small text, toggle lists, a table of contents and date chips: clean, Markdown both ways, page', () => {
  const md = '% The plan\n\n<small>Draft, **not final**</small>\n\n[TOC]\n\n# Goals\n\n<details><summary>Why *now*</summary>\n\nFirst reason\nSecond reason\n\n</details>\n\n[date: 2026-12-07]\n\n## Steps\n\nText';
  const blocks = mdBlocks(md);
  assert.deepEqual(blocks.map((b) => b.t), ['title', 'small', 'toc', 'h1', 'toggle', 'date', 'h2', 'p']);
  assert.equal(blocks[0].html, 'The plan');
  assert.equal(blocks[1].html, 'Draft, <b>not final</b>');
  assert.deepEqual([blocks[4].html, blocks[4].body], ['Why <i>now</i>', 'First reason<br>Second reason']);
  assert.equal(blocks[5].value, '2026-12-07');
  // Markdown out and in again gives the same blocks.
  const again = mdBlocks(docMd({blocks}));
  assert.deepEqual(again.map(({id, ...rest}) => rest), blocks.map(({id, ...rest}) => rest));
  assert.equal(blockMd(blocks[4]), '<details><summary>Why *now*</summary>\n\nFirst reason\nSecond reason\n\n</details>');
  assert.equal(blockMd(blocks[2]), '[TOC]');
  assert.equal(blockMd(blocks[5]), '[date: 2026-12-07]');
  // A toggle on one line, and an empty one.
  assert.deepEqual(mdBlocks('<details><summary>Q</summary>A</details>').map((b) => [b.t, b.html, b.body]), [['toggle', 'Q', 'A']]);
  assert.deepEqual(mdBlocks('<details>\n<summary>Only</summary>\n</details>\n\nafter').map((b) => b.t), ['toggle', 'p']);
  // Cleaning never trusts input.
  assert.equal(cleanBlock({t: 'date', value: '2026-13-40'}).value, today());
  assert.equal(cleanBlock({t: 'toggle', html: 'S<script>x</script>', body: '<img src=x onerror=1>b'}).body, 'b');
  assert.deepEqual(Object.keys(cleanBlock({t: 'toc', html: 'x', rows: [[1]]})).sort(), ['id', 't']);
  assert.equal(cleanBlock({t: 'small', html: 'x', align: 'center'}).align, 'center');
  // The page: the contents link to the headings, the toggle folds, the date is a chip.
  const html = blocksHtml(blocks);
  assert.match(html, new RegExp('<nav class="toc" aria-label="Contents"><a class="l1" href="#' + blocks[3].id + '">Goals</a><a class="l2" href="#' + blocks[6].id + '">Steps</a></nav>'));
  assert.match(html, new RegExp('<h1 id="' + blocks[3].id + '">Goals</h1>'));
  assert.match(html, /<details class="toggle"><summary>Why <i>now<\/i><\/summary><div>First reason<br>Second reason<\/div><\/details>/);
  assert.match(html, /<time class="date" datetime="2026-12-07">7 Dec 2026<\/time>/);
  assert.match(html, /<p class="doc-title">The plan<\/p>/);
  // Without a table of contents, headings stay plain.
  assert.match(blocksHtml(mdBlocks('# Plain')), /^<h1>Plain<\/h1>$/);
  assert.deepEqual(docPreview({blocks}).map((l) => l.t), ['The plan', 'Draft, not final', 'Goals', 'Why now', '7 Dec 2026', 'Steps', 'Text']);
});

test('a wide page: kept in the doc, set by the editor and by the agent, drawn wide', () => {
  assert.equal(parseDoc({blocks: []}).wide, undefined);
  assert.equal(parseDoc({wide: 'yes', blocks: []}).wide, undefined);
  const doc = parseDoc({wide: true, blocks: mdBlocks('Hello')});
  assert.equal(doc.wide, true);
  assert.equal(JSON.parse(docText(doc)).wide, true);
  applyEditorOps(doc, [{op: 'wide', wide: false}]);
  assert.equal(doc.wide, undefined);
  assert.equal('wide' in JSON.parse(docText(doc)), false);
  applyEditorOps(doc, [{op: 'wide', wide: true}]);
  assert.equal(doc.wide, true);
  assert.match(docPage(doc, {title: 'T'}), /<body class="wide">/);
  assert.match(docPage(parseDoc({blocks: []}), {title: 'T'}), /<body>/);
  // The agent: wide off, then blocks of the new kinds added with Markdown.
  const touched = applyAgentOps(doc, [{op: 'wide', wide: false}, {op: 'insert_before', block: 'start', markdown: '[TOC]'}, {op: 'append', markdown: '<details><summary>More</summary>\n\nHidden\n\n</details>\n\n[date: 2027-01-02]'}]);
  assert.equal(doc.wide, undefined);
  assert.deepEqual(doc.blocks.map((b) => b.t), ['toc', 'p', 'toggle', 'date']);
  assert.equal(touched.length, 3);
  applyAgentOps(doc, [{op: 'wide'}, {op: 'find_replace', old: 'Hidden', new: 'Shown'}]);
  assert.equal(doc.wide, true);
  assert.equal(doc.blocks[2].body, 'Shown');
  assert.throws(() => applyAgentOps(doc, [{op: 'nope'}]), /align or wide/);
});

test('the doc tool offers the new blocks and the wide op', () => {
  const tool = createDocs({service: () => null, where: async () => ({}), optional: () => null, home: tmpdir()}).tool();
  assert.ok(tool.parameters.ops.items.properties.op.enum.includes('wide'));
  assert.equal(tool.parameters.ops.items.properties.wide.type, 'boolean');
  assert.equal(tool.parameters.ops.items.additionalProperties, false);
  for (const word of ['<details><summary>', '[TOC]', '[date: ', '% Title', '<small>', '{op: wide']) assert.ok(tool.description.includes(word), word);
  assert.doesNotMatch(tool.description, /\u2014/);
});

test('the editor makes a page wide and adds the new blocks through /doc/ops', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/doc/create', {title: 'Wide'});
  const id = made.body.artifact.id;
  const first = made.body.doc.blocks[0];
  const out = await w.call('/api/artifacts/doc/ops', {id, ops: [{op: 'wide', wide: true}, {op: 'set', block: {id: first.id, t: 'toc'}}, {op: 'insert', after: first.id, block: {t: 'h2', html: 'Part'}}, {op: 'insert', after: null, block: {t: 'date', value: '2026-12-07'}}, {op: 'insert', after: null, block: {t: 'toggle', html: 'Q', body: 'A'}}]});
  assert.equal(out.status, 200);
  assert.equal(out.body.doc.wide, true);
  assert.deepEqual(out.body.doc.blocks.map((b) => b.t), ['toggle', 'date', 'toc', 'h2']);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<body class="wide">[\s\S]*<details class="toggle"><summary>Q<\/summary><div>A<\/div><\/details>[\s\S]*<nav class="toc"[^>]*><a class="l2" href="#[^"]+">Part<\/a><\/nav>/);
  const off = await w.call('/api/artifacts/doc/ops', {id, ops: [{op: 'wide', wide: false}]});
  assert.equal(off.body.doc.wide, undefined);
});
