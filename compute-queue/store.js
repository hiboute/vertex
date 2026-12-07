// The JSON store and the request helpers live in the kit (kit/json-store.js),
// the one source the core and the plugins share. This path stays for the
// plugins that still import `vertex-core/compute-queue/store.js`.
export * from '@local/vertex-kit/json-store';
