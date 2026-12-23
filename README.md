# herdr-kit

Своя раскладка для десктопного Herdr: проекты со своими тредами или все треды подряд, лимиты Claude и Codex. Дальше – файлы, изменения с комментариями и чат.

- `src/` – движок `herdr-kitd` на Rust: сессии, лимиты, файлы, git (только чтение), чаты. Говорит с окном по локальному WebSocket с токеном, живёт отдельно от окна.
- `herdr/mods/kit/` – интерфейс. `model.js` – чистая логика списков, `store.js` – закрепления и открытие тредов, остальное рисует.
- `herdr/layout.ts` – собирает раскладку `kit` из установленной `main.json`, поэтому обновления Herdr доезжают сами.

```sh
./install.sh                               # собрать и поставить; можно повторять
herdr-app do layout.switch --name kit      # включить
herdr-app do layout.switch --name main     # вернуть штатный Herdr
cargo test && bun test tests/model.test.ts # проверки; tests/live.ts гоняет настоящих агентов
```

Команды для `keys.json`: `kit:search`, `kit:new`, `kit:mode`.

Состояние движка: `~/.local/state/herdr-kit`. Историю Claude и Codex он только читает.
