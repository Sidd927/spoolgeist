/**
 * Exact seed migration (D61) and human-confirmed optionality through the app state (D60); Claude Code, 4 Dec 2026.
 * Each migration case states its expected behaviour explicitly.
 */
import { describe, it, expect } from "vitest";
import { approvedArtifactDigest, computeRuleHash, optionalCandidates, policyHash, type RuleRecord } from "@spoolgeist/core";
import { approveRecord, declareRecordFields, draftFromRecording, HISTORICAL_SEED_RECORDS, isExactHistoricalSeed, loadState, makeReport, process, runGate, SEED_APPROVER, SEED_DECLARATIONS, seedState, type AppState } from "../state.js";
import { RECORDINGS } from "../demo/recordings.js";
import { checks, findings } from "../verification.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";

const NOW = "2026-12-04T00:00:00.000Z";
const mem = (s: AppState) => ({ getItem: () => JSON.stringify(s) });

/** A browser state saved by 59313bc or earlier: the seed approvals have no versioned policy and no artifact digest. */
function legacyState(mutate?: (records: RuleRecord[]) => void): AppState {
  const s = seedState();
  for (const r of s.records) {
    const p = r.approvalRecord!.fieldPolicy! as unknown as Record<string, unknown>;
    delete p.versions;
    delete p.optional;
    r.approvalRecord!.policyHash = policyHash(r.approvalRecord!.fieldPolicy!);
    delete r.approvalRecord!.artifactDigest;
  }
  mutate?.(s.records);
  return s;
}
const cbc = (s: AppState) => s.records.find((r) => r.rule.layoutId === "cbc")!;

describe("D61: seed migration replaces only the exact historical seed record", () => {
  it("the historical seed hashes are the recorded drafts' content hashes", () => {
    const s = seedState();
    for (const r of s.records) expect(r.contentHash).toBe(HISTORICAL_SEED_RECORDS[r.rule.layoutId]!.contentHash);
  });
  it("1. the exact historical seed: REPLACED by a fresh seed approval (versioned policy, digest), and the demo works", () => {
    const out = loadState(mem(legacyState()), NOW);
    expect(out.records.map((r) => r.status)).toEqual(["active", "active"]);
    for (const r of out.records) expect(r.approvalRecord!.artifactDigest).toBe(approvedArtifactDigest(r.contentHash, r.approvalRecord!.policyHash!));
    expect(process(out, makeReport(LAYOUT_SAMPLES.cbc.lines, "x", NOW, "t")).state).toBe("accepted");
  });
  it("2. a visitor's rule that only carries the seed approver's NAME: NOT replaced; invalidated, re-review offered", () => {
    const s = legacyState((rs) => { rs[0]!.approvalRecord!.approvedAt = "2026-12-01T10:00:00.000Z"; });
    expect(cbc(s).approvalRecord!.approvedBy).toBe(SEED_APPROVER);
    const out = loadState(mem(s), NOW);
    expect(cbc(out)).toMatchObject({ status: "invalidated", invalidationReason: "approval-predates-current-semantics" });
    expect(cbc(out).approvalRecord!.approvedAt).toBe("2026-12-01T10:00:00.000Z"); // the visitor's record, kept
  });
  it("3. a visitor rule with modified content (correctly hashed, seed name and time): NOT replaced; kept invalidated", () => {
    const s = legacyState((rs) => {
      const r = rs[0]!;
      r.rule = { ...r.rule, layoutName: "Visitor variant" };
      r.contentHash = computeRuleHash(r.rule);
      r.approvalRecord!.ruleContentHash = r.contentHash;
    });
    const before = cbc(s).contentHash;
    const out = loadState(mem(s), NOW);
    expect(isExactHistoricalSeed(cbc(s))).toBe(false);
    expect(cbc(out)).toMatchObject({ status: "invalidated", contentHash: before });
    expect(cbc(out).rule.layoutName).toBe("Visitor variant");
  });
  it("4. a tampered seed (rule edited, hash stale): NOT replaced; storage-integrity-error stays visible", () => {
    const out = loadState(mem(legacyState((rs) => { (rs[0]!.rule.lineClassifications[1] as { lineMatchExpression: string }).lineMatchExpression += " X"; })), NOW);
    expect(cbc(out)).toMatchObject({ status: "invalidated", invalidationReason: "storage-integrity-error" });
  });
  it("5. an unknown legacy rule (a layout the seed does not have): preserved, invalidated, re-review offered", () => {
    const s = legacyState();
    const lipid = structuredClone(s.records[1]!);
    lipid.rule = { ...lipid.rule, layoutId: "lipid", ruleId: "rule-lipid-legacy" };
    lipid.contentHash = computeRuleHash(lipid.rule);
    lipid.approvalRecord = { ...lipid.approvalRecord!, ruleContentHash: lipid.contentHash, approvedBy: "A Visitor" };
    s.records.push(lipid);
    const out = loadState(mem(s), NOW);
    expect(out.records.find((r) => r.rule.ruleId === "rule-lipid-legacy")).toMatchObject({ status: "invalidated", invalidationReason: "approval-predates-current-semantics" });
  });
  it("6. repeated migration is idempotent: loading the migrated state again changes nothing", () => {
    const once = loadState(mem(legacyState((rs) => { rs[1]!.approvalRecord!.approvedBy = "A Visitor"; })), NOW);
    const twice = loadState(mem(once), NOW);
    expect(JSON.stringify(twice.records)).toBe(JSON.stringify(once.records));
    expect(twice.records.map((r) => `${r.rule.layoutId}:${r.status}`)).toEqual(["cbc:active", "bmp:invalidated"]);
  });
});

describe("D60: optional items in the app (lipid's fasting comment is proposed optional by the AI draft)", () => {
  function lipidFlow(optional: string[]) {
    let s = seedState();
    const d = draftFromRecording(s, RECORDINGS.lipid, NOW);
    s = d.state;
    const dec = declareRecordFields(s, d.draft!, SEED_DECLARATIONS.lipid, "Lipid Reviewer", NOW, optional);
    const g = runGate(dec.state, dec.record, LAYOUT_SAMPLES.lipid.lines, NOW);
    expect(g.result.passed).toBe(true);
    return approveRecord(g.state, g.record, "Lipid Reviewer", "s", NOW).state;
  }
  const rule = () => {
    let s = seedState();
    return draftFromRecording(s, RECORDINGS.lipid, NOW).draft!.rule;
  };
  it("the AI draft proposes the comment line as optional", () => {
    expect(optionalCandidates(rule()).map((c) => c.label)).toEqual(['comment line "COMMENT: FASTING SPECIMEN."']);
  });
  it("not confirmed: a printout without the comment is refused, and shown as a missing required line (not a cut-off start)", () => {
    const s = lipidFlow([]);
    const noComment = LAYOUT_SAMPLES.lipid.lines.filter((l) => !l.startsWith("COMMENT"));
    const r = process(s, makeReport(noComment, "x", NOW, "t"));
    expect(r.state).toBe("refusal");
    const f = findings(r).primary;
    expect(f.map((x) => x.title)).toEqual(["A required line is missing"]);
    expect(f[0]!.detail).toContain('A comment line required by the approved rule ("COMMENT: FASTING SPECIMEN.")');
    expect(f[0]!.detail).toContain("no reviewer confirmed");
    expect(checks(r).find((c) => c.id === "complete")!.detail).toBe("1 other required line missing.");
  });
  it("confirmed by the reviewer: accepted, with the absence reported", () => {
    const key = optionalCandidates(rule())[0]!.key;
    const s = lipidFlow([key]);
    const r = process(s, makeReport(LAYOUT_SAMPLES.lipid.lines.filter((l) => !l.startsWith("COMMENT")), "x", NOW, "t"));
    expect(r.state).toBe("accepted");
    expect(r.notes?.[0]?.kind).toBe("optional-line-absent");
    expect(r.notes?.[0]?.detail).toContain('The optional comment line "COMMENT: FASTING SPECIMEN." does not appear');
  });
});
