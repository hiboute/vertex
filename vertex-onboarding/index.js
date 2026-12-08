/**
 * @local/vertex-onboarding, Host half.
 *
 * - `Config.done`: whether the person finished or skipped the first-run window. A volatile field,
 *   so the client writes it through dsh's Settings (configForms) without restarting anything, into
 *   the person's profile patch: it follows them across browsers. No generated Settings form.
 * - GET  /api/vertex-onboarding/state: the indexes the window lists (VERTEX_PLUGIN_INDEXES, the
 *   same list install-roadmap.mjs seeds into Discover), and the Coder step's facts: the
 *   deployment's CODER_URL when this dsh gets one, and whether coder-devbox runs here and already
 *   has an address and a token.
 * - POST /api/vertex-onboarding/coder {url, token}: saves the Coder address and the person's token
 *   into the coder-devbox row, as its plugin page would: dsh's config editor writes the row of the
 *   profile patch and restarts the plugin with it. coder-devbox's `url` and `token` are not
 *   volatile fields, so Settings (configForms) refuses them.
 */
import Schema from '@deepseek-ai/schemastery';

export const name = 'vertex-onboarding';
export const inject = ['connection'];

export const Config = Schema.object({
  done: Schema.boolean().default(false).volatile().description('The person finished or skipped the "Choose your plugins" window.'),
});

/** The public Vertex plugins, in the canonical form dsh accepts. */
export const DEFAULT_INDEXES = Object.freeze(['git+https://github.com/hiboute/vertex-plugins-public.git?ref=market']);
/** The row id of the Coder dev box plugin (hiboute/vertex-plugins-public, plugins/coder/coder-devbox). */
export const CODER_ENTRY = 'coder-devbox';
const ROUTE = '/api/vertex-onboarding';

/** VERTEX_PLUGIN_INDEXES, comma or newline separated: unset, the public index; empty, none. */
export function indexesFrom(env = process.env) {
  const value = env.VERTEX_PLUGIN_INDEXES;
  if (value === undefined) return [...DEFAULT_INDEXES];
  return [...new Set(String(value).split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
}

/** An http(s) Coder address without a trailing slash, or null. */
export function coderAddress(text) {
  const value = String(text ?? '').trim().replace(/\/+$/, '');
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return value;
}

/** A literal string field of a raw row config (a `!!js` expression is not one). */
const literal = (config, field) => (typeof config?.[field] === 'string' ? config[field] : undefined);

/** The Coder step's facts, from the coder-devbox entry of this dsh (undefined when it is not here). */
export function coderFacts(entry, env = process.env) {
  const config = entry?.options?.config ?? {};
  const url = literal(config, 'url');
  const token = literal(config, 'token');
  const running = entry?.fiber?.config ?? entry?.fiber?.effectiveConfig;
  return {
    available: entry !== undefined,
    suggestedUrl: coderAddress(env.CODER_URL) ?? '',
    url: url ?? (typeof running?.url === 'string' ? running.url : ''),
    tokenSet: Boolean(token || (typeof running?.token === 'string' && running.token)),
  };
}

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export function apply(ctx) {
  // The done flag is not a setting a person edits on a page: no generated form.
  ctx.inject(['settings'], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber), 'vertex-onboarding: no settings form');
  });
  const editor = () => ctx.get('configEditor');
  const coderEntry = () => editor()?.entries().find((entry) => entry.options.id === CODER_ENTRY);
  ctx.effect(() => ctx.connection.fetch.register({
    path: `${ROUTE}/state`, methods: ['GET'], requestBody: 'buffered',
    fetch: async () => json({ indexes: indexesFrom(), coder: coderFacts(coderEntry()) }),
  }), 'vertex-onboarding: state');
  ctx.effect(() => ctx.connection.fetch.register({
    path: `${ROUTE}/coder`, methods: ['POST'], requestBody: 'buffered',
    fetch: async (request) => {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'The request is not JSON.' }, 400); }
      const url = coderAddress(body?.url);
      const token = typeof body?.token === 'string' ? body.token.trim() : '';
      if (!url) return json({ error: 'Enter the Coder address, starting with https://.' }, 400);
      if (!token) return json({ error: 'Enter your Coder token.' }, 400);
      const configEditor = editor();
      const entry = coderEntry();
      if (!configEditor || !entry) return json({ error: 'The Coder dev box plugin is not running in your Vertex yet. Reload the page, then try again.' }, 409);
      try {
        await configEditor.editRow(entry, (current) => ({ ...current, url, token }));
      } catch (error) {
        return json({ error: `The Coder settings were not saved: ${error?.message ?? error}` }, 500);
      }
      return json({ ok: true, coder: coderFacts(coderEntry()) });
    },
  }), 'vertex-onboarding: coder settings');
}
