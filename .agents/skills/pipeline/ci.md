# Changing CI

Preserve required jobs, branch protection and release gates. Measure bottlenecks before cutting work. Reuse proof only when project rules permit and the tested tree, commands, inputs and environment still match. Check what actually ran – PR builds may test a merge revision.

When filtering by paths include shared config, schema and lockfile changes. Keep required checks reachable even on skipped paths. An aggregate job must detect missing, failed and cancelled jobs. Cancel superseded PR runs only where safe. Never interrupt an active release just to save time.

Diagnose a red run before relying on its result. Follow project rules for retries and release holds.
