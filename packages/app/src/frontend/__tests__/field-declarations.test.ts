/**
 * App-level behaviour of line roles, field declarations and the migration (D53, D54, D57, D58; Claude Code,
 * 4 Dec 2026), through the real app state functions, the evaluation generator and the review CLI.
 */
import { describe, it, expect } from "vitest";
import { computeRuleHash, listFieldSlots, validDate, validTime } from "@spoolgeist/core";
import { approveRecord, declareRecordFields, loadState, makeReport, process, reReview, runGate, SEED_APPROVER, SEED_DECLARATIONS, seedState, type AppState } from "../state.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { anatomy, rng, variant } from "../eval/corpus.js";
import { parseDeclaration } from "../../../../../scripts/review-repair.ts";

const NOW = "2026-12-04T00:00:00.000Z";
const run = (s: AppState, lines: readonly string[]) => process(s, makeReport(lines, "x", NOW, "test"));
const swap = (lines: readonly string[], from: string, to: string) => lines.map((l) => l.replace(from, to));
const memory = (v: string) => ({ getItem: () => v });

describe("D53: the shipped BMP rule's identity lines are required", () => {
  const s = seedState();
  const bmp = LAYOUT_SAMPLES.bmp.lines;
  it("a BMP printout without its PATIENT ID line is refused (it was accepted before)", () => {
    expect(run(s, bmp).state).toBe("accepted");
    expect(run(s, bmp.filter((l) => !l.startsWith("PATIENT ID"))).state).toBe("refusal");
  });
  it("the PATIENT ID line replaced by an unknown comment is refused", () => {
    expect(run(s, bmp.map((l) => (l.startsWith("PATIENT ID") ? "COMMENT: RESULTS INVALID, SPECIMEN CLOTTED" : l))).state).toBe("refusal");
  });
});

describe("D54: what the demo seed declares, and what stays fixed", () => {
  const s = seedState();
  const cbc = LAYOUT_SAMPLES.cbc.lines;
  it("the seed's declarations were made and approved by the same named seed", () => {
    for (const r of s.records) {
      expect(r.fieldDeclarationsBy).toBe(SEED_APPROVER);
      expect(r.approvalRecord?.approvedBy).toBe(SEED_APPROVER);
      expect(r.approvalRecord?.policyHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
  it("another patient, collection date and technician are accepted", () => {
    const other = swap(swap(swap(cbc, "SYN-00417", "SYN-00999"), "2026-10-31 23:47", "2026-11-02 08:05"), "TECH 07", "TECH 12");
    expect(run(s, other).state).toBe("accepted");
  });
  it("an impossible date, another ward, a second page, or another reference range is refused", () => {
    expect(run(s, swap(cbc, "2026-10-31", "2026-02-30")).state).toBe("refusal");
    expect(run(s, swap(cbc, "4 EAST", "5 EAST")).state).toBe("refusal");
    expect(run(s, swap(cbc, "PAGE 1 OF 1", "PAGE 1 OF 2")).state).toBe("refusal");
    expect(run(s, swap(cbc, "12.0 - 17.5", "13.0 - 17.5")).state).toBe("refusal");
  });
  it("a ward declared as a word from a vocabulary accepts only the listed words; the declarer must approve", () => {
    let st = seedState();
    const old = st.records.find((r) => r.rule.layoutId === "cbc")!;
    const dec = declareRecordFields(st, old, { ...SEED_DECLARATIONS.cbc, "4:f0": { type: "digits", min: 1, max: 20 }, "4:f1": { type: "word", vocabulary: ["EAST", "WEST"] } }, "Ward Admin", NOW);
    st = dec.state;
    const g = runGate(st, dec.record, cbc, NOW);
    expect(g.result.passed).toBe(true);
    expect(() => approveRecord(g.state, g.record, "Someone Else", "s", NOW)).toThrow(/declarations were made by "Ward Admin"/);
    st = approveRecord(g.state, g.record, "Ward Admin", "s", NOW).state;
    expect(run(st, swap(cbc, "4 EAST", "7 WEST")).state).toBe("accepted");
    expect(run(st, swap(cbc, "4 EAST", "7 NORTH")).state).toBe("refusal");
    expect(run(st, swap(cbc, "4 EAST", "21 EAST")).state).toBe("refusal");
  });
});

describe("D57: migration of browser state saved before field policies", () => {
  function legacyState(mutate?: (s: AppState) => void): string {
    const s = seedState();
    for (const r of s.records) {
      delete r.approvalRecord!.fieldPolicy;
      delete r.approvalRecord!.policyHash;
      delete r.fieldDeclarations;
      delete r.fieldDeclarationsBy;
    }
    mutate?.(s);
    return JSON.stringify(s);
  }
  it("the demo seed's own records are re-approved automatically; the demo keeps working", () => {
    const s = loadState(memory(legacyState()), NOW);
    expect(s.records.map((r) => r.status)).toEqual(["active", "active"]);
    expect(s.records.every((r) => r.approvalRecord?.policyHash)).toBe(true);
    expect(run(s, LAYOUT_SAMPLES.cbc.lines).state).toBe("accepted");
  });
  it("a rule a visitor approved stays invalidated with a reason, and can be re-reviewed", () => {
    const s = loadState(memory(legacyState((st) => { st.records[1]!.approvalRecord!.approvedBy = "A Visitor"; })), NOW);
    const bmp = s.records.find((r) => r.rule.layoutId === "bmp")!;
    expect(bmp).toMatchObject({ status: "invalidated", invalidationReason: "approval-predates-field-policy" });
    expect(run(s, LAYOUT_SAMPLES.bmp.lines).state).toBe("layout-mismatch"); // nothing runs it
    const draft = reReview(s, bmp, NOW).record;
    expect(draft.status).toBe("draft");
    expect(draft.fieldDeclarations).toBeUndefined();
  });
  it("a TAMPERED seed record is never replaced by a fresh seed: the tampering stays visible", () => {
    const s = loadState(memory(legacyState((st) => {
      (st.records[0]!.rule.lineClassifications[0] as { lineMatchExpression: string }).lineMatchExpression = ".*";
    })), NOW);
    const cbc = s.records.find((r) => r.rule.layoutId === "cbc")!;
    expect(cbc).toMatchObject({ status: "invalidated", invalidationReason: "storage-integrity-error" });
    expect(computeRuleHash(cbc.rule)).not.toBe(cbc.contentHash);
  });
});

describe("D58: the benign generator only produces legitimate printouts", () => {
  it("'another patient' variants change only declared slots, and only to real dates and times", () => {
    const s = seedState();
    for (const id of ["cbc", "bmp"] as const) {
      const rec = s.records.find((r) => r.rule.layoutId === id)!;
      const sample = LAYOUT_SAMPLES[id].lines;
      const a = anatomy(rec.rule, sample, run(s, sample), rec.fieldDeclarations ?? {});
      // The sample's own slot values, computed ONCE per layout (Claude Code, 4 Dec 2026). They depend only on the rule
      // and the fixed sample; recomputing them for every value of every variant (4,800 calls) was ~75% of this test's
      // time and pushed it past 5 s on the Node 22 CI runner. Every variant and every assertion is unchanged.
      const sampleValues = new Map(listFieldSlots(rec.rule, sample).map((x) => [x.key, x.sampleValues]));
      const r = rng(11);
      for (let i = 0; i < 200; i++) {
        const v = variant("identity", sample, a, r) as string[];
        expect(run(s, v).state).toBe("accepted");
        for (const slot of listFieldSlots(rec.rule, v)) {
          const decl = rec.fieldDeclarations?.[slot.key];
          for (const val of slot.sampleValues) {
            if (!decl) expect(sampleValues.get(slot.key)).toContain(val);
            else if (decl.type === "date") expect(validDate(val)).toBe(true);
            else if (decl.type === "time") expect(validTime(val)).toBe(true);
          }
        }
      }
    }
  });
});

describe("D54: the review CLI's --declare syntax", () => {
  it.each([
    ["3:f1=date", { key: "3:f1", decl: { type: "date" } }],
    ["3:f0=code:5", { key: "3:f0", decl: { type: "code", width: 5 } }],
    ["4:f0=digits:1-20", { key: "4:f0", decl: { type: "digits", min: 1, max: 20 } }],
    ["7:f0=decimal:0.5-10.5", { key: "7:f0", decl: { type: "decimal", min: "0.5", max: "10.5" } }],
    ["4:f1=word:EAST,WEST", { key: "4:f1", decl: { type: "word", vocabulary: ["EAST", "WEST"] } }],
  ])("parses %s", (v, expected) => {
    expect(parseDeclaration(v)).toEqual(expected);
  });
  it.each(["3:f1=date:x", "3:f0=code", "4:f0=digits:1", "x=date", "3:f0=anything"])("rejects %s", (v) => {
    expect(typeof parseDeclaration(v)).toBe("string");
  });
});
