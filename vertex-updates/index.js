/**
 * @local/vertex-updates, Host half: nothing to do on the server. The row exists so the bundle has
 * a place in the profile (and can be turned off there); the Updates tab is the Client half
 * (client.js), which calls dsh's own `pluginMarket` and `pluginManager` Remotes.
 */
export const name = 'vertex-updates';
export const inject = [];

/** No host-side effect. */
export function apply() {}
