# Tasks

<!-- tasks: common rules, change them in all projects together -->
A task or an idea is an Issue of this repository. One label says where it stands:

| Label | Meaning |
| --- | --- |
| `idea` | Written down. Not decided yet, or not thought through |
| `todo` | Decided and described: an agent may take it |
| `in-progress` | An agent is at work |
| `waiting` | The owner is needed: to answer, to do something, to look at the result |
| closed | The owner accepted it. Not needed any more: closed as "not planned" |

1. An open Issue has exactly one of these labels; a subtask may go without. Unclear whether it is decided → `idea`.
2. Change the label to `in-progress` first, then start the work.
3. `waiting` comes with a comment: what exactly the owner has to do, with the link.
4. Close after the owner accepted, or at the point this project names below, with the result in a comment.
5. One request is one Issue. Subtasks are made when the owner asks or the process of this project says so.
6. Record what the owner asks to record. What you noticed on the way, name at the end of the answer.

Other labels, like `bug`, say what kind of task it is and stay beside these.
<!-- /tasks -->

- An Issue to build has the heading «Что должно работать»: results a user can see or repeat, one per line. The review and the verification judge the change by them.
- An Issue closes with the delivery of its change, by the merge of its PR, without a PR by hand after the push with the result. The owner's look comes before it only when the owner gate or the owner's words say so; a remark afterwards is a new Issue.
- An assignment to build is the owner's word to file its Issue. Work split by `to-tickets` files its tickets the same way.
- A wayfinder map carries a state like any task. Its tickets carry their `wayfinder:` label alone. A label that does not exist yet is made first: `gh label create`.
- Work that breaks off leaves its state and the next step in a comment.

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards. Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>`. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable). `gh issue view <n> --json blockedBy` also lists closed blockers, so filter it: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`, with `--reason "not planned"` when it is not needed. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

## Wording

Name no person, agent, client or model in a title, heading, body or comment, and add no authorship prefix. Write the role (the owner, the reviewer) or address the reader as "you".

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (see **Count open blockers**, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
