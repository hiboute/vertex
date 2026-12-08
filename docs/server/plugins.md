# Plugins on Vertex Server

A plugin adds something to Vertex without changing it: a page, a sidebar tab, agent tools. A blank Vertex Server has none built in: projects, artifacts, automations, Today, the workbench, voice, Chat mode and the sidebar and composer extras are plugins too (hiboute/vertex-plugins), and the community plugins the image used to ship (file review, message edit, notify me, shortcut extensions) are in the Awesome DSH index. Every plugin is a native dsh plugin: each person's own dsh installs it from a **plugin index**, on dsh's own **Plugins** page, **Discover** tab, exactly as on a plain `dsh web` ([Plugins without the server](../plugins-only.md)).

## Adding a plugin index

Nothing is set on the server. Each person who wants plugins turns on Discover and adds the indexes they choose:

1. Open dsh's own **Plugins** page and turn on **Custom plugin indexes** (it adds the **Discover** tab).
2. In **Discover**, add an index: an `https://…/index.json` address or a git address in dsh's own form, `git+https://<repository>.git?path=<file>&ref=<branch>`.
3. **Install** the plugins you want. dsh clones each at the exact commit the index pins, checks that it fits this dsh version, and enables it. Updates show in Discover and in Installed.

**A private repository.** Each person's dsh reads a git index, and clones the plugins it lists, with that person's own GitHub sign-in (the git credential helper the server configures in each profile). Someone whose GitHub account cannot read the repository sees Discover say so.

Each person decides for their own dsh: the server adds no index, installs nothing for anyone, and needs no restart.

**From earlier releases.** Plugins a profile got from the old plugin catalog (the gate's Plugins page and the Vertex tab, both gone) stay as they are; the person removes them, or replaces them with the copy from an index, on dsh's Plugins page. The index of the old gate registry is taken out of Discover's list.

How an index is built: [`plugins/README.md`](../../plugins/README.md) and dsh's plugin index format (`@deepseek-ai/dsh-plugin-market-index`).

## What a plugin needs

Many plugins only make sense with infrastructure of your own (a browser server, a voice server, GPU machines...). Each plugin's README says what it needs. The addresses and keys of the deployment's own services go in `.env` ([Configuration](configuration.md#plugin-variables)) and reach admins' agents only; a key a plugin asks each person for (Steel's API key) goes in that plugin's settings.

## Plugins in the image

A plugin built into an image goes under `VERTEX_PLUGINS_DIR` (`/opt/harness/plugins`), for example in an image built `FROM ghcr.io/hiboute/vertex:<tag>`: a folder with a `plugin.json` (its dsh bundles, the variables its agents get, and an optional part in the gate) that the server links into every profile. Only such a plugin can have a part in the gate; `VERTEX_DECLARED_GATE` runs its declared `vertex` block in place of its coded gate module.

A plugin without a gate part is just a dsh bundle: write it as in [Write your own mod](../write-your-own-mod.md), and it works on plain dsh and on the server alike.
