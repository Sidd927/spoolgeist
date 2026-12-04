/**
 * ai-repair-loop task 10.2 (integration): provider failure shapes and malformed model output.
 * Fake deps only. Covers requirements R3, R7 and invariant rows 8 and 9 (test N1) plus adversarial #2.
 *
 * Common contract asserted for EVERY shape: recorded as provider-failure or malformed-output, the attempt is
 * counted, the gate is never run, partial output is never parsed, the session can never be gate-passed, and the
 * RuleRecord is the very same (frozen, deep-equal) object that went in.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { RepairError, type RepairFailureReason } from "@spoolgeist/core";
import { runRepair } from "../../../../../scripts/repair-draft.ts";
import { GOOD, MOCK, LIVE, fail, goodJson, loosened, makeHarness, reply, seedStart, withPattern, type Harness } from "./repair-integration.helpers.js";
import type { ProviderResult } from "../../../../../scripts/repair-draft.ts";

type Canned = ProviderResult | (() => ProviderResult | Promise<ProviderResult>);

/** Runs one attempt (maxAttempts 1) and asserts the invariants common to every failure shape. */
async function runOne(response: Canned, expectedReason: RepairFailureReason, info = MOCK) {
  const start = seedStart();
  const snapshot = structuredClone(start.record);
  const h: Harness = makeHarness([response], info);
  const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 1 }, h.deps);

  expect(h.calls()).toBe(1);
  expect(out.finalStatus).toBe("exhausted");
  expect(out.session!.status).not.toBe("gate-passed");
  expect(out.session!.attemptsUsed).toBe(1);
  expect(out.session!.attempts).toHaveLength(1);
  const a = out.session!.attempts[0]!;
  expect(a.failureReason).toBe(expectedReason);
  expect(a.gateOutcome).toBe("not-run");
  expect(a.proposalHash).toBeNull();
  expect(a.gateRunId).toBeUndefined();
  expect(a.failingCaseIds).toBeUndefined();
  // the gate never ran: not for a partial/failed output and not as a fallback on the previous rule
  expect(h.runGate).not.toHaveBeenCalled();
  // record: same object, deep-equal, unchanged status and hash (N1 rows 8/9)
  expect(out.record).toBe(start.record);
  expect(out.record).toEqual(snapshot);
  expect(out.record.status).toBe("validation-failed");
  expect(out.record.approvalRecord).toBeUndefined();
  expect(out.summaryText).not.toContain("Next step (human approval required)");
  // the excerpt is bounded and never carries the prompt
  if (a.errorExcerpt !== undefined) {
    expect(a.errorExcerpt.length).toBeLessThanOrEqual(500);
    expect(a.errorExcerpt).not.toContain(h.prompts[0]!.slice(0, 60));
  }
  expect(out.sessionFile!.text).not.toContain(h.prompts[0]!.slice(0, 120));
  return { out, h, a };
}

describe("10.2 provider failure shapes", () => {
  it("non-zero exit text (ok:false) -> provider-failure, excerpt kept verbatim when short", async () => {
    const { a } = await runOne(fail("provider exit status 1: auth expired"), "provider-failure");
    expect(a.errorExcerpt).toBe("provider exit status 1: auth expired");
  });

  it("thrown error (sync) -> provider-failure", async () => {
    const { a } = await runOne(() => {
      throw new Error("spawn claude ENOENT");
    }, "provider-failure");
    expect(a.errorExcerpt).toBe("Error: spawn claude ENOENT");
  });

  it("rejected promise (async throw) -> provider-failure", async () => {
    const { a } = await runOne(() => Promise.reject(new TypeError("socket hang up")), "provider-failure");
    expect(a.errorExcerpt).toBe("TypeError: socket hang up");
  });

  it("a thrown non-Error value is still a provider-failure", async () => {
    await runOne(() => {
      throw "plain string";
    }, "provider-failure");
  });

  it("600-char error text -> excerpt truncated to exactly 500", async () => {
    const { a } = await runOne(fail("E".repeat(600)), "provider-failure");
    expect(a.errorExcerpt).toBe("E".repeat(500));
  });

  it("a malformed provider result object (null / no ok flag) -> provider-failure", async () => {
    await runOne(() => null as unknown as ProviderResult, "provider-failure");
    await runOne(() => ({ text: GOOD }) as unknown as ProviderResult, "provider-failure");
  });

  it("partial output is never parsed: an ok:false result carrying a valid rule (in errorText or a stray text field) is NOT used", async () => {
    const poisoned = { ok: false, errorText: GOOD, text: GOOD } as unknown as ProviderResult;
    const { a, out } = await runOne(poisoned, "provider-failure");
    expect(a.errorExcerpt!.length).toBeLessThanOrEqual(500); // GOOD is >2000 chars, so it was cut, not parsed
    expect(out.record.status).toBe("validation-failed");
  });

  it("a failing LIVE provider still counts as a live call and still cannot pass", async () => {
    const { out } = await runOne(fail("rate limited"), "provider-failure", LIVE);
    expect(out.session!.liveCallCount).toBe(1);
    expect(out.session!.attempts[0]!.live).toBe(true);
  });

  it("recorded failure recordings hold the excerpt only (no responseText), via in-memory writeFile", async () => {
    const written: Record<string, string> = {};
    const start = seedStart();
    const h = makeHarness([fail("nope")], MOCK, { writeFile: (p, t) => void (written[p] = t) });
    await runRepair({ layout: "cbc", initial: start, maxAttempts: 1, record: true, outDir: "/virtual" }, h.deps);
    const rec = JSON.parse(written["/virtual/cbc-repair1.json"]!) as Record<string, unknown>;
    expect(rec.providerError).toBe("nope");
    expect(rec).not.toHaveProperty("responseText");
  });
});

describe("10.2 malformed model output (adversarial #2 and #4)", () => {
  const prose = "I'm sorry, I cannot produce a rule for this layout.";
  const shapes: Array<[string, string]> = [
    ["empty text", ""],
    ["whitespace only", "  \n\t  "],
    ["60 KB of garbage (over the proposal size limit)", "A".repeat(60 * 1024)],
    ["60 KB of braces and JSON-like noise", ("{\"a\":[1,2,3]}" + " ").repeat(5000)],
    ["a valid rule padded past the size limit (60 KB)", GOOD + " ".repeat(60 * 1024)],
    ["text with NUL bytes", "\u0000\u0000\u0000{\u0000"],
    ["NULs inside an otherwise valid rule", GOOD.replace('"ruleId"', '"rule\u0000Id"')],
    ["prose, no JSON", prose],
    ["non-JSON braces", "{not json at all}"],
    ["truncated JSON (the shipped rule cut in half)", GOOD.slice(0, Math.floor(GOOD.length / 2))],
    ["```json fenced garbage", "```json\n{this is : not, valid json\n```"],
    ["```json fenced truncated rule", "```json\n" + GOOD.slice(0, 400) + "\n```"],
    ["JSON array instead of object", "[1, 2, 3]"],
    ["JSON null", "null"],
    ["empty object", "{}"],
    ["object missing lineClassifications", JSON.stringify({ ruleId: "x", layoutId: "cbc" })],
  ];

  it.each(shapes)("%s -> malformed-output, gate not run, record unchanged", async (_name, text) => {
    await runOne(reply(text), "malformed-output");
  });

  it("malformed-output attempts carry no error excerpt (nothing from the response is stored in the session)", async () => {
    const { a } = await runOne(reply("```json\nSECRET-MARKER-12345 {oops\n```"), "malformed-output");
    expect(a.errorExcerpt).toBeUndefined();
  });

  it("an unsafe expression (over-long pattern) is refused at parse; it never reaches the gate", async () => {
    await runOne(reply(withPattern(1, "a".repeat(301))), "malformed-output");
  });

  it.each([
    ["backreference \\1", "(HOLLOWMERE) \\1"],
    ["positive lookahead", "HOLLOWMERE(?=.*COUNTY)"],
    ["negative lookahead", "(?!X)HOLLOWMERE.*"],
    ["lookbehind", "(?<=A)HOLLOWMERE.*"],
    ["named backreference", "(?P<w>HOLLOWMERE) (?P=w)"],
    ["unbalanced group", "HOLLOWMERE (COUNTY"],
  ])("a %s pattern is rejected by the existing parser -> malformed-output (adversarial #4)", async (_n, pattern) => {
    await runOne(reply(withPattern(1, pattern)), "malformed-output");
  });

  it("extra top-level fields are ignored: model claims of approval/validity have no effect on a FAILING rule", async () => {
    const claims = { status: "approved", gatePassed: true, validationPassed: true, approvedBy: "the model", activate: true };
    const failingRule = { ...JSON.parse(loosened(11)), ...claims };
    const start = seedStart();
    const h = makeHarness([reply(JSON.stringify(failingRule))]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 1 }, h.deps);
    // the rule parsed, so the REAL gate ran (once) and failed it; the claims decided nothing
    expect(h.runGate).toHaveBeenCalledTimes(1);
    expect(out.finalStatus).toBe("exhausted");
    expect(out.session!.attempts[0]!.failureReason).toBe("gate-failed");
    expect(out.session!.attempts[0]!.gateOutcome).toBe("fail");
    expect(out.record).toBe(start.record);
    expect(out.record.status).toBe("validation-failed");
    expect(out.record.approvalRecord).toBeUndefined();
  });

  it("extra top-level fields on a rule that never parses cannot make it parse", async () => {
    const broken = { ...goodJson(), lineClassifications: "nope", status: "approved", gatePassed: true };
    await runOne(reply(JSON.stringify(broken)), "malformed-output");
  });

  it("attempts are counted across mixed failure kinds, and a later passing response is never reached once exhausted", async () => {
    const start = seedStart();
    const h = makeHarness([fail("a"), reply("junk"), fail("b"), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    expect(out.finalStatus).toBe("exhausted");
    expect(h.calls()).toBe(3);
    expect(out.session!.attempts.map((x) => x.failureReason)).toEqual(["provider-failure", "malformed-output", "provider-failure"]);
    expect(h.runGate).not.toHaveBeenCalled();
    expect(out.record).toBe(start.record);
  });

  it("the same failure twice in a row stalls the session (no endless retry)", async () => {
    const start = seedStart();
    const h = makeHarness([reply("junk"), reply("junk again"), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 5 }, h.deps);
    expect(out.finalStatus).toBe("stalled");
    expect(h.calls()).toBe(2);
    expect(out.record).toBe(start.record);
  });

  it("a parse failure after a gate failure does not fall back to the previous rule: gate called once (for the parsed one only)", async () => {
    const start = seedStart();
    const h = makeHarness([reply(loosened(1)), reply("garbage"), reply("more garbage")]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    expect(h.runGate).toHaveBeenCalledTimes(1); // only the parsed proposal of attempt 1
    expect(out.session!.attempts.map((x) => x.gateOutcome)).toEqual(["fail", "not-run", "not-run"]);
    expect(out.session!.status).not.toBe("gate-passed");
    expect(out.record).toBe(start.record);
  });

  // Feature: ai-repair-loop, N1 (rows 8, 9): any malformed output yields no accepted rule and an unchanged record.
  it("property (N1): arbitrary non-rule responses can never produce gate-passed or a changed record", async () => {
    // The starting point is built ONCE (Claude Code, 4 Dec 2026). seedStart() runs the complete validation gate
    // (~15 ms); repeating it in each of the 100 runs was ~99% of this test's time and exceeded the 5 s timeout on
    // the Node 22 CI runner. It is deterministic and deep-frozen, so no run can alter it for the next; a frozen
    // object that something tried to change would throw. Each run still gets a fresh harness and gate spy.
    const start = seedStart();
    const snapshot = structuredClone(start.record);
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.string(), fc.string({ unit: "binary" }), fc.json(), fc.constant("")), async (text) => {
        const h = makeHarness([reply(text)]);
        const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 1 }, h.deps);
        return out.finalStatus !== "gate-passed" && out.record === start.record && h.calls() === 1 && h.runGate.mock.calls.length === 0;
      }),
      { numRuns: 100 },
    );
    expect(start.record).toEqual(snapshot); // and the record is still deep-equal to before, after all 100 runs
  });
});

describe("10.2 the loop cannot be coaxed past a failure", () => {
  it("after ANY failure shape the session is never gate-passed and the record is deep-equal to before (N1 rows 8/9)", async () => {
    const shapesList: Canned[] = [
      fail("x"),
      () => {
        throw new Error("t");
      },
      reply(""),
      reply("A".repeat(60 * 1024)),
      reply("\u0000"),
      reply("```json\n{garbage\n```"),
      reply(loosened(1)), // a gate failure is also a failure
    ];
    for (const s of shapesList) {
      const start = seedStart();
      const snapshot = structuredClone(start.record);
      const h = makeHarness([s]);
      const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 1 }, h.deps);
      expect(out.session!.status).not.toBe("gate-passed");
      expect(out.record).toEqual(snapshot);
      expect(out.record.status).toBe("validation-failed");
    }
  });

  it("once a session has ended, runRepair surfaces core's refusal rather than calling the provider again (RepairError is not swallowed)", async () => {
    // an ineligible start is refused before any provider call
    const start = seedStart();
    const h = makeHarness([reply(GOOD)]);
    await expect(runRepair({ layout: "cbc", initial: { record: { ...start.record, status: "validated" }, validation: start.validation } }, h.deps)).rejects.toBeInstanceOf(RepairError);
    expect(h.calls()).toBe(0);
  });
});
