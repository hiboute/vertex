# llm-stream-retry: a turn survives a dropped model stream

A DeepSeek Harness plugin (Host only) that keeps a turn alive when the DGX
Spark's engine ends a response body early. Before it, such a turn failed with

```
This turn failed
litellm.APIConnectionError: APIConnectionError: Hosted_vllmException - Response payload is not completed:
<TransferEncodingError: 400, message='Not enough data to satisfy transfer length header.'>
INVALID_REQUEST
```

and the chat stopped until someone typed "continue".

## Why the turn died

LiteLLM's HTTP client reports the truncated body as an `APIConnectionError`
whose text contains a `TransferEncodingError` and the number 400. dsh's pi-ai
adapter classifies a failure by its text, and `\b400\b` matches before any
transport wording, so the failure arrives as `INVALID_REQUEST`. dsh's shipped
retry executor (`@deepseek-ai/dsh-llm-retry`, normal mode) retries
`EMPTY_RESPONSE`, `RATE_LIMIT`, `SERVER`, `TIMEOUT` and `TRANSPORT`, not
`INVALID_REQUEST`, so the step was handed back as a terminal failure and the
turn ended.

The stream is dropped by the engine or the tunnel to it, under load (one Spark
asked for several long streams at once) or when it restarts; the request itself
is fine, so re-issuing it is the recovery.

## What it does

The plugin listens on the same open-step extension point as dsh-llm-retry,
`agent/request-error`. For a failure whose text matches a dropped stream
(`Response payload is not completed`, `TransferEncodingError`, `Incomplete
chunked read`, `ECONNRESET`, `stream ended before`, …) and whose code the
provider's own retry policy does not claim, it:

1. schedules a bounded retry in the same open turn, with exponential backoff and
   jitter (4 attempts by default, 1 s growing to 15 s),
2. records the schedule as `llm/retry` then `llm/retry-started` in the session
   log, the events dsh's chat renders as its "retrying in N s" row, so the
   recovery is visible instead of looking like a hang,
3. returns `{ kind: 'retry' }` to the agent loop, which re-runs the step from
   durable history.

The failed attempt was already settled as a non-surface `assistant/attempt`, so
its partial output never reaches the model or the visible conversation: the
retried request is the same explicit request the first attempt made. Nothing is
model-visible except a normal answer; each retry is another provider request and
may repeat input-token billing.

A failure that is genuinely about the request (a 400 on a parameter, an image
too large, an auth or quota error, context overflow) carries none of the
transport spellings and is left exactly as before. When dsh's own policy claims
the code (today `TRANSPORT`, `TIMEOUT`, …) or runs in `always` mode, the plugin
steps aside so one failure has one budget, if a later dsh release classifies
the truncated body as `TRANSPORT`, this plugin simply stops being needed.

## Load: at most three children at once

The bundle's patch also lowers the Host's `maxActiveSubagents` from dsh's 8 to
3 (`cordis.patch.yml`): one Spark serving half a dozen long streams at once is
what ends them early. Settings -> Subagent still wins over this default, and
delegation keeps working, a fourth child waits for a slot instead of failing.

## Configuration

The row's config may be overridden from the profile patch by id (a patch
replaces the whole config, so restate every key you change):

```yaml
- id: llm-stream-retry
  config:
    maxRetries: 4          # attempts per failed step; 0 turns the plugin off
    initialDelayMs: 1000
    maxDelayMs: 15000
    jitterRatio: 0.2
```

`maxRetries: 0` makes the plugin a no-op (every failure is delegated as before).

## Tests

```sh
node llm-stream-retry/test.mjs
```

The tests drive the listener through a stub Cordis context and session: the
reported LiteLLM text is recognised, a genuine request rejection is not, the
provider's own policy is left alone, the budget is per step, cancellation and
disposal stop the wait, and a closed session still retries.
