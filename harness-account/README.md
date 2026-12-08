# harness-account: Settings -> Account and Settings -> User access

Adds two sections to dsh's Settings dialog. Client only: the data comes from
the harness gate (`gate.mjs`), which sits in front of every person's dsh.
Styling uses the `--dsw-alias-*` theme tokens, so it follows the active theme.

## Account

The GitHub account signed in to the harness (avatar, name, @login, role),
Notifications, Quiet for a while, Signed-in browsers, Download my data and
**Sign out** (POST `/__harness/logout`), from `GET /__harness/api/me`. Admins
also get **User access** (it opens the section below) and **Status**.

## User access (admins only)

Registered only when `/__harness/api/me` says the person is an admin; the gate
checks the role again on every call, so a member who calls the API gets 403.
It shows:

- **Allow** a GitHub username (`POST /__harness/api/users`), and the GitHub
  accounts **waiting for access** (they tried to sign in), allowed or
  dismissed (`POST` / `DELETE /__harness/api/users/requests/<id>`).
- **Teams**: create, rename and delete them (`POST /__harness/api/teams`,
  `POST` / `DELETE /__harness/api/teams/<id>`).
- **People**, with a filter for one team or for the people in no team. Each
  person: avatar, name, @login, Admin or Member, when they were last seen,
  their chats and tokens of the last seven days, their teams (added from a
  menu, taken out with the cross; `POST /__harness/api/teams/<id>/members`,
  `DELETE /__harness/api/teams/<id>/members/<login>`), their limits against
  what they use now (`POST /__harness/api/users/<login>/limits`), Make admin or
  Make member (`.../role`), Sign out everywhere (`.../signout`) and Remove
  (`DELETE /__harness/api/users/<login>`, with `?deleteData=1` when "Also
  delete their files" is ticked). Nobody changes, signs out or removes
  themselves here, and the admins named in `HARNESS_ADMINS` cannot be
  demoted or removed.
- **Limits per person**: what answers at once and tokens per day mean, and
  the defaults of the deployment.

### Teams

A team has a fixed id, a name (60 characters at most, unique without regard
to case) and its members; a person can be in several teams. The gate keeps
them in `/data/auth/teams.json`, next to `users.json`:

```json
{ "teams": { "t1a2b3c4d5e": { "id": "t1a2b3c4d5e", "name": "Design", "members": ["bob"], "createdBy": "alice", "createdAt": "2026-12-08T10:00:00.000Z" } } }
```

Teams only organize the list: they give no rights and set no limits (each
person's own limits still come from their row). Removing a person takes them
out of every team; deleting a team leaves its people on the list. Every
change is written to the audit trail.

### Getting there

The Account section's **User access** button opens Settings at this section.
The gate's old People page address, `/__harness/admin`, now sends an admin to
`/?settings=harness-users`: this bundle reads `settings=<section id>` from the
address once, takes it out of the address, and opens Settings at that section.
