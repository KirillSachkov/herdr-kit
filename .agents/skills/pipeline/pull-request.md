# PR delivery

Use the project's host, template and checks. Use `pr` for the description. Prepare a draft for Show where supported and authorized. If posting is outside scope, return the draft privately. Follow the tracker’s closure rule. Where merge closes the Issue, record an outstanding release in the agreed place and report it separately. Closing an Issue never proves a release. Mark ready only when allowed.

## GitHub projects using land.py

Use the script beside this page from the project root with Python 3.9+, Git, authenticated `gh` supporting `baseRefOid` and the project's `docs/agents/pipeline.json`. Check the repository, base, head and project approvals separately. A green check cannot authorize merging.

```sh
python3 .agents/skills/pipeline/land.py check <PR>
python3 .agents/skills/pipeline/land.py record review <SHA> "<review result>" --pr <PR>
python3 .agents/skills/pipeline/land.py record verify <SHA> "<verification result>" --pr <PR>
python3 .agents/skills/pipeline/land.py merge <PR>
```

**When the base moves**, compare both changes even if the branch name stayed the same and Git can merge cleanly. The checked PR head must include the current base commit. If it falls behind, update the PR branch by project rules. Keep the agreed scope and check any new approval requirements.

Run required CI on the combined revision. Exercise affected behaviour across the changes, including shared contracts in different files. For independent changes, explain why the checks cover both. Reuse earlier findings only where project rules allow and the inputs still match. Record fresh judgements for the new head. A clean merge alone tells you nothing about compatibility.

Record each completed judgement separately even with one reader. Use `--failed` for a failure. Leave missing or blocked proof pending. Statuses are visible on the host.

**Before merge**, check draft state, CI and release effects again. The script rereads the PR and pins the head. Only server-side protection can prevent a last-moment base change from landing unchecked. If that would trigger an unsafe automatic release, stop until the project enforces this on the host. For a merge queue, follow the project's checks on the queued combination.

Confirm the merge commit, target branch, both parents and the checked tree. If confirmation fails, inspect the host before retrying. Report any merge that already happened and hold further release until the actual result is verified.
