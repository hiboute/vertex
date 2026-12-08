/** The gate's preview door (/__preview): root-only preview capabilities keep opaque iframe assets independent of login cookies. It forwards to /api/runtime-tools/preview in the person's dsh, which only the runners plugin (hiboute/vertex-plugins) answers: without it the door answers that dsh's 404. */
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PREFIX = '/__preview/';
const SAFE = /^\/__preview\/([a-zA-Z0-9_-]{1,100})(?:~([a-zA-Z0-9_-]{43}))?(\/.*)?$/;
const publicHeaders = ['content-type', 'content-disposition', 'cache-control', 'content-security-policy', 'x-content-type-options', 'referrer-policy', 'location', 'access-control-allow-origin', 'access-control-allow-credentials'];
const failure = (res, code, text) => { res.writeHead(code, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(text); return true; };
const generation = (dsh) => typeof dsh?.generation === 'string' || typeof dsh?.generation === 'number' ? String(dsh.generation) : null;

export function createRuntimeGate({ cookieForDsh = (value) => value, resolveDshForUser, signRequest = null, fetchImpl = fetch, now = Date.now, ttlMs = 30 * 60_000 } = {}) {
  // The gate's gate-auth signature (gate/gate-auth.mjs signForward) when that dsh's bundle is active; fetch sends Host as the target's.
  const signed = async (dsh, method, target, headers) => {
    if (!signRequest) return null;
    const all = { ...headers, host: target.host };
    if (!(await signRequest(dsh, { method, url: target.pathname + target.search }, all))) return null;
    delete all.host;
    return all;
  };
  const capabilities = new Map();
  const cleanup = () => { for (const [token, record] of capabilities) if (record.expiresAt <= now()) capabilities.delete(token); };
  const proxy = async (req, res, record, dsh, match, url) => {
    if (!['GET', 'HEAD', 'POST', 'OPTIONS'].includes(req.method)) return failure(res, 405, 'Method not allowed.');
    if (['POST', 'OPTIONS'].includes(req.method) && req.headers.origin !== record.origin && req.headers.origin !== 'null') return failure(res, 403, 'Use the isolated preview.');
    if (req.method === 'OPTIONS') {
      const requested = String(req.headers['access-control-request-headers'] ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
      if (requested.some((name) => !['content-type', 'accept'].includes(name))) return failure(res, 403, 'Preview request headers are not allowed.');
      res.writeHead(204, { 'access-control-allow-origin': 'null', 'access-control-allow-credentials': 'true', 'access-control-allow-methods': 'GET, HEAD, POST', 'access-control-allow-headers': 'Content-Type, Accept', 'cache-control': 'no-store' }); res.end(); return true;
    }
    const target = new URL(`http://127.0.0.1:${dsh.port}/api/runtime-tools/preview`);
    target.searchParams.set('id', record.previewId);
    target.searchParams.set('path', `${match[3] || '/'}${url.search}`);
    target.searchParams.set('base', `${PREFIX}${record.previewId}~${match[2]}/`);
    target.searchParams.set('origin', record.origin);
    let headers = record.cookie ? { cookie: record.cookie } : {};
    for (const name of ['content-type', 'accept', 'accept-language']) if (req.headers[name]) headers[name] = req.headers[name];
    headers = (await signed(dsh, req.method, target, headers)) ?? headers;
    let body;
    if (req.method === 'POST') {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) return failure(res, 413, 'Body too large.'); chunks.push(chunk); }
      body = Buffer.concat(chunks);
    }
    try {
      const response = await fetchImpl(target, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
      if (response.headers.get('x-vertex-preview-missing') === '1') capabilities.delete(match[2]);
      const outgoing = {};
      for (const name of publicHeaders) if (response.headers.has(name)) outgoing[name] = response.headers.get(name);
      res.writeHead(response.status, outgoing);
      if (response.body && req.method !== 'HEAD') await pipeline(Readable.fromWeb(response.body), res); else res.end();
    } catch { if (!res.headersSent) return failure(res, 502, 'Preview is unavailable.'); res.destroy(); }
    return true;
  };
  return {
    /** Call before normal login. A bearer can reach only its one live preview. */
    async handleCapability(req, res) {
      const url = new URL(req.url, 'http://preview.invalid');
      const match = SAFE.exec(url.pathname);
      if (!url.pathname.startsWith(PREFIX) || !url.pathname.includes('~')) return false;
      if (!match?.[2]) return failure(res, 404, 'No such preview capability.');
      cleanup();
      const record = capabilities.get(match[2]);
      if (!record || record.previewId !== match[1]) return failure(res, 404, 'Preview link expired. Reopen it from the harness.');
      let dsh;
      try { dsh = await resolveDshForUser?.(record.user); } catch { /* revoked or unavailable */ }
      if (!dsh || !generation(dsh) || generation(dsh) !== record.generation) { capabilities.delete(match[2]); return failure(res, 404, 'Preview owner or runtime changed. Reopen it from the harness.'); }
      return proxy(req, res, record, dsh, match, url);
    },
    /** Call after native login and dsh resolution for the first navigation. */
    async handle(req, res, { user, dsh, origin }) {
      const url = new URL(req.url, origin || 'http://localhost');
      if (!url.pathname.startsWith(PREFIX)) return false;
      const match = SAFE.exec(url.pathname);
      if (!user || !dsh || !match || match[2]) return failure(res, 404, 'No such preview.');
      if (!['GET', 'HEAD'].includes(req.method)) return failure(res, 405, 'Open the preview before sending requests.');
      if (typeof resolveDshForUser !== 'function' || !generation(dsh)) return failure(res, 503, 'Preview process identity is not configured.');
      const cookie = cookieForDsh(req.headers.cookie || '');
      const owner = { id: user.id, uid: user.uid, login: user.login };
      const check = new URL(`http://127.0.0.1:${dsh.port}/api/runtime-tools/preview`);
      check.searchParams.set('id', match[1]); check.searchParams.set('path', '/');
      const checkHeaders = (await signed(dsh, 'HEAD', check, cookie ? { cookie } : {})) ?? (cookie ? { cookie } : null);
      if (!checkHeaders) return failure(res, 401, 'Open the preview from a signed-in harness session.');
      try {
        const response = await fetchImpl(check, { method: 'HEAD', headers: checkHeaders, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
        await response.body?.cancel();
        if (!response.ok) return failure(res, response.status, 'Preview is not available in this session.');
      } catch { return failure(res, 502, 'Preview is unavailable.'); }
      cleanup();
      if (capabilities.size >= 200) return failure(res, 429, 'Too many active preview links. Wait for an older link to expire.');
      const token = randomBytes(32).toString('base64url');
      capabilities.set(token, { user: owner, previewId: match[1], origin, cookie, generation: generation(dsh), expiresAt: now() + ttlMs });
      res.writeHead(302, { location: `${PREFIX}${match[1]}~${token}${match[3] || '/'}${url.search}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(); return true;
    },
    dispose() { capabilities.clear(); },
  };
}
