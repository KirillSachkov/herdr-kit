# From discussion to execution

Implement in the conversation that holds the agreement. Checks and reviews stay inside it as [subagents](SKILL.md#review). Hand the work to a fresh session in two cases only:

- the owner asks for it;
- substantial work belongs to another project: a feature, a design choice or several rounds of changes there.

A small change in another project is made from here, and once authorized merged and released from here, under that project's rules. When the context has grown long and a new outcome starts, suggest a fresh session and let the owner decide.

A handoff takes one of two forms:

- **Separate**, the default – the new session owns the whole assignment and talks to the owner itself. The original conversation gives the link and stops following it. Questions, the preview, merge approval and the result stay in the new session and on the card.
- **Watched** – the original conversation needs the result, because the owner asked it to follow the work or to combine parts done in parallel chats. It keeps the owner communication, waits and accepts the result.

If the owner starts leading a watched session directly, it becomes separate. One worker owns execution. A delegated brief, a resumed task and a correction all stay with that worker while responsible. Check the destination and current project rules again at handoff and resume.

## Start

First check [existing work](#resume). Give the worker a private brief it can execute without the transcript.

> Execute here. Project and permitted workspace, base and task reference. Agreed result and criteria. Decisions and reasons, important rejected options, examples and artifacts with their versions. Exclusions, permissions and prohibitions, required checks and stopping point. Existing progress and ownership. Where to bring questions, blockers and proof: the owner here, or the originating conversation if it watches. Keep ownership through the agreed stopping point. Delegate only authorized parts or independent checks. Track resources from creation and [return evidence](SKILL.md#resources).

Show the agreement briefly and proceed on existing approval. Use the authorized project coordinator or native session mechanism, configured for the project. Respect the assigned client and model. Add a watched worker to the [private roster](SKILL.md#resources) at launch with the task, origin and worker ID. Confirm receipt and start before announcing it. Without an authorized launcher, provide the brief for a fresh chat and say it has not started. If a watched worker cannot return automatically, state how it returns the result.

## Resume

Look up the task, worker, revision, retained resources and latest evidence before dispatch or retry. Repeated commands reuse the same execution. Uncertain launch or silent worker → reconcile status and workspace ownership before any replacement. If the worker has ended, confirm what was delivered. If overloaded or stalled, preserve the current diff, decisions, checks and next step. Transfer only after confirming the former writer has stopped and the replacement is authorized. Resume only unfinished work from the last verified state with exclusive ownership. Never pick another item from a queue.

Pass a correction, merge instruction or release request to the same worker for the identified change. If several fit, clarify which. Pause affected actions until changed requirements are acknowledged and checked. Preserve limits and replace stale acceptance evidence.

For a watched worker answer from the agreement first. Relay unresolved questions and blockers once to the origin and return decisions to the worker. Compare the final revision, evidence and stopping point to the latest agreement. Return the result once, using native automatic return where available.
