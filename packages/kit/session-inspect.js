/**
 * Read one Session's header and whole event log without activating its Agent:
 * one `sessionQuery.observeSession(sessionId, {projectionMode: 'none'})` read
 * (dsh's public session query service), returned as
 * `{meta, inheritedEventCount, events}` with the observation disposed, and a
 * missing Session as `SessionNotFound`.
 *
 * `ctx` is any Cordis context of the bundle; `sessionQuery` is read with
 * `ctx.get`, so it needs no place in the bundle's `inject`.
 */
export class SessionNotFound extends Error {
  constructor(sessionId) {
    super(`session "${sessionId}" not found`);
    this.name = 'SessionNotFound';
    this.code = 'SESSION_NOT_FOUND';
  }
}

function service(ctx, name) {
  try { return ctx.get?.(name) ?? ctx[name]; } catch { return undefined; }
}

export async function inspectSession(ctx, sessionId, signal) {
  const query = service(ctx, 'sessionQuery');
  if (typeof query?.observeSession !== 'function') throw new Error('The dsh session query service is not available.');
  let observation;
  try {
    observation = await query.observeSession(sessionId, { ...(signal ? { signal } : {}), projectionMode: 'none' });
  } catch (error) {
    if (error?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') throw new SessionNotFound(sessionId);
    throw error;
  }
  try {
    if (observation.header?.cwd === undefined) throw new SessionNotFound(sessionId);
    return { meta: observation.header, inheritedEventCount: observation.inheritedEventCount, events: [...observation.events] };
  } finally {
    observation[Symbol.dispose]?.();
  }
}
