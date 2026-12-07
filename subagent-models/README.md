# Sub-agents on another model

`@local/subagent-models` adds a **Sub-agents** chip to the composer toolbar,
next to the permission mode. It reads "Custom subagents: Off" until the person picks
a model; the menu lists Off, then every model of the LLM runtime except the
chat's own, grouped by provider. It is there on a new chat too: a choice made
before the first message is kept by session id and applied when the chat's
agent is created.

While on, the main agent (usually `litellm/spark`) reads a short note at each
step: it may hand self-contained, heavier sub-tasks (research, a scoped
implementation, a review, long reading) to the `subagent` tool with the chosen
`provider` and `model`, with a complete prompt, and keep quick steps itself.
Results come back on their own.

## How it works

dsh's `subagent` tool accepts `provider` and `model` only for the routes dsh
authorizes. How it authorizes them changed between releases, and the bundle
reads which one it runs on from the `subagentModelSelection` service (no
version check):

- **Live setting** (dsh 0.2.3 and later; the service has `allowedRoutes()`):
  the tool reads Settings > Plugins > Subagent (profile entry
  `subagent-model-selection-settings`) at each call. Switching a chat on adds
  every route the chip offers, plus the chat's own, to that setting through
  `ctx.settings` and turns it on; routes the person had already allowed stay
  as they are, and routes stored while the setting was off are kept. The
  routes the bundle had to add are recorded as *granted* in the store. No
  Session event is written. The setting is Host-wide, so the change shows in
  Settings and in `list_subagent_models` for every chat.
- **Session policy** (dsh 0.2.2): the tool reads the routes a Session's
  `subagent/model-selection-policy` event lists (log-only; the first one
  counts forever; children inherit it when created). Switching a chat on
  appends one listing every route of the runtime plus the chat's own, so the
  person can change model later without a new policy.

A monotonic `ctx.tools.guard` (and a prepended `tools/pre-execute` listener)
then keeps routes to the chats that picked them, with a message the model can
act on: with the Session policy, any route other than the chat's own and the
chosen one is refused; with the live setting, only the granted routes are
(a route the person allowed in Settings themselves is left to dsh).
Sub-agents follow the choice of their root chat; their chip is read-only.

## Fallback when a sub-agent declines

A sub-agent on the chosen model that declines its task is moved, once, to the
chat's own model in the same session, and continues there. Three cases count:

- its final answer is a refusal ("I'm sorry, but I can't help with that",
  "against my guidelines", "Je ne peux pas vous aider"...), read only near the
  start of a short answer (under 2,400 characters) so a long report that quotes
  such a sentence is not one;
- its final answer is empty (no text, no tool call);
- its model request fails for good (a content-policy block, an auth or quota
  error...) once every retry policy has given up. A person stopping it does
  not count.

dsh records the switch (`model/selection`, with its own "[model changed]"
notice) and the sub-agent reads a short note (source
`vertex-subagent-fallback`) telling it to carry out the original task. The main
agent receives one result, from the model that did the work. Each fallback is
logged and audited (kind `capability`). If the chat's own model also declines,
that answer stands.

With the Session policy, a chat that already has a policy lacking the picked
model (for example dsh's Settings > Plugins > Subagent was on when it started)
refuses the pick: start a new chat. With the live setting, a pick is refused
(409) when the setting cannot be written from the Host (no `settings` service
or no `subagent-model-selection-settings` entry, or a profile that refuses
writes); allow the route in Settings > Plugins > Subagent instead. Switching a
chat off, or every chat, leaves the granted routes in the setting: the guard
keeps refusing them in chats that did not pick them.

Routes: every provider of the person's profile. Cloud models show once the person
has added their provider in Settings -> Models. Nothing is hardcoded
here; with no other model the chip does not show. The chat preset has no
`subagent` tool, so no note is added there.

## API

- `GET /api/subagent-models/state?sessionId=` returns `{routes: [{provider,
  model, name, providerName, allowed}], parent, choice: {enabled, provider,
  model}, readOnly, fixed}`.
- `POST /api/subagent-models/act {sessionId, enabled, provider?, model?}`
  (header `x-harness: 1`). 400 for a route not offered, 409 for a sub-agent
  session or a fixed policy without the route.

Choices (and, with the live setting, the granted routes) are stored in
`$DSH_HOME/subagent-models/sessions.json`; a file that cannot be read counts
as "all off". Changes, including each write to the Host setting, are audited
(kind `capability`).

Tests: `node --test subagent-models/test.mjs` (unit),
`tests/subagent-models-runtime.test.mjs` (pinned dsh and Chromium;
`VERTEX_TEST_SCREENSHOTS=<dir>` saves the chip and menu screenshots) and
`tests/subagent-models-openai.test.mjs` (dsh against a local
OpenAI-compatible server with two models: the sub-agent's requests reach it as
the picked model). Both runtime tests accept `VERTEX_TEST_MODULES=<dir>` to
run another dsh release (0.2.2-rc.5 and 0.2.3-alpha.4 pass).
