# Apps: iPhone, iPad and Mac

The Vertex apps are native clients of a Vertex Server. They hold no settings of their own: models, plugins and people all come from the server. One app signs in to one server at a time.

## Getting the apps

| App | Where | Notes |
| --- | --- | --- |
| Mac (`Vertex-X.Y.Z.dmg`, macOS 14 or later) | Built from [`ios/`](../../ios/README.md): the [`apps` workflow](../../.github/workflows/apps.yml) keeps an ad-hoc signed DMG of every change as a workflow artifact, and `ios/scripts/build-mac-dmg.sh` builds one on any Mac | Ad-hoc signed unless you sign it with your own Developer ID (`MAC_SIGN_IDENTITY`, `APPLE_TEAM_ID`). A signed release published as `apps-vX.Y.Z` on GitHub Releases of `APP_RELEASES_REPO` is what the Mac app's update check reads. |
| iPhone and iPad (iOS 17 or later) | Built from [`ios/`](../../ios/README.md) with Xcode and XcodeGen, signed with your own team | Not on the App Store. |

The source of the apps is in [`ios/`](../../ios/README.md). The bundle identifiers default to `dev.vertex.harness` (iPhone and iPad) and `dev.vertex.mac` (Mac); change them, and pick your own signing team, before you sign a build. The browser works everywhere without an app: open `https://<PUBLIC_HOST>`, and on a phone use "Add to Home Screen" for an installed web app with notifications.

## Connecting an app to your server

1. Open the app. The first screen is **Connect to your server**.
2. Type the address, the same as `PUBLIC_HOST`: `vertex.example.com` (no scheme means `https://`; a port works too: `vertex.example.com:8443`).
3. The app asks `https://<address>/__harness/api/server` whether it is a Vertex server and whether sign-in is set up. It shows the server's name (`VERTEX_NAME`).
4. Press **Sign in with GitHub**. The app opens the server's sign-in in a secure browser sheet; after GitHub, the server hands the session back to the app, encrypted for that device only (`harness://auth`).
5. If an admin has not let you in yet, the app says so; once they do in Settings > User access, sign in again.

To move to another server: Settings, Server, **Change server**.

## What the server must provide

- **A valid HTTPS certificate** for `PUBLIC_HOST` (Caddy in the install compose gets one from Let's Encrypt). iOS and macOS refuse self-signed certificates.
- **GitHub sign-in set up** ([GitHub sign-in](github-sign-in.md)). Until then the app says the server's GitHub sign-in isn't set up yet.
- **The same address the server knows itself by.** The app must use `PUBLIC_HOST`, not an IP address or another name for the machine: the sign-in, its cookies and GitHub's callback are tied to that name.
- **Notifications**: the apps notify locally while they run (approvals, questions, finished answers); the installed web app uses web push from the server. Nothing to set up on the server.

## Reopening projects

The apps reuse the project list for 30 seconds and recent project details for 15 seconds. Older results stay visible while the app checks for changes. To see the latest list immediately, pull down in Projects on iPhone or iPad, or select the refresh button beside Search on Mac.

After a restart, the app can show a list preview up to 24 hours old once it confirms the account and server. Opening a project still needs a full project record from the server. The preview excludes chat messages, files, folder paths and project instructions. Signing out clears the cache.

## Finding your way around on Mac

The sidebar keeps **New session** or **New chat** at the top and panel links above the account menu. Only the session list scrolls. If the window is too short to show every panel, open **More** to find the remaining links. In Code, pick the environment and repository or folder below the message box. The message column adapts as you resize the sidebar or open a side panel.

## Managing plugins on Mac

Open **Settings → Plugins setup** to choose several plugins together. If your server enables Custom plugin markets, **Plugins → Discover** lists available plugins and **Plugins → Updates** shows newer compatible versions across your indexes. Choose **Update** beside one plugin or **Update all** to apply them in dependency order. Review the results before retrying a failed update.

Admins can open **User access**, **Brand** and **Plugins for everyone** under **Administration** in Settings. Use **Plugins for everyone** to manage [shared versions and automatic plugin updates](plugins.md#plugins-for-everyone). **Settings → Updates** controls the Mac app itself.

## Admin-only views

Some plugin views show in the apps for admins only, when the server is set up with them: the Steel browser panel (Steel browser plugin), the model servers' panel (Sparks plugin). Without those plugins the buttons are not shown.

## Common problems

| The app says | Meaning | Fix |
| --- | --- | --- |
| "Couldn't reach that server" | DNS, firewall, or the server is down. | Open `https://<address>` in Safari on the same device. Check `docker compose ps`. |
| "That address answers, but it isn't a Vertex server" | Something else answers there (another site, a proxy page). | Check your reverse proxy sends `/__harness/*` to the server. |
| Sign-in loops back to the start | The address in the app differs from `PUBLIC_HOST`, or the GitHub App's callback URL is out of date. | Use exactly `PUBLIC_HOST`; see [GitHub sign-in](github-sign-in.md#changing-or-replacing-the-app). |

More in [Troubleshooting](troubleshooting.md).
