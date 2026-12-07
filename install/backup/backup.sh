#!/bin/sh
# Nightly off-site backup of the harness data volume to any S3-compatible
# bucket (AWS S3, Cloudflare R2, Backblaze B2, MinIO...), with restic:
# encrypted before it leaves, deduplicated, restorable by snapshot.
# Runs in the `backup` service of compose.yaml.
#
# - Everything under /data is saved except what can be rebuilt: node_modules,
#   package and browser caches. Sessions, memories, artifacts, sign-in state,
#   repositories and their worktrees are in.
# - Keeps 14 daily and 8 weekly snapshots.
# - Sunday's run also verifies a sample of the stored data and restores the
#   people list from the newest snapshot, so a backup that cannot be restored
#   is found before it is needed.
# - Each run writes /data/auth/backup.json, which the Status page shows.
# - Without the bucket keys and the repository password (the four
#   HARNESS_BACKUP_* values in .env) it logs and does nothing.
#
# Restore: `restic snapshots`, then `restic restore <id> --target /restore`
# from a container with the same environment, stop the harness, copy back.
set -eu

HOUR=${BACKUP_HOUR_UTC:-22}  # 22:00 UTC by default
STATE=/data/auth/backup.json

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) backup: $*"; }

state() {  # ok|failed, message
  mkdir -p /data/auth
  printf '{"at":"%s","ok":%s,"message":"%s","snapshot":"%s","verifiedAt":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2" "${SNAPSHOT:-}" "${VERIFIED_AT:-}" > "$STATE.tmp"
  chmod 600 "$STATE.tmp"
  mv "$STATE.tmp" "$STATE"
}

configured() {
  [ -n "${AWS_ACCESS_KEY_ID:-}" ] && [ -n "${AWS_SECRET_ACCESS_KEY:-}" ] \
    && [ -n "${RESTIC_REPOSITORY:-}" ] && [ -n "${RESTIC_PASSWORD:-}" ]
}

backup_once() {
  if ! configured; then
    log "bucket keys or repository password not set (HARNESS_BACKUP_* in .env), skipping"
    return 0
  fi
  # An empty volume would be saved as a valid, useless snapshot.
  if [ ! -s /data/auth/users.json ]; then
    log "/data/auth/users.json is missing or empty, refusing to back up"
    state false "The data volume looks empty; nothing was saved."
    return 1
  fi
  VERIFIED_AT=$(sed -n 's/.*"verifiedAt":"\([^"]*\)".*/\1/p' "$STATE" 2>/dev/null || true)
  restic cat config >/dev/null 2>&1 || restic init
  # 3 = snapshot saved, but some files could not be read (an agent deleting
  # or rewriting them meanwhile); anything else above 0 saved nothing.
  rc=0
  restic backup /data --host harness --tag nightly \
      --exclude '**/node_modules' --exclude '**/.cache' --exclude '**/.npm' \
      --exclude '**/.pnpm-store' --exclude '**/ms-playwright' --exclude '/data/auth/backup.json*' \
      --exclude-caches --one-file-system || rc=$?
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 3 ]; then
    state false "restic backup failed; see the backup service's log."
    return 1
  fi
  SNAPSHOT=$(restic snapshots --host harness --latest 1 --json | sed -n 's/.*"short_id":"\([^"]*\)".*/\1/p' | tail -1)
  restic forget --host harness --keep-daily 14 --keep-weekly 8 --prune >/dev/null
  if [ "$(date -u +%u)" = 7 ] || [ "${1:-}" = verify ]; then
    work=$(mktemp -d)
    if restic check --read-data-subset=5% >/dev/null \
        && restic restore latest --host harness --target "$work" --include /data/auth/users.json >/dev/null \
        && [ -s "$work/data/auth/users.json" ]; then
      VERIFIED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
      log "restore check passed"
    else
      rm -rf "$work"
      state false "The snapshot was saved but the restore check failed."
      return 1
    fi
    rm -rf "$work"
  fi
  if [ "$rc" -eq 3 ]; then state true "Saved; a few files changed while they were read."; else state true "Saved."; fi
  log "snapshot ${SNAPSHOT:-?} saved"
}

case "${1:-}" in
  once) backup_once; exit $? ;;
  verify) backup_once verify; exit $? ;;
esac

trap 'log stopping; exit 0' TERM INT
log "started; nightly at ${HOUR}:00 UTC$(configured || echo ' (not configured yet)')"
while true; do
  now=$(date -u +%s)
  today=$(date -u -d "$(date -u +%Y-%m-%d) ${HOUR}:00:00" +%s 2>/dev/null || date -u -D '%Y-%m-%d %H:%M:%S' -d "$(date -u +%Y-%m-%d) ${HOUR}:00:00" +%s)
  next=$today
  [ "$next" -le "$now" ] && next=$((today + 86400))
  sleep $((next - now)) &
  wait $!
  backup_once || log "run failed"
done
