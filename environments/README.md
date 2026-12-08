# Environments

The environment picker of a new session, like the Claude app's: a chip at the
start of the New Session row (before the workspace and the agent preset) with
search, the environments grouped by where they run, "More" past three, and
**New environment**. Installed as `@local/environments` in the Harness Web
profile; not part of the shipped dsh packages.

## What an environment is here

The Claude app's dialog has four tabs, and each has an equivalent here.

| Claude app tab | Here | What it gives a session |
| --- | --- | --- |
| Local | **Server** | Folders on the harness server. The first is the session's folder, the others are listed for the agent. Each has a **Worktree** switch: on (default), git-pr-status gives each session its own branch and worktree; off, the session works in the clone itself. |
| Cloud | **Repositories** | GitHub repositories, cloned under `~/repos/<owner>/<repo>` on first use (git's credential helper, so the same GitHub sign-in as Add workspace) and reused after. Each session gets its own worktree. Network access is shown as not configurable: the server has full network access and dsh's sandbox only confines files. |
| SSH | **SSH runner** | A verified host and remote workspace with session-bound `remote_exec`, `remote_job`, and `remote_files` tools. The ordinary `read`, `write`, `edit`, `glob`, `grep` and `bash` tools run on that host too; other local shell/filesystem tools are blocked to avoid silent local fallback. See `runtime-tools/README.md`. |
| Remote Control | **Mac** | A folder on a computer running Vertex for Mac. The session runs here; its commands and files run on that Mac through `remote_exec`, `remote_job` and `remote_files`, which the Mac app serves over its own signed-in connection. The ordinary `read`, `write`, `edit`, `glob`, `grep` and `bash` tools run on the Mac as well; other local shell/filesystem tools are blocked. See `runtime-tools/README.md`. |

All available kinds have:

- **Environment variables**, in .env format (`KEY=value`, `export`, `#`
  comments, single or double quotes, double-quoted values may span lines).
  `DSH_*` names are refused (they belong to dsh). Every shell command of a
  session in a local environment, and of its subagents and forks, gets them. SSH operations receive these variables on the remote host.
- **Setup script** (bash, run with `-e`): runs once, in the session's folder
  (after git-pr-status has put it in its worktree), just before the first
  answer, with the variables set. SSH setup runs in the remote workspace. Ten minutes at most; child sessions do not rerun setup.

**Default** in the menu is "no environment": the session uses the workspace
picked next to the chip, as before.

## Picking one

1. `POST /api/environments/start {id, repos?}`: `repos` (owner/repo, at most
   20) are the repositories picked with the repository button for this one
   session; they replace the environment's folders, and without `id` they
   start a session in no environment (`environment: null`, nothing to bind).
   Clones use the GitHub sign-in of git-workspace (`GITHUB_TOKEN`/`GH_TOKEN`
   first), so private repositories clone too. Then it clones missing repositories, checks
   that the folders exist, makes the first folder a workspace and answers its
   id.
2. The client opens a blank session in that workspace (dsh's own
   `uiWorkspace.openWorkspace`, which reuses a blank one) and binds it:
   `POST /api/environments/bind {sessionId, id}`. With Worktree off it also
   tells git-pr-status `{mode: "none"}` for that session.
3. The last pick is remembered per browser: a new blank session in the same
   first folder gets the same environment again.

A session's environment is fixed once its first turn has started (409); only a move (below) changes it later.
SSH destination, variables and setup are snapshotted at bind time. Editing or deleting
the environment never retargets an existing remote session. Starting SSH preflights
the remote host, then uses a local control folder for chat bookkeeping; files are
not mirrored locally.

## Where a workspace runs, in the sidebar

Each workspace row in the sidebar carries a mark of where its sessions run,
right after its name: a cloud for the harness server, a terminal for SSH, and
a computer for a Mac folder. The client matches a workspace's path against the
environments' `controlPath`, never its title, and writes CSS rules on dsh's
row keys (`workspace:<id>`), as chat-mode does. A control folder that the last
`/api/environments/state` answer did not list gets no mark until the next
answer, which a new workspace triggers within 5 s.

## Moving a started session (cloud ⇄ Mac)

A session that already started can continue in another place: from the
harness server ("the cloud") to a folder on a Mac running Vertex for Mac, and
back. It stays the same session (history, model, preset, connectors, logs);
what moves is the folder its tools act on. Web: Cmd+K, **Move this chat to a
Mac or the cloud**. Apps: the session title menu, **Move to a Mac or the
Cloud…**.

- A git folder carries its branch and HEAD, the commits the remote may not have
  (a git bundle; the whole history of HEAD when the destination cannot fetch the
  remote), staged and unstaged changes (binary patches) and new files git does
  not ignore. Ignored files (dependencies, build output, most logs) stay behind.
  Any other folder carries its files.
- To a Mac: the folder picked (default `~/Vertex/<repo>`, or a folder the Mac
  suggests with the same name) is cloned when missing or empty, or must be a
  clean clone of the same repository; its branch is checked out at the moved
  commit (refused if that branch has commits the session does not have).
- To the cloud: a GitHub repository goes to its clone under `~/repos/<owner>/<repo>`,
  in the worktree that already has the branch or a new one in
  `.agents/worktrees/` (git-pr-status's pool, and its record follows); anything
  else gets a folder of its own under `~/moved/`.
- Only once the destination has everything is the old folder cleaned: its
  changes go into a `git stash` named "Vertex: moved to …". Nothing is deleted.
- The session's binding is rewritten (a Mac environment, or none in the cloud),
  its working directory moves, and its next model step gets a note saying where
  it now works and what was and was not copied.

Every step runs through the runtime-tools worker protocol (`exec`, ranged
`read`, `write`, 4 MiB at a time, at most 512 MiB packed), so nothing new is
needed on the Mac. A session that is answering, a sub-agent, or an SSH session
is not moved.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/environments/move?sessionId=` | | `{from, refusal, cloud, devices: [{id, name, online, home, suggested, folders}], move}` |
| `POST /api/environments/move` | `{sessionId, to: 'cloud'}` or `{sessionId, to: {deviceId, root?}}` | `{moved, binding, cwd}`, or `{move: {state: 'running', step, copied, size}}` when it takes more than a few seconds (then read GET until `move.state` is `done` or `failed`) |

Tests: `node environments/move.test.mjs` (the scripts between two runners: git,
plain folders, refusals, offline destinations, the cloud worktree pool) and
`node environments/move.service.test.mjs` (the route: cloud → Mac → cloud with a
device hub that runs the real worker).

## How the variables reach the shell

dsh runs each shell command as `bash -c`. The image sets
`BASH_ENV=/opt/harness/environments/bash-env.sh` (the gate passes it to every
dsh), and this bundle registers a dsh `shellEnv` contributor that gives a bound
session's shell calls `DSH_ENVIRONMENT` (its name) and `DSH_ENVIRONMENT_FILE`
(its export file). `bash-env.sh` sources that file; without one it does
nothing. The export file is generated from the .env text with every value
single-quoted, so nothing in a value is expanded or run.

The model gets one context note on the first step: the environment's name,
its folders, the variable *names* (never values) and, when there is a setup
script, how it went (with the end of its output when it failed).

## Tools in the agent's shell

The image has Node 24 with npm, npx, pnpm and yarn (corepack, fetched on first
use at the version a project's `packageManager` names), python3 with venv, a
C/C++ toolchain, git, gh, jq and ripgrep.

Standard mode runs commands in dsh's file sandbox (`workspace-write`): a command
may write under its workspace and a temp area only. `profile-setup.sh` adds the
person's `~/.local` and `~/.cache` as writable roots (a `sandbox-policy` row in
the profile patch, written once), and `user-tools.sh`, sourced by `bash-env.sh`
before the environment file and by `/etc/bash.bashrc` for terminals, points
installers there: npm's global prefix and cache, `GOPATH`/`GOBIN`, `CARGO_HOME`
and `RUSTUP_HOME`, with `~/.local/bin` first on PATH. So `npm install -g`, a Go
or Rust toolchain, mise, uv and pnpm work for an unprivileged agent; anywhere
else outside the workspace is still denied. An environment's own variables come
after and win. Both roots must exist when dsh starts (profile-setup.sh creates
them): a person who deletes one gets every command refused until the next start.

There is no Docker in the harness container, and no Docker socket: Docker
would make any person's agent root on the host. Code that needs Docker runs in an
SSH environment on a dev box that has it (for example a Coder workspace): add the box once as an SSH environment and the agent's
`bash`, files and terminal run there.

## Sandboxed sessions

The **Sandboxed** switch at the top of the picker's menu makes the next pick
start the session in a container of its own, made for it and deleted when the
session is archived. It is shown when there is somewhere to make one:

| Picked | The sandbox | Needs |
| --- | --- | --- |
| **Default** or a **Repositories** environment | A Coder workspace of its own (`sbx-<key>`, template harness-devbox, Docker inside), reached as an SSH session. The repositories are cloned in `/home/coder/workspace`; with one, the session starts in its clone. git can push from there (the harness's GitHub sign-in is put in git's credential store of that workspace). | The Coder dev box plugin, active (it registers `manage('coder').sandbox(...)`) |
| A **Mac** folder | A Docker container on that Mac (`vertex-sbx-<key>`, image `VERTEX_SANDBOX_IMAGE`, default `node:22-bookworm`, 4 GB, 2 CPUs) that sees only that folder, mounted at the same path. Files are read and written by Vertex for Mac in the folder; every command runs in the container (`runtime-tools/sandbox.js`). | Docker Desktop running on the Mac |

Server folders and SSH runners cannot be sandboxed (their rows are greyed out
while the switch is on). The switch is remembered per browser.

How it runs:

1. `POST start {sandbox: true, id?, repos?}` makes a hidden environment with
   `sandbox: {key, via, state: "creating", step}` and starts making the
   container in the background; it answers at once.
2. The client asks `POST start {sandbox: {key}}` every 2 s, showing `step`,
   until `state` is `ready` (then the answer is the usual start answer: control
   folder, workspace) or `failed` (with `error`). A Coder workspace takes about
   two minutes, a Mac container a few seconds (the first one pulls the image).
3. The session is bound to it like any environment; a sandbox belongs to one
   session (a second bind is refused), and its child sessions inherit it.
4. Archiving the session (dsh's `workspace/session-archived`) deletes the
   container or workspace. Its folder on a Mac stays.
5. Unarchiving it (`workspace/session-unarchiving`) makes it again at once, in
   the background, under a new key and in the same environment record: a new
   Coder workspace with the repositories cloned again (the session's branch is
   checked out from GitHub when it was pushed, made again from its base branch
   when not; unpushed work is lost), or a new container on the Mac over the
   folder that was kept, so its files are as they were. The setup script runs
   again, and the model's next step gets a note on what came back. A command
   sent meanwhile waits for it; a session unarchived without the event (before
   this existed) gets it at its next command. A failed try (the
   `CODER_MAX_SANDBOXES` limit, say) is told to the session and tried again
   after 5 minutes.

A sweep every 10 minutes (and 30 s after a start) deletes sandboxes no
session was bound to within an hour, ones whose making failed or was cut by a
restart, and retries deletes that could not reach their Mac or Coder. At most
12 sandboxes live at once (the Coder plugin also allows at most
`CODER_MAX_SANDBOXES`, default 4, workspaces per person). Sandboxes are not
counted in the limit of 100 environments, cannot be edited, deleted or moved
(`move` refuses a sandboxed session), and are left out of `state` and of
`vertexEnvironments.list()`.

The model's first-step note says the session is sandboxed (and, on a Mac,
that commands run in a Linux container while files are the Mac folder's). The
terminal pane is not available in a sandboxed Mac session yet (it would open
on the Mac itself, outside the container).

## Hosts, for sessions started by code (project threads)

The `vertexEnvironments` service also answers where a new session can run and gets that place
ready before the session exists (project-threads' `start_thread` host):

- `hosts()`: `[{id: 'cloud'}, {id: 'sandbox'} (when a plugin makes sandboxes), {id, kind: 'device', name, online, home, folders}]`.
- `prepareHost({sessionId, host, repo?, root?, title?})`: `host` is `cloud`, `sandbox` or a
  computer (id, or name, case and part of it accepted). Answers `{host, workspaceId, path, bind}`;
  make the session in `workspaceId`, after `bind(sessionId)`. On a computer, `root` (absolute or
  `~/`) is the folder; with a repository it defaults to `~/Vertex` and the clone and the
  session's worktree are made at its first message. An offline computer is refused.
- `placeOf(sessionId)`: `{kind: cloud | sandbox | device | ssh, name, deviceId?, path?}` from the binding alone.
- `move(body)` and `moveState(sessionId)`: the move below, for code.

## Environments a plugin keeps

A plugin can keep an SSH environment for each person, such as the Coder dev
box. Through the `vertexEnvironments` service it calls
`manage('<plugin id>', { label })` and gets:

- `upsert({ key, name, ssh })`: makes the environment, or updates it when the
  same `key` comes back. It is a normal SSH environment marked `managed`.
- `prepare(fn)`: `fn(view)` runs each time a session starts in one of its
  environments, before the preflight. It can start the machine and return
  `{ ssh }` to update the connection (a new host or port). If it throws, the
  start fails with its message; if the plugin is off, the start says so.
  The web picker starts it with `defer: true`: the session is bound at once
  and `fn` runs before its first command or file action instead
  (`readyForSession`, once per environment at a time, again after 10 minutes),
  so picking the Coder dev box waits for nothing. A "still starting" answer
  is asked again, for up to 15 minutes.
  When the same plugin also registered `sandbox(...)`, a session started in
  its environment does not share that machine: when its first message is sent,
  it gets a workspace of its own (a sandbox made from the environment, with its
  setup script and variables), and the first answer waits until it is made
  (up to 20 minutes). The session is bound to it from the start, so archiving
  the session deletes it; if it cannot be made, the agent is told to say so and
  run nothing. Picking the environment never starts the shared machine then.
- `remove(key)` and `list()`.
- `sandbox({ create, remove })`: makes this plugin the place where sandboxed
  sessions run (see above). `create({ key, name, onStep })` makes the
  container for one session and answers `{ ssh, workspace? }` once it can be
  reached (it may take minutes; `onStep(text)` shows progress in the picker);
  `remove({ key })` deletes it. Both are called in the background.

The person can rename the environment and edit its setup script and variables;
its kind and SSH destination belong to the plugin, and the API refuses changes
to them.

## HTTP API

Everything is behind dsh's own auth (the dsh cookie the gate sets).

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/environments/state` | | `{environments: Environment[], sandboxes, options, recentRepos: [{repo, branch, at}], defaultModes: ['folder', 'git']}` |
| `POST /api/environments/act` | `{action: 'create', environment}` | `{environment}` |
| | `{action: 'update', id, environment}` (partial) | `{environment}` |
| | `{action: 'delete', id}` | `{deleted}` |
| `POST /api/environments/start` | `{id, repos?, git?, sessionId?, sandbox?, title?}` | `{environment, workspaceId, path, worktree, cloned, git?: {repo, branch, newBranch, path}}` |
| `POST /api/environments/bind` | `{sessionId, id, git?, title?}` (`id: null` unbinds) | `{binding}` (`binding.git: {repo, branch, newBranch, path, workBranch}` with a Git source); `{binding: null, git}` for `id: null` with `git` |
| `GET /api/environments/session?sessionId=` | | `{binding}` or `{binding: null}` |

Errors answer `{error}` with 400 (bad input), 409 (session already started)
or 500.

`Environment`: `id`, `name`, `kind` (`server | repos | ssh`), `folders`
(`{path, worktree}`, server), `repos` (`owner/name`, repos), `env` (.env
text), `envNames`, `setup`, `ssh` (`{host,user,port,root,identityFile?}`), `createdAt`, `updatedAt`, `lastUsedAt`,
`modes`: what a new session can start from there, `["folder", "git"]`, or
`["git"]` for the Coder dev box (managed), sandboxes and Repositories
environments, where no folder persists.

## Git source: a repository and a branch, wherever the session runs

`git: {repo: "owner/name", branch?, newBranch?}` on start and bind
(`newBranch` true by default; no `branch` means the repository's default
branch). Every pick goes to the top of `recentRepos` (8, one per repository).

- **Cloud, Default and server folders**: the clone `~/repos/<owner>/<name>`
  (cloned, or fetched), the branch checked against origin, and the
  git-pr-status choice set server side: `{mode: 'new', base: branch}` (a new
  `harness/<first words>-<hex>` worktree branch at the first message) or
  `{mode: 'existing', branch}`. With `sessionId` (bind, or start) it is set for
  that session; without one, for the next new session in that clone within 30
  minutes.
- **A Mac, an SSH runner, a managed SSH environment without sandboxes**: the
  repository is cloned on that machine in `<root>/vertex-repos/<owner>/<name>`
  (`<root>` is the environment's folder; an existing clone of the same
  repository is reused and fetched; a folder there that is something else is
  refused). That clone stays on its default branch; start clones it and checks
  the branch. Bind gives the session a worktree of its own,
  `<root>/vertex-worktrees/<owner>/<name>/<session id>`, on `branch` (a
  worktree already holding that branch is reused), or with `newBranch` on
  `vertex/<slug of title, else the session's short id>` made from it (`-2`,
  `-3` when taken), and binds the session with that folder as its root. A
  bind again with another pick replaces the session's previous worktree when
  it is clean (its empty `vertex/*` branch is deleted). A start with `git`
  answers a `pick` token and leaves the pick for the bind of that environment
  that sends it back (`bind {pick}`, 30 minutes); a bind with `git` needs
  none, and a start without `git` drops what was left.
- **The Coder dev box**: nothing is made at the pick; bind keeps the pick and
  the session's own workspace clones it at the first message, on its branch or
  a new `vertex/<title or id>` branch.
- **Sandboxed** (`start {sandbox: true, git}`): Coder clones it in
  `/home/coder/workspace/<name>`; a Mac keeps the shared clone in
  `<folder>/vertex-repos/<owner>/<name>` and copies it into a clone of the
  sandbox's own, `<folder>/vertex-worktrees/<owner>/<name>/<sandbox key>`,
  the only folder the container sees. A bind with the same repository is
  accepted (the `git` is ignored); another repository is refused. The branch is checked out, or `vertex/<title or sandbox key>` made
  from it. `start {sandbox: {key}}` carries `sandbox.git`.

`repos: [...]` keeps working unchanged.

`binding`: `envId`, `name`, `kind`, `started`, `setup` (`null`, or `{status:
pending | running | done | failed, exitCode, output}`).

`options`: `workspaces` (`{id, title, path}`), `reposRoot`, `home`, `kinds`
(`{kind, available, reason?}` for `server`, `repos`, `ssh`, `remote`).

## What it needs of runtime-tools

The bundle imports no file of another folder. It checks SSH and Mac runners
with the kit (`@local/vertex-kit/runners`), and runs commands on them (the check
of a runner, a clone or setup script there, a sandbox, a move) through the
`vertexRuntime` service of runtime-tools (`runners`, see
`runtime-tools/README.md`), looked up at each use: runtime-tools starts after
this bundle, since it needs `vertexEnvironments`. Without runtime-tools, server
folders and repositories work as before; SSH, Mac and sandboxed environments
are offered as unavailable, and starting one says which bundle to enable.

## Storage

`$DSH_HOME/environments/environments.json` (file 0600, directory 0700, atomic
writes): environments and session bindings. One export file per environment
in `$DSH_HOME/environments/env/<id>.sh` (0600). One per person, like the rest
of their dsh; the person's own Linux user is the only one who can read them.

## Tests

`node environments/test.mjs`: .env parsing, quoting through a real bash,
checks, the context note. `node environments/places.test.mjs`: the sidebar
marks (cloud, SSH, Mac folder). End to end it was checked in a local dsh with a
fake model that runs `echo $FOO` through the bash tool.
