# artifacts

Artifacts as in the Claude apps: work the agent publishes for the person to keep,
open, go back through and share.

## How the Claude apps do it (what this copies)

- The agent publishes a page, a document, a diagram or code as an artifact with a
  tool (`publish_version`), and changes it with another (`edit_version`: exact
  replacements, each old text found once). Every change is a new version; the
  person can open any earlier one.
- In the chat the artifact is a card under the answer: an icon, the title, the
  type. Tapping it opens the viewer: a panel at the right (the whole screen on a
  phone) with the rendered artifact, a Preview / Code switch, the version menu,
  Copy, Download and Open.
- A project lists the artifacts of its chats in an Artifacts row and tab; the
  Artifacts page lists every artifact of the person. Artifacts are private to the
  person by default.
- A page runs in a sandbox without the app's origin: it cannot read the person's
  session or call the app's API.

## In the harness

- Tool `artifact` (index.js, a global tool, also kept in chat mode):
  `publish` (title, type html | markdown | svg | code | text, content, or a `path`
  of a file of the chat's folder), `update` (id, `edits` [{old, new}] or new
  content; a `label` says what changed), `read` (text of a version), `list`.
  An artifact belongs to the project of the chat, or to "No project".
- Storage: project-memory's store (`store.js` `artifacts`), so artifacts sit with
  the project's files: versions as content-addressed blobs, 100 versions, 8 MiB a
  version, 256 MiB in all; text that looks like a credential is refused.
- Routes: `GET /api/artifacts/list?projectId=&sessionId=` (`projectId=none`: no
  project), `/item?id=`, `/render?id=&version=` (the document the viewer shows),
  `/view?id=&version=` (that document on its own tab, CSP sandbox), `/raw?id=&version=&download=1`,
  `POST /act {action: rename | remove}`. `GET /api/project-memory/files` entries
  carry `sessionId`, `versionCount`, `label` and `viewUrl` too.
- Web (client.js): the card under the answer (`conversation.chat.turnTail`), the
  tool row in the work (`tool.call.toolview`), the viewer, the Artifacts page
  (sidebar), and `window.__vxOpenArtifact({id} | files entry | {projectId, id, file})`
  for other bundles (project-threads' Artifacts row). A link `?artifact=<id>`
  opens one.
- iPhone, iPad and Mac: `ArtifactViewer` (ios/Harness/UI/ArtifactViewer.swift)
  over the same routes, opened from the project's Artifacts row and tab, the
  Artifacts tab or page, and the thread chips.
- Rendering (render.js): HTML as it is, Markdown rendered (headings, lists, tasks,
  tables, code, quotes), SVG drawn as an image (its scripts do not run), code with
  line numbers, images and PDF shown as they are. The viewer puts the document in
  an iframe `srcdoc` sandboxed without `allow-same-origin` (iOS: a WKWebView with
  no base URL). The gate does not add its account bar to `/api/artifacts/` pages.

## Connectors in a page (connectors.js)

As in the Claude app, a page reads the person's connectors live: `const mcp = await
window.claude.use('mcp')`, then `mcp.listTools(server)` (`{servers: [{server, tools}]}`)
and `mcp.callTool(server, tool, args)` (`{payload, content}`; `payload` is the
structured result, else the text parsed as JSON). A page written for Claude, such
as the Issue status page on the `github` connector, works here unchanged.

- render.js puts the runtime first in every HTML page. It talks to the viewer only:
  postMessage to the parent frame on the web, the `vxConnectors` script handler on
  iPhone, iPad and the Mac (ArtifactConnectors.swift). Opened on its own tab, a page
  gets `server_not_connected`.
- The viewer asks `POST /api/artifacts/connectors {id, op, data}`. The Host lists
  and calls only read tools (`get_`, `list_`, `search_`, `*_read`), runs them
  through the tool registry, and only after the person allowed that connector for
  that artifact: "This page wants to use GitHub" with Allow / Not now in the viewer
  (`POST /connectors/grant {id, server, allow}`, kept in
  `$DSH_HOME/artifacts/connector-grants.json`). An allowed connector shows as a
  chip in the viewer's bar (web) or a "Stop GitHub for this page" item (iOS, Mac).
- Errors carry Claude's codes: `approval_required`, `server_not_connected`,
  `blocked_by_policy` (a tool that writes), `tool_error`, `response_too_large`
  (over 4 MiB).
- No token ever reaches a page: the connector runs on the Host with the person's
  sign-in (mcp-connectors).

Tests: `connectors.test.mjs`, `test.mjs` (store, tool, routes, renderer), `tests/artifacts-runtime.test.mjs`
(pinned dsh with a scripted model and Chromium; `ARTIFACTS_SHOTS=<dir>` saves screenshots).

## Pins and share links (pins.js)

As the Claude app:

- **Pin to a project's side panel.** The + of a project's right panel (project-threads)
  opens a menu: Scheduled tasks, the artifacts pinned to the project (each opens as a tab
  of its own with the live page, connectors included), "Pin an artifact..." (the project's
  artifacts) and More tabs (dsh's New tab page). The viewer has Pin to project / Unpin; a
  pinned tab has Unpin. Pins are the person's, per project, in pin order, at most 24:
  `GET /api/artifacts/pins?projectId=`, `POST /api/artifacts/pins {projectId, id, pinned}`,
  kept in `$DSH_HOME/artifacts/pins.json`. A deleted artifact drops out.
- **Share.** Private until shared. Share > "Anyone with the link" mints an unguessable
  token (`GET|POST /api/artifacts/share`, `$DSH_HOME/artifacts/shares.json`); the link is
  `https://<harness>/s/<login>/<token>`. The gate's public door (gate/artifact-links.mjs) answers it
  before any sign-in by asking that person's dsh for `/api/artifacts/shared?token=`: the
  newest version, rendered in a CSP sandbox that no site may frame, without connectors
  (a page that calls them gets `server_not_connected` and shows its snapshot). Unknown
  people, bad and revoked tokens all answer the same 404. Stop sharing deletes the token at
  once; sharing again makes a new link. The Cloudflare country rule of the zone lets
  `GET /s/*` of the harness through (a WAF rule that deployment keeps with its DNS).
- iPhone, iPad and Mac (ArtifactPins.swift): the iPad/Mac panel's + menu and closable tabs
  (ProjectPanel.swift), the iPhone Threads page menu lists the pins and "Pin an artifact",
  and the viewer has Share link (ArtifactShareView) and Pin to the project.
