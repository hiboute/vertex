# Web parity reference (dsh 0.2.1-rc.5)

Source: `node_modules/@deepseek-ai/` of a local dsh install (paths below are relative to it). All quoted strings are the English locale.

Rule of thumb: slots (`sidebar.panellist`, `plugins.item`, `plugins.tab`, `commandUi` contributions) are a browser-only registry. No RPC or HTTP route exposes them. A native client gets data from RPC and must hardcode the layout and copy the web hardcodes.

---

## (a) Composer "+" menu

### Data source

- The "+" button (`dsh-client-ui-conversation/lib/client.js` ~19243, aria-label / tooltip `input.commands` = "Add files or run commands", icon `IconPlusOutlineMedium`) calls the input-trigger launcher (`InputTriggerController.toggleSource`, `dsh-client-ui-input-trigger/lib/client.js` ~1090). It opens the same `/` source menu as typing `/` at the start of the draft.
- Rows = `commands.list` (per session, `remote.commands`) merged with client contributions registered through `ctx.commandUi.register(...)` (`dsh-client-ui-commands/lib/client.js`, `candidates()` ~1531).
- Wire descriptor (`dsh-commands/lib/types/types.d.ts` `CommandDescriptor`): `{ definitionId?, name, description, input?: { hint, attachments? } }`. There is no category, kind, section, or icon field.

### Rows, exact strings, icons (empty query)

Section headings: `section.add` = "Add", `section.commands` = "Commands".

| Section | name | Title | Subtitle | Icon (ui-primitives) | Origin |
|---|---|---|---|---|---|
| Add | `file` | "File" (`input.file`) | none (no description registered) | `IconPaperclipOutlineRegular` | client contribution, ui-conversation |
| Add | `goal` | "Goal" | "Set or view the goal for a long-running task" | `IconGoalOutlineRegular` | host `definitionId` `@deepseek-ai/dsh-command-goal` |
| Add | `plan` | "Plan" | "Enter or leave plan mode" | `IconPlanOutlineRegular` | host `@deepseek-ai/dsh-plan-mode` |
| Add | `feedback` | "Feedback" | "Record feedback about this session" | `IconPaperPlaneOutlineRegular` | host `@deepseek-ai/dsh-command-feedback` |
| Commands | `compact` | "Compact" | "Compact older conversation history" | `IconCompactOutlineRegular` | host `@deepseek-ai/dsh-command-compact` |
| Commands | `permission` | "Permission" | "Switch the permission preset (sandbox mode + approval policy)" | `PermissionIconFullAccessRegular` | host `@deepseek-ai/dsh-permission-presets` |
| Commands | `model` | "Model" | "Select the model for this conversation" | `IconDataOutlineRegular` | client contribution, ui-model-selection |
| Commands | `export` | "Export" | "Download this Session log as a ZIP archive" | `IconDownloadOutlineRegular` | host `@deepseek-ai/dsh-session-log-export` |
| Commands | any other | `name` | catalog `description` | none | host, plugin contributed |

The built-in titles/subtitles/icons are client-side faces selected by `definitionId` (`BUILTINS` and `HOST_FACES` in `dsh-client-ui-commands/lib/client.js` ~780 and ~1303), not the host `description` (they happen to match in English; zh differs, e.g. Export = "下载日志"). Same-name commands without the matching `definitionId` keep their catalog copy and no icon.

Menu row render (`dsh-client-ui-input-trigger/lib/client.js` ~1806): icon (if any), title = `label ?? name`, alias = `name` shown when the label differs from the name ignoring case, description right aligned. `input.hint` is not shown in the row.

### Order and grouping rule (hardcoded)

`SECTION_ROWS` (`dsh-client-ui-commands/lib/client.js` ~1290):

- add: `file, goal, plan, feedback`
- commands: `compact, permission, model, export`
- Rows not in either list are appended to Commands in catalog order (host catalog first, then contributions).
- A row is omitted if absent (e.g. `file` when `canPickFiles` is false, `model` in addressed subagent sessions).
- Rows with `input.hint` are only offered when the trigger position is `leading` (start of draft).
- A typed query drops the sections and ranks by fuzzy name/label (`rankByName`, prefixes first).
- Localized input tokens: en `goal, plan, feedback, compact, permission, export`; zh `目标, 计划, 反馈, 压缩, 权限, 导出` both resolve to the host name.

### What a pick does (`dispatch()`, ~1559)

Order of resolution: contribution, then client decoration of a host command, then host `input` (claim), else detached execute.

| Row | Behaviour |
|---|---|
| File | action: opens the system file picker (`inputHub.pickFiles`); no message |
| Goal | host has `input` (hint `[<objective>\|clear\|edit <objective>\|pause\|resume]`, attachments ok): inserts claim chip `/goal ` and the user types arguments; submit sends `command.execute` with `/goal <args>` |
| Plan | same: claim `/plan ` (hint `[off\|message]`, attachments ok) |
| Feedback | client decoration (`dsh-client-ui-message-feedback`): action opens the feedback dialog for the session; the host `/feedback <text>` is still usable typed |
| Compact | no input: token is consumed and `/compact` executes immediately (detached) |
| Permission | client decoration (`dsh-client-ui-permission-presets`): popupSelect listing `permissionPresets` catalog options; selecting sends `/permission <preset>`. Falls back to claim `/permission ` (hint `<preset>`) when the session has no `permissions` projection. `danger-full-access` and `auto` require a confirmation |
| Model | contribution popupSelect, `searchMode: 'fuzzy-label'`, options from the session model directory, select calls the directory's select |
| Export | executes `/export` immediately; on `command/executed` success the browser downloads `GET /api/session.export?sessionId=<id>&includeDescendants=true` (HEAD first), filename `dsh-session-<id>.zip` |
| Plugin host command with `input` | claim `/<name> ` |
| Plugin host command without `input` | executes `/<name>` immediately |

Attachments: only commands with `input.attachments: true` (goal, plan) accept them; others show "/{command} does not accept attachments; remove them first".

### Recommendations for native

- Fetch `commands/list` per session; build rows by `definitionId` lookup into a local face table (copy the table above), fall back to `name`/`description`, no icon (or a generic slash glyph) for unknown rows.
- Hardcode the two section lists and the two client rows (File, Model). Do not expect server metadata for sections or icons; none exists.
- Implement the three dispatch kinds: claim (input present), immediate execute, and client override for feedback / permission / model / file / export download.

---

## (b) Left sidebar

### How entries are contributed

Shell: `dsh-client-ui-sidebar`. Everything else is client slot registration, browser only:

- `sidebar.panellist` (root list slot): `{ id, order, label }` plus an icon component; the same id is registered in the layout `main` keyed slot as the page.
- `sidebar.panellist.actions`: rows of the More menu; More renders only while this slot has a registration.
- `sidebar.workspaces`: ui-workspace (Workspaces and sessions). `sidebar.settings`: ui-settings (bottom Settings).

No RPC or HTTP route lists these. The only server-side hint is `pluginInventory/list` (`entries[].moduleName`, `enabled`, `fiberPhase`), e.g. whether `@deepseek-ai/dsh-client-ui-schedule` or `@deepseek-ai/dsh-client-ui-plugin-manager` is active.

### Entries in 0.2.1-rc.5

| Entry | id | Title | Icon | Contributor | Page |
|---|---|---|---|---|---|
| New Session | n/a (built into shell) | "New Session" (`session.new`) | `IconNewChatOutlineRegular` / `...Medium` | ui-sidebar | starts a session in the selected, current, or most recent workspace; blank New Session page if none |
| Plugins | `plugins` (`PANEL_ID`), order 0 | "Plugins" | `IconPluginPinwheelOutlineRegular` | `dsh-client-ui-plugin-manager` | global plugin manager page, see (c) |
| Automation tasks | `schedules` (`PANEL_ID`), order 10, locale ns `schedule.manager` | "Automation tasks" | `IconClockOutlineRegular` | `dsh-client-ui-schedule` | global page: task list (search; All / Enabled / Inactive), detail with Rules and Records tabs, edit name / instruction / run time, delete. RPCs `schedule.list`, `schedule.catalog`, `schedule.history`, `schedule.update`, `schedule.delete`; event `schedule/changed`. "New" starts a new session (tasks are created by the model) |
| More | n/a | "More" (`panels.more`) | `IconAppsAddOutlineRegular` | shell button; rows from `dsh-client-ui-entry-customization` | menu with "Browse other plugins" (`IconPluginPinwheelOutlineRegular`, opens Plugins list) and "Create your plugin" (`IconPlusOutlineRegular`, starts a session with agentPreset `cordis` and draft "Create a DSH plugin with a left sidebar entry.", not sent) |
| Workspaces / sessions | slot `sidebar.workspaces` | | | ui-workspace | |
| Settings | slot `sidebar.settings` | | | ui-settings | |

Panel rows sort by `order`. Group label `panels.label` = "Global panels".

**Connectors: not present in 0.2.1-rc.5.** No package, locale, or the built frontend (`dsh-web-frontend/dist/assets/*.js`) contains "Connectors" (or zh "连接器"). It must come from a newer build or another bundle. Given the observed order it would be a `sidebar.panellist` registration with order between 0 and 10. Re-check against the deployment that shows it before building it.

### Recommendations for native

- Hardcode New Session, Plugins, Automation tasks, More, Workspaces, Settings. Gate Automation tasks on `pluginInventory/list` having `@deepseek-ai/dsh-client-ui-schedule` (or the host schedule service) enabled and active.
- Plugins: native screen (data is all RPC, see (c)).
- Automation tasks: native list + detail is feasible from `schedule.*` RPCs; the cron/time-zone editor is large, so a web view fallback for editing is reasonable.
- More: native menu with the two actions; "Create your plugin" needs a session start with preset `cordis` and a prefilled draft.
- Connectors: defer or web view until its source is identified.

---

## (c) Plugins page

### Data source

`PluginManagerController` (`dsh-client-ui-plugin-manager/lib/client.js` ~1369):

1. `pluginInventory.list()` gives `{ managementAvailable?, entries[], agentPresets? }`. If `managementAvailable !== true` the page shows "This deployment runs without a manageable profile, so plugins cannot be installed or switched here."
2. Then `pluginManager.listBundles()` and `pluginManager.listPlugins()` in parallel, joined per bundle (`packageView`): bundle rows get `enabled` and `fiberPhase` from the `listPlugins` entry with the same `entryId`. Sorted by short name (scope and `dsh-`, `dsh-host-`, `dsh-client-` prefixes stripped).
3. Refresh on `plugin-manager/changed`, reconnect, and after operations.

`BundleInfo` (`dsh-plugin-manager/lib/types/types.d.ts`): `name, official, availability ('installation'|'profile'|'missing'), installTarget?, version?, meta?{title?, description?, icon?(data URL), error?}, description?, enabled, installed, source?, optional, removable, readOnlyReason?, error?, rows[{rowId, moduleName, meta?, entryId?}], overrides[]`. `meta.title`/`description` are `LocalizedText` (string or `{en, zh, ...}`); resolve with the UI locale, fall back to `en`.

### Header and tabs

Title "Plugins", subtitle "Install, enable, and configure plugins", info tooltip, "Refresh", "Add plugin". Tabs row ("Installed" plus `plugins.tab` registrations) appears only when at least one tab is registered. The only shipped tab is "Discover" (`id: 'discover'`, from `dsh-client-ui-plugin-market`).

**"Custom plugin markets is on"** = the client plugin `@deepseek-ai/dsh-client-ui-plugin-market` is loaded, which happens when the official optional bundle `@deepseek-ai/dsh-experimental-plugin-market-bundle` ("Custom plugin markets") is enabled. Its patch inserts rows `plugin-market` (`@deepseek-ai/dsh-plugin-market`, disabled without `profileContext`) and `ui-plugin-market`. Native check: `listBundles` entry with that name and `enabled: true`, or `pluginInventory/list` entry `moduleName == '@deepseek-ai/dsh-client-ui-plugin-market'` with `enabled` and `fiberPhase == 'active'`. Discover RPCs: `pluginMarket.listIndexes`, `pluginMarket.setIndexes`, `pluginMarket.search`; event `plugin-market/changed`.

### Sections (Installed tab, in this order)

Partition (`PluginManagerPage` ~3879):

```
listed   = packages where name not in BUILTIN_PROFILE_BUNDLES and (installed || official || error)
mine     = listed where !official            -> "Installed plugins"
official = listed where official             -> "Experimental plugins" (+ More page)
```

Hidden `BUILTIN_PROFILE_BUNDLES` (hardcoded): `@deepseek-ai/dsh-base`, `dsh-web-app`, `dsh-headless`, `dsh-sdk-app`, `dsh-acp-app`, `dsh-sdk-minimal`.

1. **"Built-in plugin settings"** (`basicTitle`, group id `basic`). Not from bundles: cards from the client slot `plugins.item`, registered by companion packages only while the Host serves at least one of their settings namespaces (`configForms.whileServed`, which reads `settings.describe` `view.namespaces[].ns`).

   | id | order | Title | Description | Artwork | Namespaces (any served) | Package |
   |---|---|---|---|---|---|---|
   | `subagent` | 10 | "Subagent" | "Set Subagent recursion depth, count, and models." | `PluginArtworkSubagent` | `subagent`, `subagent-model-selection-settings` | dsh-client-ui-settings-subagent |
   | `web-search` | 20 | "Web search" | "Set up the DeepSeek search provider." | `PluginArtworkSearch` | `web-search-deepseek` (form also uses `web`, `web-deepseek-api`) | dsh-client-ui-settings-web-search |
   | `agent-loop` | 30 | "Agent loop" | "Control how the Agent dispatches tool calls." | `PluginArtworkLoop` | `agent-loop` | dsh-client-ui-settings-agent-loop |
   | `shell` | 40 | "Shell" | "Limit how long each command may run and how much it may output." | `PluginArtworkTerminal` | `bash-sandbox` or `pwsh-sandbox` (pwsh form if `pwsh-sandbox` is served) | dsh-client-ui-settings-shell |

   Card: artwork, title (`label`), description (the slot rendered with `view: 'summary'`), chevron. Tap opens an item page rendering the slot with `view: 'page'`: a custom form over those settings namespaces (read via `settings.describe`, saved via the settings mutate with expected revision). Shared form strings: "Save", "Saving…", "Reset to default", "Overridden", "This deployment stores settings read-only.".

2. **"Experimental plugins"** (`extensionsTitle`, group id `extensions`), with a "More" action opening a page of the same title. Hardcoded lists:
   - `EXTENSION_BUNDLES` (always on main list, this order): `dsh-experimental-agent-team-profile` "Agent Teams", `dsh-experimental-voice-input-bundle` "Voice input", `dsh-experimental-auto-review` "Auto Authorization Review", `dsh-experimental-inspector-profile` "Developer Tools".
   - `MORE_BUNDLES` (main list only once enabled; More page always): `dsh-experimental-tool-worktree` "Git Worktrees", `dsh-experimental-cot-translation-bundle` "Machine translation of reasoning", `dsh-experimental-terminal-bundle` "Persistent terminals", `dsh-experimental-session-search` "Session search", `dsh-experimental-session-titles-bundle` "Conversation-following titles", `dsh-experimental-badge-skill-bundle` "DSH badge skill", `dsh-experimental-ralph-bundle` "Ralph loops", `dsh-experimental-plugin-market-bundle` "Custom plugin markets", `dsh-subagent-codex`, `dsh-subagent-claude-code` (last).
   - Rank: EXTENSION order, then unknown official bundles (shown on main list), then MORE order. Main list = `!MORE_BUNDLES.includes(name) || enabled`.
   - Friendly names and descriptions come from `meta.title` / `meta.description` (each package's `locale/<lang>.json` `meta`), fallback package name. Not hardcoded in the page.
   - "Experimental" badge (`statusBeta`) when `name.startsWith('@deepseek-ai/dsh-experimental-')`.
   - Toggle: `pluginManager.setBundleEnabled(name, enabled)`. For `availability: 'missing'` with `installTarget`, turning on runs the install flow first (`installBundle`). Disabled when `readOnlyReason` set, or off with `error`.

3. **"Installed plugins"** (`bundlesTitle`, group id `bundles`): `mine` (non-official profile bundles, e.g. Git Workspace), title/description from `meta`, icon `meta.icon` else default artwork, toggle `setBundleEnabled`, detail page with rows (`setPluginEnabled(entryId, enabled)`), Source, version, Uninstall (`removeBundle`) when `removable` and not `availability == 'installation'`.

Empty state: "No plugins are installed yet." Other strings: "Problem" (`statusProblem`), "More" (`moreAction`), "Back to plugins".

Settings, Built-in plugins (`dsh-client-ui-settings-plugins` / `-plugin-inventory`) is a separate inspector over `pluginInventory/list`; not the Plugins page.

### Recommendations for native

- Native screen. Call `pluginInventory/list`, then `pluginManager/listBundles` + `pluginManager/listPlugins`; subscribe to `plugin-manager/changed`.
- Hardcode: `BUILTIN_PROFILE_BUNDLES`, `EXTENSION_BUNDLES`, `MORE_BUNDLES`, the experimental prefix rule, section titles, and the four built-in settings rows (id, order, title, description, artwork, namespaces).
- Show a built-in settings row only if `settings/describe` serves one of its namespaces; open a native form over that namespace (or a web view of the item page).
- Show Discover when the plugin-market bundle is enabled. Native Discover uses `pluginMarket/listIndexes` and paged `pluginMarket/search` results. Install calls `pluginManager/installBundle(spec, {enabled: true, requestId, registry})` after confirmation. Market sources are managed on the web.
- Mac also shows Updates for these profiles. Keep `MacPluginUpdates.swift` in sync with `vertex-updates/client.js` for version selection, dependency order and rollback handling. Every `pluginManager/updateBundle` call pins the spec supplied by the selected index. Server settings use the same signed-in web view as User access for setup, branding and managed plugin versions.

---

## Hardcoded in the web client (summary)

- Composer: section lists, built-in faces by `definitionId`, File and Model rows, Feedback / Permission / Export behaviours.
- Sidebar: everything (slot registrations); New Session and More copy; no server nav list.
- Plugins: hidden built-in profile bundles, Experimental main/More lists and order, experimental badge prefix, four built-in settings cards and their artwork. Bundle names, descriptions and icons come from the server (`meta`).

---

## What the app does with this (feat/full-app)

Code: `Harness/Core/WebParity.swift` (models, unit tested in `HarnessTests/WebParityTests.swift`), `Harness/UI/Composer.swift` (`CommandMenuSheet`), `Harness/UI/ParityViews.swift` (Connectors, Automation tasks, Plugins), `Harness/UI/DrawerView.swift`.

| Web surface | App | Notes |
|---|---|---|
| Composer "+" | Bottom sheet with Add (File, Photo library, Camera, Goal, Plan, Feedback) and Commands (Compact, Permission, Model, Export, then plugin commands) | Rows come from `commands/list`; faces by `definitionId`. Commands with `input` go into the composer as `/name `; others run at once. Feedback inserts `/feedback ` (the web opens a dialog). Permission opens a preset picker; Export downloads the zip and opens the share sheet. On the new-session screen the same rows: Goal, Plan and Feedback go into the first message, which runs them in the new session; Compact and Export are disabled until the session has messages. |
| Sidebar New Session, Plugins | Native rows | |
| Sidebar Connectors | Native screen when `mcp-connectors` is in the inventory or `GET /api/mcp-connectors/connectors` answers | List, state, tools, error, enable toggle, Authorize (opens the provider page in Safari). Adding and editing stays in the web app. |
| Sidebar Automation tasks | Native screen when the schedule plugin is active or `schedule/catalog` answers | All / Enabled / Inactive, search, detail with rule, instruction, records (`schedule/history`), open session, delete. Editing stays in the web app. |
| Sidebar More | Native menu | Browse other plugins, Create your plugin (new session on preset `cordis` with the web's draft, not sent), then Workspaces, Jobs, Archived. |
| Plugins page | Native | Artwork as on the web: the web's built-in card art (vector assets) and each bundle's own `meta.icon` (SVG rendered once through a hidden web view canvas), in a 40 pt bordered tile. Built-in plugin settings (cards open the namespace form), Experimental plugins (badge, toggle, More page), Installed plugins. Hidden profile bundles left out. Installed / Discover segments when the plugin-market bundle is on; Discover itself is a pointer to the web app. The previous full list is under "Plugin inventory". |

The web keeps its sidebar page in client state, not in the URL, so a web view cannot open one of these pages directly; that is why they are native.

---

## (d) Subagents (feat/subagents)

### How the web does it (`dsh-client-ui-subagent`)

- **Data.** A parent session's `subagentCatalog` projection lists its direct children: `[{id, createdAt, mode: one-shot|continuable|unknown|external, label?}]`. Each child's own projections add `title`, `tokenUsage` and `subagentTiming` (`{settledMs, active?: {since, through}, lastTurnCompleted?}`). Running state comes from the session list or status (`running`). Projections are read with `session/projections {request: {sessionId}}` and then kept current by `session/control`. Child sessions appear in `session/list` with `origin: "subagent"` and `parentSessionId`.
- **Header.** A "N subagents" chip (header action `subagent-catalog`) opens a popover tree. Each row shows a status dot, the label, then title · mode · activity, plus tokens ("21.3M tok") and active duration ("1h 07m 06s"). Durations count up while a child runs. External rows cannot be opened.
- **Opening.** `uiWorkspace.openSession({kind: "subagent", parentSessionId, childSessionId, mode})`. The conversation follows the child with `session/follow {request: {address: <that address>}}`.
- **Composer.** One-shot children are read-only ("One-shot subagent record"), and so are unknown-mode children. Continuable children take messages through `subagents/prompt {request: {requestId, parentSessionId, childSessionId, mode: "continuable", delivery: queue|steer, content}}` (text and images only). They stop with `subagents/interruptByParent {parentSessionId, childSessionId, mode}`.
- **Sidebar.** Sessions with `origin: "subagent"` are hidden. Groups are the workspaces in host order, then "Ungrouped" for sessions in no workspace. Pinned sessions are shown separately.

### What the app does

- **Header button.** A top-right checklist button (the threads button in chat apps), shown when the open session, or the parent of the open child, has subagents. A blue dot means one is running.
- **Overview page.** A full-screen page with back and search. "Main conversation" comes first, then "Running (n)" and "Stopped (n)". Each row shows its age, tokens and active time, which count up live. The catalog is re-read every 3 s while the page is open, and every 5 s (20 s when idle) behind the chat.
- **Thread chips.** Delegation calls in the transcript (`subagent` / `subagent_fork`, `{description}` in, `{subagentId}` out) render as blue thread chips that open the child.
- **Child chat.** The title pill shows the subagent's label. A "Main conversation" bar under the header goes back. The composer becomes the web's read-only notice for one-shot and unknown children.
- **Drawer.** Workspaces in host order plus "Ungrouped", with subagent sessions hidden, as on the web.
- **Not mirrored.** The web's "Trajectory" tab and the nested descendant tree. The overview lists direct children only; a child's own subagents appear when that child is open.

---

## (e) Sidebar entries read from the web app (feat/dynamic-sidebar)

The web sidebar's entries are not on the server. Each client plugin registers a `sidebar.panellist` slot in the browser (`{id, order, label}` plus an icon component): the dsh ones (Plugins, Automation tasks) and infra ones (Connectors from mcp-connectors, Sparks from spark-console, Shortcut Extensions, ...). `dsh-client-ui-sidebar` renders them, sorted by `order`, as `<button aria-label="<label>">` rows inside `<nav aria-label="Global panels">`; the More launcher is the row with `aria-expanded`. Clicking a row calls `ctx.layout.selectPanel(id)`. No RPC or URL reaches a panel.

So the app reads the list from the web app itself (`Harness/Core/WebSidebar.swift`, `WebSidebarLoader.swift`):

1. **Read.** A hidden `WKWebView` (1280×800) loads the web app with the app's cookies: `CF_Authorization`, `harness_session` and `dsh-auth-*`, in a web data store of the app's own. `WebSidebar.readScript` polls for the nav and returns each row's label and `<svg>` markup, in order. The list is cached for the next launch, and read again once per launch and on pull to refresh.
2. **Show.** The drawer lists those entries in the web's order, with the web's own icon (SVG rendered with `currentColor` set to the theme ink). "Plugins", "Connectors" and "Automation tasks" open the app's native screens. Any other label is a web panel. Until the first read succeeds (no gate, offline), the drawer falls back to the inventory-based entries.
3. **Open a web panel.** `WebPanelView` loads the web app full screen with the same cookies, at the phone's own width (`width=device-width`). `WebSidebar.openScript(label)` dismisses the web app's first-run Preview Notice and clicks that row. `WebSidebar.layoutScript(label)` then lays the panel out for the phone: the sidebar column is hidden and the grid gets a single column (collapsing only the column's content would leave the panel pushed right), the panel takes the full width (`border-box`, no left offset), side padding is capped at 16 px, and the page's own title is hidden when it repeats the native header. It runs again a few times in the first seconds, for panels that render once their data loads. `WebPanelLayoutTests` checks it on a page shaped like the web app.

A plugin that adds a sidebar entry on the web shows up in the app on the next read, with no app update. A non-English web locale would only change the labels the three native screens are matched by: those entries would open as web panels instead.

---

## (f) Branches and pull requests (git-pr-status)

Source: `git-pr-status/` in this repository (README, `index.js`, `client.js`). HTTP routes sit behind the same sign-in as dsh's own; the GitHub token never reaches the client.

| Route | Answer | App |
|---|---|---|
| `GET /api/git-pr-status/session?sessionId=&cwd=` | `{repo, branch, pending, pr: {number, title, url, state, branch} \| null, create?: {base, ahead}}` | `GitPRDock` above the composer. It polls every 15 s while the app is in front, when a turn ends, and on foreground. On a failure it keeps the last state, as the web does. |
| `POST /api/git-pr-status/create {sessionId, cwd, draft}` | `{pr}`, or `{error}` | **Create PR** / **Draft** on the "N commits ahead of base" bar, hidden while a turn runs. On success it opens the PR and shows the chip. Errors show the server's message. |
| `GET /api/git-pr-status/branches?cwd=` | `{repo, defaultBranch, branches: [{name, at}]}`, `repo` null outside a clone | The branch button on the new-session screen and `BranchPickerSheet`: New branch from the default (preselected), New from here, an existing branch, or none (work in the clone). |
| `POST /api/git-pr-status/choice {sessionId, mode, base \| branch}` | `{ok, choice}`, 409 once the session started | Sent right after `session/create`, before the first prompt, only when a branch was picked (otherwise the server's default, a new branch from the default, applies). |
| `GET /api/git-pr-status/github?cwd=[&refresh=1]` | `{repo, issues: [...], pulls: [...]}` | "Issues & pull requests" on the new-session screen. Start session puts the web's draft in the composer: the title line, the URL, a fork note for forks, then the body (the server clips it at 4000 characters). A same-repository pull request also picks its branch. |

- **Chip.** It shows the number, branch and state, colored green for open, grey for draft, purple for merged and red for closed. Tapping it opens the pull request. X hides it on this device, per session and pull request; a new pull request shows again.
- **Conflicts, CI and merge (git-pr-status 2.5).** The session answer's pull request also carries `base`, `headSha`, `mergeable` (null while GitHub computes it), `mergeState`, `conflicts`, `checks` (`{state: none|pending|success|failure|unknown, total, failing, pending, url}`) and `merge` (the squash title and message). On an open or draft pull request the chip becomes a card with a second row: a red **Conflicts** badge, a CI badge (green passing, red failing, amber running, grey unknown; tapping it opens the checks page) and the action. An open pull request gets **Merge**, enabled once `mergeable` is true and there are no conflicts; it opens a sheet with the method (Squash and merge by default, Create a merge commit, Rebase and merge), the commit title and message prefilled from `merge`, the web's hint, and a warning when CI fails. Merge sends `POST /api/git-pr-status/merge {sessionId, cwd, method, title, message, sha}` with the `headSha` the chip saw; the answer replaces the chip (Merged) with a success haptic, and a refusal (409, GitHub's 405) stays in the sheet with its message. A draft gets **Ready for review**: `POST /api/git-pr-status/ready {sessionId, cwd}`, then the chip shows Open with Merge. Merged and closed pull requests show neither badges nor actions. Demo: `-HarnessDemoPR passing|failing|running|waiting|conflicts|draft`.

---

## (g) The DGX console's recipes (dgx.example.com)

The Sparks screen talks to the server's `spark-console` proxy (`/api/spark-console/*`), whose recipes carry only a label, Sparks, tags and a route. The full recipes live on the DGX console itself (acme/infra `dgx/spark-dashboard`), so the Recipes tab reads them there when the app is signed in to it (`Harness/Core/DGXConsole.swift`).

| Route on dgx.example.com | App |
|---|---|
| `GET /api/control` | `presets` (note, port, served name, `requires`, `start`, `origin` repo/edited/page, `hidden`, `missing`, `runs_on`), `bench` (last run per recipe: tok/s and first token per concurrency), `slots` and `jobs` for serving and starting. |
| `POST /api/control {action: "preset", preset, node?}` | Start, or Start on a Spark. |
| `POST /api/control {action: "preset_save", recipe, original}` | The editor, for Edit and Duplicate (`<id>-copy`, `<label> (copy)`, as the web). The recipe body is the web form's own (`readRecipe()`), with a service's hidden fields carried over. |
| `POST /api/control {action: "preset_remove" \| "preset_restore", preset}` | Remove, after a confirm worded by origin: Delete (added on the page), Undo edits (edited repo recipe), Hide (repo recipe). Hidden recipes can be shown again. |

- **Sign-in.** Settings > DGX console > Sign in to dgx.example.com opens Cloudflare Access in a web view. Once the console's page loads, its `CF_Authorization` cookie goes to the Keychain (one item for the host) and is sent on each request. Access redirecting (302) or the console answering 401 means it expired: the app forgets it and the Recipes tab goes back to the proxy view with a "Sign in to DGX for full details" row.
- **Control token.** Optional: the console's `SWITCH_TOKEN`, pasted in Settings by its owner, kept in the Keychain only and sent as `Authorization: Bearer`. It is never shown again, logged or written anywhere else.
- **Tests.** `DGXConsoleTests` run the client against a stubbed console (no request reaches dgx.example.com); `SparksUITests` cover the tab, editor, remove confirm, signed-out row and Settings section on the demo data.

---

## (h) Settings (the web's Settings dialog)

The web dialog lists its panes from the browser-side `settings.section` slot (General 0, Account 1, Models 10, Built-in plugins 15, MCP connectors 16, Agent presets 20, Notify me 45, Message Edit 210). No RPC lists panes, so the app has one native page per pane, on the same storage (`Harness/Core/WebSettings.swift`, `Harness/UI/SettingsPanes.swift`, `ModelsPane.swift`). `SettingsModel` holds `settings/describe` and writes with `settings/mutate` (each namespace's `expectedRevision`; a `settings/conflict` re-reads once and retries), so a change on the web shows in the app and the other way round.

| Pane | Field | Storage | In the app |
|---|---|---|---|
| General | Permission | `permission.defaultPreset`, options from `permissionPresets/catalog` | synced; Full access asks first, as the web |
| | Language | `locale.preference` | synced (the app itself stays in English) |
| | Appearance | `ui-theme.preference` | synced and applied (overrides the system color scheme) |
| | Font size, code font size | `ui-theme.fontSize`, `codeFontSize` | synced and applied: replies scale with the font size (14 px = the app's 18 pt), code blocks and tool output with the code size |
| | Terminal font size, text / code / terminal fonts | `ui-theme.*` | synced (web app only: the app has no terminal, and keeps its fonts) |
| | Work details | `ui-chat.transcriptView` | synced and applied to the transcript's work groups: Verbose always open, Detailed and Standard open while running, Compact folded |
| | When to collapse | `ui-chat.collapseTiming` | synced and applied: On next message keeps the last group open until the next message (Detailed) |
| | Show coding view | `ui-settings.enabled` | synced; hides PTC and Minimal in Agent presets, as the web |
| | Send behavior while busy | `ui-conversation.busyEnter` | synced and applied: Send does it while a turn runs, touch and hold Send for the other |
| | Performance & usage | `ui-chat.performanceUsage` | synced (web app only) |
| | Upload Session Log | `session-log-deepseek.enabled` | synced, shown when the namespace is served |
| | Keyboard shortcuts | browser localStorage `dsh.keybindings.v1` | not applicable (per browser); the row says so |
| | Open chat links in | `ui-chat.linkOpening` | not shown: the web hides it without its browser tab, and the app opens links itself |
| Account | | gate `/__harness/api/me`, `/__harness/logout` | the existing account section (People, Sign out) |
| Models | providers, key, base URL, protocol, models, Fetch available models, custom model API, delete | `llm/listConfigurableProviders`, `settings/mutate` at the provider's `settingsNs` / `settingsPath`, `credentials/describe` / `set` / `unset`, `llm/discoverModels` | synced; only changed fields are written, so reasoning levels and compat stay as they are (reasoning levels are edited on the web) |
| Built-in plugins | plugin list, built-in plugin settings | `pluginInventory/list`, `settings/mutate` | the existing Plugins screen, pushed |
| MCP connectors | list, enable, authorize, add (server URL checked with `detect`, OAuth client choice, API key), edit, delete; a connector's page (status, refresh tools, disconnect, per-tool permissions); the marketplace (curated lists, the public MCP registry) and its marketplaces | `/api/mcp-connectors/*` | the existing Connectors screen, pushed, with the web's editor (masked env, header and client-secret values are sent back unchanged to keep them). On iPhone and iPad a connector's name opens its page, and the page's grid button opens the marketplace (`Harness/UI/ConnectorPages.swift`) |
| Agent presets | roster, new task default, view configuration | `agentPresets/list`, `settings/update {ns: agent-preset-registry, patch: {selectedDefault}}`, `agentPresets/read` | synced |
| Notify me | | browser localStorage `dshNotifyMe.*` | app equivalent: iOS notifications for approvals, questions and finished turns |
| Message Edit | style, remember version, stop on edit | browser localStorage `dsh-plugin-message-tree:*` | not applicable: shown read-only with the deployment's defaults |

The app reads `settings/describe` once a launch and applies the General values (`AppPrefs`), so they hold before Settings is opened. "All server settings" under Advanced is the generic schema form of every namespace.

**Sidebar trim (vertex-harness#18).** The web drops its Plugins and Connectors rows and moves Shortcut Extensions into the More menu. The drawer reads that menu too (`WebSidebar.moreScript`: it opens More in the hidden web view, reads its `button[role=menuitem]` rows, and closes it) and lists those rows under the app's More, skipping what the panel list already shows and the two plugin actions it draws natively. Opening one clicks it through More. Before the menu was ever read, the More menu offers Shortcut Extensions unless the panel list still has it. Plugins stays reachable from More (Browse other plugins) and Settings > Built-in plugins; Connectors from Settings > MCP connectors.

---

## (i) Automation tasks (vertex-harness#21, `@local/automations`)

The web's Automation tasks page replaces dsh's chat-reminder list; the app's screen does the same (`Harness/Core/Automations.swift`, `Harness/UI/AutomationTasksView.swift`), on the same routes.

| Route | App |
|---|---|
| `GET /api/automations/state` → `{tasks, options}` | The list (status, triggers, next run, a spinner while running; filters All / Active / Paused / Off; search), every 15 s, every 5 s while a run is going. `options` fills the form: models, permissions (with whether runs ask for approval), workspaces, connectors, GitHub events, the host time zone, and the count of chat reminders (with a Show link to dsh's list). |
| `POST /api/automations/act` `create` / `update` | The form: name, instructions, model, permissions, then triggers (schedule: hourly, daily, weekdays, weekly, monthly, once, with a time and zone; GitHub event: events, repository, actions; API), and advanced settings (workspace, all connectors or a ticked subset, notify webhook). At least one trigger, as the web checks. |
| `POST /api/automations/act` `pause` / `resume` / `rotate` / `delete` / `run` | The detail: Run now (with optional input for that run), Pause / Resume, Edit, New secret (asks first), Delete (asks first, its sessions stay). |
| `POST /api/automations/draft {description, timeZone}` | Describe it: one sentence, then the form opens with the drafted name, instructions and schedule. |

The detail shows the webhook URL (`https://<server>/__hooks/<login>/<id>`) and the secret or token (hidden until Show, with Copy), the instructions, and the last 20 runs with their outcome; each opens its session. A server without the page answers 404, and the app shows dsh's reminder list instead, as before.
