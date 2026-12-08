import { readdir, access, realpath } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// VERTEX_TEST_MODULES: the node_modules folder the suites take dsh and the
// test-only packages from (this repository's own by default). `npm run
// test:next` points it at a cache holding the next dsh (scripts/test-next.mjs).
const modules = resolve(process.env.VERTEX_TEST_MODULES || join(root, 'node_modules'));
const mode = process.argv[2] || 'unit';
if (!['unit', 'browser', 'runtime', 'all'].includes(mode)) throw new Error('Use unit, browser, runtime or all.');
async function files(dir) {
  const result = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    if (['node_modules', '.git', 'test-results', 'playwright-report'].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) result.push(...await files(path));
    else if (path !== 'scripts/test.mjs' && /(?:^|[/.])test\.mjs$/.test(path)) result.push(path);
  }
  return result;
}
const found = (await files('')).sort();
// Runtime: tests/ of the core and of each plugin (plugins/<id>/tests/).
const runtime = found.filter((p) => p.startsWith('tests/') || /^plugins\/[^/]+\/tests\//.test(p));
const browser = found.filter((p) => !runtime.includes(p) && /(?:browser|client)\.test\.mjs$/.test(p));
const unit = found.filter((p) => !runtime.includes(p) && !browser.includes(p) && !p.endsWith('/live.test.mjs'));
// A gate a test starts never writes network rules into the machine that runs the tests (gate/network-policy.mjs), and
// takes any free port for its model route (gate/model-proxy.mjs), as two gates may run at once.
const env = { VERTEX_NETWORK_POLICY: 'off', VERTEX_MODEL_PROXY_PORT: '0', ...process.env, DSH_NODE_MODULES: modules, VERTEX_TEST_MODULES: modules, VERTEX_TEST_NODE_MODULES: modules, VERTEX_TEST_NODE_PATH: modules, DSH_NODE_PATH: modules, DSH_TEST_MODULES: modules, VERTEX_BROWSER_DEPS: modules, STEEL_TEST_NODE_PATH: modules, NODE_PATHS: modules };
// Another folder than the repository's own: every process of the suites (and
// each dsh they start, which passes NODE_OPTIONS on) resolves the bare imports
// of this repository's files from that folder (scripts/test-modules-hook.mjs).
const real = async (path) => realpath(path).catch(() => path);
if (await real(modules) !== await real(join(root, 'node_modules'))) {
  env.NODE_OPTIONS = `${env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ` : ''}--import=${join(root, 'scripts', 'test-modules-hook.mjs')}`;
}
if (mode !== 'unit') {
  let executable = process.env.CHROME_BIN || process.env.CHROMIUM_PATH;
  if (!executable) {
    try { await access('/usr/bin/chromium'); executable = '/usr/bin/chromium'; }
    catch { const { chromium } = await import(join(modules, 'playwright', 'index.mjs')); executable = chromium.executablePath(); }
  }
  env.CHROME_BIN = executable;
  env.CHROMIUM_PATH = executable;
}
async function run(label, list) {
  if (!list.length) throw new Error(`No ${label} tests were found.`);
  console.log(`\n${label}: ${list.length} test files`);
  const child = spawn(process.execPath, ['--test', '--test-concurrency=2', ...list], { cwd: root, env, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code) => resolve(code ?? 1)); });
  if (code) process.exit(code);
}
if (mode === 'all' || mode === 'unit') await run('Unit and service integration', unit);
if (mode === 'all' || mode === 'browser') await run('Chromium workflows', browser);
if (mode === 'all' || mode === 'runtime') await run('Pinned host and gateway integration', runtime);
