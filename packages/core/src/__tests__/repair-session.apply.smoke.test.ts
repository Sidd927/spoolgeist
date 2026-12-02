import { describe, expect, it } from "vitest";
import { applyRepairEvent, repairSummary, RepairError } from "../repair-session.js";
import type { RepairSession } from "../repair-session.js";

const base: RepairSession = {
  sessionId: "repair-test",
  ruleContentHash: "a".repeat(64),
  startedAt: "2026-01-01T00:00:00Z",
  maxAttempts: 2,
  attemptsUsed: 0,
  liveCallCount: 0,
  status: "awaiting-repair",
  lastFeedbackHash: null,
  lastFailureReason: null,
  attempts: [],
};
const T = "2026-01-01T00:00:01Z";

describe("applyRepairEvent smoke", () => {
  it("happy path reaches gate-passed with a complete record", () => {
    let s = applyRepairEvent(base, { type: "provider-invoked", model: "m", live: true, promptHash: "q".repeat(20), promptVersion: "v", feedbackHash: "f" }, T);
    s = applyRepairEvent(s, { type: "proposal-parsed", proposalHash: "p" }, T);
    s = applyRepairEvent(s, { type: "gate-completed", passed: true, runId: "r", failingCaseIds: [] }, T);
    expect(s.status).toBe("gate-passed");
    expect(s.liveCallCount).toBe(1);
    expect(s.attempts[0]).toMatchObject({ gateOutcome: "pass", proposalHash: "p", feedbackHash: "f", model: "m", promptHash: "q".repeat(20), promptVersion: "v" });
    expect(base.attemptsUsed).toBe(0);
    expect(repairSummary(s)).toContain("AWAITING HUMAN APPROVAL");
  });
  it("terminal state absorbs events", () => {
    const c = applyRepairEvent(base, { type: "cancel" }, T);
    expect(() => applyRepairEvent(c, { type: "cancel" }, T)).toThrow(RepairError);
  });
});
