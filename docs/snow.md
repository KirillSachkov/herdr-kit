# Snow and Dot on macOS

English · [Русский](snow.ru.md)

## Fresh profile

Use Herdr Kit 0.23.0 and Node.js 22 or later. Install the [Dot add-on](../dot/README.md) first if you want its pinned chat. For a test, use a separate home with synthetic settings and a disconnected adapter. Never share a session host with an installed Kit.

In a fresh profile with Kit already installed, run `node snow/install.mjs` and select Herdr Snow under Settings → Look. Toggle Pixel snow there. The builder transforms the current Kit and keeps its feed and context meter. View commands use `ice`, while shared preferences and pins keep their `kit` names. The installer refuses existing Snow files.

## Removing both add-ons

Before combining them, take a snapshot of the isolated profile. Dot records the exact shortcut file. Snow then adds two sections, so Dot verification and rollback will correctly stop on a changed file. For full removal or a base Kit upgrade, close the test window and save the current profile separately, including any outbox and later edits.

1. Compare the current keys with `.snow-keys-before`. Only `layout:snow` and `mod:ice` may have been added. If anything else changed, keep both copies and reconcile the edits before proceeding.
2. Move the Snow layout JSON and SVG, theme, three snow backgrounds, `mods/ice` and `mods/snow-dot` into the backup. Save the current keys there and restore `.snow-keys-before` as `keys.json`.
3. Run `node dot/deploy.mjs verify` in that profile. Only if verification passes and the outbox is empty, use Dot rollback. Keep the snapshot if the Kit files have already changed. Before rebuilding both layers on a fresh profile, install Kit, then Dot, then Snow.

## Existing Snow

Update the base Kit in an isolated copy first. Use `node snow/upgrade.mjs "$HERDR_APP_HOME" "$HOME/snow-candidate"` with an explicit profile and an unused output path outside it. The command builds and checks a replacement `ice` folder. It leaves every installed file untouched. A previous Dot pin adds the frame controls even if Kit no longer has Dot. Its separate local adapter, avatar and outbox stay in place.

Before adopting the result, check the command mappings, the locale, all local edits to the old mod and the isolated window. Close only the target test window. Move its `mods/ice` to an unused backup outside the app and put the checked `ice` in its place. Keep the layout, theme, keys, settings, shared state and `mods/snow-dot`. For rollback, put the previous folder back while that test window is closed. An unrelated Kit update does not rebuild Snow automatically.

## Checks

Build the disconnected adapter with `cargo build --locked --manifest-path dot/Cargo.toml`. Run `cargo test --locked --manifest-path dot/Cargo.toml` and `SNOW_CHECK=1 node --test dot/test.mjs dot/install.test.mjs snow/install.test.mjs`. Check the long chat, Files, Changes, terminal, keyboard commands and Dot return in the test window. Use invented mail only.
