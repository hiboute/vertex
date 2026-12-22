/**
 * The weekly upgrade check (.github/workflows/upgrade-check.yml): what the
 * newest agent runtime and plugins would break, known before anyone upgrades.
 *
 *   plan          read the pins, ask npm for the newest versions and upstream
 *                 for its newest `dsh-v*` tag, write plan.json
 *   apply         rewrite the npm pins in the working tree to the newest versions
 *   apply --base  rewrite the DeepSeek base pin (dsh-base.json and the
 *                 Dockerfile's DSH_BASE_SHA) to upstream's newest tag
 *   verify-install verify the actual installed npm candidate and lockfile
 *   report        turn plan.json and the suites' logs into the issue body
 *   report-next   the same for `npm run test:next` (next-upstream.yml):
 *                 report-next <dir of test:next> [plan.json dir]
 *
 * Nothing is committed: the job runs the suites on the rewritten tree and
 * reports in one issue.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { alignDshDependencies, assertQualificationDependencies, isDshReleasePackage, readQualificationDependencies, RUNTIME } from './dsh-test-dependencies.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export { RUNTIME };
export const UPSTREAM = 'https://github.com/deepseek-ai/deepseek-harness';

/** Order two versions as semver does, prereleases (`0.2.3-alpha.4`) before their release. */
export function compareVersions(a, b) {
  const split = (v) => { const [core, pre] = String(v).split(/-(.*)/s); return { core: core.split('.').map(Number), pre: pre ? pre.split('.') : [] }; };
  const x = split(a), y = split(b);
  for (let i = 0; i < 3; i++) if ((x.core[i] ?? 0) !== (y.core[i] ?? 0)) return (x.core[i] ?? 0) - (y.core[i] ?? 0);
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * The newest `dsh-v*` tag in `git ls-remote --tags` output, with the commit it
 * names (the peeled `^{}` line of an annotated tag wins over the tag object).
 * @returns {{ tag: string, sha: string, version: string } | null}
 */
export function newestTag(lsRemote) {
  const tags = new Map();
  for (const line of String(lsRemote).split('\n')) {
    const match = /^([0-9a-f]{40})\s+refs\/tags\/(dsh-v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?))(\^\{\})?$/.exec(line.trim());
    if (!match) continue;
    const [, sha, tag, version, peeled] = match;
    if (peeled || !tags.has(tag)) tags.set(tag, { tag, sha, version });
  }
  return [...tags.values()].sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;
}

/** The DeepSeek base pin (dsh-base.json) against upstream's newest tag. */
export function basePlan(pin, newest) {
  return { pinned: pin.upstreamTag, pinnedSha: pin.sha, latest: newest?.tag ?? null, latestSha: newest?.sha ?? null, latestVersion: newest?.version ?? null, behind: Boolean(newest) && newest.sha !== pin.sha && compareVersions(newest.version, pin.version) > 0 };
}

/** dsh-base.json and the Dockerfile with the base moved to the plan's newest tag. */
export function applyBase({ dockerfile, base }, plan) {
  if (!plan.base?.behind) return { dockerfile, base };
  const pin = { ...JSON.parse(base), upstreamTag: plan.base.latest, sha: plan.base.latestSha, version: plan.base.latestVersion };
  if (!/^ARG DSH_BASE_SHA=\S+$/m.test(dockerfile)) throw new Error('The Dockerfile has no ARG DSH_BASE_SHA line.');
  return { dockerfile: dockerfile.replace(/^ARG DSH_BASE_SHA=\S+$/m, `ARG DSH_BASE_SHA=${pin.sha}`), base: `${JSON.stringify(pin, null, 2)}\n` };
}

/**
 * The versions this repository pins: the runtime (Dockerfile, package.json) and the plugins of a
 * catalog-plugins.txt, if the image ships one again (none since the community plugins left the image).
 */
export function readPins({ dockerfile, catalog = '', pkg }) {
  const runtime = /^ARG DSH_VERSION=(\S+)$/m.exec(dockerfile)?.[1];
  if (!runtime) throw new Error('The Dockerfile has no ARG DSH_VERSION line.');
  const data = JSON.parse(pkg);
  const declared = data.devDependencies?.[RUNTIME] ?? data.dependencies?.[RUNTIME];
  const family = [...Object.entries(data.dependencies ?? {}), ...Object.entries(data.devDependencies ?? {})].filter(([name]) => isDshReleasePackage(name));
  const plugins = catalog.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((spec) => {
    const at = spec.lastIndexOf('@');
    if (at <= 0) throw new Error(`catalog-plugins.txt: "${spec}" has no version.`);
    return { name: spec.slice(0, at), pinned: spec.slice(at + 1) };
  });
  return { runtime, declared, plugins, family };
}

export function makePlan(pins, latest) {
  const row = (name, pinned) => ({ name, pinned, latest: latest[name] ?? null, behind: Boolean(latest[name]) && latest[name] !== pinned });
  const rows = [row(RUNTIME, pins.runtime), ...pins.plugins.map((plugin) => row(plugin.name, plugin.pinned))];
  const mixed = (pins.family ?? []).filter(([, spec]) => spec !== pins.runtime);
  const mismatch = pins.declared && pins.declared !== pins.runtime ? `package.json pins ${RUNTIME} ${pins.declared}, the Dockerfile ${pins.runtime}.` : mixed.length ? `package.json mixes dsh release pins: ${mixed.map(([name, spec]) => `${name}@${spec}`).join(', ')}.` : null;
  return { rows, behind: rows.some((item) => item.behind), mismatch };
}

/** The three pin files with every row that is behind moved to its newest version. */
export function applyPlan({ dockerfile, catalog = '', pkg }, plan, testDependencies = {}) {
  const next = Object.fromEntries(plan.rows.filter((item) => item.behind).map((item) => [item.name, item.latest]));
  const data = JSON.parse(pkg);
  if (next[RUNTIME]) {
    dockerfile = dockerfile.replace(/^ARG DSH_VERSION=\S+$/m, `ARG DSH_VERSION=${next[RUNTIME]}`);
    for (const key of ['dependencies', 'devDependencies']) if (data[key]) data[key] = alignDshDependencies(data[key], next[RUNTIME]);
    data.devDependencies = { ...alignDshDependencies(data.devDependencies, next[RUNTIME]), ...testDependencies };
  }
  catalog = catalog.split('\n').map((line) => {
    const spec = line.trim(), at = spec.lastIndexOf('@');
    return spec && !spec.startsWith('#') && at > 0 && next[spec.slice(0, at)] ? `${spec.slice(0, at)}@${next[spec.slice(0, at)]}` : line;
  }).join('\n');
  return { dockerfile, catalog, pkg: `${JSON.stringify(data, null, 2)}\n` };
}

/** The lines of a `node --test` log that name a failing test, without duplicates. */
export function failures(log) {
  const names = [];
  for (const line of String(log ?? '').split('\n')) {
    const match = /^\s*(?:✖|not ok \d+ -)\s+(.+?)(?:\s+\([\d.]+ ?ms\))?\s*$/.exec(line);
    if (match && match[1] !== 'failing tests:' && !names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

const baseRow = (base) => `| DeepSeek base (\`dsh-base.json\`) | ${base.pinned} | ${base.latest ?? 'unknown'}${base.behind ? ' (newer)' : ''} |`;

export function report({ plan, suites, runUrl, date }) {
  const lines = [`Checked on ${date}.${runUrl ? ` [Run](${runUrl}).` : ''}`, ''];
  lines.push('| Package | Pinned | Newest |', '| --- | --- | --- |');
  for (const item of plan.rows) lines.push(`| \`${item.name}\` | ${item.pinned} | ${item.latest ?? 'unknown'}${item.behind ? ' (newer)' : ''} |`);
  if (plan.base) lines.push(baseRow(plan.base));
  lines.push('');
  if (plan.base?.behind) lines.push(`Upstream tagged ${plan.base.latest} (\`${plan.base.latestSha}\`); \`node scripts/upgrade-check.mjs apply --base\` moves the base to it (docs/upstream-alignment.md).`, '');
  if (plan.mismatch) lines.push(`Note: ${plan.mismatch}`, '');
  if (!plan.behind) { lines.push('Everything is on its newest version. Nothing to test.'); return lines.join('\n'); }
  if (!suites.length) { lines.push('The suites did not run. See the run.'); return lines.join('\n'); }
  lines.push('Image qualification: the npm candidate only. The dist base pin is unchanged and requires separate qualification.', '');
  const broken = suites.filter((suite) => suite.status !== 'passed');
  lines.push(broken.length ? `**${broken.length} of ${suites.length} suites fail on the newest versions.** The pins stay as they are.` : `**All ${suites.length} suites pass on the newest versions.** The npm candidate is qualified for a pin-change pull request; the dist base requires separate qualification.`, '');
  for (const suite of suites) {
    lines.push(`- ${suite.status === 'passed' ? 'Pass' : suite.status === 'skipped' ? 'Not run' : 'Fail'}: ${suite.name}`);
    for (const name of suite.failures.slice(0, 15)) lines.push(`  - ${name}`);
    if (suite.failures.length > 15) lines.push(`  - and ${suite.failures.length - 15} more`);
    if (suite.status === 'failed' && !suite.failures.length && suite.tail) lines.push('', '  ```', ...suite.tail.split('\n').map((line) => `  ${line}`), '  ```');
  }
  return lines.join('\n');
}

/** Marks the comment next-upstream.yml keeps up to date in the upgrade-check issue. */
export const NEXT_MARKER = '<!-- next-upstream -->';

/** The comment of next-upstream.yml: the product's suites on the next dsh, no pin moved. */
export function reportNext({ version, pinned, base, suites, runUrl, date }) {
  const lines = [NEXT_MARKER, `### Next upstream: \`${RUNTIME}@${version ?? 'unknown'}\``, '', `Checked on ${date}.${runUrl ? ` [Run](${runUrl}).` : ''} The suites run against the selected npm dsh release, with the npm pin still on ${pinned ?? 'its pin'}. The image tests the npm candidate, not the dist base. Nothing is opened or merged from here.`, ''];
  if (base) lines.push('| Pin | Pinned | Newest |', '| --- | --- | --- |', baseRow(base), '');
  if (!suites.length) { lines.push('The suites did not run. See the run.'); return lines.join('\n'); }
  const broken = suites.filter((suite) => suite.status !== 'passed');
  lines.push(broken.length ? `**${broken.length} of ${suites.length} suites fail on ${version}.**` : `**All ${suites.length} suites pass on ${version}.**`, '');
  for (const suite of suites) {
    lines.push(`- ${suite.status === 'passed' ? 'Pass' : suite.status === 'skipped' ? 'Not run' : 'Fail'}: ${suite.name}`);
    for (const name of suite.failures.slice(0, 25)) lines.push(`  - ${name}`);
    if (suite.failures.length > 25) lines.push(`  - and ${suite.failures.length - 25} more`);
    if (suite.status === 'failed' && !suite.failures.length && suite.tail) lines.push('', '  ```', ...suite.tail.split('\n').map((line) => `  ${line}`), '  ```');
  }
  return lines.join('\n');
}

const SUITES = [['install', 'Install with the newest versions'], ['unit', 'Unit tests'], ['browser', 'Browser tests'], ['runtime', 'Runtime tests'], ['image', 'Image smoke test']];
const NEXT_SUITES = [['unit', 'Unit tests'], ['browser', 'Browser tests'], ['runtime', 'Runtime tests'], ['image', 'Image smoke test']];
const files = () => ({ dockerfile: readFileSync(join(root, 'Dockerfile'), 'utf8'), catalog: existsSync(join(root, 'catalog-plugins.txt')) ? readFileSync(join(root, 'catalog-plugins.txt'), 'utf8') : '', pkg: readFileSync(join(root, 'package.json'), 'utf8'), base: readFileSync(join(root, 'dsh-base.json'), 'utf8') });
const readSuites = (dir, list) => list.filter(([id]) => existsSync(join(dir, `${id}.status`))).map(([id, name]) => {
  const log = existsSync(join(dir, `${id}.log`)) ? readFileSync(join(dir, `${id}.log`), 'utf8') : '';
  const status = readFileSync(join(dir, `${id}.status`), 'utf8').trim();
  return { name, status, failures: status === 'failed' ? failures(log) : [], tail: log.trim().split('\n').slice(-12).join('\n').slice(-1500) };
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flags = argv.filter((a) => a.startsWith('--')), [command, dir = '.upgrade-check', extra] = argv.filter((a) => !a.startsWith('--'));
  const planFile = join(dir, 'plan.json');
  if (command === 'plan') {
    const pins = readPins(files()), latest = {};
    for (const name of [RUNTIME, ...pins.plugins.map((plugin) => plugin.name)]) {
      try { latest[name] = execFileSync('npm', ['view', name, 'version'], { encoding: 'utf8' }).trim() || undefined; } catch { /* reported as unknown */ }
    }
    const plan = makePlan(pins, latest);
    try {
      const tags = execFileSync('git', ['ls-remote', '--tags', UPSTREAM, 'dsh-v*'], { encoding: 'utf8' });
      plan.base = basePlan(JSON.parse(files().base), newestTag(tags));
    } catch (error) { console.error(`upstream tags not read: ${error.message}`); plan.base = basePlan(JSON.parse(files().base), null); }
    writeFileSync(planFile, JSON.stringify(plan, null, 2));
    console.log(JSON.stringify(plan, null, 2));
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `behind=${plan.behind}\nbase_behind=${plan.base.behind}\n`, { flag: 'a' });
  } else if (command === 'apply' && flags.includes('--base')) {
    const next = applyBase(files(), JSON.parse(readFileSync(planFile, 'utf8')));
    writeFileSync(join(root, 'Dockerfile'), next.dockerfile); writeFileSync(join(root, 'dsh-base.json'), next.base);
  } else if (command === 'apply') {
    const plan = JSON.parse(readFileSync(planFile, 'utf8'));
    const candidate = plan.rows.find((row) => row.name === RUNTIME && row.behind)?.latest;
    const next = applyPlan(files(), plan, candidate ? readQualificationDependencies(candidate) : {});
    writeFileSync(join(root, 'Dockerfile'), next.dockerfile); writeFileSync(join(root, 'package.json'), next.pkg);
    if (existsSync(join(root, 'catalog-plugins.txt'))) writeFileSync(join(root, 'catalog-plugins.txt'), next.catalog);
  } else if (command === 'verify-install') {
    const data = JSON.parse(files().pkg);
    const version = data.devDependencies?.[RUNTIME] ?? data.dependencies?.[RUNTIME];
    assertQualificationDependencies(join(root, 'node_modules'), { ...data.dependencies, ...data.devDependencies }, version);
  } else if (command === 'report') {
    const plan = JSON.parse(readFileSync(planFile, 'utf8'));
    process.stdout.write(`${report({ plan, suites: readSuites(dir, SUITES), runUrl: process.env.RUN_URL, date: new Date().toISOString().slice(0, 10) })}\n`);
  } else if (command === 'report-next') {
    const version = existsSync(join(dir, 'version')) ? readFileSync(join(dir, 'version'), 'utf8').trim() : null;
    const plan = extra && existsSync(join(extra, 'plan.json')) ? JSON.parse(readFileSync(join(extra, 'plan.json'), 'utf8')) : null;
    const pinned = readPins(files()).runtime;
    process.stdout.write(`${reportNext({ version, pinned, base: plan?.base, suites: readSuites(dir, NEXT_SUITES), runUrl: process.env.RUN_URL, date: new Date().toISOString().slice(0, 10) })}\n`);
  } else { console.error('Use plan, apply [--base], verify-install, report or report-next.'); process.exit(2); }
}
