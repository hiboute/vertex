// The gate's API behind Settings, User access, for teams (/__harness/api/teams) and the old People page's
// address: the real gate (gate.mjs) as its own process, as in gate/last-seen-r27-ops.test.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const GATE = fileURLToPath(new URL('../gate.mjs', import.meta.url))
const hash = (sid) => crypto.createHash('sha256').update(sid).digest('base64url')
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
  s.on('error', reject)
})
const until = async (check, what, ms = 20_000) => {
  const end = Date.now() + ms
  for (;;) {
    const got = await check()
    if (got) return got
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 40))
  }
}

const ADMIN = 'alice-browser', BOB = 'bob-browser'

test('teams API: admins only, with the header; create, list, members, rename, delete; and /__harness/admin opens User access', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-teams-api-'))
  const auth = path.join(dir, 'auth')
  fs.mkdirSync(auth, { recursive: true })
  fs.writeFileSync(path.join(dir, 'setup.sh'), 'exit 0\n')
  const now = Date.now()
  const person = (login, role, id) => ({ login, id, name: login, avatar: null, role, addedBy: 'test', addedAt: new Date(now).toISOString(), lastSeen: null })
  fs.writeFileSync(path.join(auth, 'users.json'), JSON.stringify({ users: { alice: person('alice', 'admin', 1), bob: person('bob', 'member', 2), carol: person('carol', 'member', 3) }, nextUid: 200001, nextPort: await freePort() }))
  const session = (userId) => ({ userId, createdAt: now, lastSeen: now, via: 'github' })
  fs.writeFileSync(path.join(auth, 'sessions.json'), JSON.stringify({ [hash(ADMIN)]: session('alice'), [hash(BOB)]: session('bob') }))
  const port = await freePort()
  const env = {
    PATH: process.env.PATH, AUTH_DIR: auth, GATE_PORT: String(port), VERTEX_NETWORK_POLICY: 'off', GATE_INSECURE_NO_ACCESS: '1', PUBLIC_HOST: '127.0.0.1',
    HARNESS_ADMINS: 'alice', HARNESS_LEGACY_USER: 'alice', HARNESS_LEGACY_UID: String(process.getuid()),
    HARNESS_LEGACY_HOME: path.join(dir, 'home'), HARNESS_LEGACY_DSH_HOME: path.join(dir, 'dsh'), HARNESS_USERS_DIR: path.join(dir, 'users'),
    DSH_PORT: String(await freePort()), HARNESS_PROFILE_SETUP: path.join(dir, 'setup.sh'), HARNESS_CONTEXT_SYNC: path.join(dir, 'absent.mjs'),
    DRAIN_MAX_MS: '0', TESTSET_EVERY_MS: '0',
  }
  const child = spawn(process.execPath, [GATE], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (c) => { output += c })
  child.stderr.on('data', (c) => { output += c })
  t.after(async () => {
    child.kill('SIGKILL')
    await new Promise((r) => (child.exitCode !== null || child.signalCode ? r() : child.once('exit', r)))
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  const ask = (sid, method, route, body, extra = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers: { ...(sid ? { cookie: `harness_session=${sid}` } : {}), 'x-harness': '1', 'content-type': 'application/json', 'user-agent': 'test', ...extra } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => { let json = null; try { json = JSON.parse(text) } catch { /* not JSON */ } resolve({ status: res.statusCode, json, text, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
  try { await until(() => ask(ADMIN, 'GET', '/__harness/api/me').then((r) => r.status === 200, () => false), 'the gate to answer') } catch (e) { throw new Error(`${e.message}\n${output}`) }

  // Admins only, signed in, and a change needs the gate's header.
  assert.equal((await ask(null, 'GET', '/__harness/api/teams')).status, 401)
  assert.equal((await ask(BOB, 'GET', '/__harness/api/teams')).status, 403)
  assert.equal((await ask(BOB, 'POST', '/__harness/api/teams', { name: 'Mine' })).status, 403)
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/teams', { name: 'Sneaky' }, { 'x-harness': '' })).status, 403)
  assert.deepEqual((await ask(ADMIN, 'GET', '/__harness/api/teams')).json, { teams: [] })

  const made = await ask(ADMIN, 'POST', '/__harness/api/teams', { name: 'Design' })
  assert.equal(made.status, 201)
  const id = made.json.id
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/teams', { name: 'design' })).status, 409)
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/teams', { name: '' })).json.error, 'Give the team a name.')
  assert.equal((await ask(ADMIN, 'POST', `/__harness/api/teams/${id}/members`, { login: '@Bob' })).json.members.join(), 'bob')
  assert.equal((await ask(ADMIN, 'POST', `/__harness/api/teams/${id}/members`, { login: 'nobody' })).status, 404)
  assert.equal((await ask(ADMIN, 'POST', '/__harness/api/teams/t0000000000/members', { login: 'bob' })).status, 404)
  // The people list carries the teams, and each person the ids of theirs.
  const list = (await ask(ADMIN, 'GET', '/__harness/api/users')).json
  assert.deepEqual(list.teams.map((team) => [team.id, team.name, team.members]), [[id, 'Design', ['bob']]])
  assert.deepEqual(Object.fromEntries(list.users.map((u) => [u.login, u.teams])), { alice: [], bob: [id], carol: [] })
  assert.equal((await ask(ADMIN, 'POST', `/__harness/api/teams/${id}`, { name: 'Product design' })).json.name, 'Product design')
  assert.deepEqual((await ask(ADMIN, 'DELETE', `/__harness/api/teams/${id}/members/BOB`)).json.members, [])
  assert.equal((await ask(ADMIN, 'GET', '/__harness/api/teams/nothing/here/at/all')).status, 404)
  assert.deepEqual((await ask(ADMIN, 'DELETE', `/__harness/api/teams/${id}`)).json, { deleted: id })
  assert.equal((await ask(ADMIN, 'DELETE', `/__harness/api/teams/${id}`)).status, 404)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(auth, 'teams.json'), 'utf8')), { teams: {} })
  // Each change is in the audit trail.
  const trail = (await ask(ADMIN, 'GET', '/__harness/api/audit')).json
  const said = JSON.stringify(trail)
  for (const line of ['Created the team \\"Design\\"', 'Added @bob to the team \\"Design\\"', 'Renamed the team \\"Design\\" to \\"Product design\\"', 'Took @bob out of the team \\"Product design\\"', 'Deleted the team \\"Product design\\"']) assert.ok(said.includes(line), line)

  // The old People page's address opens Settings at User access; for a member it is still refused.
  const page = { accept: 'text/html' }
  const admin = await ask(ADMIN, 'GET', '/__harness/admin', undefined, page)
  assert.equal(admin.status, 302)
  assert.equal(admin.headers.location, '/?settings=harness-users')
  assert.equal((await ask(BOB, 'GET', '/__harness/admin', undefined, page)).status, 403)
  assert.match((await ask(null, 'GET', '/__harness/admin', undefined, page)).headers.location, /^\/__harness\/login\?next=%2F%3Fsettings%3Dharness-users$/)
})
