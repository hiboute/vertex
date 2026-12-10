# Vertex Server: the DeepSeek Harness (https://github.com/deepseek-ai/deepseek-harness)
# Web UI, from the published npm package or the fork's build (DSH_SOURCE), rebranded (vertex-brand/), behind gate.mjs.
# See install/compose.yaml and docs/server/.
#
# Every optional feature (projects, artifacts, automations, Today, the workbench,
# voice, chat mode, the sidebar and composer extras, Steel, Studio, Voicebox...)
# is not in this image: they are native dsh plugins (hiboute/vertex-plugins, and
# the community plugins of the Awesome DSH index): each person adds a plugin index
# on dsh's Discover tab and installs the ones they want (plugins/README.md).

# Where dsh comes from (docs/upstream-alignment.md):
#   DSH_SOURCE=npm   `npm install -g @deepseek-ai/dsh@${DSH_VERSION}`
#                    from the public registry. DSH_VERSION takes any published
#                    version, so a prerelease can be tried as it is on npm:
#                    --build-arg DSH_VERSION=0.2.3-alpha.4
#   DSH_SOURCE=dist  (default) the tarballs built from the fork hiboute/deepseek-harness
#                    at DSH_BASE_SHA (= the sha of dsh-base.json) by the
#                    dsh-base workflow, image ghcr.io/hiboute/vertex-dsh:<sha>.
#                    Every @deepseek-ai package then comes from those tarballs,
#                    none from the registry (scripts/dsh-consumer.mjs checks it;
#                    only the Landlock platform prebuilds, which that image does
#                    not hold, still come from npm).
# The default is the fork's build (public image); --build-arg DSH_SOURCE=npm
# takes the npm release instead.
# Only the chosen source is pulled: needs BuildKit (Docker >= 23's default).
ARG DSH_SOURCE=dist
ARG DSH_BASE_SHA=da0d9842537f4ce472691d53ad9467eaa5a0b0a8
FROM ghcr.io/hiboute/vertex-dsh:${DSH_BASE_SHA} AS dsh-source-dist
FROM node:24-bookworm-slim AS dsh-source-npm
RUN mkdir -p /dist
FROM dsh-source-${DSH_SOURCE} AS dsh-source

# Node 24: dsh 0.2.3 declares engines.node ^24.22.3.
FROM node:24-bookworm-slim

# Tools the agent's shell is expected to have: git, ripgrep (search), curl,
# python3, procps (ps/kill for its job control), tini as PID 1, poppler-utils
# (pdftotext: the projects plugin reads the text of a PDF added to a project
# with it).
# For Code-mode work: a C/C++ toolchain and pkg-config (native npm and pip
# packages build from source), jq, zip and xz. Docker is not here on purpose:
# it lives on a dev box reached as an SSH environment (the runners plugin of
# hiboute/vertex-plugins).
# iptables: the gate closes the server's internal network to people's agents
# (gate/network-policy.mjs; needs the NET_ADMIN capability).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl git iptables jq less openssh-client pkg-config poppler-utils procps \
      python3 python3-dev python3-venv ripgrep tini unzip xz-utils zip \
 && rm -rf /var/lib/apt/lists/*

# pnpm and yarn on PATH for every agent, through Node's corepack: each one is
# fetched on first use, at the version a project's packageManager field names,
# into that person's own ~/.cache (no prompt).
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm yarn && pnpm --version >/dev/null && yarn --version >/dev/null && rm -rf /root/.cache

# Pinned: the project is a developer preview with breaking changes between
# releases. Bump on purpose (npm view @deepseek-ai/dsh dist-tags). Read with
# DSH_SOURCE=npm only; with dist the version is the one of dsh-base.json.
ARG DSH_VERSION=0.2.2-rc.5
ARG DSH_SOURCE
# Either way dsh's node_modules folder is /opt/dsh/node_modules (DSH_NODE_MODULES
# below, read by context-sync.mjs and the untouched check): with npm a link to
# npm's global root, with dist a consumer folder whose package.json names every
# tarball as a `file:` dependency, as upstream's release:verify-packed-install
# installs them. `dsh` is on PATH in both.
COPY scripts/verify-dsh-untouched.mjs scripts/dsh-consumer.mjs /opt/harness/scripts/
RUN --mount=type=bind,from=dsh-source,source=/dist,target=/tmp/dsh-dist \
    set -eu; mkdir -p /opt/dsh; \
    case "$DSH_SOURCE" in \
      npm) npm install -g "@deepseek-ai/dsh@${DSH_VERSION}"; \
           ln -s "$(npm root -g)" /opt/dsh/node_modules ;; \
      dist) node /opt/harness/scripts/dsh-consumer.mjs manifest /tmp/dsh-dist/npm /tmp/dsh-dist/npm-vendor /tmp/dsh-dist/npm-landlock > /opt/dsh/package.json; \
            (cd /opt/dsh && npm install --omit=dev --no-audit --no-fund --package-lock=false); \
            node /opt/harness/scripts/dsh-consumer.mjs check /opt/dsh/node_modules; \
            ln -s /opt/dsh/node_modules/.bin/dsh /usr/local/bin/dsh ;; \
      *) echo "DSH_SOURCE is npm or dist, not \"$DSH_SOURCE\"" >&2; exit 1 ;; \
    esac; \
    npm cache clean --force; rm -rf /root/.npm; \
    echo "dsh $(dsh --version) from $DSH_SOURCE"
ENV DSH_NODE_MODULES=/opt/dsh/node_modules

# The installed dsh as it came: a sha256 line for every file under
# @deepseek-ai/ (scripts/verify-dsh-untouched.mjs), checked again at the end of
# the build so any edit to DeepSeek's files shows up.
RUN node /opt/harness/scripts/verify-dsh-untouched.mjs write "$DSH_NODE_MODULES" /opt/harness/dsh-manifest.sha256

# The GitHub CLI, in every agent's shell. Pinned with its
# checksum.
ARG GH_VERSION=2.89.0
RUN set -eu; arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
      amd64) sum=b2cc730479ed4895eea4a42530157df75b7bc4bf310e54441c20c24a417c6929 ;; \
      arm64) sum=f4d8cab5b3ec3c63ce58f248c59408d128a51c83b62a08b714e41268b9773dcf ;; \
      *) echo "no gh for $arch"; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/gh.deb "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${arch}.deb"; \
    echo "$sum  /tmp/gh.deb" | sha256sum -c -; dpkg -i /tmp/gh.deb; rm /tmp/gh.deb; gh --version

# The Vertex Harness brand: logo, favicons, PWA icons and name in place of
# DeepSeek's. The vertex-brand bundle shows them in dsh through its plugin
# seams, with no edit to the installed dsh; its brand/ folder holds the files
# (the gate's own pages read them too). profile-setup.sh links it in; see
# vertex-brand/README.md.
COPY vertex-brand /opt/harness/vertex-brand
RUN chmod -R a+rX /opt/harness/vertex-brand

# The git-workspace bundle: the "Add workspace…" dialog that clones a
# repository from GitHub (public or private) or picks a folder. entrypoint.sh
# links this copy into the web profile; see git-workspace/README.md.
COPY git-workspace /opt/harness/git-workspace

# The official GitHub MCP server (github/github-mcp-server, a static Go binary).
# The optional MCP connectors plugin (hiboute/vertex-plugins) adds it once as the
# built-in `github` connector, signed in with
# each person's own GitHub sign-in (the token Add workspace clones with), so
# agents, chats and artifact pages read GitHub as in the Claude app. Pinned:
# bump on purpose.
COPY --from=ghcr.io/github/github-mcp-server:v2.3.0 /server/github-mcp-server /usr/local/bin/github-mcp-server

# The harness-account bundle: Settings -> Account (who is signed in, People
# for admins, Sign out). profile-setup.sh links it in.
COPY harness-account /opt/harness/harness-account

# The vertex-defaults bundle: the harness's defaults for dsh's own rows
# (Verbose work details, no DeepSeek providers, writable ~/.local and ~/.cache)
# and the page script that makes the community message-edit plugin, when a
# person installs it, default to its "Claude" layout and Cmd+K open the palette. profile-setup.sh links it in;
# see vertex-defaults/README.md.
COPY vertex-defaults /opt/harness/vertex-defaults

# The gate-auth bundle: the gate signs each person into their own dsh with a
# per-request HMAC header (per-dsh secret in dsh's environment) instead of the
# launch token dsh prints. The gate imports its protocol.js too, and falls back
# to the launch token for a dsh where the bundle does not answer.
# profile-setup.sh links it in.
COPY gate-auth /opt/harness/gate-auth

# The shell setup of every agent (shell/): BASH_ENV below makes every agent
# command take the per-person install paths (~/.local) and export the
# variables of the session's environment, when the environments bundle (the
# runners plugin of hiboute/vertex-plugins) gave it one.
COPY shell /opt/harness/shell
# Terminals are interactive shells, which skip BASH_ENV: they read the same
# per-person install paths (~/.local) from /etc/bash.bashrc.
RUN printf '\n# Vertex: per-person installs in ~/.local (shell/user-tools.sh)\n[ -r /opt/harness/shell/user-tools.sh ] && . /opt/harness/shell/user-tools.sh\n' >>/etc/bash.bashrc

# The kit (kit/, @local/vertex-kit): the one library the gate, the core
# bundles and the plugins share (storage, redaction, chat search, Markdown,
# session read, runner checks, service lookup...). Every bundle imports it as a
# package, never by a relative path (scripts/verify-self-contained.mjs), so each
# installs on its own; /opt/harness/node_modules/@local/vertex-kit (below) is
# what a bundle under /opt/harness resolves it to. lib/ and dsh-compat/ are
# one-line re-exports of the kit, kept for the gate's imports and for plugin
# releases that still import vertex-core/lib/... or vertex-core/dsh-compat/...
COPY dsh-compat /opt/harness/dsh-compat
COPY lib /opt/harness/lib
COPY kit /opt/harness/kit

# The model queue (compute-queue/): every model request waits for a slot of the
# shared scheduler, and the line above the composer says what a chat waits for.
# install-roadmap.mjs links it (roadmap-bundles.json) into every profile.
# Runners, previews and environments are the runners plugin of
# hiboute/vertex-plugins; the gate keeps its preview door (gate/preview.mjs).
COPY compute-queue /opt/harness/compute-queue
# The first-run "Choose your plugins" window (vertex-onboarding/README.md), linked
# the same way; the default plugin indexes are VERTEX_PLUGIN_INDEXES.
COPY vertex-onboarding /opt/harness/vertex-onboarding
# The Vertex look of the Web UI (vertex-look/README.md), linked the same way.
COPY vertex-look /opt/harness/vertex-look
# The Updates tab of the Plugins page, with Update all (vertex-updates/README.md), linked the same way.
COPY vertex-updates /opt/harness/vertex-updates
COPY roadmap-bundles.json install-roadmap.mjs /opt/harness/
RUN chmod -R a+rX /opt/harness/dsh-compat /opt/harness/lib /opt/harness/compute-queue /opt/harness/vertex-onboarding /opt/harness/vertex-look /opt/harness/vertex-updates \
    /opt/harness/roadmap-bundles.json /opt/harness/install-roadmap.mjs

COPY gate.mjs changes.json context-sync.mjs fetch-timeouts.mjs entrypoint.sh profile-setup.sh profile.patch.yml /opt/harness/
# fetch-timeouts.mjs (preloaded by NODE_OPTIONS below) needs undici's Agent:
# Node's fetch gives up after 300 s without response headers, shorter than a
# long Spark prompt read takes. Pinned; same major as Node 24's own undici.
RUN cd /opt/harness && npm install --no-save --no-package-lock --no-audit --no-fund --silent undici@7.16.0 \
 && node --import /opt/harness/fetch-timeouts.mjs -e 0
COPY gate /opt/harness/gate
# Plugins (gate/plugins.mjs, plugins/README.md): the image ships none of its own; a
# deployment may add one under VERTEX_PLUGINS_DIR, and every other plugin is installed by
# each person's dsh from a plugin index. A gate part imports
# the core as `vertex-core/...`: node_modules/vertex-core is the core itself. The code a
# bundle runs in a person's dsh (the core's and a plugin's) imports
# `@local/vertex-kit/...` instead (kit/), which install-roadmap.mjs links into every
# profile, so a plugin installed from an index finds it as a peer. The link is made
# after the npm install of undici above, which would drop it.
COPY plugins /opt/harness/plugins
RUN mkdir -p /opt/harness/node_modules/@local && ln -sfn /opt/harness /opt/harness/node_modules/vertex-core \
 && ln -sfn /opt/harness/kit /opt/harness/node_modules/@local/vertex-kit
RUN chmod 0755 /opt/harness/entrypoint.sh /opt/harness/profile-setup.sh \
 && chmod -R a+rX /opt/harness/gate /opt/harness/harness-account \
 && chmod -R a+rX /opt/harness/git-workspace \
 && chmod -R a+rX /opt/harness/vertex-defaults \
 && chmod -R a+rX /opt/harness/gate-auth \
 && chmod -R a+rX /opt/harness/shell \
 && chmod -R a+rX /opt/harness/plugins /opt/harness/kit \
 && mkdir -p /data/dsh /data/home/workspace /data/users /data/auth \
 && chown -R node:node /data/dsh /data/home

# Has the build changed any installed @deepseek-ai file since the manifest
# above? By default this only lists the changes (warn);
# --build-arg DSH_UNTOUCHED=strict fails the build instead.
ARG DSH_UNTOUCHED=warn
RUN node /opt/harness/scripts/verify-dsh-untouched.mjs verify "$DSH_NODE_MODULES" /opt/harness/dsh-manifest.sha256 --mode "$DSH_UNTOUCHED"

# The gate runs as root so it can give each person their own Linux user and
# start their dsh as that user (gate/users.mjs); no dsh and no agent command
# ever runs as root. Everything lives on the one data volume at /data: the
# gate's sign-in state in /data/auth (root only), the first admin's dsh state
# and HOME in /data/dsh and /data/home (uid 1000, as before), everyone else in
# /data/users/<login>/{dsh,home}.
ENV NODE_ENV=production
# Every node process (the gate, each dsh, context-sync) raises fetch's
# headers and body timeouts to FETCH_TIMEOUT_MS (fetch-timeouts.mjs).
ENV NODE_OPTIONS=--import=/opt/harness/fetch-timeouts.mjs
# Every non-interactive bash (the agent's shell commands) sources this first:
# it exports the variables of the session's environment, if any
# (shell/bash-env.sh). The gate passes it to each dsh.
ENV BASH_ENV=/opt/harness/shell/bash-env.sh
WORKDIR /data
EXPOSE 8080

ENTRYPOINT ["/usr/bin/tini", "--", "/opt/harness/entrypoint.sh"]
