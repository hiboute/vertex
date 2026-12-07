# Project knowledge

`@local/project-memory` adds **Project knowledge** to the sidebar: a project's
cited decisions, evidence library, current brief, and portable task packages.
It uses the signed-in person's dsh profile and does not share another user's
files or notes.

## Projects, like the Claude apps

The sidebar's **Projects** page lists the person's projects as cards (an icon
tile, the name, the description, when it was last active, its chats and
files; a list on a phone) with **New project**. A project is the same object
as a project of the Knowledge page, with more to it:

- **New project** asks for a name, an optional description, an icon (one
  emoji, or the first letter) and tile colour, and optional instructions. It
  makes a folder of its own, `~/projects/<name>` (`-2`, `-3` when taken), and
  adds it as a dsh workspace, so its chats are grouped in the sidebar like any
  workspace's. A repository becomes a project from the Knowledge page, as
  before, and shows on the Projects page too.
- **Instructions** (up to 12,000 characters) are the person's own words:
  every chat of the project gets them on its first turn, as a cited message
  ("follow them in this chat as their own words").
- **Files** are uploaded from the project page (8 MiB each; text, Markdown,
  CSV, JSON, code, HTML, PDF through `pdftotext`). They are kept like evidence
  artifacts (`kind: "knowledge"`, immutable blob, SHA-256) with their text
  extracted once. A file whose text the model can read is given to every chat
  of the project on its first turn, each in a `<project_file name=...>` block;
  its checkbox takes it out. Pictures and other binaries are kept, not given.
  A file added again under the same name becomes its new version; the model
  reads the newest. A file imported with its bytes in a package is read again.
  The whole set gets 80,000 characters (`PROJECT_FILES_CHARS`); past that the
  files that match the first message are given first and the others are only
  named, and the model reads them with `project_memory` action `read_file`
  (`name`, `offset`; 40,000 characters a call). A file that looks like it
  holds a credential is refused.
- Instructions and files are given once per chat (again after a compaction
  or a restart), so a long chat does not pay for them on every turn. The
  80,000 characters are the chat's, over all its turns: a file named on the
  first turn is not given later on top of the others.
- The folder New project makes holds a `.vertex-project` file: it stays a
  project of its own even when the home folder is a git repository.
- The project page has a composer: **New chat** opens a chat in the
  project's workspace with the message ready to send. Below it, the project's
  chats, newest first; on the right, Instructions, Files with how much of
  their room is used, and the count of memories with a link to Knowledge.
- **Delete project** (a card's ⋯ menu, the project page's menu, project
  settings > Advanced; `window.__vxDeleteProject(projectId)`), as the Claude
  app's: a dialog says what goes (instructions, files, memories, the project
  chat, its scheduled tasks and settings) and asks what happens to its chats
  and threads (kept as ordinary chats by default, or archived). Its folder
  stays unless "Also delete its folder" is ticked, offered only for a folder
  the harness made under ~/projects. The project's name is typed to confirm;
  "Archive instead" keeps everything.

Routes for the apps (the iOS Projects and Artifacts tabs):

| Route | Result |
| --- | --- |
| `GET /api/project-memory/projects` | `{filesBudget, projects: [{id, name, description, icon, color, instructions, root, git, owned, workspaceId, chatCount, sessionCount, fileCount, memoryCount, artifactCount, lastActiveAt, createdAt, updatedAt, revision}]}`, last active first. `chatCount` counts sessions with the Chat mode preset (`chat`), `sessionCount` every session in the project; the overview marks each of its `chats` with `chat: true/false` |
| `GET /api/project-memory/files?projectId=` | `{files: [{id, revision, projectId, projectName, title, kind, mime, filename, size, characters, inContext, readable, excerpt, updatedAt, versionId, available, downloadUrl}]}`, every project without `projectId`, newest first |
| `POST /api/project-memory/act` `project.new` | `{name, description?, icon?, color?, instructions?}`: `{project, workspaceId}` |
| `project.update` | also `description`, `icon`, `color` (one of 8 tile colours), `instructions` |
| `project.remove` | `{projectId, revision, chats?: 'keep' \| 'archive', folder?: true}`: `{deleted, root, folderDeleted, chats, archived, failed}`. The project chat is always archived; `projectThreads.forget` and `projectSettings.forget` drop its threads, scheduled tasks and settings; `folder` only for an owned folder (409 otherwise) and archives its chats first |
| `knowledge.upload` | `{projectId, file: {name, mime?, data (base64)}, title?}`: `{artifact}` |
| `knowledge.context` | `{projectId, id, revision, inContext}` |
| `session.link` | `{projectId, sessionId}`: `{linked}`. A session started from the project in a folder of its own (a Coder sandbox) is listed in the overview (`code: true, linked: true`) and counted, and gets the project's instructions, files and memories as if it ran in the project's folder. Removing the project drops its links |
| `session.unlink` | `{sessionId}`: `{unlinked}` |

## Memory that carries into the next session

Add a repository or folder. Git identity comes from the canonical common Git
directory, so linked worktrees share a notebook; unrelated clones and non-Git
folders remain separate projects.

Record a decision, constraint, procedure, open question, or lesson, with a
source. A source is a session, an HTTP(S) URL, a project-relative file, or an
explicit note. New proposals wait for review. Accept, pin, correct, reverify,
and remove are available on every memory card. Corrections clear the previous
verification and return the note to review.

- File sources are fingerprinted when accepted. A changed or unavailable file
  makes the memory stale.
- An expiry date asks for reverification after that date.
- Optional revision binding makes any Git HEAD change require reverification.
- An accepted memory nobody confirmed for 60 days (a setting of each project,
  on its Overview; "Never" turns it off) is put up for review with "Still
  true", "Edit" and "Remove". It is the same stale state as the reasons
  above, with one difference: age alone does not hide the memory from the
  model. It is still retrieved, and its entry says "Possibly out of date: last
  confirmed on (date). Do not state it as fact". "Still true" is `memory.verify`.
- Only accepted, non-stale memories enter agent context. Open questions remain
  in the brief but are not supplied as established facts.
- Pinned memories are considered even without matching query terms.

The `agent/pre-step` hook uses the same `decision.messages` extension as the
existing environments bundle, verified against dsh **0.2.1-rc.5**. On the first
step of each turn it selects at most 12 notes (8 by default), caps each note at
2,000 characters and their combined text at 9,000 characters, and appends a
cited snapshot. Source files are read only for fingerprints; their contents
are never automatically copied into the model request. Retrieval checks file
and revision state in the session's active worktree.

`project_memory` is the model-facing tool. `recall` searches accepted notes in
the caller's current project; `propose` records a cited candidate for review.
The tool resolves project identity from the execution's working directory,
cannot select another project by ID, and has no accept or remove action.
Acceptance through the authenticated UI/API is not an operating-system
security boundary against a person or agent that can edit its own dsh data.

Retrieval is bounded lexical matching, not an embedding database.

How memories fill (extract.js): every 5 minutes one quiet session of a
project is read by the model in the background lane: a session idle for 20
minutes and for at most 7 days, whose last turn completed, with something new
from the person (one request of 600 characters or more, or two exchanges).
At most 3 decisions, constraints, procedures or lessons are proposed; they
wait for review (Needs review, the Inbox) and are never accepted
automatically. Sessions run on the second model are not read. Off with
"Propose memories from finished chats". The agent can also propose a lesson
with `project_memory`.

A session belongs to a project when it is linked to it (`session.link`, made
by New code session on a project), when it runs in the project's folder, or
when it works on the project's linked repository: a clone whose GitHub origin
is that repository, or a sandbox started on it (environments'
`repoOfSession`). Such sessions are listed on the project, get its
instructions, files and memories, and are read for proposals.

## Evidence artifacts

Capture an existing project-relative file with a title, description, source,
and optional task/session IDs. Each capture stores immutable bytes with a
SHA-256 hash, timestamp, repository revision, MIME type and filename. Capture
another version without replacing the original evidence. Downloads verify
the hash and serve an attachment through the authenticated harness API.

Paths must stay inside the project's real directory. Parent traversal,
absolute paths, escaping symlinks, `.git`, common credential files and internal
state directories are refused. Capture verifies the opened descriptor, limits
files to 8 MiB, and rejects recognizable credential patterns. This conservative
pattern check is not a complete secret scanner; inspect and redact evidence
before recording or exporting it.

The library is limited to 2,000 artifacts, 100 versions per artifact and
256 MiB of referenced snapshot sizes. Removing an artifact removes its index
entry; its snapshots are deleted once no other artifact references them.
Original project files are never removed or rewritten.

## Project brief

The brief is assembled from the evidence ledger without another model call:

- Accepted, current decisions and constraints.
- Current procedures and lessons.
- Open questions.
- Proposed or stale claims needing review.
- Recent evidence, with source citations and version counts.

Download the brief as Markdown. Missing facts remain absent; the page does not
invent a project status from incomplete notes. Live mission state is owned by
the Missions bundle, rather than copied into this ledger.

## One Markdown file

"Download all knowledge (.md)", on the Project brief and Import / export
pages, gives a file to read or keep: every memory grouped by kind with its
state, its dates (recorded, confirmed, changed, recheck after) and its source,
then the brief, then every artifact with its versions (file name, size, date,
start of the SHA-256; not the file itself). The project folder is left out,
and text that looks like a credential is removed the way a downloaded chat
does it (`redact` of `@local/vertex-kit/redact`). The file is cut at 4 MiB. It is
not a package: it cannot be imported back.

## Portable task packages

The Import / export page lets you select notes and artifacts. A version 1 JSON
package contains:

- Project name and repository revision; no project root path.
- Selected memory text and provenance; no inherited acceptance grant.
- Artifact metadata, hashes and optional base64 file data.
- Optional task instructions, session/task references, environment requirements
  and a workflow ID/version.
- Vault references extracted from content, never resolved credential values.

Metadata-only export is the default. Including file bytes requires explicitly
checking that the selected contents have been reviewed. Import validates the
entire package, filenames, size, base64 encoding, checksums and credential
patterns before changing the index. Unknown top-level fields are rejected;
nested data is copied through a narrow schema. The package is limited to
12 MiB, 1,000 notes and 200 artifacts.

Imported memories become proposals. An imported task manifest becomes a
procedure proposal with its environment/workflow references retained. Import
never executes instructions, runs a setup script, creates a session, or
restores credentials. Metadata-only artifact versions are displayed but cannot
be downloaded until their file data is captured or imported.

## In the Cmd+K search

The Workbench palette asks `GET /api/project-memory/search?q=` while you type.
It looks in the titles and text of the memories and in the titles and file
names of the artifacts, across every project of the store, which is the
signed-in person's own. The query is 2 to 100 characters and at most 6 words
(all must be found), at most 4 MiB of text is scanned and 12 rows come back,
a match in a name first, then the most recent. Picking a row opens Knowledge
on that project and tab, with the card outlined and scrolled into view.

## HTTP API

All routes are registered with `ctx.connection.fetch`, behind dsh
authentication. JSON responses use `cache-control: no-store`. Mutations need
the current item `revision`; a conflicting edit returns 409.

| Route | Request | Result |
| --- | --- | --- |
| `GET /api/project-memory/state?projectId=` | Optional project ID | `{projects, project, memories, artifacts, brief, attention, workspaces}` |
| `POST /api/project-memory/act` | Actions below | Changed object or import counts |
| `POST /api/project-memory/export` | `{projectId, memoryIds?, artifactIds?, includeData?, confirmReviewed?, task?}` | `{package}` |
| `GET /api/project-memory/download?projectId=&artifactId=&versionId=` | Exact immutable version | Attachment bytes; 404 for unavailable metadata-only versions |
| `GET /api/project-memory/context?sessionId=` | Session ID | `{context}` or null |
| `GET /api/project-memory/search?q=` | 2 to 100 characters | `{results: [{kind: "memory" or "artifact", projectId, project, id, title, parts, date}], truncated}` |
| `GET /api/project-memory/markdown?projectId=` | Project ID | A `text/markdown` attachment |

Without `projectId`, state returns the project picker and attention items
across the person's projects; selected-project arrays are empty.

Actions:

| Action | Fields |
| --- | --- |
| `project.create` | `root` (absolute folder), `name` |
| `project.update` | `projectId`, `revision`, `name`, `staleAfterDays` (0 to 3650, 0 never asks) |
| `memory.create`, `memory.propose` | `projectId`, `memory: {title, text, kind, source, expiresAt?, revisionBound?, sessionId?, taskId?}` |
| `memory.correct` | `projectId`, `id`, `revision`, complete `memory` fields |
| `memory.accept`, `memory.verify` | `projectId`, `id`, `revision`, optional replacement `expiresAt` |
| `memory.pin` | `projectId`, `id`, `revision`, `pinned` boolean |
| `memory.remove` | `projectId`, `id`, `revision` |
| `artifact.capture` | `projectId`, `artifact: {title, description?, kind?, path, source, sessionId?, taskId?, id?, revision?}` |
| `artifact.remove` | `projectId`, `id`, `revision` |
| `package.import` | `projectId`, `package` |

Source: `{type: "session" | "url" | "file" | "note", value, sessionId?}`.
Memory kinds: `decision | constraint | procedure | question | lesson`.
New artifact IDs are allocated by the server; adding a version requires the
existing artifact's ID and revision.

Attention entries are:
`{id, kind: "memory_review" | "memory_stale", title, detail, projectId,
targetId, href, updatedAt}`. The Workbench can read them without depending on
a Cordis service or accessing this bundle's files.

Context entries are:
`{sessionId, projectId, memoryIds, characters, retrievedAt, sources}`.
They describe the latest retrieval in the current process, retain at most
2,000 sessions, and do not include the selected note bodies.

## Storage and integration

`$DSH_HOME/project-memory/state.json` contains schema version 1. The directory
is mode 0700 and the index and snapshots are 0600. Mutations are serialized,
write a new private file, fsync it, and rename it atomically. Failed mutations
do not replace the cached index. Corrupt or unsupported existing state is
reported instead of silently overwriting it.

The package is copied to `/opt/harness/project-memory` and linked as
`@local/project-memory` in the web profile, like the other local bundles.
It requires Connection and optionally activates its model tool when the Tools
service is available. `@deepseek-ai/dsh-tools` is a peer dependency so the host
loader resolves the installed dsh version. It adds no environment variables.

## Validation

```sh
node --test project-memory/test.mjs
node --check project-memory/index.js
node --check project-memory/store.js
node --check project-memory/client.js
```

The Node suite exercises real temporary Git worktrees and files, stale-source
retrieval, review state, optimistic concurrency, serialized writes, isolation,
snapshot versioning and deletion, path and symlink attacks, tampering,
portable imports, credential handling, the model tool, and real route handlers.

The browser test uses Chromium with real React and the real host handlers:
project creation, propose/accept/correct/pin, artifact capture/download, brief
download, package export/import, and a 390-pixel mobile viewport.

```sh
# Test-only dependencies: react, react-dom, playwright-core, and esbuild for
# React versions without UMD builds. They are not runtime bundle dependencies.
VERTEX_BROWSER_DEPS=/path/to/node_modules \
  node project-memory/browser.test.mjs
```

`CHROMIUM_PATH` overrides `/usr/bin/chromium`. Tests never use the live data
volume or contact a real model.
