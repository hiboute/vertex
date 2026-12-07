import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installRoadmap } from '../install-roadmap.mjs';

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

test('the bundles of a native plugin are not linked by installRoadmap itself, which leaves a link made before to setupProfile', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-install-native-list-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'profile'), source = join(root, 'source'), plugins = join(root, 'plugins');
  mkdirSync(profile); mkdirSync(join(source, 'feature'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), '{}');
  writeFileSync(join(source, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }, { name: '@local/moved', directory: 'moved' }]));
  writeFileSync(join(source, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  mkdirSync(join(source, 'moved')); writeFileSync(join(source, 'moved/package.json'), JSON.stringify({ name: '@local/moved' }));
  for (const [id, bundle, name] of [['extra', 'panel', '@local/extra-panel'], ['linked', 'b', '@local/linked-b'], ['mover', 'moved', '@local/moved']]) {
    mkdirSync(join(plugins, id, bundle), { recursive: true });
    writeFileSync(join(plugins, id, 'plugin.json'), JSON.stringify({ id, bundles: [bundle] }));
    writeFileSync(join(plugins, id, bundle, 'package.json'), JSON.stringify({ name }));
  }
  // A fresh profile: the native plugins' bundles are absent (the registry ships them), and the core
  // copy of a bundle a native plugin replaced does not come back in their place.
  assert.deepEqual(installRoadmap(profile, source, plugins, new Set(['extra', 'mover'])), ['@local/feature', '@local/linked-b']);
  let pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies), ['@local/feature', '@local/linked-b']);
  assert.throws(() => readlinkSync(join(profile, 'node_modules/@local/extra-panel')), /ENOENT/);
  // A profile linked before the plugin became native keeps its link (and so its panel) as it is.
  assert.deepEqual(installRoadmap(profile, source, plugins, new Set()), ['@local/feature', '@local/extra-panel', '@local/linked-b', '@local/moved']);
  const linkedBefore = readFileSync(join(profile, 'package.json'), 'utf8');
  assert.deepEqual(installRoadmap(profile, source, plugins, new Set(['extra'])), ['@local/feature', '@local/linked-b', '@local/moved']);
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), linkedBefore);
  assert.equal(readlinkSync(join(profile, 'node_modules/@local/extra-panel')), join(plugins, 'extra/panel'));
});
