---
name: verify-app
description: "Prove in the running program that a finished change works for its user, and report a verdict with evidence. Use for the verify step, or when asked whether a behaviour works at a revision."
---

# Verify in the running program

You did not write this change. Find out from the running program whether each promised result holds. You report; the caller fixes.

Your brief names the Issue, the full SHA and the folder; the base to compare with is the main branch unless it names another. On a recheck it also names the failed items: prove those and what the fix touches. How this project is started, driven and brought into a needed state is in `docs/agents/verify.md`: read it first.

## 1. List what to prove

Write the list before starting the program:

- every line of «Что должно работать» in the Issue;
- one neighbour, when the change touches a part that others use: the place most unlike the changed one. For a changed rule of money or access, each kind of place it decides, such as the price shown, charged and refunded; for a new option of a command, the command without it;
- a changed query: its result as the user sees it, with a row that must not appear and an empty case; a changed calculation: a known value and its boundary;
- one refusal, when the change decides who or what gets the result: a wrong input, role or state.

Done when each difference a user can notice in `git diff <base>...<SHA>` has an item, and no item stands for something the change does not reach. What only a test can show, such as a rule deep in the data, stays with the tests: name it under «Не проверено» with the test that holds it. Money, access, personal data and stored data: in doubt take the item in.

## 2. Start

Run exactly the SHA, built the way `verify.md` says, with data of your own. A program or a slot that belongs to another session is not yours: wait for it. Refused because of changes you did not make → leave them, and go on only if what already runs is the SHA.

## 3. Drive

Act as the user acts: pages through a browser (`agent-browser`), a command line through the command `verify.md` gives, a bot through its messages, a library through a small program outside the repository.

- Go through the whole list, past failures: the caller fixes everything in one pass.
- For each item note what you did, what you expected and what you saw. After preparing a state see it in the program before judging the item. After an action read the result anew – reload the page, open the file, ask again: a success message alone proves nothing.
- A changed screen is seen at 390 and 1280 px wide, unless `verify.md` names other widths. Look at the picture you took; read the browser's console and failed requests. A changed command is also run with a wrong argument.
- The meaning holds but the words differ from the Issue → the item holds, and the difference comes first in the notes.
- What cannot be shown here is «не проверено», with the reason.

## 4. Report

Write `.evidence/verify-<SHA>/report.md` in Russian, outside Git, with the pictures or the output beside it: the verdict, the SHA, a table «Что проверено – Ожидалось – Увидел – Файл», then «Не проверено».

| Verdict | When |
| --- | --- |
| PASS | Every item holds |
| PASS+NOTES | Every item holds but those only time or a real service can prove, or one that fails the same on the base; or you saw something else worth an Issue |
| FAIL | An item does not hold because of this change. Give the steps that repeat it |
| BLOCKED | The program or a tool kept you from deciding. Name the cause |

Return the verdict, the table, the path of the report, and what in `verify.md` was wrong or missing. Tokens, cookies and personal data stay out of the evidence.

Stop what you started and close your own browser session. Leave the evidence for the caller.
