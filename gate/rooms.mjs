/** Shared, explicitly published snapshots. No cross-user filesystem reads. */
import { randomUUID } from 'node:crypto';
import { createStore, bounded, InputError, redact } from '../lib/store.js';

const PREFIX = '/api/rooms/';
const MAX_BODY = 160 * 1024;
const KINDS = new Set(['task', 'artifact', 'decision', 'note', 'workflow']);
const userKey = (user) => user && /^\d+$/.test(String(user.id)) && typeof user.login === 'string' ? String(user.id) : null;
const clone = (value) => structuredClone(value);
function sourcesOf(value = []) {
  if (!Array.isArray(value) || value.length > 12) throw new InputError('Provide at most 12 source links.');
  return value.map((source) => {
    const label = bounded(source?.label, 'Source label', 160);
    const url = bounded(source?.url, 'Source URL', 2000);
    let parsed; try { parsed = new URL(url); } catch { throw new InputError('A source must be an HTTPS or HTTP URL.'); }
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new InputError('A source must be an HTTPS or HTTP URL without credentials.');
    if ([...parsed.searchParams.keys()].some((key) => /token|secret|password|signature|api.?key/i.test(key))) throw new InputError('Remove credential parameters from shared source URLs.');
    return { label, url };
  });
}
function sharingText(value, name, max) {
  const text = bounded(value, name, max);
  if (redact(text) !== text) throw new InputError(`Remove credential material from ${name} before sharing.`);
  return text;
}
async function bodyOf(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new InputError('Use application/json.', 415);
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) throw new InputError('Shared payload is too large.', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new InputError('Invalid JSON.'); }
}
export function createRoomsGate({storagePath, users = () => []}) {
  if (!storagePath) throw new Error('Rooms storagePath is required.');
  const store = createStore(storagePath, () => ({version: 1, rooms: []}));
  const people = async () => (await users()).filter((u) => userKey(u)).map((u) => ({id: String(u.id), login: u.login, name: u.name || u.login}));
  const authorized = (room, actor) => room?.ownerId === actor || room?.members?.some((member) => member.id === actor);
  const view = (room, actor) => ({...clone(room), isOwner: room.ownerId === actor});
  return {
    dispose() {},
    async handle(req, res, {user, access, origin}) {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith(PREFIX)) return false;
      const send = (status, value) => {
        res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
        res.end(JSON.stringify(value)); return true;
      };
      try {
        const actor = userKey(user);
        if (!actor || access?.service) throw new InputError('Sign in with your personal account to use shared rooms.', 403);
        if (!['/api/rooms/state', '/api/rooms/act'].includes(url.pathname)) return send(404, {error:'Unknown rooms route.'});
        if (req.method === 'GET' && url.pathname === '/api/rooms/state') {
          const data = await store.read();
          return send(200, {rooms: data.rooms.filter((room) => authorized(room, actor)).map((room) => view(room, actor)), people: await people(), actorId: actor});
        }
        if (req.method !== 'POST' || url.pathname !== '/api/rooms/act') return send(405, {error:'Method not allowed.'});
        // Root mutations require a browser action from the configured origin.
        if (!origin || req.headers.origin !== origin || req.headers['x-harness'] !== '1') throw new InputError('Use the signed-in harness page for room changes.', 403);
        const body = await bodyOf(req);
        const result = await store.change(async (data) => {
          const now = new Date().toISOString();
          if (body.action === 'create') {
            if (data.rooms.filter((room) => room.ownerId === actor).length >= 100) throw new InputError('Room limit reached.');
            const room = {id: randomUUID(), title: sharingText(body.title, 'Title', 160), ownerId:actor, ownerLogin:user.login, members:[], items:[], revision:1, createdAt:now, updatedAt:now};
            data.rooms.push(room); return {room:view(room, actor)};
          }
          const room = data.rooms.find((r) => r.id === body.id);
          if (!room || !authorized(room, actor)) throw new InputError('Room not found.', 404);
          if (!Number.isInteger(body.revision) || body.revision !== room.revision) throw new InputError('This room changed. Reload before applying your change.', 409);
          if (['member.add', 'member.remove', 'rename', 'delete'].includes(body.action) && room.ownerId !== actor) throw new InputError('Only the room owner can manage this room.', 403);
          if (body.action === 'delete') { data.rooms = data.rooms.filter((r) => r.id !== room.id); return {deleted:room.id}; }
          if (body.action === 'rename') room.title = sharingText(body.title, 'Title', 160);
          else if (body.action === 'member.add') {
            const member = (await people()).find((person) => person.login.toLowerCase() === String(body.login || '').toLowerCase());
            if (!member) throw new InputError('Choose an account that has signed in to this harness.');
            if (member.id !== actor && !room.members.some((item) => item.id === member.id)) {
              if (room.members.length >= 100) throw new InputError('Member limit reached.');
              room.members.push(member);
            }
          } else if (body.action === 'member.remove') room.members = room.members.filter((member) => member.id !== String(body.memberId));
          else if (body.action === 'share') {
            if (body.confirmShare !== true) throw new InputError('Review the selected content and confirm sharing.');
            if (!KINDS.has(body.kind)) throw new InputError('Choose task, artifact, decision, note, or workflow.');
            if (room.items.length >= 500) throw new InputError('Shared item limit reached.');
            room.items.unshift({id:randomUUID(), kind:body.kind, title:sharingText(body.title, 'Title', 200), body:sharingText(body.body, 'Shared text', 30000), sources:sourcesOf(body.sources), authorId:actor, authorLogin:user.login, createdAt:now});
          } else if (body.action === 'unshare') {
            const item = room.items.find((item) => item.id === body.itemId);
            if (!item) throw new InputError('Shared item not found.', 404);
            if (item.authorId !== actor && room.ownerId !== actor) throw new InputError('Only the author or room owner can remove this item.', 403);
            room.items = room.items.filter((item) => item.id !== body.itemId);
          } else if (!['rename', 'member.add', 'member.remove'].includes(body.action)) throw new InputError('Unknown room action.');
          room.revision++; room.updatedAt = now;
          return {room:view(room, actor)};
        });
        return send(200, result);
      } catch (error) { return send(error.status || 500, {error: error.status ? error.message : 'Room storage is unavailable.'}); }
    }
  };
}
