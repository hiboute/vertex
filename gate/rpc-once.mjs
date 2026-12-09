/**
 * dsh's plugin management calls (`POST /api/pluginManager/<method>`, body `{type: 'client-request', rpcId, ...}`) run
 * once per rpcId. The page makes a fresh rpcId for every call, so a second request with the same rpcId is the same call
 * sent again by something on the way (the browser or Cloudflare repeating a POST whose answer it lost), never a new one.
 *
 * Seen 9 Dec 2026 on vertex.robiche.fr: an update of a plugin (remove 1.2.0, install 1.2.1, 10 s) reached the gate a
 * second time 2.5 s after it had been answered. dsh ran the copy too, refused it ("1.2.1 is not a version newer than the
 * installed 1.2.1"), and that refusal is what the page showed, as if the update had failed and the plugin was gone.
 *
 * Here the first request with an rpcId goes to dsh; a copy that arrives while it runs, or within `keepMs` after, gets the
 * very answer of the first (status, headers, body) and dsh does not see it. A body without an rpcId goes through as is.
 */

/** The dsh calls answered once per rpcId. */
export const PREFIX = '/api/pluginManager/';
/** The largest body read: a management call names a package, it carries no file. */
export const MAX_BODY = 1024 * 1024;

/**
 * @param {{keepMs?: number, maxBody?: number, now?: () => number, log?: (...a: unknown[]) => void}} [options]
 *   keepMs: how long an answer stays to answer copies (10 min). log: told about each copy answered here.
 */
export function createRpcOnce({ keepMs = 10 * 60_000, maxBody = MAX_BODY, now = Date.now, log = () => {} } = {}) {
  /** `<owner>\0<rpcId>` -> {at, answer: Promise<{status, statusMessage, headers, body}>} */
  const seen = new Map();

  function prune() {
    const before = now() - keepMs;
    for (const [key, entry] of seen) if (entry.done && entry.at < before) seen.delete(key);
  }

  /** Whether this request is one of the calls answered once. */
  function applies(req, url) {
    return req.method === 'POST' && url.pathname.startsWith(PREFIX);
  }

  /**
   * Answer a management call once for its rpcId.
   * @param req the request, body not read yet.
   * @param res its response.
   * @param {string} owner whose dsh it goes to (a person's login): rpcIds are kept apart per person.
   * @param {(body: Buffer) => Promise<{status: number, statusMessage?: string, headers: object, body: Buffer}>} forward
   *   sends the body to dsh and resolves with its whole answer; rejects when dsh could not be asked.
   */
  async function handle(req, res, owner, forward) {
    prune();
    const body = await readBody(req, maxBody);
    if (body === null) return write(res, { status: 413, headers: { 'content-type': 'text/plain' }, body: Buffer.from('request too large\n') });
    const id = rpcIdOf(body);
    if (id === null) return write(res, await forward(body));
    const key = `${owner}\0${id}`;
    const known = seen.get(key);
    if (known) {
      log(`${req.url}: the same call (rpcId ${id}) came again; answered with the first answer, not run twice`);
      return write(res, await known.answer);
    }
    const entry = { at: now(), done: false, answer: forward(body) };
    seen.set(key, entry);
    let answer;
    try {
      answer = await entry.answer;
    } catch (e) {
      // dsh was not reached: a copy may try again.
      seen.delete(key);
      throw e;
    }
    entry.done = true;
    entry.at = now();
    return write(res, answer);
  }

  return { applies, handle, size: () => seen.size };
}

/** The rpcId of a client-request body, or null when it has none. */
export function rpcIdOf(body) {
  let value;
  try { value = JSON.parse(body.toString('utf8')); } catch { return null; }
  const id = value?.rpcId;
  return typeof id === 'string' && id !== '' && id.length <= 200 ? id : null;
}

/** The whole body, or null past `max` bytes. */
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > max) { over = true; chunks.length = 0; } else if (!over) chunks.push(Buffer.from(chunk));
    });
    req.once('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.once('error', reject);
    req.resume();
  });
}

function write(res, { status, statusMessage, headers, body }) {
  if (res.destroyed) return;
  const out = { ...headers };
  delete out['transfer-encoding'];
  delete out.connection;
  delete out['keep-alive'];
  out['content-length'] = String(body.length);
  if (statusMessage) res.writeHead(status, statusMessage, out);
  else res.writeHead(status, out);
  res.end(body);
}
