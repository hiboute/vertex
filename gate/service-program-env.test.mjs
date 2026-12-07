// What a plugin's own program is given of the deployment and told of the harness, beside its own
// address and key (gate/services.mjs): the variables its plugin.json declares for the program alone
// ("env.program"), which no dsh gets, and three facts of the harness that hold no secret.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readDeclared, validateBlock } from './declared-gate.mjs'
import { createPluginSet, envFor, readManifest } from './plugins.mjs'
import { createServices, harnessFacts } from './services.mjs'

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vprogram-env-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
function fakeSpawn() {
  const calls = []
  const spawn = (cmd, args, opts) => {
    const child = Object.assign(new EventEmitter(), { pid: 1000 + calls.length, stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { return true } })
    calls.push({ cmd, args, opts, child })
    return child
  }
  return { spawn, last: () => calls.at(-1) }
}
const BLOCK = (service = {}, more = {}) => ({
  schema: 1, audience: 'admins', ...more,
  service: { name: 'Forge worker', entry: 'service.mjs', ...service },
  proxy: [{ at: '/api/forge-panel', name: 'Forge worker', target: { service: true }, attest: { claims: ['login'] }, maxBody: 1024 }],
})
/** A plugin on disk, as the gate reads it: its plugin.json and one bundle with the block. */
function plugin(root, id, manifest, block) {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'forge-panel'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, bundles: ['forge-panel'], ...manifest }))
  fs.writeFileSync(path.join(dir, 'forge-panel', 'package.json'), JSON.stringify({ name: '@local/forge-panel', vertex: block }))
  return readManifest(dir)
}

test('"env.program" in a plugin.json: names the plugin\'s own program may be given, read as the other lists, and empty when left out', (t) => {
  const root = temp(t)
  const forge = plugin(root, 'forge', { env: { admins: ['FORGE_ADMIN'], everyone: ['FORGE_ALL'], program: ['FORGE_ROUTE', 'FORGE_KEY'] }, secrets: ['FORGE_KEY'] }, BLOCK())
  assert.deepEqual(forge.env, { admins: ['FORGE_ADMIN'], everyone: ['FORGE_ALL'], program: ['FORGE_ROUTE', 'FORGE_KEY'] })
  assert.deepEqual(plugin(root, 'plain', {}, BLOCK()).env, { admins: [], everyone: [], program: [] })
  assert.deepEqual(plugin(root, 'old', { env: { admins: ['A'] } }, BLOCK()).env, { admins: ['A'], everyone: [], program: [] })
  for (const [id, program] of [['notalist', 'FORGE_ROUTE'], ['lower', ['forge_route']], ['number', [3]], ['object', { FORGE_ROUTE: true }]]) {
    assert.throws(() => plugin(root, id, { env: { program } }, BLOCK()), /"env.program" must be a list of names/, id)
  }
})

test('a variable of "env.program" is handed to no dsh, an admin\'s or a member\'s, and is a secret only when "secrets" says so', (t) => {
  const root = temp(t)
  const forge = plugin(root, 'forge', { env: { admins: ['FORGE_ADMIN'], everyone: ['FORGE_ALL'], program: ['FORGE_ROUTE', 'FORGE_KEY'] }, secrets: ['FORGE_KEY'] }, BLOCK())
  const env = { FORGE_ADMIN: 'a', FORGE_ALL: 'e', FORGE_ROUTE: 'http://forge.internal:9', FORGE_KEY: 'k' }
  assert.deepEqual(envFor([forge], { role: 'admin' }, env), { FORGE_ADMIN: 'a', FORGE_ALL: 'e' })
  assert.deepEqual(envFor([forge], { role: 'member' }, env), { FORGE_ALL: 'e' })
  const set = createPluginSet([{ manifest: forge, part: {} }])
  assert.deepEqual(set.secrets(), ['FORGE_KEY'])
  // Declared for the program and for a dsh at once: the dsh gets it for that reason, as before.
  const both = plugin(root, 'both', { env: { everyone: ['FORGE_ROUTE'], program: ['FORGE_ROUTE'] } }, BLOCK())
  assert.deepEqual(envFor([both], { role: 'member' }, env), { FORGE_ROUTE: 'http://forge.internal:9' })
})

test('a block may name a variable of "env.program" in "service".env and in "requires", and no variable the plugin.json does not declare', (t) => {
  const root = temp(t)
  const block = BLOCK({ env: ['FORGE_ROUTE', 'FORGE_KEY'] }, { requires: ['FORGE_ROUTE'] })
  const found = readDeclared(plugin(root, 'forge', { env: { program: ['FORGE_ROUTE', 'FORGE_KEY'] } }, block))
  assert.equal(found.error, undefined)
  assert.deepEqual([found.spec.requires, found.spec.service.env], [['FORGE_ROUTE'], ['FORGE_ROUTE', 'FORGE_KEY']])
  // The same block where the plugin.json declares nothing for the program, or the names for a dsh only as before.
  assert.equal(readDeclared(plugin(root, 'none', {}, block)).error, 'a name in "requires" names FORGE_ROUTE, which the plugin\'s plugin.json does not declare (env or secrets)')
  assert.equal(readDeclared(plugin(root, 'half', { env: { program: ['FORGE_ROUTE'] } }, block)).error, 'a name in "service".env names FORGE_KEY, which the plugin\'s plugin.json does not declare (env or secrets)')
  assert.equal(readDeclared(plugin(root, 'dsh', { env: { admins: ['FORGE_ROUTE', 'FORGE_KEY'] } }, block)).error, undefined)
  // A block that names no such variable is what it was: the same checked spec, with or without the list.
  assert.deepEqual(readDeclared(plugin(root, 'same', { env: { program: ['FORGE_ROUTE'] } }, BLOCK())), readDeclared(plugin(root, 'same2', {}, BLOCK())))
})

test('a variable of the harness itself is refused in a block all the same, wherever the plugin.json declares it', (t) => {
  const root = temp(t)
  for (const name of ['GITHUB_APP_PRIVATE_KEY', 'LITELLM_MASTER_KEY', 'LITELLM_MODEL', 'VERTEX_MODEL', 'VERTEX_GITHUB_URL', 'SESSION_SECRET', 'HARNESS_ADMINS', 'AUTH_DIR', 'PATH', 'NODE_OPTIONS']) {
    const manifest = plugin(root, `p-${name.toLowerCase().replaceAll('_', '-')}`, { env: { program: [name] } }, BLOCK({ env: [name] }))
    assert.equal(readDeclared(manifest).error, `a name in "service".env names ${name}, a variable of the harness itself`)
    assert.throws(() => validateBlock(BLOCK({}, { requires: [name] }), { declaredEnv: [name] }), new RegExp(`^Error: a name in "requires" names ${name}, a variable of the harness itself$`))
  }
})

test('harnessFacts: the GitHub of the harness and the name of its default model, and nothing that could carry a secret', () => {
  assert.deepEqual(harnessFacts({ githubUrl: 'https://github.com', githubApiUrl: 'https://api.github.com', model: 'spark' }), { VERTEX_GITHUB_URL: 'https://github.com', VERTEX_GITHUB_API_URL: 'https://api.github.com', VERTEX_MODEL: 'spark' })
  // A GitHub Enterprise, its API under a path; the local stand-in of the tests; a model named as a route names it.
  assert.deepEqual(harnessFacts({ githubUrl: 'https://git.example.com/', githubApiUrl: 'https://git.example.com/api/v3/', model: 'deepseek/deepseek-chat:v3.1' }), { VERTEX_GITHUB_URL: 'https://git.example.com', VERTEX_GITHUB_API_URL: 'https://git.example.com/api/v3', VERTEX_MODEL: 'deepseek/deepseek-chat:v3.1' })
  assert.deepEqual(harnessFacts({ githubUrl: 'http://127.0.0.1:4010', githubApiUrl: 'http://127.0.0.1:4010' }), { VERTEX_GITHUB_URL: 'http://127.0.0.1:4010', VERTEX_GITHUB_API_URL: 'http://127.0.0.1:4010' })
  assert.deepEqual(harnessFacts(), {})
  assert.deepEqual(harnessFacts({}), {})
  // An address that carries a user, a password, a query or a fragment, or is no http address, is not handed on.
  for (const bad of ['https://user:pass@git.example.com', 'https://token@git.example.com', 'https://git.example.com/?access_token=abc', 'https://git.example.com/#key', 'ftp://git.example.com', 'file:///etc/passwd', 'git.example.com', '', null, undefined, 7, `https://git.example.com/${'a'.repeat(400)}`]) {
    assert.deepEqual(harnessFacts({ githubUrl: bad, githubApiUrl: bad, model: 'spark' }), { VERTEX_MODEL: 'spark' }, String(bad))
  }
  // A model name that is not a plain name: an address with a key in it, a name with a space, a header.
  for (const bad of ['https://key@models.example.com/v1', 'https://models.example.com/v1', 'http://litellm:4000', 'key@spark', 'spark?key=abc', 'sk live', 'spark\nx-api-key: abc', '', '-spark', 'a'.repeat(121), null, undefined, 7, ['spark']]) {
    assert.deepEqual(harnessFacts({ githubUrl: 'https://github.com', model: bad }), { VERTEX_GITHUB_URL: 'https://github.com' }, String(bad))
  }
})

test('every program is told the three, beside what its block lists; one left out is said once in the log; none of the gate\'s own variables comes with them', (t) => {
  const dir = path.join(temp(t), 'run')
  const env = { PATH: '/usr/bin', TZ: 'UTC', FORGE_ROUTE: 'http://forge.internal:9', FORGE_OTHER: 'no', GITHUB_URL: 'https://github.com', GITHUB_APP_PRIVATE_KEY: 'pem', LITELLM_MODEL: 'spark', LITELLM_MASTER_KEY: 'sk-master', LITELLM_URL: 'http://litellm:4000', SESSION_SECRET: 's' }
  const ok = { entry: 'service.mjs', cwd: '/p' }
  const facts = { githubUrl: 'https://github.com', githubApiUrl: 'https://api.github.com', model: 'spark' }
  {
    const { spawn, last } = fakeSpawn(), logged = []
    const services = createServices({ spawn, env, dir, isRoot: false, publicOrigin: 'https://harness.example', facts, log: (l) => logged.push(l) })
    services.start('forge', { ...ok, env: ['FORGE_ROUTE'] })
    const given = last().opts.env
    assert.deepEqual(Object.keys(given).sort(), ['FORGE_ROUTE', 'PATH', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_GITHUB_API_URL', 'VERTEX_GITHUB_URL', 'VERTEX_MODEL', 'VERTEX_PUBLIC_ORIGIN', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
    assert.deepEqual([given.FORGE_ROUTE, given.VERTEX_GITHUB_URL, given.VERTEX_GITHUB_API_URL, given.VERTEX_MODEL], ['http://forge.internal:9', 'https://github.com', 'https://api.github.com', 'spark'])
    // No value of the gate's own is anywhere in what the program is given.
    for (const secret of ['pem', 'sk-master', 'http://litellm:4000']) assert.equal(Object.values(given).includes(secret), false, secret)
    // A program that lists nothing is told the same three.
    services.start('plain', ok)
    assert.deepEqual(Object.keys(last().opts.env).sort(), ['PATH', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_GITHUB_API_URL', 'VERTEX_GITHUB_URL', 'VERTEX_MODEL', 'VERTEX_PUBLIC_ORIGIN', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
    assert.deepEqual(logged.filter((l) => /is not told/.test(l)), [])
  }
  {
    // One that could carry a secret is left out, the others are told, and the log says which and why, without its value.
    const { spawn, last } = fakeSpawn(), logged = []
    const services = createServices({ spawn, env, dir, isRoot: false, facts: { ...facts, githubApiUrl: 'https://x-token:hunter2@git.example.com/api/v3', model: 'spark key=abc' }, log: (l) => logged.push(l) })
    services.start('forge', ok)
    assert.deepEqual(Object.keys(last().opts.env).sort(), ['PATH', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_GITHUB_URL', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
    assert.deepEqual(logged.filter((l) => /is not told/.test(l)), [
      'services: VERTEX_GITHUB_API_URL is not told to the plugins\' programs: its value is not a plain address',
      'services: VERTEX_MODEL is not told to the plugins\' programs: its value is not a plain name',
    ])
    assert.equal(logged.some((l) => /hunter2|key=abc/.test(l)), false)
  }
  {
    // Without `facts` (a caller that is not the gate), nothing is told and nothing is logged.
    const { spawn, last } = fakeSpawn(), logged = []
    createServices({ spawn, env, dir, isRoot: false, log: (l) => logged.push(l) }).start('forge', ok)
    assert.deepEqual(Object.keys(last().opts.env).sort(), ['PATH', 'TZ', 'VERTEX_ATTEST_KEY', 'VERTEX_SERVICE_ID', 'VERTEX_SERVICE_SOCKET'])
    assert.deepEqual(logged.filter((l) => /is not told/.test(l)), [])
  }
})
