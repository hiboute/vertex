# End-to-end tests

Run the local web profile with the repository's mock model on an iPhone
simulator. From the repository root, set `DEST` to the name or ID of an
installed iPhone. Install dsh if it is missing, or point `DSH_BIN` to the
installed executable.

```sh
npm install --no-save @deepseek-ai/dsh@0.2.2-rc.5
DEST="platform=iOS Simulator,name=iPhone 18 Pro" ios/e2e/run.sh \
  -only-testing:HarnessUITests/EndToEndTests -only-testing:HarnessUITests/ScreenshotTour
```

`ios/e2e/run.sh` starts both servers on dynamically assigned loopback ports.
It creates a temporary home, profile and workspace unless you set `E2E_DIR`.
The tests run serially. The first test signs in with the local server link
and the following tests reuse that simulator session. The wrapper passes
the link and workspace to the test runner and stops both servers on exit.

The plain dsh profile opens Code. Wait for the feature list to load before
using the composer. An empty, idle composer shows Talk. The offline UI tests
can run without either server. The system sign-in test separately requires a
local test gate via `TEST_RUNNER_E2E_GATE`.

The mock responds to keywords in the message.

| Message contains | Mock reply |
|---|---|
| anything else | reasoning, then Markdown with bold, a Swift block and a list |
| `BASH` | a `bash` call that asks for `danger-full-access` (approval card) |
| `ASK` | an `ask_user_question` call (question card) |
| `TODO` | a `todo_write` call (status panel) |
| `EDIT` | a `write` of a new `notes-*.md` (Changes and diff) |
| `SLOW` | a slow reply, for Stop |

## Coverage

`EndToEndTests` exercises local sign-in, Markdown rendering and positioning,
command approval and rejection, questions, model settings, slash commands,
stopping a turn, files, changes, renaming, pinning, archiving, workspace creation, settings,
plugins and keyboard dismissal with the drawer.

`ScreenshotTour` captures light and dark screenshots as named attachments in
the Xcode result bundle under `ios/build`.
