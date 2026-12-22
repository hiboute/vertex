/**
 * `npm run test:next`: the suites of this repository against the next dsh, the
 * one upstream tags `alpha` on npm, without touching package.json, the lock
 * file or node_modules.
 *
 *   node scripts/test-next.mjs [--dsh <tag or version>] [--suites unit,browser,runtime] [--out <dir>]
 *
 * It installs this repository's devDependencies, with `@deepseek-ai/dsh` at
 * the chosen version, into a cache folder of its own
 * ($VERTEX_NEXT_CACHE, default ~/.cache/vertex-harness/next/<version>; reused
 * while the version and the devDependencies are the same), then runs
 * scripts/test.mjs once per suite with VERTEX_TEST_MODULES pointing there.
 * Each suite's log and status (passed or failed) go to --out (default
 * .upgrade-check/next), as upgrade-check.yml lays them out, and the exit code
 * is 1 when a suite fails. `--dsh` also comes from VERTEX_NEXT_DSH.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { alignDshDependencies, assertQualificationDependencies, readQualificationDependencies, RUNTIME } from './dsh-test-dependencies.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SUITES = ['unit', 'browser', 'runtime'];

/**
 * The package.json of the cache folder: this repository's devDependencies,
 * with dsh at `version` and every `file:` path made absolute.
 */
export function cacheManifest(pkg, version, repo, testDependencies = {}) {
  const devDependencies = {};
  for (const [name, spec] of Object.entries(alignDshDependencies(pkg.devDependencies, version))) {
    if (spec.startsWith('file:') && !isAbsolute(spec.slice(5))) devDependencies[name] = `file:${resolve(repo, spec.slice(5))}`;
    else devDependencies[name] = spec;
  }
  Object.assign(devDependencies, testDependencies, { [RUNTIME]: version });
  return { name: 'vertex-harness-next', private: true, description: `The suites' modules with ${RUNTIME} ${version} (scripts/test-next.mjs).`, type: 'module', devDependencies };
}

function args(argv) {
  const out = { dsh: process.env.VERTEX_NEXT_DSH || 'alpha', suites: SUITES, out: join(root, '.upgrade-check', 'next') };
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i + 1];
    if (argv[i] === '--dsh') { out.dsh = value; i++; }
    else if (argv[i] === '--suites') { out.suites = value.split(',').filter(Boolean); i++; }
    else if (argv[i] === '--out') { out.out = resolve(value); i++; }
    else throw new Error(`Unknown argument ${argv[i]}. Use --dsh, --suites or --out.`);
  }
  for (const suite of out.suites) if (!SUITES.includes(suite)) throw new Error(`Unknown suite ${suite}. Use ${SUITES.join(', ')}.`);
  return out;
}

async function main() {
  const opts = args(process.argv.slice(2));
  const version = /^\d+\.\d+\.\d+/.test(opts.dsh) ? opts.dsh : execFileSync('npm', ['view', `${RUNTIME}@${opts.dsh}`, 'version'], { encoding: 'utf8' }).trim();
  if (!version) throw new Error(`npm has no ${RUNTIME}@${opts.dsh}.`);
  const cache = resolve(process.env.VERTEX_NEXT_CACHE || join(homedir(), '.cache', 'vertex-harness', 'next', version));
  const candidate = cacheManifest(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')), version, root, readQualificationDependencies(version));
  const manifest = `${JSON.stringify(candidate, null, 2)}\n`;
  const installed = join(cache, 'node_modules', RUNTIME, 'package.json');
  const fresh = existsSync(join(cache, 'package-lock.json')) && existsSync(installed) && JSON.parse(readFileSync(installed, 'utf8')).version === version && existsSync(join(cache, 'package.json')) && readFileSync(join(cache, 'package.json'), 'utf8') === manifest;
  console.log(`${RUNTIME} ${opts.dsh === version ? version : `${opts.dsh} = ${version}`}, modules in ${cache}${fresh ? ' (cached)' : ''}`);
  if (!fresh) {
    rmSync(join(cache, 'node_modules'), { recursive: true, force: true });
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, 'package.json'), manifest);
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=true', '--loglevel=error'], { cwd: cache, stdio: 'inherit' });
  }
  assertQualificationDependencies(join(cache, 'node_modules'), candidate.devDependencies, version);

  mkdirSync(opts.out, { recursive: true });
  writeFileSync(join(opts.out, 'version'), `${version}\n`);
  const modules = join(cache, 'node_modules');
  const statuses = {};
  for (const suite of opts.suites) {
    const log = createWriteStream(join(opts.out, `${suite}.log`));
    const child = spawn(process.execPath, [join(root, 'scripts', 'test.mjs'), suite], { cwd: root, env: { ...process.env, VERTEX_TEST_MODULES: modules, VERTEX_TEST_DSH_VERSION: version }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { process.stdout.write(chunk); log.write(chunk); });
    const code = await new Promise((done, fail) => { child.once('error', fail); child.once('close', (c) => done(c ?? 1)); });
    await new Promise((done) => log.end(done));
    statuses[suite] = code === 0 ? 'passed' : 'failed';
    writeFileSync(join(opts.out, `${suite}.status`), `${statuses[suite]}\n`);
  }
  console.log(`\n${RUNTIME} ${version}: ${Object.entries(statuses).map(([suite, status]) => `${suite} ${status}`).join(', ')} (logs in ${opts.out})`);
  if (Object.values(statuses).includes('failed')) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
