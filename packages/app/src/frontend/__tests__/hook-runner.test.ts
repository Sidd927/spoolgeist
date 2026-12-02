/**
 * The engineering hooks' runner and reporter (scripts/hooks). These tests exist because a hook that
 * cannot fail visibly, cannot hang, or cannot say who triggered it is decoration, not evidence.
 * Every run uses a throwaway state dir via SPOOLGEIST_HOOK_STATE_DIR; the repo's own state is never touched.
 */
import { describe, it, expect } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const RUNNER = "scripts/hooks/runner.mjs";
const REPORT = "scripts/hooks/report.mjs";
const EVIDENCE = "scripts/hooks/evidence.mjs";

function run(script: string, args: string[], state: string, input?: string) {
  return spawnSync("node", [script, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, SPOOLGEIST_HOOK_STATE_DIR: state },
    ...(input !== undefined ? { input } : { stdio: ["ignore", "pipe", "pipe"] }),
  });
}
const status = (state: string, name: string) => JSON.parse(readFileSync(join(state, `${name}.json`), "utf8"));

describe("runner: result and exit code", () => {
  it("a passing command exits 0 and records passed", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const r = run(RUNNER, ["ok", "node", "-e", "process.exit(0)"], st);
    expect(r.status).toBe(0);
    expect(status(st, "ok")).toMatchObject({ check: "ok", passed: true, exitCode: 0, summary: "passed" });
  });
  it("a failing command makes the hook FAIL (non-zero exit), records the tail, never reports passed", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const r = run(RUNNER, ["bad", "node", "-e", "console.error('SAFETY TEST BROKE'); process.exit(3)"], st);
    expect(r.status).toBe(3);
    expect(r.stderr).toContain("FAILED");
    const s = status(st, "bad");
    expect(s.passed).toBe(false);
    expect(s.exitCode).toBe(3);
    expect(s.tail).toContain("SAFETY TEST BROKE");
  });
  it("a command that cannot start is a failure, not a pass", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const r = run(RUNNER, ["missing", "definitely-not-a-real-binary-xyz"], st);
    expect(r.status).not.toBe(0);
    expect(status(st, "missing").passed).toBe(false);
  });
  it("missing arguments exit 64 and write nothing", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    expect(run(RUNNER, [], st).status).toBe(64);
    expect(readdirSync(st)).toEqual([]);
  });
});

describe("runner: provenance of a run (IDE-fired vs by hand)", () => {
  it("no stdin context → via=direct, hookContext null", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["d", "node", "-e", "0"], st);
    expect(status(st, "d")).toMatchObject({ via: "direct", hookContext: null });
  });
  it("JSON stdin → via=hook-stdin with KEY NAMES and event labels only; values never stored", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["h", "node", "-e", "0"], st, JSON.stringify({ hook_event_name: "PostFileSave", file_path: "/very/secret/path.ts", prompt: "TOP-SECRET-PROMPT" }));
    const raw = readFileSync(join(st, "h.json"), "utf8");
    const s = JSON.parse(raw);
    expect(s.via).toBe("hook-stdin");
    expect(s.hookContext.keys).toEqual(["file_path", "hook_event_name", "prompt"]);
    expect(s.hookContext.labels).toEqual({ hook_event_name: "PostFileSave" });
    expect(raw).not.toContain("TOP-SECRET-PROMPT");
    expect(raw).not.toContain("/very/secret/path.ts");
  });
  it("garbage or non-object stdin → via=stdin-unparseable (never mistaken for a clean IDE context)", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["g", "node", "-e", "0"], st, "not json {{{");
    expect(status(st, "g").via).toBe("stdin-unparseable");
    run(RUNNER, ["a", "node", "-e", "0"], st, "[1,2,3]");
    expect(status(st, "a").via).toBe("stdin-unparseable");
  });
  it("a stdin that never closes cannot hang the runner (bounded read)", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const t0 = Date.now();
    const code = await new Promise<number | null>((resolve) => {
      const p = spawn("node", [RUNNER, "hang", "node", "-e", "0"], { cwd: ROOT, env: { ...process.env, SPOOLGEIST_HOOK_STATE_DIR: st }, stdio: ["pipe", "ignore", "ignore"] });
      p.on("close", resolve); // stdin deliberately left open
      setTimeout(() => p.kill("SIGKILL"), 8000);
    });
    expect(code).toBe(0);
    expect(Date.now() - t0).toBeLessThan(6000);
    expect(status(st, "hang").via).toBe("direct");
  }, 15000);
});

describe("reporter and evidence", () => {
  it("reports a FAILED check with its output, and says nothing alarming when all pass", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["good", "node", "-e", "0"], st);
    const ok = run(REPORT, [], st).stdout;
    expect(ok).toContain("1 check(s) passed");
    expect(ok).not.toContain("FAILED");
    run(RUNNER, ["bad", "node", "-e", "console.error('BOOM-DETAIL'); process.exit(1)"], st);
    const out = run(REPORT, [], st).stdout;
    expect(out).toContain("HOOK CHECK FAILED: bad");
    expect(out).toContain("BOOM-DETAIL");
    expect(run(REPORT, [], st).status).toBe(0); // a report, never a gate
  });
  it("a check that later passes clears its failure", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["c", "node", "-e", "process.exit(1)"], st);
    expect(run(REPORT, [], st).stdout).toContain("HOOK CHECK FAILED: c");
    run(RUNNER, ["c", "node", "-e", "0"], st);
    expect(run(REPORT, [], st).stdout).not.toContain("FAILED");
  });
  it("evidence distinguishes hook-fired from direct runs", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["byhand", "node", "-e", "0"], st);
    run(RUNNER, ["byide", "node", "-e", "0"], st, JSON.stringify({ hook_event_name: "PostFileSave" }));
    const out = run(EVIDENCE, [], st).stdout;
    expect(out).toMatch(/byhand .*via=direct/);
    expect(out).toMatch(/byide .*via=hook-stdin/);
  });
});
