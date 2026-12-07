# sidebar-more: a short left sidebar, the other pages under More

A DeepSeek Harness plugin that keeps the left sidebar short. With a dozen
harness pages (Today, Missions, Automations, Knowledge, Runners & previews,
Capabilities, Compute, Sparks, Studio, Foundry, Red team, Investigations,
Voice) the list pushed Workspaces far down the screen.

- Only the pages the person chose stay in the list; by default Today,
  Missions and Automations.
- More lists every other page with its icon, grouped as Work, Build and Lab
  (a page in none of the groups is under Other), above Shortcut Extensions
  and Browse other plugins.
- More -> Customize sidebar… opens a dialog: each page is set to Sidebar or
  More, and Reset to default goes back to the three above. A change shows at
  once.
- The choice is saved per person (`$DSH_HOME/sidebar-more/state.json`, each
  person runs their own dsh), so the phone and the laptop show the same list.
  The browser keeps a copy so the list is short from the first paint.
- A page an admin switched off (`/__harness/switches`) is left out of More and
  of the dialog.
- On a phone, choosing a page from More closes the sidebar drawer.

## How

Through public seams of dsh 0.2.2 only; no installed file is edited.

- dsh already leaves "unpinned" pages out of the panel list while More has
  rows (`sidebar.panellist.actions`). Its pin store is in memory only, but its
  `setPinned` is what dsh's More rows receive as `onPinnedChange`, and it is
  returned by the `inject` factory of the sidebar's own registration, which
  the Client half reads with `ctx.slots.entries('sidebar')` (the registry's
  inspection view). The Client half unpins every page the person did not keep,
  whenever a page registers or the choice changes.
- dsh never lets Plugins be unpinned. The Client half registers a cell with
  the same id and a lower priority (the ui-slots shadowing contract: the
  lowest priority renders) that draws dsh's icon inside a marker, and a style
  rule hides the row holding the marker.
- dsh's own More rows (`entry-customization`) are shadowed the same way by the
  same component, given the entries without Plugins, Automation tasks and
  Shortcut Extensions; a row of its own opens Shortcut Extensions.
- A shadow follows the original's order, label and locale, and goes away with
  it.

The Host half answers `GET/POST /api/sidebar-more/state` with
`{sidebar: string[] | null}` (page ids; `null` is the default).

Wiring: the `Dockerfile` copies this folder to `/opt/harness/sidebar-more`,
`profile-setup.sh` links it into the web profile and lists it in
`dsh.profile.bundles`, `cordis.patch.yml` inserts the plugin row.
