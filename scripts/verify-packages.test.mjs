import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admits, checkAll, checkPackage, packageFolders, references } from './verify-packages.mjs';

test('verify-packages: every relative load of a source file is found', () => {
  const js = [
    "import a from './a.js';",
    "export { b } from \"./sub/b.js\";",
    "import './side.js';",
    "const c = await import('./c.js');",
    "const d = require('../outside.js');",
    "const e = new URL('./e.json', import.meta.url);",
    "const here = dirname(fileURLToPath(import.meta.url));",
    "const f = readFile(join(here, 'worker.py'));",
    "// import x from './commented.js';",
    "import g from 'node:fs'; import h from '@scope/pkg';",
  ].join('\n');
  assert.deepEqual(references('lib/x.js', js).map(([, path]) => path),
    ['lib/a.js', 'lib/sub/b.js', 'lib/side.js', 'lib/c.js', 'outside.js', 'lib/e.json', 'lib/worker.py']);
  assert.deepEqual(references('env.sh', '_t="${BASH_SOURCE[0]%/*}/user-tools.sh"\n. "$(dirname "$0")/lib/x.sh"\n').map(([, path]) => path),
    ['user-tools.sh', 'lib/x.sh']);
});

test('verify-packages: engines.dsh ranges are read with prereleases included', () => {
  const range = '>=0.2.2-rc.5 <0.2.3-beta';
  for (const v of ['0.2.2-rc.5', '0.2.2', '0.2.3-alpha.4', '0.2.3-alpha.12']) assert.ok(admits(range, v), v);
  for (const v of ['0.2.2-rc.4', '0.2.3-beta.1', '0.2.3', '0.3.0']) assert.ok(!admits(range, v), v);
});

test('gate-auth keeps both baselines and admits only the qualified rc.4 outside the old interval', () => {
  const { engines } = JSON.parse(readFileSync(new URL('../gate-auth/package.json', import.meta.url), 'utf8'));
  for (const v of ['0.2.2-rc.5', '0.2.3-alpha.4', '0.3.0-rc.4']) assert.ok(admits(engines.dsh, v), v);
  for (const v of ['0.2.2-rc.4', '0.2.3-beta', '0.2.3', '0.3.0-rc.3', '0.3.0-rc.4.1', '0.3.0-rc.5', '0.3.0']) {
    assert.ok(!admits(engines.dsh, v), v);
  }
});

test('verify-packages rejects open or malformed alternatives even when the first interval matches', () => {
  for (const extra of ['', '*', '>=0.3.0-rc.4', '0.3.x', '0.3.0-rc.04', '0.3.0-rc.4 ||']) {
    assert.throws(() => admits(`>=0.2.2-rc.5 <0.2.3-beta || ${extra}`, '0.2.2-rc.5'), /exact release/);
  }
});

test('verify-packages: a missing file, a stale files entry and a packed test are reported', async () => {
  const base = mkdtempSync(join(tmpdir(), 'verify-packages-'));
  try {
    mkdirSync(join(base, 'demo'));
    writeFileSync(join(base, 'demo', 'package.json'), JSON.stringify({
      name: '@local/demo', version: '1.0.0', type: 'module', description: 'Demo.', license: 'MIT', keywords: ['dsh-plugin'],
      repository: { type: 'git', url: 'git+https://github.com/hiboute/vertex.git', directory: 'demo' },
      engines: { dsh: '>=0.2.2-rc.5' }, exports: { '.': './index.js', './client': './client.js' },
      files: ['index.js', 'gone.js', 'test.mjs', 'cordis.patch.yml'],
      dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web', immediately: true } },
    }));
    writeFileSync(join(base, 'demo', 'index.js'), "import './helper.js';\nimport '../kit/x.js';\n");
    writeFileSync(join(base, 'demo', 'helper.js'), '');
    writeFileSync(join(base, 'demo', 'test.mjs'), '');
    writeFileSync(join(base, 'demo', 'cordis.patch.yml'), '[]\n');
    const { problems } = await checkPackage('demo', base);
    const expect = [/no upper bound/, /immediately/, /files lists gone\.js/, /\.\/client\.js is not packed/, /test\.mjs is a test/, /loads \.\/helper\.js .*add it to files/, /reaches outside the package/];
    for (const pattern of expect) assert.ok(problems.some((p) => pattern.test(p)), `${pattern} in ${problems.join(' | ')}`);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('verify-packages: every local bundle and the kit pack what they load', async () => {
  const folders = packageFolders();
  assert.ok(folders.includes('kit') && folders.length >= 7, 'found the @local packages');
  const failed = (await checkAll(folders)).filter((result) => result.problems.length);
  assert.deepEqual(failed.map((result) => `${result.folder}: ${result.problems.join(' ')}`), []);
});
