// gate/plugin-auto-update.mjs: automatic plugin updates set by an admin.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPluginAutoUpdate, findUpdates, installUpdates, loadUpdateRules } from './plugin-auto-update.mjs'

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-auto-update-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const rules = loadUpdateRules()
const OK = { compatible: true }
const version = (v, extra = {}) => ({ version: v, update: true, compatibility: OK, install: { spec: `git+https://github.com/x/y.git#c${v}&path:/p` }, ...extra })
const entry = (name, plugin, installed, versions) => ({
  name, title: { en: name }, metadata: { keywords: plugin ? [`vertex-plugin:${plugin}`] : [] },
  installation: installed ? { status: 'update-available', installedVersion: installed } : { status: 'not-installed' },
  defaultVersion: versions[0]?.version, versions,
})

test('the rules are the Updates tab\'s own', () => {
  assert.equal(typeof rules.collectUpdates, 'function')
  assert.equal(typeof rules.outcomeOf, 'function')
  assert.deepEqual(rules.DEPENDS.artifacts, ['projects'])
})

test('findUpdates reads every page of every usable index, fresh, in run order', async () => {
  const calls = []
  const pages = {
    'https://a/index.json': [
      { entries: [entry('@local/artifacts', 'artifacts', '1.0.0', [version('1.1.0')])], nextOffset: 1 },
      { entries: [entry('@local/projects', 'projects', '1.0.0', [version('1.2.0')]), entry('@local/none', null, null, [version('1.0.0', { update: false })])], nextOffset: null },
    ],
  }
  const call = async (service, method, args) => {
    calls.push([service, method, args])
    if (method === 'listIndexes') return [{ url: 'https://a/index.json', title: 'A' }, { url: 'https://broken', error: 'down' }]
    return pages[args.url][args.query.offset]
  }
  const updates = await findUpdates(call, rules)
  assert.deepEqual(updates.map((u) => [u.name, u.from, u.to]), [['@local/projects', '1.0.0', '1.2.0'], ['@local/artifacts', '1.0.0', '1.1.0']])
  assert.equal(calls[1][2].query.refresh, true)
  assert.equal(calls[2][2].query.refresh, undefined)
  assert.ok(!calls.some(([, , a]) => a?.url === 'https://broken'))
})

test('installUpdates pins each update to its spec, skips what needs a failed one, stops on a broken one', async () => {
  const u = (name, plugin, to) => ({ name, plugin, from: '1.0.0', to, spec: `spec-${name}` })
  const updates = [u('@local/projects', 'projects', '1.2.0'), u('@local/artifacts', 'artifacts', '1.1.0'), u('@local/voice', 'voice', '2.0.0'), u('@local/coder', 'coder', '3.0.0'), u('@local/last', 'last', '1.0.1')]
  const asked = []
  const call = async (service, method, args) => {
    asked.push(args)
    assert.equal(`${service}/${method}`, 'pluginManager/updateBundle')
    if (args.name === '@local/projects') return { step: 'install', result: { application: 'failed', error: { diagnostic: 'boom' } }, restore: { application: 'applied' } }
    if (args.name === '@local/coder') return { step: 'install', result: { application: 'failed', error: { diagnostic: 'bad' } }, restore: { application: 'failed' } }
    return { step: 'install', result: { application: 'applied' } }
  }
  const out = await installUpdates(updates, call, rules)
  assert.deepEqual(asked.map((a) => [a.name, a.version, a.options.spec]), [['@local/projects', '1.2.0', 'spec-@local/projects'], ['@local/voice', '2.0.0', 'spec-@local/voice'], ['@local/coder', '3.0.0', 'spec-@local/coder']])
  assert.deepEqual(out.done, [{ name: '@local/voice', from: '1.0.0', to: '2.0.0' }])
  assert.deepEqual(out.failed.map((f) => [f.name, f.why]), [
    ['@local/projects', 'boom'],
    ['@local/artifacts', 'skipped: @local/projects was not updated'],
    ['@local/coder', 'bad'],
    ['@local/last', 'not tried: the run stopped at @local/coder'],
  ])
})

test('installUpdates counts a lost answer as a stop', async () => {
  const out = await installUpdates([{ name: 'a', plugin: 'a', to: '2' }, { name: 'b', plugin: 'b', to: '2' }], async () => { throw new Error('socket hang up') }, rules)
  assert.deepEqual(out.failed.map((f) => f.name), ['a', 'b'])
  assert.equal(out.failed[0].why, 'socket hang up')
})

test('the setting: off by default, validated, kept across restarts, due on its schedule', (t) => {
  const root = tmp(t)
  let clock = Date.parse('2026-12-10T00:00:00Z')
  const file = path.join(root, 'auth', 'plugin-auto-update.json')
  const store = createPluginAutoUpdate({ file, now: () => clock })
  assert.deepEqual(store.current(), { on: false, everyHours: 24, people: false, by: '', at: '', last: null })
  assert.equal(store.due(), false)
  assert.throws(() => store.set({ everyHours: 3 }, 'alice'), /every 1, 6, 24 hours/)
  assert.throws(() => store.set({ on: 'yes' }, 'alice'), /true or false/)
  store.set({ on: true, everyHours: 6 }, 'alice')
  assert.equal(store.due(), false)
  clock += 6 * 3600_000
  assert.equal(store.due(), true)
  store.finished({ how: 'auto', done: [{ login: 'alice', name: 'x', from: '1', to: '2' }], failed: [] })
  assert.equal(store.due(), false)
  const again = createPluginAutoUpdate({ file, now: () => clock }).current()
  assert.equal(again.on, true)
  assert.equal(again.everyHours, 6)
  assert.equal(again.by, 'alice')
  assert.equal(again.last.done[0].to, '2')
  store.set({ on: false }, 'bob')
  assert.equal(store.current().everyHours, 6)
  clock += 48 * 3600_000
  assert.equal(store.due(), false)
})

test('automatic updates reject stalled or incomplete indexes before returning any updates', async () => {
  for (const end of [0, 1, '2', 1.5, Infinity, 'endless']) {
    let searches = 0
    const call = async (_, method, args) => {
      if (method === 'listIndexes') return [{ url: 'test' }]
      searches++
      if (searches > 100) throw new Error('too many requests')
      return { entries: [entry('one', null, '1.0.0', [version('1.1.0')])], nextOffset: searches === 1 || end === 'endless' ? args.query.offset + 1 : end }
    }
    await assert.rejects(findUpdates(call, rules), /Incomplete plugin index/)
    assert.equal(searches, end === 'endless' ? 100 : 2)
  }
})

test('an incomplete answer stops the run without recording a success', async () => {
  let calls = 0
  const result = await installUpdates([{ name: 'one' }, { name: 'two' }], async () => { calls++ }, rules)
  assert.equal(calls, 1)
  assert.deepEqual(result.done, [])
  assert.equal(result.failed.length, 2)
})
