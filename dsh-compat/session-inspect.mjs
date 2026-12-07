// The session read lives in the kit (kit/session-inspect.js), the one source
// the core and the plugins share. This path stays for the plugins that still
// import `vertex-core/dsh-compat/session-inspect.mjs`.
export * from '../kit/session-inspect.js';
