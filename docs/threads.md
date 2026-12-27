# Threads and the list on the left

English · [Русский](threads.ru.md)

How threads behave for the person and what the program does to make that happen. The reasons are in [decisions](decisions.md).

- A thread is one conversation. The agent and the model in it can be changed along the way, [see below](#changing-the-agent). It is in the list from the first message until it is closed, even if that takes a month. New ones are on top, pinned ones stand apart above them, rows do not move by themselves: only the mark changes. There are no timers, no archive and no "snooze".
- The cross, ⌘W or ⌘⇧⌫ closes a thread: it leaves the list and lets its agent go, the session stays on disk, and its neighbour comes on screen. ⌘W first closes what is open over the thread, ⌘⇧⌫ closes the thread at once. The keys named here are those of a Mac, the others are in the [guide](guide.md#keys). Search finds a closed one, ⌘⇧T brings back the last one. A thread that is brought back goes to the top, like a new one. A working thread asks for a second press of the key, which stops the agent. The same applies to a terminal, however it is closed: ⌘⇧⌫, ⌘W or the cross.
- A terminal without an agent is in the same list. ⌘T opens it where the window is now: in the folder of the chat, of the open terminal or of the new thread, and in a new worktree if New worktree is selected. The terminal button above the list offers this same folder, the projects, the home folder and any other one; the menus of a project and of a thread have the same. The title of the row is the name it was given or the program that is running, under it are the project, the folder inside it and the branch (`whereOf` in `model.js`). It has no status: a long command such as a server is not waiting for anything. A closed terminal, including one that ended by itself, brings back the chat it was opened from (`backToChat` in `store.js`). ⌘⇧T does not bring it back: it has no session.
- The list holds only what is open in Herdr. Sessions started in other programs are in search; one opened from there becomes an ordinary thread.
- A child thread is only one whose answer has to return to the parent; the project does not matter. It stands indented under the parent, there is one level. A collapsed parent shows the most urgent mark of its child threads. The result of a child thread goes to the parent, so only its question calls for the person. That question is also shown in the parent's chat, above the input field, with a caption that says who is asking: an answer given with a button goes to the child thread, the parent's agent does not learn of it. To answer in words, do it in the child thread itself; the caption leads there. Questions of the thread's own agent come first, but the card on screen does not change until it is answered. There is no sound if the parent is open. When the parent is closed, finished child threads close with it, working ones become ordinary threads.
- As in [Orca](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/renderer/src/components/native-chat/pane/actions/use-native-chat-context-menu.tsx), right-click anywhere in the conversation to open the thread menu at the pointer. On a message you can also copy the whole message, selected text or a code block. A link or a file has a menu of its own: open an HTML page in the browser, copy the path. The input field keeps its own editing controls.
- Double-click a word and keep the second press down to extend the selection by whole words within the same passage. Copy with ⌘C on macOS or Ctrl+C on Linux and Windows, even if you started selecting in the margin.
- The header arrow and “Hand off or assign a task…” in the thread menu open an [agent and context chooser like Orca 1.4.322](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/renderer/src/components/agent-session-continuation/AgentSessionContinuationDialog.tsx). Hand off once the agent has finished or stopped. Assign a task with or without a reply even during a turn. A child can only hand off its own work.
- “Latest status” starts a new session in the same folder with the first request, recent steps and task list. As in [Orca](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/shared/agent-session/conversation-context/agent-session-continuation.ts), “Read full history” asks the new agent to read the conversation first, here with `kit read <id> --all`. Both work after a usage limit and let you add a next step or copy the brief without starting. With the next step blank, “Ask for a brief” lets the original agent prepare and launch the handoff. After an error the engine uses the end of the conversation. A terminal with a known session offers the two direct options.
- After launch the successor takes over the children and any reply due to the parent. The original stays in the list. An independent task and a task with a reply get their own instructions and a link to the source. They share the folder by default. A new worktree starts at the current commit.
- As in [Orca’s menu](https://github.com/stablyai/orca/blob/c5ec58c36a9a914e56abd73b93273a5717efbe80/src/renderer/src/components/native-chat/pane/actions/NativeChatPaneMenuItems.tsx), copy the active agent’s session ID and the stable Kit thread ID separately. For Kit chats either works in search and with `kit read`, `send`, `stop` and `close`. A previous session ID also addresses the whole thread.
- The status is the same everywhere: in the list, on the project, in search and for ⌘⇧U. The rules are in the comment on `buildThreads` in `model.js`:

  | Mark | When | How it goes away |
  | --- | --- | --- |
  | yellow "?" | the agent asked | answer |
  | red "!" | the answer broke off with an error, and the thread has not been opened since | open |
  | green tick | the agent finished, and the thread has not been opened since | open |
  | blue ring that turns | the agent is busy | it finishes by itself |
  | still orange ring with a dot | the agent is quiet and its answer read, but something it began goes on in the background | it ends or is stopped |

  For a terminal, Herdr itself tells the status. "Mark as unread" brings the tick back. An answer stopped by hand asks for nothing. A listener restart keeps the turn alive. Losing the session host itself marks an unfinished turn as an error.
- The words "thinking" and "working" appear neither in the list nor in the chat, only the mark. `mark` in `ui.js` draws all of them, the colours are in `tone` there. Under the title are the agent's own words: the question, the error or the beginning of the answer (`line` in `talk.rs`); while it works, the branch; while only the background is at work, what goes on there (`going` in `talk.js`).
- The button with sliders opens "Look of the list": seven ready-made variants (T3 Code, Orca, Herdr, Attention, Desk, Projects, Dense) and separate settings. When the choice matches none of the variants, the label "Your own" shows it. A new person starts with T3 Code, “Reset” comes back to it. Groups by status and by time are turned on there too, by default there are none. “Idle” is about threads where nothing goes on and nothing waits for the person: they can take one line. A variant does not touch the list of projects, the height or the size. The sets and the default values are `LOOKS` and `LOOK` in `model.js`. ⌘⇧U opens the next thread that needs the person.
- "Projects: My list" keeps only the pinned and the added projects, in the order in which they were added; a pinned one counts as added. They are added and removed from the project menu. In the "Projects" view another project appears at the end while something is going on in it: there is nowhere else to show its threads.
- "Inside: Worktree" puts under a project its main folder and those worktrees that have live threads. The letters and colours of projects are computed by `badges` in `model.js`.
- A copy in which nothing has been written is in the list only while it is on screen or has a draft in it.
- The whole life of a thread (copy, closing, search, terminal, child threads) is checked by `tests/life.test.ts` on the real `store.js` and `model.js`.
- Search goes through all sessions on disk, not only the last two hundred of the list. A renamed thread is found both by the new name and by the old one. A project chosen in search opens a new thread in it.
- The engine keeps no more than four idle agents and no longer than 20 minutes (`READY`, `REST` in `chat.rs`); at the same time it unloads conversations that nobody is looking at.

## Changing the agent

- The model button under the input field in any chat chooses the agent too. The choice waits for the next message: above the input field stands "Codex answers next" and what it will learn, the cross brings the previous one back. After a break-off, for example on a limit, the button "Continue with Codex" in the error line does the same: it repeats the last message to the other agent.
- While the previous agent is busy, a message to the other one waits in the queue: until the end of the turn, of the answer to a question, of sub-agents and of background commands. "Send now" stops all of that. Words in the input field go to the agent named above the field, not as an answer to the previous one's question. If the person stopped it, the queue stays put; if an error cut it off, the queue moves on.
- The title, the place in the list, the pin, the folder and the access stay. The other agent's access is never wider than it was. In the feed a line "Claude › Codex" marks the place of the change.
- The part of a conversation with one agent is a `Leg` in `chat/legs.rs`, each has its own session on disk. The feed is assembled from them in order, messages of the parts after the first are tagged `leg`. The key of the thread in the window is its first own session (`root`), the sessions of the other parts are not listed separately in search.
- The new agent gets a retelling (`excerpt`) as a separate text before the message, up to 48,000 characters: the first request, then the most recent, the task list and the command `kit read <id> --all` for the rest. The person does not see it. An agent that comes back continues its session with the same model and gets only what it missed.
- Editing an old message and copying work in any part. An agent no longer continues a session that contains undone content: it would remember it, so it starts a new one with a retelling.

## What the engine does

- Whether a thread is open, whose child it is, whom it owes an answer and from whom it was continued is remembered by the engine, not the window: `Meta` in `chat.rs`, the rules are in `chat/threads.rs`. The window calls `chat.close`, `chat.transfer` and `chat.handoff`.
- A message from another thread arrives in the chat in a `<thread kind="…">` wrapper, the window draws it as a card. The engine sends the result of a child thread to the parent itself, as soon as the parent can be written to, and wakes it with that; nobody has to be polled.
- When a child thread answers the parent:

  | The child thread's turn | What the parent gets |
  | --- | --- |
  | finished | the answer: the words after the last step, up to 12,000 characters. `kit read <id> --answer` prints all of it |
  | broke off with an error or a session host crash | a message about the break-off, once. The child thread still owes the answer and gives it when the person or the parent continues it or hands it over to another agent |
  | finished, but a command is running in the background | the answer with a note on what is still running. If the end of the command wakes the agent, its words follow |
  | finished, sub-agents are working | nothing until they finish |
  | stopped by the person | nothing. The answer comes when the thread is continued |
  | only compacted the context | nothing |

- The answer is first put into the parent's queue and at the same moment written off the child thread, in one write to disk: whenever the engine crashes, one of them has the answer (`hand_in` in `chat/threads.rs`). It leaves the queue only once it has reached the chat. If the parent's agent did not start, there are three more attempts over six minutes, then the thread gets a red "!" and the answer stays in the queue.
- On a handoff the new thread gets the list of child threads and those of their answers that the old one had not yet read.
- The engine puts the `kit` command into `~/.local/state/herdr-kit/agent/bin` and adds it to PATH only for its own agents. The command learns who called it from `HERDR_KIT_CHAT` for Claude and `CODEX_THREAD_ID` for Codex. The rules for the agent are in `herdr/agent/skills/threads/SKILL.md`, which is built into the engine.
- An agent may read any thread, but manage only those it started itself; for the others `--confirmed` is needed after the person agrees. This is a rule of the skill and a refusal of the command, not a lock. No more than four child threads of one thread work at the same time (`AT_WORK`).
- `kit` sees chats, but not agents in terminals. Codex in a restricted mode asks for permission to run `kit`: its sandbox blocks the network.
