#!/usr/bin/env bash
# End-to-end test of the Mac app's self-update (Mac/AppUpdater.swift), on a Mac
# with Xcode and XcodeGen. Nothing of the real app is touched: the two builds
# use another bundle id and a throwaway Sparkle key.
#
#   ios/scripts/test-mac-update.sh
#
# 1. builds an "old" Vertex 0.0.1 (build 1) and a "new" 0.0.2 (build 2), both
#    with the same signing identity and the throwaway key's public half,
# 2. signs the new DMG with the key (build-mac-dmg.sh writes .sparkle.json),
# 3. serves an appcast shaped like the harness's (gate/app-updates.mjs) on
#    127.0.0.1, refusing any request without the session cookie, as the gate,
# 4. starts the old app pointed at it: Sparkle checks, downloads (with the
#    cookie), checks the EdDSA signature and code signature, and installs the
#    update when the app quits,
# 5. passes when the installed app is 0.0.2 (build 2) and validly signed.
#
# Environment: SIGN_IDENTITY (default: a "Developer ID Application", else an
# "Apple Development" identity of the keychain; Sparkle wants both builds signed
# by the same team). WORK_ROOT: where the work folder goes (default $TMPDIR).
# KEEP=1 keeps the work folder.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
ios="$(cd "$here/.." && pwd)"
cd "$ios"
bundle=dev.vertex.mac.e2e
account=vertex-update-e2e
port="${PORT:-8089}"
work="$(mktemp -d "${WORK_ROOT:-${TMPDIR:-/tmp}}/vertex-update-e2e.XXXXXX")"
derived="$ios/build/DerivedData-mac"
server_pid=""
app_pid=""
log() { printf '\n==> %s\n' "$*"; }
cleanup() {
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  [ -n "$server_pid" ] && kill "$server_pid" 2>/dev/null || true
  security delete-generic-password -s "https://sparkle-project.org" -a "$account" >/dev/null 2>&1 || true
  defaults delete "$bundle" >/dev/null 2>&1 || true
  rm -rf "$HOME/Library/Caches/$bundle" "$HOME/Library/Application Support/$bundle" "$HOME/Library/HTTPStorages/$bundle" 2>/dev/null || true
  if [ "${KEEP:-0}" = 1 ]; then echo "Kept $work"; else rm -rf "$work" "$ios/build"; fi
}
trap cleanup EXIT

id="${SIGN_IDENTITY:-}"
if [ -z "$id" ]; then
  ids="$(security find-identity -v -p codesigning)"
  id="$(printf '%s\n' "$ids" | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)"
  [ -n "$id" ] || id="$(printf '%s\n' "$ids" | sed -n 's/.*"\(Apple Development: [^"]*\)".*/\1/p' | head -1)"
fi
[ -n "$id" ] || { echo "No signing identity in the keychain (set SIGN_IDENTITY)" >&2; exit 1; }
team="$(security find-certificate -c "$id" -p | openssl x509 -noout -subject | sed -n 's/.*OU *= *\([A-Z0-9]\{10\}\).*/\1/p')"
log "Identity: $id (team ${team:-?})"

log "Resolving Sparkle"
xcodegen generate --quiet
xcodebuild -resolvePackageDependencies -project Harness.xcodeproj -scheme VertexMac -derivedDataPath "$derived" >/dev/null
bin="$derived/SourcePackages/artifacts/sparkle/Sparkle/bin"
[ -x "$bin/generate_keys" ] || { echo "No Sparkle tools in $bin" >&2; exit 1; }

log "Throwaway Sparkle key ($account)"
"$bin/generate_keys" --account "$account" >/dev/null
pub="$("$bin/generate_keys" --account "$account" -p)"
( umask 077; "$bin/generate_keys" --account "$account" -x "$work/key" )
[ -n "$pub" ] || { echo "No public key" >&2; exit 1; }

common=(BUNDLE_ID="$bundle" VERTEX_UPDATE_PUBLIC_KEY="$pub" MAC_SIGN_IDENTITY="$id" APPLE_TEAM_ID="${team:-${APPLE_TEAM_ID:-}}")
log "Building the old app (0.0.1, build 1)"
env "${common[@]}" VERSION=0.0.1 BUILD_NUMBER=1 OUT_DIR="$work/old" "$here/build-mac-dmg.sh" >"$work/build-old.log" 2>&1 || { tail -40 "$work/build-old.log"; exit 1; }
log "Building the new app (0.0.2, build 2), signed for Sparkle"
env "${common[@]}" VERSION=0.0.2 BUILD_NUMBER=2 OUT_DIR="$work/new" SPARKLE_ED_KEY_FILE="$work/key" "$here/build-mac-dmg.sh" >"$work/build-new.log" 2>&1 || { tail -40 "$work/build-new.log"; exit 1; }
rm -rf "$ios/build/DerivedData-mac/Build" # the products, not the package checkout
cat "$work/new/Vertex-0.0.2.dmg.sparkle.json"

log "Installing the old app in $work/install"
# The mount point is on the internal disk: macOS refuses to mount an image on
# a folder of an external volume (WORK_ROOT on a USB SSD: "Permission denied").
mkdir -p "$work/install"
mnt="$(mktemp -d "${TMPDIR:-/tmp}/vertex-update-e2e-mnt.XXXXXX")"
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$work/old/Vertex-0.0.1.dmg" >/dev/null
cp -R "$mnt/Vertex.app" "$work/install/"
hdiutil detach "$mnt" >/dev/null
rmdir "$mnt"
installed="$work/install/Vertex.app"
plist="$installed/Contents/Info.plist"
echo "Installed: $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist") ($(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist")), key $(/usr/libexec/PlistBuddy -c 'Print :SUPublicEDKey' "$plist")"

log "Serving the appcast on 127.0.0.1:$port (cookie required, as the gate)"
cp "$work/new/Vertex-0.0.2.dmg" "$work/serve.dmg"
python3 - "$work" "$port" <<'PY' &
import http.server, json, os, sys, email.utils, time
work, port = sys.argv[1], int(sys.argv[2])
meta = json.load(open(os.path.join(work, 'new', 'Vertex-0.0.2.dmg.sparkle.json')))
base = f'http://127.0.0.1:{port}'
appcast = f'''<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Vertex for Mac</title>
    <item>
      <title>Vertex 0.0.2</title>
      <pubDate>{email.utils.formatdate(time.time(), usegmt=True)}</pubDate>
      <sparkle:version>{meta["build"]}</sparkle:version>
      <sparkle:shortVersionString>0.0.2</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>{meta["minimumSystemVersion"]}</sparkle:minimumSystemVersion>
      <description sparkle:format="markdown"><![CDATA[## What's new
- The end-to-end update test]]></description>
      <enclosure url="{base}/__harness/api/apps/mac/download/apps-v0.0.2" length="{meta["length"]}" type="application/octet-stream" sparkle:edSignature="{meta["edSignature"]}"/>
    </item>
  </channel>
</rss>
'''.encode()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        ok = 'harness_session=e2e' in (self.headers.get('Cookie') or '')
        with open(os.path.join(work, 'requests.log'), 'a') as f:
            f.write(f'{self.path} cookie={ok} ua={self.headers.get("User-Agent")}\n')
        if not ok:
            self.send_response(401); self.end_headers(); return
        if self.path == '/__harness/api/apps/mac/appcast.xml':
            body, kind = appcast, 'application/rss+xml'
        elif self.path == '/__harness/api/apps/mac/download/apps-v0.0.2':
            body, kind = open(os.path.join(work, 'serve.dmg'), 'rb').read(), 'application/x-apple-diskimage'
        else:
            self.send_response(404); self.end_headers(); return
        self.send_response(200)
        self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
        if kind == 'application/x-apple-diskimage':
            # As the gate: Sparkle names the download after this, and picks
            # its unarchiver by the extension (no .dmg: "No valid unarchiver").
            self.send_header('Content-Disposition', 'attachment; filename="Vertex-0.0.2.dmg"')
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
PY
server_pid=$!
sleep 1

log "Starting the old app: background check, automatic download"
defaults write "$bundle" SUHasLaunchedBefore -bool YES
defaults write "$bundle" SUEnableAutomaticChecks -bool YES
defaults write "$bundle" SUAutomaticallyUpdate -bool YES
"$installed/Contents/MacOS/Vertex" \
  -VertexUpdateFeedURL "http://127.0.0.1:$port/__harness/api/apps/mac/appcast.xml" \
  -VertexUpdateFeedCookie "harness_session=e2e" -VertexUpdateCheckNow YES \
  >"$work/app.log" 2>&1 &
app_pid=$!

for _ in $(seq 1 90); do
  grep -q 'download/apps-v0.0.2 cookie=True' "$work/requests.log" 2>/dev/null && break
  sleep 2
done
echo "Requests:"; cat "$work/requests.log" 2>/dev/null || true
grep -q 'appcast.xml cookie=True' "$work/requests.log" || { echo "FAIL: the app never read the appcast with its cookie" >&2; tail -30 "$work/app.log"; exit 1; }
grep -q 'download/apps-v0.0.2 cookie=True' "$work/requests.log" || { echo "FAIL: the app never downloaded the update with its cookie" >&2; tail -30 "$work/app.log"; exit 1; }
if grep -q 'cookie=False' "$work/requests.log"; then echo "FAIL: a request went without the cookie" >&2; exit 1; fi

# Sparkle unpacks and checks the DMG, then installs when the app quits.
sleep 20
log "Quitting the old app: Sparkle installs the update"
osascript -e "tell application id \"$bundle\" to quit" >/dev/null 2>&1 || kill "$app_pid" 2>/dev/null || true
wait "$app_pid" 2>/dev/null || true
app_pid=""

for _ in $(seq 1 60); do
  [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" 2>/dev/null)" = 2 ] && break
  sleep 2
done
v="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist" 2>/dev/null || echo none)"
b="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist" 2>/dev/null || echo none)"
echo "Installed now: $v ($b)"
[ "$v" = 0.0.2 ] && [ "$b" = 2 ] || { echo "FAIL: the update was not installed" >&2; tail -40 "$work/app.log"; /usr/bin/log show --last 5m --predicate 'process CONTAINS "Autoupdate" OR process CONTAINS "Updater"' --style compact 2>/dev/null | tail -30; exit 1; }
codesign --verify --deep --strict --verbose=2 "$installed"
pkill -f "$installed/Contents/MacOS/Vertex" 2>/dev/null || true
echo "PASS: 0.0.1 (1) updated itself to 0.0.2 (2) from a cookie-gated appcast"
