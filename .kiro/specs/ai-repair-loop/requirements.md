# Requirements Document

## Introduction

Spoolgeist is a working Kiroween 2026 submission: an AI drafts a declarative extraction rule **once** per unknown print layout, the rule must survive an adversarial validation gate and named human approval bound to its exact content hash, and after approval every report of that layout is processed deterministically with zero AI calls.

Today, when an AI-drafted rule fails the validation gate, the only exits are to give up or to have a human hand-edit the rule. This feature specifies a **bounded AI repair loop**: the system derives structured, machine-readable feedback from the actual failing validation cases, sends it back to the model, receives a corrected proposal, and challenges that proposal through the **complete** validation gate again. The loop is bounded (default 3 attempts), every model response is untrusted, and no amount of repair can substitute for human approval. The AI must never be able to approve its own rule.

This document specifies only the repair loop (R1–R13). The model invocation runs in a Node CLI orchestrator outside `packages/core`; the core gains only pure, deterministic state-machine, feedback-serialization, and limit-checking code. The browser demo stays replay-only.

## Glossary

- **Spoolgeist**: The application specified by this document and its predecessor spec (`golden-path-application`).
- **Repair**: The process of producing a corrected Rule Proposal from a failed draft by feeding Structured Gate Feedback to the AI Provider.
- **Failed Draft**: A rule record in status `validation-failed` (or `draft` with a recorded failed gate run) that has never been approved.
- **Rule Proposal**: An Extraction Rule drafted or repaired by the AI Provider, always untrusted material until validated and approved.
- **Structured Gate Feedback**: A bounded, machine-readable summary of the failing ValidationCases of a gate run, produced by the Feedback Serializer.
- **Feedback Serializer**: A pure core function that converts a `ValidationResult`'s failing cases into Structured Gate Feedback without raw report content.
- **Repair Attempt**: One full cycle: feedback serialization → repair prompt construction → AI Provider invocation (live) or replay of a recorded response → proposal parsing → complete gate re-execution.
- **Attempt Record**: The audit entry written for one Repair Attempt.
- **AI Provider**: The external LLM service, invoked only by the Repair Orchestrator through the `claude` CLI in print mode, never by core, the browser, or the listener.
- **Repair Orchestrator**: The Node CLI script (outside core) that performs live repair runs and records/ replays them; follows the pattern of `scripts/record-drafts.ts`.
- **Repair Prompt**: The versioned, hashed prompt sent to the AI Provider for a repair attempt; extends `buildDraftPrompt`'s existing `gateFeedback` channel.
- **Trusted Instructions**: The fixed instruction section of the Repair Prompt, authored by Spoolgeist, which untrusted content can never override.
- **Repair State Machine**: The pure core function mapping (repair state, event) → (repair state, recorded events), deterministic for identical inputs.
- **Live Run**: A Repair Attempt whose model response is produced by a real AI Provider invocation at run time.
- **Replay**: Presentation of a recorded model response, labelled as recorded, never counted as a live AI call.
- **Validation Gate**: The existing adversarial gate (`validation-gate.ts`); a repaired proposal must pass it completely before approval becomes possible.

## Requirements

### Requirement 1: Repair Eligibility

**User Story:** As a safety reviewer, I want repair to be possible only for unapproved failed drafts, so that no approved, active, or revoked rule is ever modified by an AI loop.

#### Acceptance Criteria

1. WHEN repair is requested for a rule record, THE Repair State Machine SHALL admit the request only if the record's status is `validation-failed` or `draft`, the record has a recorded failed gate run, and the record carries no `approvalRecord`.
2. IF repair is requested for a rule record with status `approved`, `active`, `revoked`, or `invalidated`, THEN THE Repair State Machine SHALL reject the request with a descriptive error and SHALL change nothing.
3. WHEN a Repair Attempt produces a parsed proposal, THE Repair Orchestrator SHALL register it as a new or modified draft with a freshly computed content hash, empty approval evidence, and status `draft`, so the repaired rule never inherits validation evidence or approval from any earlier version.
4. THE Repair State Machine SHALL permit at most one active repair session per rule record at a time, and a cancelled or exhausted session SHALL leave the original failed draft intact and untouched.

### Requirement 2: Structured Gate Feedback

**User Story:** As the AI Provider consumer, I want machine-readable feedback derived from the actual failing cases, so that the model can correct the rule without receiving unnecessary report content.

#### Acceptance Criteria

1. WHEN a gate run has failed, THE Feedback Serializer SHALL produce one feedback item per failing `ValidationCase`, containing at minimum: case id, case label, attack category (baseline or layout-specific, plus the correctness property id), expected state, observed state, failure detail, and the implicated rule component when determinable.
2. WHEN a failing case's id or detail identifies a specific classification (for example `LS-<measurementId>-unit` implicates that measurement's line classification), THE Feedback Serializer SHALL record that component reference in the feedback item; WHEN no component is determinable, THE Feedback Serializer SHALL omit the field rather than guess.
3. THE Feedback Serializer SHALL exclude raw `reportContent`, full `observedResult` payloads, and any synthetic report lines from the feedback items, except for the minimal offending-line fragments already present in the case label or failure detail.
4. THE Feedback Serializer SHALL bound total feedback size (at most 4096 characters) and SHALL include the failing case count and the total case count of the run.
5. WHEN the same `ValidationResult` is serialized twice, THE Feedback Serializer SHALL produce byte-identical output.

### Requirement 3: Untrusted Repair Output

**User Story:** As a safety reviewer, I want every repair response treated as untrusted proposal material, so that a model cannot smuggle a rule past the existing safety boundary.

#### Acceptance Criteria

1. WHEN a repair response arrives, THE Repair Orchestrator SHALL pass it through the existing proposal parser (`parseRuleProposal`) unchanged, and a malformed or invalid response SHALL be recorded as a failed attempt with its parse errors, without touching the gate or any rule record.
2. IF the response's own text claims validity, gate passage, or approval (including self-describing metadata such as a status field), THEN THE Repair Orchestrator SHALL ignore those claims, and only a fresh `runValidationGate` result SHALL determine gate passage.
3. IF a repaired proposal contains an invalid or unsafe expression, THEN the attempt SHALL fail at parsing or gate evaluation and SHALL never reach the approval path.
4. THE repaired draft's `ProposalSource` SHALL record kind `live-ai` or `recorded-ai` with model id and prompt hash, exactly as onboarding drafts do.

### Requirement 4: Bounded Attempts

**User Story:** As an operator, I want a firm, visible limit on repair attempts, so that no hidden retries or infinite loops can occur.

#### Acceptance Criteria

1. THE Repair State Machine SHALL allow at most `maxAttempts` repair attempts per failed draft, with a default of 3.
2. WHEN a repair session is configured with `maxAttempts` greater than 5, THE Repair State Machine SHALL reject the configuration (hard maximum 5).
3. WHEN the attempt counter reaches `maxAttempts` without a full gate pass, THE Repair State Machine SHALL terminate the session in state `exhausted`, SHALL request no further AI Provider calls, and SHALL surface human intervention guidance.
4. THE Repair State Machine SHALL increment the attempt counter exactly once per real AI Provider invocation, and retries internal to the provider client SHALL NOT create additional counted attempts unless they are separate invocations.

### Requirement 5: Complete Gate Re-execution

**User Story:** As a safety reviewer, I want every repaired proposal to face the full validation gate, so that a repair cannot be tuned to pass only the previously failing cases.

#### Acceptance Criteria

1. WHEN a repaired proposal is successfully parsed, THE Repair Orchestrator SHALL execute the complete `runValidationGate` (all baseline and layout-specific cases, including BL-06 other-layout samples and BL-08 zero-AI accounting) on the onboarding sample, exactly as for a first draft.
2. THE gate run for a repaired proposal SHALL NOT skip, reduce, or specially order cases based on prior failures.
3. IF the repaired proposal fails any gate case, THEN the attempt SHALL be recorded as failed and any further attempt SHALL use feedback from the latest complete gate run only.
4. WHEN a repaired proposal passes the complete gate, THE rule record SHALL move to status `validated` with evidence bound to the new content hash, and SHALL remain ineligible for activation until the existing human approval step (Requirement 6).

### Requirement 6: Human Approval Unchanged

**User Story:** As a named approver, I want a repaired rule to require the same explicit approval as any other rule, so that the repair loop cannot self-approve.

#### Acceptance Criteria

1. WHILE a repaired rule is in status `validated`, THE Spoolgeist SHALL present the existing approval flow unchanged: a named human typing their name, bound via `canApprove`/`approve` to the rule's exact content hash and the new gate run id.
2. THE Repair Loop SHALL possess no code path that sets any rule status to `approved` or `active`; activation SHALL remain reachable only through `approve()`.
3. IF repair evidence, attempt records, or model output are presented alongside a validated repaired rule, THEN the UI SHALL display them as context, not as approval.

### Requirement 7: Failure Handling

**User Story:** As an operator, I want every failure mode of a repair attempt to have an explicit outcome, so that the system always fails closed.

#### Acceptance Criteria

1. WHEN the AI Provider invocation fails (non-zero CLI exit, provider error, timeout, or rate limit), THE Repair Orchestrator SHALL record a failed attempt with reason `provider-failure`, including the provider's error text truncated to 500 characters, and SHALL NOT parse or use any partial output.
2. IF the response cannot be parsed as a rule proposal (empty, non-JSON, oversize, or schema-invalid), THEN the attempt SHALL be recorded as `malformed-output` with the parser's error list.
3. IF the parsed proposal fails the complete gate, THEN the attempt SHALL be recorded as `gate-failed` with the feedback items for the new failures.
4. WHEN consecutive identical failures occur (same feedback hash and same failure reason twice in a row), THE Repair State Machine MAY mark the session `stalled` and stop early, directing the operator to human rule editing.
5. IF the session is cancelled by the operator, THEN the Repair Orchestrator SHALL stop without further provider calls, record state `cancelled`, and leave the failed draft unchanged.
6. IF persisting an attempt record or updated rule record fails, THEN the Repair Orchestrator SHALL report the persistence error and SHALL leave any already-persisted records consistent (the in-memory attempt is discarded rather than half-written).
7. THE Repair State Machine SHALL have no path from any failure state to `validated`, `approved`, or `active` without a complete, passing gate run plus the existing human approval.

### Requirement 8: Auditability

**User Story:** As an auditor, I want per-attempt records, so that every repair loop can be reconstructed without trusting the model.

#### Acceptance Criteria

1. WHEN a Repair Attempt completes (success or any failure), THE Repair Orchestrator SHALL persist an Attempt Record containing: attempt number, timestamp, proposal content hash, repair prompt hash, provider/model id, feedback hash, complete-gate outcome (pass/fail/not-run with reason), final session state, and failure reason.
2. THE Attempt Record SHALL NOT contain raw report content, full prompt text, full model response text, or any credentials; the response SHALL be captured as a hash with length only.
3. WHEN a session terminates, THE Repair State Machine SHALL produce a session summary listing every attempt record in order and the terminal state.
4. THE Attempt Records for a session SHALL be reproducible in ordering and content for a replayed (recorded) run, with `recorded` labelling (Requirement 9).

### Requirement 9: AI-Call Accounting

**User Story:** As a judge, I want an accurate count of real AI calls, so that replays are never misrepresented as live intelligence.

#### Acceptance Criteria

1. WHEN the AI Provider is invoked live, THE Repair Orchestrator SHALL increment the session's live call count by exactly one and record the model id and invocation timestamp.
2. WHEN a recorded response is replayed, THE Repair Orchestrator SHALL label the attempt `recorded` and SHALL NOT increment the live call count.
3. THE user-facing display SHALL show the live AI call count for a repair session separately from the deterministic `aiCallCount: 0` of report processing, and the latter SHALL remain the literal `0` type.
4. IF a session's recorded live call count is zero, THEN the UI SHALL present the session as fully replayed and SHALL NOT imply any live model intelligence.

### Requirement 10: Prompt-Injection Isolation

**User Story:** As a safety reviewer, I want the repair prompt to separate trusted instructions from untrusted content, so that report text or findings cannot override safety instructions.

#### Acceptance Criteria

1. THE Repair Prompt SHALL be a versioned, hashed prompt (following the `DRAFT_PROMPT_VERSION` pattern) whose trusted instruction section is fixed and authored by Spoolgeist.
2. WHEN report content or validation findings are embedded in the Repair Prompt, THE prompt builder SHALL place them in clearly delimited untrusted sections after the trusted instructions, and SHALL escape or fence them so they cannot close the delimiters.
3. WHEN the model response is processed, THE Repair Orchestrator SHALL treat all of it as data; instructions inside the response SHALL have no effect on control flow, attempt limits, gate execution, or approval.
4. THE prompt builder SHALL be a pure core function, and identical inputs SHALL produce byte-identical prompts.

### Requirement 11: Deterministic Core State Machine

**User Story:** As a verifier, I want the repair control logic in core to be a pure function, so that the loop's control flow is testable and replay-independent.

#### Acceptance Criteria

1. THE Repair State Machine SHALL be implemented in `packages/core` with no I/O, no network, no filesystem, no environment access, and no side effects.
2. WHEN given the same repair state and the same event, THE Repair State Machine SHALL produce the same successor state and the same recorded events (determinism property, testable with fast-check).
3. THE AI Provider invocation SHALL be modelled purely as an event supplied by the Repair Orchestrator; the core SHALL NOT invoke, await, or reference the provider.
4. THE typecheck of `packages/core` SHALL continue to pass with the core remaining import-free of Node APIs.

### Requirement 12: User-Facing Transparency

**User Story:** As an operator, I want the UI to state plainly what the repair loop did, so that "repaired" is never confused with "trusted".

#### Acceptance Criteria

1. WHEN a repair session runs, THE UI or CLI SHALL display: that the draft failed the gate, that repair was requested, the attempt number, what the model returned (summary, not raw dump), the complete-gate outcome, and the failure reason when an attempt fails.
2. WHEN the session ends without a passing repaired rule, THE UI SHALL state that human intervention (hand editing or abandonment) is required.
3. WHEN a passing repaired rule exists, THE UI SHALL display it as awaiting human approval, with wording that never implies trust, and SHALL NOT use "repaired" as a synonym for validated, approved, or safe.
4. WHEN a session is a replay, THE UI SHALL label it as recorded with the original capture time, as the onboarding recordings do.
5. THE existing honesty copy tests SHALL continue to pass, and new copy for the repair loop SHALL be covered by equivalent tests.

### Requirement 13: Existing Behaviour Intact

**User Story:** As the project owner, I want the repair loop to add a capability without changing anything that already works, so that the submission's verified behaviour is preserved.

#### Acceptance Criteria

1. THE existing onboarding flow (prompt, parsing, gate, approval) SHALL behave identically for drafts that never enter a repair loop.
2. THE deterministic engine, refusal semantics, line accounting, rule hashing, and lifecycle transitions SHALL be byte-identical in behaviour to the pre-feature implementation for all inputs not involving repair.
3. WHEN the full test suite runs, all pre-existing tests SHALL pass unchanged.
4. IF any safety contract item (safety.md) is knowingly traded off, THEN the change SHALL be recorded in `docs/DECISIONS.md`; no such trade-off is expected for this feature.

## Notes for Design

Documented interpretations, resolved from the repository's actual code:

1. **R1 "failed the gate" (I1):** The lifecycle has statuses `draft` and `validation-failed`; a draft may also hold a recorded failed run before `recordValidation` is applied. Eligibility is defined as: status in {`draft`, `validation-failed`} AND a failed `ValidationResult` whose `ruleContentHash` matches the record AND no `approvalRecord`. `createDraft`/`modify` already guarantee a repaired proposal enters as a fresh draft with a new hash; design should prefer `modify()` on the failed record (status `draft`, cleared evidence) over a parallel record, so there is one lineage.
2. **R2 "attack category" (I2):** `ValidationCase.kind` (`baseline` | `layout-specific`) plus `property` (P1–P12) is the attack category. The implicated component is parsed from case ids where the gate's own naming is deterministic (`LS-<measurementId>-*` → that measurement; `LS-line<N>-*` → the classification matched at that line, obtainable from the clean run's `lineAccountingSummary`); omitted otherwise. Size bound 4096 characters and item count bound (e.g. 20 failing cases) are concrete choices for design to confirm.
3. **R2/R10 "unnecessary report content" (I3):** `ValidationCase.reportContent` and `observedResult` are the sensitive payloads; feedback carries only ids, states, and `failureDetail` text. `INJECTED_LINE` and `APPENDED_TEXT` fragments already appear in labels and are acceptable.
4. **R4 limits (I4):** Default 3, hard maximum 5. The hard maximum is enforced inside the core state machine (not just the CLI), so no caller can configure around it. Retries internal to one `execFileSync` invocation are one attempt; a deliberate second invocation is a second attempt.
5. **R5 "complete gate" (I5):** Reuse `runValidationGate` verbatim with the same `GateInput` construction as onboarding (sample lines, other-layout samples, deterministic `ranAt`). No new gate mode, no case filtering. `BL-08` (zero AI during processing) must still pass — repair is onboarding-time AI, not processing-time.
6. **R7 stall rule (I6):** "repeated failure" is interpreted as two consecutive attempts with identical feedback hash and identical failure reason, because identical feedback means the model is not learning anything new. Early-stop is MAY, not SHALL, so design may choose to make it a fixed rule for testability.
7. **R9 (I7):** `ProcessingResult.aiCallCount` stays the literal `0` and covers report processing only. Repair-loop AI calls are accounted in the session/attempt records, a separate counter; the UI must not merge the two numbers.
8. **R10 (I8):** `buildDraftPrompt` already has a `gateFeedback: readonly string[]` channel and a `DRAFT_PROMPT_VERSION`/`promptHash` pattern. Design should extend this (a `buildRepairPrompt` or a v2 draft prompt) rather than invent a new prompt mechanism; the version and hash are recorded per attempt (R8).
9. **Live vs replay (I9):** `ProposalSource.kind` (`live-ai` | `recorded-ai`) already exists in `types.ts` and recordings already carry `capturedAt`/`promptHash`; the repair recordings should follow the same schema under `demo/recordings/` (e.g. `*-repair-attemptN.json`).
10. **Orchestrator location (I10):** The live invocation follows `scripts/record-drafts.ts`: `execFileSync("claude", ["-p", ...], { input: prompt })`, no API keys, model from `DRAFT_MODEL`-style env var read in the script only (core stays env-free). The same script supports `--record` to save the response for replay.
11. **Testing strategy (I11):** R11 determinism and R2 serializer idempotence are property tests (fast-check); R1 eligibility, R3 untrusted-output handling, R4 bounds, R5 full-gate re-execution, R7 failure taxonomy, and R12 copy are unit/integration tests. R9 and R13 are guarded by the existing suites plus targeted additions. A round-trip-style property (serialize feedback → build prompt → hash is stable) should be included for the prompt builder.
12. **Out of scope (I12):** Automatic multi-layout repair, repair of operator-drafted rules (operator drafts can still be hand-edited; repair eligibility per R1 covers AI-drafted failed drafts, and nothing here blocks extending it later), any approval automation, and any AI involvement in report processing.
