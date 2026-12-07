# Missions

> **On a dsh of your own.** Needs `@vertex-harness/kit`, the shared helpers of Vertex (`packages/kit` in this repository): add it in the same `dsh plugin --profile web add` command (see `docs/plugins-only.md`). Without it the bundle does not load (`ERR_MODULE_NOT_FOUND`). Sharing a workflow with other people needs Vertex Server. `GH_TOKEN` (optional) turns on issue watching.

`@vertex-harness/missions` adds a Missions page and a per-person durable workflow runner.
It uses dsh's existing Session API; sessions retain the selected user's identity,
working directories, permission defaults, Git worktrees and existing tool policy.

## What is implemented

- **Missions** group an objective, concrete acceptance checks, dependent steps,
  linked sessions, PR change sets and an evidence timeline. A mission can start as
  one session or several dependency-ordered sessions. Attach existing sessions to
  the same objective. Definitions use optimistic revisions; stale changes fail.
- **Independent verification** reads files, compares JSON values/hashes, inspects
  Git state, checks HTTP endpoints or reads a GitHub PR and its CI at an exact
  expected commit. No model-written verdict is accepted as proof. No checks, a
  failed connection or unavailable evidence gives an **unverified** outcome.
- **Reusable workflows** have immutable versions, typed named inputs, explicit
  dependency order, workspaces and checks per step. Load completed human prompts
  from a source session into one editable sequential-context step; injected
  instructions are excluded. Dependent steps in the same logical workspace
  inherit their predecessor's actual worktree and bounded result context. Multiple
  distinct predecessor worktrees require an explicit integration workspace.
  `{{input}}` substitution applies to prompt text, never to executable shell code.
  A preview validates/render inputs without creating a session or executing tools.
- **Runs and recovery** record dispatch intent before submitting each prompt,
  follow the current turn (not an older successful turn), and keep each session
  link and receipt. A restart or lost observation leaves an uncertain/interrupted
  run, never an automatic replay. Reconciliation records the operator's evidence:
  verify a completed step, confirm it did not execute before another attempt, or
  abandon it. Reconciliation first requires the original session to be idle;
  earlier attempt session IDs are retained. Cancellation requests reach every linked attempt session even after the
  observer has timed out. An unconfirmed stop remains uncertain. Abandonment
  requires an idle source, and mission admission checks actual prior-session
  activity rather than trusting a terminal label. A step has at most three explicit attempts. Continue starts only
  remaining, reconciled work. Cancel requests dsh cancellation of the active turn.
- **Coordinated changes** record PR repository/number/expected commit, dependency
  order and live evidence. Refresh reads GitHub and derives release readiness from
  passing CI and merged dependencies. It never merges or deploys a PR.
- **Incident workspaces** collect dated observations with explicit sources in an
  ordinary mission, where investigation sessions and deliverables can be attached.
- **Drift proposals** compare user-supplied desired and observed JSON snapshots,
  record the source and differences, and generate a reconciliation proposal. They
  do not write infrastructure state or claim that supplied snapshots are live.
- **Recurring missions** start by themselves every day or every week, at a set
  time in a named time zone. Off by default, set per mission under Schedule,
  which shows the next run. The rules and the next time come from
  `automations/schedule.js`; `recurring.js` only decides what a passed time
  asks for. A mission whose last run is not finished is not started again, and
  the times missed while the harness was down give one run, not many. The
  mission's budget is copied to each run, as for a run started by hand.
  A set time is never started twice: when the harness stops in the very moment
  it starts one, that time is not started again, and the mission's history
  says it was missed. A chat of an earlier run that was removed does not stop
  the schedule; a session that still runs, or a dsh that cannot answer, does.
- **Mission files** (`portable.js`, format `vertex-mission/1`) carry the
  definition only: title, objective, kind, checks, steps with roles and models,
  budget and retry. No run, session, receipt, schedule, folder, environment or
  capability profile, and credential-like text is removed. An import takes only
  those fields, validates them like the form, and creates a draft that is not
  started.
- **Run reports** (`report.js`): a finished run as Markdown, with each step,
  the model of each attempt, the evidence of each check, the reviewer's
  verdict, time, tokens, retries and pull requests. The whole text goes through
  the credential redaction of `lib/store.js`.
- **The model of a step is for that step.** dsh saves a selected model as the
  one that person's new chats start with. When a step has a model of its own,
  or is retried on the second model, the person's own choice is read first and
  saved again right after the selection (`selectForStep` in `index.js`; two
  steps that start together take turns). So a step or a retry on the paid
  model does not move new chats to it. When dsh holds no choice of that person,
  nothing is saved again; when the choice cannot be saved again, the Host log
  says so. Choosing the model of a step has a time limit of about
  30 s; past it, the model counts as not available. A step whose model is not
  available runs on the chat's default model and says so, but a retry on the
  second model is then not run (the step stays failed), and a step marked
  `modelOnly` is not sent (see below). A step marked `modelOnly` is never
  retried on the second model.
- **For a module that starts missions itself** (Foundry does, no form offers
  these): a step with `verbatim: true` is sent exactly as written, with no role
  text, no context of earlier steps and no trailer, and may be 200,000
  characters long, and a workflow with such a step holds at most 400,000
  characters of instructions in all its steps together; a step with a model
  and `modelOnly: true` runs on that model or is not sent at all (the run
  fails and says why, where another step would run on the default model and
  say so); a mission with `quiet: true` runs like any other and puts no row in
  the Inbox, whatever its end; `mission.closeSessions` archives the chats the
  runs of a mission worked in, their work stopped first, as the sidebar does
  it (an archived chat takes no further step, and nothing is erased; it
  answers `{closed, failed}`, and 503 on a host that cannot archive); and
  `mission.remove` takes a mission and its finished runs out of the state
  (refused while a run of it is not finished). `mission.closeSessions` leaves
  alone a chat a person attached to the mission by hand, unless a run worked
  in it. It knows that from the timeline of the mission, which keeps its last
  200 events: an attachment older than that is no longer known as one made by
  hand.

The responsive client exposes these operations through forms, a checks editor,
workflow step/input editors, source-session drafts, receipts and recovery controls.

## Integration

The Host registers `ctx.vertexMissions` with `{ready, state(), act(body)}`. Other
bundles can consume the `attention` array returned by `state()` without coupling
their UI to workflow internals. The authenticated routes are:

| Route | Result |
| --- | --- |
| `GET /api/missions/state` | `{missions,workflows,runs,archivedRuns,attention,options:{workspaces},active}` |
| `POST /api/missions/act` | Action-specific `{mission}`, `{workflow}`, `{draft}`, `{run}` or preview |

Actions:

- `mission.create {mission}`; `mission.update {id,revision,mission}`;
  `mission.start {id,revision}`; `mission.attach {id,revision,sessionId}`;
  `mission.verify {id,revision,sessionId?}`;
  `mission.schedule {id,revision,enabled,kind:'daily'|'weekly',time,weekday?,timeZone}`;
  `mission.export {id}` gives `{filename,package}`; `mission.import {package}`.
- `workflow.save {id?,revision?,name,inputs,steps,note?}`;
  `workflow.draftFromSession {sessionId,name?}`;
  `workflow.fromSession {sessionId,name,steps?,inputs?}`;
  `workflow.run|workflow.dryRun {id,version?,inputs}`.
- `run.continue|run.cancel|run.archive|run.unarchive {id,revision}`;
  `run.report {id}` gives `{filename,markdown}` for a finished run;
  `run.resolve {id,revision,stepId,resolution:'completed'|'not_executed'|'abandon',note}`.
- `changes.add {id,revision,change:{id?,repo,number,head,dependsOn?,requireMerged?}}`;
  `changes.refresh {id,revision}`; `changes.remove {id,revision,changeId}`.
- `incident.event {id,revision,message,source,observedAt?}`;
  `drift.compare {id,revision,source,desired,observed}`.

Ready-made missions, chains and comparison:

- `mission.fromGallery {templateId}` makes a draft from one of the ready-made
  missions of `gallery.js` (the cards are `state.gallery`). Each entry is a
  mission file read through `portable.js`, so the result is always a draft and
  nothing is started.
- `mission.chain {id,revision,afterId|null}` links a mission to another one: it
  starts when a run of that one ends `verified`, and after nothing else (not a
  failed, cancelled, uncertain or unverified run, and not a run that ended
  before the link was made). A link that would loop is refused. Each verified
  run is written as answered before anything starts, so it starts the mission
  once; a start that was cut is not done again. Both timelines record it
  (`chain.fired` and `chain.started`, or `chain.notFired` and `chain.skipped`
  with the reason). The link stays on this machine: it is not in a mission file.
  A mission made from an issue is verified after its run ended, when its pull
  request is merged: `issueTick` then writes `verifiedLater = {at, why}` on its
  last run (only when that run ended `unverified`), and the chain starts at
  that moment, once, like for a run that ended verified.
- `run.compare {a,b}` compares two runs of the same mission or workflow:
  `{comparison, filename, markdown}` (`compare.js`).

Waiting for a person (`wait.js`):

- A step with `waitForGo: true` is not started by the runner. The run stops
  before it with the status `waiting` and `run.wait = {stepId, askedAt, until,
  limitMinutes}`, and the attention list says what the step is about to do.
  `waiting` is the status the harness already notifies about.
- `run.go {id,revision}` starts the step and the run goes on. `run.stop
  {id,revision}` ends the run `cancelled`: the step is never started.
- `waitLimitMinutes` (optional, 1 to 10,080) ends a wait nobody answered as not
  approved, the same end as Stop. `waitTick` looks every 30 seconds, and reads
  the store, so a limit that passed while the harness was down applies when it
  is back.
- The answer stays on the step (`step.go = {askedAt, answer, at}`) for the run
  report. Nothing runs while a run waits, so the time budget does not move.
- The setting is part of a step's definition: it is in the editor, in a mission
  file and in a shared workflow.

Numbers per mission (`numbers.js`):

- `state.numbers = {key, days: 30, at, rows}` has one row per mission for the
  runs created in the last 30 days: `{id, title, runs, ended, verified, rate,
  medianMs, medianText, tokens, untracked}`. The share is over the runs that
  ended verified, failed or unverified (a run verified after its end counts as
  verified). The time is the median of what the steps spent running. `rate`,
  `medianMs` and `tokens` are null when nothing recorded says them: the page
  shows a dash, never a zero.
- The table is kept between two changes: it is computed again only when a run
  or a mission changed (their revisions) or the hour turned.
- `numbers.csv` returns `{filename, csv}` with the same rows.

A mission definition is `{title,objective,kind:'task'|'incident'|'drift',workspaceId?,
cwd?,checks?,steps?,capabilityProfileId?,environmentId?}`. A step is
`{id,title,prompt,dependsOn:[],checks:[],workspaceId?,cwd?,capabilityProfileId?,environmentId?}`.
Workflow inputs are `{name,label,type:'string'|'number'|'boolean',required?,default?}`.

A receipt is `{status:'verified'|'failed'|'unverified',checkedAt,checks:[{id,label,
kind,status:'passed'|'failed'|'unknown',evidence}]}`. Runs also use `queued`,
`running`, `waiting`, `interrupted`, `uncertain` and `cancelled`. The attention
projection contains stable IDs, type, title, explanation, session/mission/run IDs,
revision and suggested review/resolve action.

Optional integrations:

- `vertexCapabilities.bindSession` is required when a step names a capability
  profile; unavailable enforcement prevents prompt dispatch.
- `vertexRuntime.prepareEnvironment` prepares the selected environment before
  session creation; `bindSession` preserves inherited local worktrees and is required when a step names an environment;
  there is no local execution fallback. `readFileForSession` supplies remote
  file evidence. Remote Git checks currently remain explicitly unverified.
- The model queue of the core (its `vertexCompute` service) assigns created
  sessions to the background lane. Without that service scheduling stays normal.

## Acceptance checks

Checks are implemented in `automations/acceptance.js` and shared with Automation
Tasks. Supported kinds: `file_exists`, `file_contains`, `json_equals` (RFC 6901
pointer plus an expected JSON value), `sha256`, `git_clean`, `git_commit`,
`http_status`, `http_json`, `github_pr`. Paths stay relative to the session's
resolved worktree; symlink escapes are rejected. File/HTTP contents are bounded to
2 MiB. Network checks are read-only GETs with bounded timeouts and no redirects.
GitHub authentication uses the current user's Git credential helper; credentials
never enter receipts. More than 100 CI results is treated as incomplete evidence.

This is evidence of the checked state at the recorded time, not a guarantee that
an external system cannot change afterward. File receipts retain hashes and
metadata rather than file contents. Run definitions/checks are copied before
execution. PR checks refuse a changed head until the expected commit is updated.

## Storage and lifecycle

`$DSH_HOME/missions/state.json` is mode 0600 in a mode-0700 directory. Writes are
serialized and atomic; failed writes never publish a partial in-memory mutation.
A corrupt/unsupported store fails visibly rather than being overwritten.

The limits are 300 missions, 200 workflows, 1,000 retained runs, 30 steps and
30 checks per definition, and a six-hour follow-up window per step. Completed
runs can be archived without deleting evidence; archived runs remain in the
retention count and can be restored through `run.unarchive`. Reusable workflow versions are immutable.
No background dispatch resumes across host restarts without reconciliation.

## Verification

```sh
node missions/test.mjs
node automations/test.mjs
node automations/verification.test.mjs
# With playwright and esbuild installed in a development node_modules:
VERTEX_TEST_NODE_MODULES=/path/to/node_modules node missions/client.test.mjs
```

The suite covers real files and Git repositories, symlink containment, remote
verification without local fallback, typed inputs and DAGs, exact-commit PR/CI
checks, immutable workflow versions, driver failures, restart reconciliation,
capability enforcement before dispatch, sourced incident/drift evidence and route
validation. The Chromium test renders the real client against the real mission
service with a controlled Session API, including workflow preview and mobile fit.
