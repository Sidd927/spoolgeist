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
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import {
  describeIngest,
  normalizePrintout,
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
  now?: () => string;
  onJob?: (job: JobOutcome) => void;
}

export type JobOutcome =
  | { kind: "processed"; seq: number; bytes: number; sha256: string; rawPath: string; normalisation: string | null; result: ProcessingResult }
  | { kind: "quarantined"; seq: number; bytes: number; sha256: string | null; rawPath: string | null; reason: "too-large" | "idle-timeout" | "not-utf8" | "empty" | "connection-error"; detail: string };

export const DEFAULT_MAX_BYTES = 64 * 1024;
export const DEFAULT_IDLE_MS = 10_000;

/** Rule records that are active and still hash to their approval; others are reported and ignored. */
export function usableRecords(records: readonly RuleRecord[], now: string): { usable: RuleRecord[]; rejected: string[] } {
  const usable: RuleRecord[] = [];
  const rejected: string[] = [];
  for (const r of records) {
    const v = verifyIntegrity(r, now);
    if (v.status === "active") usable.push(v);
    else if (r.status === "active") rejected.push(`${r.rule.ruleId}: ${v.invalidationReason ?? v.status}`);
  }
  return { usable, rejected };
}

export function createSpoolListener(opts: ListenerOptions): Server {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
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

  return createServer((socket: Socket) => {
    const n = ++seq;
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (o: JobOutcome) => {
      if (done) return;
      done = true;
      opts.onJob?.(o);
    };
    const quarantine = (reason: Extract<JobOutcome, { kind: "quarantined" }>["reason"], detail: string) => {
      const bytes = Buffer.concat(chunks);
      const saved = bytes.length ? persist(bytes, "quarantined") : null;
      finish({ kind: "quarantined", seq: n, bytes: bytes.length, sha256: saved?.sha256 ?? null, rawPath: saved?.rawPath ?? null, reason, detail });
      socket.destroy();
    };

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
      if (bytes.length === 0) return finish({ kind: "quarantined", seq: n, bytes: 0, sha256: null, rawPath: null, reason: "empty", detail: "the sender closed without sending anything" });
      const { sha256, rawPath } = persist(bytes, "prn");
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return finish({ kind: "quarantined", seq: n, bytes: bytes.length, sha256, rawPath, reason: "not-utf8", detail: "bytes are not valid UTF-8/ASCII; the encoding is not guessed" });
      }
      const { lines, notes } = normalizePrintout(text);
      const result = processWithRegistry({ id: `job-${n}-${sha256.slice(0, 12)}`, submittedAt: now(), content: text, lines, sourceLabel: "RAW/9100 capture" }, usable);
      writeFileSync(rawPath + ".result.json", JSON.stringify({ sha256, normalisation: notes, result }, null, 2), { mode: 0o600 });
      finish({ kind: "processed", seq: n, bytes: bytes.length, sha256, rawPath, normalisation: describeIngest(notes), result });
      socket.end();
    });
  });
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
    for (const x of r.offendingLines ?? []) {
      if (x.lineNumber >= 0) lines.push(`    line ${x.lineNumber + 1}: ${x.reason}  ${JSON.stringify(x.content)}`);
      else lines.push(`    not verified: ${/"([^"]+)"/.exec(x.detail)?.[1] ?? "a required result"} (${x.reason})`);
    }
  } else if (r.state === "review") {
    lines.push(`  NEEDS REVIEW: every line explained, but a person must decide`);
    for (const x of r.suspiciousContent ?? []) lines.push(`    line ${x.lineNumber + 1}: ${x.suspicionKind}`);
  } else {
    lines.push(`  UNKNOWN LAYOUT: no approved rule recognises this printout; nothing read`);
  }
  lines.push(`  AI calls: ${r.aiCallCount}`);
  return lines.join("\n");
}
