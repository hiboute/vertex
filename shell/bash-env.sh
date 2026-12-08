# BASH_ENV of the harness (set in the Dockerfile, passed by the gate): every
# non-interactive bash, which is how dsh runs the agent's shell commands,
# sources this first. A session started in an environment gets
# DSH_ENVIRONMENT_FILE from the environments bundle (the runners plugin of
# hiboute/vertex-plugins); its variables are
# exported here. Anything else (no environment, file gone) is a no-op.
# A command of a chat runs below the harness itself: the page, the gate and
# the model stream stay responsive during a build (gate/guard.mjs).
if [ -n "${DSH_SESSION_ID:-}" ]; then renice -n 5 -p $$ >/dev/null 2>&1 || true; fi
# Per-person installs (npm -g, pip --user) go to ~/.local, on PATH.
# Before the environment file, so an environment's own PATH or prefix wins.
_harness_tools="${BASH_SOURCE[0]%/*}/user-tools.sh"
if [ -r "$_harness_tools" ]; then . "$_harness_tools"; fi
unset _harness_tools
if [ -n "${DSH_ENVIRONMENT_FILE:-}" ] && [ -r "$DSH_ENVIRONMENT_FILE" ]; then
  . "$DSH_ENVIRONMENT_FILE"
fi
