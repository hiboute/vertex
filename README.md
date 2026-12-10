# Vertex

Vertex is a set of additions to the official [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`), the open-source coding agent with a Web UI. It changes nothing in DeepSeek Harness: everything it adds goes through the public plugin seams dsh documents, so you can take it, or part of it, on a dsh of your own.

## Three layers

| Layer | What it is | Where |
| --- | --- | --- |
| **1. DeepSeek Harness, unmodified** | Upstream's `@deepseek-ai/dsh`, as published on npm. Vertex never edits its files. | [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) |
| **2. Plugins (mods)** | Ordinary dsh plugins, each installing on a plain `dsh web` as well as on Vertex Server. You write your own, or take someone else's from their repository. | The rules and an example to copy are here: [Write your own mod](docs/write-your-own-mod.md), [`examples/hello-mod`](examples/hello-mod) |
| **3. Vertex Server** | One Docker image, `ghcr.io/hiboute/vertex`, that runs the unmodified `dsh web` for several people: GitHub sign-in, one agent and one set of folders per person, a Plugins page, and native iPhone, iPad and Mac apps. | This repository: the source (below), the install files ([`install/`](install)) and the documentation ([`docs/server/`](docs/server/README.md)) |

**Source and image.** Everything is here, under the MIT license: the server's source (gate, core bundles, Dockerfile, native apps), the example mod, the install files and the documentation. The image is built from this repository's `Dockerfile` and published as `ghcr.io/hiboute/vertex` by [`publish.yml`](.github/workflows/publish.yml); you can also build it yourself ([Source and image](docs/server/README.md#source-and-image)).

## Two ways to use it

### For yourself: mods on a plain `dsh web`

```sh
npm install -g @deepseek-ai/dsh@0.2.3-alpha.4     # Node 24 or later
C=$(git ls-remote https://github.com/hiboute/vertex.git main | cut -f1)
dsh plugin --profile web add "git+https://github.com/hiboute/vertex.git#$C&path:/examples/hello-mod"
dsh web
```

That installs the example mod; any other mod installs the same way from its own repository, or from dsh's Discover with a plugin index. How: [docs/plugins-only.md](docs/plugins-only.md). Write one: [docs/write-your-own-mod.md](docs/write-your-own-mod.md).

### For a team: Vertex Server

```sh
mkdir vertex && cd vertex
curl -fsSLo compose.yaml https://raw.githubusercontent.com/hiboute/vertex/main/install/compose.yaml
curl -fsSLo .env https://raw.githubusercontent.com/hiboute/vertex/main/install/.env.example
chmod 600 .env
# fill PUBLIC_HOST, VERTEX_ADMINS, LLM_BASE_URL, LLM_API_KEY, LLM_MODEL in .env
docker compose up -d
```

Then create the GitHub sign-in in one click and let people in: [Quick start](docs/server/quick-start.md).

Plugins: each person's Discover lists the public Vertex plugins (`hiboute/vertex-plugins-public`), and the first time they open Vertex a **Choose your plugins** window lets them install the ones they want; nothing is installed for them. Another index, or none: `VERTEX_PLUGIN_INDEXES` ([Plugins](docs/server/plugins.md)).

## Documentation

| Page | What it covers |
| --- | --- |
| [Plugins without the server](docs/plugins-only.md) | Installing mods on a plain `dsh web`: Discover, exact commands, variables. |
| [Write your own mod](docs/write-your-own-mod.md) | The rules of a Vertex mod and a walk through `examples/hello-mod`. |
| [Upstream alignment](docs/upstream-alignment.md) | How Vertex stays a thin layer on DeepSeek Harness, and how a new upstream release is taken. |
| [Vertex Server](docs/server/README.md) | Quick start, GitHub sign-in, configuration, models, plugins, apps, upgrading, troubleshooting. |

## Repository layout

```
examples/hello-mod/          the smallest mod, to copy
docs/                        documentation (docs/server/ for Vertex Server)
install/                     Vertex Server install: compose.yaml, .env.example, vertex.sh, backup service

Dockerfile                   the Vertex Server image (dsh from npm or from dsh-dist, plus everything below)
entrypoint.sh, profile-setup.sh   start-up: wires dsh, the gate and the bundles together
gate.mjs, gate/              the gate: GitHub sign-in, one dsh per person, Plugins page, Status, admin
gate-auth/, lib/, kit/       shared code of the gate and the bundles (kit is @local/vertex-kit)
<bundle>/                    core dsh plugins of the server, one folder each: compute-queue/,
                             git-workspace/, harness-account/, vertex-brand/, vertex-defaults/,
                             vertex-look/, vertex-onboarding/, vertex-updates/, gate-auth/
shell/                       BASH_ENV and the ~/.local install paths of every agent shell and terminal
plugins/                     where a deployment's own plugins go (empty in the image); every optional
                             feature is a native dsh plugin of hiboute/vertex-plugins
ios/                         native iPhone, iPad (Harness) and Mac (VertexMac) apps, XcodeGen project
scripts/                     test runner, package and docs checks, upgrade check, plugin index builder
tests/                       runtime suites and the image smoke test (tests/image-smoke)
.github/workflows/           tests, image publish, plugin index, apps CI, upgrade checks
```

## Develop

```sh
npm ci                     # Node 24
npm test                   # unit suites
npm run test:browser       # browser suites (Chromium via Playwright)
npm run test:runtime       # runtime suites (start real dsh processes)
npm run test:all           # all three
npm run test:image         # builds the Dockerfile and runs the image smoke test (Docker)
npm run index              # writes index.json for this checkout's HEAD
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, see [LICENSE](LICENSE). DeepSeek Harness is a project of its own authors, under its own license; Vertex is not affiliated with DeepSeek.
