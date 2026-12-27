#!/bin/zsh
set -eu
umask 077
export PATH="/opt/homebrew/bin:$HOME/.local/bin:$PATH"
cd "${0:A:h}"
node deploy.mjs rollback
