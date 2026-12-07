# Vertex Harness brand

The harness at vertex.example.com is DeepSeek Harness (`dsh web`) shown as
**Vertex Harness**. This folder holds the brand files; the
[`vertex-brand`](../README.md) bundle, whose folder this is, shows them in dsh through
its plugin seams (no edit to the installed dsh), and the gate uses them for
its own pages and the installed app:

| File | Used by |
| --- | --- |
| `favicon.svg`, `favicon-dark.svg`, `favicon.ico`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | dsh's page (`vertex-brand`, at `/favicon.svg` ...), the gate's pages and manifest icons (`/__harness/...`) |
| `manifest.webmanifest` | the gate (`/__harness/manifest.webmanifest`, `gate/pwa.mjs`); `vertex-brand` also serves it at `/manifest.webmanifest` |
| `logo.svg` | gate pages (sign-in, setup, People: `gate/pages.mjs`) |
| `mark.svg`, `wordmark.svg` | sources of the sidebar mark and name drawn by `../client.js` |

The SVGs are traced from `vertex-harness-transparent.png` (the Vertex
asset pack, Nov 2026) and fill with the theme colour, so the sidebar logo
follows light and dark mode. The badge letters are holes, so the background
shows through.
