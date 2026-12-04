/**
 * Structured gate feedback for the AI repair loop (Kiro, spec: ai-repair-loop).
 *
 * Invariants enforced here:
 *  - Feedback is derived ONLY from the failing ValidationCases of a gate run.
 *    `reportContent` and `observedResult` are never copied. The single
 *    exception is the LS-00 case's `lineAccountingSummary` / `extractedValues`,
 *    read for IDS ONLY (classification ids, measurement ids) to attribute
 *    failures to a rule component.
 *  - Only the gate's own `caseLabel` and `failureDetail` text is passed through.
 *  - Output is bounded: at most MAX_FEEDBACK_ITEMS items and MAX_FEEDBACK_CHARS
 *    characters of canonical JSON. Since D56 (Claude Code, 4 Dec 2026) the complete
 *    gate always runs, so structural failures (LS-template, LS-unexercised) are
 *    listed first, each failureDetail is capped at DETAIL_CAP with a visible
 *    "… [truncated]" marker, and cases that do not fit are COUNTED in an explicit
 *    "OMITTED" summary item. Nothing is dropped silently. It still throws
 *    (FeedbackTooLargeError) if not even one item fits.
 *  - Component attribution is omit-don't-guess: an id that cannot be resolved
 *    against the clean run yields no `component` key.
 *  - Pure and deterministic: identical ValidationResult gives byte-identical
 *    feedback and hash. No clock, no randomness, no I/O.
 */
import type { ProcessingState, ValidationCase, ValidationResult } from "./types.js";
import { canonicalJson, sha256Hex } from "./rule-hash.js";

export const MAX_FEEDBACK_ITEMS = 20;
export const MAX_FEEDBACK_CHARS = 4096;
/** Per-item cap on failureDetail (D56); a longer detail is cut and marked "… [truncated]". */
export const DETAIL_CAP = 400;

export interface GateFeedbackItem {
  caseId: string;
  caseLabel: string;
  kind: "baseline" | "layout-specific";
  property: string;
  expectedState: ProcessingState;
  observedState: ProcessingState;
  failureDetail: string;
  /** "measurement:<id>" | "line:<n>:<classificationId>"; omitted when not determinable. */
  component?: string;
}

export interface GateFeedback {
  /** Hash of the FAILED proposal the cases describe. */
  ruleContentHash: string;
  failingCaseCount: number;
  totalCaseCount: number;
  /** At most MAX_FEEDBACK_ITEMS, in gate case order. */
  items: readonly GateFeedbackItem[];
}

export class FeedbackTooLargeError extends Error {
  constructor(public readonly size: number) {
    super(`Gate feedback is ${size} characters, over the ${MAX_FEEDBACK_CHARS} limit`);
    this.name = "FeedbackTooLargeError";
  }
}

const MEASUREMENT_SUFFIXES = ["removed", "nonnumeric", "appended", "duplicated", "implausible", "unit"] as const;
const LINE_CASE = /^LS-line(\d+)-(?:appended|varied-repeat)$/;

function attributeComponent(
  caseId: string,
  measurementIds: ReadonlySet<string>,
  lineClassIds: ReadonlyMap<number, string>,
): string | undefined {
  let measurement: string | undefined;
  for (const suffix of MEASUREMENT_SUFFIXES) {
    const tail = "-" + suffix;
    if (caseId.startsWith("LS-") && caseId.endsWith(tail)) {
      const id = caseId.slice(3, caseId.length - tail.length);
      if (measurementIds.has(id)) measurement = id;
    }
  }
  let line: string | undefined;
  const m = LINE_CASE.exec(caseId);
  if (m) {
    const n = Number(m[1]);
    const cid = lineClassIds.get(n);
    if (cid !== undefined) line = `line:${n}:${cid}`;
  }
  // Both shapes resolving at once is ambiguous: omit rather than guess.
  if (measurement !== undefined && line !== undefined) return undefined;
  if (measurement !== undefined) return `measurement:${measurement}`;
  return line;
}

export function serializeGateFeedback(result: ValidationResult): GateFeedback {
  const clean = result.cases.find((c) => c.caseId === "LS-00");
  const measurementIds = new Set<string>();
  const lineClassIds = new Map<number, string>();
  if (clean) {
    for (const v of clean.observedResult.extractedValues) measurementIds.add(v.measurementId);
    for (const e of clean.observedResult.lineAccountingSummary.lineBreakdown) {
      if (e.classificationId !== undefined) lineClassIds.set(e.lineNumber + 1, e.classificationId);
    }
  }

  // (D56, Claude Code, 4 Dec 2026) the complete gate always runs. Feedback lists structural failures first (they explain the rest),
  // then the others in gate order, as many as fit; anything left out is counted in an explicit summary item.
  const STRUCTURAL = new Set(["LS-template", "LS-unexercised"]);
  const allFailing: readonly ValidationCase[] = result.cases.filter((c) => !c.passed);
  const failing = [...allFailing.filter((c) => STRUCTURAL.has(c.caseId)), ...allFailing.filter((c) => !STRUCTURAL.has(c.caseId))];
  const toItem = (c: ValidationCase): GateFeedbackItem => {
    const component = attributeComponent(c.caseId, measurementIds, lineClassIds);
    return {
      caseId: c.caseId,
      caseLabel: c.caseLabel,
      kind: c.kind,
      property: c.property,
      expectedState: c.expectedState,
      observedState: c.observedState,
      // Capped per item so one case cannot crowd out the rest; the cut is marked, never silent.
      failureDetail: (c.failureDetail ?? "").length > DETAIL_CAP ? (c.failureDetail ?? "").slice(0, DETAIL_CAP) + " … [truncated]" : (c.failureDetail ?? ""),
      ...(component !== undefined ? { component } : {}),
    };
  };
  const summary = (omitted: number): GateFeedbackItem => ({
    caseId: "OMITTED", caseLabel: `${omitted} further failing case(s) not listed (feedback size limit); fix the cases above first`,
    kind: "baseline", property: "-", expectedState: "accepted", observedState: "refusal", failureDetail: "",
  });
  const items: GateFeedbackItem[] = [];
  const fits = (xs: GateFeedbackItem[], omitted: number) =>
    canonicalJson({ ruleContentHash: result.ruleContentHash, failingCaseCount: allFailing.length, totalCaseCount: result.cases.length, items: omitted ? [...xs, summary(omitted)] : xs }).length <= MAX_FEEDBACK_CHARS;
  for (const c of failing) {
    if (items.length >= MAX_FEEDBACK_ITEMS - 1) break;
    const next = [...items, toItem(c)];
    if (!fits(next, failing.length - next.length)) break;
    items.push(toItem(c));
  }
  if (items.length < failing.length) items.push(summary(failing.length - items.length));
  if (items.length === 1 && failing.length > 0 && items[0]!.caseId === "OMITTED") throw new FeedbackTooLargeError(canonicalJson(toItem(failing[0]!)).length);

  const fb: GateFeedback = {
    ruleContentHash: result.ruleContentHash,
    failingCaseCount: allFailing.length,
    totalCaseCount: result.cases.length,
    items,
  };
  return fb;
}

function oneLine(s: string): string {
  return s.replace(/[\r\n`\0]/g, " ");
}

export function feedbackToPromptLines(fb: GateFeedback): readonly string[] {
  return fb.items.map((it) => {
    const comp = it.component !== undefined ? ` ${oneLine(it.component)}` : "";
    return (
      `- [${oneLine(it.caseId)}]${comp} ${oneLine(it.caseLabel)}: ` +
      `expected ${it.expectedState}, observed ${it.observedState}` +
      (it.failureDetail !== "" ? `: ${oneLine(it.failureDetail)}` : "")
    );
  });
}

export function feedbackHash(fb: GateFeedback): string {
  return sha256Hex(canonicalJson(fb));
}
