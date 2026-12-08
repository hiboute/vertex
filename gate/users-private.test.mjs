// A person's programs keep what they write to themselves (gate/users.mjs): their temporary folder
// is their own 0700 one inside their home, not the /tmp everyone in the container shares, and they
// start with umask 077.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-users-private-'))
// Run as root, the gate starts the setup as the person's uid, which must reach the script and their home.
fs.chmodSync(dir, 0o755)
const setup = path.join(dir, 'setup.sh')
fs.writeFileSync(setup, `#!/bin/sh\nprintf '%s\\n%s\\n%s\\n' "$TMPDIR" "$(umask)" "$NODE_OPTIONS" > "$TMPDIR/report"\nexit 1\n`, { mode: 0o755 })
process.env.AUTH_DIR = path.join(dir, 'auth')
process.env.VERTEX_USERS_DIR = path.join(dir, 'users')
process.env.VERTEX_ADMINS = 'root'
process.env.VERTEX_PROFILE_SETUP = setup
delete process.env.HARNESS_LEGACY_USER
delete process.env.VERTEX_LEGACY_USER
const { ensureAuthDir } = await import('./store.mjs')
ensureAuthDir()
const users = await import('./users.mjs')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test("a person's setup runs with their own 0700 temporary folder and umask 077", async () => {
  const u = users.getUser('root')
  await assert.rejects(users.ensureDsh(u, 'harness.test'), /profile setup for @root failed/)
  const [tmp, mask, nodeOptions] = fs.readFileSync(path.join(u.home, '.tmp', 'report'), 'utf8').trim().split('\n')
  assert.equal(tmp, path.join(u.home, '.tmp'))
  assert.equal(fs.statSync(tmp).mode & 0o777, 0o700)
  assert.equal(mask, '0077')
  // No debugger opened by a SIGUSR1 in any of the person's Node processes.
  assert.match(nodeOptions, /(?:^| )--disable-sigusr1$/)
})
