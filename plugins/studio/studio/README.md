# studio: images and short videos with ComfyUI on the Sparks

> **On a dsh of your own.** Needs a Spark Console that runs ComfyUI: set `SPARK_CONSOLE_URL` and `SPARK_CONSOLE_TOKEN` before starting dsh, and optionally `STUDIO_COMFY_URL` / `STUDIO_COMFY_PAIR_URL` for the links to the full ComfyUI pages (no default: hidden until set). Until the console is set, the Studio row opens a page that lists what to set.

A DeepSeek Harness bundle for admins. A chat makes an image or a video with the
agent tool `studio_generate`; the Studio row of the left sidebar lists the jobs
(a placeholder page for now, the real page comes later). ComfyUI runs on node-1
as the Spark Console's service `comfyui`; this bundle only talks to the console,
server side, with the console token. The browser never sees the token or the console.

## How a job runs

1. A job is created (`POST /api/studio/jobs`, or the tool) and saved in
   `$DSH_HOME/studio/jobs.json`, one file per person (each person has their own
   dsh). An input image is uploaded first (`POST /api/studio/upload`) and kept in
   `$DSH_HOME/studio/uploads/`.
2. While the studio is off the job waits in `waiting_for_studio`. A job of the
   agent tool (`autoStart`) asks the console to start it (`studio_start`); the
   page starts it with `POST /api/studio/start`. A start the console refuses
   (409, for example a model change or a night eval campaign in the way, "try
   again in about N min") is shown on the job as `notice`, as the console wrote
   it, and tried again after those minutes (3 when it names none). A start the
   console took and then gave up on fails the jobs that asked for it, with the
   console's error.
3. When the studio is `ready`, one job at a time per person: its image goes to
   ComfyUI's `/upload/image` (subfolder `studio`), the preset's graph with the
   job's knobs goes to `/prompt`, `/history/<prompt_id>` is read every 3 s, and the
   outputs are downloaded through `/view` into `$DSH_HOME/studio/files/`.
   A failed download is tried again from `/history`; an upload or a download a
   restart cut off is sent again on load. After 3 tries the job fails. A cancel
   always stands, even against a `/history` read already on its way.
4. The gallery is capped at `STUDIO_MAX_GB` (20) per person: the oldest finished
   jobs and their files go first. Past 2,000 records the oldest finished jobs go
   the same way; unfinished jobs are never dropped.

Job states: `queued`, `waiting_for_studio`, `starting_studio`, `uploading`,
`running`, `downloading`, then `done`, `failed` or `cancelled`.

## Host API (behind dsh's own sign-in)

Only GET, HEAD and POST exist on these routes (dsh's exact Fetch routes), so ids
go in the query or the body. Errors are `{ error }` with a 4xx/5xx status.

| Route | What |
| --- | --- |
| `GET /api/studio/enabled` | `{ enabled }`: false in a member's dsh (no console route); the page registers nothing then |
| `GET /api/studio/state` | the studio, below (cached 3 s) |
| `POST /api/studio/start` `{ drain? }` | console `studio_start` (drain defaults to true). 202 `{ ok, job }`; 200 `{ ok, already: true }`; 409 `{ error, reason? }` passed on as is |
| `POST /api/studio/stop` | console `studio_stop`: 202 `{ ok, job }`, 409 `{ error }` |
| `GET /api/studio/presets` | `{ presets: [Preset], promptModels: [{ id, label }] }`: each preset says `pair` (it may run on both Sparks under `STUDIO_PAIR`); promptModels are Improve prompt's choices, the default first |
| `POST /api/studio/jobs` | create: `{ preset, prompt, negative?, aspect?, seconds?, seed?, steps?, quality?, rewrite?, enhance?, image?, autoStart? }` -> 201 `{ job: Job }`; 400 on a bad knob |
| `GET /api/studio/jobs?limit=100` | `{ jobs: [Job], total }`, newest first |
| `GET /api/studio/job?id=` | `{ job: Job }` |
| `POST /api/studio/cancel` `{ id }` | `{ job }`; a running job is interrupted in ComfyUI |
| `POST /api/studio/delete` `{ id }` | removes the job and its files from the gallery: `{ ok: true }` |
| `POST /api/studio/upload` | the raw image as the body (`Content-Type: image/png`, `image/jpeg` or `image/webp`, 20 MB at most) -> 201 `{ id, bytes, mediaType, url }`; pass `id` as `image` |
| `POST /api/studio/improve` | the prompt generator: `{ preset, prompt, image?, model? }` (`model`: one of the `promptModels` of `/presets`; the second model then answers alone, an other one is a 400) -> `{ prompt, model, usedImage }`. The harness LLM (LiteLLM `STUDIO_PROMPT_MODEL`, default `LITELLM_MODEL` then `spark`) rewrites a short idea for the preset's model; an uploaded image (4 MB at most) goes along, with a text-only retry for a model that takes no images. When that model is away or slow (server error, no answer within 34 s, or an empty reply: the Studio's fallback LLM writes about 8 tokens a second), `SECOND_MODEL` with `SECOND_MODEL_API_KEY` writes it instead; the whole call stays under 85 s, inside the proxy's 100 s. The composer's Improve prompt button calls it, with Undo |
| `GET /api/studio/bench` | the test set: `{ cases, running, runs }` (runs newest first, each its report.json) |
| `POST /api/studio/bench` | start a test set run `{ cases? }` -> 202; 409 while one runs |
| `GET /api/studio/bench/file?run=&id=` | a test set output or input (Range for video) |
| `GET /api/studio/file?id=` | an output or an upload, `Content-Type` of the file, `Accept-Ranges: bytes` (a `<video>` can seek), cached privately |

State (`GET /api/studio/state`), from the console's `GET /api/studio`:

```js
{
  state: 'off' | 'starting' | 'ready' | 'stopping' | 'restoring' | 'unknown',
  node: 'node-1', since, lastUsed, idleStopMin, job, error,       // seconds since epoch
  plan: '' | 'none' | 'moved_route' | 'fallback' | 'stopped',      // what the start did to the LLM
  why, note, manual, comfy,
  prev: [{ label, nodes, route }],                                 // put back when the studio stops
  movedRoutes: { route: node },
  fallback: { id, label, node, nodes, state, error } | null,       // the smaller LLM meanwhile
  queue: { running, pending },                                     // ComfyUI's own queue
  settings: { idle_stop_min, fallback_preset },
  controls: true,                                                  // false: no console token, read only
  active: 2                                                        // this person's unfinished jobs
}
```

Preset:

```js
{
  id: 'video_fast', label: 'Quick video', description, engine: 'LTX-2.5',
  kind: 'image' | 'video', sound, uncensored, needsImage, estimateS,
  knobs: {
    negative: true, aspect: ['square', 'portrait', 'landscape', 'widescreen'] | null,
    seconds: { min, max, default } | null, quality: ['fast', 'normal', 'best'] | null,
    steps: { min, max } | null, enhance: true, image: true, seed: true
  },
  defaults: { aspect, quality, seconds? }
}
```

Job:

```js
{
  id, preset, label, kind, state, error, notice,      // notice: the console's word while waiting
  params: { prompt, negative?, aspect, quality, seconds?, seed, steps?, rewrite?, enhance?, image? },
  createdAt, startedAt, finishedAt, durationMs,       // ms since epoch; duration is ComfyUI's time
  estimateS, progress,                                // 0..1 from elapsed / estimate while running
  queuePosition, enhancedPrompt,                      // the prompt enhancer's text, when on
  source: 'ui' | 'agent',
  outputs: [{ id, name, kind: 'image' | 'video' | 'audio', mediaType, bytes, width?, height?, url }],
  input: { id, url } | null
}
```

`url` is `/api/studio/file?id=<id>`: use it as `<img src>` or `<video src>`.

## Presets

| id | Label | Engine (template) | Measured on node-1 |
| --- | --- | --- | --- |
| `image_fast` | Quick image | Qwen-Image 2.1 (`image_qwen_image_2_1_t2i`) | 30 to 40 s |
| `image_best` | Best image | FLUX.2 dev fp8 (`image_flux2_fp8`), turbo LoRA 8 steps unless quality best (20 steps) | 200 s at 20 steps |
| `image_edit` | Edit an image | Qwen-Image 2.1 edit (`image_qwen_image_2_1_image_edit`), one input image | about 45 s |
| `image_uncensored` | Uncensored image | Noct-Q V4: the Qwen-Image 2.1 graph with its UNet | 85 s |
| `image_edit_uncensored` | Uncensored edit | Noct-Q V4 in the edit graph (its UNet edits too), one input image | about 50 s |
| `video_fast` | Quick video | LTX-2.5 distilled (`video_ltx2_5_t2v`), with sound | 110 to 135 s for 5 s |
| `video_fast_from_image` | Quick video from an image | LTX-2.5 (`video_ltx2_5_i2v`) | same |
| `video_uncensored` | Uncensored video with sound | Sulphur 2 (LTX-2.3), text to video | 125 to 190 s |
| `video_uncensored_from_image` | Uncensored video with sound from an image | Sulphur 2, image to video | same |
| `video_h3` | MiniMax H3 video | MiniMax H3 33B with sound (`video_minimax_h3_t2v`), 8-step turbo LoRA when quality fast; community license: personal use, not in the EU, UK, US or South Korea | 5 s at 864x480 with sound: 150 s fast (8 steps, first run, models loading), 295 s normal (20 steps); best not measured |
| `video_h3_from_image` | MiniMax H3 video from an image | MiniMax H3 (`video_minimax_h3_i2v`) | 136 s fast for 5 s at 640x640 |
| `video_cinematic` | Cinematic video | Wan 2.2 14B (`video_wan2_2_14B_t2v`), lightx2v 4 steps unless quality best | about 740 s at 20 steps; the 4-step LoRA is the estimate's 200 s, not measured |
| `video_cinematic_from_image` | Cinematic video from an image | Wan 2.2 14B (`video_wan2_2_14B_i2v`) | same |

Lengths follow each model's rule: LTX-2.5 and Sulphur at 24 fps, `seconds * 24 + 1`
frames (8k+1, 121 for 5 s); Wan at 16 fps, `seconds * 16 + 1` (4k+1, 81 for 5 s); MiniMax H3 at 24 fps,
`seconds * 24` rounded up to 17k+5 (124 for 5 s).
`aspect` maps to the sizes each model likes (ResolutionSelector ratios for Qwen and
LTX, 1 MP and 0.9 MP; FLUX.2 1024x1024, 896x1152, 1152x896, 1344x768; Wan 640x640,
480x832, 768x576, 832x480; Sulphur 768x768, 576x1024, 1024x768, 1024x576). Edit and
Sulphur image-to-video keep the input image's size; LTX and Wan image-to-video take
the image's shape (nearest ResolutionSelector ratio, about 0.4 MP for Wan). `enhance` switches on the
template's own prompt enhancer (Qwen 3.5 for Qwen-Image, Gemma 4 for LTX-2.5);
`rewrite` decides when: `auto` (default) only for a prompt under 25 words, `on`
always, `off` never; the older `enhance: true | false` still means on or off.
The rewriter runs inside the driver ComfyUI on node-1 alone: it took 52 of
the 67 s of a pair edit (timed 2026-11-22), the edit without it 14 s.

## Both Sparks

In Studio mode the console can run a second ComfyUI on node-2 (the fast
presets' models only). `GET /api/studio` then lists
`workers` (node, proxy path such as `@node-2`, queue). The runner keeps at
most one job per worker in flight: each free worker, shortest queue first,
takes the oldest waiting job whose model files it has (read once per studio
session from that ComfyUI's `/models/<folder>` lists; the first worker has
them all). Every call for a job (upload, `/prompt`, `/history`, `/queue`,
`/view`, interrupt) goes to its worker through `/api/comfy/@<node>/...`, and
the job shows its `node`. An older console with no `workers` is one worker.

## Test set

`bench.js` holds known prompts (packshot, the same packshot as a video, a living
room that is then edited and animated by LTX and Wan, text in a picture, a
cinematic text to video), each with a fixed seed, run in two variants: `before`
(the idea as typed, enhancer off) and `after` (the idea through the prompt
generator, enhancer on). A run has its own queue and files under
`$DSH_HOME/studio-bench/<run>/` and a `report.json` with automatic checks (the
job finished, the right kind of file, the video length, sound, the input's
shape). Run it from the page (Test set tab) or a shell:
`node studio/bench.mjs [--cases a,b] [--variants after] [--stop]`.

## Agent tools

Registered with `ctx.tools.register(defineTool(...))`, like `redteam`, so every
chat of an admin has them:

- `studio_generate { preset, prompt, negative?, aspect?, seconds?, seed?, steps?, image?, start_studio?, wait_seconds? }`.
  `image` is a file path (relative to the chat's folder). Starts the studio when it
  is off (unless `start_studio: false`), then waits up to `wait_seconds` (300, at
  most 900). Done: the outputs are linked into `$HOME/studio/`, and the answer has,
  per file, its path, its harness URL and a markdown line (`![label](url)`) to show
  it; an image is also attached as an image block, shown in the chat and seen by
  the model, when the chat's model takes images. Not done in time, or the studio's
  start took the chat's model away (plan `fallback` before the fallback serves, or
  `stopped`): it returns the job id and state at once, and when the job ends the
  result is posted into the chat as a queued message (`sessionController.prompt`,
  mode `queue`), with the image for a model that takes images.
- `studio_status { job? }`: the studio's state, the presets and the person's last
  jobs, or one job with its files.

A tool call that waits holds no model slot: on Vertex Server, the model queue holds a
slot only while a model request streams.

## Graphs

`graphs/*.json` are API-format graphs (what `/prompt` takes), made by
`node studio/build-graphs.mjs` from the UI templates in `templates/`:

- the official templates of `comfyui-workflow-templates-json` 0.1.126, the version
  ComfyUI 423cbd2 pins in its requirements.txt;
- `sulphur2_i2v.json`: the workflow `Sulphur 2 (uncensored LTX-2.3) - image to
  video`, saved from ComfyUI.

`convert.mjs` does what ComfyUI's frontend does on Queue: subgraphs flattened
(`<instance>:<node>` ids), notes and muted nodes dropped, bypassed nodes passed
through, widget values mapped to input names with `/object_info`. The few patches
are in `build-graphs.mjs`: one input image for the edit, text to image for FLUX.2
(its template edits reference images: the ReferenceLatent nodes bypassed), and
Sulphur's text to video (its image injections bypassed, a size of its own).
`presets.js` only writes values into named node inputs.

`fixtures/object_info.json` is ComfyUI's `/object_info` for the classes the
templates use, from ComfyUI 423cbd2 with ComfyUI-Manager 4e4077b, KJNodes ab72eda
and LTXVideo 220e1d4, run with `--cpu` and
an empty file for each model installed on node-1, so the model lists are the
installed ones. To dump it again: check those commits out, install the
requirements into a venv with torch, create the empty model files (the names in
`graphs.test.mjs`, `INSTALLED`), run `python main.py --cpu --port 8189`, save
`curl localhost:8189/object_info`, keep the template classes (tooltips removed),
and run `node studio/build-graphs.mjs`.

## Environment

- `STUDIO_CONSOLE_URL`: the console, `SPARK_CONSOLE_URL` when unset.
- `SPARK_CONSOLE_TOKEN` (or `STUDIO_CONSOLE_TOKEN`): the console token, needed for
  every change and for the ComfyUI proxy.
- `STUDIO_MAX_GB`: gallery cap per person, 20.

On Vertex Server, the console variables reach admins' dsh only. On a dsh of your own, they are in your own environment.

## Test

`node --test plugins/studio/studio/test.mjs plugins/studio/studio/graphs.test.mjs` (in `npm test`): the routes
and tools against a stub console and ComfyUI on loopback; every graph and every
preset with every knob value against the `/object_info` fixture (classes, required
inputs, links and their types, combo values, model files on node-1), the frame
rules, and that the committed graphs are the conversion of the templates.

`plugins/studio/studio/client.test.mjs` (in `npm run test:browser`): the page in Chromium against
the real Host half and `fake-console.mjs`, a fake Spark Console and ComfyUI. The
flow: off, Start and generate, starting, running, gallery, sidebar mark, reuse,
start image, feed, delete, stop, and a refused start shown on the waiting job.

To try the page in a local dsh, run `node studio/fake-console.mjs --port 8790
--state off` and point `SPARK_CONSOLE_URL` at it (`--speed N` makes jobs and
starts N times faster).
