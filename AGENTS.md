# herdr-kit

A layout for the desktop app Herdr: a list of open threads, one chat for Claude Code, Codex and the agents that speak ACP, files and changes with comments for the agent. A Rust engine and a JS mod. Herdr itself, its plugins and the settings of the agents belong elsewhere.

## Language

Reply to the owner, write issues and commits in Russian. Everything else has English as its source:

- **A text people see** in the window or from the engine is written in English in the code, `T("…")` or `tr!("…")`, and gets its Russian in `herdr/mods/kit/ru.js` or `src/ru.json` in the same change. The tests fail on a missing one.
- **A document** is a pair, `X.md` in English and `X.ru.md` in Russian: README, INSTALL, CONTRIBUTING, SECURITY, CHANGELOG and all of `docs/`. Both change together.
- Agent instructions, skills, code, comments and what `install.sh` prints are in English only.

## Where to start

| Task | Read first |
| --- | --- |
| The list, statuses, closing, children, handoff, the `kit` command | [docs/threads.md](docs/threads.md) |
| The chat, an agent's protocol, the engine | [docs/architecture.md](docs/architecture.md), sections Engine and Chat |
| Anything drawn in the window | [docs/architecture.md](docs/architecture.md), sections Window, Motion and Speed, then `~/.config/herdr-app/AGENTS.md`: Herdr's own guide to mods |
| A key, or what a key closes | [docs/architecture.md](docs/architecture.md), section Keys, then `herdr/mods/kit/bindings.js` |
| Herdr on Windows | [docs/windows.md](docs/windows.md), `src/windows.rs` |
| What agents of the chat are told | `herdr/agent/skills/`, with the `writing-for-agents` skill |
| Installing, updating, removing | `src/setup.rs`, `install.sh`, [INSTALL.md](INSTALL.md) |
| Which check to run, the bench | [docs/testing.md](docs/testing.md) |
| A choice of behaviour or looks, a new feature | [docs/decisions.md](docs/decisions.md) |

Open work and ideas are the [GitHub issues](https://github.com/KirillSachkov/herdr-kit/issues). Their labels and rules: [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md). One labelled `idea` waits for the owner's yes. An unfinished piece of work leaves its state and the next step in its issue.

## Rules

- This repository is public. Code, tests, pictures, issues and commits use invented names: `shop`, `site`. Paths, project names and talks of the owner's computer stay out.
- The engine changes a chat only through `Chat::with`. The lock of a chat is taken before the lock of an agent.
- The names of agents are known to `claude.rs`, `codex.rs`, `acp/known.rs` and `server.rs`; everything else goes through `agent.rs`, and the window asks `agents.js`.
- Session files of Claude and Codex are read only.
- Logic that can be tested stands apart from drawing: a pure module in `herdr/mods/kit/` with a test in `tests/`.
- A status, a limit or a rule has one home; look for it in `model.js` and `chat/threads.rs` before adding another.

## Work

1. Work on `main`. A big change made beside another agent's goes to a worktree.
2. Run the checks that [docs/testing.md](docs/testing.md) names for what you touched. What is seen is also tried with a mouse on the bench: `bench/bench`. The owner's screen, mouse and running threads stay theirs.
3. Update the document that describes the behaviour, in the same commit, and `CHANGELOG.md` under Unreleased when users will notice.
4. Commit and push to `main`, then check that CI is green. It runs on Linux; for macOS the same tests on this Mac count, and a release runs them on both.
5. `./install.sh`, which builds from the source in a clone, puts it into the owner's Herdr; bring `main` up to date first. A change in `src/` restarts the engine, so the script refuses while an agent works: wait for it, `--now` needs the owner's yes. If you yourself run in a chat of Herdr, the busy one is you: finish the turn with the command for the owner. Then `herdr-app status` has empty `errors`.

An assigned change includes its commit, push, install and, when users will notice it, a [release](#release). Ask the owner before: a change of what [docs/decisions.md](docs/decisions.md) says, a new dependency on an outside service, a change of the repository's settings, deleting anything in `~/.local/state/herdr-kit` or `~/.config/herdr-app`.

A decision of the owner goes to [docs/decisions.md](docs/decisions.md) with its reason and date. A remark first looks for the rule that should have caught it: fix the way to it, or fix the one case; a new rule comes with the owner's word or a repeat.

## Release

Everybody else gets herdr-kit from the newest release, so a fix reaches them only with one. Release at the end of every assignment that left something under Unreleased: once for all of its commits, a patch version for fixes alone, a minor one for anything new.

1. In one commit set the version in `Cargo.toml`, run `cargo build` for `Cargo.lock`, and turn Unreleased in `CHANGELOG.md` and `CHANGELOG.ru.md` into `## [x.y.z] - date` with its link at the end.
2. With CI green, `git tag vX.Y.Z && git push origin vX.Y.Z`. `.github/workflows/release.yml` tests, builds for the three systems and publishes. “Not acquired by Runner” means GitHub had no free Mac: `gh run rerun <id> --failed`.
3. Done when the line from the README installs that version on a clean Linux with Herdr: `bench/bench sh`.

A published version stays as it is; a mistake in it is fixed by the next one.
