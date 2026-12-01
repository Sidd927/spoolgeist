/**
 * Integration tests over real TCP sockets: a print job in, a verdict out.
 * Uses the committed examples (the app's seeded rules and synthetic printouts).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { connect, type AddressInfo, type Server } from "node:net";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createSpoolListener, formatOutcome, usableRecords, type JobOutcome } from "../listener.js";

const root = new URL("../../../../", import.meta.url);
const rules = JSON.parse(readFileSync(new URL("examples/demo-rules.json", root), "utf8")).records;
const printout = (id: string) => readFileSync(new URL(`examples/printouts/${id}.txt`, root));

let server: Server;
let port = 0;
let spool = "";
const outcomes: JobOutcome[] = [];
const waiters: ((o: JobOutcome) => void)[] = [];

beforeAll(async () => {
  spool = mkdtempSync(join(tmpdir(), "spoolgeist-"));
  server = createSpoolListener({
    records: rules, spoolDir: spool, maxBytes: 4096, idleMs: 300,
    onJob: (o) => { outcomes.push(o); waiters.shift()?.(o); },
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Send bytes as one print job; optionally keep the connection open (to test idle timeout). */
function print(bytes: Buffer, keepOpen = false): Promise<JobOutcome> {
  return new Promise((resolve, reject) => {
    waiters.push(resolve);
    const s = connect(port, "127.0.0.1", () => { s.write(bytes); if (!keepOpen) s.end(); });
    s.on("error", (e) => { if (!/ECONNRESET|EPIPE/.test(e.message)) reject(e); });
  });
}

describe("RAW/9100 capture", () => {
  it("accepts a clean CBC print job, with zero AI calls, and keeps the raw bytes under their hash", async () => {
    const bytes = printout("cbc-clean");
    const o = await print(bytes);
    expect(o.kind).toBe("processed");
    if (o.kind !== "processed") return;
    expect(o.result.state).toBe("accepted");
    expect(o.result.aiCallCount).toBe(0);
    expect(o.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(readFileSync(o.rawPath)).toEqual(bytes);
    expect(statSync(o.rawPath).mode & 0o777).toBe(0o600);
    expect(formatOutcome(o, rules)).toMatch(/ACCEPTED: all 15 lines explained/);
  });

  it("refuses the tampered job and names line 9", async () => {
    const o = await print(printout("cbc-whisper"));
    expect(o.kind === "processed" && o.result.state).toBe("refusal");
    expect(formatOutcome(o, rules)).toMatch(/REFUSED[\s\S]*line 9: unexplained[\s\S]*not verified: Hemoglobin/);
  });

  it("accepts a CRLF, right-padded job and reports the normalisation", async () => {
    const text = printout("cbc-clean").toString("utf8").split("\n").map((l) => (l ? l.padEnd(80) : l)).join("\r\n");
    const o = await print(Buffer.from(text, "utf8"));
    expect(o.kind === "processed" && o.result.state).toBe("accepted");
    expect(o.kind === "processed" && o.normalisation).toMatch(/line endings converted; trailing spaces removed/);
  });

  it("reports an unknown layout (nothing read) for the lipid printout, which has no seeded rule", async () => {
    const o = await print(printout("lipid-unknown"));
    expect(o.kind === "processed" && o.result.state).toBe("layout-mismatch");
  });

  it("quarantines a job that is not valid UTF-8 instead of guessing its encoding", async () => {
    const o = await print(Buffer.from([0x48, 0x47, 0x42, 0xff, 0xfe, 0x0a]));
    expect(o).toMatchObject({ kind: "quarantined", reason: "not-utf8" });
  });

  it("quarantines an oversized job without processing it", async () => {
    const o = await print(Buffer.alloc(5000, 0x41));
    expect(o).toMatchObject({ kind: "quarantined", reason: "too-large" });
  });

  it("quarantines a job whose sender stops sending without closing", async () => {
    const o = await print(Buffer.from("COMPLETE BLOOD COUNT\n"), true);
    expect(o).toMatchObject({ kind: "quarantined", reason: "idle-timeout" });
  });

  it("refuses print-language escape codes rather than interpreting them", async () => {
    const bytes = Buffer.concat([Buffer.from("\u001bE"), printout("cbc-clean")]);
    const o = await print(bytes);
    expect(o.kind === "processed" && o.result.state).not.toBe("accepted");
  });

  it("ignores a rule record edited after approval", () => {
    const tampered = structuredClone(rules);
    tampered[0].rule.lineClassifications[0].lineMatchExpression = ".*";
    const { usable, rejected } = usableRecords(tampered, "2026-12-01T00:00:00.000Z");
    expect(usable.map((r) => r.rule.layoutId)).toEqual(["bmp"]);
    expect(rejected[0]).toMatch(/rule-cbc-v1: storage-integrity-error/);
  });

  it("wrote every processed and quarantined job (with bytes) to the spool directory", () => {
    const files = readdirSync(spool);
    expect(files.filter((f) => f.endsWith(".prn")).length).toBeGreaterThanOrEqual(5);
    expect(files.some((f) => f.endsWith(".quarantined"))).toBe(true);
    expect(files.filter((f) => f.endsWith(".result.json")).length).toBeGreaterThanOrEqual(5);
  });
});
