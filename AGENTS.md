# herdr-kit

A layout for the desktop app Herdr: a list of open threads, one chat for Claude Code, Codex and the agents that speak ACP, files and changes with comments for the agent. A Rust engine and a JS mod. Herdr itself, its plugins and the settings of the agents belong elsewhere.

## Language

Reply to the owner, write issues and commits in Russian. Everything else has English as its source:

- **A text people see** in the window or from the engine is written in English in the code, `T("…")` or `tr!("…")`, and gets its Russian in `herdr/mods/kit/ru.js` or `src/ru.json` in the same change. The tests fail on a missing one.
- **A document** is a pair, `X.md` in English and `X.ru.md` in Russian: README, INSTALL, CONTRIBUTING, SECURITY, CHANGELOG and the files of `docs/`. Both change together.
- Agent instructions with `docs/agents/`, skills, code, comments and what `install.sh` prints are in English only.

## Where to start

| Task | Start here |
| --- | --- |
| Build, fix or change anything, merge, install, release | The `pipeline` skill with [the settings](docs/agents/project-settings.md), both and the Issue read again after a compaction |
| Discuss or plan a change; a choice of behaviour or looks | [Decisions and documents](docs/agents/domain.md) |
| Record a task or an idea, take the next one | [Issue tracker](docs/agents/issue-tracker.md). A skill names a label such as `ready-for-agent` → [its label here](docs/agents/triage-labels.md) |
| Run a check, look at the window on the bench | [docs/testing.md](docs/testing.md) |
| Change these instructions or a skill | `writing-for-agents`. Skills in `.agents/skills` are copies from the library: change them with `skill-library`. `herdr/agent/skills/` is a part of this program and is changed here |

## Where things are

| Task | Read |
| --- | --- |
| The list, statuses, closing, children, handoff, the `kit` command | [docs/threads.md](docs/threads.md) |
| The chat, an agent's protocol, the engine | [docs/architecture.md](docs/architecture.md), sections Engine and Chat |
| Anything drawn in the window | [docs/architecture.md](docs/architecture.md), sections Window, Motion and Speed, then `~/.config/herdr-app/AGENTS.md`: Herdr's own guide to mods |
| A key, or what a key closes | [docs/architecture.md](docs/architecture.md), section Keys, then `herdr/mods/kit/bindings.js` |
| Herdr on Windows | [docs/windows.md](docs/windows.md), `src/windows.rs` |
| What agents of the chat are told | `herdr/agent/skills/`, with the `writing-for-agents` skill |
| Installing, updating, removing | `src/setup.rs`, `install.sh`, [INSTALL.md](INSTALL.md) |

## Rules

- This repository is public. Code, tests, pictures, issues and commits use invented names: `shop`, `site`. Paths, project names and talks of the owner's computer stay out.
- The engine changes a chat only through `Chat::with`. The lock of a chat is taken before the lock of an agent.
- The names of agents are known to `claude.rs`, `codex.rs`, `acp/known.rs` and `server.rs`; everything else goes through `agent.rs`, and the window asks `agents.js`.
- Session files of Claude and Codex are read only.
- Logic that can be tested stands apart from drawing: a pure module in `herdr/mods/kit/` with a test in `tests/`.
- A status, a limit or a rule has one home; look for it in `model.js` and `chat/threads.rs` before adding another.
- The document that describes a behaviour is changed in the same commit. What people will notice also gets a line under Unreleased in `CHANGELOG.md` and `CHANGELOG.ru.md`.
- What is seen is tried with a mouse on the bench. The owner's screen, mouse, running threads and installed Herdr stay theirs.
- A decision of the owner goes to [docs/decisions.md](docs/decisions.md) with its reason and date. A remark first looks for the rule that should have caught it: fix the way to it, or fix the one case; a new rule comes with the owner's word or a repeat.
