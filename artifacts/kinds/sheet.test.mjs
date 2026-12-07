// Sheets (kinds/sheet.js): the format, the formula evaluator, the person's and the agent's
// edits on one sheet, the routes with comments that call the agent, the page and the card.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../project-memory/index.js';
import {apply} from '../index.js';
import {renderArtifact} from '../render.js';
import {writeZip} from '../zip.js';
import {applyAgentOps, applyEditorOps, chartData, chartSvg, colIndex, colName, computedView, createKind, display, fetchGoogleCsv, googleCsvUrl, importIntoSheet, importTabs, parseDelimited, parseSheet, readView, sheetFromTabs, sheetPage, sheetPreview, sheetText} from './sheet.js';

const values = (sheet, tab = 0) => Object.fromEntries(Object.entries(computedView(sheet)[sheet.tabs[tab].id]).map(([k, v]) => [k, v.t]));

test('parse never trusts its input', () => {
  assert.equal(colName(0), 'A'); assert.equal(colName(27), 'AB'); assert.equal(colIndex('AB'), 27);
  const sheet = parseSheet(JSON.stringify({tabs: [
    {id: 'x', name: 'A/B*', cells: {A1: {v: 'ok', b: true, c: 'red', f: '#FFF', a: 'middle', n: 'percent', evil: 1}, ZZZZ1: {v: 'no'}, B2: {v: 12}, C3: {}}, widths: {A: 5000, '!': 3}},
    {id: 'x', name: 'a/b*'},
  ]}));
  assert.equal(sheet.tabs.length, 2);
  assert.notEqual(sheet.tabs[0].id, sheet.tabs[1].id);
  assert.equal(sheet.tabs[0].name, 'A B');
  assert.equal(sheet.tabs[1].name, 'a b (2)');
  assert.deepEqual(sheet.tabs[0].cells, {A1: {v: 'ok', b: true, f: '#ffffff', n: 'percent'}, B2: {v: '12'}});
  assert.deepEqual(sheet.tabs[0].widths, {A: 600});
  assert.equal(parseSheet('not json').tabs[0].name, 'Sheet1');
  assert.equal(JSON.parse(sheetText(sheet)).format, 'vx-sheet');
});

test('formulas: arithmetic, text, refs across tabs, functions and errors', () => {
  const sheet = sheetFromTabs([
    {name: 'Data', rows: [['Item', 'Price', 'Qty', 'Total'], ['Pen', 2, 10, '=B2*C2'], ['Book', '12.5', 3, '=B3*C3'], ['Sum', '', '', '=SUM(D2:D3)']]},
    {name: 'Report 1', rows: [
      ["='Data'!D4*2", '=Data!A1&" of "&COUNTA(Data!A:A)', '=1/0', '=ZZZ(1)', '=nope', '=A1+"x"'],
      ['=A2', '=IF(Data!D4>40,"big","small")', '=AND(TRUE,1>0)', '=OR(FALSE,NOT(TRUE))', '=ROUND(2.675,2)', '=ABS(-3)^2'],
      ['=CONCAT(Data!A2:A3)', '=LEN("abc")', '=UPPER("a")&LOWER("B")', '=IFERROR(1/0,"none")', '=SUMIF(Data!B2:B3,">5",Data!D2:D3)', '=COUNTIF(Data!A1:A4,"*o*")'],
      ['=VLOOKUP("book",Data!A2:D3,4,FALSE)', '=VLOOKUP("zz",Data!A2:D3,2,FALSE)', '=VLOOKUP("Pen",Data!A2:D3,9,FALSE)', '=AVERAGE(Data!B2:B3)', '=MIN(Data!D2:D3)&"-"&MAX(Data!D2:D3)', '=COUNT(Data!A1:D4)'],
      ['=Missing!A1', '=B5', '=A5', '=2+3*4-2^3', '=-2^2', '=10%*50'],
      ['=TODAY()', '12%', '$1,200', '2026-01-31', "'007", '=(1+2'],
    ]},
  ]);
  const v = values(sheet, 1);
  assert.equal(values(sheet).D4, '57.5');
  assert.deepEqual([v.A1, v.B1, v.C1, v.D1, v.E1, v.F1], ['115', 'Item of 4', '#DIV/0!', '#NAME?', '#NAME?', '#VALUE!']);
  assert.deepEqual([v.A2, v.B2, v.C2, v.D2, v.E2, v.F2], ['#CYCLE!', 'big', 'TRUE', 'FALSE', '2.68', '9']);
  assert.deepEqual([v.A3, v.B3, v.C3, v.D3, v.E3, v.F3], ['PenBook', '3', 'Ab', 'none', '37.5', '1']);
  assert.deepEqual([v.A4, v.B4, v.C4, v.D4, v.E4, v.F4], ['37.5', '#N/A', '#REF!', '7.25', '20-37.5', '7']);
  assert.deepEqual([v.A5, v.B5, v.C5, v.D5, v.E5, v.F5], ['#REF!', '#CYCLE!', '#REF!', '6', '4', '5']);
  assert.match(v.A6, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual([v.B6, v.C6, v.D6, v.E6, v.F6], ['12%', '$1,200.00', '2026-01-31', '007', '#ERROR!']);
  assert.deepEqual(display(-1234.5, {n: 'currency', cur: '\u20ac', d: 1}), {t: '-\u20ac1,234.5', k: 'n'});
  assert.deepEqual(display(0.125, {n: 'percent'}), {t: '12.50%', k: 'n'});
  assert.deepEqual(display(1234.567, {n: 'number'}), {t: '1,234.57', k: 'n'});
  assert.deepEqual(display(46053, {n: 'date'}), {t: '2026-01-31', k: 'n'});
});

test('conditional sums, SUMPRODUCT with conditions, lookups and text functions', () => {
  const sheet = sheetFromTabs([
    {name: 'Sales', rows: [['Region', 'Rep', 'Units', 'Price'], ['North', 'Ana', 10, 2], ['South', 'Bo', 4, 5], ['North', 'Bo', 6, 3], ['East', 'Ana', '', 7]]},
    {name: 'Calc', rows: [
      ['=SUMIFS(Sales!C2:C5,Sales!A2:A5,"North",Sales!B2:B5,"Bo")', '=COUNTIFS(Sales!A2:A5,"North",Sales!C2:C5,">5")', '=AVERAGEIF(Sales!A2:A5,"North",Sales!C2:C5)', '=AVERAGEIFS(Sales!C2:C5,Sales!B2:B5,"Zed")', '=MINIFS(Sales!C2:C5,Sales!B2:B5,"Bo")', '=MAXIFS(Sales!C2:C5,Sales!B2:B5,"Bo")'],
      ['=SUMPRODUCT(Sales!C2:C5,Sales!D2:D5)', '=SUMPRODUCT((Sales!A2:A5="North")*(Sales!C2:C5>5)*Sales!D2:D5)', '=SUMPRODUCT(Sales!C2:C3,Sales!D2:D5)', '=COUNTBLANK(Sales!C2:C5)', '=MEDIAN(Sales!C2:C5)', '=SUMIFS(Sales!C2:C5,Sales!A2:A3,"North")'],
      ['=INDEX(Sales!A2:D5,3,2)', '=MATCH("south",Sales!A2:A5,0)', '=INDEX(Sales!B2:B5,MATCH(6,Sales!C2:C5,0))', '=IFS(Sales!C2>20,"high",Sales!C2>5,"mid",TRUE,"low")', '=LEFT("Spreadsheet",6)&RIGHT("abc",2)&MID("abcdef",2,3)', '=TRIM("  a   b ")'],
      ['=INT(-2.5)', '=MOD(-7,3)', '=ROUNDUP(2.341,2)', '=ROUNDDOWN(-2.349,1)', '=MATCH(5,Sales!C2:C3)', '=MATCH("x",Sales!A2:A5,0)'],
    ]},
  ]);
  const v = values(sheet, 1);
  assert.deepEqual([v.A1, v.B1, v.C1, v.D1, v.E1, v.F1], ['6', '2', '8', '#DIV/0!', '4', '6']);
  assert.deepEqual([v.A2, v.B2, v.C2, v.D2, v.E2, v.F2], ['58', '5', '#VALUE!', '1', '6', '#VALUE!']);
  assert.deepEqual([v.A3, v.B3, v.C3, v.D3, v.E3, v.F3], ['Bo', '2', 'Bo', 'mid', 'Spreadbcbcd', 'a b']);
  assert.deepEqual([v.A4, v.B4, v.C4, v.D4, v.E4, v.F4], ['-3', '2', '2.35', '-2.3', '#N/A', '#N/A']);
  const edge = values(sheetFromTabs([{name: 'E', rows: [
    [1, 'x', '=SUMIFS(A1,B1,"x")', '=COUNTIF(B1,"x")', '=ROUNDUP(0.0000000001,0)', '=ROUNDDOWN(0.9999999999,0)'],
    ["'001", '>5', '=MATCH("001",A1:A2,0)', '=MATCH(">5",B1:B3,0)', '=MATCH("o*",B1:B3,0)', '=MATCH(1,A1:A2,0)'],
    [9, 'Over'],
  ]}]));
  assert.deepEqual([edge.C1, edge.D1, edge.E1, edge.F1], ['1', '1', '1', '0']);
  assert.deepEqual([edge.C2, edge.D2, edge.E2, edge.F2], ['2', '2', '3', '1']);
});

test('a chain deeper than the stack is computed, a long cycle is a cycle', () => {
  const chain = sheetFromTabs([{name: 'c', rows: Array.from({length: 4000}, (_x, i) => [i === 3999 ? '1' : '=A' + (i + 2) + '+1'])}]);
  assert.equal(values(chain).A1, '4000');
  const loop = sheetFromTabs([{name: 'c', rows: Array.from({length: 2500}, (_x, i) => ['=A' + ((i + 1) % 2500 + 1)])}]);
  assert.equal(values(loop).A1, '#CYCLE!');
});

test('the agent edits: cells, ranges, rows and columns move references, tabs, formats', () => {
  const sheet = sheetFromTabs([{name: 'Data', rows: [['a', 1], ['b', 2], ['c', 3], ['Total', '=SUM(B1:B3)']]}, {name: 'Sum', rows: [['=Data!B4', '=Data!B2']]}]);
  const touched = applyAgentOps(sheet, [
    {op: 'insert_rows', tab: 'Data', at: 2, count: 2},
    {op: 'set_cells', tab: 'Data', cells: {A2: 'x', B2: 10}},
    {op: 'format', tab: 'Data', range: 'B6', bold: true, number: 'currency', fill: '#fff3a3', width: 140},
    {op: 'rename_tab', tab: 'Data', name: 'My data'},
    {op: 'add_tab', name: 'Notes', rows: [['hello']]},
  ]);
  assert.deepEqual(touched.slice(0, 2), ["Data!2", 'Data!A2']);
  const data = sheet.tabs[0];
  assert.equal(data.cells.B6.v, '=SUM(B1:B5)');
  assert.deepEqual(sheet.tabs[1].cells.A1, {v: "='My data'!B6"});
  assert.equal(sheet.tabs[1].cells.B1.v, "='My data'!B4");
  assert.equal(values(sheet).B6, '$16.00');
  assert.equal(data.widths.B, 140);
  assert.equal(sheet.tabs[2].name, 'Notes');
  applyAgentOps(sheet, [{op: 'delete_rows', tab: 'My data', at: 4, count: 1}, {op: 'delete_cols', tab: 'My data', at: 'A'}]);
  assert.equal(data.cells.A5.v, '=SUM(A1:A4)');
  assert.equal(sheet.tabs[1].cells.B1.v, '=#REF!');
  assert.equal(values(sheet, 1).B1, '#REF!');
  applyAgentOps(sheet, [{op: 'set_range', tab: 'Notes', start: 'B2', rows: [[1, 2], [3, '=B2+C3']]}, {op: 'clear', tab: 'Notes', range: 'A1'}]);
  assert.equal(values(sheet, 2).C3, '#CYCLE!');
  assert.equal(sheet.tabs[2].cells.A1, undefined);
  assert.throws(() => applyAgentOps(sheet, [{op: 'set_cells', tab: 'Nope', cells: {A1: 1}}]), /Edit 1: no tab "Nope"/);
  assert.throws(() => applyAgentOps(sheet, [{op: 'set_cells', tab: 'Notes', cells: {'1A': 1}}]), /not a cell address/);
  assert.throws(() => applyAgentOps(sheet, [{op: 'format', tab: 'Notes', range: 'A1', number: 'money'}]), /number is/);
  const read = readView(sheet);
  assert.match(read[0].cells, /A5 =SUM\(A1:A4\) => \$14\.00 \{bold, fill #fff3a3, currency\}/);
});

test('the editor edits cell by cell and merges with the agent', () => {
  const sheet = parseSheet(null);
  const tab = sheet.tabs[0];
  applyEditorOps(sheet, [{op: 'set', tab: tab.id, cell: 'A1', v: '5'}, {op: 'set', tab: tab.id, cells: {A2: '=A1*2', A3: ''}}, {op: 'style', tab: tab.id, range: 'A1:A2', s: {b: true, a: 'center'}}]);
  applyAgentOps(sheet, [{op: 'set_cells', cells: {B1: '=A2+1'}}]);
  applyEditorOps(sheet, [{op: 'style', tab: tab.id, range: 'A2', s: {b: null}}, {op: 'width', tab: tab.id, col: 'B', w: 90}, {op: 'set', tab: 'gone', cell: 'A1', v: 'x'}, {op: 'extent', tab: tab.id, rows: 300}]);
  assert.deepEqual(tab.cells, {A1: {v: '5', b: true, a: 'center'}, A2: {v: '=A1*2', a: 'center'}, B1: {v: '=A2+1'}});
  assert.equal(values(sheet).B1, '11');
  assert.equal(tab.rows, 300);
  applyEditorOps(sheet, [{op: 'add_tab', id: 'tnew', name: 'Two'}, {op: 'rename_tab', tab: 'tnew', name: 'Second'}, {op: 'move_tab', tab: 'tnew', to: 0}, {op: 'insert_cols', tab: tab.id, at: 'A'}]);
  assert.deepEqual(sheet.tabs.map((t) => t.name), ['Second', 'Sheet1']);
  assert.equal(tab.cells.C1.v, '=B2+1');
  applyEditorOps(sheet, [{op: 'delete_tab', tab: 'tnew'}, {op: 'delete_tab', tab: tab.id}]);
  assert.equal(sheet.tabs.length, 1);
  assert.throws(() => applyEditorOps(sheet, [{op: 'explode'}]), /Unknown op/);
});

test('the page and the card draw computed values', () => {
  const sheet = sheetFromTabs([{name: 'One', rows: [['Name', 'N'], ['<b>', '=2*3']]}, {name: 'Two', rows: [['x']]}]);
  applyAgentOps(sheet, [{op: 'format', tab: 'One', range: 'A1:B1', bold: true, fill: '#d9f2df'}]);
  const page = sheetPage(sheet, {title: 'Plan', date: '2026-12-07T00:00:00Z'});
  assert.match(page, /<h1 class="title">Plan<\/h1>[\s\S]*7 Dec 2026[\s\S]*<h2>One<\/h2>/);
  assert.match(page, /<td style="font-weight:600;background:#d9f2df">Name<\/td>/);
  assert.match(page, /&lt;b&gt;<\/td><td class="n">6<\/td>/);
  assert.doesNotMatch(page, /<script/);
  const card = sheetPreview(sheet);
  assert.equal(card.rows.length, 5);
  assert.equal(card.rows[0].length, 6);
  assert.deepEqual(card.rows[1][1], {t: '6', k: 'n'});
  assert.deepEqual(card.rows[0][0], {t: 'Name', k: 's', b: true, f: '#d9f2df'});
  assert.ok(JSON.stringify(card).length < 3000);
  assert.equal(createKind({}).page('not a sheet'), null);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-sheet-'));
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
  return {call, prompts, created, services};
}

test('a sheet made on the Artifacts page: live edits, versions, comments on a cell call the agent', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/sheet/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled spreadsheet');
  assert.equal(made.body.artifact.type, 'sheet');
  const id = made.body.artifact.id;
  const tab = made.body.sheet.tabs[0].id;
  const e1 = await w.call('/api/artifacts/sheet/ops', {id, title: 'Budget', ops: [{op: 'set', tab, cells: {A1: 'Rent', B1: '900', A2: 'Food', B2: '300', B3: '=SUM(B1:B2)'}}]});
  assert.equal(e1.body.artifact.title, 'Budget');
  assert.equal(e1.body.computed[tab].B3.t, '1200');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/sheet/ops', {id, ops: [{op: 'style', tab, range: 'B3', s: {n: 'currency', b: true}}]});
  assert.equal(e2.body.artifact.versions.length, 2);
  assert.equal(e2.body.computed[tab].B3.t, '$1,200.00');
  const got = await w.call('/api/artifacts/sheet?id=' + id);
  assert.equal(got.body.sheet.tabs[0].cells.B3.v, '=SUM(B1:B2)');
  assert.equal((await w.call('/api/artifacts/sheet?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp))).body.same, true);
  const v1 = await w.call('/api/artifacts/sheet?id=' + id + '&version=1');
  assert.deepEqual(v1.body.sheet.tabs[0].cells, {});
  // The card and the page.
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.rows[2][1].t, '$1,200.00');
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1 class="title">Budget<\/h1>[\s\S]*\$1,200\.00/);

  // A comment on a cell; an @mention asks the agent in a new chat.
  const c1 = await w.call('/api/artifacts/sheet/comment', {id, action: 'add', tab, cell: 'b3', quote: '$1,200.00', text: 'Is this right?', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  const thread = c1.body.comments[0];
  assert.equal(thread.blockId, tab + '!B3');
  const c2 = await w.call('/api/artifacts/sheet/comment', {id, action: 'reply', comment: thread.id, text: '@Vertex add a 10% buffer', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.match(w.prompts[0].content[0].text, /\[Sheet comment\][\s\S]*at cell Sheet1!B3 \(which shows "\$1,200\.00"\)[\s\S]*Ana: @Vertex add a 10% buffer/);
  const asked = await w.call('/api/artifacts/sheet/ask', {id, text: 'Add a chart row', tab, range: 'a1:b3'});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.match(w.prompts[1].content[0].text, /with Sheet1!A1:B3 selected/);
  assert.equal((await w.call('/api/artifacts/sheet/comment', {id, action: 'add', tab: 'nope', cell: 'A1', text: 'x'})).status, 400);

  // Restore the first version, then delete it.
  const restored = await w.call('/api/artifacts/sheet/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  assert.deepEqual((await w.call('/api/artifacts/sheet?id=' + id)).body.sheet.tabs[0].cells, {});
  await w.call('/api/artifacts/act', {action: 'remove', id});
  assert.equal((await w.call('/api/artifacts/sheet?id=' + id)).status, 404);
});

test('the sheet tool: create, read, edit, reply', async (t) => {
  const w = await world(t);
  const comments = {list: async () => [{id: 'c1', blockId: 'zz!A1', resolved: false, messages: [{author: 'person', name: 'Ana', text: 'hi'}]}], stamp: async () => '0', setSession: async () => {}, sessionOf: async () => null,
    reply: async (_id, c, input) => ({id: c, resolved: input.resolve === true, messages: [1, 2]})};
  const kind = createKind({service: () => w.services.get('projectKnowledge'), where: async () => ({sessionId: null, projectId: null}), ask: async () => ({}), comments});
  const tool = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const made = await tool.execute({action: 'create', title: 'Prices', tabs: [{name: 'Q1', rows: [['Item', 'Price'], ['Tea', 3], ['Sum', '=SUM(B2:B2)']]}]}, exec);
  assert.deepEqual(Object.keys(made.artifact).sort(), ['id', 'label', 'projectName', 'title', 'type', 'version', 'versions']);
  assert.equal(made.artifact.type, 'sheet');
  const read = await tool.execute({action: 'read', id: made.artifact.id}, exec);
  assert.equal(read.tabs[0].tab, 'Q1');
  assert.match(read.tabs[0].cells, /B3 =SUM\(B2:B2\) => 3/);
  assert.equal(read.openComments[0].from, undefined);
  assert.equal(read.openComments[0].messages[0].from, 'Ana');
  const edited = await tool.execute({action: 'edit', id: made.artifact.id, label: 'More', ops: [{op: 'set_cells', tab: 'Q1', cells: {C1: '=1/0'}}]}, exec);
  assert.equal(edited.artifact.version, 2);
  assert.equal(edited.artifact.label, 'More');
  assert.deepEqual(edited.errors, ["'Q1'!C1 =1/0 => #DIV/0!"]);
  await assert.rejects(tool.execute({action: 'edit', id: made.artifact.id, ops: [{op: 'bogus'}]}, exec), /Edit 1: op must be/);
  const replied = await tool.execute({action: 'reply', id: made.artifact.id, comment: 'c1', text: 'Done', resolve: true}, exec);
  assert.equal(replied.comment.resolved, true);
});

test('styles and cell types: format, borders, checkbox, date, person, dropdown, through the agent and the editor', () => {
  const sheet = sheetFromTabs([{name: 'T', rows: [['Task', 'Done', 'Due', 'Who', 'State'], ['Write', 'TRUE', '2026-01-31', 'Ana', 'Open'], ['Test', '', '2026-02-02', 'Bo', ''], ['=COUNTIF(B2:B3,TRUE)', '=AND(B2,NOT(B3))', '=C3-C2', '=IF(B3,"x","y")', '007']]}]);
  applyAgentOps(sheet, [
    {op: 'format', tab: 'T', range: 'A1:E1', underline: true, borders: 'bottom', bold: true},
    {op: 'format', tab: 'T', range: 'A2:B3', borders: 'outer'},
    {op: 'format', tab: 'T', range: 'E4', number: 'text'},
    {op: 'set_type', tab: 'T', range: 'B2:B3', type: 'checkbox'},
    {op: 'set_type', tab: 'T', range: 'C2:C3', type: 'date'},
    {op: 'set_type', tab: 'T', range: 'D2:D3', type: 'person'},
    {op: 'set_type', tab: 'T', range: 'E2:E3', type: 'dropdown', options: ['Open', 'Done', 'Open', '']},
  ]);
  const t = sheet.tabs[0];
  assert.deepEqual(t.cells.A1, {v: 'Task', b: true, u: true, bd: 'b'});
  assert.equal(t.cells.A2.bd, 'tl'); assert.equal(t.cells.B3.bd, 'rb');
  assert.deepEqual(t.cells.E2, {v: 'Open', ty: 'dropdown', opts: ['Open', 'Done']});
  assert.deepEqual(t.cells.B3, {bd: 'rb', ty: 'checkbox'});
  const v = values(sheet);
  assert.deepEqual([v.A4, v.B4, v.C4, v.D4, v.E4, v.B3, v.C2], ['1', 'TRUE', '2', 'y', '007', 'FALSE', '2026-01-31']);
  assert.throws(() => applyAgentOps(sheet, [{op: 'set_type', tab: 'T', range: 'A1', type: 'dropdown'}]), /needs options/);
  assert.throws(() => applyAgentOps(sheet, [{op: 'format', tab: 'T', range: 'A1', borders: 'thick'}]), /borders is/);
  // The editor: the same props cell by cell, borders, a type removed.
  applyEditorOps(sheet, [{op: 'style', tab: t.id, range: 'B2', s: {ty: null}}, {op: 'style', tab: t.id, range: 'F1', s: {ty: 'dropdown', opts: 'a, b'}}, {op: 'borders', tab: t.id, range: 'A1:B2', mode: 'none'}, {op: 'set', tab: t.id, cell: 'B3', v: 'TRUE'}]);
  assert.deepEqual(t.cells.F1, {ty: 'dropdown', opts: ['a', 'b']});
  assert.equal(t.cells.A1.bd, undefined);
  assert.equal(values(sheet).D4, 'x');
  assert.match(readView(sheet)[0].cells, /B3 TRUE \{borders rb, checkbox\}/);
  const page = sheetPage(sheet, {title: 'Tasks'});
  assert.match(page, /<td style="font-weight:600;text-decoration:underline">Task<\/td>/);
  assert.match(page, /class="cb on"/);
  assert.match(page, /<span class="chip"><i>A<\/i>Ana<\/span>/);
  assert.match(page, /<span class="dd">Open<\/span>/);
  assert.match(page, /border-right:1px solid #1f1f1f;border-bottom:1px solid #1f1f1f/);
  assert.equal(sheetPreview(sheet).rows[0][0].u, true);
});

test('charts: added by the agent and the editor, drawn as SVG on the page', () => {
  const sheet = sheetFromTabs([{name: 'Sales', rows: [['Month', 'North', 'South'], ['Jan', 10, 4], ['Feb', 12, -3], ['Mar', '=B3+1', 6]]}]);
  applyAgentOps(sheet, [{op: 'add_chart', tab: 'Sales', range: 'A1:C4', chart_type: 'line', title: 'By month <x>', anchor: 'E2'}]);
  const tab = sheet.tabs[0];
  const chart = tab.charts[0];
  assert.deepEqual({...chart, id: 'x'}, {id: 'x', type: 'line', range: 'A1:C4', title: 'By month <x>', at: 'E2', w: 480, h: 300});
  assert.deepEqual(chartData(sheet, tab, chart), {categories: ['Jan', 'Feb', 'Mar'], series: [{name: 'North', values: [10, 12, 13]}, {name: 'South', values: [4, -3, 6]}]});
  const svg = chartSvg(chartData(sheet, tab, chart), chart);
  assert.match(svg, /^<svg [^>]*width="480"/);
  assert.match(svg, /By month &lt;x&gt;/);
  assert.equal((svg.match(/<polyline/g) || []).length, 2);
  assert.match(chartSvg({categories: ['a', 'b'], series: [{name: 's', values: [1, 3]}]}, {type: 'pie'}), /<path d="M240/);
  assert.match(chartSvg({categories: [], series: []}, {}), /No numbers/);
  applyEditorOps(sheet, [{op: 'add_chart', tab: tab.id, id: 'cbar', range: 'B2:B4', type: 'bar'}, {op: 'update_chart', tab: tab.id, chart: 'cbar', at: 'H10', w: 9999}]);
  assert.equal(tab.charts[1].at, 'H10'); assert.equal(tab.charts[1].w, 1200);
  assert.equal((chartSvg(chartData(sheet, tab, tab.charts[1]), tab.charts[1]).match(/<rect [^>]*rx="1.5"/g) || []).length, 3);
  assert.match(readView(sheet)[0].charts[0], /line of A1:C4 at E2 "By month <x>"/);
  assert.equal((sheetPage(sheet, {title: 'S'}).match(/<figure class="chart"><svg/g) || []).length, 2);
  applyAgentOps(sheet, [{op: 'delete_chart', tab: 'Sales', chart: chart.id}]);
  applyEditorOps(sheet, [{op: 'delete_chart', tab: tab.id, chart: 'cbar'}]);
  assert.equal(tab.charts, undefined);
  assert.throws(() => applyAgentOps(sheet, [{op: 'add_chart', tab: 'Sales', range: 'nope'}]), /needs a range/);
});

test('charts follow inserted and deleted rows and columns', () => {
  const sheet = sheetFromTabs([{name: 'S', rows: [['Month', 'N'], ['Jan', 10], ['Feb', 20]]}]);
  applyAgentOps(sheet, [{op: 'add_chart', tab: 'S', range: 'A1:B3', chart_type: 'bar', anchor: 'D2'}]);
  const tab = sheet.tabs[0];
  applyAgentOps(sheet, [{op: 'insert_rows', tab: 'S', at: 2, count: 1}]);
  assert.equal(tab.charts[0].range, 'A1:B4');
  assert.equal(tab.charts[0].at, 'D3');
  assert.deepEqual(chartData(sheet, tab, tab.charts[0]).series[0].values.filter((v) => v !== null), [10, 20]);
  applyAgentOps(sheet, [{op: 'delete_cols', tab: 'S', at: 1, count: 1}]);
  assert.equal(tab.charts[0].range, 'A1:A4');
  assert.equal(tab.charts[0].at, 'C3');
  applyAgentOps(sheet, [{op: 'delete_cols', tab: 'S', at: 1, count: 1}]);
  assert.equal(tab.charts?.length ?? 0, 0);
});

test('import: CSV, TSV and xlsx files into a sheet', () => {
  assert.deepEqual(parseDelimited('\ufeffa,"b, c","d ""q"""\r\n1,2,"x\ny"\n\n'.replace('\ufeff', '')), [['a', 'b, c', 'd "q"'], ['1', '2', 'x\ny']]);
  assert.deepEqual(parseDelimited('a;b;c\n1;2;3'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(importTabs({filename: 'list.tsv', bytes: Buffer.from('\ufeffn\tv\nx,y\t2\n')}), [{name: 'list', rows: [['n', 'v'], ['x,y', '2']]}]);
  assert.deepEqual(importTabs({filename: 'caf\u00e9.csv', bytes: Buffer.from('caf\u00e9,1', 'latin1')})[0].rows, [['caf\u00e9', '1']]);
  assert.throws(() => importTabs({filename: 'a.xls', bytes: Buffer.from('x')}), /\.xls/);
  assert.throws(() => importTabs({filename: 'a.pdf', bytes: Buffer.from('x')}), /CSV, TSV or Excel/);
  const xlsx = writeZip([
    {name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Q1" r:id="rId1"/></sheets></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'},
    {name: 'xl/sharedStrings.xml', data: '<sst><si><t>007</t></si><si><t>Tea</t></si></sst>'},
    {name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1"><v>3</v></c><c r="C1" t="s"><v>0</v></c><c r="D1" t="b"><v>0</v></c></row><row r="2"><c r="B2"><f>B1*2</f><v>6</v></c></row></sheetData></worksheet>'},
  ]);
  const tabs = importTabs({filename: 'book.xlsx', bytes: xlsx});
  assert.deepEqual(tabs, [{name: 'Q1', rows: [['Tea', '3', "'007", 'FALSE'], ['', '=B1*2']]}]);
  const sheet = sheetFromTabs([{name: 'Q1', rows: [['old']]}]);
  const r = importIntoSheet(sheet, tabs, 'new-tab');
  assert.equal(sheet.tabs[1].name, 'Q1 (2)');
  assert.equal(r.tab, sheet.tabs[1].id);
  assert.deepEqual(Object.fromEntries(Object.entries(computedView(sheet)[r.tab]).map(([k, v]) => [k, v.t])), {A1: 'Tea', B1: '3', C1: '007', D1: 'FALSE', B2: '6'});
  const wide = importIntoSheet(sheet, [{name: 'Wide', rows: [Array.from({length: 250}, () => 'x')]}], 'replace');
  assert.deepEqual(sheet.tabs.map((x) => x.name), ['Wide']);
  assert.equal(Object.keys(sheet.tabs[0].cells).length, 200);
  assert.equal(wide.truncated, true);
});

test('Google Sheets links: the CSV export link, public sheets only', async () => {
  assert.equal(googleCsvUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn_-x/edit#gid=123'), 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn_-x/export?format=csv&gid=123');
  assert.equal(googleCsvUrl('https://docs.google.com/spreadsheets/u/0/d/1AbCdEfGhIjKlMn/edit?usp=sharing'), 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/export?format=csv');
  assert.equal(googleCsvUrl('http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit'), null);
  assert.equal(googleCsvUrl('https://evil.example/spreadsheets/d/1AbCdEfGhIjKlMn/edit'), null);
  const asked = [];
  const ok = async (url, init) => {
    asked.push(url);
    assert.equal(init.redirect, 'manual');
    if (url.includes('docs.google.com')) return new Response(null, {status: 307, headers: {location: 'https://doc-0s-sheets.googleusercontent.com/export/x'}});
    return new Response('a,b\n1,2\n', {headers: {'content-type': 'text/csv'}});
  };
  assert.equal(await fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=0', ok), 'a,b\n1,2\n');
  assert.deepEqual(asked, ['https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/export?format=csv&gid=0', 'https://doc-0s-sheets.googleusercontent.com/export/x']);
  const login = async () => new Response(null, {status: 302, headers: {location: 'https://accounts.google.com/ServiceLogin?continue=x'}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', login), /not public/);
  const elsewhere = async () => new Response(null, {status: 302, headers: {location: 'https://evil.example/x'}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', elsewhere), /not public/);
  const html = async () => new Response('<!DOCTYPE html><html>', {headers: {'content-type': 'text/html'}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', html), /not public/);
  const big = async () => new Response('x', {headers: {'content-type': 'text/csv', 'content-length': String(30 * 1024 * 1024)}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', big), /20 MB/);
  await assert.rejects(fetchGoogleCsv('https://example.com/x', ok), /not a Google Sheets link/);
});

test('the import route: a file into an empty sheet, a Google link as a new tab, the chart route', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/sheet/create', {title: 'Imports'});
  const id = made.body.artifact.id;
  const csv = await w.call('/api/artifacts/sheet/import', {id, filename: 'prices.csv', base64: Buffer.from('Item,Price\nTea,3\nCake,4.5\n').toString('base64')});
  assert.equal(csv.status, 200);
  assert.equal(csv.body.mode, 'replace');
  assert.deepEqual(csv.body.sheet.tabs.map((x) => x.name), ['prices']);
  assert.equal(csv.body.tab, csv.body.sheet.tabs[0].id);
  assert.equal(csv.body.artifact.versions.at(-1).label, 'Imported prices.csv');
  assert.equal(csv.body.artifact.versions.at(-1).author, 'person');
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://docs.google.com/')) return new Response('x,y\n1,=1+1\n', {headers: {'content-type': 'text/csv'}});
    return real(url, init);
  };
  t.after(() => { globalThis.fetch = real; });
  const g = await w.call('/api/artifacts/sheet/import', {id, url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=7'});
  assert.equal(g.status, 200);
  assert.equal(g.body.mode, 'new-tab');
  assert.deepEqual(g.body.sheet.tabs.map((x) => x.name), ['prices', 'Google Sheet']);
  assert.equal(g.body.computed[g.body.tab].B2.t, '2');
  assert.equal(g.body.artifact.versions.length, 3);
  assert.equal((await w.call('/api/artifacts/sheet/import', {id, url: 'https://example.com/x'})).status, 400);
  assert.equal((await w.call('/api/artifacts/sheet/import', {id, filename: 'e.csv', base64: Buffer.from('\n\n').toString('base64')})).status, 400);
  // A chart, by the person, read as SVG.
  const tab = csv.body.tab;
  await w.call('/api/artifacts/sheet/ops', {id, ops: [{op: 'add_chart', tab, id: 'c1', range: 'A1:B3', type: 'bar', title: 'Prices'}]});
  const svg = await w.call('/api/artifacts/sheet/chart?id=' + id + '&tab=' + tab + '&chart=c1');
  assert.match(svg.body, /^<svg[\s\S]*Prices[\s\S]*Cake/);
  assert.equal((await w.call('/api/artifacts/sheet/chart?id=' + id + '&tab=' + tab + '&chart=zz')).status, 404);
});

test('the sheet tool sets styles, types and charts', async (t) => {
  const w = await world(t);
  const kind = createKind({service: () => w.services.get('projectKnowledge'), where: async () => ({sessionId: null, projectId: null}), ask: async () => ({}), comments: null});
  const tool = kind.tool();
  const props = tool.parameters.ops.items.properties;
  assert.ok(props.borders && props.chart_type && props.options && props.underline);
  assert.match(tool.description, /set_type/);
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const made = await tool.execute({action: 'create', title: 'Plan', tabs: [{name: 'P', rows: [['Step', 'Done'], ['One', true]]}]}, exec);
  await tool.execute({action: 'edit', id: made.artifact.id, ops: [
    {op: 'format', tab: 'P', range: 'A1:B1', underline: true, borders: 'all'},
    {op: 'set_type', tab: 'P', range: 'B2:B5', type: 'checkbox'},
    {op: 'add_chart', tab: 'P', range: 'A1:B2', chart_type: 'pie', anchor: 'D1'},
  ]}, exec);
  const read = await tool.execute({action: 'read', id: made.artifact.id}, exec);
  assert.match(read.tabs[0].cells, /A1 Step \{underline, borders trbl\}/);
  assert.match(read.tabs[0].cells, /B2 TRUE \{checkbox\}/);
  assert.match(read.tabs[0].charts[0], /pie of A1:B2 at D1/);
});

test('a chart leaves out date and checkbox columns', () => {
  const sheet = sheetFromTabs([{name: 'T', rows: [['Task', 'Done', 'Due', 'Hours'], ['A', 'TRUE', '2026-03-02', 3], ['B', 'FALSE', '2026-04-20', 5]]}]);
  applyAgentOps(sheet, [{op: 'set_type', tab: 'T', range: 'B2:B3', type: 'checkbox'}, {op: 'add_chart', tab: 'T', range: 'A1:D3'}]);
  assert.deepEqual(chartData(sheet, sheet.tabs[0], sheet.tabs[0].charts[0]).series, [{name: 'Hours', values: [3, 5]}]);
});
