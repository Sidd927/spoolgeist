/**
 * Smoke test for runRepair (ai-repair-loop task 9.1). Fake deps only; no model.
 * Task 10 adds the full matrix.
 */
import { describe, it, expect, vi } from "vitest";
import { runValidationGate, MAX_FEEDBACK_CHARS, type GateInput, type ValidationResult } from "@spoolgeist/core";
import { runRepair, buildGateInput, type RepairDeps, type ProviderResult, type ProviderInfo } from "../../../../../scripts/repair-draft.ts";
import { RECORDINGS } from "../demo/recordings.js";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import brokenSeed from "../demo/fixtures/cbc-broken-seed.json";

const NOW = "2026-11-29T00:00:00.000Z";
const GOOD = RECORDINGS.cbc.responseText; // shipped, gate-passing CBC rule
const BROKEN = (brokenSeed as { responseText: string }).responseText;

const MOCK: ProviderInfo = { model: "mock-model", live: false };
const LIVE: ProviderInfo = { model: "live-model", live: true };

function makeDeps(responses: ProviderResult[], over: Partial<RepairDeps> = {}, providerInfo: ProviderInfo = MOCK) {
  const calls: string[] = [];
  const gateInputs: GateInput[] = [];
  const results: ValidationResult[] = [];
  const runGate = vi.fn((input: GateInput) => {
    gateInputs.push(input);
    const r = runValidationGate(input);
    results.push(r);
    return r;
  });
  const deps: RepairDeps = {
    providerInfo,
    invokeProvider: (prompt) => {
      calls.push(prompt);
      const r = responses[calls.length - 1];
      if (!r) throw new Error("no more canned responses");
      return r;
    },
    now: () => NOW,
    isCancelled: () => false,
    writeFile: () => {
      throw new Error("runRepair must not write unless outDir is set");
    },
    runGate,
    ...over,
  };
  return { deps, calls, gateInputs, results, runGate };
}

const reply = (text: string): ProviderResult => ({ ok: true, text });
const fail = (errorText = "boom"): ProviderResult => ({ ok: false, errorText });

describe("runRepair smoke", () => {
  it("(a) pass path ends validated, gate-passed, recorded-ai, zero live calls", async () => {
    const { deps, calls } = makeDeps([reply(GOOD)]);
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(out.finalStatus).toBe("gate-passed");
    expect(out.session?.status).toBe("gate-passed");
    expect(out.session?.liveCallCount).toBe(0);
    expect(out.session?.attempts[0]?.live).toBe(false);
    expect(calls).toHaveLength(1);
    expect(out.record.status).toBe("validated");
    expect(out.record.approvalRecord).toBeUndefined();
    expect(out.record.proposalSource?.kind).toBe("recorded-ai");
    expect(out.record.proposalSource?.model).toBe("mock-model");
    expect(out.session?.attempts[0]?.model).toBe("mock-model");
    expect(out.record.proposalSource?.promptHash).toBe(out.session?.attempts[0]?.promptHash);
    expect(out.summaryText).toContain("A named human must review");
    expect(out.summaryText).toContain("Nothing has been approved");
    expect(out.recordings).toHaveLength(1);
    // session JSON never carries prompt/response text
    expect(out.sessionFile?.text).not.toContain("responseText");
    expect(out.sessionFile?.text).not.toContain(GOOD.slice(0, 80));
  });

  it("a live provider result yields live-ai and counts one live call", async () => {
    const { deps } = makeDeps([reply(GOOD)], {}, LIVE);
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(out.record.proposalSource?.kind).toBe("live-ai");
    expect(out.session?.liveCallCount).toBe(1);
  });

  it("(b) unchanged broken rule never passes: record untouched (stalls, or exhausts at the limit)", async () => {
    const before = await runRepair({ layout: "cbc", maxAttempts: 1 }, makeDeps([reply(BROKEN)]).deps);
    expect(before.finalStatus).toBe("exhausted");

    const { deps, calls } = makeDeps([reply(BROKEN), reply(BROKEN), reply(BROKEN)]);
    const out = await runRepair({ layout: "cbc" }, deps);
    // identical (feedbackHash, failureReason) twice in a row is the core stall rule
    expect(out.finalStatus).toBe("stalled");
    expect(calls).toHaveLength(2);
    expect(out.record.status).toBe("validation-failed");
    expect(out.record.approvalRecord).toBeUndefined();
    expect(out.summaryText).not.toContain("Next step (human approval required)");
  });

  it("(b2) alternating failures exhaust at maxAttempts after exactly 3 provider calls; record deep-equals the failed draft", async () => {
    const start = await runRepair({ layout: "cbc", maxAttempts: 1 }, makeDeps([reply(BROKEN)]).deps);
    const { deps, calls } = makeDeps([reply(BROKEN), reply("not json"), reply(BROKEN)]);
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(out.finalStatus).toBe("exhausted");
    expect(calls).toHaveLength(3);
    expect(out.record).toEqual(start.record);
  });

  it("(c) the real gate is called with the full case set on every parsed proposal", async () => {
    const { deps, gateInputs, results, runGate } = makeDeps([reply(BROKEN), reply("garbage"), reply(BROKEN)]);
    await runRepair({ layout: "cbc" }, deps);
    // 1 initial gate run + 2 parsed proposals; the garbage response never reaches the gate
    expect(runGate).toHaveBeenCalledTimes(3);
    const full = runValidationGate(buildGateInput(gateInputs[0]!.rule));
    for (const [i, input] of gateInputs.entries()) {
      expect(input.sampleLines).toEqual(LAYOUT_SAMPLES.cbc.lines);
      expect(input.otherLayoutSamples.map((s) => s.layoutId).sort()).toEqual(["bmp", "lipid"]);
      expect(results[i]!.cases.length).toBe(full.cases.length);
      expect(results[i]!.cases.some((c) => c.caseId.startsWith("BL-06"))).toBe(true);
    }
  });

  it("cancellation applies cancel and leaves the record untouched without calling the provider", async () => {
    const { deps, calls } = makeDeps([reply(GOOD)], { isCancelled: () => true });
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(out.finalStatus).toBe("cancelled");
    expect(calls).toHaveLength(0);
    expect(out.record.status).toBe("validation-failed");
  });

  it("provider throwing is a recorded provider failure with a bounded excerpt", async () => {
    const { deps } = makeDeps([], {
      invokeProvider: () => {
        throw new Error("x".repeat(900));
      },
    });
    const out = await runRepair({ layout: "cbc", maxAttempts: 1 }, deps);
    const a = out.session!.attempts[0]!;
    expect(a.failureReason).toBe("provider-failure");
    expect(a.errorExcerpt!.length).toBeLessThanOrEqual(500);
    expect(out.record.status).toBe("validation-failed");
  });

  it("(ii) a failing LIVE provider still counts as a live call (live:true, provider-failure)", async () => {
    const { deps, calls } = makeDeps([fail(), fail("other")], {}, LIVE);
    const out = await runRepair({ layout: "cbc", maxAttempts: 2 }, deps);
    expect(calls).toHaveLength(2);
    expect(out.session!.liveCallCount).toBe(2);
    for (const a of out.session!.attempts) {
      expect(a.live).toBe(true);
      expect(a.failureReason).toBe("provider-failure");
    }
  });

  it("a live provider that throws is also a counted live call", async () => {
    const { deps } = makeDeps([], { invokeProvider: () => { throw new Error("spawn failed"); } }, LIVE);
    const out = await runRepair({ layout: "cbc", maxAttempts: 1 }, deps);
    expect(out.session!.liveCallCount).toBe(1);
    expect(out.session!.attempts[0]!.live).toBe(true);
  });

  it("(iii) a mock provider never increments liveCallCount, even if its result claims otherwise", async () => {
    const sneaky = { ok: true, text: BROKEN, model: "m", live: true } as unknown as ProviderResult;
    const { deps } = makeDeps([fail(), reply("nope"), sneaky], {}, MOCK);
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(out.session!.attemptsUsed).toBe(3);
    expect(out.session!.liveCallCount).toBe(0);
    expect(out.session!.attempts.every((a) => !a.live)).toBe(true);
  });

  it("a result-reported model is informational only: the declared model is what is recorded", async () => {
    const { deps } = makeDeps([{ ok: true, text: GOOD, model: "something-else" }], {}, LIVE);
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(out.session!.attempts[0]!.model).toBe("live-model");
    expect(out.record.proposalSource?.model).toBe("live-model");
  });

  it("the attempt limit is the hard stop: maxAttempts=1 makes exactly one provider call", async () => {
    const { deps, calls } = makeDeps([reply(BROKEN), reply(BROKEN)]);
    const out = await runRepair({ layout: "cbc", maxAttempts: 1 }, deps);
    expect(calls).toHaveLength(1);
    expect(out.session!.attemptsUsed).toBe(1);
  });

  it("(core refusal) a session already at the limit is refused before the loop: zero provider calls", async () => {
    // runRepair cannot start a session at the limit (createRepairSession always begins at 0 and the loop only
    // runs while awaiting-repair), so an `initial` at/over the boundary is ineligible and refused up front.
    const { deps, calls } = makeDeps([reply(GOOD)]);
    const base = await runRepair({ layout: "cbc", maxAttempts: 1 }, makeDeps([reply(BROKEN)]).deps);
    await expect(runRepair({ layout: "cbc", maxAttempts: 6 }, deps)).rejects.toThrow(/maxAttempts/);
    await expect(
      runRepair({ layout: "cbc", initial: { record: { ...base.record, status: "active" } } }, deps),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("(feedback too large) attempt is recorded with honest sentinels, no provider call, record untouched", async () => {
    // Inflate the case LABELS on the (real) initial gate result so not even one feedback item fits the bound.
    // (Since D56 an oversized failureDetail is capped with a visible marker instead, so the label is used here.)
    const bigGate = (input: GateInput): ValidationResult => {
      const r = runValidationGate(input);
      if (r.passed) return r;
      return { ...r, cases: r.cases.map((c) => (c.passed ? c : { ...c, caseLabel: "x".repeat(MAX_FEEDBACK_CHARS) })) };
    };
    const { deps, calls } = makeDeps([reply(GOOD)], { runGate: bigGate });
    const out = await runRepair({ layout: "cbc" }, deps);
    expect(calls).toHaveLength(0);
    const s = out.session!;
    expect(s.attemptsUsed).toBe(s.attempts.length);
    expect(s.attemptsUsed).toBeGreaterThanOrEqual(1);
    expect(out.finalStatus).toBe("stalled"); // two identical (feedbackHash, malformed-feedback) attempts
    expect(s.liveCallCount).toBe(0);
    for (const a of s.attempts) {
      expect(a.model).toBe("none");
      expect(a.live).toBe(false);
      expect(a.promptVersion).toBe("none");
      expect(a.promptHash).toBe("n/a:no-prompt-built");
      expect(a.feedbackHash).toBe("n/a:feedback-too-large");
      expect(a.failureReason).toBe("malformed-feedback");
    }
    expect(out.record.status).toBe("validation-failed");
    expect(out.record.approvalRecord).toBeUndefined();
    expect(out.recordings).toHaveLength(0);
    // with a larger budget it is exhausted/stalled, still never calling the provider; maxAttempts=1 exhausts
    const one = await runRepair({ layout: "cbc", maxAttempts: 1 }, makeDeps([reply(GOOD)], { runGate: bigGate }).deps);
    expect(one.finalStatus).toBe("exhausted");
  });

  it("(iv) invokeProvider calls == attemptsUsed - malformed-feedback stub attempts, across scenarios", async () => {
    const scenarios: Array<[string, ProviderResult[], number]> = [
      ["pass", [reply(GOOD)], 5],
      ["stall", [reply(BROKEN), reply(BROKEN)], 5],
      ["alternate", [reply(BROKEN), reply("junk"), reply(BROKEN)], 5],
      ["fails", [fail(), fail("b"), fail()], 3],
      ["limit1", [reply(BROKEN)], 1],
    ];
    for (const [name, responses, max] of scenarios) {
      const { deps, calls } = makeDeps(responses);
      const out = await runRepair({ layout: "cbc", maxAttempts: max }, deps);
      const stubs = out.session!.attempts.filter((a) => a.promptHash === "n/a:no-prompt-built").length;
      expect(calls.length, name).toBe(out.session!.attemptsUsed - stubs);
    }
    const bigGate = (input: GateInput): ValidationResult => {
      const r = runValidationGate(input);
      return { ...r, cases: r.cases.map((c) => (c.passed ? c : { ...c, caseLabel: "x".repeat(MAX_FEEDBACK_CHARS) })) };
    };
    const { deps, calls } = makeDeps([], { runGate: bigGate });
    const out = await runRepair({ layout: "cbc" }, deps);
    const stubs = out.session!.attempts.filter((a) => a.promptHash === "n/a:no-prompt-built").length;
    expect(stubs).toBeGreaterThan(0);
    expect(calls.length).toBe(out.session!.attemptsUsed - stubs);
  });
});
