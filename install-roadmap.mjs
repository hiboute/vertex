import { readFileSync, writeFileSync, mkdirSync, symlinkSync, lstatSync, readlinkSync, unlinkSync, renameSync, realpathSync, existsSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { findPluginsIn } from './gate/plugins.mjs';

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
export function installRoadmap(profile, root = HERE, pluginsDir = process.env.VERTEX_PLUGINS_DIR || join(root, 'plugins')) {
  const listed = JSON.parse(readFileSync(join(root, 'roadmap-bundles.json'), 'utf8'))
    .map(({ name, directory }) => ({ name, directory: resolve(root, directory) }));
  // A plugin bundle named like one of the core's takes its place.
  const plugged = pluginBundles(pluginsDir);
  const replaced = new Set(plugged.map((p) => p.name));
  const packages = [...listed.filter((p) => !replaced.has(p.name)), ...plugged];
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
    if (name.startsWith('@local/') && typeof spec === 'string' && !spec.startsWith('link:')) continue;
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
  const imageDirs = [root, ...[pluginsDir].flat()].filter(Boolean).map((dir) => resolve(dir));
  const inImage = (target) => imageDirs.some((dir) => target === dir || target.startsWith(dir.endsWith(sep) ? dir : dir + sep));
  for (const [name, spec] of Object.entries(pkg.dependencies)) {
    if (names.has(name) || typeof spec !== 'string' || !spec.startsWith('link:')) continue;
    const target = resolve(profile, spec.slice('link:'.length));
    if (!name.startsWith('@local/') && !inImage(target)) continue;
    if (existsSync(target)) continue;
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
// Every plugin besides the image's own is the person's choice: they turn on dsh's Discover tab (the
// custom plugin indexes bundle), add the plugin indexes they want and install what they want, with
// their own dsh, which reads a private git index and clones a private plugin with their GitHub token
// (the git credential helper profile-setup.sh configures). The harness adds no index and installs
// nothing. What earlier releases gave each profile from the gate's catalog is left as it is: the
// person removes it, or replaces it with the copy from an index, on dsh's Plugins page.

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

/**
 * The profile's setup before each dsh start: the image's bundles linked (installRoadmap), and the
 * old gate registry's index taken out of Discover's list. Returns {linked, dropped}.
 */
export async function setupProfile(profile, root = HERE, pluginsDir, options = {}) {
  const { env = process.env, log = () => {} } = options;
  const linked = installRoadmap(profile, root, pluginsDir ?? (env.VERTEX_PLUGINS_DIR || join(root, 'plugins')));
  let dropped = [];
  try {
    dropped = dropOldRegistryIndex(profile, options.yaml ?? loadYaml());
    if (dropped.length) log(`Discover no longer lists ${dropped.join(', ')}`);
  } catch (e) { log(`Discover's list of plugin indexes was left as it is: ${e.message}`); }
  return { linked, dropped };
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
