/**
 * Broken seed fixture (ai-repair-loop task 8). The fixture is a hand-loosened
 * synthetic CBC rule; the REAL, unmodified gate must genuinely fail it.
 */
import { describe, it, expect } from "vitest";
import {
  parseRuleProposal,
  runValidationGate,
  createDraft,
  recordValidation,
  checkRepairEligibility,
  createRepairSession,
  serializeGateFeedback,
  MAX_FEEDBACK_CHARS,
  MAX_FEEDBACK_ITEMS,
} from "@spoolgeist/core";
import { RECORDINGS } from "../demo/recordings.js";
import { BROKEN_CBC_SEED, loadBrokenCbcRule, buildGateInput, SEED_RAN_AT } from "../demo/repair-seed.js";

// The seed's footer gained ".*". Since D52 that is not a line template, so LS-template fails too (and is listed
// first in feedback, D56); the original appended-text case still fails on its own.
const EXPECTED_FAILING = ["LS-template", "LS-line15-appended"];
const NOW = "2026-11-28T00:00:00.000Z";
const source = { kind: "operator" as const };

function failedRecord(rule = loadBrokenCbcRule()) {
  const result = runValidationGate(buildGateInput(rule));
  return { result, record: recordValidation(createDraft(rule, source, NOW), result, NOW) };
}

describe("broken CBC seed fixture", () => {
  it("is honestly labelled as a synthetic fixture, not an AI response", () => {
    expect(BROKEN_CBC_SEED.fixtureKind).toBe("hand-loosened-synthetic-fixture");
    expect(BROKEN_CBC_SEED.aiModel).toBe("none (synthetic fixture)");
    expect(BROKEN_CBC_SEED.via).toMatch(/NOT an AI response/);
  });

  it("parses via the real parseRuleProposal", () => {
    expect(parseRuleProposal(BROKEN_CBC_SEED.responseText).rule).toBeDefined();
  });

  it("is the shipped CBC rule with exactly one pattern loosened", () => {
    const good = parseRuleProposal(RECORDINGS.cbc.responseText).rule!;
    const bad = loadBrokenCbcRule();
    expect(bad.lineClassifications[BROKEN_CBC_SEED.looseningIndex]).toMatchObject({ lineMatchExpression: BROKEN_CBC_SEED.after });
    const restored = structuredClone(bad);
    (restored.lineClassifications[BROKEN_CBC_SEED.looseningIndex] as { lineMatchExpression: string }).lineMatchExpression = BROKEN_CBC_SEED.before;
    expect(restored).toEqual(good);
  });

  it("is genuinely FAILED by the real gate, with the pinned failing case ids", () => {
    const { result } = failedRecord();
    expect(result.passed).toBe(false);
    expect(result.cases.filter((c) => !c.passed).map((c) => c.caseId)).toEqual(EXPECTED_FAILING);
    expect(EXPECTED_FAILING.some((id) => /^LS-.*-appended$/.test(id))).toBe(true);
  });

  it("control: the shipped CBC rule passes the identical gate input", () => {
    const good = parseRuleProposal(RECORDINGS.cbc.responseText).rule!;
    const input = buildGateInput(good);
    expect(input.ranAt).toBe(SEED_RAN_AT);
    expect(input.otherLayoutSamples?.length).toBeGreaterThan(0);
    expect(runValidationGate(input).passed).toBe(true);
  });

  it("is repair-eligible after validation fails, and a repair session can be created", () => {
    const { result, record } = failedRecord();
    expect(record.status).toBe("validation-failed");
    expect(checkRepairEligibility(record, result)).toEqual({ ok: true, reasons: [] });
    expect(createRepairSession(record, result, NOW).status).toBeDefined();
  });

  it("gate feedback is bounded and names the loosened component", () => {
    const { result } = failedRecord();
    const fb = serializeGateFeedback(result);
    expect(fb.items.length).toBeGreaterThan(0);
    expect(fb.items.length).toBeLessThanOrEqual(MAX_FEEDBACK_ITEMS);
    expect(JSON.stringify(fb).length).toBeLessThanOrEqual(MAX_FEEDBACK_CHARS);
    expect(fb.items.map((i) => i.caseId)).toEqual(EXPECTED_FAILING);
    expect(fb.items.find((i) => i.caseId === "LS-line15-appended")!.component).toMatch(/^line:15:/);
  });
});
