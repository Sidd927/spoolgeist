/**
 * Tests for the repair CLI layer (ai-repair-loop task 9.2). No real model is ever called.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  atomicWriteFile,
  createClaudeProvider,
  createMockProvider,
  defaultCliIo,
  parseCliArgs,
  runCli,
  type CliIo,
  type FsOps,
} from "../../../../../scripts/repair-draft.ts";
import { RECORDINGS } from "../demo/recordings.js";
import { snapshotDir } from "./repair-integration.helpers.js";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
// Content baseline of the shipped recordings dir, taken at module load: any subprocess test below that
// wrote into it would change this snapshot (independent of git / working-tree state).
const REC_ABS = join(ROOT, "packages/app/src/frontend/demo/recordings");
const REC_BASELINE = snapshotDir(REC_ABS);
const GOOD = RECORDINGS.cbc.responseText;

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "repair-cli-"));
}

function makeIo(over: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const written: Record<string, string> = {};
  const io: CliIo = {
    env: {},
    log: (l) => out.push(l),
    error: (l) => err.push(l),
    checkClaude: () => true,
    readText: (p) => readFileSync(p, "utf8"),
    writeFile: (p, t) => {
      written[p] = t;
    },
    now: () => "2026-11-29T00:00:00.000Z",
    isCancelled: () => false,
    ...over,
  };
  return { io, out, err, written };
}

describe("parseCliArgs", () => {
  it("accepts valid combinations", () => {
    expect(parseCliArgs(["cbc", "--live"])).toEqual({ ok: true, args: { layout: "cbc", live: true, record: false } });
    const r = parseCliArgs(["bmp", "--from-recording", "f.json", "--max-attempts", "4", "--mock-provider", "m.json", "--record", "--out-dir", "o"]);
    expect(r).toEqual({
      ok: true,
      args: { layout: "bmp", live: false, record: true, fromRecording: "f.json", maxAttempts: 4, mockProvider: "m.json", outDir: "o" },
    });
  });
  it.each([
    [[], "missing"],
    [["nope"], "unknown layout"],
    [["cbc", "bmp"], "extra argument"],
    [["cbc", "--wat"], "unknown flag"],
    [["cbc", "-x"], "unknown flag"],
    [["cbc", "--max-attempts"], "requires a value"],
    [["cbc", "--out-dir", "--record"], "requires a value"],
    [["cbc", "--max-attempts", "abc"], "integer"],
    [["cbc", "--max-attempts", "2.5"], "integer"],
    [["cbc", "--max-attempts", "-1"], "requires a value|integer"],
    [["cbc", "--record", "--record"], "duplicate"],
    [["__proto__"], "unknown layout"],
  ])("rejects %j", (argv, msg) => {
    const r = parseCliArgs(argv);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(new RegExp(msg));
  });
  it("passes out-of-range integers through for core to reject", () => {
    expect(parseCliArgs(["cbc", "--live", "--max-attempts", "0"]).ok).toBe(true);
    expect(parseCliArgs(["cbc", "--live", "--max-attempts", "9"]).ok).toBe(true);
  });
});

describe("explicit provider choice (a real model call is never the default)", () => {
  it.each([
    [["cbc"], "choose a provider explicitly"],
    [["cbc", "--record"], "choose a provider explicitly"],
    [["cbc", "--max-attempts", "2", "--out-dir", "o"], "choose a provider explicitly"],
    [["cbc", "--live", "--mock-provider", "m.json"], "mutually exclusive"],
    [["cbc", "--live", "--live"], "duplicate"],
  ])("parseCliArgs rejects %j", (argv, msg) => {
    const r = parseCliArgs(argv);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(new RegExp(msg));
  });

  it("runCli with no provider flag exits 2 and never builds, checks, or calls a provider", async () => {
    let touched = 0;
    const { io, written } = makeIo({
      checkClaude: () => {
        touched++;
        return true;
      },
      makeLiveProvider: () => {
        touched++;
        return () => ({ ok: true, text: "x" });
      },
      makeMockProvider: () => {
        touched++;
        return () => ({ ok: true, text: "x" });
      },
    });
    for (const argv of [["cbc"], ["cbc", "--record"], ["cbc", "--record", "--out-dir", "/o"]]) {
      expect(await runCli(argv, io)).toBe(2);
    }
    expect(touched).toBe(0);
    expect(Object.keys(written)).toEqual([]);
  });

  it("--live is the only way to reach the live provider; --mock-provider never does", async () => {
    let liveBuilt = 0;
    const { io } = makeIo({
      makeLiveProvider: () => {
        liveBuilt++;
        return () => ({ ok: true, text: GOOD });
      },
      makeMockProvider: () => () => ({ ok: true, text: GOOD }),
    });
    await runCli(["cbc", "--mock-provider", "m.json", "--out-dir", "/o"], io);
    expect(liveBuilt).toBe(0);
    await runCli(["cbc", "--live", "--out-dir", "/o"], io);
    expect(liveBuilt).toBe(1);
  });
});

describe("runCli", () => {
  it("refuses to start any session when claude is unavailable (exit 2, nothing written, provider never built)", async () => {
    let built = false;
    const { io, err, written } = makeIo({
      checkClaude: () => false,
      makeLiveProvider: () => {
        built = true;
        return () => ({ ok: false, errorText: "should never be called" });
      },
    });
    const code = await runCli(["cbc", "--live", "--record"], io);
    expect(code).toBe(2);
    expect(built).toBe(false);
    expect(Object.keys(written)).toEqual([]);
    expect(err.join("\n")).toContain("live provider unavailable");
    expect(err.join("\n")).toContain("--mock-provider");
  });

  it("uses REPAIR_MODEL for the live provider and records live:true", async () => {
    let model = "";
    const { io, written } = makeIo({
      env: { REPAIR_MODEL: "my-model" },
      makeLiveProvider: (m) => {
        model = m;
        return () => ({ ok: true, text: GOOD });
      },
    });
    const code = await runCli(["cbc", "--live", "--record", "--out-dir", "/o"], io);
    expect(code).toBe(0);
    expect(model).toBe("my-model");
    const rec = JSON.parse(written["/o/cbc-repair1.json"]!);
    expect(rec.aiModel).toBe("my-model");
    expect(rec.via).toBe("live provider");
    expect(JSON.parse(written["/o/cbc-repair-session.json"]!).liveCallCount).toBe(1);
  });

  it("replays canned JSON, labels the run replayed, and awaits human approval on pass", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify([{ error: "boom" }, { text: GOOD }]));
    const { io, out, written } = makeIo({ checkClaude: () => false }); // mock needs no claude
    const code = await runCli(["cbc", "--mock-provider", f, "--out-dir", "/o", "--record"], io);
    expect(code).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("AWAITING HUMAN APPROVAL");
    expect(text).toContain("Nothing was approved");
    expect(text).toContain("Replayed run");
    const session = JSON.parse(written["/o/cbc-repair-session.json"]!);
    expect(session.liveCallCount).toBe(0);
    expect(session.status).toBe("gate-passed");
    expect(JSON.stringify(written)).not.toMatch(/"live":\s*true/);
    expect(Object.keys(written).sort()).toEqual(["/o/cbc-repair-session.json", "/o/cbc-repair1.json", "/o/cbc-repair2.json"]);
  });

  it("exhausted canned responses are a provider failure and exit 1", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, "[]");
    const { io } = makeIo();
    expect(await runCli(["cbc", "--mock-provider", f, "--max-attempts", "2"], io)).toBe(1);
  });

  it("writes nothing without --out-dir/--record", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify([{ text: GOOD }]));
    const { io, written } = makeIo();
    expect(await runCli(["cbc", "--mock-provider", f], io)).toBe(0);
    expect(written).toEqual({});
  });

  it("rejects --record + --mock-provider without --out-dir, and non-cbc without --from-recording", async () => {
    expect(await runCli(["cbc", "--mock-provider", "x.json", "--record"], makeIo().io)).toBe(2);
    expect(await runCli(["bmp", "--mock-provider", "x.json"], makeIo().io)).toBe(2);
  });

  it("surfaces core's max-attempts rejection as exit 2", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, "[]");
    const { io, err } = makeIo();
    expect(await runCli(["cbc", "--mock-provider", f, "--max-attempts", "9"], io)).toBe(2);
    expect(err.join("\n")).toMatch(/max/i);
  });

  it("a cancelled run exits 1", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify([{ text: GOOD }]));
    const { io } = makeIo({ isCancelled: () => true });
    expect(await runCli(["cbc", "--mock-provider", f], io)).toBe(1);
  });

  it("a write failure names the file and exits 1", async () => {
    const dir = tmp();
    const f = join(dir, "canned.json");
    writeFileSync(f, JSON.stringify([{ text: GOOD }]));
    const { io, err } = makeIo({
      writeFile: () => {
        throw new Error("disk full");
      },
    });
    expect(await runCli(["cbc", "--mock-provider", f, "--out-dir", "/o"], io)).toBe(1);
    expect(err.join("\n")).toContain("/o/cbc-repair-session.json");
  });
});

describe("providers", () => {
  it("claude provider uses an argument array, no shell, and maps failures without echoing the prompt", async () => {
    const calls: { file: string; args: string[]; opts: Record<string, unknown> }[] = [];
    const ok = createClaudeProvider("m", (file, args, opts) => {
      calls.push({ file, args, opts });
      return JSON.stringify({ result: "hello" });
    });
    expect(await ok("SECRET PROMPT")).toEqual({ ok: true, text: "hello" });
    expect(calls[0]!.file).toBe("claude");
    expect(calls[0]!.args).toEqual(["-p", "--model", "m", "--output-format", "json", "--tools", ""]);
    expect(calls[0]!.opts).toMatchObject({ input: "SECRET PROMPT", encoding: "utf8", maxBuffer: 10 * 1024 * 1024, timeout: 180000 });
    expect(calls[0]!.opts).not.toHaveProperty("shell");
    expect(calls[0]!.opts).not.toHaveProperty("env");
    for (const out of ['{"is_error":true,"result":"x"}', '{"result":""}', '{"result":5}', "not json", "null"]) {
      const r = await createClaudeProvider("m", () => out)("SECRET PROMPT");
      expect(r.ok).toBe(false);
    }
    const thrown = await createClaudeProvider("m", () => {
      throw Object.assign(new Error("Command failed: claude SECRET PROMPT"), { status: 3 });
    })("SECRET PROMPT");
    expect(thrown).toEqual({ ok: false, errorText: "provider exit status 3" });
    const timeout = await createClaudeProvider("m", () => {
      throw Object.assign(new Error("x"), { code: "ETIMEDOUT" });
    })("p");
    expect(timeout).toEqual({ ok: false, errorText: "provider timed out" });
  });

  it("mock executable provider pipes the prompt on stdin and maps non-zero exit to failure", async () => {
    const okP = createMockProvider("/bin/x", undefined, (file, args, opts) => {
      expect(args).toEqual([]);
      expect(opts.input).toBe("P");
      return "out";
    });
    expect(await okP("P")).toEqual({ ok: true, text: "out" });
    const bad = createMockProvider("/bin/x", undefined, () => {
      throw Object.assign(new Error("x"), { status: 1 });
    });
    expect((await bad("P")).ok).toBe(false);
  });

  it("canned JSON entries are validated", async () => {
    expect(() => createMockProvider("a.json", () => '{"a":1}')).toThrow();
    expect(() => createMockProvider("a.json", () => '[{"text":"a","error":"b"}]')).toThrow();
    expect(await createMockProvider("a.json", () => '[{"error":"e"}]')("p")).toEqual({ ok: false, errorText: "e" });
  });
});

describe("atomicWriteFile", () => {
  function fakeFs(failOn?: "write" | "rename") {
    const files = new Map<string, string>();
    const ops: FsOps = {
      mkdir: () => {},
      write: (p, t) => {
        if (failOn === "write") throw new Error("write failed");
        files.set(p, t);
      },
      rename: (a, b) => {
        if (failOn === "rename") throw new Error("rename failed");
        files.set(b, files.get(a)!);
        files.delete(a);
      },
      unlink: (p) => void files.delete(p),
    };
    return { files, ops };
  }
  it("leaves only the final file on success", () => {
    const { files, ops } = fakeFs();
    atomicWriteFile("/d/a.json", "new", ops);
    expect([...files.keys()]).toEqual(["/d/a.json"]);
  });
  it.each(["write", "rename"] as const)("on %s failure keeps the prior file intact and removes the temp", (mode) => {
    const { files, ops } = fakeFs(mode);
    files.set("/d/a.json", "old");
    expect(() => atomicWriteFile("/d/a.json", "new", ops)).toThrow();
    expect([...files.entries()]).toEqual([["/d/a.json", "old"]]);
  });
  it("really writes via the filesystem without leaving temp files", () => {
    const dir = tmp();
    atomicWriteFile(join(dir, "sub", "a.json"), "x");
    expect(readdirSync(join(dir, "sub"))).toEqual(["a.json"]);
  });
});

describe("real subprocess end-to-end (mock provider)", () => {
  it("passes the gate with the shipped good rule, awaits approval, writes only to --out-dir", () => {
    const dir = tmp();
    const canned = join(dir, "canned.json");
    writeFileSync(canned, JSON.stringify([{ text: GOOD }]));
    const outDir = join(dir, "out");
    const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", canned, "--out-dir", outDir], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("AWAITING HUMAN APPROVAL");
    expect(existsSync(join(outDir, "cbc-repair-session.json"))).toBe(true);
    expect(readdirSync(outDir)).toEqual(["cbc-repair-session.json"]);
    expect(snapshotDir(REC_ABS)).toEqual(REC_BASELINE); // demo/recordings byte-for-byte untouched
  });
  it("prints usage and exits 2 with no arguments", () => {
    const r = spawnSync("node", ["scripts/repair-draft.ts"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Usage:");
  });
});

void defaultCliIo; // exported wiring; exercised by the subprocess tests
