// Public door for shared artifacts (artifacts/ bundle), as the Claude app's share links. (gate/shares.mjs is
// another thing: reviewed text snapshots at /__harness/s/, made here in the gate.)
//
//   GET /s/<login>/<token>
//
// Answered before any sign-in, like /__hooks/: the person who opens a shared link has no
// harness account. The gate does not judge the token; it asks that person's dsh at
// /api/artifacts/shared?token=<token>, which answers the artifact's newest version in a
// CSP sandbox (no harness origin, no connectors) or 404. Unknown people, bad and revoked
// tokens all answer the same 404, so the door does not tell anyone what exists. Only the
// headers of the page itself are passed back.

const PATH = /^\/s\/([a-z0-9-]{1,39})\/([A-Za-z0-9_-]{32,64})\/?$/i
const PASS = ['content-type', 'content-security-policy', 'content-disposition', 'referrer-policy', 'x-robots-tag']

export const matches = (pathname) => PATH.test(pathname)

const notFound = (res) => {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end('This link does not exist or was turned off by its owner.\n')
}

/**
 * Answer one shared-link request.
 * @param req, res - the public request.
 * @param deps - { getUser(login), ensureDsh(u), dshRequest(dsh, request), log }.
 */
export async function handle(req, res, { getUser, ensureDsh, dshRequest, log }) {
  const url = new URL(req.url, 'http://x')
  const m = PATH.exec(url.pathname)
  if (!m) return notFound(res)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain' })
    return res.end('GET only\n')
  }
  const u = getUser(m[1])
  if (!u) return notFound(res)
  let dsh
  try {
    dsh = await ensureDsh(u)
  } catch (e) {
    log(`shared link for @${u.login}: ${e.message}`)
    res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '10' })
    return res.end('Starting, retry in a few seconds.\n')
  }
  try {
    const out = await dshRequest(dsh, { method: 'GET', path: `/api/artifacts/shared?token=${encodeURIComponent(m[2])}` })
    if (out.status !== 200) return notFound(res)
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
    for (const k of PASS) if (out.headers[k] !== undefined) headers[k] = out.headers[k]
    // A page always keeps its sandbox: a dsh that sent none gets the strictest one.
    if (!headers['content-security-policy']) headers['content-security-policy'] = "sandbox; default-src 'none'; frame-ancestors 'none'"
    res.writeHead(200, headers)
    res.end(req.method === 'HEAD' ? undefined : out.body)
  } catch (e) {
    log(`shared link for @${u.login}: ${e.message}`)
    res.writeHead(502, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
    res.end('The page could not be read.\n')
  }
}
