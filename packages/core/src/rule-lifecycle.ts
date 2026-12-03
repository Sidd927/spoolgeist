/**
 * rule-lifecycle.ts — pure state transitions for rule records. Written by
 * Claude Code from the design's "Approval Lifecycle" section.
 *
 *   draft ─gate fail→ validation-failed ─modify→ draft
 *   draft ─gate pass→ validated ─approve (typed name)→ active
 *   active ─revoke→ revoked (no fallback: the layout has no rule until a new one is approved)
 *   any ─modify→ draft (new hash, evidence and approval cleared)
 *   active ─integrity check fails→ invalidated
 *
 * Every function returns a NEW record; nothing is mutated. Time is passed in
 * by the caller. AI output can only ever enter as a draft (Property 10).
 */
import { canonicalJson, computeRuleHash } from "./rule-hash.js";
import { approvedArtifactDigest, policyHash, parseLineTemplate, versionProblem, type FieldDeclarations } from "./line-template.js";

const sameName = (a: string | undefined, b: string) => (a ?? "").trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();
import type {
  ExtractionRule,
  ProposalSource,
  RuleEvent,
  RuleEventType,
  RuleRecord,
  RuleStatus,
  ValidationResult,
} from "./types.js";

export class LifecycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LifecycleError";
  }
}

function event(record: { history: readonly RuleEvent[] }, eventType: RuleEventType, timestamp: string, detail: string): RuleEvent {
  return { eventId: `${eventType}-${record.history.length + 1}`, eventType, timestamp, detail };
}

/** Creates a draft from a parsed proposal. The status is ALWAYS "draft". */
export function createDraft(rule: ExtractionRule, source: ProposalSource, now: string): RuleRecord {
  const base = { history: [] as RuleEvent[] };
  return {
    rule,
    proposalSource: source,
    contentHash: computeRuleHash(rule),
    status: "draft",
    history: [event(base, "created", now, `Draft created from ${source.kind} proposal`)],
  };
}

/**
 * Evidence is only usable if it is internally consistent: a gate run with no cases, or one whose overall
 * `passed` disagrees with its cases, is not evidence of anything. (Claude Code, 3 Dec 2026: a hand-built
 * `{passed: true}` result with failing or zero cases was accepted here before.)
 */
export function evidenceProblem(result: ValidationResult): string | null {
  if (!Array.isArray(result.cases) || result.cases.length === 0) return "validation evidence has no cases";
  const allPassed = result.cases.every((c) => c.passed === true);
  if (result.passed !== allPassed) return "validation evidence is inconsistent: its overall result disagrees with its cases";
  if (!result.cases.some((c) => c.caseId === "LS-00")) return "validation evidence lacks the clean-sample case (LS-00)";
  return null;
}

/** Records a gate run. The evidence must be for exactly this rule content. */
export function recordValidation(record: RuleRecord, result: ValidationResult, now: string): RuleRecord {
  if (record.status !== "draft" && record.status !== "validation-failed") {
    throw new LifecycleError(`cannot validate a rule in status "${record.status}"`);
  }
  const fresh = computeRuleHash(record.rule);
  if (fresh !== record.contentHash || result.ruleContentHash !== fresh) {
    throw new LifecycleError("validation evidence does not belong to this exact rule content");
  }
  const problem = evidenceProblem(result) ?? policyEvidenceProblem(record, result);
  if (problem) throw new LifecycleError(problem);
  const status: RuleStatus = result.passed ? "validated" : "validation-failed";
  const failed = result.cases.filter((c) => !c.passed).map((c) => c.caseId);
  return {
    ...record,
    status,
    validationRunId: result.runId,
    history: [
      ...record.history,
      event(record, result.passed ? "validation-passed" : "validation-failed", now,
        result.passed ? `All ${result.cases.length} gate cases passed (run ${result.runId})` : `Failed cases: ${failed.join(", ")}`),
    ],
  };
}

export interface ApprovalCheck {
  ok: boolean;
  reasons: string[];
}

/** Both gates required: passed validation for this exact content AND a named human. */
export function canApprove(record: RuleRecord, validation: ValidationResult | undefined): ApprovalCheck {
  const reasons: string[] = [];
  if (record.status !== "validated") reasons.push(`status is "${record.status}", not "validated"`);
  const fresh = computeRuleHash(record.rule);
  if (fresh !== record.contentHash) reasons.push("rule content changed since it was hashed");
  if (!validation) reasons.push("no validation evidence");
  else {
    if (validation.runId !== record.validationRunId) reasons.push("validation evidence is not the record's latest run");
    if (!validation.passed) reasons.push("validation did not pass");
    if (validation.ruleContentHash !== record.contentHash) reasons.push("validation evidence is for different rule content");
    const problem = evidenceProblem(validation) ?? policyEvidenceProblem(record, validation);
    if (problem) reasons.push(problem);
  }
  return { ok: reasons.length === 0, reasons };
}

export function approve(
  record: RuleRecord,
  validation: ValidationResult | undefined,
  approvedBy: string,
  scopeStatement: string,
  now: string,
): RuleRecord {
  const name = approvedBy.trim();
  const check = canApprove(record, validation);
  if (!name) check.reasons.push("approver name is required");
  // The person who decided what may vary is the person who approves it (or re-declares under their own name).
  if (Object.keys(record.fieldDeclarations ?? {}).length > 0 && !sameName(record.fieldDeclarationsBy, name)) {
    check.reasons.push(`the field declarations were made by ${JSON.stringify(record.fieldDeclarationsBy ?? "nobody named")}; the approver must be that person, or re-declare the fields under their own name`);
  }
  if (check.reasons.length) throw new LifecycleError("approval refused: " + check.reasons.join("; "));
  const approved: RuleRecord = {
    ...record,
    status: "active",
    approvalRecord: {
      approvedAt: now,
      approvedBy: name,
      ruleContentHash: record.contentHash,
      validationRunId: record.validationRunId!,
      scopeStatement,
      ...(validation!.fieldPolicy ? { fieldPolicy: validation!.fieldPolicy, policyHash: validation!.policyHash!, artifactDigest: approvedArtifactDigest(record.contentHash, validation!.policyHash!) } : {}),
    },
    history: [...record.history, event(record, "approved", now, `Approved by ${name}`)],
  };
  return { ...approved, history: [...approved.history, event(approved, "activated", now, "Activated in the same step as approval")] };
}

export function revoke(record: RuleRecord, by: string, reason: string, now: string): RuleRecord {
  if (record.status !== "active") throw new LifecycleError(`only active rules can be revoked (status "${record.status}")`);
  const name = by.trim();
  if (!name) throw new LifecycleError("revoker name is required");
  return {
    ...record,
    status: "revoked",
    invalidationReason: reason,
    history: [...record.history, event(record, "revoked", now, `Revoked by ${name}: ${reason}. No fallback rule is activated.`)],
  };
}

/** (D54, Claude Code, 4 Dec 2026) the gate must have run under exactly the record's human declarations, and its policy hash must hold. */
function policyEvidenceProblem(record: RuleRecord, result: ValidationResult): string | null {
  if (!result.fieldPolicy) return null;
  if (result.policyHash !== policyHash(result.fieldPolicy)) return "validation evidence: field policy does not match its hash";
  if (canonicalJson(result.fieldPolicy.declared) !== canonicalJson(record.fieldDeclarations ?? {})) return "validation evidence was produced under different field declarations";
  if (canonicalJson(result.fieldPolicy.optional ?? []) !== canonicalJson(record.optionalConfirmed ?? [])) return "validation evidence was produced under different optional-item confirmations";
  const vp = versionProblem(result.fieldPolicy);
  if (vp) return "validation evidence is stale: " + vp;
  return null;
}

/**
 * (D54, Claude Code, 4 Dec 2026) a HUMAN declares which slots may vary. The rule text is unchanged (its hash and the AI proposal's
 * provenance stay intact), but the record returns to draft: evidence and approval no longer apply.
 */
export function declareFields(record: RuleRecord, declarations: FieldDeclarations, by: string, now: string, optionalConfirmed: readonly string[] = []): RuleRecord {
  if (record.status === "revoked") throw new LifecycleError("a revoked rule cannot be changed; draft a new one");
  if (by.trim().length < 3) throw new LifecycleError("the person declaring fields must give their name (3 characters or more) first");
  const { validationRunId: _v, approvalRecord: _a, invalidationReason: _i, optionalConfirmed: _o, ...rest } = record;
  void _v; void _a; void _i; void _o;
  const keys = Object.keys(declarations).sort();
  const optional = [...new Set(optionalConfirmed)].sort();
  return {
    ...rest,
    fieldDeclarations: declarations,
    fieldDeclarationsBy: by.trim(),
    ...(optional.length ? { optionalConfirmed: optional } : {}),
    status: "draft",
    history: [...record.history, event(record, "modified", now,
      `Review decisions by ${by.trim()} for rule ${record.contentHash.slice(0, 12)}: field declarations ${keys.length ? keys.map((k) => `${k}=${declarations[k]!.type}`).join(", ") : "none (every slot fixed)"}; optional items confirmed ${optional.length ? optional.join(", ") : "none (every proposed optional item is required)"}; previous evidence and approval no longer apply`)],
  };
}

/** Any edit produces a new draft: new hash, evidence and approval cleared. */
export function modify(record: RuleRecord, rule: ExtractionRule, now: string, why: string): RuleRecord {
  if (record.status === "revoked") throw new LifecycleError("a revoked rule cannot be modified; draft a new one");
  // Declarations name slots by position; a changed rule may renumber them, so a human must declare again.
  const { validationRunId: _v, approvalRecord: _a, invalidationReason: _i, fieldDeclarations: _d, optionalConfirmed: _o, ...rest } = record;
  void _v; void _a; void _i; void _d; void _o;
  return {
    ...rest,
    rule,
    contentHash: computeRuleHash(rule),
    status: "draft",
    history: [...record.history, event(record, "modified", now, `Modified (${why}); previous evidence and approval no longer apply`)],
  };
}

/** Re-hashes on load; a mismatch invalidates the record (storage tampering). */
export function verifyIntegrity(record: RuleRecord, now: string): RuleRecord {
  const fresh = computeRuleHash(record.rule);
  const ap = record.approvalRecord;
  // Integrity FIRST: a record whose rule or approval no longer matches its hashes was tampered with or corrupted,
  // and must be reported as such, never mistaken for a migration case below.
  const intact = fresh === record.contentHash && (record.status !== "active" || ap?.ruleContentHash === record.contentHash);
  // Migration: an INTACT active rule approved before line templates or field policies cannot run any more. It is
  // invalidated with a reason that says what to do, instead of failing at processing time.
  if (record.status === "active" && intact) {
    const notTemplate = record.rule.lineClassifications.find((c) => !parseLineTemplate(c.lineMatchExpression, c.kind, c.kind === "extract" ? c.expectedUnit : undefined).ok);
    const hasFields = record.rule.lineClassifications.some((c) => (parseLineTemplate(c.lineMatchExpression, c.kind).fields?.length ?? 0) > 0);
    // A policy that still matches its own hash and the record's declarations is INTACT; if it was made under other
    // semantics versions (or before versions were recorded), that is a migration case, not tampering (D59).
    const policyIntact = !!ap?.fieldPolicy && ap.policyHash === policyHash(ap.fieldPolicy) && canonicalJson(ap.fieldPolicy.declared) === canonicalJson(record.fieldDeclarations ?? {});
    const reason = notTemplate ? "rule-not-a-line-template"
      : hasFields && !ap?.fieldPolicy ? "approval-predates-field-policy"
      : policyIntact && versionProblem(ap!.fieldPolicy!) ? "approval-predates-current-semantics"
      : null;
    if (reason) {
      return {
        ...record,
        status: "invalidated",
        invalidationReason: reason,
        history: [...record.history, event(record, "invalidated", now, reason === "rule-not-a-line-template"
          ? "The rule is not a line template under the current engine; it cannot run. Draft or repair a new version."
          : reason === "approval-predates-field-policy"
            ? "Approved before field policies existed; it cannot run. Re-review it: declare what varies, run the gate, approve."
            : "Approved under other grammar or role-semantics versions (" + versionProblem(ap!.fieldPolicy!) + "); it cannot run. Re-review it: confirm what varies and what is optional, run the gate, approve.")],
      };
    }
  }
  const policyOk = !ap?.fieldPolicy || (ap.policyHash === policyHash(ap.fieldPolicy)
    && canonicalJson(ap.fieldPolicy.declared) === canonicalJson(record.fieldDeclarations ?? {})
    && canonicalJson(ap.fieldPolicy.optional ?? []) === canonicalJson(record.optionalConfirmed ?? [])
    && ap.artifactDigest === approvedArtifactDigest(record.contentHash, ap.policyHash));
  const approvalOk = record.status !== "active" || (ap?.ruleContentHash === record.contentHash && policyOk);
  if (fresh === record.contentHash && approvalOk) return record;
  if (record.status === "invalidated" || record.status === "revoked") return record;
  return {
    ...record,
    status: "invalidated",
    invalidationReason: "storage-integrity-error",
    history: [...record.history, event(record, "invalidated", now, "Stored rule no longer matches its hash or approval; invalidated")],
  };
}
