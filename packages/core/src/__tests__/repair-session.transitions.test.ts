/**
 * Exhaustive (status x event) transition table for applyRepairEvent
 * (Kiro, spec: ai-repair-loop task 4.4). The expected table below is literal
 * data written from design.md's transition table; it is NOT computed by the
 * implementation. Sessions are constructed directly (no event replay) and
 * deep-frozen, so any mutation of an input throws and fails the test.
 */
import { describe, it, expect } from "vitest";
import { applyRepairEvent, RepairError } from "../repair-session.js";
import type {
  RepairAttemptRecord, RepairEvent, RepairFailureReason, RepairSession, RepairStatus,
} from "../repair-session.js";
import { T, deepFreeze } from "./repair-session.testkit.js";

// ---- directly constructed sessions ---------------------------------------
const PENDING = {
  model: "m", live: true, proposalHash: null, promptHash: "ph", promptVersion: "pv", feedbackHash: "fb-A",
};

function record(attempt: number, feedbackHash: string, failureReason: RepairFailureReason): RepairAttemptRecord {
  return {
    attempt, recordedAt: T, proposalHash: null, promptHash: "ph", promptVersion: "pv", model: "m",
    feedbackHash, live: true, liveCallCount: attempt, gateOutcome: "not-run", gateNotRunReason: failureReason,
    failureReason, sessionState: "awaiting-repair",
  };
}

function session(status: RepairStatus, over: Partial<RepairSession> = {}): RepairSession {
  return deepFreeze({
    sessionId: "repair-000000000000",
    ruleContentHash: "r".repeat(40),
    startedAt: T,
    maxAttempts: 3,
    attemptsUsed: 0,
    liveCallCount: 0,
    status,
    lastFeedbackHash: null,
    lastFailureReason: null,
    attempts: [],
    ...over,
  });
}

const FIXTURE: Record<RepairStatus, () => RepairSession> = {
  "awaiting-repair": () => session("awaiting-repair"),
  "awaiting-provider": () => session("awaiting-provider", { attemptsUsed: 1, liveCallCount: 1, pending: { ...PENDING } }),
  "awaiting-gate": () =>
    session("awaiting-gate", { attemptsUsed: 1, liveCallCount: 1, pending: { ...PENDING, proposalHash: "prop-1" } }),
  "gate-passed": () => session("gate-passed", { attemptsUsed: 1, liveCallCount: 1 }),
  exhausted: () => session("exhausted", { attemptsUsed: 3, liveCallCount: 3 }),
  stalled: () => session("stalled", { attemptsUsed: 2, liveCallCount: 2 }),
  cancelled: () => session("cancelled", { attemptsUsed: 1, liveCallCount: 1 }),
};

// ---- events (note: no `live` on failure events) --------------------------
const EVENTS = {
  "provider-invoked": { type: "provider-invoked", model: "m2", live: true, promptHash: "ph2", promptVersion: "pv2", feedbackHash: "fb-B" },
  "provider-failed": { type: "provider-failed", reason: "provider-failure", errorExcerpt: "boom" },
  "proposal-parsed": { type: "proposal-parsed", proposalHash: "prop-2" },
  "gate-completed(pass)": { type: "gate-completed", passed: true, runId: "run-p", failingCaseIds: [] },
  "gate-completed(fail)": { type: "gate-completed", passed: false, runId: "run-f", failingCaseIds: ["c1"] },
  "gate-not-run(malformed-output)": { type: "gate-not-run", reason: "malformed-output", errors: ["e"] },
  "gate-not-run(malformed-feedback)": { type: "gate-not-run", reason: "malformed-feedback", errors: ["e"] },
  cancel: { type: "cancel" },
} as const satisfies Record<string, RepairEvent>;
type EventKey = keyof typeof EVENTS;

// ---- expected table (literal, from design.md) -----------------------------
interface Ok {
  to: RepairStatus;
  dAttempts: number; // attemptsUsed delta
  dLive: number; // liveCallCount delta
  dRecords: number; // attempts.length delta
  pending: "set" | "kept" | "cleared";
}
type Expected = Ok | "throws";
const ok = (to: RepairStatus, dAttempts: number, dLive: number, dRecords: number, pending: Ok["pending"]): Ok =>
  ({ to, dAttempts, dLive, dRecords, pending });

const TABLE: Record<RepairStatus, Record<EventKey, Expected>> = {
  "awaiting-repair": {
    "provider-invoked": ok("awaiting-provider", 1, 1, 0, "set"),
    "provider-failed": "throws",
    "proposal-parsed": "throws",
    "gate-completed(pass)": "throws",
    "gate-completed(fail)": "throws",
    "gate-not-run(malformed-output)": "throws",
    "gate-not-run(malformed-feedback)": "throws",
    cancel: ok("cancelled", 0, 0, 0, "cleared"),
  },
  "awaiting-provider": {
    "provider-invoked": "throws",
    "provider-failed": ok("awaiting-repair", 0, 0, 1, "cleared"),
    "proposal-parsed": ok("awaiting-gate", 0, 0, 0, "kept"),
    "gate-completed(pass)": "throws",
    "gate-completed(fail)": "throws",
    "gate-not-run(malformed-output)": ok("awaiting-repair", 0, 0, 1, "cleared"),
    "gate-not-run(malformed-feedback)": ok("awaiting-repair", 0, 0, 1, "cleared"),
    cancel: ok("cancelled", 0, 0, 0, "cleared"),
  },
  "awaiting-gate": {
    "provider-invoked": "throws",
    "provider-failed": "throws",
    "proposal-parsed": "throws",
    "gate-completed(pass)": ok("gate-passed", 0, 0, 1, "cleared"),
    "gate-completed(fail)": ok("awaiting-repair", 0, 0, 1, "cleared"),
    "gate-not-run(malformed-output)": "throws",
    "gate-not-run(malformed-feedback)": "throws",
    cancel: ok("cancelled", 0, 0, 0, "cleared"),
  },
  "gate-passed": allThrow(),
  exhausted: allThrow(),
  stalled: allThrow(),
  cancelled: allThrow(),
};
function allThrow(): Record<EventKey, Expected> {
  return {
    "provider-invoked": "throws", "provider-failed": "throws", "proposal-parsed": "throws",
    "gate-completed(pass)": "throws", "gate-completed(fail)": "throws",
    "gate-not-run(malformed-output)": "throws", "gate-not-run(malformed-feedback)": "throws", cancel: "throws",
  };
}

const STATUSES = Object.keys(TABLE) as RepairStatus[];
const EVENT_KEYS = Object.keys(EVENTS) as EventKey[];
const snap = (s: RepairSession): string => JSON.stringify(s);

describe("Feature: ai-repair-loop, task 4.4: exhaustive (status x event) transition table", () => {
  it("covers all 7 x 8 = 56 pairs", () => {
    expect(STATUSES).toHaveLength(7);
    expect(EVENT_KEYS).toHaveLength(8);
    for (const st of STATUSES) expect(Object.keys(TABLE[st]).sort()).toEqual([...EVENT_KEYS].sort());
  });

  for (const st of STATUSES) {
    for (const ev of EVENT_KEYS) {
      const exp = TABLE[st][ev];
      it(`${st} + ${ev} -> ${exp === "throws" ? "throws RepairError" : exp.to}`, () => {
        const before = FIXTURE[st]();
        const beforeJson = snap(before);
        expect(before.status).toBe(st);
        if (exp === "throws") {
          expect(() => applyRepairEvent(before, EVENTS[ev], T)).toThrow(RepairError);
        } else {
          const after = applyRepairEvent(before, EVENTS[ev], T);
          expect(after.status).toBe(exp.to);
          expect(after.attemptsUsed - before.attemptsUsed).toBe(exp.dAttempts);
          expect(after.liveCallCount - before.liveCallCount).toBe(exp.dLive);
          expect(after.attempts.length - before.attempts.length).toBe(exp.dRecords);
          if (exp.pending === "cleared") expect(after.pending).toBeUndefined();
          else expect(after.pending).toBeDefined();
          if (exp.pending === "kept") expect(after.pending).toEqual({ ...before.pending, proposalHash: "prop-2" });
          if (exp.pending === "set") {
            expect(after.pending).toEqual({
              model: "m2", live: true, proposalHash: null, promptHash: "ph2", promptVersion: "pv2", feedbackHash: "fb-B",
            });
          }
          expect(after).not.toBe(before);
        }
        // input session untouched (also enforced by deep-freeze: a write would have thrown TypeError)
        expect(snap(before)).toBe(beforeJson);
      });
    }
  }
});

describe("task 4.4: boundary variants", () => {
  const inv = EVENTS["provider-invoked"];

  it("provider-invoked at attemptsUsed == maxAttempts-1 is accepted and consumes the last attempt", () => {
    const after = applyRepairEvent(session("awaiting-repair", { attemptsUsed: 2, liveCallCount: 2 }), inv, T);
    expect(after.status).toBe("awaiting-provider");
    expect(after.attemptsUsed).toBe(3);
  });

  it("provider-invoked at attemptsUsed == maxAttempts throws, leaving the input unchanged", () => {
    const s = session("awaiting-repair", { attemptsUsed: 3, liveCallCount: 3 });
    const before = snap(s);
    expect(() => applyRepairEvent(s, inv, T)).toThrow(RepairError);
    expect(snap(s)).toBe(before);
  });

  it("maxAttempts 1: the first invoke is accepted, a second throws", () => {
    expect(applyRepairEvent(session("awaiting-repair", { maxAttempts: 1 }), inv, T).attemptsUsed).toBe(1);
    expect(() => applyRepairEvent(session("awaiting-repair", { maxAttempts: 1, attemptsUsed: 1 }), inv, T)).toThrow(RepairError);
  });

  // In-flight attempt `n` (attemptsUsed == n), previous record has the given (feedbackHash, reason).
  type Ending = [name: string, status: "awaiting-provider" | "awaiting-gate", event: RepairEvent, reason: RepairFailureReason];
  const ENDINGS: Ending[] = [
    ["provider-failed", "awaiting-provider", EVENTS["provider-failed"], "provider-failure"],
    ["gate-not-run(malformed-output)", "awaiting-provider", EVENTS["gate-not-run(malformed-output)"], "malformed-output"],
    ["gate-not-run(malformed-feedback)", "awaiting-provider", EVENTS["gate-not-run(malformed-feedback)"], "malformed-feedback"],
    ["gate-completed(fail)", "awaiting-gate", EVENTS["gate-completed(fail)"], "gate-failed"],
  ];
  const inFlight = (
    status: "awaiting-provider" | "awaiting-gate", n: number, max: number, prev: RepairAttemptRecord | null, fb = "fb-A",
  ): RepairSession =>
    session(status, {
      attemptsUsed: n, maxAttempts: max, liveCallCount: n,
      attempts: prev ? [prev] : [],
      pending: { ...PENDING, feedbackHash: fb, ...(status === "awaiting-gate" ? { proposalHash: "prop-1" } : {}) },
    });

  for (const [name, status, ev, reason] of ENDINGS) {
    it(`${name} on the last attempt -> exhausted, even when it repeats the previous (feedbackHash, reason) (exhaustion beats stall)`, () => {
      const after = applyRepairEvent(inFlight(status, 3, 3, record(2, "fb-A", reason)), ev, T);
      expect(after.status).toBe("exhausted");
      expect(after.attempts).toHaveLength(2);
      expect(after.attempts[1]!.sessionState).toBe("exhausted");
    });

    it(`${name} on the last attempt with no repeat -> exhausted`, () => {
      const after = applyRepairEvent(inFlight(status, 3, 3, record(2, "fb-Z", reason)), ev, T);
      expect(after.status).toBe("exhausted");
    });

    it(`${name} with repeated (feedbackHash, reason) before the last attempt -> stalled`, () => {
      const after = applyRepairEvent(inFlight(status, 2, 3, record(1, "fb-A", reason)), ev, T);
      expect(after.status).toBe("stalled");
      expect(after.attempts[1]!.sessionState).toBe("stalled");
    });

    it(`${name} with same feedbackHash but different reason, or different feedbackHash -> awaiting-repair`, () => {
      const otherReason: RepairFailureReason = reason === "provider-failure" ? "malformed-output" : "provider-failure";
      expect(applyRepairEvent(inFlight(status, 2, 3, record(1, "fb-A", otherReason)), ev, T).status).toBe("awaiting-repair");
      expect(applyRepairEvent(inFlight(status, 2, 3, record(1, "fb-Z", reason)), ev, T).status).toBe("awaiting-repair");
    });

    it(`${name} as the first attempt (no previous record) is never stalled`, () => {
      expect(applyRepairEvent(inFlight(status, 1, 3, null), ev, T).status).toBe("awaiting-repair");
    });
  }

  it("cancel from each non-terminal state -> cancelled; existing attempt records are preserved", () => {
    const prev = record(1, "fb-A", "provider-failure");
    const states: RepairSession[] = [
      session("awaiting-repair", { attemptsUsed: 1, attempts: [prev] }),
      session("awaiting-provider", { attemptsUsed: 2, attempts: [prev], pending: { ...PENDING } }),
      session("awaiting-gate", { attemptsUsed: 2, attempts: [prev], pending: { ...PENDING, proposalHash: "p" } }),
    ];
    for (const s of states) {
      const after = applyRepairEvent(s, EVENTS.cancel, T);
      expect(after.status).toBe("cancelled");
      expect(after.attempts).toEqual([prev]);
      expect(after.pending).toBeUndefined();
    }
  });

  it("every event from every terminal state throws RepairError, even with attempts left", () => {
    for (const st of ["gate-passed", "exhausted", "stalled", "cancelled"] as const) {
      const s = session(st, { attemptsUsed: 0 });
      for (const ev of EVENT_KEYS) expect(() => applyRepairEvent(s, EVENTS[ev], T)).toThrow(RepairError);
    }
  });
});
