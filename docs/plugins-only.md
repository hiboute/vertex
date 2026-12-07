# Plugins without the server (plain `dsh web`)

For one person on their own machine, Vertex Server is optional: stock DeepSeek Harness (`dsh web`) runs dsh plugins directly, and the Vertex plugins in this repository are ordinary dsh bundles. You keep a single-user dsh with the plugins you add, and lose what only the server does (several people, GitHub sign-in, the apps, the Plugins page).

## 1. Install DeepSeek Harness

```sh
npm install -g @deepseek-ai/dsh@0.2.3-alpha.4   # Node 24 or later
dsh web                                          # opens the Web UI
```

Add a model in Settings, Models, as dsh documents it. Vertex adds nothing here.

The plugins declare the dsh versions they were tested with in `engines.dsh` (today `>=0.2.2-rc.5 <0.2.3-beta.0`). `0.2.3-alpha.4` is the newest version they were checked against; upstream dsh is pre-stable and a newer one may break them.

## 2. Add plugins from Discover (the Vertex index)

Upstream dsh has a plugin market with custom indexes. Vertex publishes one, rebuilt at every change of this repository, with each plugin pinned to one commit.

1. In dsh Web: **Plugins**, **Experimental plugins**, turn on **Custom plugin indexes**.
2. In **Discover**, add the Vertex index. Either of these works:

   ```
   git+https://github.com/hiboute/vertex.git?path=index.json&ref=market
   https://raw.githubusercontent.com/hiboute/vertex/market/index.json
   ```

   The first reads the file from the repository's `market` branch through git; the second is the same file served directly (dsh refuses an index URL that redirects, which is why it is not a GitHub release asset).
3. Install plugins from Discover. Each install is pinned to an exact commit, and the plugin's page is its README at that commit.
4. Restart `dsh web`.

Missions needs the kit (`@vertex-harness/kit`): install it from the command line below, in the same command as Missions. Discover labels it "Install @vertex-harness/kit with it".

## 3. Or add plugins from the command line

`dsh plugin --profile web <pnpm arguments>` forwards to pnpm in the `web` profile, so `add` takes git specs, tarballs and local paths, several at once. A git spec names a commit and a folder of this repository:

```
git+https://github.com/hiboute/vertex.git#<commit>&path:/<folder>
```

The `path:` value starts with `/`, from the repository's root, as pnpm and dsh expect. Use a commit of `main` (`git ls-remote https://github.com/hiboute/vertex.git main` prints the newest):

```sh
R=git+https://github.com/hiboute/vertex.git
C=$(git ls-remote https://github.com/hiboute/vertex.git main | cut -f1)

dsh plugin --profile web add \
  "$R#$C&path:/plugins/reverse-engineer/reverse-engineer" \
  "$R#$C&path:/plugins/reverse-engineer/investigation-lab" \
  "$R#$C&path:/plugins/redteam/redteam" \
  "$R#$C&path:/plugins/nod/nod-page"

# Missions, with the kit it needs, in one command:
dsh plugin --profile web add \
  "$R#$C&path:/packages/kit" \
  "$R#$C&path:/plugins/missions/missions"
```

The other folders, the same way: `plugins/steel/steel-browser`, `plugins/voicebox/voice-studio`, `plugins/sparks/spark-console`, `plugins/studio/studio`, `plugins/train/train`.

Restart `dsh web` after adding. `dsh plugin --profile web list` shows what is installed; `dsh plugin --profile web remove <package name>` (for example `@vertex-harness/redteam`) takes one away.

From a clone, a local path works too (pnpm links the folder, so edits show at the next restart):

```sh
git clone https://github.com/hiboute/vertex.git
dsh plugin --profile web add ./vertex/plugins/redteam/redteam
```

## 4. Which plugins, and what they need

| Plugin | Folder(s) | What you provide |
| --- | --- | --- |
| Reverse engineer | `plugins/reverse-engineer/reverse-engineer`, `plugins/reverse-engineer/investigation-lab` | nothing (fetches `rea-agents` with npx), or `REA_CHECKOUT` |
| Red team | `plugins/redteam/redteam` | an OpenAI-compatible endpoint: `LITELLM_BASE_URL`, `LITELLM_API_KEY`; models `REDTEAM_JUDGE_MODEL`, `REDTEAM_ATTACKER_MODEL`, `REDTEAM_TARGET_MODEL` |
| Missions | `plugins/missions/missions` with `packages/kit` | `GH_TOKEN` for issue watching (optional) |
| Nod | `plugins/nod/nod-page` | a Nod server: `NOD_URL`, `NOD_PUBLIC_HOST`, `NOD_AUTH_TOKEN` |
| Steel browser | `plugins/steel/steel-browser` | a Steel server: `STEEL_API_URL` (`STEEL_VIEWER_URL` optional) |
| Voice studio | `plugins/voicebox/voice-studio` | a Voicebox server: `VOICEBOX_URL`, `VOICEBOX_TOKEN`. On plain dsh, "Full studio" is a link to Voicebox's own UI. |
| Sparks, Studio, Train | `plugins/sparks/spark-console`, `plugins/studio/studio`, `plugins/train/train` | a Spark Console (and ComfyUI, Unsloth Studio): `SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN`, `STUDIO_*` |

Every variable: [plugins/README.md](../plugins/README.md#variables). A plugin reads its settings from the environment of `dsh web`; until they are set it shows a "not configured" page that names them. Export them before starting dsh, for example:

```sh
export STEEL_API_URL=http://localhost:3000
dsh web
```

On a single-user dsh, secrets live in your own environment: fine for one person on their own machine, not for a shared one. Vertex Server keeps the sensitive ones in its gate instead.

Not here, because they need Vertex Server: Compute lab, Harness adapter, Today, Foundry, Coder and Superagent. For Superagent, install DeepSeek's own `dsh-superagent` in your profile instead.

## 5. Moving to Vertex Server later

Vertex Server keeps each person's data in its own volume, so there is no migration of a personal dsh into a server. Install the server ([Quick start](server/quick-start.md)), activate the same plugins on its Plugins page, and use the apps.
