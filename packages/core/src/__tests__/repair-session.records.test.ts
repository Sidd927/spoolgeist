/**
 * Attempt records, feedback freshness and repairSummary copy (Kiro, spec:
 * ai-repair-loop task 4.5). Properties 11 and 12, plus R12 copy tests.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { repairSummary } from "../repair-session.js";
import type { RepairEvent, RepairSession } from "../repair-session.js";
import {
  PROMPT_HASH, cancel, deepFreeze, feed, gateFail, invoke, maxArb, mixedEventsArb, newSession, notRun, oracle,
  parsed, planEvents, plansArb, providerFailed, run, T, REASON,
} from "./repair-session.testkit.js";

// Unique sentinels. The session must never store or print the ones that are
// outside the data it is meant to keep.
const S_TAIL = "SENTINEL-EXCERPT-TAIL-7f3a";
const S_HEAD = "SENTINEL-EXCERPT-HEAD-91bc"; // inside the first 500 chars: legitimately kept
const S_ERRORS = "SENTINEL-NOTRUN-ERRORS-c0de";
const S_PROMPT = "SENTINEL-RAW-PROMPT-2d41";
const S_RESPONSE = "SENTINEL-RAW-RESPONSE-88aa";
const S_REPORT = "SENTINEL-RAW-REPORT-5e5e";
const NEVER_STORED = [S_TAIL, S_ERRORS, S_PROMPT, S_RESPONSE, S_REPORT];

/** Replace free-text payloads with sentinel-laden text; hashes/ids are untouched. */
function plant(events: readonly RepairEvent[]): RepairEvent[] {
  return events.map((e, i) => {
    if (e.type === "provider-failed") {
      return { ...e, errorExcerpt: S_HEAD + "x".repeat(600) + S_TAIL + S_PROMPT };
    }
    if (e.type === "gate-not-run") {
      return { ...e, errors: [S_ERRORS + i, S_RESPONSE, "line: " + S_REPORT] };
    }
    return e;
  });
}

describe("Feature: ai-repair-loop, Property 11: attempt records are complete, ordered and free of raw text", () => {
  // **Validates: Requirements 8.1, 8.2, 5.3**
  it("every attempt has all required fields, in order, with nulls/absence only where data was absent", () => {
    fc.assert(
      fc.property(maxArb, plansArb, (max, plans) => {
        const events = plant(plans.flatMap((p, i) => planEvents(p, i)));
        const { final } = feed(max, events);
        const o = oracle(max, plans);
        expect(final.attempts).toHaveLength(o.used);
        final.attempts.forEach((a, i) => {
          const plan = o.consumed[i]!;
          const hasGate = plan.outcome === "gate-failed" || plan.outcome === "pass";
          expect(a.attempt).toBe(i + 1);
          expect(a.recordedAt).toBe(T);
          expect(a.promptHash).toBe(PROMPT_HASH);
          expect(a.promptVersion).toBe("pv-1");
          expect(a.model).toBe("model-x");
          expect(a.feedbackHash).toBe(plan.fb);
          expect(a.live).toBe(plan.live);
          expect(typeof a.liveCallCount).toBe("number");
          // nulls / absence exactly where the data did not exist
          expect(a.proposalHash).toBe(hasGate ? "prop-" + i : null);
          expect(a.gateRunId).toBe(hasGate ? "run-" + i : undefined);
          expect(a.failingCaseIds).toEqual(plan.outcome === "gate-failed" ? [...plan.ids] : undefined);
          expect(a.gateOutcome).toBe(plan.outcome === "pass" ? "pass" : plan.outcome === "gate-failed" ? "fail" : "not-run");
          if (a.gateOutcome === "not-run") expect(a.gateNotRunReason).toBe(REASON[plan.outcome as keyof typeof REASON]);
          else expect(a.gateNotRunReason).toBeUndefined();
          expect(a.failureReason).toBe(plan.outcome === "pass" ? null : REASON[plan.outcome]);
          // errorExcerpt only from provider-failed, bounded
          if (plan.outcome === "provider-failed") {
            expect(a.errorExcerpt).toBeDefined();
            expect(a.errorExcerpt!.length).toBeLessThanOrEqual(500);
            expect(a.errorExcerpt!.startsWith(S_HEAD)).toBe(true);
          } else {
            expect(a.errorExcerpt).toBeUndefined();
          }
          // session state after the attempt: the last record equals the final status
          expect(a.sessionState).toBe(i === final.attempts.length - 1 ? final.status : "awaiting-repair");
        });
      }),
      { numRuns: 300 },
    );
  });

  it("errorExcerpt is truncated to 500 chars and the tail sentinel is dropped", () => {
    const long = S_HEAD + "x".repeat(600) + S_TAIL;
    const s = run(newSession(), invoke("f"), providerFailed(long));
    const ex = s.attempts[0]!.errorExcerpt!;
    expect(ex.length).toBe(500);
    expect(ex).toBe(long.slice(0, 500));
    expect(ex).toContain(S_HEAD);
    expect(JSON.stringify(s)).not.toContain(S_TAIL);
  });

  it("gate-not-run `errors` are never stored (for both reasons)", () => {
    for (const reason of ["malformed-output", "malformed-feedback"] as const) {
      const s = run(newSession(), invoke("f"), notRun(reason, [S_ERRORS, S_RESPONSE, S_REPORT]));
      const json = JSON.stringify(s);
      for (const sentinel of [S_ERRORS, S_RESPONSE, S_REPORT]) expect(json).not.toContain(sentinel);
      expect(s.attempts[0]).not.toHaveProperty("errors");
      expect(s.attempts[0]!.errorExcerpt).toBeUndefined();
      expect(s.attempts[0]!.gateNotRunReason).toBe(reason);
    }
  });

  it("serialized sessions and summaries never contain raw prompt/response/report/errors/tail sentinels (random sequences)", () => {
    fc.assert(
      fc.property(maxArb, mixedEventsArb, (max, events) => {
        const { final } = feed(max, plant(events));
        const json = JSON.stringify(final);
        const text = repairSummary(final);
        for (const sentinel of NEVER_STORED) {
          expect(json).not.toContain(sentinel);
          expect(text).not.toContain(sentinel);
        }
        for (const a of final.attempts) {
          if (a.errorExcerpt !== undefined) expect(a.errorExcerpt.length).toBeLessThanOrEqual(500);
          expect(a).not.toHaveProperty("errors");
        }
        expect(JSON.stringify(final.pending ?? {})).not.toMatch(/SENTINEL/);
      }),
      { numRuns: 300 },
    );
  });

  it("failing case ids are stored verbatim and nothing from adjacent text leaks", () => {
    const s = run(newSession(), invoke("f"), parsed(), gateFail(["case-1", "case-2"], "run-9"));
    expect(s.attempts[0]!.failingCaseIds).toEqual(["case-1", "case-2"]);
    expect(s.attempts[0]!.gateRunId).toBe("run-9");
  });
});

describe("Feature: ai-repair-loop, Property 12: feedback freshness (session side)", () => {
  // **Validates: Requirements 8.1, 4.4**
  const freshArb = fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 5 }).map((xs) => {
    // force consecutive hashes to differ, so each attempt has new feedback
    const out: string[] = [];
    xs.forEach((x, i) => out.push("fb-" + (i > 0 && out[i - 1] === "fb-" + x ? x + 10 : x)));
    return out;
  });

  it("each gate-failed attempt records the feedbackHash supplied for it; fresh evidence never stalls", () => {
    fc.assert(
      fc.property(freshArb, (hashes) => {
        const events = hashes.flatMap((h, i) => [invoke(h), parsed("p" + i), gateFail(["c"], "r" + i)]);
        const { final } = feed(5, events);
        expect(final.attempts.map((a) => a.feedbackHash)).toEqual(hashes);
        expect(final.lastFeedbackHash).toBe(hashes[hashes.length - 1]);
        for (const a of final.attempts) expect(a.gateOutcome).toBe("fail");
        expect(final.status).toBe(hashes.length === 5 ? "exhausted" : "awaiting-repair");
      }),
      { numRuns: 200 },
    );
  });

  it("the same gate failure with stale feedback stalls; the same failure with changed feedback does not", () => {
    const stale = run(newSession(5), invoke("fb-A"), parsed(), gateFail(), invoke("fb-A"), parsed(), gateFail());
    expect(stale.status).toBe("stalled");
    const fresh = run(newSession(5), invoke("fb-A"), parsed(), gateFail(), invoke("fb-B"), parsed(), gateFail());
    expect(fresh.status).toBe("awaiting-repair");
    expect(fresh.lastFeedbackHash).toBe("fb-B");
    expect(fresh.attempts.map((a) => a.feedbackHash)).toEqual(["fb-A", "fb-B"]);
  });

  it("a changed hash after a stall-prone run resets the comparison to the latest attempt only", () => {
    const s = run(newSession(5), invoke("A"), parsed(), gateFail(), invoke("B"), parsed(), gateFail(), invoke("B"), parsed(), gateFail());
    expect(s.status).toBe("stalled");
    expect(s.attempts.map((a) => a.feedbackHash)).toEqual(["A", "B", "B"]);
  });
});

// ---------------------------------------------------------------------------
// repairSummary copy (R12)
// ---------------------------------------------------------------------------
const FORBIDDEN = /\b(trusted|verified|safe|repaired)\b/i;
// "approved" may appear only in the negated claim for open sessions.
const stripNegated = (t: string) => t.replace("no rule has been approved", "");
const noForbidden = (t: string) => {
  expect(t).not.toMatch(FORBIDDEN);
  expect(stripNegated(t)).not.toMatch(/\bapproved\b/i);
};

const states: Record<string, () => RepairSession> = {
  "gate-passed": () => run(newSession(3), invoke("f"), parsed(), { type: "gate-completed", passed: true, runId: "r", failingCaseIds: [] }),
  exhausted: () => run(newSession(1), invoke("f"), providerFailed()),
  stalled: () => run(newSession(5), invoke("f"), providerFailed(), invoke("f"), providerFailed()),
  cancelled: () => run(newSession(3), cancel),
};

describe("repairSummary copy (R12)", () => {
  it("per attempt: n/N, short prompt hash, model, live label, gate outcome with failing case ids, failure reason", () => {
    const s = run(newSession(3), invoke("f", true, "model-x"), parsed(), gateFail(["c1", "c2"]));
    const text = repairSummary(s);
    expect(text).toContain("attempt 1/3");
    expect(text).toContain("prompt " + PROMPT_HASH.slice(0, 12));
    expect(text).not.toContain(PROMPT_HASH);
    expect(text).toContain("model model-x");
    expect(text).toMatch(/attempt 1\/3:.*, live$/m);
    expect(text).toContain("gate: fail (failing cases: c1, c2)");
    expect(text).toContain("failure reason: gate-failed");
    expect(text).toContain("Live AI calls in this session: 1");
    expect(text).toContain("Report processing AI calls: 0");
    expect(text).toContain("Attempts used: 1/3");
  });

  it("replayed attempts are labelled replayed; a fully replayed session says 0 live calls", () => {
    const s = run(newSession(3), invoke("f", false), providerFailed());
    const text = repairSummary(s);
    expect(text).toMatch(/attempt 1\/3:.*, replayed$/m);
    expect(text).toContain("Live AI calls in this session: 0");
    expect(text).toMatch(/fully replayed/);
    const live = run(newSession(3), invoke("f", true), providerFailed());
    expect(repairSummary(live)).not.toMatch(/fully replayed/);
  });

  it("not-run attempts show the not-run outcome and reason", () => {
    const text = repairSummary(run(newSession(), invoke("f"), notRun("malformed-feedback")));
    expect(text).toContain("gate: not-run (malformed-feedback)");
    expect(text).toContain("failure reason: malformed-feedback");
  });

  it("gate-passed: AWAITING HUMAN APPROVAL and no automatic approval", () => {
    const text = repairSummary(states["gate-passed"]!());
    expect(text).toContain("AWAITING HUMAN APPROVAL");
    expect(text).toMatch(/No automatic approval occurred/);
    expect(text).toMatch(/necessary, not sufficient/);
    noForbidden(text);
  });

  for (const name of ["exhausted", "stalled", "cancelled"]) {
    it(`${name}: states human intervention is required, no forbidden words`, () => {
      const text = repairSummary(states[name]!());
      expect(text).toContain(`Final state: ${name}`);
      expect(text).toMatch(/Human intervention is required/);
      expect(text).not.toMatch(/AWAITING HUMAN APPROVAL/);
      noForbidden(text);
    });
  }

  it("open session: nothing approved, no forbidden words", () => {
    const text = repairSummary(run(newSession(), invoke("f")));
    expect(text).toMatch(/no rule has been approved/);
    noForbidden(text);
  });

  it("property: any reachable session obeys the copy rules and never prints sentinels", () => {
    // **Validates: Requirements 8.3, 9.4, 12.1, 12.2, 12.3**
    fc.assert(
      fc.property(maxArb, mixedEventsArb, (max, events) => {
        const { final } = feed(max, plant(events));
        const text = repairSummary(final);
        noForbidden(text);
        expect(text).toContain("Report processing AI calls: 0");
        expect(text).toContain(`Attempts used: ${final.attemptsUsed}/${final.maxAttempts}`);
        expect(text).toContain(`Live AI calls in this session: ${final.liveCallCount}`);
        expect(/fully replayed/.test(text)).toBe(final.liveCallCount === 0);
        const lines = text.split("\n").filter((l) => l.startsWith("  attempt "));
        expect(lines).toHaveLength(final.attempts.length);
        final.attempts.forEach((a, i) => {
          expect(lines[i]).toContain(`attempt ${a.attempt}/${final.maxAttempts}:`);
          expect(lines[i]!.endsWith(a.live ? ", live" : ", replayed")).toBe(true);
        });
        if (final.status === "gate-passed") {
          expect(text).toContain("AWAITING HUMAN APPROVAL");
          expect(text).toContain("No automatic approval occurred");
        } else {
          expect(text).not.toContain("AWAITING HUMAN APPROVAL");
        }
        if (["exhausted", "stalled", "cancelled"].includes(final.status)) {
          expect(text).toMatch(/Human intervention is required/);
        }
        for (const sentinel of NEVER_STORED) expect(text).not.toContain(sentinel);
      }),
      { numRuns: 400 },
    );
  });

  it("summary is pure: same session, same text; input frozen", () => {
    const s = deepFreeze(states["stalled"]!());
    expect(repairSummary(s)).toBe(repairSummary(s));
  });
});
