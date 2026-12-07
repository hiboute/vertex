# train: fine-tuning on the Sparks with Unsloth Studio

> **On a dsh of your own.** Needs a Spark Console with `train.py` and Unsloth Studio: set `SPARK_CONSOLE_URL` and `SPARK_CONSOLE_TOKEN` before starting dsh. Until they are set, the Train row opens a page that lists them.

A DeepSeek Harness bundle (admins only on Vertex Server): the Train row of the sidebar opens a page
with three tabs, Configure, Current run and History (design A, 2026-12-06).
Training runs on a DGX Spark's GPU, never on the machine that runs dsh: the Spark
Console (its `train.py`) pauses the models on that Spark,
starts Unsloth Studio there headless, drives its training API, exports the
results and puts the models back. This bundle only talks to the console, server
side, with the console token; the browser never sees either.

## A run

1. Configure: a base model (one of the Spark Library, or a Hugging Face id),
   the method (QLoRA, LoRA or full fine-tuning), a dataset (an uploaded CSV,
   JSONL, JSON, Parquet, TXT or MD file, or a Hugging Face dataset), the
   parameters (Simple or Advanced, prefilled from Unsloth Studio's per-model
   defaults) and the outputs (LoRA adapter, merged model, GGUF).
2. The Run preview asks the console what a start would do (`train_plan`): the
   memory it needs, which Spark, which model it pauses or moves.
3. Start training (`train_start`). The console queues it if the Sparks are busy.
4. Current run shows the step, loss curve, ETA and memory peak, with Stop (Studio
   saves at the next step) and the Studio log.
5. Outputs: the LoRA adapter in `train/adapters/<name>` on the Spark, the
   merged model in the Spark Library (loadable from the Spark Console like any
   model), the GGUF next to the adapter.

Load YAML and Save YAML use Unsloth Studio's config format (model, data,
training, lora sections), so a config moves between Studio and this page.

## Host API (behind dsh's own sign-in)

See the comment at the top of `index.js`. The Mac and iOS apps use the same
routes, so the three stay the same.

## Env

`SPARK_CONSOLE_URL`, `SPARK_CONSOLE_TOKEN` and the Cloudflare Access service
token pair (on Vertex Server, handed to admins only). Without the token the page can
watch but not act.

## Tests

`node --test plugins/train/train/train.test.mjs` (no dependencies).
