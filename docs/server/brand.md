# Brand

An admin can give the server its own name, pictures, colors and fonts: the logo in the sidebar, the sign-in page, the browser tab icon, the icon of the installed web app, the accent and button colors and the text and code fonts. Nothing is rebuilt and nobody restarts: each person sees the change on their next page load.

## In Settings

Settings > **Brand** is in the Settings menu of every admin. It has:

- **Product name**: shown in window titles, as the name of the installed web app, and in the agent's identity line ("You are an AI agent powered by ..."). Empty means Vertex. 40 characters at most.
- One row per picture, with a preview, **Upload** (or **Replace**) and **Use Vertex's**. A slot you leave empty shows Vertex's own picture.

| Slot | Where it shows | Takes |
| --- | --- | --- |
| `mark` | Top of the sidebar (also on the collapsed rail) and above "New session" | SVG, PNG or WebP, 1 MB |
| `mark-dark` | The same, in dark mode (empty: `mark`) | SVG, PNG or WebP, 1 MB |
| `wordmark` | The name next to the mark in the sidebar, about 5 times as wide as high | SVG, PNG or WebP, 1 MB |
| `wordmark-dark` | The same, in dark mode (empty: `wordmark`) | SVG, PNG or WebP, 1 MB |
| `logo` | Above "Sign in" on the sign-in page, and on the server's other pages (not allowed, setup, Status...) | SVG, PNG or WebP, 1 MB |
| `logo-dark` | The same, in dark mode (empty: `logo`) | SVG, PNG or WebP, 1 MB |
| `background` | Behind the card of the sign-in page (none by default) | JPEG, PNG or WebP, 5 MB |
| `favicon` | The browser tab icon | SVG, PNG or ICO, 512 KB |
| `favicon-dark` | The browser tab icon in dark mode (empty: `favicon`) | SVG, PNG or ICO, 512 KB |
| `icon` | Home screen icon and installed web app icon | square PNG, 512 x 512 or larger, 2 MB |

## Colors and fonts

| Setting | What it changes |
| --- | --- |
| Accent | Links, focus rings, info buttons, highlights (dsh's `--dsw-alias-state-business-primary` and friends), and the links of the server's own pages |
| Accent, dark mode | The same in dark mode (empty: the accent) |
| Primary | Main buttons and the brand text (`--dsw-alias-brand-primary`), and the sign-in button. Text on it turns black or white by itself |
| Primary, dark mode | The same in dark mode (empty: Vertex's near white) |
| Text font | Interface and chat text, and the page titles (which are otherwise in serif): font names, comma-separated, before the usual fonts |
| Code font | Code blocks and the terminal |
| Font file, Font file bold (`font`, `font-bold` slots) | A font of your own (WOFF2, WOFF, TTF or OTF, 2 MB each), used first as the text font. One file of a variable font is enough |

Colors are written `#rrggbb`. A font a person chose for themselves in Settings > General still comes first for them: the brand replaces only the default list. The brand goes over Vertex's own look ([`vertex-look`](../../vertex-look/README.md): grey sidebar, serif titles, grey cards), which keeps what the brand does not set.

The server checks what a file really is from its content, not its name. An SVG with a script, event handlers, embedded HTML or a link to another site is refused, and every picture is served sandboxed. Each change is written to the audit trail.

Vertex's own mark and name follow the light and dark theme by themselves (they are drawn in the text colour). An uploaded picture keeps its own colours, so upload a dark-mode version when the light one does not read on a dark background.

## Theme for everyone

A theme plugin (a plugin whose `package.json` keywords hold `theme`, such as a company theme kept in a private plugin repository) normally shows only to the people who installed it. An admin can apply one to everyone instead, at the top of **Settings > Brand**, under **Theme for everyone**:

1. Install the theme yourself, from **Plugins > Discover**.
2. In Settings > Brand, pick it and press **Apply to everyone**.

Every person on the server then gets it, on the web and in the iPhone, iPad and Mac apps (they read the theme's `/vertex-theme.json` after sign-in), including people who never installed it, people who cannot reach the repository it comes from, and people who join later. Running agents take it without a restart; a page already open shows it after a reload, the apps at their next refresh. **Stop applying** takes it off everyone the same way, and each person is back to the look they had. Only admins see the control, and the server refuses the change from anyone else. Each change is written to the audit trail.

How: the server copies the theme's own files out of the admin's profile into `<VERTEX_BRAND_DIR>/theme/` (root-owned, readable by everyone), and links that copy into each person's profile as one of their bundles, at once for every existing profile and at every start. A new version of the theme reaches everyone when an admin who updated it presses **Update everyone to** the new version. A person who installed the same theme themselves keeps their own copy. A theme that depends on other packages cannot be applied this way (only its own files are copied).

What the theme cannot change: the sign-in page and the screens before the apps connect (set the sign-in logo and background under Pictures), and the apps' icon. People cannot opt out while a theme applies to everyone.

## As files

The brand lives in one folder, `VERTEX_BRAND_DIR` (default `/data/brand`, inside the data volume, so it is kept by backups and across updates). Uploads write there; you can also put files there yourself, for example from a provisioning script:

```
/data/brand/
  brand.json        {"name": "Acme Code", "colors": {"accent": "#ff6600"}, "fonts": {"text": "Inter"}}
  mark.svg
  wordmark-dark.png
  icon.png
```

A file is named after its slot, with the extension of its type: `svg`, `png`, `jpg`, `webp`, `ico`, or for the font slots `woff2`, `woff`, `ttf`, `otf`. In `brand.json`, `colors` takes `accent`, `accentDark`, `primary`, `primaryDark` and `fonts` takes `text`, `code`; a value that does not pass the same checks as Settings is left out. The server reads the folder again when it changes; a file it refuses (wrong type for its slot, unsafe SVG) is left out and named in the log. Keep the folder readable by everyone (0755, files 0644): each person's agent reads the name from `brand.json`.

## What it does not change

- The iPhone, iPad and Mac apps keep their own icon and the screens before they connect to a server: those are built into the apps.
- The GitHub App's name and picture, set on GitHub ([GitHub sign-in](github-sign-in.md)).
- `VERTEX_NAME`, the name the apps show for this server before sign-in ([Configuration](configuration.md#server-and-sign-in)).
- On a plain `dsh web` without the server, the `vertex-brand` plugin shows Vertex's own pictures.
