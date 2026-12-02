/**
 * What the human reviewer actually sees (release hardening, item 2).
 *
 * A gate-passing repair must not be presentable as simply "good". These tests run the REAL CLI as a subprocess
 * (mock provider replaying recorded responses, output to a temp dir) and assert on the reviewer-facing text:
 * warnings are listed, the final RESULT line states the warning count, and nothing says approved or trusted.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const REC = (n: string) => JSON.parse(readFileSync(join(ROOT, "packages/app/src/frontend/demo/recordings", n), "utf8")) as { responseText: string };

function replay(responseText: string) {
  const dir = mkdtempSync(join(tmpdir(), "vis-"));
  const canned = join(dir, "canned.json");
  writeFileSync(canned, JSON.stringify([{ text: responseText }]));
  const r = spawnSync("node", ["scripts/repair-draft.ts", "cbc", "--mock-provider", canned, "--out-dir", join(dir, "out")], { cwd: ROOT, encoding: "utf8" });
  const lines = r.stdout.split("\n");
  return { status: r.status, out: r.stdout, result: lines.find((l) => l.startsWith("RESULT:")) ?? "" };
}

describe("the real live repair (broadened value patterns)", () => {
  const r = replay(REC("cbc-repair1.json").responseText);
  it("passes the gate and exits 0 (a draft awaiting a human, not an error)", () => {
    expect(r.status).toBe(0);
    expect(r.out).toContain("AWAITING HUMAN APPROVAL");
  });
  it("lists a warning for each of the four broadened patterns, with the offending tokens", () => {
    const warns = r.out.split("\n").filter((l) => l.includes("now accepts value text the old pattern rejected"));
    expect(warns.length).toBe(4);
    for (const w of warns) expect(w).toContain('"1.2.3"');
  });
  it("the final RESULT line states the warning count and tells the reviewer to read them", () => {
    expect(r.result).toContain("WITH 4 CHANGE WARNING(S)");
    expect(r.result).toContain("Read the warnings above before approving");
    expect(r.result).toContain("AWAITING HUMAN APPROVAL");
    expect(r.result).toContain("Nothing was approved or activated");
  });
  it("never calls the repaired rule trusted, verified, safe or approved as a state", () => {
    expect(r.result).not.toMatch(/\b(trusted|verified|safe)\b/i);
    const summary = r.out.split("\n").filter((l) => !l.startsWith("The gate is necessary")).join("\n");
    expect(summary).not.toMatch(/\b(is|are|was|been) (trusted|verified|safe)\b/i);
  });
});

describe("a repair with no warnings still does not claim safety", () => {
  // The shipped (narrow, correct) CBC rule repairs the loosened footer and changes nothing broader.
  const r = replay(REC("cbc-attempt1.json").responseText);
  it("exits 0 with zero warnings", () => {
    expect(r.status).toBe(0);
    expect(r.out).not.toContain("now accepts value text");
  });
  it("the RESULT line says no warnings were raised AND that this does not mean the change is safe", () => {
    expect(r.result).toContain("No change warnings were raised");
    expect(r.result).toContain("does not mean the change is safe");
    expect(r.result).toContain("AWAITING HUMAN APPROVAL");
    expect(r.result).not.toContain("CHANGE WARNING(S)");
  });
});

describe("npm run repair:demo (one-command replay of the recorded live repair)", () => {
  it("replays through the real CLI with no model call, shows the warnings, and writes nothing into the repository", () => {
    const before = spawnSync("git", ["status", "--short"], { cwd: ROOT, encoding: "utf8" }).stdout;
    const r = spawnSync("node", ["scripts/repair-demo.mjs"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("REPLAY of a recorded live repair");
    expect(r.stdout).toContain("The model is NOT called now");
    expect(r.stdout).toContain("Live AI calls in this session: 0");
    expect(r.stdout).toContain("WITH 4 CHANGE WARNING(S)");
    expect(r.stdout).not.toMatch(/Live provider run/);
    expect(spawnSync("git", ["status", "--short"], { cwd: ROOT, encoding: "utf8" }).stdout).toBe(before);
  });
});
