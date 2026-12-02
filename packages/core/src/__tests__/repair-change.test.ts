/**
 * Tests for summarizeRuleChange / renderRuleChange (Kiro, spec: ai-repair-loop task 5.2, N4).
 * The app's loosenOnePattern is not importable from core, so it is mirrored by hand below.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { summarizeRuleChange, renderRuleChange, CHANGE_FOOTER, countCatchAlls } from "../repair-change.js";
import type { ExtractionRule, LineClassification } from "../types.js";
import { cbcRule } from "./fixtures.js";

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}
const edit = (fn: (r: ExtractionRule) => void): ExtractionRule => {
  const r = structuredClone(cbcRule());
  fn(r);
  return r;
};
const cls = (r: ExtractionRule, i: number) => r.lineClassifications[i] as Record<string, unknown>;
const codes = (b: ExtractionRule, a: ExtractionRule) => summarizeRuleChange(b, a).warnings.map((w) => w.code);
const BASE = cbcRule();
// index 5 = hgb extract, 3 = ignore rule line, 8 = footer

describe("N4: summarizeRuleChange basics", () => {
  it("identical rules: unchanged, no warnings, render says no pattern changes", () => {
    const s = summarizeRuleChange(BASE, structuredClone(BASE));
    expect(s.changed).toBe(false);
    expect(s.warnings).toEqual([]);
    const text = renderRuleChange(s);
    expect(text).toContain("No pattern changes");
    expect(text).toContain(CHANGE_FOOTER);
  });
  it("metadata differences are ignored", () => {
    const a = edit((r) => { (r.metadata as { createdAt: string }).createdAt = "2030-01-01T00:00:00.000Z"; });
    expect(summarizeRuleChange(BASE, a).changed).toBe(false);
  });
  it("changed pattern is listed by index (loosenOnePattern-style edit)", () => {
    const a = edit((r) => { cls(r, 8).lineMatchExpression = "END OF REPORT.*"; });
    const s = summarizeRuleChange(BASE, a);
    expect(s.changed).toBe(true);
    expect(s.classifications).toHaveLength(1);
    expect(s.classifications[0]).toMatchObject({ index: 8, change: "changed", beforeKind: "footer", afterKind: "footer" });
    expect(s.classifications[0]!.fields).toEqual([{ field: "lineMatchExpression", before: '"END OF REPORT"', after: '"END OF REPORT.*"' }]);
    expect(codes(BASE, a)).toEqual(["catch-all-added"]);
  });
  it("added and removed classifications are listed by index", () => {
    const added = edit((r) => { (r.lineClassifications as LineClassification[]).push({ kind: "header", lineMatchExpression: "X" }); });
    const sa = summarizeRuleChange(BASE, added);
    expect(sa.classifications.map((c) => [c.index, c.change])).toEqual([[9, "added"]]);
    const removed = edit((r) => { (r.lineClassifications as LineClassification[]).pop(); });
    const sr = summarizeRuleChange(BASE, removed);
    expect(sr.classifications.map((c) => [c.index, c.change])).toEqual([[8, "removed"]]);
  });
  it("layout expression and other fields are reported", () => {
    const a = edit((r) => { r.layoutMatchExpression = "COMPLETE.*"; r.layoutVersion = 2; });
    const s = summarizeRuleChange(BASE, a);
    expect(s.layoutMatchExpression).toEqual({ before: "COMPLETE BLOOD COUNT", after: "COMPLETE.*" });
    expect(s.otherFields).toEqual(["layoutVersion"]);
    expect(s.warnings.map((w) => w.code)).toEqual(["layout-match-loosened"]);
  });
  it("plausibility checks: added, removed, changed", () => {
    const chk = (p: number) => ({ checkId: "c1", description: "d", kind: "ratio" as const, parameters: { p } });
    const withCheck = edit((r) => { (r as { plausibilityChecks: unknown }).plausibilityChecks = [chk(1)]; });
    expect(summarizeRuleChange(BASE, withCheck).plausibilityChecks[0]).toMatchObject({ checkId: "c1", change: "added" });
    const rm = summarizeRuleChange(withCheck, BASE);
    expect(rm.plausibilityChecks[0]).toMatchObject({ checkId: "c1", change: "removed" });
    expect(rm.warnings.map((w) => w.code)).toEqual(["plausibility-check-removed"]);
    const ch = edit((r) => { (r as { plausibilityChecks: unknown }).plausibilityChecks = [chk(2)]; });
    expect(summarizeRuleChange(withCheck, ch).plausibilityChecks[0]).toMatchObject({ checkId: "c1", change: "changed" });
  });
});

describe("warning classes", () => {
  it("catch-all added to an extract pattern", () => {
    const a = edit((r) => { cls(r, 5).lineMatchExpression = "HGB +(?P<value>\\S+) +(?P<unit>\\S+) +.*"; });
    expect(codes(BASE, a)).toEqual(["catch-all-added"]);
  });
  it("[^x]* and \\S* count as catch-alls; escaped dot and class contents do not", () => {
    expect(countCatchAlls("a[^|]*b\\S*c.+d.*")).toBe(4);
    expect(countCatchAlls("a\\.*b[.*]c\\\\S*")).toBe(0);
  });
  it("catch-all not newly added (already present before) does not warn", () => {
    const b = edit((r) => { cls(r, 8).lineMatchExpression = "END.*"; });
    const a = edit((r) => { cls(r, 8).lineMatchExpression = "END OF.*"; });
    expect(codes(b, a)).toEqual([]);
  });
  it("widened plausibleRange, and removed range", () => {
    const wide = edit((r) => { cls(r, 5).plausibleRange = { min: 3, max: 250 }; });
    expect(codes(BASE, wide)).toEqual(["range-widened"]);
    const narrow = edit((r) => { cls(r, 5).plausibleRange = { min: 5, max: 20 }; });
    expect(codes(BASE, narrow)).toEqual([]);
    const gone = edit((r) => { delete cls(r, 5).plausibleRange; });
    expect(codes(BASE, gone)).toEqual(["range-removed"]);
  });
  it("required turned false (explicit or from default true)", () => {
    const a = edit((r) => { cls(r, 5).required = false; });
    expect(codes(BASE, a)).toEqual(["required-relaxed"]);
    const b = edit((r) => { cls(r, 5).required = true; });
    expect(codes(BASE, b)).toEqual([]);
  });
  it("expectedUnit removed", () => {
    const a = edit((r) => { delete cls(r, 5).expectedUnit; });
    expect(codes(BASE, a)).toEqual(["unit-check-removed"]);
  });
  it("extract replaced by ignore/header/footer, and extract removed", () => {
    const a = edit((r) => { (r.lineClassifications as LineClassification[])[5] = { kind: "ignore", reason: "r", lineMatchExpression: "HGB .*" }; });
    expect(codes(BASE, a)).toContain("extract-replaced");
    const rm = edit((r) => { (r.lineClassifications as LineClassification[]).pop(); });
    expect(codes(BASE, rm)).toEqual([]); // removing a footer is not flagged
    // comparison is by index, so an extract removal is recognised at the tail
    const noFooter = edit((r) => { (r.lineClassifications as LineClassification[]).pop(); });
    const noPlt = edit((r) => { (r.lineClassifications as LineClassification[]).splice(7, 2); });
    expect(codes(noFooter, noPlt)).toEqual(["extract-removed"]);
  });
  it("new ignore/footer entry whose pattern is a catch-all", () => {
    for (const pat of [".*", "^.*$", "(?:.+)", "[^\\n]*", "\\S*"]) {
      const a = edit((r) => { (r.lineClassifications as LineClassification[]).push({ kind: "ignore", reason: "x", lineMatchExpression: pat }); });
      expect(codes(BASE, a), pat).toEqual(["catch-all-ignore-added"]);
    }
    const f = edit((r) => { (r.lineClassifications as LineClassification[]).push({ kind: "footer", lineMatchExpression: ".*" }); });
    expect(codes(BASE, f)).toEqual(["catch-all-ignore-added"]);
    const ok = edit((r) => { (r.lineClassifications as LineClassification[]).push({ kind: "ignore", reason: "x", lineMatchExpression: "NOTE: \\d+" }); });
    expect(codes(BASE, ok)).toEqual([]);
  });
  it("existing ignore pattern replaced by a bare catch-all", () => {
    const a = edit((r) => { cls(r, 3).lineMatchExpression = ".*"; });
    expect(codes(BASE, a)).toEqual(["catch-all-ignore-added"]);
  });
});

describe("render", () => {
  it("always ends with the not-safe footer and never claims safety or trust", () => {
    const a = edit((r) => { cls(r, 5).required = false; cls(r, 8).lineMatchExpression = ".*"; });
    const text = renderRuleChange(summarizeRuleChange(BASE, a));
    expect(text.endsWith(CHANGE_FOOTER)).toBe(true);
    expect(CHANGE_FOOTER).toBe("The gate is necessary, not sufficient; no warning here does not mean the change is safe.");
    expect(text).toContain("review carefully");
    expect(text.replace(CHANGE_FOOTER, "")).not.toMatch(/\b(safe|trusted|verified|approved)\b/i);
  });
  it("is byte-identical across calls, with frozen inputs left untouched", () => {
    const b = deepFreeze(structuredClone(BASE));
    const a = deepFreeze(edit((r) => { cls(r, 5).plausibleRange = { min: 0, max: 999 }; cls(r, 8).lineMatchExpression = "E.*"; }));
    const snapB = JSON.stringify(b);
    const snapA = JSON.stringify(a);
    const s1 = summarizeRuleChange(b, a);
    const s2 = summarizeRuleChange(b, a);
    expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
    expect(renderRuleChange(s1)).toBe(renderRuleChange(s2));
    expect(JSON.stringify(b)).toBe(snapB);
    expect(JSON.stringify(a)).toBe(snapA);
  });
});

describe("properties (N4)", () => {
  const pat = fc.constantFrom("A", "A.*", "\\d+", "[^ ]*", "X +\\S*", ".+", "END");
  const clsArb: fc.Arbitrary<LineClassification> = fc.oneof(
    fc.record({ kind: fc.constant("header" as const), lineMatchExpression: pat }),
    fc.record({ kind: fc.constant("footer" as const), lineMatchExpression: pat }),
    fc.record({ kind: fc.constant("ignore" as const), reason: fc.constantFrom("r1", "r2"), lineMatchExpression: pat }),
    fc.record({
      kind: fc.constant("extract" as const), measurementId: fc.constantFrom("m1", "m2"), measurementName: fc.constant("M"),
      lineMatchExpression: pat, expectedUnit: fc.constantFrom("u", "v"),
      required: fc.boolean(), plausibleRange: fc.record({ min: fc.integer({ min: 0, max: 5 }), max: fc.integer({ min: 6, max: 50 }) }),
    }),
  );
  const ruleArb: fc.Arbitrary<ExtractionRule> = fc.record({
    layoutMatchExpression: pat,
    lineClassifications: fc.array(clsArb, { maxLength: 6 }),
  }).map(({ layoutMatchExpression, lineClassifications }) => ({ ...cbcRule(), layoutMatchExpression, lineClassifications }));

  // **Validates: Requirements 12.1**
  it("deterministic, no mutation of frozen inputs", () => {
    fc.assert(fc.property(ruleArb, ruleArb, (b, a) => {
      const fb = deepFreeze(structuredClone(b));
      const fa = deepFreeze(structuredClone(a));
      const s1 = summarizeRuleChange(fb, fa);
      const s2 = summarizeRuleChange(structuredClone(b), structuredClone(a));
      expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
      expect(renderRuleChange(s1)).toBe(renderRuleChange(s2));
      expect(renderRuleChange(s1).endsWith(CHANGE_FOOTER)).toBe(true);
      expect(JSON.stringify(fb)).toBe(JSON.stringify(b));
    }), { numRuns: 200 });
  });
  it("identical rules give no changes and no warnings", () => {
    fc.assert(fc.property(ruleArb, (r) => {
      const s = summarizeRuleChange(r, structuredClone(r));
      expect(s.changed).toBe(false);
      expect(s.warnings).toEqual([]);
      expect(renderRuleChange(s)).toContain("No pattern changes");
    }), { numRuns: 200 });
  });
});
