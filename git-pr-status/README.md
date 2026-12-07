# git-pr-status: a branch per session, and its pull request above the composer

A DeepSeek Harness plugin that does what the Claude app does once an agent has
opened a pull request: a chip above the composer shows the pull request's
number, its branch and its live state (Open, Draft, Merged, Closed), its merge
conflicts and its CI checks, links to it on GitHub, keeps itself up to date,
and merges it. Its X hides it for that pull request (per browser); a new pull
request shows again.

It also gives every new session in a repository its own branch, in its own
worktree, so sessions never share (or fight over) the clone's checkout.

The environment service can explicitly disable this behavior: SSH-bound
sessions never create local worktrees, and a Server environment's **Worktree
off** setting applies to sessions created by API/workflows as well as the picker.
Without an environment binding, the existing branch choices apply unchanged.

## A branch per session

A new session whose folder is the top of a GitHub clone (a workspace) gets,
on its first model step, a worktree at
`<clone>/.agents/worktrees/<branch>` (the pool dsh's own worktree tool uses,
ignored by git), and the session moves there through dsh's
`workingDirectory.set`, so the model is told where it now works. The clone's
own checkout is never touched.

Which branch, picked in the composer toolbar before the first message (the
button next to the permission mode, `conversation.input.left`):

- **New from main** (the default): branch `harness/<first words of the
  message>-<4 hex>` from `origin/<default branch>`, fetched first.
- **New from here** on any branch in the list: same, from that branch.
- An **existing branch**: checked out in its own worktree (tracking
  `origin/<branch>` when it only exists there), or the worktree that already
  has it.
- The **default branch** itself: no worktree, the session works in the clone.

The choice goes to `POST /api/git-pr-status/choice` (`{ sessionId, mode:
"new" | "existing" | "none", base | branch }`) and is kept in
`sessions.json`; the list comes from `GET /api/git-pr-status/branches?cwd=…`
(origin's branches, newest first, after a fetch at most once a minute). Once
the session has started, its branch is fixed (409). Subagents, sessions
already under way, and folders that are not the top of a clone (a subfolder,
an existing worktree) are left alone.

Before anything is cloned (the composer's Git source), `GET
/api/git-pr-status/branches?repo=owner/name` answers `{ repo, defaultBranch,
branches: [{ name, at, pr: { number, state } | null }] }` from the GitHub API:
the default branch first, then the most recently updated, at most 100. With a
token it is one GraphQL query (commit dates, the newest pull request of each
branch); without one, the REST API, which gives no dates (`at` is null). An
answer is reused for a minute per repository (`&refresh=1` asks again).

The environments bundle sets the same choice for a session started with a Git
source (`vertexBranches.choose(sessionId, choice)`), or, when the session does
not exist yet, leaves it for the next new session in that clone within 30
minutes (`vertexBranches.expect(path, choice)`, taken once; a newer expect
replaces it, and `vertexBranches.forget()`, called for a start without a Git
source, drops it). A server folder
without Worktree still gets its branch when a Git source was picked.

Cleanup: every 6 hours (and a minute after start), a worktree this plugin made
whose sessions have been idle for 7 days (no git activity in it, and nothing recorded for the
session) is removed with `git worktree remove`, only when `git status` is
clean and every commit is on the remote. An empty or pushed `harness/*` branch
is deleted with it; anything else stays. If one of those sessions is used
again, its worktree is recreated on its branch (from the local branch, then
`origin/<branch>`, then a fresh one from the default branch) before the next
model step, and the session moves back into it.

## Start a session from an issue or pull request

A new session whose folder is a GitHub clone shows the repository's open
issues and pull requests under the composer (Issues / Pull requests tabs, a
filter, a link to GitHub), like Claude Code on the web. **Start session** on
one puts it into the draft (title, link and body, up to 4000 characters) for
you to add to and send. For a pull request from the same repository it also
picks the PR's branch in the branch picker, so the session works in a
worktree on that branch; a pull request from a fork gets a note to fetch
`pull/<n>/head`, and an issue gets the usual new branch. The list disappears
once the session has started. Route: `GET /api/git-pr-status/github?cwd=…`
(30 newest of each, cached a minute per repository, `&refresh=1` to skip it).
The panel uses the start screen's only slot (`conversation.hero.options`) and
is portalled below the composer card.

## Create PR

Before the session has a pull request, a session branch with commits that are
not on its base (the branch it was made from, usually the default branch)
shows a bar above the composer with **Create PR** and **Draft**, like the
Claude app. Either one pushes the branch to `origin` (git's credential helper,
so the same GitHub sign-in as Add workspace) and opens the pull request
through the GitHub API, titled from the commits (one commit: its subject and
body; several: the first subject and a list of all of them). The chip then
shows the new pull request and it opens in a new tab. If one already exists
for the branch, that one is shown. Route: `POST /api/git-pr-status/create`
(`{ sessionId, cwd, draft }`); the session answer carries `create: { base,
ahead }` while the bar is offered.

## Merge, conflicts and CI

On an open pull request the chip shows what GitHub says about merging it:
**Conflicts** in red when the pull request cannot be merged because its branch
conflicts with the base, a CI badge (passing, failing, running, or
unavailable) from the head commit's check runs and commit statuses, and a
**Merge** button once GitHub has computed that the pull request is mergeable.
GitHub computes mergeability on demand, so the first answer after a push is
`mergeable: null` and the button stays disabled until a later poll has it.

**Merge** opens a confirmation: the merge method (squash by default, merge
commit, or rebase), the commit title (the pull request's title) and the commit
message (the branch's commit subjects), both editable, then Merge. The
explicit title and message matter here: this repository's rule is that a
squash merge into `main` carries no branch trailer, and GitHub's default
squash message would otherwise include the commits' bodies. A failing CI badge
warns but does not block; GitHub still refuses what branch protection forbids.

Route: `POST /api/git-pr-status/merge` (`{ sessionId, cwd, method, title,
message, sha }`). The Host half finds the session's pull request the way the
chip does, refuses (409) a pull request that is not open, already merged, or
in conflict, and calls `PUT /repos/{repo}/pulls/{number}/merge` with
`merge_method`, an explicit `commit_title` and `commit_message`, and the `sha`
the chip last saw, so a branch that moved meanwhile is not merged. The answer
is the new chip summary (state Merged). GitHub's refusals (405 for a pull
request it will not merge, 409 for a changed head) come back with its message.

A draft pull request shows **Ready for review** instead of **Merge**:
`POST /api/git-pr-status/ready` (`{ sessionId, cwd }`) calls
`POST /repos/{repo}/pulls/{number}/ready_for_review` and answers the new chip
summary (state Open), after which the Merge button and the CI badge appear.

## How the pull request is found

The Host half answers `GET /api/git-pr-status/session?sessionId=…&cwd=…`
(behind Connection's authentication, like every dsh route):

1. In the session's folder (its worktree, once it has one), git gives the `origin` remote (it must be a
   GitHub URL: https, ssh or scp form) and the branch checked out.
2. On a branch other than the default one, the newest pull request whose head
   is that branch, open or closed. It is remembered for the session in
   `$DSH_HOME/git-pr-status/sessions.json`.
3. Otherwise (back on `main`, detached HEAD, or a branch with no pull request
   yet), the pull request remembered for the session. So the chip stays when
   the agent switches back to `main` after pushing, and a session that never
   opened one shows nothing.

The state comes from `GET /repos/{repo}/pulls/{number}`, which also gives the
base branch, the head commit, `mergeable` and `mergeable_state`; answers are
cached 10 s per session. CI comes from `GET /repos/{repo}/commits/{sha}/check-runs`
and `/status`, aggregated into one state; a GitHub refusal (for instance a
GitHub App without *Checks: read*) shows as unavailable rather than failing
the chip.

GitHub token: `git credential fill` for github.com, which goes through
git-workspace's credential helper (GitHub App installation token from
`GIT_APP_ID`/`GIT_APP_SECRET`, or the token the "Add workspace" sign-in
stored), then that stored token (`$DSH_HOME/git-workspace/github.json`)
directly. Without a token, public repositories still answer. The token never
reaches the browser. Merging needs the App (or the sign-in) to have *Pull
requests: write*; without it GitHub answers 403 and the chip shows it.

## Client

The Client half fills the `conversation.input.dock` strip, the one the goal
bar uses, with one chip per session view. It reads the session's `cwd` from
the Session list, asks the Host every 15 s while the tab is visible, as soon as
a turn ends, and when the tab becomes visible again. Colors follow GitHub:
green open, grey draft, purple merged, red closed, red conflicts, red failing
checks, amber running checks.

## Wiring

Same as `git-workspace` and `mcp-connectors`: the `Dockerfile` copies this
folder to `/opt/harness/git-pr-status`, `entrypoint.sh` links it into the web
profile's `node_modules/@local/` and lists it in `dsh.profile.bundles`, and
`cordis.patch.yml` inserts the plugin row. No environment variables.

## Test

```sh
node test.mjs
```

It drives the routes and the first-step hook through a stub Cordis context
against a real git clone in a temp folder and a stub GitHub API on loopback
(no network): branches, worktrees, the chip, Create PR, the CI aggregation and
the merge route (including its refusals).
