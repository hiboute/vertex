// dsh only lets a bundle import the @deepseek-ai packages its package.json
// declares (dependencies or peerDependencies). An undeclared import fails at
// activation with ERR_MODULE_NOT_FOUND on the live image, not in unit tests.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('.', import.meta.url).pathname;
const sources = (dir) => readdirSync(dir).flatMap((name) => {
	if (name === 'node_modules' || name.startsWith('.')) return [];
	const path = join(dir, name);
	if (statSync(path).isDirectory()) return sources(path);
	return /\.(m?js)$/.test(name) && !/test\.mjs$/.test(name) ? [path] : [];
});
let failed = 0;
// Every local bundle: a top-level folder whose package.json has a dsh section
// (the roadmap bundles, and the ones profile-setup.sh links on its own, like
// studio and spark-console).
const bundles = readdirSync(root).filter((name) => {
	if (name === 'node_modules' || name.startsWith('.')) return false;
	try { return Boolean(JSON.parse(readFileSync(join(root, name, 'package.json'), 'utf8')).dsh); } catch { return false; }
});
for (const b of JSON.parse(readFileSync(join(root, 'roadmap-bundles.json'), 'utf8'))) assert.ok(bundles.includes(b.directory), `roadmap bundle ${b.directory} is checked`);
assert.ok(bundles.length > 5, 'found the local bundles');
for (const directory of bundles) {
	const dir = join(root, directory);
	const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	const name = manifest.name;
	const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]);
	const imported = new Set();
	for (const file of sources(dir)) for (const m of readFileSync(file, 'utf8').matchAll(/(?:import\s*\(\s*|from\s+)['"](@deepseek-ai\/dsh-[a-z-]+)['"]/g)) imported.add(m[1]);
	const missing = [...imported].filter((p) => !declared.has(p));
	try { assert.deepEqual(missing, [], `${name} imports ${missing.join(', ')} without declaring it in package.json`); console.log(`ok - ${name} declares its dsh imports`); }
	catch (e) { failed++; console.log(`not ok - ${e.message}`); }
}
if (failed) process.exit(1);
