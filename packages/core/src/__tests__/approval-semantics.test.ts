/**
 * Human-confirmed optionality (D60) and approval-bound grammar/role semantics versions (D59); Claude Code,
 * 4 Dec 2026. Gaps found by the independent audit of 59313bc: an AI draft could make a specimen warning or a
 * measurement optional without any human seeing or confirming it, and approvals recorded no semantics version.
 */
import { describe, it, expect } from "vitest";
import { processReport, IntegrityError } from "../engine.js";
import { runValidationGate } from "../validation-gate.js";
import { approve, createDraft, declareFields, modify, recordValidation, verifyIntegrity } from "../rule-lifecycle.js";
import {
  approvedArtifactDigest, optionalCandidates, policyHash, LINE_TEMPLATE_GRAMMAR_VERSION, ROLE_SEMANTICS_VERSION,
} from "../line-template.js";
import type { ExtractionRule, RuleRecord } from "../types.js";
import { CBC_LINES, FIXTURE_DECLARATIONS, cbcRule, report } from "./fixtures.js";

const T = "2026-12-04T00:00:00.000Z";
const WARNING = "*** SPECIMEN HEMOLYZED - INTERPRET WITH CAUTION ***";
/** CBC sample with a specimen warning, and an AI draft that classifies the warning as a plain literal ignore line. */
const SAMPLE = [...CBC_LINES.slice(0, -1), WARNING, CBC_LINES.at(-1)!];
const aiDraft = (): ExtractionRule => {
  const base = cbcRule();
  const lc = [...base.lineClassifications];
  lc.splice(lc.length - 1, 0, { kind: "ignore", reason: "lab note", lineMatchExpression: "\\*\\*\\* SPECIMEN HEMOLYZED - INTERPRET WITH CAUTION \\*\\*\\*" });
  return { ...base, lineClassifications: lc.map((c) => (c.kind === "extract" && c.measurementId === "plt" ? { ...c, required: false } : c)) };
};
const warningKey = () => `line:${aiDraft().lineClassifications.findIndex((c) => c.kind === "ignore" && c.lineMatchExpression.includes("HEMOLYZED"))}`;
const pltKey = () => `measurement:${aiDraft().lineClassifications.findIndex((c) => c.kind === "extract" && c.measurementId === "plt")}`;

/** The real lifecycle: declare (and confirm optional items) as `by`, run the gate, approve as `by`. */
function approved(optional: string[], by = "Reviewer One", rule = aiDraft()): RuleRecord {
  const d = declareFields(createDraft(rule, { kind: "recorded-ai" }, T), FIXTURE_DECLARATIONS, by, T, optional);
  const g = runValidationGate({ rule, sampleLines: SAMPLE, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS, optionalConfirmed: optional });
  expect(g.passed).toBe(true);
  return approve(recordValidation(d, g, T), g, by, "s", T);
}
const withoutWarning = report(SAMPLE.filter((l) => l !== WARNING));
const withoutPlt = report(SAMPLE.filter((l) => !l.startsWith("PLT")));

describe("D60: AI-proposed optionality is explicit, confirmed by a named reviewer, and approval-bound", () => {
  it("the warning line and the optional measurement are presented as optional candidates", () => {
    expect(optionalCandidates(aiDraft()).map((c) => c.key).sort()).toEqual([warningKey(), pltKey(), "line:3"].sort());
  });
  it("NOT confirmed: both stay REQUIRED. A report without the warning, or without the measurement, is refused", () => {
    const rec = approved([]);
    const a = processReport(withoutWarning, rec);
    expect(a.state).toBe("refusal");
    expect(a.offendingLines?.find((o) => o.reason === "missing-structural-line")?.detail).toMatch(/proposes this line as optional, but no reviewer confirmed/);
    const b = processReport(withoutPlt, rec);
    expect(b.state).toBe("refusal");
    expect(b.offendingLines?.find((o) => o.reason === "missing-measurement")?.detail).toMatch(/no reviewer confirmed/);
    expect(processReport(report(SAMPLE), rec).state).toBe("accepted");
  });
  it("CONFIRMED: their absence is accepted and reported as a note, never hidden", () => {
    const rec = approved([warningKey(), pltKey()]);
    expect(processReport(withoutWarning, rec)).toMatchObject({ state: "accepted", notes: [expect.objectContaining({ kind: "optional-line-absent" })] });
    expect(processReport(withoutPlt, rec)).toMatchObject({ state: "accepted", notes: [expect.objectContaining({ kind: "optional-measurement-absent" })] });
  });
  it("the reviewer, the items, the decision and the rule version are recorded", () => {
    const rec = approved([warningKey()]);
    expect(rec.optionalConfirmed).toEqual([warningKey()]);
    expect(rec.fieldDeclarationsBy).toBe("Reviewer One");
    expect(rec.approvalRecord!.fieldPolicy!.optional).toEqual([warningKey()]);
    const decision = rec.history.find((h) => h.detail.startsWith("Review decisions by Reviewer One"))!.detail;
    expect(decision).toContain(rec.contentHash.slice(0, 12));
    expect(decision).toContain(`optional items confirmed ${warningKey()}`);
  });
  it("only the reviewer who confirmed may approve", () => {
    const d = declareFields(createDraft(aiDraft(), { kind: "recorded-ai" }, T), FIXTURE_DECLARATIONS, "Reviewer One", T, [warningKey()]);
    const g = runValidationGate({ rule: aiDraft(), sampleLines: SAMPLE, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS, optionalConfirmed: [warningKey()] });
    expect(() => approve(recordValidation(d, g, T), g, "Reviewer Two", "s", T)).toThrow(/made by "Reviewer One"/);
  });
  it("the gate refuses a confirmation for an item the rule does not propose as optional", () => {
    const g = runValidationGate({ rule: aiDraft(), sampleLines: SAMPLE, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS, optionalConfirmed: ["line:0"] });
    expect(g.cases.find((c) => c.caseId === "LS-template")!.failureDetail).toMatch(/line:0: the rule does not propose that item as optional/);
  });
  it("evidence produced under other optional confirmations cannot validate the record", () => {
    const d = declareFields(createDraft(aiDraft(), { kind: "recorded-ai" }, T), FIXTURE_DECLARATIONS, "Reviewer One", T, []);
    const g = runValidationGate({ rule: aiDraft(), sampleLines: SAMPLE, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS, optionalConfirmed: [warningKey()] });
    expect(() => recordValidation(d, g, T)).toThrow(/different optional-item confirmations/);
  });
  it("any change to optionality invalidates the approval: re-confirming returns to draft; editing it in storage is tampering", () => {
    const rec = approved([]);
    expect(declareFields(rec, FIXTURE_DECLARATIONS, "Reviewer One", T, [warningKey()]).status).toBe("draft");
    const edited = structuredClone(rec);
    edited.optionalConfirmed = [warningKey()];
    expect(verifyIntegrity(edited, T)).toMatchObject({ status: "invalidated", invalidationReason: "storage-integrity-error" });
    expect(() => processReport(withoutWarning, edited)).toThrow(IntegrityError);
    const inPolicy = structuredClone(rec);
    inPolicy.approvalRecord!.fieldPolicy!.optional = [warningKey()];
    inPolicy.approvalRecord!.policyHash = policyHash(inPolicy.approvalRecord!.fieldPolicy!);
    inPolicy.optionalConfirmed = [warningKey()];
    expect(verifyIntegrity(inPolicy, T).invalidationReason).toBe("storage-integrity-error"); // the artifact digest no longer matches
    expect(() => processReport(withoutWarning, inPolicy)).toThrow(/approved-artifact digest/);
    expect(modify(rec, rec.rule, T, "edit").optionalConfirmed).toBeUndefined();
  });
});

describe("D59: grammar and role-semantics versions are part of the approved artifact", () => {
  const current = () => approved([]);
  /** Rewrite a field of the stored policy CONSISTENTLY (hash and digest recomputed): only the version check can tell. */
  function rewritten(mutate: (r: RuleRecord) => void): RuleRecord {
    const r = structuredClone(current());
    mutate(r);
    const ap = r.approvalRecord!;
    ap.policyHash = policyHash(ap.fieldPolicy!);
    ap.artifactDigest = approvedArtifactDigest(r.contentHash, ap.policyHash);
    return r;
  }
  it("the approval records the current versions and an artifact digest over rule and policy", () => {
    const r = current();
    expect(r.approvalRecord!.fieldPolicy!.versions).toEqual({ grammar: LINE_TEMPLATE_GRAMMAR_VERSION, roles: ROLE_SEMANTICS_VERSION });
    expect(r.approvalRecord!.artifactDigest).toBe(approvedArtifactDigest(r.contentHash, r.approvalRecord!.policyHash!));
    expect(processReport(report(SAMPLE), r).state).toBe("accepted");
    expect(verifyIntegrity(r, T).status).toBe("active");
  });
  it.each([
    ["grammar version", (r: RuleRecord) => { r.approvalRecord!.fieldPolicy!.versions.grammar = "line-template/0"; }],
    ["role-semantics version", (r: RuleRecord) => { r.approvalRecord!.fieldPolicy!.versions.roles = "line-roles/0"; }],
  ])("an approval under another %s cannot run; it is a re-review case, not silently honoured", (_n, mutate) => {
    const r = rewritten(mutate);
    expect(() => processReport(report(SAMPLE), r)).toThrow(/approved under .*this engine is/);
    expect(verifyIntegrity(r, T)).toMatchObject({ status: "invalidated", invalidationReason: "approval-predates-current-semantics" });
  });
  it("a version edited in storage WITHOUT recomputing the hashes is tampering", () => {
    const r = structuredClone(current());
    r.approvalRecord!.fieldPolicy!.versions.roles = "line-roles/9";
    expect(verifyIntegrity(r, T).invalidationReason).toBe("storage-integrity-error");
  });
  it("stale gate evidence (other versions) cannot validate a record", () => {
    const d = declareFields(createDraft(aiDraft(), { kind: "recorded-ai" }, T), FIXTURE_DECLARATIONS, "Reviewer One", T);
    const g = runValidationGate({ rule: aiDraft(), sampleLines: SAMPLE, ranAt: T, fieldDeclarations: FIXTURE_DECLARATIONS });
    const stale = structuredClone(g);
    stale.fieldPolicy!.versions.grammar = "line-template/0";
    stale.policyHash = policyHash(stale.fieldPolicy!);
    expect(() => recordValidation(d, stale, T)).toThrow(/stale/);
  });
  it("an approval from before versions existed (the 59313bc shape) becomes a re-review case", () => {
    const r = structuredClone(current());
    const p = r.approvalRecord!.fieldPolicy! as unknown as Record<string, unknown>;
    delete p.versions;
    delete p.optional;
    r.approvalRecord!.policyHash = policyHash(r.approvalRecord!.fieldPolicy!);
    delete r.approvalRecord!.artifactDigest;
    expect(verifyIntegrity(r, T)).toMatchObject({ status: "invalidated", invalidationReason: "approval-predates-current-semantics" });
    expect(() => processReport(report(SAMPLE), r)).toThrow(IntegrityError);
  });
});
