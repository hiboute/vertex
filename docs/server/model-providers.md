# Model providers

Vertex sets up **one** model provider in each person's profile: **DGX Spark
(LiteLLM)**, id `litellm`. Every other provider is set up by hand, by each
person, in Settings -> Models.

## The standard provider: DGX Spark (LiteLLM)

It comes from three environment variables of the server (with the standalone
install, `install/.env`; see [Configuration](configuration.md)).

| Variable | What | Default |
|---|---|---|
| `LITELLM_BASE_URL` | LiteLLM's (or any OpenAI-compatible endpoint's) address, ending in `/v1` | none: no provider is seeded |
| `LITELLM_API_KEY` | the key for that endpoint | required with `LITELLM_BASE_URL` |
| `LITELLM_MODEL` | the model id the Sparks serve | `spark` |

On a person's first start, `profile-setup.sh` writes the `litellm` provider
and makes `spark` the default model for new sessions. After that,
`context-sync.mjs` keeps that provider in step with LiteLLM and the Sparks:
context size, the name of the loaded recipe, image input, and a second served
route. It touches no other provider.

Without `LITELLM_BASE_URL`, no provider is seeded and the person adds one
before the first chat. A self-hosted install (`install/`) sets the same three
variables from `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`.

dsh's own DeepSeek providers (DeepSeek and DeepSeek Account) are turned off in
every profile: the `vertex-defaults` bundle carries `disabled: true` rows for
`llm-deepseek` and `llm-deepseek-account` (profiles set up by older images also
have these rows in their own profile patch). To turn one back on for a person,
add (or change) a row `- id: llm-deepseek` with `disabled: false` in
`$DSH_HOME/profiles/web/cordis.patch.yml`: the profile patch wins over bundle
rows.

## Adding another provider

1. Open Settings -> Models -> **Add model provider**.
2. Fill in one of the two forms:
   - **Third-party model provider**: pick one dsh knows (`anthropic`,
     `openai`, ...) and paste its key.
   - **Custom model API**: for a gateway such as LiteLLM.
     - **Provider ID**: lowercase, and permanent, because sessions and
       defaults refer to it.
     - **Base URL**: the gateway's OpenAI-compatible address, for example
       `http://litellm:4000/v1` for a LiteLLM container on the same Docker
       network.
     - **API protocol**: OpenAI Chat Completions.
     - **API key**, and at least one **model id**. Fetch available models
       lists what the key may call.
3. Save. The key is stored in that person's dsh (`$DSH_HOME/.credentials.yaml`),
   never in the patch, this repository or the stack's env.

A provider exists for the person who added it only. Each person adds their own,
with their own key.

## Older profiles: the Second model and Cloud models rows

Images before this change wrote two more providers into every profile:

- `second`, Second model (cloud), keyed by `SECOND_MODEL_API_KEY`.
- `cloud`, Cloud models (LiteLLM), keyed by `SUBAGENT_API_KEY`, or else
  `LITELLM_API_KEY`.

Nothing creates them any more, but rows already in a profile stay exactly as
they are, so their sessions, presets, automations and default models keep
working. Their keys still come from the env, which is why `SECOND_MODEL_API_KEY`
and `SUBAGENT_API_KEY` are still passed to each person's dsh.

To move them to keys stored in Settings, each person who has them does this:

1. Settings -> Models -> Edit on Second model (cloud), or Cloud models. Paste
   the key in API key and Apply.
2. Do the same for the other one.

Once everyone who uses them has done so, the two variables can be removed from
the server environment.

The gate's second-model features act on a provider with the id `second`: the
daily token limit (`SECOND_MODEL_DAILY_TOKENS`), the budget tile, "use the
second model" in the line above the composer, and the mission retry on the
cloud model. They stay on while `SECOND_MODEL` and `SECOND_MODEL_API_KEY` are
set. A person who adds such a provider by hand gets them only by using that
same id.
