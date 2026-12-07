# MCP connectors

A Settings section, **Settings -> MCP connectors**, for registering [Model Context Protocol](https://modelcontextprotocol.io/)
servers (like the Connectors surface in Claude's Customize menu), plus the Host
half that runs them. Enabled servers' tools become available to every agent
session exactly like tools from a statically configured MCP entry, and their
resources are readable through the shared MCP resource tools. This bundle is
installed as `@local/mcp-connectors` in the Harness Web profile of this
deployment; it is not part of the shipped Harness packages.

## What it does

- **Settings -> MCP connectors** is the only way in (there used to be a
  Connectors row in the sidebar as well; it was removed as a duplicate). It
  lists the registered servers with their live
  state: `configured` (stored, not running yet), `connecting`, `ready` with the
  discovered tool names, or `error` with the bridge's last message and a retry
  counter. A server can be added, edited, enabled/disabled, and deleted there.
- Every enabled connector is started as a child fork of the shipped
  `@deepseek-ai/dsh-mcp-client` bridge. That bridge owns the MCP protocol: stdio
  process spawn and handshake, Streamable HTTP sessions, tool discovery and
  re-sync, per-call timeout and cancellation, image projection, and automatic
  reconnection after a connection drop.
- The bridge registers each tool on the Host tool registry as
  `mcp__<serverName>__<rawName>`. The tool registry is global, so every agent
  session can call them. The shipped `dsh-mcp-resources` row already mounted by
  `dsh-base` sees the same server registration and adds `list_mcp_resources`,
  `list_mcp_resource_templates`, and `read_mcp_resource` for those server names.
- Connector definitions live at `$DSH_HOME/mcp-connectors/connectors.json`
  (file mode `0600`, directory `0700`, atomic temp-file + rename writes). They
  are not part of the Cordis patch, so adding a server does not require a
  redeploy.

The component fills the `settings.section` list slot
declared by `@deepseek-ai/dsh-client-ui-settings-general` (order 16, between
Built-in plugins and Agent presets). Dictionaries cover English and Simplified
Chinese, and styling is built from `--dsw-alias-*` theme tokens only.

## How sessions consume a connector

`ctx.plugin(bridge, config)` is called per enabled connector with
`failOnStartupError: true`. The bridge's `apply` awaits the initial connection
and tool synchronization before resolving, so a connector reported as `ready`
has its tools registered before the next turn starts. Tool names are stable
while the server keeps the same tool name, so session history and permission
rules survive restarts. Two connectors can both offer a tool called `search`
because each is namespaced by its connector name.

The connector name **is** the namespace. Renaming a connector changes every tool
name it contributes (`mcp__old__*` becomes `mcp__new__*`), which affects saved
session history and permission rules that reference the old names.

## Secrets

Environment values (stdio) and header values (Streamable HTTP) are secrets. They
are stored in clear text in the registry file on the Host, because that is where
the child process and the HTTP client need them, but they are never sent to the
browser:

- `GET /api/mcp-connectors/connectors` returns every env and header value
  replaced with the mask sentinel (`••••••••`).
- `POST` create/update accepts the sentinel for a key that already exists and
  keeps the stored value. A new string replaces it. A key omitted from the
  submitted map is removed.
- The section therefore round-trips masked values untouched; an operator who
  edits one row replaces just that value.

Limitation: a stored value that literally equals `••••••••` is indistinguishable
from "unchanged", so it is kept instead of being re-sent. Use a different value
if that matters.

Connectors' secrets never appear in `compose.yaml` or the Dockerfile. They are
entered once in the UI and live in the `harness-data` volume; deleting the
connector deletes its secret.

## Routes

All routes are exact Fetch routes below `/api/mcp-connectors`, registered through
Connection's authenticated fence, so a browser session or an API cookie is
required. Every mutation uses POST because that is inside the documented
GET/HEAD/POST method set for exact Fetch routes.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/mcp-connectors/connectors` |, | `{ connectors, mask, maxConnectors, registryPath }`; each connector carries `status: { state, tools, error, retrying, attempts, nextRetryAt }` |
| POST | `/api/mcp-connectors/connectors` | connector | `201 { connector }` |
| POST | `/api/mcp-connectors/connectors/update?id=<id>` | connector fields (omitted fields keep stored values) | `{ connector }` |
| POST | `/api/mcp-connectors/connectors/toggle?id=<id>` | `{ enabled: boolean }` | `{ connector }` |
| POST | `/api/mcp-connectors/connectors/delete?id=<id>` |, | `{ deleted: true, id }` |

Connector fields: `name` (1-32 of `A-Z a-z 0-9 _ -`, unique; the tool
namespace), `transport` (`stdio` or `streamable-http`), `command`, `args`,
`env`, `cwd` (absolute, leading `~` expands to the Host home), `url`, `headers`,
`enabled`, `toolCallTimeoutMs` (1000-600000, default 60000). Errors answer
`{ error }` with 400 (validation), 404 (unknown id), or 409 (duplicate name /
connector limit).

The routes answer before a connection completes: creating or enabling a
connector returns with state `connecting` and the background supervisor starts
the bridge. The section polls the list route while it is mounted, so the state
advances to `ready` or `error` without a page reload.

## Runtime behavior

- A connector whose initial activation fails is retried with capped exponential
  backoff while it stays enabled (`retryInitialMs` / `retryMaxMs`, defaults
  2000 ms / 300000 ms). The card shows the attempt count and the time of the
  next attempt.
- The bridge wraps every startup failure in a generic "initial connection or
  tool synchronization failed" error; the section shows its whole cause chain
  instead, with the HTTP status when the server answered (`HTTP 429 Too Many
  Requests`, `HTTP 401 Unauthorized`), clipped to 400 characters so an HTML
  error page is not dumped into Settings.
- A 429 waits at least `rateLimitRetryMs` (default 900000 ms) before the next
  attempt. Cloudflare's Workers Free daily request quota answers 429 with error
  1027 on every Worker of the account until 00:00 UTC; the card names it.
- A 401 or 403 stops retrying: the stored sign-in or headers were rejected and
  the same ones will not work on the next try. Reconnect, Authorize or saving
  the connector starts it again. After a server that was already up drops, the bridge owns
  reconnection; its log lines are matched by server name and surface as `error`
  state, and a `giving up` error schedules a fresh activation attempt.
- Saving a changed connector disposes the old bridge fiber before starting the
  new one, because two active forks may not share a server name. Disabling or
  deleting a connector disposes its fiber, which stops the child process or
  closes the HTTP session and unregisters its tools.
- Unloading the plugin (profile reload, bundle disable) disposes every child
  fiber and clears retry timers.

## OAuth for Streamable HTTP servers

A connector with `auth: "oauth"` needs no hand-made headers: the Host runs the
MCP authorization flow itself.

- `POST /api/mcp-connectors/oauth/start?id=<id>` with `{"origin": "<browser origin>"}`
  probes the server's `WWW-Authenticate` challenge, reads
  `/.well-known/oauth-protected-resource`, discovers the authorization server,
  registers this Harness as a public client (RFC 7591, PKCE `S256`, no secret),
  and returns `authorizationUrl` plus the `redirect_uri` it registered. The
  browser opens that URL; the operator signs in there.
- The redirect target is `<origin>/__mcp-connectors/oauth/callback`, served by
  the Host's own web server (outside the Connection API, because a browser
  redirect carries no `dsh-auth` cookie). It validates the `state` value, which
  is what makes the unauthenticated route safe, exchanges the code, and stores
  the client registration and tokens at `$DSH_HOME/mcp-connectors/oauth.json`
  (0700/0600, atomic writes).
- While authorized, the connector's bridge receives
  `Authorization: Bearer <access token>` merged over its stored headers, and a
  refresh timer re-mints the token shortly before expiry and restarts the
  connector. `POST /oauth/disconnect?id=<id>` forgets the tokens.
- A token issued without a refresh token is not "refreshed": the timer wakes at
  its actual expiry, and the restart then shows "Authorization required". A
  far-off expiry (a server that issues 365-day tokens) re-arms the timer in
  steps of at most 2^31-1 ms, because setTimeout fires a longer delay after
  1 ms; that overflow used to restart such a connector several times a second.
  A refresh-and-restart never runs sooner than 30 s after it was scheduled.
- The authorization server must accept the redirect URI. Servers built on
  FastMCP (such as `op.example.com`) validate it
  against an allow-list that by default covers `claude.ai`, `chatgpt.com`,
  `mcp.example.com` and `vertex.example.com`; a server outside that list answers
  `invalid_redirect_uri`, and the Host surfaces that message verbatim.

## GitHub through the person's own sign-in

The image carries the official GitHub MCP server (`github/github-mcp-server`,
pinned in the Dockerfile at `/usr/local/bin/github-mcp-server`). On first start
the plugin adds it once as the connector `github` (stdio, `github-mcp-server
stdio`, `GITHUB_TOOLSETS=context,repos,issues,pull_requests,users,actions`)
with `auth: "github"`. A marker file (`mcp-connectors/github-provisioned`) keeps
a deleted connector deleted.

- `auth: "github"` takes no secret of its own. At each start the Host reads the
  person's GitHub sign-in, the token "Add workspace > Clone from GitHub" uses:
  `GITHUB_TOKEN` / `GH_TOKEN` in the Host environment, else
  `$DSH_HOME/git-workspace/github.json` (written by the dialog's sign-in or by
  the gate, which refreshes GitHub App user tokens before their 8 h expiry). A
  stdio server gets it as `GITHUB_PERSONAL_ACCESS_TOKEN`, an HTTP server as
  `Authorization: Bearer`. The token is never stored in `connectors.json` and
  never sent to the browser; the card shows "Your GitHub sign-in (login)".
- Every `githubWatchMs` (60 s) the Host reads the sign-in again and restarts the
  connector when the token changed, so a refreshed or new sign-in takes effect
  without a redeploy. Not signed in: the card says so and the connector starts
  as soon as a token appears.
- Chats (chat-mode) keep no global tool, except the tools of a connector on the
  GitHub sign-in, opened through `vertexChatTools`. The coordinator, threads
  and code sessions see them like any connector (and `capabilities_discover`
  finds them).
- Artifact pages read through it with `window.claude.use('mcp')`, read tools
  only, once the person allowed it (artifacts/README.md).
- On github.com, `list_issues` (owner, repo, state) is the exact list of a
  repository's issues; prefer it over `search_issues` for status pages.

## Configuration

The bundle's row in `cordis.patch.yml` carries no required config. Optional keys,
read leniently: `retryInitialMs` (20-600000), `retryMaxMs` and
`rateLimitRetryMs` (20-3600000), `githubServer` (path of the GitHub MCP server)
and `githubWatchMs` (20-3600000). The
bundle declares `@deepseek-ai/dsh-mcp-client` as a peer dependency so
dsh-app-boot routes the bare import from this profile link to the Harness
installation's copy; the deployment needs Harness `^0.2.1-rc.5`.

Environment variables: none required by the plugin itself. The child processes
inherit the Harness container environment scrubbed by the bridge, plus the
connector's own `env` map; the HTTP client sends the connector's headers, plus
the bearer token for an authorized OAuth connector.
`DSH_HOME` selects the registry location (`/data` in this deployment, so the
registry is on the `harness-data` volume).

## Deployment wiring

This directory is copied into the image and linked into the Web profile the same
way as `git-workspace`:

- `Dockerfile`: `COPY mcp-connectors /opt/harness/mcp-connectors` plus a readable
  mode for the copied tree.
- `entrypoint.sh`: symlinks `/opt/harness/mcp-connectors` into
  `$DSH_HOME/profiles/web/node_modules/@local/mcp-connectors`, adds the `link:`
  dependency to the profile `package.json`, and appends `@local/mcp-connectors`
  to `dsh.profile.bundles` idempotently.
- `compose.yaml`: no new environment variables are required.

## Test

```sh
node test.mjs
```

The check drives the real route handlers through a stub Cordis context and a
stub MCP bridge (the bridge fork is replaced by a controllable fake). It covers
route registration, the empty registry, stdio and Streamable HTTP creation,
secret masking and sentinel round-trips, validation and error statuses, file and
directory modes, start/restart/disable/delete lifecycle, retry after a failed
activation, bridge log capture, and unload cleanup. It uses `/tmp/mc-home` as
`DSH_HOME` and never touches the live registry.

## Operator decisions

- Which servers to register, and whether each should be enabled. An enabled
  server's tools are available to every session in this deployment, so treat
  the registry as deployment-wide policy rather than per-conversation state.
- The connector name (tool namespace) for each server; renaming changes tool
  names. Two connectors may not share a name.
- For stdio servers: the executable must exist inside the Harness container
  (or be on its `PATH`) and arguments are passed literally, without a shell.
- For Streamable HTTP servers: authentication is either headers the operator
  pastes, or `auth: "oauth"` for a server that advertises an authorization
  server; the latter needs the server to accept the Harness callback URI (see
  the OAuth section).
- Rotating a secret: edit that connector and type the new value; the old value
  is replaced in the registry. OAuth tokens are separate: Disconnect forgets
  them and Authorize re-runs the flow.
