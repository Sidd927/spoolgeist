/**
 * The engineering hooks' runner and reporter (scripts/hooks). These tests exist because a hook that
 * cannot fail visibly, cannot hang, or cannot say who triggered it is decoration, not evidence.
 * Every run uses a throwaway state dir via SPOOLGEIST_HOOK_STATE_DIR; the repo's own state is never touched.
 */
import { describe, it, expect } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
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

/*
 * Kiro 1.5.x command-hook contract (Claude Code, 3 Dec 2026), read from the installed Kiro bundle and its own
 * session records: the command runs through a shell with cwd = the workspace root, in its own process group; the
 * context JSON is written to stdin and stdin is closed; on timeout (default 60 s) Kiro sends SIGTERM to the whole
 * group, then SIGKILL 2 s later. These tests reproduce that invocation shape. They are SIMULATIONS: they show the
 * runner is compatible with the contract, not that Kiro fired anything (see `evidence.mjs --kiro` for that).
 */
function kiroLikeSpawn(command: string, state: string, payload: object) {
  const p = spawn(command, { cwd: ROOT, shell: true, detached: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, SPOOLGEIST_HOOK_STATE_DIR: state } });
  let out = "";
  p.stdout!.on("data", (d) => (out += d));
  p.stderr!.on("data", (d) => (out += d));
  p.stdin!.end(JSON.stringify(payload));
  return { p, output: () => out };
}
const KIRO_BASE = { session_id: "sess_00000000-test", cwd: "/workspace/root" };

describe("runner: Kiro-shaped invocations (simulated)", () => {
  it("PostFileSave: records hook-stdin, the event label, key names and a session hash; never the file path", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const { p } = kiroLikeSpawn(`node ${RUNNER} save node -e 0`, st, { ...KIRO_BASE, hook_event_name: "PostFileSave", file_path: "/secret/dir/packages/core/src/x.ts" });
    expect(await new Promise((r) => p.on("close", r))).toBe(0);
    const raw = readFileSync(join(st, "save.json"), "utf8");
    const s = JSON.parse(raw);
    expect(s).toMatchObject({ via: "hook-stdin", passed: true, summary: "passed" });
    expect(s.hookContext.keys).toEqual(["cwd", "file_path", "hook_event_name", "session_id"]);
    expect(s.hookContext.labels).toEqual({ hook_event_name: "PostFileSave" });
    expect(s.hookContext.sessionRef).toMatch(/^[0-9a-f]{12}$/);
    expect(raw).not.toContain("/secret/dir");
    expect(raw).not.toContain("sess_00000000-test");
    expect(raw).not.toContain("/workspace/root");
  });
  it("UserPromptSubmit: the reporter never reads stdin, so the prompt is not read or stored; it still exits 0", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    run(RUNNER, ["bad", "node", "-e", "console.error('DETAIL-XYZ'); process.exit(1)"], st);
    const { p, output } = kiroLikeSpawn(`node ${REPORT}`, st, { ...KIRO_BASE, hook_event_name: "UserPromptSubmit", prompt: "PRIVATE-PROMPT-TEXT" });
    expect(await new Promise((r) => p.on("close", r))).toBe(0);
    expect(output()).toContain("HOOK CHECK FAILED: bad");
    expect(output()).toContain("DETAIL-XYZ");
    expect(output()).not.toContain("PRIVATE-PROMPT-TEXT");
    for (const f of readdirSync(st)) expect(readFileSync(join(st, f), "utf8")).not.toContain("PRIVATE-PROMPT-TEXT");
  });
  it("PostTaskExec: records the event label; task and spec names are key names only", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const { p } = kiroLikeSpawn(`node ${RUNNER} task node -e 0`, st, { ...KIRO_BASE, hook_event_name: "PostTaskExec", spec_name: "secret-spec", task_name: "secret task", task_success: true });
    expect(await new Promise((r) => p.on("close", r))).toBe(0);
    const raw = readFileSync(join(st, "task.json"), "utf8");
    expect(JSON.parse(raw).hookContext.keys).toEqual(["cwd", "hook_event_name", "session_id", "spec_name", "task_name", "task_success"]);
    expect(raw).not.toContain("secret task");
    expect(raw).not.toContain("secret-spec");
  });
  it("a failing check fired by a hook: non-zero exit, FAILED status with the detail, reported on the next prompt", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const { p } = kiroLikeSpawn(`node ${RUNNER} core node -e "console.error('ASSERTION-BROKE'); process.exit(1)"`, st, { ...KIRO_BASE, hook_event_name: "PostFileSave", file_path: "/x.ts" });
    expect(await new Promise((r) => p.on("close", r))).toBe(1);
    expect(status(st, "core")).toMatchObject({ passed: false, summary: "FAILED", exitCode: 1, via: "hook-stdin" });
    expect(run(REPORT, [], st).stdout).toContain("ASSERTION-BROKE");
  });
  it("writes a RUNNING status before the command starts, so a run in progress is never mistaken for a pass", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const { p } = kiroLikeSpawn(`node ${RUNNER} slow node -e "setTimeout(() => {}, 3000)"`, st, { ...KIRO_BASE, hook_event_name: "PostFileSave" });
    let seen: { summary?: string; passed?: boolean } | null = null;
    for (let i = 0; i < 40 && !seen; i++) {
      await new Promise((r) => setTimeout(r, 50));
      try { seen = status(st, "slow"); } catch { /* not yet written */ }
    }
    expect(seen).toMatchObject({ summary: "RUNNING", passed: false });
    expect(run(REPORT, [], st).stdout).toContain("still running: slow");
    await new Promise((r) => p.on("close", r));
    expect(status(st, "slow").summary).toBe("passed");
  }, 10000);
  it("a Kiro-style timeout (SIGTERM to the whole process group) is recorded as INTERRUPTED, never as passed", async () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const { p } = kiroLikeSpawn(`node ${RUNNER} hung node -e "setTimeout(() => {}, 30000)"`, st, { ...KIRO_BASE, hook_event_name: "PostFileSave" });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50));
      try { if (status(st, "hung").summary === "RUNNING") break; } catch { /* not yet */ }
    }
    process.kill(-p.pid!, "SIGTERM");
    await new Promise((r) => p.on("close", r));
    const s = status(st, "hung");
    expect(s).toMatchObject({ passed: false, summary: "INTERRUPTED", signal: "SIGTERM", via: "hook-stdin" });
    const rep = run(REPORT, [], st).stdout;
    expect(rep).toContain("HOOK CHECK INTERRUPTED: hung");
    expect(rep).not.toContain("passed (hung");
  }, 15000);
  it("a run killed outright (no chance to record) stays RUNNING and is reported as INCOMPLETE once stale", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    writeFileSync(join(st, "killed.json"), JSON.stringify({ check: "killed", ranAt: "2026-01-01T00:00:00.000Z", summary: "RUNNING", passed: false, command: "x" }));
    const rep = run(REPORT, [], st).stdout;
    expect(rep).toContain("HOOK CHECK INCOMPLETE: killed");
    expect(rep).not.toMatch(/check\(s\) passed/);
  });
  it("a check name cannot escape the state directory", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    expect(run(RUNNER, ["../escape", "node", "-e", "0"], st).status).toBe(64);
    expect(readdirSync(st)).toEqual([]);
  });
  it("the runner cannot loop: its writes go only to the state dir, which no hook matcher covers", () => {
    const matchers = readdirSync(join(ROOT, ".kiro/hooks")).filter((f) => f.endsWith(".json"))
      .flatMap((f) => (JSON.parse(readFileSync(join(ROOT, ".kiro/hooks", f), "utf8")).hooks as { matcher?: string }[]).map((h) => h.matcher))
      .filter((m): m is string => !!m);
    expect(matchers.length).toBeGreaterThan(0);
    for (const m of matchers) {
      expect(new RegExp(m).test(join(ROOT, ".kiro/hooks/state/core-safety.json"))).toBe(false);
      expect(new RegExp(m).test(join(ROOT, ".kiro/hooks/state/core-safety.json.123.tmp"))).toBe(false);
    }
  });
  it("every hook's timeout covers its command (the measured release check takes about 8 s)", () => {
    const hooks = readdirSync(join(ROOT, ".kiro/hooks")).filter((f) => f.endsWith(".json"))
      .flatMap((f) => JSON.parse(readFileSync(join(ROOT, ".kiro/hooks", f), "utf8")).hooks as { trigger: string; timeout?: number; action: { command: string } }[]);
    expect(hooks.map((h) => h.trigger).sort()).toEqual(["PostFileSave", "PostFileSave", "PostTaskExec", "UserPromptSubmit"]);
    for (const h of hooks) expect(typeof h.timeout).toBe("number");
    expect(hooks.find((h) => h.action.command.includes("release-check"))!.timeout).toBeGreaterThanOrEqual(120);
  });
});

describe("evidence --kiro: Kiro's own session records (fixture store)", () => {
  it("lists only this repo's hook executions, with the preceding agent write; never transcript text", () => {
    const st = mkdtempSync(join(tmpdir(), "hook-"));
    const kiro = mkdtempSync(join(tmpdir(), "kiro-"));
    const sess = join(kiro, "sessions", "ws123", "sess_fixture-1");
    mkdirSync(sess, { recursive: true });
    const hookId = join(ROOT, ".kiro/hooks/core-safety-regression.json") + "#hook-0";
    const rows = [
      { timestamp: "2026-12-02T04:46:20.000Z", payload: { type: "user", content: "PRIVATE-USER-PROMPT" } },
      { timestamp: "2026-12-02T04:46:29.045Z", payload: { type: "tool_call", toolName: "fs_write", args: { path: "packages/core/src/a.ts", content: "PRIVATE-FILE-CONTENT" } } },
      { timestamp: "2026-12-02T04:46:30.416Z", payload: { type: "ContextualHookInvoked", hookId, name: "Core safety regression check", hookActionType: "runCommand", status: "completed" } },
      { timestamp: "2026-12-02T04:47:00.000Z", payload: { type: "ContextualHookInvoked", hookId: "/elsewhere/.kiro/hooks/other.json#hook-0", name: "Other repo", hookActionType: "runCommand", status: "completed" } },
    ];
    writeFileSync(join(sess, "messages.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const r = spawnSync("node", [EVIDENCE, "--kiro"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, SPOOLGEIST_HOOK_STATE_DIR: st, SPOOLGEIST_KIRO_HOME: kiro } });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("1 hook execution record(s)");
    expect(r.stdout).toMatch(/core-safety-regression\.json: 1 execution/);
    expect(r.stdout).toContain("after agent write: fs_write packages/core/src/a.ts");
    expect(r.stdout).toContain("frontend-honesty-guard.json: no execution recorded by Kiro");
    expect(r.stdout).not.toContain("PRIVATE-USER-PROMPT");
    expect(r.stdout).not.toContain("PRIVATE-FILE-CONTENT");
    expect(r.stdout).not.toContain("Other repo");
    expect(r.stdout).not.toContain("sess_fixture-1");
  });
});
