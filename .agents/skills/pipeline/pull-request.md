# Delivery through a PR

`land.py` lies beside this page; run it from the project's folder. Its rules are in `docs/agents/pipeline.json`.

**Open** with `pr` once you have used it yourself, before others prove it. The end is Show → `--draft`, and `land.py merge` refuses it; after «вливай» → `gh pr ready`. The release will wait → the PR says `Refs #n` in place of `Closes #n`. A flaky check gets one rerun, a second failure is diagnosed from its log.

**Record** each judgement on the exact commit it judged, because GitHub cannot see it:

```sh
python3 .agents/skills/pipeline/land.py record review <SHA> "Два ревьюера, 3 замечания исправлены"
python3 .agents/skills/pipeline/land.py record verify <SHA> "PASS, 6 пунктов"    # --failed for FAIL; --pr <number> from another branch
python3 .agents/skills/pipeline/land.py check    # what this PR still needs
python3 .agents/skills/pipeline/land.py merge    # refuses while something is missing
```

- A new commit starts without records. Repeat the text with «перенесено с <SHA>» when it only merged the main branch without conflicts, or changed only the verification instructions; for a change of only tests or CI carry over `verify` alone.
- The small route records its one result as both `review` and `verify`.
- Nothing a user can notice → `verify` with «не нужна: <причина>».

**Evidence** stays outside Git: up to four pictures with `gh pr edit --attach`, the table of results in the body. In a public repository use synthetic data only.

**Stacked PRs**: land the prerequisite first; after a new base close and open the PR, its old CI and records do not count.
