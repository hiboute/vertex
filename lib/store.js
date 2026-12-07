// The store, the input checks and `redact` live in the kit (kit/store.js,
// kit/redact.js), the one source the gate, the core bundles and the plugins
// share. This path stays for the gate and for plugin releases that still import
// `vertex-core/lib/store.js`.
export * from '../kit/store.js';
export { redact } from '../kit/redact.js';
