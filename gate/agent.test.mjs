// A dsh of a plugin's own (gate/agent.mjs), in front of stand-in processes: what it is given, when it
// starts and starts again, and that one harness runs one. Then the profile setup itself
// (gate/agent-setup.mjs), run as the gate runs it, on a profile laid out in a temporary folder. Last,
// an agent in several copies: each with its own folder, port, key and user, and none within reach of another.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { AGENT_COPY_UIDS, AGENT_UID, createAgents } from './agent.mjs'
import { RESERVED_UIDS, serviceUid } from './services.mjs'

const SETUP = fileURLToPath(new URL('./agent-setup.mjs', import.meta.url))
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const PLAN = (dir, more = {}) => ({
  name: 'Superagent', port: 3090, on: { env: 'SUPERAGENT' },
  folders: [{ name: 'state', env: 'SUPERAGENT_STATE_DIR' }, { name: 'gh', env: 'SUPERAGENT_GH_CONFIG_DIR' }],
  bundles: [{ dir: 'superagent/bundle', config: { stateDir: { folder: 'state' }, workers: 1 } }, { dir: 'missing' }, { core: 'llm-stream-retry' }],
  env: ['SUPERAGENT_REPOSITORY', 'SUPERAGENT_UNSET'],
  key: { env: 'SUPERAGENT_API_KEY', header: 'x-superagent-key', paths: ['/orchestrator/api'] },
  admins: true, pluginDir: dir, ...more,
})

/** Stand-in processes: each start is kept, the setup ends as told, and a dsh prints its token when told. */
function world({ env = { SUPERAGENT: 'on', SUPERAGENT_REPOSITORY: 'o/r', GITHUB_APP_KEY: 'never' }, setupExit = 0, ...more } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-'))
  const pluginDir = path.join(root, 'plugin')
  fs.mkdirSync(path.join(pluginDir, 'superagent', 'bundle'), { recursive: true })
  const spawned = [], revoked = [], lines = []
  const state = { setupExit }
  const spawn = (cmd, args, options) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, killed: [], cmd, args, options, kill(sig) { this.killed.push(sig); if (this.exitCode === null) { this.exitCode = 0; this.emit('exit', null, sig) } } })
    spawned.push(child)
    if (cmd !== 'dsh') setImmediate(() => { child.exitCode = state.setupExit; child.emit('exit', state.setupExit, null) })
    return child
  }
  const agents = createAgents({
    env, base: path.join(root, 'data'), setup: '/the/setup.mjs', ship: '/ship', contextSync: null, publicHost: 'harness.example', isRoot: false, spawn,
    passEnv: () => ({ PATH: '/bin', LITELLM_API_KEY: 'model-key' }), runtimeEnv: (who) => ({ COMPUTE_FOR: `${who.login}:${who.uid}:${who.role}` }), revoke: (who) => { revoked.push(who.login) },
    admins: () => ['ada', 'grace'], facts: { publicOrigin: 'https://harness.example', githubUrl: 'https://github.com', githubApiUrl: 'https://api.github.com' },
    log: (line) => lines.push(line), backoff: { min: 20, max: 40 }, startMs: 200, ...more,
  })
  const dsh = () => spawned.filter((c) => c.cmd === 'dsh')
  // Waits for the dsh of this start (the setup ends first, on a loaded machine not within one tick), then has it print its token.
  const up = async (token = 'tok_1') => {
    const had = new Set(dsh())
    let child
    for (let i = 0; i < 400 && !(child = dsh().find((c) => !had.has(c) || c.exitCode === null && !c.said)); i++) await tick(5)
    child.said = true
    child.stdout.write(`dsh: http://127.0.0.1:3090/?token=${token}\n`); await tick()
  }
  return { root, pluginDir, agents, spawned, revoked, lines, state, dsh, up }
}

test('the agent runs as a person\'s dsh does, under the one user kept for it, with what its block names and nothing else of the deployment', async (t) => {
  // The user is the one no plugin's own program is ever given (gate/services.mjs).
  assert.equal(AGENT_UID, 199000)
  assert.ok(RESERVED_UIDS.has(AGENT_UID))
  for (const id of ['superagent', 'foundry', 'steel', 'a', 'b']) assert.notEqual(serviceUid(id), AGENT_UID)
  const w = world()
  t.after(() => w.agents.stopAll())
  w.agents.set('superagent', PLAN(w.pluginDir))
  // Known, and not started: no "boot" in this plan.
  assert.equal(w.spawned.length, 0)
  assert.deepEqual(w.agents.status('superagent'), { enabled: true, running: false, starting: false, startedAt: null, restartsAt: null })
  const ready = w.agents.ensure('superagent')
  assert.equal(w.agents.ensure('superagent'), ready, 'callers share one start')
  assert.equal(w.agents.status('superagent').starting, true)
  await w.up()
  assert.deepEqual(Object.keys(await ready), ['port', 'token', 'generation'])
  assert.equal((await ready).port, 3090)
  assert.equal((await ready).token, 'tok_1')
  assert.equal(w.agents.running('superagent').token, 'tok_1')
  assert.equal(w.agents.status('superagent').running, true)

  const data = path.join(w.root, 'data', 'superagent')
  // Its folders: its home, its dsh folder and the ones the block names, each its own alone.
  for (const dir of ['', 'home', 'dsh', 'state', 'gh']) assert.equal(fs.statSync(path.join(data, dir)).mode & 0o777, 0o700, dir)
  const [setup, dsh] = w.spawned
  // The setup is the harness's own file, told what to link by the gate: the plugin's folder as it is installed, the harness's own bundle, and the settings with the folder's real place. A bundle that is not there is left out.
  assert.equal(setup.cmd, process.execPath)
  assert.deepEqual(setup.args, ['/the/setup.mjs'])
  assert.equal(setup.options.cwd, path.join(data, 'home'))
  assert.deepEqual(JSON.parse(setup.options.env.VERTEX_AGENT_PLAN), {
    id: 'superagent', seed: '/ship/profile.patch.yml',
    bundles: [{ dir: fs.realpathSync(path.join(w.pluginDir, 'superagent', 'bundle')), config: { stateDir: path.join(data, 'state'), workers: 1 } }, { dir: '/ship/llm-stream-retry' }],
  })
  assert.ok(w.lines.some((l) => /the bundle missing is left out/.test(l)))
  assert.equal(dsh.cmd, 'dsh')
  assert.deepEqual(dsh.args, ['--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', '3090', '--public-url', 'https://harness.example/', '--trusted-host', 'harness.example'])
  assert.equal(dsh.options.cwd, path.join(data, 'home', 'workspace'))
  assert.equal(dsh.options.detached, true)
  const key = w.agents.key('superagent')
  assert.match(key, /^[a-f0-9]{48}$/)
  assert.deepEqual(dsh.options.env, {
    PATH: '/bin', LITELLM_API_KEY: 'model-key', COMPUTE_FOR: 'superagent[bot]:199000:member',
    HOME: path.join(data, 'home'), DSH_HOME: path.join(data, 'dsh'), USER: 'h199000', LOGNAME: 'h199000', SHELL: '/bin/bash',
    HARNESS_USER: 'superagent', VERTEX_AGENT_ID: 'superagent',
    VERTEX_PUBLIC_ORIGIN: 'https://harness.example', VERTEX_GITHUB_URL: 'https://github.com', VERTEX_GITHUB_API_URL: 'https://api.github.com',
    VERTEX_ADMINS: 'ada,grace', SUPERAGENT_REPOSITORY: 'o/r',
    SUPERAGENT_STATE_DIR: path.join(data, 'state'), SUPERAGENT_GH_CONFIG_DIR: path.join(data, 'gh'), SUPERAGENT_API_KEY: key,
  })
  // Not root here (a test, a laptop): as the gate's own user, as a person's dsh there.
  assert.equal('uid' in dsh.options, false)
  // Another plugin's agent is refused: one user, one agent. The same one again changes nothing.
  assert.throws(() => w.agents.set('other', PLAN(w.pluginDir)), /^Error: The harness runs one agent, and it is the plugin superagent's$/)
  w.agents.set('superagent', PLAN(w.pluginDir, { port: 3099 }))
  assert.equal(w.agents.running('superagent').port, 3090)
  // The block goes off: its dsh ends, its model requests are given back, and nothing is known of it.
  w.agents.remove('superagent')
  assert.deepEqual(dsh.killed, ['SIGTERM'])
  await tick(30)
  assert.deepEqual(w.revoked, ['superagent[bot]'])
  assert.equal(w.agents.running('superagent'), null)
  assert.equal(w.agents.known('superagent'), false)
  assert.equal(w.dsh().length, 1, 'a dsh that was stopped is not started again')
  await assert.rejects(w.agents.ensure('superagent'), /No such agent runs/)
})

test('as root the account is made by the gate and every process of the agent runs under it', async (t) => {
  const made = []
  const chowned = []
  const chown = fs.chownSync, lchown = fs.lchownSync
  // Never the call that follows a link: only the folder itself changes hands.
  fs.chownSync = (file) => { throw new Error(`chown followed ${file}`) }
  fs.lchownSync = (file, uid, gid) => { chowned.push([path.basename(file), uid, gid]) }
  t.after(() => { fs.chownSync = chown; fs.lchownSync = lchown })
  const asAgent = []
  const w = world({ isRoot: true, spawnSync: (cmd, args, options = {}) => {
    if (cmd === 'mkdir') { asAgent.push([options.uid, options.gid, ...args]); return { status: 0, stderr: '' } }
    made.push([cmd, ...args]); return { status: cmd === 'getent' ? 2 : 0, stderr: '' }
  } })
  t.after(() => w.agents.stopAll())
  w.agents.set('superagent', PLAN(w.pluginDir))
  const ready = w.agents.ensure('superagent')
  await w.up()
  await ready
  const home = path.join(w.root, 'data', 'superagent', 'home')
  assert.deepEqual(made, [['getent', 'passwd', '199000'], ['groupadd', '-g', '199000', 'h199000'], ['useradd', '-M', '-N', '-u', '199000', '-g', '199000', '-d', home, '-s', '/bin/bash', '-c', 'harness superagent', 'h199000']])
  // The root folder is given to the agent by the gate. What is inside is the agent's to replace, by a link
  // too, so the gate makes those folders as the agent and changes the owner of none of them.
  const data = path.join(w.root, 'data', 'superagent')
  assert.deepEqual(chowned, [['superagent', 199000, 199000]])
  assert.deepEqual(asAgent, [[199000, 199000, '-p', '-m', '700', '--', home, path.join(data, 'dsh'), path.join(data, 'state'), path.join(data, 'gh')]])
  for (const child of w.spawned) assert.deepEqual([child.options.uid, child.options.gid], [199000, 199000], child.cmd)
})

test('an agent that is off is not started, one whose setup fails or that stops by itself comes back after a growing pause', async (t) => {
  // Off on the deployment: known, and never started, whatever asks.
  for (const value of ['off', '', undefined, '0', 'no']) {
    const off = world({ env: { SUPERAGENT: value } })
    off.agents.set('superagent', PLAN(off.pluginDir, { boot: true }))
    assert.equal(off.agents.enabled('superagent'), false, String(value))
    await assert.rejects(off.agents.ensure('superagent', { force: true }), /^Error: Superagent is off on this deployment \(SUPERAGENT\)\.$/)
    assert.equal(off.spawned.length, 0)
  }
  // Without "on" it runs whatever the deployment says.
  const always = world({ env: {} })
  t.after(() => always.agents.stopAll())
  always.agents.set('superagent', PLAN(always.pluginDir, { on: undefined }))
  assert.equal(always.agents.enabled('superagent'), true)

  const w = world({ setupExit: 3 })
  t.after(() => w.agents.stopAll())
  w.agents.set('superagent', PLAN(w.pluginDir))
  await assert.rejects(w.agents.ensure('superagent'), /^Error: profile setup for Superagent failed \(3\)$/)
  assert.equal(w.dsh().length, 0)
  assert.ok(w.agents.status('superagent').restartsAt)
  // While it waits, a page load starts nothing; an admin's Open does, now.
  await assert.rejects(w.agents.ensure('superagent'), /^Error: Superagent stopped; it restarts in \d+ s\.$/)
  w.state.setupExit = 0
  const forced = w.agents.ensure('superagent', { force: true })
  await w.up('tok_2')
  assert.equal((await forced).token, 'tok_2')
  assert.equal(w.agents.status('superagent').restartsAt, null)
  // It stops by itself: its model requests are given back, and it is started again by the gate.
  const before = w.revoked.length
  const first = w.dsh().at(-1)
  first.exitCode = 1
  first.emit('exit', 1, null)
  assert.equal(w.agents.running('superagent'), null)
  await tick()
  assert.equal(w.revoked.length, before + 1)
  assert.ok(w.agents.status('superagent').restartsAt)
  await tick(60)
  assert.equal(w.dsh().length, 2, 'started again by itself')
  // The gate stops: nothing is started from then on.
  w.agents.stopAll()
  assert.deepEqual(w.dsh().at(-1).killed, ['SIGTERM'])
  await tick(80)
  assert.equal(w.dsh().length, 2)
  assert.equal(w.agents.known('superagent'), false)
})

test('with "boot" the agent starts with the gate: always, or once a file of its own folders exists', async (t) => {
  const never = world()
  t.after(() => never.agents.stopAll())
  never.agents.set('superagent', PLAN(never.pluginDir, { boot: 'gh/hosts.yml' }))
  await tick()
  assert.equal(never.spawned.length, 0, 'its account is not signed in yet')

  const signed = world()
  t.after(() => signed.agents.stopAll())
  fs.mkdirSync(path.join(signed.root, 'data', 'superagent', 'gh'), { recursive: true })
  fs.writeFileSync(path.join(signed.root, 'data', 'superagent', 'gh', 'hosts.yml'), 'github.com:\n')
  signed.agents.set('superagent', PLAN(signed.pluginDir, { boot: 'gh/hosts.yml' }))
  await tick()
  assert.equal(signed.dsh().length, 1)

  const always = world()
  t.after(() => always.agents.stopAll())
  always.agents.set('superagent', PLAN(always.pluginDir, { boot: true }))
  await tick()
  assert.equal(always.dsh().length, 1)
})

test('a bundle folder that leads out of the plugin is not linked', async (t) => {
  const w = world()
  t.after(() => w.agents.stopAll())
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-outside-'))
  fs.symlinkSync(outside, path.join(w.pluginDir, 'leak'))
  w.agents.set('superagent', PLAN(w.pluginDir, { bundles: [{ dir: 'leak' }, { dir: 'superagent/bundle' }] }))
  w.agents.ensure('superagent').catch(() => {})
  await tick()
  assert.deepEqual(JSON.parse(w.spawned[0].options.env.VERTEX_AGENT_PLAN).bundles, [{ dir: fs.realpathSync(path.join(w.pluginDir, 'superagent', 'bundle')) }])
  assert.ok(w.lines.some((l) => /the bundle leak is left out: the bundle leak leads out of the plugin/.test(l)))
})

/** A profile as dsh lays it out, and the setup run on it as the gate runs it. */
function profile() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-setup-'))
  const web = path.join(root, 'dsh', 'profiles', 'web')
  fs.mkdirSync(web, { recursive: true })
  fs.mkdirSync(path.join(root, 'home'))
  fs.writeFileSync(path.join(web, 'package.json'), JSON.stringify({ name: 'web', dependencies: { kept: '1.0.0' }, dsh: { profile: { bundles: ['kept'] } } }))
  fs.writeFileSync(path.join(web, 'cordis.patch.yml'), '')
  fs.writeFileSync(path.join(root, 'seed.yml'), '- id: llm-pi-ai\n  config:\n    baseURL: @BASE_URL@\n    model: @MODEL@\n- id: plugin-manager\n  config:\n    pnpmCommand: pnpm\n')
  const bundle = (name, pkg) => { const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: pkg })); return dir }
  const run = (bundles, env = {}) => spawnSync(process.execPath, [SETUP], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path.join(root, 'home'), DSH_HOME: path.join(root, 'dsh'), VERTEX_AGENT_PLAN: JSON.stringify({ id: 'superagent', seed: path.join(root, 'seed.yml'), bundles }), ...env } })
  return { root, web, bundle, run, patch: () => fs.readFileSync(path.join(web, 'cordis.patch.yml'), 'utf8'), pkg: () => JSON.parse(fs.readFileSync(path.join(web, 'package.json'), 'utf8')) }
}

test('the profile setup seeds the model, links the listed bundles and writes a row\'s first settings once', () => {
  const p = profile()
  const own = p.bundle('own', 'dsh-superagent'), retry = p.bundle('retry', '@local/llm-stream-retry')
  const bundles = [{ dir: own, config: { stateDir: '/data/superagent/state', workers: 1, quiet: false } }, { dir: retry }, { dir: path.join(p.root, 'not-in-this-image') }]
  const first = p.run(bundles, { LITELLM_BASE_URL: 'http://litellm:4000/v1', LITELLM_MODEL: 'spark' })
  assert.equal(first.status, 0, first.stderr)
  assert.equal(p.patch(), '- id: llm-pi-ai\n  config:\n    baseURL: http://litellm:4000/v1\n    model: spark\n- id: plugin-manager\n  config:\n    pnpmCommand: pnpm\n# dsh-superagent: its first settings, from its plugin\'s part in the harness.\n- id: dsh-superagent\n  config:\n    stateDir: "/data/superagent/state"\n    workers: 1\n    quiet: false\n')
  assert.deepEqual(p.pkg(), { name: 'web', dependencies: { kept: '1.0.0', 'dsh-superagent': `link:${own}`, '@local/llm-stream-retry': `link:${retry}` }, dsh: { profile: { bundles: ['kept', 'dsh-superagent', '@local/llm-stream-retry'] } } })
  assert.equal(fs.readlinkSync(path.join(p.web, 'node_modules', 'dsh-superagent')), own)
  assert.equal(fs.readlinkSync(path.join(p.web, 'node_modules', '@local', 'llm-stream-retry')), retry)
  assert.match(first.stdout, /not-in-this-image is not a bundle of this image: left out/)
  assert.ok(fs.statSync(path.join(p.root, 'dsh', 'bin', 'pnpm')).mode & 0o100)
  assert.ok(fs.statSync(path.join(p.root, 'home', 'workspace')).isDirectory())
  // Again: nothing changes. What Settings wrote in a row since is never replaced, nor is the model.
  fs.writeFileSync(path.join(p.web, 'cordis.patch.yml'), p.patch().replace('workers: 1', 'workers: 4'))
  const kept = p.patch(), pkg = JSON.stringify(p.pkg())
  const again = p.run(bundles, { LITELLM_BASE_URL: 'http://other:4000/v1' })
  assert.equal(again.status, 0, again.stderr)
  assert.equal(p.patch(), kept)
  assert.equal(JSON.stringify(p.pkg()), pkg)
  assert.equal(again.stdout.includes('linked'), false)
  // A bundle that moved (an update of the plugin) is linked where it is now.
  const moved = p.bundle('moved', 'dsh-superagent')
  assert.equal(p.run([{ dir: moved, config: { stateDir: '/elsewhere' } }]).status, 0)
  assert.equal(fs.readlinkSync(path.join(p.web, 'node_modules', 'dsh-superagent')), moved)
  assert.equal(p.pkg().dependencies['dsh-superagent'], `link:${moved}`)
  assert.equal(p.patch(), kept)

  // A profile that already has the row as an older start wrote it (the Superagent's own setup.sh): left as it is.
  const old = profile()
  fs.writeFileSync(path.join(old.web, 'cordis.patch.yml'), '- id: llm-pi-ai\n- id: dsh-superagent\n  config:\n    stateDir: /data/superagent/state\n')
  assert.equal(old.run([{ dir: old.bundle('own', 'dsh-superagent'), config: { stateDir: '/new' } }]).status, 0)
  assert.equal(old.patch(), '- id: llm-pi-ai\n- id: dsh-superagent\n  config:\n    stateDir: /data/superagent/state\n')
  // Without a model route only the plugin manager's row is seeded, as for a person.
  const bare = profile()
  assert.equal(bare.run([]).status, 0)
  assert.equal(bare.patch(), '- id: plugin-manager\n  config:\n    pnpmCommand: pnpm\n')
})

test('a link the agent left in place of one of its folders, or of its root folder, hands it nothing', async (t) => {
  const chowned = []
  const chown = fs.chownSync, lchown = fs.lchownSync
  fs.chownSync = (file) => { chowned.push(['followed', file]) }
  fs.lchownSync = (file) => { chowned.push(['itself', file]) }
  t.after(() => { fs.chownSync = chown; fs.lchownSync = lchown })
  const w = world({ isRoot: true, spawnSync: (cmd) => ({ status: cmd === 'getent' ? 0 : 0, stderr: '' }) })
  t.after(() => w.agents.stopAll())
  // What the harness keeps for itself, and a link to it where the agent's "state" folder goes.
  const secret = path.join(w.root, 'auth')
  fs.mkdirSync(secret)
  const data = path.join(w.root, 'data', 'superagent')
  fs.mkdirSync(data, { recursive: true })
  fs.symlinkSync(secret, path.join(data, 'state'))
  w.agents.set('superagent', PLAN(w.pluginDir))
  const ready = w.agents.ensure('superagent')
  await w.up()
  await ready
  assert.deepEqual(chowned, [['itself', data]])
  w.agents.remove('superagent')
  await tick(30)
  // The root folder itself replaced by a link (only who holds the folder above it could): refused.
  fs.rmSync(data, { recursive: true })
  fs.symlinkSync(secret, data)
  chowned.length = 0
  w.agents.set('superagent', PLAN(w.pluginDir))
  await assert.rejects(w.agents.ensure('superagent'), /is not a folder: the agent is not started/)
  assert.deepEqual(chowned, [])
})

test('the first settings of a bundle go to the row the block names, when that is not its package name', () => {
  const p = profile()
  const retry = p.bundle('retry', '@local/llm-stream-retry')
  const out = p.run([{ dir: retry, row: 'llm-stream-retry', config: { maxRetries: 0 } }])
  assert.equal(out.status, 0, out.stderr)
  assert.match(p.patch(), /^- id: llm-stream-retry\n  config:\n    maxRetries: 0\n/m)
  assert.doesNotMatch(p.patch(), /^- id: @local\/llm-stream-retry$/m)
  // Once: a second start leaves the row as Settings has it since.
  const kept = p.patch()
  assert.equal(p.run([{ dir: retry, row: 'llm-stream-retry', config: { maxRetries: 5 } }]).status, 0)
  assert.equal(p.patch(), kept)
})

// A plan with "copies": the same agent, run once per name an admin adds.
const MANY = (dir, more = {}) => PLAN(dir, { copies: { max: 4, noun: 'repository' }, ...more })
/** Has the dsh of the copy that listens on `port` print its token, once its setup is over. */
async function upOn(w, port, token) {
  let child
  for (let i = 0; i < 400 && !(child = w.dsh().find((c) => c.args.includes(String(port)) && c.exitCode === null && !c.said)); i++) await tick(5)
  child.said = true
  child.stdout.write(`dsh: http://127.0.0.1:${port}/?token=${token}\n`); await tick()
  return child
}

test('the users of the copies are below the whole range of the plugins\' own programs, and are never the one agent\'s', () => {
  assert.deepEqual(AGENT_COPY_UIDS, { min: 189001, max: 189031 })
  // A number a program could ever have had may own what it left in its data folder: no copy gets one.
  assert.ok(AGENT_COPY_UIDS.max < 190000 && AGENT_COPY_UIDS.min > 1000)
  assert.ok(AGENT_UID < AGENT_COPY_UIDS.min || AGENT_UID > AGENT_COPY_UIDS.max)
  assert.deepEqual([...RESERVED_UIDS], [AGENT_UID])
  for (let i = 0; i < 20000; i++) { const uid = serviceUid(`plugin-${i}`); assert.ok(uid >= 190000 && uid <= 199999, String(uid)) }
})

test('two copies of an agent run side by side, each with its own folder, port, key and name, and one is removed without the other', async (t) => {
  const w = world()
  t.after(() => w.agents.stopAll())
  w.agents.set('superagent', MANY(w.pluginDir, { boot: true }))
  await tick()
  // No copy until an admin adds one, whatever "boot" says.
  assert.equal(w.spawned.length, 0)
  assert.deepEqual(w.agents.copies('superagent'), [])
  await assert.rejects(w.agents.ensure('superagent'), /No such agent runs/)
  assert.deepEqual(w.agents.status('superagent'), { enabled: true, running: false, starting: false, startedAt: null, restartsAt: null })
  w.agents.copy('superagent', { key: 'repo-a', port: 3090, uid: 189001 })
  w.agents.copy('superagent', { key: 'repo-b', port: 3091, uid: 189002 })
  // Known already: left as it is.
  w.agents.copy('superagent', { key: 'repo-a', port: 3095, uid: 189009 })
  assert.deepEqual(w.agents.copies('superagent'), ['repo-a', 'repo-b'])
  const a = await upOn(w, 3090, 'tok_a'), b = await upOn(w, 3091, 'tok_b')
  assert.deepEqual([w.agents.running('superagent', 'repo-a').port, w.agents.running('superagent', 'repo-a').token], [3090, 'tok_a'])
  assert.deepEqual([w.agents.running('superagent', 'repo-b').port, w.agents.running('superagent', 'repo-b').token], [3091, 'tok_b'])
  assert.equal(w.agents.running('superagent'), null)
  assert.equal((await w.agents.ensure('superagent', undefined, 'repo-b')).token, 'tok_b')

  const data = path.join(w.root, 'data', 'superagent')
  // The plugin's folder is the harness's: to go through, not to list. Each copy's is its own alone.
  assert.equal(fs.statSync(data).mode & 0o777, 0o711)
  for (const key of ['repo-a', 'repo-b']) for (const dir of ['', 'home', 'dsh', 'state', 'gh']) assert.equal(fs.statSync(path.join(data, key, dir)).mode & 0o777, 0o700, `${key}/${dir}`)
  assert.equal(fs.existsSync(path.join(data, 'home')), false)
  const keyA = w.agents.key('superagent', 'repo-a'), keyB = w.agents.key('superagent', 'repo-b')
  assert.match(keyA, /^[a-f0-9]{48}$/)
  assert.match(keyB, /^[a-f0-9]{48}$/)
  assert.notEqual(keyA, keyB)
  assert.equal(w.agents.key('superagent'), null)
  assert.deepEqual(a.args.slice(0, 8), ['--profile', 'web', '--no-open', '--host', '127.0.0.1', '--port', '3090', '--public-url'])
  assert.equal(a.options.cwd, path.join(data, 'repo-a', 'home', 'workspace'))
  assert.equal(b.options.cwd, path.join(data, 'repo-b', 'home', 'workspace'))
  const base = { PATH: '/bin', LITELLM_API_KEY: 'model-key', SHELL: '/bin/bash', VERTEX_AGENT_ID: 'superagent', VERTEX_PUBLIC_ORIGIN: 'https://harness.example', VERTEX_GITHUB_URL: 'https://github.com', VERTEX_GITHUB_API_URL: 'https://api.github.com', VERTEX_ADMINS: 'ada,grace', SUPERAGENT_REPOSITORY: 'o/r' }
  assert.deepEqual(a.options.env, {
    ...base, COMPUTE_FOR: 'superagent:repo-a[bot]:189001:member', HOME: path.join(data, 'repo-a', 'home'), DSH_HOME: path.join(data, 'repo-a', 'dsh'), USER: 'h189001', LOGNAME: 'h189001',
    HARNESS_USER: 'superagent:repo-a', VERTEX_AGENT_COPY: 'repo-a',
    SUPERAGENT_STATE_DIR: path.join(data, 'repo-a', 'state'), SUPERAGENT_GH_CONFIG_DIR: path.join(data, 'repo-a', 'gh'), SUPERAGENT_API_KEY: keyA,
  })
  assert.deepEqual(b.options.env, {
    ...base, COMPUTE_FOR: 'superagent:repo-b[bot]:189002:member', HOME: path.join(data, 'repo-b', 'home'), DSH_HOME: path.join(data, 'repo-b', 'dsh'), USER: 'h189002', LOGNAME: 'h189002',
    HARNESS_USER: 'superagent:repo-b', VERTEX_AGENT_COPY: 'repo-b',
    SUPERAGENT_STATE_DIR: path.join(data, 'repo-b', 'state'), SUPERAGENT_GH_CONFIG_DIR: path.join(data, 'repo-b', 'gh'), SUPERAGENT_API_KEY: keyB,
  })
  // The settings of a bundle name that copy's folder.
  const setups = w.spawned.filter((c) => c.cmd !== 'dsh')
  assert.deepEqual(setups.map((c) => JSON.parse(c.options.env.VERTEX_AGENT_PLAN).bundles[0].config.stateDir).sort(), [path.join(data, 'repo-a', 'state'), path.join(data, 'repo-b', 'state')])
  assert.ok(w.lines.includes('agent superagent:repo-a: started its dsh (uid 189001, port 3090)'))
  assert.ok(w.lines.includes('agent superagent:repo-b: started its dsh (uid 189002, port 3091)'))

  // What is not a copy is refused: a name, a port or a user out of what copies are given, or another copy's.
  for (const [copy, why] of [
    [{ key: '../auth', port: 3092, uid: 189003 }, /^Error: The name of a copy is lowercase letters, digits and dashes\.$/],
    [{ key: 'Repo', port: 3092, uid: 189003 }, /name of a copy/],
    [{ key: 'repo-c', port: 3080, uid: 189003 }, /^Error: The copy repo-c has no port an agent may listen on$/],
    [{ key: 'repo-c', port: 3101, uid: 189003 }, /no port an agent may listen on/],
    [{ key: 'repo-c', port: 3092, uid: 0 }, /^Error: The copy repo-c has no user of the ones kept for copies$/],
    [{ key: 'repo-c', port: 3092, uid: 199000 }, /no user of the ones kept for copies/],
    [{ key: 'repo-c', port: 3092, uid: 200001 }, /no user of the ones kept for copies/],
    [{ key: 'repo-c', port: 3091, uid: 189003 }, /^Error: The copy repo-c would listen on the port of the copy repo-b$/],
    [{ key: 'repo-c', port: 3092, uid: 189001 }, /^Error: The copy repo-c would run under the user of the copy repo-a$/],
  ]) assert.throws(() => w.agents.copy('superagent', copy), why, JSON.stringify(copy))
  assert.deepEqual(w.agents.copies('superagent'), ['repo-a', 'repo-b'])

  // One removed: its dsh ends and its model requests are given back; its folder stays, and the other runs on.
  fs.writeFileSync(path.join(data, 'repo-a', 'state', 'tickets.json'), '[]')
  w.agents.drop('superagent', 'repo-a')
  assert.deepEqual(a.killed, ['SIGTERM'])
  assert.deepEqual(b.killed, [])
  await tick(30)
  assert.deepEqual(w.revoked, ['superagent:repo-a[bot]'])
  assert.deepEqual(w.agents.copies('superagent'), ['repo-b'])
  assert.equal(w.agents.running('superagent', 'repo-a'), null)
  assert.equal(w.agents.running('superagent', 'repo-b').token, 'tok_b')
  await assert.rejects(w.agents.ensure('superagent', { force: true }, 'repo-a'), /No such agent runs/)
  assert.equal(fs.readFileSync(path.join(data, 'repo-a', 'state', 'tickets.json'), 'utf8'), '[]')
  assert.equal(w.dsh().length, 2, 'a copy that was removed is not started again')
  // Added again under its name: the folder it left is the one it gets.
  w.agents.copy('superagent', { key: 'repo-a', port: 3090, uid: 189001 })
  await upOn(w, 3090, 'tok_a2')
  assert.equal(w.agents.running('superagent', 'repo-a').token, 'tok_a2')
  assert.equal(fs.readFileSync(path.join(data, 'repo-a', 'state', 'tickets.json'), 'utf8'), '[]')
  // The block goes off: every copy ends.
  w.agents.remove('superagent')
  assert.deepEqual(w.dsh().map((c) => c.killed), [['SIGTERM'], ['SIGTERM'], ['SIGTERM']])
  assert.equal(w.agents.known('superagent'), false)
  assert.deepEqual(w.agents.copies('superagent'), [])
  // An agent without "copies" has none, and takes none.
  const one = world()
  t.after(() => one.agents.stopAll())
  one.agents.set('superagent', PLAN(one.pluginDir))
  assert.throws(() => one.agents.copy('superagent', { key: 'repo-a', port: 3091, uid: 189001 }), /^Error: No such agent has copies\.$/)
  assert.deepEqual(one.agents.copies('superagent'), [])
  one.agents.drop('superagent', 'repo-a')
  assert.equal(one.agents.known('superagent'), true)
})

test('"boot" is asked of each copy in its own folders, and the gate that stops ends every copy', async (t) => {
  const w = world()
  t.after(() => w.agents.stopAll())
  const data = path.join(w.root, 'data', 'superagent')
  fs.mkdirSync(path.join(data, 'repo-b', 'gh'), { recursive: true })
  fs.writeFileSync(path.join(data, 'repo-b', 'gh', 'hosts.yml'), 'github.com:\n')
  // The file of the one agent of an earlier block, right in the plugin's folder, starts no copy.
  fs.mkdirSync(path.join(data, 'gh'), { recursive: true })
  fs.writeFileSync(path.join(data, 'gh', 'hosts.yml'), 'github.com:\n')
  w.agents.set('superagent', MANY(w.pluginDir, { boot: 'gh/hosts.yml' }))
  w.agents.copy('superagent', { key: 'repo-a', port: 3090, uid: 189001 })
  w.agents.copy('superagent', { key: 'repo-b', port: 3091, uid: 189002 })
  await upOn(w, 3091, 'tok_b')
  assert.deepEqual(w.dsh().map((c) => c.args[6]), ['3091'])
  assert.equal(w.agents.status('superagent', 'repo-a').running, false)
  assert.equal(w.agents.status('superagent', 'repo-b').running, true)
  const opened = w.agents.ensure('superagent', { force: true }, 'repo-a')
  await upOn(w, 3090, 'tok_a')
  assert.equal((await opened).token, 'tok_a')
  w.agents.stopAll()
  assert.deepEqual(w.dsh().map((c) => c.killed), [['SIGTERM'], ['SIGTERM']])
  await tick(80)
  assert.equal(w.dsh().length, 2)
  // Off on the deployment: no copy is started, whatever asks.
  const off = world({ env: { SUPERAGENT: 'off' } })
  off.agents.set('superagent', MANY(off.pluginDir, { boot: true }))
  off.agents.copy('superagent', { key: 'repo-a', port: 3090, uid: 189001 })
  await assert.rejects(off.agents.ensure('superagent', { force: true }, 'repo-a'), /^Error: Superagent is off on this deployment \(SUPERAGENT\)\.$/)
  assert.equal(off.spawned.length, 0)
})

test('as root each copy has its own account and runs under it, and the plugin\'s folder is the harness\'s', async (t) => {
  const made = [], chowned = [], asAgent = []
  const chown = fs.chownSync, lchown = fs.lchownSync
  fs.chownSync = (file) => { throw new Error(`chown followed ${file}`) }
  fs.lchownSync = (file, uid, gid) => { chowned.push([path.basename(file), uid, gid]) }
  t.after(() => { fs.chownSync = chown; fs.lchownSync = lchown })
  const w = world({ isRoot: true, spawnSync: (cmd, args, options = {}) => {
    if (cmd === 'mkdir') { asAgent.push([options.uid, options.gid, ...args]); return { status: 0, stderr: '' } }
    made.push([cmd, ...args]); return { status: cmd === 'getent' ? 2 : 0, stderr: '' }
  } })
  t.after(() => w.agents.stopAll())
  w.agents.set('superagent', MANY(w.pluginDir))
  w.agents.copy('superagent', { key: 'repo-a', port: 3090, uid: 189001 })
  w.agents.copy('superagent', { key: 'repo-b', port: 3091, uid: 189002 })
  const data = path.join(w.root, 'data', 'superagent')
  const first = w.agents.ensure('superagent', undefined, 'repo-a')
  await upOn(w, 3090, 'tok_a')
  await first
  const second = w.agents.ensure('superagent', undefined, 'repo-b')
  await upOn(w, 3091, 'tok_b')
  await second
  assert.deepEqual(made, [
    ['getent', 'passwd', '189001'], ['groupadd', '-g', '189001', 'h189001'], ['useradd', '-M', '-N', '-u', '189001', '-g', '189001', '-d', path.join(data, 'repo-a', 'home'), '-s', '/bin/bash', '-c', 'harness superagent repo-a', 'h189001'],
    ['getent', 'passwd', '189002'], ['groupadd', '-g', '189002', 'h189002'], ['useradd', '-M', '-N', '-u', '189002', '-g', '189002', '-d', path.join(data, 'repo-b', 'home'), '-s', '/bin/bash', '-c', 'harness superagent repo-b', 'h189002'],
  ])
  // Root gives the plugin's folder to itself and each copy's folder to that copy, and nothing else: what is
  // inside a copy's folder is made as that copy.
  assert.deepEqual(chowned, [['superagent', 0, 0], ['repo-a', 189001, 189001], ['superagent', 0, 0], ['repo-b', 189002, 189002]])
  assert.deepEqual(asAgent, [
    [189001, 189001, '-p', '-m', '700', '--', ...['home', 'dsh', 'state', 'gh'].map((d) => path.join(data, 'repo-a', d))],
    [189002, 189002, '-p', '-m', '700', '--', ...['home', 'dsh', 'state', 'gh'].map((d) => path.join(data, 'repo-b', d))],
  ])
  for (const child of w.spawned) {
    const uid = child.options.env.VERTEX_AGENT_COPY === 'repo-a' ? 189001 : 189002
    assert.deepEqual([child.options.uid, child.options.gid], [uid, uid], `${child.cmd} of ${child.options.env.VERTEX_AGENT_COPY}`)
  }
  assert.equal(w.spawned.length, 4)
})

test('a link where a copy\'s folder goes, inside it, or in place of the plugin\'s folder hands no copy anything of another\'s or of the harness\'s', async (t) => {
  const chowned = []
  const chown = fs.chownSync, lchown = fs.lchownSync
  fs.chownSync = (file) => { chowned.push(['followed', file]) }
  fs.lchownSync = (file, uid) => { chowned.push(['itself', file, uid]) }
  t.after(() => { fs.chownSync = chown; fs.lchownSync = lchown })
  const mkdirs = []
  const w = world({ isRoot: true, spawnSync: (cmd, args, options = {}) => { if (cmd === 'mkdir') mkdirs.push([options.uid, ...args.slice(4)]); return { status: 0, stderr: '' } } })
  t.after(() => w.agents.stopAll())
  const secret = path.join(w.root, 'auth')
  fs.mkdirSync(secret)
  const data = path.join(w.root, 'data', 'superagent')
  fs.mkdirSync(path.join(data, 'repo-a', 'state'), { recursive: true })
  // Left by the one agent of an earlier block, which owned the plugin's folder then: a link where the copy
  // repo-b will go, to the folder of the copy repo-a, and one to the harness's own where repo-c will go.
  fs.symlinkSync(path.join(data, 'repo-a'), path.join(data, 'repo-b'))
  fs.symlinkSync(secret, path.join(data, 'repo-c'))
  // And inside the copy repo-d, which is its own to fill: links out of it, to another copy's and to the harness's.
  fs.mkdirSync(path.join(data, 'repo-d'))
  fs.symlinkSync(path.join(data, 'repo-a', 'state'), path.join(data, 'repo-d', 'state'))
  fs.symlinkSync(secret, path.join(data, 'repo-d', 'gh'))
  w.agents.set('superagent', MANY(w.pluginDir))
  for (const [i, key] of ['repo-a', 'repo-b', 'repo-c', 'repo-d'].entries()) w.agents.copy('superagent', { key, port: 3090 + i, uid: 189001 + i })
  for (const key of ['repo-b', 'repo-c']) {
    chowned.length = 0
    await assert.rejects(w.agents.ensure('superagent', undefined, key), /is not a folder: the agent is not started/, key)
    // Only the plugin's folder itself changed hands, to the harness: nothing a link leads to.
    assert.deepEqual(chowned, [['itself', data, 0]], key)
  }
  assert.equal(w.spawned.length, 0)
  assert.deepEqual(mkdirs, [])
  chowned.length = 0
  const ready = w.agents.ensure('superagent', undefined, 'repo-d')
  await upOn(w, 3093, 'tok_d')
  await ready
  // The copy's own folder is given to it; what is inside is made as that copy, which the kernel keeps out of the rest.
  // The refused copies repo-b and repo-c are tried again after their pause (20 to 40 ms here), which on a loaded
  // machine falls inside this wait: each such try gives the plugin's folder to the harness again, and nothing else.
  assert.deepEqual(chowned.filter((entry) => !(entry[1] === data && entry[2] === 0)), [['itself', path.join(data, 'repo-d'), 189004]])
  assert.deepEqual(chowned[0], ['itself', data, 0])
  assert.ok(chowned.every((entry) => entry[0] === 'itself'), 'no link is followed')
  assert.deepEqual(mkdirs, [[189004, ...['home', 'dsh', 'state', 'gh'].map((d) => path.join(data, 'repo-d', d))]])
  // The plugin's folder itself replaced by a link (only who holds the data volume could): refused, and nothing changes hands.
  const other = world({ isRoot: true, spawnSync: () => ({ status: 0, stderr: '' }) })
  t.after(() => other.agents.stopAll())
  fs.mkdirSync(path.join(other.root, 'data'))
  fs.symlinkSync(secret, path.join(other.root, 'data', 'superagent'))
  other.agents.set('superagent', MANY(other.pluginDir))
  other.agents.copy('superagent', { key: 'repo-a', port: 3090, uid: 189001 })
  chowned.length = 0
  await assert.rejects(other.agents.ensure('superagent', undefined, 'repo-a'), /is not a folder: the agent is not started/)
  assert.deepEqual(chowned, [])
  assert.deepEqual(fs.readdirSync(secret), [])
})
