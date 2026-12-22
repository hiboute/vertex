import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findDshClientPackages } from '../scripts/dsh-test-dependencies.mjs';

// The Client half registers itself with dsh's module loader; a stub loader reaches its exports.
async function loadClient() {
  const source = await readFile(new URL('./client.js', import.meta.url), 'utf8');
  let loaded;
  new Function('window', source)({ __ModuleLoader__: { load: (module) => { loaded = module; } } });
  assert.equal(loaded.id, '@local/vertex-look');
  return loaded.factory(() => { throw new Error('vertex-look requires nothing'); });
}
const look = await loadClient();
const css = look.css();

test('every light token has a dark value', () => {
  // Dark sets a few more (the layers, floating and elevated fills): light keeps dsh's white for those.
  for (const key of Object.keys(look.TOKENS.light)) assert.ok(key in look.TOKENS.dark, `${key} has a dark value`);
  for (const key of [...Object.keys(look.TOKENS.light), ...Object.keys(look.TOKENS.dark)]) assert.match(key, /^--(dsw|vertex-look)-[a-z0-9-]+$/);
});

test('tokens outrank dsh\'s palette selectors and stay at the strength of Settings > Brand', () => {
  // dsh: `body` and `body[data-ds-dark-theme]`; Settings > Brand: `html body:not(...)` and `html body[...]`.
  assert.ok(css.includes('html body:not([data-ds-dark-theme]){--dsw-alias-bg-base:#ffffff;'));
  assert.ok(css.includes('html body[data-ds-dark-theme]{--dsw-alias-bg-base:#1f1f1e;'));
  // The heading font is set on `body` alone, so the brand's `html body` rule replaces it.
  assert.match(css, /(^|\n)body\{--vertex-look-heading-font:ui-serif,/);
  // No token Settings > Brand sets is set here: the admin's accent, button color and fonts stay whole.
  const set = new Set([...Object.keys(look.TOKENS.light), ...Object.keys(look.TOKENS.dark)]);
  for (const token of ['--dsw-alias-state-business-primary', '--dsw-alias-button-info-fill', '--dsw-alias-button-primary-fill', '--dsw-alias-brand-primary', '--dsw-alias-brand-text']) assert.ok(!set.has(token), token);
  assert.doesNotMatch(css, /--dsh-font-family-(text|code)-default:/);
});

test('layout rules name dsh classes by their local name, never by a build hash', () => {
  assert.doesNotMatch(css, /\.[A-Za-z0-9_-]{6}_[A-Za-z]/, 'no hashed class selector');
  assert.match(css, /:is\(\[class\$="_newSession"\],\[class\*="_newSession "\]\)/);
});

// Classes that only dsh 0.2.3 has (the outline button variant and the automation recommendations);
// on an older dsh those rules match nothing.
const NEWER = new Set(['outline', 'recommendation']);

test('every class the look names is in the installed dsh client styles', async () => {
  const modules = process.env.VERTEX_TEST_MODULES || new URL('../node_modules', import.meta.url).pathname;
  const packages = findDshClientPackages(modules);
  assert.ok(new Set(packages.map(({ name }) => name)).size > 10, 'found dsh client packages');
  const sources = (await Promise.all(packages.map(({ folder }) => readFile(join(folder, 'lib', 'client.js'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  })))).join('\n');
  const names = [...new Set([...css.matchAll(/\[class\$="_([A-Za-z]+)"\]/g)].map((m) => m[1]))];
  assert.ok(names.length > 15, `found the class names (${names.length})`);
  const missing = names.filter((name) => !new RegExp(`[A-Za-z0-9_-]{6}_${name}(?![A-Za-z0-9_-])`).test(sources) && !NEWER.has(name));
  assert.deepEqual(missing, [], `dsh no longer has ${missing.join(', ')}: update vertex-look/client.js`);
});
