#!/bin/sh
# Builds the engine and puts it, the mod and the layout in place. Safe to run again.
# A new engine means a restart, which cuts off agents at work: then it refuses, `--now` insists. The same engine isn't touched.
# Back to Herdr's own window: herdr-app do layout.switch --name main
set -eu
cd "$(dirname "$0")"
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
bin="$HOME/.local/bin/herdr-kitd"
kit="${HERDR_KIT_STATE:-$HOME/.local/state/herdr-kit}/agent/bin/kit"
cargo build --release --locked
# Before anything is put in place: a mod that doesn't load must not reach the window.
herdr-app check herdr/mods/kit
mkdir -p "$HOME/.local/bin" "$app/mods/kit"
if ! cmp -s target/release/herdr-kitd "$bin"; then
  if [ "${1:-}" != --now ] && [ -x "$bin" ] && [ -x "$kit" ] && busy="$("$kit" threads 2>/dev/null | grep -E '^[^ ]+  [^ ]+  (working|asks the user)  ')"; then
    printf 'Новый движок оборвёт эти треды:\n%s\nДождись их или запусти ./install.sh --now\n' "$busy" >&2; exit 1
  fi
  if [ -x "$bin" ]; then "$bin" stop; fi
  # A new file, not new bytes in the old one: macOS kills a program whose signed file changed.
  cp target/release/herdr-kitd "$bin.new" && mv "$bin.new" "$bin"
fi
rsync -a --delete --exclude '*.d.ts' --exclude jsconfig.json herdr/mods/kit/ "$app/mods/kit/"
bun herdr/layout.ts "$app/layouts/main.json" "$app/layouts/kit.json"
bun herdr/keys.ts "$app/keys.json"
echo "Готово. Включить: herdr-app do layout.switch --name kit"
