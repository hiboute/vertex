# Nod page

> **On a dsh of your own.** Needs a Nod instance of your own: set `NOD_URL`, `NOD_AUTH_TOKEN` and `NOD_PUBLIC_HOST` before starting dsh. Until they are set, the Nod row opens a page that lists them.

A page of the harness for [Nod](https://github.com/n8n-io/nod), n8n's personal
agent with its own computer, self-hosted. On Vertex Server, admins only.

- The conversation with Nod and a box to write to it.
- What waits on you (Nod's approvals: pay, send, delete), answered in place.
- Nod's cards drawn as Nod draws them (lists, facts, comparisons, charts, schedules, bookings, drafts, flights, seats, maps, pictures), its questions' choices and its files.
- Nod's computer: the last picture of its browser, every 4 s while it works.
- Its open tasks and its schedules.
- Open Nod: Nod's own app, for its Apps, Vault, Memory and Settings.

## How it reaches Nod

`index.js` (the Host half, in the dsh) calls Nod's API at `NOD_URL`, with `Host: NOD_PUBLIC_HOST` (Nod refuses any other host), no
`Origin`, and `Authorization: Bearer NOD_AUTH_TOKEN`. The browser only talks
to `/api/nod/*` and never sees the token.

| Variable | What |
| --- | --- |
| `NOD_URL` | Nod's server as the dsh reaches it, e.g. `http://nod-server:4310` |
| `NOD_PUBLIC_HOST` | the host Nod answers for, e.g. `nod.example.org` |
| `NOD_AUTH_TOKEN` | Nod's access token (`NODENV_AUTH_TOKEN` in Nod's own settings) |

Without `NOD_URL` or `NOD_AUTH_TOKEN` the page does not show.

Nod is a research preview whose API changes often: the page uses only
`/api/state`, `/api/messages`, `/api/schedules`, `/api/tasks`,
`/api/thread/stop` and `/api/browser/screen`, checked against Nod e37c562d.
