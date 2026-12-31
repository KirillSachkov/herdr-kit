---
name: diagnosing-bugs
description: "Use when investigating incorrect results, intermittent failures or performance regressions. Reproduce the symptom and isolate the cause."
---

# Diagnose a failure

Find a repeatable signal for the exact symptom. Keep secrets and personal data out of commands, fixtures and evidence. Use isolated resources and synthetic or sanitized inputs. Limit probes to authorized environments.

- Reproduce through the narrowest realistic path – a failing test, CLI fixture, request, browser action, trace replay or comparison with a known good version. For a manual step adapt [the interactive script](scripts/hitl-loop.template.sh) if helpful. For intermittent failures measure frequency, pin inputs and narrow timing. For performance record a comparable baseline.
- Reduce the case while keeping the symptom. Compare plausible causes by their predictions. Change one variable at a time. Use targeted probes or bisect in an isolated checkout. If reproduction fails, distinguish hypotheses from proof and identify the missing signal.
- Report the cause, evidence and limits. For diagnosis alone stop here. On a fix assignment capture a failing regression test where the system exposes the behaviour. Confirm the fix on both the test and the original case. Explain any coverage gap.

Remove your temporary probes and release only resources you own.
