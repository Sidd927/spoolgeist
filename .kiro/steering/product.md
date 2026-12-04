# Spoolgeist: product and principles

## What this is
A verification layer for legacy lab systems that can only print. An AI
drafts an extraction rule **once** per unfamiliar print layout; the rule
must survive an adversarial validation gate and a named human approval
bound to its exact content hash; after that every printout of that layout
is processed **deterministically with zero AI calls**. Any line the rule
cannot explain in full refuses the whole report, and the offending line is
shown — never silently dropped.

## Non-negotiable trust model (in order)
1. AI output is **untrusted proposal material**, never a processing engine.
2. A passing validation gate is **necessary but never sufficient** — a named
   human must approve the exact rule version (content hash).
3. An approved rule is bound to its content hash; any change invalidates the
   approval and forces re-validation and re-approval.
4. Processing after approval is a pure function of (report, rule): no AI,
   no network, no wall clock, no randomness.
5. Every input line is accounted for as extracted, ignored (with reason), or
   unexplained. Unexplained or suspicious content blocks acceptance.
6. No partial extraction is ever presented as complete.

## Product principles
- **Refusal is the feature.** A refused printout with the offending line
  visible is a success, not a failure mode to soften.
- **Honesty over impressiveness.** Never claim clinical validation, proof of
  safety, or real-world accuracy. All data is synthetic; state it.
- **Demonstrate, don't decorate.** The core concept must be graspable in
  ~30 seconds: printout becomes structured data; safe acceptance is
  visually distinct from refusal and review.
- **Small scope, polished.** Three synthetic layouts, at most 12
  measurements. No auth, no dashboards, no enterprise features.

## Synthetic data only
No real patient data, ever. No clinical claims. UI copy must reflect
demonstration scope. This is a Kiroween 2026 prototype, not a medical
device.
