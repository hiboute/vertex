/**
 * The harness defaults installed natively, against the real dsh and pnpm (skipped where one is
 * missing): the setup path of a profile (install-roadmap.mjs, as profile-setup.sh runs it before
 * each dsh start) turns a linked bundle into one installed from the gate's registry, does nothing
 * at the next start, follows a new version, and links it again when the plugin is linked again.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createPluginRegistry } from '../gate/plugin-registry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.VERTEX_TEST_ROOT ?? join(HERE, '..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const DSH = join(MODULES, '@deepseek-ai/dsh/lib/bin.js');
const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8' });
const missing = !existsSync(DSH) ? 'dsh is not installed' : pnpm.status !== 0 ? 'pnpm is not on PATH' : false;
const NAME = '@local/native-defaults-fixture';

/** One active plugin (lab, one bundle), a registry that follows `native`, a scratch dsh home, and the setup path of one start. */
async function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'vertex-native-defaults-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // One active plugin with one bundle that depends on the kit, as the bundles of vertex-plugins do.
  const active = join(root, 'data/active'), bundle = join(active, 'lab/panel');
  mkdirSync(bundle, { recursive: true });
  writeFileSync(join(active, 'lab/plugin.json'), JSON.stringify({ id: 'lab', name: 'Lab', description: 'A fixture.', bundles: ['panel'] }));
  const manifest = (version, more = {}) => writeFileSync(join(bundle, 'package.json'), JSON.stringify({
    name: NAME, version, private: true, type: 'module',
    exports: { '.': './index.js', './package.json': './package.json' },
    files: ['index.js', 'cordis.patch.yml'],
    dependencies: { '@local/vertex-kit': '^1.0.0' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    ...more,
  }, null, 2));
  manifest('1.0.0');
  writeFileSync(join(bundle, 'index.js'), "export const name = 'native-defaults-fixture'\nexport function apply() {}\n");
  writeFileSync(join(bundle, 'cordis.patch.yml'), '[]\n');
  // A core that ships no bundle of its own, and the kit where install-roadmap.mjs looks for it.
  const core = join(root, 'core');
  mkdirSync(core);
  writeFileSync(join(core, 'roadmap-bundles.json'), '[]');
  symlinkSync(join(ROOT, 'kit'), join(core, 'kit'));

  // The admins' choice, as the gate hands it to the registry and to each start.
  const native = new Set();
  const registry = createPluginRegistry({ env: {}, native: () => native, dataDir: join(root, 'data'), pluginsDir: [active], kitDir: join(ROOT, 'kit'), port: 0 });
  t.after(() => registry.stop());

  // `dsh` on PATH, as in the image, and a line for each time it is run.
  const home = join(root, 'home'), dshHome = join(home, 'dsh'), profile = join(dshHome, 'profiles/web'), bin = join(root, 'bin'), ran = join(root, 'dsh-ran');
  mkdirSync(join(home, 'work'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(ran, '');
  writeFileSync(join(bin, 'dsh'), `#!/bin/sh\necho "$*" >> "${ran}"\nexec "${process.execPath}" "${DSH}" "$@"\n`, { mode: 0o755 });
  const childEnv = { PATH: `${bin}:${process.env.PATH}`, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: home, DSH_HOME: dshHome, NO_COLOR: '1', CI: '1' };
  // Not spawnSync: the registry answers from this process while the setup runs.
  const run = (command, args, env = {}) => new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: join(home, 'work'), env: { ...childEnv, ...env }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 200_000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.once('error', fail);
    child.once('exit', (status, signal) => done({ status: status ?? signal, stdout, stderr }));
  });
  /** The setup path of one dsh start, with the native list and the registry's port as the gate hands them. */
  const setup = async () => {
    const out = await run(process.execPath, [join(ROOT, 'install-roadmap.mjs'), profile, core, active], { VERTEX_NATIVE_PLUGINS: [...native].join(','), VERTEX_PLUGIN_REGISTRY_PORT: String(registry.port()) });
    assert.equal(out.status, 0, `${out.stdout}\n${out.stderr}`);
    return out.stdout;
  };
  const pkg = () => JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  const installed = join(profile, 'node_modules', NAME);
  const dshRuns = () => readFileSync(ran, 'utf8').split('\n').filter((l) => l.startsWith('plugin ')).length;

  // A scratch profile, laid out by dsh itself as profile-setup.sh does, then the bundle LINKED as every start made it so far.
  const dumped = await run('dsh', ['--profile', 'web', '--dump-config']);
  assert.equal(dumped.status, 0, dumped.stderr);
  await setup();
  return { bundle, manifest, native, registry, profile, run, setup, pkg, installed, dshRuns };
}

test('a linked bundle of a plugin made native is installed from the registry at the next start, then left alone, updated, and linked again', { skip: missing, timeout: 300_000 }, async (t) => {
  const { bundle, manifest, native, registry, profile, run, setup, pkg, installed, dshRuns } = await world(t);
  assert.equal(pkg().dependencies[NAME], `link:${bundle}`);
  assert.equal(readlinkSync(installed), bundle);
  assert.equal(dshRuns(), 0);
  const at = pkg().dsh.profile.bundles.indexOf(NAME);
  assert.ok(at >= 0);
  // Something after it in the list, to see its place kept.
  const withAfter = pkg();
  withAfter.dsh.profile.bundles.push(withAfter.dsh.profile.bundles.splice(0, 1)[0]);
  writeFileSync(join(profile, 'package.json'), JSON.stringify(withAfter, null, 2) + '\n');
  const place = pkg().dsh.profile.bundles.indexOf(NAME);
  assert.ok(place < pkg().dsh.profile.bundles.length - 1);

  // An admin makes the plugin native: the registry starts, later than the gate did.
  native.add('lab');
  assert.equal(await registry.follow(), true);
  assert.deepEqual(registry.problems(), []);
  const first = await setup();
  assert.match(first, /native-defaults-fixture 1\.0\.0 is installed from the plugin registry in place of its link/);
  const spec = pkg().dependencies[NAME];
  assert.equal(typeof spec, 'string');
  assert.ok(!spec.startsWith('link:'), spec);
  assert.equal(lstatSync(installed).isSymbolicLink() && readlinkSync(installed) === bundle, false, 'the link is gone');
  assert.equal(JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version, '1.0.0');
  assert.ok(existsSync(join(installed, 'index.js')));
  assert.equal(pkg().dsh.profile.bundles.indexOf(NAME), place);
  assert.equal(pkg().dsh.profile.bundles.filter((b) => b === NAME).length, 1);
  assert.match(readFileSync(join(profile, '.npmrc'), 'utf8'), new RegExp(`@local:registry=http://127\\.0\\.0\\.1:${registry.port()}/`));
  assert.equal(dshRuns(), 1);
  // dsh reads the profile it will start with.
  assert.equal((await run('dsh', ['--profile', 'web', '--dump-config'])).status, 0);

  // A second start: nothing to do, and no dsh, no pnpm run for it.
  const before = readFileSync(join(profile, 'package.json'), 'utf8');
  const lock = statSync(join(profile, 'pnpm-lock.yaml')).mtimeMs;
  const second = await setup();
  assert.doesNotMatch(second, /native-defaults-fixture/);
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), before);
  assert.equal(statSync(join(profile, 'pnpm-lock.yaml')).mtimeMs, lock);
  assert.equal(dshRuns(), 1);

  // A newer version becomes the active one: the next start brings the profile to it.
  manifest('1.1.0');
  registry.rebuild();
  const third = await setup();
  assert.match(third, /native-defaults-fixture 1\.1\.0 replaces 1\.0\.0/);
  assert.equal(JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version, '1.1.0');
  assert.equal(pkg().dsh.profile.bundles.indexOf(NAME), place);
  assert.equal(dshRuns(), 2);

  // Linked again: the installed copy leaves the profile and the link is back, where it was.
  native.delete('lab');
  assert.equal(await registry.follow(), false);
  const fourth = await setup();
  assert.match(fourth, /native-defaults-fixture is no longer installed from the plugin registry: it is linked again/);
  assert.equal(pkg().dependencies[NAME], `link:${bundle}`);
  assert.equal(readlinkSync(installed), bundle);
  assert.equal(pkg().dsh.profile.bundles.indexOf(NAME), place);
  assert.equal((await run('dsh', ['--profile', 'web', '--dump-config'])).status, 0);
  // And that start too is followed by one that does nothing.
  const linkedAgain = readFileSync(join(profile, 'package.json'), 'utf8');
  const runs = dshRuns();
  await setup();
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), linkedAgain);
  assert.equal(dshRuns(), runs);
});

test('a version this dsh refuses (engines.dsh), then a registry that does not answer: the bundle stays linked and the start goes on', { skip: missing, timeout: 300_000 }, async (t) => {
  const { bundle, manifest, native, registry, profile, run, setup, pkg, installed } = await world(t);
  const linked = readFileSync(join(profile, 'package.json'), 'utf8');
  // No dsh is version 999: the one here refuses to install the bundle.
  manifest('1.0.0', { engines: { dsh: '>=999.0.0' } });
  native.add('lab');
  assert.equal(await registry.follow(), true);
  const refused = await setup();
  assert.match(refused, /native-defaults-fixture 1\.0\.0 is linked, not installed from the plugin registry: dsh could not install it/);
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), linked);
  assert.equal(readlinkSync(installed), bundle);
  assert.equal(existsSync(join(profile, '.vertex-native.json')), false);
  assert.equal((await run('dsh', ['--profile', 'web', '--dump-config'])).status, 0);

  // The registry is gone (the gate could not bind its port): one line, and the link as it was.
  manifest('1.0.0');
  registry.stop();
  const down = await setup();
  assert.equal(down.split('\n').filter((l) => /native-defaults-fixture .*does not answer/.test(l)).length, 1);
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), linked);
  assert.equal(readlinkSync(installed), bundle);
  assert.equal(pkg().dependencies[NAME], `link:${bundle}`);
});
