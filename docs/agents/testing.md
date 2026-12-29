# Testing strategy

Write a failing behaviour test first for a new feature or a fix, see it fail for the expected reason, then implement. The commands, their times and the stand-in agents are in [docs/testing.md](../testing.md).

These seams are agreed; ask the owner only about a new kind of seam:

- **The engine over its socket**, with the real `kit` and stand-in agents, in folders of its own: `tests/threads.ts` for threads and handoff, `tests/acp.ts` for agents that speak ACP, `tests/load.ts` for load, crashes and broken agents. They run `target/release/herdr-kitd`: build it first.
- **Installing, updating, removing** in a made-up home: `tests/install.ts`.
- **The logic of the window**: a pure module of `herdr/mods/kit/`, without drawing, `tests/<module>.test.ts`.
- **A pure function of the engine** whose cases the socket reaches only with difficulty: `mod tests` in its own file in `src/`.
- **The phone and its relay**: `mobile/*.test.js`.
- **Drawing, wording, colours, spacing, the mouse and motion** get no test: they are looked at on the bench by [verify.md](verify.md), the state before the change included.

One test covers one risk. While building run what the change touches; the checks of [the settings](project-settings.md#checks) once at the end.

Tests may use invented projects, `shop` and `site`, and the stand-ins of `tests/fake-*.ts`; a new habit of an agent is added there. Never the state of the installed herdr-kit.
