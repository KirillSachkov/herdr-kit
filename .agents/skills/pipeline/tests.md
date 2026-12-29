# Tests worth their time

## Worth keeping

A test is worth the fault it catches. Name that fault in one sentence, break the code that way, see the test go red. No such fault → no test.

These usually catch nothing; replace them with a check of behaviour, or remove them [by the rules below](#removing):

- it repeats the wording of a document, a config or the source. Keep: a text the user must see, checked in the output; a generated file compared with a fresh generation; a format or a setting another program reads;
- it asserts CSS classes, the inner order of calls, or mere existence where the result can be checked;
- it mocks the project's own modules: only the outside world is replaced;
- everything it proves, the wiring included, a cheaper test already proves.

A full path through the browser is for journeys whose failure costs money, access or data. A comparison of screenshots is for a stable shared element drawn in one fixed environment; the look of a changing page is judged by the verifier's eyes.

## Removing

Say which test still catches the fault, break the code and see that one go red; or say why the behaviour is gone. History (`git log -S`) tells what the test was born from. A commit of its own. For some tests [ask first](SKILL.md#ask).

## Flaky

One rerun, to learn whether it is flaky. Then an Issue holds it, and within a week it is repaired, or removed [by the rules above](#removing). An automatic retry is only for a named failure of the infrastructure, such as a registry that did not answer, and shows in the log.
