# Configuration reference

Every environment variable Vertex Server reads, grouped by feature. With [`install/compose.yaml`](../../install/compose.yaml), you set them in `.env` beside it: the whole file reaches the server container (`env_file: .env`), so any variable below works there. Then apply with `docker compose up -d`.

Columns: **Required** (the server refuses to start without it), **Default** (what applies when the variable is unset or empty), and what it does. "In code" defaults are the gate's or the bundle's own; where `install/compose.yaml` or `.env.example` sets another value, both are given.

The settings were named `HARNESS_*` before; a server still reads the old name when the `VERTEX_*` one is unset, so an existing `.env` keeps working: `HARNESS_ADMINS`, `HARNESS_MEMORY`, `HARNESS_NAME`, `HARNESS_GITHUB_APP_NAME`, `HARNESS_REFRESH_SECONDS`, `HARNESS_LEGACY_USER`, `HARNESS_LEGACY_HOME`, `HARNESS_LEGACY_DSH_HOME`, `HARNESS_LEGACY_UID`, `HARNESS_BACKUP_ACCESS_KEY_ID`, `HARNESS_BACKUP_SECRET_ACCESS_KEY`, `HARNESS_BACKUP_REPOSITORY`, `HARNESS_BACKUP_PASSWORD`, and for the ones set by Vertex itself, `HARNESS_USERS_DIR`, `HARNESS_PROFILE_SETUP`, `HARNESS_CONTEXT_SYNC`, `HARNESS_USER`.

Never put secret values in a file you commit. Variables marked **secret** hold keys or tokens.

- [Required](#required)
- [Image, install and updates](#image-install-and-updates)
- [Server and sign-in](#server-and-sign-in)
- [Cloudflare Access (optional)](#cloudflare-access-optional)
- [Models](#models)
- [Compute, limits and shutdown](#compute-limits-and-shutdown)
- [Isolation between people](#isolation-between-people)
- [Voice](#voice)
- [Agent features (core bundles)](#agent-features-core-bundles)
- [Plugins](#plugins)
- [Plugin variables](#plugin-variables)
- [Maintenance, updates and error reports](#maintenance-updates-and-error-reports)
- [Backups](#backups)
- [Set by Vertex itself](#set-by-vertex-itself)

## Required

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `PUBLIC_HOST` | yes | none (the gate falls back to `localhost` and logs a warning) | The address people and the apps open, `host` or `host:port`, without `https://`. The GitHub callback URL, the cookie origin, the setup page and Caddy's certificate are built from it. |
| `VERTEX_ADMINS` | no, but recommended | none: the first person to set up GitHub sign-in becomes the admin | GitHub logins of the admins, comma-separated, case-insensitive (`HARNESS_ADMINS` is still read). They are admins from the first start and cannot be removed or demoted in Settings > User access. |
| `LLM_BASE_URL` | yes (install compose) | none | The model endpoint, OpenAI-compatible, ending in `/v1`. `install/compose.yaml` passes it to the server as `LITELLM_BASE_URL`. |
| `LLM_API_KEY` | no | `none` | **Secret.** The endpoint's key, passed as `LITELLM_API_KEY`. |
| `LLM_MODEL` | yes (install compose) | none | The model id everyone gets by default, passed as `LITELLM_MODEL`. |

## Image, install and updates

Read by `install/compose.yaml`, not by the server.

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `VERTEX_IMAGE` | no | `ghcr.io/hiboute/vertex:latest` | The image to run. Tags: `:X.Y.Z` (one release, recommended), `:latest` (newest release), `:main` (every merged change), `:sha-<7>` (one commit). With `install/vertex.sh` from a checkout, empty builds the image from source. |
| `VERTEX_CHANNEL` | no | `main` | `install/vertex.sh` only, with `VERTEX_IMAGE` empty: the branch an update fetches and builds. |
| `VERTEX_MEMORY` | no | `4g` | Memory limit of the server container: the gate, every person's agent and the commands they run. |
| `COMPOSE_PROFILES` | no | none | Docker Compose's own variable. `backup` adds the nightly backup service. |

## Server and sign-in

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `VERTEX_NAME` | no | `Vertex` | How the apps and pages name this server (shown before sign-in). |
| `VERTEX_BRAND_DIR` | no | `/data/brand` | The brand folder: the product name and the pictures an admin set in Settings > Brand (logo, sidebar name, sign-in logo and background, favicon, app icon). A picture can also be copied in by hand as `<slot>.<svg\|png\|jpg\|webp\|ico>`; see [Brand](brand.md). |
| `VERTEX_GITHUB_APP_NAME` | no | `Vertex (<PUBLIC_HOST>)` | Name proposed for the GitHub App the setup page creates. See [GitHub sign-in](github-sign-in.md). |
| `SESSION_DAYS` | no | `365` | Days a browser or app sign-in lasts after its last use. |
| `VERTEX_REFRESH_SECONDS` | no | `300` | How often the gate refreshes people's GitHub user tokens ahead of their expiry. |
| `GITHUB_URL` | no | `https://github.com` | GitHub's web address, for GitHub Enterprise Server. |
| `GITHUB_API_URL` | no | `https://api.github.com` | GitHub's API address, for GitHub Enterprise Server (`https://<host>/api/v3`). |
| `GATE_PORT` | no | `8080` | Port the gate listens on inside the container. Caddy and the healthcheck expect 8080. |
| `GATE_INSECURE_NO_ACCESS` | no | unset | `1` turns off the Secure cookie flag, the same-origin checks and the Access check, for a local plain-HTTP test only. Never on a server people use. |
| `VERTEX_LEGACY_USER` | no | unset | A GitHub login whose agent keeps the single-user layout of older installs (`/data/dsh`, `/data/home`, uid 1000) instead of `/data/users/<login>/`. Only for servers that existed before the multi-person sign-in. |
| `VERTEX_LEGACY_HOME` | no | `/data/home` | That person's HOME. |
| `VERTEX_LEGACY_DSH_HOME` | no | `/data/dsh` | That person's dsh state folder. |
| `VERTEX_LEGACY_UID` | no | `1000` | That person's Linux uid. |
| `DSH_PORT` | no | `3080` | Loopback port of that person's dsh. |

## Cloudflare Access (optional)

Leave these unset unless a Cloudflare Access application protects `PUBLIC_HOST`. When `ACCESS_TEAM_DOMAIN` is set, every request must also carry a valid Access token.

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `ACCESS_TEAM_DOMAIN` | no | unset (check off) | The Access team domain, e.g. `yourteam.cloudflareaccess.com`. Turns the check on. |
| `ACCESS_AUD` | no | unset | Accepted application audience tags, comma-separated. |
| `ACCESS_EMAILS` | no | unset | Accepted emails, comma-separated; these people may also open the GitHub setup page. |
| `ACCESS_SERVICE_TOKENS` | no | unset | Access service-token client ids allowed through, comma-separated. |
| `ACCESS_SERVICE_TOKEN_USER` | no | unset | The GitHub login a service token acts as. |

## Models

See [Models](models.md) for endpoint examples.

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `LITELLM_BASE_URL` | no | unset (no provider is seeded; each person adds one) | The standard provider's OpenAI-compatible address. Set from `LLM_BASE_URL` by `install/compose.yaml`. Written into each person's profile on their first start as provider `litellm`. |
| `LITELLM_API_KEY` | no | unset | **Secret.** Its key. Set from `LLM_API_KEY`. |
| `LITELLM_MODEL` | no | `spark` in code; `LLM_MODEL` in the install | The default model id for new chats, also used by automations, the test set and plugins as "the default model". |
| `LITELLM_PUBLIC_BASE_URL` | no | unset | Comma-separated older addresses of the same endpoint: profiles still pointing at one are moved to `LITELLM_BASE_URL`. |
| `CONTEXT_WINDOW_CAP` | no | `262144` in code; `0` in the install | Context window, in tokens, written for the standard provider's models. `0` shows the model's full window as the endpoint reports it; a number caps it, which makes dsh compact earlier. |
| `CONTEXT_SYNC_SECONDS` | no | `30` | How often each person's profile is kept in step with the endpoint's model list (context size, served models). `0` turns it off. |
| `FETCH_TIMEOUT_MS` | no | `1800000` | Node's fetch limit, in ms, for response headers and silence in a body, in every Node process of the image. Raise it for slow, self-hosted models; `0` is no limit. |
| `STREAM_IDLE_TIMEOUT_MS` | no | `1800000` | dsh's stream idle and request limits, in ms, for the standard provider. `0` is no limit. |
| `AUTOMATIONS_DRAFT_MODEL` | no | `LITELLM_MODEL` | The model that drafts an automation from a sentence. |
| `TESTSET_MODEL` | no | `spark` | The model the Test set page asks. |
| `VERTEX_PLUGIN_AUTO_UPDATE_TICK_MS` | no | `300000` | How often the gate looks whether automatic plugin updates (Settings > Plugins for everyone) are due, in ms. The schedule itself (every hour, 6 hours or day) is set on that page. |
| `TESTSET_EVERY_MS` | no | `600000` | How often the background test set runs, in ms. `0` turns it off. |
| `TESTSET_ROLLBACK` | no | on | `0` stops the test set from switching a model server back after a failed model update (only with a model-server plugin). |
| `SECOND_MODEL` | no | unset (feature off) | The optional second model: a model id on the same endpoint that people may pick for one chat. On only with `SECOND_MODEL_API_KEY`. Acts on profiles that have a provider with id `second`. |
| `SECOND_MODEL_NAME` | no | `SECOND_MODEL` | Its display name. |
| `SECOND_MODEL_API_KEY` | no | unset | **Secret.** A key limited to that model. |
| `SECOND_MODEL_DAILY_TOKENS` | no | `1000000` | Tokens per person and day on the second model (in and out). `0` is no limit. |
| `SUBAGENT_API_KEY` | no | unset | **Secret.** Legacy: the key of `cloud` provider rows older images wrote into profiles. Handed to admins' agents only. New installs leave it unset. |

## Compute, limits and shutdown

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `COMPUTE_CAPACITY` | no | `3` (1 to 64) | Model requests in flight at once, for the whole server. Others wait in a queue shown above the composer. |
| `COMPUTE_MAX_PER_USER` | no | `2` in code; `3` in `.env.example` | Model requests in flight at once for one person (at most `COMPUTE_CAPACITY`). Below the capacity it keeps a slot free for others. |
| `PERSON_DAILY_TOKENS` | no | `0` (none) | Default daily token cap for members. Admins set each person's own in Settings > User access. |
| `SESSION_MEMORY_MB` | no | `2048` | Memory one chat's commands may use before they are stopped. |
| `SESSION_MAX_PROCESSES` | no | `256` | Processes one chat's commands may run at once. |
| `SESSION_CPU_MINUTES` | no | `10` | CPU minutes after which a chat's commands get a lower priority. |
| `SESSION_PRESSURE_PERCENT` | no | `90` | Container memory use, in percent, at which the largest chat's commands are stopped first. |
| `SESSION_GUARD_SECONDS` | no | `5` | How often the gate checks those limits. |
| `DRAIN_MAX_MS` | no | `600000` | On stop or update, how long the gate waits for answers in progress before stopping every agent. `0` stops at once. Keep the compose `stop_grace_period` (11 minutes) above it. |
| `DRAIN_QUIET_MS` | no | `20000` | How long nothing must be in progress before the gate stops early. |
| `PERSON_DISK_GB` | no | `20` | Space each member's files may take (their agent's home and workspaces). Over it, and for every member while the data volume has under 5% and under 2 GB free, their next model request is refused with a sentence that says why. Admins are not held by it. `0` for no limit. |

## Isolation between people

Each person's agent runs as their own Linux user, with private folders and their own dsh. These settings decide what those agents can reach beyond that. More: [Isolation between people](isolation.md).

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `VERTEX_MODEL_PROXY_PORT` | no | `3090` | Loopback port of the gate's model route. People's agents get this route and a key of their own instead of `LITELLM_API_KEY` and `SECOND_MODEL_API_KEY` (and `VOICE_API_KEY` without `VOICE_BASE_URL`, and admins' `SUBAGENT_API_KEY`), so the deployment's keys never reach them. `off` hands every agent the real keys, as before. |
| `VERTEX_MODEL_ROUTE_KEYS` | no | set by the gate | Not set by hand: the gate tells each person's context-sync which keys are route keys, so model rows using them move to the route. |
| `VERTEX_NETWORK_POLICY` | no | `private` | `private`: people's agents reach the internet and loopback, not the private network the container is on (10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, fc00::/7, fe80::/10). Needs `cap_add: [NET_ADMIN]` (in [`install/compose.yaml`](../../install/compose.yaml)); without it the self-test fails the Network check. `off`: no rule. |
| `VERTEX_NETWORK_ALLOW` | no | none | Host names, IPs or CIDRs on the private network that every person's agent may still reach, comma-separated (a git server of your own, say). |
| `VERTEX_NETWORK_ALLOW_ADMINS` | no | none | The same, for admins' agents only. The hosts of the admin-only service URLs (`CODER_URL`, `STEEL_API_URL`...) are open to admins without it. |

## Voice

Dictation and reading aloud, through speech models of the same endpoint. The buttons stay hidden until the endpoint's model list includes the names below.

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `VOICE_STT_MODEL` | no | `spark-stt` | Speech-to-text model id (OpenAI `/v1/audio/transcriptions`). |
| `VOICE_TTS_MODEL` | no | `spark-tts` | Text-to-speech model id (OpenAI `/v1/audio/speech`). |
| `VOICE_TTS_VOICE` | no | the voice that matches the answer's language | Default voice name. |
| `VOICE_TTS_VOICES` | no | `af_heart,ff_siwis,am_michael,bf_emma` | Voices offered in the picker, comma-separated (names your TTS model knows). |
| `VOICE_BASE_URL` | no | `LITELLM_BASE_URL` | Another endpoint for the speech models. |
| `VOICE_API_KEY` | no | `LITELLM_API_KEY` | **Secret.** Another key for them. |

Talk mode is a live conversation by voice in a project chat (the Projects plugin): you speak, the assistant answers aloud, starts the work and tells you when it is done. It needs a voice service that speaks the OpenAI Realtime protocol with PCM audio at 24 kHz and function calls, such as [speech-to-speech](https://github.com/huggingface/speech-to-speech). Without `TALK_BASE_URL` its button is not shown. When the service also answers `GET /realtime/voices` (`{"default", "voices": [{"id", "name", "language"}]}`), each person can choose the voice; the choice is sent as `session.audio.output.voice`. The key stays in the gate (`gate/talk-route.mjs`).

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `TALK_BASE_URL` | no | none | The voice service, up to the `/realtime` it serves: `https://voice.example.com/v1`. |
| `TALK_API_KEY` | no | none | **Secret.** Its key, sent as `Authorization: Bearer`. |
| `TALK_USERS` | no | everyone | Who may talk: logins, separated by commas. The others do not see the button. |

## Agent features (core bundles)

Read inside each person's agent by the bundles Vertex ships.

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `PROJECT_FILES_CHARS` | no | `80000` | Characters of project files a chat receives on its first turn. |
| `LEAN_TOOLS` | no | on | `0` keeps every tool in every model request, even those a chat cannot use. |
| `HARNESS_RESUME_TURNS` | no | on | `0` stops the agent from resuming chats interrupted by a restart. |
| `VERTEX_SANDBOX_IMAGE` | no | `node:22-bookworm` | Container image for sandboxed sessions run on a connected Mac. Must contain git. |
| `GIT_APP_ID` | no | unset | A deployment-wide GitHub App id for git, used only when set with `GIT_APP_SECRET`. People's own tokens are used otherwise. |
| `GIT_APP_SECRET` | no | unset | **Secret.** That app's private key (PEM, `\n` escapes allowed). |
| `GITHUB_TOKEN` | no | unset | **Secret.** A fallback GitHub token for git and the GitHub tools when a person has none. Not passed to agents by the gate; only useful in a single-person dsh. |
| `GH_TOKEN` | no | unset | **Secret.** Same as `GITHUB_TOKEN`, read second. |
| `GIT_PR_STATUS_GITHUB_API` | no | `https://api.github.com` | API address the pull request status chips of the git-pr-status plugin read. |
| `CHAT_MODE_DIR` | no | `~/chats` | Folder of the Chat mode plugin's chats in each person's HOME. |

## Plugins

See [Plugins](plugins.md).

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `VERTEX_DECLARED_GATE` | no | unset | Ids of plugins built into the image whose coded gate module never loads; their declared block runs instead. |
| `VERTEX_PLUGINS_DIR` | no | `/opt/harness/plugins` | Folder of the plugins built into the image. |
| `VERTEX_PLUGIN_INDEXES` | no | `git+https://github.com/hiboute/vertex-plugins-public.git?ref=market` | Plugin indexes listed in each person's Discover, once per profile, and in the first-run **Choose your plugins** window: comma or newline separated, `https://…/index.json` or a git address in dsh's form. Empty: none, and the window does not open. An index a person removes is not added again. |
| `VERTEX_PLUGINS_DATA_DIR` | no | `/data/plugins` | Where the plugin programs keep their data, and where earlier releases kept the plugin catalog. |
| `VERTEX_PLUGIN_COPIES_DIR` | no | `/data/plugin-copies` | Where the server keeps the plugins an admin manages in Settings > Plugins for everyone: `shared/` holds each plugin installed for everyone, installed once and linked into every profile; the other files are copies of plugins from private repositories, fetched with the admin's GitHub access for people whose own GitHub account cannot read the repository. Readable by every person. |
| `VERTEX_SERVICES_DIR` | no | `/run/vertex/services` | Folder of the plugin programs' sockets. |

## Plugin variables

Only needed for the plugins people install. They go in `.env` like the rest; the gate hands each one to admins' agents only (`gate/users.mjs` `ADMIN_ENV`, a fixed list), never to a member's. None has a useful default: leave a plugin's variables empty and that plugin stays off.

| Plugin | Variable | What |
| --- | --- | --- |
| Steel browser | `STEEL_API_URL` | The Steel server's API address. |
| | `STEEL_VIEWER_URL` | Steel's own viewer page, linked from the tab and, for admins, from the apps (`/__harness/api/me` `links.steelViewer`, read by the server itself). |
| | `STEEL_MCP_URL` | Steel's MCP server (`https://…/mcp`): the tab's **Add the Steel connector** button gives it to the person's own connector, which they sign in to themselves. |
| | (none) | No Steel credential goes here: each person pastes their own Steel API key (role agent, which cannot approve reviews) in the plugin's settings, and their dsh calls Steel with it. |
| Coder dev box | `CODER_URL` | The Coder server's address, for admins' agents; the first-run **Choose your plugins** window prefills it in the Coder step of an admin (a member types it). Each person pastes their own Coder token there or in the plugin's settings. |
| Voice page (Voicebox) | `VOICEBOX_URL`, `VOICEBOX_TOKEN` | The Voicebox server and its token (**secret**). |
| | `VOICEBOX_MCP_URL`, `VOICEBOX_MCP_KEY` | The Voicebox MCP for "Find a voice" and its key (**secret**). |
| | `VOICE_RECIPE` | Model-server recipe that serves Voicebox, when a Spark Console powers it. |
| Sparks, Studio, Train | `SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN` | A Spark Console and its token (**secret**). The gate also reads them itself, with or without a plugin: what each Spark serves for the scheduler and the model picker, the test set's rollback of a model update, the self-test's Spark Console check, and the console address admins' apps open. |
| | `SPARK_CONSOLE_ACCESS_ID`, `SPARK_CONSOLE_ACCESS_SECRET` | Cloudflare Access service token for that console (**secret**). |
| Studio | `STUDIO_CONSOLE_URL`, `STUDIO_CONSOLE_TOKEN` | Console for ComfyUI when not the Spark Console (**secret** token). |
| | `STUDIO_COMFY_URL`, `STUDIO_COMFY_PAIR_URL`, `STUDIO_PAIR` | ComfyUI addresses; `off` hides a link. |
| | `STUDIO_MAX_GB` | Gallery size per person, oldest removed first. |
| Nod | `NOD_URL`, `NOD_PUBLIC_HOST`, `NOD_AUTH_TOKEN` | A Nod server, the host it answers for, and its token (**secret**). |
| Computer | `COMPUTER_URL`, `COMPUTER_TOKEN`, `COMPUTER_MCP_URL` | A NOCA bridge that drives test desktops, its token (**secret**), and the MCP server that lets chats use them. |

## Maintenance, updates and error reports

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `UPKEEP_REPO` | no | `hiboute/vertex` | Repository the nightly upkeep (Status page, off by default) asks an admin's agent to fix findings in, with pull requests. Set it to a repository of your own before turning upkeep on. |
| `APP_RELEASES_REPO` | no | `hiboute/vertex` | Repository whose `apps-v*` releases feed the Mac app's update check. |
| `APP_RELEASES_TOKEN` | no | the person's own GitHub token | **Secret.** Token to read those releases. |
| `SENTRY_DSN` | no | unset | **Secret.** Also send the gate's error reports to Sentry. They are always kept on the Status page. |
| `SENTRY_ENVIRONMENT` | no | `production` | Sentry environment name. |

## Backups

The `backup` service ([Upgrading](upgrading.md#backups)). Set all four `VERTEX_BACKUP_*` values, or none.

| Variable | Required | Default | What |
| --- | --- | --- | --- |
| `VERTEX_BACKUP_ACCESS_KEY_ID` | for backups | unset | S3 access key id of the bucket. Passed to restic as `AWS_ACCESS_KEY_ID`. |
| `VERTEX_BACKUP_SECRET_ACCESS_KEY` | for backups | unset | **Secret.** S3 secret key, passed as `AWS_SECRET_ACCESS_KEY`. |
| `VERTEX_BACKUP_REPOSITORY` | for backups | unset | restic repository, e.g. `s3:https://<account>.r2.cloudflarestorage.com/<bucket>`. Passed as `RESTIC_REPOSITORY`. |
| `VERTEX_BACKUP_PASSWORD` | for backups | unset | **Secret.** The password restic encrypts with, passed as `RESTIC_PASSWORD`. Without it, the backup cannot be read: keep a copy elsewhere. |
| `BACKUP_HOUR_UTC` | no | `22` | Hour of the nightly run, UTC. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `RESTIC_CACHE_DIR` | no | from the four above; cache `/cache` | The names inside the backup container. Set the `VERTEX_BACKUP_*` ones instead. |

## Set by Vertex itself

The image, the gate or a bundle sets these for the processes it starts. Do not set them in `.env`; they are listed so that every variable the code reads has a home.

| Variable | Set by | What |
| --- | --- | --- |
| `AUTH_DIR` | gate (default `/data/auth`) | The gate's sign-in state: GitHub App, people, sessions, tokens. |
| `VERTEX_USERS_DIR` | gate (default `/data/users`) | Per-person folders. |
| `VERTEX_PROFILE_SETUP` | gate (default `/opt/harness/profile-setup.sh`) | Script that prepares a person's dsh profile. |
| `VERTEX_CONTEXT_SYNC` | gate (default `/opt/harness/context-sync.mjs`) | Script that keeps a profile in step with the endpoint. |
| `VERTEX_INSTALL_ROADMAP` | gate (default `/opt/harness/install-roadmap.mjs`) | Script that links the image's bundles and the theme applied to everyone into a person's profile, run as each person when an admin changes that theme. |
| `VERTEX_USER` | gate | The GitHub login an agent belongs to. The gate also sets it as `HARNESS_USER`, its old name, while plugins still read that one. |
| `VERTEX_GIT_NAME`, `VERTEX_GIT_EMAIL` | gate | A person's git identity, from GitHub. |
| `DSH_HOME` | gate | A person's dsh state folder. |
| `NODE_OPTIONS` | image | Preloads `fetch-timeouts.mjs` in every Node process. |
| `BASH_ENV` | image | Exports a session environment's variables in every agent shell command. |
| `VERTEX_COMPUTE_URL`, `VERTEX_COMPUTE_TOKEN` | gate | Each agent's address and token for the gate's model queue. |
| `VERTEX_SBX_N` | runtime tools | Internal counter of a sandboxed session. |
| `GIT_TERMINAL_PROMPT` | git workspace | Set to `0` so git never waits for a password. |
| `DSH_NODE_MODULES` | image (`/opt/dsh/node_modules`) | The node_modules folder that holds dsh, from npm or from a build of upstream's source (`DSH_SOURCE`). Read by `context-sync.mjs` and the untouched check; passed to each agent. |
| `PROJECT_MEMORY_VAULT` | `notes` | The Obsidian vault a project's knowledge is written to until a person picks another one (the projects plugin, `project-memory/vault.js`). Passed to each agent. |
| `VERTEX_GATE_AUTH_SECRET`, `VERTEX_GATE_AUTH_LOGIN` | gate | The per-person key and login the gate-auth bundle checks the gate's signed requests with. The bundle removes them from its dsh's environment at load, so no command inherits them. |
