// Data (kinds/data.js): the dashboard format, CSV and type inference, widget results computed by
// the server, the agent's and the person's ops, the tool, the routes with a real store, the page.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {apply as applyMemory} from '../../project-memory/index.js';
import {apply} from '../index.js';
import {createComments} from '../docs.js';
import {renderArtifact} from '../render.js';
import {applyOps, buildPrompt, cleanTheme, computeAll, computeWidget, createKind, dataPage, dataPreview, dataText, formatNumber, inferType, paletteOf, parseCsv, parseData, query, tableFrom, tablesOfFile, toDate, toNumber, widgetSvg} from './data.js';

const CSV = 'month,region,revenue,units\n2024-01,North,"1,200",10\n2024-01,South,800,7\n2024-02,North,1500,12\n2024-02,South,900,9\n2024-03,North,1700,14\n';

function sample() {
  const d = parseData({});
  applyOps(d, [{op: 'add_dataset', name: 'Sales', csv: CSV}]);
  return d;
}

test('CSV, numbers, dates and column types', () => {
  assert.deepEqual(parseCsv('a;b\n"x;y";2\n\n'), [['a', 'b'], ['x;y', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t"say ""hi"""'), [['a', 'b'], ['1', 'say "hi"']]);
  assert.equal(toNumber('$1,234.5'), 1234.5);
  assert.equal(toNumber('45%'), 45);
  assert.equal(toNumber('abc'), null);
  assert.equal(toDate('2024/3/5'), '2024-03-05');
  assert.equal(toDate('2024-13-01'), null);
  assert.equal(inferType(['1', '', '2.5']), 'number');
  assert.equal(inferType(['2024-01-01', '2024-02']), 'date');
  assert.equal(inferType(['a', '1']), 'text');
  const t = tableFrom({rows: [{name: 'A', n: '3'}, {name: 'B', n: 4}]});
  assert.deepEqual(t.columns, [{name: 'name', type: 'text'}, {name: 'n', type: 'number'}]);
  assert.deepEqual(t.rows, [['A', 3], ['B', 4]]);
  assert.throws(() => tableFrom({}), /csv text or rows/);
});

test('parse never trusts its input', () => {
  const d = parseData(JSON.stringify({datasets: [{id: 'd1', name: 'X', columns: [{name: 'a', type: 'number'}, {name: 'a'}, 'b'], rows: [['1', 2, 3], 'junk']}],
    widgets: [{id: 'w1', kind: 'evil', w: 9, h: -1, dataset: 'nope', limit: 'x'}, {id: 'w1', kind: 'kpi'}], filters: [{column: 'a', dataset: 'd1', values: ['1']}, {}]}));
  assert.deepEqual(d.datasets[0].columns.map((c) => c.name), ['a', 'a (2)', 'b']);
  assert.deepEqual(d.datasets[0].rows, [[1, '2', '3'], [null, '', '']]);
  assert.equal(d.widgets[0].kind, 'bar');
  assert.equal(d.widgets[0].w, 4);
  assert.equal(d.widgets[0].h, 1);
  assert.equal(d.widgets[0].dataset, 'd1');
  assert.notEqual(d.widgets[1].id, 'w1');
  assert.equal(d.filters.length, 1);
  assert.equal(parseData('not json').datasets.length, 0);
  assert.equal(JSON.parse(dataText(d)).format, 'vx-data');
});

test('the server computes every widget', () => {
  const d = sample();
  applyOps(d, [
    {op: 'add_widget', kind: 'kpi', title: 'Revenue', y: ['revenue'], x: 'month', format: 'currency'},
    {op: 'add_widget', kind: 'line', x: 'month', y: ['revenue'], groupBy: 'region'},
    {op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue', 'units'], agg: 'avg'},
    {op: 'add_widget', kind: 'pie', x: 'month', y: ['revenue'], limit: 2},
    {op: 'add_widget', kind: 'table', x: 'region', y: ['revenue'], agg: 'sum'},
    {op: 'add_widget', kind: 'table', y: ['region', 'units'], sort: '-units', filter: [{column: 'units', op: 'gte', value: 9}]},
    {op: 'add_widget', kind: 'scatter', x: 'units', y: ['revenue']},
    {op: 'add_widget', kind: 'text', text: '## Notes\n- **up**'},
    {op: 'add_widget', kind: 'bar', x: 'nope', y: ['revenue']},
  ]);
  const [kpi, line, bar, pie, grouped, rows, scatter, text, broken] = d.widgets.map((w) => computeWidget(d, w));
  assert.equal(kpi.value, 6100);
  assert.equal(kpi.display, '$6,100');
  assert.deepEqual(kpi.spark, [2000, 2400, 1700]);
  assert.deepEqual(line.labels, ['2024-01', '2024-02', '2024-03']);
  assert.deepEqual(line.series, [{name: 'North', values: [1200, 1500, 1700]}, {name: 'South', values: [800, 900, null]}]);
  assert.deepEqual(bar.labels, ['North', 'South']);
  assert.deepEqual(bar.series.map((s) => s.values), [[1466.666667, 850], [12, 8]]);
  assert.deepEqual(pie.labels, ['2024-01', 'Other']);
  assert.deepEqual(pie.series[0].values, [2000, 4100]);
  assert.deepEqual(grouped.rows, [['North', 4400], ['South', 1700]]);
  assert.deepEqual(rows.rows, [['North', 14], ['North', 12], ['North', 10], ['South', 9]]);
  assert.equal(scatter.series[0].points.length, 5);
  assert.match(text.html, /<h2>Notes<\/h2>/);
  assert.match(broken.error, /No column "nope"/);
  assert.equal(line.title, 'Revenue by month and region');
  // The global chips filter the widgets of their dataset.
  applyOps(d, [{op: 'set_filters', filters: [{dataset: 'Sales', column: 'region', values: ['South']}]}]);
  assert.equal(computeAll(d)[d.widgets[0].id].value, 1700);
  assert.throws(() => applyOps(d, [{op: 'set_filters', filters: [{dataset: 'Sales', column: 'nope'}]}]), /No column/);
  assert.equal(formatNumber(1234567, 'compact'), '1.2M');
  assert.equal(formatNumber(0.256, 'percent'), '25.6%');
  assert.equal(formatNumber(1500, 'currency:EUR'), '\u20ac1,500');
});

test('ops: datasets and widgets, by the agent and the person', () => {
  const d = sample();
  const ds = d.datasets[0];
  applyOps(d, [{op: 'append_rows', dataset: ds.id, csv: 'region,month,units,revenue\nSouth,2024-03,5,600'}]);
  assert.deepEqual(ds.rows.at(-1), ['2024-03', 'South', 600, 5]);
  applyOps(d, [{op: 'append_rows', dataset: 'sales', rows: [{month: '2024-04', region: 'North', revenue: 10, units: 1}]}]);
  assert.equal(ds.rows.length, 7);
  const [a] = applyOps(d, [{op: 'add_widget', kind: 'bar', x: 'region', y: ['units']}]);
  const [b] = applyOps(d, [{op: 'add_widget', kind: 'kpi', y: 'units', after: undefined}]);
  applyOps(d, [{op: 'update_widget', widget: a, kind: 'line', title: 'Units'}, {op: 'move_widget', widget: b, to: 0}]);
  assert.deepEqual(d.widgets.map((w) => w.id), [b, a]);
  assert.equal(d.widgets[1].kind, 'line');
  assert.equal(d.widgets[1].x, 'region');
  assert.throws(() => applyOps(d, [{op: 'delete_widget', widget: 'gone'}]), /Op 1: No widget "gone"/);
  applyOps(d, [{op: 'delete_widget', widget: 'gone'}, {op: 'update_widget', widget: 'gone', title: 'x'}], {person: true});
  applyOps(d, [{op: 'set_column_type', dataset: ds.id, column: 'units', type: 'text'}]);
  assert.equal(ds.rows[0][3], '10');
  applyOps(d, [{op: 'replace_rows', dataset: ds.id, csv: 'k,v\na,1'}, {op: 'rename_dataset', dataset: ds.id, name: 'Small'}]);
  assert.deepEqual(ds.columns.map((c) => c.type), ['text', 'number']);
  assert.equal(ds.name, 'Small');
  assert.match(computeWidget(d, d.widgets[1]).error, /No column "region"/);
  assert.throws(() => applyOps(d, [{op: 'add_dataset', name: 'Big', rows: [['n'], ...Array.from({length: 5001}, (_x, i) => [i])]}]), /at most 5000 rows/);
  assert.throws(() => applyOps(d, [{op: 'nope'}]), /op must be/);
  applyOps(d, [{op: 'delete_dataset', dataset: ds.id}]);
  assert.equal(d.datasets.length, 0);
  const q = query(sample(), {dataset: 'Sales', groupBy: 'region', y: ['units'], agg: 'avg'});
  assert.deepEqual(q.result.map((r) => r['avg(units)']), [12, 8]);
  assert.equal(query(sample(), {dataset: 'Sales'}).stats.revenue.sum, 6100);
});

test('the page and the card preview', () => {
  const d = sample();
  applyOps(d, [{op: 'add_widget', kind: 'kpi', title: 'Revenue <b>', y: ['revenue']}, {op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}, {op: 'add_widget', kind: 'table'}]);
  const html = dataPage(d, {title: 'Sales & more', date: '2026-01-02T00:00:00Z'});
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /Sales &amp; more/);
  assert.match(html, /Revenue &lt;b&gt;/);
  assert.match(html, /<svg[^>]*role="img"/);
  assert.match(html, /<table>/);
  assert.doesNotMatch(html, /<script/);
  const p = dataPreview(d);
  assert.deepEqual(p.widgets.map((w) => w.kind), ['kpi', 'bar', 'table']);
  assert.ok(JSON.stringify(p).length < 4000);
  assert.equal(createKind({}).page('{"not":"data"}'), null);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-data-'));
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
  const service = () => services.get('projectKnowledge');
  return {call, prompts, service, home: join(temp, 'dsh')};
}

test('the agent tool: create, read, edit, query, reply', async (t) => {
  const w = await world(t);
  const comments = createComments({home: w.home});
  const kind = createKind({service: w.service, where: async () => ({}), comments, ask: async () => ({sessionId: 's'})});
  defineTool(kind.tool());
  const made = await kind.run({action: 'create', title: 'Sales', datasets: [{name: 'Sales', csv: CSV}], widgets: [{kind: 'kpi', title: 'Revenue', y: ['revenue']}], label: 'First'});
  assert.equal(made.artifact.type, 'data');
  assert.equal(made.artifact.label, 'First');
  assert.equal(made.widgets[0].result.value, 6100);
  const id = made.artifact.id;
  const read = await kind.run({action: 'read', id});
  assert.equal(read.datasets[0].rows, 5);
  assert.equal(read.datasets[0].first.length, 5);
  const edit = await kind.run({action: 'edit', id, ops: [{op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}, {op: 'update_widget', widget: read.widgets[0].id, format: 'compact'}], label: 'Chart'});
  assert.equal(edit.artifact.versions, 2);
  assert.deepEqual(edit.widgets.map((x) => x.kind), ['kpi', 'bar']);
  await assert.rejects(kind.run({action: 'edit', id, ops: [{op: 'delete_widget', widget: 'nope'}]}), /No widget/);
  const q = await kind.run({action: 'query', id, dataset: 'Sales', groupBy: 'month'});
  assert.equal(q.artifact.id, id);
  assert.equal(q.query.groups, 3);
  const thread = await comments.add(id, {blockId: read.widgets[0].id, text: 'why?'});
  const reply = await kind.run({action: 'reply', id, comment: thread.id, text: 'Because.', resolve: true});
  assert.equal(reply.comment.resolved, true);
});

test('the routes: made on the Artifacts page, CSV, live edits, comments call the agent, restore', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/data/create', {title: '', csv: CSV, name: 'Sales'});
  assert.equal(made.status, 200);
  const id = made.body.artifact.id;
  assert.equal(made.body.artifact.title, 'Untitled dashboard');
  const dsId = made.body.data.datasets[0].id;
  const e1 = await w.call('/api/artifacts/data/ops', {id, title: 'Sales', ops: [{op: 'add_widget', kind: 'bar', dataset: dsId, x: 'region', y: ['revenue']}]});
  const wid = e1.body.data.widgets[0].id;
  assert.deepEqual(e1.body.results[wid].labels, ['North', 'South']);
  assert.match(e1.body.svgs[wid], /<rect/);
  await w.call('/api/artifacts/data/ops', {id, ops: [{op: 'update_widget', widget: wid, kind: 'pie'}]});
  const got = await w.call('/api/artifacts/data?id=' + id);
  assert.equal(got.body.artifact.title, 'Sales');
  assert.equal(got.body.data.widgets[0].kind, 'pie');
  assert.equal(got.body.artifact.versions.length, 2, 'the person\'s edits in one stretch share a version');
  const same = await w.call('/api/artifacts/data?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.equal(same.body.same, true);
  const bad = await w.call('/api/artifacts/data/ops', {id, ops: [{op: 'add_widget', kind: 'bar', dataset: 'nope'}]});
  assert.equal(bad.status, 400);
  const c = await w.call('/api/artifacts/data/comment', {id, action: 'add', widgetId: wid, text: '@Vertex make it a bar chart', name: 'Ana'});
  assert.equal(c.body.asked, true);
  assert.equal(c.body.comments[0].blockId, wid);
  assert.match(w.prompts[0].content[0].text, /dashboard tool/);
  const asked = await w.call('/api/artifacts/data/ask', {id, text: 'Add a KPI', widgetId: wid});
  assert.equal(asked.body.asked, true);
  assert.match(w.prompts[1].content[0].text, /Add a KPI/);
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.widgets[0].kind, 'pie');
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.equal(page.body.kind, 'html');
  assert.match(page.body.html, /<h1>Sales<\/h1>/);
  const v1 = await w.call('/api/artifacts/data/version?id=' + id + '&version=1');
  assert.equal(v1.body.data.widgets.length, 0);
  const restored = await w.call('/api/artifacts/data/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.length, 3);
  assert.equal((await w.call('/api/artifacts/data?id=' + id)).body.data.widgets.length, 0);
  assert.equal(typeof renderArtifact, 'function');
});

test('formats: layout, sections, steps and the short, by ops', () => {
  const d = sample();
  applyOps(d, [
    {op: 'set_format', layout: 'analysis'},
    {op: 'set_intro', text: 'The year in **numbers**.'},
    {op: 'add_section', section: 's1', heading: 'North leads', text: 'North sold more.'},
    {op: 'add_widget', widget: 'wb', kind: 'bar', x: 'region', y: ['revenue'], section: 's1'},
    {op: 'add_widget', widget: 'wl', kind: 'line', x: 'month', y: ['revenue']},
    {op: 'add_section', heading: 'Over time', widgets: ['wl', 'nope'], after: 's1'},
    {op: 'add_step', step: 'p1', heading: 'First', text: 'It starts.', widget: 'wl'},
    {op: 'add_step', heading: 'Then', text: 'It grows.'},
    {op: 'add_widget', widget: 'wk', kind: 'kpi', y: ['revenue'], step: 'p1'},
  ]);
  assert.equal(d.layout, 'analysis');
  assert.deepEqual(d.sections.map((x) => x.widgets), [['wb'], ['wl']]);
  assert.equal(d.steps[0].widget, 'wk');
  applyOps(d, [{op: 'move_section', section: d.sections[1].id, to: 0}, {op: 'update_step', step: 'p1', heading: 'Start', widget: 'wb'}, {op: 'delete_widget', widget: 'wb'}]);
  assert.equal(d.sections[1].id, 's1');
  assert.deepEqual(d.sections[1].widgets, []);
  assert.equal(d.steps[0].heading, 'Start');
  assert.equal(d.steps[0].widget, '', 'a deleted widget leaves the steps');
  applyOps(d, [{op: 'set_format', layout: 'short'}]);
  assert.equal(d.short.widget, 'wl', 'the short picks the first chart');
  applyOps(d, [{op: 'set_short', headline: 'Up 40%', takeaway: 'North grew.', source: 'Sales log'}]);
  assert.equal(d.short.headline, 'Up 40%');
  assert.throws(() => applyOps(d, [{op: 'set_short', widget: 'gone'}]), /No widget "gone"/);
  assert.throws(() => applyOps(d, [{op: 'set_format', layout: 'poster'}]), /layout must be/);
  assert.throws(() => applyOps(d, [{op: 'update_section', section: 'gone'}]), /No section "gone"/);
  applyOps(d, [{op: 'update_section', section: 'gone', heading: 'x'}, {op: 'delete_step', step: 'gone'}], {person: true});
  // Kept as JSON and read back, never trusting the blocks.
  const back = parseData(dataText(d));
  assert.equal(back.layout, 'short');
  assert.equal(back.steps.length, 2);
  assert.equal(back.intro, 'The year in **numbers**.');
  const evil = parseData({layout: 'evil', sections: [{id: 'x', heading: 'h'.repeat(500), widgets: ['ghost']}], steps: 'no', short: {widget: 'ghost', headline: 7}, theme: {colors: {primary: 'red', accent: '#AABBCC'}, fonts: {body: 'Inter;}</style>'}}});
  assert.equal(evil.layout, '');
  assert.equal(evil.sections[0].heading.length, 160);
  assert.deepEqual(evil.sections[0].widgets, []);
  assert.equal(evil.short.widget, '');
  assert.deepEqual(evil.theme, {name: '', colors: {accent: '#aabbcc'}, fonts: {body: 'Inter/style'}});
  assert.equal(cleanTheme(null), null);
  for (const k of ['dashboard', 'analysis', 'scrolly', 'short']) assert.ok(buildPrompt(k).length > 20);
});

test('the page in each format, and the design system colours', () => {
  const d = sample();
  applyOps(d, [{op: 'add_widget', widget: 'wb', kind: 'bar', title: 'By region', x: 'region', y: ['revenue']}, {op: 'add_widget', widget: 'wk', kind: 'kpi', title: 'Total', y: ['revenue']},
    {op: 'add_section', heading: 'Regions <now>', text: 'North **leads**.', widgets: ['wb']}, {op: 'add_step', heading: 'One', text: 'A.', widget: 'wb'}, {op: 'add_step', heading: 'Two', text: 'B.', widget: 'wk'}, {op: 'add_step', heading: 'Three', text: 'C.'},
    {op: 'set_short', headline: 'North <leads>', takeaway: 'By far.', widget: 'wb', source: 'Log'}]);
  const dash = dataPage(d, {title: 'T'});
  assert.match(dash, /class="grid"/);
  assert.doesNotMatch(dash, /<script/);
  d.layout = 'analysis';
  const an = dataPage(d, {title: 'T'});
  assert.match(an, /<article class="doc">/);
  assert.match(an, /<h2>Regions &lt;now&gt;<\/h2>/);
  assert.match(an, /<b>leads<\/b>/);
  assert.match(an, /<figure class="fig"><figcaption>By region/);
  assert.doesNotMatch(an, /<script/);
  d.layout = 'scrolly';
  const sc = dataPage(d, {title: 'T'});
  assert.match(sc, /IntersectionObserver/);
  assert.match(sc, /class="sticky|class="stick"/);
  assert.equal((sc.match(/class="sfig/g) ?? []).length, 2);
  assert.equal((sc.match(/<section class="step/g) ?? []).length, 3);
  assert.match(sc, /<section class="step" data-w="wk">.*Three/s, 'a step without a chart keeps the one before');
  d.layout = 'short';
  const sh = dataPage(d, {title: 'T', date: '2026-01-02T00:00:00Z'});
  assert.match(sh, /aspect-ratio:1080\/1350/);
  assert.match(sh, /<h1>North &lt;leads&gt;<\/h1>/);
  assert.match(sh, /By far\./);
  assert.match(sh, /Log · 2 Jan 2026/);
  // A design system: its colours draw the charts and style the page.
  d.theme = cleanTheme({name: 'Brand', colors: {background: '#fffaf0', text: '#222222', primary: '#123456', secondary: '#abcdef', accent: '#fffaf1'}, fonts: {heading: '"Serif X", serif'}});
  assert.deepEqual(paletteOf(d.theme).slice(0, 3), ['#123456', '#abcdef', '#3b6fd8'], 'a colour too close to the background is skipped');
  const themed = dataPage(d, {title: 'T'});
  assert.match(themed, /fill="#123456"/);
  assert.match(themed, /background:#fffaf0/);
  assert.match(themed, /font-family:"Serif X", serif/);
  assert.match(widgetSvg(computeWidget(d, d.widgets[0]), {palette: ['#000001']}), /#000001/);
  assert.equal(dataPreview(d).layout, 'short');
});

test('files the person imports: CSV, TSV, JSON; Excel waits for xlsx.js', async () => {
  const [csv] = await tablesOfFile('Sales 2024.csv', Buffer.from(CSV));
  assert.equal(csv.name, 'Sales 2024');
  const [tsv] = await tablesOfFile('a.tsv', Buffer.from('k\tv\na\t1\n'));
  assert.equal(tsv.csv, 'k\tv\na\t1\n');
  const [js] = await tablesOfFile('rows.json', Buffer.from(JSON.stringify([{k: 'a', v: 1}])));
  assert.deepEqual(js.rows, [{k: 'a', v: 1}]);
  assert.deepEqual(await tablesOfFile('empty.csv', Buffer.from('only,header\n')), []);
  await assert.rejects(tablesOfFile('bin.csv', Buffer.from([0, 1, 2, 3, 65])), /not text/);
  let hasXlsx = true;
  try { await import('../xlsx.js'); } catch { hasXlsx = false; }
  if (!hasXlsx) await assert.rejects(tablesOfFile('book.xlsx', Buffer.from('PK\u0003\u0004')), /Excel import is not available yet, export as CSV/);
});

test('the routes: import a file, pick a format (the agent builds it), the theme from the design system', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/data/create', {title: 'New'});
  const id = made.body.artifact.id;
  assert.equal(made.body.data.layout, '');
  const imported = await w.call('/api/artifacts/data/source', {id, filename: 'sales.csv', base64: Buffer.from(CSV).toString('base64')});
  assert.equal(imported.status, 200);
  assert.equal(imported.body.data.datasets[0].name, 'sales');
  assert.equal(imported.body.data.datasets[0].rows.length, 5);
  assert.deepEqual(imported.body.added, [imported.body.data.datasets[0].id]);
  assert.equal(imported.body.data.widgets.length, 0, 'the format comes next');
  assert.equal((await w.call('/api/artifacts/data/source', {id, filename: 'x.csv', base64: ''})).status, 400);
  assert.equal((await w.call('/api/artifacts/data/format', {id, format: 'poster'})).status, 400);
  const picked = await w.call('/api/artifacts/data/format', {id, format: 'scrolly', build: true});
  assert.equal(picked.body.data.layout, 'scrolly');
  assert.equal(picked.body.asked, true);
  const prompt = w.prompts.at(-1).content[0].text;
  assert.match(prompt, /Scrollyteller/);
  assert.match(prompt, /add_step/);
  assert.match(prompt, /sales \(5 rows; month, region, revenue, units\)/);
  const quiet = await w.call('/api/artifacts/data/format', {id, format: 'analysis'});
  assert.equal(quiet.body.asked, undefined);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<article class="doc">/);
  const asked = await w.call('/api/artifacts/data/ask', {id, text: 'Read the sales from my connectors'});
  assert.equal(asked.body.asked, true);
  assert.match(w.prompts.at(-1).content[0].text, /connector tools.*add_dataset/s);

  // A kind with a design system: the person's edits keep its colours for the shared page.
  const kind = createKind({service: w.service, where: async () => ({}), comments: createComments({home: w.home}), ask: async () => ({sessionId: 's'}), designSystemOf: async () => ({name: 'Brand', colors: {primary: '#aa3311', background: '#ffffff'}, fonts: {}})});
  const routes = new Map();
  kind.routes((path, _m, fn) => routes.set(path, fn), async (r) => r.json());
  const post = (path, input) => routes.get(path)(new Request('http://x' + path, {method: 'POST', body: JSON.stringify(input)}), new URL('http://x' + path));
  const out = await post('/api/artifacts/data/ops', {id, ops: [{op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}]});
  assert.equal(out.palette[0], '#aa3311');
  assert.match(Object.values(out.svgs)[0], /#aa3311/);
  assert.equal(out.data.theme.colors.primary, '#aa3311');
});

test('the tool lets the agent set the format, add sections and steps, and add data it read', async (t) => {
  const w = await world(t);
  const kind = createKind({service: w.service, where: async () => ({}), comments: createComments({home: w.home}), ask: async () => ({sessionId: 's'})});
  const tool = kind.tool();
  defineTool(tool);
  const ops = tool.parameters.ops.items.properties;
  for (const op of ['set_format', 'add_section', 'add_step', 'set_short', 'add_dataset']) assert.ok(ops.op.enum.includes(op), op);
  for (const field of ['layout', 'section', 'step', 'heading', 'widgets', 'headline', 'takeaway', 'source']) assert.ok(ops[field], field);
  assert.match(tool.description, /connectors/);
  assert.match(tool.description, /scrollyteller/);
  const made = await kind.run({action: 'create', title: 'Story', layout: 'scrolly', datasets: [{name: 'Read from a connector', rows: [{region: 'North', revenue: 3}, {region: 'South', revenue: 5}]}],
    ops: [{op: 'add_widget', widget: 'w1', kind: 'bar', x: 'region', y: ['revenue']}, {op: 'add_step', heading: 'South wins', text: 'By two.', widget: 'w1'}]});
  assert.equal(made.layout, 'scrolly');
  assert.equal(made.steps[0].widget, 'w1');
  const id = made.artifact.id;
  const edit = await kind.run({action: 'edit', id, ops: [{op: 'add_dataset', name: 'More', rows: [['k', 'v'], ['a', 1]]}, {op: 'set_format', layout: 'analysis'}, {op: 'add_section', heading: 'Why', widgets: ['w1']}]});
  assert.equal(edit.layout, 'analysis');
  const read = await kind.run({action: 'read', id});
  assert.equal(read.layout, 'analysis');
  assert.equal(read.datasets.length, 2);
  assert.deepEqual(read.sections[0].widgets, ['w1']);
});
