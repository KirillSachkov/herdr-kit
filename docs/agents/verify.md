# Verify here

Facts for `verify-app`. The stand is the bench, a Linux with Herdr, this checkout and stand-in agents in Docker: [docs/testing.md](../testing.md#the-bench) has its commands and steps. The Herdr on this Mac is the owner's: look at nothing there, install nothing into it.

## Start

From the root of the checkout, at the SHA to verify, with `git status --short` empty:

```sh
export BENCH=kit-<task>    # a bench of your own; in every shell
bench/bench up             # five minutes the first time: run it in the background, its last line is “Ready”
bench/bench demo           # five threads in the projects shop and site
```

After a new commit: `bench/bench push` for `herdr/` and `tests/`, `bench/bench engine` for `src/`. Record `git rev-parse HEAD` in the clean host worktree before `up` or either refresh. The worktree’s Git metadata stays outside the mount. `herdr-kitd version` gives only the release number. The base to compare with is a second worktree with a `BENCH` of its own.

Stop: `bench/bench down all`, with your `BENCH` set: without it the common build cache goes.

## Drive

- **The window**: steps with a mouse and keys through `bench/bench do`. Look at the picture first, then press at its coordinates. Pictures are in `bench/shots/`: move those you need to `.evidence/`.
- **The engine and `kit`**: `bench/bench sh 'herdr-kitd kit threads'`, `… kit read <id>`.
- **What the window complains about**: `bench/bench sh 'herdr-app status'` has empty `errors`; `bench/bench log`. “A reload stranded script tasks” there is normal after `push`.

| The item needs | How to get it |
| --- | --- |
| A state of a thread: a question, a plan, an error, a limit, work in the background | `say '<word>'` and `key Return` in an open thread. The words are at the top of `tests/fake-claude.ts`, `fake-codex.ts`, `fake-acp.ts` |
| An agent that runs `kit` or another command | A message `$ kit new --report --title 'Check' 'Look at it'` |
| A long history, a thousand sessions | `bench/bench scroll`, `bench/bench speed` |
| A blink or a jump | `film`, in [Filming transitions](../testing.md#filming-transitions) |
| Russian texts | `bench/bench sh 'herdr-kitd lang ru'`, back with `lang en`; the open window follows. `push` puts English back into the window |
| A narrow window | In `do`: `for w in $(xdotool search --name Herdr); do xdotool windowsize $w 1200 1470; done`; `again` gives the whole width back |
| The phone | [Below](#the-phone) |

## The phone

The page of `mobile/` with a throwaway engine and the demo threads, on the Mac. It takes port 8741: `lsof -nP -iTCP:8741 -sTCP:LISTEN` shows whether somebody has it. In `bash`:

```sh
cargo build --release --locked && npm ci --ignore-scripts --prefix mobile
S="$PWD/.evidence/phone"; mkdir -p "$S/bin" "$S/.claude/projects"
cp tests/visuals.ts "$S/bin/"; for a in claude codex; do cp "tests/fake-$a.ts" "$S/bin/$a"; chmod +x "$S/bin/$a"; done
cat > "$S/run" <<END
#!/bin/sh
exec env -i HOME="$S" PATH="$S/bin:$PWD/target/release:$(dirname "$(command -v bun)"):$(dirname "$(command -v node)"):/usr/bin:/bin" LANG=en_US.UTF-8 KIT_ACCESS_FILE="$S/key" "\$@"
END
chmod +x "$S/run"
"$S/run" bash -c "$(sed -n '/^git config/p; /^for p in shop/,/^done/p' bench/start.sh)"
nohup "$S/run" herdr-kitd serve >"$S/engine.log" 2>&1 &
nohup "$S/run" node mobile/server.js >"$S/relay.log" 2>&1 & echo $! >"$S/relay.pid"
sleep 2; "$S/run" bun bench/demo.ts
```

Open http://localhost:8741 with `agent-browser` in a session of your own at 390 × 844, put the last line of `.evidence/phone/key` into the field, press Enter. Stop: `"$S/run" herdr-kitd stop; kill "$(cat "$S/relay.pid")"; sleep 2; rm -rf "$S"`. The engine ends a moment after `stop` returns and stays for good when its folder is gone before that.

## Look also at

- The light and the dark theme, both languages of every changed text, the neighbouring thread, a narrow window with Files open.
- What a mouse should try after which change: [docs/testing.md](../testing.md#what-to-check-with-a-mouse).

## Cannot be shown here

- macOS itself: its frame, fonts, ⌘ keys, notifications, the Dock. It is seen only after [installing](project-settings.md#release), so with «Сначала покажи» ask the owner whether to install the branch.
- Windows: `windows.yml` on GitHub, with pictures in its artifact.
- What a real Claude or Codex answers: the `live-*` checks, which spend the owner's limits.
- Pairing by the QR code through a VPS: `mobile/*.test.js` stand in.
