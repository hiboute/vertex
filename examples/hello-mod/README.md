# hello-mod

> **On a dsh of your own.** Needs nothing. An example: it adds a "Hello mod" page, the route `/api/hello-mod/hello` and the model tool `hello_mod`.

The smallest plugin that follows the rules of a Vertex mod: one bundle, public
seams only, no file of DeepSeek Harness changed. Read it with
[Write your own mod](../../docs/write-your-own-mod.md).

| File | What |
| --- | --- |
| `package.json` | The bundle: `dsh.bundle.patch`, `dsh.client`, `engines.dsh`, the `dsh-plugin` keyword |
| `cordis.patch.yml` | Inserts the plugin row `hello-mod` |
| `index.js` | Host half: a route through `ctx.connection.fetch`, a tool through `ctx.tools` |
| `client.js` | Client half: a sidebar row and its page through the `slots` service |
| `index.test.mjs` | The Host half against stand-ins (`node --test examples/hello-mod/index.test.mjs`) |

Install it from a checkout of this repository:

```sh
dsh plugin --profile web add "$PWD/examples/hello-mod"
dsh web
```

or from GitHub, pinned to a commit (see [Plugins on a plain dsh](../../docs/plugins-only.md)):

```sh
dsh plugin --profile web add "git+https://github.com/hiboute/vertex.git#<commit>&path:/examples/hello-mod"
```
