# Decisions

English · [Русский](decisions.ru.md)

What the owner chose and why. A new decision goes at the end of its section with a date. Do not delete a cancelled one: add what replaced it. An agent's proposal does not count as a decision until the owner has agreed.

## Scope

- **We write our own** (23.12.2026). We do not install other people's Herdr plugins and do not assemble from pieces. Orca, T3 Code and bb are sources of techniques.
- **We work only with Herdr** (24.12.2026). What was started in other programs we do not continue and do not show in the list: such sessions are only in search.
- **The agents are Claude Code and Codex** (23.12.2026). There is a place for a new one, `agent.rs`, but we do not add others yet. Replaced by the next one.
- **We fully support other agents too** (24.12.2026): OpenCode, Kimi, DeepSeek Harness and the rest, the way Orca does it. One chat for all, each has in it what it can do itself.
- **There are no commits, stage or push in the window** (23.12.2026). The owner does not commit by hand. What is needed is viewing and editing files, changes and comments for the agent.
- **The standard `main` layout does not change** (23.12.2026). Everything of ours is in the `kit` layout, one command brings you back.
- **The repository is public, the licence is MIT** (24.12.2026). There is nothing personal in code, tests or pictures.
- **Anyone can install it** (25.12.2026), themselves or through their agent: releases with ready builds, one line to install and update, an instruction for the agent and a guide for the person. Rust and Bun are needed only by those who change the code. The policy of releasing after every merge (28.12.2026) was replaced on 30.12.2026.
- **Two languages, English and Russian** (25.12.2026): the window, the engine, all documents. The source one is English, as is usual in open projects; the window speaks the language of the system, and it can be chosen in the window itself.
- **Windows without a WSL requirement** (25.12.2026). We build a native `herdr-kitd.exe` for local agents and keep the Linux build for agents in WSL. Before, it was WSL only; the native build came from a contributor ([#4](https://github.com/KirillSachkov/herdr-kit/pull/4)).
- **A phone goes through the person's own VPS** (25.12.2026, [#5](https://github.com/KirillSachkov/herdr-kit/pull/5)): there is no server of ours, the engine listens on `127.0.0.1` as before, and nothing of it runs until the person sets it up.
- **A tool of another program lives with that program** (25.12.2026). The Skills tab is for those who have the skill library, so its project ships, installs and removes it; the general build knows nothing about skills. The kit only gives a place in the panel, see [architecture](architecture.md#tabs-of-other-mods).
- **GitHub tests on Linux and Windows, macOS is tested on the owner's Mac** (28.12.2026). GitHub often has no free Mac, and releases waited for one for over an hour; Linux covers nearly the same code. The two archives for macOS are still built at GitHub, both on one Mac (29.12.2026), so a release waits for one free machine and not for two.
- **Few tests, each for a fault nobody would notice otherwise** (29.12.2026). The owner found that there were too many. What is seen in the window at once, such as wording, colours and spacing, is judged by the eye, and one fault is caught in one place. Lost messages, files, permissions, pairing, installing and stored data stay covered.

- **Show the checked result by default** (30.12.2026). The owner can review a change before it reaches `main` and choose when to distribute it. An explicit merge request covers the merge. Installation, release and deployment each need an explicit request. The [settings](agents/project-settings.md) list what the push itself publishes.

## Window

- **A chat instead of a terminal**, one for both agents, with a "Continue in a terminal" button (23.12.2026).
- **A terminal without an agent is the same kind of row in the list as a thread** (24.12.2026): opening just a terminal in any folder must be as easy as starting a chat.
- **A terminal next to a thread is a third tab on the right** (24.12.2026), as in Orca: ⌘J, right in the folder of the open thread. The terminal is shared by the folder, like files and changes; a new one opens on a press, not by itself on moving to a thread. With the last thread of a folder its quiet terminals close, and those where something is running stay.
- **Files and changes are on the right**, there are no tabs in the centre (23.12.2026): a split the owner got used to in Herdr.
- **Any file that an agent made opens on the right** (24.12.2026), in any format and from any folder, as in Orca. Only a button leads outside, to another program.
- **Minimal and modern.** Rounded "islands", calm animations. There are no large project icons, no extra captions and no hint over a thread.
- **A status is a mark, not a word** (24.12.2026).
- **Marks are thin lines like the blue ring** (25.12.2026), with nothing filled: the green disc with a tick was too big and drew the eye. Only what goes on has a ring; the tick, the question and the exclamation mark stand without one.
- **A thread with work in the background says so** (25.12.2026): the agent is quiet, but the thread is busy, and that has to be seen in the list. Its ring is orange (26.12.2026), so that it differs at a glance from the blue one of an agent at work; the pill over the field has the same colour. An unread answer, a question and an error come first.
- **The list starts as in T3 Code** (25.12.2026): cards with the project, the thread and its answer. The owner chose it out of the seven; the others stay a press away.
- **The word worktree stays in English** (23.12.2026).
- **Speed matters more than decoration.** The engine is in Rust, the window must not jerk. The rules are in [architecture](architecture.md#speed).
- **Closing a terminal asks nothing** (24.12.2026): the session stays on disk.
- **Everything an agent puts out opens inside Herdr** (24.12.2026): files, HTML, sites, video, links for editors, and also what the agent itself runs through `open` or `code`. Pages are live: they can be scrolled, clicked and filled in. Another program only by a button or when it was named. Sites are excluded as of the same day, see the next one.
- **No browser in Herdr for now** (24.12.2026). The tab with sites was removed: it lagged, did not open a second time and had no tabs of its own, and it is not needed now anyway. Sites and localhost are opened by the person's ordinary browser; files, including HTML and video, are still on the right.
- **An HTML file goes to the browser by a right click** (27.12.2026), on any file or link: a page made for a browser is easier to look at there. A plain press still opens it on the right.
- **Keys are comfortable and do not get in each other's way** (25.12.2026). ⌘W closes the thread, and if something is open over it, that first; the neighbour comes on screen. ⌘1–9 is a thread by its place in the list, ⌘⌥↓ and ⌘⌥↑ the neighbouring one. The sets for Mac and for Linux with Windows differ: we take nothing away from programs in the terminal or from the system. We do not touch the person's own keys.
- **Work in the background is a pill with a list** (25.12.2026), as in Orca: a row for each command took too much room over the field. Subagents are counted and listed apart from commands: in one list they looked like just another command.
- **A work summary in the chat** (28.12.2026). Adjacent commands share one row and output scrolls separately. The row says nothing of failed steps, as in Orca: an agent tries, fails and goes on by itself, so a red count only drew the eye. It was there for a few hours, and the owner had it removed the same day, on the phone too. The chat keeps the reading position so a long run of commands leaves the conversation readable.
- **The window of limits is minimal and modern, and resets are used from it by hand** (28.12.2026), roughly as in Orca: the old table looked dated, and the number of resets was nowhere to be seen. The person presses and confirms; nothing uses a reset by itself.

## Threads

All on 24.12.2026.

- **A thread is open until the person closes it**, and it stays in its place. Before, quiet threads left the list after some time, and the owner lost them. There are no timers, no auto-archive and no "snooze".
- **There is no archive.** Search finds what is closed. A second list would have to be sorted through.
- **The main view is "Threads"**: one list, the project is captioned in the row. The view by projects stays in the settings.
- **A child is only a thread whose answer the parent needs.** The project does not matter. Everything else an agent created is an independent thread. There is one level: nobody reads a deeper tree.
- **The result comes as a message and wakes the parent.** Polling would spend limits.
- **The person sees only the child's question.** Its "done" concerns the parent. The question is shown right in the parent's chat, so as not to go looking for it; it does not wake the parent's agent.
- **Closing the parent** closes finished children, working ones become ordinary: work does not break off silently.
- **A handoff is a short brief and a link to the old thread**, not a copy of the correspondence. The old one stays until it is closed.
- **The agent and the model are changed right in the chat, in the middle of a conversation** (24.12.2026): the chat is a common place for any agents. The mechanism was checked against Orca: the choice takes effect from the next message, the new agent gets a retelling, access is not widened. Our own difference: an agent that comes back continues its previous session and learns only what it missed. A handoff remains for another case: starting with a clean slate with a short brief.
- **While the agent works, Enter queues** (25.12.2026), as in Orca: a thought on the way doesn't push into the work that goes on. Into the turn it goes by ⌘Enter or from the queue, by the person's own hand. An answer to the agent's question doesn't wait.
- **Fast mode is only ever turned on by the person** (25.12.2026): it costs more, with Claude money beyond the plan. So it goes off with a model that lacks it and stays off, and the threads an agent starts don't take it over. Which models have it, the agents say themselves; the one exception is Opus 4.8, which the CLI still names and the API [refuses](https://code.claude.com/docs/en/fast-mode).
- **An agent starts threads at the person's request or by a project rule** and manages only its own. Others' after consent.
- **The person rules the list of projects, by hand or through an agent** (25.12.2026). A project taken out stays out, though sessions go on there: before, it came back by itself. Removing touches nothing on the disk.
- **The mechanism was checked against the bb sources** ([12ebafd](https://github.com/get-bb/bb/tree/12ebafd436d09bcdb1e5c3643d3ae234ddcde06a/apps/server/src/services/threads), 24.12.2026). From there come the rules for when to answer the parent, and the queue on disk before sending. Not taken: four levels of nesting, a notification setting for each child, waiting with a `wait` command and gathering several answers into one message, as bb throws away the text of the answers in doing so.
- **"Full access" asks leave for nothing** (25.12.2026): an agent does the whole job by itself, so the engine allows even the removals that Claude Code asks about in its mode without questions. A question, a plan and what the person's own rules ask about stay.
- **Keep active agents across updates and reconnects** (26.12.2026). Repeating a task can run a command twice. As in [Orca 1.4.322](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/provider-relay/provider-relay-launch-inventory.ts), reconnect to the live owner and [avoid a second writer](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/main/provider-relay/provider-relay-kept-rebind.ts). Kit keeps the whole session host, including outstanding questions, until it can safely switch.
