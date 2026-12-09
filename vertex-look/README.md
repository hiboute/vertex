# vertex-look: the Vertex look of dsh's Web UI

The `@local/vertex-look` bundle gives DeepSeek Harness (`dsh web`) the Vertex look, after the desktop look of today's chat apps, in light and dark. No file of the installed `@deepseek-ai/*` packages is written: the look is one stylesheet that the client half adds to the page.

| Where | What changes |
| --- | --- |
| Left sidebar | A warm-grey fill that meets the page without a rule. "New session" is a plain row with its icon. The links (Plugins, Automation tasks, More) sit at the foot of the sidebar, under the sessions, and stay in view while the list scrolls. A selected session or link is one quiet grey. |
| Pages (Plugins, Automation tasks, other global pages) | Serif page titles. The main action stays a black button with 8 px corners; the other buttons are grey without an outline. Search fields are a grey well. Filters (Enabled, Paused...) are pills in a grey bar, the chosen one white. Recommendation cards and plugin icons sit on soft grey without an outline. |
| New session | The headline is in the serif of the page titles. |
| Session | The user's message is on a soft sage grey; the chosen tab (Chat, Trajectory) is underlined in ink. |
| Dark | A warm near-black: page `#1f1f1e`, sidebar `#181817`, cards and fields a step lighter. |

## How

The stylesheet has two layers:

1. **Tokens.** dsh's own `--dsw-*` palette tokens (page, sidebar, hover, cards, fields, user message), set on `body` with `html body:not([data-ds-dark-theme])` and `html body[data-ds-dark-theme]`. Those selectors outrank dsh's own (`body`, `body[data-ds-dark-theme]`) whatever order the stylesheets load in, so every component that reads the tokens follows.
2. **Layout.** A few rules on dsh's CSS-module classes, matched by their local name (`_newSession`, `_panelList`, `_filterTab`...) and never by the build hash in front of it (`hHd-Xa_`), so a dsh rebuild keeps them. A rule whose class no longer exists does nothing, and dsh shows its own layout there. The collapsed sidebar rail keeps dsh's layout.

## Settings > Brand still wins

On Vertex Server, what an admin sets in Settings > Brand ([docs/server/brand.md](../docs/server/brand.md)) is a stylesheet of the same strength (`html body...`) that vertex-brand adds after this one, so its accent, button color and fonts replace the look's. The brand's text font also sets `--vertex-look-heading-font`, so the page titles use it instead of the serif.

## Turn it off

The bundle has a row, `vertex-look`. `disabled: true` on that row in a profile patch brings back dsh's own look for that person.

## Wiring

The `Dockerfile` copies this folder to `/opt/harness/vertex-look`; `install-roadmap.mjs` links it into every profile (it is listed in `roadmap-bundles.json`). On a plain `dsh web`, it installs like any mod (`dsh plugin --profile web add "git+https://github.com/hiboute/vertex.git#<commit>&path:/vertex-look"`).

`engines.dsh` is `>=0.2.2-rc.5 <0.2.3-beta`. `test.mjs` checks that every class the layout rules name is still in the installed dsh's client styles, so a class renamed by a dsh bump fails there (in the app it would only show dsh's own look in that place). `look.browser.test.mjs` checks in Chromium that the look beats dsh's rules in either load order and that a brand stylesheet beats the look.
