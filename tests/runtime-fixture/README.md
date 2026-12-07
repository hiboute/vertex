This bundle is only linked by `tests/roadmap-runtime.test.mjs` into a disposable
dsh profile. It requires `VERTEX_RUNTIME_TEST=1`, a temporary workspace, and the
pinned dependency directory. It must never appear in `roadmap-bundles.json` or a
production profile: it exposes authenticated test probes for tool dispatch and
registers a deterministic local model. No external model request is made.

Run from the repository after installing the pinned dsh and Playwright:

```sh
VERTEX_TEST_MODULES=/path/to/node_modules node --test tests/roadmap-runtime.test.mjs
```

`VERTEX_TEST_ROOT` optionally selects the integrated repository. During parallel
development, `VERTEX_TEST_BUNDLE_ROOTS` may be a JSON object mapping bundle
directory names to absolute directories. `CHROMIUM_PATH` defaults to
`/usr/bin/chromium`. `VERTEX_TEST_SCREENSHOTS` optionally names a directory for
desktop and mobile panel screenshots. Runtime logs are retained only in memory;
login tokens are never printed.
