# Work of several steps

A goal too big for one thread is a **queue**: steps that each reach people by themselves, one after another, each in a fresh thread. A spec is for parts that make sense only together.

## A queue

- The goal has its Issue, each step is a sub-issue of it. The first step is built in this thread and is the thinnest version the owner can use on real data. Describe it and the one after it in full; the rest of the goal stays as lines in its Issue until its turn.
- A finished step → tick the lines of the goal it proved, then choose: what is still missing for the goal, and which of it teaches most. Nothing missing → close the goal and report. A step proved no line of the goal → say so to the owner before the next one.
- [Launch the next](new-thread.md#go-on-in-a-fresh-thread) as soon as this one is live. It is on Show → go on only with a step that does not build on it.

## A spec

**Write.** The assignment is the approval `to-spec` and `to-tickets` ask for: publish what you recommend and show the breakdown. The spec is one Issue with the goal and «Что должно работать» for the whole; the tickets are its sub-issues with their own lists and native blocking links. Each ticket is a finished result, small enough for one context. A spec the owner brings goes into an Issue as it is. One ticket came out → it is a single task.

**Build** with steps 1–6 of `implement-spec` on an integration branch, in place of "Build" in [SKILL.md](SKILL.md#work).

- The brief of an implementer: its ticket, the spec, the settings, `testing.md`. It runs the checks of what it changed.
- Up to three at once, and only for parts that share neither files nor what the settings call shared. Otherwise one after another.
- A correction goes into the ticket, not into messages.
- Merge a finished ticket yourself, run the checks, bring in the main branch, and note the commit in the ticket: a broken-off session goes on from these notes. The project delivers with a rebase → keep the branch linear.

**Deliver** from "Use it" on, proved as a whole. Findings go to one fresh implementer in one pass. One PR for the whole spec, a draft until all of it is proved, then `gh pr ready`. Tickets and the spec close at the end; until then a ticket with its merged commit noted counts as closed for those it blocks.
