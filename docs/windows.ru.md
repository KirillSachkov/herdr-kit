# Windows

[English](windows.md) · Русский

## Нативная установка

Herdr Kit и агенты работают прямо в Windows. Открой приложение Herdr хотя бы раз, выбери локальную машину Windows и установи агента в Windows. Движок использует PowerShell, Git для Windows и программы из Windows PATH. Для встроенной веб-панели нужны Node.js и установленный Chrome, Edge или Brave. WSL нужен только для запуска агентов в Linux.

Для сборки из исходников установи Rust для Windows, открой PowerShell в папке репозитория и выполни

```powershell
.\install.ps1 -FromSource
herdr-app.exe do layout.switch --name kit
```

Когда в релизе появится пакет Windows, можно будет запустить `.\install.ps1` без Rust. Скрипт выберет ZIP для x64 или ARM64 и проверит контрольную сумму и подпись сборки GitHub. Сначала установи GitHub CLI и войди через `gh auth login`. Пока в релизе нет ZIP, используй сборку из исходников. В локальном архиве своей сборки есть `herdr-kit/herdr-kitd.exe` и `herdr-kit/mod`. Распакуй архив и выполни `.\herdr-kit\herdr-kitd.exe setup .\herdr-kit\mod` в папке распаковки.

Движок устанавливается в `%USERPROFILE%\.local\bin\herdr-kitd.exe`. Данные остаются в `%USERPROFILE%\.local\state\herdr-kit`. Для проверки состояния или отката запусти этот файл с аргументами `update status` или `update rollback`. [Тест нативной установки](../tests/native-windows.cjs) работает в отдельном профиле.

Если раньше работал через WSL, сначала заверши активные задачи. Оба установщика записывают одну и ту же раскладку и мод Kit в Windows. Сохрани свои правки и используй для этой раскладки только один движок. Чаты WSL, учётные данные и пути Linux остаются внутри дистрибутива. Папки проектов в Windows выбери заново.

## Как обновить установленный Kit

Дождитесь завершения задач во всех чатах. Если вы работаете в чате Herdr, откройте отдельное окно PowerShell. Из папки с обновлённым исходным кодом повторите установку и проверьте результат.

```powershell
.\install.ps1 -FromSource
& "$HOME\.local\bin\herdr-kitd.exe" --version
herdr-app.exe status
```

Сверьте версию с `Cargo.toml`. В ответе Herdr список `errors` должен быть пустым. Повторно переключать раскладку не нужно.

Установщик обновляет `mods/kit`. Перед обновлением сохраните копию своих правок. Если раскладка использует клон мода, перенесите в него изменения из новой версии, включая `platform.js`. Проверьте копию командой `herdr-app.exe check <путь-к-клону>`.

## Установка через WSL по желанию

На Windows Herdr держит окно в Windows, а агентов в Linux внутри [WSL 2](https://learn.microsoft.com/ru-ru/windows/wsl/install). herdr-kit ставится в тот же Linux, рядом с агентами, и сам находит Herdr. Нужна Windows 11 или 10 (22H2) на x86-64 или ARM64.

## Установка

1. **Linux.** В PowerShell от имени администратора, затем перезагрузка, если попросит:

   ```powershell
   wsl --install -d Ubuntu-24.04
   ```

   Один раз открой Ubuntu из меню «Пуск» и создай пользователя. Если Linux уже есть, `wsl --list --verbose` должна показывать у него версию 2.
2. **Herdr.** В обычном PowerShell:

   ```powershell
   irm https://releases.herdr.dev/app/install.ps1 | iex
   ```

3. **Соедини их.** Открой Herdr, зайди в Settings → Machines, выбери свой Linux и дай Herdr закончить настройку там. Готово, когда терминал в Herdr показывает приглашение Linux.
4. **Агент.** В терминале Linux поставь Claude Code, Codex или [другого](../README.ru.md#агенты) и войди в аккаунт. Агента, который стоит в самой Windows, оттуда не видно.
5. **herdr-kit.** В том же терминале, при открытом окне Herdr:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/KirillSachkov/herdr-kit/main/install.sh | sh
   herdr-app.exe do layout.switch --name kit    # обратно: --name main
   ```

Та же строка обновляет. Удалить: `~/.local/bin/herdr-kitd remove`, тоже в Linux.

## Чем отличается

- Справа вверху находятся кнопки управления окном. Когда места мало, от кнопок «Файлы», «Изменения» и «Терминал» остаются значки. Названия видны при наведении.
- **Держи проекты в Linux**, например в `~/work`. На `/mnt/c` всё работает, но git и поиск там во много раз медленнее.
- **Клавиши** – на Ctrl и Ctrl+Shift: Ctrl+1 … Ctrl+9, Ctrl+Shift+N, Ctrl+Shift+W. Все показывает Ctrl+?, они есть и в [руководстве](guide.ru.md#клавиши).
- **Файлы из Windows** можно перетащить, выбрать или вставить в чат; агент получит путь, каким его видит Linux.
- **«Показать в Проводнике» и ссылки** открывают программы Windows.
- **HTML-файлам и видео справа** нужен Chromium или Chrome в Linux: `sudo apt install chromium-browser` или пакет от Google.
- **Агенты продолжают работать**, когда Herdr закрыт. `wsl --shutdown`, перезагрузка или сон компьютера их остановят; треды и сессии останутся.

## Если что-то не так

| Что видно | Что делать |
| --- | --- |
| `Herdr doesn't work with this Linux yet` | шаг 3: выбери этот Linux в Settings → Machines |
| `Herdr works with …, and this is …` | у тебя несколько Linux: повтори шаг 5 в том, который назвал Herdr |
| `The Herdr desktop app isn't installed` | шаг 2; Herdr должен стоять у того же пользователя Windows |
| `herdr-app.exe: command not found` | открой новый терминал или вызови по полному пути: `/mnt/c/Users/<ты>/AppData/Local/Programs/herdr-app/herdr-app.exe` |
| Список говорит, что движок не запустился | последние строки `~/.local/state/herdr-kit/daemon.log`; после `wsl --shutdown` открой Herdr заново |
| Окно не соединяется с движком | в `%USERPROFILE%\.wslconfig` не должно быть `localhostForwarding=false` |

Остальное – в [общей таблице](../INSTALL.ru.md#если-что-то-не-так).

## Проверки WSL

Чистая Windows Server 2025 с Ubuntu 24.04 проходит эти шаги в нашей [автоматической проверке](../tests/windows.ps1): установка, окно, разговор с агентом-заглушкой, картинки и буфер обмена, клавиши, оба языка, закрытие Herdr, удаление. В ежедневной работе на Windows его ещё никто не пробовал, поэтому пиши о том, что встретишь, в [задачу](https://github.com/KirillSachkov/herdr-kit/issues/new/choose).
