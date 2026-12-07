# vertex-brand: dsh shown as Vertex Harness

The `@local/vertex-brand` bundle shows DeepSeek Harness (`dsh web`) as
**Vertex Harness** through dsh's own plugin seams. No file of the installed
`@deepseek-ai/*` packages is written; the image runs the published dsh as it
is.

| Where | How | Seam |
| --- | --- | --- |
| Left sidebar mark and "vertex HARNESS" name, mark above the new-session headline | client half (`client.js`) fills `sidebar.brand.mark`, `sidebar.brand.name`, `conversation.hero.brand.mark` | `cordis.patch.yml` disables dsh's `ui-brand-official` row, which held those slots (and drew the home whale) |
| Page title, Apple touch icon, `favicon.ico` link, `apple-mobile-web-app-title` and `application-name` meta tags, manifest link to `/__harness/manifest.webmanifest` | host half (`index.js`) rewrites the served page | `webServer.tapIndex` |
| `/favicon.svg`, `/favicon-dark.svg`, `/favicon.ico`, `/apple-touch-icon.png`, `/icon-192.png`, `/icon-512.png`, `/icon-maskable-512.png`, `/manifest.webmanifest` | host half serves the files of `brand/` | exact `webServer.register` routes, which match before dsh's dist fallback |
| Agent identity: "You are an AI agent powered by Vertex Harness." | `includeHarnessIdentity: false` on the `system-prompt` row, and the host half registers the same section (`harness:identity`, dsh's identity order) with the Vertex line | `systemPrompt.section` |
| Window title ("Vertex Harness", or the session title then "Vertex Harness") | client half: a `document.title` setter swaps dsh's built-in product name | none in dsh (the title is a build constant of ui-layout) |
| "DeepSeek Harness" in dsh's translated strings (Settings preview notice, plugin install warning, onboarding, Office preview, computer use), every language | client half wraps the locale registry's dictionary lookup and renames the product in dictionary text (not in what fills its parameters) | none in dsh (a namespace's dictionary has one owner); the lookup is a private method, and the plugin warns in the console and leaves the strings if it is gone |

The identity line is a section of its own rather than part of `personaPrefix`:
every agent preset (Standard, Lean, ...) sets its own persona prefix, which
replaces the row's, while the identity section stays, as dsh's own does. The
`system-prompt` row patch replaces the whole config, so it repeats
dsh-web-app's `personaPrefix`.

Config of the `vertex-brand` row (optional): `assetsDir`, the folder of the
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
