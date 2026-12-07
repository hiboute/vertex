# Vertex

Vertex is a set of additions to the official [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`), the open-source coding agent with a Web UI. It changes nothing in DeepSeek Harness: everything it adds goes through the public plugin seams dsh documents, so you can take it, or part of it, on a dsh of your own.

## Three layers

| Layer | What it is | Where |
| --- | --- | --- |
| **1. DeepSeek Harness, unmodified** | Upstream's `@deepseek-ai/dsh`, as published on npm. Vertex never edits its files. | [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) |
| **2. Plugins (mods)** | Ordinary dsh plugins, each installing on a plain `dsh web` as well as on Vertex Server. You write your own, or take someone else's from their repository. | The rules and an example to copy are here: [Write your own mod](docs/write-your-own-mod.md), [`examples/hello-mod`](examples/hello-mod) |
| **3. Vertex Server** | One Docker image, `ghcr.io/hiboute/vertex-harness`, that runs the unmodified `dsh web` for several people: GitHub sign-in, one agent and one set of folders per person, a Plugins page, and native iPhone, iPad and Mac apps. | The image; its install files and documentation are here ([`install/`](install), [`docs/server/`](docs/server/README.md)) |

**About the image.** The source of Vertex Server is in a separate repository that is private for now, and the image `ghcr.io/hiboute/vertex-harness` may not be public yet: the owner may make it public later. Until then, pulling it needs access granted by the owner. The example mod, the install files and all the documentation in this repository are public and MIT-licensed. Details: [Image availability](docs/server/README.md#image-availability).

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
# fill PUBLIC_HOST, HARNESS_ADMINS, LLM_BASE_URL, LLM_API_KEY, LLM_MODEL in .env
docker compose up -d
```

Then create the GitHub sign-in in one click and let people in: [Quick start](docs/server/quick-start.md).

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
scripts/                     tests runner, plugin index builder
install/                     Vertex Server: compose.yaml, .env.example, backup service
docs/                        documentation
```

## Develop

```sh
npm ci                 # Node 24
npm test               # tests
npm run index          # writes index.json for this checkout's HEAD
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, see [LICENSE](LICENSE). DeepSeek Harness is a project of its own authors, under its own license; Vertex is not affiliated with DeepSeek.
