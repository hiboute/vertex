// The native plugins of one profile (install-roadmap.mjs): what a start decides (nativePlan, a pure
// function) and what it then does with a dsh that is played here (setupProfile). The real dsh and
// pnpm are in tests/native-defaults.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NATIVE_RECORD, nativePlan, readNativeRecord, setupProfile } from './install-roadmap.mjs';

const none = { installed: {}, removed: {} };
const lab = { name: '@local/lab-panel', version: '1.2.0', plugin: 'lab' };

test('a default the profile lacks is installed, and one it holds at the active version is left alone', () => {
  const fresh = nativePlan({ dependencies: {}, wanted: [lab], record: none });
  assert.deepEqual(fresh.actions, [{ do: 'install', name: '@local/lab-panel', version: '1.2.0' }]);
  assert.deepEqual(fresh.record, { installed: { '@local/lab-panel': { plugin: 'lab', version: '1.2.0' } }, removed: {} });
  const held = nativePlan({ dependencies: { '@local/lab-panel': '1.2.0' }, held: { '@local/lab-panel': '1.2.0' }, wanted: [lab], record: fresh.record });
  assert.deepEqual(held.actions, []);
  assert.deepEqual(held.kept, [{ name: '@local/lab-panel', why: 'current' }]);
  assert.deepEqual(held.record, fresh.record);
});

test('a link is migrated, whatever the record says', () => {
  const plan = nativePlan({ dependencies: { '@local/lab-panel': 'link:/data/plugins/active/lab/panel' }, wanted: [lab], record: { installed: {}, removed: { '@local/lab-panel': { plugin: 'lab' } } } });
  assert.deepEqual(plan.actions, [{ do: 'migrate', name: '@local/lab-panel', version: '1.2.0' }]);
  assert.deepEqual(plan.record.removed, {});
});

test('another version than the active one is updated, older or newer, and a copy that cannot be read is installed again', () => {
  for (const from of ['1.1.0', '2.0.0', null]) {
    const plan = nativePlan({ dependencies: { '@local/lab-panel': '^1.1.0' }, held: { '@local/lab-panel': from }, wanted: [lab], record: none });
    assert.deepEqual(plan.actions, [{ do: 'update', name: '@local/lab-panel', version: '1.2.0', from }]);
    assert.equal(plan.record.installed['@local/lab-panel'].version, '1.2.0');
  }
});

test('a default the person uninstalled is not installed again, until they install it themselves or the plugin leaves the native set', () => {
  const installed = { installed: { '@local/lab-panel': { plugin: 'lab', version: '1.2.0' } }, removed: {} };
  // It was installed at the last start and is no longer a dependency: the person removed it.
  const gone = nativePlan({ dependencies: {}, wanted: [lab], record: installed });
  assert.deepEqual(gone.actions, []);
  assert.deepEqual(gone.kept, [{ name: '@local/lab-panel', why: 'removed' }]);
  assert.deepEqual(gone.record, { installed: {}, removed: { '@local/lab-panel': { plugin: 'lab' } } });
  // And at every start after that, also when a newer version is active.
  const later = nativePlan({ dependencies: {}, wanted: [{ ...lab, version: '1.3.0' }], record: gone.record });
  assert.deepEqual(later.actions, []);
  assert.deepEqual(later.record, gone.record);
  // They install it again from the Discover tab: it is theirs again, kept at the active version.
  const back = nativePlan({ dependencies: { '@local/lab-panel': '^1.2.0' }, held: { '@local/lab-panel': '1.2.0' }, wanted: [lab], record: gone.record });
  assert.deepEqual(back.actions, []);
  assert.deepEqual(back.record, installed);
  // The plugin is linked again, then native again: the choice was about the plugin as it was offered then.
  const linked = nativePlan({ dependencies: {}, wanted: [], linkable: ['@local/lab-panel'], record: gone.record });
  assert.deepEqual(linked.record, none);
  assert.deepEqual(nativePlan({ dependencies: {}, wanted: [lab], record: linked.record }).actions.map((a) => a.do), ['install']);
});

test('a bundle the person only disabled is still a dependency: it is neither installed again nor taken for removed', () => {
  // dsh keeps a disabled bundle in the dependencies and takes it out of dsh.profile.bundles: the plan reads the dependencies.
  const plan = nativePlan({ dependencies: { '@local/lab-panel': '1.2.0' }, held: { '@local/lab-panel': '1.2.0' }, wanted: [lab], record: none });
  assert.deepEqual(plan.actions, []);
  assert.deepEqual(plan.record.removed, {});
});

test('an installed copy of a plugin that is linked again is relinked, one of a plugin that is gone is removed, and a package of the person stays', () => {
  const dependencies = { '@local/lab-panel': '1.2.0', '@local/gone-b': '0.1.0', '@local/theirs': '3.0.0', '@local/feature': 'link:/opt/harness/feature', '@example/x': '1.0.0' };
  const record = { installed: { '@local/lab-panel': { plugin: 'lab', version: '1.2.0' }, '@local/gone-b': { plugin: 'gone', version: '0.1.0' } }, removed: { '@local/old': { plugin: 'gone' } } };
  const plan = nativePlan({ dependencies, held: {}, wanted: [], linkable: ['@local/feature', '@local/lab-panel'], record });
  assert.deepEqual(plan.actions, [{ do: 'relink', name: '@local/lab-panel' }, { do: 'remove', name: '@local/gone-b' }]);
  assert.deepEqual(plan.record, none);
  // An installed copy the harness links, though no record names it (installed from the Discover tab), is relinked too.
  assert.deepEqual(nativePlan({ dependencies: { '@local/lab-panel': '1.2.0' }, wanted: [], linkable: ['@local/lab-panel'], record: none }).actions, [{ do: 'relink', name: '@local/lab-panel' }]);
});

test('removals come before installs, and each bundle of a plugin is decided on its own', () => {
  const wanted = [lab, { name: '@local/lab-notes', version: '0.3.0', plugin: 'lab' }, { name: '@local/kept', version: '1.0.0', plugin: 'lab' }];
  const plan = nativePlan({
    dependencies: { '@local/lab-panel': 'link:/x', '@local/kept': '1.0.0', '@local/off': '1.0.0' }, held: { '@local/kept': '1.0.0', '@local/off': '1.0.0' },
    wanted, linkable: [], record: { installed: { '@local/off': { plugin: 'off', version: '1.0.0' } }, removed: {} },
  });
  assert.deepEqual(plan.actions.map((a) => `${a.do} ${a.name}`), ['remove @local/off', 'migrate @local/lab-panel', 'install @local/lab-notes']);
  assert.deepEqual(Object.keys(plan.record.installed).sort(), ['@local/kept', '@local/lab-notes', '@local/lab-panel']);
});

test('a record that cannot be read is an empty one', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-native-record-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(readNativeRecord(dir), none);
  writeFileSync(join(dir, NATIVE_RECORD), '{');
  assert.deepEqual(readNativeRecord(dir), none);
  writeFileSync(join(dir, NATIVE_RECORD), JSON.stringify({ installed: { '@local/a': { plugin: 'p', version: '1.0.0' }, 'evil': { plugin: 'p' }, '@local/b': 'x' }, removed: { '@local/c': { plugin: 'q', version: 'ignored' } } }));
  assert.deepEqual(readNativeRecord(dir), { installed: { '@local/a': { plugin: 'p', version: '1.0.0' } }, removed: { '@local/c': { plugin: 'q' } } });
});

// ---------------------------------------------------------------- setupProfile, with a played dsh

/** A dsh home with a web profile, a core with one bundle, and the plugin `lab` with its bundle at `version`. */
function scratch(t, version = '1.0.0') {
  const root = mkdtempSync(join(tmpdir(), 'vertex-native-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'dsh/profiles/web'), core = join(root, 'core'), plugins = join(root, 'plugins');
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(core, 'feature'), { recursive: true });
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ private: true, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }));
  writeFileSync(join(core, 'roadmap-bundles.json'), JSON.stringify([{ name: '@local/feature', directory: 'feature' }]));
  writeFileSync(join(core, 'feature/package.json'), JSON.stringify({ name: '@local/feature' }));
  mkdirSync(join(plugins, 'lab/panel'), { recursive: true });
  writeFileSync(join(plugins, 'lab/plugin.json'), JSON.stringify({ id: 'lab', bundles: ['panel'] }));
  const setVersion = (v) => writeFileSync(join(plugins, 'lab/panel/package.json'), JSON.stringify({ name: '@local/lab-panel', version: v }));
  setVersion(version);
  const read = () => JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  // What `dsh plugin add|remove` does to a profile, as pnpm's hoisted layout leaves it: a real folder.
  const calls = [];
  const state = { fail: null, served: version };
  const run = async ({ name, args }) => {
    calls.push(args.join(' '));
    assert.equal(name, 'web');
    const pkg = read();
    const [command, spec] = args;
    const bundle = spec.replace(/@[^@/]+$/, ''), wantedVersion = spec.slice(bundle.length + 1);
    if (state.fail === 'before') return { ok: false, output: 'ERR_PNPM_FETCH_404\nexit 1' };
    const dest = join(profile, 'node_modules', bundle);
    if (command === 'remove') {
      delete pkg.dependencies[bundle];
      pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== bundle);
      rmSync(dest, { recursive: true, force: true });
    } else {
      assert.ok(!String(pkg.dependencies?.[bundle] ?? '').startsWith('link:'), 'add over a link does nothing: the link is taken out first');
      pkg.dependencies = { ...pkg.dependencies, [bundle]: wantedVersion };
      if (!pkg.dsh.profile.bundles.includes(bundle)) pkg.dsh.profile.bundles.push(bundle);
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      // A command that dies half way: the profile names the package, its folder holds nothing usable.
      if (state.fail !== 'half') writeFileSync(join(dest, 'package.json'), JSON.stringify({ name: bundle, version: wantedVersion }));
    }
    writeFileSync(join(profile, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
    return state.fail === 'half' ? { ok: false, output: 'stopped after 60 s' } : { ok: true, output: '' };
  };
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    if (state.served === null) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    return Response.json({ versions: { [state.served]: {} } });
  };
  const logs = [];
  const setup = (native = ['lab']) => setupProfile(profile, core, plugins, new Set(native), { port: 4873, run, fetchImpl, log: (l) => logs.push(l) });
  return { root, profile, core, plugins, read, calls, asked, logs, state, run, setup, setVersion, record: () => readNativeRecord(profile) };
}
const isLink = (file) => { try { return lstatSync(file).isSymbolicLink(); } catch { return false; } };

test('a linked bundle of a plugin made native is installed in its place, where it was among the bundles, and the next start does nothing', async (t) => {
  const f = scratch(t);
  // Linked, as every start left it so far, with another bundle after it.
  await f.setup([]);
  const linked = f.read();
  assert.equal(linked.dependencies['@local/lab-panel'], `link:${join(f.plugins, 'lab/panel')}`);
  linked.dsh.profile.bundles.push('@example/after');
  writeFileSync(join(f.profile, 'package.json'), JSON.stringify(linked, null, 2) + '\n');
  assert.deepEqual(f.calls, []);
  assert.equal(existsSync(join(f.profile, NATIVE_RECORD)), false);

  const out = await f.setup();
  assert.deepEqual(f.calls, ['add @local/lab-panel@1.0.0']);
  assert.deepEqual(out.native.done, [{ do: 'migrate', name: '@local/lab-panel', version: '1.0.0' }]);
  assert.deepEqual(out.linked, ['@local/feature']);
  const pkg = f.read();
  assert.equal(pkg.dependencies['@local/lab-panel'], '1.0.0');
  assert.deepEqual(pkg.dsh.profile.bundles, ['@deepseek-ai/dsh-base', '@local/feature', '@local/lab-panel', '@example/after']);
  assert.equal(isLink(join(f.profile, 'node_modules/@local/lab-panel')), false);
  assert.match(readFileSync(join(f.profile, '.npmrc'), 'utf8'), /@local:registry=http:\/\/127\.0\.0\.1:4873\//);
  assert.deepEqual(f.record(), { installed: { '@local/lab-panel': { plugin: 'lab', version: '1.0.0' } }, removed: {} });

  // Nothing changed: no dsh, no pnpm, no request, no file written.
  const before = readFileSync(join(f.profile, 'package.json'), 'utf8');
  f.asked.length = 0;
  const again = await f.setup();
  assert.deepEqual(f.calls, ['add @local/lab-panel@1.0.0']);
  assert.deepEqual(f.asked, []);
  assert.deepEqual(again.native, { done: [], failed: [], kept: [{ name: '@local/lab-panel', why: 'current' }] });
  assert.equal(readFileSync(join(f.profile, 'package.json'), 'utf8'), before);
});

test('a new active version is installed at the next start, and a bundle the person disabled stays disabled', async (t) => {
  const f = scratch(t);
  await f.setup();
  // The person disables it in dsh's Plugins page: still a dependency, no longer a bundle.
  const pkg = f.read();
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== '@local/lab-panel');
  writeFileSync(join(f.profile, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  f.setVersion('1.1.0'); f.state.served = '1.1.0';
  const out = await f.setup();
  assert.deepEqual(out.native.done, [{ do: 'update', name: '@local/lab-panel', version: '1.1.0', from: '1.0.0' }]);
  assert.equal(f.read().dependencies['@local/lab-panel'], '1.1.0');
  assert.equal(f.read().dsh.profile.bundles.includes('@local/lab-panel'), false);
  assert.equal(f.record().installed['@local/lab-panel'].version, '1.1.0');
});

test('an update dsh refuses leaves the copy the profile had, says so, and is tried again at the next start', async (t) => {
  const f = scratch(t);
  await f.setup();
  const before = readFileSync(join(f.profile, 'package.json'), 'utf8');
  f.setVersion('2.0.0'); f.state.served = '2.0.0'; f.state.fail = 'before';
  const out = await f.setup();
  assert.equal(out.native.failed.length, 1);
  assert.equal(readFileSync(join(f.profile, 'package.json'), 'utf8'), before);
  assert.equal(JSON.parse(readFileSync(join(f.profile, 'node_modules/@local/lab-panel/package.json'), 'utf8')).version, '1.0.0');
  assert.equal(f.record().installed['@local/lab-panel'].version, '1.0.0');
  assert.equal(f.logs.filter((l) => /stays at 1\.0\.0, not 2\.0\.0/.test(l)).length, 1);
  f.state.fail = null;
  assert.deepEqual((await f.setup()).native.done.map((a) => a.do), ['update']);
});

test('a default the person removed in dsh is not installed again at the next starts', async (t) => {
  const f = scratch(t);
  await f.setup();
  // What dsh's Plugins page does on Remove.
  const pkg = f.read();
  delete pkg.dependencies['@local/lab-panel'];
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== '@local/lab-panel');
  writeFileSync(join(f.profile, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  rmSync(join(f.profile, 'node_modules/@local/lab-panel'), { recursive: true });
  f.calls.length = 0;
  for (let i = 0; i < 2; i++) {
    const out = await f.setup();
    assert.deepEqual(out.native.kept, [{ name: '@local/lab-panel', why: 'removed' }]);
  }
  assert.deepEqual(f.calls, []);
  assert.equal(f.read().dependencies['@local/lab-panel'], undefined);
  assert.deepEqual(f.record(), { installed: {}, removed: { '@local/lab-panel': { plugin: 'lab' } } });
});

test('the registry does not answer: one line, the link stays or is made, and the profile is as a linked one', async (t) => {
  const f = scratch(t);
  f.state.served = null;
  // A profile that never had it: linked from the plugin's folder.
  let out = await f.setup();
  assert.deepEqual(f.calls, []);
  assert.equal(out.native.failed.length, 1);
  assert.deepEqual(out.linked, ['@local/feature', '@local/lab-panel']);
  assert.equal(f.read().dependencies['@local/lab-panel'], `link:${join(f.plugins, 'lab/panel')}`);
  assert.equal(readlinkSync(join(f.profile, 'node_modules/@local/lab-panel')), join(f.plugins, 'lab/panel'));
  assert.equal(f.logs.filter((l) => /lab-panel/.test(l)).length, 1);
  assert.match(f.logs.find((l) => /lab-panel/.test(l)), /is linked, not installed from the plugin registry: the plugin registry at http:\/\/127\.0\.0\.1:4873\/ does not answer \(ECONNREFUSED\)/);
  assert.deepEqual(f.record(), { installed: {}, removed: {} });
  // The next start, still without it: the link is left exactly as it is.
  const before = readFileSync(join(f.profile, 'package.json'), 'utf8');
  out = await f.setup();
  assert.equal(readFileSync(join(f.profile, 'package.json'), 'utf8'), before);
  // And with it back, the link is migrated.
  f.state.served = '1.0.0';
  out = await f.setup();
  assert.deepEqual(out.native.done.map((a) => a.do), ['migrate']);
});

test('an install that stops half way leaves no half state: the profile is put back and the bundle is linked', async (t) => {
  const f = scratch(t);
  await f.setup([]);
  const linked = readFileSync(join(f.profile, 'package.json'), 'utf8');
  f.state.fail = 'half';
  const out = await f.setup();
  assert.deepEqual(f.calls, ['add @local/lab-panel@1.0.0']);
  assert.equal(out.native.failed[0].do, 'migrate');
  assert.equal(readFileSync(join(f.profile, 'package.json'), 'utf8'), linked);
  assert.equal(readlinkSync(join(f.profile, 'node_modules/@local/lab-panel')), join(f.plugins, 'lab/panel'));
  assert.equal(existsSync(join(f.profile, NATIVE_RECORD)), false);
});

test('a plugin linked again, or deactivated, leaves no installed copy behind, also when dsh cannot remove it', async (t) => {
  const f = scratch(t);
  await f.setup();
  const at = f.read().dsh.profile.bundles.indexOf('@local/lab-panel');
  // Linked again: the installed copy goes, the link takes its place among the bundles.
  let out = await f.setup([]);
  assert.deepEqual(out.native.done, [{ do: 'relink', name: '@local/lab-panel' }]);
  assert.equal(f.read().dependencies['@local/lab-panel'], `link:${join(f.plugins, 'lab/panel')}`);
  assert.equal(readlinkSync(join(f.profile, 'node_modules/@local/lab-panel')), join(f.plugins, 'lab/panel'));
  assert.equal(f.read().dsh.profile.bundles.indexOf('@local/lab-panel'), at);
  assert.equal(existsSync(join(f.profile, NATIVE_RECORD)) && Object.keys(f.record().installed).length > 0, false);
  // Native again, then deactivated while dsh's own remove fails: taken out by hand all the same.
  await f.setup();
  assert.equal(f.read().dependencies['@local/lab-panel'], '1.0.0');
  rmSync(join(f.plugins, 'lab'), { recursive: true });
  f.state.fail = 'before';
  out = await f.setup();
  assert.deepEqual(out.native.done, [{ do: 'remove', name: '@local/lab-panel' }]);
  assert.equal(f.read().dependencies['@local/lab-panel'], undefined);
  assert.equal(f.read().dsh.profile.bundles.includes('@local/lab-panel'), false);
  assert.equal(existsSync(join(f.profile, 'node_modules/@local/lab-panel')), false);
  assert.deepEqual(f.record(), { installed: {}, removed: {} });
  assert.deepEqual((await f.setup()).native, { done: [], failed: [], kept: [] });
});

test('an update that stops halfway links the bundle for that start, and one the person had disabled stays disabled', async (t) => {
  const f = scratch(t);
  await f.setup();
  const pkg = f.read();
  pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== '@local/lab-panel');
  writeFileSync(join(f.profile, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  f.setVersion('1.1.0'); f.state.served = '1.1.0'; f.state.fail = 'half';
  const out = await f.setup();
  assert.equal(out.native.failed.length, 1);
  assert.match(f.read().dependencies['@local/lab-panel'], /^link:/);
  assert.equal(f.read().dsh.profile.bundles.includes('@local/lab-panel'), false);
});

test('a start cut while it takes an installed copy out (the harness stopping) is not read as the person uninstalling it: the next start installs it again', async (t) => {
  const f = scratch(t);
  await f.setup([]);
  await f.setup(['lab']);
  assert.equal(f.read().dependencies['@local/lab-panel'], '1.0.0');
  assert.deepEqual(f.record().installed, { '@local/lab-panel': { plugin: 'lab', version: '1.0.0' } });
  // A setup that sees no native plugin (the registry already stopped) and ends right after the copy is gone,
  // before the link is made and before the record of that start is written.
  const cut = new Error('cut here');
  await assert.rejects(setupProfile(f.profile, f.core, f.plugins, new Set(), { port: 4873, run: async (o) => f.run(o), fetchImpl: async () => Response.json({}), log: (l) => { if (/no longer installed/.test(l)) throw cut; } }), cut);
  assert.equal(f.read().dependencies['@local/lab-panel'], undefined);
  assert.equal(existsSync(join(f.profile, 'node_modules/@local/lab-panel')), false);
  assert.deepEqual(f.record(), { installed: {}, removed: {}, going: { '@local/lab-panel': { plugin: 'lab' } } });
  // The plugin is native as before: the bundle comes back, installed.
  f.logs.length = 0;
  const out = await f.setup(['lab']);
  assert.deepEqual(out.native.kept, []);
  assert.equal(f.read().dependencies['@local/lab-panel'], '1.0.0');
  assert.ok(f.read().dsh.profile.bundles.includes('@local/lab-panel'));
  assert.deepEqual(f.record(), { installed: { '@local/lab-panel': { plugin: 'lab', version: '1.0.0' } }, removed: {} });
  assert.match(f.logs.join('\n'), /@local\/lab-panel 1\.0\.0 is installed from the plugin registry/);
});

test('a start cut while it takes out the copies of a deactivated plugin leaves none behind: the next start takes out the ones it did not reach', async (t) => {
  const f = scratch(t);
  // A second bundle of the same plugin, both installed.
  mkdirSync(join(f.plugins, 'lab/extra'), { recursive: true });
  writeFileSync(join(f.plugins, 'lab/extra/package.json'), JSON.stringify({ name: '@local/lab-extra', version: '1.0.0' }));
  writeFileSync(join(f.plugins, 'lab/plugin.json'), JSON.stringify({ id: 'lab', bundles: ['panel', 'extra'] }));
  await f.setup(['lab']);
  assert.deepEqual(Object.keys(f.record().installed).sort(), ['@local/lab-extra', '@local/lab-panel']);
  // The plugin is deactivated: its folder is gone, so nothing links its bundles. The start is cut after the first copy.
  rmSync(join(f.plugins, 'lab'), { recursive: true });
  const cut = new Error('cut here');
  await assert.rejects(setupProfile(f.profile, f.core, f.plugins, new Set(), { port: 4873, run: async (o) => f.run(o), fetchImpl: async () => Response.json({}), log: (l) => { if (/no longer installed/.test(l)) throw cut; } }), cut);
  const left = ['@local/lab-panel', '@local/lab-extra'].filter((n) => f.read().dependencies[n]);
  assert.equal(left.length, 1);
  // The next start finishes it, and the record is clean again.
  await f.setup([]);
  for (const n of ['@local/lab-panel', '@local/lab-extra']) {
    assert.equal(f.read().dependencies[n], undefined, n);
    assert.equal(existsSync(join(f.profile, 'node_modules', n)), false, n);
    assert.equal(f.read().dsh.profile.bundles.includes(n), false, n);
  }
  assert.deepEqual(f.record(), { installed: {}, removed: {} });
});
