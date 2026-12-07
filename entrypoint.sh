#!/bin/sh
# Starts the harness gate (gate.mjs), which signs people in with GitHub and
# runs one dsh per person, each as its own Linux user (see the compose header).
#
# Runs as root, for two things only: making each person's folders theirs alone
# and starting their dsh under their own uid. The gate prepares each profile
# with profile-setup.sh, as that person, before their dsh starts.
#
# Layout on the data volume:
#   /data/auth            root 0700: the gate's sign-in state (gate/store.mjs)
#   /data/dsh, /data/home the first admin's dsh state and HOME, as before the
#                         sign-in existed (uid 1000, `node`), so their sessions,
#                         repositories and worktrees keep their paths
#   /data/users/<login>/  everyone else: dsh/ and home/, their uid only
set -eu

mkdir -p /data/auth /data/users /data/dsh /data/home/workspace
chown root:root /data /data/auth /data/users
chmod 0755 /data
chmod 0700 /data/auth
chmod 0711 /data/users
chown node:node /data/dsh /data/home
chmod 0700 /data/dsh /data/home

cd /data
exec node /opt/harness/gate.mjs
