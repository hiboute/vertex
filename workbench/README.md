# Workbench

A human workbench in the harness sidebar: an attention inbox, mobile task
capture, context inspection, and deliberate sharing through project rooms.
Installed as `@local/workbench`. It uses the pinned dsh 0.2.1-rc.5 public
Session Controller, Session message projection, and staged file-upload service.

## Attention

The inbox reads live approval/question requests without answering them, durable
pending-question projections, and the latest turn-end events in the 20 most
recent nonblank, non-subagent sessions. Its session list is capped at 50. Opening
an item takes the user to the original session or owning tool. A completed
session is **ready to review**, never implicitly a verified success.

The client also reads the installed Missions, Automations, Project memory,
MCP connectors, Runtime tools, Compute lab, Investigation lab, and Steel work
inbox routes. Missing sources are reported under Source coverage. These are
read-only aggregations. Approval, recovery, and browser-lease decisions remain
in their owning UI and keep its current-revision checks. Browser sessions are
mapped back to recent chats using Steel's existing deterministic chat mapping.

Mark reviewed applies only to the workbench's own completed/interrupted session
notifications. It binds to the exact event fingerprint and returns 409 if the
item changed; it cannot approve a tool or complete a mission. A later completed
turn produces a new item. Polling pauses when the document is hidden and aborts
when the component unmounts.

## Capture

The capture form works at phone and desktop widths. It accepts instructions,
a URL, a workspace, and up to four attachments (8 MiB each, 12 MiB total).
A user-initiated microphone button records an audio file when MediaRecorder is
available, capped at three minutes. Audio is uploaded as audio; the harness does
not claim to transcribe it without a transcription tool in the chosen session.

The host creates the session in the selected existing workspace, uses dsh's
`fileUploads.uploadStream` to stage session-owned file receipts, and submits
those receipts through `sessionController.prompt`. Image handling and model
input support remain owned by dsh. No shell command is constructed from upload
names. Names containing paths and noncanonical or oversized base64 are refused.

The browser keeps a stable request identity until its form changes. The host
serializes concurrent admissions for that identity, rejects conflicting content,
and sends the same durable prompt request ID on retries. A failed admission
keeps its session and error in capture history. The text and raw attachment
bytes are not duplicated in workbench storage; dsh owns the captured message and
files. A cold host may need the original form/files resubmitted to retry a failed
capture. Recent capture history links back to its session.

## Context

The inspector displays the **last recorded request** model and tool schemas
from `request/header`, advertised context capacity from `request/context`, and
the currently derived messages of an attached session. It respects dsh's
`deriveMessages()` surface replacements/compaction instead of concatenating raw
historical system messages. It shows message source, character counts, non-text
block counts, instruction/context previews, tool descriptions/schema sizes,
and numeric usage actually reported by the last answer.

Cold sessions have no active derived-message projection; the inspector labels
that measurement unknown and suggests opening the session. Character counts
are not token estimates. The next request's token count and future tool or
memory changes are explicitly unknown. Recognizable credentials are redacted
from previews; this is a precaution, not a promise that arbitrary prose is free
of confidential material. Private model reasoning is never rendered here.

## Shared project rooms

Rooms live in the root sign-in gateway, not in an individual user's dsh. Wire
`createRoomsGate` from `gate/rooms.mjs` with a root-only `storagePath` and
`users: () => users.listUsers()`, then invoke its `handle(req,res,{user,access,
origin})` after native sign-in authentication. The actor is the trusted numeric
GitHub ID passed by the gate, never a request header or body field. Service
credentials do not establish a human identity for rooms.

Owners create rooms and add/remove harness accounts that have signed in. Members
share **selected snapshots** with a kind (task, artifact, decision, note), title,
reviewed text, and optional HTTP(S) evidence links. The Share button requires an
explicit review checkbox. Content does not automatically synchronize with its
source. Artifact sharing currently shares a description/evidence link, not the
file bytes. No room operation reads another user's filesystem or session log.

Every mutation requires the configured same Origin and `X-Harness: 1`. Every
existing-room mutation also requires the current numeric revision. Only the
owner manages membership; only the author or owner removes a shared item.
Revocation takes effect on the next request. Reads list only the actor's rooms.
Known credential patterns, credential URL parameters, embedded URL credentials,
and non-HTTP(S) source URLs are rejected. Payloads are capped at 160 KiB; each
owner can create 100 rooms, with 100 members and 500 items per room. Store writes
are serialized, atomic, and mode 0600. Corrupt storage fails closed.

## Pinned chats and tags

A person pins chats and gives them short tags (`marks.js`). The marks are that
person's own, kept in the workbench store under `marks`, never in dsh's session
records. Today lists the pinned chats first and narrows the list by tag; the
Cmd+K chat search takes `tag:name`, alone or with words. At most 30 pins, six
tags per chat, 24 characters per tag. The marks of a deleted chat are dropped
at the next change.

## Reminders on chats

"Remind me of this chat" (the menu of a chat in the sidebar, "Remind" on a
chat of Today, and an action in Cmd+K) sets a reminder: in an hour, tomorrow
morning, next week (09:00 and Monday, on the clocks of the time zone the page
sends), or a date and time the person picks. An optional note of 200
characters goes with it. `reminders.js` keeps them in the person's store: one
per chat (set again, it moves), 50 per person, dropped with their chat.
Nothing is sent into the chat: dsh's own schedules, which prompt the agent,
are another thing.

Today lists the reminders, the due ones first, each with Open, Done (it is
over) and Later (in an hour, tomorrow morning, next week, another time). A
due reminder counts beside Today in the sidebar and on the app's icon until
Done or Later.

When one is due, the person is told through the path of every other
notification: the due reminders are in `GET /api/workbench/feed` under
`reminders`, the gate reads that feed and pushes each once
(`gate/push.mjs`, kind `reminder`, with the person's choices, webhook and
quiet hours). It is pushed also when a page is in front, since the person asked
for it; the page in front shows it as a short message too, and a page in the
background as a desktop notification. The gate only reads the feed of a dsh
that runs: with no dsh running at that time, the reminder waits on Today.

## Bookmarks on answers

Under each finished answer, a bookmark button marks it (`marks.js`, beside the
pins and tags, in the same store). Today lists the bookmarks, the latest
first, with the first 200 characters of the answer and the title of its chat;
Cmd+K lists them with `bookmark:`, alone or with words. Opening one opens the
chat and brings the answer into view when the page shows it (a long chat is
not all on screen, so this is best effort). Only answers can be marked: dsh
gives a plugin a place in the row of actions of an answer, and none on what
the person wrote. At most 200 bookmarks.

A bookmark can carry a short note (280 characters, one line), written and
edited in its row on Today; the words of a note find the bookmark under
`bookmark:`. "Download as Markdown" (on Today, and an action in Cmd+K) saves
one file with every bookmark, the latest first: the title of its chat, the
dates, the note and the whole answer, read from the chat at that moment. The
file goes through the same removal of credentials as a downloaded chat. An
answer that can no longer be read is given by its first words, and says so.

## Drafts kept per chat

dsh already keeps what is typed and not sent in the browser that typed it.
`drafts.js` keeps one more copy in the person's store, so the draft also comes
back on another device. The page reads the composer through the published
state of dsh's input and fills it with `setDraft`, as a template does. A change
made on a device is never replaced: the server's text is taken only when the
device has nothing of its own, or has the text it last exchanged. A sent or
erased draft is remembered as empty for 30 days, which is how another device
drops its old copy. Only the text travels (no attached file, and a file
mention arrives as plain text). At most 20000 characters and 100 chats.

## Several chats at once

The rows of "Your chats" have a checkbox. With a selection, one tag is added
to or removed from all of them, or they are archived together after a second
button that names the count again and says how many are running. Archive is
dsh's own (the one of the sidebar): nothing is erased, a running chat is
stopped, and Undo restores them. dsh has no way to delete a chat, so there is
no delete. At most 100 chats per action; each chat is settled on its own.

## Template blanks

A template prompt may hold blanks written `{{name}}` or `{{name|default}}`
(`blanks.js`). The state lists the blanks of each template; the row above the
composer shows a small form for them and asks the server to fill the text. The
text is filled in one pass, so a typed value is never filled a second time. A
template without blanks goes straight into the composer, as before.

## Journal

The Journal tab lists the last 14 days (`journal.js`): each chat on every day a
turn of it ended, with how the last turn of that day ended, and each mission
run with its outcome. Only titles and states are read, never message text. A
day or a week is copied as Markdown. Days follow the browser's time zone.

## API

All workbench routes use dsh's authenticated Fetch fence. Rooms routes use the
root gateway's authenticated human fence.

| Route | Meaning |
| --- | --- |
| `GET /api/workbench/state` | Local attention, recent sessions/captures, workspaces, optional source descriptors, coverage |
| `GET /api/workbench/context?sessionId=…` | Recorded context and explicit unknowns; does not resume an agent |
| `POST /api/workbench/capture` | `{requestId,title,text,url,workspaceId,files:[{name,data}]}` |
| `POST /api/workbench/act` | `{action:"acknowledge",id,revision}` |
| `GET /api/workbench/chats` | The person's chats with `pinned` and `tags`, pinned first, and the tags in use |
| `POST /api/workbench/act` | `chat.pin`, `chat.unpin`, `chat.tags` with `{sessionId,tags}`: the person's own chats only |
| `POST /api/workbench/act` | `chats.tag` with `{sessionIds,tag,remove}` and `chats.archive` with `{sessionIds,restore}`: answers `{done,failed}` |
| `POST /api/workbench/act` | `bookmark.add`, `bookmark.remove` with `{sessionId,messageId}`; `bookmark.note` with `{sessionId,messageId,note}` (empty takes it away) |
| `GET /api/workbench/bookmarks` | The person's bookmarks, the latest first, each with its `note` |
| `GET /api/workbench/bookmarks/export` | `{filename,count,markdown}`: all bookmarks as one Markdown file |
| `POST /api/workbench/act` | `reminder.set` with `{sessionId,when,at,zone,note}` (`when`: `hour`, `tomorrow`, `week`, `at`), `reminder.later` with `{id,when,at,zone}`, `reminder.done` with `{id}` |
| `GET /api/workbench/reminders` | `{due,upcoming}`: the person's reminders with the title of each chat |
| `GET /api/workbench/draft?sessionId=` | `{draft:{text,at}}`, or `{draft:null}` when nothing is known about the chat |
| `POST /api/workbench/draft` | Keep `{sessionId,text}`; an empty text records that the draft was sent |
| `POST /api/workbench/act` | `template.fill` with `{id,values}`: the template text with its blanks filled |
| `GET /api/workbench/journal?offset=…&zone=…` | The last 14 days of chats and mission runs, with Markdown per day and per week; `zone` is the time zone of the page (it follows summer time), `offset` its minutes east of UTC, used when the zone is unknown |
| `GET /api/rooms/state` | Actor's rooms and signed-in people available for invitation |
| `POST /api/rooms/act` | `create`, `rename`, `delete`, `member.add`, `member.remove`, `share`, `unshare`; existing-room actions require `{id,revision}` |

## Validation

```sh
node --test workbench/test.mjs gate/rooms.test.mjs
DSH_TEST_MODULES=/path/to/test/node_modules node workbench/client.test.mjs
```

The browser test requires test-only `react`, `react-dom`, `esbuild`, `playwright`,
and Chromium (`CHROMIUM_PATH`, default `/usr/bin/chromium`). It drives real React
and actual host/gateway route handlers through Chromium: source aggregation,
file capture, context inspection, membership, explicit sharing, stale revisions,
and phone-width overflow. It uses a fake model and temporary user storage.
