# harness-account: Settings -> Account

Adds an **Account** section to dsh's Settings dialog: the GitHub account signed
in to the harness (avatar, name, @login, role), **People** for admins (the
gate's `/__harness/admin` page) and **Sign out** (POST `/__harness/logout`).

Client only. The data comes from the harness gate (`gate.mjs`), which sits in
front of every person's dsh, through `GET /__harness/api/me`. Styling uses the
`--dsw-alias-*` theme tokens, so it follows the active theme.
