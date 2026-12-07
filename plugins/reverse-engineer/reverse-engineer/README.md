# Reverse Engineer mode

> **On a dsh of your own.** Needs nothing else: REA's MCP server is fetched with `npx rea-agents` on first use (set `REA_CHECKOUT` to use a checkout instead). Install it with `investigation-lab` for the Investigations page.

An agent preset for DeepSeek Harness: the `reverse-engineer` mode offered by the
Web new-session picker, next to Standard, PTC, Minimal, Creator and Red Team. A
Reverse Engineer session answers questions about shipped artifacts and live
runtimes with [REA](https://github.com/morluto/rea) - a binary, an application
bundle, an archive, a website or a running process - and its output is Evidence
rather than a diff.

The persona carries that stance, REA's skill carries the workflows, and REA's
MCP server carries the tools. Install it like any dsh plugin: `dsh plugin --profile web add` with this folder's
git spec (see `docs/plugins-only.md` at the root of this repository).

## What it mounts

| Row | Why |
|---|---|
| `@deepseek-ai/dsh-persona` | Analyst persona plus the evidence, inference and unknown rules that the tools cannot enforce. |
| `@deepseek-ai/dsh-agent-instructions` | The investigated workspace's own instructions still apply. |
| `@deepseek-ai/dsh-time-context` | Durable time context for captures and reports. |
| `@vertex-harness/rea-reverse-engineer/isolated` | Lazy per-session MCP workers; `rea_tools`, `rea_call`, and `rea_close` exist only in this mode. Uses the pinned dsh MCP result adapter. |
| `@deepseek-ai/dsh-tool-bash` / `tool-pwsh` | CLI fallback (`rea` commands), engine launchers, and the ordinary shell work around an investigation. |
| `@deepseek-ai/dsh-tool-fs`, `tool-fs-search` | Read the target's shipped files, exported reports and Evidence bundles. |
| `@deepseek-ai/dsh-tool-jobs` | Long-running CLI analysis in the background. |
| `@deepseek-ai/dsh-skill-filesystem`, `tool-skill` | The REA skill and its references (`skills/reverse-engineer-anything`), plus any skills the investigated repository carries. |
| `@deepseek-ai/dsh-compaction-basic`, `command-compact`, `tool-result-pruner` | REA Evidence is large; compact earlier, with a threshold above the skill body so loading the skill is never trimmed. |
| `@deepseek-ai/dsh-tool-subagent*` | Independent questions become independent workers, as the skill's staged workflow asks. |
| `@deepseek-ai/dsh-tool-ask-user`, `tool-todo`, `tool-web`, `tool-present` | Settle an ambiguous target, keep the finding ledger, check upstream docs, deliver reports. |
| `@deepseek-ai/dsh-command-goal`, `tool-goal`, `plan-mode` | Long investigations, and an investigation plan that names the target, questions, Evidence and unknowns. |

The tools are scoped to the preset, so other sessions do not pay for them.

## The catalog decision

REA can advertise its whole tool inventory, or a hot/cold catalog that starts
with five tools (`binary_session`, `open_binary`, `close_binary`,
`get_evidence_bundle`, `discover_tools`) and loads the rest on demand through
`discover_tools`. The launcher prefers the hot/cold catalog. The harness exposes
only three wrapper tools regardless of upstream catalog size:

| Launch | Initial `tools/list` |
|---|---|
| A built REA checkout (what the mode prefers) | 5 tools, about 17 KB with compact schemas |
| A built checkout, complete catalog | 252 tools: about 408 KB with compact input and output schemas off, about 4.6 MB with output schemas |
| Published `rea-agents@6.8.0` (fallback) | 229 tools: about 302 KB with output schemas off, about 3.5 MB with them on |

The wrapper keeps upstream catalog schemas out of every model request.
`rea_tools {query, cursor}` returns only names, descriptions, and input schemas,
12 tools per page; `rea_call {tool, arguments}` invokes a tool in the caller's
worker. The SDK handles output schemas and image projection through the existing
dsh adapter. A cold tool can be loaded by calling REA's `discover_tools` through
`rea_call`, then refreshing `rea_tools`.

The hot/cold catalog and the `compact` output-schema profile are in the REA
checkout but **not** in the published `rea-agents@6.8.0` package, which rejects
`compact` outright (`REA_MCP_OUTPUT_SCHEMA_PROFILE` accepts only `full` or
`off`) and ignores `REA_MCP_TOOL_CATALOG_PROFILE`. `bin/rea-mcp.mjs` therefore
looks for a built checkout - `REA_CHECKOUT`, then `~/repos/<owner>/rea` and
`~/workspace/rea` - and falls back to the published package, where it sets
`REA_MCP_OUTPUT_SCHEMA_PROFILE=off` and the persona tells the agent to use the
advertised catalog directly.

The REA skill body is about 42,800 characters (roughly 11k tokens), larger than
the hot catalog. It is loaded once before the first analysis and is the
dominant first-request cost; the tool-result pruner threshold sits above it so
compaction never trims it.

## The skill copy

`skills/reverse-engineer-anything` is a copy of
`.agents/skills/reverse-engineer-anything` in the REA repository, which is the
source of truth and the copy `rea setup` installs. The bundle ships its own copy
so the mode works without a checkout on disk. Refresh it after the
skill changes in REA:

```sh
plugins/reverse-engineer/reverse-engineer/sync-skill.sh /path/to/rea-checkout
```

## Deployment

- Install it with the sibling `investigation-lab` bundle. The isolation plugin writes to that
  bundle's notebook store through `store.js`, a copy of `investigation-lab/store.js`
  (an installed package reaches nothing outside itself; `isolated.test.mjs` fails
  when the two differ). Both copies share one store per process.
- Once installed as `@vertex-harness/rea-reverse-engineer` and selected, the mode
  appears in the new-session picker after dsh restarts.
- The MCP server uses a built REA checkout, when there is one, for the hot/cold
  catalog (`npm ci --include=dev && npm run build:cached` in the checkout).
  Without one the mode still works, with the published package and its larger
  catalog; `REA_CHECKOUT` overrides the search when a checkout lives elsewhere.
- Native deep analysis still needs the person's own Hopper, Ghidra, IDA or Kuna;
  static JavaScript, .NET, archive and artifact inspectors need none.

## Independent workers and durable notebooks

`isolated.js` keys workers by the authoritative executing agent's `session.id`;
there is no model-supplied worker/session selector. A parent and every subagent
have separate stdio processes, active targets, and REA evidence ledgers. Calls
within a session are serialized, so parallel requests cannot switch its target
while another analysis is executing.

Mounting a preset revision starts zero workers. First discovery or execution
starts that chat's worker. `rea_close` closes it explicitly; unloading the plugin
closes all its processes. Workers expire after 30 minutes idle and at most four
can remain active per plugin instance. Busy workers are never evicted to make
room. A queued cancellation returns promptly and does not run the queued tool.
An aborted or timed-out tool operation is recorded with unknown outcome and its
worker is closed; the operation is never automatically replayed.

Each settled REA result is copied into the sibling `investigation-lab` store.
The Investigations page adds observations, inferences and unknowns with sources,
keeps revisions, and exports notebooks. This store survives worker teardown;
the worker's live target and REA's full retained evidence do not. A persistence
failure adds a warning to the successful result rather than hiding the completed
operation or encouraging a duplicate invocation.

## Verification

```sh
node --test reverse-engineer/isolated.test.mjs
node --test reverse-engineer/protocol.test.mjs
```

The protocol test requires the pinned dsh packages to be resolvable. It starts
two real stdio fixture processes through the actual launcher and MCP SDK,
verifies independent target state and process IDs, checks process termination,
and mounts the plugin with dsh's actual tool-definition/result adapters. The unit
tests cover serialized calls, caps, idle expiry, cancellation, failed startup,
source validation, stale notebook edits, and durable evidence. The published
fallback is pinned to `rea-agents@6.8.0`; full native engines still require a
separate integration test with the user's installed analysis tools.

## Limits

- Workers and native engines execute locally on the harness machine.
- A worker that expires or is explicitly closed loses volatile REA state; reopen
  the target for later analysis and export a full bundle before closing it.
- Some large results are previewed in the notebook. Its truncation flag and hash
  distinguish a retained preview from the full REA evidence bundle.
- Four workers is a per-plugin-instance bound. Retained old preset revisions
  can have their own workers until idle expiry; new revisions start none eagerly.

## Changing the mode

The persona is the `persona` row's `prefix` and `suffix` in
`cordis.patch.yml`; the tool set is the row list beside it. Keep the catalog
small: every mounted tool costs context in every request of every session using
this mode. After editing, restart the harness (or toggle the bundle) and start a
new session to see the new composition; existing sessions keep the preset
revision they started with.
