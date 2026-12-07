import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compare, formatManifest, hashTree, main, parseManifest, report } from './verify-dsh-untouched.mjs';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-untouched-'));
  const pkg = join(root, '@deepseek-ai', 'dsh');
  mkdirSync(join(pkg, 'lib'), { recursive: true });
  mkdirSync(join(pkg, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"name":"@deepseek-ai/dsh"}\n');
  writeFileSync(join(pkg, 'lib', 'bin.js'), 'console.log(1)\n');
  writeFileSync(join(pkg, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.html'), '<title>DeepSeek Harness</title>\n');
  symlinkSync('lib/bin.js', join(pkg, 'bin'));
  // Outside the scope: never recorded.
  mkdirSync(join(root, 'corepack'));
  writeFileSync(join(root, 'corepack', 'index.js'), 'x\n');
  return { root, pkg, manifest: join(root, 'manifest.sha256') };
}

function capture() {
  const out = { log: '', error: '' };
  return { out, io: { log: (s) => { out.log += s; }, error: (s) => { out.error += s; } } };
}

test('dsh untouched: the manifest records every file under @deepseek-ai, nested and links included', (t) => {
  const { root } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const hashes = hashTree(root);
  assert.deepEqual([...hashes.keys()].sort(), [
    '@deepseek-ai/dsh/bin',
    '@deepseek-ai/dsh/lib/bin.js',
    '@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html',
    '@deepseek-ai/dsh/package.json',
  ]);
  const text = formatManifest(hashes);
  assert.match(text, /^[0-9a-f]{64} {2}@deepseek-ai\/dsh\/bin\n/);
  assert.deepEqual(parseManifest(text), hashes);
  assert.throws(() => parseManifest('nope\n'), /line 1/);
  assert.throws(() => parseManifest(''), /empty/);
  assert.throws(() => hashTree(join(root, 'corepack')), /does not exist/);
});

test('dsh untouched: an unchanged tree passes in both modes', (t) => {
  const { root, manifest } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { out, io } = capture();
  assert.equal(main(['write', root, manifest], io), 0);
  assert.match(out.log, /recorded 4 files/);
  assert.equal(main(['verify', root, manifest, '--mode', 'strict'], io), 0);
  assert.equal(main(['verify', root, manifest], io), 0);
  assert.match(out.log, /all 4 files under @deepseek-ai\/ match/);
  assert.equal(out.error, '');
});

test('dsh untouched: changed, added and removed files are listed; warn reports, strict fails', (t) => {
  const { root, pkg, manifest } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(main(['write', root, manifest], capture().io), 0);
  const recorded = readFileSync(manifest, 'utf8');
  writeFileSync(join(pkg, 'node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist', 'index.html'), '<title>Vertex Harness</title>\n');
  writeFileSync(join(pkg, 'lib', 'favicon.svg'), '<svg/>\n');
  unlinkSync(join(pkg, 'bin'));
  symlinkSync('lib/other.js', join(pkg, 'bin'));
  unlinkSync(join(pkg, 'package.json'));
  // A file outside the scope may change freely.
  writeFileSync(join(root, 'corepack', 'index.js'), 'y\n');

  const warn = capture();
  assert.equal(main(['verify', root, manifest], warn.io), 0);
  assert.match(warn.out.log, /4 of 4 files under @deepseek-ai\/ differ/);
  assert.match(warn.out.log, / {2}changed {2}@deepseek-ai\/dsh\/bin\n/);
  assert.match(warn.out.log, / {2}changed {2}@deepseek-ai\/dsh\/node_modules\/@deepseek-ai\/dsh-web-frontend\/dist\/index\.html\n/);
  assert.match(warn.out.log, / {2}added {2}@deepseek-ai\/dsh\/lib\/favicon\.svg\n/);
  assert.match(warn.out.log, / {2}removed {2}@deepseek-ai\/dsh\/package\.json\n/);
  assert.match(warn.out.log, /report only/);

  const strict = capture();
  assert.equal(main(['verify', root, manifest, '--mode=strict'], strict.io), 1);
  assert.match(strict.out.error, /changed {2}@deepseek-ai\/dsh\/bin/);
  assert.equal(strict.out.log, '');
  assert.equal(readFileSync(manifest, 'utf8'), recorded, 'verify never rewrites the manifest');
});

test('dsh untouched: compare and report are pure', () => {
  const before = new Map([['a', '1'], ['b', '2'], ['c', '3']]);
  const after = new Map([['a', '1'], ['b', '9'], ['d', '4']]);
  const diff = compare(before, after);
  assert.deepEqual(diff, { changed: ['b'], added: ['d'], removed: ['c'] });
  assert.equal(report(diff, 3), 'dsh untouched: 3 of 3 files under @deepseek-ai/ differ from the install:\n  changed  b\n  added  d\n  removed  c\n');
  assert.equal(report({ changed: [], added: [], removed: [] }, 3), 'dsh untouched: all 3 files under @deepseek-ai/ match the install.\n');
});

test('dsh untouched: bad arguments, an unknown mode or a missing manifest fail', (t) => {
  const { root, manifest } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const c = capture();
  assert.equal(main([], c.io), 2);
  assert.equal(main(['check', root, manifest], c.io), 2);
  assert.equal(main(['verify', root, manifest, '--bogus'], c.io), 2);
  assert.equal(main(['verify', root, manifest, '--mode', 'off'], c.io), 2);
  assert.match(c.out.error, /unknown mode "off"/);
  assert.equal(main(['verify', root, manifest], c.io), 1);
  assert.match(c.out.error, /ENOENT/);
  assert.equal(main(['write', join(root, 'corepack'), manifest], c.io), 1);
});
