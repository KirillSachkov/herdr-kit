# Checks

English · [Русский](testing.ru.md)

| What | Command | Time |
| --- | --- | --- |
| The engine | `cargo test --release` | 10 s |
| Pure logic of the window | `bun test tests/*.test.ts` | 1 s |
| Child threads, handoff, changing the agent, the `kit` command | `bun tests/threads.ts` | 12 s |
| Agents over ACP: conversation, access, stopping, history, terminal | `bun tests/acp.ts` | 30 s |
| Load, broken agents, a crash of the engine | `bun tests/load.ts` | a minute |
| Installing, updating, removing: `install.sh`, `herdr-kitd setup` and `remove` | `bun tests/install.ts` | 3 s |
| Herdr loads the mod and draws a sample chat (`sample` in `chat.js`) | `herdr-app check herdr/mods/kit` | 1 s |
| The real Claude and Codex | `bun tests/live-chat.ts`, `bun tests/live-agents.ts`, `bun tests/live-visual.ts` | a minute when run together |
| Speed on your own folders | `bun tests/live.ts <folder>…` | a minute |
| Installation and the window on Windows | `gh workflow run windows.yml` | 6 min on GitHub |
| Mobile relay, pairing, revocation and chat operations | `npm ci --ignore-scripts --prefix mobile && node --test mobile/*.test.js` | 3 s |
| The window and the mouse | `bench/bench` | by steps |

All but the first two and `check` take the engine from `target/release/herdr-kitd`. `cargo test` doesn't rebuild it: run `cargo build --release` first.

The first six rows run in CI: on Linux after every push, on macOS also in a pull request and before a release. The `live-*` checks spend the limits of a person: run them when the talk with agents has changed, and pass words to take a part: `bun tests/live-agents.ts threads`.

`tests/lang.test.ts` and the tests of `lang.rs` check the dictionaries: every text has a Russian one, none is left over, Cyrillic stands in them only. They also compare the English and Russian documents: the same number of headings, table rows and code blocks.

In tests the engine always lives in a folder of its own through `HERDR_KIT_STATE`. The real one, with the person's chats, is never touched.

## The bench

`bench/bench` starts a Linux with Herdr, this repository and stand-in agents in Docker, to check with a mouse without taking the person's screen. The window is the same there, the fonts and the frame are those of Linux.

```sh
bench/bench up            # a few minutes the first time
bench/bench demo          # a few threads that look like work
bench/bench push          # after an edit in herdr/ or tests/
bench/bench engine        # after an edit in src/
bench/bench scroll        # three long chats with numbered rows, checks the page boundaries
bench/bench speed         # a minute: what the window and the engine cost with a thousand sessions; `speed switching` runs one part, `speed switching 5` five times and gives the middle
bench/bench speed scrolling 5    # the same stretch from the end five times
bench/bench speed continuous 3   # keep reading up across earlier pages
bench/bench do <<'S'
at 610 640                # a click at a point of the picture
say 'ask'                 # paste a text
key Return
look answer 2             # a picture in 2 seconds: bench/shots/answer.png
S
bench/bench down
```

Coordinates are pixels of the picture. `theme dark` and `theme light` change the theme, `again` reopens the window, the other steps are in `bench/steps.sh`. `BENCH=<name>` before any of these commands gives a second bench beside the first. The keys on the bench are those of Linux: `key ctrl+shift+n`.

### Filming transitions

A picture doesn't show a blink. `film name seconds 'steps'` records the window 60 times a second, then `bench/film.ts` reads the recording:

```sh
bench/bench do <<'S'
FILM=moves                        # or all: every change; 2600-2900: the frames between two moments
xdotool mousemove 180 240; sleep 0.4
film to-second 1 press            # press is a click, time counts from it; another start is mark
S
```

`BLINK`: a part of the window was empty for a moment. `JERK`: the feed jumped there and back. `flash`: a noticeable leap within one frame. The frames are in `bench/shots/name.png`: compare the words of the report with them, an answer to two quick edits looks like a jerk too. The bench draws with the processor, so a frame lasts 15–60 ms: the order of frames is real there, their rate isn't.

The pictures of the README come from the story `STORY` in `tests/fake-claude.ts`, which `bench/bench demo` runs: they show words, not the answers of a stand-in.

`tests/fake-codex.ts` stands in for Codex and understands `slow`, `steps`, `plan`, `limit` and `recall`, which repeats what it was told before the message.

Claude's place is taken by `tests/fake-claude.ts`, which speaks the protocol of Claude Code without a model. A word in the message chooses what it does: `ask`, `question`, `plan`, `edit`, `long`, `slow`, `fail`, `limit`, `table`, `mixed`, `storm`, `back` (a command in the background), `beside` (a sub-agent there), `wake` (it answers, then goes on by itself); a line `$ command` runs in the folder of the thread; `tell path` says what is in the file. For pictures it understands ordinary words as well: `Fix the login`, `Rebuild the site`, `Compare …`, `Work out …`. The whole list is in the file itself. It takes the `visual` blocks from `tests/visuals.ts`.

`tests/fake-acp.ts` speaks ACP. Its habits go by the name it is started under: `opencode` can do everything, `gemini` has the old lists and no way back to a terminal, `dsh` has a sandbox without questions. The words are at the top of the file. It doesn't replace real agents: after an edit in `src/acp/` go the same way with an installed one.

`bun tests/seed.ts <empty home>` makes a thousand sessions to check speed with. To measure in the window, `herdr-app do kit.perf` switches it on and off; the numbers are the `kit-perf` lines in the log of the app.

## Windows

`windows.yml` puts a Linux, Herdr and herdr-kit on a clean Windows by the steps of the [instruction](windows.md) and checks the window, a conversation with a stand-in, paths, the clipboard and keys (`tests/windows.ps1`). It runs before every release, and by hand when `setup.rs`, `windows.rs`, `install.sh` or the table of keys has changed. Pictures of the window are in the artifact `windows`: look at them, the script doesn't see everything.

## What to check with a mouse

Any edit in `herdr/mods/kit/` that can be seen: the case itself, the neighbouring thread, the light and the dark theme. Look right after `bench/bench push` too: parts of the previous build are still on screen then. The tests don't see overlaps, jumps or a click that didn't arrive. On a Mac `herdr-app status` is enough after the installation: the `errors` field is empty.

For continuous scrolling, run `bench/bench scroll`. In **Long history**, scroll up past 100 prompts and back by the same number of wheel ticks. The same text should return to the same height, even though the first page starts halfway through a turn. Drag the scrollbar, then try Home, Page Down, Page Up and End with the composer empty. In a saved empty thread, Home should do nothing and leave no error. Start the stand-in with `slow`, scroll up while it writes and switch away and back. Check the same message stays in view and the down arrow returns to the reply. In **One long turn** search for `Answer 0217` on the first opening and wait for earlier pages to arrive. The match should stay in view. In **Many steps** find `Step 0248` and open it. Its output should say `Fine 0248`.

In a long thread, have the stand-in fail the first command of a group, retry it successfully, then keep writing. Click **Retry passed** while it writes. The failed command and its output should stay in view. Check the window log for errors about a released view, even when the status command reports no errors.

In a narrow window with Files open, open a thread with a long paragraph and two portrait images. Widen the window without leaving the thread. The paragraph should be as wide as when opening the thread directly in a wide window. Repeat without attachments and with a short reply.
