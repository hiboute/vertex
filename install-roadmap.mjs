import { readFileSync, writeFileSync, mkdirSync, symlinkSync, lstatSync, readlinkSync, unlinkSync, renameSync, realpathSync, existsSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { findPluginsIn } from './gate/plugins.mjs';
import { appliedTheme, themeDir } from './gate/platform-theme.mjs';
import { sharedDir, sharedPackages, keptFolders } from './gate/plugin-shared.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The bundles plugins bring (gate/plugins.mjs): [{name, directory}], directories absolute. `pluginsDir`
 * is a folder or a list of folders: the image's own plugins (VERTEX_PLUGINS_DIR).
 */
export function pluginBundles(pluginsDir) {
  const out = [];
  for (const plugin of findPluginsIn([pluginsDir].flat()).found) {
    for (const directory of plugin.bundles) {
      const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
      out.push({ name: manifest.name, directory, plugin: plugin.id, version: manifest.version });
    }
  }
  return out;
}

/**
 * Link shipped bundles into a profile without overwriting user dependencies:
 * the ones listed in roadmap-bundles.json under `root`, then the bundles of the
 * plugins the image ships under `pluginsDir`, then the kit. A link whose folder
 * is gone (a bundle, plugin or community plugin taken out of the image, or the
 * plugin store of earlier releases emptied) is taken out of the profile's
 * dependencies and bundles too, so its dsh never looks for a folder that is gone.
 *
 * Every other plugin is the person's dsh's own: installed from a plugin index
 * (Discover, `dsh plugin add`), so a `@local` dependency the profile holds with
 * a spec that is not `link:` is never touched here, even when the image ships a
 * bundle of the same name.
 */
export function installRoadmap(profile, root = HERE, pluginsDir = process.env.VERTEX_PLUGINS_DIR || join(root, 'plugins'), themeFolder = themeDir(), sharedFolder = sharedDir()) {
  const listed = JSON.parse(readFileSync(join(root, 'roadmap-bundles.json'), 'utf8'))
    .map(({ name, directory }) => ({ name, directory: resolve(root, directory) }));
  // A plugin bundle named like one of the core's takes its place.
  const plugged = pluginBundles(pluginsDir);
  const replaced = new Set(plugged.map((p) => p.name));
  const packages = [...listed.filter((p) => !replaced.has(p.name)), ...plugged];
  // The theme an admin applied to everyone (gate/platform-theme.mjs, Settings > Brand), unless it is
  // named like a bundle of the image's.
  const theme = themeFolder ? appliedTheme(themeFolder) : null;
  if (theme && !packages.some((p) => p.name === theme.name)) packages.push({ name: theme.name, directory: theme.directory });
  // The plugins an admin installed for everyone (gate/plugin-shared.mjs, Settings > Plugins for everyone), unless
  // named like one of the above.
  const shared = sharedFolder ? sharedPackages(sharedFolder).filter((s) => !packages.some((p) => p.name === s.name)) : [];
  const sharedNames = new Set(shared.map((s) => s.name));
  packages.push(...shared);
  const file = join(profile, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  pkg.dependencies ??= {};
  pkg.dsh ??= {};
  pkg.dsh.profile ??= {};
  pkg.dsh.profile.bundles ??= [];
  const names = new Set();
  const linked = [];
  for (const { name, directory: target } of packages) {
    if (names.has(name)) throw new Error(`Two shipped bundles are named ${name}`);
    names.add(name);
    // Installed by the person's dsh as a package: pnpm owns that folder and that line.
    const spec = pkg.dependencies[name];
    // The theme and the plugins applied to everyone too, whatever their scope: a person who installed one keeps their
    // copy (for a shared plugin, the gate swaps it through the person's dsh).
    if ((name.startsWith('@local/') || name === theme?.name || sharedNames.has(name)) && typeof spec === 'string' && !spec.startsWith('link:')) continue;
    linked.push(name);
    const manifest = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
    if (manifest.name !== name) throw new Error(`Bundle identity mismatch: ${target}`);
    const dest = join(profile, 'node_modules', name);
    mkdirSync(dirname(dest), { recursive: true });
    try {
      const st = lstatSync(dest);
      if (!st.isSymbolicLink()) throw new Error(`Refusing to replace non-symlink ${dest}`);
      if (resolve(dirname(dest), readlinkSync(dest)) !== target) { unlinkSync(dest); symlinkSync(target, dest); }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      symlinkSync(target, dest);
    }
    pkg.dependencies[name] = `link:${target}`;
    if (!pkg.dsh.profile.bundles.includes(name)) pkg.dsh.profile.bundles.push(name);
  }
  // The kit (kit/, @local/vertex-kit): what the bundles of the plugins import in place of the
  // core's files. It is a dependency of the profile, not one of its bundles, so a plugin
  // installed there from an index finds it (they declare it as a peer).
  const kit = resolve(root, 'kit');
  if (existsSync(join(kit, 'package.json'))) {
    const { name } = JSON.parse(readFileSync(join(kit, 'package.json'), 'utf8'));
    const dest = join(profile, 'node_modules', name);
    mkdirSync(dirname(dest), { recursive: true });
    try {
      const st = lstatSync(dest);
      // Installed there by pnpm from its archive: that copy is the one the profile asked for.
      if (st.isSymbolicLink() && resolve(dirname(dest), readlinkSync(dest)) !== kit && String(pkg.dependencies[name] ?? '').startsWith('link:')) { unlinkSync(dest); symlinkSync(kit, dest); }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      symlinkSync(kit, dest);
    }
    if (!pkg.dependencies[name] || pkg.dependencies[name].startsWith('link:')) pkg.dependencies[name] = `link:${kit}`;
    names.add(name);
  }
  // A link whose folder is gone is taken out: one the image made (into `root`: a bundle of
  // roadmap-bundles.json, a plugin of `pluginsDir`, a community plugin of catalog/ of earlier
  // releases, whatever its name), or a `@local` one of earlier releases (their plugin store). Only
  // `link:` lines: a package the person's dsh installed under the same name is never touched.
  // The platform theme's folder counts as the image's: a theme taken off everyone goes from every profile.
  const imageDirs = [root, ...[pluginsDir].flat(), themeFolder, sharedFolder].filter(Boolean).map((dir) => resolve(dir));
  // A shared plugin no longer shared keeps its link until the gate has installed it in the profile (released).
  const keptShared = sharedFolder ? keptFolders(sharedFolder) : new Set();
  const inImage = (target) => imageDirs.some((dir) => target === dir || target.startsWith(dir.endsWith(sep) ? dir : dir + sep));
  for (const [name, spec] of Object.entries(pkg.dependencies)) {
    if (names.has(name) || typeof spec !== 'string' || !spec.startsWith('link:')) continue;
    const target = resolve(profile, spec.slice('link:'.length));
    if (!name.startsWith('@local/') && !inImage(target)) continue;
    // A platform theme no longer applied goes even while its copy is still there (it is removed after every profile).
    const offTheme = themeFolder && (target + sep).startsWith(resolve(themeFolder) + sep);
    const offShared = sharedFolder && (target + sep).startsWith(resolve(sharedFolder) + sep) && !keptShared.has(target);
    if (existsSync(target) && !offTheme && !offShared) continue;
    delete pkg.dependencies[name];
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== name);
    const dest = join(profile, 'node_modules', name);
    try { if (lstatSync(dest).isSymbolicLink()) unlinkSync(dest); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  writeJsonIfChanged(file, pkg);
  return linked;
}

function writeJsonIfChanged(file, value) {
  const content = JSON.stringify(value, null, 2) + '\n';
  let before = null;
  try { before = readFileSync(file, 'utf8'); } catch { /* none yet */ }
  if (before === content) return false;
  const tmp = `${file}.roadmap.${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, file);
  return true;
}

// ---------------------------------------------------------------- plugins
//
// Every plugin besides the image's own is the person's choice: they install it with their own dsh,
// from a plugin index listed in dsh's Discover tab (the custom plugin indexes bundle), and their dsh
// reads a private git index and clones a private plugin with their GitHub token (the git credential
// helper profile-setup.sh configures). The server lists the deployment's default indexes
// (VERTEX_PLUGIN_INDEXES, by default the public Vertex plugins) in each person's Discover once, and
// turns Discover on once (seedPluginIndexes): nothing is installed for anyone, and an index or a
// Discover tab the person takes away stays away. What earlier releases gave each profile from the
// gate's catalog is left as it is: the person removes it, or replaces it with the copy from an
// index, on dsh's Plugins page.

/** The profile entry of dsh-plugin-market, whose `indexes` Discover lists. */
export const MARKET_ENTRY = 'plugin-market';
/** The index of the gate's own registry, which earlier releases listed: http://127.0.0.1:<port>/index.json. */
const OLD_REGISTRY_INDEX = /^http:\/\/127\.0\.0\.1:\d+\/index\.json$/;

/**
 * Takes the old gate registry's index out of the `indexes` of the plugin-market entry of the profile's
 * cordis.patch.yml (that registry is gone), and the entry when nothing else is left in it. Everything
 * else in the file stays as it is. `YAML` is the yaml package. Returns the URLs taken out.
 */
export function dropOldRegistryIndex(profileDir, YAML) {
  const file = join(profileDir, 'cordis.patch.yml');
  let before = '';
  try { before = readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const doc = YAML.parseDocument(before);
  if (doc.errors.length) throw new Error(`${file} is not valid YAML: ${doc.errors[0].message}`);
  if (!YAML.isSeq(doc.contents)) return [];
  const items = doc.contents.items;
  const at = items.findIndex((item) => YAML.isMap(item) && item.get('id') === MARKET_ENTRY);
  if (at === -1) return [];
  const indexes = items[at].getIn(['config', 'indexes']);
  if (!YAML.isSeq(indexes)) return [];
  const valueOf = (n) => (YAML.isScalar(n) ? n.value : n);
  const removed = indexes.items.filter((n) => OLD_REGISTRY_INDEX.test(String(valueOf(n)))).map(valueOf);
  if (!removed.length) return [];
  indexes.items = indexes.items.filter((n) => !OLD_REGISTRY_INDEX.test(String(valueOf(n))));
  const config = items[at].get('config');
  if (!indexes.items.length && YAML.isMap(config) && config.items.length === 1) {
    if (items[at].items.length === 2) items.splice(at, 1);
    else items[at].delete('config');
  }
  writeFileSync(file, String(doc), { mode: 0o600 });
  return removed;
}

/** The official bundle that adds Discover: the `plugin-market` and `ui-plugin-market` rows. */
export const MARKET_BUNDLE = '@deepseek-ai/dsh-experimental-plugin-market-bundle';
/** The index Discover lists by default: the public Vertex plugins, in the canonical form dsh accepts. */
export const DEFAULT_PLUGIN_INDEXES = Object.freeze(['git+https://github.com/hiboute/vertex-plugins-public.git?ref=market']);
/** What seedPluginIndexes did once, in the profile folder: {marketBundle, indexes}. */
export const SEED_MARKER = '.vertex-seeded.json';
/** The address forms the plugin-market row accepts (its Config pattern). */
const INDEX_URL = /^(?:https?|git\+(?:https|ssh)):\/\/\S+$/u;

/**
 * The indexes VERTEX_PLUGIN_INDEXES names, comma or newline separated: unset, the default
 * (DEFAULT_PLUGIN_INDEXES); set and empty, none. Each must be in the canonical form dsh writes
 * itself (Discover shows any other spelling as unusable). Throws on an address that is not one.
 */
export function pluginIndexesFrom(env = process.env) {
  const value = env.VERTEX_PLUGIN_INDEXES;
  if (value === undefined) return [...DEFAULT_PLUGIN_INDEXES];
  const urls = [...new Set(String(value).split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
  for (const url of urls) if (!INDEX_URL.test(url)) throw new Error(`VERTEX_PLUGIN_INDEXES: not an index address: ${url}`);
  return urls;
}

function readMarker(profileDir) {
  try {
    const value = JSON.parse(readFileSync(join(profileDir, SEED_MARKER), 'utf8'));
    return { marketBundle: value?.marketBundle === true, indexes: Array.isArray(value?.indexes) ? value.indexes.filter((u) => typeof u === 'string') : [] };
  } catch (e) {
    if (e.code === 'ENOENT') return { marketBundle: false, indexes: [] };
    throw new Error(`${join(profileDir, SEED_MARKER)} is unreadable: ${e.message}`);
  }
}

/**
 * Lists the deployment's plugin indexes in the person's Discover, each one once in the life of the
 * profile: the market bundle goes into the profile's bundles the first time (Discover on), and each
 * index of `indexes` not seeded before goes into the `indexes` of the profile patch's
 * `plugin-market` row, the row Discover's own add and remove write. SEED_MARKER records what was
 * done, so an index the person removes from Discover, or a Discover they turn off, is not brought
 * back at the next start; an index the deployment adds later is seeded once too. Installs nothing.
 * An empty `indexes` does nothing. Returns {market, added}: whether the bundle was turned on now,
 * and the URLs added now.
 */
export function seedPluginIndexes(profileDir, YAML, indexes) {
  const out = { market: false, added: [] };
  if (!indexes.length) return out;
  const marker = readMarker(profileDir);
  const fresh = indexes.filter((url) => !marker.indexes.includes(url));
  if (marker.marketBundle && !fresh.length) return out;
  if (fresh.length) {
    const file = join(profileDir, 'cordis.patch.yml');
    let before = '';
    try { before = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const doc = YAML.parseDocument(before.trim() ? before : '[]');
    if (doc.errors.length) throw new Error(`${file} is not valid YAML: ${doc.errors[0].message}`);
    if (doc.contents === null) doc.contents = doc.createNode([]);
    if (!YAML.isSeq(doc.contents)) throw new Error(`${file} is not a list of rows`);
    // A fresh profile's patch is `[]`: rows are written in block style.
    doc.contents.flow = false;
    const items = doc.contents.items;
    let row = items.find((item) => YAML.isMap(item) && item.get('id') === MARKET_ENTRY && !item.has('insert'));
    if (!row) {
      row = doc.createNode({ id: MARKET_ENTRY, config: { indexes: [] } });
      items.push(row);
    }
    if (!YAML.isMap(row.get('config'))) row.set('config', doc.createNode({ indexes: [] }));
    const config = row.get('config');
    if (!YAML.isSeq(config.get('indexes'))) config.set('indexes', doc.createNode([]));
    const list = config.get('indexes');
    list.flow = false;
    const valueOf = (n) => (YAML.isScalar(n) ? n.value : n);
    const present = new Set(list.items.map(valueOf));
    for (const url of fresh) if (!present.has(url)) { list.items.push(doc.createNode(url)); out.added.push(url); }
    if (out.added.length) {
      const tmp = `${file}.roadmap.${process.pid}.tmp`;
      writeFileSync(tmp, String(doc), { mode: 0o600 });
      renameSync(tmp, file);
    }
  }
  if (!marker.marketBundle) {
    const file = join(profileDir, 'package.json');
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    pkg.dsh ??= {};
    pkg.dsh.profile ??= {};
    pkg.dsh.profile.bundles ??= [];
    if (!pkg.dsh.profile.bundles.includes(MARKET_BUNDLE)) {
      pkg.dsh.profile.bundles.push(MARKET_BUNDLE);
      writeJsonIfChanged(file, pkg);
      out.market = true;
    }
  }
  writeJsonIfChanged(join(profileDir, SEED_MARKER), { marketBundle: true, indexes: [...new Set([...marker.indexes, ...fresh])] });
  return out;
}

/** The pnpm settings dsh's own `dsh profile` writes into a new profile's pnpm-workspace.yaml. */
const DSH_PNPM_WORKSPACE = 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n';

/**
 * Lets the plugins a person installs from a git index use the image's kit. The profile holds the
 * kit as `link:` (installRoadmap), and pnpm 12 refuses a `link:` dependency of a package that is
 * not local itself (ERR_PNPM_LOCAL_SUBDEP_NOT_ALLOWED): the second plugin installed from an index
 * that peers on the kit, and every one after it, fails. pnpm still takes a local dependency that
 * the workspace sets through `overrides`, so the kit's `link:` goes into the profile's
 * pnpm-workspace.yaml as an override too. Only while the profile links the kit; every other key of
 * the file stays as it is, and a profile without the file gets dsh's settings with it. Returns
 * whether the file changed.
 */
export function pinKitOverride(profileDir, YAML, root = HERE) {
  const kit = resolve(root, 'kit');
  if (!existsSync(join(kit, 'package.json'))) return false;
  const { name } = JSON.parse(readFileSync(join(kit, 'package.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'));
  const spec = pkg.dependencies?.[name];
  if (typeof spec !== 'string' || !spec.startsWith('link:')) return false;
  const wanted = `link:${resolve(profileDir, spec.slice('link:'.length))}`;
  const file = join(profileDir, 'pnpm-workspace.yaml');
  let before = null;
  try { before = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const doc = YAML.parseDocument(before ?? DSH_PNPM_WORKSPACE);
  if (doc.errors.length) throw new Error(`${file} is not valid YAML: ${doc.errors[0].message}`);
  if (doc.contents === null) doc.contents = doc.createNode({});
  if (!YAML.isMap(doc.contents)) throw new Error(`${file} is not a mapping`);
  if (!YAML.isMap(doc.get('overrides'))) doc.set('overrides', doc.createNode({}));
  const overrides = doc.get('overrides');
  if (before !== null && overrides.get(name) === wanted) return false;
  overrides.set(name, wanted);
  const tmp = `${file}.roadmap.${process.pid}.tmp`;
  writeFileSync(tmp, String(doc), { mode: 0o600 });
  renameSync(tmp, file);
  return true;
}

/**
 * The profile's setup before each dsh start: the image's bundles linked (installRoadmap), the
 * kit pinned as a pnpm override (pinKitOverride), the old gate registry's index taken out of
 * Discover's list, and the deployment's plugin indexes listed in Discover once (seedPluginIndexes). Returns {linked, dropped, seeded}.
 */
export async function setupProfile(profile, root = HERE, pluginsDir, options = {}) {
  const { env = process.env, log = () => {} } = options;
  const linked = installRoadmap(profile, root, pluginsDir ?? (env.VERTEX_PLUGINS_DIR || join(root, 'plugins')));
  let dropped = [];
  try {
    dropped = dropOldRegistryIndex(profile, options.yaml ?? loadYaml());
    if (dropped.length) log(`Discover no longer lists ${dropped.join(', ')}`);
  } catch (e) { log(`Discover's list of plugin indexes was left as it is: ${e.message}`); }
  try {
    if (pinKitOverride(profile, options.yaml ?? loadYaml(), root)) log('plugins from an index use the image\'s kit (pnpm override)');
  } catch (e) { log(`The kit override was not written, so a second plugin from an index may not install: ${e.message}`); }
  let seeded = { market: false, added: [] };
  try {
    seeded = seedPluginIndexes(profile, options.yaml ?? loadYaml(), pluginIndexesFrom(env));
    if (seeded.market) log('Discover is on (the custom plugin indexes bundle)');
    if (seeded.added.length) log(`Discover lists ${seeded.added.join(', ')}`);
  } catch (e) { log(`The default plugin indexes were not added: ${e.message}`); }
  return { linked, dropped, seeded };
}

/** The yaml package dsh ships (the one context-sync.mjs uses), else this folder's. */
function loadYaml() {
  const roots = [process.env.DSH_NODE_MODULES, (() => { try { return execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(); } catch { return null; } })()].filter(Boolean);
  for (const root of roots) { try { return createRequire(join(root, '@deepseek-ai/dsh/package.json'))('yaml'); } catch { /* next */ } }
  return createRequire(import.meta.url)('yaml');
}

// realpath: started through a symlinked folder, argv[1] and import.meta.url
// name the same file differently, and the install would silently not run.
const realpath = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && realpath(process.argv[1]) === realpath(fileURLToPath(import.meta.url))) {
  if (!process.argv[2]) throw new Error('Usage: node install-roadmap.mjs <profile directory> [bundle root] [plugins directory]');
  const say = (line) => console.log(`Vertex bundles: ${line}`);
  let out;
  try {
    out = await setupProfile(process.argv[2], process.argv[3] || HERE, process.argv[4], { log: say });
  } catch (e) {
    // Discover's list never keeps the links from being made: once more, links only.
    say(`Discover's list was left as it is: ${e.message}`);
    out = { linked: installRoadmap(process.argv[2], process.argv[3] || HERE, process.argv[4]) };
  }
  say(out.linked.join(', '));
}
