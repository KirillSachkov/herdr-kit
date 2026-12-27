#!/bin/zsh
set -eu
umask 077
export PATH="/opt/homebrew/bin:$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
cd "${0:A:h}"
node deploy.mjs check
CARGO_TARGET_DIR="$PWD/target" cargo build --locked
node deploy.mjs install
print 'Run Connect.command to link the Gmail account that owns your Dot.'
