# Upgrading, backups and rollback

## What a Vertex version is made of

A Vertex Server image is three layers ([upstream alignment](../upstream-alignment.md)):

1. **The DeepSeek base**: `@deepseek-ai/dsh` at a pinned version, unmodified.
2. **The core bundles**: the dsh plugins built into the image (automations, environments, project threads, voice...).
3. **The server layer**: the gate (sign-in, one dsh per person, Plugins page) and the start scripts.

Optional plugins from the catalog update on their own schedule ([Plugins](plugins.md)).

What a running server has:

```sh
docker compose exec harness dsh --version                    # the DeepSeek base
docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "$(docker compose images -q harness)"                       # the Vertex commit
```

The Status page (`/__harness/status`, admins) shows the same, and "What changed" lists the newest changes.

## Image tags

| Tag | Moves | Use it for |
| --- | --- | --- |
| `:X.Y.Z` | never | Production: you choose when to move. Recommended. |
| `:latest` | at each release (`vX.Y.Z` tag) | A server that follows releases. |
| `:main` | at every merged change | Trying changes early; may break. |
| `:sha-<7>` | never | Pinning one exact commit, e.g. to roll back. |

Tags are listed on the [package page](https://github.com/users/hiboute/packages/container/package/vertex-harness).

## Updating

Back up first (below), then:

```sh
# Pinned tag: edit VERTEX_IMAGE in .env to the new tag, then
docker compose pull harness
docker compose up -d
docker compose ps        # wait for "healthy"
docker image prune -f    # optional: remove the old image
```

With a moving tag (`:latest`, `:main`), skip the edit.

What happens during the swap:

- The new image is pulled while the old container keeps serving.
- On stop, the gate waits for answers in progress, up to 10 minutes (`DRAIN_MAX_MS`), then stops every agent. People's pages reconnect by themselves.
- The data volume is reused as is. Each person's agent applies its own data migrations at its next start.

Read the release's notes before moving across versions, and the [upstream upgrade guides](https://github.com/deepseek-ai/deepseek-harness/tree/master/docs/upgrade-guide) when the DeepSeek base changes.

## DeepSeek base bumps

Vertex pins the dsh it runs. New upstream releases reach you only through a new Vertex image:

1. A nightly check in the Vertex Server repository moves the pin to the newest `@deepseek-ai/dsh` release, runs every test suite against it and, when all pass, proposes the change.
2. Once merged, the `:main` image has it at once; the next `vX.Y.Z` release brings it to `:latest`.
3. Plugins declare the dsh versions they were tested with (`engines.dsh` in each bundle's `package.json`). After a base bump, check that the plugins you run declare the new version, and watch the Status page for a plugin that fails to load.

Upstream dsh is pre-stable: a base bump can change the format of saved chats. Upstream migrates forward and does **not** support going back, so take a backup before a base bump and roll back by restoring it (below), not just by changing the tag.

## Backups

Everything worth keeping is in one volume, `vertex_harness-data` (`docker volume ls` shows it): chats, files, repositories, settings, the sign-in state and the GitHub App keys.

### A snapshot before an upgrade (any install)

```sh
docker compose stop harness
docker run --rm -v vertex_harness-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/vertex-data-$(date +%Y%m%d-%H%M).tgz -C /data .
docker compose start harness
```

The archive holds the GitHub App's private key and people's tokens: keep it private (`chmod 600`) and off shared disks.

### Nightly encrypted off-site backups (restic)

The `backup` service copies the volume every night with [restic](https://restic.net) to any S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, MinIO), encrypted before it leaves. It keeps 14 daily and 8 weekly snapshots, checks a sample every Sunday, and its last run shows on the Status page.

1. Create a bucket and an access key limited to it.
2. In `.env`:

   ```sh
   COMPOSE_PROFILES=backup
   HARNESS_BACKUP_ACCESS_KEY_ID=<access key id>
   HARNESS_BACKUP_SECRET_ACCESS_KEY=<secret key>
   HARNESS_BACKUP_REPOSITORY=s3:https://<endpoint>/<bucket>
   HARNESS_BACKUP_PASSWORD=<a long random password: store it elsewhere too>
   #BACKUP_HOUR_UTC=22
   ```

3. `docker compose up -d`. The backup image is built once, on your machine, from [`install/backup`](../../install/backup) of this repository (restic on Alpine): Compose fetches that folder from GitHub.

Without the password, the backups cannot be read by anyone, you included.

## Restore

From a snapshot archive:

```sh
docker compose down                       # stops; the volume stays
docker run --rm -v vertex_harness-data:/data -v "$PWD":/backup alpine \
  sh -c 'rm -rf /data/* /data/.[!.]* 2>/dev/null; tar xzf /backup/vertex-data-<date>.tgz -C /data'
docker compose up -d
```

From restic:

```sh
docker compose --profile backup run --rm --entrypoint restic backup snapshots
docker compose stop harness
docker compose --profile backup run --rm --entrypoint restic backup restore <snapshot-id> --target /
docker compose start harness
```

`restore --target /` writes the saved `/data` back into the mounted volume. Restore into a scratch volume first (`--target /restore` with an extra mount) if you want to check before overwriting.

## Rollback

1. Set `VERTEX_IMAGE` back to the previous tag (or its `:sha-<7>`).
2. If the new version ran even once and the DeepSeek base changed, restore the backup taken before the upgrade (above): an older dsh may not read chats a newer one wrote.
3. `docker compose up -d`.

Plugins: on the Plugins page, an older plugin version kept on the server can be activated again; `VERTEX_PLUGINS_RELEASE` pins the whole catalog to one release.
