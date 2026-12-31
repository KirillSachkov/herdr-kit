---
name: pipeline
description: "DevPipeline – deliver a software change, resume it or act on reviewed work. Use for «делай», «сделай», «исправь», «реализуй», «сначала покажи», «вливай», «выпусти». For recording alone use define-task."
---

# DevPipeline

Reach the owner's goal within the assignment and project rules. Choose the method and the smallest change that meets the goal. Check the project's instructions and `docs/agents/project-settings.md` where present. Use its compass for trade-offs. Missing settings? Use `setup-project` for guidance, write settings only on request.

## Goal

- Discussion → answer without writes. Plan alone → `plan` and stop. «Создай задачу» or «сделай спеку» → `define-task`, one card at the requested depth, stop.
- «Делай» or «реализуй» after discussion → establish the agreement below, then [hand off once](new-thread.md). If the handoff cannot start, return the brief and mark execution pending. A worker already given the agreed brief executes here and returns to the caller. A direct assignment can start here.
- «Вливай» or «выпусти» about existing work → [find its owner](new-thread.md#resume), continue at the agreed gate.

Resolve the target project, goal, observable acceptance criteria («Что должно работать»), exclusions, agreed revision and stopping point from the assignment and relevant decisions. Use the latest agreed version of the card and comments. For a build without a prepared task use `define-task` automatically. Find and update the matching card or create the missing one where authorized by tracker rules. Use the existing record keeper once. Without a tracker use a private brief. Carry the reference into execution. Check ownership before claiming work. A worker resumes the same record. Keep private details out of shared records. If already satisfied, show proof at the requested destination.

## Work

1. Confirm ownership and base before writing. One writer per checkout and shared output. Preserve others' work. Resolve competing ownership first. Claim only assigned work by local rules.
2. For plain text, edit and reread the result. For software [choose the build path](spec.md) automatically. One lead owns the result and all delivery decisions within the assignment. Choose tests that [catch real failures](tests.md). For CI changes see [ci.md](ci.md).
3. Try the result as its user. Follow [PR delivery](pull-request.md) where applicable. Ensure all required checks run on the final revision. If verification includes the same check, assign it once to the verifier and use its recorded result where the project permits. Repeat on a relevant change or as required. Review with `code-review` against both the assignment and project standards. For observable changes use the named project verifier, otherwise `verify-app`. If neither is installed, demonstrate each criterion safely via the public interface and report limitations. A missing required verifier blocks that gate. Prove each result on the actual revision. Fix defects and recheck affected evidence.
4. [Deliver](#delivery) only when required checks, independent reviews and owner decisions are satisfied. If blocked, report the exact gap and continue independent work.

**Review.** Follow the project's routes and explicit exceptions. By default give fresh, authorized readers the brief, base, revision and location for read-only checks. They run their assigned checks directly. Your own review cannot satisfy a required independent check. If delegation is unavailable, complete other checks and report that gate as pending.

- Small – one independent reader covers both review axes and verifies the result.
- Full – separate readers for standards and spec, plus a verifier. Use for money, access, legal terms, personal or irreplaceable data, shared contracts, mass messages, release scripts and project additions.
- Outside the program, reread plain text yourself. Agent instructions get one fresh reader.

## Delivery

Respect explicit task instructions first, then project defaults, subject to mandatory checks. Read **Merge** and **After the merge** independently. Apply task limits across sessions. A legacy Live setting describes automatic merge. Check actual deployment authority and effects separately. A stage such as Draft grants no exception to project checks.

- **Show** on «сначала покажи» / «только покажи» even with standing permission, or whenever merge authority is missing – present the checked result and evidence, preserve the revision and wait before merging.
- **Merge** the identified change on «вливай» or standing merge permission. Follow project delivery rules. Confirm the resulting revision. A merge alone grants no release permission.
- **Release** only by standing authorization or «выпусти» for the agreed target. Apply path, environment and version limits. Check [release and live version](release.md). A release request alone cannot bypass a pending merge decision.

If the base advances, compare incoming changes with affected contracts, callers and checks. Judge the combined revision even after a clean merge. Repeat affected checks and review, including when impact is uncertain. Explain any reuse for independent changes under project rules. Reconfirm both tips before delivery.

Before any operation check automatic effects, including a push or checkout update that puts code into use. «Влей без выпуска» defers release. If inseparable, stop **before** the operation. If authority is unclear, hold the affected step. Confirm the latest agreed revision and permissions again before any irreversible action. Distinguish built artifacts, deployed code and verified live behaviour.

## Ask

Use existing decisions. Ask once about unresolved product choices, scope changes or project reservations. Require owner approval before deleting or overwriting people's data, changing agreed prices, refunds or access, or removing tests protecting money, access, personal data, migrations, backup or rollback. Restore agreed access when fixing a leak. Real payments and mass mailings need explicit instructions for that action.

## Resume

Keep the current agreement, revision, evidence, remaining work and owner recoverable in the authorized record. After interruption, check actual state before repeating an action. For repeats, corrections or changed ownership follow [Resume](new-thread.md#resume). A correction supersedes the affected criteria and proof. Flag unrelated findings separately. Stop dangerous effects on data, recipients, access or money.

Report to the originating conversation what works, where, how proved and what remains. Mark waiting or close only by tracker rules at the agreed point. Clean up only your own resources when no longer needed.
