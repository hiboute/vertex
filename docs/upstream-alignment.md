# Upstream alignment

How Vertex stays a thin layer on top of DeepSeek Harness (dsh), so that taking a new upstream release is a version change and not a merge.

## The three layers

1. **DeepSeek Harness, unmodified.** The `@deepseek-ai/*` packages, as upstream publishes them on npm, or built from upstream's source with upstream's own build and release scripts (the fork `hiboute/deepseek-harness`, byte-identical to `deepseek-ai/deepseek-harness`: no commit, no added file, not even a workflow). The build lives here, in [`.github/workflows/dsh-base.yml`](../.github/workflows/dsh-base.yml), and the commit it builds is pinned in [`dsh-base.json`](../dsh-base.json).
2. **Vertex plugins.** Everything Vertex adds to dsh is a standard dsh plugin: a package with a `cordis.patch.yml` row (or a `cordis.yml` entry), loaded by dsh through its documented extension points. Vertex Server carries core bundles of its own in this repository (`compute-queue/`, `git-workspace/`, `harness-account/`...), and optional plugins come from a catalog; all are built the same way.
3. **Vertex Server.** The Docker image built from this repository's [`Dockerfile`](../Dockerfile) and published as `ghcr.io/hiboute/vertex`: the unmodified dsh, the gate (`gate.mjs`, `gate/`: sign-in, one dsh per person, the Plugins page) and the plugins, wired together at start by `entrypoint.sh` and `profile-setup.sh`.

## The contract

These rules hold for every Vertex plugin. They are also what [Write your own mod](write-your-own-mod.md) asks of yours.

- **No edits to `@deepseek-ai` files.** Nothing in a build, at start or at run time writes into an installed `@deepseek-ai/*` package. A change Vertex needs in dsh itself goes upstream as a pull request to `deepseek-ai/deepseek-harness`, never as a commit on the fork. The image measures this (below).
- **Public seams only.** Vertex code uses what dsh documents for plugins: `cordis.yml` entries and patch rows, services (`ctx.tools`, `ctx.connection`...), client plugin slots, preset and profile files. It does not import a package's internal files or depend on minified code staying the same.
- **`engines.dsh` on every plugin.** Each plugin's `package.json` declares the dsh versions it was tested with in `engines.dsh`, so a version change shows at once which plugins have not been checked against it. The shared interval is closed (`>=0.2.2-rc.5 <0.2.3-beta`). A bundle can add an individually tested release with an exact `||` alternative. Peer ranges on `@deepseek-ai/dsh-*` packages use the same range. [`scripts/verify-packages.mjs`](../scripts/verify-packages.mjs), run by the unit suite, refuses a bundle whose range leaves out a shared baseline (`TESTED_DSH`) or a release required for that bundle.
- **Gate authentication.** Only `gate-auth` adds `|| 0.3.0-rc.4`. The [gate-auth workflow](../.github/workflows/gate-auth.yml) tests it alongside both baselines in separate npm installations. A signed probe must select the provider on rc.4. The launch-token exchange is expected only in the control without the bundle. This qualification leaves the server pins and other plugins unchanged.
- **Every bundle is an installable package.** `npm pack` of a bundle folder ships every file its code loads, and nothing else (no tests), with `license`, `repository` and the `dsh-plugin` keyword, a README and a LICENSE. No bundle sets `dsh.client.immediately`, which dsh reserves for its own infrastructure rows. `scripts/verify-packages.mjs` checks this per folder; the folders still importing `../` siblings are listed in its `PENDING_OUTSIDE` until they take the kit (`kit/`) as a dependency.

## Where things stand

`dsh-base.json` pins the fork at `da0d9842537f4ce472691d53ad9467eaa5a0b0a8`, upstream's tag `dsh-v0.2.3-alpha.4`, and the `dsh-base` workflow builds that commit into the public image `ghcr.io/hiboute/vertex-dsh:<sha>`. The image installs dsh from it (`ARG DSH_SOURCE=dist`, the default, below). `ARG DSH_SOURCE=npm` takes `@deepseek-ai/dsh` from npm instead (`ARG DSH_VERSION`, 0.2.2-rc.5, the version `package.json` uses for the tests).

No build step edits installed dsh files: the brand and the sidebar changes are plugins. The Dockerfile measures this: right after installing dsh it records a sha256 manifest of every file under the installed `@deepseek-ai/` folder ([`scripts/verify-dsh-untouched.mjs`](../scripts/verify-dsh-untouched.mjs)), and one of the last build steps hashes the same tree again and lists every file that was changed, added or removed. With `ARG DSH_UNTOUCHED=warn` (the default) it only reports; `docker build --build-arg DSH_UNTOUCHED=strict .` fails the build on any difference.

## Taking a new upstream release

1. Upstream tags a release (`dsh-v*`) and publishes `@deepseek-ai/dsh` on npm. Pin release versions, not a moving branch: upstream merges many changes a day and records breaking changes in every prerelease (`docs/upgrade-guide/` upstream).
2. Run the tests against it: in an isolated checkout, run `node scripts/upgrade-check.mjs plan && node scripts/upgrade-check.mjs apply` to align the npm runtime and direct dsh-family test dependencies, then `npm install`, `node scripts/upgrade-check.mjs verify-install` and `npm run test:all`. Run the smoke test with `DSH_SOURCE=npm DSH_VERSION=<candidate> npm run test:image`. The smoke test checks the actual image version and enforces the untouched check in strict mode. The dist base pin is independent; it requires its own qualification.
3. Read upstream's upgrade guides between the old and new versions, and fix whatever plugin they break.
4. Install the plugins into that dsh ([Plugins without the server](plugins-only.md)) and open each one.
5. Widen `engines.dsh` (and the peer ranges) of the bundles that pass, then republish the plugin index.

The nightly [`upgrade-check.yml`](../.github/workflows/upgrade-check.yml) does the **npm** part of steps 1 and 2 by itself: it moves the pins to the newest release in its working tree, runs every suite, writes the result into one issue, "Runtime upgrade check", and when every suite passes opens a pull request "Runtime: @deepseek-ai/dsh <version>" for a person to review (not a dist-base qualification) ([Upgrading](server/upgrading.md#deepseek-base-bumps)).

## Running the product against the next upstream

`npm run test:next` ([`scripts/test-next.mjs`](../scripts/test-next.mjs)) installs this repository's devDependencies with `@deepseek-ai/dsh@alpha` (or `--dsh <tag or version>`), the aligned dsh release family and the vendor dependency ranges published for that candidate into a cache folder of its own (`$VERTEX_NEXT_CACHE`), and runs the unit, browser and runtime suites with `VERTEX_TEST_MODULES` pointing there. `node_modules`, `package.json` and the lock file are not touched. When `VERTEX_TEST_MODULES` is not the repository's own `node_modules`, `scripts/test.mjs` preloads [`scripts/test-modules-hook.mjs`](../scripts/test-modules-hook.mjs) through `NODE_OPTIONS`, so the bare imports of this repository's files resolve from that folder first: a missing or out-of-tree DeepSeek dependency fails the test instead of falling back to the pinned installation. The candidate lock is checked for mixed dsh release-family versions before any suites run.

[`next-upstream.yml`](../.github/workflows/next-upstream.yml) runs it every night (and on demand, with another tag or version), plus the image smoke test with `DSH_SOURCE=npm DSH_VERSION=<alpha>`, and writes the result into one comment of the "Runtime upgrade check" issue. It opens no pull request.

## The vertex-dsh image (dsh built from the fork)

The `dsh-base` workflow (manual, `workflow_dispatch`) does what the `pack` job of upstream's `.github/workflows/release.yml` does, at the pinned commit:

1. checks out `hiboute/deepseek-harness` at the `sha` of `dsh-base.json` and checks that `apps/cli/package.json` carries the pinned `version`;
2. `pnpm install --frozen-lockfile`, `pnpm run release:verify --family dsh`, `pnpm run build:official`;
3. `pnpm run release:pack` for the `dsh` and `vendor` families, packs the `@deepseek-ai/node-addon-system` entry, and runs `pnpm run release:verify-packed-install` on the three folders;
4. checks that no tracked file of the fork changed during the build;
5. pushes an image `FROM scratch` with the tarballs in `/dist/npm`, `/dist/npm-vendor` and `/dist/npm-landlock`, tagged with the full commit SHA, as `ghcr.io/<repository owner>/vertex-dsh:<sha>`.

`pnpm install` downloads one package from outside the npm registry: `xlsx` from `cdn.sheetjs.com` (pinned by integrity in upstream's lockfile). If that host is down or blocked, the workflow fails at the install step. A new package on GitHub's registry is private until its visibility is set to public once, in its settings.

### Bumping the DeepSeek base

1. Upstream tags a release (`dsh-v*`). Sync the fork (`gh repo sync <owner>/deepseek-harness`); this only fast-forwards its `master`, the fork carries no tags.
2. Read the commit that the tag names: `git ls-remote --tags https://github.com/deepseek-ai/deepseek-harness 'dsh-v*'`. A tag cut on a release branch may not be on the fork's `master`; check it is reachable from the fork before pinning. The nightly upgrade check does this read and reports the newest tag against `dsh-base.json` in its issue.
3. In a pull request, set `dsh-base.json` to the tag (`upstreamTag`), the full 40-character commit (`sha`) and the version in `apps/cli/package.json` at that commit (`version`), and the Dockerfile's `ARG DSH_BASE_SHA` to the same commit: `node scripts/upgrade-check.mjs plan && node scripts/upgrade-check.mjs apply --base` does both.
4. Run the `DeepSeek base (vertex-dsh)` workflow on that branch (`gh workflow run dsh-base.yml --ref <branch>`).
5. Read the upstream upgrade guides between the old and new versions, and fix whatever Vertex plugin they break.

## Where the Dockerfile takes dsh from

Two build arguments at the top of the [`Dockerfile`](../Dockerfile):

- `ARG DSH_SOURCE=npm`: `npm install -g @deepseek-ai/dsh@${DSH_VERSION}` from the public registry. `DSH_VERSION` takes any published version, so a prerelease can be built as it is on npm without the fork build: `docker build --build-arg DSH_VERSION=0.2.3-alpha.4 .`
- `DSH_SOURCE=dist` (the default): the tarballs of `ghcr.io/hiboute/vertex-dsh:${DSH_BASE_SHA}` (a multi-stage `RUN --mount=from=`, so they leave no layer behind). `ARG DSH_BASE_SHA` is the `sha` of `dsh-base.json`; a unit test keeps the two equal and `upgrade-check.mjs apply --base` moves both. [`scripts/dsh-consumer.mjs`](../scripts/dsh-consumer.mjs) writes `/opt/dsh/package.json` with every tarball as a `file:` dependency, as upstream's `release:verify-packed-install` does; `npm install` there, then `dsh-consumer.mjs check` fails the build when any `@deepseek-ai` package came from the registry. The one exception: the per-platform prebuilds of `@deepseek-ai/node-addon-system` (the Landlock launcher), which upstream builds in a separate native workflow and the dist image does not hold.

Only the chosen source is pulled; this needs BuildKit (Docker 23 and later build with it by default). To build from a dist image of your own, change the `FROM ghcr.io/hiboute/vertex-dsh` line.

In both cases dsh's `node_modules` folder is `/opt/dsh/node_modules` (`ENV DSH_NODE_MODULES`; with `npm` it is a link to `npm root -g`). The untouched check and `context-sync.mjs` read it.

The tests install dsh from `package.json`, so with an off-tag pin they would not run the same code as the image; pin release tags (`dsh-v*`), whose npm version is the same build.
