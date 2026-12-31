---
name: improve-codebase-architecture
description: "Use when surveying a codebase for structural problems or deciding where to refactor first. Trace recurring changes across modules and rank opportunities to simplify them."
---

# Assess the architecture

Use `codebase-design` and the project's terms and decisions. Start with the requested pain point, otherwise look for recurring changes and bugs. Trace real callers. Where does one change spread across files? Which tests miss the way modules work together? Apply the deletion test to shallow modules.

Compare candidates by files involved, friction, proposed responsibility, locality, leverage, testability and trade-offs. Flag conflicts with existing decisions. Recommend a first change with a concrete before and after. For a visual report use [HTML-REPORT.md](HTML-REPORT.md).

For a requested design interview use `grilling` and `domain-modeling`. Compare alternative interfaces with `codebase-design`. Recording decisions and changing code each require the corresponding assignment.
