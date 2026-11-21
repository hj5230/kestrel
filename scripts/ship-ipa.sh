#!/bin/bash
# Puts the freshly built iOS app in ~/Downloads as Kestrel-<version>-build<n>.ipa and removes every older Kestrel-*.ipa there,
# so exactly one (the newest) is left to install with SideStore or iloader. Version and build number are read from the IPA itself.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
ipa="$root/src-tauri/gen/apple/build/arm64/Kestrel.ipa"
dest="$HOME/Downloads"
[ -f "$ipa" ] || { echo "no IPA at $ipa; run npm run ios:ipa first" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
unzip -q -o "$ipa" 'Payload/*/Info.plist' -d "$tmp"
plist="$(echo "$tmp"/Payload/*/Info.plist)"
version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")"
bundle="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")"
build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist")"

target="$dest/Kestrel-$version-build$build.ipa"
cp "$ipa" "$target.part"
find "$dest" -maxdepth 1 -name 'Kestrel-*.ipa' ! -name "$(basename "$target")" -delete
mv "$target.part" "$target"
echo "$target ($bundle)"
