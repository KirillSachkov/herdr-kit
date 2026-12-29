# Delivery through a PR

`land.py` lies beside this page; run it from the project's folder. Its rules for this project are in `docs/agents/pipeline.json`.

## Open

Full route: push after the review. Small: after the look. Open the PR with `pr`: the route, the result and "Closes #…". The merge is not allowed yet → `--draft`: that is what holds it, `land.py merge` refuses a draft. Write the status and the reason of the owner gate into its Details. "Decision required" → `gh pr ready --undo`. After «вливай»: `gh pr ready`, then `land.py merge`.

A flaky check gets one rerun. A second failure is diagnosed from its log.

## Records

GitHub cannot see a review or a verification, so each leaves a record on the exact commit it judged:

```sh
python3 .agents/skills/pipeline/land.py record review <SHA> "Два ревьюера, 3 замечания исправлены"
python3 .agents/skills/pipeline/land.py record verify <SHA> "PASS, 6 пунктов"    # --failed for FAIL; --pr <number> from another branch
python3 .agents/skills/pipeline/land.py check    # what this PR still needs
python3 .agents/skills/pipeline/land.py merge    # refuses while something is missing
```

- A new commit starts without records: after fixes record both steps again. Repeat the text with «перенесено с <SHA>» when the new commit only merged the main branch without conflicts and both sides left each other's behaviour alone, or only mended the verification instructions. A fix of only tests or CI → carry over `verify` the same way; its difference is still reviewed.
- On the small route the one subagent's result is recorded twice, as `review` and as `verify`.
- A change of the program that no user can notice, such as the number of a version, is recorded for `verify` as «не нужна: <причина>».

## Evidence

The verifier's pictures and report stay outside Git: a commit would restart CI. Attach up to four pictures with `gh pr edit --attach` and put the table of results into the PR body. In a public repository they are public: synthetic data only.

## Several PRs

Gather the owner's remarks about one screen into one PR. For stacked PRs land the prerequisite first; after a new base close and open the PR, because CI and the records of the old one do not count.
