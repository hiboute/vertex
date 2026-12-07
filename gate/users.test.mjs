// Who may sign in (gate/users.mjs): a login is looked up among the people on
// the list only, never among the names every object has.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-users-'))
process.env.AUTH_DIR = path.join(dir, 'auth')
process.env.HARNESS_USERS_DIR = path.join(dir, 'users')
process.env.HARNESS_ADMINS = 'root'
delete process.env.HARNESS_LEGACY_USER
const { ensureAuthDir } = await import('./store.mjs')
ensureAuthDir()
const users = await import('./users.mjs')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('a name that every object has is nobody until an admin allows that account', () => {
  assert.equal(users.getUser('root').role, 'admin')
  assert.equal(users.getUser('ROOT').login, 'root')
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '', null, undefined]) assert.equal(users.getUser(name), null, String(name))
  assert.equal(users.matchGithubUser({ login: 'constructor', id: 5 }), null)
  // GitHub has accounts with such names: they are allowed and removed like anyone.
  const added = users.addUser({ login: 'Constructor', id: 5, name: 'C', avatar: null }, 'member', 'root')
  assert.equal(added.login, 'constructor')
  assert.equal(users.getUser('constructor').id, 5)
  assert.throws(() => users.addUser({ login: 'constructor', id: 5 }, 'member', 'root'), { status: 409 })
  assert.deepEqual(users.listUsers().map((u) => u.login), ['root', 'constructor'])
  assert.equal(Object.keys(Object.prototype).length, 0)
})
