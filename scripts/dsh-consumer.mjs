#!/usr/bin/env node
/**
 * Installs dsh from the fork's tarballs (the dsh-dist image, docs/upstream-alignment.md)
 * instead of npm: the Dockerfile's `DSH_SOURCE=dist`.
 *
 *   manifest <dir>...       print the package.json of a consumer folder: every
 *                           tarball under the dirs as a `file:` dependency, as
 *                           upstream's release:verify-packed-install writes it
 *                           (a tarball for another os or cpu is optional)
 *   check <node_modules>    after `npm install` there: fail when any
 *                           @deepseek-ai package did not come from a tarball
 *
 * Every package of the dsh and vendor families is a direct `file:` dependency,
 * so npm takes it from our tarball even when the registry has the same version
 * string; `check` proves it from npm's own record (node_modules/.package-lock.json).
 * The one exception: the per-platform prebuilds of @deepseek-ai/node-addon-system
 * (the Landlock launcher), which upstream builds in a separate native workflow
 * and the dist image does not carry; they come from npm at the version the
 * entry names, and `check` lists them. The same holds for the few @deepseek-ai
 * packages published outside the monorepo (EXTERNAL).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCOPE = '@deepseek-ai/';
/** Packages allowed from the registry: platform prebuilds the dist image does not hold. */
export const PREBUILD = /^@deepseek-ai\/node-addon-system-[a-z0-9]+-[a-z0-9-]+$/;
/** @deepseek-ai packages upstream publishes outside the monorepo (own repository and
 * version line, so no tarball of the fork can hold them): taken from npm like any dependency. */
export const EXTERNAL = /^@deepseek-ai\/libreoffice-kit(?:-[a-z0-9-]+)?$/;

const NODE_OS = { linux: 'linux', darwin: 'darwin', win32: 'win32' };
/** Does a package.json's os/cpu list allow this platform? (npm's rules: a `!x` entry excludes.) */
export function fits(list, value) {
  if (!Array.isArray(list) || !list.length) return true;
  if (list.includes(`!${value}`)) return false;
  const positive = list.filter((item) => !item.startsWith('!'));
  return !positive.length || positive.includes(value);
}

/**
 * @param {{ name: string, os?: string[], cpu?: string[], path: string }[]} packages one per tarball.
 * @param {{ platform: string, arch: string }} host
 * @returns {object} the consumer package.json.
 */
export function consumerManifest(packages, host = { platform: process.platform, arch: process.arch }) {
  const dependencies = {}, optionalDependencies = {};
  for (const pkg of [...packages].sort((a, b) => a.name.localeCompare(b.name))) {
    if (dependencies[pkg.name] || optionalDependencies[pkg.name]) throw new Error(`Two tarballs for ${pkg.name}.`);
    const own = fits(pkg.os, NODE_OS[host.platform] ?? host.platform) && fits(pkg.cpu, host.arch);
    (own ? dependencies : optionalDependencies)[pkg.name] = `file:${pkg.path}`;
  }
  if (!dependencies['@deepseek-ai/dsh']) throw new Error('No @deepseek-ai/dsh tarball.');
  return { name: 'dsh-from-fork', private: true, description: 'dsh installed from the dsh-dist tarballs (scripts/dsh-consumer.mjs).', dependencies, optionalDependencies };
}

/**
 * @param {object} lock node_modules/.package-lock.json.
 * @returns {{ registry: string[], prebuilds: string[] }} @deepseek-ai packages not installed from a file: tarball.
 */
export function notFromTarballs(lock) {
  const registry = [], prebuilds = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    const at = path.lastIndexOf('node_modules/');
    const name = at < 0 ? '' : path.slice(at + 'node_modules/'.length);
    if (!name.startsWith(SCOPE) || entry.link) continue;
    if (String(entry.resolved ?? '').startsWith('file:')) continue;
    (PREBUILD.test(name) || EXTERNAL.test(name) ? prebuilds : registry).push(`${name}@${entry.version} (${entry.resolved ?? 'no source recorded'})`);
  }
  return { registry, prebuilds };
}

function tarballs(dirs) {
  const out = [];
  for (const dir of dirs) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.tgz')).sort()) {
      const path = resolve(dir, file);
      const pkg = JSON.parse(execFileSync('tar', ['-xzOf', path, 'package/package.json'], { encoding: 'utf8', maxBuffer: 16 << 20 }));
      out.push({ name: pkg.name, os: pkg.os, cpu: pkg.cpu, path });
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'manifest' && rest.length) {
    const found = tarballs(rest);
    process.stdout.write(`${JSON.stringify(consumerManifest(found), null, 2)}\n`);
    console.error(`dsh-consumer: ${found.length} tarballs`);
  } else if (command === 'check' && rest.length === 1) {
    const { registry, prebuilds } = notFromTarballs(JSON.parse(readFileSync(join(rest[0], '.package-lock.json'), 'utf8')));
    for (const line of prebuilds) console.log(`from npm (not in dsh-dist): ${line}`);
    if (registry.length) {
      console.error(`These @deepseek-ai packages came from the registry, not from the fork's tarballs:\n  ${registry.join('\n  ')}`);
      process.exit(1);
    }
    console.log('dsh-consumer: every other @deepseek-ai package comes from the fork\'s tarballs');
  } else { console.error('Use: manifest <dir>... | check <node_modules>'); process.exit(2); }
}
