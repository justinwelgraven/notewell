#!/bin/bash
# Gives Notewell.ipa (built unsigned) the App Group entitlement on the app and its widgets, with an ad-hoc signature.
# AltStore reads the entitlements when it re-signs the app with the free Apple ID, registers the group for that account,
# and lists the group it actually used in Info.plist (ALTAppGroups) — that's what the app and the widgets look for.
# Without the group the widgets simply show no notes. Works on a copy: on any failure the .ipa is left as it was.
#
#   bash scripts/ios-app-group.sh Notewell.ipa [group.com.notewell.desktop]
set -euo pipefail

IPA="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
GROUP="${2:-group.com.notewell.desktop}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

unzip -q "$IPA" -d "$WORK"
APP="$(find "$WORK/Payload" -maxdepth 1 -name "*.app" | head -n 1)"
[ -n "$APP" ] || { echo "No .app in $IPA"; exit 1; }

ENT="$WORK/group.entitlements"
cat > "$ENT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array><string>$GROUP</string></array>
</dict>
</plist>
EOF

# Inside out: frameworks / libraries, then the extensions, then the app.
find "$APP" \( -name "*.framework" -o -name "*.dylib" \) -prune -print | while read -r code; do
  codesign -f -s - "$code"
done
for ext in "$APP"/PlugIns/*.appex; do
  [ -e "$ext" ] || continue
  case "$(basename "$ext")" in
    *Widgets*) codesign -f -s - --entitlements "$ENT" "$ext" ;;
    *) codesign -f -s - "$ext" ;;
  esac
done
codesign -f -s - --entitlements "$ENT" "$APP"
codesign -d --entitlements - "$APP" 2>/dev/null | grep -q "$GROUP"

(cd "$WORK" && zip -qry "$WORK/out.ipa" Payload)
mv "$WORK/out.ipa" "$IPA"
echo "App Group $GROUP added to $(basename "$APP") and its widgets"
