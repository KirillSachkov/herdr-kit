---
name: plan
description: "Choose how to build a software change in DevPipeline. Use for automatic planning, «составь план», «разбей на этапы», «разбей на тикеты» or a requested breakdown."
---

# Decide what belongs together

Read the agreed outcome, latest corrections, existing work and project constraints. A request only to record a task or spec goes to `define-task`. For implementation make this decision inline. Never ask the owner to pick a size or open a session just to plan.

1. Trace the smallest demonstrable path and its tests. Keep work sharing one model, decisions, fixtures and feedback loop in one context. A single outcome with no useful boundary goes straight to the builder, even with a long spec.
2. Consider a cut where a substantial result has its own acceptance check and a stable interface, or one context can no longer reliably carry the decisions and evidence. Compare the gain from focused context, early feedback or concurrency with reloading context, handoff, conflicts and integration. Combine parts whose useful proof needs one another. Prefer end-to-end slices over layers. No quotas by files, lines, tokens or workers.
3. For several results record on the same card what each proves, actual prerequisites, shared outputs and the final joint check. Order by dependency. For a migration, expand compatibly, move consumers, then contract after checking the last one. Allow parallel work only where authorized, isolated and beneficial given current writers, capacity, quotas and review needs. Serialize shared writes. Revisit the cut when an interface, resource or assumption changes.

Example – a column and its export test stay together. For two independent consumers of a new format, first pin the format with a shared fixture. Then each consumer can prove its path against that version. Check both together before retiring the old format.

Return one path or the ordered results to the caller. A planning request alone ends with the plan in chat. Write only where requested or required. Create a separate ticket only for an independently managed result when requested or required by the tracker. Use `define-task`, reuse existing children and check parent and blocker links. A ready ticket grants no assignment.
