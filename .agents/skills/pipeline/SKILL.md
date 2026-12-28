---
name: pipeline
description: "Carry a change of this project's program, not of the content it holds, from the owner's words to a delivered or released result. Use for every assignment to build, fix, change, merge or release: «сделай», «исправь», «выпусти», «сначала покажи», «вливай», «реализуй» after a discussion, «составь спеку и выполни», and to resume such work."
---

# Pipeline

Other skills hold the craft of each step; this one holds their order. What this project decides stands in `docs/agents/project-settings.md`: read it first. Where it or this page differs from another skill, they win over that skill, and the settings win over this page. No settings yet → `setup-project`; it is also what a skill means by `/setup-matt-pocock-skills`.

## The owner's words

| Words | Where the work ends |
| --- | --- |
| «Сделай …», the default | Delivered: on the main branch, the checks green there |
| «Сделай и выпусти», «выпусти» | Released, and checked where people use it. After «Сначала покажи» it includes «вливай» |
| «Сначала покажи» | After the last step the route and the change require before the owner gate, without the gate: [waiting for the owner](#waiting-for-the-owner) |
| «Проверять не нужно» | As the words above say, without asking the owner to look. Every step still runs |
| «Ок, реализуй», «выполняй» after a discussion | As «Сделай», often in a new thread: [where it runs](#where-the-work-runs) |
| «Обсудим», «спланируй» | An answer. A spec or tickets when the owner asks for them. No code |

Several assignments make a queue: finish one, then take the next. While one waits for the owner, go on with another.

## Where the work runs

A discussion leaves its rejected variants in the context, and the agent that builds should not carry them. The owner's own words, «здесь» or «в новой сессии», come first; otherwise:

| Situation | Where |
| --- | --- |
| The chat began with this work, or it is already a thread made for it | Here |
| A discussion, then a change of the documents or the small [route](#routes) | Here |
| A discussion, then anything larger | A new thread: [new-thread.md](new-thread.md) |

## Steps

These are the steps of a single task, built with `implement`. Work that does not fit one session and one PR, or that the owner calls a spec, goes by [spec.md](spec.md): `to-spec`, `to-tickets`, `implement-spec`, then the same steps from 5.

One agent leads the task from start to end and writes its code. A subagent starts with a fresh context, judges, returns its findings and changes nothing. It appears only where the author's eye is blind: review, verify, owner gate. [The route](#routes) says which steps a smaller change skips.

The settings name one of two ways of delivery. **PR**: read [pull-request.md](pull-request.md) before step 4. **Main**: the change is committed on a task branch and reaches the main branch at step 8.

1. **Task.** Take the Issue or file it: an assignment to build is the owner's word for that. Its body has the heading «Что должно работать»: three to seven results, each one a user can see or repeat. Settle what the documents, the decisions and the code answer; ask the rest in one message, each question with your recommendation. Show the list in the chat, set `in-progress`, go on.
2. **Build.** `implement` with `tdd` in the workplace of the settings, from the fresh main branch. The seams of `docs/agents/testing.md` are the agreed ones. The checks of the settings are the full suite `implement` asks for; its closing `code-review` is step 4.
3. **Look.** Run the program and walk the changed path once, as its user. A broken button found here costs a minute, at step 6 a whole round.
4. **Review.** `code-review` against the main branch with this Issue as the spec: two subagents, Standards and Spec. Fix what holds, answer what does not; after fixes one reviewer reads the difference since the reviewed commit.
5. **Checks.** PR: push, open it, wait for green CI on the last commit. Main: run every check of the settings on the last commit.
6. **Verify**, when the change reaches the running program. One subagent follows the project's verification skill, `verify-app` unless the settings name another, on the commit that passed step 5. Give it the Issue, the SHA and the folder, and touch nothing there until it returns. Your own account of the change stays with you.
7. **Owner gate.** One subagent runs `owner-gate` with [the conditions](owner-gate.md) and those of the settings. "Decision required" → [wait for the owner](#waiting-for-the-owner).
8. **Deliver.** PR: `land.py merge`. Main: merge the main branch into yours, or rebase when the settings say so, repeat the checks if that brought commits, then fast-forward and push. Then see CI on the main branch turn green, its run appears some seconds after the push; without CI the checks of step 5 stand for it; a red one is fixed or reverted before anything else. A cancelled run was replaced by a newer commit's: follow that one.
9. **Release**, when the owner's words or a standing one in the settings include it: [below](#release).
10. **Finish.** Close the Issue with the result, unless the PR or the tracker's own rule does it; a task kept as a file is closed in the last commit before step 8. Clear what this task made, by the settings: its stands and processes, its `.evidence/`, worktree and branches; name what stays and why. Report: what works now, what was checked, where to look, what was not checked. A mistake that cost a round → `retro`: its candidates end the report, and the owner chooses which to build.

### After a failure

Fix every finding in one pass, run the affected tests. Review the difference since the last reviewed commit, repeat step 5, verify the failed items and what the fix touches; on the small route one subagent does both after step 5. BLOCKED: remove the cause and verify again; a busy shared resource is a wait, not a failure. A wrong line in the project's verification instructions is mended in the same change: it does not raise the route, and only step 5 is repeated. When the same step fails a third time, stop: set `waiting` and tell the owner what was tried and what you recommend.

### Waiting for the owner

Set `waiting` and say in the chat and in a comment on the Issue, on the PR when there is no Issue, what you need: the question, or where to look, with up to four pictures (`--attach` of `gh pr edit` and `gh issue comment`), what differs from the agreement and everything [the conditions](owner-gate.md) call "Decision required". The PR is a draft; without a PR the branch stays unmerged. The owner wants to try it → start the program on the verified commit and give the address or the command. The next task needs a shared resource → free it and say how to bring this one back. After «вливай» go to step 8. A clean merge of the main branch into yours needs no second «вливай».

## Routes

Choose by the whole diff and name the route in the report. In doubt take the full one.

| Route | Change | Steps |
| --- | --- | --- |
| Documents | Text that people read | No Issue, no subagents: read the diff yourself, then steps 5, 8 and the clearing of 10 |
| Small | One contained place, without a new business rule: look, wording, order, showing what the program already knows, a fix whose test shows the fault, a pure revert | One subagent after step 5 replaces steps 4, 6 and 7: it reads the diff, tries the changed place by the verification skill, returns the verdict with its pictures but without a report file, and names anything [the conditions](owner-gate.md) call "Decision required" |
| Full | Everything else | All |

Always full, however small: money and prices; legal wording; sign-in, roles and who sees what; personal data; stored data and its migrations; contracts other programs rely on; mass messages; CI, the release scripts and the written rules of release and migration; agent instructions and skills. The settings may add to this list, say what a line of it means here, and draw "Small" narrower or wider.

## Release

Needs the owner's word for this release, or a standing one the settings name: then «Сделай» ends with it. The settings hold the commands.

1. The release needs a commit of its own, such as a version and a changelog → put it into the task's change when the words include the release, otherwise deliver it first, on the documents route.
2. Take the newest commit of the main branch that contains yours and has green CI, or passed the checks of the settings where there is no CI. A release carries every commit since the last one: name them in the report.
3. See what the release will change where people use it. It removes, renames or overwrites their data → ask the owner and wait.
4. Check what works there before the release: what fails already is not this release's fault.
5. Release, then check the version and the changed place where people use it. Real accounts and payments are the owner's.
6. Something that worked before is broken → bring the previous version back once, by the settings, and report. When the release changed stored data, ask first: the program returns, the data does not.
