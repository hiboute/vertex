// Whiteboard (kinds/whiteboard.js): the board format, placement and layout, the agent's ops and
// the person's live edits, the routes on a real store, comments that call the agent, the page.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../project-memory/index.js';
import {apply} from '../index.js';
import {addItems, applyAgentOps, applyEditorOps, arrowEnds, boardPreview, boardText, cleanItem, createKind, edgePoint, layoutItems, parseBoard} from './whiteboard.js';

test('items are cleaned: kinds, palette, numbers, ends, ids', () => {
  const b = parseBoard({items: [
    {id: 'a', kind: 'nope', x: '12', y: 1e12, w: -5, text: 'Hi', color: 'chartreuse'},
    {id: 'a', kind: 'rect', rot: 450},
    {id: 'l', kind: 'line', points: [[0, 0], ['x', 1], [10, 5]]},
    {kind: 'arrow', from: 'a', to: '30,40', text: 'go'},
    {kind: 'arrow', from: 'gone', to: 'a'},
    {kind: 'image', src: 'javascript:alert(1)'},
  ]});
  const [s, r, l, arrow, img] = b.items;
  assert.equal(s.kind, 'sticky');
  assert.equal(s.color, 'yellow');
  assert.equal(s.x, 12);
  assert.equal(s.y, 1_000_000);
  assert.equal(s.w, 1);
  assert.notEqual(r.id, 'a');
  assert.equal(r.rot, 90);
  assert.deepEqual(l.points, [[0, 0], [10, 5]]);
  assert.deepEqual(arrow.to, {x: 30, y: 40});
  assert.equal(arrow.text, 'go');
  assert.equal(b.items.length, 5, 'the arrow to a missing item is dropped');
  assert.equal(img.src, '');
  assert.equal(parseBoard('not json').items.length, 0);
  assert.equal(JSON.parse(boardText(b)).format, 'vx-board');
  assert.equal(cleanItem({kind: 'text'}).size, 20);
});

test('arrows meet the outline of the items they join', () => {
  const a = cleanItem({id: 'a', kind: 'rect', x: 0, y: 0, w: 100, h: 100});
  const e = cleanItem({id: 'e', kind: 'ellipse', x: 300, y: 0, w: 100, h: 100});
  const ends = arrowEnds({kind: 'arrow', from: 'a', to: 'e'}, new Map([['a', a], ['e', e]]));
  assert.deepEqual([ends.x1, ends.y1, ends.x2, ends.y2], [100, 50, 300, 50]);
  const d = edgePoint({kind: 'diamond', x: 0, y: 0, w: 100, h: 100}, 100, 100);
  assert.ok(Math.abs(d.x - 75) < 0.01 && Math.abs(d.y - 75) < 0.01);
});

test('items without coordinates are placed below the board, or inside their frame', () => {
  const b = parseBoard({items: [{id: 'old', kind: 'sticky', x: 0, y: 0}]});
  const out = addItems(b, [{id: 'f', kind: 'frame', text: 'Ideas'}, {id: 'n1', kind: 'sticky', text: 'one', in: 'f'}, {id: 'n2', kind: 'sticky', text: 'two', in: 'f'}, {kind: 'rect', text: 'free'}]);
  assert.deepEqual(out.ids, {});
  const by = Object.fromEntries(b.items.map((x) => [x.id, x]));
  assert.ok(by.f.y >= 280, 'below what was there');
  for (const n of [by.n1, by.n2]) assert.ok(n.x >= by.f.x && n.y >= by.f.y && n.x + n.w <= by.f.x + by.f.w && n.y + n.h <= by.f.y + by.f.h, 'inside the frame');
  assert.ok(by.f.z < by.n1.z);
  // An id already taken is renamed, and references follow it.
  const again = addItems(b, [{id: 'old', kind: 'sticky'}, {kind: 'arrow', from: 'old', to: 'n1'}]);
  const renamed = again.ids.old;
  assert.ok(renamed && renamed !== 'old');
  assert.equal(again.added[1].from, renamed);
  assert.throws(() => addItems(b, [{kind: 'arrow', from: 'zzz', to: 'n1'}]), /No item "zzz"/);
});

test('the agent adds, updates, connects, lays out and deletes', () => {
  const b = parseBoard({});
  const r = applyAgentOps(b, [
    {op: 'add', items: [{id: 'root', kind: 'rect', text: 'Goal'}, {id: 'c1', kind: 'sticky', text: 'A'}, {id: 'c2', kind: 'sticky', text: 'B'}]},
    {op: 'connect', from: 'root', to: 'c1', label: 'why'},
    {op: 'connect', from: 'root', to: 'c2'},
    {op: 'layout', ids: ['root', 'c1', 'c2'], as: 'tree'},
    {op: 'update', item: 'c2', text: 'B2', color: 'green'},
  ]);
  const by = Object.fromEntries(b.items.map((x) => [x.id, x]));
  assert.equal(r.touched.length, 5);
  assert.ok(by.c1.y > by.root.y + by.root.h && by.c2.y === by.c1.y, 'children under the root');
  assert.ok(Math.abs((by.root.x + by.root.w / 2) - ((by.c1.x + by.c2.x + by.c2.w) / 2)) < 1, 'root centred');
  assert.equal(by.c2.text, 'B2');
  assert.equal(by.c2.color, 'green');
  applyAgentOps(b, [{op: 'layout', ids: ['c1', 'c2'], as: 'row', gap: 10}]);
  assert.equal(by.c2.x, by.c1.x + by.c1.w + 10);
  applyAgentOps(b, [{op: 'delete', item: 'c1'}]);
  assert.equal(b.items.filter((x) => x.kind === 'arrow').length, 1, 'its arrow went with it');
  assert.throws(() => applyAgentOps(b, [{op: 'update', item: 'nope', text: 'x'}]), /Op 1: No item "nope"/);
  assert.throws(() => applyAgentOps(b, [{op: 'update', item: 'c2', color: 'mauve'}]), /color must be/);
  assert.throws(() => applyAgentOps(b, [{op: 'spin'}]), /op must be/);
  // Moving a frame moves what is in it.
  applyAgentOps(b, [{op: 'add', items: [{id: 'F', kind: 'frame', x: 1000, y: 0, w: 400, h: 400}, {id: 'in1', kind: 'sticky', x: 1050, y: 60}]}, {op: 'update', item: 'F', x: 2000}]);
  assert.equal(b.items.find((x) => x.id === 'in1').x, 2050);
  assert.deepEqual(layoutItems(b, ['in1'], 'grid'), ['in1']);
});

test('the editor sets, adds and deletes items', () => {
  const b = parseBoard({items: [{id: 'a', kind: 'sticky'}, {id: 'b', kind: 'rect'}, {kind: 'arrow', from: 'a', to: 'b'}]});
  applyEditorOps(b, [{op: 'set', item: {id: 'a', kind: 'sticky', text: 'hello', x: 5, y: 6}}, {op: 'set', item: {id: 'ghost', kind: 'rect'}}, {op: 'add', item: {id: 'a', kind: 'text', text: 'new'}}, {op: 'delete', id: 'b'}]);
  assert.equal(b.items.find((x) => x.id === 'a').text, 'hello');
  assert.equal(b.items.length, 2);
  assert.notEqual(b.items[1].id, 'a');
  assert.equal(b.items.some((x) => x.kind === 'arrow'), false);
  assert.throws(() => applyEditorOps(b, [{op: 'zap'}]), /Unknown op/);
});

test('the page and the card preview', () => {
  const b = parseBoard({items: [{id: 's', kind: 'sticky', x: 0, y: 0, text: 'A <b>'}, {id: 'p', kind: 'pen', x: 300, y: 300, points: [[0, 0], [10, 10], [20, 0]]}, {kind: 'arrow', from: 's', to: 'p'}]});
  const page = createKind({}).page(boardText(b), {title: 'Board', date: '2026-12-07T00:00:00Z'});
  assert.match(page, /<h1>Board<\/h1>[\s\S]*7 Dec 2026[\s\S]*<svg/);
  assert.match(page, /A &lt;b&gt;/);
  assert.match(page, /<polyline/);
  const pv = boardPreview(b);
  assert.equal(pv.s.length, 1);
  assert.equal(pv.p.length, 1);
  assert.equal(pv.a.length, 1);
  assert.ok(JSON.stringify(pv).length < 4000);
  assert.ok(Math.max(pv.w, pv.h) === 1000);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-board-'));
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
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : await response.text()};
  };
  return {call, prompts, created};
}

test('a board made on the Artifacts page: live edits, comments call the agent, restore', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/whiteboard/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled whiteboard');
  assert.equal(made.body.artifact.type, 'whiteboard');
  const id = made.body.artifact.id;
  const e1 = await w.call('/api/artifacts/whiteboard/ops', {id, title: 'Retro', ops: [{op: 'add', item: {id: 'n1', kind: 'sticky', x: 0, y: 0, text: 'Went well'}}]});
  assert.equal(e1.body.artifact.title, 'Retro');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/whiteboard/ops', {id, ops: [{op: 'set', item: {...e1.body.board.items[0], text: 'Went great'}}]});
  assert.equal(e2.body.artifact.versions.length, 2, 'one version per editing stretch');
  const got = await w.call('/api/artifacts/whiteboard?id=' + id);
  assert.equal(got.body.board.items[0].text, 'Went great');
  const same = await w.call('/api/artifacts/whiteboard?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.equal(same.body.same, true);
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.s[0][6], 'Went great');
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1>Retro<\/h1>[\s\S]*Went great/);

  const c1 = await w.call('/api/artifacts/whiteboard/comment', {id, action: 'add', item: 'n1', text: 'Nice', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  assert.equal(c1.body.comments[0].blockId, 'n1');
  const c2 = await w.call('/api/artifacts/whiteboard/comment', {id, action: 'add', x: 400.4, y: -20, text: '@Vertex add a note here', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.equal(c2.body.comments[1].blockId, 'pt:400,-20');
  assert.match(w.prompts[0].content[0].text, /\[Whiteboard comment\][\s\S]*at the point 400,-20[\s\S]*whiteboard tool/);
  const asked = await w.call('/api/artifacts/whiteboard/ask', {id, text: 'Group these', items: ['n1']});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.match(w.prompts[1].content[0].text, /selected items n1 \("Went great"\)[\s\S]*Group these/);

  const restored = await w.call('/api/artifacts/whiteboard/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  assert.equal((await w.call('/api/artifacts/whiteboard?id=' + id)).body.board.items.length, 0);
});

test('the whiteboard tool: create with auto placement, read, edit, reply', async () => {
  // The tool on its own, over a small store.
  const comments = {list: async () => [{id: 'c1', blockId: 'pt:1,2', resolved: false, messages: [{author: 'person', name: 'Ana', text: 'hm'}]}], stamp: async () => '0', setSession: async () => {}, sessionOf: async () => null, reply: async (_id, cid, m) => ({id: cid, resolved: m.resolve === true, messages: [1, 2]})};
  const texts = new Map();
  let n = 0;
  const view = (id) => ({id, title: texts.get(id).title, type: 'whiteboard', version: texts.get(id).versions, versions: Array.from({length: texts.get(id).versions}, () => ({})), revision: texts.get(id).versions});
  const artifacts = {
    publish: async ({title, content}) => { const id = 'w' + (++n); texts.set(id, {title, text: content, versions: 1}); return view(id); },
    bytes: async (id) => ({artifact: view(id), bytes: Buffer.from(texts.get(id).text)}),
    transform: async (id, change, opts) => { const t2 = texts.get(id); const out = await change(t2.text, view(id)); t2.text = out; t2.versions++; t2.label = opts.label; return {changed: true, view: view(id)}; },
    rename: async (id, title) => { texts.get(id).title = title; return view(id); },
  };
  const kind = createKind({service: () => ({artifacts}), where: async () => ({sessionId: 's1', projectId: ''}), comments});
  const spec = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  for (const p of Object.values(spec.parameters)) if (p.items?.type === 'object') assert.equal(p.items.additionalProperties, false);
  const created = await spec.execute({action: 'create', title: 'Plan', items: [{id: 'a', kind: 'sticky', text: 'One'}, {id: 'b', kind: 'sticky', text: 'Two'}]}, exec);
  assert.equal(created.artifact.type, 'whiteboard');
  assert.equal(created.items, 2);
  const read = await spec.execute({action: 'read', id: created.artifact.id}, exec);
  assert.deepEqual(read.items.map((x) => x.id), ['a', 'b']);
  assert.ok(read.items[1].x > read.items[0].x, 'placed in a row');
  assert.deepEqual(read.openComments[0].at, {x: 1, y: 2});
  const edited = await spec.execute({action: 'edit', id: created.artifact.id, ops: [{op: 'connect', from: 'a', to: 'b', label: 'then'}], label: 'Linked'}, exec);
  assert.equal(edited.artifact.version, 2);
  assert.equal(edited.changedItems.length, 1);
  const again = await spec.execute({action: 'read', id: created.artifact.id}, exec);
  assert.deepEqual(again.items.find((x) => x.kind === 'arrow'), {id: edited.changedItems[0], kind: 'arrow', from: 'a', to: 'b', text: 'then'});
  const replied = await spec.execute({action: 'reply', id: created.artifact.id, comment: 'c1', text: 'Done', resolve: true}, exec);
  assert.equal(replied.comment.resolved, true);
  await assert.rejects(spec.execute({action: 'edit', id: created.artifact.id, ops: [{op: 'delete', item: 'zz'}]}, exec), /Op 1: No item "zz"/);
});
