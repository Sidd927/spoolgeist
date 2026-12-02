/**
 * Shared hook runner for Spoolgeist's engineering hooks (Kiro, Kiroween 2026).
 *
 * Usage: node scripts/hooks/runner.mjs <checkName> <command> [args...]
 *
 * Runs the command, captures the tail of its output, and writes a status
 * file to .kiro/hooks/state/<checkName>.json. Exits with the command's
 * exit code, so a failing check fails the hook.
 *
 * Used by the PostFileSave / PostTaskExec hooks; results are surfaced to
 * the agent by scripts/hooks/report.mjs (UserPromptSubmit).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const [name, command, ...args] = process.argv.slice(2);
if (!name || !command) {
  console.error("usage: node runner.mjs <checkName> <command> [args...]");
  process.exit(64);
}

const startedAt = new Date().toISOString();
const res = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
const lines = output.split("\n").filter((l) => l.trim() !== "");
const tail = lines.slice(-25).join("\n");
const status = {
  check: name,
  ranAt: startedAt,
  finishedAt: new Date().toISOString(),
  command: [command, ...args].join(" "),
  passed: res.status === 0,
  exitCode: res.status ?? -1,
  summary: res.status === 0 ? "passed" : "FAILED",
  tail,
};

const stateDir = path.join(root, ".kiro", "hooks", "state");
mkdirSync(stateDir, { recursive: true });
writeFileSync(path.join(stateDir, `${name}.json`), JSON.stringify(status, null, 2) + "\n");

if (res.status !== 0) {
  console.error(`[${name}] FAILED (exit ${res.status})\n${tail}`);
} else {
  console.log(`[${name}] passed`);
}
process.exit(res.status ?? 1);
