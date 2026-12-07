/**
 * sidebar-more, Host half: keeps which pages stay in the left sidebar, per
 * person (each person runs their own dsh, so $DSH_HOME is theirs), so the
 * phone and the laptop show the same list.
 *
 *   GET  /api/sidebar-more/state  -> {sidebar: string[] | null}
 *   POST /api/sidebar-more/state  <- {sidebar: string[] | null}  (null: back to the default)
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createStore, InputError } from './state.js';

export const inject = ['connection'];
const MAX_BODY = 8 * 1024;
const reply = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } });

export function apply(ctx, config = {}) {
  const store = createStore(config.storePath || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sidebar-more', 'state.json'));
  ctx.connection.fetch.register({
    path: '/api/sidebar-more/state',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        if (request.method !== 'POST') return reply(await store.read());
        const raw = await request.text();
        if (Buffer.byteLength(raw) > MAX_BODY) throw new InputError('Request is too large.', 413);
        let body;
        try { body = JSON.parse(raw); } catch { throw new InputError('Invalid JSON.'); }
        return reply(await store.write(body));
      } catch (error) {
        return reply({ error: error instanceof InputError ? error.message : 'The sidebar choice could not be saved.' }, error.status || 500);
      }
    },
  });
}
