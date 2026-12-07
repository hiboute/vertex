# Automation tasks

The **Automation tasks** page of the harness: prompts that run on a schedule,
a GitHub event or an API call, each run in a new session of its own, like
scheduled tasks in the Claude app. Installed as `@local/automations` in the
Harness Web profile; not part of the shipped dsh packages.

dsh 0.2 has its own "Automation tasks" row (`dsh-client-ui-schedule`), but it
only lists reminders the agent set up from a chat with `schedule_create`:
they are delivered back into that chat, with no form, no pause and no run
now, and its New button just opens a new chat. `sidebar-more` hides that
row (it is in neither the list nor More) and this bundle registers its own under the same name.
dsh's reminders keep working; the page links to their list ("N reminders set
up from chats · Show") when there are any.

## What it does

- **List**: a card per task with its name, the start of its instructions,
  status (Active, Paused, Auto-disabled, Ended), triggers and next run; a dot
  while a run is going. Filter by status, search by name or instructions.
- **New task**: *Describe it* (one sentence; the default LiteLLM model drafts
  the name, instructions and schedule, and the form opens with the draft to
  review) or *Set up manually*.
- **Form**: name, instructions, permission mode and model (under the
  instructions, as in the composer), one or more **triggers**, and advanced
  settings: workspace, connectors, notifications.
- **Detail**: triggers, next run, model, permissions, workspace, webhook URL
  and secret, instructions, the last 20 runs with their outcome and an *Open
  session* link. Actions: Run now, Pause / Resume, Edit, Delete, New secret.

### Triggers

| Trigger | Fields | Starts a run when |
| --- | --- | --- |
| Schedule | `hourly` (minute), `daily`, `weekdays`, `weekly` (ISO weekdays), `monthly` (day, the last day when shorter), `once` (date), each with a time and an IANA zone | the time comes. A run missed while the harness was down runs once on restart if it is under 12 h late. |
| GitHub event | events (`push`, `pull_request`, `issues`, ...), optional `owner/repo`, optional actions (`opened, synchronize`) | GitHub posts a signed webhook that passes the filters. The event summary and payload (capped) are added to the instructions. |
| API | none | something POSTs to the task URL with `Authorization: Bearer <secret>`. A JSON `{"input": "..."}` (or a text body) is added to the instructions. |

A task needs at least one trigger. Webhooks reach the harness through the gate
at `POST /__hooks/<login>/<task id>` (`gate/hooks.mjs`): the one route that
needs no harness sign-in, since GitHub cannot sign in. The gate passes it to
that person's dsh, and this bundle checks the task's own secret (HMAC for
GitHub, Bearer token for API) before anything runs; anything wrong answers
404. *New secret* replaces it.

### A run

1. Create a session in the task's workspace (or `~/workspace`).
2. Select the task's model, if set; set its permission mode, if set.
3. Title the session `<task name> · <date time>`.
4. Send the instructions (plus the trigger input and the connector note) as
   the first message.
5. Follow the admitted turn, then run its acceptance checks after a newly
   observed completed turn. Record `verified`, `unverified` or `failed` with an
   evidence receipt. A failed/stopped turn records its error; a blocked or truncated
   turn never becomes verified. A run that
   waits on an approval stays `running` until someone answers it in its
   session; after 6 hours it is no longer followed.

A task whose scheduled run fails to start three times in a row is
auto-disabled (Resume turns it back on). A trigger that fires while a run of
the same task is still going is skipped and recorded.

Connectors: *All connectors* by default. Ticking a subset adds a line to the
first message asking the agent to use only those; MCP tools stay registered
for every session, so this is an instruction, not a lock (the form says so).

Notifications: the sidebar already marks a finished session. A webhook URL
(ntfy, Slack-compatible, Home Assistant...) can also be POSTed after every run
or only after failures, with `{title, message, task, run}` in JSON and ntfy
`title` / `tags` headers.

## HTTP API

Everything is behind dsh's own auth (the dsh cookie the gate sets), except
the hook route reached through the gate's `/__hooks/` door.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/automations/state` | | `{tasks: Task[], options}` |
| `POST /api/automations/act` | `{action: 'create', task}` | `{task}` |
| | `{action: 'update', id, task}` (partial) | `{task}` |
| | `{action: 'pause' \| 'resume' \| 'rotate', id}` | `{task}` |
| | `{action: 'run', id, input?}` | `{run, task}` |
| | `{action: 'delete', id}` | `{deleted}` |
| `POST /api/automations/draft` | `{description, timeZone?}` | `{draft: {name, prompt, schedule}}` |
| `POST /api/automations/hook?task=<id>` | GitHub webhook or API call | `202 {ok, run}`, `202 {ok, ignored}`, `200 {pong}` or `404` |

Errors answer `{error}` with 400 (bad input) or 500.

`Task`: `id`, `name`, `prompt`, `status` (`active | paused | disabled |
ended`), `schedule` (rule above, or null), `github` (`{events, repo,
actions}` or null), `api` (bool), `secret`, `permission` (preset or null for
the default), `model` (`{provider, model}` or null), `workspaceId`,
`connectors` (null = all, or names), `notify` (`{mode: never | failure |
always, url}`), `nextRunAt`, `runs` (newest first: `{id, trigger: schedule |
manual | github | api, startedAt, finishedAt, status: starting | running |
verified | unverified | failed | skipped | interrupted | uncertain, sessionId, error}`), `running`,
`label`, `hookPath`, `disabledReason`, `createdAt`, `updatedAt`.

`options`: `timeZone` (Host), `githubEvents`, `models` (`{provider,
providerName, model, name}`), `defaultModel`, `permissions` (`{value, name,
approval: ask | never}`), `defaultPermission`, `workspaces` (`{id, title,
path}`), `connectors` (`{name, enabled}`), `reminders` (active dsh reminder
count).

## Storage

`$DSH_HOME/automations/tasks.json` (file 0600, directory 0700, atomic
writes): one per person, like the rest of their dsh. One timer for the
earliest next run, re-armed at least hourly.

## Tests

`node automations/test.mjs`: schedule math (zones, DST gap and overlap,
short months), task checks, hook verification.

## Verified outcomes and capability profiles

Tasks can carry `checks`, a list of independent acceptance checks implemented by
`acceptance.js`. The form offers file presence/content, clean Git state and HTTP
status checks; the API additionally accepts JSON equality, SHA-256, Git commit,
HTTP JSON and PR/CI checks. See the README of the Missions plugin (hiboute/vertex-plugins, `plugins/missions`) for their contract.

A run copies its checks at admission. When its turn finishes normally, the Host
runs those checks in the session's resolved worktree. `verified` means every
configured check passed; `failed` means a check failed; `unverified` means there
were no checks or evidence was unavailable. Agent idleness alone is not proof of
completion. Existing historical `done` records are preserved. Each new run keeps
its structured receipt, displayed in run history. A six-hour observation timeout
is `uncertain`, because the agent may still be running.

`capabilityProfileId` optionally binds an enforced capability profile before the
first prompt. If enforcement is unavailable, the run fails before dispatch. The
existing `connectors` note remains an instruction, not an enforcement mechanism.
When the Compute lab plugin is active, automation sessions enter its background lane.

`POST /api/automations/act {action:'verify',id,runId}` independently checks a past
run again. `node automations/verification.test.mjs` tests the complete run lifecycle,
immutable admitted checks, actual filesystem evidence and capability binding.

A task may instead select `workflow: {id,version,inputs}`. Schedule, GitHub and API
triggers then run that immutable Missions workflow version and mirror its receipt
and `workflowRunId`. Its fixed typed inputs are used; trigger payload text is not
automatically mapped into workflow inputs. Execution settings and checks belong
to the workflow steps; conflicting task-level settings are rejected.
