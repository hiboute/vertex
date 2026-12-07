import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect, documented, main, scanCompose, scanDotenv, scanJs, scanPassEnv, scanShell } from './verify-docs-env.mjs';

function capture() {
  const out = { log: '', error: '' };
  return { out, io: { log: (s) => { out.log += s; }, error: (s) => { out.error += s; } } };
}

test('docs env: every variable the server reads is in docs/server/configuration.md', () => {
  const { out, io } = capture();
  const code = main([], io);
  assert.equal(code, 0, out.error);
  assert.match(out.log, /all \d+ variables are in docs\/server\/configuration\.md/);
});

test('docs env: JavaScript reads are found in each form the code uses', () => {
  const found = scanJs(`
    const a = process.env.ONE_VAR
    const b = env.TWO_VAR || 'x'
    const c = process.env['THREE_VAR']
    const d = msEnv('FOUR_VAR', 1) + computeInt('FIVE_VAR', 3, 64)
    const { SIX_VAR, SEVEN_VAR: seven } = process.env
    const lower = env.notAVar
  `);
  assert.deepEqual([...found].sort(), ['FIVE_VAR', 'FOUR_VAR', 'ONE_VAR', 'SEVEN_VAR', 'SIX_VAR', 'THREE_VAR', 'TWO_VAR']);
});

test('docs env: a shell script counts what it uses but does not assign', () => {
  const found = scanShell('#!/bin/sh\n# $COMMENTED is not read\nWORK="$HOME/x"\necho "$WORK ${FROM_ENV:-d} $OTHER"\nfor ITEM in a; do echo $ITEM; done\n');
  assert.deepEqual([...found].sort(), ['FROM_ENV', 'HOME', 'OTHER']);
});

test('docs env: compose environment keys, dotenv keys and PASS_ENV are read', () => {
  const compose = 'services:\n  a:\n    environment:\n      KEY_ONE: ${X:-1}\n      # COMMENT_KEY: no\n      KEY_TWO: "2"\n    volumes:\n      - NOT_KEY:/data\n  b:\n    environment:\n      - KEY_THREE=3\n';
  assert.deepEqual([...scanCompose(compose)].sort(), ['KEY_ONE', 'KEY_THREE', 'KEY_TWO']);
  assert.deepEqual([...scanDotenv('# a note\nSET_ONE=x\n#OPTIONAL_ONE=\n# Prose with WORDS=in it\n')].sort(), ['OPTIONAL_ONE', 'SET_ONE']);
  assert.deepEqual([...scanPassEnv("const PASS_ENV = [\n  'PATH', 'ONE_PASS',\n  // note\n  'TWO_PASS',\n]\n")].sort(), ['ONE_PASS', 'PATH', 'TWO_PASS']);
  assert.deepEqual([...documented('| `DOC_VAR` | x |\n`lower` and DOC_PLAIN')], ['DOC_VAR']);
});

test('docs env: a variable missing from the reference fails and is named with its source', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'docs-env-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'gate'));
  mkdirSync(join(root, 'docs/server'), { recursive: true });
  mkdirSync(join(root, 'bundle'));
  writeFileSync(join(root, 'gate.mjs'), 'const a = process.env.KNOWN_VAR\n');
  writeFileSync(join(root, 'gate/x.mjs'), 'const b = env.NEW_GATE_VAR\n');
  writeFileSync(join(root, 'gate/x.test.mjs'), 'const c = process.env.ONLY_IN_TESTS\n');
  writeFileSync(join(root, 'bundle/package.json'), '{"dsh":{"bundle":{}}}');
  writeFileSync(join(root, 'bundle/index.js'), 'process.env.BUNDLE_VAR\n');
  writeFileSync(join(root, 'docs/server/configuration.md'), '| `KNOWN_VAR` | yes |\n');
  assert.deepEqual([...collect(root).keys()].sort(), ['BUNDLE_VAR', 'KNOWN_VAR', 'NEW_GATE_VAR']);
  const { out, io } = capture();
  assert.equal(main([], { root, ...io }), 1);
  assert.match(out.error, /2 variable\(s\) read in code are missing/);
  assert.match(out.error, /BUNDLE_VAR {2}\(bundle\/index\.js\)/);
  assert.match(out.error, /NEW_GATE_VAR {2}\(gate\/x\.mjs\)/);
  writeFileSync(join(root, 'docs/server/configuration.md'), '`KNOWN_VAR` `NEW_GATE_VAR` `BUNDLE_VAR`\n');
  assert.equal(main([], { root, ...capture().io }), 0);
});
