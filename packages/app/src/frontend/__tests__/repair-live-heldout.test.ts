/**
 * Held-out adversarial check of the LIVE repair artifact (ai-repair-loop, task 12 / final self-critique).
 *
 * The live repair run (recorded in demo/recordings/cbc-repair1.json) passed the fixed validation gate.
 * That proves little about rules that pass the gate while being BROADER than the rule they replace
 * (the gate is "necessary, not sufficient"). This test replays the exact repaired rule through the
 * project's existing adversarial corpus (the same generator, classes and seed rule as
 * evaluation.test.ts) and requires: zero unsafe variants accepted, every benign variant accepted.
 *
 * "Approval" below happens ONLY inside an in-memory test state so the corpus can run through the
 * normal processing path. It approves nothing real and persists nothing.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { approveRecord, declareRecordFields, draftFromRecording, runGate, seedState, SEED_DECLARATIONS } from "../state.js";
import { evaluateLayout } from "../eval/corpus.js";

const FULL = process.env.EVAL_FULL === "1";
const PER_CLASS = FULL ? 1000 : 200;
const SEED = 20261201; // same seed as evaluation.test.ts (each layout/class stream is derived from it)
const T = "2026-12-01T00:00:00.000Z";
const REC = fileURLToPath(new URL("../demo/recordings/cbc-repair1.json", import.meta.url));

describe("live-repaired CBC rule survives the adversarial corpus", () => {
  const rec = JSON.parse(readFileSync(REC, "utf8"));
  let s = seedState();
  const d = draftFromRecording(s, rec, T);
  s = d.state;
  const dec = declareRecordFields(s, d.draft!, SEED_DECLARATIONS.cbc, "Held-out test harness", T);
  s = dec.state;
  const g = runGate(s, dec.record, LAYOUT_SAMPLES.cbc.lines, T);
  const approved = approveRecord(g.state, g.record, "Held-out test harness", "in-memory evaluation only", T);
  const active = approved.state.records.find((r) => r.status === "active" && r.rule.layoutId === "cbc")!;
  const results = evaluateLayout(approved.state, active, LAYOUT_SAMPLES.cbc.lines, PER_CLASS, SEED);

  it("the recording is the live artifact and the repaired rule passes the complete gate", () => {
    expect(rec.via).toBe("live provider");
    expect(rec.aiModel).toBeTruthy();
    expect(g.result.passed).toBe(true);
    expect(g.result.cases.length).toBeGreaterThanOrEqual(48);
  });

  it("the repaired rule is a different rule version than the shipped CBC rule", () => {
    const shipped = seedState().records.find((r) => r.status === "active" && r.rule.layoutId === "cbc")!;
    expect(active.contentHash).not.toBe(shipped.contentHash);
  });

  it("accepts NO unsafe variant", () => {
    const unsafe = results.filter((r) => r.cls.family === "unsafe");
    expect(unsafe.length).toBeGreaterThan(5);
    for (const r of unsafe) expect({ cls: r.cls.id, accepted: r.spoolgeist.accepted }).toEqual({ cls: r.cls.id, accepted: 0 });
  });

  it("accepts every benign variant", () => {
    for (const r of results.filter((x) => x.cls.family === "benign")) {
      expect({ cls: r.cls.id, accepted: r.spoolgeist.accepted }).toEqual({ cls: r.cls.id, accepted: r.generated });
    }
  });

  it("the attacks have teeth: the same patterns used as a SEARCH would have reported success on many unsafe variants", () => {
    const unsafe = results.filter((r) => r.cls.family === "unsafe");
    const generated = unsafe.reduce((n, r) => n + r.generated, 0);
    const naive = unsafe.reduce((n, r) => n + r.naiveSucceeded, 0);
    expect(generated).toBeGreaterThan(1000);
    expect(naive / generated).toBeGreaterThan(0.2);
    // Spoolgeist itself accepted none of them (asserted per class above).
    expect(unsafe.reduce((n, r) => n + r.spoolgeist.accepted, 0)).toBe(0);
  });

  it("generated a non-trivial number of variants (not vacuous)", () => {
    const total = results.reduce((n, r) => n + r.generated, 0);
    expect(total).toBeGreaterThan(PER_CLASS * results.length * 0.9);
  });
  it.runIf(FULL)("prints the held-out counts quoted in the docs (EVAL_FULL=1 only)", () => {
    const sum = (fam: string, k: "generated" | "accepted" | "naive") =>
      results.filter((r) => r.cls.family === fam).reduce((n, r) => n + (k === "generated" ? r.generated : k === "accepted" ? r.spoolgeist.accepted : r.naiveSucceeded), 0);
    console.log(`HELD-OUT live-repaired CBC rule: unsafe ${sum("unsafe", "generated")} generated, ${sum("unsafe", "accepted")} accepted (search-based succeeded on ${sum("unsafe", "naive")}); benign ${sum("benign", "accepted")} of ${sum("benign", "generated")} accepted; gate ${g.result.cases.length} cases`);
  });
});
