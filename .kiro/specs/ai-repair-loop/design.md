# Design Document — AI Repair Loop

## Introduction

This design specifies the bounded AI repair loop for Spoolgeist (Kiroween 2026, ~3 days to deadline). When an AI-drafted rule fails the validation gate, a Node CLI derives structured feedback from the actual failing `ValidationCase`s, sends it back to the real model through the proven `claude -p` channel, and challenges every repaired proposal through the **complete** `runValidationGate`. The loop is bounded (default 3, hard max 5), every model response is untrusted proposal material, and no amount of repair can substitute for the existing named human approval.

Everything in `packages/core` is pure and deterministic; the only new I/O lives in `scripts/repair-draft.ts`. The browser demo stays replay-only.

**Scope note (interpretation):** the design covers R1–R13 of `requirements.md` and nothing else. FHIR export, dashboards, multi-layout repair, and operator-drafted rule repair are out of scope.

---

## Overview

The repair loop adds a second way to produce a draft rule, never a second way to activate one. Pure core modules hold the state machine, feedback serializer, and prompt builder. A single Node CLI is the only code that talks to a model. Every model response is parsed by the existing untrusted parser, challenged by the complete validation gate, and, if it passes, waits for the existing named human approval.

---

## Architecture

Three new pure core modules, one CLI script, one recording format, zero changes to the engine, gate, or lifecycle:

| Piece | Location | Purity |
|---|---|---|
| `RepairSession` state machine, eligibility, attempt limits | `packages/core/src/repair-session.ts` | pure, no I/O |
| `GateFeedback` serializer | `packages/core/src/repair-feedback.ts` | pure, no I/O |
| Repair prompt builder (v1) | `packages/core/src/repair-prompt.ts` | pure, no I/O |
| Repair orchestrator / recorder | `scripts/repair-draft.ts` | Node CLI, the ONLY place the model is invoked |

The existing onboarding path (`onboarding-prompt.ts` → `parseRuleProposal` → `runValidationGate` → `canApprove`/`approve`) is reused **verbatim**; the repair loop only adds a second way to produce a *draft*.

```mermaid
flowchart TD
    subgraph CLI["scripts/repair-draft.ts (Node, only AI caller)"]
        A[load failed draft\n+ recorded ValidationResult] --> B{eligibility check\n(core)}
        B -- refused --> X1[exit: ineligible / unchanged]
        B -- admitted --> C[serializeGateFeedback\n(core, pure)]
        C --> D[buildRepairPrompt\n(core, pure)]
        D --> E["execFileSync claude -p\n(no API keys)"]
        E --> F[parseRuleProposal\n(existing untrusted parser)]
        F -- malformed --> G[record attempt:\nmalformed-output]
        F -- parsed --> H["runValidationGate\nCOMPLETE, same GateInput"]
        H -- failed --> I[record attempt:\ngate-failed]
        H -- passed --> J[record attempt + new draft\nvia modify(), status validated]
        G & I --> K{state machine:\nattempts left?\nstalled?}
        K -- attempt left, not stalled --> C
        K -- exhausted / stalled / cancelled --> X2[terminal state,\nhuman guidance printed]
        J --> L[sessions + recordings written;\nCLI prints approval next step]
    end
    subgraph CORE["packages/core (pure, deterministic)"]
        M[repair-session.ts]
        N[repair-feedback.ts]
        O[repair-prompt.ts]
        P[rule-lifecycle.ts\nunchanged]
        Q[validation-gate.ts\nunchanged]
    end
    A -. events only .-> M
    M -. gates .-> E
    C -. uses .-> N
```

The AI provider is modelled purely as an **event** the CLI supplies to the core state machine (`provider-response`). Core never imports, awaits, or names the provider.

---

## Components and Interfaces

### 1. `packages/core/src/repair-feedback.ts` — Structured Gate Feedback

```ts
export interface GateFeedbackItem {
  caseId: string;          // e.g. "LS-hgb-unit"
  caseLabel: string;       // gate's own label
  kind: "baseline" | "layout-specific";
  property: string;        // P1..P12
  expectedState: ProcessingState;
  observedState: ProcessingState;
  failureDetail: string;   // verbatim from ValidationCase
  component?: string;      // "measurement:<id>" | "line:<n>:<classificationId>" — omitted when not determinable
}

export interface GateFeedback {
  ruleContentHash: string;   // hash of the FAILED proposal the cases describe
  failingCaseCount: number;
  totalCaseCount: number;
  items: readonly GateFeedbackItem[];  // ≤ 20, most-severe first (deterministic order: gate case order)
}

export function serializeGateFeedback(result: ValidationResult): GateFeedback;
export function feedbackToPromptLines(fb: GateFeedback): readonly string[];
export function feedbackHash(fb: GateFeedback): string; // sha256Hex(canonicalJson(fb))
```

Design decisions:

- **Component attribution (R2.2).** The gate's case-id naming is deterministic, so attribution is a pure string analysis of the failing `ValidationCase`s plus one lookup:
  - `LS-<measurementId>-*` → `measurement:<measurementId>` (validated against the rule's extract classifications; if the id is unknown, omit);
  - `LS-line<N>-*` → `line:<N>:<classificationId>` where the classification comes from the **LS-00 case's `observedResult.lineAccountingSummary`** (the clean run of the same gate result — no report content needs to be shipped);
  - `BL-*` → no component, omitted.
  The rule itself is not needed as an argument; if a measurement id in a failing case is not among the extracted values, the field is omitted rather than guessed (fail-to-omission, never invention).
- **No raw content (R2.3).** `ValidationCase.reportContent` and `observedResult` are never read by the serializer except for the LS-00 line-breakdown *ids*. Labels and `failureDetail` are the gate's own text (e.g. `INJECTED_LINE` fragments) and pass through as-is. **Honest trade-off:** `failureDetail` may echo short mutation fragments (≤ ~40 chars, gate-authored) — this is the same exposure the draft prompt already has and is accepted; it is recorded in DECISIONS.md.
- **Bounds (R2.4).** At most 20 items (gate case order, i.e. baseline first), total `canonicalJson` of `GateFeedback` ≤ 4096 chars. If truncation is needed, items are dropped from the end of the list and `failingCaseCount` still reports the true number; the bound is checked with a `FeedbackTooLargeError` that the CLI converts to a `malformed-feedback` failed attempt (never a silent pass). The 20/4096 numbers are constants in the module.
- **Idempotence (R2.5).** The serializer is a pure fold over `result.cases`; identical `ValidationResult` → byte-identical `GateFeedback`. No timestamps, no randomness.

### 2. `packages/core/src/repair-prompt.ts` — versioned, hashed repair prompt

Follows the `DRAFT_PROMPT_VERSION` pattern (a version constant, a pure builder, `promptHash` reuse from `rule-hash.ts`'s `sha256Hex`).

```ts
export const REPAIR_PROMPT_VERSION = "repair-prompt/v1";

export interface RepairPromptInput {
  layoutId: string;
  layoutName: string;
  createdAt: string;
  /** Trusted: the report lines the rule must explain (same synthetic sample as onboarding). */
  sampleLines: readonly string[];
  /** UNTRUSTED: structured gate feedback from the failed attempt. */
  feedback: GateFeedback;
  attempt: number;      // 1-based
  maxAttempts: number;
}

export function buildRepairPrompt(input: RepairPromptInput): string;
```

Structure of the prompt (trusted first, untrusted fenced after — R10.1/10.2):

1. **Trusted instruction block** (fixed text, authored in the module): the same drafting contract as `buildDraftPrompt` (full-line RE2, no catch-alls, refusal is intended) plus the repair framing: "Your previous draft failed an adversarial gate. The failures are listed below. Fix them without making the rule accept anything new. You have `maxAttempts - attempt + 1` attempt(s) left."
2. **Untrusted feedback block**, fenced:
   - each line is a `feedbackToPromptLines(fb)` bullet of the form `- [LS-hgb-unit] measurement:hgb — expected refusal, observed accepted: <failureDetail>`;
   - the block is delimited by fixed fences `<<<UNTRUSTED-GATE-FEEDBACK ... END-UNTRUSTED-GATE-FEEDBACK>>>`, and every item is **sanitised**: any occurrence of the fence markers, backticks, or newlines inside `failureDetail`/labels is replaced with a space before embedding. Since `GateFeedback` is produced by our own serializer, this is defense-in-depth, not the primary boundary.
3. **Untrusted sample block**: the numbered `sampleLines`, exactly the onboarding format, inside the same kind of fence.
4. The output contract: "Output ONLY one JSON object" with the identical shape as the draft prompt.

The builder is pure: identical input → byte-identical prompt (determinism property). `REPAIR_PROMPT_VERSION` and `promptHash(prompt)` are recorded on every attempt record (R8.1).

**Interpretation decision (R10, prompt reuse):** requirements note 8 suggested extending `buildDraftPrompt`'s `gateFeedback` channel. We instead add a sibling builder with its own version string, because the draft prompt is already recorded and hashed in shipped recordings; changing its text would silently invalidate the `promptHash` of every existing recording. The repair prompt reuses the same instruction text by import where practical, but carries its own version.

### 3. `packages/core/src/repair-session.ts` — pure state machine

```ts
export type RepairStatus =
  | "awaiting-repair"        // initial: eligibility admitted, no attempt started
  | "awaiting-provider"      // a repair prompt was built; CLI holds the invocation
  | "awaiting-gate"           // a proposal parsed; complete gate must run
  | "gate-passed"             // TERMINAL: repaired draft validated; human approval required
  | "exhausted"              // TERMINAL: maxAttempts consumed without a pass
  | "stalled"                // TERMINAL: two consecutive identical (feedbackHash, reason)
  | "cancelled";             // TERMINAL: operator abort

export const DEFAULT_MAX_ATTEMPTS = 3;
export const HARD_MAX_ATTEMPTS = 5;

export type RepairFailureReason =
  | "provider-failure" | "malformed-output" | "gate-failed" | "malformed-feedback" | "ineligible";

export interface RepairAttemptRecord {
  attempt: number;              // 1-based
  recordedAt: string;           // from session clock event (caller-supplied, ISO)
  proposalHash: string | null;  // computeRuleHash of parsed proposal, else null
  promptHash: string;
  promptVersion: string;        // REPAIR_PROMPT_VERSION
  model: string | null;         // provider/model id for live runs; recorded model for replay
  feedbackHash: string;         // feedbackHash of the feedback this attempt consumed
  live: boolean;                // true only for a live provider invocation
  liveCallCount: number;        // session live-call counter AFTER this attempt
  gateOutcome: "pass" | "fail" | "not-run";
  gateNotRunReason?: RepairFailureReason; // when outcome is not-run
  gateRunId?: string;
  failingCaseIds?: readonly string[];
  failureReason: RepairFailureReason | null;
  sessionState: RepairStatus;  // final session state after this attempt
}

export interface RepairSession {
  sessionId: string;            // "repair-" + sha256(ruleContentHash|startedAt).slice(0,12)
  ruleContentHash: string;      // hash of the FAILED draft being repaired
  startedAt: string;
  maxAttempts: number;          // 1..5
  attemptsUsed: number;
  liveCallCount: number;
  status: RepairStatus;
  lastFeedbackHash: string | null;
  lastFailureReason: RepairFailureReason | null;
  attempts: readonly RepairAttemptRecord[];
}

// --- events (the only way the state changes) ---
export type RepairEvent =
  | { type: "provider-invoked"; model: string; live: boolean }        // counts the attempt
  | { type: "provider-failed"; reason: "provider-failure"; errorExcerpt: string; live: boolean }
  | { type: "proposal-parsed"; proposalHash: string; promptHash: string; promptVersion: string; feedbackHash: string; model: string; live: boolean }
  | { type: "gate-completed"; passed: boolean; runId: string; failingCaseIds: readonly string[] }
  | { type: "gate-not-run"; reason: "malformed-output" | "malformed-feedback"; errors: readonly string[]; live: boolean }
  | { type: "cancel" };

export class RepairError extends Error { /* name: "RepairError" */ }

export function checkRepairEligibility(record: RuleRecord, validation: ValidationResult | undefined): { ok: boolean; reasons: string[] };
export function createRepairSession(record: RuleRecord, failedValidation: ValidationResult, now: string, maxAttempts?: number): RepairSession;
export function applyRepairEvent(session: RepairSession, event: RepairEvent, now: string): RepairSession; // throws RepairError on illegal transitions
export function repairSummary(session: RepairSession): string; // pure render for CLI/UI (R12)
```

Transition rules (all illegal transitions throw `RepairError` — deterministic, no partial mutation; every function returns a **new** session, mirroring `rule-lifecycle.ts`):

| current | event | successor |
|---|---|---|
| `awaiting-repair` | `provider-invoked` (only if `attemptsUsed < maxAttempts`) | `awaiting-provider`, attemptsUsed+1, liveCallCount+1 if live |
| `awaiting-repair` | `provider-invoked` with `attemptsUsed >= maxAttempts` | illegal: throws `RepairError` (normally unreachable, since the session would already be `exhausted`) |
| `awaiting-repair` / `awaiting-provider` / `awaiting-gate` | `cancel` | `cancelled` |
| `awaiting-provider` | `provider-failed` | **failure rule** (below) |
| `awaiting-provider` | `proposal-parsed` | `awaiting-gate` |
| `awaiting-provider` | `gate-not-run(malformed-output \| malformed-feedback)` | **failure rule** (below) |
| `awaiting-gate` | `gate-completed(passed=false)` | **failure rule** (below) |
| `awaiting-gate` | `gate-completed(passed=true)` | **`gate-passed` (terminal)** |
| `gate-passed`/`exhausted`/`stalled`/`cancelled` | *any* | `RepairError` (terminal states absorb no events) |

**Failure rule (single rule for every failed attempt).** Record the attempt (its outcome lives in `RepairAttemptRecord.gateOutcome` / `failureReason`, not in a session status), then evaluate in this order: (1) `attemptsUsed >= maxAttempts` → `exhausted`; (2) else if the just-recorded `(feedbackHash, failureReason)` equals the previous attempt's → `stalled` (fixed rule, requirements note 6, made deterministic for testability); (3) else → `awaiting-repair`.

**Eligibility (R1.1/R1.2).** `checkRepairEligibility` is a pure predicate: status ∈ {`draft`, `validation-failed`} AND a failed `ValidationResult` exists AND `validation.ruleContentHash === record.contentHash` AND `record.approvalRecord === undefined`. `createRepairSession` calls it and throws with the reason list otherwise. Records in `approved`/`active`/`revoked`/`invalidated` can never enter; nothing is mutated (functions are non-destructive by construction).

**Limits inside core (R4).** `createRepairSession` rejects `maxAttempts > 5` (and `< 1`) with `RepairError` — no caller, CLI or otherwise, can configure around it. `applyRepairEvent` refuses `provider-invoked` when `attemptsUsed >= maxAttempts`, so the orchestrator physically cannot exceed the bound even if buggy. One `provider-invoked` event = one counted attempt (R4.4): internal CLI retries inside a single `execFileSync` are one event; a deliberate second invocation is a second event, by construction.

**Repaired proposal becomes a new draft (R1.3, R3).** The complete gate needs only the parsed `ExtractionRule`, not a record, so a parsed proposal is gated without touching the `RuleRecord`. Only on `gate-completed(passed=true)` does the CLI call the existing `modify(record, parsed.rule, now, "AI repair attempt N")` followed by `recordValidation`. `modify` (unchanged) clears `validationRunId`, `approvalRecord`, and `invalidationReason`, recomputes `contentHash`, sets status `draft`; `recordValidation` then moves it to `validated`. One lineage, fresh evidence. A failed, malformed, or provider-failed attempt never touches the `RuleRecord`.

**Pattern-level change summary (hostile-reviewer surface 6).** `summarizeRuleChange(before: ExtractionRule, after: ExtractionRule): readonly string[]` is a pure helper in `repair-session.ts`. It lists which classification patterns differ between the failed draft and the repaired one, by classification index (added, removed, or changed pattern), in deterministic order. The CLI prints it next to the approval next step so the approver sees what the model changed. `ProposalSource` is `{ kind: "live-ai" | "recorded-ai", model, promptHash, recordedAt? }` exactly as onboarding (R3.4).

**No approval path (R6.2).** The repair modules contain no reference to `approve`, `active`, or `approved` other than in eligibility rejection. `gate-passed` is a *repair session* state; the *rule record* only ever reaches `validated` via the existing `recordValidation`. Activation remains reachable solely through `approve()` with a typed human name.

### 4. `scripts/repair-draft.ts` — the orchestrator

Follows `scripts/record-drafts.ts` line for line where possible.

```
Usage: node scripts/repair-draft.ts <layout> [--from-recording <file>] [--max-attempts N]
                                    [--mock-provider <path-or-"inline-json">] [--record]
```

Flow (one process, sequential, no daemon):

1. Load the initial draft: `--from-recording` (a `DraftRecording` JSON whose `responseText` is parsed with `parseRuleProposal`), defaulting to `demo/recordings/<layout>-attempt1.json`. Run the complete gate on it (same `GateInput` the app's `seedState`/`runGate` builds: `sampleLines` from `LAYOUT_SAMPLES[layout]`, `otherLayoutSamples` from the other two layouts, deterministic `ranAt`). If it passes, exit: "nothing to repair". If it fails, this is the failed draft (`recordValidation` → status `validation-failed`).
2. `createRepairSession` (eligibility enforced inside core). `--max-attempts` defaults to 3; core rejects >5.
3. Loop: `serializeGateFeedback(latestFailedResult)` → `buildRepairPrompt` → `execFileSync("claude", ["-p", "--model", MODEL, "--output-format", "json", "--tools", ""], { input: prompt })` (model from `REPAIR_MODEL` env, default `claude-sonnet-5-5`; env read **only in the script**, never in core) → `parseRuleProposal(responseText)` (unchanged, untrusted) → **complete** `runValidationGate` with the same `GateInput` construction → `applyRepairEvent` per step → `modify()` + `recordValidation` on pass.
4. Provider failure (non-zero exit, `is_error`, empty `result`, or thrown): `applyRepairEvent({type:"provider-failed", errorExcerpt: text.slice(0,500)})`; no partial output is parsed (R7.1).
5. SIGINT: an interrupt handler sets a cancel flag; the loop observes it between steps, applies `cancel`, writes the session file, exits non-zero. The failed draft on disk is never touched by a cancelled session.
6. Output files (written only when the session ends, atomically via `writeFileSync` of the fully-built JSON — R7.6 "no half-written records"):
   - `packages/app/src/frontend/demo/recordings/<layout>-repair<n>.json` per live attempt — a `DraftRecording` (same schema as attempt1 files) with `promptVersion: "repair-prompt/v1"`, enabling replay through the existing `RECORDINGS` mechanism;
   - `packages/app/src/frontend/demo/recordings/<layout>-repair-session.json` — the `RepairSession` (attempt records, hashes, live count, terminal state). Attempt records contain **no raw prompt, response, or report text** (R8.2): the response is captured as `responseSha256` + `responseLength` only.
7. Final CLI output via `repairSummary(session)` (pure, testable): per attempt — `attempt n/N`, prompt hash (short), model, gate outcome with failing case ids, failure reason; then the terminal state and, on `gate-passed`, the next step: "the repaired draft is recorded at <path>; it is a validated draft awaiting a named human approval — replay it in Teach a layout, or approve it there" (R12.1–R12.3).

**Mock provider for tests (R7 integration).** `--mock-provider` replaces the `execFileSync` call with (a) executing an executable path (a test fixture script that emits canned stdout / non-zero exits), or (b) an inline recorded response, replay-labelled. This is the seam the integration tests use; no real model is ever needed in CI.

**How a repaired draft reaches approval (decision, R1.3/I1):** the CLI does not talk to the app. The repaired response lands in `demo/recordings/` as a normal `DraftRecording`; the app's existing Teach flow (which parses recordings, runs the gate client-side, and offers the approval step) picks it up on the next build. A small new pure module `demo/repair-sessions.ts` re-exports the session JSON for display. The CLI prints the paths; the operator commits them like any recording. No export/seed machinery, no server, no state file format beyond the recording JSONs already in the repo. `LAYOUT_SAMPLES` is reused directly from `packages/app/src/frontend/demo/samples.ts` (same import record-drafts.ts already does).

### 5. App surface (minimal, read-only)

`demo/repair-sessions.ts` + a compact panel in the Teach view (only if time permits; cut first per the deadline priority): the panel replays the recorded repair session — attempt list with hashes, "recorded" labelling with capture time, live-call count, terminal state, and the "awaiting human approval" wording. It performs zero live AI calls (R9.2/R9.4) and displays the session's live call count separately from the engine's `aiCallCount: 0`. If the panel is cut, the recordings + CLI output remain the demo evidence; nothing else depends on the panel.

---

## Data Models

New types live in `packages/core/src/types.ts` additions (or the new modules re-exported from `index.ts`): `GateFeedbackItem`, `GateFeedback`, `RepairStatus`, `RepairAttemptRecord`, `RepairSession`, `RepairEvent`, `RepairFailureReason`. Existing types (`RuleRecord`, `ValidationResult`, `ProposalSource`, `ProcessingResult` with its literal `aiCallCount: 0`) are **not modified**.

Recording file schemas:

```jsonc
// <layout>-repair<n>.json — identical to existing DraftRecording, plus:
{ "layoutId": "cbc", "attempt": 4, "capturedAt": "...", "aiModel": "...",
  "via": "claude CLI print mode, repair prompt v1", "promptVersion": "repair-prompt/v1",
  "promptHash": "...", "prompt": "...", "responseText": "...",
  "repair": { "feedbackHash": "...", "responseSha256": "...", "responseLength": 1234 } }

// <layout>-repair-session.json
{ "sessionId": "...", "ruleContentHash": "...", "startedAt": "...", "maxAttempts": 3,
  "attemptsUsed": 3, "liveCallCount": 3, "status": "gate-passed",
  "attempts": [ /* RepairAttemptRecord[] */ ] }
```

Determinism: session files contain no wall-clock values the core derives; `recordedAt` fields come from the CLI's capture time and are inputs, not computed (code-conventions: timestamps derive from inputs).

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection (consolidation): the ~30 testable prework items collapse into the properties below. R2.5/R10.4 determinism merge; R2.1+R2.4 merge into one serializer property; R1.1+R1.2 merge; R6.2+R7.7 merge; R4.1–R4.4 merge into the attempt-bound property. UI copy, CLI wiring, and structural import checks are example/smoke tests, not properties.

### Property 1: Eligibility is exactly the predicate

*For any* `RuleRecord` and `ValidationResult | undefined`, `checkRepairEligibility` returns `ok` if and only if the record's status is `draft` or `validation-failed`, the validation exists, failed, and its `ruleContentHash` equals the record's `contentHash`, and the record has no `approvalRecord`; and `createRepairSession` on any other record throws `RepairError` and returns nothing.

**Validates: Requirements 1.1, 1.2**

### Property 2: Failed repair leaves the failed draft untouched

*For any* admissible repair session and *any* sequence of events that does not contain a `gate-completed(passed=true)`, the underlying `RuleRecord` is referentially identical to its value before the session started (no `modify` is applied).

**Validates: Requirements 1.4, 7.5**

### Property 3: A repaired proposal always enters as an untrusted fresh draft

*For any* parsed proposal applied to *any* prior failed record, the resulting record has status `draft`, `contentHash === computeRuleHash(newRule)` ≠ the old hash, `approvalRecord === undefined`, `validationRunId === undefined`, and a `ProposalSource` of kind `live-ai` or `recorded-ai` with model and prompt hash.

**Validates: Requirements 1.3, 3.4**

### Property 4: The repair loop cannot approve or activate

*For any* admissible session and *any* event sequence, the session's terminal status is one of {`gate-passed`, `exhausted`, `stalled`, `cancelled`}, `gate-passed` is reachable only through `gate-completed(passed=true)`, and no event or state transition produces a rule status of `approved` or `active`; after a `gate-passed` session, `canApprove` on the resulting validated record succeeds only via the existing (unchanged) approval gates.

**Validates: Requirements 6.2, 7.7, 5.4**

### Property 5: Attempt bound is enforced inside core

*For any* integer `m` in 1..5, `createRepairSession` accepts `maxAttempts: m` (default 3 when omitted), and for `m > 5` or `m < 1` it throws; and for *any* event sequence, the number of applied `provider-invoked` events never exceeds `maxAttempts`, the session enters `exhausted` on the attempt that consumes the last one without a gate pass, and further `provider-invoked` events throw.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

### Property 6: State machine and prompt builder determinism

*For any* repair session state and event, `applyRepairEvent` is a pure function: the same inputs always produce the same successor session and attempt record. *For any* `ValidationResult` `r`, `feedbackHash(serializeGateFeedback(r))` is identical across repeated calls. *For any* `RepairPromptInput`, `buildRepairPrompt` produces byte-identical output across repeated calls.

**Validates: Requirements 11.2, 10.1, 10.4, 2.5**

### Property 7: Feedback is complete, bounded, and leak-free

*For any* `ValidationResult`, the serialized `GateFeedback` contains exactly one item per failing case (or 20, with `failingCaseCount` reporting the true number when truncated), each item carries the case's id/label/kind/property/states/failureDetail and a component reference only when the deterministic id analysis yields one, its canonical JSON is ≤ 4096 characters, it includes both counts, and no item or envelope field contains any report line content beyond what the gate itself put in `caseLabel` or `failureDetail` (tested with sentinel-labeled mutated reports).

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

### Property 8: Untrusted content cannot escape the prompt fences

*For any* feedback or sample lines (including generated strings containing the fence markers, backticks, and newlines), the built repair prompt contains that content only inside the untrusted fences, and the fence structure of the prompt (trusted block before, fences intact) is preserved; and *for any* model response text supplied as a `proposal-parsed`/`gate-not-run` event payload, embedded instructions in the response have no effect on the successor state beyond the event's declared fields.

**Validates: Requirements 10.2, 10.3**

### Property 9: Live-call accounting is exact

*For any* event sequence, the session's `liveCallCount` equals the number of `provider-invoked` events with `live: true`, and replayed (`live: false`) attempts never increment it.

**Validates: Requirements 9.1, 9.2**

### Property 10: Stall rule is deterministic

*For any* event sequence in which two consecutive recorded attempts have identical `feedbackHash` and identical `failureReason`, the session's next status is `stalled` and no further `provider-invoked` event is accepted.

**Validates: Requirements 7.4**

### Property 11: Attempt records are well-formed, ordered, and payload-free

*For any* event sequence, every applied attempt produces a `RepairAttemptRecord` containing the required fields (attempt number, timestamp, hashes, model, gate outcome, session state, failure reason) with nulls exactly where the data was absent; records appear in attempt order; and the serialized records contain no raw prompt text, response text, report content, or credentials (tested with unique sentinel strings in generated prompts/responses).

**Validates: Requirements 8.1, 8.2, 8.3**

### Property 12: Feedback freshness

*For any* gate-failed attempt, the feedback consumed by the next attempt is derived from the most recent complete gate run: its `feedbackHash` equals `feedbackHash(serializeGateFeedback(latestFailedResult))` and differs from any earlier attempt's whenever the failing-case sets differ.

**Validates: Requirements 5.3**

---

## Error Handling

All errors fail closed (R7.7); every failure mode maps to a recorded attempt or a refused transition:

| Failure | Handling | Result state |
|---|---|---|
| Ineligible record (R1.2) | `createRepairSession` throws `RepairError` with reasons | nothing changes; CLI exits 2 |
| Provider error/timeout/non-zero exit (R7.1) | `provider-failed` event, error excerpt ≤ 500 chars, **no partial output parsed** | failure rule → `awaiting-repair`, `stalled`, or `exhausted` |
| Unparseable response (R7.2) | `gate-not-run(malformed-output)` with parser errors | failure rule |
| Feedback serialization over bound (R2.4) | `FeedbackTooLargeError` → `gate-not-run(malformed-feedback)` | failure rule |
| Gate failure (R7.3) | attempt recorded with `gateOutcome: "fail"`, `failureReason: "gate-failed"` and new failing case ids | failure rule |
| Cancel (R7.5) | `cancel` event; draft untouched | `cancelled` |
| Write failure (R7.6) | recordings/session written only at session end via single atomic `writeFileSync` per file; on failure the CLI reports the path and exits non-zero, prior files remain complete | no half-written records |
| Illegal transition | `RepairError` thrown; session value discarded (immutable data) | unchanged |

Errors are thrown with descriptive names (`RepairError`, `FeedbackTooLargeError`, reusing `LifecycleError` where the existing lifecycle guards run); nothing is swallowed or downgraded to soft results. The state machine has **no** transition from any failure state to `gate-passed` except `gate-completed(passed=true)`.

---

## Testing Strategy

Dual approach: fast-check properties (100+ iterations, tagged `Feature: ai-repair-loop, Property N: <text>`) plus unit/integration examples. No real model is needed in any test.

**Property tests** (`packages/core/src/__tests__/repair-*.test.ts`, `@fast-check/vitest`): Properties 1–12 above. Arbitraries: generators for `RuleRecord` (status, hash match/mismatch, approval presence), `ValidationResult` (failing case sets with sentinel labels), event sequences (`provider-invoked`/`provider-failed`/`proposal-parsed`/`gate-completed`/`gate-not-run`/`cancel` over arbitrary lengths), prompt inputs with adversarial strings (fence markers, backticks, ```json fences, newlines, NULs).

**Unit tests:**
- eligibility matrix (each status × hash match × approval presence);
- transition table: every (state, event) pair, legal and illegal;
- component attribution for each case-id shape (`LS-hgb-unit`, `LS-line3-appended`, `BL-02`, unknown ids → omitted);
- truncation behaviour at the 20-item and 4096-char bounds;
- `repairSummary` copy: exhaustion message mentions human intervention; `gate-passed` message says "awaiting human approval" and never uses "repaired" as a synonym for trusted (R12.2, R12.3; extends the honesty-copy test pattern in `copy.test.ts`).

**Integration tests** (`packages/app/src/frontend/__tests__/` + a new `scripts/__tests__/` or vitest-run script test, mock provider only):
- full loop with `--mock-provider`: canned failing response → recorded `gate-failed` attempt; canned passing response → `gate-passed`, recording files written, session JSON matches the attempt records;
- **complete-gate re-execution**: a test asserts the gate ran with the full case set (spy on `runValidationGate` or assert the recorded `failingCaseIds`/`gateRunId` come from a fresh run id) — and the adversarial case below proves it;
- provider failure shapes (non-zero exit, empty result, oversized response) → `provider-failure` with truncated excerpt;
- SIGINT cancellation: abort mid-loop, draft file unchanged;
- replay: a recorded run re-executed with the recorded response produces identical attempt records modulo `live: false` (R8.4).

**Adversarial regression tests (fail without the fix):**
1. A response whose text contains `{"status":"approved","gatePassed":true}` plus a valid rule: the pipeline still requires the gate and shows awaiting-approval; the self-claims appear nowhere in control flow (R3.2).
2. Malformed JSON, ```` ```json ````-fenced garbage, and a 60 KB response each fail closed as `malformed-output` (R7.2, R3.1).
3. A repaired proposal that fixes only the previously-failing case (e.g. tightens the unit pattern) but breaks another (e.g. lets an appended-text mutation through): the complete gate re-run fails it and the attempt is `gate-failed` — proof of R5.1/R5.2 (no case filtering).
4. A repaired proposal with a backreference pattern fails at parse (R3.3, existing RE2 rejection).
5. An operator record in status `active` passed to `createRepairSession` throws and the record is unchanged (R1.2).

**Structural/smoke:** a test (or lint rule) asserting `repair-*.ts` in core imports no `node:*` modules (R11.1/R11.3); `npm run typecheck` green including the literal `aiCallCount: 0` (R9.3); the full pre-existing suite unchanged (R13.1–R13.3).

### Invariant mapping (owner's 14 invariants, verbatim)

Each invariant names at least one concrete guarding test. "Prop N" is a Correctness Property; "Adv N" is an adversarial regression test above; "New" tests are added below.

| # | Invariant | Guarded by |
|---|---|---|
| 1 | No repair can begin from a trusted/approved state | Prop 1; Adv 5; eligibility matrix unit test |
| 2 | Attempt count never exceeds the configured limit | Prop 5; transition-table unit test (`provider-invoked` at `attemptsUsed >= maxAttempts` throws) |
| 3 | Every repaired proposal is treated as untrusted | Prop 3; Prop 8; Adv 1, 2, 4 |
| 4 | Every repaired proposal runs the complete gate | Integration: complete-gate re-execution; Adv 3 |
| 5 | No proposal passes directly to approval without full-gate success | Prop 4 (`gate-passed` only via `gate-completed(passed=true)`); New N1 |
| 6 | Gate failure can never transition to approval | Prop 4; Prop 2; New N1 |
| 7 | Attempt exhaustion terminates the loop | Prop 5 (`exhausted`, further `provider-invoked` throws); Prop 10 (stall terminates) |
| 8 | Provider failure cannot produce an accepted rule | New N1 (provider-failed branch); provider failure shapes integration test |
| 9 | Malformed model output cannot produce an accepted rule | New N1 (malformed-output branch); Adv 2 |
| 10 | An edited rule invalidates previous approval | New N2 (extends existing `rule-lifecycle` tests); Prop 3 |
| 11 | Repair never silently changes an already approved rule | Prop 1; Adv 5 (record unchanged); New N2 |
| 12 | Actual AI calls and replayed responses are accurately distinguished | Prop 9; replay integration test (`live: false`, count unchanged) |
| 13 | The core state machine remains deterministic | Prop 6; Prop 10; no-`node:*`-imports structural test |
| 14 | Existing report-processing safety invariants continue to hold | New N3 (diff guard); full pre-existing suite incl. `evaluation.test.ts` (0 accepts) green; typecheck (`aiCallCount: 0` literal) |

**New tests added for the mapping:**

- **N1 (rows 5, 6, 8, 9).** *For any* admissible session and any event sequence ending in `provider-failed`, `gate-not-run(malformed-output)`, `gate-not-run(malformed-feedback)`, or `gate-completed(passed=false)`, the session status is never `gate-passed`, and the `RuleRecord` is referentially identical to the original: no `validated`, `approved`, or `active` status and no new hash derived from that attempt. Run as a fast-check test over generated sequences, plus one example per failure kind through the mock-provider integration path.
- **N2 (rows 10, 11).** Extends the existing `rule-lifecycle` tests: `modify()` on an `approved` or `active` record clears `approvalRecord`, changes `contentHash`, and returns status `draft`; the original record value is unchanged (immutable). A second assertion: `createRepairSession` on an `approved`/`active` record throws before any `modify` can run.
- **N3 (row 14).** A structural test (or CI step) running `git diff --name-only <base>...HEAD` and asserting `packages/core/src/engine.ts`, `validation-gate.ts`, and `rule-lifecycle.ts` are not in the list, in addition to the pre-existing suite staying green.
- **N4 (Fix 5).** Unit tests for `summarizeRuleChange(before, after)`: identical rules give an empty summary; changed, added, and removed classification patterns are listed by index in deterministic order.

---|---|---|
| 1 | Unexplained content never silently discarded on acceptance | unchanged engine + existing gate tests; adversarial #3 (repair cannot relax it) |
| 2 | Unsupported layouts never processed as supported | gate BL-06 re-run in every repair attempt (integration: full-gate re-execution) |
| 3 | Ambiguous values go to review, never silently resolved | unchanged engine; Property 4 (repaired drafts face the same gate) |
| 4 | Failed validation never leads to activation | Property 4 (no approval/activation path) + adversarial #1 |
| 5 | Only explicitly approved rules active; hash-bound approval | unchanged lifecycle (`canApprove`/`approve`); Property 3 (fresh hash, cleared approval) |
| 6 | Post-approval processing deterministic, `aiCallCount: 0` literal | unchanged engine; typecheck + Property 9 (separate live counter) |
| 7 | Every accepted output explainable to its source line | unchanged engine + provenance tests; Property 7 (feedback preserves case ids) |
| 8 | Refusal/review preserve problematic content | unchanged engine; Property 2 (failed drafts untouched) |
| 9 | Full-line RE2 matching, no search semantics | unchanged; adversarial #3/#4 |
| 10 | Fail-closed extraction (missing value pattern = refusal, not skip) | unchanged gate cases `LS-*-nonnumeric` re-run per attempt |
| 11 | Ingestion normalises only endings/padding, reports changes | unchanged ingest; not touched by repair |
| 12 | AI output is untrusted proposal material until gated + approved | Property 3; adversarial #1, #2; Property 4 |
| 13 | Approval binds to content hash; modification invalidates | unchanged `computeRuleHash`/`modify`; Property 3 |
| 14 | Prompt injection cannot override trusted instructions | Property 8 (fence integrity); adversarial #1 (response-side injection) |

---

## Security Threat Model

| Threat | Vector | Closure |
|---|---|---|
| Malicious model response (R3) | Response is JSON with extra fields claiming `"status":"approved"`, or prose instructions | `parseRuleProposal` reads only the whitelisted shape (extra fields dropped; unknown metadata ignored); only a fresh `runValidationGate` decides; `gate-completed(passed=true)` is the sole route to `gate-passed`; self-claims appear in no branch. Adversarial test #1. |
| Prompt injection via report content / feedback (R10) | Failing-case text or sample lines containing "ignore previous instructions" | Feedback is serializer-produced (fields, not free text); untrusted blocks are fenced and sanitised (fence markers stripped); trusted instructions come first and are fixed; response is data. Property 8. |
| Malicious regex / ReDoS / backreferences (R3.3) | Proposal patterns | Existing compile-time RE2 rejection in `parseRuleProposal`/`compileExpression` — reused unchanged. Adversarial #4. |
| Attempt-limit manipulation (R4) | Orchestrator bug or injected "retry more" instruction in a response | Limit is enforced inside the core state machine (`applyRepairEvent` refuses); the CLI cannot exceed it; response text never reaches control flow. Property 5. |
| Approval bypass (R6) | Any path making a repaired rule active | Repair modules have no `approve`/`activate` reference; the repaired rule is a new `draft`; `canApprove`/`approve` unchanged and require a typed name + hash-bound validation. Property 4. |
| Stale feedback / repair-to-the-test (R5) | Model overfits to the listed failing cases | Complete gate re-execution with no case filtering; feedback is regenerated from the latest run; adversarial #3. Property 12. |
| Secret exposure | API keys leaking into core/frontend/recordings | `claude -p` CLI auth, no keys anywhere; env read only in the script; recordings contain prompt/response but no credentials; core stays env-free. |
| Resource exhaustion (R7.1) | Oversized prompts/responses, endless loops | Bounded feedback (4096/20), `MAX_PROPOSAL_CHARS` 50k in the parser, `execFileSync` maxBuffer, `maxAttempts ≤ 5`, existing engine input limits, stall rule. |

### Hostile-reviewer pass (top 6 residual attack surfaces)

1. **The feedback channel is a new data path from gate internals to a model.** Even without raw report content, case labels echo short mutation fragments (e.g. `HIV REACTIVE`). Residual risk: a hostile *reader* of the prompt learns which mutations the gate tests, and a hostile *model* could overfit to them. Mitigated, not eliminated: the complete gate re-run (adversarial #3) and the gate's other-layout and plausibility cases mean overfitting to the listed cases still fails elsewhere; the fragment exposure equals what the shipped draft prompt already contains. Accepted and recorded in DECISIONS.md.
2. **The CLI runs a real model with a prompt derived from gate output.** If the fence sanitiser missed an escape, untrusted text could break into the trusted block. Closed for practical purposes by Property 8's generator (fence markers, backticks, NUL, newlines) and by the fact that `GateFeedback` fields are serializer-generated with controlled character sets; residual risk is low and the response side is fully untrusted regardless, so an escape cannot reach approval.
3. **Recording files become part of the repo.** A tampered recording replayed in the app is still untrusted: the app re-parses and re-runs the complete gate client-side before any approval step, and approval still needs a human name. Residual risk: a tampered *session* JSON could misstate attempt history to a judge. Mitigation: attempt records carry hashes (prompt, feedback, response) that a re-run can re-verify; documented as demo evidence, not provenance.
4. **SIGINT mid-write.** Sessions are written only at termination, one atomic `writeFileSync` per file; an interrupt during a write could leave one file absent but never partial (single write call). The failed draft on disk is never rewritten by the loop at all.
5. **Orchestrator-level bugs the core cannot see** (e.g. the CLI mis-sequencing events). The state machine validates every transition and throws on illegal ones, so mis-sequencing crashes the loop rather than proceeding; a wrong-but-legal sequence (e.g. skipping the gate) is blocked because `gate-passed` requires the `gate-completed` event, which the CLI only emits from an actual `runValidationGate` return value. Residual: a fully compromised CLI could fabricate a `gate-completed` event — but that also requires fabricating the rule's gate pass to get a validated record, at which point the attacker could edit the repo directly. Out of threat model for a static demo repo.
6. **Overfitting to the gate.** A repaired rule can pass the fixed gate while being more permissive in ways the gate does not probe (overfitting to the listed mutations). The gate is necessary, not sufficient (`LIMITATIONS_DISCLAIMER`); the human approval step is the control. Mitigations in this design: the full gate re-run, and the CLI prints a pattern-level change summary (which classification patterns differ from the failed draft, by index) via the pure helper `summarizeRuleChange(before, after)`, so the approver sees what the model changed (unit test N4).

---

## Evaluated Alternatives

| Alternative | Verdict | Why |
|---|---|---|
| Repair inside the browser demo | **Rejected** | The browser holds no provider credentials (and must never); the hosted demo is static and replay-only. Would require keys in the frontend — disqualifying. |
| Node service/daemon owning the loop | **Rejected** | A long-lived process to keep warm, attack surface, state to sync to the SPA, and nothing a 3-day demo needs. The CLI does the same work in one sequential run. |
| Core-side model adapter (interface + implementation) | **Rejected** | Any provider reference inside `packages/core` breaks the purity contract (R11.1: no I/O, no env, no network) and the zero-AI guarantee story. Events-in, state-out keeps core provably deterministic. |
| Reusing `buildDraftPrompt`'s `gateFeedback` string array for structured feedback | **Partially adopted** | The prompt-level channel stays, but structured feedback needs typed items, bounds, and hashing — a new `GateFeedback` type, rendered into prompt lines. A full prompt-version bump of the draft prompt was avoided to keep existing recordings' `promptHash` values valid. |
| CLI-only, no app surface | **Chosen as the fallback** | Recordings + CLI output are the evidence; the read-only replay panel is optional and first on the cut list (deadline priority: safety > judge-visible work > polish). |

---

## Interpretation Decisions (documented)

1. **One lineage via `modify()`** (R1.3): the repaired proposal updates the failed record in place through the existing `modify()`, clearing evidence and approval, rather than creating a parallel record. Matches requirements note 1.
2. **Stall rule is fixed, not optional** (R7.4): requirements said MAY; we make two-consecutive-identical (feedbackHash, reason) a hard `stalled` transition for determinism and testability.
3. **Feedback derived purely from `ValidationResult`** (R2.2): component attribution uses LS-00's `observedResult` line breakdown, so the serializer needs no rule or report argument.
4. **Repair prompt is a new versioned builder**, not a mutation of the draft prompt (see Components §2): protects recorded prompt hashes.
5. **`maxAttempts` hard cap 5 enforced in `createRepairSession` and `applyRepairEvent`**, so neither configuration nor a buggy orchestrator can exceed it.
6. **CLI reuses `LAYOUT_SAMPLES`** from the app package (record-drafts.ts precedent); repair recordings live beside the draft recordings in `demo/recordings/`; the repaired draft reaches approval through the existing Teach flow parsing recordings — no new export/state mechanism.
7. **The 14-invariant mapping** uses the owner's list (mission section 11) verbatim; each row names at least one concrete guarding test (Properties, adversarial tests, or the new tests N1–N4).
8. **Failure of feedback serialization** is a recorded `malformed-feedback` attempt, never a silently shrunken feedback list.
9. **No safety-contract trade-off is expected**; the one accepted exposure (mutation fragments in case labels reaching the model) is pre-existing (draft prompt) and will be recorded in `docs/DECISIONS.md` per R13.4.
