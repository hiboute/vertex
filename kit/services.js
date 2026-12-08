/**
 * kit/services.js: how a plugin reaches what the core keeps.
 *
 * The model queue, the runners and the missions hold something between two
 * calls (leases, the lane of each chat, the Macs that poll for work, runs in
 * progress). A second copy of their code in a profile would keep its own,
 * beside the core's: two queues, two hubs, two writers of one file. So a bundle
 * never imports another bundle's files; it asks the Cordis service that bundle
 * provides, in the same dsh.
 *
 * `vertexCompute`, from the core's compute-queue bundle:
 *   client                       { scope: 'shared' | 'local', call(input, signal) }: the scheduler
 *   home                         the person's dsh home
 *   retries                      Map of sessionId to the retry a chat is waiting for
 *   identity(options)            what serves a model request
 *   setLane(sessionId, lane)     'interactive' or 'background' for a chat's model requests
 *   markBackground(request)      marks one model request as background work, and returns it
 *
 * `vertexRuntime`, from the runtime-tools bundle of the runners plugin (beside its own members):
 *   runners.start(runner, request, options)   runs one worker operation on a server, SSH or Mac runner
 *   runners.hub                               the hub of the Macs (Vertex for Mac) that poll this dsh
 *   runners.sandbox                           containerName, createScript, removeScript, image(): a Mac sandbox
 *
 * `vertexMissions`, from the missions plugin: its service (state, act, ...).
 *
 * The Cordis of dsh has no optional `inject`: every name listed there is
 * required, and the plugin waits for it. A service a bundle can do without is
 * not listed; it is looked up with `service()` where it is used, and the bundle
 * says what it does without it.
 *
 * A bundle may start before the one that provides a service: look it up at
 * each use, not once.
 */
export const COMPUTE = 'vertexCompute';
export const RUNTIME = 'vertexRuntime';
export const MISSIONS = 'vertexMissions';

/** The service of that name in this dsh, or undefined when no bundle provides it (yet). */
export function service(ctx, name) {
  try { return ctx?.get?.(name) ?? undefined; } catch { return undefined; }
}
