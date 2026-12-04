/**
 * ai-repair-loop task 10.4 (integration): cancellation and persistence failure.
 *
 * Safety contract exercised here: a cancelled session never yields a validated/passing draft, never touches
 * the original record, never exits 0; a failed write never exits 0 and never leaves a partial file.
 * Attempts that already reached the provider were real calls and are recorded honestly (providerError
 * "cancelled", no response text) when recordings are enabled.
 *
 * No real model is called, ever: fakes and --mock-provider (tmp executable / JSON) only. `--live` is never passed.
 */
import { describe, it, expect } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  atomicWriteFile,
  makeSignalHandler,
  runCli,
  runRepair,
  type CliIo,
  type FsOps,
} from "../../../../../scripts/repair-draft.ts";
import { GOOD, LIVE, MOCK, NOW, fail, makeHarness, reply, seedStart, snapshotDir } from "./repair-integration.helpers.js";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const RECORDINGS_PATH = "packages/app/src/frontend/demo/recordings";
// Content baseline taken at module load (independent of git / working-tree state): a subprocess that
// wrote into the shipped recordings dir would change it.
const REC_BASELINE = snapshotDir(join(ROOT, RECORDINGS_PATH));

/** isCancelled() that turns true from its n-th call on. Check order per attempt: 1 after prompt build, 2 after provider returns, 3 after parse, 4 after gate. */
function cancelFromCheck(n: number) {
  let calls = 0;
  return { isCancelled: () => ++calls >= n, checks: () => calls };
}

const tmp = (): string => mkdtempSync(join(tmpdir(), "repair-cancel-"));

describe("10.4 cancellation at each check point (runRepair, fake deps)", () => {
  const cases: Array<{ check: number; where: string; providerCalls: number; gateRuns: number }> = [
    { check: 1, where: "before the first attempt (after prompt build)", providerCalls: 0, gateRuns: 0 },
    { check: 2, where: "after the provider returns", providerCalls: 1, gateRuns: 0 },
    { check: 3, where: "after the proposal is parsed", providerCalls: 1, gateRuns: 0 },
    { check: 4, where: "after the gate has run", providerCalls: 1, gateRuns: 1 },
  ];

  it.each(cases)("cancel $where: cancelled, record untouched, no passing draft, attempt accounting correct", async (c) => {
    const start = seedStart(); // deep-frozen: any mutation of the original record throws
    const c1 = cancelFromCheck(c.check);
    const written: Record<string, string> = {};
    const h = makeHarness([reply(GOOD)], LIVE, { isCancelled: c1.isCancelled, writeFile: (p, t) => void (written[p] = t) });
    const out = await runRepair({ layout: "cbc", initial: start, outDir: "/o", record: true }, h.deps);

    expect(out.finalStatus).toBe("cancelled");
    expect(out.session!.status).toBe("cancelled");
    expect(h.calls()).toBe(c.providerCalls);
    expect(h.runGate.mock.calls.length).toBe(c.gateRuns);
    // attempts that reached the provider stay counted (live: counted per invocation)
    expect(out.session!.attemptsUsed).toBe(c.providerCalls);
    expect(out.session!.liveCallCount).toBe(c.providerCalls);
    // the original record is returned untouched; no passing/validated draft anywhere
    expect(out.record).toBe(start.record);
    expect(out.record.status).toBe("validation-failed");
    expect(out.summaryText).not.toContain("AWAITING HUMAN APPROVAL");
    expect(out.summaryText).toContain("Human intervention is required");
    // recordings: only attempts that reached the provider; session file says cancelled
    expect(out.recordings).toHaveLength(c.providerCalls);
    expect(JSON.parse(written["/o/cbc-repair-session.json"]!).status).toBe("cancelled");
    expect(Object.keys(written)).toHaveLength(1 + c.providerCalls);
    if (c.check === 2) {
      // aborted-call attempt: recorded as cancelled, with NO response text (never parsed, never stored)
      const rec = JSON.parse(written["/o/cbc-repair1.json"]!) as Record<string, unknown>;
      expect(rec.providerError).toBe("cancelled");
      expect(rec).not.toHaveProperty("responseText");
    }
  });

  it("a cancel after a failed first attempt stops before the next provider call", async () => {
    const start = seedStart();
    const c1 = cancelFromCheck(3); // attempt 1: checks 1,2 (provider failure); attempt 2: check 3 -> cancel
    const h = makeHarness([fail("boom"), reply(GOOD)], MOCK, { isCancelled: c1.isCancelled });
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    expect(out.finalStatus).toBe("cancelled");
    expect(h.calls()).toBe(1);
    expect(out.session!.attemptsUsed).toBe(1);
    expect(out.session!.attempts.map((a) => a.failureReason)).toEqual(["provider-failure"]);
    expect(out.record).toBe(start.record);
  });

  it("an aborted provider call (isCancelled flips while it is in flight) is not a provider failure and its output is not parsed", async () => {
    const start = seedStart();
    let cancelled = false;
    const h = makeHarness(
      [
        () => {
          cancelled = true;
          return reply(GOOD); // a complete, gate-passing answer arrives after the cancel: must be ignored
        },
      ],
      MOCK,
      { isCancelled: () => cancelled },
    );
    const out = await runRepair({ layout: "cbc", initial: start }, h.deps);
    expect(out.finalStatus).toBe("cancelled");
    expect(h.runGate.mock.calls.length).toBe(0);
    expect(out.session!.attempts.some((a) => a.failureReason === "provider-failure")).toBe(false);
    expect(out.record).toBe(start.record);
  });
});

describe("10.4 runCli exit code when cancelled", () => {
  it.each([1, 2, 3, 4])("cancel from check %i: exit 1, never 0, session file says cancelled", async (n) => {
    const dir = tmp();
    const canned = join(dir, "canned.json");
    writeFileSync(canned, JSON.stringify([{ text: GOOD }]));
    const c1 = cancelFromCheck(n);
    const out: string[] = [];
    const written: Record<string, string> = {};
    const io: CliIo = {
      env: {},
      log: (l) => out.push(l),
      error: () => {},
      checkClaude: () => false,
      readText: (p) => readFileSync(p, "utf8"),
      writeFile: (p, t) => void (written[p] = t),
      now: () => NOW,
      isCancelled: c1.isCancelled,
    };
    const code = await runCli(["cbc", "--mock-provider", canned, "--out-dir", "/o"], io);
    expect(code).toBe(1);
    expect(out.join("\n")).not.toContain("AWAITING HUMAN APPROVAL");
    expect(JSON.parse(written["/o/cbc-repair-session.json"]!).status).toBe("cancelled");
  });
});

describe("10.4 signal policy", () => {
  it("first signal cancels and aborts; the second forces exit 130", () => {
    const ctl = new AbortController();
    const exits: number[] = [];
    const h = makeSignalHandler(ctl, (c) => void exits.push(c));
    expect(h.isCancelled()).toBe(false);
    h.onSignal();
    expect(h.isCancelled()).toBe(true);
    expect(ctl.signal.aborted).toBe(true);
    expect(exits).toEqual([]);
    h.onSignal();
    expect(exits).toEqual([130]);
  });
});

/** Spawns the real script with a mock executable. Never passes --live. */
function spawnCli(exe: string, outDir: string, extra: string[] = []) {
  const child = spawn("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", exe, "--out-dir", outDir, ...extra], { cwd: ROOT });
  let stdout = "";
  child.stdout.on("data", (d) => (stdout += String(d)));
  const exited = new Promise<number | null>((res) => child.on("exit", (code) => res(code)));
  return { child, exited, stdout: () => stdout };
}
async function waitFor(path: string, ms = 20_000): Promise<void> {
  const t0 = Date.now();
  while (!existsSync(path)) {
    if (Date.now() - t0 > ms) throw new Error(`never appeared: ${path}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("10.4 real SIGINT (subprocess)", () => {
  it("SIGINT during a provider call terminates the child promptly: exit 1, session cancelled, recordings dir untouched", async () => {
    const dir = tmp();
    const started = join(dir, "started");
    const pidFile = join(dir, "pid");
    const exe = join(dir, "slow-provider.sh");
    // reads the prompt, then becomes `sleep 60` (same pid) so it cannot finish on its own within the test
    writeFileSync(exe, `#!/bin/sh\necho $$ > '${pidFile}'\ntouch '${started}'\ncat >/dev/null\nexec sleep 60\n`);
    chmodSync(exe, 0o755);
    const outDir = join(dir, "out");

    const { child, exited, stdout } = spawnCli(exe, outDir, ["--record"]);
    await waitFor(started);
    await new Promise((r) => setTimeout(r, 300)); // the script is awaiting the provider
    const sigAt = Date.now();
    child.kill("SIGINT");
    const code = await Promise.race([exited, new Promise<"hung">((r) => setTimeout(() => r("hung"), 15_000))]);
    const elapsed = Date.now() - sigAt;
    if (code === "hung") child.kill("SIGKILL");

    expect(code).toBe(1);
    expect(elapsed).toBeLessThan(5_000); // the provider sleeps 60 s: only an abort can end this quickly
    const session = JSON.parse(readFileSync(join(outDir, "cbc-repair-session.json"), "utf8")) as { status: string; attemptsUsed: number; liveCallCount: number };
    expect(session.status).toBe("cancelled");
    expect(session.attemptsUsed).toBe(1); // the call was made, so it stays counted
    expect(session.liveCallCount).toBe(0); // mock
    // the attempt that reached the provider is recorded as cancelled, with no response text
    expect(readdirSync(outDir).sort()).toEqual(["cbc-repair-session.json", "cbc-repair1.json"]);
    const rec = JSON.parse(readFileSync(join(outDir, "cbc-repair1.json"), "utf8")) as Record<string, unknown>;
    expect(rec.providerError).toBe("cancelled");
    expect(rec).not.toHaveProperty("responseText");
    expect(stdout()).not.toContain("AWAITING HUMAN APPROVAL");
    expect(stdout()).toContain("RESULT: cancelled");
    // the child provider process was killed, not orphaned
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
    expect(alive(pid)).toBe(false);
    // demo/recordings untouched
    expect(snapshotDir(join(ROOT, RECORDINGS_PATH))).toEqual(REC_BASELINE);
  }, 30_000);

  it("SIGTERM is handled the same way", async () => {
    const dir = tmp();
    const started = join(dir, "started");
    const exe = join(dir, "slow-provider.sh");
    writeFileSync(exe, `#!/bin/sh\ntouch '${started}'\ncat >/dev/null\nexec sleep 60\n`);
    chmodSync(exe, 0o755);
    const outDir = join(dir, "out");
    const { child, exited } = spawnCli(exe, outDir);
    await waitFor(started);
    await new Promise((r) => setTimeout(r, 300));
    const sigAt = Date.now();
    child.kill("SIGTERM");
    const code = await Promise.race([exited, new Promise<"hung">((r) => setTimeout(() => r("hung"), 15_000))]);
    if (code === "hung") child.kill("SIGKILL");
    expect(code).toBe(1);
    expect(Date.now() - sigAt).toBeLessThan(5_000);
    expect(JSON.parse(readFileSync(join(outDir, "cbc-repair-session.json"), "utf8")).status).toBe("cancelled");
  }, 30_000);
});

describe("10.4 persistence failure", () => {
  /** Fake fs recording whole-file writes. A failing write leaves partial content in the temp file (to prove cleanup). */
  function fakeFs(failAt?: { n: number; op: "write" | "rename" }) {
    const files = new Map<string, string>();
    let writes = 0;
    let renames = 0;
    const ops: FsOps = {
      mkdir: () => {},
      write: (p, t) => {
        writes++;
        if (failAt?.op === "write" && writes === failAt.n) {
          files.set(p, t.slice(0, Math.floor(t.length / 2)));
          throw new Error("disk full");
        }
        files.set(p, t);
      },
      rename: (a, b) => {
        renames++;
        if (failAt?.op === "rename" && renames === failAt.n) throw new Error("rename denied");
        files.set(b, files.get(a)!);
        files.delete(a);
      },
      unlink: (p) => void files.delete(p),
    };
    return { ops, files };
  }

  function runWith(canned: unknown[], args: string[], fs: ReturnType<typeof fakeFs>) {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify(canned));
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIo = {
      env: {},
      log: (l) => out.push(l),
      error: (l) => err.push(l),
      checkClaude: () => false,
      readText: (p) => readFileSync(p, "utf8"),
      writeFile: (p, t) => atomicWriteFile(p, t, fs.ops),
      now: () => NOW,
      isCancelled: () => false,
    };
    return runCli(["cbc", "--mock-provider", f, "--record", "--out-dir", "/o", ...args], io).then((code) => ({ code, out, err }));
  }

  // 3 failing attempts then exhausted: files are repair1, repair2, repair3, session (4 files)
  const exhaustedCanned = [{ error: "e1" }, { text: "not json" }, { error: "e3" }]; // differing failures: exhausts instead of stalling
  const targets = ["/o/cbc-repair1.json", "/o/cbc-repair2.json", "/o/cbc-repair3.json", "/o/cbc-repair-session.json"];

  for (const op of ["write", "rename"] as const) {
    it.each([1, 2, 3, 4])(`${op} failure on file %i: exit 1, failing path named, earlier files complete valid JSON, no .tmp left`, async (n) => {
      const fs = fakeFs({ n, op });
      const r = await runWith(exhaustedCanned, [], fs);
      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toContain(`failed writing ${targets[n - 1]}`);
      expect([...fs.files.keys()].filter((k) => k.includes(".tmp"))).toEqual([]);
      for (let i = 0; i < n - 1; i++) expect(() => JSON.parse(fs.files.get(targets[i]!)!)).not.toThrow();
      expect(fs.files.has(targets[n - 1]!)).toBe(false); // the failed target never exists, not even partially
      expect(r.out.join("\n")).not.toContain("Output written");
    });
  }

  it("a passing session whose session file cannot be written never exits 0", async () => {
    const fs = fakeFs({ n: 2, op: "write" }); // file 1 = repair1.json, file 2 = session
    const r = await runWith([{ text: GOOD }], [], fs);
    expect(r.code).toBe(1);
    expect(r.out.join("\n")).not.toContain("RESULT: gate passed");
    expect(r.err.join("\n")).toContain("cbc-repair-session.json");
  });

  it("real filesystem: an unwritable out-dir (parent is a regular file) exits 1 naming the path", async () => {
    const dir = tmp();
    const blocker = join(dir, "blocker");
    writeFileSync(blocker, "x");
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify([{ text: GOOD }]));
    const err: string[] = [];
    const io: CliIo = {
      env: {},
      log: () => {},
      error: (l) => err.push(l),
      checkClaude: () => false,
      readText: (p) => readFileSync(p, "utf8"),
      writeFile: (p, t) => atomicWriteFile(p, t),
      now: () => NOW,
      isCancelled: () => false,
    };
    const code = await runCli(["cbc", "--mock-provider", f, "--out-dir", join(blocker, "sub")], io);
    expect(code).toBe(1);
    expect(err.join("\n")).toContain(join(blocker, "sub", "cbc-repair-session.json"));
    expect(readdirSync(dir).sort()).toEqual(["blocker", "canned.json"]);
  });

  it("--record with --mock-provider and no --out-dir writes nothing and exits 2", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify([{ text: GOOD }]));
    const writes: string[] = [];
    const err: string[] = [];
    const io: CliIo = {
      env: {},
      log: () => {},
      error: (l) => err.push(l),
      checkClaude: () => false,
      readText: (p) => readFileSync(p, "utf8"),
      writeFile: (p) => void writes.push(p),
      now: () => NOW,
      isCancelled: () => false,
    };
    expect(await runCli(["cbc", "--mock-provider", f, "--record"], io)).toBe(2);
    expect(writes).toEqual([]);
    expect(err.join("\n")).toContain("--out-dir");
    // and as a real subprocess: exit 2, demo/recordings untouched
    const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", f, "--record"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(snapshotDir(join(ROOT, RECORDINGS_PATH))).toEqual(REC_BASELINE);
  });
});
