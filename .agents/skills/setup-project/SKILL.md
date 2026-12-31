---
name: setup-project
description: "Configure a software project for dev or change its delivery, checks or verification settings. Use for «настрой проект». Missing settings alone allow advice."
---

# Set up a project

Keep project decisions recoverable without repeating `pipeline`. Change only requested settings, preserve existing rules and link to their sources. If called for a missing fact, identify it and continue safe work without changing configuration.

## Discover

Read the relevant root instructions, docs, tooling, CI and release scripts. Distinguish observed practice and automatic effects from permission. Check existing tracker, verification and workspace rules. Use the project's optional setup tools (such as `project-harness`) only where installed and assigned. An empty project needs no bootstrap service.

Resolve routine details from evidence. Summarize material changes and ask only about unresolved owner choices. Keep required protections while resolving conflicts.

## Configure

For a new project start with an entry in the root instructions and [project settings](project-settings.md) under `docs/agents/`. Link existing equivalents. For a rerun edit only what changed. Omit irrelevant rows and placeholders. Distinguish facts still untested.

- **Entry** – route recording to `define-task`, implementation, resume, merge and release to `pipeline` with these settings. Point to existing tracker, design and verification guidance where present. Replace stale entry points, check for conflicting names and preserve local overrides. Keep client links and machine-readable rules intact.
- **Delivery** – identify the base, allowed workspace and shared resources. Preserve PR, review and CI rules even for a Draft. Default to local work and Show. Record Merge and After the merge separately, including path conditions, automatic effects and release holds. Without authority leave manual release pending.
- **Proof** – record actual check commands and how to try the result safely. Keep the project's verifier when present. Otherwise use `verify-app`. Add [verify.md](verify.md) or [testing.md](testing.md) for details that need a separate page. For an empty repo mark missing checks and runtime explicitly. Use [code-rules.md](code-rules.md) for requested mechanical checks.
- **Tracker** – keep the existing system. For projects on a shared board apply its documented setup command first when authorized. Preserve managed sections. [Tracker options](issue-tracker.md) and [label examples](triage-labels.md) apply only where needed. A private brief or agreed local file suffices without a tracker.
- **Decisions** – link existing goals, business rules and decisions where they live. Use [compass.md](compass.md) for approved principles and [domain.md](domain.md) for navigation when useful.

## Optional GitHub merge gate

For projects using `pipeline/land.py`, record actual required GitHub Actions job names, product paths and base in `docs/agents/pipeline.json`. Include user-facing text and installed instructions that affect behaviour. A minimal example follows.

```json
{ "base": "main", "checks": ["test"], "product": ["src/*", "package*.json"] }
```

This gate uses Git, Python 3.9+, authenticated `gh`, commit statuses and merge commits. Confirm compatibility. Preserve other hosts and project gates.

## Check the setup

Try the safe local checks and a representative scenario from a clean workspace when available. Stop only your processes. For the configured GitHub gate compare `land.py check <PR>` with actual jobs and files on a relevant PR when accessible. Report untested paths.

Trace discussion, recording, direct and composite implementation after discussion, a correction and resume, Show, merge, deferred release and automatic effects against these settings without performing delivery. Report where each stops, any missing proof and how to start. Follow project rules for the setup change itself.
