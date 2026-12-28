# From a discussion to a new thread

The new agent knows only what is written down. This thread writes, launches, and receives the result.

1. **Write.** A single task → its Issue; larger → part 1 of [spec.md](spec.md). Then go through the discussion once more: every decision with its reason, every variant turned down and why, the owner's words about how it should look, the files, prototypes and links. Each stands in the Issue or in a file it names. In a public repository what is private goes into the brief instead.
2. **Save** what the discussion changed on the disk, such as the glossary, a decision or a prototype: on a pushed branch the Issue names, from which the task starts; delivered only when the merge is allowed.
3. **Show** the owner «О чём договорились», five to ten lines with the link, and go on without waiting. A correction later → change the Issue and tell the thread.
4. **Launch.** In Herdr:

   ```sh
   kit new --report --project <folder of the project> --title "<what will work>" - <<'TASK'
   <The owner's words that say where the work ends, «Сделай» or «Сделай и вливай»: never more than the owner has said>: <link to the Issue or the spec>.
   Follow the skill `pipeline`. The discussion is over and written down in the Issue: do the work in this thread.
   <Only what the Issue could not hold>
   TASK
   ```

   In another app launch with `agent-sessions`. Nothing can launch → give the owner this text for a new chat.
5. **See it start**: the thread is at work in `kit threads`. Tell the owner its title in one line. Its work is no longer yours; this thread is free to talk.
6. **Receive.** The report wakes this thread. A question → pass it to the owner, the answer back with `kit send`. Ready work → compare it with «Что должно работать», show it to the owner, send «вливай» back with `kit send` when they say it. Live → tell the owner, `kit close`.
