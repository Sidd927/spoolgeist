# Execution tracker

Spec: `.kiro/specs/golden-path-application/tasks.md` (Kiro; checkboxes are left as Kiro set them). This tracker shows who produced each part.

**Legend:**
- **K** — produced in Kiro.
- **K→C** — Kiro draft, fixed by Claude Code.
- **C** — Claude Code (Kiro credits exhausted, 28 Nov 2026).

| Kiro task | Status | By | Where / commit |
|---|---|---|---|
| Spec (requirements, design, tasks) | done | K | `e60ca3d` |
| 1 Scaffold monorepo | done | K | `9a3a3b4` |
| 2 Shared types | done; extended (D1, D3, D5) | K→C | `51c4b99`, `63d11f0` |
| 3 ExpressionRunner | done; `runFullMatch` added | K→C | `965f6b9`, `63d11f0` |
| 4 LayoutDetector | done | K | `10ce40a` |
| 5 ExtractionEngine | Kiro draft committed unmodified, then fixed | K→C | `5021208`, `63d11f0`, `3747b42` |
| 6 Engine property tests (P1–P4, P9) | done (+P5, adversarial) | C | `63d11f0` |
| 8 RuleStore | replaced by browser state + integrity re-check on load (D8) | C | `21a4b1c` |
| 9 RuleLifecycle | done | C | `3747b42` |
| 10 Lifecycle properties (P6–P8, P10) | done | C | `3747b42` |
| 11–12 Baseline suite and ValidationGate | done (BL-01…08 + mutations) | C | `3747b42` |
| 14, 17 Hono API | not needed for the hosted demo (D8); optional local server pending | — | — |
| 15 AiProviderClient | recorded via `scripts/record-drafts.ts`; live client pending | C | `21a4b1c` |
| 16, 30 Demo recordings, seed, synthetic data | done | C | `21a4b1c` |
| 18 Onboarding flow integration tests | done (`demo.test.ts`) | C | `21a4b1c` |
| 20–29 Frontend views, provenance, demo banner | done | C | `fa076b2` |
| 31 Deployment | GitHub Pages via Actions (D8): https://sidd927.github.io/spoolgeist/ | C | `ab11bb3`, run 46139125182 |
| 33–34 Optional FHIR / patient view | not started | — | — |

## Verification log
| Date | Check | Result |
|---|---|---|
| 28 Nov | `npm run typecheck`, client `tsc` | clean |
| 28 Nov | `npx vitest run` | 141 tests passed |
| 28 Nov | Browser check of the local build: golden path, refusal, review, provenance highlight, possession → gate failure, light theme | works; no console errors |
| 28 Nov | CI run 46139125182 on Node 22: typecheck, tests, build, deploy | passed |
| 28 Nov | **Live site** checks:<br>- refusal: line 9 ghost, 1 unexplained, 0 AI calls<br>- lipid onboarding: recorded draft → gate 41/41 → typed-name approval → next patient accepted, 0 AI calls<br>- possession: gate fails `LS-line11-appended`<br>- state persists across a reload<br>- self-hosted fonts load<br>- no console errors | works |
| 1 Dec | **Product-experience redesign** (branch `redesign/product-experience`, local only):<br>- `npm run typecheck` clean; `vitest`: 156 tests pass; production build OK<br>- Playwright on the production build at 1440, 1280, 820 and 390 px, light and dark: queue, accepted, refused, review, unknown, teach flow (draft → gate 41/41 → approval → next patient accepted with 0 AI calls), layouts, careless edit caught by the gate (40/41), evidence, How it works, paste, edit copy, reload persistence<br>- axe-core 4.14 (WCAG 2.0/2.1 A and AA plus best practice): 0 violations in 16 page/theme combinations plus the draft, gate, approval and dialog states<br>- keyboard: logical tab order, visible focus, Enter selects a result, Esc closes dialogs<br>- console: 0 errors, 0 warnings | works; **not deployed** |
| 1 Dec | **Story-led second pass** (same branch, local only):<br>- typecheck clean; vitest: 162 tests pass (6 new: the comparison extractor against the engine on the same rule, and overview honesty)<br>- Playwright on the production build at 1440, 1280, 820 and 390 px, light and dark: overview duel (all three modes plus custom values), gate chapter and loosened pattern, guided demo stops, teach flow with the matrix, job replay (mid-run and Skip/Replay)<br>- axe-core 4.14: 0 violations in 10 new states across both themes<br>- console: 0 errors, 0 warnings | works; **not deployed** |
| 1 Dec | **Strategy and hardening** (local, not deployed):<br>- G1 template-variation review (`44625ae`)<br>- G2 ingestion normalisation (`1fb940e`)<br>- G5 evaluation: 26,954 unsafe, 0 accepted (`361ab78`)<br>- G6 RAW/9100 listener (`6867725`)<br>- 191 tests<br>- clean-checkout CI emulation passed; npm audit 0 | works; see WINNING_PLAYBOOK.md §10 |
| 2 Dec | **Kiro: ai-repair-loop** (branch `redesign/product-experience`, local only):<br>- full suite 732 passed, 1 skipped (baseline 191); typecheck clean; `npm run release-check` (typecheck, tests, build, `npm audit`: 0 vulnerabilities) passed<br>- adversarial evaluation still 0 accepted (`EVAL_FULL=1`)<br>- engine, gate, lifecycle, parser, prompt, hash and types unchanged vs `e82ab03`<br>- every safety test mutation-checked; vacuous tests found and fixed (Property 8 sanitiser, attempt-limit guard, N3 guard run from the wrong directory)<br>- real SIGINT reproduced independently: exit 1 in under 1 s, session `cancelled`, no orphan process<br>- first live repair run: 1 live call, 48/48 gate, draft awaiting approval; held-out corpus: 8,977 unsafe, 0 accepted |

## Kiro work, 2 Dec 2026 (spec `ai-repair-loop`)
| Task | Status | By | Commit |
|---|---|---|---|
| Steering (5 files) | done | K | `d157905` |
| Hooks (4) with runner and reporter | done; commands verified by running them directly, **IDE firing not observed** | K | `c70e0a1` |
| Spec: requirements, design (reviewed and corrected once), tasks | done | K | `e82ab03` |
| 1 Feedback serializer, 2 repair prompt, 3–4 session state machine, 5 change summary, 6 exports and guards, 7 Checkpoint A | done | K | `22afdd4` |
| 8 Broken seed fixture, 9 orchestrator and CLI, 10 integration and adversarial tests, 11 Checkpoint B | done | K | `1666b6b` |
| 12 Live run | done: 1 live call, recorded unedited | K | `076f839` |
| 15 Self-critique fix (value-pattern probe) | done | K | `2b9583d` |
| 13 Documentation | done | K | this commit |
| 14 Optional replay panel in the app | **not built** (cut line) | — | — |
| 2 Dec | **Kiro: release hardening audit** (local, not pushed):<br>- gate: new `LS-<id>-unit-unpinned` case after a reproduced defect (rule without `expectedUnit` accepted `mg/dL`); shipped rules keep their case counts (CBC 48)<br>- protected-file guard now a SHA-256 manifest, no git, no skip path; mutation-checked<br>- `npm run typecheck` includes scripts; a deliberate type error is caught<br>- 178 tests on malformed numeric strings vs the broadened patterns; 65 fail when `isPlainDecimal` is neutered<br>- privacy: pre-flight synthetic check, secret redaction, committed-artifact and whole-repo scans; a regex miss and a diagnostics regression found by tests and fixed<br>- hook runner records `via=hook-stdin` vs `direct`; IDE firing still **not observed** |

## Release hardening, 2 Dec 2026
| Item | Outcome | Decision |
|---|---|---|
| 1 Hooks | provenance recording added; IDE firing of PostFileSave and UserPromptSubmit **not observed**, PostTaskExec circumstantial; procedure for you in [KIRO_HOOKS.md](KIRO_HOOKS.md) | D24, D28 |
| 2 Pattern broadening | malformed numerics always refused; reason changes, outcome does not; no lexical gate case; warning count on the RESULT line; no acknowledgement built (no approval path) | D29, D30, D34 |
| 3 Unit looseness | observation safe; defect found next to it and fixed | D25 |
| 4 N3 in CI | manifest guard, executes everywhere | D26 |
| 5 Script typecheck | in `npm run typecheck` | D27 |
| 6 Recording privacy | safeguards and scans | D31, D32 |
| 7 Task 14 | deferred; `npm run repair:demo` | D33 |
| 8 Final verification | see the verification log | n/a |

## Final integration, 2 Dec 2026 (Kiro)
| Part | Outcome | Decision |
|---|---|---|
| Baseline | tree clean; 1,004 pass, 1 skipped; typecheck 0; audit 0 | n/a |
| Hooks | per-hook table in [KIRO_HOOKS.md](KIRO_HOOKS.md); success and failure paths exercised through the runner; **IDE firing not observed** | D41 |
| Human approval path | `scripts/review-repair.ts`, 37 tests, mutation-checked (TTY, hash binding, acknowledgement, failed gate), pty-verified for mechanics only | D35–D37 |
| Numeric and unit | 71-test contract table, mutation-checked | D40 |
| Privacy | allowlist and no-echo tests (56 in the file) | D39 |
| CI | separate advisory audit job; script typecheck; manifest guard runs in shallow CI | D38 |
| CLI | bare invocation exits 2 with usage; `npm run repair:demo` replays with no model call; no new live call made | D33 |

**Clean-checkout verification (fresh depth-1 clone of the branch at `f85e71b`, Node 22.23.5):** `npm ci` 0; typecheck 0; `npm test` 48 files, **1,117 passed, 1 skipped**; build 0; `npm audit --audit-level=high` 0 vulnerabilities. `EVAL_FULL=1` evaluation: 4 passed and `docs/EVALUATION.md` byte-identical. Manifest guard: 9 passed. Skipped test: the evaluation report writer without `EVAL_FULL`. Built bundle: no `ANTHROPIC`, `REPAIR_MODEL` or `sk-ant`; the string `claude -p` appears only as recording provenance text.

## Competition closeout, 2 Dec 2026 (Kiro)
| Item | Outcome |
|---|---|
| Baseline | branch `redesign/product-experience`, tree clean, 28 commits ahead of `origin/main` (`5cad312`) at the start |
| **Live site and `main`** | **Both still hold the earlier build.** The live bundle has no redesign strings; `main`'s `.kiro` has only the original spec (no steering, hooks or `ai-repair-loop`). Merge and deploy are required before submission. |
| Hooks | still no `via=hook-stdin` row; Kiro logs hold no hook lines; see [KIRO_HOOKS.md](KIRO_HOOKS.md) |
| Review CLI | `npm run review:demo` verified read-only; with no TTY an approval attempt exits 2 and writes nothing; the 37 approval tests pass |
| Held-out repaired-rule evaluation | **reproduced**: 8,977 unsafe, 0 accepted (6,018 under search semantics); 3,000 of 3,000 benign accepted |
| TCP 9100 listener | real run over TCP with synthetic files: accepted, refused, needs-review, unknown layout and non-UTF-8 quarantine all observed; `AI calls: 0` on every job |
| Secret scan of tracked files | only the deliberate fake key in the privacy test and a prose mention |
| CI | D42 (runtime audit blocks deploy), D43 (evaluation drift fails the build) |
| Added | [JUDGE_GUIDE.md](JUDGE_GUIDE.md); rewritten [DEMO_SCRIPT.md](DEMO_SCRIPT.md) |


## Engineering hardening, 3 Dec 2026 (Claude Code)
| Item | Outcome | Decision |
|---|---|---|
| Baseline | branch `redesign/product-experience` at `eb81c55`, 31 commits ahead of `origin/main` (`5cad312`), never pushed; one uncommitted user probe line in `packages/core/src/index.ts` (left as found); 1,117 passed, 1 skipped | n/a |
| Hooks | Kiro 1.5.49 contract read from its bundle. Kiro's session records show 47 executions on 2 Dec (core-safety 17, each after an agent write to a core file; release-readiness 30). The honesty guard and the failure report were not observed. Runner records RUNNING/INTERRUPTED; `evidence.mjs --kiro` added. No `via=hook-stdin` row exists or was fabricated. | D50 |
| Truncation | a cut-off printout was accepted (3,000 of 3,000 in the new evaluation class); header and footer lines are now required | D45 |
| Gate bypass | an over-broad `ignore` pattern passed the complete gate and then accepted an injected result line; altered lines must now be unexplained; BL-02b and truncation cases added (51 cases for the app's CBC rule) | D46 |
| Lifecycle | inconsistent evidence refused; stale and duplicate approvals refused | D47 |
| Print listener | failure isolation, per-job deadline, connection cap, re-parse at load | D48 |
| Evaluation | independent per-layout and per-class streams; truncation class; 0 of 29,944 unsafe accepted; 9,000 of 9,000 benign; held-out repaired rule 0 of 9,974 | D49 |
| Change summary | `structural-relaxed` warning | D51 |
| Dependencies | unused `hono`, `@hono/node-server` and `zod` removed | n/a |

**Clean-checkout verification (3 Dec 2026, fresh depth-1 clone of the branch at its final commit):** `npm ci` 0; typecheck 0; `npm test` 50 files, **1,162 passed, 2 skipped** (both run only with `EVAL_FULL=1`) on Node 26.13.1, and the same on Node 24.22.3; build 0; `release-check` 0; `npm audit --omit=dev` and `npm audit`: 0 vulnerabilities; `EVAL_FULL=1` evaluation regenerated byte-identical; `npm run repair:demo` and `npm run review:demo` work with no model call (gate 51/51). Node 22, which CI uses, was not available locally and was not run. Real TCP run of the capture CLI: accepted, refused, review, unknown layout, empty and non-UTF-8 quarantine, and a cut-off job refused as "missing: a required footer"; `AI calls: 0` on every job. Nothing was pushed.

## Line-template redesign, 4 Dec 2026 (Claude Code)
| Item | Outcome | Decision |
|---|---|---|
| Release audit | Confirmed the two 3 Dec fixes against the parent commit. Found that D46 was incomplete (a pattern the gate never exercises could still hide content), that the shipped BMP rule accepted printouts with no PATIENT ID line, and that the benign evaluation counted invalid dates as legitimate. Also corrected a provenance error in PRIOR_WORK. | D52-D58 |
| Design | Four revisions reviewed in a scratch clone before any repository change. | n/a |
| Implementation | Line templates, line roles, slots fixed unless a named person declares a narrow type, a hash-bound field policy, declarer = approver, notes for absent optional lines, structural-first bounded repair feedback, migration (integrity first), corrected benign generator. Teach view, Layouts page and review CLI updated. A tampering-laundering bug in the first migration was caught by the tests before commit. | D52-D58 |

**Clean-checkout verification (4 Dec 2026, fresh depth-1 clone at `aee8ce1`):** `npm ci` 0; typecheck 0; `npm test` 52 files, **1,257 passed, 2 skipped** on Node 26.13.1 and on Node 24.22.3; build 0; `release-check` 0; both `npm audit` runs: 0 vulnerabilities; `EVAL_FULL=1` evaluation regenerated byte-identical (0 of 29,944 unsafe accepted; 9,000 of 9,000 benign); held-out repaired rule 0 of 9,974; `repair:demo` and `review:demo` work (gate 53/53). Browser check of the clean-clone build: Teach view with declarations, then approval by the same name, then the next lipid patient accepted. Node 22 (the CI version) was not available locally. Nothing was pushed.

## Requirement closure, 4 Dec 2026 (Claude Code)
| Item | Outcome | Decision |
|---|---|---|
| Optionality | AI-proposed optional lines and measurements are listed in the Teach view, the Layouts re-review and the review CLI (`--optional`), stay required until the reviewer confirms each by name, are bound into the approval, and a confirmed absent item is accepted with a note. Missing unconfirmed optional lines are reported as "A required line is missing" with the printed text, not as a cut-off start. | D60 |
| Versions | Grammar (`line-template/1`) and role-semantics (`line-roles/1`) versions in the field policy, gate evidence and an approved-artifact digest; older approvals are re-review cases, the engine refuses them. | D59 |
| Migration | Only the exact historical seed (pinned content hash, approver, time) is replaced; visitor, modified, tampered and unknown rules are preserved and invalidated with a reason; idempotent. | D61 |
| Reproduction | All three defects reproduced against the `59313bc` code before the fix (accepted / no versions / overwritten). | n/a |
| Probe line | The uncommitted editor-save probe comment in `packages/core/src/index.ts` was deleted by an edit of that one line; the file equals its committed version. | n/a |

**Verification (4 Dec 2026, working tree before commit):** `npm run release-check` 0 (typecheck, `npm test` 54 files, **1,293 passed, 2 skipped**, build, `npm audit` 0 vulnerabilities); `EVAL_FULL=1` evaluation regenerated byte-identical (0 of 29,944 unsafe accepted; 9,000 of 9,000 benign; per class, accepted / review / refused as in `docs/EVALUATION.md`); `repair:demo` and `review:demo` work (gate 53/53; "Items the AI proposed as optional: none."); `git diff --check` clean. Browser check of the production build: Teach view lists the lipid fasting comment as an optional candidate, unticked; approved unticked, a printout without it is refused ("A required line is missing"); a 59313bc-shaped lipid approval shows on Layouts as approved under earlier versions, Re-review with the box ticked, approve, and the same printout is accepted with the note; the approval records the reviewer, `line:8`, both versions and the digest; no console errors. Nothing was pushed.

## CI stabilisation, 4 Dec 2026 (Claude Code)
The first GitHub Actions runs of the pull request (Node 22) failed on one test each, a different one every time. Each cause was reproduced first, then fixed.

| CI run | Failing test | Root cause | Fix | Decision |
|---|---|---|---|---|
| on `9314581` | `repair-integration.failures` property N1 (5 s timeout) | the complete gate re-run in each of 100 iterations for an immutable starting record | built once, deep-frozen; 100 runs, assertions unchanged (`6215661`) | D63 |
| on `6215661` | `hook-runner`, Kiro-style SIGTERM recorded as `RUNNING` | signal handlers installed after the spawn: a race, reproduced 50 of 50 on Linux Node 22 | handlers first; check-by-signal `INTERRUPTED`; unreadable status reported (`6c461ee`, plus a Linux-only stdin-read test) | D62 |
| on `6c461ee` | `field-declarations` D58 generator (5.5 s) | `listFieldSlots(rule, sample)` recomputed 4,800 times in the inner loop | a per-layout map; 400 variants, assertions unchanged (`4f742c9`) | D63 |

**Test-stability audit.** Sources: the CI timings, and 6 full-suite runs in `node:22-bookworm` (Linux, Node 22.23.5, with git) limited to 2 and 1.5 CPUs. All 1,301 tests passed in every run. The slowest test that does not sleep on purpose took at most 539 ms. The only test above that is the hook test that sleeps 3 s by design and has its own 10 s limit. Explicit per-test timeouts exist only on subprocess and signal tests. The global 5 s timeout is unchanged.

**Repeated runs on Linux Node 22:**
- N1 property: 10 of 10, 89–97 ms. An audit test confirmed 100 iterations, 100 fresh harnesses and a deep-frozen record unchanged after each run, and that a valid-rule reply breaks the property.
- D58 test: 10 of 10.
- hook-runner file: 20 of 20, all 30 tests each time.
- Against the old runner, 4 of the new hook tests fail.
