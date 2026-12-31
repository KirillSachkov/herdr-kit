---
name: plan
description: "Use when planning a software change, breaking it into stages or tickets, or deciding how to split an assigned build. Keep a standalone plan in chat."
---

# Plan the work

**Planning alone ends in chat.** Keep the plan there even when it has several stages. Leave cards, files, assignments and sessions untouched. Apply the recording steps below only during an authorized build or when explicitly asked to write the breakdown.

Read the agreed outcome, latest corrections, existing work and project constraints. A request only to record a task or spec goes to `define-task`. During a build, choose the approach within the current assignment. Never ask the owner to pick a size or open a session just to plan.

1. Trace the smallest demonstrable path and its tests. Keep work sharing one model, decisions, fixtures and feedback loop in one context. Keep a single outcome together when splitting offers no benefit, even with a long spec.
2. Consider splitting when a substantial result has its own acceptance check and a stable interface, or one context can no longer reliably carry the decisions and evidence. Compare the gain from focused context, early feedback or concurrency with reloading context, handoff, conflicts and integration. Combine parts whose useful proof needs one another. Prefer end-to-end slices over layers. No quotas by files, lines, tokens or workers.
3. For several results describe what each proves, actual prerequisites, shared outputs and the final joint check. Order by dependency. For a migration, expand compatibly, move consumers, then contract after checking the last one. Allow parallel work only where authorized, isolated and beneficial given current writers, capacity, quotas and review needs. Serialize shared writes. Revisit the split when an interface, resource or assumption changes.

Example – a column and its export test stay together. For two independent consumers of a new format, first pin the format with a shared fixture. Then each consumer can prove its path against that version. Check both together before retiring the old format.

Return one path or the ordered results to the caller. For a chat plan, stop here.

## Record an authorized breakdown

During implementation keep progress for multiple results on the same card. For an explicit writing request use the agreed destination. Create a separate ticket only for an independently managed result when requested or required by the tracker within that scope. Use `define-task`, reuse existing children and check parent and blocker links. A ready ticket grants no assignment.
