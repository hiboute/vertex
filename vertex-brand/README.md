# vertex-brand: dsh shown as Vertex

The `@local/vertex-brand` bundle shows DeepSeek Harness (`dsh web`) as
**Vertex** through dsh's own plugin seams. No file of the installed
`@deepseek-ai/*` packages is written; the image runs the published dsh as it
is.

| Where | How | Seam |
| --- | --- | --- |
| Left sidebar mark and "vertex" wordmark, mark above the new-session headline | client half (`client.js`) fills `sidebar.brand.mark`, `sidebar.brand.name`, `conversation.hero.brand.mark` | `cordis.patch.yml` disables dsh's `ui-brand-official` row, which held those slots (and drew the home whale) |
| Page title, Apple touch icon, `favicon.ico` link, `apple-mobile-web-app-title` and `application-name` meta tags, manifest link to `/__harness/manifest.webmanifest` | host half (`index.js`) rewrites the served page | `webServer.tapIndex` |
| `/favicon.svg`, `/favicon-dark.svg`, `/favicon.ico`, `/apple-touch-icon.png`, `/icon-192.png`, `/icon-512.png`, `/icon-maskable-512.png`, `/manifest.webmanifest` | host half serves the files of `brand/` | exact `webServer.register` routes, which match before dsh's dist fallback |
| Agent identity: "You are an AI agent powered by Vertex." | `includeHarnessIdentity: false` on the `system-prompt` row, and the host half registers the same section (`harness:identity`, dsh's identity order) with the Vertex line | `systemPrompt.section` |
| Boot page name (the screen with "Loading plugins…" before any client plugin runs; dsh writes HARNESS there) | host half adds a style to the served page that hides dsh's word and shows the product name in capitals in its place | `webServer.tapIndex` (the boot page is not a slot) |
| Window title ("Vertex", or the session title then "Vertex") | client half: a `document.title` setter swaps dsh's built-in product name | none in dsh (the title is a build constant of ui-layout) |
| "DeepSeek Harness", and the short "Harness" alone, in dsh's translated strings and in plugin titles and descriptions (`locale.resolveText`: Plugins page, Discover, pickers; "Harness adapter" kept) (Settings preview notice, plugin install warning, onboarding, Office preview, computer use), every language | client half wraps the locale registry's dictionary lookup and renames the product in dictionary text (not in what fills its parameters) | none in dsh (a namespace's dictionary has one owner); the lookup is a private method, and the plugin warns in the console and leaves the strings if it is gone |

The identity line is a section of its own rather than part of `personaPrefix`:
every agent preset (Standard, Lean, ...) sets its own persona prefix, which
replaces the row's, while the identity section stays, as dsh's own does. The
`system-prompt` row patch replaces the whole config, so it repeats
dsh-web-app's `personaPrefix`.

On Vertex Server, an admin replaces the pictures and the name in Settings >
Brand ([docs/server/brand.md](../docs/server/brand.md)); the gate keeps them
in `VERTEX_BRAND_DIR` (`gate/brand.mjs`). This bundle then:

- client half: reads `GET /__harness/api/brand` once, and again on the
  `vertex-brand:changed` event Settings > Brand sends; the sidebar mark, the
  sidebar name and the new-session mark show the admin's picture (its dark
  version while dsh's theme is dark) as an `<img>`, else Vertex's own drawing;
  the window title and dsh's strings say the admin's product name. On a plain
  `dsh web` that address does not answer and Vertex's own stay.
- host half: the page title, `application-name` and the agent's identity line
  read the name from `brand.json` in `brandDir` (default `VERTEX_BRAND_DIR`,
  else `/data/brand`) at each page and each prompt assembly.
- The icon addresses the page names (`/favicon.svg` ...) are answered by the
  gate itself, before any sign-in, when an admin replaced the picture behind
  them; otherwise by this bundle as above.

Config of the `vertex-brand` row (optional): `brandDir`, where the name an
admin set is read (above); `assetsDir`, the folder of the
icon files (default the bundle's own `brand/`); `manifestHref`, where the
manifest link points (default `/__harness/manifest.webmanifest`, which the
gate serves without the sign-in cookie: `gate/pwa.mjs`).

`engines.dsh` is `>=0.2.2-rc.5 <0.3.0-0`. After a dsh bump, `index.test.mjs`
holds the rc.5 page head the rewrite expects; the host half logs a warning
when the served page has no `<title>` or manifest link to rewrite, and leaves
the page as it is.

Wiring: the `Dockerfile` copies this folder to `/opt/harness/vertex-brand`
(its `brand/` folder holds the icon files, which the gate's pages read too), `profile-setup.sh` links it into the web profile
and lists it in `dsh.profile.bundles`.
