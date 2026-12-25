#!/bin/sh
# Installs or updates herdr-kit. Repeating it is safe: threads, settings and your own keys stay.
#   curl -fsSL https://raw.githubusercontent.com/KirillSachkov/herdr-kit/main/install.sh | sh
#   … | sh -s -- --version 0.2.0    this version instead of the newest
#   … | sh -s -- --now              even while agents work: their turns are cut off
# On Windows run it in the terminal of your Linux (WSL): docs/windows.md
# In a clone, ./install.sh builds the engine from the source instead of downloading it.
# Remove everything again: ~/.local/bin/herdr-kitd remove
set -eu

stop() { printf '%s\n' "$1" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || stop "$1 is needed: $2"; }

# All of it is a function, so half a download runs nothing.
main() {
  releases=${HERDR_KIT_RELEASES:-https://github.com/KirillSachkov/herdr-kit/releases}
  version='' now=''
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) [ $# -gt 1 ] || stop '--version needs a number'; version=${2#v}; shift ;;
      --now) now=--now ;;
      *) stop "install.sh takes --version and --now, not $1" ;;
    esac
    shift
  done

  case "$0" in
    *install.sh)
      here=$(cd "$(dirname "$0")" && pwd)
      if [ -f "$here/Cargo.toml" ]; then
        [ -z "$version" ] || stop 'In a clone the version is the one checked out: git checkout v<version>'
        need cargo https://rustup.rs
        (cd "$here" && cargo build --release --locked)
        exec "${CARGO_TARGET_DIR:-$here/target}/release/herdr-kitd" setup "$here/herdr/mods/kit" $now
      fi ;;
  esac

  need curl https://curl.se
  need tar 'install it with the packages of your system'
  case "$(uname -s) $(uname -m)" in
    'Darwin arm64') name=macos-arm64 ;;
    # A shell under Rosetta says x86_64 on Apple Silicon too.
    'Darwin x86_64') [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ] || stop 'There is no ready build for Intel Macs. Clone the repository and run ./install.sh there: it needs Rust'
      name=macos-arm64 ;;
    'Linux x86_64') name=linux-x64 ;;
    'Linux aarch64' | 'Linux arm64') name=linux-arm64 ;;
    MINGW* | MSYS* | CYGWIN*) stop 'On Windows herdr-kit lives in Linux (WSL), beside your agents. Open the terminal of your Linux and run the same command there: https://github.com/KirillSachkov/herdr-kit/blob/main/docs/windows.md' ;;
    *) stop "There is no build for $(uname -s) $(uname -m): herdr-kit runs on macOS, Linux and Windows with WSL" ;;
  esac
  if [ -n "$version" ]; then from=$releases/download/v$version; else from=$releases/latest/download; fi

  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  trap 'exit 1' INT TERM
  file=herdr-kit-$name.tar.gz
  printf 'Downloading %s\n' "$from/$file"
  curl -fsSL --retry 2 -o "$dir/$file" "$from/$file" || stop 'The download failed'
  curl -fsSL --retry 2 -o "$dir/SHA256SUMS" "$from/SHA256SUMS" || stop 'The download of the checksums failed'
  grep " $file\$" "$dir/SHA256SUMS" > "$dir/sum" || stop "SHA256SUMS doesn't name $file"
  if command -v sha256sum >/dev/null 2>&1; then sum=sha256sum; else sum='shasum -a 256'; fi
  (cd "$dir" && $sum -c sum >/dev/null 2>&1) || stop "The checksum of $file is wrong, nothing is installed"
  tar -xzf "$dir/$file" -C "$dir"
  "$dir/herdr-kit/herdr-kitd" setup "$dir/herdr-kit/mod" $now
}
main "$@"
