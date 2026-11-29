#!/bin/bash
# The cargo "runner" for Kestrel Dev (tauri dev --config src-tauri/tauri.dev.conf.json). Tauri calls it like
# `cargo run …`: it builds, wraps the debug binary in a minimal "Kestrel Dev.app" so the Dock and the app
# switcher show that name and the dev icon, and execs it so tauri can stop it on the next Rust rebuild.
set -euo pipefail
cd "$(dirname "$0")/../src-tauri"

build=() app=() seen=0
[ "${1:-}" = "run" ] && shift
for a in "$@"; do
  if [ "$seen" = 0 ] && [ "$a" = "--" ]; then seen=1; continue; fi
  if [ "$seen" = 0 ]; then build+=("$a"); else app+=("$a"); fi
done
cargo build "${build[@]}"

bundle="target/debug/Kestrel Dev.app"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"
ln -f target/debug/kestrel "$bundle/Contents/MacOS/Kestrel Dev"
cp -f icons/dev/icon.icns "$bundle/Contents/Resources/icon.icns"
cat > "$bundle/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Kestrel Dev</string>
  <key>CFBundleDisplayName</key><string>Kestrel Dev</string>
  <key>CFBundleExecutable</key><string>Kestrel Dev</string>
  <key>CFBundleIdentifier</key><string>site.hj5230.kestrel.dev</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
exec "$bundle/Contents/MacOS/Kestrel Dev" "${app[@]+"${app[@]}"}"
