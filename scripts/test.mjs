// The tests of this repository (plain Node, no browser): node scripts/test.mjs
// Every *.test.mjs under examples/ and scripts/, with dependencies from this repository's node_modules (npm ci).
import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

const found = (await Promise.all(['examples', 'scripts'].map(files))).flat().sort();
console.log(`${found.length} test files`);
const child = spawn(process.execPath, ['--test', '--test-concurrency=2', ...found], { cwd: root, stdio: 'inherit' });
process.exitCode = await new Promise((done, fail) => { child.once('error', fail); child.once('exit', (c) => done(c ?? 1)); });
