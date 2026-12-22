import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const smoke = fileURLToPath(new URL('../tests/image-smoke/run.sh', import.meta.url));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vertex-smoke-version-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'docker.calls');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'docker'), `#!/bin/sh
printf '%s\\n' "$*" >> "$DOCKER_CALLS"
case "$1" in
  inspect) exit 1 ;;
  run) printf '0.2.3-alpha.4\\n' ;;
esac
`, { mode: 0o700 });
  writeFileSync(join(dir, 'sudo'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  return { log, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DOCKER_CALLS: log, DSH_SOURCE: 'npm', DSH_VERSION: '0.3.0-rc.4' } };
}

test('image smoke refuses an old image even when a new npm pin was passed to Docker', (t) => {
  const { log, env } = fixture(t);
  const result = spawnSync('sh', [smoke], { env, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /expected dsh 0\.3\.0-rc\.4 \(npm\), actually 0\.2\.3-alpha\.4/);
  assert.match(result.stderr, /wrong dsh version/);
  const calls = readFileSync(log, 'utf8');
  assert.match(calls, /build --build-arg DSH_SOURCE=npm --build-arg DSH_UNTOUCHED=strict --build-arg DSH_VERSION=0\.3\.0-rc\.4/);
  assert.match(calls, /run --rm --network none --entrypoint dsh/);
  assert.doesNotMatch(calls, /run -d/);
});

test('image smoke rejects an npm version supplied with the dist carrier', (t) => {
  const { log, env } = fixture(t);
  const result = spawnSync('sh', [smoke], { env: { ...env, DSH_SOURCE: 'dist' }, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /DSH_VERSION selects an npm release, not the dist base/);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /^build /m);
});
