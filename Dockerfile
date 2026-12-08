# Vertex Server: the DeepSeek Harness (https://github.com/deepseek-ai/deepseek-harness)
# Web UI, from the published npm package or the fork's build (DSH_SOURCE), rebranded (vertex-brand/), behind gate.mjs.
# See install/compose.yaml and docs/server/.
#
# Optional plugins (Foundry, Steel, Studio, Superagent, Voicebox...) are not in
# this image: they come from a plugin catalog (VERTEX_PLUGINS_REPO), activated
# per install on /__harness/plugins (gate/plugin-store.mjs, plugins/README.md).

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
# (pdftotext: the text of a PDF added to a project, project-memory/store.js).
# For Code-mode work: a C/C++ toolchain and pkg-config (native npm and pip
# packages build from source), jq, zip and xz. Docker is not here on purpose:
# it lives on a dev box reached as an SSH environment (environments/README.md).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl git jq less openssh-client pkg-config poppler-utils procps \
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

# The GitHub CLI, which the Superagent plugin's dsh-superagent acts through (the agent
# account's gh, its superagent/setup.sh). Pinned with its checksum.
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

# The git-pr-status bundle: the chip above the composer with the pull request
# the session opened and its live state, like the Claude app. entrypoint.sh
# links this copy into the web profile; see git-pr-status/README.md.
COPY git-pr-status /opt/harness/git-pr-status

# The mcp-connectors bundle: the Settings -> MCP connectors section that
# registers MCP servers and runs them through the shipped mcp-client bridge.
# entrypoint.sh links this copy into the web profile; see
# mcp-connectors/README.md.
COPY mcp-connectors /opt/harness/mcp-connectors

# The official GitHub MCP server (github/github-mcp-server, a static Go binary).
# mcp-connectors adds it once as the built-in `github` connector, signed in with
# each person's own GitHub sign-in (the token Add workspace clones with), so
# agents, chats and artifact pages read GitHub as in the Claude app. Pinned:
# bump on purpose.
COPY --from=ghcr.io/github/github-mcp-server:v2.3.0 /server/github-mcp-server /usr/local/bin/github-mcp-server

# The harness-account bundle: Settings -> Account (who is signed in, People
# for admins, Sign out). profile-setup.sh links it in.
COPY harness-account /opt/harness/harness-account

# The automations bundle: the Automation tasks page (scheduled prompts, each
# run in a new session, with a form, pause and run now) in place of dsh's
# reminder list. profile-setup.sh links it in; see automations/README.md.
COPY automations /opt/harness/automations

# The sidebar-tools bundle: one icon per right-sidebar tool in the session
# header, like the Claude app. profile-setup.sh links it in; see
# sidebar-tools/README.md.
COPY sidebar-tools /opt/harness/sidebar-tools

# The sidebar-more bundle: a short left sidebar, the other pages under More,
# and Customize sidebar (saved per person); it also leaves dsh's Plugins and
# Automation tasks rows out and moves Shortcut Extensions into More, through
# dsh's slot and pin seams. profile-setup.sh links it in; see
# sidebar-more/README.md.
COPY sidebar-more /opt/harness/sidebar-more

# The vertex-defaults bundle: the harness's defaults for dsh's own rows
# (Verbose work details, no DeepSeek providers, writable ~/.local and ~/.cache)
# and the page script that makes the catalog's message-edit default to its
# "Claude" layout and Cmd+K open the palette. profile-setup.sh links it in;
# see vertex-defaults/README.md.
COPY vertex-defaults /opt/harness/vertex-defaults

# The gate-auth bundle: the gate signs each person into their own dsh with a
# per-request HMAC header (per-dsh secret in dsh's environment) instead of the
# launch token dsh prints. The gate imports its protocol.js too, and falls back
# to the launch token for a dsh where the bundle does not answer.
# profile-setup.sh links it in.
COPY gate-auth /opt/harness/gate-auth

# The environments bundle: the environment picker of a new session (server
# folders or GitHub repositories, variables, setup script). BASH_ENV below
# makes every agent shell export the session environment's variables.
# profile-setup.sh links it in; see environments/README.md.
COPY environments /opt/harness/environments
# Terminals are interactive shells, which skip BASH_ENV: they read the same
# per-person install paths (~/.local) from /etc/bash.bashrc.
RUN printf '\n# Vertex Harness: per-person installs in ~/.local (environments/user-tools.sh)\n[ -r /opt/harness/environments/user-tools.sh ] && . /opt/harness/environments/user-tools.sh\n' >>/etc/bash.bashrc

# The llm-stream-retry bundle: retries a model step whose response stream the
# gateway dropped mid-answer (LiteLLM's "Response payload is not completed" /
# TransferEncodingError, which dsh reports as INVALID_REQUEST), so a turn
# survives instead of stopping until someone types "continue". Its patch also
# keeps one Spark to at most 3 children at once. profile-setup.sh links it in;
# see llm-stream-retry/README.md.
COPY llm-stream-retry /opt/harness/llm-stream-retry

# The Lean mode: the Standard preset without the tools most chats never call
# (schedules, goals, workflows, forks), so requests are shorter and the Sparks
# start answering sooner. lean-preset/versions/ holds one generated file per
# supported dsh release; --install checks that the one for the dsh installed
# above is what lean-preset/build.mjs makes from that dsh's own Standard preset
# (the build fails if it is missing or behind) and copies it to the bundle's
# cordis.patch.yml. profile-setup.sh links it in.
COPY lean-preset /opt/harness/lean-preset
RUN node /opt/harness/lean-preset/build.mjs --install --dsh "$DSH_NODE_MODULES/@deepseek-ai/dsh"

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

# Project work: explicit capabilities, reusable missions, retained knowledge,
# attention and sharing, execution runners, evaluations and investigations.
COPY capability-profiles /opt/harness/capability-profiles
# Sub-agents on another model (the Sub-agents chip of the composer, off by
# default per chat). profile-setup.sh links it in; see subagent-models/README.md.
COPY subagent-models /opt/harness/subagent-models
COPY project-memory /opt/harness/project-memory
# Claude-style projects: the project chat (coordinator) and its threads.
COPY project-threads /opt/harness/project-threads
# Claude-style artifacts: the `artifact` tool, the viewer and the Artifacts page.
COPY artifacts /opt/harness/artifacts
# Project settings (General, Memory, Environment, Usage, Advanced) from the project chat's gear.
COPY project-settings /opt/harness/project-settings
COPY workbench /opt/harness/workbench
COPY today /opt/harness/today
COPY runtime-tools /opt/harness/runtime-tools
# The model queue (compute-queue/): every model request waits for a slot of the
# shared scheduler, and the line above the composer says what a chat waits for.
COPY compute-queue /opt/harness/compute-queue
# Voice: dictation in the composer and answers read aloud (voice/cordis.patch.yml).
COPY voice /opt/harness/voice
COPY roadmap-bundles.json install-roadmap.mjs /opt/harness/
RUN chmod -R a+rX /opt/harness/dsh-compat /opt/harness/lib /opt/harness/capability-profiles /opt/harness/subagent-models /opt/harness/project-memory /opt/harness/project-threads /opt/harness/project-settings /opt/harness/artifacts \
    /opt/harness/workbench /opt/harness/today /opt/harness/runtime-tools \
    /opt/harness/compute-queue /opt/harness/voice \
    /opt/harness/roadmap-bundles.json /opt/harness/install-roadmap.mjs

# Community plugins from awesome-dsh-plugin.com, pinned in catalog-plugins.txt:
# each npm tarball unpacked into /opt/harness/catalog/<package>, plus its own
# dependencies when it has any (peers come from dsh itself). entrypoint.sh links them into
# the web profile. Their files are used as published: the harness's defaults
# for them (message-edit's "Claude" layout, Cmd+K) are in vertex-defaults.
COPY catalog-plugins.txt catalog-exemptions.txt /opt/harness/
RUN set -eu; cd /tmp; \
    grep -v '^\s*\(#\|$\)' /opt/harness/catalog-plugins.txt | while read -r spec; do \
      name="${spec%@*}"; \
      tgz="$(npm pack "$spec" --silent | tail -n1)"; \
      mkdir -p "/opt/harness/catalog/$name"; \
      tar -xzf "$tgz" -C "/opt/harness/catalog/$name" --strip-components=1; \
      rm -f "$tgz"; \
      if node -e 'process.exit(Object.keys(require(process.argv[1]).dependencies ?? {}).length ? 0 : 1)' \
           "/opt/harness/catalog/$name/package.json"; then \
        (cd "/opt/harness/catalog/$name" && npm install --omit=dev --legacy-peer-deps --ignore-scripts --no-package-lock --no-audit --no-fund --silent); \
      fi; \
    done; \
    chmod -R a+rX /opt/harness/catalog; \
    rm -rf /root/.npm

COPY gate.mjs changes.json context-sync.mjs fetch-timeouts.mjs entrypoint.sh profile-setup.sh profile.patch.yml /opt/harness/
# fetch-timeouts.mjs (preloaded by NODE_OPTIONS below) needs undici's Agent:
# Node's fetch gives up after 300 s without response headers, shorter than a
# long Spark prompt read takes. Pinned; same major as Node 24's own undici.
RUN cd /opt/harness && npm install --no-save --no-package-lock --no-audit --no-fund --silent undici@7.16.0 \
 && node --import /opt/harness/fetch-timeouts.mjs -e 0
COPY gate /opt/harness/gate
# Plugins (gate/plugins.mjs, plugins/README.md): the image ships the core's own (chat mode);
# the others come from the catalog into /data/plugins. They import the core as
# `vertex-core/...`: node_modules/vertex-core is the core itself. The code a
# bundle runs in a person's dsh (the core's and a plugin's) imports
# `@local/vertex-kit/...` instead (kit/), linked beside it: the core's bundles
# find it from /opt/harness, and /data/plugins/node_modules is a link to this
# folder (gate/plugin-store.mjs), so a plugin from the catalog finds both. The
# link is made after the npm install of undici above, which would drop it.
COPY plugins /opt/harness/plugins
RUN mkdir -p /opt/harness/node_modules/@local && ln -sfn /opt/harness /opt/harness/node_modules/vertex-core \
 && ln -sfn /opt/harness/kit /opt/harness/node_modules/@local/vertex-kit
RUN chmod 0755 /opt/harness/entrypoint.sh /opt/harness/profile-setup.sh \
 && chmod -R a+rX /opt/harness/gate /opt/harness/harness-account \
 && chmod -R a+rX /opt/harness/git-workspace \
 && chmod -R a+rX /opt/harness/git-pr-status \
 && chmod -R a+rX /opt/harness/mcp-connectors \
 && chmod -R a+rX /opt/harness/llm-stream-retry \
 && chmod -R a+rX /opt/harness/automations \
 && chmod -R a+rX /opt/harness/sidebar-tools \
 && chmod -R a+rX /opt/harness/sidebar-more \
 && chmod -R a+rX /opt/harness/vertex-defaults \
 && chmod -R a+rX /opt/harness/gate-auth \
 && chmod -R a+rX /opt/harness/environments \
 && chmod -R a+rX /opt/harness/lean-preset \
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
# (environments/bash-env.sh). The gate passes it to each dsh.
ENV BASH_ENV=/opt/harness/environments/bash-env.sh
WORKDIR /data
EXPOSE 8080

ENTRYPOINT ["/usr/bin/tini", "--", "/opt/harness/entrypoint.sh"]
