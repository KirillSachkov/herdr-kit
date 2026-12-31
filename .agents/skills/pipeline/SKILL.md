---
name: pipeline
description: "Use when asked to build, fix or resume a software change, show it for approval, merge it or release it. Coordinate the whole assignment through the authorized stopping point."
---

# DevPipeline

Use the owner's language in conversation. Follow the assignment and project rules. Choose the method and the smallest change that meets the goal. Check the project's instructions and `docs/agents/project-settings.md` where present. Use its compass for trade-offs. If settings are missing, consult `setup-project` for guidance. Write settings only on request.

## Goal

- For discussion, answer in chat and stop. For planning alone use `plan` in chat and stop. Leave files and trackers untouched.
- To record a task or spec, use `define-task` for one card and stop.
- When asked to implement after discussion, establish the agreement below, then [hand off once](new-thread.md) unless asked to stay here. If the handoff cannot start, return the brief and mark execution pending. A worker already given the agreed brief executes here and returns to the caller. A direct assignment can start here.
- For a merge or release of existing work, [find its owner](new-thread.md#resume) and continue at the agreed gate.

Resolve the target project, goal, observable acceptance criteria, exclusions, agreed revision and stopping point from the assignment and relevant decisions. Use the latest agreed version of the card and comments. For a build without a prepared task use `define-task` automatically. Find and update the matching card or create the missing one where authorized by tracker rules. Use the existing record keeper once. Without a tracker use a private brief. Carry the reference into execution. Check ownership before claiming work. A worker resumes the same record. Keep private details out of shared records. If already satisfied, show proof at the requested destination.

## Work

1. Confirm ownership and base before writing. One writer per checkout and shared output. Preserve others' work. Resolve competing ownership first. Claim only assigned work by local rules. Start [resource tracking](#resources) before creating resources or delegating.
2. For plain text, edit and reread the result. For software [choose the build path](spec.md) automatically. One lead owns the result and all delivery decisions within the assignment. Choose tests that [catch real failures](tests.md). For CI changes see [ci.md](ci.md).
3. Try the result as its user. Follow [PR delivery](pull-request.md) where applicable. Ensure all required checks run on the final revision. If verification includes the same check, assign it once to the verifier and use its recorded result where the project permits. Repeat on a relevant change or as required. Review with `code-review` against both the assignment and project standards. For observable changes use the named project verifier. Where the project leaves the choice open, use `verify-app`. If neither is installed, demonstrate each criterion safely via the public interface and report limitations. A missing required verifier blocks that gate. Prove each result on the actual revision. Fix defects and recheck affected evidence.
4. [Deliver](#delivery) only when required checks, independent reviews and owner decisions are satisfied. If blocked, report the exact gap and continue independent work.

**Review.** Follow the project's routes and explicit exceptions. By default give fresh, authorized readers the brief, base, revision and location for read-only checks. They run their assigned checks directly. Include the [resource handoff](#resources) in every review and verification brief. Your own review cannot satisfy a required independent check. If delegation is unavailable, complete other checks and report that gate as pending.

- Small – one independent reader covers both review axes and verifies the result.
- Full – separate readers for standards and spec, plus a verifier. Use for money, access, legal terms, personal or irreplaceable data, shared contracts, mass messages, release scripts and project additions.
- Outside the program, reread plain text yourself. Agent instructions get one fresh reader.

## Resources

Follow the project's resource procedure. Every participant records their resources privately at creation with task, owner and exact identity. Release each unneeded resource promptly within scope after checking identity, ownership and consumers. Preserve shared, active and uncertain resources. Send the lead proof of release and list what remains or explicitly confirm zero. For each retained item name its owner, reason and the event that ends retention.

The lead tracks all participants from launch and checks every report, including their own, programmatically against live inventories. On failure the lead takes responsibility for leftovers and missing checks. Missing reports, incomplete checks or unexplained resources keep cleanup pending. A solo agent does both jobs.

## Delivery

Respect explicit task instructions first, then project defaults, subject to mandatory checks. Read **Merge** and **After the merge** independently. Apply task limits across sessions. A legacy Live setting describes automatic merge. Check actual deployment authority and effects separately. A stage such as Draft grants no exception to project checks.

- **Show** the checked result and evidence when the owner asks to see it first or merge authority is missing. Preserve the revision and any required preview until the decision. Wait before merging. An explicit hold overrides standing permission.
- **Merge** the identified change with explicit or standing merge permission. Follow project delivery rules. Confirm the resulting revision. A merge alone grants no release permission.
- **Release** only with standing or explicit release authority for the agreed target. Apply path, environment and version limits. Check [release and live version](release.md). A release request alone cannot bypass a pending merge decision.

If the base advances, compare incoming changes with affected contracts, callers and checks. Judge the combined revision even after a clean merge. Repeat affected checks and review, including when impact is uncertain. Explain any reuse for independent changes under project rules. Reconfirm both tips before delivery.

Before any operation check automatic effects, including a push or checkout update that puts code into use. A merge-only instruction defers release. If inseparable, stop **before** the operation. If authority is unclear, hold the affected step. Confirm the latest agreed revision and permissions again before any irreversible action. Distinguish built artifacts, deployed code and verified live behaviour.

## Ask

Use existing decisions. Ask once about unresolved product choices, scope changes or project reservations. Require owner approval before deleting or overwriting people's data, changing agreed prices, refunds or access, or removing tests protecting money, access, personal data, migrations, backup or rollback. Restore agreed access when fixing a leak. Real payments and mass mailings need explicit instructions for that action.

## Resume

Keep the current agreement, revision, evidence, remaining work and owner recoverable in the authorized record. After interruption, check actual state before repeating an action. For repeats, corrections or changed ownership follow [Resume](new-thread.md#resume). A correction supersedes the affected criteria and proof. Flag unrelated findings separately. Stop dangerous effects on data, recipients, access or money.

At each stop [reconcile resources](#resources). On cancellation or failure preserve unmerged work and the means to resume. After accepted delivery, verify writer exit, captured results, ownership, consumers and merge evidence before retiring a checkout under project rules. An idle or archived session cannot prove exit.

Report to the originating conversation what works, where, how proved and what remains. Mark waiting or close only by tracker rules at the agreed point.
