# Tests worth keeping

Name the failure and show the check catches it. Test visible behaviour through a stable interface. Derive expected results from the agreement or an independent example. Try a plausible failure at the boundary, such as a retry or a change in event order, when it could change the outcome. Prefer real collaborators, isolating external effects. Text, generated output and config matter when consumers rely on them. Choose browser and visual checks for risks only those checks reveal.

## Removing

Prove another check still catches the fault, including wiring, or establish that the behaviour is gone. Check history when unsure. Keep required coverage. For protected tests [ask first](SKILL.md#ask).

## Flaky

Distinguish product failures from infrastructure problems. Keep failures visible, investigate the cause and respect required checks. A successful retry alone proves no fix.
