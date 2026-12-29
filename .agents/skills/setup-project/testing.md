# Testing strategy

Write a failing behaviour test first for a new feature or a fix, see it fail for the expected reason, then implement.

These seams are agreed; ask the owner only about a new kind of seam:

- **<A place where behaviour is observed: the command line, a module's public operation, a page>**: <kind of test, its command, what stands in for the outside world>
- **<A part without automated tests>**: <how its behaviour is shown instead, the state before the change included>

One test covers one risk. Which tests are worth keeping, removing one, flaky ones: `tests.md` of the `pipeline` skill. Locally run what the change touches<; CI runs the rest>.

Tests may use: <synthetic data only, and which services never>.
