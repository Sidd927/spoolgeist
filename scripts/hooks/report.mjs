/**
 * Pending-failure reporter (Kiro, Kiroween 2026).
 *
 * Runs as a UserPromptSubmit hook: reads every check status file under
 * .kiro/hooks/state/ and prints a summary of checks that did not pass. In Kiro
 * 1.5.x a UserPromptSubmit command hook that exits 0 has its stdout injected
 * into the agent's context for that turn (exit 2 would BLOCK the prompt, which
 * this report deliberately never does). Passing checks are summarized in one
 * line. Exits 0 always: this is a report, not a gate. It never reads stdin, so
 * the user's prompt (which Kiro sends on stdin) is never read or stored.
 *
 * A status left at RUNNING (Claude Code, 3 Dec 2026) means the check started
 * but recorded no result: it is still running, or it was killed (for a Kiro
 * hook, typically by the hook timeout). Either way it is reported, never
 * counted as passed.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const stateDir = process.env.SPOOLGEIST_HOOK_STATE_DIR || path.join(root, ".kiro", "hooks", "state");
/** A RUNNING status older than this is reported as incomplete rather than in progress. */
const STALE_RUNNING_MS = 5 * 60 * 1000;

if (!existsSync(stateDir)) process.exit(0);
const failed = [];
const passed = [];
const running = [];
for (const f of readdirSync(stateDir).filter((f) => f.endsWith(".json"))) {
  try {
    const s = JSON.parse(readFileSync(path.join(stateDir, f), "utf8"));
    if (typeof s.check !== "string") continue;
    if (s.summary === "RUNNING") running.push(s);
    else (s.passed === true ? passed : failed).push(s);
  } catch {
    /* unreadable status file: ignore */
  }
}
if (passed.length) console.log(`Hooks: ${passed.length} check(s) passed (${passed.map((s) => s.check).join(", ")}).`);
for (const s of running) {
  const age = Date.now() - Date.parse(s.ranAt);
  if (Number.isFinite(age) && age < STALE_RUNNING_MS) {
    console.log(`\nHook check still running: ${s.check} (started ${s.ranAt}). Its result is not known yet.`);
  } else {
    console.log(`\n⚠ HOOK CHECK INCOMPLETE: ${s.check} (started ${s.ranAt}, no result recorded)`);
    console.log(`  command: ${s.command}`);
    console.log("  It was killed or crashed before finishing (for a Kiro hook, usually the hook timeout). Treat it as NOT passed and re-run it.");
  }
}
for (const s of failed) {
  console.log(`\n⚠ HOOK CHECK ${s.summary === "INTERRUPTED" ? "INTERRUPTED" : "FAILED"}: ${s.check} (exit ${s.exitCode ?? s.signal ?? "?"}, ran ${s.ranAt})`);
  console.log(`  command: ${s.command}`);
  console.log(String(s.tail ?? "").split("\n").map((l) => "  " + l).join("\n"));
  console.log("  Fix the failure above before continuing; do not weaken the test.");
}
process.exit(0);
