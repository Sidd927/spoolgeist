/**
 * Regression tests for three defects found by probing on 3 Dec 2026 (Claude Code; decisions D45-D47).
 *
 *  1. Truncation: header/footer lines were optional, so a printout cut off after its last result
 *     (end marker lost) was ACCEPTED. Every header and footer classification must now explain at least
 *     one line ("missing-structural-line" refusal); "ignore" lines stay optional.
 *  2. Absorption: the gate checked only that a mutated report was refused, not that the mutated line was
 *     the reason. A rule with an extra measurement-shaped "ignore" pattern passed the complete gate and,
 *     once approved, accepted an injected foreign result line. Mutation cases now require the altered
 *     line itself to be unexplained, and BL-02b injects a result line for an unknown test.
 *  3. Evidence: recordValidation/canApprove accepted a ValidationResult whose `passed` flag contradicted
 *     its cases, or that had no cases at all.
 */
import { describe, it, expect } from "vitest";
import { processReport, evaluateProposal } from "../engine.js";
import { runValidationGate, foreignResultLine } from "../validation-gate.js";
import { approve, canApprove, createDraft, recordValidation, LifecycleError } from "../rule-lifecycle.js";
import type { ExtractionRule, ValidationResult } from "../types.js";
import { CBC_LINES, FIXTURE_DECLARATIONS, activeRecord, cbcRule, report } from "./fixtures.js";

const ranAt = "2026-12-03T00:00:00.000Z";
const gate = (rule: ExtractionRule) => runValidationGate({ rule, sampleLines: CBC_LINES, ranAt });
const withExtraIgnore = (pattern: string): ExtractionRule => ({
  ...cbcRule(),
  lineClassifications: [...cbcRule().lineClassifications, { kind: "ignore", reason: "misc", lineMatchExpression: pattern }],
});
const approved = (rule: ExtractionRule) => {
  const g = gate(rule);
  return approve(recordValidation(createDraft(rule, { kind: "operator" }, ranAt), g, ranAt), g, "Test Reviewer", "test", ranAt);
};

describe("1. required header and footer lines (truncation)", () => {
  it("a printout cut off before its END OF REPORT footer is refused, naming the missing footer", () => {
    const r = processReport(report(CBC_LINES.slice(0, -1)), activeRecord());
    expect(r.state).toBe("refusal");
    expect(r.offendingLines).toEqual([
      expect.objectContaining({ lineNumber: -1, reason: "missing-structural-line", detail: expect.stringMatching(/^A footer line required by the approved rule/) }),
    ]);
    expect(r.extractedValues.length).toBe(3); // the values were read, and are still not released as accepted
  });
  it("a printout missing its title block is refused (or not recognised)", () => {
    const r = processReport(report(CBC_LINES.slice(2)), activeRecord());
    expect(["refusal", "layout-mismatch"]).toContain(r.state);
    const r2 = processReport(report([CBC_LINES[1]!, ...CBC_LINES.slice(2)]), activeRecord());
    expect(r2.state).toBe("refusal");
    expect(r2.offendingLines?.map((o) => o.reason)).toContain("missing-structural-line");
  });
  it("an AI-proposed optional line may be absent only if a named reviewer confirmed it (D60)", () => {
    const noRules = CBC_LINES.filter((l) => !/^-{20,}$/.test(l));
    expect(processReport(report(noRules), activeRecord()).state).toBe("refusal"); // proposed optional, not confirmed: required
    const ruleLine = cbcRule().lineClassifications.findIndex((c) => c.lineMatchExpression === "-{20,}");
    expect(processReport(report(noRules), activeRecord(cbcRule(), CBC_LINES, FIXTURE_DECLARATIONS, [`line:${ruleLine}`])).state).toBe("accepted");
  });
  it("a header or footer that repeats verbatim is still fine (it explains at least one line)", () => {
    expect(processReport(report([...CBC_LINES, "END OF REPORT"]), activeRecord()).state).toBe("accepted");
  });
  it("the clean report is unaffected", () => {
    expect(processReport(report(CBC_LINES), activeRecord()).state).toBe("accepted");
  });
  it("the gate generates both truncation cases and a strict rule passes them", () => {
    const g = gate(cbcRule());
    expect(g.cases.find((c) => c.caseId === "LS-truncated-end")).toMatchObject({ passed: true, observedState: "refusal" });
    expect(g.cases.find((c) => c.caseId === "LS-truncated-start")?.passed).toBe(true);
    expect(g.passed).toBe(true);
  });
  it("an end marker proposed as optional ('ignore') is required unless confirmed; confirmed, the gate still fails it", () => {
    const rule = { ...cbcRule(), lineClassifications: cbcRule().lineClassifications.map((c) => (c.kind === "footer" ? { kind: "ignore" as const, reason: "end", lineMatchExpression: c.lineMatchExpression } : c)) };
    // Not confirmed (D60): the end marker is required, so the truncated printout is refused and the gate passes.
    expect(gate(rule).cases.find((c) => c.caseId === "LS-truncated-end")).toMatchObject({ passed: true, observedState: "refusal" });
    // A reviewer confirms it optional: LS-truncated-end catches that, and the rule cannot be approved.
    const endIndex = rule.lineClassifications.findIndex((c) => c.lineMatchExpression === "END OF REPORT");
    const g = runValidationGate({ rule, sampleLines: CBC_LINES, ranAt, optionalConfirmed: [`line:${endIndex}`] });
    expect(g.cases.find((c) => c.caseId === "LS-truncated-end")).toMatchObject({ passed: false, observedState: "accepted" });
    expect(g.passed).toBe(false);
  });
});

describe("2. the gate requires the altered line itself to be unexplained (absorption)", () => {
  // The first two passed the complete gate at the parent commit; ".*[0-9].*" did not, but passed after the D45
  // engine change until the D46 check. (Patterns the gate never exercises are covered by D52, line-template.test.ts.)
  const BROAD = ["[A-Z ()]+ +[0-9.]+ +.*", "[A-Z]+ +[0-9.]+ +.*", ".*[0-9].*"];
  for (const p of BROAD) {
    it(`a rule with the extra ignore pattern ${JSON.stringify(p)} fails the gate`, () => {
      const g = gate(withExtraIgnore(p));
      expect(g.passed).toBe(false);
      const absorbed = g.cases.filter((c) => !c.passed && /was ignored by ignore\[\d+\] instead of left unexplained/.test(c.failureDetail ?? ""));
      expect(absorbed.length).toBeGreaterThan(0);
    });
  }
  it("what the old gate let through: an approved over-broad rule accepts an injected foreign result line", () => {
    // Shown with evaluateProposal (no approval needed): the engine itself is not at fault, the rule is.
    const foreign = "POTASSIUM  9.9       mmol/L     3.5-5.1";
    const injected = [...CBC_LINES.slice(0, 8), foreign, ...CBC_LINES.slice(8)];
    expect(evaluateProposal(report(injected), withExtraIgnore("[A-Z]+ +[0-9.]+ +.*")).state).toBe("accepted");
    expect(evaluateProposal(report(injected), cbcRule()).state).toBe("refusal");
    expect(() => approved(withExtraIgnore("[A-Z]+ +[0-9.]+ +.*"))).toThrow(LifecycleError);
  });
  it("BL-02b injects a result line for an unknown test; a strict rule leaves it unexplained", () => {
    const c = gate(cbcRule()).cases.find((x) => x.caseId === "BL-02b")!;
    expect(c).toMatchObject({ passed: true, observedState: "refusal" });
    expect(c.reportContent).toContain("QQQ        13.5      g/dL       12.0-17.5");
  });
  it("foreignResultLine replaces only the letters before the value", () => {
    expect(foreignResultLine("HGB        13.5      g/dL", 11)).toBe("QQQ        13.5      g/dL");
    expect(foreignResultLine("12 13.5", 3)).toBeNull();
  });
  it("the strict fixture rule still passes the complete gate", () => {
    const g = gate(cbcRule());
    expect(g.cases.filter((c) => !c.passed)).toEqual([]);
  });
});

describe("3. validation evidence must be internally consistent", () => {
  const rule = cbcRule();
  const draft = () => createDraft(rule, { kind: "operator" }, ranAt);
  const real = gate(rule);
  const failing = gate(withExtraIgnore(".*[0-9].*"));
  it("a result claiming passed:true while one of its cases failed is refused", () => {
    const forged: ValidationResult = { ...real, cases: real.cases.map((c, i) => (i === 3 ? { ...c, passed: false } : c)) };
    expect(() => recordValidation(draft(), forged, ranAt)).toThrow(/inconsistent/);
  });
  it("a result with no cases is refused", () => {
    expect(() => recordValidation(draft(), { ...real, cases: [] }, ranAt)).toThrow(/no cases/);
  });
  it("a result without the clean-sample case is refused", () => {
    expect(() => recordValidation(draft(), { ...real, cases: real.cases.filter((c) => c.caseId !== "LS-00") }, ranAt)).toThrow(/LS-00/);
  });
  it("canApprove reports inconsistent evidence even if a record somehow reached 'validated'", () => {
    const validated = recordValidation(draft(), real, ranAt);
    const forged: ValidationResult = { ...real, cases: [] };
    expect(canApprove(validated, forged).reasons.join(" ")).toMatch(/no cases/);
  });
  it("genuine evidence, passing or failing, is recorded as before", () => {
    expect(recordValidation(draft(), real, ranAt).status).toBe("validated");
    const failDraft = createDraft(withExtraIgnore(".*[0-9].*"), { kind: "operator" }, ranAt);
    expect(recordValidation(failDraft, failing, ranAt).status).toBe("validation-failed");
  });
});
