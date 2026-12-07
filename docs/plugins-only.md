# Plugins without the server (plain `dsh web`)

For one person on their own machine, Vertex Server is optional: stock DeepSeek Harness (`dsh web`) runs dsh plugins directly, and a Vertex mod is an ordinary dsh bundle. You keep a single-user dsh with the mods you add, and lose what only the server does (several people, GitHub sign-in, the apps, the Plugins page).

## 1. Install DeepSeek Harness

```sh
npm install -g @deepseek-ai/dsh@0.2.3-alpha.4   # Node 24 or later
dsh web                                          # opens the Web UI
```

Add a model in Settings, Models, as dsh documents it. Vertex adds nothing here.

A mod declares the dsh versions it was tested with in `engines.dsh` (the example: `>=0.2.2-rc.5 <0.2.3-beta.0`). Upstream dsh is pre-stable, and a newer version may break a mod.

## 2. Add mods from Discover (a plugin index)

Upstream dsh has a plugin market with custom indexes. A mod author can publish one, with each plugin pinned to one commit.

1. In dsh Web: **Plugins**, **Experimental plugins**, turn on **Custom plugin indexes**.
2. In **Discover**, add the index URL the author gives. This repository publishes one for its example mod:

   ```
   git+https://github.com/hiboute/vertex.git?path=index.json&ref=market
   https://raw.githubusercontent.com/hiboute/vertex/market/index.json
   ```

   The first reads the file from the repository's `market` branch through git; the second is the same file served directly (dsh refuses an index URL that redirects).
3. Install plugins from Discover. Each install is pinned to an exact commit, and the plugin's page is its README at that commit.
4. Restart `dsh web`.

## 3. Or add mods from the command line

`dsh plugin --profile web <pnpm arguments>` forwards to pnpm in the `web` profile, so `add` takes git specs, tarballs and local paths, several at once. A git spec names a commit and a folder of a repository:

```
git+https://github.com/<owner>/<repo>.git#<commit>&path:/<folder>
```

The `path:` value starts with `/`, from the repository's root, as pnpm and dsh expect. For the example mod of this repository:

```sh
C=$(git ls-remote https://github.com/hiboute/vertex.git main | cut -f1)
dsh plugin --profile web add "git+https://github.com/hiboute/vertex.git#$C&path:/examples/hello-mod"
```

Restart `dsh web` after adding. `dsh plugin --profile web list` shows what is installed; `dsh plugin --profile web remove <package name>` (for example `@vertex-harness/hello-mod`) takes one away.

From a clone, a local path works too (pnpm links the folder, so edits show at the next restart):

```sh
git clone https://github.com/hiboute/vertex.git
dsh plugin --profile web add ./vertex/examples/hello-mod
```

## 4. Settings

A mod reads its settings from the environment of `dsh web`, as its README lists them; until they are set it should show a page that names them. Export them before starting dsh, for example:

```sh
export MY_SERVICE_URL=http://localhost:3000
dsh web
```

On a single-user dsh, secrets live in your own environment: fine for one person on their own machine, not for a shared one. Vertex Server keeps the sensitive ones in its gate instead.

## 5. Moving to Vertex Server later

Vertex Server keeps each person's data in its own volume, so there is no migration of a personal dsh into a server. Install the server ([Quick start](server/quick-start.md)), activate the same plugins on its Plugins page, and use the apps.
