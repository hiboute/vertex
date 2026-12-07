#!/bin/zsh
# End-to-end run: a mock model server, dsh web 0.2.1-rc.5 on :3080, then the
# unit tests, the UI tests and the screenshot tour on an iPhone simulator.
# Needs Node (any recent LTS) on PATH and dsh installed somewhere:
#   npm i @deepseek-ai/dsh@0.2.1-rc.5   (DSH_BIN defaults to ./node_modules/.bin/dsh)
set -e
HERE=${0:A:h}
WORK=${E2E_DIR:-$HOME/.harness-e2e}
DSH_BIN=${DSH_BIN:-$PWD/node_modules/.bin/dsh}
DEST=${DEST:-platform=iOS Simulator,name=iPhone 16 Pro Max}
mkdir -p $WORK/home/profiles/web $WORK/workspace
cp $HERE/cordis.patch.yml $WORK/home/profiles/web/cordis.patch.yml
echo '# E2E workspace' > $WORK/workspace/README.md
MOCK_LOG=$WORK/mockllm.log node $HERE/mockllm.mjs > $WORK/mock.out 2>&1 &
MOCK=$!
(cd $WORK/workspace && DSH_HOME=$WORK/home LITELLM_API_KEY=dummy $DSH_BIN --profile web --no-open --port 3080 > $WORK/dsh.out 2>&1) &
DSH=$!
trap 'kill $MOCK $DSH 2>/dev/null' EXIT
for i in {1..60}; do grep -q 'token=' $WORK/dsh.out 2>/dev/null && break; sleep 1; done
LINK=$(grep -o 'http://[^ ]*token=[^ ]*' $WORK/dsh.out | tail -1)
cd $HERE/..
xcodegen generate
TEST_RUNNER_E2E_LINK="$LINK" xcodebuild test -project Harness.xcodeproj -scheme Harness \
  -destination "$DEST" -resultBundlePath build/e2e-$(date +%s).xcresult
