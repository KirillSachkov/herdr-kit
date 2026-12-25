#!/bin/sh
# One file of a release: the engine, the mod and the licences. sh .github/pack.sh <macos-arm64 | macos-x64 | linux-x64 | linux-arm64> <herdr-kitd> <folder>
set -eu
cd "$(dirname "$0")/.."
name=herdr-kit-$1.tar.gz
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
mkdir -p "$dir/herdr-kit" "$3"; out=$(cd "$3" && pwd)
cp "$2" "$dir/herdr-kit/herdr-kitd"; chmod 755 "$dir/herdr-kit/herdr-kitd"
cp -R herdr/mods/kit "$dir/herdr-kit/mod"; rm -f "$dir/herdr-kit/mod/gpui-kit.d.ts" "$dir/herdr-kit/mod/jsconfig.json"
cp LICENSE THIRD_PARTY.md "$dir/herdr-kit/"
# COPYFILE_DISABLE: no ._ files of macOS inside.
COPYFILE_DISABLE=1 tar -czf "$out/$name" -C "$dir" herdr-kit
cd "$out"
if command -v sha256sum >/dev/null 2>&1; then sha256sum "$name"; else shasum -a 256 "$name"; fi >> SHA256SUMS
