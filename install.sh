#!/bin/sh
# Builds the engine and puts it, the mod and the layout in place. Safe to run again.
# Back to Herdr's own window: herdr-app do layout.switch --name main
set -eu
cd "$(dirname "$0")"
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
bin="$HOME/.local/bin/herdr-kitd"
kit="${HERDR_KIT_STATE:-$HOME/.local/state/herdr-kit}/agent/bin/kit"
if [ "${1:-}" != --now ] && [ -x "$kit" ] && busy="$("$kit" threads 2>/dev/null | grep -E '^[^ ]+  [^ ]+  (working|asks the user)  ')"; then
  printf 'Установка перезапустит движок и оборвёт эти треды:\n%s\nДождись их или запусти ./install.sh --now\n' "$busy" >&2; exit 1
fi
cargo build --release
if [ -x "$bin" ]; then "$bin" stop; fi
mkdir -p "$HOME/.local/bin" "$app/mods/kit"
# A new file, not new bytes in the old one: macOS kills a program whose signed file changed.
cp target/release/herdr-kitd "$bin.new" && mv "$bin.new" "$bin"
rsync -a --delete --exclude '*.d.ts' --exclude jsconfig.json herdr/mods/kit/ "$app/mods/kit/"
herdr-app check "$app/mods/kit"
bun herdr/layout.ts "$app/layouts/main.json" "$app/layouts/kit.json"
bun herdr/keys.ts "$app/keys.json"
echo "Готово. Включить: herdr-app do layout.switch --name kit"
