# vertex-defaults: Vertex's defaults for dsh's own settings

A DeepSeek Harness bundle (`@local/vertex-defaults`) that sets what Vertex
changes in dsh and its catalog plugins without editing their installed files.

- **Rows** (`cordis.patch.yml`): Work details = Verbose (`ui-chat`), dsh's two
  DeepSeek providers off (`llm-deepseek`, `llm-deepseek-account`), and
  `~/.local` and `~/.cache` writable in Standard mode's file sandbox
  (`sandbox-policy`), and the person's home as the Documents folder of the
  first-use default workspace (`workspace-controller`; the image has no
  `xdg-user-dir`, so dsh could not create it). A bundle layer sits below the profile patch: a choice
  saved in Settings is written to the profile's `cordis.patch.yml` and wins,
  and a profile set up by an older image keeps the same rows it already has
  there.
- **Page script** (`page.js`, added to the head of dsh's `index.html` through
  the Host's `webserver/index-inject` rows, before any dsh module):
  - writes `claude` to localStorage `dsh-plugin-message-tree:style` when the
    key is unset, so dsh-plugin-message-edit shows Retry, Edit and Copy under
    the user message; a layout picked in Settings -> Message Tree is kept;
  - turns Cmd+K (Ctrl+K off macOS) into the Vertex palette
    (`window.__vertexPalette`, workbench), or into Cmd+Shift+S (the session
    palette of dsh-shortcut-extensions) when that is not loaded. dsh's
    shortcut registry refuses a single-modifier letter on the web, so no
    plugin can bind Cmd+K itself.

Per-person settings stay in `profile-setup.sh`: the LiteLLM provider and the
plugin manager rows are seeded into the profile patch, because
`context-sync.mjs` reads and rewrites them there.

Wiring: the `Dockerfile` copies this folder to `/opt/harness/vertex-defaults`,
`profile-setup.sh` links it into the web profile and lists it in
`dsh.profile.bundles`. Tests: `node --test vertex-defaults/test.mjs`.
