import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import YAML from 'yaml';
import { ASSETS, DEFAULT_ASSETS_DIR, IDENTITY, apply, brandIndex, resolveConfig } from './index.js';

// dsh-web-frontend/dist/index.html of @deepseek-ai/dsh 0.2.2-rc.5 (head as shipped).
const RC5_HEAD = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" href="./apple-touch-icon.png" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="DSH" />
    <link rel="icon" type="image/svg+xml" href="./favicon-dark.svg" media="(prefers-color-scheme: dark)" />
    <link rel="icon" type="image/svg+xml" href="./favicon.svg" media="(prefers-color-scheme: light)" />
    <title>DeepSeek Harness</title>
    <script type="module" crossorigin src="./assets/index-Ciz7DZxv.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;

/** What brand/apply.sh's two seds made of that page (the build-time rebrand this bundle replaces). */
function applyShOutput(html) {
  return html
    .replace('<title>DeepSeek Harness</title>', '<title>Vertex Harness</title><link rel="apple-touch-icon" href="./apple-touch-icon.png" /><link rel="icon" type="image/x-icon" href="./favicon.ico" sizes="any" /><meta name="apple-mobile-web-app-title" content="Vertex" /><meta name="application-name" content="Vertex Harness" />')
    .replace('<link rel="manifest" href="./manifest.webmanifest" />', '<link rel="manifest" href="/__harness/manifest.webmanifest" />');
}

/** A Host context with the two services the plugin uses. */
function host() {
  const routes = new Map(), taps = [], sections = [], disposers = [];
  const ctx = {
    effect(fn) { disposers.push(fn()); },
    webServer: {
      register(route) { assert.ok(!routes.has(route.path), `duplicate ${route.path}`); routes.set(route.path, route); return () => routes.delete(route.path); },
      tapIndex(fn) { taps.push(fn); return () => taps.splice(taps.indexOf(fn), 1); },
    },
    systemPrompt: {
      getSectionOrder: (name) => ({ HARNESS_IDENTITY: -1000 })[name],
      section(section) { sections.push(section); return () => sections.splice(sections.indexOf(section), 1); },
    },
  };
  return { ctx, routes, taps, sections, dispose: () => disposers.forEach((d) => d()) };
}

test('the page head is what apply.sh wrote into dsh 0.2.2-rc.5', () => {
  const { html, missing } = brandIndex(RC5_HEAD);
  assert.deepEqual(missing, []);
  assert.equal(html, applyShOutput(RC5_HEAD));
  assert.match(html, /<title>Vertex Harness<\/title>/);
  assert.doesNotMatch(html, /DeepSeek Harness|\.\/manifest\.webmanifest/);
  // Another manifest href is escaped into the attribute.
  assert.match(brandIndex(RC5_HEAD, { manifestHref: '/app.webmanifest?a=1&b="2"' }).html, /<link rel="manifest" href="\/app\.webmanifest\?a=1&amp;b=&quot;2&quot;" \/>/);
});

test('a page without the tags loads unchanged and says what it missed', () => {
  const page = '<html><head></head><body></body></html>';
  assert.deepEqual(brandIndex(page), { html: page, missing: ['title', 'manifest'] });
});

test('config: defaults, and a wrong value fails the load', async () => {
  assert.deepEqual(resolveConfig(undefined), { assetsDir: DEFAULT_ASSETS_DIR, manifestHref: '/__harness/manifest.webmanifest' });
  assert.deepEqual(resolveConfig({ manifestHref: '/m.json' }).manifestHref, '/m.json');
  assert.throws(() => resolveConfig({ assetsDir: '' }), /assetsDir/);
  assert.throws(() => resolveConfig({ manifestHref: 3 }), /manifestHref/);
  // A missing icon file fails the load too, not the first request for it.
  const empty = await mkdtemp(join(tmpdir(), 'vertex-brand-'));
  try { assert.throws(() => apply(host().ctx, { assetsDir: empty }), /ENOENT/); } finally { await rm(empty, { recursive: true, force: true }); }
});

test('apply: icon routes from brand/, the page tap and the identity line', async () => {
  const h = host();
  apply(h.ctx, {});
  assert.deepEqual([...h.routes.keys()].sort(), Object.keys(ASSETS).sort());
  for (const [path, [file, type]] of Object.entries(ASSETS)) {
    const route = h.routes.get(path);
    assert.equal(route.kind, 'exact');
    // The browser fetches the manifest and iOS the touch icon without the sign-in cookie.
    assert.equal(route.auth, 'anonymous');
    const response = await route.resource(new Request(`http://dsh${path}`));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), type);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(new URL(`./brand/${file}`, import.meta.url)));
    const etag = response.headers.get('etag');
    assert.equal((await route.resource(new Request(`http://dsh${path}`, { headers: { 'if-none-match': etag } }))).status, 304);
    const head = await route.resource(new Request(`http://dsh${path}`, { method: 'HEAD' }));
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
  }
  assert.equal(h.taps.length, 1);
  assert.equal(h.taps[0](RC5_HEAD), applyShOutput(RC5_HEAD));
  assert.deepEqual(h.sections, [{ name: 'harness:identity', order: -1000, text: IDENTITY }]);
  assert.equal(IDENTITY, 'You are an AI agent powered by Vertex Harness.');
  h.dispose();
  assert.equal(h.routes.size, 0);
  assert.equal(h.taps.length, 0);
  assert.equal(h.sections.length, 0);
});

test('apply: assetsDir serves another folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vertex-brand-'));
  try {
    for (const [, [file]] of Object.entries(ASSETS)) await writeFile(join(dir, file), `own ${file}`);
    const h = host();
    apply(h.ctx, { assetsDir: dir });
    assert.equal(await (await h.routes.get('/favicon.ico').resource(new Request('http://dsh/favicon.ico'))).text(), 'own favicon.ico');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the patch turns dsh\'s brand and identity off and inserts the plugin', () => {
  const rows = YAML.parse(readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8'));
  assert.deepEqual(rows.find((r) => r.id === 'ui-brand-official'), { id: 'ui-brand-official', disabled: true });
  // The row's whole config: dsh-web-app's personaPrefix, identity line off (the plugin says it).
  assert.deepEqual(rows.find((r) => r.id === 'system-prompt'), { id: 'system-prompt', config: { includeHarnessIdentity: false, personaPrefix: 'You are a coding agent powered by the {{model}} model.' } });
  assert.deepEqual(rows.find((r) => r.insert)?.insert, [{ id: 'vertex-brand', name: '@local/vertex-brand' }]);
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, '@local/vertex-brand');
  assert.equal(pkg.engines.dsh, '>=0.2.2-rc.5 <0.2.3-beta');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
});

/** Runs client.js against a page made of what it touches. */
function client() {
  let title = 'Vertex Harness';
  class Document {}
  Object.defineProperty(Document.prototype, 'title', { configurable: true, get() { return title; }, set(v) { title = v; } });
  const document = new Document();
  const dicts = { 'pm:en': { safety: 'can damage DeepSeek Harness or leak {what}' } };
  const locale = {
    registered: [],
    lookup(ns, key) { return dicts[`${ns}:en`]?.[key]; },
    translate(ns, key, params) { const t = this.lookup(ns, key) ?? key; return params ? t.replace(/\{(\w+)\}/g, (m, n) => params[n] ?? m) : t; },
    register(...args) { this.registered.push(args); return () => {}; },
  };
  const slots = [], disposers = [];
  const ctx = {
    locale,
    effect(fn) { disposers.push(fn()); },
    slots: { inject(_name, fn) { const r = fn(); if (r?.next) for (const _ of r); }, register(options) { slots.push(options.name); return () => {}; } },
  };
  let face;
  const window = { __ModuleLoader__: { load({ id, factory }) { face = { id, ...factory(() => ({ jsx: () => null, jsxs: () => null })) }; } } };
  vm.runInNewContext(readFileSync(new URL('./client.js', import.meta.url), 'utf8'), { window, Document, document, console });
  face.apply(ctx);
  return { face, document, locale, slots, dispose: () => disposers.forEach((d) => d()) };
}

test('client: brand slots, window title and dsh strings', () => {
  const c = client();
  assert.equal(c.face.id, '@local/vertex-brand');
  assert.deepEqual([...c.face.inject], ['slots', 'locale']);
  assert.deepEqual(c.slots.sort(), ['conversation.hero.brand.mark', 'sidebar.brand.mark', 'sidebar.brand.name']);
  c.document.title = 'DeepSeek Harness';
  assert.equal(c.document.title, 'Vertex Harness');
  c.document.title = 'Notes on DeepSeek Harness \u2014 DeepSeek Harness';
  assert.equal(c.document.title, 'Notes on DeepSeek Harness \u2014 Vertex Harness');
  c.document.title = 'Other page';
  assert.equal(c.document.title, 'Other page');
  // Dictionary text is renamed; what fills its parameters is not.
  assert.equal(c.locale.translate('pm', 'safety', { what: 'DeepSeek Harness data' }), 'can damage Vertex Harness or leak DeepSeek Harness data');
  assert.equal(c.locale.translate('pm', 'missing'), 'missing');
  assert.deepEqual(JSON.parse(JSON.stringify(c.locale.registered)), [['vertex-brand', 'en', { name: 'Vertex Harness' }]]);
  c.dispose();
  c.document.title = 'DeepSeek Harness';
  assert.equal(c.document.title, 'DeepSeek Harness');
  assert.equal(c.locale.translate('pm', 'safety', { what: 'x' }), 'can damage DeepSeek Harness or leak x');
});
