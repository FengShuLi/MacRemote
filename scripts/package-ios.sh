#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MOBILE_DIR="$ROOT_DIR/mobile-app"
RELEASES_DIR="$ROOT_DIR/releases"
BUILD_TMP="$(mktemp -d)"
IPA_PATH="$RELEASES_DIR/MacRemote-iOS-unsigned.ipa"

cleanup() {
  rm -rf "$BUILD_TMP"
}
trap cleanup EXIT

mkdir -p "$RELEASES_DIR"

echo "1/3 Building web bundle & syncing Capacitor iOS..."
cd "$MOBILE_DIR"
npm install
npm run build
npx cap sync ios

echo "2/3 Compiling iOS arm64 Release app (unsigned)..."
cd "$MOBILE_DIR/ios/App"
xcodebuild \
  -project App.xcodeproj \
  -scheme App \
  -configuration Release \
  -sdk iphoneos \
  -destination "generic/platform=iOS" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  CONFIGURATION_BUILD_DIR="$BUILD_TMP/products" \
  build >/dev/null

echo "3/3 Packaging Payload/App.app into IPA..."
mkdir -p "$BUILD_TMP/ipa/Payload"
cp -R "$BUILD_TMP/products/App.app" "$BUILD_TMP/ipa/Payload/"
rm -f "$IPA_PATH"
(cd "$BUILD_TMP/ipa" && zip -r -y -q "$IPA_PATH" Payload)

echo "✅ Built iOS unsigned IPA: $IPA_PATH"
ls -lh "$IPA_PATH"
