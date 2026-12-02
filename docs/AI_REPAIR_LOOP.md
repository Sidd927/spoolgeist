# AI repair loop

**What it is.** When an AI-drafted rule fails the validation gate, the repair loop feeds the *actual failing cases* back to the model, asks for a corrected proposal, and challenges that proposal again with the **complete** gate. It is bounded, it fails closed, and **the model can never approve its own rule**: a repaired rule that passes is only a validated *draft* that waits for the existing named human approval.

Built in Kiro from the spec `.kiro/specs/ai-repair-loop/` (requirements, design, tasks). Provenance: [PRIOR_WORK.md](../PRIOR_WORK.md).

## Use
```bash
npm run build -w packages/core
```
```bash
# Replay: canned responses, no model call. Safe to run anywhere.
node scripts/repair-draft.ts cbc --mock-provider canned.json --out-dir /tmp/repair
```
```bash
# Live: REAL model calls through the `claude` CLI. Explicit opt-in; never the default.
node scripts/repair-draft.ts cbc --live --record
```
- A provider must be chosen: `--live` or `--mock-provider <file>`. A bare invocation exits 2 and makes no call.
- `--max-attempts N` (default 3, hard maximum 5, enforced inside core). `--out-dir` redirects all output. A mock run can never write into `demo/recordings/`.
- Exit codes: `0` a validated draft awaiting human approval (or nothing to repair), `1` exhausted, stalled, cancelled or write failure, `2` ineligible, usage error or provider unavailable.
- The input is a **failed draft**. For `cbc` it defaults to the hand-loosened fixture `demo/fixtures/cbc-broken-seed.json` (labelled as a synthetic fixture, not an AI response); other layouts need `--from-recording`.

## What is guaranteed, and where it is enforced
| Guarantee | Enforced by | Evidence |
|---|---|---|
| Only an unapproved, gate-failed draft can be repaired; approved, active, revoked and invalidated rules never | `checkRepairEligibility` / `createRepairSession` (core) | eligibility matrix, Property 1, adversarial #5 |
| Attempts never exceed the limit (default 3, max 5) | the core state machine refuses `provider-invoked`; the orchestrator emits it **before** any model call | Properties 5, transition-table test, refusal test (zero provider calls) |
| Every repaired proposal runs the **complete** gate | `runRepair` calls the gate with the full input on every parsed proposal | gate spy tests; "fixes one case but breaks another" is rejected |
| The model's output is untrusted | parsed only by `parseRuleProposal`; self-claims of approval or validity are ignored | adversarial #1, #2, #4 |
| No path to approval | repair modules contain no approve/activate reference; a passing repair is a `validated` draft | Property 4, structural test |
| Live calls are counted exactly and never confused with replay | `live` is fixed at `provider-invoked` and cannot be restated | Property 9, honesty tests |
| The deterministic core stays pure | structural test; engine, gate and lifecycle files unchanged since `e82ab03` | repair-structure and N3 guard tests |
| Cancellation works | async abortable providers; first signal aborts the child, a second exits 130 | real SIGINT subprocess tests |

## The approver sees what changed
A passing repair prints a change summary against the failed draft, with warnings for changes that may accept more input: catch-alls, widened ranges, dropped `required`, an extract replaced by an ignore, and **value patterns that now accept odd tokens the old pattern rejected** (a deterministic differential probe). The summary always ends: *"The gate is necessary, not sufficient; no warning here does not mean the change is safe."*

## Evidence: the first live run (2 Dec 2026)
`node scripts/repair-draft.ts cbc --live --record`, committed unedited as `demo/recordings/cbc-repair1.json` and `cbc-repair-session.json` (commit `076f839`).
- A real model (`claude-sonnet-5-5`, through the `claude` CLI, the same channel as the recorded drafts) repaired the loosened CBC seed in **1 live call** and the repaired rule passed the **complete 48-case gate**.
- Session `repair-9305405c992d`; prompt `3703c7dff59a`; proposal `1997f9669744`. Result: a validated draft, **nothing approved**.
- **The model changed more than the broken line.** It also rewrote four value patterns from `[0-9]+\.[0-9]+|[0-9]+` to the looser `[0-9.]+`, tightened one plausible range, and reworded a reason. The change summary of that run printed no warning for the broadening, which is why the differential probe was added; replaying the same live response now warns on all four patterns.
- **Held-out check** (`repair-live-heldout.test.ts`): that exact rule, approved only in an in-memory test state, was run through the project's adversarial corpus (CBC, 1,000 per class, same generator and seed rule as [EVALUATION.md](EVALUATION.md)): **8,977 unsafe variants, 0 accepted** (the same patterns used as a search "succeeded" on 6,018); **3,000 of 3,000 benign accepted**.

## Limits, stated plainly
- One layout (CBC), one seed, **one live run**. The held-out result is evidence under one generator, not a proof.
- The gate is necessary, not sufficient. A repaired rule can pass it while being broader than needed, as the live run showed. The human approval step, with the change summary, is the control.
- The summary's warnings are heuristic. No warning does not mean safe.
- The `claude --version` pre-check cannot verify authentication; an unauthenticated CLI fails later as a recorded provider failure.
- Recordings contain the prompt and the model response (demo evidence). The session file does not.
- The untouched-files guard (`repair-untouched.test.ts`) skips with a warning in a depth-1 CI clone; the authoritative check is `git diff --stat e82ab03 -- <protected files>`.
- No in-app replay panel was built (optional task 14). The CLI output and the committed recordings are the evidence.
- During development one **unrecorded live call** was made by accident (a bare invocation defaulted to the live provider). Nothing was written or approved. It is why a real call now needs an explicit `--live`.
- Synthetic data only. Nothing here is clinically validated.
