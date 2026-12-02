/**
 * repair-session.ts — pure repair-session types, eligibility, and creation.
 * Written by Kiro (spec: ai-repair-loop, task 3.1).
 *
 * Invariants enforced here:
 *  - Only a rule record that is a failed, unapproved draft whose failed
 *    validation evidence is for its EXACT content hash may enter repair.
 *    active / approved / validated / revoked / invalidated records never can.
 *  - The attempt bound (default 3, hard max 5, integers only) is enforced in
 *    core; no caller can configure around it.
 *  - Nothing is mutated; no I/O, no env, no clock (`now` is an input), no
 *    reference to approve/activate transitions. A repair session can never
 *    approve or activate a rule.
 */
import { sha256Hex } from "./rule-hash.js";
import type { RuleRecord, ValidationResult } from "./types.js";

export type RepairStatus =
  | "awaiting-repair" // initial: eligibility admitted, no attempt started
  | "awaiting-provider" // a repair prompt was built; the CLI holds the invocation
  | "awaiting-gate" // a proposal parsed; the complete gate must run
  | "gate-passed" // TERMINAL: repaired draft validated; named human approval still required
  | "exhausted" // TERMINAL: maxAttempts consumed without a pass
  | "stalled" // TERMINAL: two consecutive identical (feedbackHash, failureReason)
  | "cancelled"; // TERMINAL: operator abort

export const DEFAULT_MAX_ATTEMPTS = 3;
export const HARD_MAX_ATTEMPTS = 5;

export type RepairFailureReason =
  | "provider-failure"
  | "malformed-output"
  | "gate-failed"
  | "malformed-feedback"
  | "ineligible";

export interface RepairAttemptRecord {
  attempt: number; // 1-based
  recordedAt: string; // caller-supplied ISO time
  proposalHash: string | null; // computeRuleHash of the parsed proposal, else null
  promptHash: string | null;
  promptVersion: string | null;
  model: string | null;
  feedbackHash: string | null; // hash of the feedback this attempt consumed
  live: boolean; // true only for a live provider invocation
  liveCallCount: number; // session live-call counter AFTER this attempt
  gateOutcome: "pass" | "fail" | "not-run";
  gateNotRunReason?: RepairFailureReason;
  gateRunId?: string;
  failingCaseIds?: readonly string[];
  errorExcerpt?: string; // at most 500 chars; never prompt/response/report text
  failureReason: RepairFailureReason | null;
  sessionState: RepairStatus; // session state after this attempt
}

export interface RepairSession {
  sessionId: string; // "repair-" + sha256(ruleContentHash|startedAt).slice(0,12)
  ruleContentHash: string; // hash of the FAILED draft being repaired
  startedAt: string;
  maxAttempts: number; // integer 1..5
  attemptsUsed: number;
  liveCallCount: number;
  status: RepairStatus;
  lastFeedbackHash: string | null;
  lastFailureReason: RepairFailureReason | null;
  attempts: readonly RepairAttemptRecord[];
  /**
   * Context of the attempt currently in flight (set by provider-invoked;
   * proposal-parsed adds only proposalHash; cleared when the attempt is recorded or the
   * session ends). Hashes, model and live flag only; never prompt/response text.
   * Absent on a freshly created session.
   */
  pending?: RepairPendingContext;
}

export interface RepairPendingContext {
  model: string | null;
  live: boolean;
  proposalHash: string | null;
  promptHash: string | null;
  promptVersion: string | null;
  feedbackHash: string | null;
}

/** The only way a session's state changes (applied by applyRepairEvent, task 4). */
export type RepairEvent =
  | {
      type: "provider-invoked";
      model: string;
      live: boolean;
      // Known when the prompt is built, before the provider call, so every
      // attempt record (including provider/parse failures) carries them.
      promptHash: string;
      promptVersion: string;
      feedbackHash: string;
    }
  | { type: "provider-failed"; reason: "provider-failure"; errorExcerpt: string }
  | { type: "proposal-parsed"; proposalHash: string }
  | { type: "gate-completed"; passed: boolean; runId: string; failingCaseIds: readonly string[] }
  | {
      type: "gate-not-run";
      reason: "malformed-output" | "malformed-feedback";
      errors: readonly string[];
    }
  | { type: "cancel" };

export class RepairError extends Error {
  readonly reasons: readonly string[];
  constructor(message: string, reasons: readonly string[] = [message]) {
    super(message);
    this.name = "RepairError";
    this.reasons = reasons;
  }
}

export interface RepairEligibility {
  ok: boolean;
  reasons: string[];
}

/**
 * Eligible iff status ∈ {draft, validation-failed} AND failed validation
 * exists AND validation.ruleContentHash === record.contentHash AND no
 * approvalRecord. Every violated condition is listed.
 */
export function checkRepairEligibility(
  record: RuleRecord,
  validation: ValidationResult | undefined,
): RepairEligibility {
  const reasons: string[] = [];
  if (record.status !== "draft" && record.status !== "validation-failed") {
    reasons.push(`status is "${record.status}"; only "draft" or "validation-failed" records can be repaired`);
  }
  if (!validation) {
    reasons.push("no validation evidence");
  } else {
    if (validation.passed) reasons.push("validation passed; there is nothing to repair");
    if (validation.ruleContentHash !== record.contentHash) {
      reasons.push("validation evidence is for different rule content");
    }
  }
  if (record.approvalRecord !== undefined) reasons.push("record carries an approval record");
  return { ok: reasons.length === 0, reasons };
}

/** Pure; does not mutate `record` or `failedValidation`. `now` becomes `startedAt`. */
export function createRepairSession(
  record: RuleRecord,
  failedValidation: ValidationResult,
  now: string,
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS,
): RepairSession {
  const check = checkRepairEligibility(record, failedValidation);
  const reasons = [...check.reasons];
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > HARD_MAX_ATTEMPTS) {
    reasons.push(`maxAttempts must be an integer from 1 to ${HARD_MAX_ATTEMPTS} (got ${String(maxAttempts)})`);
  }
  if (reasons.length > 0) throw new RepairError("repair refused: " + reasons.join("; "), reasons);
  return {
    sessionId: "repair-" + sha256Hex(record.contentHash + "|" + now).slice(0, 12),
    ruleContentHash: record.contentHash,
    startedAt: now,
    maxAttempts,
    attemptsUsed: 0,
    liveCallCount: 0,
    status: "awaiting-repair",
    lastFeedbackHash: null,
    lastFailureReason: null,
    attempts: [],
  };
}

// ===========================================================================
// Transitions (task 4.1) and summary (task 4.2).
// ===========================================================================

const TERMINAL: readonly RepairStatus[] = ["gate-passed", "exhausted", "stalled", "cancelled"];
const ERROR_EXCERPT_MAX = 500;

function illegal(session: RepairSession, event: RepairEvent, why?: string): never {
  throw new RepairError(
    `illegal repair transition: event "${String((event as { type?: unknown }).type)}" in state "${session.status}"` +
      (why ? ` (${why})` : ""),
  );
}

/** New session without `pending`, with the given changes. */
function next(session: RepairSession, changes: Partial<RepairSession>): RepairSession {
  const { pending: _drop, ...rest } = session;
  return { ...rest, ...changes };
}

/**
 * Records one failed attempt and applies the single failure rule:
 * (1) attemptsUsed >= maxAttempts -> exhausted; (2) same (feedbackHash,
 * failureReason) as the previous attempt -> stalled; (3) awaiting-repair.
 */
function failAttempt(
  session: RepairSession,
  now: string,
  fields: {
    failureReason: RepairFailureReason;
    gateOutcome: "fail" | "not-run";
    pending: RepairPendingContext;
    gateRunId?: string;
    failingCaseIds?: readonly string[];
    errorExcerpt?: string;
  },
): RepairSession {
  const prev = session.attempts[session.attempts.length - 1];
  const p = fields.pending;
  let status: RepairStatus;
  if (session.attemptsUsed >= session.maxAttempts) status = "exhausted";
  else if (prev && prev.feedbackHash === p.feedbackHash && prev.failureReason === fields.failureReason) {
    status = "stalled";
  } else status = "awaiting-repair";

  const record: RepairAttemptRecord = {
    attempt: session.attemptsUsed,
    recordedAt: now,
    proposalHash: p.proposalHash,
    promptHash: p.promptHash,
    promptVersion: p.promptVersion,
    model: p.model,
    feedbackHash: p.feedbackHash,
    live: p.live, // fixed at provider-invoked; the only place `live` enters the machine
    liveCallCount: session.liveCallCount,
    gateOutcome: fields.gateOutcome,
    ...(fields.gateOutcome === "not-run" ? { gateNotRunReason: fields.failureReason } : {}),
    ...(fields.gateRunId !== undefined ? { gateRunId: fields.gateRunId } : {}),
    ...(fields.failingCaseIds !== undefined ? { failingCaseIds: [...fields.failingCaseIds] } : {}),
    ...(fields.errorExcerpt !== undefined ? { errorExcerpt: fields.errorExcerpt.slice(0, ERROR_EXCERPT_MAX) } : {}),
    failureReason: fields.failureReason,
    sessionState: status,
  };
  return next(session, {
    status,
    lastFeedbackHash: p.feedbackHash,
    lastFailureReason: fields.failureReason,
    attempts: [...session.attempts, record],
  });
}

const EMPTY_PENDING: RepairPendingContext = {
  model: null,
  live: false,
  proposalHash: null,
  promptHash: null,
  promptVersion: null,
  feedbackHash: null,
};

/**
 * Pure transition function. Returns a new session; never mutates its inputs.
 * Every illegal (status, event) pair throws RepairError before anything is
 * built. Terminal states absorb no events. `gate-passed` is reachable only via
 * gate-completed(passed=true) from awaiting-gate.
 */
export function applyRepairEvent(session: RepairSession, event: RepairEvent, now: string): RepairSession {
  if (TERMINAL.includes(session.status)) illegal(session, event, "terminal state absorbs no events");
  const pending = session.pending ?? EMPTY_PENDING;

  switch (event.type) {
    case "cancel":
      return next(session, { status: "cancelled" });

    case "provider-invoked": {
      if (session.status !== "awaiting-repair") illegal(session, event);
      if (session.attemptsUsed >= session.maxAttempts) {
        illegal(session, event, `attempt limit ${session.maxAttempts} reached`);
      }
      return next(session, {
        status: "awaiting-provider",
        attemptsUsed: session.attemptsUsed + 1,
        liveCallCount: session.liveCallCount + (event.live === true ? 1 : 0),
        pending: {
          ...EMPTY_PENDING,
          model: event.model,
          live: event.live === true,
          promptHash: event.promptHash,
          promptVersion: event.promptVersion,
          feedbackHash: event.feedbackHash,
        },
      });
    }

    case "provider-failed": {
      if (session.status !== "awaiting-provider") illegal(session, event);
      return failAttempt(session, now, {
        failureReason: "provider-failure",
        gateOutcome: "not-run",
        pending,
        errorExcerpt: event.errorExcerpt,
      });
    }

    case "gate-not-run": {
      if (session.status !== "awaiting-provider") illegal(session, event);
      // event.errors are intentionally not stored: parser errors may echo response text.
      return failAttempt(session, now, {
        failureReason: event.reason,
        gateOutcome: "not-run",
        pending,
      });
    }

    case "proposal-parsed": {
      if (session.status !== "awaiting-provider") illegal(session, event);
      return {
        ...session,
        status: "awaiting-gate",
        pending: { ...pending, proposalHash: event.proposalHash },
      };
    }

    case "gate-completed": {
      if (session.status !== "awaiting-gate") illegal(session, event);
      if (event.passed !== true) {
        return failAttempt(session, now, {
          failureReason: "gate-failed",
          gateOutcome: "fail",
          pending,
          gateRunId: event.runId,
          failingCaseIds: event.failingCaseIds,
        });
      }
      const record: RepairAttemptRecord = {
        attempt: session.attemptsUsed,
        recordedAt: now,
        proposalHash: pending.proposalHash,
        promptHash: pending.promptHash,
        promptVersion: pending.promptVersion,
        model: pending.model,
        feedbackHash: pending.feedbackHash,
        live: pending.live,
        liveCallCount: session.liveCallCount,
        gateOutcome: "pass",
        gateRunId: event.runId,
        failureReason: null,
        sessionState: "gate-passed",
      };
      return next(session, {
        status: "gate-passed",
        lastFeedbackHash: pending.feedbackHash,
        lastFailureReason: null,
        attempts: [...session.attempts, record],
      });
    }

    default:
      return illegal(session, event as RepairEvent, "unknown event type");
  }
}

const shortHash = (h: string | null): string => (h === null ? "none" : h.slice(0, 12));

/**
 * Pure text render for the CLI/UI. Prints hashes, ids and reason codes only;
 * never prompt/response/report text. Never describes a repaired draft as
 * trusted, verified or safe, and never claims approval occurred.
 */
export function repairSummary(session: RepairSession): string {
  const lines: string[] = [];
  lines.push(`Repair session ${session.sessionId} for rule ${session.ruleContentHash.slice(0, 12)}`);
  for (const a of session.attempts) {
    lines.push(
      `  attempt ${a.attempt}/${session.maxAttempts}: prompt ${shortHash(a.promptHash)}, model ${a.model ?? "none"}, ` +
        `${a.live ? "live" : "replayed"}`,
    );
    const ids = a.failingCaseIds && a.failingCaseIds.length > 0 ? ` (failing cases: ${a.failingCaseIds.join(", ")})` : "";
    const why = a.gateNotRunReason !== undefined && a.gateOutcome === "not-run" ? ` (${a.gateNotRunReason})` : "";
    lines.push(`    gate: ${a.gateOutcome}${ids}${why}`);
    lines.push(`    failure reason: ${a.failureReason ?? "none"}`);
  }
  lines.push(
    `Live AI calls in this session: ${session.liveCallCount}` +
      (session.liveCallCount === 0 ? " (fully replayed from recordings)" : ""),
  );
  lines.push("Report processing AI calls: 0");
  lines.push(`Attempts used: ${session.attemptsUsed}/${session.maxAttempts}`);
  switch (session.status) {
    case "gate-passed":
      lines.push(
        "Final state: gate-passed. The proposed draft passed the complete validation gate and is a validated draft " +
          "AWAITING HUMAN APPROVAL. No automatic approval occurred; the gate is necessary, not sufficient. " +
          "Review the changes and approve by name, or discard it.",
      );
      break;
    case "exhausted":
      lines.push(`Final state: exhausted. All ${session.maxAttempts} attempts were used without a gate pass. Human intervention is required: edit the draft by hand or abandon it.`);
      break;
    case "stalled":
      lines.push("Final state: stalled. Two consecutive attempts failed identically against the same feedback. Human intervention is required: edit the draft by hand or abandon it.");
      break;
    case "cancelled":
      lines.push("Final state: cancelled. The operator stopped the session. Human intervention is required: edit the draft by hand or abandon it.");
      break;
    default:
      lines.push(`State: ${session.status} (session still open; no rule has been approved).`);
  }
  return lines.join("\n");
}
