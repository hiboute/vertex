import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, rmSync, symlinkSync, existsSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { installRoadmap, indexSources, indexTargets, installTarget, migrationPlan, readIndex, setupProfile, writeMarketIndexes, MARKET_BUNDLE, NATIVE_RECORD } from '../install-roadmap.mjs';

const YAML = createRequire(import.meta.url)('yaml');

test('bundle installation preserves profile settings and is idempotent', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source');
  mkdirSync(profile); mkdirSync(join(source, 'feature'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ private: true, dependencies: { '@example/user-plugin': '1.0.0' }, dsh: { profile: { bundles: ['@example/user-plugin'], custom: true } } }));
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }]));
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  assert.deepEqual(installRoadmap(profile, source), ['@local/feature']);
  const first = readFileSync(join(profile, 'package.json'), 'utf8');
  installRoadmap(profile, source);
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), first);
  const pkg = JSON.parse(first);
  assert.equal(pkg.dependencies['@example/user-plugin'], '1.0.0');
  assert.equal(pkg.dsh.profile.custom, true);
  assert.deepEqual(pkg.dsh.profile.bundles, ['@example/user-plugin', '@local/feature']);
  assert.equal(readlinkSync(join(profile, 'node_modules/@local/feature')), join(source, 'feature'));
});

test('bundle installation rejects identity mismatches and never replaces real module folders', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-refuse-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source');
  mkdirSync(join(profile, 'node_modules/@local/feature'), { recursive: true });
  mkdirSync(join(source, 'feature'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), '{}');
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }]));
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/wrong' }));
  assert.throws(() => installRoadmap(profile, source), /identity mismatch/);
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  writeFileSync(join(profile, 'node_modules/@local/feature/keep'), 'user data');
  assert.throws(() => installRoadmap(profile, source), /non-symlink/);
  assert.equal(readFileSync(join(profile, 'node_modules/@local/feature/keep'), 'utf8'), 'user data');
});

test('the bundles of the plugins are linked after the core ones, and a plugin taken out of the image leaves the profile', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-plugins-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source'), plugins = join(root, 'plugins');
  mkdirSync(profile); mkdirSync(join(source, 'feature'), { recursive: true }); mkdirSync(join(plugins, 'extra/panel'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ private: true, dependencies: { '@local/mine': 'link:/somewhere/that/is/not' }, dsh: { profile: { bundles: ['@local/mine'] } } }));
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }]));
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  writeFileSync(join(plugins, 'extra/plugin.json'), JSON.stringify({ id: 'extra', bundles: ['panel'] }));
  writeFileSync(join(plugins, 'extra/panel/package.json'), JSON.stringify({ name: '@local/extra-panel' }));
  assert.deepEqual(installRoadmap(profile, source, plugins), ['@local/feature', '@local/extra-panel']);
  let pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  // A @local link to a folder that is gone (a plugin no longer shipped) is taken out.
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/feature', '@local/extra-panel']);
  assert.equal(pkg.dependencies['@local/mine'], undefined);
  assert.equal(readlinkSync(join(profile, 'node_modules/@local/extra-panel')), join(plugins, 'extra/panel'));
  // The plugin goes: its bundle goes with it at the next start.
  rmSync(join(plugins, 'extra'), { recursive: true });
  assert.deepEqual(installRoadmap(profile, source, plugins), ['@local/feature']);
  pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/feature']);
  assert.equal(pkg.dependencies['@local/extra-panel'], undefined);
  assert.throws(() => readlinkSync(join(profile, 'node_modules/@local/extra-panel')), /ENOENT/);
});

test('a plugin bundle named like a core one takes its place, and the core copy comes back when the plugin goes', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-moved-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source'), plugins = join(root, 'plugins');
  mkdirSync(profile); mkdirSync(join(source, 'lab'), { recursive: true }); mkdirSync(join(plugins, 'lab/lab'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ private: true }));
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/lab', directory: 'lab' }, { name: '@local/other', directory: 'other' }]));
  mkdirSync(join(source, 'other'));
  writeFileSync(join(source, 'lab/package.json'), JSON.stringify({ name: '@local/lab' }));
  writeFileSync(join(source, 'other/package.json'), JSON.stringify({ name: '@local/other' }));
  writeFileSync(join(plugins, 'lab/plugin.json'), JSON.stringify({ id: 'lab', bundles: ['lab'] }));
  writeFileSync(join(plugins, 'lab/lab/package.json'), JSON.stringify({ name: '@local/lab' }));
  assert.deepEqual(installRoadmap(profile, source, plugins), ['@local/other', '@local/lab']);
  assert.equal(readlinkSync(join(profile, 'node_modules/@local/lab')), join(plugins, 'lab/lab'));
  rmSync(join(plugins, 'lab'), { recursive: true });
  assert.deepEqual(installRoadmap(profile, source, plugins), ['@local/lab', '@local/other']);
  assert.equal(readlinkSync(join(profile, 'node_modules/@local/lab')), join(source, 'lab'));
  const pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  // The profile keeps the order it had: the bundle is the same one, from another folder.
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/other', '@local/lab']);
});

test('the kit is linked into the profile as a dependency, not as a bundle, and a copy the profile installed itself is left alone', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-kit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source');
  mkdirSync(profile); mkdirSync(join(source, 'feature'), { recursive: true }); mkdirSync(join(source, 'kit'));
  writeFileSync(join(profile, 'package.json'), '{}');
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }]));
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  writeFileSync(join(source, 'kit/package.json'), JSON.stringify({ name: '@local/vertex-kit', version: '1.0.0' }));
  assert.deepEqual(installRoadmap(profile, source), ['@local/feature']);
  const first = readFileSync(join(profile, 'package.json'), 'utf8');
  const pkg = JSON.parse(first);
  assert.equal(pkg.dependencies['@local/vertex-kit'], `link:${join(source, 'kit')}`);
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/feature']);
  assert.equal(readlinkSync(join(profile, 'node_modules/@local/vertex-kit')), join(source, 'kit'));
  installRoadmap(profile, source);
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), first);
  // Installed from its archive by the profile: the dependency and the folder stay as they are.
  rmSync(join(profile, 'node_modules/@local/vertex-kit'));
  mkdirSync(join(profile, 'node_modules/@local/vertex-kit'));
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ ...pkg, dependencies: { ...pkg.dependencies, '@local/vertex-kit': 'file:/opt/harness/vertex-kit.tgz' } }));
  installRoadmap(profile, source);
  assert.equal(JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')).dependencies['@local/vertex-kit'], 'file:/opt/harness/vertex-kit.tgz');
  assert.throws(() => readlinkSync(join(profile, 'node_modules/@local/vertex-kit')), /EINVAL/);
});

test('a bundle the person installed as a package is left alone: not replaced, not relinked, not pruned', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-native-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source'), plugins = join(root, 'plugins');
  mkdirSync(join(source, 'feature'), { recursive: true }); mkdirSync(join(plugins, 'extra/panel'), { recursive: true });
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }]));
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  writeFileSync(join(plugins, 'extra/plugin.json'), JSON.stringify({ id: 'extra', bundles: ['panel'] }));
  writeFileSync(join(plugins, 'extra/panel/package.json'), JSON.stringify({ name: '@local/extra-panel', version: '1.0.0' }));
  // As pnpm leaves it: a version in package.json, a real folder (or its own link) in node_modules.
  mkdirSync(join(profile, 'node_modules/@local/extra-panel'), { recursive: true });
  writeFileSync(join(profile, 'node_modules/@local/extra-panel/package.json'), JSON.stringify({ name: '@local/extra-panel', version: '0.9.0' }));
  mkdirSync(join(profile, 'node_modules/@local/gone'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ dependencies: { '@local/extra-panel': '0.9.0', '@local/gone': '1.0.0' }, dsh: { profile: { bundles: ['@local/gone'] } } }));
  // It threw "Refusing to replace non-symlink" before; the linked bundles around it still come.
  assert.deepEqual(installRoadmap(profile, source, plugins), ['@local/feature']);
  const pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies['@local/extra-panel'], '0.9.0');
  // Not listed as a bundle for the person either: enabling it is dsh's plugin manager's.
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/gone', '@local/feature']);
  assert.equal(JSON.parse(readFileSync(join(profile, 'node_modules/@local/extra-panel/package.json'), 'utf8')).version, '0.9.0');
  // An installed package no plugin ships any more is not pruned: only links to folders that are gone are.
  assert.equal(pkg.dependencies['@local/gone'], '1.0.0');
  // A folder that is there with no such dependency is still refused: that is not pnpm's doing.
  writeFileSync(join(profile, 'package.json'), JSON.stringify({}));
  assert.throws(() => installRoadmap(profile, source, plugins), /non-symlink/);
});

const COMMIT = 'a'.repeat(40);
const INDEX = {
  format: 1,
  plugins: [
    { name: '@local/steel-browser', versions: [{ version: '1.2.0', source: { type: 'git', url: 'https://github.com/o/plugins', commit: COMMIT, path: 'plugins/steel/steel-browser' } }] },
    { name: '@local/studio', versions: [{ version: '2.0.0', source: { type: 'git', url: 'https://github.com/o/plugins.git', commit: COMMIT, path: 'plugins/studio/studio' } }] },
    { name: '@local/broken', versions: [{ version: '1.0.0', source: { type: 'git', url: 'https://github.com/o/plugins', commit: 'main' } }] },
  ],
};
const GIT_INDEX = 'git+https://github.com/o/plugins.git?path=index.json&ref=market';

test('the deployment\'s plugin indexes and what dsh installs for each entry', () => {
  assert.deepEqual(indexSources({ VERTEX_PLUGIN_INDEXES: ` ${GIT_INDEX}, https://x.test/index.json,,ftp://no, ${GIT_INDEX}` }), [GIT_INDEX, 'https://x.test/index.json']);
  assert.deepEqual(indexSources({}), []);
  assert.equal(installTarget('@local/a', { type: 'git', url: 'https://github.com/o/p', commit: COMMIT, path: 'plugins/a' }), `git+https://github.com/o/p.git#${COMMIT}&path:/plugins/a`);
  // A branch is not a pin: dsh installs one exact commit.
  assert.equal(installTarget('@local/a', { type: 'git', url: 'https://github.com/o/p', commit: 'main' }), null);
  assert.deepEqual(Object.keys(indexTargets([INDEX, { plugins: [{ name: '@local/studio', versions: [{ version: '9.0.0', source: { type: 'git', url: 'https://other', commit: COMMIT } }] }] }])), ['@local/steel-browser', '@local/studio']);
  assert.equal(indexTargets([INDEX])['@local/studio'].version, '2.0.0');
});

test('a git index is read with git, as the person, at its ref and path', async () => {
  const calls = [];
  const git = async (args) => { calls.push(args); return args.includes('show') ? JSON.stringify(INDEX) : ''; };
  assert.deepEqual(await readIndex(GIT_INDEX, { git }), INDEX);
  assert.deepEqual(calls[1].slice(2), ['fetch', '-q', '--depth', '1', '--no-tags', 'https://github.com/o/plugins.git', 'market']);
  assert.deepEqual(calls[2].slice(2), ['show', 'FETCH_HEAD:index.json']);
  const fetched = await readIndex('https://x.test/index.json', { fetchImpl: async () => ({ ok: true, json: async () => INDEX }) });
  assert.deepEqual(fetched, INDEX);
  await assert.rejects(readIndex('https://x.test/index.json', { fetchImpl: async () => ({ ok: false, status: 404 }) }), /answered 404/);
});

function profileWith(t, pkg, patch) {
  const root = mkdtempSync(join(tmpdir(), 'vertex-market-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'dsh', 'profiles', 'web');
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'package.json'), JSON.stringify(pkg, null, 2));
  if (patch !== undefined) writeFileSync(join(profile, 'cordis.patch.yml'), patch);
  return { root, profile, pkg: () => JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')), patch: () => YAML.parse(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')) };
}

test('Discover is turned on once, with the deployment\'s indexes after the person\'s own, and the gate registry\'s index goes', (t) => {
  const p = profileWith(t, { dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }, '# mine\n- id: shell\n  config:\n    x: 1\n- id: plugin-market\n  config:\n    indexes:\n      - https://mine.test/index.json\n      - http://127.0.0.1:4873/index.json\n');
  const record = {};
  const out = writeMarketIndexes(p.profile, [GIT_INDEX], YAML, record);
  assert.deepEqual(out, { enabled: true, added: [GIT_INDEX], removed: ['http://127.0.0.1:4873/index.json'] });
  assert.deepEqual(p.pkg().dsh.profile.bundles, ['@deepseek-ai/dsh-base', MARKET_BUNDLE]);
  assert.deepEqual(p.patch(), [{ id: 'shell', config: { x: 1 } }, { id: 'plugin-market', config: { indexes: ['https://mine.test/index.json', GIT_INDEX] } }]);
  assert.match(readFileSync(join(p.profile, 'cordis.patch.yml'), 'utf8'), /^# mine/);
  assert.equal(record.market, true);
  // Idempotent.
  assert.deepEqual(writeMarketIndexes(p.profile, [GIT_INDEX], YAML, record), { enabled: false, added: [], removed: [] });
  // The person turns Discover off: it stays off, and the row dsh would refuse loses the deployment's index.
  const pkg = p.pkg(); pkg.dsh.profile.bundles = ['@deepseek-ai/dsh-base']; writeFileSync(join(p.profile, 'package.json'), JSON.stringify(pkg));
  assert.deepEqual(writeMarketIndexes(p.profile, [GIT_INDEX], YAML, record), { enabled: false, added: [], removed: [GIT_INDEX] });
  assert.deepEqual(p.pkg().dsh.profile.bundles, ['@deepseek-ai/dsh-base']);
  assert.deepEqual(p.patch()[1], { id: 'plugin-market', config: { indexes: ['https://mine.test/index.json'] } });
});

test('a profile with only the gate registry\'s index and no deployment index loses that entry', (t) => {
  const p = profileWith(t, { dsh: { profile: { bundles: [MARKET_BUNDLE] } } }, '- id: plugin-market\n  config:\n    indexes:\n      - http://127.0.0.1:4873/index.json\n');
  assert.deepEqual(writeMarketIndexes(p.profile, [], YAML, {}), { enabled: false, added: [], removed: ['http://127.0.0.1:4873/index.json'] });
  assert.deepEqual(p.patch(), []);
  // A fresh profile without a patch file gets one.
  const q = profileWith(t, {});
  writeMarketIndexes(q.profile, [GIT_INDEX], YAML, {});
  assert.deepEqual(q.patch(), [{ id: 'plugin-market', config: { indexes: [GIT_INDEX] } }]);
});

test('the migration replaces what came from the old catalog and nothing else', () => {
  const targets = indexTargets([INDEX]);
  const dependencies = {
    '@local/steel-browser': 'link:/data/plugins/active/steel/steel-browser',
    '@local/studio': '2.0.0',
    '@local/today': 'link:/opt/harness/today',
    '@local/mine': 'link:/data/plugins/active/mine/x',
    '@example/other': '1.0.0',
  };
  assert.deepEqual(migrationPlan({ dependencies, bundles: ['@local/today', '@local/studio'], targets }), [
    { name: '@local/steel-browser', target: targets['@local/steel-browser'].target, version: '1.2.0', at: -1 },
    { name: '@local/studio', target: targets['@local/studio'].target, version: '2.0.0', at: 1 },
  ]);
  // Already installed from the index (as dsh wrote it, or as pnpm rewrites a GitHub source): nothing to do.
  assert.deepEqual(migrationPlan({ dependencies: { '@local/studio': targets['@local/studio'].target, '@local/steel-browser': `github:o/plugins#${COMMIT}&path:/plugins/steel/steel-browser` }, targets }), []);
});

function fakeDsh(p, { fail = new Set() } = {}) {
  const calls = [];
  const run = async ({ args }) => {
    calls.push(args);
    const pkg = p.pkg();
    if (args[0] === 'remove') {
      delete pkg.dependencies[args[1]];
      pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== args[1]);
      writeFileSync(join(p.profile, 'package.json'), JSON.stringify(pkg));
      return { ok: true, output: '' };
    }
    const name = Object.entries(indexTargets([INDEX])).find(([, v]) => v.target === args[1])?.[0];
    if (fail.has(name)) return { ok: false, output: 'ERR_PNPM_FETCH_404 could not reach the repository' };
    pkg.dependencies[name] = args[1].replace(/^git\+https:\/\/github\.com\/(.*)\.git#/, 'github:$1#');
    pkg.dsh.profile.bundles.push(name);
    writeFileSync(join(p.profile, 'package.json'), JSON.stringify(pkg));
    mkdirSync(join(p.profile, 'node_modules', name), { recursive: true });
    writeFileSync(join(p.profile, 'node_modules', name, 'package.json'), JSON.stringify({ name }));
    return { ok: true, output: '' };
  };
  return { run, calls };
}

test('setupProfile turns Discover on and replaces the old catalog\'s bundles once, keeping their place and state', async (t) => {
  const source = mkdtempSync(join(tmpdir(), 'vertex-source-'));
  t.after(() => rmSync(source, { recursive: true, force: true }));
  writeFileSync(join(source, 'roadmap-bundles.json'), '[]');
  const catalog = join(source, 'catalog');
  mkdirSync(join(catalog, 'active/steel/steel-browser'), { recursive: true });
  writeFileSync(join(catalog, 'active/steel/steel-browser/package.json'), JSON.stringify({ name: '@local/steel-browser' }));
  const p = profileWith(t, { dependencies: { '@local/steel-browser': `link:${catalog}/active/steel/steel-browser`, '@local/studio': '2.0.0' }, dsh: { profile: { bundles: ['@local/studio', '@local/other'] } } }, '');
  mkdirSync(join(p.profile, 'node_modules/@local'), { recursive: true });
  symlinkSync(join(catalog, 'active/steel/steel-browser'), join(p.profile, 'node_modules/@local/steel-browser'));
  mkdirSync(join(p.profile, 'node_modules/@local/studio'));
  writeFileSync(join(p.profile, 'node_modules/@local/studio/package.json'), JSON.stringify({ name: '@local/studio', version: '2.0.0' }));
  const env = { VERTEX_PLUGIN_INDEXES: GIT_INDEX, VERTEX_PLUGINS_DATA_DIR: catalog };
  const dsh = fakeDsh(p);
  const out = await setupProfile(p.profile, source, join(source, 'none'), { env, run: dsh.run, read: async () => INDEX, yaml: YAML });
  assert.deepEqual(out.migration.done.map((s) => s.name), ['@local/steel-browser', '@local/studio']);
  const pkg = p.pkg();
  assert.equal(pkg.dependencies['@local/steel-browser'], `github:o/plugins#${COMMIT}&path:/plugins/steel/steel-browser`);
  // Studio was on and first; Steel was off and stays off. Discover is added after them.
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/studio', '@local/other', MARKET_BUNDLE]);
  assert.deepEqual(p.patch(), [{ id: 'plugin-market', config: { indexes: [GIT_INDEX] } }]);
  const record = JSON.parse(readFileSync(join(p.profile, NATIVE_RECORD), 'utf8'));
  assert.equal(record.version, 2); assert.equal(record.market, true); assert.match(record.migrated, /^\d{4}-/);
  assert.ok(!existsSync(join(p.profile, '.vertex-migrating')));
  // Once: the next start runs no dsh command.
  dsh.calls.length = 0;
  const again = await setupProfile(p.profile, source, join(source, 'none'), { env, run: dsh.run, read: async () => { throw new Error('not read'); }, yaml: YAML });
  assert.equal(again.migration.skipped, 'done');
  assert.deepEqual(dsh.calls, []);
});

test('a bundle that cannot be installed from its index keeps the old copy, and the next start tries again', async (t) => {
  const source = mkdtempSync(join(tmpdir(), 'vertex-source-'));
  t.after(() => rmSync(source, { recursive: true, force: true }));
  writeFileSync(join(source, 'roadmap-bundles.json'), '[]');
  const p = profileWith(t, { dependencies: { '@local/studio': '2.0.0' }, dsh: { profile: { bundles: ['@local/studio'] } } }, '');
  mkdirSync(join(p.profile, 'node_modules/@local/studio'), { recursive: true });
  writeFileSync(join(p.profile, 'node_modules/@local/studio/package.json'), JSON.stringify({ name: '@local/studio', version: '2.0.0' }));
  const env = { VERTEX_PLUGIN_INDEXES: GIT_INDEX };
  const lines = [];
  const out = await setupProfile(p.profile, source, join(source, 'none'), { env, run: fakeDsh(p, { fail: new Set(['@local/studio']) }).run, read: async () => INDEX, yaml: YAML, log: (l) => lines.push(l) });
  assert.equal(out.migration.failed[0].name, '@local/studio');
  assert.match(lines.join('\n'), /keeps the old catalog's copy until the next start: ERR_PNPM_FETCH_404/);
  // As it was: the dependency, its place, and its folder (Discover's bundle comes on top).
  const pkg = p.pkg();
  assert.equal(pkg.dependencies['@local/studio'], '2.0.0');
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/studio', MARKET_BUNDLE]);
  assert.ok(lstatSync(join(p.profile, 'node_modules/@local/studio')).isDirectory());
  assert.equal(JSON.parse(readFileSync(join(p.profile, NATIVE_RECORD), 'utf8')).migrated, null);
  // No index answers: nothing is touched, and it is not marked done either.
  const down = await setupProfile(p.profile, source, join(source, 'none'), { env, run: async () => { throw new Error('no dsh'); }, read: async () => { throw new Error('offline'); }, yaml: YAML });
  assert.equal(down.migration.skipped, 'no index answered');
  assert.equal(JSON.parse(readFileSync(join(p.profile, NATIVE_RECORD), 'utf8')).migrated, null);
  // The index answers again: it is replaced.
  const ok = await setupProfile(p.profile, source, join(source, 'none'), { env, run: fakeDsh(p).run, read: async () => INDEX, yaml: YAML });
  assert.deepEqual(ok.migration.done.map((s) => s.name), ['@local/studio']);
});
