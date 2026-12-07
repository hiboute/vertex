// Design systems (design-systems.js): the folder format, the summary guessed from tokens,
// import and export as .zip, the routes, the agent tool, and built-ins that stay read-only.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {buildManifest, cleanPath, cleanTokens, createDesignSystems, summarize, toHex, tokensCss} from './design-systems.js';
import {createWorkspace} from './workspace.js';
import {readZip, writeZip} from './zip.js';

async function home(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-ds-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}
function harness(ds) {
  const routes = new Map();
  ds.routes((path, methods, handler) => routes.set(path, handler), async (request) => JSON.parse(await request.text()));
  const call = async (method, path, input) => {
    const url = new URL('http://x' + path);
    const handler = routes.get(url.pathname);
    assert.ok(handler, 'no route ' + url.pathname);
    const request = new Request(url, method === 'GET' ? {} : {method, body: Buffer.isBuffer(input) ? input : JSON.stringify(input)});
    try {
      const out = await handler(request, url);
      return out instanceof Response ? out : {status: 200, json: out};
    } catch (e) { return {status: e.status ?? 500, error: e.message}; }
  };
  return {routes, call};
}

test('tokens are cleaned, and summarised by name heuristics with overrides', () => {
  const t = cleanTokens({name: 'X', color: {themes: [{id: 'light', name: 'Light'}, {id: 'dark'}], tokens: [
    {name: '--Ground', value: {light: '#FAFAFA', dark: '#111'}, usage: 'page'},
    {name: 'ink', value: '#222222'},
    {name: 'brand-500', value: {light: 'rgba(10, 20, 30, 0.5)'}},
    {name: 'evil', value: {light: 'red;} body{x:url(a)'}},
  ]}, radius: {tokens: [{name: 'r-card', value: '0.75rem'}]}, type: {families: {sans: 'Inter, sans-serif', serif: 'Lora; }'}}});
  assert.deepEqual(t.color.tokens.map((x) => x.name), ['ground', 'ink', 'brand-500']);
  assert.equal(t.type.families.serif, undefined);
  const s = summarize('ds-x', t, '# X\n\nWarm and calm.\n');
  assert.equal(s.colors.background, '#fafafa');
  assert.equal(s.colors.text, '#222222');
  assert.equal(s.colors.primary, '#0a141e');
  assert.equal(s.radius, 12);
  assert.equal(s.fonts.body, 'Inter, sans-serif');
  assert.equal(s.notes, 'Warm and calm.');
  const o = summarize('ds-x', {...t, summary: {colors: {accent: '#ff0000'}, radius: 3, notes: 'Own'}});
  assert.equal(o.colors.accent, '#ff0000');
  assert.equal(o.radius, 3);
  assert.equal(o.notes, 'Own');
  assert.equal(toHex('#abc'), '#aabbcc');
  const css = tokensCss({color: {themes: [{id: 'light'}, {id: 'dark'}], tokens: [{name: 'bg', value: {light: '#fff', dark: '#000'}, usage: 'a */ b'}]}, type: {fonts: [{family: 'Sample', file: 'fonts/sample.woff2'}]}, spacing: {tokens: [{name: 'space-1', value: 4}]}});
  assert.match(css, /@font-face \{ font-family: "Sample"; src: url\("fonts\/sample.woff2"\) format\("woff2"\)/);
  assert.match(css, /:root, \[data-theme="light"\] \{\n {2}--bg: #fff; \/\* a \* \/ b \*\//);
  assert.match(css, /\[data-theme="dark"\] \{\n {2}--bg: #000;/);
  assert.match(css, /--space-1: 4px;/);
  assert.equal(cleanPath('../x'), null);
  assert.equal(cleanPath('a/.hidden'), null);
  assert.equal(cleanPath('components/Button/README.md'), 'components/Button/README.md');
  const m = buildManifest(['README.md', 'tokens.json', 'components/Card/README.md', 'assets/Logos/mark.svg', 'assets/x.png'], (p) => ({'components/Card/README.md': '# Card\n\nGroup: Layout\n\nA box.\n'})[p] ?? null);
  assert.deepEqual(m.components, [{name: 'Card', group: 'Layout', summary: 'A box.'}]);
  assert.deepEqual(m.assetGroups.map((g) => g.name), ['Logos', 'Assets']);
});

test('built-ins are listed, read and read-only; a duplicate round-trips through files', async (t) => {
  const ds = createDesignSystems({home: await home(t)});
  const all = await ds.list();
  assert.deepEqual(all.map((s) => s.id), ['builtin-neutral', 'builtin-editorial', 'builtin-ocean', 'builtin-forest', 'builtin-mono']);
  assert.equal(all[1].summary.fonts.heading, 'Georgia, "Times New Roman", serif');
  assert.equal(all[0].summary.colors.background, '#ffffff');
  assert.equal(all[0].summary.radius, 8);
  assert.equal(all[0].components, 3);
  const it = await ds.item('builtin-ocean');
  assert.deepEqual(it.components.map((c) => c.name), ['Button', 'Card', 'Heading']);
  assert.match((await ds.readFile('builtin-ocean', 'components/Button/preview.html')).toString(), /<style data-tokens>[\s\S]*--accent: #ff5a5f/);
  await assert.rejects(ds.write('builtin-ocean', 'README.md', 'x'), /read-only/);
  await assert.rejects(ds.remove('builtin-mono'), /read-only/);

  const copy = await ds.create({from: 'builtin-ocean'});
  assert.equal(copy.name, 'Ocean copy');
  assert.equal(copy.builtin, false);
  assert.match((await ds.readFile(copy.id, 'README.md')).toString(), /^# Ocean copy\n/);
  const tokens = (await ds.item(copy.id)).tokens;
  tokens.color.tokens.find((x) => x.name === 'accent').value.light = '#123456';
  await ds.setTokens(copy.id, JSON.stringify(tokens));
  const after = await ds.item(copy.id);
  assert.equal(after.system.summary.colors.accent, '#123456');
  assert.match((await ds.readFile(copy.id, 'tokens.css')).toString(), /--accent: #123456;/);
  assert.match((await ds.readFile(copy.id, 'components/Card/preview.html')).toString(), /--accent: #123456;/);
  const manifest = JSON.parse((await ds.readFile(copy.id, 'manifest.json')).toString());
  assert.equal(manifest.manifestVersion, 3);
  assert.equal(manifest.namespace, 'ocean-copy');
  assert.ok(manifest.files.includes('components/Button/preview.html'));
  await ds.write(copy.id, 'components/Badge/README.md', '# Badge\n\nGroup: Status\n\nA small label.\n');
  assert.deepEqual((await ds.item(copy.id)).components.map((c) => c.name), ['Badge', 'Button', 'Card', 'Heading']);
  await ds.removeFile(copy.id, 'components/Badge/README.md');
  assert.equal((await ds.item(copy.id)).components.length, 3);
  await assert.rejects(ds.write(copy.id, '../escape.txt', 'x'), /not allowed/);
  await assert.rejects(ds.write(copy.id, 'manifest.json', '{}'), /made on every save/);
  await assert.rejects(ds.write(copy.id, 'tokens.json', '{nope'), /valid JSON/);
  await ds.rename(copy.id, 'Harbour');
  assert.equal((await ds.item(copy.id)).system.name, 'Harbour');
  assert.equal(JSON.parse((await ds.readFile(copy.id, 'tokens.json')).toString()).color.themes.length, 2);
});

test('import: a nested top folder, unsafe names skipped, README only; export round-trips', async (t) => {
  const dir = await home(t);
  const ds = createDesignSystems({home: dir});
  const zip = writeZip([
    {name: 'Sample Kit/README.md', data: '# Sample Kit\n\nCalm and plain.\n'},
    {name: 'Sample Kit/tokens.json', data: JSON.stringify({name: 'Sample Kit', color: {tokens: [{name: 'background', value: {light: '#fefefe'}}]}})},
    {name: 'Sample Kit/assets/Logos/mark.svg', data: '<svg xmlns="http://www.w3.org/2000/svg"/>'},
    {name: 'Sample Kit/../evil.txt', data: 'x'},
    {name: 'Sample Kit/.git/config', data: 'x'},
    {name: 'Sample Kit/.DS_Store', data: 'x'},
  ]);
  const sys = await ds.importZip({filename: 'kit.zip', bytes: zip});
  assert.equal(sys.name, 'Sample Kit');
  assert.equal(sys.summary.colors.background, '#fefefe');
  const it = await ds.item(sys.id);
  assert.deepEqual(it.files.map((f) => f.path), ['README.md', 'assets/Logos/mark.svg', 'manifest.json', 'tokens.css', 'tokens.json']);
  assert.deepEqual(it.assets, [{group: 'Logos', files: [{path: 'assets/Logos/mark.svg', bytes: 41, type: 'image'}]}]);
  await assert.rejects(stat(join(dir, 'artifacts', 'design-systems', 'evil.txt')));

  const bare = await ds.importZip({filename: 'plain-notes.zip', bytes: writeZip([{name: 'README.md', data: '# Notes\n'}])});
  assert.equal(bare.name, 'plain notes');
  assert.ok((await ds.item(bare.id)).files.some((f) => f.path === 'tokens.css'));
  await assert.rejects(ds.importZip({bytes: writeZip([{name: 'a.txt', data: 'x'}])}), /not a design system/);

  const out = await ds.exportZip(sys.id);
  assert.equal(out.name, 'sample-kit.zip');
  const entries = readZip(out.bytes);
  assert.ok(entries.every((e) => e.name.startsWith('sample-kit/')));
  const again = await ds.importZip({bytes: out.bytes});
  assert.equal(again.name, 'Sample Kit');
  assert.equal((await ds.item(again.id)).files.length, it.files.length);
});

test('routes: list, item, file headers, export, create, write, delete, raw import, ask', async (t) => {
  const dir = await home(t);
  const prompts = [];
  const sessions = [];
  const sessionController = {list: async () => ({items: sessions.map((sessionId) => ({sessionId}))}), create: async ({sessionId}) => { sessions.push(sessionId); }, rename: async () => {}, prompt: async (p) => { prompts.push(p); }};
  const ds = createDesignSystems({home: dir, optional: (n) => (n === 'sessionController' ? sessionController : undefined), workspaceFor: async () => ({id: 'w1'})});
  const {call} = harness(ds);
  assert.equal((await call('GET', '/api/artifacts/design-systems')).json.systems.length, 5);
  const made = (await call('POST', '/api/artifacts/design-systems', {action: 'create', name: 'Studio'})).json.system;
  assert.match(made.id, /^ds-/);
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'write', id: made.id, path: 'components/Tag/preview.html', content: '<p>tag</p>'})).status, 200);
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'write', id: made.id, path: 'assets/Pictures/dot.png', base64: Buffer.from([137, 80, 78, 71]).toString('base64')})).status, 200);
  const item = (await call('GET', '/api/artifacts/design-systems/item?id=' + made.id)).json;
  assert.equal(item.system.name, 'Studio');
  assert.deepEqual(item.components.map((c) => c.name), ['Tag']);
  const html = await call('GET', '/api/artifacts/design-systems/file?id=' + made.id + '&path=components/Tag/preview.html');
  assert.equal(html.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(html.headers.get('content-security-policy'), /^sandbox allow-scripts/);
  assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
  const png = await call('GET', '/api/artifacts/design-systems/file?id=' + made.id + '&path=assets/Pictures/dot.png&download=1');
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.match(png.headers.get('content-disposition'), /^attachment/);
  assert.equal((await call('GET', '/api/artifacts/design-systems/file?id=' + made.id + '&path=../x')).status, 400);
  const zip = await call('GET', '/api/artifacts/design-systems/export?id=builtin-neutral');
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  assert.ok(readZip(Buffer.from(await zip.arrayBuffer())).some((e) => e.name === 'neutral/components/Button/preview.html'));
  const raw = await call('POST', '/api/artifacts/design-systems/import?name=Raw%20one', writeZip([{name: 'README.md', data: '# R\n'}]));
  assert.equal(raw.json.system.name, 'Raw one');
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'import', filename: 'b.zip', base64: writeZip([{name: 'tokens.json', data: '{"name":"B64"}'}]).toString('base64')})).json.system.name, 'B64');
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'rename', id: made.id, name: 'Studio 2'})).json.system.name, 'Studio 2');
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'tokens', id: made.id, tokens: {name: 'Studio 2', radius: {tokens: [{name: 'radius', value: '6px'}]}}})).json.system.summary.radius, 6);
  const asked = (await call('POST', '/api/artifacts/design-systems', {action: 'ask', id: made.id, text: 'Add a dark theme'})).json;
  assert.equal(asked.made, true);
  assert.match(prompts[0].content[0].text, /design system "Studio 2" \(id ds-[^)]+\)[\s\S]*Add a dark theme/);
  assert.equal(JSON.parse(await readFile(join(dir, 'artifacts', 'design-systems', made.id, '.chat'), 'utf8')).sessionId, asked.sessionId);
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'ask', id: made.id, text: 'Again'})).json.sessionId, asked.sessionId);
  assert.ok(!(await ds.item(made.id)).files.some((f) => f.path === '.chat'));
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'delete', id: 'builtin-neutral'})).status, 400);
  assert.equal((await call('POST', '/api/artifacts/design-systems', {action: 'delete', id: made.id})).json.deleted, true);
  assert.equal((await call('GET', '/api/artifacts/design-systems/item?id=' + made.id)).status, 404);
});

test('the workspace: meta, designSystemOf, the tool, and the old JSON store migrated', async (t) => {
  const dir = await home(t);
  await mkdir(join(dir, 'artifacts'), {recursive: true});
  await writeFile(join(dir, 'artifacts', 'design-systems.json'), JSON.stringify({systems: [{id: 'ds-old1', name: 'Old one', colors: {primary: '#112233', background: '#fafafa'}, fonts: {heading: 'Georgia', body: 'Inter'}, radius: 6, notes: 'From before.'}]}));
  const view = {id: 'a1', type: 'slides', title: 'Deck'};
  const service = () => ({artifacts: {item: async (id) => { if (id !== 'a1') throw Object.assign(new Error('nope'), {status: 404}); return view; }}});
  const docs = {comments: {sessionOf: async () => null}, workspaceFor: async () => ({id: 'w1'})};
  const ws = createWorkspace({service, optional: () => undefined, docs, home: dir});
  const routes = new Map();
  ws.routes((path, methods, handler) => routes.set(path, handler), async (r) => JSON.parse(await r.text()));
  const old = (await ws.designSystems.list()).find((s) => s.id === 'ds-old1');
  assert.equal(old.name, 'Old one');
  assert.equal(old.summary.colors.primary, '#112233');
  assert.equal(old.summary.fonts.heading, 'Georgia, serif');
  assert.equal(old.summary.radius, 6);
  assert.equal(old.summary.notes, 'From before.');
  const tool = ws.tool();
  assert.equal(tool.name, 'design_system');
  assert.deepEqual(tool.parameters.action.enum, ['list', 'get', 'read', 'write', 'tokens', 'create', 'use']);
  const listed = await tool.execute({action: 'list'});
  assert.equal(listed.systems.length, 6);
  const got = await tool.execute({action: 'get', id: 'builtin-editorial'});
  assert.ok(got.tokens.colors.includes('accent #c2410c'));
  assert.match(got.readme, /^# Editorial/);
  assert.match((await tool.execute({action: 'read', id: 'builtin-editorial', path: 'components/Card/README.md'})).text, /## Props/);
  const made = (await tool.execute({action: 'create', name: 'Agent made'})).system;
  await tool.execute({action: 'write', id: made.id, path: 'README.md', content: '# Agent made\n\nBold and bright.\n'});
  const tok = await tool.execute({action: 'tokens', id: made.id, tokens: JSON.stringify({name: 'Agent made', color: {tokens: [{name: 'primary', value: {light: '#ff6600'}}]}})});
  assert.equal(tok.system.summary.colors.primary, '#ff6600');
  assert.equal(tok.system.summary.notes, 'Bold and bright.');
  await assert.rejects(tool.execute({action: 'write', id: 'builtin-mono', path: 'README.md', content: 'x'}), /read-only/);
  await tool.execute({action: 'use', artifact: 'a1', id: made.id});
  const sum = await ws.designSystemOf('a1');
  assert.deepEqual(Object.keys(sum).sort(), ['colors', 'fonts', 'id', 'name', 'notes', 'radius']);
  assert.equal(sum.id, made.id);
  assert.equal(sum.colors.primary, '#ff6600');
  const metaGet = await routes.get('/api/artifacts/meta')(new Request('http://x/api/artifacts/meta?id=a1'), new URL('http://x/api/artifacts/meta?id=a1'));
  assert.equal(metaGet.designSystem.name, 'Agent made');
  const set = await routes.get('/api/artifacts/meta')(new Request('http://x/api/artifacts/meta', {method: 'POST', body: JSON.stringify({id: 'a1', designSystem: 'builtin-forest'})}), new URL('http://x/api/artifacts/meta'));
  assert.equal(set.designSystem.name, 'Forest');
  await assert.rejects(routes.get('/api/artifacts/meta')(new Request('http://x/api/artifacts/meta', {method: 'POST', body: JSON.stringify({id: 'a1', designSystem: 'ds-missing'})}), new URL('http://x/api/artifacts/meta')), /No such design system/);
  await tool.execute({action: 'use', artifact: 'a1', id: ''});
  assert.equal(await ws.designSystemOf('a1'), null);
});
