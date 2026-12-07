# Contributing

Issues and pull requests are welcome.

- **Node 24.** `npm ci`, then `npm test` must pass; run `npm run test:all` (unit, browser and runtime suites) for a change to the server, and `npm run test:image` (needs Docker) for a change to the `Dockerfile`, `entrypoint.sh` or `profile-setup.sh`. Never skip or disable a test to make a change pass: fix the code or the fixture.
- **Follow the contract** in [Write your own mod](docs/write-your-own-mod.md#the-contract): no edits to `@deepseek-ai` files, public seams only, a closed `engines.dsh` range you tested, one self-contained folder per bundle, MIT metadata and a README that starts with "On a dsh of your own".
- **Optional plugins live in their authors' own repositories**, not here. This repository holds Vertex Server (the gate, its core bundles, the Dockerfile and the native apps), the example mod, the index builder, the install files and the documentation.
- **Server changes stay on public seams.** A core bundle is a dsh plugin like any other ([Upstream alignment](docs/upstream-alignment.md#the-contract)); a change to dsh itself goes upstream to `deepseek-ai/deepseek-harness`.
- **Docs with the code.** A change to a setting, a route or a behavior people see updates `docs/server/` in the same pull request; `npm test` checks that every variable the server reads is documented in [Configuration](docs/server/configuration.md).
- **No personal values.** No hostnames, IP addresses, tokens, keys, signing identities or Apple team ids in code, tests, fixtures, screenshots or docs: every address comes from a variable, with no default that points at a real machine. Use `example.org` / `example.com` and the documentation IP ranges (`192.0.2.0/24`...) in tests, and `acme/...` for repositories.
- **Keep row ids stable.** A plugin row's `id` in `cordis.patch.yml` is how profiles know it; renaming one breaks existing installs.
- **Widening `engines.dsh`** needs the tests and a manual check on the new dsh version, as in [Upstream alignment](docs/upstream-alignment.md#taking-a-new-upstream-release).

By contributing you agree that your contribution is licensed under the MIT license of this repository.
