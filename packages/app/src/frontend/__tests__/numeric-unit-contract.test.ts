/**
 * The value and unit contract, checked end to end (release integration, Part 4).
 *
 * SPEC (decimal.ts): a lab value is a plain decimal: optional leading "-", 1-9 integer digits, optionally "." and 1-6
 * fractional digits. No exponents, no leading "+", no thousands separators, no locale commas, no non-ASCII digits.
 * A syntactically valid value outside the measurement's plausible range goes to REVIEW; a malformed value is REFUSED
 * ("tampered-value"). A unit is accepted only if it equals expectedUnit exactly, whatever the line pattern allows.
 *
 * To test the ENGINE's own checks, the value rows use a maximally permissive value pattern ([^ ]*), so every token
 * reaches the engine instead of being stopped by the pattern. Expected outcomes come from the spec above.
 */
import { describe, it, expect } from "vitest";
import { evaluateProposal, parseRuleProposal, runValidationGate } from "@spoolgeist/core";
import type { ExtractionRule, LineClassification } from "@spoolgeist/core";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { RECORDINGS } from "../demo/recordings.js";
import { otherSamples } from "../state.js";

const T = "2026-12-03T00:00:00.000Z";
const shipped = parseRuleProposal(RECORDINGS.cbc.responseText).rule as ExtractionRule;
const sample = LAYOUT_SAMPLES.cbc.lines;
const HGB = shipped.lineClassifications.findIndex((c) => c.kind === "extract" && /HEMOGLOBIN/.test(c.lineMatchExpression));
const HGB_LINE = sample.findIndex((l) => /HEMOGLOBIN/.test(l));
type Ex = Extract<LineClassification, { kind: "extract" }>;
const hgb = shipped.lineClassifications[HGB] as Ex;

const withHgb = (mut: (c: Ex) => Record<string, unknown>): ExtractionRule =>
  ({ ...shipped, lineClassifications: shipped.lineClassifications.map((c, i) => (i === HGB ? (mut(c as Ex) as unknown as LineClassification) : c)) }) as ExtractionRule;
const dropUnit = (c: Ex) => {
  const { expectedUnit: _x, ...rest } = c;
  return rest;
};
const report = (lines: readonly string[]) => ({ id: "r", submittedAt: T, content: lines.join("\n"), lines, sourceLabel: "contract" });
/** The sample with the hemoglobin value and/or unit replaced; `null` unit removes the unit text. */
function line(value: string, unit: string | null = "g/dL"): string[] {
  const l = sample[HGB_LINE]!;
  const swapped = l.replace("13.5", value).replace(" g/dL", unit === null ? "" : " " + unit);
  return sample.map((x, i) => (i === HGB_LINE ? swapped : x));
}
const reasons = (r: { offendingLines?: readonly { reason: string }[] }) => (r.offendingLines ?? []).map((o) => o.reason);

describe("value contract (permissive value pattern, so the engine's own parser decides)", () => {
  const permissive = withHgb((c) => ({ ...c, lineMatchExpression: c.lineMatchExpression.replace(/\(\?P<value>[^)]*\)/, "(?P<value>[^ ]*)") }));
  it("the fixture really is permissive and the clean sample is accepted", () => {
    expect((permissive.lineClassifications[HGB] as Ex).lineMatchExpression).toContain("(?P<value>[^ ]*)");
    expect(hgb.plausibleRange).toEqual({ min: 3, max: 25 });
    expect(evaluateProposal(report(sample), permissive).state).toBe("accepted");
  });

  const ACCEPTED = ["13.5", "13", "013.5", "13.500000", "3", "25", "24.999999"];
  it.each(ACCEPTED)("accepts %j and records exact provenance, the exact unit, and zero AI calls", (tok) => {
    const lines = line(tok);
    const r = evaluateProposal(report(lines), permissive);
    expect(r.state).toBe("accepted");
    const v = r.extractedValues.find((x) => x.measurementId === hgb.measurementId)!;
    expect(v.rawValue).toBe(tok); // kept exactly as printed: no float conversion
    expect(v.unit).toBe("g/dL");
    expect(v.provenance.lineContent.slice(v.provenance.startOffset, v.provenance.endOffset)).toBe(tok);
    expect(lines[v.provenance.lineNumber]).toBe(v.provenance.lineContent);
    expect(r.aiCallCount).toBe(0);
  });

  // Valid decimals outside 3..25: a person decides; never silently accepted, never merely refused.
  it.each(["-1", "-0", "0", "2.999999", "25.000001", "26", "123456789", "-123456789"])("sends valid-but-implausible %j to REVIEW", (tok) => {
    const r = evaluateProposal(report(line(tok)), permissive);
    expect(r.state).toBe("review");
    expect(r.state).not.toBe("accepted");
  });

  const MALFORMED = [
    ["empty value", ""],
    ["two dots", "1.2.3"], ["only dots", ".."], ["a lone dot", "."], ["trailing dot", "1."], ["leading dot", ".5"], ["dots at both ends", ".5."],
    ["leading plus", "+13.5"], ["exponent", "1e1"], ["upper-case exponent", "1E1"], ["NaN", "NaN"], ["Infinity", "Infinity"], ["negative Infinity", "-Infinity"],
    ["hexadecimal", "0x1F"], ["locale decimal comma", "13,5"], ["European thousands", "1.350,0"], ["US thousands", "1,350.0"],
    ["10 integer digits (too large)", "1234567890"], ["7 fractional digits (too precise)", "13.5000000"],
    ["double minus", "--1"], ["trailing minus", "1-"], ["Arabic-Indic digits", "\u0661\u0663.\u0665"], ["zero-width space", "13.5\u200b"], ["full-width digits", "\uff11\uff13.\uff15"],
  ] as const;
  it.each(MALFORMED)("REFUSES %s (%j) as a tampered value, keeps the line, and extracts nothing for it", (_n, tok) => {
    const lines = line(tok);
    const r = evaluateProposal(report(lines), permissive);
    expect(r.state).toBe("refusal");
    expect(reasons(r)).toContain("tampered-value");
    const off = (r.offendingLines ?? []).find((o) => o.reason === "tampered-value")!;
    expect(off.content).toBe(lines[HGB_LINE]); // the offending line is preserved verbatim
    expect(r.extractedValues.some((x) => x.measurementId === hgb.measurementId)).toBe(false);
    expect(r.aiCallCount).toBe(0);
  });
});

describe("unit contract: expectedUnit is enforced independently of the line pattern", () => {
  const PINNED = shipped; // expectedUnit + literal (?P<unit>g/dL)
  const LOOSE_KEPT = withHgb((c) => ({ ...c, lineMatchExpression: c.lineMatchExpression.replace("(?P<unit>g/dL)", "(?P<unit>[^ ]+)") })); // class + expectedUnit
  const LITERAL_NO_EXPECTED = withHgb(dropUnit); // literal unit text, no expectedUnit
  const UNPINNED = withHgb((c) => ({ ...dropUnit(c), lineMatchExpression: c.lineMatchExpression.replace("(?P<unit>g/dL)", "(?P<unit>[^ ]+)") })); // class, no expectedUnit

  const gate = (rule: ExtractionRule) => runValidationGate({ rule, sampleLines: sample, otherLayoutSamples: otherSamples("cbc"), ranAt: T });
  const WRONG_UNITS = [["mg/dL", "mg/dL"], ["g/L", "g/L"], ["wrong case", "G/DL"], ["lower case", "g/dl"], ["unknown", "XX"], ["trailing punctuation", "g/dL;"], ["non-ASCII look-alike", "g/d\u2113"]] as const;

  describe.each([
    ["pinned (shipped)", PINNED],
    ["loose unit pattern, expectedUnit kept", LOOSE_KEPT],
    ["literal unit text, no expectedUnit", LITERAL_NO_EXPECTED],
  ])("%s", (_label, rule) => {
    it("passes the complete gate and accepts the correct unit", () => {
      expect(gate(rule).passed).toBe(true);
      expect(evaluateProposal(report(line("13.5", "g/dL")), rule).state).toBe("accepted");
    });
    it.each(WRONG_UNITS)("refuses a changed unit: %s (%j)", (_n, unit) => {
      const r = evaluateProposal(report(line("13.5", unit)), rule);
      expect(r.state).toBe("refusal");
      expect(r.extractedValues.some((x) => x.measurementId === hgb.measurementId)).toBe(false);
    });
    it("refuses a MISSING unit", () => {
      expect(evaluateProposal(report(line("13.5", null)), rule).state).toBe("refusal");
    });
  });

  it("with expectedUnit kept, a loose pattern's wrong unit is refused for the right reason (unit-mismatch)", () => {
    for (const [, unit] of WRONG_UNITS) expect(reasons(evaluateProposal(report(line("13.5", unit)), LOOSE_KEPT))).toContain("unit-mismatch");
  });

  describe("unpinned (class position, NO expectedUnit): the known hole, now stopped at the gate", () => {
    it("the engine alone would accept a changed unit, and says nothing about it", () => {
      for (const [, unit] of WRONG_UNITS) {
        const r = evaluateProposal(report(line("13.5", unit)), UNPINNED);
        expect(r.state).toBe("accepted");
        expect(r.extractedValues.find((x) => x.measurementId === hgb.measurementId)?.unit).toBeUndefined(); // no unit is even recorded
      }
    });
    it("so the gate FAILS this rule (LS-<id>-unit-unpinned) and it can never reach approval", () => {
      const g = gate(UNPINNED);
      expect(g.passed).toBe(false);
      // Since D52 the unpinned unit group (no expectedUnit, non-literal body) is not a line template either.
      expect(g.cases.filter((c) => !c.passed).map((c) => c.caseId)).toEqual(["LS-template", `LS-${hgb.measurementId}-unit-unpinned`]);
    });
    it("a missing unit is still refused (the line no longer fits the pattern)", () => {
      expect(evaluateProposal(report(line("13.5", null)), UNPINNED).state).toBe("refusal");
    });
  });
});
