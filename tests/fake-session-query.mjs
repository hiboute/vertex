/**
 * Test fakes for dsh's session query service (`sessionQuery.observeSession`),
 * the public read behind kit/session-inspect.js. A test describes a Session's
 * log with an `inspect(id, signal)` function returning `{meta?, events}` (or
 * throwing); these wrap it the way dsh answers.
 */

/** A `sessionQuery` service whose observeSession answers from `inspect`. */
export function fakeSessionQuery(inspect) {
  return {
    observeSession: async (sessionId, options = {}) => {
      const found = await inspect(sessionId, options.signal);
      return {
        header: { cwd: '/', ...(found?.meta ?? {}) },
        inheritedEventCount: found?.inheritedEventCount ?? 0,
        events: found?.events ?? [],
        [Symbol.dispose]() {},
      };
    },
  };
}

/** `{sessionController, sessionQuery}` for a fake controller that carries an `inspect` of its own. */
export function withSessionQuery(controller) {
  return { sessionController: controller, sessionQuery: fakeSessionQuery((id, signal) => controller.inspect(id, signal)) };
}
