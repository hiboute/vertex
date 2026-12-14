# Isolation between people

Several people can share one Vertex Server. This page says what keeps one person's agent away from another's, and away from the server's own secrets and network, and what it does not cover.

## What each person gets

- **Their own Linux user.** The gate starts each person's dsh as a user of its own (uid 200001 and up). Their folders (`/data/users/<login>`) are readable by that user only, so another person's agent cannot read their chats, settings, repositories or GitHub token, nor the environment of their processes.
- **Their own dsh.** Each dsh listens on its own loopback port and answers only the gate, with a secret no other person sees.
- **Their own temporary folder.** `TMPDIR` is `~/.tmp` in their home, and their programs start with umask 077: what an agent writes there, or in `/dev/shm`, stays theirs. `/tmp` itself is still shared, so a file written there by its full path is visible to others.
- **No deployment key.** The model keys stay in the gate. A person's agent gets the gate's loopback model route (`VERTEX_MODEL_PROXY_PORT`) and a key of its own that works only there, ends when their dsh stops, and is worthless outside the server. Model rows in a person's profile that use one of those keys (`apiKeyEnv`) and still point at LiteLLM, their own rows included, are moved to the route at start, even with `CONTEXT_SYNC_SECONDS=0`. Admins' legacy `SUBAGENT_API_KEY` goes through the route the same way.
- **No internal network.** People's agents reach the internet and loopback, not the private network the container is on: on a Docker host, every other container of that network, the database of a control panel, the cloud's metadata address (`VERTEX_NETWORK_POLICY`). Admins' agents also reach the services their admin-only plugins use.
- **A share of the disk.** Over `PERSON_DISK_GB`, a member's new model requests are refused until they free space; while the volume is almost full, every member's are.
- **Limits per chat** on memory, processes and processor time (`SESSION_*`), and per person on model requests and tokens (People page).

## What it does not cover

- **Who has an account.** Every person can list `/data/users` and read `/etc/passwd`, which name everyone's login. dsh needs to open `/data/users` to save the images sent with a prompt; the folders inside stay theirs only.
- **The process list.** Every person can see the command lines of every process in the container (others' agents' commands included). Do not put secrets in command lines.
- **Memory and processes of the whole container** are shared. A chat over its limits is stopped, but several chats of one person together can still crowd others.
- **Admins** are trusted: their agents get the deployment's admin-only variables, and admins manage everyone.

Running each person's agent in a container of its own, which covers those three points, is planned.
