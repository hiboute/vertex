# Vertex for iPhone, iPad and Mac

A native SwiftUI client for the self-hosted DeepSeek Harness (`dsh web`,
`@deepseek-ai/dsh@0.2.1-rc.5`) at `vertex.example.com`, behind Cloudflare Access
and `gate.mjs`. No server change and no extra way in: the app goes through the
same Access and gate chain as the browser.

## Build

Requires Xcode 15.3 or later (iOS 17 SDK) and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```sh
brew install xcodegen
xcodegen generate
open Harness.xcodeproj
```

Pick your team under Signing & Capabilities, then run on a device or simulator.
Tests: `xcodebuild test -scheme Harness -destination 'platform=iOS Simulator,name=iPhone 16 Pro Max'`.

To point a debug build at a local dsh, set **Settings → Server** to
`http://127.0.0.1:3080` (the sign-in page then only needs the dsh cookie).

## Vertex for Mac

The same project builds a native macOS app (`VertexMac` scheme, macOS 14, AppKit,
not Catalyst). It shares `Harness/Core` and the screens in `Harness/UI` (the few
UIKit names they use get an AppKit meaning in `Harness/Platform/MacShims.swift`);
`Mac/` holds the window layout, the menus, Settings, the runner and the browser
panel. The app signs in to one Vertex server, like the iPhone app (Access, then GitHub).

The Mac follows [vertex-look](../vertex-look/client.js) for its light and dark
colors, sidebar, page titles and new-session layout. Server theme colors and
fonts take precedence. The message column tracks the width available between
the sidebar and any open panel. The sidebar starts at 278 points and stays
resizable. The session list scrolls independently. Links that no longer fit
move into More. Each native page uses the same width for its title, actions,
filters and content, following the corresponding web plugin's grid.

To inspect the native routes and Settings panes, run
`VertexMacTests/LookSnapshotTests/testMacPageGallery` in a test host with
`VERTEX_MAC_BUNDLE_ID=dev.vertex.mac.lookhost` and an absolute output folder in
`TEST_RUNNER_VERTEX_LOOK_DIR`. Use `TEST_RUNNER_VERTEX_LOOK_WIDTH` for the window
width in points (860, 1440 or 2556), `TEST_RUNNER_VERTEX_LOOK_LIGHT=1` for light
mode and `TEST_RUNNER_VERTEX_LOOK_THEME` for a local theme directory.
`TEST_RUNNER_VERTEX_LOOK_PAGES=plugins,projects,chat` limits a run to those views.
The gallery uses the demo account. Optional tabs in the app depend on the
connected profile.

Keyboard and reading in a Mac chat: the caret is in the composer when a chat
opens. Return sends, Shift-Return starts a new line, ⌘Return does the other busy
behavior. In the `@` and `/` lists, the arrows move, Return or Tab picks and Esc
closes. The conversation follows the newest message until you scroll up, and the
arrow button goes back to it (`TranscriptViewport`, `Mac/PersonScroll.swift`).
Return and Esc answer a permission request only once no key was pressed for a
second (`Mac/QuietKeyboard.swift`). ⌘+, ⌘- and ⌘0 change the text size, the same
setting as Settings > General > Font size. `TEST_RUNNER_VERTEX_KEYS=1` also runs
the test that types in a real window, which takes the keyboard for a few seconds.

The browser panel (the header's globe, ⌥⌘B) is the server's own Steel panel,
the web app's "Steel browser" tab (`Mac/SteelPanel.swift`, shared logic in
`Harness/Core/SteelWebPanel.swift`, as the iPad's `PadBrowserPanel`). It loads the
web app through the gate with the app's Vertex session, selects the chat on
screen (`dsh.sessions.current`) and opens that tab, so live video, Take control,
inbox and comments work with no second sign-in, and it follows the chat (a
subagent's parent). The globe shows for admins: `GET /api/steel-browser/state`
answers 403 for an account without a Steel identity, 503 when Steel is not set up
and 404 without the plugin, and the panel then says why, with Retry. A redirect to
a sign-in page in the panel says the Vertex sign-in expired. Reload reloads the
web app; the open button opens Vertex, or the Steel viewer a server announces
(`links.steelViewer`, steel.example.com behind an Access that only offers Google,
which refuses embedded web views), in your browser. In the demo
(`-HarnessDemo YES -mac.browserOpen YES`) the panel shows a placeholder.
The iPad shows the same panel beside the chat, and the iPhone full screen from
the chat header's globe (same rule for when it shows; `-HarnessDemoOpen browser`
opens it in the demo).

```sh
xcodegen generate
xcodebuild -scheme VertexMac -destination 'platform=macOS' build
xcodebuild test -scheme VertexMac -destination 'platform=macOS'
```

## CI and the Mac DMG

`.github/workflows/apps.yml` runs on every pull request and main push that
touches `ios/`, on GitHub's hosted `macos-latest` by default (the repository
variable `APPS_RUNNER` overrides it as JSON, e.g. `'["self-hosted","macOS"]'`,
except for pull requests from forks, which always use `macos-latest`):
VertexMac tests and a universal Release DMG, ad-hoc signed and kept 30 days as a
workflow artifact, plus the iOS simulator build and unit tests. It uses no
signing secrets.

A signed, notarized DMG is built locally with `ios/scripts/build-mac-dmg.sh`
(its header lists the options): set `MAC_SIGN_IDENTITY` to your Developer ID
Application identity and `APPLE_TEAM_ID` to your team. Bundle ids default to
the neutral `dev.vertex.*` prefix (`bundleIdPrefix` in `project.yml`); change
it to a prefix you own before signing. The Sparkle update feed is off until you
set `VERTEX_UPDATE_PUBLIC_KEY` in `project.yml` to your own EdDSA public key and
publish releases with `.sparkle.json` metadata (see `gate/app-updates.mjs`).

Crash and error reports go to Sentry only when the build sets
`VERTEX_SENTRY_DSN` (a build setting, empty in `project.yml`, passed to
`build-mac-dmg.sh` or `xcodebuild`); a build without it sends nothing
(`Harness/Core/CrashReporting.swift`). Reports carry no IP address, user name,
screenshot or view hierarchy. Launch with `VERTEX_SENTRY_TEST=1` in the
environment to send one test event.

## How it talks to the server

The full protocol notes live in `docs/dsh-api-map.md`. In short:

| Concern | How |
|---|---|
| Sign-in | System sheet on the gate's `/__app/auth`: Cloudflare Access, then the server's own GitHub sign-in (`/__harness/login`) when the sheet has no session. The gate seals `{v: 2, cf, dsh, hs, email, login}` to the app's key (`AppHandoff`). The app keeps `CF_Authorization`, `harness_session` (`hs`) and the `dsh-auth-*` cookie traded for `dsh` in the Keychain, and sends all three on every request and WebSocket upgrade. Local `dsh web` (plain http) still signs in with its `/?token=` link in a web view. |
| Re-auth | Gate 403, a redirect or an HTML answer means Access expired. A 401 with `{"error":"Sign in at /__harness/login"}`, or a 401 on the WebSocket upgrade, means the Vertex session ended: the stored session is dropped and the sign-in screen comes back. Cookies stored before the Vertex sign-in (no `harness_session`) also mean signing in again. |
| Cold start | Each person has their own dsh. While it starts, the gate answers 503 with `retry-after`; the app retries for up to a minute and shows "Starting your server". |
| Account | `GET /__harness/api/me` gives `{login, name, avatar, role}` for the drawer's account button and Settings. Admins get User access (the web app's Settings > User access, `/?settings=harness-users`, in a web view with the session cookies; the gate redirects `/__harness/admin` there too). Sign out posts `/__harness/logout` with the gate's `Origin`, then clears the Keychain. |
| Calls | `POST /api/<method>` with `{type:"client-request", rpcId, method, payload:{args}}`. Cookie header set by hand, no `Origin` header. |
| Streams | One WebSocket `/api/remote.mux`: `open`/`cancel` from the client, `item`/`end`/`error` from the server. Reopened with 0.5 to 10 s backoff. |
| Live state | `$events` (running status, approvals and questions), `workspace/follow`, `session/control` (titles, model, permissions), `session/follow` per open chat. |
| Approvals | `$events` waterfall items, answered with `$events/result` (`allowed-once` or `rejected`). Pending ones wait for any client, so opening the app shows what is blocked. |
| Optional plugins | Projects, Artifacts, Automations, Workbench (Today), Chat mode, Git PR status, Runners & environments and MCP connectors are plugins each person installs or not (hiboute/vertex-plugins). `FeatureAvailability` asks one route of each (`ServerFeature.probePath`) per server and account, again on a refresh at most once a minute, and keeps the answers for the next launch. A plain 404 or an admin's `switchedOff` hides the feature's tabs, drawer and sidebar entries, pages, menu items and background calls; anything unclear keeps them. A feature call that later finds its route gone hides it too, and it comes back once a check finds the plugin. Without Chat mode the iPhone has no Chat tab (Code starts plain sessions, in the server's home folder when there is no workspace yet); without Runners & environments a new session has no place, repository or sandbox picker and starts plain, Move session, the setup card, the Runners page and Settings > Runner go, and the Mac's runner stops polling until a check finds the plugin. |

## What it does

- **Sessions**: a drawer with pinned sessions, workspaces, needs-you rows and server search with snippets. Swipe right to pin, left to archive; fork, unarchive and rename from the menus.
- **Workspaces**: add a host folder, rename, remove (the folder is only unregistered) and reorder.
- **Chat**: streaming replies, tool activity, approvals and questions, a status panel (goal, plan mode, todos), a context and token indicator, and queued prompts you can edit, remove or send now.
- **Files**: browse the workspace, read text with line numbers, zoom images, and review this session's edits as unified diffs. File paths in tool rows open the file.
- **Jobs**: live output of background jobs (`job/follow`) with Stop; bash rows link to their job.
- **Plugins and skills** support toggles on managed profiles. Discover searches configured markets and can show additional pages of results.
- **Plugins on Mac** shows Discover and Updates when Custom plugin indexes is enabled. Active Vertex Skills and MCP Connectors plugins add their own tabs. Use Add plugin for a package or its menu for guided setup. Open an installed plugin to see its details and any settings its active entries serve. Review versions and sources, then update one plugin or all of them. Dependencies go first. Settings → Plugins setup opens the server's guided installer. Admins can open User access, Brand and Plugins for everyone here, including automatic plugin updates. Settings → Updates still controls updates to Vertex for Mac itself.
- **Settings**: the server configuration as a native form generated from its schema, plus the app's own settings.
- **Media and export**: full-screen images, camera capture, and session export (the host's ZIP archive or a Markdown transcript).
- **Notifications**: approvals, questions and finished turns while the app is in the background, an app badge for what waits, and background refresh.

## Server themes

A plugin can restyle the apps for the people who install it, such as the
L'Oréal theme in hiboute/vertex-plugins. After sign-in the apps ask
`GET /vertex-theme.json` (`Harness/Core/ServerTheme.swift`). Format 1 names
light and dark colors for the `Theme` tokens (`bg`, `ink`, `accent`...), a font
(TTF files, used for every non-code text), a logo with an optional tag (shown in
place of the Vertex mark and wordmark, with the new-session headline hidden) and
soft color glows over the window. The files are kept for the next launch and
dropped on sign-out or when the route answers 404. The home-screen icon and the
screens before sign-in are never themed: they are drawn before the server is known.

## Screenshots

The screenshot tour (`docs/e2e.md`) attaches every screen, in light and dark,
to the test result bundle. Screenshots are not kept in this repository.

## End-to-end tests

`e2e/run.sh` runs the unit tests, the UI tests and the screenshot tour against
a real `dsh web` with a mock model. Details in `docs/e2e.md`.

## Checking layouts without a server

Debug builds have an offline demo fed by the captured fixtures in `HarnessTests/Fixtures`
(read from the repository, so it only works in a simulator on the Mac that built it):

```sh
xcrun simctl launch booted dev.vertex.harness -HarnessDemo YES -HarnessDemoScreen chat
```

Screens: `chat`, `status`, `approval`, `drawer`, `files`, `changes`, `jobs`, `job`, `plugins`,
`settings`, `workspaces`, `archived`, `export`, `model`. Calls that need the host fail and show
their error state. Release builds compile the demo out.

## Layout

```
Harness/
  HarnessApp.swift        app entry, auth gate, foreground reconnect
  Core/                   no SwiftUI: protocol, state, event folding
    JSON.swift            JSONValue
    RPCClient.swift       unary calls and error mapping
    MuxSocket.swift       the multiplexed WebSocket
    AuthStore.swift       cookies from the WebKit store
    Models.swift          workspaces, sessions, pending requests, catalogs
    Transcript.swift      event log to transcript items, live token stream
    HarnessStore.swift    app-wide state and the always-on streams
    SessionController.swift  one open chat
  UI/                     "Graphite and Spark" theme, screens and cards
HarnessTests/             reducer, markdown and protocol tests on captured frames
```

## Known gaps

- Verified against a local dsh 0.2.1-rc.5 (UI tests on an iPhone 16 Pro Max simulator):
  sign-in through the dsh link, streaming Markdown, approve and reject, questions, the
  model and permission sheet, slash commands, stop, files, changes, pins, workspaces,
  settings, plugins, and reconnecting after dsh restarts.
- Not verified against a production server behind Cloudflare Access (#12): Cloudflare Access sign-in needs
  an account of that deployment. The Access login page does load in the app's web view.
- Session search is disabled in the default `dsh web` profile (`session-query` opens
  "never"), so it is unverified live; the app shows title matches only in that case.
- Notifications, background refresh, the camera and file uploads were not exercised by the
  UI tests.
- Notifications are local. dsh has no APNs hook, so when iOS has suspended the app for a long
  time, alerts wait for the next background refresh.
- Settings fields that are lists, dictionaries or mixed unions are read-only in the app.
