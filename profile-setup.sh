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
# vertex-defaults, git-workspace, git-pr-status, mcp-connectors, the dsh
# community catalog plugins), turns on Discover with the deployment's plugin
# indexes (VERTEX_PLUGIN_INDEXES), and points git at the harness credential helper,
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

# The git-pr-status bundle, shipped at /opt/harness/git-pr-status: link it into
# the web profile and list it as a bundle, which is what shows the chip above
# the composer with the pull request the session opened and its live state.
# Idempotent, and only the bundles list changes; plugin_manager owns that list
# once the container has started.
PRS_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/git-pr-status ] && [ -f "$PRS_PROFILE/package.json" ]; then
  mkdir -p "$PRS_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/git-pr-status "$PRS_PROFILE/node_modules/@local/git-pr-status"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/git-pr-status"] !== "link:/opt/harness/git-pr-status") {
      pkg.dependencies["@local/git-pr-status"] = "link:/opt/harness/git-pr-status";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/git-pr-status")) {
      pkg.dsh.profile.bundles.push("@local/git-pr-status");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/git-pr-status");
    }
  ' "$PRS_PROFILE/package.json"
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

# The sidebar-tools bundle, shipped at /opt/harness/sidebar-tools: link it into
# the web profile and list it as a bundle. It puts one icon per right-sidebar
# tool in the session header, like the Claude app. See sidebar-tools/README.md.
ST_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/sidebar-tools ] && [ -f "$ST_PROFILE/package.json" ]; then
  mkdir -p "$ST_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/sidebar-tools "$ST_PROFILE/node_modules/@local/sidebar-tools"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/sidebar-tools"] !== "link:/opt/harness/sidebar-tools") {
      pkg.dependencies["@local/sidebar-tools"] = "link:/opt/harness/sidebar-tools";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/sidebar-tools")) {
      pkg.dsh.profile.bundles.push("@local/sidebar-tools");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/sidebar-tools");
    }
  ' "$ST_PROFILE/package.json"
fi

# The sidebar-more bundle, shipped at /opt/harness/sidebar-more: link it into
# the web profile and list it as a bundle. It keeps the left sidebar short:
# the pages the person chose stay in the list, the others are under More; the
# choice lives in $DSH_HOME/sidebar-more/state.json. See sidebar-more/README.md.
SM_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/sidebar-more ] && [ -f "$SM_PROFILE/package.json" ]; then
  mkdir -p "$SM_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/sidebar-more "$SM_PROFILE/node_modules/@local/sidebar-more"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/sidebar-more"] !== "link:/opt/harness/sidebar-more") {
      pkg.dependencies["@local/sidebar-more"] = "link:/opt/harness/sidebar-more";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/sidebar-more")) {
      pkg.dsh.profile.bundles.push("@local/sidebar-more");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/sidebar-more");
    }
  ' "$SM_PROFILE/package.json"
fi

# The automations bundle, shipped at /opt/harness/automations: link it into
# the web profile and list it as a bundle. It replaces dsh's Automation tasks
# row with the scheduled-tasks page (each run in a new session) and runs the
# task timer; tasks live in $DSH_HOME/automations/tasks.json. Idempotent; see
# automations/README.md.
AT_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/automations ] && [ -f "$AT_PROFILE/package.json" ]; then
  mkdir -p "$AT_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/automations "$AT_PROFILE/node_modules/@local/automations"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/automations"] !== "link:/opt/harness/automations") {
      pkg.dependencies["@local/automations"] = "link:/opt/harness/automations";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/automations")) {
      pkg.dsh.profile.bundles.push("@local/automations");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/automations");
    }
  ' "$AT_PROFILE/package.json"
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

# The subagent-models bundle, shipped at /opt/harness/subagent-models: link it
# into the web profile and list it as a bundle. It adds the Sub-agents chip to
# the composer (off by default per chat): the main agent may then hand
# self-contained tasks to sub-agents on the model picked there. Choices live in
# $DSH_HOME/subagent-models/. Idempotent; see subagent-models/README.md.
SM_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/subagent-models ] && [ -f "$SM_PROFILE/package.json" ]; then
  mkdir -p "$SM_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/subagent-models "$SM_PROFILE/node_modules/@local/subagent-models"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/subagent-models"] !== "link:/opt/harness/subagent-models") {
      pkg.dependencies["@local/subagent-models"] = "link:/opt/harness/subagent-models";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/subagent-models")) {
      pkg.dsh.profile.bundles.push("@local/subagent-models");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/subagent-models");
    }
  ' "$SM_PROFILE/package.json"
fi

# The Lean mode, shipped at /opt/harness/lean-preset: link it into the web
# profile and select it, so the new-session picker offers Lean, the Standard
# preset without schedules, goals, workflows and forks (shorter requests for the
# Sparks). LEAN_PRESET=0 leaves it out. The image build writes cordis.patch.yml
# for its own dsh (lean-preset/build.mjs --install). Idempotent; see
# lean-preset/README.md.
LEAN_PROFILE="$DSH_HOME/profiles/web"
if [ "${LEAN_PRESET:-1}" != "0" ] && [ -f /opt/harness/lean-preset/cordis.patch.yml ] && [ -f "$LEAN_PROFILE/package.json" ]; then
  mkdir -p "$LEAN_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/lean-preset "$LEAN_PROFILE/node_modules/@local/lean-preset"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/lean-preset"] !== "link:/opt/harness/lean-preset") {
      pkg.dependencies["@local/lean-preset"] = "link:/opt/harness/lean-preset";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/lean-preset")) {
      pkg.dsh.profile.bundles.push("@local/lean-preset");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/lean-preset");
    }
  ' "$LEAN_PROFILE/package.json"
fi

# The llm-stream-retry bundle, shipped at /opt/harness/llm-stream-retry: link it
# into the web profile and list it as a bundle. It retries a model step whose
# response stream the gateway dropped mid-answer (LiteLLM's truncated-body
# error, which dsh reports as INVALID_REQUEST) in the same open turn, so the
# chat keeps going instead of stopping until someone types "continue"; its patch
# also keeps one Spark to at most 3 children at once. Idempotent; see
# llm-stream-retry/README.md.
LSR_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/llm-stream-retry ] && [ -f "$LSR_PROFILE/package.json" ]; then
  mkdir -p "$LSR_PROFILE/node_modules/@local"
  ln -sfn /opt/harness/llm-stream-retry "$LSR_PROFILE/node_modules/@local/llm-stream-retry"
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    let changed = false;
    if (pkg.dependencies["@local/llm-stream-retry"] !== "link:/opt/harness/llm-stream-retry") {
      pkg.dependencies["@local/llm-stream-retry"] = "link:/opt/harness/llm-stream-retry";
      changed = true;
    }
    if (!pkg.dsh.profile.bundles.includes("@local/llm-stream-retry")) {
      pkg.dsh.profile.bundles.push("@local/llm-stream-retry");
      changed = true;
    }
    if (changed) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log("entrypoint: enabled bundle @local/llm-stream-retry");
    }
  ' "$LSR_PROFILE/package.json"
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

# Community plugins shipped at /opt/harness/catalog/<package> (see
# catalog-plugins.txt): link each into the web profile and list it as a bundle.
# Idempotent; a plugin dropped from the list is unlisted again, so dsh never
# looks for a bundle the image no longer ships.
CAT_PROFILE="$DSH_HOME/profiles/web"
if [ -d /opt/harness/catalog ] && [ -f "$CAT_PROFILE/package.json" ]; then
  mkdir -p "$CAT_PROFILE/node_modules"
  node -e '
    const fs = require("fs");
    const path = require("path");
    const [file, root, modules] = process.argv.slice(1);
    const shipped = [];
    for (const entry of fs.readdirSync(root)) {
      const dir = path.join(root, entry);
      if (entry.startsWith("@")) {
        for (const sub of fs.readdirSync(dir)) shipped.push(`${entry}/${sub}`);
      } else shipped.push(entry);
    }
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles ?? [];
    const changes = [];
    for (const name of shipped) {
      const spec = `link:${path.join(root, name)}`;
      const link = path.join(modules, name);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      try { if (fs.readlinkSync(link) !== path.join(root, name)) fs.rmSync(link, { force: true }); } catch { fs.rmSync(link, { recursive: true, force: true }); }
      if (!fs.existsSync(link)) fs.symlinkSync(path.join(root, name), link);
      if (pkg.dependencies[name] !== spec) { pkg.dependencies[name] = spec; changes.push(`linked ${name}`); }
      if (!pkg.dsh.profile.bundles.includes(name)) { pkg.dsh.profile.bundles.push(name); changes.push(`enabled ${name}`); }
    }
    for (const [name, spec] of Object.entries(pkg.dependencies)) {
      if (!String(spec).startsWith(`link:${root}/`) || shipped.includes(name)) continue;
      delete pkg.dependencies[name];
      pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== name);
      fs.rmSync(path.join(modules, name), { force: true });
      changes.push(`removed ${name}`);
    }
    if (changes.length) {
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
      console.log(`entrypoint: catalog plugins: ${changes.join(", ")}`);
    }
  ' "$CAT_PROFILE/package.json" /opt/harness/catalog "$CAT_PROFILE/node_modules"
fi

# Exact-version exemptions for catalog plugins (catalog-exemptions.txt), granted
# with dsh's own command when the running dsh matches the line and the profile
# does not hold the grant yet.
EX_FILE=/opt/harness/catalog-exemptions.txt
if [ -f "$EX_FILE" ] && [ -f "$CAT_PROFILE/package.json" ] && command -v dsh >/dev/null 2>&1; then
  DSH_RUNNING="$(node -p 'require(process.env.DSH_NODE_MODULES + "/@deepseek-ai/dsh/package.json").version' 2>/dev/null || true)"
  grep -v '^\s*\(#\|$\)' "$EX_FILE" | while read -r spec version; do
    [ "$version" = "$DSH_RUNNING" ] || continue
    if node -e '
      const [file, spec, version] = process.argv.slice(1);
      let held = {};
      try { held = JSON.parse(require("fs").readFileSync(file, "utf8")); } catch {}
      process.exit((held[spec] ?? []).includes(version) ? 0 : 1);
    ' "$CAT_PROFILE/compatibility.json" "$spec" "$version"; then continue; fi
    if dsh plugin --profile web allow-version "$spec" --dsh-version "$version" --accept-risk >/dev/null 2>&1; then
      echo "entrypoint: catalog plugins: allowed $spec on dsh $version"
    else
      echo "entrypoint: catalog plugins: could not allow $spec on dsh $version" >&2
    fi
  done
fi

# Git credentials for the agent's own shell: the helper answers for github.com
# with the person's own token (gate.mjs writes it where the dialog's sign-in
# stores one). GIT_APP_* never reaches a person's dsh, so no shared app token.
# Set before install-roadmap.mjs below: dsh reads a private git plugin index,
# and installs a plugin from it, with this helper.
if [ -f /opt/harness/git-workspace/git-credential.mjs ]; then
  git config --global "credential.https://github.com.helper" \
    '!/opt/harness/git-workspace/git-credential.mjs'
fi

# The project-work bundles listed in roadmap-bundles.json (missions, project
# knowledge, workbench, capability profiles, runners, compute lab, voice),
# then the bundles of the plugins the image ships under /opt/harness/plugins
# (gate/plugins.mjs) and the kit: link them into the web profile and list them
# as bundles (install-roadmap.mjs). Every other plugin is a native dsh plugin:
# install-roadmap.mjs turns on Discover (the plugin-market bundle) with the
# indexes of VERTEX_PLUGIN_INDEXES, after the person's own, and once replaces
# the plugins earlier releases gave from the gate (the plugin store's links and
# the gate registry's installs) by their installs from those indexes, with
# `dsh plugin`, while this person's dsh is stopped. A failure here leaves those
# panels out, or the old copies in place; it does not keep the person's dsh
# from starting.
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
