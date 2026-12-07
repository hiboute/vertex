// The kinds registry (kinds/index.js) and the web client built from its fragments.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { KIND_MODULES, KIND_TYPES } from './kinds/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));

test('every kind has a type, a tool and the kind interface', () => {
  assert.deepEqual([...KIND_TYPES].sort(), ['data', 'design', 'sheet', 'slides', 'whiteboard']);
  for (const m of KIND_MODULES) {
    const k = m.createKind({service: () => null, where: async () => ({}), optional: () => undefined, ask: async () => ({}), comments: null});
    assert.equal(k.type, m.TYPE);
    assert.equal(k.toolName, m.TOOL);
    for (const f of ['tool', 'routes', 'preview', 'page']) assert.equal(typeof k[f], 'function', m.TYPE + '.' + f);
  }
});

test('client.js holds the current kind fragments and is ASCII only', () => {
  execFileSync(process.execPath, ['scripts/build-artifacts-client.mjs', '--check'], {cwd: root, stdio: 'pipe'});
  const text = readFileSync(root + 'artifacts/client.js', 'utf8');
  assert.ok(!/[^\x00-\x7f]/.test(text), 'client.js must be ASCII (write \\u escapes)');
});

test('every style element of the client has its own id', () => {
  const text = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  const ids = [...text.matchAll(/style\.id = '([\w-]+)'/g)].map((m) => m[1]);
  assert.ok(ids.length > 5);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'two parts share a style id, so one of them never loads its CSS');
});
