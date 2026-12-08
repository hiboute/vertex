import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, symlinkSync, lstatSync, readlinkSync, unlinkSync, renameSync, realpathSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync, spawn } from 'node:child_process';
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
 * plugins the image ships under `pluginsDir`, then the kit. A `@local` link
 * whose folder is gone (a plugin taken out of the image, or the plugin store of
 * earlier releases emptied) is taken out of the profile too, so its dsh never
 * looks for a folder that is gone.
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
  for (const [name, spec] of Object.entries(pkg.dependencies)) {
    if (names.has(name) || !name.startsWith('@local/') || typeof spec !== 'string' || !spec.startsWith('link:')) continue;
    if (existsSync(spec.slice('link:'.length))) continue;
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

// ---------------------------------------------------------------- plugin indexes
//
// Every plugin besides the image's own is a native dsh plugin: listed in a plugin index, shown by
// dsh's Discover tab (the plugin-market bundle) and installed by the person's own dsh, which reads a
// private git index and clones a private plugin with the person's own GitHub token (the git
// credential helper profile-setup.sh configures before this runs).

/** The bundle that adds dsh's Discover tab (dsh-plugin-market). */
export const MARKET_BUNDLE = '@deepseek-ai/dsh-experimental-plugin-market-bundle';
/** The profile entry of dsh-plugin-market, whose `indexes` Discover lists. */
export const MARKET_ENTRY = 'plugin-market';
/** The index of the gate's own registry, which earlier releases listed: http://127.0.0.1:<port>/index.json. */
const OLD_REGISTRY_INDEX = /^http:\/\/127\.0\.0\.1:\d+\/index\.json$/;

/** VERTEX_PLUGIN_INDEXES: the deployment's plugin indexes, comma separated, in order. */
export function indexSources(env = process.env) {
  return [...new Set(String(env.VERTEX_PLUGIN_INDEXES || '').split(',').map((s) => s.trim()).filter((s) => /^(?:https?|git\+https):\/\/\S+$/.test(s)))];
}

/**
 * Discover in the profile in `profileDir`: MARKET_BUNDLE among the profile's bundles, once (a person
 * who turns Discover off later keeps it off: `record.market` remembers that it was turned on), and
 * `urls` in the `indexes` of the plugin-market entry of the profile's cordis.patch.yml, after the
 * indexes the person added, which are never removed. The old gate registry's index is taken out.
 * While the bundle is off, the deployment's indexes are taken out of the entry instead, and the
 * entry when nothing else is left in it: dsh refuses a patch row for an entry the profile does not
 * load. The rest of the file (comments, other entries, what Settings or Discover wrote) stays as it
 * is. `YAML` is the yaml package. Returns what changed: {enabled, added: [], removed: []}.
 */
export function writeMarketIndexes(profileDir, urls, YAML, record = {}) {
  const out = { enabled: false, added: [], removed: [] };
  const pkgFile = join(profileDir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  pkg.dsh ??= {};
  pkg.dsh.profile ??= {};
  if (!Array.isArray(pkg.dsh.profile.bundles)) pkg.dsh.profile.bundles = [];
  if (!record.market && !pkg.dsh.profile.bundles.includes(MARKET_BUNDLE)) {
    pkg.dsh.profile.bundles.push(MARKET_BUNDLE);
    writeJsonIfChanged(pkgFile, pkg);
    out.enabled = true;
  }
  record.market = true;
  const on = pkg.dsh.profile.bundles.includes(MARKET_BUNDLE);

  const file = join(profileDir, 'cordis.patch.yml');
  let before = '';
  try { before = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const doc = YAML.parseDocument(before);
  if (doc.errors.length) throw new Error(`${file} is not valid YAML: ${doc.errors[0].message}`);
  if (doc.contents === null || doc.contents === undefined) doc.contents = doc.createNode([]);
  if (!YAML.isSeq(doc.contents)) throw new Error(`${file} is not a list of patch entries`);
  const items = doc.contents.items;
  let at = items.findIndex((item) => YAML.isMap(item) && item.get('id') === MARKET_ENTRY);
  const valueOf = (n) => (YAML.isScalar(n) ? n.value : n);
  let indexes = at === -1 ? null : items[at].getIn(['config', 'indexes']);
  if (indexes && !YAML.isSeq(indexes)) throw new Error(`${file}: the indexes of ${MARKET_ENTRY} are not a list`);
  const gone = (url) => OLD_REGISTRY_INDEX.test(url) || (!on && urls.includes(url));
  if (indexes) {
    const keep = indexes.items.filter((n) => !gone(valueOf(n)));
    out.removed = indexes.items.filter((n) => gone(valueOf(n))).map(valueOf);
    indexes.items = keep;
  }
  if (on) {
    const have = new Set((indexes?.items ?? []).map(valueOf));
    const missing = urls.filter((u) => !have.has(u));
    if (missing.length) {
      if (at === -1) {
        doc.contents.flow = false;
        items.push(doc.createNode({ id: MARKET_ENTRY, config: { indexes: missing } }));
        at = items.length - 1;
      } else if (indexes) for (const u of missing) indexes.items.push(doc.createNode(u));
      else items[at].setIn(['config', 'indexes'], doc.createNode(missing));
      out.added = missing;
    }
  }
  // An entry left with nothing but an empty list of indexes goes, as it came.
  if (at !== -1 && out.removed.length && !out.added.length) {
    const config = items[at].get('config');
    const list = items[at].getIn(['config', 'indexes']);
    if (YAML.isSeq(list) && !list.items.length && YAML.isMap(config) && config.items.length === 1) {
      if (items[at].items.length === 2) items.splice(at, 1);
      else items[at].delete('config');
    }
  }
  if (out.added.length || out.removed.length) writeFileSync(file, String(doc), { mode: 0o600 });
  return out;
}

/**
 * Reads one plugin index: an http(s) address with fetch, a `git+https://…?path=…&ref=…` address
 * (dsh's own form) with git, as the person, so their credential helper answers for a private
 * repository. Returns the parsed document; throws with a sentence when it cannot be read.
 */
export async function readIndex(url, { fetchImpl = fetch, git = runGit, timeoutMs = 30_000 } = {}) {
  if (!url.startsWith('git+')) {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return await res.json();
  }
  const remote = new URL(url.slice(4));
  const path = remote.searchParams.get('path') || 'index.json';
  const ref = remote.searchParams.get('ref') || 'HEAD';
  remote.search = '';
  const dir = mkdtempSync(join(tmpdir(), 'vertex-index-'));
  try {
    await git(['init', '-q', '--bare', dir], { timeoutMs });
    await git(['-C', dir, 'fetch', '-q', '--depth', '1', '--no-tags', remote.href, ref], { timeoutMs });
    return JSON.parse(await git(['-C', dir, 'show', `FETCH_HEAD:${path}`], { timeoutMs }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function runGit(args, { timeoutMs }) {
  return new Promise((done, fail) => {
    execFile('git', args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, stdout, stderr) => {
      if (e) fail(new Error(String(stderr || e.message).trim().split('\n').slice(-2).join(' | ')));
      else done(stdout);
    });
  });
}

/** What `dsh plugin add` takes for one index version (dsh-plugin-market-index marketInstallTarget). */
export function installTarget(name, source) {
  if (source?.type === 'npm') return `${name}@${source.version ?? ''}`.replace(/@$/, '');
  if (source?.type !== 'git' || typeof source.url !== 'string' || !/^[0-9a-f]{40}$/i.test(source.commit ?? '')) return null;
  const url = source.url.endsWith('.git') ? source.url : `${source.url}.git`;
  return `git+${url}#${source.commit}${source.path ? `&path:/${source.path}` : ''}`;
}

/** {name: {version, target}} of the newest version of each entry of the indexes, the first index winning a name. */
export function indexTargets(docs) {
  const out = {};
  for (const doc of docs) {
    for (const entry of Array.isArray(doc?.plugins) ? doc.plugins : []) {
      if (typeof entry?.name !== 'string' || out[entry.name]) continue;
      const version = (Array.isArray(entry.versions) ? entry.versions : []).find((v) => (entry.defaultVersion ? v.version === entry.defaultVersion : true));
      const target = version && installTarget(entry.name, version.source);
      if (target) out[entry.name] = { version: version.version, target };
    }
  }
  return out;
}

// ---------------------------------------------------------------- one-time migration
//
// Earlier releases gave the plugins of the catalog to each profile from the gate: linked from the
// plugin store (/data/plugins/active/…) or installed from the gate's own `@local` registry. Once,
// each of those that an index lists is replaced by the same bundle installed from that index, the
// way a person's dsh installs any plugin, keeping its place among the bundles and whether it was
// on or off. The record <profile>/.vertex-native.json says it was done ({version: 2, migrated}):
//
//   { "version": 2, "migrated": "<ISO date>" | null, "market": true }
//
// A bundle that cannot be replaced (no index answers, dsh refuses it) keeps its old install, and
// the next start tries again: `migrated` is set only once nothing is left to replace.

export const NATIVE_RECORD = '.vertex-native.json';

/** The record as written: `{migrated, market}`; anything unreadable (or version 1's) is an empty record. */
export function readNativeRecord(profile) {
  const out = { migrated: null, market: false };
  try {
    const raw = JSON.parse(readFileSync(join(profile, NATIVE_RECORD), 'utf8'));
    if (typeof raw?.migrated === 'string') out.migrated = raw.migrated;
    if (raw?.market === true) out.market = true;
  } catch { /* no record yet, or one that cannot be read: nothing is known */ }
  return out;
}

/**
 * The bundles of the profile that came from the old catalog and that an index lists:
 * [{name, target, at}], `at` its place among the bundles (-1: off). From the catalog: a `link:`
 * into `catalogDir` (the plugin store's folder), or a `@local` package installed from the gate's
 * registry (a version spec: no other registry serves `@local`), never a git install or a link the
 * image makes.
 */
export function migrationPlan({ dependencies = {}, bundles = [], targets = {}, catalogDir = '/data/plugins' }) {
  const plan = [];
  const under = resolve(catalogDir) + '/';
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!name.startsWith('@local/') || typeof spec !== 'string' || !targets[name]) continue;
    const linked = spec.startsWith('link:') && resolve(spec.slice(5)).startsWith(under);
    // The gate's registry wrote a version (`1.2.0`, `^1.2.0`); pnpm writes a git source as `github:…` or `git+…`.
    const fromRegistry = /^[\^~]?\d/.test(spec);
    if (linked || fromRegistry) plan.push({ name, target: targets[name].target, version: targets[name].version, at: bundles.indexOf(name) });
  }
  return plan;
}

/** Runs `dsh plugin --profile <name> <args>` for the profile; `{ok, output}`. Never throws. */
function runDshPlugin({ dshHome, name, args, timeoutMs, command = 'dsh' }) {
  return new Promise((done) => {
    let output = '', over = false;
    const finish = (ok, more = '') => { if (!over) { over = true; clearTimeout(timer); done({ ok, output: (output + more).trim() }); } };
    let child;
    try {
      // Its own process group: a command that takes too long is stopped with the pnpm it started.
      // <DSH_HOME>/bin first on PATH: profile-setup.sh puts its `pnpm` there.
      child = spawn(command, ['plugin', '--profile', name, ...args], {
        cwd: dshHome, env: { ...process.env, DSH_HOME: dshHome, PATH: `${join(dshHome, 'bin')}:${process.env.PATH ?? ''}`, NO_COLOR: '1', CI: '1', GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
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

/**
 * The whole setup of one profile, as the CLI below runs it before each dsh start, with the person's
 * dsh stopped: installRoadmap links the core's bundles, the image's plugins and the kit; Discover is
 * turned on with the deployment's indexes (writeMarketIndexes); then, until it is done once, the
 * bundles of the old catalog are replaced by their installs from those indexes.
 *
 * A step of the migration that fails is said in one line and never leaves a half state: the
 * profile's package.json and the bundle's old folder or link are put back as they were. Only what
 * installRoadmap itself throws is thrown.
 *
 * `options`: `env`, `run` (runs one dsh plugin command), `read` (reads one index), `log`, `yaml`,
 * `budgetMs` (all the dsh commands of one start together; profile-setup has 180 s in all).
 * Returns `{linked, market, migration: {done, failed, skipped}}`.
 */
export async function setupProfile(profile, root = HERE, pluginsDir, options = {}) {
  const { env = process.env, run = runDshPlugin, read = readIndex, log = () => {}, budgetMs = 120_000 } = options;
  const linked = installRoadmap(profile, root, pluginsDir ?? (env.VERTEX_PLUGINS_DIR || join(root, 'plugins')));
  const record = readNativeRecord(profile);
  const urls = indexSources(env);
  const migration = { done: [], failed: [], skipped: null };

  let market = null;
  try {
    market = writeMarketIndexes(profile, urls, options.yaml ?? loadYaml(), record);
    if (market.enabled) log('Discover is turned on');
    if (market.added.length) log(`Discover lists ${market.added.join(', ')}`);
    if (market.removed.length) log(`Discover no longer lists ${market.removed.join(', ')}`);
  } catch (e) { log(`Discover's list of plugin indexes was left as it is: ${e.message}`); }

  const file = join(profile, 'package.json');
  const readPkg = () => JSON.parse(readFileSync(file, 'utf8'));
  const bundlesOf = (pkg) => (Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []);

  if (record.migrated) migration.skipped = 'done';
  else if (!urls.length) migration.skipped = 'no index';
  else {
    const docs = [];
    for (const url of urls) {
      try { docs.push(await read(url)); } catch (e) { log(`the plugin index ${url} could not be read: ${e.message}`); }
    }
    const before = readPkg();
    const plan = migrationPlan({ dependencies: before.dependencies ?? {}, bundles: bundlesOf(before), targets: indexTargets(docs), catalogDir: env.VERTEX_PLUGINS_DATA_DIR || '/data/plugins' });
    if (!docs.length) migration.skipped = 'no index answered';
    else {
      const name = basename(resolve(profile)), dshHome = resolve(profile, '..', '..');
      const layout = basename(resolve(profile, '..')) === 'profiles';
      const deadline = Date.now() + budgetMs;
      const dsh = async (args) => {
        if (!layout) return { ok: false, output: `${profile} is not a profile folder of a dsh home` };
        const left = deadline - Date.now();
        if (left < 5000) return { ok: false, output: 'no time left in this start' };
        try { return await run({ dshHome, name, args, timeoutMs: Math.min(90_000, left) }); } catch (e) { return { ok: false, output: e.message }; }
      };
      const lastLine = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' | ').slice(0, 400);
      const moduleDir = (bundle) => join(profile, 'node_modules', bundle);
      const aside = join(profile, '.vertex-migrating');
      for (const step of plan) {
        const snapshot = readFileSync(file, 'utf8');
        const kept = join(aside, step.name.replace('/', '__'));
        // The old install is set aside, not deleted: it comes back if the new one cannot be made.
        rmSync(kept, { recursive: true, force: true });
        mkdirSync(aside, { recursive: true });
        let had = false;
        try { lstatSync(moduleDir(step.name)); renameSync(moduleDir(step.name), kept); had = true; } catch (e) { if (e.code !== 'ENOENT') { migration.failed.push({ ...step, why: e.message }); continue; } }
        await dsh(['remove', step.name]);
        const pkg = readPkg();
        if (pkg.dependencies) delete pkg.dependencies[step.name];
        if (pkg.dsh?.profile?.bundles) pkg.dsh.profile.bundles = bundlesOf(pkg).filter((b) => b !== step.name);
        writeJsonIfChanged(file, pkg);
        const out = await dsh(['add', step.target]);
        const now = readPkg();
        // pnpm writes the spec its own way (`github:owner/repo#<commit>&path:/…` for a GitHub source).
        const spec = now.dependencies?.[step.name];
        if (out.ok && typeof spec === 'string' && !spec.startsWith('link:') && existsSync(join(moduleDir(step.name), 'package.json'))) {
          // Where it was among the bundles, and still off when it was off.
          const rest = bundlesOf(now).filter((b) => b !== step.name);
          if (step.at >= 0) rest.splice(Math.min(step.at, rest.length), 0, step.name);
          now.dsh.profile.bundles = rest;
          writeJsonIfChanged(file, now);
          rmSync(kept, { recursive: true, force: true });
          migration.done.push(step);
          log(`${step.name} ${step.version} is installed from its plugin index in place of the old catalog's copy`);
          continue;
        }
        // As it was before this step, whatever the commands left.
        writeFileSync(file, snapshot, { mode: 0o600 });
        rmSync(moduleDir(step.name), { recursive: true, force: true });
        if (had) { mkdirSync(dirname(moduleDir(step.name)), { recursive: true }); renameSync(kept, moduleDir(step.name)); }
        const why = lastLine(out.output) || 'the profile does not hold it afterwards';
        migration.failed.push({ ...step, why });
        log(`${step.name} keeps the old catalog's copy until the next start: ${why}`);
      }
      rmSync(aside, { recursive: true, force: true });
      // Done once every bundle an index answered for is replaced. Bundles no index lists are left
      // as they are (the store's folder stays on the volume): there is nothing to replace them with.
      if (!migration.failed.length && docs.length === urls.length) record.migrated = new Date().toISOString();
    }
  }

  const content = { version: 2, migrated: record.migrated, market: record.market };
  try { writeJsonIfChanged(join(profile, NATIVE_RECORD), content); } catch (e) { log(`${NATIVE_RECORD} could not be written: ${e.message}`); }
  return { linked, market, migration };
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
    // Discover and the migration never keep the links from being made: once more, links only.
    say(`the plugin indexes were left as they are: ${e.message}`);
    out = { linked: installRoadmap(process.argv[2], process.argv[3] || HERE, process.argv[4]) };
  }
  say(out.linked.join(', '));
}
