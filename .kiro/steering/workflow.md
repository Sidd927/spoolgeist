# Spoolgeist: workflow, documentation, and definition of done

## Definition of done (a task is complete only when)
1. `npm run typecheck` and `npm test` pass, including any new tests the
   change requires.
2. Safety-relevant changes carry a test that fails without the change.
3. Nothing in the safety contract (see safety.md) was weakened; if a
   deliberate trade-off was made, it is recorded in docs/DECISIONS.md.
4. User-facing claims (UI copy, README) match actual behaviour; the
   honesty copy tests still pass.
5. The commit message states what changed and why, and names the tool
   that produced the work (Kiro or Claude Code), per PRIOR_WORK.md.

## Documentation requirements
- **docs/DECISIONS.md** — every departure from the Kiro spec design.
- **docs/EXECUTION_TRACKER.md** — task-by-task status.
- **PRIOR_WORK.md** — the authoritative Kiro / Claude Code split; keep
  the development log current when either tool lands work.
- **docs/EVALUATION.md** — measured claims and their limits; numbers in
  the README must match a reproducible run.

## Making changes
- Work task-by-task from the active Kiro spec; stop at checkpoints for
  review rather than batching many tasks.
- Never rewrite a working module to restyle it; extend and fix.
- Before touching `packages/core`, re-read safety.md. Core changes need
  the strongest evidence (property or adversarial tests).
- Do not push, merge to main, or deploy without explicit user approval.

## When credits/time are short
Prioritise: safety regressions > judge-visible Kiro work > demo polish >
stretch features. FHIR export, patient views, and dashboards are cut
scope unless the user explicitly revives them.
