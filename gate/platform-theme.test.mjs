// gate/platform-theme.mjs: a theme plugin an admin applies to everyone, and install-roadmap.mjs linking it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPlatformTheme, appliedTheme, themesIn, themeProblem } from './platform-theme.mjs'
import { installRoadmap } from '../install-roadmap.mjs'

const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'platform-theme-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir }
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }
const theme = (version = '1.0.0', extra = {}) => ({ name: '@local/acme-theme', version, keywords: ['dsh-plugin', 'theme'], dsh: { client: { platform: 'web' } }, ...extra })

/** An admin profile holding a theme (installed from an index: a real folder) and a plugin that is not one. */
function adminProfile(root, manifest = theme()) {
  const profile = path.join(root, 'admin')
  write(path.join(profile, 'package.json'), { dependencies: { '@local/acme-theme': '1.0.0', '@local/other': '1.0.0' }, dsh: { profile: { bundles: ['@local/acme-theme', '@local/other'] } } })
  write(path.join(profile, 'node_modules/@local/acme-theme/package.json'), manifest)
  write(path.join(profile, 'node_modules/@local/acme-theme/client.js'), '// client')
  write(path.join(profile, 'node_modules/@local/acme-theme/assets/logo.svg'), '<svg/>')
  write(path.join(profile, 'node_modules/@local/acme-theme/node_modules/x/index.js'), '// never copied')
  write(path.join(profile, 'node_modules/@local/other/package.json'), { name: '@local/other', keywords: ['dsh-plugin'], dsh: { client: {} } })
  return profile
}

/** A member profile and an empty image (no core bundles, no plugins). */
function member(root) {
  const profile = path.join(root, 'member'), image = path.join(root, 'image')
  write(path.join(profile, 'package.json'), { dependencies: {}, dsh: { profile: { bundles: [] } } })
  write(path.join(image, 'roadmap-bundles.json'), [])
  fs.mkdirSync(path.join(image, 'plugins'), { recursive: true })
  return { profile, image, plugins: path.join(image, 'plugins') }
}

test('only theme packages of the profile are offered, and one with dependencies cannot be shared', (t) => {
  const root = tmp(t)
  const profile = adminProfile(root)
  assert.deepEqual(themesIn(profile).map((x) => [x.name, x.version, x.problem]), [['@local/acme-theme', '1.0.0', null]])
  assert.match(themeProblem(theme('1.0.0', { dependencies: { leftpad: '1' } })), /depends on leftpad/)
  assert.match(themeProblem({ name: 'x', keywords: ['theme'] }), /not a theme/)
})

test('applying copies the package files, root-readable, and nothing else; clearing and tidying removes it', (t) => {
  const root = tmp(t)
  const profile = adminProfile(root)
  const dir = path.join(root, 'brand/theme')
  const store = createPlatformTheme({ dir })
  assert.equal(store.current(), null)
  assert.throws(() => store.apply(profile, '@local/other', 'admin'), /not a theme/)
  const out = store.apply(profile, '@local/acme-theme', 'admin')
  assert.equal(out.name, '@local/acme-theme')
  assert.equal(out.by, 'admin')
  const applied = appliedTheme(dir)
  assert.ok(fs.existsSync(path.join(applied.directory, 'client.js')))
  assert.ok(fs.existsSync(path.join(applied.directory, 'assets/logo.svg')))
  assert.ok(!fs.existsSync(path.join(applied.directory, 'node_modules')))
  assert.equal(fs.statSync(path.join(applied.directory, 'client.js')).mode & 0o777, 0o644)
  assert.equal(fs.statSync(applied.directory).mode & 0o777, 0o755)
  // An update makes a new copy; the old one stays until tidy() (running dshs still load from it).
  write(path.join(profile, 'node_modules/@local/acme-theme/package.json'), theme('1.1.0'))
  const before = applied.directory
  assert.equal(store.apply(profile, '@local/acme-theme', 'admin').version, '1.1.0')
  assert.ok(fs.existsSync(before))
  store.tidy()
  assert.ok(!fs.existsSync(before))
  assert.ok(fs.existsSync(appliedTheme(dir).directory))
  assert.equal(store.clear(), null)
  store.tidy()
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('a link inside the theme is never followed into the copy', (t) => {
  const root = tmp(t)
  const profile = adminProfile(root)
  write(path.join(root, 'secret.txt'), 'private')
  fs.symlinkSync(path.join(root, 'secret.txt'), path.join(profile, 'node_modules/@local/acme-theme/assets/secret.txt'))
  const dir = path.join(root, 'brand/theme')
  createPlatformTheme({ dir }).apply(profile, '@local/acme-theme', 'admin')
  assert.ok(!fs.existsSync(path.join(appliedTheme(dir).directory, 'assets/secret.txt')))
})

test('a hand-edited theme.json pointing outside the folder counts as nothing applied', (t) => {
  const root = tmp(t)
  const dir = path.join(root, 'brand/theme')
  write(path.join(dir, 'theme.json'), { name: '@local/acme-theme', folder: '../../etc' })
  assert.equal(appliedTheme(dir), null)
})

test('install-roadmap links the applied theme into every profile, follows updates and takes it out when cleared', (t) => {
  const root = tmp(t)
  const admin = adminProfile(root)
  const dir = path.join(root, 'brand/theme')
  const store = createPlatformTheme({ dir })
  const { profile, image, plugins } = member(root)
  // Nothing applied: nothing linked.
  assert.deepEqual(installRoadmap(profile, image, plugins, dir), [])
  store.apply(admin, '@local/acme-theme', 'admin')
  assert.deepEqual(installRoadmap(profile, image, plugins, dir), ['@local/acme-theme'])
  let pkg = JSON.parse(fs.readFileSync(path.join(profile, 'package.json'), 'utf8'))
  assert.deepEqual(pkg.dsh.profile.bundles, ['@local/acme-theme'])
  assert.equal(fs.realpathSync(path.join(profile, 'node_modules/@local/acme-theme')), fs.realpathSync(appliedTheme(dir).directory))
  // An update: the link follows the new copy.
  write(path.join(admin, 'node_modules/@local/acme-theme/package.json'), theme('2.0.0'))
  store.apply(admin, '@local/acme-theme', 'admin')
  installRoadmap(profile, image, plugins, dir)
  store.tidy()
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'node_modules/@local/acme-theme/package.json'), 'utf8')).version, '2.0.0')
  // Cleared: out of the profile even before the copy is removed.
  store.clear()
  installRoadmap(profile, image, plugins, dir)
  pkg = JSON.parse(fs.readFileSync(path.join(profile, 'package.json'), 'utf8'))
  assert.deepEqual(pkg.dsh.profile.bundles, [])
  assert.equal(pkg.dependencies['@local/acme-theme'], undefined)
  assert.ok(!fs.existsSync(path.join(profile, 'node_modules/@local/acme-theme')))
})

test('a person who installed the theme themselves keeps their own copy', (t) => {
  const root = tmp(t)
  const admin = adminProfile(root)
  const dir = path.join(root, 'brand/theme')
  createPlatformTheme({ dir }).apply(admin, '@local/acme-theme', 'admin')
  // The admin's own profile is such a person: installed from an index, not linked.
  const image = path.join(root, 'image')
  write(path.join(image, 'roadmap-bundles.json'), [])
  assert.deepEqual(installRoadmap(admin, image, path.join(image, 'plugins'), dir), [])
  const pkg = JSON.parse(fs.readFileSync(path.join(admin, 'package.json'), 'utf8'))
  assert.equal(pkg.dependencies['@local/acme-theme'], '1.0.0')
  assert.ok(!fs.lstatSync(path.join(admin, 'node_modules/@local/acme-theme')).isSymbolicLink())
})

test('a theme with peer dependencies cannot be shared (the copy would not find them)', () => {
  assert.match(themeProblem(theme('1.0.0', { peerDependencies: { '@local/vertex-kit': '*' } })), /needs @local\/vertex-kit/)
})

test('a person who installed an unscoped theme keeps it too (no refusal, no replacement)', (t) => {
  const root = tmp(t)
  const profile = path.join(root, 'admin')
  write(path.join(profile, 'package.json'), { dependencies: { 'company-theme': '1.0.0' }, dsh: { profile: { bundles: ['company-theme'] } } })
  write(path.join(profile, 'node_modules/company-theme/package.json'), theme('1.0.0', { name: 'company-theme' }))
  const dir = path.join(root, 'brand/theme')
  createPlatformTheme({ dir }).apply(profile, 'company-theme', 'admin')
  const image = path.join(root, 'image')
  write(path.join(image, 'roadmap-bundles.json'), [])
  assert.deepEqual(installRoadmap(profile, image, path.join(image, 'plugins'), dir), [])
  assert.ok(!fs.lstatSync(path.join(profile, 'node_modules/company-theme')).isSymbolicLink())
  // Someone without it gets the link.
  const { profile: other, image: img, plugins } = member(root)
  assert.deepEqual(installRoadmap(other, img, plugins, dir), ['company-theme'])
})
