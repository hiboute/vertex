// The tests of this repository, in two groups:
//   node scripts/test.mjs [unit|browser|all]
// unit: plain Node tests (no browser). browser: tests that render a client half in a real
// Chromium (puppeteer-core or Playwright; CHROME_BIN, else Playwright's own Chromium).
// Every dependency comes from this repository's node_modules (npm ci).
import { readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(root, 'node_modules');
const mode = process.argv[2] || 'unit';
if (!['unit', 'browser', 'all'].includes(mode)) throw new Error('Use unit, browser or all.');

async function files(dir) {
  const out = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await files(path));
    else if (/(?:^|[/.])test\.mjs$/.test(path)) out.push(path);
  }
  return out;
}

const found = (await Promise.all(['plugins', 'packages', 'examples', 'scripts'].map(files))).flat().filter((p) => p !== join('scripts', 'test.mjs')).sort();
const browser = found.filter((p) => /(?:browser|client)\.test\.mjs$/.test(p));
const unit = found.filter((p) => !browser.includes(p));
// The browser the Chromium tests drive: CHROME_BIN or CHROMIUM_PATH, else the first one installed.
const chrome = process.env.CHROME_BIN || process.env.CHROMIUM_PATH || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((p) => existsSync(p));
// The names each test reads its dependencies from, all pointed at this repository's node_modules.
const env = { ...process.env, ...(chrome ? { CHROME_BIN: chrome, CHROMIUM_PATH: chrome } : {}), VERTEX_TEST_NODE_MODULES: modules, DSH_TEST_MODULES: modules, STEEL_TEST_NODE_PATH: modules, VERTEX_BROWSER_DEPS: modules };

async function run(label, list) {
  console.log(`\n${label}: ${list.length} test files`);
  const child = spawn(process.execPath, ['--test', '--test-concurrency=2', ...list], { cwd: root, env, stdio: 'inherit' });
  const code = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', (c) => done(c ?? 1)); });
  if (code) process.exit(code);
}

if (mode === 'all' || mode === 'unit') await run('Unit', unit);
if (mode === 'all' || mode === 'browser') await run('Chromium', browser);
