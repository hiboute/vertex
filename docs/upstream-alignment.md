# Upstream alignment

How Vertex stays a thin layer on top of DeepSeek Harness (dsh), so that taking a new upstream release is a version change and not a merge.

## The three layers

1. **DeepSeek Harness, unmodified.** The `@deepseek-ai/*` packages, as upstream publishes them on npm (or built from upstream's source with upstream's own build and release scripts). Vertex changes none of their files.
2. **Vertex plugins.** Everything Vertex adds to dsh is a standard dsh plugin: a package with a `cordis.patch.yml` row (or a `cordis.yml` entry), loaded by dsh through its documented extension points. The shareable ones are in this repository ([`plugins/`](../plugins/README.md)); Vertex Server also carries core bundles of its own (automations, environments, project threads, voice...) built the same way.
3. **Vertex Server.** The Docker image `ghcr.io/hiboute/vertex-harness`: the unmodified dsh, the gate (sign-in, one dsh per person, the Plugins page) and the plugins, wired together at start. Its source is in a separate repository, private for now ([Image availability](server/README.md#image-availability)).

## The contract

These rules hold for every Vertex plugin, in this repository and in the server. They are also what [Write your own mod](write-your-own-mod.md) asks of yours.

- **No edits to `@deepseek-ai` files.** Nothing in a build, at start or at run time writes into an installed `@deepseek-ai/*` package. A change Vertex needs in dsh itself goes upstream as a pull request to `deepseek-ai/deepseek-harness`. The server image measures this: right after installing dsh it records a sha256 of every file under the installed `@deepseek-ai/` folder, and one of the last build steps hashes the tree again and lists every file that changed.
- **Public seams only.** Vertex code uses what dsh documents for plugins: `cordis.yml` entries and patch rows, services (`ctx.tools`, `ctx.connection`...), client plugin slots, preset and profile files. It does not import a package's internal files or depend on minified code staying the same.
- **`engines.dsh` on every plugin.** Each plugin's `package.json` declares the dsh versions it was tested with in `engines.dsh`, so a version change shows at once which plugins have not been checked against it. The range is closed (`>=0.2.2-rc.5 <0.2.3-beta.0` today). Peer ranges on `@deepseek-ai/dsh-*` packages use the same range.
- **Every bundle is an installable package.** A bundle folder holds every file its code loads, with `license`, `repository` and the `dsh-plugin` keyword, a README and a LICENSE. It does not import files outside its folder: shared code goes in a package of its own (the kit, [`packages/kit`](../packages/kit)) taken as a dependency.

## Taking a new upstream release

1. Upstream tags a release (`dsh-v*`) and publishes `@deepseek-ai/dsh` on npm. Pin release versions, not a moving branch: upstream merges many changes a day and records breaking changes in every prerelease (`docs/upgrade-guide/` upstream).
2. Run this repository's tests against it: set `@deepseek-ai/dsh` in the root `package.json` `devDependencies` to the new version, `npm install`, `npm test` and `npm run test:browser`.
3. Read upstream's upgrade guides between the old and new versions, and fix whatever plugin they break.
4. Install the plugins into that dsh ([Plugins without the server](plugins-only.md)) and open each one.
5. Widen `engines.dsh` (and the peer ranges) of the bundles that pass, then let the `index` workflow republish the index.

Vertex Server does the same for its own image: a nightly check moves the pinned dsh to the newest release, runs every test suite against it, and proposes the change when they pass ([Upgrading](server/upgrading.md#deepseek-base-bumps)).
