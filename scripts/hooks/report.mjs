/**
 * Pending-failure reporter (Kiro, Kiroween 2026).
 *
 * Runs as a UserPromptSubmit hook: reads every check status file under
 * .kiro/hooks/state/ and prints a summary of FAILED checks (stdout is
 * forwarded for UserPromptSubmit, so the agent sees it before acting).
 * Passing checks are summarized in one line. Exits 0 always — this is a
 * report, not a gate.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const stateDir = process.env.SPOOLGEIST_HOOK_STATE_DIR || path.join(root, ".kiro", "hooks", "state");

if (!existsSync(stateDir)) process.exit(0);
const failed = [];
const passed = [];
for (const f of readdirSync(stateDir).filter((f) => f.endsWith(".json"))) {
  try {
    const s = JSON.parse(readFileSync(path.join(stateDir, f), "utf8"));
    (s.passed ? passed : failed).push(s);
  } catch { /* unreadable status file: ignore */ }
}
if (passed.length) console.log(`Hooks: ${passed.length} check(s) passed (${passed.map((s) => s.check).join(", ")}).`);
for (const s of failed) {
  console.log(`\n⚠ HOOK CHECK FAILED: ${s.check} (exit ${s.exitCode}, ran ${s.ranAt})`);
  console.log(`  command: ${s.command}`);
  console.log(s.tail.split("\n").map((l) => "  " + l).join("\n"));
  console.log("  Fix the failure above before continuing; do not weaken the test.");
}
process.exit(0);
