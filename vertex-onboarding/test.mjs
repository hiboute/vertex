import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { indexesFrom, coderAddress, coderFacts, DEFAULT_INDEXES } from './index.js';

// The Client half registers itself with dsh's module loader; a stub loader and a stub React
// are enough to reach its pure `logic`.
async function loadClient() {
  const source = await readFile(new URL('./client.js', import.meta.url), 'utf8');
  let loaded;
  const window = { __ModuleLoader__: { load: (module) => { loaded = module; } } };
  new Function('window', source)(window);
  const react = { createElement: (_, props) => props, useState: () => [], useEffect: () => {}, useSyncExternalStore: () => undefined };
  return loaded.factory((name) => { if (name === 'react') return react; throw new Error(`unexpected require ${name}`); });
}
const { logic } = await loadClient();

const entry = (name, plugin, extra = {}) => ({
  name,
  title: { en: extra.title ?? name },
  metadata: { keywords: plugin ? [`vertex-plugin:${plugin}`] : [], labels: extra.labels ?? [] },
  installation: { status: extra.installed ? 'installed' : 'not-installed' },
  defaultVersion: '1.0.0',
  versions: extra.noVersion ? [] : [{ version: '1.0.0', install: { spec: `github:x/y#abc&path:${name}`, ...(extra.registry ? { registry: extra.registry } : {}) } }],
});

const index = [
  entry('@v/projects-host', 'projects', { title: 'Projects: host', labels: ['work'] }),
  entry('@v/projects-ui', 'projects', { title: 'Projects: UI', labels: ['ui'] }),
  entry('@v/artifacts', 'artifacts', { title: 'Artifacts' }),
  entry('@v/runners', 'runners', { title: 'Runners' }),
  entry('@v/coder-devbox', 'coder', { title: 'Coder dev box' }),
  entry('@v/retry', 'llm-stream-retry', { title: 'Model stream retry', installed: true }),
  entry('@v/split-a', 'split', { title: 'Split: one' }),
  entry('@v/split-b', 'split', { title: 'Split: two', installed: true }),
  entry('@v/mixed-a', 'mixed', { title: 'Alpha' }),
  entry('@v/mixed-b', 'mixed', { title: 'Beta' }),
  entry('@v/loose', null, { title: 'Loose' }),
];

test('bundles are grouped by their vertex-plugin keyword, in index order', () => {
  const groups = logic.groupEntries(index);
  assert.deepEqual(groups.map((g) => g.id), ['projects', 'artifacts', 'runners', 'coder', 'llm-stream-retry', 'split', 'mixed', '@v/loose']);
  const projects = groups[0];
  assert.equal(projects.title, 'Projects');
  assert.deepEqual(projects.entries.map((e) => e.name), ['@v/projects-host', '@v/projects-ui']);
  assert.deepEqual(projects.labels, ['work', 'ui']);
  assert.equal(groups.find((g) => g.id === 'split').title, 'Split');
  assert.equal(groups.find((g) => g.id === 'mixed').title, 'Alpha + Beta');
  assert.equal(groups.find((g) => g.id === 'coder').title, 'Coder dev box');
  assert.equal(logic.groupEntries(index, undefined, 'fr').find((g) => g.id === 'runners').title, 'Runners et environnements');
});

test('a group is installed all, some or none', () => {
  const groups = logic.groupEntries(index);
  const state = Object.fromEntries(groups.map((g) => [g.id, g.installed]));
  assert.equal(state['llm-stream-retry'], 'all');
  assert.equal(state.split, 'some');
  assert.equal(state.projects, 'none');
});

test('artifacts needs projects and coder needs runners', () => {
  const groups = logic.groupEntries(index);
  assert.deepEqual(groups.find((g) => g.id === 'artifacts').needs, ['projects']);
  assert.deepEqual(groups.find((g) => g.id === 'coder').needs, ['runners']);
  assert.deepEqual(logic.missingDependencies(['artifacts', 'coder', 'llm-stream-retry'], groups), [
    { id: 'artifacts', missing: ['projects'] },
    { id: 'coder', missing: ['runners'] },
  ]);
  assert.deepEqual(logic.missingDependencies(['artifacts', 'projects'], groups), []);
});

test('an installed dependency is not missing and is not added', () => {
  const installed = index.map((e) => (e.name.startsWith('@v/projects') ? { ...e, installation: { status: 'installed' } } : e));
  const groups = logic.groupEntries(installed);
  assert.deepEqual(logic.missingDependencies(['artifacts'], groups), []);
  assert.deepEqual(logic.withDependencies(['artifacts'], 'artifacts', groups), ['artifacts']);
});

test('adding a dependency keeps the selection', () => {
  const groups = logic.groupEntries(index);
  assert.deepEqual(logic.withDependencies(['coder', 'split'], 'coder', groups).sort(), ['coder', 'runners', 'split']);
  assert.deepEqual(logic.withDependencies([], 'unknown', groups), []);
});

test('dependencies install first, the rest in index order', () => {
  const groups = logic.groupEntries(index);
  assert.deepEqual(logic.installOrder(['coder', 'artifacts', 'runners', 'projects', 'split'], groups), ['projects', 'artifacts', 'runners', 'coder', 'split']);
  assert.deepEqual(logic.installOrder(['coder', 'coder', 'nope'], groups), ['coder']);
});

test('install steps cover the bundles not installed yet, pinned as Discover does', () => {
  const groups = logic.groupEntries([...index, entry('@v/old', 'old', { noVersion: true }), entry('@v/npm', 'npm', { registry: 'https://registry.example' })]);
  assert.deepEqual(logic.installSteps(groups.find((g) => g.id === 'split')).map((s) => s.name), ['@v/split-a']);
  assert.deepEqual(logic.installSteps(groups.find((g) => g.id === 'llm-stream-retry')), []);
  const [step] = logic.installSteps(groups.find((g) => g.id === 'coder'));
  assert.deepEqual(step, {
    name: '@v/coder-devbox', version: '1.0.0', spec: 'github:x/y#abc&path:@v/coder-devbox',
    options: { enabled: true, expected: { name: '@v/coder-devbox', version: '1.0.0' } },
  });
  assert.equal(logic.installSteps(groups.find((g) => g.id === 'npm'))[0].options.registry, 'https://registry.example');
  assert.deepEqual(logic.installSteps(groups.find((g) => g.id === 'old')), [{ name: '@v/old', problem: 'incompatible' }]);
});

test("Coder's token page follows the address", () => {
  assert.equal(logic.coderTokensUrl('https://coder.example.test/'), 'https://coder.example.test/settings/tokens');
  assert.equal(logic.coderTokensUrl(' http://coder:3000 '), 'http://coder:3000/settings/tokens');
  assert.equal(logic.coderTokensUrl('coder.example.test'), null);
  assert.equal(logic.coderTokensUrl(''), null);
});

test('the Host half reads VERTEX_PLUGIN_INDEXES like install-roadmap.mjs', () => {
  assert.deepEqual(indexesFrom({}), [...DEFAULT_INDEXES]);
  assert.deepEqual(indexesFrom({ VERTEX_PLUGIN_INDEXES: '' }), []);
  assert.deepEqual(indexesFrom({ VERTEX_PLUGIN_INDEXES: 'https://a.test/i.json, https://b.test/i.json\nhttps://a.test/i.json' }), ['https://a.test/i.json', 'https://b.test/i.json']);
});

test('a Coder address is http(s), without credentials, query or fragment', () => {
  assert.equal(coderAddress('https://coder.example.test/'), 'https://coder.example.test');
  assert.equal(coderAddress('http://10.0.0.2:3000'), 'http://10.0.0.2:3000');
  for (const bad of ['', 'coder.example.test', 'ftp://coder.test', 'https://u:p@coder.test', 'https://coder.test/?a=1', 'https://coder.test/#x', null])
    assert.equal(coderAddress(bad), null, String(bad));
});

test('the Coder step facts come from the coder-devbox row and CODER_URL', () => {
  assert.deepEqual(coderFacts(undefined, {}), { available: false, suggestedUrl: '', url: '', tokenSet: false });
  assert.deepEqual(coderFacts({ options: { config: { url: 'https://c.test', token: 'secret' } } }, { CODER_URL: 'https://prefill.test/' }), {
    available: true, suggestedUrl: 'https://prefill.test', url: 'https://c.test', tokenSet: true,
  });
  // A `!!js` expression is not a literal: the running value is used instead.
  const facts = coderFacts({ options: { config: { url: { __jsExpr: 'env.X' } } }, fiber: { config: { url: 'https://run.test', token: '' } } }, {});
  assert.equal(facts.url, 'https://run.test');
  assert.equal(facts.tokenSet, false);
});

async function setupDialog(t, search, installBundle) {
  const slots = {};
  t.mock.method(globalThis, 'fetch', async () => Response.json({ indexes: ['example'] }));
  const client = await loadClient();
  client.apply({
    effect: (start) => start(),
    locale: { register() {}, bind: () => (key) => key, resolveText: (value) => value.en },
    configForms: { get: () => ({ getSnapshot: () => ({ value: { done: true } }), subscribe() {} }) },
    slots: { inject: (_, add) => add(), register: ({ name }, component) => { slots[name] = component; } },
    remote: {
      pluginMarket: { listIndexes: async () => ({ ok: true, value: [{ url: 'example' }] }), search },
      pluginManager: { installBundle },
    },
  });
  return slots['shell.overlay']();
}

test('Try again reloads a stalled catalog and ignores a second click while reading', async (t) => {
  let attempts = 0;
  const { store, actions } = await setupDialog(t, async () => ({
    ok: true, value: { entries: [index[0]], nextOffset: ++attempts === 1 ? 0 : null },
  }));
  await actions.open();
  assert.equal(store.get().phase, 'error');
  await Promise.all([actions.reload(), actions.reload()]);
  assert.equal(attempts, 2);
  assert.equal(store.get().phase, 'choose');
  assert.equal(store.get().groups.length, 1);
});

test('a failed dependency blocks its dependents while unrelated installs continue', async (t) => {
  const calls = [];
  const { store, actions } = await setupDialog(t, async () => ({ ok: true, value: { entries: index } }),
    async (_, { expected }) => {
      calls.push(expected.name);
      return { ok: true, value: expected.name === '@v/runners' ? { application: 'applied' } : {} };
    });
  await actions.open();
  for (const id of ['artifacts', 'projects', 'runners']) actions.toggle(id);
  await Promise.all([actions.install(), actions.install()]);
  assert.deepEqual(calls, ['@v/projects-host', '@v/runners']);
  assert.equal(store.get().progress.artifacts.reason, 'dependencyFailed');
  assert.equal(store.get().progress.runners.status, 'done');
});
