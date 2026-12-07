#!/usr/bin/env node
// verify-dsh-untouched.mjs: proves that the image ships the DeepSeek Harness
// packages exactly as installed (docs/upstream-alignment.md, "The contract").
//
//   write  <npm-root> <manifest>                 right after the dsh install
//   verify <npm-root> <manifest> [--mode warn|strict]   at the end of the build
//
// `write` records a sha256 line for every file under <npm-root>/@deepseek-ai/
// (nested node_modules included), in `sha256sum` format, sorted by path. A
// symbolic link is recorded by its target, not followed. `verify` hashes the
// same tree again and prints every file that was changed, added or removed
// since. In `warn` mode (the default) it reports and exits 0; in `strict` mode
// any difference fails. The Dockerfile runs it in `warn` mode by default
// (ARG DSH_UNTOUCHED); `--build-arg DSH_UNTOUCHED=strict` enforces it.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SCOPE = '@deepseek-ai';
export const MODES = ['warn', 'strict'];

function walk(dir, root, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const rel = relative(root, path).split(sep).join('/');
    if (entry.isSymbolicLink()) {
      out.set(rel, createHash('sha256').update(`symlink:${readlinkSync(path)}`).digest('hex'));
    } else if (entry.isDirectory()) {
      walk(path, root, out);
    } else if (entry.isFile()) {
      out.set(rel, createHash('sha256').update(readFileSync(path)).digest('hex'));
    }
  }
}

/**
 * Hash every file under <root>/@deepseek-ai.
 * @param {string} root the npm root holding the scope folder (`npm root -g`).
 * @returns {Map<string, string>} path relative to root -> sha256 hex.
 */
export function hashTree(root) {
  const scope = join(root, SCOPE);
  let stat;
  try { stat = lstatSync(scope); } catch { throw new Error(`${scope} does not exist: is dsh installed under ${root}?`); }
  if (!stat.isDirectory()) throw new Error(`${scope} is not a directory`);
  const out = new Map();
  walk(scope, root, out);
  if (!out.size) throw new Error(`${scope} holds no files`);
  return out;
}

/** @param {Map<string, string>} hashes @returns {string} the manifest text, sha256sum format. */
export function formatManifest(hashes) {
  return [...hashes.keys()].sort().map((path) => `${hashes.get(path)}  ${path}\n`).join('');
}

/** @param {string} text a manifest written by formatManifest. @returns {Map<string, string>} */
export function parseManifest(text) {
  const out = new Map();
  for (const [i, line] of text.split('\n').entries()) {
    if (!line) continue;
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!match) throw new Error(`manifest line ${i + 1} is not "<sha256>  <path>"`);
    out.set(match[2], match[1]);
  }
  if (!out.size) throw new Error('the manifest is empty');
  return out;
}

/**
 * @param {Map<string, string>} before the manifest written after the install.
 * @param {Map<string, string>} after the tree as it is now.
 * @returns {{ changed: string[], added: string[], removed: string[] }} sorted paths.
 */
export function compare(before, after) {
  const changed = [], added = [], removed = [];
  for (const [path, sum] of before) {
    if (!after.has(path)) removed.push(path);
    else if (after.get(path) !== sum) changed.push(path);
  }
  for (const path of after.keys()) if (!before.has(path)) added.push(path);
  return { changed: changed.sort(), added: added.sort(), removed: removed.sort() };
}

/**
 * @param {{ changed: string[], added: string[], removed: string[] }} diff
 * @param {number} total files in the manifest.
 * @returns {string} the report printed by `verify`.
 */
export function report(diff, total) {
  const count = diff.changed.length + diff.added.length + diff.removed.length;
  if (!count) return `dsh untouched: all ${total} files under ${SCOPE}/ match the install.\n`;
  const lines = [`dsh untouched: ${count} of ${total} files under ${SCOPE}/ differ from the install:`];
  for (const [label, list] of [['changed', diff.changed], ['added', diff.added], ['removed', diff.removed]]) {
    for (const path of list) lines.push(`  ${label}  ${path}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Run the command line. Returns the exit code instead of exiting, for the tests.
 * @param {string[]} argv the arguments after the script path.
 * @param {{ log?: (s: string) => void, error?: (s: string) => void }} [io]
 * @returns {number}
 */
export function main(argv, io = {}) {
  const log = io.log ?? ((s) => process.stdout.write(s));
  const error = io.error ?? ((s) => process.stderr.write(s));
  const usage = 'usage: verify-dsh-untouched.mjs write <npm-root> <manifest>\n'
    + '       verify-dsh-untouched.mjs verify <npm-root> <manifest> [--mode warn|strict]\n';
  const [command, root, manifest, ...rest] = argv;
  if (!root || !manifest || !['write', 'verify'].includes(command)) { error(usage); return 2; }
  let mode = 'warn';
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--mode' && i + 1 < rest.length) mode = rest[++i];
    else if (rest[i].startsWith('--mode=')) mode = rest[i].slice('--mode='.length);
    else { error(usage); return 2; }
  }
  if (!MODES.includes(mode)) { error(`dsh untouched: unknown mode "${mode}" (use ${MODES.join(' or ')})\n`); return 2; }
  try {
    if (command === 'write') {
      const hashes = hashTree(root);
      writeFileSync(manifest, formatManifest(hashes));
      log(`dsh untouched: recorded ${hashes.size} files under ${join(root, SCOPE)} in ${manifest}\n`);
      return 0;
    }
    const before = parseManifest(readFileSync(manifest, 'utf8'));
    const diff = compare(before, hashTree(root));
    const text = report(diff, before.size);
    const dirty = diff.changed.length + diff.added.length + diff.removed.length > 0;
    if (!dirty) { log(text); return 0; }
    if (mode === 'strict') { error(text); return 1; }
    log(text);
    log('dsh untouched: report only (DSH_UNTOUCHED=warn); strict mode fails the build on this.\n');
    return 0;
  } catch (err) {
    error(`dsh untouched: ${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
