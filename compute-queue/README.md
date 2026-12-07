# Model queue

`@local/compute-queue` is part of the core. Every model request of a person's
dsh waits for a slot of the shared scheduler before it goes out, and holds it
through its last streamed chunk (`scheduler-client.js`, `scheduledStream`). The
gate runs the scheduler for everyone (`gate/compute.mjs`, built on
`scheduler.js`); without it, the bundle keeps a scheduler local to the profile.

Each loaded Spark model has its own slots (`identity.js`, `placementFor`). The
cloud models the same LiteLLM serves (`claude-platform/…`, `chatgpt/…`, any
route that is not `spark…` or `jev…`) and the second model run in their own
`cloud` place: they never wait for a Spark that is switching recipes, and a
person's limit of requests at once counts Spark and cloud requests apart, so
Spark streams never hold back a chat switched to a cloud model.

The line above the composer (`client.js`) says what a running chat waits for:
a slot, a model that is loading, a retry. When a second model is set up, it
offers to put the chat on it while the Sparks serve nothing
(`/api/compute/wait`, `/api/compute/act` with `second.use` / `second.back`).

The bundle provides the `vertexCompute` service (`{client, home, retries,
identity}`): the Compute lab plugin (vertex-plugins `plugins/compute-lab`)
reads the queue and runs its evaluations through it. `identity.js` is the
`serving` contract of the model servers (gate/plugins.mjs), `evaluation.js` the
checks the test set (gate/testset.mjs) and the lab share.
