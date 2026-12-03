/** Unit tests for the gate feedback serializer (Kiro, spec: ai-repair-loop task 1.2). */
import { describe, it, expect } from "vitest";
import { runValidationGate } from "../validation-gate.js";
import {
  serializeGateFeedback, feedbackToPromptLines, feedbackHash, FeedbackTooLargeError,
  MAX_FEEDBACK_ITEMS, MAX_FEEDBACK_CHARS,
} from "../repair-feedback.js";
import type { ProcessingResult, ValidationCase, ValidationResult } from "../types.js";
import { CBC_LINES, cbcRule } from "./fixtures.js";

const BMP = ["BASIC METABOLIC PANEL  *** SYNTHETIC ***", "NA   140  mmol/L", "END OF REPORT"];
const ranAt = "2026-11-28T12:00:00.000Z";

function realRun(): ValidationResult {
  const base = cbcRule();
  const loose = {
    ...base,
    lineClassifications: [...base.lineClassifications, { kind: "ignore" as const, reason: "anything else", lineMatchExpression: ".*" }],
  };
  return runValidationGate({ rule: loose, sampleLines: CBC_LINES, otherLayoutSamples: [{ layoutId: "bmp", lines: BMP }], ranAt });
}

function emptyResult(state: ProcessingResult["state"] = "accepted", extra: Partial<ProcessingResult> = {}): ProcessingResult {
  return {
    reportId: "x", processedAt: "1970-01-01T00:00:00.000Z", state, aiCallCount: 0, extractedValues: [],
    lineAccountingSummary: { totalLines: 0, extractedLines: 0, ignoredLines: 0, unexplainedLines: 0, lineBreakdown: [] },
    ...extra,
  };
}

function mkCase(caseId: string, passed = false, over: Partial<ValidationCase> = {}): ValidationCase {
  return {
    caseId, caseLabel: `label ${caseId}`, property: "P1", kind: caseId.startsWith("BL") ? "baseline" : "layout-specific",
    reportContent: "RAW REPORT", passed, expectedState: "refusal", observedState: "accepted",
    observedResult: emptyResult(), ...(passed ? {} : { failureDetail: "expected refusal, observed accepted" }), ...over,
  };
}

function mkResult(cases: ValidationCase[]): ValidationResult {
  return { runId: "run-x", ruleContentHash: "h".repeat(64), ranAt, passed: cases.every((c) => c.passed), cases, limitations: "" };
}

/** A hand-built LS-00 that provides attribution context. */
function ls00(): ValidationCase {
  return mkCase("LS-00", true, {
    observedResult: emptyResult("accepted", {
      extractedValues: [{ measurementId: "hgb" } as never],
      lineAccountingSummary: {
        totalLines: 3, extractedLines: 1, ignoredLines: 2, unexplainedLines: 0,
        lineBreakdown: [
          { lineNumber: 0, content: "a", classification: "ignored", classificationId: "header[0]" },
          { lineNumber: 2, content: "c", classification: "ignored", classificationId: "ignore[3]" },
        ],
      },
    }),
  });
}

describe("serializeGateFeedback", () => {
  it("yields one item per failing case of a real gate run, with true counts", () => {
    const r = realRun();
    expect(r.passed).toBe(false);
    const fb = serializeGateFeedback(r);
    const failing = r.cases.filter((c) => !c.passed);
    expect(fb.failingCaseCount).toBe(failing.length);
    expect(fb.totalCaseCount).toBe(r.cases.length);
    // Since D56: structural failures first, then gate order; whatever does not fit is counted in an OMITTED item.
    const STRUCTURAL = ["LS-template", "LS-unexercised"];
    const ordered = [...failing.filter((c) => STRUCTURAL.includes(c.caseId)), ...failing.filter((c) => !STRUCTURAL.includes(c.caseId))].map((c) => c.caseId);
    const listed = fb.items.filter((i) => i.caseId !== "OMITTED").map((i) => i.caseId);
    expect(listed).toEqual(ordered.slice(0, listed.length));
    const omitted = fb.items.find((i) => i.caseId === "OMITTED");
    expect(listed.length + (omitted ? Number(/^(\d+)/.exec(omitted.caseLabel)![1]) : 0)).toBe(failing.length);
    expect(fb.ruleContentHash).toBe(r.ruleContentHash);
    for (const it of fb.items) if (it.caseId !== "OMITTED") expect(it.failureDetail).not.toBe("");
  });

  it("yields zero items for a passing run", () => {
    const r = runValidationGate({ rule: cbcRule(), sampleLines: CBC_LINES, otherLayoutSamples: [{ layoutId: "bmp", lines: BMP }], ranAt });
    expect(r.passed).toBe(true);
    const fb = serializeGateFeedback(r);
    expect(fb.items).toEqual([]);
    expect(fb.failingCaseCount).toBe(0);
    expect(fb.totalCaseCount).toBe(r.cases.length);
  });

  it("attributes LS-<measurement>-* to the measurement when LS-00 confirms the id", () => {
    const fb = serializeGateFeedback(mkResult([ls00(), mkCase("LS-hgb-unit")]));
    expect(fb.items[0]?.component).toBe("measurement:hgb");
  });

  it("attributes LS-line<N>-* to the classification at that line (1-based N)", () => {
    const fb = serializeGateFeedback(mkResult([ls00(), mkCase("LS-line1-appended"), mkCase("LS-line3-varied-repeat")]));
    expect(fb.items.map((i) => i.component)).toEqual(["line:1:header[0]", "line:3:ignore[3]"]);
  });

  it("omits the component key for BL-*, unknown measurements, unresolvable lines, and missing LS-00", () => {
    const fb = serializeGateFeedback(mkResult([
      ls00(), mkCase("BL-02"), mkCase("BL-06-bmp"), mkCase("LS-zzz-unit"), mkCase("LS-line2-appended"), mkCase("LS-00"),
    ]));
    for (const it of fb.items) expect("component" in it).toBe(false);
    const noContext = serializeGateFeedback(mkResult([mkCase("LS-hgb-unit")]));
    expect("component" in noContext.items[0]!).toBe(false);
  });

  it("works on real gate case ids for a real failing run", () => {
    const fb = serializeGateFeedback(realRun());
    const bl02 = fb.items.find((i) => i.caseId === "BL-02");
    expect(bl02).toBeDefined();
    expect("component" in bl02!).toBe(false);
    const lineItem = fb.items.find((i) => /^LS-line\d+-/.test(i.caseId));
    if (lineItem) expect(lineItem.component).toMatch(/^line:\d+:[a-z]+\[\d+\]$/);
  });

  it("truncates to 20 items but reports the true failing count", () => {
    const cases = Array.from({ length: 30 }, (_, i) => mkCase(`BL-x${i}`));
    const fb = serializeGateFeedback(mkResult(cases));
    expect(fb.items).toHaveLength(MAX_FEEDBACK_ITEMS);
    expect(fb.failingCaseCount).toBe(30);
    expect(fb.totalCaseCount).toBe(30);
    expect(fb.items[0]?.caseId).toBe("BL-x0");
  });

  it("caps an oversized failureDetail with a visible marker instead of overflowing (D56)", () => {
    const fb = serializeGateFeedback(mkResult([mkCase("BL-big", false, { failureDetail: "x".repeat(MAX_FEEDBACK_CHARS) })]));
    expect(fb.items).toHaveLength(1);
    expect(fb.items[0]!.failureDetail.endsWith(" … [truncated]")).toBe(true);
    expect(fb.items[0]!.failureDetail.length).toBe(400 + " … [truncated]".length);
  });

  it("throws FeedbackTooLargeError when not even one item fits the character bound", () => {
    const big = mkCase("BL-big", false, { caseLabel: "x".repeat(MAX_FEEDBACK_CHARS) });
    expect(() => serializeGateFeedback(mkResult([big]))).toThrow(FeedbackTooLargeError);
    try {
      serializeGateFeedback(mkResult([big]));
    } catch (e) {
      expect((e as Error).name).toBe("FeedbackTooLargeError");
    }
  });

  it("never copies reportContent or observedResult (sentinel check)", () => {
    const c = mkCase("BL-02", false, {
      reportContent: "SENTINEL-REPORT-9f3a",
      observedResult: emptyResult("accepted", { resolutionHint: "SENTINEL-HINT-9f3a" }),
    });
    const fb = serializeGateFeedback(mkResult([c]));
    const json = JSON.stringify(fb) + feedbackToPromptLines(fb).join("\n");
    expect(json).not.toContain("SENTINEL-");
  });

  it("is deterministic", () => {
    const r = realRun();
    expect(JSON.stringify(serializeGateFeedback(r))).toBe(JSON.stringify(serializeGateFeedback(r)));
    expect(feedbackHash(serializeGateFeedback(r))).toBe(feedbackHash(serializeGateFeedback(r)));
  });
});

describe("feedbackToPromptLines", () => {
  it("emits one single-line bullet per item with newlines and backticks replaced", () => {
    const c = mkCase("BL-02", false, { caseLabel: "a\nb`c", failureDetail: "d\r\ne`f" });
    const lines = feedbackToPromptLines(serializeGateFeedback(mkResult([c])));
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/[\r\n`]/);
    expect(lines[0]).toContain("[BL-02]");
    expect(lines[0]).toContain("expected refusal, observed accepted");
  });
});
