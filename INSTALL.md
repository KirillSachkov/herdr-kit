# Installing herdr-kit with an agent

English · [Русский](INSTALL.ru.md)

For the agent that installs, updates or removes herdr-kit on the user's computer. The user reads the [guide](docs/guide.md).

## Install

1. **Look.** Run `uname -sm`, `herdr-app --version` and `~/.local/bin/herdr-kitd --version`.
   - `herdr-kitd` answers: herdr-kit is here already, go to “Update”.
   - The system is macOS on Apple Silicon or Linux on x86-64 or ARM64: go on. A Mac with Intel has a build of its own since 0.8.0. On Windows use the [native installer](docs/windows.md).
   - `herdr-app` is missing: look for `~/.local/bin/herdr-app`, `~/Applications/Herdr.app` and `/Applications/Herdr.app`. None there: offer the user to install the Herdr app the way <https://github.com/herdrdev/herdr-app#install> describes, and wait for their yes.
2. **Herdr has been opened once.** The file `~/.config/herdr-app/layouts/main.json` is there. Otherwise ask the user to open Herdr, or open it with their consent.
3. **Say what will change and get a yes.** A program at `~/.local/bin/herdr-kitd`; in `~/.config/herdr-app` the folder `mods/kit`, the file `layouts/kit.json` and the sections `layout:kit` and `mod:kit` of `keys.json`; the state in `~/.local/state/herdr-kit`. Herdr itself keeps the kit's view settings in its `shared.json`. Herdr's own window and the user's keys stay. A request to install herdr-kit that already followed such a list is the yes.
4. **Install.** The script checks the download against its checksum and Herdr loads the mod for a trial before anything is changed.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/KirillSachkov/herdr-kit/main/install.sh | sh
   ```

   When it stops, its last line says why and what to do.
5. **Turn it on**, with the Herdr window open: `herdr-app do layout.switch --name kit`. Back to Herdr's own window: the same with `--name main`.
6. **Check.** The installation is done when both hold:
   - `herdr-app status` shows `"layout": "kit"` and an empty `errors`;
   - `~/.local/bin/herdr-kitd ensure >/dev/null && echo ok` prints `ok`. Keep the redirect: the output holds a secret token.
7. **See to an agent.** The chat needs at least one of `claude`, `codex`, `opencode`, `kimi` or another from the [list](README.md#agents). None there: ask which one the user wants and install it the way its makers say; the button “Install an agent” in the window does it too. Logging in is theirs to do.
8. **Hand it over.** Tell the user:
   - a Herdr that is new greets them with a “Welcome” dialog, which they can close;
   - ⌘N, on Linux and Windows Ctrl+Shift+N, begins a thread, ⌘/ or Ctrl+? lists the keys;
   - the window speaks the language of the system, `~/.local/bin/herdr-kitd lang en` or `ru` chooses another;
   - the button with a shield under the field sets what the agent may do without asking;
   - the guide is at <https://github.com/KirillSachkov/herdr-kit/blob/main/docs/guide.md>.

## Update

1. Compare `~/.local/bin/herdr-kitd --version` with the [newest release](https://github.com/KirillSachkov/herdr-kit/releases/latest). The same: say so and stop. Otherwise tell the user what is new.
2. Run the line from “Install” again. Threads, sizes and keys stay.
3. From 0.10 onward, compatible updates keep the session host running until its work ends. For the first upgrade from an older version or an incompatible update, wait if the installer reports busy agents. In a Herdr chat, choose **When idle** in Kit updates or give the user the install command. Only use `--now` with explicit consent to interrupt the turns.
4. Check as in step 6 of “Install”.

An exact version, an older one too: `| sh -s -- --version 0.1.0`.

## Remove

```sh
~/.local/bin/herdr-kitd remove          # keeps the list of threads for another time
~/.local/bin/herdr-kitd remove --all    # forgets it too
```

Ask which one the user means. Herdr's own `shared.json` keeps a few view settings of the kit, they do nothing without it. `--all` also deletes what was said in chats of agents other than Claude Code and Codex as herdr-kit kept it; the sessions of the agents themselves stay with them.

## When something is wrong

| What you see | What to do |
| --- | --- |
| `herdr-app: command not found` after installing Herdr | open a new terminal, or call `~/.local/bin/herdr-app` |
| `Herdr's main layout has no block …` | this Herdr is newer or older than herdr-kit knows. Update both; if it stays, [open an issue](https://github.com/KirillSachkov/herdr-kit/issues/new/choose) with the user's consent |
| `errors` in `herdr-app status` | run the installation line again, then look at `errors` once more |
| The list or the chat says that the engine didn't start | the last lines of `~/.local/state/herdr-kit/daemon.log` |
| An agent is missing from the model menu | its command has to be in `PATH` or where its installer puts it; reopen the menu after installing |
| HTML files don't open on the right | they need Chrome, Edge, Brave or Chromium on the computer |

## Kit updates

Click ↑ next to Settings in the Kit sidebar. The default is a stable release check every six hours. Manual disables polling for releases. Check now still checks stable releases. Pre-releases includes stable and preview tags. Main follows the builds of main, which are published by hand between the releases. A custom source must publish the same packages through its release.yml workflow with tags like `build-BRANCH-COMMIT` (full commit hash). Only trust a repository whose code you would run. Branch names here use letters, digits, dots, underscores or hyphens.

While Kit is open, it checks the schedule every 15 minutes. A notification appears once per build. Skip hides it, or defer it for a day. Background downloads are optional. Confirm Install to verify and apply the displayed build. When idle schedules that exact build for the next idle check, even after reopening Kit. Cancel it in the same window. Switching channels cancels the pending build. Going back from main to Releases can install an older version.

Use curl, tar and a current authenticated GitHub CLI (`gh auth login`) in the engine's environment, including Windows itself for native installations. The installer checks the GitHub asset digest and verifies GitHub build provenance before extraction. A local file also needs online provenance verification. Installing an older package without this manager removes the update button. In that case run the normal installer again to return to a newer version.

Kit checks for busy agents, validates the mod with Herdr and keeps three snapshots under `~/.local/state/herdr-kit/updates`. Roll back restores the previous engine, Kit layout and Kit mod. History shows the last 30 switches. Copied layouts and mods stay separate and do not inherit updates. Keep your edits in a clone because changes made directly in mods/kit are replaced. No update migrates native Windows installations into WSL.

```sh
herdr-kitd update status
herdr-kitd update set channel main
herdr-kitd update check
herdr-kitd update install 'OWNER/REPO@TAG'
herdr-kitd update local /path/to/verified-build.tar.gz
herdr-kitd update rollback
```
