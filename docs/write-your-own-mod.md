# Write your own mod

A Vertex mod is a DeepSeek Harness (dsh) plugin that follows a few rules, so that it installs on any dsh of the versions it names, keeps working across upstream releases, and runs on Vertex Server too. Every plugin in this repository is one. [`examples/hello-mod`](../examples/hello-mod) is the smallest one: start from a copy of it.

## The contract

1. **No edits to DeepSeek files.** Your mod never writes into an installed `@deepseek-ai/*` package: not in an install script, not at start, not at run time. If dsh itself needs a change, propose it upstream to `deepseek-ai/deepseek-harness`.
2. **Public seams only.** Use what dsh documents for plugins: a `cordis.patch.yml` row, the services a plugin can inject (`connection`, `tools`...), the client slots (`slots`: `sidebar.panellist`, `main`...), presets and profile files. Do not import a dsh package's internal files (anything not in its `exports`), and do not depend on dsh's minified Web code.
3. **`engines.dsh` names the versions you tested.** A closed range, such as `">=0.2.2-rc.5 <0.2.3-beta.0"`. Discover shows it, and a dsh outside it knows the mod was not checked against it. Peer ranges on `@deepseek-ai/dsh-*` packages use the same range. Widen it only after checking the new version.
4. **One folder, one installable package.** The bundle's folder holds every file its code loads and imports nothing outside itself; shared code is a package of its own taken as a dependency (as Missions takes [`packages/kit`](../packages/kit)).
5. **Shareable metadata.** `license` (MIT here) with a `LICENSE` file, `description`, `keywords` including `dsh-plugin`, `repository` with `directory`, and a README whose first line is a quote starting "On a dsh of your own" that says what a person needs. Discover shows that README as the plugin's page.
6. **No personal values.** Every address and key comes from a variable the person sets, with no default that points at your machines; until it is set, the mod says what to set.

More on why: [upstream alignment](upstream-alignment.md).

## Anatomy of hello-mod

```
examples/hello-mod/
  package.json        the bundle: what dsh reads to load it
  cordis.patch.yml    the plugin row it inserts in the profile
  index.js            Host half (Node, inside dsh): a route and a model tool
  client.js           Client half (browser, dsh Web): a sidebar row and a page
  index.test.mjs      tests of the Host half
  README.md, LICENSE
```

### `package.json`

The parts dsh reads:

```json
{
  "name": "@vertex-harness/hello-mod",
  "type": "module",
  "exports": { ".": "./index.js", "./client": "./client.js", "./package.json": "./package.json" },
  "engines": { "dsh": ">=0.2.2-rc.5 <0.2.3-beta.0" },
  "peerDependencies": { "@deepseek-ai/dsh-tools": ">=0.2.2-rc.5 <0.2.3-beta.0" },
  "keywords": ["dsh-plugin"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "immediately": true, "inject": ["@deepseek-ai/dsh-client-ui-slots"] }
  }
}
```

- `dsh.bundle.patch` points at the rows to add to the profile.
- `dsh.client` makes dsh Web load the `./client` export in the browser, after the client plugins it names in `inject`.
- `@deepseek-ai/dsh-tools` is a peer dependency: the profile already has it, the mod uses the same copy.

### `cordis.patch.yml`

```yaml
- insert:
    - id: hello-mod
      name: '@vertex-harness/hello-mod'
```

One row, whose `name` is the package: dsh imports its main export as the Host half. Keep a row `id` stable once people use it: it is how a profile knows the plugin.

### `index.js`: the Host half

It exports `inject` (the services to wait for) and `apply(ctx)`:

```js
export const inject = ['connection', 'tools'];

export async function apply(ctx) {
  ctx.connection.fetch.register({
    path: '/api/hello-mod/hello', methods: ['GET'], requestBody: 'buffered',
    fetch: async (request) => Response.json({ hello: greeting(new URL(request.url, 'http://dsh.local').searchParams.get('name')) }),
  });
  const { defineTool } = await import('@deepseek-ai/dsh-tools');
  ctx.tools.register(defineTool({ name: 'hello_mod', description: '...', parameters: { name: { type: 'string' } }, ... }));
}
```

Every registration goes through a service, so dsh undoes it when the plugin unloads. The route is served by dsh's own server, behind dsh's own sign-in.

### `client.js`: the Client half

```js
window.__ModuleLoader__.load({
  id: '@vertex-harness/hello-mod',
  factory: (require) => {
    const React = require('react');
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'hello-mod', order: 90, label: () => 'Hello mod' }, Icon));
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'hello-mod' }, Page));
      },
    };
  },
});
```

React comes from dsh by name (`require('react')`), so the mod ships no build step and no copy of React. The sidebar row opens the `main` slot registered with the same key.

## Test it

```sh
node --test examples/hello-mod/index.test.mjs     # the Host half, against stand-ins
npm test                                           # every test of this repository
```

The tests call `apply` with stand-ins for `ctx.connection` and `ctx.tools`, then call the route and the tool. The plugins in [`plugins/`](../plugins/README.md) also have browser tests that load their Client half against a fake slots service (`npm run test:browser`).

## Install it in a real dsh

```sh
npm install -g @deepseek-ai/dsh@0.2.3-alpha.4
dsh plugin --profile web add "$PWD/examples/hello-mod"     # from a checkout: pnpm links the folder
dsh web
```

A **Hello mod** row appears in the sidebar; its page calls the route. In a chat, ask "use hello_mod to greet Ada". From GitHub, pin a commit:

```sh
dsh plugin --profile web add "git+https://github.com/hiboute/vertex.git#<commit>&path:/examples/hello-mod"
```

To try it without touching your own dsh, give dsh a scratch home: `DSH_HOME=/tmp/dsh-try dsh plugin --profile web add ...` and `DSH_HOME=/tmp/dsh-try dsh web --port 3999`.

## Publish it

- **Your own repository.** Put the bundle in a public git repository; people install it with a git spec as above. To show it in Discover, publish a format-1 index ([`@deepseek-ai/dsh-plugin-market-index`](https://www.npmjs.com/package/@deepseek-ai/dsh-plugin-market-index)) at a URL that does not redirect. [`scripts/build-index.mjs`](../scripts/build-index.mjs) and the [`index` workflow](../.github/workflows/index.yml) do this for this repository; copy them and change the list of bundles (`SHARED`).
- **This repository.** Open a pull request that adds `plugins/<id>/<bundle>/`, its tests and its row in `SHARED`; see [CONTRIBUTING.md](../CONTRIBUTING.md).
- **Vertex Server.** A mod without a gate part runs on the server as it is: its catalog links the same bundle into every person's dsh ([Plugins on Vertex Server](server/plugins.md)).
