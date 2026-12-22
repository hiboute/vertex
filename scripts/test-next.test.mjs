import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheManifest } from './test-next.mjs';

test('test:next: the cache takes the devDependencies, dsh at the next version and absolute file: paths', () => {
  const pkg = { devDependencies: { '@deepseek-ai/dsh': '0.2.2-rc.5', '@local/vertex-kit': 'file:kit', 'vertex-core': 'file:.', abs: 'file:/opt/x', react: '19.3.1' } };
  const out = cacheManifest(pkg, '0.2.3-alpha.4', '/repo');
  assert.deepEqual(out.devDependencies, { '@deepseek-ai/dsh': '0.2.3-alpha.4', '@local/vertex-kit': 'file:/repo/kit', 'vertex-core': 'file:/repo', abs: 'file:/opt/x', react: '19.3.1' });
  assert.equal(out.private, true);
  assert.equal(cacheManifest({}, '1.0.0', '/r').devDependencies['@deepseek-ai/dsh'], '1.0.0');
});

test('test:next: all direct dsh-family pins match the candidate; vendor specs are read independently', () => {
  const pkg = { devDependencies: { '@deepseek-ai/dsh': '0.2.2-rc.5', '@deepseek-ai/dsh-plugin-market-index': '0.2.2-rc.5', '@deepseek-ai/schemastery': '~3.19.0' } };
  const candidate = '0.3.0-rc.4';
  assert.deepEqual(cacheManifest(pkg, candidate, '/repo', { '@deepseek-ai/dsh-llm': candidate, '@deepseek-ai/schemastery': '~3.20.1' }).devDependencies, {
    '@deepseek-ai/dsh': candidate, '@deepseek-ai/dsh-plugin-market-index': candidate, '@deepseek-ai/schemastery': '~3.20.1', '@deepseek-ai/dsh-llm': candidate,
  });
  assert.equal(pkg.devDependencies['@deepseek-ai/dsh'], '0.2.2-rc.5');
});
