/**
 * Read-only links for someone outside the harness. A link shows one reviewed
 * snapshot (the text of a chat, a note, an artifact's text) on a plain page,
 * without a sign-in, until it expires or its author revokes it.
 *
 * The page never reaches a person's harness: what it shows was copied here
 * when the link was made. Only the hash of a link's token is kept, so the
 * stored file does not open any link.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createStore, bounded, InputError, redact } from '../lib/store.js';

const PREFIX = '/api/shares/';
export const PAGE_PREFIX = '/__harness/s/';
const MAX_BODY = 200 * 1024, MAX_TEXT = 120_000, MAX_LIVE = 50, MAX_DAYS = 30;
const KINDS = new Set(['session', 'artifact', 'note']);
const hashOf = (token) => createHash('sha256').update(token).digest('hex');
const actorOf = (user) => (user && /^\d+$/.test(String(user.id)) ? String(user.id) : typeof user?.login === 'string' && user.login ? `login:${user.login}` : null);

async function bodyOf(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new InputError('Use application/json.', 415);
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) throw new InputError('The shared text is too large.', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new InputError('Invalid JSON.'); }
}

/**
 * @param storagePath - the JSON file the links are kept in.
 * @param publicOrigin - `https://host`, the start of a link.
 * @returns `{handle, find, dispose}`; `handle` serves /api/shares/* for a
 * signed-in person, `find(token)` answers the public page.
 */
export function createSharesGate({storagePath, publicOrigin = '', now = () => Date.now()}) {
  if (!storagePath) throw new Error('Shares storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, shares: []}));
  const live = (share) => Date.parse(share.expiresAt) > now();
  const view = ({tokenHash, body, authorId, ...rest}) => ({...rest, characters: body.length});
  let viewQueue = Promise.resolve();

  /** The snapshot behind a token: `{share}`, `{gone: true}` once expired, or null. */
  async function find(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,64}$/.test(token)) return null;
    const hash = hashOf(token), share = (await store.read()).shares.find((item) => item.tokenHash === hash);
    if (!share) return null;
    if (!live(share)) return {gone: true};
    // Counting a view never delays or fails the page.
    viewQueue = viewQueue.then(() => store.change((data) => {
      const item = data.shares.find((entry) => entry.id === share.id);
      if (item) { item.views = (item.views ?? 0) + 1; item.lastViewedAt = new Date(now()).toISOString(); }
    })).catch(() => {});
    return {share: {title: share.title, kind: share.kind, body: share.body, authorLogin: share.authorLogin, createdAt: share.createdAt, expiresAt: share.expiresAt}};
  }

  async function handle(req, res, {user, access, origin}) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(PREFIX)) return false;
    const send = (status, value) => {
      res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
      res.end(JSON.stringify(value)); return true;
    };
    try {
      const actor = actorOf(user);
      if (!actor || access?.service) throw new InputError('Sign in with your own account to make links.', 403);
      if (req.method === 'GET' && url.pathname === '/api/shares/state') {
        const data = await store.read();
        return send(200, {shares: data.shares.filter((share) => share.authorId === actor && live(share)).map(view), maxDays: MAX_DAYS});
      }
      if (req.method !== 'POST' || url.pathname !== '/api/shares/act') return send(404, {error: 'Unknown shares route.'});
      // A link is made or revoked only from the signed-in harness page.
      if ((origin && req.headers.origin !== origin) || req.headers['x-harness'] !== '1') throw new InputError('Use the signed-in harness page to make links.', 403);
      const body = await bodyOf(req);
      const result = await store.change((data) => {
        data.shares = data.shares.filter(live);
        if (body.action === 'revoke') {
          const share = data.shares.find((item) => item.id === body.id && item.authorId === actor);
          if (!share) throw new InputError('Link not found.', 404);
          data.shares = data.shares.filter((item) => item !== share);
          return {revoked: share.id};
        }
        if (body.action !== 'create') throw new InputError('Unknown action.');
        if (body.confirmShare !== true) throw new InputError('Review the text and confirm that anyone with the link may read it.');
        if (!KINDS.has(body.kind)) throw new InputError('Choose session, artifact, or note.');
        const days = Number(body.days);
        if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new InputError(`A link lasts 1 to ${MAX_DAYS} days.`);
        const title = bounded(body.title, 'Title', 200), text = bounded(body.body, 'Shared text', MAX_TEXT);
        if (redact(title) !== title || redact(text) !== text) throw new InputError('Remove credential material from the text before sharing.');
        if (data.shares.filter((item) => item.authorId === actor).length >= MAX_LIVE) throw new InputError('Link limit reached: revoke one first.');
        const token = randomBytes(24).toString('base64url'), at = now();
        const share = {id: randomUUID(), tokenHash: hashOf(token), kind: body.kind, title, body: text, authorId: actor, authorLogin: user.login, createdAt: new Date(at).toISOString(), expiresAt: new Date(at + days * 86_400_000).toISOString(), views: 0, lastViewedAt: null};
        data.shares.push(share);
        // The only time the link itself is known.
        return {share: view(share), url: `${publicOrigin || origin || ''}${PAGE_PREFIX}${token}`};
      });
      return send(200, result);
    } catch (error) { return send(error.status || 500, {error: error.status ? error.message : 'Link storage is unavailable.'}); }
  }
  /** The links a person made that still work, as their own page lists them: no text, no token. For "Download my data" (gate/mydata.mjs). */
  async function mine(user) {
    const actor = actorOf(user);
    return actor ? (await store.read()).shares.filter((share) => share.authorId === actor && live(share)).map(view) : [];
  }

  return {handle, find, mine, dispose() {}};
}
