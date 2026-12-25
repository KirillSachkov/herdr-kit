# Windows

English · [Русский](windows.ru.md)

## Native Windows

Windows runs Herdr Kit and its agents directly. Open the Herdr desktop app at least once, choose the local Windows machine and install your agent in Windows. The native engine uses PowerShell, Git for Windows and the programs on your Windows PATH. The optional web panel uses Node.js and an installed Chrome, Edge or Brave browser. Keep WSL only if you want to run Linux agents.

From a checkout with a Windows Rust toolchain, open PowerShell in the repository and run

```powershell
.\install.ps1 -FromSource
herdr-app.exe do layout.switch --name kit
```

With a published Windows release you can run `.\install.ps1` without Rust. It selects the x64 or ARM64 ZIP and verifies the digest and GitHub build attestation. Install GitHub CLI and sign in with `gh auth login` first. Until a release includes the ZIP, use the source build. A local package you built yourself contains `herdr-kit/herdr-kitd.exe` and `herdr-kit/mod`. After extracting it, run `.\herdr-kit\herdr-kitd.exe setup .\herdr-kit\mod` from the extraction folder.

The installed engine is `%USERPROFILE%\.local\bin\herdr-kitd.exe`. Its state stays in `%USERPROFILE%\.local\state\herdr-kit`. To inspect or roll back an update, use `update status` or `update rollback` on this executable. The [native installation test](../tests/native-windows.cjs) uses a separate profile.

If you used WSL before, finish the active tasks first. Both installers write the same Kit layout and mod in Windows. Keep a copy of customizations and use only one engine for that layout. WSL chats, credentials and Linux paths stay in the distribution. Choose Windows project folders again.

## Updating an existing installation

Wait for tasks in all threads to finish. If you are in a Herdr thread, open a separate PowerShell window. From the updated checkout, repeat the installation and check the result.

```powershell
.\install.ps1 -FromSource
& "$HOME\.local\bin\herdr-kitd.exe" --version
herdr-app.exe status
```

Compare the version with `Cargo.toml`. Herdr should return an empty `errors` list. You can keep your current layout.

The installer updates `mods/kit`. Back up your edits first. If your layout uses a clone of the mod, merge the new files into the clone, including `platform.js`. Check the result with `herdr-app.exe check <path-to-clone>`.

## Optional WSL installation

On Windows Herdr keeps its window in Windows and your agents in Linux, inside [WSL 2](https://learn.microsoft.com/windows/wsl/install). herdr-kit is installed in that Linux too, next to the agents, and finds Herdr by itself. You need Windows 11 or 10 (22H2) on x86-64 or ARM64.

## Install

1. **Linux.** In PowerShell as administrator, then restart the computer if it asks:

   ```powershell
   wsl --install -d Ubuntu-24.04
   ```

   Open Ubuntu from the Start menu once and make a user. If you have a Linux already, `wsl --list --verbose` has to show version 2 for it.
2. **Herdr.** In an ordinary PowerShell:

   ```powershell
   irm https://releases.herdr.dev/app/install.ps1 | iex
   ```

3. **Join them.** Open Herdr, go to Settings → Machines, choose your Linux and let Herdr finish its own setup there. It is done when a terminal of Herdr shows the Linux prompt.
4. **An agent.** In the terminal of the Linux install Claude Code, Codex or [another one](../README.md#agents) and log in. An agent installed in Windows itself isn't seen from there.
5. **herdr-kit.** In the same terminal, with the Herdr window open:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/KirillSachkov/herdr-kit/main/install.sh | sh
   herdr-app.exe do layout.switch --name kit    # back: --name main
   ```

The same line updates. To remove it: `~/.local/bin/herdr-kitd remove`, in the Linux too.

## What is different

- The top right corner has the standard window controls. When the bar gets narrow, Files, Changes and Terminal keep their icons and show their names on hover.
- **Keep projects in the Linux**, for example in `~/work`. On `/mnt/c` everything works, but git and search are many times slower.
- **Keys** are on Ctrl and Ctrl+Shift: Ctrl+1 … Ctrl+9, Ctrl+Shift+N, Ctrl+Shift+W. Ctrl+? shows them all, the [guide](guide.md#keys) too.
- **Files from Windows** can be dropped, picked and pasted into the chat; the agent gets their path as Linux has it.
- **“Show in Explorer” and links** open the programs of Windows.
- **HTML files and videos on the right** need Chromium or Chrome in the Linux: `sudo apt install chromium-browser`, or Google's own package.
- **The agents go on** when you close Herdr. `wsl --shutdown`, a restart or sleep of the computer stops them; the threads and sessions stay.

## When something is wrong

| What you see | What to do |
| --- | --- |
| `Herdr doesn't work with this Linux yet` | step 3: choose this Linux in Settings → Machines |
| `Herdr works with …, and this is …` | you have several Linuxes: repeat step 5 in the one Herdr names |
| `The Herdr desktop app isn't installed` | step 2; Herdr has to be installed for the same Windows user |
| `herdr-app.exe: command not found` | open a new terminal, or call it by its full path: `/mnt/c/Users/<you>/AppData/Local/Programs/herdr-app/herdr-app.exe` |
| The list says that the engine didn't start | the last lines of `~/.local/state/herdr-kit/daemon.log`; after `wsl --shutdown` reopen Herdr |
| The window doesn't connect to the engine | in `%USERPROFILE%\.wslconfig` there must be no `localhostForwarding=false` |

Everything else is in the [common table](../INSTALL.md#when-something-is-wrong).

## WSL test coverage

A clean Windows Server 2025 with Ubuntu 24.04 goes through these steps in our [automatic check](../tests/windows.ps1): installation, the window, a conversation with a stand-in agent, pictures and the clipboard, keys, both languages, closing Herdr, removal. Nobody has used it for daily work on Windows yet, so write what you meet in an [issue](https://github.com/KirillSachkov/herdr-kit/issues/new/choose).
