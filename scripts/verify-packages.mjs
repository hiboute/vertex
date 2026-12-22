// Checks that every local bundle folder (and the kit) packs into an npm
// archive that dsh's plugin manager can install and load: `npm pack` must
// ship every file the code loads, and the manifest must carry the metadata a
// shared plugin needs.
//
//   node scripts/verify-packages.mjs [folder...]    default: every @local/* folder
//
// Per folder it runs `npm pack --dry-run --json` and checks:
// - every relative import, export-from, dynamic import and require of a
//   packed JavaScript file, every `new URL('<path>', import.meta.url)`, every
//   `join(<dir of this module>, '<path>')`, and every `${BASH_SOURCE[0]%/*}/`
//   or `$(dirname "$0")/` path of a packed shell script names a packed file;
// - every `files` pattern matches a file (npm skips a missing one silently),
//   the `exports`, `main` and `dsh.bundle.patch` targets are packed, and no
//   test file is;
// - the manifest has a description, `license: MIT`, a `repository` with this
//   folder as `directory`, and, for a bundle, `dsh-plugin` in `keywords`;
// - a bundle (a `dsh.bundle` declaration) has a closed `engines.dsh` range
//   that admits every dsh version in TESTED_DSH plus any versions tested
//   specifically for that bundle, and no
//   `dsh.client.immediately`, which dsh reserves for stage-one infrastructure
//   rows (packages/client/AGENTS.md upstream).
//
// A file in GENERATED (written by a build step, ignored by git) counts as
// packed.
//
// A reference that leaves the folder (`../lib/store.js`) cannot resolve in an
// installed copy. Folders in PENDING_OUTSIDE still have such references and
// only get a warning; any other folder with one fails.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The dsh versions the bundles are tested with; every `engines.dsh` must admit each. */
export const TESTED_DSH = ['0.2.2-rc.5', '0.2.3-alpha.4'];

/**
 * Folders whose code still reaches outside the folder (`../kit`, `../lib`,
 * `../dsh-compat`, another bundle, `../brand/`): they only get a warning. The
 * bundles import the kit as a package and reach other bundles through their
 * services (scripts/verify-self-contained.mjs), so the list is empty; a name
 * here that no longer has such a reference prints a reminder to remove it.
 */
export const PENDING_OUTSIDE = new Set([]);

/**
 * Files a folder's `files` list names that a build step writes and git
 * ignores, keyed by folder, with the command that writes them. The check
 * counts them as packed: `npm pack` (through the package's prepack script) and
 * the image build both write them first.
 */
export const GENERATED = {};

const TEST_FILE = /(?:^|[/.])test\.mjs$|(?:^|\/)tests?\//;
const SCRIPT = /\.(?:m?js|cjs)$/;

/** The top-level folders whose package is in the @local scope. */
export function packageFolders(dir = root) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
    .filter((entry) => {
      try { return JSON.parse(readFileSync(join(dir, entry.name, 'package.json'), 'utf8')).name?.startsWith('@local/'); } catch { return false; }
    })
    .map((entry) => entry.name)
    .sort();
}

/** The paths `npm pack` would put in the archive of `dir`, relative to it, with `/` separators. */
export async function packedFiles(dir) {
  const { stdout } = await run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--offline', '--no-update-notifier'], {
    cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, npm_config_loglevel: 'silent' },
  });
  const [result] = JSON.parse(stdout);
  return new Set(result.files.map((file) => file.path));
}

const escape = (text) => text.replace(/[.+^${}()|[\]\\]/g, '\\$&');
/** A regular expression for one `files` or `exports` pattern (`*`, `**`, or a folder name). */
function patternExpression(pattern) {
  const clean = pattern.replace(/^\.\//, '').replace(/\/$/, '');
  const body = clean.split('/').map((part) => (part === '**' ? '.*' : part.split('*').map(escape).join('[^/]*'))).join('/');
  return new RegExp(`^${body}(?:/.*)?$`);
}

/** Collapse `a/./b/../c` to `c`; a result starting with `../` leaves the package. */
const normal = (path) => posix.normalize(path);

/**
 * The relative paths one source file loads, as `[specifier, path inside the
 * package or ../...]`. `file` is relative to the package; `text` its content.
 */
export function references(file, text) {
  const from = posix.dirname(file);
  const found = [];
  const add = (specifier) => {
    if (!/^\.\.?\//.test(specifier)) return;
    found.push([specifier, normal(posix.join(from, specifier.split(/[?#]/)[0]))]);
  };
  if (SCRIPT.test(file)) {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
    for (const m of code.matchAll(/(?:^|[\s;}])(?:import|export)\b[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g)) add(m[2]);
    for (const m of code.matchAll(/(?:^|[\s;}])import\s*(['"])([^'"]+)\1/g)) add(m[2]);
    for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*(['"`])([^'"`$]+)\1\s*\)/g)) add(m[2]);
    for (const m of code.matchAll(/\bnew\s+URL\s*\(\s*(['"`])([^'"`$]+)\1\s*,\s*import\.meta\.url\s*\)/g)) add(m[2]);
    // A name bound to this module's folder, then join(name, 'a', 'b').
    const dirs = new Set(['__dirname', 'import.meta.dirname']);
    for (const m of code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*(?:(?:path\.)?dirname\(\s*fileURLToPath\(\s*import\.meta\.url\s*\)\s*\)|import\.meta\.dirname|fileURLToPath\(\s*new\s+URL\(\s*['"]\.\/?['"]\s*,\s*import\.meta\.url\s*\)\s*\))/g)) dirs.add(m[1]);
    const names = [...dirs].map(escape).join('|');
    for (const m of code.matchAll(new RegExp(`\\b(?:path\\.)?(?:join|resolve)\\(\\s*(?:${names})\\s*,((?:\\s*(['"])[^'"]+\\2\\s*,?)+)\\)`, 'g'))) {
      const parts = [...m[1].matchAll(/(['"])([^'"]+)\1/g)].map((part) => part[2]);
      add(`./${parts.join('/')}`);
    }
  } else if (/\.(?:sh|bash)$/.test(file)) {
    for (const m of text.matchAll(/(?:\$\{BASH_SOURCE(?:\[0\])?%\/\*\}|\$\{0%\/\*\}|\$\(dirname\s+"?\$(?:0|\{?BASH_SOURCE(?:\[0\])?\}?)"?\))\/([\w./-]+)/g)) add(`./${m[1]}`);
  }
  return found;
}

// Keep the first interval bounded. Additional releases must be exact so
// testing one prerelease never opts a bundle in to its neighbours.
const exactRelease = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-z]+\.(0|[1-9]\d*))?$/;

/** Does `range` (`>=a <b` optionally followed by `|| x.y.z-rc.n`) admit `version`, prereleases included? */
export function admits(range, version) {
  const parse = (v) => {
    const [core, pre] = v.split('-', 2);
    return { core: core.split('.').map(Number), pre: pre === undefined ? [] : pre.split('.') };
  };
  const compare = (a, b) => {
    const x = parse(a), y = parse(b);
    for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1;
    if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
    for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
      const p = x.pre[i], q = y.pre[i];
      if (p === undefined) return -1;
      if (q === undefined) return 1;
      if (p === q) continue;
      const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
      if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
      if (pn !== qn) return pn ? -1 : 1;
      return p < q ? -1 : 1;
    }
    return 0;
  };
  const tests = { '>=': (c) => c >= 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '<': (c) => c < 0, '=': (c) => c === 0 };
  const [interval, ...releases] = range.split('||').map((part) => part.trim());
  for (const release of releases) {
    if (!exactRelease.test(release)) throw new Error(`engines.dsh: expected an exact release after ||, got "${release}".`);
  }
  const matches = interval.split(/\s+/).map((comparator) => {
    const m = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(comparator);
    if (!m) throw new Error(`engines.dsh: unsupported comparator ${comparator}`);
    return tests[m[1] ?? '='](compare(version, m[2]));
  });
  return matches.every(Boolean) || releases.includes(version);
}

/** Problems and warnings of the package in `folder` (a top-level folder name). */
export async function checkPackage(folder, base = root) {
  const dir = join(base, folder);
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const packed = await packedFiles(dir);
  for (const path of Object.keys(GENERATED[folder] ?? {})) packed.add(path);
  const problems = [], warnings = [], outside = [];
  const bundle = Boolean(manifest.dsh?.bundle);

  if (!manifest.description?.trim()) problems.push('package.json has no description.');
  if (manifest.license !== 'MIT') problems.push(`license is ${JSON.stringify(manifest.license)}, not "MIT".`);
  if (manifest.repository?.directory !== folder || !/github\.com\/hiboute\/vertex(?:\.git)?$/.test(manifest.repository?.url ?? '')) problems.push(`repository must name hiboute/vertex with directory "${folder}".`);
  if (bundle && !manifest.keywords?.includes('dsh-plugin')) problems.push('keywords has no "dsh-plugin".');
  if (!Array.isArray(manifest.files)) problems.push('package.json has no files list: npm would pack the tests and fixtures too.');

  if (bundle) {
    const range = manifest.engines?.dsh;
    if (typeof range !== 'string') problems.push('engines.dsh is missing: dsh would not check the bundle against its version.');
    else {
      if (!/<\s*\d/.test(range.split('||')[0])) problems.push(`engines.dsh "${range}" has no upper bound.`);
      const versions = folder === 'gate-auth' ? [...TESTED_DSH, '0.3.0-rc.4'] : TESTED_DSH;
      try {
        for (const version of versions) if (!admits(range, version)) problems.push(`engines.dsh "${range}" refuses dsh ${version}.`);
      } catch (error) {
        problems.push(error.message);
      }
    }
    if (manifest.dsh.client?.immediately !== undefined) problems.push('dsh.client.immediately is set: dsh reserves it for stage-one infrastructure rows.');
    const patches = [manifest.dsh.bundle.patch].flat();
    for (const patch of patches) if (!packed.has(normal(patch))) problems.push(`dsh.bundle.patch ${patch} is not packed.`);
    if (manifest.dsh.client && !manifest.exports?.['./client']) problems.push('dsh.client is declared without a ./client export.');
  }

  for (const pattern of manifest.files ?? []) {
    const expression = patternExpression(pattern);
    if (![...packed].some((path) => expression.test(path))) problems.push(`files lists ${pattern}, which matches no file.`);
  }
  const targets = [manifest.main, ...Object.values(manifest.exports ?? {}).flatMap((target) => (typeof target === 'string' ? [target] : Object.values(target)))].filter(Boolean);
  for (const target of new Set(targets)) {
    if (target.includes('*')) {
      if (![...packed].some((path) => patternExpression(target).test(path))) problems.push(`exports target ${target} matches no packed file.`);
    } else if (!packed.has(normal(target))) problems.push(`${target === manifest.main ? 'main' : 'exports target'} ${target} is not packed.`);
  }
  for (const path of packed) if (TEST_FILE.test(path)) problems.push(`${path} is a test and is packed.`);

  for (const path of [...packed].sort()) {
    if (!SCRIPT.test(path) && !/\.(?:sh|bash)$/.test(path)) continue;
    for (const [specifier, target] of references(path, readFileSync(join(dir, path), 'utf8'))) {
      if (target === '..' || target.startsWith('../')) { outside.push(`${path} loads ${specifier}`); continue; }
      const candidates = target.endsWith('/') || target === '.' ? [] : [target];
      if (target.endsWith('/') || target === '.') {
        if (![...packed].some((p) => p.startsWith(target === '.' ? '' : target))) problems.push(`${path} loads ${specifier}, a folder with no packed file.`);
        continue;
      }
      if (!candidates.some((candidate) => packed.has(candidate))) {
        problems.push(`${path} loads ${specifier} (${target}), which is not packed${existsSync(join(dir, target)) ? ': add it to files' : ' and does not exist'}.`);
      }
    }
  }
  if (outside.length) {
    const line = `reaches outside the package, which an installed copy cannot resolve: ${outside.join('; ')}`;
    if (PENDING_OUTSIDE.has(folder)) warnings.push(line);
    else problems.push(line);
  } else if (PENDING_OUTSIDE.has(folder)) warnings.push('no longer reaches outside the package: remove it from PENDING_OUTSIDE.');
  return { folder, name: manifest.name, files: packed.size, problems, warnings };
}

/** Check `folders` a few at a time, in order. */
export async function checkAll(folders = packageFolders(), base = root) {
  const results = new Array(folders.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, folders.length) }, async () => {
    while (next < folders.length) { const i = next++; results[i] = await checkPackage(folders[i], base); }
  }));
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folders = process.argv.length > 2 ? process.argv.slice(2).map((arg) => relative(root, resolve(arg)).split(sep)[0]) : packageFolders();
  let failed = 0;
  for (const result of await checkAll(folders)) {
    console.log(`${result.problems.length ? 'not ok' : 'ok'} - ${result.name} (${result.folder}/, ${result.files} files)`);
    for (const problem of result.problems) console.log(`    ${problem}`);
    for (const warning of result.warnings) console.log(`    warning: ${warning}`);
    if (result.problems.length) failed++;
  }
  if (failed) { console.error(`${failed} package(s) would not install as they are.`); process.exit(1); }
}
