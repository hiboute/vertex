# Quick start: Vertex Server in 10 minutes

At the end of this page you have Vertex running at `https://<your address>`, you are signed in as its admin, and you can let other people in.

## 1. Prerequisites

- **A Linux machine** reachable from the internet (a small cloud server is enough: 2 CPUs, 4 GB of memory, 20 GB of disk; more memory if several people run builds and tests at once).
- **Docker Engine with the Compose plugin, version 2.23 or later.** Check with `docker compose version`. Install: <https://docs.docker.com/engine/install/>.
- **A DNS name** (for example `vertex.example.com`) with an `A` (and optionally `AAAA`) record pointing at the machine. Check with `dig +short vertex.example.com`.
- **Ports 80 and 443 open** to the internet: Caddy, in the compose file, uses them to get and renew the HTTPS certificate. HTTPS is required: GitHub only sends people back to an `https://` address.
- **A GitHub account** for each person who signs in. The first admin's account also owns the sign-in GitHub App (created in one click in step 5).
- **The image** `ghcr.io/hiboute/vertex`, published from this repository ([Source and image](README.md#source-and-image)), or one you build yourself from a checkout.
- **A model endpoint** that speaks the OpenAI API (`/v1/chat/completions`): OpenAI, OpenRouter, a LiteLLM gateway, vLLM, Ollama... and its key. See [Models](models.md).

## 2. Download the compose file and the settings template

```sh
mkdir vertex && cd vertex
curl -fsSLo compose.yaml https://raw.githubusercontent.com/hiboute/vertex/main/install/compose.yaml
curl -fsSLo .env https://raw.githubusercontent.com/hiboute/vertex/main/install/.env.example
chmod 600 .env
```

Prefer a checkout? `git clone https://github.com/hiboute/vertex.git && cd vertex/install && ./vertex.sh install` asks the same five questions, writes `.env` and starts everything (see [`install/README.md`](../../install/README.md)).

## 3. Fill the five required settings

Open `.env` and set the **Required** block:

| Setting | Example | What |
| --- | --- | --- |
| `PUBLIC_HOST` | `vertex.example.com` | The address people open, without `https://`. |
| `VERTEX_ADMINS` | `octocat` | GitHub login(s) of the admins, comma-separated. Recommended: left empty, the first person to set up GitHub sign-in becomes the admin. |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | The model endpoint, ending in `/v1`. |
| `LLM_API_KEY` | (your key) | Its key. Leave empty for an endpoint without one (Ollama). |
| `LLM_MODEL` | `gpt-5` | The model id everyone gets by default. |

Pin the image to a release for predictable updates, for example `VERTEX_IMAGE=ghcr.io/hiboute/vertex:0.1.0` (the tags are listed on the [package page](https://github.com/users/hiboute/packages/container/package/vertex)). Everything else is optional: [Configuration](configuration.md).

Check the file before starting:

```sh
docker compose config --quiet && echo OK
```

A missing required setting is named in the error (`set PUBLIC_HOST in .env`).

## 4. Start

```sh
docker compose up -d
docker compose ps          # harness turns "healthy" after about a minute
```

The first start pulls the image (a few minutes on a slow link) and prepares the data volume.

## 5. First sign-in: create the GitHub App

No GitHub App exists yet, so nobody can sign in. Make sure you are signed in to github.com as one of the logins in `VERTEX_ADMINS`, then open `https://<PUBLIC_HOST>`: the sign-in page shows **Set up GitHub sign-in**. Press it, press **Create the GitHub App**, confirm on GitHub, and you come back signed in.

The server keeps the app only when its owner (the GitHub account that created it) is in `VERTEX_ADMINS`, so a stranger who finds your new server first cannot claim it. Left `VERTEX_ADMINS` empty? Then the server is first come, first served: whoever sets up GitHub sign-in first becomes its admin, so do it right after the first start. GitHub hands the app's keys straight to the server (they stay in the data volume, readable by root only); nothing to copy. Details and the manual alternative: [GitHub sign-in](github-sign-in.md).

After the first sign-in GitHub asks you to **install** the app on your account (choose the repositories the agent may work on, or all). Each person does this once.

## 6. Add people and admins

- **Admins** are the logins in `VERTEX_ADMINS`, plus anyone an admin promotes in **Settings > User access**. Admins in `VERTEX_ADMINS` cannot be removed or demoted there; to change that list, edit `.env` and run `docker compose up -d`.
- **Everyone else** signs in at `https://<PUBLIC_HOST>` and waits until an admin lets them in: their request shows in **Settings > User access** under "Waiting for access" (the old `/__harness/admin` address opens that section). An admin can also allow a GitHub username before the person signs in. Each person gets their own agent, folders and Linux user.
- **Teams** group people in User access: an admin creates, renames and deletes them and puts people in them, and a person can be in several. Teams organize the list (each person shows theirs, and the list can show one team); they give no rights and set no limits.

## 7. Next steps

- Use the apps: [Apps](apps.md).
- Add plugins: [Plugins](plugins.md).
- Turn on nightly backups and plan updates: [Upgrading](upgrading.md).
- Something does not work: [Troubleshooting](troubleshooting.md).

## Already running a reverse proxy?

Drop Caddy and publish the harness port on localhost instead. Create `compose.override.yaml` beside `compose.yaml` (Compose reads it by itself):

```yaml
services:
  harness:
    ports: ["127.0.0.1:8080:8080"]
  caddy:
    profiles: [disabled]
```

Your proxy must serve `https://<PUBLIC_HOST>`, forward WebSocket upgrades, keep the `Host` header, and not buffer responses (answers stream token by token). With nginx: `proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_buffering off; proxy_read_timeout 1h;`.
