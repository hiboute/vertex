// Every bundle installs on its own: no import leaves its folder (verify-self-contained.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleDirs, selfContainedProblems } from './verify-self-contained.mjs';

test('no bundle of this repository reaches outside its folder', () => {
  assert.ok(bundleDirs().length >= 9, 'found the bundles');
  assert.deepEqual(selfContainedProblems(), []);
});

test('the check names each way out of a bundle, and lets the kit and tests be', () => {
  const root = mkdtempSync(join(tmpdir(), 'self-contained-'));
  try {
    const bundle = (dir, manifest, files) => {
      mkdirSync(join(root, dir), { recursive: true });
      writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ name: `@local/${dir.split('/').pop()}`, dsh: {}, ...manifest }));
      for (const [name, text] of Object.entries(files)) { mkdirSync(join(root, dir, name, '..'), { recursive: true }); writeFileSync(join(root, dir, name), text); }
    };
    bundle('good', { dependencies: { '@local/vertex-kit': '^1.0.0' } }, {
      'index.js': "import { redact } from '@local/vertex-kit/redact';\nimport { x } from './lib/x.js';\nimport fs from 'node:fs';\nconst icons = new URL('./brand/', import.meta.url);\n// import '../lib/store.js' in a comment\n",
      'lib/x.js': "export { y } from '../other.js';\n",
      'test.mjs': "import '../tests/fake.mjs';\n",
    });
    bundle('bad', {}, {
      'index.js': [
        "import { createStore } from '../lib/store.js';",
        "const { a } = await import('../other/runner.js');",
        "import { redact } from '@local/vertex-kit/redact';",
        "import { b } from 'vertex-core/gate/push.mjs';",
        "import { c } from '@local/workbench';",
        "const assets = new URL('../brand/', import.meta.url);",
        "const d = require('../kit/json-store.js');",
      ].join('\n'),
    });
    bundle('plugins/p/inner', {}, { 'index.js': "import '../../../lib/search.js';\n" });
    const problems = selfContainedProblems(root);
    assert.equal(problems.filter((p) => p.startsWith('good/')).length, 0, problems.join('\n'));
    const bad = problems.filter((p) => p.startsWith('bad/'));
    for (const line of [1, 2, 3, 4, 5, 6, 7]) assert.ok(bad.some((p) => p.startsWith(`bad/index.js:${line}:`)), `line ${line}: ${bad.join('\n')}`);
    assert.ok(problems.some((p) => p.startsWith('plugins/p/inner/index.js:1:')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
