---
name: to-spec
description: "Record or expand one task or spec from the discussion. Use for «создай задачу», «запиши задачу», «создай спеку», «оформи спеку» or a requested draft. Recording alone stops before implementation."
---

# One card

Use the project's tracker and conventions, usually in `docs/agents/issue-tracker.md`. When a coordinator or tracker skill owns the card, give it the content once. For a draft or without a tracker, return the card in chat or the agreed local file. If a required tracker is unavailable, state what remains unsaved.

Read any referenced task, comments and agreed changes. Before creating, look for the same outcome, including existing specs and prior attempts. Extend the matching card by comment or edit according to local rules, preserving decisions, status, other edits and progress. Tracker instructions for creating an Issue apply only when no matching card exists. Recheck before creating one. Resolve ambiguous matches before writing. Respect permission, visibility, labels and closed-task rules. Keep private details in the brief.

- **Task** – state the user goal, observable acceptance criteria («Что должно работать»), boundaries and any agreed stopping point.
- **Spec** – expand that card with the relevant scenarios and edge cases, decisions and reasons, rejected alternatives that matter, interfaces, constraints, examples and how to prove each outcome. Distinguish open decisions from settled ones. Use project terms, existing decisions and testable public behaviour.

Synthesize what is known. Ask only for a material choice that blocks an accurate record. Check the saved content and return the reference or draft. Stop before splitting, assigning or implementing unless separately requested.
