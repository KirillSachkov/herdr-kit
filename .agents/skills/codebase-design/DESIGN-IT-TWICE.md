# Design It Twice

Compare genuinely different interfaces for the same problem (Ousterhout). State the constraints and [dependencies](DEEPENING.md) once. Explore alternatives yourself or with authorized independent designers. Try minimizing the surface, optimizing for common callers or isolating a variable dependency.

Show how a caller uses each interface, its invariants and failure modes, what the module hides and where adapters fit. Compare [depth, locality and seam placement](SKILL.md) under the same constraints. Recommend one design and explain the trade-off.
