// The door from a person's dsh to a plugin's own program.
//
// A program (gate/services.mjs) listens on a unix socket no dsh can open. A plugin whose tools, running
// in a person's dsh, must reach it declares a "door" in its block (gate/declared-gate.mjs), and the
// gate stands in between: ONE loopback listener for the doors of all plugins, on a port the system
// chooses, as the compute broker keeps its own (gate/compute.mjs).
//
//   http://127.0.0.1:<port>/<plugin id>/<path>
//
// The first segment says whose door it is; what is behind it is that plugin's part to check (the key
// of the dsh, the path, the method, the size) and to pass on with the gate's word. Here only: never
// a page of a browser (a request with an Origin is not answered), a door that exists, and every
// answer in JSON. Nothing listens until a block with a door runs.

import http from 'node:http'

const DOOR = /^\/([a-z0-9][a-z0-9-]{0,39})(\/[^?#]*)?(\?[^#]*)?$/

/**
 * The doors of the plugins' programs. `add(id, handle)` opens the door of a plugin:
 * `handle(req, res, {rest, search})` answers what is asked behind `/<id>`, `rest` being the path
 * there as written ("/" for none) and `search` its query. `remove(id)` closes it. `open()` starts
 * listening (a promise; asked again, the same one) and `url(id)` is the address a dsh is given for
 * a door, or null while nothing listens. `close()` ends it all.
 */
export function createDoors({ log = () => {}, host = '127.0.0.1', port = 0 } = {}) {
  const doors = new Map()
  let server = null
  let opening = null
  let base = null

  const reply = (res, status, body) => {
    if (res.headersSent) return void res.destroy()
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  async function answer(req, res) {
    const at = DOOR.exec(String(req.url ?? ''))
    const handle = at ? doors.get(at[1]) : null
    // Never a page of a browser, and nothing but the doors that are open: the same answer for both.
    if (req.headers.origin !== undefined || !handle) return reply(res, 404, { error: 'not found' })
    try {
      await handle(req, res, { rest: at[2] ?? '/', search: at[3] ?? '' })
    } catch (e) {
      log(`door ${at[1]}: ${e?.stack || e?.message || e}`)
      reply(res, 500, { error: 'The harness could not answer.' })
    }
  }

  function open() {
    if (opening) return opening
    opening = new Promise((resolve, reject) => {
      const made = http.createServer((req, res) => { answer(req, res) })
      // A call is sent whole and soon: a dsh that stalls holds nothing of the gate's.
      made.headersTimeout = 10_000
      made.requestTimeout = 30_000
      made.keepAliveTimeout = 5_000
      made.maxHeadersCount = 40
      made.once('error', reject)
      made.listen(port, host, () => {
        made.off('error', reject)
        made.on('error', (e) => log(`doors: ${e.message}`))
        made.unref()
        server = made
        base = `http://${host}:${made.address().port}`
        resolve(base)
      })
    })
    // A port that could not be had is asked for again the next time.
    opening.catch((e) => { log(`doors: the loopback listener could not be opened: ${e.message}`); opening = null })
    return opening
  }

  return {
    open,
    add(id, handle) { doors.set(id, handle) },
    remove(id) { doors.delete(id) },
    url: (id) => (base ? `${base}/${id}` : null),
    ids: () => [...doors.keys()],
    close() {
      const made = server
      server = null
      base = null
      opening = null
      doors.clear()
      if (!made) return Promise.resolve()
      return new Promise((resolve) => { made.close(() => resolve()); made.closeAllConnections() })
    },
  }
}
