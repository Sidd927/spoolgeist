# Spoolgeist: safety, security, and testing expectations

## The rule (applies to every change)
Never weaken a validator, gate case, or engine refusal to make a test,
feature, or deadline easier. If a test fails because the product is
correctly refusing something, the test is wrong — fix the test or the
spec, not the safety behaviour.

## Safety contract, restated as engineering requirements
1. Unexplained input content cannot be silently discarded while a report
   is accepted.
2. Unsupported layouts are never processed as supported.
3. Ambiguous values are never silently resolved into verified results;
   they go to review for a human.
4. Failed validation can never lead to activation.
5. Only explicitly approved rules become active; approval binds to the
   rule's content hash; modification invalidates approval.
6. Post-approval processing is deterministic and makes zero AI calls
   (`aiCallCount: 0` is a literal type).
7. Every accepted output has an explainable path to its source line.
8. Refusal and review states preserve the problematic content.

## Testing expectations
- **Property-based tests** for universal invariants (fast-check):
  determinism, line-accounting completeness, provenance completeness,
  zero-AI, compile-time RE2 rejection.
- **Adversarial evaluation** (`packages/app/src/frontend/eval/`,
  `evaluation.test.ts`): generated unsafe variants must yield **0
  accepts**; benign variants must all be accepted. CI asserts the zero.
  Do not weaken the generator to make this pass.
- Full suite (`npm test`) must stay green; ~190 tests are the baseline.
- A bug fix for a safety gap must add a test that fails without the fix.

## Security notes
- re2js only, never native RegExp, for all pattern execution. No
  backreferences or lookarounds can compile.
- The AI provider boundary: model output is parsed by the untrusted
  proposal parser and validated by the gate before any human sees an
  approve button. Never auto-approve, never auto-repair past the gate.
- Listener binds localhost only; it is a demonstration channel.

## Disclosure
Competition integrity: Kiro's artifacts and Claude Code's work are
recorded separately (PRIOR_WORK.md, docs/EXECUTION_TRACKER.md). Keep
both accurate. Do not represent one tool's work as the other's.
