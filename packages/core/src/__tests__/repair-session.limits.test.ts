/**
 * Limits, determinism, live-call accounting and stall rule for the repair
 * session (Kiro, spec: ai-repair-loop task 4.4). Properties 5, 6, 9, 10.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { applyRepairEvent, RepairError } from "../repair-session.js";
import type { RepairEvent, RepairSession } from "../repair-session.js";
import {
  T, cancel, deepFreeze, feed, invoke, maxArb, mixedEventsArb, newSession, notRun, oracle, parsed,
  gateFail, planEvents, plansArb, providerFailed, run, tryApply, REASON,
} from "./repair-session.testkit.js";

const TERMINAL = ["gate-passed", "exhausted", "stalled", "cancelled"];

describe("Feature: ai-repair-loop, Property 5: attempt bound is enforced by events", () => {
  // **Validates: Requirements 4.1, 4.3, 4.4**
  it("applied provider-invoked count never exceeds maxAttempts, over arbitrary legal/illegal sequences", () => {
    fc.assert(
      fc.property(maxArb, mixedEventsArb, (max, events) => {
        const { final, applied } = feed(max, events);
        const invoked = applied.filter((e) => e.type === "provider-invoked").length;
        expect(invoked).toBeLessThanOrEqual(max);
        expect(final.attemptsUsed).toBe(invoked);
        expect(final.attempts.length).toBeLessThanOrEqual(max);
        // awaiting-repair with every attempt used is unreachable: the last failure must exhaust
        if (final.attemptsUsed === max) expect(final.status).not.toBe("awaiting-repair");
        // exhausted only ever at the last attempt
        if (final.status === "exhausted") expect(final.attemptsUsed).toBe(max);
        // any session still able to take an attempt has one left, and an extra invoke is refused beyond the bound
        if (final.status === "awaiting-repair") expect(final.attemptsUsed).toBeLessThan(max);
      }),
      { numRuns: 400 },
    );
  });

  for (let max = 1; max <= 5; max++) {
    it(`maxAttempts=${max}: exhausted exactly on attempt ${max}; a further provider-invoked throws`, () => {
      let s = deepFreeze(newSession(max));
      for (let i = 1; i <= max; i++) {
        expect(s.status).toBe("awaiting-repair");
        s = run(s, invoke("fb-unique-" + i), providerFailed());
        expect(s.attemptsUsed).toBe(i);
        expect(s.status).toBe(i < max ? "awaiting-repair" : "exhausted");
      }
      expect(s.attempts).toHaveLength(max);
      expect(s.attempts[max - 1]!.sessionState).toBe("exhausted");
      expect(() => applyRepairEvent(s, invoke("fb-new"), T)).toThrow(RepairError);
      expect(s.attemptsUsed).toBe(max);
    });
  }

  it("the guard itself holds: an awaiting-repair session with every attempt used (unreachable by events, e.g. a hand-built or corrupted value) refuses provider-invoked", () => {
    // Exhaustion makes this state unreachable through events, so the bound check
    // is only observable on a crafted session. This keeps the guard from rotting.
    for (let max = 1; max <= 5; max++) {
      const crafted: RepairSession = deepFreeze({ ...newSession(max), attemptsUsed: max });
      expect(crafted.status).toBe("awaiting-repair");
      expect(() => applyRepairEvent(crafted, invoke("fb-new"), T)).toThrow(/attempt limit/);
      const over: RepairSession = deepFreeze({ ...newSession(max), attemptsUsed: max + 1 });
      expect(() => applyRepairEvent(over, invoke("fb-new"), T)).toThrow(RepairError);
    }
  });

  it("a pass on the last attempt is gate-passed, not exhausted", () => {
    const s = run(newSession(2), invoke("a"), providerFailed(), invoke("b"), parsed(), {
      type: "gate-completed", passed: true, runId: "r", failingCaseIds: [],
    });
    expect(s.status).toBe("gate-passed");
    expect(s.attemptsUsed).toBe(2);
  });

  it("the session never grows past the bound for model-generated coherent plans", () => {
    fc.assert(
      fc.property(maxArb, plansArb, (max, plans) => {
        const events = plans.flatMap((p, i) => planEvents(p, i));
        const { final } = feed(max, events);
        expect(final.attemptsUsed).toBeLessThanOrEqual(max);
        expect(final.status).toBe(oracle(max, plans).status);
      }),
      { numRuns: 300 },
    );
  });
});

describe("Feature: ai-repair-loop, Property 6: applyRepairEvent is a pure state machine", () => {
  // **Validates: Requirements 4.3, 7.4, 11.2**
  it("same (session, event, now) gives deep-equal successors, twice; input is not mutated", () => {
    fc.assert(
      fc.property(maxArb, mixedEventsArb, (max, events) => {
        let s: RepairSession = deepFreeze(newSession(max));
        for (const e of events) {
          const a = tryApply(s, e);
          const b = tryApply(s, e);
          expect(a === null).toBe(b === null);
          if (a && b) {
            expect(a).toEqual(b);
            expect(a).not.toBe(b);
            expect(JSON.stringify(a)).toBe(JSON.stringify(b));
            s = deepFreeze(a);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("replaying a whole sequence twice gives identical final sessions", () => {
    fc.assert(
      fc.property(maxArb, mixedEventsArb, (max, events) => {
        const one = feed(max, events);
        const two = feed(max, events);
        expect(one.final).toEqual(two.final);
        expect(JSON.stringify(one.final)).toBe(JSON.stringify(two.final));
        expect(one.applied).toEqual(two.applied);
      }),
      { numRuns: 300 },
    );
  });

  it("a different `now` changes only recordedAt, never state", () => {
    const events: RepairEvent[] = [invoke("f"), providerFailed(), invoke("g"), parsed(), gateFail()];
    const at = (now: string) => events.reduce((s, e) => applyRepairEvent(s, e, now), newSession(5));
    const strip = (s: RepairSession) => ({ ...s, attempts: s.attempts.map(({ recordedAt: _r, ...r }) => r) });
    expect(strip(at("2030-01-01T00:00:00Z"))).toEqual(strip(at("2031-01-01T00:00:00Z")));
  });
});

describe("Feature: ai-repair-loop, Property 9: liveCallCount counts only live invocations", () => {
  // **Validates: Requirements 9.1, 9.2**
  it("equals the number of applied provider-invoked events with live:true (random sequences)", () => {
    fc.assert(
      fc.property(maxArb, mixedEventsArb, (max, events) => {
        const { final, applied } = feed(max, events);
        const liveInvoked = applied.filter((e) => e.type === "provider-invoked" && e.live === true).length;
        expect(final.liveCallCount).toBe(liveInvoked);
      }),
      { numRuns: 400 },
    );
  });

  it("replay (live:false) never increments; a fully replayed session stays at 0", () => {
    let s = newSession(3);
    for (let i = 0; i < 3; i++) {
      s = run(s, invoke("fb-" + i, false), providerFailed());
      expect(s.liveCallCount).toBe(0);
    }
    expect(s.status).toBe("exhausted");
    for (const a of s.attempts) {
      expect(a.live).toBe(false);
      expect(a.liveCallCount).toBe(0);
    }
  });

  it("record.live matches the invocation and record.liveCallCount is the running total (coherent plans)", () => {
    fc.assert(
      fc.property(maxArb, plansArb, (max, plans) => {
        const events = plans.flatMap((p, i) => planEvents(p, i));
        const { final } = feed(max, events);
        const o = oracle(max, plans);
        expect(final.attempts.length).toBe(o.used);
        let running = 0;
        final.attempts.forEach((a, i) => {
          const plan = o.consumed[i]!;
          if (plan.live) running++;
          expect(a.live).toBe(plan.live);
          expect(a.liveCallCount).toBe(running);
        });
        expect(final.liveCallCount).toBe(o.live);
        expect(final.liveCallCount).toBe(final.attempts.filter((a) => a.live).length);
      }),
      { numRuns: 300 },
    );
  });
});

describe("Feature: ai-repair-loop, Property 9 (hardening): `live` enters the machine only at provider-invoked", () => {
  // **Validates: Requirements 9.1, 9.2**
  const OUTCOMES = ["provider-failed", "malformed-output", "malformed-feedback", "gate-failed", "pass"] as const;
  it("failure/pass events carry no `live` field", () => {
    expect("live" in providerFailed()).toBe(false);
    expect("live" in notRun("malformed-output")).toBe(false);
    expect("live" in notRun("malformed-feedback")).toBe(false);
  });
  it("every attempt record's live equals the live given at its provider-invoked, for every outcome kind; liveCallCount equals the live:true records", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ live: fc.boolean(), outcome: fc.constantFrom(...OUTCOMES) }), { minLength: 1, maxLength: 5 }),
        (steps) => {
          // unique feedback per attempt: no stall; maxAttempts 5 and failures only until a pass
          let s = deepFreeze(newSession(5));
          const given: boolean[] = [];
          for (const [i, st] of steps.entries()) {
            if (s.status !== "awaiting-repair") break;
            const plan = { live: st.live, fb: "fb-" + i, outcome: st.outcome, ids: [] as string[] };
            given.push(st.live);
            for (const e of planEvents(plan, i)) s = deepFreeze(applyRepairEvent(s, e, T));
          }
          expect(s.attempts.length).toBe(given.length);
          s.attempts.forEach((a, i) => expect(a.live).toBe(given[i]));
          expect(s.liveCallCount).toBe(given.filter(Boolean).length);
          expect(s.liveCallCount).toBe(s.attempts.filter((a) => a.live).length);
        },
      ),
      { numRuns: 300 },
    );
  });
});
describe("Feature: ai-repair-loop, Property 10: stall on identical (feedbackHash, failureReason)", () => {
  // **Validates: Requirements 4.4, 7.4**
  const failures: Array<[string, () => RepairEvent[]]> = [
    ["provider-failure", () => [providerFailed()]],
    ["malformed-output", () => [notRun("malformed-output")]],
    ["malformed-feedback", () => [notRun("malformed-feedback")]],
    ["gate-failed", () => [parsed(), gateFail()]],
  ];

  for (const [name, tail] of failures) {
    it(`two consecutive ${name} attempts with the same feedbackHash stall; further provider-invoked throws`, () => {
      const s = run(newSession(5), invoke("same"), ...tail(), invoke("same"), ...tail());
      expect(s.status).toBe("stalled");
      expect(s.attempts[1]!.sessionState).toBe("stalled");
      expect(() => applyRepairEvent(s, invoke("fresh"), T)).toThrow(RepairError);
    });
    it(`${name}: a different feedbackHash is not stalled`, () => {
      const s = run(newSession(5), invoke("one"), ...tail(), invoke("two"), ...tail());
      expect(s.status).toBe("awaiting-repair");
      run(s, invoke("three")); // still accepted
    });
  }

  it("same feedbackHash but a different failureReason is not stalled", () => {
    const s = run(newSession(5), invoke("same"), providerFailed(), invoke("same"), notRun("malformed-output"));
    expect(s.status).toBe("awaiting-repair");
    const t = run(newSession(5), invoke("same"), parsed(), gateFail(), invoke("same"), providerFailed());
    expect(t.status).toBe("awaiting-repair");
  });

  it("non-consecutive repeats do not stall (A, B, A)", () => {
    const s = run(newSession(5), invoke("A"), providerFailed(), invoke("B"), providerFailed(), invoke("A"), providerFailed());
    expect(s.status).toBe("awaiting-repair");
  });

  it("exhaustion takes precedence over stall when both hold on the last attempt", () => {
    const s = run(newSession(2), invoke("same"), providerFailed(), invoke("same"), providerFailed());
    expect(s.status).toBe("exhausted");
    expect(s.attempts[1]!.sessionState).toBe("exhausted");
    const t = run(newSession(3), invoke("x"), providerFailed(), invoke("same"), providerFailed(), invoke("same"), providerFailed());
    expect(t.status).toBe("exhausted");
  });

  it("matches an independent oracle over coherent plans (status, attempts used, records)", () => {
    fc.assert(
      fc.property(maxArb, plansArb, (max, plans) => {
        const events = plans.flatMap((p, i) => planEvents(p, i));
        const { final } = feed(max, events);
        const o = oracle(max, plans);
        expect(final.status).toBe(o.status);
        expect(final.attemptsUsed).toBe(o.used);
        // once terminal, nothing further was accepted
        if (TERMINAL.includes(final.status)) {
          expect(tryApply(final, invoke("zzz"))).toBeNull();
          expect(tryApply(final, cancel)).toBeNull();
        }
        // a stall requires two consecutive equal (fb, reason) records
        if (final.status === "stalled") {
          const [a, b] = final.attempts.slice(-2);
          expect(a!.feedbackHash).toBe(b!.feedbackHash);
          expect(a!.failureReason).toBe(b!.failureReason);
        }
        // and two consecutive equal records can never coexist with a non-terminal state
        for (let i = 1; i < final.attempts.length; i++) {
          const a = final.attempts[i - 1]!, b = final.attempts[i]!;
          if (a.feedbackHash === b.feedbackHash && a.failureReason === b.failureReason && b.failureReason !== null) {
            expect(["stalled", "exhausted"]).toContain(b.sessionState);
          }
        }
        // sanity on the oracle's own reason table
        for (const p of o.consumed) if (p.outcome !== "pass") expect(REASON[p.outcome]).toBeTruthy();
      }),
      { numRuns: 500 },
    );
  });
});
