// The look in a real Chromium, on a page with dsh's class names and selectors: it beats dsh's rules
// in either load order, the collapsed rail keeps dsh's layout, and Settings > Brand beats the look.
// VERTEX_BROWSER_DEPS=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node --test vertex-look/look.browser.test.mjs
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBrand } from '../gate/brand.mjs';

const deps = process.env.VERTEX_BROWSER_DEPS;
const require = createRequire(deps ? join(deps, 'vertex-browser-test.cjs') : import.meta.url);
const { chromium } = require('playwright-core');

const client = await readFile(new URL('./client.js', import.meta.url), 'utf8');
// What dsh 0.2.3 declares for these places (dsh-client-ui-theme, -layout, -sidebar, -primitives).
const DSH = `
body{--dsw-alias-bg-base:#fff;--dsw-specific-sidebar-fill:#f9fafb;--dsw-alias-button-primary-fill:#0f1115}
body[data-ds-dark-theme]{--dsw-alias-bg-base:#151517;--dsw-specific-sidebar-fill:#1b1b1c;--dsw-alias-button-primary-fill:#f9fafb}
.pI_x6G_sidebarCol{border-right:.5px solid #0000001f}
.hHd-Xa_newSessionContent{justify-content:center;display:flex}
.hHd-Xa_scrollArea{display:grid;grid-template-rows:8px max-content 2px max-content}
.hHd-Xa_panelList{grid-area:2/2;display:flex}
.D8qCfW_outline{background:0 0;box-shadow:inset 0 0 0 .5px #0000001f}
.X_2TxG_pageTitle{font-family:sans-serif;font-weight:600}`;
const PAGE = `<!doctype html><html><head></head><body>
<div data-plugin="@deepseek-ai/dsh-client-ui-sidebar"><div class="hHd-Xa_root hHd-Xa_quietBars" id="sidebar">
  <div class="hHd-Xa_newSessionRow"><button class="hHd-Xa_newSession"><span class="hHd-Xa_newSessionContent" id="new"><span class="hHd-Xa_newSessionLabel hHd-Xa_wide">New Session</span></span></button></div>
  <div class="hHd-Xa_scrollArea"><nav class="hHd-Xa_panelList" id="links"><span class="hHd-Xa_panelGlyph"><svg id="glyph" width="20" height="20"></svg></span></nav><div class="hHd-Xa_regionArea"></div></div>
</div></div>
<div class="pI_x6G_sidebarCol" id="col"></div>
<h1 class="X_2TxG_pageTitle" id="title">Plugins</h1>
<button class="D8qCfW_button D8qCfW_outline D8qCfW_sm" id="refresh">Refresh</button>
</body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || process.env.CHROME_BIN || undefined });
const dir = await mkdtemp(join(tmpdir(), 'vertex-look-'));
after(async () => { await browser.close(); await rm(dir, { recursive: true, force: true }); });

/** A page with dsh's styles and the look, loaded in the order asked; `brand` is Settings > Brand's stylesheet. */
async function open({ dshFirst, dark = false, brand = '' }) {
  const page = await browser.newPage();
  await page.setContent(PAGE);
  const dsh = () => page.addStyleTag({ content: DSH });
  if (dshFirst) await dsh();
  await page.evaluate((source) => {
    window.__ModuleLoader__ = { load: (module) => { window.__look = module.factory(() => null); } };
    new Function(source)();
    window.__look.apply({ effect: (start) => { window.__stop = start(); } });
  }, client);
  if (!dshFirst) await dsh();
  if (brand) await page.evaluate((css) => { const s = document.createElement('style'); s.dataset.vertexBrand = ''; s.textContent = css; document.head.append(s); }, brand);
  if (dark) await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''));
  return page;
}
const read = (page) => page.evaluate(() => {
  const style = (id) => getComputedStyle(document.getElementById(id));
  const token = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
  return { base: token('--dsw-alias-bg-base'), sidebar: token('--dsw-specific-sidebar-fill'), primary: token('--dsw-alias-button-primary-fill'), accent: token('--dsw-alias-state-business-primary'),
    newSession: style('new').justifyContent, linksRow: style('links').gridRowStart, linksPosition: style('links').position, rule: style('col').borderRightColor,
    title: style('title').fontFamily, titleWeight: style('title').fontWeight, refresh: style('refresh').boxShadow, glyph: style('glyph').width };
});

for (const dshFirst of [true, false]) {
  test(`the look beats dsh's rules (dsh's styles ${dshFirst ? 'before' : 'after'} the look's)`, async () => {
    for (const dark of [false, true]) {
      const page = await open({ dshFirst, dark });
      const got = await read(page);
      assert.equal(got.base, dark ? '#1f1f1e' : '#ffffff');
      assert.equal(got.sidebar, got.base, 'no grey: the sidebar is the page fill');
      assert.equal(got.primary, dark ? '#f9fafb' : '#0f1115', 'the black button stays dsh\'s');
      assert.match(got.newSession, /^(flex|flow)-start$/, 'left-aligned');
      assert.equal(got.linksRow, '5');
      assert.equal(got.linksPosition, 'sticky');
      assert.equal(got.glyph, '16px', 'every link has its icon at one size');
      assert.equal(got.rule, dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(31, 30, 29, 0.12)', 'a hairline parts sidebar and page');
      assert.match(got.title, /^ui-serif, "New York"/);
      assert.equal(got.titleWeight, '400');
      assert.match(got.refresh, /0px 0px 0px 1px inset$/, 'a hairline, not a grey fill');
      await page.close();
    }
  });
}

test('the collapsed rail keeps dsh\'s layout', async () => {
  const page = await open({ dshFirst: false });
  await page.evaluate(() => document.getElementById('sidebar').classList.add('hHd-Xa_collapsed'));
  const got = await read(page);
  assert.equal(got.newSession, 'center');
  assert.equal(got.linksRow, '2');
  assert.equal(got.linksPosition, 'static');
  await page.close();
});

test('Settings > Brand beats the look: accent, button color and the titles\' font', async () => {
  const brand = createBrand({ dir }).set({ colors: { accent: '#e5484d', primary: '#0b6e4f', primaryDark: '#7ee2b8' }, fonts: { text: 'Inter' } }).css;
  for (const dark of [false, true]) {
    const page = await open({ dshFirst: false, dark, brand });
    const got = await read(page);
    assert.equal(got.accent, '#e5484d');
    assert.equal(got.primary, dark ? '#7ee2b8' : '#0b6e4f');
    assert.match(got.title, /^Inter, -apple-system/);
    // What the brand does not set stays the look's.
    assert.equal(got.base, dark ? '#1f1f1e' : '#ffffff');
    await page.close();
  }
});

test('unloading the plugin takes the stylesheet away', async () => {
  const page = await open({ dshFirst: true });
  await page.evaluate(() => window.__stop());
  const got = await read(page);
  assert.equal(got.sidebar, '#f9fafb');
  assert.equal(got.newSession, 'center');
  await page.close();
});
