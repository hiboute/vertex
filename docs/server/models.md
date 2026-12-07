# Models

Vertex Server sets up **one** model provider for everyone: the endpoint in `.env` (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). Anything that speaks the OpenAI Chat Completions API works. Each person can add more providers for themselves in Settings, Models, with their own keys.

How it works: on each person's first start, `profile-setup.sh` writes a provider with id `litellm` into their dsh profile, pointing at `LITELLM_BASE_URL` (the compose file copies `LLM_BASE_URL` there), and makes `LITELLM_MODEL` the default for new chats. Every 30 seconds `context-sync.mjs` reads the endpoint's `/v1/models` and keeps that provider's model list and context sizes in step. It never touches providers a person added.

## Requirements on the endpoint

- `POST /v1/chat/completions` with streaming (`stream: true`) and tool calls (function calling). An agent without tool calls cannot edit files or run commands.
- `GET /v1/models` listing the model id. If it is missing, the provider still works with `LLM_MODEL`, but context sizes are not read.
- Reachable **from inside the container**. `localhost` there is the container itself: for a model server on the same machine, use `http://host.docker.internal:<port>/v1` (the compose file maps that name to the host).
- A context window of 64k tokens or more is recommended; agent prompts are long.

Check the endpoint from the container once it runs:

```sh
docker compose exec harness sh -c 'curl -fsS -H "Authorization: Bearer $LITELLM_API_KEY" "$LITELLM_BASE_URL/models" | head -c 400; echo'
```

## Examples

| Provider | `LLM_BASE_URL` | `LLM_MODEL` | Notes |
| --- | --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-5` | Key from platform.openai.com. |
| OpenRouter | `https://openrouter.ai/api/v1` | `deepseek/deepseek-v3.2` | One key for many vendors. |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` | |
| Ollama on the same machine | `http://host.docker.internal:11434/v1` | `qwen3-coder` | Leave `LLM_API_KEY` empty. Ollama must listen on all interfaces (`OLLAMA_HOST=0.0.0.0`). |
| vLLM on the same machine | `http://host.docker.internal:8000/v1` | the served model name | Start vLLM with `--enable-auto-tool-choice` and the right `--tool-call-parser`. |
| LiteLLM in the same compose project | `http://litellm:4000/v1` | the `model_name` in LiteLLM's config | See below. |
| LiteLLM elsewhere | `https://litellm.example.com/v1` | the `model_name` | A virtual key limited to the models people may use. |

## LiteLLM

[LiteLLM](https://docs.litellm.ai/docs/proxy/quick_start) is a gateway that puts many providers, or several model servers, behind one OpenAI-compatible address and one key per client. It suits Vertex well: budgets and rate limits per key, model aliases, fallbacks, and the speech models for voice behind the same address.

To run it beside Vertex, add it to `compose.override.yaml` (Compose reads that file by itself), so the harness reaches it as `http://litellm:4000/v1`:

```yaml
services:
  litellm:
    image: ghcr.io/berriai/litellm:main-stable
    restart: unless-stopped
    command: ["--config", "/app/config.yaml", "--port", "4000"]
    environment:
      LITELLM_MASTER_KEY: ${LITELLM_MASTER_KEY:?set LITELLM_MASTER_KEY in .env}
      OPENAI_API_KEY: ${OPENAI_API_KEY:-}
    volumes:
      - ./litellm.yaml:/app/config.yaml:ro
```

with a `litellm.yaml` such as:

```yaml
model_list:
  - model_name: main            # the id people see: LLM_MODEL=main
    litellm_params:
      model: openai/gpt-5
      api_key: os.environ/OPENAI_API_KEY
```

Then in `.env`: `LLM_BASE_URL=http://litellm:4000/v1`, `LLM_MODEL=main`, `LLM_API_KEY=` a LiteLLM virtual key (or the master key for a first test). For a model that thinks for a long time before its first token, raise LiteLLM's `stream_timeout` and keep `FETCH_TIMEOUT_MS` and `STREAM_IDLE_TIMEOUT_MS` (30 minutes by default) above it.

## Voice

Dictation and reading aloud use speech models of the same endpoint: set `VOICE_STT_MODEL` (transcription, `/v1/audio/transcriptions`) and `VOICE_TTS_MODEL` (speech, `/v1/audio/speech`) to ids the endpoint lists, for example `whisper-1` and `tts-1` on OpenAI. The buttons appear once `/v1/models` lists them. `VOICE_BASE_URL` and `VOICE_API_KEY` point voice at another endpoint. See [Configuration](configuration.md#voice).

## Several models

- **Per person**: Settings, Models, Add model provider. "Third-party model provider" for a vendor dsh knows; "Custom model API" for any OpenAI-compatible address. The key is stored in that person's own dsh, never in `.env`.
- **For everyone**: put a gateway (LiteLLM, OpenRouter) behind `LLM_BASE_URL`. Every model the key may call shows up in the model picker.
- **How many at once**: `COMPUTE_CAPACITY` and `COMPUTE_MAX_PER_USER` limit the model requests in flight, for the server and per person. Raise them for a cloud API; keep them near what your GPU serves well for a self-hosted model.

## Context window

`CONTEXT_WINDOW_CAP=0` (the install's value) shows the full window the endpoint reports. A number caps it, which makes dsh compact the conversation earlier: useful when a self-hosted model is slow on long prompts.
