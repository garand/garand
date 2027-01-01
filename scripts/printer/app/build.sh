#!/bin/bash
# Builds the menu bar app and puts it in /Applications. Needs Xcode and ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"
name="Shifu"
node="$(command -v node)"
ffmpeg="$(command -v ffmpeg)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
app="$out/$name.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"

# One file with everything in it, so the app doesn't depend on this folder.
../../../node_modules/.bin/rolldown ../bridge.ts --platform node --format esm \
  --file "$app/Contents/Resources/bridge.mjs" --log-level warn
swiftc -O -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx14.0" \
  main.swift -o "$app/Contents/MacOS/$name"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>me.garand.shifu</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundleExecutable</key><string>$name</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSLocalNetworkUsageDescription</key><string>To read the 3D printer’s status and camera.</string>
  <key>NodePath</key><string>$node</string>
  <key>ToolPath</key><string>$(dirname "$ffmpeg"):/usr/bin:/bin</string>
</dict></plist>
PLIST

# Signing with the same identity keeps the local network permission after a rebuild.
identity="$(security find-identity -v -p codesigning | awk '/Apple Development|Developer ID/ {print $2; exit}')"
codesign --force --sign "${identity:--}" "$app"

osascript -e "if application id \"me.garand.shifu\" is running then tell application id \"me.garand.shifu\" to quit" 2>/dev/null || true
rm -rf "/Applications/$name.app"
mv "$app" /Applications/
echo "Installed /Applications/$name.app"
