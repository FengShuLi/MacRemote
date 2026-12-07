#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$SCRIPT_DIR/bin"

echo "Compiling native macOS helper (ScreenCaptureKit + CGEvent)..."
swiftc -O -swift-version 5 \
  "$SCRIPT_DIR/native/MacRemoteHelper.swift" \
  -o "$SCRIPT_DIR/bin/mac-remote-helper" \
  -framework ScreenCaptureKit \
  -framework CoreGraphics \
  -framework CoreImage \
  -framework CoreMedia \
  -framework ApplicationServices \
  -framework AppKit

echo "Built: $SCRIPT_DIR/bin/mac-remote-helper"
