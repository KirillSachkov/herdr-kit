---
name: implement
description: "Use when assigned the build step for one agreed outcome. Implement and test that change, then return the diff and evidence to the lead."
---

# Build one change

Work from the agreed result, constraints and acceptance criteria. In the dev pack, the owner of the whole assignment follows `pipeline` through acceptance and the agreed delivery point. This includes a fresh worker receiving the task after discussion. Keep execution here once assigned.

Confirm the permitted workspace and revision. Read relevant project rules, decisions and tests. Resolve ambiguous ticket references before building. Choose by the failure or outcome. For a bug reproduce the symptom and isolate the cause (use diagnosing-bugs when available). Repeat the original case after the regression test passes. For speed, measure the same workload before and after under comparable conditions and check the output. For a refactor pin observable behaviour first and compare afterward. For a feature derive examples, boundaries and exclusions from the agreed requirements. Combine methods as needed.

Use `tdd` for behaviour changes where testable. Where automation cannot exercise the behaviour, give a repeatable demonstration and its limits. Keep required checks intact.

Run the relevant checks and commit only by project rules. If assigned only the build step, return the change, revision or diff, proof and gaps to the caller. Otherwise continue with review and verification. When working standalone, use `code-review` before reporting. Delivery stays with the assigned owner.
