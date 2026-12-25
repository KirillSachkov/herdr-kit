#!/bin/sh
# The Linux side of tests/windows.ps1. sh windows.sh prepare|install|look <folder with the kit>
set -eu
case "$1" in
  prepare)
    apt-get update -qq >/dev/null; apt-get install -y -qq git curl unzip >/dev/null 2>&1
    curl -fsSL https://releases.herdr.dev/core/install.sh | sh >/dev/null 2>&1
    curl -fsSL https://bun.sh/install | bash >/dev/null 2>&1; mkdir -p ~/.local/bin; ln -sf ~/.bun/bin/bun ~/.local/bin/bun
    # A stand-in agent, and a project to talk about.
    cp "$2/fake-claude.ts" ~/.local/bin/claude; cp "$2/visuals.ts" ~/.local/bin/; chmod +x ~/.local/bin/claude
    git config --global user.name test; git config --global user.email test@example.com
    mkdir -p ~/work/shop/src; cd ~/work/shop; git init -q -b main; printf '# shop\n\nA page.\n' > README.md; echo 'export const price = 1;' > src/app.js; git add .; git commit -qm Start
    mkdir -p ~/kit; tar -xzf "$2/herdr-kit-linux-x64.tar.gz" -C ~/kit ;;
  install) ~/kit/herdr-kit/herdr-kitd setup ~/kit/herdr-kit/mod ;;
  look) PATH="$HOME/.local/bin:$PATH" bun "$2/windows.ts" "$3" ;;
esac
