# End-to-end tests

`HarnessUITests` drives the app in the simulator against a real `dsh web`
(0.2.1-rc.5) whose model is a small OpenAI-compatible mock. Nothing touches
vertex.example.com. Without a sign-in link the UI tests skip themselves, so a
plain `xcodebuild test` still runs only the unit tests.

```sh
npm i @deepseek-ai/dsh@0.2.1-rc.5
e2e/run.sh
```

`e2e/run.sh` starts `e2e/mockllm.mjs` on :9999, boots dsh with
`e2e/cordis.patch.yml` (a `litellm` route to the mock, model `spark`) in a
scratch `DSH_HOME`, reads the printed `/?token=` link and passes it to the
test runner as `TEST_RUNNER_E2E_LINK`. The app signs in through the new
"Local harness link" field, the same way a person would.

The mock answers by keyword in the user's message:

| Message contains | Mock reply |
|---|---|
| anything else | reasoning, then Markdown with bold, a Swift block and a list |
| `BASH` | a `bash` call that asks for `danger-full-access` (approval card) |
| `ASK` | an `ask_user_question` call (question card) |
| `TODO` | a `todo_write` call (status panel) |
| `EDIT` | a `write` of a new `notes-*.md` (Changes and diff) |
| `SLOW` | a slow reply, for Stop |

What the suites cover:

- `EndToEndTests`: sign-in, Markdown reply, approve and reject a command,
  answer a question, model and permission sheet, slash commands, stop a
  turn, files and file viewer, changes, pin from the session menu, drawer
  and workspaces, settings and a harness settings form, plugins, and the
  keyboard closing when the drawer opens (menu button and edge swipe).
- `ScreenshotTour`: every screen in light and dark, attached to the result
  bundle as `<screen>-<light|dark>` (screenshots are not kept in the repository).

Reconnecting after dsh restarts was checked by hand: the app shows
"Reconnecting… tap to retry" while dsh is down and recovers on its own when
it comes back, without signing in again (`offline-*` and `reconnected-*`).
