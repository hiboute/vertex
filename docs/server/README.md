# Vertex Server

Vertex Server is one Docker image, `ghcr.io/hiboute/vertex-harness`, that runs the unmodified `dsh web` of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) for several people behind a GitHub sign-in (the gate): one agent, one set of folders and one Linux user per person, the iPhone, iPad and Mac apps, and a Plugins page.

For one person on their own machine you do not need it: see [Plugins without the server](../plugins-only.md).

## Image availability

Read this first.

- The image `ghcr.io/hiboute/vertex-harness` is built and published by the owner of Vertex from a separate repository. **The source of Vertex Server is not in this repository**, and that repository is private for now.
- **The image may not be public yet.** The owner may make it public later. Until then, `docker compose pull` answers `denied` or `unauthorized`, and only accounts the owner gave access to can pull it (after `docker login ghcr.io` with a token that has `read:packages`).
- Everything else here is public: the compose file, the settings template, the backup service and this documentation. When the image is public, the [Quick start](quick-start.md) works as written, with no account and no token.
- The tags are listed on the [package page](https://github.com/users/hiboute/packages/container/package/vertex-harness).

## Pages

| Page | What it covers |
| --- | --- |
| [Quick start](quick-start.md) | Vertex Server in about 10 minutes: download two files, fill five settings, start, sign in, add the first admin. |
| [GitHub sign-in](github-sign-in.md) | The GitHub App the gate needs: the one-click setup, the exact settings and callback URLs, and how to create it by hand. |
| [Configuration](configuration.md) | Every environment variable the server reads, grouped by feature, with defaults. |
| [Models](models.md) | Connecting an OpenAI-compatible endpoint: OpenAI, OpenRouter, Ollama, vLLM, LiteLLM. |
| [Plugins](plugins.md) | Activating plugins on the Plugins page, the plugin catalog, and what each plugin needs. |
| [Apps](apps.md) | Pointing the iPhone, iPad and Mac apps at your server. |
| [Upgrading](upgrading.md) | Image tags, DeepSeek base bumps, backups, restore and rollback. |
| [Troubleshooting](troubleshooting.md) | Symptoms, their causes and fixes. |

## What runs where

```
 browser / iPhone / iPad / Mac app
          |  HTTPS (PUBLIC_HOST)
       Caddy  (certificate from Let's Encrypt)
          |
   harness container (ghcr.io/hiboute/vertex-harness)
     gate.mjs  -- GitHub sign-in, People page, Plugins page, Status
       |-- dsh web for person A (own Linux user, /data/users/a/)
       |-- dsh web for person B
       '-- plugin programs (optional)
          |
   your model endpoint (OpenAI-compatible /v1)
```

Everything people make (chats, files, repositories, settings) lives in one Docker volume, `harness-data`, mounted at `/data`. Updating the image never touches it.

The install files live in [`install/`](../../install): `compose.yaml`, `.env.example`, and `backup/` (the optional nightly backup service). How Vertex stays a thin layer on upstream: [upstream alignment](../upstream-alignment.md).
