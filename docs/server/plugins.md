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

**A private catalog.** Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with **Contents: Read-only** on that repository alone and set it as `VERTEX_PLUGINS_TOKEN`. How a catalog is built: [`plugins/README.md`](../../plugins/README.md).

`VERTEX_PLUGINS_SEED=id1,id2` activates plugins at the first start, without a click (each id is brought in once: an admin who turns it off later keeps it off).

## Activating a plugin

1. Sign in as an admin and open dsh's own **Plugins** page, **Vertex** tab (beside Installed and Discover; Settings, Account, Plugins opens it, and so does `https://<PUBLIC_HOST>/#vertex-plugins`). The same controls are on the gate's page `https://<PUBLIC_HOST>/__harness/plugins`.
2. Turn a plugin's switch on (the gate's page: **Activate**). The server downloads its archive, checks its sha256 against the catalog, and keeps it under `/data/plugins`.
3. Some plugins have a part that runs in the gate (a proxy, a program of their own, public routes). The page shows exactly what that part asks for (routes, people data, audit, a public URL...); **Approve its part in the harness** to let the gate carry it out. A plugin update that changes this part asks again (unless `VERTEX_PLUGINS_AUTO_APPROVE` is on, the default, which approves and audits it).
4. Press **Restart now** when the tab offers it: plugins apply at the next start of the gate, which waits for answers in progress first.
5. Set the plugin's variables in `.env` (table below and [Configuration](configuration.md#plugin-variables)) and run `docker compose up -d`. A plugin whose variables are empty stays visible on the page but its feature stays off, and the Status page says why.

**Deactivate** removes the plugin from everyone's agent at the next start. Its data (in people's folders and in the gate's state) is kept, so activating it again finds everything as it was.

**Feature switches** (Status page): many plugins declare switches that an admin can flip without deactivating the plugin, for example to hide a page while its server is down.

**Updates**: every 15 minutes (`VERTEX_PLUGINS_AUTO_UPDATE_MS`) active plugins are brought to the catalog's version; the gate restarts by itself at the first moment nothing runs (`VERTEX_PLUGINS_AUTO_RESTART=0` leaves that to an admin).

**Native mode** (per plugin, on the page): instead of linking the plugin into every profile, each person's dsh installs it from a small registry the gate serves on `127.0.0.1:4873`, as upstream dsh installs any plugin. A person can then remove it from their own profile, and install it again from dsh's **Discover** tab: while one plugin or more is native, every profile whose Discover tab is switched on lists the registry's index (`http://127.0.0.1:4873/index.json`, "Vertex plugins", with each plugin's icon) beside the indexes the person added. Only for plugins without a coded gate part: a plugin whose declared block an admin approved has none, once the harness restarted.

## What a plugin needs

Many plugins only make sense with infrastructure of your own (a browser server, a voice server, GPU machines...). Each plugin's README says what it needs and which variables it reads; set them in `.env` and run `docker compose up -d`. Until they are set, the plugin stays visible on the Plugins page but its feature stays off, and the Status page says why.

`VERTEX_PLUGINS_SEED` takes the ids your catalog uses, for example `VERTEX_PLUGINS_SEED=chat`.

## Your own catalog

A catalog for the server is a repository with one folder per plugin (`plugins/<id>/plugin.json`, which declares the plugin's gate part and audiences, and its dsh bundles), whose releases carry one `<id>-<version>.tgz` per plugin and an `index.json`:

```json
{ "format": 1, "plugins": [{ "id": "...", "name": "...", "description": "...", "version": "...", "asset": "<id>-<version>.tgz", "sha256": "...", "size": 12345 }] }
```

Then set `VERTEX_PLUGINS_REPO` to it. Plugins in the image itself go under `VERTEX_PLUGINS_DIR` (`/opt/harness/plugins`), for example in an image built `FROM ghcr.io/hiboute/vertex:<tag>`.

A plugin without a gate part is just a dsh bundle: write it as in [Write your own mod](../write-your-own-mod.md), and it works on plain dsh and on the server alike.
