// Slides (kinds/slides.js): the deck format, Markdown both ways, the person's and the agent's
// edits on one deck, the routes with comments that call the agent, the page and the card.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../project-memory/index.js';
import {apply} from '../index.js';
import {renderArtifact} from '../render.js';
import {applyAgentOps, applyEditorOps, cleanElement, cleanSystem, cleanTheme, deckLook, deckMd, deckPage, deckPreview, deckText, layoutSlide, mdSlides, mdTable, parseDeck, slideMd, splitSlides, videoInfo} from './slides.js';

const DECK = '# Field notes\n## A short talk\n\n---\n\n# Agenda\n- One\n- **Two**\n- Three\nNotes: Say hello first.\n\n---\n\n# Growth\n- Users up\n\n```chart\n{"kind":"bar","title":"Users","labels":["Q1","Q2"],"series":[{"name":"Users","values":[3,5]}]}\n```\n\n---\n\n# Compare\nLeft side\n||\nRight side\n\n---\n\n# Picture\n![A lake](https://example.com/lake.png)\n\n---\n\n# Part two';

test('a deck is cleaned: unknown kinds, bad colours, scripts and positions never pass', () => {
  const deck = parseDeck({theme: {name: 'x', bg: 'red', fg: '#000'}, slides: [{id: 'a', layout: 'nope', elements: [
    {id: 'e1', kind: 'hologram', x: 99999, text: '<script>x</script><b>ok</b>', style: {size: 9000, color: 'javascript:1', align: 'middle', bogus: 1}},
    {id: 'e1', kind: 'image', src: 'javascript:alert(1)'},
    {kind: 'shape', style: {shape: 'star', fill: 'accent'}},
  ]}, {id: 'a'}]});
  assert.equal(deck.format, 'vx-slides');
  assert.deepEqual(deck.theme, {name: 'custom', bg: '#ffffff', fg: '#000', accent: '#2a62d1', font: 'sans'});
  const [t, img, shape] = deck.slides[0].elements;
  assert.equal(deck.slides[0].layout, 'blank');
  assert.equal(t.kind, 'text'); assert.equal(t.x, 3200); assert.equal(t.text, 'x<b>ok</b>');
  assert.deepEqual(t.style, {size: 300});
  assert.notEqual(img.id, 'e1'); assert.equal(img.src, '');
  assert.deepEqual(shape.style, {fill: 'accent', shape: 'rect'});
  assert.notEqual(deck.slides[1].id, 'a');
  assert.deepEqual(parseDeck('not json').slides, []);
  assert.equal(cleanTheme('ocean').bg, '#0e2a3d');
  assert.equal(cleanElement({kind: 'image', src: 'data:image/png;base64,AAAA'}).src, 'data:image/png;base64,AAAA');
});

test('a deck may be empty; videos, tables and arrows are elements of their own', () => {
  const empty = parseDeck({slides: []});
  assert.deepEqual(empty.slides, []);
  assert.deepEqual(parseDeck(deckText(empty)).slides, []);
  // The last slide can go: the deck stays empty.
  const one = parseDeck({slides: [layoutSlide('title')]});
  applyEditorOps(one, [{op: 'delete_slide', id: one.slides[0].id}]);
  assert.equal(one.slides.length, 0);
  assert.match(deckPage(one, {title: 'Empty'}), /no slides yet/);
  assert.equal(deckPreview(one).count, 0);

  assert.deepEqual(videoInfo('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {provider: 'youtube', id: 'dQw4w9WgXcQ', src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'});
  assert.equal(videoInfo('https://youtu.be/dQw4w9WgXcQ').id, 'dQw4w9WgXcQ');
  assert.equal(videoInfo('https://vimeo.com/76979871').provider, 'vimeo');
  assert.equal(videoInfo('https://example.com/clip.mp4').provider, 'file');
  assert.equal(videoInfo('http://example.com/clip.mp4'), null);
  assert.equal(videoInfo('https://example.com/page.html'), null);
  assert.equal(videoInfo('javascript:alert(1)'), null);
  const v = cleanElement({kind: 'video', src: 'https://example.com/x.webm', x: 10, y: 10, w: 400, h: 225});
  assert.equal(v.src, 'https://example.com/x.webm');
  assert.equal(cleanElement({kind: 'video', src: 'https://example.com/x.html'}).src, '');
  const t = cleanElement({kind: 'table', rows: [['<b>A</b>', '<script>x</script>B'], ['1']], style: {header: true, size: 24}});
  assert.deepEqual(t.rows, [['<b>A</b>', 'xB'], ['1', '']]);
  assert.equal(t.style.header, true);
  assert.deepEqual(cleanElement({kind: 'table'}).rows, [['', ''], ['', '']]);
  assert.equal(cleanElement({kind: 'shape', style: {shape: 'arrow'}}).style.shape, 'arrow');
  assert.equal(cleanElement({kind: 'shape', style: {fill: 'primary'}}).style.fill, 'primary');
  assert.deepEqual(mdTable('| a | **b** |\n|---|---|\n| 1 | 2 |'), {rows: [['a', '<b>b</b>'], ['1', '2']], header: true});

  // In Markdown: a video link and a table become elements, and read back the same.
  const slides = mdSlides('# Clip\n![Launch](https://youtu.be/dQw4w9WgXcQ)\n\n---\n\n# Numbers\n| Year | Users |\n|---|---|\n| 2025 | 10 |');
  assert.equal(slides[0].elements.find((e) => e.kind === 'video').src, 'https://youtu.be/dQw4w9WgXcQ');
  const table = slides[1].elements.find((e) => e.kind === 'table');
  assert.deepEqual(table.rows, [['Year', 'Users'], ['2025', '10']]);
  assert.equal(table.style.header, true);
  assert.match(slideMd(slides[1]), /\| Year \| Users \|\n\| --- \| --- \|\n\| 2025 \| 10 \|/);
  assert.deepEqual(mdSlides(deckMd({slides})).map((s) => s.elements.map((e) => e.kind)), slides.map((s) => s.elements.map((e) => e.kind)));

  // The agent adds them too.
  const deck = parseDeck({slides});
  applyAgentOps(deck, [
    {op: 'add_element', slide: deck.slides[0].id, kind: 'video', src: 'https://vimeo.com/76979871', x: 100, y: 100, w: 640, h: 360},
    {op: 'add_element', slide: deck.slides[0].id, kind: 'table', table: '| x | y |\n| 1 | 2 |'},
    {op: 'add_element', slide: deck.slides[0].id, kind: 'shape', style: {shape: 'arrow', fill: 'accent'}},
  ]);
  const els = deck.slides[0].elements;
  assert.equal(els.at(-3).src, 'https://vimeo.com/76979871');
  assert.deepEqual(els.at(-2).rows, [['x', 'y'], ['1', '2']]);
  assert.equal(els.at(-2).style.header, undefined);
  assert.equal(els.at(-1).style.shape, 'arrow');
  assert.throws(() => applyAgentOps(deck, [{op: 'add_element', slide: deck.slides[0].id, kind: 'video', src: 'https://example.com/a.html'}]), /src of a video/);

  // The page: a player for each video, a table, an arrow.
  const html = deckPage(deck, {title: 'Media'});
  assert.match(html, /<iframe[^>]+src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ"/);
  assert.match(html, /<iframe[^>]+src="https:\/\/player\.vimeo\.com\/video\/76979871"/);
  assert.match(html, /<table><tr><th>Year<\/th><th>Users<\/th><\/tr><tr><td>2025<\/td>/);
  assert.match(html, /<svg viewBox="0 0 800 200"[^>]*><path d="M0 100H/);
  const file = parseDeck({slides: [{elements: [{kind: 'video', src: 'https://example.com/a.mp4'}]}]});
  assert.match(deckPage(file), /<video class="el"[^>]+src="https:\/\/example\.com\/a\.mp4" controls/);
});

test('a design system draws the deck: colours, fonts and radius over the theme', () => {
  const system = {id: 'builtin-editorial', name: 'Editorial', colors: {primary: '#1b1b1b', secondary: '#6b6257', accent: '#c2410c', background: '#fbf8f3', text: '#222222', muted: '#efe9df'}, fonts: {heading: 'Georgia', body: 'Inter'}, radius: 4, notes: 'x'};
  assert.equal(cleanSystem(null), null);
  assert.equal(cleanSystem({colors: {accent: 'red;x'}, fonts: {heading: 'x</style>'}}).colors.accent, '#2a62d1');
  assert.equal(cleanSystem({fonts: {heading: 'x</style>'}}).fonts.heading, '');
  const look = deckLook('dark', system);
  assert.deepEqual([look.bg, look.fg, look.accent, look.primary, look.radius, look.system], ['#fbf8f3', '#222222', '#c2410c', '#1b1b1b', 8, 'Editorial']);
  assert.match(look.heading, /^Georgia,/);
  assert.doesNotMatch(look.body, /"/);
  assert.equal(deckLook('dark', null).bg, '#16181d');

  const deck = parseDeck({theme: 'dark', system, slides: mdSlides('# Hello\n- One')});
  assert.equal(deck.system.name, 'Editorial');
  assert.equal(parseDeck(deckText(deck)).system.colors.accent, '#c2410c');
  applyEditorOps(deck, [{op: 'add_element', slide: deck.slides[0].id, element: {kind: 'shape', style: {shape: 'round', fill: 'primary'}}}]);
  const html = deckPage(deck, {title: 'Talk'});
  assert.match(html, /<section class="slide" style="background:#fbf8f3;color:#222222;font-family:Inter,[^"]*;--accent:#c2410c">/);
  assert.match(html, /color:#1b1b1b;text-align:left;font-family:Georgia,/);
  assert.match(html, /background:#1b1b1b;border-radius:0\.500cqw;/);
  assert.match(html, /Editorial/);
  // A design system given by the caller wins; null draws the theme.
  assert.match(deckPage(deck, {designSystem: {...system, colors: {...system.colors, background: '#000000'}}}), /background:#000000;/);
  assert.match(deckPage(deck, {designSystem: null}), /background:#16181d;/);
  assert.equal(deckPreview(deck).theme.bg, '#fbf8f3');
});

test('Markdown maps onto layouts and reads back the same', () => {
  assert.equal(splitSlides('a\n---\n```js\n---\n```\n---\nb').length, 3);
  const slides = mdSlides(DECK);
  assert.deepEqual(slides.map((s) => s.layout), ['title', 'title_body', 'two_column', 'two_column', 'image', 'section']);
  assert.equal(slides[1].notes, 'Say hello first.');
  const body = slides[1].elements.find((e) => e.role === 'body');
  assert.equal(body.text, 'One<br><b>Two</b><br>Three');
  assert.equal(body.style.list, 'bullet');
  assert.ok(slides[2].elements.some((e) => e.kind === 'chart' && e.chart.series[0].values[1] === 5));
  assert.equal(slides[4].elements.find((e) => e.kind === 'image').src, 'https://example.com/lake.png');
  assert.match(slideMd(slides[1]), /^# Agenda\n\n- One\n- \*\*Two\*\*\n- Three\n\nNotes: Say hello first\.$/);
  assert.match(slideMd(slides[3]), /Left side\n\n\|\|\n\nRight side/);
  const again = mdSlides(deckMd({slides}));
  assert.deepEqual(again.map((s) => s.layout), slides.map((s) => s.layout));
  assert.deepEqual(mdSlides('<!-- layout: blank -->\nHello').map((s) => s.layout), ['blank']);
  assert.throws(() => mdSlides('```chart\nnope\n```'), /must hold JSON/);
});

test('the person and the agent edit the same deck', () => {
  const deck = parseDeck({slides: mdSlides(DECK)});
  const [s1, s2, s3] = deck.slides;
  const title = s2.elements.find((e) => e.role === 'title');
  applyEditorOps(deck, [
    {op: 'set_element', slide: s2.id, element: {...title, x: 300, text: 'Agenda <i>today</i>'}},
    {op: 'add_element', slide: s2.id, element: {kind: 'shape', x: 10, y: 10, w: 50, h: 50}},
    {op: 'insert_slide', after: s1.id, slide: layoutSlide('title_body')},
    {op: 'move_slide', id: s3.id, after: null},
    {op: 'set_notes', slide: s1.id, notes: 'Open'},
    {op: 'set_theme', theme: 'dark'},
    {op: 'set_element', slide: 'gone', element: {id: 'x'}},
  ]);
  assert.equal(deck.slides[0].id, s3.id);
  assert.equal(deck.slides[2].layout, 'title_body');
  assert.equal(s2.elements.find((e) => e.id === title.id).text, 'Agenda <i>today</i>');
  assert.equal(s2.elements.at(-1).kind, 'shape');
  applyEditorOps(deck, [{op: 'order_element', slide: s2.id, id: s2.elements.at(-1).id, to: 'back'}, {op: 'delete_element', slide: s2.id, id: title.id}]);
  assert.equal(s2.elements[0].kind, 'shape');
  assert.equal(deck.theme.name, 'dark');
  assert.throws(() => applyEditorOps(deck, [{op: 'nope'}]), /Unknown op/);

  const touched = applyAgentOps(deck, [
    {op: 'replace_slide', slide: s1.id, markdown: '# Hello\n- a\n- b'},
    {op: 'insert_slide', after: 'end', markdown: '# Thanks\n\n---\n\n# Questions'},
    {op: 'move_slide', slide: s1.id, to: 1},
    {op: 'set_theme', theme: 'warm'},
    {op: 'set_notes', slide: s1.id, notes: 'Smile'},
  ]);
  assert.equal(deck.slides[0].id, s1.id);
  applyAgentOps(deck, [{op: 'set_element', slide: s1.id, element: deck.slides[0].elements[0].id, text: 'Hi **there**', style: {size: 70, color: '#ff0000'}}]);
  assert.equal(deck.slides[0].elements[0].text, 'Hi <b>there</b>');
  assert.deepEqual(deck.slides[0].elements[0].style, {size: 70, bold: true, align: 'left', color: '#ff0000'});
  assert.equal(deck.slides[0].notes, 'Smile');
  assert.deepEqual(deck.slides.slice(-2).map((s) => s.layout), ['section', 'section']);
  assert.ok(touched.includes(s1.id));
  assert.equal(deck.theme.font, 'serif');
  assert.throws(() => applyAgentOps(deck, [{op: 'delete_slide', slide: 'zz'}]), /Edit 1: No slide "zz"/);
  assert.throws(() => applyAgentOps(deck, [{op: 'set_element', slide: s1.id, element: 'zz'}]), /No element "zz"/);
});

test('a deck renders as a page of 16:9 slides, and as a small card', () => {
  const deck = parseDeck({theme: 'ocean', slides: mdSlides(DECK)});
  const html = deckPage(deck, {title: 'Talk <1>', date: '2026-12-07T00:00:00Z'});
  assert.match(html, /<title>Talk &lt;1&gt;<\/title>/);
  assert.equal(html.match(/<section class="slide"/g).length, 6);
  assert.match(html, /aspect-ratio:16\/9/);
  assert.match(html, /<ul><li>One<\/li><li><b>Two<\/b><\/li>/);
  assert.match(html, /<svg/);
  assert.match(html, /7 Dec 2026/);
  assert.doesNotMatch(html, /<script/);
  const p = deckPreview(deck);
  assert.equal(p.count, 6);
  assert.equal(p.theme.bg, '#0e2a3d');
  assert.equal(p.elements[0].t, 'Field notes');
  assert.ok(JSON.stringify(p).length < 3000);
  const out = renderArtifact({bytes: Buffer.from(JSON.stringify(deck)), mime: 'application/json', filename: 'x.slides.json', title: 'T'});
  assert.equal(out.kind, 'html');
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-slides-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const prompts = [];
  const created = [];
  const sessionController = {
    list: async () => ({items: created.map((sessionId) => ({sessionId}))}),
    create: async ({sessionId}) => { created.push(sessionId); },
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
  return {call, prompts, created, tools, services};
}

test('a deck made on the Artifacts page: live edits, versions, comments on a slide call the agent', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/slides/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled deck');
  assert.equal(made.body.artifact.type, 'slides');
  assert.ok(made.body.templates.two_column.elements.length >= 3);
  // A new deck has no slides: the editor shows the tips and Add slide.
  assert.deepEqual(made.body.deck.slides, []);
  assert.equal(made.body.designSystem, null);
  const id = made.body.artifact.id;
  const added = await w.call('/api/artifacts/slides/ops', {id, ops: [{op: 'insert_slide', after: null, slide: made.body.templates.title}]});
  const first = added.body.deck.slides[0];
  const title = first.elements.find((e) => e.role === 'title');
  const e1 = await w.call('/api/artifacts/slides/ops', {id, title: 'Talk', ops: [{op: 'set_element', slide: first.id, element: {...title, text: 'Hello'}}, {op: 'insert_slide', after: first.id, slide: {layout: 'chart', elements: [{kind: 'chart', x: 100, y: 100, w: 800, h: 400, chart: {kind: 'line', labels: ['a'], series: [{values: [1]}]}}]}}]});
  assert.equal(e1.body.artifact.title, 'Talk');
  assert.equal(e1.body.artifact.versions.length, 2);
  assert.match(Object.values(e1.body.charts)[0], /^<svg/);
  const e2 = await w.call('/api/artifacts/slides/ops', {id, ops: [{op: 'set_notes', slide: first.id, notes: 'n'}]});
  assert.equal(e2.body.artifact.versions.length, 2);
  const got = await w.call('/api/artifacts/slides?id=' + id);
  assert.equal(got.body.deck.slides.length, 2);
  assert.equal((await w.call('/api/artifacts/slides?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp))).body.same, true);
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.elements.find((e) => e.t === 'Hello').bold, true);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1>Talk<\/h1>[\s\S]*Hello/);

  const c1 = await w.call('/api/artifacts/slides/comment', {id, action: 'add', slide: first.id, element: title.id, text: 'Nice', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  assert.equal(c1.body.comments[0].slide, first.id);
  assert.equal(c1.body.comments[0].element, title.id);
  const c2 = await w.call('/api/artifacts/slides/comment', {id, action: 'reply', comment: c1.body.comments[0].id, text: '@Vertex make it bigger', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.match(w.prompts[0].content[0].text, /\[Slides comment\][\s\S]*on slide s[0-9a-f]+ \(element e[0-9a-f]+\)[\s\S]*Ana: @Vertex make it bigger/);
  const asked = await w.call('/api/artifacts/slides/ask', {id, text: 'Add a closing slide', slide: first.id});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.match(w.prompts[1].content[0].text, /\[Slides request\][\s\S]*Add a closing slide/);

  const restored = await w.call('/api/artifacts/slides/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  assert.equal((await w.call('/api/artifacts/slides?id=' + id)).body.deck.slides.length, 0);
  assert.equal((await w.call('/api/artifacts/doc?id=' + id)).status, 409);

  // The person picks a design system: the poll sees it, the next edit copies it into the deck and its page.
  const before = (await w.call('/api/artifacts/slides?id=' + id)).body.stamp;
  assert.equal((await w.call('/api/artifacts/meta', {id, designSystem: 'builtin-ocean'})).status, 200);
  const seen = await w.call('/api/artifacts/slides?id=' + id + '&stamp=' + encodeURIComponent(before));
  assert.equal(seen.body.same, undefined);
  assert.equal(seen.body.designSystem.name, 'Ocean');
  const synced = await w.call('/api/artifacts/slides/ops', {id, ops: [{op: 'sync_system'}]});
  assert.equal(synced.body.deck.system.id, 'builtin-ocean');
  assert.match((await w.call('/api/artifacts/render?id=' + id)).body.html, /Ocean/);
});

test('the slides tool creates, reads and edits a deck in Markdown', async (t) => {
  const w = await world(t);
  const {createKind} = await import('./slides.js');
  const store = w.services.get('projectKnowledge');
  const asks = [];
  const {createComments} = await import('../docs.js');
  const system = {id: 'mine', name: 'Mine', colors: {background: '#101010', text: '#fafafa', primary: '#ffffff', accent: '#ff5a5f'}, fonts: {heading: 'Avenir', body: 'Inter'}, radius: 12};
  const kind = createKind({service: () => store, where: async () => ({sessionId: null, projectId: ''}), ask: async (v, text) => { asks.push(text); return {sessionId: 'x'}; }, comments: createComments({home: process.env.DSH_HOME}), designSystemOf: async () => system});
  assert.match(kind.tool().description, /design system/);
  const tool = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const made = await tool.execute({action: 'create', title: 'Deck', theme: 'dark', markdown: DECK}, exec);
  assert.equal(made.artifact.type, 'slides');
  assert.match(made.note, /card/);
  const read = await tool.execute({action: 'read', id: made.artifact.id}, exec);
  assert.equal(read.theme, 'dark');
  assert.equal(read.designSystem.name, 'Mine');
  assert.equal(read.slides.length, 6);
  assert.match(read.slides[1].markdown, /^# Agenda/);
  const edited = await tool.execute({action: 'edit', id: made.artifact.id, label: 'Shorter', ops: [{op: 'delete_slide', slide: read.slides[5].id}, {op: 'set_element', slide: read.slides[1].id, element: read.slides[1].elements[1].id, style: {list: 'none'}}]}, exec);
  assert.equal(edited.artifact.versions, 2);
  assert.equal(edited.artifact.label, 'Shorter');
  const again = await tool.execute({action: 'read', id: made.artifact.id}, exec);
  assert.equal(again.slides.length, 5);
  // The agent's edit copied the design system into the deck: its page draws in it.
  assert.match(kind.page((await store.artifacts.bytes(made.artifact.id)).bytes.toString('utf8'), {title: 'Deck'}), /background:#101010;color:#fafafa;font-family:Inter,/);
  assert.doesNotMatch(again.slides[1].markdown, /^- /m);
});
