---
name: pipeline
description: "Carry a change of this project's program, not of the content it holds, from the owner's words to a delivered or released result. Use for every assignment to build, fix, change, merge or release: «сделай», «исправь», «выпусти», «сначала покажи», «вливай», «реализуй» after a discussion, «составь спеку и выполни», and to resume such work."
---

# Pipeline

Other skills hold the craft of each step; this one holds their order. What this project decides stands in `docs/agents/project-settings.md`: read it first. Where it or this page differs from another skill, they win over that skill, and the settings win over this page. No settings yet → `setup-project`; it is also what a skill means by `/setup-matt-pocock-skills`.

## The owner's words

An assignment is worked to one of two ends. **Ready**: every step before the merge has passed, nothing is merged, [the owner is asked](#waiting-for-the-owner). **Live**: merged, [released](#release) right after it and checked where people use it.

| Words | End |
| --- | --- |
| «Сделай …», «ок, реализуй» after a discussion: no word about merging | Ready |
| «Сделай и вливай», «как сделаешь – вливай», «выпусти»; «вливай» about ready work | Live. This is the full permission: approve the PR, merge, release, without another question. Given in advance, only the [gate](owner-gate.md) of step 7 may stop it |
| «Влей, но не выпускай» | On the main branch, its checks green. Its Issue is `waiting`, reopened if the merge closed it: «выпуск ждёт: …». Where a push is already live, say so before merging |
| «Сначала покажи» | Ready, whatever the settings say |
| «Проверять не нужно» | The end stays as it is: every step runs, and the merge still needs its word |
| «Обсудим», «спланируй» | An answer. A spec or tickets when the owner asks for them. No code |

The permission covers the whole assignment: its spec, its fixes, the thread it moves to. The next assignment waits again. A text the owner dictates, such as a decision to write down, is allowed by that.

Two rows of the settings say what a project does when the owner's words are silent. Their defaults, also for a missing row:

| Row | Default | Other values |
| --- | --- | --- |
| Merge | Waits for «вливай» | By itself: «Сделай» ends live |
| After the merge | Release at once | Waits for «выпусти» |

Several assignments make a queue: finish one, then take the next. While one waits for the owner, go on with another. It builds on the waiting one → branch from that branch and say which lands first.

## Where the work runs

A discussion leaves its rejected variants in the context, and the agent that builds should not carry them. The owner's own words, «здесь» or «в новой сессии», come first; otherwise:

| Situation | Where |
| --- | --- |
| The chat began with this work, or it is already a thread made for it | Here |
| A discussion, then a change of the documents or the small [route](#routes) | Here |
| A discussion, then anything larger | A new thread: [new-thread.md](new-thread.md) |

## Steps

These are the steps of a single task, built with `implement`. Work that does not fit one session and one PR, or that the owner calls a spec, goes by [spec.md](spec.md): `to-spec`, `to-tickets`, `implement-spec`, then the same steps from 5.

One agent leads the task from start to end and writes its code. A subagent starts with a fresh context, judges, returns its findings and changes nothing. It appears only where the author's eye is blind: review, verify, owner gate. Each proves its own part once: the checks, that what worked still works; the review, that the change is the right one; the verification, that its user gets the result. [The route](#routes) says which steps a smaller change skips.

The settings name one of two ways of delivery. **PR**: read [pull-request.md](pull-request.md) before step 4. **Main**: the change is committed on a task branch and reaches the main branch at step 8.

1. **Task.** Take the Issue or file it: an assignment to build is the owner's word for that. Its body has the heading «Что должно работать»: three to seven results, each one a user can see or repeat. Settle what the documents, the decisions and the code answer; ask the rest in one message, each question with your recommendation. Show the list in the chat, set `in-progress`, go on.
2. **Build.** `implement` with `tdd` in the workplace of the settings, from the fresh main branch. The seams of `docs/agents/testing.md` are the agreed ones; which tests are worth keeping and when they run: [tests.md](tests.md). The full suite `implement` asks for runs once: with PR it is CI, and locally you run what the change touches; with Main it is step 5. Its closing `code-review` is step 4.
3. **Look.** Run the program: it opens and the main action of the change works. A broken button found here costs a minute, at step 6 a whole round. The whole path is walked at step 6.
4. **Review.** `code-review` against the main branch with this Issue as the spec: two subagents, Standards and Spec. Fix what holds, answer what does not; after fixes one reviewer reads the difference since the reviewed commit.
5. **Checks.** PR: push, open it, and see CI green on the last commit; on the first pass start step 6 beside it. Main: run every check of the settings on the last commit.
6. **Verify**, when the change reaches the running program. One subagent follows the project's verification skill, `verify-app` unless the settings name another, on the commit of step 5. CI turns red meanwhile → let the verifier finish, then mend both sets of findings by [After a failure](#after-a-failure). Give it the Issue, the SHA and the folder, and touch nothing there until it returns. Your own account of the change stays with you.
7. **Owner gate**, when the merge is allowed already; otherwise the work is ready: [wait for the owner](#waiting-for-the-owner). One subagent runs `owner-gate` with [the conditions](owner-gate.md) and those of the settings. "Decision required" → wait for the owner too.
8. **Deliver.** PR: `land.py merge`. Main: merge the main branch into yours, or rebase when the settings say so, repeat the checks if that brought commits, then fast-forward and push. Then see CI on the main branch turn green, its run appears some seconds after the push; without CI, or when CI skips a tree it has already passed, the checks of step 5 stand for it; a red one is fixed or reverted before anything else. A cancelled run was replaced by a newer commit's: follow that one.
9. **Release**, right after the merge: [below](#release). Only the owner's words or the settings hold it back.
10. **Finish.** Close the Issue with the result, unless the PR or the tracker's own rule does it; a task kept as a file is closed in the last commit before step 8. Clear what this task made, by the settings: its stands and processes, its `.evidence/`, worktree and branches; name what stays and why. Report: what works now, what was checked, where to look, what was not checked. A mistake that cost a round → `retro`: its candidates end the report, and the owner chooses which to build.

### After a failure

Fix every finding in one pass, run the affected tests. Review the difference since the last reviewed commit, repeat step 5, verify the failed items and what the fix touches; on the small route one subagent does both beside step 5. A fix that touches only tests or CI needs no new verification. BLOCKED: remove the cause and verify again; a busy shared resource is a wait, not a failure. A wrong line in the project's verification instructions is mended in the same change: it does not raise the route, and only step 5 is repeated. When the same step fails a third time, stop: set `waiting` and tell the owner what was tried and what you recommend.

### Waiting for the owner

Set `waiting` and write the same in the chat and in a comment on the Issue; a PR without an Issue takes it itself, and with neither file an Issue. It has to be enough for another session a week later:

- where to look, with up to four pictures (`--attach` of `gh pr edit` and `gh issue comment`), or the question;
- what differs from the agreement, what the release will change in stored data, and everything [the conditions](owner-gate.md) call "Decision required";
- the branch, the commit, the route and the steps it passed.

The PR stays a draft; without a PR push the task branch and leave it unmerged. The work sits in a checkout or a slot others need → free it, a checkout goes back to a clean main branch, and say how to bring the work back. The owner wants to try it → start the program on the verified commit and give the address or the command.

«Вливай» → step 8 and on to the release; several wait and it names none → ask which. The main branch has moved: a clean merge needs no second «вливай»; a conflict → resolve it, repeat step 5 and the judging of what it touches, and ask again only when the result differs from what was shown.

## Routes

Choose by the whole diff and name the route in the report. In doubt take the full one.

| Route | Change | Steps |
| --- | --- | --- |
| Documents | Text that people read | No subagents, and no Issue unless the work has to wait: read the diff yourself, then step 5, the wait unless the merge is allowed, step 8, the clearing of 10 and the end of that Issue |
| Small | One contained place, without a new business rule: look, wording, order, showing what the program already knows, a fix whose test shows the fault, a pure revert | One subagent on the commit of step 5, beside CI, replaces steps 4, 6 and the gate of 7: it reads the diff, tries the changed place by the verification skill, returns the verdict with its pictures but without a report file, and names anything [the conditions](owner-gate.md) call "Decision required" |
| Full | Everything else | All |

Always full, however small: money and prices; legal wording; sign-in, roles and who sees what; personal data; stored data and its migrations; contracts other programs rely on; mass messages; CI, the release scripts and the written rules of release and migration; agent instructions and skills. The settings may add to this list, say what a line of it means here, and draw "Small" narrower or wider.

## Release

Every merge that changes what people use goes on to its release in the same task; you start it, by the commands of the settings. A change no release carries, such as documents or tests, ends on the main branch. «Выпусти» about nothing in particular releases what the main branch holds already. Another session's release is at work → wait for it: it may have carried your commit, and then only the check of point 5 is left.

1. The release needs a commit of its own, such as a version and a changelog → make it once the merge is allowed, just before step 8, with the next free number, and repeat step 5. The settings want it later → by itself on the documents route, under the same permission.
2. Take the newest commit of the main branch that contains yours and has green CI, or whose tree CI has already passed, or that passed the checks of the settings where there is no CI. A release carries every commit since the last one: name them in the report. An Issue of one says its release waits → ask before releasing it. An open Issue of a red night run touches what you release → explain it first.
3. See what the release will change where people use it, every line a release script stops at. One of them removes, renames or overwrites people's data, and the owner did not know it when allowing the merge, or you cannot tell → set the Issue to `waiting`, reopened if the merge closed it, ask and wait. All of them keep the data whole, such as a lifted constraint of the database → the permission covers it: pass the script's key yourself, and name in the report what was lifted and whether the previous version works without it.
4. Check what works there before the release: what fails already is not this release's fault.
5. Release, then check the version and the changed place where people use it. Real accounts and payments are the owner's.
6. Something that worked before is broken → bring the previous version back once, by the settings, and report. When the release changed stored data or lifted a constraint of the database, ask first: the program returns, the data does not.
