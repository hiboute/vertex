// The Plugins page's store: which plugins this deployment runs, picked by an admin from a catalog.
//
// The catalog is the newest release of a plugins repository (VERTEX_PLUGINS_REPO, for example
// hiboute/vertex-plugins; VERTEX_PLUGINS_RELEASE pins a tag): its asset `index.json` lists each
// plugin with its version and the archive (another asset of the release) that holds it, built:
//
//   { "format": 1, "plugins": [{ "id", "name", "description", "version", "asset", "sha256", "size" }] }
//
// A private repository is read with VERTEX_PLUGINS_TOKEN (read-only, from the deployment's secrets like the
// rest of the env). Nothing here runs plugin code: the gate loads what is active at its start.
//
// On the volume:
//   <auth>/plugins.json                which plugins are active, at which version, who chose it,
//                                       and which ones each dsh installs natively (`native`, below)
//   /data/plugins/store/<id>/<version>/ the plugin as its archive holds it, root's, readable by all
//   /data/plugins/active/<id>           a link to the active version: what the gate and
//                                       install-roadmap.mjs read (gate/plugins.mjs pluginDirs)
//   /data/plugins/node_modules          a link to the core's, so a plugin imports `vertex-core/...`
//                                       (its gate code) and `@local/vertex-kit/...` (the code it
//                                       runs in a person's dsh): the kit is linked in the core's
//                                       node_modules, by the image and again by `sync` below
//
// Turning a plugin off takes its link away; its data (what it keeps in the people's dsh homes and
// in the auth folder) is never touched, so turning it on again finds everything as it was. The
// change applies at the gate's next start, which the page offers.
//
// VERTEX_PLUGINS_SEED (ids, comma separated) says which plugins start active, so a deployment that
// had plugins in its image keeps them through the switch. An id is brought in once, the first time
// the gate sees it there (`seeded` in plugins.json): a part of the core that becomes a plugin is
// added to the seed and comes in at the next start, and a plugin an admin turned off stays off.
//
// `native` in plugins.json (id -> true|false) is an admin's choice of how a plugin's bundles reach
// the people's dsh: linked into each profile (false, or no entry), or installed by each dsh from the
// gate's registry (true; gate/plugin-registry.mjs, install-roadmap.mjs). It is kept apart from
// `wanted`: a plugin the image ships has no entry there, and the choice outlives an update or a
// deactivation. The ids of VERTEX_NATIVE_PLUGINS are native whatever is stored (nativeIds()).
//
// `declared` in plugins.json (id -> {hash, at, by}) is the `vertex` block an admin approved for a
// plugin that declares its part in the gate (gate/declared-gate.mjs): the hash of the block as it
// was shown. At each start the gate carries out the block of a plugin whose approval matches, and
// does not load its gate module; a block with another hash (an update changed it) is not used, the
// module runs again if the plugin ships one, and the page asks for a new approval. Like `native`,
// it outlives an update or a deactivation. VERTEX_DECLARED_GATE (ids) is the deployment's own way to
// keep a plugin's module from ever loading; its block still runs only once approved.
//
// `copies` in plugins.json (id -> {list: [{key, port, uid, at, by}], uids: {key: uid}}) is the copies
// of a plugin's own dsh an admin added (gate/agent.mjs, a block whose "agent" has "copies"): the name
// the admin chose, and the port and the Linux user it was given then, the same at every start. `uids`
// keeps the user of every name that was ever added, removed ones too: the folder a removed copy left
// is still that user's, so the same name added again finds it its own, and no other name is ever
// given that user. It outlives an update, a withdrawal and a deactivation, as the folders do.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { declaredGateIds, nativePluginIds, readManifest } from './plugins.mjs'
import { declaredState, describeBlock, readDeclared } from './declared-gate.mjs'
import { AGENT_COPY_UIDS, AGENT_PORTS, COPY_KEY } from './agent.mjs'

const run = promisify(execFile)
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/
const ASSET = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/
const SHA = /^[0-9a-f]{64}$/
const MAX_ARCHIVE = 300 * 1024 * 1024
const MAX_INDEX = 2 * 1024 * 1024
const CATALOG_MS = 5 * 60 * 1000

export class PluginError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

/** An index.json as written, checked: throws a sentence that says what is wrong. */
export function readIndex(raw) {
  if (!raw || typeof raw !== 'object' || raw.format !== 1 || !Array.isArray(raw.plugins)) throw new PluginError('The catalog index is not format 1 with a list of plugins.', 502)
  const seen = new Set()
  return raw.plugins.map((p, i) => {
    const where = `plugin ${i + 1} of the catalog`
    if (!p || typeof p.id !== 'string' || !ID.test(p.id)) throw new PluginError(`${where} has no valid id.`, 502)
    if (seen.has(p.id)) throw new PluginError(`The catalog lists ${p.id} twice.`, 502)
    seen.add(p.id)
    if (typeof p.version !== 'string' || !VERSION.test(p.version)) throw new PluginError(`${p.id} has no valid version in the catalog.`, 502)
    if (typeof p.asset !== 'string' || !ASSET.test(p.asset)) throw new PluginError(`${p.id} has no valid archive name in the catalog.`, 502)
    if (typeof p.sha256 !== 'string' || !SHA.test(p.sha256)) throw new PluginError(`${p.id} has no valid sha256 in the catalog.`, 502)
    return {
      id: p.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 80) : p.id,
      description: typeof p.description === 'string' ? p.description.slice(0, 400) : '',
      version: p.version, asset: p.asset, sha256: p.sha256,
      size: Number.isFinite(p.size) ? p.size : null,
      icon: iconData(p.icon),
    }
  })
}

/** Upstream's limit on an inline plugin icon (dsh-plugin-market-index MAX_INLINE_ICON_BYTES). */
export const MAX_ICON_BYTES = 32 * 1024
const ICON_URL = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/

/** An icon as a catalog or a page may carry it: an SVG data URL under the size limit, else null. */
export function iconData(value) {
  if (typeof value !== 'string' || !ICON_URL.test(value)) return null
  return Buffer.from(value.slice(value.indexOf(',') + 1), 'base64').length <= MAX_ICON_BYTES ? value : null
}

/**
 * The icon of the plugin in `dir`: the `icon.svg` of its first bundle that has one (the file dsh shows
 * on its own Plugins page), as an SVG data URL, or null. Read from disk only: never through a link
 * that leaves the bundle, never a file over the size limit.
 */
export function iconOf(dir) {
  let manifest
  try { manifest = readManifest(dir) } catch { return null }
  for (const bundle of manifest.bundles) {
    const file = path.join(bundle, 'icon.svg')
    try {
      const real = fs.realpathSync(file)
      if (!real.startsWith(fs.realpathSync(bundle) + path.sep)) continue
      const stat = fs.statSync(real)
      if (!stat.isFile() || stat.size > MAX_ICON_BYTES) continue
      const bytes = fs.readFileSync(real)
      if (!/<svg[\s>]/.test(bytes.toString('utf8'))) continue
      return `data:image/svg+xml;base64,${bytes.toString('base64')}`
    } catch { /* no icon in this bundle */ }
  }
  return null
}

const seedOf = (value) => String(value || '').split(',').map((s) => s.trim()).filter((s) => ID.test(s))

export function createPluginStore({
  env = process.env,
  authDir,
  dataDir = env.VERTEX_PLUGINS_DATA_DIR || '/data/plugins',
  coreModules = '/opt/harness/node_modules',
  kitDir = path.resolve(coreModules, '..', 'kit'),
  log = () => {},
  fetchImpl = fetch,
  now = () => Date.now(),
  tar = (args) => run('tar', args, { maxBuffer: 1024 * 1024 }),
  // Called after the active links changed (an activation, a deactivation, the start): the gate's
  // registry (gate/plugin-registry.mjs) serves the active plugins and follows them without a restart.
  onSync = () => {},
} = {}) {
  const file = path.join(authDir, 'plugins.json')
  const storeDir = path.join(dataDir, 'store')
  const activeDir = path.join(dataDir, 'active')
  const repo = String(env.VERTEX_PLUGINS_REPO || '').trim()
  const release = String(env.VERTEX_PLUGINS_RELEASE || '').trim()
  const token = String(env.VERTEX_PLUGINS_TOKEN || '').trim()
  const api = String(env.VERTEX_PLUGINS_API || 'https://api.github.com').replace(/\/+$/, '')
  let cached = null
  let problems = []
  let loaded = null
  // The approved blocks as plugins.json has them, read once per change: asked at each request of a declared gate part.
  let approvals = null
  // The copies of each plugin's own dsh, read once per change as well.
  let copyLists = null
  // How each gate part runs since this start (markGates): id -> {mode: 'declared', hash} | {mode: 'code'}.
  let loadedGates = null

  function read() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      const wanted = {}
      for (const [id, w] of Object.entries(raw?.wanted ?? {})) {
        if (ID.test(id) && w && typeof w.version === 'string' && VERSION.test(w.version)) wanted[id] = { version: w.version, at: w.at ?? null, by: w.by ?? null, name: typeof w.name === 'string' ? w.name : id }
      }
      const history = Array.isArray(raw?.history) ? raw.history.slice(-50) : []
      // The ids the seed has already brought in (a file from before this list: what it activated then,
      // as its history says, and what is active).
      const seeded = new Set(Array.isArray(raw?.seeded) ? raw.seeded.filter((id) => typeof id === 'string' && ID.test(id))
        : [...history.filter((h) => h?.action === 'seed').flatMap((h) => (Array.isArray(h.ids) ? h.ids : [])), ...Object.keys(wanted)])
      const native = {}
      for (const [id, on] of Object.entries(raw?.native ?? {})) if (ID.test(id) && typeof on === 'boolean') native[id] = on
      const declared = {}
      for (const [id, a] of Object.entries(raw?.declared ?? {})) if (ID.test(id) && a && typeof a.hash === 'string' && SHA.test(a.hash)) declared[id] = { hash: a.hash, at: a.at ?? null, by: a.by ?? null }
      // Only what a copy can be is read: a name, a port and a user of the ones copies are given, none of them twice.
      const copies = {}
      const ports = new Set(), users = new Set()
      const user = (uid) => Number.isInteger(uid) && uid >= AGENT_COPY_UIDS.min && uid <= AGENT_COPY_UIDS.max
      for (const [id, c] of Object.entries(raw?.copies ?? {})) {
        if (!ID.test(id) || !c || typeof c !== 'object') continue
        const uids = {}
        for (const [key, uid] of Object.entries(c.uids ?? {})) if (COPY_KEY.test(key) && user(uid) && !users.has(uid)) { uids[key] = uid; users.add(uid) }
        const list = []
        for (const one of Array.isArray(c.list) ? c.list : []) {
          if (!one || typeof one.key !== 'string' || !COPY_KEY.test(one.key) || list.some((o) => o.key === one.key)) continue
          if (uids[one.key] !== one.uid || !Number.isInteger(one.port) || one.port < AGENT_PORTS.min || one.port > AGENT_PORTS.max || ports.has(one.port)) continue
          ports.add(one.port)
          list.push({ key: one.key, port: one.port, uid: one.uid, at: one.at ?? null, by: one.by ?? null })
        }
        copies[id] = { list, uids }
      }
      return { exists: true, wanted, history, seeded: [...seeded], native, declared, copies }
    } catch (e) {
      if (e.code === 'ENOENT') return { exists: false, wanted: {}, history: [], seeded: [], native: {}, declared: {}, copies: {} }
      throw new PluginError(`plugins.json cannot be read: ${e.message}`, 500)
    }
  }
  function write(state) {
    fs.mkdirSync(authDir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, wanted: state.wanted, seeded: state.seeded ?? [], native: state.native ?? {}, declared: state.declared ?? {}, ...(Object.keys(state.copies ?? {}).length ? { copies: state.copies } : {}), history: state.history.slice(-50) }, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(tmp, file)
    approvals = null
    copyLists = null
  }

  const headers = (accept) => ({ accept, 'user-agent': 'vertex-harness', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) })
  async function get(url, accept, limit) {
    const res = await fetchImpl(url, { headers: headers(accept), redirect: 'follow', signal: AbortSignal.timeout(120_000) })
    if (!res.ok) throw new PluginError(res.status === 404 ? `The plugins repository ${repo} or its release was not found (is VERTEX_PLUGINS_TOKEN set and allowed to read it?).` : `GitHub answered ${res.status} for the plugin catalog.`, 502)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > limit) throw new PluginError('A plugin file is larger than allowed.', 502)
    return buf
  }

  /** The release the catalog comes from, with its index; cached five minutes. */
  async function catalog({ fresh = false } = {}) {
    if (!repo) throw new PluginError('No plugin catalog is set up: VERTEX_PLUGINS_REPO is empty.', 409)
    if (!fresh && cached && now() - cached.at < CATALOG_MS) return cached.value
    const rel = JSON.parse((await get(`${api}/repos/${repo}/releases/${release ? `tags/${encodeURIComponent(release)}` : 'latest'}`, 'application/vnd.github+json', MAX_INDEX)).toString('utf8'))
    const assets = new Map((rel.assets ?? []).map((a) => [a.name, a]))
    const index = assets.get('index.json')
    if (!index) throw new PluginError(`The release ${rel.tag_name} of ${repo} has no index.json.`, 502)
    const plugins = readIndex(JSON.parse((await get(index.url, 'application/octet-stream', MAX_INDEX)).toString('utf8')))
    for (const p of plugins) if (!assets.has(p.asset)) throw new PluginError(`The release ${rel.tag_name} lacks ${p.asset}, the archive of ${p.id}.`, 502)
    const value = { tag: rel.tag_name, publishedAt: rel.published_at ?? null, plugins, assets }
    cached = { at: now(), value }
    return value
  }

  const versionDir = (id, version) => path.join(storeDir, id, version)
  const isInstalled = (id, version) => fs.existsSync(path.join(versionDir(id, version), 'plugin.json'))

  /** Downloads, checks and unpacks one catalog entry into the store; nothing is run. */
  async function install(entry, cat) {
    if (isInstalled(entry.id, entry.version)) return versionDir(entry.id, entry.version)
    const asset = cat.assets.get(entry.asset)
    const buf = await get(asset.url, 'application/octet-stream', MAX_ARCHIVE)
    const sum = crypto.createHash('sha256').update(buf).digest('hex')
    if (sum !== entry.sha256) throw new PluginError(`The archive of ${entry.id} does not match the catalog (sha256).`, 502)
    fs.mkdirSync(storeDir, { recursive: true, mode: 0o755 })
    const work = fs.mkdtempSync(path.join(storeDir, '.unpack-'))
    try {
      const archive = path.join(work, 'archive.tgz')
      fs.writeFileSync(archive, buf, { mode: 0o600 })
      const into = path.join(work, 'out')
      fs.mkdirSync(into)
      // GNU tar keeps out of the folder: no absolute names, no `..`; owners are never taken from the archive.
      await tar(['-xzf', archive, '-C', into, '--no-same-owner', '--no-overwrite-dir'])
      const top = fs.readdirSync(into)
      if (top.length !== 1 || top[0] !== entry.id) throw new PluginError(`The archive of ${entry.id} must hold one folder named ${entry.id}.`, 502)
      const unpacked = path.join(into, entry.id)
      for (const name of walk(unpacked)) {
        const st = fs.lstatSync(name)
        if (st.isSymbolicLink()) {
          const target = path.resolve(path.dirname(name), fs.readlinkSync(name))
          if (target !== unpacked && !target.startsWith(unpacked + path.sep)) throw new PluginError(`The archive of ${entry.id} links outside itself.`, 502)
        } else fs.chmodSync(name, (st.mode & 0o777 & ~0o022) | (st.isDirectory() || st.mode & 0o100 ? 0o555 : 0o444))
      }
      const manifest = readManifest(unpacked)
      if (manifest.id !== entry.id) throw new PluginError(`The archive of ${entry.id} holds the plugin ${manifest.id}.`, 502)
      fs.mkdirSync(path.join(storeDir, entry.id), { recursive: true, mode: 0o755 })
      const dest = versionDir(entry.id, entry.version)
      fs.rmSync(dest, { recursive: true, force: true })
      fs.renameSync(unpacked, dest)
      log(`plugins: installed ${entry.id} ${entry.version}`)
      return dest
    } finally { fs.rmSync(work, { recursive: true, force: true }) }
  }
  function* walk(dir) {
    yield dir
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) yield* walk(full)
      else yield full
    }
  }

  /**
   * The kit (@local/vertex-kit, the core's kit/ folder) in the core's node_modules, where a plugin
   * linked from /data/plugins finds it. The image makes this link; it is made here when it is
   * missing (a checkout, an image built before the kit), and a failure only leaves it missing.
   */
  function linkKit() {
    const dest = path.join(coreModules, '@local', 'vertex-kit')
    try {
      if (!fs.existsSync(kitDir) || fs.existsSync(dest)) return
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      try { fs.unlinkSync(dest) } catch (e) { if (e.code !== 'ENOENT') throw e }
      fs.symlinkSync(kitDir, dest)
    } catch (e) { log(`plugins: the kit is not linked in ${coreModules}: ${e.message}`) }
  }

  /** Makes /data/plugins/active match plugins.json (installed versions only) and drops other versions. */
  function sync(state = read(), { prune = false } = {}) {
    if (!Object.keys(state.wanted).length && !fs.existsSync(dataDir)) return
    fs.mkdirSync(activeDir, { recursive: true, mode: 0o755 })
    fs.chmodSync(dataDir, 0o755)
    try { fs.symlinkSync(coreModules, path.join(dataDir, 'node_modules')) } catch (e) { if (e.code !== 'EEXIST') throw e }
    linkKit()
    for (const name of fs.readdirSync(activeDir)) {
      const w = state.wanted[name]
      const link = path.join(activeDir, name)
      let to = null
      try { to = fs.readlinkSync(link) } catch {}
      if (!w || !isInstalled(name, w.version) || to !== versionDir(name, w.version)) fs.rmSync(link, { recursive: true, force: true })
    }
    for (const [id, w] of Object.entries(state.wanted)) {
      if (!isInstalled(id, w.version)) continue
      try { fs.symlinkSync(versionDir(id, w.version), path.join(activeDir, id)) } catch (e) { if (e.code !== 'EEXIST') throw e }
    }
    // Code of older versions of an active plugin (data is elsewhere and stays), at a start only:
    // the running gate may still read files of the version it loaded until it restarts.
    if (prune && fs.existsSync(storeDir)) {
      for (const id of fs.readdirSync(storeDir)) {
        if (id.startsWith('.')) continue
        // A deactivated plugin keeps its code too, so it comes back without the catalog.
        if (!state.wanted[id]) continue
        for (const version of fs.readdirSync(path.join(storeDir, id))) if (state.wanted[id].version !== version) fs.rmSync(versionDir(id, version), { recursive: true, force: true })
      }
    }
    // What follows the links never undoes the change that made them.
    try { onSync() } catch (e) { log(`plugins: after the links changed: ${e.message}`) }
  }

  const record = (state, change) => { state.history.push({ at: new Date(now()).toISOString(), ...change }) }

  /**
   * Before the gate finds its plugins: the first start's seed, then every active plugin that is
   * not on the volume yet is fetched. Never throws: what failed is in problems(), and the gate
   * starts with the plugins it has.
   */
  async function ensure() {
    problems = []
    try {
      const state = read()
      const seed = seedOf(env.VERTEX_PLUGINS_SEED)
      // A seed id seen for the first time: the first start's, or a part of the core that became a plugin
      // (its id added to the seed). Brought in once: a plugin an admin turned off later stays off.
      const fresh = seed.filter((id) => !state.seeded.includes(id))
      const missing = Object.entries(state.wanted).filter(([id, w]) => !isInstalled(id, w.version))
      if (fresh.length || missing.length) {
        const cat = await catalog({ fresh: true })
        if (fresh.length) {
          for (const id of fresh) {
            const entry = cat.plugins.find((p) => p.id === id)
            // Tried once, as the first start always did: a seed that names a plugin the catalog lacks is a typo.
            state.seeded.push(id)
            if (!entry) { problems.push(`The plugin ${id} (VERTEX_PLUGINS_SEED) is not in the catalog ${cat.tag}.`); continue }
            state.wanted[id] = { version: entry.version, name: entry.name, at: new Date(now()).toISOString(), by: null }
          }
          record(state, { action: 'seed', ids: fresh.filter((id) => state.wanted[id]), tag: cat.tag })
          write(state)
        }
        for (const [id, w] of Object.entries(state.wanted)) {
          if (isInstalled(id, w.version)) continue
          const entry = cat.plugins.find((p) => p.id === id && p.version === w.version) ?? cat.plugins.find((p) => p.id === id)
          if (!entry) { problems.push(`${w.name || id} is active but no longer in the catalog ${cat.tag}.`); continue }
          if (entry.version !== w.version) { state.wanted[id] = { ...w, version: entry.version }; write(state); record(state, { action: 'refetch', id, version: entry.version }) }
          try { await install(entry, cat) } catch (e) { problems.push(`${entry.name} ${entry.version} could not be installed: ${e.message}`) }
        }
      }
      sync(read(), { prune: true })
    } catch (e) {
      problems.push(`The plugins could not be prepared: ${e.message}`)
      try { sync(read()) } catch {}
    }
    for (const p of problems) log(`plugins: ${p}`)
    return problems
  }

  /** What the gate runs now (its plugins at its start), to tell a restart that is needed. */
  function markLoaded(manifests) {
    loaded = new Map(manifests.map((m) => [m.id, m.dir.startsWith(activeDir + path.sep) ? { from: 'store', version: path.basename(fs.realpathSync(m.dir)) } : { from: 'image', version: null }]))
  }

  async function activate(id, by) {
    let entry
    try {
      const cat = await catalog({ fresh: true })
      entry = cat.plugins.find((p) => p.id === id)
      if (!entry) throw new PluginError(`There is no plugin ${id} in the catalog.`, 404)
      await install(entry, cat)
    } catch (e) {
      // The catalog cannot be read: a plugin that was active before comes back from the volume.
      const kept = fs.existsSync(path.join(storeDir, id)) ? fs.readdirSync(path.join(storeDir, id)).filter((v) => isInstalled(id, v)) : []
      if (e.status === 404 || kept.length !== 1) throw e
      const manifest = readManifest(versionDir(id, kept[0]))
      entry = { id, name: manifest.name, version: kept[0] }
    }
    const state = read()
    const before = state.wanted[id]?.version ?? null
    state.wanted[id] = { version: entry.version, name: entry.name, at: new Date(now()).toISOString(), by }
    record(state, { action: before ? (before === entry.version ? 'activate' : 'update') : 'activate', id, version: entry.version, from: before, by })
    write(state)
    sync(state)
    return { id, name: entry.name, version: entry.version, from: before }
  }

  /**
   * Brings every active plugin to the catalog's version, as an admin's Update would (`by`: 'auto').
   * An update is left for an admin when it would change what runs in the harness without them: a
   * declared block that was approved and is not the same any more, or a part in the harness that
   * runs now and would be off until an approval. It applies at the next restart, like any update.
   * Returns `{updated: [{id, name, version, from}], held: [{id, name, version, why}]}`; never throws
   * for one plugin: what fails is held with its reason.
   */
  async function autoUpdate({ builtin = [], approve = false } = {}) {
    const updated = [], held = []
    const cat = await catalog({ fresh: true })
    for (const [id, w] of Object.entries(read().wanted)) {
      const entry = cat.plugins.find((p) => p.id === id)
      if (!entry || entry.version === w.version) continue
      try {
        await install(entry, cat)
        const state = read()
        const before = manifestOf(id, state, builtin)
        const after = readManifest(versionDir(id, entry.version))
        let why = heldBecause(before, after, state)
        let approved = null
        // Auto-approve (VERTEX_PLUGINS_AUTO_APPROVE): the new declared block is approved as an admin
        // would, by 'auto', when it is a valid one; a refused block is still held.
        if (why && approve) {
          const found = readDeclared(after)
          if (found.spec) {
            state.declared[id] = { hash: found.hash, at: new Date(now()).toISOString(), by: 'auto' }
            record(state, { action: 'approve-gate', id, hash: found.hash.slice(0, 12), by: 'auto' })
            approved = found.hash
            why = heldBecause(before, after, state)
          }
        }
        if (why) { held.push({ id, name: entry.name, version: entry.version, why }); continue }
        const from = state.wanted[id]?.version ?? null
        if (!from || from === entry.version) continue
        state.wanted[id] = { version: entry.version, name: entry.name, at: new Date(now()).toISOString(), by: 'auto' }
        record(state, { action: 'update', id, version: entry.version, from, by: 'auto' })
        write(state)
        updated.push({ id, name: entry.name, version: entry.version, from, ...(approved ? { approved: describeBlock(readDeclared(after).spec) } : {}) })
      } catch (e) { held.push({ id, name: entry.name, version: entry.version, why: e.message }) }
    }
    if (updated.length) sync(read())
    return { updated, held }
  }
  /** Why an update from `before` to `after` waits for an admin, or null (autoUpdate). */
  function heldBecause(before, after, state) {
    const runs = (m) => {
      if (!m) return { part: false, on: false, approved: false }
      const { found, match } = declaredOf(m, state)
      const part = Boolean(m.gate || found.block)
      const declared = declaredIds.has(m.id) || match || !m.gate
      return { part, approved: match, on: !part || (declared ? match || (declaredIds.has(m.id) && Boolean(found.spec)) : true) }
    }
    const was = runs(before), will = runs(after)
    if (was.approved && !will.approved) return 'its declared part in the harness changed: an admin approves the new one, then updates it'
    if (was.on && !will.on) return 'its part in the harness would be off until an admin approves its declaration'
    return null
  }

  function deactivate(id, by) {
    const state = read()
    const w = state.wanted[id]
    if (!w) throw new PluginError(`${id} is not active.`, 409)
    delete state.wanted[id]
    record(state, { action: 'deactivate', id, version: w.version, by })
    write(state)
    sync(state)
    return { id, name: w.name || id, version: w.version }
  }

  const fromEnv = nativePluginIds(env)
  const declaredIds = declaredGateIds(env)
  /** The declared block of `manifest` and whether the stored approval is of that very block. */
  function declaredOf(manifest, state) {
    const found = readDeclared(manifest)
    const approval = state.declared[manifest.id] ?? null
    return { found, approval, match: Boolean(found.spec && approval?.hash === found.hash) }
  }
  /**
   * Whether code of the plugin runs in the gate: it has a gate module, unless an admin approved its
   * declared block as it is, which is then all the gate carries out for it (gate/plugins.mjs
   * loadPlugins does not import the module of such a plugin). While a module loaded before the
   * approval still runs (until the restart), it counts.
   */
  function gateCode(manifest, state) {
    if (!manifest?.gate) return false
    if (!declaredOf(manifest, state).match) return true
    return loadedGates?.get(manifest.id)?.mode === 'code'
  }
  /**
   * The plugins whose bundles each dsh installs from the gate's registry: the ids of
   * VERTEX_NATIVE_PLUGINS and the ones an admin chose on the Plugins page. Never throws: a
   * plugins.json that cannot be read leaves the env list.
   */
  function nativeIds({ builtin = [] } = {}) {
    const out = new Set(fromEnv)
    try {
      const state = read()
      for (const [id, on] of Object.entries(state.native)) {
        if (!on) continue
        // A plugin that gained a gate part (with an update, or with a new image for one the image
        // ships) is linked again, whatever was chosen before. One that cannot be read too.
        const w = state.wanted[id]
        const manifest = manifestOf(id, state, builtin)
        const unreadable = !manifest && Boolean(w && isInstalled(id, w.version))
        if (!gateCode(manifest, state) && !unreadable) out.add(id)
      }
    } catch (e) { log(`plugins: ${e.message}`) }
    return out
  }

  /** What the next start would run for `id`: its manifest, or null. `builtin`: the image's manifests. */
  function manifestOf(id, state, builtin) {
    const w = state.wanted[id]
    if (w && isInstalled(id, w.version)) { try { return readManifest(versionDir(id, w.version)) } catch { return null } }
    return builtin.find((m) => m.id === id) ?? null
  }
  /** Why `id` cannot be installed natively, as a sentence, or null when it can. */
  function nativeRefusal(id, state, builtin) {
    const manifest = manifestOf(id, state, builtin)
    if (!manifest) return `${state.wanted[id]?.name || id} is not active here.`
    if (gateCode(manifest, state)) {
      if (declaredOf(manifest, state).match) return `${manifest.name} still runs its own code in the harness until the restart that applies its approved declaration: restart the harness first.`
      return `${manifest.name} has a part in the gate, which runs from the harness itself: its pages stay linked, so the two are always the same version.`
    }
    if (!manifest.bundles.length) return `${manifest.name} has no page bundle to install.`
    return null
  }

  /**
   * An admin's choice for one plugin: native (each dsh installs its bundles from the gate's
   * registry) or linked. Only a plugin without a gate part can be native. It applies at each
   * person's next dsh start; the registry follows at once (onSync).
   */
  function setNative(id, on, by, { builtin = [] } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new PluginError('Which plugin?', 400)
    if (typeof on !== 'boolean') throw new PluginError('Say native: true or false.', 400)
    const state = read()
    const manifest = manifestOf(id, state, builtin)
    if (on) {
      const why = nativeRefusal(id, state, builtin)
      if (why) throw new PluginError(why, 409)
    } else if (fromEnv.has(id)) throw new PluginError(`${manifest?.name || id} is native by VERTEX_NATIVE_PLUGINS, the deployment's own list: take it out of there to link it again.`, 409)
    const before = state.native[id] === true
    state.native[id] = on
    if (before !== on) record(state, { action: on ? 'native' : 'linked', id, by })
    write(state)
    try { onSync() } catch (e) { log(`plugins: after the native choice changed: ${e.message}`) }
    return { id, name: manifest?.name ?? state.wanted[id]?.name ?? id, native: on, changed: before !== on }
  }

  /** The block hash an admin approved for `id`, or null. Never throws: an unreadable plugins.json approves nothing. */
  function approvedHash(id) {
    if (!approvals) { try { approvals = read().declared } catch (e) { log(`plugins: ${e.message}`); return null } }
    return approvals[id]?.hash ?? null
  }

  /** What the gate runs now for its plugins' gate parts (gate/plugins.mjs `gates()`), to tell what waits for a restart. */
  function markGates(map) { loadedGates = map instanceof Map ? map : null }

  /**
   * The part in the gate of `id`, for the Plugins page: null when it has none, else
   * `{mode, running, state, why, hash, asks, approvedBy, approvedAt, canApprove, canWithdraw, restart}`.
   * `mode`: what the next start uses, 'code' (its gate module) or 'declared' (its block); `running`:
   * what this start uses, or null. `state`:
   *   'code'       its module, and no block: as before, nothing to show
   *   'refused'    its module; it declares a block this harness refuses
   *   'offered'    its module; its block can be approved
   *   'pending'    approved, used from the next restart; its module runs until then
   *   'active'     its block runs
   *   'env'        its block is approved but a variable it requires is not set: off
   *   'changed'    its block is not the approved one any more
   *   'withdrawn'  the approval was withdrawn while the block ran: off until the restart
   *   'approval'   no module to run (or VERTEX_DECLARED_GATE): off until approved
   *   'invalid', 'missing'   the same, with a block the harness refuses, or none
   */
  function gateOf(id, state, builtin) {
    const manifest = manifestOf(id, state, builtin)
    if (!manifest) return null
    const { found, approval, match } = declaredOf(manifest, state)
    if (!manifest.gate && !found.block) return null
    const forced = declaredIds.has(id)
    const next = forced || match || !manifest.gate ? 'declared' : 'code'
    const running = loadedGates?.get(id)?.mode ?? null
    const out = {
      mode: next, running, state: 'code', why: '', hash: found.block ? found.hash : null, asks: found.spec ? describeBlock(found.spec) : [],
      approvedBy: match ? approval.by : null, approvedAt: match ? approval.at : null,
      canApprove: Boolean(found.spec) && !match, canWithdraw: Boolean(approval), restart: Boolean(running && running !== next),
    }
    const say = (st, why) => ({ ...out, state: st, why })
    if (!found.block) return forced ? say('missing', 'It is on VERTEX_DECLARED_GATE but declares no vertex block: its part in the harness is off.') : out
    if (!found.spec) {
      return next === 'declared'
        ? say('invalid', `Its declared part in the harness is refused, and is off: ${found.error}.`)
        : say('refused', `Its part in the harness is its own code. It also declares that part, in a way this harness refuses: ${found.error}.`)
    }
    if (match) {
      if (running === 'code') return say('pending', `Approved${approval.by ? ` by @${approval.by}` : ''}: used from the next restart. Until then its own code runs in the harness.`)
      const st = declaredState({ spec: found.spec, hash: found.hash, env, approvedHash: found.hash })
      return st.active ? say('active', 'Its part in the harness runs as declared: no code of the plugin runs in the harness.') : say(st.code, st.why)
    }
    if (next === 'declared') {
      const st = declaredState({ spec: found.spec, hash: found.hash, env, approvedHash: approval?.hash ?? null })
      return say(st.code, st.why)
    }
    if (running === 'declared') {
      return approval
        ? say('changed', 'Its declared part changed with an update: the one an admin approved runs until the restart, then its own code runs again, until an admin approves the new one.')
        : say('withdrawn', 'Its approval was withdrawn: its part in the harness is off until the restart, then its own code runs again.')
    }
    return approval
      ? say('changed', 'Its declared part changed since an admin approved it: its own code runs in the harness, until an admin approves the new declaration.')
      : say('offered', 'Its part in the harness is its own code. It also declares that part: once an admin approves the declaration, the harness carries it out itself, from the next restart, and no code of the plugin runs in the harness.')
  }

  /**
   * An admin approves the declared block of a plugin: `hash` is the one the page showed, so what is
   * approved is what was read. `applies`: 'now' when the block is what this start already runs (or
   * nothing of the plugin runs), 'restart' when its module, or an older block, runs until then.
   */
  function approveDeclared(id, hash, by, { builtin = [] } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new PluginError('Which plugin?', 400)
    if (typeof hash !== 'string' || !SHA.test(hash)) throw new PluginError('Say which block: its hash, as the page shows it.', 400)
    const state = read()
    const manifest = manifestOf(id, state, builtin)
    if (!manifest) throw new PluginError(`${state.wanted[id]?.name || id} is not active here.`, 409)
    const found = readDeclared(manifest)
    if (!found.block) throw new PluginError(`${manifest.name} declares no part in the harness.`, 409)
    if (!found.spec) throw new PluginError(`The declared part of ${manifest.name} is refused: ${found.error}.`, 409)
    if (found.hash !== hash) throw new PluginError(`The declared part of ${manifest.name} is not the one you were shown any more: read it again before approving.`, 409)
    const changed = state.declared[id]?.hash !== hash
    if (changed) {
      state.declared[id] = { hash, at: new Date(now()).toISOString(), by }
      record(state, { action: 'approve-gate', id, hash: hash.slice(0, 12), by })
      write(state)
    }
    const running = loadedGates?.get(id) ?? null
    const applies = running?.mode === 'code' || (running?.mode === 'declared' && running.hash !== hash) ? 'restart' : 'now'
    const message = applies === 'now' ? 'Approved: its part in the harness runs as declared.'
      : `Approved, used from the next restart. Until then ${running.mode === 'code' ? 'its own code runs in the harness' : 'the declaration approved before runs'}.`
    return { id, name: manifest.name, hash, asks: describeBlock(found.spec), changed, applies, message }
  }

  /**
   * An admin withdraws the approval of a plugin's declared block. A block that runs is off at once;
   * the plugin's gate module, if it ships one, runs again from the next start (`applies`: 'restart').
   */
  function withdrawDeclared(id, by, { builtin = [] } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new PluginError('Which plugin?', 400)
    const state = read()
    const approval = state.declared[id]
    const manifest = manifestOf(id, state, builtin)
    const name = manifest?.name ?? state.wanted[id]?.name ?? id
    if (!approval) throw new PluginError(`${name} has no approval to withdraw.`, 409)
    delete state.declared[id]
    record(state, { action: 'withdraw-gate', id, hash: approval.hash.slice(0, 12), by })
    write(state)
    const running = loadedGates?.get(id)?.mode ?? null
    const back = Boolean(manifest?.gate) && !declaredIds.has(id)
    const applies = running === 'declared' && back ? 'restart' : 'now'
    const message = running === 'code' ? 'Withdrawn: its own code keeps running in the harness.'
      : back ? 'Withdrawn: its part in the harness is off now, and its own code runs again from the next restart.'
        : 'Withdrawn: its part in the harness is off.'
    return { id, name, hash: approval.hash, changed: true, applies, message }
  }

  /** The copies of the dsh of `id` an admin added, oldest first: `[{key, port, uid, at, by}]`. Never throws: an unreadable plugins.json has none. */
  function copiesOf(id) {
    if (!copyLists) { try { copyLists = read().copies } catch (e) { log(`plugins: ${e.message}`); return [] } }
    return (Object.hasOwn(copyLists, id) ? copyLists[id].list : []).map((one) => ({ ...one }))
  }

  /**
   * An admin adds a copy of the dsh of `id`, under the name `key`. `max`: how many its block allows;
   * `port`: the block's own, the first one a copy is given; `taken`: the folder names the one dsh of
   * a block without "copies" keeps right in the plugin's folder, which no copy is called. The copy
   * gets the lowest free port from `port` up, and the user its name had before, or the lowest one no
   * name ever had.
   */
  function addCopy(id, key, by, { max, port, taken = [] } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new PluginError('Which plugin?', 400)
    if (typeof key !== 'string' || !COPY_KEY.test(key)) throw new PluginError('A name is 1 to 31 lowercase letters, digits and dashes, and starts with a letter or a digit.', 400)
    if (taken.includes(key)) throw new PluginError(`${key} is a folder name this plugin's dsh uses itself: choose another name.`, 400)
    const state = read()
    const mine = Object.hasOwn(state.copies, id) ? state.copies[id] : { list: [], uids: {} }
    if (mine.list.some((one) => one.key === key)) throw new PluginError(`${key} is there already.`, 409)
    if (mine.list.length >= max) throw new PluginError(`There are ${mine.list.length} already, and that is the most this plugin's declaration allows.`, 409)
    const all = Object.values(state.copies)
    const ports = new Set(all.flatMap((c) => c.list.map((one) => one.port)))
    let at = null
    for (let n = port; n <= AGENT_PORTS.max && at === null; n++) if (!ports.has(n)) at = n
    if (at === null) throw new PluginError('No port is free for one more.', 409)
    // Its own entry only: a name such as "constructor" is a valid one, and not a number.
    let uid = Object.hasOwn(mine.uids, key) ? mine.uids[key] : null
    if (uid === null) {
      const users = new Set(all.flatMap((c) => Object.values(c.uids)))
      for (let n = AGENT_COPY_UIDS.min; n <= AGENT_COPY_UIDS.max && uid === null; n++) if (!users.has(n)) uid = n
      // A removed name keeps its user with its folder, so the users run out after that many names, removed ones counted.
      if (uid === null) throw new PluginError(`Every Linux user kept for copies (${AGENT_COPY_UIDS.max - AGENT_COPY_UIDS.min + 1}) belongs to a name that was added here, the removed ones too: add one of those names again.`, 409)
    }
    const one = { key, port: at, uid, at: new Date(now()).toISOString(), by }
    state.copies[id] = { list: [...mine.list, one], uids: { ...mine.uids, [key]: uid } }
    record(state, { action: 'add-copy', id, key, by })
    write(state)
    return { ...one }
  }

  /** An admin removes a copy: forgotten here, its user kept for its name. Its folder is not touched. */
  function removeCopy(id, key, by) {
    if (typeof id !== 'string' || !ID.test(id)) throw new PluginError('Which plugin?', 400)
    const state = read()
    const mine = Object.hasOwn(state.copies, id) ? state.copies[id] : undefined
    const one = mine?.list.find((o) => o.key === key)
    if (!one) throw new PluginError(`There is no ${String(key).slice(0, 40)} here.`, 404)
    mine.list = mine.list.filter((o) => o !== one)
    record(state, { action: 'remove-copy', id, key, by })
    write(state)
    return { ...one }
  }

  /** Everything the Plugins page shows: the catalog (or why it cannot be read) beside what is active and running. */
  const key = (v) => (v ? `${v.from}:${v.version}` : 'none')
  async function list({ builtin = [] } = {}) {
    const state = read()
    const effective = nativeIds({ builtin })
    let cat = null, catalogError = null
    try { cat = await catalog() } catch (e) { catalogError = e.message }
    const kept = (id) => (fs.existsSync(path.join(storeDir, id)) ? fs.readdirSync(path.join(storeDir, id)).filter((v) => isInstalled(id, v)) : [])
    const retained = fs.existsSync(storeDir) ? fs.readdirSync(storeDir).filter((id) => ID.test(id) && kept(id).length) : []
    const ids = new Set([...Object.keys(state.wanted), ...(cat?.plugins ?? []).map((p) => p.id), ...builtin.map((m) => m.id), ...retained])
    const rows = [...ids].sort().map((id) => {
      const entry = cat?.plugins.find((p) => p.id === id) ?? null
      const w = state.wanted[id] ?? null
      const shipped = builtin.find((m) => m.id === id) ?? null
      const running = loaded?.get(id) ?? null
      const local = kept(id)
      let name = null
      if (!entry && !w && local.length) { try { name = readManifest(versionDir(id, local[0])).name } catch {} }
      // What it looks like: the copy here (active, kept or in the image), else the catalog's.
      const here = w && isInstalled(id, w.version) ? versionDir(id, w.version) : local.length ? versionDir(id, local[local.length - 1]) : shipped?.dir ?? null
      return {
        id,
        icon: (here && iconOf(here)) ?? entry?.icon ?? null,
        name: entry?.name ?? w?.name ?? shipped?.name ?? name ?? id,
        description: entry?.description ?? '',
        available: entry?.version ?? null,
        // Kept on the volume from an earlier activation: Activate works without the catalog.
        kept: local.length === 1 ? local[0] : null,
        active: w ? w.version : null,
        activeBy: w?.by ?? null, activeAt: w?.at ?? null,
        installed: w ? isInstalled(id, w.version) : false,
        builtin: Boolean(shipped),
        running: running ? (running.from === 'store' ? running.version : 'image') : null,
        update: Boolean(w && entry && entry.version !== w.version),
        // What the next start would run differs from what this one runs.
        restart: key(w && isInstalled(id, w.version) ? { from: 'store', version: w.version } : shipped ? { from: 'image', version: null } : null) !== key(running),
        // How its bundles reach each dsh: 'native' (installed from the gate's registry) or 'linked';
        // `nativeBy`: 'env' (VERTEX_NATIVE_PLUGINS, not changed here), 'admin', or null.
        // `nativeEligible`: the page offers the choice (active here, and no part in the gate).
        native: effective.has(id) ? 'native' : 'linked',
        nativeBy: fromEnv.has(id) ? 'env' : effective.has(id) ? 'admin' : null,
        nativeEligible: nativeRefusal(id, state, builtin) === null,
        // Its part in the gate (gateOf): null, or how it runs, what its declared block asks and its approval.
        gate: gateOf(id, state, builtin),
      }
    })
    for (const r of rows) if (r.gate?.restart) r.restart = true
    return { repo: repo || null, release: cat ? { tag: cat.tag, publishedAt: cat.publishedAt } : null, catalogError, problems, plugins: rows, history: state.history.slice(-20).reverse(), restartNeeded: rows.some((r) => r.restart) }
  }

  return { activeDir, ensure, catalog, activate, autoUpdate, deactivate, setNative, nativeIds, approveDeclared, withdrawDeclared, approvedHash, copiesOf, addCopy, removeCopy, markGates, list, markLoaded, problems: () => [...problems], sync, read }
}
