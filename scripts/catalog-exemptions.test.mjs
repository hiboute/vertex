import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lines = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

test('catalog exemptions: each names a shipped catalog plugin at its pinned version and an exact dsh version', () => {
  const shipped = new Set(lines('catalog-plugins.txt'));
  for (const line of lines('catalog-exemptions.txt')) {
    const [spec, version, extra] = line.split(/\s+/);
    assert.equal(extra, undefined, line);
    assert.ok(shipped.has(spec), `${spec} is not pinned in catalog-plugins.txt`);
    assert.match(version ?? '', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/, `${line}: an exact dsh version`);
  }
});
