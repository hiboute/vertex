#!/bin/bash
# Run from ios/. No local server, test account or provisioning profile.
set -euo pipefail
layout="${1:?expected phone, pad, folded or book}"
case "$layout" in phone|pad|folded|book) ;; *) echo "Invalid layout" >&2; exit 2 ;; esac
out="build/navigation-$layout"
mkdir -p "$out"
if [ -e "$out/navigation.xcresult" ]; then
    echo "Move the existing $out/navigation.xcresult before rerunning" >&2
    exit 2
fi
xcodegen generate --quiet
xcodebuild -version
xcrun simctl list devices available -j > "$out/devices.json"
# Keep the here-document outside command substitution for macOS Bash 3.2.
python3 - "$layout" "$out/devices.json" > "$out/destination" <<'PY'
import json, os, re, sys
layout, path = sys.argv[1:]
devices = json.load(open(path))["devices"]
duo = layout in ("book", "folded")
candidates = []
for runtime, rows in devices.items():
    m = re.search(r"\.iOS-(\d+(?:-\d+)*)(?:-|$)", runtime)
    if not m:
        continue
    version = tuple(map(int, m[1].split("-")))
    if version < ((27, 1) if duo else (17,)):
        continue
    for d in rows:
        kind = d.get("deviceTypeIdentifier", "")
        model = kind.split(".")[-1]
        if duo:
            if ("duo" in model.lower() and d["udid"] == os.environ.get("DUO_UDID")
                    and d["state"] == "Booted"):
                print(d["udid"])
                sys.exit(0)
            continue
        if layout == "phone" and not re.fullmatch(r"iPhone-\d+[A-Za-z-]*", model):
            continue
        if layout == "pad" and not model.startswith("iPad"):
            continue
        # A stock or custom device is only a source of type/runtime metadata.
        # Always create a separate simulator. Never reset a developer's device.
        rank = (model == "iPhone-18-Pro", "iPad-Pro" in model, "11-inch" in model)
        candidates.append((version, rank, kind, runtime))
if not candidates:
    sys.exit(f"No suitable {layout} simulator. Duo requires a dedicated booted UDID on iOS 27.1+.")
_, _, kind, runtime = max(candidates)
print(kind, runtime)
PY
case "$layout" in
    phone|pad)
        read -r kind runtime < "$out/destination"
        udid="$(xcrun simctl create "Vertex-CI-$layout-$$" "$kind" "$runtime")"
        trap 'xcrun simctl delete "$udid" || true' EXIT
        xcrun simctl bootstatus "$udid" -b
        ;;
    folded|book) read -r udid < "$out/destination" ;;
esac
echo "UI tests on $layout ($udid)"
tests=(
    SettingsUITests/testDrawerWithFullSidebar
    SettingsUITests/testDrawerWithTrimmedSidebar
    SettingsUITests/testPinnableSidebarKeepsOneShortcut
    WebParityUITests/testDrawerEntries
    WebParityUITests/testWebPanelEntryOpensTheWebPanel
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
xcodebuild test -scheme Harness -project Harness.xcodeproj -configuration Debug -testLanguage en -testRegion US \
    -destination "platform=iOS Simulator,id=$udid" -parallel-testing-enabled NO \
    -derivedDataPath "$out/DerivedData" -disablePackageRepositoryCache \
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
