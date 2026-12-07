// Preloaded into every node process of the image (NODE_OPTIONS=--import, set in
// the Dockerfile and passed to each person's dsh by gate/users.mjs).
//
// Node's fetch (undici) gives up after 300 s without response headers, and
// after 300 s without a body byte. LiteLLM answers a streamed request only
// once the model's first token exists, and the DGX Spark can take longer than
// that to read a long agent prompt or to reach it in its queue (several
// sub-agents at once). dsh's model calls then failed with "Request timed out.
// Node.js fetch timed out waiting for response headers" and retried the whole
// prompt. This raises both limits for the default dispatcher, which global
// fetch (and so the OpenAI SDK inside dsh) uses.
//
// FETCH_TIMEOUT_MS (e.g. 1800000 to match a LiteLLM gateway's stream_timeout);
// 0 means no limit. Other code that passes its own dispatcher or
// signal keeps its own limits.
//
// It holds only while no proxy variable (HTTPS_PROXY, HTTP_PROXY, ALL_PROXY)
// reaches the process: dsh's launcher (dsh-http-proxy) then installs its own
// global dispatcher, with undici's default timeouts, before the first plugin.
// The gate passes none to a person's dsh (gate/users.mjs PASS_ENV) and
// install/compose.yaml sets none; fetch-timeouts.test.mjs checks both cases.

import { Agent, setGlobalDispatcher } from 'undici'

const raw = process.env.FETCH_TIMEOUT_MS
const ms = raw === undefined || raw === '' ? 1_800_000 : Number(raw)
if (Number.isFinite(ms) && ms >= 0) {
  setGlobalDispatcher(new Agent({ headersTimeout: ms, bodyTimeout: ms }))
}
