# dsh web API map for the native iOS client

Pinned to `@deepseek-ai/dsh@0.2.1-rc.5` (the version in the Dockerfile at the time). Captured on 2026-11-04 by running that exact package locally against a fake OpenAI-compatible model, recording the official Web UI's traffic, then driving the same flows from a plain Node client using only a cookie (no browser). Everything below was observed, not guessed, unless marked **unverified**.

## 1. Auth, end to end

| Layer | What the app must send | Where it comes from |
|---|---|---|
| Cloudflare Access (edge) | `CF_Authorization` cookie for `vertex.example.com` | WKWebView sign-in, copied out of `WKHTTPCookieStore` |
| gate.mjs | same JWT (cookie or `Cf-Access-Jwt-Assertion`), email in `ACCESS_EMAILS` | same |
| dsh | cookie `dsh-auth-<hash>` (HttpOnly, SameSite=Strict, Path=/, 30 days) | set by dsh on `GET /?token=…`; gate redirects `/` there when dsh says 401 |

Flow: load `https://vertex.example.com/` in a WKWebView. Access login, then the gate's 302 to `/?token=…`, then dsh's 303 to `./` with `Set-Cookie: dsh-auth-…`. When the page reaches 200, read **all** cookies for the host from `WKHTTPCookieStore` (it returns HttpOnly ones too) and put them in a shared `HTTPCookieStorage`. Send them on every `URLSession` request, and as an explicit `Cookie` header on the WebSocket upgrade.

Verified: a non-browser client works with only that cookie (no Origin header, no browser fetch metadata). dsh refuses only `sec-fetch-site: cross-site` and a mismatched `Origin`, so the app should **not** send `Origin`.

Re-auth signals: HTTP 403 from the gate (`Forbidden: expired` and so on) or a Cloudflare login redirect means Access expired, so reopen the web view (usually silent). HTTP 401 from `/api/*` means the dsh cookie is missing or expired, so load `/` in the web view again.

## 2. Transport

- **Unary RPC**: `POST /api/<method>`, `content-type: application/json`
  ```json
  {"type":"client-request","rpcId":"<uuid>","method":"session/prompt","payload":{"args":{ ... }}}
  ```
  Response: `{"type":"server-response","rpcId":"…","result":{"ok":true,"value":…}}` or `{"ok":false,"error":{"code":"gateway/input-invalid","message":"…","details":{…}}}`. A result carrying binary attachments comes back as multipart (JSON `metadata` part plus byte parts). Only a few file-read methods do this.
- **Streams**: one WebSocket `wss://vertex.example.com/api/remote.mux`, multiplexing logical streams.
  - Client opens: `{"type":"open","streamId":"<uuid>","endpoint":"session/follow","payload":{"args":{…}}}`
  - Server pushes: `{"type":"item","streamId":"…","value":{…}}`
  - Server also sends `{"type":"end","streamId"}` and `{"type":"error","streamId","error":{code,message,details}}`; the client stops a stream with `{"type":"cancel","streamId"}` (read from the `dsh-api-gateway` client validators).
  - On `$events`, `{"type":"cancel","eventId"}` means a pending waterfall was settled elsewhere.
- **Reconnect**: on socket loss, reopen the socket and every stream. `$events` must answer with `ready` within 15 s. The Web UI backs off over 0.5/1/2/4/8/10 s with jitter.

## 3. Streams the app opens

| Endpoint | Args | Items |
|---|---|---|
| `$events` | `{}` | first `{"type":"ready","clientId","host":{"home"}}`, then `emit` (`api-session/added`, `api-session/status` `[sid, running]`, `api-session/activity` `[sid, ts]`) and `waterfall` (requests the app must answer, see section 5) |
| `workspace/follow` | `{}` | `baseline` `{items:[{workspaceId,path,title,sessionIds,createdAt,updatedAt}], archivedSessionIds, pinnedSessionIds}`, then `upsert` |
| `session/control` | `{}` | `baseline` `{projections:{<sid>:{asOfSeq,values}}}`, then `projection` `{sessionId,key,value,seq}` (title, tokenUsage, contextPressure, sessionStats, userQuestions, permissions, modelSelection, todos, plan, goal…) |
| `session/follow` | `{"request":{"address":{"kind":"session","sessionId":"…"},"assistantStream":true,"maxMessages":500,"turnWindow":{"minMessages":50,"minTurns":2}}}` | one `snapshot` `{header,cursor,records:[{type:"event",event}],hasMore,projections,assistantStream}`, then live `event` and `assistant-stream` items |
| `job/list` | `{"request":{"sessionId":"…"}}` | `rows` `{jobs:[…]}` |

Older history: `session/page` with `{"request":{"address":{…},"throughSeq":<snapshot cursor>,"beforeSeq":<oldest seq held>,"maxMessages","turnWindow"}}` → `{records, hasMore}` (from the session-controller type definitions). A reconnect snapshot can carry `assistantStream.activeAttempt {attemptId, nextIndex, stream:[chunks]}` to resume a reply mid-stream.

## 4. Session event log (`session/follow` → `event`)

Each event has `{type, seq, time, data}`. `seq` is monotonic per session, so resume from the last `seq`.

- `turn/start {turn}` · `turn/end {turn, reason:{kind:"completed"|…}}`
- `step/start {turn,step}` · `step/end {turn,step}`
- `user/message {content:[parts], source:{kind:"user"|"time-context"|…}, role, id}`. Show only `source.kind == "user"`. The others are context the harness injects.
- `system/message`, `request/header`, `request/context`, `session/title-llm-request`: internal, hide.
- `assistant/message {turn, step, message:{content:[{type:"reasoning",text}|{type:"text",text}|{type:"tool-call",id,name,arguments(JSON string)}]}, usage:{inputTokens,outputTokens,totalTokens}}`: the committed version of a streamed reply.
- `tool/call {turn,step,callId,name,arguments}` · `tool/result {message:{toolCallId, content:[{type:"text",text}], isError}, meta:{cwd}}`
- `approval/asked {id, toolName, callId, reason}` · `approval/decided {id, outcome:"allowed-once"|…}`
- `job/registered` / `job/settled {jobId, kind:"bash", label, status, detail:"exit code: 0"}`
- `session/title {title, source}` · `agent/inbox/spliced` (queued prompts) · `permission/preset`, `sandbox/mode`, `approval/policy`

### Live token stream (`assistant-stream` frames)

```
start  {attemptId, revision, turn, step, startedAfterSeq}
chunk  block-start     {index, blockType:"reasoning"|"text"|"tool-call"}
chunk  reasoning-delta {index, text}
chunk  text-delta      {index, text}
chunk  tool-call-delta {index, id, name, argumentsDelta}
chunk  block-end       {index, block:{type,text}}
chunk  usage           {usage:{inputTokens,outputTokens,totalTokens}}
chunk  finish          {reason:{kind:"stop"|"toolUse"|…}}
end    {outcome:{kind:"committed", eventType:"assistant/message", seq}}
```
Build the bubble from the deltas. When `end` commits, swap in the `assistant/message` with that `seq`. Frames for one attempt share `attemptId`, and `revision` only increases.

## 5. Approvals and questions (the `$events` waterfall)

These arrive on **`$events`** (not on `session/follow`) as:
```json
{"type":"waterfall","event":"approval/request","eventId":"…","agentId":"<sessionId>",
 "request":{"toolName":"bash","callId":"call_1","reason":"…","displayReason":{"en":"…","zh":"…"}}}
{"type":"waterfall","event":"user-questions/request","eventId":"…","agentId":"<sessionId>",
 "request":{"questions":[{"id","question","header","options":[{"label","description"}],"multiSelect"}]}}
```
Answer with unary `POST /api/$events/result`:
```json
{"clientId":"<from ready>","eventId":"…","outcome":{"kind":"result","value":"allowed-once"}}
{"clientId":"…","eventId":"…","outcome":{"kind":"result","value":{"answers":[{"id":"color","selected":["Red (Recommended)"]}]}}}
```
Approval values: `"allowed-once"` or `"rejected"` (the only two the Web UI offers; read from `dsh-client-ui-approval`). Question answers: `{id, selected:[labels], custom?:"free text"}` per question. A skipped question is `selected: []` with no `custom` (read from `dsh-client-ui-user-questions`).

**Verified and important for mobile**: when no client is connected, an approval request **waits**. It does not fail. Every pending request is re-sent to any client that connects later (including requests for other sessions), so the app can open, see what is blocked, and answer.

## 6. Unary methods the app needs

| Purpose | Method | Args |
|---|---|---|
| Sessions list | `session/list` | `{"_request":{}}` → `{items:[{sessionId,updatedAt,running,blank,cwd,projections:{values:{title,turnOutline,tokenUsage,…}}}]}` |
| New session | `session/create` | `{"request":{"workspaceId"}}` → `{sessionId, agentPreset}` |
| Send message | `session/prompt` | `{"request":{"requestId":"<uuid>","sessionId","mode":"queue"|"steer","content":[parts],"clientTimeZone":"Europe/Paris"}}`. Use a fresh `requestId` every time, because repeats are deduplicated |
| Stop | `session/cancel` | `{"request":{"sessionId"}}` |
| Rename / fork / search | `session/rename` `{sessionId,title}` · `session/fork` · `session/search` | |
| Queue edit | `session/updateQueue` | `{"request":{"sessionId","itemId","action"}}` |
| Models and effort | `models/catalog` (0.2.3), `session/modelCatalog` (until 0.2.2-rc.5): see section 8 | `{}` → `{default:{provider,model}, groups:[{id,name,models:[{id,name,reasoning:{efforts:[{id,name}]}}]}]}` (here: litellm/spark, efforts off/low/medium/high) |
| Pick model | `session/selectModel` | `{"request":{"sessionId","provider","model","reasoningEffort"}}` |
| Image bytes | `session/attachment` | `{"request":{"sessionId","attachment":<ImageAttachmentRef from the log>}}` → `{attachment, data(base64)}` |
| Slash commands | `commands/list` | `{"agentId":"<sessionId>"}` (compact, export, feedback, goal, permission, plan) |
| Run a command | `commands/execute` | `{"agentId","line":"/permission workspace-write","submittedAttachments":[]}` → `{commandId,result}` or nothing when no command matched. The Web UI switches permission presets this way |
| Skills | `skills/list` | `{"request":{"sessionId"}}` |
| Permission presets | `permissionPresets/catalog` | `{}` → read-only / workspace-write / danger-full-access |
| Agent presets | `agentPresets/list` | `{}` |
| Workspaces | `workspace/create {request:{path}}`, `workspace/rename`, `workspace/delete`, `workspace/pinSession`, `workspace/archiveSession`… | |
| Folder picker | `directoryPicker/list` (`{}` = $HOME), `directoryPicker/createDirectory` | |
| Files | `workspaceFiles/list`, `/read`, `/readBytes`, `/stat`, `/changes` | |
| Jobs | `job/kill`; stream `job/follow` | |
| Settings | `settings/describe`, `settings/update`, `settings/mutate` | |
| Plugins | `pluginInventory/list` | `{}` → `{managementAvailable, entries:[{entryId,moduleName,meta:{title,description,icon},enabled,fiberPhase}]}` |
| Folder picker detail | `directoryPicker/list` | `{"path"?}` → `{path, home, crumbs, entries:[{name,path,hidden}]}` |

### Prompt content parts
```
{"type":"text","text":"…"}
{"type":"image","mediaType":"image/png","data":"<base64>","name":"photo.png"}
{"type":"file","receiptId":"<from file upload>"}
```
Images can go inline. Other files are uploaded first with `fileUploads/upload {"agentId","request":{"data":"<base64>","name"}}` → `{receiptId, file}` (from the type definitions, not yet exercised live), and the `receiptId` goes in the prompt.

## 7. Methods added in the full client (from the 0.2.1-rc.5 type definitions)

Shapes below were read from the `typert.remote-client.d.ts` and `lib/types` files of
`@deepseek-ai/dsh-*@0.2.1-rc.5`, then checked against a local `dsh web` 0.2.1-rc.5 by
the UI tests and a direct probe (see `docs/e2e.md`). What the live run corrected:

- `workspaceFiles/read`: `range.offset` is a **1-based line number**; 0 is refused
  (`gateway/bad-request: offset must be a safe integer of at least 1`).
- `workspaceFiles/list`: `path` is required and the answer echoes `path: ""` for the
  root, so keep the requested path. Listing a folder under `~/Documents` can hang while
  macOS asks Node for access.
- `workspaceFiles/readBytes`: the multipart answer puts the byte part (`name="bytes-0"`,
  `application/octet-stream`) **before** the `metadata` part, which has no content type;
  `data` is `null` in the metadata.
- `session/search`: the default web profile answers `gateway/internal: session search is
  disabled` (session-query `openAt: "never"`).
- `session/fork` on a session with no completed turn: `session/fork-unavailable`.
- `pluginInventory/list` on the default web profile: `managementAvailable` is true;
  several entries share a title (one per agent preset), so show the `entryId`.
- `settings/describe`: schemas come as `{uid, refs}` with numeric child references.
- The model sees the user's text followed by two dsh context messages ("Current runtime
  context", "Time sampled …").

| Concern | Method | Args → value |
|---|---|---|
| Pin / unpin | `workspace/pinSession`, `workspace/unpinSession` | `{request:{sessionId}}` → `{pinnedSessionIds}` (most recent first) |
| Archive | `workspace/archiveSession` | `{request:{sessionId, stopActivity?}}` → `{archivedSessionIds}`; a busy session answers `workspace/session-active` unless `stopActivity` |
| Unarchive | `workspace/unarchiveSession` | `{request:{sessionId}}` → `{archivedSessionIds}` |
| Fork | `session/fork` | `{request:{sessionId, atSeq?, allowMigration?}}` → `{sessionId}` (omitting `atSeq` forks at the latest completed turn) |
| Search | `session/search` | `{request:{query}}` → `{items:[{sessionId, snippet}], hasMore}` (at most 20) |
| Workspace rename | `workspace/rename` | `{request:{workspaceId, title}}` → `{workspace}` |
| Workspace delete | `workspace/delete` | `{request:{workspaceId}}` → `{deleted:true}` (unregisters, files untouched) |
| Workspace order | `workspace/insertBefore` | `{request:{workspaceId, beforeWorkspaceId?}}` → `{workspaceIds}` |
| Queue edit | `session/updateQueue` | `{request:{sessionId, itemId, action}}`, `action` = `{kind:"edit", content:[{type:"text",text}]}` \| `{kind:"remove"}` \| `{kind:"steer"}` |
| Files | `workspaceFiles/list` | `{workspaceFileScopeId:<sessionId>, path}` → `{path, entries:[{name, type:file\|directory\|other, size?}], truncated}` |
| | `workspaceFiles/read` | `{workspaceFileScopeId, path, range:{offset?, limit?}}` → `{absolutePath, version, bytes?, offset, text, lines, eof}` |
| | `workspaceFiles/readBytes` | `{workspaceFileScopeId, path, options:{range?, baseFile?}}` → multipart: JSON metadata plus one byte part for `data` |
| | `workspaceFiles/stat` | `{workspaceFileScopeId, path}` → `{absolutePath, version, bytes?}` |
| | stream `workspaceFiles/changes` | `{workspaceFileScopeId, path}` → `{kind:"ready"}`, then `{kind:"change", change:{absolutePath, version} \| {absolutePath, absent:true}}`. It reports **which** files changed, not diffs; the app builds diffs from `edit` tool arguments |
| | errors | `workspace-file/not-found`, `outside-workspace`, `too-large {limit}`, `not-text`, `not-regular-file`, `not-directory` |
| Jobs | stream `job/list` | `{request:{sessionId}}` → `{type:"rows", jobs:[JobView]}`. `JobView` is `{id, kind, label, owner?, status, progress?, detail?, startedAt, finishedAt?, output:{total, earliest}}`; the key is `id`, not `jobId` |
| | stream `job/follow` | `{request:{sessionId?, jobId, from?}}` → `opened {job, from}`, `output {chunks:[{at, text, channel?, gapBefore?}], next, lossy?}`, `status {job}` |
| | `job/kill` | `{request:{sessionId, jobId}}` → `{outcome: requested \| already-finished}` |
| | link to a tool call | `job/registered` and `job/settled` events carry `jobId` and `toolCall.callId` (seen in the captured log) |
| Plugins | `pluginManager/setPluginEnabled` | `{id:<entryId>, enabled}` → `ChangeResult {changed, application: applied\|restart-required\|overridden\|failed\|cancelled, enabled?, error?:{code, diagnostic?}}`. Only offered when `pluginInventory/list` says `managementAvailable` |
| Skills | `skills/list` | `{request:{sessionId}}` → `{skills:[{name, description, path?}]}` |
| Settings | `settings/describe` | `{}` → `{writable, hasDocument, namespaces:[{ns, schema, value, base?, user?, secrets:[{path, set}], revision, autoGenerate, applies}]}`; `schema` is schemastery `toJSON()` (inline nodes, or `{uid, refs}` with numeric child references) |
| | `settings/mutate` | `{ns, ops:[{op:"set", path, value} \| {op:"unset", path}], expectedRevision?}` → the namespace view. Used instead of `settings/update` (`{ns, patch, expectedRevision?}`) because path ops can unset a single nested field |
| Commands | `commands/execute` | `CommandResult` is `{kind:"success", text?}` \| `{kind:"error", text}` (the error text is `text`, not `message`) |
| Export | `GET /api/session.export?sessionId=<id>&includeDescendants=true` | a ZIP of the session log, subagent logs and attachments. This is what `/export` triggers in the web app (route read from `dsh-session-log-export`); it is plain HTTP with the same cookies, not an RPC |

### Projections used by the status panel (`session/control`)
- `todos`: `[{content, status: pending | in_progress | completed}] | null`
- `plan`: `{active, pending}`
- `goal`: `{goal:{id, revision, objective, phase: active|paused|blocked|complete, blockedReason?:{code, message}, maxGoalRounds}, roundsStarted, createdAt, updatedAt} | null`
- `tokenUsage`: `{uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens}`
- `contextPressure`: `{pressureTokens?, projectedTokens?, contextWindow?}`
- `contextBreakdown`: `{systemTokens, toolsTokens, messageTokens}`
- `inbox`: `{"next-turn": [UserMessage], "next-step": [UserMessage]}`, where a `UserMessage` is `{id, role:"user", content:[blocks]}` and `id` is the `itemId` for `session/updateQueue`

### Project chats and threads (`project-threads` module, plain HTTP)
Used by ProjectThreads.swift (the iPhone and iPad project home, the Mac project page). POSTs carry `x-harness: 1`.
- `GET api/project-threads/project?projectId=` → `{project:{id,name,repo}, coordinatorId|null, counts:{blocked,working,failed,idle,done}, threads:[{id,title,kind:chat|code,state,status,startedBy:coordinator|person,updatedAt,repo?,pullRequests:[{repo,number,url}],artifacts,resolvedAt?,coordinatorId}]}`, sorted by state group then newest. The app reads it every 5 s while the project shows, and again when `running` or the pending requests change.
- `POST api/project-threads/act` `{action:"coordinator.ensure", projectId}` → `{sessionId}` (the project chat, a session of the `coordinator` preset, made the first time); `{action:"thread.new", projectId, kind, prompt, title?}` → `{sessionId,title,kind}`; `{action:"thread.resolve", sessionId, resolved}`.
- `GET api/project-threads/of?sessionId=` → `{role:coordinator|thread|null, projectId, projectName, coordinatorId, startedBy?, resolved?}`: a thread shows the banner back to its project chat.
- `GET api/project-threads/summary` → `{projects:{<id>:{coordinatorId, counts}}}`.
- Each thread of `GET /api/project-threads/project` has `host: {kind: cloud|sandbox|device|ssh, name, deviceId?, path?}` (the row's host chip). `GET /api/project-threads/hosts?projectId=` lists where threads can run (`id`, `kind`, `name`, `online`, `home`, `allowed`, `projectFolders`); act `thread.move {sessionId, to: 'cloud'|<device id>, folder?}` moves a thread (answers `{moving: true}` while a big folder copies); `thread.new` takes `host` and `folder`.
- In the project chat's log, a `user/message` whose `source` is `{kind:"project-thread", form:"notice", summary}` is a thread report: a compact notice ("Thread report: <summary>"), never a user bubble. The coordinator's `start_thread` tool calls (result JSON with `sessionId`) show as "Started a thread" cards.

### `workspace/follow` frames
`baseline {value}` once per generation, then `replace {value}`, `upsert {workspace}`, `remove {workspaceId}`, `order {workspaceIds}`, `archived {archivedSessionIds}`, `pinned {pinnedSessionIds}`.

## 8. Changes for dsh 0.2.2-rc.5 and 0.2.3

Checked on 7 December 2026 against `@deepseek-ai/dsh@0.2.2-rc.5` (deployed) and
`0.2.3-alpha.4` (upstream master), both run locally and called with the app's own
envelopes, plus the liveshare endpoint table and the type definitions of each owner.
The app supports both. A method a harness does not register answers `POST
/api/<method>` with a plain-text 404 `not found`; `RPCClient` turns that into the
code `rpc/method-not-found`, and `RemoteCompat` (`RPCClient.callFirst`) lists the
renamed methods, the current name first.

| What | 0.2.2-rc.5 | 0.2.3 | The app now |
|---|---|---|---|
| Model catalog | `session/modelCatalog` | `models/catalog` (same answer; `default` may carry `reasoningEffort`) | `callFirst` new, then old |
| Older history | `session/events` and its deprecated alias `session/page` | same | `callFirst` `session/events`, then `session/page` |
| Stop a subagent | `subagents/interruptByUser {childSessionId}` (`interruptByParent` gone since 0.2.1-rc.2) | same | `interruptByUser` |
| Message a subagent | `subagents/prompt {request:{requestId, childSessionId, delivery, content, clientTimeZone?}}` | same | drops `parentSessionId` and `mode` |
| Delete a task | `schedule/edit {request:{id, action:"delete", expectedUpdatedAt?}}` → `{id, deleted:true}` or `{id, code:"schedule_not_found"/"schedule_conflict"}`; no `schedule/delete` | same | `schedule/edit`, conflict shown |
| Task list | `schedule/catalog` entries have no `sessionId`: `target {kind:"session"/"new_once", sessionId}` or `{kind:"new"}`, `involvedSessionIds`, `status` `active`/`paused`/`ended`, `updatedAt`, kind `rrule` | same | reads `target.sessionId` (the list was empty before) |
| Task history | `schedule/history {request:{id, limit, before?}}` | same | drops `sessionId` |
| Image bytes | `session/attachment {request:{sessionId, attachment}}`; a user image in the log is `{type:"image", attachment:{attachmentId, mediaType, bytes, width, height, name?}}` | same | sends the reference (was `attachmentId`, refused as `gateway/input-invalid`) |
| Session origin | `origin: "subagent"` | adds `"side"` (side chats) | lists keep both under the parent |
| Projections | | adds `actionCards`, `workingDirectoryEnvironment` | unchanged (additive) |

Every other method and stream the app uses (about 50) has the same name, request and
answer fields in both versions: `session/list`, `create`, `prompt`, `cancel`,
`rename`, `fork`, `search`, `selectModel`, `updateQueue`, `projections`, `commands/*`,
`skills/list`, `agentPresets/*`, `permissionPresets/catalog`, `pluginInventory/list`,
`pluginManager/*`, `settings/*`, `credentials/*`, `llm/*`, `directoryPicker/list`,
`workspace/*`, `workspaceFiles/*`, `fileUploads/upload`, `messageFeedback/*`,
`job/kill`, and the streams `$events` (plus `$events/result`), `workspace/follow`,
`session/control`, `session/follow`, `job/list`, `job/follow`, `workspaceFiles/changes`.

## 9. Still open
- `session/search` (disabled in the default profile), `session/page`, `fileUploads/upload`,
  `job/follow` on a real background job, and `pluginManager/setPluginEnabled` still need a
  live run. Nothing has been run against vertex.example.com behind Cloudflare Access yet.
- Push notifications: dsh has no APNs hook. The app posts local notifications from `$events` while it holds the socket (in front, for the background time iOS grants after leaving, and during a BGAppRefreshTask that reconnects for about 20 seconds). A server-side notifier would be needed for prompt alerts when the app has been suspended for long.
