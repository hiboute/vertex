# git-workspace: clone a GitHub repository into a new workspace

A DeepSeek Harness plugin that replaces the shipped folder picker behind
"Add workspace…" with one dialog offering two paths: clone a repository from
GitHub (public or private), or pick an existing folder on the host.

The dialog is the only workspace picker: the plugin registers at priority
`-1000` in `sidebar.workspaces.directoryFlow`,
`conversation.hero.workspace.directoryFlow` and, from dsh 0.2.3-alpha.4,
`workspace.picker.directoryFlow` (the hole under the `workspace.picker`
Factory that other plugins render), which shadows the shipped occupant
without touching it.

## What it does

- **Clone from GitHub.** Accepts `owner/repo`, an `https://` URL, or an
  `ssh://` / `git@host:owner/repo` remote. The destination defaults to
  `~/repos/<owner>/<repo>` and can be overridden per clone. A destination
  that already holds a clone of the same repository is opened as is (picking
  a repository again just reopens it, as in the Claude app); any other
  non-empty destination is refused, and a failed clone removes the directories
  it created. `depth` above zero makes clones shallow.
- **No branch at clone time.** The clone stays on its default branch; each
  session picks its own branch in the composer and works in its own worktree
  (see `git-pr-status`). The route still accepts `branch` for API callers.
- **Repository list.** Once signed in, the dialog lists the account's
  repositories (owner, collaborator and organization memberships) with a
  filter, a Private badge, and paged "Load more", so a repository is picked
  instead of typed. Manual URL entry stays available.
- **Sign-in.** GitHub OAuth device flow: the dialog shows a code, opens
  github.com/login/device, and polls until approval. The token is stored on the
  Host at `$DSH_HOME/git-workspace/github.json` (mode 0600, directory 0700),
  never sent to the browser. `GITHUB_TOKEN` / `GH_TOKEN` in the Host
  environment take precedence and cannot be signed out from the dialog.
- **Token fallback.** A pasted personal access token is accepted as well, for
  fine-grained tokens or an account whose app installation does not cover
  private repositories.
- **Folder tab.** Browses the host filesystem through the workspace service,
  with breadcrumbs and new-folder creation.

## Wiring

The bundle is a `link:` dependency of the web profile: the profile's
`package.json` lists `@local/git-workspace` under `dsh.profile.bundles` and
resolves it through `node_modules/@local/git-workspace`. `cordis.patch.yml`
inserts the plugin row and carries its configuration:

| key | meaning |
| --- | --- |
| `defaultRoot` | directory clones land under (`~/repos`) |
| `depth` | `> 0` clones with `--depth`; `0` keeps full history |
| `clientId` | OAuth App client id used by the device flow; the app must have "Enable Device Flow" ticked |
| `scope` | requested OAuth scope (`repo`) |

The client secret is not used: the device flow authenticates with the client id
alone.

## Credentials from the deployment

The environment can carry GitHub App credentials, which entrypoint.sh turns into
git credentials for the agent's own shell:

| variable | meaning |
| --- | --- |
| `GIT_APP_ID` | GitHub App id; an OAuth client id (`Iv…`/`Ov…`) in this variable overrides `clientId` for the device flow |
| `GIT_APP_SECRET` | the app's private key (PEM, `\n` escapes allowed) |

`git-credential.mjs` is installed as git's credential helper for github.com and
mints a cached installation token on demand from those variables, or answers
with the token the dialog's sign-in stored when no private key is present. That
lets the agent clone and push private repositories without signing in, and the
dialog's clone falls back to it when nothing is stored. The token cache lives at
`$DSH_HOME/git-workspace/app-token.json` (0600) and refreshes before expiry.

## Host routes

All under Connection's authentication fence:

| route | purpose |
| --- | --- |
| `GET /api/git-workspace/config` | `defaultRoot`, `depth`, sign-in summary |
| `GET\|DELETE /api/git-workspace/auth` | sign-in state; delete signs out |
| `POST\|GET\|DELETE /api/git-workspace/auth/device` | start, poll, cancel a device flow |
| `POST /api/git-workspace/auth/token` | store an operator-supplied token |
| `GET /api/git-workspace/repos` | the account's repositories, paged |
| `POST\|DELETE /api/git-workspace/clone` | start a clone; delete cancels it |
| `GET /api/git-workspace/status` | progress of a clone job |

## Test

`test.mjs` drives the Host route handlers through a stub context against real
git and a temporary filesystem, and stubs the GitHub HTTP calls. It clones
`octocat/Hello-World`, so it needs network access:

```sh
node test.mjs
```

It writes to `/tmp/gw-test-repos` and `/tmp/gw-home`, and exits explicitly
because pending device flows keep timers alive.
