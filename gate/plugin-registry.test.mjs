import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import net from 'node:net'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { createPluginRegistry, packList, registryPort, writeRegistryNpmrc, DEFAULT_PORT } from './plugin-registry.mjs'
import { createPluginStore } from './plugin-store.mjs'
import { nativePluginIds } from './plugins.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-registry-'))
const write = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body) }

/** A deployment's folders: two active plugins (lab with one bundle, other with one) and the kit. */
function fixture() {
  const root = tmp()
  const active = path.join(root, 'data', 'active')
  const lab = path.join(active, 'lab', 'panel')
  write(path.join(active, 'lab', 'plugin.json'), JSON.stringify({ id: 'lab', name: 'Lab', description: 'A lab for admins.', bundles: ['panel'] }))
  write(path.join(lab, 'package.json'), JSON.stringify({ name: '@local/lab-panel', version: '1.2.3', type: 'module', files: ['index.js', 'lib', 'locale/*.json', 'cordis.patch.yml'], peerDependencies: { '@local/vertex-kit': '^1.0.0' }, dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  write(path.join(lab, 'index.js'), 'export const name = "lab"\n')
  write(path.join(lab, 'cordis.patch.yml'), '[]\n')
  write(path.join(lab, 'lib', 'deep', 'a.js'), 'export default 1\n')
  write(path.join(lab, 'locale', 'en.json'), '{}\n')
  write(path.join(lab, 'locale', 'notes.txt'), 'not listed\n')
  write(path.join(lab, 'README.md'), '# Lab\n')
  write(path.join(lab, 'unlisted.js'), 'not listed\n')
  write(path.join(active, 'other', 'plugin.json'), JSON.stringify({ id: 'other', name: 'Other', bundles: ['b'] }))
  write(path.join(active, 'other', 'b', 'package.json'), JSON.stringify({ name: '@local/other-b', version: '0.1.0' }))
  const kit = path.join(root, 'kit')
  write(path.join(kit, 'package.json'), JSON.stringify({ name: '@local/vertex-kit', version: '1.0.0', type: 'module', files: ['index.js'] }))
  write(path.join(kit, 'index.js'), 'export const kit = true\n')
  return { root, active, lab, kit, dataDir: path.join(root, 'data') }
}

async function started(t, f, env = { VERTEX_NATIVE_PLUGINS: 'lab' }) {
  const registry = createPluginRegistry({ env, dataDir: f.dataDir, pluginsDir: [f.active], kitDir: f.kit, port: 0 })
  t.after(() => { registry.stop(); fs.rmSync(f.root, { recursive: true, force: true }) })
  assert.equal(await registry.start(), true)
  return registry
}
const get = (registry, url, init) => fetch(registry.url().slice(0, -1) + url, init)

/** The names an archive holds, and one file of it, read by the system's tar. */
function unpacked(bytes) {
  const dir = tmp()
  const file = path.join(dir, 'a.tgz')
  fs.writeFileSync(file, bytes)
  const names = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).trim().split('\n').sort()
  return { names, read: (name) => execFileSync('tar', ['-xOzf', file, name], { encoding: 'utf8' }) }
}

test('the list of native plugins is empty by default and holds only valid ids', () => {
  assert.equal(nativePluginIds({}).size, 0)
  assert.deepEqual([...nativePluginIds({ VERTEX_NATIVE_PLUGINS: ' lab, Bad Id,steel ,,../x' })], ['lab', 'steel'])
  assert.equal(registryPort({}), DEFAULT_PORT)
  assert.equal(registryPort({ VERTEX_PLUGIN_REGISTRY_PORT: '4999' }), 4999)
  assert.equal(registryPort({ VERTEX_PLUGIN_REGISTRY_PORT: '80' }), DEFAULT_PORT)
  assert.equal(registryPort({ VERTEX_PLUGIN_REGISTRY_PORT: 'x' }), DEFAULT_PORT)
})

test('while no plugin is native nothing listens and nothing is written', async (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  const registry = createPluginRegistry({ env: {}, dataDir: f.dataDir, pluginsDir: [f.active], kitDir: f.kit, port: 0 })
  assert.equal(registry.enabled, false)
  assert.equal(await registry.start(), false)
  assert.deepEqual(registry.rebuild(), [])
  assert.deepEqual(registry.packages(), [])
  assert.equal(fs.existsSync(registry.cacheDir), false)
  registry.stop()
})

test('the bundles of a native plugin and the kit are served as packages, and no other plugin', async (t) => {
  const f = fixture()
  const registry = await started(t, f)
  assert.deepEqual(registry.problems(), [])
  assert.deepEqual(registry.packages().map((p) => `${p.name}@${p.version}:${p.plugin}`).sort(), ['@local/lab-panel@1.2.3:lab', '@local/vertex-kit@1.0.0:null'])

  for (const address of ['/@local%2flab-panel', '/@local%2Flab-panel', '/@local/lab-panel']) {
    const res = await get(registry, address)
    assert.equal(res.status, 200, address)
    const doc = await res.json()
    assert.equal(doc.name, '@local/lab-panel')
    assert.deepEqual(doc['dist-tags'], { latest: '1.2.3' })
    assert.deepEqual(Object.keys(doc.versions), ['1.2.3'])
    const v = doc.versions['1.2.3']
    assert.equal(v.name, '@local/lab-panel')
    assert.deepEqual(v.peerDependencies, { '@local/vertex-kit': '^1.0.0' })
    assert.equal(v.dist.tarball, `${registry.url()}@local/lab-panel/-/lab-panel-1.2.3.tgz`)
    assert.ok(!Number.isNaN(Date.parse(doc.time['1.2.3'])) && doc.time.created && doc.time.modified)
    const tar = await fetch(v.dist.tarball)
    assert.equal(tar.status, 200)
    assert.equal(tar.headers.get('content-type'), 'application/octet-stream')
    const bytes = Buffer.from(await tar.arrayBuffer())
    assert.equal(v.dist.shasum, crypto.createHash('sha1').update(bytes).digest('hex'))
    assert.equal(v.dist.integrity, 'sha512-' + crypto.createHash('sha512').update(bytes).digest('base64'))
    const archive = unpacked(bytes)
    // The `files` list is honoured (a folder with all it holds, a glob), with package.json and the README npm always adds.
    assert.deepEqual(archive.names, ['package/README.md', 'package/cordis.patch.yml', 'package/index.js', 'package/lib/deep/a.js', 'package/locale/en.json', 'package/package.json'])
    assert.equal(archive.read('package/index.js'), 'export const name = "lab"\n')
    assert.equal(archive.read('package/package.json'), fs.readFileSync(path.join(f.lab, 'package.json'), 'utf8'))
  }
  assert.equal((await get(registry, '/@local%2fvertex-kit')).status, 200)
  // Active, but not in VERTEX_NATIVE_PLUGINS: it stays linked (install-roadmap.mjs), so it is not served.
  assert.equal((await get(registry, '/@local%2fother-b')).status, 404)
  const head = await get(registry, '/@local%2flab-panel', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
})

test('the market index passes the validator dsh reads it with', async (t) => {
  const f = fixture()
  const registry = await started(t, f, { VERTEX_NATIVE_PLUGINS: 'lab,other' })
  const modules = process.env.VERTEX_TEST_MODULES || path.resolve('node_modules')
  const { parseMarketIndex } = await import(pathToFileURL(path.join(modules, '@deepseek-ai/dsh-plugin-market-index/lib/index.js')).href)
  const address = `${registry.url()}index.json`
  const res = await fetch(address)
  assert.equal(res.status, 200)
  const raw = await res.json()
  const index = parseMarketIndex(raw, address)
  assert.equal(index.format, 1)
  assert.equal(index.title.en, 'Vertex plugins')
  // The bundles of the plugins; the kit is a package they depend on, not a bundle to install.
  assert.deepEqual(index.plugins.map((p) => p.name), ['@local/lab-panel', '@local/other-b'])
  const lab = index.plugins[0]
  assert.deepEqual(lab.title, { en: 'Lab' })
  assert.deepEqual(lab.description, { en: 'A lab for admins.' })
  assert.deepEqual(lab.metadata.labels, ['vertex'])
  assert.equal(lab.versions.length, 1)
  assert.equal(lab.versions[0].version, '1.2.3')
  assert.ok(Number.isInteger(lab.versions[0].publishTimestamp))
  assert.deepEqual(lab.versions[0].source, { type: 'npm', registry: registry.url() })
  // No description in plugin.json nor in package.json: the entry has none, which the format allows.
  assert.equal(index.plugins[1].description, undefined)
})

test('an archive never holds an env file, a link, a node_modules folder or a file outside the bundle', async (t) => {
  const f = fixture()
  const secret = path.join(f.root, 'secret.txt')
  write(secret, 'TOKEN=outside\n')
  // No `files` list: everything in the folder would go.
  const pkg = JSON.parse(fs.readFileSync(path.join(f.lab, 'package.json'), 'utf8'))
  delete pkg.files
  write(path.join(f.lab, 'package.json'), JSON.stringify(pkg))
  write(path.join(f.lab, '.env'), 'TOKEN=inside\n')
  write(path.join(f.lab, '.env.production'), 'TOKEN=inside\n')
  write(path.join(f.lab, 'lib', '.env.local'), 'TOKEN=inside\n')
  write(path.join(f.lab, '.npmrc'), '//registry/:_authToken=x\n')
  write(path.join(f.lab, 'node_modules', 'dep', 'index.js'), 'x\n')
  write(path.join(f.lab, '.git', 'config'), 'x\n')
  fs.symlinkSync(secret, path.join(f.lab, 'linked.txt'))
  fs.symlinkSync(f.root, path.join(f.lab, 'linked-folder'))
  const registry = await started(t, f)
  const doc = await (await get(registry, '/@local%2flab-panel')).json()
  const archive = unpacked(Buffer.from(await (await fetch(doc.versions['1.2.3'].dist.tarball)).arrayBuffer()))
  assert.deepEqual(archive.names, ['package/README.md', 'package/cordis.patch.yml', 'package/index.js', 'package/lib/deep/a.js', 'package/locale/en.json', 'package/locale/notes.txt', 'package/package.json', 'package/unlisted.js'])
  // A `files` entry that climbs out of the folder names nothing.
  write(path.join(f.lab, 'package.json'), JSON.stringify({ ...pkg, files: ['../../../../secret.txt', '/etc/passwd', 'index.js'] }))
  assert.deepEqual(packList(f.lab).map((x) => x.rel), ['README.md', 'index.js', 'package.json'])
})

test('a bundle whose folder is a link out of its plugin is not served, and the others are', async (t) => {
  const f = fixture()
  const outside = path.join(f.root, 'outside')
  write(path.join(outside, 'package.json'), JSON.stringify({ name: '@local/outside', version: '1.0.0' }))
  fs.symlinkSync(outside, path.join(f.active, 'other', 'out'))
  write(path.join(f.active, 'other', 'plugin.json'), JSON.stringify({ id: 'other', name: 'Other', bundles: ['b', 'out'] }))
  const registry = await started(t, f, { VERTEX_NATIVE_PLUGINS: 'lab,other' })
  assert.equal(registry.problems().length, 1)
  assert.match(registry.problems()[0], /a bundle of Other .*outside its plugin/)
  assert.equal((await get(registry, '/@local%2foutside')).status, 404)
  assert.equal((await get(registry, '/@local%2fother-b')).status, 200)
  assert.equal((await get(registry, '/@local%2flab-panel')).status, 200)
})

test('a package without a scoped name or a version is left out and said', async (t) => {
  const f = fixture()
  write(path.join(f.active, 'other', 'b', 'package.json'), JSON.stringify({ name: 'other-b', version: '0.1.0' }))
  write(path.join(f.lab, 'package.json'), JSON.stringify({ name: '@local/lab-panel' }))
  const registry = await started(t, f, { VERTEX_NATIVE_PLUGINS: 'lab,other' })
  assert.equal(registry.problems().length, 2)
  assert.match(registry.problems().join('\n'), /needs a version/)
  assert.match(registry.problems().join('\n'), /name in the @local scope/)
  assert.deepEqual(registry.packages().map((p) => p.name), ['@local/vertex-kit'])
})

test('only the exact addresses are answered, to GET and HEAD', async (t) => {
  const f = fixture()
  const registry = await started(t, f)
  const raw = (line) => new Promise((resolve, reject) => {
    const socket = net.connect(registry.port(), '127.0.0.1', () => socket.end(`${line} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`))
    let out = ''
    socket.on('data', (d) => { out += d })
    socket.on('end', () => resolve(out))
    socket.on('error', reject)
  })
  for (const address of [
    '/', '/index.json/', '/index.json/..', '/lab-panel', '/@other%2flab-panel', '/@local%2f', '/@local%2f..', '/@local%2f..%2f..%2fetc%2fpasswd',
    '/@local/lab-panel/-/../../../../etc/passwd', '/@local/lab-panel/-/lab-panel-9.9.9.tgz', '/@local/lab-panel/-/vertex-kit-1.0.0.tgz',
    '/@local/lab-panel/-/lab-panel-1.2.3.tgz/', '/@local%2flab-panel/-/lab-panel-1.2.3.tgz', '/registry/lab-panel-1.2.3.tgz', '/@local/Lab-Panel',
    '/@local%252flab-panel', '//@local/lab-panel', '/-/ping', '/-/v1/search',
  ]) {
    const out = await raw(`GET ${address}`)
    assert.match(out, /^HTTP\/1\.1 404 /, address)
    assert.ok(out.endsWith('{"error":"Not found"}'), address)
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const res = await get(registry, '/@local%2flab-panel', { method })
    assert.equal(res.status, 405, method)
    assert.equal(res.headers.get('allow'), 'GET, HEAD')
  }
  // A query changes nothing, and names no file either.
  assert.equal((await get(registry, '/index.json?x=../../etc/passwd')).status, 200)
  // Loopback only.
  assert.equal(registry.url(), `http://127.0.0.1:${registry.port()}/`)
})

test('what is served follows the active plugins without a restart, and the archives of the others are deleted', async (t) => {
  const f = fixture()
  const registry = await started(t, f, { VERTEX_NATIVE_PLUGINS: 'lab,other' })
  const before = registry.packages().find((p) => p.name === '@local/lab-panel')
  assert.equal(fs.readdirSync(registry.cacheDir).length, 3)
  // The same files give the same archive, from the volume or made again.
  registry.rebuild()
  assert.equal(registry.packages().find((p) => p.name === '@local/lab-panel').integrity, before.integrity)
  for (const name of fs.readdirSync(registry.cacheDir)) fs.rmSync(path.join(registry.cacheDir, name))
  registry.rebuild()
  assert.equal(registry.packages().find((p) => p.name === '@local/lab-panel').integrity, before.integrity)
  // A new version of the bundle: one version is served, the new one.
  const pkg = JSON.parse(fs.readFileSync(path.join(f.lab, 'package.json'), 'utf8'))
  write(path.join(f.lab, 'package.json'), JSON.stringify({ ...pkg, version: '1.3.0' }))
  registry.rebuild()
  const doc = await (await get(registry, '/@local%2flab-panel')).json()
  assert.deepEqual(Object.keys(doc.versions), ['1.3.0'])
  assert.equal((await get(registry, '/@local/lab-panel/-/lab-panel-1.2.3.tgz')).status, 404)
  assert.equal((await get(registry, '/@local/lab-panel/-/lab-panel-1.3.0.tgz')).status, 200)
  // Deactivated: its link is gone, and so is its package.
  fs.rmSync(path.join(f.active, 'other'), { recursive: true })
  registry.rebuild()
  assert.equal((await get(registry, '/@local%2fother-b')).status, 404)
  assert.deepEqual(fs.readdirSync(registry.cacheDir).sort(), fs.readdirSync(registry.cacheDir).filter((n) => /^(lab-panel-1\.3\.0|vertex-kit-1\.0\.0)-[0-9a-f]{16}\.tgz$/.test(n)).sort())
  assert.equal(fs.readdirSync(registry.cacheDir).length, 2)
})

test('the plugin store says when its links changed, and a failure there does not undo the change', (t) => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  let calls = 0
  const logged = []
  const store = createPluginStore({ env: {}, authDir: path.join(root, 'auth'), dataDir: path.join(root, 'plugins'), coreModules: path.join(root, 'core'), log: (m) => logged.push(m), onSync: () => { calls++; if (calls === 2) throw new Error('no registry') } })
  // Nothing active and no folder yet: nothing changed.
  store.sync()
  assert.equal(calls, 0)
  fs.mkdirSync(path.join(root, 'plugins'))
  store.sync()
  assert.equal(calls, 1)
  store.sync()
  assert.equal(calls, 2)
  assert.match(logged.join('\n'), /no registry/)
})

test('the registry starts with the first native plugin, long after the gate, follows the choices and stops with the last', async (t) => {
  const f = fixture()
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }))
  const native = new Set()
  const logged = []
  const registry = createPluginRegistry({ env: {}, native: () => native, dataDir: f.dataDir, pluginsDir: [f.active], kitDir: f.kit, port: 0, log: (m) => logged.push(m) })
  t.after(() => registry.stop())
  // Nothing native at the gate's start: nothing listens.
  assert.equal(await registry.start(), false)
  assert.equal(await registry.follow(), false)
  assert.equal(registry.listening(), false)
  // An admin makes a plugin native: it listens and serves it, with no restart.
  native.add('lab')
  assert.equal(await registry.follow(), true)
  assert.equal(registry.listening(), true)
  assert.equal(registry.enabled, true)
  assert.deepEqual(registry.packages().map((p) => p.name).sort(), ['@local/lab-panel', '@local/vertex-kit'])
  assert.equal((await get(registry, '/@local%2flab-panel')).status, 200)
  assert.equal((await get(registry, '/@local%2fother-b')).status, 404)
  // A second one is served by the same server.
  const port = registry.port()
  native.add('other')
  assert.equal(await registry.follow(), true)
  assert.equal(registry.port(), port)
  assert.equal((await get(registry, '/@local%2fother-b')).status, 200)
  // Linked again, both: nothing is served and nothing listens.
  native.clear()
  const url = registry.url()
  assert.equal(await registry.follow(), false)
  assert.equal(registry.listening(), false)
  assert.deepEqual(registry.packages(), [])
  await assert.rejects(fetch(url + 'index.json'))
  assert.match(logged.join('\n'), /stopped listening/)
  // And native again later: it starts again.
  native.add('lab')
  assert.equal(await registry.follow(), true)
  assert.equal((await get(registry, '/@local%2flab-panel')).status, 200)
})

test('a port that is taken leaves the registry off and the gate starting', async (t) => {
  const f = fixture()
  const first = await started(t, f)
  const second = createPluginRegistry({ env: { VERTEX_NATIVE_PLUGINS: 'lab' }, dataDir: f.dataDir, pluginsDir: [f.active], kitDir: f.kit, port: first.port() })
  assert.equal(await second.start(), false)
  assert.match(second.problems()[0], /cannot listen on 127\.0\.0\.1:\d+ .*VERTEX_PLUGIN_REGISTRY_PORT/)
  second.stop()
})

test('the profile .npmrc names the registry for the @local scope and keeps every other line', (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, '.npmrc')
  assert.equal(writeRegistryNpmrc(dir, 4873), true)
  assert.equal(fs.readFileSync(file, 'utf8'), '@local:registry=http://127.0.0.1:4873/\nnoproxy=127.0.0.1,localhost\nupdate-notifier=false\n')
  assert.equal(writeRegistryNpmrc(dir, 4873), false)
  fs.writeFileSync(file, '; mine\nregistry=https://registry.example/\n@local:registry=http://127.0.0.1:1/\n//registry.example/:_authToken=abc\nnoproxy=internal.example\nupdate-notifier=true\n@other:registry=https://other.example/')
  fs.chmodSync(file, 0o640)
  assert.equal(writeRegistryNpmrc(dir, 5001), true)
  assert.equal(fs.readFileSync(file, 'utf8'), '; mine\nregistry=https://registry.example/\n@local:registry=http://127.0.0.1:5001/\n//registry.example/:_authToken=abc\nnoproxy=internal.example,127.0.0.1,localhost\nupdate-notifier=true\n@other:registry=https://other.example/\n')
  assert.equal(fs.statSync(file).mode & 0o777, 0o640)
  assert.equal(writeRegistryNpmrc(dir, 5001), false)
})

test('a files entry that ends in ** takes the files below it, at any depth', (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  write(path.join(dir, 'package.json'), JSON.stringify({ name: '@local/glob', version: '1.0.0', files: ['dist/**', 'lib/**/*.js'] }))
  write(path.join(dir, 'dist/index.js'), '')
  write(path.join(dir, 'dist/deep/er/x.css'), '')
  write(path.join(dir, 'lib/a.js'), '')
  write(path.join(dir, 'lib/sub/b.js'), '')
  write(path.join(dir, 'lib/sub/b.txt'), '')
  write(path.join(dir, 'other.js'), '')
  assert.deepEqual(packList(dir).map((x) => x.rel), ['dist/deep/er/x.css', 'dist/index.js', 'lib/a.js', 'lib/sub/b.js', 'package.json'])
})

test('Discover lists the registry index only while the profile has the Discover bundle, and the rest of the patch stays', async () => {
  const YAML = (await import('yaml')).default
  const { writeMarketIndex, marketIndexUrl, MARKET_BUNDLE } = await import('./plugin-registry.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'market-'))
  const patch = path.join(dir, 'cordis.patch.yml')
  const pkg = (bundles) => fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles } } }))
  fs.writeFileSync(patch, '# mine\n[]\n')
  pkg(['@deepseek-ai/dsh-base'])
  assert.equal(writeMarketIndex(dir, 4873, true, YAML), null)
  assert.equal(fs.readFileSync(patch, 'utf8'), '# mine\n[]\n')

  pkg(['@deepseek-ai/dsh-base', MARKET_BUNDLE])
  assert.equal(writeMarketIndex(dir, 4873, true, YAML), 'added')
  let doc = YAML.parse(fs.readFileSync(patch, 'utf8'))
  assert.deepEqual(doc, [{ id: 'plugin-market', config: { indexes: [marketIndexUrl(4873)] } }])
  assert.match(fs.readFileSync(patch, 'utf8'), /^# mine/)
  assert.equal(writeMarketIndex(dir, 4873, true, YAML), null)

  // An index the person added stays, before ours, and stays when ours goes.
  fs.writeFileSync(patch, '- id: shell\n  config:\n    x: 1\n- id: plugin-market\n  config:\n    indexes:\n      - https://example.com/index.json\n')
  assert.equal(writeMarketIndex(dir, 4873, true, YAML), 'added')
  doc = YAML.parse(fs.readFileSync(patch, 'utf8'))
  assert.deepEqual(doc[1].config.indexes, ['https://example.com/index.json', marketIndexUrl(4873)])
  assert.equal(writeMarketIndex(dir, 4873, false, YAML), 'removed')
  doc = YAML.parse(fs.readFileSync(patch, 'utf8'))
  assert.deepEqual(doc, [{ id: 'shell', config: { x: 1 } }, { id: 'plugin-market', config: { indexes: ['https://example.com/index.json'] } }])

  // Ours alone: the entry goes with it. And the bundle switched off takes it out too.
  fs.writeFileSync(patch, '[]\n')
  writeMarketIndex(dir, 4873, true, YAML)
  pkg(['@deepseek-ai/dsh-base'])
  assert.equal(writeMarketIndex(dir, 4873, true, YAML), 'removed')
  assert.deepEqual(YAML.parse(fs.readFileSync(patch, 'utf8')), [])
  assert.equal(writeMarketIndex(path.join(dir, 'none'), 4873, true, YAML), null)
})
