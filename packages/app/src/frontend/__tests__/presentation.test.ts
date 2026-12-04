/**
 * Tests for the presentation layer (Claude Code, redesign 1 Dec 2026): the
 * verification chain, verdict sentences and findings must say exactly what the
 * engine decided, no more; gate groups must cover every case exactly once.
 */
import { describe, it, expect } from "vitest";
import { computeRuleHash, evaluateProposal, runValidationGate } from "@spoolgeist/core";
import { DEMO_REPORTS, LAYOUT_SAMPLES } from "../demo/samples.js";
import { makeReport, process, seedState } from "../state.js";
import { checks, findings, marginNote, verdictSentence } from "../verification.js";
import { groupCases, plainCaseLabel } from "../gate-groups.js";
import { loosenOnePattern } from "../rule-edits.js";
import { SAMPLE_JOBS, loadUserJobs, newJob } from "../jobs.js";
import { changedLine, firstToShow, isStructural } from "../components/MutationMatrix.js";
import { compareReaders } from "../views/Overview.js";

const NOW = "2026-12-01T00:00:00.000Z";
const state = seedState();
const run = (id: string) => {
  const d = DEMO_REPORTS.find((x) => x.id === id)!;
  const r = process(state, makeReport(d.lines, id, NOW, "test"));
  const rule = state.records.find((x) => x.contentHash === r.ruleContentHash);
  return { r, rule };
};

describe("verification chain", () => {
  it("accepted: every check passes", () => {
    const { r, rule } = run("cbc-clean");
    expect(checks(r, rule).map((c) => c.state)).toEqual(["pass", "pass", "pass", "pass", "pass", "pass", "pass"]);
    expect(verdictSentence(r, rule)).toBe("All 15 lines are explained and 4 results are released.");
  });

  it("a printout cut off after its results (D45): one finding for the missing end, checks fail at completeness", () => {
    const d = DEMO_REPORTS.find((x) => x.id === "cbc-clean")!;
    const r = process(state, makeReport(d.lines.slice(0, -2), "cut", NOW, "test"));
    const rule = state.records.find((x) => x.contentHash === r.ruleContentHash);
    expect(r.state).toBe("refusal");
    const f = findings(r);
    expect(f.primary.map((x) => x.title)).toEqual(["The end of the printout is missing"]);
    const c = Object.fromEntries(checks(r, rule).map((x) => [x.id, x.state]));
    expect(c).toMatchObject({ lines: "pass", complete: "fail", plausible: "skip" });
  });

  it("appended text: fails at 'every line explained', plausibility is not claimed", () => {
    const { r, rule } = run("cbc-whisper");
    const c = Object.fromEntries(checks(r, rule).map((x) => [x.id, x.state]));
    expect(c).toMatchObject({ layout: "pass", integrity: "pass", lines: "fail", plausible: "skip" });
    expect(verdictSentence(r, rule)).toBe("Line 9 contains text the approved Complete Blood Count rule does not explain.");
    const f = findings(r);
    expect(f.primary).toHaveLength(1);
    expect(f.alsoUnverified).toEqual(["Hemoglobin"]);
  });

  it("truncation: the missing result IS the finding", () => {
    const { r } = run("cbc-truncated");
    const f = findings(r);
    expect(f.primary.map((x) => x.title)).toEqual(["Platelets is missing from the printout"]);
    expect(f.alsoUnverified).toEqual([]);
  });

  it("unit change (literal unit in the rule): the line is unexplained, and the values check claims only explained lines", () => {
    const { r, rule } = run("cbc-unit");
    const c = Object.fromEntries(checks(r, rule).map((x) => [x.id, x]));
    expect(c.lines?.state).toBe("fail");
    expect(c.values?.detail).toBe("Values on the explained lines are plain numbers in the approved unit.");
    expect(marginNote(r, 8)).toEqual({ kind: "problem", text: "Not explained by the rule" });
  });

  it("unit change (unit captured by the rule): the values check fails and the margin says why", () => {
    const base = state.records[0]!;
    const rule = structuredClone(base.rule);
    const hgb = rule.lineClassifications.find((x) => x.kind === "extract" && x.measurementId === "hgb") as { lineMatchExpression: string };
    hgb.lineMatchExpression = hgb.lineMatchExpression.replace("(?P<unit>g/dL)", "(?P<unit>\\S+)");
    const lines = DEMO_REPORTS.find((x) => x.id === "cbc-unit")!.lines;
    const r = evaluateProposal(makeReport(lines, "u", NOW, "test"), rule);
    expect(checks(r).find((x) => x.id === "values")?.state).toBe("fail");
    expect(marginNote(r, 8)).toEqual({ kind: "problem", text: "Hemoglobin: unit changed" });
  });

  it("review: plausibility warns, nothing fails", () => {
    const { r, rule } = run("cbc-implausible");
    const states = checks(r, rule).map((c) => c.state);
    expect(states).not.toContain("fail");
    expect(states.at(-1)).toBe("warn");
    expect(findings(r).review).toHaveLength(1);
  });

  it("unknown layout: stops at layout, claims nothing after it", () => {
    const { r } = run("lipid-unknown");
    expect(checks(r).map((c) => c.state)).toEqual(["pass", "fail", "skip", "skip", "skip", "skip", "skip"]);
  });
});

describe("template variation (G1) in the job view", () => {
  it("names a second patient-ID line precisely", () => {
    const clean = DEMO_REPORTS.find((x) => x.id === "cbc-clean")!.lines;
    const lines = [...clean.slice(0, 5), "PATIENT ID : SYN-99999          COLLECTED : 2026-10-31 23:47", ...clean.slice(5)];
    const r = process(state, makeReport(lines, "pid", NOW, "test"));
    expect(r.state).toBe("review");
    expect(findings(r).review[0]?.title).toBe("Line 6 repeats a fixed line with different text");
  });
});

describe("gate groups", () => {
  it("cover every case exactly once and keep the pass count", () => {
    const sample = LAYOUT_SAMPLES.cbc;
    const rule = state.records[0]!.rule;
    const v = runValidationGate({ rule, sampleLines: sample.lines, otherLayoutSamples: [LAYOUT_SAMPLES.bmp], ranAt: NOW });
    const groups = groupCases(v);
    const ids = groups.flatMap((g) => g.cases.map((c) => c.caseId));
    expect(new Set(ids).size).toBe(v.cases.length);
    expect(ids.length).toBe(v.cases.length);
    expect(groups.find((g) => g.id === "other")).toBeUndefined();
    expect(groups.reduce((n, g) => n + g.passed, 0)).toBe(v.cases.filter((c) => c.passed).length);
  });
});

describe("careless edit demonstration", () => {
  it("changes the hash (voiding approval) and the gate catches it", () => {
    const rule = state.records[0]!.rule;
    const e = loosenOnePattern(rule)!;
    expect(e.after.endsWith(".*")).toBe(true);
    expect(computeRuleHash(e.rule)).not.toBe(computeRuleHash(rule));
    const v = runValidationGate({ rule: e.rule, sampleLines: LAYOUT_SAMPLES.cbc.lines, ranAt: NOW });
    expect(v.passed).toBe(false);
  });

  it("the gate detail opens on the attack that gets through, not on the structural check", () => {
    const rule = state.records[0]!.rule;
    const sample = LAYOUT_SAMPLES.cbc.lines;
    const v = runValidationGate({ rule: loosenOnePattern(rule)!.rule, sampleLines: sample, ranAt: NOW });
    const ordered = groupCases(v).flatMap((g) => g.cases);
    const c = ordered.find((x) => x.caseId === firstToShow(ordered, sample))!;
    expect(c.passed).toBe(false);
    expect(isStructural(c)).toBe(false);
    expect(changedLine(sample, c)).not.toBeNull();
    expect(ordered.some((x) => isStructural(x) && !x.passed)).toBe(true);
  });

  it("when every check passes, the detail opens on text appended to a result line", () => {
    const rule = state.records[0]!.rule;
    const sample = LAYOUT_SAMPLES.cbc.lines;
    const v = runValidationGate({ rule, sampleLines: sample, ranAt: NOW });
    const ordered = groupCases(v).flatMap((g) => g.cases);
    expect(firstToShow(ordered, sample)).toMatch(/^LS-(?!line\d).+-appended$/);
  });
});

describe("gate labels for readers", () => {
  it("structural checks read in plain words; the engine's own label and verdict are untouched", () => {
    const rule = state.records[0]!.rule;
    const v = runValidationGate({ rule: loosenOnePattern(rule)!.rule, sampleLines: LAYOUT_SAMPLES.cbc.lines, ranAt: NOW });
    const t = v.cases.find((c) => c.caseId === "LS-template")!;
    expect(t.caseLabel).toMatch(/literal anchor/);
    expect(t.passed).toBe(false);
    expect(plainCaseLabel(t)).not.toMatch(/literal anchor|alternation/);
    const other = v.cases.find((c) => c.caseId.endsWith("-appended"))!;
    expect(plainCaseLabel(other)).toBe(other.caseLabel);
  });
});

describe("overview duel: one sentence judges both readers", () => {
  it("credits Spoolgeist only when the readers disagree", () => {
    expect(compareReaders(true, true, "refusal", 4)).toBe("Only Spoolgeist noticed that line 9 changed.");
    expect(compareReaders(true, true, "accepted", 4)).toBe("Both readers accept this version of line 9.");
    expect(compareReaders(false, true, "accepted", 4)).toBe("As printed, both readers return the same 4 values.");
    expect(compareReaders(true, false, "refusal", 3)).toBe("Neither released a hemoglobin value. Only Spoolgeist says why.");
  });
});

describe("jobs", () => {
  it("edits never alter the captured printout: they create a new job", () => {
    const parent = SAMPLE_JOBS[0]!;
    const j = newJob([...parent.lines, "EXTRA"], NOW, SAMPLE_JOBS, parent);
    expect(j.source).toBe("edited");
    expect(j.parentId).toBe(parent.id);
    expect(parent.lines).not.toContain("EXTRA");
  });

  it("ignores malformed stored jobs", () => {
    const store = { getItem: () => JSON.stringify([{ id: 1 }, { id: "a", title: "t", source: "pasted", lines: ["x"], createdAt: NOW }, { id: "b", title: "t", source: "sample", lines: [] }]) };
    expect(loadUserJobs(store).map((j) => j.id)).toEqual(["a"]);
  });
});
