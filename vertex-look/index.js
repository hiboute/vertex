/**
 * @local/vertex-look, Host half: nothing to do on the server. The row exists so
 * the bundle has a place in the profile (and can be turned off there); the look
 * itself is the Client half's stylesheet (client.js).
 */
export const name = 'vertex-look';
export const inject = [];

/** No host-side effect. */
export function apply() {}
