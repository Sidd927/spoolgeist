/**
 * engine.ts — The Deterministic Extraction Engine.
 *
 * The most safety-critical module in Spoolgeist. Executes an *active, approved*
 * ExtractionRule against a Report and produces a ProcessingResult.
 *
 * Core thesis enforced here:
 *   - Pure function of (Report, RuleRecord) — no AI, no network, no clock
 *     dependence, no randomness. Identical inputs produce byte-identical
 *     results (Property 2).
 *   - Every line is accounted for: extracted, ignored, or unexplained
 *     (Property 3). Unexplained content blocks acceptance (Property 1).
 *   - No partial extraction is ever presented as complete: unexplained
 *     lines -> Refusal; ambiguous/suspicious values -> Review; only fully
 *     explained, plausible content -> Accepted.
 *   - aiCallCount is the literal 0 on every return path (Property 9).
 *
 * Provenance: drafted by Kiro (task 5.1); safety fixes by Claude Code — full-line
 * matching for every classification, value/unit captured inside the full-line
 * match, tampered values and unit mismatches refuse, required measurements,
 * required header/footer lines (truncation), rule-hash recomputation,
 * input-size limits, exact-decimal plausibility.
 *
 * Determinism note on timestamps: ProcessingResult.processedAt is derived
 * from report.submittedAt (an input), NOT wall-clock time. This is what
 * makes repeat-processing byte-identical. The timestamp answers "when was
 * this report submitted", which is the only time the engine can speak to
 * without becoming non-deterministic.
 */

import {
  compileExpression,
  runExpression,
  runFullMatch,
  ExpressionTimeoutError,
  RE2JSSyntaxException,
  type CompiledExpression,
  type MatchResult,
} from "./expression-runner.js";
import { detectLayout } from "./layout-detector.js";
import { compareDecimal, isPlainDecimal, numberToDecimal } from "./decimal.js";
import { computeRuleHash } from "./rule-hash.js";
import { approvedArtifactDigest, parseLineTemplate, roleOf, ROLE_RULES, fieldProblem, policyHash, templateLiteralText, versionProblem, type FieldInfo, type FieldPolicy } from "./line-template.js";
import { canonicalJson } from "./rule-hash.js";
// Global in Node 16+ and browsers; declared locally because core uses `types: []`.
declare const performance: { now(): number };

import type {
  ExtractionRule,
  ExtractedValue,
  LineAccountingSummary,
  LineClassification,
  LineEntry,
  OffendingLine,
  OffendingReason,
  PlausibilityCheck,
  ProcessingResult,
  Provenance,
  Report,
  RuleRecord,
  SuspiciousItem,
} from "./types.js";

// ---------------------------------------------------------------------------
// Input limits (bound total work together with RE2's linear-time matching)
// ---------------------------------------------------------------------------

export const LIMITS = {
  maxLines: 300,
  maxLineLength: 400,
  maxChars: 40_000,
  /** Cumulative matching budget per report (post-hoc check between lines). */
  reportBudgetMs: 1_000,
} as const;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Thrown when processReport is called with a non-active rule. */
export class RuleNotActiveError extends Error {
  constructor(status: string) {
    super(
      "Cannot process a report under a rule that is not active (status: " +
        JSON.stringify(status) +
        "). Only active, approved rules may process reports.",
    );
    this.name = "RuleNotActiveError";
  }
}

/** Thrown when the rule's content hash does not match its approval record. */
export class IntegrityError extends Error {
  /** `detail` (D59): a full explanation for failures that are not a pair of hashes (versions, digest, policy). */
  constructor(storedHash: string, approvalHash: string, detail?: string) {
    super(
      detail !== undefined
        ? "Rule integrity failure: " + detail
        : "Rule integrity failure: contentHash (" +
        storedHash.slice(0, 12) +
        "...) does not match approvalRecord.ruleContentHash (" +
        approvalHash.slice(0, 12) +
        "...). The rule was modified after approval or the store is corrupted.",
    );
    this.name = "IntegrityError";
  }
}

/** Thrown when an extraction expression in an active rule is invalid RE2. */
export class RuleExpressionError extends Error {
  constructor(field: string, pattern: string, cause: unknown) {
    super(
      'Active rule contains invalid expression in "' +
        field +
        '": "' +
        pattern.slice(0, 60) +
        '" (' +
        (cause instanceof Error ? cause.message : String(cause)) +
        ")",
    );
    this.name = "RuleExpressionError";
  }
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

/** Result of classifying one report line. */
interface LineOutcome {
  entry: LineEntry;
}

/** A compiled extract classification with its compiled expressions. */
interface CompiledExtract {
  cls: Extract<LineClassification, { kind: "extract" }>;
  lineCompiled: CompiledExpression;
  index: number;
}

/** A compiled non-extract classification. */
interface CompiledOther {
  cls: Exclude<LineClassification, { kind: "extract" }>;
  lineCompiled: CompiledExpression;
  classificationId: string;
  index: number;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Processes a Report under the given active approved rule.
 *
 * @param report The submitted report.
 * @param ruleRecord The rule record to process under. MUST be status "active"
 *                   with a matching approval hash — enforced inside.
 * @returns A complete ProcessingResult in one of four states:
 *          accepted, refusal, review, or layout-mismatch.
 *
 * @throws {RuleNotActiveError} if ruleRecord.status !== "active".
 * @throws {IntegrityError} if the rule's hash doesn't match its approval.
 * @throws {RuleExpressionError} if the rule contains invalid RE2 expressions.
 */
export function processReport(
  report: Report,
  ruleRecord: RuleRecord,
): ProcessingResult {
  // --- Guard 1: only active rules may process ------------------------------
  if (ruleRecord.status !== "active") {
    throw new RuleNotActiveError(ruleRecord.status);
  }

  // --- Guard 2: approval hash must bind to the exact current rule ----------
  const approval = ruleRecord.approvalRecord;
  if (!approval || approval.ruleContentHash !== ruleRecord.contentHash) {
    // A missing approvalRecord on an "active" rule is an integrity failure:
    // the lifecycle contract requires an approval for activation.
    throw new IntegrityError(
      ruleRecord.contentHash,
      approval?.ruleContentHash ?? "<missing approval record>",
    );
  }

  // --- Guard 2b: the rule object itself must still hash to contentHash ------
  // (catches a rule edited in memory/storage after approval)
  const recomputed = computeRuleHash(ruleRecord.rule);
  if (recomputed !== ruleRecord.contentHash) {
    throw new IntegrityError(recomputed, ruleRecord.contentHash);
  }

  // Guard 2d: the field policy is bound by hash to the approval, and its declared part must be the record's
  // human declarations: a policy cannot be loosened without voiding the approval.
  const policy = approval.fieldPolicy;
  const hasFields = ruleRecord.rule.lineClassifications.some((c) => (parseLineTemplate(c.lineMatchExpression, c.kind).fields?.length ?? 0) > 0);
  if (hasFields || policy !== undefined) {
    if (!policy || !approval.policyHash) {
      throw new IntegrityError("", "", "this approval predates field policies; re-validate and re-approve");
    }
    if (policyHash(policy) !== approval.policyHash) throw new IntegrityError(policyHash(policy), approval.policyHash);
    if (canonicalJson(policy.declared) !== canonicalJson(ruleRecord.fieldDeclarations ?? {})) {
      throw new IntegrityError("", "", "the approved field declarations differ from the record's");
    }
    // (D59) The approval must be for THIS engine's grammar and role semantics, and the approved-artifact digest must
    // bind exactly this rule and this policy. (D60) Confirmed optional items must be the record's own.
    const vp = versionProblem(policy);
    if (vp) throw new IntegrityError("", "", vp + "; re-validate and re-approve");
    if (approval.artifactDigest !== approvedArtifactDigest(ruleRecord.contentHash, approval.policyHash)) {
      throw new IntegrityError("", "", "the approved-artifact digest does not match this rule and policy");
    }
    if (canonicalJson(policy.optional) !== canonicalJson(ruleRecord.optionalConfirmed ?? [])) {
      throw new IntegrityError("", "", "the approved optional items differ from the record's");
    }
  }
  return runRule(report, ruleRecord.rule, ruleRecord.contentHash, true, policy);
}

/**
 * Evaluates a NOT-YET-APPROVED rule against a report, for the validation gate
 * only ("proposal evaluation mode" in the design). It skips the lifecycle
 * guards (status/approval) but runs exactly the same matching logic as
 * processReport. The app's processing path never calls this.
 */
export function evaluateProposal(report: Report, rule: ExtractionRule, policy?: FieldPolicy): ProcessingResult {
  return runRule(report, rule, computeRuleHash(rule), false, policy);
}

/**
 * Processes a report against a registry: picks the first ACTIVE rule whose
 * layout matches, then runs processReport (all guards apply). If no active
 * rule matches, returns layout-mismatch with every line unexplained.
 */
export function processWithRegistry(
  report: Report,
  records: readonly RuleRecord[],
): ProcessingResult {
  let matched: RuleRecord | null;
  try {
    matched = detectLayout(report, records);
  } catch (e) {
    if (e instanceof RE2JSSyntaxException) {
      throw new RuleExpressionError("layoutMatchExpression", "<registry>", e);
    }
    throw e;
  }
  if (matched === null) return mismatchResult(report, null);
  return processReport(report, matched);
}

interface RuleRef {
  rule: ExtractionRule;
  contentHash: string;
}

/**
 * (D52, Claude Code, 4 Dec 2026) `strict` (active rules) executes only line templates and throws for anything else. Proposal
 * evaluation (the gate) falls back to the raw pattern for a non-template classification so the gate can still
 * report what the draft does; the gate fails such a draft in its own LS-template case.
 */
function runRule(report: Report, rule: ExtractionRule, contentHash: string, strict: boolean, policy?: FieldPolicy): ProcessingResult {
  const fieldInfo = new Map<number, FieldInfo[]>();
  const ruleRecord: RuleRef = { rule, contentHash };

  // --- Guard 2c: input size limits -> Refusal (never partial processing) ---
  const tooLarge = inputTooLarge(report);
  if (tooLarge !== null) {
    return tooLargeRefusal(report, ruleRecord, tooLarge);
  }

  // --- Guard 3: the report must match this rule's layout -------------------
  let layoutCompiled: CompiledExpression;
  try {
    layoutCompiled = compileExpression(rule.layoutMatchExpression);
  } catch (e) {
    throw new RuleExpressionError("layoutMatchExpression", rule.layoutMatchExpression, e);
  }
  if (runExpression(layoutCompiled, report.lines.join("\n")) === null) {
    return mismatchResult(report, ruleRecord);
  }

  // --- Compile all classification expressions up front ---------------------
  // Any invalid expression is a rule-integrity error, surfaced BEFORE any
  // partial processing occurs.
  const compiledExtracts: CompiledExtract[] = [];
  const compiledOthers: CompiledOther[] = [];

  ruleRecord.rule.lineClassifications.forEach((cls, index) => {
    if (cls.kind === "extract") {
      const lineCompiled = mustCompile(
        "lineMatchExpression",
        templateSource(cls, index, strict, fieldInfo),
        index,
      );
      const groups = lineCompiled._compiled.namedGroups();
      if (!("value" in groups) || (cls.expectedUnit !== undefined && !("unit" in groups))) {
        throw new RuleExpressionError(
          "lineClassifications[" + index + "].lineMatchExpression",
          cls.lineMatchExpression,
          new Error(
            cls.expectedUnit !== undefined
              ? 'extract pattern must contain named groups "value" and "unit"'
              : 'extract pattern must contain a named group "value"',
          ),
        );
      }
      compiledExtracts.push({ cls, lineCompiled, index });
    } else {
      const lineCompiled = mustCompile(
        "lineMatchExpression",
        templateSource(cls, index, strict, fieldInfo),
        index,
      );
      compiledOthers.push({
        cls,
        lineCompiled,
        classificationId: cls.kind + "[" + index + "]",
        index,
      });
    }
  });

  // Unified ordered list of compiled classifications (preserves rule order).
  const allCompiled: Array<
    | { kind: "extract"; ce: CompiledExtract }
    | { kind: "other"; co: CompiledOther }
  > = [];
  const mergeExtracts = [...compiledExtracts];
  const mergeOthers = [...compiledOthers];
  // Rebuild original order: iterate the rule's classifications and pull
  // from the right compiled list.
  {
    let ei = 0;
    let oi = 0;
    for (const cls of ruleRecord.rule.lineClassifications) {
      if (cls.kind === "extract") {
        allCompiled.push({ kind: "extract", ce: mergeExtracts[ei]! });
        ei++;
      } else {
        allCompiled.push({ kind: "other", co: mergeOthers[oi]! });
        oi++;
      }
    }
  }

  // --- Classification phase: every line must be accounted for -------------
  const outcomes: LineOutcome[] = [];
  const extractedValues: ExtractedValue[] = [];
  const offendingLines: OffendingLine[] = [];
  const suspiciousItems: SuspiciousItem[] = [];
  const seenMeasurementLines = new Map<string, number[]>();
  // Template (non-result) lines per classification, to detect a fixed-text
  // pattern matching DIFFERENT text twice (e.g. a second patient-ID line).
  const templateLines = new Map<string, { lineNumber: number; content: string }[]>();

  const budgetStart = performance.now();
  for (let lineNumber = 0; lineNumber < report.lines.length; lineNumber++) {
    const lineContent = report.lines[lineNumber] ?? "";
    if (performance.now() - budgetStart > LIMITS.reportBudgetMs) {
      return timeoutRefusal(
        report,
        ruleRecord,
        lineNumber,
        new ExpressionTimeoutError("<report budget>", LIMITS.reportBudgetMs),
      );
    }

    // First matching classification wins for this line.
    let winner:
      | { kind: "extract"; ce: CompiledExtract }
      | { kind: "other"; co: CompiledOther }
      | undefined;
    let winnerMatch: MatchResult | null = null;

    for (const candidate of allCompiled) {
      let lineMatch: MatchResult | null;
      try {
        // FULL match: the classification must explain the entire line.
        lineMatch = runFullMatch(
          candidate.kind === "extract"
            ? candidate.ce.lineCompiled
            : candidate.co.lineCompiled,
          lineContent,
        );
      } catch (e) {
        if (e instanceof ExpressionTimeoutError) {
          return timeoutRefusal(
            report,
            ruleRecord,
            lineNumber,
            e as ExpressionTimeoutError,
          );
        }
        throw e;
      }
      if (lineMatch !== null) {
        winner = candidate;
        winnerMatch = lineMatch;
        break;
      }
    }

    if (winner === undefined) {
      // Unexplained content: record it; the report cannot be accepted.
      offendingLines.push({
        lineNumber,
        content: lineContent,
        reason: "unexplained",
        detail:
          "This line is not covered by any classification in the active rule. " +
          "It cannot be accounted for, so the report cannot be accepted.",
      });
      outcomes.push({
        entry: {
          lineNumber,
          content: lineContent,
          classification: "unexplained",
          reason: "unexplained",
        },
      });
      continue;
    }

    // Every variable field must satisfy its type and the approved field policy, or the line is unexplained.
    {
      const idx = winner.kind === "extract" ? winner.ce.index : winner.co.index;
      const bad = fieldViolation(fieldInfo.get(idx) ?? [], winnerMatch!, idx, policy);
      if (bad !== null) {
        offendingLines.push({ lineNumber, content: lineContent, reason: "unexplained", detail: "The line has the approved shape, but " + bad + ". A field may only hold what the approved field policy allows." });
        outcomes.push({ entry: { lineNumber, content: lineContent, classification: "unexplained", reason: "unexplained" } });
        if (winner.kind === "extract") {
          const seen = seenMeasurementLines.get(winner.ce.cls.measurementId) ?? [];
          seen.push(lineNumber);
          seenMeasurementLines.set(winner.ce.cls.measurementId, seen);
        }
        continue;
      }
    }

    if (winner.kind === "extract") {
      const ce = winner.ce;
      const outcome = applyExtract(
        ce,
        winnerMatch!,
        lineNumber,
        lineContent,
        extractedValues,
        seenMeasurementLines,
        offendingLines,
      );
      outcomes.push({ entry: { ...outcome, ...(outcome.classification === "extracted" ? fieldsOf(winnerMatch!) : {}) } });
    } else {
      const co = winner.co;
      const seenTemplate = templateLines.get(co.classificationId) ?? [];
      seenTemplate.push({ lineNumber, content: lineContent });
      templateLines.set(co.classificationId, seenTemplate);
      // header / footer / ignore all count as "ignored" in accounting.
      outcomes.push({
        entry: {
          lineNumber,
          content: lineContent,
          classification: "ignored",
          classificationId: co.classificationId,
          matchedKind: co.cls.kind,
          ...fieldsOf(winnerMatch!),
        },
      });
    }
  }

  // (D60) An item the rule proposes as optional is optional only if a named reviewer confirmed it in the approved
  // policy. Without that confirmation it is REQUIRED: AI-proposed optionality never takes effect on its own.
  const confirmed = (key: string) => policy?.optional.includes(key) === true;
  const notes: { kind: "optional-line-absent" | "optional-measurement-absent"; classificationId: string; detail: string }[] = [];

  // --- Required measurements: an absent required line refuses the report ---
  for (const ce of compiledExtracts) {
    const optional = ce.cls.required === false && confirmed(`measurement:${ce.index}`);
    if (optional && !seenMeasurementLines.has(ce.cls.measurementId)) {
      notes.push({ kind: "optional-measurement-absent", classificationId: "extract[" + ce.index + "]",
        detail: 'The measurement "' + ce.cls.measurementName + '" is absent. A named reviewer confirmed it as optional; its absence is shown, not hidden.' });
      continue;
    }
    if (!optional && !seenMeasurementLines.has(ce.cls.measurementId)) {
      offendingLines.push({
        lineNumber: -1,
        content: "",
        reason: "missing-measurement",
        detail:
          'Required measurement "' +
          ce.cls.measurementName +
          '" was not found on any fully explained line (absent, or present ' +
          "but altered). A report without it cannot be accepted." +
          (ce.cls.required === false ? " (The rule proposes it as optional, but no reviewer confirmed that, so it is required.)" : ""),
      });
    }
  }

  // --- Required structural lines: every header/footer classification must appear ---
  // A printout cut off before its end marker (or missing its title block) is incomplete even when every
  // result line is present: whatever followed the cut is unknown. (Claude Code, 3 Dec 2026.)
  for (const co of compiledOthers) {
    const role = roleOf(co.cls);
    if (role === "blank") continue;
    const proposedOptional = !ROLE_RULES[role].required;
    if (templateLines.has(co.classificationId)) continue;
    if (proposedOptional && confirmed(`line:${co.index}`)) {
      notes.push({ kind: "optional-line-absent", classificationId: co.classificationId,
        detail: "The optional " + role + " line \"" + templateLiteralText(co.cls.lineMatchExpression, co.cls.kind) + "\" does not appear in this printout. A named reviewer confirmed it as optional; its absence is shown." });
      continue;
    }
    // (D60) A line only the AI proposed as optional is named by its role and printed text, not as a cut-off end.
    if (proposedOptional) {
      offendingLines.push({ lineNumber: -1, content: "", reason: "missing-structural-line",
        detail: "A " + role + " line required by the approved rule (\"" + templateLiteralText(co.cls.lineMatchExpression, co.cls.kind) + "\") does not appear in the report. " +
          "The rule proposes this line as optional, but no reviewer confirmed that, so it is required; an incomplete report cannot be accepted." });
      continue;
    }
    offendingLines.push({
      lineNumber: -1,
      content: "",
      reason: "missing-structural-line",
      detail:
        "A " + (co.cls.kind === "ignore" ? "header" : co.cls.kind) + " line required by the approved rule (pattern " +
        JSON.stringify(co.cls.lineMatchExpression) + ") does not appear in the report. " +
        (co.cls.kind === "footer" ? "The printout may have been cut off before its end; " : "The start of the printout may be missing; ") +
        "an incomplete report cannot be accepted.",
    });
  }

  // --- Line accounting invariant (Property 3) -------------------------------
  const summary = buildSummary(outcomes, report.lines.length);

  // --- Unexplained content or any offending line blocks acceptance ---------
  if (summary.unexplainedLines > 0 || offendingLines.length > 0) {
    return {
      ...(notes.length ? { notes } : {}),
      reportId: report.id,
      processedAt: report.submittedAt,
      state: "refusal",
      ruleId: ruleRecord.rule.ruleId,
      ruleContentHash: ruleRecord.contentHash,
      aiCallCount: 0,
      extractedValues,
      lineAccountingSummary: summary,
      offendingLines,
      resolutionHint:
        "The report contains content the approved rule cannot fully explain " +
        "(unexplained lines, tampered values, unit mismatches, missing " +
        "measurements or missing header/footer lines). Nothing from it is treated as verified. Check the " +
        "highlighted lines: either the report was altered, or it comes from a " +
        "different source or layout version that needs its own rule.",
    };
  }

  // --- Plausibility phase ----------------------------------------------------
  for (const v of extractedValues) {
    if (v.plausibilityStatus === "out-of-range") {
      suspiciousItems.push({
        lineNumber: v.provenance.lineNumber,
        content: v.provenance.lineContent,
        suspicionKind: "out-of-range",
        detail:
          v.measurementName + " = " + v.rawValue +
          " is outside the plausible range in the approved rule. It may be a real " +
          "extreme value or a corrupted one; a human must decide.",
      });
    }
  }
  runPlausibilityChecks(
    extractedValues,
    ruleRecord.rule.plausibilityChecks,
    suspiciousItems,
  );

  // --- Duplicate measurement check (ambiguous -> Review) --------------------
  for (const [measurementId, lineNumbers] of seenMeasurementLines) {
    if (lineNumbers.length > 1) {
      const dupLine = lineNumbers[1] ?? lineNumbers[0] ?? 0;
      suspiciousItems.push({
        lineNumber: dupLine,
        content: report.lines[dupLine] ?? "",
        suspicionKind: "duplicate-measurement",
        detail:
          'Measurement "' +
          measurementId +
          '" appears on lines ' +
          lineNumbers.map((n) => n + 1).join(", ") +
          " (1-indexed). Which value is authoritative is ambiguous and " +
          "requires human review.",
      });
    }
  }

  // --- Template-line variation (ambiguous -> Review) ------------------------
  // A fixed-text pattern may repeat VERBATIM (separators, blank lines). If it
  // matches lines that say different things — two patient IDs, two
  // "verified by" footers — the printout is ambiguous about something the
  // rule treats as fixed, and a person must decide. (Claude Code, 1 Dec 2026:
  // found by probing the engine; see docs/WINNING_PLAYBOOK.md G1.)
  for (const seen of templateLines.values()) {
    const first = seen[0];
    if (!first) continue;
    for (const other of seen) {
      if (other.content === first.content) continue;
      suspiciousItems.push({
        lineNumber: other.lineNumber,
        content: other.content,
        suspicionKind: "template-variation",
        detail:
          "Line " + (other.lineNumber + 1) + " matches the same fixed-text pattern as line " +
          (first.lineNumber + 1) + " but says something different (" + JSON.stringify(other.content.trim()) +
          " vs " + JSON.stringify(first.content.trim()) + "). Which one is authoritative is ambiguous " +
          "and requires human review.",
      });
    }
  }

  // --- Suspicious content routes to Review, never Accepted ------------------
  if (suspiciousItems.length > 0) {
    return {
      ...(notes.length ? { notes } : {}),
      reportId: report.id,
      processedAt: report.submittedAt,
      state: "review",
      ruleId: ruleRecord.rule.ruleId,
      ruleContentHash: ruleRecord.contentHash,
      aiCallCount: 0,
      extractedValues,
      lineAccountingSummary: summary,
      suspiciousContent: suspiciousItems,
      resolutionHint:
        "One or more values are ambiguous, out of range, or mutually " +
        "inconsistent. A human must confirm them before they can be " +
        "treated as verified results.",
    };
  }

  // --- Accepted -------------------------------------------------------------
  return {
    ...(notes.length ? { notes } : {}),
    reportId: report.id,
    processedAt: report.submittedAt,
    state: "accepted",
    ruleId: ruleRecord.rule.ruleId,
    ruleContentHash: ruleRecord.contentHash,
    aiCallCount: 0,
    extractedValues,
    lineAccountingSummary: summary,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mustCompile(
  field: string,
  pattern: string,
  index: number,
): CompiledExpression {
  try {
    return compileExpression(pattern);
  } catch (e) {
    throw new RuleExpressionError(
      "lineClassifications[" + index + "]." + field,
      pattern,
      e,
    );
  }
}

/**
 * Applies an extract classification to a line that FULLY matched its
 * lineMatchExpression. The value (and unit) come from named groups of that
 * same full match, so the number that was captured is exactly the number the
 * pattern positioned — no second, independent search of the line.
 *
 * Fail-closed outcomes (the line becomes UNEXPLAINED and the report refuses):
 *   - the captured value is not a plain decimal ("tampered-value");
 *   - the captured unit differs from expectedUnit ("unit-mismatch").
 */
function applyExtract(
  ce: CompiledExtract,
  match: MatchResult,
  lineNumber: number,
  lineContent: string,
  extractedValues: ExtractedValue[],
  seenMeasurementLines: Map<string, number[]>,
  offendingLines: OffendingLine[],
): LineEntry {
  const cls = ce.cls;
  const classificationId = "extract[" + ce.index + "]";

  // Track the line for duplicate/required detection regardless of outcome.
  const seen = seenMeasurementLines.get(cls.measurementId) ?? [];
  seen.push(lineNumber);
  seenMeasurementLines.set(cls.measurementId, seen);

  const unexplained = (reason: OffendingReason, detail: string): LineEntry => {
    offendingLines.push({ lineNumber, content: lineContent, reason, detail });
    return {
      lineNumber,
      content: lineContent,
      classification: "unexplained",
      classificationId,
      reason,
    };
  };

  const rawValue = match.namedGroups.value ?? null;
  if (rawValue === null || !isPlainDecimal(rawValue)) {
    return unexplained(
      "tampered-value",
      'Line has the shape of measurement "' +
        cls.measurementName +
        '" but its value ' +
        (rawValue === null ? "is missing" : JSON.stringify(rawValue) + " is not a plain decimal number") +
        ". The value may be tampered or malformed; it is never guessed.",
    );
  }

  let unit: string | undefined;
  if (cls.expectedUnit !== undefined) {
    const printed = match.namedGroups.unit ?? null;
    if (printed !== cls.expectedUnit) {
      return unexplained(
        "unit-mismatch",
        'Measurement "' +
          cls.measurementName +
          '" was printed with unit ' +
          JSON.stringify(printed ?? "") +
          " but the approved rule expects " +
          JSON.stringify(cls.expectedUnit) +
          ". A unit change can silently change the meaning of a value.",
      );
    }
    unit = printed;
  }

  let plausibilityStatus: ExtractedValue["plausibilityStatus"] = "not-checked";
  if (cls.plausibleRange) {
    const lo = numberToDecimal(cls.plausibleRange.min);
    const hi = numberToDecimal(cls.plausibleRange.max);
    plausibilityStatus =
      compareDecimal(rawValue, lo) < 0 || compareDecimal(rawValue, hi) > 0
        ? "out-of-range"
        : "ok";
  }

  const vo = match.groupOffsets.value;
  const provenance: Provenance = {
    lineNumber,
    lineContent,
    matchedExpression: cls.lineMatchExpression,
    captureGroup: "value",
    startOffset: vo ? vo.start : -1,
    endOffset: vo ? vo.end : -1,
  };

  const extracted: ExtractedValue = {
    measurementId: cls.measurementId,
    measurementName: cls.measurementName,
    rawValue,
    ...(unit !== undefined ? { unit } : {}),
    plausibilityStatus,
    provenance,
  };
  extractedValues.push(extracted);

  return {
    lineNumber,
    content: lineContent,
    classification: "extracted",
    classificationId,
    matchedKind: "extract",
  };
}

/** Returns a description of the violated input limit, or null if within limits. */
export function inputTooLarge(report: Report): string | null {
  if (report.lines.length > LIMITS.maxLines) {
    return "report has " + report.lines.length + " lines (limit " + LIMITS.maxLines + ")";
  }
  let chars = 0;
  for (let i = 0; i < report.lines.length; i++) {
    const len = (report.lines[i] ?? "").length;
    if (len > LIMITS.maxLineLength) {
      return "line " + (i + 1) + " has " + len + " characters (limit " + LIMITS.maxLineLength + ")";
    }
    chars += len;
  }
  if (chars > LIMITS.maxChars) {
    return "report has " + chars + " characters (limit " + LIMITS.maxChars + ")";
  }
  return null;
}

/** Builds the accounting summary from per-line outcomes, checking invariants. */
function buildSummary(
  outcomes: readonly LineOutcome[],
  totalLines: number,
): LineAccountingSummary {
  let extracted = 0;
  let ignored = 0;
  let unexplained = 0;
  const lineBreakdown: LineEntry[] = outcomes.map((o) => {
    if (o.entry.classification === "extracted") extracted++;
    else if (o.entry.classification === "ignored") ignored++;
    else unexplained++;
    return o.entry;
  });

  if (totalLines !== outcomes.length) {
    throw new Error(
      "Line accounting internal error: totalLines (" +
        totalLines +
        ") != outcomes (" +
        outcomes.length +
        ")",
    );
  }

  const summary: LineAccountingSummary = {
    totalLines,
    extractedLines: extracted,
    ignoredLines: ignored,
    unexplainedLines: unexplained,
    lineBreakdown,
  };

  if (
    summary.totalLines !==
    summary.extractedLines + summary.ignoredLines + summary.unexplainedLines
  ) {
    throw new Error(
      "Line accounting invariant violated: " +
        summary.totalLines +
        " != " +
        summary.extractedLines +
        "+" +
        summary.ignoredLines +
        "+" +
        summary.unexplainedLines,
    );
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Plausibility checks (cross-value, from the rule's plausibilityChecks)
// ---------------------------------------------------------------------------

/**
 * Cross-value checks from the rule. These can only ADD review flags; they can
 * never make a report acceptable. Range checks are exact (decimal strings).
 * Ratio and mutual-consistency checks are tolerance heuristics and use
 * floating point on the printed decimals; any rounding error is ~1e-15
 * relative, far below the tolerances involved, and it can at worst move a
 * borderline report between "accepted" and "review" — never hide a line.
 */
function runPlausibilityChecks(
  extractedValues: readonly ExtractedValue[],
  checks: readonly PlausibilityCheck[],
  suspiciousItems: SuspiciousItem[],
): void {
  const byId = new Map<string, ExtractedValue>();
  for (const v of extractedValues) {
    if (!byId.has(v.measurementId)) byId.set(v.measurementId, v);
  }
  const num = (v: ExtractedValue) => Number(v.rawValue);

  for (const check of checks) {
    switch (check.kind) {
      case "range": {
        const p = check.parameters as { measurementId?: string; min?: number; max?: number };
        const v = p.measurementId ? byId.get(p.measurementId) : undefined;
        if (!v) continue;
        const below = p.min !== undefined && compareDecimal(v.rawValue, numberToDecimal(p.min)) < 0;
        const above = p.max !== undefined && compareDecimal(v.rawValue, numberToDecimal(p.max)) > 0;
        if (below || above) {
          suspiciousItems.push({
            lineNumber: v.provenance.lineNumber,
            content: v.provenance.lineContent,
            suspicionKind: "out-of-range",
            detail:
              v.measurementName + " = " + v.rawValue + " is outside [" +
              String(p.min ?? "-inf") + ", " + String(p.max ?? "inf") +
              "] (" + check.description + ").",
          });
        }
        break;
      }

      case "ratio": {
        const p = check.parameters as {
          numeratorId?: string; denominatorId?: string; expectedRatio?: number; tolerance?: number;
        };
        const n = p.numeratorId ? byId.get(p.numeratorId) : undefined;
        const d = p.denominatorId ? byId.get(p.denominatorId) : undefined;
        if (!n || !d || num(d) === 0) continue;
        const actual = num(n) / num(d);
        const expected = p.expectedRatio ?? 1;
        const tol = p.tolerance ?? 0.1;
        if (Math.abs(actual - expected) > tol * Math.abs(expected)) {
          suspiciousItems.push({
            lineNumber: n.provenance.lineNumber,
            content: n.provenance.lineContent,
            suspicionKind: "ratio-violation",
            detail:
              n.measurementName + " / " + d.measurementName + " = " + actual.toFixed(3) +
              ", expected about " + expected + " (±" + (tol * 100).toFixed(0) + "%). " +
              check.description,
          });
        }
        break;
      }

      case "mutual-consistency": {
        const p = check.parameters as { aId?: string; bId?: string; maxFactor?: number; relation?: "a<=b" };
        const a = p.aId ? byId.get(p.aId) : undefined;
        const b = p.bId ? byId.get(p.bId) : undefined;
        if (!a || !b) continue;
        let violated: boolean;
        let why: string;
        if (p.relation === "a<=b") {
          violated = compareDecimal(a.rawValue, b.rawValue) > 0;
          why = a.measurementName + " (" + a.rawValue + ") must not exceed " + b.measurementName + " (" + b.rawValue + ").";
        } else {
          const factor = p.maxFactor ?? 2;
          const x = Math.abs(num(a));
          const y = Math.abs(num(b));
          const ratio = x > y ? x / y : y / x;
          violated = !Number.isFinite(ratio) || ratio > factor;
          why = a.measurementName + " (" + a.rawValue + ") and " + b.measurementName + " (" + b.rawValue +
            ") differ by more than a factor of " + factor + ".";
        }
        if (violated) {
          suspiciousItems.push({
            lineNumber: a.provenance.lineNumber,
            content: a.provenance.lineContent,
            suspicionKind: "mutual-inconsistency",
            detail: why + " " + check.description,
          });
        }
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// State constructors for non-classified outcomes
// ---------------------------------------------------------------------------

function mismatchResult(
  report: Report,
  ruleRecord: RuleRef | null,
): ProcessingResult {
  const lineBreakdown: LineEntry[] = report.lines.map((content, i) => ({
    lineNumber: i,
    content,
    classification: "unexplained" as const,
  }));
  return {
    reportId: report.id,
    processedAt: report.submittedAt,
    state: "layout-mismatch",
    ...(ruleRecord ? { ruleId: ruleRecord.rule.ruleId, ruleContentHash: ruleRecord.contentHash } : {}),
    aiCallCount: 0,
    extractedValues: [],
    lineAccountingSummary: {
      totalLines: report.lines.length,
      extractedLines: 0,
      ignoredLines: 0,
      unexplainedLines: report.lines.length,
      lineBreakdown,
    },
    offendingLines: [
      {
        lineNumber: 0,
        content: report.lines[0] ?? "",
        reason: "layout-mismatch",
        detail: ruleRecord
          ? "The report does not satisfy this rule's layout condition."
          : "No active approved rule recognises this report's layout.",
      },
    ],
    resolutionHint:
      "This report does not match the active rule's layout. " +
      "If this is a new layout, use onboarding to draft a rule for it.",
  };
}

function timeoutRefusal(
  report: Report,
  ruleRecord: RuleRef,
  lineNumber: number,
  err: ExpressionTimeoutError,
): ProcessingResult {
  const lineBreakdown: LineEntry[] = report.lines.map((content, i) => ({
    lineNumber: i,
    content,
    classification: "unexplained" as const,
  }));
  return {
    reportId: report.id,
    processedAt: report.submittedAt,
    state: "refusal",
    ruleId: ruleRecord.rule.ruleId,
    ruleContentHash: ruleRecord.contentHash,
    aiCallCount: 0,
    extractedValues: [],
    lineAccountingSummary: {
      totalLines: report.lines.length,
      extractedLines: 0,
      ignoredLines: 0,
      unexplainedLines: report.lines.length,
      lineBreakdown,
    },
    offendingLines: [
      {
        lineNumber,
        content: report.lines[lineNumber] ?? "",
        reason: "timeout",
        detail:
          "Processing exceeded the time limit while matching line " +
          (lineNumber + 1) +
          ": " +
          err.message,
      },
    ],
    resolutionHint:
      "Matching exceeded the per-report time budget (checked between lines; " +
      "RE2 matching itself is linear-time). Nothing from this report is treated as verified.",
    timeoutOccurred: true,
  };
}

function tooLargeRefusal(
  report: Report,
  ruleRecord: RuleRef,
  detail: string,
): ProcessingResult {
  const lineBreakdown: LineEntry[] = report.lines.map((content, i) => ({
    lineNumber: i,
    content,
    classification: "unexplained" as const,
    reason: "input-too-large" as const,
  }));
  return {
    reportId: report.id,
    processedAt: report.submittedAt,
    state: "refusal",
    ruleId: ruleRecord.rule.ruleId,
    ruleContentHash: ruleRecord.contentHash,
    aiCallCount: 0,
    extractedValues: [],
    lineAccountingSummary: {
      totalLines: report.lines.length,
      extractedLines: 0,
      ignoredLines: 0,
      unexplainedLines: report.lines.length,
      lineBreakdown,
    },
    offendingLines: [
      {
        lineNumber: -1,
        content: "",
        reason: "input-too-large",
        detail: "Input exceeds processing limits: " + detail + ".",
      },
    ],
    resolutionHint:
      "The report is larger than any supported layout. It was not processed.",
  };
}

/** (D52, Claude Code, 4 Dec 2026) the RE2 actually executed for a classification. */
function templateSource(cls: LineClassification, index: number, strict: boolean, info: Map<number, FieldInfo[]>): string {
  const t = parseLineTemplate(cls.lineMatchExpression, cls.kind, cls.kind === "extract" ? cls.expectedUnit : undefined);
  if (t.ok) {
    info.set(index, t.fields ?? []);
    return t.re2!;
  }
  if (strict) {
    throw new RuleExpressionError("lineClassifications[" + index + "].lineMatchExpression", cls.lineMatchExpression, new Error("not a line template: " + t.errors.join("; ")));
  }
  return cls.lineMatchExpression;
}

/** (D54, Claude Code, 4 Dec 2026) every variable field of an explained line, captured for display. */
function fieldsOf(m: MatchResult): { fields?: { name: string; text: string; start: number; end: number }[] } {
  const fields = Object.keys(m.groupOffsets)
    .filter((k) => /^f[0-9]+$/.test(k) && m.groupOffsets[k]!.start >= 0)
    .map((k) => ({ name: k, text: m.namedGroups[k] ?? "", start: m.groupOffsets[k]!.start, end: m.groupOffsets[k]!.end }));
  return fields.length ? { fields } : {};
}

/** (D54, Claude Code, 4 Dec 2026) the first field of a matched line that its type or the approved policy does not allow, or null. */
function fieldViolation(info: readonly FieldInfo[], m: MatchResult, index: number, policy: FieldPolicy | undefined): string | null {
  for (const f of info) {
    const v = m.namedGroups[f.name];
    if (v === null || v === undefined) continue;
    const p = fieldProblem(index + ":" + f.name, v, policy);
    if (p !== null) return "field " + f.name + " " + p;
  }
  return null;
}
