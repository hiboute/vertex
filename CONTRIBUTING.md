# Contributing

Issues and pull requests are welcome.

- **Node 24.** `npm ci`, then `npm test` (and `npm run test:browser` when you change a client half) must pass.
- **Follow the contract** in [Write your own mod](docs/write-your-own-mod.md#the-contract): no edits to `@deepseek-ai` files, public seams only, a closed `engines.dsh` range you tested, one self-contained folder per bundle, MIT metadata and a README that starts with "On a dsh of your own".
- **A new plugin** goes in `plugins/<plugin>/<bundle>/` with its tests, and a row in `SHARED` of [`scripts/build-index.mjs`](scripts/build-index.mjs) so it shows in the index.
- **No personal values.** No hostnames, tokens or keys in code, tests or docs: every address comes from a variable, with no default that points at a real machine. Use `example.org` in tests.
- **Keep row ids stable.** A plugin row's `id` in `cordis.patch.yml` is how profiles know it; renaming one breaks existing installs.
- **Widening `engines.dsh`** needs the tests and a manual check on the new dsh version, as in [Upstream alignment](docs/upstream-alignment.md#taking-a-new-upstream-release).

By contributing you agree that your contribution is licensed under the MIT license of this repository.
