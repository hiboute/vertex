/**
 * artifacts/kinds: the editable kinds of artifact besides Docs (docs.js), as the Claude app's
 * "Make something new": Slides, Sheets, Design, Data, Whiteboard. Each kind is one module here
 * (server: <kind>.js; web: <kind>.client.js, pasted into ../client.js by
 * scripts/build-artifacts-client.mjs; iPhone, iPad, Mac: ios/Harness/UI/<Kind>Editor.swift).
 *
 * A kind's version is JSON (store type <kind>, file <slug>.<kind>.json). Its module exports
 * createKind(deps), deps = {service, where, optional, home, ask, comments}:
 *   service()            project-memory's store; service().artifacts: publish, update, transform, item, bytes, rename
 *   where(session)       {sessionId, cwd, projectId} of an agent session
 *   optional(name)       a service of the host, or undefined
 *   ask(view, text)      sends text to the artifact's chat (made if needed); -> {sessionId}
 *   comments             comment threads by artifact id (docs.js createComments)
 * and answers {type, toolName, tool() (a defineTool spec, or null), routes(route, body),
 * preview(id) (what the Artifacts page card draws, or null), page(text, {title, date}) (a
 * whole HTML page for the shared link and Open, or null)}.
 * Routes live under /api/artifacts/<kind>/..., with POST /api/artifacts/<kind>/create {title, projectId}.
 */
import * as data from './data.js';
import * as design from './design.js';
import * as sheet from './sheet.js';
import * as slides from './slides.js';
import * as whiteboard from './whiteboard.js';

export const KIND_MODULES = [slides, sheet, design, data, whiteboard];
export const KIND_TYPES = KIND_MODULES.map((m) => m.TYPE);

/** Pages by kind, for render.js: set once the kinds are made. */
export const KIND_PAGES = new Map();
