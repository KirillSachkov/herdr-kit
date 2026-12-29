# A spec

The spec is written where the discussion took place, built by subagents and delivered once, as a whole.

## 1. Write

The assignment is the approval `to-spec` and `to-tickets` ask for: publish what you would recommend and show the breakdown in the chat. Ask only what [the conditions](owner-gate.md) call "Decision required".

- `to-spec`: the spec is the body of one Issue. Its seams are those of `docs/agents/testing.md`. It ends with the list «Что должно работать» for the whole.
- `to-tickets`: the tickets are sub-issues, with «Что должно работать» in place of "Acceptance criteria" and native blocking links.
- One ticket came out → it is a single task: the steps of [SKILL.md](SKILL.md).

The spec comes ready from the owner → put it into an Issue as it is, unless it is one already, and keep the tickets that came with it. Settle its gaps as step 1 does and write the answers in a comment.

Parts that have to reach people at different times are different specs.

## 2. Build

`implement-spec` on an integration branch from the fresh main branch, in the workplace of the settings. It takes the place of step 2; step 4 runs as written, its fixes made by one fresh implementer. You hold the task graph, read the reports and decide; the implementers write the code. What this pipeline adds:

- **Brief of an implementer**: its ticket, the spec, the settings, `testing.md`. It runs the checks of what it changed.
- **At once**: up to three implementers, unless the settings name another number. What the settings call shared goes to one of them at a time; say so in the brief.
- **Merge**: merge a finished ticket yourself and run the checks. Only a conflict goes to a merger subagent.
- **State**: a ticket is `in-progress` when its implementer starts and gets a comment with the commit when it is merged into the integration branch. A broken-off session goes on from these comments and the branch.
- **Main branch**: merge it into the integration branch between tickets. The project delivers with a rebase → keep the branch linear, without merge commits.
- **Close**: tickets and the spec close at step 10, after the verification, not at the end of `implement-spec`.
- **PR**: opened after the review, by [pull-request.md](pull-request.md), one for the whole spec, "Closes" the spec and every ticket. It stays a draft until the merge is allowed. Both hold whatever `implement-spec` says.
- **Look**, step 3: walk the main paths yourself when the last ticket is in, before `code-review`.

## 3. Deliver

Go on from step 5 with the integration branch, always on the full route. The verifier gets the spec and proves its own list and that of every ticket. Findings of any step go to one fresh implementer in one pass.
