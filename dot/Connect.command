#!/bin/zsh
set -eu
umask 077
data="$HOME/Library/Application Support/HerdrKitDot"
client="$data/google-desktop.json"
[[ -x "$data/herdr-dot" ]] || { print 'Run Install.command first.'; exit 1; }
[[ -f "$client" && ! -L "$client" ]] || { print -r -- "Place your own Google Desktop client file at $client"; exit 1; }
print 'Google will ask for read access to the entire Gmail inbox and permission to send mail.'
print 'Use your primary ChatGPT email and the email address from your Dot profile.'
read -r 'owner?Gmail address: '
read -r 'dot?Existing Dot address (@dotmail.com): '
print -r -- "Owner: $owner"
print -r -- "Only recipient: $dot"
read -r 'answer?Connect these addresses? [y/N] '
[[ "$answer" == [Yy] ]] || exit 1
"$data/herdr-dot" connect "$client" "$owner" "$dot"
print 'In Herdr Kit open Dot above Search and click Check mail.'
