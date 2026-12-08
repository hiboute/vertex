# Troubleshooting

Start with these three commands; most problems name themselves there.

```sh
docker compose ps                         # is each service up, is harness "healthy"?
docker compose logs --tail=200 harness    # the gate's log (add -f to follow)
docker compose config --quiet             # is .env complete?
```

Signed in as an admin, the **Status page** (`/__harness/status`) shows the model route, the plugins that did not load and why, recent errors, disk use and the last backup. The **Self-test** (from Status) checks the whole chain.

## Installing and starting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `required variable PUBLIC_HOST is missing a value: set PUBLIC_HOST in .env` (or `LLM_BASE_URL`, `LLM_MODEL`, `HARNESS_ADMINS`) | A required setting is empty. | Fill it in `.env` ([Quick start](quick-start.md#3-fill-the-five-required-settings)). |
| Every required variable is reported missing, or `env file .../.env not found` | `.env` is missing, or not beside `compose.yaml`. | Download `.env.example` as `.env` beside `compose.yaml` (the `curl` of the quick start). |
| `configs.caddyfile Additional property content is not allowed` | Docker Compose older than 2.23. | Update Docker (`docker compose version`). |
| `curl: (22) ... 404` when downloading the files | A typo in the address. | Copy the two `curl` lines from the [Quick start](quick-start.md#2-download-the-compose-file-and-the-settings-template). |
| `pull access denied`, `denied` or `unauthorized` for the image | A typo in `VERTEX_IMAGE`, or an image of your own in a private registry this machine is not signed in to. | Check `VERTEX_IMAGE` ([Source and image](README.md#source-and-image)); `docker login` for a private registry. |
| `manifest unknown` for the image | The tag does not exist. | Check the tag on the [package page](https://github.com/users/hiboute/packages/container/package/vertex); `:latest` exists only after a `vX.Y.Z` release. |
| `gate: HARNESS_ADMINS (GitHub logins of the admins) is required`, container restarts | `HARNESS_ADMINS` reached the container empty. | Set it in `.env`, `docker compose up -d`. |
| `harness` stays `starting` or turns `unhealthy` | The gate did not answer on 8080 within the start period; often out of memory. | `docker compose logs harness`; `docker stats`; raise `HARNESS_MEMORY` or the machine's memory. |
| Port 80 or 443 already in use | Another web server runs on the machine. | Stop it, or drop Caddy and put your proxy in front ([Quick start](quick-start.md#already-running-a-reverse-proxy)). |

## HTTPS and the address

| Symptom | Cause | Fix |
| --- | --- | --- |
| Caddy logs `challenge failed` or `no such host`, browser shows a certificate error | DNS does not point at the machine yet, or ports 80/443 are closed. | `dig +short <PUBLIC_HOST>` must return the machine's address; open 80 and 443 in the firewall and at the cloud provider. Caddy retries by itself. |
| Too many certificate requests (`rateLimited`) | Many failed attempts in a short time. | Fix DNS first, then wait an hour; Let's Encrypt limits repeated failures. |
| Signing in on `http://<ip>` or another name fails | Sign-in, cookies and GitHub's callback are tied to `https://<PUBLIC_HOST>`. | Always open exactly `https://<PUBLIC_HOST>`. |
| Answers arrive all at once instead of word by word | A proxy in front buffers responses. | With your own proxy, turn buffering off (nginx: `proxy_buffering off`). |
| Pages load but chats never connect | WebSocket upgrades are not forwarded, or the `Host` header is rewritten. | Forward `Upgrade`/`Connection` headers and keep `Host`. |
| Local test without a domain | GitHub sign-in requires `https://`. | Use a real name (a free dynamic DNS name works). `GATE_INSECURE_NO_ACCESS=1` is for development of Vertex itself only. |

## Sign-in

| Symptom | Cause | Fix |
| --- | --- | --- |
| "Not an admin of this server" after creating the GitHub App | You were signed in to github.com as an account that is not in `HARNESS_ADMINS`, so the server did not keep the app. | Delete that app on GitHub (the page links to it), sign in to github.com as an admin, and press **Set up again**. Or add that login to `HARNESS_ADMINS` and `docker compose up -d` first ([GitHub sign-in](github-sign-in.md#the-one-click-way-recommended)). |
| GitHub says "The redirect_uri is not associated with this application" | The app's callback URL does not match `PUBLIC_HOST`. | In the app's settings on GitHub set `https://<PUBLIC_HOST>/__harness/auth/callback` ([GitHub sign-in](github-sign-in.md)). |
| "Sign-in failed" after GitHub | The server could not reach GitHub, or the client secret changed. | Check outbound HTTPS from the machine; regenerate the secret if needed ([GitHub sign-in](github-sign-in.md#changing-or-replacing-the-app)). |
| A person signs in but cannot get in | Nobody let them in yet. | An admin opens People (`/__harness/admin`) and lets them in. |
| Git push fails with 403 in a chat | The person has not installed the GitHub App on that repository's account, or not on that repository. | They open `https://github.com/apps/<app slug>/installations/new` and add the repository. |
| Everyone was signed out | `/data/auth` was lost (new volume) or `SESSION_DAYS` passed. | Check the volume name did not change (`docker volume ls`); restore from a backup if it did. |

## Models

| Symptom | Cause | Fix |
| --- | --- | --- |
| A chat fails with `ECONNREFUSED` or `fetch failed` | The endpoint is not reachable from inside the container. | `localhost` is the container: use `host.docker.internal` for a server on the same machine. Test with the `curl` in [Models](models.md#requirements-on-the-endpoint). |
| `401` / `invalid api key` | Wrong `LLM_API_KEY`. | Fix `.env`, `docker compose up -d`. A profile keeps the key it was seeded with: the person updates it in Settings, Models, or an admin removes their profile's provider so it is seeded again. |
| No model in the picker for a new person | `LITELLM_BASE_URL` was empty at their first start. | Set `LLM_BASE_URL`; existing people add the provider in Settings, Models. |
| The agent answers but never edits files or runs commands | The model or endpoint does not support tool calls. | Use a model with function calling; for vLLM add `--enable-auto-tool-choice` and a tool parser. |
| Long prompts time out after 5 minutes | A proxy or the endpoint has a shorter limit than Vertex. | Raise the endpoint's or proxy's timeout; Vertex's own limits are `FETCH_TIMEOUT_MS` and `STREAM_IDLE_TIMEOUT_MS` (30 minutes). |
| Chats wait "in the queue" | `COMPUTE_CAPACITY` requests are already running. | Raise `COMPUTE_CAPACITY` (cloud APIs) or `COMPUTE_MAX_PER_USER`. |
| No microphone button | The endpoint does not list `VOICE_STT_MODEL`. | Set it to a transcription model the endpoint lists ([Models](models.md#voice)). |

## Plugins

| Symptom | Cause | Fix |
| --- | --- | --- |
| Discover lists no plugin of yours | The person has not added your index, or Custom plugin indexes is off in their Plugins page. | Turn it on and add the index ([Plugins](plugins.md#adding-a-plugin-index)). |
| Discover says the index cannot be read | The person's GitHub account cannot read the private index repository. | Give that account read access to the repository. |
| An installed plugin shows nothing | Its variables are empty, or they reach admins only. | Set them in `.env` ([Plugin variables](configuration.md#plugin-variables)); Status names what is missing. |
| A plugin fails to load after an update | It was not tested with this dsh version. | Remove or disable it in Plugins, or install the previous version from Discover. |

## Apps

See [Apps](apps.md#common-problems).

## Data and disk

| Symptom | Cause | Fix |
| --- | --- | --- |
| Disk full | Repositories, build outputs and images grow. | `docker system df`; `docker image prune -f`; the Status page shows disk use. |
| After `docker compose down -v` everything is gone | `-v` deletes the volumes. | Restore from a backup ([Upgrading](upgrading.md#restore)). Use `down` without `-v`. |
| Data missing after replacing `compose.yaml` | An older compose file had no `name: vertex`, so Compose named the volume after the folder (`<folder>_harness-data`). | `docker volume ls`; run with `-p <folder>` or copy the old volume into `vertex_harness-data`. |

## Getting help

Collect `docker compose ps`, the last 200 lines of `docker compose logs harness` (remove anything private), `docker compose version`, the image tag, and what you did. Never share `.env`, `/data/auth`, or a backup archive.
