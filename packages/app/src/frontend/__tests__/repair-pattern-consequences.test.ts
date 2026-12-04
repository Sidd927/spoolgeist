/**
 * Consequences of the live repair's pattern broadening (release hardening, item 2).
 *
 * The live repair (demo/recordings/cbc-repair1.json) rewrote four value patterns from
 * `[0-9]+\.[0-9]+|[0-9]+` to the looser `[0-9.]+`. Question: can a malformed numeric string now get through?
 * Method: run malformed value tokens through the PRODUCTION processing path (an in-memory active rule) for the
 * repaired rule and for the shipped rule, and compare. "Approval" here exists only in an in-memory test state.
 *
 * Finding pinned by these tests: the broadened patterns change the REASON a malformed value is refused
 * ("tampered-value" instead of "unexplained"), never the OUTCOME. The engine's exact-decimal check
 * (isPlainDecimal) is independent of the line pattern, so no tested token is accepted or sent to review.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isPlainDecimal } from "@spoolgeist/core";
import type { RuleRecord } from "@spoolgeist/core";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { approveRecord, draftFromRecording, makeReport, process as processReport, runGate, seedState, type AppState } from "../state.js";

const T = "2026-12-01T00:00:00.000Z";
const lines = LAYOUT_SAMPLES.cbc.lines;
const rec = JSON.parse(readFileSync(fileURLToPath(new URL("../demo/recordings/cbc-repair1.json", import.meta.url)), "utf8"));

function repairedState(): { state: AppState; record: RuleRecord } {
  const s0 = seedState();
  const d = draftFromRecording(s0, rec, T);
  const g = runGate(d.state, d.draft!, lines, T);
  expect(g.result.passed).toBe(true); // precondition: the repaired rule passes the complete gate
  const a = approveRecord(g.state, g.record, "Held-out test harness", "in-memory evaluation only", T);
  return { state: a.state, record: a.state.records.find((r) => r.status === "active" && r.rule.layoutId === "cbc")! };
}
const broad = repairedState();
const shippedState = seedState();
const shipped = shippedState.records.find((r) => r.status === "active" && r.rule.layoutId === "cbc")!;

/** The four classifications the live repair broadened (indices 7..10 = hemoglobin, WBC, platelets, hematocrit). */
const BROADENED = [7, 8, 9, 10].map((i) => {
  const c = broad.record.rule.lineClassifications[i]!;
  if (c.kind !== "extract") throw new Error("expected extract at " + i);
  return { id: c.measurementId, name: c.measurementName, pattern: c.lineMatchExpression };
});

function valueSpan(state: AppState, measurementId: string) {
  const clean = processReport(state, makeReport(lines, "clean", T, "t"));
  expect(clean.state).toBe("accepted");
  const v = clean.extractedValues.find((x) => x.measurementId === measurementId)!;
  return { ln: v.provenance.lineNumber, start: v.provenance.startOffset, end: v.provenance.endOffset, raw: v.rawValue };
}
function withToken(state: AppState, measurementId: string, token: string) {
  const { ln, start, end } = valueSpan(state, measurementId);
  const l = lines[ln]!;
  const out = lines.map((x, i) => (i === ln ? l.slice(0, start) + token + l.slice(end) : x));
  return { ln, result: processReport(state, makeReport(out, "tok", T, "t")) };
}

/** Tokens the broadened `[0-9.]+` can capture but a plain decimal cannot be. */
const LEXICAL_MALFORMED = ["1.2.3", "..", ".", "1.", ".5", "0.5.", "1..2", "12345678901", "1.1234567"];
/** Tokens the broadened pattern cannot even lex (not digits and dots). */
const NON_LEXICAL = ["-1", "+1", "1e5", "0x1F", "1,5", "1 2", "NaN", "Infinity"];

describe("exact-decimal grammar (the check that is independent of any line pattern)", () => {
  it.each(["1.2.3", "..", ".", "1.", ".5", "", "-", "+1", "1e5", "0x1F", "1,5", "1 2", "NaN", "1234567890", "1.1234567", "\u0663"])(
    "rejects %j", (t) => expect(isPlainDecimal(t)).toBe(false));
  it.each(["0", "5", "13.5", "007.5", "123456789", "1.123456", "-1"])("accepts %j (documented grammar)", (t) => expect(isPlainDecimal(t)).toBe(true));
});

describe("the repaired rule really is broader (precondition, not an assumption)", () => {
  it.each(BROADENED)("$name: pattern now uses [0-9.]+ for the value", ({ pattern }) => {
    expect(pattern).toContain("(?P<value>[0-9.]+)");
  });
  it("the shipped rule uses the narrower alternation for the same four measurements", () => {
    for (const i of [7, 8, 9, 10]) {
      const c = shipped.rule.lineClassifications[i]!;
      expect(c.kind === "extract" && c.lineMatchExpression).toContain("(?P<value>[0-9]+\\.[0-9]+|[0-9]+)");
    }
  });
});

describe.each([
  ["repaired (broadened) rule", broad.state],
  ["shipped rule", shippedState],
])("%s: malformed numeric strings never get through", (_label, state) => {
  for (const m of BROADENED) {
    describe(m.name, () => {
      it.each([...LEXICAL_MALFORMED, ...NON_LEXICAL])("token %j is REFUSED, the line is kept, nothing is extracted for it", (tok) => {
        const { ln, result } = withToken(state, m.id, tok);
        expect(result.state).toBe("refusal"); // never accepted, never merely 'review'
        const off = (result.offendingLines ?? []).find((o) => o.lineNumber === ln);
        expect(off, "the offending line must be preserved and shown").toBeDefined();
        expect(result.extractedValues.some((v) => v.measurementId === m.id)).toBe(false);
        expect(result.aiCallCount).toBe(0);
      });
    });
  }
});

describe("the consequence of the broadening is the REASON, not the outcome", () => {
  const FIVE = ["1.2.3", "..", ".", "1.", ".5"];
  it.each(FIVE)("repaired rule: %j is refused as tampered-value (pattern lexes it, decimal check rejects it)", (tok) => {
    for (const m of BROADENED) {
      const { ln, result } = withToken(broad.state, m.id, tok);
      expect(result.state).toBe("refusal");
      expect((result.offendingLines ?? []).find((o) => o.lineNumber === ln)?.reason).toBe("tampered-value");
    }
  });
  it.each(FIVE)("shipped rule: %j is refused as unexplained (pattern cannot lex it)", (tok) => {
    for (const m of BROADENED) {
      const { ln, result } = withToken(shippedState, m.id, tok);
      expect(result.state).toBe("refusal");
      expect((result.offendingLines ?? []).find((o) => o.lineNumber === ln)?.reason).toBe("unexplained");
    }
  });
});

describe("benign values are unaffected", () => {
  it.each(BROADENED)("$name: the printed value, and zero-padded or whole-number forms, are still accepted by both rules", ({ id }) => {
    for (const state of [broad.state, shippedState]) {
      const raw = valueSpan(state, id).raw;
      expect(withToken(state, id, raw).result.state).toBe("accepted");
      expect(withToken(state, id, "0" + raw).result.state).toBe("accepted"); // known, documented: leading zeros are accepted as printed (G4)
    }
  });
});
