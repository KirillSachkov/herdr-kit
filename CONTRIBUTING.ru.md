# Как участвовать

[English](CONTRIBUTING.md) · Русский

Задачи и pull request приветствуются, на английском или русском.

- **Что-то сломалось:** открой [сообщение об ошибке](https://github.com/KirillSachkov/herdr-kit/issues/new/choose). Больше всего помогают версии и последние строки лога.
- **Есть идея:** открой задачу до того, как писать код. Что окно делает и чего не делает, [решено намеренно](docs/decisions.ru.md), и было бы жаль выбрасывать работу.
- **Мелкая правка:** сразу открывай pull request.

## Сборка

Нужны [приложение Herdr](https://herdr.dev), [Rust](https://rustup.rs) 1.92+ и, для тестов, [Bun](https://bun.sh).

```sh
git clone https://github.com/KirillSachkov/herdr-kit && cd herdr-kit
./install.sh        # собирает движок и ставит его вместе с модом в твой Herdr
```

После правки в `herdr/mods/kit/` или `src/` запусти его снова. Окно перезагрузится само.

## Проверки

```sh
cargo build --release && cargo test --release
bun test tests/*.test.ts
bun tests/threads.ts; bun tests/acp.ts; bun tests/load.ts; bun tests/install.ts
```

В них агенты-заглушки: без аккаунтов и без расходов. В [docs/testing.ru.md](docs/testing.ru.md) сказано, какая проверка что покрывает и как пощупать окно мышью в Docker.

[AGENTS.md](AGENTS.md) – карта кода и его правила, и для людей, и для агентов. У каждого документа есть английская и русская версия (`X.md`, `X.ru.md`), и меняются они вместе, а каждый текст окна или движка получает русский перевод в `ru.js` или `src/ru.json`; и то и другое проверяют тесты. В коде, тестах и картинках используй выдуманные имена вроде `shop` и `site`.

Участвуя, ты соглашаешься, что твоя работа публикуется по [лицензии MIT](LICENSE).
