/**
 * Prints hook-run provenance from the status files, so you can see which runs were
 * fired by Kiro (stdin context present) and which were run by hand.
 * Usage: node scripts/hooks/evidence.mjs
 * A row marked "direct" proves nothing about the IDE. Only "hook-stdin" rows do.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const stateDir = process.env.SPOOLGEIST_HOOK_STATE_DIR || path.join(root, ".kiro", "hooks", "state");
if (!existsSync(stateDir)) {
  console.log("No hook status files yet. Trigger a hook, then re-run this.");
  process.exit(0);
}
const rows = [];
for (const f of readdirSync(stateDir).filter((x) => x.endsWith(".json")).sort()) {
  try {
    const s = JSON.parse(readFileSync(path.join(stateDir, f), "utf8"));
    const via = s.via ?? "unrecorded (older runner: cannot tell)";
    const ctx = s.hookContext?.keys ? ` keys=[${s.hookContext.keys.join(",")}]` : "";
    const lab = s.hookContext?.labels && Object.keys(s.hookContext.labels).length ? ` ${JSON.stringify(s.hookContext.labels)}` : "";
    rows.push(`${s.check.padEnd(16)} ${s.ranAt}  ${s.passed ? "passed" : "FAILED"}  via=${via}${ctx}${lab}`);
  } catch {
    rows.push(`${f}  (unreadable)`);
  }
}
console.log(rows.length ? rows.join("\n") : "No readable status files.");
console.log("\nOnly via=hook-stdin rows show a run fired by Kiro. via=direct means run by hand.");
