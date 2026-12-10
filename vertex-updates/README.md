# Updates: update every plugin at once

`@local/vertex-updates` is part of the core. It adds an **Updates** tab to dsh's
own **Plugins** page, after **Discover**, through the page's `plugins.tab` slot
(dsh is not changed).

- **What it lists.** Every installed plugin that has a newer version in any
  plugin index the person's Discover lists (the public Vertex index, the
  private one, any other), with its icon, the version it has and the version
  it goes to. The version is the one Discover's **Update** offers: the
  index's default version when it is newer, else the newest stable one, and
  only one this dsh accepts. A plugin two indexes list goes to the higher
  version.
- **Update all** updates them one after another with dsh's own call
  (`pluginManager.updateBundle`, pinned to the commit the index lists, as
  Discover's Update does). The plugins a plugin needs go first (Artifacts
  after Projects, the Coder dev box after Runners), the parts of one plugin
  keep the index's order (its own bundle order), the rest keeps index order.
  Each row shows its step (checking, removing, installing, putting back) and
  its result; the line above says how far the run is, then how it ended.
- **When one fails.** dsh puts the previous version back, the row says why,
  and the run goes on with the others, except the later parts of the same
  plugin and the plugins that need it, which are skipped and say which
  plugin they waited for. **Retry** on the row runs it again. If dsh could
  not put the previous version back, or the page lost its connection, the
  run stops there and says so; **Open in Installed** opens that plugin's page.
- Each row also has its own **Update**, which runs the same way for that
  plugin alone, without the confirmation window of Discover.
- **Look again** reads the indexes again (the Discover cache is skipped).
  The list is read again by itself after a run, and when a plugin is
  installed, removed or updated elsewhere.

It lives in the core, not in a plugin index, so it is on every Vertex Server
without an install, and an Update all never updates the code that runs it.
On a plain `dsh web`, it installs like any mod
(`dsh plugin --profile web add "git+https://github.com/hiboute/vertex.git#<commit>&path:/vertex-updates"`);
it needs the **Custom plugin indexes** bundle (Discover), without which it
does not start.

Files: `index.js` (Host: nothing, the row only), `client.js` (the tab; what
is an update, the order, what a failure skips and how a result reads are the
pure `logic` functions), `test.mjs` (unit tests). English and French texts.
The row `vertex-updates` with `disabled: true` in a profile patch takes the
tab away for that person.
