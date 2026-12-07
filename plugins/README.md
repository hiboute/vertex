# Plugins

The shareable Vertex plugins, as plain DeepSeek Harness (dsh) bundles. Each one loads on an unmodified `dsh web` and on Vertex Server alike. Layout: `plugins/<plugin>/<bundle>/`, one npm-style package per bundle (a `package.json`, a `cordis.patch.yml`, its code, a README and a LICENSE).

How to install them: [docs/plugins-only.md](../docs/plugins-only.md). How they are built: [docs/write-your-own-mod.md](../docs/write-your-own-mod.md).

## The bundles

| Plugin | Bundle folder | Package | What it adds | Needs |
| --- | --- | --- | --- | --- |
| Reverse engineer | `reverse-engineer/reverse-engineer` | `@vertex-harness/rea-reverse-engineer` | A reverse-engineering mode, REA tools and skill | nothing (REA through `npx rea-agents`), or `REA_CHECKOUT` |
| | `reverse-engineer/investigation-lab` | `@vertex-harness/investigation-lab` | The Investigations page | nothing |
| Red team | `redteam/redteam` | `@vertex-harness/redteam` | Red-team corpora, runs, judge scoring, reports | an OpenAI-compatible gateway |
| Missions | `missions/missions` | `@vertex-harness/missions` | Missions and reusable workflows with checks and evidence | the kit, [`packages/kit`](../packages/kit), installed in the same command |
| Nod | `nod/nod-page` | `@vertex-harness/nod-page` | Talk to a [Nod](https://github.com/n8n-io/nod) agent, its approvals and schedules | a Nod server |
| Steel browser | `steel/steel-browser` | `@vertex-harness/steel-browser` | A browser tab the agent drives and you watch | a [Steel](https://github.com/steel-dev/steel-browser) server |
| Voice studio | `voicebox/voice-studio` | `@vertex-harness/voice-studio` | Cloned voices, a voice catalog, `voice_list` and `voice_generate` tools | a [Voicebox](https://github.com/jamiepine/voicebox) server |
| Sparks | `sparks/spark-console` | `@vertex-harness/spark-console` | A panel to watch and switch the models of GPU boxes | a Spark Console |
| Studio | `studio/studio` | `@vertex-harness/studio` | Images and short videos with ComfyUI | ComfyUI behind a Spark Console |
| Train | `train/train` | `@vertex-harness/train` | Fine-tuning with Unsloth Studio | a Spark Console with the training script |

A "Spark Console" is a small HTTP console in front of one or more GPU machines (NVIDIA DGX Spark in the author's setup) that starts and stops model servers. It is not published yet, so Sparks, Studio and Train are useful only to someone who runs a compatible console; nothing in them points at the author's machines.

## Variables

A bundle reads its settings from the environment of `dsh web`. Leave a bundle's variables empty and it shows a "not configured" page or tab that names what to set.

| Bundle | Variables |
| --- | --- |
| reverse-engineer | `REA_CHECKOUT` (optional: a local REA checkout instead of `npx rea-agents`) |
| redteam | `LITELLM_BASE_URL`, `LITELLM_API_KEY` (secret); optional models `REDTEAM_JUDGE_MODEL`, `REDTEAM_ATTACKER_MODEL`, `REDTEAM_TARGET_MODEL`, `REDTEAM_MODEL`, `REDTEAM_MODELS` |
| missions | `GH_TOKEN` (optional, secret: issue watching) |
| nod-page | `NOD_URL`, `NOD_PUBLIC_HOST`, `NOD_AUTH_TOKEN` (secret) |
| steel-browser | `STEEL_API_URL`; `STEEL_VIEWER_URL` (optional) |
| voice-studio | `VOICEBOX_URL`, `VOICEBOX_TOKEN` (secret); optional `VOICEBOX_MCP_URL`, `VOICEBOX_MCP_KEY` (secret), `LITELLM_BASE_URL`, `LITELLM_API_KEY` and `VOICE_TRANSLATE_MODEL` for Translate and Write, `SPARK_CONSOLE_*` and `VOICE_RECIPE` for Start |
| spark-console | `SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN` (secret); optional `SPARK_CONSOLE_ACCESS_ID`, `SPARK_CONSOLE_ACCESS_SECRET` (a Cloudflare Access service token, secret) |
| studio | `SPARK_CONSOLE_*` as above, or `STUDIO_CONSOLE_URL`, `STUDIO_CONSOLE_TOKEN`; optional `STUDIO_COMFY_URL`, `STUDIO_PAIR`, `STUDIO_MAX_GB`, `STUDIO_PROMPT_MODEL`, `LITELLM_BASE_URL`, `LITELLM_API_KEY`, `LITELLM_MODEL` |
| train | `SPARK_CONSOLE_*` as above, or `TRAIN_CONSOLE_URL` |

Each bundle's README has the details.

## Names

Packages use the npm scope `@vertex-harness/`. The scope names the project; the packages are installed from git, not from the npm registry, so no npm account or publish step is involved. The row ids in each `cordis.patch.yml` (`reverse-engineer`, `steel-browser`, `missions`...) are the same as in Vertex Server, so a profile sees the same plugin rows whichever way it was installed.

## The index

`npm run index` writes `index.json`, a format-1 dsh plugin index (`@deepseek-ai/dsh-plugin-market-index`) with one entry per bundle, each pinned to a commit of this repository. The `index` workflow publishes it on the `market` branch at every push to `main`. `scripts/build-index.mjs` holds the list of bundles (`SHARED`), their labels and categories.

## Tests

`npm test` runs every unit test, `npm run test:browser` the browser tests (needs Chromium or Chrome: `CHROME_BIN`).
