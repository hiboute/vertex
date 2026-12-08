# Plugins on Vertex Server

A plugin adds something to Vertex without changing it: a page, a sidebar tab, agent tools. A blank Vertex Server has one plugin built in (Chat mode). Every other plugin is a native dsh plugin: each person's own dsh installs it from a **plugin index**, on dsh's own **Plugins** page, **Discover** tab, exactly as on a plain `dsh web` ([Plugins without the server](../plugins-only.md)).

## Listing your plugin indexes

Set the indexes everyone's Discover tab lists in `.env`, comma separated:

```sh
VERTEX_PLUGIN_INDEXES=git+https://github.com/owner/plugins.git?path=index.json&ref=market
```

Then `docker compose up -d`. Before each person's dsh starts, the server turns Discover on in their profile once (a person who turns it off keeps it off) and adds these indexes after the ones the person added themselves, which are never removed. An index is either an `https://…/index.json` address or a git address in dsh's own form, `git+https://<repository>.git?path=<file>&ref=<branch>`.

**A private repository.** Nothing to set on the server: each person's dsh reads a git index, and clones the plugins it lists, with that person's own GitHub sign-in (the git credential helper the server configures in each profile). Someone whose GitHub account cannot read the repository sees Discover say so.

How an index is built: [`plugins/README.md`](../../plugins/README.md) and dsh's plugin index format (`@deepseek-ai/dsh-plugin-market-index`).

## Installing a plugin

1. Open dsh's own **Plugins** page, **Discover** tab, and pick the index.
2. **Install** a plugin. dsh clones it at the exact commit the index pins, checks that it fits this dsh version, and enables it.
3. Updates show in Discover and in Installed; a person removes or disables a plugin for themselves only.

Each person decides for their own dsh: nothing is installed for everyone, and no restart of the server is needed.

**From earlier releases.** A profile that had plugins from the old plugin catalog (the gate's Plugins page and the Vertex tab, both gone) gets each of them replaced, once, by its install from the indexes, kept where it was among the bundles and on or off as it was. A plugin that cannot be installed yet (the index does not answer, dsh refuses it) keeps its old copy, and the next start tries again.

## What a plugin needs

Many plugins only make sense with infrastructure of your own (a browser server, a voice server, GPU machines...). Each plugin's README says what it needs. The addresses and keys of the deployment's own services go in `.env` ([Configuration](configuration.md#plugin-variables)) and reach admins' agents only; a key a plugin asks each person for (Steel's API key) goes in that plugin's settings.

## Plugins in the image

A plugin built into an image goes under `VERTEX_PLUGINS_DIR` (`/opt/harness/plugins`), for example in an image built `FROM ghcr.io/hiboute/vertex:<tag>`: a folder with a `plugin.json` (its dsh bundles, the variables its agents get, and an optional part in the gate) that the server links into every profile. Only such a plugin can have a part in the gate; `VERTEX_DECLARED_GATE` runs its declared `vertex` block in place of its coded gate module.

A plugin without a gate part is just a dsh bundle: write it as in [Write your own mod](../write-your-own-mod.md), and it works on plain dsh and on the server alike.
