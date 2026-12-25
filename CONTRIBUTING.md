# Contributing

English · [Русский](CONTRIBUTING.ru.md)

Issues and pull requests are welcome, in English or Russian.

- **Something is broken:** open a [bug report](https://github.com/KirillSachkov/herdr-kit/issues/new/choose). The versions and the last lines of the log help most.
- **An idea:** open an issue before the code. What the window does and doesn't do is [decided on purpose](docs/decisions.md), and it would be a pity to throw work away.
- **A small fix:** go straight to a pull request.

## Building

You need the [Herdr app](https://herdr.dev), [Rust](https://rustup.rs) 1.92+ and, for the tests, [Bun](https://bun.sh).

```sh
git clone https://github.com/KirillSachkov/herdr-kit && cd herdr-kit
./install.sh        # builds the engine and puts it with the mod into your Herdr
```

After an edit in `herdr/mods/kit/` or `src/` run it again. The window reloads by itself.

## Checks

```sh
cargo build --release && cargo test --release
bun test tests/*.test.ts
bun tests/threads.ts; bun tests/acp.ts; bun tests/load.ts; bun tests/install.ts
```

They use stand-in agents: no accounts, no cost. [docs/testing.md](docs/testing.md) says which one covers what and how to try the window with a mouse in Docker.

[AGENTS.md](AGENTS.md) is the map of the code and its rules, for people and agents alike. Every document has an English and a Russian version (`X.md`, `X.ru.md`) that change together, and a text of the window or the engine gets its Russian in `ru.js` or `src/ru.json`; tests check both. In code, tests and pictures use invented names such as `shop` and `site`.

By contributing you agree that your work is published under the [MIT licence](LICENSE).
