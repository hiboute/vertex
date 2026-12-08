# Choose your plugins

`@local/vertex-onboarding` is part of the core. The first time a person opens
Vertex, a window over the whole page, **Choose your plugins**, lists the
plugins of the deployment's default plugin indexes (`VERTEX_PLUGIN_INDEXES`,
the public index `hiboute/vertex-plugins-public` by default), one row per
plugin: the bundles that share the keyword `vertex-plugin:<id>` are one row,
with the plugin's icon, title, description, labels and whether it is
installed. Nothing is ticked.

- **Install selected** installs each bundle with the person's own dsh, the
  same call as Discover's Install (`pluginManager.installBundle`, pinned to the
  version the index lists), dependencies first, and shows each plugin's
  progress and error. **Skip** closes the window.
- **Dependencies.** Artifacts needs Projects, the Coder dev box needs Runners.
  A ticked plugin whose dependency is neither ticked nor installed says so,
  with a button that ticks it.
- **Coder.** When the Coder dev box is picked, a last step asks for the Coder
  address (prefilled from `CODER_URL`, which the gate hands to admins only) and the person's token (a link opens
  `<address>/settings/tokens`), and saves them into the `coder-devbox` row of
  the person's profile (`POST /api/vertex-onboarding/coder`). **Later** leaves
  them empty. The Coder templates are pushed once by an admin
  (`plugins/coder/templates` of hiboute/vertex-plugins-public).
- **Done.** Skip or the end of the install sets the row's `done` field, per
  person, in the person's profile. Settings, **Plugins setup**, opens the
  window again at any time.

The window lists only the default indexes the person's Discover still lists:
an index removed in Discover is not shown here either. Discover is turned on,
and the default indexes are listed in it, once per profile by
`install-roadmap.mjs` (the marker `.vertex-seeded.json` of the profile); an
index the person removes is not added again.

Files: `index.js` (Host: the `done` field, `GET /api/vertex-onboarding/state`,
the Coder route), `client.js` (the window; its grouping, dependency and order
rules are the pure `logic` functions), `test.mjs` (unit tests). English and
French texts.
