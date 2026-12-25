# Security

English · [Русский](SECURITY.ru.md)

## Reporting

Please report a vulnerability privately: [Security → Report a vulnerability](https://github.com/KirillSachkov/herdr-kit/security/advisories/new). Don't open an issue for it. Fixes go into the newest version only.

## What to expect of it

- The engine listens on `127.0.0.1` and asks for a token kept in `~/.local/state/herdr-kit/daemon.json`, a file only you can read. Any program that runs as you can read it too: herdr-kit doesn't protect you from your own programs.
- Agents run as you, with the rights chosen under the field of the chat. With full access they run commands without asking.
- herdr-kit itself sends nothing anywhere. Agents talk to their own services, and an HTML file opened on the right may load what it asks for.
- Agents can read every chat through the `kit` command. The rule that they manage only threads of their own is a refusal of that command, not a sandbox.

## Checking a download

`install.sh` compares each file with `SHA256SUMS` of the release. Where it was built can be checked too:

```sh
gh attestation verify herdr-kit-macos-arm64.tar.gz --repo KirillSachkov/herdr-kit
```
