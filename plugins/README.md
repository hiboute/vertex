# Plugins

A plugin is what a deployment adds to Vertex without changing it. Vertex looks
for plugins in `VERTEX_PLUGINS_DIR` (the image: `/opt/harness/plugins`), one
folder each, with a `plugin.json`. The gate loads their server parts
(`gate/plugins.mjs`), and `install-roadmap.mjs` links their dsh bundles into
every person's web profile at each start. A plugin that is taken out of the
image is taken out of the profiles too.

The image ships only the core's own plugin here, `chat` (chat mode). The
optional features (Foundry, Red team, Reverse engineer, Sparks, Steel, Studio,
Superagent, Voicebox) live in `hiboute/vertex-plugins` and are activated per
deployment from its catalog, below.

## Activating plugins

Admins pick the plugins of a harness in the **Vertex** tab of dsh's own Plugins
page (`harness-account`), or on the gate's page `/__harness/plugins`; both use
`gate/plugin-store.mjs`: the catalog is a release of `VERTEX_PLUGINS_REPO` (an
`index.json` and one archive per plugin), read with `VERTEX_PLUGINS_TOKEN`.
An activated plugin is kept under `/data/plugins` and replaces one of the same id
in the image; a change applies at the next start, which the page offers.
Deactivating keeps the plugin's data. `VERTEX_PLUGINS_SEED` lists the plugins
active at the first start.

## Linked or native: installing plugins as packages

By default the bundles of a plugin are linked into every profile, as above:
the same for everyone, and nobody can remove one. A plugin can be **native**
instead: each person's dsh installs its bundles from a registry the gate
serves, the way dsh installs any plugin. A native plugin is a default of the
harness, not an obligation: a person who removes it in their own Plugins page
keeps it removed.

Which plugins are native:

- an admin's choice on the Plugins page ("Make it native" / "Link it again",
  kept in `plugins.json` as `native`, written to the audit trail);
- the ids of `VERTEX_NATIVE_PLUGINS` (comma separated, empty by default), the
  deployment's own list, which the page cannot undo. No compose change is
  needed for the page's choices: the gate hands each dsh the two lists together.

Only a plugin without a `gate` part can be made native on the page: a gate
part runs from the harness itself, and its pages stay linked so both are always
the same version. A choice applies at each person's next dsh start, with no
restart of the harness. While no plugin is native nothing below exists: no port
is opened and no file is written.

### The registry

With one native plugin or more, the gate serves a small read-only npm registry
on `127.0.0.1:VERTEX_PLUGIN_REGISTRY_PORT` (4873 when unset; the gate itself is
on 8080 and the people's dsh on 3080 and from 3101 up),
`gate/plugin-registry.mjs`. It starts with the first native plugin, at the
gate's start or later, and stops with the last:

| Address | What |
| --- | --- |
| `/@local%2f<name>` | the packument of one bundle, or of the kit |
| `/@local/<name>/-/<name>-<version>.tgz` | its archive |
| `/index.json` | the market index (format 1) for the Discover tab |

It serves the bundles of the native plugins that are active (the same ones the
gate finds: the image's, then the activated ones), one version each, the one
in the bundle's `package.json`, and the kit (`@local/vertex-kit`). Activating,
updating or deactivating a plugin, or changing its choice, changes what is
served at once. Archives are kept under `/data/plugins/registry`.

### What each dsh start does

Before a person's dsh starts, `profile-setup.sh` runs `install-roadmap.mjs` as
that person (`setupProfile`). For the bundles of the native plugins it:

| The profile holds | What happens |
| --- | --- |
| nothing | the bundle is installed from the registry |
| a `link:` from an earlier start | the link is taken out and the bundle installed, at the same place in the list of bundles |
| another version than the active one | it is brought to the active version (older or newer: one version is served) |
| the active version | nothing: no dsh, no pnpm, no request |
| nothing, and it was installed at the last start | the person removed it: it is not installed again |

and an installed copy of a plugin that is no longer native leaves the profile:
linked again if the plugin is linked again, gone if it was deactivated, so
nobody keeps running what an admin turned off. A `@local` package the harness
never served is never touched.

The installs go through dsh's own command, with the person's dsh stopped
(`dsh plugin --profile web add @local/<bundle>@<version>`, `remove`): it takes
dsh's lock on the profile, refuses a version whose `engines.dsh` that dsh does
not satisfy, and keeps the list of bundles. The profile's `.npmrc`
(`$DSH_HOME/profiles/web/.npmrc`) gets `@local:registry`, `noproxy` and
`update-notifier`; the other lines of an existing file are kept.

A step that fails never keeps a dsh from starting and never leaves a half
state: when the registry does not answer, dsh refuses the version, or pnpm is
missing or too slow, one line says so in the log (`Vertex bundles: ...`), the
profile's `package.json` is put back as it was, and the bundle is linked from
the plugin's folder for that start. The next start tries again. A failed
update keeps the copy the profile had.

A person's own choice is kept in `$DSH_HOME/profiles/web/.vertex-native.json`
(`installed`, `removed`). A bundle that was installed at the last start and is
no longer a dependency of the profile was uninstalled by the person; it comes
back when they install it themselves (Discover, once
`http://127.0.0.1:<port>/index.json` is added as an index there, or
`pluginManager/installBundle`), or when the plugin is linked again. A bundle
they only disabled stays installed and disabled, through updates too.

The registry has no sign-in, and every person's agent shares the container's
network, so anyone on the harness can read it. It holds plugin code only: an
archive is made of the regular files of the bundle folder (its `files` list),
never through a link, and never an `.env*` file, an `.npmrc`, a `.git` or a
`node_modules` folder. Keep it that way: no value ever goes in a plugin.

## plugin.json

```json
{
  "id": "steel",
  "name": "Steel browser",
  "description": "One sentence for admins.",
  "bundles": ["steel-browser"],
  "gate": "gate.mjs",
  "env": { "admins": ["STEEL_API_URL"], "everyone": [], "program": [] },
  "secrets": ["STEEL_OPERATOR_PROXY_SECRET"],
  "switches": [{ "id": "steel", "name": "Steel browser", "routes": ["/api/steel-browser"], "rows": ["Browser"], "does": "...", "doesNot": "..." }]
}
```

| Field | What |
| --- | --- |
| `id` | lowercase letters, digits and dashes; unique |
| `name` | what admins read (Status, Feature switches) |
| `bundles` | folders of dsh bundles inside the plugin (each with its `package.json` and `cordis.patch.yml`) |
| `gate` | optional: the plugin's part in the gate, a module inside the plugin |
| `env` | deployment variables handed to each person's dsh: to admins only (`admins`), or to everyone (`everyone`). `program` (optional) lists variables for the plugin's own program alone: its block may name them in `service.env` and in `requires` like the others, and they are handed to no dsh. A name there is not a secret unless `secrets` lists it too, and a variable of the harness itself is refused in a block all the same |
| `secrets` | variables whose values never show in a self-test sentence |
| `switches` | feature switches (`gate/switches.mjs`): the routes they refuse and the sidebar rows they hide |

Values never go in a plugin: they come from the deployment's env, like the
rest of the stack.

## The gate part

The `gate` module exports `createGatePlugin(ctx)`, which returns an object
with any of these, each optional:

| Hook | When the gate calls it |
| --- | --- |
| `cookies` | names of the plugin's own cookies, never passed to a dsh |
| `stripHeaders` | header name prefixes a browser may not send to a dsh |
| `publicRoute(req, res)` | before any sign-in (a webhook door); `true` when answered |
| `harnessRoute(req, res, {access, url, me})` | an address under `/__harness/`; `true` when answered |
| `view(req, user, access)` | another dsh this browser shows instead of the person's: `{ensure(), starting?, banner?(), prepare?(req, url)}` or null; or `{stale}`, a `Set-Cookie` value that ends a cookie of the plugin's that names a dsh that is gone: the gate sends it and the person's own dsh answers |
| `route(req, res, {user, access, dsh, origin})` | a signed-in request, before it goes to the person's dsh; `true` when answered |
| `env(user)`, `revoke(user)` | more variables for a person's dsh, and their end |
| `attention(login)` | items for the Inbox and notifications |
| `checks` | self-test checks: `{id, name, run, failed?}` |
| `links(me)` | addresses an app may open (`/__harness/api/me` `links`) |
| `serving` | what each model server serves: `{read()}` (compute-queue/identity.js) |
| `console()` | the model server console client, or null (gate/testset.mjs) |
| `start()`, `stop()` | after the gate listens, and at its stop |

`ctx` holds the gate's env, log, public host and origin, its auth folder,
store, users, hooks, GitHub client, pages, audit trail, Status, feature
switches, the compute broker, and `http` helpers (html, json, send, redirect,
cookie, readBody, sameOrigin, ...), plus `plugin`, the plugin's own manifest.

Every call is guarded: a plugin that throws is reported on the Status page and
never breaks the gate or another plugin. A plugin that cannot load is left
out, and the rest of the harness goes on without it.

## A declared gate part

A plugin whose part in the gate is small can declare it and ship no gate code:
a `vertex` block in the `package.json` of one of its bundles, carried out by
the harness (`gate/declared-gate.mjs`).

```json
"vertex": {
  "schema": 1,
  "mount": "/__voicebox",
  "audience": "admins",
  "requires": ["VOICEBOX_URL", "VOICEBOX_TOKEN"],
  "proxy": [{ "path": "/api", "name": "Voicebox", "target": { "env": "VOICEBOX_URL" }, "bearer": { "env": "VOICEBOX_TOKEN" }, "idleTimeout": 0 }],
  "static": [{ "path": "/", "name": "Voicebox studio", "dir": "web", "fallback": "index.html", "immutable": ["assets/"] }],
  "switches": [{ "id": "voice-studio", "name": "...", "routes": ["/api/voice-studio", "/__voicebox"], "rows": ["Voice"], "does": "...", "doesNot": "..." }]
}
```

| Key | What |
| --- | --- |
| `schema` | `1` |
| `mount` | the one address the block answers, itself and below: `/__name`, never one of the harness's own. Optional: a block without one answers no address, and has no `proxy` and no `static` |
| `audience` | `"admins"`: everyone else gets "not found", and no link |
| `requires` | deployment variables that must be set for the part to run; each one is declared in the plugin's own `plugin.json` (`env` or `secrets`) |
| `proxy` | requests under `<mount><path>` sent to a service: `target` is `{ "env": NAME }` (a variable of `requires`) or `{ "url": "https://..." }`; `bearer` is `{ "env": NAME }`, the token the gate adds; `idleTimeout` is seconds without a byte before giving up (300 when left out, `0` for never); `name` is how the service is called in an error |
| `static` | files under `<mount><path>`: `dir` is a folder inside the plugin (nowhere else), `fallback` the file served for a path that is no file, `immutable` the folders cached for good |
| `switches` | feature switches, as in `plugin.json`; their routes are the mount or under `/api/` |
| `links` | addresses the apps of the audience may open themselves (`GET /__harness/api/me`, `links`): `key` is the name the apps read (`sparkConsole`), `target` is `{ "env": NAME }` (a variable of `requires`) or `{ "url": "https://..." }`. With `"optional": true` beside `env`, the variable need not be in `requires` (`plugin.json` declares it all the same) and the link is `null` while it is not set. Anyone else gets `null` |
| `console` | the model servers' console, read by the harness's own client (`gate/spark-console.mjs`): `kind` is `"spark-console"` (the only one), `url` is `{ "env": NAME }` (a variable of `requires`), `token` and `access` (`{ "id": { "env": NAME }, "secret": { "env": NAME } }`, a Cloudflare Access service token) are optional and name variables the part works without. It gives what each model server serves (the scheduler, the model picker, the test set), the client the test set rolls a model update back with (only with `token`), and a self-test check |

| `service` | the plugin's own program, run beside the harness (below): `name`, `entry` (a `.mjs` file inside the plugin, no `..`), `env` (the deployment variables it is given, by name, each declared in `plugin.json` and never one of the harness's own), and optionally `memory`, `data` and `asks` (below) |
| `agent` | a dsh of the plugin's own, run by the harness as it runs a person's (below): `name`, `port`, `bundles`, and optionally `on`, `folders`, `env`, `key`, `admins`, `boot` and `copies` |
| `view` | the switch of an admin's browser to that dsh (below): `hours`, and optionally `link` and `says` |

A block needs at least a `mount`, `links`, a `console`, a proxy `at` an
address of its own or an `agent` (below). The Sparks plugin's
block has no mount: its page is its bundle's, in each admin's dsh.

```json
"vertex": {
  "schema": 1,
  "audience": "admins",
  "requires": ["SPARK_CONSOLE_URL"],
  "console": { "kind": "spark-console", "url": { "env": "SPARK_CONSOLE_URL" }, "token": { "env": "SPARK_CONSOLE_TOKEN" }, "access": { "id": { "env": "SPARK_CONSOLE_ACCESS_ID" }, "secret": { "env": "SPARK_CONSOLE_ACCESS_SECRET" } } },
  "links": [{ "key": "sparkConsole", "target": { "env": "SPARK_CONSOLE_URL" } }],
  "switches": [{ "id": "sparks", "name": "...", "routes": ["/api/spark-console"], "rows": ["Sparks"], "does": "...", "doesNot": "..." }]
}
```

A block declares no code and no variable for a person's dsh: those stay
`plugin.json`'s `env`, handed out the same way whichever way the gate part
runs. The console's client, what it makes of the console's answers and the
check are the harness's own; without a plugin whose approved block names a
console, the harness reads none, as before.

The block is checked strictly. A key the harness does not know refuses the
whole block, and so does a path that leaves the mount or the plugin, a target
that is neither a variable of `requires` nor an address written in the block, a
token written as a value, a variable `plugin.json` does not declare, or a
variable of the harness itself. Requests keep the rules the gate modules
followed: a write must come from the harness's own pages, cookies and the
headers the gate strips (its own, and those the loaded plugins add with
`stripHeaders`) never reach the service, the service's cookies never reach the
browser, and a path that climbs is refused.

Old and new live side by side, and an admin moves a plugin over on the Plugins
page, with no change to the deployment's env:

- A plugin that ships a `gate` module and a block runs its module, as before,
  and the page shows what the block asks for, in sentences.
- An admin approves the block. The approval is of the block's hash (kept in
  `plugins.json` as `declared`, written to the audit trail). The module that
  is already loaded keeps running: the approval is used from the next restart,
  which the page offers, so there is no gap.
- At each start the gate decides, per plugin: the block when the approval
  matches the block as it is, and then the module is not loaded at all; the
  module otherwise. The block runs when the variables of `requires` are set.
- An update that changes the block makes the approval stale: at the next start
  the plugin is back on its module, and the page asks for a new approval. The
  block that was approved keeps running until that restart.
- An admin can withdraw the approval (audited): a running block is off at
  once, and the module runs again from the next restart.
- A plugin that ships a block and no module is off until its block is
  approved, and on at once then.

`VERTEX_DECLARED_GATE` (ids, comma separated, empty by default) is the
deployment's own addition: a plugin on it never has its module loaded, and its
block still waits for an admin's approval, which then applies at once.

The switches a block declares join the harness's at the start that finds the
block approved as it is, never before. A static entry below the mount's root
(`"path": "/studio"`) redirects its bare path to the folder. The mount cannot
be an address the harness or a core page answers: `/__harness`, `/__probe`,
`/__mcp`, `/__hooks`, `/__app`, `/__preview`, `/__mcp-connectors`. A link key
belongs to the first declared block that names it: a second plugin's block with
the same key is off, and the Status page says so.

A plugin whose block is approved as it is, and whose module no longer runs,
counts as having no gate code, so it can be made native.

### The plugin's own program: `service`

A plugin whose gate part does more than pass requests on (the Steel panel) can
ship a program of its own, and the harness runs it: beside the gate, not inside
it. The block declares the program, and a proxy that sends requests to it.

```json
"vertex": {
  "schema": 1,
  "audience": "admins",
  "requires": ["STEEL_API_URL"],
  "service": { "name": "Steel panel", "entry": "service.mjs", "env": ["STEEL_API_URL", "STEEL_OPERATOR_PROXY_SECRET"] },
  "proxy": [{
    "at": "/api/steel-browser", "except": ["/snapshot"], "name": "Steel panel",
    "target": { "service": true }, "attest": { "claims": ["id", "login", "role"] }, "maxBody": 65536, "idleTimeout": 0
  }],
  "links": [{ "key": "steelViewer", "target": { "env": "STEEL_VIEWER_URL", "optional": true } }]
}
```

| Key of a proxy entry | What |
| --- | --- |
| `target` | `{ "service": true }`: the program the block's `service` declares. It goes with `attest` and `maxBody`, and never with `bearer` |
| `at` | in place of `path` (never both): `/api/<name>` (or an address of the harness itself, below), the name being one of the plugin's own bundles without its scope (`@local/steel-browser` gives `/api/steel-browser`). The gate answers that address and what is below it itself, in place of each person's dsh. It needs no `mount`. Never a name of the core (its bundles, and `rooms`, `shares`, `compute`, `compute-admin`, `compute-lab`, `harness`); the first plugin that claims an address has it, a second one's block is off |
| `except` | with `at`: sub-paths (`/snapshot`, plain, no `..`, no query) left to the person's dsh, each with what is below it, whoever asks |
| `attest` | `{ "claims": [...] }`: what the program is told of the person, among `id`, `login`, `role` and `accessEmail` (said only when Cloudflare Access verified it). The person's GitHub number is always said (`sub`) |
| `maxBody` | the most a write may carry, in bytes, from 1 to 1048576; required |
| `path`, `name`, `idleTimeout` | as for any proxy; with `path` the program is reached under the mount |

**The process** (`gate/services.mjs`). The gate starts `node <plugin
folder>/<entry>` when the block runs (approved, its `requires` set), from the
plugin as it is installed, and stops it when the approval is withdrawn and when
the harness stops. One program per plugin. If it stops by itself it is started
again after 1 s, then 2 s, 4 s, up to 60 s (back to 1 s once it held for a
minute). It is not the harness and does not get its means:

- Its env is `PATH`, `TZ` and `NODE_ENV`, the variables `service.env` lists
  that are set, and a few of its own: `VERTEX_SERVICE_ID` (the plugin's id),
  `VERTEX_SERVICE_SOCKET` (where it must listen, HTTP), `VERTEX_ATTEST_KEY`
  (32 random bytes in base64url, new at each start), `VERTEX_PUBLIC_ORIGIN`
  (the address people open the harness at, like `https://vertex.example.com`;
  not a secret), `VERTEX_GATE_SOCKET` (below) and, with `data`,
  `VERTEX_SERVICE_DATA`. Every program is also told three things of the
  harness that hold no secret: `VERTEX_GITHUB_URL` and `VERTEX_GITHUB_API_URL`
  (the GitHub the harness signs people in with, its site and its API:
  `https://github.com` and `https://api.github.com`, or a GitHub Enterprise)
  and `VERTEX_MODEL` (the name of the model the harness routes to by default,
  like `spark`: the name only, never the route's address or its key). Each is
  checked before it is handed on (`harnessFacts` in `gate/services.mjs`): an
  address with a user, a password, a query or a fragment, or a model name
  that is not a plain name, is left out and the log says so. Nothing else of
  the deployment: no token of the harness, no other plugin's variable.
- It runs as a user of its own, never root and never a person's: uid and gid
  190000 to 199999, derived from the plugin's id and always the same
  (`serviceUid`), with no account, no home and no other group. People's agents
  run from 200001 up and the first admin's as 1000, so no agent can read its
  env or its socket, and it can read no agent's files. Two plugins whose ids
  fall on the same number are not run side by side: the second is refused and
  the log says so. 199000 is the Superagent plugin's own account and never a
  program's: an id that falls on it gets the next number its id gives. A gate
  that is not root (tests, a laptop) runs it as itself.
- It is reached over one unix socket, `/run/vertex/services/<id>/http.sock`,
  in a folder that is its user's alone (0700): no port, so nothing else in the
  container can call it. `VERTEX_SERVICES_DIR` names another folder (a gate
  that is not root cannot write under `/run`).
- Node's heap is capped at 256 MB (`--max-old-space-size`), or at what
  `"memory"` says: a whole number of MB from 64 to 2048.
- Nothing keeps it from the network: it reaches what the harness reaches. The
  Plugins page says so of every program.
- It has no data folder unless its block asks for one (`data`, below).

**Its own files: `data`.** `"data": true` in `service` gives the program a
folder of the data volume, `/data/plugins/data/<id>` (under
`VERTEX_PLUGINS_DATA_DIR` when that is set: `<that folder>/data/<id>`), told to
it as `VERTEX_SERVICE_DATA`. It is 0700 and its user's: no other program and
no agent can open it, and the nightly backup holds it, like the rest of
`/data`. The gate makes it before each start of the program.

`"data": { "adopt": "auth:<id>" }` is for a plugin whose gate module kept its
files in the harness's own folder, `/data/auth/<id>`, and now ships a program.
The name after `auth:` must be the plugin's own id: no plugin takes over
another's folder, or one of the harness's. At the first start of the program
the gate moves that folder to the program's (`gate/service-data.mjs`), and
leaves a link at the old place:

- It is a move: there is one copy at any time. On one filesystem it is a
  rename. Across two it is a copy, compared file by file, put in place, and
  only then is the old folder taken away; a crash at any step leaves one whole
  copy, and the next start finishes the move. The log says what was done.
- A program's folder that already holds files, with files at the old place
  too, is refused: neither is written over, the program is not started, and
  the log says so until a person keeps one of the two.
- The link is for the plugin's module. If an admin withdraws the approval, the
  program stops, the folder itself goes back to the harness, and from the next
  restart the module finds its files at the old address, through the link. It
  runs in the gate, as root: what it writes there is root's.
- Approved again, the program is given every file of the folder again before
  it starts, what the module wrote included. That walk of the whole folder
  happens only then, when the folder is not the program's: never at an
  ordinary start.

**What it asks the harness: `asks`.** The program is not the harness: it has
no session, no secret of the gate and no way into a person's dsh. What it
needs it asks the gate for, over a second unix socket,
`/run/vertex/services/<id>/gate.sock`, which the gate itself serves and names
in `VERTEX_GATE_SOCKET`. It is made before each start of the program, is its
user's alone (0600, in the program's 0700 folder) and goes when the program
stops. The socket is who asks: no call says which plugin calls, and no other
program can open it. `"asks"` in `service` lists what may be asked; anything
else is refused (403, with a sentence), and a block that goes off is answered
nothing from that moment.

| In `asks` | What the program may ask (`gate/service-asks.mjs`) |
| --- | --- |
| `"people": true` | `GET /v1/people`, `GET /v1/people/<login>`: the login, the GitHub number and the role of each person. No email, no name, no token, nothing of a session |
| `"audit": true` | `POST /v1/audit` `{detail, who?}`: one line of the audit trail. Its kind is `plugin:<id>` and it carries the plugin's name, whatever the program sends: it cannot write a line of another kind. `who` is a GitHub login (left out: the plugin's id). The Audit page lists the kind as "Plugin: <name>", and the export holds it |
| `"status": true` | `POST /v1/status` `{message, detail?}`: a problem on the Status page, under the plugin's own name (`<name>: <message>`, source `plugin:<id>`); `POST /v1/status/clear` `{message?}` takes it off, or all of the plugin's. Never one of the harness's own |
| `"dsh": { "of": "admins", "start": false, "paths": ["/api/missions"] }` | `POST /v1/dsh` `{login, method?, path, body?, start?, timeoutMs?}`: one call to the dsh of an admin, made by the gate as it makes its own. `of` can only be `"admins"`; `start` (required) says whether the gate may start a dsh that is not running (otherwise 409); `paths` are 1 to 16 prefixes under `/api/`, plain segments only |
| (nothing) | `GET /v1`: `{id, asks, switches}`; `GET /v1/switches/<id>`: whether one of the plugin's OWN feature switches is off |

`people`, `audit` and `status` can only be `true`, an `asks` that lists
nothing is refused (leave it out), and each key is a sentence on the Plugins
page. Any change to `asks` is another block, to approve again.

A call to a dsh is matched on a path made plain first: one that climbs
(`..`, however it is encoded), holds an encoded `/`, a `\` or a control
character is refused (400), and a prefix ends on a segment (`/api/missions`
lets `/api/missions/act` through and not `/api/missions-x`). The person named
must be an admin; a member and a name nobody has get the same refusal. The
program is given `{status, body}`: the status of the dsh's answer and its
JSON (null when it is not JSON, 4 MB at most), never a header, so no cookie of
the dsh. A call carries JSON of at most 256 KB and waits 60 s (`timeoutMs`,
1 s to 120 s). A dsh that cannot be reached is said without its port.

A feature switch does not refuse these calls. A switch refuses the requests of
browsers and apps at the gate's door, not what the gate itself asks a dsh,
which is how a gate module's own calls behave. A program whose plugin has a
switch asks whether it is off and holds back itself.

Never offered, by any call: a session, the gate's secret or its signing key, a
person's GitHub token or email, the port or the token of a dsh, another
program's socket or key.

The client is in the kit (`kit/gate.js`):

```js
import { gateClient, GateError } from '@local/vertex-kit/gate'
const gate = gateClient()                       // VERTEX_GATE_SOCKET
await gate.people()                             // [{ login, id, role }], the whole list in one call
const people = gate.peopleSnapshot({ everyMs: 30_000 })   // the same list, kept
await people.ready                              // the first reading (true when it was read)
people.get('ada')?.role === 'admin'             // from the last list read, at once
await people.refresh()                          // read now, before a decision that must not act on an old list
await gate.audit({ who: 'ada', detail: 'Design gate of acme/app#3 approved' })
await gate.report('GitHub does not answer', { detail: 'HTTP 503' })
await gate.clearReports('GitHub does not answer')
if (await gate.switchOff('foundry')) return
const { status, body } = await gate.dsh('ada', { method: 'POST', path: '/api/missions/act', body: { action: 'mission.create' } })
// a refusal is a GateError: e.status (0 when the gate was not reached), e.message
```

`peopleSnapshot` keeps the list of `people()` and reads it again every
`everyMs` (30 s when left out, 1 s at least) and at each `refresh()`. `get(login)`
answers at once from the last list read, whatever the case of the login, or
`null`; `all()` is that list, `at()` when it was read, `stop()` ends the
readings. A reading that fails keeps the last list (`onError` is told), and
the timer does not keep the program alive. The gate pushes nothing: a change
of role is seen at the next reading.

**A request.** For an address the block answers, in this order: a sub-path of
`except` goes to the person's dsh; anyone who is not an admin (or is a service
token) gets 404; a write (anything but GET and HEAD) must carry the harness's
own `Origin` and `x-harness: 1`, or gets 403; its body is read whole, and one
past `maxBody` gets 413; a program that is not up gets 503 with `retry-after`.
The program receives the path below `at` (`/api/steel-browser/sessions?x=1`
arrives as `/sessions?x=1`) and, of the browser's headers, only `accept`,
`accept-language`, `content-type`, `content-length`, `last-event-id`, `range`
and `if-none-match`: no cookie, no `authorization`, none of the harness's or
Cloudflare's headers. The answer comes back as it is, streamed (an event
stream passes piece by piece, and the browser going away ends it at the
program), without the program's cookies. A 401 from the program becomes 502:
it is the program refusing the harness's word, never the person's sign-in.
While the block is off (not approved, a required variable missing) the gate
answers nothing at that address: it is the person's dsh's, as without the
block.

**Who asks.** The gate adds one header, `x-vertex-attest`, and the program
believes nothing else about the person (`kit/attest.js`,
`@local/vertex-kit/attest`):

```js
import { replayCache, verifyAttest } from '@local/vertex-kit/attest'
const seen = replayCache()
// per request, once its body is read:
const who = verifyAttest(process.env.VERTEX_ATTEST_KEY, req.headers['x-vertex-attest'],
  { aud: process.env.VERTEX_SERVICE_ID, method: req.method, path: req.url, body, seen })
// who.sub (GitHub number, a string), who.login, who.role, ... or an AttestError: answer 401
```

The header is `v1.<payload>.<signature>`: the payload is JSON in base64url
(`iss` "vertex-gate", `aud` the plugin's id, `sub`, the claims asked for,
`iat` in seconds, `jti`, `m` the method, `p` the path and query as the program
receives them, `b` the SHA-256 of the body in hex, `boot` the gate's start),
the signature the HMAC-SHA256 of `v1.<payload>` with the key. `verifyAttest`
checks the signature in constant time, the audience, that it is 30 seconds old
at most, that method, path and body are the request's, and for a write that it
was not taken before (`replayCache`, one minute).

**Who is behind a request: `via`.** The word also says how the request came,
and a program that answers more than a person's requests must look at it:

| `via` | Who | What the word carries |
| --- | --- | --- |
| `person` (or none) | a signed-in person, from a page of the harness | `sub` and the claims |
| `public` | anyone, without sign-in (a `public` address, below) | nobody is named |
| `gate` | the gate itself asks (`inbox`, `check`, below) | nobody is named |
| `dsh` | a program running in a person's dsh, through the `door` (below) | `dsh`: `{ sub, login, role }`, whose dsh |

Only a `person` word has `sub`, `id`, `login`, `role` or `accessEmail`: on
any other kind the gate does not sign them and `verifyAttest` refuses them, so
a check of `role` or `sub` can never pass for a request nobody signed in for.
`verifyAttest` takes `person` words unless told otherwise, and always says
which kind it got:

```js
verifyAttest(key, header, { ..., via: 'public' })           // the webhook route
verifyAttest(key, header, { ..., via: ['person', 'dsh'] })  // a route both may call: then look at who.via
```

A program whose kit is older than `via` refuses the three new kinds (they
have no `sub`).

**Addresses of the harness itself.** A proxy entry's `at` may also be
`/__harness/api/<the plugin's id>` or `/__harness/setup/<the plugin's id>`:
the plugin's own id and nothing else under `/__harness`, never a name the gate
answers itself. These go to the program for admins, with the signed word, the
write rules and the `maxBody` of any other entry, before anyone's dsh is asked
for: they start no dsh. The program receives the path with its kind kept, so
the two cannot be mistaken: `/__harness/api/foundry/state?x=1` arrives as
`/api/state?x=1`, `/__harness/setup/foundry/done` as `/setup/done`.

```json
"proxy": [
  { "at": "/__harness/api/foundry", "name": "Foundry", "target": { "service": true },
    "attest": { "claims": ["login", "role"] }, "maxBody": 16384 },
  { "at": "/__harness/setup/foundry", "html": true, "forms": ["https://github.com"], "name": "Foundry setup",
    "target": { "service": true }, "attest": { "claims": ["login", "role"] }, "maxBody": 16384 }
]
```

| Key | What |
| --- | --- |
| `html` | `true`: the program may answer pages (`text/html`) at this address. The gate sets the policy of every answer there itself (`default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; form-action 'self' <forms>; frame-ancestors 'none'; base-uri 'none'`) with `nosniff`, and drops any policy the program sent: a page runs no script, loads nothing but its own styles and images, and is never framed |
| `forms` | with `html`: up to 4 sites a form of such a page may post to, and an answer may redirect to: https sites (`https://github.com`, the address alone), or the word `github` for the GitHub of the harness itself, wherever its deployment says it is (`VERTEX_GITHUB_URL`) |

Without `html` an answer that a browser would open as a page (`text/html`,
XHTML, SVG, XML) is refused with 502, every answer carries `nosniff` and a
policy under which nothing runs, and one that says no type is sent as
`application/octet-stream`. A redirect (a 3xx with `location`) is passed on
only to an https site of `forms`, to a path under the block's own
`/__harness` addresses, or to `/` (the app); any other is 502. The program's
cookies never reach the browser, so a flow that leaves for another site and
comes back (a GitHub App created from a form) keeps its state in the program,
by the person the word names. A page opened signed out goes through the
sign-in and back; anyone who is not an admin gets "not found". A form of
such a page may post back to the address itself (a POST of a form type whose
`Origin` is the harness's own); every other write needs the header the
harness's own pages send. A feature
switch of the block may list these addresses in its `routes`.

**Public addresses: `public`.** For what cannot sign in (a webhook). Each
entry is one path under the `mount`, sent to the program:

```json
"mount": "/__foundry",
"public": [{ "path": "/hook", "methods": ["POST"],
  "headers": ["x-hub-signature-256", "x-github-event", "x-github-delivery"],
  "maxBody": 1048576, "concurrent": 8, "bodyTimeout": 10 }]
```

| Key | What |
| --- | --- |
| `path` | one plain path under the mount: this very path, nothing below it |
| `methods` | among `POST` and `GET` |
| `headers` | optional, up to 8: request headers passed on, lowercase. Beside them the program gets `content-type`, `accept` and the body's length, and nothing else. Never `cookie`, `authorization`, `host`, `origin`, or a header that starts with `x-harness`, `x-vertex-`, `cf-`, `x-forwarded-`, `proxy-` or `sec-` |
| `maxBody` | the most a request may carry, in bytes, 1 to 1048576 |
| `concurrent` | how many bodies are read at once, 1 to 32 |
| `bodyTimeout` | how long a body may take to arrive, in seconds, 1 to 30 |

The gate answers these before any sign-in. It reads the body itself, within
the limits, and sends the program the exact bytes (a signature over them still
verifies) with a word that says `via: "public"` and binds the method, the path
with its query, and the body's hash. Everything it does not pass on is the
same 404 `{"error":"not found"}`: another method, a body too large, one more
than `concurrent`, the block off, the plugin switched off, a program that is
not there; a body that is too slow is dropped with no answer. The program's
answer comes back without cookies, never as a page and never as a redirect.
A mount that holds only public addresses answers nothing else.

**Switched off.** A feature switch whose `routes` cover one of these
addresses refuses it, as it refuses any address; so does the plugin's own
switch, the one whose id is the plugin's id (in `plugin.json` or the block),
whatever its routes. A public address then answers 404, an address of the
harness 403 with the switch's sentence for an admin.

**What the gate asks the program: `inbox`, `check`.** Two optional keys of
`service`, each a plain path of the program that the gate itself calls with a
GET and a word that says `via: "gate"` (nobody is named in it). The gate
waits 3 seconds for the whole answer, reads at most 256 KB, and a program
that fails, is slow or is not running never breaks what asked.

```json
"service": { "name": "Foundry", "entry": "service.mjs", "env": [],
  "inbox": { "path": "/inbox" },
  "check": { "path": "/check", "name": "Foundry (GitHub issues as work items)" } }
```

| Key | Asked | The program answers |
| --- | --- | --- |
| `inbox` | `GET <path>?login=<login>&id=<GitHub number>`, for one admin at a time, at most once every 5 seconds per person (a failure is kept as long) | `{ "rows": [...] }`: what waits on that person, for their Inbox and notifications. At most 20 rows are taken. A row is `id` and `title` (required, 200 characters), `message` (500), `kind` (40; the plugin's id when left out), `href` (a path of the harness or an https address), `revision` and `updatedAt`. Nothing else of a row is kept (no chat to open, no message for an agent), an `id` is put under `<plugin id>:` when it is not already, and a row that is not one is left out |
| `check` | `GET <path>`, when the self-test runs | `{ "state", "says", "todo"? }`: one line of the self-test (`<id>-check`, under `name`), `state` among `ok`, `warn`, `fail` and `off`, `says` and `todo` at most 600 characters. Anything else is a failed line, in the gate's words |

Only admins are asked about, since `audience` is `admins`. While the block or
the plugin's own switch is off the program is not asked: no row, and a line
that says it is off.

**The door from a dsh: `door`.** A tool of the plugin runs in a person's dsh
and cannot open the program's socket. With a `door` the gate stands in
between, on one loopback listener for the doors of all plugins
(`gate/service-doors.mjs`, a port the system chooses, opened once a block
with a door runs):

```json
"service": { ...,
  "door": { "env": "FOUNDRY_BROKER", "audience": "admins", "paths": ["/submit", "/ping", "/sandbox"], "maxBody": 98304 } }
```

| Key | What |
| --- | --- |
| `env` | the stem of the two variables the dsh is given: `<env>_URL` and `<env>_TOKEN`. Capitals, at most 70 characters; never a variable of the harness, never one `plugin.json` declares (the gate makes these itself), and no two plugins' doors give the same |
| `audience` | `"admins"`: whose dsh is given the door. Nobody else's gets either variable |
| `paths` | 1 to 16 plain paths of the program: each one and what is below it, on a segment boundary (`/sandbox` lets `/sandbox/exec` through, not `/sandboxes`) |
| `maxBody` | the most a request may carry, in bytes, 1 to 1048576 |

`<env>_URL` is `http://127.0.0.1:<port>/<plugin id>`, to which the tool adds
a listed path (`${url}/submit`); `<env>_TOKEN` is 64 hex digits, sent as
`authorization: Bearer <token>`. Each dsh has a key of its own, made when it
starts and forgotten when it stops or its person is revoked; the gate keeps
the keys, so a program that starts again loses none. The gate checks, in
this order: a listed path, written plain (404), the key, in constant time,
of a person who is still an admin (401), GET or POST (405), the plugin's own
switch (503), the size (413). The program then receives the request at the
path behind the plugin's id (`/submit`), with `content-type` and `accept`,
never the key, and a word that says `via: "dsh"` and whose dsh asks:
`who.dsh` is `{ sub, login, role }`. It is no person's request: there is no
`sub` beside it. A request that carries an `Origin` (a page of a browser) is
not answered. A dsh that was running when the block was approved is given
the door at its next start.

The Plugins page says all of it in sentences before an admin approves, and the
self-test has a check per program (`<id>-service`): whether it runs and
listens, and how often it was started again. A program that declares a
`check` adds its own line (`<id>-check`). What the program prints is in the
gate's log, each line after `service <id>:`.

### The plugin's own dsh: `agent` and `view`

A plugin whose bundle must have a dsh process to itself (one that changes the
`PATH` or git's configuration of its whole process, as DeepSeek's
dsh-superagent does) declares an `agent`: one more dsh, not a person's, that
the harness runs the way it runs each person's (`gate/agent.mjs`). With a
`view`, an admin can switch a browser to it and back. The plugin ships no code
that runs in the gate for either: the Linux account, the folders, the profile,
the process, the key, the page, the cookie and the bar are the harness's own.

```json
"vertex": {
  "schema": 1,
  "audience": "admins",
  "agent": {
    "name": "Superagent",
    "port": 3090,
    "on": { "env": "SUPERAGENT" },
    "folders": [{ "name": "state", "env": "SUPERAGENT_STATE_DIR" }, { "name": "gh", "env": "SUPERAGENT_GH_CONFIG_DIR" }],
    "bundles": [
      { "dir": "superagent/bundle", "config": { "stateDir": { "folder": "state" } } },
      { "dir": "agent" },
      { "core": "llm-stream-retry" }
    ],
    "env": ["SUPERAGENT_REPOSITORY"],
    "key": { "env": "SUPERAGENT_API_KEY", "header": "x-superagent-key", "paths": ["/orchestrator/api"] },
    "admins": true,
    "boot": "gh/hosts.yml"
  },
  "view": { "hours": 2, "link": "superagent", "says": "It answers @mentions in one GitHub repository, as an account of its own." }
}
```

| Key of `agent` | What |
| --- | --- |
| `name` | how it is called: on its page, in the bar ("You are in the Superagent's harness"), in the audit trail and in errors |
| `port` | its loopback port, `3081` to `3100`: above the first admin's dsh, below every other person's |
| `on` | optional, `{ "env": NAME }`: it runs only while that variable (declared in `plugin.json`) says `1`, `on`, `true` or `yes`. Its page says when it is off |
| `folders` | optional: folders of its own beside its home and its dsh folder, each `{ "name", "env"? }`. `env` is the variable that tells that dsh where the folder is; the harness makes it, so it is neither one of the deployment's nor one of the harness's |
| `bundles` | what its profile loads, 1 to 8: `{ "dir": "<a folder inside the plugin>" }` or `{ "core": "llm-stream-retry" \| "compute-queue" }`, each optionally with `config`, the settings its row of the profile is first written with, and `row`, the id of that row when it is not the bundle's package name (the core's `llm-stream-retry` bundle is the package `@local/llm-stream-retry` and its row is `llm-stream-retry`) (sentences, numbers, `true`, `false`, or `{ "folder": "<one of folders>" }` for where that folder is). A row that exists is never replaced. A folder that is not a bundle in this image is left out. These need not be among `plugin.json`'s `bundles`, which are every person's |
| `env` | the deployment variables it is given, by name, each declared in `plugin.json` (`env.program` hands it to no person's dsh) |
| `key` | optional: a key the harness makes at each start, gives that dsh as `env`, and adds as `header` to the requests of an admin who looks at it, under `paths`. Those requests are sent with a loopback `Host` (and the harness's own `Origin` as that dsh's), as a bundle's API for callers on this machine expects. A bundle that checks the key tells the admin's panel from a person's agent calling it on `127.0.0.1` |
| `admins` | optional, `true`: it is told the logins of the admins (`VERTEX_ADMINS`, comma separated), as they are when it starts |
| `boot` | optional: `true`, it starts with the harness; a file of one of its `folders` (`gh/hosts.yml`), it starts with the harness once that file exists. Without it, and in any case, it starts when an admin opens it |
| `copies` | optional, `{ "max": 1 to 16, "noun"?: "repository" }`, with a `view`: that dsh runs in several copies, one per name an admin adds on its page (see "Several copies" below). `max` is how many at most, and no more than there are ports from `port` up to `3100`; `noun` is what the page calls what a copy stands for (lowercase letters, a word or two). Without it there is one dsh, as described here |

What that dsh is and gets:

- **Who.** The Linux user `h199000` (uid and gid 199000), never root and
  nobody else's: below every person's, and kept out of the range of the
  plugins' own programs. There is one such user, so a harness runs one agent:
  a second plugin's `agent` is off, and the Status page says whose the first is.
- **Where.** `/data/<the plugin's id>` (`VERTEX_AGENTS_DIR` names another base):
  `home` and `dsh`, its `HOME` and `DSH_HOME`, and the `folders` of the block,
  each `0700` and its user's. A plugin whose id is a folder of the harness's own
  (`auth`, `users`, `home`, `dsh`, `plugins`) has no agent. Files that are
  already there keep their owner: the Superagent's stay where they were.
- **Profile.** `web` in its own `DSH_HOME`, prepared before each start by the
  harness's own `gate/agent-setup.mjs`, run as that user: on a fresh profile
  the model as for a person (`profile.patch.yml`), then the `bundles`, linked.
  None of the harness's bundles, and none of `plugin.json`'s, is linked by
  itself.
- **Environment.** What every dsh gets of the deployment (the model route), the
  compute broker's variables for `<id>[bot]` (no GitHub login has brackets, so
  its usage and limits are no person's), `HARNESS_USER` and `VERTEX_AGENT_ID`
  (the plugin's id), `VERTEX_PUBLIC_ORIGIN`, `VERTEX_GITHUB_URL` and
  `VERTEX_GITHUB_API_URL` as a plugin's own program is told them, and what the
  block names: `env`, the `folders`' variables, the `key`, `VERTEX_ADMINS`.
  Nothing else of the gate's env.
- **Life.** Started when an admin opens it and as `boot` says; after it stopped
  by itself, after 10 s, doubling up to 5 min (an admin's Open starts it now);
  stopped when the block goes off or the harness stops. The self-test has a
  line for it (`<id>-agent`), and what it prints is in the gate's log, each
  line after `[<id>]`.

`view` needs an `agent`. Its addresses are the harness's own, named after the
plugin's id, so the block writes none:

| Address | What |
| --- | --- |
| `GET /__harness/<id>` | the page, for admins: `name`, `says`, whether it runs, and the Open button. The harness's own page; the plugin gives the two sentences and no markup |
| `POST /__harness/<id>/open` | from that page only: starts the dsh now, writes "Opened the `<name>`" in the audit trail, and sets the cookie `harness_view=<id>` for `hours` (1 to 24) |
| `GET /__harness/<id>/leave` | ends the cookie, for anyone signed in |
| `GET /__harness/api/<id>` | for admins: `{ name, enabled, running, starting, startedAt, restartsAt }` |

While an admin's browser carries the cookie, what it opens at the harness is
that dsh and not their own, WebSockets included, with a bar at the bottom to go
back. Only an admin, only while the block runs and the agent is on; anyone else
with the cookie stays in their own dsh. The cookie never reaches a dsh. In
that view a write must come from the harness's own pages. `link` is the key
the apps read the page's address under (`GET /__harness/api/me`, `links`), for
admins. A plugin whose id is a page of the harness (`login`, `status`,
`plugins`, ...) has no view.

#### Several copies: `copies`

A bundle that watches one thing per dsh (the Superagent: one GitHub repository)
is run several times over with `"copies": { "max": 8, "noun": "repository" }`
in its `agent`. The block is another block, so it has another hash and waits
for a new approval, and what the admin reads then says that up to `max` copies
may be added, each a separate program with its own folder, port and user.

No copy exists until an admin adds one, on the page `/__harness/<id>`, under a
name they choose: 1 to 31 lowercase letters, digits and dashes, a letter or a
digit first, and none of `home`, `dsh` and the block's `folders` (what the one
dsh of a block without `copies` kept right in the plugin's folder). The name is
the copy's folder and a part of its address, and is not changed afterwards.
What a copy is, is kept with the approvals, in `plugins.json`
(`copies.<id>.list`: `key`, `port`, `uid`, `at`, `by`), so it is the same at
every start.

Each copy is the dsh described above, with these differences:

- **Who.** A Linux user of its own, `h189001` to `h189031`, given when the copy
  is added: never 199000, never another copy's, and below the whole range of
  the plugins' own programs (190000 up), so no program ever had, or will
  have, one of these numbers. A process can read the files and
  the environment of any process of its own user, so this is what keeps one
  copy's token from another. A name keeps its user after it is removed
  (`copies.<id>.uids`), so the folder it left is still its own when the same
  name is added again, and no other name is ever given that user. There are 31
  such users: after 31 different names, removed ones counted, a new name is
  refused and the page says so.
- **Where.** `/data/<id>/<name>`: its `home`, its `dsh` and the block's
  `folders`, each `0700` and that copy's. `/data/<id>` itself is then the
  harness's (root, `0711`): a copy goes through it to its own folder, cannot
  list it, and cannot put anything in the place of another copy's folder. The
  harness, as root, gives each copy's folder to that copy and touches nothing
  inside it, as for the one dsh.
- **Port.** Its own, the lowest free one from the block's `port` up, given when
  it is added.
- **Environment.** `VERTEX_AGENT_ID` is still the plugin's id,
  `VERTEX_AGENT_COPY` is the copy's name, `HARNESS_USER` is `<id>:<name>`, and
  its model requests are counted as `<id>:<name>[bot]`, apart from the other
  copies'. `HOME`, `DSH_HOME` and the `folders`' variables name that copy's
  folders. The deployment variables of `env` are the same for every copy: what
  differs per copy (which repository, which token) is that copy's own settings,
  kept in its folders.
- **Key.** With `key`, one per copy, made at each start of the harness.
- **Life.** `boot` is asked of each copy, with a file of that copy's folders.
  Removing a copy stops it and forgets it; its folder is not deleted, and the
  page says so. A block that goes off (an approval withdrawn, the plugin
  deactivated) stops every copy and keeps the list. The gate's log has a copy's
  lines after `[<id>:<name>]`.

The addresses, in place of the ones above:

| Address | What |
| --- | --- |
| `GET /__harness/<id>` | the page, for admins: the copies, whether each runs, an Open and a Remove for each, and the form that adds one |
| `GET /__harness/api/<id>` | for admins: `{ name, enabled, max, noun, copies: [{ key, port, uid, addedAt, addedBy, running, starting, startedAt, restartsAt }] }` |
| `POST /__harness/api/<id>` | for admins, from the harness's own pages (its origin, and the header `x-harness: 1`): `{ "action": "add" \| "remove", "key": "<name>" }`. Answers the list as the `GET` does, or `{ error }` with 400, 403, 404 or 409. One line in the audit trail each |
| `POST /__harness/<id>/<name>/open` | from that page only: starts that copy now, writes "Opened the `<name of the agent>` of the `<noun>` `<name>`" in the audit trail, and sets the cookie `harness_view=<id>:<name>` for `hours` |
| `GET /__harness/<id>/<name>/leave`, `GET /__harness/<id>/leave` | ends the cookie, for anyone signed in |

The cookie names the copy, and the bar at the bottom of its pages does too. A
cookie that names a copy that is not there (removed since, or never added) is
ended by the next request, which the admin's own dsh answers. Members get "not
found" at every one of these addresses, as without `copies`.

What such a plugin needs beyond this (signing an account in, filling its
bundle's settings) is code of a bundle the agent loads: it runs in that dsh, as
that user, with what the block gave it, and never in the gate.

## Importing the core

A plugin's gate code (`gate.mjs`, `gate/`, `pages.mjs`) imports Vertex as
`vertex-core/...` (for example `vertex-core/gate/pages.mjs`). In the image,
`/opt/harness/node_modules/vertex-core` is the core itself; in this repository,
the `vertex-core` devDependency links it.

The code a plugin runs in a person's dsh (its bundle folders) does not: there it
is an npm package, and the core's files are not beside it. It imports the kit,
`@local/vertex-kit/...` (the `kit/` folder: redaction, Markdown file names,
outcome checks, schedules, a JSON store, evaluations, the session read), and
for what the core keeps between two calls (the model queue, the lanes) it asks
the service the core provides, `ctx.get('vertexCompute')` (`kit/services.js`).
A plugin's own program (a declared `service`) checks who asks with
`@local/vertex-kit/attest` (`kit/attest.js`) and asks the harness with
`@local/vertex-kit/gate` (`kit/gate.js`).
To read the tools a session is offered, a bundle calls `toolSchemas(ctx.tools,
agent)` or `toolNames(...)` from `@local/vertex-kit/tools` (`kit/tools.js`)
rather than `ctx.tools.schemas()`, which dsh removed in 0.2.3-alpha.2: the kit
asks `getAll()` where dsh has it and `schemas()` before. A plugin that needs it
declares `"@local/vertex-kit": "^1.1.0"` in `peerDependencies`.
The kit is linked beside `vertex-core` in the image and by the `@local/vertex-kit`
devDependency here, and `install-roadmap.mjs` links it into each profile.
`node scripts/pack-kit.mjs` makes its npm archive.
