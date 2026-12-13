// gate/plugin-shared.mjs: plugins installed once for everyone, linked into every profile.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPluginShared, readShared, shareProblem, isSharedLink } from './plugin-shared.mjs'
import { createPluginVersions, sameCopy } from './plugin-versions.mjs'
import { installRoadmap } from '../install-roadmap.mjs'

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-shared-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

const SHA1 = '1806499db6381080842972ef0e2984333f1a5363'
const SHA2 = '2806499db6381080842972ef0e2984333f1a5363'
const spec = (sha = SHA1) => `github:hiboute/vertex-plugins#${sha}&path:/plugins/train/train`
const manifest = (version = '1.1.0', extra = {}) => ({ name: '@local/train', version, description: 'Train', dsh: { client: {} }, peerDependencies: { '@deepseek-ai/schemastery': '*', '@local/vertex-kit': '*' }, ...extra })

function world(t) {
  const root = tmp(t)
  const admin = path.join(root, 'admin')
  const install = (sha, version, extra) => {
    write(path.join(admin, 'package.json'), { dependencies: { '@local/train': spec(sha) }, dsh: { profile: { bundles: ['@local/train'] } } })
    write(path.join(admin, 'node_modules/@local/train/package.json'), manifest(version, extra))
    write(path.join(admin, 'node_modules/@local/train/index.js'), `export const v = '${version}'\n`)
    write(path.join(admin, 'node_modules/@local/train/node_modules/x/index.js'), '// never copied')
    write(path.join(admin, 'node_modules/@local/train/bin/run.sh'), '#!/bin/sh\necho ok\n')
    fs.chmodSync(path.join(admin, 'node_modules/@local/train/bin/run.sh'), 0o755)
  }
  install(SHA1, '1.1.0')
  const kit = path.join(root, 'kit')
  write(path.join(kit, 'package.json'), { name: '@local/vertex-kit', version: '1.0.0' })
  const dir = path.join(root, 'copies/shared')
  const shared = createPluginShared({ dir, kitDir: kit })
  const versions = createPluginVersions({ file: path.join(root, 'plugin-versions.json'), shared })
  const image = path.join(root, 'image')
  write(path.join(image, 'roadmap-bundles.json'), [])
  fs.mkdirSync(path.join(image, 'plugins'), { recursive: true })
  const member = (name, deps = {}) => { const p = path.join(root, name); write(path.join(p, 'package.json'), { dependencies: deps, dsh: { profile: { bundles: Object.keys(deps) } } }); return p }
  const link = (profile) => installRoadmap(profile, image, path.join(image, 'plugins'), null, dir)
  const installed = (name) => { const p = versions.installedIn(admin).find((x) => x.name === name); return p ? { spec: p.spec, directory: path.join(admin, 'node_modules', ...name.split('/')) } : null }
  const sync = (people = ['bob']) => shared.sync(versions.current().plugins, installed, sameCopy, people)
  return { root, admin, install, dir, shared, versions, member, link, sync }
}

test('shareProblem: only the kit and dsh packages may come from outside the package', () => {
  assert.equal(shareProblem(manifest()), null)
  assert.equal(shareProblem(manifest('1', { dependencies: { '@local/vertex-kit': '*' } })), null)
  assert.match(shareProblem(manifest('1', { dependencies: { leftpad: '1' } })), /depends on leftpad/)
  assert.match(shareProblem(manifest('1', { peerDependencies: { react: '*' } })), /needs react/)
  assert.match(shareProblem(manifest('1', { optionalDependencies: { fsevents: '2' } })), /depends on fsevents/)
})

test('an everyone plugin is copied once from the admin profile, readable by all, with the kit beside it', (t) => {
  const w = world(t)
  w.versions.set(w.admin, { '@local/train': 'everyone' }, 'alice')
  const out = w.sync()
  assert.deepEqual([out.changed, out.shared, out.skipped], [true, ['@local/train'], []])
  const { folder } = readShared(w.dir).plugins['@local/train']
  const copy = path.join(w.dir, folder)
  assert.deepEqual(fs.readdirSync(copy).sort(), ['bin', 'index.js', 'package.json'])
  assert.equal(fs.statSync(path.join(copy, 'index.js')).mode & 0o777, 0o644)
  assert.equal(fs.statSync(path.join(copy, 'bin/run.sh')).mode & 0o777, 0o755)
  assert.equal(fs.statSync(copy).mode & 0o777, 0o755)
  assert.equal(fs.realpathSync(path.join(w.dir, 'node_modules/@local/vertex-kit')), fs.realpathSync(path.join(w.root, 'kit')))
  assert.equal(w.sync().changed, false)
  // "Your version, for people who have it" is never shared.
  w.versions.set(w.admin, { '@local/train': 'same' }, 'alice')
  assert.deepEqual(w.sync().shared, [])
})

test('a plugin that cannot be shared, or an admin version that moved on, stays installed per profile', (t) => {
  const w = world(t)
  w.install(SHA1, '1.1.0', { dependencies: { leftpad: '1' } })
  w.versions.set(w.admin, { '@local/train': 'everyone' }, 'alice')
  assert.match(w.sync().skipped[0].why, /depends on leftpad/)
  const bob = w.member('bob')
  assert.deepEqual(w.versions.planFor(bob, 'bob').map((s) => s.action), ['install'])
})

test('install-roadmap links the shared copy, follows an update, and leaves an own install to the gate', (t) => {
  const w = world(t)
  w.versions.set(w.admin, { '@local/train': 'everyone' }, 'alice')
  w.sync()
  const bob = w.member('bob')
  assert.deepEqual(w.versions.planFor(bob, 'bob').map((s) => [s.action, s.install]), [['install', `link:${path.join(w.dir, readShared(w.dir).plugins['@local/train'].folder)}`]])
  assert.deepEqual(w.link(bob), ['@local/train'])
  const spec1 = read(path.join(bob, 'package.json')).dependencies['@local/train']
  assert.ok(isSharedLink(spec1, '@local/train', bob, w.dir))
  assert.deepEqual(w.versions.planFor(bob, 'bob'), [])
  // The admin updates and applies: one new copy, every link follows, the old copy goes.
  w.install(SHA2, '1.2.0')
  w.versions.set(w.admin, { '@local/train': 'everyone' }, 'alice')
  w.sync()
  w.link(bob)
  w.shared.tidy()
  assert.equal(read(path.join(bob, 'node_modules/@local/train/package.json')).version, '1.2.0')
  assert.equal(fs.readdirSync(w.dir).filter((n) => n.startsWith('local-train-')).length, 1)
  // A person who installed it themselves keeps their copy until the gate swaps it.
  const carol = w.member('carol', { '@local/train': spec(SHA1) })
  w.link(carol)
  assert.equal(read(path.join(carol, 'package.json')).dependencies['@local/train'], spec(SHA1))
  const current = `link:${path.join(w.dir, readShared(w.dir).plugins['@local/train'].folder)}`
  assert.deepEqual(w.versions.planFor(carol, 'carol').map((s) => [s.action, s.from, s.install]), [['share', spec(SHA1), current]])
  // A profile still on an older shared folder moves to the current one.
  const erin = w.member('erin', { '@local/train': `link:${path.join(w.dir, 'local-train-0000000000000000')}` })
  assert.deepEqual(w.versions.planFor(erin, 'erin').map((s) => [s.action, s.install]), [['share', current]])
})

test('stopped sharing: people keep the link until their own copy is installed, then the copy goes', (t) => {
  const w = world(t)
  w.versions.set(w.admin, { '@local/train': 'everyone' }, 'alice')
  w.sync()
  const bob = w.member('bob'), dave = w.member('dave')
  w.link(bob)
  w.versions.set(w.admin, { '@local/train': null }, 'alice')
  w.sync(['bob', 'dave'])
  assert.deepEqual(readShared(w.dir).released['@local/train'].pending, ['bob', 'dave'])
  // A dsh start in between keeps the link.
  w.link(bob)
  assert.ok(read(path.join(bob, 'package.json')).dependencies['@local/train'].startsWith('link:'))
  w.shared.tidy()
  assert.equal(fs.readdirSync(w.dir).filter((n) => n.startsWith('local-train-')).length, 1)
  // Dave never had it: nothing to receive. Bob receives the admin version in his own profile.
  assert.deepEqual(w.versions.planFor(dave, 'dave'), [])
  const [step] = w.versions.planFor(bob, 'bob')
  assert.deepEqual([step.action, step.spec, step.login], ['release', spec(SHA1), 'bob'])
  w.shared.handedOver('@local/train', 'bob')
  assert.equal(readShared(w.dir).released['@local/train'], undefined)
  w.link(bob)
  assert.equal(read(path.join(bob, 'package.json')).dependencies['@local/train'], undefined)
  w.shared.tidy()
  assert.equal(fs.readdirSync(w.dir).filter((n) => n.startsWith('local-train-')).length, 0)
})

test('carryOut: an own copy gives way to the shared link through dsh, and comes back when it fails', async (t) => {
  const w = world(t)
  const calls = []
  let fail = false
  const call = async (method, args) => { calls.push([method, args.name ?? args.spec, args.options?.enabled]); if (method === 'listBundles') return [{ name: '@local/train', enabled: false }]; return fail && String(args.spec).startsWith('link:') ? { application: 'failed', error: { diagnostic: 'boom' } } : { application: 'applied' } }
  const step = { name: '@local/train', action: 'share', spec: spec(), install: 'link:/shared/train-x', version: '1.1.0', from: spec(SHA2) }
  let out = await w.versions.carryOut([step], call)
  assert.deepEqual(out, { done: [{ name: '@local/train', version: '1.1.0' }], failed: [] })
  assert.deepEqual(calls.slice(1), [['removeBundle', '@local/train', undefined], ['installBundle', 'link:/shared/train-x', false]])
  calls.length = 0
  fail = true
  out = await w.versions.carryOut([step], call)
  assert.equal(out.failed[0].why, 'boom')
  assert.deepEqual(calls.slice(1), [['removeBundle', '@local/train', undefined], ['installBundle', 'link:/shared/train-x', false], ['installBundle', spec(SHA2), false]])
})
