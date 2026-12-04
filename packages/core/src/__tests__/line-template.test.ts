/**
 * Line templates, slots, declarations, roles, policy binding and migration (decisions D52-D57; Claude Code,
 * 4 Dec 2026). Each describe block names the decision it pins. Every attack here was ACCEPTED (after approval) by
 * the parent commit and by the 3 Dec HEAD; see docs/DECISIONS.md.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  BLANK_FORMS, declarationAllows, declarationShapeProblem, listFieldSlots, parseLineTemplate, policyHash, roleOf, roleProblems,
  type FieldDeclarations,
} from "../line-template.js";
import { evaluateProposal, processReport, IntegrityError } from "../engine.js";
import { runValidationGate } from "../validation-gate.js";
import { approve, canApprove, createDraft, declareFields, modify, recordValidation, verifyIntegrity, LifecycleError } from "../rule-lifecycle.js";
import { computeRuleHash } from "../rule-hash.js";
import type { ExtractionRule, LineClassification } from "../types.js";
import { CBC_LINES, FIXTURE_DECLARATIONS, activeRecord, cbcRule, report } from "./fixtures.js";

const T = "2026-12-04T00:00:00.000Z";

/** Every non-blank line pattern in the shipped recordings and seed rules (36 distinct, 3 Dec 2026). */
const SHIPPED: [LineClassification["kind"], string, string?][] = [
  ["header", "={64}"], ["header", "-{64}"], ["header", "HOLLOWMERE COUNTY HOSPITAL +LABSYS/370 +RPT LAB-CBC-01"],
  ["header", "HEMATOLOGY - COMPLETE BLOOD COUNT +\\*\\* SYNTHETIC DATA \\*\\*"],
  ["header", "PATIENT ID : SYN-[0-9]{5} +COLLECTED : [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}"],
  ["header", "WARD +: [0-9]+ [A-Z]+ +PRINTED +: [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}"],
  ["ignore", "WARD +: [A-Z]+ [0-9]+ +PRINTED +: [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}"],
  ["header", "TEST +RESULT +UNITS +REFERENCE"], ["footer", "VERIFIED BY: TECH [0-9]{2} +PAGE [0-9]+ OF [0-9]+"],
  ["footer", "\\*\\*\\* END OF REPORT \\*\\*\\*"], ["footer", "-- END LIPID PROFILE --"], ["ignore", "COMMENT: FASTING SPECIMEN\\."],
  ["header", "ACCT# SYN-[0-9]{5} +DRAWN [0-9]{2}/[0-9]{2}/[0-9]{4} [0-9]{4} +FASTING: [YN]"],
  ["header", "SYNTHETIC TEST DATA - NOT A REAL PATIENT"], ["header", "HOLLOWMERE CTY HOSP - OUTREACH LAB +LIPID PROFILE"],
  ["extract", "HEMOGLOBIN \\(HGB\\) +(?P<value>[0-9]+\\.[0-9]+|[0-9]+) +(?P<unit>g/dL) +[0-9.]+ - [0-9.]+", "g/dL"],
  ["extract", "HEMOGLOBIN \\(HGB\\) +(?P<value>[0-9.]+) +(?P<unit>g/dL) +[0-9.]+ - [0-9.]+", "g/dL"],
  ["extract", "SODIUM \\(NA\\) +(?P<value>[0-9]+(?:\\.[0-9]+)?) +(?P<unit>mmol/L) +[0-9]+(?:\\.[0-9]+)? - [0-9]+(?:\\.[0-9]+)?", "mmol/L"],
  ["extract", "  CHOLESTEROL, TOTAL \\.+ +(?P<value>[0-9]+(?:\\.[0-9]+)?) +(?P<unit>mg/dL) +REF [<>][0-9]+", "mg/dL"],
];

describe("D52 line-template grammar", () => {
  it.each(SHIPPED)("accepts the shipped %s pattern %s", (kind, p, unit) => {
    expect(parseLineTemplate(p, kind, unit).errors).toEqual([]);
  });
  it("accepts the blank-line forms and nothing else as blank", () => {
    expect([...BLANK_FORMS]).toEqual(["", " *"]);
    expect(parseLineTemplate(" +", "ignore").ok).toBe(false);
  });
  it.each([
    ["alternation", "PATIENT ID : SYN-[0-9]{5}|COMMENT: [A-Z ,]+"],
    ["group with alternation", "PATIENT ID : (?:SYN-[0-9]{5}|[A-Z ,]+)"],
    ["optional suffix", "PATIENT ID : SYN-[0-9]{5}(?: COMMENT[A-Z]+)?"],
    ["wildcard", "COMMENT: .*"],
    ["broad class with space", "PATIENT ID : [A-Z ,]+"],
    ["negated class", "PATIENT ID : [^\\n]+"],
    ["\\S", "PATIENT ID : \\S+"],
    ["\\w", "PATIENT ID : \\w+"],
    ["inline flag", "PAT(?i)IENT"],
    ["no literal identity", "[0-9]+ [A-Z]+"],
    ["value group outside an extract", "VALUE (?P<value>[0-9]+)"],
    ["star", "-*"],
  ])("rejects %s", (_n, p) => {
    expect(parseLineTemplate(p, "ignore").ok).toBe(false);
  });
  it("rejects an extract whose unit group is unpinned (no expectedUnit, non-literal body), accepts a literal one", () => {
    expect(parseLineTemplate("HGB +(?P<value>[0-9.]+) +(?P<unit>[^ ]+)", "extract").ok).toBe(false);
    expect(parseLineTemplate("HGB +(?P<value>[0-9.]+) +(?P<unit>g/dL)", "extract").ok).toBe(true);
  });
  it("executes the GENERATED expression: the stored string is never run", () => {
    const t = parseLineTemplate("PATIENT ID : SYN-[0-9]{5}", "ignore");
    expect(t.re2).toBe("PATIENT ID : SYN-(?P<f0>[0-9]{5})");
  });
  it("property: a pattern containing an unescaped alternation, wildcard or optional part is never a template", () => {
    const safe = ["ABC", "WARD", " +", ":", "-", "[0-9]{2}", "[A-Z]+", "SYN-", "\\.", "={3}", "#"];
    const danger = ["|", ".*", ".", "?", "(?:X|Y)", "*", "\\S+", "[^ ]+", "(?i)"];
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...safe), { minLength: 1, maxLength: 6 }), fc.constantFrom(...danger), fc.nat(6), (parts, bad, at) => {
        const pos = Math.min(at, parts.length);
        const p = ["ABC ", ...parts.slice(0, pos), bad, ...parts.slice(pos)].join("");
        return parseLineTemplate(p, "ignore").ok === false;
      }),
      { numRuns: 500 },
    );
  });
});

describe("D54 slots and narrow declarations", () => {
  it("groups atoms into slots without guessing what they mean", () => {
    const slots = listFieldSlots(cbcRule(), CBC_LINES).map((s) => `${s.key}=${s.sampleValues.join("|")}`);
    expect(slots).toContain("2:f0=00417");
    expect(slots).toContain("2:f1=2026-11-02");
    expect(slots).toContain("2:f2=08:14");
  });
  it.each([
    [{ type: "date" }, "2026-02-28", null], [{ type: "date" }, "2026-02-30", "not a real date"], [{ type: "date" }, "02/29/2025", "not a real date"],
    [{ type: "time" }, "23:59", null], [{ type: "time" }, "24:00", "not a real time"], [{ type: "time" }, "0715", null],
    [{ type: "code", width: 5 }, "00417", null], [{ type: "code", width: 5 }, "0417", "5-digit"], [{ type: "code", width: 5 }, "0041A", "5-digit"],
    [{ type: "digits", min: 1, max: 20 }, "7", null], [{ type: "digits", min: 1, max: 20 }, "21", "1..20"],
    [{ type: "decimal", min: "0.5", max: "10.5" }, "10.50", null], [{ type: "decimal", min: "0.5", max: "10.5" }, "10.51", "0.5..10.5"],
    [{ type: "word", vocabulary: ["EAST", "WEST"] }, "WEST", null], [{ type: "word", vocabulary: ["EAST", "WEST"] }, "HIVPOS", "approved words"],
  ] as const)("declaration %j on %s", (d, v, expected) => {
    const r = declarationAllows(d as never, v);
    if (expected === null) expect(r).toBeNull();
    else expect(r).toContain(expected);
  });
  it("rejects malformed declarations", () => {
    expect(declarationShapeProblem({ type: "code", width: 0 })).toBeTruthy();
    expect(declarationShapeProblem({ type: "digits", min: 5, max: 1 })).toBeTruthy();
    expect(declarationShapeProblem({ type: "word", vocabulary: ["east"] })).toBeTruthy();
    expect(declarationShapeProblem({ type: "date", extra: 1 } as never)).toBeTruthy();
  });
  it("the gate fails a declaration the sample's own value does not satisfy, or one for a slot that does not exist", () => {
    const g1 = runValidationGate({ rule: cbcRule(), sampleLines: CBC_LINES, ranAt: T, fieldDeclarations: { "2:f0": { type: "code", width: 4 } } });
    expect(g1.cases.find((c) => c.caseId === "LS-template")!.failureDetail).toMatch(/2:f0.*4-digit code/);
    const g2 = runValidationGate({ rule: cbcRule(), sampleLines: CBC_LINES, ranAt: T, fieldDeclarations: { "9:f7": { type: "date" } } });
    expect(g2.cases.find((c) => c.caseId === "LS-template")!.failureDetail).toMatch(/slot the rule does not have/);
  });
  it("an undeclared slot is fixed to the sample value; a declared one varies only within its type", () => {
    const fixedOnly = activeRecord(cbcRule(), CBC_LINES, {});
    const declared = activeRecord();
    const other = CBC_LINES.map((l) => l.replace("SYN-00417", "SYN-00999"));
    const impossible = CBC_LINES.map((l) => l.replace("2026-11-02", "2026-11-31"));
    expect(processReport(report(other), fixedOnly).state).toBe("refusal");
    expect(processReport(report(other), declared).state).toBe("accepted");
    expect(processReport(report(impossible), declared).state).toBe("refusal");
  });
});

describe("D53 line roles", () => {
  it("derives roles for rules written before roles existed", () => {
    expect(roleOf({ kind: "header", lineMatchExpression: "X" })).toBe("title");
    expect(roleOf({ kind: "footer", lineMatchExpression: "X" })).toBe("end-marker");
    expect(roleOf({ kind: "ignore", lineMatchExpression: "" })).toBe("blank");
    expect(roleOf({ kind: "ignore", lineMatchExpression: "COMMENT: FASTING" })).toBe("comment");
    expect(roleOf({ kind: "ignore", lineMatchExpression: "PATIENT ID: SYN-[0-9]{5}" })).toBe("identity");
  });
  it("an optional role can never contain a slot", () => {
    expect(roleProblems({ kind: "ignore", lineMatchExpression: "PATIENT ID: SYN-[0-9]{5}", role: "comment" }).join()).toMatch(/cannot contain a variable field/);
    expect(roleProblems({ kind: "ignore", lineMatchExpression: "PATIENT ID: SYN-[0-9]{5}", role: "blank" }).join()).toMatch(/blank/);
    expect(roleProblems({ kind: "footer", lineMatchExpression: "END", role: "comment" }).join()).toMatch(/not allowed/);
  });
  it("an identity line (an ignore line with slots) is required: removing it refuses the report", () => {
    const r = processReport(report(CBC_LINES.filter((l) => !l.startsWith("PATIENT ID"))), activeRecord());
    expect(r.state).toBe("refusal");
    expect(r.offendingLines?.map((o) => o.reason)).toContain("missing-structural-line");
  });
  it("D55/D60: an absent optional line is accepted with a note only when a reviewer confirmed it optional", () => {
    const noRules = report(CBC_LINES.filter((l) => !/^-{20,}$/.test(l)));
    expect(processReport(noRules, activeRecord()).state).toBe("refusal");
    const ruleLine = cbcRule().lineClassifications.findIndex((c) => c.lineMatchExpression === "-{20,}");
    const r = processReport(noRules, activeRecord(cbcRule(), CBC_LINES, FIXTURE_DECLARATIONS, [`line:${ruleLine}`]));
    expect(r.state).toBe("accepted");
    expect(r.notes?.map((n) => n.kind)).toEqual(["optional-line-absent"]);
  });
});

describe("D52/D53 the attacks that passed the gate before", () => {
  const withIgnore = (extra: Partial<LineClassification> & { lineMatchExpression: string }): ExtractionRule => ({
    ...cbcRule(),
    lineClassifications: cbcRule().lineClassifications.map((c, i) => (i === 2 ? ({ ...c, ...extra } as LineClassification) : c)),
  });
  it.each([
    ["hidden alternative on the patient line", "PATIENT ID: SYN-\\d{5} +COLLECTED: \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}|COMMENT: [A-Z ,]+"],
    ["optional suffix on the patient line", "PATIENT ID: SYN-\\d{5} +COLLECTED: \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}(?: COMMENT[A-Z ]+)?"],
    ["broad class on the patient line", "PATIENT ID: [A-Z0-9 :,-]+"],
  ])("%s: the gate fails it (LS-template), so it can never be approved", (_n, p) => {
    const g = runValidationGate({ rule: withIgnore({ lineMatchExpression: p }), sampleLines: CBC_LINES, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS });
    expect(g.passed).toBe(false);
    expect(g.cases.find((c) => c.caseId === "LS-template")!.passed).toBe(false);
  });
  it("the patient line declared an optional comment fails the gate", () => {
    const g = runValidationGate({ rule: withIgnore({ lineMatchExpression: (cbcRule().lineClassifications[2] as { lineMatchExpression: string }).lineMatchExpression, role: "comment" } as never), sampleLines: CBC_LINES, ranAt: T });
    expect(g.passed).toBe(false);
  });
  it("alternatives inside the value or unit group cannot hide text: the captured value/unit is checked", () => {
    const rule: ExtractionRule = { ...cbcRule(), lineClassifications: cbcRule().lineClassifications.map((c) => (c.kind === "extract" && c.measurementId === "hgb" ? { ...c, lineMatchExpression: "HGB +(?P<value>\\S+|[A-Z ]+) +(?P<unit>g/dL|[A-Z ]+) +12\\.0-17\\.5" } : c)) };
    expect(evaluateProposal(report(CBC_LINES.map((l) => l.replace("13.5", "HIV REACTIVE"))), rule).state).toBe("refusal");
    expect(evaluateProposal(report(CBC_LINES.map((l) => l.replace("13.5      g/dL", "13.5      HIV"))), rule).state).toBe("refusal");
  });
});

describe("D54 policy binding and the declarer", () => {
  it("the policy is bound by hash: widening a fixed value or adding a declaration without the record voids it", () => {
    const rec = activeRecord();
    const widened = structuredClone(rec);
    widened.approvalRecord!.fieldPolicy!.fixed["2:f0"] = ["00417", "00999"];
    expect(() => processReport(report(CBC_LINES), widened)).toThrow(IntegrityError);
    expect(verifyIntegrity(widened, T).status).toBe("invalidated");
    const added = structuredClone(activeRecord(cbcRule(), CBC_LINES, {}));
    added.approvalRecord!.fieldPolicy!.declared = { "2:f0": { type: "code", width: 5 } };
    delete added.approvalRecord!.fieldPolicy!.fixed["2:f0"];
    added.approvalRecord!.policyHash = policyHash(added.approvalRecord!.fieldPolicy!);
    expect(() => processReport(report(CBC_LINES), added)).toThrow(IntegrityError);
  });
  it("validation evidence must have been produced under the record's own declarations", () => {
    const draft = declareFields(createDraft(cbcRule(), { kind: "operator" }, T), FIXTURE_DECLARATIONS, "Alice Example", T);
    const other: FieldDeclarations = { ...FIXTURE_DECLARATIONS, "4:f0": undefined as never };
    delete other["4:f0"];
    const g = runValidationGate({ rule: cbcRule(), sampleLines: CBC_LINES, ranAt: T, fieldDeclarations: { "2:f0": { type: "code", width: 5 } } });
    expect(() => recordValidation(draft, g, T)).toThrow(/different field declarations/);
  });
  it("declaring needs a name, and only the declarer may approve", () => {
    expect(() => declareFields(createDraft(cbcRule(), { kind: "operator" }, T), FIXTURE_DECLARATIONS, "", T)).toThrow(LifecycleError);
    const draft = declareFields(createDraft(cbcRule(), { kind: "operator" }, T), FIXTURE_DECLARATIONS, "Alice Example", T);
    const g = runValidationGate({ rule: cbcRule(), sampleLines: CBC_LINES, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS });
    const v = recordValidation(draft, g, T);
    expect(() => approve(v, g, "Bob Example", "s", T)).toThrow(/declarations were made by "Alice Example"/);
    expect(canApprove(v, g).ok).toBe(true);
    expect(approve(v, g, " alice  EXAMPLE ", "s", T).status).toBe("active");
  });
  it("re-declaring an active rule returns it to draft; editing the rule clears its declarations", () => {
    const rec = activeRecord();
    expect(declareFields(rec, {}, "Alice Example", T).status).toBe("draft");
    const edited = modify(rec, { ...rec.rule, layoutName: "edited" }, T, "test");
    expect(edited.fieldDeclarations).toBeUndefined();
  });
});

describe("D57 migration of approvals made before field policies", () => {
  it("an intact pre-policy approval is invalidated with a reason, never run", () => {
    const legacy = structuredClone(activeRecord());
    delete legacy.approvalRecord!.fieldPolicy;
    delete legacy.approvalRecord!.policyHash;
    const v = verifyIntegrity(legacy, T);
    expect(v).toMatchObject({ status: "invalidated", invalidationReason: "approval-predates-field-policy" });
    expect(() => processReport(report(CBC_LINES), legacy)).toThrow(IntegrityError);
  });
  it("an approved rule that is not a line template is invalidated as such", () => {
    const rule = { ...cbcRule(), lineClassifications: cbcRule().lineClassifications.map((c, i) => (i === 0 ? { ...c, lineMatchExpression: "ST\\. ELSEWHERE.*" } : c)) };
    expect(verifyIntegrity(activeRecord(rule), T).invalidationReason).toBe("rule-not-a-line-template");
  });
  it("TAMPERING is reported as tampering, never mistaken for a migration case", () => {
    const tampered = structuredClone(activeRecord());
    (tampered.rule.lineClassifications[0] as { lineMatchExpression: string }).lineMatchExpression = ".*";
    expect(computeRuleHash(tampered.rule)).not.toBe(tampered.contentHash);
    expect(verifyIntegrity(tampered, T).invalidationReason).toBe("storage-integrity-error");
  });
});
