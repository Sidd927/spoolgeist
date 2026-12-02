/**
 * Safety tests for the repair session (Kiro, spec: ai-repair-loop task 4.3).
 * Covers Properties 2 and 4, negative tests N1 and N2, the PART 1 audit
 * regression (hashes on every attempt) and terminal absorption.
 * Lifecycle behaviour itself is covered by rule-lifecycle.test.ts; N2 here only
 * extends it to the repair-session boundary.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runValidationGate } from "../validation-gate.js";
import { createDraft, modify, approve, recordValidation, revoke, verifyIntegrity } from "../rule-lifecycle.js";
import * as repairFeedbackMod from "../repair-feedback.js";
import * as repairPromptMod from "../repair-prompt.js";
import * as repairSessionMod from "../repair-session.js";
import * as repairChangeMod from "../repair-change.js";
import { applyRepairEvent, createRepairSession, RepairError } from "../repair-session.js";
import type { RepairEvent, RepairSession, RepairStatus } from "../repair-session.js";
import type { RuleRecord, ValidationResult } from "../types.js";
import { CBC_LINES, cbcRule } from "./fixtures.js";
import { stripCommentsAndStrings } from "./repair-session.testkit.js";

const NOW = "2026-11-28T12:00:00.000Z";
const T = "2026-11-28T12:00:01.000Z";
const BMP = ["BASIC METABOLIC PANEL  *** SYNTHETIC ***", "NA   140  mmol/L", "END OF REPORT"];
const ALLOWED: readonly RepairStatus[] = [
  "awaiting-repair", "awaiting-provider", "awaiting-gate", "gate-passed", "exhausted", "stalled", "cancelled",
];

/** Recursive freeze: any later mutation throws TypeError (ESM is strict). */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

// Real gate run: a loosened rule fails the gate, giving a genuine failed draft.
function failedFixture(): { record: RuleRecord; validation: ValidationResult } {
  const base = cbcRule();
  const rule = { ...base, lineClassifications: [...base.lineClassifications, { kind: "ignore" as const, reason: "anything else", lineMatchExpression: ".*" }] };
  const record = createDraft(rule, { kind: "recorded-ai", model: "m" }, NOW);
  const validation = runValidationGate({ rule, sampleLines: CBC_LINES, otherLayoutSamples: [{ layoutId: "bmp", lines: BMP }], ranAt: NOW });
  return { record, validation };
}
const FAILED = failedFixture();
const FROZEN_RECORD = deepFreeze(structuredClone(FAILED.record));
const FROZEN_VALIDATION = deepFreeze(structuredClone(FAILED.validation));
const RECORD_SNAPSHOT = JSON.stringify(FROZEN_RECORD);

const newSession = (max = 3): RepairSession => createRepairSession(FROZEN_RECORD, FROZEN_VALIDATION, NOW, max);

// ---- event builders ------------------------------------------------------
const invoke = (feedbackHash = "fb-1", live = true): RepairEvent => ({
  type: "provider-invoked", model: "model-x", live, promptHash: "ph-" + "0".repeat(20), promptVersion: "pv-1", feedbackHash,
});
const providerFailed: RepairEvent = { type: "provider-failed", reason: "provider-failure", errorExcerpt: "boom" };
const parsed: RepairEvent = { type: "proposal-parsed", proposalHash: "prop-1" };
const gateFail: RepairEvent = { type: "gate-completed", passed: false, runId: "run-f", failingCaseIds: ["c1"] };
const gatePass: RepairEvent = { type: "gate-completed", passed: true, runId: "run-p", failingCaseIds: [] };
const malformedOutput: RepairEvent = { type: "gate-not-run", reason: "malformed-output", errors: ["e"] };
const malformedFeedback: RepairEvent = { type: "gate-not-run", reason: "malformed-feedback", errors: ["e"] };
const cancel: RepairEvent = { type: "cancel" };

const run = (s: RepairSession, ...events: RepairEvent[]): RepairSession =>
  events.reduce((acc, e) => applyRepairEvent(acc, e, T), s);

/** Apply an event; an illegal transition must be a RepairError, anything else is a bug. */
function tryApply(s: RepairSession, e: RepairEvent): RepairSession | null {
  try {
    return applyRepairEvent(s, e, T);
  } catch (err) {
    if (err instanceof RepairError) return null;
    throw err;
  }
}

// ---- generators ----------------------------------------------------------
const str = fc.constantFrom("a", "b", "fb-1", "fb-2", "ph", "x".repeat(800));
const eventArb: fc.Arbitrary<RepairEvent> = fc.oneof(
  fc.record({ type: fc.constant("provider-invoked" as const), model: str, live: fc.boolean(), promptHash: str, promptVersion: str, feedbackHash: str }),
  fc.record({ type: fc.constant("provider-failed" as const), reason: fc.constant("provider-failure" as const), errorExcerpt: str }),
  fc.record({ type: fc.constant("proposal-parsed" as const), proposalHash: str }),
  fc.record({ type: fc.constant("gate-completed" as const), passed: fc.boolean(), runId: str, failingCaseIds: fc.array(str, { maxLength: 3 }) }),
  fc.record({
    type: fc.constant("gate-not-run" as const),
    reason: fc.constantFrom("malformed-output" as const, "malformed-feedback" as const),
    errors: fc.array(str, { maxLength: 2 }),
  }),
  fc.constant({ type: "cancel" as const }),
);
// Mix of fully random events and plausible attempt chunks, so sequences routinely
// reach awaiting-gate and the gate-completed branches rather than mostly throwing.
const chunkArb: fc.Arbitrary<RepairEvent[]> = fc.oneof(
  eventArb.map((e) => [e]),
  fc.record({ inv: eventArb.filter((e) => e.type === "provider-invoked"), end: eventArb.filter((e) => e.type === "provider-failed" || e.type === "gate-not-run") })
    .map(({ inv, end }) => [inv, end]),
  fc.record({
    inv: eventArb.filter((e) => e.type === "provider-invoked"),
    par: eventArb.filter((e) => e.type === "proposal-parsed"),
    gate: eventArb.filter((e) => e.type === "gate-completed"),
  }).map(({ inv, par, gate }) => [inv, par, gate]),
);
const eventsArb = fc.array(chunkArb, { maxLength: 10 }).map((cs) => cs.flat());
const maxArb = fc.integer({ min: 1, max: 5 });

/** Feeds events, deep-freezing every session so any mutation by applyRepairEvent throws. */
function feed(max: number, events: readonly RepairEvent[], onStep: (before: RepairSession, e: RepairEvent, after: RepairSession | null) => void): RepairSession {
  let s = deepFreeze(newSession(max));
  for (const e of events) {
    const before = s;
    const beforeJson = JSON.stringify(before);
    const after = tryApply(before, e);
    expect(JSON.stringify(before)).toBe(beforeJson); // input never mutated
    onStep(before, e, after);
    if (after) s = deepFreeze(after);
  }
  return s;
}

describe("Feature: ai-repair-loop, Property 4: The repair loop cannot approve or activate", () => {
  // **Validates: Requirements 7.1, 7.2, 7.3, 7.7**
  it("status is always one of the seven states; gate-passed only from awaiting-gate via gate-completed(passed=true)", () => {
    fc.assert(
      fc.property(maxArb, eventsArb, (max, events) => {
        feed(max, events, (before, e, after) => {
          if (after) expect(ALLOWED).toContain(after.status);
          if (after && after.status === "gate-passed") {
            expect(before.status).toBe("awaiting-gate");
            expect(e.type).toBe("gate-completed");
            expect((e as { passed: boolean }).passed).toBe(true);
          }
          if (!after) return;
          // never transitions out of a terminal state
          if (before.status === "gate-passed" || before.status === "exhausted" || before.status === "stalled" || before.status === "cancelled") {
            throw new Error("terminal state accepted an event");
          }
        });
      }),
      { numRuns: 300 },
    );
  });

  // Structural check. Comments and string/template literals are stripped before
  // matching, because eligibility-rejection reasons and repairSummary copy
  // legitimately contain words like "approved"/"active" as text. What remains is
  // code: identifiers, imports and exports.
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const repairFiles = readdirSync(srcDir).filter((f) => /^repair-.*\.ts$/.test(f));

  it("finds the repair modules", () => {
    expect(repairFiles).toContain("repair-session.ts");
    expect(repairFiles).toContain("repair-change.ts");
  });
  for (const f of repairFiles) {
    it(`${f}: no approve/activate identifier and no import of rule-lifecycle (comments and strings excluded)`, () => {
      const code = stripCommentsAndStrings(readFileSync(join(srcDir, f), "utf8"));
      expect(code).not.toMatch(/\b(approve|approved|activate|activated|active)\b/i);
      expect(code).not.toMatch(/rule-lifecycle/);
    });
  }
  it("the stripper itself removes comments and strings but keeps code", () => {
    const out = stripCommentsAndStrings('const a = "approved"; // active\n/* approve */ const approve = 1;');
    expect(out).not.toMatch(/approved|active/);
    expect(out).toMatch(/\bapprove\b/);
  });
  it("no runtime export of any repair module is named like approve/activate", () => {
    // Static imports; the count check fails if a new repair-*.ts is added without listing it here.
    expect(repairFiles).toHaveLength(4);
    for (const mod of [repairFeedbackMod, repairPromptMod, repairSessionMod, repairChangeMod]) {
      for (const name of Object.keys(mod)) expect(name).not.toMatch(/approv|activ/i);
    }
  });
});

describe("N1: failures never reach gate-passed and leave the record untouched", () => {
  const cases: Array<[string, RepairEvent[]]> = [
    ["provider-failed", [invoke(), providerFailed]],
    ["gate-not-run(malformed-output)", [invoke(), malformedOutput]],
    ["gate-not-run(malformed-feedback)", [invoke(), malformedFeedback]],
    ["gate-completed(passed=false)", [invoke(), parsed, gateFail]],
  ];
  for (const [name, events] of cases) {
    it(name, () => {
      const s = run(deepFreeze(newSession()), ...events);
      expect(s.status).not.toBe("gate-passed");
      expect(s.status).toBe("awaiting-repair");
      expect(s.attempts).toHaveLength(1);
      expect(s.attempts[0]!.gateOutcome).not.toBe("pass");
      expect(s.attempts[0]!.sessionState).not.toBe("gate-passed");
      expect(s.attempts[0]!.failureReason).not.toBeNull();
      // the frozen RuleRecord: same reference, deep-equal to its snapshot
      expect(JSON.stringify(FROZEN_RECORD)).toBe(RECORD_SNAPSHOT);
      expect(Object.isFrozen(FROZEN_RECORD)).toBe(true);
    });
  }
});

describe("Feature: ai-repair-loop, Property 2: Failed repair leaves the failed draft untouched", () => {
  // **Validates: Requirements 1.4, 6.2, 7.5**
  it("with no gate-completed(passed=true), never gate-passed; record and inputs untouched", () => {
    const noPass = eventsArb.map((evs) => evs.map((e) => (e.type === "gate-completed" ? { ...e, passed: false } : e)));
    fc.assert(
      fc.property(maxArb, noPass, (max, events) => {
        const final = feed(max, events, () => undefined);
        expect(final.status).not.toBe("gate-passed");
        for (const a of final.attempts) expect(a.gateOutcome).not.toBe("pass");
        expect(JSON.stringify(FROZEN_RECORD)).toBe(RECORD_SNAPSHOT);
        expect(final.ruleContentHash).toBe(FROZEN_RECORD.contentHash);
      }),
      { numRuns: 300 },
    );
  });
});

describe("N2: repair cannot reach an approved record; edits drop approval", () => {
  // Lifecycle behaviour is covered in rule-lifecycle.test.ts; here only the
  // repair-session boundary is extended, using the real lifecycle functions.
  function realActive(): RuleRecord {
    const rule = cbcRule();
    const draft = createDraft(rule, { kind: "operator" }, NOW);
    const v = runValidationGate({ rule, sampleLines: CBC_LINES, otherLayoutSamples: [{ layoutId: "bmp", lines: BMP }], ranAt: NOW });
    const validated = recordValidation(draft, v, NOW);
    return approve(validated, v, "A. Human", "scope", NOW);
  }
  const edited = () => cbcRule({ layoutName: "Complete Blood Count (edited)" });

  it("modify() on active and approved records clears approvalRecord, changes contentHash, returns draft, leaves the original unchanged", () => {
    const active = deepFreeze(realActive());
    const approved = deepFreeze<RuleRecord>({ ...structuredClone(active), status: "approved" });
    for (const rec of [active, approved]) {
      const snap = JSON.stringify(rec);
      const m = modify(rec, edited(), T, "test");
      expect(rec.approvalRecord).toBeDefined();
      expect(m.approvalRecord).toBeUndefined();
      expect(m.validationRunId).toBeUndefined();
      expect(m.contentHash).not.toBe(rec.contentHash);
      expect(m.status).toBe("draft");
      expect(JSON.stringify(rec)).toBe(snap);
    }
  });

  it("createRepairSession throws on active, approved, revoked and invalidated records; record unchanged", () => {
    const active = realActive();
    const revoked = revoke(active, "A. Human", "reason", T);
    const invalidated = verifyIntegrity({ ...structuredClone(active), contentHash: "0".repeat(64) }, T);
    const approved: RuleRecord = { ...structuredClone(active), status: "approved" };
    expect(revoked.status).toBe("revoked");
    expect(invalidated.status).toBe("invalidated");
    for (const rec of [active, approved, revoked, invalidated]) {
      const frozen = deepFreeze(structuredClone(rec));
      const snap = JSON.stringify(frozen);
      // evidence matching this record's hash, so only status/approval can refuse it
      const validation = { ...FROZEN_VALIDATION, ruleContentHash: frozen.contentHash };
      expect(() => createRepairSession(frozen, validation, NOW)).toThrow(RepairError);
      expect(JSON.stringify(frozen)).toBe(snap);
    }
  });
});

describe("audit regression: every attempt record carries prompt/feedback hashes and model", () => {
  const kinds: Array<[string, RepairEvent[], boolean]> = [
    ["provider-failed", [invoke("fbA"), providerFailed], false],
    ["malformed-output", [invoke("fbA"), malformedOutput], false],
    ["malformed-feedback", [invoke("fbA"), malformedFeedback], false],
    ["gate-failed", [invoke("fbA"), parsed, gateFail], true],
    ["pass", [invoke("fbA"), parsed, gatePass], true],
  ];
  for (const [name, events, hasProposal] of kinds) {
    it(name, () => {
      const s = run(newSession(), ...events);
      const a = s.attempts[0]!;
      expect(a.promptHash).toBe("ph-" + "0".repeat(20));
      expect(a.promptVersion).toBe("pv-1");
      expect(a.feedbackHash).toBe("fbA");
      expect(a.model).toBe("model-x");
      expect(a.proposalHash).toBe(hasProposal ? "prop-1" : null);
      expect(s.lastFeedbackHash).toBe("fbA");
    });
  }

  it("holds for any generated sequence", () => {
    fc.assert(
      fc.property(maxArb, eventsArb, (max, events) => {
        const final = feed(max, events, () => undefined);
        for (const a of final.attempts) {
          expect(a.promptHash).not.toBeNull();
          expect(a.promptVersion).not.toBeNull();
          expect(a.feedbackHash).not.toBeNull();
          expect(a.model).not.toBeNull();
        }
      }),
      { numRuns: 200 },
    );
  });

  it("stall rule compares real feedback hashes", () => {
    const same = run(newSession(), invoke("fbS"), providerFailed, invoke("fbS"), providerFailed);
    expect(same.status).toBe("stalled");
    const different = run(newSession(), invoke("fbS"), providerFailed, invoke("fbT"), providerFailed);
    expect(different.status).toBe("awaiting-repair");
  });
});

describe("terminal absorption", () => {
  const allEvents: RepairEvent[] = [invoke(), providerFailed, parsed, gateFail, gatePass, malformedOutput, malformedFeedback, cancel];
  const terminals: Array<[RepairStatus, () => RepairSession]> = [
    ["gate-passed", () => run(newSession(), invoke(), parsed, gatePass)],
    ["exhausted", () => run(newSession(1), invoke(), providerFailed)],
    ["stalled", () => run(newSession(3), invoke("s"), providerFailed, invoke("s"), providerFailed)],
    ["cancelled", () => run(newSession(), cancel)],
  ];
  for (const [status, build] of terminals) {
    it(`${status} absorbs every event type`, () => {
      const s = deepFreeze(build());
      expect(s.status).toBe(status);
      for (const e of allEvents) expect(() => applyRepairEvent(s, e, T)).toThrow(RepairError);
    });
  }
});
