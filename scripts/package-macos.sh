#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
AGENT_DIR="$ROOT_DIR/mac-agent"
RELEASES_DIR="$ROOT_DIR/releases"
ARCH="$(uname -m)"
STAGING_DIR="$(mktemp -d)"
APP_BUNDLE="$STAGING_DIR/MacRemote.app"
DMG_PATH="$RELEASES_DIR/MacRemote-macOS-${ARCH}.dmg"

cleanup() {
  rm -rf "$STAGING_DIR"
}
trap cleanup EXIT

mkdir -p "$RELEASES_DIR"

echo "1/4 Compiling native Swift helper..."
chmod +x "$AGENT_DIR/build-native.sh"
"$AGENT_DIR/build-native.sh"

echo "2/4 Installing mac-agent production dependencies..."
(cd "$AGENT_DIR" && npm install --omit=dev)

echo "3/4 Assembling MacRemote.app bundle..."
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/agent/bin"

cp "$AGENT_DIR/index.js" "$APP_BUNDLE/Contents/Resources/agent/"
cp "$AGENT_DIR/package.json" "$APP_BUNDLE/Contents/Resources/agent/"
cp "$AGENT_DIR/config.example.json" "$APP_BUNDLE/Contents/Resources/agent/"
cp "$AGENT_DIR/bin/mac-remote-helper" "$APP_BUNDLE/Contents/Resources/agent/bin/"
cp -R "$AGENT_DIR/node_modules" "$APP_BUNDLE/Contents/Resources/agent/"

# Convert 1024px AppIcon PNG to macOS .icns if sips/iconutil available
ICON_PNG="$ROOT_DIR/mobile-app/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
if [ -f "$ICON_PNG" ] && command -v iconutil >/dev/null 2>&1; then
  ICONSET="$STAGING_DIR/AppIcon.iconset"
  mkdir -p "$ICONSET"
  for sz in 16 32 128 256 512; do
    sips -z "$sz" "$sz" "$ICON_PNG" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
    sz2=$((sz * 2))
    sips -z "$sz2" "$sz2" "$ICON_PNG" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns" || true
fi

cat <<'PLIST' > "$APP_BUNDLE/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>MacRemote</string>
  <key>CFBundleExecutable</key>
  <string>MacRemote</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.example.macremote.agent</string>
  <key>CFBundleName</key>
  <string>MacRemote</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
</dict>
</plist>
PLIST

cat <<'RUNNER' > "$APP_BUNDLE/Contents/Resources/run-agent.sh"
#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
AGENT_DIR="$(cd "$(dirname "$0")/agent" && pwd)"
export CONFIG_PATH="$HOME/Library/Application Support/MacRemote/config.json"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未检测到 Node.js，请先安装 Node.js >= 20 (https://nodejs.org)"
  read -r -p "按回车键退出..."
  exit 1
fi

cd "$AGENT_DIR"
exec node index.js
RUNNER
chmod +x "$APP_BUNDLE/Contents/Resources/run-agent.sh"

cat <<'LAUNCHER' > "$APP_BUNDLE/Contents/MacOS/MacRemote"
#!/usr/bin/env bash
RES_DIR="$(cd "$(dirname "$0")/../Resources" && pwd)"
osascript -e "tell application \"Terminal\"
  activate
  do script \"'$RES_DIR/run-agent.sh'\"
end tell"
LAUNCHER
chmod +x "$APP_BUNDLE/Contents/MacOS/MacRemote"

echo "4/4 Creating compressed DMG..."
DMG_ROOT="$STAGING_DIR/dmg-root"
mkdir -p "$DMG_ROOT"
cp -R "$APP_BUNDLE" "$DMG_ROOT/"
ln -s /Applications "$DMG_ROOT/Applications"

rm -f "$DMG_PATH"
hdiutil create -volname "MacRemote" -srcfolder "$DMG_ROOT" -ov -format UDZO "$DMG_PATH" >/dev/null

echo "✅ Built macOS installer: $DMG_PATH"
ls -lh "$DMG_PATH"
