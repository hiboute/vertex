import { readFileSync, writeFileSync, mkdirSync, symlinkSync, lstatSync, readlinkSync, unlinkSync, renameSync, realpathSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { findPluginsIn, nativePluginIds, pluginDirs } from './gate/plugins.mjs';
import { registryPort, registryUrl, writeMarketIndex, writeRegistryNpmrc } from './gate/plugin-registry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The bundles plugins bring (gate/plugins.mjs): [{name, directory}], directories absolute. `pluginsDir`
 * is a folder or a list of folders (the image's, then the activated ones: gate/plugin-store.mjs).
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
 * plugins under `pluginsDir`. A Vertex bundle that is no longer shipped (a
 * plugin taken out of the image) is taken out of the profile too, so its dsh
 * never looks for a folder that is gone.
 *
 * Two things are left to dsh's own plugin manager. A bundle of a plugin in `native` (the ids of
 * VERTEX_NATIVE_PLUGINS and the admins' choices, as the gate hands them to each dsh) is not linked
 * here: it is installed from the gate's registry (gate/plugin-registry.mjs) by setupProfile below,
 * which also turns a link an earlier start made into an installed copy; it is never shipped both
 * ways. And a `@local` dependency the profile already holds with a spec that is not `link:`
 * (installed from that registry) is not touched here at all. `linkAnyway` names bundles of native
 * plugins that are linked all the same: the ones a start could not install (setupProfile).
 */
export function installRoadmap(profile, root = HERE, pluginsDir = pluginDirs(process.env, process.env.VERTEX_PLUGINS_DIR || join(root, 'plugins')), native = nativePluginIds(process.env), linkAnyway = new Set()) {
  const listed = JSON.parse(readFileSync(join(root, 'roadmap-bundles.json'), 'utf8'))
    .map(({ name, directory }) => ({ name, directory: resolve(root, directory) }));
  // A plugin bundle named like one of the core's takes its place: a part of the
  // core that became a plugin (vertex-plugins) can be activated while the image
  // still ships the old copy, and the move needs no step at the same moment.
  const plugged = pluginBundles(pluginsDir);
  const replaced = new Set(plugged.map((p) => p.name));
  const packages = [...listed.filter((p) => !replaced.has(p.name)), ...plugged.filter((p) => !native.has(p.plugin) || linkAnyway.has(p.name))];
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
    // Installed by the person's dsh as a package (a version, not a link): pnpm owns that folder
    // and that line, and the list of bundles around it.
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
  // installed there as a package finds it like one linked from the image or from /data/plugins.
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
  for (const [name, spec] of Object.entries(pkg.dependencies)) {
    if (names.has(name) || !name.startsWith('@local/') || typeof spec !== 'string' || !spec.startsWith('link:')) continue;
    if (existsSync(spec.slice('link:'.length))) continue;
    delete pkg.dependencies[name];
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== name);
    const dest = join(profile, 'node_modules', name);
    try { if (lstatSync(dest).isSymbolicLink()) unlinkSync(dest); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const content = JSON.stringify(pkg, null, 2) + '\n';
  if (readFileSync(file, 'utf8') !== content) {
    const tmp = `${file}.roadmap.${process.pid}.tmp`;
    writeFileSync(tmp, content, { mode: 0o600 });
    renameSync(tmp, file);
  }
  return linked;
}

// ---------------------------------------------------------------- native plugins
//
// The bundles of the native plugins are the harness's defaults, installed the way a person's dsh
// installs any plugin: before each dsh start (profile-setup.sh, as the person, their dsh stopped)
// a profile that lacks one gets it from the gate's registry, one held as a link is turned into an
// installed copy, one at another version than the active one is brought to it, and an installed
// copy of a plugin that is no longer native (linked again, or deactivated) is taken out, so nobody
// keeps running what an admin turned off.
//
// `dsh plugin --profile <name> add|remove` does the installs and not pnpm run from here: it is the
// command the migration was proven with, it takes dsh's own lock on the profile's package.json,
// refuses a version whose `engines.dsh` this dsh does not satisfy, keeps `dsh.profile.bundles`
// and writes its own diagnostics. Only the link side is edited here, as installRoadmap always did.
//
// A person's own choice is kept in <profile>/.vertex-native.json:
//
//   { "version": 1,
//     "installed": { "<bundle>": { "plugin", "version" } },   what the profile held installed, last start
//     "removed":   { "<bundle>": { "plugin" } },              defaults this person uninstalled
//     "going":     { "<bundle>": { "plugin" } } }             only while a start takes installed copies out
//
// A bundle that was installed at the last start and is no longer a dependency of the profile was
// uninstalled by the person (dsh's Plugins page, or `dsh plugin remove`): it goes to `removed` and
// is not installed again while its plugin stays native. Installing it again themselves (the
// Discover tab) clears that, and so does the plugin leaving the native set. A bundle the person
// only disabled is still a dependency: it is left disabled, and stays so through an update.

export const NATIVE_RECORD = '.vertex-native.json';

/** The record as written, checked: anything unreadable is an empty record. */
export function readNativeRecord(profile) {
  const out = { installed: {}, removed: {} };
  try {
    const raw = JSON.parse(readFileSync(join(profile, NATIVE_RECORD), 'utf8'));
    for (const key of ['installed', 'removed']) {
      for (const [name, v] of Object.entries(raw?.[key] ?? {})) {
        if (name.startsWith('@local/') && v && typeof v === 'object') out[key][name] = { plugin: typeof v.plugin === 'string' ? v.plugin : null, ...(key === 'installed' ? { version: typeof v.version === 'string' ? v.version : null } : {}) };
      }
    }
    // What a start was taking out when it wrote the record (setupProfile): there only while that start did not end.
    const going = {};
    for (const [name, v] of Object.entries(raw?.going ?? {})) if (name.startsWith('@local/') && v && typeof v === 'object') going[name] = { plugin: typeof v.plugin === 'string' ? v.plugin : null };
    if (Object.keys(going).length) out.going = going;
  } catch { /* no record yet, or one that cannot be read: nothing is known */ }
  return out;
}

const isLink = (spec) => typeof spec === 'string' && spec.startsWith('link:');
const isInstalledSpec = (spec) => typeof spec === 'string' && !spec.startsWith('link:');

/**
 * What one start does about the native bundles of one profile, decided from what is there and
 * nothing else (no file is read here):
 *
 *   dependencies  the profile's package.json dependencies
 *   held          {name: version} of the `@local` packages installed in its node_modules (null: unreadable)
 *   wanted        [{name, version, plugin}] the bundles of the native plugins, at their active version
 *   linkable      names the harness links when they are not installed (the core's and the linked plugins')
 *   record        readNativeRecord()
 *
 * Returns `actions` in the order they run and `record`, the record once every action succeeded:
 *
 *   {do: 'remove', name}                 an installed copy whose plugin is gone: taken out
 *   {do: 'relink', name}                 an installed copy the harness links again: taken out, then linked
 *   {do: 'migrate', name, version}       a link turned into an installed copy
 *   {do: 'install', name, version}       a default the profile lacks
 *   {do: 'update', name, version, from}  an installed copy at another version than the active one
 *
 * and `kept`: [{name, why}] the wanted bundles it leaves alone ('current', or 'removed' by the person).
 */
export function nativePlan({ dependencies = {}, held = {}, wanted = [], linkable = [], record = { installed: {}, removed: {} } }) {
  const actions = [], kept = [];
  const next = { installed: {}, removed: {} };
  const wantedNames = new Set(wanted.map((w) => w.name));
  const links = new Set(linkable);
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!name.startsWith('@local/') || wantedNames.has(name) || !isInstalledSpec(spec)) continue;
    // Only what the harness knows as its own: a package the person installed from elsewhere stays.
    if (links.has(name)) actions.push({ do: 'relink', name });
    // `going`: a start that was cut while it took it out. It is still the harness's to take out.
    else if (record.installed[name] || record.going?.[name]) actions.push({ do: 'remove', name });
  }
  for (const { name, version, plugin } of wanted) {
    const spec = dependencies[name];
    if (isLink(spec)) {
      actions.push({ do: 'migrate', name, version });
      next.installed[name] = { plugin, version };
    } else if (isInstalledSpec(spec)) {
      // Held, by this setup or by the person's own install: theirs to keep, at the active version.
      if (held[name] === version) kept.push({ name, why: 'current' });
      else actions.push({ do: 'update', name, version, from: held[name] ?? null });
      next.installed[name] = { plugin, version };
    } else if ((record.installed[name] || record.removed[name]) && !record.going?.[name]) {
      // It was installed and is gone, or was already known as removed: the person's choice.
      next.removed[name] = { plugin };
      kept.push({ name, why: 'removed' });
    } else {
      actions.push({ do: 'install', name, version });
      next.installed[name] = { plugin, version };
    }
  }
  return { actions, kept, record: next };
}

/** Runs `dsh plugin --profile <name> <args>` for the profile; `{ok, output}`. Never throws. */
function runDshPlugin({ dshHome, name, args, timeoutMs, command = 'dsh' }) {
  return new Promise((done) => {
    let output = '', over = false;
    const finish = (ok, more = '') => { if (!over) { over = true; clearTimeout(timer); done({ ok, output: (output + more).trim() }); } };
    let child;
    try {
      // Its own process group: a command that takes too long is stopped with the pnpm it started.
      // <DSH_HOME>/bin first on PATH: the image has pnpm only through corepack, and profile-setup.sh
      // puts its `pnpm` there (the one plugin-manager's pnpmCommand names); the dsh CLI looks on PATH.
      child = spawn(command, ['plugin', '--profile', name, ...args], {
        cwd: dshHome, env: { ...process.env, DSH_HOME: dshHome, PATH: `${join(dshHome, 'bin')}:${process.env.PATH ?? ''}`, NO_COLOR: '1', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
      });
    } catch (e) { return done({ ok: false, output: e.message }); }
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } finish(false, `\nstopped after ${Math.round(timeoutMs / 1000)} s`); }, timeoutMs);
    const keep = (d) => { output = (output + d).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', (e) => finish(false, e.code === 'ENOENT' ? `${command} was not found` : e.message));
    child.once('close', (code) => finish(code === 0, code === 0 ? '' : `\nexit ${code}`));
  });
}

/** Whether the registry serves `name` at `version` now: true, or a sentence that says why not. */
async function registryServes(url, name, version, fetchImpl) {
  try {
    const res = await fetchImpl(`${url}${name.replace('/', '%2f')}`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return `the plugin registry at ${url} does not serve ${name} (${res.status})`;
    const doc = await res.json();
    return doc?.versions?.[version] ? true : `the plugin registry at ${url} does not serve ${name} ${version}`;
  } catch (e) { return `the plugin registry at ${url} does not answer (${e.cause?.code || e.name || e.message})`; }
}

/**
 * The whole setup of one profile's Vertex bundles, as the CLI below runs it before each dsh start:
 * the installed copies that must go are taken out, installRoadmap links what is linked, then the
 * native bundles are installed, migrated or updated (nativePlan). Nothing native runs when the plan
 * is empty: no dsh, no pnpm, no request.
 *
 * A native step that fails (the registry does not answer, dsh refuses the version, pnpm is
 * missing, it takes too long) is said in one line and never leaves a half state: the profile's
 * package.json is put back as it was, and a bundle that could not be installed is linked from the
 * plugin's folder, as before this start or as a linked plugin's would be, so the dsh loads it.
 * Only what installRoadmap itself throws is thrown.
 *
 * `options`: `port` (the registry's), `run` (runs one dsh plugin command), `fetchImpl`, `log`,
 * `budgetMs` (all the native commands of one start together; profile-setup has 180 s in all).
 * Returns `{linked, native: {done, failed, kept}}`.
 */
export async function setupProfile(profile, root = HERE, pluginsDir = pluginDirs(process.env, process.env.VERTEX_PLUGINS_DIR || join(root, 'plugins')), native = nativePluginIds(process.env), options = {}) {
  const { port = registryPort(process.env), run = runDshPlugin, fetchImpl = fetch, log = () => {}, budgetMs = 90_000 } = options;
  const file = join(profile, 'package.json');
  const readPkg = () => JSON.parse(readFileSync(file, 'utf8'));
  const writePkg = (pkg) => {
    const content = JSON.stringify(pkg, null, 2) + '\n';
    if (readFileSync(file, 'utf8') === content) return;
    const tmp = `${file}.roadmap.${process.pid}.tmp`;
    writeFileSync(tmp, content, { mode: 0o600 });
    renameSync(tmp, file);
  };
  const moduleDir = (name) => join(profile, 'node_modules', name);
  const heldVersion = (name) => { try { return JSON.parse(readFileSync(join(moduleDir(name), 'package.json'), 'utf8')).version ?? null; } catch { return null; } };
  /** Takes away what is at node_modules/<name>, a link or an installed folder. */
  const clearModule = (name) => {
    try {
      if (lstatSync(moduleDir(name)).isSymbolicLink()) unlinkSync(moduleDir(name));
      else rmSync(moduleDir(name), { recursive: true, force: true });
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
  const bundlesOf = (pkg) => (Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []);
  /** Puts `name` back where it was in the list of bundles (`at`; -1: it was not a bundle, so not one now). */
  const place = (name, at) => {
    const pkg = readPkg();
    const list = bundlesOf(pkg);
    if (list.indexOf(name) === at) return;
    const rest = list.filter((b) => b !== name);
    if (at >= 0) rest.splice(Math.min(at, rest.length), 0, name);
    pkg.dsh.profile.bundles = rest;
    writePkg(pkg);
  };
  /** The profile without `name`: no dependency, no bundle, nothing in node_modules. */
  const drop = (name) => {
    const pkg = readPkg();
    if (pkg.dependencies) delete pkg.dependencies[name];
    if (pkg.dsh?.profile?.bundles) pkg.dsh.profile.bundles = bundlesOf(pkg).filter((b) => b !== name);
    writePkg(pkg);
    clearModule(name);
  };

  // What is shipped, as installRoadmap reads it, and what the profile holds.
  const plugged = pluginBundles(pluginsDir);
  const wanted = plugged.filter((p) => native.has(p.plugin) && typeof p.name === 'string' && p.name.startsWith('@local/') && typeof p.version === 'string');
  const listed = JSON.parse(readFileSync(join(root, 'roadmap-bundles.json'), 'utf8')).map((b) => b.name);
  const linkable = [...listed, ...plugged.filter((p) => !native.has(p.plugin)).map((p) => p.name)];
  const before = readPkg();
  const dependencies = before.dependencies ?? {};
  const held = {};
  for (const [name, spec] of Object.entries(dependencies)) if (name.startsWith('@local/') && isInstalledSpec(spec)) held[name] = heldVersion(name);
  const record = readNativeRecord(profile);
  const plan = nativePlan({ dependencies, held, wanted, linkable, record });
  const done = [], failed = [];
  const nextRecord = plan.record;
  const position = new Map(Object.keys(dependencies).map((name) => [name, bundlesOf(before).indexOf(name)]));

  // The dsh CLI names a profile, not a folder: <DSH_HOME>/profiles/<name>.
  const name = basename(resolve(profile)), dshHome = resolve(profile, '..', '..');
  const layout = basename(resolve(profile, '..')) === 'profiles';
  const deadline = Date.now() + budgetMs;
  const dsh = async (args) => {
    if (!layout) return { ok: false, output: `${profile} is not a profile folder of a dsh home` };
    const left = deadline - Date.now();
    if (left < 5000) return { ok: false, output: 'no time left in this start' };
    try { return await run({ dshHome, name, args, timeoutMs: Math.min(60_000, left) }); } catch (e) { return { ok: false, output: e.message }; }
  };
  const lastLine = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' | ').slice(0, 400);

  // 1. Installed copies that must go, before the links are made: a bundle linked again needs its place free.
  // The record says first that they are going. A start cut after this point (the harness stopping, a
  // kill) can leave a bundle that is neither installed nor linked: with the record still naming it
  // installed, the next start would read that as the person's own uninstall and never install it
  // again. And a copy the cut start did not reach is still known as the harness's to take out.
  const going = plan.actions.filter((a) => a.do === 'remove' || a.do === 'relink').map((a) => a.name).filter((n) => record.installed[n] || record.going?.[n]);
  if (going.length) {
    const pending = { version: 1, installed: { ...record.installed }, removed: record.removed, going: {} };
    for (const n of going) { pending.going[n] = { plugin: record.installed[n]?.plugin ?? record.going?.[n]?.plugin ?? null }; delete pending.installed[n]; }
    const tmp = `${join(profile, NATIVE_RECORD)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(pending, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, join(profile, NATIVE_RECORD));
  }
  for (const action of plan.actions.filter((a) => a.do === 'remove' || a.do === 'relink')) {
    const out = await dsh(['remove', action.name]);
    // And by hand whatever dsh left, or all of it when dsh could not: what an admin turned off is never left running.
    drop(action.name);
    done.push(action);
    log(`${action.name} is no longer installed from the plugin registry${action.do === 'relink' ? ': it is linked again' : ''}${out.ok ? '' : ` (taken out by hand: ${lastLine(out.output)})`}`);
  }

  // 2. The links: the core's bundles and the linked plugins'.
  let linked = installRoadmap(profile, root, pluginsDir, native);
  for (const action of plan.actions.filter((a) => a.do === 'relink')) place(action.name, position.get(action.name) ?? -1);

  // 3. The native bundles: installed, migrated from a link, or brought to the active version.
  const adds = plan.actions.filter((a) => a.do === 'install' || a.do === 'migrate' || a.do === 'update');
  const fallback = new Set();
  if (adds.length || wanted.length) {
    try { if (writeRegistryNpmrc(profile, port)) log(`${join(profile, '.npmrc')} names the plugin registry`); } catch (e) { log(`the profile's .npmrc could not be written: ${e.message}`); }
  }
  let down = null;
  for (const action of adds) {
    const { name: bundle, version } = action;
    const snapshot = readFileSync(file, 'utf8');
    const at = position.has(bundle) ? position.get(bundle) : null;
    let why = down, tried = false;
    if (!why) {
      const serves = await registryServes(registryUrl(port), bundle, version, fetchImpl);
      if (serves !== true) { why = serves; if (/does not answer/.test(serves)) down = serves; }
    }
    if (!why) {
      // A link is taken out first: `add` over a link changes nothing.
      if (action.do === 'migrate') drop(bundle);
      tried = true;
      const out = await dsh(['add', `${bundle}@${version}`]);
      const now = readPkg();
      if (out.ok && isInstalledSpec(now.dependencies?.[bundle]) && heldVersion(bundle) === version) {
        // Where it was among the bundles, and still disabled when the person had disabled it.
        if (at !== null) place(bundle, at);
        done.push(action);
        log(`${bundle} ${version} ${action.do === 'update' ? `replaces ${action.from ?? 'a copy that could not be read'}` : action.do === 'migrate' ? 'is installed from the plugin registry in place of its link' : 'is installed from the plugin registry'}`);
        continue;
      }
      why = `dsh could not install it: ${lastLine(out.output) || 'the profile does not hold it afterwards'}`;
      // As it was before this step, whatever the command left.
      writeFileSync(file, snapshot, { mode: 0o600 });
    }
    failed.push({ ...action, why });
    if (action.do === 'update' && heldVersion(bundle) !== null) {
      // The copy it had still loads: it stays, and the next start tries again.
      nextRecord.installed[bundle] = { plugin: nextRecord.installed[bundle]?.plugin ?? null, version: heldVersion(bundle) };
      log(`${bundle} stays at ${heldVersion(bundle)}, not ${version}: ${why}`);
      continue;
    }
    delete nextRecord.installed[bundle];
    // An installed copy that cannot be read goes, and so does whatever the command left in
    // node_modules: package.json is already as it was, and the link is made (again) below.
    if (action.do === 'update') drop(bundle);
    else if (tried) clearModule(bundle);
    fallback.add(bundle);
    log(`${bundle} ${version} is linked, not installed from the plugin registry: ${why}`);
  }
  // 4. What could not be installed is linked from its plugin's folder, as a linked plugin's bundle is.
  if (fallback.size) {
    linked = installRoadmap(profile, root, pluginsDir, native, fallback);
    // Where it was, and still disabled when the person had disabled their installed copy (-1): a
    // link the harness makes is otherwise always a bundle.
    for (const bundle of fallback) if (position.has(bundle) && (position.get(bundle) >= 0 || isInstalledSpec(dependencies[bundle]))) place(bundle, position.get(bundle));
  }

  const content = JSON.stringify({ version: 1, ...nextRecord }, null, 2) + '\n';
  const recordFile = join(profile, NATIVE_RECORD);
  let had = null;
  try { had = readFileSync(recordFile, 'utf8'); } catch { /* none yet */ }
  const empty = !Object.keys(nextRecord.installed).length && !Object.keys(nextRecord.removed).length;
  if (had !== content && !(had === null && empty)) {
    const tmp = `${recordFile}.${process.pid}.tmp`;
    writeFileSync(tmp, content, { mode: 0o600 });
    renameSync(tmp, recordFile);
  }
  // Discover lists the registry's index while there is something native to install from it.
  try {
    const changed = writeMarketIndex(profile, port, wanted.length > 0, options.yaml ?? loadYaml());
    if (changed) log(`Discover ${changed === 'added' ? 'lists' : 'no longer lists'} the plugin registry's index`);
  } catch (e) { log(`Discover's list of plugin indexes was left as it is: ${e.message}`); }
  return { linked, native: { done, failed, kept: plan.kept } };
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
    out = await setupProfile(process.argv[2], process.argv[3], process.argv[4], nativePluginIds(process.env), { log: say });
  } catch (e) {
    // The native part never keeps the links from being made: once more, links only.
    say(`the native plugins were left as they are: ${e.message}`);
    out = { linked: installRoadmap(process.argv[2], process.argv[3], process.argv[4]), native: { done: [], failed: [], kept: [] } };
  }
  say(out.linked.join(', '));
}
