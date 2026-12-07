// Pastes the web editors of the artifact kinds (artifacts/kinds/<kind>.client.js) into
// artifacts/client.js, between the `// <kinds>` and `// </kinds>` markers: dsh serves a
// bundle's client as one file. Run after changing a kind's client: node scripts/build-artifacts-client.mjs
// (--check exits 1 when client.js is out of date).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'artifacts', 'client.js');
const dir = join(root, 'artifacts', 'kinds');

export function built() {
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf('    // <kinds>\n');
  const end = source.indexOf('    // </kinds>\n');
  if (start < 0 || end < start) throw new Error('artifacts/client.js has no // <kinds> markers.');
  const parts = readdirSync(dir).filter((n) => n.endsWith('.client.js')).sort().map((n) => {
    const text = readFileSync(join(dir, n), 'utf8');
    if (/[^\x00-\x7f]/.test(text)) throw new Error(`artifacts/kinds/${n}: ASCII only (write other characters as \\u escapes).`);
    return text.endsWith('\n') ? text : text + '\n';
  });
  return {source, next: source.slice(0, start) + '    // <kinds>\n' + parts.join('') + source.slice(end)};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {source, next} = built();
  if (process.argv.includes('--check')) {
    if (source !== next) { console.error('artifacts/client.js is out of date: run node scripts/build-artifacts-client.mjs'); process.exit(1); }
  } else if (source !== next) writeFileSync(file, next);
}
