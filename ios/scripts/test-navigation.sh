#!/bin/bash
# Run from ios/. No local server, test account or provisioning profile.
# PREBUILT_DERIVED_DATA: a DerivedData folder where `xcodebuild build-for-testing`
# already built the Harness scheme for the iOS Simulator (Debug). The tests then
# run on that build instead of compiling the app again for this layout.
set -euo pipefail
layout="${1:?expected phone, pad, folded or book}"
case "$layout" in phone|pad|folded|book) ;; *) echo "Invalid layout" >&2; exit 2 ;; esac
out="build/navigation-$layout"
mkdir -p "$out"
if [ -e "$out/navigation.xcresult" ]; then
    echo "Move the existing $out/navigation.xcresult before rerunning" >&2
    exit 2
fi
prebuilt="${PREBUILT_DERIVED_DATA:-}"
[ -n "$prebuilt" ] || xcodegen generate --quiet
xcodebuild -version
xcrun simctl list runtimes -j > "$out/runtimes.json"
# Keep the here-document outside command substitution for macOS Bash 3.2.
python3 - "$layout" "$out/runtimes.json" > "$out/destination" <<'PY'
import json, re, sys
layout, path = sys.argv[1:]
runtimes = json.load(open(path))["runtimes"]
duo = layout in ("book", "folded")
candidates = []
for rt in runtimes:
    if not rt.get("isAvailable"):
        continue
    runtime = rt["identifier"]
    m = re.search(r"\.iOS-(\d+(?:-\d+)*)(?:-|$)", runtime)
    if not m:
        continue
    version = tuple(map(int, m[1].split("-")))
    if version < ((27, 1) if duo else (17,)):
        continue
    for d in rt.get("supportedDeviceTypes", []):
        kind = d["identifier"]
        model = kind.split(".")[-1]
        if duo and model != "iPhone-Duo":
            continue
        if layout == "phone" and not re.fullmatch(r"iPhone-\d+[A-Za-z-]*", model):
            continue
        if layout == "pad" and not model.startswith("iPad"):
            continue
        rank = (model == "iPhone-18-Pro", "iPad-Pro" in model, "11-inch" in model)
        candidates.append((version, rank, kind, runtime))
if not candidates:
    sys.exit(f"No compatible runtime for {layout}. Duo needs iOS 27.1+ with iPhone Duo support.")
_, _, kind, runtime = max(candidates)
print(kind, runtime)
PY
read -r kind runtime < "$out/destination"
echo "Creating $kind on $runtime"
udid="$(xcrun simctl create "Vertex-CI-$layout-$$" "$kind" "$runtime")"
cleanup() {
    if [[ -n "${rotator:-}" ]]; then kill "$rotator" 2>/dev/null || true; fi
    xcrun simctl delete "$udid" || true
}
trap cleanup EXIT
xcrun simctl bootstatus "$udid" -b
if [[ "$layout" == folded || "$layout" == book ]]; then
    # Demo spinners otherwise keep XCTest waiting for animations indefinitely.
    xcrun simctl spawn "$udid" defaults write com.apple.Accessibility ReduceMotionEnabled -bool true
    python3 scripts/duo-posture.py "$layout" "$udid" "$out"
fi
echo "UI tests on $layout ($udid)"
tests=(
    SettingsUITests/testDrawerWithFullSidebar
    SettingsUITests/testDrawerWithTrimmedSidebar
    SettingsUITests/testPinnableSidebarListsNoRowActionOrWebEntry
    WebParityUITests/testDrawerEntries
    WebParityUITests/testEntryWithoutNativeScreenIsHidden
    WebParityUITests/testConnectorsAndAutomation
    ProjectsCacheUITests/testReopenProjectAfterSwitchingTabs
    SubagentsUITests/testDrawerGroupsLikeTheWeb
    NavigationUITests/testSearchHidesMoreAndClearingRestoresIt
    NavigationUITests/testMoreDestinationsAndReturn
    NavigationUITests/testSessionControls
    NavigationUITests/testProjectAndThreadReturn
)
if [[ "$layout" == folded || "$layout" == book ]]; then
    tests+=(NavigationUITests/testDuoRailWithKeyboard NavigationUITests/testDuoProjectSettingsInTitle)
fi
if [[ "$layout" == book ]]; then
    tests+=(NavigationUITests/testBookRotationRestoresTabs NavigationUITests/testBookDividersSurviveRelaunchAndReset)
fi
args=()
for test in "${tests[@]}"; do args+=("-only-testing:HarnessUITests/$test"); done
export TEST_RUNNER_VERTEX_LAYOUT="$layout"
if [[ "$layout" == book ]]; then
    export TEST_RUNNER_VERTEX_HOST_ROTATION=1
    python3 scripts/duo-posture.py watch "$udid" "$out" &
    rotator=$!
fi
if [[ -n "$prebuilt" ]]; then
    build=(test-without-building -derivedDataPath "$prebuilt")
else
    build=(test -jobs 4 -derivedDataPath "$out/DerivedData" -disablePackageRepositoryCache)
fi
xcodebuild "${build[@]}" -scheme Harness -project Harness.xcodeproj -configuration Debug -testLanguage en -testRegion US \
    -destination "platform=iOS Simulator,id=$udid" -parallel-testing-enabled NO \
    -resultBundlePath "$out/navigation.xcresult" "${args[@]}" \
    CODE_SIGNING_ALLOWED=NO 2>&1 | tee "$out/navigation.log"
xcrun xcresulttool get test-results summary --path "$out/navigation.xcresult" > "$out/summary.json"
python3 - "$out/summary.json" "${#tests[@]}" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
n = int(sys.argv[2])
if s.get("passedTests") != n or s.get("totalTestCount") != n or s.get("skippedTests", 0):
    sys.exit(f"Expected {n} UI passes, got {s.get('passedTests')} passes and {s.get('skippedTests')} skips")
print(f"{n} UI tests passed")
PY
