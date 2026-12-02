/**
 * Shared hook runner for Spoolgeist's engineering hooks (Kiro, Kiroween 2026).
 *
 * Usage: node scripts/hooks/runner.mjs <checkName> <command> [args...]
 *
 * Runs the command, captures the tail of its output, and writes a status file to
 * <state dir>/<checkName>.json. Exits with the command's exit code, so a failing
 * check fails the hook.
 *
 * PROVENANCE OF A RUN. Kiro command hooks receive a JSON context on stdin; a
 * manual run from a terminal or script does not. The runner records which one
 * it saw (`via: "hook-stdin" | "direct" | "stdin-unparseable"`) so a status file
 * can distinguish an IDE-fired run from a hand-run one. PRIVACY: only the
 * context's KEY NAMES and short values of event/trigger/hook-named keys are
 * stored, never other values (paths, prompts). The stdin read is bounded
 * (400 ms) so a hook whose stdin never closes cannot hang the runner.
 *
 * State dir: .kiro/hooks/state (gitignored), or $SPOOLGEIST_HOOK_STATE_DIR (tests).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const stateDir = process.env.SPOOLGEIST_HOOK_STATE_DIR || path.join(root, ".kiro", "hooks", "state");
const STDIN_TIMEOUT_MS = 400;
const STDIN_MAX_BYTES = 1_000_000;

/** Bounded read of stdin. Resolves "" immediately for a TTY; never waits longer than the timeout. */
function readStdin() {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let data = "";
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.removeAllListeners("data");
      process.stdin.pause();
      resolve(data);
    };
    const timer = setTimeout(finish, STDIN_TIMEOUT_MS);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
      if (data.length > STDIN_MAX_BYTES) finish();
    });
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

/** Privacy-safe summary of the hook context: key names, plus short values only for event/trigger/hook keys. */
export function summarizeHookContext(raw) {
  if (raw.trim() === "") return { via: "direct", hookContext: null };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { via: "stdin-unparseable", hookContext: { bytes: raw.length } };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { via: "stdin-unparseable", hookContext: { bytes: raw.length } };
  }
  const keys = Object.keys(parsed).sort();
  const labels = {};
  for (const k of keys) {
    if (/event|trigger|hook/i.test(k) && typeof parsed[k] === "string") labels[k] = parsed[k].slice(0, 80);
  }
  return { via: "hook-stdin", hookContext: { keys, labels, bytes: raw.length } };
}

async function main() {
  const [name, command, ...args] = process.argv.slice(2);
  if (!name || !command) {
    console.error("usage: node runner.mjs <checkName> <command> [args...]");
    process.exit(64);
  }
  const provenance = summarizeHookContext(await readStdin());
  const startedAt = new Date().toISOString();
  const res = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const lines = output.split("\n").filter((l) => l.trim() !== "");
  const tail = lines.slice(-25).join("\n");
  const status = {
    check: name,
    ranAt: startedAt,
    finishedAt: new Date().toISOString(),
    via: provenance.via,
    hookContext: provenance.hookContext,
    command: [command, ...args].join(" "),
    passed: res.status === 0,
    exitCode: res.status ?? -1,
    summary: res.status === 0 ? "passed" : "FAILED",
    tail,
  };
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(path.join(stateDir, `${name}.json`), JSON.stringify(status, null, 2) + "\n");
  if (res.status !== 0) console.error(`[${name}] FAILED (exit ${res.status})\n${tail}`);
  else console.log(`[${name}] passed`);
  process.exit(res.status ?? 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
