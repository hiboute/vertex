# Project work roadmap

Each row is a usable first release with its own API, interface, and regression coverage. The limitations below define what this release does; they must remain visible when these features are expanded.

| Feature | Implementation |
| --- | --- |
| Missions with verifiable completion | `missions` (a plugin of the plugin catalog, not in this repository) |
| Project memory with provenance and expiry | `project-memory` (the projects plugin of hiboute/vertex-plugins, not in this repository) |
| Promote successful sessions into versioned workflows | `missions` (a plugin of the plugin catalog, not in this repository) |
| Unified attention inbox for agent work | `workbench` (a plugin of hiboute/vertex-plugins, not in this repository) |
| Shared Spark-aware inference scheduling | `compute-lab` (a plugin of the plugin catalog, not in this repository) |
| Evaluate models and presets on representative real tasks | `compute-lab` (a plugin of the plugin catalog, not in this repository) |
| Execute sessions on configured remote machines | `runtime-tools` (the runners plugin of hiboute/vertex-plugins, not in this repository) |
| Enforce per-session capability profiles | `capability-profiles` (the projects plugin of hiboute/vertex-plugins, not in this repository) |
| Discover connector tools on demand | `capability-profiles` (the projects plugin of hiboute/vertex-plugins, not in this repository) |
| Check environment and connector readiness before work | `runtime-tools` (the runners plugin of hiboute/vertex-plugins, not in this repository) |
| Recover interrupted and uncertain automation runs | `missions` (a plugin of the plugin catalog, not in this repository) |
| Versioned artifact library across sessions | `project-memory` (the projects plugin of hiboute/vertex-plugins, not in this repository) |
| Inspect the context used for agent work | `workbench` (a plugin of hiboute/vertex-plugins, not in this repository) |
| Turn browser annotations into executable assertions | `investigation-lab` (a plugin of the plugin catalog, not in this repository) |
| Turn human browser demonstrations into procedures | `investigation-lab` (a plugin of the plugin catalog, not in this repository) |
| Compare bounded implementation approaches | `compute-lab` (a plugin of the plugin catalog, not in this repository) |
| Coordinate changes across repositories | `missions` (a plugin of the plugin catalog, not in this repository) |
| Run previews from task worktrees | `runtime-tools` (the runners plugin of hiboute/vertex-plugins, not in this repository) |
| Create evidence-linked incident workspaces | `missions` (a plugin of the plugin catalog, not in this repository) |
| Propose infrastructure drift reconciliation | `missions` (a plugin of the plugin catalog, not in this repository) |
| Isolate reverse-engineering investigations and evidence | `investigation-lab` (a plugin of the plugin catalog, not in this repository) |
| Capture tasks from phone-sized clients | `workbench` (a plugin of hiboute/vertex-plugins, not in this repository) |
| Share selected work in project rooms | `workbench` (a plugin of hiboute/vertex-plugins, not in this repository) |
| Export and import portable task packages | `project-memory` (the projects plugin of hiboute/vertex-plugins, not in this repository) |
| Maintain living project briefs | `project-memory` (the projects plugin of hiboute/vertex-plugins, not in this repository) |

## How the pieces connect

Missions own objectives, linked sessions, ordered steps, acceptance evidence, and recovery. Existing automations can launch versioned workflows. A completed model turn is distinct from a verified outcome. Dependent steps reuse the authoritative working directory; required checks with unknown results block dependent work. Recovery cannot release a mission while a prior attempt remains active.

Project knowledge retains accepted, cited decisions and immutable artifact versions. Imported memory starts as proposed. The workbench collects attention items, captures new tasks, inspects recorded context, and shares deliberately selected snapshots through gate-owned rooms. Personal data remains in each user's existing Linux account.

Capability profiles bind immutable permission snapshots before the first turn. A monotonic tool guard enforces exact grants, including nested and scoped dispatch. On-demand discovery changes catalog visibility without granting access. Remote execution uses explicit session-bound tools and blocks accidental local execution.

The gate owns the cross-user inference broker, room ACLs, Steel human credentials, and short-lived preview capabilities. Each dsh process gets only its own scheduling token. Root credentials never enter preview documents or agent environments. Preview capabilities are scoped to a user, preview, process generation, and expiry; they are revalidated before serving assets.

## Release scope and configuration

- SSH execution requires an explicitly configured destination, account and verified host key. No production machines are enrolled by installation. Remote Git acceptance checks are reported as unknown until a remote Git verifier is added.
- Remote files and commands are available through dedicated tools. A remote-bound session cannot silently execute ordinary local shell/filesystem tools. The remote account's OS permissions remain the execution boundary.
- Preview frames have an opaque origin. Application login storage, service workers, and WebSocket hot reload are unavailable. The gateway supports scoped assets and requests without exposing Vertex cookies.
- The scheduler uses a configured shared capacity and priority/aging. Live model identity is an observation; automatic GPU-utilization tuning and immutable model-route reservations are future work.
- Evaluation replay compares model outputs and captured instruction snapshots with inert tool observations. It does not replay live tools. Branch experiments execute explicitly supplied patches and commands in disposable Git worktrees; worktrees are not OS/network sandboxes.
- Mobile capture is implemented in the responsive web UI with an authenticated API. Existing native-client branches are preserved; native platform-specific integrations are not changed here.
- Shared rooms contain reviewed snapshots and references. They do not grant access to another user's filesystem or automatically copy full transcripts.
- Context inspection reports recorded context and measured/available metadata. Unknown future prompt contents or token counts remain explicit.
- Full native REA engines require their normal installed dependencies. Session isolation is tested with real MCP subprocesses, and workers start lazily.
- Browser learning requires the compatible Steel procedures/ownership API from the existing integration. The generated procedures are tested against the real Steel workflow service when STEEL_SOURCE_ROOT is supplied.

## Development checks

Use Node 24.9 or newer:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npx playwright install --with-deps chromium
npm run test:all
```

The test runner supplies the shared dependency paths and selects system Chromium when available, otherwise the Playwright installation. `test:all` runs service/unit tests, Chromium feature workflows, actual pinned dsh host tests, and a real-cookie preview-gateway regression. No production credentials are required. The pinned-host test fixture is excluded from the deployment bundle manifest.

Optional external Steel verification:

```sh
STEEL_SOURCE_ROOT=/path/to/compatible/installed/steel-browser npm run test:steel-contract
```

See the Steel browser plugin (plugin catalog) for the verified upstream revision and dependencies. This external check is reported separately when its source checkout is unavailable.

## Deployment wiring

`roadmap-bundles.json` is the list of shipped additions (compute-queue, vertex-onboarding, the first-run "Choose your plugins" window, vertex-look, the look of the Web UI, and vertex-updates, the Updates tab of the Plugins page with Update all; the others, runtime-tools and environments included, are plugins of hiboute/vertex-plugins each person installs; the gate keeps the preview door, gate/preview.mjs). `install-roadmap.mjs` links those bundles into each web profile while preserving user settings, and takes out of the profile a link to a folder the image no longer ships. The Docker image copies them; `profile-setup.sh` installs them before dsh starts. Existing gate users, data paths, volume names, and production deployment names remain unchanged.

New state lives under each user's DSH_HOME. Shared rooms and scheduler state live under the root-only authentication directory. Account removal revokes scheduling credentials and preview access. Production rollout follows the existing repository deployment process; the implementation PR does not itself deploy.
