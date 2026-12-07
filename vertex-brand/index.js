/**
 * vertex-brand, Host half: the Vertex Harness name, icons and agent identity
 * in place of DeepSeek's, through dsh's own seams (no installed file is
 * written).
 *
 * - The served page (`index.html`, rendered by frontend-static through the
 *   webserver's index render): a `tapIndex` transform sets the title to
 *   "Vertex Harness", adds the Apple touch icon, the `favicon.ico` link and
 *   the `apple-mobile-web-app-title` / `application-name` meta tags, and
 *   points the manifest link at the gate's `/__harness/manifest.webmanifest`
 *   (a browser reads the manifest without the sign-in cookie, so the gate
 *   serves it: gate/pwa.mjs).
 * - The icon files the page names (`/favicon.svg`, `/favicon-dark.svg`,
 *   `/favicon.ico`, `/apple-touch-icon.png`, the PWA icons and
 *   `/manifest.webmanifest`): exact webserver routes, which match before the
 *   dist fallback, answered from the brand folder.
 * - The agent's one-line identity: the bundle's patch turns dsh's own line off
 *   (`includeHarnessIdentity: false` on the `system-prompt` row) and this
 *   plugin registers the same section, `harness:identity` at dsh's identity
 *   order, saying "powered by Vertex Harness". A preset's persona replaces
 *   only the persona prefix, so every agent keeps this line, as before.
 *
 * Config (all optional): `assetsDir`, the folder holding the icon files
 * (default: this bundle's own `brand/` folder, which the gate's pages read
 * too); `manifestHref`, where the page's manifest link points (default
 * `/__harness/manifest.webmanifest`).
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'vertex-brand';
export const inject = ['webServer', 'systemPrompt'];

/** The product name the page and the agent use. */
export const TITLE = 'Vertex Harness';
/** The agent's identity line (dsh's own says "powered by DeepSeek Harness"). */
export const IDENTITY = 'You are an AI agent powered by Vertex Harness.';
/** dsh's name for the identity section and its order key (dsh-system-prompt). */
export const IDENTITY_SECTION = 'harness:identity';
export const IDENTITY_ORDER = 'HARNESS_IDENTITY';
export const DEFAULT_MANIFEST_HREF = '/__harness/manifest.webmanifest';
export const DEFAULT_ASSETS_DIR = fileURLToPath(new URL('./brand/', import.meta.url));

/** Served path: [file in the assets folder, content type]. */
export const ASSETS = {
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/favicon-dark.svg': ['favicon-dark.svg', 'image/svg+xml'],
  '/favicon.ico': ['favicon.ico', 'image/x-icon'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/icon-maskable-512.png': ['icon-maskable-512.png', 'image/png'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};

const TITLE_TAG = /<title>[^<]*<\/title>/i;
const MANIFEST_LINK = /<link rel="manifest" href="[^"]*"\s*\/?>/i;
const escapeAttribute = (value) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * Check and complete the row's config.
 * @param {unknown} config - the `vertex-brand` row's config, if any.
 * @returns {{assetsDir: string, manifestHref: string}}
 * @throws when a field is set to something other than a non-empty string.
 */
export function resolveConfig(config = {}) {
  const value = config ?? {};
  for (const key of ['assetsDir', 'manifestHref']) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || value[key] === '')) {
      throw new TypeError(`vertex-brand: config.${key} must be a non-empty string`);
    }
  }
  return { assetsDir: value.assetsDir ?? DEFAULT_ASSETS_DIR, manifestHref: value.manifestHref ?? DEFAULT_MANIFEST_HREF };
}

/**
 * The Vertex head of dsh's page: the title (with the extra icon and name tags
 * right after it) and the manifest link. Markup it does not find is left as
 * it is, so a changed page still loads.
 * @param {string} html - the page as dsh renders it.
 * @param {{manifestHref?: string}} [options]
 * @returns {{html: string, missing: string[]}} the page, and which of `title`
 * and `manifest` were not found.
 */
export function brandIndex(html, { manifestHref = DEFAULT_MANIFEST_HREF } = {}) {
  const missing = [];
  let out = html;
  if (TITLE_TAG.test(out)) {
    out = out.replace(TITLE_TAG, () => `<title>${TITLE}</title>`
      + '<link rel="apple-touch-icon" href="./apple-touch-icon.png" />'
      + '<link rel="icon" type="image/x-icon" href="./favicon.ico" sizes="any" />'
      + '<meta name="apple-mobile-web-app-title" content="Vertex" />'
      + `<meta name="application-name" content="${TITLE}" />`);
  } else missing.push('title');
  if (MANIFEST_LINK.test(out)) out = out.replace(MANIFEST_LINK, () => `<link rel="manifest" href="${escapeAttribute(manifestHref)}" />`);
  else missing.push('manifest');
  return { html: out, missing };
}

/**
 * Read every icon file once, so a missing one fails the load.
 * @param {string} dir - the assets folder.
 * @returns {Map<string, {body: Buffer, type: string, etag: string}>} by served path.
 */
export function loadAssets(dir) {
  const files = new Map();
  for (const [path, [file, type]] of Object.entries(ASSETS)) {
    const body = readFileSync(join(dir, file));
    files.set(path, { body, type, etag: `W/"${createHash('sha1').update(body).digest('base64url')}"` });
  }
  return files;
}

/**
 * Answer one icon request the way dsh's dist server answers its own files:
 * `cache-control: no-cache`, a weak ETag, 304 on a matching `If-None-Match`.
 * @param {Request} request
 * @param {{body: Buffer, type: string, etag: string}} asset
 * @returns {Response}
 */
export function serveAsset(request, asset) {
  const headers = { 'cache-control': 'no-cache', etag: asset.etag };
  if (request.headers.get('if-none-match') === asset.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : asset.body, { status: 200, headers: { 'content-type': asset.type, ...headers } });
}

export function apply(ctx, config) {
  const { assetsDir, manifestHref } = resolveConfig(config);
  const assets = loadAssets(assetsDir);
  // Icons and the manifest are fetched without the sign-in cookie (manifest requests omit
  // credentials, iOS fetches the touch icon on its own), like dsh's own dist files: anonymous.
  // dsh before 0.2.2-rc.2 ignores `auth`.
  for (const [path, asset] of assets) {
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path, auth: 'anonymous', resource: async (request) => serveAsset(request, asset) }), `vertex-brand: ${path}`);
  }
  let warned = false;
  ctx.effect(() => ctx.webServer.tapIndex((html) => {
    const branded = brandIndex(html, { manifestHref });
    if (branded.missing.length && !warned) {
      warned = true;
      ctx.logger?.('vertex-brand').warn?.(`dsh's page has no ${branded.missing.join(' or ')} tag to rebrand`);
    }
    return branded.html;
  }), 'vertex-brand: page head');
  ctx.effect(() => ctx.systemPrompt.section({
    name: IDENTITY_SECTION,
    order: ctx.systemPrompt.getSectionOrder(IDENTITY_ORDER),
    text: IDENTITY,
  }), 'vertex-brand: agent identity');
}
