// Every bundle is self-contained: it can be packed and installed on its own, in
// a dsh profile where the core's folders and the other bundles are not beside it.
//
//   node scripts/verify-self-contained.mjs [root]     default: this repository
//
// A bundle is a folder whose package.json has a `dsh` section: a top-level one
// (the core's) or plugins/<id>/<bundle>. Its code may import:
//   - its own files (a relative path that stays inside its folder);
//   - node's built-in modules;
//   - packages (the client half's React and dsh modules come from dsh's page;
//     bundle-peers.test.mjs checks the @deepseek-ai ones), and of Vertex's own
//     only the kit, @local/vertex-kit, declared in its package.json.
// It may not reach another folder by a relative path (`../lib`, `../kit`,
// another bundle's files), nor `new URL('../x', import.meta.url)`, nor import
// the core (`vertex-core/...`) or another bundle (`@local/<bundle>`): what
// another bundle keeps is reached through the Cordis service it provides
// (kit/services.js). Test files (test.mjs, *.test.mjs) are not part of the
// bundle and are not checked.
//
// Exits 1 and prints one line per problem.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = '@local/vertex-kit';
const BUILTIN = new Set(builtinModules);
const SKIP = new Set(['node_modules', '.git', 'test-results', 'playwright-report']);
const CODE = /\.(?:m?js|cjs)$/;
const TEST = /(?:^|[/.])test\.mjs$/;

const manifestOf = (dir) => {
  try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); } catch { return null; }
};

/** The bundle folders under `root`: top-level folders and plugins/<id>/<bundle> with a `dsh` package.json. */
export function bundleDirs(root = ROOT) {
  const dirs = [];
  const children = (dir) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.')).map((e) => join(dir, e.name));
  for (const dir of children(root)) if (manifestOf(dir)?.dsh) dirs.push(dir);
  if (existsSync(join(root, 'plugins'))) {
    for (const plugin of children(join(root, 'plugins'))) for (const dir of children(plugin)) if (manifestOf(dir)?.dsh) dirs.push(dir);
  }
  return dirs.sort();
}

function codeFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...codeFiles(path));
    else if (CODE.test(entry.name) && !TEST.test(entry.name) && statSync(path).isFile()) out.push(path);
  }
  return out;
}

// What a file names: [kind, specifier, line]. Lines that are comments are skipped.
const PATTERNS = [
  ['import', /^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/gm],
  ['import', /^\s*import\s*['"]([^'"]+)['"]/gm],
  ['import', /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g],
  ['require', /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g],
  ['url', /\bnew\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g],
  ['url', /\bimport\.meta\.resolve\s*\(\s*['"]([^'"]+)['"]\s*\)/g],
];
function references(source) {
  const found = [];
  for (const [kind, pattern] of PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const start = source.lastIndexOf('\n', match.index + match[0].search(/\S/)) + 1;
      const end = source.indexOf('\n', start);
      const line = source.slice(start, end < 0 ? undefined : end).trimStart();
      if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) continue;
      found.push([kind, match[1], source.slice(0, match.index).split('\n').length]);
    }
  }
  return found;
}

const packageName = (specifier) => (specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]);

/** Every way a bundle under `root` reaches outside its folder, as `path:line: message` lines. */
export function selfContainedProblems(root = ROOT) {
  const problems = [];
  for (const dir of bundleDirs(root)) {
    const manifest = manifestOf(dir);
    const declared = new Set(['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap((key) => Object.keys(manifest[key] ?? {})));
    for (const file of codeFiles(dir)) {
      const where = (line) => `${relative(root, file)}:${line}`;
      for (const [kind, specifier, line] of references(readFileSync(file, 'utf8'))) {
        if (specifier.startsWith('.') || specifier.startsWith('/') || kind === 'url') {
          if (kind === 'url' && /^[a-z][a-z0-9+.-]*:/i.test(specifier)) continue; // an absolute URL
          const target = resolve(dirname(file), specifier);
          if (target !== dir && !target.startsWith(dir + sep)) problems.push(`${where(line)}: ${specifier} leaves ${relative(root, dir)}/; import ${KIT} or ask the service of the bundle that keeps it.`);
          continue;
        }
        if (specifier.startsWith('node:') || BUILTIN.has(specifier.split('/')[0])) continue;
        const name = packageName(specifier);
        if (name === 'vertex-core') { problems.push(`${where(line)}: ${specifier} is the core's own file, not a package a bundle installs; import ${KIT}.`); continue; }
        if (name.startsWith('@local/') && name !== KIT) { problems.push(`${where(line)}: ${specifier} is another bundle; use the Cordis service it provides.`); continue; }
        if (name === KIT && !declared.has(KIT)) problems.push(`${where(line)}: ${specifier} needs ${KIT} under dependencies in ${relative(root, dir)}/package.json.`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? ROOT);
  const problems = selfContainedProblems(root);
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`${bundleDirs(root).length} bundles are self-contained.`);
}
