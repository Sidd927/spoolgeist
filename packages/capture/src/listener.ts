/**
 * RAW / AppSocket print-job listener (TCP, conventionally port 9100: the
 * "JetDirect" protocol legacy systems print to). Written by Claude Code,
 * 1 Dec 2026 (WINNING_PLAYBOOK.md G6).
 *
 * One TCP connection = one print job. For each job:
 *   1. collect bytes until the sender closes (bounded by size and idle time);
 *   2. persist the raw bytes FIRST, named by their SHA-256 (0600 permissions);
 *   3. decode strictly as UTF-8 (ASCII is a subset); undecodable jobs are
 *      quarantined, never guessed;
 *   4. normalise transport only (core ingest.ts) and run the deterministic
 *      engine against the approved rules. No AI, no network calls.
 * Oversized, idle-timed-out and undecodable jobs are quarantined with a
 * reason; nothing is half-processed. RAW has no acknowledgement, so a job is
 * "received" when the sender closes normally — not proof that it was complete.
 *
 * Hardening (Claude Code, 3 Dec 2026):
 *  - failure isolation: an exception while processing or storing one job
 *    quarantines that job ("processing-error"); it can no longer crash the
 *    listener and stop every later job;
 *  - an absolute per-job deadline (a sender trickling one byte at a time used
 *    to keep a connection open indefinitely by resetting the idle timer);
 *  - a cap on concurrent connections (each may buffer up to maxBytes);
 *  - rule records are checked when loaded: besides the hash and approval, every
 *    pattern must parse as a rule exactly as stored, or the record is not used.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import {
  canonicalJson,
  describeIngest,
  normalizePrintout,
  parseRuleProposal,
  processWithRegistry,
  verifyIntegrity,
  type ProcessingResult,
  type RuleRecord,
} from "@spoolgeist/core";

export interface ListenerOptions {
  /** Approved rule records (e.g. exported from the app). Only "active" ones that verify are used. */
  records: readonly RuleRecord[];
  /** Directory where raw jobs and results are written. */
  spoolDir: string;
  maxBytes?: number;
  idleMs?: number;
  /** Absolute time limit for one job, however steadily bytes arrive. */
  jobMs?: number;
  /** Concurrent connections accepted; further ones are refused by the OS-level accept path. */
  maxConnections?: number;
  now?: () => string;
  onJob?: (job: JobOutcome) => void;
}

export type JobOutcome =
  | { kind: "processed"; seq: number; bytes: number; sha256: string; rawPath: string; normalisation: string | null; result: ProcessingResult }
  | { kind: "quarantined"; seq: number; bytes: number; sha256: string | null; rawPath: string | null; reason: "too-large" | "idle-timeout" | "job-timeout" | "not-utf8" | "empty" | "connection-error" | "processing-error"; detail: string };

export const DEFAULT_MAX_BYTES = 64 * 1024;
export const DEFAULT_IDLE_MS = 10_000;
export const DEFAULT_JOB_MS = 60_000;
export const DEFAULT_MAX_CONNECTIONS = 16;

/** Why a stored rule cannot be used as-is, or null. The rule must re-parse to exactly the same content. */
function ruleProblem(r: RuleRecord): string | null {
  if (!r || typeof r !== "object" || !r.rule || typeof r.rule !== "object") return "record has no rule";
  const parsed = parseRuleProposal(JSON.stringify(r.rule));
  if (!parsed.ok || !parsed.rule) return `rule does not parse: ${parsed.errors.slice(0, 2).join("; ")}`;
  if (canonicalJson(parsed.rule) !== canonicalJson(r.rule)) return "rule contains fields or values the rule format does not allow";
  return null;
}

/** Rule records that are active, still hash to their approval, and parse; others are reported and ignored. */
export function usableRecords(records: readonly RuleRecord[], now: string): { usable: RuleRecord[]; rejected: string[] } {
  const usable: RuleRecord[] = [];
  const rejected: string[] = [];
  for (const r of records) {
    const id = String(r?.rule?.ruleId ?? "(no ruleId)");
    const problem = ruleProblem(r);
    if (problem !== null) {
      if (r?.status === "active") rejected.push(`${id}: ${problem}`);
      continue;
    }
    let v: RuleRecord;
    try {
      v = verifyIntegrity(r, now);
    } catch (e) {
      if (r.status === "active") rejected.push(`${id}: ${(e as Error).message}`);
      continue;
    }
    if (v.status === "active") usable.push(v);
    else if (r.status === "active") rejected.push(`${id}: ${v.invalidationReason ?? v.status}`);
  }
  return { usable, rejected };
}

export function createSpoolListener(opts: ListenerOptions): Server {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
  const jobMs = opts.jobMs ?? DEFAULT_JOB_MS;
  const now = opts.now ?? (() => new Date().toISOString());
  mkdirSync(opts.spoolDir, { recursive: true, mode: 0o700 });
  const { usable } = usableRecords(opts.records, now());
  let seq = 0;

  const persist = (bytes: Buffer, ext: string) => {
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const stamp = now().replace(/[:.]/g, "-");
    const rawPath = join(opts.spoolDir, `${stamp}-${sha256.slice(0, 12)}.${ext}`);
    writeFileSync(rawPath, bytes, { mode: 0o600 });
    return { sha256, rawPath };
  };

  const server = createServer((socket: Socket) => {
    const n = ++seq;
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (o: JobOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      try {
        opts.onJob?.(o);
      } catch {
        /* a reporting callback must not take the listener down */
      }
    };
    const quarantine = (reason: Extract<JobOutcome, { kind: "quarantined" }>["reason"], detail: string) => {
      if (done) return;
      const bytes = Buffer.concat(chunks);
      let saved: { sha256: string; rawPath: string } | null = null;
      try {
        saved = bytes.length ? persist(bytes, "quarantined") : null;
      } catch (e) {
        detail += ` (the bytes could not be stored: ${(e as Error).message})`;
      }
      finish({ kind: "quarantined", seq: n, bytes: bytes.length, sha256: saved?.sha256 ?? null, rawPath: saved?.rawPath ?? null, reason, detail });
      socket.destroy();
    };

    const deadline = setTimeout(() => quarantine("job-timeout", `the job took longer than ${jobMs} ms in total; it may be incomplete and was not processed`), jobMs);
    socket.setTimeout(idleMs, () => quarantine("idle-timeout", `no data for ${idleMs} ms and the sender did not close; the job may be incomplete`));
    socket.on("data", (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.push(chunk.subarray(0, Math.max(0, maxBytes - (size - chunk.length))));
        return quarantine("too-large", `job exceeds ${maxBytes} bytes; it was not processed`);
      }
      chunks.push(chunk);
    });
    socket.on("error", (e) => quarantine("connection-error", e.message));
    socket.on("end", () => {
      if (done) return;
      const bytes = Buffer.concat(chunks);
      if (bytes.length === 0) {
        finish({ kind: "quarantined", seq: n, bytes: 0, sha256: null, rawPath: null, reason: "empty", detail: "the sender closed without sending anything" });
        return void socket.end();
      }
      // Failure isolation: whatever goes wrong with THIS job quarantines it; the listener keeps serving.
      try {
        const { sha256, rawPath } = persist(bytes, "prn");
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          finish({ kind: "quarantined", seq: n, bytes: bytes.length, sha256, rawPath, reason: "not-utf8", detail: "bytes are not valid UTF-8/ASCII; the encoding is not guessed" });
          return void socket.end();
        }
        const { lines, notes } = normalizePrintout(text);
        const result = processWithRegistry({ id: `job-${n}-${sha256.slice(0, 12)}`, submittedAt: now(), content: text, lines, sourceLabel: "RAW/9100 capture" }, usable);
        writeFileSync(rawPath + ".result.json", JSON.stringify({ sha256, normalisation: notes, result }, null, 2), { mode: 0o600 });
        finish({ kind: "processed", seq: n, bytes: bytes.length, sha256, rawPath, normalisation: describeIngest(notes), result });
        socket.end();
      } catch (e) {
        quarantine("processing-error", `the job could not be processed (${(e as Error).name}: ${(e as Error).message.slice(0, 200)}); nothing from it was released`);
      }
    });
  });
  server.maxConnections = opts.maxConnections ?? DEFAULT_MAX_CONNECTIONS;
  return server;
}

/** A short, human-readable report for the terminal. */
export function formatOutcome(o: JobOutcome, records: readonly RuleRecord[]): string {
  const head = `job ${o.seq}  ${o.bytes.toLocaleString("en")} bytes${o.sha256 ? `  sha256 ${o.sha256.slice(0, 12)}` : ""}`;
  if (o.kind === "quarantined") return `${head}\n  QUARANTINED (${o.reason}): ${o.detail}${o.rawPath ? `\n  kept as ${o.rawPath}` : ""}`;
  const r = o.result;
  const rule = records.find((x) => x.contentHash === r.ruleContentHash);
  const layout = rule ? `${rule.rule.layoutName}, rule v${rule.rule.layoutVersion}` : "no approved layout";
  const s = r.lineAccountingSummary;
  const lines: string[] = [head];
  if (o.normalisation) lines.push(`  normalised: ${o.normalisation}`);
  lines.push(`  layout: ${layout}`);
  if (r.state === "accepted") {
    lines.push(`  ACCEPTED: all ${s.totalLines} lines explained`);
    for (const v of r.extractedValues) lines.push(`    ${v.measurementName.padEnd(30)} ${v.rawValue} ${v.unit ?? ""}`.trimEnd());
  } else if (r.state === "refusal") {
    lines.push(`  REFUSED: ${s.unexplainedLines} of ${s.totalLines} lines not explained; nothing released`);
    const said = new Set<string>();
    for (const x of r.offendingLines ?? []) {
      let line: string;
      if (x.lineNumber >= 0) line = `    line ${x.lineNumber + 1}: ${x.reason}  ${JSON.stringify(x.content)}`;
      else if (x.reason === "missing-structural-line") line = `    missing: a required ${x.detail.startsWith("A footer") ? "footer (end-of-report) line; the job may be cut off" : "header line; the start may be missing"} (${x.reason})`;
      else line = `    not verified: ${/"([^"]+)"/.exec(x.detail)?.[1] ?? "a required result"} (${x.reason})`;
      if (!said.has(line)) lines.push(line);
      said.add(line);
    }
  } else if (r.state === "review") {
    lines.push(`  NEEDS REVIEW: every line explained, but a person must decide`);
    for (const x of r.suspiciousContent ?? []) lines.push(`    line ${x.lineNumber + 1}: ${x.suspicionKind}`);
  } else {
    lines.push(`  UNKNOWN LAYOUT: no approved rule recognises this printout; nothing read`);
  }
  for (const n of r.notes ?? []) lines.push(`  note: ${n.detail}`);
  lines.push(`  AI calls: ${r.aiCallCount}`);
  return lines.join("\n");
}
