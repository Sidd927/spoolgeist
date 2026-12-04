/**
 * Shared hook runner for Spoolgeist's engineering hooks (Kiro, Kiroween 2026).
 *
 * Usage: node scripts/hooks/runner.mjs <checkName> <command> [args...]
 *
 * Runs the command, captures the tail of its output, and writes a status file to
 * <state dir>/<checkName>.json. Exits with the command's exit code, so a failing
 * check fails the hook.
 *
 * PROVENANCE OF A RUN. Kiro 1.5.x command hooks receive a JSON context on stdin
 * (`{session_id, hook_event_name, cwd, ...}`; PostFileSave adds `file_path`,
 * UserPromptSubmit adds `prompt`, PostTaskExec adds `spec_name`, `task_name`,
 * `task_success`). A manual run from a terminal does not. The runner records which
 * one it saw (`via: "hook-stdin" | "direct" | "stdin-unparseable"`). `hook-stdin`
 * means "a JSON hook context arrived on stdin"; a simulation can produce it too, so
 * it is corroborating evidence, not proof. Kiro's own session store is the
 * authoritative IDE-side record (see `node scripts/hooks/evidence.mjs --kiro`).
 * PRIVACY: only the context's KEY NAMES, short values of event/trigger/hook-named
 * keys, and a 12-hex-character SHA-256 prefix of `session_id` (to correlate with
 * Kiro's session store without storing the id) are kept. Never paths or prompts.
 * The stdin read is bounded (400 ms) so a hook whose stdin never closes cannot hang.
 *
 * INTERRUPTION (Claude Code, 3 Dec 2026). Kiro kills a hook's whole process group
 * (SIGTERM, then SIGKILL after 2 s) when its timeout (default 60 s) expires. The
 * runner therefore writes a RUNNING status before it starts the command, and on
 * SIGTERM/SIGINT/SIGHUP it records INTERRUPTED before exiting. A run that was
 * killed outright (SIGKILL) is left as RUNNING, which the reporter treats as
 * incomplete, never as passed.
 * (Claude Code, 4 Dec 2026, after a CI failure.) The signal handlers are installed
 * FIRST, before the stdin read and before RUNNING is written. They used to be
 * installed after the child was spawned, so a SIGTERM that arrived between the
 * RUNNING write and the spawn returning hit Node's default action: the runner died
 * at once and the status stayed RUNNING. A child that is itself ended by a signal
 * (in a process-group kill it can be reaped before the runner's own handler runs)
 * is also recorded as INTERRUPTED, with that signal, rather than as FAILED.
 *
 * State dir: .kiro/hooks/state (gitignored), or $SPOOLGEIST_HOOK_STATE_DIR (tests).
 * Writing it cannot re-trigger a hook: Kiro fires PostFileSave only for files its
 * agent writes through its file tools, and no hook matcher covers this directory.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:os";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const stateDir = process.env.SPOOLGEIST_HOOK_STATE_DIR || path.join(root, ".kiro", "hooks", "state");
const STDIN_TIMEOUT_MS = 400;
const STDIN_MAX_BYTES = 1_000_000;
/** Output kept in memory (rolling): enough for a 25-line tail of any test run. */
const OUTPUT_KEEP_CHARS = 256 * 1024;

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

/**
 * Privacy-safe summary of the hook context: key names, short values only for
 * event/trigger/hook keys, and a short hash of session_id. Never paths or prompts.
 */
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
  const ctx = { keys, labels, bytes: raw.length };
  if (typeof parsed.session_id === "string" && parsed.session_id !== "") ctx.sessionRef = sessionRef(parsed.session_id);
  return { via: "hook-stdin", hookContext: ctx };
}

/** 12-hex-char SHA-256 prefix of a Kiro session id (compare with `evidence.mjs --kiro`). */
export function sessionRef(sessionId) {
  return createHash("sha256").update(sessionId).digest("hex").slice(0, 12);
}

/** Atomic write (temp file + rename), so a reader never sees a half-written status. */
function writeStatus(name, status) {
  mkdirSync(stateDir, { recursive: true });
  const file = path.join(stateDir, `${name}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(status, null, 2) + "\n");
  renameSync(tmp, file);
}

function tailOf(output) {
  return output
    .split("\n")
    .filter((l) => l.trim() !== "")
    .slice(-25)
    .join("\n");
}

async function main() {
  const [name, command, ...args] = process.argv.slice(2);
  if (!name || !command) {
    console.error("usage: node runner.mjs <checkName> <command> [args...]");
    process.exit(64);
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) {
    console.error("checkName must be 1-64 characters of [A-Za-z0-9._-]");
    process.exit(64);
  }
  // What is known so far; the provenance fields are filled in once stdin has been read.
  const base = { check: name, ranAt: new Date().toISOString(), via: "unknown", hookContext: null, command: [command, ...args].join(" ") };
  let output = "";
  let settled = false;
  let child = null;

  const finish = (status, exitWith) => {
    if (settled) return;
    settled = true;
    writeStatus(name, { ...base, finishedAt: new Date().toISOString(), ...status });
    if (!status.passed) console.error(`[${name}] ${status.summary} (exit ${status.exitCode ?? status.signal ?? "?"})\n${status.tail}`);
    else console.log(`[${name}] passed`);
    process.exit(exitWith);
  };

  // Installed before anything else can take time, so no window remains in which a termination signal gets Node's
  // default action (immediate death, nothing recorded). JS handlers run between ticks, never inside a status write.
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(sig, () => {
      if (child) {
        try {
          child.kill("SIGTERM");
        } catch {
          /* already gone */
        }
      }
      const when = child ? "the check did not finish" : "before the check started";
      finish(
        { passed: false, exitCode: null, signal: sig, summary: "INTERRUPTED", tail: tailOf(output + `\n[runner] received ${sig}; ${when} (for a Kiro hook, usually its timeout)`) },
        128 + constants.signals[sig],
      );
    });
  }

  const provenance = summarizeHookContext(await readStdin());
  base.via = provenance.via;
  base.hookContext = provenance.hookContext;
  // Written BEFORE the command starts: a run that is killed still leaves evidence that it began.
  writeStatus(name, { ...base, finishedAt: null, passed: false, exitCode: null, summary: "RUNNING", tail: "" });

  child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  const collect = (chunk) => {
    output += chunk;
    if (output.length > OUTPUT_KEEP_CHARS) output = output.slice(-OUTPUT_KEEP_CHARS);
  };
  child.stdout.setEncoding("utf8").on("data", collect);
  child.stderr.setEncoding("utf8").on("data", collect);

  child.on("error", (e) => {
    finish({ passed: false, exitCode: -1, summary: "FAILED", tail: tailOf(output + `\n[runner] could not start ${command}: ${e.message}`) }, 1);
  });
  child.on("close", (code, signal) => {
    if (signal) {
      // Ended by a signal (a group kill, or someone killed the check): it did not finish. Never "passed".
      finish(
        { passed: false, exitCode: null, signal, summary: "INTERRUPTED", tail: tailOf(output + `\n[runner] the check was ended by ${signal}; it did not finish`) },
        128 + (constants.signals[signal] ?? 0),
      );
      return;
    }
    const exitCode = typeof code === "number" ? code : -1;
    const passed = exitCode === 0;
    finish({ passed, exitCode, summary: passed ? "passed" : "FAILED", tail: tailOf(output) }, passed ? 0 : exitCode > 0 ? exitCode : 1);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
