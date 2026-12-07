#!/usr/bin/env node
// verify-docs-env.mjs: fails when an environment variable that the server
// reads is missing from docs/server/configuration.md.
//
//   node scripts/verify-docs-env.mjs            check, exit 1 on a gap
//   node scripts/verify-docs-env.mjs --list     print every variable found
//
// Sources scanned (tests, node_modules and client builds excluded):
//   - the gate: gate.mjs, gate/*.mjs, context-sync.mjs, fetch-timeouts.mjs
//   - the core bundles: every top-level folder whose package.json has a
//     `dsh` field, and plugins/
//   - entrypoint.sh, profile-setup.sh and install/backup/backup.sh (variables used,
//     not assigned there)
//   - the `environment:` keys of compose.yaml and install/compose.yaml, and
//     the keys of install/.env.example
//   - PASS_ENV in gate/users.mjs (the variables handed to each person's dsh)
// A variable counts as documented when configuration.md names it in
// backticks, e.g. `PUBLIC_HOST`. The run is wired into the unit suite by
// verify-docs-env.test.mjs.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DOC = 'docs/server/configuration.md';

// The operating system's and Node's own variables: not Vertex settings.
export const STANDARD = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'PWD', 'NODE_ENV',
]);

const NAME = '[A-Z][A-Z0-9_]*[A-Z0-9]';
const JS_PATTERNS = [
  // process.env.X, env.X, process.env['X'], env['X']
  new RegExp(`\\b(?:process\\.)?env\\.(${NAME})\\b`, 'g'),
  new RegExp(`\\b(?:process\\.)?env\\[\\s*['"\`](${NAME})['"\`]\\s*\\]`, 'g'),
  // The gate's typed readers: msEnv('X', ...), computeInt('X', ...)
  new RegExp(`\\b(?:msEnv|computeInt|intEnv|envInt|envMs)\\(\\s*['"](${NAME})['"]`, 'g'),
];
const DESTRUCTURE = /const\s*\{([^}]*)\}\s*=\s*process\.env\b/g;
const SKIP_DIRS = new Set(['node_modules', '.git', 'tests', 'dist', 'build', 'test-results', 'playwright-report']);

function rel(path) {
  return relative(ROOT, path).split(sep).join('/');
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (/\.(?:m?js|ts)$/.test(entry.name) && !/(?:^|\.)test\.m?js$/.test(entry.name) && !/\.min\.js$/.test(entry.name)) out.push(path);
  }
  return out;
}

/** The JavaScript files of the gate and of the core bundles. */
export function codeFiles(root = ROOT) {
  const files = ['gate.mjs', 'context-sync.mjs', 'fetch-timeouts.mjs'].map((f) => join(root, f)).filter(existsSync);
  files.push(...walk(join(root, 'gate')));
  files.push(...walk(join(root, 'plugins')));
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const pkg = join(root, entry.name, 'package.json');
    if (!existsSync(pkg)) continue;
    try {
      if (JSON.parse(readFileSync(pkg, 'utf8')).dsh) files.push(...walk(join(root, entry.name)));
    } catch { /* a package.json that is not JSON is no bundle */ }
  }
  return [...new Set(files)];
}

/** Variables a JavaScript source reads. */
export function scanJs(text) {
  const found = new Set();
  for (const re of JS_PATTERNS) for (const m of text.matchAll(re)) found.add(m[1]);
  for (const m of text.matchAll(DESTRUCTURE)) {
    for (const part of m[1].split(',')) {
      const name = part.split(/[:=]/)[0].trim();
      if (new RegExp(`^${NAME}$`).test(name)) found.add(name);
    }
  }
  return found;
}

/** Variables a shell script uses without assigning them itself. */
export function scanShell(text) {
  const assigned = new Set();
  for (const m of text.matchAll(new RegExp(`(?:^|[\\s;(])(?:local\\s+|export\\s+|readonly\\s+)?(${NAME})=`, 'gm'))) assigned.add(m[1]);
  for (const m of text.matchAll(new RegExp(`\\b(?:for|read(?:\\s+-r)?)\\s+(${NAME})\\b`, 'g'))) assigned.add(m[1]);
  const used = new Set();
  for (const line of text.split('\n')) {
    if (/^\s*#/.test(line)) continue;
    for (const m of line.matchAll(new RegExp(`\\$\\{?(${NAME})`, 'g'))) used.add(m[1]);
  }
  return new Set([...used].filter((n) => !assigned.has(n)));
}

/** The keys under every `environment:` block of a compose file (map form). */
export function scanCompose(text) {
  const found = new Set();
  let indent = -1;
  for (const line of text.split('\n')) {
    const m = line.match(/^(\s*)environment:\s*$/);
    if (m) { indent = m[1].length; continue; }
    if (indent < 0 || /^\s*(?:#.*)?$/.test(line)) continue;
    const lead = line.match(/^(\s*)/)[1].length;
    if (lead <= indent) { indent = -1; continue; }
    const key = line.match(new RegExp(`^\\s*-?\\s*(${NAME})\\s*[:=]`));
    if (key) found.add(key[1]);
  }
  return found;
}

/** The keys of a dotenv file, commented-out examples included. */
export function scanDotenv(text) {
  const found = new Set();
  for (const m of text.matchAll(new RegExp(`^#?\\s?(${NAME})=`, 'gm'))) found.add(m[1]);
  return found;
}

/** The names in PASS_ENV of gate/users.mjs. */
export function scanPassEnv(text) {
  const block = text.match(/const PASS_ENV = \[([\s\S]*?)\]/);
  if (!block) return new Set();
  return new Set([...block[1].matchAll(new RegExp(`['"](${NAME})['"]`, 'g'))].map((m) => m[1]));
}

/** Every variable read, mapped to the files that read it. */
export function collect(root = ROOT) {
  const where = new Map();
  const add = (names, file) => {
    for (const n of names) {
      if (STANDARD.has(n)) continue;
      if (!where.has(n)) where.set(n, new Set());
      where.get(n).add(file);
    }
  };
  const read = (f) => readFileSync(join(root, f), 'utf8');
  for (const file of codeFiles(root)) add(scanJs(readFileSync(file, 'utf8')), relative(root, file).split(sep).join('/'));
  for (const f of ['entrypoint.sh', 'profile-setup.sh', 'install/backup/backup.sh']) if (existsSync(join(root, f))) add(scanShell(read(f)), f);
  for (const f of ['compose.yaml', 'install/compose.yaml']) if (existsSync(join(root, f))) add(scanCompose(read(f)), f);
  if (existsSync(join(root, 'install/.env.example'))) add(scanDotenv(read('install/.env.example')), 'install/.env.example');
  if (existsSync(join(root, 'gate/users.mjs'))) add(scanPassEnv(read('gate/users.mjs')), 'gate/users.mjs PASS_ENV');
  return where;
}

/** The variables named in backticks in the configuration reference. */
export function documented(text) {
  return new Set([...text.matchAll(new RegExp(`\`(${NAME})\``, 'g'))].map((m) => m[1]));
}

export function main(argv = [], { root = ROOT, log = (s) => process.stdout.write(s), error = (s) => process.stderr.write(s) } = {}) {
  const where = collect(root);
  if (argv.includes('--list')) {
    for (const n of [...where.keys()].sort()) log(`${n}\t${[...where.get(n)].sort().join(', ')}\n`);
    return 0;
  }
  const docPath = join(root, DOC);
  if (!existsSync(docPath)) { error(`docs env: ${DOC} is missing\n`); return 1; }
  const doc = documented(readFileSync(docPath, 'utf8'));
  const missing = [...where.keys()].filter((n) => !doc.has(n)).sort();
  if (!missing.length) { log(`docs env: all ${where.size} variables are in ${DOC}\n`); return 0; }
  error(`docs env: ${missing.length} variable(s) read in code are missing from ${DOC}:\n`);
  for (const n of missing) error(`  ${n}  (${[...where.get(n)].sort().join(', ')})\n`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
