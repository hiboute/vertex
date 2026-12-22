#!/bin/sh
# Builds the image and runs smoke.mjs against it: the real gate and dsh, a mock
# model on the host. Needs Docker, Node and Playwright's Chromium.
set -eu
cd "$(dirname "$0")/../.."

# On a runner that is itself a container beside the Docker it talks to (the
# self-hosted runner pool running as containers), the harness
# joins the network of the runner: 127.0.0.1 is then the same place for the
# test, the mock model and the harness, and nothing is opened on the host.
# Names carry the runner's name there, since two jobs share one Docker, and the
# harness gets a bound on memory so that a test never weighs on production.
# Anywhere else (a laptop, a hosted runner) it is the network of the host.
SELF=$(hostname)
if [ -f /.dockerenv ] && docker inspect --type container "$SELF" >/dev/null 2>&1; then
  NAME="vertex-harness-smoke-$SELF"
  IMAGE="vertex-harness:smoke-$SELF"
  BACKUP_IMAGE="vertex-harness-backup:smoke-$SELF"
  PLACE="--network container:$SELF --memory 6g --cpus 3"
  SHARED=1
else
  NAME=vertex-harness-smoke
  IMAGE=vertex-harness:smoke
  BACKUP_IMAGE=vertex-harness-backup:smoke
  PLACE="--network host"
  SHARED=
fi

# What the machine has left: a runner that is out of disk or memory fails this
# test in ways that look like the harness (a first page that never loads, a
# killed process), so the log says which it was. Seen on a GitHub runner whose
# Docker said "Native Overlay Diff false": the last step of the build took three
# minutes and left dockerd holding 6.5 GB of the 8, and the test that followed
# was killed once and too slow for the first page once. The checks left those
# runners on 12 Nov 2026; the lines stay, they cost nothing.
machine() {
  echo "--- machine, $1"
  docker info --format 'docker {{.ServerVersion}}, storage {{.Driver}} {{.DriverStatus}}' 2>/dev/null || true
  docker image ls --format 'image {{.Repository}}:{{.Tag}} {{.Size}}' "$IMAGE" 2>/dev/null || true
  df -h / /var/lib/docker 2>/dev/null | awk 'NR > 1 && !seen[$1]++ {print "disk " $6 ": " $4 " free of " $2}' || true
  free -m 2>/dev/null | awk 'NR == 2 {print "memory: " $7 " MB available of " $2}' || true
  awk '/^(Dirty|Writeback|Shmem):/ {printf "%s %d MB  ", $1, $2 / 1024} END {print ""}' /proc/meminfo 2>/dev/null || true
  ps -eo rss=,comm= --sort=-rss 2>/dev/null | awk 'NR <= 4 {printf "%s %d MB  ", $2, $1 / 1024} END {print ""}' || true
  echo "load:$(uptime | sed 's/.*load average://')"
}

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    machine "at the failure"
    sudo -n dmesg 2>/dev/null | grep -iE 'out of memory|oom-kill|killed process|no space left' | tail -5 || true
    echo "--- container log (last 120 lines)"
    docker logs --tail 120 "$NAME" 2>&1 || true
  fi
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker volume rm -f "$NAME-data" "$NAME-repo" >/dev/null 2>&1 || true
  # On a shared Docker the images of this run would stay for good (their tags
  # are of this runner only). The layers stay in the build cache.
  [ -n "$SHARED" ] && docker image rm -f "$IMAGE" "$BACKUP_IMAGE" >/dev/null 2>&1 || true
  [ -n "${MOCK_PID:-}" ] && kill "$MOCK_PID" 2>/dev/null || true
  exit "$status"
}
trap cleanup EXIT

# Where dsh comes from, as the Dockerfile's build args (unset: its defaults).
# The run must prove which dsh it actually tests, not just which npm pin was
# written to a Dockerfile that can also consume dist tarballs.
source=${DSH_SOURCE:-$(sed -n 's/^ARG DSH_SOURCE=//p' Dockerfile)}
set -- --build-arg "DSH_SOURCE=$source" --build-arg "DSH_UNTOUCHED=strict"
case "$source" in
  npm)
    expected=${DSH_VERSION:-$(sed -n 's/^ARG DSH_VERSION=//p' Dockerfile)}
    set -- "$@" --build-arg "DSH_VERSION=$expected"
    ;;
  dist)
    if [ -n "${DSH_VERSION:-}" ]; then
      echo "DSH_VERSION selects an npm release, not the dist base; set DSH_SOURCE=npm." >&2
      exit 1
    fi
    expected=$(node -p "require('./dsh-base.json').version")
    ;;
  *) echo "Unknown DSH_SOURCE: $source" >&2; exit 1 ;;
esac
test -n "$expected"

machine "before the build"
docker build "$@" -t "$IMAGE" .
machine "after the build"
actual=$(docker run --rm --network none --entrypoint dsh "$IMAGE" --version)
echo "Image qualification: expected dsh $expected ($source), actually $actual"
if [ "$actual" != "$expected" ]; then
  echo "The image contains the wrong dsh version; refusing to run the smoke test." >&2
  exit 1
fi
node tests/image-smoke/mock-llm.mjs &
MOCK_PID=$!

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker volume rm -f "$NAME-data" "$NAME-repo" >/dev/null 2>&1 || true
docker run -d --name "$NAME" $PLACE -v "$NAME-data:/data" \
  -e VERTEX_ADMINS=acme -e VERTEX_LEGACY_USER=acme \
  -e GATE_INSECURE_NO_ACCESS=1 -e PUBLIC_HOST=127.0.0.1 \
  -e LITELLM_BASE_URL=http://127.0.0.1:4099/v1 -e LITELLM_API_KEY=smoke \
  "$IMAGE" >/dev/null

echo "waiting for the gate"
i=0
until [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/__probe)" = 404 ]; do
  i=$((i + 1))
  [ "$i" -gt 90 ] && { echo "the gate did not start"; exit 1; }
  sleep 1
done

# The GitHub MCP server of the built-in github connector runs in the image.
docker exec -u node "$NAME" github-mcp-server --version >/dev/null

# A repository to work in, and a signed-in session for the first admin.
docker exec -u node "$NAME" sh -c '
  mkdir -p /data/home/workspace/demo && cd /data/home/workspace/demo &&
  git init -q && git -c user.name=smoke -c user.email=smoke@example.invalid commit -q --allow-empty -m init'
SESSION=$(docker exec -w /data "$NAME" node -e "
  import('/opt/harness/gate/store.mjs').then((store) => {
    store.ensureAuthDir();
    process.stdout.write(store.createSession('acme', {via: 'smoke'}));
  })")

BASE_URL=http://127.0.0.1:8080 SESSION="$SESSION" MOCK_URL=http://127.0.0.1:4099 RESTART_CMD="docker restart -t 5 $NAME" \
  node tests/image-smoke/smoke.mjs

# The backup image against the volume the harness just wrote: a snapshot, the
# restore check, and the state file the Status page reads. A local folder
# stands in for the R2 bucket.
docker build -q -t "$BACKUP_IMAGE" install/backup >/dev/null
backup() {
  docker run --rm -v "$NAME-data:/data" -v "$NAME-repo:/repo" \
    -e AWS_ACCESS_KEY_ID=smoke -e AWS_SECRET_ACCESS_KEY=smoke \
    -e RESTIC_REPOSITORY=/repo -e RESTIC_PASSWORD=smoke "$@"
}
backup "$BACKUP_IMAGE" verify
state=$(backup --entrypoint cat "$BACKUP_IMAGE" /data/auth/backup.json)
echo "$state"
echo "$state" | grep -q '"ok":true' || { echo "the backup did not report success"; exit 1; }
echo "$state" | grep -q '"verifiedAt":"20' || { echo "the restore check did not run"; exit 1; }
echo "$state" | grep -q '"snapshot":"[0-9a-f]' || { echo "no snapshot id was recorded"; exit 1; }
echo "ok: backup, restore check and state file"
machine "at the end"
