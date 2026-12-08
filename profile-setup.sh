#!/bin/sh
# Prepares one person's dsh web profile, run by gate.mjs as that person (their
# own uid, HOME and DSH_HOME) right before it starts their dsh. Every step is
# idempotent and runs on each start:
#
# On a fresh profile, wires it to LiteLLM before the first start: the
# `litellm` provider (OpenAI Chat Completions at $LITELLM_BASE_URL, key from
# $LITELLM_API_KEY) serving the DGX Spark model `spark`, and that model as the
# default for new sessions. It is the only provider the harness sets up: dsh's
# built-in DeepSeek ones are turned off, and any other is added by hand in
# Settings -> Models. Without LITELLM_BASE_URL no provider is seeded. Only once: the profile patch is the same file the
# Settings page writes, so after the first start it belongs to the UI. To
# re-seed, delete $DSH_HOME/profiles/web/cordis.patch.yml and restart.
#
# It links the harness bundles shipped under /opt/harness (vertex-brand,
# vertex-defaults, gate-auth, git-workspace, mcp-connectors, harness-account,
# environments) and points git at the harness credential helper,
# which answers with the person's own GitHub token (gate.mjs keeps it fresh in
# $DSH_HOME/git-workspace/github.json). HARNESS_GIT_NAME / HARNESS_GIT_EMAIL
# become the git identity when none is set yet.

set -eu

: "${DSH_HOME:=/data/dsh}"
export DSH_HOME
PATCH="$DSH_HOME/profiles/web/cordis.patch.yml"

WORK="$HOME/workspace"
mkdir -p "$DSH_HOME" "$WORK"

# plugin_manager installs bundles with pnpm, which the image ships through
# corepack without a `pnpm` executable on PATH. A per-person shim under
# $DSH_HOME/bin lets the Plugins page install and remove bundles; the seeded
# profile patch points plugin-manager's pnpmCommand at it. Idempotent.
mkdir -p "$DSH_HOME/bin"
if [ ! -x "$DSH_HOME/bin/pnpm" ]; then
  printf '%s\n' '#!/bin/sh' 'exec /usr/local/bin/corepack pnpm "$@"' >"$DSH_HOME/bin/pnpm"
  chmod 0755 "$DSH_HOME/bin/pnpm"
fi

# First use of the web profile: let dsh lay the profile out (package.json,
# cordis.yml, an empty patch), then replace the empty patch.
if [ ! -f "$PATCH" ]; then
  dsh --profile web --dump-config >/dev/null
fi
if ! grep -q 'id:' "$PATCH" 2>/dev/null; then
  if [ -n "${LITELLM_BASE_URL:-}" ]; then
    model="${LITELLM_MODEL:-spark}"
    sed -e "s#@BASE_URL@#$LITELLM_BASE_URL#" -e "s#@MODEL@#$model#" /opt/harness/profile.patch.yml >"$PATCH"
    echo "entrypoint: seeded $PATCH (provider litellm, model $model)"
  else
    # No standard provider configured: the person adds one in Settings ->
    # Models. Only the plugin-manager row is seeded.
    sed -n '/^- id: plugin-manager$/,$p' /opt/harness/profile.patch.yml >"$PATCH"
    echo "entrypoint: seeded $PATCH (no model provider: LITELLM_BASE_URL is unset)"
  fi
fi
# The provider rows stay a profile seed: context-sync.mjs rewrites the
# provider's contextWindow in this file.
#
# The harness's other defaults for dsh's rows (Verbose work details, dsh's
# DeepSeek providers off, ~/.local and ~/.cache writable in the file sandbox)
# are rows of the vertex-defaults bundle, linked below: defaults under the
# profile patch, so Settings still wins. Older images wrote the same rows into
# the profile patch; those stay and keep winning. The sandbox only takes
# writable roots that exist.
mkdir -p "$HOME/.local/bin" "$HOME/.cache"

# The vertex-defaults bundle, shipped at /opt/harness/vertex-defaults: the rows
# above, and the page script that makes the Claude message layout the default
# and Cmd+K open the palette. See vertex-defaults/README.md.
VD_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/vertex-defaults ] && [ -f "$VD_PROFILE/package.json" ]; then
  mkdir -p "$VD_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/vertex-defaults "$VD_PROFILE/node_modules/@local/vertex-defaults"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/vertex-defaults"] !== "link:/opt/harness/vertex-defaults") {
      pkg.dependencies["@local/vertex-defaults"] = "link:/opt/harness/vertex-defaults";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/vertex-defaults")) {
      pkg.dsh.profile.bundles.push("@local/vertex-defaults");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/vertex-defaults");
    }
  ' "$VD_PROFILE/package.json"
fi

# The gate-auth bundle, shipped at /opt/harness/gate-auth: lets the gate sign
# this person in by a signed header (gate/gate-auth.mjs). Inactive unless the
# gate started dsh with its secret. Idempotent, as the bundles above.
GA_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/gate-auth ] && [ -f "$GA_PROFILE/package.json" ]; then
  mkdir -p "$GA_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/gate-auth "$GA_PROFILE/node_modules/@local/gate-auth"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/gate-auth"] !== "link:/opt/harness/gate-auth") {
      pkg.dependencies["@local/gate-auth"] = "link:/opt/harness/gate-auth";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/gate-auth")) {
      pkg.dsh.profile.bundles.push("@local/gate-auth");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/gate-auth");
    }
  ' "$GA_PROFILE/package.json"
fi

# The git-workspace bundle, shipped at /opt/harness/git-workspace: link it into
# the web profile and list it as a bundle, which is what makes the Web UI's
# "Add workspace…" dialog clone from GitHub. Idempotent, and only the bundles
# list changes; plugin_manager owns that list once the container has started.
GW_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/git-workspace ] && [ -f "$GW_PROFILE/package.json" ]; then
  mkdir -p "$GW_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/git-workspace "$GW_PROFILE/node_modules/@local/git-workspace"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/git-workspace"] !== "link:/opt/harness/git-workspace") {
      pkg.dependencies["@local/git-workspace"] = "link:/opt/harness/git-workspace";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/git-workspace")) {
      pkg.dsh.profile.bundles.push("@local/git-workspace");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/git-workspace");
    }
  ' "$GW_PROFILE/package.json"
fi

# The mcp-connectors bundle, shipped at /opt/harness/mcp-connectors: link it
# into the web profile and list it as a bundle, which is what adds Settings ->
# MCP connectors for registering MCP servers. Idempotent; connector definitions
# live in $DSH_HOME/mcp-connectors/connectors.json and are owned by the UI once
# the container has started.
MC_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/mcp-connectors ] && [ -f "$MC_PROFILE/package.json" ]; then
  mkdir -p "$MC_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/mcp-connectors "$MC_PROFILE/node_modules/@local/mcp-connectors"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/mcp-connectors"] !== "link:/opt/harness/mcp-connectors") {
      pkg.dependencies["@local/mcp-connectors"] = "link:/opt/harness/mcp-connectors";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/mcp-connectors")) {
      pkg.dsh.profile.bundles.push("@local/mcp-connectors");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/mcp-connectors");
    }
  ' "$MC_PROFILE/package.json"
fi

# The harness-account bundle, shipped at /opt/harness/harness-account: link it
# into the web profile and list it as a bundle, which adds Settings -> Account
# (who is signed in, People for admins, Sign out). Idempotent.
HA_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/harness-account ] && [ -f "$HA_PROFILE/package.json" ]; then
  mkdir -p "$HA_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/harness-account "$HA_PROFILE/node_modules/@local/harness-account"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/harness-account"] !== "link:/opt/harness/harness-account") {
      pkg.dependencies["@local/harness-account"] = "link:/opt/harness/harness-account";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/harness-account")) {
      pkg.dsh.profile.bundles.push("@local/harness-account");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/harness-account");
    }
  ' "$HA_PROFILE/package.json"
fi

# The vertex-brand bundle, shipped at /opt/harness/vertex-brand: link it into
# the web profile and list it as a bundle. It shows dsh as Vertex Harness (name,
# mark, icons, agent identity) through dsh's own seams, in place of dsh's brand
# row. Idempotent; see vertex-brand/README.md.
VB_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/vertex-brand ] && [ -f "$VB_PROFILE/package.json" ]; then
  mkdir -p "$VB_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/vertex-brand "$VB_PROFILE/node_modules/@local/vertex-brand"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/vertex-brand"] !== "link:/opt/harness/vertex-brand") {
      pkg.dependencies["@local/vertex-brand"] = "link:/opt/harness/vertex-brand";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/vertex-brand")) {
      pkg.dsh.profile.bundles.push("@local/vertex-brand");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/vertex-brand");
    }
  ' "$VB_PROFILE/package.json"
fi

# The environments bundle, shipped at /opt/harness/environments: link it into
# the web profile and list it as a bundle. It adds the environment picker to a
# new session (server folders or GitHub repositories, with variables and a
# setup script); environments live in $DSH_HOME/environments/. Idempotent; see
# environments/README.md.
EN_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/environments ] && [ -f "$EN_PROFILE/package.json" ]; then
  mkdir -p "$EN_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/environments "$EN_PROFILE/node_modules/@local/environments"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/environments"] !== "link:/opt/harness/environments") {
      pkg.dependencies["@local/environments"] = "link:/opt/harness/environments";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/environments")) {
      pkg.dsh.profile.bundles.push("@local/environments");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/environments");
    }
  ' "$EN_PROFILE/package.json"
fi

# The warm-theme bundle (PR #559) was removed: the harness keeps dsh's own
# DeepSeek look. Unlist it from a profile that still names it, so dsh does not
# try to load a bundle the image no longer ships.
WT_PROFILE="$DSH_HOME/profiles/web"
if [ -f "$WT_PROFILE/package.json" ]; then
  rm -f "$WT_PROFILE/node_modules/@local/warm-theme"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    let changed = false;
    if (pkg.dependencies && "@local/warm-theme" in pkg.dependencies) {
      delete pkg.dependencies["@local/warm-theme"];
      changed = true;
    }
    const bundles = pkg.dsh?.profile?.bundles;
    if (Array.isArray(bundles) && bundles.includes("@local/warm-theme")) {
      pkg.dsh.profile.bundles = bundles.filter((b) => b !== "@local/warm-theme");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: removed bundle @local/warm-theme");
    }
  ' "$WT_PROFILE/package.json"
fi

# Git credentials for the agent's own shell: the helper answers for github.com
# with the person's own token (gate.mjs writes it where the dialog's sign-in
# stores one). GIT_APP_* never reaches a person's dsh, so no shared app token.
# Set before install-roadmap.mjs below: dsh reads a private git plugin index,
# and installs a plugin from it, with this helper.
# The helper is told the dsh home: dsh runs git for plugin installs and
# indexes without its DSH_* variables, DSH_HOME included.
if [ -f /opt/harness/git-workspace/git-credential.mjs ]; then
  git config --global "credential.https://github.com.helper" \
    "!/opt/harness/git-workspace/git-credential.mjs --dsh-home '$DSH_HOME'"
fi

# The bundles listed in roadmap-bundles.json (runners, the model queue), then
# the bundles of the plugins under /opt/harness/plugins (gate/plugins.mjs) and
# the kit: link them into the web profile and list them as bundles
# (install-roadmap.mjs). A link the image made to a folder it no longer ships
# (the project, workbench, voice, sidebar... bundles, the Lean mode and the
# catalog's community plugins of earlier images) is taken out of the profile
# there, so dsh does not look for it. Every other plugin is a native dsh plugin
# that the person installs, or not, from an index they add to Discover
# themselves; install-roadmap.mjs only takes the old gate registry's index out
# of Discover's list. A failure here leaves those panels out; it does not keep
# the person's dsh from starting.
if [ -f /opt/harness/install-roadmap.mjs ]; then
  node /opt/harness/install-roadmap.mjs "$DSH_HOME/profiles/web" \
    || echo "entrypoint: install-roadmap failed, continuing without the project-work bundles"
fi


# Git identity for the agent's commits: the person's GitHub name and noreply
# address, unless they set their own.
if [ -n "${HARNESS_GIT_NAME:-}" ] && ! git config --global user.name >/dev/null 2>&1; then
  git config --global user.name "$HARNESS_GIT_NAME"
fi
if [ -n "${HARNESS_GIT_EMAIL:-}" ] && ! git config --global user.email >/dev/null 2>&1; then
  git config --global user.email "$HARNESS_GIT_EMAIL"
fi
