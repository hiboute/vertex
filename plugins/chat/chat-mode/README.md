# chat-mode

Plain conversations with the model, like the Claude app: no repository, no
files, no shell, no sandbox. Web search and page reading stay.

## What a person sees

- A **Chat / Code switcher** (two icons) in the sidebar's logo row, as in the
  Claude app. The choice is kept per browser.
- **Chat**: the sidebar lists chats only, under a "Chats" header, and its New
  Session button reads "New chat". A chat's composer says "Ask anything" and has
  no workspace, mode or permission pickers.
- **Code**: the sidebar is the usual session tree, without the chats.
- Opening a session moves the switcher to its mode.

## How it works

- **Host** (`index.js`):
  - `GET /api/chat-mode/space` names the folder and makes nothing; `POST` makes `$HOME/chats` (or `CHAT_MODE_DIR`) and
    registers it as the workspace "Chats", never a repository. Each person has
    their own `$HOME` on the data volume (gate/users.mjs).
  - The guard: an agent whose session runs the `chat` preset gets every global
    tool masked except `web_search`, `web_fetch` and the read-only `project_memory` (`KEEP`). It is applied when
    the agent is created and again before each step (prepended), so a tool
    registered after the chat started is masked too, at `tools/change`; a call guard refuses any other global tool when it would run. A guard that throws before a step
    refuses the step.
  - `vertexChatTools` (a Cordis service): `allow(test)` keeps in every chat the
    global tools whose name `test` accepts, and returns the undo. The Steel
    browser bundle keeps its Steel MCP tools this way (admins, where
    STEEL_API_URL is set), so a chat can drive the browser its sidebar tab shows.
- **Preset** (`cordis.patch.yml`): `chat`, a complete persona prompt (no
  runtime context about files or shell), time context, the web tools and
  compaction.
- **Client** (`client.js`):
  - the switcher and the sidebar filter (a stylesheet built from the session and
    workspace lists, keyed on `data-row-key`);
  - `window.__vertexNewChat(options)` starts a chat (the Projects page uses the
    preset directly);
  - the composer look per chat session.

## Switch

`/__harness/switches` → "Chat mode": the gate refuses `/api/chat-mode` and puts
the marker row "Chat mode" in its `harness-switched-off` meta tag, which the
client reads to leave the switcher out. Chats already started go on, still
masked to web search.

## Tests

`node --test plugins/chat/chat-mode/index.test.mjs` (in the unit group).
