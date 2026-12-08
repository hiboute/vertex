// The image's shell setup for every agent command (shell/bash-env.sh, BASH_ENV in the Dockerfile)
// and terminal (shell/user-tools.sh, from /etc/bash.bashrc), with a real bash. The environments
// bundle (the runners plugin) writes the file DSH_ENVIRONMENT_FILE names; its own tests check its
// quoting against this bash-env.sh.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'bash-env.sh');

test('bash-env.sh exports the variables of the session environment, and is a no-op without one', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'shell-env-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'e.sh');
  writeFileSync(file, "export A='one two'\nexport B='x'\n");
  // Sourced explicitly: some hosts' bash wrappers replace BASH_ENV.
  const out = execFileSync('/bin/bash', ['-c', `. '${script}'; printf "%s|%s" "$A" "$B"`], { env: { PATH: '/usr/bin:/bin', DSH_ENVIRONMENT_FILE: file } }).toString();
  assert.equal(out, 'one two|x');
  const none = execFileSync('/bin/bash', ['-c', `. '${script}'; printf "%s" "\${A:-unset}"`], { env: { PATH: '/usr/bin:/bin', DSH_ENVIRONMENT_FILE: join(dir, 'gone.sh') } }).toString();
  assert.equal(none, 'unset');
});

test('bash-env.sh: per-person installs go to ~/.local, on PATH, and an environment wins', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'shell-tools-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (env) => execFileSync('/bin/bash', ['-c', `. '${script}'; printf "%s|%s|%s" "$NPM_CONFIG_PREFIX" "$PATH" "$COREPACK_ENABLE_DOWNLOAD_PROMPT"`], { env: { PATH: '/usr/bin:/bin', HOME: dir, ...env } }).toString().split('|');
  const [prefix, path, prompt] = run({});
  if (process.getuid?.() === 0) {
    assert.equal(prefix, '', 'root keeps the image prefix');
  } else {
    assert.equal(prefix, join(dir, '.local'));
    // Some hosts' bash adds its own entries after ours (nix); ours comes first, once.
    const bin = join(dir, '.local', 'bin');
    assert.equal(path.split(':')[0], bin);
    const file = join(dir, 'e.sh');
    writeFileSync(file, "export NPM_CONFIG_PREFIX='/opt/custom'\n");
    assert.equal(run({ DSH_ENVIRONMENT_FILE: file })[0], '/opt/custom');
    assert.equal(run({ PATH: `${bin}:/usr/bin:/bin` })[1].split(':').filter((p) => p === bin).length, 1, 'not added twice');
  }
  assert.equal(prompt, '0');
});
