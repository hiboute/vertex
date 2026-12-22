// The dsh release family has one version; vendor packages have their own
// versions. Keep qualification installs coherent without changing main's pins.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const RUNTIME = '@deepseek-ai/dsh';
export const isDshReleasePackage = (name) => name === RUNTIME || name.startsWith(`${RUNTIME}-`);

export function alignDshDependencies(dependencies, version) {
  return Object.fromEntries(Object.entries(dependencies ?? {}).map(([name, spec]) =>
    [name, isDshReleasePackage(name) ? version : spec]));
}

// These packages are directly imported by the qualification tests. In
// particular, npm is not required to hoist dsh's transitive dependencies.
export function qualificationDependencies(version, runtimeDeps, proxyDeps) {
  const vendor = (deps, name) => {
    const spec = deps?.[name];
    if (typeof spec !== 'string' || !spec.trim()) throw new Error(`The candidate does not declare ${name}; review its test dependencies.`);
    return spec;
  };
  return {
    '@deepseek-ai/dsh-llm': version,
    '@deepseek-ai/dsh-http-proxy': version,
    '@deepseek-ai/cordis': vendor(runtimeDeps, '@deepseek-ai/cordis'),
    '@deepseek-ai/schemastery': vendor(runtimeDeps, '@deepseek-ai/schemastery'),
    undici: vendor(proxyDeps, 'undici'),
  };
}

// Read the candidate's published dependency metadata, not the current
// checkout's installed packages. A missing package/version is a hard failure.
export function readQualificationDependencies(version, npmView = (name, v) =>
  JSON.parse(execFileSync('npm', ['view', `${name}@${v}`, 'dependencies', '--json'], { encoding: 'utf8' }))) {
  return qualificationDependencies(version, npmView(RUNTIME, version), npmView('@deepseek-ai/dsh-http-proxy', version));
}

// The candidate must be what is actually installed at the test root. Do not
// satisfy these direct dependencies from a different installation or ancestor.
export function assertQualificationLock(lock, version) {
  const packages = lock?.packages;
  if (!packages || packages[`node_modules/${RUNTIME}`]?.version !== version) {
    throw new Error(`The qualification lock does not contain ${RUNTIME}@${version} at its root.`);
  }
  for (const [path, manifest] of Object.entries(packages)) {
    const name = path.split('node_modules/').at(-1);
    if (path && isDshReleasePackage(name) && manifest.version !== version) {
      throw new Error(`Mixed dsh release in qualification lock: ${path}@${manifest.version}, expected ${version}`);
    }
  }
}

export function assertQualificationDependencies(modules, dependencies, version) {
  const lock = JSON.parse(readFileSync(join(modules, '..', 'package-lock.json'), 'utf8'));
  assertQualificationLock(lock, version);
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!isDshReleasePackage(name) && !['@deepseek-ai/cordis', '@deepseek-ai/schemastery', 'undici'].includes(name)) continue;
    const manifest = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
    if (manifest.name !== name || manifest.version !== lock.packages[`node_modules/${name}`]?.version || (isDshReleasePackage(name) && manifest.version !== version)) {
      throw new Error(`Expected ${name}@${isDshReleasePackage(name) ? version : spec}; installed ${manifest.name}@${manifest.version}`);
    }
    console.log(`qualification: ${manifest.name}@${manifest.version}`);
  }
}

// npm may keep packages nested below their consumer rather than at the root.
// Walk only actual package directories and their child node_modules. Never
// follow links into another install or a local file: dependency.
export function findDshClientPackages(modules) {
  const found = [];
  const directories = (path) => readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  const visit = (root) => {
    for (const entry of directories(root)) {
      const path = join(root, entry.name);
      const packages = entry.name.startsWith('@') ? directories(path).map((child) =>
        [`${entry.name}/${child.name}`, join(path, child.name)]) : [[entry.name, path]];
      for (const [name, folder] of packages) {
        if (name.startsWith('@deepseek-ai/dsh-client-ui-')) found.push({ name, folder });
        const nested = join(folder, 'node_modules');
        if (existsSync(nested) && lstatSync(nested).isDirectory()) visit(nested);
      }
    }
  };
  visit(modules);
  return found;
}
