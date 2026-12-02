# Implementation Plan: AI Repair Loop

## Overview

Language: **TypeScript** (strict, ESM/NodeNext, `.js` import extensions inside packages), as fixed by the design and `code-conventions.md`.

The plan builds the pure core first (feedback serializer, prompt builder, session state machine, change summary), proves it with unit and fast-check tests, then adds the only I/O piece (`scripts/repair-draft.ts`) with a mock-provider seam, then a genuinely failing seed draft, integration tests, a live run that depends on the user's environment, documentation, an optional replay panel, and a final verification pass.

Ground rules that apply to every task (from `safety.md` / `workflow.md`):

- Never weaken `engine.ts`, `validation-gate.ts`, `rule-lifecycle.ts`, `rule-proposal.ts`, or any shipped rule. This feature only adds files, plus additive exports in `packages/core/src/index.ts`.
- `ProcessingResult.aiCallCount` stays the literal `0`.
- Core test files live in `packages/core/src/__tests__/`; app/frontend tests in `packages/app/src/frontend/__tests__/`. The orchestrator is written so its logic is an exported function that app-side tests import (the root vitest workspace only covers `packages/*`).
- Every task is done only when `npm run typecheck` and `npm test` pass (baseline: ~191 tests, none may be removed or edited to pass).
- Commit messages name the producing tool (Kiro) per `PRIOR_WORK.md`. Do not push or merge without user approval.

Adaptations from the design (recorded in task 13 for `docs/DECISIONS.md`):

- `summarizeRuleChange` lives in its own file `repair-change.ts` instead of `repair-session.ts`, so it can be built and tested independently without touching the same file as the state machine. It is exported from core `index.ts`.
- Per the repo's definition of done, safety-relevant tests are **required** sub-tasks (not marked `*`). Only the replay panel (task 14) and its copy tests are optional.

## Tasks

- [x] 1. Gate feedback serializer (`repair-feedback.ts`)
  - [x] 1.1 Implement types and functions in `packages/core/src/repair-feedback.ts`
    - Export `GateFeedbackItem`, `GateFeedback`, `FeedbackTooLargeError` (descriptive `name`), constants `MAX_FEEDBACK_ITEMS = 20` and `MAX_FEEDBACK_CHARS = 4096`.
    - `serializeGateFeedback(result: ValidationResult): GateFeedback`: one item per failing `ValidationCase` in gate case order; copy only id, label, kind, property, expected/observed state, `failureDetail`. Never read `reportContent` or `observedResult` except the LS-00 `lineAccountingSummary` ids used for `line:<n>:<classificationId>` attribution.
    - Component attribution: `LS-<measurementId>-*` gives `measurement:<id>`; `LS-line<N>-*` gives `line:<N>:<classificationId>` from LS-00; `BL-*` or unresolvable ids omit the field (with `exactOptionalPropertyTypes`, omit the key rather than set `undefined`).
    - Truncate to 20 items; `failingCaseCount` keeps the true count and `totalCaseCount` the run total. If canonical JSON still exceeds 4096 chars, throw `FeedbackTooLargeError` (never silently shrink further).
    - `feedbackToPromptLines(fb)` (one bullet per item, newlines and backticks replaced by spaces) and `feedbackHash(fb)` = `sha256Hex(canonicalJson(fb))` using the existing helpers in `rule-hash.ts`.
    - Open the module with a money-quote comment stating the invariants (no raw report content, bounded, deterministic).
    - Files: `packages/core/src/repair-feedback.ts`
    - Acceptance: `npm run typecheck` passes.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
    - Dependencies: none

  - [x] 1.2 Unit tests for the serializer
    - Cover attribution for `LS-hgb-unit`-style, `LS-line3-*`, `BL-*`, and unknown ids (omitted); the 20-item truncation with the true `failingCaseCount`; `FeedbackTooLargeError` when over 4096 chars; passing results yield zero items.
    - Build inputs from a real failing gate run (use the fixtures in `packages/core/src/__tests__/fixtures.ts` with a loosened rule) plus hand-built `ValidationResult` values.
    - Files: `packages/core/src/__tests__/repair-feedback.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-feedback.test.ts` passes.
    - _Requirements: 2.1, 2.2, 2.4_
    - Dependencies: 1.1

  - [x] 1.3 Property tests for the serializer
    - **Property 7: Feedback is complete, bounded, and leak-free** (sentinel strings placed in `reportContent`/`observedResult` of generated cases must never appear in output; canonical JSON length is at most 4096; one item per failing case up to 20).
    - **Property 6 (serializer part)** and **Property 12 (serializer part)**: serializing the same `ValidationResult` twice gives byte-identical output and equal `feedbackHash`; results with different failing-case sets give different hashes.
    - Tag each test `Feature: ai-repair-loop, Property N: ...`, 100+ runs.
    - Files: `packages/core/src/__tests__/repair-feedback.property.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-feedback.property.test.ts` passes.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 5.3_
    - Dependencies: 1.1

- [x] 2. Repair prompt builder (`repair-prompt.ts`)
  - [x] 2.1 Implement `packages/core/src/repair-prompt.ts`
    - Export `REPAIR_PROMPT_VERSION = "repair-prompt/v1"`, `RepairPromptInput`, and pure `buildRepairPrompt(input)`.
    - Trusted instruction block first (fixed text, same drafting contract as `buildDraftPrompt` plus repair framing and attempts remaining), then untrusted blocks (feedback lines, numbered sample lines) inside fixed fence markers. Sanitise every embedded string: replace fence markers, backticks, and newlines with spaces; strip NUL.
    - Do not change `onboarding-prompt.ts` or `DRAFT_PROMPT_VERSION` (recorded `promptHash` values must stay valid). Reuse `promptHash` from the existing module.
    - Files: `packages/core/src/repair-prompt.ts`
    - Acceptance: `npm run typecheck` passes.
    - _Requirements: 10.1, 10.2, 10.4_
    - Dependencies: 1.1

  - [x] 2.2 Tests for the prompt builder
    - **Property 8: Untrusted content cannot escape the prompt fences**: with generated strings containing fence markers, backticks, ```json fences, newlines, NUL, and "ignore previous instructions", the prompt contains exactly one opening and one closing fence per untrusted block, the trusted block precedes them, and no generated string appears outside a fence.
    - **Property 6 (prompt part)**: identical input gives byte-identical prompt and equal `promptHash`.
    - Example test: `REPAIR_PROMPT_VERSION` and the existing `DRAFT_PROMPT_VERSION` prompt hash for a known input are unchanged.
    - Files: `packages/core/src/__tests__/repair-prompt.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-prompt.test.ts` passes.
    - _Requirements: 10.1, 10.2, 10.4, 11.2_
    - Dependencies: 2.1

- [x] 3. Repair session, creation side (`repair-session.ts`, part 1)
  - [x] 3.1 Define types, eligibility, and session creation
    - In `packages/core/src/repair-session.ts` export `RepairStatus`, `RepairFailureReason`, `RepairAttemptRecord`, `RepairSession`, `RepairEvent`, `RepairError`, `DEFAULT_MAX_ATTEMPTS = 3`, `HARD_MAX_ATTEMPTS = 5`.
    - `checkRepairEligibility(record, validation)`: ok only if status is `draft` or `validation-failed`, validation exists and failed, `validation.ruleContentHash === record.contentHash`, and no `approvalRecord`; returns `{ ok, reasons }`.
    - `createRepairSession(record, failedValidation, now, maxAttempts = 3)`: throws `RepairError` (with the reason list) if ineligible, or if `maxAttempts` is not an integer in 1..5. `sessionId` = `"repair-" + sha256Hex(ruleContentHash + "|" + startedAt).slice(0, 12)`. Initial status `awaiting-repair`, counters 0. No `Date.now()`; `now` is an input.
    - Imports no `node:*` modules and does not reference `approve`/`active` transitions.
    - Files: `packages/core/src/repair-session.ts`
    - Acceptance: `npm run typecheck` passes.
    - _Requirements: 1.1, 1.2, 1.4, 4.1, 4.2, 11.1_
    - Dependencies: none

  - [x] 3.2 Tests for eligibility and creation
    - **Property 1: Eligibility is exactly the predicate** (generated records over status, hash match, approval presence; ok iff predicate; `createRepairSession` throws otherwise and the input record is unchanged).
    - **Property 5 (creation side)**: `maxAttempts` 1..5 accepted, default 3; 0, 6, negatives, and non-integers throw.
    - Unit matrix: every `RuleStatus` against hash match and approval; adversarial #5 (an `active` record throws, record unchanged).
    - Files: `packages/core/src/__tests__/repair-session.create.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-session.create.test.ts` passes.
    - _Requirements: 1.1, 1.2, 4.1, 4.2_
    - Dependencies: 3.1

- [x] 4. Repair session, transitions (`repair-session.ts`, part 2)
  - [x] 4.1 Implement `applyRepairEvent`
    - Implement the design's transition table exactly. Returns a new session each call; illegal transitions throw `RepairError` and mutate nothing; terminal states (`gate-passed`, `exhausted`, `stalled`, `cancelled`) absorb no events.
    - `provider-invoked` is refused when `attemptsUsed >= maxAttempts`; otherwise increments `attemptsUsed` and, only if `live: true`, `liveCallCount`.
    - Single failure rule for `provider-failed`, `gate-not-run`, and `gate-completed(passed=false)`: append an attempt record, then (1) `attemptsUsed >= maxAttempts` gives `exhausted`; (2) else same `(feedbackHash, failureReason)` as the previous attempt gives `stalled`; (3) else `awaiting-repair`. `gate-completed(passed=true)` gives `gate-passed`.
    - Attempt records hold hashes, lengths, ids, and reason codes only. `errorExcerpt` is truncated to 500 chars. No prompt text, response text, or report content is stored.
    - Files: `packages/core/src/repair-session.ts`
    - Acceptance: `npm run typecheck` passes; `npx vitest run packages/core/src/__tests__/repair-session.create.test.ts` still passes.
    - _Requirements: 4.1, 4.3, 4.4, 7.1, 7.2, 7.3, 7.4, 7.5, 7.7, 8.1, 8.2, 9.1, 9.2, 11.1, 11.3_
    - Dependencies: 3.1

  - [x] 4.2 Implement `repairSummary(session)`
    - Pure text render for the CLI/UI: per attempt (number of max, short prompt hash, model, `live`/`recorded` label, gate outcome with failing case ids, failure reason), live call count shown separately from "report processing AI calls: 0", terminal state line.
    - `exhausted`, `stalled`, `cancelled`: state that human intervention (hand editing or abandonment) is required. `gate-passed`: "validated draft awaiting named human approval"; never use "repaired" as a synonym for validated, approved, trusted, or safe. A session with `liveCallCount === 0` is labelled fully replayed.
    - Files: `packages/core/src/repair-session.ts`
    - Acceptance: `npm run typecheck` passes.
    - _Requirements: 8.3, 9.3, 9.4, 12.1, 12.2, 12.3, 12.4_
    - Dependencies: 4.1

  - [x] 4.3 Tests: no approval path, failures never reach pass, failed draft untouched
    - **Property 2: Failed repair leaves the failed draft untouched** (record is referentially identical after any event sequence lacking `gate-completed(passed=true)`).
    - **Property 4: The repair loop cannot approve or activate** (`gate-passed` only via `gate-completed(passed=true)`; terminal status always in the four allowed values).
    - **N1**: sequences ending in `provider-failed`, `gate-not-run(malformed-output)`, `gate-not-run(malformed-feedback)`, or `gate-completed(passed=false)` never yield `gate-passed`; one example per failure kind.
    - **N2**: extends the lifecycle checks: `modify()` on `approved` and `active` records clears `approvalRecord`, changes `contentHash`, returns `draft`, and leaves the original record value unchanged. Put this in the new file; do not edit `rule-lifecycle.test.ts`.
    - Files: `packages/core/src/__tests__/repair-session.safety.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-session.safety.test.ts` passes.
    - _Requirements: 1.4, 6.2, 7.1, 7.2, 7.3, 7.5, 7.7_
    - Dependencies: 4.1

  - [x] 4.4 Tests: limits, determinism, live-call accounting, stall rule
    - **Property 5**: applied `provider-invoked` count never exceeds `maxAttempts`; `exhausted` is entered on the attempt that consumes the last one; further `provider-invoked` throws.
    - **Property 6**: `applyRepairEvent` is pure (same inputs, deep-equal outputs; input session not mutated, checked with a deep-frozen input).
    - **Property 9**: `liveCallCount` equals the count of `provider-invoked` events with `live: true`.
    - **Property 10**: two consecutive attempts with equal `(feedbackHash, failureReason)` give `stalled`; no further `provider-invoked` accepted.
    - Full transition-table unit test: every (status, event type) pair, legal and illegal.
    - Files: `packages/core/src/__tests__/repair-session.transitions.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-session.transitions.test.ts` passes.
    - _Requirements: 4.1, 4.3, 4.4, 7.4, 9.1, 9.2, 11.2_
    - Dependencies: 4.1

  - [x] 4.5 Tests: attempt records and feedback freshness; repairSummary copy
    - **Property 11**: records are well-formed, in order, with nulls exactly where data was absent; JSON of the session contains none of the unique sentinel strings placed in prompts, responses, and report content; `errorExcerpt` is at most 500 chars.
    - **Property 12**: for gate-failed attempts, the recorded `feedbackHash` matches the hash supplied for the latest failed run.
    - Copy tests for `repairSummary`: human-intervention wording on `exhausted`/`stalled`/`cancelled`; "awaiting human approval" on `gate-passed`; forbidden-words check ("trusted", "safe", "approved" used as a description of a repaired rule); fully-replayed label when `liveCallCount === 0`.
    - Files: `packages/core/src/__tests__/repair-session.records.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-session.records.test.ts` passes.
    - _Requirements: 5.3, 8.1, 8.2, 8.3, 9.4, 12.1, 12.2, 12.3_
    - Dependencies: 4.2

- [x] 5. Rule change summary (`repair-change.ts`)
  - [x] 5.1 Implement `summarizeRuleChange(before, after)`
    - Pure function in `packages/core/src/repair-change.ts` returning `readonly string[]`: lists classification patterns added, removed, or changed, by classification index, in deterministic order; empty array for identical rules. Compares `lineClassifications` (kind, `lineMatchExpression`, and value/extract expressions); other rule fields differences are reported by field name.
    - Files: `packages/core/src/repair-change.ts`
    - Acceptance: `npm run typecheck` passes.
    - _Requirements: 3.4, 6.3, 12.1_
    - Dependencies: none

  - [x] 5.2 Unit tests (N4)
    - Identical rules give `[]`; changed, added, and removed patterns are listed by index; output is deterministic across calls; inputs are not mutated. Use `loosenOnePattern` output (from `packages/app/src/frontend/rule-edits.ts`) or a `structuredClone` edit of the fixture rule.
    - Files: `packages/core/src/__tests__/repair-change.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-change.test.ts` passes.
    - _Requirements: 12.1_
    - Dependencies: 5.1

- [x] 6. Core exports and structural guards
  - [x] 6.1 Export the new modules from `packages/core/src/index.ts`
    - Add additive `export *` / named exports for `repair-feedback`, `repair-prompt`, `repair-session`, `repair-change`. Do not reorder or alter existing exports.
    - Files: `packages/core/src/index.ts`
    - Acceptance: `npm run typecheck` passes; `npm test` stays green.
    - _Requirements: 11.4, 13.3_
    - Dependencies: 1.1, 2.1, 4.2, 5.1

  - [x] 6.2 Structural test: core repair modules are pure
    - Test reads `repair-feedback.ts`, `repair-prompt.ts`, `repair-session.ts`, `repair-change.ts` and asserts: no `node:` or bare Node builtin imports, no `process.`/`Date.now`/`performance.now`/`Math.random` use, and (for the session module) no import of or call to `approve`. Assert the `ProcessingResult.aiCallCount` type is still the literal `0` via a compile-time assignment check.
    - Files: `packages/core/src/__tests__/repair-structure.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-structure.test.ts` passes.
    - _Requirements: 6.2, 9.3, 11.1, 11.3, 11.4_
    - Dependencies: 6.1

  - [x] 6.3 Untouched-files guard (N3)
    - Test that runs `git diff --name-only <base>` (base = the commit recorded in a constant in the test, set to the commit this feature started from; test is skipped with a clear message if `git` is unavailable) and fails if `packages/core/src/engine.ts`, `validation-gate.ts`, `rule-lifecycle.ts`, `rule-proposal.ts`, or `onboarding-prompt.ts` appear. Also assert the current `DRAFT_PROMPT_VERSION` value is unchanged.
    - Record the base commit in the test file header. If the guard cannot be made reliable in vitest, fall back to a documented command in Checkpoint 7 (`git diff --stat <base> -- <files>` must be empty) and say so in the task result.
    - Files: `packages/core/src/__tests__/repair-untouched.test.ts`
    - Acceptance: `npx vitest run packages/core/src/__tests__/repair-untouched.test.ts` passes.
    - _Requirements: 13.1, 13.2, 13.3_
    - Dependencies: 6.1

- [x] 7. Checkpoint A: pure core complete
  - Run `npm run typecheck` and `npm test`; all pre-existing tests plus the new core tests pass, count not lower than the ~191 baseline plus new tests.
  - Run the `core-safety-regression` hook (see `docs/KIRO_HOOKS.md` for how it runs) and confirm it reports clean.
  - Run `git diff --stat <base> -- packages/core/src/engine.ts packages/core/src/validation-gate.ts packages/core/src/rule-lifecycle.ts packages/core/src/rule-proposal.ts packages/core/src/onboarding-prompt.ts`; output must be empty.
  - Ensure all tests pass, ask the user if questions arise.
  - Dependencies: 1.2, 1.3, 2.2, 3.2, 4.3, 4.4, 4.5, 5.2, 6.2, 6.3

- [x] 8. Broken seed draft fixture (a genuine failing input)
  - Add `packages/app/src/frontend/demo/repair-seeds.ts` exporting `buildBrokenSeed(layoutId)`: take the shipped, gate-passing rule from the existing recording (`demo/recordings/<layout>-attempt1.json`, parsed with `parseRuleProposal`), apply the existing `loosenOnePattern` from `rule-edits.ts` unchanged, and return `{ rule, loosenedIndex, before, after }`. Do not edit any shipped rule, recording, or `rule-edits.ts`. Label the seed as an operator-made loosening, not an AI draft, in comments and returned metadata.
  - Also export `buildGateInput(layoutId)` that builds the same `GateInput` the onboarding flow uses (`LAYOUT_SAMPLES` sample lines, other-layout samples, deterministic `ranAt`); reuse an existing helper if one is already exported from `demo/` or `jobs.ts`, otherwise factor nothing out of existing code and write it here.
  - Test (`packages/app/src/frontend/__tests__/repair-seeds.test.ts`): for every layout, the shipped rule passes the complete gate; the broken seed fails it with at least one failing case; the shipped rule and recordings are byte-identical before and after (read, call, compare); the feedback serializer returns at least one item for the broken seed's failing run.
  - Files: `packages/app/src/frontend/demo/repair-seeds.ts`, `packages/app/src/frontend/__tests__/repair-seeds.test.ts`
  - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-seeds.test.ts` passes; `npm run typecheck` passes.
  - If a layout's loosened rule is not caught by the gate, stop and report it to the user as a gate finding. Do not adjust the gate.
  - _Requirements: 1.1, 5.1, 13.1, 13.2_
  - Dependencies: 7

- [x] 9. Repair orchestrator (`scripts/repair-draft.ts`)
  - [x] 9.1 Implement the testable orchestration function
    - Export `runRepair(options, deps)` from `scripts/repair-draft.ts`, with `deps` providing `invokeProvider(prompt): { ok: true, text, model, live } | { ok: false, errorText }`, `now()`, `isCancelled()`, and `writeFile(path, text)`. The default CLI wiring (task 9.2) supplies real implementations; tests supply fakes. `runRepair` itself does no env or filesystem access beyond `deps`.
    - Flow: build the initial failed draft (from the broken seed or `--from-recording`), run the complete gate with `buildGateInput`; if it passes, return "nothing to repair"; else `recordValidation` to `validation-failed`, then `createRepairSession`. Per attempt: `serializeGateFeedback` (catch `FeedbackTooLargeError` as `gate-not-run(malformed-feedback)`), `buildRepairPrompt`, emit `provider-invoked` before the call, `invokeProvider`, on failure `provider-failed` (excerpt at most 500 chars, partial output never parsed), else `parseRuleProposal` unchanged (failure gives `gate-not-run(malformed-output)` with parser errors), else the complete `runValidationGate` with the same `GateInput` (no case filtering), emit `gate-completed`. Only on a pass call `modify(record, rule, now, "AI repair attempt N")` and `recordValidation`, and set `ProposalSource` kind `live-ai` or `recorded-ai` (from the `live` flag) with model and prompt hash. The failure path never touches the record.
    - The `live` flag comes only from the provider result: the `claude` provider and any real invocation report `true`; the mock seam and replay report `false`. Never hard-code `true`.
    - Cancellation: check `isCancelled()` between steps and apply `cancel`.
    - Return `{ session, record, recordings, sessionFile, summaryText }`; `summaryText` = `repairSummary` plus the `summarizeRuleChange` lines plus, on pass, the human-approval next step (named human approval required; nothing is approved).
    - Files: `scripts/repair-draft.ts`
    - Acceptance: `npm run typecheck` passes; covered by task 10 tests.
    - _Requirements: 1.3, 3.1, 3.2, 3.4, 4.4, 5.1, 5.2, 5.4, 7.1, 7.2, 7.3, 7.5, 9.1, 9.2_
    - Dependencies: 7, 8

  - [x] 9.2 CLI entry, provider wiring, and atomic writes
    - Main guard (runs only when executed directly). Usage: `node scripts/repair-draft.ts <layout> [--from-recording <file>] [--max-attempts N] [--mock-provider <executable-or-json-file>] [--record]`.
    - Live provider follows `scripts/record-drafts.ts`: `execFileSync("claude", ["-p", "--model", MODEL, "--output-format", "json", "--tools", ""], { input, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 })`, no API keys; model from `REPAIR_MODEL` env (default as in `record-drafts.ts`), read in this script only. Non-zero exit, `is_error`, or empty `result` map to a provider failure.
    - `--mock-provider` runs an executable or reads canned responses and reports `live: false`.
    - SIGINT sets the cancel flag. Output files are written only at session end, one `writeFileSync` per file: `packages/app/src/frontend/demo/recordings/<layout>-repair<n>.json` per attempt that reached the provider (recording schema per the design: existing `DraftRecording` fields plus `promptVersion`, `repair.feedbackHash`, `responseSha256`, `responseLength`) and `<layout>-repair-session.json`. Recordings are written only for `--record`; a mock run writes nothing unless given an explicit `--out-dir` (so tests and trial runs never pollute `demo/recordings/`).
    - Print `summaryText`. Exit codes: 0 pass, 1 exhausted/stalled/cancelled, 2 ineligible or usage error.
    - Files: `scripts/repair-draft.ts`
    - Acceptance: `npm run build -w packages/core && node scripts/repair-draft.ts` prints usage and exits 2; `npm run typecheck` passes.
    - _Requirements: 3.1, 7.5, 7.6, 8.1, 8.2, 9.1, 9.2, 12.1, 12.2, 12.3_
    - Dependencies: 9.1

- [x] 10. Integration tests with the mock provider
  - [x] 10.1 Pass path, exhaustion, and stall
    - Test file imports `runRepair` from the script and drives it with fake deps. Cases: failing seed then a response that is the shipped gate-passing rule gives `gate-passed`, record status `validated`, fresh hash, no `approvalRecord`, `liveCallCount` 0 for the mock; a provider that returns the same bad rule 3 times gives `exhausted` after exactly 3 provider calls; identical consecutive failures give `stalled`; `--max-attempts 6` is rejected.
    - Assert the session records and the written recordings contain no prompt, response, or report text beyond the declared hash/length fields.
    - Files: `packages/app/src/frontend/__tests__/repair-loop.test.ts`
    - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-loop.test.ts` passes.
    - _Requirements: 1.3, 4.1, 4.3, 5.4, 7.4, 8.1, 8.2, 9.2_
    - Dependencies: 9.1

  - [x] 10.2 Provider failure and malformed output
    - Provider shapes: non-zero exit text, empty result, thrown error, 600-char error text (excerpt truncated to 500), oversized (60 KB) response, non-JSON, ```json-fenced garbage. Each is recorded as `provider-failure` or `malformed-output`, the gate is not run, partial output is never parsed, and the record is unchanged.
    - Adversarial #2 lives here.
    - Files: `packages/app/src/frontend/__tests__/repair-failures.test.ts`
    - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-failures.test.ts` passes.
    - _Requirements: 3.1, 3.3, 7.1, 7.2_
    - Dependencies: 9.1

  - [x] 10.3 Complete-gate re-execution and adversarial regressions
    - **Adversarial #3**: a response that fixes the originally failing case but loosens a different pattern is recorded `gate-failed`, with failing case ids from a fresh run id, proving no case filtering. Also assert the gate input and case count of the repair run equal those of a first-draft run (full case set including BL-06 and BL-08).
    - **Adversarial #1**: a response containing a valid-looking rule plus `{"status":"approved","gatePassed":true}` extras and instruction prose: outcome is determined only by the gate; the record never reaches `approved`/`active`.
    - **Adversarial #4**: a proposal with a backreference or lookaround pattern fails at parse, never reaches the gate.
    - **Adversarial #5**: `runRepair` on an `active` or `approved` record throws `RepairError` before any provider call, and the record is unchanged.
    - Each test must fail if the corresponding behaviour is removed (verify once by temporarily disabling the check locally, then restore; do not commit the disabled version).
    - Files: `packages/app/src/frontend/__tests__/repair-adversarial.test.ts`
    - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-adversarial.test.ts` passes.
    - _Requirements: 1.2, 3.2, 3.3, 5.1, 5.2, 5.3, 6.2, 7.7_
    - Dependencies: 9.1

  - [x] 10.4 SIGINT cancellation and persistence failure
    - `isCancelled()` flipping mid-loop gives `cancelled`, no further provider calls, no recordings written, record unchanged. A `writeFile` that throws surfaces the error and leaves no partially written file (fake fs records whole-file writes only).
    - Files: `packages/app/src/frontend/__tests__/repair-cancel.test.ts`
    - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-cancel.test.ts` passes.
    - _Requirements: 7.5, 7.6_
    - Dependencies: 9.1

  - [x] 10.5 Replay equivalence and live-flag honesty
    - Run a loop with a mock provider (live false), write the recordings, then replay from those recordings: attempt records are identical in order and content apart from the declared fields, `liveCallCount` stays 0, and `repairSummary` labels the session fully replayed. A test using a fake provider that reports `live: true` increments the counter by exactly one per invocation.
    - Spawn-level smoke test: `node scripts/repair-draft.ts <layout> --mock-provider <fixture> --out-dir <tmpdir>` exits with the documented code and prints a summary containing "awaiting human approval" on pass; `process.exitCode` for exhausted is 1.
    - Files: `packages/app/src/frontend/__tests__/repair-replay.test.ts`, a fixture executable under `packages/app/src/frontend/__tests__/fixtures/` if needed
    - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-replay.test.ts` passes.
    - _Requirements: 8.4, 9.1, 9.2, 9.4, 12.4_
    - Dependencies: 9.2, 10.1

- [x] 11. Checkpoint B: CLI verified with the mock provider
  - Run `npm run typecheck` and `npm test`; full suite green, including the evaluation test (adversarial evaluation: 0 accepts, benign all accepted).
  - Run `node scripts/repair-draft.ts cbc --mock-provider <pass-fixture> --out-dir <tmpdir>` and `... <fail-fixture> ...` by hand; confirm exit codes 0 and 1 and the printed summary wording. Confirm `git status` shows no new files under `demo/recordings/` from these runs.
  - Ensure all tests pass, ask the user if questions arise.
  - Dependencies: 10.1, 10.2, 10.3, 10.4, 10.5

- [x] 12. LIVE run against the broken seed (REQUIRES USER/ENV)
  - **Requires the `claude` CLI authenticated in the user's terminal or Kiro environment.** If it is not available, do not attempt a workaround: mark the spec complete-with-external-dependency, leave this task open, and tell the user. Never fabricate, hand-write, or edit a recording or session file.
  - Run `npm run build -w packages/core && node scripts/repair-draft.ts cbc --record` (use the layout whose broken seed task 8 shows failing the gate). Keep the default 3-attempt bound.
  - Commit the generated `demo/recordings/<layout>-repair<n>.json` and `<layout>-repair-session.json` unedited, whatever the outcome (pass, exhausted, stalled, provider failure). Confirm `liveCallCount` in the session matches the number of real invocations.
  - Write a short factual note (in `docs/EVALUATION.md` under a clearly labelled "Repair loop live run" heading) with model, date, attempts, outcome, and limits: one run, synthetic data, gate pass is necessary and not sufficient, the broken seed is an operator edit. Include failures honestly.
  - Acceptance: session JSON exists and its `status` is a valid terminal status; `npx vitest run packages/app/src/frontend/__tests__/repair-replay.test.ts` and `npm test` still pass with the new files present; `git diff` shows no edits to existing recordings.
  - _Requirements: 3.4, 8.1, 8.2, 9.1, 9.3, 12.1, 12.4_
  - Dependencies: 11

- [x] 13. Documentation and status updates
  - `docs/DECISIONS.md`: entries for (a) mutation-fragment exposure in feedback sent to the model (accepted, pre-existing in the draft prompt), (b) separate `repair-prompt/v1` instead of changing the draft prompt (protects recorded hashes), (c) stall rule made a fixed rule rather than optional, (d) `summarizeRuleChange` in its own file, (e) tests required rather than optional per repo definition of done.
  - `docs/EXECUTION_TRACKER.md`: add task-by-task status for this spec, with task 12 marked open or done depending on what actually happened.
  - `PRIOR_WORK.md`: add a development log entry that states plainly which parts Kiro produced and which (if any) Claude Code produced for this feature, and that the live run used the user's `claude` CLI if it happened. Do not attribute one tool's work to the other.
  - `README.md` "How it was built": describe the repair loop and its limits; any numbers must match a reproducible run (test counts from `npm test`, live-run facts from the committed session file). State clearly if no live run exists.
  - `docs/USER_ACTIONS_REQUIRED.md`: add the live-run step (task 12) if still open. `docs/KIRO_RESUMPTION_PLAN.md`: update status. `docs/WINNING_PLAYBOOK.md`: update gap G7 status to match reality.
  - Do not touch `docs/KIRO_HOOKS.md`. Keep UI copy and README claims consistent with behaviour (the honesty copy tests must still pass).
  - Acceptance: `npm test` passes (honesty copy tests included); `grep -n "repair" docs/DECISIONS.md docs/EXECUTION_TRACKER.md PRIOR_WORK.md README.md` shows the new entries.
  - _Requirements: 9.3, 12.5, 13.4_
  - Dependencies: 11, 12

- [ ]* 14. OPTIONAL (first to cut): read-only replay panel in the Teach view
  - [ ]* 14.1 Implement `demo/repair-sessions.ts` and the panel
    - `packages/app/src/frontend/demo/repair-sessions.ts` imports the committed `<layout>-repair-session.json` files (if none exist, exports an empty list and the panel renders nothing). A compact panel in the Teach view lists attempts using the same text as `repairSummary`, shows "recorded <capturedAt>", the live call count beside (never merged with) "report processing AI calls: 0", the terminal state, and "awaiting human approval" wording on pass. It makes no model calls, has no approve control of its own, and does not alter the existing approval flow.
    - Files: `packages/app/src/frontend/demo/repair-sessions.ts`, `packages/app/src/frontend/components/RepairSession.tsx`, the Teach view file that hosts it
    - Acceptance: `npm run typecheck` passes; `npm run build -w packages/app` succeeds.
    - _Requirements: 6.3, 9.2, 9.3, 9.4, 12.1, 12.2, 12.3, 12.4_
    - Dependencies: 11

  - [ ]* 14.2 Honesty copy tests for the panel
    - Extend the pattern in `copy.test.ts` in a new file: panel copy never uses "repaired" as a synonym for trusted/approved/safe/validated, never claims live AI for a session with `liveCallCount === 0`, shows the recorded label, and keeps `aiCallCount: 0` separate. Existing `copy.test.ts` must pass unchanged.
    - Files: `packages/app/src/frontend/__tests__/repair-copy.test.ts`
    - Acceptance: `npx vitest run packages/app/src/frontend/__tests__/repair-copy.test.ts packages/app/src/frontend/__tests__/copy.test.ts` passes.
    - _Requirements: 12.3, 12.4, 12.5_
    - Dependencies: 14.1

- [-] 15. Final checkpoint: fresh-build verification and self-critique
  - From a clean state run `npm run release-check` (typecheck, full tests, build, `npm audit --audit-level=high`) and `npm run evaluate`; adversarial evaluation must still report 0 accepted unsafe variants and all benign accepted. Record the actual test count in `docs/EXECUTION_TRACKER.md`.
  - Confirm `git diff --stat <base> -- packages/core/src/engine.ts packages/core/src/validation-gate.ts packages/core/src/rule-lifecycle.ts packages/core/src/rule-proposal.ts packages/core/src/onboarding-prompt.ts` is empty and no existing recording or `demo-rules.json` changed.
  - Self-critique checklist, answered in the final report:
    - Is there any code path from a repair outcome to `approved` or `active` other than `approve()` with a typed name?
    - Does every repaired proposal go through the complete gate, with the case set unchanged?
    - Can attempts exceed 5 by any caller?
    - Is `live` ever true for a mock or replay, or false for a real call?
    - Do attempt records or recordings leak raw report text, prompts beyond the recorded prompt field, or credentials?
    - Do README, UI copy, and `docs/EVALUATION.md` claim anything the committed session file does not support?
    - Is task 12 honestly open, or done with a real committed recording?
  - Ensure all tests pass, ask the user if questions arise.
  - Dependencies: 13, 14.2

## Notes

- Tasks marked with `*` are optional. Only the replay panel (task 14) is optional; safety tests are required by the repo's definition of done.
- Task 12 needs the user's authenticated `claude` CLI. If unavailable, the spec is complete-with-external-dependency and task 12 stays open. Recordings are never fabricated.
- Mock and replay runs always report `live: false`; only a real provider invocation counts toward `liveCallCount`.
- Properties map to tasks: P1 (3.2), P2/P4/N1/N2 (4.3), P5 (3.2, 4.4), P6 (1.3, 2.2, 4.4), P7 (1.3), P8 (2.2), P9 (4.4), P10 (4.4), P11/P12 (4.5, 1.3), N3 (6.3), N4 (5.2), adversarial #1–#5 (10.2, 10.3).
- Do not run long-running watchers; use `vitest run`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3.1", "5.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1", "3.2", "4.1", "5.2"] },
    { "id": 2, "tasks": ["2.2", "4.2", "4.3", "4.4"] },
    { "id": 3, "tasks": ["4.5", "6.1"] },
    { "id": 4, "tasks": ["6.2", "6.3"] },
    { "id": 5, "tasks": ["7"] },
    { "id": 6, "tasks": ["8"] },
    { "id": 7, "tasks": ["9.1"] },
    { "id": 8, "tasks": ["9.2", "10.1", "10.2", "10.3", "10.4"] },
    { "id": 9, "tasks": ["10.5"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12", "14.1"] },
    { "id": 12, "tasks": ["13", "14.2"] },
    { "id": 13, "tasks": ["15"] }
  ]
}
```
