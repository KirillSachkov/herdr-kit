# Project settings

The `pipeline` skill holds the order of work. Here is what this project decides.

| Question | Here |
| --- | --- |
| Merge | <Waits for the owner's «вливай» / By itself> |
| After the merge | <[Release](#release) at once / Waits for «выпусти»> |
| Delivery | <PR into `main` / Main: a task branch, then fast-forward> |
| Workplace | <a worktree `~/Worktrees/<repo>/<task>` from fresh `origin/main`, or the checkout itself, and then `../<repo>-<ticket>` for implementers of a spec> |
| Checks | <`command`, how long it takes; what else for which change> |
| CI | <the jobs and when they run, or none> |
| Verification | <`verify-app` with [verify.md](verify.md)> |
| Tests | <[testing.md](testing.md)> |
| Shared between sessions | <a port, a database, a device: how to see who holds it and how to free it. Omit when nothing is shared> |

## Routes

- Always full here, besides the common list: <the costly places>.
- <Small here, or what a line of the common list means here: only when it differs>

## The owner decides also

<Conditions besides those of the owner gate. Omit the section when there are none>

## Release

<What a release is here and where it can be seen.>

1. What will change: <command>
2. Release: <command>
3. Check: <command and what to open>
4. Previous version back: <command, and what it does not bring back>

## Clean up

<Commands for what a task leaves here: processes, containers, worktree, branches, `.evidence/`>
