// A gate that stops starts nobody's dsh again (gate/users.mjs stopAll, ensureDsh): a request that
// still arrives would run a profile setup the exit cuts midway, with the plugin registry gone.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-users-stopping-'))
const marker = path.join(dir, 'setup-ran')
const setup = path.join(dir, 'setup.sh')
fs.writeFileSync(setup, `#!/bin/sh\necho ran > '${marker}'\nexit 1\n`, { mode: 0o755 })
process.env.AUTH_DIR = path.join(dir, 'auth')
process.env.HARNESS_USERS_DIR = path.join(dir, 'users')
process.env.HARNESS_ADMINS = 'root'
process.env.HARNESS_PROFILE_SETUP = setup
delete process.env.HARNESS_LEGACY_USER
const { ensureAuthDir } = await import('./store.mjs')
ensureAuthDir()
const users = await import('./users.mjs')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('once every dsh is stopped for the exit, a request starts no setup and no dsh', async () => {
  assert.equal(users.isStopping(), false)
  users.stopAll('SIGTERM')
  assert.equal(users.isStopping(), true)
  await assert.rejects(users.ensureDsh(users.getUser('root'), 'harness.test'), /The harness is stopping/)
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(fs.existsSync(marker), false)
  assert.equal(users.runningDsh(users.getUser('root')), null)
})
