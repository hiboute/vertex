#!/usr/bin/env bash
# Builds the Vertex Mac app (target VertexMac) in Release and packages it as a
# DMG with an Applications shortcut. Used by .github/workflows/apps.yml (CI), and
# runnable by hand on any Mac with Xcode and XcodeGen:
#
#   ios/scripts/build-mac-dmg.sh                 # ad-hoc signed, for this Mac
#   VERSION=1.2.0 ios/scripts/build-mac-dmg.sh   # names the DMG Vertex-1.2.0.dmg
#
# Environment (all optional):
#   VERSION            CFBundleShortVersionString (default: project.yml's, "-dev")
#   BUILD_NUMBER       CFBundleVersion (default: 1)
#   OUT_DIR            where the DMG goes (default: ios/build/dist)
#   BUNDLE_ID          another bundle id (tests: an app that shares nothing with the real one)
#   DMG_SUFFIX         appended to the DMG name, e.g. "-abc1234" for a branch build
#   MAC_SIGN_IDENTITY  a "Developer ID Application: ..." identity in the keychain
#                      search list. Unset: ad-hoc signature, which opens on the
#                      Mac that built it and, elsewhere, after right-click > Open
#                      (or `xattr -dr com.apple.quarantine /Applications/Vertex.app`).
#   APPLE_TEAM_ID      team of that identity (required with MAC_SIGN_IDENTITY)
#   MAC_KEYCHAIN       keychain holding the identity (passed to codesign)
#   VERTEX_UPDATE_PUBLIC_KEY  Sparkle EdDSA public key put in the app (default:
#                      project.yml's). Empty: the app does not update itself.
#   VERTEX_SENTRY_DSN  Sentry DSN put in the app for crash and error reports
#                      (default: project.yml's, empty: the app sends none).
#   SPARKLE_ED_KEY_FILE file with Sparkle's EdDSA private key (base64, as
#                      `generate_keys -x` writes it): also writes
#                      Vertex-<version>.dmg.sparkle.json, the DMG's signature,
#                      length, build and minimum macOS for the harness's appcast.
#   Notarization, only with MAC_SIGN_IDENTITY, one of:
#     NOTARY_KEY_PATH + NOTARY_KEY_ID + NOTARY_ISSUER   App Store Connect API key (.p8)
#     NOTARY_APPLE_ID + NOTARY_PASSWORD                 Apple ID + app-specific password
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
ios="$(cd "$here/.." && pwd)"
cd "$ios"

default_version="$(sed -n 's/^ *MARKETING_VERSION: *"\{0,1\}\([^"]*\)"\{0,1\} *$/\1/p' project.yml | head -1)"
VERSION="${VERSION:-${default_version:-0.0.0}-dev}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"
OUT_DIR="${OUT_DIR:-$ios/build/dist}"
APPLE_TEAM_ID="${APPLE_TEAM_ID:-}"
derived="$ios/build/DerivedData-mac"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

log() { printf '\n==> %s\n' "$*"; }

command -v xcodegen >/dev/null || { echo "xcodegen is missing: brew install xcodegen" >&2; exit 1; }
log "Xcode: $(xcodebuild -version | tr '\n' ' ')"
xcodegen generate --quiet

sign_args=()
if [ -n "${MAC_SIGN_IDENTITY:-}" ]; then
  [ -n "$APPLE_TEAM_ID" ] || { echo "APPLE_TEAM_ID is required with MAC_SIGN_IDENTITY" >&2; exit 1; }
  log "Signing with: $MAC_SIGN_IDENTITY ($APPLE_TEAM_ID)"
  sign_args=(CODE_SIGN_STYLE=Manual "CODE_SIGN_IDENTITY=$MAC_SIGN_IDENTITY"
    "DEVELOPMENT_TEAM=$APPLE_TEAM_ID" PROVISIONING_PROFILE_SPECIFIER=
    # Notarization rejects com.apple.security.get-task-allow, which Xcode
    # injects as a base entitlement unless told not to.
    CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO
    "OTHER_CODE_SIGN_FLAGS=--timestamp${MAC_KEYCHAIN:+ --keychain $MAC_KEYCHAIN}")
else
  log "No MAC_SIGN_IDENTITY: ad-hoc signature (not notarized)"
  sign_args=(CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM=)
fi

log "Building VertexMac $VERSION ($BUILD_NUMBER), universal Release"
rm -rf "$derived/Build/Products/Release/Vertex.app"
xcodebuild build \
  -project Harness.xcodeproj -scheme VertexMac -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath "$derived" \
  -disablePackageRepositoryCache \
  ONLY_ACTIVE_ARCH=NO \
  "MARKETING_VERSION=$VERSION" "CURRENT_PROJECT_VERSION=$BUILD_NUMBER" \
  ${VERTEX_UPDATE_PUBLIC_KEY:+"VERTEX_UPDATE_PUBLIC_KEY=$VERTEX_UPDATE_PUBLIC_KEY"} \
  ${VERTEX_SENTRY_DSN:+"VERTEX_SENTRY_DSN=$VERTEX_SENTRY_DSN"} \
  ${BUNDLE_ID:+"PRODUCT_BUNDLE_IDENTIFIER=$BUNDLE_ID"} \
  "${sign_args[@]}" \
  | { if command -v xcbeautify >/dev/null; then xcbeautify --quiet; else cat; fi; }

app="$derived/Build/Products/Release/Vertex.app"
[ -d "$app" ] || { echo "Build produced no $app" >&2; exit 1; }

# Sparkle (Mac/AppUpdater.swift): its helpers inside the framework keep the
# signature they shipped with, which notarization refuses. The app is not
# sandboxed, so its XPC services are not needed (Sparkle's docs): they go, and
# the rest is signed again with this build's identity, inside out, then the app.
sparkle="$app/Contents/Frameworks/Sparkle.framework"
if [ -d "$sparkle" ]; then
  log "Signing Sparkle's helpers"
  rm -rf "$sparkle/Versions/B/XPCServices" "$sparkle/XPCServices"
  sid="${MAC_SIGN_IDENTITY:--}"
  sflags=(--force --options runtime --sign "$sid")
  [ -n "${MAC_SIGN_IDENTITY:-}" ] && sflags+=(--timestamp ${MAC_KEYCHAIN:+--keychain "$MAC_KEYCHAIN"})
  codesign "${sflags[@]}" "$sparkle/Versions/B/Autoupdate"
  codesign "${sflags[@]}" "$sparkle/Versions/B/Updater.app"
  codesign "${sflags[@]}" "$sparkle"
  codesign "${sflags[@]}" --entitlements Mac/Vertex.entitlements "$app"
fi
codesign --verify --deep --strict --verbose=2 "$app"
log "Architectures: $(lipo -archs "$app/Contents/MacOS/Vertex")"
if [ -n "${MAC_SIGN_IDENTITY:-}" ] && codesign -d --entitlements - --xml "$app" 2>/dev/null | grep -q get-task-allow; then
  echo "Signed app still has com.apple.security.get-task-allow: notarization would fail" >&2
  exit 1
fi

dmg="$OUT_DIR/Vertex-$VERSION${DMG_SUFFIX:-}.dmg"
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
rm -f "$dmg"
log "Packaging $dmg"
hdiutil create -volname "Vertex $VERSION" -srcfolder "$stage" -fs HFS+ -format UDZO -ov "$dmg" >/dev/null

if [ -n "${MAC_SIGN_IDENTITY:-}" ]; then
  codesign --force --timestamp --sign "$MAC_SIGN_IDENTITY" ${MAC_KEYCHAIN:+--keychain "$MAC_KEYCHAIN"} "$dmg"
  notary=()
  if [ -n "${NOTARY_KEY_PATH:-}" ]; then
    notary=(--key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER")
  elif [ -n "${NOTARY_APPLE_ID:-}" ]; then
    notary=(--apple-id "$NOTARY_APPLE_ID" --password "$NOTARY_PASSWORD" --team-id "$APPLE_TEAM_ID")
  fi
  if [ ${#notary[@]} -gt 0 ]; then
    log "Notarizing (this waits for Apple, usually a few minutes)"
    out="$(xcrun notarytool submit "$dmg" "${notary[@]}" --wait --timeout 30m 2>&1)" || true
    echo "$out"
    sub="$(echo "$out" | sed -n 's/^ *id: *//p' | head -1)"
    if ! echo "$out" | grep -q 'status: Accepted'; then
      echo "Notarization was not accepted. Apple's log for $sub:" >&2
      [ -n "$sub" ] && xcrun notarytool log "$sub" "${notary[@]}" >&2 || true
      exit 1
    fi
    xcrun stapler staple "$dmg"
    spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg" || true
  else
    log "Signed but not notarized: no notary credentials"
  fi
fi

( cd "$OUT_DIR" && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256" )

# The update's signature, made on the final (stapled) DMG: Sparkle checks it
# against the app's SUPublicEDKey before installing anything.
if [ -n "${SPARKLE_ED_KEY_FILE:-}" ]; then
  sign_update="$derived/SourcePackages/artifacts/sparkle/Sparkle/bin/sign_update"
  [ -x "$sign_update" ] || { echo "No Sparkle sign_update at $sign_update" >&2; exit 1; }
  log "Signing the update with Sparkle's EdDSA key"
  attrs="$("$sign_update" --ed-key-file "$SPARKLE_ED_KEY_FILE" "$dmg")"
  sig="$(printf '%s' "$attrs" | sed -n 's/.*sparkle:edSignature="\([^"]*\)".*/\1/p')"
  len="$(printf '%s' "$attrs" | sed -n 's/.*length="\([0-9]*\)".*/\1/p')"
  [ -n "$sig" ] && [ -n "$len" ] || { echo "sign_update printed no signature: $attrs" >&2; exit 1; }
  minos="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$app/Contents/Info.plist" 2>/dev/null || echo 14.0)"
  printf '{"edSignature":"%s","length":%s,"build":"%s","minimumSystemVersion":"%s"}\n' "$sig" "$len" "$BUILD_NUMBER" "$minos" > "$dmg.sparkle.json"
  log "Wrote $dmg.sparkle.json"
fi
log "Done: $dmg"
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  { echo "dmg=$dmg"; echo "version=$VERSION"; } >> "$GITHUB_OUTPUT"
fi
