# Plugins on Vertex Server

A plugin adds something to Vertex without changing it: a page, a sidebar tab, agent tools, a program the gate runs beside itself. A blank Vertex Server has one plugin built in (Chat mode); the others come from a **plugin catalog** and are turned on by an admin on the **Plugins page**.

On a plain `dsh web`, without the server, plugins are installed differently: see [Plugins without the server](../plugins-only.md).

## Connecting a catalog

The server's catalog is a GitHub repository whose releases carry an `index.json` and one archive per plugin. This is Vertex Server's own format, not the dsh plugin index this repository publishes for plain dsh. Point the server at one in `.env`:

```sh
VERTEX_PLUGINS_REPO=owner/repository     # the catalog repository
VERTEX_PLUGINS_TOKEN=                    # read-only token, only for a private repository
#VERTEX_PLUGINS_RELEASE=<release tag>    # pin one release; default: the newest
```

Then `docker compose up -d`. Without `VERTEX_PLUGINS_REPO` the Plugins page lists only the built-in plugins.

**The Vertex catalog.** The owner's catalog repository is private for now: ask its owner for read access and create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with **Contents: Read-only** on that repository alone. The shareable plugins it carries are also in this repository as plain dsh bundles ([`plugins/`](../../plugins/README.md)).

`VERTEX_PLUGINS_SEED=id1,id2` activates plugins at the first start, without a click (each id is brought in once: an admin who turns it off later keeps it off).

## Activating a plugin

1. Sign in as an admin and open **Plugins** (`https://<PUBLIC_HOST>/__harness/plugins`).
2. Press **Activate** on a plugin. The server downloads its archive, checks its sha256 against the catalog, and keeps it under `/data/plugins`.
3. Some plugins have a part that runs in the gate (a proxy, a program of their own, public routes). The page shows exactly what that part asks for (routes, people data, audit, a public URL...); **Approve its part in the harness** to let the gate carry it out. A plugin update that changes this part asks again (unless `VERTEX_PLUGINS_AUTO_APPROVE` is on, the default, which approves and audits it).
4. Press **Restart now** when the page offers it: plugins apply at the next start of the gate, which waits for answers in progress first.
5. Set the plugin's variables in `.env` (table below and [Configuration](configuration.md#plugin-variables)) and run `docker compose up -d`. A plugin whose variables are empty stays visible on the page but its feature stays off, and the Status page says why.

**Deactivate** removes the plugin from everyone's agent at the next start. Its data (in people's folders and in the gate's state) is kept, so activating it again finds everything as it was.

**Feature switches** (Status page): many plugins declare switches that an admin can flip without deactivating the plugin, for example to hide a page while its server is down.

**Updates**: every 15 minutes (`VERTEX_PLUGINS_AUTO_UPDATE_MS`) active plugins are brought to the catalog's version; the gate restarts by itself at the first moment nothing runs (`VERTEX_PLUGINS_AUTO_RESTART=0` leaves that to an admin).

**Native mode** (per plugin, on the page): instead of linking the plugin into every profile, each person's dsh installs it from a small registry the gate serves on `127.0.0.1:4873`, as upstream dsh installs any plugin. A person can then remove it from their own profile. Only for plugins without a coded gate part.

## The Vertex plugins and what they need

Several plugins only make sense with infrastructure of your own. "Gate part" means the plugin needs Vertex Server, not just a dsh. "In this repository" means its dsh bundles are in [`plugins/`](../../plugins/README.md) and also install on plain dsh.

| Plugin (id) | What it adds | Needs beyond Vertex | Gate part | In this repository | Who sees it |
| --- | --- | --- | --- | --- | --- |
| Chat mode (`chat`, built in) | Plain chats with web search only, a Chat / Code switcher | nothing | no | no | everyone |
| Reverse engineer (`reverse-engineer`) | A reverse-engineering mode and the Investigations page | nothing (fetches `rea-agents` through npx) | no | yes | everyone |
| Missions (`missions`) | Missions and reusable workflows with checks and evidence | nothing | no | yes | everyone |
| Red team (`redteam`) | Red-team corpora, runs, judge scoring, reports | an OpenAI-compatible judge model (the standard endpoint by default) | no | yes | everyone |
| Compute lab (`compute-lab`) | The Compute page: queue, evaluations, experiments, Compare | nothing beyond the core model queue | no | no | everyone |
| Today (`today`) | The Today page: day, inbox, capture, reminders, journal | nothing | no | no | everyone |
| Steel browser (`steel`) | A browser tab the agent drives, that people watch and take over | a [Steel](https://github.com/steel-dev/steel-browser) server: `STEEL_API_URL`, `STEEL_VIEWER_URL`, `STEEL_OPERATOR_PROXY_SECRET`, `STEEL_HUMAN_IDENTITIES` | yes | the dsh bundle | admins |
| Voice page (`voicebox`) | Cloned voices, a voice catalog, `voice_generate` tools | a [Voicebox](https://github.com/jamiepine/voicebox) server: `VOICEBOX_URL`, `VOICEBOX_TOKEN` (optional MCP: `VOICEBOX_MCP_URL`, `VOICEBOX_MCP_KEY`) | yes | the dsh bundle | admins |
| Nod (`nod`) | Talk to a Nod agent, its approvals and schedules | a Nod server: `NOD_URL`, `NOD_PUBLIC_HOST`, `NOD_AUTH_TOKEN` | no | yes | admins |
| Coder dev box (`coder`) | A Coder workspace as a session environment | a [Coder](https://coder.com) server with a dev box template: `CODER_URL`, `CODER_TOKEN` | yes (program) | no | everyone |
| Foundry (`foundry`) | GitHub issues labelled `foundry` run by agents behind gates | its own GitHub App (created from its setup page), a public URL for webhooks, [E2B](https://e2b.dev) (`E2B_API_KEY`) or runners | yes | no | admins |
| Superagent (`superagent`) | DeepSeek's dsh-superagent answering @mentions in a repository | a GitHub account for it; `SUPERAGENT=on`, `SUPERAGENT_REPOSITORY` | yes | no | admins |
| Sparks (`sparks`) | A panel to watch and switch the models of GPU boxes | a Spark Console: `SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN` | yes | the dsh bundle | admins |
| Studio (`studio`) | Images and short videos with ComfyUI | ComfyUI behind a Spark Console: `STUDIO_*`, `SPARK_CONSOLE_*` | no | yes | admins |
| Train (`train`) | Fine-tuning with Unsloth Studio | a Spark Console with the training script | no | yes | admins |
| Harness adapter (`harness-adapter`) | An Adapter switch on the chat box | a model server that serves a LoRA adapter, reported through the Sparks plugin | no | no | everyone |

The first six need nothing else and are a good first set:

```sh
VERTEX_PLUGINS_SEED=reverse-engineer,missions,redteam,compute-lab,today
```

The Sparks, Studio, Train and Harness adapter plugins were written for one specific GPU setup (NVIDIA DGX Spark machines behind a "Spark Console"); expect to adapt them, and always set their URL variables explicitly.

## Your own catalog

A catalog for the server is a repository with one folder per plugin (`plugins/<id>/plugin.json`, which declares the plugin's gate part and audiences, and its dsh bundles), whose releases carry one `<id>-<version>.tgz` per plugin and an `index.json`:

```json
{ "format": 1, "plugins": [{ "id": "...", "name": "...", "description": "...", "version": "...", "asset": "<id>-<version>.tgz", "sha256": "...", "size": 12345 }] }
```

Then set `VERTEX_PLUGINS_REPO` to it. Plugins in the image itself go under `VERTEX_PLUGINS_DIR` (`/opt/harness/plugins`), for example in an image built `FROM ghcr.io/hiboute/vertex-harness:<tag>`.

A plugin without a gate part is just a dsh bundle: write it as in [Write your own mod](../write-your-own-mod.md), and it works on plain dsh and on the server alike.
