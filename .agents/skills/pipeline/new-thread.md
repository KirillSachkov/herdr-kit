# New threads

Use a separate worker only when authorized. Pass the goal, target, permissions already given, limits and stopping point in the private brief. Keep private details out of public Issues. If delegation is optional and unavailable, continue here.

## From a discussion

1. **Write** the Issue with [the goal](SKILL.md#goal), or the spec by [spec.md](spec.md): every decision with its reason, every variant turned down and why, the owner's words about the look, files, prototypes and links. In a public repository what is private goes into the brief. Files the discussion changed go to a pushed branch the Issue names.
2. **Show** the owner «О чём договорились», five to ten lines with the link, and go on. A correction later → change the Issue and tell the thread.
3. **Launch** as [below](#launch).
4. **See it start** and tell the owner its title. The building is no longer yours; the talk with the owner is.
5. **Receive** the report and compare it with «Что должно работать». Resolve questions from the assignment first. Relay missing owner decisions once and return the answer to the same worker. Verify the agreed stopping point before closing.

## Go on in a fresh thread

For a task that outgrew its thread, and for the next step of a goal. One writer at a time.

1. **Stop at a safe place**: the line in hand is finished or undone, everything is committed on the task branch and pushed, your subagents and commands have ended.
2. **Bring the Issue up to date**: results ticked, one comment with what was decided, what failed, the branch and the next step. A step on Show keeps its thread and folder until «вливай».
3. **Launch** as [below](#launch), in the same folder when the task goes on.
4. **See it start**, tell the owner its title in one line and write nothing more in this folder. It did not start → go on here.

## The word for another thread

«Вливай» or a remark about work another thread shows → pass it to that thread. It is closed or does not answer → see that nobody writes in its folder, then take over from the Issue at "deliver". Several are on Show and the words fit more than one → ask which.

## Launch

In Herdr, where `kit` is a command; `--report` after a discussion, `--handoff` in its place to go on or for the next of a queue, so that the new thread also takes over the children and the answer you owe:

```sh
kit new --report --project <folder> --title "<what will work>" - <<'TASK'
<The owner's words that say where the work ends, never more than was said>: <link to the Issue>.
Follow the skill `pipeline`. <The discussion is over: do the work in this thread. / Go on from the last comment of the Issue. / It is a step of the goal <link>: when it is live, choose and launch the next one.>
TASK
```

`kit threads` shows whether it works, `kit send` answers it, `kit close` ends it. Elsewhere use `agent-sessions`, with the same agent and model. Nothing can launch → give the owner this text for a new chat.
