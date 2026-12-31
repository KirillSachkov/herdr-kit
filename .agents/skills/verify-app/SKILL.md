---
name: verify-app
description: "Use when asked to prove that a change works in a running app, CLI or bot. Check the agreed behaviour at a known revision unless the project names its own verifier."
---

# Verify the running application

Follow project verification rules, usually the Verification setting and `docs/agents/verify.md`. Preserve required thresholds and negative controls. A named project verifier takes precedence. If required tools or instructions are missing, report the gap. Otherwise use the documented start command or a minimal local run. A verifier reports to the caller and leaves fixes to the implementer. Disclose self-verification.

- Identify the actual revision or working diff and base. Derive cases afresh from the request and corrections, diff, callers, tests and running interface. Trace each criterion to observable state. Independently look for another entry to the same behaviour and a counterexample that would expose a plausible broken implementation. Try both where safe. Check the observation actually distinguishes the failure. Include affected neighbours, exclusions, empty cases, boundaries and denied access where relevant. Check money, identity and stored data across affected paths.
- Use isolated resources and synthetic data. Keep payments, real messages and production writes out of the run. Confirm the revision and initial state. Leave other sessions and their data intact.
- Act through the user interface – a browser available here (such as `agent-browser`), CLI, test bot or sample caller. Re-read state after acting. Check changed screens at appropriate widths, console and failed requests. For changed commands include invalid input. Continue safe checks past failures. On a fix repeat affected checks.
- Report revision, expected and observed results, reproducible evidence and limitations. For checks shared with delivery include the command, exit status and log. Separate test-only evidence and pre-existing failures. Use the project's report location, otherwise return evidence privately. If the caller needs files, keep them outside Git in an owned location such as `.evidence/verify-<SHA>/report.md` when ignored. Keep credentials and personal data out. Stop only what you started.

**PASS** means all required results were demonstrated. Use **PASS+NOTES** for incidental findings with all required results proved, **FAIL** for a failed criterion and **BLOCKED** for missing evidence. Explain every gap. A blocked check stays pending.
