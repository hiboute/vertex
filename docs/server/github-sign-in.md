# GitHub sign-in

Vertex Server signs people in with GitHub only. It uses a **GitHub App** (not an OAuth App) for two things:

- **Sign-in**: who someone is (their GitHub login), checked against the list of people in Settings > User access.
- **Git access**: each person's agent clones, pushes and opens pull requests with that person's own GitHub user token, which the gate refreshes before it expires (GitHub App user tokens last 8 hours). No shared token, and no GitHub secret in `.env`.

One app serves the whole server. Its keys live in the data volume, in `/data/auth/github-app.json` (root only, mode 0600).

## The one-click way (recommended)

1. Start the server ([Quick start](quick-start.md)) and sign in to github.com as one of the logins in `VERTEX_ADMINS`.
2. Open `https://<PUBLIC_HOST>`. While no app exists, the sign-in page shows **Set up GitHub sign-in**, which opens `/__harness/setup`. Press **Create the GitHub App**. The page sends GitHub an [app manifest](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) with every setting below filled in.
3. On GitHub, keep or change the name and press **Create GitHub App**. GitHub sends you back to `/__harness/setup/done`, which hands the app's id, client id, client secret and private key straight to the gate.
4. You are taken to sign in, then to GitHub's **Install** page for the app: install it on your account, on all repositories or the ones the agents may work on. Everyone who signs in later is sent there after their first sign-in.

The setup page creates the app on **your personal account**. For an app owned by an organization, use the manual way below.

Who may set it up: while no app exists, anyone can open the setup page, but the server keeps the app GitHub creates only when its owner is an admin: one of `VERTEX_ADMINS` (compared without regard to case), or an admin kept from before. A server with no admin at all (`VERTEX_ADMINS` empty) is first come, first served: the app is kept and its owner becomes the admin. An app created on any other account is not kept: the page says so, and asks to delete that app on GitHub. So a stranger who reaches a new server first cannot claim it. Once the app exists the page only says which app is in use.

To create the app on an account that is not in `VERTEX_ADMINS` (a bot account, say), use the one-time link the gate logs at each start while no app exists; whoever holds its key is trusted, whatever account the app lands on:

```sh
docker compose logs harness | grep -o '/__harness/setup?key=[A-Za-z0-9_-]*' | tail -n1
```

The key changes at each start until the app exists; use the newest one. With Cloudflare Access on, an email in `ACCESS_EMAILS` is trusted the same way.

## The settings the app has

If you create the app yourself, or check one that exists, these are the settings the gate expects. `<host>` is your `PUBLIC_HOST`.

| GitHub App setting | Value |
| --- | --- |
| GitHub App name | anything unique on GitHub, e.g. `Vertex (<host>)` (default from `VERTEX_GITHUB_APP_NAME`) |
| Homepage URL | `https://<host>` |
| Callback URL | `https://<host>/__harness/auth/callback` (exactly one) |
| Expire user authorization tokens | on (the default) |
| Request user authorization (OAuth) during installation | off |
| Enable Device Flow | off |
| Setup URL (Post installation) | `https://<host>/__harness/auth/installed` |
| Redirect on update | on |
| Webhook: Active | off (URL may stay `https://<host>/__harness/hook`) |
| Where can this GitHub App be installed? | Any account (people install it on their own account) |

Repository permissions:

| Permission | Access | Used for |
| --- | --- | --- |
| Metadata | Read-only | required by GitHub |
| Contents | Read and write | clone, commit, push |
| Pull requests | Read and write | open and update pull requests |
| Issues | Read and write | read and comment on issues |
| Workflows | Read and write | push changes under `.github/workflows` |
| Checks | Read-only | show CI results |
| Commit statuses | Read-only | show CI results |
| Actions | Read-only | show workflow runs |

No account permissions, no organization permissions, no event subscriptions.

## The manual way

Use it for an app owned by an organization, on GitHub Enterprise Server, or to reuse an existing app.

1. Create the app at `https://github.com/settings/apps/new` (personal) or `https://github.com/organizations/<org>/settings/apps/new` (organization), with the settings above.
2. On the app's page, note the **App ID**, the **Client ID** and the app's **slug** (the last part of `https://github.com/apps/<slug>`). Generate a **client secret** and a **private key** (a `.pem` file).
3. Write `github-app.json` on the server (never commit it):

   ```json
   {
     "id": 123456,
     "slug": "your-app-slug",
     "name": "Vertex (vertex.example.com)",
     "owner": "your-login-or-org",
     "clientId": "Iv23...",
     "clientSecret": "<client secret>",
     "privateKey": "-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n",
     "webhookSecret": null
   }
   ```

   `privateKey` is the whole `.pem` file with its line breaks written as `\n`.
4. Copy it into the volume and restart:

   ```sh
   docker compose exec -T harness sh -c 'umask 077; cat > /data/auth/github-app.json' < github-app.json
   docker compose restart harness
   shred -u github-app.json   # or delete it some other way
   ```

5. Open `https://<host>` and sign in.

## GitHub Enterprise Server

Set `GITHUB_URL` (for example `https://github.example.com`) and `GITHUB_API_URL` (`https://github.example.com/api/v3`) in `.env`, and create the app manually on that server. See [Configuration](configuration.md#server-and-sign-in).

## Changing or replacing the app

- **Rename the address** (`PUBLIC_HOST`): update the Callback URL, Homepage URL and Setup URL in the app's settings on GitHub, then `docker compose up -d`.
- **Start over**: delete the app on GitHub, then remove `/data/auth/github-app.json` (`docker compose exec harness rm /data/auth/github-app.json`) and restart; the sign-in page offers **Set up GitHub sign-in** again. People keep their chats and files; they sign in again and install the new app.
- **Leaked client secret or key**: generate a new one on the app's page, put it in `github-app.json` as above, restart, then revoke the old one.

## Optional: Cloudflare Access in front

The gate can also require a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) token on every request, on top of the GitHub sign-in: set `ACCESS_TEAM_DOMAIN` and, as needed, `ACCESS_AUD`, `ACCESS_EMAILS`, `ACCESS_SERVICE_TOKENS` and `ACCESS_SERVICE_TOKEN_USER` ([Configuration](configuration.md#cloudflare-access-optional)). Leave them unset otherwise. The apps support it: they go through the same Access sign-in as the browser.
