/**
 * Prints hook-run evidence.
 *
 * Usage:
 *   node scripts/hooks/evidence.mjs          # runner status files (.kiro/hooks/state)
 *   node scripts/hooks/evidence.mjs --kiro   # also: Kiro's OWN session records of hook executions
 *
 * Two sources, of different strength:
 *  1. Runner status files. `via=hook-stdin` means a JSON hook context arrived on stdin. Kiro supplies one,
 *     but so can a simulation (`echo '{...}' | node runner.mjs ...`), so on its own it is corroboration,
 *     not proof. `via=direct` means a hand run. Older runners recorded no `via` at all.
 *  2. Kiro's session store (~/.kiro/sessions/<workspace>/<session>/**.jsonl). When Kiro's agent runs a
 *     workspace hook it persists a `ContextualHookInvoked` event naming the hook file. That record is
 *     written by Kiro itself, so it is the authoritative IDE-side evidence that a hook fired. Kiro does
 *     not persist the hook's exit code there.
 *
 * PRIVACY (--kiro): session transcripts contain prompts and model output. This script reads them but
 * prints ONLY: the hook's name and file, the event time and status, the session id's 12-char SHA-256
 * prefix, and, for file-save hooks, the repo-relative path of the agent file write that preceded the
 * event. Nothing else from a transcript is printed. (Claude Code, 3 Dec 2026.)
 *
 * Env: SPOOLGEIST_HOOK_STATE_DIR (state dir), SPOOLGEIST_KIRO_HOME (default ~/.kiro) for tests.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const stateDir = process.env.SPOOLGEIST_HOOK_STATE_DIR || path.join(root, ".kiro", "hooks", "state");
const kiroHome = process.env.SPOOLGEIST_KIRO_HOME || path.join(homedir(), ".kiro");
const withKiro = process.argv.includes("--kiro");
const hooksDir = path.join(root, ".kiro", "hooks") + path.sep;

const ref = (id) => createHash("sha256").update(id).digest("hex").slice(0, 12);

// ---------------------------------------------------------------- 1. runner status files
const statusRows = [];
if (!existsSync(stateDir)) {
  console.log("No hook status files yet.");
} else {
  for (const f of readdirSync(stateDir).filter((x) => x.endsWith(".json")).sort()) {
    try {
      const s = JSON.parse(readFileSync(path.join(stateDir, f), "utf8"));
      statusRows.push(s);
      const via = s.via ?? "unrecorded (older runner: cannot tell)";
      const ctx = s.hookContext?.keys ? ` keys=[${s.hookContext.keys.join(",")}]` : "";
      const lab = s.hookContext?.labels && Object.keys(s.hookContext.labels).length ? ` ${JSON.stringify(s.hookContext.labels)}` : "";
      const sess = s.hookContext?.sessionRef ? ` session=${s.hookContext.sessionRef}` : "";
      const result = s.summary === "RUNNING" ? "RUNNING/no result" : s.passed ? "passed" : s.summary ?? "FAILED";
      console.log(`${String(s.check).padEnd(16)} ${s.ranAt}  ${result}  via=${via}${ctx}${lab}${sess}`);
    } catch {
      console.log(`${f}  (unreadable)`);
    }
  }
  console.log("\nvia=hook-stdin: a JSON hook context arrived on stdin (Kiro, or a simulation). via=direct: run by hand.");
}

if (!withKiro) {
  console.log("Run with --kiro to read Kiro's own records of hook executions (authoritative IDE-side evidence).");
  process.exit(0);
}

// ---------------------------------------------------------------- 2. Kiro's session store
function* jsonlFiles(dir, depth = 0) {
  if (depth > 4 || !existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) yield* jsonlFiles(p, depth + 1);
    else if (name.endsWith(".jsonl")) yield p;
  }
}

/** Repo-relative target of an agent file-write tool call, or null. Only paths inside this repo are returned. */
function writeTarget(payload) {
  if (payload?.type !== "tool_call" || typeof payload.toolName !== "string") return null;
  if (!/write|create|replace|append|edit/i.test(payload.toolName)) return null;
  const p = payload.args?.path ?? payload.args?.filePath ?? payload.args?.targetFile;
  if (typeof p !== "string") return null;
  const abs = path.isAbsolute(p) ? p : path.join(root, p);
  const rel = path.relative(root, abs);
  return rel.startsWith("..") || path.isAbsolute(rel) ? "(outside this repository)" : rel;
}

const events = [];
const sessionsDir = path.join(kiroHome, "sessions");
for (const file of jsonlFiles(sessionsDir)) {
  const parts = path.relative(sessionsDir, file).split(path.sep);
  const sessionId = parts.find((x) => x.startsWith("sess_")) ?? "unknown";
  const writes = [];
  let lines;
  try {
    lines = readFileSync(file, "utf8").split("\n");
  } catch {
    continue;
  }
  for (const line of lines) {
    if (!line.includes("tool_call") && !line.includes("ContextualHookInvoked")) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const p = j.payload;
    const t = writeTarget(p);
    if (t) writes.push({ ts: j.timestamp, target: t, tool: p.toolName });
    if (p?.type === "ContextualHookInvoked" && typeof p.hookId === "string" && p.hookId.startsWith(hooksDir)) {
      const before = writes.filter((w) => w.ts <= j.timestamp && Date.parse(j.timestamp) - Date.parse(w.ts) <= 10_000).at(-1);
      events.push({
        ts: j.timestamp,
        hookFile: p.hookId.slice(hooksDir.length).replace(/#hook-\d+$/, ""),
        name: String(p.name ?? ""),
        action: String(p.hookActionType ?? ""),
        status: String(p.status ?? ""),
        session: ref(sessionId),
        after: before ? `${before.tool} ${before.target}` : null,
      });
    }
  }
}

// Kiro may persist the same event in a sub-execution file and in messages.jsonl: de-duplicate.
const seen = new Set();
const unique = events
  .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
  .filter((e) => {
    const k = `${e.ts}|${e.hookFile}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

console.log(`\nKiro session store (${sessionsDir}): ${unique.length} hook execution record(s) for this repository's hooks.`);
const byHook = new Map();
for (const e of unique) byHook.set(e.hookFile, [...(byHook.get(e.hookFile) ?? []), e]);
for (const [hookFile, es] of [...byHook.entries()].sort()) {
  console.log(`\n${hookFile}: ${es.length} execution(s), ${es[0].ts} .. ${es.at(-1).ts}`);
  for (const e of es) console.log(`  ${e.ts}  ${e.action} ${e.status}  session=${e.session}${e.after ? `  after agent write: ${e.after}` : ""}`);
}
for (const f of readdirSync(path.join(root, ".kiro", "hooks")).filter((x) => x.endsWith(".json")).sort()) {
  if (!byHook.has(f)) console.log(`\n${f}: no execution recorded by Kiro.`);
}

// Correlate each status file with a Kiro record of the same hook (by the runner's check name in the hook command).
const checkToHook = new Map();
for (const f of readdirSync(path.join(root, ".kiro", "hooks")).filter((x) => x.endsWith(".json"))) {
  try {
    const cfg = JSON.parse(readFileSync(path.join(root, ".kiro", "hooks", f), "utf8"));
    for (const h of cfg.hooks ?? []) {
      const m = /runner\.mjs\s+(\S+)/.exec(h.action?.command ?? "");
      if (m) checkToHook.set(m[1], f);
    }
  } catch {
    /* not a hook file */
  }
}
console.log("\nStatus files corroborated by a Kiro record (a Kiro execution of the same hook that ended within 2 s after the run finished):");
for (const s of statusRows) {
  const hookFile = checkToHook.get(s.check);
  const end = Date.parse(s.finishedAt ?? s.ranAt);
  const match = unique.find((e) => e.hookFile === hookFile && Date.parse(e.ts) >= end && Date.parse(e.ts) - end <= 2000);
  console.log(`  ${String(s.check).padEnd(16)} ${match ? `yes (Kiro record ${match.ts})` : "no"}`);
}
