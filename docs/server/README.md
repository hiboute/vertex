# Vertex Server

Vertex Server is one Docker image, `ghcr.io/hiboute/vertex`, that runs the unmodified `dsh web` of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) for several people behind a GitHub sign-in (the gate): one agent, one set of folders and one Linux user per person, the iPhone, iPad and Mac apps, and a Plugins page.

For one person on their own machine you do not need it: see [Plugins without the server](../plugins-only.md).

## Source and image

- The source of Vertex Server is in this repository: the gate (`gate.mjs`, `gate/`), the core bundles (one folder each at the root, such as `compute-queue/`, `git-workspace/`, `harness-account/`), the `Dockerfile`, and the iPhone, iPad and Mac apps (`ios/`). The repository [README](../../README.md#repository-layout) lists every folder.
- The image `ghcr.io/hiboute/vertex` is built from this repository's `Dockerfile` by the [`publish` workflow](../../.github/workflows/publish.yml): `:main` on every push to `main`, `:sha-<7>` for each commit, and `:X.Y.Z` plus `:latest` for each `vX.Y.Z` tag. The tags are listed on the [package page](https://github.com/users/hiboute/packages/container/package/vertex).
- You can also build it yourself: `docker build -t vertex:local .` at the root of a checkout, then set `VERTEX_IMAGE=vertex:local` in `.env` (or use `install/vertex.sh` with `VERTEX_IMAGE` empty, which builds from the checkout).

## Pages

| Page | What it covers |
| --- | --- |
| [Quick start](quick-start.md) | Vertex Server in about 10 minutes: download two files, fill five settings, start, sign in, add the first admin. |
| [GitHub sign-in](github-sign-in.md) | The GitHub App the gate needs: the one-click setup, the exact settings and callback URLs, and how to create it by hand. |
| [Configuration](configuration.md) | Every environment variable the server reads, grouped by feature, with defaults. |
| [Isolation between people](isolation.md) | What keeps one person's agent away from another's files, the deployment's keys and the internal network, and what it does not cover. |
| [Models](models.md) | Connecting an OpenAI-compatible endpoint: OpenAI, OpenRouter, Ollama, vLLM, LiteLLM. |
| [Model providers](model-providers.md) | The one provider the server seeds, and how people add their own in Settings -> Models. |
| [Plugins](plugins.md) | The plugin indexes everyone installs plugins from, and what each plugin needs. |
| [Brand](brand.md) | Your own product name and pictures (logo, sign-in page, favicon, app icon), from Settings > Brand or a folder. |
| [Apps](apps.md) | Pointing the iPhone, iPad and Mac apps at your server. |
| [Upgrading](upgrading.md) | Image tags, DeepSeek base bumps, backups, restore and rollback. |
| [Troubleshooting](troubleshooting.md) | Symptoms, their causes and fixes. |
| [Roadmap](roadmap.md) | The project-work features (missions, project memory, workbench, runners) and their current limits. |

## What runs where

```
 browser / iPhone / iPad / Mac app
          |  HTTPS (PUBLIC_HOST)
       Caddy  (certificate from Let's Encrypt)
          |
   Vertex container (ghcr.io/hiboute/vertex)
     gate.mjs  -- GitHub sign-in, people and teams API, Status
       |-- dsh web for person A (own Linux user, /data/users/a/)
       |-- dsh web for person B
       '-- plugin programs (optional)
          |
   your model endpoint (OpenAI-compatible /v1)
```

Everything people make (chats, files, repositories, settings) lives in one Docker volume, `harness-data`, mounted at `/data`. Updating the image never touches it.

The install files live in [`install/`](../../install): `compose.yaml` (standalone), `.env.example`, `backup/` (the optional nightly backup service) and `vertex.sh` for an install from a checkout ([`install/README.md`](../../install/README.md)). How Vertex stays a thin layer on upstream: [upstream alignment](../upstream-alignment.md).
