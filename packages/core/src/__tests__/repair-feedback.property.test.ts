/** Property tests for the gate feedback serializer (Kiro, spec: ai-repair-loop task 1.3). */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { serializeGateFeedback, feedbackToPromptLines, feedbackHash, MAX_FEEDBACK_ITEMS, MAX_FEEDBACK_CHARS } from "../repair-feedback.js";
import { canonicalJson } from "../rule-hash.js";
import type { ProcessingState, ProcessingResult, ValidationCase, ValidationResult } from "../types.js";

const SENTINEL = "ZZSENTINELZZ";
const states: ProcessingState[] = ["accepted", "refusal", "review", "layout-mismatch"];

const idArb = fc.oneof(
  fc.constantFrom("BL-01", "BL-02", "BL-06-bmp", "BL-08", "LS-00", "LS-hgb-unit", "LS-wbc-removed", "LS-line2-appended", "LS-line5-varied-repeat", "LS-zzz-unit"),
  fc.stringMatching(/^[A-Z]{2}-[a-z0-9-]{1,8}$/),
);

const resultOf = (extra: Partial<ProcessingResult>): ProcessingResult => ({
  reportId: "x", processedAt: "1970-01-01T00:00:00.000Z", state: "accepted", aiCallCount: 0, extractedValues: [],
  lineAccountingSummary: { totalLines: 0, extractedLines: 0, ignoredLines: 0, unexplainedLines: 0, lineBreakdown: [] },
  ...extra,
});

const caseArb: fc.Arbitrary<ValidationCase> = fc.record({
  caseId: idArb,
  caseLabel: fc.string({ maxLength: 40 }),
  detail: fc.string({ maxLength: 60 }),
  passed: fc.boolean(),
  expected: fc.constantFrom(...states),
  observed: fc.constantFrom(...states),
  prop: fc.constantFrom("P1", "P2", "P5", "P9"),
}).map((g): ValidationCase => ({
  caseId: g.caseId,
  caseLabel: g.caseLabel,
  property: g.prop,
  kind: g.caseId.startsWith("BL") ? "baseline" : "layout-specific",
  // Sentinels live ONLY in the payloads the serializer must never read.
  reportContent: SENTINEL + "-report",
  passed: g.passed,
  expectedState: g.expected,
  observedState: g.observed,
  observedResult: resultOf({ resolutionHint: SENTINEL + "-hint", offendingLines: [{ lineNumber: 1, content: SENTINEL + "-line", reason: "unexplained", detail: SENTINEL + "-d" }] }),
  ...(g.passed ? {} : { failureDetail: g.detail }),
}));

const resultArb: fc.Arbitrary<ValidationResult> = fc.array(caseArb, { maxLength: 40 }).map((cases) => ({
  runId: "run-p", ruleContentHash: "a".repeat(64), ranAt: "2026-11-28T12:00:00.000Z",
  passed: cases.every((c) => c.passed), cases, limitations: "",
}));

describe("Feature: ai-repair-loop, Property 7: Feedback is complete, bounded, and leak-free", () => {
  it("one item per failing case up to 20, true counts, bounded size, no payload leakage", () => {
    fc.assert(
      fc.property(resultArb, (r) => {
        const fb = serializeGateFeedback(r);
        const failing = r.cases.filter((c) => !c.passed);
        expect(fb.failingCaseCount).toBe(failing.length);
        expect(fb.totalCaseCount).toBe(r.cases.length);
        expect(fb.items.length).toBe(Math.min(failing.length, MAX_FEEDBACK_ITEMS));
        expect(canonicalJson(fb).length).toBeLessThanOrEqual(MAX_FEEDBACK_CHARS);
        fb.items.forEach((it, i) => {
          const c = failing[i]!;
          expect(it).toMatchObject({
            caseId: c.caseId, caseLabel: c.caseLabel, kind: c.kind, property: c.property,
            expectedState: c.expectedState, observedState: c.observedState, failureDetail: c.failureDetail ?? "",
          });
          // No LS-00 in these results, so no component can be determined.
          expect("component" in it).toBe(false);
        });
        expect(JSON.stringify(fb)).not.toContain(SENTINEL);
        expect(feedbackToPromptLines(fb).join("\n")).not.toContain(SENTINEL);
      }),
      { numRuns: 150 },
    );
  });
});

describe("Feature: ai-repair-loop, Property 6: serializer determinism", () => {
  it("serializing the same result twice is byte-identical with equal hash", () => {
    fc.assert(
      fc.property(resultArb, (r) => {
        const a = serializeGateFeedback(r);
        const b = serializeGateFeedback(r);
        expect(canonicalJson(a)).toBe(canonicalJson(b));
        expect(feedbackHash(a)).toBe(feedbackHash(b));
      }),
      { numRuns: 100 },
    );
  });
});

describe("Feature: ai-repair-loop, Property 12: feedback hash tracks the failing-case set", () => {
  it("results with different failing case ids hash differently", () => {
    fc.assert(
      fc.property(resultArb, resultArb, (r1, r2) => {
        const ids = (r: ValidationResult) => r.cases.filter((c) => !c.passed).map((c) => c.caseId).slice(0, MAX_FEEDBACK_ITEMS).join("|");
        fc.pre(ids(r1) !== ids(r2));
        expect(feedbackHash(serializeGateFeedback(r1))).not.toBe(feedbackHash(serializeGateFeedback(r2)));
      }),
      { numRuns: 100 },
    );
  });
});
