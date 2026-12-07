# Investigation notebooks

> **On a dsh of your own.** Needs nothing else. Install it with `@vertex-harness/rea-reverse-engineer`, whose sessions it starts and whose REA results it records.

A private, per-person evidence notebook for each analysis chat. The Investigations
page starts a Reverse Engineer session, opens existing chats, records sourced
observations and inferences, tracks unknowns and the evidence needed to resolve
them, compares revisions, and exports the complete notebook as JSON.

`@vertex-harness/rea-reverse-engineer/isolated` automatically retains each REA tool result
here. The user can attach claims to `evidence:<id>`, `session:<id>`, `file:<path>`
references or HTTP sources. A claim that cites a local evidence ID must reference
that notebook's own evidence. Unknowns require a resolution source. Claims and
unknowns are separate from raw observations; the UI never promotes a tool result
to a conclusion automatically.

## Persistence and limits

`$DSH_HOME/investigation-lab/notebooks.json` is atomically written with 0600 file
permissions in a 0700 directory. Store instances share a process-wide write queue,
including different retained preset revisions. Every edit checks the displayed
revision and rejects stale writes with 409.

The store retains at most 200 notebooks, 500 evidence records per notebook, 500
claims and unknowns, and 20 revision snapshots. Total storage is capped at 16 MiB.
A tool result larger than 250,000 characters retains a bounded preview, the full
result hash, and an explicit truncation marker. REA itself remains the source of
full retained analysis: export its evidence bundle before closing its worker.
Evidence records retain argument hashes, not raw tool arguments. Notebook export
contains the retained tool outputs; it stays within the signed-in person's scope.
The page offers explicit deletion after export.

## API

Every route is registered with dsh's authenticated connection service:

- `GET /api/investigation-lab/state`: notebook summaries and unresolved-question
  attention items. `?id=<notebook>` additionally returns that notebook with
  revision history and evidence metadata.
- `GET /api/investigation-lab/evidence?id=&evidence=`: one retained tool result.
- `GET /api/investigation-lab/export?id=`: downloadable JSON with retained evidence.
- `POST /api/investigation-lab/act`: `create`, `rename`, `claim.add`, `claim.remove`,
  `unknown.add`, `unknown.resolve`, or `delete`. Existing notebooks require `id`
  and `expectedRevision`; create requires `sessionId` and `title`.

Attention items have `{id,kind:'unknown',title,message,sessionId,notebookId,revision}`
so the workbench can link directly to the owning chat and show the unresolved
question without interpreting analysis as fact.

## Tests

```sh
node --test reverse-engineer/isolated.test.mjs
STEEL_TEST_NODE_PATH=/path/to/node_modules node investigation-lab/client.test.mjs
```

The Chromium test renders the actual React page against the actual route handlers
and verifies sourced claims, unknown resolution, evidence inspection, historical
comparison, and export. It needs esbuild, React, React DOM, puppeteer-core and
Chromium; `CHROME_BIN` overrides `/usr/bin/chromium`.
