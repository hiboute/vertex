# harness-account: Settings -> Account

Adds an **Account** section to dsh's Settings dialog: the GitHub account signed
in to the harness (avatar, name, @login, role), **People** for admins (the
gate's `/__harness/admin` page) and **Sign out** (POST `/__harness/logout`).

Client only. The data comes from the harness gate (`gate.mjs`), which sits in
front of every person's dsh, through `GET /__harness/api/me`. Styling uses the
`--dsw-alias-*` theme tokens, so it follows the active theme.

## The Vertex tab of Plugins (admins)

For admins the bundle also adds a **Vertex** tab to dsh's own Plugins page,
through the `plugins.tab` slot (the one Discover uses), after Installed and
Discover. It lists the harness's plugins (`GET /__harness/api/plugins`,
`gate/plugin-store.mjs`) as dsh lists its own: icon, name, version and state
tags, one line, and a switch that activates the plugin for everyone or
deactivates it (after a confirmation). Update, the restart that applies the
changes, and the history are there too. A row opens the plugin's own page in
the tab: its description, linked or native, and its declared part in the gate
with what it asks and the approval. Every change goes through the gate's
`POST /__harness/api/plugins`, the same calls as the gate's page
`/__harness/plugins`, so the audit trail and the checks are the same.

The tab is registered only once `/__harness/api/me` says the person is an
admin. Account, Plugins opens it (the layout's `plugins` panel, then the tab),
and so does an address ending in `#vertex-plugins`, which the gate's own page
links to. Texts in English and Chinese.
