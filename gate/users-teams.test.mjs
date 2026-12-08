// Teams (gate/users.mjs): kept in /data/auth/teams.json next to the people, by id, with
// names unique without regard to case; a person can be in several, and leaves them all
// when taken off the list.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-teams-'))
process.env.AUTH_DIR = path.join(dir, 'auth')
process.env.HARNESS_USERS_DIR = path.join(dir, 'users')
process.env.HARNESS_ADMINS = 'root'
delete process.env.HARNESS_LEGACY_USER
const { ensureAuthDir } = await import('./store.mjs')
ensureAuthDir()
const users = await import('./users.mjs')
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))
const onDisk = () => JSON.parse(fs.readFileSync(path.join(process.env.AUTH_DIR, 'teams.json'), 'utf8'))

users.addUser({ login: 'Bob', id: 2, name: 'Bob' }, 'member', 'root')
users.addUser({ login: 'carol', id: 3, name: 'Carol' }, 'member', 'root')

test('a team is created with a clean name and a fixed id, and written whole to teams.json', () => {
  assert.deepEqual(users.listTeams(), [])
  const made = users.createTeam('  Design \t team ', 'root')
  assert.match(made.id, /^t[0-9a-f]{10}$/)
  assert.equal(made.name, 'Design team')
  assert.deepEqual(made.members, [])
  assert.equal(made.createdBy, 'root')
  assert.ok(Date.parse(made.createdAt))
  assert.deepEqual(onDisk(), { teams: { [made.id]: { id: made.id, name: 'Design team', members: [], createdBy: 'root', createdAt: made.createdAt } } })
  assert.equal((fs.statSync(path.join(process.env.AUTH_DIR, 'teams.json')).mode & 0o777), 0o600)
})

test('a name is needed, short, without control characters, and not another team\'s in any case', () => {
  for (const name of ['', '   ', null, undefined]) assert.throws(() => users.createTeam(name, 'root'), { status: 400, message: 'Give the team a name.' })
  assert.throws(() => users.createTeam('x'.repeat(61), 'root'), { status: 400, message: 'A team name has 60 characters at most.' })
  assert.equal(users.createTeam('y'.repeat(60), 'root').name.length, 60)
  assert.throws(() => users.createTeam('a\u0000b', 'root'), { status: 400 })
  assert.throws(() => users.createTeam('DESIGN TEAM', 'root'), { status: 409, message: 'There is already a team called Design team.' })
  // A team keeps its own name in another case when renamed.
  const ops = users.createTeam('ops', 'root')
  assert.equal(users.renameTeam(ops.id, 'Ops').name, 'Ops')
  assert.throws(() => users.renameTeam(ops.id, 'design team'), { status: 409 })
  assert.equal(users.renameTeam(ops.id, 'Operations').before, 'Ops')
  assert.deepEqual(users.listTeams().map((t) => t.name), ['Design team', 'Operations', 'y'.repeat(60)])
  users.deleteTeam(users.listTeams()[2].id)
})

test('people go in and out of teams, in several at once, and each person carries the ids of theirs', () => {
  const [design, ops] = users.listTeams()
  assert.deepEqual(users.addToTeam(design.id, 'BOB').members, ['bob'])
  // Twice is once.
  assert.deepEqual(users.addToTeam(design.id, 'bob').members, ['bob'])
  users.addToTeam(design.id, 'carol')
  users.addToTeam(ops.id, 'bob')
  assert.deepEqual(users.listTeams().find((t) => t.id === design.id).members, ['bob', 'carol'])
  assert.deepEqual(users.teamsOf('bob'), [design.id, ops.id])
  assert.deepEqual(users.listUsers().find((u) => u.login === 'bob').teams, [design.id, ops.id])
  assert.deepEqual(users.listUsers().find((u) => u.login === 'root').teams, [])
  // Only people on the list, only teams that exist.
  assert.throws(() => users.addToTeam(design.id, 'nobody'), { status: 404 })
  assert.throws(() => users.addToTeam(design.id, '__proto__'), { status: 404 })
  for (const id of ['t0000000000', 'constructor', '__proto__', '', null]) {
    assert.throws(() => users.addToTeam(id, 'bob'), { status: 404, message: 'That team is gone.' }, String(id))
    assert.throws(() => users.renameTeam(id, 'x'), { status: 404 }, String(id))
    assert.throws(() => users.deleteTeam(id), { status: 404 }, String(id))
  }
  assert.deepEqual(users.removeFromTeam(design.id, 'carol').members, ['bob'])
  // Not in it: nothing changes.
  assert.deepEqual(users.removeFromTeam(design.id, 'carol').members, ['bob'])
  assert.deepEqual(onDisk().teams[design.id].members, ['bob'])
})

test('taking someone off the list takes them out of every team; deleting a team leaves its people on the list', async () => {
  const [design, ops] = users.listTeams()
  await users.removeUser('bob')
  assert.deepEqual(users.teamsOf('bob'), [])
  assert.deepEqual(onDisk().teams[design.id].members, [])
  assert.deepEqual(onDisk().teams[ops.id].members, [])
  users.addToTeam(ops.id, 'carol')
  assert.equal(users.deleteTeam(ops.id).name, 'Operations')
  assert.ok(users.getUser('carol'))
  assert.deepEqual(users.teamsOf('carol'), [])
  assert.deepEqual(Object.keys(onDisk().teams), [design.id])
})

test('a teams.json edited by hand: entries without a valid id or a name are left out, members are kept once, in lowercase', async () => {
  const file = path.join(process.env.AUTH_DIR, 'teams.json')
  fs.writeFileSync(file, JSON.stringify({ teams: {
    t00000000aa: { name: 'Kept', members: ['Carol', 'carol', 'gone', 5, null] },
    bad: { name: 'No id' },
    t00000000bb: { members: [] },
    ['__proto__']: { name: 'Proto' },
  } }))
  const fresh = await import('./users.mjs?again')
  assert.deepEqual(fresh.listTeams().map((t) => [t.id, t.name, t.members]), [['t00000000aa', 'Kept', ['carol']]])
  assert.deepEqual(fresh.teamsOf('CAROL'), ['t00000000aa'])
  assert.equal(Object.keys(Object.prototype).length, 0)
  // A file that is not teams at all is no team.
  fs.writeFileSync(file, '[1,2]')
  assert.deepEqual((await import('./users.mjs?third')).listTeams(), [])
})
