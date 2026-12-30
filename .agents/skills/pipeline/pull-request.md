# PR delivery

Use the project's host, template and checks. Use `pr` for the description. Prepare a draft for Show where supported and authorized. If posting is outside scope, return the draft privately. Follow the tracker’s closure rule. Where merge closes the Issue, record an outstanding release in the agreed place and report it separately. Closing an Issue never proves a release. Mark ready only when allowed.

## GitHub projects using land.py

Use the script beside this page from the project root with Python 3.9+, Git, authenticated `gh` and the project's `docs/agents/pipeline.json`. Check the repository, base, head and project approvals separately. A green check cannot authorize merging.

```sh
python3 .agents/skills/pipeline/land.py check <PR>
python3 .agents/skills/pipeline/land.py record review <SHA> "<review result>" --pr <PR>
python3 .agents/skills/pipeline/land.py record verify <SHA> "<verification result>" --pr <PR>
python3 .agents/skills/pipeline/land.py merge <PR>
```

Record only completed judgements on that head, separately even with one reader. Use `--failed` for a failure. Leave missing or blocked proof pending. Statuses are visible on the host. A new head or changed base needs current evidence. Recheck affected behaviour and follow project rerun rules. Check draft state, CI and release effects again before merge. Confirm the resulting commit.
