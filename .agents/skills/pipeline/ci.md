# When the checks run

Read it before you change CI, split a slow set or move a check.

| When | What | Aim |
| --- | --- | --- |
| While working | The files you touch | A minute |
| Before the merge | Everything fast, plus the slow tests of the changed area | Ten minutes, better five |
| After the merge | The release and a check of the live program | Two minutes |
| At night, if commits came | The whole set, other browsers and systems | – |

- **One tree, one proof.** Checks belong to the tree of the commit (`git rev-parse HEAD^{tree}`). The same tree and the same commands need no second run, neither before landing nor on the main branch. In CI compare the tree it checked out: on `pull_request` that is the merge with the main branch, unless the workflow names the head.
- **Choosing by changed files misses things**: a changed lock file, config or schema runs everything, and the night run catches the rest. A set that fits the aim needs no choosing.
- **A red night run**: the workflow itself opens an Issue, and nothing of that area is released until it is explained.
- **Red means a fault.** A job that is often red for other reasons is repaired or leaves the push: agents stop reading a light that lies.
- In GitHub Actions choose at the level of jobs, with one last job that always runs and fails unless each job it needs succeeded or was skipped by choice: a cancelled one is a failure. Only this last job is required for the merge; a workflow skipped whole leaves a required check waiting. A new commit cancels the run of its PR, a release is never cancelled.
- Measure before you cut: `gh run view <id> --json jobs`. The longest chain of jobs is the time people wait, the sum is what it costs.
