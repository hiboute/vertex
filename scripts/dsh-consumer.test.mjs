import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { consumerManifest, fits, notFromTarballs } from './dsh-consumer.mjs';

test('dsh-consumer: every tarball is a file: dependency, other platforms optional', () => {
  const out = consumerManifest([
    { name: '@deepseek-ai/dsh', path: '/d/npm/dsh.tgz' },
    { name: '@deepseek-ai/cordis', path: '/d/npm-vendor/cordis.tgz' },
    { name: '@deepseek-ai/dsh-cua-macos', os: ['darwin'], path: '/d/npm/cua.tgz' },
    { name: '@deepseek-ai/dsh-arm', os: ['linux'], cpu: ['arm64'], path: '/d/npm/arm.tgz' },
  ], { platform: 'linux', arch: 'x64' });
  assert.deepEqual(out.dependencies, { '@deepseek-ai/cordis': 'file:/d/npm-vendor/cordis.tgz', '@deepseek-ai/dsh': 'file:/d/npm/dsh.tgz' });
  assert.deepEqual(Object.keys(out.optionalDependencies), ['@deepseek-ai/dsh-arm', '@deepseek-ai/dsh-cua-macos']);
  assert.throws(() => consumerManifest([{ name: '@deepseek-ai/x', path: '/x' }]), /No @deepseek-ai\/dsh/);
  assert.throws(() => consumerManifest([{ name: '@deepseek-ai/dsh', path: '/a' }, { name: '@deepseek-ai/dsh', path: '/b' }]), /Two tarballs/);
  assert.equal(fits(['!win32'], 'linux'), true);
  assert.equal(fits(['!linux'], 'linux'), false);
  assert.equal(fits(undefined, 'linux'), true);
});

test('dsh-consumer: an @deepseek-ai package from the registry is found; platform prebuilds are only listed', () => {
  const lock = { packages: {
    '': { name: 'dsh-from-fork' },
    'node_modules/@deepseek-ai/dsh': { version: '0.2.3-alpha.4', resolved: 'file:../tmp/dsh-dist/npm/deepseek-ai-dsh-0.2.3-alpha.4.tgz' },
    'node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-base': { version: '0.2.3-alpha.4', resolved: 'https://registry.npmjs.org/@deepseek-ai/dsh-base/-/dsh-base-0.2.3-alpha.4.tgz' },
    'node_modules/@deepseek-ai/node-addon-system-linux-x64': { version: '0.1.2', resolved: 'https://registry.npmjs.org/@deepseek-ai/node-addon-system-linux-x64/-/x.tgz' },
    'node_modules/@deepseek-ai/libreoffice-kit': { version: '0.2.4', resolved: 'https://registry.npmjs.org/@deepseek-ai/libreoffice-kit/-/libreoffice-kit-0.2.4.tgz' },
    'node_modules/yaml': { version: '2.0.0', resolved: 'https://registry.npmjs.org/yaml/-/yaml-2.0.0.tgz' },
  } };
  const { registry, prebuilds } = notFromTarballs(lock);
  assert.equal(registry.length, 1);
  assert.match(registry[0], /^@deepseek-ai\/dsh-base@0\.2\.3-alpha\.4 /);
  assert.deepEqual(prebuilds.map((line) => line.split('@0')[0]), ['@deepseek-ai/node-addon-system-linux-x64', '@deepseek-ai/libreoffice-kit']);
});

test('dsh-consumer: production takes dsh from the fork build (DSH_SOURCE=dist)', () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  assert.match(read('Dockerfile'), /^ARG DSH_SOURCE=dist$/m, 'production takes dsh from the fork build');
});
