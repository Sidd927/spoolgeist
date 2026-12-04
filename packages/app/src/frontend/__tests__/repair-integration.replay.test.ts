/**
 * ai-repair-loop task 10.5 (integration): replay equivalence, live-flag honesty, zero-AI engine, summary wording.
 *
 * Nothing here reaches a model: the "live" provider in these tests is an entirely faked function that merely
 * DECLARES live:true so the accounting can be checked. `--live` is never passed to the script.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli, runRepair, type CliIo, type ProviderResult } from "../../../../../scripts/repair-draft.ts";
import { BROKEN, FIXES_SEED_BREAKS_OTHER, GOOD, LIVE, MOCK, NOW, fail, makeHarness, reply, seedStart } from "./repair-integration.helpers.js";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const tmp = (): string => mkdtempSync(join(tmpdir(), "repair-replay-"));

/** A timeline-varying clock, to prove timestamps come only from the injected now(). */
const clock = () => {
  let n = 0;
  return () => new Date(Date.UTC(2026, 10, 29, 0, 0, n++)).toISOString();
};

describe("10.5 replay equivalence", () => {
  it("the same canned responses twice give identical attempts, recordings, session and summary", async () => {
    const canned = () => [reply(FIXES_SEED_BREAKS_OTHER), reply(GOOD)];
    const a = await runRepair({ layout: "cbc", initial: seedStart() }, makeHarness(canned(), MOCK, { now: clock() }).deps);
    const b = await runRepair({ layout: "cbc", initial: seedStart() }, makeHarness(canned(), MOCK, { now: clock() }).deps);
    expect(a.finalStatus).toBe("gate-passed");
    expect(b.session).toEqual(a.session);
    expect(b.recordings).toEqual(a.recordings);
    expect(b.summaryText).toBe(a.summaryText);
    expect(b.record).toEqual(a.record);
  });

  it("replaying the recorded responses (as written to disk) reproduces the same session", async () => {
    const written1: Record<string, string> = {};
    const first = makeHarness([reply(FIXES_SEED_BREAKS_OTHER), reply(GOOD)], MOCK, { writeFile: (p, t) => void (written1[p] = t) });
    const a = await runRepair({ layout: "cbc", initial: seedStart(), outDir: "/o", record: true }, first.deps);
    const replayed = ["/o/cbc-repair1.json", "/o/cbc-repair2.json"].map((p) => reply((JSON.parse(written1[p]!) as { responseText: string }).responseText));
    const written2: Record<string, string> = {};
    const second = makeHarness(replayed, MOCK, { writeFile: (p, t) => void (written2[p] = t) });
    const b = await runRepair({ layout: "cbc", initial: seedStart(), outDir: "/o", record: true }, second.deps);
    expect(b.session).toEqual(a.session);
    expect(written2).toEqual(written1); // byte-identical recordings and session file
    expect(second.prompts).toEqual(first.prompts);
    expect(b.session!.liveCallCount).toBe(0);
    expect(b.summaryText).toContain("fully replayed from recordings");
  });
});

describe("10.5 live-flag honesty", () => {
  it("a (faked) live provider is counted once per invocation, including failed ones", async () => {
    const h = makeHarness([fail("boom"), reply(FIXES_SEED_BREAKS_OTHER), reply(GOOD)], LIVE);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(h.calls()).toBe(3);
    expect(out.session!.liveCallCount).toBe(3);
    expect(out.session!.attempts.map((x) => [x.live, x.liveCallCount])).toEqual([
      [true, 1],
      [true, 2],
      [true, 3],
    ]);
    expect(out.record.proposalSource?.kind).toBe("live-ai");
    expect(out.summaryText).toContain("Live AI calls in this session: 3");
    expect(out.summaryText).not.toContain("fully replayed");
  });

  it("a mock/replay run always reports 0 live calls and says it was replayed", async () => {
    const h = makeHarness([fail("boom"), reply(FIXES_SEED_BREAKS_OTHER), reply(GOOD)], MOCK);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(h.calls()).toBe(3);
    expect(out.session!.liveCallCount).toBe(0);
    expect(out.session!.attempts.every((x) => x.live === false && x.liveCallCount === 0)).toBe(true);
    expect(out.summaryText).toContain("Live AI calls in this session: 0 (fully replayed from recordings)");
    expect(out.record.proposalSource?.kind).toBe("recorded-ai");
  });

  it("a mock run can never write a recording or session claiming live:true, even if the result or text claims it", async () => {
    const lying: ProviderResult = { ok: true, text: GOOD, live: true, model: "live-claimed" } as unknown as ProviderResult;
    const claimsInText = JSON.stringify({ ...JSON.parse(GOOD), live: true, via: "live provider" });
    for (const responses of [[lying], [reply(claimsInText), lying]]) {
      const written: Record<string, string> = {};
      const h = makeHarness(responses, MOCK, { writeFile: (p, t) => void (written[p] = t) });
      const out = await runRepair({ layout: "cbc", initial: seedStart(), outDir: "/o", record: true }, h.deps);
      expect(out.session!.liveCallCount).toBe(0);
      expect(out.session!.attempts.every((x) => x.live === false)).toBe(true);
      expect(Object.keys(written).length).toBeGreaterThan(1);
      for (const [path, text] of Object.entries(written)) {
        expect(text, path).not.toMatch(/"live":\s*true/);
        if (path.endsWith("repair-session.json")) continue;
        const rec = JSON.parse(text) as { live?: boolean; via?: string; model?: string; aiModel?: string };
        expect(rec.live === undefined || rec.live === false).toBe(true);
        expect(rec.model ?? rec.aiModel).toBe("mock");
        if (rec.via !== undefined) expect(rec.via).toBe("replayed/mock provider (not a live call)");
      }
    }
  });

  it("through the CLI: a mock provider that claims live:true still yields a 0-live-call, replayed run", async () => {
    const files: Record<string, string> = {};
    const out: string[] = [];
    const io: CliIo = {
      env: {},
      log: (l) => out.push(l),
      error: () => {},
      checkClaude: () => {
        throw new Error("checkClaude must not be consulted for a mock run");
      },
      makeLiveProvider: () => {
        throw new Error("the live provider must not be constructed for a mock run");
      },
      makeMockProvider: () => async () => ({ ok: true, text: GOOD, live: true }) as unknown as ProviderResult,
      readText: (p) => readFileSync(p, "utf8"),
      writeFile: (p, t) => void (files[p] = t),
      now: () => NOW,
      isCancelled: () => false,
    };
    expect(await runCli(["cbc", "--mock-provider", "x", "--record", "--out-dir", "/o"], io)).toBe(0);
    expect(Object.values(files).some((t) => /"live":\s*true/.test(t))).toBe(false);
    const log = out.join("\n");
    expect(log).toContain("Replayed run: mock/replayed provider; no live AI call was made.");
    expect(log).not.toContain("Live provider run");
  });
});

describe("10.5 engine stays zero-AI", () => {
  it("every ProcessingResult the gate produced has aiCallCount literally 0, while the session reports live calls separately", async () => {
    const h = makeHarness([reply(FIXES_SEED_BREAKS_OTHER), reply(GOOD)], LIVE);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(out.session!.liveCallCount).toBe(2); // the repair loop's AI calls, a different counter
    expect(h.gateResults).toHaveLength(2);
    let observed = 0;
    for (const g of h.gateResults) {
      for (const c of g.cases) {
        if (c.observedResult === undefined) continue;
        observed++;
        expect(c.observedResult.aiCallCount).toBe(0);
      }
      expect(g.cases.find((c) => c.caseId === "BL-08")?.passed).toBe(true);
    }
    expect(observed).toBeGreaterThan(20); // not vacuous
  });
});

describe("10.5 summary wording", () => {
  const FORBIDDEN = [/\btrusted\b/i, /\bverified\b/i, /\bsafe\b/i, /\bsafely\b/i];
  /** These words may appear only inside the product's own explicit negations. */
  const stripNegations = (t: string): string =>
    t.replace(/Nothing (has been|was) approved( or activated)?\.?/g, "").replace(/does not mean the change is safe/g, "");
  const noStateClaims = (t: string): void => {
    const s = stripNegations(t);
    for (const re of FORBIDDEN) expect(s, String(re)).not.toMatch(re);
    expect(s).not.toMatch(/\bapproved\b/i);
  };

  it("pass: AWAITING HUMAN APPROVAL and nothing approved", async () => {
    const h = makeHarness([reply(GOOD)], MOCK);
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(out.finalStatus).toBe("gate-passed");
    expect(out.summaryText).toContain("AWAITING HUMAN APPROVAL");
    expect(out.summaryText).toContain("Nothing has been approved.");
    expect(out.record.status).toBe("validated");
    expect(out.record.approvalRecord).toBeUndefined();
    noStateClaims(out.summaryText);
  });

  const failing: Array<[string, Array<ProviderResult | (() => ProviderResult)>, string, boolean]> = [
    ["exhausted", [fail("a"), reply("not json"), fail("c")], "exhausted", false],
    ["stalled", [reply(BROKEN), reply(BROKEN)], "stalled", false],
    ["cancelled", [reply(GOOD)], "cancelled", true],
  ];
  it.each(failing)("%s: human intervention is required and nothing is presented as usable", async (_n, responses, status, cancel) => {
    const h = makeHarness(responses, MOCK, cancel ? { isCancelled: () => true } : {});
    const out = await runRepair({ layout: "cbc", initial: seedStart() }, h.deps);
    expect(out.finalStatus).toBe(status);
    expect(out.summaryText).toContain("Human intervention is required");
    expect(out.summaryText).not.toContain("AWAITING HUMAN APPROVAL");
    expect(out.record.status).toBe("validation-failed");
    noStateClaims(out.summaryText);
  });

  it("the CLI's own result lines obey the same wording rules", async () => {
    const run = async (canned: unknown[]) => {
      const f = join(tmp(), "c.json");
      writeFileSync(f, JSON.stringify(canned));
      const out: string[] = [];
      const io: CliIo = { env: {}, log: (l) => out.push(l), error: () => {}, checkClaude: () => false, readText: (p) => readFileSync(p, "utf8"), writeFile: () => {}, now: () => NOW, isCancelled: () => false };
      const code = await runCli(["cbc", "--mock-provider", f], io);
      return { code, text: out.join("\n") };
    };
    const pass = await run([{ text: GOOD }]);
    expect(pass.code).toBe(0);
    expect(pass.text).toContain("AWAITING HUMAN APPROVAL");
    noStateClaims(pass.text.replace("Nothing was approved or activated.", ""));
    const ex = await run([{ error: "a" }, { text: "not json" }, { error: "c" }]);
    expect(ex.code).toBe(1);
    expect(ex.text).toContain("RESULT: exhausted. No repaired rule is available.");
    expect(ex.text).toContain("Human intervention is required");
    noStateClaims(ex.text);
  });
});

describe("10.5 spawn-level smoke (--mock-provider with a tiny JSON file; never --live)", () => {
  const spawnCli = (canned: unknown[]) => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify(canned));
    const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", f, "--out-dir", join(dir, "out")], { cwd: ROOT, encoding: "utf8" });
    return { code: r.status, stdout: r.stdout };
  };
  it("pass exits 0 and says AWAITING HUMAN APPROVAL; exhausted exits 1", () => {
    const p = spawnCli([{ text: GOOD }]);
    expect(p.code).toBe(0);
    expect(p.stdout).toContain("AWAITING HUMAN APPROVAL");
    expect(p.stdout).toContain("fully replayed from recordings");
    const e = spawnCli([{ error: "a" }, { text: "not json" }, { error: "c" }]);
    expect(e.code).toBe(1);
    expect(e.stdout).toContain("Human intervention is required");
  }, 30_000);
});
