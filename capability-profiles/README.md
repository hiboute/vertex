# Capabilities and on-demand tool discovery

`@local/capability-profiles` adds **Capabilities** to the sidebar. Create a
profile, select exact connector operations, and bind it to a blank session.
Automations and mission workflows can select the same profile before sending
their first prompt. Profiles are versioned; a session retains its snapshot even
when the profile is edited or deleted. A started session cannot change policy.

Limited profiles allow selected MCP tools and a small fixed set of conversation
tools. A global monotonic `ctx.tools.guard` checks each native and nested tool
dispatch, including scoped tools and tools registered after binding. Shell,
filesystem, arbitrary code, delegation, and configuration tools are withheld
to prevent alternate local execution paths. Use the Standard preset for a
limited session; PTC's `run_code` transport is intentionally unavailable.
Descendants inherit the parent's snapshot, including after a restart.

A limited profile saved with `conversationTools: false` allows only the tools
it lists: no question to a person, no goal, no todo list, no discovery. It is
for a session nobody sits in front of (a Foundry run has one tool, its
hand-in). The host still lists to the model the conversation tools a preset
brings, and every call to one is refused. A refused call is refused before any
other listener of `tools/pre-execute` runs, so it never becomes a question to
a person. No form offers this field; a profile saved without it reads as
before.

This is a tool capability boundary, not an OS sandbox or an argument policy for
an arbitrary MCP server. A selected connector operation retains the authority
of that operation: do not grant a generic remote execution or HTTP tool when
that authority is unwanted. Existing unrestricted sessions keep their behavior.

On-demand discovery is independent of enforcement. With it enabled, registered
global MCP tools are hidden from the session's initial catalog. The model calls
`capabilities_discover` with a query; the tool returns up to 20 permitted schemas
and exposes those same stable tool names. Each child has its own discovered
catalog. Discovery never adds an operation to a limited permission snapshot.
Preset-local tools retain their own catalog, but still pass through the guard.

## API

Authenticated dsh endpoints:

- `GET /api/capability-profiles/state?sessionId=...` returns profiles, session
  summaries, registered connector tool metadata, safe tool names, and bindings.
- `POST /api/capability-profiles/act`: `profile.save` with `profile` (`name`,
  `mode`, `tools`, `lazyTools`, and `conversationTools: false` on a limited
  profile that leaves the conversation tools out) and optional
  `id`/`revision`; `profile.delete` with `id`/`revision`; `session.bind` with
  `sessionId`/`profileId` (`null` for default before work begins); and
  `session.discover` with `sessionId`/`query`/`limit`.

Host service `ctx.vertexCapabilities` exposes
`bindSession(sessionId, profileId, {lazyTools}?)`, `effectiveSession(sessionId)`,
`profiles()`, and `discover(agent, queryOptions)`. Callers specifying a profile
must fail if the service is missing; never silently run an unrestricted task.

State lives at `$DSH_HOME/capability-profiles/state.json` (0600, directory 0700).
Reads and atomic writes fail closed. No secret values are stored or returned.

## Validation

`node --test capability-profiles/test.mjs` covers exact grants, dispatch denials,
late registrations, catalog reduction/discovery, descendant inheritance,
immutable revisions, stale writes, durable locking, corrupt storage, input
validation, and a profile without conversation tools (each one refused, and
refused before a listener that would ask a person). Full profile and browser integration is tested by the roadmap's
integration checks against pinned dsh 0.2.1-rc.5.
