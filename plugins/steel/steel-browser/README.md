# Steel browser panel

> **On a dsh of your own.** Needs a self-hosted Steel browser server: set `STEEL_API_URL` (and optionally `STEEL_VIEWER_URL`) before starting dsh, and add a Steel MCP connector for the agent's browser tools. Until `STEEL_API_URL` is set, the tab lists what to set. The operator-secret separation (`STEEL_OPERATOR_PROXY_SECRET`) exists only in Vertex; on a dsh of your own the bundle talks to Steel directly.

The right sidebar follows the browser used by the current chat's Steel tools.
It matches `mcp.session` labels first, then the reported Steel ID or the chat's
deterministic browser ID. An empty chat does not silently switch to another
chat's browser. Saved browsers can be selected and explicitly resumed.

The panel provides:

- Read-only live video, page tabs, current address, timeline screenshots and downloads.
- **Take control** or **Take over control**, followed by keyboard, pointer and navigation controls.
- Current waiting explanation, next action, last tool, and human handoff completion.
- Work inbox with exact proposal review and revision-bound approval or rejection.
- Explicit verification of uncertain actions before a durable task resumes.
- Versioned procedures with JSON inputs, defaults and required-field descriptions.
  A network retry keeps the same idempotency key until inputs change.
- Completion receipts that distinguish verified, failed, waiting and uncertain outcomes.
- Comments with cropped screenshots added to the current chat's composer. Reading
  an element's DOM details additionally requires control; observer comments retain
  their screenshot, page and region.

A chat (chat mode) keeps the Steel MCP tools (`STEEL_TOOL`: a connector whose
name says Steel, its `browser_*` and `web_*` tools): this bundle opens them to
chats through chat mode's `vertexChatTools` service, only where STEEL_API_URL is
set (admins). Every other global tool stays masked in a chat.

A main agent whose tools include a Steel `browser_*` tool is told once per chat
(again after a compaction), in a pre-step note (`HUMAN_NOTE` in `index.js`), that
the person watches this browser in the sidebar tab and takes control there for a
login, 2FA or CAPTCHA, rather than through the Google-gated live URL.
The note also names the chat's own browser (`session_id: "chat-<hash>"`), and a
`browser_*` call without a session is refused once with that name (the tool's
registered schema is read: dsh gives one on the execution to inner calls only).
The Steel MCP's result reaches dsh as its JSON wrapped in a string
(`{"result": "{\"steel_session_id\": ...}"}`): the observer reads
`steel_session_id` and `session_id` at any depth of escaping, so the tab finds
the browser by its id or by its `mcp.session` label.

A hidden or closed panel aborts live polling, disconnects its video stream and
releases its human lease. The background tab opener reads only the lightweight
`activity` endpoint. A collapsed sidebar stays collapsed; a newly observed tool
burst can add the browser tab to an already open sidebar.

## Two modules

`index.js` is what a person's dsh needs: the observer of the agent's Steel tool
calls, the `activity` mark, one browser per chat and the note to the agent.
`panel.js` is the panel backend: `createPanel({ apiUrl, headers, resolve,
viewerUrl, fetch, client, log, activity })` gives the eight panel routes
(`state`, `control`, `work`, `session`, `stream`, `input`, `inspect`, `open`),
`handle(request)` for them and `stop()`. It reads no environment variable and
knows nothing of a dsh, so any host can run it: `apply` in `index.js` does, in
a dsh and, on Vertex Server, in the server.

The mark of the agent's last Steel call lives in the person's dsh (`activity`).
A host gives `createPanel` a reader of it (`activity`: the dsh's own map, or the
gate's request to the dsh); `state` then answers with that mark as `used`. A
host without a reader gets the mark's browser from the page instead: the panel
reads `activity` itself before each `state` read and adds `markSteel` (the Steel
session id) and `markKey` (its MCP name) to it. Each hint is read only when
given once and made of the characters of a session id (200 at most), only where
no reader was given, and only to choose among the browsers `steel=` already
lets the same person choose. Such an answer has `used: null` and `hinted: true`,
and the page shows the mark it read itself.

## Authentication and control

On a dsh of your own, the Host half talks to Steel at `STEEL_API_URL` directly,
from your own machine, and the panel controls are yours.

On Vertex Server the panel backend runs in the server, not in a person's dsh.
The server checks who signs in and accepts admin users with an immutable ID
mapping in `STEEL_HUMAN_IDENTITIES` (JSON object mapping numeric GitHub IDs to
canonical Steel actor emails); a verified Cloudflare Access email is an optional
alternative. Client login names, profile emails, attribution headers and
service-token sessions cannot establish a human actor. The server sends
`X-Steel-Proxy-Secret` plus `X-Steel-Authenticated-User` to Steel, and the
reusable `STEEL_OPERATOR_PROXY_SECRET` never enters a dsh child process, tool
environment, browser response or activity request. Mutations require the
signed-in page's exact Origin and `X-Harness: 1`; service callers do not get a
human bypass.

| Variable | Where | Purpose |
| --- | --- | --- |
| `STEEL_API_URL` | both | Steel's API |
| `STEEL_VIEWER_URL` | both, optional | Steel's own viewer page, linked from the tab |
| `STEEL_OPERATOR_PROXY_SECRET` | Vertex Server only | Human operator proof, distinct from the MCP's agent proof |
| `STEEL_HUMAN_IDENTITIES` | Vertex Server only | Immutable GitHub ID to actor email mapping |

Steel must allow the mapped email in `STEEL_OPERATORS` and use the same operator
proof.

Observing a session never acquires control. **Take control** explicitly acquires
a 60-second human lease; **Take over control** explicitly transfers ownership.
The panel retains the token only in memory and renews that same token every
20 seconds. A generation change clears it. Each controller connection obtains a
fresh, one-use CDP ticket, and Steel checks every socket message against the lease.
Video uses a separate observer cast ticket that cannot authorize input. Input
connections do not start competing screencasts. Container hostnames are resolved
to an IP for Chrome's WebSocket Host validation.

## Local panel routes

All routes below are under `/api/steel-browser/`. The gateway exposes only these
fixed operations; it is not an arbitrary upstream proxy.

| Route | Purpose |
| --- | --- |
| `GET state?sessionId=&steel=` | Chat activity, selected browser, pages and saved sessions |
| `GET activity?sessionId=` | Last tool marker, served by the unprivileged dsh |
| `GET stream?pageId=` | Shared read-only JPEG event stream; `closed` (page closed) stops retries, `ended` (Steel restarted or the socket failed) ends the stream so the panel reconnects |
| `GET control?steel=` | Current lease owner, mode, expiry and generation |
| `POST control` | `{steel, action: acquire/renew/release/transfer, controlToken?}` |
| `POST input` | `{pageId, messages[], controlToken}`; validated pointer, key or navigation messages |
| `POST inspect` | `{pageId,x,y,w,h,controlToken?}`; observer mode returns no DOM evaluation |
| `POST open` | `{steel,url,controlToken}`; opens a page under the explicit lease |
| `GET session?steel=&action=` | Handoff, explanation, timeline, downloads, or fixed screenshot/file assets |
| `POST session` | `{steel,action:park/resume/done/cancel,controlToken}` |
| `GET work?action=` | Inbox, procedures, receipts, or one receipt |
| `POST work` | Exact inbox revision/action/hash/resolution, or versioned procedure inputs and idempotency key |

Downloads retain attachment filenames and MIME types; screenshot thumbnails use
the same authenticated gate. Relative download paths reject traversal and empty
segments. Controller tokens and identity headers do not enter asset URLs.

## Verification

From the repository root:

```sh
node plugins/steel/steel-browser/test.mjs
```

On Vertex Server, the server's own tests cover its part. These exercise REST and WebSocket routing, single-use observer/controller tickets,
input scaling, file/screenshot routing, forged identity rejection, service-token
rejection, Origin checks, fixed-token renewal, transfer, work revisions and inputs.

The Chromium panel test requires installed `esbuild`, `react`, `react-dom` and
`puppeteer-core`. Point `STEEL_TEST_NODE_PATH` at their `node_modules` directories
(colon-separated); `CHROME_BIN` defaults to `/usr/bin/chromium`:

```sh
node steel-browser/client.test.mjs
```

The live gateway test requires an isolated local Steel API with a distinct test
operator proof, matching operator email and isolated state/profile directories:

```sh
STEEL_LIVE_TEST_API_URL=http://127.0.0.1:3352 \
STEEL_LIVE_TEST_OPERATOR_SECRET="$TEST_OPERATOR_SECRET" \
node steel-browser/live.test.mjs
```

It creates and releases only its own random session, serves an owned fixture,
checks real JPEG delivery and clicks, renews control, transfers it, and verifies
that the old token and already-open CDP socket cannot mutate the browser.

## Acceptance checks and demonstrations

With human control, select a page region in **Comment** mode and choose **Make
acceptance check**. Choose visible, text, checked, enabled, or URL; review the
selector and expected value. **Check current page** evaluates the bounded
assertion in real Chrome through the fenced control channel and returns the
assertion digest, result, observation URL/time, JPEG evidence and screenshot
SHA-256. A selector matching multiple elements returns unavailable. Inputs are
serialized JSON into a fixed evaluator, never interpolated as JavaScript.
**Save as procedure** creates an ordinary Steel procedure with a navigation step
and screenshot-backed assertion. Existing procedure versioning, receipts,
idempotency, ownership and execution apply.

**Record demonstration** records explicitly initiated human input while the
current lease owns the current page. Navigation and pointer clicks become Steel
semantic commands. Text field input becomes a required run-time parameter; raw
keystrokes are never retained in the recording. Password/credential fields and
clicks without an identifiable element are excluded and prevent saving an
incomplete recording. Enter on a text field becomes a reviewed semantic press.
Clicks and presses carry explicit replay review proposals. The user stops,
reviews the steps and parameters, supplies a completion selector/expected text,
and saves the procedure. The completion check must pass on the demonstrated
page before the procedure can be saved.

Recordings are temporary per-person gateway memory, expire after one hour, and
bind to the control token hash and page. A different lease cannot read or save
them; saving requires the displayed recording revision. Input batches are
serialized. Closing the panel does not silently save or replay a demonstration.
This recorder covers a single page and semantic navigation/click/text actions;
it does not record arbitrary scripts, drag gestures, uploads or secrets.

Additional `POST /api/steel-browser/work` actions:

- `assertion-check`: `pageId`, `controlToken`, `spec` (`kind`, `label`, selector
  and expected value as applicable).
- `assertion-save`: the same plus starting `url`; updates additionally require
  `id` and `expectedVersion` and use Steel's immutable version API.
- `demonstration-start`, `demonstration-read`, `demonstration-discard`:
  `pageId`, `controlToken`, and `id` for an existing recording.
- `demonstration-save`: additionally `expectedRevision`, `name`, and completion
  `spec`. Calls `POST /v1/procedures` with the existing ProcedureInput schema.

`POST input` accepts an optional `demonstrationId`; its response includes the
current semantic recording without a control token or raw text input.

```sh
node --test steel-browser/learning.test.mjs
STEEL_TEST_NODE_PATH=/path/to/node_modules node steel-browser/learning.browser.test.mjs
STEEL_SOURCE_ROOT=/path/to/steel-checkout node steel-browser/learning.contract.test.mjs
```

The browser integration test uses actual Chromium with a controlled Steel API
fixture: pass/fail assertions, screenshot hashing, forged control refusal,
semantic recording, text parameterization, and stale revision rejection. It
requires puppeteer-core and ws. Full production Steel ownership enforcement
continues to be covered by the existing live gateway suite.

The contract test loads an installed Steel checkout's actual workflow HTTP
plugin, durable runner and browser command engine. It saves and executes generated
assertions and parameterized demonstrations in Chromium, approves the recorded
click through Steel's exact-content review API, and verifies PNG evidence. It
also rejects the formerly incorrect nested assertion command. The tested Steel
revision is `3b461d1f0a4e1a0a33868203a5881466b28b4c25` (PR 15); the checkout needs
its current dependencies including Zod 4, Ajv and tsx installed.
