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
| The deterministic core stays pure and its safety-critical files do not change unnoticed | structural test; ten core files pinned by SHA-256 in `packages/core/protected-files.json` (no git needed). The repair feature itself changed none of them; one later change, the unit-pinning gate case, is deliberate and recorded (D25) | repair-structure test and the manifest guard `repair-untouched.test.ts` |
| Cancellation works | async abortable providers; first signal aborts the child, a second exits 130 | real SIGINT subprocess tests |

## The approver sees what changed
A passing repair prints a change summary against the failed draft, with warnings for changes that may accept more input: catch-alls, widened ranges, dropped `required`, an extract replaced by an ignore, a required header/footer made optional or removed (`structural-relaxed`, since 3 Dec 2026), and **value patterns that now accept odd tokens the old pattern rejected** (a deterministic differential probe). The summary always ends: *"The gate is necessary, not sufficient; no warning here does not mean the change is safe."*

## Evidence: the first live run (2 Dec 2026)
`node scripts/repair-draft.ts cbc --live --record`, committed unedited as `demo/recordings/cbc-repair1.json` and `cbc-repair-session.json` (commit `076f839`).
- A real model (`claude-sonnet-5-5`, through the `claude` CLI, the same channel as the recorded drafts) repaired the loosened CBC seed in **1 live call** and the repaired rule passed the **complete 48-case gate** of that date. The gate gained three cases on 3 Dec 2026 (D46) and two structural cases on 4 Dec (D56); replaying the recorded response, the same rule passes all **53**. Its patterns are all valid line templates (D52).
- Session `repair-9305405c992d`; prompt `3703c7dff59a`; proposal `1997f9669744`. Result: a validated draft, **nothing approved**.
- **The model changed more than the broken line.** It also rewrote four value patterns from `[0-9]+\.[0-9]+|[0-9]+` to the looser `[0-9.]+`, tightened one plausible range, and reworded a reason. The change summary of that run printed no warning for the broadening, which is why the differential probe was added; replaying the same live response now warns on all four patterns.
- **Held-out check** (`repair-live-heldout.test.ts`): that exact rule, approved only in an in-memory test state, was run through the project's adversarial corpus (CBC, 1,000 per class, same generator and seed as [EVALUATION.md](EVALUATION.md); regenerated 3 Dec 2026 with the truncation class and independent streams): **9,974 unsafe variants, 0 accepted** (the same patterns used as a search "succeeded" on 6,975); **3,000 of 3,000 benign accepted**. Before 3 Dec the figures were 8,977 / 0 / 6,018 without the truncation class. "Held out" means the rule was not tuned on this corpus; the corpus overlaps in kind with the gate's own mutations.
- **What this run does not show.** One live call and one success. Nothing here measures how often a repair succeeds, how many attempts it needs, or how a model behaves on other layouts. Failure, exhaustion, cancellation, timeouts and malicious responses are tested with mock providers only.

## Feedback and declarations since 4 Dec 2026
- **Feedback (D56).** Structural failures (`LS-template`: a pattern that is not a line template, for example the seed's `.*`; `LS-unexercised`) come first. Each failure detail is capped at 400 characters with a visible "[truncated]" marker, and cases that do not fit are counted in an explicit `OMITTED` item. This departs from this spec's original "over-size feedback throws" rule; it still throws if not even one item fits.
- **Field declarations (D54).** A repaired rule's variable slots are fixed to the sample until the approving human declares them (`--declare 3:f0=code:5 …` in the review CLI). Each declaration is confirmed slot by slot at approval, and the declarer must be the approver.
- **Optional items (D60).** The review lists every item the AI proposed as optional (an optional-role line or a measurement with `required: false`) as REQUIRED. Only `--optional line:<i>` or `--optional measurement:<i>`, confirmed at approval by typing the key, lets it be missing; the confirmation is bound into the approval with the grammar and role versions (D59). The recorded CBC repair proposes none.

## Review and approve a repaired draft (CLI)
```bash
npm run review:demo        # review only: shows the diff and warnings, approves nothing
node scripts/review-repair.ts <repair-recording.json> --rules <rules.json> --out <new-rules.json>
```
The second form needs an interactive terminal. It asks you to type your full name, each `--declare`d slot key, each `--optional` item key, the warning count and the first 12 characters of the content hash, then writes `<new-rules.json>` and `<new-rules.json>.audit.json`. `--out` must differ from `--rules`; the input is never overwritten. No flag can supply the answers.

## Limits, stated plainly
- One layout (CBC), one seed, **one live run, repaired on the first attempt** (one call). That is evidence the loop can work, not evidence that multi-attempt live repair is reliable. Retries, the attempt cap, feedback hashes, malformed output, provider failure and cancellation are tested with a **mock provider**, not with a live model. The held-out result is evidence under one generator, not a proof.
- The gate is necessary, not sufficient. A repaired rule can pass it while being broader than needed, as the live run showed. The human approval step, with the change summary, is the control.
- The summary's warnings are heuristic. No warning does not mean safe.
- The `claude --version` pre-check cannot verify authentication; an unauthenticated CLI fails later as a recorded provider failure.
- Recordings contain the prompt and the model response (demo evidence). The session file does not.
- The protected-file guard is a hash pin: someone who edits a file and re-pins it defeats it, but that appears as a manifest diff in review. It replaced a git-based guard that skipped in a depth-1 checkout (D26).
- **A repaired draft cannot be approved in the app; it can be reviewed and approved in a CLI.** No browser view loads a repair recording, and the hosted demo is replay-only (task 14, the in-app panel, is deferred, D33). The approval gap is closed by `scripts/review-repair.ts` (D35–D37; `npm run review:demo` runs the review without approving): it re-hashes the draft, re-runs the complete gate, shows the diff against the failed draft and against the active rule, explains each warning, and approves only through the core `approve()` after three typed confirmations from a TTY. **Limit:** typed confirmations stop accidental and scripted approval, not a determined local actor driving a pty, and the approver identity is a typed name.
- The repaired rule relies on the engine's exact-decimal check where the narrow pattern also refused (D30). That function is pinned by the manifest.
- During development one **unrecorded live call** was made by accident (a bare invocation defaulted to the live provider). Nothing was written or approved. It is why a real call now needs an explicit `--live`.
- Synthetic data only. Nothing here is clinically validated.

## Demonstrate it in two minutes (no model, no key)
```bash
npm ci
npm run repair:demo
```
It replays the committed live response through the real CLI and the complete gate. You will see: 1 attempt, **0 live calls** (it is a replay), gate pass, the change list against the failed draft, four warnings that four value patterns now accept odd tokens, and a final line stating **gate passed with 4 change warnings, awaiting human approval, nothing approved**. Nothing is written into the repository.

## Privacy, secrets and `--record`
- The prompt's report lines come only from the built-in synthetic samples. `--from-recording` reads only a recording's `responseText` and `layoutId`.
- Before anything is built, sent to a model or written, `assertSyntheticSample` refuses a sample that lacks a "SYNTHETIC … DATA" label or a `SYN-nnn` identifier, or that holds an e-mail, phone or SSN shape. Its message names line numbers only.
- Provider error text is bounded and scrubbed (`redactSecrets`: known key shapes, `NAME=value` assignments, and the values of secret-named environment variables) before it is stored. `REPAIR_MODEL` must be a plain identifier.
- `--record` writes the **prompt and the model response** into tracked files under `demo/recordings` and prints a notice to review them before committing. The session file never holds prompt or response text. A mock run cannot use `--record` without `--out-dir`.
- Tests scan the committed recordings, fixtures and session files, and every tracked file, for secret and personal-contact shapes, and check that every report line in a recorded prompt is a shipped synthetic line.
- Limits: the checks are pattern-based. They cannot recognise an arbitrary real name. `.env`, `spool/` (captured print jobs) and `runtime/` are git-ignored.

## Findings from the release audit (2 Dec 2026)
- **Unit enforcement.** The reported observation is safe, but the audit found a real defect next to it: an extract without `expectedUnit` and with a non-literal unit position passed the gate and accepted a swapped unit. Fixed with a new gate case (D25).
- **Pattern broadening.** Malformed numeric strings (`1.2.3`, `..`, `.`, `1.`, `.5` and others) are always refused, never accepted or sent to review (D30).
- **Reviewer visibility.** The final result line now states the warning count (D29).
- **Regression.** The async-cancellation rewrite had degraded provider-failure diagnostics; fixed (D32).
