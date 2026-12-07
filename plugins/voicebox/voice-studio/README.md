# Voice page (voice-studio)

> **On a dsh of your own.** Needs a [Voicebox](https://github.com/jamiepine/voicebox) server of your own: set `VOICEBOX_URL` and `VOICEBOX_TOKEN` before starting dsh. Starting Voicebox from the page needs a Spark Console (`SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN`, `VOICE_RECIPE`). Until Voicebox is set, the Voice row opens a page that lists what to set.

The harness side of [Voicebox](https://github.com/jamiepine/voicebox) (MIT), the
self-hosted voice studio. Run it on a GPU of your own, behind a proxy that
wants `Authorization: Bearer $VOICEBOX_TOKEN`.
Admins only: Voicebox has no users of its own, and a voice may be cloned from a
real person.

What it adds:

- **Voice** in the left sidebar (Lab group): voices (cloned from an upload or a
  recording made in the page, Kokoro / Qwen CustomVoice presets, or a voice
  described in words for Qwen VoiceDesign), a box to speak text in the chosen
  voice (language, engine, model size, delivery instructions), the generation
  history with play, download, retry, cancel and delete, voice samples, and the
  Models list (download or delete a model on node-2).
- **Full studio**: on Vertex Server only, Voicebox's own web UI (stories
  timeline, effects, captures, settings) at `/__voicebox/`, served by the
  server. On a dsh of your own the button is not shown; open Voicebox's own UI
  at its own address.
- Model tools in every chat: `voice_list` and `voice_generate` (speaks text in a
  voice and writes a WAV file in the chat's working directory; default
  `audio/<voice>-<time>.wav`, never outside it).

- **Find a voice** (`catalog.js`): search the voice catalog (ElevenLabs, the account
  the Voicebox MCP holds) by words or by an exact voice ID, hear the catalog's own
  preview, then create the voice in Voicebox. Creating synthesizes 10 to 20 s of a
  reference text in that voice (catalog credits) and clones it into a Qwen profile.
  The page asks for an explicit license choice (Unknown, CC0 1.0, CC BY 4.0,
  CC BY-SA 4.0, Explicit permission, Other; a link or reference unless Unknown) and
  a confirmation first. Nothing here holds the catalog key: the harness calls the
  Voicebox MCP (its `/api/*` routes) with its static
  MCP key, and every creation, from the page or from the MCP tools, waits in the
  MCP's one queue and runs one at a time. The page lists that queue (waiting,
  creating, created, failed) and cancels a job still waiting. Voices made by the
  MCP show their declared license instead of the raw declaration.

- **Record your voice** (New voice, Clone from audio): the page shows a text to read
  aloud (fr, en, de, es, it, pt; or your own words), records in the browser (sent as a
  16-bit mono WAV), and Parakeet on the Sparks (LiteLLM `spark-stt`, `stt.js`; the same
  model as dictation, not Voicebox's Whisper) transcribes it as soon as it ends. The words
  heard are checked against the text read: 85 % or more and the text read itself goes with
  the sample; below that the words not heard are named, for the person to fix or record
  again. Same flow as the Vertex apps.

- **Translate before speaking** (`translate.js`): write in French or
  English, tick the box, pick the spoken language; the Sparks' LLM (LiteLLM
  `spark`, never a cloud model) translates it into an editable box, and Generate
  speaks that box. Generate reads "Translate to ..." while the text or the
  language changed since the last translation, so nothing is spoken unseen.
  The language list follows the engine (Voicebox per engine, from its
  `backends/__init__.py` at `VOICEBOX_REF`: Kokoro 8, Qwen 10, Chatterbox 23,
  TADA 1B and LuxTTS English only). Route `POST /api/voice-studio/translate`,
  on when the dsh has `LITELLM_API_KEY`; `VOICE_TRANSLATE_MODEL` overrides `spark`.
- **Write it for me** (`write.js`): a few words on what the voice should say,
  a length (short about 15 s, medium about 45 s, long about 2 min), and the
  Sparks' LLM (same `spark` model) writes a speakable text in the spoken
  language into Text to speak; with text already there, "Rewrite my text"
  reworks it along the request. With translation on, the written text is
  already in the spoken language, so it is not translated again. Route
  `POST /api/voice-studio/write`, on with translation (`write` in `/enabled`).
- **Errors from the Sparks answer 503, never 502 or 504**: a proxy such as
  Cloudflare swaps an origin's 502 and 504 for its own error page, which would
  hide the reason.

Plain read-aloud and dictation are not this page: they use the Sparks' own
voice service through LiteLLM (`spark-tts`, `spark-stt`).

## Wiring

| Variable | What |
| --- | --- |
| `VOICEBOX_URL`, `VOICEBOX_TOKEN` | Voicebox (or the proxy in front of it) and its bearer token. Both empty: no row, no route, no tool. |
| `VOICEBOX_MCP_URL`, `VOICEBOX_MCP_KEY` | The Voicebox MCP for Find a voice, and its key. Both empty: the page without Find a voice. |
| `SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN`, `VOICE_RECIPE` | Optional: start the voice service from the page through a Spark Console. |
| `LITELLM_BASE_URL`, `LITELLM_API_KEY`, `VOICE_TRANSLATE_MODEL`, `VOICE_STT_MODEL` | Optional: Translate, Write it for me and the recorded-sample check, through any OpenAI-compatible endpoint. |

On Vertex Server these reach admins' dsh only; on a dsh of your own, export them before `dsh web`.

| File | What |
| --- | --- |
| `index.js` | Host half: `/api/voice-studio/*` (fixed operations, not a generic proxy) and the two tools |
| `client.js` | the page; registers its row only when `/api/voice-studio/enabled` is true |
| `catalog.js`, `translate.js`, `write.js`, `stt.js`, `power.js` | Find a voice, Translate, Write it for me, the sample check, Start voice service |

## When the voice service is off

A model switch on the Sparks (a Switch planner drain) can stop Voicebox. The page then shows
"The voice service is off" with a Start voice service button instead of the error the tunnel
returns (an HTML page or a gateway status, `isOffAnswer` in index.js). Start sends the Spark
Console recipe `voice-qwen4` (`VOICE_RECIPE` to change it), as the Studio starts ComfyUI: Voicebox on node-2 and Parakeet on node-1 when they
are down, then Qwen4 35B-A3B on node-2 as route `spark` for Translate and Write it for me.
The page shows the console job's step and opens by itself once Voicebox answers (power.js,
`GET`/`POST /api/voice-studio/power`). It needs `SPARK_CONSOLE_URL` and `SPARK_CONSOLE_TOKEN`
(and the Access service token when set), the same as the Studio; without them the card says to
start the recipe from the console.

## Speed

On a server CPU, Qwen3-TTS 0.6B took 8.5 minutes for 11 s of speech: run
Voicebox on a GPU. Voicebox
runs one generation at a time: History shows the waiting ones as "Waiting, N
ahead of it" and the running one with its minutes so far. The first use of an
engine downloads its model on node-2.

## Tests

```sh
node plugins/voicebox/voice-studio/test.mjs          # Host half and catalog routes, against a fake Voicebox and a fake Voicebox MCP
CHROME_BIN=/usr/bin/chromium node plugins/voicebox/voice-studio/client.test.mjs   # the page in Chromium
```
