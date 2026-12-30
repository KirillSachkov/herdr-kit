---
name: setup-project
description: "Set a software project up for the `dev` pack: facts, delivery, checks, verification, entry in AGENTS.md. Use after the pack is added («настрой проект», «подключи пак разработки») and to change one of these decisions later."
---

# Set a project up for development

The `pipeline` skill holds the order of work for every project. This skill writes down what this project decides, so that an agent takes a task from the owner's words to delivery without asking how things are done here.

A pack not installed yet → first `skl add <project> dev` with the `skill-library` skill. A new project with nothing in it, or a harness that needs rebuilding → `project-harness` first.

**A rerun**: `docs/agents/project-settings.md` exists. Read it, change what was asked and what the change makes untrue, go to step 4.

## 1. Look

Read, change nothing: the root instructions and what they point to, README, `docs/`, the check commands, CI workflows, release and deploy scripts, the last twenty commits and PRs, `git remote -v`, the skills installed. Fill this list; each line has a fact with its source, or "none":

- what the program is, who runs it and how it reaches them;
- how changes reached the main branch lately, whatever the rules say;
- the commands that check it, how long they take, what CI runs and on which events;
- how to start it here, with which data, and what several sessions would fight over;
- how a release happens, how it is taken back, what stored data it touches;
- each rule about review, checks, delivery and release, with file and line.

## 2. Decide

Preserve existing owner decisions. Use evidence to identify automatic effects such as deployment on merge. Prior actions alone grant no standing authority.

| Decision | Default |
| --- | --- |
| Stage | **Draft** while nobody depends on the program, **In use** from its first real user or the first data that cannot be made again. A draft takes Main delivery, one local check command and no CI, whatever the rows below say |
| Merge | Record whether to merge automatically or show the result first. Default to Show when unspecified. |
| After the merge | Record automatic deployment, an authorized release procedure, a separate owner decision or no release. If unclear, leave manual release pending. |
| Delivery | **PR** when changes already come through PRs, or when a merge or a release reaches other people and a mistake there is costly. **Main** otherwise, and wherever there is no CI and none may be added: the merge gate needs at least one job. The checks run here before the push |
| Workplace | A worktree of the task, `~/Worktrees/<repo>/<task>`. A project whose rules keep every session in one checkout stays so |
| Checks | One command that runs all that is fast and needs no network. Several commands today → one line that joins them, a script when it does not fit a line |
| CI | The same command on GitHub, by [the rules of CI](../pipeline/ci.md): up to ten minutes, no second run of the same tree, red only for a fault. None yet: propose a workflow for a PR project, leave a local tool without |
| Verification | `verify-app` with `docs/agents/verify.md`. A `verify-<project>` skill that exists stays |
| Routes | Small, except the list of `pipeline` and the places here where a mistake is costly or cannot be taken back |
| Release | The way that exists. None → «выпуска нет: main и есть рабочая версия» |

Keep project-specific owner decisions in the settings once. Link to existing domain rules where they live. Preserve checks and access restrictions. Flag conflicting instructions or automatic effects before changing a boundary.

## 3. Propose

Summarize material changes and their consequences. Ask only about unresolved owner choices that affect the outcome, with a recommendation for each. Continue independent setup. Apply decisions already given without asking again.

## 4. Write

Work the way this project delivers changes. Take the shape from the templates beside this page and leave no placeholder, no empty section.

| File | From | Notes |
| --- | --- | --- |
| `docs/agents/project-settings.md` | [project-settings.md](project-settings.md) | Only what this project decides. What `pipeline` already says stays there. Release commands you could not run are named in the report |
| `docs/agents/compass.md` | [compass.md](compass.md) | The goal from the owner's words. Five to ten principles, each from a decision already recorded; none recorded → leave the section out. Show it whole in step 3 |
| `docs/agents/verify.md` | [verify.md](verify.md) | Every command in it has been run by you, and one state of its table seen in the program. What could not run goes under "Cannot be shown here" |
| `docs/agents/testing.md` | [testing.md](testing.md) | From the tests that exist; what the rules of tests call worthless goes into the proposal, not into the page. A project document that says it already → point there instead |
| `docs/agents/issue-tracker.md` | [issue-tracker.md](issue-tracker.md) | Common rules come from `task-kit rules put <project>`; put the template's text below them. Another tracker than GitHub: templates in [`setup-matt-pocock-skills`](https://github.com/mattpocock/skills/tree/main/skills/engineering/setup-matt-pocock-skills) of the author |
| `docs/agents/triage-labels.md` | [triage-labels.md](triage-labels.md) | As is |
| `docs/agents/domain.md` | [domain.md](domain.md) | With the places where this project keeps its words and decisions |
| `docs/agents/pipeline.json` | below | PR delivery only |
| Root instructions | below | Edit the file that other clients' files point to |

`pipeline.json` holds the rules of the merge gate; what each key means is in the head of `land.py` of the `pipeline` skill:

```json
{ "checks": ["test"], "product": ["src/*", "package*.json", "!*.md"] }
```

Copy the names of checks from `gh pr checks <PR>`: a matrix job carries its value, `test (ubuntu-latest)`. A last job gathers the others → list only that one. Text that is part of the program, such as a skill it installs, belongs to `product`.

**Root instructions** are an entry: what the project is, where to start for each kind of task, and the few rules that always hold. Add these rows to its table, or make one; a rule that now lives in the settings leaves the root file:

```markdown
| Task | Start here |
| --- | --- |
| Build, fix or change anything, merge, release | The `pipeline` skill with [the settings](docs/agents/project-settings.md); read both and the Issue again after a compaction |
| Discuss or plan a change | [Glossary and decisions](docs/agents/domain.md) |
| Record a task or an idea, take the next one | [Issue tracker](docs/agents/issue-tracker.md). A skill names a label such as `ready-for-agent` → [its label here](docs/agents/triage-labels.md) |
| Change these instructions or a skill | `writing-for-agents`. Skills are copies from the library: change them with `skill-library` |
```

`.evidence/` goes into `.gitignore`. A project with Main delivery whose tasks are started by a tool of the owner's own keeps the line that tool reads, such as `Session mode: main`.

**Habits of code** the owner names, such as "no `any`": a fixed shape becomes a check of the linter by [code-rules.md](code-rules.md), a judgement becomes a line in `CODING_STANDARDS.md`, which the reviewer reads.

## 5. Try

1. Run the check command in a fresh worktree: ignored files of the primary checkout are missing there. Break something it should catch, see it fail, undo, see it pass.
2. Start the program by `verify.md` and stop it the same way.
3. PR delivery: `land.py check <a recent PR>` names the right needs for its files, and every name in `checks` is a job that ran there. No PRs yet → the gate is untried: say so, and check it on the first one.
4. Trace «сделай», «сначала покажи», «вливай» and «влей, но не выпускай» against the settings without side effects. Check where each stops, including automatic deployment. If authorized, have a fresh reader repeat the exercise. Resolve inconsistent answers before delivery.

## 6. Finish

Deliver by the project's rules. Report in Russian: what was decided, what was dropped, what the tries showed, what is still missing, and the phrases the owner uses from now on. New skills appear in a new chat.
