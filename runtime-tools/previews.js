import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { sshArgs, startOperation } from './runner.js';

export function previewPath(value = '/') {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('/') || value.startsWith('//') || /[\\\x00-\x1f]/.test(value)) throw new Error('Invalid preview path.');
  let decoded;
  try { decoded = decodeURIComponent(value.split('?')[0]); } catch { throw new Error('Invalid preview path encoding.'); }
  if (decoded.split('/').some((part) => part === '..' || part === '.') || /[\\\x00-\x1f]/.test(decoded) || decoded.startsWith('//')) throw new Error('Preview path traversal is not allowed.');
  return value;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export function tunnelArgs(ssh, localPort, remotePort) {
  for (const port of [localPort, remotePort]) if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid tunnel port.');
  const args = sshArgs(ssh), destination = args.pop();
  const clear = args.indexOf('ClearAllForwardings=yes');
  if (clear >= 1) args.splice(clear - 1, 2);
  // OpenSSH uses the first value of an option, so remove the regular operation's
  // ClearAllForwardings=yes before configuring this deliberate single tunnel.
  return [...args, '-o', 'ClearAllForwardings=no', '-o', 'ExitOnForwardFailure=yes', '-N', '-L', `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`, destination];
}

async function boundedBody(response, max = 8 * 1024 * 1024) {
  if (Number(response.headers.get('content-length') ?? 0) > max) throw new Error('Preview response is too large.');
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = []; let size = 0;
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > max) throw new Error('Preview response is too large.'); chunks.push(value); }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

export function createPreviews({ jobs, operation = startOperation, sshCommand = 'ssh', fetchImpl = fetch } = {}) {
  const previews = new Map(), tunnels = new Map();
  const stop = async (id) => {
    const entry = previews.get(id); if (!entry) throw new Error('No such preview.');
    if (entry.status === 'stopped') return entry;
    const tunnel = tunnels.get(id); if (tunnel) { tunnel.kill('SIGTERM'); tunnels.delete(id); }
    if (entry.jobId) await jobs.cancel(entry.jobId).catch(() => {});
    entry.status = 'stopped'; return entry;
  };
  return {
    list: () => [...previews.values()].map(({ targetPort, ...entry }) => entry),
    async start({ runner, sessionId, command, port, env = {}, timeoutMs = 3_600_000 }) {
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Preview port must be 1024–65535.');
      if ([...previews.values()].filter((p) => ['starting', 'ready'].includes(p.status)).length >= 4) throw new Error('Four previews are already running.');
      const id = randomUUID(), basePath = `/__preview/${id}/`;
      const entry = { id, sessionId, command, port, url: basePath, status: 'starting', startedAt: new Date().toISOString() };
      previews.set(id, entry);
      try {
        const check = await operation(runner, { action: 'preflight', tools: ['bash'], port, timeoutMs: 15_000 }).done;
        if (!check.ready) throw new Error(check.checks.filter((c) => c.status === 'failed').map((c) => c.message).join(' '));
        const targetPort = runner.kind === 'ssh' ? await freePort() : port;
        entry.targetPort = targetPort;
        if (runner.kind === 'ssh') {
          const tunnel = spawn(sshCommand, tunnelArgs(runner.ssh, targetPort, port), { stdio: ['ignore', 'ignore', 'pipe'] });
          tunnels.set(id, tunnel);
          let errors = '';
          tunnel.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-1500); });
          tunnel.on('error', (error) => { entry.status = 'failed'; entry.error = error.message; });
          tunnel.on('close', () => { if (entry.status !== 'stopped') { entry.status = 'failed'; entry.error = errors || 'SSH preview tunnel closed.'; } });
        }
        const started = await jobs.start({ runner, sessionId, command, timeoutMs, env: { ...env, PORT: String(port), HOST: '127.0.0.1', VERTEX_PREVIEW_BASE: basePath } });
        entry.jobId = started.job.id;
        void started.done.then((job) => { if (entry.status !== 'stopped') { entry.status = job.status === 'done' ? 'stopped' : 'failed'; entry.error = job.error ?? (job.status !== 'done' ? `Preview command ended: ${job.status}.` : undefined); } const tunnel = tunnels.get(id); tunnel?.kill('SIGTERM'); tunnels.delete(id); });
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline && entry.status === 'starting') {
          try { const response = await fetchImpl(`http://127.0.0.1:${targetPort}/`, { signal: AbortSignal.timeout(700), redirect: 'manual' }); await response.body?.cancel(); entry.status = 'ready'; break; } catch { await new Promise((resolve) => setTimeout(resolve, 200)); }
        }
        if (entry.status !== 'ready') { const error = entry.error ?? 'Preview did not listen on its configured port within 15 seconds. Check its logs.'; await stop(id); entry.status = 'failed'; entry.error = error; }
        const { targetPort: hidden, ...view } = entry; return view;
      } catch (error) { await stop(id); entry.status = 'failed'; entry.error = error.message; throw error; }
    },
    stop,
    async proxy(id, path, request, basePath, publicOrigin) {
      const entry = previews.get(id);
      if (!entry || entry.status !== 'ready') return Response.json({ error: 'Preview is not running.' }, { status: 404, headers: { 'x-vertex-preview-missing': '1' } });
      const publicBase = basePath ?? entry.url;
      if (!new RegExp(`^/__preview/${id}(?:~[a-zA-Z0-9_-]{43})?/$`).test(publicBase)) throw new Error('Invalid preview base.');
      const origin = publicOrigin ?? new URL(request.url).origin;
      const parsedOrigin = new URL(origin);
      if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== origin) throw new Error('Invalid preview origin.');
      const policyBase = `${origin}${publicBase}`;
      const safePath = previewPath(path);
      if (!['GET', 'HEAD', 'POST'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
      const headers = new Headers();
      for (const name of ['accept', 'accept-language', 'content-type']) { const value = request.headers.get(name); if (value) headers.set(name, value); }
      let body;
      if (request.method === 'POST') { body = await request.arrayBuffer(); if (body.byteLength > 1024 * 1024) return new Response('Body too large', { status: 413 }); }
      // Destination comes exclusively from a live, owned preview record. Cookies,
      // bearer credentials, arbitrary forwarding headers and redirects are stripped.
      const response = await fetchImpl(`http://127.0.0.1:${entry.targetPort}${safePath}`, { method: request.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      // Allow only this scoped preview path, never harness APIs or external
      // network destinations. Scripts remain in an opaque sandbox origin.
      const outHeaders = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': `sandbox allow-scripts allow-forms allow-modals allow-downloads; default-src 'none'; script-src 'unsafe-inline' ${policyBase}; style-src 'unsafe-inline' ${policyBase}; img-src data: blob: ${policyBase}; font-src data: ${policyBase}; connect-src ${policyBase}; form-action ${policyBase}; object-src 'none'; frame-src 'none'; base-uri ${policyBase}` });
      const type = response.headers.get('content-type') ?? 'application/octet-stream'; outHeaders.set('content-type', type);
      const location = response.headers.get('location');
      if (location) {
        const redirected = new URL(location, `http://127.0.0.1:${entry.targetPort}${safePath}`);
        if (redirected.origin !== `http://127.0.0.1:${entry.targetPort}`) return new Response('External preview redirect refused', { status: 502 });
        outHeaders.set('location', `${publicBase.replace(/\/$/, '')}${redirected.pathname}${redirected.search}`);
      }
      let bytes = await boundedBody(response);
      if (type.includes('text/html')) {
        const base = publicBase;
        let html = bytes.toString('utf8').replace(/\b(src|href|action)=(['"])\/(?!\/)/gi, `$1=$2${base}`);
        html = html.replaceAll(`${base}${entry.url.slice(1)}`, base);
        const bootstrap = `<base href="${base}"><script>(()=>{const base=${JSON.stringify(base)},old=${JSON.stringify(entry.url)};const rewrite=u=>typeof u!=='string'?u:u.startsWith(old)?base+u.slice(old.length):u.startsWith('/')&&!u.startsWith('//')&&!u.startsWith(base)?base+u.slice(1):u;const f=window.fetch;window.fetch=(u,o={})=>f(rewrite(u),{...o,credentials:'include'});const x=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...a){this.withCredentials=true;return x.call(this,m,rewrite(u),...a)}})();</script>`;
        bytes = Buffer.from(html.replace(/<head(?:\s[^>]*)?>/i, (match) => match + bootstrap));
        if (!/<head(?:\s[^>]*)?>/i.test(html)) bytes = Buffer.from(bootstrap + html);
      }
      // A sandboxed preview has an opaque origin. Only this isolated proxy
      // response allows it; the harness API retains its normal origin fence.
      outHeaders.set('access-control-allow-origin', 'null');
      outHeaders.set('access-control-allow-credentials', 'true');
      return new Response(request.method === 'HEAD' || [204, 304].includes(response.status) ? null : bytes, { status: response.status, headers: outHeaders });
    },
    async dispose() { await Promise.allSettled([...previews.keys()].map(stop)); },
  };
}
