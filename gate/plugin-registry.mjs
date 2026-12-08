// The gate's own npm registry: the bundles of the plugins an admin activated, served as packages,
// so a person's dsh installs them the way it installs any other bundle (`dsh plugin --profile web
// add @local/<bundle>`, pluginManager/installBundle, the Discover tab) instead of having them
// linked into its profile by install-roadmap.mjs.
//
// Off while no plugin is native: the ids of VERTEX_NATIVE_PLUGINS (gate/plugins.mjs nativePluginIds)
// and the ones an admin chose on the Plugins page (gate/plugin-store.mjs nativeIds). With one or
// more, and only then, a server listens on 127.0.0.1:VERTEX_PLUGIN_REGISTRY_PORT (4873 when unset)
// and serves
//
//   GET /@local%2f<name>                    the packument of one package (also %2F, and a plain /)
//   GET /@local/<name>/-/<name>-<v>.tgz     its archive, at the address the packument gives
//   GET /index.json                         the market index (format 1) a dsh's Discover tab reads
//   anything else                           404 {"error":"Not found"}; other methods 405
//
// What is served is what is active: every bundle folder of every native plugin that the gate
// finds (the image's folder, then /data/plugins/active, as
// gate/plugins.mjs findPluginsIn), one version each (its package.json's), and the kit
// (@local/vertex-kit) those bundles depend on. The plugin store calls follow() when the active
// links or the native choices change: an activation, a deactivation or a plugin made native shows
// here without a restart, and the server starts with the first native plugin and stops with the last.
//
// No sign-in: every person's agent shares the container's network namespace and can read this
// port. So it serves plugin code and nothing else. An archive is written here, file by file, and
// not by `npm pack`: no subprocess, no npm cache or HOME to depend on in the image, the same bytes
// for the same files (a lockfile in a person's profile keeps the integrity it saw), and rules npm
// does not have: only regular files below the bundle folder, never through a link, and never an
// .env file, an .npmrc, a .git or a node_modules folder, listed in `files` or not. The values of
// the deployment's env are never read here.
//
// Archives are kept under <plugins data>/registry, named after the digest of the files they hold:
// a start finds the ones it made before, and one that is no longer served is deleted.

import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { findPluginsIn, nativePluginIds, pluginDirs } from './plugins.mjs'
import { iconOf } from './plugin-store.mjs'

export const SCOPE = '@local'
export const DEFAULT_PORT = 4873
const NAME = '[a-z0-9][a-z0-9._-]{0,99}'
const PACKAGE = new RegExp(`^${SCOPE}/(${NAME})$`)
const SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const PACKUMENT_PATH = new RegExp(`^/${SCOPE}(?:/|%2[fF])(${NAME})$`)
const TARBALL_PATH = new RegExp(`^/${SCOPE}/(${NAME})/-/([a-z0-9][0-9A-Za-z._+-]{0,199}\\.tgz)$`)
const MAX_FILES = 5000
const MAX_BYTES = 64 * 1024 * 1024
// The date npm gives every packed file, so an archive does not change with the day it is made.
const PACKED_AT = 499162500

/** The port the registry listens on and the profiles' .npmrc names: VERTEX_PLUGIN_REGISTRY_PORT, or 4873. */
export function registryPort(env = process.env) {
  const n = Number(env.VERTEX_PLUGIN_REGISTRY_PORT)
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : DEFAULT_PORT
}

export const registryUrl = (port) => `http://127.0.0.1:${port}/`

// Never packed, whatever `files` says: where secrets and other people's code usually are.
const never = (name) => name === 'node_modules' || name === '.git' || name === '.npmrc' || name.startsWith('.env')

/** One entry of a package.json `files` list as npm reads it: a path or a glob from the package's root, a folder with all it holds. */
function filesRule(entry) {
  const negated = entry.startsWith('!')
  const clean = (negated ? entry.slice(1) : entry).replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '')
  if (!clean || clean.split('/').some((part) => part === '..' || part === '.')) return null
  const source = clean.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => (m === '*' ? '[^/]*' : m === '?' ? '[^/]' : m === '**' ? '.*' : '(?:.*/)?'))
  return { negated, test: new RegExp(`^${source}(?:/.*)?$`) }
}

/**
 * The files an archive of the package in `dir` holds, sorted: [{rel, full, mode, size}]. Only
 * regular files below `dir` itself: a link is never followed nor packed.
 */
export function packList(dir) {
  const root = fs.realpathSync(dir)
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const rules = Array.isArray(manifest.files) ? manifest.files.filter((f) => typeof f === 'string').map(filesRule).filter(Boolean) : null
  const always = (rel) => rel === 'package.json' || /^(?:readme|licen[cs]e)(?:\.[^/]*)?$/i.test(rel) || (typeof manifest.main === 'string' && rel === path.posix.normalize(manifest.main))
  const wanted = (rel) => always(rel) || !rules || (rules.some((r) => !r.negated && r.test.test(rel)) && !rules.some((r) => r.negated && r.test.test(rel)))
  const out = []
  let bytes = 0
  const walk = (folder, prefix) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (never(entry.name)) continue
      const full = path.join(folder, entry.name), rel = prefix + entry.name
      if (entry.isDirectory()) { walk(full, rel + '/'); continue }
      if (!entry.isFile() || !wanted(rel)) continue
      const st = fs.lstatSync(full)
      if (!st.isFile()) continue
      bytes += st.size
      if (out.push({ rel, full, mode: st.mode & 0o111 ? 0o755 : 0o644, size: st.size }) > MAX_FILES || bytes > MAX_BYTES) throw new Error('the package is larger than a plugin bundle may be')
    }
  }
  walk(root, '')
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
}

/** One ustar header. A name longer than 100 bytes is split at a slash into prefix and name, as the format allows. */
function tarHeader(name, size, mode) {
  let prefix = ''
  if (Buffer.byteLength(name) > 100) {
    let at = -1
    for (let i = name.indexOf('/'); i !== -1; i = name.indexOf('/', i + 1)) {
      if (Buffer.byteLength(name.slice(0, i)) <= 155 && Buffer.byteLength(name.slice(i + 1)) <= 100) { at = i; break }
    }
    if (at === -1) throw new Error(`the path ${name} is too long for an archive`)
    prefix = name.slice(0, at)
    name = name.slice(at + 1)
  }
  const block = Buffer.alloc(512)
  const octal = (value, offset, length) => block.write(value.toString(8).padStart(length - 1, '0') + '\0', offset, length, 'ascii')
  block.write(name, 0, 100, 'utf8')
  octal(mode, 100, 8); octal(0, 108, 8); octal(0, 116, 8); octal(size, 124, 12); octal(PACKED_AT, 136, 12)
  block.fill(' ', 148, 156)
  block.write('0', 156, 1, 'ascii')
  block.write('ustar\0' + '00', 257, 8, 'ascii')
  block.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (const byte of block) sum += byte
  block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  return block
}

/** The npm archive (`package/...`, gzip) of the files packList gave, with what was read of each. */
function tarball(files) {
  const parts = []
  for (const file of files) {
    parts.push(tarHeader(`package/${file.rel}`, file.body.length, file.mode), file.body, Buffer.alloc((512 - (file.body.length % 512)) % 512))
  }
  parts.push(Buffer.alloc(1024))
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 })
}

/**
 * Points the dsh profile in `profileDir` at the registry for the @local scope: its .npmrc gets
 *
 *   @local:registry=http://127.0.0.1:<port>/   without it dsh asks the public registries for the name
 *   noproxy=127.0.0.1,localhost                the registry is never asked through the deployment's proxy
 *   update-notifier=false
 *
 * The file must be in the profile folder: that is where dsh runs pnpm. Every other line of an
 * existing file is kept, and a choice the person made for update-notifier too. True when it changed.
 */
export function writeRegistryNpmrc(profileDir, port) {
  const file = path.join(profileDir, '.npmrc')
  let before = ''
  try { before = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
  const lines = before.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const keyOf = (line) => (/^\s*[;#]/.test(line) || !line.includes('=') ? null : line.slice(0, line.indexOf('=')).trim())
  const set = (key, value, merge) => {
    const at = lines.findIndex((line) => keyOf(line) === key)
    if (at === -1) lines.push(`${key}=${value}`)
    else if (merge) lines[at] = `${key}=${merge(lines[at].slice(lines[at].indexOf('=') + 1).trim())}`
  }
  set(`${SCOPE}:registry`, registryUrl(port), () => registryUrl(port))
  set('noproxy', '127.0.0.1,localhost', (had) => [...new Set([...had.split(',').map((s) => s.trim()).filter(Boolean), '127.0.0.1', 'localhost'])].join(','))
  set('update-notifier', 'false', null)
  const after = lines.join('\n') + '\n'
  if (after === before) return false
  // An existing file keeps its mode: writing in place, not a rename.
  fs.writeFileSync(file, after, { mode: 0o600 })
  return true
}

/** The bundle that adds dsh's Discover tab (dsh-plugin-market); shipped switched off, a person turns it on. */
export const MARKET_BUNDLE = '@deepseek-ai/dsh-experimental-plugin-market-bundle'
/** The profile entry of dsh-plugin-market, whose `indexes` Discover lists. */
export const MARKET_ENTRY = 'plugin-market'
/** The address of this registry's market index, as a profile's Discover lists it. */
export const marketIndexUrl = (port) => `${registryUrl(port)}index.json`

/**
 * Lists this registry's market index in the Discover tab of the profile in `profileDir`, or takes it
 * out: `on` adds marketIndexUrl(port) to the `indexes` of the plugin-market entry of the profile's
 * cordis.patch.yml, after the indexes the person added; off removes it, and the entry when nothing else
 * is left in it. The address is added only while the profile has MARKET_BUNDLE among its bundles: a
 * patch row for an entry the profile does not load is refused by dsh. The rest of the file (comments,
 * other entries, what Settings or Discover wrote) stays as it is. `YAML` is the yaml package.
 * Returns 'added', 'removed' or null when nothing was written.
 */
export function writeMarketIndex(profileDir, port, on, YAML) {
  const file = path.join(profileDir, 'cordis.patch.yml')
  let before
  try { before = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e }
  if (on) {
    let bundles = []
    try { bundles = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8')).dsh?.profile?.bundles ?? [] } catch { return null }
    if (!Array.isArray(bundles) || !bundles.includes(MARKET_BUNDLE)) on = false
  }
  const url = marketIndexUrl(port)
  const doc = YAML.parseDocument(before)
  if (doc.errors.length) throw new Error(`${file} is not valid YAML: ${doc.errors[0].message}`)
  if (doc.contents === null || doc.contents === undefined) doc.contents = doc.createNode([])
  if (!YAML.isSeq(doc.contents)) throw new Error(`${file} is not a list of patch entries`)
  const items = doc.contents.items
  const at = items.findIndex((item) => YAML.isMap(item) && item.get('id') === MARKET_ENTRY)
  const listed = (entry) => {
    const indexes = entry?.getIn(['config', 'indexes'])
    return YAML.isSeq(indexes) ? indexes : null
  }
  if (on) {
    if (at === -1) {
      doc.contents.flow = false
      doc.contents.items.push(doc.createNode({ id: MARKET_ENTRY, config: { indexes: [url] } }))
    } else {
      const indexes = listed(items[at])
      if (indexes?.items.some((n) => (YAML.isScalar(n) ? n.value : n) === url)) return null
      if (indexes) indexes.items.push(doc.createNode(url))
      else items[at].setIn(['config', 'indexes'], doc.createNode([url]))
    }
  } else {
    if (at === -1) return null
    const indexes = listed(items[at])
    if (!indexes) return null
    const keep = indexes.items.filter((n) => (YAML.isScalar(n) ? n.value : n) !== url)
    if (keep.length === indexes.items.length) return null
    indexes.items = keep
    const config = items[at].get('config')
    if (!keep.length && YAML.isMap(config) && config.items.length === 1) {
      if (items[at].items.length === 2) items.splice(at, 1)
      else items[at].delete('config')
    }
  }
  // An existing file keeps its mode: writing in place, not a rename.
  fs.writeFileSync(file, String(doc))
  return on ? 'added' : 'removed'
}

export function createPluginRegistry({
  env = process.env,
  dataDir = env.VERTEX_PLUGINS_DATA_DIR || '/data/plugins',
  pluginsDir = pluginDirs(env),
  kitDir = '/opt/harness/kit',
  // A set, or a function that gives the set as it is now (the store's nativeIds).
  native = nativePluginIds(env),
  port = registryPort(env),
  // true: the port is taken at start and kept, native plugin or not (the gate does). Whoever
  // holds that port is who every dsh installs from: it must be the gate from before the first
  // agent runs, never a process an agent started while nothing listened there.
  hold = false,
  log = () => {},
} = {}) {
  const nativeNow = () => { try { return new Set(typeof native === 'function' ? native() : native) } catch (e) { log(`plugin registry: ${e.message}`); return new Set() } }
  const enabled = () => nativeNow().size > 0
  const cacheDir = path.join(dataDir, 'registry')
  let server = null
  let listening = port
  let problems = []
  // name -> {name, version, file, path, size, plugin, packument}; and the index, as it is sent.
  let served = new Map()
  let index = null

  /** One package folder, packed (or found packed) under cacheDir. `inside`: the folder it may not leave. */
  function pack(dir, inside) {
    const root = fs.realpathSync(dir), fence = fs.realpathSync(inside)
    if (root !== fence && !root.startsWith(fence + path.sep)) throw new Error('its folder is outside its plugin')
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const short = PACKAGE.exec(typeof manifest?.name === 'string' ? manifest.name : '')?.[1]
    if (!short) throw new Error(`its package.json needs a name in the ${SCOPE} scope`)
    if (typeof manifest.version !== 'string' || !SEMVER.test(manifest.version)) throw new Error(`${manifest.name} needs a version (x.y.z) in its package.json`)
    const files = packList(root)
    const digest = crypto.createHash('sha256')
    for (const file of files) {
      file.body = fs.readFileSync(file.full)
      digest.update(`${file.rel}\0${file.mode}\0${file.body.length}\0`).update(file.body)
    }
    const file = `${short}-${manifest.version}.tgz`
    const kept = path.join(cacheDir, `${short}-${manifest.version}-${digest.digest('hex').slice(0, 16)}.tgz`)
    if (!fs.existsSync(kept)) {
      const tmp = `${kept}.${process.pid}.tmp`
      fs.writeFileSync(tmp, tarball(files), { mode: 0o644 })
      fs.renameSync(tmp, kept)
    }
    // What is announced is read back from what is sent: the archive on the volume.
    const bytes = fs.readFileSync(kept)
    return {
      name: manifest.name, version: manifest.version, manifest, file, path: kept, size: bytes.length,
      shasum: crypto.createHash('sha1').update(bytes).digest('hex'),
      integrity: 'sha512-' + crypto.createHash('sha512').update(bytes).digest('base64'),
      time: fs.statSync(kept).mtime,
    }
  }

  function packument(p, origin) {
    const at = p.time.toISOString()
    return {
      _id: p.name, name: p.name,
      'dist-tags': { latest: p.version },
      versions: { [p.version]: { ...p.manifest, _id: `${p.name}@${p.version}`, dist: { tarball: `${origin}${p.name}/-/${p.file}`, shasum: p.shasum, integrity: p.integrity } } },
      time: { created: at, modified: at, [p.version]: at },
    }
  }

  /** The market index (dsh-plugin-market-index, format 1): one entry per bundle of a plugin; the kit is a package, not a bundle. */
  function marketIndex(packages, origin) {
    const text = (s) => (typeof s === 'string' && s.trim() ? { en: s.trim() } : undefined)
    return {
      format: 1,
      title: { en: 'Vertex plugins', fr: 'Plugins Vertex' },
      description: { en: 'The plugins activated on this Vertex harness.' },
      metadata: { labels: { vertex: { title: { en: 'Vertex' } } } },
      plugins: packages.filter((p) => p.plugin).map((p) => ({
        name: p.name,
        title: text(p.plugin.bundles.length > 1 ? `${p.plugin.name}: ${p.name.slice(SCOPE.length + 1)}` : p.plugin.name),
        description: text(p.plugin.description) ?? text(p.manifest.description),
        author: 'Vertex',
        ...(p.plugin.icon ? { icon: p.plugin.icon } : {}),
        metadata: { labels: ['vertex'], keywords: Array.isArray(p.manifest.keywords) ? p.manifest.keywords.filter((k) => typeof k === 'string') : [] },
        versions: [{
          version: p.version,
          publishTimestamp: Math.floor(p.time.getTime() / 1000),
          source: { type: 'npm', registry: origin },
          ...(typeof p.manifest.engines?.dsh === 'string' ? { engines: { dsh: p.manifest.engines.dsh } } : {}),
        }],
      })),
    }
  }

  /**
   * Makes what is served match what is active now. Never throws: a package that cannot be packed is
   * left out and said in problems(), and the others are served.
   */
  function rebuild() {
    const native = nativeNow()
    if (!native.size) { served = new Map(); index = null; return (problems = []) }
    const found = [], next = new Map()
    try {
      fs.mkdirSync(cacheDir, { recursive: true, mode: 0o755 })
      const sources = []
      for (const plugin of findPluginsIn([pluginsDir].flat()).found) {
        if (!native.has(plugin.id)) continue
        const icon = iconOf(plugin.dir)
        for (const dir of plugin.bundles) sources.push({ dir, inside: plugin.dir, plugin: icon ? { ...plugin, icon } : plugin })
      }
      if (fs.existsSync(path.join(kitDir, 'package.json'))) sources.push({ dir: kitDir, inside: kitDir, plugin: null })
      for (const { dir, inside, plugin } of sources) {
        try {
          const p = pack(dir, inside)
          if (next.has(p.name)) throw new Error(`another served package is already named ${p.name}`)
          next.set(p.name, { ...p, plugin })
        } catch (e) { found.push(`The plugin registry does not serve ${plugin ? `a bundle of ${plugin.name}` : 'the kit'} (${dir}): ${e.message}`) }
      }
      const origin = registryUrl(listening)
      for (const p of next.values()) p.packument = Buffer.from(JSON.stringify(packument(p, origin)))
      index = Buffer.from(JSON.stringify(marketIndex([...next.values()], origin)))
      served = next
      const keep = new Set([...next.values()].map((p) => path.basename(p.path)))
      for (const name of fs.readdirSync(cacheDir)) if (!keep.has(name) && /\.tgz(?:\.\d+\.tmp)?$/.test(name)) fs.rmSync(path.join(cacheDir, name), { force: true })
    } catch (e) { found.push(`The plugin registry could not be rebuilt: ${e.message}`) }
    problems = found
    for (const p of problems) log(`plugins: ${p}`)
    return problems
  }

  function handle(req, res) {
    const send = (status, body, type = 'application/json', more = {}) => {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
      res.writeHead(status, { 'content-type': type, 'content-length': buf.length, 'x-content-type-options': 'nosniff', ...more })
      res.end(req.method === 'HEAD' ? undefined : buf)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'Read-only' }, 'application/json', { allow: 'GET, HEAD' })
    // The address is only ever compared with what is served: it never names a file.
    const url = String(req.url || '').split('?')[0]
    if (url === '/index.json' && index) return send(200, index)
    const doc = PACKUMENT_PATH.exec(url)
    if (doc && served.has(`${SCOPE}/${doc[1]}`)) return send(200, served.get(`${SCOPE}/${doc[1]}`).packument)
    const tar = TARBALL_PATH.exec(url)
    const hit = tar ? served.get(`${SCOPE}/${tar[1]}`) : null
    if (hit && hit.file === tar[2]) {
      return fs.readFile(hit.path, (e, bytes) => (e ? send(404, { error: 'Not found' }) : send(200, bytes, 'application/octet-stream')))
    }
    return send(404, { error: 'Not found' })
  }

  /**
   * Listens (loopback only) and builds what is served. Never throws: a port that is taken leaves
   * the registry off, said in problems(), and the gate starts without it. True when it listens.
   */
  async function start() {
    if (server) { rebuild(); return true }
    if (!enabled() && !hold) return false
    const s = http.createServer((req, res) => {
      try { handle(req, res) } catch (e) { log(`plugin registry: ${e.message}`); try { res.destroy() } catch {} }
    })
    try {
      await new Promise((resolve, reject) => { s.once('error', reject); s.listen(port, '127.0.0.1', resolve) })
    } catch (e) {
      problems = [`The plugin registry is off: it cannot listen on 127.0.0.1:${port} (${e.message}). Set VERTEX_PLUGIN_REGISTRY_PORT to a free port.`]
      log(`plugins: ${problems[0]}`)
      return false
    }
    s.on('error', (e) => log(`plugin registry: ${e.message}`))
    server = s
    listening = s.address().port
    rebuild()
    log(`plugin registry on ${registryUrl(listening)} serving ${[...served.values()].map((p) => `${p.name}@${p.version}`).join(', ') || 'nothing'}`)
    return true
  }

  function stop() {
    const s = server
    server = null
    if (!s) return
    s.close()
    s.closeAllConnections?.()
  }

  /**
   * After the active links or the native choices changed: listens when a first plugin is native
   * (a start later than the gate's works the same), serves what is native now, and stops
   * listening when nothing is. One change at a time, in the order asked. Never throws.
   */
  let following = Promise.resolve()
  function follow() {
    following = following.then(async () => {
      if (!enabled()) {
        rebuild()
        if (hold) return server ? true : start()
        if (server) { stop(); log('plugin registry: no plugin is native any more, it stopped listening') }
        return false
      }
      return start()
    }).catch((e) => { log(`plugin registry: ${e.message}`); return false })
    return following
  }

  return {
    get enabled() { return enabled() }, cacheDir, start, stop, rebuild, follow, handle,
    listening: () => Boolean(server),
    port: () => listening,
    url: () => registryUrl(listening),
    problems: () => [...problems],
    /** What is served now: [{name, version, plugin (its id, null for the kit), size, shasum, integrity}]. */
    packages: () => [...served.values()].map((p) => ({ name: p.name, version: p.version, plugin: p.plugin?.id ?? null, size: p.size, shasum: p.shasum, integrity: p.integrity })),
  }
}
