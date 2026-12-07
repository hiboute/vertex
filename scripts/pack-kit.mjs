// Makes the npm archive of the kit (kit/, @local/vertex-kit): what a plugin
// installed as a package in a person's dsh profile depends on.
//
//   node scripts/pack-kit.mjs [output folder]     default: dist/
//
// The archive holds the files kit/package.json lists and nothing else. The
// last line printed is its path.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const kit = join(root, 'kit');

/** The files of the kit that are missing, or that import something an installed copy would not have. */
export function kitProblems(dir = kit) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const problems = [];
  for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    if (Object.keys(manifest[key] ?? {}).length) problems.push(`package.json has ${key}: the kit depends on nothing.`);
  }
  for (const file of manifest.files) {
    if (!existsSync(join(dir, file))) { problems.push(`${file} is listed and missing.`); continue; }
    for (const [, from] of readFileSync(join(dir, file), 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)\b[^'"\n;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/g).map((m) => [m[0], m[1] ?? m[2]])) {
      if (from.startsWith('node:')) continue;
      if (/^\.\/[\w.-]+\.js$/.test(from) && manifest.files.includes(from.slice(2))) continue;
      problems.push(`${file} imports ${from}: only node: modules and the kit's own listed files.`);
    }
  }
  for (const target of Object.values(manifest.exports)) {
    if (target !== './package.json' && !manifest.files.includes(target.slice(2))) problems.push(`exports names ${target}, which files does not list.`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = kitProblems();
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  const out = resolve(process.argv[2] ?? join(root, 'dist'));
  mkdirSync(out, { recursive: true });
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], { cwd: kit, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  console.log(join(out, filename));
}
