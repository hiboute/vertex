// gate/plugin-merges.mjs: the separate bundles a person installed become the one bundle that replaced them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MERGES, REPLACED, planFor, findTarget, carryOut, createPendingMerges, settledPending } from './plugin-merges.mjs'
import { createPluginVersions } from './plugin-versions.mjs'

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-merges-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }

const REPO = 'hiboute/vertex-plugins-public'
const OLD = '0035a89aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const NEW = '9fffb7e67aa52ac1fd3af35c9616e39888947005'
const part = (dir, bundle) => `git+https://github.com/${REPO}.git#${OLD}&path:/plugins/${dir}/${bundle}`
const whole = (dir) => `git+https://github.com/${REPO}.git#${NEW}&path:/plugins/${dir}`
const INDEX = 'git+https://github.com/hiboute/vertex-plugins-public.git?ref=market'

function profile(root, deps) {
  const dir = path.join(root, 'web')
  write(path.join(dir, 'package.json'), { dependencies: deps, dsh: { profile: { bundles: Object.keys(deps) } } })
  return dir
}

/** A dsh that answers the plugin market and manager calls, and records the manager calls. */
function fakeDsh({ listed = [], entries = { '@local/projects': whole('projects'), '@local/runners': whole('runners'), '@local/chat': whole('chat') }, fail = {} } = {}) {
  const calls = []
  const market = async (method, args) => {
    if (method === 'listIndexes') return [{ url: 'https://elsewhere.test/index.json' }, { url: INDEX }]
    if (method === 'search') {
      // Another index lists the same name from another repository; it comes second.
      if (args.url !== INDEX) return { entries: [{ name: args.query.text, defaultVersion: '9.0.0', versions: [{ version: '9.0.0', install: { spec: `git+https://github.com/someone/fork.git#${NEW}&path:/x` } }] }] }
      const spec = entries[args.query.text]
      return { entries: spec ? [{ name: args.query.text, defaultVersion: '2.0.0', versions: [{ version: '2.0.0', install: { spec } }] }] : [] }
    }
    throw new Error(`no ${method}`)
  }
  const manager = async (method, args) => {
    calls.push([method, args.name ?? args.spec, args.options?.enabled])
    if (method === 'listBundles') return listed
    const failure = fail[`${method} ${args.name ?? args.spec}`]
    if (failure) return { application: 'failed', error: { diagnostic: failure } }
    return { application: 'applied' }
  }
  return { calls, market, manager }
}

test('every replaced bundle names the one that replaced it', () => {
  assert.equal(REPLACED.get('@local/lean-preset'), '@local/projects')
  assert.equal(REPLACED.get('@local/runtime-tools'), '@local/runners')
  assert.equal(REPLACED.get('@local/llm-stream-retry'), '@local/chat')
  assert.equal(REPLACED.size, MERGES.reduce((n, m) => n + m.from.length, 0))
  // Coder dev box, Artifacts and the others stay as they are.
  for (const name of ['@local/coder-devbox', '@local/artifacts', '@local/git-pr-status', '@local/mcp-connectors', '@local/automations']) assert.ok(!REPLACED.has(name))
})

test('planFor: one step per group with a part installed; links and profiles without parts are left alone', (t) => {
  const root = tmp(t)
  const dir = profile(root, {
    '@local/project-memory': part('projects', 'project-memory'),
    '@local/lean-preset': part('projects', 'lean-preset'),
    '@local/llm-stream-retry': part('llm-stream-retry', 'llm-stream-retry'),
    '@local/environments': 'link:/opt/harness/plugins/runners/environments',
    '@local/coder-devbox': part('coder', 'coder-devbox'),
  })
  assert.deepEqual(planFor(dir), [
    { into: '@local/projects', parts: [{ name: '@local/project-memory', spec: part('projects', 'project-memory') }, { name: '@local/lean-preset', spec: part('projects', 'lean-preset') }], installed: false },
    { into: '@local/chat', parts: [{ name: '@local/llm-stream-retry', spec: part('llm-stream-retry', 'llm-stream-retry') }], installed: false },
  ])
  assert.deepEqual(planFor(profile(tmp(t), { '@local/coder-devbox': part('coder', 'coder-devbox') })), [])
  assert.deepEqual(planFor(path.join(root, 'nobody')), [])
  // The new bundle already there (a run cut off after its install): only the parts are left to remove.
  assert.deepEqual(planFor(profile(tmp(t), { '@local/chat': whole('chat'), '@local/chat-mode': part('chat', 'chat-mode') })), [
    { into: '@local/chat', parts: [{ name: '@local/chat-mode', spec: part('chat', 'chat-mode') }], installed: true },
  ])
})

test('findTarget takes the default version from the index of the parts\' repository', async () => {
  const { market } = fakeDsh()
  assert.deepEqual(await findTarget('@local/projects', [part('projects', 'project-memory')], market), { spec: whole('projects'), version: '2.0.0', index: INDEX })
  // Parts with no repository (a registry version): still only the Vertex plugins repository.
  assert.equal((await findTarget('@local/projects', ['1.0.0'], market)).index, INDEX)
  // Another index listing the same name from another repository installs nothing.
  assert.equal(await findTarget('@local/projects', [part('projects', 'project-memory')], fakeDsh({ entries: {} }).market), null)
})

test('findTarget skips a version this dsh does not accept, and takes another one it accepts', async () => {
  const at = (v, compatibility) => ({ version: v, compatibility, install: { spec: whole('projects').replace(NEW, v.replace(/\./g, '').padEnd(40, 'a')) } })
  const market = async (method) => method === 'listIndexes' ? [{ url: INDEX }] : { entries: [{ name: '@local/projects', defaultVersion: '2.1.0', versions: [at('2.1.0', { compatible: false }), at('2.0.0', { compatible: true })] }] }
  assert.equal((await findTarget('@local/projects', [], market)).version, '2.0.0')
  const none = async (method) => method === 'listIndexes' ? [{ url: INDEX }] : { entries: [{ name: '@local/projects', defaultVersion: '2.1.0', versions: [at('2.1.0', { compatible: false })] }] }
  assert.equal(await findTarget('@local/projects', [], none), null)
  const exempt = async (method) => method === 'listIndexes' ? [{ url: INDEX }] : { entries: [{ name: '@local/projects', defaultVersion: '2.1.0', versions: [at('2.1.0', { compatible: false, exempted: true })] }] }
  assert.equal((await findTarget('@local/projects', [], exempt)).version, '2.1.0')
})

test('a run that removed the parts but could not install the bundle or put them back is picked up again', async (t) => {
  const root = tmp(t)
  const deps = { '@local/project-memory': part('projects', 'project-memory'), '@local/project-threads': part('projects', 'project-threads') }
  const dir = profile(root, deps)
  const pending = createPendingMerges(path.join(root, 'pending.json'))
  const keep = pending.keeper('bob')
  const broken = fakeDsh({ listed: [{ name: '@local/project-threads', enabled: false }], fail: { [`installBundle ${whole('projects')}`]: 'offline', [`installBundle ${part('projects', 'project-memory')}`]: 'offline', [`installBundle ${part('projects', 'project-threads')}`]: 'offline' } })
  const first = await carryOut(planFor(dir), { ...broken, keep })
  assert.match(first.failed[0].why, /could not be put back/)
  assert.deepEqual(pending.of('bob'), { '@local/projects': [
    { name: '@local/project-memory', spec: part('projects', 'project-memory'), enabled: true },
    { name: '@local/project-threads', spec: part('projects', 'project-threads'), enabled: false },
  ] })
  // The dsh removed them from the profile.
  write(path.join(dir, 'package.json'), { dependencies: {} })
  const plan = planFor(dir, pending.of('bob'))
  assert.deepEqual(plan.map((s) => [s.into, s.parts.map((p) => [p.name, p.gone])]), [['@local/projects', [['@local/project-memory', true], ['@local/project-threads', true]]]])
  const ok = fakeDsh()
  const second = await carryOut(plan, { ...ok, keep })
  assert.deepEqual(second.failed, [])
  assert.deepEqual(ok.calls.slice(1), [['installBundle', whole('projects'), true]])
  assert.deepEqual(pending.of('bob'), {})

  // No index lists the bundle any more: the missing parts are put back instead.
  keep('@local/chat', [{ name: '@local/chat-mode', spec: part('chat', 'chat-mode'), enabled: true }])
  const unlisted = fakeDsh({ entries: {} })
  unlisted.market = async (method) => (method === 'listIndexes' ? [{ url: INDEX }] : { entries: [] })
  const third = await carryOut(planFor(dir, pending.of('bob')), { ...unlisted, keep })
  assert.match(third.failed[0].why, /no plugin index lists it/)
  assert.deepEqual(unlisted.calls.slice(1), [['installBundle', part('chat', 'chat-mode'), true]])
  assert.deepEqual(pending.of('bob'), {})
})

test('carryOut removes the parts, then installs the bundle, enabled when any part was', async (t) => {
  const dir = profile(tmp(t), {
    '@local/environments': part('runners', 'environments'),
    '@local/runtime-tools': part('runners', 'runtime-tools'),
    '@local/chat-mode': part('chat', 'chat-mode'),
  })
  const dsh = fakeDsh({ listed: [{ name: '@local/environments', enabled: false }, { name: '@local/runtime-tools', enabled: true }, { name: '@local/chat-mode', enabled: false }] })
  const out = await carryOut(planFor(dir), dsh)
  assert.deepEqual(out.failed, [])
  assert.deepEqual(out.done, [
    { into: '@local/runners', version: '2.0.0', spec: whole('runners'), parts: ['@local/environments', '@local/runtime-tools'] },
    { into: '@local/chat', version: '2.0.0', spec: whole('chat'), parts: ['@local/chat-mode'] },
  ])
  assert.deepEqual(dsh.calls, [
    ['listBundles', undefined, undefined],
    ['removeBundle', '@local/environments', undefined],
    ['removeBundle', '@local/runtime-tools', undefined],
    ['installBundle', whole('runners'), true],
    ['removeBundle', '@local/chat-mode', undefined],
    ['installBundle', whole('chat'), false],
  ])
})

test('carryOut puts the parts back when the bundle cannot be installed, and touches nothing when no index lists it', async (t) => {
  const dir = profile(tmp(t), { '@local/project-memory': part('projects', 'project-memory'), '@local/project-threads': part('projects', 'project-threads') })
  const dsh = fakeDsh({ fail: { [`installBundle ${whole('projects')}`]: 'ERR_PNPM_FETCH_404' } })
  const out = await carryOut(planFor(dir), dsh)
  assert.deepEqual(out.done, [])
  assert.equal(out.failed.length, 1)
  assert.match(out.failed[0].why, /@local\/projects 2\.0\.0 could not be installed: ERR_PNPM_FETCH_404/)
  assert.deepEqual(dsh.calls.slice(1), [
    ['removeBundle', '@local/project-memory', undefined],
    ['removeBundle', '@local/project-threads', undefined],
    ['installBundle', whole('projects'), true],
    ['installBundle', part('projects', 'project-memory'), true],
    ['installBundle', part('projects', 'project-threads'), true],
  ])

  // A part that cannot be removed: the ones already removed go back, the bundle is not installed.
  const stuck = fakeDsh({ fail: { 'removeBundle @local/project-threads': 'bundle-in-use' } })
  const second = await carryOut(planFor(dir), stuck)
  assert.match(second.failed[0].why, /@local\/project-threads could not be removed: bundle-in-use/)
  assert.deepEqual(stuck.calls.slice(1), [
    ['removeBundle', '@local/project-memory', undefined],
    ['removeBundle', '@local/project-threads', undefined],
    ['installBundle', part('projects', 'project-memory'), true],
  ])

  const unlisted = fakeDsh({ entries: {} })
  unlisted.market = async (method) => (method === 'listIndexes' ? [{ url: INDEX }] : { entries: [] })
  const third = await carryOut(planFor(dir), unlisted)
  assert.deepEqual(third.failed, [{ into: '@local/projects', why: 'no plugin index lists it yet' }])
  assert.deepEqual(unlisted.calls, [['listBundles', undefined, undefined]])
})

test('Plugins for everyone: a choice for the parts waits, then becomes one choice for the bundle', (t) => {
  const root = tmp(t)
  const file = path.join(root, 'plugin-versions.json')
  write(file, { plugins: {
    '@local/project-memory': { mode: 'same', spec: part('projects', 'project-memory'), version: '1.0.3' },
    '@local/project-threads': { mode: 'everyone', spec: part('projects', 'project-threads'), version: '1.0.4' },
    '@local/coder-devbox': { mode: 'same', spec: part('coder', 'coder-devbox'), version: '2.1.1' },
  }, by: 'alice' })
  const versions = createPluginVersions({ file, replaced: REPLACED })
  // A member without the parts is not given them, and one with another commit of a part keeps it for the move.
  const member = profile(path.join(root, 'bob'), { '@local/project-memory': part('projects', 'project-memory').replace(OLD, 'b'.repeat(40)) })
  assert.deepEqual(versions.planFor(member), [])
  assert.equal(versions.guard(Buffer.from(JSON.stringify({ type: 'client-request', rpcId: '1', method: 'pluginManager/removeBundle', payload: { args: { name: '@local/project-threads' } } }))), null)

  assert.equal(versions.adoptMerge('alice', { into: '@local/runners', parts: ['@local/environments'], spec: whole('runners'), version: '2.0.0' }), false)
  // The admin had only project-memory: the choice for project-threads moves too.
  assert.equal(versions.adoptMerge('alice', { into: '@local/projects', parts: ['@local/project-memory'], spec: whole('projects'), version: '2.0.0', description: 'Projects' }), true)
  const { plugins, by } = versions.current()
  assert.deepEqual(Object.keys(plugins).sort(), ['@local/coder-devbox', '@local/projects'])
  assert.deepEqual(plugins['@local/projects'], { mode: 'everyone', spec: whole('projects'), version: '2.0.0', description: 'Projects' })
  assert.equal(by, 'alice')
  // Now everyone gets the bundle, and nobody the parts.
  assert.deepEqual(versions.planFor(profile(path.join(root, 'carol'), {})), [{ name: '@local/projects', action: 'install', mode: 'everyone', spec: whole('projects'), version: '2.0.0', from: null }])
})

test('settledPending: a record whose bundle or parts are back can go', (t) => {
  const pending = { '@local/chat': [{ name: '@local/chat-mode' }], '@local/projects': [{ name: '@local/project-memory' }, { name: '@local/lean-preset' }], '@local/runners': [{ name: '@local/environments' }] }
  const dir = profile(tmp(t), { '@local/chat': whole('chat'), '@local/project-memory': part('projects', 'project-memory'), '@local/environments': part('runners', 'environments') })
  assert.deepEqual(settledPending(dir, pending), ['@local/chat', '@local/runners'])
})
