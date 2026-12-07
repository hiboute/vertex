# Runners & previews

`@local/runtime-tools` adds environment preflight, bounded jobs, SSH command/file
tools and isolated app previews. The authenticated page uses each session's
selected environment and current working directory.

## SSH environments

Create an SSH environment in the new-session picker with a host, user, port and
an existing absolute remote workspace. An optional identity field names a file
on the harness server; it never accepts or returns private key material. Install
the host's verified public key in that user's `$HOME/.ssh/known_hosts` first
(the passwd home's `~/.ssh/known_hosts` is read too, after it). The
connection uses `BatchMode=yes`, `StrictHostKeyChecking=yes`, no user SSH config,
and bounded connection/keepalive timeouts. No arbitrary SSH options, passwords,
ProxyCommand or automatic host-key enrollment are accepted.

The remote machine needs Python 3.8+ and Bash. A constant Python worker receives
JSON on stdin; workspace paths, command text and file bytes are not interpolated
into SSH's command line. The local tests exercise the same worker.

Selecting SSH creates a local **control folder** for chat bookkeeping. Actual
commands and files use:

| Tool | Behavior |
| --- | --- |
| `remote_exec` | Start a bounded command in the remote workspace; return its job id and initial output. |
| `remote_job` | Read or request cancellation of a job belonging to this session. |
| `remote_files` | Read, write, list or obtain an authenticated download link inside the remote workspace. |

The ordinary `read`, `write`, `edit`, `glob`, `grep` and `bash` tools run on
the remote host as well (`routed.js`): a `tools/execute` listener performs them
through the same worker operations and returns values shaped like each tool's
own output, so their rendering and cards are unchanged. Relative paths resolve
against the remote workspace, and a path under the local control folder maps to
the same place there. `glob` and `grep` use `rg` when the host has it, else
`find` and `grep -E`. The session's Files panel lists and opens the remote workspace the same
way (`surfaces.js` overrides dsh's `workspaceFiles` methods for remote-bound
sessions, see below; there is no live watching, so use the panel's reload). The terminal
pane opens there too (`pty.js`): in a Mac session, Vertex for Mac runs the
user's login shell on a pseudo-terminal in the session folder (`pty` operation,
output as `output` events with base64 bytes; keystrokes, resizes and signals as
short `pty.input`, `pty.resize` and `pty.signal` operations; `cancel` hangs it
up). In an SSH session the local terminal runs `ssh -tt` into the workspace with
the same hardened options. Neither ever opens a shell on the harness server.
PowerShell, `read_image`, `apply_patch`, persistent
terminals, working-directory switching and plugin installation stay denied in
SSH-bound sessions, including inherited child bindings, to avoid accidental
local fallback. Browser/model/MCP services remain
on their configured hosts. This does not replace dsh's global filesystem
provider or move the model process remotely.

SSH bindings freeze their destination, variables and setup script. Editing or
deleting an environment does not retarget an existing session. Setup runs once
on the remote host and follows turn cancellation. Children inherit the binding
without rerunning setup. A malformed environment store fails closed.

Shell commands run with the remote account's normal privileges: this is not a
remote shell sandbox. File operations additionally resolve paths and symlinks
inside the workspace. Remote Git worktrees are not created automatically; use
separate remote workspaces for independent concurrent edits. Local commands and
previews follow the session's current worktree.

### Files panel and terminal on another dsh version

dsh has no public seam for a per-session Files panel or terminal (0.2.2-rc.5
and 0.2.3-alpha.4 both use the process-wide filesystem and subprocess
providers; upstream's experimental Environment bundle leaves the file tree and
terminals on the local machine too). `surfaces.js` therefore replaces methods
on the live `workspaceFiles` and `terminalController` instances, and binds only
to the shape it was tested with (`FILES_SURFACE`, `TERMINAL_SURFACE`): the
method names and parameter counts, and for the terminal the call path from the
Remote entry points (`create`, `openForAgent`) through `allocate` to the
`spawn` it replaces, which takes its subprocess provider from the agent's
context; no other method may start a terminal process. After binding it checks
that the service object dsh hands out reaches the replaced methods.

On any difference the surface is refused, never bound in part:

- its Remote entry points answer a Mac or SSH session with the reason
  (`workspace-file/unavailable` or `terminal/unavailable`), so the Files panel
  or terminal pane shows it and nothing opens on this server; server sessions
  keep dsh's own panel and terminal;
- the reason goes to stderr, dsh's log and an `[audit]` line, to `surfaces`
  of `GET /api/runtime-tools/state` and `/devices`, to an Inbox item, and to an
  alert on the Runners & previews page.

A service dsh never provides is reported as `missing` 60 s after start.
`tests/surfaces-runtime.test.mjs` checks both surfaces in a real dsh host with a
stand-in Mac: run it with `VERTEX_TEST_MODULES` pointing at each dsh version
before a bump, and with `VERTEX_TEST_SURFACES_CHANGED=terminal` against a copy
whose terminal controller was edited, for the refusal. `engines.dsh` lists the
versions checked.

dsh 0.2.3-alpha.4 can also compose upstream's experimental Environment bundle,
whose `toolEnvironments` service selects a host for a session's tool calls.
`seams` of the state route says whether `environments` and `toolEnvironments`
are present. A Mac or SSH session that also selects such a host would split its
tool calls between two machines, so every tool call of that session is refused
with `runtime/host-conflict` and nothing runs; server sessions keep upstream's
routing. `VERTEX_TEST_UPSTREAM_ENVIRONMENT=1` runs the host test with that
bundle composed.

## Mac runners (Vertex for Mac)

A **Mac** environment runs a session's commands and files on a computer that
runs Vertex for Mac, with no harness, Node.js or open port on that computer.
The session itself (model, history, browser, MCP connectors) stays on this
host; `remote_exec`, `remote_job`, `remote_files` and the ordinary `read`,
`write`, `edit`, `glob`, `grep` and `bash` act on the Mac, and the other local
shell/filesystem tools are blocked as for SSH.

The Mac app, signed in to this harness like any client, long-polls
`POST /api/runtime-tools/device/poll` with `{device:{id,name,roots,platform}}`
and receives operations of the worker protocol (`preflight`, `read`, `write`,
`list`, `cancel`, `exec`, each with the session's workspace as `root`). It runs
them natively and posts their events (`started`, `stdout`, `stderr`, then one
`result` or `error`) to `POST /api/runtime-tools/device/events`
`{deviceId, events:[{op, event}]}`. `GET /api/runtime-tools/devices` lists the
devices this dsh has seen, with `online` (polled within 45 s).

In the new-session picker, **This Mac** lists each Mac; choosing one asks for a
folder (suggestions come from the Mac's `folders`, such as its git
repositories), and `POST /api/environments/act {action:"device", device:{id,name,root}}`
finds or creates the environment for that Mac and folder before the session
starts in it. No Settings step is needed on the Mac.

`devices.js` holds the hub: delivery is at most once, an operation the device
never confirms ends as an error that jobs record as **uncertain**, and an
offline device fails at once with a message telling the user to open Vertex.
The Mac app refuses a `root` that is a system location (`/`, `/System`, `/Library`, `/usr`, ...) and
resolves paths and symlinks inside that root, like worker.py. App previews are
not available for Mac sessions yet.

### Sandboxed Mac sessions

A Mac runner may carry `sandbox: {container}` (a sandboxed session,
environments/README.md). Then every `exec` sent to the Mac is a fixed bash
wrapper (`sandbox.js`) that runs the command with `docker exec` in that
container, in the same folder (mounted at the same path), with the job's
variables passed by name. It starts the container again if the Mac restarted,
and a cancel reaches the command inside: the wrapper traps the Mac runner's
SIGTERM and kills the command's process group in the container. File
operations (read, write, stat, list) run in the container too, as execs that
start worker.py there (request in environment variables, a large write in
pieces, a large read in windows): the Mac app never opens a path a process of
the sandbox could swap for a symlink to the rest of the Mac. Preflight looks
for the tools inside the container. The image needs python3. Vertex for Mac needs
nothing new; the Mac needs Docker. The terminal pane is refused in these
sessions. `sandbox.test.mjs` runs the scripts against a real Docker daemon when
one answers.

## Jobs and preflight

Local jobs inherit a minimal environment without harness service credentials,
plus explicitly configured environment variables. Remote commands inherit the
SSH account's environment. Stdout/stderr are bounded; files are limited to 4 MiB.
The worker manages process groups. Cancellation sends a workspace-scoped marker
over a separate connection, then escalates SIGTERM to SIGKILL; disconnecting an
SSH client alone is never treated as confirmed cancellation.

There are at most 12 active jobs, 100 retained records, and 64,000 retained output
characters per job. Metadata and completed output are stored atomically at
`$DSH_HOME/runtime-tools/jobs.json` (0600). An unfinished job found after restart
is **uncertain**. Verify external effects before retrying; stopping work does
not undo completed effects.

Preflight checks the runner's workspace, requested executables and Git state.
Requested connectors are checked for registered tools; their live health stays
**unknown** until a read-only call verifies it. A model check inspects the
configured catalog without making an inference request. Missing prerequisites
have actionable messages, and unknown state is not reported as ready.

## App previews

Start from a session with a command and an unused port (1024–65535). The command
receives `PORT`, `HOST=127.0.0.1` and
`VERTEX_PREVIEW_BASE=/__preview/<id>/`. For example:

```sh
npm run dev -- --host "$HOST" --port "$PORT" --base "$VERTEX_PREVIEW_BASE"
```

SSH previews add an explicit loopback-only SSH forwarding. The host admits four
previews, waits up to 15 seconds for readiness, and retains failures/logs. Stop
cancels the command and closes its tunnel. Preview links do not survive runtime
restarts.

The first authenticated `/__preview/<id>/` navigation verifies the live owned
preview and redirects to a short-lived bearer URL
`/__preview/<id>~<capability>/`. The root gate stores the bearer scope, owner,
process generation and dsh credential in memory. Subsequent sandboxed assets
use this preview-only capability because opaque-origin iframes do not send the
harness's SameSite=Lax cookies. Each request revalidates the owner's access and
current process generation. Expiry (30 minutes), owner revocation, process
restart or a stopped preview invalidates access; reopen from the harness to
obtain a fresh link. Treat the bearer URL as private. It grants access only to
that app preview, never the harness API.

The proxy uses only stored live loopback ports, refuses traversal/external
redirects, bounds requests/responses, and strips auth/cookie/forwarding headers
and Set-Cookie. CSP and iframe sandbox omit `allow-same-origin`; preview scripts
cannot access harness DOM/cookies. CSP confines ordinary scripts/styles/images,
fetches and forms to the scoped preview path. Referrers are suppressed. Like any
bearer URL, preview code can see its own URL; this is a scoped access mechanism,
not a promise that hostile app code cannot disclose its own preview content.

HTML root-relative resources and ordinary fetch/XHR calls are rebased. Use
relative URLs or configure the app's base path; framework/module routing is not
universally transparent. This first version supports GET, HEAD, POST and their
CORS preflights. WebSocket hot reload, service workers, localStorage and app
login cookies are unavailable in the opaque sandbox. It is an isolated app
preview, not a faithful production authentication environment.

## API and integration

All dsh routes use the normal authenticated connection fence:

| Route | Input / result |
| --- | --- |
| `GET /api/runtime-tools/state` | Safe environment summaries, sessions, jobs, previews, checks and attention items. Values/setup scripts are omitted. |
| `POST /api/runtime-tools/act` | `preflight`, `run`, `cancel`, `files`, `preview.start`, `preview.stop`. |
| `GET /api/runtime-tools/log?id=` | Job state and retained output. |
| `GET /api/runtime-tools/download?sessionId=&path=` | Workspace-bounded attachment, at most 4 MiB. |
| `/api/runtime-tools/preview?id=&path=` | Fixed target proxy used by the root gate. |

`preflight` accepts environmentId or sessionId, optional tools/connectors and
model `{provider,model}`. `run` accepts sessionId, command and timeoutMs
(100–3600000). `files` accepts sessionId, operation (`read|write|list|download`),
path, and content/base64 for writes. Preview start accepts sessionId, command,
port and optional timeoutMs. Cancel/preview stop accept id.

`ctx.vertexRuntime` exposes `state()`, `act(input)`, `preflight(input)`,
`executeForSession(sessionId,{command,timeoutMs,signal}) -> {job,done}`,
`readFileForSession(sessionId,path) -> {base64,size,path}`, and
`bindSession(sessionId,environmentId)`, and `runners`, what the environments
bundle runs through this one instead of importing its files: `runners.start(runner,
request, options)` (one worker operation, with this dsh's device hub),
`runners.hub` (the Macs that poll) and `runners.sandbox` (the Mac sandbox
scripts). The runner checks (`checkSsh`, `checkDevice`, `oneRowPerMac`) are the
kit's (`@local/vertex-kit/runners`). `ctx.vertexEnvironments` provides lookup
and coherent runtime resolution. Optional
`vertexCapabilities.assertToolAllowed` is enforced on programmatic command,
file and preview paths. Environment setup scripts also check the policy.

Deployment copies this directory beside environments/, registers the
`@local/runtime-tools` bundle, and wires `createRuntimeGate` in gate.mjs:

- Options: `cookieForDsh`, `resolveDshForUser(user)` (revalidate immutable user
  identity/access and return the current `{port,generation}`), optional
  fetchImpl/now/ttlMs for tests.
- Before ordinary login: `handleCapability(req,res) -> boolean`.
- After native login/dsh resolution:
  `handle(req,res,{user,dsh,origin}) -> boolean`.
- Both dsh values must carry the same stable process generation that changes
  on every restart; a port alone is not a generation.

No new global secrets or environment variables are required.

## Verification

```sh
node environments/test.mjs
node runtime-tools/test.mjs
VERTEX_TEST_NODE_PATH=/path/to/node_modules node runtime-tools/client.test.mjs
```

The Chromium test needs esbuild, playwright, react, react-dom and Chrome
(`CHROME_BIN`, default /usr/bin/chromium). It performs preflight, runs a command,
starts/views a real app server, verifies sandbox isolation and phone-width
layout, and stops the preview. Core tests exercise real processes/files, fake
SSH transport, OpenSSH tunnel config, cancellation, recovery, concurrent
admission, path escapes, capability policy and gate scope. A production SSH
host still needs operator configuration before live remote validation.
