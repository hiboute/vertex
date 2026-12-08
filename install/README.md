# Install Vertex on your own server

One machine with Docker, a DNS name pointing at it, and an OpenAI-compatible
model endpoint. About five minutes. The full guide, with every setting, is
[`docs/server/`](../docs/server/README.md).

The files here:

| File | What |
| --- | --- |
| `compose.yaml` | Standalone: the published image behind Caddy. Download it with `.env.example` and run `docker compose up -d` ([quick start](../docs/server/quick-start.md)). |
| `.env.example` | Every setting, commented. Copied to `.env`. |
| `vertex.sh` | Install and update from a checkout (below). |
| `compose.checkout.yaml`, `compose.source.yaml` | Added by `vertex.sh`: the backup image built from `./backup`, and the harness built from source when `VERTEX_IMAGE` is empty. |

## 1. Install from a checkout

```sh
git clone https://github.com/hiboute/vertex.git
cd vertex/install
./vertex.sh install
```

It asks for five things and writes them to `install/.env` (mode 600):

| Question | Example |
| --- | --- |
| Address of this server | `vertex.example.com` (ports 80 and 443 open; Caddy gets the certificate) |
| Admins (GitHub logins) | `octocat` |
| Model endpoint | `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, `http://host.docker.internal:11434/v1` (Ollama on the same machine), a LiteLLM... |
| Model API key | |
| Model id | `gpt-5`, `deepseek/deepseek-v3.2`, `qwen3-coder`... |

Everything else in [`.env.example`](.env.example) is optional (voice,
backups; every variable: [configuration](../docs/server/configuration.md)). That endpoint is the one model provider the server sets up; any
other is added by each person in Settings -> Models, see
[`docs/server/model-providers.md`](../docs/server/model-providers.md). Edit `.env` and run `./vertex.sh start` to
apply a change.

## 2. Sign-in

Sign-in is GitHub only. Signed in to github.com as one of the admins you
named (`VERTEX_ADMINS`), open `https://<your address>` and press **Set up
GitHub sign-in**: GitHub creates the sign-in app in one click (its keys stay
on the server, in the data volume). The server keeps the app only when an
admin created it, so nobody else can claim a new server.

Then sign in as one of the admins. Other people sign in too and wait until an
admin lets them in from Settings > User access (the old `/__harness/admin`
address opens it).

## 3. Apps

The iPhone, iPad and Mac apps start with **Connect to your server**: type the
address (`vertex.example.com`), the app checks it is a Vertex server, then
signs in with GitHub. The models, plugins and settings all come from the
server, so there is nothing else to set up in the app. Settings, Server,
Change server goes back to that screen.

## 4. Updates

```sh
./vertex.sh update             # now
./vertex.sh auto-update on     # every night at 04:30 (cron), log in install/update.log
```

Two ways to get new versions, set in `.env`:

- `VERTEX_IMAGE=ghcr.io/hiboute/vertex:latest` (or `:main`, or a
  fixed `:1.4.0`): an update pulls the published image, nothing is built here.
  The image is published by `.github/workflows/publish.yml` on every push to
  `main` (`:main`, `:sha-<commit>`) and every `vX.Y.Z` tag (`:X.Y.Z`, `:latest`).
- `VERTEX_IMAGE` empty: an update fetches the newest commit of
  `VERTEX_CHANNEL` (`main` by default) and builds the image here.

Either way the new image is ready before the old one stops.

A new install pulls `:latest` by default (`VERTEX_IMAGE` in `.env.example`),
so nothing is built on the server; set `VERTEX_IMAGE=` (empty) to build from
this checkout instead. The
data volume (everyone's sessions, files and settings) is never touched, and
answers in progress are let finish first (up to 10 minutes).

Where new versions come from: Vertex pins the agent runtime it runs
(`@deepseek-ai/dsh` on npm) and its plugins. Every night the repository's
upgrade check (`.github/workflows/upgrade-check.yml`) moves the pins to the
newest releases, runs every test suite on them, and when all pass opens a pull
request "Runtime: @deepseek-ai/dsh <version>". Once it is merged, every
install takes it with its next update.

## Day to day

```sh
./vertex.sh status       # containers and the Vertex version running
./vertex.sh logs         # the harness log (add caddy or backup for those)
./vertex.sh stop | start
```

Back up with the four `VERTEX_BACKUP_*` values (restic to any S3 bucket): a
nightly encrypted copy of the data volume, shown on the Status page. `vertex.sh`
always runs the backup service (it idles until they are set); with the
standalone compose, add `COMPOSE_PROFILES=backup` to `.env`. Restore and
rollback: [upgrading](../docs/server/upgrading.md).
