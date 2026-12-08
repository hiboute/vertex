// VERTEX_ADMINS (here by its old name, HARNESS_ADMINS) and the access requests (gate/users.mjs) with names that every
// object has: a GitHub account can be called `constructor`.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-users-admins-'))
process.env.AUTH_DIR = path.join(dir, 'auth')
process.env.HARNESS_USERS_DIR = path.join(dir, 'users')
process.env.HARNESS_ADMINS = 'root, Constructor, __proto__'
delete process.env.HARNESS_LEGACY_USER
const { ensureAuthDir } = await import('./store.mjs')
ensureAuthDir()
const users = await import('./users.mjs')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('an admin named in VERTEX_ADMINS, or by its old name HARNESS_ADMINS, is on the list, whatever the name', () => {
  assert.deepEqual(users.listUsers().map((u) => [u.login, u.role]).sort(), [['constructor', 'admin'], ['root', 'admin']])
  assert.equal(users.getUser('constructor').addedBy, 'VERTEX_ADMINS')
  // Nothing was written onto what every object shares.
  assert.equal(Object.role, undefined)
  assert.equal(Object.keys(Object.prototype).length, 0)
  assert.equal(({}).role, undefined)
  assert.equal(users.getUser('__proto__'), null)
  // The file holds the same people.
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(process.env.AUTH_DIR, 'users.json'), 'utf8')).users).sort(), ['constructor', 'root'])
})

test('a request is found by the id that asked, never by a name every object has', () => {
  users.recordRequest({ id: 77, login: 'Grace', name: 'Grace', avatar: null })
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '', undefined]) {
    assert.throws(() => users.allowRequest(id, 'member', 'root'), { status: 404 }, String(id))
    assert.throws(() => users.dismissRequest(id), { status: 404 }, String(id))
  }
  assert.equal(users.listRequests().length, 1)
  assert.equal(users.allowRequest('77', 'member', 'root').login, 'grace')
  assert.equal(users.listRequests().length, 0)
})
