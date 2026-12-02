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
 *    characters of canonical JSON. Over-size output throws; it is never silently
 *    shrunk past the item cap.
 *  - Component attribution is omit-don't-guess: an id that cannot be resolved
 *    against the clean run yields no `component` key.
 *  - Pure and deterministic: identical ValidationResult gives byte-identical
 *    feedback and hash. No clock, no randomness, no I/O.
 */
import type { ProcessingState, ValidationCase, ValidationResult } from "./types.js";
import { canonicalJson, sha256Hex } from "./rule-hash.js";

export const MAX_FEEDBACK_ITEMS = 20;
export const MAX_FEEDBACK_CHARS = 4096;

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

  const failing: readonly ValidationCase[] = result.cases.filter((c) => !c.passed);
  const items: GateFeedbackItem[] = failing.slice(0, MAX_FEEDBACK_ITEMS).map((c) => {
    const component = attributeComponent(c.caseId, measurementIds, lineClassIds);
    return {
      caseId: c.caseId,
      caseLabel: c.caseLabel,
      kind: c.kind,
      property: c.property,
      expectedState: c.expectedState,
      observedState: c.observedState,
      failureDetail: c.failureDetail ?? "",
      ...(component !== undefined ? { component } : {}),
    };
  });

  const fb: GateFeedback = {
    ruleContentHash: result.ruleContentHash,
    failingCaseCount: failing.length,
    totalCaseCount: result.cases.length,
    items,
  };
  const size = canonicalJson(fb).length;
  if (size > MAX_FEEDBACK_CHARS) throw new FeedbackTooLargeError(size);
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
