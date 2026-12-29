# Tests worth their time

Read it before you write, remove or speed up tests, and before you change CI. `tdd` says how a good test is written; this page says which ones a project keeps and when they run.

## Worth keeping

A test is worth the fault it catches. Name that fault in one sentence, break the code that way, see the test go red. No such fault → no test.

These usually catch nothing; replace them with a check of behaviour, or remove them [by the rules below](#removing):

- it repeats the wording of a document, a config or the source. Keep: a text the user must see, checked in the output; a generated file compared with a fresh generation; a format or a setting another program reads;
- it asserts CSS classes, the inner order of calls, or mere existence where the result can be checked;
- it mocks the project's own modules: only the outside world is replaced;
- everything it proves, the wiring included, a cheaper test already proves.

A full path through the browser is for journeys whose failure costs money, access or data. A comparison of screenshots is for a stable shared element drawn in one fixed environment; the look of a changing page is judged by the verifier's eyes.

## Removing

Say which test still catches the fault, break the code and see that one go red; or say why the behaviour is gone. History (`git log -S`) tells what the test was born from. A commit of its own. Money, access, personal data, migrations, backup and return of a version: the owner decides.

## Flaky

One rerun, to learn whether it is flaky. Then an Issue holds it, and within a week it is repaired, or removed [by the rules above](#removing). An automatic retry is only for a named failure of the infrastructure, such as a registry that did not answer, and shows in the log.

## When it runs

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
