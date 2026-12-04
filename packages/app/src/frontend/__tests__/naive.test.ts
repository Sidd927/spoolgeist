/**
 * The overview's central claim, as a test: with the SAME approved CBC rule, a
 * search-based extractor reports success on the tampered printout, while the
 * engine refuses it. If the engine ever stopped refusing, this would fail.
 */
import { describe, it, expect } from "vitest";
import { DEMO_REPORTS } from "../demo/samples.js";
import { makeReport, process, seedState } from "../state.js";
import { naiveExtract } from "../naive.js";

const state = seedState();
const cbc = state.records.find((r) => r.rule.layoutId === "cbc")!.rule;
const lines = (id: string) => DEMO_REPORTS.find((d) => d.id === id)!.lines;

describe("search-based extraction vs the engine, same rule", () => {
  it("both read the clean printout identically", () => {
    const n = naiveExtract(cbc, lines("cbc-clean"));
    const r = process(state, makeReport(lines("cbc-clean"), "c", "2026-12-01T00:00:00Z", "t"));
    expect(r.state).toBe("accepted");
    expect(n.values.map((v) => v.value)).toEqual(r.extractedValues.map((v) => v.rawValue));
  });

  it("on the tampered printout the search still reads 13.5; the engine refuses", () => {
    const n = naiveExtract(cbc, lines("cbc-whisper"));
    expect(n.values.find((v) => v.name === "Hemoglobin")?.value).toBe("13.5");
    expect(n.values).toHaveLength(4);
    const r = process(state, makeReport(lines("cbc-whisper"), "w", "2026-12-01T00:00:00Z", "t"));
    expect(r.state).toBe("refusal");
  });

  it("an injected line is simply ignored by the search", () => {
    const n = naiveExtract(cbc, lines("cbc-extra-line"));
    expect(n.values).toHaveLength(4);
    expect(n.ignoredLines).toContain(10);
  });
});
