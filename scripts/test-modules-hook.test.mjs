import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('./test-modules-hook.mjs', import.meta.url));

test('qualification hook uses the candidate, never the pinned DeepSeek fallback, for ESM and CJS', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-module-hook-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const baseline = join(dir, 'baseline');
  const candidate = join(dir, 'candidate', 'node_modules');
  const pack = (modules, name, value) => {
    const path = join(modules, name, 'index.cjs');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(join(dirname(path), 'package.json'), JSON.stringify({ name, main: 'index.cjs' }));
    writeFileSync(path, `module.exports = ${JSON.stringify(value)};\n`);
  };
  pack(join(baseline, 'node_modules'), '@deepseek-ai/present', 'baseline');
  pack(join(baseline, 'node_modules'), '@deepseek-ai/missing', 'baseline');
  pack(join(baseline, 'node_modules'), 'unrelated', 'fallback');
  pack(candidate, '@deepseek-ai/present', 'candidate');
  // Ancestor copies must also be rejected, even if Node resolves them from
  // the candidate rather than from the original module.
  pack(join(dir, 'node_modules'), '@deepseek-ai/ancestor', 'ancestor');
  const source = `
    import assert from 'node:assert/strict';
    import { createRequire } from 'node:module';
    const require = createRequire(import.meta.url);
    assert.equal((await import('@deepseek-ai/present')).default, 'candidate');
    assert.equal(require('@deepseek-ai/present'), 'candidate');
    for (const name of ['@deepseek-ai/missing', '@deepseek-ai/ancestor']) {
      await assert.rejects(import(name));
      assert.throws(() => require(name));
    }
    assert.equal((await import('unrelated')).default, 'fallback');
    assert.equal(require('unrelated'), 'fallback');
  `;
  const entry = join(baseline, 'test.mjs');
  writeFileSync(entry, source);
  const result = spawnSync(process.execPath, ['--import', hook, entry], {
    env: { ...process.env, NODE_OPTIONS: '', VERTEX_TEST_MODULES: candidate }, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});
