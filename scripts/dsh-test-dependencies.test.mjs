import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  alignDshDependencies, assertQualificationDependencies, assertQualificationLock, findDshClientPackages,
  readQualificationDependencies, RUNTIME,
} from './dsh-test-dependencies.mjs';

const version = '0.3.0-rc.4';
const market = '@deepseek-ai/dsh-plugin-market-index';

test('dsh release pins move together, vendor and unrelated dependency specs do not', () => {
  assert.deepEqual(alignDshDependencies({ [RUNTIME]: '0.2.2-rc.5', [market]: '0.2.2-rc.5', '@deepseek-ai/schemastery': '~3.19.0', 'vertex-core': 'file:.' }, version),
    { [RUNTIME]: version, [market]: version, '@deepseek-ai/schemastery': '~3.19.0', 'vertex-core': 'file:.' });
});

test('direct qualification dependencies use the exact candidate and its published vendor requirements', () => {
  const calls = [];
  const dependencies = readQualificationDependencies(version, (name, v) => {
    calls.push([name, v]);
    return name === RUNTIME ? { '@deepseek-ai/cordis': '~4.0.0', '@deepseek-ai/schemastery': '~3.20.1' } : { undici: '8.12.4' };
  });
  assert.deepEqual(calls, [[RUNTIME, version], ['@deepseek-ai/dsh-http-proxy', version]]);
  assert.deepEqual(dependencies, { '@deepseek-ai/dsh-llm': version, '@deepseek-ai/dsh-http-proxy': version, '@deepseek-ai/cordis': '~4.0.0', '@deepseek-ai/schemastery': '~3.20.1', undici: '8.12.4' });
  assert.throws(() => readQualificationDependencies(version, () => ({})), /does not declare/);
});

test('the lock accepts a coherent release but rejects even nested older dsh packages', () => {
  const root = `node_modules/${RUNTIME}`;
  const nested = `${root}/node_modules/${market}`;
  const lock = { packages: { '': {}, [root]: { version }, [nested]: { version }, 'node_modules/@deepseek-ai/schemastery': { version: '3.20.1' } } };
  assert.doesNotThrow(() => assertQualificationLock(lock, version));
  lock.packages[nested].version = '0.2.2-rc.5';
  assert.throws(() => assertQualificationLock(lock, version), /Mixed dsh release/);
  assert.throws(() => assertQualificationLock({ packages: {} }, version), /does not contain/);
});

test('qualification verifies on-disk direct dependencies against the candidate lock', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-dsh-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const modules = join(dir, 'node_modules');
  const root = `node_modules/${RUNTIME}`;
  const vendor = 'node_modules/@deepseek-ai/schemastery';
  const deps = { [RUNTIME]: version, '@deepseek-ai/schemastery': '~3.20.1' };
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ packages: { [root]: { version }, [vendor]: { version: '3.20.1' } } }));
  const pack = (name, v) => {
    const path = join(modules, name, 'package.json');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ name, version: v }));
  };
  pack(RUNTIME, version);
  assert.throws(() => assertQualificationDependencies(modules, deps, version), /ENOENT/);
  pack('@deepseek-ai/schemastery', '3.19.0');
  assert.throws(() => assertQualificationDependencies(modules, deps, version), /Expected/);
  pack('@deepseek-ai/schemastery', '3.20.1');
  assert.doesNotThrow(() => assertQualificationDependencies(modules, deps, version));
});

test('client-style discovery handles nested npm packages without following external links', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-dsh-client-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const modules = join(dir, 'node_modules');
  const top = join(modules, '@deepseek-ai/dsh-client-ui-layout');
  const nested = join(modules, '@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-ui-slots');
  const external = join(dir, 'outside');
  for (const path of [top, nested, external]) mkdirSync(path, { recursive: true });
  symlinkSync(external, join(modules, '@deepseek-ai/dsh-client-ui-outside'), 'dir');
  assert.deepEqual(findDshClientPackages(modules).map(({ name }) => name).sort(),
    ['@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-slots']);
});
