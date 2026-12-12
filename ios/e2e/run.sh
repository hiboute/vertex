#!/bin/zsh
# Run the phone UI against an isolated dsh web profile and local model.
set -eu
umask 077
HERE=${0:A:h}
WORK=${E2E_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/vertex-ios.XXXXXX")}
WORK=${WORK:A}
DSH_BIN=${DSH_BIN:-$PWD/node_modules/.bin/dsh}
DSH_BIN=${DSH_BIN:a}
DEST=${DEST:-platform=iOS Simulator,name=iPhone 16 Pro Max}
[[ -x "$DSH_BIN" ]] || { echo "Set DSH_BIN to the installed dsh executable." >&2; exit 1; }
DEFAULT="$WORK/deepseek-harness/default-workspace"
mkdir -p "$WORK/home/profiles/web" "$DEFAULT" "$WORK/workspace"
# The Add Workspace test selects its folder before the screenshot tours.
# Both starting points must support the same Files and Changes checks.
for folder in "$DEFAULT" "$WORK/workspace"; do
  echo '# E2E workspace' > "$folder/README.md"
done

MOCK_PORT=0 MOCK_LOG="$WORK/mockllm.log" node "$HERE/mockllm.mjs" > "$WORK/mock.out" 2>&1 &
MOCK=$!
DSH=""
cleanup() {
  if [[ -n "$DSH" ]]; then kill "$DSH" 2>/dev/null || true; fi
  kill "$MOCK" 2>/dev/null || true
}
trap cleanup EXIT
for i in {1..30}; do
  grep -q '^mockllm on ' "$WORK/mock.out" && break
  kill -0 "$MOCK"
  sleep 1
done
port=$(awk '/^mockllm on / {print $3; exit}' "$WORK/mock.out")
[[ "$port" == <1-65535> ]] || { echo "Local model did not start." >&2; exit 1; }
sed "s/:9999/:$port/" "$HERE/cordis.patch.yml" > "$WORK/home/profiles/web/cordis.patch.yml"
(
  cd "$DEFAULT"
  exec env -i PATH="$PATH" HOME="$WORK" DSH_HOME="$WORK/home" LITELLM_API_KEY=dummy \
    "$DSH_BIN" --profile web --host 127.0.0.1 --no-open --port 0
) > "$WORK/dsh.out" 2>&1 &
DSH=$!
for i in {1..90}; do
  grep -q 'token=' "$WORK/dsh.out" && break
  kill -0 "$DSH"
  sleep 1
done
LINK=$(grep -oE 'http://127\.0\.0\.1:[0-9]+/[^ ]*token=[^ ]+' "$WORK/dsh.out" | tail -1)
[[ -n "$LINK" ]] || { echo "No local sign-in link. See $WORK/dsh.out" >&2; exit 1; }

cd "$HERE/.."
xcodegen generate
mkdir -p build
TEST_RUNNER_E2E_LINK="$LINK" TEST_RUNNER_E2E_WORKSPACE="$WORK/workspace" \
  xcodebuild test -project Harness.xcodeproj -scheme Harness \
    -destination "$DEST" -parallel-testing-enabled NO -resultBundlePath "build/e2e-$(date +%s).xcresult" "$@"
