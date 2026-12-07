/** The gate's plugin registry against the real `dsh plugin add`: skipped where dsh or pnpm is missing. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createPluginRegistry, writeRegistryNpmrc } from '../gate/plugin-registry.mjs';
import { installRoadmap } from '../install-roadmap.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(process.env.VERTEX_TEST_ROOT ?? join(HERE, '..'));
const MODULES = resolve(process.env.VERTEX_TEST_MODULES ?? join(ROOT, 'node_modules'));
const DSH = join(MODULES, '@deepseek-ai/dsh/lib/bin.js');
const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8' });
const missing = !existsSync(DSH) ? 'dsh is not installed' : pnpm.status !== 0 ? 'pnpm is not on PATH' : false;

test('a dsh installs an activated bundle and the kit from the gate registry, and the next start leaves them alone', { skip: missing, timeout: 240_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vertex-registry-native-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // One active plugin with one bundle that depends on the kit, as the bundles of vertex-plugins do.
  const active = join(root, 'data/active'), bundle = join(active, 'lab/panel');
  mkdirSync(bundle, { recursive: true });
  writeFileSync(join(active, 'lab/plugin.json'), JSON.stringify({ id: 'lab', name: 'Lab', description: 'A fixture.', bundles: ['panel'] }));
  writeFileSync(join(bundle, 'package.json'), JSON.stringify({
    name: '@local/registry-native-fixture', version: '1.0.0', private: true, type: 'module',
    exports: { '.': './index.js', './package.json': './package.json' },
    files: ['index.js', 'cordis.patch.yml'],
    dependencies: { '@local/vertex-kit': '^1.0.0' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  }, null, 2));
  writeFileSync(join(bundle, 'index.js'), "export const name = 'registry-native-fixture'\nexport function apply() {}\n");
  writeFileSync(join(bundle, 'cordis.patch.yml'), '[]\n');
  writeFileSync(join(bundle, '.env'), 'NEVER=packed\n');

  const env = { VERTEX_NATIVE_PLUGINS: 'lab' };
  const registry = createPluginRegistry({ env, dataDir: join(root, 'data'), pluginsDir: [active], kitDir: join(ROOT, 'kit'), port: 0 });
  t.after(() => registry.stop());
  assert.equal(await registry.start(), true);
  assert.deepEqual(registry.problems(), []);

  // A scratch profile, laid out by dsh itself as profile-setup.sh does.
  const home = join(root, 'home'), dshHome = join(home, 'dsh'), profile = join(dshHome, 'profiles/web');
  mkdirSync(join(home, 'work'), { recursive: true });
  const childEnv = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', HOME: home, DSH_HOME: dshHome, NO_COLOR: '1', CI: '1' };
  // Not spawnSync: the registry answers from this process while dsh runs.
  const dsh = (...args) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [DSH, ...args], { cwd: join(home, 'work'), env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], timeout: 200_000 });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.once('error', fail);
    child.once('exit', (status, signal) => done({ status: status ?? signal, stdout, stderr }));
  });
  const dumped = await dsh('--profile', 'web', '--dump-config');
  assert.equal(dumped.status, 0, dumped.stderr);
  assert.ok(existsSync(join(profile, 'package.json')));
  writeRegistryNpmrc(profile, registry.port());

  const added = await dsh('plugin', '--profile', 'web', 'add', '@local/registry-native-fixture');
  assert.equal(added.status, 0, `${added.stdout}\n${added.stderr}`);
  const pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'));
  const spec = pkg.dependencies['@local/registry-native-fixture'];
  assert.equal(typeof spec, 'string');
  assert.ok(!spec.startsWith('link:'), spec);
  const installed = join(profile, 'node_modules/@local/registry-native-fixture');
  assert.equal(JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version, '1.0.0');
  assert.ok(existsSync(join(installed, 'index.js')));
  assert.equal(existsSync(join(installed, '.env')), false);
  // The kit came from the same registry, as the bundle's dependency.
  // (pnpm puts a package's dependencies beside its real folder.)
  assert.equal(JSON.parse(readFileSync(join(realpathSync(installed), '../vertex-kit/package.json'), 'utf8')).name, '@local/vertex-kit');
  assert.ok(existsSync(join(realpathSync(installed), '../vertex-kit/index.js')));

  // The next start of that dsh: install-roadmap.mjs neither throws on the installed bundle nor links it.
  const before = readFileSync(join(profile, 'package.json'), 'utf8');
  const core = join(root, 'core');
  mkdirSync(core);
  writeFileSync(join(core, 'roadmap-bundles.json'), '[]');
  for (const native of [new Set(['lab']), new Set()]) {
    assert.deepEqual(installRoadmap(profile, core, [active], native), []);
    assert.equal(JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8')).dependencies['@local/registry-native-fixture'], spec);
  }
  assert.equal(readFileSync(join(profile, 'package.json'), 'utf8'), before);
  assert.ok(existsSync(join(installed, 'index.js')));
  assert.ok(!realpathSync(installed).startsWith(realpathSync(active)));
});
