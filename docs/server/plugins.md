# Plugins on Vertex Server

A plugin adds something to Vertex without changing it: a page, a sidebar tab, agent tools. A blank Vertex Server has none built in: projects, artifacts, automations, Today, the workbench, voice, Chat mode and the sidebar and composer extras are plugins too (hiboute/vertex-plugins), and the community plugins the image used to ship (file review, message edit, notify me, shortcut extensions) are in the Awesome DSH index. Every plugin is a native dsh plugin: each person's own dsh installs it from a **plugin index**, on dsh's own **Plugins** page, **Discover** tab, exactly as on a plain `dsh web` ([Plugins without the server](../plugins-only.md)).

## The default index and the first-run window

Out of the box, each person's **Discover** lists the public Vertex plugins, `git+https://github.com/hiboute/vertex-plugins-public.git?ref=market`. The server sets this once per profile: it turns on **Custom plugin indexes** and adds the deployment's default indexes (`VERTEX_PLUGIN_INDEXES`, [Configuration](configuration.md#plugins): unset means the public index, empty means none). It installs nothing. An index a person removes stays removed: a marker in the profile (`.vertex-seeded.json`) records what was added, and a later start adds only an index the deployment lists for the first time.

The first time a person opens Vertex, a window, **Choose your plugins**, lists the plugins of those indexes, one row per plugin, none ticked. **Install selected** installs the ticked ones with the person's own dsh, dependencies first (Artifacts needs Projects, the Coder dev box needs Runners; the window offers to add them), with each plugin's progress and error. If a selected dependency fails, Vertex skips plugins that need it and continues installing unrelated selections. **Skip** closes it. With the Coder dev box, a last step asks for the Coder address (prefilled from `CODER_URL`) and the person's token, or **Later**. The window shows once per person; **Settings**, **Plugins setup**, opens it again. How it works: [`vertex-onboarding/README.md`](../../vertex-onboarding/README.md).

If the list fails to load, open **Settings** → **Plugins setup** and choose **Try again**. The setup window, the Updates tab and automatic updates read at most 100 pages per index. If an index repeats a page offset, returns an invalid page or still has more pages after that limit, the scan stops. No plugins are installed from an incomplete scan. Check the index in Discover before retrying.

## Adding a plugin index

Each person adds other indexes in Discover:

1. Open dsh's own **Plugins** page; **Custom plugin indexes** is on (turn it on if the person turned it off; it adds the **Discover** tab).
2. In **Discover**, add an index: an `https://…/index.json` address or a git address in dsh's own form, `git+https://<repository>.git?path=<file>&ref=<branch>`.
3. **Install** the plugins you want. dsh clones each at the exact commit the index pins, checks that it fits this dsh version, and enables it. Updates show in Discover and in Installed.
4. **Updates**, the tab after Discover, lists every installed plugin that has a newer version in any of your indexes. **Update all** updates them one after another, dependencies first, with each plugin's progress and result ([`vertex-updates`](../../vertex-updates/README.md)).

**A private repository.** Each person's dsh reads a git index, and clones the plugins it lists, with that person's own GitHub sign-in (the git credential helper the server configures in each profile). Someone whose GitHub account cannot read the repository sees Discover say so.

Each person decides for their own dsh: beyond the default indexes, listed once, the server adds no index, installs nothing for anyone unless an admin says so ([Plugins for everyone](#plugins-for-everyone)), and needs no restart.

**From earlier releases.** Plugins a profile got from the old plugin catalog (the gate's Plugins page and the Vertex tab, both gone) stay as they are; the person removes them, or replaces them with the copy from an index, on dsh's Plugins page. The index of the old gate registry is taken out of Discover's list.

How an index is built: [`plugins/README.md`](../../plugins/README.md) and dsh's plugin index format (`@deepseek-ai/dsh-plugin-market-index`).

## Plugins for everyone

Each person installs and updates plugins on their own, so two people can hold two versions of the same plugin. An admin can keep everyone on their own versions instead, in **Settings > Plugins for everyone** (admins only):

1. Install or update the plugin in your own **Plugins** page.
2. In Settings > Plugins for everyone, pick for each of your plugins one of **Each person chooses** (the default), **Your version, for people who have it**, or **Installed for everyone, your version**, then press **Apply to everyone**.

The server records the exact commit (or registry version) you have, and each other person's own dsh then removes a different version and installs yours, or installs a plugin set for everyone that they lack, with their own GitHub sign-in and without a restart. A plugin switched off stays off.

A plugin set to **Installed for everyone** is installed once on the server: the server copies your installed version into a shared folder (`<VERTEX_PLUGIN_COPIES_DIR>/shared`, readable by every person) and links it into every profile, admins' included unless they installed it themselves, through each person's own dsh so it loads at once. Everyone runs the same files, a person who joins later gets it at their first start, and an update is one new copy that every link follows. Since the files come from your profile, a plugin from a private repository needs no GitHub access from anyone. A plugin that needs other packages beside it (a dependency other than the kit, or a peer other than the kit and dsh's own packages) is installed in each profile instead. When you stop sharing a plugin (**Each person chooses**, or **Your version, for people who have it**), the people who had it keep it: the server installs your version in each of their own profiles before the shared copy goes.

With **Your version, for people who have it**, each person's own dsh installs your version. A plugin from a private repository reaches people whose GitHub account cannot read that repository too: the server fetches your commit once with your GitHub sign-in, keeps only that plugin's folder as a package in `VERTEX_PLUGIN_COPIES_DIR` (`/data/plugin-copies`), and their dsh installs that copy; nothing else of the repository and no token reaches them. When your version cannot be installed for someone, they keep what they had and the page names them, the plugins and the reason in one line per person. The result for each person shows under the button, and every change goes to the audit trail. A person who was not running when you applied, or who joins later, is brought in line when their Vertex next starts.

While a plugin is managed, a person's own **Update** of it is refused with "Your admin keeps … on version … for everyone", an install of another commit of it installs yours, and a plugin installed for everyone cannot be removed. Admins keep their own versions, so you can try a new version first; the page then says "Everyone is on 1.0.0; you have 1.0.1", and **Apply to everyone** moves everyone to it. Picking **Each person chooses** again stops managing a plugin: nobody's copy changes, and people update it themselves again. How it works: `gate/plugin-versions.mjs`.

### Automatic updates

Under the plugins on the same page, **Automatic updates** (admins only) installs new plugin versions with no one pressing **Update**. Tick **Update plugins automatically**, pick **How often to check** (every hour, every 6 hours or once a day) and press **Save**; **Check now** runs a check at once. Each check:

1. updates your plugins, the ones your Updates tab would offer, from the indexes your Discover lists, in the same order and with the same rollback when one fails;
2. moves the plugins you manage for everyone to your new versions and brings every person in line, as **Apply to everyone** does;
3. with **Also update the plugins each person installed themselves**, updates every other person's own plugins (the ones nobody manages) from their own Discover indexes: at once for a person whose Vertex is running, else when it next starts.

The checks follow the plugins of the admin who last saved the setting or pressed Check now. The page shows the last check and what each person got or why not; every update goes to the audit trail. How it works: `gate/plugin-auto-update.mjs`.

## What a plugin needs

Many plugins only make sense with infrastructure of your own (a browser server, a voice server, GPU machines...). Each plugin's README says what it needs. The addresses and keys of the deployment's own services go in `.env` ([Configuration](configuration.md#plugin-variables)) and reach admins' agents only; a key a plugin asks each person for (Steel's API key) goes in that plugin's settings.

## Plugins in the image

A plugin built into an image goes under `VERTEX_PLUGINS_DIR` (`/opt/harness/plugins`), for example in an image built `FROM ghcr.io/hiboute/vertex:<tag>`: a folder with a `plugin.json` (its dsh bundles, the variables its agents get, and an optional part in the gate) that the server links into every profile. Only such a plugin can have a part in the gate; `VERTEX_DECLARED_GATE` runs its declared `vertex` block in place of its coded gate module.

A plugin without a gate part is just a dsh bundle: write it as in [Write your own mod](../write-your-own-mod.md), and it works on plain dsh and on the server alike.
