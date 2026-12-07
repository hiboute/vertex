# spark-console: the Sparks panel

> **On a dsh of your own.** Needs a Spark Console in front of your DGX Sparks: set `SPARK_CONSOLE_URL` and `SPARK_CONSOLE_TOKEN` before starting dsh. There is no default address: until they are set, the Sparks row opens a page that lists them.

A DeepSeek Harness plugin that puts the two DGX Sparks in the left sidebar:
**Sparks** sits next to Plugins and Automation tasks and opens a full page,
built on the Spark Console, a small control service in front of the Sparks
(not published yet: until it is, this panel is useful only with a console of your own).

The page is a **model hub** (since 1.1.0), in three tabs, with both Sparks as
live chips in its header (what each serves, memory, output rate) and a chip
for the jobs running:

- **Discover**: models on Hugging Face, searched and sorted (trending, most
  liked, most downloaded, newest, recently updated) and filtered by task. Each
  row says whether the model fits one Spark, needs both or is too big for the
  pair (weights plus a fifth, against 90 % of a Spark's memory). The detail
  pane shows its tags, a version picker (one per quant for a GGUF repo, split
  files grouped, the vision projector added; the whole repo otherwise) with
  its size, where to put it (one Spark, or one then a copy to the other) and
  **Download**, the stats and the model card. The download runs on the Sparks
  through the console, at its 80 MB/s cap; its progress shows in the model's
  row and in the detail pane, with Log and Cancel.
- **On Device**: the models on the Sparks' disks (the console's library):
  where each one is, whether it serves, when it was last used, the recipes
  that use it with their Start buttons, Load with the console defaults, and per
  Spark Verify, Copy here and **Delete**. Delete asks for the model's name to
  be typed, and the console refuses it while the model is in use: it is always
  the admin's to press.
- **Sparks & activity**: the card per Spark (slot, route, engine, memory, GPU,
  throughput, Switch model and Stop), Activity with Log, Cancel and Clear, and
  every recipe with its Start buttons.

Reboots, container actions and recipe editing stay on the console (**Open
console**).

## How it reaches the console

The browser only talks to the harness. The Host half calls the console server
side:

| Route (behind dsh's own authentication) | Console call |
| --- | --- |
| `GET /api/spark-console/state` | `GET /api/cluster` + `GET /api/control`, reduced (cached 2.5 s) |
| `POST /api/spark-console/act` `{ action, … }` | `POST /api/control`, only the actions in `ACTIONS` (index.js) and their own fields |
| `GET /api/spark-console/log?job=` | `POST /api/control` `job_log` |
| `GET /api/spark-console/library` | `GET /api/library`, reduced (cached 10 s, `?fresh=1` skips it) |
| `GET /api/spark-console/hub/search?q=&sort=&task=` | none: Hugging Face `GET /api/models`, cached 5 min |
| `GET /api/spark-console/hub/model?repo=` | none: Hugging Face model info and README, cached 5 min |

The act route also passes `download` (`repo`, `revision`, `node`, `label`,
and the lists `include` and `copy_to`), `copy`, `verify` and `library_delete`
(which carries the typed `confirm`). Hugging Face is read from the harness
without a token, metadata only; the weights are fetched by the Sparks.

Environment:

- `SPARK_CONSOLE_URL`: the console's address, with no default. Without it, a dsh of one's own shows a page that asks for
  the variables, and Vertex shows nothing. When Cloudflare Access guards the
  console, it must let the dsh's host through; otherwise the panel says "Cloudflare Access did not let the harness through".
- `SPARK_CONSOLE_TOKEN`: the console's control token (`SWITCH_TOKEN`).
  Every change needs it; without it the panel is read only. It never reaches
  the browser.
- `SPARK_CONSOLE_ACCESS_ID` / `SPARK_CONSOLE_ACCESS_SECRET`: optional, an
  Access service token sent as `CF-Access-Client-Id/Secret`, for when the
  route moves to one.
On Vertex Server, admins only: the server passes the `SPARK_CONSOLE_*` variables
to admins' dsh only (HARNESS_ADMINS and anyone promoted on the People page).
A member's dsh has no `SPARK_CONSOLE_URL`, so the Host half registers only
`GET /api/spark-console/enabled` (`{ enabled: false }`) and the Client half
shows no Sparks row.

## Wiring

Install it like any dsh plugin (`dsh plugin --profile web add`, see
`docs/plugins-only.md` at the root of this repository); `cordis.patch.yml`
inserts the plugin row. The Client half registers a
`sidebar.panellist` row and the `main` page with the same key.

## Test

`node plugins/sparks/spark-console/test.mjs` (Node 24): the Host half against a stub console on loopback.
