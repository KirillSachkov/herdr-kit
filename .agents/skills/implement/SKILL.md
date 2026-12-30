---
name: implement
description: "Build an assigned change from a brief, task or spec. In the dev pack this is the build step of pipeline."
---

Work from the agreed result, constraints and acceptance criteria. In the dev pack, the owner of the whole assignment follows `pipeline` through acceptance and the agreed delivery point. This includes a fresh worker receiving the task after discussion. Keep execution here once assigned.

Confirm the permitted workspace and revision. Read relevant project rules, decisions and tests. Resolve ambiguous ticket references before building. Use `tdd` for behaviour changes where testable. Where automation cannot exercise the behaviour, give a repeatable demonstration and its limits. Keep required checks intact.

Run the relevant checks and commit only by project rules. If assigned only the build step, return the change, revision or diff, proof and gaps to the caller. Otherwise continue with review and verification. When working standalone, use `code-review` before reporting. Delivery stays with the assigned owner.
