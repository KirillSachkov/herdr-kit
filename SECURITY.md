# Security

English · [Русский](SECURITY.ru.md)

## Reporting

Please report a vulnerability privately: [Security → Report a vulnerability](https://github.com/KirillSachkov/herdr-kit/security/advisories/new). Don't open an issue for it. Fixes go into the newest version only.

## What to expect of it

- The engine listens on `127.0.0.1` and asks for a token kept in `~/.local/state/herdr-kit/daemon.json`, a file only you can read. Any program that runs as you can read it too: herdr-kit doesn't protect you from your own programs.
- Agents run as you, with the rights chosen under the field of the chat. With full access they run commands without asking.
- [Phone access](docs/mobile.md) is off by default. When enabled the computer connects out over SSH. The engine token stays local. A paired phone can read chats and instruct agents, including changing their permissions. Revoke a lost device on every computer. Switching off disconnects devices but preserves pairings.
- The QR code is a temporary invitation. Compare the six digits before approving. The relay forwards encrypted messages and attachments and sees metadata such as connection times and frame sizes. You still trust the VPS to serve the correct browser code. The older standalone connector uses a shared key and the VPS sees that traffic in clear text after TLS termination.
- Agents talk to their own services. An HTML file opened on the right may load external resources.
- Agents can read every chat through the `kit` command. The rule that they manage only threads of their own is a refusal of that command, not a sandbox.

## Checking a download

`install.sh` compares each file with `SHA256SUMS` of the release. Where it was built can be checked too:

```sh
gh attestation verify herdr-kit-macos-arm64.tar.gz --repo KirillSachkov/herdr-kit
```
