#!/usr/bin/env bash
# Installs, updates and looks after a Vertex server (install/compose.yaml).
#
#   ./vertex.sh install            questions -> .env, then build and start
#   ./vertex.sh update             newest Vertex (VERTEX_CHANNEL), rebuild, restart
#   ./vertex.sh auto-update on|off a nightly update (cron, 04:30)
#   ./vertex.sh status | logs | setup-link | stop | start
#
# Updating keeps everything people made: their sessions, files and settings
# live in the harness-data volume, which an update never touches. A deploy
# waits for answers in progress (up to 10 minutes) before the old container
# stops.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
ENV_FILE="$HERE/.env"
# compose.yaml is the standalone file people also download alone; from a
# checkout the backup image is built from ./backup, and with VERTEX_IMAGE empty
# the harness is built from source too. The backup service always runs here (it
# idles until the VERTEX_BACKUP_* values are set) unless .env sets
# COMPOSE_PROFILES itself.
compose() {
  local files=(-f "$HERE/compose.yaml" -f "$HERE/compose.checkout.yaml") image profiles
  image="$(envget VERTEX_IMAGE)"
  profiles="$(envget COMPOSE_PROFILES)"
  if [ -z "$image" ]; then files+=(-f "$HERE/compose.source.yaml"); image=vertex-harness:local; fi
  VERTEX_IMAGE="$image" COMPOSE_PROFILES="${profiles:-backup}" \
    docker compose --project-directory "$HERE" "${files[@]}" --env-file "$ENV_FILE" -p vertex "$@"
}

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf 'vertex: %s\n' "$*" >&2; exit 1; }
envget() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1 || true; }
envset() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  if grep -q "^$key=" "$ENV_FILE"; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENV_FILE" >"$tmp"
  else
    cat "$ENV_FILE" >"$tmp"; printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
}
ask() {
  local key="$1" prompt="$2" secret="${3:-}" current answer
  current="$(envget "$key")"
  if [ -n "$secret" ]; then
    read -r -s -p "$prompt${current:+ [keep current]}: " answer; echo
  else
    read -r -p "$prompt${current:+ [$current]}: " answer
  fi
  [ -n "$answer" ] && envset "$key" "$answer"
  return 0
}

need_docker() {
  command -v docker >/dev/null || die "Docker is not installed (https://docs.docker.com/engine/install/)."
  docker compose version >/dev/null 2>&1 || die "The Docker compose plugin is missing."
}

setup_link() {
  local host line
  host="$(envget PUBLIC_HOST)"
  line="$(compose logs harness 2>/dev/null | grep -o '/__harness/setup?key=[A-Za-z0-9_-]*' | tail -n1 || true)"
  if [ -n "$line" ]; then
    say "Create the GitHub sign-in app (one click, once): open https://$host signed in to GitHub as an admin, and press Set up GitHub sign-in."
    say "(Or, to create it on an account that is not in VERTEX_ADMINS: https://$host$line)"
  else
    say "Sign-in is set up. Open https://$host"
  fi
}

wait_healthy() {
  say "Waiting for the harness to start..."
  for _ in $(seq 1 60); do
    if [ "$(docker inspect -f '{{.State.Health.Status}}' "$(compose ps -q harness)" 2>/dev/null)" = healthy ]; then return 0; fi
    sleep 5
  done
  die "The harness did not become healthy; see ./vertex.sh logs"
}

cmd_install() {
  need_docker
  [ -f "$ENV_FILE" ] || { cp "$HERE/.env.example" "$ENV_FILE"; chmod 600 "$ENV_FILE"; }
  say "Vertex server setup (Enter keeps the value in brackets)"
  ask PUBLIC_HOST "Address of this server, e.g. vertex.example.com (its DNS must point here)"
  ask VERTEX_ADMINS "GitHub login(s) of the admins, comma-separated (empty: the first person to set up sign-in becomes admin)"
  ask LLM_BASE_URL "Model endpoint (OpenAI-compatible, ends in /v1)"
  ask LLM_API_KEY "Model API key" secret
  ask LLM_MODEL "Model id"
  [ "$(envget PUBLIC_HOST)" != vertex.example.com ] || die "Set PUBLIC_HOST to your own address."
  if [ -n "$(envget VERTEX_IMAGE)" ]; then
    say "Pulling $(envget VERTEX_IMAGE) and starting..."
    compose pull harness
    compose up -d --build
  else
    say "Building and starting (the first build takes a few minutes)..."
    compose up -d --build
  fi
  wait_healthy
  setup_link
  cat <<MSG

Next:
  1. Open the link above and create the GitHub sign-in app.
  2. Sign in with GitHub as an admin; let other people in from People.
  3. In the iPhone or Mac app, enter $(envget PUBLIC_HOST) as the server.
Updates: ./vertex.sh update, or ./vertex.sh auto-update on for every night.
MSG
}

cmd_update() {
  need_docker
  [ -f "$ENV_FILE" ] || die "Not installed yet: ./vertex.sh install"
  local channel before after image old new
  image="$(envget VERTEX_IMAGE)"
  if [ -n "$image" ]; then
    old="$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || true)"
    compose pull harness
    new="$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || true)"
    if [ "$old" = "$new" ] && [ "${1:-}" != --force ]; then say "Already up to date ($image)."; return 0; fi
    compose up -d --build
    wait_healthy
    docker image prune -f >/dev/null 2>&1 || true
    say "Updated to $image ($(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image" 2>/dev/null | cut -c1-7))."
    return 0
  fi
  channel="$(envget VERTEX_CHANNEL)"; channel="${channel:-main}"
  cd "$ROOT"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || die "The checkout at $ROOT has local changes; commit or drop them first."
  before="$(git rev-parse HEAD)"
  git fetch --quiet origin "$channel"
  git checkout --quiet "$channel" 2>/dev/null || git checkout --quiet -b "$channel" "origin/$channel"
  git merge --quiet --ff-only "origin/$channel" || die "Cannot fast-forward $channel to origin/$channel."
  after="$(git rev-parse HEAD)"
  if [ "$before" = "$after" ] && [ "${1:-}" != --force ]; then say "Already up to date ($(git log -1 --format='%h %s'))."; return 0; fi
  say "Updating $(git rev-parse --short "$before") -> $(git rev-parse --short "$after")"
  git log --format='  %h %s' "$before..$after" | head -n 20
  # Build first, while the old version keeps serving; then swap.
  compose build --pull
  compose up -d
  wait_healthy
  docker image prune -f >/dev/null 2>&1 || true
  say "Updated to $(git log -1 --format='%h %s')."
}

cmd_auto_update() {
  local line="30 4 * * * $HERE/vertex.sh update >> $HERE/update.log 2>&1"
  case "${1:-}" in
    on)  ( crontab -l 2>/dev/null | grep -vF "$HERE/vertex.sh update"; echo "$line" ) | crontab -; say "Nightly update on (04:30, log: $HERE/update.log).";;
    off) ( crontab -l 2>/dev/null | grep -vF "$HERE/vertex.sh update" ) | crontab - || true; say "Nightly update off.";;
    *)   die "usage: ./vertex.sh auto-update on|off";;
  esac
}

case "${1:-}" in
  install) cmd_install ;;
  update) shift; cmd_update "$@" ;;
  auto-update) shift; cmd_auto_update "$@" ;;
  status) compose ps; (cd "$ROOT" && git log -1 --format='Vertex %h %s (%cr)') ;;
  logs) shift; compose logs -f --tail=200 "${@:-harness}" ;;
  setup-link) setup_link ;;
  stop) compose stop ;;
  start) compose up -d ;;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
