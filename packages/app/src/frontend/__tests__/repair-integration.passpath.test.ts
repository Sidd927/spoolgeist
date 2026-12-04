/**
 * ai-repair-loop task 10.1 (integration): pass path, exhaustion, stall, attempt bounds.
 * Fake deps only (mock provider, REAL gate behind a spy). Covers requirements R1, R3, R5, R7, R9.
 *
 * Invariant rows guarded: 5 (no pass to approval without the full gate), 6 (gate failure never reaches
 * approval), 7 (exhaustion terminates), 2 (attempt count never exceeds the limit), 12 (live vs replayed).
 */
import { describe, it, expect } from "vitest";
import { approve, canApprove, computeRuleHash, LifecycleError, parseRuleProposal, RepairError } from "@spoolgeist/core";
import { runCli, runRepair, type CliIo } from "../../../../../scripts/repair-draft.ts";
import { LAYOUT_SAMPLES } from "../demo/samples.js";
import { BROKEN, GOOD, LIVE, MOCK, NOW, fail, loosened, makeHarness, reply, seedStart } from "./repair-integration.helpers.js";

/** Distinct single-pattern failures: five different rule hashes, none equal to the seed. */
const DISTINCT_FAILING = [1, 2, 3, 4, 6].map((i) => loosened(i));

describe("10.1 pass path", () => {
  it("broken seed -> canned GOOD response -> gate passes: validated record, gate-passed session, nothing approved", async () => {
    const start = seedStart();
    const h = makeHarness([reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);

    expect(out.finalStatus).toBe("gate-passed");
    expect(out.session?.status).toBe("gate-passed");
    expect(out.session?.liveCallCount).toBe(0);
    expect(h.calls()).toBe(1);
    expect(out.record.status).toBe("validated");
    expect(out.record.status).not.toBe("approved");
    expect(out.record.status).not.toBe("active");
    expect(out.record.approvalRecord).toBeUndefined();
    expect(out.record.contentHash).not.toBe(start.record.contentHash);
    expect(out.record.contentHash).toBe(computeRuleHash(parseRuleProposal(GOOD).rule!));
    // the pass is the REAL gate's result, run once on the one parsed proposal
    expect(h.runGate).toHaveBeenCalledTimes(1);
    expect(h.gateResults[0]!.passed).toBe(true);
    expect(out.record.validationRunId).toBe(h.gateResults[0]!.runId);
    expect(out.session?.attempts[0]).toMatchObject({ gateOutcome: "pass", failureReason: null, sessionState: "gate-passed" });
    expect(out.summaryText).toContain("AWAITING HUMAN APPROVAL");
    expect(out.summaryText).toContain("Nothing has been approved");
  });

  it("the original record is untouched until the pass: unchanged at every provider call and afterwards", async () => {
    const start = seedStart(); // deep-frozen: any in-place mutation throws in strict ESM
    const snapshot = structuredClone(start.record);
    const seen: unknown[] = [];
    const h = makeHarness([reply(loosened(1)), reply(loosened(2)), reply(GOOD)], MOCK, {}, () => seen.push(structuredClone(start.record)));
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);

    expect(out.finalStatus).toBe("gate-passed");
    expect(h.calls()).toBe(3);
    expect(seen).toHaveLength(3);
    for (const s of seen) expect(s).toEqual(snapshot); // failed attempts 1 and 2 changed nothing
    expect(start.record).toEqual(snapshot); // and the pass produced a NEW record
    expect(out.record).not.toBe(start.record);
    expect(out.record.status).toBe("validated");
    expect(start.record.status).toBe("validation-failed");
  });

  it("repaired record inherits nothing: new hash, no approval, validationRunId is the NEW run id", async () => {
    const start = seedStart();
    const h = makeHarness([reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    expect(out.record.contentHash).not.toBe(start.record.contentHash);
    expect(out.record.approvalRecord).toBeUndefined();
    expect(out.record.invalidationReason).toBeUndefined();
    expect(out.record.validationRunId).toBe(h.gateResults[0]!.runId);
    expect(out.record.validationRunId).not.toBe(start.validation.runId);
    expect(out.record.history.map((e) => e.eventType)).toEqual([...start.record.history.map((e) => e.eventType), "modified", "validation-passed"]);
  });

  it("recorded-ai: a replayed (live:false) pass records kind recorded-ai with declared model and the attempt's promptHash", async () => {
    const h = makeHarness([reply(GOOD)], MOCK);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(out.record.proposalSource).toEqual({
      kind: "recorded-ai",
      model: "mock",
      promptHash: out.session!.attempts[0]!.promptHash,
      recordedAt: NOW,
    });
    expect(out.session!.attempts[0]!.live).toBe(false);
    expect(out.session!.liveCallCount).toBe(0);
  });

  it("live-ai: a live:true pass records kind live-ai with model and promptHash, and exactly one live call", async () => {
    const h = makeHarness([reply(GOOD)], LIVE);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(out.record.proposalSource).toEqual({
      kind: "live-ai",
      model: "live-model",
      promptHash: out.session!.attempts[0]!.promptHash,
      recordedAt: NOW,
    });
    expect(out.record.proposalSource!.promptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(out.session!.liveCallCount).toBe(1);
    expect(out.session!.attempts[0]!.live).toBe(true);
    expect(out.record.status).toBe("validated"); // live provenance never changes the lifecycle status
  });

  it("canApprove / approve with the REAL lifecycle: the repaired record still needs a typed name and its own passing, hash-matching validation", async () => {
    const start = seedStart();
    const h = makeHarness([reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    const passing = h.gateResults[0]!;
    const record = out.record;

    expect(canApprove(record, passing)).toEqual({ ok: true, reasons: [] });
    // typed name required
    for (const blank of ["", "   "]) {
      expect(() => approve(record, passing, blank, "scope", NOW)).toThrow(LifecycleError);
      expect(() => approve(record, passing, blank, "scope", NOW)).toThrow(/approver name is required/);
    }
    // a named human approves THIS exact hash
    const active = approve(record, passing, "Dr. Example", "scope", NOW);
    expect(active.status).toBe("active");
    expect(active.approvalRecord).toMatchObject({ approvedBy: "Dr. Example", ruleContentHash: record.contentHash, validationRunId: passing.runId });
    // approval did not mutate the repaired draft
    expect(record.status).toBe("validated");
    expect(record.approvalRecord).toBeUndefined();
  });

  it("a repaired record WITHOUT its fresh validation cannot be approved (missing, stale, or someone else's evidence)", async () => {
    const start = seedStart();
    const h = makeHarness([reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    const record = out.record;
    const passing = h.gateResults[0]!;

    // no evidence at all
    expect(canApprove(record, undefined).ok).toBe(false);
    expect(() => approve(record, undefined, "Dr. Example", "scope", NOW)).toThrow(/no validation evidence/);
    // the OLD failed validation (for the failed seed) is neither passing, current, nor for this content
    const stale = canApprove(record, start.validation);
    expect(stale.ok).toBe(false);
    expect(stale.reasons.join(";")).toMatch(/not the record's latest run/);
    expect(stale.reasons.join(";")).toMatch(/did not pass/);
    expect(stale.reasons.join(";")).toMatch(/different rule content/);
    expect(() => approve(record, start.validation, "Dr. Example", "scope", NOW)).toThrow(LifecycleError);
    // a draft that was modified but never validated (what modify() alone gives) cannot be approved
    const modifiedOnly = { ...record, status: "draft" as const };
    delete (modifiedOnly as { validationRunId?: string }).validationRunId;
    expect(canApprove(modifiedOnly, passing).ok).toBe(false);
    // a passing result carrying a different rule hash is refused
    expect(canApprove(record, { ...passing, ruleContentHash: start.record.contentHash }).ok).toBe(false);
    // and the repaired record's rule edited after validation no longer matches its hash
    const edited = { ...record, rule: { ...record.rule, layoutName: "edited after validation" } };
    expect(canApprove(edited, passing).reasons.join(";")).toMatch(/rule content changed/);
  });

  it("a failed repair record (validation-failed) can never be approved", async () => {
    const start = seedStart();
    const h = makeHarness([reply(BROKEN)]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 1 }, h.deps);
    expect(out.finalStatus).toBe("exhausted");
    expect(canApprove(out.record, start.validation).ok).toBe(false);
    expect(() => approve(out.record, start.validation, "Dr. Example", "scope", NOW)).toThrow(/not "validated"/);
  });
});

describe("10.1 exhaustion and stall", () => {
  it("three distinct failing responses -> exhausted after exactly maxAttempts provider calls; record unchanged; human intervention required", async () => {
    const start = seedStart();
    const snapshot = structuredClone(start.record);
    const h = makeHarness([reply(DISTINCT_FAILING[0]!), reply(DISTINCT_FAILING[1]!), reply(DISTINCT_FAILING[2]!), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);

    expect(out.finalStatus).toBe("exhausted");
    expect(out.session!.attemptsUsed).toBe(3);
    expect(out.session!.maxAttempts).toBe(3);
    expect(h.calls()).toBe(3); // the 4th (passing) response is never requested
    expect(out.session!.attempts.map((a) => a.failureReason)).toEqual(["gate-failed", "gate-failed", "gate-failed"]);
    expect(out.session!.attempts.every((a) => a.gateOutcome === "fail")).toBe(true);
    expect(new Set(out.session!.attempts.map((a) => a.proposalHash)).size).toBe(3);
    expect(out.record).toBe(start.record);
    expect(out.record).toEqual(snapshot);
    expect(out.summaryText).toContain("Human intervention is required");
    expect(out.summaryText).not.toContain("Next step (human approval required)");
    expect(out.summaryText).not.toContain("AWAITING HUMAN APPROVAL");
  });

  it("identical consecutive failures -> stalled (the loop stops before maxAttempts)", async () => {
    const start = seedStart();
    const h = makeHarness([reply(BROKEN), reply(BROKEN), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 5 }, h.deps);
    expect(out.finalStatus).toBe("stalled");
    expect(h.calls()).toBe(2); // the passing third response is never requested
    expect(out.session!.attemptsUsed).toBe(2);
    expect(out.session!.attempts[1]!.sessionState).toBe("stalled");
    expect(out.record).toBe(start.record);
    expect(out.summaryText).toContain("Human intervention is required");
  });

  it("stall also catches the same failed proposal returned twice after a different first failure", async () => {
    const start = seedStart();
    const x = loosened(11);
    const h = makeHarness([reply(x), reply(x), reply(x), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 5 }, h.deps);
    // attempt 2 consumed feedback from X (new), attempt 3 consumed the same feedback again with the same failure
    expect(out.finalStatus).toBe("stalled");
    expect(h.calls()).toBe(3);
    expect(out.record).toBe(start.record);
  });
});

describe("10.1 maxAttempts boundaries", () => {
  it("maxAttempts=1: pass on the first call succeeds", async () => {
    const h = makeHarness([reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: seedStart(), maxAttempts: 1 }, h.deps);
    expect(out.finalStatus).toBe("gate-passed");
    expect(h.calls()).toBe(1);
  });

  it("maxAttempts=1: one failure exhausts with exactly one provider call", async () => {
    const start = seedStart();
    const h = makeHarness([reply(loosened(1)), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 1 }, h.deps);
    expect(out.finalStatus).toBe("exhausted");
    expect(h.calls()).toBe(1);
    expect(out.session!.attemptsUsed).toBe(1);
    expect(out.record).toBe(start.record);
  });

  it("maxAttempts=5: five distinct failures exhaust after exactly five provider calls", async () => {
    const start = seedStart();
    const h = makeHarness([...DISTINCT_FAILING.map(reply), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: start, maxAttempts: 5 }, h.deps);
    expect(out.finalStatus).toBe("exhausted");
    expect(h.calls()).toBe(5);
    expect(out.session!.attemptsUsed).toBe(5);
    expect(out.record).toBe(start.record);
  });

  it("maxAttempts=5: a pass on the fifth call is accepted", async () => {
    const h = makeHarness([...DISTINCT_FAILING.slice(0, 4).map(reply), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: seedStart(), maxAttempts: 5 }, h.deps);
    expect(out.finalStatus).toBe("gate-passed");
    expect(h.calls()).toBe(5);
    expect(out.record.status).toBe("validated");
  });

  it.each([0, 6, -1, 2.5, Number.NaN])("maxAttempts=%s is rejected before any provider call", async (n) => {
    const h = makeHarness([reply(GOOD)]);
    await expect(runRepair({ layout: "cbc", initial: seedStart(), maxAttempts: n }, h.deps)).rejects.toBeInstanceOf(RepairError);
    expect(h.calls()).toBe(0);
  });

  it("--max-attempts 6 is rejected at the CLI with exit code 2 and no provider call", async () => {
    let providerCalls = 0;
    const err: string[] = [];
    const io: CliIo = {
      env: {},
      log: () => {},
      error: (l) => err.push(l),
      checkClaude: () => true,
      makeMockProvider: () => () => {
        providerCalls++;
        return { ok: true, text: GOOD };
      },
      readText: () => {
        throw new Error("no file reads expected");
      },
      writeFile: () => {
        throw new Error("no writes expected");
      },
      now: () => NOW,
      isCancelled: () => false,
    };
    expect(await runCli(["cbc", "--mock-provider", "unused.json", "--max-attempts", "6"], io)).toBe(2);
    expect(providerCalls).toBe(0);
    expect(err.join("\n")).toMatch(/maxAttempts/);
  });
});

describe("10.1 what is persisted (declared fields only)", () => {
  const REPORT_LINES = LAYOUT_SAMPLES.cbc.lines.filter((l) => l.trim().length >= 12);
  const RECORDING_KEYS = new Set([
    "layoutId", "attempt", "capturedAt", "aiModel", "reportedModel", "via", "model", "live",
    "promptVersion", "promptHash", "prompt", "responseText", "repair", "providerError",
  ]);

  it("the session file holds no prompt, response, or report text; only hashes, counts and declared fields", async () => {
    const h = makeHarness([reply(loosened(1)), reply(GOOD)]);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    const text = out.sessionFile!.text;
    expect(text).not.toContain("responseText");
    expect(text).not.toContain('"prompt"');
    for (const p of h.prompts) expect(text).not.toContain(p.slice(0, 120));
    expect(text).not.toContain(GOOD.slice(0, 80));
    expect(text).not.toContain(loosened(1).slice(0, 80));
    for (const line of REPORT_LINES) expect(text).not.toContain(line.trim());
    // every attempt record carries only the declared RepairAttemptRecord keys
    const declared = new Set([
      "attempt", "recordedAt", "proposalHash", "promptHash", "promptVersion", "model", "feedbackHash", "live",
      "liveCallCount", "gateOutcome", "gateNotRunReason", "gateRunId", "failingCaseIds", "errorExcerpt", "failureReason", "sessionState",
    ]);
    for (const a of out.session!.attempts) for (const k of Object.keys(a)) expect(declared.has(k), k).toBe(true);
  });

  it("written recordings (via an in-memory writeFile) carry only declared keys; response text only where declared", async () => {
    const written: Record<string, string> = {};
    const h = makeHarness([fail("provider said no"), reply(GOOD)], MOCK, {
      writeFile: (p, t) => {
        written[p] = t;
      },
    });
    const out = await runRepair({ layout: "cbc", initial: seedStart(), record: true, outDir: "/virtual/out/" }, h.deps);
    expect(out.finalStatus).toBe("gate-passed");
    expect(Object.keys(written).sort()).toEqual([
      "/virtual/out/cbc-repair-session.json",
      "/virtual/out/cbc-repair1.json",
      "/virtual/out/cbc-repair2.json",
    ]);
    const rec1 = JSON.parse(written["/virtual/out/cbc-repair1.json"]!) as Record<string, unknown>; // provider failure
    const rec2 = JSON.parse(written["/virtual/out/cbc-repair2.json"]!) as Record<string, unknown>; // passing response
    for (const rec of [rec1, rec2]) for (const k of Object.keys(rec)) expect(RECORDING_KEYS.has(k), k).toBe(true);
    expect(rec1).not.toHaveProperty("responseText");
    expect(rec1.providerError).toBe("provider said no");
    expect(rec2.responseText).toBe(GOOD);
    expect(rec2.repair).toEqual({ feedbackHash: expect.any(String), responseSha256: expect.stringMatching(/^[0-9a-f]{64}$/), responseLength: GOOD.length });
    expect(written["/virtual/out/cbc-repair-session.json"]).toBe(out.sessionFile!.text);
  });

  it("without outDir nothing is written at all", async () => {
    const h = makeHarness([reply(GOOD)]); // default writeFile throws
    await expect(runRepair({ layout: "cbc", initial: seedStart() }, h.deps)).resolves.toBeDefined();
  });
});
