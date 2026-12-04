/**
 * Unit enforcement (release hardening, item 3).
 *
 * Observation under test: loosening the Hemoglobin UNIT pattern still passed the 48-case gate (51 cases since D46).
 * Finding: that is SAFE while `expectedUnit` is kept, because the engine compares the captured unit with
 * `expectedUnit` independently of the line pattern. It is NOT safe when a rule omits `expectedUnit`: the gate
 * used to generate no unit case for it, and the engine then accepted a swapped unit. The gate now generates
 * an `LS-<id>-unit-unpinned` case for every extract that has no `expectedUnit` and a non-numeric trailing
 * token after its value. Nothing is weakened: rules WITH expectedUnit get exactly the same cases as before.
 */
import { describe, it, expect } from "vitest";
import { evaluateProposal, parseRuleProposal, runValidationGate } from "@spoolgeist/core";
import type { ExtractionRule, LineClassification } from "@spoolgeist/core";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { RECORDINGS } from "../demo/recordings.js";
import { otherSamples } from "../state.js";

const T = "2026-12-02T00:00:00.000Z";
const shipped = parseRuleProposal(RECORDINGS.cbc.responseText).rule as ExtractionRule;
const lines = LAYOUT_SAMPLES.cbc.lines;
const HGB = shipped.lineClassifications.findIndex((c) => c.kind === "extract" && /HEMOGLOBIN/.test(c.lineMatchExpression));
const hgbLine = lines.findIndex((l) => /HEMOGLOBIN/.test(l));

type Extract = Extract_<LineClassification>;
type Extract_<U> = U extends { kind: "extract" } ? U : never;
const hgb = shipped.lineClassifications[HGB] as Extract;

function withHgb(mut: (c: Extract) => Record<string, unknown>): ExtractionRule {
  return { ...shipped, lineClassifications: shipped.lineClassifications.map((c, i) => (i === HGB ? (mut(c as Extract) as unknown as LineClassification) : c)) } as ExtractionRule;
}
const dropUnit = (c: Extract) => {
  const { expectedUnit: _drop, ...rest } = c;
  return rest;
};
const gate = (rule: ExtractionRule) => runValidationGate({ rule, sampleLines: lines, otherLayoutSamples: otherSamples("cbc"), ranAt: T });
const failing = (rule: ExtractionRule) => gate(rule).cases.filter((c) => !c.passed).map((c) => c.caseId);
function report(l: readonly string[]) {
  return { id: "r", submittedAt: T, content: l.join("\n"), lines: l, sourceLabel: "unit test" };
}
function withUnit(unit: string | null): string[] {
  const l = lines[hgbLine]!;
  return lines.map((x, i) => (i === hgbLine ? (unit === null ? l.replace(" g/dL", "") : l.replace("g/dL", unit)) : x));
}

describe("fixtures are what they claim", () => {
  it("the shipped hgb extract pins its unit with expectedUnit and a literal unit group", () => {
    expect(hgb.expectedUnit).toBe("g/dL");
    expect(hgb.lineMatchExpression).toContain("(?P<unit>g/dL)");
    expect(gate(shipped).passed).toBe(true);
    expect(gate(shipped).cases.length).toBe(53); /* 48 until 3 Dec 2026; +3 in D46 (BL-02b, LS-truncated-end/-start); +2 in D56 (LS-template, LS-unexercised). */
  });
});

describe("A: unit pattern loosened, expectedUnit KEPT (the reported observation) is safe", () => {
  const rule = withHgb((c) => ({ ...c, lineMatchExpression: c.lineMatchExpression.replace("g/dL", "[^ ]+") }));
  it("still passes the same complete gate (reproduces the observation)", () => {
    expect(gate(rule).passed).toBe(true);
    expect(gate(rule).cases.length).toBe(53); /* 48 until 3 Dec 2026; +3 in D46 (BL-02b, LS-truncated-end/-start); +2 in D56 (LS-template, LS-unexercised). */
  });
  it.each([
    ["changed unit", "mg/dL"],
    ["changed unit (g/L)", "g/L"],
    ["case change", "G/DL"],
    ["lower case", "g/dl"],
    ["unknown unit", "XX"],
    ["unknown word", "furlongs"],
    ["malformed: trailing punctuation", "g/dL;"],
    ["malformed: trailing paren", "g/dL)"],
    ["malformed: wrong slash", "g\\dL"],
    ["malformed: non-ASCII look-alike", "g/dL\u200b"],
  ])("refuses %s (%s) with unit-mismatch and extracts nothing for it", (_n, unit) => {
    const r = evaluateProposal(report(withUnit(unit)), rule);
    expect(r.state).toBe("refusal");
    expect((r.offendingLines ?? []).map((o) => o.reason)).toContain("unit-mismatch");
    expect(r.extractedValues.some((v) => v.measurementId === hgb.measurementId)).toBe(false);
  });
  it("refuses a MISSING unit (the next token cannot satisfy the rest of the pattern)", () => {
    const r = evaluateProposal(report(withUnit(null)), rule);
    expect(r.state).toBe("refusal");
    expect(r.state).not.toBe("accepted");
  });
  it("still accepts the correct unit", () => {
    expect(evaluateProposal(report(withUnit("g/dL")), rule).state).toBe("accepted");
  });
});

describe("B and D: expectedUnit REMOVED with a non-literal unit position is now caught by the gate", () => {
  const B = withHgb((c) => ({ ...dropUnit(c), lineMatchExpression: c.lineMatchExpression.replace("(?P<unit>g/dL)", "(?P<unit>[^ ]+)") }));
  const D = withHgb((c) => ({ ...dropUnit(c), lineMatchExpression: c.lineMatchExpression.replace("(?P<unit>g/dL)", "\\S+") }));
  it("the engine alone would accept a swapped unit for these rules (why the gate must catch them)", () => {
    expect(evaluateProposal(report(withUnit("mg/dL")), B).state).toBe("accepted");
    expect(evaluateProposal(report(withUnit("mg/dL")), D).state).toBe("accepted");
  });
  it("B fails the gate with LS-<id>-unit-unpinned", () => {
    expect(gate(B).passed).toBe(false);
    // Since D52 the unpinned unit position is also not a line template, so LS-template fails as well; the original
    // unit-pinning case still fails on its own.
    expect(failing(B)).toEqual(["LS-template", `LS-${hgb.measurementId}-unit-unpinned`]);
  });
  it("D fails the gate with LS-<id>-unit-unpinned", () => {
    expect(gate(D).passed).toBe(false);
    // Since D52 the unpinned unit position is also not a line template, so LS-template fails as well; the original
    // unit-pinning case still fails on its own.
    expect(failing(D)).toEqual(["LS-template", `LS-${hgb.measurementId}-unit-unpinned`]);
  });
});

describe("C: expectedUnit removed but the unit is spelled out literally in the pattern is still safe", () => {
  const C = withHgb(dropUnit);
  it("passes the gate (the unit-unpinned case refuses, because the literal pins it)", () => {
    expect(gate(C).passed).toBe(true);
    const ids = gate(C).cases.map((c) => c.caseId);
    expect(ids).toContain(`LS-${hgb.measurementId}-unit-unpinned`);
  });
  it("the engine refuses a swapped unit", () => {
    expect(evaluateProposal(report(withUnit("mg/dL")), C).state).toBe("refusal");
  });
});

describe("no weakening: rules with expectedUnit get exactly the cases they got before", () => {
  it("the shipped CBC rule has no unit-unpinned case and 53 cases (the 48 of before D46, plus five new ones)", () => {
    const ids = gate(shipped).cases.map((c) => c.caseId);
    expect(ids.filter((i) => i.endsWith("-unit-unpinned"))).toEqual([]);
    expect(ids.length).toBe(53);
    const added = ["BL-02b", "LS-template", "LS-truncated-end", "LS-truncated-start", "LS-unexercised"];
    expect(ids.filter((i) => added.includes(i)).sort()).toEqual(added);
  });
  it("a genuinely unitless measurement (trailing token is a numeric range) generates no unit-unpinned case", () => {
    const unitlessLines = ["UNITLESS DEMO REPORT", "PH                  7.40   7.35 - 7.45"];
    const rule: ExtractionRule = {
      ruleId: "rule-unitless",
      layoutId: "unitless",
      layoutName: "Unitless demo",
      layoutVersion: 1,
      layoutMatchExpression: "UNITLESS DEMO REPORT",
      lineClassifications: [
        { kind: "header", lineMatchExpression: "UNITLESS DEMO REPORT" },
        { kind: "extract", measurementId: "ph", measurementName: "pH", lineMatchExpression: "PH +(?P<value>[0-9]+\\.[0-9]+) +[0-9.]+ - [0-9.]+", required: true },
      ],
      plausibilityChecks: [],
      metadata: { createdAt: T, draftedBy: "operator" },
    } as unknown as ExtractionRule;
    const g = runValidationGate({ rule, sampleLines: unitlessLines, ranAt: T });
    expect(g.cases.map((c) => c.caseId).filter((i) => i.endsWith("-unit-unpinned"))).toEqual([]);
    expect(g.passed).toBe(true);
  });
});
