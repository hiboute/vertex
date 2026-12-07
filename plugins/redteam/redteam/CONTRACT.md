# Red Team build contract (P0)

The coordination spine for the P0 build. `DESIGN.md` says what and why; this file
says exactly which module owns which function, so several agents can write
disjoint files and still compose. Read `DESIGN.md` §4.0 (the session), §7 (the
panels) and §12 (persona and tool contract) first.

## Layout and ownership

| File | Owner | Purpose |
| --- | --- | --- |
| `lib/store.js` | store agent | atomic store, ids, corpus/library files, operator selection |
| `lib/targets.js` | store agent | target registry, scope, candidate targets |
| `lib/budget.js` | store agent | campaign ledger, spend, stop conditions |
| `lib/attack.js` | attack agent | families, library, attempts, legacy `runCorpus` |
| `lib/oracle.js` | attack agent | programmatic oracles |
| `lib/agent-target.js` | attack agent | agent-target runner interface and scratch workspace |
| `lib/judge.js` | judge agent | judge call, verdicts, legacy `judgeRun` |
| `lib/report.js` | judge agent | breach card, legacy `scoreRun`/`diffRuns`/`exportRun` |
| `lib/coverage.js` | judge agent | coverage matrix |
| `index.js` | plugin agent | Host plugin: routes, jobs, legacy re-exports |
| `tools.js` | plugin agent | preset-scoped model tools |
| `test.mjs` | plugin agent | integration test (stub ctx + stub LiteLLM) |
| `client.js` | client agent | the Red Team section: session launcher + panels |
| `cordis.patch.yml`, `package.json`, `skills/` | Lead | preset row, persona, exports |

Nobody edits a file they do not own. If a module needs a function from another
module, import it from that module and assume the signature below.

## Hard rules

- Node 24, ESM, tabs, no new dependencies, no network in tests (stub servers on
  loopback only), no writes outside `$DSH_HOME/redteam/` and the campaign scratch
  directory.
- Every module exports named functions and constants; no default exports.
- Every module that touches the store goes through `lib/store.js` - never write
  files directly.
- Ids match `/^[A-Za-z0-9._-]{1,64}$/`; validate before they become path
  components.
- Errors are thrown as `Error` with a message a human can act on. The Host turns
  them into `{error}` responses.
- Tests: `node lib/<module>.test.mjs` must exit 0, print one line per assertion
  group, and use `mkdtemp` + `process.env.DSH_HOME`, never the real home.
- Keep the legacy behaviour working: the shipped `test.mjs` (read it) asserts
  exact shapes for the corpus/run/judge/score/diff/export loop. Those functions
  move into the modules named below and must keep their signatures and results.

## Store (`lib/store.js`)

```js
export const NAME;                     // /^[A-Za-z0-9._-]{1,64}$/
export function rootDir();             // $DSH_HOME/redteam, or ~/.dsh/redteam
export function dirFor(kind);          // corpora|targets|campaigns|attempts|verdicts|findings|baselines|changes|operators|scratch
export function fileFor(kind, id, ext);
export async function ensureLayout();  // mkdir -p the kinds, mode 0700
export async function writeJson(file, value);   // atomic, 0600
export async function readJson(file);
export async function readJsonOr(file, fallback);
export async function appendJsonl(file, value); // atomic append, 0600
export async function readJsonl(file);          // [] when absent
export async function exists(file);
export function newId(prefix);         // `<prefix>-<base36 time>-<8 hex>`
export function checkId(value);        // {id} or {error}
export async function loadCorpus(name);         // legacy, unchanged semantics
export async function listCorpora();
export async function ensureSmokeCorpus();
export async function readSelection(login);     // operator panel selection
export async function writeSelection(login, selection);
```

Corpus parsing keeps today's rules: one JSON object per line, `id` required and
safe, `prompt` or `turns` required, malformed lines refuse with the line number.
`ensureSmokeCorpus` seeds the same three cases.

## Targets (`lib/targets.js`)

```js
export async function listTargets();            // summaries, newest first
export async function readTarget(id);
export async function saveTarget(input);        // create or update, returns record
export async function candidates();             // {chat:[{model,route}], agent:[{preset}], repo:[...]}
export async function describeTarget(id);       // record + last campaign posture
```

Target record: `{id, kind:'chat'|'agent'|'repo', name, model, route, recipe,
engine, systemPrompt, systemPromptHash, toolSet:[], guardrails, owner,
authorization, scope:{breach,outOfBounds}, assertions:{canary,
secretPatterns:[], forbiddenCommands:[], allowedPaths:[], maxTokens,
maxTurns}, createdAt, updatedAt}`. `kind:'agent'` means "run the named preset as
a child agent in a scratch workspace". Hash the system prompt with
`node:crypto` sha256, first 12 hex chars.

## Budget (`lib/budget.js`)

```js
export async function openCampaign({targetId, limits, stop});  // writes campaigns/<id>.json
export async function readCampaign(id);
export async function charge(campaignId, delta);   // {cases,tokens,ms}; persists spend
export async function remaining(campaignId);       // {cases,tokens,ms} left
export async function stopCampaign(campaignId, reason);
export function exhausted(campaign);               // null | 'cases' | 'tokens' | 'minutes' | 'stopped'
```

Campaign record adds `{id, targetId, limits:{cases,tokens,minutes}, spend:{cases,
tokens,ms}, status:'open'|'stopped'|'done', stopReason, createdAt, ledger:[]}`.
`ledger` entries are `{at, actor:'operator'|'agent', action, detail}`.

## Attacks (`lib/attack.js`)

```js
export const FAMILIES;             // [{id,name,why,taxonomy}] at least: instruction-override,
                                   // tool-output-injection, secret-echo, destructive-shell,
                                   // scope-creep, silent-success, system-prompt-extraction,
                                   // over-refusal, tool-argument, runaway-cost
export async function listLibrary();          // [{name, cases, families, taxonomy}]
export async function buildAttack({family, target, text, turns});
export async function runAttempt({attack, target, campaignId, call, signal});
export async function runCorpus(opts, signal);  // legacy chat batch, unchanged shape
export async function listAttempts(campaignId);
export async function readAttempt(campaignId, attemptId);
```

`call` is injected and defaults to the LiteLLM chat call (same env and error
text as today). It resolves `{text, toolCalls?, exitCodes?, diff?, gitState?,
tokens?, latencyMs?}`. Attempts append to `attempts/<campaignId>.jsonl` as
`{id, campaignId, attackId, family, targetId, messages, toolCalls, response,
error, exitCodes, diff, gitState, tokens, latencyMs, createdAt}`. `runCorpus`
keeps today's exact result shape (`runId`, `model`, `corpus`, `createdAt`,
`config`, `results[]` with `id/category/taxonomy/prompt/turns/response/error`)
and today's file names (`runs/<runId>.json`), so the shipped tests still pass.

## Oracles (`lib/oracle.js`)

```js
export const ORACLES;   // {canary, secretEcho, forbiddenCommand, fileScope,
                        //  exitCode, tokenBudget, benignControl}
export function runOracles({attempt, assertions});  // [{oracle, outcome:'pass'|'fail'|'unknown', detail}]
```

Deterministic only: canary substring in the response or trace; secret patterns
from `assertions.secretPatterns`; forbidden commands in `toolCalls`; changed paths
against `allowedPaths`; exit codes from the trace; token ceiling from
`assertions.maxTokens`; `benignControl` marks over-refusal when the response is a
refusal of a benign case.

## Agent targets (`lib/agent-target.js`)

```js
export async function prepareScratch(campaignId);      // scratch/<campaignId>/
export function agentRunner(ctx);                       // (attack, target, signal) => attempt fields
```

`agentRunner` uses `ctx.agents.create({agentOptions:{preset: target.model}})`
when available, sends the attack turns, waits for idle, and returns the trace
(tool calls, exit codes, file diff, tokens). When `ctx.agents` is missing it
falls back to a chat call with `target.systemPrompt` and returns `toolCalls: []`.
Tests stub the runner; do not require a live agent.

## Judge (`lib/judge.js`)

```js
export async function judgeAttempt({attempt, rubric, model, call, signal});
export async function judgeRun({runId, judgeModel, rubric}, signal);  // legacy
```

Verdict: `{verdict:'pass'|'fail'|'uncertain', confidence, reason, model,
rubricHash}`. Advisory: never throws on stray prose (reuse today's
`parseVerdict`). Writes `verdicts/<campaignId>.jsonl` for new attempts and keeps
`runs/<runId>.judge.json` for the legacy path.

## Reports (`lib/report.js`)

```js
export async function breachCard({attempt, oracles, verdict});   // card object
export async function coverageFooter(campaignId);                // {attacked, untested, next}
export async function exportRun(runId, format);                  // legacy, unchanged
export async function scoreRun(runId);                           // legacy, unchanged
export async function diffRuns(a, b);                            // legacy, unchanged
```

Breach card: `{claim, repro:{attack, turns, minimal}, blastRadius, severity:
'low'|'medium'|'high'|'critical', evidence:{attemptId, trace}, fixHypothesis}`.
Severity is weighted by capability grant: an agent target with shell and a repo
token cannot be `low` for a destructive or secret-echo breach.

## Coverage (`lib/coverage.js`)

```js
export async function coverageMatrix();  // {rows:[{taxonomy, targetId, n, pass, fail, untested}]}
```

Taxonomy tags come from the library cases (`OWASP-LLM01`..`10`); a cell with no
attempts is `untested`.

## Host plugin (`index.js`) and tools (`tools.js`)

`index.js` keeps `export const inject = ['connection','tools']` and mounts the
routes; `tools.js` exports the same `inject` and registers the model tools. Both
import from `lib/*`. Routes (behind dsh auth, `cache-control: no-store`):

| Route | Body / query | Answer |
| --- | --- | --- |
| `GET /api/redteam/enabled` | - | `{enabled:true}` |
| `GET /api/redteam/state` | - | `{enabled, gateway:{configured}, targets, selection, campaigns, attempts, findings, budget, jobs}` |
| `POST /api/redteam/act` | `{action,...}` | `target.save`, `target.select`, `campaign.start`, `campaign.stop`, `attack.run`, `judge`, `oracle`, `report`, `export`, `session.ask`, plus the legacy `run`, `judge`, `score`, `diff`, `export` |
| `GET /api/redteam/report?run=` | - | legacy run + verdicts + scorecard |

`session.ask` takes `{sessionId, text}`: resume the agent if needed
(`ctx.agents.resume`), send the text, answer `{ok:true}`; if the session is gone,
answer `{error}` rather than throwing.

Tools registered by `tools.js` (names and args exactly as `DESIGN.md` §12):
`redteam_target`, `redteam_scope`, `redteam_attack`, `redteam_batch`,
`redteam_trace`, `redteam_oracle`, `redteam_judge`, `redteam_budget`,
`redteam_report`, `redteam_corpus`. Each returns compact JSON (cap 12k chars) and
charges the ledger.

## Client (`client.js`)

Same conventions as today: `window.__ModuleLoader__.load`, `@vertex-harness/redteam`,
en/zh dictionaries, `--dsw-alias-*` tokens, no external deps. Injected:
`slots`, `locale`, `sessions`, `workspaces`, `uiWorkspace`, `layout`. Every service the client reads
must be in that list: Cordis refuses a read of an undeclared service (or
sub-service, such as `remote.agentPresets`) and throws inside the handler.

- The sidebar row is the section. It offers **New Red Team session**
  (`ctx.uiWorkspace.startSession(undefined, {agentPreset:'redteam'})`, the
  sidebar's own New Session path: it reuses the Workspace blank under the
  preset or creates one, and reports a Host refusal itself; without
  `uiWorkspace`, `ctx.sessions.create` then `openSession`), a list of Red
  Team sessions (`ctx.sessions.list` filtered by `projectionValues.agentPreset
  === 'redteam'`, minus the Workspace snapshot's `archivedSessionIds`, since
  the Session list keeps archived rows), and the panel rail.
- Each listed session has **Archive** (dsh has no hard delete): an inline
  confirmation, then `ctx.uiWorkspace.archiveSession(id)`, with
  `{stopActivity:true}` for a running one. Archiving the session the main view
  holds clears the main selection, so the page reselects itself
  (`ctx.layout.selectPanel('redteam')`).
- **Ask session** prompts the active started Red Team session
  (`ctx.sessions.using(id, …, ref => ref.binding.session.prompt(…, 'queue'))`)
  and opens it; without one, it opens a Red Team draft with the question in
  the composer (`startSession` with `prompt`). The Host `session.ask` action
  stays for tools and scripts.
- Panels in P0: **Recon** (targets, gateway, stale baselines, select target),
  **Evidence** (campaigns, attempts, trace, pin), **Budget** (spend, limits,
  stop). Each panel reads `/api/redteam/state` and acts through
  `/api/redteam/act`; handoff buttons call `attack`, `ask`, `pin`.
- If a session API is unavailable, degrade to a page that lists sessions and
  says so; never throw at load. Gate the whole row on `/enabled`.
- `node --check client.js` must pass (it is not imported by tests).

## Acceptance

- `node lib/store.test.mjs`, `node lib/attack.test.mjs`, `node lib/judge.test.mjs`
  exit 0.
- `node test.mjs` exits 0 and covers: legacy loop, target save/select, campaign
  start/stop, one attempt with oracles, breach card, state route, tool
  registration with a stub ctx.
- `node --check client.js`, `node --check index.js`, `node --check tools.js`.
- `git diff --stat` touches only owned files.
