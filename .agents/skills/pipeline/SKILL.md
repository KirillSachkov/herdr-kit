---
name: pipeline
description: "Carry a change of this project's program, not of the content it holds, from the owner's words to the result. Use for every assignment to build, fix, merge or release: «сделай», «исправь», «доведи до конца», «вливай», «выпусти», «ок, реализуй» after a discussion, and to resume such work."
---

# Pipeline

The owner names a goal and gets it reached. The way is yours.

Read `docs/agents/project-settings.md` for delivery and decisions reserved to the owner. If missing, use `setup-project`. Use `docs/agents/compass.md` where present for project goals and principles. A skill describes the procedure. Authority comes from the owner's assignment and standing project decisions.

## Goal

Before the first change the Issue says:

- **Goal**: what the owner will have or be able to do in the end, in their words.
- **«Что должно работать»**: the results that make up the goal, each seen in the program or repeated by a command, and how you will prove it. As many as this goal has: one for a repair, a long list for a product.
- **Outside**: what is close by and stays out, and the fixed version of whatever the goal follows.
- **End**: one of the table.

A stranger could tell from it whether the goal is reached. The owner named only the goal → work out the rest from the project and what was said before, show it in the chat and go on. Ask first only when two readings lead to different products, or a sum, a percentage or who gets something is left open: build the rest meanwhile.

Reached already → prove it on the main branch, close the Issue, change nothing. Cannot be reached → stop at the first proof, set `waiting`, say what is in the way, what can be had instead and what you recommend.

| End | Meaning | Words |
| --- | --- | --- |
| **Live** | Merged, released, seen working where people use it | «влей и выпусти» |
| **Show** | Done and proved, not merged: the owner looks | «сначала покажи», «не вливай» |
| Merged | On the main branch, its Issue `waiting`: «выпуск ждёт» | «влей, но не выпускай» |
| Answer | No code | «обсудим», «спланируй» |

Use the project's Merge default (Show if absent), then check After the merge separately. Apply the owner's instructions for this task once, including limits passed through a coordinator. «Вливай» permits merging the identified change. Release follows only if authorized by the project or the assignment. «Выпусти» targets the agreed release. For another thread [relay the instruction](new-thread.md#the-word-for-another-thread).

Keep required checks and reviews. If merging would automatically publish against the owner's instructions, stop before merging and explain the conflict.

Too big for one thread → [steps, one after another](spec.md), each something the owner can use, the thinnest working whole first. Grew out of a discussion → [a new thread](new-thread.md), unless it takes minutes or the owner says «здесь».

## Work

1. **Take** the Issue, set `in-progress`, start in the workplace of the settings from the fresh main branch.
2. **Build** with `implement` up to its commit; its review is step 4. One agent writes the code. A costly choice you doubt → first the cheapest try that could prove it wrong. [Which tests to keep](tests.md), [a change of CI](ci.md).
3. **Use it** the way the owner will, and mend what you would not show them.
4. **Have it proved** by authorized fresh subagents that get the Issue, the SHA and the folder, not your story, and change nothing. They read the change with `code-review`, try each result with `verify-app` or the skill the settings name, and report what meets [Ask](#ask).
   - If independent review is required and unavailable, report the missing review before delivery. Continue other checks.
   - **Small**, most tasks: one subagent does both and starts no others.
   - **Full**, a reviewer for each axis of `code-review` and a verifier: money and prices, legal wording, sign-in and who sees what, personal data and data that cannot be made again, contracts other programs rely on, mass messages, a release script, what the settings add.
   - Text outside the running program: read the diff yourself; instructions of agents get one reader.
5. **Check** by the commands of the settings, green on the last commit. A PR is opened before step 4, so that its CI runs beside it → [pull-request.md](pull-request.md).
6. **Show** – set `waiting`, share the checked branch and evidence in the chat and Issue. **Merged** or **Live** – use `land.py merge` for a PR, otherwise update from main, recheck if it moved and push. At Merged record what awaits release and stop. At Live [release](release.md) and verify. A red main branch comes before other work.
7. **Finish.** Close the Issue, unless its release waits; remove what the task made; report what works, what you decided, what is not proved, where to look.

"Stage" in the settings: a **Draft**, a program nobody depends on, needs no PR, no CI and one local check, takes Full only for real money, other people's data and what its settings add, and a working main branch is its release until it first runs on a server: then write "Release" of the settings first – start, version, way back, data. **In use**, also when no stage is named, begins with the first real user or data that cannot be made again: propose the move together with delivery, CI and what is Full.

## Ask

Resolve routine choices using the compass or the easiest reversible option. Leave unrelated work out. If the goal requires a new owner decision, ask once before the affected step and continue independent work. Check the assignment for existing approval before asking about a change that:

- deletes or overwrites people's data;
- changes a price, a refund or access the owner has agreed on; closing a hole restores the agreement: fix it and report;
- removes a test that guards money, access, personal data, migrations, backup or the return of a version.

Use the project's additional owner decisions. Real payments and mass mailings require the owner's explicit instruction for that payment or mailing. A report to the owner alone is no mailing.

## Stop

- **Every result proved → stop at the agreed outcome**, even if more could be better.
- **The goal stands still.** A finding belongs here when it breaks a result, when this change caused it, or when it loses data, shows it to the wrong person, opens access or takes money. Any other waits as one line at the end of the report.
- **One round of fixes**: all findings in one pass, then one reader sees the difference and what it touched. Something still fails → change the approach, one more round. Fails again → show what there is, what was tried and what you recommend.
- **A long command wakes you when it ends.** What only days of use can show gets its own Issue `todo` with the date and the command or question that will decide it, is reported as not proved and holds up nothing.

## Resume

Use this task’s Issue to resume work: tick each result as it is proved and keep one comment true – decided, failed, next step. After a compaction read it, the settings and this page again. Much is still left then → finish the result in hand and [go on in a fresh thread](new-thread.md#go-on-in-a-fresh-thread).
