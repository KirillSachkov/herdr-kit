# Personal Dot in Herdr Kit

English · [Русский](README.ru.md)

An optional, unofficial macOS add-on. Open your existing ChatGPT Dot with **⌘0**, type in Herdr and read the reply in the same pane. The pinned row above Search shows pending mail and a local unread count. **⌘⇧0** resets zoom in Kit. Other layouts keep their shortcuts.

The adapter uses [Dot’s email channel](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email) and one Gmail conversation. Your Dot handles the task with the capabilities available to it by email. No model key, copied prompt or extra agent is involved. Delivery takes time. Status reflects mail delivery and waiting, with no live task trace or token streaming.

[See the chat, waiting indicator and unread badge](../README.md)

## Before installing

- Start with a working [Herdr Kit](../INSTALL.md) installation in the default macOS location, including `~/.local/bin/herdr-app`. The normal Kit installer does not install this add-on.
- Use recent stable Rust, Node.js 22.18+ or 24+, CMake and Xcode Command Line Tools. Ensure `cargo`, `cmake` and `node` are available in your terminal.
- Check that your Dot already has an email address under **Customize → Contact info**. Copy the full address, including any workspace subdomain. The Gmail mailbox must be the primary email of the ChatGPT account that owns this Dot.
- **Permissions** — Google grants the app mailbox-wide read and send access. The adapter checks the signed-in profile, sends only to the configured Dot, and fetches the conversation it started by ID. Use only a Google Cloud project and client you control. Review the source before granting access.

## Set up

1. In your project enable the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com). Configure Google Auth Platform with the Gmail scopes `gmail.readonly` and `gmail.send`. For External / Testing, add your own account as a test user.
2. Create a [Desktop OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app) and download its JSON. Keep it outside the repository. Put the file at `~/Library/Application Support/HerdrKitDot/google-desktop.json`. Optionally place your own square `avatar.png` beside it before installation. Otherwise Kit uses a built-in icon.
3. With Herdr idle, run the following from Terminal. If you already cloned this fork, start in its root and skip the first two commands.

```sh
git clone https://github.com/oleg-berger/herdr-kit.git
cd herdr-kit
./dot/Install.command
./dot/Connect.command
```

4. Confirm the Gmail and Dot addresses, then authorize in the browser. The refresh token is stored in macOS Keychain. Setup sends no email. With [External / Testing](https://developers.google.com/identity/protocols/oauth2#expiration), repeat `./dot/Connect.command` after seven days.
5. In Kit press **⌘0**, click **Check mail**, verify the recipient and send a harmless test. For example, attach a text file containing a random word and ask Dot to return that word. For skills that need your computer, keep the connected Mac online with ChatGPT open. Verify sensitive work in ChatGPT.

## Limits and private data

- One outstanding message at a time. One outgoing UTF-8 `.txt` file up to 1 MiB, delivered as `attachment.txt`. Only plain-text replies in the same thread appear. Incoming files, HTML-only messages and separate threads stay in Gmail.
- While waiting, the open chat checks about every 3 seconds and the visible sidebar about every 6 seconds. Both use 6 seconds after 2 minutes and 20 seconds after 10 minutes. After a reply or error, use **Check mail** for a manual refresh. If delivery is uncertain, automatic resend is blocked. Check Sent before taking further action.
- Mail stays in Gmail. The local conversation cache, client file and recovery copies are in `~/Library/Application Support/HerdrKitDot/` in plain text. Herdr temporarily queues outgoing requests under `~/.config/herdr-app/herdr-dot-outbox/`. Keep these directories private. Never attach their contents to a public issue.
- Installation patches Kit's `frame.js`, `layouts/kit.json` and `keys.json` and adds a separate mod. It checks the installed source and shortcuts before replacing files. Incompatible versions and conflicts stop installation.

## Rollback and updates

With Snow installed, first follow [the combined removal steps](../docs/snow.md).

Finish pending work, switch to another thread and run `./dot/Rollback.command`. This restores the backed-up files and moves the add-on into a local recovery folder. Later edits and a nonempty outbox block rollback. Review those changes before retrying. Roll back **before** updating Kit, then run `./dot/Install.command` again to recheck compatibility.

To disconnect as well, run `"$HOME/Library/Application Support/HerdrKitDot/herdr-dot" disconnect` **before** rollback and revoke access in [Google Account](https://myaccount.google.com/connections). Removing the UI keeps email and local history.

## Local checks

Run from the repository root on macOS. Tests use synthetic data and a disposable home. The renderer test requires the Herdr CLI. No Gmail sign-in is required.

```sh
cd dot
cargo build --locked
cargo test --locked
node --test test.mjs install.test.mjs
```
