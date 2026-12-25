# Changelog

What changes for the people who use herdr-kit. The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), the versions are [SemVer](https://semver.org): before 1.0 a minor version may change how things work.

## [Unreleased]

## [0.1.1] - 2026-12-25

- Without any agent on the computer the model button offers to install one; it used to look for models for ever.
- The list of agents to install no longer breaks the chat when Claude Code or Codex is missing.
- A new thread begins with an agent that is installed, not always with Claude.
- `herdr-kitd remove` also takes the links to itself and what Herdr remembered of the layout.

## [0.1.0] - 2026-12-25

The first release. Tested with Herdr 0.1.21 on macOS (Apple Silicon) and Linux.

- **Threads:** one list of open conversations and terminals that stay until you close them, with marks for “working”, “asks you”, “done” and “failed”, seven looks and search through every session on the disk.
- **One chat for every agent:** Claude Code, Codex, OpenCode, Kimi, DeepSeek Harness, Qwen Code, Gemini, Copilot, Grok, Goose, Kilo, Oh My Pi and others, with attachments, a queue, permission cards and plan limits. The agent or the model can be changed in the middle of a conversation.
- **Child threads and handoff:** agents give work to other agents, and answers come back by themselves.
- **Files and changes** on the right, with comments that go to the agent, and a view for whatever an agent makes: Markdown, HTML, PDF, tables, documents, notebooks, video.
- **Drawings in answers:** charts, sliders with formulas, diagrams.
- **Terminals** in the list and beside the conversation.
- **Installation in one line**, without Rust or Bun, and removal with one command.

The texts of the window are in Russian.

[Unreleased]: https://github.com/KirillSachkov/herdr-kit/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/KirillSachkov/herdr-kit/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/KirillSachkov/herdr-kit/releases/tag/v0.1.0
