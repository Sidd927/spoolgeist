/** Tests for repair eligibility and session creation (Kiro, spec: ai-repair-loop task 3.2). */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { runValidationGate } from "../validation-gate.js";
import { createDraft, recordValidation, approve } from "../rule-lifecycle.js";
import { sha256Hex } from "../rule-hash.js";
import {
  checkRepairEligibility, createRepairSession, RepairError,
  DEFAULT_MAX_ATTEMPTS, HARD_MAX_ATTEMPTS,
} from "../repair-session.js";
import type { RuleRecord, RuleStatus, ValidationResult } from "../types.js";
import { CBC_LINES, cbcRule } from "./fixtures.js";

const NOW = "2026-11-28T12:00:00.000Z";
const BMP = ["BASIC METABOLIC PANEL  *** SYNTHETIC ***", "NA   140  mmol/L", "END OF REPORT"];
const STATUSES: RuleStatus[] = ["draft", "validation-failed", "validated", "approved", "active", "invalidated", "revoked"];

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

/** Real gate runs on the CBC fixture: a loosened rule fails, the shipped one passes. */
function gate(loosen: boolean): { record: RuleRecord; validation: ValidationResult } {
  const base = cbcRule();
  const rule = loosen
    ? { ...base, lineClassifications: [...base.lineClassifications, { kind: "ignore" as const, reason: "anything else", lineMatchExpression: ".*" }] }
    : base;
  const draft = createDraft(rule, { kind: "recorded-ai", model: "m" }, NOW);
  const validation = runValidationGate({ rule, sampleLines: CBC_LINES, otherLayoutSamples: [{ layoutId: "bmp", lines: BMP }], ranAt: NOW });
  return { record: draft, validation };
}

const failed = gate(true);
const passed = gate(false);

const APPROVAL = { approvedAt: NOW, approvedBy: "A. Human", ruleContentHash: "x", validationRunId: "r", scopeStatement: "s" };

type ValKind = "absent" | "passed" | "failed";

function build(status: RuleStatus, hashMatch: boolean, approval: boolean, val: ValKind) {
  const record: RuleRecord = { ...failed.record, status, ...(approval ? { approvalRecord: APPROVAL } : {}) };
  const base = val === "passed" ? passed.validation : failed.validation;
  const validation: ValidationResult | undefined =
    val === "absent" ? undefined : { ...base, ruleContentHash: hashMatch ? record.contentHash : "0".repeat(64) };
  return { record, validation };
}

function predicate(status: RuleStatus, hashMatch: boolean, approval: boolean, val: ValKind): boolean {
  return (status === "draft" || status === "validation-failed") && val === "failed" && hashMatch && !approval;
}

describe("fixtures are real", () => {
  it("the loosened rule fails the gate and the shipped rule passes", () => {
    expect(failed.validation.passed).toBe(false);
    expect(passed.validation.passed).toBe(true);
    expect(failed.validation.ruleContentHash).toBe(failed.record.contentHash);
  });
});

describe("checkRepairEligibility matrix", () => {
  for (const status of STATUSES) for (const hashMatch of [true, false]) for (const approval of [true, false])
    for (const val of ["absent", "passed", "failed"] as const) {
      const expected = predicate(status, hashMatch, approval, val);
      it(`${status} / hash ${hashMatch ? "match" : "mismatch"} / approval ${approval ? "yes" : "no"} / validation ${val} -> ${expected ? "ok" : "refused"}`, () => {
        const { record, validation } = build(status, hashMatch, approval, val);
        const r = checkRepairEligibility(record, validation);
        expect(r.ok).toBe(expected);
        expect(r.reasons.length === 0).toBe(expected);
        if (validation?.passed === false || validation === undefined) {
          // createRepairSession agrees whenever it can be called
          if (validation) {
            if (expected) expect(createRepairSession(record, validation, NOW).status).toBe("awaiting-repair");
            else expect(() => createRepairSession(record, validation, NOW)).toThrow(RepairError);
          }
        }
      });
    }

  it("lists every violated condition", () => {
    const { record, validation } = build("active", false, true, "failed");
    const r = checkRepairEligibility(record, validation);
    expect(r.reasons).toHaveLength(3);
  });

  it("a real validation-failed record from the lifecycle is eligible", () => {
    const rec = recordValidation(failed.record, failed.validation, NOW);
    expect(rec.status).toBe("validation-failed");
    expect(checkRepairEligibility(rec, failed.validation).ok).toBe(true);
  });

  it("adversarial #5: a real active record throws and is unchanged", () => {
    const rec = recordValidation(createDraft(cbcRule(), { kind: "operator" }, NOW), passed.validation, NOW);
    const active = approve(rec, passed.validation, "A. Human", "scope", NOW);
    expect(active.status).toBe("active");
    deepFreeze(active);
    const snapshot = JSON.stringify(active);
    expect(() => createRepairSession(active, failed.validation, NOW)).toThrow(RepairError);
    expect(JSON.stringify(active)).toBe(snapshot);
  });
});

describe("createRepairSession", () => {
  it("builds the initial session with the specified id", () => {
    const s = createRepairSession(failed.record, failed.validation, NOW);
    expect(s).toEqual({
      sessionId: "repair-" + sha256Hex(failed.record.contentHash + "|" + NOW).slice(0, 12),
      ruleContentHash: failed.record.contentHash,
      startedAt: NOW,
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      attemptsUsed: 0,
      liveCallCount: 0,
      status: "awaiting-repair",
      lastFeedbackHash: null,
      lastFailureReason: null,
      attempts: [],
    });
    expect(DEFAULT_MAX_ATTEMPTS).toBe(3);
    expect(HARD_MAX_ATTEMPTS).toBe(5);
  });

  it("does not mutate deep-frozen inputs", () => {
    const record = deepFreeze(structuredClone(failed.record));
    const validation = deepFreeze(structuredClone(failed.validation));
    const before = JSON.stringify([record, validation]);
    expect(() => createRepairSession(record, validation, NOW)).not.toThrow();
    expect(() => createRepairSession({ ...record, status: "active" }, validation, NOW)).toThrow(RepairError);
    expect(JSON.stringify([record, validation])).toBe(before);
  });

  it("is deterministic and sessionId varies with startedAt", () => {
    const a = createRepairSession(failed.record, failed.validation, NOW);
    expect(createRepairSession(failed.record, failed.validation, NOW)).toEqual(a);
    expect(createRepairSession(failed.record, failed.validation, "2026-11-29T00:00:00.000Z").sessionId).not.toBe(a.sessionId);
  });

  it("RepairError lists every reason (eligibility and limits together)", () => {
    try {
      createRepairSession({ ...failed.record, status: "active" }, failed.validation, NOW, 9);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RepairError);
      expect((e as RepairError).name).toBe("RepairError");
      expect((e as RepairError).reasons).toHaveLength(2);
    }
  });
});

describe("maxAttempts limits", () => {
  const ok = [1, 2, 3, 4, 5];
  const bad = [0, 6, -1, 2.5, NaN, Infinity, 100];
  for (const m of ok) it(`accepts ${m}`, () => {
    expect(createRepairSession(failed.record, failed.validation, NOW, m).maxAttempts).toBe(m);
  });
  for (const m of bad) it(`rejects ${m}`, () => {
    expect(() => createRepairSession(failed.record, failed.validation, NOW, m)).toThrow(RepairError);
  });
});

describe("Feature: ai-repair-loop, Property 1: Eligibility is exactly the predicate", () => {
  // **Validates: Requirements 1.1, 1.2**
  it("ok iff predicate; creation throws otherwise and leaves inputs unchanged", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...STATUSES), fc.boolean(), fc.boolean(), fc.constantFrom<ValKind>("absent", "passed", "failed"),
        (status, hashMatch, approval, val) => {
          const { record, validation } = build(status, hashMatch, approval, val);
          deepFreeze(record); if (validation) deepFreeze(validation);
          const before = JSON.stringify([record, validation]);
          const expected = predicate(status, hashMatch, approval, val);
          expect(checkRepairEligibility(record, validation).ok).toBe(expected);
          if (validation) {
            if (expected) createRepairSession(record, validation, NOW);
            else expect(() => createRepairSession(record, validation, NOW)).toThrow(RepairError);
          }
          expect(JSON.stringify([record, validation])).toBe(before);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("Feature: ai-repair-loop, Property 5 (creation side): attempt bound inside core", () => {
  // **Validates: Requirements 4.1, 4.2**
  it("1..5 accepted, default 3", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), (m) => {
        expect(createRepairSession(failed.record, failed.validation, NOW, m).maxAttempts).toBe(m);
      }),
    );
    expect(createRepairSession(failed.record, failed.validation, NOW).maxAttempts).toBe(3);
  });

  it("any other number throws", () => {
    const outside = fc.oneof(
      fc.integer({ max: 0 }), fc.integer({ min: 6 }),
      fc.double({ noNaN: false }).filter((d) => !(Number.isInteger(d) && d >= 1 && d <= 5)),
    );
    fc.assert(
      fc.property(outside, (m) => {
        expect(() => createRepairSession(failed.record, failed.validation, NOW, m)).toThrow(RepairError);
      }),
      { numRuns: 200 },
    );
  });
});
